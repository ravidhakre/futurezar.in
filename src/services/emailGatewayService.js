/**
 * FutureZar — Frontend Client Adapter for Centralized Cloudflare Worker Email Gateway
 *
 * Security Invariants:
 * 1. NEVER sends emails directly from React and NEVER holds SMTP or Email API secrets.
 * 2. Calls Cloudflare Worker endpoints (`VITE_VIDEO_API_BASE_URL` / `VITE_API_BASE_URL`).
 * 3. Fails closed honestly when the Worker URL or server-side email provider is not configured.
 * 4. Admin settings stored in Firestore `system_config/email_settings` contain ONLY non-secret
 *    operational toggles (activation switches, default language) — NEVER provider API keys.
 */

import { auth } from '../lib/firebase';
import { callUpdateSystemConfig } from './hrAndAdminService';

export function getEmailApiBaseUrl() {
  if (typeof import.meta === 'undefined' || !import.meta.env) return '';
  const explicit = String(import.meta.env.VITE_API_BASE_URL || '').trim();
  const workerBase = String(import.meta.env.VITE_VIDEO_API_BASE_URL || '').trim();
  return (explicit || workerBase).replace(/\/+$/, '');
}

async function getBearerHeader(authInstance = auth) {
  const user = authInstance?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    throw new Error('Authentication required to access FutureZar email gateway.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

export async function fetchAdminEmailStatus({ authInstance = auth, fetchImpl = fetch, apiBaseUrl = '' } = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      configured: false,
      status: 'WORKER_NOT_CONFIGURED',
      provider: 'unconfigured',
      recommendedProvider: 'resend',
      missingSecrets: ['VITE_VIDEO_API_BASE_URL (frontend Worker URL)', 'EMAIL_PROVIDER', 'EMAIL_API_KEY'],
      senders: [],
      templates: [],
      message: 'Cloudflare Worker API URL is not configured in this build.',
    };
  }

  try {
    const authHeaders = await getBearerHeader(authInstance);
    const resp = await fetchImpl(`${base}/api/email/status`, {
      method: 'GET',
      headers: { ...authHeaders, Accept: 'application/json' },
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch (err) {
    return {
      ok: false,
      configured: false,
      status: 'NETWORK_ERROR',
      provider: 'unconfigured',
      message: err?.message || 'Unable to reach FutureZar email gateway.',
    };
  }
}

export async function fetchAdminEmailLogs({
  status = '',
  templateKey = '',
  limit = 50,
  authInstance = auth,
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return { ok: false, count: 0, logs: [], status: 'WORKER_NOT_CONFIGURED' };
  }

  try {
    const authHeaders = await getBearerHeader(authInstance);
    const params = new URLSearchParams({ limit: String(limit) });
    if (status) params.set('status', status);
    if (templateKey) params.set('templateKey', templateKey);

    const resp = await fetchImpl(`${base}/api/email/logs?${params.toString()}`, {
      method: 'GET',
      headers: { ...authHeaders, Accept: 'application/json' },
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok && Boolean(data.ok), count: data.count || 0, logs: data.logs || [], status: data.status || '' };
  } catch {
    return { ok: false, count: 0, logs: [], status: 'NETWORK_ERROR' };
  }
}

export async function sendTransactionalEmailViaWorker({
  templateKey,
  to,
  language = 'en',
  variables = {},
  idempotencyKey = '',
  workflowRef = '',
  authInstance = auth,
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      delivered: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Cloudflare Worker API URL is not configured.',
    };
  }

  try {
    const authHeaders = await getBearerHeader(authInstance);
    const resp = await fetchImpl(`${base}/api/email/send`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        templateKey,
        to,
        language,
        variables,
        idempotencyKey,
        workflowRef,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch (err) {
    return {
      ok: false,
      delivered: false,
      status: 'NETWORK_ERROR',
      message: err?.message || 'Unable to reach email gateway.',
    };
  }
}

export async function sendBrandedVerificationEmailViaWorker({
  user,
  recipientName = '',
  continueUrl = '',
  language = 'en',
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base || !user || typeof user.getIdToken !== 'function') {
    return { ok: false, delivered: false, status: 'WORKER_NOT_CONFIGURED' };
  }

  try {
    const token = await user.getIdToken();
    const resp = await fetchImpl(`${base}/api/email/send-verification`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        recipientName: recipientName || user.displayName || '',
        continueUrl,
        language,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch {
    return { ok: false, delivered: false, status: 'NETWORK_ERROR' };
  }
}

export async function requestContactEmailOtp({
  email,
  fullName = '',
  language = 'en',
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      delivered: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Automated email OTP verification is not configured yet. Please email contact@thefuturezar.ai directly.',
    };
  }

  try {
    const resp = await fetchImpl(`${base}/api/email/contact-otp/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ email, fullName, language }),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch {
    return {
      ok: false,
      delivered: false,
      status: 'NETWORK_ERROR',
      message: 'Unable to send verification code right now. Please try again shortly.',
    };
  }
}

export async function verifyContactEmailOtp({
  otpSessionId,
  email,
  otpCode,
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      verified: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Verification service is not configured yet.',
    };
  }

  try {
    const resp = await fetchImpl(`${base}/api/email/contact-otp/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ otpSessionId, email, otpCode }),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch {
    return {
      ok: false,
      verified: false,
      status: 'NETWORK_ERROR',
      message: 'Unable to verify OTP right now. Please try again.',
    };
  }
}

export async function submitPublicContactInquiry({
  fullName,
  email,
  mobile = '',
  organization = '',
  inquiryType,
  programTier = '',
  datasetCategory = '',
  recordingHours = '',
  message,
  language = 'en',
  website = '',
  otpSessionId = '',
  verificationToken = '',
  requireOtp = false,
  idempotencyKey = '',
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getEmailApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      delivered: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Automated email dispatch is not configured yet. Please email contact@thefuturezar.ai directly.',
    };
  }

  try {
    const resp = await fetchImpl(`${base}/api/email/contact-inquiry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        fullName,
        email,
        mobile,
        organization,
        inquiryType,
        programTier,
        datasetCategory,
        recordingHours,
        message,
        language,
        website,
        otpSessionId,
        verificationToken,
        requireOtp,
        idempotencyKey,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch {
    return {
      ok: false,
      delivered: false,
      status: 'NETWORK_ERROR',
      message: 'Unable to reach FutureZar contact service right now. Please email contact@thefuturezar.ai directly.',
    };
  }
}

/**
 * Persists strictly non-secret email configuration toggles to `system_config/email_settings`
 * via existing Super-Admin-only Firestore write path (never stores API keys or credentials).
 */
export async function saveAdminEmailSettings({
  enabled = true,
  defaultLanguage = 'en',
  disabledTemplates = [],
  disabledSenders = [],
  reason = '',
}) {
  return callUpdateSystemConfig({
    configId: 'email_settings',
    reason: String(reason || '').trim(),
    settings: {
      enabled: Boolean(enabled),
      defaultLanguage: defaultLanguage === 'hi' ? 'hi' : 'en',
      disabledTemplates: Array.isArray(disabledTemplates) ? disabledTemplates : [],
      disabledSenders: Array.isArray(disabledSenders) ? disabledSenders : [],
      updatedAtIso: new Date().toISOString(),
    },
  });
}
