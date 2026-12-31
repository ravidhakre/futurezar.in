/**
 * FutureZar Phase 4 — Cloudflare Worker Backend API
 *
 * Production Routes:
 *   GET  /api/health
 *   POST /api/b2-presign
 *   POST /api/b2-complete
 *   POST /api/b2-multipart/init
 *   POST /api/b2-multipart/sign-part
 *   POST /api/b2-multipart/complete
 *   POST /api/b2-multipart/abort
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
  B2_DEFAULT_MULTIPART_PART_SIZE_BYTES,
  B2_MAX_LARGE_FILE_BYTES,
  B2_MIN_MULTIPART_PART_SIZE_BYTES,
  abortB2MultipartUpload,
  buildSafeB2ObjectKey,
  calculateB2MultipartPlan,
  completeB2MultipartUpload,
  generateB2MultipartPartPresignedUrl,
  generateB2PresignedUrl,
  getB2Config,
  initiateB2MultipartUpload,
  inspectB2KeyCapabilities,
  verifyB2ObjectExists,
} from './b2Signer.js';
import {
  createFirestoreRestClient,
  generateFirebaseEmailActionLink,
  getFirebaseServiceAccountConfig,
} from './firestoreRest.js';
import {
  QC_ASSIGNMENT_STATUSES,
  QC_PRIORITIES,
  computeActiveWorkloadsByReviewer,
  isEligibleQcReviewer,
  normalizeQcAssignmentStatus,
  selectEligibleQcReviewer,
} from './qcAssignmentEngine.js';
import {
  SUPPORTED_TRANSLATION_LANGUAGES,
  TRANSLATION_STATUSES,
  buildTaskTranslationDocId,
  extractTranslatableTaskFields,
  isSupportedTranslationLanguage,
  resolveAuthoritativeTaskVersion,
  resolveTranslationProviderConfig,
  translateTaskFieldsWithProvider,
} from './translationService.js';
import {
  EMAIL_TEMPLATE_CATALOG,
  PUBLIC_SUPPORT_EMAIL,
  sanitizeField as sanitizeEmailField,
} from './emailTemplates.js';
import {
  authorizeEmailSendRequest,
  buildEmailStatusPayload,
  checkEmailRateLimit,
  dispatchTestPreviewEmail,
  dispatchTransactionalEmail,
  getEmailProviderConfig,
  loadEmailSystemSettings,
  validateRecipientEmail,
} from './emailService.js';
import {
  generateSampleVariablesForTemplate,
  getTemplateAvailableVariables,
  sanitizeEmailDesignOverride,
  validateTemplateOverrideSafety,
} from './emailTemplateStudioEngine.js';
import {
  generateSecureOtpCode,
  handleCareersAdminRoutes,
  handleCareersPublicRoutes,
  hashCareerOtp,
} from './careersService.js';
import {
  handleMarketplaceAdminRoutes,
  handleMarketplaceClientRoutes,
} from './marketplaceService.js';
import {
  handleCalendlyWebhookRequest,
  handleMeetingsRoutes,
  runScheduledMeetingReminders,
} from './calendlyService.js';
import {
  handlePaymentWebhookRequest,
  handleStage5PaymentsAndEntitlementsRoutes,
} from './paymentsAndEntitlementsService.js';
import {
  handleCandidatePayoutWebhookRequest,
  handleStage6CandidateFinanceRoutes,
} from './candidateFinanceService.js';
import { handleStage7AdminCommandCenterRoutes } from './adminCommandCenterService.js';
import {
  handleStaffInvitationAdminRoutes,
  handleStaffInvitationPublicRoutes,
} from './staffInvitationService.js';
import {
  enforceActiveSessionGate,
  handleAccountSecurityRoutes,
} from './accountSecurityService.js';
import { handleAccountLifecycleRoutes } from './accountLifecycleService.js';
import { handleLegalGovernanceRoutes } from './legalGovernanceService.js';
import { handleFinanceOperationsRoutes } from './financeOperationsService.js';
import { handleAssignmentEngineRoutes } from './assignmentEngineService.js';
import {
  acquireProjectCapacityLock,
  finalizeUploadSharedCapacityConsumption,
  handleRecordingCapacityRoutes,
  releaseProjectCapacityLock,
  validateUploadAgainstSharedCapacity,
} from './recordingCapacityService.js';
import {
  handlePublicFxRatesRoute,
  handleVideoQcSegmentRoutes,
} from './videoQcSegmentService.js';

const TRANSLATION_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const TRANSLATION_RATE_LIMIT_MAX_REQUESTS = 20;
const translationRateBuckets = new Map(); // uid -> number[] timestamps

function checkTranslationRateLimit(uid, nowMs) {
  const history = translationRateBuckets.get(uid) || [];
  const recent = history.filter((ts) => nowMs - ts < TRANSLATION_RATE_LIMIT_WINDOW_MS);
  if (recent.length >= TRANSLATION_RATE_LIMIT_MAX_REQUESTS) {
    translationRateBuckets.set(uid, recent);
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((TRANSLATION_RATE_LIMIT_WINDOW_MS - (nowMs - recent[0])) / 1000)) };
  }
  recent.push(nowMs);
  translationRateBuckets.set(uid, recent);
  return { allowed: true };
}

const MAX_JSON_BODY_BYTES = 16 * 1024; // 16 KB cap — prevents binary video streaming through Worker
const MAX_MULTIPART_COMPLETE_JSON_BYTES = 768 * 1024; // 768 KB cap — supports up to 10,000 part ETags in JSON only
const DEFAULT_MAX_VIDEO_FILE_SIZE_GB = 10;
const DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES = DEFAULT_MAX_VIDEO_FILE_SIZE_GB * 1024 * 1024 * 1024; // 10 GB (10,737,418,240 bytes) initial default
const MIN_CONFIGURABLE_FILE_SIZE_BYTES = 1 * 1024 * 1024; // 1 MB lowest configurable admin limit
const MAX_PROVIDER_FILE_SIZE_BYTES = B2_MAX_LARGE_FILE_BYTES; // 10 TB Backblaze B2 large-file ceiling
const MIN_VIDEO_FILE_SIZE_BYTES = 1; // Non-empty file guard only — zero arbitrary minimum file-size restriction
const MIN_RECORDING_DURATION_SECONDS = 60; // Retained 1-minute minimum actual video duration
const DEFAULT_MULTIPART_SESSION_TTL_SECONDS = 4 * 3600; // 4-hour session window for large resumable mobile uploads
const MAX_SIGN_PART_BATCH_SIZE = 25;
const MAX_BULK_EXPORT_BATCH_SIZE = 50;
const VALID_OWNERSHIP_TYPES = ['CLIENT_PROJECT', 'FUTUREZAR_OWNED_DATASET'];
const PRESIGN_ELIGIBLE_STATUSES = ['Pending', 'Assigned', 'In Progress', 'Revision Requested'];
const DURATION_ROUNDING_TOLERANCE_SEC = 2;

function formatCapacityGb(bytes) {
  const n = Number(bytes || 0);
  const tb = n / (1024 * 1024 * 1024 * 1024);
  if (tb >= 1) return `${Number(tb.toFixed(2))} TB`;
  const gb = n / (1024 * 1024 * 1024);
  if (gb >= 1) return `${Number(gb.toFixed(2))} GB`;
  return `${Number((n / (1024 * 1024)).toFixed(2))} MB`;
}

/**
 * Loads the authoritative Video Upload Configuration from Firestore (`system_config/video_upload_settings`).
 * - NEVER trusts a limit supplied by the browser.
 * - Takes effect immediately when Super Admin updates the setting (zero Worker redeployment required).
 * - Fails CLOSED if Firestore is unreachable or the stored configuration document is invalid/corrupted.
 */
async function loadAuthoritativeUploadPolicy(firestore, env = {}) {
  const envDefaultRaw = Number(
    env.DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES || env.MAX_VIDEO_FILE_SIZE_BYTES || DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES
  );
  const fallbackBytes =
    Number.isFinite(envDefaultRaw) &&
    envDefaultRaw >= MIN_CONFIGURABLE_FILE_SIZE_BYTES &&
    envDefaultRaw <= MAX_PROVIDER_FILE_SIZE_BYTES
      ? Math.round(envDefaultRaw)
      : DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES;

  if (!firestore || !firestore.configured) {
    return {
      ok: true,
      maxFileSizeBytes: fallbackBytes,
      maxVideoFileSizeGb: Number((fallbackBytes / (1024 * 1024 * 1024)).toFixed(4)),
      minDurationSeconds: MIN_RECORDING_DURATION_SECONDS,
      source: 'default_initial_10gb',
      updatedAtIso: '',
    };
  }

  let configDoc;
  try {
    configDoc = await firestore.getDoc('system_config', 'video_upload_settings');
  } catch {
    return {
      ok: false,
      status: 'UPLOAD_POLICY_UNAVAILABLE',
      httpStatus: 503,
      message:
        'Unable to load authoritative Video Upload Configuration from Firestore. Uploads are paused fail-closed until configuration is reachable.',
    };
  }

  if (!configDoc) {
    return {
      ok: true,
      maxFileSizeBytes: fallbackBytes,
      maxVideoFileSizeGb: Number((fallbackBytes / (1024 * 1024 * 1024)).toFixed(4)),
      minDurationSeconds: MIN_RECORDING_DURATION_SECONDS,
      source: 'default_initial_10gb',
      updatedAtIso: '',
    };
  }

  const rawBytes = Number(configDoc.maxFileSizeBytes);
  const rawGb = Number(configDoc.maxVideoFileSizeGb);
  const resolvedBytes =
    Number.isFinite(rawBytes) && rawBytes > 0
      ? Math.round(rawBytes)
      : Number.isFinite(rawGb) && rawGb > 0
        ? Math.round(rawGb * 1024 * 1024 * 1024)
        : NaN;

  if (
    !Number.isFinite(resolvedBytes) ||
    resolvedBytes < MIN_CONFIGURABLE_FILE_SIZE_BYTES ||
    resolvedBytes > MAX_PROVIDER_FILE_SIZE_BYTES
  ) {
    return {
      ok: false,
      status: 'UPLOAD_POLICY_INVALID',
      httpStatus: 503,
      message:
        'Stored Video Upload Configuration in Firestore is invalid or outside Backblaze B2 limits (1 MB to 10 TB). Uploads are blocked fail-closed until Super Admin updates Video Upload Configuration.',
    };
  }

  return {
    ok: true,
    maxFileSizeBytes: resolvedBytes,
    maxVideoFileSizeGb: Number((resolvedBytes / (1024 * 1024 * 1024)).toFixed(4)),
    minDurationSeconds: MIN_RECORDING_DURATION_SECONDS,
    source: 'firestore_system_config',
    updatedAtIso: String(configDoc.updatedAtIso || configDoc.updatedAt || ''),
  };
}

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
      return Math.max(MIN_RECORDING_DURATION_SECONDS, Math.round(val));
    }
  }
  return MIN_RECORDING_DURATION_SECONDS;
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

function sanitizeQualityReportSummary(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawState = String(raw.state || '').trim().toUpperCase();
  const state = ['GOOD', 'WARNING', 'POOR'].includes(rawState) ? rawState : 'WARNING';
  const rawScore = Number(raw.technicalQualityScore);
  const technicalQualityScore = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : 0;
  return {
    state,
    technicalQualityScore,
    profileId: String(raw.profileId || 'GENERAL_STANDARD').trim().slice(0, 64),
    profileLabel: String(raw.profileLabel || 'Standard Task Recording').trim().slice(0, 80),
    datasetSuitability: String(raw.datasetSuitability || 'MANUAL_QC_REQUIRED').trim().slice(0, 48),
    taskExecutionQuality: 'MANUAL_QC_REQUIRED',
    originalVideoPreserved: true,
    reasons: Array.isArray(raw.reasons)
      ? raw.reasons.slice(0, 6).map((item) => String(item || '').trim().slice(0, 180)).filter(Boolean)
      : [],
    recommendations: Array.isArray(raw.recommendations)
      ? raw.recommendations.slice(0, 6).map((item) => String(item || '').trim().slice(0, 180)).filter(Boolean)
      : [],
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
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Session-Id',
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

async function parseBoundedJsonBody(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw Object.assign(
      new Error('Video binary uploads must NEVER be sent through the Worker API. Send JSON metadata only.'),
      { code: 'BINARY_UPLOAD_NOT_ALLOWED_ON_API', httpStatus: 413 }
    );
  }
  const text = await request.text();
  if (text.length > maxBytes) {
    throw Object.assign(
      new Error(`Request payload exceeds ${Math.round(maxBytes / 1024)} KB JSON metadata limit.`),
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
    return { authorized: true, role: 'super_admin', isAdmin: true };
  }
  if (caller.role === 'admin') {
    return { authorized: true, role: 'admin', isAdmin: true };
  }

  const staffDoc = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
  if (
    staffDoc &&
    staffDoc.status === 'ACTIVE' &&
    Array.isArray(staffDoc.permissions) &&
    staffDoc.permissions.includes('qc.review')
  ) {
    return { authorized: true, role: staffDoc.staffRole || 'qc_staff', isAdmin: false };
  }

  return { authorized: false, role: caller.role || 'unauthorized', isAdmin: false };
}

/**
 * Computes concurrency-safe automatic QC assignment operations to commit atomically
 * alongside a newly completed video submission. Never throws or drops a submission if
 * no eligible QC reviewer is available — leaves it safely in PENDING_QC / UNASSIGNED
 * and notifies Super Admin.
 */
async function prepareAutoQcAssignmentWrites(firestore, { submissionDoc, assignmentId, nowIso }) {
  if (!firestore || typeof firestore.listDocs !== 'function') {
    return {
      assigned: false,
      submissionFields: {
        qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.UNASSIGNED,
        assignedQcUid: '',
        assignedQcName: '',
        assignedQcEmail: '',
        assignedQcAt: '',
        qcPriority: 'NORMAL',
        qcAssignmentMode: 'AUTO',
      },
      extraOps: [],
    };
  }

  try {
    const [staffList, existingSubmissions, rrState] = await Promise.all([
      firestore.listDocs('staff_profiles', { pageSize: 200 }).catch(() => []),
      firestore.listDocs('dataset_video_submissions', { pageSize: 500 }).catch(() => []),
      firestore.getDoc('system_config', 'qc_assignment_state').catch(() => null),
    ]);

    const activeCountsByUid = computeActiveWorkloadsByReviewer(
      existingSubmissions.filter((s) => s.id !== assignmentId)
    );
    const pick = selectEligibleQcReviewer({
      staffList,
      activeCountsByUid,
      submission: submissionDoc,
      roundRobinState: rrState,
    });

    const histId = generateSafeId('qcah');
    if (pick.assigned && pick.reviewer) {
      const reviewer = pick.reviewer;
      const extraOps = [
        {
          type: rrState ? 'set' : 'create',
          collection: 'system_config',
          docId: 'qc_assignment_state',
          data: {
            lastAssignedQcUid: reviewer.uid,
            lastAssignedAtIso: nowIso,
            roundRobinCounter: Number(rrState?.roundRobinCounter || 0) + 1,
            updatedAt: nowIso,
          },
          ...(rrState?._updateTime ? { updateTime: rrState._updateTime } : {}),
        },
        {
          type: 'create',
          collection: 'qc_assignment_history',
          docId: histId,
          data: {
            submissionId: assignmentId,
            assignmentId,
            action: 'AUTO_ASSIGNED',
            previousReviewerUid: '',
            previousReviewerName: '',
            previousReviewerEmail: '',
            newReviewerUid: reviewer.uid,
            newReviewerName: reviewer.fullName,
            newReviewerEmail: reviewer.email,
            previousAssignmentStatus: QC_ASSIGNMENT_STATUSES.UNASSIGNED,
            newAssignmentStatus: QC_ASSIGNMENT_STATUSES.ASSIGNED,
            reason: pick.reason,
            actorUid: 'system_auto_assign',
            actorEmail: 'system@futurezar.ai',
            actorRole: 'system',
            createdAt: nowIso,
          },
        },
      ];

      return {
        assigned: true,
        reviewer,
        submissionFields: {
          qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.ASSIGNED,
          assignedQcUid: reviewer.uid,
          assignedQcName: reviewer.fullName,
          assignedQcEmail: reviewer.email,
          assignedQcAt: nowIso,
          qcPriority: 'NORMAL',
          qcAssignmentMode: 'AUTO',
        },
        extraOps,
      };
    }

    // No eligible QC staff available -> keep safely PENDING_QC + UNASSIGNED & record audit + Super Admin alert
    const notifId = generateSafeId('notif');
    return {
      assigned: false,
      reviewer: null,
      submissionFields: {
        qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.UNASSIGNED,
        assignedQcUid: '',
        assignedQcName: '',
        assignedQcEmail: '',
        assignedQcAt: '',
        qcPriority: 'NORMAL',
        qcAssignmentMode: 'AUTO',
      },
      extraOps: [
        {
          type: 'create',
          collection: 'qc_assignment_history',
          docId: histId,
          data: {
            submissionId: assignmentId,
            assignmentId,
            action: 'UNASSIGNED_NO_CAPACITY',
            previousReviewerUid: '',
            previousReviewerName: '',
            previousReviewerEmail: '',
            newReviewerUid: '',
            newReviewerName: '',
            newReviewerEmail: '',
            previousAssignmentStatus: QC_ASSIGNMENT_STATUSES.UNASSIGNED,
            newAssignmentStatus: QC_ASSIGNMENT_STATUSES.UNASSIGNED,
            reason: 'No active QC staff below workload capacity available at submission time.',
            actorUid: 'system_auto_assign',
            actorEmail: 'system@futurezar.ai',
            actorRole: 'system',
            createdAt: nowIso,
          },
        },
        {
          type: 'create',
          collection: 'notifications',
          docId: notifId,
          data: {
            recipientRole: 'super_admin',
            type: 'QC_UNASSIGNED_QUEUE',
            title: 'Unassigned QC Video Awaiting Reviewer',
            body: `Submission "${submissionDoc.taskTitle || assignmentId}" could not be auto-assigned because no active QC staff had available capacity.`,
            submissionId: assignmentId,
            read: false,
            createdAt: nowIso,
          },
        },
      ],
    };
  } catch {
    return {
      assigned: false,
      reviewer: null,
      submissionFields: {
        qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.UNASSIGNED,
        assignedQcUid: '',
        assignedQcName: '',
        assignedQcEmail: '',
        assignedQcAt: '',
        qcPriority: 'NORMAL',
        qcAssignmentMode: 'AUTO',
      },
      extraOps: [],
    };
  }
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
  const putTtl = Number(env.PRESIGN_PUT_TTL_SECONDS || 900);
  const getTtl = Number(env.PRESIGN_GET_TTL_SECONDS || 300);
  const downloadTtl = Number(env.PRESIGN_DOWNLOAD_TTL_SECONDS || 180);
  const multipartSessionTtl = Number(
    env.MULTIPART_SESSION_TTL_SECONDS || DEFAULT_MULTIPART_SESSION_TTL_SECONDS
  );
  const preferredPartSizeBytes = Math.max(
    B2_MIN_MULTIPART_PART_SIZE_BYTES,
    Number(env.MULTIPART_PART_SIZE_BYTES || B2_DEFAULT_MULTIPART_PART_SIZE_BYTES)
  );
  const firestoreForHealth =
    deps.firestore ||
    createFirestoreRestClient({
      env,
      fetchImpl: deps.fetchImpl || fetch,
    });

  // ==========================================================================
  // A0. GET /api/fx-rates — Daily INR-Base Exchange Rates (24h Cached)
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/fx-rates') {
    const fxRes = await handlePublicFxRatesRoute({
      method,
      pathname,
      request,
      env,
      firestore: firestoreForHealth,
      deps,
      now: deps.now instanceof Date ? deps.now : new Date(),
      jsonResponse,
    });
    if (fxRes) return fxRes;
  }

  // ==========================================================================
  // A. GET /api/health
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/health') {
    const missingConfiguration = [...b2Cfg.missing, ...fbCfg.missing];
    const policy =
      fbCfg.configured || deps.firestore
        ? await loadAuthoritativeUploadPolicy(firestoreForHealth, env)
        : await loadAuthoritativeUploadPolicy(null, env);
    const checkB2 = url.searchParams.get('checkB2') === '1';
    const b2Capabilities =
      checkB2 && b2Cfg.configured
        ? await (deps.inspectB2KeyCapabilities || inspectB2KeyCapabilities)(b2Cfg, {
            fetchImpl: deps.fetchImpl || fetch,
          })
        : undefined;
    const ready = b2Cfg.configured && fbCfg.configured && policy.ok;
    const emailCfg = getEmailProviderConfig(env);
    return jsonResponse(
      {
        ok: true,
        status: !b2Cfg.configured || !fbCfg.configured
          ? 'STORAGE_NOT_CONFIGURED'
          : policy.ok
            ? 'READY'
            : policy.status,
        environment: String(env.ENVIRONMENT || 'production'),
        provider: 'backblaze_b2',
        backend: 'cloudflare_workers',
        b2Configured: b2Cfg.configured,
        bucketConfigured: Boolean(b2Cfg.bucket),
        ...(b2Capabilities ? { b2Capabilities } : {}),
        firebaseConfigured: fbCfg.configured,
        firebaseAuthVerificationReady: true,
        emailConfigured: emailCfg.configured,
        emailProvider: emailCfg.provider,
        configured: ready,
        multipartSupported: true,
        defaultPartSizeBytes: preferredPartSizeBytes,
        uploadPolicyLoaded: policy.ok,
        uploadPolicySource: policy.ok ? policy.source : 'error',
        uploadPolicyUpdatedAtIso: policy.ok ? policy.updatedAtIso : '',
        maxFileSizeBytes: policy.ok ? policy.maxFileSizeBytes : 0,
        maxVideoFileSizeGb: policy.ok ? policy.maxVideoFileSizeGb : 0,
        minDurationSeconds: MIN_RECORDING_DURATION_SECONDS,
        providerCeilingBytes: MAX_PROVIDER_FILE_SIZE_BYTES,
        missingConfiguration,
        message: !policy.ok
          ? policy.message
          : ready
            ? 'Cloudflare Worker API, Firebase verification, and Backblaze B2 private storage are ready.'
            : 'Cloudflare Worker is online, but required server secrets (B2 and/or Firebase service account) are not configured yet.',
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // A1B. GET /api/translation-status — Non-Secret Translation Provider Readiness
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/translation-status') {
    const providerCfg = resolveTranslationProviderConfig(env);
    return jsonResponse(
      {
        ok: true,
        configured: providerCfg.configured,
        provider: providerCfg.provider,
        supportedLanguages: SUPPORTED_TRANSLATION_LANGUAGES,
        ...(providerCfg.missingSecrets ? { missingSecrets: providerCfg.missingSecrets } : {}),
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // A1B-2. Contact / Sales Enquiry Email OTP Routes (`/api/email/contact-otp/*`)
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/email/contact-otp/request') {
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

    const emailCheck = validateRecipientEmail(body.email);
    const fullName = sanitizeEmailField(body.fullName || 'there', 120);
    const language = sanitizeEmailField(body.language || 'en', 10);
    if (!emailCheck.valid) {
      return jsonResponse(
        { ok: false, status: 'INVALID_EMAIL', message: emailCheck.error || 'Please enter a valid email address.' },
        400,
        request,
        env
      );
    }

    if (!firestoreForHealth.configured && !deps.firestore) {
      return jsonResponse(
        { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Verification service is not configured yet.' },
        503,
        request,
        env
      );
    }

    const nowOtp = deps.now instanceof Date ? deps.now : new Date();
    const nowOtpIso = nowOtp.toISOString();
    const clientIp =
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
      'unknown';

    const ipLimit = await checkEmailRateLimit({
      firestore: firestoreForHealth,
      scopeKey: `contact_otp_ip:${clientIp}`,
      maxRequests: 10,
      windowSeconds: 900,
      now: nowOtp,
    });
    if (!ipLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: ipLimit.retryAfterSeconds,
          message: 'Too many verification code requests. Please wait a few minutes and try again.',
        },
        429,
        request,
        env
      );
    }

    const emailKeyBytes = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`contact_otp:${emailCheck.email}`))
    );
    const emailHash = Array.from(emailKeyBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);

    const emailLimit = await checkEmailRateLimit({
      firestore: firestoreForHealth,
      scopeKey: `contact_otp_email:${emailHash}`,
      maxRequests: 5,
      windowSeconds: 900,
      now: nowOtp,
    });
    if (!emailLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: emailLimit.retryAfterSeconds,
          message: 'Too many OTP requests for this email address. Please wait before trying again.',
        },
        429,
        request,
        env
      );
    }

    const otpCooldownSeconds = 60;
    const otpTtlSeconds = 600;
    const otpMaxAttempts = 5;
    const otpPepper = String(env.CAREERS_OTP_PEPPER || env.FIREBASE_PROJECT_ID || 'futurezar-contact-otp').trim();
    const ptrDocId = `ptr_contact_${emailHash}`;
    const existingPtr = await firestoreForHealth.getDoc('contact_inquiry_otps', ptrDocId).catch(() => null);

    if (existingPtr?.lastSentAtIso) {
      const elapsedSec = Math.floor((nowOtp.getTime() - Date.parse(existingPtr.lastSentAtIso)) / 1000);
      if (Number.isFinite(elapsedSec) && elapsedSec >= 0 && elapsedSec < otpCooldownSeconds) {
        const retryAfterSeconds = otpCooldownSeconds - elapsedSec;
        return jsonResponse(
          {
            ok: false,
            status: 'OTP_COOLDOWN_ACTIVE',
            retryAfterSeconds,
            message: `Please wait ${retryAfterSeconds} seconds before requesting a new verification code.`,
          },
          429,
          request,
          env
        );
      }
    }

    if (existingPtr?.activeSessionId) {
      const prevSession = await firestoreForHealth
        .getDoc('contact_inquiry_otps', existingPtr.activeSessionId)
        .catch(() => null);
      if (prevSession && prevSession.status === 'PENDING') {
        await firestoreForHealth
          .setDoc('contact_inquiry_otps', existingPtr.activeSessionId, {
            ...prevSession,
            status: 'SUPERSEDED',
            updatedAtIso: nowOtpIso,
          })
          .catch(() => {});
      }
    }

    const otpCode = typeof deps.generateOtp === 'function' ? deps.generateOtp() : generateSecureOtpCode();
    const saltBytes = new Uint8Array(16);
    crypto.getRandomValues(saltBytes);
    const salt = Array.from(saltBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const otpHash = await hashCareerOtp({
      otpCode,
      salt,
      email: emailCheck.email,
      jobId: 'contact_enquiry',
      purpose: 'contact_inquiry',
      pepper: otpPepper,
    });

    const idBytes = new Uint8Array(8);
    crypto.getRandomValues(idBytes);
    const otpSessionId = `cotp_${nowOtp.getTime().toString(36)}_${Array.from(idBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')}`;
    const expiresAtIso = new Date(nowOtp.getTime() + otpTtlSeconds * 1000).toISOString();
    const expiresMinutes = Math.max(1, Math.round(otpTtlSeconds / 60));

    const emailRes = await dispatchTransactionalEmail({
      env,
      firestore: firestoreForHealth,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now: nowOtp,
      templateKey: 'contact_inquiry_otp',
      to: emailCheck.email,
      language,
      senderAlias: 'no-reply',
      variables: {
        fullName,
        otpCode,
        expiresMinutes: String(expiresMinutes),
      },
      idempotencyKey: `contact_otp:${otpSessionId}`,
      workflowRef: otpSessionId,
      actorUid: 'public_contact',
      actorRole: 'public',
    });

    if (!emailRes.delivered) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: emailRes.status || 'EMAIL_DELIVERY_FAILED',
          message:
            emailRes.status === 'EMAIL_PROVIDER_NOT_CONFIGURED'
              ? `Automated email OTP delivery is awaiting activation on the server. Please email our sales team directly at ${PUBLIC_SUPPORT_EMAIL}.`
              : emailRes.message || 'Unable to send verification code right now.',
        },
        emailRes.httpStatus || 503,
        request,
        env
      );
    }

    await firestoreForHealth.setDoc('contact_inquiry_otps', otpSessionId, {
      otpSessionId,
      purpose: 'contact_inquiry',
      email: emailCheck.email,
      emailHash,
      otpHash,
      salt,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: otpMaxAttempts,
      createdAtIso: nowOtpIso,
      updatedAtIso: nowOtpIso,
      expiresAtIso,
      verificationTokenHash: '',
    });

    await firestoreForHealth.setDoc('contact_inquiry_otps', ptrDocId, {
      purpose: 'contact_inquiry_pointer',
      emailHash,
      activeSessionId: otpSessionId,
      lastSentAtIso: nowOtpIso,
      updatedAtIso: nowOtpIso,
    });

    return jsonResponse(
      {
        ok: true,
        delivered: true,
        otpSessionId,
        expiresInSeconds: otpTtlSeconds,
        cooldownSeconds: otpCooldownSeconds,
        message: 'A 6-digit verification code has been sent to your email address.',
      },
      200,
      request,
      env
    );
  }

  if (method === 'POST' && pathname === '/api/email/contact-otp/verify') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, verified: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const otpSessionId = sanitizeEmailField(body.otpSessionId, 120);
    const emailCheck = validateRecipientEmail(body.email);
    const otpCode = String(body.otpCode || '').trim();
    if (!otpSessionId || !emailCheck.valid || !/^\d{6}$/.test(otpCode)) {
      return jsonResponse(
        {
          ok: false,
          verified: false,
          status: 'INVALID_OTP_PAYLOAD',
          message: 'Please enter the 6-digit verification code sent to your email.',
        },
        400,
        request,
        env
      );
    }

    const nowVerify = deps.now instanceof Date ? deps.now : new Date();
    const nowVerifyIso = nowVerify.toISOString();
    const session = await firestoreForHealth.getDoc('contact_inquiry_otps', otpSessionId).catch(() => null);
    if (!session || session.purpose !== 'contact_inquiry') {
      return jsonResponse(
        { ok: false, verified: false, status: 'OTP_SESSION_NOT_FOUND', message: 'Verification session not found. Please request a new code.' },
        404,
        request,
        env
      );
    }
    if (session.email !== emailCheck.email) {
      return jsonResponse(
        { ok: false, verified: false, status: 'OTP_EMAIL_MISMATCH', message: 'Email address does not match the verification request.' },
        403,
        request,
        env
      );
    }
    if (session.status === 'CONSUMED') {
      return jsonResponse(
        { ok: false, verified: false, status: 'OTP_ALREADY_USED', message: 'This verification code has already been used.' },
        409,
        request,
        env
      );
    }
    if (session.status === 'SUPERSEDED') {
      return jsonResponse(
        { ok: false, verified: false, status: 'OTP_SUPERSEDED', message: 'A newer verification code was sent. Please use the latest code.' },
        409,
        request,
        env
      );
    }
    if (Date.parse(session.expiresAtIso) <= nowVerify.getTime()) {
      await firestoreForHealth
        .setDoc('contact_inquiry_otps', otpSessionId, { ...session, status: 'EXPIRED', updatedAtIso: nowVerifyIso })
        .catch(() => {});
      return jsonResponse(
        { ok: false, verified: false, status: 'OTP_EXPIRED', message: 'Verification code expired. Please request a new code.' },
        410,
        request,
        env
      );
    }
    const maxAttempts = Number(session.maxAttempts || 5);
    const currentAttempts = Number(session.attempts || 0);
    if (currentAttempts >= maxAttempts || session.status === 'LOCKED') {
      return jsonResponse(
        { ok: false, verified: false, status: 'OTP_MAX_ATTEMPTS', message: 'Maximum verification attempts exceeded. Please request a new code.' },
        429,
        request,
        env
      );
    }

    const otpPepper = String(env.CAREERS_OTP_PEPPER || env.FIREBASE_PROJECT_ID || 'futurezar-contact-otp').trim();
    const expectedHash = await hashCareerOtp({
      otpCode,
      salt: session.salt,
      email: emailCheck.email,
      jobId: 'contact_enquiry',
      purpose: 'contact_inquiry',
      pepper: otpPepper,
    });
    const actualHash = String(session.otpHash || '');
    let diff = expectedHash.length ^ actualHash.length;
    for (let i = 0; i < Math.min(expectedHash.length, actualHash.length); i += 1) {
      diff |= expectedHash.charCodeAt(i) ^ actualHash.charCodeAt(i);
    }

    if (diff !== 0) {
      const nextAttempts = currentAttempts + 1;
      await firestoreForHealth
        .setDoc('contact_inquiry_otps', otpSessionId, {
          ...session,
          attempts: nextAttempts,
          status: nextAttempts >= maxAttempts ? 'LOCKED' : 'PENDING',
          updatedAtIso: nowVerifyIso,
        })
        .catch(() => {});
      return jsonResponse(
        {
          ok: false,
          verified: false,
          status: 'OTP_INVALID',
          remainingAttempts: Math.max(0, maxAttempts - nextAttempts),
          message: 'Incorrect verification code. Please check your email and try again.',
        },
        400,
        request,
        env
      );
    }

    const tokenBytes = new Uint8Array(24);
    crypto.getRandomValues(tokenBytes);
    const verificationToken = Array.from(tokenBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const tokenHashBytes = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`contact_vtok:${verificationToken}`))
    );
    const verificationTokenHash = Array.from(tokenHashBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    await firestoreForHealth.setDoc('contact_inquiry_otps', otpSessionId, {
      ...session,
      status: 'VERIFIED',
      verifiedAtIso: nowVerifyIso,
      updatedAtIso: nowVerifyIso,
      verificationTokenHash,
    });

    return jsonResponse(
      {
        ok: true,
        verified: true,
        otpSessionId,
        verificationToken,
        verifiedEmail: emailCheck.email,
        message: 'Email address verified successfully.',
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // A1C. POST /api/email/contact-inquiry — Public Contact Form Gateway (Rate-Limited, Locked Recipients)
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/email/contact-inquiry') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, delivered: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    // Silent honeypot trap for basic automated form spam
    if (String(body.website || '').trim()) {
      return jsonResponse(
        { ok: true, delivered: false, status: 'ACCEPTED', message: 'Inquiry received.' },
        200,
        request,
        env
      );
    }

    const fullName = sanitizeEmailField(body.fullName, 120);
    const mobile = sanitizeEmailField(body.mobile, 32);
    const organization = sanitizeEmailField(body.organization, 160);
    const inquiryType = sanitizeEmailField(body.inquiryType, 120);
    const programTier = sanitizeEmailField(body.programTier || '', 120);
    const datasetCategory = sanitizeEmailField(body.datasetCategory || '', 140);
    const recordingHours = sanitizeEmailField(body.recordingHours || '', 100);
    const messageText = sanitizeEmailField(body.message, 1500);
    const language = sanitizeEmailField(body.language || 'en', 10);
    const emailCheck = validateRecipientEmail(body.email);

    if (!fullName || !emailCheck.valid || !inquiryType || messageText.length < 10) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'INVALID_INQUIRY_PAYLOAD',
          message: 'Please provide your full name, a valid email address, an inquiry category, and a brief message (at least 10 characters).',
        },
        400,
        request,
        env
      );
    }

    const nowContact = deps.now instanceof Date ? deps.now : new Date();
    const nowContactIso = nowContact.toISOString();

    // Verify & atomically consume Email OTP session when OTP verification is requested/provided
    const requireOtp = Boolean(body.requireOtp);
    const otpSessionId = sanitizeEmailField(body.otpSessionId || '', 120);
    const verificationToken = String(body.verificationToken || '').trim();
    let emailVerified = false;
    let verifiedOtpSession = null;

    if (requireOtp || otpSessionId || verificationToken) {
      if (!otpSessionId || !verificationToken) {
        return jsonResponse(
          {
            ok: false,
            delivered: false,
            status: 'OTP_VERIFICATION_REQUIRED',
            message: 'Please verify your email address via OTP before submitting your enquiry.',
          },
          400,
          request,
          env
        );
      }

      const otpDoc = await firestoreForHealth.getDoc('contact_inquiry_otps', otpSessionId).catch(() => null);
      if (!otpDoc || otpDoc.purpose !== 'contact_inquiry') {
        return jsonResponse(
          { ok: false, delivered: false, status: 'OTP_SESSION_NOT_FOUND', message: 'Email verification session expired or invalid. Please verify your email again.' },
          403,
          request,
          env
        );
      }
      if (otpDoc.status === 'CONSUMED') {
        return jsonResponse(
          { ok: false, delivered: false, status: 'OTP_ALREADY_USED', message: 'This email verification has already been used. Please request a new code.' },
          409,
          request,
          env
        );
      }
      if (otpDoc.status !== 'VERIFIED' || otpDoc.email !== emailCheck.email) {
        return jsonResponse(
          { ok: false, delivered: false, status: 'OTP_NOT_VERIFIED', message: 'Email address does not match your verified OTP session.' },
          403,
          request,
          env
        );
      }
      if (Date.parse(otpDoc.expiresAtIso) <= nowContact.getTime()) {
        return jsonResponse(
          { ok: false, delivered: false, status: 'OTP_EXPIRED', message: 'Your email verification session expired. Please verify your email again.' },
          410,
          request,
          env
        );
      }

      const suppliedTokHashBytes = new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`contact_vtok:${verificationToken}`))
      );
      const suppliedTokHash = Array.from(suppliedTokHashBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const storedTokHash = String(otpDoc.verificationTokenHash || '');
      let tokDiff = suppliedTokHash.length ^ storedTokHash.length;
      for (let i = 0; i < Math.min(suppliedTokHash.length, storedTokHash.length); i += 1) {
        tokDiff |= suppliedTokHash.charCodeAt(i) ^ storedTokHash.charCodeAt(i);
      }
      if (tokDiff !== 0) {
        return jsonResponse(
          { ok: false, delivered: false, status: 'OTP_TOKEN_INVALID', message: 'Invalid email verification token. Please verify your email again.' },
          403,
          request,
          env
        );
      }
      emailVerified = true;
      verifiedOtpSession = otpDoc;
    }

    const clientIp =
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
      'unknown';

    const ipLimit = await checkEmailRateLimit({
      firestore: firestoreForHealth,
      scopeKey: `contact_ip:${clientIp}`,
      maxRequests: 5,
      windowSeconds: 900,
      now: nowContact,
    });
    if (!ipLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: ipLimit.retryAfterSeconds,
          message: 'Too many inquiries submitted recently. Please wait a few minutes and try again.',
        },
        429,
        request,
        env
      );
    }

    const emailLimit = await checkEmailRateLimit({
      firestore: firestoreForHealth,
      scopeKey: `contact_email:${emailCheck.email}`,
      maxRequests: 3,
      windowSeconds: 900,
      now: nowContact,
    });
    if (!emailLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: emailLimit.retryAfterSeconds,
          message: 'Too many inquiries submitted from this email address recently. Please wait a few minutes.',
        },
        429,
        request,
        env
      );
    }

    const inquiryRef = sanitizeEmailField(
      body.inquiryRef || `FZ-CNT-${nowContact.getTime().toString(36).toUpperCase()}`,
      64
    );
    const idempotencyBase = sanitizeEmailField(body.idempotencyKey || inquiryRef, 96);

    // 1. Dispatch internal alert strictly to contact@futurezar.ai (never caller-supplied recipient!)
    const adminNotifyRes = await dispatchTransactionalEmail({
      env,
      firestore: firestoreForHealth,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now: nowContact,
      templateKey: 'admin_inquiry_notification',
      to: PUBLIC_SUPPORT_EMAIL,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        fullName,
        inquirerEmail: emailCheck.email,
        mobile: mobile || 'Not provided',
        organization: organization || 'Not specified',
        inquiryType,
        programTier,
        datasetCategory,
        recordingHours,
        emailVerified,
        inquiryRef,
        messageSummary: messageText,
      },
      idempotencyKey: `${idempotencyBase}:admin`,
      workflowRef: inquiryRef,
      actorUid: 'public_contact',
      actorRole: 'public',
    });

    if (!adminNotifyRes.delivered) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          inquiryRef,
          status: adminNotifyRes.status,
          message:
            adminNotifyRes.status === 'EMAIL_PROVIDER_NOT_CONFIGURED'
              ? `Automated email dispatch is not yet configured. Please contact us directly at ${PUBLIC_SUPPORT_EMAIL}.`
              : adminNotifyRes.message,
        },
        adminNotifyRes.httpStatus || 503,
        request,
        env
      );
    }

    // Consume verified OTP session & persist structured sales lead in Firestore
    if (verifiedOtpSession) {
      await firestoreForHealth
        .setDoc('contact_inquiry_otps', otpSessionId, {
          ...verifiedOtpSession,
          status: 'CONSUMED',
          consumedAtIso: nowContactIso,
          inquiryRef,
          updatedAtIso: nowContactIso,
        })
        .catch(() => {});
    }

    if (firestoreForHealth.configured || deps.firestore) {
      await firestoreForHealth
        .setDoc('public_contact_inquiries', inquiryRef, {
          inquiryRef,
          fullName,
          email: emailCheck.email,
          mobile: mobile || '',
          organization: organization || '',
          inquiryType,
          programTier: programTier || '',
          datasetCategory: datasetCategory || '',
          recordingHours: recordingHours || '',
          message: messageText,
          emailVerified,
          status: 'NEW',
          createdAtIso: nowContactIso,
        })
        .catch(() => {});
    }

    // 2. Dispatch acknowledgement strictly to the validated inquirer email
    const ackRes = await dispatchTransactionalEmail({
      env,
      firestore: firestoreForHealth,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now: nowContact,
      templateKey: 'contact_inquiry_acknowledgement',
      to: emailCheck.email,
      language,
      senderAlias: 'contact',
      variables: {
        fullName,
        inquiryType,
        programTier,
        datasetCategory,
        recordingHours,
        inquiryRef,
      },
      idempotencyKey: `${idempotencyBase}:ack`,
      workflowRef: inquiryRef,
      actorUid: 'public_contact',
      actorRole: 'public',
    });

    return jsonResponse(
      {
        ok: true,
        delivered: true,
        inquiryRef,
        status: 'SENT',
        emailVerified,
        adminNotified: true,
        acknowledgementSent: Boolean(ackRes.delivered),
        message: 'Thank you! Your enquiry has been received. Our sales team will contact you shortly.',
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // A1D. Stage 3 Public Careers & OTP Routes (`/api/careers/*`, rate-limited & OTP-gated)
  // ==========================================================================
  if (pathname.startsWith('/api/careers')) {
    const nowCareers = deps.now instanceof Date ? deps.now : new Date();
    const careersPublicResponse = await handleCareersPublicRoutes({
      method,
      pathname,
      url,
      request,
      env,
      firestore: firestoreForHealth,
      b2Cfg,
      deps,
      now: nowCareers,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (careersPublicResponse) return careersPublicResponse;
  }

  // ==========================================================================
  // A1E. Stage 4 Calendly Webhook v2 Receiver (HMAC-SHA256 Signed, No Firebase JWT)
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/meetings/calendly-webhook') {
    const nowCalendly = deps.now instanceof Date ? deps.now : new Date();
    return handleCalendlyWebhookRequest({
      request,
      env,
      firestore: firestoreForHealth,
      deps,
      now: nowCalendly,
      jsonResponse,
    });
  }

  // ==========================================================================
  // A1F. Stage 5 Payment Provider Webhook Receiver (Cryptographically Signed, No Firebase JWT)
  // ==========================================================================
  const paymentWhMatch = method === 'POST' ? pathname.match(/^\/api\/payments\/webhook\/([a-z0-9_]{3,32})$/) : null;
  if (paymentWhMatch) {
    const nowPayWh = deps.now instanceof Date ? deps.now : new Date();
    return handlePaymentWebhookRequest({
      provider: paymentWhMatch[1],
      request,
      env,
      firestore: firestoreForHealth,
      deps,
      now: nowPayWh,
      jsonResponse,
    });
  }

  // ==========================================================================
  // A1G. Stage 6 Candidate Payout Provider Webhook Receiver (Cryptographically Signed, No Firebase JWT)
  // ==========================================================================
  const payoutWhMatch =
    method === 'POST'
      ? pathname.match(/^\/api\/candidate-finance\/payout-webhook\/([a-z0-9_]{3,32})$/)
      : null;
  if (payoutWhMatch) {
    const nowPayoutWh = deps.now instanceof Date ? deps.now : new Date();
    return handleCandidatePayoutWebhookRequest({
      provider: payoutWhMatch[1],
      request,
      env,
      firestore: firestoreForHealth,
      deps,
      now: nowPayoutWh,
      jsonResponse,
    });
  }

  // ==========================================================================
  // A1H. Public Staff Invitation Token Validation, OTP & Acceptance Routes
  //      (Token-Bound & Rate-Limited — NEVER Public Self-Registration)
  // ==========================================================================
  if (
    pathname === '/api/staff-invitations/validate' ||
    pathname === '/api/staff-invitations/otp/request' ||
    pathname === '/api/staff-invitations/accept'
  ) {
    const staffInvPubRes = await handleStaffInvitationPublicRoutes({
      method,
      pathname,
      request,
      env,
      deps,
      firestore: firestoreForHealth,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (staffInvPubRes) return staffInvPubRes;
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

  // Allow freshly registered unverified accounts ONLY for their own onboarding & verification emails
  const isSelfConfirmationEmailRoute =
    method === 'POST' && (pathname === '/api/email/send' || pathname === '/api/email/send-verification');
  if (!caller.emailVerified && !isSelfConfirmationEmailRoute) {
    return jsonResponse(
      {
        ok: false,
        status: 'EMAIL_NOT_VERIFIED',
        message: 'Verified email address is required before using FutureZar APIs.',
      },
      403,
      request,
      env
    );
  }

  const firestore = firestoreForHealth;
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const checkB2Head = deps.verifyB2ObjectExists || verifyB2ObjectExists;
  const initB2Multipart = deps.initiateB2MultipartUpload || initiateB2MultipartUpload;
  const signB2PartUrl = deps.generateB2MultipartPartPresignedUrl || generateB2MultipartPartPresignedUrl;
  const finishB2Multipart = deps.completeB2MultipartUpload || completeB2MultipartUpload;
  const cancelB2Multipart = deps.abortB2MultipartUpload || abortB2MultipartUpload;
  const now = deps.now instanceof Date ? deps.now : new Date();

  // Enforce server-side session revocation on subsequent authenticated requests
  const sessionGate = await enforceActiveSessionGate({ caller, request, firestore });
  if (!sessionGate.allowed) {
    return jsonResponse(
      {
        ok: false,
        status: sessionGate.status || 'SESSION_REVOKED',
        message: sessionGate.message || 'Session revoked. Please sign in again.',
      },
      sessionGate.httpStatus || 401,
      request,
      env
    );
  }

  // ==========================================================================
  // A2-SEC. Super Admin Account Security & Login Activity (`/api/admin/security/*`)
  // ==========================================================================
  if (pathname.startsWith('/api/admin/security')) {
    const secRes = await handleAccountSecurityRoutes({
      method,
      pathname,
      url,
      request,
      env,
      deps,
      caller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (secRes) return secRes;
  }

  // ==========================================================================
  // A2-LIFE. Super Admin Account Lifecycle & Data Control (`/api/admin/lifecycle/*`)
  // ==========================================================================
  if (pathname.startsWith('/api/admin/lifecycle')) {
    const lifeRes = await handleAccountLifecycleRoutes({
      method,
      pathname,
      request,
      env,
      deps,
      caller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (lifeRes) return lifeRes;
  }

  // ==========================================================================
  // A2-LEG. Legal, Agreements & Compliance Governance Center (`/api/admin/legal/*`)
  // ==========================================================================
  if (pathname.startsWith('/api/admin/legal')) {
    const legalRes = await handleLegalGovernanceRoutes({
      method,
      pathname,
      url,
      request,
      env,
      deps,
      caller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (legalRes) return legalRes;
  }

  // ==========================================================================
  // A2-FINOPS. Finance Operations, Tax & Reconciliation Center (`/api/admin/finance-ops/*`)
  // ==========================================================================
  if (pathname.startsWith('/api/admin/finance-ops')) {
    const finOpsRes = await handleFinanceOperationsRoutes({
      method,
      pathname,
      request,
      env,
      deps,
      caller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (finOpsRes) return finOpsRes;
  }

  // ==========================================================================
  // A2-INV. Authenticated Staff Invitations Management (`/api/staff-invitations*`)
  // ==========================================================================
  if (pathname.startsWith('/api/staff-invitations')) {
    const staffInvAdminRes = await handleStaffInvitationAdminRoutes({
      method,
      pathname,
      request,
      env,
      deps,
      caller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (staffInvAdminRes) return staffInvAdminRes;
  }

  // ==========================================================================
  // A2-DIR. Scalable Indexed Directory Search (`GET /api/admin/directory/search`)
  //         Built for 100,000+ users & candidates: O(1) ID lookup + O(log N)
  //         Firestore range prefix queries; max 25 items returned per request.
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/directory/search') {
    const callerRole = String(caller.role || '').trim().toLowerCase();
    const isAdminLevel = ['super_admin', 'admin', 'management'].includes(callerRole);
    let staffDoc = null;
    if (!isAdminLevel) {
      staffDoc = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
    }
    const activeStaffRole =
      staffDoc && String(staffDoc.status || '').toUpperCase() === 'ACTIVE'
        ? String(staffDoc.staffRole || '').trim().toLowerCase()
        : '';
    const canSearchAll =
      isAdminLevel || ['admin', 'management', 'hr_manager'].includes(activeStaffRole);
    const canSearchScopedHr = ['hr', 'hr_executive', 'team_leader'].includes(activeStaffRole);

    if (!canSearchAll && !canSearchScopedHr) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Admin or authorized staff access required.' },
        403,
        request,
        env
      );
    }

    const searchType = String(url.searchParams.get('type') || 'candidates').trim().toLowerCase() === 'users'
      ? 'users'
      : 'candidates';
    const rawQ = String(url.searchParams.get('q') || '').trim().slice(0, 100);
    const limit = Math.max(1, Math.min(25, Math.round(Number(url.searchParams.get('limit') || 15)) || 15));

    if (searchType === 'users' && !canSearchAll) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Only Super Admin or Management can search all registered users.' },
        403,
        request,
        env
      );
    }

    const toTitlePrefix = (str) =>
      str
        .split(/\s+/)
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''))
        .join(' ');

    const runPrefixQuery = async (colName, fieldName, prefix, max = 15) => {
      if (!prefix) return [];
      try {
        return await firestore.queryCollection(colName, {
          filters: [
            { field: fieldName, op: 'GREATER_THAN_OR_EQUAL', value: prefix },
            { field: fieldName, op: 'LESS_THAN_OR_EQUAL', value: `${prefix}\uf8ff` },
          ],
          limit: max,
        });
      } catch {
        return [];
      }
    };

    const normalizeItem = (docData, source) => {
      const uid = String(docData.uid || docData.id || '');
      const fullName = String(docData.fullName || docData.displayName || '').trim();
      return {
        uid,
        id: uid,
        fullName: fullName || 'Unnamed User',
        displayName: String(docData.displayName || docData.fullName || fullName || 'Unnamed User').trim(),
        email: String(docData.email || '').trim().toLowerCase(),
        mobile: String(docData.mobile || docData.mobileE164 || docData.nationalMobile || '').trim(),
        candidateId: String(docData.candidateId || '').trim(),
        city: String(docData.city || '').trim(),
        state: String(docData.state || '').trim(),
        status: String(docData.lifecycleState || docData.status || 'Active').trim(),
        role: String(docData.role || (source === 'candidates' ? 'candidate' : 'user')).trim(),
        source,
      };
    };

    const byUid = new Map();
    const addDocs = (list, source) => {
      for (const d of list || []) {
        if (!d) continue;
        if (canSearchScopedHr && !canSearchAll) {
          if (d.assignedHrUid !== caller.uid && d.assignedStaffUid !== caller.uid) continue;
        }
        const item = normalizeItem(d, source);
        if (!item.uid) continue;
        const existing = byUid.get(item.uid);
        if (!existing) {
          byUid.set(item.uid, item);
        } else {
          byUid.set(item.uid, {
            ...existing,
            fullName: existing.fullName !== 'Unnamed User' ? existing.fullName : item.fullName,
            displayName: existing.displayName !== 'Unnamed User' ? existing.displayName : item.displayName,
            email: existing.email || item.email,
            mobile: existing.mobile || item.mobile,
            candidateId: existing.candidateId || item.candidateId,
            city: existing.city || item.city,
            state: existing.state || item.state,
          });
        }
      }
    };

    if (!rawQ) {
      if (canSearchScopedHr && !canSearchAll) {
        const scoped = await firestore
          .queryCollection('candidates', {
            filters: [{ field: 'assignedHrUid', op: 'EQUAL', value: caller.uid }],
            limit,
          })
          .catch(() => []);
        addDocs(scoped, 'candidates');
      } else {
        const primaryCol = searchType === 'users' ? 'users' : 'candidates';
        const recent = await firestore.listDocs(primaryCol, { pageSize: limit }).catch(() => []);
        addDocs(recent, primaryCol);
      }
    } else {
      const cleanQ = rawQ.replace(/\s+/g, ' ');
      const qLower = cleanQ.toLowerCase();
      const qTitle = toTitlePrefix(cleanQ);
      const digitsOnly = cleanQ.replace(/\D/g, '');
      const looksLikeEmail = cleanQ.includes('@');
      const looksLikePhone =
        !looksLikeEmail &&
        digitsOnly.length >= 3 &&
        (/^[\d+\-\s()]+$/.test(cleanQ) || digitsOnly.length >= 6);
      const looksLikeCandidateId = !looksLikeEmail && /^(fz|cand)[-_a-z0-9]{1,}$/i.test(cleanQ);
      const tasks = [];

      // Smart query routing: run ONLY the targeted indexed queries matching input shape
      // (cuts Firestore RPCs per keystroke from ~12 down to 2-4!)
      if (looksLikeEmail) {
        tasks.push(
          runPrefixQuery('candidates', 'email', qLower, limit).then((r) => addDocs(r, 'candidates'))
        );
        if (searchType === 'users') {
          tasks.push(
            runPrefixQuery('users', 'email', qLower, limit).then((r) => addDocs(r, 'users'))
          );
        }
      } else if (looksLikePhone) {
        tasks.push(
          runPrefixQuery('candidates', 'nationalMobile', digitsOnly, limit).then((r) => addDocs(r, 'candidates'))
        );
        tasks.push(
          runPrefixQuery('candidates', 'mobile', cleanQ, limit).then((r) => addDocs(r, 'candidates'))
        );
        tasks.push(
          runPrefixQuery('candidates', 'mobileE164', cleanQ.startsWith('+') ? cleanQ : `+91${digitsOnly}`, limit).then((r) => addDocs(r, 'candidates'))
        );
        if (searchType === 'users') {
          tasks.push(
            runPrefixQuery('users', 'mobile', cleanQ, limit).then((r) => addDocs(r, 'users'))
          );
        }
      } else if (looksLikeCandidateId) {
        tasks.push(
          runPrefixQuery('candidates', 'candidateId', cleanQ.toUpperCase(), limit).then((r) => addDocs(r, 'candidates'))
        );
      } else {
        // Name / partial keyword search + direct O(1) ID check for long spaceless tokens
        if (cleanQ.length >= 12 && !cleanQ.includes(' ')) {
          tasks.push(
            firestore.getDoc('candidates', cleanQ).then((d) => (d ? addDocs([d], 'candidates') : null)).catch(() => null)
          );
          if (searchType === 'users') {
            tasks.push(
              firestore.getDoc('users', cleanQ).then((d) => (d ? addDocs([d], 'users') : null)).catch(() => null)
            );
          }
        }
        tasks.push(
          runPrefixQuery('candidates', 'fullName', qTitle, limit).then((r) => addDocs(r, 'candidates'))
        );
        if (cleanQ !== qTitle) {
          tasks.push(
            runPrefixQuery('candidates', 'fullName', cleanQ, limit).then((r) => addDocs(r, 'candidates'))
          );
        }
        if (!cleanQ.includes(' ')) {
          tasks.push(
            runPrefixQuery('candidates', 'email', qLower, limit).then((r) => addDocs(r, 'candidates'))
          );
        }
        if (searchType === 'users') {
          tasks.push(
            runPrefixQuery('users', 'displayName', qTitle, limit).then((r) => addDocs(r, 'users'))
          );
          if (cleanQ !== qTitle) {
            tasks.push(
              runPrefixQuery('users', 'displayName', cleanQ, limit).then((r) => addDocs(r, 'users'))
            );
          }
          if (!cleanQ.includes(' ')) {
            tasks.push(
              runPrefixQuery('users', 'email', qLower, limit).then((r) => addDocs(r, 'users'))
            );
          }
        }
      }

      await Promise.all(tasks);
    }

    const items = Array.from(byUid.values()).slice(0, limit);
    return jsonResponse(
      {
        ok: true,
        type: searchType,
        query: rawQ,
        count: items.length,
        indexedSearch: true,
        items,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // A2-CAP. Shared Project & Task Recording Capacity + Reservation Engine
  //         (`/api/recording-capacity/*` & `/api/admin/recording-capacity/*`)
  // ==========================================================================
  if (
    pathname.startsWith('/api/recording-capacity') ||
    pathname.startsWith('/api/admin/recording-capacity')
  ) {
    const capRouteRes = await handleRecordingCapacityRoutes({
      method,
      pathname,
      request,
      env,
      caller,
      firestore,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (capRouteRes) return capRouteRes;
  }

  // ==========================================================================
  // A2. GET /api/upload-policy — Authoritative Active Upload Limit for Signed-In Users
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/upload-policy') {
    const policy = await loadAuthoritativeUploadPolicy(firestore, env);
    if (!policy.ok) {
      return jsonResponse(
        { ok: false, status: policy.status, message: policy.message },
        policy.httpStatus || 503,
        request,
        env
      );
    }
    return jsonResponse(
      {
        ok: true,
        status: 'POLICY_READY',
        maxFileSizeBytes: policy.maxFileSizeBytes,
        maxVideoFileSizeGb: policy.maxVideoFileSizeGb,
        minDurationSeconds: policy.minDurationSeconds,
        providerCeilingBytes: MAX_PROVIDER_FILE_SIZE_BYTES,
        source: policy.source,
        updatedAtIso: policy.updatedAtIso,
      },
      200,
      request,
      env
    );
  }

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

    // 1B. Load authoritative Video Upload Configuration from Firestore (fail-closed; never trusts browser limit)
    const uploadPolicy = await loadAuthoritativeUploadPolicy(firestore, env);
    if (!uploadPolicy.ok) {
      return jsonResponse(
        { ok: false, status: uploadPolicy.status, message: uploadPolicy.message },
        uploadPolicy.httpStatus || 503,
        request,
        env
      );
    }
    const maxFileSizeBytes = uploadPolicy.maxFileSizeBytes;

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
    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < MIN_VIDEO_FILE_SIZE_BYTES) {
      return jsonResponse(
        {
          ok: false,
          status: 'INVALID_FILE_SIZE',
          message: 'Video file appears to be empty (0 bytes). Please record again.',
        },
        400,
        request,
        env
      );
    }
    if (fileSizeBytes > maxFileSizeBytes) {
      return jsonResponse(
        {
          ok: false,
          status: 'FILE_TOO_LARGE',
          maxFileSizeBytes,
          message: `Video file exceeds the maximum supported upload capacity of ${formatCapacityGb(maxFileSizeBytes)}.`,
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

    // 4. Eligibility, approved immutability, multi-session cumulative capacity & reservation validation
    const reservationId = String(body.reservationId || '').trim();
    const existingSubmission = await firestore.getDoc('dataset_video_submissions', assignmentId);
    const hasSharedCapConfig =
      Number(project?.recordingRequirements?.maxDurationSec || 0) > 0 ||
      Number(task?.requiredDurationSeconds || 0) > 0 ||
      Number(task?.requiredDurationMinutes || 0) > 0;
    const isMultiSessionCandidateFlow = Boolean(reservationId);

    if (
      String(existingSubmission?.qcStatus || '').toUpperCase() === 'APPROVED' &&
      !isMultiSessionCandidateFlow
    ) {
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

    if (existingSubmission && !isAuthorizedRevision && !isMultiSessionCandidateFlow) {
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
    const allowedPresignStatuses = isMultiSessionCandidateFlow
      ? [...PRESIGN_ELIGIBLE_STATUSES, 'Submitted']
      : PRESIGN_ELIGIBLE_STATUSES;
    if (!allowedPresignStatuses.includes(assignment.status)) {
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

    // 4B. Authoritative minimum individual clip duration (>= 60s) & shared Project/Task capacity validation
    const capCheck = await validateUploadAgainstSharedCapacity({
      firestore,
      project,
      task,
      assignment,
      existingPrimarySubmission: existingSubmission,
      caller,
      durationSec,
      reservationId,
      now,
    });
    if (!capCheck.ok) {
      return jsonResponse(
        {
          ok: false,
          status: capCheck.status,
          ...(capCheck.requiredDurationSec ? { requiredDurationSec: capCheck.requiredDurationSec } : {}),
          ...(capCheck.reportedDurationSec ? { reportedDurationSec: capCheck.reportedDurationSec } : {}),
          ...(capCheck.remainingCapacitySec !== undefined ? { remainingCapacitySec: capCheck.remainingCapacitySec } : {}),
          ...(capCheck.capacitySnapshot ? { capacity: capCheck.capacitySnapshot } : {}),
          message: capCheck.message,
        },
        capCheck.httpStatus || 400,
        request,
        env
      );
    }

    // 5. Generate server-controlled globally unique object key & multi-session submission ID
    const revisionNumber =
      existingSubmission && capCheck.isRevision ? Number(existingSubmission.revisionNumber || 1) + 1 : 1;
    const sessionNumber = Number(capCheck.sessionNumber || 1);
    const uploadSessionId = generateSafeId('upl');
    const sessionNonce = uploadSessionId.slice(-8);
    const targetSubmissionId = capCheck.isAdditionalSession
      ? `${assignmentId}_s${sessionNumber}_${sessionNonce}`
      : assignmentId;
    const submissionFileId = capCheck.isAdditionalSession
      ? targetSubmissionId
      : revisionNumber > 1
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

    // 7. Persist server-side upload session record so /api/b2-complete can verify ownership, key & reservation
    await firestore.setDoc('dataset_upload_sessions', uploadSessionId, {
      uploadSessionId,
      assignmentId,
      submissionId: targetSubmissionId,
      reservationId,
      sessionNumber,
      isAdditionalSession: Boolean(capCheck.isAdditionalSession),
      hasSharedCapConfig,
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
        submissionId: targetSubmissionId,
        reservationId,
        sessionNumber,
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

    const isAdditionalSession = Boolean(session.isAdditionalSession);
    const targetSubmissionId = String(session.submissionId || assignmentId);
    const isRevision = Boolean(
      !isAdditionalSession &&
        existingSubmission &&
        assignment.status === 'Revision Requested' &&
        String(existingSubmission.qcStatus || '').toUpperCase() === 'REVISION_REQUESTED'
    );
    if (existingSubmission && !isRevision && !isAdditionalSession) {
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

    const uploadPolicy = await loadAuthoritativeUploadPolicy(firestore, env);
    if (!uploadPolicy.ok) {
      return jsonResponse(
        { ok: false, status: uploadPolicy.status, message: uploadPolicy.message },
        uploadPolicy.httpStatus || 503,
        request,
        env
      );
    }
    const maxFileSizeBytes = uploadPolicy.maxFileSizeBytes;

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
          status: err?.code || 'B2_VERIFICATION_ERROR',
          ...(err?.b2ErrorCode ? { b2ErrorCode: err.b2ErrorCode } : {}),
          message: err?.message || 'Unable to verify uploaded video in Backblaze B2.',
        },
        err?.httpStatus || 502,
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
    const expectedBaseContentTypeSingle = String(session.expectedContentType || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (expectedBaseContentTypeSingle && verifiedContentType !== expectedBaseContentTypeSingle) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_CONTENT_TYPE_MISMATCH',
          expectedContentType: expectedBaseContentTypeSingle,
          verifiedContentType,
          message: `Uploaded B2 content type "${verifiedContentType}" does not match authorized session type "${expectedBaseContentTypeSingle}".`,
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
    const isSharedCapComplete = Boolean(
      session.reservationId || Number(projectDoc?.recordingRequirements?.maxDurationSec || 0) > 0
    );

    const minClipSecSingle = isSharedCapComplete
      ? Math.max(
          MIN_RECORDING_DURATION_SECONDS,
          Math.round(
            Number(
              taskDoc?.recordingRequirements?.minDurationSec ||
                projectDoc?.recordingRequirements?.minDurationSec ||
                assignment?.recordingRequirements?.minDurationSec ||
                MIN_RECORDING_DURATION_SECONDS
            )
          )
        )
      : resolveAuthoritativeRequiredDurationSec(assignment, taskDoc);
    if (minClipSecSingle > 0) {
      const minToleranceSingle = Math.min(DURATION_ROUNDING_TOLERANCE_SEC, Math.floor(minClipSecSingle * 0.1));
      if (reportedDurationSec + minToleranceSingle < minClipSecSingle) {
        return jsonResponse(
          {
            ok: false,
            status: 'DURATION_TOO_SHORT',
            requiredDurationSec: minClipSecSingle,
            reportedDurationSec,
            message: `Completed video duration (${reportedDurationSec}s) is shorter than required duration (${minClipSecSingle}s).`,
          },
          400,
          request,
          env
        );
      }
    }

    const capLockSingle = isSharedCapComplete
      ? await acquireProjectCapacityLock(firestore, {
          projectId: assignment.projectId,
          actorUid: caller.uid,
          nowMs: now.getTime(),
          nowIso,
        })
      : { acquired: true, lockId: '' };
    if (!capLockSingle.acquired) {
      return jsonResponse(
        {
          ok: false,
          status: 'CONCURRENT_CAPACITY_UPDATE',
          message: 'Another submission is completing for this project. Retry completion in a moment.',
        },
        409,
        request,
        env
      );
    }

    try {
      const capFinalize = isSharedCapComplete
        ? await finalizeUploadSharedCapacityConsumption({
            firestore,
            project: projectDoc,
            task: taskDoc,
            assignment,
            session,
            reportedDurationSec,
            submissionId: targetSubmissionId,
            caller,
            now,
          })
        : { ok: true, postSnapshot: null, extraCommitOps: [], afterCommitSync: async () => {} };
      if (!capFinalize.ok) {
        return jsonResponse(
          {
            ok: false,
            status: capFinalize.status,
            ...(capFinalize.remainingCapacitySec !== undefined
              ? { remainingCapacitySec: capFinalize.remainingCapacitySec }
              : {}),
            message: capFinalize.message,
          },
          capFinalize.httpStatus || 409,
          request,
          env
        );
      }

      const previousObjectKeys =
        !isAdditionalSession && Array.isArray(existingSubmission?.previousObjectKeys)
          ? [...existingSubmission.previousObjectKeys]
          : [];
      const previousSubmissions =
        !isAdditionalSession && Array.isArray(existingSubmission?.previousSubmissions)
          ? [...existingSubmission.previousSubmissions]
          : [];

      if (
        !isAdditionalSession &&
        existingSubmission?.storageObjectKey &&
        existingSubmission.storageObjectKey !== session.objectKey
      ) {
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
      const qualityReport = sanitizeQualityReportSummary(body.qualityReport);

      const fileExt = session.objectKey.split('.').pop() || 'webm';
      const submissionDoc = {
        assignmentId,
        submissionId: targetSubmissionId,
        sessionNumber: Number(session.sessionNumber || 1),
        ...(session.reservationId ? { reservationId: String(session.reservationId) } : {}),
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
        ...(qualityReport ? { qualityReport } : {}),
        qcStatus: 'PENDING_QC',
        approvalStatus: 'Pending',
        qcNotes: !isAdditionalSession ? existingSubmission?.qcNotes || '' : '',
        qcReason: '',
        reviewedBy: '',
        reviewedByEmail: '',
        reviewedAt: '',
        submittedAt: nowIso,
        createdAt: !isAdditionalSession ? existingSubmission?.createdAt || nowIso : nowIso,
        updatedAt: nowIso,
      };

      const autoAssign = await prepareAutoQcAssignmentWrites(firestore, {
        submissionDoc,
        assignmentId: targetSubmissionId,
        nowIso,
      });
      Object.assign(submissionDoc, autoAssign.submissionFields);

      const postSnap = capFinalize.postSnapshot;
      const canContinueRecording = Boolean(session.reservationId && postSnap?.canRecord);
      const nextAssignmentStatus = canContinueRecording ? 'In Progress' : 'Submitted';
      const candStats = postSnap?.candidate || {};

      const historyId = generateSafeId('qch');
      try {
        await firestore.commitWrites([
          {
            type: isRevision ? 'set' : 'create',
            collection: 'dataset_video_submissions',
            docId: targetSubmissionId,
            data: submissionDoc,
            ...(isRevision && existingSubmission?._updateTime
              ? { updateTime: existingSubmission._updateTime }
              : {}),
          },
          {
            type: 'patch',
            collection: 'dataset_task_assignments',
            docId: assignmentId,
            data: {
              status: nextAssignmentStatus,
              qcStatus: 'PENDING_QC',
              approvalStatus: 'Pending',
              candidateNotes: cleanNotes,
              latestSubmissionId: targetSubmissionId,
              cumulativeSubmittedDurationSec: Number(
                candStats.taskSubmittedDurationSec || reportedDurationSec
              ),
              sessionsCount: Number(candStats.sessionsCount || session.sessionNumber || 1),
              projectCapacityStatus: postSnap?.project?.capacityStatus || 'ACTIVE',
              taskCapacityStatus: postSnap?.task?.capacityStatus || 'ACTIVE',
              submittedAt: nowIso,
              updatedAt: nowIso,
            },
            ...(assignment?._updateTime ? { updateTime: assignment._updateTime } : {}),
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
            ...(session?._updateTime ? { updateTime: session._updateTime } : {}),
          },
          {
            type: 'create',
            collection: 'dataset_qc_history',
            docId: historyId,
            data: {
              submissionId: targetSubmissionId,
              assignmentId,
              projectId: assignment.projectId,
              taskId: assignment.taskId,
              candidateUid: caller.uid,
              action: isRevision ? 'REVISION_RESUBMITTED' : 'SUBMITTED',
              previousQcStatus: !isAdditionalSession ? existingSubmission?.qcStatus || 'NOT_SUBMITTED' : 'NOT_SUBMITTED',
              newQcStatus: 'PENDING_QC',
              reason: '',
              qcNotes: cleanNotes || (isRevision ? 'Candidate submitted revised recording.' : 'Candidate submitted recording session.'),
              actorUid: caller.uid,
              actorEmail: caller.email,
              actorRole: 'candidate',
              revisionNumber: submissionDoc.revisionNumber,
              createdAt: nowIso,
            },
          },
          ...(capFinalize.extraCommitOps || []),
          ...(autoAssign.extraOps || []),
        ]);
      } catch (err) {
        if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
          return jsonResponse(
            {
              ok: false,
              status: 'CONCURRENT_COMPLETION_CONFLICT',
              message:
                'A concurrent submission or upload session update was detected. Refresh to verify your latest submission status.',
            },
            409,
            request,
            env
          );
        }
        throw err;
      }

      await capFinalize.afterCommitSync();

      return jsonResponse(
        {
          ok: true,
          submitted: true,
          verified: true,
          status: 'SUBMITTED',
          submissionId: targetSubmissionId,
          qcStatus: 'PENDING_QC',
          canContinueRecording,
          capacity: postSnap,
          metadata: submissionDoc,
          message: canContinueRecording
            ? 'Recording session verified and submitted for QC. Shared capacity remains available for additional sessions.'
            : 'Video verified in Backblaze B2 private storage and submitted for QC review.',
        },
        200,
        request,
        env
      );
    } finally {
      await releaseProjectCapacityLock(firestore, capLockSingle.lockId);
    }
  }

  // ==========================================================================
  // C2. POST /api/b2-multipart/init — Initiate Private B2 S3 Multipart Upload (Central Configurable Limit)
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-multipart/init') {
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
        {
          ok: false,
          status: 'FORBIDDEN_ROLE',
          message: 'Only authenticated candidates may initiate task video multipart uploads.',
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

    const uploadPolicy = await loadAuthoritativeUploadPolicy(firestore, env);
    if (!uploadPolicy.ok) {
      return jsonResponse(
        { ok: false, status: uploadPolicy.status, message: uploadPolicy.message },
        uploadPolicy.httpStatus || 503,
        request,
        env
      );
    }
    const maxFileSizeBytes = uploadPolicy.maxFileSizeBytes;

    const assignmentId = String(body.assignmentId || '').trim();
    const projectId = String(body.projectId || '').trim();
    const taskId = String(body.taskId || '').trim();
    const requestedOwnershipType = String(body.ownershipType || '').trim();
    const rawContentType = String(body.contentType || '').trim().toLowerCase();
    const baseContentType = rawContentType.split(';')[0].trim();
    const fileSizeBytes = Number(body.fileSizeBytes || 0);
    const durationSec = Number(body.durationSec || 0);
    const requestedPartSize = Number(body.preferredPartSizeBytes || 0);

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
    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < MIN_VIDEO_FILE_SIZE_BYTES) {
      return jsonResponse(
        { ok: false, status: 'INVALID_FILE_SIZE', message: 'Video file appears to be empty (0 bytes). Please record again.' },
        400,
        request,
        env
      );
    }
    if (fileSizeBytes > maxFileSizeBytes) {
      return jsonResponse(
        {
          ok: false,
          status: 'FILE_TOO_LARGE',
          maxFileSizeBytes,
          message: `Video file exceeds the maximum supported upload capacity of ${formatCapacityGb(maxFileSizeBytes)}.`,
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

    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment) {
      return jsonResponse({ ok: false, status: 'ASSIGNMENT_NOT_FOUND', message: 'Task assignment not found.' }, 404, request, env);
    }
    if (assignment.candidateUid !== caller.uid || assignmentId !== `${assignment.taskId}_${caller.uid}`) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_ASSIGNMENT', message: 'You do not own this task assignment.' }, 403, request, env);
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
      return jsonResponse({ ok: false, status: 'PROJECT_NOT_FOUND', message: 'Associated dataset project not found.' }, 404, request, env);
    }
    if (project.status === 'CLOSED' || project.status === 'PAUSED') {
      return jsonResponse(
        { ok: false, status: 'PROJECT_NOT_ACTIVE', message: `Parent project is currently "${project.status}" and does not accept new uploads.` },
        409,
        request,
        env
      );
    }

    const task = await firestore.getDoc('dataset_tasks', taskId);
    if (!task || task.projectId !== projectId) {
      return jsonResponse({ ok: false, status: 'INVALID_TASK', message: 'Associated recording task not found or mismatched.' }, 404, request, env);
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

    const reservationId = String(body.reservationId || '').trim();
    const existingSubmission = await firestore.getDoc('dataset_video_submissions', assignmentId);
    const isMultiSessionMp = Boolean(reservationId);
    if (String(existingSubmission?.qcStatus || '').toUpperCase() === 'APPROVED' && !isMultiSessionMp) {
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
    if (existingSubmission && !isAuthorizedRevision && !isMultiSessionMp) {
      return jsonResponse(
        { ok: false, status: 'DUPLICATE_SUBMISSION', message: 'A recording has already been submitted for this task assignment.' },
        409,
        request,
        env
      );
    }
    const allowedMpStatuses = isMultiSessionMp
      ? [...PRESIGN_ELIGIBLE_STATUSES, 'Submitted']
      : PRESIGN_ELIGIBLE_STATUSES;
    if (!allowedMpStatuses.includes(assignment.status)) {
      return jsonResponse(
        {
          ok: false,
          status:
            assignment.status === 'Submitted' || assignment.status === 'Completed'
              ? 'TASK_LOCKED'
              : 'ASSIGNMENT_NOT_ELIGIBLE',
          message: `Task assignment status "${assignment.status}" is not eligible for upload.`,
        },
        409,
        request,
        env
      );
    }

    const capCheckMp = await validateUploadAgainstSharedCapacity({
      firestore,
      project,
      task,
      assignment,
      existingPrimarySubmission: existingSubmission,
      caller,
      durationSec,
      reservationId,
      now,
    });
    if (!capCheckMp.ok) {
      return jsonResponse(
        {
          ok: false,
          status: capCheckMp.status,
          ...(capCheckMp.requiredDurationSec ? { requiredDurationSec: capCheckMp.requiredDurationSec } : {}),
          ...(capCheckMp.reportedDurationSec ? { reportedDurationSec: capCheckMp.reportedDurationSec } : {}),
          ...(capCheckMp.remainingCapacitySec !== undefined ? { remainingCapacitySec: capCheckMp.remainingCapacitySec } : {}),
          ...(capCheckMp.capacitySnapshot ? { capacity: capCheckMp.capacitySnapshot } : {}),
          message: capCheckMp.message,
        },
        capCheckMp.httpStatus || 400,
        request,
        env
      );
    }

    const revisionNumber =
      existingSubmission && capCheckMp.isRevision ? Number(existingSubmission.revisionNumber || 1) + 1 : 1;
    const sessionNumber = Number(capCheckMp.sessionNumber || 1);
    const uploadSessionId = generateSafeId('mpu');
    const sessionNonce = uploadSessionId.slice(-8);
    const targetSubmissionIdMp = capCheckMp.isAdditionalSession
      ? `${assignmentId}_s${sessionNumber}_${sessionNonce}`
      : assignmentId;
    const submissionFileId = capCheckMp.isAdditionalSession
      ? targetSubmissionIdMp
      : revisionNumber > 1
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

    const effectivePreferredPartSize =
      Number.isFinite(requestedPartSize) && requestedPartSize >= B2_MIN_MULTIPART_PART_SIZE_BYTES
        ? Math.min(requestedPartSize, 100 * 1024 * 1024)
        : preferredPartSizeBytes;
    const { partSizeBytes, totalParts } = calculateB2MultipartPlan(fileSizeBytes, {
      preferredPartSizeBytes: effectivePreferredPartSize,
    });

    let b2Init;
    try {
      b2Init = await initB2Multipart({
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey,
        contentType: baseContentType,
        fetchImpl: deps.fetchImpl || fetch,
        now,
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_MULTIPART_INIT_FAILED',
          message: err?.message || 'Unable to initiate multipart upload with Backblaze B2.',
        },
        502,
        request,
        env
      );
    }

    const sessionExpiresAtIso = new Date(
      now.getTime() + Math.max(900, multipartSessionTtl) * 1000
    ).toISOString();

    await firestore.setDoc('dataset_upload_sessions', uploadSessionId, {
      uploadSessionId,
      uploadMode: 'MULTIPART',
      b2UploadId: b2Init.uploadId,
      assignmentId,
      submissionId: targetSubmissionIdMp,
      reservationId,
      sessionNumber,
      isAdditionalSession: Boolean(capCheckMp.isAdditionalSession),
      projectId,
      taskId,
      ownershipType: authoritativeOwnership,
      candidateUid: caller.uid,
      candidateEmail: caller.email,
      bucket: b2Cfg.bucket,
      objectKey,
      expectedContentType: baseContentType,
      expectedFileSizeBytes: Math.round(fileSizeBytes),
      partSizeBytes,
      totalParts,
      durationSec: Math.round(durationSec),
      revisionNumber,
      status: 'PENDING',
      expiresAtIso: sessionExpiresAtIso,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    return jsonResponse(
      {
        ok: true,
        status: 'MULTIPART_READY',
        uploadMode: 'MULTIPART',
        provider: 'backblaze_b2',
        uploadSessionId,
        submissionId: targetSubmissionIdMp,
        reservationId,
        sessionNumber,
        revisionNumber,
        bucket: b2Cfg.bucket,
        objectKey,
        contentType: baseContentType,
        partSizeBytes,
        totalParts,
        maxFileSizeBytes,
        expiresAtIso: sessionExpiresAtIso,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // C3. POST /api/b2-multipart/sign-part — Short-Lived Presigned PUT URLs for Parts
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-multipart/sign-part') {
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
        { ok: false, status: 'FORBIDDEN_ROLE', message: 'Only authenticated candidates may sign upload parts.' },
        403,
        request,
        env
      );
    }

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 or Firebase secrets are not configured.' },
        503,
        request,
        env
      );
    }

    const uploadSessionId = String(body.uploadSessionId || '').trim();
    if (!uploadSessionId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_METADATA', message: 'uploadSessionId is required.' },
        400,
        request,
        env
      );
    }

    const rawPartNumbers = Array.isArray(body.partNumbers)
      ? body.partNumbers
      : body.partNumber !== undefined
        ? [body.partNumber]
        : [];
    const uniqueParts = Array.from(new Set(rawPartNumbers.map((n) => Number(n)))).sort((a, b) => a - b);
    if (uniqueParts.length === 0 || uniqueParts.length > MAX_SIGN_PART_BATCH_SIZE) {
      return jsonResponse(
        {
          ok: false,
          status: 'INVALID_PART_NUMBER',
          message: `Request between 1 and ${MAX_SIGN_PART_BATCH_SIZE} valid part numbers per call.`,
        },
        400,
        request,
        env
      );
    }

    const session = await firestore.getDoc('dataset_upload_sessions', uploadSessionId);
    if (!session) {
      return jsonResponse({ ok: false, status: 'UPLOAD_SESSION_NOT_FOUND', message: 'Upload session not found.' }, 404, request, env);
    }
    if (session.candidateUid !== caller.uid) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_UPLOAD_SESSION', message: 'Upload session ownership mismatch.' }, 403, request, env);
    }
    if (session.uploadMode !== 'MULTIPART' || !session.b2UploadId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_UPLOAD_SESSION_MODE', message: 'Session is not an active multipart upload.' },
        400,
        request,
        env
      );
    }
    if (session.status !== 'PENDING') {
      return jsonResponse(
        { ok: false, status: 'UPLOAD_SESSION_ALREADY_USED', message: `Upload session status "${session.status}" cannot sign new parts.` },
        409,
        request,
        env
      );
    }
    const expiresAtMs = Date.parse(String(session.expiresAtIso || ''));
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
      return jsonResponse(
        { ok: false, status: 'UPLOAD_SESSION_EXPIRED', message: 'Multipart upload session has expired. Start a fresh upload.' },
        410,
        request,
        env
      );
    }

    const totalParts = Number(session.totalParts || 0);
    for (const pNum of uniqueParts) {
      if (!Number.isInteger(pNum) || pNum < 1 || pNum > totalParts) {
        return jsonResponse(
          { ok: false, status: 'INVALID_PART_NUMBER', message: `Part number ${pNum} is outside valid range 1..${totalParts}.` },
          400,
          request,
          env
        );
      }
    }

    const signedParts = [];
    for (const pNum of uniqueParts) {
      const signed = await signB2PartUrl({
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: session.bucket || b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey: session.objectKey,
        uploadId: session.b2UploadId,
        partNumber: pNum,
        expiresInSeconds: putTtl,
        now,
      });
      signedParts.push({
        partNumber: signed.partNumber,
        uploadUrl: signed.url,
        expiresInSeconds: signed.expiresInSeconds,
        expiresAtIso: signed.expiresAtIso,
      });
    }

    return jsonResponse(
      {
        ok: true,
        status: 'PARTS_SIGNED',
        uploadSessionId,
        parts: signedParts,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // C4. POST /api/b2-multipart/complete — Assemble B2 Multipart, HEAD Verify & Commit Firestore
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-multipart/complete') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, MAX_MULTIPART_COMPLETE_JSON_BYTES);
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
        { ok: false, status: 'FORBIDDEN_ROLE', message: 'Only authenticated candidates may complete multipart uploads.' },
        403,
        request,
        env
      );
    }

    if (!b2Cfg.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 or Firebase secrets are not configured.' },
        503,
        request,
        env
      );
    }

    const uploadSessionId = String(body.uploadSessionId || '').trim();
    const assignmentId = String(body.assignmentId || '').trim();
    const clientObjectKey = String(body.objectKey || '').trim();
    const rawParts = Array.isArray(body.parts) ? body.parts : [];

    if (!uploadSessionId || !assignmentId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_METADATA', message: 'uploadSessionId and assignmentId are required.' },
        400,
        request,
        env
      );
    }

    const session = await firestore.getDoc('dataset_upload_sessions', uploadSessionId);
    if (!session) {
      return jsonResponse({ ok: false, status: 'UPLOAD_SESSION_NOT_FOUND', message: 'Upload session not found.' }, 404, request, env);
    }
    if (session.candidateUid !== caller.uid || session.assignmentId !== assignmentId) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_UPLOAD_SESSION', message: 'Upload session ownership mismatch.' }, 403, request, env);
    }
    if (session.uploadMode !== 'MULTIPART' || !session.b2UploadId) {
      return jsonResponse({ ok: false, status: 'INVALID_UPLOAD_SESSION_MODE', message: 'Upload session is not multipart.' }, 400, request, env);
    }
    if (session.status === 'COMPLETED') {
      return jsonResponse({ ok: false, status: 'DUPLICATE_COMPLETION', message: 'This multipart upload session has already been completed.' }, 409, request, env);
    }
    if (session.status === 'ABORTED') {
      return jsonResponse({ ok: false, status: 'UPLOAD_SESSION_ABORTED', message: 'This multipart upload session was aborted. Start a new upload.' }, 409, request, env);
    }
    if (session.status !== 'PENDING') {
      return jsonResponse({ ok: false, status: 'UPLOAD_SESSION_ALREADY_USED', message: `Upload session status "${session.status}" cannot be completed.` }, 409, request, env);
    }
    const expiresAtMs = Date.parse(String(session.expiresAtIso || ''));
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
      return jsonResponse(
        { ok: false, status: 'UPLOAD_SESSION_EXPIRED', message: 'Multipart upload session has expired. Start a fresh upload.' },
        410,
        request,
        env
      );
    }
    if (
      !String(session.objectKey || '').startsWith('datasets/') ||
      !String(session.objectKey || '').includes(`/${caller.uid}/`)
    ) {
      return jsonResponse({ ok: false, status: 'INVALID_OBJECT_KEY', message: 'Upload session object key failed candidate scope validation.' }, 400, request, env);
    }
    if (clientObjectKey && clientObjectKey !== session.objectKey) {
      return jsonResponse({ ok: false, status: 'INVALID_OBJECT_KEY', message: 'Object key does not match the authorized upload session.' }, 400, request, env);
    }

    // Validate every part number 1..totalParts and non-empty ETag
    const totalParts = Number(session.totalParts || 0);
    if (totalParts < 1 || rawParts.length !== totalParts) {
      return jsonResponse(
        {
          ok: false,
          status: 'INCOMPLETE_MULTIPART_PARTS',
          expectedParts: totalParts,
          receivedParts: rawParts.length,
          message: `Expected ${totalParts} uploaded part(s) with ETags, received ${rawParts.length}.`,
        },
        400,
        request,
        env
      );
    }

    const normalizedParts = rawParts
      .map((p) => ({
        partNumber: Number(p?.partNumber),
        etag: String(p?.etag || '').replace(/^"+|"+$/g, '').trim(),
      }))
      .sort((a, b) => a.partNumber - b.partNumber);

    for (let i = 0; i < totalParts; i += 1) {
      const part = normalizedParts[i];
      if (!Number.isInteger(part.partNumber) || part.partNumber !== i + 1 || !part.etag) {
        return jsonResponse(
          {
            ok: false,
            status: 'INVALID_MULTIPART_PARTS',
            message: `Missing or invalid part #${i + 1} / ETag in multipart completion payload.`,
          },
          400,
          request,
          env
        );
      }
    }

    // Re-verify assignment, project, task, approved immutability & duplicate status
    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment || assignment.candidateUid !== caller.uid) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_ASSIGNMENT', message: 'Task assignment not found or unauthorized.' }, 403, request, env);
    }

    const existingSubmission = await firestore.getDoc('dataset_video_submissions', assignmentId);
    if (String(existingSubmission?.qcStatus || '').toUpperCase() === 'APPROVED') {
      return jsonResponse(
        { ok: false, status: 'APPROVED_SUBMISSION_IMMUTABLE', message: 'An approved video submission already exists and cannot be overwritten.' },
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

    const isAdditionalSessionMp = Boolean(session.isAdditionalSession);
    const targetSubmissionIdMpComp = String(session.submissionId || assignmentId);
    const isRevision = Boolean(
      !isAdditionalSessionMp &&
        existingSubmission &&
        assignment.status === 'Revision Requested' &&
        String(existingSubmission.qcStatus || '').toUpperCase() === 'REVISION_REQUESTED'
    );
    if (existingSubmission && !isRevision && !isAdditionalSessionMp) {
      return jsonResponse({ ok: false, status: 'DUPLICATE_SUBMISSION', message: 'Submission already exists for this task assignment.' }, 409, request, env);
    }

    const projectDoc = await firestore.getDoc('dataset_projects', assignment.projectId).catch(() => null);
    if (projectDoc && (projectDoc.status === 'CLOSED' || projectDoc.status === 'PAUSED')) {
      return jsonResponse(
        { ok: false, status: 'PROJECT_NOT_ACTIVE', message: `Parent project is currently "${projectDoc.status}" and cannot accept submissions.` },
        409,
        request,
        env
      );
    }

    const taskDoc = await firestore.getDoc('dataset_tasks', assignment.taskId).catch(() => null);
    if (taskDoc && (taskDoc.status === 'CLOSED' || taskDoc.status === 'PAUSED')) {
      return jsonResponse(
        { ok: false, status: 'TASK_CLOSED', message: `Recording task is currently "${taskDoc.status}" and cannot accept submissions.` },
        409,
        request,
        env
      );
    }

    const reportedDurationSec = Math.max(1, Math.round(Number(body.durationSec || session.durationSec || 1)));
    const isSharedCapCompleteMp = Boolean(
      session.reservationId || Number(projectDoc?.recordingRequirements?.maxDurationSec || 0) > 0
    );
    const minClipSecMp = isSharedCapCompleteMp
      ? Math.max(
          MIN_RECORDING_DURATION_SECONDS,
          Math.round(
            Number(
              taskDoc?.recordingRequirements?.minDurationSec ||
                projectDoc?.recordingRequirements?.minDurationSec ||
                assignment?.recordingRequirements?.minDurationSec ||
                MIN_RECORDING_DURATION_SECONDS
            )
          )
        )
      : resolveAuthoritativeRequiredDurationSec(assignment, taskDoc);
    if (minClipSecMp > 0) {
      const minTolMp = Math.min(DURATION_ROUNDING_TOLERANCE_SEC, Math.floor(minClipSecMp * 0.1));
      if (reportedDurationSec + minTolMp < minClipSecMp) {
        return jsonResponse(
          {
            ok: false,
            status: 'DURATION_TOO_SHORT',
            requiredDurationSec: minClipSecMp,
            reportedDurationSec,
            message: `Completed video duration (${reportedDurationSec}s) is shorter than required duration (${minClipSecMp}s).`,
          },
          400,
          request,
          env
        );
      }
    }

    // Step 1: Instruct Backblaze B2 S3 to assemble the multipart object
    let b2CompleteRes;
    try {
      b2CompleteRes = await finishB2Multipart({
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: session.bucket || b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey: session.objectKey,
        uploadId: session.b2UploadId,
        parts: normalizedParts,
        fetchImpl: deps.fetchImpl || fetch,
        now,
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_MULTIPART_COMPLETE_FAILED',
          message: err?.message || 'Backblaze B2 failed to assemble uploaded video parts. You may retry completion.',
        },
        502,
        request,
        env
      );
    }

    const uploadPolicy = await loadAuthoritativeUploadPolicy(firestore, env);
    if (!uploadPolicy.ok) {
      return jsonResponse(
        { ok: false, status: uploadPolicy.status, message: uploadPolicy.message },
        uploadPolicy.httpStatus || 503,
        request,
        env
      );
    }
    const maxFileSizeBytes = uploadPolicy.maxFileSizeBytes;

    // Step 2: Authoritative B2 S3 HEAD verification of the assembled object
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
          status: err?.code || 'B2_VERIFICATION_ERROR',
          ...(err?.b2ErrorCode ? { b2ErrorCode: err.b2ErrorCode } : {}),
          message: err?.message || 'Unable to verify assembled video in Backblaze B2.',
        },
        err?.httpStatus || 502,
        request,
        env
      );
    }

    if (!headResult?.exists) {
      return jsonResponse(
        { ok: false, status: 'B2_OBJECT_NOT_FOUND', message: 'Assembled video object was not found in Backblaze B2.' },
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
          status: verifiedSize > maxFileSizeBytes ? 'FILE_TOO_LARGE' : 'B2_INVALID_FILE_SIZE',
          maxFileSizeBytes,
          message: `Assembled B2 object size (${verifiedSize} bytes) exceeds allowed capacity (${formatCapacityGb(maxFileSizeBytes)}).`,
        },
        400,
        request,
        env
      );
    }

    const expectedSize = Number(session.expectedFileSizeBytes || 0);
    if (expectedSize > 0 && verifiedSize !== expectedSize) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_SIZE_MISMATCH',
          expectedFileSizeBytes: expectedSize,
          verifiedSizeBytes: verifiedSize,
          message: `Assembled B2 object size (${verifiedSize} bytes) does not match authorized upload session (${expectedSize} bytes).`,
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
          message: `Assembled B2 object content type "${verifiedContentType || 'unknown'}" is not an allowed video format.`,
        },
        400,
        request,
        env
      );
    }
    const expectedBaseContentType = String(session.expectedContentType || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (expectedBaseContentType && verifiedContentType !== expectedBaseContentType) {
      return jsonResponse(
        {
          ok: false,
          status: 'B2_CONTENT_TYPE_MISMATCH',
          expectedContentType: expectedBaseContentType,
          verifiedContentType,
          message: `Assembled B2 content type "${verifiedContentType}" does not match authorized session type "${expectedBaseContentType}".`,
        },
        400,
        request,
        env
      );
    }

    const nowIso = now.toISOString();
    const cleanNotes = String(body.candidateNotes || '').trim().slice(0, 500);

    const capLockMp = isSharedCapCompleteMp
      ? await acquireProjectCapacityLock(firestore, {
          projectId: assignment.projectId,
          actorUid: caller.uid,
          nowMs: now.getTime(),
          nowIso,
        })
      : { acquired: true, lockId: '' };
    if (!capLockMp.acquired) {
      return jsonResponse(
        {
          ok: false,
          status: 'CONCURRENT_CAPACITY_UPDATE',
          message: 'Another submission is completing for this project. Retry completion in a moment.',
        },
        409,
        request,
        env
      );
    }

    try {
      const capFinalizeMp = isSharedCapCompleteMp
        ? await finalizeUploadSharedCapacityConsumption({
            firestore,
            project: projectDoc,
            task: taskDoc,
            assignment,
            session,
            reportedDurationSec,
            submissionId: targetSubmissionIdMpComp,
            caller,
            now,
          })
        : { ok: true, postSnapshot: null, extraCommitOps: [], afterCommitSync: async () => {} };
      if (!capFinalizeMp.ok) {
        return jsonResponse(
          {
            ok: false,
            status: capFinalizeMp.status,
            ...(capFinalizeMp.remainingCapacitySec !== undefined
              ? { remainingCapacitySec: capFinalizeMp.remainingCapacitySec }
              : {}),
            message: capFinalizeMp.message,
          },
          capFinalizeMp.httpStatus || 409,
          request,
          env
        );
      }

      const previousObjectKeys =
        !isAdditionalSessionMp && Array.isArray(existingSubmission?.previousObjectKeys)
          ? [...existingSubmission.previousObjectKeys]
          : [];
      const previousSubmissions =
        !isAdditionalSessionMp && Array.isArray(existingSubmission?.previousSubmissions)
          ? [...existingSubmission.previousSubmissions]
          : [];

      if (
        !isAdditionalSessionMp &&
        existingSubmission?.storageObjectKey &&
        existingSubmission.storageObjectKey !== session.objectKey
      ) {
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
      const qualityReport = sanitizeQualityReportSummary(body.qualityReport);
      const fileExt = session.objectKey.split('.').pop() || 'mp4';
      const finalEtag = String(headResult.etag || b2CompleteRes?.etag || '');

      const submissionDoc = {
        assignmentId,
        submissionId: targetSubmissionIdMpComp,
        sessionNumber: Number(session.sessionNumber || 1),
        ...(session.reservationId ? { reservationId: String(session.reservationId) } : {}),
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
        storageEtag: finalEtag,
        storageStatus: 'UPLOADED',
        uploadMode: 'MULTIPART',
        multipartPartsCount: totalParts,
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
        ...(qualityReport ? { qualityReport } : {}),
        qcStatus: 'PENDING_QC',
        approvalStatus: 'Pending',
        qcNotes: !isAdditionalSessionMp ? existingSubmission?.qcNotes || '' : '',
        qcReason: '',
        reviewedBy: '',
        reviewedByEmail: '',
        reviewedAt: '',
        submittedAt: nowIso,
        createdAt: !isAdditionalSessionMp ? existingSubmission?.createdAt || nowIso : nowIso,
        updatedAt: nowIso,
      };

      const autoAssign = await prepareAutoQcAssignmentWrites(firestore, {
        submissionDoc,
        assignmentId: targetSubmissionIdMpComp,
        nowIso,
      });
      Object.assign(submissionDoc, autoAssign.submissionFields);

      const postSnapMp = capFinalizeMp.postSnapshot;
      const canContinueMp = Boolean(session.reservationId && postSnapMp?.canRecord);
      const nextStatusMp = canContinueMp ? 'In Progress' : 'Submitted';
      const candStatsMp = postSnapMp?.candidate || {};

      const historyId = generateSafeId('qch');
      try {
        await firestore.commitWrites([
          {
            type: isRevision ? 'set' : 'create',
            collection: 'dataset_video_submissions',
            docId: targetSubmissionIdMpComp,
            data: submissionDoc,
            ...(isRevision && existingSubmission?._updateTime
              ? { updateTime: existingSubmission._updateTime }
              : {}),
          },
          {
            type: 'patch',
            collection: 'dataset_task_assignments',
            docId: assignmentId,
            data: {
              status: nextStatusMp,
              qcStatus: 'PENDING_QC',
              approvalStatus: 'Pending',
              candidateNotes: cleanNotes,
              latestSubmissionId: targetSubmissionIdMpComp,
              cumulativeSubmittedDurationSec: Number(
                candStatsMp.taskSubmittedDurationSec || reportedDurationSec
              ),
              sessionsCount: Number(candStatsMp.sessionsCount || session.sessionNumber || 1),
              projectCapacityStatus: postSnapMp?.project?.capacityStatus || 'ACTIVE',
              taskCapacityStatus: postSnapMp?.task?.capacityStatus || 'ACTIVE',
              submittedAt: nowIso,
              updatedAt: nowIso,
            },
            ...(assignment?._updateTime ? { updateTime: assignment._updateTime } : {}),
          },
          {
            type: 'patch',
            collection: 'dataset_upload_sessions',
            docId: uploadSessionId,
            data: {
              status: 'COMPLETED',
              verifiedSizeBytes: verifiedSize,
              verifiedContentType,
              etag: finalEtag,
              completedPartsCount: totalParts,
              completedAt: nowIso,
              updatedAt: nowIso,
            },
            ...(session?._updateTime ? { updateTime: session._updateTime } : {}),
          },
          {
            type: 'create',
            collection: 'dataset_qc_history',
            docId: historyId,
            data: {
              submissionId: targetSubmissionIdMpComp,
              assignmentId,
              projectId: assignment.projectId,
              taskId: assignment.taskId,
              candidateUid: caller.uid,
              action: isRevision ? 'REVISION_RESUBMITTED' : 'SUBMITTED',
              previousQcStatus: !isAdditionalSessionMp ? existingSubmission?.qcStatus || 'NOT_SUBMITTED' : 'NOT_SUBMITTED',
              newQcStatus: 'PENDING_QC',
              reason: '',
              qcNotes: cleanNotes || (isRevision ? 'Candidate submitted revised multipart recording.' : 'Candidate submitted multipart recording.'),
              actorUid: caller.uid,
              actorEmail: caller.email,
              actorRole: 'candidate',
              revisionNumber: submissionDoc.revisionNumber,
              createdAt: nowIso,
            },
          },
          ...(capFinalizeMp.extraCommitOps || []),
          ...(autoAssign.extraOps || []),
        ]);
      } catch (err) {
        if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
          return jsonResponse(
            {
              ok: false,
              status: 'CONCURRENT_COMPLETION_CONFLICT',
              message:
                'A concurrent multipart completion or submission update was detected. Refresh to verify your latest submission status.',
            },
            409,
            request,
            env
          );
        }
        throw err;
      }

      await capFinalizeMp.afterCommitSync();

      return jsonResponse(
        {
          ok: true,
          submitted: true,
          verified: true,
          uploadMode: 'MULTIPART',
          status: 'SUBMITTED',
          submissionId: targetSubmissionIdMpComp,
          qcStatus: 'PENDING_QC',
          canContinueRecording: canContinueMp,
          capacity: postSnapMp,
          metadata: submissionDoc,
          message: canContinueMp
            ? 'Multipart recording verified and submitted for QC. Shared capacity remains available for additional sessions.'
            : 'Multipart video assembled, verified in Backblaze B2 private storage, and submitted for QC review.',
        },
        200,
        request,
        env
      );
    } finally {
      await releaseProjectCapacityLock(firestore, capLockMp.lockId);
    }
  }

  // ==========================================================================
  // C5. POST /api/b2-multipart/abort — Abort Incomplete B2 Multipart Upload Safely
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/b2-multipart/abort') {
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
        { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 or Firebase secrets are not configured.' },
        503,
        request,
        env
      );
    }

    const uploadSessionId = String(body.uploadSessionId || '').trim();
    if (!uploadSessionId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_METADATA', message: 'uploadSessionId is required.' },
        400,
        request,
        env
      );
    }

    const session = await firestore.getDoc('dataset_upload_sessions', uploadSessionId);
    if (!session) {
      return jsonResponse({ ok: false, status: 'UPLOAD_SESSION_NOT_FOUND', message: 'Upload session not found.' }, 404, request, env);
    }

    const isSessionOwner = session.candidateUid === caller.uid;
    const isSuperAdmin = caller.role === 'super_admin';
    if (!isSessionOwner && !isSuperAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_UPLOAD_SESSION', message: 'You are not authorized to abort this upload session.' },
        403,
        request,
        env
      );
    }
    if (session.uploadMode !== 'MULTIPART' || !session.b2UploadId) {
      return jsonResponse({ ok: false, status: 'INVALID_UPLOAD_SESSION_MODE', message: 'Upload session is not a multipart upload.' }, 400, request, env);
    }
    if (session.status === 'COMPLETED') {
      return jsonResponse(
        { ok: false, status: 'CANNOT_ABORT_COMPLETED_UPLOAD', message: 'Cannot abort a multipart upload that has already completed.' },
        409,
        request,
        env
      );
    }
    if (session.status === 'ABORTED') {
      return jsonResponse(
        { ok: true, status: 'ABORTED', alreadyAborted: true, uploadSessionId },
        200,
        request,
        env
      );
    }

    try {
      await cancelB2Multipart({
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: session.bucket || b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey: session.objectKey,
        uploadId: session.b2UploadId,
        fetchImpl: deps.fetchImpl || fetch,
        now,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, status: 'B2_MULTIPART_ABORT_FAILED', message: err?.message || 'Unable to abort Backblaze B2 multipart upload.' },
        502,
        request,
        env
      );
    }

    const nowIso = now.toISOString();
    await firestore.commitWrites([
      {
        type: 'patch',
        collection: 'dataset_upload_sessions',
        docId: uploadSessionId,
        data: {
          status: 'ABORTED',
          abortedByUid: caller.uid,
          abortedAt: nowIso,
          updatedAt: nowIso,
        },
      },
    ]);

    return jsonResponse(
      {
        ok: true,
        status: 'ABORTED',
        uploadSessionId,
        message: 'Incomplete Backblaze B2 multipart upload aborted cleanly.',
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
    const qcAuth = isOwner ? { authorized: true, role: 'candidate', isAdmin: false } : await resolveQcReviewerAuthorization(caller, firestore);

    // Strict QC Staff isolation: non-admin QC Staff may ONLY stream playback for submissions explicitly assigned to them
    const qcStaffRestricted =
      !isOwner &&
      qcAuth.authorized &&
      !qcAuth.isAdmin &&
      submission.assignedQcUid !== caller.uid;

    if (!qcAuth.authorized || qcStaffRestricted) {
      return jsonResponse(
        {
          ok: false,
          status: qcStaffRestricted ? 'FORBIDDEN_UNASSIGNED_SUBMISSION' : 'FORBIDDEN_PLAYBACK',
          message: qcStaffRestricted
            ? 'You can only stream video submissions assigned to your QC queue.'
            : 'You are not authorized to play this video submission.',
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
  //    & Advanced Segment QC Routes (/api/qc/queue, /api/qc/rejection-reasons, /api/qc/:id/segments*)
  // ==========================================================================
  if (pathname.startsWith('/api/qc/')) {
    const segQcRes = await handleVideoQcSegmentRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (segQcRes) return segQcRes;
  }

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

    // Strict QC staff isolation: non-admin QC reviewers can ONLY act on submissions assigned to them
    if (!qcAuth.isAdmin && submission.assignedQcUid !== caller.uid) {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_UNASSIGNED_SUBMISSION',
          message: 'You can only review video submissions assigned to your QC queue.',
        },
        403,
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
    const submissionPatch = {
      qcStatus: transition.qcStatus,
      approvalStatus: transition.approvalStatus,
      qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.COMPLETED,
      reviewedBy: caller.uid,
      reviewedByEmail: caller.email,
      reviewedAt: nowIso,
      qcNotes,
      qcReason: reason,
      updatedAt: nowIso,
    };
    if (actionKey === 'approve') {
      assignmentPatch.completedAt = nowIso;
      if (submission.appealStatus === 'PENDING_APPROVAL') {
        assignmentPatch.appealStatus = 'RESOLVED_APPROVED';
        submissionPatch.appealStatus = 'RESOLVED_APPROVED';
      }
    } else if (actionKey === 'request-revision') {
      if (submission.appealStatus === 'PENDING_APPROVAL') {
        assignmentPatch.appealStatus = 'RESOLVED_REVISION';
        submissionPatch.appealStatus = 'RESOLVED_REVISION';
      }
    }

    const assignHistId = generateSafeId('qcah');
    await firestore.commitWrites([
      {
        type: 'patch',
        collection: 'dataset_video_submissions',
        docId: submissionId,
        data: submissionPatch,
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
      {
        type: 'create',
        collection: 'qc_assignment_history',
        docId: assignHistId,
        data: {
          submissionId,
          assignmentId: submission.assignmentId || submissionId,
          action: 'REVIEW_COMPLETED',
          previousReviewerUid: submission.assignedQcUid || '',
          previousReviewerName: submission.assignedQcName || '',
          previousReviewerEmail: submission.assignedQcEmail || '',
          newReviewerUid: caller.uid,
          newReviewerName: submission.assignedQcName || caller.email || '',
          newReviewerEmail: caller.email || '',
          previousAssignmentStatus: normalizeQcAssignmentStatus(submission),
          newAssignmentStatus: QC_ASSIGNMENT_STATUSES.COMPLETED,
          reason: transition.historyAction,
          actorUid: caller.uid,
          actorEmail: caller.email || '',
          actorRole: qcAuth.role,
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
        qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.COMPLETED,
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

  // ==========================================================================
  // E2. POST /api/candidate/tasks/:assignmentId/appeal
  //     Candidate Single-Use Appeal on Rejected Task (1 Request Only, 1-Hour Pending Approval)
  // ==========================================================================
  const candidateAppealMatch =
    method === 'POST' ? pathname.match(/^\/api\/candidate\/tasks\/([^/]+)\/appeal$/) : null;
  if (candidateAppealMatch) {
    const assignmentId = decodeURIComponent(candidateAppealMatch[1]);

    let body = {};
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

    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment) {
      return jsonResponse(
        { ok: false, status: 'ASSIGNMENT_NOT_FOUND', message: 'Task assignment not found.' },
        404,
        request,
        env
      );
    }

    if (assignment.candidateUid !== caller.uid) {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_APPEAL',
          message: 'You can only appeal your own rejected task assignment.',
        },
        403,
        request,
        env
      );
    }

    const submission = await firestore.getDoc('dataset_video_submissions', assignmentId);
    const isRejected =
      assignment.status === 'Rejected' ||
      String(assignment.qcStatus || '').toUpperCase() === 'REJECTED' ||
      String(submission?.qcStatus || '').toUpperCase() === 'REJECTED';

    if (!isRejected) {
      return jsonResponse(
        {
          ok: false,
          status: 'APPEAL_NOT_ELIGIBLE',
          message: 'Only rejected tasks are eligible for an appeal request.',
        },
        409,
        request,
        env
      );
    }

    const existingAppealCount = Number(
      assignment.appealCount ||
        submission?.appealCount ||
        (assignment.appealRequestedAtIso || submission?.appealRequestedAtIso ? 1 : 0)
    );
    if (existingAppealCount >= 1) {
      return jsonResponse(
        {
          ok: false,
          status: 'APPEAL_ALREADY_USED',
          message: 'Only 1 appeal request is allowed per rejected task.',
        },
        409,
        request,
        env
      );
    }

    const APPEAL_WINDOW_MS = 60 * 60 * 1000; // Exact 1 hour pending approval window
    const nowIso = now.toISOString();
    const appealExpiresAtIso = new Date(now.getTime() + APPEAL_WINDOW_MS).toISOString();
    const appealReason = String(body?.reason || '').trim().slice(0, 500);
    const historyId = generateSafeId('qch');

    const appealFields = {
      appealStatus: 'PENDING_APPROVAL',
      appealCount: 1,
      appealRequestedAtIso: nowIso,
      appealExpiresAtIso,
      appealReason,
      updatedAt: nowIso,
    };

    const writes = [
      {
        type: 'patch',
        collection: 'dataset_task_assignments',
        docId: assignmentId,
        data: appealFields,
      },
      {
        type: 'create',
        collection: 'dataset_qc_history',
        docId: historyId,
        data: {
          submissionId: submission ? assignmentId : '',
          assignmentId,
          projectId: assignment.projectId || '',
          taskId: assignment.taskId || '',
          candidateUid: caller.uid,
          action: 'CANDIDATE_APPEAL_SUBMITTED',
          previousQcStatus: 'REJECTED',
          newQcStatus: 'REJECTED',
          reason: appealReason || 'Candidate submitted single appeal request (1-hour Pending Approval window).',
          qcNotes: `Pending Approval until ${appealExpiresAtIso}`,
          actorUid: caller.uid,
          actorEmail: caller.email || '',
          actorRole: 'candidate',
          revisionNumber: Number(submission?.revisionNumber || 1),
          createdAt: nowIso,
        },
      },
    ];

    if (submission) {
      writes.push({
        type: 'patch',
        collection: 'dataset_video_submissions',
        docId: assignmentId,
        data: appealFields,
      });
    }

    await firestore.commitWrites(writes);

    return jsonResponse(
      {
        ok: true,
        assignmentId,
        appealStatus: 'PENDING_APPROVAL',
        appealCount: 1,
        appealRequestedAtIso: nowIso,
        appealExpiresAtIso,
        appealWindowMinutes: 60,
        message: 'Appeal request submitted. Status will show Pending Approval for 1 hour.',
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // F. POST /api/qc/:submissionId/start-review — Mark Assignment IN_REVIEW
  //    (Preserves candidate qcStatus; never alters candidate submission status)
  // ==========================================================================
  const startReviewMatch =
    method === 'POST' ? pathname.match(/^\/api\/qc\/([^/]+)\/start-review$/) : null;
  if (startReviewMatch) {
    const submissionId = decodeURIComponent(startReviewMatch[1] || '').trim();
    const qcAuth = await resolveQcReviewerAuthorization(caller, firestore);
    if (!qcAuth.authorized) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_QC_ACTION', message: 'Only Super Admin or authorized QC Staff may start reviews.' },
        403,
        request,
        env
      );
    }

    const submission = await firestore.getDoc('dataset_video_submissions', submissionId);
    if (!submission) {
      return jsonResponse({ ok: false, status: 'SUBMISSION_NOT_FOUND', message: 'Video submission not found.' }, 404, request, env);
    }
    if (!qcAuth.isAdmin && submission.assignedQcUid !== caller.uid) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_UNASSIGNED_SUBMISSION', message: 'You can only start reviews assigned to you.' },
        403,
        request,
        env
      );
    }
    const prevAssignStatus = normalizeQcAssignmentStatus(submission);
    if (prevAssignStatus === QC_ASSIGNMENT_STATUSES.COMPLETED) {
      return jsonResponse(
        { ok: false, status: 'REVIEW_ALREADY_COMPLETED', message: 'This review is already completed.' },
        409,
        request,
        env
      );
    }

    const nowIso = now.toISOString();
    const histId = generateSafeId('qcah');
    await firestore.commitWrites([
      {
        type: 'patch',
        collection: 'dataset_video_submissions',
        docId: submissionId,
        data: {
          qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.IN_REVIEW,
          updatedAt: nowIso,
        },
        ...(submission._updateTime ? { updateTime: submission._updateTime } : {}),
      },
      {
        type: 'create',
        collection: 'qc_assignment_history',
        docId: histId,
        data: {
          submissionId,
          assignmentId: submission.assignmentId || submissionId,
          action: 'REVIEW_STARTED',
          previousReviewerUid: submission.assignedQcUid || '',
          previousReviewerName: submission.assignedQcName || '',
          previousReviewerEmail: submission.assignedQcEmail || '',
          newReviewerUid: submission.assignedQcUid || caller.uid,
          newReviewerName: submission.assignedQcName || caller.email || '',
          newReviewerEmail: submission.assignedQcEmail || caller.email || '',
          previousAssignmentStatus: prevAssignStatus,
          newAssignmentStatus: QC_ASSIGNMENT_STATUSES.IN_REVIEW,
          reason: 'Reviewer opened video for QC inspection.',
          actorUid: caller.uid,
          actorEmail: caller.email || '',
          actorRole: qcAuth.role,
          createdAt: nowIso,
        },
      },
    ]);

    return jsonResponse(
      { ok: true, submissionId, qcAssignmentStatus: QC_ASSIGNMENT_STATUSES.IN_REVIEW, historyId: histId },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // G. POST /api/qc-assignments/assign — Super Admin Single Manual Assign / Reassign
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/qc-assignments/assign') {
    if (caller.role !== 'super_admin') {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_SUPER_ADMIN_ONLY', message: 'Only Super Admin may manage QC reviewer assignments.' },
        403,
        request,
        env
      );
    }
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const submissionId = String(body.submissionId || '').trim();
    const reviewerUid = String(body.reviewerUid || '').trim();
    const reason = String(body.reason || '').trim().slice(0, 500);
    const priority = QC_PRIORITIES.includes(String(body.priority || '').toUpperCase())
      ? String(body.priority).toUpperCase()
      : 'NORMAL';
    const reviewDeadline = String(body.reviewDeadline || '').trim().slice(0, 40);
    const confirmActiveReassign = Boolean(body.confirmActiveReassign);

    if (!submissionId || !reviewerUid) {
      return jsonResponse(
        { ok: false, status: 'INVALID_REQUEST', message: 'submissionId and reviewerUid are required.' },
        400,
        request,
        env
      );
    }

    const [submission, reviewerDoc] = await Promise.all([
      firestore.getDoc('dataset_video_submissions', submissionId),
      firestore.getDoc('staff_profiles', reviewerUid),
    ]);
    if (!submission) {
      return jsonResponse({ ok: false, status: 'SUBMISSION_NOT_FOUND', message: 'Submission not found.' }, 404, request, env);
    }
    if (!reviewerDoc || !isEligibleQcReviewer(reviewerDoc)) {
      return jsonResponse(
        { ok: false, status: 'REVIEWER_NOT_ELIGIBLE', message: 'Selected staff member is inactive or lacks qc.review permission.' },
        400,
        request,
        env
      );
    }

    const prevStatus = normalizeQcAssignmentStatus(submission);
    const qcStatus = String(submission.qcStatus || 'PENDING_QC').toUpperCase();
    if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus) || prevStatus === QC_ASSIGNMENT_STATUSES.COMPLETED) {
      return jsonResponse(
        { ok: false, status: 'COMPLETED_REVIEW_LOCKED', message: 'Completed QC reviews cannot be reassigned.' },
        409,
        request,
        env
      );
    }
    if (submission.assignedQcUid === reviewerUid) {
      return jsonResponse(
        { ok: false, status: 'DUPLICATE_ASSIGNMENT', message: 'This submission is already assigned to the selected QC reviewer.' },
        409,
        request,
        env
      );
    }
    const isReassign = Boolean(submission.assignedQcUid);
    if (isReassign && reason.length < 3) {
      return jsonResponse(
        { ok: false, status: 'REASSIGN_REASON_REQUIRED', message: 'A reassignment reason (at least 3 characters) is required.' },
        400,
        request,
        env
      );
    }
    if (prevStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW && !confirmActiveReassign) {
      return jsonResponse(
        { ok: false, status: 'ACTIVE_REVIEW_CONFIRMATION_REQUIRED', message: 'An active In Review submission requires explicit confirmation before reassignment.' },
        409,
        request,
        env
      );
    }

    const nowIso = now.toISOString();
    const nextAssignStatus = isReassign ? QC_ASSIGNMENT_STATUSES.REASSIGNED : QC_ASSIGNMENT_STATUSES.ASSIGNED;
    const histId = generateSafeId('qcah');
    const reviewerName = String(reviewerDoc.fullName || reviewerDoc.email || 'QC Reviewer').trim();
    const reviewerEmail = String(reviewerDoc.email || '').trim().toLowerCase();

    await firestore.commitWrites([
      {
        type: 'patch',
        collection: 'dataset_video_submissions',
        docId: submissionId,
        data: {
          qcAssignmentStatus: nextAssignStatus,
          assignedQcUid: reviewerUid,
          assignedQcName: reviewerName,
          assignedQcEmail: reviewerEmail,
          assignedQcAt: nowIso,
          qcAssignmentMode: isReassign ? 'REASSIGNED' : 'MANUAL',
          qcPriority: priority,
          ...(reviewDeadline ? { qcReviewDeadline: reviewDeadline } : {}),
          updatedAt: nowIso,
        },
        ...(submission._updateTime ? { updateTime: submission._updateTime } : {}),
      },
      {
        type: 'create',
        collection: 'qc_assignment_history',
        docId: histId,
        data: {
          submissionId,
          assignmentId: submission.assignmentId || submissionId,
          action: isReassign ? 'REASSIGNED' : 'MANUAL_ASSIGNED',
          previousReviewerUid: submission.assignedQcUid || '',
          previousReviewerName: submission.assignedQcName || '',
          previousReviewerEmail: submission.assignedQcEmail || '',
          newReviewerUid: reviewerUid,
          newReviewerName: reviewerName,
          newReviewerEmail: reviewerEmail,
          previousAssignmentStatus: prevStatus,
          newAssignmentStatus: nextAssignStatus,
          reason: reason || 'Manual assignment by Super Admin.',
          actorUid: caller.uid,
          actorEmail: caller.email || '',
          actorRole: 'super_admin',
          createdAt: nowIso,
        },
      },
    ]);

    return jsonResponse(
      {
        ok: true,
        submissionId,
        qcAssignmentStatus: nextAssignStatus,
        assignedQcUid: reviewerUid,
        assignedQcName: reviewerName,
        assignedQcEmail: reviewerEmail,
        historyId: histId,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // H. POST /api/qc-assignments/bulk — Super Admin Bulk Assign / Reassign / Auto-Assign
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/qc-assignments/bulk') {
    if (caller.role !== 'super_admin') {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_SUPER_ADMIN_ONLY', message: 'Only Super Admin may execute bulk QC assignments.' },
        403,
        request,
        env
      );
    }
    let body;
    try {
      body = await parseBoundedJsonBody(request, 64 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const mode = String(body.mode || 'assign').toLowerCase(); // 'assign' | 'reassign' | 'auto'
    const submissionIds = Array.isArray(body.submissionIds)
      ? Array.from(new Set(body.submissionIds.map((id) => String(id || '').trim()).filter(Boolean)))
      : [];
    const targetReviewerUid = String(body.reviewerUid || '').trim();
    const reason = String(body.reason || '').trim().slice(0, 500);
    const confirmActiveReassign = Boolean(body.confirmActiveReassign);
    const priority = QC_PRIORITIES.includes(String(body.priority || '').toUpperCase())
      ? String(body.priority).toUpperCase()
      : 'NORMAL';

    if (submissionIds.length === 0 || submissionIds.length > 200) {
      return jsonResponse(
        { ok: false, status: 'INVALID_SELECTION', message: 'Select between 1 and 200 video submissions.' },
        400,
        request,
        env
      );
    }
    if (mode !== 'auto' && !targetReviewerUid) {
      return jsonResponse(
        { ok: false, status: 'REVIEWER_REQUIRED', message: 'Select a QC reviewer for bulk assignment.' },
        400,
        request,
        env
      );
    }
    if (mode === 'reassign' && reason.length < 3) {
      return jsonResponse(
        { ok: false, status: 'REASSIGN_REASON_REQUIRED', message: 'Bulk reassignment requires a clear reason.' },
        400,
        request,
        env
      );
    }

    const [staffList, allSubs, rrInit] = await Promise.all([
      typeof firestore.listDocs === 'function' ? firestore.listDocs('staff_profiles', { pageSize: 200 }) : [],
      typeof firestore.listDocs === 'function' ? firestore.listDocs('dataset_video_submissions', { pageSize: 500 }) : [],
      firestore.getDoc('system_config', 'qc_assignment_state').catch(() => null),
    ]);
    const activeCounts = computeActiveWorkloadsByReviewer(allSubs);
    let currentRrState = rrInit ? { ...rrInit } : null;

    let targetReviewerDoc = null;
    if (mode !== 'auto') {
      targetReviewerDoc =
        staffList.find((s) => (s.uid || s.id) === targetReviewerUid) ||
        (await firestore.getDoc('staff_profiles', targetReviewerUid));
      if (!targetReviewerDoc || !isEligibleQcReviewer(targetReviewerDoc)) {
        return jsonResponse(
          { ok: false, status: 'REVIEWER_NOT_ELIGIBLE', message: 'Selected reviewer is inactive or lacks qc.review permission.' },
          400,
          request,
          env
        );
      }
    }

    const nowIso = now.toISOString();
    const results = [];
    let succeededCount = 0;
    let failedCount = 0;

    for (const sid of submissionIds) {
      try {
        const sub = await firestore.getDoc('dataset_video_submissions', sid);
        if (!sub) {
          failedCount += 1;
          results.push({ submissionId: sid, ok: false, code: 'NOT_FOUND', message: 'Submission not found.' });
          continue;
        }
        const prevStatus = normalizeQcAssignmentStatus(sub);
        const qcStatus = String(sub.qcStatus || 'PENDING_QC').toUpperCase();
        if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus) || prevStatus === QC_ASSIGNMENT_STATUSES.COMPLETED) {
          failedCount += 1;
          results.push({ submissionId: sid, ok: false, code: 'COMPLETED_REVIEW_LOCKED', message: 'Completed review cannot be reassigned.' });
          continue;
        }
        if (prevStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW && !confirmActiveReassign) {
          failedCount += 1;
          results.push({ submissionId: sid, ok: false, code: 'ACTIVE_REVIEW_CONFIRMATION_REQUIRED', message: 'Active In Review requires explicit confirmation.' });
          continue;
        }

        let chosenUid = targetReviewerUid;
        let chosenName = String(targetReviewerDoc?.fullName || targetReviewerDoc?.email || 'QC Reviewer').trim();
        let chosenEmail = String(targetReviewerDoc?.email || '').trim().toLowerCase();

        if (mode === 'auto') {
          const pick = selectEligibleQcReviewer({
            staffList,
            activeCountsByUid: activeCounts,
            submission: sub,
            roundRobinState: currentRrState,
          });
          if (!pick.assigned || !pick.reviewer) {
            failedCount += 1;
            results.push({ submissionId: sid, ok: false, code: 'NO_ELIGIBLE_REVIEWER', message: 'No active QC reviewer below workload capacity.' });
            continue;
          }
          chosenUid = pick.reviewer.uid;
          chosenName = pick.reviewer.fullName;
          chosenEmail = pick.reviewer.email;
        } else if (sub.assignedQcUid === chosenUid) {
          failedCount += 1;
          results.push({ submissionId: sid, ok: false, code: 'DUPLICATE_ASSIGNMENT', message: 'Already assigned to this reviewer.' });
          continue;
        }

        const isReassign = Boolean(sub.assignedQcUid);
        const nextStatus = isReassign ? QC_ASSIGNMENT_STATUSES.REASSIGNED : QC_ASSIGNMENT_STATUSES.ASSIGNED;
        const histId = generateSafeId('qcah');
        const ops = [
          {
            type: 'patch',
            collection: 'dataset_video_submissions',
            docId: sid,
            data: {
              qcAssignmentStatus: nextStatus,
              assignedQcUid: chosenUid,
              assignedQcName: chosenName,
              assignedQcEmail: chosenEmail,
              assignedQcAt: nowIso,
              qcAssignmentMode: mode === 'auto' ? 'AUTO' : isReassign ? 'REASSIGNED' : 'BULK',
              qcPriority: priority,
              updatedAt: nowIso,
            },
            ...(sub._updateTime ? { updateTime: sub._updateTime } : {}),
          },
          {
            type: 'create',
            collection: 'qc_assignment_history',
            docId: histId,
            data: {
              submissionId: sid,
              assignmentId: sub.assignmentId || sid,
              action: mode === 'auto' ? 'AUTO_ASSIGNED' : isReassign ? 'REASSIGNED' : 'BULK_ASSIGNED',
              previousReviewerUid: sub.assignedQcUid || '',
              previousReviewerName: sub.assignedQcName || '',
              previousReviewerEmail: sub.assignedQcEmail || '',
              newReviewerUid: chosenUid,
              newReviewerName: chosenName,
              newReviewerEmail: chosenEmail,
              previousAssignmentStatus: prevStatus,
              newAssignmentStatus: nextStatus,
              reason: reason || (mode === 'auto' ? 'Bulk auto-assigned by Super Admin.' : 'Bulk assigned by Super Admin.'),
              actorUid: caller.uid,
              actorEmail: caller.email || '',
              actorRole: 'super_admin',
              createdAt: nowIso,
            },
          },
        ];

        await firestore.commitWrites(ops);
        if (sub.assignedQcUid && activeCounts[sub.assignedQcUid] > 0) {
          activeCounts[sub.assignedQcUid] -= 1;
        }
        activeCounts[chosenUid] = (activeCounts[chosenUid] || 0) + 1;
        currentRrState = { lastAssignedQcUid: chosenUid };
        succeededCount += 1;
        results.push({ submissionId: sid, ok: true, assignedQcUid: chosenUid, assignedQcName: chosenName });
      } catch (err) {
        failedCount += 1;
        results.push({ submissionId: sid, ok: false, code: err?.code || 'COMMIT_FAILED', message: err?.message || 'Failed to update assignment.' });
      }
    }

    if (mode === 'auto' && currentRrState?.lastAssignedQcUid) {
      await firestore
        .setDoc('system_config', 'qc_assignment_state', {
          lastAssignedQcUid: currentRrState.lastAssignedQcUid,
          lastAssignedAtIso: nowIso,
          updatedAt: nowIso,
        })
        .catch(() => {});
    }

    return jsonResponse(
      {
        ok: failedCount === 0,
        mode,
        totalRequested: submissionIds.length,
        succeededCount,
        failedCount,
        results,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // I. POST /api/tasks/translate — Authorized Cached English -> Indian Language Task Translation
  //    Cache doc: task_translations/{taskId}_{taskVersion}_{languageCode}
  //    Never mutates original English `dataset_tasks` or `dataset_task_assignments`.
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/tasks/translate') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, MAX_JSON_BODY_BYTES);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const taskId = String(body.taskId || '').trim();
    const assignmentIdParam = String(body.assignmentId || '').trim();
    const targetLanguage = String(body.targetLanguage || '').trim().toLowerCase();

    if (!taskId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_TASK_ID', message: 'taskId is required.' },
        400,
        request,
        env
      );
    }
    if (!isSupportedTranslationLanguage(targetLanguage)) {
      return jsonResponse(
        {
          ok: false,
          status: 'UNSUPPORTED_LANGUAGE',
          supportedLanguages: SUPPORTED_TRANSLATION_LANGUAGES,
          message: `Language "${targetLanguage || 'empty'}" is not supported.`,
        },
        400,
        request,
        env
      );
    }

    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        {
          ok: false,
          status: 'FIRESTORE_NOT_CONFIGURED',
          fallbackToEnglish: true,
          message: 'Firestore backend is not configured for task translation caching.',
        },
        503,
        request,
        env
      );
    }

    // 1. Authorization: Super Admin / Admin OR candidate who owns an assignment for this taskId
    const isAdminCaller = caller.role === 'super_admin' || caller.role === 'admin';
    const expectedAssignmentId = `${taskId}_${caller.uid}`;
    let assignmentDoc = null;

    if (!isAdminCaller) {
      if (assignmentIdParam && assignmentIdParam !== expectedAssignmentId) {
        return jsonResponse(
          {
            ok: false,
            status: 'FORBIDDEN_TASK_TRANSLATION',
            message: 'You can only request translations for tasks assigned to your account.',
          },
          403,
          request,
          env
        );
      }
      assignmentDoc = await firestore.getDoc('dataset_task_assignments', expectedAssignmentId);
      if (!assignmentDoc || assignmentDoc.candidateUid !== caller.uid || assignmentDoc.taskId !== taskId) {
        return jsonResponse(
          {
            ok: false,
            status: 'FORBIDDEN_TASK_TRANSLATION',
            message: 'Access denied: this task is not assigned to your account.',
          },
          403,
          request,
          env
        );
      }
    } else if (assignmentIdParam) {
      assignmentDoc = await firestore.getDoc('dataset_task_assignments', assignmentIdParam).catch(() => null);
    }

    // 2. Load authoritative English task & parent project (never trust client-supplied task copy!)
    const taskDoc = await firestore.getDoc('dataset_tasks', taskId);
    if (!taskDoc && !assignmentDoc) {
      return jsonResponse(
        { ok: false, status: 'TASK_NOT_FOUND', message: 'Dataset task not found.' },
        404,
        request,
        env
      );
    }

    const projectId = String(taskDoc?.projectId || assignmentDoc?.projectId || '').trim();
    const projectDoc = projectId
      ? await firestore.getDoc('dataset_projects', projectId).catch(() => null)
      : null;

    const sourceFields = extractTranslatableTaskFields({
      task: taskDoc || {},
      assignment: assignmentDoc || {},
      project: projectDoc || {},
    });
    const taskVersion = resolveAuthoritativeTaskVersion(taskDoc || {}, assignmentDoc || null);

    // Identity English short-circuit (zero cache write, zero provider calls)
    if (targetLanguage === 'en') {
      return jsonResponse(
        {
          ok: true,
          cached: true,
          taskId,
          taskVersion,
          sourceLanguage: 'en',
          targetLanguage: 'en',
          translationStatus: TRANSLATION_STATUSES.READY,
          translationProvider: 'identity',
          translatedFields: sourceFields,
        },
        200,
        request,
        env
      );
    }

    const translationDocId = buildTaskTranslationDocId(taskId, taskVersion, targetLanguage);
    const nowMs = now.getTime();
    const nowIso = now.toISOString();

    // 3. Check Firestore translation cache FIRST (never re-translate the same taskVersion)
    const existingCache = await firestore.getDoc('task_translations', translationDocId).catch(() => null);
    if (
      existingCache &&
      existingCache.translationStatus === TRANSLATION_STATUSES.READY &&
      existingCache.taskVersion === taskVersion &&
      existingCache.targetLanguage === targetLanguage &&
      existingCache.translatedFields
    ) {
      return jsonResponse(
        {
          ok: true,
          cached: true,
          translationDocId,
          taskId,
          taskVersion,
          sourceLanguage: existingCache.sourceLanguage || 'en',
          targetLanguage,
          translationStatus: TRANSLATION_STATUSES.READY,
          translationProvider: existingCache.translationProvider || 'cached',
          translatedFields: existingCache.translatedFields,
          updatedAt: existingCache.updatedAt || '',
        },
        200,
        request,
        env
      );
    }

    // 4. Concurrency guard: avoid duplicate simultaneous external provider calls for same cache key
    if (existingCache && existingCache.translationStatus === TRANSLATION_STATUSES.IN_PROGRESS) {
      const lockAgeMs = nowMs - Date.parse(String(existingCache.updatedAt || existingCache.createdAt || ''));
      if (Number.isFinite(lockAgeMs) && lockAgeMs >= 0 && lockAgeMs < 25000) {
        return jsonResponse(
          {
            ok: false,
            status: 'TRANSLATION_IN_PROGRESS',
            fallbackToEnglish: true,
            translationDocId,
            taskId,
            taskVersion,
            targetLanguage,
            message: 'Translation is currently being generated for this task. Please retry shortly.',
          },
          202,
          request,
          env
        );
      }
    }

    // 5. Rate limit uncached translation generation per authenticated user
    const rateCheck = checkTranslationRateLimit(caller.uid, nowMs);
    if (!rateCheck.allowed) {
      return jsonResponse(
        {
          ok: false,
          status: 'RATE_LIMITED',
          fallbackToEnglish: true,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
          message: 'Too many translation requests in a short period. Showing English fallback temporarily.',
        },
        429,
        request,
        env
      );
    }

    // 6. Check provider readiness BEFORE acquiring lock so unconfigured setup fails cleanly & fast
    const providerCfg = deps.customTranslateBatch
      ? { configured: true, provider: 'custom_injected_provider' }
      : resolveTranslationProviderConfig(env);
    if (!providerCfg.configured) {
      return jsonResponse(
        {
          ok: false,
          status: 'TRANSLATION_PROVIDER_NOT_CONFIGURED',
          fallbackToEnglish: true,
          translationProvider: providerCfg.provider,
          missingSecrets: providerCfg.missingSecrets || [],
          taskId,
          taskVersion,
          targetLanguage,
          message:
            'Automatic task translation provider is not configured on Cloudflare Worker yet. Showing original English task.',
        },
        503,
        request,
        env
      );
    }

    // 7. Acquire best-effort IN_PROGRESS lock in task_translations (separate from task publishing)
    try {
      await firestore.commitWrites([
        {
          type: existingCache ? 'set' : 'create',
          collection: 'task_translations',
          docId: translationDocId,
          data: {
            taskId,
            projectId,
            taskVersion,
            sourceLanguage: 'en',
            targetLanguage,
            translatedFields: {},
            translationProvider: providerCfg.provider,
            translationStatus: TRANSLATION_STATUSES.IN_PROGRESS,
            createdAt: existingCache?.createdAt || nowIso,
            updatedAt: nowIso,
          },
          ...(existingCache?._updateTime ? { updateTime: existingCache._updateTime } : {}),
        },
      ]);
    } catch {
      // Another concurrent request grabbed the lock first
      return jsonResponse(
        {
          ok: false,
          status: 'TRANSLATION_IN_PROGRESS',
          fallbackToEnglish: true,
          translationDocId,
          taskId,
          taskVersion,
          targetLanguage,
          message: 'Translation is already being generated by a concurrent request. Please retry shortly.',
        },
        202,
        request,
        env
      );
    }

    // 8. Execute provider translation with quality protection & strict completeness validation
    let translationOutcome;
    try {
      translationOutcome = await translateTaskFieldsWithProvider({
        sourceFields,
        sourceLanguage: 'en',
        targetLanguage,
        env,
        fetchImpl: deps.fetchImpl || fetch,
        customTranslateBatch: deps.customTranslateBatch || null,
      });
    } catch (err) {
      translationOutcome = {
        ok: false,
        code: err?.code || 'TRANSLATION_PROVIDER_ERROR',
        provider: providerCfg.provider,
        message: 'Translation provider encountered an error. Falling back to original English.',
      };
    }

    const doneIso = new Date(nowMs + 1).toISOString();

    if (!translationOutcome?.ok) {
      // Record FAILED status (never store failed/incomplete output as READY)
      await firestore
        .setDoc('task_translations', translationDocId, {
          taskId,
          projectId,
          taskVersion,
          sourceLanguage: 'en',
          targetLanguage,
          translatedFields: {},
          translationProvider: translationOutcome?.provider || providerCfg.provider,
          translationStatus: TRANSLATION_STATUSES.FAILED,
          errorCode: translationOutcome?.code || 'TRANSLATION_FAILED',
          createdAt: existingCache?.createdAt || nowIso,
          updatedAt: doneIso,
        })
        .catch(() => {});

      return jsonResponse(
        {
          ok: false,
          status: translationOutcome?.code || 'TRANSLATION_FAILED',
          fallbackToEnglish: true,
          translationDocId,
          taskId,
          taskVersion,
          targetLanguage,
          translationProvider: translationOutcome?.provider || providerCfg.provider,
          message:
            translationOutcome?.message ||
            'Automatic translation failed. Showing original English task instructions.',
        },
        502,
        request,
        env
      );
    }

    // 9. Persist READY translation into Firestore cache (original English task remains completely untouched)
    await firestore.setDoc('task_translations', translationDocId, {
      taskId,
      projectId,
      taskVersion,
      sourceLanguage: 'en',
      targetLanguage,
      translatedFields: translationOutcome.translatedFields,
      translationProvider: translationOutcome.provider,
      translationStatus: TRANSLATION_STATUSES.READY,
      createdAt: existingCache?.createdAt || nowIso,
      updatedAt: doneIso,
    });

    return jsonResponse(
      {
        ok: true,
        cached: false,
        translationDocId,
        taskId,
        taskVersion,
        sourceLanguage: 'en',
        targetLanguage,
        translationStatus: TRANSLATION_STATUSES.READY,
        translationProvider: translationOutcome.provider,
        translatedFields: translationOutcome.translatedFields,
        createdAt: existingCache?.createdAt || nowIso,
        updatedAt: doneIso,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // M1. GET /api/email/status — Admin/Super Admin Non-Secret Email Gateway Status
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/email/status') {
    const isAdmin = caller.role === 'super_admin' || caller.role === 'admin';
    if (!isAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin access required.' },
        403,
        request,
        env
      );
    }
    const settings = await loadEmailSystemSettings(firestore);
    return jsonResponse(buildEmailStatusPayload(env, settings), 200, request, env);
  }

  // ==========================================================================
  // M1B. Email Template Design Studio Routes (`/api/email/templates*`)
  //      Supports Draft, Preview, Test Email, Publish, Versioning & Rollback
  //      across all 41 templates without affecting live emails until Published.
  // ==========================================================================
  if (pathname === '/api/email/templates' && method === 'GET') {
    const isAdmin = caller.role === 'super_admin' || caller.role === 'admin';
    if (!isAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin access required.' },
        403,
        request,
        env
      );
    }
    let storedDesigns = [];
    if (typeof firestore.listDocs === 'function') {
      storedDesigns = await firestore.listDocs('email_template_designs', { pageSize: 100 }).catch(() => []);
    }
    const designMap = new Map(storedDesigns.map((d) => [d.templateId || d.id, d]));
    const templates = Object.values(EMAIL_TEMPLATE_CATALOG).map((meta) => {
      const rec = designMap.get(meta.key) || null;
      return {
        ...meta,
        availableVariables: getTemplateAvailableVariables(meta.key),
        hasDraft: Boolean(rec?.draft?.design),
        hasPublished: Boolean(rec?.currentPublished?.design),
        currentPublishedVersion: Number(rec?.currentPublishedVersion || 0),
        archivedVersionCount: Array.isArray(rec?.archivedVersions) ? rec.archivedVersions.length : 0,
        updatedAtIso: rec?.updatedAtIso || '',
        updatedByEmail: rec?.updatedByEmail || '',
        publishedAtIso: rec?.publishedAtIso || '',
      };
    });
    return jsonResponse({ ok: true, count: templates.length, templates }, 200, request, env);
  }

  const emailTplMatch = pathname.match(/^\/api\/email\/templates\/([a-z0-9_]+)(?:\/(draft|publish|restore|test-send))?$/);
  if (emailTplMatch) {
    const templateKey = emailTplMatch[1];
    const subAction = emailTplMatch[2] || '';
    const isSuperAdmin = caller.role === 'super_admin';
    const isAdmin = isSuperAdmin || caller.role === 'admin';

    if (!isAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin access required.' },
        403,
        request,
        env
      );
    }

    const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
    if (!meta) {
      return jsonResponse(
        { ok: false, status: 'INVALID_TEMPLATE', message: `Unknown email template: "${templateKey}".` },
        404,
        request,
        env
      );
    }

    const existingDoc = await firestore.getDoc('email_template_designs', templateKey).catch(() => null);

    // GET /api/email/templates/:key — full studio record
    if (method === 'GET' && !subAction) {
      return jsonResponse(
        {
          ok: true,
          template: meta,
          availableVariables: getTemplateAvailableVariables(templateKey),
          sampleVariables: generateSampleVariablesForTemplate(templateKey),
          record: existingDoc || {
            templateId: templateKey,
            currentPublishedVersion: 0,
            previousVersion: 0,
            draft: null,
            currentPublished: null,
            archivedVersions: [],
            changeHistory: [],
          },
        },
        200,
        request,
        env
      );
    }

    // POST /api/email/templates/:key/test-send — safe sample test email (Admin / Super Admin)
    if (method === 'POST' && subAction === 'test-send') {
      const body = (await parseBoundedJsonBody(request, 65536)) || {};
      const source = String(body.source || 'draft').toLowerCase();
      let overrideToUse = null;
      if (body.designOverride && typeof body.designOverride === 'object') {
        overrideToUse = body.designOverride;
      } else if (source === 'draft' && existingDoc?.draft?.design) {
        overrideToUse = existingDoc.draft.design;
      } else if (existingDoc?.currentPublished?.design) {
        overrideToUse = existingDoc.currentPublished.design;
      }

      const testRes = await dispatchTestPreviewEmail({
        env,
        firestore,
        fetchImpl: deps.fetchImpl || fetch,
        now,
        templateKey,
        to: body.to,
        language: body.language || 'en',
        designOverride: overrideToUse,
        actorUid: caller.uid,
        actorRole: caller.role,
      });
      return jsonResponse(testRes, testRes.httpStatus || (testRes.ok ? 200 : 500), request, env);
    }

    // Mutations (draft / publish / restore) require Super Admin
    if (!isSuperAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Only Super Admin may edit, publish, or restore email templates.' },
        403,
        request,
        env
      );
    }

    const body = (await parseBoundedJsonBody(request, 65536)) || {};
    const nowIso = now.toISOString();

    if (method === 'PUT' && subAction === 'draft') {
      const safety = validateTemplateOverrideSafety({ templateKey, designOverride: body.design });
      if (!safety.valid) {
        return jsonResponse(
          { ok: false, status: 'UNSAFE_TEMPLATE_OVERRIDE', errors: safety.errors, message: safety.errors[0] },
          400,
          request,
          env
        );
      }
      const cleanDesign = sanitizeEmailDesignOverride(body.design);
      const nextDoc = {
        templateId: templateKey,
        createdByUid: existingDoc?.createdByUid || caller.uid,
        createdByEmail: existingDoc?.createdByEmail || caller.email || '',
        createdAtIso: existingDoc?.createdAtIso || nowIso,
        updatedByUid: caller.uid,
        updatedByEmail: caller.email || '',
        updatedAtIso: nowIso,
        publishedAtIso: existingDoc?.publishedAtIso || '',
        currentPublishedVersion: Number(existingDoc?.currentPublishedVersion || 0),
        previousVersion: Number(existingDoc?.previousVersion || 0),
        currentPublished: existingDoc?.currentPublished || null,
        archivedVersions: Array.isArray(existingDoc?.archivedVersions) ? existingDoc.archivedVersions : [],
        draft: {
          design: cleanDesign,
          languageEdited: String(body.language || 'en'),
          note: String(body.note || 'Draft saved').slice(0, 200),
          updatedByUid: caller.uid,
          updatedByEmail: caller.email || '',
          updatedAtIso: nowIso,
        },
        changeHistory: [
          {
            action: 'DRAFT_SAVED',
            versionNumber: Number(existingDoc?.currentPublishedVersion || 0),
            language: String(body.language || 'en'),
            actorUid: caller.uid,
            actorEmail: caller.email || '',
            note: String(body.note || 'Saved draft changes').slice(0, 200),
            timestampIso: nowIso,
          },
          ...(Array.isArray(existingDoc?.changeHistory) ? existingDoc.changeHistory : []),
        ].slice(0, 30),
      };
      await firestore.setDoc('email_template_designs', templateKey, nextDoc);
      return jsonResponse({ ok: true, status: 'DRAFT_SAVED', safety, record: nextDoc }, 200, request, env);
    }

    if (method === 'POST' && subAction === 'publish') {
      const candidateDesign = body.design || existingDoc?.draft?.design;
      if (!candidateDesign) {
        return jsonResponse(
          { ok: false, status: 'NO_DRAFT_TO_PUBLISH', message: 'Save or provide a template design before publishing.' },
          400,
          request,
          env
        );
      }
      const safety = validateTemplateOverrideSafety({ templateKey, designOverride: candidateDesign });
      if (!safety.valid) {
        return jsonResponse(
          { ok: false, status: 'UNSAFE_TEMPLATE_OVERRIDE', errors: safety.errors, message: safety.errors[0] },
          400,
          request,
          env
        );
      }
      const cleanDesign = sanitizeEmailDesignOverride(candidateDesign);
      const prevVer = Number(existingDoc?.currentPublishedVersion || 0);
      const nextVer = prevVer + 1;
      const archived = Array.isArray(existingDoc?.archivedVersions) ? [...existingDoc.archivedVersions] : [];
      if (existingDoc?.currentPublished) {
        archived.unshift({
          ...existingDoc.currentPublished,
          archivedAtIso: nowIso,
        });
      }
      const publishedSnapshot = {
        versionNumber: nextVer,
        language: String(body.language || 'en+hi'),
        design: cleanDesign,
        publishedByUid: caller.uid,
        publishedByEmail: caller.email || '',
        publishedAtIso: nowIso,
        note: String(body.note || `Published v${nextVer}`).slice(0, 200),
      };
      const nextDoc = {
        templateId: templateKey,
        createdByUid: existingDoc?.createdByUid || caller.uid,
        createdByEmail: existingDoc?.createdByEmail || caller.email || '',
        createdAtIso: existingDoc?.createdAtIso || nowIso,
        updatedByUid: caller.uid,
        updatedByEmail: caller.email || '',
        updatedAtIso: nowIso,
        publishedAtIso: nowIso,
        currentPublishedVersion: nextVer,
        previousVersion: prevVer,
        currentPublished: publishedSnapshot,
        archivedVersions: archived.slice(0, 15),
        draft: null,
        changeHistory: [
          {
            action: 'PUBLISHED',
            versionNumber: nextVer,
            previousVersion: prevVer,
            language: publishedSnapshot.language,
            actorUid: caller.uid,
            actorEmail: caller.email || '',
            note: publishedSnapshot.note,
            timestampIso: nowIso,
          },
          ...(Array.isArray(existingDoc?.changeHistory) ? existingDoc.changeHistory : []),
        ].slice(0, 30),
      };
      await firestore.setDoc('email_template_designs', templateKey, nextDoc);
      await firestore
        .setDoc('platform_activity_logs', `etpl_pub_${now.getTime()}`, {
          action: 'EMAIL_TEMPLATE_PUBLISHED',
          templateId: templateKey,
          versionNumber: nextVer,
          previousVersion: prevVer,
          actorUid: caller.uid,
          actorEmail: caller.email || '',
          summary: `Published email template "${templateKey}" v${nextVer}: ${publishedSnapshot.note}`,
          createdAtIso: nowIso,
        })
        .catch(() => {});
      return jsonResponse({ ok: true, status: 'PUBLISHED', versionNumber: nextVer, safety, record: nextDoc }, 200, request, env);
    }

    if (method === 'POST' && subAction === 'restore') {
      const targetVersion = Number(body.versionNumber || 0);
      const archived = Array.isArray(existingDoc?.archivedVersions) ? [...existingDoc.archivedVersions] : [];
      const found = archived.find((v) => Number(v.versionNumber) === targetVersion);
      if (!found || !found.design) {
        return jsonResponse(
          { ok: false, status: 'VERSION_NOT_FOUND', message: `Archived version v${targetVersion} was not found.` },
          404,
          request,
          env
        );
      }
      const prevVer = Number(existingDoc?.currentPublishedVersion || 0);
      const nextVer = prevVer + 1;
      if (existingDoc?.currentPublished) {
        archived.unshift({ ...existingDoc.currentPublished, archivedAtIso: nowIso });
      }
      const restoredSnapshot = {
        versionNumber: nextVer,
        restoredFromVersion: targetVersion,
        language: found.language || 'en+hi',
        design: sanitizeEmailDesignOverride(found.design),
        publishedByUid: caller.uid,
        publishedByEmail: caller.email || '',
        publishedAtIso: nowIso,
        note: String(body.note || `Restored from v${targetVersion}`).slice(0, 200),
      };
      const nextDoc = {
        ...existingDoc,
        templateId: templateKey,
        updatedByUid: caller.uid,
        updatedByEmail: caller.email || '',
        updatedAtIso: nowIso,
        publishedAtIso: nowIso,
        currentPublishedVersion: nextVer,
        previousVersion: prevVer,
        currentPublished: restoredSnapshot,
        archivedVersions: archived.slice(0, 15),
        changeHistory: [
          {
            action: 'RESTORED',
            versionNumber: nextVer,
            restoredFromVersion: targetVersion,
            previousVersion: prevVer,
            language: restoredSnapshot.language,
            actorUid: caller.uid,
            actorEmail: caller.email || '',
            note: restoredSnapshot.note,
            timestampIso: nowIso,
          },
          ...(Array.isArray(existingDoc?.changeHistory) ? existingDoc.changeHistory : []),
        ].slice(0, 30),
      };
      await firestore.setDoc('email_template_designs', templateKey, nextDoc);
      await firestore
        .setDoc('platform_activity_logs', `etpl_rst_${now.getTime()}`, {
          action: 'EMAIL_TEMPLATE_RESTORED',
          templateId: templateKey,
          versionNumber: nextVer,
          restoredFromVersion: targetVersion,
          actorUid: caller.uid,
          actorEmail: caller.email || '',
          summary: `Restored email template "${templateKey}" from v${targetVersion} as v${nextVer}`,
          createdAtIso: nowIso,
        })
        .catch(() => {});
      return jsonResponse({ ok: true, status: 'RESTORED', versionNumber: nextVer, record: nextDoc }, 200, request, env);
    }
  }

  // ==========================================================================
  // M2. GET /api/email/logs — Admin/Super Admin Structured Delivery Logs
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/email/logs') {
    const isAdmin = caller.role === 'super_admin' || caller.role === 'admin';
    if (!isAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin access required.' },
        403,
        request,
        env
      );
    }
    const limitParam = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 50)));
    const statusFilter = String(url.searchParams.get('status') || '').trim().toUpperCase();
    const templateFilter = String(url.searchParams.get('templateKey') || '').trim();

    let rawLogs = [];
    if (typeof firestore.listDocs === 'function') {
      try {
        rawLogs = await firestore.listDocs('email_dispatch_logs', { pageSize: 200 });
      } catch {
        rawLogs = [];
      }
    }

    const filtered = rawLogs
      .filter((item) => {
        if (statusFilter && String(item.status || '').toUpperCase() !== statusFilter) return false;
        if (templateFilter && String(item.templateKey || '') !== templateFilter) return false;
        return true;
      })
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')))
      .slice(0, limitParam)
      .map((item) => ({
        id: item.id,
        templateKey: item.templateKey || '',
        language: item.language || 'en',
        senderAlias: item.senderAlias || '',
        senderEmail: item.senderEmail || '',
        recipientMasked: item.recipientMasked || '***',
        workflowRef: item.workflowRef || '',
        provider: item.provider || 'none',
        providerMessageId: item.providerMessageId || '',
        status: item.status || 'UNKNOWN',
        attemptCount: Number(item.attemptCount || 0),
        retryable: Boolean(item.retryable),
        failureReason: item.failureReason || '',
        actorRole: item.actorRole || '',
        createdAtIso: item.createdAtIso || '',
      }));

    return jsonResponse(
      { ok: true, count: filtered.length, logs: filtered },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // M2B. POST /api/email/send-verification — Branded AI-Themed HTML Email Verification
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/email/send-verification') {
    let body = {};
    try {
      body = await parseBoundedJsonBody(request);
    } catch {
      body = {};
    }

    if (caller.emailVerified) {
      return jsonResponse(
        {
          ok: true,
          delivered: false,
          alreadyVerified: true,
          status: 'ALREADY_VERIFIED',
          message: 'Your email address is already verified.',
        },
        200,
        request,
        env
      );
    }

    const emailCheck = validateRecipientEmail(caller.email);
    if (!emailCheck.valid) {
      return jsonResponse(
        { ok: false, delivered: false, status: 'INVALID_ACCOUNT_EMAIL', message: 'Account email is missing or invalid.' },
        400,
        request,
        env
      );
    }

    const providerCfg = getEmailProviderConfig(env);
    if (!providerCfg.configured) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message: 'Branded email gateway is not yet configured; fallback to Firebase verification recommended.',
        },
        503,
        request,
        env
      );
    }

    const verifyLimit = await checkEmailRateLimit({
      firestore,
      scopeKey: `verify_email_uid:${caller.uid}`,
      maxRequests: 5,
      windowSeconds: 900,
      now,
    });
    if (!verifyLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: verifyLimit.retryAfterSeconds,
          message: 'Too many verification emails requested recently. Please wait a few minutes.',
        },
        429,
        request,
        env
      );
    }

    const rawContinue = String(body.continueUrl || '').trim();
    const safeContinueUrl =
      rawContinue && /^https?:\/\//i.test(rawContinue) ? rawContinue.slice(0, 300) : 'https://www.futurezar.ai/verify-email';
    const recipientName = sanitizeEmailField(body.recipientName || caller.name || emailCheck.email.split('@')[0] || 'there', 120);
    const language = sanitizeEmailField(body.language || 'en', 10);

    let verificationUrl = '';
    try {
      const linkGenerator = deps.generateEmailActionLink || generateFirebaseEmailActionLink;
      verificationUrl = await linkGenerator({
        env,
        requestType: 'VERIFY_EMAIL',
        email: emailCheck.email,
        continueUrl: safeContinueUrl,
        fetchImpl: deps.fetchImpl || fetch,
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: err?.code || 'OOB_LINK_GENERATION_FAILED',
          message: err?.message || 'Unable to generate verification link.',
        },
        err?.httpStatus || 502,
        request,
        env
      );
    }

    const dispatchRes = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'email_verification',
      to: emailCheck.email,
      language,
      senderAlias: 'no-reply',
      variables: {
        recipientName,
        verificationUrl,
      },
      idempotencyKey: `verify_email:${caller.uid}:${Math.floor(now.getTime() / 60000)}`,
      workflowRef: `VERIFY-${caller.uid.slice(0, 12)}`,
      actorUid: caller.uid,
      actorRole: caller.role || 'user',
    });

    return jsonResponse(
      {
        ok: dispatchRes.ok,
        delivered: dispatchRes.delivered,
        status: dispatchRes.status,
        message: dispatchRes.delivered
          ? 'Branded verification email sent successfully.'
          : dispatchRes.message,
      },
      dispatchRes.delivered ? 200 : dispatchRes.httpStatus || 503,
      request,
      env
    );
  }

  // ==========================================================================
  // M3. POST /api/email/send — Authenticated Centralized Transactional Dispatch
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/email/send') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, delivered: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const templateKey = String(body.templateKey || '').trim();
    const toEmail = String(body.to || '').trim().toLowerCase();
    const language = String(body.language || '').trim();
    const variables = body.variables && typeof body.variables === 'object' ? body.variables : {};
    const idempotencyKey = String(body.idempotencyKey || '').trim();
    const workflowRef = String(body.workflowRef || '').trim();

    // Load active staff profile if needed for finance staff authorization
    let staffProfile = null;
    if (!caller.role || !['super_admin', 'admin'].includes(caller.role)) {
      staffProfile = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
    }

    // Unverified callers may ONLY request self-confirmation onboarding emails to their own email
    if (
      !caller.emailVerified &&
      ![
        'candidate_registration_confirmation',
        'vendor_registration_confirmation',
        'corporate_registration_confirmation',
      ].includes(templateKey)
    ) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'EMAIL_NOT_VERIFIED',
          message: 'Verified email address is required before sending this notification.',
        },
        403,
        request,
        env
      );
    }

    const authz = authorizeEmailSendRequest({
      caller,
      staffProfile,
      templateKey,
      toEmail,
    });
    if (!authz.allowed) {
      return jsonResponse(
        { ok: false, delivered: false, status: authz.status, message: authz.message },
        authz.httpStatus || 403,
        request,
        env
      );
    }

    // Strict per-UID rate limiting (Admin 60/15m, Finance 30/15m, Self 5/15m)
    const isAdminCaller = caller.role === 'super_admin' || caller.role === 'admin';
    const isFinanceCaller =
      caller.role === 'finance_executive' ||
      (staffProfile?.status === 'ACTIVE' && staffProfile?.staffRole === 'finance_executive');
    const rateLimitMax = isAdminCaller ? 60 : isFinanceCaller ? 30 : 5;
    const rateLimit = await checkEmailRateLimit({
      firestore,
      scopeKey: `send_uid:${caller.uid}`,
      maxRequests: rateLimitMax,
      windowSeconds: 900,
      now,
    });
    if (!rateLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: rateLimit.retryAfterSeconds,
          message: 'Email rate limit reached. Please wait a few minutes before sending again.',
        },
        429,
        request,
        env
      );
    }

    // Sender identity is strictly locked to the template's authoritative sender alias (prevents spoofing)
    const dispatchRes = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey,
      to: toEmail,
      language,
      senderAlias: null,
      variables,
      idempotencyKey,
      workflowRef,
      actorUid: caller.uid,
      actorRole: caller.role || staffProfile?.staffRole || 'user',
    });

    return jsonResponse(dispatchRes, dispatchRes.httpStatus || (dispatchRes.ok ? 200 : 500), request, env);
  }

  // ==========================================================================
  // N. Stage 3 Admin / Super Admin Careers Management Routes (`/api/admin/careers/*`)
  // ==========================================================================
  if (pathname.startsWith('/api/admin/careers')) {
    const careersAdminResponse = await handleCareersAdminRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      b2Cfg,
      deps,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (careersAdminResponse) return careersAdminResponse;
  }

  // ==========================================================================
  // O. Stage 4 Client Marketplace, Samples, Inquiries & Quotations Routes
  // ==========================================================================
  if (pathname.startsWith('/api/marketplace')) {
    const mktClientRes = await handleMarketplaceClientRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      b2Cfg,
      deps,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (mktClientRes) return mktClientRes;
  }

  if (pathname.startsWith('/api/admin/marketplace')) {
    const mktAdminRes = await handleMarketplaceAdminRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      b2Cfg,
      deps,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (mktAdminRes) return mktAdminRes;
  }

  // ==========================================================================
  // P. Stage 4 Client & Admin Calendly Meetings Routes
  // ==========================================================================
  if (pathname.startsWith('/api/meetings') || pathname.startsWith('/api/admin/meetings')) {
    const meetingsRes = await handleMeetingsRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      deps,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (meetingsRes) return meetingsRes;
  }

  // ==========================================================================
  // Q. Stage 5 Orders, Verified Payments, Paid Entitlements & Secure B2 Downloads
  // ==========================================================================
  if (
    pathname.startsWith('/api/payments') ||
    pathname.startsWith('/api/entitlements') ||
    pathname.startsWith('/api/admin/payments')
  ) {
    const stage5Res = await handleStage5PaymentsAndEntitlementsRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      b2Cfg,
      deps,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (stage5Res) return stage5Res;
  }

  // ==========================================================================
  // R. Stage 6 Candidate Finance, PAN/Bank Verification & Payouts Routes
  // ==========================================================================
  if (
    pathname.startsWith('/api/candidate-finance') ||
    pathname.startsWith('/api/admin/candidate-finance')
  ) {
    const stage6Res = await handleStage6CandidateFinanceRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      deps,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (stage6Res) return stage6Res;
  }

  // ==========================================================================
  // S. Stage 7 Unified Admin Command Center (RBAC, KPIs, Search & Audit Aggregator)
  // ==========================================================================
  if (pathname.startsWith('/api/admin/command-center')) {
    const stage7Res = await handleStage7AdminCommandCenterRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      now,
      jsonResponse,
    });
    if (stage7Res) return stage7Res;
  }

  // ==========================================================================
  // T. Candidate Assignment & Eligibility Engine Routes
  // ==========================================================================
  if (pathname.startsWith('/api/admin/assignment-engine')) {
    const assignEngineRes = await handleAssignmentEngineRoutes({
      method,
      pathname,
      url,
      request,
      env,
      caller,
      firestore,
      now,
      jsonResponse,
      parseBoundedJsonBody,
    });
    if (assignEngineRes) return assignEngineRes;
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

  async scheduled(_controller, env) {
    try {
      const firestore = createFirestoreRestClient({ env });
      if (!firestore.configured) return;
      await runScheduledMeetingReminders({ env, firestore, now: new Date() });
    } catch {
      // Never throw unhandled errors in Worker scheduled triggers
    }
  },
};
