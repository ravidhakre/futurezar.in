/**
 * FutureZar — Stage 5 Frontend Service Adapter
 * Orders, Verified Payments, Paid Dataset Entitlements & Private B2 Downloads
 *
 * Security Invariants:
 * 1. NEVER holds payment gateway secrets, webhook secrets, or permanent B2 dataset URLs.
 * 2. NEVER passes client-supplied payable amounts or raw B2 object keys as authoritative.
 * 3. Fails closed honestly when Worker or Payment Gateway secrets are unconfigured.
 */

import { auth } from '../lib/firebase';
import { callUpdateSystemConfig } from './hrAndAdminService';
import { getMarketplaceApiBaseUrl } from './marketplaceService';

async function authedStage5Fetch(
  path,
  { method = 'GET', body = null, authInstance = auth, fetchImpl = fetch, apiBaseUrl = '' } = {}
) {
  const base = (apiBaseUrl || getMarketplaceApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Cloudflare Worker API URL is not configured in this build.',
    };
  }
  const user = authInstance?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    return { ok: false, status: 'UNAUTHENTICATED', message: 'Sign in with an approved account to continue.' };
  }
  try {
    const token = await user.getIdToken();
    const resp = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch (err) {
    return { ok: false, status: 'NETWORK_ERROR', message: err?.message || 'Unable to reach payment API.' };
  }
}

// ============================================================================
// CORPORATE CLIENT — ORDERS, PAYMENTS, ENTITLEMENTS, DOWNLOADS & REFUNDS
// ============================================================================
export function createOrderFromAcceptedQuotation(quotationId, opts = {}) {
  return authedStage5Fetch('/api/payments/orders', { method: 'POST', body: { quotationId }, ...opts });
}
export function fetchClientOrders({ page = 1, pageSize = 15, ...opts } = {}) {
  return authedStage5Fetch(`/api/payments/orders?page=${page}&pageSize=${pageSize}`, opts);
}
export function fetchClientPaymentHistory({ page = 1, pageSize = 15, ...opts } = {}) {
  return authedStage5Fetch(`/api/payments/history?page=${page}&pageSize=${pageSize}`, opts);
}
export function initiateClientOrderPayment(orderId, opts = {}) {
  return authedStage5Fetch(`/api/payments/orders/${encodeURIComponent(orderId)}/initiate`, { method: 'POST', body: {}, ...opts });
}
export function verifyClientOrderPayment(orderId, providerPaymentId = '', opts = {}) {
  return authedStage5Fetch(`/api/payments/orders/${encodeURIComponent(orderId)}/verify`, {
    method: 'POST',
    body: { providerPaymentId },
    ...opts,
  });
}
export function submitClientRefundRequest(orderId, reason, opts = {}) {
  return authedStage5Fetch(`/api/payments/orders/${encodeURIComponent(orderId)}/refund-request`, {
    method: 'POST',
    body: { reason },
    ...opts,
  });
}
export function fetchClientRefunds(opts = {}) {
  return authedStage5Fetch('/api/payments/refunds', opts);
}
export function fetchClientEntitlements(opts = {}) {
  return authedStage5Fetch('/api/entitlements', opts);
}
export function fetchClientDownloadHistory(opts = {}) {
  return authedStage5Fetch('/api/entitlements/download-history', opts);
}
export function requestAuthorizedDatasetDownloadUrl(entitlementId, fileId = '', opts = {}) {
  return authedStage5Fetch(`/api/entitlements/${encodeURIComponent(entitlementId)}/download-url`, {
    method: 'POST',
    body: fileId ? { fileId } : {},
    ...opts,
  });
}

// ============================================================================
// SUPER ADMIN — PAYMENTS, REFUNDS, ENTITLEMENTS, DELIVERABLES & RECONCILIATION
// ============================================================================
export function fetchAdminPaymentHealth(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/health', opts);
}
export function fetchAdminOrders({ status = '', page = 1, pageSize = 20, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'All') p.set('status', status);
  return authedStage5Fetch(`/api/admin/payments/orders?${p.toString()}`, opts);
}
export function fetchAdminPaymentTransactions(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/transactions', opts);
}
export function fetchAdminRefunds(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/refunds', opts);
}
export function processAdminRefundRequest(refundId, payload, opts = {}) {
  return authedStage5Fetch(`/api/admin/payments/refunds/${encodeURIComponent(refundId)}/process`, {
    method: 'POST',
    body: payload,
    ...opts,
  });
}
export function fetchAdminEntitlements(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/entitlements', opts);
}
export function updateAdminEntitlement(entitlementId, payload, opts = {}) {
  return authedStage5Fetch(`/api/admin/payments/entitlements/${encodeURIComponent(entitlementId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}
export function fetchAdminDownloadLogs(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/download-logs', opts);
}
export function fetchAdminPaymentAuditLogs(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/audit-logs', opts);
}
export function runAdminPaymentReconciliation(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/reconcile', { method: 'POST', body: {}, ...opts });
}
export function fetchAdminDeliverables(opts = {}) {
  return authedStage5Fetch('/api/admin/payments/deliverables', opts);
}
export async function uploadAdminDeliverableToPrivateB2({ datasetId, file, fetchImpl = fetch, ...opts }) {
  const pre = await authedStage5Fetch('/api/admin/payments/deliverables/presign', {
    method: 'POST',
    body: { datasetId, fileName: file.name },
    fetchImpl,
    ...opts,
  });
  if (!pre.ok || !pre.uploadUrl) return pre;
  const putResp = await fetchImpl(pre.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': pre.contentType || 'application/octet-stream', ...(pre.requiredHeaders || {}) },
    body: file,
  });
  if (!putResp.ok) return { ok: false, status: 'B2_UPLOAD_FAILED', message: `B2 deliverable upload failed (HTTP ${putResp.status}).` };
  return {
    ok: true,
    storageObjectKey: pre.objectKey,
    extension: pre.extension,
    contentType: pre.contentType,
    fileSizeBytes: file.size,
  };
}
export function registerAdminDeliverable(payload, opts = {}) {
  return authedStage5Fetch('/api/admin/payments/deliverables', { method: 'POST', body: payload, ...opts });
}
export function saveAdminPaymentNonSecretSettings(settings) {
  return callUpdateSystemConfig('payment_settings', {
    enabled: Boolean(settings.enabled),
    activeProvider: String(settings.activeProvider || '').trim().toLowerCase(),
    mode: settings.mode === 'live' ? 'live' : 'sandbox',
    defaultAccessDurationDays: Number(settings.defaultAccessDurationDays || 30),
    defaultMaxDownloads: Number(settings.defaultMaxDownloads || 5),
    updatedAt: new Date().toISOString(),
  });
}
