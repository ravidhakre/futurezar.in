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

import { parseVideoMimeDetails } from './videoRecordingEngine';

export const B2_STORAGE_PROVIDER = 'backblaze_b2';
export const DEFAULT_WORKER_API_BASE_URL = '';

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
    xhr.setRequestHeader('Content-Type', contentType || 'application/octet-stream');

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

/**
 * Creates the Phase 4 Cloudflare Worker + Backblaze B2 Video Storage & QC Adapter.
 */
export function createBackblazeB2StorageAdapter({
  apiBaseUrl,
  presignEndpoint, // Backwards-compatible override for Phase 3 tests
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
  directUploadImpl = uploadBlobDirectToPresignedUrl,
} = {}) {
  const baseUrl = resolveVideoApiBaseUrl(apiBaseUrl);
  const endpoints = {
    health: baseUrl ? `${baseUrl}/api/health` : '',
    presign: presignEndpoint || (baseUrl ? `${baseUrl}/api/b2-presign` : ''),
    complete: baseUrl ? `${baseUrl}/api/b2-complete` : '',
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
     */
    async checkStatus() {
      const targetUrl = endpoints.health || endpoints.presign;
      if (!targetUrl || !fetchImpl) {
        return unconfiguredResponse();
      }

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

        const isReady = Boolean(
          data.configured ?? (data.b2Configured && data.firebaseConfigured)
        );
        return {
          ok: true,
          configured: isReady,
          provider: data.provider || B2_STORAGE_PROVIDER,
          backend: data.backend || 'cloudflare_workers',
          b2Configured: Boolean(data.b2Configured ?? data.configured),
          firebaseConfigured: Boolean(data.firebaseConfigured ?? data.configured),
          bucketConfigured: Boolean(data.bucketConfigured),
          status: isReady ? 'READY' : 'STORAGE_NOT_CONFIGURED',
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
      } catch {
        return unconfiguredResponse(
          'Unable to reach Cloudflare Worker API. Permanent Backblaze B2 upload is currently unavailable.'
        );
      }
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
     * Full orchestrated upload:
     *   Preparing (Worker presign) -> Uploading (Direct B2 PUT) -> Verifying (Worker B2 HEAD + Firestore commit).
     */
    async uploadVideo({ blob, metadata, recording, candidateNotes = '', idToken, onProgress, onStageChange, signal }) {
      if (!blob || !(blob.size > 0)) {
        return {
          ok: false,
          uploaded: false,
          status: 'INVALID_RECORDING',
          message: 'Recorded video blob is missing or empty.',
        };
      }
      if (!idToken) {
        return {
          ok: false,
          uploaded: false,
          status: 'UNAUTHENTICATED',
          message: 'Firebase Authentication token is required to request a secure Backblaze B2 upload URL.',
        };
      }

      // Stage 1: Preparing Upload
      onStageChange?.('preparing');
      const session = await this.createUploadSession({
        metadata,
        fileSizeBytes: blob.size,
        idToken,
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
        const completion = await this.completeUpload({
          uploadSessionId: session.uploadSessionId,
          assignmentId: metadata.assignmentId,
          objectKey: session.objectKey,
          recording: recording || { blob, mimeType: metadata.mimeType, durationSec: metadata.durationSec },
          candidateNotes,
          idToken,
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
  };
}
