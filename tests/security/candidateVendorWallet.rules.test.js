import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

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

    // Active Finance Executive & HR Executive staff profiles
    await setDoc(doc(db, 'staff_profiles', 'fin-exec-1'), {
      uid: 'fin-exec-1',
      staffRole: 'finance_executive',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'staff_profiles', 'hr-exec-1'), {
      uid: 'hr-exec-1',
      staffRole: 'hr_executive',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'staff_profiles', 'emp-1'), {
      uid: 'emp-1',
      staffRole: 'employee',
      status: 'ACTIVE',
    });

    // Candidate 1 payout profile (bank ready) & wallet with ₹2,500 available
    await setDoc(doc(db, 'candidate_payout_profiles', 'cand-1'), {
      candidateUid: 'cand-1',
      panNumber: 'ABCDE1234F',
      panMasked: 'ABXXXXXX4F',
      panConsentAccepted: true,
      accountHolderName: 'Aarav Kulkarni',
      bankName: 'State Bank of India',
      accountNumber: '123456789012',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
      accountType: 'Savings',
      bankConsentAccepted: true,
      bankReady: true,
    });
    await setDoc(doc(db, 'wallet_accounts', 'cand-1'), {
      candidateUid: 'cand-1',
      availableBalancePaise: 250000,
      availableBalanceInr: 2500,
      onHoldBalancePaise: 0,
      paidAmountPaise: 0,
    });

    // Candidate 2 has wallet balance but NO bank details saved
    await setDoc(doc(db, 'wallet_accounts', 'cand-2'), {
      candidateUid: 'cand-2',
      availableBalancePaise: 300000,
      availableBalanceInr: 3000,
      onHoldBalancePaise: 0,
    });

    // Vendor A & Vendor B team members
    await setDoc(doc(db, 'vendor_team_members', 'vtm-active-unverified'), {
      vendorUid: 'vendor-a',
      fullName: 'Unverified Worker',
      email: 'unverified@futurezar.test',
      mobile: '9876543210',
      designation: 'Field Data Contributor',
      status: 'ACTIVE',
      inviteStatus: 'INVITED',
      inviteCode: 'FZ-VTM-AAA111',
      linkedUid: null,
      emailVerified: false,
      phoneVerified: false,
    });

    await setDoc(doc(db, 'vendor_team_members', 'vtm-verified-active'), {
      vendorUid: 'vendor-a',
      fullName: 'Verified Active Worker',
      email: 'worker-verified@futurezar.test',
      mobile: '9820011223',
      designation: 'Retail & Warehouse Associate',
      status: 'ACTIVE',
      inviteStatus: 'LINKED',
      inviteCode: 'FZ-VTM-BBB222',
      linkedUid: 'worker-verified',
      emailVerified: true,
      phoneVerified: true,
    });

    await setDoc(doc(db, 'vendor_team_members', 'vtm-disabled'), {
      vendorUid: 'vendor-a',
      fullName: 'Disabled Worker',
      email: 'worker-disabled@futurezar.test',
      mobile: '9820099887',
      designation: 'Field Data Contributor',
      status: 'DISABLED',
      inviteStatus: 'LINKED',
      inviteCode: 'FZ-VTM-CCC333',
      linkedUid: 'worker-disabled',
      emailVerified: true,
      phoneVerified: true,
    });

    await setDoc(doc(db, 'vendor_tasks', 'vt-active-1'), {
      vendorUid: 'vendor-a',
      memberId: 'vtm-verified-active',
      assigneeUid: 'worker-verified',
      title: 'Shelf Audit Batch 1',
      status: 'Assigned',
    });

    await setDoc(doc(db, 'vendor_tasks', 'vt-disabled-1'), {
      vendorUid: 'vendor-a',
      memberId: 'vtm-disabled',
      assigneeUid: 'worker-disabled',
      title: 'Old Historical Task',
      status: 'Assigned',
    });

    await setDoc(doc(db, 'vendor_work_reports', 'vwr-1'), {
      vendorUid: 'vendor-a',
      memberId: 'vtm-verified-active',
      memberUid: 'worker-verified',
      workHours: 5,
      approvedHours: 5,
      earningAmount: 1500,
      approvalStatus: 'Approved',
    });
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

describe('FutureZar Candidate PAN/Bank, ₹1,000 Wallet Withdrawals & Vendor Team Security Rules', () => {
  it('restricts full PAN and Bank details strictly to owner, active Finance Executive, and Super Admin', async () => {
    // Owner, Finance Executive, Super Admin CAN read
    await assertSucceeds(getDoc(doc(authedDb('cand-1', 'candidate'), 'candidate_payout_profiles', 'cand-1')));
    await assertSucceeds(getDoc(doc(authedDb('fin-exec-1'), 'candidate_payout_profiles', 'cand-1')));
    await assertSucceeds(getDoc(doc(authedDb('super-1', 'super_admin'), 'candidate_payout_profiles', 'cand-1')));

    // Other candidate, HR, HR Executive, Employee, Management, Vendor, Corporate ALL DENIED
    await assertFails(getDoc(doc(authedDb('cand-2', 'candidate'), 'candidate_payout_profiles', 'cand-1')));
    await assertFails(getDoc(doc(authedDb('hr-1', 'hr'), 'candidate_payout_profiles', 'cand-1')));
    await assertFails(getDoc(doc(authedDb('hr-exec-1'), 'candidate_payout_profiles', 'cand-1')));
    await assertFails(getDoc(doc(authedDb('emp-1'), 'candidate_payout_profiles', 'cand-1')));
    await assertFails(getDoc(doc(authedDb('mgmt-1', 'management'), 'candidate_payout_profiles', 'cand-1')));
    await assertFails(getDoc(doc(authedDb('vendor-a', 'vendor'), 'candidate_payout_profiles', 'cand-1')));
    await assertFails(getDoc(doc(authedDb('corp-1', 'corporate'), 'candidate_payout_profiles', 'cand-1')));

    // Candidate cannot inject protected keys or delete payout profile
    await assertFails(
      updateDoc(doc(authedDb('cand-1', 'candidate'), 'candidate_payout_profiles', 'cand-1'), {
        kycStatus: 'VERIFIED',
      })
    );
    await assertFails(deleteDoc(doc(authedDb('cand-1', 'candidate'), 'candidate_payout_profiles', 'cand-1')));
  });

  it('enforces ₹1,000 min withdrawal, balance ceiling, bank readiness, duplicate lock, and blocks candidate self-approval', async () => {
    const cand1Db = authedDb('cand-1', 'candidate');
    const cand2Db = authedDb('cand-2', 'candidate');
    const superDb = authedDb('super-1', 'super_admin');

    // Candidate CANNOT mutate own wallet or append wallet_transactions
    await assertFails(
      updateDoc(doc(cand1Db, 'wallet_accounts', 'cand-1'), { availableBalancePaise: 9999999 })
    );
    await assertFails(
      setDoc(doc(cand1Db, 'wallet_transactions', 'tx-fake'), {
        candidateUid: 'cand-1',
        amountInr: 5000,
      })
    );

    // Candidate CANNOT withdraw less than ₹1,000
    const batchTooSmall = writeBatch(cand1Db);
    batchTooSmall.set(doc(cand1Db, 'withdrawal_locks', 'cand-1'), {
      candidateUid: 'cand-1',
      withdrawalId: 'wd-small',
      amountInr: 500,
      createdAt: '2026-12-12',
    });
    batchTooSmall.set(doc(cand1Db, 'withdrawal_requests', 'wd-small'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-1',
      candidateName: 'Aarav',
      amountInr: 500,
      amountPaise: 50000,
      bankName: 'SBI',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
      status: 'Requested',
      remarks: '',
      requestedAt: '2026-12-12',
      createdAt: '2026-12-12',
      updatedAt: '2026-12-12',
    });
    await assertFails(batchTooSmall.commit());

    // Candidate CANNOT withdraw more than available balance (₹2,500)
    const batchOverBalance = writeBatch(cand1Db);
    batchOverBalance.set(doc(cand1Db, 'withdrawal_locks', 'cand-1'), {
      candidateUid: 'cand-1',
      withdrawalId: 'wd-over',
      amountInr: 3000,
      createdAt: '2026-12-12',
    });
    batchOverBalance.set(doc(cand1Db, 'withdrawal_requests', 'wd-over'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-1',
      candidateName: 'Aarav',
      amountInr: 3000,
      amountPaise: 300000,
      bankName: 'SBI',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
      status: 'Requested',
      remarks: '',
      requestedAt: '2026-12-12',
      createdAt: '2026-12-12',
      updatedAt: '2026-12-12',
    });
    await assertFails(batchOverBalance.commit());

    // Candidate 2 without bank details CANNOT submit withdrawal
    const batchNoBank = writeBatch(cand2Db);
    batchNoBank.set(doc(cand2Db, 'withdrawal_locks', 'cand-2'), {
      candidateUid: 'cand-2',
      withdrawalId: 'wd-nobank',
      amountInr: 1000,
      createdAt: '2026-12-12',
    });
    batchNoBank.set(doc(cand2Db, 'withdrawal_requests', 'wd-nobank'), {
      candidateUid: 'cand-2',
      candidateId: 'FZ-2',
      candidateName: 'No Bank',
      amountInr: 1000,
      amountPaise: 100000,
      bankName: '',
      maskedAccountNumber: '',
      ifscCode: '',
      status: 'Requested',
      remarks: '',
      requestedAt: '2026-12-12',
      createdAt: '2026-12-12',
      updatedAt: '2026-12-12',
    });
    await assertFails(batchNoBank.commit());

    // Valid ₹1,500 withdrawal with atomic lock SUCCEEDS
    const validBatch = writeBatch(cand1Db);
    validBatch.set(doc(cand1Db, 'withdrawal_locks', 'cand-1'), {
      candidateUid: 'cand-1',
      withdrawalId: 'wd-ok-1',
      amountInr: 1500,
      createdAt: '2026-12-12',
    });
    validBatch.set(doc(cand1Db, 'withdrawal_requests', 'wd-ok-1'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-1',
      candidateName: 'Aarav',
      amountInr: 1500,
      amountPaise: 150000,
      bankName: 'SBI',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
      status: 'Requested',
      remarks: '',
      requestedAt: '2026-12-12',
      createdAt: '2026-12-12',
      updatedAt: '2026-12-12',
    });
    await assertSucceeds(validBatch.commit());

    // Duplicate second withdrawal while lock exists FAILS
    const dupBatch = writeBatch(cand1Db);
    dupBatch.set(doc(cand1Db, 'withdrawal_locks', 'cand-1'), {
      candidateUid: 'cand-1',
      withdrawalId: 'wd-dup-2',
      amountInr: 1000,
      createdAt: '2026-12-12',
    });
    dupBatch.set(doc(cand1Db, 'withdrawal_requests', 'wd-dup-2'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-1',
      candidateName: 'Aarav',
      amountInr: 1000,
      amountPaise: 100000,
      bankName: 'SBI',
      maskedAccountNumber: 'XXXX XXXX 9012',
      ifscCode: 'SBIN0001234',
      status: 'Requested',
      remarks: '',
      requestedAt: '2026-12-12',
      createdAt: '2026-12-12',
      updatedAt: '2026-12-12',
    });
    await assertFails(dupBatch.commit());

    // Candidate CANNOT self-approve or delete own withdrawal
    await assertFails(updateDoc(doc(cand1Db, 'withdrawal_requests', 'wd-ok-1'), { status: 'Approved' }));
    await assertFails(deleteDoc(doc(cand1Db, 'withdrawal_requests', 'wd-ok-1')));
    await assertFails(deleteDoc(doc(cand1Db, 'withdrawal_locks', 'cand-1')));

    // Super Admin CAN approve, mark Paid, write append-only wallet_transaction, and release lock
    await assertSucceeds(updateDoc(doc(superDb, 'withdrawal_requests', 'wd-ok-1'), { status: 'Approved' }));
    await assertSucceeds(updateDoc(doc(superDb, 'withdrawal_requests', 'wd-ok-1'), { status: 'Paid', paymentReference: 'UTR123456' }));
    await assertSucceeds(deleteDoc(doc(superDb, 'withdrawal_locks', 'cand-1')));
    await assertSucceeds(
      setDoc(doc(superDb, 'wallet_transactions', 'tx-paid-1'), {
        candidateUid: 'cand-1',
        amountInr: -1500,
        status: 'Paid',
      })
    );
    // Wallet transactions remain immutable even to Super Admin
    await assertFails(updateDoc(doc(superDb, 'wallet_transactions', 'tx-paid-1'), { amountInr: 0 }));
    await assertFails(deleteDoc(doc(superDb, 'wallet_transactions', 'tx-paid-1')));
  });

  it('enforces Vendor verified email/mobile immutability, permanent delete block, disabled-member block, and cross-vendor isolation', async () => {
    const vendorA = authedDb('vendor-a', 'vendor');
    const vendorB = authedDb('vendor-b', 'vendor');
    const superDb = authedDb('super-1', 'super_admin');
    const activeWorker = authedDb('worker-verified', 'candidate', { email: 'worker-verified@futurezar.test' });
    const disabledWorker = authedDb('worker-disabled', 'candidate', { email: 'worker-disabled@futurezar.test' });
    const invitedWorker = authedDb('new-worker-uid', 'candidate', {
      email: 'unverified@futurezar.test',
      email_verified: true,
    });

    // Vendor A CAN edit permitted fields & unverified contact details
    await assertSucceeds(
      updateDoc(doc(vendorA, 'vendor_team_members', 'vtm-active-unverified'), {
        designation: 'Quality Reviewer',
        city: 'Pune',
      })
    );

    // Verified email & verified mobile are IMMUTABLE to Vendor A
    await assertFails(
      updateDoc(doc(vendorA, 'vendor_team_members', 'vtm-verified-active'), {
        email: 'hijacked@futurezar.test',
      })
    );
    await assertFails(
      updateDoc(doc(vendorA, 'vendor_team_members', 'vtm-verified-active'), {
        mobile: '9999999999',
      })
    );
    // Vendor A CAN still update permitted designation & enable/disable verified member
    await assertSucceeds(
      updateDoc(doc(vendorA, 'vendor_team_members', 'vtm-verified-active'), {
        designation: 'Team Supervisor',
        status: 'DISABLED',
      })
    );
    await assertSucceeds(
      updateDoc(doc(vendorA, 'vendor_team_members', 'vtm-verified-active'), {
        status: 'ACTIVE',
      })
    );

    // Invited user with verified matching email CAN self-link
    await assertSucceeds(
      updateDoc(doc(invitedWorker, 'vendor_team_members', 'vtm-active-unverified'), {
        linkedUid: 'new-worker-uid',
        emailVerified: true,
        inviteStatus: 'LINKED',
        linkedAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );

    // Permanent deletion strictly BLOCKED for Vendor A AND Super Admin
    await assertFails(deleteDoc(doc(vendorA, 'vendor_team_members', 'vtm-verified-active')));
    await assertFails(deleteDoc(doc(superDb, 'vendor_team_members', 'vtm-verified-active')));

    // Vendor A CAN assign work to ACTIVE member, CANNOT assign work to DISABLED member
    await assertSucceeds(
      setDoc(doc(vendorA, 'vendor_tasks', 'vt-new-ok'), {
        vendorUid: 'vendor-a',
        memberId: 'vtm-verified-active',
        assigneeUid: 'worker-verified',
        title: 'Active Task',
        status: 'Assigned',
      })
    );
    await assertFails(
      setDoc(doc(vendorA, 'vendor_tasks', 'vt-new-blocked'), {
        vendorUid: 'vendor-a',
        memberId: 'vtm-disabled',
        assigneeUid: 'worker-disabled',
        title: 'Blocked Disabled Task',
        status: 'Assigned',
      })
    );

    // Active worker CAN submit own task; DISABLED worker CANNOT submit work
    await assertSucceeds(
      updateDoc(doc(activeWorker, 'vendor_tasks', 'vt-active-1'), {
        status: 'Submitted',
        submissionNotes: 'Completed',
      })
    );
    await assertFails(
      updateDoc(doc(disabledWorker, 'vendor_tasks', 'vt-disabled-1'), {
        status: 'Submitted',
        submissionNotes: 'Should fail',
      })
    );

    // Vendor A CANNOT approve/write financial earnings in vendor_work_reports
    await assertSucceeds(getDoc(doc(vendorA, 'vendor_work_reports', 'vwr-1')));
    await assertFails(
      updateDoc(doc(vendorA, 'vendor_work_reports', 'vwr-1'), { earningAmount: 999999 })
    );

    // Strict Cross-Vendor Isolation: Vendor B DENIED everything belonging to Vendor A
    await assertFails(getDoc(doc(vendorB, 'vendor_team_members', 'vtm-verified-active')));
    await assertFails(updateDoc(doc(vendorB, 'vendor_team_members', 'vtm-verified-active'), { status: 'DISABLED' }));
    await assertFails(getDoc(doc(vendorB, 'vendor_tasks', 'vt-active-1')));
    await assertFails(getDoc(doc(vendorB, 'vendor_work_reports', 'vwr-1')));
  });
});
