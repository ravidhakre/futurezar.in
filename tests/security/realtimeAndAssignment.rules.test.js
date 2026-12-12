import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  getActiveListenerCount,
  subscribeRealtimeBundle,
} from '../../src/lib/realtimeFirestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, role = undefined, extraClaims = {}) {
  const claims = {
    email: `${uid}@futurezar.test`,
    email_verified: true,
    ...extraClaims,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
}

function waitForCondition(predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (predicate()) return resolve(true);
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Timed out waiting for live Firestore snapshot update.'));
      }
      setTimeout(tick, 30);
    };
    tick();
  });
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, 'utf8'),
      host: process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] || '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || 8080),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'staff_profiles', 'emp-1'), {
      uid: 'emp-1',
      fullName: 'Employee One',
      staffRole: 'employee',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'staff_profiles', 'emp-2'), {
      uid: 'emp-2',
      fullName: 'Employee Two',
      staffRole: 'employee',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'candidates', 'cand-live-1'), {
      uid: 'cand-live-1',
      fullName: 'Aarav Live',
      email: 'cand-live-1@futurezar.test',
      mobile: '9820012345',
      city: 'Pune',
      state: 'Maharashtra',
      assignedStaffUid: null,
      assignedStaffName: null,
      workStatus: 'Pending',
    });
    await setDoc(doc(db, 'candidate_payout_profiles', 'cand-live-1'), {
      candidateUid: 'cand-live-1',
      bankReady: true,
      bankName: 'SBI',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
    });
    await setDoc(doc(db, 'wallet_accounts', 'cand-live-1'), {
      candidateUid: 'cand-live-1',
      availableBalancePaise: 250000,
      availableBalanceInr: 2500,
    });
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

describe('FutureZar Real-Time onSnapshot() & Simplified Candidate Assignment — Multi-Session Emulator Tests', () => {
  it('propagates Candidate Assignment, Employee Status Update, Reassignment & Access Revocation live without refresh + cleans up all listeners', async () => {
    const superDb = authedDb('super-1', 'super_admin');
    const emp1Db = authedDb('emp-1');
    const emp2Db = authedDb('emp-2');

    let superState = { candidates: [] };
    let emp1State = { candidates: [] };
    let emp2State = { candidates: [] };

    const unsubSuper = subscribeRealtimeBundle(
      { candidates: { type: 'collection', query: query(collection(superDb, 'candidates')) } },
      (s) => { superState = s.data; }
    );
    const unsubEmp1 = subscribeRealtimeBundle(
      { candidates: { type: 'collection', query: query(collection(emp1Db, 'candidates'), where('assignedStaffUid', '==', 'emp-1')) } },
      (s) => { emp1State = s.data; }
    );
    const unsubEmp2 = subscribeRealtimeBundle(
      { candidates: { type: 'collection', query: query(collection(emp2Db, 'candidates'), where('assignedStaffUid', '==', 'emp-2')) } },
      (s) => { emp2State = s.data; }
    );

    expect(getActiveListenerCount()).toBe(3);

    // 1. Before assignment: neither employee can read the unassigned candidate
    await assertFails(getDoc(doc(emp1Db, 'candidates', 'cand-live-1')));
    await assertFails(getDoc(doc(emp2Db, 'candidates', 'cand-live-1')));

    // 2. Super Admin assigns candidate -> Employee 1 receives it LIVE without refresh
    await assertSucceeds(
      updateDoc(doc(superDb, 'candidates', 'cand-live-1'), {
        assignedStaffUid: 'emp-1',
        assignedStaffName: 'Employee One',
        workStatus: 'Pending',
      })
    );
    await waitForCondition(() => emp1State.candidates.some((c) => c.id === 'cand-live-1'));
    expect(emp2State.candidates).toHaveLength(0);

    // 3. Unauthorized Employee 2 CANNOT read or modify Employee 1's assigned candidate
    await assertFails(getDoc(doc(emp2Db, 'candidates', 'cand-live-1')));
    await assertFails(updateDoc(doc(emp2Db, 'candidates', 'cand-live-1'), { workStatus: 'Completed' }));

    // 4. Employee 1 updates permitted workStatus -> Super Admin sees it LIVE; Employee 1 CANNOT self-reassign
    await assertFails(updateDoc(doc(emp1Db, 'candidates', 'cand-live-1'), { assignedStaffUid: 'emp-2' }));
    await assertSucceeds(
      updateDoc(doc(emp1Db, 'candidates', 'cand-live-1'), {
        workStatus: 'In Progress',
        screeningNotes: 'Intro call completed',
      })
    );
    await waitForCondition(
      () => superState.candidates.find((c) => c.id === 'cand-live-1')?.workStatus === 'In Progress'
    );

    // 5. Super Admin reassigns candidate from emp-1 -> emp-2:
    //    Old employee loses live visibility & read access; New employee receives it immediately!
    await assertSucceeds(
      updateDoc(doc(superDb, 'candidates', 'cand-live-1'), {
        assignedStaffUid: 'emp-2',
        assignedStaffName: 'Employee Two',
      })
    );
    await waitForCondition(() => emp2State.candidates.some((c) => c.id === 'cand-live-1'));
    await waitForCondition(() => emp1State.candidates.length === 0);
    await assertFails(getDoc(doc(emp1Db, 'candidates', 'cand-live-1')));

    // 6. Listener cleanup (logout / unmount) -> ZERO leaked listeners
    unsubSuper();
    unsubEmp1();
    unsubEmp2();
    expect(getActiveListenerCount()).toBe(0);
  });

  it('streams live Vendor Team, Candidate Withdrawal, and Work Report updates across sessions', async () => {
    const superDb = authedDb('super-1', 'super_admin');
    const candDb = authedDb('cand-live-1', 'candidate');
    const vendorDb = authedDb('vendor-live-1', 'vendor');

    let superWd = [];
    let candWd = [];
    let candReports = [];
    let vendorTeam = [];

    const unsubSuperWd = subscribeRealtimeBundle(
      { wds: { type: 'collection', query: query(collection(superDb, 'withdrawal_requests')) } },
      (s) => { superWd = s.data.wds; }
    );
    const unsubCand = subscribeRealtimeBundle(
      {
        wds: { type: 'collection', query: query(collection(candDb, 'withdrawal_requests'), where('candidateUid', '==', 'cand-live-1')) },
        reports: { type: 'collection', query: query(collection(candDb, 'work_reports'), where('candidateUid', '==', 'cand-live-1')) },
      },
      (s) => {
        candWd = s.data.wds;
        candReports = s.data.reports;
      }
    );
    const unsubVendor = subscribeRealtimeBundle(
      { team: { type: 'collection', query: query(collection(vendorDb, 'vendor_team_members'), where('vendorUid', '==', 'vendor-live-1')) } },
      (s) => { vendorTeam = s.data.team; }
    );

    expect(getActiveListenerCount()).toBe(4);

    // 1. Candidate submits ₹1,200 withdrawal -> Super Admin receives it LIVE
    const b = writeBatch(candDb);
    b.set(doc(candDb, 'withdrawal_locks', 'cand-live-1'), {
      candidateUid: 'cand-live-1',
      withdrawalId: 'wd-rt-1',
      amountInr: 1200,
      createdAt: '2026-12-12',
    });
    b.set(doc(candDb, 'withdrawal_requests', 'wd-rt-1'), {
      candidateUid: 'cand-live-1',
      candidateId: 'FZ-1',
      candidateName: 'Aarav Live',
      amountInr: 1200,
      amountPaise: 120000,
      bankName: 'SBI',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
      status: 'Requested',
      remarks: '',
      requestedAt: '2026-12-12',
      createdAt: '2026-12-12',
      updatedAt: '2026-12-12',
    });
    await assertSucceeds(b.commit());
    await waitForCondition(() => superWd.some((w) => w.id === 'wd-rt-1' && w.status === 'Requested'));

    // 2. Super Admin approves withdrawal -> Candidate wallet listener reflects Approved LIVE
    await assertSucceeds(updateDoc(doc(superDb, 'withdrawal_requests', 'wd-rt-1'), { status: 'Approved' }));
    await waitForCondition(() => candWd.some((w) => w.id === 'wd-rt-1' && w.status === 'Approved'));

    // 3. Work report inserted -> Candidate reports listener updates LIVE
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'work_reports', 'wr-live-1'), {
        candidateUid: 'cand-live-1',
        workDate: '2026-12-12',
        projectName: 'Live POV Batch',
        workingHours: 4,
        approvedHours: 4,
        ratePerHour: 300,
        calculatedAmount: 1200,
        approvalStatus: 'Approved',
      });
    });
    await waitForCondition(() => candReports.some((r) => r.id === 'wr-live-1'));

    // 4. Vendor adds a team member -> Vendor dashboard updates LIVE
    await assertSucceeds(
      setDoc(doc(vendorDb, 'vendor_team_members', 'vtm-rt-1'), {
        vendorUid: 'vendor-live-1',
        fullName: 'Live Team Worker',
        email: 'worker@vendor-live.in',
        mobile: '9820012345',
        designation: 'Field Data Contributor',
        city: 'Pune',
        skills: '',
        notes: '',
        status: 'ACTIVE',
        inviteStatus: 'INVITED',
        inviteCode: 'FZ-VTM-LIVE01',
        linkedUid: null,
        emailVerified: false,
        phoneVerified: false,
        createdAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );
    await waitForCondition(() => vendorTeam.some((m) => m.id === 'vtm-rt-1'));

    // Cleanup all listeners -> 0 active
    unsubSuperWd();
    unsubCand();
    unsubVendor();
    expect(getActiveListenerCount()).toBe(0);
  });
});
