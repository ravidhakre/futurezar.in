/**
 * FutureZar — Phase 2B-2 Module B: Dynamic Agreement Management & OTP Acceptance Service
 *
 * Security Invariants:
 * - Agreement templates/versions are dynamically managed by Admin through Cloud Functions
 *   (never hardcoded as authoritative legal text in React components).
 * - Never generates or logs fake OTPs client-side.
 * - Never allows direct client writes to agreement or acceptance collections.
 */
import { httpsCallable } from 'firebase/functions';
import { functions, isUsingEmulators } from '../lib/firebase';
import { normalizeBackendError } from './candidateService';

export const AGREEMENT_TYPES = [
  'Candidate Work Agreement',
  'Confidentiality Agreement',
  'Data Protection Agreement',
  'Training Agreement',
  'Project-Specific Agreement',
  'Additional Terms Agreement',
];

// Admin CRUD Callables
export async function callCreateAgreementDraft(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'createAgreementDraft')(payload);
  return res.data;
}

export async function callUpdateAgreementDraft(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'updateAgreementDraft')(payload);
  return res.data;
}

export async function callCreateAgreementVersion(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'createAgreementVersion')(payload);
  return res.data;
}

export async function callPublishAgreementVersion({ versionId, reason }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'publishAgreementVersion')({ versionId, reason });
  return res.data;
}

export async function callArchiveAgreement({ agreementId, reason }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'archiveAgreement')({ agreementId, reason });
  return res.data;
}

export async function callDeleteAgreementDraft({ versionId }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'deleteAgreementDraft')({ versionId });
  return res.data;
}

export async function callListAdminAgreements() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'listAdminAgreements')({});
  return res.data;
}

export async function callGetAdminAgreementDetail(agreementId) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'getAdminAgreementDetail')({ agreementId });
  return res.data;
}

// Candidate Dynamic Agreements & OTP Acceptance Callables
export async function callGetCandidateApplicableAgreements(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'getCandidateApplicableAgreements')(
    candidateUid ? { candidateUid } : {}
  );
  return res.data;
}

export async function fetchOwnApplicableAgreements(uid) {
  if (!uid || !isUsingEmulators || !functions) {
    return {
      ok: false,
      errorCode: 'permission-denied',
      applicableAgreements: [],
      acceptances: [],
      pendingMandatoryCount: 0,
      allMandatoryAccepted: true,
    };
  }
  try {
    const data = await callGetCandidateApplicableAgreements();
    return { ok: true, ...data };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return {
      ok: false,
      errorCode: norm.code,
      errorMessage: norm.message,
      applicableAgreements: [],
      acceptances: [],
      pendingMandatoryCount: 0,
      allMandatoryAccepted: false,
    };
  }
}

export async function callInitiateAgreementAcceptanceOtp({ agreementId, versionId, sessionId }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'initiateAgreementAcceptanceOtp')({
    agreementId,
    versionId,
    sessionId,
  });
  return res.data;
}

export async function callVerifyOtpAndAcceptAgreement({
  challengeId,
  agreementId,
  versionId,
  sessionId,
  otpCode,
  explicitConsentAccepted,
}) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const res = await httpsCallable(functions, 'verifyOtpAndAcceptAgreement')({
    challengeId,
    agreementId,
    versionId,
    sessionId,
    otpCode,
    explicitConsentAccepted,
  });
  return res.data;
}
