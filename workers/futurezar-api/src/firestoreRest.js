/**
 * FutureZar Cloudflare Worker — Firebase Spark-Compatible Firestore REST v1 Client
 *
 * Uses pure Web Crypto (`crypto.subtle`) to sign a Google Service Account RS256 OAuth2 JWT
 * and access Cloud Firestore REST API directly from Cloudflare Workers — ZERO Firebase Blaze
 * Cloud Functions and ZERO Node-only Admin SDK dependencies.
 */

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';

let cachedAccessToken = '';
let cachedTokenExpirySec = 0;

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

    async setDoc(collectionName, docId, data) {
      const headers = await authHeaders();
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ fields: toFirestoreFields(data) }),
        }
      );
      if (!resp.ok) {
        throw new Error(`Firestore SET ${collectionName}/${docId} failed (HTTP ${resp.status}).`);
      }
      return true;
    },

    async listDocs(collectionName, { pageSize = 200 } = {}) {
      const headers = await authHeaders();
      const safeLimit = Math.max(1, Math.min(500, Math.round(Number(pageSize) || 200)));
      const resp = await fetchImpl(
        `${baseUrl}/${encodeURIComponent(collectionName)}?pageSize=${safeLimit}`,
        { method: 'GET', headers }
      );
      if (resp.status === 404) return [];
      if (!resp.ok) {
        throw new Error(`Firestore LIST ${collectionName} failed (HTTP ${resp.status}).`);
      }
      const raw = await resp.json().catch(() => ({}));
      const docs = Array.isArray(raw.documents) ? raw.documents : [];
      return docs.map((d) => {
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
