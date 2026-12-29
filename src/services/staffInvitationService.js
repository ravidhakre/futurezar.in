/**
 * FutureZar — Staff Invitation Frontend Service (Cloudflare Worker API Client)
 *
 * Security Invariants:
 * 1. Never writes to `staff_profiles` or `staff_invitations` directly from the browser.
 * 2. All RBAC, role caps, permission ceilings, token validation, and Firebase Auth UID
 *    consistency are enforced server-side on the Cloudflare Worker.
 */

import { auth } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

function getWorkerBaseUrl() {
  const base = resolveVideoApiBaseUrl();
  if (!base) {
    throw new Error('Cloudflare Worker API URL is not configured (VITE_VIDEO_API_BASE_URL).');
  }
  return base.replace(/\/+$/, '');
}

async function getBearerHeader() {
  const user = auth?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    throw new Error('Please sign in to manage staff invitations.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

async function requestJson(path, { method = 'GET', body, authenticated = false } = {}) {
  const base = getWorkerBaseUrl();
  const authHeaders = authenticated ? await getBearerHeader() : {};
  const resp = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...authHeaders,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.ok === false) {
    const err = new Error(data.message || `Request failed (${resp.status}).`);
    err.status = resp.status;
    err.code = data.status || 'REQUEST_FAILED';
    err.payload = data;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Authenticated Super Admin & Authorized HR APIs
// ---------------------------------------------------------------------------
export async function fetchStaffInvitations() {
  return requestJson('/api/staff-invitations', { method: 'GET', authenticated: true });
}

export async function createStaffInvitation(payload) {
  return requestJson('/api/staff-invitations', {
    method: 'POST',
    body: payload,
    authenticated: true,
  });
}

export async function resendStaffInvitation(inviteId) {
  return requestJson(`/api/staff-invitations/${encodeURIComponent(inviteId)}/resend`, {
    method: 'POST',
    body: {},
    authenticated: true,
  });
}

export async function revokeStaffInvitation(inviteId) {
  return requestJson(`/api/staff-invitations/${encodeURIComponent(inviteId)}/revoke`, {
    method: 'POST',
    body: {},
    authenticated: true,
  });
}

// ---------------------------------------------------------------------------
// Public Token-Bound Staff Onboarding Acceptance APIs
// ---------------------------------------------------------------------------
export async function validateStaffInvitationToken(token) {
  return requestJson('/api/staff-invitations/validate', {
    method: 'POST',
    body: { token },
    authenticated: false,
  });
}

export async function requestStaffInvitationOtp({ token, email }) {
  return requestJson('/api/staff-invitations/otp/request', {
    method: 'POST',
    body: { token, email },
    authenticated: false,
  });
}

export async function acceptStaffInvitation({
  token,
  email,
  password = '',
  confirmPassword = '',
  otpCode = '',
  acceptTerms = false,
}) {
  return requestJson('/api/staff-invitations/accept', {
    method: 'POST',
    body: { token, email, password, confirmPassword, otpCode, acceptTerms },
    authenticated: false,
  });
}
