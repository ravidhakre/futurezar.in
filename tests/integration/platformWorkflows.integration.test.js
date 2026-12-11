/**
 * FutureZar — Phases 2C, 2E, 2F, HR, Governance, Notifications & Support Tickets (Emulator E2E)
 *
 * Strictly local Auth + Firestore + Functions Emulators. Zero production data, zero real money/emails.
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

const PROJECT_ID = 'futurezar-b9ba2';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FS_HOST = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[0];
const FS_PORT = Number((process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[1] || 8080);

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
  if (!res.ok) throw new Error(`Failed to set claim: ${res.status}`);
}

async function patchDocAsOwner(collection, docId, fields) {
  const keys = Object.keys(fields);
  const mask = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const url = `http://${FS_HOST}:${FS_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${collection}/${docId}?${mask}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Failed to patch ${collection}/${docId}: ${res.status}`);
}

describe('FutureZar — Complete Platform Workflows (2C Training/Projects, 2E Wallet/Withdrawals, 2F Vendor/Corporate, HR, Support)', () => {
  let app;
  let auth;
  let functions;

  let candUid;
  let hrUid;
  let vendor1Uid;
  let vendor2Uid;
  let corp1Uid;
  let corp2Uid;
  let adminUid;
  let superUid;

  beforeAll(async () => {
    await clearEmulators();
    app = initializeApp(
      { apiKey: 'demo-emulator-api-key', authDomain: 'futurezar-b9ba2.firebaseapp.com', projectId: PROJECT_ID },
      'platform-workflows-e2e'
    );
    auth = getAuth(app);
    functions = getFunctions(app);
    connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);

    const mk = async (email, role) => {
      const c = await createUserWithEmailAndPassword(auth, email, 'TestPass#2026');
      await setClaim(c.user.uid, role);
      return c.user.uid;
    };

    candUid = await mk('pw.cand@emulator.test', 'candidate');
    hrUid = await mk('pw.hr@emulator.test', 'hr');
    vendor1Uid = await mk('pw.vendor1@emulator.test', 'vendor');
    vendor2Uid = await mk('pw.vendor2@emulator.test', 'vendor');
    corp1Uid = await mk('pw.corp1@emulator.test', 'corporate');
    corp2Uid = await mk('pw.corp2@emulator.test', 'corporate');
    adminUid = await mk('pw.admin@emulator.test', 'admin');
    superUid = await mk('pw.super@emulator.test', 'super_admin');

    await signInWithEmailAndPassword(auth, 'pw.cand@emulator.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    await httpsCallable(functions, 'createCandidateProfile')({
      fullName: 'Kiran Deshpande',
      mobile: '9820112233',
      state: 'Maharashtra',
      city: 'Pune',
      pinCode: '411001',
      education: 'Graduate',
      workPreference: 'Hybrid',
      preferredIndustry: 'Household Activities',
      recordingDevice: { deviceType: 'Android', brand: 'Samsung', model: 'Galaxy S24', customModel: '' },
      termsAccepted: true,
    });
    await signOut(auth);
  }, 45000);

  afterAll(async () => {
    if (auth) await signOut(auth).catch(() => {});
    if (app) await deleteApp(app).catch(() => {});
  });

  async function loginAs(email) {
    const c = await signInWithEmailAndPassword(auth, email, 'TestPass#2026');
    await getIdToken(c.user, true);
    return c.user;
  }

  it('1. executes HR screening, Phase 2C Training (50h minimum gate) & Project assignment, and Phase 2F Vendor/Corporate tenant isolation', async () => {
    // HR screening advances Registration Pending -> HR Verification -> KYC Pending (cannot jump to Approved)
    await loginAs('pw.hr@emulator.test');
    const hrQueue = await httpsCallable(functions, 'getHrCandidateQueue')({});
    expect(hrQueue.data.candidates).toHaveLength(1);
    expect(JSON.stringify(hrQueue.data)).not.toContain('accountNumber');

    await httpsCallable(functions, 'saveHrCandidateReview')({
      candidateUid: candUid,
      screeningNotes: 'Phone verification completed; smartphone ready.',
      contactVerified: true,
      nextLifecycleState: 'HR Verification',
    });
    await httpsCallable(functions, 'saveHrCandidateReview')({
      candidateUid: candUid,
      screeningNotes: 'All initial screening criteria satisfied; moving to KYC.',
      contactVerified: true,
      nextLifecycleState: 'KYC Pending',
    });

    // Advance candidate to Approved -> Training Active via Admin + set KYC/Bank flags for downstream tests
    await patchDocAsOwner('candidates', candUid, {
      lifecycleState: { stringValue: 'Approved' },
      kycStatus: { stringValue: 'APPROVED' },
      bankStatus: { stringValue: 'VERIFIED' },
    });

    // Admin creates 7-day 50h–80h Training Program & Project with rate snapshot
    await loginAs('pw.admin@emulator.test');
    const progRes = await httpsCallable(functions, 'createTrainingProgram')({
      title: 'Household Robotics Capture SOP',
      industry: 'Household Activities',
      description: '7-day structured SOP training with 50h minimum requirement.',
      durationDays: 7,
      minRequiredHours: 50,
      targetHours: 80,
      passingScore: 80,
      materials: [{ title: 'Privacy Hygiene & Camera Setup', durationMinutes: 120 }],
    });

    const enrollRes = await httpsCallable(functions, 'enrollCandidateTraining')({
      candidateUid: candUid,
      programId: progRes.data.programId,
      startDate: '2026-12-01',
      endDate: '2026-12-10',
    });

    // Cannot approve training before meeting 50h minimum
    await expect(
      httpsCallable(functions, 'reviewCandidateTraining')({
        enrollmentId: enrollRes.data.enrollmentId,
        action: 'APPROVE',
        remarks: 'Premature approval attempt.',
        assessmentScore: 90,
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Log 50h across 5 days -> approve cleanly
    for (let d = 1; d <= 5; d += 1) {
      await httpsCallable(functions, 'logTrainingAttendance')({
        enrollmentId: enrollRes.data.enrollmentId,
        attendanceDate: `2026-12-0${d}`,
        attendanceStatus: 'PRESENT',
        hoursCompleted: 10,
      });
    }
    const revTrn = await httpsCallable(functions, 'reviewCandidateTraining')({
      enrollmentId: enrollRes.data.enrollmentId,
      action: 'APPROVE',
      remarks: 'Completed 50 hours and scored 92% on SOP evaluation.',
      assessmentScore: 92,
    });
    expect(revTrn.data.newStatus).toBe('APPROVED');

    // Create Project assigned to corp1Uid & vendor1Uid + assign candidate
    const projRes = await httpsCallable(functions, 'createOrUpdateProject')({
      title: 'Home Kitchen Dexterity v2',
      industry: 'Household Activities',
      description: 'Structured daily kitchen manipulation sequences for robotics.',
      requirements: 'Approved KYC, Agreement, and 50h SOP training.',
      instructions: 'Record hands-only tasks with clear lighting and zero PII.',
      workMode: 'Remote / Home',
      location: 'Pan-India',
      requiredWorkers: 30,
      startDate: '2026-12-10',
      hourlyRateInr: 150,
      trainingProgramId: progRes.data.programId,
      corporateClientUid: corp1Uid,
      assignedVendorUids: [vendor1Uid],
      status: 'ACTIVE',
    });

    await httpsCallable(functions, 'assignCandidatesToProject')({
      projectId: projRes.data.projectId,
      candidateUids: [candUid],
      vendorUid: vendor1Uid,
      targetHours: 80,
    });

    await patchDocAsOwner('candidates', candUid, {
      lifecycleState: { stringValue: 'Work Active' },
    });

    // Candidate sees own training & assigned project without corporate/vendor internal UIDs
    await loginAs('pw.cand@emulator.test');
    const ctp = await httpsCallable(functions, 'getCandidateTrainingAndProjects')({});
    expect(ctp.data.eligibility.workEligible).toBe(true);
    expect(ctp.data.projects).toHaveLength(1);
    expect(ctp.data.projects[0].corporateClientUid).toBeUndefined();

    // Vendor 1 sees assigned project & non-PII team member; Vendor 2 sees ZERO projects
    await loginAs('pw.vendor1@emulator.test');
    const v1 = await httpsCallable(functions, 'getVendorPortalData')({});
    expect(v1.data.projects).toHaveLength(1);
    expect(v1.data.teamAssignments).toHaveLength(1);
    expect(JSON.stringify(v1.data)).not.toContain('9820112233');

    await loginAs('pw.vendor2@emulator.test');
    const v2 = await httpsCallable(functions, 'getVendorPortalData')({});
    expect(v2.data.projects).toHaveLength(0);

    // Corporate 1 sees own project & can submit brief; Corporate 2 strictly isolated (0 projects)
    await loginAs('pw.corp1@emulator.test');
    const cp1 = await httpsCallable(functions, 'getCorporatePortalData')({});
    expect(cp1.data.projects).toHaveLength(1);
    const brief = await httpsCallable(functions, 'submitCorporateProjectBrief')({
      title: 'Retail Shelf Restock Capture',
      industry: 'Retail & Commerce',
      description: 'Store aisle replenishment video sequences across 5 cities.',
      requiredWorkers: 25,
    });
    expect(brief.data.ok).toBe(true);

    await loginAs('pw.corp2@emulator.test');
    const cp2 = await httpsCallable(functions, 'getCorporatePortalData')({});
    expect(cp2.data.projects).toHaveLength(0);
    await expect(
      httpsCallable(functions, 'getCorporatePortalData')({ corporateUid: corp1Uid })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });
  }, 60000);

  it('2. enforces integer-paise Wallet credits, ₹500 min withdrawal, atomic hold/refund/settlement, Governance distinction, and Support/Notifications', async () => {
    // Seed a positive period reconciliation record and credit wallet atomically
    await patchDocAsOwner('period_reconciliations', 'rec_e2e_01', {
      candidateUid: { stringValue: candUid },
      candidateId: { stringValue: 'FZ-CAN-000001' },
      sourceCompany: { stringValue: 'KVR' },
      reportingPeriodStart: { stringValue: '2026-12-01' },
      reportingPeriodEnd: { stringValue: '2026-12-07' },
      finalApprovedEarnings: { doubleValue: 3000 },
      dailyPaymentsMade: { doubleValue: 1000 },
      additionalPayable: { doubleValue: 2000 },
    });

    await loginAs('pw.admin@emulator.test');
    const creditRes = await httpsCallable(functions, 'creditWalletFromReconciliation')({
      reconciliationId: 'rec_e2e_01',
      companyReceivableAmountInr: 4200,
    });
    expect(creditRes.data.creditedPaise).toBe(200000); // ₹2000 exact integer paise

    // Idempotent replay does not double-credit
    const replayCredit = await httpsCallable(functions, 'creditWalletFromReconciliation')({
      reconciliationId: 'rec_e2e_01',
    });
    expect(replayCredit.data.idempotentReplay).toBe(true);

    // Candidate below ₹500 rejected; valid ₹600 held atomically; duplicate concurrent withdrawal blocked
    await loginAs('pw.cand@emulator.test');
    await expect(
      httpsCallable(functions, 'requestCandidateWithdrawal')({
        amountInr: 450,
        idempotencyKey: 'wd_low_001',
      })
    ).rejects.toMatchObject({ code: 'functions/invalid-argument' });

    const wd1 = await httpsCallable(functions, 'requestCandidateWithdrawal')({
      amountInr: 600,
      idempotencyKey: 'wd_valid_001',
    });
    expect(wd1.data.availableBalancePaise).toBe(140000);
    expect(wd1.data.onHoldBalancePaise).toBe(60000);

    // Duplicate concurrent withdrawal blocked
    await expect(
      httpsCallable(functions, 'requestCandidateWithdrawal')({
        amountInr: 500,
        idempotencyKey: 'wd_dup_002',
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // HR denied withdrawal approval
    await loginAs('pw.hr@emulator.test');
    await expect(
      httpsCallable(functions, 'reviewCandidateWithdrawal')({
        withdrawalId: wd1.data.withdrawalId,
        nextStatus: 'APPROVED',
        reason: 'Unauthorized HR approval attempt.',
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // Admin rejects wd1 -> atomic refund back to ₹2000 available
    await loginAs('pw.admin@emulator.test');
    const rej = await httpsCallable(functions, 'reviewCandidateWithdrawal')({
      withdrawalId: wd1.data.withdrawalId,
      nextStatus: 'REJECTED',
      reason: 'Bank maintenance window; please resubmit.',
    });
    expect(rej.data.availableBalancePaise).toBe(200000);
    expect(rej.data.onHoldBalancePaise).toBe(0);

    // Candidate resubmits ₹500 -> Admin approves & records Paid ledger reference
    await loginAs('pw.cand@emulator.test');
    const wd2 = await httpsCallable(functions, 'requestCandidateWithdrawal')({
      amountInr: 500,
      idempotencyKey: 'wd_valid_002',
    });

    await loginAs('pw.admin@emulator.test');
    await httpsCallable(functions, 'reviewCandidateWithdrawal')({
      withdrawalId: wd2.data.withdrawalId,
      nextStatus: 'APPROVED',
      reason: 'Verified balance and bank compliance.',
    });
    const paid = await httpsCallable(functions, 'reviewCandidateWithdrawal')({
      withdrawalId: wd2.data.withdrawalId,
      nextStatus: 'PAID',
      reason: 'Recorded manual NEFT settlement reference.',
      paymentReference: 'NEFT-EMU-20261211',
    });
    expect(paid.data.availableBalancePaise).toBe(150000);
    expect(paid.data.onHoldBalancePaise).toBe(0);
    expect(paid.data.paidAmountPaise).toBe(150000); // ₹1000 daily + ₹500 withdrawal

    // Admin vs Super Admin governance distinction
    const adminGov = await httpsCallable(functions, 'getGovernanceDashboardData')({});
    expect(adminGov.data.canViewAuditLogs).toBe(false);
    expect(adminGov.data.auditLogs).toHaveLength(0);
    await expect(
      httpsCallable(functions, 'updateSystemConfig')({
        configId: 'platform_policy',
        reason: 'Admin should be blocked.',
        settings: { minWithdrawalInr: 500 },
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    await loginAs('pw.super@emulator.test');
    const superGov = await httpsCallable(functions, 'getGovernanceDashboardData')({});
    expect(superGov.data.canViewAuditLogs).toBe(true);
    expect(superGov.data.auditLogs.length).toBeGreaterThan(0);
    const cfgRes = await httpsCallable(functions, 'updateSystemConfig')({
      configId: 'platform_policy',
      reason: 'Super Admin sets standard withdrawal minimum.',
      settings: { minWithdrawalInr: 500, defaultTrainingDays: 7 },
    });
    expect(cfgRes.data.ok).toBe(true);

    // Notifications & Support Tickets lifecycle
    await loginAs('pw.cand@emulator.test');
    const notifs = await httpsCallable(functions, 'getUserNotifications')({});
    expect(notifs.data.notifications.length).toBeGreaterThan(0);
    await httpsCallable(functions, 'markNotificationsRead')({});

    const tkt = await httpsCallable(functions, 'createSupportTicket')({
      category: 'Recording App',
      priority: 'HIGH',
      subject: 'Need help pairing Capture App',
      description: 'My Samsung Galaxy S24 asks for a fresh pairing token after update.',
    });
    expect(tkt.data.status).toBe('OPEN');

    await loginAs('pw.hr@emulator.test');
    const updTkt = await httpsCallable(functions, 'replyOrUpdateSupportTicket')({
      ticketId: tkt.data.ticketId,
      status: 'RESOLVED',
      message: 'Verified device pairing readiness and closed ticket.',
    });
    expect(updTkt.data.status).toBe('RESOLVED');
  }, 60000);
});
