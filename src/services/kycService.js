/**
 * FutureZar — Phase 2B-1 Secure KYC Client Service
 *
 * Security Invariants:
 * - Never writes directly to `kyc_submissions`, `kyc_document_metadata`, `kyc_review_history`,
 *   `candidate_private`, or `candidates.kycStatus`.
 * - Uploads private documents strictly to server-issued `storageObjectPath` using `uploadBytes`.
 * - Never generates or stores permanent public download URLs (`getDownloadURL` is intentionally unused).
 * - Never accepts or transmits raw 12-digit Aadhaar, PAN, OTP, or biometric fields.
 */
import { httpsCallable } from 'firebase/functions';
import { ref, uploadBytes } from 'firebase/storage';
import { functions, isUsingEmulators, storage } from '../lib/firebase';
import { normalizeBackendError } from './candidateService';

export const ALLOWED_KYC_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];

export const MAX_KYC_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export const KYC_DOCUMENT_SLOTS = [
  { type: 'IDENTITY_FRONT', label: 'Masked Government ID (Front)', required: true },
  { type: 'SELFIE_VERIFICATION', label: 'Live Selfie Verification Photo', required: true },
  { type: 'IDENTITY_BACK', label: 'Masked Government ID (Back)', required: false },
  { type: 'ADDRESS_PROOF', label: 'Address Proof (Optional)', required: false },
];

export function validateKycFileBeforeUpload(file) {
  if (!file) return { ok: false, error: 'Please select a file to upload.' };
  if (!ALLOWED_KYC_MIME_TYPES.includes(file.type)) {
    return { ok: false, error: 'Unsupported file format. Allowed: JPEG, PNG, WebP, or PDF.' };
  }
  if (file.size <= 0 || file.size > MAX_KYC_FILE_SIZE_BYTES) {
    return { ok: false, error: 'File size must be greater than 0 bytes and at most 5 MB.' };
  }
  return { ok: true };
}

export async function callGetCandidateKycState(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getCandidateKycState');
  const res = await fn(candidateUid ? { candidateUid } : {});
  return res.data;
}

export async function fetchOwnKycState(uid) {
  if (!uid || !isUsingEmulators || !functions) {
    return {
      ok: false,
      errorCode: 'permission-denied',
      summary: null,
      submissions: [],
      documents: [],
      reviewHistory: [],
    };
  }
  try {
    const data = await callGetCandidateKycState();
    return { ok: true, ...data };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return {
      ok: false,
      errorCode: norm.code,
      errorMessage: norm.message,
      summary: null,
      submissions: [],
      documents: [],
      reviewHistory: [],
    };
  }
}

export async function startOrGetKycDraft(payload = {}) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'startOrGetKycDraft');
  const res = await fn(payload);
  return res.data;
}

/**
 * Full 3-step secure private document upload:
 * 1. Request unique server-controlled path via `prepareKycDocumentUpload`.
 * 2. Upload private binary to Firebase Storage (`uploadBytes`, zero public URL).
 * 3. Trigger backend magic-byte & size verification via `finalizeKycDocumentUpload`.
 */
export async function uploadKycDocumentSecurely({ submissionId, documentType, file }) {
  const precheck = validateKycFileBeforeUpload(file);
  if (!precheck.ok) throw new Error(precheck.error);
  if (!functions || !storage) {
    throw new Error('Firebase Functions or Storage SDK is not initialized.');
  }

  const prepareFn = httpsCallable(functions, 'prepareKycDocumentUpload');
  const prepRes = await prepareFn({
    submissionId,
    documentType,
    originalFilename: file.name,
    declaredMimeType: file.type,
    fileSize: file.size,
  });

  const { documentId, storageObjectPath } = prepRes.data;

  // Upload directly to private server-issued path (no public URL generated)
  const objectRef = ref(storage, storageObjectPath);
  await uploadBytes(objectRef, file, {
    contentType: file.type,
    customMetadata: {
      submissionId,
      documentId,
      documentType,
    },
  });

  const finalizeFn = httpsCallable(functions, 'finalizeKycDocumentUpload');
  const finalRes = await finalizeFn({ documentId });
  return finalRes.data;
}

export async function submitKycPacket({ submissionId, maskedIdentifier, verificationReference }) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'submitKycSubmission');
  const res = await fn({
    submissionId,
    maskedIdentifier,
    verificationReference,
  });
  return res.data;
}
