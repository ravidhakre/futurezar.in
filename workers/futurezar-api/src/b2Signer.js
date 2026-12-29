/**
 * FutureZar Cloudflare Worker — Pure Web Crypto S3 SigV4 Signer for Backblaze B2 Private Buckets
 *
 * Security & Architecture Invariants:
 * 1. ZERO AWS SDK packages and ZERO AWS infrastructure — talks directly to Backblaze B2's
 *    S3-compatible API (`https://s3.<region>.backblazeb2.com`) using pure Web Crypto HMAC-SHA256.
 * 2. Generates short-lived presigned PUT URLs (direct browser -> private B2 upload) and
 *    short-lived presigned GET URLs (authorized playback).
 * 3. Performs server-side signed HEAD requests against Backblaze B2 to verify object existence,
 *    actual byte size, content type, and ETag before Firestore submission completion.
 * 4. Strictly generates server-controlled candidate/task-scoped object keys.
 */

const textEncoder = new TextEncoder();

export const ALLOWED_VIDEO_MIME_TYPES = ['video/webm', 'video/mp4', 'video/quicktime'];
export const MIME_TO_EXTENSION = {
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};

export const B2_MIN_MULTIPART_PART_SIZE_BYTES = 5 * 1024 * 1024; // 5 MiB Backblaze B2 S3 minimum part size
export const B2_DEFAULT_MULTIPART_PART_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB default (~1,024 parts for 10 GB)
export const B2_MAX_MULTIPART_PARTS = 10000;
export const B2_MAX_LARGE_FILE_BYTES = 10 * 1024 * 1024 * 1024 * 1024; // 10 TB Backblaze B2 documented large-file ceiling

/**
 * Computes a Backblaze B2 S3-compliant part size & part count for any file size > 0.
 * Never imposes device-specific or bitrate-derived limits.
 */
export function calculateB2MultipartPlan(
  fileSizeBytes,
  { preferredPartSizeBytes = B2_DEFAULT_MULTIPART_PART_SIZE_BYTES } = {}
) {
  const size = Math.max(1, Math.round(Number(fileSizeBytes) || 0));
  const minPreferred = Math.max(
    B2_MIN_MULTIPART_PART_SIZE_BYTES,
    Math.round(Number(preferredPartSizeBytes) || B2_DEFAULT_MULTIPART_PART_SIZE_BYTES)
  );
  const minForMaxParts = Math.ceil(size / B2_MAX_MULTIPART_PARTS);
  const partSizeBytes = Math.max(minPreferred, minForMaxParts);
  const totalParts = Math.max(1, Math.ceil(size / partSizeBytes));
  return { partSizeBytes, totalParts };
}

function toHex(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(input) {
  const data = typeof input === 'string' ? textEncoder.encode(input) : input;
  const hash = await crypto.subtle.digest('SHA-256', data);
  return toHex(hash);
}

async function hmacSha256(keyBytes, message) {
  const rawKey = typeof keyBytes === 'string' ? textEncoder.encode(keyBytes) : keyBytes;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, textEncoder.encode(message));
  return new Uint8Array(sig);
}

async function deriveSigningKey(secretKey, dateStamp, region, service = 's3') {
  const kDate = await hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

function encodeRfc3986(str) {
  return encodeURIComponent(String(str)).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeCanonicalPath(pathStr) {
  return String(pathStr || '/')
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

function formatAmzTimestamps(now = new Date()) {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso, // YYYYMMDDTHHMMSSZ
    dateStamp: iso.slice(0, 8), // YYYYMMDD
  };
}

function sanitizeSegment(value, fallback = 'item') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  return cleaned || fallback;
}

/**
 * Generates a strict server-controlled private B2 object key:
 * `datasets/{ownershipType}/{projectId}/{taskId}/{candidateUid}/{submissionFileId}.{extension}`
 */
export function buildSafeB2ObjectKey({
  ownershipType,
  projectId,
  taskId,
  candidateUid,
  submissionFileId,
  contentType,
}) {
  const baseMime = String(contentType || '').split(';')[0].trim().toLowerCase();
  const ext = MIME_TO_EXTENSION[baseMime];
  if (!ext) {
    throw new Error(`Unsupported video MIME type "${contentType}".`);
  }
  if (!ownershipType || !projectId || !taskId || !candidateUid || !submissionFileId) {
    throw new Error('Missing required fields to construct Backblaze B2 object key.');
  }

  return [
    'datasets',
    sanitizeSegment(ownershipType, 'FUTUREZAR_OWNED_DATASET'),
    sanitizeSegment(projectId, 'project'),
    sanitizeSegment(taskId, 'task'),
    sanitizeSegment(candidateUid, 'candidate'),
    `${sanitizeSegment(submissionFileId, 'submission')}.${ext}`,
  ].join('/');
}

/**
 * Reads Backblaze B2 configuration from Cloudflare Worker environment bindings/secrets.
 */
export function getB2Config(env = {}) {
  const rawEndpoint = String(env.B2_S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const endpoint = rawEndpoint
    ? /^https?:\/\//i.test(rawEndpoint)
      ? rawEndpoint
      : `https://${rawEndpoint}`
    : '';
  const region = String(env.B2_REGION || '').trim().toLowerCase();
  const bucket = String(env.B2_BUCKET_NAME || '').trim();
  const keyId = String(env.B2_KEY_ID || '').trim();
  const applicationKey = String(env.B2_APPLICATION_KEY || '').trim();

  const missing = [];
  if (!endpoint) missing.push('B2_S3_ENDPOINT');
  if (!region) missing.push('B2_REGION');
  if (!bucket) missing.push('B2_BUCKET_NAME');
  if (!keyId) missing.push('B2_KEY_ID');
  if (!applicationKey) missing.push('B2_APPLICATION_KEY');

  return {
    configured: missing.length === 0,
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    missing,
  };
}

/**
 * Generates a short-lived S3 SigV4 presigned URL (PUT or GET) for a private Backblaze B2 object.
 */
export async function generateB2PresignedUrl({
  method = 'PUT',
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  contentType = '',
  responseContentDisposition = '',
  expiresInSeconds = 900,
  now = new Date(),
}) {
  const upperMethod = method.toUpperCase();
  const endpointUrl = new URL(endpoint);
  const host = endpointUrl.host;
  const canonicalUri = encodeCanonicalPath(`/${bucket}/${objectKey.replace(/^\/+/, '')}`);

  const { amzDate, dateStamp } = formatAmzTimestamps(now);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const ttl = Math.max(60, Math.min(3600, Math.round(Number(expiresInSeconds) || 900)));

  const headersToSign = { host };
  if (upperMethod === 'PUT' && contentType) {
    headersToSign['content-type'] = contentType;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const signedHeaders = sortedHeaderKeys.join(';');
  const canonicalHeaders = `${sortedHeaderKeys
    .map((k) => `${k}:${headersToSign[k].trim()}`)
    .join('\n')}\n`;

  const queryParams = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${keyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(ttl),
    'X-Amz-SignedHeaders': signedHeaders,
  };
  if (upperMethod === 'GET' && responseContentDisposition) {
    queryParams['response-content-disposition'] = responseContentDisposition;
  }

  const canonicalQueryString = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const canonicalRequest = [
    upperMethod,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await deriveSigningKey(applicationKey, dateStamp, region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const signedUrl = `${endpointUrl.origin}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
  const expiresAtIso = new Date(now.getTime() + ttl * 1000).toISOString();

  return {
    url: signedUrl,
    expiresInSeconds: ttl,
    expiresAtIso,
    requiredHeaders: upperMethod === 'PUT' && contentType ? { 'Content-Type': contentType } : {},
  };
}

function parseSanitizedB2XmlError(xmlText = '') {
  const codeMatch = String(xmlText || '').match(/<Code>([^<]+)<\/Code>/i);
  const msgMatch = String(xmlText || '').match(/<Message>([^<]+)<\/Message>/i);
  const b2Code = codeMatch ? codeMatch[1].trim().slice(0, 80) : '';
  const rawMsg = msgMatch ? msgMatch[1].trim() : '';
  // Redact any URLs, credentials, or signatures before logging/returning
  const safeMsg = rawMsg
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/X-Amz-[A-Za-z0-9-]+=\S+/gi, '[redacted-sig]')
    .replace(/Credential=[^,\s]+/gi, 'Credential=[redacted]')
    .replace(/Signature=[a-fA-F0-9]+/gi, 'Signature=[redacted]')
    .slice(0, 240);
  return { b2Code, safeMsg };
}

function mapB2DiagnosticError(status, b2Code, safeMsg) {
  const upperCode = String(b2Code || '').toUpperCase();
  if (upperCode === 'ACCESSDENIED') {
    return {
      code: 'B2_ACCESS_DENIED',
      message:
        'Backblaze B2 denied HEAD object verification (AccessDenied). Ensure the B2 Application Key has Read and Write (readFiles, writeFiles, listFiles) permissions for this bucket and the datasets/ prefix.',
    };
  }
  if (upperCode === 'SIGNATUREDOESNOTMATCH') {
    return {
      code: 'B2_SIGNATURE_MISMATCH',
      message:
        'Backblaze B2 rejected the Worker SigV4 signature (SignatureDoesNotMatch). Verify B2_REGION exactly matches B2_S3_ENDPOINT and B2_APPLICATION_KEY is active.',
    };
  }
  if (upperCode === 'INVALIDACCESSKEYID') {
    return {
      code: 'B2_INVALID_KEY',
      message: 'Backblaze B2 rejected B2_KEY_ID (InvalidAccessKeyId). Verify Worker secrets.',
    };
  }
  if (upperCode === 'REQUESTTIMETOOSKEWED') {
    return {
      code: 'B2_CLOCK_SKEW',
      message: 'Backblaze B2 rejected the request timestamp due to clock skew (RequestTimeTooSkewed).',
    };
  }
  return {
    code: status === 403 ? 'B2_HEAD_FORBIDDEN' : 'B2_VERIFICATION_ERROR',
    message: b2Code
      ? `Backblaze B2 HEAD verification failed with HTTP ${status} (${b2Code}${safeMsg ? `: ${safeMsg}` : ''}).`
      : `Backblaze B2 HEAD verification failed with HTTP ${status}.`,
  };
}

/**
 * Executes a server-side S3 SigV4 signed HEAD request against Backblaze B2 to verify
 * that an uploaded object truly exists and inspect its authoritative byte size, content type, and ETag.
 *
 * Uses the same query-string SigV4 presigning path (`SignedHeaders=host`, `UNSIGNED-PAYLOAD`)
 * proven on Backblaze B2 with explicit Cloudflare cache bypass (`cf: { cacheTtl: 0, cacheEverything: false }`)
 * so Cloudflare's outbound proxy cannot break header-auth HEAD signatures or serve stale responses.
 * On HTTP 403 (where HTTP HEAD carries no body), performs a 1-byte diagnostic signed GET (`Range: bytes=0-0`)
 * strictly to extract B2's sanitized XML error code (`NoSuchKey`, `AccessDenied`, `SignatureDoesNotMatch`, etc.)
 * without ever suppressing real 403 failures or logging credentials/signatures.
 */
export async function verifyB2ObjectExists({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  fetchImpl = fetch,
  now = new Date(),
}) {
  const signedHead = await generateB2PresignedUrl({
    method: 'HEAD',
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    objectKey,
    expiresInSeconds: 120,
    now,
  });

  const resp = await fetchImpl(signedHead.url, {
    method: 'HEAD',
    cf: { cacheTtl: 0, cacheEverything: false },
  });

  if (resp.status === 404) {
    return {
      exists: false,
      status: 404,
      sizeBytes: 0,
      contentType: '',
      etag: '',
    };
  }

  if (resp.status === 403) {
    // Cloudflare Workers outbound fetch() converts HEAD subrequests to GET on cacheable origins
    // (such as Backblaze B2 .mp4/.webm objects), causing B2 to return 403 SignatureDoesNotMatch
    // for HEAD signatures even when the B2 Application Key has full readFiles/listFiles/writeFiles.
    // Perform a signed 1-byte Range GET (`Range: bytes=0-0`, never transferring video binaries):
    // - 206 Partial Content / 200 OK -> authoritative total object size from Content-Range, Content-Type & ETag.
    // - 416 Range Not Satisfiable    -> 0-byte empty object (Content-Range: bytes */0), rejected downstream as empty.
    // - 404 / NoSuchKey              -> object does not exist (`exists: false`).
    // - 403 AccessDenied / etc.      -> real permission/signing failure (logged sanitized & thrown).
    let b2Code = String(resp.headers?.get?.('x-amz-error-code') || '').trim();
    let safeMsg = '';
    try {
      const signedDiagGet = await generateB2PresignedUrl({
        method: 'GET',
        endpoint,
        region,
        bucket,
        keyId,
        applicationKey,
        objectKey,
        expiresInSeconds: 60,
        now,
      });
      const diagResp = await fetchImpl(signedDiagGet.url, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        cf: { cacheTtl: 0, cacheEverything: false },
      });

      if (diagResp.status === 206 || diagResp.status === 200) {
        try {
          await diagResp.body?.cancel?.();
        } catch {
          // Ignore stream cancel errors in mock runtimes
        }
        const contentRange = String(diagResp.headers?.get?.('content-range') || '').trim();
        const rangeMatch = contentRange.match(/\/(\d+)$/);
        const totalSizeBytes = rangeMatch
          ? Number(rangeMatch[1])
          : diagResp.status === 200
            ? Number(diagResp.headers?.get?.('content-length') || 0)
            : 0;
        if (!Number.isFinite(totalSizeBytes) || totalSizeBytes < 0) {
          throw new Error('Could not parse authoritative object byte size from Backblaze B2 Content-Range header.');
        }
        const contentType = String(diagResp.headers?.get?.('content-type') || '').trim();
        const etag = String(diagResp.headers?.get?.('etag') || '').replace(/"/g, '').trim();
        return {
          exists: true,
          status: 200,
          sizeBytes: totalSizeBytes,
          contentType,
          etag,
          verifiedVia: 'range_get_fallback',
        };
      }

      if (diagResp.status === 416) {
        try {
          await diagResp.body?.cancel?.();
        } catch {
          // Ignore stream cancel errors in mock runtimes
        }
        const contentRange = String(diagResp.headers?.get?.('content-range') || '').trim();
        const rangeMatch = contentRange.match(/\/(\d+)$/);
        const totalSizeBytes = rangeMatch ? Number(rangeMatch[1]) : 0;
        return {
          exists: true,
          status: 200,
          sizeBytes: Number.isFinite(totalSizeBytes) ? totalSizeBytes : 0,
          contentType: String(diagResp.headers?.get?.('content-type') || '').trim(),
          etag: String(diagResp.headers?.get?.('etag') || '').replace(/"/g, '').trim(),
          verifiedVia: 'range_get_fallback',
        };
      }

      if (diagResp.status === 404) {
        return {
          exists: false,
          status: 404,
          sizeBytes: 0,
          contentType: '',
          etag: '',
        };
      }
      const diagBody = typeof diagResp.text === 'function' ? await diagResp.text() : '';
      const parsed = parseSanitizedB2XmlError(diagBody);
      if (parsed.b2Code) b2Code = parsed.b2Code;
      if (parsed.safeMsg) safeMsg = parsed.safeMsg;
      if (String(b2Code).toUpperCase() === 'NOSUCHKEY') {
        return {
          exists: false,
          status: 404,
          sizeBytes: 0,
          contentType: '',
          etag: '',
        };
      }
    } catch {
      // Keep original 403 if Range GET fallback encounters a network error
    }

    const mapped = mapB2DiagnosticError(403, b2Code, safeMsg);
    try {
      console.error(
        JSON.stringify({
          event: 'b2_head_verification_failed',
          httpStatus: 403,
          b2ErrorCode: b2Code || 'UNKNOWN_403',
          diagnosticCode: mapped.code,
          bucket,
          objectKeyPrefix: String(objectKey || '').split('/').slice(0, 2).join('/'),
        })
      );
    } catch {
      // Ignore logging issues in non-standard runtimes
    }
    throw Object.assign(new Error(mapped.message), {
      code: mapped.code,
      httpStatus: 502,
      b2HttpStatus: 403,
      b2ErrorCode: b2Code || 'HTTP_403',
    });
  }

  if (!resp.ok) {
    const mapped = mapB2DiagnosticError(resp.status, '', '');
    throw Object.assign(new Error(mapped.message), {
      code: mapped.code,
      httpStatus: 502,
      b2HttpStatus: resp.status,
    });
  }

  const sizeBytes = Number(resp.headers?.get?.('content-length') || 0);
  const contentType = String(resp.headers?.get?.('content-type') || '').trim().toLowerCase();
  const etag = String(resp.headers?.get?.('etag') || '').replace(/"/g, '').trim();

  return {
    exists: true,
    status: resp.status,
    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
    contentType,
    etag,
  };
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function signB2ServerRequest({
  method,
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  queryParams = {},
  extraHeaders = {},
  body = '',
  now = new Date(),
}) {
  const upperMethod = method.toUpperCase();
  const endpointUrl = new URL(endpoint);
  const host = endpointUrl.host;
  const canonicalUri = encodeCanonicalPath(`/${bucket}/${objectKey.replace(/^\/+/, '')}`);
  const { amzDate, dateStamp } = formatAmzTimestamps(now);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const payloadHash = await sha256Hex(body || '');

  const canonicalQueryString = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const headersToSign = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [hk, hv] of Object.entries(extraHeaders || {})) {
    if (hv !== undefined && hv !== null && String(hv).trim() !== '') {
      headersToSign[hk.toLowerCase()] = String(hv).trim();
    }
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const signedHeaders = sortedHeaderKeys.join(';');
  const canonicalHeaders = `${sortedHeaderKeys.map((k) => `${k}:${headersToSign[k]}`).join('\n')}\n`;

  const canonicalRequest = [
    upperMethod,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await deriveSigningKey(applicationKey, dateStamp, region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));
  const authorization = `AWS4-HMAC-SHA256 Credential=${keyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const requestHeaders = {
    Authorization: authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [hk, hv] of Object.entries(extraHeaders || {})) {
    if (hv !== undefined && hv !== null && String(hv).trim() !== '') {
      requestHeaders[hk] = String(hv).trim();
    }
  }

  const url = canonicalQueryString
    ? `${endpointUrl.origin}${canonicalUri}?${canonicalQueryString}`
    : `${endpointUrl.origin}${canonicalUri}`;

  return { url, headers: requestHeaders };
}

/**
 * Initiates a Backblaze B2 S3-compatible multipart upload (`POST /{bucket}/{key}?uploads`).
 * Returns the authoritative B2 `uploadId` (stored server-side in Firestore upload session).
 */
export async function initiateB2MultipartUpload({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  contentType = 'video/mp4',
  fetchImpl = fetch,
  now = new Date(),
}) {
  const { url, headers } = await signB2ServerRequest({
    method: 'POST',
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    objectKey,
    queryParams: { uploads: '' },
    extraHeaders: { 'Content-Type': contentType },
    body: '',
    now,
  });

  const resp = await fetchImpl(url, {
    method: 'POST',
    headers,
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  const xml = await resp.text();
  if (!resp.ok) {
    const parsed = parseSanitizedB2XmlError(xml);
    throw Object.assign(
      new Error(
        parsed.b2Code
          ? `Backblaze B2 multipart initiation failed with HTTP ${resp.status} (${parsed.b2Code}).`
          : `Backblaze B2 multipart initiation failed with HTTP ${resp.status}.`
      ),
      { code: 'B2_MULTIPART_INIT_FAILED', b2ErrorCode: parsed.b2Code || `HTTP_${resp.status}` }
    );
  }

  const match = xml.match(/<UploadId>([^<]+)<\/UploadId>/i);
  const uploadId = match ? match[1].trim() : '';
  if (!uploadId) {
    throw new Error('Backblaze B2 multipart initiation response did not include an UploadId.');
  }
  return { uploadId };
}

/**
 * Generates a short-lived S3 SigV4 presigned PUT URL for a single multipart upload part.
 * Browser streams each slice directly to private Backblaze B2 without passing video bytes through Worker.
 */
export async function generateB2MultipartPartPresignedUrl({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  uploadId,
  partNumber,
  expiresInSeconds = 900,
  now = new Date(),
}) {
  const partNum = Math.round(Number(partNumber));
  if (!Number.isInteger(partNum) || partNum < 1 || partNum > B2_MAX_MULTIPART_PARTS) {
    throw new Error(`Invalid multipart partNumber "${partNumber}".`);
  }
  if (!uploadId) {
    throw new Error('uploadId is required to sign a multipart part URL.');
  }

  const endpointUrl = new URL(endpoint);
  const host = endpointUrl.host;
  const canonicalUri = encodeCanonicalPath(`/${bucket}/${objectKey.replace(/^\/+/, '')}`);
  const { amzDate, dateStamp } = formatAmzTimestamps(now);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const ttl = Math.max(60, Math.min(3600, Math.round(Number(expiresInSeconds) || 900)));

  const signedHeaders = 'host';
  const canonicalHeaders = `host:${host}\n`;

  const queryParams = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${keyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(ttl),
    'X-Amz-SignedHeaders': signedHeaders,
    partNumber: String(partNum),
    uploadId: String(uploadId),
  };

  const canonicalQueryString = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await deriveSigningKey(applicationKey, dateStamp, region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return {
    partNumber: partNum,
    url: `${endpointUrl.origin}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`,
    expiresInSeconds: ttl,
    expiresAtIso: new Date(now.getTime() + ttl * 1000).toISOString(),
  };
}

/**
 * Completes a Backblaze B2 S3-compatible multipart upload (`POST /{bucket}/{key}?uploadId=...`).
 */
export async function completeB2MultipartUpload({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  uploadId,
  parts = [],
  fetchImpl = fetch,
  now = new Date(),
}) {
  const sorted = [...parts]
    .map((p) => ({
      partNumber: Math.round(Number(p.partNumber)),
      etag: String(p.etag || '').replace(/^"+|"+$/g, '').trim(),
    }))
    .sort((a, b) => a.partNumber - b.partNumber);

  if (sorted.length === 0) {
    throw new Error('At least one uploaded part is required to complete multipart upload.');
  }

  const partsXml = sorted
    .map(
      (p) =>
        `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>"${escapeXml(p.etag)}"</ETag></Part>`
    )
    .join('');
  const xmlBody = `<CompleteMultipartUpload>${partsXml}</CompleteMultipartUpload>`;

  const { url, headers } = await signB2ServerRequest({
    method: 'POST',
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    objectKey,
    queryParams: { uploadId: String(uploadId) },
    extraHeaders: { 'Content-Type': 'application/xml' },
    body: xmlBody,
    now,
  });

  const resp = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: xmlBody,
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  const xml = await resp.text();
  if (!resp.ok || /<Error>/i.test(xml)) {
    const parsed = parseSanitizedB2XmlError(xml);
    throw Object.assign(
      new Error(
        parsed.b2Code
          ? `Backblaze B2 multipart completion failed with HTTP ${resp.status} (${parsed.b2Code}).`
          : `Backblaze B2 multipart completion failed with HTTP ${resp.status}.`
      ),
      { code: 'B2_MULTIPART_COMPLETE_FAILED', b2ErrorCode: parsed.b2Code || `HTTP_${resp.status}` }
    );
  }

  const etagMatch = xml.match(/<ETag>([^<]+)<\/ETag>/i);
  const etag = etagMatch ? etagMatch[1].replace(/&quot;|"/g, '').trim() : '';
  return { ok: true, etag };
}

/**
 * Aborts an incomplete Backblaze B2 S3-compatible multipart upload (`DELETE /{bucket}/{key}?uploadId=...`).
 */
export async function abortB2MultipartUpload({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  uploadId,
  fetchImpl = fetch,
  now = new Date(),
}) {
  const { url, headers } = await signB2ServerRequest({
    method: 'DELETE',
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    objectKey,
    queryParams: { uploadId: String(uploadId) },
    body: '',
    now,
  });

  const resp = await fetchImpl(url, {
    method: 'DELETE',
    headers,
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  // 204 / 200 = cleanly aborted; 404 = already completed or expired/aborted on B2
  if (resp.status === 404 || resp.ok) {
    return { ok: true, aborted: true, status: resp.status };
  }
  throw new Error(`Backblaze B2 multipart abort failed with HTTP ${resp.status}.`);
}

/**
 * Performs a signed bounded Range GET (`bytes=0-{byteCount-1}`) against a private Backblaze B2 object
 * to verify object existence, authoritative total byte size, content-type, ETag, AND leading magic bytes
 * without ever pulling a full file into Worker memory.
 */
export async function readB2ObjectHeaderBytes({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  byteCount = 16,
  fetchImpl = fetch,
  now = new Date(),
}) {
  const safeBytes = Math.max(1, Math.min(64, Math.round(Number(byteCount) || 16)));
  const signedGet = await generateB2PresignedUrl({
    method: 'GET',
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    objectKey,
    expiresInSeconds: 60,
    now,
  });

  const resp = await fetchImpl(signedGet.url, {
    method: 'GET',
    headers: { Range: `bytes=0-${safeBytes - 1}` },
    cf: { cacheTtl: 0, cacheEverything: false },
  });

  if (resp.status === 404) {
    return {
      exists: false,
      status: 404,
      sizeBytes: 0,
      contentType: '',
      etag: '',
      headerBytes: new Uint8Array(0),
    };
  }

  if (resp.status === 416) {
    try {
      await resp.body?.cancel?.();
    } catch {
      // Ignore stream cancel errors
    }
    const contentRange = String(resp.headers?.get?.('content-range') || '').trim();
    const rangeMatch = contentRange.match(/\/(\d+)$/);
    const totalSizeBytes = rangeMatch ? Number(rangeMatch[1]) : 0;
    return {
      exists: true,
      status: 200,
      sizeBytes: Number.isFinite(totalSizeBytes) ? totalSizeBytes : 0,
      contentType: String(resp.headers?.get?.('content-type') || '').trim().toLowerCase(),
      etag: String(resp.headers?.get?.('etag') || '').replace(/"/g, '').trim(),
      headerBytes: new Uint8Array(0),
    };
  }

  if (resp.status === 206 || resp.status === 200) {
    const buf = typeof resp.arrayBuffer === 'function' ? await resp.arrayBuffer() : new ArrayBuffer(0);
    const headerBytes = new Uint8Array(buf).slice(0, safeBytes);
    const contentRange = String(resp.headers?.get?.('content-range') || '').trim();
    const rangeMatch = contentRange.match(/\/(\d+)$/);
    const totalSizeBytes = rangeMatch
      ? Number(rangeMatch[1])
      : resp.status === 200
        ? Number(resp.headers?.get?.('content-length') || headerBytes.length)
        : headerBytes.length;

    return {
      exists: true,
      status: 200,
      sizeBytes: Number.isFinite(totalSizeBytes) ? totalSizeBytes : headerBytes.length,
      contentType: String(resp.headers?.get?.('content-type') || '').trim().toLowerCase(),
      etag: String(resp.headers?.get?.('etag') || '').replace(/"/g, '').trim(),
      headerBytes,
    };
  }

  const bodyText = typeof resp.text === 'function' ? await resp.text() : '';
  const parsed = parseSanitizedB2XmlError(bodyText);
  if (String(parsed.b2Code).toUpperCase() === 'NOSUCHKEY') {
    return {
      exists: false,
      status: 404,
      sizeBytes: 0,
      contentType: '',
      etag: '',
      headerBytes: new Uint8Array(0),
    };
  }

  const mapped = mapB2DiagnosticError(resp.status, parsed.b2Code, parsed.safeMsg);
  throw Object.assign(new Error(mapped.message), {
    code: mapped.code,
    httpStatus: 502,
    b2HttpStatus: resp.status,
    b2ErrorCode: parsed.b2Code || `HTTP_${resp.status}`,
  });
}

/**
 * Deletes a single private Backblaze B2 object via S3 SigV4 (`DELETE /{bucket}/{key}`).
 * Used strictly for cleaning up abandoned/unclaimed temporary career resume uploads.
 */
export async function deleteB2Object({
  endpoint,
  region,
  bucket,
  keyId,
  applicationKey,
  objectKey,
  fetchImpl = fetch,
  now = new Date(),
}) {
  const { url, headers } = await signB2ServerRequest({
    method: 'DELETE',
    endpoint,
    region,
    bucket,
    keyId,
    applicationKey,
    objectKey,
    body: '',
    now,
  });

  const resp = await fetchImpl(url, {
    method: 'DELETE',
    headers,
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  if (resp.status === 404 || resp.ok) {
    return { ok: true, deleted: true, status: resp.status };
  }
  throw new Error(`Backblaze B2 object delete failed with HTTP ${resp.status}.`);
}

const B2_REQUIRED_CAPABILITIES = Object.freeze(['writeFiles', 'readFiles', 'listFiles', 'deleteFiles']);
let b2CapabilityCache = null;

/**
 * Inspects Backblaze B2 Application Key capabilities via `b2_authorize_account` (10-min isolate cache).
 * Strictly returns ONLY boolean capability & config-alignment flags — NEVER returns keys, tokens,
 * account IDs, bucket names, prefixes, or endpoints.
 */
export async function inspectB2KeyCapabilities(b2Cfg, { fetchImpl = fetch, forceRefresh = false } = {}) {
  if (!b2Cfg?.configured) {
    return { checked: false, ok: false, reason: 'B2_NOT_CONFIGURED' };
  }
  const nowMs = Date.now();
  const fingerprint = `${b2Cfg.endpoint}|${b2Cfg.region}|${b2Cfg.bucket.length}`;
  if (
    !forceRefresh &&
    b2CapabilityCache &&
    b2CapabilityCache.expiresAtMs > nowMs &&
    b2CapabilityCache.fingerprint === fingerprint
  ) {
    return b2CapabilityCache.summary;
  }

  let resp;
  try {
    resp = await fetchImpl('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
      method: 'GET',
      headers: { Authorization: `Basic ${btoa(`${b2Cfg.keyId}:${b2Cfg.applicationKey}`)}` },
      cf: { cacheTtl: 0, cacheEverything: false },
    });
  } catch {
    return { checked: false, ok: false, reason: 'B2_AUTH_NETWORK_ERROR' };
  }

  if (!resp.ok) {
    return { checked: true, ok: false, httpStatus: resp.status, reason: 'B2_KEY_AUTHORIZATION_FAILED' };
  }

  let data = {};
  try {
    data = await resp.json();
  } catch {
    return { checked: false, ok: false, reason: 'B2_AUTH_INVALID_JSON' };
  }

  const allowed = data?.allowed || data?.apiInfo?.storageApi || {};
  const caps = Array.isArray(allowed.capabilities) ? allowed.capabilities : [];
  const capSet = new Set(caps);
  const missingCapabilities = B2_REQUIRED_CAPABILITIES.filter((c) => !capSet.has(c));

  const allowedBucketName = allowed.bucketName ? String(allowed.bucketName).trim() : null;
  const bucketMatches = !allowedBucketName || allowedBucketName === b2Cfg.bucket;

  const allowedPrefix = allowed.namePrefix ? String(allowed.namePrefix) : '';
  const prefixAllowsDatasets = !allowedPrefix || 'datasets/'.startsWith(allowedPrefix);

  const apiS3Url = String(data?.s3ApiUrl || data?.apiInfo?.storageApi?.s3ApiUrl || '').trim();
  let endpointMatches = true;
  let regionMatchesEndpoint = true;
  if (apiS3Url) {
    try {
      const expectedHost = new URL(apiS3Url).host.toLowerCase();
      const configuredHost = new URL(b2Cfg.endpoint).host.toLowerCase();
      endpointMatches = expectedHost === configuredHost;
      const regionMatch = expectedHost.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/i);
      if (regionMatch) {
        regionMatchesEndpoint = regionMatch[1].toLowerCase() === String(b2Cfg.region || '').toLowerCase();
      }
    } catch {
      endpointMatches = false;
    }
  }

  const summary = {
    checked: true,
    ok:
      missingCapabilities.length === 0 &&
      bucketMatches &&
      prefixAllowsDatasets &&
      endpointMatches &&
      regionMatchesEndpoint,
    writeFiles: capSet.has('writeFiles'),
    readFiles: capSet.has('readFiles'),
    listFiles: capSet.has('listFiles'),
    deleteFiles: capSet.has('deleteFiles'),
    bucketMatches,
    prefixAllowsDatasets,
    endpointMatches,
    regionMatchesEndpoint,
    missingCapabilities,
  };

  // Non-destructive S3 SigV4 probe against a non-existent .mp4 key (with listFiles=true, valid auth returns 404;
  // 403 proves Cloudflare/SigV4 HEAD mismatch). Never writes or reads any user object.
  try {
    const probeKey = 'datasets/_health_probe/nonexistent.mp4';
    const probeNow = new Date();
    const presignedHead = await generateB2PresignedUrl({
      method: 'HEAD',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey: probeKey,
      expiresInSeconds: 60,
      now: probeNow,
    });
    const headerHead = await signB2ServerRequest({
      method: 'HEAD',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey: probeKey,
      now: probeNow,
    });
    const presignedGet = await generateB2PresignedUrl({
      method: 'GET',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey: probeKey,
      expiresInSeconds: 60,
      now: probeNow,
    });

    const [pHeadResp, hHeadResp, pGetResp] = await Promise.all([
      fetchImpl(presignedHead.url, { method: 'HEAD', cf: { cacheTtl: 0, cacheEverything: false } }),
      fetchImpl(headerHead.url, { method: 'HEAD', headers: headerHead.headers, cf: { cacheTtl: 0, cacheEverything: false } }),
      fetchImpl(presignedGet.url, { method: 'GET', headers: { Range: 'bytes=0-0' }, cf: { cacheTtl: 0, cacheEverything: false } }),
    ]);
    const pGetXml = pGetResp.status === 403 || pGetResp.status === 404 ? parseSanitizedB2XmlError(await pGetResp.text()) : { b2Code: '' };
    summary.s3Probes = {
      presignedHeadStatus: pHeadResp.status,
      headerHeadStatus: hHeadResp.status,
      presignedRangeGetStatus: pGetResp.status,
      presignedRangeGetCode: pGetXml.b2Code || '',
    };
  } catch {
    summary.s3Probes = { error: 'PROBE_FAILED' };
  }

  b2CapabilityCache = { expiresAtMs: nowMs + 10 * 60 * 1000, fingerprint, summary };
  return summary;
}
