/**
 * FutureZar — Advanced Segment Video QC Frontend Client Service
 *
 * Primary Path: Cloudflare Worker `/api/qc/*` server-authoritative endpoints.
 * Fallback Path: Rules-enforced Firestore Spark operations when Worker routes are not yet deployed.
 */

import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';
import {
  DEFAULT_QC_REJECTION_REASONS,
  PAYMENT_MODELS,
  applySegmentMark,
  calculateQcPayableAmount,
  computeSegmentTotals,
  evaluateSubmissionQcResult,
  formatMsTimestamp,
  mergeAdjacentSegments,
  normalizeProjectQcPolicy,
  normalizeSegments,
  resetSegmentToPending,
  splitSegmentAt,
  updateSegmentBounds,
  validateCompleteTimeline,
} from '../../workers/futurezar-api/src/videoQcSegmentEngine';

export {
  DEFAULT_QC_REJECTION_REASONS,
  PAYMENT_MODELS,
  applySegmentMark,
  calculateQcPayableAmount,
  computeSegmentTotals,
  evaluateSubmissionQcResult,
  formatMsTimestamp,
  mergeAdjacentSegments,
  normalizeProjectQcPolicy,
  normalizeSegments,
  resetSegmentToPending,
  splitSegmentAt,
  updateSegmentBounds,
  validateCompleteTimeline,
};

async function callQcSegmentApi(path, { method = 'GET', body = null } = {}) {
  const baseUrl = resolveVideoApiBaseUrl();
  if (!baseUrl) return { fallback: true };
  const actor = auth?.currentUser;
  if (!actor) throw new Error('QC reviewer authentication required.');
  const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';

  try {
    const resp = await fetch(`${baseUrl}/api/qc${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
    if (resp.status === 404) return { fallback: true };
    const text = await resp.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      return { fallback: true };
    }
    if (!resp.ok || !data?.ok) {
      const err = new Error(data?.message || `QC API failed (HTTP ${resp.status}).`);
      err.httpStatus = resp.status;
      err.code = data?.status || 'QC_ERROR';
      throw err;
    }
    return { fallback: false, data };
  } catch (err) {
    if (err?.httpStatus && err.httpStatus !== 404) throw err;
    if (err?.code && err.code !== 'QC_ERROR') throw err;
    return { fallback: true };
  }
}

export async function fetchQcRejectionReasons() {
  const api = await callQcSegmentApi('/rejection-reasons');
  if (!api.fallback) return api.data.reasons || DEFAULT_QC_REJECTION_REASONS;
  if (db) {
    try {
      const snap = await getDoc(doc(db, 'system_config', 'qc_rejection_reasons'));
      if (snap.exists() && Array.isArray(snap.data()?.reasons) && snap.data().reasons.length > 0) {
        return snap.data().reasons;
      }
    } catch {
      // Fallback
    }
  }
  return DEFAULT_QC_REJECTION_REASONS;
}

export async function saveQcRejectionReasons(reasons) {
  const api = await callQcSegmentApi('/rejection-reasons', { method: 'POST', body: { reasons } });
  if (!api.fallback) return api.data;
  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('Admin authentication required.');
  await setDoc(doc(db, 'system_config', 'qc_rejection_reasons'), {
    reasons,
    updatedByUid: actor.uid,
    updatedByEmail: actor.email || '',
    updatedAtIso: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
  return { ok: true, reasons };
}

export async function fetchSubmissionSegments(submission, fallbackProject = null) {
  const submissionId = submission?.id;
  if (!submissionId) throw new Error('Submission ID required.');
  const api = await callQcSegmentApi(`/${encodeURIComponent(submissionId)}/segments`);
  if (!api.fallback) return api.data;

  // Firestore Spark fallback
  const originalDurationMs = Math.max(1000, Math.round(Number(submission.durationSec || 60) * 1000));
  let segDoc = null;
  let projDoc = fallbackProject;
  if (db) {
    try {
      const sSnap = await getDoc(doc(db, 'dataset_qc_segments', submissionId));
      if (sSnap.exists()) segDoc = sSnap.data();
    } catch {
      segDoc = null;
    }
    if (!projDoc && submission.projectId) {
      try {
        const pSnap = await getDoc(doc(db, 'dataset_projects', submission.projectId));
        if (pSnap.exists()) projDoc = { id: pSnap.id, ...pSnap.data() };
      } catch {
        projDoc = null;
      }
    }
  }

  const durMs = Math.max(1000, Math.round(Number(segDoc?.originalDurationMs || originalDurationMs)));
  const segments = normalizeSegments(segDoc?.segments, durMs, {
    submissionId,
    candidateUid: submission.candidateUid,
    candidateId: submission.candidateId,
    projectId: submission.projectId,
    taskId: submission.taskId,
    version: Number(segDoc?.version || 1),
  });
  const reasons = await fetchQcRejectionReasons();
  return {
    ok: true,
    submissionId,
    originalDurationMs: durMs,
    segments,
    totals: computeSegmentTotals(segments, durMs),
    version: Number(segDoc?.version || 1),
    versions: Array.isArray(segDoc?.versions) ? segDoc.versions : [],
    projectPolicy: normalizeProjectQcPolicy(projDoc?.qcPolicy),
    projectRate: {
      hourlyRateInr: Number(projDoc?.hourlyRateInr || 0),
      paymentModel: projDoc?.paymentModel || 'PER_APPROVED_HOUR',
      unitRateInr: Number(projDoc?.unitRateInr ?? projDoc?.hourlyRateInr ?? 0),
    },
    rejectionReasons: reasons.filter(
      (r) => r.active !== false && (!r.projectId || r.projectId === submission.projectId)
    ),
  };
}

export async function saveSubmissionSegmentsDraft({ submissionId, originalDurationMs, segments }) {
  const api = await callQcSegmentApi(`/${encodeURIComponent(submissionId)}/segments/draft`, {
    method: 'PUT',
    body: { originalDurationMs, segments },
  });
  if (!api.fallback) return api.data;

  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('QC reviewer authentication required.');
  const totals = computeSegmentTotals(segments, originalDurationMs);
  await setDoc(
    doc(db, 'dataset_qc_segments', submissionId),
    {
      submissionId,
      originalDurationMs,
      segments,
      totals,
      draftSaved: true,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email || '',
      updatedAtIso: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  return { ok: true, draftSaved: true, segments, totals };
}

export async function finalizeSubmissionSegments({
  submission,
  project = null,
  originalDurationMs,
  segments,
  qcNotes = '',
  overrideAction = '',
}) {
  const submissionId = submission?.id;
  const api = await callQcSegmentApi(`/${encodeURIComponent(submissionId)}/segments/finalize`, {
    method: 'POST',
    body: { originalDurationMs, segments, qcNotes, overrideAction },
  });
  if (!api.fallback) return api.data;

  // Spark fallback (strict complete timeline validation)
  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('QC reviewer authentication required.');
  const check = validateCompleteTimeline(segments, originalDurationMs);
  if (!check.valid) throw new Error(check.errors[0]);

  const qcResult =
    overrideAction === 'REVISION_REQUESTED'
      ? {
          qcStatus: 'REVISION_REQUESTED',
          assignmentStatus: 'Revision Requested',
          approvalStatus: 'Revision Requested',
          reason: qcNotes || 'Revision requested after segment review.',
        }
      : evaluateSubmissionQcResult(check.totals, project?.qcPolicy);

  const paymentCalc = calculateQcPayableAmount({
    totals: check.totals,
    project: project || {},
    qcResult,
  });

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(
    doc(db, 'dataset_qc_segments', submissionId),
    {
      submissionId,
      assignmentId: submission.assignmentId || submissionId,
      candidateUid: submission.candidateUid || '',
      projectId: submission.projectId || '',
      taskId: submission.taskId || '',
      originalDurationMs,
      segments,
      totals: check.totals,
      finalQcStatus: qcResult.qcStatus,
      paymentCalculationSnapshot: paymentCalc,
      finalized: true,
      finalizedByUid: actor.uid,
      finalizedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.update(doc(db, 'dataset_video_submissions', submissionId), {
    qcStatus: qcResult.qcStatus,
    approvalStatus: qcResult.approvalStatus,
    approvedDurationMs: check.totals.approvedDurationMs,
    rejectedDurationMs: check.totals.rejectedDurationMs,
    approvedPct: check.totals.approvedPct,
    approvedHours: check.totals.approvedHours,
    paymentCalculationSnapshot: paymentCalc,
    reviewedBy: actor.uid,
    reviewedByEmail: actor.email || '',
    reviewedAt: serverTimestamp(),
    qcNotes: qcNotes || qcResult.reason,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'dataset_task_assignments', submission.assignmentId || submissionId), {
    status: qcResult.assignmentStatus,
    qcStatus: qcResult.qcStatus,
    approvalStatus: qcResult.approvalStatus,
    qcNotes: qcNotes || qcResult.reason,
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();

  return {
    ok: true,
    finalized: true,
    submissionId,
    qcResult,
    totals: check.totals,
    payment: paymentCalc,
    segments,
  };
}
