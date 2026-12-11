/**
 * FutureZar — Final Independent Acceptance Audit (Emulator E2E)
 *
 * Independently verifies:
 * 1. Complete unbroken Candidate Journey (Registration -> HR -> Profile -> KYC -> Bank KMS ->
 *    Agreement + Peppered OTP -> Admin Approval -> Training -> Project -> Work Reporting ->
 *    Daily Advance -> Weekly Final Reconciliation -> Wallet -> Withdrawal).
 * 2. Financial Integrity (independent hand-calculated math, negative reconciliation non-auto-deduction,
 *    daily_snapshot isolation, company receivables separation, ₹500 minimum, concurrent lock).
 * 3. Adversarial 7-Role Security Matrix + Forensic `audit_logs` PII/Secret Redaction Sweep.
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
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { connectStorageEmulator, getStorage, ref as storageRef, uploadBytes } from 'firebase/storage';

const PROJECT_ID = 'futurezar-b9ba2';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FS_HOST = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[0];
const FS_PORT = Number((process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[1] || 8080);

// Minimal valid 1x1 PNG bytes (satisfies magic-byte validation without real identity documents)
const SYNTHETIC_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function clearEmulators() {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  await fetch(
    `http://${FS_HOST}:${FS_PORT}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
}

async function setClaim(uid, role) {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ localId: uid, customAttributes: JSON.stringify({ role }) }),
    }
  );
  if (!res.ok) throw new Error(`setClaim failed: ${res.status}`);
}

async function listAllAuditLogsAsOwner() {
  const url = `http://${FS_HOST}:${FS_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/audit_logs?pageSize=200`;
  const res = await fetch(url, { headers: { Authorization: 'Bearer owner' } });
  if (!res.ok) throw new Error(`list audit_logs failed: ${res.status}`);
  return res.json();
}

describe('FutureZar — Independent Acceptance Audit (Audits 1, 2 & 3)', () => {
  let app;
  let auth;
  let functions;
  let storage;

  const uids = {};

  beforeAll(async () => {
    await clearEmulators();
    app = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        authDomain: 'futurezar-b9ba2.firebaseapp.com',
        projectId: PROJECT_ID,
        storageBucket: 'futurezar-b9ba2.firebasestorage.app',
      },
      'final-acceptance-audit'
    );
    auth = getAuth(app);
    functions = getFunctions(app);
    storage = getStorage(app);

    connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
    connectStorageEmulator(storage, '127.0.0.1', 9199);

    const mk = async (key, email, role) => {
      const c = await createUserWithEmailAndPassword(auth, email, 'AuditPass#2026');
      await setClaim(c.user.uid, role);
      uids[key] = c.user.uid;
    };

    await mk('cand1', 'audit.cand1@emulator.test', 'candidate');
    await mk('cand2', 'audit.cand2@emulator.test', 'candidate');
    await mk('vendor1', 'audit.vendor1@emulator.test', 'vendor');
    await mk('corp1', 'audit.corp1@emulator.test', 'corporate');
    await mk('hr1', 'audit.hr1@emulator.test', 'hr');
    await mk('mgmt1', 'audit.mgmt1@emulator.test', 'management');
    await mk('admin1', 'audit.admin1@emulator.test', 'admin');
    await mk('super1', 'audit.super1@emulator.test', 'super_admin');
    await signOut(auth);
  }, 45000);

  afterAll(async () => {
    if (auth) await signOut(auth).catch(() => {});
    if (app) await deleteApp(app).catch(() => {});
  });

  async function loginAs(email) {
    const c = await signInWithEmailAndPassword(auth, email, 'AuditPass#2026');
    await getIdToken(c.user, true);
    return c.user;
  }

  const SECRET_BANK_ACCT = '90112233445566';
  const SECRET_UPI = 'audit.cand1@oksbi';
  let capturedOtpCode = '';

  it('Audit 1A: executes Candidate Onboarding -> HR -> Profile -> KYC -> Bank KMS -> Agreement + Peppered OTP -> Admin Approval', async () => {

    // 1. Candidate Registration & Profile Provisioning
    await loginAs('audit.cand1@emulator.test');
    const profRes = await httpsCallable(functions, 'createCandidateProfile')({
      fullName: 'Siddharth Kulkarni',
      mobile: '9820778899',
      state: 'Maharashtra',
      city: 'Pune',
      pinCode: '411004',
      education: 'Graduate',
      workPreference: 'Hybrid',
      preferredIndustry: 'Household Activities',
      recordingDevice: { deviceType: 'Android', brand: 'Google Pixel', model: 'Pixel 9', customModel: '' },
      termsAccepted: true,
    });
    expect(profRes.data.uid).toBe(uids.cand1);
    expect(profRes.data.candidateId).toMatch(/^FZ-CAN-\d{6}$/);
    expect(profRes.data.lifecycleState).toBe('Registration Pending');

    // 2. HR Verification (Registration Pending -> HR Verification -> KYC Pending)
    await loginAs('audit.hr1@emulator.test');
    await httpsCallable(functions, 'saveHrCandidateReview')({
      candidateUid: uids.cand1,
      screeningNotes: 'HR phone verification passed; Pixel 9 confirmed.',
      contactVerified: true,
      nextLifecycleState: 'HR Verification',
    });
    await httpsCallable(functions, 'saveHrCandidateReview')({
      candidateUid: uids.cand1,
      screeningNotes: 'Cleared HR screening; unlocking KYC upload.',
      contactVerified: true,
      nextLifecycleState: 'KYC Pending',
    });

    // 3. Candidate Login -> Profile Edit -> KYC Private Storage Upload -> Admin KYC Approval
    await loginAs('audit.cand1@emulator.test');
    await httpsCallable(functions, 'updateCandidateProfile')({
      city: 'Mumbai',
      pinCode: '400001',
    });

    const draftRes = await httpsCallable(functions, 'startOrGetKycDraft')({});
    const kycSubId = draftRes.data.submissionId;

    for (const docType of ['IDENTITY_FRONT', 'SELFIE_VERIFICATION']) {
      const slot = await httpsCallable(functions, 'prepareKycDocumentUpload')({
        submissionId: kycSubId,
        documentType: docType,
        originalFilename: `${docType.toLowerCase()}.png`,
        declaredMimeType: 'image/png',
        fileSize: SYNTHETIC_PNG.byteLength,
      });
      await uploadBytes(storageRef(storage, slot.data.storageObjectPath), SYNTHETIC_PNG, {
        contentType: 'image/png',
        customMetadata: { documentId: slot.data.documentId, submissionId: kycSubId },
      });
      const fin = await httpsCallable(functions, 'finalizeKycDocumentUpload')({
        documentId: slot.data.documentId,
      });
      expect(fin.data.ok).toBe(true);
    }

    await httpsCallable(functions, 'submitKycSubmission')({
      submissionId: kycSubId,
      maskedIdentifier: 'XXXX-XXXX-4321',
    });

    await loginAs('audit.admin1@emulator.test');
    const kycRev = await httpsCallable(functions, 'reviewKycSubmission')({
      submissionId: kycSubId,
      action: 'APPROVE',
      reason: 'Emulator audit verification of synthetic KYC documents.',
    });
    expect(kycRev.data.newStatus).toBe('APPROVED');

    // 4. Bank/UPI Submission (KMS Encrypted) -> Audited Detail Reveal -> Admin Verification
    await loginAs('audit.cand1@emulator.test');
    const bankSub = await httpsCallable(functions, 'submitCandidateBankDetails')({
      accountHolderName: 'Siddharth Kulkarni',
      bankName: 'State Bank of India',
      accountNumber: SECRET_BANK_ACCT,
      ifscCode: 'SBIN0001234',
      accountType: 'SAVINGS',
      upiId: SECRET_UPI,
      idempotencyKey: 'audit_bank_001',
    });
    expect(bankSub.data.maskedAccountNumber).toBe('XXXXXXXXXX5566');

    await loginAs('audit.admin1@emulator.test');
    const bankDetail = await httpsCallable(functions, 'getAdminCandidateBankVerificationDetail')({
      submissionId: bankSub.data.submissionId,
      reason: 'Audit verification of bank account holder name and account number.',
    });
    expect(bankDetail.data.accountNumber).toBe(SECRET_BANK_ACCT);
    expect(bankDetail.data.upiId).toBe(SECRET_UPI);

    const bankRev = await httpsCallable(functions, 'reviewCandidateBankSubmission')({
      submissionId: bankSub.data.submissionId,
      action: 'VERIFY',
      reason: 'Manual verification confirmed synthetic bank details.',
    });
    expect(bankRev.data.newStatus).toBe('VERIFIED');

    // 5. Dynamic Agreement Creation, Publish & Peppered OTP Acceptance
    const agrDraft = await httpsCallable(functions, 'createAgreementDraft')({
      title: 'FutureZar Audit Candidate Agreement',
      agreementType: 'Candidate Work Agreement',
      description: 'Independent project-based AI data collection participation agreement.',
      contentBody: 'This agreement defines quality, privacy, and non-employment project terms.',
      effectiveDate: '2026-12-01',
      applicability: {
        roles: ['candidate'],
        projectIds: [],
        mandatory: true,
        requireReacceptanceOnNewVersion: true,
      },
      clauses: [{ heading: 'Privacy', body: 'Never capture unredacted PII or bystanders.' }],
    });
    await httpsCallable(functions, 'publishAgreementVersion')({
      versionId: agrDraft.data.versionId,
      reason: 'Publish v1.0 for acceptance audit.',
    });

    await loginAs('audit.cand1@emulator.test');
    const sessionId = 'audit_session_0001';
    const otpInit = await httpsCallable(functions, 'initiateAgreementAcceptanceOtp')({
      agreementId: agrDraft.data.agreementId,
      versionId: agrDraft.data.versionId,
      sessionId,
    });
    const otpCode = (
      await httpsCallable(functions, 'readEmulatorTestOtp')({ challengeId: otpInit.data.challengeId })
    ).data.otpCode;
    capturedOtpCode = otpCode;
    const accRes = await httpsCallable(functions, 'verifyOtpAndAcceptAgreement')({
      challengeId: otpInit.data.challengeId,
      agreementId: agrDraft.data.agreementId,
      versionId: agrDraft.data.versionId,
      sessionId,
      otpCode,
      explicitConsentAccepted: true,
    });
    expect(accRes.data.acceptanceStatus).toBe('ACCEPTED');

    // 6. Admin Lifecycle Progression -> Approved
    await loginAs('audit.admin1@emulator.test');
    const transition = httpsCallable(functions, 'transitionCandidateStatus');
    await transition({ candidateUid: uids.cand1, nextStatus: 'Agreement Pending', reason: 'KYC approved.' });
    await transition({ candidateUid: uids.cand1, nextStatus: 'Under Review', reason: 'Agreement accepted.' });
    await transition({ candidateUid: uids.cand1, nextStatus: 'Approved', reason: 'Compliance approved.' });
  }, 90000);

  it('Audit 1B & 2A: executes Training (50h) -> Project -> Work Reporting -> Daily Advance -> Weekly Final Reconciliation -> Wallet -> Paid Withdrawal + Audit Log PII Sweep', async () => {
    await loginAs('audit.admin1@emulator.test');
    const transition = httpsCallable(functions, 'transitionCandidateStatus');

    const prog = await httpsCallable(functions, 'createTrainingProgram')({
      title: 'Audit Household SOP Track',
      industry: 'Household Activities',
      description: '7-day 50h minimum training program.',
      durationDays: 7,
      minRequiredHours: 50,
      targetHours: 70,
      passingScore: 80,
      materials: [{ title: 'Capture SOP', durationMinutes: 60 }],
    });
    const enr = await httpsCallable(functions, 'enrollCandidateTraining')({
      candidateUid: uids.cand1,
      programId: prog.data.programId,
      startDate: '2026-12-01',
      endDate: '2026-12-08',
    });
    await transition({ candidateUid: uids.cand1, nextStatus: 'Training Active', reason: 'Enrolled in SOP.' });
    for (let d = 1; d <= 5; d += 1) {
      await httpsCallable(functions, 'logTrainingAttendance')({
        enrollmentId: enr.data.enrollmentId,
        attendanceDate: `2026-12-0${d}`,
        attendanceStatus: 'PRESENT',
        hoursCompleted: 10,
      });
    }
    await httpsCallable(functions, 'reviewCandidateTraining')({
      enrollmentId: enr.data.enrollmentId,
      action: 'APPROVE',
      remarks: 'Passed 50h SOP evaluation at 94%.',
      assessmentScore: 94,
    });
    await transition({ candidateUid: uids.cand1, nextStatus: 'Training Completed', reason: '50h training passed.' });

    const proj = await httpsCallable(functions, 'createOrUpdateProject')({
      title: 'Audit Robotics Kitchen Project',
      industry: 'Household Activities',
      description: 'Structured daily kitchen capture at ₹150/hr.',
      requirements: 'Approved KYC, Agreement, and 50h Training.',
      instructions: 'Follow zero-PII capture SOP.',
      workMode: 'Remote / Home',
      location: 'Pan-India',
      requiredWorkers: 20,
      startDate: '2026-12-08',
      hourlyRateInr: 150,
      trainingProgramId: prog.data.programId,
      corporateClientUid: uids.corp1,
      assignedVendorUids: [uids.vendor1],
      status: 'ACTIVE',
    });
    await httpsCallable(functions, 'assignCandidatesToProject')({
      projectId: proj.data.projectId,
      candidateUids: [uids.cand1],
      vendorUid: uids.vendor1,
      targetHours: 60,
    });
    await transition({ candidateUid: uids.cand1, nextStatus: 'Work Active', reason: 'Project assigned.' });

    // 7. Work Reporting: Daily Provisional (8h @ ₹150 = ₹1200) -> Disburse ₹1200 -> Weekly Final (14h @ ₹150 = ₹2100)
    //    Independent Expected Calculation:
    //    - Daily Advance Paid = 8 * 150 = ₹1200
    //    - Final Approved Earnings = 14 * 150 = ₹2100
    //    - Net Additional Payable = 2100 - 1200 = ₹900 (90000 paise)
    //    - Company Receivable = ₹3150 (315000 paise, separate ledger)
    await httpsCallable(functions, 'configureCompanyReportingPolicy')({
      sourceCompany: 'AUDITCO',
      payableHourSource: 'billableHours',
      defaultFinalRatePolicy: 'period_locked_rate',
      reason: 'AuditCo confirmed billableHours is candidate payable metric.',
    });

    const dailyBatch = await httpsCallable(functions, 'importWorkReportBatch')({
      sourceFilename: 'AUDITCO_Daily_2026-12-09.xlsx',
      sourceCompany: 'AUDITCO',
      reportType: 'daily_provisional',
      workDate: '2026-12-09',
      reportingPeriodStart: '2026-12-08',
      reportingPeriodEnd: '2026-12-14',
      sourceFileHash: 'audit_daily_hash_001',
      rows: [
        {
          userId: 'AUD-1',
          username: 'Siddharth',
          email: 'audit.cand1@emulator.test',
          totalHours: 8.5,
          billableHours: 8,
          rejectedHours: 0.5,
        },
      ],
    });
    const dailyApp = await httpsCallable(functions, 'approveDailyReportBatch')({
      batchId: dailyBatch.data.batchId,
      applicableHourlyRate: 150,
      rateSnapshotId: proj.data.activeRateSnapshotId,
    });
    expect(dailyApp.data.ledgerEntriesCreated).toHaveLength(1);
    const ledgerId = dailyApp.data.ledgerEntriesCreated[0].ledgerEntryId;

    const disb = await httpsCallable(functions, 'recordDailyPaymentDisbursement')({
      ledgerEntryId: ledgerId,
      paymentReference: 'IMPS-AUDIT-1200',
    });
    expect(disb.data.dailyPaymentsMade).toBe(1200);

    const finalBatch = await httpsCallable(functions, 'importWorkReportBatch')({
      sourceFilename: 'AUDITCO_WeeklyFinal_W50.xlsx',
      sourceCompany: 'AUDITCO',
      reportType: 'weekly_final',
      reportingPeriodStart: '2026-12-08',
      reportingPeriodEnd: '2026-12-14',
      sourceFileHash: 'audit_final_hash_001',
      rows: [
        {
          userId: 'AUD-1',
          username: 'Siddharth',
          email: 'audit.cand1@emulator.test',
          totalHours: 15,
          billableHours: 14,
          rejectedHours: 1,
        },
      ],
    });
    const recRes = await httpsCallable(functions, 'approveFinalReportAndReconcile')({
      batchId: finalBatch.data.batchId,
      finalRatePolicy: 'period_locked_rate',
      reason: 'Weekly W50 final hours reconciled against paid daily advance.',
    });
    expect(recRes.data.reconciliations).toHaveLength(1);
    const recRow = recRes.data.reconciliations[0];
    expect(recRow.finalApprovedHours).toBe(14);
    expect(recRow.finalApprovedEarnings).toBe(2100);
    expect(recRow.dailyPaymentsMade).toBe(1200);
    expect(recRow.reconciliationDifference).toBe(900);
    expect(recRow.additionalPayable).toBe(900);

    // 8. Credit Wallet from Reconciliation (90000 paise) + Separate Company Receivable (315000 paise)
    const creditRes = await httpsCallable(functions, 'creditWalletFromReconciliation')({
      reconciliationId: recRow.reconciliationId,
      companyReceivableAmountInr: 3150,
    });
    expect(creditRes.data.creditedPaise).toBe(90000);
    expect(creditRes.data.availableBalanceInr).toBe(900);

    // 9. Candidate Withdrawal: ₹499 rejected -> ₹600 held atomically -> duplicate blocked -> Admin settles PAID
    await loginAs('audit.cand1@emulator.test');
    await expect(
      httpsCallable(functions, 'requestCandidateWithdrawal')({
        amountInr: 499,
        idempotencyKey: 'audit_wd_low',
      })
    ).rejects.toMatchObject({ code: 'functions/invalid-argument' });

    const wd = await httpsCallable(functions, 'requestCandidateWithdrawal')({
      amountInr: 600,
      idempotencyKey: 'audit_wd_600',
    });
    expect(wd.data.availableBalancePaise).toBe(30000);
    expect(wd.data.onHoldBalancePaise).toBe(60000);

    await expect(
      httpsCallable(functions, 'requestCandidateWithdrawal')({
        amountInr: 500,
        idempotencyKey: 'audit_wd_concurrent',
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    await loginAs('audit.admin1@emulator.test');
    await httpsCallable(functions, 'reviewCandidateWithdrawal')({
      withdrawalId: wd.data.withdrawalId,
      nextStatus: 'APPROVED',
      reason: 'Approved audit withdrawal.',
    });
    const settled = await httpsCallable(functions, 'reviewCandidateWithdrawal')({
      withdrawalId: wd.data.withdrawalId,
      nextStatus: 'PAID',
      reason: 'Settled manual bank reference.',
      paymentReference: 'NEFT-AUDIT-600',
    });
    // Independent Expected Final Wallet State:
    // Available = ₹900 - ₹600 = ₹300 (30000 paise)
    // On-Hold = ₹0
    // Paid Total = ₹1200 daily advance + ₹600 withdrawal = ₹1800 (180000 paise)
    expect(settled.data.availableBalancePaise).toBe(30000);
    expect(settled.data.onHoldBalancePaise).toBe(0);
    expect(settled.data.paidAmountPaise).toBe(180000);

    const finSummary = await httpsCallable(functions, 'getAdminFinanceSummary')({});
    expect(finSummary.data.summary.totalCompanyReceivablesInr).toBe(3150);
    expect(finSummary.data.summary.totalCandidatePayableInr).toBe(300);

    // 10. Forensic Audit Log PII/Secret Redaction Sweep across ALL generated audit logs
    const auditResp = await listAllAuditLogsAsOwner();
    const auditDump = JSON.stringify(auditResp);
    expect(auditDump).not.toContain(SECRET_BANK_ACCT);
    expect(auditDump).not.toContain(SECRET_UPI);
    expect(auditDump).not.toContain(capturedOtpCode);
    if (process.env.AGREEMENT_OTP_HMAC_PEPPER) {
      expect(auditDump).not.toContain(process.env.AGREEMENT_OTP_HMAC_PEPPER);
    }
    if (process.env.BANK_KMS_EMULATOR_KEK) {
      expect(auditDump).not.toContain(process.env.BANK_KMS_EMULATOR_KEK);
    }
  }, 90000);

  it('Audit 2B & 3: verifies negative reconciliation non-auto-deduction, daily_snapshot isolation, and 7-role adversarial denials', async () => {
    // Provision cand2 for negative reconciliation test
    await loginAs('audit.cand2@emulator.test');
    await httpsCallable(functions, 'createCandidateProfile')({
      fullName: 'Meera Deshmukh',
      mobile: '9820665544',
      state: 'Karnataka',
      city: 'Bengaluru',
      pinCode: '560001',
      education: 'Graduate',
      workPreference: 'Remote / Home',
      preferredIndustry: 'Retail & Commerce',
      recordingDevice: { deviceType: 'iPhone', brand: 'Apple', model: 'iPhone 15', customModel: '' },
      termsAccepted: true,
    });

    await loginAs('audit.admin1@emulator.test');

    // Daily snapshot MUST NOT generate daily payouts and MUST block delta when unconfirmed
    const snap1 = await httpsCallable(functions, 'importWorkReportBatch')({
      sourceFilename: 'AUDITCO_Snap1.xlsx',
      sourceCompany: 'AUDITCO',
      reportType: 'daily_snapshot',
      snapshotDate: '2026-12-08',
      reportingPeriodStart: '2026-12-08',
      reportingPeriodEnd: '2026-12-14',
      periodSemantics: 'unconfirmed',
      sourceFileHash: 'audit_snap_001',
      rows: [
        { userId: 'AUD-2', username: 'Meera', email: 'audit.cand2@emulator.test', totalHours: 10, billableHours: 10, rejectedHours: 0 },
      ],
    });
    await expect(
      httpsCallable(functions, 'approveDailyReportBatch')({
        batchId: snap1.data.batchId,
        applicableHourlyRate: 150,
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Negative reconciliation: Daily Advance Paid = 10h * ₹150 = ₹1500; Final Approved = 6h * ₹150 = ₹900 -> Net = -₹600
    const d2 = await httpsCallable(functions, 'importWorkReportBatch')({
      sourceFilename: 'AUDITCO_Daily_C2.xlsx',
      sourceCompany: 'AUDITCO',
      reportType: 'daily_provisional',
      workDate: '2026-12-16',
      reportingPeriodStart: '2026-12-15',
      reportingPeriodEnd: '2026-12-21',
      sourceFileHash: 'audit_daily_c2_001',
      rows: [
        { userId: 'AUD-2', username: 'Meera', email: 'audit.cand2@emulator.test', totalHours: 10, billableHours: 10, rejectedHours: 0 },
      ],
    });
    const d2App = await httpsCallable(functions, 'approveDailyReportBatch')({
      batchId: d2.data.batchId,
      applicableHourlyRate: 150,
      rateSnapshotId: 'rate_audit_neg_150',
    });
    await httpsCallable(functions, 'recordDailyPaymentDisbursement')({
      ledgerEntryId: d2App.data.ledgerEntriesCreated[0].ledgerEntryId,
      paymentReference: 'IMPS-AUDIT-1500',
    });

    const f2 = await httpsCallable(functions, 'importWorkReportBatch')({
      sourceFilename: 'AUDITCO_Final_C2.xlsx',
      sourceCompany: 'AUDITCO',
      reportType: 'weekly_final',
      reportingPeriodStart: '2026-12-15',
      reportingPeriodEnd: '2026-12-21',
      sourceFileHash: 'audit_final_c2_001',
      rows: [
        { userId: 'AUD-2', username: 'Meera', email: 'audit.cand2@emulator.test', totalHours: 10, billableHours: 6, rejectedHours: 4 },
      ],
    });
    const recNeg = await httpsCallable(functions, 'approveFinalReportAndReconcile')({
      batchId: f2.data.batchId,
      finalRatePolicy: 'period_locked_rate',
      reason: 'Final QA rejected 4 hours; verifying manual review adjustment.',
    });
    const negRow = recNeg.data.reconciliations[0];
    expect(negRow.finalApprovedEarnings).toBe(900);
    expect(negRow.dailyPaymentsMade).toBe(1500);
    expect(negRow.reconciliationDifference).toBe(-600);
    expect(negRow.additionalPayable).toBe(0);
    expect(negRow.adjustmentUnderReview).toBe(600);
    expect(negRow.autoDeduct).toBe(false);

    // Wallet credit MUST refuse negative reconciliation (never auto-deduct!)
    await expect(
      httpsCallable(functions, 'creditWalletFromReconciliation')({
        reconciliationId: negRow.reconciliationId,
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Adversarial 7-Role Callable Denials
    // 1. Candidate 2 cannot inspect Candidate 1 profile, bank, wallet, or admin queues
    await loginAs('audit.cand2@emulator.test');
    await expect(httpsCallable(functions, 'getCandidateProfile')({ candidateUid: uids.cand1 })).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getCandidateBankState')({ candidateUid: uids.cand1 })).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getCandidateWalletOverview')({ candidateUid: uids.cand1 })).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getAdminFinanceSummary')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // 2. HR denied Bank Queue, Bank Detail, Finance Summary, System Config
    await loginAs('audit.hr1@emulator.test');
    await expect(httpsCallable(functions, 'getAdminBankReviewQueue')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getAdminFinanceSummary')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getGovernanceDashboardData')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // 3. Management denied Bank Queue, Finance Summary, System Config, Audit Logs
    await loginAs('audit.mgmt1@emulator.test');
    await expect(httpsCallable(functions, 'getAdminBankReviewQueue')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getAdminFinanceSummary')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getGovernanceDashboardData')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    // Management IS permitted work ops overview
    expect((await httpsCallable(functions, 'getWorkOperationsOverview')({})).data.ok).toBe(true);

    // 4. Vendor denied Corporate portal & Candidate private/bank endpoints
    await loginAs('audit.vendor1@emulator.test');
    await expect(httpsCallable(functions, 'getCorporatePortalData')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getCandidateBankState')({ candidateUid: uids.cand1 })).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // 5. Corporate denied Vendor portal & Admin endpoints
    await loginAs('audit.corp1@emulator.test');
    await expect(httpsCallable(functions, 'getVendorPortalData')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await expect(httpsCallable(functions, 'getAdminFinanceSummary')({})).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // 6. Admin vs Super Admin separation
    await loginAs('audit.admin1@emulator.test');
    const admGov = await httpsCallable(functions, 'getGovernanceDashboardData')({});
    expect(admGov.data.canViewAuditLogs).toBe(false);
    expect(admGov.data.auditLogs).toHaveLength(0);
    await expect(
      httpsCallable(functions, 'updateSystemConfig')({
        configId: 'platform_policy',
        reason: 'Admin should not edit system_config.',
        settings: { minWithdrawalInr: 500 },
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // 7. Super Admin has audit_logs + system_config write
    await loginAs('audit.super1@emulator.test');
    const supGov = await httpsCallable(functions, 'getGovernanceDashboardData')({});
    expect(supGov.data.canViewAuditLogs).toBe(true);
    expect(supGov.data.auditLogs.length).toBeGreaterThan(5);
  }, 90000);
});
