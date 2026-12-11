/**
 * FutureZar — Phase 2B-1 Final Security Audit & KYC E2E (Local Emulators)
 *
 * Runs exclusively against local Auth + Firestore + Storage + Functions Emulators.
 * Verifies all 4 security audit controls:
 * 1. Malware scanning honesty (`SCANNER_NOT_CONFIGURED`, never falsely `CLEAN`; spoofed binaries quarantined/deleted).
 * 2. Fail-closed Aadhaar/PAN provider adapters (missing credentials fail closed; manual review kept separate).
 * 3. Admin private document preview (`getAdminKycDocumentPreview` requires Admin + reason + writes `audit_logs`; zero direct Storage reads).
 * 4. Storage authorization (`storage.rules` cross-service Firestore slot verification blocks arbitrary paths, wrong size/MIME, overwrite, delete, and cross-candidate access).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  getIdToken,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
} from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
} from 'firebase/functions';
import {
  connectStorageEmulator,
  deleteObject,
  getBytes,
  getStorage,
  ref,
  uploadBytes,
} from 'firebase/storage';

const PROJECT_ID = 'futurezar-b9ba2';
const BUCKET = 'futurezar-b9ba2.firebasestorage.app';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FS_HOST = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[0];
const FS_PORT = Number((process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[1] || 8080);
const FN_HOST = '127.0.0.1';
const FN_PORT = 5001;
const ST_HOST = '127.0.0.1';
const ST_PORT = 9199;

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);
const VALID_PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
const SPOOFED_HTML_AS_PDF = new TextEncoder().encode('<html><script>alert("spoof")</script></html>');

async function clearEmulators() {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  await fetch(
    `http://${FS_HOST}:${FS_PORT}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
}

async function setEmulatorCustomRole(uid, role) {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ localId: uid, customAttributes: JSON.stringify({ role }) }),
    }
  );
  if (!res.ok) throw new Error(`Failed to set claim: ${res.status}`);
}

async function expireUploadSlotInEmulator(documentId) {
  const url = `http://${FS_HOST}:${FS_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/kyc_document_metadata/${documentId}?updateMask.fieldPaths=uploadSlotExpiresAt`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    },
    body: JSON.stringify({
      fields: {
        uploadSlotExpiresAt: { timestampValue: '2020-01-01T00:00:00Z' },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to backdate slot expiry in emulator: ${res.status} ${await res.text()}`);
  }
}

describe('FutureZar Phase 2B-1 — Secure KYC Backend & Storage Audit (Emulator E2E)', () => {
  let app;
  let auth;
  let db;
  let functions;
  let storage;

  let cand1Uid;
  let cand2Uid;
  let hrUid;
  let adminUid;
  let superUid;

  let draft1Id;
  let frontDocId;
  let uploadedFrontPath;

  beforeAll(async () => {
    await clearEmulators();

    app = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        authDomain: 'futurezar-b9ba2.firebaseapp.com',
        projectId: PROJECT_ID,
        storageBucket: BUCKET,
      },
      'phase2b1-kyc-e2e'
    );
    auth = getAuth(app);
    db = getFirestore(app);
    functions = getFunctions(app);
    storage = getStorage(app);

    connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
    connectFirestoreEmulator(db, FS_HOST, FS_PORT);
    connectFunctionsEmulator(functions, FN_HOST, FN_PORT);
    connectStorageEmulator(storage, ST_HOST, ST_PORT);

    const c1 = await createUserWithEmailAndPassword(auth, 'kyc.cand1@emulator.test', 'TestPass#2026');
    cand1Uid = c1.user.uid;
    await setEmulatorCustomRole(cand1Uid, 'candidate');

    const c2 = await createUserWithEmailAndPassword(auth, 'kyc.cand2@emulator.test', 'TestPass#2026');
    cand2Uid = c2.user.uid;
    await setEmulatorCustomRole(cand2Uid, 'candidate');

    const hr = await createUserWithEmailAndPassword(auth, 'kyc.hr@emulator.test', 'TestPass#2026');
    hrUid = hr.user.uid;
    await setEmulatorCustomRole(hrUid, 'hr');

    const adm = await createUserWithEmailAndPassword(auth, 'kyc.admin@emulator.test', 'TestPass#2026');
    adminUid = adm.user.uid;
    await setEmulatorCustomRole(adminUid, 'admin');

    const sup = await createUserWithEmailAndPassword(auth, 'kyc.super@emulator.test', 'TestPass#2026');
    superUid = sup.user.uid;
    await setEmulatorCustomRole(superUid, 'super_admin');

    // Create cand1 profile and advance lifecycle: Registration Pending -> HR Verification -> KYC Pending
    await signInWithEmailAndPassword(auth, 'kyc.cand1@emulator.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    const createProfile = httpsCallable(functions, 'createCandidateProfile');
    await createProfile({
      fullName: 'Meera Nair',
      mobile: '9820112233',
      state: 'Maharashtra',
      city: 'Pune',
      pinCode: '411045',
      education: 'Graduate',
      workPreference: 'Hybrid',
      preferredIndustry: 'Household Activities',
      recordingDevice: {
        deviceType: 'Android',
        brand: 'OnePlus',
        model: 'OnePlus 13',
        customModel: '',
      },
      termsAccepted: true,
    });

    await signInWithEmailAndPassword(auth, 'kyc.hr@emulator.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    const transitionStatus = httpsCallable(functions, 'transitionCandidateStatus');
    await transitionStatus({
      candidateUid: cand1Uid,
      nextStatus: 'HR Verification',
      reason: 'Picked up for HR onboarding screening.',
    });
    await transitionStatus({
      candidateUid: cand1Uid,
      nextStatus: 'KYC Pending',
      reason: 'Initial HR screening passed; unlocking KYC step.',
    });

    await signOut(auth);
  }, 45000);

  afterAll(async () => {
    if (auth) await signOut(auth).catch(() => {});
    if (app) await deleteApp(app).catch(() => {});
  });

  async function loginAs(email) {
    const cred = await signInWithEmailAndPassword(auth, email, 'TestPass#2026');
    await getIdToken(cred.user, true);
    return cred.user;
  }

  it('1. enforces server-authorized Storage paths, blocks arbitrary creation/overwrite/delete/cross-candidate, and quarantines spoofed files', async () => {
    const startDraft = httpsCallable(functions, 'startOrGetKycDraft');
    const prepareUpload = httpsCallable(functions, 'prepareKycDocumentUpload');
    const finalizeUpload = httpsCallable(functions, 'finalizeKycDocumentUpload');

    await loginAs('kyc.cand1@emulator.test');
    const draft = await startDraft({ verificationMethod: 'MASKED_DOCUMENT_UPLOAD' });
    expect(draft.data.ok).toBe(true);
    expect(draft.data.submissionVersion).toBe(1);
    draft1Id = draft.data.submissionId;

    // A. Arbitrary path creation inside own UID WITHOUT server-issued slot MUST be denied
    await expect(
      uploadBytes(
        ref(storage, `kyc_private/${cand1Uid}/${draft1Id}/unissued12345.png`),
        VALID_PNG_BYTES,
        {
          contentType: 'image/png',
          customMetadata: { documentId: 'unissued12345', submissionId: draft1Id },
        }
      )
    ).rejects.toMatchObject({ code: 'storage/unauthorized' });

    // B. Spoofed file (.pdf declared, HTML bytes inside) -> backend detects magic-byte mismatch, deletes object, invalidates slot
    const spoofPrep = await prepareUpload({
      submissionId: draft1Id,
      documentType: 'ADDRESS_PROOF',
      originalFilename: 'spoofed.pdf',
      declaredMimeType: 'application/pdf',
      fileSize: SPOOFED_HTML_AS_PDF.byteLength,
    });
    await uploadBytes(ref(storage, spoofPrep.data.storageObjectPath), SPOOFED_HTML_AS_PDF, {
      contentType: 'application/pdf',
      customMetadata: { documentId: spoofPrep.data.documentId, submissionId: draft1Id },
    });
    await expect(finalizeUpload({ documentId: spoofPrep.data.documentId })).rejects.toMatchObject({
      code: 'functions/invalid-argument',
    });

    // Replaying an invalidated/quarantined slot even with valid bytes MUST be denied by storage.rules
    await expect(
      uploadBytes(ref(storage, spoofPrep.data.storageObjectPath), SPOOFED_HTML_AS_PDF, {
        contentType: 'application/pdf',
        customMetadata: { documentId: spoofPrep.data.documentId, submissionId: draft1Id },
      })
    ).rejects.toMatchObject({ code: 'storage/unauthorized' });

    // B2. Expired upload slot MUST be denied by storage.rules AND rejected by finalizeKycDocumentUpload
    const expiredPrep = await prepareUpload({
      submissionId: draft1Id,
      documentType: 'IDENTITY_BACK',
      originalFilename: 'expired_slot.png',
      declaredMimeType: 'image/png',
      fileSize: VALID_PNG_BYTES.byteLength,
    });
    await expireUploadSlotInEmulator(expiredPrep.data.documentId);
    await expect(
      uploadBytes(ref(storage, expiredPrep.data.storageObjectPath), VALID_PNG_BYTES, {
        contentType: 'image/png',
        customMetadata: { documentId: expiredPrep.data.documentId, submissionId: draft1Id },
      })
    ).rejects.toMatchObject({ code: 'storage/unauthorized' });
    await expect(finalizeUpload({ documentId: expiredPrep.data.documentId })).rejects.toMatchObject({
      code: 'functions/failed-precondition',
    });

    // C. Prepare valid PNG slot -> mismatched size or MIME rejected by storage.rules
    const frontPrep = await prepareUpload({
      submissionId: draft1Id,
      documentType: 'IDENTITY_FRONT',
      originalFilename: 'masked_id_front.png',
      declaredMimeType: 'image/png',
      fileSize: VALID_PNG_BYTES.byteLength,
    });
    frontDocId = frontPrep.data.documentId;
    uploadedFrontPath = frontPrep.data.storageObjectPath;

    await expect(
      uploadBytes(ref(storage, uploadedFrontPath), VALID_PDF_BYTES, {
        contentType: 'image/png',
        customMetadata: { documentId: frontDocId, submissionId: draft1Id },
      })
    ).rejects.toMatchObject({ code: 'storage/unauthorized' });

    // Exact matching upload to server-authorized slot succeeds
    await uploadBytes(ref(storage, uploadedFrontPath), VALID_PNG_BYTES, {
      contentType: 'image/png',
      customMetadata: { documentId: frontDocId, submissionId: draft1Id },
    });
    const frontFinal = await finalizeUpload({ documentId: frontDocId });
    expect(frontFinal.data.ok).toBe(true);
    expect(frontFinal.data.detectedMimeType).toBe('image/png');
    expect(frontFinal.data.uploadStatus).toBe('UPLOADED');
    // Audit Control 1: NEVER falsely marks CLEAN when no malware scanning engine is configured!
    expect(frontFinal.data.malwareScanStatus).toBe('SCANNER_NOT_CONFIGURED');

    // Overwrite and client-side deletion of uploaded object MUST be denied
    await expect(
      uploadBytes(ref(storage, uploadedFrontPath), VALID_PNG_BYTES, {
        contentType: 'image/png',
        customMetadata: { documentId: frontDocId, submissionId: draft1Id },
      })
    ).rejects.toMatchObject({ code: 'storage/unauthorized' });

    await expect(deleteObject(ref(storage, uploadedFrontPath))).rejects.toMatchObject({
      code: 'storage/unauthorized',
    });

    // Direct client Storage read MUST be denied even for owner (zero direct bucket reads)
    await expect(getBytes(ref(storage, uploadedFrontPath))).rejects.toMatchObject({
      code: 'storage/unauthorized',
    });

    // Upload valid SELFIE_VERIFICATION PDF
    const selfiePrep = await prepareUpload({
      submissionId: draft1Id,
      documentType: 'SELFIE_VERIFICATION',
      originalFilename: 'selfie_check.pdf',
      declaredMimeType: 'application/pdf',
      fileSize: VALID_PDF_BYTES.byteLength,
    });
    await uploadBytes(ref(storage, selfiePrep.data.storageObjectPath), VALID_PDF_BYTES, {
      contentType: 'application/pdf',
      customMetadata: { documentId: selfiePrep.data.documentId, submissionId: draft1Id },
    });
    const selfieFinal = await finalizeUpload({ documentId: selfiePrep.data.documentId });
    expect(selfieFinal.data.detectedMimeType).toBe('application/pdf');
    expect(selfieFinal.data.malwareScanStatus).toBe('SCANNER_NOT_CONFIGURED');

    // Cross-candidate read/write denied for Candidate 2
    await loginAs('kyc.cand2@emulator.test');
    await expect(getBytes(ref(storage, uploadedFrontPath))).rejects.toMatchObject({
      code: 'storage/unauthorized',
    });
    await expect(
      uploadBytes(
        ref(storage, `kyc_private/${cand1Uid}/${draft1Id}/intruder123.png`),
        VALID_PNG_BYTES,
        {
          contentType: 'image/png',
          customMetadata: { documentId: frontDocId, submissionId: draft1Id },
        }
      )
    ).rejects.toMatchObject({ code: 'storage/unauthorized' });
  }, 45000);

  it('2. enforces audited Admin preview, fail-closed provider gate, resubmission flow, and non-auto-approval', async () => {
    const startDraft = httpsCallable(functions, 'startOrGetKycDraft');
    const prepareUpload = httpsCallable(functions, 'prepareKycDocumentUpload');
    const finalizeUpload = httpsCallable(functions, 'finalizeKycDocumentUpload');
    const submitKyc = httpsCallable(functions, 'submitKycSubmission');
    const reviewKyc = httpsCallable(functions, 'reviewKycSubmission');
    const getKycState = httpsCallable(functions, 'getCandidateKycState');
    const getAdminPreview = httpsCallable(functions, 'getAdminKycDocumentPreview');
    const initiateProvider = httpsCallable(functions, 'initiateProviderKycVerification');

    // Candidate 1 blocked from raw Aadhaar & blocked from Admin preview
    await loginAs('kyc.cand1@emulator.test');
    await expect(
      submitKyc({ submissionId: draft1Id, maskedIdentifier: '1234 5678 9012' })
    ).rejects.toMatchObject({ code: 'functions/invalid-argument' });

    await expect(
      getAdminPreview({ documentId: frontDocId, reason: 'Candidate attempting preview' })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    const sub1Res = await submitKyc({
      submissionId: draft1Id,
      maskedIdentifier: 'XXXX-XXXX-4821',
    });
    expect(sub1Res.data.submissionStatus).toBe('UNDER_REVIEW');

    // HR blocked from Admin preview
    await loginAs('kyc.hr@emulator.test');
    await expect(
      getAdminPreview({ documentId: frontDocId, reason: 'HR attempting KYC document preview' })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // Admin direct Storage read blocked (must use audited callable!)
    await loginAs('kyc.admin@emulator.test');
    await expect(getBytes(ref(storage, uploadedFrontPath))).rejects.toMatchObject({
      code: 'storage/unauthorized',
    });

    // Admin audited preview succeeds & creates immutable audit_logs entry
    const previewRes = await getAdminPreview({
      documentId: frontDocId,
      reason: 'Verifying candidate masked ID front image during KYC review.',
    });
    expect(previewRes.data.ok).toBe(true);
    expect(previewRes.data.previewMode).toBe('ephemeral_emulator_stream');
    expect(previewRes.data.expiresInSeconds).toBe(120);
    expect(previewRes.data.auditLogId).toBeTruthy();
    expect(previewRes.data.contentBase64).toBeTruthy();

    // Verify audit log written as access authorization (not falsely proof of download) and zero URL persisted
    await loginAs('kyc.super@emulator.test');
    const auditSnap = await getDoc(doc(db, 'audit_logs', previewRes.data.auditLogId));
    expect(auditSnap.exists()).toBe(true);
    expect(auditSnap.data().action).toBe('KYC_DOCUMENT_PREVIEW_AUTHORIZED');
    expect(auditSnap.data().metadata.accessEventType).toBe('preview_authorization_issued');
    expect(auditSnap.data().metadata.signedUrl).toBeUndefined();
    expect(auditSnap.data().actorUid).toBe(adminUid);
    expect(auditSnap.data().targetId).toBe(frontDocId);

    // Audit Control 2: Provider verification MUST fail closed when credentials are missing
    await loginAs('kyc.admin@emulator.test');
    await expect(
      initiateProvider({ submissionId: draft1Id, providerType: 'AADHAAR' })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    const sub1AfterProvider = await getDoc(doc(db, 'kyc_submissions', draft1Id));
    expect(sub1AfterProvider.data().providerVerificationStatus).toBe('PROVIDER_NOT_CONFIGURED');

    // Admin requests resubmission -> Candidate uploads v2 -> Admin approves manual review
    const resubRes = await reviewKyc({
      submissionId: draft1Id,
      action: 'REQUEST_RESUBMISSION',
      reason: 'Please upload a clearer masked ID front document.',
    });
    expect(resubRes.data.newStatus).toBe('RESUBMISSION_REQUIRED');

    await loginAs('kyc.cand1@emulator.test');
    const draft2 = await startDraft({ verificationMethod: 'MASKED_DOCUMENT_UPLOAD' });
    expect(draft2.data.submissionVersion).toBe(2);
    const draft2Id = draft2.data.submissionId;

    for (const [docType, filename, mime, bytes] of [
      ['IDENTITY_FRONT', 'masked_id_v2.png', 'image/png', VALID_PNG_BYTES],
      ['SELFIE_VERIFICATION', 'selfie_v2.pdf', 'application/pdf', VALID_PDF_BYTES],
    ]) {
      const p = await prepareUpload({
        submissionId: draft2Id,
        documentType: docType,
        originalFilename: filename,
        declaredMimeType: mime,
        fileSize: bytes.byteLength,
      });
      await uploadBytes(ref(storage, p.data.storageObjectPath), bytes, {
        contentType: mime,
        customMetadata: { documentId: p.data.documentId, submissionId: draft2Id },
      });
      await finalizeUpload({ documentId: p.data.documentId });
    }

    await submitKyc({ submissionId: draft2Id, maskedIdentifier: 'XXXX-XXXX-4821' });

    await loginAs('kyc.admin@emulator.test');
    const approveRes = await reviewKyc({
      submissionId: draft2Id,
      action: 'APPROVE',
      reason: 'Replacement masked ID and selfie verified by Admin manual review.',
    });
    expect(approveRes.data.newStatus).toBe('APPROVED');

    // Verify manual review is kept strictly separate from provider verification & candidate lifecycle!
    const sub2Snap = await getDoc(doc(db, 'kyc_submissions', draft2Id));
    expect(sub2Snap.data().manualReviewStatus).toBe('APPROVED');
    expect(sub2Snap.data().providerVerificationStatus).toBe('NOT_INITIATED');

    const candSnap = await getDoc(doc(db, 'candidates', cand1Uid));
    expect(candSnap.data().kycStatus).toBe('APPROVED');
    expect(candSnap.data().lifecycleState).toBe('KYC Pending');

    // Candidate 2 blocked from reading Candidate 1 KYC state
    await loginAs('kyc.cand2@emulator.test');
    await expect(getKycState({ candidateUid: cand1Uid })).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });
  }, 45000);
});
