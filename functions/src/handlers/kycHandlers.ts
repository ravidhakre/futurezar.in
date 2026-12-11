import * as admin from 'firebase-admin';
import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import type { KycDocumentType, KycStatus, KycVerificationMethod } from '../types/kyc';
import {
  ALLOWED_KYC_MIME_TYPES,
  LIFECYCLE_STATES_ALLOWING_KYC_SUBMIT,
  REQUIRED_KYC_DOCUMENT_TYPES,
  assertNoForbiddenSensitiveKycData,
  buildSafeKycStoragePath,
  detectMimeTypeFromMagicBytes,
  getKycMaxFileSizeBytes,
  getKycUploadSlotTtlSeconds,
  isLocalEmulatorRuntime,
  isMalwareCleanVerdictRequiredForApproval,
  isValidKycDocumentType,
  isValidVerificationMethod,
  sanitizeOriginalFilename,
  validateKycAdminReviewAction,
  validateMaskedIdentifier,
} from '../domain/kycDomain';
import {
  KycIdentityProviderType,
  getKycIdentityProviderAdapter,
} from '../services/kycProviderAdapter';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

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

function serializeKycRecord(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const k of ['createdAt', 'updatedAt', 'submittedAt', 'reviewedAt', 'uploadedAt']) {
    if (k in out) out[k] = serializeTimestamp(out[k]);
  }
  return out;
}

function requireCandidateCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (auth.role && auth.role !== 'candidate') {
    throw new HttpsError(
      'permission-denied',
      'Only candidate owners may create, upload, or submit their own KYC.'
    );
  }
  return auth;
}

function requireAdminCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin staff may review KYC submissions.'
    );
  }
  return auth;
}

/**
 * 1. Starts or retrieves the candidate's active DRAFT KYC submission.
 *    - Enforces candidate lifecycle gating (`KYC Pending` or `Under Review` when resubmission is requested).
 *    - Generates server-controlled `submissionId` and monotonic `submissionVersion`.
 */
export async function handleStartOrGetKycDraft(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload?: unknown
) {
  const auth = requireCandidateCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const safety = assertNoForbiddenSensitiveKycData(input);
  if (!safety.ok) {
    throw new HttpsError('invalid-argument', safety.error || 'Prohibited sensitive data detected.');
  }

  const candRef = db.collection('candidates').doc(auth.uid);
  const candSnap = await candRef.get();
  if (!candSnap.exists) {
    throw new HttpsError('not-found', 'Candidate profile must be completed before starting KYC.');
  }
  const candData = candSnap.data() || {};
  const lifecycleState = String(candData.lifecycleState || 'Registration Pending');
  const currentKycStatus = String(candData.kycStatus || 'NOT_STARTED');

  if (!LIFECYCLE_STATES_ALLOWING_KYC_SUBMIT.has(lifecycleState)) {
    throw new HttpsError(
      'failed-precondition',
      `KYC submission is not enabled while candidate lifecycle state is "${lifecycleState}".`
    );
  }

  if (currentKycStatus === 'APPROVED') {
    throw new HttpsError('failed-precondition', 'KYC is already approved and locked.');
  }
  if (currentKycStatus === 'UNDER_REVIEW' || currentKycStatus === 'SUBMITTED') {
    throw new HttpsError(
      'failed-precondition',
      'A KYC submission is currently under review. Wait for review completion before creating a new draft.'
    );
  }
  if (currentKycStatus === 'REJECTED') {
    throw new HttpsError(
      'failed-precondition',
      'KYC has been rejected. Contact Support or Admin for appeal instructions.'
    );
  }

  // Return existing DRAFT if one already exists
  const existingSnap = await db
    .collection('kyc_submissions')
    .where('candidateUid', '==', auth.uid)
    .get();

  let maxVersion = 0;
  for (const d of existingSnap.docs) {
    const data = d.data();
    const ver = Number(data.submissionVersion || 0);
    if (ver > maxVersion) maxVersion = ver;
    if (data.submissionStatus === 'DRAFT') {
      return {
        ok: true,
        reused: true,
        submissionId: d.id,
        submissionVersion: ver,
        submissionStatus: 'DRAFT' as KycStatus,
      };
    }
  }

  const verificationMethod: KycVerificationMethod = isValidVerificationMethod(
    input.verificationMethod
  )
    ? input.verificationMethod
    : 'MASKED_DOCUMENT_UPLOAD';
  const verificationProvider =
    typeof input.verificationProvider === 'string' && input.verificationProvider.trim()
      ? input.verificationProvider.trim().slice(0, 60)
      : 'FUTUREZAR_MANUAL_REVIEW';

  const nextVersion = maxVersion + 1;
  const subRef = db.collection('kyc_submissions').doc();
  const histRef = db.collection('kyc_review_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  const writeBatch = db.batch();
  writeBatch.set(subRef, {
    submissionId: subRef.id,
    candidateUid: auth.uid,
    candidateId: String(candData.candidateId || ''),
    submissionVersion: nextVersion,
    documentTypes: [],
    verificationMethod,
    verificationProvider,
    verificationReference: null,
    maskedIdentifier: null,
    storageObjectPaths: [],
    submissionStatus: 'DRAFT',
    manualReviewStatus: 'NOT_STARTED',
    providerVerificationStatus: 'NOT_INITIATED',
    submittedAt: null,
    reviewedAt: null,
    reviewedBy: null,
    reviewReason: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.update(candRef, {
    kycStatus: 'DRAFT',
    kycReviewVersion: nextVersion,
    kycResubmissionRequired: false,
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(histRef, {
    historyId: histRef.id,
    candidateUid: auth.uid,
    submissionId: subRef.id,
    previousStatus: currentKycStatus,
    newStatus: 'DRAFT',
    action: 'DRAFT_CREATED',
    reason:
      nextVersion > 1
        ? `Replacement KYC draft v${nextVersion} initialized after resubmission request.`
        : 'Initial KYC draft v1 initialized.',
    reviewedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(auditRef, {
    action: 'KYC_DRAFT_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role || 'candidate',
    targetUid: auth.uid,
    targetCollection: 'kyc_submissions',
    targetId: subRef.id,
    metadata: { submissionVersion: nextVersion, verificationMethod },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    reused: false,
    submissionId: subRef.id,
    submissionVersion: nextVersion,
    submissionStatus: 'DRAFT' as KycStatus,
  };
}

/**
 * 2. Issues a unique, server-controlled private Storage upload slot (`kyc_private/{uid}/{submissionId}/{documentId}.{ext}`)
 *    and creates pending `kyc_document_metadata`. Prevents path traversal & arbitrary overwrite.
 */
export async function handlePrepareKycDocumentUpload(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireCandidateCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const submissionId = typeof input.submissionId === 'string' ? input.submissionId.trim() : '';
  const documentType = input.documentType;
  const declaredMimeType =
    typeof input.declaredMimeType === 'string' ? input.declaredMimeType.trim().toLowerCase() : '';
  const fileSize = Number(input.fileSize);

  if (!submissionId) {
    throw new HttpsError('invalid-argument', 'submissionId is required.');
  }
  if (!isValidKycDocumentType(documentType)) {
    throw new HttpsError(
      'invalid-argument',
      'documentType must be IDENTITY_FRONT, IDENTITY_BACK, ADDRESS_PROOF, or SELFIE_VERIFICATION.'
    );
  }
  if (!ALLOWED_KYC_MIME_TYPES.has(declaredMimeType)) {
    throw new HttpsError(
      'invalid-argument',
      `Unsupported document MIME type "${declaredMimeType}". Allowed: image/jpeg, image/png, image/webp, application/pdf.`
    );
  }

  const maxBytes = getKycMaxFileSizeBytes();
  if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > maxBytes) {
    throw new HttpsError(
      'invalid-argument',
      `File size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`
    );
  }

  const cleanFile = sanitizeOriginalFilename(input.originalFilename);
  if (!cleanFile.ok || !cleanFile.filename) {
    throw new HttpsError('invalid-argument', cleanFile.error || 'Invalid filename.');
  }

  const subRef = db.collection('kyc_submissions').doc(submissionId);
  const subSnap = await subRef.get();
  if (!subSnap.exists) {
    throw new HttpsError('not-found', 'KYC submission draft not found.');
  }
  const subData = subSnap.data() || {};
  if (subData.candidateUid !== auth.uid) {
    throw new HttpsError(
      'permission-denied',
      'Cannot upload KYC documents to another candidate submission.'
    );
  }
  if (subData.submissionStatus !== 'DRAFT') {
    throw new HttpsError(
      'failed-precondition',
      `Document uploads are only allowed while submission status is DRAFT (current: ${subData.submissionStatus}).`
    );
  }

  const docRef = db.collection('kyc_document_metadata').doc();
  const pathRes = buildSafeKycStoragePath({
    candidateUid: auth.uid,
    submissionId,
    documentId: docRef.id,
    declaredMimeType,
  });
  if (!pathRes.ok || !pathRes.storageObjectPath) {
    throw new HttpsError('invalid-argument', pathRes.error || 'Unable to generate safe storage path.');
  }

  const slotTtlSeconds = getKycUploadSlotTtlSeconds();
  const uploadSlotExpiresAt = Timestamp.fromMillis(Date.now() + slotTtlSeconds * 1000);

  await docRef.set({
    documentId: docRef.id,
    candidateUid: auth.uid,
    submissionId,
    documentType,
    storageObjectPath: pathRes.storageObjectPath,
    originalFilename: cleanFile.filename,
    declaredMimeType,
    detectedMimeType: null,
    fileSize: Math.floor(fileSize),
    uploadStatus: 'PENDING_UPLOAD',
    uploadSlotExpiresAt,
    malwareScanStatus: 'PENDING_SCAN',
    documentStatus: 'PENDING',
    uploadedAt: null,
    reviewedAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return {
    ok: true,
    documentId: docRef.id,
    submissionId,
    documentType,
    storageObjectPath: pathRes.storageObjectPath,
    maxFileSizeBytes: maxBytes,
    uploadSlotExpiresAt: uploadSlotExpiresAt.toDate().toISOString(),
  };
}

/**
 * 3. Verifies an uploaded Firebase Storage object by reading its actual binary bytes
 *    and validating magic-byte MIME type + size limits. Never trusts extension or client MIME alone.
 *    Keeps Storage metadata and Firestore `kyc_document_metadata` strictly consistent.
 */
export async function handleFinalizeKycDocumentUpload(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  storageBucket?: ReturnType<admin.storage.Storage['bucket']>
) {
  const auth = requireCandidateCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const documentId = typeof input.documentId === 'string' ? input.documentId.trim() : '';

  if (!documentId) {
    throw new HttpsError('invalid-argument', 'documentId is required.');
  }

  const metaRef = db.collection('kyc_document_metadata').doc(documentId);
  const metaSnap = await metaRef.get();
  if (!metaSnap.exists) {
    throw new HttpsError('not-found', 'KYC document metadata record not found.');
  }
  const meta = metaSnap.data() || {};
  if (meta.candidateUid !== auth.uid) {
    throw new HttpsError(
      'permission-denied',
      'You are not authorized to finalize another candidate KYC document.'
    );
  }
  if (meta.uploadStatus === 'UPLOADED') {
    return {
      ok: true,
      alreadyFinalized: true,
      documentId,
      detectedMimeType: meta.detectedMimeType,
      fileSize: meta.fileSize,
    };
  }
  if (meta.uploadStatus !== 'PENDING_UPLOAD') {
    throw new HttpsError(
      'failed-precondition',
      `Upload slot cannot be finalized because uploadStatus is "${meta.uploadStatus}".`
    );
  }

  const storageObjectPath = String(meta.storageObjectPath || '');
  const bucketName =
    process.env.FIREBASE_STORAGE_BUCKET || 'futurezar-b9ba2.firebasestorage.app';
  const bucket = storageBucket || admin.storage().bucket(bucketName);
  const file = bucket.file(storageObjectPath);

  const expiresAtDate =
    meta.uploadSlotExpiresAt && typeof meta.uploadSlotExpiresAt.toDate === 'function'
      ? meta.uploadSlotExpiresAt.toDate()
      : null;
  if (expiresAtDate && Date.now() > expiresAtDate.getTime()) {
    await file.delete({ ignoreNotFound: true });
    await metaRef.update({
      uploadStatus: 'EXPIRED',
      documentStatus: 'REJECTED',
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError('failed-precondition', 'Upload slot has expired; request a new upload slot.');
  }

  const [exists] = await file.exists();
  if (!exists) {
    throw new HttpsError(
      'failed-precondition',
      'Uploaded object does not exist in private Storage at the expected server-issued path.'
    );
  }

  const [storageMeta] = await file.getMetadata();
  const actualSize = Number(storageMeta.size || 0);
  const maxBytes = getKycMaxFileSizeBytes();

  if (!Number.isFinite(actualSize) || actualSize <= 0 || actualSize > maxBytes) {
    await file.delete({ ignoreNotFound: true });
    await metaRef.update({
      uploadStatus: 'VALIDATION_FAILED',
      documentStatus: 'REJECTED',
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError(
      'invalid-argument',
      `Uploaded file size (${actualSize} bytes) violates configured limit (${maxBytes} bytes); object deleted.`
    );
  }

  // Inspect actual file header bytes (magic numbers) — NEVER trust extension alone!
  const [headerBuffer] = await file.download({ start: 0, end: Math.min(31, actualSize - 1) });
  const detectedMimeType = detectMimeTypeFromMagicBytes(new Uint8Array(headerBuffer));

  if (!detectedMimeType || !ALLOWED_KYC_MIME_TYPES.has(detectedMimeType)) {
    await file.delete({ ignoreNotFound: true });
    await metaRef.update({
      uploadStatus: 'VALIDATION_FAILED',
      detectedMimeType: detectedMimeType || 'application/octet-stream',
      fileSize: actualSize,
      malwareScanStatus: 'QUARANTINED',
      documentStatus: 'REJECTED',
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError(
      'invalid-argument',
      'Uploaded file failed binary content/MIME verification (spoofed or unsupported file type); object deleted.'
    );
  }

  // SECURITY AUDIT NOTE: Magic-byte inspection validates file header signature ONLY and is NOT malware scanning.
  // Never mark a file CLEAN unless an actual configured malware scanning engine has returned a CLEAN verdict.
  const malwareScannerEnabled = process.env.KYC_MALWARE_SCANNER_ENABLED === 'true';
  const malwareScanStatus = malwareScannerEnabled ? 'PENDING_SCAN' : 'SCANNER_NOT_CONFIGURED';
  const malwareScanNote = malwareScannerEnabled
    ? 'Awaiting asynchronous malware scan verdict from configured scanner.'
    : 'No malware scanning engine is configured; magic-byte validation is NOT malware scanning.';

  const subRef = db.collection('kyc_submissions').doc(String(meta.submissionId));
  await db.runTransaction(async (tx) => {
    const subSnap = await tx.get(subRef);
    if (!subSnap.exists) {
      throw new HttpsError('not-found', 'Parent KYC submission not found.');
    }
    const subData = subSnap.data() || {};
    if (subData.submissionStatus !== 'DRAFT') {
      throw new HttpsError('failed-precondition', 'Parent KYC submission is no longer editable.');
    }

    const existingPaths: string[] = Array.isArray(subData.storageObjectPaths)
      ? subData.storageObjectPaths
      : [];
    const nextPaths = existingPaths.includes(storageObjectPath)
      ? existingPaths
      : [...existingPaths, storageObjectPath];

    const existingTypes: string[] = Array.isArray(subData.documentTypes)
      ? subData.documentTypes
      : [];
    const docType = String(meta.documentType);
    const nextTypes = existingTypes.includes(docType) ? existingTypes : [...existingTypes, docType];

    tx.update(metaRef, {
      detectedMimeType,
      fileSize: actualSize,
      uploadStatus: 'UPLOADED',
      malwareScanStatus,
      malwareScanNote,
      documentStatus: 'PENDING',
      uploadedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.update(subRef, {
      storageObjectPaths: nextPaths,
      documentTypes: nextTypes,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return {
    ok: true,
    documentId,
    submissionId: String(meta.submissionId),
    documentType: String(meta.documentType),
    detectedMimeType,
    fileSize: actualSize,
    uploadStatus: 'UPLOADED',
    malwareScanStatus,
    malwareScanNote,
  };
}

/**
 * 4. Submits a completed KYC DRAFT submission for Admin review.
 *    - Validates all required document types are uploaded & binary-verified.
 *    - Strictly rejects raw Aadhaar, PAN, OTP, biometrics, or secrets.
 *    - Transitions `DRAFT -> UNDER_REVIEW` (recording SUBMITTED & UNDER_REVIEW in immutable `kyc_review_history` + `audit_logs`).
 *    - Stores ONLY non-sensitive summary on `candidates/{uid}` and masked reference on `candidate_private/{uid}`.
 */
export async function handleSubmitKycSubmission(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireCandidateCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const safety = assertNoForbiddenSensitiveKycData(input);
  if (!safety.ok) {
    throw new HttpsError('invalid-argument', safety.error || 'Prohibited sensitive data detected.');
  }

  const submissionId = typeof input.submissionId === 'string' ? input.submissionId.trim() : '';
  if (!submissionId) {
    throw new HttpsError('invalid-argument', 'submissionId is required.');
  }

  const maskedRes = validateMaskedIdentifier(input.maskedIdentifier);
  if (!maskedRes.ok || !maskedRes.value) {
    throw new HttpsError('invalid-argument', maskedRes.error || 'Invalid maskedIdentifier.');
  }

  const verificationReference =
    typeof input.verificationReference === 'string' && input.verificationReference.trim()
      ? input.verificationReference.trim().slice(0, 120)
      : `KYC-REF-${submissionId.slice(0, 10).toUpperCase()}`;

  const subRef = db.collection('kyc_submissions').doc(submissionId);
  const subSnap = await subRef.get();
  if (!subSnap.exists) {
    throw new HttpsError('not-found', 'KYC submission not found.');
  }
  const subData = subSnap.data() || {};
  if (subData.candidateUid !== auth.uid) {
    throw new HttpsError('permission-denied', 'Cannot submit another candidate KYC submission.');
  }
  if (subData.submissionStatus !== 'DRAFT') {
    throw new HttpsError(
      'failed-precondition',
      `Only DRAFT submissions can be submitted (current status: ${subData.submissionStatus}).`
    );
  }

  // Verify uploaded & content-checked document metadata
  const docsSnap = await db
    .collection('kyc_document_metadata')
    .where('submissionId', '==', submissionId)
    .get();

  const uploadedDocs = docsSnap.docs
    .map((d) => ({ ref: d.ref, data: d.data() }))
    .filter((d) => d.data.uploadStatus === 'UPLOADED' && d.data.detectedMimeType);

  const uploadedTypes = new Set<KycDocumentType>(
    uploadedDocs.map((d) => d.data.documentType as KycDocumentType)
  );
  const missingTypes = REQUIRED_KYC_DOCUMENT_TYPES.filter((t) => !uploadedTypes.has(t));
  if (missingTypes.length > 0) {
    throw new HttpsError(
      'failed-precondition',
      `Missing required verified KYC document(s): ${missingTypes.join(', ')}.`
    );
  }

  const candRef = db.collection('candidates').doc(auth.uid);
  const privRef = db.collection('candidate_private').doc(auth.uid);
  const histSubmitRef = db.collection('kyc_review_history').doc();
  const histReviewRef = db.collection('kyc_review_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  const writeBatch = db.batch();

  writeBatch.update(subRef, {
    maskedIdentifier: maskedRes.value,
    verificationReference,
    submissionStatus: 'UNDER_REVIEW',
    manualReviewStatus: 'UNDER_REVIEW',
    submittedAt: FieldValue.serverTimestamp(),
    reviewReason: null,
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const d of uploadedDocs) {
    writeBatch.update(d.ref, {
      documentStatus: 'UNDER_REVIEW',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  // Non-sensitive KYC summary ONLY on `candidates/{uid}` (NEVER document URLs or full IDs!)
  writeBatch.update(candRef, {
    kycStatus: 'UNDER_REVIEW',
    kycSubmittedAt: FieldValue.serverTimestamp(),
    kycReviewVersion: Number(subData.submissionVersion || 1),
    kycResubmissionRequired: false,
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Server-write-only masked verification reference on `candidate_private/{uid}`
  writeBatch.set(
    privRef,
    {
      uid: auth.uid,
      latestSubmissionId: submissionId,
      verificationMethod: subData.verificationMethod || 'MASKED_DOCUMENT_UPLOAD',
      verificationProvider: subData.verificationProvider || 'FUTUREZAR_MANUAL_REVIEW',
      verificationReference,
      maskedIdentifier: maskedRes.value,
      kycStatus: 'UNDER_REVIEW',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // Immutable review history: DRAFT -> SUBMITTED -> UNDER_REVIEW
  writeBatch.set(histSubmitRef, {
    historyId: histSubmitRef.id,
    candidateUid: auth.uid,
    submissionId,
    previousStatus: 'DRAFT',
    newStatus: 'SUBMITTED',
    action: 'SUBMITTED',
    reason: `Candidate submitted KYC v${subData.submissionVersion || 1} with ${uploadedDocs.length} verified document(s).`,
    reviewedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(histReviewRef, {
    historyId: histReviewRef.id,
    candidateUid: auth.uid,
    submissionId,
    previousStatus: 'SUBMITTED',
    newStatus: 'UNDER_REVIEW',
    action: 'MOVED_TO_UNDER_REVIEW',
    reason: 'Backend document metadata and binary MIME verification passed; queued for Admin KYC review.',
    reviewedBy: 'system',
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(auditRef, {
    action: 'KYC_SUBMISSION_SUBMITTED',
    actorUid: auth.uid,
    actorRole: auth.role || 'candidate',
    targetUid: auth.uid,
    targetCollection: 'kyc_submissions',
    targetId: submissionId,
    metadata: {
      submissionVersion: subData.submissionVersion || 1,
      documentCount: uploadedDocs.length,
      documentTypes: Array.from(uploadedTypes),
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    submissionId,
    submissionStatus: 'UNDER_REVIEW' as KycStatus,
    documentCount: uploadedDocs.length,
  };
}

/**
 * 5. Authorized Admin / Super Admin reviews a KYC submission (`APPROVE`, `REJECT`, `REQUEST_RESUBMISSION`).
 *    - Strictly blocks candidates, HR, management, vendor, corporate, and self-review.
 *    - NEVER automatically approves the entire candidate lifecycle or authorizes work!
 *    - Writes immutable `kyc_review_history` and `audit_logs`.
 */
export async function handleReviewKycSubmission(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  env: NodeJS.ProcessEnv = process.env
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

  const subRef = db.collection('kyc_submissions').doc(submissionId);
  const subSnap = await subRef.get();
  if (!subSnap.exists) {
    throw new HttpsError('not-found', 'KYC submission not found.');
  }
  const subData = subSnap.data() || {};
  const targetUid = String(subData.candidateUid || '');

  if (targetUid === auth.uid) {
    throw new HttpsError('permission-denied', 'Admins cannot review their own KYC submission.');
  }

  const currentStatus = String(subData.submissionStatus || 'DRAFT') as KycStatus;
  const verdict = validateKycAdminReviewAction({ currentStatus, action, reason });
  if (!verdict.ok || !verdict.nextStatus || !verdict.normalizedAction) {
    throw new HttpsError('failed-precondition', verdict.error || 'Invalid KYC review action.');
  }

  const trimmedReason = String(reason).trim();
  const nextStatus = verdict.nextStatus;
  const docsSnap = await db
    .collection('kyc_document_metadata')
    .where('submissionId', '==', submissionId)
    .get();

  // Production Fail-Closed Malware Guard:
  // - In production (non-emulator), ALWAYS fails closed unless EVERY uploaded document has a genuine `CLEAN` verdict.
  //   Missing env vars NEVER disable production malware protection.
  // - QUARANTINED documents are ALWAYS blocked regardless of environment.
  if (nextStatus === 'APPROVED') {
    const requireCleanScan = isMalwareCleanVerdictRequiredForApproval(env);
    const uploadedDocs = docsSnap.docs.filter((d) => d.data().uploadStatus === 'UPLOADED');
    if (uploadedDocs.length === 0) {
      throw new HttpsError(
        'failed-precondition',
        'Cannot approve KYC submission without verified uploaded documents.'
      );
    }
    for (const d of uploadedDocs) {
      const dd = d.data();
      const scanVerdict = dd.malwareScanStatus;
      if (scanVerdict === 'QUARANTINED') {
        throw new HttpsError(
          'failed-precondition',
          `Cannot approve KYC: document ${d.id} is QUARANTINED by security checks.`
        );
      }
      if (requireCleanScan && scanVerdict !== 'CLEAN') {
        throw new HttpsError(
          'failed-precondition',
          `Production fail-closed security gate: cannot approve KYC while document ${d.id} malwareScanStatus is "${scanVerdict || 'MISSING'}" (verified CLEAN verdict required).`
        );
      }
    }
  }

  const candRef = db.collection('candidates').doc(targetUid);
  const privRef = db.collection('candidate_private').doc(targetUid);
  const histRef = db.collection('kyc_review_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  const writeBatch = db.batch();

  // Manual document review updates `manualReviewStatus` ONLY — NEVER falsifies `providerVerificationStatus`!
  writeBatch.update(subRef, {
    submissionStatus: nextStatus,
    manualReviewStatus: nextStatus,
    reviewedAt: FieldValue.serverTimestamp(),
    reviewedBy: auth.uid,
    reviewReason: trimmedReason,
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const d of docsSnap.docs) {
    if (d.data().uploadStatus === 'UPLOADED') {
      writeBatch.update(d.ref, {
        documentStatus: nextStatus,
        reviewedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }

  // Update ONLY non-sensitive KYC summary fields on `candidates/{uid}`.
  // CRITICAL: NEVER auto-transition `lifecycleState` to Approved or Work Active!
  const candKycSummaryPatch: Record<string, unknown> = {
    kycStatus: nextStatus,
    kycReviewedAt: FieldValue.serverTimestamp(),
    kycReviewVersion: Number(subData.submissionVersion || 1),
    kycResubmissionRequired: nextStatus === 'RESUBMISSION_REQUIRED',
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (nextStatus === 'APPROVED') {
    candKycSummaryPatch.kycApprovedAt = FieldValue.serverTimestamp();
  }
  writeBatch.update(candRef, candKycSummaryPatch);

  writeBatch.set(
    privRef,
    {
      uid: targetUid,
      kycStatus: nextStatus,
      latestSubmissionId: submissionId,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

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

  writeBatch.set(auditRef, {
    action: `KYC_SUBMISSION_${verdict.normalizedAction}`,
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid,
    targetCollection: 'kyc_submissions',
    targetId: submissionId,
    metadata: {
      previousStatus: currentStatus,
      newStatus: nextStatus,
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
    reviewReason: trimmedReason,
    historyId: histRef.id,
  };
}

/**
 * 6. Read-only KYC state retrieval for candidate owner (self only) or Admin/Super Admin.
 *    Never returns permanent public download URLs or forbidden raw sensitive data.
 */
export async function handleGetCandidateKycState(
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
      'You are not authorized to inspect another candidate KYC record.'
    );
  }

  const [candSnap, privSnap, subsSnap, docsSnap, histSnap] = await Promise.all([
    db.collection('candidates').doc(targetUid).get(),
    db.collection('candidate_private').doc(targetUid).get(),
    db.collection('kyc_submissions').where('candidateUid', '==', targetUid).get(),
    db.collection('kyc_document_metadata').where('candidateUid', '==', targetUid).get(),
    db.collection('kyc_review_history').where('candidateUid', '==', targetUid).get(),
  ]);

  const candData = candSnap.exists ? candSnap.data() || {} : {};
  const privData = privSnap.exists ? privSnap.data() || {} : {};

  const submissions = subsSnap.docs
    .map((d) => ({ id: d.id, ...serializeKycRecord(d.data()) }))
    .sort((a, b) => Number((b as Record<string, unknown>).submissionVersion || 0) - Number((a as Record<string, unknown>).submissionVersion || 0));

  const documents = docsSnap.docs.map((d) => ({ id: d.id, ...serializeKycRecord(d.data()) }));
  const reviewHistory = histSnap.docs.map((d) => ({ id: d.id, ...serializeKycRecord(d.data()) }));

  return {
    candidateUid: targetUid,
    summary: {
      kycStatus: String(candData.kycStatus || 'NOT_STARTED'),
      kycSubmittedAt: serializeTimestamp(candData.kycSubmittedAt),
      kycReviewedAt: serializeTimestamp(candData.kycReviewedAt),
      kycReviewVersion: Number(candData.kycReviewVersion || 0),
      kycResubmissionRequired: Boolean(candData.kycResubmissionRequired),
      kycApprovedAt: serializeTimestamp(candData.kycApprovedAt),
      maskedIdentifier: privData.maskedIdentifier || null,
      verificationMethod: privData.verificationMethod || null,
      verificationProvider: privData.verificationProvider || null,
      verificationReference: privData.verificationReference || null,
    },
    submissions,
    documents,
    reviewHistory,
  };
}

/**
 * 7. Secure, audited Admin-only private KYC document preview.
 *    - Enforces authenticated `admin` or `super_admin` Custom Claim.
 *    - Blocks quarantined or unverified documents.
 *    - Writes a mandatory immutable `KYC_DOCUMENT_ACCESSED_BY_ADMIN` record in `audit_logs`.
 *    - Never generates permanent public download URLs or writes URLs into Firestore.
 */
export async function handleGetAdminKycDocumentPreview(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  storageBucket?: ReturnType<admin.storage.Storage['bucket']>,
  env: NodeJS.ProcessEnv = process.env
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const documentId = typeof input.documentId === 'string' ? input.documentId.trim() : '';
  const accessReason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (!documentId) {
    throw new HttpsError('invalid-argument', 'documentId is required.');
  }
  if (accessReason.length < 5 || accessReason.length > 300) {
    throw new HttpsError(
      'invalid-argument',
      'A clear audit reason (5–300 characters) is required for every Admin KYC document preview.'
    );
  }

  const metaRef = db.collection('kyc_document_metadata').doc(documentId);
  const metaSnap = await metaRef.get();
  if (!metaSnap.exists) {
    throw new HttpsError('not-found', 'KYC document metadata record not found.');
  }
  const meta = metaSnap.data() || {};
  if (meta.uploadStatus !== 'UPLOADED') {
    throw new HttpsError(
      'failed-precondition',
      `Document cannot be previewed while uploadStatus is "${meta.uploadStatus}".`
    );
  }
  if (meta.malwareScanStatus === 'QUARANTINED') {
    throw new HttpsError(
      'failed-precondition',
      'Quarantined document cannot be previewed.'
    );
  }

  const storageObjectPath = String(meta.storageObjectPath || '');
  const bucketName =
    env.FIREBASE_STORAGE_BUCKET || 'futurezar-b9ba2.firebasestorage.app';
  const bucket = storageBucket || admin.storage().bucket(bucketName);
  const file = bucket.file(storageObjectPath);
  const [exists] = await file.exists();
  if (!exists) {
    throw new HttpsError('not-found', 'Private KYC Storage object not found.');
  }

  // Strictly <= 120 seconds; signed URLs are NEVER persisted to Firestore, audit_logs, or Storage metadata.
  const expiresInSeconds = 120;
  const auditRef = db.collection('audit_logs').doc();
  // Persist audit authorization record BEFORE issuing any preview access (fails closed if audit write throws).
  await auditRef.set({
    action: 'KYC_DOCUMENT_PREVIEW_AUTHORIZED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: String(meta.candidateUid || ''),
    targetCollection: 'kyc_document_metadata',
    targetId: documentId,
    metadata: {
      accessEventType: 'preview_authorization_issued',
      note: 'Records preview URL/stream authorization issuance; does not constitute proof of completed client download.',
      submissionId: String(meta.submissionId || ''),
      documentType: String(meta.documentType || ''),
      storageObjectPath,
      malwareScanStatus: String(meta.malwareScanStatus || 'PENDING_SCAN'),
      reason: accessReason,
      expiresInSeconds,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  if (!isLocalEmulatorRuntime(env)) {
    const [signedUrl] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInSeconds * 1000,
    });
    return {
      ok: true,
      documentId,
      auditLogId: auditRef.id,
      previewMode: 'short_lived_signed_url',
      signedUrl,
      expiresInSeconds,
      detectedMimeType: meta.detectedMimeType,
      malwareScanStatus: meta.malwareScanStatus,
    };
  }

  // In local Emulator (no IAM signBlob service account), return ephemeral non-persisted base64 stream
  const [buffer] = await file.download();
  return {
    ok: true,
    documentId,
    auditLogId: auditRef.id,
    previewMode: 'ephemeral_emulator_stream',
    contentBase64: buffer.toString('base64'),
    expiresInSeconds,
    detectedMimeType: meta.detectedMimeType,
    malwareScanStatus: meta.malwareScanStatus,
  };
}

/**
 * 8. External Aadhaar/PAN Provider Verification Gate (Strictly Fail-Closed).
 *    - Never calls external providers in Phase 2B-1.
 *    - Missing credentials MUST fail closed with PROVIDER_NOT_CONFIGURED and NEVER return verified=true.
 *    - Kept completely separate from manual Admin document review.
 */
export async function handleInitiateProviderKycVerification(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const safety = assertNoForbiddenSensitiveKycData(input);
  if (!safety.ok) {
    throw new HttpsError('invalid-argument', safety.error || 'Prohibited sensitive data detected.');
  }

  const submissionId = typeof input.submissionId === 'string' ? input.submissionId.trim() : '';
  const providerType = input.providerType as KycIdentityProviderType;

  if (!submissionId) {
    throw new HttpsError('invalid-argument', 'submissionId is required.');
  }
  if (providerType !== 'AADHAAR' && providerType !== 'PAN') {
    throw new HttpsError('invalid-argument', 'providerType must be AADHAAR or PAN.');
  }

  const subRef = db.collection('kyc_submissions').doc(submissionId);
  const subSnap = await subRef.get();
  if (!subSnap.exists) {
    throw new HttpsError('not-found', 'KYC submission not found.');
  }
  const subData = subSnap.data() || {};

  const adapter = getKycIdentityProviderAdapter(providerType);
  const result = await adapter.initiateVerification({
    candidateUid: String(subData.candidateUid || ''),
    submissionId,
    maskedIdentifier: String(subData.maskedIdentifier || ''),
  });

  await db.collection('audit_logs').add({
    action: 'KYC_PROVIDER_VERIFICATION_ATTEMPTED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: String(subData.candidateUid || ''),
    targetCollection: 'kyc_submissions',
    targetId: submissionId,
    metadata: {
      providerType,
      providerId: result.providerId,
      providerStatus: result.providerStatus,
      verified: result.verified,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await subRef.update({
    providerVerificationStatus: result.providerStatus,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (!result.ok || !result.verified) {
    throw new HttpsError(
      'failed-precondition',
      result.error || 'Identity provider verification failed or is not configured.'
    );
  }

  return result;
}
