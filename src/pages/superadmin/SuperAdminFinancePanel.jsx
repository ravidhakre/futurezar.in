import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Filter,
  IndianRupee,
  Landmark,
  Loader2,
  Lock,
  RefreshCw,
  ScrollText,
  Send,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import { FormCheckbox, FormInput } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import { formatCurrency } from '../../utils/formatters';
import {
  transitionWithdrawalRequest,
  viewCandidatePayoutDetailsAudited,
} from '../../services/superAdminFinanceService';
import {
  fetchAdminCandidateFinanceOverview,
  initiateWithdrawalPayoutServer,
  reconcileWithdrawalPayoutServer,
  retryWithdrawalPayoutServer,
  revealSensitiveCandidateKycServer,
} from '../../services/candidateFinanceService';
import {
  AdminKycQueueTab,
  AdminReconciliationAndPolicyTab,
  AdminServerAuditLogsCard,
} from './SuperAdminFinanceKycTabs';

const STATUS_OPTIONS = ['ALL', 'Requested', 'Under Review', 'Approved', 'Processing', 'Paid', 'Failed', 'Rejected'];
const INITIAL_FINANCE_DATA = { walletsRaw: [], withdrawalsRaw: [], transactionsRaw: [], logsRaw: [] };

function paiseToInr(paise) {
  return Math.round(Number(paise || 0)) / 100;
}

export default function SuperAdminFinancePanel({
  candidates = [],
  onNotify,
  initialSubTab = 'withdrawals',
  initialStatusFilter = 'ALL',
  filterNonce = 0,
  workspaceMode = 'all', // 'all' | 'finance' | 'kyc'
}) {
  const [subTab, setSubTab] = useState(initialSubTab || 'withdrawals');
  const [busyId, setBusyId] = useState('');
  const [serverOverview, setServerOverview] = useState(null);
  const [wdPage, setWdPage] = useState(1);
  const [walletSearch, setWalletSearch] = useState('');
  const [walletPage, setWalletPage] = useState(1);

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab, filterNonce]);

  const loadServerOverview = useCallback(async () => {
    try {
      const res = await fetchAdminCandidateFinanceOverview();
      setServerOverview(res);
    } catch {
      // Worker optional in offline/local preview
    }
  }, []);

  useEffect(() => {
    loadServerOverview();
  }, [loadServerOverview]);

  const { data: raw, syncStatus } = useRealtimeBundle(
    () => {
      if (!db) return null;
      return {
        walletsRaw: { type: 'collection', query: query(collection(db, 'wallet_accounts'), limit(250)) },
        withdrawalsRaw: { type: 'collection', query: query(collection(db, 'withdrawal_requests'), limit(250)) },
        transactionsRaw: { type: 'collection', query: query(collection(db, 'wallet_transactions'), limit(300)) },
        logsRaw: { type: 'collection', query: query(collection(db, 'platform_activity_logs'), limit(150)) },
      };
    },
    INITIAL_FINANCE_DATA,
    []
  );

  const data = useMemo(() => {
    const wallets = (raw.walletsRaw || []).map((w) => ({
      id: w.id,
      candidateUid: w.candidateUid || w.id,
      candidateId: w.candidateId || w.id.slice(0, 12),
      candidateName: w.candidateName || '',
      availableBalanceInr:
        w.availableBalanceInr !== undefined ? Number(w.availableBalanceInr) : paiseToInr(w.availableBalancePaise),
      onHoldBalanceInr:
        w.onHoldBalanceInr !== undefined ? Number(w.onHoldBalanceInr) : paiseToInr(w.onHoldBalancePaise),
      totalEarningsInr:
        w.totalEarningsInr !== undefined ? Number(w.totalEarningsInr) : paiseToInr(w.totalEarningsPaise),
      paidAmountInr:
        w.paidAmountInr !== undefined ? Number(w.paidAmountInr) : paiseToInr(w.paidAmountPaise),
    }));

    const withdrawals = (raw.withdrawalsRaw || [])
      .map((wd) => {
        const amountInr = wd.amountInr !== undefined ? Number(wd.amountInr) : paiseToInr(wd.amountPaise);
        return {
          id: wd.id,
          candidateUid: wd.candidateUid || '',
          candidateId: wd.candidateId || wd.candidateUid?.slice(0, 12) || '',
          candidateName: wd.candidateName || '',
          amountInr,
          amountPaise: Number(wd.amountPaise || Math.round(amountInr * 100)),
          bankName: wd.bankName || '',
          maskedAccountNumber: wd.maskedAccountNumber || '',
          ifscCode: wd.ifscCode || '',
          status: wd.status || 'Requested',
          remarks: wd.remarks || '',
          rejectionReason: wd.rejectionReason || '',
          payoutFailureReason: wd.payoutFailureReason || '',
          payoutOutcomeUncertain: Boolean(wd.payoutOutcomeUncertain),
          retryAllowed: Boolean(wd.retryAllowed),
          providerPayoutId: wd.providerPayoutId || '',
          paymentReference: wd.paymentReference || '',
          requestedAtIso: serializeSnapshotTimestamp(wd.requestedAt) || wd.requestedAtIso || wd.createdAtIso || '',
        };
      })
      .sort((a, b) => String(b.requestedAtIso || '').localeCompare(String(a.requestedAtIso || '')));

    const transactions = (raw.transactionsRaw || [])
      .map((tx) => ({
        id: tx.transactionId || tx.id,
        docId: tx.id,
        candidateUid: tx.candidateUid || '',
        candidateName: tx.candidateName || '',
        type: tx.type || 'Transaction',
        amountInr: tx.amountInr !== undefined ? Number(tx.amountInr) : paiseToInr(tx.amountPaise),
        status: tx.status || 'POSTED',
        reference: tx.reference || tx.paymentReference || tx.remarks || tx.description || '—',
        createdAtIso: tx.createdAtIso || '',
      }))
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

    const financeLogs = (raw.logsRaw || [])
      .filter((l) => String(l.action || '').includes('WITHDRAWAL') || String(l.action || '').includes('PAYOUT') || String(l.action || '').includes('FINANCE'))
      .map((l) => ({
        id: l.id,
        action: l.action,
        actorEmail: l.actorEmail || l.actorUid || '',
        summary: l.summary || '',
        createdAtIso: l.createdAtIso || '',
      }))
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

    return { wallets, withdrawals, transactions, financeLogs };
  }, [raw]);

  const loadFinance = () => Promise.resolve();

  // Withdrawal Filters (candidate, date, amount, status)
  const [filters, setFilters] = useState({
    candidate: '',
    status: STATUS_OPTIONS.includes(initialStatusFilter) ? initialStatusFilter : 'ALL',
    minAmount: '',
    maxAmount: '',
    fromDate: '',
    toDate: '',
  });

  useEffect(() => {
    if (initialStatusFilter && STATUS_OPTIONS.includes(initialStatusFilter)) {
      setFilters((prev) => ({ ...prev, status: initialStatusFilter }));
      setWdPage(1);
    }
  }, [initialStatusFilter, filterNonce]);

  // Modals
  const [rejectModal, setRejectModal] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [paidModal, setPaidModal] = useState(null);
  const [paymentRef, setPaymentRef] = useState('');
  const [transferConfirmed, setTransferConfirmed] = useState(false);

  // Audited PAN / Bank viewer modal
  const [payoutModal, setPayoutModal] = useState(null);
  const [auditReason, setAuditReason] = useState('Manual bank payout verification');
  const [payoutDetails, setPayoutDetails] = useState(null);
  const [loadingPayout, setLoadingPayout] = useState(false);
  const [modalError, setModalError] = useState('');

  const candidateLookup = useMemo(() => {
    const map = new Map();
    for (const c of candidates) {
      map.set(c.uid || c.id, c);
    }
    return map;
  }, [candidates]);

  const filteredWithdrawals = useMemo(() => {
    const q = filters.candidate.trim().toLowerCase();
    const minAmt = filters.minAmount ? Number(filters.minAmount) : null;
    const maxAmt = filters.maxAmount ? Number(filters.maxAmount) : null;

    return data.withdrawals.filter((wd) => {
      const cand = candidateLookup.get(wd.candidateUid);
      const candName = wd.candidateName || cand?.fullName || '';
      const candEmail = cand?.email || '';
      if (q) {
        const hay = `${wd.id} ${wd.candidateUid} ${wd.candidateId} ${candName} ${candEmail}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.status !== 'ALL' && wd.status !== filters.status) return false;
      if (minAmt !== null && wd.amountInr < minAmt) return false;
      if (maxAmt !== null && wd.amountInr > maxAmt) return false;
      const reqYmd = wd.requestedAtIso ? wd.requestedAtIso.slice(0, 10) : '';
      if (filters.fromDate && (!reqYmd || reqYmd < filters.fromDate)) return false;
      if (filters.toDate && (!reqYmd || reqYmd > filters.toDate)) return false;
      return true;
    });
  }, [data.withdrawals, filters, candidateLookup]);

  const totals = useMemo(() => {
    const totalAvailable = data.wallets.reduce((s, w) => s + Number(w.availableBalanceInr || 0), 0);
    const totalOnHold = data.wallets.reduce((s, w) => s + Number(w.onHoldBalanceInr || 0), 0);
    const pendingRequests = data.withdrawals.filter((w) =>
      ['Requested', 'Under Review', 'Approved', 'Processing'].includes(w.status)
    );
    const paidTotal = data.withdrawals
      .filter((w) => w.status === 'Paid')
      .reduce((s, w) => s + Number(w.amountInr || 0), 0);
    return {
      totalAvailable,
      totalOnHold,
      pendingCount: pendingRequests.length,
      pendingAmount: pendingRequests.reduce((s, w) => s + Number(w.amountInr || 0), 0),
      paidTotal,
    };
  }, [data.wallets, data.withdrawals]);

  const handleQuickTransition = async (wd, nextStatus) => {
    setBusyId(wd.id);
    try {
      await transitionWithdrawalRequest({ withdrawalId: wd.id, nextStatus });
      if (onNotify) onNotify(`Withdrawal ${wd.id.slice(0, 10)} moved to "${nextStatus}".`);
      await loadFinance();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Transition failed.');
    } finally {
      setBusyId('');
    }
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectModal) return;
    setModalError('');
    setBusyId(rejectModal.id);
    try {
      await transitionWithdrawalRequest({
        withdrawalId: rejectModal.id,
        nextStatus: 'Rejected',
        rejectionReason,
      });
      setRejectModal(null);
      setRejectionReason('');
      if (onNotify) onNotify('Withdrawal request rejected and candidate lock released.');
      await loadFinance();
    } catch (err) {
      setModalError(err?.message || 'Unable to reject withdrawal.');
    } finally {
      setBusyId('');
    }
  };

  const handleConfirmPaid = async (e) => {
    e.preventDefault();
    if (!paidModal) return;
    setModalError('');
    setBusyId(paidModal.id);
    try {
      await transitionWithdrawalRequest({
        withdrawalId: paidModal.id,
        nextStatus: 'Paid',
        paymentReference: paymentRef,
        manualTransferConfirmed: transferConfirmed,
      });
      setPaidModal(null);
      setPaymentRef('');
      setTransferConfirmed(false);
      if (onNotify) onNotify('Withdrawal confirmed as Paid and ledger updated atomically.');
      await loadFinance();
    } catch (err) {
      setModalError(err?.message || 'Unable to mark withdrawal as Paid.');
    } finally {
      setBusyId('');
    }
  };

  const handleRevealPayoutDetails = async (e) => {
    e.preventDefault();
    if (!payoutModal) return;
    setModalError('');
    setLoadingPayout(true);
    try {
      try {
        const serverRes = await revealSensitiveCandidateKycServer(payoutModal.candidateUid, auditReason);
        setPayoutDetails(serverRes);
      } catch (serverErr) {
        if (serverErr?.status === 403 || serverErr?.status === 400) {
          throw serverErr;
        }
        const res = await viewCandidatePayoutDetailsAudited(payoutModal.candidateUid, auditReason);
        setPayoutDetails(res);
      }
    } catch (err) {
      setModalError(err?.message || 'Unable to retrieve payout profile.');
    } finally {
      setLoadingPayout(false);
    }
  };

  const handleInitiateProviderPayout = async (wd) => {
    setBusyId(wd.id);
    try {
      const res = await initiateWithdrawalPayoutServer(wd.id);
      if (onNotify) onNotify(`Provider payout initiated (${res.providerPayoutId || res.idempotencyKey || 'Processing'}).`);
      loadServerOverview();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to initiate provider payout.');
    } finally {
      setBusyId('');
    }
  };

  const handleReconcilePayout = async (wd) => {
    setBusyId(wd.id);
    try {
      const res = await reconcileWithdrawalPayoutServer(wd.id);
      if (onNotify) onNotify(`Reconciliation complete — status: ${res.status || 'Synced'}.`);
      loadServerOverview();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to reconcile payout status.');
    } finally {
      setBusyId('');
    }
  };

  const handleSafeRetryPayout = async (wd) => {
    setBusyId(wd.id);
    try {
      const res = await retryWithdrawalPayoutServer(wd.id);
      if (onNotify) onNotify(res.message || `Safe payout retry initiated (attempt ${res.attemptNum || ''}).`);
      loadServerOverview();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Safe retry blocked or failed.');
    } finally {
      setBusyId('');
    }
  };

  const WD_PAGE_SIZE = 20;
  const totalWdPages = Math.max(1, Math.ceil(filteredWithdrawals.length / WD_PAGE_SIZE));
  const pagedWithdrawals = filteredWithdrawals.slice((wdPage - 1) * WD_PAGE_SIZE, wdPage * WD_PAGE_SIZE);

  const filteredWallets = useMemo(() => {
    const q = walletSearch.trim().toLowerCase();
    if (!q) return data.wallets;
    return data.wallets.filter((w) => {
      const cand = candidateLookup.get(w.candidateUid);
      return `${w.candidateUid} ${w.candidateName} ${cand?.fullName || ''} ${cand?.email || ''}`.toLowerCase().includes(q);
    });
  }, [data.wallets, walletSearch, candidateLookup]);
  const totalWalletPages = Math.max(1, Math.ceil(filteredWallets.length / WD_PAGE_SIZE));
  const pagedWallets = filteredWallets.slice((walletPage - 1) * WD_PAGE_SIZE, walletPage * WD_PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            Finance &amp; Withdrawals Control
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Review candidate wallets, approve or reject withdrawal requests, confirm manual bank transfers as Paid, and inspect audited PAN/Bank details.
          </p>
        </div>
        <LiveStatusBadge status={syncStatus} />
      </div>

      {/* Finance KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Available Wallets"
          value={formatCurrency(totals.totalAvailable)}
          subtitle={`${data.wallets.length} candidate wallet(s)`}
          tone="sky"
          icon={Wallet}
        />
        <KpiCard
          label="Approved Funds On Hold"
          value={formatCurrency(totals.totalOnHold)}
          subtitle="Awaiting manual payout confirmation"
          tone="orange"
          icon={Lock}
        />
        <KpiCard
          label="Open Withdrawal Queue"
          value={String(totals.pendingCount)}
          subtitle={`Total ${formatCurrency(totals.pendingAmount)}`}
          tone="navy"
          icon={IndianRupee}
        />
        <KpiCard
          label="Confirmed Paid Withdrawals"
          value={formatCurrency(totals.paidTotal)}
          subtitle="Settled via manual bank transfer"
          tone="sky"
          icon={CheckCircle2}
        />
      </div>

      {/* Spark Notice */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-4 text-xs text-[#16324F]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
        <span>
          <strong>Strict Financial Governance (Spark Plan):</strong> Approving a request reserves wallet funds on hold — it NEVER marks a request Paid automatically. Mark Paid ONLY after completing the real bank transfer externally and entering the UTR/payment reference. Automated payment gateway disbursement requires a Blaze Cloud Functions payout integration.
        </span>
      </div>

      {/* Sub-navigation (strictly separated: PAN/Bank Verification belong under Partners & Compliance KYC) */}
      <div className="flex flex-wrap gap-2">
        {(workspaceMode === 'kyc'
          ? [
              { id: 'pan_kyc', label: `PAN Verification Queue (${serverOverview?.counts?.panPendingReview ?? 0})` },
              { id: 'bank_kyc', label: `Bank Verification Queue (${serverOverview?.counts?.bankPendingReview ?? 0})` },
              { id: 'reconciliation', label: `KYC API & Compliance Policy (${serverOverview?.counts?.openReconciliations ?? 0})` },
              { id: 'audit', label: `Verification Audit Trail (${data.financeLogs.length})` },
            ]
          : workspaceMode === 'finance'
            ? [
                { id: 'withdrawals', label: `Withdrawals & Payouts (${data.withdrawals.length})` },
                { id: 'wallets', label: `Candidate Wallets (${data.wallets.length})` },
                { id: 'transactions', label: `Payout & Ledger History (${data.transactions.length})` },
                { id: 'audit', label: `Finance Audit History (${data.financeLogs.length})` },
              ]
            : [
                { id: 'withdrawals', label: `Withdrawals & Payouts (${data.withdrawals.length})` },
                { id: 'pan_kyc', label: `PAN Verification Queue (${serverOverview?.counts?.panPendingReview ?? 0})` },
                { id: 'bank_kyc', label: `Bank Verification Queue (${serverOverview?.counts?.bankPendingReview ?? 0})` },
                { id: 'wallets', label: `Candidate Wallets (${data.wallets.length})` },
                { id: 'transactions', label: `Payout & Ledger History (${data.transactions.length})` },
                { id: 'reconciliation', label: `Reconciliation & Policy (${serverOverview?.counts?.openReconciliations ?? 0})` },
                { id: 'audit', label: `Audit History (${data.financeLogs.length})` },
              ]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
              subTab === tab.id
                ? 'bg-[#16324F] text-white'
                : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: WITHDRAWAL REQUESTS */}
      {subTab === 'withdrawals' && (
        <div className="space-y-4">
          <Card>
            <div className="mb-3 flex items-center gap-2 text-xs font-bold text-[#16324F]">
              <Filter className="h-4 w-4 text-[#159BD7]" /> Filter Withdrawal Requests
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <input
                type="text"
                placeholder="Candidate name / UID / ID..."
                value={filters.candidate}
                onChange={(e) => setFilters({ ...filters, candidate: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none lg:col-span-2"
              />
              <select
                value={filters.status}
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              >
                {STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>{st === 'ALL' ? 'All Statuses' : st}</option>
                ))}
              </select>
              <input
                type="number"
                placeholder="Min ₹"
                value={filters.minAmount}
                onChange={(e) => setFilters({ ...filters, minAmount: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
              <input
                type="date"
                value={filters.fromDate}
                onChange={(e) => setFilters({ ...filters, fromDate: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
              <input
                type="date"
                value={filters.toDate}
                onChange={(e) => setFilters({ ...filters, toDate: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>
          </Card>

          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">Candidate</th>
                    <th className="px-4 py-3">Requested</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Bank (Masked)</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Ref / Reason</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] bg-white">
                  {pagedWithdrawals.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                        No withdrawal requests match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    pagedWithdrawals.map((wd) => {
                      const cand = candidateLookup.get(wd.candidateUid);
                      const isBusy = busyId === wd.id;
                      return (
                        <tr key={wd.id} className="hover:bg-[#F5F8FA]/60">
                          <td className="px-4 py-3">
                            <div className="font-bold text-[#16324F]">
                              {wd.candidateName || cand?.fullName || wd.candidateUid}
                            </div>
                            <div className="text-[11px] text-[#64748B]">
                              {wd.candidateId || wd.candidateUid.slice(0, 12)}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                            {wd.requestedAtIso ? new Date(wd.requestedAtIso).toLocaleString('en-IN') : '—'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-display text-sm font-extrabold text-[#16324F]">
                            {formatCurrency(wd.amountInr)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                            <div>{wd.bankName || '—'}</div>
                            <div className="font-mono text-[11px]">{wd.maskedAccountNumber || '—'} • {wd.ifscCode}</div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <Badge autoStatus>{wd.status}</Badge>
                          </td>
                          <td className="max-w-[180px] truncate px-4 py-3 text-[#64748B]">
                            {wd.status === 'Failed'
                              ? wd.payoutFailureReason || 'Provider payout failed'
                              : wd.status === 'Rejected'
                                ? wd.rejectionReason
                                : wd.paymentReference || wd.remarks || '—'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setPayoutModal({
                                    candidateUid: wd.candidateUid,
                                    candidateName: wd.candidateName || cand?.fullName || wd.candidateUid,
                                  });
                                  setPayoutDetails(null);
                                  setModalError('');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#EAF7FF]"
                                title="Audited PAN / Bank Details"
                              >
                                <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Bank/PAN
                              </button>

                              {wd.status === 'Requested' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleQuickTransition(wd, 'Under Review')}
                                  className="rounded-lg border border-[#159BD7]/30 bg-[#EAF7FF] px-2 py-1 text-[11px] font-semibold text-[#159BD7] hover:bg-[#159BD7] hover:text-white"
                                >
                                  Review
                                </button>
                              )}

                              {['Requested', 'Under Review'].includes(wd.status) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleQuickTransition(wd, 'Approved')}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  Approve
                                </button>
                              )}

                              {wd.status === 'Approved' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleInitiateProviderPayout(wd)}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#16324F] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#159BD7]"
                                    title="Initiate automated payout via configured provider adapter"
                                  >
                                    <Send className="h-3 w-3" /> Send Payout
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleQuickTransition(wd, 'Processing')}
                                    className="rounded-lg bg-[#159BD7] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1286ba]"
                                  >
                                    Processing
                                  </button>
                                </>
                              )}

                              {['Processing', 'Failed'].includes(wd.status) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleReconcilePayout(wd)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#159BD7]/40 bg-[#EAF7FF] px-2 py-1 text-[11px] font-semibold text-[#159BD7] hover:bg-[#159BD7] hover:text-white"
                                >
                                  <RefreshCw className="h-3 w-3" /> Reconcile
                                </button>
                              )}

                              {wd.status === 'Failed' && wd.retryAllowed && !wd.payoutOutcomeUncertain && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleSafeRetryPayout(wd)}
                                  className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                                >
                                  Safe Retry
                                </button>
                              )}

                              {['Approved', 'Processing', 'Failed'].includes(wd.status) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setPaidModal(wd);
                                    setPaymentRef('');
                                    setTransferConfirmed(false);
                                    setModalError('');
                                  }}
                                  className="rounded-lg bg-[#FF8A35] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#e67420]"
                                >
                                  Mark Paid
                                </button>
                              )}

                              {!['Paid', 'Rejected'].includes(wd.status) && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectModal(wd);
                                    setRejectionReason('');
                                    setModalError('');
                                  }}
                                  className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {totalWdPages > 1 && (
              <div className="flex items-center justify-between border-t border-[#E5EAF0] px-4 py-3 text-xs text-[#64748B]">
                <span>Page {wdPage} of {totalWdPages} ({filteredWithdrawals.length} requests)</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={wdPage <= 1} onClick={() => setWdPage((p) => p - 1)}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={wdPage >= totalWdPages} onClick={() => setWdPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB: PAN VERIFICATION QUEUE */}
      {subTab === 'pan_kyc' && (
        <AdminKycQueueTab
          kind="pan"
          canViewSensitiveKyc={serverOverview?.actorCapabilities?.canViewSensitiveKyc !== false}
          onOpenSensitiveReveal={(target) => {
            setPayoutModal(target);
            setPayoutDetails(null);
            setModalError('');
          }}
          onNotify={onNotify}
        />
      )}

      {/* TAB: BANK VERIFICATION QUEUE */}
      {subTab === 'bank_kyc' && (
        <AdminKycQueueTab
          kind="bank"
          canViewSensitiveKyc={serverOverview?.actorCapabilities?.canViewSensitiveKyc !== false}
          onOpenSensitiveReveal={(target) => {
            setPayoutModal(target);
            setPayoutDetails(null);
            setModalError('');
          }}
          onNotify={onNotify}
        />
      )}

      {/* TAB: RECONCILIATION & POLICY */}
      {subTab === 'reconciliation' && (
        <AdminReconciliationAndPolicyTab
          overview={serverOverview}
          onRefreshOverview={loadServerOverview}
          onNotify={onNotify}
        />
      )}

      {/* TAB 2: CANDIDATE WALLETS */}
      {subTab === 'wallets' && (
        <div className="space-y-4">
          <Card>
            <input
              type="text"
              placeholder="Search candidate wallet by name, email, or UID..."
              value={walletSearch}
              onChange={(e) => {
                setWalletSearch(e.target.value);
                setWalletPage(1);
              }}
              className="w-full max-w-md rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            />
          </Card>
          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">Candidate</th>
                    <th className="px-4 py-3">Approved Earnings</th>
                    <th className="px-4 py-3">Available Balance</th>
                    <th className="px-4 py-3">On Hold</th>
                    <th className="px-4 py-3">Total Paid</th>
                    <th className="px-4 py-3 text-right">Payout Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] bg-white">
                  {pagedWallets.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                        No candidate wallet accounts recorded in Firestore yet.
                      </td>
                    </tr>
                  ) : (
                    pagedWallets.map((w) => {
                      const cand = candidateLookup.get(w.candidateUid);
                      return (
                        <tr key={w.id} className="hover:bg-[#F5F8FA]/60">
                          <td className="px-4 py-3">
                            <div className="font-bold text-[#16324F]">
                              {w.candidateName || cand?.fullName || w.candidateUid}
                            </div>
                            <div className="text-[11px] text-[#64748B]">{cand?.email || w.candidateId}</div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#16324F]">
                            {formatCurrency(w.totalEarningsInr)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-display font-extrabold text-[#159BD7]">
                            {formatCurrency(w.availableBalanceInr)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-semibold text-amber-700">
                            {formatCurrency(w.onHoldBalanceInr)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-semibold text-emerald-700">
                            {formatCurrency(w.paidAmountInr)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setPayoutModal({
                                  candidateUid: w.candidateUid,
                                  candidateName: w.candidateName || cand?.fullName || w.candidateUid,
                                });
                                setPayoutDetails(null);
                                setModalError('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2.5 py-1 text-xs font-semibold text-[#159BD7] hover:bg-[#EAF7FF]"
                            >
                              <Landmark className="h-3.5 w-3.5" /> View PAN / Bank
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {totalWalletPages > 1 && (
              <div className="flex items-center justify-between border-t border-[#E5EAF0] px-4 py-3 text-xs text-[#64748B]">
                <span>Page {walletPage} of {totalWalletPages} ({filteredWallets.length} wallets)</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={walletPage <= 1} onClick={() => setWalletPage((p) => p - 1)}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={walletPage >= totalWalletPages} onClick={() => setWalletPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: TRANSACTION HISTORY */}
      {subTab === 'transactions' && (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">Transaction ID</th>
                  <th className="px-4 py-3">Date &amp; Time</th>
                  <th className="px-4 py-3">Candidate</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Reference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {data.transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No wallet transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  data.transactions.map((tx) => (
                    <tr key={tx.docId || tx.id} className="hover:bg-[#F5F8FA]/60">
                      <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-[#16324F]">{tx.id}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                        {tx.createdAtIso ? new Date(tx.createdAtIso).toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="px-4 py-3 font-semibold text-[#16324F]">
                        {tx.candidateName || tx.candidateUid}
                      </td>
                      <td className="px-4 py-3">{tx.type}</td>
                      <td className={`whitespace-nowrap px-4 py-3 font-bold ${tx.amountInr >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {tx.amountInr >= 0 ? '+' : '-'}{formatCurrency(Math.abs(tx.amountInr))}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3"><Badge autoStatus>{tx.status}</Badge></td>
                      <td className="max-w-[200px] truncate px-4 py-3 text-[#64748B]">{tx.reference}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* TAB 4: FINANCE AUDIT TRAIL */}
      {subTab === 'audit' && (
        <div className="space-y-6">
          <AdminServerAuditLogsCard />
          <Card>
            <div className="flex items-center gap-2">
              <ScrollText className="h-5 w-5 text-[#159BD7]" />
              <h2 className="font-display text-lg font-bold text-[#16324F]">Platform Activity Finance Trail</h2>
            </div>
            <div className="mt-4 space-y-2.5">
              {data.financeLogs.length === 0 ? (
                <p className="text-xs text-[#64748B]">No finance audit actions recorded yet.</p>
              ) : (
                data.financeLogs.map((log) => (
                  <div key={log.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5 text-xs sm:flex-row sm:items-center">
                    <div>
                      <div className="font-bold text-[#16324F]">{log.action}</div>
                      <div className="mt-0.5 text-[#64748B]">{log.summary} • Actor: {log.actorEmail}</div>
                    </div>
                    <span className="shrink-0 text-[#64748B]">
                      {log.createdAtIso ? new Date(log.createdAtIso).toLocaleString('en-IN') : 'Recorded'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* REJECT MODAL */}
      <Modal
        isOpen={Boolean(rejectModal)}
        onClose={() => setRejectModal(null)}
        title="Reject Withdrawal Request"
        subtitle={rejectModal ? `${rejectModal.candidateName || rejectModal.candidateUid} • ${formatCurrency(rejectModal.amountInr)}` : ''}
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          {modalError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" /> {modalError}
            </div>
          )}
          <FormInput
            label="Mandatory Rejection Reason"
            required
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            placeholder="Explain why this withdrawal request is rejected (visible to candidate)"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRejectModal(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={Boolean(busyId)}>
              <XCircle className="h-4 w-4" /> Confirm Rejection
            </Button>
          </div>
        </form>
      </Modal>

      {/* MARK PAID MODAL (SEPARATE EXPLICIT CONFIRMATION) */}
      <Modal
        isOpen={Boolean(paidModal)}
        onClose={() => setPaidModal(null)}
        title="Confirm Actual Bank Payout (Mark Paid)"
        subtitle={paidModal ? `${paidModal.candidateName || paidModal.candidateUid} • ${formatCurrency(paidModal.amountInr)}` : ''}
      >
        <form onSubmit={handleConfirmPaid} className="space-y-4">
          {modalError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" /> {modalError}
            </div>
          )}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            FutureZar does not trigger automated bank transfers on the Spark plan. Complete the NEFT / IMPS / RTGS transfer via your corporate bank portal first, then enter the real UTR / transaction reference below.
          </div>
          <FormInput
            label="Bank Payment Reference / UTR Number"
            required
            value={paymentRef}
            onChange={(e) => setPaymentRef(e.target.value)}
            placeholder="e.g., UTR432109876543"
          />
          <FormCheckbox
            id="confirm-real-transfer"
            checked={transferConfirmed}
            onChange={(e) => setTransferConfirmed(e.target.checked)}
            label="I confirm the bank payment has been completed externally and the reference above is genuine."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setPaidModal(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={Boolean(busyId)}>
              <CheckCircle2 className="h-4 w-4" /> Mark as Paid
            </Button>
          </div>
        </form>
      </Modal>

      {/* AUDITED PAN / BANK DETAILS MODAL */}
      <Modal
        isOpen={Boolean(payoutModal)}
        onClose={() => {
          setPayoutModal(null);
          setPayoutDetails(null);
        }}
        title="Authorized Finance Access — PAN & Bank Details"
        subtitle={payoutModal ? `Candidate: ${payoutModal.candidateName}` : ''}
      >
        <div className="space-y-4 text-xs">
          {modalError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" /> {modalError}
            </div>
          )}

          {!payoutDetails ? (
            <form onSubmit={handleRevealPayoutDetails} className="space-y-4">
              <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-3.5 text-[#16324F]">
                Every access to full candidate PAN (TDS) and Bank transfer numbers is permanently audit-logged to <code className="font-mono">platform_activity_logs</code> before display. Raw PAN and account numbers are never written to logs.
              </div>
              <FormInput
                label="Audit Reason for Access"
                required
                value={auditReason}
                onChange={(e) => setAuditReason(e.target.value)}
                placeholder="e.g., Manual NEFT payout processing for withdrawal"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setPayoutModal(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={loadingPayout}>
                  {loadingPayout ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
                  Log Audit &amp; Reveal Details
                </Button>
              </div>
            </form>
          ) : !payoutDetails.exists ? (
            <div className="rounded-xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-5 text-center text-[#64748B]">
              This candidate has not saved a PAN or Bank Transfer profile yet.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 space-y-2">
                <div className="font-bold text-[#16324F]">Bank Transfer Details (Self-Declared)</div>
                <div>Account Holder: <strong>{payoutDetails.data.accountHolderName || '—'}</strong></div>
                <div>Bank Name: <strong>{payoutDetails.data.bankName || '—'}</strong></div>
                <div>Full Account Number: <strong className="font-mono">{payoutDetails.data.accountNumber || '—'}</strong></div>
                <div>IFSC Code: <strong className="font-mono">{payoutDetails.data.ifscCode || '—'}</strong> ({payoutDetails.data.accountType || '—'})</div>
              </div>
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 space-y-1.5">
                <div className="font-bold text-[#16324F]">PAN Details for TDS Records (Unverified)</div>
                <div>PAN Number: <strong className="font-mono">{payoutDetails.data.panNumber || 'Not Provided'}</strong></div>
                <div className="text-[#64748B]">
                  TDS Consent Accepted: {payoutDetails.data.panConsentAccepted ? 'Yes' : 'No'}
                </div>
              </div>
              <div className="flex justify-end">
                <Button variant="primary" size="sm" onClick={() => { setPayoutModal(null); setPayoutDetails(null); }}>
                  Close
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
