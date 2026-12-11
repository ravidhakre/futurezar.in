/**
 * FutureZar — Phase 2B-2 Secure Bank/UPI + Dynamic Agreement Management & OTP Acceptance (Emulator E2E)
 *
 * Runs strictly against local Auth + Firestore + Functions Emulators.
 * Zero real emails, zero real bank verification calls, zero production data.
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

const PROJECT_ID = 'futurezar-b9ba2';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FS_HOST = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[0];
const FS_PORT = Number((process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[1] || 8080);
const FN_HOST = '127.0.0.1';
const FN_PORT = 5001;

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

async function expireOtpChallengeInEmulator(challengeId) {
  const url = `http://${FS_HOST}:${FS_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/agreement_acceptance_challenges/${challengeId}?updateMask.fieldPaths=expiresAt`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({
      fields: { expiresAt: { timestampValue: '2020-01-01T00:00:00Z' } },
    }),
  });
  if (!res.ok) throw new Error(`Failed to backdate OTP expiry: ${res.status}`);
}

async function readEmulatorDocAsOwner(collectionName, docId) {
  const url = `http://${FS_HOST}:${FS_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collectionName}/${docId}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: 'Bearer owner' },
  });
  if (!res.ok) throw new Error(`Failed to read ${collectionName}/${docId}: ${res.status}`);
  return res.json();
}
async function clearCooldownInEmulator(challengeId) {
  const url = `http://${FS_HOST}:${FS_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/agreement_acceptance_challenges/${challengeId}?updateMask.fieldPaths=cooldownUntil`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({
      fields: { cooldownUntil: { timestampValue: '2020-01-01T00:00:00Z' } },
    }),
  });
  if (!res.ok) throw new Error(`Failed to clear cooldown: ${res.status}`);
}

describe('FutureZar Phase 2B-2 — Bank/UPI + Dynamic Agreements & OTP (Emulator E2E)', () => {
  let app;
  let auth;
  let db;
  let functions;

  let cand1Uid;
  let cand2Uid;
  let hrUid;
  let adminUid;
  let superUid;

  let mainAgreementId;
  let publishedV1Id;
  let publishedV2Id;

  beforeAll(async () => {
    await clearEmulators();

    app = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        authDomain: 'futurezar-b9ba2.firebaseapp.com',
        projectId: PROJECT_ID,
      },
      'phase2b2-bank-agreement-e2e'
    );
    auth = getAuth(app);
    db = getFirestore(app);
    functions = getFunctions(app);

    connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
    connectFirestoreEmulator(db, FS_HOST, FS_PORT);
    connectFunctionsEmulator(functions, FN_HOST, FN_PORT);

    const c1 = await createUserWithEmailAndPassword(auth, 'p2b2.cand1@emulator.test', 'TestPass#2026');
    cand1Uid = c1.user.uid;
    await setEmulatorCustomRole(cand1Uid, 'candidate');

    const c2 = await createUserWithEmailAndPassword(auth, 'p2b2.cand2@emulator.test', 'TestPass#2026');
    cand2Uid = c2.user.uid;
    await setEmulatorCustomRole(cand2Uid, 'candidate');

    const hr = await createUserWithEmailAndPassword(auth, 'p2b2.hr@emulator.test', 'TestPass#2026');
    hrUid = hr.user.uid;
    await setEmulatorCustomRole(hrUid, 'hr');

    const adm = await createUserWithEmailAndPassword(auth, 'p2b2.admin@emulator.test', 'TestPass#2026');
    adminUid = adm.user.uid;
    await setEmulatorCustomRole(adminUid, 'admin');

    const sup = await createUserWithEmailAndPassword(auth, 'p2b2.super@emulator.test', 'TestPass#2026');
    superUid = sup.user.uid;
    await setEmulatorCustomRole(superUid, 'super_admin');

    // Provision cand1 profile
    await signInWithEmailAndPassword(auth, 'p2b2.cand1@emulator.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    await httpsCallable(functions, 'createCandidateProfile')({
      fullName: 'Vikram Joshi',
      mobile: '9820445566',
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

  it('1. runs complete Bank/UPI workflow with masking, idempotency, HR block, resubmission, and zero cross-domain auto-approval', async () => {
    const submitBank = httpsCallable(functions, 'submitCandidateBankDetails');
    const getBankState = httpsCallable(functions, 'getCandidateBankState');
    const getQueue = httpsCallable(functions, 'getAdminBankReviewQueue');
    const reviewBank = httpsCallable(functions, 'reviewCandidateBankSubmission');

    await loginAs('p2b2.cand1@emulator.test');
    const sub1 = await submitBank({
      accountHolderName: 'Vikram Joshi',
      bankName: 'HDFC Bank',
      accountNumber: '50100234567842',
      ifscCode: 'HDFC0001042',
      accountType: 'SAVINGS',
      upiId: 'vikram.j@okhdfcbank',
      idempotencyKey: 'bank_idem_v1_001',
    });
    expect(sub1.data.ok).toBe(true);
    expect(sub1.data.submissionVersion).toBe(1);
    expect(sub1.data.maskedAccountNumber).toBe('XXXXXXXXXX7842');
    expect(sub1.data.maskedUpiId).toBe('vi***@okhdfcbank');

    // Idempotent replay does not create duplicate submission
    const replay = await submitBank({
      accountHolderName: 'Vikram Joshi',
      bankName: 'HDFC Bank',
      accountNumber: '50100234567842',
      ifscCode: 'HDFC0001042',
      accountType: 'SAVINGS',
      upiId: 'vikram.j@okhdfcbank',
      idempotencyKey: 'bank_idem_v1_001',
    });
    expect(replay.data.idempotentReplay).toBe(true);
    expect(replay.data.submissionId).toBe(sub1.data.submissionId);

    // Ordinary candidate read returns masked data only; public candidate doc has zero raw account numbers
    const state1 = await getBankState({});
    expect(state1.data.summary.maskedAccountNumber).toBe('XXXXXXXXXX7842');
    expect(JSON.stringify(state1.data)).not.toContain('50100234567842');

    const candSnap = await getDoc(doc(db, 'candidates', cand1Uid));
    expect(candSnap.data().bankStatus).toBe('UNDER_REVIEW');
    expect(JSON.stringify(candSnap.data())).not.toContain('50100234567842');

    // Candidate 2 and HR denied bank details & review queue
    await loginAs('p2b2.cand2@emulator.test');
    await expect(getBankState({ candidateUid: cand1Uid })).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });

    await loginAs('p2b2.hr@emulator.test');
    await expect(getQueue({})).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // Admin opens queue, requests resubmission -> Candidate submits v2 -> Admin verifies v2
    await loginAs('p2b2.admin@emulator.test');
    const queue = await getQueue({ status: 'UNDER_REVIEW' });
    expect(queue.data.submissions).toHaveLength(1);
    expect(queue.data.auditLogId).toBeTruthy();
    // Masked queue MUST NEVER expose full bank account number or raw UPI ID
    expect(JSON.stringify(queue.data.submissions)).not.toContain('50100234567842');
    expect(JSON.stringify(queue.data.submissions)).not.toContain('vikram.j@okhdfcbank');
    expect(JSON.stringify(queue.data.submissions)).toContain('XXXXXXXXXX7842');

    // Verify `candidate_bank_private` stores AES-256-GCM KMS envelope (NEVER plaintext account number!)
    const rawVaultDoc = await readEmulatorDocAsOwner('candidate_bank_private', cand1Uid);
    expect(rawVaultDoc.fields.encryptionMode.stringValue).toBe('aes-256-gcm-kms-v1');
    expect(JSON.stringify(rawVaultDoc)).not.toContain('50100234567842');
    expect(JSON.stringify(rawVaultDoc)).not.toContain('vikram.j@okhdfcbank');

    // Dedicated audited callable decrypts minimum necessary detail for Admin and writes BANK_SENSITIVE_DETAIL_ACCESSED audit log (with ZERO raw bank data)
    const getDetail = httpsCallable(functions, 'getAdminCandidateBankVerificationDetail');
    const detailRes = await getDetail({
      submissionId: sub1.data.submissionId,
      reason: 'Manual Admin verification of account holder name and account number.',
    });
    expect(detailRes.data.ok).toBe(true);
    expect(detailRes.data.accountNumber).toBe('50100234567842');
    expect(detailRes.data.upiId).toBe('vikram.j@okhdfcbank');
    expect(detailRes.data.auditLogId).toBeTruthy();
    const auditDoc = await readEmulatorDocAsOwner('audit_logs', detailRes.data.auditLogId);
    expect(auditDoc.fields.action.stringValue).toBe('BANK_SENSITIVE_DETAIL_ACCESSED');
    expect(JSON.stringify(auditDoc)).not.toContain('50100234567842');
    expect(JSON.stringify(auditDoc)).not.toContain('vikram.j@okhdfcbank');

    // HR strictly denied sensitive bank detail access
    await loginAs('p2b2.hr@emulator.test');
    await expect(
      getDetail({
        submissionId: sub1.data.submissionId,
        reason: 'Unauthorized HR bank inspection attempt.',
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    await loginAs('p2b2.admin@emulator.test');

    await reviewBank({
      submissionId: sub1.data.submissionId,
      action: 'REQUEST_RESUBMISSION',
      reason: 'Please confirm updated IFSC code for Pune branch.',
    });

    await loginAs('p2b2.cand1@emulator.test');
    const sub2 = await submitBank({
      accountHolderName: 'Vikram Joshi',
      bankName: 'HDFC Bank',
      accountNumber: '50100234569911',
      ifscCode: 'HDFC0002045',
      accountType: 'SAVINGS',
      upiId: 'vikram.j@okhdfcbank',
    });
    expect(sub2.data.submissionVersion).toBe(2);

    await loginAs('p2b2.admin@emulator.test');
    const verRes = await reviewBank({
      submissionId: sub2.data.submissionId,
      action: 'VERIFY',
      reason: 'Manual bank verification matched candidate identity.',
    });
    expect(verRes.data.newStatus).toBe('VERIFIED');
    expect(verRes.data.manualReviewStatus).toBe('VERIFIED');
    expect(verRes.data.externalBankVerificationStatus).toBe('NOT_INITIATED');

    // Bank verification MUST NOT auto-approve KYC or candidate lifecycle
    const candAfterBank = await getDoc(doc(db, 'candidates', cand1Uid));
    expect(candAfterBank.data().bankStatus).toBe('VERIFIED');
    expect(candAfterBank.data().lifecycleState).toBe('Registration Pending');
    expect(candAfterBank.data().kycStatus).toBe('locked');
  }, 45000);

  it('2. runs Admin Agreement CRUD, immutable versioning, draft deletion, and applicability filtering', async () => {
    const createDraft = httpsCallable(functions, 'createAgreementDraft');
    const updateDraft = httpsCallable(functions, 'updateAgreementDraft');
    const createVersion = httpsCallable(functions, 'createAgreementVersion');
    const publishVersion = httpsCallable(functions, 'publishAgreementVersion');
    const deleteDraft = httpsCallable(functions, 'deleteAgreementDraft');
    const getApplicable = httpsCallable(functions, 'getCandidateApplicableAgreements');

    await loginAs('p2b2.admin@emulator.test');

    // Create & edit v1.0 draft
    const d1 = await createDraft({
      title: 'Candidate Work Agreement',
      agreementType: 'Candidate Work Agreement',
      description: 'Terms governing independent AI data collection tasks.',
      contentBody: 'This Agreement defines project participation rules for FutureZar contributors.',
      effectiveDate: '2026-12-01',
      applicability: {
        roles: ['candidate'],
        projectIds: [],
        mandatory: true,
        requireReacceptanceOnNewVersion: true,
      },
      clauses: [
        { heading: 'Privacy Rules', body: 'Never record sensitive screens, bystanders, or private identity documents.' },
      ],
    });
    mainAgreementId = d1.data.agreementId;
    publishedV1Id = d1.data.versionId;

    await updateDraft({
      versionId: publishedV1Id,
      title: 'FutureZar Candidate Work Agreement',
      agreementType: 'Candidate Work Agreement',
      description: 'Updated draft terms governing AI data collection tasks.',
      contentBody: 'This Agreement defines project participation rules and quality expectations for FutureZar contributors.',
      effectiveDate: '2026-12-01',
      applicability: {
        roles: ['candidate'],
        projectIds: [],
        mandatory: true,
        requireReacceptanceOnNewVersion: true,
      },
      clauses: [
        { heading: 'Privacy Rules', body: 'Never record sensitive screens, bystanders, or private identity documents.' },
        { heading: 'Project Basis', body: 'Participation is project-based without guaranteed employment.' },
      ],
    });

    // Publish v1.0 -> becomes strictly immutable!
    await publishVersion({ versionId: publishedV1Id, reason: 'Initial legal release v1.0.' });

    // Editing or deleting PUBLISHED v1.0 MUST fail
    await expect(
      updateDraft({
        versionId: publishedV1Id,
        title: 'Tampered Published',
        agreementType: 'Candidate Work Agreement',
        description: 'Attempt to mutate immutable version.',
        contentBody: 'Attempt to mutate immutable published version text.',
        effectiveDate: '2026-12-01',
        clauses: [{ heading: 'Bad', body: 'Should fail immediately.' }],
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    await expect(deleteDraft({ versionId: publishedV1Id })).rejects.toMatchObject({
      code: 'functions/failed-precondition',
    });

    // Create unused v1.1 draft and delete it cleanly
    const d11 = await createVersion({
      agreementId: mainAgreementId,
      versionBump: 'minor',
      title: 'Unused Minor Draft',
      agreementType: 'Candidate Work Agreement',
      description: 'Temporary unused draft to verify safe deletion.',
      contentBody: 'Temporary draft body that will be deleted before publication.',
      effectiveDate: '2026-12-05',
      clauses: [{ heading: 'Temp', body: 'Temporary clause text for deletion test.' }],
    });
    expect(d11.data.versionNumber).toBe('1.1');
    const delRes = await deleteDraft({ versionId: d11.data.versionId });
    expect(delRes.data.ok).toBe(true);

    // Create & publish v2.0 -> v1.0 remains preserved as ARCHIVED!
    const d20 = await createVersion({
      agreementId: mainAgreementId,
      versionBump: 'major',
      title: 'FutureZar Candidate Work Agreement v2',
      agreementType: 'Candidate Work Agreement',
      description: 'Updated v2.0 terms with explicit recording compliance clauses.',
      contentBody: 'This v2.0 Agreement governs all FutureZar candidate AI training tasks effective Dec 2026.',
      effectiveDate: '2026-12-01',
      applicability: {
        roles: ['candidate'],
        projectIds: [],
        mandatory: true,
        requireReacceptanceOnNewVersion: true,
      },
      clauses: [
        { heading: 'Privacy & Consent', body: 'All recordings must obey strict zero-PII and consent guidelines.' },
        { heading: 'QA-Verified Payouts', body: 'Earnings accrue solely on verified approved work hours.' },
      ],
    });
    publishedV2Id = d20.data.versionId;
    await publishVersion({ versionId: publishedV2Id, reason: 'Publishing v2.0 compliance update.' });

    expect((await getDoc(doc(db, 'agreement_versions', publishedV1Id))).data().status).toBe('ARCHIVED');
    expect((await getDoc(doc(db, 'agreement_versions', publishedV2Id))).data().status).toBe('PUBLISHED');

    // Create a project-specific agreement NOT applicable to cand1
    const projDraft = await createDraft({
      title: 'Automotive Special NDA',
      agreementType: 'Project-Specific Agreement',
      description: 'Applicable only to PRJ-AUTO-999.',
      contentBody: 'Confidentiality terms specific to Automotive Robotics Project PRJ-AUTO-999.',
      effectiveDate: '2026-12-01',
      applicability: {
        roles: ['candidate'],
        projectIds: ['PRJ-AUTO-999'],
        mandatory: true,
        requireReacceptanceOnNewVersion: true,
      },
      clauses: [{ heading: 'Factory NDA', body: 'Do not disclose automotive assembly line layouts.' }],
    });
    await publishVersion({ versionId: projDraft.data.versionId, reason: 'Publish project NDA.' });

    // Candidate 1 sees ONLY applicable v2.0 general agreement, NOT project-specific NDA
    await loginAs('p2b2.cand1@emulator.test');
    const appRes = await getApplicable({});
    expect(appRes.data.applicableAgreements).toHaveLength(1);
    expect(appRes.data.applicableAgreements[0].versionId).toBe(publishedV2Id);
    expect(appRes.data.allMandatoryAccepted).toBe(false);
  }, 45000);

  it('3. enforces OTP consent, wrong-code/expiry/replay/duplicate protection, and preserves accepted snapshots on archive', async () => {
    const initiateOtp = httpsCallable(functions, 'initiateAgreementAcceptanceOtp');
    const readTestOtp = httpsCallable(functions, 'readEmulatorTestOtp');
    const verifyAccept = httpsCallable(functions, 'verifyOtpAndAcceptAgreement');
    const archiveAgr = httpsCallable(functions, 'archiveAgreement');
    const getApplicable = httpsCallable(functions, 'getCandidateApplicableAgreements');

    await loginAs('p2b2.cand1@emulator.test');
    const sessionId = 'session_e2e_cand1_001';

    // Forged archived version ID (v1.0) MUST be rejected
    await expect(
      initiateOtp({ agreementId: mainAgreementId, versionId: publishedV1Id, sessionId })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Initiate OTP for v2.0 (uses EmulatorOnlyOtpTestAdapter when AGREEMENT_OTP_EMULATOR_TEST_MODE=true)
    const ch1 = await initiateOtp({
      agreementId: mainAgreementId,
      versionId: publishedV2Id,
      sessionId,
    });
    expect(ch1.data.ok).toBe(true);

    // Resend within 60s cooldown rejected
    await expect(
      initiateOtp({ agreementId: mainAgreementId, versionId: publishedV2Id, sessionId })
    ).rejects.toMatchObject({ code: 'functions/resource-exhausted' });

    // Test expiry on ch1 & verify challenge document NEVER stores plaintext OTP or server pepper
    const otp1 = (await readTestOtp({ challengeId: ch1.data.challengeId })).data.otpCode;
    const rawChallengeDoc = await readEmulatorDocAsOwner(
      'agreement_acceptance_challenges',
      ch1.data.challengeId
    );
    const rawChallengeJson = JSON.stringify(rawChallengeDoc);
    expect(rawChallengeDoc.fields.hashAlgorithm.stringValue).toBe('hmac-sha256-peppered-v1');
    expect(rawChallengeJson).not.toContain(otp1);
    if (process.env.AGREEMENT_OTP_HMAC_PEPPER) {
      expect(rawChallengeJson).not.toContain(process.env.AGREEMENT_OTP_HMAC_PEPPER);
    }
    await expireOtpChallengeInEmulator(ch1.data.challengeId);
    await expect(
      verifyAccept({
        challengeId: ch1.data.challengeId,
        agreementId: mainAgreementId,
        versionId: publishedV2Id,
        sessionId,
        otpCode: otp1,
        explicitConsentAccepted: true,
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Clear cooldown on ch1 & initiate fresh challenge ch2
    await clearCooldownInEmulator(ch1.data.challengeId);
    const ch2 = await initiateOtp({
      agreementId: mainAgreementId,
      versionId: publishedV2Id,
      sessionId,
    });
    const otp2 = (await readTestOtp({ challengeId: ch2.data.challengeId })).data.otpCode;

    // Missing explicit consent checkbox rejected
    await expect(
      verifyAccept({
        challengeId: ch2.data.challengeId,
        agreementId: mainAgreementId,
        versionId: publishedV2Id,
        sessionId,
        otpCode: otp2,
        explicitConsentAccepted: false,
      })
    ).rejects.toMatchObject({ code: 'functions/invalid-argument' });

    // Wrong OTP rejected
    const wrongOtp = otp2 === '000000' ? '111111' : '000000';
    await expect(
      verifyAccept({
        challengeId: ch2.data.challengeId,
        agreementId: mainAgreementId,
        versionId: publishedV2Id,
        sessionId,
        otpCode: wrongOtp,
        explicitConsentAccepted: true,
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // Candidate 2 cannot accept using Candidate 1's challenge
    await loginAs('p2b2.cand2@emulator.test');
    await expect(
      verifyAccept({
        challengeId: ch2.data.challengeId,
        agreementId: mainAgreementId,
        versionId: publishedV2Id,
        sessionId,
        otpCode: otp2,
        explicitConsentAccepted: true,
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // Candidate 1 verifies valid OTP + active checkbox -> IMMUTABLE acceptance recorded!
    await loginAs('p2b2.cand1@emulator.test');
    const accRes = await verifyAccept({
      challengeId: ch2.data.challengeId,
      agreementId: mainAgreementId,
      versionId: publishedV2Id,
      sessionId,
      otpCode: otp2,
      explicitConsentAccepted: true,
    });
    expect(accRes.data.ok).toBe(true);
    expect(accRes.data.acceptanceStatus).toBe('ACCEPTED');
    expect(accRes.data.otpVerificationStatus).toBe('VERIFIED');

    // Replay / duplicate acceptance strictly blocked
    await expect(
      verifyAccept({
        challengeId: ch2.data.challengeId,
        agreementId: mainAgreementId,
        versionId: publishedV2Id,
        sessionId,
        otpCode: otp2,
        explicitConsentAccepted: true,
      })
    ).rejects.toMatchObject({ code: 'functions/already-exists' });

    const afterAcc = await getApplicable({});
    expect(afterAcc.data.allMandatoryAccepted).toBe(true);
    expect(afterAcc.data.acceptances).toHaveLength(1);

    // Admin archives agreement -> Candidate 1 immutable acceptance snapshot remains preserved!
    await loginAs('p2b2.admin@emulator.test');
    await archiveAgr({
      agreementId: mainAgreementId,
      reason: 'Archiving superseded 2026 cohort agreement.',
    });

    await loginAs('p2b2.cand1@emulator.test');
    const accDocSnap = await getDoc(
      doc(db, 'candidate_agreement_acceptances', `${cand1Uid}_${publishedV2Id}`)
    );
    expect(accDocSnap.exists()).toBe(true);
    expect(accDocSnap.data().agreementSnapshot.title).toBe('FutureZar Candidate Work Agreement v2');
  }, 45000);
});
