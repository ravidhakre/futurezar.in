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
