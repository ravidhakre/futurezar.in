/**
 * FutureZar — Phase 2B-2 Module A: Secure Bank / UPI Client Service
 *
 * Security Invariants:
 * - Never writes directly to `candidate_bank_private`, `candidate_bank_submissions`,
 *   `candidate_bank_review_history`, or `candidates.bankStatus`.
 * - Never persists full bank account numbers to localStorage, sessionStorage, or console logs.
 * - Ordinary read responses return masked bank/UPI identifiers only.
 */
import { httpsCallable } from 'firebase/functions';
import { functions, isUsingEmulators } from '../lib/firebase';
import { normalizeBackendError } from './candidateService';

export async function callSubmitCandidateBankDetails(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'submitCandidateBankDetails');
  const res = await fn(payload);
  return res.data;
}

export async function callGetCandidateBankState(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getCandidateBankState');
  const res = await fn(candidateUid ? { candidateUid } : {});
  return res.data;
}

export async function fetchOwnBankState(uid) {
  if (!uid || !isUsingEmulators || !functions) {
    return {
      ok: false,
      errorCode: 'permission-denied',
      summary: null,
      submissions: [],
      reviewHistory: [],
    };
  }
  try {
    const data = await callGetCandidateBankState();
    return { ok: true, ...data };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return {
      ok: false,
      errorCode: norm.code,
      errorMessage: norm.message,
      summary: null,
      submissions: [],
      reviewHistory: [],
    };
  }
}

export async function callGetAdminBankReviewQueue(status = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getAdminBankReviewQueue');
  const res = await fn(status ? { status } : {});
  return res.data;
}

export async function callReviewCandidateBankSubmission({ submissionId, action, reason }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'reviewCandidateBankSubmission');
  const res = await fn({ submissionId, action, reason });
  return res.data;
}

/**
 * Audited sensitive detail retrieval for Admin/Super Admin manual verification ONLY.
 * Caller MUST hold response strictly in transient React state and clear on close/unmount.
 */
export async function callGetAdminCandidateBankVerificationDetail({ submissionId, reason }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getAdminCandidateBankVerificationDetail');
  const res = await fn({ submissionId, reason });
  return res.data;
}
