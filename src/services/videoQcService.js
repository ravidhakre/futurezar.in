/**
 * FutureZar Phase 4 — Manual Video QC Service (Super Admin & Authorized QC Staff)
 *
 * Security & Architecture Invariants:
 * 1. Manual QC only — NO automatic AI QC.
 * 2. Video playback uses ONLY short-lived signed GET URLs from Cloudflare Worker (`/api/b2-playback/:id`).
 *    Never exposes permanent Backblaze B2 URLs or credentials.
 * 3. Primary QC decision path executes via Cloudflare Worker (`POST /api/qc/:id/{approve|reject|request-revision}`)
 *    with server-side Firebase ID Token + role verification.
 * 4. Reject and Request Revision ALWAYS require a clear reason (min 5 characters).
 * 5. Maintains an immutable `dataset_qc_history` audit trail.
 */

import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveProjectOwnershipType } from './datasetProjectsService';
import { createBackblazeB2StorageAdapter } from './videoStorageAdapter';
import { logPlatformActivity } from './superAdminService';

export const QC_STATUS_META = {
  PENDING_QC: { label: 'Pending QC', variant: 'warning' },
  UNDER_REVIEW: { label: 'Under Review', variant: 'sky' },
  APPROVED: { label: 'Approved', variant: 'success' },
  REJECTED: { label: 'Rejected', variant: 'danger' },
  REVISION_REQUESTED: { label: 'Revision Requested', variant: 'orange' },
};

export const QC_STATUS_FILTER_OPTIONS = [
  'ALL',
  'PENDING_QC',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUESTED',
];

function extractDateKey(isoOrTimestamp) {
  const s = String(isoOrTimestamp || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '';
}

/**
 * Pure KPI summary aggregation for Super Admin Manual QC Dashboard.
 */
export function computeQcSummaryMetrics(submissions = [], refDate = new Date()) {
  const todayKey = refDate.toISOString().slice(0, 10);
  let pendingQc = 0;
  let approved = 0;
  let rejected = 0;
  let revisionRequested = 0;
  let submittedToday = 0;

  for (const s of submissions) {
    const status = String(s.qcStatus || 'PENDING_QC').toUpperCase();
    if (status === 'PENDING_QC' || status === 'UNDER_REVIEW') pendingQc += 1;
    else if (status === 'APPROVED') approved += 1;
    else if (status === 'REJECTED') rejected += 1;
    else if (status === 'REVISION_REQUESTED') revisionRequested += 1;

    const subDate = extractDateKey(s.submittedAtIso || s.submittedAt || s.createdAtIso || s.createdAt);
    if (subDate === todayKey) submittedToday += 1;
  }

  return {
    total: submissions.length,
    pendingQc,
    approved,
    rejected,
    revisionRequested,
    submittedToday,
  };
}

/**
 * Pure multi-dimensional filter for Super Admin Video QC Review queue.
 */
export function filterQcSubmissions(submissions = [], filters = {}) {
  const {
    projectId = 'ALL',
    taskId = 'ALL',
    ownershipType = 'ALL',
    language = 'ALL',
    qcStatus = 'ALL',
    candidate = '',
    submissionDate = '',
  } = filters;

  const candQuery = String(candidate || '').trim().toLowerCase();
  const dateFilter = String(submissionDate || '').trim();

  return submissions.filter((s) => {
    if (projectId !== 'ALL' && s.projectId !== projectId) return false;
    if (taskId !== 'ALL' && s.taskId !== taskId) return false;
    if (ownershipType !== 'ALL' && resolveProjectOwnershipType(s) !== ownershipType) return false;
    if (language !== 'ALL' && String(s.language || '').toLowerCase() !== String(language).toLowerCase()) {
      return false;
    }
    if (qcStatus !== 'ALL' && String(s.qcStatus || 'PENDING_QC').toUpperCase() !== qcStatus) {
      return false;
    }
    if (candQuery) {
      const hay = `${s.candidateName || ''} ${s.candidateId || ''} ${s.candidateEmail || ''} ${s.candidateUid || ''}`.toLowerCase();
      if (!hay.includes(candQuery)) return false;
    }
    if (dateFilter) {
      const subDate = extractDateKey(s.submittedAtIso || s.submittedAt || s.createdAtIso || s.createdAt);
      if (subDate !== dateFilter) return false;
    }
    return true;
  });
}

/**
 * Requests a short-lived signed Backblaze B2 playback URL from Cloudflare Worker.
 */
export async function fetchAuthorizedPlaybackUrl(
  submissionId,
  { storageAdapter = createBackblazeB2StorageAdapter(), authInstance = auth, signal } = {}
) {
  const actor = authInstance?.currentUser;
  if (!actor) {
    return { ok: false, status: 'UNAUTHENTICATED', message: 'Sign in to load video playback.' };
  }
  const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';
  return storageAdapter.getPlaybackUrl({ submissionId, idToken, signal });
}

/**
 * Executes a Super Admin / authorized QC decision (`approve`, `reject`, `request-revision`).
 * Uses Cloudflare Worker QC API when `VITE_VIDEO_API_BASE_URL` is configured; otherwise falls
 * back to rules-enforced atomic Firestore batch (Spark-compatible, strictly `isAdminOrAbove()` in firestore.rules).
 */
export async function executeManualQcDecision({
  submission,
  action,
  reason = '',
  qcNotes = '',
  storageAdapter = createBackblazeB2StorageAdapter(),
  firestoreDb = db,
  authInstance = auth,
} = {}) {
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');
  if (!submission?.id) throw new Error('Submission record is required.');

  const cleanReason = String(reason || '').trim().slice(0, 600);
  const cleanNotes = String(qcNotes || '').trim().slice(0, 1000);

  if ((action === 'reject' || action === 'request-revision') && cleanReason.length < 5) {
    throw new Error(
      `A mandatory reason (at least 5 characters) is required to ${
        action === 'reject' ? 'reject' : 'request revision on'
      } this submission.`
    );
  }

  // Primary Production Path: Cloudflare Worker server-side verified QC endpoint
  if (storageAdapter.apiBaseUrl) {
    const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';
    const workerRes = await storageAdapter.submitQcDecision({
      submissionId: submission.id,
      action,
      reason: cleanReason,
      qcNotes: cleanNotes,
      idToken,
    });
    if (!workerRes?.ok) {
      throw new Error(workerRes?.message || 'Cloudflare Worker rejected the QC decision.');
    }
    return { ...workerRes, mode: 'cloudflare_worker' };
  }

  // Spark-compatible rules-enforced fallback when Worker URL is not configured yet
  if (!firestoreDb) throw new Error('Cloud Firestore is not initialized.');

  const decisionMap = {
    approve: {
      qcStatus: 'APPROVED',
      approvalStatus: 'Approved',
      assignmentStatus: 'Completed',
      historyAction: 'QC_APPROVED',
    },
    reject: {
      qcStatus: 'REJECTED',
      approvalStatus: 'Rejected',
      assignmentStatus: 'Rejected',
      historyAction: 'QC_REJECTED',
    },
    'request-revision': {
      qcStatus: 'REVISION_REQUESTED',
      approvalStatus: 'Revision Requested',
      assignmentStatus: 'Revision Requested',
      historyAction: 'QC_REVISION_REQUESTED',
    },
  };
  const transition = decisionMap[action];
  if (!transition) throw new Error(`Unsupported QC action: ${action}`);

  const assignmentId = submission.assignmentId || submission.id;
  const batch = writeBatch(firestoreDb);

  batch.update(doc(firestoreDb, 'dataset_video_submissions', submission.id), {
    qcStatus: transition.qcStatus,
    approvalStatus: transition.approvalStatus,
    reviewedBy: actor.uid,
    reviewedByEmail: actor.email || '',
    reviewedAt: serverTimestamp(),
    qcNotes: cleanNotes,
    qcReason: cleanReason,
    updatedAt: serverTimestamp(),
  });

  const assignUpdate = {
    status: transition.assignmentStatus,
    qcStatus: transition.qcStatus,
    approvalStatus: transition.approvalStatus,
    qcNotes: cleanNotes || cleanReason || '',
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  };
  if (action === 'approve') {
    assignUpdate.completedAt = serverTimestamp();
  }
  batch.update(doc(firestoreDb, 'dataset_task_assignments', assignmentId), assignUpdate);

  const histRef = doc(collection(firestoreDb, 'dataset_qc_history'));
  batch.set(histRef, {
    submissionId: submission.id,
    assignmentId,
    projectId: submission.projectId || '',
    taskId: submission.taskId || '',
    candidateUid: submission.candidateUid || '',
    action: transition.historyAction,
    previousQcStatus: submission.qcStatus || 'PENDING_QC',
    newQcStatus: transition.qcStatus,
    reason: cleanReason,
    qcNotes: cleanNotes,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    actorRole: 'super_admin',
    revisionNumber: Number(submission.revisionNumber || 1),
    createdAt: serverTimestamp(),
  });

  await batch.commit();

  await logPlatformActivity({
    action: transition.historyAction,
    targetCollection: 'dataset_video_submissions',
    targetId: submission.id,
    summary: `Manual QC ${transition.qcStatus} for "${submission.taskTitle || submission.id}" (${submission.candidateName || submission.candidateUid}).`,
  }).catch(() => {});

  return {
    ok: true,
    mode: 'firestore_spark_direct',
    qcStatus: transition.qcStatus,
    approvalStatus: transition.approvalStatus,
    assignmentStatus: transition.assignmentStatus,
  };
}
