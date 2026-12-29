import { describe, expect, it } from 'vitest';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  hmacSha256Hex,
  INDIAN_PAYOUT_PROVIDER_EVALUATION,
} from '../../workers/futurezar-api/src/candidatePayoutAdapters.js';
import { renderEmailTemplate } from '../../workers/futurezar-api/src/emailTemplates.js';

function createInMemoryFirestore(seed = {}) {
  const store = new Map();
  let versionCounter = 1;
  for (const [col, docs] of Object.entries(seed)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, {
        ...structuredClone(data),
        id,
        _updateTime: `2026-12-29T00:00:${String(versionCounter++).padStart(2, '0')}Z`,
      });
    }
    store.set(col, colMap);
  }
  const ensureCol = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  return {
    configured: true,
    _store: store,
    async getDoc(col, id) {
      const rec = ensureCol(col).get(id);
      return rec ? structuredClone(rec) : null;
    },
    async setDoc(col, id, data, precondition) {
      const c = ensureCol(col);
      const existing = c.get(id);
      if (precondition?.exists === false && existing) {
        const err = new Error('ALREADY_EXISTS');
        err.status = 409;
        throw err;
      }
      if (precondition?.updateTime && existing && existing._updateTime !== precondition.updateTime) {
        const err = new Error('PRECONDITION_FAILED');
        err.status = 409;
        throw err;
      }
      const next = {
        ...structuredClone(data),
        id,
        _updateTime: `2026-12-29T00:01:${String(versionCounter++).padStart(2, '0')}Z`,
      };
      c.set(id, next);
      return structuredClone(next);
    },
    async patchDoc(col, id, patch, precondition) {
      const c = ensureCol(col);
      const existing = c.get(id) || {};
      if (precondition?.updateTime && existing._updateTime && existing._updateTime !== precondition.updateTime) {
        const err = new Error('PRECONDITION_FAILED');
        err.status = 409;
        throw err;
      }
      const next = {
        ...structuredClone(existing),
        ...structuredClone(patch),
        id,
        _updateTime: `2026-12-29T00:02:${String(versionCounter++).padStart(2, '0')}Z`,
      };
      c.set(id, next);
      return structuredClone(next);
    },
    async deleteDoc(col, id) {
      ensureCol(col).delete(id);
      return true;
    },
    async queryCollection(col, { filters = [], limit = 200 } = {}) {
      const items = Array.from(ensureCol(col).values()).map((x) => structuredClone(x));
      const matched = items.filter((item) =>
        filters.every((f) => {
          if (f.op === 'EQUAL') return item[f.field] === f.value;
          return true;
        })
      );
      return matched.slice(0, limit);
    },
  };
}

function makeDeps(firestore, tokenMap, fetchImpl) {
  return {
    firestore,
    fetchImpl:
      fetchImpl ||
      (async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'mock_email_1' }),
      })),
    verifyToken: async (token) => {
      const user = tokenMap[token];
      if (!user) throw new Error('Invalid token');
      return user;
    },
    now: new Date('2026-12-29T06:00:00Z'),
  };
}

const BASE_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai',
  KYC_HASH_PEPPER: 'test-kyc-pepper-32chars-minimum-length',
};

const TOKENS = {
  candA: { uid: 'cand-a', email: 'canda@example.com', emailVerified: true, role: 'candidate', name: 'Aarav' },
  candB: { uid: 'cand-b', email: 'candb@example.com', emailVerified: true, role: 'candidate', name: 'Meera' },
  corp: { uid: 'corp-1', email: 'buyer@corp.com', emailVerified: true, role: 'corporate', name: 'Buyer' },
  hrStaff: { uid: 'hr-1', email: 'hr@futurezar.ai', emailVerified: true, role: 'hr_executive', name: 'HR Staff' },
  genAdmin: { uid: 'admin-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'admin', name: 'General Admin' },
  finStaff: { uid: 'fin-1', email: 'fin@futurezar.ai', emailVerified: true, role: 'employee', name: 'Finance Exec' },
  superAdmin: { uid: 'sa-1', email: 'sa@futurezar.ai', emailVerified: true, role: 'super_admin', name: 'Root SA' },
};

function makeReq(path, { method = 'GET', token, body, headers = {} } = {}) {
  return new Request(`https://worker.test${path}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}

describe('FutureZar Stage 6 — Candidate Finance, PAN/Bank Verification & Payouts Worker Suite', () => {
  it('enforces unauthenticated rejection, PAN/Bank manual review fallback, duplicate detection, sensitive KYC masking & audit RBAC', async () => {
    const firestore = createInMemoryFirestore({
      candidates: {
        'cand-a': { uid: 'cand-a', fullName: 'Aarav Sharma', email: 'canda@example.com', lifecycleState: 'Active' },
        'cand-b': { uid: 'cand-b', fullName: 'Meera Nair', email: 'candb@example.com', lifecycleState: 'Active' },
      },
      staff_profiles: {
        'hr-1': { uid: 'hr-1', staffRole: 'hr_executive', status: 'ACTIVE', permissions: ['candidates:read'] },
        'fin-1': { uid: 'fin-1', staffRole: 'finance_executive', status: 'ACTIVE', permissions: ['finance:kyc_sensitive_read'] },
      },
      wallet_accounts: {
        'cand-a': { candidateUid: 'cand-a', availableBalancePaise: 250000, availableBalanceInr: 2500, onHoldBalancePaise: 0, paidAmountPaise: 0 },
      },
    });
    const deps = makeDeps(firestore, TOKENS);

    // 1. Unauthenticated blocked
    const unauthRes = await handleWorkerRequest(makeReq('/api/candidate-finance/summary'), BASE_ENV, deps);
    expect(unauthRes.status).toBe(401);

    // 2. Stage 5 isolation: Corporate buyer cannot call candidate finance; candidate cannot call admin payments
    const corpCross = await handleWorkerRequest(makeReq('/api/candidate-finance/summary', { token: 'corp' }), BASE_ENV, deps);
    expect(corpCross.status).toBe(403);
    const candToStage5 = await handleWorkerRequest(makeReq('/api/admin/payments/orders', { token: 'candA' }), BASE_ENV, deps);
    expect(candToStage5.status).toBe(403);

    // 3. PAN format validation NEVER auto-verifies when no external provider is configured -> UnderReview (MANUAL_REVIEW)
    const badPan = await handleWorkerRequest(
      makeReq('/api/candidate-finance/pan', {
        method: 'POST',
        token: 'candA',
        body: { panNumber: 'BADPAN', holderName: 'Aarav Sharma', consentAccepted: true },
      }),
      BASE_ENV,
      deps
    );
    expect(badPan.status).toBe(400);

    const panSubmit = await handleWorkerRequest(
      makeReq('/api/candidate-finance/pan', {
        method: 'POST',
        token: 'candA',
        body: { panNumber: 'ABCDE1234F', holderName: 'Aarav Sharma', consentAccepted: true },
      }),
      BASE_ENV,
      deps
    );
    expect(panSubmit.status).toBe(200);
    const panData = await panSubmit.json();
    expect(panData.status).toBe('UnderReview');
    expect(panData.verificationMode).toBe('MANUAL_REVIEW');
    expect(panData.pan.panMasked).toBe('ABXXXXXX4F');
    expect(JSON.stringify(panData)).not.toContain('ABCDE1234F');

    // 4. Duplicate PAN submitted by Candidate B is rejected
    const dupPan = await handleWorkerRequest(
      makeReq('/api/candidate-finance/pan', {
        method: 'POST',
        token: 'candB',
        body: { panNumber: 'ABCDE1234F', holderName: 'Meera Nair', consentAccepted: true },
      }),
      BASE_ENV,
      deps
    );
    expect(dupPan.status).toBe(409);

    // 5. Bank submission with no provider -> UnderReview (never fake Verified), duplicate bank rejected
    const bankSubmit = await handleWorkerRequest(
      makeReq('/api/candidate-finance/bank', {
        method: 'POST',
        token: 'candA',
        body: {
          accountHolderName: 'Aarav Sharma',
          bankName: 'State Bank of India',
          branchName: 'MG Road',
          accountNumber: '123456789012',
          confirmAccountNumber: '123456789012',
          ifscCode: 'SBIN0001234',
          accountType: 'Savings',
          consentAccepted: true,
        },
      }),
      BASE_ENV,
      deps
    );
    expect(bankSubmit.status).toBe(200);
    const bankData = await bankSubmit.json();
    expect(bankData.status).toBe('UnderReview');
    expect(bankData.bank.maskedAccountNumber).toBe('XXXX XXXX 9012');
    expect(JSON.stringify(bankData)).not.toContain('123456789012');

    const dupBank = await handleWorkerRequest(
      makeReq('/api/candidate-finance/bank', {
        method: 'POST',
        token: 'candB',
        body: {
          accountHolderName: 'Meera Nair',
          bankName: 'State Bank of India',
          accountNumber: '123456789012',
          confirmAccountNumber: '123456789012',
          ifscCode: 'SBIN0001234',
          accountType: 'Savings',
          consentAccepted: true,
        },
      }),
      BASE_ENV,
      deps
    );
    expect(dupBank.status).toBe(409);

    // 6. Ordinary HR staff denied Admin Finance & Sensitive KYC; General Admin sees masked PAN only & is denied full reveal
    const hrBlocked = await handleWorkerRequest(makeReq('/api/admin/candidate-finance/pan', { token: 'hrStaff' }), BASE_ENV, deps);
    expect(hrBlocked.status).toBe(403);

    const adminList = await handleWorkerRequest(makeReq('/api/admin/candidate-finance/pan', { token: 'genAdmin' }), BASE_ENV, deps);
    expect(adminList.status).toBe(200);
    const adminListJson = await adminList.json();
    expect(adminListJson.items[0].panMasked).toBe('ABXXXXXX4F');
    expect(JSON.stringify(adminListJson)).not.toContain('ABCDE1234F');

    const genAdminReveal = await handleWorkerRequest(
      makeReq('/api/admin/candidate-finance/kyc-reveal/cand-a', {
        method: 'POST',
        token: 'genAdmin',
        body: { reason: 'Checking PAN number' },
      }),
      BASE_ENV,
      deps
    );
    expect(genAdminReveal.status).toBe(403);

    // 7. Authorized Finance Executive reveals full KYC with mandatory audit reason, and zero raw PAN/account enters audit logs
    const finReveal = await handleWorkerRequest(
      makeReq('/api/admin/candidate-finance/kyc-reveal/cand-a', {
        method: 'POST',
        token: 'finStaff',
        body: { reason: 'Manual payout bank verification' },
      }),
      BASE_ENV,
      deps
    );
    expect(finReveal.status).toBe(200);
    const finRevealJson = await finReveal.json();
    expect(finRevealJson.data.panNumber).toBe('ABCDE1234F');
    expect(finRevealJson.data.accountNumber).toBe('123456789012');

    // Audit log check: zero sensitive PAN or account number leakage
    const auditLogs = await firestore.queryCollection('candidate_finance_audit_logs', { limit: 100 });
    const serializedAudit = JSON.stringify(auditLogs);
    expect(serializedAudit).toContain('SENSITIVE_KYC_REVEALED');
    expect(serializedAudit).not.toContain('ABCDE1234F');
    expect(serializedAudit).not.toContain('123456789012');
  });

  it('enforces ₹1,000 minimum, verified PAN/Bank eligibility, atomic lock concurrency, payout webhook verification, uncertain-outcome retry guard & safe retry', async () => {
    const firestore = createInMemoryFirestore({
      candidates: {
        'cand-a': { uid: 'cand-a', fullName: 'Aarav Sharma', email: 'canda@example.com', lifecycleState: 'Active' },
      },
      wallet_accounts: {
        'cand-a': {
          candidateUid: 'cand-a',
          availableBalancePaise: 250000,
          availableBalanceInr: 2500,
          onHoldBalancePaise: 0,
          onHoldBalanceInr: 0,
          paidAmountPaise: 0,
          paidAmountInr: 0,
        },
      },
      candidate_pan_verifications: {
        'cand-a': { candidateUid: 'cand-a', panMasked: 'ABXXXXXX4F', status: 'UnderReview' },
      },
      candidate_bank_verifications: {
        'cand-a': {
          candidateUid: 'cand-a',
          bankName: 'SBI',
          maskedAccountNumber: 'XXXX XXXX 9012',
          ifscCode: 'SBIN0001234',
          status: 'UnderReview',
        },
      },
      candidate_payout_profiles: {
        'cand-a': {
          candidateUid: 'cand-a',
          accountHolderName: 'Aarav Sharma',
          bankName: 'SBI',
          accountNumber: '123456789012',
          maskedAccountNumber: 'XXXX XXXX 9012',
          ifscCode: 'SBIN0001234',
        },
      },
    });

    let providerMode = 'processing';
    const mockFetch = async (url, opts) => {
      if (String(url).includes('/v1/payouts') && opts?.method === 'POST') {
        if (providerMode === 'timeout') {
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: providerMode === 'retry2' ? 'pout_retry_2' : 'pout_test_1',
              status: 'processing',
              amount: 150000,
              currency: 'INR',
            }),
        };
      }
      if (String(url).includes('/v1/payouts/') && opts?.method === 'GET') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 'pout_test_1',
              status: providerMode === 'reconcile_failed' ? 'failed' : 'processed',
              utr: 'UTR9988776655',
              failure_reason: providerMode === 'reconcile_failed' ? 'IMPS_TIMEOUT' : '',
              amount: 150000,
              currency: 'INR',
            }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'ok' }) };
    };

    const deps = makeDeps(firestore, TOKENS, mockFetch);

    // 1. Unverified PAN & Bank rejected
    const unverifiedWd = await handleWorkerRequest(
      makeReq('/api/candidate-finance/withdrawals', { method: 'POST', token: 'candA', body: { amountInr: 1500 } }),
      BASE_ENV,
      deps
    );
    expect(unverifiedWd.status).toBe(400);

    // Approve PAN & Bank via Super Admin
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/admin/candidate-finance/pan/cand-a', {
            method: 'PATCH',
            token: 'superAdmin',
            body: { action: 'approve' },
          }),
          BASE_ENV,
          deps
        )
      ).status
    ).toBe(200);
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/admin/candidate-finance/bank/cand-a', {
            method: 'PATCH',
            token: 'superAdmin',
            body: { action: 'approve' },
          }),
          BASE_ENV,
          deps
        )
      ).status
    ).toBe(200);

    // 2. Below ₹1,000 rejected; exceeding balance rejected
    const belowMin = await handleWorkerRequest(
      makeReq('/api/candidate-finance/withdrawals', { method: 'POST', token: 'candA', body: { amountInr: 999 } }),
      BASE_ENV,
      deps
    );
    expect(belowMin.status).toBe(400);
    const overBal = await handleWorkerRequest(
      makeReq('/api/candidate-finance/withdrawals', { method: 'POST', token: 'candA', body: { amountInr: 3000 } }),
      BASE_ENV,
      deps
    );
    expect(overBal.status).toBe(400);

    // 3. Valid withdrawal creates atomic lock; second duplicate/concurrent request blocked
    const wd1 = await handleWorkerRequest(
      makeReq('/api/candidate-finance/withdrawals', { method: 'POST', token: 'candA', body: { amountInr: 1500 } }),
      BASE_ENV,
      deps
    );
    expect(wd1.status).toBe(201);
    const { withdrawalId } = await wd1.json();

    const wdDup = await handleWorkerRequest(
      makeReq('/api/candidate-finance/withdrawals', { method: 'POST', token: 'candA', body: { amountInr: 1000 } }),
      BASE_ENV,
      deps
    );
    expect(wdDup.status).toBe(400);

    // 4. Super Admin approves -> reserves ₹1,500 on hold (available drops 2500 -> 1000)
    const appRes = await handleWorkerRequest(
      makeReq(`/api/admin/candidate-finance/withdrawals/${withdrawalId}/transition`, {
        method: 'POST',
        token: 'superAdmin',
        body: { nextStatus: 'Approved' },
      }),
      BASE_ENV,
      deps
    );
    expect(appRes.status).toBe(200);
    const walletAfterApp = await firestore.getDoc('wallet_accounts', 'cand-a');
    expect(walletAfterApp.availableBalancePaise).toBe(100000);
    expect(walletAfterApp.onHoldBalancePaise).toBe(150000);

    // 5. Unconfigured payout provider fails closed (503)
    const noProvRes = await handleWorkerRequest(
      makeReq(`/api/admin/candidate-finance/withdrawals/${withdrawalId}/initiate-payout`, {
        method: 'POST',
        token: 'superAdmin',
        body: { mode: 'IMPS' },
      }),
      BASE_ENV,
      deps
    );
    expect(noProvRes.status).toBe(503);

    // 6. Configured RazorpayX timeout marks outcome UNCERTAIN and blocks blind retry (409)
    const payoutEnv = {
      ...BASE_ENV,
      PAYOUT_PROVIDER: 'razorpayx',
      PAYOUT_PROVIDER_KEY_ID: 'rzpx_test_key',
      PAYOUT_PROVIDER_KEY_SECRET: 'rzpx_test_secret',
      PAYOUT_SOURCE_ACCOUNT_NUMBER: '2323230012345678',
      PAYOUT_WEBHOOK_SECRET: 'whsec_payout_secret_123',
    };
    providerMode = 'timeout';
    const timeoutRes = await handleWorkerRequest(
      makeReq(`/api/admin/candidate-finance/withdrawals/${withdrawalId}/initiate-payout`, {
        method: 'POST',
        token: 'superAdmin',
        body: { mode: 'IMPS' },
      }),
      payoutEnv,
      deps
    );
    expect(timeoutRes.status).toBe(504);

    const blindRetry = await handleWorkerRequest(
      makeReq(`/api/admin/candidate-finance/withdrawals/${withdrawalId}/retry-payout`, {
        method: 'POST',
        token: 'superAdmin',
        body: {},
      }),
      payoutEnv,
      deps
    );
    expect(blindRetry.status).toBe(409);

    // 7. Reconcile confirms provider failed -> safe retry succeeds with fresh attempt 2
    providerMode = 'reconcile_failed';
    const recFail = await handleWorkerRequest(
      makeReq(`/api/admin/candidate-finance/withdrawals/${withdrawalId}/reconcile`, {
        method: 'POST',
        token: 'superAdmin',
        body: {},
      }),
      payoutEnv,
      deps
    );
    expect(recFail.status).toBe(200);
    expect((await recFail.json()).status).toBe('Failed');

    providerMode = 'reconcile_failed'; // Pre-retry status check sees 'failed', then POST initiates retry2
    const retryFetch = async (url, opts) => {
      if (opts?.method === 'GET') {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: 'pout_test_1', status: 'failed', failure_reason: 'IMPS_TIMEOUT', amount: 150000 }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'pout_retry_2', status: 'processing', amount: 150000, currency: 'INR' }),
      };
    };
    const retryRes = await handleWorkerRequest(
      makeReq(`/api/admin/candidate-finance/withdrawals/${withdrawalId}/retry-payout`, {
        method: 'POST',
        token: 'superAdmin',
        body: {},
      }),
      payoutEnv,
      makeDeps(firestore, TOKENS, retryFetch)
    );
    expect(retryRes.status).toBe(200);
    expect((await retryRes.json()).attemptNum).toBe(2);

    // 8. Forged webhook signature rejected (401); tampered amount blocked; valid signed webhook settles Paid & replays deduplicated
    const rawTampered = JSON.stringify({
      id: 'evt_bad_amt',
      event: 'payout.processed',
      payload: { payout: { entity: { id: 'pout_retry_2', reference_id: withdrawalId, status: 'processed', amount: 999900, currency: 'INR', utr: 'UTR000' } } },
    });
    const forgedSigRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/payout-webhook/razorpayx', {
        method: 'POST',
        body: rawTampered,
        headers: { 'X-Razorpay-Signature': 'deadbeef' },
      }),
      payoutEnv,
      deps
    );
    expect(forgedSigRes.status).toBe(401);

    const goodSigBadAmt = await hmacSha256Hex(payoutEnv.PAYOUT_WEBHOOK_SECRET, rawTampered);
    const amtMismatchRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/payout-webhook/razorpayx', {
        method: 'POST',
        body: rawTampered,
        headers: { 'X-Razorpay-Signature': goodSigBadAmt },
      }),
      payoutEnv,
      deps
    );
    expect((await amtMismatchRes.json()).status).toBe('AMOUNT_MISMATCH_BLOCKED');

    const rawValidPaid = JSON.stringify({
      id: 'evt_paid_1',
      event: 'payout.processed',
      payload: { payout: { entity: { id: 'pout_retry_2', reference_id: withdrawalId, status: 'processed', amount: 150000, currency: 'INR', utr: 'UTR123456789' } } },
    });
    const validSig = await hmacSha256Hex(payoutEnv.PAYOUT_WEBHOOK_SECRET, rawValidPaid);
    const paidWhRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/payout-webhook/razorpayx', {
        method: 'POST',
        body: rawValidPaid,
        headers: { 'X-Razorpay-Signature': validSig },
      }),
      payoutEnv,
      deps
    );
    expect(paidWhRes.status).toBe(200);
    expect((await paidWhRes.json()).status).toBe('Paid');

    // Wallet onHold deducted, paid incremented, withdrawal_lock released
    const finalWallet = await firestore.getDoc('wallet_accounts', 'cand-a');
    expect(finalWallet.onHoldBalancePaise).toBe(0);
    expect(finalWallet.paidAmountPaise).toBe(150000);
    expect(await firestore.getDoc('withdrawal_locks', 'cand-a')).toBeNull();

    // Replay same webhook -> deduplicated
    const replayRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/payout-webhook/razorpayx', {
        method: 'POST',
        body: rawValidPaid,
        headers: { 'X-Razorpay-Signature': validSig },
      }),
      payoutEnv,
      deps
    );
    expect((await replayRes.json()).duplicate).toBe(true);
  });

  it('documents Indian payout providers and renders all 7 Stage 6 bilingual email templates cleanly', () => {
    expect(INDIAN_PAYOUT_PROVIDER_EVALUATION.find((p) => p.recommended)?.id).toBe('razorpayx');

    const templates = [
      ['pan_verification_updated', { candidateName: 'Aarav', panMasked: 'ABXXXXXX4F', kycStatus: 'Verified' }],
      ['bank_verification_updated', { candidateName: 'Aarav', maskedAccountNumber: 'XXXX XXXX 9012', kycStatus: 'UnderReview' }],
      ['withdrawal_requested', { candidateName: 'Aarav', withdrawalRef: 'wd_1', amountLabel: 'INR 1,500.00' }],
      ['withdrawal_approved', { candidateName: 'Aarav', withdrawalRef: 'wd_1', amountLabel: 'INR 1,500.00' }],
      ['withdrawal_rejected', { candidateName: 'Aarav', withdrawalRef: 'wd_1', amountLabel: 'INR 1,500.00', reason: 'Mismatch' }],
      ['payout_completed', { candidateName: 'Aarav', withdrawalRef: 'wd_1', amountLabel: 'INR 1,500.00', paymentReference: 'UTR999' }],
      ['payout_failed', { candidateName: 'Aarav', withdrawalRef: 'wd_1', amountLabel: 'INR 1,500.00', reason: 'Bank timeout' }],
    ];

    for (const [key, vars] of templates) {
      const en = renderEmailTemplate({ templateKey: key, language: 'en', variables: vars });
      const hi = renderEmailTemplate({ templateKey: key, language: 'hi', variables: vars });
      expect(en.fromEmail).toBe('finance@thefuturezar.ai');
      expect(en.html).toContain('Aarav');
      expect(hi.html).toContain('Aarav');
    }
  });

  it('encrypts Super-Admin-configured PAN/Bank verification API keys at rest, verifies bank against verified PAN name, and deducts 2% TDS on withdrawals', async () => {
    const firestore = createInMemoryFirestore({
      candidates: {
        'cand-a': { uid: 'cand-a', fullName: 'Aarav Sharma', email: 'canda@example.com', lifecycleState: 'Active' },
      },
      wallet_accounts: {
        'cand-a': { candidateUid: 'cand-a', availableBalancePaise: 300000, availableBalanceInr: 3000, onHoldBalancePaise: 0, paidAmountPaise: 0 },
      },
    });

    const mockFetch = async (url, init) => {
      const u = String(url);
      const parsedBody = init?.body ? JSON.parse(init.body) : {};
      if (u.includes('/verification/pan')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ valid: true, registered_name: 'AARAV SHARMA', reference_id: 'pan_ref_1' }),
        };
      }
      if (u.includes('/verification/bank')) {
        const nameAtBank = parsedBody.accountNumber === '999988887777' ? 'ROHIT VERMA' : 'MR AARAV SHARMA';
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              verified: true,
              name_at_bank: nameAtBank,
              bank_name: 'HDFC Bank',
              reference_id: 'bnk_ref_1',
            }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'mock_email' }) };
    };

    const deps = makeDeps(firestore, TOKENS, mockFetch);

    // 1. Non-Super-Admin CANNOT configure PAN/Bank API keys
    const nonSaBlocked = await handleWorkerRequest(
      makeReq('/api/admin/candidate-finance/kyc-api-config', {
        method: 'PUT',
        token: 'genAdmin',
        body: { target: 'pan', provider: 'custom_http', apiBaseUrl: 'https://kyc.test/verification/pan', apiKey: 'sk_live_pan_secret_1234', apiSecret: 'sec_pan_9999', enabled: true },
      }),
      BASE_ENV,
      deps
    );
    expect(nonSaBlocked.status).toBe(403);

    // 2. Super Admin saves PAN & Bank API credentials — stored AES-256-GCM encrypted (never plaintext!)
    const savePanApi = await handleWorkerRequest(
      makeReq('/api/admin/candidate-finance/kyc-api-config', {
        method: 'PUT',
        token: 'superAdmin',
        body: { target: 'pan', provider: 'custom_http', apiBaseUrl: 'https://kyc.test/verification/pan', apiKey: 'sk_live_pan_secret_1234', apiSecret: 'sec_pan_9999', enabled: true },
      }),
      BASE_ENV,
      deps
    );
    expect(savePanApi.status).toBe(200);
    const savePanJson = await savePanApi.json();
    expect(savePanJson.providerStatus.configured).toBe(true);
    expect(savePanJson.providerStatus.apiKeyMasked).toContain('1234');
    expect(JSON.stringify(savePanJson)).not.toContain('sk_live_pan_secret_1234');
    expect(JSON.stringify(savePanJson)).not.toContain('sec_pan_9999');

    const storedPanSecretDoc = await firestore.getDoc('server_kyc_provider_secrets', 'pan');
    expect(storedPanSecretDoc.apiKeyEnc.startsWith('v1:')).toBe(true);
    expect(JSON.stringify(storedPanSecretDoc)).not.toContain('sk_live_pan_secret_1234');

    const saveBankApi = await handleWorkerRequest(
      makeReq('/api/admin/candidate-finance/kyc-api-config', {
        method: 'PUT',
        token: 'superAdmin',
        body: { target: 'bank', provider: 'custom_http', apiBaseUrl: 'https://kyc.test/verification/bank', apiKey: 'sk_live_bnk_secret_5678', apiSecret: 'sec_bnk_8888', enabled: true },
      }),
      BASE_ENV,
      deps
    );
    expect(saveBankApi.status).toBe(200);

    // 3. Bank submission BEFORE PAN verification is blocked when automated Bank API is active
    const bankBeforePan = await handleWorkerRequest(
      makeReq('/api/candidate-finance/bank', {
        method: 'POST',
        token: 'candA',
        body: {
          accountHolderName: 'Aarav Sharma',
          bankName: 'HDFC Bank',
          accountNumber: '111122223333',
          confirmAccountNumber: '111122223333',
          ifscCode: 'HDFC0001234',
          accountType: 'Savings',
          consentAccepted: true,
        },
      }),
      BASE_ENV,
      deps
    );
    expect(bankBeforePan.status).toBe(400);
    expect((await bankBeforePan.json()).status).toBe('PAN_VERIFICATION_REQUIRED_FIRST');

    // 4. PAN submission verifies automatically using Admin-saved encrypted API key
    const panRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/pan', {
        method: 'POST',
        token: 'candA',
        body: { panNumber: 'ABCDE1234F', holderName: 'Aarav Sharma', consentAccepted: true },
      }),
      BASE_ENV,
      deps
    );
    expect(panRes.status).toBe(200);
    const panJson = await panRes.json();
    expect(panJson.status).toBe('Verified');
    expect(panJson.verificationMode).toBe('PROVIDER_API');

    // 5. Bank submission with MISMATCHED beneficiary name at bank -> VerificationFailed
    const mismatchBankRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/bank', {
        method: 'POST',
        token: 'candA',
        body: {
          accountHolderName: 'Aarav Sharma',
          bankName: 'HDFC Bank',
          accountNumber: '999988887777',
          confirmAccountNumber: '999988887777',
          ifscCode: 'HDFC0001234',
          accountType: 'Savings',
          consentAccepted: true,
        },
      }),
      BASE_ENV,
      deps
    );
    expect(mismatchBankRes.status).toBe(200);
    const mismatchBankJson = await mismatchBankRes.json();
    expect(mismatchBankJson.status).toBe('VerificationFailed');
    expect(mismatchBankJson.bank.panNameMatched).toBe(false);

    // 6. Bank submission matching Verified PAN name -> Verified + panNameMatched: true
    const matchedBankRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/bank', {
        method: 'POST',
        token: 'candA',
        body: {
          accountHolderName: 'Aarav Sharma',
          bankName: 'HDFC Bank',
          accountNumber: '111122223333',
          confirmAccountNumber: '111122223333',
          ifscCode: 'HDFC0001234',
          accountType: 'Savings',
          consentAccepted: true,
        },
      }),
      BASE_ENV,
      deps
    );
    expect(matchedBankRes.status).toBe(200);
    const matchedBankJson = await matchedBankRes.json();
    expect(matchedBankJson.status).toBe('Verified');
    expect(matchedBankJson.bank.panNameMatched).toBe(true);

    // 7. Withdrawal deducts 2% statutory TDS automatically (₹1,500 gross -> ₹30 TDS -> ₹1,470 net)
    const wdRes = await handleWorkerRequest(
      makeReq('/api/candidate-finance/withdrawals', {
        method: 'POST',
        token: 'candA',
        body: { amountInr: 1500, remarks: 'Monthly payout' },
      }),
      BASE_ENV,
      deps
    );
    expect(wdRes.status).toBe(201);
    const wdJson = await wdRes.json();
    expect(wdJson.grossAmountInr).toBe(1500);
    expect(wdJson.tdsRatePercent).toBe(2);
    expect(wdJson.tdsAmountInr).toBe(30);
    expect(wdJson.netPayableInr).toBe(1470);
  });
});
