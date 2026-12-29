import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getIndianFinancialYear,
  handleFinanceOperationsRoutes,
} from '../../workers/futurezar-api/src/financeOperationsService.js';

function createMemoryFirestore(seed = {}) {
  const db = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    const m = new Map();
    for (const [id, d] of Object.entries(docs)) m.set(id, { ...d });
    db.set(col, m);
  }
  return {
    _db: db,
    async getDoc(col, id) {
      const v = db.get(col)?.get(id);
      return v ? { id, ...v } : null;
    },
    async setDoc(col, id, data) {
      if (!db.has(col)) db.set(col, new Map());
      db.get(col).set(id, { ...data });
      return { id, ...data };
    },
    async queryCollection(col, { filters = [], limit = 200 } = {}) {
      const m = db.get(col);
      if (!m) return [];
      const out = [];
      for (const [id, d] of m.entries()) {
        if (filters.every((f) => f.op !== 'EQUAL' || d[f.field] === f.value)) out.push({ id, ...d });
      }
      return out.slice(0, limit);
    },
  };
}

function makeHelpers() {
  const jsonResponse = (payload, status = 200) =>
    new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  const parseBoundedJsonBody = async (req) => {
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  };
  return { jsonResponse, parseBoundedJsonBody };
}

describe('FutureZar — Finance Operations, Tax & Reconciliation Center Suite', () => {
  it('computes Indian Financial Years accurately and removes duplicate PAN/Bank KYC queues from FinanceOperationsCenter', () => {
    expect(getIndianFinancialYear('2026-03-31T10:00:00Z')).toBe('FY 2025-26');
    expect(getIndianFinancialYear('2026-04-01T10:00:00Z')).toBe('FY 2026-27');
    expect(getIndianFinancialYear('2026-12-29T10:00:00Z')).toBe('FY 2026-27');

    const root = process.cwd();
    const centerSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/FinanceOperationsCenter.jsx'), 'utf8');
    const subSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/FinanceOperationsSubPanels.jsx'), 'utf8');
    const dashSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'), 'utf8');

    expect(centerSrc).toContain('Finance Operations, Tax &amp; Reconciliation Center');
    expect(centerSrc).not.toContain('PAN Verification Queue');
    expect(centerSrc).not.toContain('Bank Verification Queue');
    expect(subSrc).not.toContain('PAN Verification Queue');
    expect(subSrc).not.toContain('Bank Verification Queue');
    expect(dashSrc).toContain('FinanceOperationsCenter');
    expect(dashSrc).toContain('workspaceMode="kyc"');
    expect(dashSrc).toContain('workspaceMode="finance"');
  });

  it('enforces Finance RBAC, configurable TDS calculation with masked PAN, unmatched reconciliation protection, and audited adjustments', async () => {
    const now = new Date('2026-12-29T18:00:00.000Z');
    const firestore = createMemoryFirestore({
      system_config: {
        candidate_finance_policy: {
          tdsRatePercent: 5, // Configurable rate (NOT hardcoded 2%)
          minimumWithdrawalPaise: 100000,
          requireVerifiedPanForWithdrawal: true,
          defaultPayoutMode: 'IMPS',
        },
        payment_gateway_settings: {
          activeProvider: 'razorpay',
          mode: 'sandbox',
          enabled: true,
        },
      },
      wallet_accounts: {
        cand_1: { candidateUid: 'cand_1', candidateName: 'Aarav', availableBalanceInr: 4500, onHoldBalanceInr: 1000, totalEarningsInr: 10000, paidAmountInr: 4500 },
      },
      candidate_pan_records: {
        cand_1: { candidateUid: 'cand_1', panMasked: 'ABCDE****F', panPlaintext: 'SHOULD_NEVER_LEAK', status: 'Verified' },
      },
      withdrawal_requests: {
        wd_paid_ok: {
          candidateUid: 'cand_1',
          candidateName: 'Aarav',
          amountInr: 2000,
          status: 'Paid',
          paymentReference: 'UTR20261229001',
          paidAtIso: '2026-12-28T10:00:00.000Z',
        },
        wd_paid_missing_ref: {
          candidateUid: 'cand_1',
          candidateName: 'Aarav',
          amountInr: 1500,
          status: 'Paid',
          paymentReference: '', // Missing UTR -> MUST be flagged UNMATCHED!
          paidAtIso: '2026-12-29T10:00:00.000Z',
        },
      },
      client_orders: {
        ord_1: {
          orderId: 'ord_1',
          clientName: 'Acme Robotics',
          amountInr: 50000,
          status: 'PAID',
          providerPaymentId: 'pay_rzp_001',
          paidAtIso: '2026-12-29T09:00:00.000Z',
        },
      },
      payment_transactions: {
        ptx_1: {
          orderId: 'ord_1',
          provider: 'razorpay',
          providerPaymentId: 'pay_rzp_001',
          amountInr: 50000,
          status: 'CAPTURED',
          createdAtIso: '2026-12-29T09:00:00.000Z',
        },
      },
    });

    const { jsonResponse, parseBoundedJsonBody } = makeHelpers();
    const finExec = { uid: 'uid_fin', email: 'finance@futurezar.ai', role: 'finance_executive' };
    const hrUser = { uid: 'uid_hr', email: 'hr@futurezar.ai', role: 'hr_executive' };

    // 1. Unauthorized HR blocked (403)
    const denied = await handleFinanceOperationsRoutes({
      method: 'GET',
      pathname: '/api/admin/finance-ops/overview',
      request: new Request('https://worker.test/api/admin/finance-ops/overview'),
      env: {},
      deps: { now },
      caller: hrUser,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(denied.status).toBe(403);

    // 2. Finance Executive gets overview with configurable 5% TDS, masked PAN, zero raw secrets, and UNMATCHED flagging
    const ovRes = await handleFinanceOperationsRoutes({
      method: 'GET',
      pathname: '/api/admin/finance-ops/overview',
      request: new Request('https://worker.test/api/admin/finance-ops/overview'),
      env: { RAZORPAY_KEY_ID: 'rzp_test_secret_id', RAZORPAY_KEY_SECRET: 'top_secret_val' },
      deps: { now },
      caller: finExec,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const ovText = await ovRes.text();
    const ovData = JSON.parse(ovText);

    expect(ovRes.status).toBe(200);
    expect(ovText).not.toContain('SHOULD_NEVER_LEAK');
    expect(ovText).not.toContain('top_secret_val');
    expect(ovData.policy.tdsRatePercent).toBe(5);
    expect(ovData.tax.tdsRegister).toHaveLength(2);
    expect(ovData.tax.tdsRegister[0].panMasked).toBe('ABCDE****F');
    expect(ovData.tax.tdsRegister.find((r) => r.withdrawalId === 'wd_paid_ok').tdsAmountInr).toBe(100); // 5% of 2000
    expect(ovData.capabilities.automatedStatutoryTdsFilingConfigured).toBe(false);

    // Missing UTR withdrawal MUST be flagged UNMATCHED (never auto-reconciled!)
    const unmatchedWd = ovData.reconciliations.find((r) => r.referenceId === 'wd_paid_missing_ref');
    expect(unmatchedWd.matchStatus).toBe('UNMATCHED');
    const matchedOrd = ovData.reconciliations.find((r) => r.referenceId === 'ord_1');
    expect(matchedOrd.matchStatus).toBe('MATCHED');

    // Daily & monthly reports computed from real settled records
    expect(ovData.reports.monthly[0].period).toBe('2026-12');
    expect(ovData.reports.monthly[0].clientRevenueInr).toBe(50000);

    // 3. Adjustment requires mandatory reason >= 10 chars
    const shortReason = await handleFinanceOperationsRoutes({
      method: 'POST',
      pathname: '/api/admin/finance-ops/adjustments',
      request: new Request('https://worker.test/api/admin/finance-ops/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          adjustmentType: 'BANK_RECONCILIATION',
          referenceId: 'wd_paid_missing_ref',
          amountInr: 1500,
          reason: 'ok',
        }),
      }),
      env: {},
      deps: { now },
      caller: finExec,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(shortReason.status).toBe(400);

    // 4. Valid adjustment succeeds & writes immutable audit log
    const adjOk = await handleFinanceOperationsRoutes({
      method: 'POST',
      pathname: '/api/admin/finance-ops/adjustments',
      request: new Request('https://worker.test/api/admin/finance-ops/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          adjustmentType: 'BANK_RECONCILIATION',
          referenceId: 'wd_paid_missing_ref',
          externalReference: 'UTR20261229999',
          amountInr: 1500,
          matchStatus: 'MATCHED_CONFIRMED',
          reason: 'Verified against HDFC corporate bank statement line #412.',
        }),
      }),
      env: {},
      deps: { now },
      caller: finExec,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(adjOk.status).toBe(201);
    expect(firestore._db.get('platform_activity_logs').size).toBe(1);
  });
});
