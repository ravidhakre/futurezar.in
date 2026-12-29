/**
 * FutureZar Cloudflare Worker — Firebase Spark-Compatible Firestore REST v1 Client
 *
 * Uses pure Web Crypto (`crypto.subtle`) to sign a Google Service Account RS256 OAuth2 JWT
 * and access Cloud Firestore REST API directly from Cloudflare Workers — ZERO Firebase Blaze
 * Cloud Functions and ZERO Node-only Admin SDK dependencies.
 */

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const IDENTITY_TOOLKIT_SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';

let cachedAccessToken = '';
let cachedTokenExpirySec = 0;
let cachedIdentityToken = '';
let cachedIdentityTokenExpirySec = 0;

function uint8ArrayToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function jsonToBase64Url(obj) {
  return uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToArrayBuffer(pem) {
  const cleaned = String(pem || '')
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function getFirebaseServiceAccountConfig(env = {}) {
  const projectId = String(env.FIREBASE_PROJECT_ID || 'futurezar-b9ba2').trim();
  const rawJson = String(env.FIREBASE_SERVICE_ACCOUNT || '').trim();

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed.client_email && parsed.private_key) {
        return {
          configured: true,
          projectId: String(parsed.project_id || projectId).trim(),
          clientEmail: String(parsed.client_email).trim(),
          privateKey: String(parsed.private_key).trim(),
          missing: [],
        };
      }
    } catch {
      return {
        configured: false,
        projectId,
        clientEmail: '',
        privateKey: '',
        missing: ['FIREBASE_SERVICE_ACCOUNT (invalid JSON)'],
      };
    }
  }

  const clientEmail = String(env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = String(env.FIREBASE_PRIVATE_KEY || '').trim();
  if (clientEmail && privateKey) {
    return {
      configured: true,
      projectId,
      clientEmail,
      privateKey,
      missing: [],
    };
  }

  return {
    configured: false,
    projectId,
    clientEmail: '',
    privateKey: '',
    missing: ['FIREBASE_SERVICE_ACCOUNT (or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)'],
  };
}

export function resetAccessTokenCacheForTests() {
  cachedAccessToken = '';
  cachedTokenExpirySec = 0;
  cachedIdentityToken = '';
  cachedIdentityTokenExpirySec = 0;
}

async function mintScopedGoogleAccessToken({
  clientEmail,
  privateKey,
  scope,
  fetchImpl = fetch,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const headerB64 = jsonToBase64Url({ alg: 'RS256', typ: 'JWT' });
  const claimB64 = jsonToBase64Url({
    iss: clientEmail,
    scope,
    aud: GOOGLE_TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600,
  });

  const signingInput = `${headerB64}.${claimB64}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(sigBuf))}`;

  const resp = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    throw new Error('Failed to authenticate Worker service account with Google API.');
  }

  return {
    accessToken: data.access_token,
    expirySec: nowSec + Number(data.expires_in || 3600),
  };
}

/**
 * Generates an official Firebase Auth email verification / password reset action link
 * (`returnOobLink: true`) via Identity Toolkit REST API using Service Account OAuth2,
 * enabling FutureZar to send fully branded AI-themed HTML emails instead of Firebase plain text.
 */
export async function generateFirebaseEmailActionLink({
  env = {},
  requestType = 'VERIFY_EMAIL',
  email = '',
  continueUrl = '',
  fetchImpl = fetch,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const cfg = getFirebaseServiceAccountConfig(env);
  if (!cfg.configured) {
    throw Object.assign(new Error('Firebase service account is not configured.'), {
      code: 'FIREBASE_NOT_CONFIGURED',
      httpStatus: 503,
    });
  }

  let token = cachedIdentityToken;
  if (!token || nowSec >= cachedIdentityTokenExpirySec - 60) {
    const minted = await mintScopedGoogleAccessToken({
      clientEmail: cfg.clientEmail,
      privateKey: cfg.privateKey,
      scope: IDENTITY_TOOLKIT_SCOPE,
      fetchImpl,
      nowSec,
    });
    cachedIdentityToken = minted.accessToken;
    cachedIdentityTokenExpirySec = minted.expirySec;
    token = cachedIdentityToken;
  }

  const endpoint = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/accounts:sendOobCode`;
  const payload = {
    requestType,
    email: String(email || '').trim().toLowerCase(),
    returnOobLink: true,
    ...(continueUrl ? { continueUrl, canHandleCodeInApp: true } : {}),
  };

  const resp = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.oobLink) {
    throw Object.assign(
      new Error(data?.error?.message || 'Unable to generate Firebase email verification link.'),
      { code: 'OOB_LINK_GENERATION_FAILED', httpStatus: resp.status || 502 }
    );
  }
  return String(data.oobLink);
}

async function getIdentityToolkitAccessToken({ env = {}, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) }) {
  const cfg = getFirebaseServiceAccountConfig(env);
  if (!cfg.configured) {
    throw Object.assign(new Error('Firebase service account is not configured.'), {
      code: 'FIREBASE_NOT_CONFIGURED',
      httpStatus: 503,
    });
  }
  if (!cachedIdentityToken || nowSec >= cachedIdentityTokenExpirySec - 60) {
    const minted = await mintScopedGoogleAccessToken({
      clientEmail: cfg.clientEmail,
      privateKey: cfg.privateKey,
      scope: IDENTITY_TOOLKIT_SCOPE,
      fetchImpl,
      nowSec,
    });
    cachedIdentityToken = minted.accessToken;
    cachedIdentityTokenExpirySec = minted.expirySec;
  }
  return { token: cachedIdentityToken, projectId: cfg.projectId };
}

/**
 * Looks up an existing Firebase Auth account by email using Identity Toolkit REST API.
 * Returns `{ exists: true, uid, email, displayName, emailVerified }` or `{ exists: false }`.
 */
export async function lookupFirebaseUserByEmail({ env = {}, email = '', fetchImpl = fetch }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return { exists: false };
  const { token, projectId } = await getIdentityToolkitAccessToken({ env, fetchImpl });
  const endpoint = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`;
  const resp = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ email: [cleanEmail] }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw Object.assign(new Error(data?.error?.message || 'Unable to look up Firebase Auth user.'), {
      code: 'AUTH_LOOKUP_FAILED',
      httpStatus: resp.status || 502,
    });
  }
  const user = Array.isArray(data.users) ? data.users[0] : null;
  if (!user || !user.localId) return { exists: false };
  return {
    exists: true,
    uid: String(user.localId),
    email: String(user.email || cleanEmail).toLowerCase(),
    displayName: String(user.displayName || ''),
    emailVerified: Boolean(user.emailVerified),
  };
}

/**
 * Looks up authoritative Firebase Auth metadata by UID via Identity Toolkit REST API.
 */
export async function lookupFirebaseUserByUid({ env = {}, uid = '', fetchImpl = fetch }) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return { exists: false };
  const { token, projectId } = await getIdentityToolkitAccessToken({ env, fetchImpl });
  const endpoint = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`;
  const resp = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ localId: [cleanUid] }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw Object.assign(new Error(data?.error?.message || 'Unable to look up Firebase Auth account.'), {
      code: 'AUTH_LOOKUP_FAILED',
      httpStatus: resp.status || 502,
    });
  }
  const user = Array.isArray(data.users) ? data.users[0] : null;
  if (!user || !user.localId) return { exists: false };
  return {
    exists: true,
    uid: String(user.localId),
    email: String(user.email || '').toLowerCase(),
    displayName: String(user.displayName || ''),
    emailVerified: Boolean(user.emailVerified),
    disabled: Boolean(user.disabled),
    createdAtMs: user.createdAt ? Number(user.createdAt) : null,
    lastLoginAtMs: user.lastLoginAt ? Number(user.lastLoginAt) : null,
    validSinceSec: user.validSince ? Number(user.validSince) : null,
    providerIds: Array.isArray(user.providerUserInfo)
      ? user.providerUserInfo.map((p) => p.providerId).filter(Boolean)
      : [],
  };
}

/**
 * Revokes all Firebase Auth refresh tokens for a UID via Identity Toolkit REST API
 * (`accounts:update` with `validSince` — the exact underlying API used by Admin SDK `revokeRefreshTokens`).
 */
export async function revokeFirebaseUserRefreshTokens({
  env = {},
  uid = '',
  validSinceSec = Math.floor(Date.now() / 1000),
  fetchImpl = fetch,
}) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) {
    throw Object.assign(new Error('Target UID is required for token revocation.'), {
      code: 'INVALID_ARGUMENT',
      httpStatus: 400,
    });
  }
  const { token, projectId } = await getIdentityToolkitAccessToken({ env, fetchImpl });
  const endpoint = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`;
  const resp = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      localId: cleanUid,
      validSince: String(Math.floor(Number(validSinceSec) || Math.floor(Date.now() / 1000))),
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.localId) {
    throw Object.assign(
      new Error(data?.error?.message || 'Unable to revoke Firebase refresh tokens.'),
      { code: 'TOKEN_REVOCATION_FAILED', httpStatus: resp.status || 502 }
    );
  }
  return {
    revoked: true,
    uid: String(data.localId),
    validSinceSec: Math.floor(Number(validSinceSec)),
  };
}

/**
 * Creates a brand-new Firebase Auth user via Identity Toolkit REST API (Spark-compatible,
 * zero Node-only Admin SDK required). Called ONLY after server-side staff invitation token validation.
 */
export async function createFirebaseAuthUser({
  env = {},
  email = '',
  password = '',
  displayName = '',
  emailVerified = false,
  fetchImpl = fetch,
}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const { token, projectId } = await getIdentityToolkitAccessToken({ env, fetchImpl });
  const endpoint = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts`;
  const resp = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      email: cleanEmail,
      password: String(password || ''),
      displayName: String(displayName || '').trim().slice(0, 120),
      emailVerified: Boolean(emailVerified),
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.localId) {
    const rawMsg = String(data?.error?.message || '');
    const isDuplicate = rawMsg.includes('EMAIL_EXISTS');
    throw Object.assign(
      new Error(isDuplicate ? 'An account with this email already exists.' : rawMsg || 'Unable to create Firebase Auth account.'),
      {
        code: isDuplicate ? 'EMAIL_EXISTS' : 'AUTH_CREATE_FAILED',
        httpStatus: isDuplicate ? 409 : resp.status || 502,
      }
    );
  }
  return {
    uid: String(data.localId),
    email: cleanEmail,
    displayName: String(displayName || '').trim(),
    emailVerified: Boolean(emailVerified),
  };
}

async function mintGoogleAccessToken({ clientEmail, privateKey, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) }) {
  if (cachedAccessToken && nowSec < cachedTokenExpirySec - 60) {
    return cachedAccessToken;
  }

  const headerB64 = jsonToBase64Url({ alg: 'RS256', typ: 'JWT' });
  const claimB64 = jsonToBase64Url({
    iss: clientEmail,
    scope: FIRESTORE_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600,
  });

  const signingInput = `${headerB64}.${claimB64}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sigBuf = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput)
  );
  const assertion = `${signingInput}.${uint8ArrayToBase64Url(new Uint8Array(sigBuf))}`;

  const resp = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    throw new Error('Failed to authenticate Worker service account with Google Firestore API.');
  }

  cachedAccessToken = data.access_token;
  cachedTokenExpirySec = nowSec + Number(data.expires_in || 3600);
  return cachedAccessToken;
}

// ============================================================================
// Firestore REST Value Serialization / Deserialization
// ============================================================================
export function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj = {}) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '_updateTime') continue;
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue?.fields || {});
  }
  return null;
}

export function fromFirestoreFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

/**
 * Creates a Firestore REST v1 client authenticated via Google Service Account OAuth2.
 */
export function createFirestoreRestClient({ env = {}, fetchImpl = fetch } = {}) {
  const cfg = getFirebaseServiceAccountConfig(env);
  const dbPath = `projects/${cfg.projectId}/databases/(default)/documents`;
  const baseUrl = `https://firestore.googleapis.com/v1/${dbPath}`;

  async function authHeaders() {
    if (!cfg.configured) {
      throw Object.assign(
        new Error('Firebase service account secret is not configured on Cloudflare Worker.'),
        { code: 'FIREBASE_NOT_CONFIGURED', httpStatus: 503 }
      );
    }
    const token = await mintGoogleAccessToken({
      clientEmail: cfg.clientEmail,
      privateKey: cfg.privateKey,
      fetchImpl,
    });
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  return {
    configured: cfg.configured,
    projectId: cfg.projectId,
    dbPath,

    async getDoc(collectionName, docId) {
      const headers = await authHeaders();
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`,
        { method: 'GET', headers }
      );
      if (resp.status === 404) return null;
      if (!resp.ok) {
        throw new Error(`Firestore GET ${collectionName}/${docId} failed (HTTP ${resp.status}).`);
      }
      const raw = await resp.json();
      return {
        id: docId,
        ...fromFirestoreFields(raw.fields || {}),
        ...(raw.updateTime ? { _updateTime: raw.updateTime } : {}),
      };
    },

    async setDoc(collectionName, docId, data, precondition = null) {
      const headers = await authHeaders();
      const qs = new URLSearchParams();
      if (precondition?.exists === false) {
        qs.set('currentDocument.exists', 'false');
      } else if (precondition?.exists === true) {
        qs.set('currentDocument.exists', 'true');
      }
      if (precondition?.updateTime) {
        qs.set('currentDocument.updateTime', String(precondition.updateTime));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${suffix}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ fields: toFirestoreFields(data) }),
        }
      );
      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => ({}));
        const grpcStatus = String(errPayload?.error?.status || '').toUpperCase();
        if (
          resp.status === 409 ||
          resp.status === 412 ||
          grpcStatus === 'ALREADY_EXISTS' ||
          grpcStatus === 'FAILED_PRECONDITION' ||
          grpcStatus === 'ABORTED'
        ) {
          throw Object.assign(
            new Error(grpcStatus || 'ALREADY_EXISTS'),
            { status: 409, httpStatus: 409, code: 'FIRESTORE_PRECONDITION_CONFLICT', grpcStatus }
          );
        }
        throw new Error(`Firestore SET ${collectionName}/${docId} failed (HTTP ${resp.status}).`);
      }
      return true;
    },

    async patchDoc(collectionName, docId, patch = {}, precondition = null) {
      const headers = await authHeaders();
      const fieldPaths = Object.keys(patch || {}).filter((k) => k !== '_updateTime' && patch[k] !== undefined);
      const qs = new URLSearchParams();
      for (const fp of fieldPaths) {
        qs.append('updateMask.fieldPaths', fp);
      }
      if (precondition?.updateTime) {
        qs.set('currentDocument.updateTime', String(precondition.updateTime));
      } else if (precondition?.exists === true) {
        qs.set('currentDocument.exists', 'true');
      } else if (precondition?.exists === false) {
        qs.set('currentDocument.exists', 'false');
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}${suffix}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ fields: toFirestoreFields(patch) }),
        }
      );
      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => ({}));
        const grpcStatus = String(errPayload?.error?.status || '').toUpperCase();
        if (
          resp.status === 409 ||
          resp.status === 412 ||
          grpcStatus === 'FAILED_PRECONDITION' ||
          grpcStatus === 'ALREADY_EXISTS' ||
          grpcStatus === 'ABORTED'
        ) {
          throw Object.assign(
            new Error(grpcStatus || 'PRECONDITION_FAILED'),
            { status: 409, httpStatus: 409, code: 'FIRESTORE_PRECONDITION_CONFLICT', grpcStatus }
          );
        }
        throw new Error(`Firestore PATCH ${collectionName}/${docId} failed (HTTP ${resp.status}).`);
      }
      return true;
    },

    async deleteDoc(collectionName, docId) {
      const headers = await authHeaders();
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`,
        {
          method: 'DELETE',
          headers,
        }
      );
      if (resp.status === 404 || resp.ok) {
        return true;
      }
      throw new Error(`Firestore DELETE ${collectionName}/${docId} failed (HTTP ${resp.status}).`);
    },

    async listDocs(collectionName, { pageSize = 200, pageToken = '' } = {}) {
      const headers = await authHeaders();
      const safeLimit = Math.max(1, Math.min(500, Math.round(Number(pageSize) || 200)));
      const qs = new URLSearchParams({ pageSize: String(safeLimit) });
      if (pageToken) qs.set('pageToken', String(pageToken));
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}?${qs.toString()}`,
        { method: 'GET', headers }
      );
      if (resp.status === 404) return [];
      if (!resp.ok) {
        throw new Error(`Firestore LIST ${collectionName} failed (HTTP ${resp.status}).`);
      }
      const raw = await resp.json().catch(() => ({}));
      const docs = Array.isArray(raw.documents) ? raw.documents : [];
      const mapped = docs.map((d) => {
        const parts = String(d.name || '').split('/');
        const id = parts[parts.length - 1] || '';
        return {
          id,
          ...fromFirestoreFields(d.fields || {}),
          ...(d.updateTime ? { _updateTime: d.updateTime } : {}),
        };
      });
      if (raw.nextPageToken) {
        Object.defineProperty(mapped, '_nextPageToken', { value: raw.nextPageToken, enumerable: false });
      }
      return mapped;
    },

    /**
     * Paginates across Firestore `nextPageToken` up to `maxPages` and reports explicit
     * `truncated` metadata so callers NEVER silently present capped counts as complete totals.
     */
    async listAllDocs(collectionName, { pageSize = 500, maxPages = 10 } = {}) {
      const all = [];
      let token = '';
      let pagesRead = 0;
      let truncated = false;
      const safeMaxPages = Math.max(1, Math.min(25, Math.round(Number(maxPages) || 10)));
      while (pagesRead < safeMaxPages) {
        const page = await this.listDocs(collectionName, { pageSize, pageToken: token });
        all.push(...page);
        pagesRead += 1;
        token = page._nextPageToken || '';
        if (!token) break;
        if (pagesRead >= safeMaxPages) {
          truncated = true;
        }
      }
      return { docs: all, truncated, pagesRead };
    },

    /**
     * Executes a Firestore REST v1 structured query (`:runQuery`) with optional filters & limit.
     * Supports `EQUAL`, `IN`, `GREATER_THAN_OR_EQUAL`, `LESS_THAN_OR_EQUAL`.
     */
    async queryCollection(collectionName, { filters = [], limit = 200 } = {}) {
      const safeLimit = Math.max(1, Math.min(2000, Math.round(Number(limit) || 200)));
      if (!Array.isArray(filters) || filters.length === 0) {
        const pagesNeeded = Math.ceil(safeLimit / 500);
        const { docs } = await this.listAllDocs(collectionName, {
          pageSize: Math.min(500, safeLimit),
          maxPages: pagesNeeded,
        });
        return docs.slice(0, safeLimit);
      }

      const headers = await authHeaders();
      const fieldFilters = filters.map((f) => ({
        fieldFilter: {
          field: { fieldPath: String(f.field) },
          op: String(f.op || 'EQUAL'),
          value: toFirestoreValue(f.value),
        },
      }));
      const where =
        fieldFilters.length === 1
          ? fieldFilters[0]
          : { compositeFilter: { op: 'AND', filters: fieldFilters } };

      const resp = await fetchImpl(`${baseUrl}:runQuery`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collectionName }],
            where,
            limit: safeLimit,
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore QUERY ${collectionName} failed (HTTP ${resp.status}).`);
      }
      const rows = await resp.json().catch(() => []);
      if (!Array.isArray(rows)) return [];
      return rows
        .filter((row) => row && row.document)
        .map((row) => {
          const d = row.document;
          const parts = String(d.name || '').split('/');
          const id = parts[parts.length - 1] || '';
          return {
            id,
            ...fromFirestoreFields(d.fields || {}),
            ...(d.updateTime ? { _updateTime: d.updateTime } : {}),
          };
        });
    },

    /**
     * Executes a server-side Firestore REST v1 COUNT aggregation query (`:runAggregationQuery`)
     * without downloading document bodies — exact at arbitrary collection scale.
     */
    async countCollection(collectionName, { filters = [] } = {}) {
      const headers = await authHeaders();
      const structuredQuery = { from: [{ collectionId: collectionName }] };
      if (Array.isArray(filters) && filters.length > 0) {
        const fieldFilters = filters.map((f) => ({
          fieldFilter: {
            field: { fieldPath: String(f.field) },
            op: String(f.op || 'EQUAL'),
            value: toFirestoreValue(f.value),
          },
        }));
        structuredQuery.where =
          fieldFilters.length === 1
            ? fieldFilters[0]
            : { compositeFilter: { op: 'AND', filters: fieldFilters } };
      }

      const resp = await fetchImpl(`${baseUrl}:runAggregationQuery`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredAggregationQuery: {
            structuredQuery,
            aggregations: [{ alias: 'totalCount', count: {} }],
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Firestore COUNT ${collectionName} failed (HTTP ${resp.status}).`);
      }
      const rows = await resp.json().catch(() => []);
      const countVal = rows?.[0]?.result?.aggregateFields?.totalCount?.integerValue;
      return Number(countVal || 0);
    },

    /**
     * Executes an atomic multi-document Firestore commit (set / patch / create)
     * with optional optimistic-concurrency `updateTime` preconditions.
     * Each op: { type: 'set' | 'patch' | 'create', collection, docId, data, updateTime? }
     */
    async commitWrites(operations = []) {
      const headers = await authHeaders();
      const writes = operations.map((op) => {
        const name = `${dbPath}/${op.collection}/${op.docId}`;
        const write = {
          update: {
            name,
            fields: toFirestoreFields(op.data),
          },
        };
        if (op.type === 'patch') {
          write.updateMask = {
            fieldPaths: Object.keys(op.data || {}).filter((k) => k !== '_updateTime'),
          };
        }
        if (op.updateTime) {
          write.currentDocument = { updateTime: String(op.updateTime) };
        } else if (op.type === 'create') {
          write.currentDocument = { exists: false };
        } else if (op.type === 'patch') {
          write.currentDocument = { exists: true };
        }
        return write;
      });

      const resp = await fetchImpl(`${baseUrl}:commit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ writes }),
      });

      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => ({}));
        const grpcStatus = String(errPayload?.error?.status || '').toUpperCase();
        if (
          resp.status === 409 ||
          resp.status === 412 ||
          grpcStatus === 'FAILED_PRECONDITION' ||
          grpcStatus === 'ALREADY_EXISTS' ||
          grpcStatus === 'ABORTED'
        ) {
          throw Object.assign(
            new Error('Firestore optimistic concurrency precondition failed (concurrent modification or duplicate create).'),
            { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409, grpcStatus }
          );
        }
        throw new Error(`Firestore atomic commit failed (HTTP ${resp.status}).`);
      }
      return true;
    },
  };
}
