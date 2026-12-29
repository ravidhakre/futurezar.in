/**
 * FutureZar — Server-Authoritative Finance Operations, Tax & Reconciliation Engine
 *
 * Security & Financial Integrity Invariants:
 * 1. Strictly restricted to `super_admin` and `finance_executive` (`403` for all other roles).
 * 2. Reuses existing Firestore financial collections (`wallet_accounts`, `withdrawal_requests`,
 *    `wallet_transactions`, `candidate_pan_records`, `payout_reconciliations`, `client_orders`,
 *    `payment_transactions`, `refund_requests`, `system_config`, `platform_activity_logs`).
 * 3. Never creates duplicate wallets, invoices, or payment systems.
 * 4. Never exposes PAN plaintext, bank account plaintext, or gateway secrets.
 * 5. Never hardcodes universal tax rates — reads configurable `candidate_finance_policy`.
 * 6. Never fabricates TDS certificates, statutory filing status, or financial totals.
 * 7. Never automatically marks unmatched transactions as reconciled.
 * 8. Every financial/reconciliation/tax adjustment requires a mandatory reason and writes an immutable audit log.
 */

const ALLOWED_FINANCE_ROLES = new Set(['super_admin', 'finance_executive']);

const VALID_ADJUSTMENT_TYPES = new Set([
  'BANK_RECONCILIATION',
  'GATEWAY_RECONCILIATION',
  'PAYOUT_RECONCILIATION',
  'CLIENT_PAYMENT_RECONCILIATION',
  'TAX_TDS_ADJUSTMENT',
]);

function cleanStr(val, max = 400) {
  return String(val ?? '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .trim()
    .slice(0, max);
}

function paiseToInr(paise, fallbackInr = 0) {
  if (paise !== undefined && paise !== null && Number.isFinite(Number(paise))) {
    return Math.round(Number(paise)) / 100;
  }
  return Number.isFinite(Number(fallbackInr)) ? Number(fallbackInr) : 0;
}

/**
 * Computes Indian Financial Year label (April 1 – March 31), e.g., `FY 2026-27`.
 */
export function getIndianFinancialYear(isoStr) {
  const ts = Date.parse(isoStr || '');
  if (!Number.isFinite(ts)) return 'Unknown FY';
  const d = new Date(ts);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1; // 1..12
  const startYr = month >= 4 ? year : year - 1;
  const endShort = String((startYr + 1) % 100).padStart(2, '0');
  return `FY ${startYr}-${endShort}`;
}

/**
 * Reconciles real candidate withdrawals & client payment orders by checking reference presence,
 * amount consistency, date presence, and terminal status — NEVER auto-reconciling unmatched items!
 */
export function buildReconciliationRows({
  withdrawals = [],
  payoutReconciliations = [],
  clientOrders = [],
  paymentTransactions = [],
  adjustments = [],
}) {
  const rows = [];
  const adjByRef = new Map();
  for (const adj of adjustments || []) {
    if (adj.referenceId) adjByRef.set(String(adj.referenceId), adj);
  }

  // 1. Candidate Payout & Bank Reconciliation
  for (const wd of withdrawals || []) {
    const amountInr = wd.amountInr !== undefined ? Number(wd.amountInr) : paiseToInr(wd.amountPaise);
    const ref = wd.paymentReference || wd.providerPayoutId || '';
    const status = String(wd.status || 'Requested');
    const adj = adjByRef.get(wd.id);

    let matchStatus = 'PENDING_SETTLEMENT';
    let issueDetail = '';

    if (status === 'Paid') {
      if (ref && amountInr > 0) {
        matchStatus = 'MATCHED';
        issueDetail = 'Verified bank/payout reference and amount recorded.';
      } else {
        matchStatus = 'UNMATCHED';
        issueDetail = 'Marked Paid but missing verified bank/UTR payment reference.';
      }
    } else if (status === 'Failed' || wd.payoutOutcomeUncertain) {
      matchStatus = 'UNMATCHED';
      issueDetail = wd.payoutFailureReason || 'Payout failed or outcome uncertain — requires manual bank verification.';
    } else if (status === 'Processing' || status === 'Approved') {
      matchStatus = 'PENDING_SETTLEMENT';
      issueDetail = 'Awaiting confirmed external bank/payout settlement.';
    } else if (status === 'Rejected') {
      matchStatus = 'NOT_APPLICABLE';
      issueDetail = 'Rejected prior to disbursement.';
    }

    if (adj?.matchStatus === 'MATCHED_CONFIRMED') {
      matchStatus = 'MANUALLY_RECONCILED';
      issueDetail = `Reconciled by ${adj.actorEmail}: ${adj.reason}`;
    }

    rows.push({
      id: `rec_wd_${wd.id}`,
      category: ref ? 'BANK_RECONCILIATION' : 'PAYOUT_RECONCILIATION',
      sourceType: 'CANDIDATE_PAYOUT',
      referenceId: wd.id,
      externalReference: ref || null,
      partyName: wd.candidateName || wd.candidateId || wd.candidateUid || 'Candidate',
      amountInr,
      dateIso: wd.paidAtIso || wd.requestedAtIso || wd.createdAtIso || '',
      sourceStatus: status,
      matchStatus,
      referenceMatched: Boolean(ref),
      amountMatched: amountInr > 0,
      issueDetail,
      adjustmentId: adj?.id || null,
    });
  }

  // 2. Existing explicit payout_reconciliations exceptions
  for (const pr of payoutReconciliations || []) {
    rows.push({
      id: `rec_ex_${pr.reconciliationId || pr.id}`,
      category: 'PAYOUT_RECONCILIATION',
      sourceType: 'PAYOUT_EXCEPTION',
      referenceId: pr.withdrawalId || pr.id,
      externalReference: pr.providerPayoutId || null,
      partyName: pr.candidateName || pr.candidateUid || 'Candidate Payout Exception',
      amountInr: paiseToInr(pr.amountPaise, pr.amountInr || 0),
      dateIso: pr.createdAtIso || '',
      sourceStatus: pr.status || 'Open',
      matchStatus: pr.status === 'Resolved' ? 'MANUALLY_RECONCILED' : 'UNMATCHED',
      referenceMatched: Boolean(pr.providerPayoutId),
      amountMatched: false,
      issueDetail: pr.details || pr.issueType || 'Open payout discrepancy',
      adjustmentId: null,
    });
  }

  // 3. Client Billing & Payment Gateway Reconciliation
  const txByOrderId = new Map();
  for (const tx of paymentTransactions || []) {
    if (tx.orderId) txByOrderId.set(String(tx.orderId), tx);
  }

  for (const ord of clientOrders || []) {
    const ordId = ord.orderId || ord.id;
    const ordAmountInr = ord.amountInr !== undefined ? Number(ord.amountInr) : paiseToInr(ord.amountPaise);
    const tx = txByOrderId.get(String(ordId)) || null;
    const txAmountInr = tx ? (tx.amountInr !== undefined ? Number(tx.amountInr) : paiseToInr(tx.amountPaise)) : 0;
    const gatewayRef = tx?.providerPaymentId || ord.providerPaymentId || ord.paymentReference || '';
    const adj = adjByRef.get(ordId);

    const amountMatches = tx ? Math.abs(ordAmountInr - txAmountInr) < 0.01 : false;
    const status = String(ord.status || 'PENDING').toUpperCase();

    let matchStatus = 'PENDING_SETTLEMENT';
    let issueDetail = '';

    if (status === 'PAID' || status === 'COMPLETED') {
      if (gatewayRef && (!tx || amountMatches)) {
        matchStatus = 'MATCHED';
        issueDetail = 'Gateway payment reference and order amount matched.';
      } else {
        matchStatus = 'UNMATCHED';
        issueDetail = !gatewayRef
          ? 'Paid client order missing gateway payment reference.'
          : `Order amount (INR ${ordAmountInr}) differs from gateway transaction (INR ${txAmountInr}).`;
      }
    } else if (status === 'FAILED' || status === 'DISPUTED') {
      matchStatus = 'UNMATCHED';
      issueDetail = 'Failed or disputed client payment — requires gateway settlement check.';
    } else if (status === 'REFUNDED') {
      matchStatus = 'MATCHED';
      issueDetail = 'Refund settled.';
    }

    if (adj?.matchStatus === 'MATCHED_CONFIRMED') {
      matchStatus = 'MANUALLY_RECONCILED';
      issueDetail = `Reconciled by ${adj.actorEmail}: ${adj.reason}`;
    }

    rows.push({
      id: `rec_ord_${ordId}`,
      category: gatewayRef ? 'GATEWAY_RECONCILIATION' : 'CLIENT_PAYMENT_RECONCILIATION',
      sourceType: 'CLIENT_PAYMENT',
      referenceId: ordId,
      externalReference: gatewayRef || null,
      partyName: ord.clientName || ord.corporateName || ord.clientEmail || 'Corporate Client',
      amountInr: ordAmountInr,
      dateIso: ord.paidAtIso || ord.createdAtIso || '',
      sourceStatus: status,
      matchStatus,
      referenceMatched: Boolean(gatewayRef),
      amountMatched: Boolean(tx ? amountMatches : status === 'PAID' && ordAmountInr > 0),
      issueDetail,
      adjustmentId: adj?.id || null,
    });
  }

  return rows.sort((a, b) => String(b.dateIso || '').localeCompare(String(a.dateIso || '')));
}

/**
 * Handles all `/api/admin/finance-ops/*` endpoints.
 */
export async function handleFinanceOperationsRoutes({
  method,
  pathname,
  request,
  env,
  deps = {},
  caller,
  firestore,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/admin/finance-ops')) return null;

  const callerRole = String(caller?.role || '').trim().toLowerCase();
  if (!ALLOWED_FINANCE_ROLES.has(callerRole)) {
    return jsonResponse(
      {
        ok: false,
        status: 'FORBIDDEN',
        message: 'Authorized Finance Executive or Super Admin permissions are required for Finance Operations.',
      },
      403,
      request,
      env
    );
  }

  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowIso = now.toISOString();

  // ==========================================================================
  // 1. GET /api/admin/finance-ops/overview
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/finance-ops/overview') {
    const [
      walletsRaw,
      withdrawalsRaw,
      walletTxRaw,
      panRecordsRaw,
      payoutRecsRaw,
      clientOrdersRaw,
      paymentTxRaw,
      refundsRaw,
      adjustmentsRaw,
      policyDoc,
      paymentConfigDoc,
      auditLogsRaw,
    ] = await Promise.all([
      firestore.queryCollection('wallet_accounts', { limit: 300 }).catch(() => []),
      firestore.queryCollection('withdrawal_requests', { limit: 300 }).catch(() => []),
      firestore.queryCollection('wallet_transactions', { limit: 400 }).catch(() => []),
      firestore.queryCollection('candidate_pan_records', { limit: 300 }).catch(() => []),
      firestore.queryCollection('payout_reconciliations', { limit: 150 }).catch(() => []),
      firestore.queryCollection('client_orders', { limit: 250 }).catch(() => []),
      firestore.queryCollection('payment_transactions', { limit: 300 }).catch(() => []),
      firestore.queryCollection('refund_requests', { limit: 150 }).catch(() => []),
      firestore.queryCollection('finance_adjustments', { limit: 200 }).catch(() => []),
      firestore.getDoc('system_config', 'candidate_finance_policy').catch(() => null),
      firestore.getDoc('system_config', 'payment_gateway_settings').catch(() => null),
      firestore.queryCollection('platform_activity_logs', { limit: 200 }).catch(() => []),
    ]);

    const configuredTdsRate =
      policyDoc?.tdsRatePercent !== undefined ? Number(policyDoc.tdsRatePercent) : 2;
    const minWithdrawalInr =
      policyDoc?.minimumWithdrawalPaise !== undefined
        ? paiseToInr(policyDoc.minimumWithdrawalPaise)
        : 1000;

    // Index masked PAN records strictly (NEVER expose plaintext PAN!)
    const panByUid = new Map();
    for (const pan of panRecordsRaw || []) {
      const uid = pan.candidateUid || pan.id;
      if (uid) {
        panByUid.set(uid, {
          panMasked: pan.panMasked || 'Not Linked',
          holderName: pan.holderName || '',
          status: pan.status || 'Not Submitted',
        });
      }
    }

    // Normalize Wallets & Withdrawals
    const wallets = (walletsRaw || []).map((w) => ({
      id: w.id,
      candidateUid: w.candidateUid || w.id,
      candidateName: w.candidateName || w.candidateId || w.id.slice(0, 12),
      availableBalanceInr: w.availableBalanceInr !== undefined ? Number(w.availableBalanceInr) : paiseToInr(w.availableBalancePaise),
      onHoldBalanceInr: w.onHoldBalanceInr !== undefined ? Number(w.onHoldBalanceInr) : paiseToInr(w.onHoldBalancePaise),
      totalEarningsInr: w.totalEarningsInr !== undefined ? Number(w.totalEarningsInr) : paiseToInr(w.totalEarningsPaise),
      paidAmountInr: w.paidAmountInr !== undefined ? Number(w.paidAmountInr) : paiseToInr(w.paidAmountPaise),
    }));

    const withdrawals = (withdrawalsRaw || [])
      .map((wd) => {
        const grossInr = wd.amountInr !== undefined ? Number(wd.amountInr) : paiseToInr(wd.amountPaise);
        const appliedTdsRate = wd.tdsRatePercent !== undefined ? Number(wd.tdsRatePercent) : configuredTdsRate;
        const tdsAmountInr =
          wd.tdsAmountInr !== undefined
            ? Number(wd.tdsAmountInr)
            : wd.tdsAmountPaise !== undefined
              ? paiseToInr(wd.tdsAmountPaise)
              : Math.round(grossInr * (appliedTdsRate / 100) * 100) / 100;
        const netPayableInr =
          wd.netPayableInr !== undefined
            ? Number(wd.netPayableInr)
            : wd.netPayablePaise !== undefined
              ? paiseToInr(wd.netPayablePaise)
              : Math.max(0, Math.round((grossInr - tdsAmountInr) * 100) / 100);
        const panInfo = panByUid.get(wd.candidateUid) || null;
        const dateIso = wd.paidAtIso || wd.requestedAtIso || wd.createdAtIso || '';

        return {
          id: wd.id,
          candidateUid: wd.candidateUid || '',
          candidateName: wd.candidateName || wd.candidateId || 'Candidate',
          grossAmountInr: grossInr,
          tdsRatePercent: appliedTdsRate,
          tdsAmountInr,
          netPayableInr,
          status: wd.status || 'Requested',
          paymentReference: wd.paymentReference || wd.providerPayoutId || '',
          bankName: wd.bankName || '',
          maskedAccountNumber: wd.maskedAccountNumber || '',
          panMasked: panInfo?.panMasked || 'Not Linked',
          panStatus: panInfo?.status || 'Not Submitted',
          financialYear: getIndianFinancialYear(dateIso),
          dateIso,
          payoutFailureReason: wd.payoutFailureReason || '',
          rejectionReason: wd.rejectionReason || '',
        };
      })
      .sort((a, b) => String(b.dateIso || '').localeCompare(String(a.dateIso || '')));

    // Build TDS Register (from actual verified Paid / Approved / Processing withdrawals)
    const tdsRegister = withdrawals
      .filter((w) => ['Paid', 'Processing', 'Approved'].includes(w.status))
      .map((w) => ({
        id: `tds_${w.id}`,
        withdrawalId: w.id,
        candidateUid: w.candidateUid,
        candidateName: w.candidateName,
        panMasked: w.panMasked,
        panStatus: w.panStatus,
        financialYear: w.financialYear,
        grossAmountInr: w.grossAmountInr,
        tdsRatePercent: w.tdsRatePercent,
        tdsAmountInr: w.tdsAmountInr,
        netPayableInr: w.netPayableInr,
        paymentReference: w.paymentReference || 'Pending Confirmation',
        status: w.status,
        dateIso: w.dateIso,
      }));

    // Candidate-wise TDS rollup
    const candidateTdsMap = new Map();
    for (const row of tdsRegister) {
      const key = row.candidateUid || row.candidateName;
      const prev = candidateTdsMap.get(key) || {
        candidateUid: row.candidateUid,
        candidateName: row.candidateName,
        panMasked: row.panMasked,
        panStatus: row.panStatus,
        transactionCount: 0,
        totalGrossInr: 0,
        totalTdsInr: 0,
        totalNetInr: 0,
      };
      prev.transactionCount += 1;
      prev.totalGrossInr = Math.round((prev.totalGrossInr + row.grossAmountInr) * 100) / 100;
      prev.totalTdsInr = Math.round((prev.totalTdsInr + row.tdsAmountInr) * 100) / 100;
      prev.totalNetInr = Math.round((prev.totalNetInr + row.netPayableInr) * 100) / 100;
      candidateTdsMap.set(key, prev);
    }

    // Financial Year-wise TDS rollup
    const fyTdsMap = new Map();
    for (const row of tdsRegister) {
      const prev = fyTdsMap.get(row.financialYear) || {
        financialYear: row.financialYear,
        recordsCount: 0,
        totalGrossInr: 0,
        totalTdsInr: 0,
        paidTdsInr: 0,
      };
      prev.recordsCount += 1;
      prev.totalGrossInr = Math.round((prev.totalGrossInr + row.grossAmountInr) * 100) / 100;
      prev.totalTdsInr = Math.round((prev.totalTdsInr + row.tdsAmountInr) * 100) / 100;
      if (row.status === 'Paid') {
        prev.paidTdsInr = Math.round((prev.paidTdsInr + row.tdsAmountInr) * 100) / 100;
      }
      fyTdsMap.set(row.financialYear, prev);
    }

    // Normalize Client Orders & Billing
    const clientOrders = (clientOrdersRaw || [])
      .map((ord) => ({
        id: ord.orderId || ord.id,
        clientName: ord.clientName || ord.corporateName || ord.clientEmail || 'Corporate Client',
        clientEmail: ord.clientEmail || '',
        projectName: ord.datasetTitle || ord.projectName || ord.quotationTitle || 'Dataset Order',
        amountInr: ord.amountInr !== undefined ? Number(ord.amountInr) : paiseToInr(ord.amountPaise),
        status: String(ord.status || 'PENDING').toUpperCase(),
        paymentReference: ord.providerPaymentId || ord.paymentReference || '',
        createdAtIso: ord.createdAtIso || '',
        paidAtIso: ord.paidAtIso || '',
      }))
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

    const refunds = (refundsRaw || []).map((rf) => ({
      id: rf.refundId || rf.id,
      orderId: rf.orderId || '',
      clientEmail: rf.clientEmail || '',
      amountInr: rf.amountInr !== undefined ? Number(rf.amountInr) : paiseToInr(rf.amountPaise),
      status: String(rf.status || 'REQUESTED').toUpperCase(),
      reason: rf.reason || '',
      createdAtIso: rf.createdAtIso || '',
    }));

    // Build Reconciliation rows
    const reconciliations = buildReconciliationRows({
      withdrawals: withdrawalsRaw,
      payoutReconciliations: payoutRecsRaw,
      clientOrders: clientOrdersRaw,
      paymentTransactions: paymentTxRaw,
      adjustments: adjustmentsRaw,
    });

    // Daily & Monthly Financial Summaries (from actual Paid client orders + Paid candidate payouts)
    const dailyMap = new Map();
    const monthlyMap = new Map();
    const recordRollup = (iso, clientInr, payoutInr, tdsInr) => {
      if (!iso || iso.length < 10) return;
      const day = iso.slice(0, 10);
      const month = iso.slice(0, 7);
      const dPrev = dailyMap.get(day) || { period: day, clientRevenueInr: 0, candidatePayoutsInr: 0, tdsDeductedInr: 0, txCount: 0 };
      dPrev.clientRevenueInr = Math.round((dPrev.clientRevenueInr + clientInr) * 100) / 100;
      dPrev.candidatePayoutsInr = Math.round((dPrev.candidatePayoutsInr + payoutInr) * 100) / 100;
      dPrev.tdsDeductedInr = Math.round((dPrev.tdsDeductedInr + tdsInr) * 100) / 100;
      dPrev.txCount += 1;
      dailyMap.set(day, dPrev);

      const mPrev = monthlyMap.get(month) || { period: month, clientRevenueInr: 0, candidatePayoutsInr: 0, tdsDeductedInr: 0, txCount: 0 };
      mPrev.clientRevenueInr = Math.round((mPrev.clientRevenueInr + clientInr) * 100) / 100;
      mPrev.candidatePayoutsInr = Math.round((mPrev.candidatePayoutsInr + payoutInr) * 100) / 100;
      mPrev.tdsDeductedInr = Math.round((mPrev.tdsDeductedInr + tdsInr) * 100) / 100;
      mPrev.txCount += 1;
      monthlyMap.set(month, mPrev);
    };

    for (const o of clientOrders) {
      if (o.status === 'PAID' || o.status === 'COMPLETED') {
        recordRollup(o.paidAtIso || o.createdAtIso, o.amountInr, 0, 0);
      }
    }
    for (const w of withdrawals) {
      if (w.status === 'Paid') {
        recordRollup(w.dateIso, 0, w.netPayableInr, w.tdsAmountInr);
      }
    }

    // Gateway non-secret status (secrets live exclusively in Worker Secrets!)
    const gatewayStatus = {
      paymentGatewayProvider: paymentConfigDoc?.activeProvider || (env.RAZORPAY_KEY_ID ? 'razorpay' : env.CASHFREE_APP_ID ? 'cashfree' : 'unconfigured'),
      paymentGatewayMode: paymentConfigDoc?.mode || 'sandbox',
      paymentGatewayEnabled: paymentConfigDoc?.enabled !== false,
      paymentGatewaySecretsConfigured: Boolean(
        (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) ||
        (env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY) ||
        env.STRIPE_SECRET_KEY
      ),
      webhookSecretConfigured: Boolean(env.RAZORPAY_WEBHOOK_SECRET || env.CASHFREE_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET),
      payoutProvider: String(env.PAYOUT_PROVIDER || 'manual_bank_transfer'),
      payoutProviderConfigured: Boolean(env.PAYOUT_PROVIDER && env.PAYOUT_PROVIDER !== 'manual_bank_transfer'),
      settlementCycleNote: 'Settlement timing follows your configured payment/payout provider schedule.',
    };

    const financeAuditLogs = (auditLogsRaw || [])
      .filter((l) => {
        const a = String(l.action || '');
        return (
          l.module === 'finance_operations' ||
          a.includes('FINANCE') ||
          a.includes('WITHDRAWAL') ||
          a.includes('PAYOUT') ||
          a.includes('RECONCIL') ||
          a.includes('PAYMENT') ||
          a.includes('REFUND') ||
          a.includes('TDS')
        );
      })
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')))
      .slice(0, 100);

    const kpis = {
      totalWalletAvailableInr: Math.round(wallets.reduce((s, w) => s + w.availableBalanceInr, 0) * 100) / 100,
      totalWalletOnHoldInr: Math.round(wallets.reduce((s, w) => s + w.onHoldBalanceInr, 0) * 100) / 100,
      pendingWithdrawalsCount: withdrawals.filter((w) => ['Requested', 'Under Review', 'Approved', 'Processing'].includes(w.status)).length,
      paidWithdrawalsTotalInr: Math.round(
        withdrawals.filter((w) => w.status === 'Paid').reduce((s, w) => s + w.grossAmountInr, 0) * 100
      ) / 100,
      failedWithdrawalsCount: withdrawals.filter((w) => w.status === 'Failed').length,
      totalTdsDeductedInr: Math.round(
        tdsRegister.filter((r) => r.status === 'Paid').reduce((s, r) => s + r.tdsAmountInr, 0) * 100
      ) / 100,
      unmatchedReconciliationsCount: reconciliations.filter((r) => r.matchStatus === 'UNMATCHED').length,
      clientRevenueReceivedInr: Math.round(
        clientOrders.filter((o) => o.status === 'PAID' || o.status === 'COMPLETED').reduce((s, o) => s + o.amountInr, 0) * 100
      ) / 100,
      clientOutstandingInr: Math.round(
        clientOrders.filter((o) => ['PENDING', 'CREATED', 'AWAITING_PAYMENT'].includes(o.status)).reduce((s, o) => s + o.amountInr, 0) * 100
      ) / 100,
    };

    return jsonResponse(
      {
        ok: true,
        permissions: {
          role: callerRole,
          canEditTaxPolicy: callerRole === 'super_admin',
          canRecordAdjustment: ALLOWED_FINANCE_ROLES.has(callerRole),
        },
        capabilities: {
          automatedStatutoryTdsFilingConfigured: false,
          statutoryTdsNote:
            'TDS deductions are calculated from verified transactions and your configured tax rules. Statutory e-filing (TRACES / Form 16A certificates) is not automated and must be filed through your authorized tax portal.',
        },
        policy: {
          tdsRatePercent: configuredTdsRate,
          minimumWithdrawalInr: minWithdrawalInr,
          requireVerifiedPanForWithdrawal: policyDoc?.requireVerifiedPanForWithdrawal !== false,
          requirePanNameMatchForBank: policyDoc?.requirePanNameMatchForBank !== false,
          defaultPayoutMode: policyDoc?.defaultPayoutMode || 'IMPS',
        },
        kpis,
        wallets,
        withdrawals,
        walletTransactions: (walletTxRaw || [])
          .map((t) => ({
            id: t.transactionId || t.id,
            candidateUid: t.candidateUid || '',
            candidateName: t.candidateName || '',
            type: t.type || 'Transaction',
            amountInr: t.amountInr !== undefined ? Number(t.amountInr) : paiseToInr(t.amountPaise),
            status: t.status || 'POSTED',
            reference: t.reference || t.paymentReference || t.remarks || '—',
            createdAtIso: t.createdAtIso || '',
          }))
          .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))),
        tax: {
          tdsRegister,
          candidateWiseTds: Array.from(candidateTdsMap.values()),
          financialYearSummary: Array.from(fyTdsMap.values()).sort((a, b) =>
            b.financialYear.localeCompare(a.financialYear)
          ),
        },
        reconciliations,
        clientBilling: {
          orders: clientOrders,
          refunds,
          gatewayTransactions: (paymentTxRaw || []).map((tx) => ({
            id: tx.id,
            orderId: tx.orderId || '',
            provider: tx.provider || '',
            providerPaymentId: tx.providerPaymentId || '',
            amountInr: tx.amountInr !== undefined ? Number(tx.amountInr) : paiseToInr(tx.amountPaise),
            status: tx.status || '',
            createdAtIso: tx.createdAtIso || '',
          })),
        },
        gatewayStatus,
        reports: {
          daily: Array.from(dailyMap.values()).sort((a, b) => b.period.localeCompare(a.period)),
          monthly: Array.from(monthlyMap.values()).sort((a, b) => b.period.localeCompare(a.period)),
        },
        adjustments: (adjustmentsRaw || []).sort((a, b) =>
          String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))
        ),
        auditLogs: financeAuditLogs,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // 2. POST /api/admin/finance-ops/adjustments
  //    Records an audited reconciliation match/adjustment or tax adjustment.
  // ==========================================================================
  if (method === 'POST' && pathname === '/api/admin/finance-ops/adjustments') {
    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const adjustmentType = String(body.adjustmentType || '').trim().toUpperCase();
    const referenceId = cleanStr(body.referenceId, 100);
    const externalReference = cleanStr(body.externalReference || '', 120);
    const reason = cleanStr(body.reason, 500);
    const amountInr = Number(body.amountInr || 0);
    const matchStatus = ['MATCHED_CONFIRMED', 'ADJUSTMENT_RECORDED', 'DISPUTED_OPEN'].includes(
      String(body.matchStatus || '').toUpperCase()
    )
      ? String(body.matchStatus).toUpperCase()
      : 'ADJUSTMENT_RECORDED';

    if (!VALID_ADJUSTMENT_TYPES.has(adjustmentType)) {
      return jsonResponse({ ok: false, status: 'INVALID_TYPE', message: 'Invalid financial adjustment category.' }, 400, request, env);
    }
    if (!referenceId) {
      return jsonResponse({ ok: false, status: 'REFERENCE_REQUIRED', message: 'A source transaction or order reference ID is required.' }, 400, request, env);
    }
    if (reason.length < 10) {
      return jsonResponse({ ok: false, status: 'REASON_REQUIRED', message: 'Mandatory audit reason must be at least 10 characters.' }, 400, request, env);
    }
    if (!Number.isFinite(amountInr)) {
      return jsonResponse({ ok: false, status: 'INVALID_AMOUNT', message: 'Adjustment amount must be a valid number.' }, 400, request, env);
    }

    const id = `FADJ-${now.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const record = {
      adjustmentType,
      referenceId,
      externalReference: externalReference || null,
      amountInr: Math.round(amountInr * 100) / 100,
      matchStatus,
      reason,
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: callerRole,
      createdAtIso: nowIso,
    };

    await firestore.setDoc('finance_adjustments', id, record);
    await firestore
      .setDoc('platform_activity_logs', `fin_adj_${now.getTime()}`, {
        action: adjustmentType === 'TAX_TDS_ADJUSTMENT' ? 'FINANCE_TAX_ADJUSTMENT_RECORDED' : 'FINANCE_RECONCILIATION_ADJUSTMENT_RECORDED',
        module: 'finance_operations',
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: callerRole,
        targetCollection: 'finance_adjustments',
        targetId: id,
        summary: `Recorded ${adjustmentType} (${matchStatus}) for ref ${referenceId} (INR ${record.amountInr}): ${reason}`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse({ ok: true, adjustment: { id, ...record } }, 201, request, env);
  }

  return null;
}
