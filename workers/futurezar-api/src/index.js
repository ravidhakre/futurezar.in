/**
 * FutureZar Phase 4 — Cloudflare Worker Backend API
 *
 * Production Routes:
 *   GET  /api/health
 *   POST /api/b2-presign
 *   POST /api/b2-complete
 *   GET  /api/b2-playback/:submissionId
 *   GET  /api/b2-download/:submissionId
 *   POST /api/b2-export-links
 *   POST /api/qc/:submissionId/approve
 *   POST /api/qc/:submissionId/reject
 *   POST /api/qc/:submissionId/request-revision
 *
 * Security & Architecture Invariants:
 * 1. NEVER accepts video binary data through Worker request bodies (16 KB strict JSON cap).
 * 2. Verifies Firebase Auth ID tokens cryptographically (RS256) on every protected route.
 * 3. NEVER trusts frontend role claims — checks authoritative token custom claim & Firestore staff_profiles.
 * 4. Server generates deterministic candidate-scoped B2 object keys (never trusts client object keys).
 * 5. `/api/b2-complete` verifies uploaded object existence, byte size, and content-type via B2 S3 HEAD
 *    before writing Firestore metadata and atomically transitioning assignment -> `Submitted`.
 * 6. Never exposes B2 secrets or Firebase service account keys in responses or logs.
 */

import { verifyFirebaseIdToken } from './firebaseAuth.js';
import {
  ALLOWED_VIDEO_MIME_TYPES,
  buildSafeB2ObjectKey,
  generateB2PresignedUrl,
  getB2Config,
  verifyB2ObjectExists,
} from './b2Signer.js';
import {
  createFirestoreRestClient,
  getFirebaseServiceAccountConfig,
} from './firestoreRest.js';

const MAX_JSON_BODY_BYTES = 16 * 1024; // 16 KB cap — prevents binary video streaming through Worker
const DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
const MIN_VIDEO_FILE_SIZE_BYTES = 1024; // 1 KB
const MAX_BULK_EXPORT_BATCH_SIZE = 50;
const VALID_OWNERSHIP_TYPES = ['CLIENT_PROJECT', 'FUTUREZAR_OWNED_DATASET'];
const PRESIGN_ELIGIBLE_STATUSES = ['Pending', 'Assigned', 'In Progress', 'Revision Requested'];
const DURATION_ROUNDING_TOLERANCE_SEC = 2;
const MIN_PLAUSIBLE_VIDEO_BYTES_PER_SEC = 4000; // ~32 kbps conservative floor to block tiny-file duration spoofing

function resolveAuthoritativeRequiredDurationSec(assignment, task) {
  const candidates = [
    Number(task?.requiredDurationSeconds),
    Number(assignment?.requiredDurationSeconds),
    Number(task?.requiredDurationMinutes) * 60,
    Number(assignment?.requiredDurationMinutes) * 60,
    Number(task?.recordingRequirements?.minDurationSec),
    Number(assignment?.recordingRequirements?.minDurationSec),
  ];
  for (const val of candidates) {
    if (Number.isFinite(val) && val > 0) {
      return Math.round(val);
    }
  }
  return 0;
}

function sanitizeAttemptSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    attemptNumber: Math.max(1, Math.round(Number(raw.attemptNumber || 1))),
    retakeCount: Math.max(0, Math.round(Number(raw.retakeCount || 0))),
    startedAtIso: String(raw.startedAtIso || '').slice(0, 64),
    endedAtIso: String(raw.endedAtIso || '').slice(0, 64),
    activeDurationSec: Math.max(0, Math.round(Number(raw.activeDurationSec || 0))),
    pauseDurationSec: Math.max(0, Math.round(Number(raw.pauseDurationSec || 0))),
    metadataDurationSec:
      Number.isFinite(Number(raw.metadataDurationSec)) && Number(raw.metadataDurationSec) > 0
        ? Math.round(Number(raw.metadataDurationSec) * 10) / 10
        : null,
  };
}

function resolveSubmissionOwnershipType(record) {
  const raw = String(record?.ownershipType || '').trim().toUpperCase();
  if (raw === 'FUTUREZAR_OWNED_DATASET') return 'FUTUREZAR_OWNED_DATASET';
  return 'CLIENT_PROJECT';
}

function buildSafeDownloadFilename(submission, submissionId) {
  const clean = (s, fb) =>
    String(s || fb)
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 40) || fb;
  const ext = String(submission?.fileExtension || submission?.storageObjectKey?.split('.').pop() || 'mp4')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '') || 'mp4';
  const ow = resolveSubmissionOwnershipType(submission) === 'FUTUREZAR_OWNED_DATASET' ? 'FZ' : 'CLIENT';
  return `${ow}_${clean(submission?.projectName, 'project')}_${clean(submissionId, 'video')}.${ext}`;
}

async function writeWorkerAuditLog(firestore, { action, actor, targetId, summary, metadata = {}, nowIso }) {
  try {
    const safeMetadata = {};
    for (const [k, v] of Object.entries(metadata || {})) {
      if (/(url|secret|token|signature|password|key)/i.test(k)) continue;
      safeMetadata[k] = v;
    }
    const logId = generateSafeId('audit');
    await firestore.setDoc('platform_activity_logs', logId, {
      action,
      actorUid: actor.uid,
      actorEmail: actor.email || '',
      targetCollection: 'dataset_video_submissions',
      targetId: String(targetId || ''),
      summary: String(summary || action),
      metadata: safeMetadata,
      createdAt: nowIso,
    });
  } catch {
    // Non-blocking audit log safety
  }
}

function parseAllowedOrigins(env = {}) {
  const raw = String(
    env.ALLOWED_ORIGINS ||
      'https://futurezar.ai,https://www.futurezar.ai,http://localhost:5173,http://127.0.0.1:5173'
  );
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

function buildCorsHeaders(request, env = {}) {
  const origin = request.headers.get('Origin') || '';
  const allowed = parseAllowedOrigins(env);
  const matchedOrigin = allowed.includes(origin) ? origin : allowed[0] || 'https://futurezar.ai';

  return {
    'Access-Control-Allow-Origin': matchedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body, status, request, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(request, env),
    },
  });
}

function generateSafeId(prefix = 'id') {
  const randomBytes = new Uint8Array(12);
  crypto.getRandomValues(randomBytes);
  let hex = '';
  for (let i = 0; i < randomBytes.length; i += 1) {
    hex += randomBytes[i].toString(16).padStart(2, '0');
  }
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

async function parseBoundedJsonBody(request) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    throw Object.assign(
      new Error('Video binary uploads must NEVER be sent through the Worker API. Send JSON metadata only.'),
      { code: 'BINARY_UPLOAD_NOT_ALLOWED_ON_API', httpStatus: 413 }
    );
  }
  const text = await request.text();
  if (text.length > MAX_JSON_BODY_BYTES) {
    throw Object.assign(
      new Error('Request payload exceeds 16 KB JSON metadata limit.'),
      { code: 'BINARY_UPLOAD_NOT_ALLOWED_ON_API', httpStatus: 413 }
    );
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), {
      code: 'INVALID_JSON',
      httpStatus: 400,
    });
  }
}

async function authenticateCaller(request, env, deps) {
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw Object.assign(new Error('Missing Firebase Authorization Bearer token.'), {
      code: 'UNAUTHENTICATED',
      httpStatus: 401,
    });
  }
  const verifyFn = deps.verifyToken || verifyFirebaseIdToken;
  return verifyFn(match[1].trim(), {
    projectId: String(env.FIREBASE_PROJECT_ID || 'futurezar-b9ba2').trim(),
    fetchImpl: deps.fetchImpl || fetch,
    nowSec: deps.nowSec,
  });
}

/**
 * Authoritative server-side QC reviewer check.
 * Allows verified `super_admin` OR an active staff member with explicit `qc.review` permission.
 * NEVER trusts role values from request bodies.
 */
async function resolveQcReviewerAuthorization(caller, firestore) {
  if (caller.role === 'super_admin') {
    return { authorized: true, role: 'super_admin' };
  }
  if (caller.role === 'admin') {
    return { authorized: true, role: 'admin' };
  }

  const staffDoc = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
  if (
    staffDoc &&
    staffDoc.status === 'ACTIVE' &&
    Array.isArray(staffDoc.permissions) &&
    staffDoc.permissions.includes('qc.review')
  ) {
    return { authorized: true, role: staffDoc.staffRole || 'qc_staff' };
  }

  return { authorized: false, role: caller.role || 'unauthorized' };
}

/**
 * Main testable Cloudflare Worker router.
 * Accepts optional `deps` injection for unit testing without live B2/Google network calls.
 */
export async function handleWorkerRequest(request, env = {}, deps = {}) {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  // Handle CORS preflight
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(request, env) });
  }

  const b2Cfg = getB2Config(env);
  const fbCfg = getFirebaseServiceAccountConfig(env);
  const maxFileSizeBytes = Number(env.MAX_VIDEO_FILE_SIZE_BYTES || DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES);
  const putTtl = Number(env.PRESIGN_PUT_TTL_SECONDS || 900);
  const getTtl = Number(env.PRESIGN_GET_TTL_SECONDS || 300);
  const downloadTtl = Number(env.PRESIGN_DOWNLOAD_TTL_SECONDS || 180);

  // ==========================================================================
  // A. GET /api/health
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/health') {
    const missingConfiguration = [...b2Cfg.missing, ...fbCfg.missing];
    const ready = b2Cfg.configured && fbCfg.configured;
    return jsonResponse(
      {
        ok: true,
        status: ready ? 'READY' : 'STORAGE_NOT_CONFIGURED',
        environment: String(env.ENVIRONMENT || 'production'),
        provider: 'backblaze_b2',
        backend: 'cloudflare_workers',
        b2Configured: b2Cfg.configured,
        bucketConfigured: Boolean(b2Cfg.bucket),
        firebaseConfigured: fbCfg.configured,
        firebaseAuthVerificationReady: true,
        configured: ready,
        maxFileSizeBytes,
        missingConfiguration,
        message: ready
          ? 'Cloudflare Worker API, Firebase verification, and Backblaze B2 private storage are ready.'
          : 'Cloudflare Worker is online, but required server secrets (B2 and/or Firebase service account) are not configured yet.',
      },
      200,
      request,
      env
    );
  }

  // All remaining endpoints require Firebase ID token authentication + verified email
  let caller;
  try {
    caller = await authenticateCaller(request, env, deps);
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        status: err?.code || 'UNAUTHENTICATED',
        message: err?.message || 'Authentication required.',
      },
      err?.httpStatus || 401,
      request,
      env
    );
  }

  if (!caller.emailVerified) {
    return jsonResponse(
      {
        ok: false,
        status: 'EMAIL_NOT_VERIFIED',
        message: 'Verified email address is required before using FutureZar video and QC APIs.',
      },
      403,
      request,
      env
    );
  }

  const firestore =
    deps.firestore ||
    createFirestoreRestClient({
      env,
      fetchImpl: deps.fetchImpl || fetch,
    });
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const checkB2Head = deps.verifyB2ObjectExists || verifyB2ObjectExists;
  const now = deps.now instanceof Date ? deps.now : new Date();

  // ==========================================================================
  // B. POST /api/b2-presign — Create Verified Upload Session & Presigned PUT URL
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-presign') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    // 1. Verify caller is an authenticated candidate (blocks non-candidate accounts like vendor/corporate)
    if (caller.role && caller.role !== 'candidate') {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_ROLE',
          message: 'Only authenticated candidates may request task video upload sessions.',
        },
        403,
        request,
        env
      );
    }

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        {
          ok: false,
          status: 'STORAGE_NOT_CONFIGURED',
          provider: 'backblaze_b2',
          message:
            'Backblaze B2 or Firebase service account secrets are not configured on Cloudflare Worker yet. No video was uploaded.',
          missingConfiguration: [...b2Cfg.missing, ...fbCfg.missing],
        },
        503,
        request,
        env
      );
    }

    const assignmentId = String(body.assignmentId || '').trim();
    const projectId = String(body.projectId || '').trim();
    const taskId = String(body.taskId || '').trim();
    const requestedOwnershipType = String(body.ownershipType || '').trim();
    const rawContentType = String(body.contentType || '').trim().toLowerCase();
    const baseContentType = rawContentType.split(';')[0].trim();
    const fileSizeBytes = Number(body.fileSizeBytes || 0);
    const durationSec = Number(body.durationSec || 0);

    // 2. Validate metadata before touching storage
    if (!assignmentId || !projectId || !taskId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_METADATA', message: 'assignmentId, projectId, and taskId are required.' },
        400,
        request,
        env
      );
    }
    if (!VALID_OWNERSHIP_TYPES.includes(requestedOwnershipType)) {
      return jsonResponse(
        { ok: false, status: 'INVALID_OWNERSHIP_TYPE', message: 'Invalid project ownershipType.' },
        400,
        request,
        env
      );
    }
    if (!ALLOWED_VIDEO_MIME_TYPES.includes(baseContentType)) {
      return jsonResponse(
        {
          ok: false,
          status: 'UNSUPPORTED_CONTENT_TYPE',
          message: `Unsupported video MIME type "${rawContentType || 'none'}". Allowed: video/mp4, video/webm, video/quicktime.`,
        },
        400,
        request,
        env
      );
    }
    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < MIN_VIDEO_FILE_SIZE_BYTES || fileSizeBytes > maxFileSizeBytes) {
      return jsonResponse(
        {
          ok: false,
          status: 'INVALID_FILE_SIZE',
          message: `Video file size must be between ${MIN_VIDEO_FILE_SIZE_BYTES} bytes and ${maxFileSizeBytes} bytes.`,
        },
        400,
        request,
        env
      );
    }
    if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 7200) {
      return jsonResponse(
        { ok: false, status: 'INVALID_DURATION', message: 'Recording duration must be between 1 and 7200 seconds.' },
        400,
        request,
        env
      );
    }

    // 3. Authoritative Firestore lookups (assignment, task, project, existing submission)
    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment) {
      return jsonResponse(
        { ok: false, status: 'ASSIGNMENT_NOT_FOUND', message: 'Task assignment not found.' },
        404,
        request,
        env
      );
    }
    if (assignment.candidateUid !== caller.uid || assignmentId !== `${assignment.taskId}_${caller.uid}`) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_ASSIGNMENT', message: 'You do not own this task assignment.' },
        403,
        request,
        env
      );
    }
    if (assignment.projectId !== projectId || assignment.taskId !== taskId) {
      return jsonResponse(
        { ok: false, status: 'PROJECT_TASK_MISMATCH', message: 'Assignment does not match the specified project/task.' },
        400,
        request,
        env
      );
    }

    const project = await firestore.getDoc('dataset_projects', projectId);
    if (!project) {
      return jsonResponse(
        { ok: false, status: 'PROJECT_NOT_FOUND', message: 'Associated dataset project not found.' },
        404,
        request,
        env
      );
    }
    if (project.status === 'CLOSED' || project.status === 'PAUSED') {
      return jsonResponse(
        {
          ok: false,
          status: 'PROJECT_NOT_ACTIVE',
          message: `Parent project is currently "${project.status}" and does not accept new video uploads.`,
        },
        409,
        request,
        env
      );
    }

    const task = await firestore.getDoc('dataset_tasks', taskId);
    if (!task || task.projectId !== projectId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_TASK', message: 'Associated recording task not found or mismatched.' },
        404,
        request,
        env
      );
    }
    if (task.status === 'CLOSED' || task.status === 'PAUSED') {
      return jsonResponse(
        { ok: false, status: 'TASK_CLOSED', message: `This recording task is currently "${task.status}" and does not accept uploads.` },
        409,
        request,
        env
      );
    }

    const authoritativeOwnership =
      VALID_OWNERSHIP_TYPES.includes(assignment.ownershipType)
        ? assignment.ownershipType
        : VALID_OWNERSHIP_TYPES.includes(task.ownershipType)
          ? task.ownershipType
          : 'CLIENT_PROJECT';

    if (requestedOwnershipType !== authoritativeOwnership) {
      return jsonResponse(
        { ok: false, status: 'OWNERSHIP_MISMATCH', message: 'Requested ownershipType does not match task ownership.' },
        400,
        request,
        env
      );
    }

    // 4. Eligibility, approved immutability & duplicate submission prevention
    const existingSubmission = await firestore.getDoc('dataset_video_submissions', assignmentId);
    if (String(existingSubmission?.qcStatus || '').toUpperCase() === 'APPROVED') {
      return jsonResponse(
        {
          ok: false,
          status: 'APPROVED_SUBMISSION_IMMUTABLE',
          message: 'This task already has an approved video submission and is permanently locked.',
        },
        409,
        request,
        env
      );
    }

    const isAuthorizedRevision = Boolean(
      existingSubmission &&
        assignment.status === 'Revision Requested' &&
        String(existingSubmission.qcStatus || '').toUpperCase() === 'REVISION_REQUESTED'
    );

    if (existingSubmission && !isAuthorizedRevision) {
      return jsonResponse(
        {
          ok: false,
          status: 'DUPLICATE_SUBMISSION',
          message: 'A recording has already been submitted for this task assignment.',
        },
        409,
        request,
        env
      );
    }
    if (!PRESIGN_ELIGIBLE_STATUSES.includes(assignment.status)) {
      return jsonResponse(
        {
          ok: false,
          status:
            assignment.status === 'Submitted' || assignment.status === 'Completed'
              ? 'TASK_LOCKED'
              : 'ASSIGNMENT_NOT_ELIGIBLE',
          message:
            assignment.status === 'Submitted'
              ? 'This task has already been submitted and is locked awaiting QC.'
              : assignment.status === 'Completed'
                ? 'This task is already completed and permanently locked.'
                : `Task assignment status "${assignment.status}" is not eligible for upload.`,
        },
        409,
        request,
        env
      );
    }

    // 4B. Server-side configured task duration & minimum plausible byte-floor validation
    const requiredDurationSec = resolveAuthoritativeRequiredDurationSec(assignment, task);
    if (requiredDurationSec > 0) {
      const tolerance = Math.min(DURATION_ROUNDING_TOLERANCE_SEC, Math.floor(requiredDurationSec * 0.1));
      if (durationSec + tolerance < requiredDurationSec) {
        return jsonResponse(
          {
            ok: false,
            status: 'DURATION_TOO_SHORT',
            requiredDurationSec,
            reportedDurationSec: Math.round(durationSec),
            message: `Video duration (${Math.round(durationSec)}s) is shorter than the required task duration (${requiredDurationSec}s).`,
          },
          400,
          request,
          env
        );
      }
      const minPlausibleBytes = Math.max(
        MIN_VIDEO_FILE_SIZE_BYTES,
        Math.floor(requiredDurationSec * MIN_PLAUSIBLE_VIDEO_BYTES_PER_SEC)
      );
      if (fileSizeBytes < minPlausibleBytes) {
        return jsonResponse(
          {
            ok: false,
            status: 'B2_SIZE_DURATION_MISMATCH',
            requiredDurationSec,
            minPlausibleBytes,
            message: `Reported file size (${fileSizeBytes} bytes) is implausibly small for a ${requiredDurationSec}s video recording.`,
          },
          400,
          request,
          env
        );
      }
    }

    // 5. Generate server-controlled globally unique object key (prevents in-place overwrite across retries/revisions!)
    const revisionNumber = existingSubmission ? Number(existingSubmission.revisionNumber || 1) + 1 : 1;
    const uploadSessionId = generateSafeId('upl');
    const sessionNonce = uploadSessionId.slice(-8);
    const submissionFileId =
      revisionNumber > 1
        ? `${assignmentId}_rev${revisionNumber}_${sessionNonce}`
        : `${assignmentId}_rev1_${sessionNonce}`;

    const objectKey = buildSafeB2ObjectKey({
      ownershipType: authoritativeOwnership,
      projectId,
      taskId,
      candidateUid: caller.uid,
      submissionFileId,
      contentType: baseContentType,
    });

    // 6. Generate short-lived Backblaze B2 presigned PUT URL
    const presigned = await signPresignedUrl({
      method: 'PUT',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey,
      contentType: baseContentType,
      expiresInSeconds: putTtl,
      now,
    });

    // 7. Persist server-side upload session record so /api/b2-complete can verify ownership & key
    await firestore.setDoc('dataset_upload_sessions', uploadSessionId, {
      uploadSessionId,
      assignmentId,
      submissionId: assignmentId,
      projectId,
      taskId,
      ownershipType: authoritativeOwnership,
      candidateUid: caller.uid,
      candidateEmail: caller.email,
      bucket: b2Cfg.bucket,
      objectKey,
      expectedContentType: baseContentType,
      expectedFileSizeBytes: Math.round(fileSizeBytes),
      durationSec: Math.round(durationSec),
      revisionNumber,
      status: 'PENDING',
      expiresAtIso: presigned.expiresAtIso,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    return jsonResponse(
      {
        ok: true,
        status: 'PRESIGNED_READY',
        provider: 'backblaze_b2',
        uploadSessionId,
        submissionId: assignmentId,
        revisionNumber,
        bucket: b2Cfg.bucket,
        objectKey,
        contentType: baseContentType,
        uploadUrl: presigned.url,
        requiredHeaders: presigned.requiredHeaders,
        expiresInSeconds: presigned.expiresInSeconds,
        expiresAtIso: presigned.expiresAtIso,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // C. POST /api/b2-complete — Verify B2 Object via HEAD & Commit Firestore Submission
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-complete') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (caller.role && caller.role !== 'candidate') {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_ROLE', message: 'Only authenticated candidates may complete task uploads.' },
        403,
        request,
        env
      );
    }

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        {
          ok: false,
          status: 'STORAGE_NOT_CONFIGURED',
          message: 'Backblaze B2 or Firebase service account secrets are not configured on Cloudflare Worker.',
        },
        503,
        request,
        env
      );
    }

    const uploadSessionId = String(body.uploadSessionId || '').trim();
    const assignmentId = String(body.assignmentId || '').trim();
    const clientObjectKey = String(body.objectKey || '').trim();
    if (!uploadSessionId || !assignmentId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_METADATA', message: 'uploadSessionId and assignmentId are required.' },
        400,
        request,
        env
      );
    }

    // 1. Verify upload session belongs to authenticated candidate
    const session = await firestore.getDoc('dataset_upload_sessions', uploadSessionId);
    if (!session) {
      return jsonResponse(
        { ok: false, status: 'UPLOAD_SESSION_NOT_FOUND', message: 'Upload session not found.' },
        404,
        request,
        env
      );
    }
    if (session.candidateUid !== caller.uid || session.assignmentId !== assignmentId) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_UPLOAD_SESSION', message: 'Upload session ownership mismatch.' },
        403,
        request,
        env
      );
    }
    if (session.status === 'COMPLETED') {
      return jsonResponse(
        { ok: false, status: 'DUPLICATE_COMPLETION', message: 'This upload session has already been completed.' },
        409,
        request,
        env
      );
    }
    if (session.status !== 'PENDING') {
      return jsonResponse(
        { ok: false, status: 'UPLOAD_SESSION_ALREADY_USED', message: `Upload session status "${session.status}" cannot be completed.` },
        409,
        request,
        env
      );
    }
    const expiresAtMs = Date.parse(String(session.expiresAtIso || ''));
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
      return jsonResponse(
        {
          ok: false,
          status: 'UPLOAD_SESSION_EXPIRED',
          message: 'This upload session has expired. Please start a fresh upload session to retry safely.',
        },
        410,
        request,
        env
      );
    }
    if (
      !String(session.objectKey || '').startsWith('datasets/') ||
      !String(session.objectKey || '').includes(`/${caller.uid}/`)
    ) {
      return jsonResponse(
        { ok: false, status: 'INVALID_OBJECT_KEY', message: 'Upload session object key failed candidate scope validation.' },
        400,
        request,
        env
      );
    }
    if (clientObjectKey && clientObjectKey !== session.objectKey) {
      return jsonResponse(
        { ok: false, status: 'INVALID_OBJECT_KEY', message: 'Object key does not match the authorized upload session.' },
        400,
        request,
        env
      );
    }

    // 2. Re-verify assignment, parent project, parent task, approved immutability & duplicate status
    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment || assignment.candidateUid !== caller.uid) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_ASSIGNMENT', message: 'Task assignment not found or unauthorized.' },
        403,
        request,
        env
      );
    }

    const existingSubmission = await firestore.getDoc('dataset_video_submissions', assignmentId);
    if (String(existingSubmission?.qcStatus || '').toUpperCase() === 'APPROVED') {
      return jsonResponse(
        {
          ok: false,
          status: 'APPROVED_SUBMISSION_IMMUTABLE',
          message: 'An approved video submission already exists for this task and cannot be overwritten.',
        },
        409,
        request,
        env
      );
    }

    if (!PRESIGN_ELIGIBLE_STATUSES.includes(assignment.status)) {
      return jsonResponse(
        {
          ok: false,
          status:
            assignment.status === 'Submitted' || assignment.status === 'Completed'
              ? 'TASK_LOCKED'
              : 'ASSIGNMENT_NOT_ELIGIBLE',
          message: `Task assignment status "${assignment.status}" is not eligible for completion.`,
        },
        409,
        request,
        env
      );
    }

    const isRevision = Boolean(
      existingSubmission &&
        assignment.status === 'Revision Requested' &&
        String(existingSubmission.qcStatus || '').toUpperCase() === 'REVISION_REQUESTED'
    );
    if (existingSubmission && !isRevision) {
      return jsonResponse(
        { ok: false, status: 'DUPLICATE_SUBMISSION', message: 'Submission already exists for this task assignment.' },
        409,
        request,
        env
      );
    }

    const projectDoc = await firestore.getDoc('dataset_projects', assignment.projectId).catch(() => null);
    if (projectDoc && (projectDoc.status === 'CLOSED' || projectDoc.status === 'PAUSED')) {
      return jsonResponse(
        {
          ok: false,
          status: 'PROJECT_NOT_ACTIVE',
          message: `Parent project is currently "${projectDoc.status}" and cannot accept completed submissions.`,
        },
        409,
        request,
        env
      );
    }

    const taskDoc = await firestore.getDoc('dataset_tasks', assignment.taskId).catch(() => null);
    if (taskDoc && (taskDoc.status === 'CLOSED' || taskDoc.status === 'PAUSED')) {
      return jsonResponse(
        {
          ok: false,
          status: 'TASK_CLOSED',
          message: `Recording task is currently "${taskDoc.status}" and cannot accept completed submissions.`,
        },
        409,
        request,
        env
      );
    }

    // 3. Authoritative Backblaze B2 S3 HEAD verification (NEVER trust browser upload claim alone!)
    let headResult;
    try {
      headResult = await checkB2Head({
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: session.bucket || b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey: session.objectKey,
        fetchImpl: deps.fetchImpl || fetch,
        now,
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_VERIFICATION_ERROR',
          message: err?.message || 'Unable to verify uploaded video in Backblaze B2.',
        },
        502,
        request,
        env
      );
    }

    if (!headResult?.exists) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_OBJECT_NOT_FOUND',
          message: 'Uploaded video object was not found in Backblaze B2. Please retry upload.',
        },
        404,
        request,
        env
      );
    }

    const verifiedSize = Number(headResult.sizeBytes || 0);
    if (!Number.isFinite(verifiedSize) || verifiedSize < MIN_VIDEO_FILE_SIZE_BYTES || verifiedSize > maxFileSizeBytes) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_INVALID_FILE_SIZE',
          message: `Uploaded B2 object size (${verifiedSize} bytes) is outside allowed bounds.`,
        },
        400,
        request,
        env
      );
    }

    // Verify B2 uploaded byte size matches the authorized presigned upload session (blocks size spoofing)
    const expectedSize = Number(session.expectedFileSizeBytes || 0);
    if (expectedSize > 0 && verifiedSize !== expectedSize) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_SIZE_MISMATCH',
          expectedFileSizeBytes: expectedSize,
          verifiedSizeBytes: verifiedSize,
          message: `Uploaded B2 object size (${verifiedSize} bytes) does not match authorized upload session (${expectedSize} bytes).`,
        },
        400,
        request,
        env
      );
    }

    const verifiedContentType = String(headResult.contentType || session.expectedContentType || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!ALLOWED_VIDEO_MIME_TYPES.includes(verifiedContentType)) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_INVALID_CONTENT_TYPE',
          message: `Uploaded B2 object content type "${verifiedContentType || 'unknown'}" is not an allowed video format.`,
        },
        400,
        request,
        env
      );
    }
    if (session.expectedContentType && verifiedContentType !== session.expectedContentType) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_CONTENT_TYPE_MISMATCH',
          message: `Uploaded B2 content type "${verifiedContentType}" does not match authorized session type "${session.expectedContentType}".`,
        },
        400,
        request,
        env
      );
    }

    // 4. Atomic Firestore commit: metadata submission + assignment status Submitted + upload session + QC history
    //    On revision resubmission, preserve a full immutable snapshot of the previous submission in `previousSubmissions[]`
    //    so previous submitted videos and QC history are NEVER overwritten or lost.
    const nowIso = now.toISOString();
    const cleanNotes = String(body.candidateNotes || '').trim().slice(0, 500);
    const reportedDurationSec = Math.max(1, Math.round(Number(body.durationSec || session.durationSec || 1)));

    const requiredDurationSec = resolveAuthoritativeRequiredDurationSec(assignment, taskDoc);
    if (requiredDurationSec > 0) {
      const tolerance = Math.min(DURATION_ROUNDING_TOLERANCE_SEC, Math.floor(requiredDurationSec * 0.1));
      if (reportedDurationSec + tolerance < requiredDurationSec) {
        return jsonResponse(
          {
            ok: false,
            status: 'DURATION_TOO_SHORT',
            requiredDurationSec,
            reportedDurationSec,
            message: `Completed video duration (${reportedDurationSec}s) is shorter than required task duration (${requiredDurationSec}s).`,
          },
          400,
          request,
          env
        );
      }
      const minPlausibleBytes = Math.max(
        MIN_VIDEO_FILE_SIZE_BYTES,
        Math.floor(requiredDurationSec * MIN_PLAUSIBLE_VIDEO_BYTES_PER_SEC)
      );
      if (verifiedSize < minPlausibleBytes) {
        return jsonResponse(
          {
            ok: false,
            status: 'B2_SIZE_DURATION_MISMATCH',
            requiredDurationSec,
            verifiedSizeBytes: verifiedSize,
            minPlausibleBytes,
            message: `Uploaded B2 object (${verifiedSize} bytes) is implausibly small for a ${requiredDurationSec}s recording.`,
          },
          400,
          request,
          env
        );
      }
    }

    const previousObjectKeys = Array.isArray(existingSubmission?.previousObjectKeys)
      ? [...existingSubmission.previousObjectKeys]
      : [];
    const previousSubmissions = Array.isArray(existingSubmission?.previousSubmissions)
      ? [...existingSubmission.previousSubmissions]
      : [];

    if (existingSubmission?.storageObjectKey && existingSubmission.storageObjectKey !== session.objectKey) {
      previousObjectKeys.push(existingSubmission.storageObjectKey);
      previousSubmissions.push({
        revisionNumber: Number(existingSubmission.revisionNumber || 1),
        storageBucket: String(existingSubmission.storageBucket || ''),
        storageObjectKey: String(existingSubmission.storageObjectKey || ''),
        storageEtag: String(existingSubmission.storageEtag || ''),
        fileSizeBytes: Number(existingSubmission.fileSizeBytes || 0),
        durationSec: Number(existingSubmission.durationSec || 0),
        mimeType: String(existingSubmission.mimeType || ''),
        submittedAt: String(existingSubmission.submittedAt || existingSubmission.createdAt || ''),
        qcStatus: String(existingSubmission.qcStatus || 'REVISION_REQUESTED'),
        qcReason: String(existingSubmission.qcReason || ''),
        qcNotes: String(existingSubmission.qcNotes || ''),
        reviewedBy: String(existingSubmission.reviewedBy || ''),
        reviewedByEmail: String(existingSubmission.reviewedByEmail || ''),
        reviewedAt: String(existingSubmission.reviewedAt || ''),
        archivedAt: nowIso,
      });
    }

    const attemptSummary = sanitizeAttemptSummary(body.attemptSummary);

    const fileExt = session.objectKey.split('.').pop() || 'webm';
    const submissionDoc = {
      assignmentId,
      projectId: assignment.projectId,
      projectName: String(assignment.projectName || ''),
      taskId: assignment.taskId,
      taskTitle: String(assignment.taskTitle || ''),
      ownershipType: session.ownershipType,
      language: String(assignment.language || 'English'),
      candidateUid: caller.uid,
      candidateId: String(assignment.candidateId || ''),
      candidateName: String(assignment.candidateName || 'Candidate'),
      candidateEmail: String(assignment.candidateEmail || caller.email || ''),
      storageProvider: 'backblaze_b2',
      storageBucket: session.bucket || b2Cfg.bucket,
      storageObjectKey: session.objectKey,
      storageEtag: String(headResult.etag || ''),
      storageStatus: 'UPLOADED',
      previousObjectKeys,
      previousSubmissions,
      revisionNumber: Number(session.revisionNumber || 1),
      mimeType: String(body.mimeType || verifiedContentType),
      codec: String(body.codec || ''),
      fileExtension: fileExt,
      fileSizeBytes: verifiedSize,
      durationSec: reportedDurationSec,
      width: Math.max(0, Math.round(Number(body.width || 0))),
      height: Math.max(0, Math.round(Number(body.height || 0))),
      hasAudio: Boolean(body.hasAudio ?? true),
      cameraFacingMode: String(body.cameraFacingMode || 'unknown'),
      recordedAtClientIso: String(body.recordedAtClientIso || nowIso),
      candidateNotes: cleanNotes,
      ...(attemptSummary ? { attemptSummary } : {}),
      qcStatus: 'PENDING_QC',
      approvalStatus: 'Pending',
      qcNotes: existingSubmission?.qcNotes || '',
      qcReason: '',
      reviewedBy: '',
      reviewedByEmail: '',
      reviewedAt: '',
      submittedAt: nowIso,
      createdAt: existingSubmission?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const historyId = generateSafeId('qch');
    await firestore.commitWrites([
      {
        type: 'set',
        collection: 'dataset_video_submissions',
        docId: assignmentId,
        data: submissionDoc,
      },
      {
        type: 'patch',
        collection: 'dataset_task_assignments',
        docId: assignmentId,
        data: {
          status: 'Submitted',
          qcStatus: 'PENDING_QC',
          approvalStatus: 'Pending',
          candidateNotes: cleanNotes,
          latestSubmissionId: assignmentId,
          submittedAt: nowIso,
          updatedAt: nowIso,
        },
      },
      {
        type: 'patch',
        collection: 'dataset_upload_sessions',
        docId: uploadSessionId,
        data: {
          status: 'COMPLETED',
          verifiedSizeBytes: verifiedSize,
          verifiedContentType,
          etag: String(headResult.etag || ''),
          completedAt: nowIso,
          updatedAt: nowIso,
        },
      },
      {
        type: 'create',
        collection: 'dataset_qc_history',
        docId: historyId,
        data: {
          submissionId: assignmentId,
          assignmentId,
          projectId: assignment.projectId,
          taskId: assignment.taskId,
          candidateUid: caller.uid,
          action: isRevision ? 'REVISION_RESUBMITTED' : 'SUBMITTED',
          previousQcStatus: existingSubmission?.qcStatus || 'NOT_SUBMITTED',
          newQcStatus: 'PENDING_QC',
          reason: '',
          qcNotes: cleanNotes || (isRevision ? 'Candidate submitted revised recording.' : 'Candidate submitted initial recording.'),
          actorUid: caller.uid,
          actorEmail: caller.email,
          actorRole: 'candidate',
          revisionNumber: submissionDoc.revisionNumber,
          createdAt: nowIso,
        },
      },
    ]);

    return jsonResponse(
      {
        ok: true,
        submitted: true,
        verified: true,
        status: 'SUBMITTED',
        submissionId: assignmentId,
        qcStatus: 'PENDING_QC',
        metadata: submissionDoc,
        message: 'Video verified in Backblaze B2 private storage and submitted for QC review.',
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // D. GET /api/b2-playback/:submissionId — Short-Lived Authorized Playback URL
  // ==========================================================================
  const playbackMatch = pathname.match(/^\/api\/b2-playback\/([^/]+)$/);
  if (method === 'GET' && playbackMatch) {
    const submissionId = decodeURIComponent(playbackMatch[1]);

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        {
          ok: false,
          status: 'STORAGE_NOT_CONFIGURED',
          message: 'Backblaze B2 or Firebase service account secrets are not configured on Cloudflare Worker.',
        },
        503,
        request,
        env
      );
    }

    const submission = await firestore.getDoc('dataset_video_submissions', submissionId);
    if (!submission) {
      return jsonResponse(
        { ok: false, status: 'SUBMISSION_NOT_FOUND', message: 'Video submission not found.' },
        404,
        request,
        env
      );
    }

    const isOwner = submission.candidateUid === caller.uid;
    const qcAuth = isOwner ? { authorized: true, role: 'candidate' } : await resolveQcReviewerAuthorization(caller, firestore);

    if (!qcAuth.authorized) {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_PLAYBACK',
          message: 'You are not authorized to play this video submission.',
        },
        403,
        request,
        env
      );
    }

    if (!submission.storageObjectKey || !String(submission.storageObjectKey).startsWith('datasets/')) {
      return jsonResponse(
        { ok: false, status: 'INVALID_STORAGE_KEY', message: 'Submission has no valid private B2 object key.' },
        400,
        request,
        env
      );
    }

    const signed = await signPresignedUrl({
      method: 'GET',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: submission.storageBucket || b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey: submission.storageObjectKey,
      expiresInSeconds: getTtl,
      now,
    });

    if (!isOwner) {
      await writeWorkerAuditLog(firestore, {
        action: 'DATASET_VIDEO_PREVIEW',
        actor: caller,
        targetId: submissionId,
        summary: `Signed playback URL issued for submission ${submissionId}.`,
        metadata: {
          ownershipType: resolveSubmissionOwnershipType(submission),
          qcStatus: submission.qcStatus || 'PENDING_QC',
          status: 'SUCCESS',
        },
        nowIso: now.toISOString(),
      });
    }

    return jsonResponse(
      {
        ok: true,
        status: 'PLAYBACK_READY',
        submissionId,
        playbackUrl: signed.url,
        contentType: submission.mimeType || 'video/mp4',
        expiresInSeconds: signed.expiresInSeconds,
        expiresAtIso: signed.expiresAtIso,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // D2. GET /api/b2-download/:submissionId — Super Admin Approved Video Download
  // ==========================================================================
  const downloadMatch = pathname.match(/^\/api\/b2-download\/([^/]+)$/);
  if (method === 'GET' && downloadMatch) {
    // 1. Strict Super Admin authorization FIRST (prevents submission ID enumeration)
    if (caller.role !== 'super_admin') {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_DOWNLOAD',
          message: 'Only Super Admin may download approved dataset videos.',
        },
        403,
        request,
        env
      );
    }

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        {
          ok: false,
          status: 'STORAGE_NOT_CONFIGURED',
          message: 'Backblaze B2 or Firebase service account secrets are not configured on Cloudflare Worker.',
        },
        503,
        request,
        env
      );
    }

    const submissionId = decodeURIComponent(downloadMatch[1]);
    const requestedOwnership = String(url.searchParams.get('ownershipType') || '').trim().toUpperCase();
    const submission = await firestore.getDoc('dataset_video_submissions', submissionId);

    if (!submission) {
      return jsonResponse(
        { ok: false, status: 'SUBMISSION_NOT_FOUND', message: 'Video submission not found.' },
        404,
        request,
        env
      );
    }

    const actualOwnership = resolveSubmissionOwnershipType(submission);
    if (requestedOwnership && VALID_OWNERSHIP_TYPES.includes(requestedOwnership) && requestedOwnership !== actualOwnership) {
      await writeWorkerAuditLog(firestore, {
        action: 'DATASET_VIDEO_DOWNLOAD',
        actor: caller,
        targetId: submissionId,
        summary: `Blocked download for ${submissionId}: ownership mismatch.`,
        metadata: { ownershipType: actualOwnership, requestedOwnership, status: 'FAILED' },
        nowIso: now.toISOString(),
      });
      return jsonResponse(
        {
          ok: false,
          status: 'OWNERSHIP_MISMATCH',
          message: `Submission belongs to ${actualOwnership}, not ${requestedOwnership}.`,
        },
        409,
        request,
        env
      );
    }

    if (String(submission.qcStatus || '').toUpperCase() !== 'APPROVED') {
      await writeWorkerAuditLog(firestore, {
        action: 'DATASET_VIDEO_DOWNLOAD',
        actor: caller,
        targetId: submissionId,
        summary: `Blocked download for ${submissionId}: QC status is ${submission.qcStatus || 'PENDING_QC'}.`,
        metadata: { ownershipType: actualOwnership, qcStatus: submission.qcStatus || 'PENDING_QC', status: 'FAILED' },
        nowIso: now.toISOString(),
      });
      return jsonResponse(
        {
          ok: false,
          status: 'SUBMISSION_NOT_APPROVED',
          message: `Only QC-approved videos may be downloaded. Current status: ${submission.qcStatus || 'PENDING_QC'}.`,
        },
        409,
        request,
        env
      );
    }

    const objKey = String(submission.storageObjectKey || '').trim();
    if (!objKey || !objKey.startsWith('datasets/') || objKey.includes('..')) {
      return jsonResponse(
        { ok: false, status: 'INVALID_STORAGE_KEY', message: 'Submission does not have a valid private B2 object reference.' },
        400,
        request,
        env
      );
    }

    const filename = buildSafeDownloadFilename(submission, submissionId);
    const signed = await signPresignedUrl({
      method: 'GET',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: submission.storageBucket || b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey: objKey,
      responseContentDisposition: `attachment; filename="${filename}"`,
      expiresInSeconds: downloadTtl,
      now,
    });

    await writeWorkerAuditLog(firestore, {
      action: 'DATASET_VIDEO_DOWNLOAD',
      actor: caller,
      targetId: submissionId,
      summary: `Super Admin generated signed download URL for approved ${actualOwnership} video ${submissionId}.`,
      metadata: {
        ownershipType: actualOwnership,
        projectId: submission.projectId || '',
        taskId: submission.taskId || '',
        status: 'SUCCESS',
      },
      nowIso: now.toISOString(),
    });

    return jsonResponse(
      {
        ok: true,
        status: 'DOWNLOAD_READY',
        submissionId,
        ownershipType: actualOwnership,
        filename,
        contentType: submission.mimeType || 'video/mp4',
        downloadUrl: signed.url,
        expiresInSeconds: signed.expiresInSeconds,
        expiresAtIso: signed.expiresAtIso,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // D3. POST /api/b2-export-links — Controlled Bulk Approved Video Download Links
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-export-links') {
    if (caller.role !== 'super_admin') {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_EXPORT',
          message: 'Only Super Admin may export approved dataset videos.',
        },
        403,
        request,
        env
      );
    }

    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        {
          ok: false,
          status: 'STORAGE_NOT_CONFIGURED',
          message: 'Backblaze B2 or Firebase service account secrets are not configured on Cloudflare Worker.',
        },
        503,
        request,
        env
      );
    }

    const requestedOwnership = String(body.ownershipType || '').trim().toUpperCase();
    if (!VALID_OWNERSHIP_TYPES.includes(requestedOwnership)) {
      return jsonResponse(
        {
          ok: false,
          status: 'OWNERSHIP_REQUIRED',
          message: 'Bulk video export requires an explicit ownershipType (CLIENT_PROJECT or FUTUREZAR_OWNED_DATASET) to enforce strict ownership separation.',
        },
        400,
        request,
        env
      );
    }

    const rawIds = Array.isArray(body.submissionIds) ? body.submissionIds : [];
    const uniqueIds = Array.from(
      new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (uniqueIds.length === 0) {
      return jsonResponse(
        { ok: false, status: 'NO_SUBMISSIONS_SELECTED', message: 'Select at least one approved video to export.' },
        400,
        request,
        env
      );
    }
    if (uniqueIds.length > MAX_BULK_EXPORT_BATCH_SIZE) {
      return jsonResponse(
        {
          ok: false,
          status: 'EXPORT_BATCH_TOO_LARGE',
          message: `Maximum ${MAX_BULK_EXPORT_BATCH_SIZE} videos may be exported per batch.`,
        },
        400,
        request,
        env
      );
    }

    const items = [];
    const failed = [];

    for (const subId of uniqueIds) {
      const sub = await firestore.getDoc('dataset_video_submissions', subId);
      if (!sub) {
        failed.push({ submissionId: subId, status: 'SUBMISSION_NOT_FOUND', message: 'Submission record not found.' });
        continue;
      }
      const actualOwnership = resolveSubmissionOwnershipType(sub);
      if (actualOwnership !== requestedOwnership) {
        failed.push({
          submissionId: subId,
          status: 'OWNERSHIP_MISMATCH',
          message: `Excluded: belongs to ${actualOwnership}, not ${requestedOwnership}.`,
        });
        continue;
      }
      if (String(sub.qcStatus || '').toUpperCase() !== 'APPROVED') {
        failed.push({
          submissionId: subId,
          status: 'SUBMISSION_NOT_APPROVED',
          message: `Excluded: QC status is ${sub.qcStatus || 'PENDING_QC'} (must be APPROVED).`,
        });
        continue;
      }
      const objKey = String(sub.storageObjectKey || '').trim();
      if (!objKey || !objKey.startsWith('datasets/') || objKey.includes('..')) {
        failed.push({
          submissionId: subId,
          status: 'INVALID_STORAGE_KEY',
          message: 'Excluded: invalid Backblaze B2 object reference.',
        });
        continue;
      }

      const filename = buildSafeDownloadFilename(sub, subId);
      const signed = await signPresignedUrl({
        method: 'GET',
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: sub.storageBucket || b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey: objKey,
        responseContentDisposition: `attachment; filename="${filename}"`,
        expiresInSeconds: downloadTtl,
        now,
      });

      items.push({
        submissionId: subId,
        ownershipType: actualOwnership,
        projectName: sub.projectName || '',
        taskTitle: sub.taskTitle || '',
        filename,
        fileSizeBytes: Number(sub.fileSizeBytes || 0),
        downloadUrl: signed.url,
        expiresInSeconds: signed.expiresInSeconds,
        expiresAtIso: signed.expiresAtIso,
      });
    }

    await writeWorkerAuditLog(firestore, {
      action: 'DATASET_BULK_VIDEO_EXPORT',
      actor: caller,
      targetId: `${requestedOwnership}:${items.length}_of_${uniqueIds.length}`,
      summary: `Super Admin requested bulk video download links (${requestedOwnership}): ${items.length} ready, ${failed.length} failed.`,
      metadata: {
        ownershipType: requestedOwnership,
        selectedSubmissionIds: uniqueIds.slice(0, 50),
        succeededCount: items.length,
        failedCount: failed.length,
        status: items.length > 0 ? 'SUCCESS' : 'FAILED',
      },
      nowIso: now.toISOString(),
    });

    return jsonResponse(
      {
        ok: true,
        status: items.length > 0 ? 'EXPORT_LINKS_READY' : 'EXPORT_LINKS_EMPTY',
        ownershipType: requestedOwnership,
        totalRequested: uniqueIds.length,
        succeededCount: items.length,
        failedCount: failed.length,
        items,
        failed,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // E. POST /api/qc/:submissionId/(approve|reject|request-revision)
  // ==========================================================================
  const qcMatch = pathname.match(/^\/api\/qc\/([^/]+)\/(approve|reject|request-revision)$/);
  if (method === 'POST' && qcMatch) {
    const submissionId = decodeURIComponent(qcMatch[1]);
    const actionKey = qcMatch[2];

    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        {
          ok: false,
          status: 'FIREBASE_NOT_CONFIGURED',
          message: 'Firebase service account is not configured on Cloudflare Worker.',
        },
        503,
        request,
        env
      );
    }

    // 1. Server-side QC reviewer authorization (NEVER trusts frontend role)
    const qcAuth = await resolveQcReviewerAuthorization(caller, firestore);
    if (!qcAuth.authorized) {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_QC_ACTION',
          message: 'Only Super Admin or explicitly authorized QC staff may perform manual QC decisions.',
        },
        403,
        request,
        env
      );
    }

    // 2. Validate mandatory reason for Reject / Request Revision
    const reason = String(body.reason || '').trim().slice(0, 600);
    const qcNotes = String(body.qcNotes || '').trim().slice(0, 1000);
    if ((actionKey === 'reject' || actionKey === 'request-revision') && reason.length < 5) {
      return jsonResponse(
        {
          ok: false,
          status: 'QC_REASON_REQUIRED',
          message: `A clear reason (at least 5 characters) is required to ${
            actionKey === 'reject' ? 'reject' : 'request revision on'
          } a submission.`,
        },
        400,
        request,
        env
      );
    }

    const submission = await firestore.getDoc('dataset_video_submissions', submissionId);
    if (!submission) {
      return jsonResponse(
        { ok: false, status: 'SUBMISSION_NOT_FOUND', message: 'Video submission not found.' },
        404,
        request,
        env
      );
    }

    const currentQcStatus = String(submission.qcStatus || 'PENDING_QC').toUpperCase();
    if (currentQcStatus === 'APPROVED' && qcAuth.role !== 'super_admin') {
      return jsonResponse(
        {
          ok: false,
          status: 'ALREADY_APPROVED_LOCKED',
          message: 'Only Super Admin may modify an already approved video submission.',
        },
        409,
        request,
        env
      );
    }
    if (actionKey === 'approve' && currentQcStatus === 'REVISION_REQUESTED' && qcAuth.role !== 'super_admin') {
      return jsonResponse(
        {
          ok: false,
          status: 'AWAITING_CANDIDATE_REVISION',
          message: 'Only Super Admin may override an open revision request before the revised clip is uploaded.',
        },
        409,
        request,
        env
      );
    }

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
    const transition = decisionMap[actionKey];
    const nowIso = now.toISOString();
    const historyId = generateSafeId('qch');

    const assignmentPatch = {
      status: transition.assignmentStatus,
      qcStatus: transition.qcStatus,
      approvalStatus: transition.approvalStatus,
      qcNotes: qcNotes || reason || '',
      updatedByUid: caller.uid,
      updatedAt: nowIso,
    };
    if (actionKey === 'approve') {
      assignmentPatch.completedAt = nowIso;
    }

    await firestore.commitWrites([
      {
        type: 'patch',
        collection: 'dataset_video_submissions',
        docId: submissionId,
        data: {
          qcStatus: transition.qcStatus,
          approvalStatus: transition.approvalStatus,
          reviewedBy: caller.uid,
          reviewedByEmail: caller.email,
          reviewedAt: nowIso,
          qcNotes,
          qcReason: reason,
          updatedAt: nowIso,
        },
      },
      {
        type: 'patch',
        collection: 'dataset_task_assignments',
        docId: submission.assignmentId || submissionId,
        data: assignmentPatch,
      },
      {
        type: 'create',
        collection: 'dataset_qc_history',
        docId: historyId,
        data: {
          submissionId,
          assignmentId: submission.assignmentId || submissionId,
          projectId: submission.projectId || '',
          taskId: submission.taskId || '',
          candidateUid: submission.candidateUid || '',
          action: transition.historyAction,
          previousQcStatus: submission.qcStatus || 'PENDING_QC',
          newQcStatus: transition.qcStatus,
          reason,
          qcNotes,
          actorUid: caller.uid,
          actorEmail: caller.email,
          actorRole: qcAuth.role,
          revisionNumber: Number(submission.revisionNumber || 1),
          createdAt: nowIso,
        },
      },
    ]);

    return jsonResponse(
      {
        ok: true,
        status: transition.qcStatus,
        submissionId,
        qcStatus: transition.qcStatus,
        approvalStatus: transition.approvalStatus,
        assignmentStatus: transition.assignmentStatus,
        reviewedBy: caller.uid,
        reviewedByEmail: caller.email,
        reviewedAt: nowIso,
        qcNotes,
        qcReason: reason,
        historyId,
      },
      200,
      request,
      env
    );
  }

  return jsonResponse(
    { ok: false, status: 'NOT_FOUND', message: `Unsupported route: ${method} ${pathname}` },
    404,
    request,
    env
  );
}

export default {
  async fetch(request, env) {
    try {
      return await handleWorkerRequest(request, env);
    } catch {
      return jsonResponse(
        {
          ok: false,
          status: 'INTERNAL_ERROR',
          message: 'An unexpected server error occurred. Please retry in a moment.',
        },
        500,
        request,
        env
      );
    }
  },
};
