import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  Clock,
  IndianRupee,
  Landmark,
  Lock,
  RefreshCw,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormInput } from '../../../components/common/FormControls';
import { formatCurrency } from '../../../utils/formatters';
import {
  ACTIVE_WITHDRAWAL_STATUSES,
  MINIMUM_WITHDRAWAL_INR,
} from '../../../services/candidatePortalSparkService';
import {
  fetchCandidateFinanceSummary,
  requestCandidateWithdrawalServer,
} from '../../../services/candidateFinanceService';
import CandidateKycVerificationCards, {
  WithdrawalEligibilityBanner,
} from './CandidateKycVerificationCards';
import { useCandidateLanguage } from '../../../context/CandidateLanguageContext';

export default function CandidateWalletPage({
  authUid,
  profile,
  metrics,
  payoutProfile,
  walletTransactions = [],
  withdrawalRequests = [],
  hasActiveWithdrawalLock = false,
  loading = false,
  onRefresh,
  onNavigate,
}) {
  const { t } = useCandidateLanguage();
  const [amountInput, setAmountInput] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [serverSummary, setServerSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  const loadServerSummary = useCallback(async () => {
    if (!authUid) return;
    setSummaryLoading(true);
    try {
      const res = await fetchCandidateFinanceSummary();
      setServerSummary(res);
    } catch {
      // Worker may not be configured locally; keep real-time Firestore wallet visible cleanly
    } finally {
      setSummaryLoading(false);
    }
  }, [authUid]);

  useEffect(() => {
    loadServerSummary();
  }, [loadServerSummary]);

  const effectiveWithdrawals =
    serverSummary?.withdrawals?.length > 0 ? serverSummary.withdrawals : withdrawalRequests;

  const hasPendingWithdrawal =
    Boolean(hasActiveWithdrawalLock) ||
    effectiveWithdrawals.some((w) => ACTIVE_WITHDRAWAL_STATUSES.includes(String(w.status || '')));

  const serverEligibility = serverSummary?.eligibility || null;
  const canSubmitRequest = serverEligibility
    ? Boolean(serverEligibility.eligible)
    : Boolean(payoutProfile?.bankReady) &&
      !hasPendingWithdrawal &&
      Number(metrics.availableWalletBalance || 0) >= MINIMUM_WITHDRAWAL_INR;

  const handleSubmitWithdrawal = async (e) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await requestCandidateWithdrawalServer({
        amountInr: Number(amountInput),
        remarks,
      });
      setAmountInput('');
      setRemarks('');
      setFeedback({
        type: 'success',
        text: `Withdrawal request (${res.withdrawalId}) for ${formatCurrency(res.amountInr)} submitted with status "Requested". Authorized Finance / Super Admin will review and process your payout.`,
      });
      await loadServerSummary();
      if (onRefresh) onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Unable to submit withdrawal request.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">{t('walletHeading')}</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {t('walletSubtitle')}
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          onClick={() => {
            loadServerSummary();
            if (onRefresh) onRefresh();
          }}
          disabled={loading || summaryLoading}
        >
          <RefreshCw className={`h-4 w-4 ${loading || summaryLoading ? 'animate-spin' : ''}`} /> Refresh Wallet
        </Button>
      </div>

      {/* Stage 6: Server-Authoritative Withdrawal Eligibility & KYC Verification */}
      <WithdrawalEligibilityBanner eligibility={serverEligibility} loading={summaryLoading} />

      <CandidateKycVerificationCards
        profile={profile}
        panSummary={serverSummary?.pan || null}
        bankSummary={serverSummary?.bank || null}
        providerModes={serverSummary?.providerModes || null}
        policy={serverSummary?.policy || null}
        onUpdated={() => {
          loadServerSummary();
          if (onRefresh) onRefresh();
        }}
      />

      {/* 6 Required Wallet Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <KpiCard
          label="Total Approved Earnings"
          value={formatCurrency(metrics.totalApprovedEarnings)}
          subtitle="Lifetime approved work earnings"
          tone="navy"
          icon={IndianRupee}
        />
        <KpiCard
          label="Available Balance"
          value={formatCurrency(metrics.availableWalletBalance)}
          subtitle={`Min. ₹${MINIMUM_WITHDRAWAL_INR.toLocaleString('en-IN')} required to withdraw`}
          tone="sky"
          icon={Wallet}
        />
        <KpiCard
          label="Pending Earnings"
          value={formatCurrency(metrics.pendingEarnings)}
          subtitle="Awaiting final work approval"
          tone="orange"
          icon={Clock}
        />
        <KpiCard
          label="Total Withdrawal Amount"
          value={formatCurrency(metrics.totalAmountWithdrawn)}
          subtitle="Confirmed Paid transfers"
          tone="navy"
          icon={CheckCircle2}
        />
        <KpiCard
          label="Pending Withdrawal Amount"
          value={formatCurrency(metrics.pendingWithdrawalAmount)}
          subtitle="Requested / Under Review / Approved / Processing"
          tone="orange"
          icon={ArrowDownToLine}
        />
        <KpiCard
          label="Rejected Withdrawal Amount"
          value={formatCurrency(metrics.rejectedWithdrawalAmount)}
          subtitle="Historical rejected requests"
          tone="navy"
          icon={XCircle}
        />
      </div>

      {/* Request Withdrawal Card */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Request Withdrawal</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Minimum withdrawal: ₹{MINIMUM_WITHDRAWAL_INR.toLocaleString('en-IN')}. One active request at a time.
              </p>
            </div>
            <Badge variant="sky">Min ₹1,000</Badge>
          </div>

          {/* Payout Destination Box */}
          <div className="mt-4 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-[#16324F]">
                <Landmark className="h-4 w-4 text-[#159BD7]" /> Saved Bank Account
              </span>
              <button
                type="button"
                onClick={() => onNavigate('/candidate/profile')}
                className="font-semibold text-[#159BD7] hover:underline"
              >
                {payoutProfile?.bankReady ? 'Update in Profile' : 'Add Bank Details'}
              </button>
            </div>
            {payoutProfile?.bankReady ? (
              <div className="mt-2 space-y-0.5 text-[#64748B]">
                <div className="font-semibold text-[#16324F]">{payoutProfile.bankName}</div>
                <div>
                  Account: <span className="font-mono font-bold text-[#16324F]">{payoutProfile.maskedAccountNumber}</span> • IFSC: {payoutProfile.ifscCode}
                </div>
                <div>Holder: {payoutProfile.accountHolderName} ({payoutProfile.accountType})</div>
              </div>
            ) : (
              <p className="mt-2 text-amber-800">
                No bank account saved yet. Add your bank details in <strong>My Profile</strong> before submitting a withdrawal request.
              </p>
            )}
          </div>

          {hasPendingWithdrawal && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                You already have an active withdrawal request in progress. Duplicate requests are blocked until your current request is marked Paid or Rejected.
              </span>
            </div>
          )}

          {feedback && (
            <div
              role="status"
              className={`mt-4 flex items-start gap-2 rounded-xl border p-3 text-xs font-semibold ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <form onSubmit={handleSubmitWithdrawal} className="mt-4 space-y-4">
            <FormInput
              id="wd-amount"
              label="Withdrawal Amount (₹)"
              type="number"
              min={MINIMUM_WITHDRAWAL_INR}
              max={metrics.availableWalletBalance || undefined}
              step="1"
              required
              disabled={!canSubmitRequest || submitting}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder={`Minimum ₹${MINIMUM_WITHDRAWAL_INR}`}
            />
            {(() => {
              const gross = Number(amountInput);
              const tdsRate = Number(serverSummary?.policy?.tdsRatePercent ?? 2);
              if (!Number.isFinite(gross) || gross <= 0) {
                return (
                  <div className="rounded-xl border border-orange-200/70 bg-orange-50/60 px-3.5 py-2.5 text-[11px] font-medium text-[#9A4A10]">
                    Statutory <strong>{tdsRate}% TDS</strong> is deducted automatically on approved withdrawals (Verified PAN mandatory).
                  </div>
                );
              }
              const tdsAmt = Number(((gross * tdsRate) / 100).toFixed(2));
              const netAmt = Number((gross - tdsAmt).toFixed(2));
              return (
                <div className="rounded-xl border border-[#159BD7]/25 bg-[#F4FAFF] p-3.5 text-xs space-y-1.5">
                  <div className="flex justify-between text-[#475569]">
                    <span>Gross Withdrawal</span>
                    <span className="font-semibold text-[#16324F]">{formatCurrency(gross)}</span>
                  </div>
                  <div className="flex justify-between text-amber-800">
                    <span>Statutory TDS Deduction ({tdsRate}%)</span>
                    <span className="font-semibold">- {formatCurrency(tdsAmt)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#DCE7F3] pt-1.5 font-extrabold text-emerald-700">
                    <span>Estimated Net Credit to Bank</span>
                    <span>{formatCurrency(netAmt)}</span>
                  </div>
                </div>
              );
            })()}
            <FormInput
              id="wd-remarks"
              label="Remarks (Optional)"
              disabled={!canSubmitRequest || submitting}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional note for Finance team"
            />
            <Button
              type="submit"
              variant="cta"
              className="w-full"
              disabled={!canSubmitRequest || submitting}
            >
              <ArrowDownToLine className="h-4 w-4" />
              {submitting ? 'Submitting Request...' : 'Submit Withdrawal Request'}
            </Button>
          </form>

          <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-[11px] text-[#64748B]">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
            <span>
              <strong>Security &amp; Spark Notice:</strong> Your wallet balance is strictly read-only. Withdrawal requests are reviewed by authorized Finance / Super Admin and paid manually via bank transfer — automated payment gateway execution is not active on the Spark plan.
            </span>
          </div>
        </Card>

        {/* Withdrawal Requests History */}
        <Card className="lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Withdrawal Requests</h2>
              <p className="text-xs text-[#64748B]">
                Statuses: Requested → Under Review → Approved → Processing → Paid (or Rejected)
              </p>
            </div>
            <ShieldCheck className="h-5 w-5 text-[#159BD7]" />
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3 py-2.5">Request ID</th>
                  <th className="px-3 py-2.5">Requested On</th>
                  <th className="px-3 py-2.5">Amount</th>
                  <th className="px-3 py-2.5">Destination</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Reference / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {effectiveWithdrawals.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-8 text-center text-[#64748B]">
                      No withdrawal requests submitted yet.
                    </td>
                  </tr>
                ) : (
                  effectiveWithdrawals.map((wd) => (
                    <tr key={wd.id} className="hover:bg-[#F5F8FA]/60">
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] font-semibold text-[#16324F]">
                        {wd.id.slice(0, 14)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[#64748B]">
                        {(wd.requestedAt || wd.requestedAtIso) ? new Date(wd.requestedAt || wd.requestedAtIso).toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-display font-bold text-[#16324F]">
                        {formatCurrency(wd.amountInr)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-[#64748B]">
                        {wd.bankName ? `${wd.bankName} (${wd.maskedAccountNumber})` : wd.maskedAccountNumber || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge autoStatus>{wd.status}</Badge>
                      </td>
                      <td
                        className="max-w-[200px] truncate px-3 py-2.5 text-[#64748B]"
                        title={wd.payoutFailureReason || wd.rejectionReason || wd.paymentReference || wd.remarks || ''}
                      >
                        {wd.status === 'Failed'
                          ? `Payout Failed: ${wd.payoutFailureReason || 'Finance team is reconciling'}`
                          : wd.status === 'Rejected'
                            ? `Rejected: ${wd.rejectionReason || 'See Finance team'}`
                            : wd.paymentReference || wd.remarks || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Complete Immutable Wallet Transaction History */}
      <Card className="overflow-hidden p-0">
        <div className="border-b border-[#E5EAF0] px-5 py-4">
          <h2 className="font-display text-lg font-bold text-[#16324F]">Complete Wallet Transaction History</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Immutable record of approved work earnings, withdrawal requests, payouts, rejections, and authorized adjustments.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Transaction ID</th>
                <th className="px-4 py-3">Date &amp; Time</th>
                <th className="px-4 py-3">Transaction Type</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Reference / Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {walletTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    No wallet transactions recorded yet. Approved work earnings and withdrawal settlements will appear here automatically.
                  </td>
                </tr>
              ) : (
                walletTransactions.map((tx) => (
                  <tr key={tx.docId || tx.id} className="hover:bg-[#EAF7FF]/30">
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-[#16324F]">
                      {tx.id}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {tx.dateTime ? new Date(tx.dateTime).toLocaleString('en-IN') : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#16324F]">
                      {tx.type}
                    </td>
                    <td
                      className={`whitespace-nowrap px-4 py-3 font-display font-extrabold ${
                        Number(tx.amountInr) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {Number(tx.amountInr) >= 0 ? '+' : '-'}
                      {formatCurrency(Math.abs(Number(tx.amountInr || 0)))}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge autoStatus>{tx.status}</Badge>
                    </td>
                    <td className="max-w-[260px] truncate px-4 py-3 text-[#64748B]" title={tx.reference || tx.remarks}>
                      {tx.reference || tx.remarks || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
