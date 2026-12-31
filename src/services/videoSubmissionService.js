/**
 * FutureZar Phase 3 — Dataset Video Submission Metadata Service
 *
 * Security & Architecture Invariants:
 * 1. Firestore stores SUBMISSION METADATA ONLY (`dataset_video_submissions/{assignmentId}`).
 *    NEVER stores binary video blobs, base64 strings, data URLs, or blob URLs in Firestore.
 * 2. Deterministic document ID (`${assignmentId}` = `${taskId}_${candidateUid}`) prevents
 *    duplicate submissions per candidate per task at both service and Firestore Rules layers.
 * 3. NEVER pretends a Backblaze B2 upload succeeded: only writes `dataset_video_submissions`
 *    and transitions `dataset_task_assignments` to `Submitted` AFTER the storage adapter
 *    confirms a genuine permanent Backblaze B2 upload.
 * 4. Candidate writes fixed initial `qcStatus: 'PENDING_QC'` and `approvalStatus: 'Pending'`
 *    and can NEVER update QC status, approval status, or admin fields afterwards.
 */

import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveProjectOwnershipType } from './datasetProjectsService';
import { parseVideoMimeDetails, validateRecordedVideo } from './videoRecordingEngine';
import { B2_STORAGE_PROVIDER, createBackblazeB2StorageAdapter } from './videoStorageAdapter';

export const VIDEO_SUBMISSION_QC_STATUSES = [
  'PENDING_QC',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
];

export const FORBIDDEN_BINARY_FIELD_KEYS = [
  'videoData',
  'videoBytes',
  'blob',
  'base64',
  'chunks',
  'buffer',
  'arrayBuffer',
  'dataUrl',
  'blobUrl',
];

/**
 * Runtime guard ensuring zero binary video payloads or data/blob URLs can ever be sent to Firestore.
 */
export function assertNoBinarySubmissionPayload(payload = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Submission metadata payload must be an object.');
  }

  for (const key of Object.keys(payload)) {
    if (FORBIDDEN_BINARY_FIELD_KEYS.includes(key)) {
      throw new Error(`Binary field "${key}" is strictly prohibited in Firestore metadata.`);
    }
    const val = payload[key];
    if (typeof Blob !== 'undefined' && val instanceof Blob) {
      throw new Error(`Blob value for "${key}" cannot be stored in Firestore.`);
    }
    if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
      throw new Error(`Binary buffer for "${key}" cannot be stored in Firestore.`);
    }
    if (typeof val === 'string' && /^(data:|blob:)/i.test(val.trim())) {
      throw new Error(`Inline data/blob URL in "${key}" cannot be stored in Firestore.`);
    }
  }
}

/**
 * Builds the strictly allowlisted Firestore metadata document for `dataset_video_submissions/{assignmentId}`.
 */
export function buildVideoSubmissionMetadataPayload({
  assignment,
  recording,
  uploadResult,
  candidateNotes = '',
}) {
  if (!assignment?.id || !assignment?.taskId || !assignment?.projectId || !assignment?.candidateUid) {
    throw new Error('Valid assigned task record is required.');
  }
  if (!uploadResult?.uploaded || !uploadResult?.objectKey) {
    throw new Error('Confirmed Backblaze B2 upload result is required before creating submission metadata.');
  }

  const mimeType = String(recording?.mimeType || recording?.blob?.type || 'video/webm').trim();
  const { codec, extension } = parseVideoMimeDetails(mimeType);
  const fileSizeBytes = Math.round(Number(recording?.sizeBytes ?? recording?.blob?.size ?? 0));
  const durationSec = Math.max(1, Math.round(Number(recording?.durationSec || 0)));

  const payload = {
    assignmentId: assignment.id,
    projectId: assignment.projectId,
    projectName: String(assignment.projectName || '').trim(),
    taskId: assignment.taskId,
    taskTitle: String(assignment.taskTitle || '').trim(),
    ownershipType: resolveProjectOwnershipType(assignment),
    language: String(assignment.language || 'English').trim(),
    candidateUid: assignment.candidateUid,
    candidateId: String(assignment.candidateId || '').trim(),
    candidateName: String(assignment.candidateName || 'Candidate').trim(),
    candidateEmail: String(assignment.candidateEmail || '').trim().toLowerCase(),
    storageProvider: uploadResult.provider || B2_STORAGE_PROVIDER,
    storageBucket: String(uploadResult.bucket || 'private-b2-bucket').trim(),
    storageObjectKey: String(uploadResult.objectKey).trim(),
    storageEtag: String(uploadResult.etag || '').trim(),
    storageStatus: 'UPLOADED',
    mimeType,
    codec: String(recording?.codec || codec || '').trim(),
    fileExtension: extension,
    fileSizeBytes,
    durationSec,
    width: Math.max(0, Math.round(Number(recording?.width || 0))),
    height: Math.max(0, Math.round(Number(recording?.height || 0))),
    hasAudio: Boolean(recording?.hasAudio),
    cameraFacingMode: String(recording?.cameraFacingMode || 'unknown').trim(),
    recordedAtClientIso: String(recording?.recordedAtClientIso || new Date().toISOString()),
    candidateNotes: String(candidateNotes || '').trim().slice(0, 500),
    ...(recording?.qualityReport && typeof recording.qualityReport === 'object'
      ? {
          qualityReport: {
            state: String(recording.qualityReport.state || 'GOOD').slice(0, 24),
            technicalQualityScore: Math.max(
              0,
              Math.min(100, Math.round(Number(recording.qualityReport.technicalQualityScore || 0)))
            ),
            profileId: String(recording.qualityReport.profileId || 'GENERAL_STANDARD').slice(0, 64),
            profileLabel: String(recording.qualityReport.profileLabel || 'Standard Task Recording').slice(0, 80),
            datasetSuitability: String(recording.qualityReport.datasetSuitability || 'MANUAL_QC_REQUIRED').slice(0, 48),
            taskExecutionQuality: 'MANUAL_QC_REQUIRED',
            originalVideoPreserved: true,
            reasons: Array.isArray(recording.qualityReport.reasons)
              ? recording.qualityReport.reasons.slice(0, 6).map((r) => String(r || '').slice(0, 180))
              : [],
            recommendations: Array.isArray(recording.qualityReport.recommendations)
              ? recording.qualityReport.recommendations.slice(0, 6).map((r) => String(r || '').slice(0, 180))
              : [],
          },
        }
      : {}),
    qcStatus: 'PENDING_QC',
    approvalStatus: 'Pending',
  };

  assertNoBinarySubmissionPayload(payload);
  return payload;
}

/**
 * Checks whether a submission metadata document already exists for this task assignment.
 */
export async function getTaskVideoSubmission(assignmentId, firestoreDb = db) {
  if (!firestoreDb || !assignmentId) return null;
  const snap = await getDoc(doc(firestoreDb, 'dataset_video_submissions', assignmentId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() };
}

/**
 * End-to-end submission workflow:
 * 1. Verifies candidate auth + task ownership + duplicate prevention + recording validation.
 * 2. Streams video directly to private Backblaze B2 via the injected storage adapter.
 *    If B2 infrastructure is not configured yet, fails closed honestly WITHOUT discarding
 *    the local recording and WITHOUT writing fake metadata to Firestore.
 * 3. Atomically writes `dataset_video_submissions/{assignmentId}` metadata and updates
 *    `dataset_task_assignments/{assignmentId}` status to `Submitted`.
 */
export async function submitTaskVideoRecording({
  assignment,
  recording,
  candidateNotes = '',
  reservationId = '',
  allowedRecordingDurationSec = 0,
  allowMultiSession = false,
  storageAdapter = createBackblazeB2StorageAdapter(),
  maxFileSizeBytes,
  allowQcReviewOnSoftChecks = false,
  onUploadProgress,
  onStageChange,
  signal,
  firestoreDb = db,
  authInstance = auth,
} = {}) {
  const actor = authInstance?.currentUser;
  if (!actor) {
    return {
      ok: false,
      submitted: false,
      uploaded: false,
      status: 'UNAUTHENTICATED',
      message: 'Please sign in with your verified candidate account before submitting.',
    };
  }

  if (!assignment?.id) {
    return {
      ok: false,
      submitted: false,
      uploaded: false,
      status: 'ASSIGNMENT_NOT_FOUND',
      message: 'Task assignment details could not be verified.',
    };
  }

  // 1. Check for existing submission (duplicate prevention — Revision Requested is explicitly permitted)
  let existingSubmission = null;
  if (firestoreDb) {
    try {
      existingSubmission = await getTaskVideoSubmission(assignment.id, firestoreDb);
    } catch {
      // Firestore rules & Worker also enforce duplicate prevention
    }
  }

  // 2. Validate recording + ownership + task status + duplicate guard + active upload limit + shared capacity
  const validation = validateRecordedVideo({
    assignment,
    currentUserUid: actor.uid,
    existingSubmission,
    recording,
    allowedRecordingDurationSec,
    allowMultiSession: Boolean(allowMultiSession || reservationId),
    ...(maxFileSizeBytes !== undefined ? { maxFileSizeBytes } : {}),
  });

  // When candidate submits for QC review (`allowQcReviewOnSoftChecks: true`), soft checks like
  // audio track never block submission, while hard boundaries (ownership, duplicate, format,
  // fileSize, minDuration >= 60s, and maxDuration <= reserved shared capacity) remain enforced!
  const hardBlockingCheckIds = new Set([
    'ownership',
    'duplicate',
    'taskStatus',
    'format',
    'fileSize',
    'minDuration',
    'maxDuration',
  ]);
  const blockingChecks = allowQcReviewOnSoftChecks
    ? (validation.checks || []).filter((c) => !c.passed && hardBlockingCheckIds.has(c.id))
    : [];
  const isBlocked = allowQcReviewOnSoftChecks ? blockingChecks.length > 0 : !validation.valid;

  if (isBlocked) {
    const firstErr = allowQcReviewOnSoftChecks
      ? blockingChecks[0]?.detail || validation.errors[0]
      : validation.errors[0];
    return {
      ok: false,
      submitted: false,
      uploaded: false,
      status: 'VALIDATION_FAILED',
      message: firstErr || 'Recording failed validation checks.',
      validation,
    };
  }

  // 3. Upload video via Cloudflare Worker + Backblaze B2 private storage adapter
  //    Pass a live `getIdToken` callback so long multipart uploads (> 60 min) always refresh Firebase ID tokens cleanly.
  const getIdToken = typeof actor.getIdToken === 'function' ? () => actor.getIdToken() : undefined;
  const idToken = getIdToken ? await getIdToken() : '';
  const uploadResult = await storageAdapter.uploadVideo({
    blob: recording.blob,
    recording,
    candidateNotes,
    metadata: {
      assignmentId: assignment.id,
      projectId: assignment.projectId,
      taskId: assignment.taskId,
      candidateUid: actor.uid,
      ownershipType: resolveProjectOwnershipType(assignment),
      mimeType: recording.mimeType || recording.blob?.type,
      durationSec: recording.metadataDurationSec || recording.durationSec,
      ...(reservationId ? { reservationId } : {}),
    },
    idToken,
    getIdToken,
    ...(maxFileSizeBytes !== undefined ? { maxFileSizeBytes } : {}),
    onProgress: onUploadProgress,
    onStageChange,
    signal,
  });

  if (!uploadResult?.ok || !uploadResult?.uploaded) {
    return {
      ok: false,
      submitted: false,
      uploaded: false,
      status: uploadResult?.status || 'STORAGE_NOT_CONFIGURED',
      message:
        uploadResult?.message ||
        'Cloudflare Worker / Backblaze B2 upload infrastructure is not configured yet. Your recording has been preserved.',
      missingInfrastructure: uploadResult?.missingInfrastructure || [],
      uploadResult,
    };
  }

  // 4A. Production Phase 4 path: Cloudflare Worker verified B2 object via HEAD and atomically committed Firestore!
  if (uploadResult.serverVerified && uploadResult.submitted) {
    return {
      ok: true,
      submitted: true,
      uploaded: true,
      verified: true,
      status: 'SUBMITTED',
      submissionId: uploadResult.submissionId || assignment.id,
      canContinueRecording: Boolean(uploadResult.canContinueRecording),
      capacity: uploadResult.capacity || null,
      metadata: uploadResult.metadata || null,
      message:
        uploadResult.message ||
        'Recording verified in private Backblaze B2 storage and submitted for QC review.',
    };
  }

  if (!firestoreDb) {
    return {
      ok: false,
      submitted: false,
      uploaded: true,
      status: 'FIRESTORE_UNAVAILABLE',
      message: 'Cloud Firestore is not initialized to save submission metadata.',
      uploadResult,
    };
  }

  // 4B. Direct Firestore atomic batch fallback (used only in isolated unit/emulator tests with mock adapters)
  const metadata = buildVideoSubmissionMetadataPayload({
    assignment,
    recording,
    uploadResult,
    candidateNotes,
  });

  const batch = writeBatch(firestoreDb);
  const submissionRef = doc(firestoreDb, 'dataset_video_submissions', assignment.id);
  const assignmentRef = doc(firestoreDb, 'dataset_task_assignments', assignment.id);

  batch.set(submissionRef, {
    ...metadata,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(assignmentRef, {
    status: 'Submitted',
    candidateNotes: metadata.candidateNotes,
    latestSubmissionId: assignment.id,
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  return {
    ok: true,
    submitted: true,
    uploaded: true,
    status: 'SUBMITTED',
    submissionId: assignment.id,
    metadata,
    message: 'Recording uploaded to private Backblaze B2 storage and submitted for QC review.',
  };
}
