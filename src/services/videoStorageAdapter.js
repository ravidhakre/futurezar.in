/**
 * FutureZar Phase 4 — Cloudflare Worker + Backblaze B2 Private Video Storage Adapter
 *
 * Security & Architecture Invariants:
 * 1. Production backend is Cloudflare Workers (`workers/futurezar-api/`) — NEVER Vercel Serverless.
 * 2. Frontend holds ONLY the public API base URL (`VITE_VIDEO_API_BASE_URL`) — NEVER B2 secrets.
 * 3. NEVER sends video binary data through Cloudflare Workers or Firestore.
 *    Upload flow:
 *      (a) POST {apiBase}/api/b2-presign   -> tiny JSON metadata + Firebase ID Token
 *      (b) PUT  <presigned B2 URL>         -> direct browser -> Private Backblaze B2 Bucket
 *      (c) POST {apiBase}/api/b2-complete  -> Worker runs B2 S3 HEAD verification & commits Firestore
 * 4. Playback uses short-lived signed GET URLs from GET {apiBase}/api/b2-playback/{submissionId}.
 * 5. Fails closed honestly (`STORAGE_NOT_CONFIGURED`) when the Worker URL or server secrets are not configured.
 */

import {
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  formatFileSize,
  parseVideoMimeDetails,
} from './videoRecordingEngine';

export const B2_STORAGE_PROVIDER = 'backblaze_b2';
export const DEFAULT_WORKER_API_BASE_URL = '';
export const DEFAULT_MULTIPART_THRESHOLD_BYTES = 5 * 1024 * 1024; // Files > 5 MB use B2 S3 Multipart Upload
export const DEFAULT_MULTIPART_CONCURRENCY = 3;
export const DEFAULT_MULTIPART_PART_RETRIES = 3;
export const DEFAULT_SIGN_PART_BATCH_SIZE = 10;
export const PART_URL_EXPIRY_SAFETY_BUFFER_MS = 60_000; // Re-sign cached part URL if <= 60s remaining

const MULTIPART_SESSION_STORAGE_PREFIX = 'fz_b2_multipart_session_v1_';

function getSessionStorageSafe() {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore restricted storage contexts
  }
  return null;
}

/**
 * Persists lightweight multipart progress metadata ONLY (never video binaries or signed URLs)
 * so interrupted uploads can resume remaining parts or be cleanly aborted after browser refresh.
 */
export function saveMultipartSessionState(assignmentId, state) {
  const storage = getSessionStorageSafe();
  if (!storage || !assignmentId || !state) return;
  try {
    const safeState = {
      uploadSessionId: String(state.uploadSessionId || ''),
      assignmentId: String(assignmentId),
      objectKey: String(state.objectKey || ''),
      bucket: String(state.bucket || ''),
      fileSizeBytes: Number(state.fileSizeBytes || 0),
      contentType: String(state.contentType || ''),
      partSizeBytes: Number(state.partSizeBytes || 0),
      totalParts: Number(state.totalParts || 0),
      completedParts: Array.isArray(state.completedParts)
        ? state.completedParts.map((p) => ({
            partNumber: Number(p.partNumber),
            etag: String(p.etag || ''),
          }))
        : [],
      expiresAtIso: String(state.expiresAtIso || ''),
      updatedAtIso: new Date().toISOString(),
    };
    storage.setItem(`${MULTIPART_SESSION_STORAGE_PREFIX}${assignmentId}`, JSON.stringify(safeState));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadMultipartSessionState(assignmentId) {
  const storage = getSessionStorageSafe();
  if (!storage || !assignmentId) return null;
  try {
    const raw = storage.getItem(`${MULTIPART_SESSION_STORAGE_PREFIX}${assignmentId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.uploadSessionId || !parsed?.objectKey) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearMultipartSessionState(assignmentId) {
  const storage = getSessionStorageSafe();
  if (!storage || !assignmentId) return;
  try {
    storage.removeItem(`${MULTIPART_SESSION_STORAGE_PREFIX}${assignmentId}`);
  } catch {
    // Ignore
  }
}

export const REQUIRED_B2_INFRASTRUCTURE = [
  'Deploy Cloudflare Worker (workers/futurezar-api) and set public VITE_VIDEO_API_BASE_URL (e.g. https://api.futurezar.ai) before running `npm run build`',
  'Configure Cloudflare Worker secrets via `wrangler secret put`: B2_S3_ENDPOINT, B2_REGION, B2_BUCKET_NAME, B2_KEY_ID, B2_APPLICATION_KEY, FIREBASE_SERVICE_ACCOUNT',
  'Configure Private Backblaze B2 bucket CORS rule allowing PUT & GET from https://futurezar.ai',
];

function sanitizePathSegment(value, fallback = 'unknown') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return cleaned || fallback;
}

/**
 * Deterministic private Backblaze B2 object key preview (authoritative key is generated server-side by Worker).
 */
export function buildB2ObjectKey({
  ownershipType = 'FUTUREZAR_OWNED_DATASET',
  projectId,
  taskId,
  candidateUid,
  submissionId,
  mimeType = 'video/mp4',
}) {
  if (!projectId || !taskId || !candidateUid || !submissionId) {
    throw new Error('projectId, taskId, candidateUid, and submissionId are required to build a B2 object key.');
  }
  const { extension } = parseVideoMimeDetails(mimeType);
  return [
    'datasets',
    sanitizePathSegment(ownershipType, 'FUTUREZAR_OWNED_DATASET'),
    sanitizePathSegment(projectId, 'project'),
    sanitizePathSegment(taskId, 'task'),
    sanitizePathSegment(candidateUid, 'candidate'),
    `${sanitizePathSegment(submissionId, 'submission')}.${extension}`,
  ].join('/');
}

export function resolveVideoApiBaseUrl(explicitBaseUrl) {
  if (explicitBaseUrl !== undefined && explicitBaseUrl !== null) {
    return String(explicitBaseUrl).trim().replace(/\/+$/, '');
  }
  const fromEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_VIDEO_API_BASE_URL || import.meta.env.VITE_CLOUDFLARE_WORKER_URL || ''
      : '';
  return String(fromEnv || DEFAULT_WORKER_API_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
}

/**
 * Streams a video Blob directly from browser -> private Backblaze B2 S3 presigned URL via XHR.
 * Supports real-time progress callbacks, user cancellation (AbortSignal), and expired-URL detection.
 */
function uploadBlobDirectToPresignedUrl({
  uploadUrl,
  blob,
  contentType,
  requiredHeaders = {},
  onProgress,
  signal,
}) {
  return new Promise((resolve, reject) => {
    if (typeof XMLHttpRequest === 'undefined') {
      reject(new Error('XMLHttpRequest is unavailable in this environment.'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    if (contentType) {
      xhr.setRequestHeader('Content-Type', contentType);
    }

    for (const [headerKey, headerValue] of Object.entries(requiredHeaders || {})) {
      if (headerKey.toLowerCase() !== 'content-type' && headerValue) {
        xhr.setRequestHeader(headerKey, String(headerValue));
      }
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && typeof onProgress === 'function') {
        const pct = Math.min(100, Math.round((evt.loaded / evt.total) * 100));
        onProgress({ loadedBytes: evt.loaded, totalBytes: evt.total, percent: pct });
      }
    };

    const handleAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore
      }
      reject(Object.assign(new Error('Video upload was cancelled. Your recording is preserved.'), { code: 'UPLOAD_ABORTED' }));
    };

    if (signal) {
      if (signal.aborted) {
        handleAbort();
        return;
      }
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    xhr.onload = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = (xhr.getResponseHeader('ETag') || '').replace(/"/g, '').trim();
        resolve({ status: xhr.status, etag });
      } else if (xhr.status === 403 && /expired|Request has expired/i.test(xhr.responseText || '')) {
        reject(
          Object.assign(
            new Error('Your upload URL expired before transfer completed. Click Retry Upload to obtain a fresh signed URL.'),
            { code: 'UPLOAD_URL_EXPIRED' }
          )
        );
      } else {
        reject(
          Object.assign(new Error(`Backblaze B2 direct upload rejected with HTTP ${xhr.status}.`), {
            code: 'B2_PUT_FAILED',
          })
        );
      }
    };

    xhr.onerror = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      reject(
        Object.assign(
          new Error('Network or CORS error while uploading directly to Backblaze B2. Verify internet connectivity and retry.'),
          { code: 'NETWORK_ERROR' }
        )
      );
    };

    xhr.send(blob);
  });
}

async function safeParseJsonResponse(resp) {
  const contentType = String(resp?.headers?.get?.('content-type') || '');
  if (!contentType.includes('application/json')) return null;
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

const STORAGE_STATUS_CACHE_TTL_MS = 30 * 1000; // 30s short-lived cache for non-sensitive /api/health metadata
const storageStatusCache = new Map(); // url -> { expiresAtMs, value }
const storageStatusInFlight = new Map(); // url -> Promise

export function clearStorageStatusCache() {
  storageStatusCache.clear();
  storageStatusInFlight.clear();
}

/**
 * Creates the Phase 4 Cloudflare Worker + Backblaze B2 Video Storage & QC Adapter.
 */
export function createBackblazeB2StorageAdapter({
  apiBaseUrl,
  presignEndpoint, // Backwards-compatible override for Phase 3 tests
  fetchImpl: customFetchImpl = null,
  directUploadImpl = uploadBlobDirectToPresignedUrl,
  maxFileSizeBytes = DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  multipartThresholdBytes = DEFAULT_MULTIPART_THRESHOLD_BYTES,
  multipartConcurrency = DEFAULT_MULTIPART_CONCURRENCY,
  partMaxRetries = DEFAULT_MULTIPART_PART_RETRIES,
  retryBaseDelayMs = 600,
  nowMs = () => Date.now(),
} = {}) {
  const isCustomFetch = typeof customFetchImpl === 'function';
  const fetchImpl = isCustomFetch
    ? customFetchImpl
    : typeof fetch === 'function'
      ? fetch.bind(globalThis)
      : null;
  const baseUrl = resolveVideoApiBaseUrl(apiBaseUrl);
  const endpoints = {
    health: baseUrl ? `${baseUrl}/api/health` : '',
    uploadPolicy: baseUrl ? `${baseUrl}/api/upload-policy` : '',
    presign: presignEndpoint || (baseUrl ? `${baseUrl}/api/b2-presign` : ''),
    complete: baseUrl ? `${baseUrl}/api/b2-complete` : '',
    multipartInit: baseUrl ? `${baseUrl}/api/b2-multipart/init` : '',
    multipartSignPart: baseUrl ? `${baseUrl}/api/b2-multipart/sign-part` : '',
    multipartComplete: baseUrl ? `${baseUrl}/api/b2-multipart/complete` : '',
    multipartAbort: baseUrl ? `${baseUrl}/api/b2-multipart/abort` : '',
    playback: (submissionId) =>
      baseUrl ? `${baseUrl}/api/b2-playback/${encodeURIComponent(submissionId)}` : '',
    download: (submissionId, ownershipType = '') => {
      if (!baseUrl) return '';
      const q = ownershipType ? `?ownershipType=${encodeURIComponent(ownershipType)}` : '';
      return `${baseUrl}/api/b2-download/${encodeURIComponent(submissionId)}${q}`;
    },
    exportLinks: baseUrl ? `${baseUrl}/api/b2-export-links` : '',
    qc: (submissionId, action) =>
      baseUrl ? `${baseUrl}/api/qc/${encodeURIComponent(submissionId)}/${action}` : '',
    candidateAppeal: (assignmentId) =>
      baseUrl ? `${baseUrl}/api/candidate/tasks/${encodeURIComponent(assignmentId)}/appeal` : '',
  };

  function unconfiguredResponse(customMessage) {
    return {
      ok: false,
      configured: false,
      uploaded: false,
      provider: B2_STORAGE_PROVIDER,
      status: 'STORAGE_NOT_CONFIGURED',
      message:
        customMessage ||
        'Cloudflare Worker Video API (VITE_VIDEO_API_BASE_URL) is not configured yet. Recording, preview, and validation work locally; permanent Backblaze B2 upload requires deploying workers/futurezar-api.',
      missingInfrastructure: REQUIRED_B2_INFRASTRUCTURE,
    };
  }

  return {
    provider: B2_STORAGE_PROVIDER,
    apiBaseUrl: baseUrl,
    presignEndpoint: endpoints.presign,
    endpoints,

    /**
     * Checks Cloudflare Worker health, Firebase verification readiness, and B2 configuration status.
     * Uses a 30s in-memory cache + in-flight deduplication for default browser fetch calls so
     * Instructions -> Recorder or QC -> Library navigation avoids redundant /api/health round-trips.
     */
    async checkStatus({ forceRefresh = false } = {}) {
      const targetUrl = endpoints.health || endpoints.presign;
      if (!targetUrl || !fetchImpl) {
        return unconfiguredResponse();
      }

      const useSharedCache = !isCustomFetch && !forceRefresh;
      if (useSharedCache) {
        const cached = storageStatusCache.get(targetUrl);
        if (cached && cached.expiresAtMs > nowMs()) {
          return cached.value;
        }
        const pending = storageStatusInFlight.get(targetUrl);
        if (pending) {
          return pending;
        }
      }

      const runCheck = async () => {
        try {
          const resp = await fetchImpl(targetUrl, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          });
          const data = await safeParseJsonResponse(resp);
          if (!data) {
            return unconfiguredResponse(
              'Cloudflare Worker API did not return JSON health metadata. Verify VITE_VIDEO_API_BASE_URL.'
            );
          }

          const policyLoaded = data.uploadPolicyLoaded !== false;
          const resolvedMaxBytes = Number(data.maxFileSizeBytes);
          const activeMaxFileSizeBytes =
            policyLoaded && Number.isFinite(resolvedMaxBytes) && resolvedMaxBytes > 0
              ? resolvedMaxBytes
              : policyLoaded
                ? maxFileSizeBytes
                : 0;
          const isReady = Boolean(
            policyLoaded && (data.configured ?? (data.b2Configured && data.firebaseConfigured))
          );
          const result = {
            ok: true,
            configured: isReady,
            provider: data.provider || B2_STORAGE_PROVIDER,
            backend: data.backend || 'cloudflare_workers',
            b2Configured: Boolean(data.b2Configured ?? data.configured),
            firebaseConfigured: Boolean(data.firebaseConfigured ?? data.configured),
            bucketConfigured: Boolean(data.bucketConfigured),
            uploadPolicyLoaded: policyLoaded,
            uploadPolicySource: data.uploadPolicySource || '',
            uploadPolicyUpdatedAtIso: data.uploadPolicyUpdatedAtIso || '',
            maxFileSizeBytes: activeMaxFileSizeBytes,
            maxVideoFileSizeGb:
              activeMaxFileSizeBytes > 0
                ? Number((activeMaxFileSizeBytes / (1024 * 1024 * 1024)).toFixed(3))
                : 0,
            minDurationSeconds: Number(data.minDurationSeconds || 60),
            status: !policyLoaded
              ? data.status || 'UPLOAD_POLICY_UNAVAILABLE'
              : isReady
                ? 'READY'
                : 'STORAGE_NOT_CONFIGURED',
            message:
              data.message ||
              (isReady
                ? 'Cloudflare Worker API and Private Backblaze B2 storage are online.'
                : 'Cloudflare Worker secrets for Backblaze B2 / Firebase are not configured yet.'),
            missingInfrastructure:
              data.missingConfiguration?.length > 0
                ? data.missingConfiguration
                : isReady
                  ? []
                  : REQUIRED_B2_INFRASTRUCTURE,
          };
          if (useSharedCache && result.configured && result.uploadPolicyLoaded) {
            storageStatusCache.set(targetUrl, {
              expiresAtMs: nowMs() + STORAGE_STATUS_CACHE_TTL_MS,
              value: result,
            });
          }
          return result;
        } catch {
          return unconfiguredResponse(
            'Unable to reach Cloudflare Worker API. Permanent Backblaze B2 upload is currently unavailable.'
          );
        } finally {
          if (useSharedCache) {
            storageStatusInFlight.delete(targetUrl);
          }
        }
      };

      const promise = runCheck();
      if (useSharedCache) {
        storageStatusInFlight.set(targetUrl, promise);
      }
      return promise;
    },

    /**
     * Step 1 of upload: Request upload session + short-lived B2 presigned PUT URL (JSON-only metadata).
     */
    async createUploadSession({ metadata, fileSizeBytes, idToken, signal }) {
      if (!endpoints.presign || !fetchImpl) return unconfiguredResponse();
      if (!idToken) {
        return {
          ok: false,
          status: 'UNAUTHENTICATED',
          message: 'Firebase Authentication token is required.',
        };
      }

      try {
        const resp = await fetchImpl(endpoints.presign, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            assignmentId: metadata.assignmentId,
            projectId: metadata.projectId,
            taskId: metadata.taskId,
            ownershipType: metadata.ownershipType,
            contentType: metadata.mimeType || 'video/webm',
            fileSizeBytes,
            durationSec: metadata.durationSec,
            ...(metadata.reservationId ? { reservationId: metadata.reservationId } : {}),
          }),
          signal,
        });

        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok || !data.uploadUrl) {
          return {
            ok: false,
            status: data.status || 'STORAGE_NOT_CONFIGURED',
            message: data.message || 'Unable to create Backblaze B2 upload session.',
            missingInfrastructure: data.missingConfiguration || REQUIRED_B2_INFRASTRUCTURE,
          };
        }

        return {
          ok: true,
          uploadSessionId: data.uploadSessionId || '',
          submissionId: data.submissionId || metadata.assignmentId,
          bucket: data.bucket || 'private-b2-bucket',
          objectKey: data.objectKey,
          contentType: data.contentType || metadata.mimeType,
          uploadUrl: data.uploadUrl,
          requiredHeaders: data.requiredHeaders || {},
          expiresInSeconds: data.expiresInSeconds || 900,
          expiresAtIso: data.expiresAtIso || '',
        };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: false, status: 'UPLOAD_ABORTED', message: 'Upload cancelled.' };
        }
        return unconfiguredResponse(
          'Unable to reach Cloudflare Worker to prepare upload session. Your recording is preserved.'
        );
      }
    },

    /**
     * Step 3 of upload: Ask Cloudflare Worker to verify B2 object via HEAD & atomically commit Firestore.
     */
    async completeUpload({
      uploadSessionId,
      assignmentId,
      objectKey,
      recording,
      candidateNotes = '',
      idToken,
      signal,
    }) {
      if (!endpoints.complete || !fetchImpl) {
        return { ok: false, verified: false, status: 'COMPLETE_ENDPOINT_UNAVAILABLE' };
      }

      try {
        const resp = await fetchImpl(endpoints.complete, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            uploadSessionId,
            assignmentId,
            objectKey,
            mimeType: recording?.mimeType || recording?.blob?.type || 'video/webm',
            codec: recording?.codec || '',
            durationSec: recording?.metadataDurationSec || recording?.durationSec || 1,
            width: recording?.width || 0,
            height: recording?.height || 0,
            hasAudio: Boolean(recording?.hasAudio),
            cameraFacingMode: recording?.cameraFacingMode || 'unknown',
            recordedAtClientIso: recording?.recordedAtClientIso || new Date().toISOString(),
            candidateNotes: String(candidateNotes || '').trim().slice(0, 500),
            attemptSummary: recording?.attemptSummary || null,
            qualityReport: recording?.qualityReport || null,
          }),
          signal,
        });

        const data = await safeParseJsonResponse(resp);
        if (!data) {
          return {
            ok: false,
            verified: false,
            status: 'COMPLETION_VERIFICATION_FAILED',
            message: 'Cloudflare Worker completion endpoint did not return a valid verification response.',
          };
        }
        if (!resp.ok || !data.ok) {
          return {
            ok: false,
            verified: false,
            status: data.status || 'COMPLETION_VERIFICATION_FAILED',
            message: data.message || 'Server-side B2 upload verification failed.',
          };
        }

        return {
          ok: true,
          verified: true,
          submitted: true,
          status: data.status || 'SUBMITTED',
          submissionId: data.submissionId || assignmentId,
          qcStatus: data.qcStatus || 'PENDING_QC',
          canContinueRecording: Boolean(data.canContinueRecording),
          capacity: data.capacity || null,
          metadata: data.metadata || null,
          message: data.message || 'Upload verified in Backblaze B2 and submitted for QC.',
        };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: false, verified: false, status: 'UPLOAD_ABORTED', message: 'Verification cancelled.' };
        }
        return {
          ok: false,
          verified: false,
          status: 'VERIFICATION_NETWORK_ERROR',
          message: 'Network error while verifying uploaded video with Cloudflare Worker. You can retry safely.',
        };
      }
    },

    /**
     * Multipart Step 1: Initiate a Backblaze B2 S3 multipart upload session (supports configured limit, 10 GB default up to 10 TB B2 ceiling).
     */
    async initMultipartUpload({ metadata, fileSizeBytes, preferredPartSizeBytes, idToken, signal }) {
      if (!endpoints.multipartInit || !fetchImpl) return unconfiguredResponse();
      if (!idToken) {
        return { ok: false, status: 'UNAUTHENTICATED', message: 'Firebase Authentication token is required.' };
      }

      try {
        const resp = await fetchImpl(endpoints.multipartInit, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            assignmentId: metadata.assignmentId,
            projectId: metadata.projectId,
            taskId: metadata.taskId,
            ownershipType: metadata.ownershipType,
            contentType: metadata.mimeType || 'video/mp4',
            fileSizeBytes,
            durationSec: metadata.durationSec,
            ...(metadata.reservationId ? { reservationId: metadata.reservationId } : {}),
            ...(preferredPartSizeBytes ? { preferredPartSizeBytes } : {}),
          }),
          signal,
        });

        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok || !data.uploadSessionId) {
          return {
            ok: false,
            status: data.status || 'MULTIPART_INIT_FAILED',
            message: data.message || 'Unable to initiate Backblaze B2 multipart upload.',
            missingInfrastructure: data.missingConfiguration || REQUIRED_B2_INFRASTRUCTURE,
          };
        }

        return {
          ok: true,
          uploadMode: 'MULTIPART',
          uploadSessionId: data.uploadSessionId,
          submissionId: data.submissionId || metadata.assignmentId,
          bucket: data.bucket || 'private-b2-bucket',
          objectKey: data.objectKey,
          contentType: data.contentType || metadata.mimeType,
          partSizeBytes: Number(data.partSizeBytes),
          totalParts: Number(data.totalParts),
          expiresAtIso: data.expiresAtIso || '',
        };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: false, status: 'UPLOAD_ABORTED', message: 'Upload cancelled.' };
        }
        return unconfiguredResponse(
          'Unable to reach Cloudflare Worker to initiate multipart upload. Your recording is preserved.'
        );
      }
    },

    /**
     * Multipart Step 2: Request short-lived presigned PUT URLs for one or more parts.
     */
    async signMultipartParts({ uploadSessionId, partNumbers = [], idToken, signal }) {
      if (!endpoints.multipartSignPart || !fetchImpl) return unconfiguredResponse();
      if (!idToken) {
        return { ok: false, status: 'UNAUTHENTICATED', message: 'Firebase Authentication token is required.' };
      }

      try {
        const resp = await fetchImpl(endpoints.multipartSignPart, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ uploadSessionId, partNumbers }),
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok || !Array.isArray(data.parts)) {
          return {
            ok: false,
            status: data.status || 'SIGN_PART_FAILED',
            message: data.message || 'Unable to sign multipart upload URLs.',
          };
        }
        return { ok: true, uploadSessionId: data.uploadSessionId, parts: data.parts };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: false, status: 'UPLOAD_ABORTED', message: 'Upload cancelled.' };
        }
        return {
          ok: false,
          status: 'NETWORK_ERROR',
          message: 'Network error while requesting part upload URLs. You can retry without restarting.',
        };
      }
    },

    /**
     * Multipart Step 4: Ask Cloudflare Worker to assemble parts on B2, verify via HEAD, & commit Firestore.
     */
    async completeMultipartUpload({
      uploadSessionId,
      assignmentId,
      objectKey,
      parts = [],
      recording,
      candidateNotes = '',
      idToken,
      signal,
    }) {
      if (!endpoints.multipartComplete || !fetchImpl) {
        return { ok: false, verified: false, status: 'COMPLETE_ENDPOINT_UNAVAILABLE' };
      }

      try {
        const resp = await fetchImpl(endpoints.multipartComplete, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            uploadSessionId,
            assignmentId,
            objectKey,
            parts,
            mimeType: recording?.mimeType || recording?.blob?.type || 'video/mp4',
            codec: recording?.codec || '',
            durationSec: recording?.metadataDurationSec || recording?.durationSec || 1,
            width: recording?.width || 0,
            height: recording?.height || 0,
            hasAudio: Boolean(recording?.hasAudio),
            cameraFacingMode: recording?.cameraFacingMode || 'unknown',
            recordedAtClientIso: recording?.recordedAtClientIso || new Date().toISOString(),
            candidateNotes: String(candidateNotes || '').trim().slice(0, 500),
            attemptSummary: recording?.attemptSummary || null,
            qualityReport: recording?.qualityReport || null,
          }),
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) {
          return {
            ok: false,
            verified: false,
            status: 'COMPLETION_VERIFICATION_FAILED',
            message: 'Cloudflare Worker multipart completion endpoint did not return a valid JSON response.',
          };
        }
        if (!resp.ok || !data.ok) {
          return {
            ok: false,
            verified: false,
            status: data.status || 'COMPLETION_VERIFICATION_FAILED',
            message: data.message || 'Server-side multipart assembly/verification failed.',
          };
        }
        return {
          ok: true,
          verified: true,
          submitted: true,
          uploadMode: 'MULTIPART',
          status: data.status || 'SUBMITTED',
          submissionId: data.submissionId || assignmentId,
          qcStatus: data.qcStatus || 'PENDING_QC',
          canContinueRecording: Boolean(data.canContinueRecording),
          capacity: data.capacity || null,
          metadata: data.metadata || null,
          message: data.message || 'Multipart video verified in Backblaze B2 and submitted for QC.',
        };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: false, verified: false, status: 'UPLOAD_ABORTED', message: 'Verification cancelled.' };
        }
        return {
          ok: false,
          verified: false,
          status: 'VERIFICATION_NETWORK_ERROR',
          message: 'Network error while finalizing multipart upload. Already-uploaded parts are preserved for retry.',
        };
      }
    },

    /**
     * Aborts an incomplete multipart upload on Backblaze B2 and clears local session progress.
     */
    async abortMultipartUpload({ uploadSessionId, assignmentId = '', idToken, signal }) {
      if (assignmentId) clearMultipartSessionState(assignmentId);
      if (!endpoints.multipartAbort || !fetchImpl || !uploadSessionId || !idToken) {
        return { ok: false, status: 'ABORT_UNAVAILABLE', message: 'Unable to contact Worker abort endpoint.' };
      }

      try {
        const resp = await fetchImpl(endpoints.multipartAbort, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ uploadSessionId }),
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!resp.ok || !data?.ok) {
          return {
            ok: false,
            status: data?.status || 'ABORT_FAILED',
            message: data?.message || 'Unable to abort incomplete multipart upload.',
          };
        }
        return { ok: true, status: 'ABORTED', uploadSessionId };
      } catch {
        return { ok: false, status: 'NETWORK_ERROR', message: 'Network error while aborting multipart upload.' };
      }
    },

    /**
     * Full orchestrated upload:
     * - Enforces the central configurable technical upload ceiling (10 GB default, up to 10 TB B2 ceiling) consistently.
     * - Automatically uses Backblaze B2 S3 Multipart Upload with per-part retry & resumable part tracking
     *   for files > `multipartThresholdBytes` (default 5 MB), keeping memory usage bounded via `blob.slice()`.
     * - Falls back cleanly to single PUT for small files (<= 5 MB) or isolated presignEndpoint test overrides.
     */
    async uploadVideo({
      blob,
      metadata,
      recording,
      candidateNotes = '',
      idToken,
      getIdToken,
      onProgress,
      onStageChange,
      signal,
      preferredPartSizeBytes,
      maxFileSizeBytes: overrideMaxFileSizeBytes,
    }) {
      const effectiveMaxFileSizeBytes =
        overrideMaxFileSizeBytes !== undefined ? Number(overrideMaxFileSizeBytes) : maxFileSizeBytes;
      if (!Number.isFinite(effectiveMaxFileSizeBytes) || effectiveMaxFileSizeBytes <= 0) {
        return {
          ok: false,
          uploaded: false,
          status: 'UPLOAD_POLICY_UNAVAILABLE',
          message:
            'Authoritative Video Upload Configuration could not be loaded or validated. Uploads are blocked fail-closed.',
        };
      }
      if (!blob || !(blob.size > 0)) {
        return {
          ok: false,
          uploaded: false,
          status: 'INVALID_RECORDING',
          message: 'Recorded video blob is missing or empty.',
        };
      }
      if (blob.size > effectiveMaxFileSizeBytes) {
        return {
          ok: false,
          uploaded: false,
          status: 'FILE_TOO_LARGE',
          maxFileSizeBytes: effectiveMaxFileSizeBytes,
          message: `Video file (${formatFileSize(blob.size)}) exceeds the active configured upload limit of ${formatFileSize(effectiveMaxFileSizeBytes)}.`,
        };
      }

      const resolveAuthToken = async () => {
        if (typeof getIdToken === 'function') {
          try {
            const fresh = await getIdToken();
            if (!fresh || typeof fresh !== 'string') {
              throw new Error('Empty Firebase ID token returned during refresh.');
            }
            return fresh;
          } catch {
            throw Object.assign(
              new Error(
                'Your authentication session could not be refreshed. Please sign in again and click Retry Upload — completed parts remain preserved.'
              ),
              { code: 'TOKEN_REFRESH_FAILED' }
            );
          }
        }
        if (idToken && typeof idToken === 'string') {
          return idToken;
        }
        throw Object.assign(
          new Error('Firebase Authentication token is required to request a secure Backblaze B2 upload URL.'),
          { code: 'UNAUTHENTICATED' }
        );
      };

      let initialToken;
      try {
        initialToken = await resolveAuthToken();
      } catch (err) {
        return {
          ok: false,
          uploaded: false,
          status: err?.code || 'UNAUTHENTICATED',
          message: err?.message || 'Firebase Authentication token is required.',
        };
      }

      const useMultipart =
        !presignEndpoint &&
        Boolean(endpoints.multipartInit && endpoints.multipartSignPart && endpoints.multipartComplete) &&
        blob.size > multipartThresholdBytes;

      if (useMultipart) {
        onStageChange?.('preparing');

        // 1. Reuse a still-valid resumable multipart session for the exact same file if retrying after failure
        const existingSaved = loadMultipartSessionState(metadata.assignmentId);
        const currentTimeMs = nowMs();
        const savedExpiryMs = Date.parse(String(existingSaved?.expiresAtIso || ''));
        const baseMime = String(metadata.mimeType || blob.type || 'video/mp4')
          .split(';')[0]
          .trim()
          .toLowerCase();

        let sessionState = null;
        if (
          existingSaved &&
          existingSaved.fileSizeBytes === blob.size &&
          existingSaved.contentType === baseMime &&
          Number.isFinite(savedExpiryMs) &&
          savedExpiryMs > currentTimeMs + PART_URL_EXPIRY_SAFETY_BUFFER_MS &&
          existingSaved.totalParts > 0 &&
          existingSaved.partSizeBytes > 0
        ) {
          sessionState = {
            ...existingSaved,
            completedParts: Array.isArray(existingSaved.completedParts)
              ? [...existingSaved.completedParts]
              : [],
          };
        } else {
          // Best-effort abort of any previous replaced incomplete session (never blocks new upload; server blocks aborting completed sessions)
          if (existingSaved?.uploadSessionId) {
            try {
              await this.abortMultipartUpload({
                uploadSessionId: existingSaved.uploadSessionId,
                assignmentId: metadata.assignmentId,
                idToken: initialToken,
                signal,
              });
            } catch {
              clearMultipartSessionState(metadata.assignmentId);
            }
          }

          const initRes = await this.initMultipartUpload({
            metadata,
            fileSizeBytes: blob.size,
            preferredPartSizeBytes,
            idToken: initialToken,
            signal,
          });
          if (!initRes.ok) {
            return {
              ok: false,
              uploaded: false,
              status: initRes.status,
              provider: B2_STORAGE_PROVIDER,
              message: initRes.message,
              missingInfrastructure: initRes.missingInfrastructure,
            };
          }
          sessionState = {
            uploadSessionId: initRes.uploadSessionId,
            assignmentId: metadata.assignmentId,
            bucket: initRes.bucket,
            objectKey: initRes.objectKey,
            fileSizeBytes: blob.size,
            contentType: String(initRes.contentType || baseMime).split(';')[0].trim().toLowerCase(),
            partSizeBytes: initRes.partSizeBytes,
            totalParts: initRes.totalParts,
            completedParts: [],
            expiresAtIso: initRes.expiresAtIso,
          };
          saveMultipartSessionState(metadata.assignmentId, sessionState);
        }

        // 2. Upload only missing parts directly to Backblaze B2 with per-part retry,
        //    proactive expiry check on cached URLs (60s buffer), and fresh Firebase ID tokens
        onStageChange?.('uploading');
        const completedMap = new Map(
          sessionState.completedParts.map((p) => [Number(p.partNumber), String(p.etag)])
        );
        const inFlightBytes = new Map();
        const getPartRange = (partNum) => {
          const start = (partNum - 1) * sessionState.partSizeBytes;
          const end = Math.min(blob.size, start + sessionState.partSizeBytes);
          return { start, end, length: Math.max(0, end - start) };
        };

        const emitMultipartProgress = (extra = {}) => {
          let completedBytes = 0;
          for (const partNum of completedMap.keys()) {
            completedBytes += getPartRange(partNum).length;
          }
          let activeBytes = 0;
          for (const [partNum, loaded] of inFlightBytes.entries()) {
            if (!completedMap.has(partNum)) activeBytes += loaded;
          }
          const loadedBytes = Math.min(blob.size, completedBytes + activeBytes);
          const percent = Math.min(100, Math.round((loadedBytes / Math.max(1, blob.size)) * 100));
          onProgress?.({
            loadedBytes,
            totalBytes: blob.size,
            percent,
            uploadMode: 'MULTIPART',
            completedPartsCount: completedMap.size,
            totalParts: sessionState.totalParts,
            uploadSessionId: sessionState.uploadSessionId,
            ...extra,
          });
        };

        emitMultipartProgress();

        const missingPartNumbers = [];
        for (let p = 1; p <= sessionState.totalParts; p += 1) {
          if (!completedMap.has(p)) missingPartNumbers.push(p);
        }

        // Cache { uploadUrl, expiresAtMs } in memory ONLY (never persisted to sessionStorage)
        const signedUrlMap = new Map();
        const isCachedUrlFresh = (entry) =>
          Boolean(
            entry?.uploadUrl &&
              Number.isFinite(entry.expiresAtMs) &&
              entry.expiresAtMs > nowMs() + PART_URL_EXPIRY_SAFETY_BUFFER_MS
          );

        const ensureSignedUrls = async (partNums) => {
          const toFetch = partNums.filter((n) => !isCachedUrlFresh(signedUrlMap.get(n)));
          for (let i = 0; i < toFetch.length; i += DEFAULT_SIGN_PART_BATCH_SIZE) {
            const batch = toFetch.slice(i, i + DEFAULT_SIGN_PART_BATCH_SIZE);
            const freshToken = await resolveAuthToken();
            const signRes = await this.signMultipartParts({
              uploadSessionId: sessionState.uploadSessionId,
              partNumbers: batch,
              idToken: freshToken,
              signal,
            });
            if (!signRes.ok) {
              throw Object.assign(new Error(signRes.message || 'Failed to sign upload parts.'), {
                code: signRes.status || 'SIGN_PART_FAILED',
              });
            }
            for (const item of signRes.parts) {
              const parsedExp = Date.parse(String(item.expiresAtIso || ''));
              const fallbackExp = nowMs() + Math.max(60, Number(item.expiresInSeconds || 900)) * 1000;
              signedUrlMap.set(Number(item.partNumber), {
                uploadUrl: item.uploadUrl,
                expiresAtMs: Number.isFinite(parsedExp) ? parsedExp : fallbackExp,
              });
            }
          }
        };

        const uploadSinglePartWithRetry = async (partNumber) => {
          const { start, end } = getPartRange(partNumber);
          const slice = blob.slice(start, end);
          let lastErr = null;

          for (let attempt = 0; attempt <= partMaxRetries; attempt += 1) {
            if (signal?.aborted) {
              throw Object.assign(new Error('Video upload was cancelled. Already-uploaded parts are preserved.'), {
                code: 'UPLOAD_ABORTED',
              });
            }

            if (!isCachedUrlFresh(signedUrlMap.get(partNumber))) {
              signedUrlMap.delete(partNumber);
              await ensureSignedUrls([partNumber]);
            }
            const partUrl = signedUrlMap.get(partNumber)?.uploadUrl;

            try {
              const putRes = await directUploadImpl({
                uploadUrl: partUrl,
                blob: slice,
                contentType: '', // S3 UploadPart signs host only — no Content-Type mismatch
                requiredHeaders: {},
                onProgress: ({ loadedBytes }) => {
                  inFlightBytes.set(partNumber, loadedBytes);
                  emitMultipartProgress({ activePartNumber: partNumber });
                },
                signal,
              });

              const etag = String(putRes?.etag || '').replace(/^"+|"+$/g, '').trim();
              if (!etag) {
                throw Object.assign(
                  new Error(
                    `Backblaze B2 did not return an ETag header for part #${partNumber}. Verify B2 bucket CORS exposes the "ETag" header.`
                  ),
                  { code: 'MISSING_PART_ETAG' }
                );
              }

              completedMap.set(partNumber, etag);
              inFlightBytes.delete(partNumber);
              sessionState.completedParts = Array.from(completedMap.entries())
                .map(([num, tag]) => ({ partNumber: num, etag: tag }))
                .sort((a, b) => a.partNumber - b.partNumber);
              saveMultipartSessionState(metadata.assignmentId, sessionState);
              emitMultipartProgress({ completedPartNumber: partNumber });
              return;
            } catch (err) {
              lastErr = err;
              inFlightBytes.delete(partNumber);
              if (
                err?.code === 'UPLOAD_ABORTED' ||
                err?.code === 'MISSING_PART_ETAG' ||
                err?.code === 'TOKEN_REFRESH_FAILED' ||
                err?.code === 'UPLOAD_SESSION_EXPIRED' ||
                err?.code === 'UPLOAD_SESSION_ABORTED' ||
                signal?.aborted
              ) {
                throw err;
              }
              // Force a fresh presigned part URL on expiry or transient failure before retrying
              signedUrlMap.delete(partNumber);
              if (attempt < partMaxRetries) {
                emitMultipartProgress({ retryingPartNumber: partNumber, retryAttempt: attempt + 1 });
                if (retryBaseDelayMs > 0) {
                  await new Promise((r) => setTimeout(r, retryBaseDelayMs * (attempt + 1)));
                }
              }
            }
          }

          throw lastErr || new Error(`Failed uploading part #${partNumber} after retries.`);
        };

        try {
          if (missingPartNumbers.length > 0) {
            await ensureSignedUrls(missingPartNumbers.slice(0, DEFAULT_SIGN_PART_BATCH_SIZE));
          }
          let cursor = 0;
          const workerCount = Math.max(1, Math.min(multipartConcurrency, missingPartNumbers.length || 1));
          let firstFatalError = null;

          const workers = Array.from({ length: workerCount }, async () => {
            while (cursor < missingPartNumbers.length && !firstFatalError) {
              const partNumber = missingPartNumbers[cursor];
              cursor += 1;
              try {
                await uploadSinglePartWithRetry(partNumber);
              } catch (err) {
                firstFatalError = err;
                break;
              }
            }
          });
          await Promise.all(workers);

          if (firstFatalError) {
            throw firstFatalError;
          }
        } catch (err) {
          const isTerminalSession =
            err?.code === 'UPLOAD_SESSION_EXPIRED' || err?.code === 'UPLOAD_SESSION_ABORTED';
          if (isTerminalSession) {
            clearMultipartSessionState(metadata.assignmentId);
          }
          return {
            ok: false,
            uploaded: false,
            uploadMode: 'MULTIPART',
            recoverable: !isTerminalSession,
            uploadSessionId: sessionState.uploadSessionId,
            completedPartsCount: completedMap.size,
            totalParts: sessionState.totalParts,
            status: err?.code || 'MULTIPART_PART_FAILED',
            provider: B2_STORAGE_PROVIDER,
            objectKey: sessionState.objectKey,
            message:
              err?.message ||
              `Multipart upload paused after ${completedMap.size} of ${sessionState.totalParts} parts. Click Retry to resume remaining parts without restarting.`,
          };
        }

        // 3. Complete multipart upload via Worker using a fresh Firebase ID token
        onStageChange?.('verifying');
        let completeToken;
        try {
          completeToken = await resolveAuthToken();
        } catch (err) {
          return {
            ok: false,
            uploaded: false,
            serverVerified: false,
            uploadMode: 'MULTIPART',
            recoverable: true,
            uploadSessionId: sessionState.uploadSessionId,
            completedPartsCount: completedMap.size,
            totalParts: sessionState.totalParts,
            status: err?.code || 'TOKEN_REFRESH_FAILED',
            provider: B2_STORAGE_PROVIDER,
            objectKey: sessionState.objectKey,
            message: err?.message || 'Unable to refresh authentication token before completing upload.',
          };
        }

        const orderedParts = Array.from(completedMap.entries())
          .map(([partNumber, etag]) => ({ partNumber, etag }))
          .sort((a, b) => a.partNumber - b.partNumber);

        const completion = await this.completeMultipartUpload({
          uploadSessionId: sessionState.uploadSessionId,
          assignmentId: metadata.assignmentId,
          objectKey: sessionState.objectKey,
          parts: orderedParts,
          recording: recording || { blob, mimeType: metadata.mimeType, durationSec: metadata.durationSec },
          candidateNotes,
          idToken: completeToken,
          signal,
        });

        if (!completion.ok || !completion.verified) {
          const isTerminalSession =
            completion.status === 'UPLOAD_SESSION_EXPIRED' ||
            completion.status === 'UPLOAD_SESSION_ABORTED';
          if (isTerminalSession) {
            clearMultipartSessionState(metadata.assignmentId);
          }
          return {
            ok: false,
            uploaded: false,
            serverVerified: false,
            uploadMode: 'MULTIPART',
            recoverable: !isTerminalSession,
            uploadSessionId: sessionState.uploadSessionId,
            completedPartsCount: completedMap.size,
            totalParts: sessionState.totalParts,
            status: completion.status || 'B2_VERIFICATION_FAILED',
            provider: B2_STORAGE_PROVIDER,
            objectKey: sessionState.objectKey,
            message:
              completion.message ||
              (isTerminalSession
                ? 'This multipart upload session expired or was aborted. Click Retry Upload to start a fresh session.'
                : 'Multipart completion verification failed. Uploaded parts are preserved so you can retry completion.'),
          };
        }

        clearMultipartSessionState(metadata.assignmentId);
        onStageChange?.('completed');
        return {
          ok: true,
          uploaded: true,
          serverVerified: true,
          submitted: true,
          uploadMode: 'MULTIPART',
          status: 'SUBMITTED',
          provider: B2_STORAGE_PROVIDER,
          bucket: sessionState.bucket,
          objectKey: sessionState.objectKey,
          submissionId: completion.submissionId,
          canContinueRecording: Boolean(completion.canContinueRecording),
          capacity: completion.capacity || null,
          metadata: completion.metadata,
          message: completion.message,
        };
      }

      // Single-PUT Path (files <= 5 MB or explicit presignEndpoint override)
      // Stage 1: Preparing Upload
      onStageChange?.('preparing');
      const session = await this.createUploadSession({
        metadata,
        fileSizeBytes: blob.size,
        idToken: initialToken,
        signal,
      });

      if (!session.ok) {
        return {
          ok: false,
          uploaded: false,
          status: session.status,
          provider: B2_STORAGE_PROVIDER,
          message: session.message,
          missingInfrastructure: session.missingInfrastructure,
        };
      }

      // Stage 2: Direct Browser -> Private Backblaze B2 PUT Upload
      onStageChange?.('uploading');
      let putResult;
      try {
        putResult = await directUploadImpl({
          uploadUrl: session.uploadUrl,
          blob,
          contentType: session.contentType || metadata.mimeType || blob.type,
          requiredHeaders: session.requiredHeaders || {},
          onProgress,
          signal,
        });
      } catch (err) {
        return {
          ok: false,
          uploaded: false,
          status: err?.code || 'UPLOAD_FAILED',
          provider: B2_STORAGE_PROVIDER,
          objectKey: session.objectKey,
          message:
            err?.message ||
            'Direct upload to Backblaze B2 failed. Your recording is preserved so you can retry.',
        };
      }

      // Stage 3: Server-Side B2 HEAD Verification & Atomic Firestore Commit (when Worker complete endpoint exists)
      if (endpoints.complete && session.uploadSessionId) {
        onStageChange?.('verifying');
        let completeToken;
        try {
          completeToken = await resolveAuthToken();
        } catch (err) {
          return {
            ok: false,
            uploaded: false,
            serverVerified: false,
            status: err?.code || 'TOKEN_REFRESH_FAILED',
            provider: B2_STORAGE_PROVIDER,
            objectKey: session.objectKey,
            message: err?.message || 'Unable to refresh authentication token before verifying upload.',
          };
        }
        const completion = await this.completeUpload({
          uploadSessionId: session.uploadSessionId,
          assignmentId: metadata.assignmentId,
          objectKey: session.objectKey,
          recording: recording || { blob, mimeType: metadata.mimeType, durationSec: metadata.durationSec },
          candidateNotes,
          idToken: completeToken,
          signal,
        });

        if (!completion.ok || !completion.verified) {
          return {
            ok: false,
            uploaded: false,
            serverVerified: false,
            status: completion.status || 'B2_VERIFICATION_FAILED',
            provider: B2_STORAGE_PROVIDER,
            objectKey: session.objectKey,
            message:
              completion.message ||
              'Backblaze B2 object verification failed. Your recording was not marked submitted.',
          };
        }

        onStageChange?.('completed');
        return {
          ok: true,
          uploaded: true,
          serverVerified: true,
          submitted: true,
          status: 'SUBMITTED',
          provider: B2_STORAGE_PROVIDER,
          bucket: session.bucket,
          objectKey: session.objectKey,
          etag: putResult.etag || '',
          submissionId: completion.submissionId,
          canContinueRecording: Boolean(completion.canContinueRecording),
          capacity: completion.capacity || null,
          metadata: completion.metadata,
          message: completion.message,
        };
      }

      // Backwards-compatible return when presignEndpoint override is used in isolated unit tests
      return {
        ok: true,
        uploaded: true,
        serverVerified: false,
        status: 'UPLOADED',
        provider: B2_STORAGE_PROVIDER,
        bucket: session.bucket,
        objectKey: session.objectKey,
        etag: putResult.etag || '',
      };
    },

    /**
     * Requests a short-lived signed GET playback URL from Cloudflare Worker.
     */
    async getPlaybackUrl({ submissionId, idToken, signal }) {
      if (!baseUrl || !fetchImpl) {
        return unconfiguredResponse(
          'Cloudflare Worker API (VITE_VIDEO_API_BASE_URL) is not configured yet. Signed B2 video playback requires the Worker backend.'
        );
      }
      if (!submissionId || !idToken) {
        return { ok: false, status: 'INVALID_REQUEST', message: 'Submission ID and authentication are required.' };
      }

      try {
        const resp = await fetchImpl(endpoints.playback(submissionId), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok || !data.playbackUrl) {
          return {
            ok: false,
            status: data.status || 'PLAYBACK_UNAVAILABLE',
            message: data.message || 'Unable to generate short-lived playback URL.',
          };
        }
        return {
          ok: true,
          playbackUrl: data.playbackUrl,
          contentType: data.contentType || 'video/mp4',
          expiresInSeconds: data.expiresInSeconds || 300,
          expiresAtIso: data.expiresAtIso || '',
        };
      } catch {
        return {
          ok: false,
          status: 'PLAYBACK_NETWORK_ERROR',
          message: 'Network error while requesting short-lived playback link from Cloudflare Worker.',
        };
      }
    },

    /**
     * Requests a short-lived signed GET download URL for an approved submission (Super Admin only).
     */
    async getDownloadUrl({ submissionId, ownershipType = '', idToken, signal }) {
      if (!baseUrl || !fetchImpl) {
        return unconfiguredResponse(
          'Cloudflare Worker API (VITE_VIDEO_API_BASE_URL) is not configured yet. Secure Backblaze B2 video download requires the Worker backend.'
        );
      }
      if (!submissionId || !idToken) {
        return { ok: false, status: 'INVALID_REQUEST', message: 'Submission ID and authentication are required.' };
      }

      try {
        const resp = await fetchImpl(endpoints.download(submissionId, ownershipType), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok || !data.downloadUrl) {
          return {
            ok: false,
            status: data.status || 'DOWNLOAD_UNAVAILABLE',
            message: data.message || 'Unable to generate authorized download link.',
          };
        }
        return {
          ok: true,
          submissionId: data.submissionId || submissionId,
          ownershipType: data.ownershipType || ownershipType,
          filename: data.filename || `${submissionId}.mp4`,
          downloadUrl: data.downloadUrl,
          expiresInSeconds: data.expiresInSeconds || 180,
          expiresAtIso: data.expiresAtIso || '',
        };
      } catch {
        return {
          ok: false,
          status: 'DOWNLOAD_NETWORK_ERROR',
          message: 'Network error while requesting authorized download URL from Cloudflare Worker.',
        };
      }
    },

    /**
     * Requests controlled short-lived signed download URLs for a bulk selection of approved videos
     * belonging to a single explicit ownership category (Super Admin only).
     */
    async requestBulkDownloadLinks({ submissionIds = [], ownershipType, idToken, signal }) {
      if (!baseUrl || !fetchImpl) {
        return unconfiguredResponse(
          'Cloudflare Worker API (VITE_VIDEO_API_BASE_URL) is not configured yet. Bulk Backblaze B2 download links require the Worker backend.'
        );
      }
      if (!idToken) {
        return { ok: false, status: 'UNAUTHENTICATED', message: 'Super Admin authentication token is required.' };
      }

      try {
        const resp = await fetchImpl(endpoints.exportLinks, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ submissionIds, ownershipType }),
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok) {
          return {
            ok: false,
            status: data.status || 'EXPORT_LINKS_FAILED',
            message: data.message || 'Unable to generate bulk video download links.',
          };
        }
        return data;
      } catch {
        return {
          ok: false,
          status: 'EXPORT_NETWORK_ERROR',
          message: 'Network error while requesting bulk download links from Cloudflare Worker.',
        };
      }
    },

    /**
     * Executes a server-verified Super Admin / QC staff decision via Cloudflare Worker API.
     */
    async submitQcDecision({ submissionId, action, reason = '', qcNotes = '', idToken, signal }) {
      if (!baseUrl || !fetchImpl) {
        return unconfiguredResponse(
          'Cloudflare Worker API (VITE_VIDEO_API_BASE_URL) is not configured yet.'
        );
      }
      const allowedActions = ['approve', 'reject', 'request-revision'];
      if (!allowedActions.includes(action)) {
        return { ok: false, status: 'INVALID_ACTION', message: `Unsupported QC action: ${action}` };
      }
      if (!idToken) {
        return { ok: false, status: 'UNAUTHENTICATED', message: 'Authentication token is required.' };
      }

      try {
        const resp = await fetchImpl(endpoints.qc(submissionId, action), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ reason, qcNotes }),
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) return unconfiguredResponse();
        if (!resp.ok || !data.ok) {
          return {
            ok: false,
            status: data.status || 'QC_DECISION_FAILED',
            message: data.message || 'Unable to save QC decision.',
          };
        }
        return data;
      } catch {
        return {
          ok: false,
          status: 'QC_NETWORK_ERROR',
          message: 'Network error while communicating with Cloudflare Worker QC API.',
        };
      }
    },

    /**
     * Submits a candidate's single-use Appeal request for a rejected task (1-hour Pending Approval window).
     */
    async submitCandidateAppeal({ assignmentId, reason = '', idToken, signal }) {
      if (!baseUrl || !fetchImpl) {
        return unconfiguredResponse(
          'Cloudflare Worker API (VITE_VIDEO_API_BASE_URL) is not configured yet.'
        );
      }
      if (!assignmentId) {
        return { ok: false, status: 'INVALID_ASSIGNMENT', message: 'Task assignment ID is required.' };
      }
      if (!idToken) {
        return { ok: false, status: 'UNAUTHENTICATED', message: 'Authentication token is required.' };
      }
      try {
        const resp = await fetchImpl(endpoints.candidateAppeal(assignmentId), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ reason: String(reason || '').trim().slice(0, 500) }),
          signal,
        });
        const data = await safeParseJsonResponse(resp);
        if (!data) {
          return {
            ok: false,
            httpStatus: resp.status,
            status: resp.status === 404 ? 'ENDPOINT_NOT_DEPLOYED' : 'APPEAL_API_ERROR',
            message: 'Appeal API endpoint returned an unexpected response.',
          };
        }
        if (!resp.ok || !data.ok) {
          return {
            ok: false,
            httpStatus: resp.status,
            status: data.status || (resp.status === 404 ? 'ENDPOINT_NOT_DEPLOYED' : 'APPEAL_FAILED'),
            message: data.message || 'Unable to submit appeal request.',
          };
        }
        return data;
      } catch {
        return {
          ok: false,
          status: 'APPEAL_NETWORK_ERROR',
          message: 'Network error while submitting appeal request.',
        };
      }
    },
  };
}
