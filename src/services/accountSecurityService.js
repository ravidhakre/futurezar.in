/**
 * FutureZar — Frontend Client Adapter for Super Admin Security & Login Activity Center
 *
 * Security Invariants:
 * 1. Uses a per-browser random `sessionId` stored in `sessionStorage` so active sessions
 *    are tracked cleanly per browser session without ever fabricating device/IP data.
 * 2. Requires password reauthentication + fresh Firebase ID token (`getIdToken(true)`) before
 *    invoking sensitive session revocation endpoints.
 * 3. Honestly reports `backendConfigured: false` if the Worker session routes are not yet
 *    deployed — NEVER fabricates sessions, login history, or revocation success.
 */

import { auth } from '../lib/firebase';
import { reauthenticateCurrentUser } from '../lib/firebaseAuth';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

const SESSION_STORAGE_KEY = 'fz_sa_session_id_v1';

export function getOrCreateBrowserSessionId() {
  try {
    const existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{16,80}$/.test(existing)) return existing;
    const bytes = new Uint8Array(18);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    const id = `fzs_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, id);
    return id;
  } catch {
    return `fzs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}

export function clearBrowserSessionId() {
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function buildAuthHeaders({ forceRefresh = false } = {}) {
  const user = auth?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    throw new Error('Authenticated Super Admin session is required.');
  }
  const token = await user.getIdToken(forceRefresh);
  const sessionId = getOrCreateBrowserSessionId();
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Session-Id': sessionId,
  };
}

function getApiBase() {
  return String(resolveVideoApiBaseUrl() || '').replace(/\/+$/, '');
}

/**
 * Registers or updates the current authenticated browser session on the server.
 */
export async function registerCurrentSecuritySession({ fetchImpl = fetch } = {}) {
  const base = getApiBase();
  if (!base || !auth?.currentUser) {
    return { ok: false, backendConfigured: false, status: 'NOT_CONFIGURED' };
  }
  try {
    const headers = await buildAuthHeaders();
    const sessionId = headers['X-Session-Id'];
    const resp = await fetchImpl(`${base}/api/admin/security/sessions/heartbeat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionId }),
    });
    if (resp.status === 404) {
      return { ok: false, backendConfigured: false, status: 'ROUTE_NOT_DEPLOYED' };
    }
    const data = await resp.json().catch(() => ({}));
    return { ...data, backendConfigured: true, httpStatus: resp.status };
  } catch (err) {
    return { ok: false, backendConfigured: false, status: 'NETWORK_ERROR', message: err?.message };
  }
}

/**
 * Fetches server-verified Security Overview, Active Sessions, Login History & Alerts.
 */
export async function fetchAccountSecurityOverview(
  { eventType = 'ALL', range = 'all', q = '', page = 1, pageSize = 10 } = {},
  { fetchImpl = fetch } = {}
) {
  const base = getApiBase();
  if (!base || !auth?.currentUser) {
    return { ok: false, backendConfigured: false, status: 'NOT_CONFIGURED' };
  }
  try {
    const headers = await buildAuthHeaders();
    const params = new URLSearchParams({
      eventType,
      range,
      page: String(page),
      pageSize: String(pageSize),
    });
    if (q.trim()) params.set('q', q.trim());

    const resp = await fetchImpl(`${base}/api/admin/security/overview?${params.toString()}`, {
      method: 'GET',
      headers,
    });
    if (resp.status === 404) {
      return { ok: false, backendConfigured: false, status: 'ROUTE_NOT_DEPLOYED' };
    }
    const data = await resp.json().catch(() => ({}));
    return { ...data, backendConfigured: resp.ok, httpStatus: resp.status };
  } catch (err) {
    return { ok: false, backendConfigured: false, status: 'NETWORK_ERROR', message: err?.message };
  }
}

/**
 * Logs verified logout & marks current session SIGNED_OUT before Firebase sign-out.
 */
export async function recordSecuritySignOut({ fetchImpl = fetch } = {}) {
  const base = getApiBase();
  const sessionId = getOrCreateBrowserSessionId();
  if (base && auth?.currentUser) {
    try {
      const headers = await buildAuthHeaders();
      await fetchImpl(`${base}/api/admin/security/sessions/sign-out`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sessionId }),
      });
    } catch {
      // Non-blocking: always allow user to sign out
    }
  }
  clearBrowserSessionId();
}

/**
 * Revokes a single selected session after password reauthentication.
 */
export async function revokeSelectedSecuritySession(
  { sessionId, currentPassword },
  { fetchImpl = fetch } = {}
) {
  if (!sessionId) throw new Error('Select a session to revoke.');
  await reauthenticateCurrentUser(currentPassword);
  const base = getApiBase();
  if (!base) throw new Error('Backend session management service is not configured.');
  const headers = await buildAuthHeaders({ forceRefresh: true });
  const resp = await fetchImpl(
    `${base}/api/admin/security/sessions/${encodeURIComponent(sessionId)}/revoke`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.message || `Unable to revoke session (HTTP ${resp.status}).`);
  }
  return data;
}

/**
 * Revokes all other tracked sessions & requests Firebase Identity Toolkit refresh-token
 * revocation after mandatory password reauthentication.
 */
export async function revokeAllOtherSecuritySessions(
  { currentPassword, revokeFirebaseTokens = true },
  { fetchImpl = fetch } = {}
) {
  await reauthenticateCurrentUser(currentPassword);
  const base = getApiBase();
  if (!base) throw new Error('Backend session management service is not configured.');
  const headers = await buildAuthHeaders({ forceRefresh: true });
  const currentSessionId = headers['X-Session-Id'];
  const resp = await fetchImpl(`${base}/api/admin/security/sessions/revoke-others`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ currentSessionId, revokeFirebaseTokens }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.message || `Unable to revoke other sessions (HTTP ${resp.status}).`);
  }
  return data;
}
