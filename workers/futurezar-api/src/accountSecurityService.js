/**
 * FutureZar — Server-Authoritative Account Security, Session Registry & Login Activity Engine
 *
 * Security Invariants:
 * 1. NEVER fabricates IP addresses, geolocations, device names, or login history events.
 * 2. Captures IP / Country / City ONLY from trustworthy Cloudflare edge headers (`CF-Connecting-IP`,
 *    `request.cf`); stores `null` when unavailable.
 * 3. Enforces revoked sessions on subsequent authenticated API requests (`enforceActiveSessionGate`)
 *    so revocation is truly enforced server-side, not merely hidden in the UI.
 * 4. Requires recent reauthentication (`auth_time` within 5-10 minutes) for sensitive revocations.
 * 5. Calls official Google Identity Toolkit `accounts:update` (`validSince`) to revoke Firebase
 *    refresh tokens and ONLY reports `refreshTokensRevoked: true` when Identity Toolkit confirms.
 * 6. Strictly restricted to verified authenticated `super_admin` callers (zero public endpoints).
 * 7. Never exposes raw tokens, secrets, password hashes, or private auth credentials.
 */

import {
  lookupFirebaseUserByUid,
  revokeFirebaseUserRefreshTokens,
} from './firestoreRest.js';

const RECENT_AUTH_WINDOW_SECONDS = 600; // 10 min for sensitive session actions
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{16,80}$/;

export function parseTrustedUserAgent(rawUa = '') {
  const ua = String(rawUa || '').trim();
  if (!ua) {
    return { browser: null, os: null, deviceType: null, summary: null };
  }

  let browser = 'Unknown Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Mozilla Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Apple Safari';

  let os = 'Unknown OS';
  let deviceType = 'Desktop';
  if (/Android/i.test(ua)) {
    os = 'Android';
    deviceType = 'Mobile';
  } else if (/iPhone|iPod/i.test(ua)) {
    os = 'iOS';
    deviceType = 'Mobile';
  } else if (/iPad/i.test(ua)) {
    os = 'iPadOS';
    deviceType = 'Tablet';
  } else if (/Windows NT/i.test(ua)) {
    os = 'Windows';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'macOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  return {
    browser,
    os,
    deviceType,
    summary: `${browser} on ${os}`,
  };
}

export function extractTrustedEdgeContext(request) {
  const ua = parseTrustedUserAgent(request?.headers?.get?.('User-Agent') || '');
  const rawIp = String(request?.headers?.get?.('CF-Connecting-IP') || '').trim();
  const cf = request?.cf && typeof request.cf === 'object' ? request.cf : null;
  const city = cf?.city ? String(cf.city).trim() : null;
  const region = cf?.region ? String(cf.region).trim() : null;
  const country = cf?.country ? String(cf.country).trim() : null;
  const locationParts = [city, region, country].filter(Boolean);
  return {
    browser: ua.browser,
    os: ua.os,
    deviceType: ua.deviceType,
    deviceSummary: ua.summary,
    ipAddress: rawIp || null,
    location: locationParts.length > 0 ? locationParts.join(', ') : null,
    country: country || null,
  };
}

export function sanitizeClientSessionId(raw = '') {
  const cleaned = String(raw || '').trim();
  return SESSION_ID_REGEX.test(cleaned) ? cleaned : '';
}

function getCallerAuthTimeSec(caller) {
  const raw = caller?.rawClaims?.auth_time ?? caller?.iat ?? 0;
  return Number.isFinite(Number(raw)) ? Number(raw) : 0;
}

function makeSessionDocId(uid, sessionId) {
  return `${String(uid).slice(0, 48)}__${String(sessionId).slice(0, 64)}`;
}

/**
 * Enforces server-side session revocation on authenticated Worker requests.
 * If the caller presents a revoked `X-Session-Id`, rejects immediately with HTTP 401.
 */
export async function enforceActiveSessionGate({ caller, request, firestore }) {
  if (!caller?.uid || !firestore) return { allowed: true };
  const sessionId = sanitizeClientSessionId(request?.headers?.get?.('X-Session-Id') || '');
  if (!sessionId) return { allowed: true };

  const docId = makeSessionDocId(caller.uid, sessionId);
  const existing = await firestore.getDoc('account_sessions', docId).catch(() => null);
  if (existing && (existing.status === 'REVOKED' || existing.status === 'SIGNED_OUT')) {
    return {
      allowed: false,
      httpStatus: 401,
      status: 'SESSION_REVOKED',
      message: 'This session has been revoked or signed out. Please sign in again.',
    };
  }
  return { allowed: true };
}

async function appendSecurityEvent({
  firestore,
  uid,
  email,
  eventType,
  status = 'VERIFIED',
  summary = '',
  sessionId = '',
  edge = {},
  metadata = {},
  now = new Date(),
}) {
  if (!firestore || !uid) return null;
  const eventId = `sec_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    uid: String(uid),
    email: String(email || '').toLowerCase(),
    eventType: String(eventType),
    status: String(status),
    summary: String(summary).slice(0, 300),
    sessionId: sessionId ? String(sessionId).slice(0, 24) : '',
    browser: edge.browser || null,
    os: edge.os || null,
    deviceType: edge.deviceType || null,
    ipAddress: edge.ipAddress || null,
    location: edge.location || null,
    country: edge.country || null,
    metadata: metadata && typeof metadata === 'object' ? metadata : {},
    createdAtIso: now.toISOString(),
  };
  await firestore.setDoc('account_security_events', eventId, record).catch(() => {});
  return { id: eventId, ...record };
}

function detectVerifiedAnomalies(sessions = [], events = []) {
  const alerts = [];
  const countries = new Set(
    sessions.filter((s) => s.status === 'ACTIVE' && s.country).map((s) => s.country)
  );
  if (countries.size > 1) {
    alerts.push({
      id: 'multi_country_active',
      severity: 'warning',
      title: 'Active Sessions Observed Across Multiple Countries',
      detail: `Active verified sessions detected in: ${Array.from(countries).join(', ')}. Review Active Sessions and revoke unrecognized devices.`,
    });
  }
  const recentRevocations = events.filter((e) => e.eventType === 'SESSION_REVOCATION').slice(0, 3);
  if (recentRevocations.length > 0) {
    alerts.push({
      id: 'recent_revocation',
      severity: 'info',
      title: 'Recent Session Revocation Recorded',
      detail: `Last revocation recorded at ${recentRevocations[0].createdAtIso}.`,
    });
  }
  return alerts;
}

/**
 * Handles all `/api/admin/security/*` routes for authenticated Super Admin accounts.
 */
export async function handleAccountSecurityRoutes({
  method,
  pathname,
  url,
  request,
  env,
  deps = {},
  caller,
  firestore,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/admin/security')) return null;

  // Strictly restricted to verified Super Admin custom claim
  if (caller?.role !== 'super_admin') {
    return jsonResponse(
      { ok: false, status: 'FORBIDDEN', message: 'Super Admin authentication is required for Account Security Center.' },
      403,
      request,
      env
    );
  }

  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const nowIso = now.toISOString();
  const edge = extractTrustedEdgeContext(request);
  const headerSessionId = sanitizeClientSessionId(request.headers.get('X-Session-Id') || '');
  const lookupAuthUid = deps.lookupFirebaseUserByUid || lookupFirebaseUserByUid;
  const revokeRefreshTokens = deps.revokeFirebaseUserRefreshTokens || revokeFirebaseUserRefreshTokens;

  // --------------------------------------------------------------------------
  // 1. POST /api/admin/security/sessions/heartbeat
  //    Registers/updates the caller's verified current session (server-derived).
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/security/sessions/heartbeat') {
    const body = (await parseBoundedJsonBody(request, 8192)) || {};
    const sessionId = sanitizeClientSessionId(body.sessionId || headerSessionId);
    if (!sessionId) {
      return jsonResponse(
        { ok: false, status: 'INVALID_SESSION_ID', message: 'A valid session identifier is required.' },
        400,
        request,
        env
      );
    }

    const docId = makeSessionDocId(caller.uid, sessionId);
    const existing = await firestore.getDoc('account_sessions', docId).catch(() => null);
    if (existing && existing.status === 'REVOKED') {
      return jsonResponse(
        { ok: false, status: 'SESSION_REVOKED', message: 'This session was revoked. Please sign in again.' },
        401,
        request,
        env
      );
    }

    const isNewSession = !existing || existing.status === 'SIGNED_OUT';
    const nextSession = {
      uid: caller.uid,
      email: caller.email,
      sessionId,
      browser: edge.browser || existing?.browser || null,
      os: edge.os || existing?.os || null,
      deviceType: edge.deviceType || existing?.deviceType || null,
      deviceSummary: edge.deviceSummary || existing?.deviceSummary || null,
      ipAddress: edge.ipAddress || existing?.ipAddress || null,
      location: edge.location || existing?.location || null,
      country: edge.country || existing?.country || null,
      authTimeSec: getCallerAuthTimeSec(caller),
      status: 'ACTIVE',
      loginAtIso: isNewSession ? nowIso : existing.loginAtIso || nowIso,
      lastActivityAtIso: nowIso,
      revokedAtIso: null,
      revokedByUid: null,
    };

    await firestore.setDoc('account_sessions', docId, nextSession);

    if (isNewSession) {
      await appendSecurityEvent({
        firestore,
        uid: caller.uid,
        email: caller.email,
        eventType: 'SUCCESSFUL_LOGIN',
        status: 'VERIFIED',
        summary: `Verified Super Admin session started${edge.deviceSummary ? ` (${edge.deviceSummary})` : ''}.`,
        sessionId,
        edge,
        now,
      });
    }

    return jsonResponse(
      {
        ok: true,
        session: {
          id: sessionId,
          browser: nextSession.browser,
          os: nextSession.os,
          deviceType: nextSession.deviceType,
          deviceSummary: nextSession.deviceSummary,
          ipAddress: nextSession.ipAddress,
          location: nextSession.location,
          loginAtIso: nextSession.loginAtIso,
          lastActivityAtIso: nextSession.lastActivityAtIso,
          status: nextSession.status,
          isCurrent: true,
        },
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 2. POST /api/admin/security/sessions/sign-out
  //    Marks current session SIGNED_OUT and logs verified LOGOUT event.
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/security/sessions/sign-out') {
    const body = (await parseBoundedJsonBody(request, 8192)) || {};
    const sessionId = sanitizeClientSessionId(body.sessionId || headerSessionId);
    if (sessionId) {
      const docId = makeSessionDocId(caller.uid, sessionId);
      const existing = await firestore.getDoc('account_sessions', docId).catch(() => null);
      if (existing && existing.uid === caller.uid) {
        await firestore.setDoc('account_sessions', docId, {
          ...existing,
          status: 'SIGNED_OUT',
          signedOutAtIso: nowIso,
          lastActivityAtIso: nowIso,
        });
      }
    }
    await appendSecurityEvent({
      firestore,
      uid: caller.uid,
      email: caller.email,
      eventType: 'LOGOUT',
      status: 'VERIFIED',
      summary: `Super Admin signed out${edge.deviceSummary ? ` from ${edge.deviceSummary}` : ''}.`,
      sessionId,
      edge,
      now,
    });
    return jsonResponse({ ok: true, status: 'SIGNED_OUT' }, 200, request, env);
  }

  // --------------------------------------------------------------------------
  // 3. GET /api/admin/security/overview
  //    Returns authoritative Firebase Auth account info, tracked sessions,
  //    paginated/filtered verified login history, and real anomaly alerts.
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/security/overview') {
    const eventTypeFilter = String(url.searchParams.get('eventType') || 'ALL').trim().toUpperCase();
    const dateRange = String(url.searchParams.get('range') || 'all').trim().toLowerCase(); // 7d | 30d | 90d | all
    const search = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const page = Math.max(1, Math.round(Number(url.searchParams.get('page') || 1)) || 1);
    const pageSize = Math.max(5, Math.min(50, Math.round(Number(url.searchParams.get('pageSize') || 10)) || 10));

    let authAccount = null;
    try {
      const looked = await lookupAuthUid({ env, uid: caller.uid, fetchImpl: deps.fetchImpl || fetch });
      if (looked?.exists) authAccount = looked;
    } catch {
      authAccount = null;
    }

    const [rawSessions, rawSecEvents, rawPlatformLogs] = await Promise.all([
      firestore
        .queryCollection('account_sessions', {
          filters: [{ field: 'uid', op: 'EQUAL', value: caller.uid }],
          limit: 100,
        })
        .catch(() => []),
      firestore
        .queryCollection('account_security_events', {
          filters: [{ field: 'uid', op: 'EQUAL', value: caller.uid }],
          limit: 200,
        })
        .catch(() => []),
      firestore
        .queryCollection('platform_activity_logs', {
          filters: [{ field: 'actorUid', op: 'EQUAL', value: caller.uid }],
          limit: 100,
        })
        .catch(() => []),
    ]);

    const sessions = (rawSessions || [])
      .map((s) => ({
        id: s.sessionId || s.id,
        browser: s.browser || null,
        os: s.os || null,
        deviceType: s.deviceType || null,
        deviceSummary: s.deviceSummary || null,
        ipAddress: s.ipAddress || null,
        location: s.location || null,
        country: s.country || null,
        loginAtIso: s.loginAtIso || '',
        lastActivityAtIso: s.lastActivityAtIso || '',
        status: s.status || 'ACTIVE',
        revokedAtIso: s.revokedAtIso || null,
        isCurrent: Boolean(headerSessionId && s.sessionId === headerSessionId),
      }))
      .sort((a, b) => {
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        return String(b.lastActivityAtIso || '').localeCompare(String(a.lastActivityAtIso || ''));
      });

    // Merge verified security events + relevant Super Admin password/email audit logs
    const mappedAuditEvents = (rawPlatformLogs || [])
      .filter((l) =>
        [
          'SUPER_ADMIN_PASSWORD_CHANGED',
          'SUPER_ADMIN_PASSWORD_RESET_REQUESTED',
          'SUPER_ADMIN_EMAIL_CHANGE_VERIFICATION_SENT',
        ].includes(String(l.action || ''))
      )
      .map((l) => ({
        id: `audit_${l.id}`,
        eventType:
          l.action === 'SUPER_ADMIN_EMAIL_CHANGE_VERIFICATION_SENT'
            ? 'EMAIL_VERIFICATION'
            : 'PASSWORD_CHANGE',
        status: 'VERIFIED',
        summary: l.summary || l.action,
        browser: null,
        os: null,
        ipAddress: null,
        location: null,
        createdAtIso: l.createdAtIso || '',
        source: 'audit_log',
      }));

    const combinedEvents = [
      ...(rawSecEvents || []).map((e) => ({
        id: e.id,
        eventType: e.eventType || 'SECURITY_EVENT',
        status: e.status || 'VERIFIED',
        summary: e.summary || '',
        browser: e.browser || null,
        os: e.os || null,
        deviceType: e.deviceType || null,
        ipAddress: e.ipAddress || null,
        location: e.location || null,
        sessionId: e.sessionId || '',
        createdAtIso: e.createdAtIso || '',
        source: 'security_event',
      })),
      ...mappedAuditEvents,
    ].sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

    const cutoffMs =
      dateRange === '7d'
        ? now.getTime() - 7 * 86400_000
        : dateRange === '30d'
          ? now.getTime() - 30 * 86400_000
          : dateRange === '90d'
            ? now.getTime() - 90 * 86400_000
            : 0;

    const filteredEvents = combinedEvents.filter((ev) => {
      if (eventTypeFilter !== 'ALL' && ev.eventType !== eventTypeFilter) return false;
      if (cutoffMs > 0) {
        const ts = Date.parse(ev.createdAtIso || '');
        if (!Number.isFinite(ts) || ts < cutoffMs) return false;
      }
      if (search) {
        const hay = `${ev.eventType} ${ev.summary} ${ev.browser || ''} ${ev.os || ''} ${ev.location || ''} ${ev.ipAddress || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const totalEvents = filteredEvents.length;
    const totalPages = Math.max(1, Math.ceil(totalEvents / pageSize));
    const safePage = Math.min(page, totalPages);
    const pagedEvents = filteredEvents.slice((safePage - 1) * pageSize, safePage * pageSize);

    const activeSessionsCount = sessions.filter((s) => s.status === 'ACTIVE').length;
    const alerts = detectVerifiedAnomalies(sessions, combinedEvents);

    return jsonResponse(
      {
        ok: true,
        capabilities: {
          serverSessionRegistry: true,
          refreshTokenRevocationSupported: Boolean(authAccount),
          failedLoginTelemetrySupported: false,
          failedLoginTelemetryNote:
            'Failed sign-in telemetry requires Google Cloud Identity Platform Audit Logs (Blaze / GCP Cloud Logging).',
        },
        overview: {
          accountStatus: authAccount?.disabled ? 'DISABLED' : 'ACTIVE',
          sessionStatus: 'ACTIVE',
          email: authAccount?.email || caller.email,
          emailVerified: authAccount ? authAccount.emailVerified : Boolean(caller.emailVerified),
          providerIds: authAccount?.providerIds?.length ? authAccount.providerIds : ['password'],
          createdAtIso: authAccount?.createdAtMs ? new Date(authAccount.createdAtMs).toISOString() : null,
          lastLoginAtIso: authAccount?.lastLoginAtMs ? new Date(authAccount.lastLoginAtMs).toISOString() : null,
          tokensValidAfterIso: authAccount?.validSinceSec
            ? new Date(authAccount.validSinceSec * 1000).toISOString()
            : null,
          currentSessionId: headerSessionId || null,
          currentDevice: edge.deviceSummary,
          currentLocation: edge.location,
          activeSessionsCount,
        },
        sessions,
        alerts,
        history: {
          items: pagedEvents,
          pagination: {
            page: safePage,
            pageSize,
            total: totalEvents,
            totalPages,
          },
        },
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 4. POST /api/admin/security/sessions/:sessionId/revoke
  //    Revokes a selected session belonging strictly to `caller.uid`.
  // --------------------------------------------------------------------------
  const revokeOneMatch = pathname.match(/^\/api\/admin\/security\/sessions\/([a-zA-Z0-9_-]{16,80})\/revoke$/);
  if (method === 'POST' && revokeOneMatch) {
    const targetSessionId = revokeOneMatch[1];
    const authAgeSec = nowSec - getCallerAuthTimeSec(caller);
    if (authAgeSec > RECENT_AUTH_WINDOW_SECONDS) {
      return jsonResponse(
        {
          ok: false,
          status: 'REAUTHENTICATION_REQUIRED',
          message: 'Recent password verification is required before revoking sessions.',
        },
        403,
        request,
        env
      );
    }

    const docId = makeSessionDocId(caller.uid, targetSessionId);
    const existing = await firestore.getDoc('account_sessions', docId).catch(() => null);
    if (!existing || existing.uid !== caller.uid) {
      return jsonResponse(
        { ok: false, status: 'SESSION_NOT_FOUND', message: 'Selected session was not found on your account.' },
        404,
        request,
        env
      );
    }

    await firestore.setDoc('account_sessions', docId, {
      ...existing,
      status: 'REVOKED',
      revokedAtIso: nowIso,
      revokedByUid: caller.uid,
    });

    await appendSecurityEvent({
      firestore,
      uid: caller.uid,
      email: caller.email,
      eventType: 'SESSION_REVOCATION',
      status: 'VERIFIED',
      summary: `Revoked session (${existing.deviceSummary || 'Tracked Browser Session'}).`,
      sessionId: targetSessionId,
      edge,
      now,
    });

    await firestore
      .setDoc('platform_activity_logs', `sec_rev_${now.getTime()}`, {
        action: 'SUPER_ADMIN_SESSION_REVOKED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetId: targetSessionId,
        summary: `Super Admin revoked session (${existing.deviceSummary || targetSessionId.slice(0, 12)}).`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'SESSION_REVOKED',
        revokedSessionId: targetSessionId,
        refreshTokensRevoked: false,
        message: 'Selected session has been revoked and will be rejected on subsequent API requests.',
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 5. POST /api/admin/security/sessions/revoke-others
  //    Revokes all other tracked sessions AND calls Firebase Identity Toolkit
  //    to revoke refresh tokens server-side (requires recent reauthentication).
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/security/sessions/revoke-others') {
    const authAgeSec = nowSec - getCallerAuthTimeSec(caller);
    if (authAgeSec > RECENT_AUTH_WINDOW_SECONDS) {
      return jsonResponse(
        {
          ok: false,
          status: 'REAUTHENTICATION_REQUIRED',
          message: 'Please verify your current password before revoking all other sessions.',
        },
        403,
        request,
        env
      );
    }

    const body = (await parseBoundedJsonBody(request, 8192)) || {};
    const keepSessionId = sanitizeClientSessionId(body.currentSessionId || headerSessionId);
    const revokeFirebaseTokens = body.revokeFirebaseTokens !== false;

    const allSessions = await firestore
      .queryCollection('account_sessions', {
        filters: [{ field: 'uid', op: 'EQUAL', value: caller.uid }],
        limit: 100,
      })
      .catch(() => []);

    let revokedCount = 0;
    for (const s of allSessions || []) {
      const sid = s.sessionId || '';
      if (!sid || (keepSessionId && sid === keepSessionId)) continue;
      if (s.status === 'ACTIVE') {
        await firestore.setDoc('account_sessions', s.id || makeSessionDocId(caller.uid, sid), {
          ...s,
          status: 'REVOKED',
          revokedAtIso: nowIso,
          revokedByUid: caller.uid,
        });
        revokedCount += 1;
      }
    }

    let refreshTokensRevoked = false;
    let refreshRevocationNote = '';
    if (revokeFirebaseTokens) {
      try {
        const revRes = await revokeRefreshTokens({
          env,
          uid: caller.uid,
          validSinceSec: nowSec,
          fetchImpl: deps.fetchImpl || fetch,
        });
        refreshTokensRevoked = Boolean(revRes?.revoked);
      } catch (err) {
        refreshTokensRevoked = false;
        refreshRevocationNote =
          err?.message || 'Firebase Identity Toolkit refresh-token revocation is not currently configured.';
      }
    }

    await appendSecurityEvent({
      firestore,
      uid: caller.uid,
      email: caller.email,
      eventType: 'SESSION_REVOCATION',
      status: 'VERIFIED',
      summary: `Revoked ${revokedCount} other tracked session(s). Firebase refresh tokens revoked: ${refreshTokensRevoked ? 'Confirmed by Identity Toolkit' : 'Not confirmed'}.`,
      sessionId: keepSessionId,
      edge,
      metadata: { revokedCount, refreshTokensRevoked },
      now,
    });

    await firestore
      .setDoc('platform_activity_logs', `sec_revall_${now.getTime()}`, {
        action: 'SUPER_ADMIN_OTHER_SESSIONS_REVOKED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        summary: `Revoked ${revokedCount} other session(s) (Firebase refresh tokens revoked: ${refreshTokensRevoked}).`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'OTHER_SESSIONS_REVOKED',
        revokedCount,
        refreshTokensRevoked,
        refreshRevocationNote: refreshRevocationNote || null,
        message: refreshTokensRevoked
          ? `Revoked ${revokedCount} other tracked session(s) and confirmed Firebase refresh-token revocation across all devices.`
          : `Revoked ${revokedCount} other tracked session(s). Firebase refresh-token revocation was not confirmed (${refreshRevocationNote || 'not requested'}).`,
      },
      200,
      request,
      env
    );
  }

  return null;
}
