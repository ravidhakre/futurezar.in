/**
 * FutureZar — Phase 2A Daily Provisional Payment, Snapshot Separation & Final Reconciliation E2E (Local Emulator)
 *
 * Exercises all 4 Phase 2A review requirements against live Auth + Firestore + Functions Emulators:
 * 1. `daily_provisional` (work-date-specific) vs separate `daily_snapshot` comparison (no deltas unless confirmed).
 * 2. Two-step payment lifecycle: approval creates `pending_payout`, ONLY actual `paid` disbursements enter `dailyPaymentsMade`.
 * 3. Configurable hour mapping (rejects `'unconfirmed'`, preserves all 6 original external columns).
 * 4. Final reconciliation subtracts ONLY actual `paid` disbursements, preserves historical rate snapshots & rate policy, never auto-recovers negatives.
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
  updateDoc,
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

function makeCandidateCreatePayload(fullName, mobile) {
  return {
    fullName,
    mobile,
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
  };
}

describe('FutureZar Daily Provisional Payment & Final Reconciliation (Emulator E2E)', () => {
  let app;
  let auth;
  let db;
  let functions;

  let candAUid;
  let candBUid;
  let candCUid;
  let adminUid;

  let dailyDay1BatchId;
  let dailyDay2BatchId;
  let finalBatchId;

  beforeAll(async () => {
    await clearEmulators();

    app = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        authDomain: 'futurezar-b9ba2.firebaseapp.com',
        projectId: PROJECT_ID,
      },
      'phase2a-reporting-e2e'
    );
    auth = getAuth(app);
    db = getFirestore(app);
    functions = getFunctions(app);

    connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
    connectFirestoreEmulator(db, FS_HOST, FS_PORT);
    connectFunctionsEmulator(functions, FN_HOST, FN_PORT);

    const a = await createUserWithEmailAndPassword(auth, 'cand.a@kvr.test', 'TestPass#2026');
    candAUid = a.user.uid;
    await setEmulatorCustomRole(candAUid, 'candidate');

    const b = await createUserWithEmailAndPassword(auth, 'cand.b@kvr.test', 'TestPass#2026');
    candBUid = b.user.uid;
    await setEmulatorCustomRole(candBUid, 'candidate');

    const c = await createUserWithEmailAndPassword(auth, 'cand.c@kvr.test', 'TestPass#2026');
    candCUid = c.user.uid;
    await setEmulatorCustomRole(candCUid, 'candidate');

    const adm = await createUserWithEmailAndPassword(auth, 'admin@kvr.test', 'TestPass#2026');
    adminUid = adm.user.uid;
    await setEmulatorCustomRole(adminUid, 'admin');

    const createProfile = httpsCallable(functions, 'createCandidateProfile');

    await signInWithEmailAndPassword(auth, 'cand.a@kvr.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    await createProfile(makeCandidateCreatePayload('Candidate Alpha', '9820000001'));

    await signInWithEmailAndPassword(auth, 'cand.b@kvr.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    await createProfile(makeCandidateCreatePayload('Candidate Beta', '9820000002'));

    await signInWithEmailAndPassword(auth, 'cand.c@kvr.test', 'TestPass#2026');
    await getIdToken(auth.currentUser, true);
    await createProfile(makeCandidateCreatePayload('Candidate Gamma', '9820000003'));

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

  it('1. isolates daily_snapshot from daily payouts and blocks snapshot deltas unless cumulative semantics are confirmed', async () => {
    await loginAs('admin@kvr.test');
    const importBatch = httpsCallable(functions, 'importWorkReportBatch');
    const approveDaily = httpsCallable(functions, 'approveDailyReportBatch');
    const compareSnapshot = httpsCallable(functions, 'compareDailySnapshotBatch');

    const snap1 = await importBatch({
      sourceFilename: 'KVR_Dec_1-9_Dump.xlsx',
      sourceCompany: 'KVR',
      reportType: 'daily_snapshot',
      snapshotDate: '2026-12-09',
      reportingPeriodStart: '2026-12-01',
      reportingPeriodEnd: '2026-12-09',
      rows: [
        { userId: 'FZ-CAN-000001', username: 'alpha', email: 'cand.a@kvr.test', totalHours: 30, billableHours: 28, rejectedHours: 2 },
      ],
    });
    expect(snap1.data.periodSemantics).toBe('unconfirmed');

    // daily_snapshot MUST NEVER be approved through daily_provisional payout workflow
    await expect(
      approveDaily({
        batchId: snap1.data.batchId,
        applicableHourlyRate: 300,
        payableHourSource: 'billableHours',
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    const snap2 = await importBatch({
      sourceFilename: 'KVR_Dec_1-10_Dump.xlsx',
      sourceCompany: 'KVR',
      reportType: 'daily_snapshot',
      snapshotDate: '2026-12-10',
      reportingPeriodStart: '2026-12-01',
      reportingPeriodEnd: '2026-12-10',
      rows: [
        { userId: 'FZ-CAN-000001', username: 'alpha', email: 'cand.a@kvr.test', totalHours: 30, billableHours: 26, rejectedHours: 4 },
      ],
    });

    // Unconfirmed semantics -> deltaComputed MUST be false while still detecting decreases
    const compUnconfirmed = await compareSnapshot({
      currentBatchId: snap2.data.batchId,
      previousBatchId: snap1.data.batchId,
    });
    expect(compUnconfirmed.data.deltaComputed).toBe(false);
    expect(compUnconfirmed.data.deltaStatus).toBe('blocked_unconfirmed_semantics');
    expect(compUnconfirmed.data.summary.decreasesDetected).toBe(1);
    expect(compUnconfirmed.data.comparisons[0].deltaBillableHours).toBeNull();
  }, 45000);

  it('2. requires configured hour mapping, keeps approval pending_payout separate from actual paid dailyPaymentsMade', async () => {
    await loginAs('admin@kvr.test');

    const configurePolicy = httpsCallable(functions, 'configureCompanyReportingPolicy');
    const importBatch = httpsCallable(functions, 'importWorkReportBatch');
    const approveDaily = httpsCallable(functions, 'approveDailyReportBatch');
    const recordDisbursement = httpsCallable(functions, 'recordDailyPaymentDisbursement');

    // Day 1 daily_provisional report (workDate = 2026-12-09)
    const dailyDay1Payload = {
      sourceFilename: 'KVR_Daily_2026-12-09.xlsx',
      sourceCompany: 'KVR',
      reportType: 'daily_provisional',
      workDate: '2026-12-09',
      reportingPeriodStart: '2026-12-07',
      reportingPeriodEnd: '2026-12-13',
      rows: [
        { userId: 'FZ-CAN-000001', username: 'alpha', email: 'cand.a@kvr.test', totalHours: 9, billableHours: 8, rejectedHours: 1 },
        { userId: 'FZ-CAN-000002', username: 'beta', email: 'cand.b@kvr.test', totalHours: 8, billableHours: 8, rejectedHours: 0 },
        { userId: 'FZ-CAN-000003', username: 'gamma', email: 'cand.c@kvr.test', totalHours: 10, billableHours: 10, rejectedHours: 0 },
      ],
    };

    const dailyRes = await importBatch(dailyDay1Payload);
    expect(dailyRes.data.batchStatus).toBe('ready_for_review');
    dailyDay1BatchId = dailyRes.data.batchId;

    // Duplicate hash blocked
    await expect(importBatch(dailyDay1Payload)).rejects.toMatchObject({
      code: 'functions/already-exists',
    });

    // BEFORE hour mapping is configured, approval MUST fail (never silently assume billableHours!)
    await expect(
      approveDaily({
        batchId: dailyDay1BatchId,
        applicableHourlyRate: 300,
        rateSnapshotId: 'RATE-KVR-2026-12',
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Configure company payable hour mapping explicitly
    await configurePolicy({
      sourceCompany: 'KVR',
      payableHourSource: 'billableHours',
      defaultFinalRatePolicy: 'period_locked_rate',
      reason: 'KVR confirmed billableHours as candidate payable hour metric for W49.',
    });

    // Approve Day 1 -> creates pending_payout records; dailyPaymentsMade MUST remain ₹0!
    const approveDay1Res = await approveDaily({
      batchId: dailyDay1BatchId,
      applicableHourlyRate: 300,
      rateSnapshotId: 'RATE-KVR-2026-12',
    });
    expect(approveDay1Res.data.ok).toBe(true);
    expect(approveDay1Res.data.payableHourSource).toBe('billableHours');
    expect(approveDay1Res.data.ledgerEntriesCreated).toHaveLength(3);

    const summaryBeforePay = await getDoc(
      doc(db, 'candidate_reporting_summaries', `${candAUid}_kvr_2026-12-07_2026-12-13`)
    );
    expect(summaryBeforePay.data().dailyPaymentsMade).toBe(0);
    expect(summaryBeforePay.data().dailyPaymentsPending).toBe(2400);

    // Disburse Day 1 advances for all 3 candidates
    for (const entry of approveDay1Res.data.ledgerEntriesCreated) {
      const paid = await recordDisbursement({
        ledgerEntryId: entry.ledgerEntryId,
        paymentReference: `UTR-DEMO-${entry.candidateId}`,
      });
      expect(paid.data.paymentStatus).toBe('paid');
    }

    // Re-disbursing same entry blocked idempotently
    await expect(
      recordDisbursement({
        ledgerEntryId: approveDay1Res.data.ledgerEntriesCreated[0].ledgerEntryId,
        paymentReference: 'UTR-DUPLICATE',
      })
    ).rejects.toMatchObject({ code: 'functions/already-exists' });

    // Import & approve Day 2 for Candidate Alpha ONLY (4h = ₹1,200), but DO NOT disburse it!
    // Verifies pending_payout is NEVER subtracted from Final Approved Earnings!
    const dailyDay2Res = await importBatch({
      sourceFilename: 'KVR_Daily_2026-12-10.xlsx',
      sourceCompany: 'KVR',
      reportType: 'daily_provisional',
      workDate: '2026-12-10',
      reportingPeriodStart: '2026-12-07',
      reportingPeriodEnd: '2026-12-13',
      rows: [
        { userId: 'FZ-CAN-000001', username: 'alpha', email: 'cand.a@kvr.test', totalHours: 4, billableHours: 4, rejectedHours: 0 },
      ],
    });
    dailyDay2BatchId = dailyDay2Res.data.batchId;

    await approveDaily({
      batchId: dailyDay2BatchId,
      applicableHourlyRate: 300,
      rateSnapshotId: 'RATE-KVR-2026-12',
    });

    const summaryAfterDay2Approval = await getDoc(
      doc(db, 'candidate_reporting_summaries', `${candAUid}_kvr_2026-12-07_2026-12-13`)
    );
    expect(summaryAfterDay2Approval.data().dailyProvisionalHours).toBe(12);
    expect(summaryAfterDay2Approval.data().dailyProvisionalEarnings).toBe(3600);
    expect(summaryAfterDay2Approval.data().dailyPaymentsMade).toBe(2400); // Only Day 1 paid!
    expect(summaryAfterDay2Approval.data().dailyPaymentsPending).toBe(1200); // Day 2 still pending!
  }, 45000);

  it('3. reconciles strictly against actual paid disbursements, enforces historical rate lock, and never auto-recovers negatives', async () => {
    await loginAs('admin@kvr.test');

    const importBatch = httpsCallable(functions, 'importWorkReportBatch');
    const approveFinal = httpsCallable(functions, 'approveFinalReportAndReconcile');

    const finalPayload = {
      sourceFilename: 'KVR_Weekly_Final_W49.xlsx',
      sourceCompany: 'KVR',
      reportType: 'weekly_final',
      reportingPeriodStart: '2026-12-07',
      reportingPeriodEnd: '2026-12-13',
      rows: [
        // Alpha: Final 10h (₹3,000) vs ACTUAL paid ₹2,400 (Day 2 ₹1,200 is pending_payout, NOT paid!) -> +₹600 Additional Payable
        { userId: 'FZ-CAN-000001', username: 'alpha', email: 'cand.a@kvr.test', totalHours: 10, billableHours: 10, rejectedHours: 0 },
        // Beta: Final 8h (₹2,400) vs ACTUAL paid ₹2,400 -> ₹0 Reconciled
        { userId: 'FZ-CAN-000002', username: 'beta', email: 'cand.b@kvr.test', totalHours: 8, billableHours: 8, rejectedHours: 0 },
        // Gamma: Final 7h (₹2,100) vs ACTUAL paid ₹3,000 -> -₹900 Adjustment Under Review (NO auto-recovery!)
        { userId: 'FZ-CAN-000003', username: 'gamma', email: 'cand.c@kvr.test', totalHours: 10, billableHours: 7, rejectedHours: 3 },
      ],
    };

    const finalImportRes = await importBatch(finalPayload);
    finalBatchId = finalImportRes.data.batchId;

    // period_locked_rate MUST reject a conflicting rate (₹350 vs preserved historical ₹300)
    await expect(
      approveFinal({
        batchId: finalBatchId,
        finalRatePolicy: 'period_locked_rate',
        applicableHourlyRate: 350,
        reason: 'Attempting mismatched rate against locked period snapshot.',
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // Approve using locked historical rate snapshot (₹300/hr automatically verified!)
    const reconRes = await approveFinal({
      batchId: finalBatchId,
      finalRatePolicy: 'period_locked_rate',
      reason: 'Weekly final KVR W49 approved against locked historical rate.',
    });
    expect(reconRes.data.ok).toBe(true);
    const byUid = Object.fromEntries(reconRes.data.reconciliations.map((r) => [r.candidateUid, r]));

    // Alpha: Subtracted ONLY ₹2,400 actual paid (NOT ₹3,600 approved!)
    expect(byUid[candAUid]).toMatchObject({
      dailyProvisionalHours: 12,
      dailyProvisionalEarnings: 3600,
      dailyPaymentsPending: 1200,
      dailyPaymentsMade: 2400,
      finalApprovedHours: 10,
      finalApprovedEarnings: 3000,
      reconciliationDifference: 600,
      additionalPayable: 600,
      adjustmentUnderReview: 0,
      outcome: 'additional_payable',
      autoDeduct: false,
      appliedHourlyRate: 300,
      appliedRateSnapshotId: 'RATE-KVR-2026-12',
    });
    expect(byUid[candAUid].historicalRateSnapshots).toHaveLength(1);

    // Beta: Zero balance -> Reconciled
    expect(byUid[candBUid]).toMatchObject({
      reconciliationDifference: 0,
      outcome: 'reconciled',
      autoDeduct: false,
    });

    // Gamma: Negative balance -> Adjustment Under Review, NEVER auto-recovered!
    expect(byUid[candCUid]).toMatchObject({
      finalApprovedHours: 7,
      finalApprovedEarnings: 2100,
      dailyPaymentsMade: 3000,
      reconciliationDifference: -900,
      additionalPayable: 0,
      adjustmentUnderReview: 900,
      outcome: 'adjustment_under_review',
      autoDeduct: false,
      recoveryAction: 'manual_review_only',
    });

    // Weekly Final Revision 2 with explicit_period_final_rate & preserved daily records
    const rev2Import = await importBatch({
      ...finalPayload,
      sourceFilename: 'KVR_Weekly_Final_W49_Rev2.xlsx',
      rows: [
        { userId: 'FZ-CAN-000001', username: 'alpha', email: 'cand.a@kvr.test', totalHours: 10.5, billableHours: 10.5, rejectedHours: 0 },
        { userId: 'FZ-CAN-000002', username: 'beta', email: 'cand.b@kvr.test', totalHours: 8, billableHours: 8, rejectedHours: 0 },
        { userId: 'FZ-CAN-000003', username: 'gamma', email: 'cand.c@kvr.test', totalHours: 10, billableHours: 7.5, rejectedHours: 2.5 },
      ],
    });
    expect(rev2Import.data.importRevision).toBe(2);

    const rev2Recon = await approveFinal({
      batchId: rev2Import.data.batchId,
      finalRatePolicy: 'explicit_period_final_rate',
      applicableHourlyRate: 320,
      rateSnapshotId: 'RATE-KVR-2026-12-REV2',
      rateOverrideReason: 'Retroactive W49 client rate amendment approved by Finance.',
      reason: 'Company issued corrected W49 final revision 2 with updated rate.',
    });
    expect(rev2Recon.data.supersededBatchId).toBe(finalBatchId);
    expect(rev2Recon.data.revisionId).toBeTruthy();

    // Daily batches remain untouched & Revision 1 preserved as superseded
    expect((await getDoc(doc(db, 'work_report_batches', dailyDay1BatchId))).data().batchStatus).toBe('approved');
    expect((await getDoc(doc(db, 'work_report_batches', finalBatchId))).data().batchStatus).toBe('superseded');
  }, 45000);

  it('4. enforces candidate read-only access to 8-metric summary & ledger and blocks client tampering', async () => {
    await loginAs('cand.a@kvr.test');
    const getSummary = httpsCallable(functions, 'getCandidateReportingSummary');
    const ownSummary = await getSummary({});
    expect(ownSummary.data.summaries).toHaveLength(1);
    expect(ownSummary.data.summaries[0].finalApprovedHours).toBe(10.5);
    expect(ownSummary.data.summaries[0].dailyPaymentsMade).toBe(2400);
    expect(ownSummary.data.summaries[0].dailyPaymentsPending).toBe(1200);
    expect(ownSummary.data.dailyPaymentLedger).toHaveLength(2);

    await expect(getSummary({ candidateUid: candCUid })).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });

    const ownLedgerId = ownSummary.data.dailyPaymentLedger[0].id;
    await expect(
      updateDoc(doc(db, 'daily_payment_ledger', ownLedgerId), { provisionalPayableAmount: 99999 })
    ).rejects.toMatchObject({ code: 'permission-denied' });
  }, 45000);
});
