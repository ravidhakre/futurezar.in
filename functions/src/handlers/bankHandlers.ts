import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import type { BankVerificationStatus } from '../types/bank';
import {
  validateBankAdminReviewAction,
  validateBankSubmissionInput,
} from '../domain/bankDomain';
import {
  decryptBankFieldEnvelope,
  encryptBankFieldEnvelope,
  isEncryptedBankEnvelope,
  resolveBankKmsWrapper,
  type KmsKeyWrapper,
} from '../services/kmsEnvelopeService';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

const LIFECYCLE_STATES_BLOCKING_BANK_EDIT = new Set<string>(['Suspended', 'Rejected']);

function serializeTimestamp(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function serializeBankDoc(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const k of ['createdAt', 'updatedAt', 'submittedAt', 'reviewedAt']) {
    if (k in out) out[k] = serializeTimestamp(out[k]);
  }
  // Defense-in-depth: strip any raw vaulted account fields or encrypted envelopes from ordinary serialized responses
  delete out.accountNumberVault;
  delete out.upiIdVault;
  delete out.accountNumberEnvelope;
  delete out.upiIdEnvelope;
  delete out.accountNumber;
  return out;
}

function requireCandidateCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (auth.role && auth.role !== 'candidate') {
    throw new HttpsError(
      'permission-denied',
      'Only candidate owners may submit or update their own bank/UPI details.'
    );
  }
  return auth;
}

function requireAdminCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin staff may access or review candidate bank details.'
    );
  }
  return auth;
}

/**
 * 1. Candidate submits or updates Bank/UPI details.
 *    - Validates strict allowlist (IFSC, 9–18 digit account number, optional UPI, idempotencyKey).
 *    - Preserves all prior submissions immutably (creates monotonic submissionVersion).
 *    - Stores full sensitive details ONLY in server-only `candidate_bank_private/{uid}` (never in `candidates/{uid}`, notifications, or `audit_logs`!).
 *    - Fails closed if mandatory audit log persistence fails.
 */
export async function handleSubmitCandidateBankDetails(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  kmsWrapperOverride?: KmsKeyWrapper,
  env: NodeJS.ProcessEnv = process.env
) {
  const auth = requireCandidateCaller(caller);
  const validated = validateBankSubmissionInput(rawPayload);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid bank details payload.');
  }
  const d = validated.data;

  const kmsWrapper = kmsWrapperOverride || resolveBankKmsWrapper(env);
  if (!kmsWrapper.isConfigured()) {
    throw new HttpsError(
      'failed-precondition',
      'Bank vault KMS encryption is not configured. Refusing to store bank details without envelope encryption.'
    );
  }

  const candRef = db.collection('candidates').doc(auth.uid);
  const candSnap = await candRef.get();
  if (!candSnap.exists) {
    throw new HttpsError('not-found', 'Candidate profile must exist before submitting bank details.');
  }
  const candData = candSnap.data() || {};
  const lifecycleState = String(candData.lifecycleState || 'Registration Pending');
  if (LIFECYCLE_STATES_BLOCKING_BANK_EDIT.has(lifecycleState)) {
    throw new HttpsError(
      'failed-precondition',
      `Bank/UPI updates are locked while candidate status is "${lifecycleState}".`
    );
  }

  // Idempotency check MUST run before UNDER_REVIEW lock so network retries return the original submission cleanly
  const existingSubsSnap = await db
    .collection('candidate_bank_submissions')
    .where('candidateUid', '==', auth.uid)
    .get();

  let maxVersion = 0;
  for (const docSnap of existingSubsSnap.docs) {
    const row = docSnap.data();
    const ver = Number(row.submissionVersion || 0);
    if (ver > maxVersion) maxVersion = ver;
    if (d.idempotencyKey && row.idempotencyKey === d.idempotencyKey) {
      return {
        ok: true,
        idempotentReplay: true,
        submissionId: docSnap.id,
        submissionVersion: ver,
        submissionStatus: row.submissionStatus,
        maskedAccountNumber: row.maskedAccountNumber,
        maskedUpiId: row.maskedUpiId || null,
      };
    }
  }

  const currentBankStatus = String(candData.bankStatus || 'NOT_SUBMITTED') as BankVerificationStatus;
  if (currentBankStatus === 'VERIFIED') {
    throw new HttpsError(
      'failed-precondition',
      'Verified bank details are locked. Request a compliance-assisted bank change via Support/Admin.'
    );
  }
  if (currentBankStatus === 'UNDER_REVIEW' || currentBankStatus === 'SUBMITTED') {
    throw new HttpsError(
      'failed-precondition',
      'A bank submission is already under review. Wait for review completion before submitting changes.'
    );
  }

  const nextVersion = maxVersion + 1;
  const isUpdate = nextVersion > 1;
  const subRef = db.collection('candidate_bank_submissions').doc();
  const bankPrivRef = db.collection('candidate_bank_private').doc(auth.uid);
  const histSubmitRef = db.collection('candidate_bank_review_history').doc();
  const histReviewRef = db.collection('candidate_bank_review_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  // Encrypt sensitive bank fields via AES-256-GCM envelope encryption + KMS-wrapped DEK (NEVER store plaintext!)
  let accountNumberEnvelope;
  let upiIdEnvelope = null;
  try {
    accountNumberEnvelope = await encryptBankFieldEnvelope(d.accountNumber, kmsWrapper);
    if (d.upiId) {
      upiIdEnvelope = await encryptBankFieldEnvelope(d.upiId, kmsWrapper);
    }
  } catch (encErr) {
    throw new HttpsError(
      'failed-precondition',
      encErr instanceof Error
        ? encErr.message
        : 'Bank vault KMS envelope encryption failed. Submission blocked fail-closed.'
    );
  }

  const writeBatch = db.batch();

  // Strictly server-only private vault (client rules: allow read, write: if false)
  // Stores AES-256-GCM ciphertext + IV + authTag + KMS-wrapped DEK + key version; deletes any legacy plaintext fields.
  writeBatch.set(
    bankPrivRef,
    {
      uid: auth.uid,
      candidateId: String(candData.candidateId || ''),
      latestSubmissionId: subRef.id,
      submissionVersion: nextVersion,
      accountHolderName: d.accountHolderName,
      bankName: d.bankName,
      encryptionMode: accountNumberEnvelope.version,
      kmsProviderId: kmsWrapper.providerId,
      kmsKeyVersion: accountNumberEnvelope.kmsKeyVersion,
      accountNumberEnvelope,
      accountNumberVault: FieldValue.delete(),
      maskedAccountNumber: d.maskedAccountNumber,
      accountNumberLast4: d.accountNumberLast4,
      accountNumberHash: d.accountNumberHash,
      ifscCode: d.ifscCode,
      accountType: d.accountType,
      upiIdEnvelope,
      upiIdVault: FieldValue.delete(),
      maskedUpiId: d.maskedUpiId,
      bankStatus: 'UNDER_REVIEW',
      manualReviewStatus: 'UNDER_REVIEW',
      externalBankVerificationStatus: 'NOT_INITIATED',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // Immutable submission record (stores masked identifiers only — never raw account number)
  writeBatch.set(subRef, {
    submissionId: subRef.id,
    candidateUid: auth.uid,
    candidateId: String(candData.candidateId || ''),
    submissionVersion: nextVersion,
    accountHolderName: d.accountHolderName,
    bankName: d.bankName,
    maskedAccountNumber: d.maskedAccountNumber,
    accountNumberLast4: d.accountNumberLast4,
    accountNumberHash: d.accountNumberHash,
    ifscCode: d.ifscCode,
    accountType: d.accountType,
    maskedUpiId: d.maskedUpiId,
    hasUpi: Boolean(d.upiId),
    submissionStatus: 'UNDER_REVIEW',
    manualReviewStatus: 'UNDER_REVIEW',
    externalBankVerificationStatus: 'NOT_INITIATED',
    submittedAt: FieldValue.serverTimestamp(),
    reviewedAt: null,
    reviewedBy: null,
    reviewReason: null,
    idempotencyKey: d.idempotencyKey,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Non-sensitive summary ONLY on `candidates/{uid}` (NEVER account number, IFSC, or UPI!)
  writeBatch.update(candRef, {
    bankStatus: 'UNDER_REVIEW',
    bankSubmittedAt: FieldValue.serverTimestamp(),
    bankReviewVersion: nextVersion,
    bankResubmissionRequired: false,
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Immutable review history: prev -> SUBMITTED -> UNDER_REVIEW
  writeBatch.set(histSubmitRef, {
    historyId: histSubmitRef.id,
    candidateUid: auth.uid,
    submissionId: subRef.id,
    previousStatus: currentBankStatus,
    newStatus: 'SUBMITTED',
    action: isUpdate ? 'UPDATED' : 'SUBMITTED',
    reason: isUpdate
      ? `Candidate submitted updated bank/UPI details v${nextVersion}.`
      : 'Candidate submitted initial bank/UPI details v1.',
    reviewedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(histReviewRef, {
    historyId: histReviewRef.id,
    candidateUid: auth.uid,
    submissionId: subRef.id,
    previousStatus: 'SUBMITTED',
    newStatus: 'UNDER_REVIEW',
    action: 'MOVED_TO_UNDER_REVIEW',
    reason: 'Server validation passed; queued for authorized Admin bank review.',
    reviewedBy: 'system',
    createdAt: FieldValue.serverTimestamp(),
  });

  // Mandatory audit log (NEVER includes complete bank account number or UPI secret!)
  writeBatch.set(auditRef, {
    action: isUpdate ? 'BANK_DETAILS_UPDATED' : 'BANK_DETAILS_SUBMITTED',
    actorUid: auth.uid,
    actorRole: auth.role || 'candidate',
    targetUid: auth.uid,
    targetCollection: 'candidate_bank_submissions',
    targetId: subRef.id,
    metadata: {
      submissionVersion: nextVersion,
      bankName: d.bankName,
      maskedAccountNumber: d.maskedAccountNumber,
      ifscPrefix: d.ifscCode.slice(0, 4),
      accountType: d.accountType,
      hasUpi: Boolean(d.upiId),
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    submissionId: subRef.id,
    submissionVersion: nextVersion,
    submissionStatus: 'UNDER_REVIEW' as BankVerificationStatus,
    maskedAccountNumber: d.maskedAccountNumber,
    maskedUpiId: d.maskedUpiId,
  };
}

/**
 * 2. Read-only candidate Bank/UPI state (always masked in ordinary UI responses).
 *    - Accessible ONLY by candidate owner (self) or Admin/Super Admin.
 *    - Strictly denies HR, Management, Vendor, Corporate, and other candidates.
 */
export async function handleGetCandidateBankState(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const targetUid =
    typeof requestedUid === 'string' && requestedUid.trim() ? requestedUid.trim() : auth.uid;

  if (targetUid !== auth.uid && (!auth.role || !ADMIN_ROLES.has(auth.role))) {
    throw new HttpsError(
      'permission-denied',
      'You are not authorized to access another candidate bank details.'
    );
  }

  const [candSnap, subsSnap, histSnap] = await Promise.all([
    db.collection('candidates').doc(targetUid).get(),
    db.collection('candidate_bank_submissions').where('candidateUid', '==', targetUid).get(),
    db.collection('candidate_bank_review_history').where('candidateUid', '==', targetUid).get(),
  ]);

  const candData = candSnap.exists ? candSnap.data() || {} : {};
  const submissions = subsSnap.docs
    .map((d) => ({ id: d.id, ...serializeBankDoc(d.data()) }))
    .sort(
      (a, b) =>
        Number((b as Record<string, unknown>).submissionVersion || 0) -
        Number((a as Record<string, unknown>).submissionVersion || 0)
    );
  const reviewHistory = histSnap.docs.map((d) => ({ id: d.id, ...serializeBankDoc(d.data()) }));
  const latest = (submissions[0] || null) as Record<string, unknown> | null;

  return {
    candidateUid: targetUid,
    summary: {
      bankStatus: String(candData.bankStatus || 'NOT_SUBMITTED'),
      bankSubmittedAt: serializeTimestamp(candData.bankSubmittedAt),
      bankReviewedAt: serializeTimestamp(candData.bankReviewedAt),
      bankReviewVersion: Number(candData.bankReviewVersion || 0),
      bankResubmissionRequired: Boolean(candData.bankResubmissionRequired),
      accountHolderName: latest?.accountHolderName || null,
      bankName: latest?.bankName || null,
      maskedAccountNumber: latest?.maskedAccountNumber || null,
      ifscCode: latest?.ifscCode || null,
      accountType: latest?.accountType || null,
      maskedUpiId: latest?.maskedUpiId || null,
      reviewReason: latest?.reviewReason || null,
      manualReviewStatus: latest?.manualReviewStatus || 'NOT_SUBMITTED',
      externalBankVerificationStatus: latest?.externalBankVerificationStatus || 'NOT_INITIATED',
    },
    submissions,
    reviewHistory,
  };
}

/**
 * 3. Admin / Super Admin opens authorized bank verification queue (masked list, audited).
 *    - Strictly denies HR, Management, Candidate, Vendor, Corporate.
 */
export async function handleGetAdminBankReviewQueue(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload?: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const statusFilter =
    typeof input.status === 'string' && input.status.trim() ? input.status.trim() : null;

  // Persist mandatory audit log BEFORE returning queue
  const auditRef = db.collection('audit_logs').doc();
  await auditRef.set({
    action: 'BANK_REVIEW_OPENED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'candidate_bank_submissions',
    targetId: 'queue',
    metadata: { statusFilter },
    createdAt: FieldValue.serverTimestamp(),
  });

  const snap = statusFilter
    ? await db
        .collection('candidate_bank_submissions')
        .where('submissionStatus', '==', statusFilter)
        .limit(100)
        .get()
    : await db.collection('candidate_bank_submissions').limit(100).get();

  return {
    ok: true,
    auditLogId: auditRef.id,
    submissions: snap.docs.map((d) => ({ id: d.id, ...serializeBankDoc(d.data()) })),
  };
}

/**
 * 4. Authorized Admin / Super Admin reviews a candidate bank submission (`VERIFY`, `REJECT`, `REQUEST_RESUBMISSION`).
 *    - Blocks candidates, HR, Management, Vendor, Corporate, and self-review.
 *    - Mandatory reason (5–500 chars).
 *    - NEVER auto-approves KYC, candidate lifecycle, external bank verification, or automatic withdrawal eligibility.
 *    - Writes immutable `candidate_bank_review_history` and `audit_logs` (fails closed if commit fails).
 */
export async function handleReviewCandidateBankSubmission(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const submissionId = typeof input.submissionId === 'string' ? input.submissionId.trim() : '';
  const action = input.action;
  const reason = input.reason;

  if (!submissionId) {
    throw new HttpsError('invalid-argument', 'submissionId is required.');
  }

  const subRef = db.collection('candidate_bank_submissions').doc(submissionId);
  const subSnap = await subRef.get();
  if (!subSnap.exists) {
    throw new HttpsError('not-found', 'Bank submission not found.');
  }
  const subData = subSnap.data() || {};
  const targetUid = String(subData.candidateUid || '');

  if (targetUid === auth.uid) {
    throw new HttpsError('permission-denied', 'Admins cannot review their own bank submission.');
  }

  const currentStatus = String(subData.submissionStatus || 'UNDER_REVIEW') as BankVerificationStatus;
  const verdict = validateBankAdminReviewAction({ currentStatus, action, reason });
  if (!verdict.ok || !verdict.nextStatus || !verdict.normalizedAction) {
    throw new HttpsError('failed-precondition', verdict.error || 'Invalid bank review action.');
  }

  const trimmedReason = String(reason).trim();
  const nextStatus = verdict.nextStatus;

  const candRef = db.collection('candidates').doc(targetUid);
  const bankPrivRef = db.collection('candidate_bank_private').doc(targetUid);
  const histRef = db.collection('candidate_bank_review_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  const auditAction =
    verdict.normalizedAction === 'VERIFY'
      ? 'BANK_VERIFICATION_APPROVED'
      : verdict.normalizedAction === 'REJECT'
        ? 'BANK_VERIFICATION_REJECTED'
        : 'BANK_RESUBMISSION_REQUESTED';

  const writeBatch = db.batch();

  // Manual review updates `manualReviewStatus` ONLY — NEVER falsifies `externalBankVerificationStatus`!
  writeBatch.update(subRef, {
    submissionStatus: nextStatus,
    manualReviewStatus: nextStatus,
    reviewedAt: FieldValue.serverTimestamp(),
    reviewedBy: auth.uid,
    reviewReason: trimmedReason,
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(
    bankPrivRef,
    {
      bankStatus: nextStatus,
      manualReviewStatus: nextStatus,
      latestSubmissionId: submissionId,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // Update ONLY non-sensitive bank summary on `candidates/{uid}` — NEVER touches kycStatus or lifecycleState!
  writeBatch.update(candRef, {
    bankStatus: nextStatus,
    bankReviewedAt: FieldValue.serverTimestamp(),
    bankReviewVersion: Number(subData.submissionVersion || 1),
    bankResubmissionRequired: nextStatus === 'RESUBMISSION_REQUIRED',
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(histRef, {
    historyId: histRef.id,
    candidateUid: targetUid,
    submissionId,
    previousStatus: currentStatus,
    newStatus: nextStatus,
    action: verdict.normalizedAction,
    reason: trimmedReason,
    reviewedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  // Audit log NEVER contains full bank account number or UPI secrets
  writeBatch.set(auditRef, {
    action: auditAction,
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid,
    targetCollection: 'candidate_bank_submissions',
    targetId: submissionId,
    metadata: {
      previousStatus: currentStatus,
      newStatus: nextStatus,
      maskedAccountNumber: subData.maskedAccountNumber || null,
      submissionVersion: subData.submissionVersion || 1,
      reason: trimmedReason,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    submissionId,
    candidateUid: targetUid,
    previousStatus: currentStatus,
    newStatus: nextStatus,
    manualReviewStatus: nextStatus,
    externalBankVerificationStatus: String(
      subData.externalBankVerificationStatus || 'NOT_INITIATED'
    ),
    reviewReason: trimmedReason,
    historyId: histRef.id,
  };
}

/**
 * 5. Dedicated Audited Callable: Authorized Admin / Super Admin accesses minimum necessary
 *    unmasked bank details for manual verification of an active submission.
 *    - Live admin / super_admin Custom Claims ONLY (denies candidate, HR, management, vendor, corporate).
 *    - Denies self-access (`targetUid === auth.uid`).
 *    - Requires active submission (`UNDER_REVIEW` / `SUBMITTED`) and mandatory business `reason` (10–500 chars).
 *    - Persists & awaits `BANK_SENSITIVE_DETAIL_ACCESSED` in `audit_logs` BEFORE reading/decrypting `candidate_bank_private`!
 *    - Audit write failure strictly aborts and returns zero sensitive data.
 *    - NEVER logs raw bank details in `audit_logs` or console.
 */
export async function handleGetAdminCandidateBankVerificationDetail(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  kmsWrapperOverride?: KmsKeyWrapper,
  env: NodeJS.ProcessEnv = process.env
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const submissionId = typeof input.submissionId === 'string' ? input.submissionId.trim() : '';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (!submissionId) {
    throw new HttpsError('invalid-argument', 'submissionId is required.');
  }
  if (reason.length < 10 || reason.length > 500) {
    throw new HttpsError(
      'invalid-argument',
      'A clear mandatory business reason (10–500 characters) is required to access sensitive bank details.'
    );
  }

  const subSnap = await db.collection('candidate_bank_submissions').doc(submissionId).get();
  if (!subSnap.exists) {
    throw new HttpsError('not-found', 'Bank submission not found.');
  }
  const subData = subSnap.data() || {};
  const targetUid = String(subData.candidateUid || '');
  const subStatus = String(subData.submissionStatus || '');

  if (!targetUid) {
    throw new HttpsError('failed-precondition', 'Bank submission is missing candidate ownership.');
  }
  if (targetUid === auth.uid) {
    throw new HttpsError(
      'permission-denied',
      'Admins cannot access their own sensitive bank details via the verification endpoint.'
    );
  }
  if (subStatus !== 'UNDER_REVIEW' && subStatus !== 'SUBMITTED') {
    throw new HttpsError(
      'failed-precondition',
      `Sensitive bank detail access is restricted to active review submissions (current status: ${subStatus}).`
    );
  }

  const kmsWrapper = kmsWrapperOverride || resolveBankKmsWrapper(env);
  if (!kmsWrapper.isConfigured()) {
    throw new HttpsError(
      'failed-precondition',
      'Bank vault KMS decryption is not configured. Sensitive bank access failed closed.'
    );
  }

  // MANDATORY FAIL-CLOSED AUDIT WRITE *BEFORE* READING OR DECRYPTING `candidate_bank_private`!
  // NEVER store raw account number or raw UPI in audit metadata.
  const auditRef = db.collection('audit_logs').doc();
  await auditRef.set({
    action: 'BANK_SENSITIVE_DETAIL_ACCESSED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid,
    targetCollection: 'candidate_bank_private',
    targetId: targetUid,
    metadata: {
      submissionId,
      submissionVersion: Number(subData.submissionVersion || 1),
      maskedAccountNumber: subData.maskedAccountNumber || null,
      reason,
      accessScope: 'manual_verification_minimum_necessary',
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  const privSnap = await db.collection('candidate_bank_private').doc(targetUid).get();
  if (!privSnap.exists) {
    throw new HttpsError('not-found', 'Encrypted bank vault record not found for this candidate.');
  }
  const privData = privSnap.data() || {};
  if (!isEncryptedBankEnvelope(privData.accountNumberEnvelope)) {
    throw new HttpsError(
      'failed-precondition',
      'Bank vault record is not encrypted with a valid KMS envelope; refusing unencrypted vault disclosure.'
    );
  }

  let accountNumber: string;
  let upiId: string | null = null;
  try {
    accountNumber = await decryptBankFieldEnvelope(privData.accountNumberEnvelope, kmsWrapper);
    if (isEncryptedBankEnvelope(privData.upiIdEnvelope)) {
      upiId = await decryptBankFieldEnvelope(privData.upiIdEnvelope, kmsWrapper);
    }
  } catch (decErr) {
    throw new HttpsError(
      'failed-precondition',
      decErr instanceof Error
        ? decErr.message
        : 'Bank vault KMS envelope decryption failed.'
    );
  }

  return {
    ok: true,
    auditLogId: auditRef.id,
    submissionId,
    candidateUid: targetUid,
    candidateId: String(privData.candidateId || subData.candidateId || ''),
    accountHolderName: String(privData.accountHolderName || subData.accountHolderName || ''),
    bankName: String(privData.bankName || subData.bankName || ''),
    accountNumber,
    ifscCode: String(privData.ifscCode || subData.ifscCode || ''),
    accountType: String(privData.accountType || subData.accountType || 'SAVINGS'),
    upiId,
    kmsKeyVersion: privData.accountNumberEnvelope.kmsKeyVersion,
    securityNotice: 'Transient verification view only. Do not copy to localStorage, screenshots, or external logs.',
  };
}
