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

import { collection, doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveProjectOwnershipType } from './datasetProjectsService';
import { createBackblazeB2StorageAdapter } from './videoStorageAdapter';
import { logPlatformActivity } from './superAdminService';

export const CANDIDATE_APPEAL_WINDOW_MS = 60 * 60 * 1000; // Exact 1 hour Pending Approval window

/**
 * Resolves the authoritative candidate-facing & QC-facing appeal state for a rejected task/submission.
 * - Rejected + 0 appeals used -> `canAppeal: true`, `effectiveStatus: 'Rejected'`
 * - Rejected + 1 appeal used & < 1 hour elapsed -> `isPendingApproval: true`, `effectiveStatus: 'Pending Approval'`
 * - Rejected + 1 appeal used & >= 1 hour elapsed -> `isAppealExpired: true`, `effectiveStatus: 'Rejected'` (no 2nd appeal)
 */
export function resolveTaskAppealState(record = {}, nowMs = Date.now()) {
  const statusStr = String(record?.status || '').trim();
  const qcStatusStr = String(record?.qcStatus || '').trim().toUpperCase();
  const isRejected = statusStr === 'Rejected' || qcStatusStr === 'REJECTED';

  const appealCount = Number(
    record?.appealCount || (record?.appealRequestedAtIso ? 1 : 0)
  );
  const appealUsed = appealCount >= 1;
  const appealRequestedAtIso = String(record?.appealRequestedAtIso || '').trim();
  const requestedMs = appealRequestedAtIso ? Date.parse(appealRequestedAtIso) : NaN;
  const rawExpiresIso = String(record?.appealExpiresAtIso || '').trim();
  const parsedExpiresMs = rawExpiresIso ? Date.parse(rawExpiresIso) : NaN;
  const expiresMs = Number.isFinite(parsedExpiresMs)
    ? parsedExpiresMs
    : Number.isFinite(requestedMs)
      ? requestedMs + CANDIDATE_APPEAL_WINDOW_MS
      : NaN;
  const appealExpiresAtIso = Number.isFinite(expiresMs)
    ? new Date(expiresMs).toISOString()
    : '';

  if (!isRejected) {
    return {
      isRejected: false,
      canAppeal: false,
      isPendingApproval: false,
      isAppealExpired: false,
      appealUsed,
      appealCount,
      effectiveStatus: statusStr || 'Assigned',
      remainingMs: 0,
      remainingMinutes: 0,
      appealRequestedAtIso,
      appealExpiresAtIso,
    };
  }

  if (!appealUsed) {
    return {
      isRejected: true,
      canAppeal: true,
      isPendingApproval: false,
      isAppealExpired: false,
      appealUsed: false,
      appealCount: 0,
      effectiveStatus: 'Rejected',
      remainingMs: 0,
      remainingMinutes: 0,
      appealRequestedAtIso: '',
      appealExpiresAtIso: '',
    };
  }

  const remainingMs = Number.isFinite(expiresMs) ? Math.max(0, expiresMs - nowMs) : 0;
  const isPendingApproval = remainingMs > 0;

  return {
    isRejected: true,
    canAppeal: false,
    isPendingApproval,
    isAppealExpired: !isPendingApproval,
    appealUsed: true,
    appealCount,
    effectiveStatus: isPendingApproval ? 'Pending Approval' : 'Rejected',
    remainingMs,
    remainingMinutes: isPendingApproval ? Math.max(1, Math.ceil(remainingMs / 60000)) : 0,
    appealRequestedAtIso,
    appealExpiresAtIso,
  };
}

export function formatAppealRemainingLabel(remainingMs = 0) {
  const safeMs = Math.max(0, Number(remainingMs) || 0);
  if (safeMs <= 0) return '0 min';
  const totalSec = Math.ceil(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 1) return `${mins}m ${secs > 0 ? `${secs}s` : ''}`.trim();
  return `${secs}s`;
}

/**
 * Submits a candidate's single-use Appeal request for a rejected task.
 * Primary path: Cloudflare Worker (`POST /api/candidate/tasks/:id/appeal`).
 * Fallback path: Rules-enforced direct Firestore update on `dataset_task_assignments/{id}`.
 */
export async function submitCandidateTaskAppeal({
  assignment,
  reason = '',
  storageAdapter = createBackblazeB2StorageAdapter(),
  firestoreDb = db,
  authInstance = auth,
  now = new Date(),
} = {}) {
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Please sign in with your candidate account to submit an appeal.');
  if (!assignment?.id) throw new Error('Task assignment details are required.');

  const currentAppeal = resolveTaskAppealState(assignment, now.getTime());
  if (!currentAppeal.isRejected) {
    throw new Error('Only rejected tasks are eligible for an appeal.');
  }
  if (!currentAppeal.canAppeal || currentAppeal.appealUsed) {
    throw new Error('Only 1 appeal request is allowed per rejected task.');
  }

  const cleanReason = String(reason || '').trim().slice(0, 500);

  if (storageAdapter?.apiBaseUrl) {
    const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';
    const workerRes = await storageAdapter.submitCandidateAppeal({
      assignmentId: assignment.id,
      reason: cleanReason,
      idToken,
    });
    if (workerRes?.ok) {
      return {
        ok: true,
        mode: 'cloudflare_worker',
        appealStatus: workerRes.appealStatus || 'PENDING_APPROVAL',
        appealCount: 1,
        appealRequestedAtIso: workerRes.appealRequestedAtIso,
        appealExpiresAtIso: workerRes.appealExpiresAtIso,
        message: workerRes.message || 'Appeal submitted — Pending Approval for 1 hour.',
      };
    }
    // If Worker explicitly rejected the appeal for business rules (e.g. already used / forbidden), propagate immediately
    if (
      workerRes?.status &&
      !['ENDPOINT_NOT_DEPLOYED', 'STORAGE_NOT_CONFIGURED', 'APPEAL_NETWORK_ERROR'].includes(
        workerRes.status
      ) &&
      workerRes?.httpStatus !== 404
    ) {
      throw new Error(workerRes.message || 'Unable to submit appeal request.');
    }
  }

  // Fallback direct Firestore update (Spark-compatible, strictly enforced in firestore.rules)
  if (!firestoreDb) throw new Error('Cloud Firestore is not initialized.');
  const nowIso = now.toISOString();
  const appealExpiresAtIso = new Date(now.getTime() + CANDIDATE_APPEAL_WINDOW_MS).toISOString();

  await updateDoc(doc(firestoreDb, 'dataset_task_assignments', assignment.id), {
    appealStatus: 'PENDING_APPROVAL',
    appealCount: 1,
    appealRequestedAtIso: nowIso,
    appealExpiresAtIso,
    appealReason: cleanReason,
    updatedAt: serverTimestamp(),
  });

  return {
    ok: true,
    mode: 'firestore_spark_direct',
    appealStatus: 'PENDING_APPROVAL',
    appealCount: 1,
    appealRequestedAtIso: nowIso,
    appealExpiresAtIso,
    message: 'Appeal submitted — Pending Approval for 1 hour.',
  };
}

export const QC_STATUS_META = {
  PENDING_QC: { label: 'Awaiting QC', variant: 'warning' },
  ASSIGNED: { label: 'Assigned', variant: 'sky' },
  UNDER_REVIEW: { label: 'In Review', variant: 'sky' },
  PARTIALLY_APPROVED: { label: 'Partially Approved', variant: 'sky' },
  APPROVED: { label: 'Approved', variant: 'success' },
  REJECTED: { label: 'Rejected', variant: 'danger' },
  REVISION_REQUESTED: { label: 'Revision Requested', variant: 'orange' },
  RE_SUBMITTED: { label: 'Re-submitted', variant: 'warning' },
  RE_REVIEW_REQUIRED: { label: 'Re-review Required', variant: 'orange' },
};

export const QC_STATUS_FILTER_OPTIONS = [
  'ALL',
  'PENDING_QC',
  'UNDER_REVIEW',
  'PARTIALLY_APPROVED',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUESTED',
  'RE_SUBMITTED',
  'RE_REVIEW_REQUIRED',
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
    if (submission.appealStatus === 'PENDING_APPROVAL') {
      assignUpdate.appealStatus = 'RESOLVED_APPROVED';
    }
  } else if (action === 'request-revision' && submission.appealStatus === 'PENDING_APPROVAL') {
    assignUpdate.appealStatus = 'RESOLVED_REVISION';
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
