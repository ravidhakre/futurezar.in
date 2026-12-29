/**
 * FutureZar — Account Lifecycle & Data Control Frontend Service
 *
 * Connects the Account Lifecycle & Data Control Center to the authenticated
 * backend governance endpoints (`/api/admin/lifecycle/*`).
 *
 * Security Invariants:
 * 1. Always reauthenticates via current password + refreshes ID token before any
 *    ownership transfer, deactivation, deletion, or approval/rejection action.
 * 2. Never fabricates secondary Root Admins, export history, or request history.
 * 3. Honestly reports `backendConfigured: false` if backend routes are not yet deployed.
 * 4. Preserves existing local personal-profile JSON export as a safe fallback.
 */

import { auth } from '../lib/firebase';
import { reauthenticateCurrentUser } from '../lib/firebaseAuth';
import { getOrCreateBrowserSessionId } from './accountSecurityService';
import { buildSuperAdminPersonalExport } from './superAdminAccountService';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

function getWorkerBaseUrl() {
  return String(resolveVideoApiBaseUrl() || '')
    .trim()
    .replace(/\/+$/, '');
}

async function lifecycleRequest(path, { method = 'GET', body, forceRefreshToken = false } = {}) {
  const baseUrl = getWorkerBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      backendConfigured: false,
      status: 'NOT_CONFIGURED',
      message: 'Account governance backend service is not configured in this environment.',
    };
  }

  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in as a Root Administrator to manage account lifecycle controls.');
  }

  const idToken = await currentUser.getIdToken(forceRefreshToken);
  const sessionId = getOrCreateBrowserSessionId();

  const headers = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };
  if (sessionId) headers['X-Session-Id'] = sessionId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let resp;
  try {
    resp = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    return {
      ok: false,
      backendConfigured: false,
      status: 'BACKEND_UNREACHABLE',
      message: 'Account governance backend service is currently unreachable.',
    };
  }

  const data = await resp.json().catch(() => ({}));
  if (resp.status === 404 && String(data?.message || '').toLowerCase().includes('unsupported route')) {
    return {
      ok: false,
      backendConfigured: false,
      status: 'ROUTE_NOT_DEPLOYED',
      message: 'Account governance backend endpoints are not yet deployed on this environment.',
    };
  }

  if (!resp.ok) {
    const err = new Error(data?.message || `Governance request failed (${resp.status}).`);
    err.code = data?.status || `HTTP_${resp.status}`;
    err.httpStatus = resp.status;
    err.blockingReasons = Array.isArray(data?.blockingReasons) ? data.blockingReasons : [];
    throw err;
  }

  return { backendConfigured: true, ...data };
}

export async function fetchAccountLifecycleOverview() {
  return lifecycleRequest('/api/admin/lifecycle/overview', { method: 'GET' });
}

export async function generatePersonalDataExport() {
  const res = await lifecycleRequest('/api/admin/lifecycle/export', { method: 'POST' });
  if (res.backendConfigured && res.ok && res.data) {
    return {
      backendRecorded: true,
      exportRecord: res.exportRecord,
      data: res.data,
    };
  }
  // Safe fallback to existing personal profile JSON export (no secrets/tokens)
  const fallbackData = await buildSuperAdminPersonalExport();
  return {
    backendRecorded: false,
    exportRecord: {
      id: `local_${Date.now()}`,
      generatedAtIso: fallbackData.exportedAt,
      format: 'JSON',
    },
    data: {
      ...fallbackData,
      exportScope:
        'Personal administrator profile record only. This file is NOT a full platform or database backup.',
    },
  };
}

export async function requestRootOwnershipTransfer({
  currentPassword,
  targetEmail,
  reason,
  typedConfirmation,
}) {
  await reauthenticateCurrentUser(currentPassword);
  return lifecycleRequest('/api/admin/lifecycle/ownership-transfer/request', {
    method: 'POST',
    forceRefreshToken: true,
    body: { targetEmail, reason, typedConfirmation },
  });
}

export async function requestAccountDeactivation({
  currentPassword,
  reason,
  typedConfirmation,
}) {
  await reauthenticateCurrentUser(currentPassword);
  return lifecycleRequest('/api/admin/lifecycle/deactivation/request', {
    method: 'POST',
    forceRefreshToken: true,
    body: { reason, typedConfirmation },
  });
}

export async function requestPermanentAccountDeletion({
  currentPassword,
  reason,
  typedConfirmation,
  acknowledgedIrreversible,
}) {
  await reauthenticateCurrentUser(currentPassword);
  return lifecycleRequest('/api/admin/lifecycle/deletion/request', {
    method: 'POST',
    forceRefreshToken: true,
    body: { reason, typedConfirmation, acknowledgedIrreversible },
  });
}

export async function decideLifecycleRequest({
  requestId,
  currentPassword,
  decision, // 'APPROVE' | 'REJECT'
  decisionNotes,
}) {
  await reauthenticateCurrentUser(currentPassword);
  return lifecycleRequest(`/api/admin/lifecycle/requests/${encodeURIComponent(requestId)}/decide`, {
    method: 'POST',
    forceRefreshToken: true,
    body: { decision, decisionNotes },
  });
}

export async function cancelLifecycleRequest({ requestId, reason }) {
  return lifecycleRequest(`/api/admin/lifecycle/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: 'POST',
    body: { reason },
  });
}
