/**
 * Stage 6 Candidate Finance, PAN/Bank Verification & Payouts — Firestore Security Rules Tests
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, 'utf8'),
    },
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

describe('Stage 6 Candidate Finance, PAN/Bank KYC & Payouts — Firestore Security Rules', () => {
  it('enforces strict KYC/finance isolation, Worker-only writes, active finance staff read scope, and Failed withdrawal status', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'staff_profiles', 'hr-1'), {
        uid: 'hr-1',
        staffRole: 'hr_executive',
        status: 'ACTIVE',
      });
      await setDoc(doc(db, 'staff_profiles', 'fin-1'), {
        uid: 'fin-1',
        staffRole: 'finance_executive',
        status: 'ACTIVE',
      });
      await setDoc(doc(db, 'wallet_accounts', 'cand-a'), {
        candidateUid: 'cand-a',
        availableBalancePaise: 200000,
        availableBalanceInr: 2000,
      });
      await setDoc(doc(db, 'candidate_pan_verifications', 'cand-a'), {
        candidateUid: 'cand-a',
        panMasked: 'ABXXXXXX4F',
        status: 'UnderReview',
      });
      await setDoc(doc(db, 'candidate_bank_verifications', 'cand-a'), {
        candidateUid: 'cand-a',
        maskedAccountNumber: 'XXXX XXXX 9012',
        status: 'UnderReview',
      });
      await setDoc(doc(db, 'kyc_uniqueness_locks', 'pan_hash_1'), {
        candidateUid: 'cand-a',
        kind: 'PAN',
      });
      await setDoc(doc(db, 'candidate_payout_webhook_events', 'pwh_1'), {
        provider: 'razorpayx',
        signatureVerified: true,
      });
      await setDoc(doc(db, 'candidate_payout_reconciliations', 'rec-1'), {
        withdrawalId: 'wd-1',
        status: 'Open',
      });
      await setDoc(doc(db, 'candidate_finance_audit_logs', 'log-1'), {
        action: 'CANDIDATE_PAN_SUBMITTED',
        candidateUid: 'cand-a',
      });
      await setDoc(doc(db, 'withdrawal_requests', 'wd-1'), {
        candidateUid: 'cand-a',
        amountInr: 1500,
        amountPaise: 150000,
        status: 'Processing',
      });
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const candADb = testEnv.authenticatedContext('cand-a', { email: 'a@example.com', email_verified: true, role: 'candidate' }).firestore();
    const candBDb = testEnv.authenticatedContext('cand-b', { email: 'b@example.com', email_verified: true, role: 'candidate' }).firestore();
    const hrDb = testEnv.authenticatedContext('hr-1', { email: 'hr@futurezar.ai', email_verified: true, role: 'hr_executive' }).firestore();
    const finDb = testEnv.authenticatedContext('fin-1', { email: 'fin@futurezar.ai', email_verified: true, role: 'employee' }).firestore();
    const saDb = testEnv.authenticatedContext('sa-1', { email: 'sa@futurezar.ai', email_verified: true, role: 'super_admin' }).firestore();

    // 1. Unauthenticated denied everywhere
    await assertFails(getDoc(doc(unauthDb, 'candidate_pan_verifications', 'cand-a')));
    await assertFails(getDoc(doc(unauthDb, 'candidate_bank_verifications', 'cand-a')));
    await assertFails(getDoc(doc(unauthDb, 'wallet_accounts', 'cand-a')));

    // 2. Candidate B cannot read Candidate A's wallet or KYC; Candidate A cannot alter own wallet balance
    await assertFails(getDoc(doc(candBDb, 'wallet_accounts', 'cand-a')));
    await assertFails(updateDoc(doc(candADb, 'wallet_accounts', 'cand-a'), { availableBalancePaise: 9999999 }));
    await assertFails(getDoc(doc(candADb, 'candidate_pan_verifications', 'cand-a')));
    await assertFails(getDoc(doc(candADb, 'candidate_bank_verifications', 'cand-a')));
    await assertFails(setDoc(doc(candADb, 'candidate_pan_verifications', 'cand-a'), { status: 'Verified' }));

    // 3. Ordinary HR staff denied direct reads on PAN, Bank, Reconciliations, and Finance Audit Logs
    await assertFails(getDoc(doc(hrDb, 'candidate_pan_verifications', 'cand-a')));
    await assertFails(getDoc(doc(hrDb, 'candidate_bank_verifications', 'cand-a')));
    await assertFails(getDoc(doc(hrDb, 'candidate_payout_reconciliations', 'rec-1')));
    await assertFails(getDoc(doc(hrDb, 'candidate_finance_audit_logs', 'log-1')));

    // 4. Active Finance Executive & Super Admin CAN read KYC, reconciliations, and audit logs, but CANNOT directly write them
    await assertSucceeds(getDoc(doc(finDb, 'candidate_pan_verifications', 'cand-a')));
    await assertSucceeds(getDoc(doc(finDb, 'candidate_bank_verifications', 'cand-a')));
    await assertSucceeds(getDoc(doc(finDb, 'candidate_payout_reconciliations', 'rec-1')));
    await assertSucceeds(getDoc(doc(finDb, 'candidate_finance_audit_logs', 'log-1')));
    await assertFails(updateDoc(doc(finDb, 'candidate_pan_verifications', 'cand-a'), { status: 'Verified' }));
    await assertFails(updateDoc(doc(saDb, 'candidate_bank_verifications', 'cand-a'), { status: 'Verified' }));
    await assertFails(deleteDoc(doc(saDb, 'candidate_finance_audit_logs', 'log-1')));

    // 5. Uniqueness locks & payout webhook events strictly Worker-only even for Super Admin
    await assertFails(getDoc(doc(saDb, 'kyc_uniqueness_locks', 'pan_hash_1')));
    await assertFails(setDoc(doc(saDb, 'kyc_uniqueness_locks', 'pan_hash_2'), { candidateUid: 'cand-a' }));
    await assertFails(getDoc(doc(saDb, 'candidate_payout_webhook_events', 'pwh_1')));
    await assertFails(setDoc(doc(saDb, 'candidate_payout_webhook_events', 'pwh_2'), { provider: 'razorpayx' }));

    // 6. Super Admin can transition withdrawal_requests to 'Failed' while immutable fields & delete block remain enforced
    await assertSucceeds(updateDoc(doc(saDb, 'withdrawal_requests', 'wd-1'), { status: 'Failed' }));
    await assertFails(updateDoc(doc(saDb, 'withdrawal_requests', 'wd-1'), { amountInr: 99999 }));
    await assertFails(deleteDoc(doc(saDb, 'withdrawal_requests', 'wd-1')));
  });
});
