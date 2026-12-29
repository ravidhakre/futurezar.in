import { describe, expect, it, vi } from 'vitest';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  extractTrustedEdgeContext,
  parseTrustedUserAgent,
} from '../../workers/futurezar-api/src/accountSecurityService.js';

function createInMemoryFirestore(seed = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    const m = new Map();
    for (const [id, data] of Object.entries(docs)) {
      m.set(id, { ...structuredClone(data), id });
    }
    store.set(col, m);
  }
  const ensure = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  return {
    configured: true,
    _store: store,
    async getDoc(col, id) {
      const rec = ensure(col).get(id);
      return rec ? structuredClone(rec) : null;
    },
    async setDoc(col, id, data) {
      const next = { ...structuredClone(data), id };
      ensure(col).set(id, next);
      return structuredClone(next);
    },
    async queryCollection(col, { filters = [], limit = 200 } = {}) {
      return Array.from(ensure(col).values())
        .map((x) => structuredClone(x))
        .filter((item) =>
          filters.every((f) => (f.op === 'EQUAL' ? item[f.field] === f.value : true))
        )
        .slice(0, limit);
    },
  };
}

const ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai',
};

const NOW = new Date('2026-12-29T16:30:00Z');
const NOW_SEC = Math.floor(NOW.getTime() / 1000);

const TOKENS = {
  superAdminFresh: {
    uid: 'sa-root-1',
    email: 'srynmanagement@gmail.com',
    emailVerified: true,
    role: 'super_admin',
    iat: NOW_SEC - 30,
    rawClaims: { auth_time: NOW_SEC - 30 },
  },
  superAdminStale: {
    uid: 'sa-root-1',
    email: 'srynmanagement@gmail.com',
    emailVerified: true,
    role: 'super_admin',
    iat: NOW_SEC - 3600,
    rawClaims: { auth_time: NOW_SEC - 3600 },
  },
  admin: { uid: 'adm-1', email: 'adm@futurezar.ai', emailVerified: true, role: 'admin', iat: NOW_SEC - 20 },
  candidate: { uid: 'cand-1', email: 'cand@example.com', emailVerified: true, role: 'candidate', iat: NOW_SEC - 20 },
};

function makeReq(urlPath, { method = 'GET', token = null, sessionId = '', userAgent = '', ip = '', body } = {}) {
  return new Request(`https://worker.test${urlPath}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(sessionId ? { 'X-Session-Id': sessionId } : {}),
      ...(userAgent ? { 'User-Agent': userAgent } : {}),
      ...(ip ? { 'CF-Connecting-IP': ip } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('FutureZar — Super Admin Security & Login Activity Center Suite', () => {
  it('parses real User-Agent headers accurately and NEVER fabricates IP or location when absent', () => {
    const winChrome = parseTrustedUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'
    );
    expect(winChrome.browser).toBe('Google Chrome');
    expect(winChrome.os).toBe('Windows');
    expect(winChrome.deviceType).toBe('Desktop');

    const androidChrome = parseTrustedUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0.0.0 Mobile Safari/537.36'
    );
    expect(androidChrome.os).toBe('Android');
    expect(androidChrome.deviceType).toBe('Mobile');

    const noEdgeReq = makeReq('/api/admin/security/overview');
    const edge = extractTrustedEdgeContext(noEdgeReq);
    expect(edge.ipAddress).toBeNull();
    expect(edge.location).toBeNull();
  });

  it('tracks multi-device sessions, enforces session revocation on subsequent requests, requires recent auth, revokes Firebase refresh tokens honestly, and logs audit history', async () => {
    const firestore = createInMemoryFirestore();
    const lookupFirebaseUserByUid = vi.fn(async ({ uid }) => ({
      exists: true,
      uid,
      email: 'srynmanagement@gmail.com',
      emailVerified: true,
      disabled: false,
      createdAtMs: Date.parse('2026-01-10T08:00:00Z'),
      lastLoginAtMs: Date.parse('2026-12-29T16:00:00Z'),
      validSinceSec: NOW_SEC - 1000,
      providerIds: ['password'],
    }));
    const revokeFirebaseUserRefreshTokens = vi.fn(async ({ uid, validSinceSec }) => ({
      revoked: true,
      uid,
      validSinceSec,
    }));

    const deps = {
      firestore,
      now: NOW,
      verifyToken: async (tok) => TOKENS[tok],
      lookupFirebaseUserByUid,
      revokeFirebaseUserRefreshTokens,
    };

    // 1. Unauthorized roles & unauthenticated calls strictly blocked
    expect((await handleWorkerRequest(makeReq('/api/admin/security/overview'), ENV, deps)).status).toBe(401);
    expect((await handleWorkerRequest(makeReq('/api/admin/security/overview', { token: 'candidate' }), ENV, deps)).status).toBe(403);
    expect((await handleWorkerRequest(makeReq('/api/admin/security/overview', { token: 'admin' }), ENV, deps)).status).toBe(403);

    // 2. Register 2 distinct sessions (Desktop Chrome + Mobile Android)
    const sessDesktop = 'fzs_desktop_session_111111';
    const sessMobile = 'fzs_mobile_session_222222';

    const hb1 = await handleWorkerRequest(
      makeReq('/api/admin/security/sessions/heartbeat', {
        method: 'POST',
        token: 'superAdminFresh',
        sessionId: sessDesktop,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0.0.0 Safari/537.36',
        ip: '203.0.113.10',
        body: { sessionId: sessDesktop },
      }),
      ENV,
      deps
    );
    expect(hb1.status).toBe(200);

    const hb2 = await handleWorkerRequest(
      makeReq('/api/admin/security/sessions/heartbeat', {
        method: 'POST',
        token: 'superAdminFresh',
        sessionId: sessMobile,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/125.0.0.0 Mobile Safari/537.36',
        body: { sessionId: sessMobile },
      }),
      ENV,
      deps
    );
    expect(hb2.status).toBe(200);

    // 3. Overview distinguishes current session accurately & lists verified login history
    const ovRes = await handleWorkerRequest(
      makeReq('/api/admin/security/overview?eventType=SUCCESSFUL_LOGIN&range=7d&page=1&pageSize=10', {
        token: 'superAdminFresh',
        sessionId: sessDesktop,
      }),
      ENV,
      deps
    );
    expect(ovRes.status).toBe(200);
    const ovJson = await ovRes.json();
    expect(ovJson.overview.activeSessionsCount).toBe(2);
    expect(ovJson.sessions.find((s) => s.id === sessDesktop)?.isCurrent).toBe(true);
    expect(ovJson.sessions.find((s) => s.id === sessMobile)?.isCurrent).toBe(false);
    expect(ovJson.history.items.length).toBe(2);
    expect(ovJson.capabilities.failedLoginTelemetrySupported).toBe(false);

    // 4. Stale auth_time CANNOT revoke sessions -> 403 REAUTHENTICATION_REQUIRED
    const staleRevoke = await handleWorkerRequest(
      makeReq(`/api/admin/security/sessions/${sessMobile}/revoke`, {
        method: 'POST',
        token: 'superAdminStale',
        sessionId: sessDesktop,
        body: {},
      }),
      ENV,
      deps
    );
    expect(staleRevoke.status).toBe(403);
    expect((await staleRevoke.json()).status).toBe('REAUTHENTICATION_REQUIRED');

    // 5. Fresh reauthenticated Super Admin revokes mobile session -> subsequent mobile API call gets 401 SESSION_REVOKED!
    const revokeOne = await handleWorkerRequest(
      makeReq(`/api/admin/security/sessions/${sessMobile}/revoke`, {
        method: 'POST',
        token: 'superAdminFresh',
        sessionId: sessDesktop,
        body: {},
      }),
      ENV,
      deps
    );
    expect(revokeOne.status).toBe(200);

    const revokedFollowup = await handleWorkerRequest(
      makeReq('/api/admin/security/overview', {
        token: 'superAdminFresh',
        sessionId: sessMobile,
      }),
      ENV,
      deps
    );
    expect(revokedFollowup.status).toBe(401);
    expect((await revokedFollowup.json()).status).toBe('SESSION_REVOKED');

    // 6. Revoke All Other Sessions invokes real Firebase Identity Toolkit refresh-token revocation & creates audit records
    const sessTablet = 'fzs_tablet_session_333333';
    await handleWorkerRequest(
      makeReq('/api/admin/security/sessions/heartbeat', {
        method: 'POST',
        token: 'superAdminFresh',
        sessionId: sessTablet,
        body: { sessionId: sessTablet },
      }),
      ENV,
      deps
    );

    const revAll = await handleWorkerRequest(
      makeReq('/api/admin/security/sessions/revoke-others', {
        method: 'POST',
        token: 'superAdminFresh',
        sessionId: sessDesktop,
        body: { currentSessionId: sessDesktop, revokeFirebaseTokens: true },
      }),
      ENV,
      deps
    );
    expect(revAll.status).toBe(200);
    const revAllJson = await revAll.json();
    expect(revAllJson.revokedCount).toBe(1);
    expect(revAllJson.refreshTokensRevoked).toBe(true);
    expect(revokeFirebaseUserRefreshTokens).toHaveBeenCalledTimes(1);

    // 7. Sign out current session records verified LOGOUT event
    const signOutRes = await handleWorkerRequest(
      makeReq('/api/admin/security/sessions/sign-out', {
        method: 'POST',
        token: 'superAdminFresh',
        sessionId: sessDesktop,
        body: { sessionId: sessDesktop },
      }),
      ENV,
      deps
    );
    expect(signOutRes.status).toBe(200);

    const auditLogs = await firestore.queryCollection('platform_activity_logs');
    expect(auditLogs.some((l) => l.action === 'SUPER_ADMIN_SESSION_REVOKED')).toBe(true);
    expect(auditLogs.some((l) => l.action === 'SUPER_ADMIN_OTHER_SESSIONS_REVOKED')).toBe(true);
  });
});
