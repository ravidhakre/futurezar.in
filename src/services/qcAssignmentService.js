/**
 * FutureZar Module B — QC Team Management, Assignment, Bulk Assignment & QC Staff Review Service
 *
 * Uses Cloudflare Worker trusted endpoints (`/api/qc-assignments/assign`, `/api/qc-assignments/bulk`,
 * `/api/qc/:id/start-review`) when `VITE_VIDEO_API_BASE_URL` is configured, with Spark-compatible
 * Firestore Rules-enforced fallback for local/unconfigured Worker testing.
 *
 * Re-exports pure assignment/workload helpers from `workers/futurezar-api/src/qcAssignmentEngine.js`
 * so frontend and Worker execute identical workload, round-robin, and KPI logic.
 */

import {
  collection,
  doc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { createBackblazeB2StorageAdapter } from './videoStorageAdapter';
import { logPlatformActivity } from './superAdminService';
import {
  DEFAULT_QC_MAX_WORKLOAD,
  QC_ASSIGNMENT_STATUSES,
  QC_ASSIGNMENT_STATUS_META,
  QC_PRIORITIES,
  computeActiveWorkloadsByReviewer,
  computeQcTeamMetrics,
  computeSuperAdminQcQueueSummary,
  isEligibleQcReviewer,
  isQcStaffMember,
  isSubmissionActiveForWorkload,
  isSubmissionOverdue,
  normalizeQcAssignmentStatus,
  resolveStaffMaxWorkload,
  selectEligibleQcReviewer,
} from '../../workers/futurezar-api/src/qcAssignmentEngine';

export {
  DEFAULT_QC_MAX_WORKLOAD,
  QC_ASSIGNMENT_STATUSES,
  QC_ASSIGNMENT_STATUS_META,
  QC_PRIORITIES,
  computeActiveWorkloadsByReviewer,
  computeQcTeamMetrics,
  computeSuperAdminQcQueueSummary,
  isEligibleQcReviewer,
  isQcStaffMember,
  isSubmissionActiveForWorkload,
  isSubmissionOverdue,
  normalizeQcAssignmentStatus,
  resolveStaffMaxWorkload,
  selectEligibleQcReviewer,
};

/**
 * Super Admin updates QC workload capacity, skills/expertise tags, and availability
 * directly on an existing `staff_profiles/{staffUid}` record (zero duplicate accounts).
 */
export async function updateQcStaffConfiguration({
  staffUid,
  qcMaxActiveWorkload,
  qcSkills = [],
  qcAvailable = true,
  firestoreDb = db,
  authInstance = auth,
}) {
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');
  if (!firestoreDb) throw new Error('Cloud Firestore is not initialized.');
  if (!staffUid) throw new Error('Staff UID is required.');

  const cap = Number(qcMaxActiveWorkload);
  if (!Number.isFinite(cap) || cap < 1 || cap > 500) {
    throw new Error('Maximum active workload must be between 1 and 500.');
  }

  const cleanSkills = Array.from(
    new Set(
      (Array.isArray(qcSkills) ? qcSkills : String(qcSkills || '').split(','))
        .map((s) => String(s || '').trim().slice(0, 60))
        .filter(Boolean)
    )
  ).slice(0, 20);

  await updateDoc(doc(firestoreDb, 'staff_profiles', staffUid), {
    qcMaxActiveWorkload: Math.round(cap),
    qcSkills: cleanSkills,
    qcAvailable: Boolean(qcAvailable),
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: 'QC_STAFF_CONFIG_UPDATED',
    targetCollection: 'staff_profiles',
    targetId: staffUid,
    summary: `Updated QC staff workload capacity to ${Math.round(cap)} (available: ${Boolean(qcAvailable)}, skills: ${cleanSkills.join(', ') || 'General'}).`,
  }).catch(() => {});

  return {
    ok: true,
    staffUid,
    qcMaxActiveWorkload: Math.round(cap),
    qcSkills: cleanSkills,
    qcAvailable: Boolean(qcAvailable),
  };
}

async function callWorkerQcAssignmentApi(path, body, { storageAdapter, authInstance }) {
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';
  const url = `${storageAdapter.apiBaseUrl}${path}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw Object.assign(new Error(data?.message || `QC assignment API failed (HTTP ${resp.status}).`), {
      code: data?.status || 'QC_ASSIGNMENT_FAILED',
      httpStatus: resp.status,
      data,
    });
  }
  return data;
}

/**
 * Super Admin single manual assign or reassign (never changes candidate `qcStatus`).
 */
export async function assignOrReassignQcSubmission({
  submission,
  reviewer,
  reason = '',
  priority = 'NORMAL',
  reviewDeadline = '',
  confirmActiveReassign = false,
  storageAdapter = createBackblazeB2StorageAdapter(),
  firestoreDb = db,
  authInstance = auth,
}) {
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');
  if (!submission?.id) throw new Error('Submission record is required.');
  const reviewerUid = String(reviewer?.uid || reviewer?.id || '').trim();
  if (!reviewerUid) throw new Error('Select an eligible QC reviewer.');

  const isReassign = Boolean(submission.assignedQcUid);
  const cleanReason = String(reason || '').trim().slice(0, 500);
  if (isReassign && cleanReason.length < 3) {
    throw new Error('A reassignment reason (at least 3 characters) is required.');
  }

  if (storageAdapter.apiBaseUrl) {
    return callWorkerQcAssignmentApi(
      '/api/qc-assignments/assign',
      {
        submissionId: submission.id,
        reviewerUid,
        reason: cleanReason,
        priority,
        reviewDeadline,
        confirmActiveReassign,
      },
      { storageAdapter, authInstance }
    );
  }

  if (!firestoreDb) throw new Error('Cloud Firestore is not initialized.');
  const prevStatus = normalizeQcAssignmentStatus(submission);
  const qcStatus = String(submission.qcStatus || 'PENDING_QC').toUpperCase();
  if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus) || prevStatus === QC_ASSIGNMENT_STATUSES.COMPLETED) {
    throw new Error('Completed QC reviews cannot be reassigned.');
  }
  if (submission.assignedQcUid === reviewerUid) {
    throw new Error('This submission is already assigned to the selected QC reviewer.');
  }
  if (prevStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW && !confirmActiveReassign) {
    throw new Error('Confirm active review reassignment before proceeding.');
  }

  const nextStatus = isReassign ? QC_ASSIGNMENT_STATUSES.REASSIGNED : QC_ASSIGNMENT_STATUSES.ASSIGNED;
  const nowIso = new Date().toISOString();
  const batch = writeBatch(firestoreDb);
  batch.update(doc(firestoreDb, 'dataset_video_submissions', submission.id), {
    qcAssignmentStatus: nextStatus,
    assignedQcUid: reviewerUid,
    assignedQcName: reviewer.fullName || reviewer.email || 'QC Reviewer',
    assignedQcEmail: reviewer.email || '',
    assignedQcAt: nowIso,
    qcAssignmentMode: isReassign ? 'REASSIGNED' : 'MANUAL',
    qcPriority: QC_PRIORITIES.includes(priority) ? priority : 'NORMAL',
    ...(reviewDeadline ? { qcReviewDeadline: reviewDeadline } : {}),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(firestoreDb, 'qc_assignment_history')), {
    submissionId: submission.id,
    assignmentId: submission.assignmentId || submission.id,
    action: isReassign ? 'REASSIGNED' : 'MANUAL_ASSIGNED',
    previousReviewerUid: submission.assignedQcUid || '',
    previousReviewerName: submission.assignedQcName || '',
    previousReviewerEmail: submission.assignedQcEmail || '',
    newReviewerUid: reviewerUid,
    newReviewerName: reviewer.fullName || reviewer.email || 'QC Reviewer',
    newReviewerEmail: reviewer.email || '',
    previousAssignmentStatus: prevStatus,
    newAssignmentStatus: nextStatus,
    reason: cleanReason || 'Manual assignment by Super Admin.',
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    actorRole: 'super_admin',
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  return { ok: true, submissionId: submission.id, qcAssignmentStatus: nextStatus, assignedQcUid: reviewerUid };
}

/**
 * Super Admin bulk assign, bulk reassign, or auto-assign selected submissions.
 * Never silently skips failed assignments — returns exact `{ succeededCount, failedCount, results }`.
 */
export async function executeBulkQcAssignment({
  mode = 'assign', // 'assign' | 'reassign' | 'auto'
  submissions = [],
  reviewer = null,
  staffList = [],
  allSubmissions = [],
  reason = '',
  priority = 'NORMAL',
  confirmActiveReassign = false,
  storageAdapter = createBackblazeB2StorageAdapter(),
  firestoreDb = db,
  authInstance = auth,
}) {
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');
  const submissionIds = submissions.map((s) => s.id).filter(Boolean);
  if (submissionIds.length === 0) throw new Error('Select at least one video submission.');

  if (storageAdapter.apiBaseUrl) {
    return callWorkerQcAssignmentApi(
      '/api/qc-assignments/bulk',
      {
        mode,
        submissionIds,
        reviewerUid: reviewer?.uid || reviewer?.id || '',
        reason,
        priority,
        confirmActiveReassign,
      },
      { storageAdapter, authInstance }
    );
  }

  // Spark direct fallback
  const activeCounts = computeActiveWorkloadsByReviewer(allSubmissions);
  let rrState = null;
  const results = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (const sub of submissions) {
    try {
      let chosen = reviewer;
      if (mode === 'auto') {
        const pick = selectEligibleQcReviewer({
          staffList,
          activeCountsByUid: activeCounts,
          submission: sub,
          roundRobinState: rrState,
        });
        if (!pick.assigned || !pick.reviewer) {
          failedCount += 1;
          results.push({ submissionId: sub.id, ok: false, code: 'NO_ELIGIBLE_REVIEWER', message: 'No active QC reviewer below workload capacity.' });
          continue;
        }
        chosen = pick.reviewer;
      }
      await assignOrReassignQcSubmission({
        submission: sub,
        reviewer: chosen,
        reason: reason || (mode === 'auto' ? 'Bulk auto-assigned by Super Admin.' : 'Bulk assigned by Super Admin.'),
        priority,
        confirmActiveReassign,
        storageAdapter: { apiBaseUrl: '' },
        firestoreDb,
        authInstance,
      });
      if (sub.assignedQcUid && activeCounts[sub.assignedQcUid] > 0) activeCounts[sub.assignedQcUid] -= 1;
      const cUid = chosen.uid || chosen.id;
      activeCounts[cUid] = (activeCounts[cUid] || 0) + 1;
      rrState = { lastAssignedQcUid: cUid };
      succeededCount += 1;
      results.push({ submissionId: sub.id, ok: true, assignedQcUid: cUid, assignedQcName: chosen.fullName || chosen.email });
    } catch (err) {
      failedCount += 1;
      results.push({ submissionId: sub.id, ok: false, code: err?.code || 'FAILED', message: err?.message || 'Assignment failed.' });
    }
  }

  return {
    ok: failedCount === 0,
    mode,
    totalRequested: submissions.length,
    succeededCount,
    failedCount,
    results,
  };
}

/**
 * Marks an assigned submission as `IN_REVIEW` (never modifies candidate `qcStatus`).
 */
export async function markQcSubmissionInReview({
  submission,
  storageAdapter = createBackblazeB2StorageAdapter(),
  firestoreDb = db,
  authInstance = auth,
}) {
  const actor = authInstance?.currentUser;
  if (!actor || !submission?.id) return { ok: false };
  const prevStatus = normalizeQcAssignmentStatus(submission);
  if (prevStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW || prevStatus === QC_ASSIGNMENT_STATUSES.COMPLETED) {
    return { ok: true, qcAssignmentStatus: prevStatus };
  }

  if (storageAdapter.apiBaseUrl) {
    return callWorkerQcAssignmentApi(
      `/api/qc/${encodeURIComponent(submission.id)}/start-review`,
      {},
      { storageAdapter, authInstance }
    );
  }

  if (!firestoreDb) return { ok: false };
  const batch = writeBatch(firestoreDb);
  batch.update(doc(firestoreDb, 'dataset_video_submissions', submission.id), {
    qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.IN_REVIEW,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(collection(firestoreDb, 'qc_assignment_history')), {
    submissionId: submission.id,
    assignmentId: submission.assignmentId || submission.id,
    action: 'REVIEW_STARTED',
    previousReviewerUid: submission.assignedQcUid || '',
    previousReviewerName: submission.assignedQcName || '',
    previousReviewerEmail: submission.assignedQcEmail || '',
    newReviewerUid: submission.assignedQcUid || actor.uid,
    newReviewerName: submission.assignedQcName || actor.email || '',
    newReviewerEmail: submission.assignedQcEmail || actor.email || '',
    previousAssignmentStatus: prevStatus,
    newAssignmentStatus: QC_ASSIGNMENT_STATUSES.IN_REVIEW,
    reason: 'Reviewer opened video for QC inspection.',
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    actorRole: 'qc_staff',
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  return { ok: true, qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.IN_REVIEW };
}
