/**
 * FutureZar — Stage 6 Candidate Finance, PAN/Bank Verification & Payout Frontend Service
 *
 * Calls Cloudflare Worker `/api/candidate-finance/*` and `/api/admin/candidate-finance/*`
 * using the signed-in user's Firebase Auth ID token.
 * Completely separate from Stage 5 client commerce (`paymentsAndEntitlementsService.js`).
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

async function getBearerToken() {
  const user = auth?.currentUser;
  if (!user) throw new Error('Please sign in to continue.');
  return user.getIdToken();
}

async function workerRequest(path, { method = 'GET', body } = {}) {
  const token = await getBearerToken();
  const base = getWorkerBaseUrl();
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = { ok: false, message: `Unexpected server response (${res.status}).` };
  }
  if (!res.ok || data.ok === false) {
    const err = new Error(data.message || `Request failed (${res.status}).`);
    err.status = res.status;
    err.code = data.status || data.code || 'REQUEST_FAILED';
    err.payload = data;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------------------
// Candidate Self-Service Finance & KYC APIs
// ---------------------------------------------------------------------------
export async function fetchCandidateFinanceSummary() {
  return workerRequest('/api/candidate-finance/summary');
}

export async function submitCandidatePanVerification({ panNumber, holderName, consentAccepted }) {
  return workerRequest('/api/candidate-finance/pan', {
    method: 'POST',
    body: { panNumber, holderName, consentAccepted },
  });
}

export async function submitCandidateBankVerification({
  accountHolderName,
  bankName,
  branchName = '',
  accountNumber,
  confirmAccountNumber,
  ifscCode,
  accountType = 'Savings',
  consentAccepted,
}) {
  return workerRequest('/api/candidate-finance/bank', {
    method: 'POST',
    body: {
      accountHolderName,
      bankName,
      branchName,
      accountNumber,
      confirmAccountNumber,
      ifscCode,
      accountType,
      consentAccepted,
    },
  });
}

export async function requestCandidateWithdrawalServer({ amountInr, remarks = '' }) {
  return workerRequest('/api/candidate-finance/withdrawals', {
    method: 'POST',
    body: { amountInr: Number(amountInr), remarks },
  });
}

// ---------------------------------------------------------------------------
// Admin / Authorized Finance Command Center APIs
// ---------------------------------------------------------------------------
export async function fetchAdminCandidateFinanceOverview() {
  return workerRequest('/api/admin/candidate-finance/overview');
}

export async function updateCandidateFinancePolicy(patch) {
  return workerRequest('/api/admin/candidate-finance/policy', {
    method: 'PATCH',
    body: patch,
  });
}

export async function saveAdminKycApiConfig(payload) {
  return workerRequest('/api/admin/candidate-finance/kyc-api-config', {
    method: 'PUT',
    body: payload,
  });
}

export async function fetchAdminPanQueue({ status = 'ALL', search = '', page = 1, pageSize = 20 } = {}) {
  const qs = new URLSearchParams({
    status,
    search,
    page: String(page),
    pageSize: String(pageSize),
  });
  return workerRequest(`/api/admin/candidate-finance/pan?${qs.toString()}`);
}

export async function reviewAdminPanSubmission(candidateUid, { action, reason = '', internalNote = '' }) {
  return workerRequest(`/api/admin/candidate-finance/pan/${encodeURIComponent(candidateUid)}`, {
    method: 'PATCH',
    body: { action, reason, internalNote },
  });
}

export async function fetchAdminBankQueue({ status = 'ALL', search = '', page = 1, pageSize = 20 } = {}) {
  const qs = new URLSearchParams({
    status,
    search,
    page: String(page),
    pageSize: String(pageSize),
  });
  return workerRequest(`/api/admin/candidate-finance/bank?${qs.toString()}`);
}

export async function reviewAdminBankSubmission(candidateUid, { action, reason = '', internalNote = '' }) {
  return workerRequest(`/api/admin/candidate-finance/bank/${encodeURIComponent(candidateUid)}`, {
    method: 'PATCH',
    body: { action, reason, internalNote },
  });
}

export async function revealSensitiveCandidateKycServer(candidateUid, reason) {
  return workerRequest(`/api/admin/candidate-finance/kyc-reveal/${encodeURIComponent(candidateUid)}`, {
    method: 'POST',
    body: { reason },
  });
}

export async function transitionWithdrawalServer(
  withdrawalId,
  { nextStatus, rejectionReason = '', paymentReference = '', manualTransferConfirmed = false }
) {
  return workerRequest(
    `/api/admin/candidate-finance/withdrawals/${encodeURIComponent(withdrawalId)}/transition`,
    {
      method: 'POST',
      body: { nextStatus, rejectionReason, paymentReference, manualTransferConfirmed },
    }
  );
}

export async function initiateWithdrawalPayoutServer(withdrawalId, { mode = 'IMPS' } = {}) {
  return workerRequest(
    `/api/admin/candidate-finance/withdrawals/${encodeURIComponent(withdrawalId)}/initiate-payout`,
    {
      method: 'POST',
      body: { mode },
    }
  );
}

export async function reconcileWithdrawalPayoutServer(withdrawalId) {
  return workerRequest(
    `/api/admin/candidate-finance/withdrawals/${encodeURIComponent(withdrawalId)}/reconcile`,
    { method: 'POST', body: {} }
  );
}

export async function retryWithdrawalPayoutServer(withdrawalId) {
  return workerRequest(
    `/api/admin/candidate-finance/withdrawals/${encodeURIComponent(withdrawalId)}/retry-payout`,
    { method: 'POST', body: {} }
  );
}

export async function fetchAdminPayoutReconciliations({ page = 1, pageSize = 25 } = {}) {
  return workerRequest(`/api/admin/candidate-finance/reconciliations?page=${page}&pageSize=${pageSize}`);
}

export async function fetchAdminFinanceAuditLogs({ page = 1, pageSize = 30 } = {}) {
  return workerRequest(`/api/admin/candidate-finance/audit-logs?page=${page}&pageSize=${pageSize}`);
}
