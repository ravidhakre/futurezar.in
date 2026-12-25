/**
 * FutureZar Cloudflare Worker — Web Crypto Firebase Auth ID Token Verifier
 *
 * Pure Web Standard APIs (`crypto.subtle` + `fetch`) — zero Node.js or Firebase Blaze dependencies.
 * Verifies RS256 Firebase ID tokens against Google's official JWKS endpoint for `securetoken@system.gserviceaccount.com`.
 */

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks = null;
let cachedJwksExpiryMs = 0;

export function base64UrlToUint8Array(str) {
  const normalized = String(str || '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function decodeJwtSegmentJson(segment) {
  const bytes = base64UrlToUint8Array(segment);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json);
}

async function fetchGoogleJwks(fetchImpl = fetch, nowMs = Date.now()) {
  if (cachedJwks && nowMs < cachedJwksExpiryMs) {
    return cachedJwks;
  }

  const resp = await fetchImpl(FIREBASE_JWKS_URL);
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google Firebase JWKS keys (HTTP ${resp.status}).`);
  }
  const cacheControl = resp.headers?.get?.('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 300;
  const data = await resp.json();
  if (!data || !Array.isArray(data.keys)) {
    throw new Error('Malformed Google Firebase JWKS response.');
  }

  cachedJwks = data.keys;
  cachedJwksExpiryMs = nowMs + Math.max(60, maxAgeSec) * 1000;
  return cachedJwks;
}

export function resetJwksCacheForTests() {
  cachedJwks = null;
  cachedJwksExpiryMs = 0;
}

/**
 * Cryptographically verifies a Firebase Auth ID Token using Web Crypto RSASSA-PKCS1-v1_5 + SHA-256.
 */
export async function verifyFirebaseIdToken(
  idToken,
  {
    projectId = 'futurezar-b9ba2',
    fetchImpl = fetch,
    jwksOverride = null,
    nowSec = Math.floor(Date.now() / 1000),
  } = {}
) {
  if (!idToken || typeof idToken !== 'string') {
    throw Object.assign(new Error('Missing Firebase Authorization Bearer token.'), {
      code: 'UNAUTHENTICATED',
      httpStatus: 401,
    });
  }

  const parts = idToken.trim().split('.');
  if (parts.length !== 3) {
    throw Object.assign(new Error('Malformed Firebase ID token.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }

  let header;
  let payload;
  try {
    header = decodeJwtSegmentJson(parts[0]);
    payload = decodeJwtSegmentJson(parts[1]);
  } catch {
    throw Object.assign(new Error('Unable to decode Firebase ID token payload.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }

  if (header?.alg !== 'RS256' || !header?.kid) {
    throw Object.assign(new Error('Unsupported Firebase token algorithm or missing key ID.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }

  // Validate standard claims early (expiry, issuer, audience, subject)
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload?.aud !== projectId) {
    throw Object.assign(new Error('Firebase token audience mismatch.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }
  if (payload?.iss !== expectedIssuer) {
    throw Object.assign(new Error('Firebase token issuer mismatch.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }
  if (typeof payload?.sub !== 'string' || !payload.sub.trim()) {
    throw Object.assign(new Error('Firebase token missing subject UID.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
    throw Object.assign(new Error('Firebase ID token has expired. Please refresh your session.'), {
      code: 'TOKEN_EXPIRED',
      httpStatus: 401,
    });
  }
  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
    throw Object.assign(new Error('Firebase ID token issued-at timestamp is invalid.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }

  const keys = Array.isArray(jwksOverride)
    ? jwksOverride
    : await fetchGoogleJwks(fetchImpl, nowSec * 1000);
  const matchingJwk = keys.find((k) => k.kid === header.kid);
  if (!matchingJwk) {
    throw Object.assign(new Error('Matching Google public signing key not found for token kid.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }

  const publicKey = await crypto.subtle.importKey(
    'jwk',
    matchingJwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signatureBytes = base64UrlToUint8Array(parts[2]);

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signatureBytes,
    signingInput
  );

  if (!valid) {
    throw Object.assign(new Error('Invalid Firebase ID token cryptographic signature.'), {
      code: 'INVALID_TOKEN',
      httpStatus: 401,
    });
  }

  return {
    uid: payload.sub,
    email: String(payload.email || '').trim().toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    role: payload.role ? String(payload.role).trim().toLowerCase() : null,
    exp: payload.exp,
    iat: payload.iat,
    rawClaims: payload,
  };
}
