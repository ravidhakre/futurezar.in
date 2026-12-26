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
export const B2_DEFAULT_MULTIPART_PART_SIZE_BYTES = 10 * 1024 * 1024; // 10 MiB default (~512 parts for 5 GB)
export const B2_MAX_MULTIPART_PARTS = 10000;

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
  const endpoint = String(env.B2_S3_ENDPOINT || '').trim().replace(/\/+$/, '');
  const region = String(env.B2_REGION || '').trim();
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

/**
 * Executes a server-side S3 SigV4 signed HEAD request against Backblaze B2 to verify
 * that an uploaded object truly exists and inspect its authoritative byte size, content type, and ETag.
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
  const endpointUrl = new URL(endpoint);
  const host = endpointUrl.host;
  const canonicalUri = encodeCanonicalPath(`/${bucket}/${objectKey.replace(/^\/+/, '')}`);
  const { amzDate, dateStamp } = formatAmzTimestamps(now);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const emptyPayloadHash = await sha256Hex('');

  const headersToSign = {
    host,
    'x-amz-content-sha256': emptyPayloadHash,
    'x-amz-date': amzDate,
  };

  const sortedKeys = Object.keys(headersToSign).sort();
  const signedHeaders = sortedKeys.join(';');
  const canonicalHeaders = `${sortedKeys.map((k) => `${k}:${headersToSign[k]}`).join('\n')}\n`;

  const canonicalRequest = [
    'HEAD',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    emptyPayloadHash,
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = await deriveSigningKey(applicationKey, dateStamp, region, 's3');
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const authHeader = `AWS4-HMAC-SHA256 Credential=${keyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const resp = await fetchImpl(`${endpointUrl.origin}${canonicalUri}`, {
    method: 'HEAD',
    headers: {
      Authorization: authHeader,
      'x-amz-content-sha256': emptyPayloadHash,
      'x-amz-date': amzDate,
    },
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

  if (!resp.ok) {
    throw new Error(`Backblaze B2 HEAD verification failed with HTTP ${resp.status}.`);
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

  const resp = await fetchImpl(url, { method: 'POST', headers });
  const xml = await resp.text();
  if (!resp.ok) {
    throw new Error(`Backblaze B2 multipart initiation failed with HTTP ${resp.status}.`);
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

  const resp = await fetchImpl(url, { method: 'POST', headers, body: xmlBody });
  const xml = await resp.text();
  if (!resp.ok || /<Error>/i.test(xml)) {
    throw new Error(`Backblaze B2 multipart completion failed with HTTP ${resp.status}.`);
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

  const resp = await fetchImpl(url, { method: 'DELETE', headers });
  // 204 / 200 = cleanly aborted; 404 = already completed or expired/aborted on B2
  if (resp.status === 404 || resp.ok) {
    return { ok: true, aborted: true, status: resp.status };
  }
  throw new Error(`Backblaze B2 multipart abort failed with HTTP ${resp.status}.`);
}
