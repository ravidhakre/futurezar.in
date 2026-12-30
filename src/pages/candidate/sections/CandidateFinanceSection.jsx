import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  Clock,
  IndianRupee,
  Lock,
  Wallet,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import DataTable from '../../../components/common/DataTable';
import { BrandAreaChart } from '../../../components/charts/DashboardCharts';
import { FormInput } from '../../../components/common/FormControls';
import LockedFeatureBanner from './LockedFeatureBanner';
import CandidateReconciliationSummaryCard from '../../../components/candidate/CandidateReconciliationSummaryCard';
import { submitWithdrawalRequestIntent } from '../../../services/candidateService';
import { callRequestCandidateWithdrawal } from '../../../services/walletService';
import { formatCurrency } from '../../../utils/formatters';

export function CandidateEarningsSection({
  metrics,
  reconciliationSummary = null,
  earningsChart,
  weeklyReports,
  permissions,
  onNavigate,
}) {
  if (!permissions.canViewFinances) {
    return (
      <LockedFeatureBanner
        title="My Earnings Locked"
        reason="Project earnings accrue strictly on QA-approved work hours once your account enters Work Active."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Work Active"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">My Earnings</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Read-only summary of approved and pending earnings derived exclusively from verified QA records.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="Lifetime Approved Earnings" value={formatCurrency(metrics.lifetimeApprovedEarnings)} subtitle="Read-only verified total" tone="sky" icon={IndianRupee} />
        <KpiCard label="Pending Earnings" value={formatCurrency(metrics.pendingEarnings)} subtitle={`${metrics.pendingWorkHours} hrs awaiting QA`} tone="orange" icon={Clock} />
        <KpiCard label="Current Rate (Read-Only)" value={metrics.hourlyRateLabel.split(' ')[0]} subtitle="Controlled by project terms" tone="navy" icon={Lock} />
      </div>

      <CandidateReconciliationSummaryCard summary={reconciliationSummary} showLiveData />

      <Card>
        <h2 className="font-display text-base font-bold text-[#16324F]">Earnings Trend (Read-Only)</h2>
        <div className="mt-4">
          <BrandAreaChart
            data={earningsChart}
            xKey="week"
            height={260}
            series={[
              { key: 'approved', label: 'Approved Earnings (₹)', color: '#159BD7' },
              { key: 'pending', label: 'Pending QA (₹)', color: '#FF8A35' },
            ]}
          />
        </div>
      </Card>

      <DataTable
        columns={[
          { key: 'week', label: 'Billing Week' },
          { key: 'approvedHours', label: 'Approved Hrs', render: (r) => `${r.approvedHours}h` },
          { key: 'qaAvg', label: 'QA Average' },
          { key: 'earned', label: 'Approved Earnings', render: (r) => <span className="font-bold">{formatCurrency(r.earned)}</span> },
          { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
        ]}
        data={weeklyReports}
        searchableKeys={['week', 'status']}
      />
    </div>
  );
}

export function CandidateWalletSection({
  metrics,
  reconciliationSummary = null,
  dailyPaymentLedger = [],
  walletLedger,
  permissions,
  onNavigate,
}) {
  if (!permissions.canViewFinances) {
    return (
      <LockedFeatureBanner
        title="Candidate Wallet Locked"
        reason="Your read-only wallet and ledger activate once you complete training and begin approved work."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Work Active"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Wallet &amp; Ledger</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Strictly read-only ledger maintained by FutureZar backend finance services. Balances cannot be edited from the browser.
          </p>
        </div>
        {permissions.canRequestWithdrawal && (
          <Button variant="cta" size="sm" onClick={() => onNavigate('/candidate/withdrawals')}>
            <ArrowDownToLine className="h-4 w-4" /> Request Withdrawal
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="Available Wallet Balance" value={formatCurrency(metrics.availableWalletBalance)} subtitle="Eligible for withdrawal request" tone="emerald" icon={Wallet} />
        <KpiCard label="Pending Earnings" value={formatCurrency(metrics.pendingEarnings)} subtitle="Credits upon QA sign-off" tone="orange" icon={Clock} />
        <KpiCard label="Ledger Integrity" value="Read-Only" subtitle="Server-side append-only ledger" tone="navy" icon={Lock} />
      </div>

      <CandidateReconciliationSummaryCard summary={reconciliationSummary} showLiveData />

      {dailyPaymentLedger.length > 0 && (
        <div className="space-y-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#16324F]">
              Daily Payment Ledger (Provisional Advances)
            </h2>
            <p className="text-xs text-[#64748B]">
              Immutable next-day daily payments recorded as advances against Final Approved Earnings.
            </p>
          </div>
          <DataTable
            columns={[
              { key: 'workDate', label: 'Work Date' },
              { key: 'sourceBatchId', label: 'Source Batch' },
              { key: 'provisionalHours', label: 'Provisional Hrs', render: (r) => `${r.provisionalHours}h` },
              {
                key: 'applicableHourlyRate',
                label: 'Rate Snapshot',
                render: (r) => `₹${r.applicableHourlyRate}/hr`,
              },
              {
                key: 'provisionalPayableAmount',
                label: 'Advance Paid',
                render: (r) => <span className="font-bold text-[#16324F]">{formatCurrency(r.provisionalPayableAmount)}</span>,
              },
              { key: 'paymentReference', label: 'Reference', render: (r) => r.paymentReference || 'Pending' },
              { key: 'paidAt', label: 'Timestamp', render: (r) => r.paidAt || '—' },
              { key: 'paymentStatus', label: 'Status', render: (r) => <Badge autoStatus>{r.paymentStatus}</Badge> },
            ]}
            data={dailyPaymentLedger}
            searchableKeys={['workDate', 'sourceBatchId', 'paymentReference', 'paymentStatus']}
          />
        </div>
      )}

      <DataTable
        columns={[
          { key: 'id', label: 'Ledger ID' },
          { key: 'date', label: 'Date' },
          { key: 'type', label: 'Type', render: (r) => <Badge variant={r.type === 'Credit' ? 'success' : 'orange'}>{r.type}</Badge> },
          { key: 'description', label: 'Description' },
          {
            key: 'amount',
            label: 'Amount',
            render: (r) => (
              <span className={`font-bold ${r.amount >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                {r.amount >= 0 ? '+' : ''}
                {formatCurrency(r.amount)}
              </span>
            ),
          },
          { key: 'balanceAfter', label: 'Balance After', render: (r) => formatCurrency(r.balanceAfter) },
          { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
        ]}
        data={walletLedger}
        searchableKeys={['id', 'description', 'type']}
        filterKey="type"
        filterLabel="All Entries"
      />
    </div>
  );
}

export function CandidateWithdrawalsSection({
  metrics,
  bankUpi,
  withdrawalRequests,
  permissions,
  isDemoActive,
  onAddWithdrawalRequest,
  onNavigate,
}) {
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [busy, setBusy] = useState(false);

  if (!permissions.canViewFinances) {
    return (
      <LockedFeatureBanner
        title="Withdrawal Requests Locked"
        reason="Withdrawal requests require an active account with verified KYC, verified Bank/UPI details, and approved wallet balance."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Work Active"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setBusy(true);
    try {
      if (isDemoActive) {
        const res = await submitWithdrawalRequestIntent({
          amount,
          availableBalance: metrics.availableWalletBalance,
          kycApproved: permissions.meta.kycStatus === 'Approved',
          isDemoMode: true,
        });
        onAddWithdrawalRequest(res.request);
        setAmount('');
        setSuccessMsg(
          `Demo withdrawal request ${res.request.id} (${formatCurrency(res.request.amount)}) logged locally. No real payment or wallet mutation occurred.`
        );
      } else {
        const res = await callRequestCandidateWithdrawal({
          amountInr: Number(amount),
          idempotencyKey: `wd_${Date.now()}`,
        });
        onAddWithdrawalRequest(res);
        setAmount('');
        setSuccessMsg(
          `Withdrawal request ${res.withdrawalId} (${formatCurrency(res.amountInr)}) submitted and held atomically for finance review.`
        );
      }
    } catch (err) {
      setError(err?.message || 'Unable to submit withdrawal request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Withdrawal Requests</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Submit payout requests to your verified Bank/UPI account. Wallet deductions occur only on the backend after approval.
        </p>
      </div>

      {permissions.canRequestWithdrawal ? (
        <Card className="max-w-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">New Withdrawal Request</h2>
              <p className="text-xs text-[#64748B]">
                Destination: {bankUpi.bankName} ({bankUpi.maskedAccountNumber}) • Minimum ₹1,000
              </p>
            </div>
            <Badge variant="sky">Available: {formatCurrency(metrics.availableWalletBalance)}</Badge>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <FormInput
              label="Withdrawal Amount (₹)"
              type="number"
              min="1000"
              max={metrics.availableWalletBalance}
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Enter amount (min ₹1,000)"
            />
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
              </div>
            )}
            {successMsg && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> <span>{successMsg}</span>
              </div>
            )}
            <Button type="submit" variant="cta" disabled={busy}>
              <ArrowDownToLine className="h-4 w-4" />
              {busy ? 'Submitting...' : 'Submit Withdrawal Request'}
            </Button>
          </form>
        </Card>
      ) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
          Withdrawal requests are paused while your status is <strong>{permissions.lifecycleState}</strong>.
        </div>
      )}

      <DataTable
        columns={[
          { key: 'id', label: 'Request ID' },
          { key: 'requestedOn', label: 'Requested On' },
          { key: 'amount', label: 'Amount', render: (r) => <span className="font-bold">{formatCurrency(r.amount)}</span> },
          { key: 'destination', label: 'Payout Account' },
          { key: 'reference', label: 'Reference' },
          { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
        ]}
        data={withdrawalRequests}
        searchableKeys={['id', 'destination', 'reference', 'status']}
      />
    </div>
  );
}
