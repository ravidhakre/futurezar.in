import React, { useEffect, useState } from 'react';
import {
  Download,
  Eye,
  IndianRupee,
  Landmark,
  Lock,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormInput, FormTextarea } from '../../components/common/FormControls';
import {
  callGetAdminBankReviewQueue,
  callGetAdminCandidateBankVerificationDetail,
  callReviewCandidateBankSubmission,
} from '../../services/bankService';
import {
  callGetAdminFinanceSummary,
  callReviewCandidateWithdrawal,
} from '../../services/walletService';
import { formatCurrency } from '../../utils/formatters';
import { useAuth } from '../../context/AuthContext';

export default function AdminFinancePanel({ onNotify }) {
  const { user, role } = useAuth();
  const isAdminLive = Boolean(user && ['admin', 'super_admin'].includes(role || ''));

  const [withdrawals, setWithdrawals] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'WD-DEMO-901',
            candidateId: 'FZ-CAN-000014',
            candidateName: 'Aarav Sharma',
            amountInr: 4500,
            maskedDestination: 'HDFC Bank (XXXXXXXX7842)',
            status: 'REQUESTED',
            requestedAt: '2026-12-10',
            paymentReference: '—',
          },
          {
            id: 'WD-DEMO-902',
            candidateId: 'FZ-CAN-000027',
            candidateName: 'Meera Nair',
            amountInr: 6200,
            maskedDestination: 'SBI (XXXXXXXX4419)',
            status: 'APPROVED',
            requestedAt: '2026-12-09',
            paymentReference: '—',
          },
        ]
      : []
  );

  const [bankQueue, setBankQueue] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'BANK-SUB-301',
            candidateId: 'FZ-CAN-000014',
            accountHolderName: 'Aarav Sharma',
            bankName: 'HDFC Bank',
            maskedAccountNumber: 'XXXXXXXX7842',
            ifscCode: 'HDFC0001042',
            maskedUpiId: 'aa***@okhdfcbank',
            submissionStatus: 'UNDER_REVIEW',
            manualReviewStatus: 'UNDER_REVIEW',
            externalBankVerificationStatus: 'NOT_INITIATED',
          },
        ]
      : []
  );

  const [receivables, setReceivables] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'RCV-KVR-202612',
            sourceCompany: 'KVR Robotics',
            period: '2026-12-01 to 2026-12-07',
            receivableInr: 285000,
            candidatePayableInr: 196500,
            status: 'INVOICED_PENDING',
          },
        ]
      : []
  );

  useEffect(() => {
    if (!isAdminLive) return;
    let active = true;
    Promise.all([
      callGetAdminFinanceSummary().catch(() => null),
      callGetAdminBankReviewQueue().catch(() => null),
    ]).then(([finRes, bankRes]) => {
      if (!active) return;
      if (finRes?.ok) {
        if (Array.isArray(finRes.withdrawals) && finRes.withdrawals.length > 0) {
          setWithdrawals(
            finRes.withdrawals.map((w) => ({
              id: w.withdrawalId || w.id,
              candidateId: w.candidateId || w.candidateUid,
              candidateName: w.candidateId || w.candidateUid,
              amountInr: w.amountInr ?? 0,
              maskedDestination: 'Verified Bank Vault (Masked)',
              status: w.status || 'REQUESTED',
              requestedAt: w.requestedAt || '—',
              paymentReference: w.paymentReference || '—',
            }))
          );
        }
        if (Array.isArray(finRes.companyReceivables) && finRes.companyReceivables.length > 0) {
          setReceivables(
            finRes.companyReceivables.map((r) => ({
              id: r.receivableId || r.id,
              sourceCompany: r.sourceCompany || 'Corporate Client',
              period: `${r.reportingPeriodStart || ''} to ${r.reportingPeriodEnd || ''}`,
              receivableInr: r.receivableAmountInr ?? 0,
              candidatePayableInr: Math.round(Number(r.candidatePayableAmountPaise || 0)) / 100,
              status: r.status || 'INVOICED_PENDING',
            }))
          );
        }
      }
      if (bankRes?.ok && Array.isArray(bankRes.submissions) && bankRes.submissions.length > 0) {
        setBankQueue(bankRes.submissions);
      }
    });
    return () => {
      active = false;
    };
  }, [isAdminLive]);

  // Transient audited bank detail state (NEVER stored in localStorage/sessionStorage!)
  const [revealTarget, setRevealTarget] = useState(null);
  const [revealReason, setRevealReason] = useState('');
  const [revealedDetail, setRevealedDetail] = useState(null);
  const [revealError, setRevealError] = useState('');
  const [busy, setBusy] = useState(false);

  const closeRevealModal = () => {
    setRevealTarget(null);
    setRevealReason('');
    setRevealedDetail(null);
    setRevealError('');
  };

  const handleAuditedReveal = async (e) => {
    e.preventDefault();
    if (revealReason.trim().length < 10) {
      setRevealError('Mandatory business justification (min 10 characters) is required for audit logging.');
      return;
    }
    setBusy(true);
    setRevealError('');
    try {
      if (isAdminLive) {
        const res = await callGetAdminCandidateBankVerificationDetail({
          submissionId: revealTarget.id,
          reason: revealReason.trim(),
        });
        setRevealedDetail(res);
      } else {
        setRevealError(
          'Live Admin/Super Admin Firebase authentication + KMS configuration is required to decrypt sensitive bank details. Masked queue never exposes raw account numbers.'
        );
      }
    } catch (err) {
      setRevealError(err?.message || 'Unable to access sensitive bank detail.');
    } finally {
      setBusy(false);
    }
  };

  const handleBankDecision = async (row, action) => {
    const reason =
      action === 'VERIFY'
        ? 'Manual Admin verification confirmed bank holder details.'
        : 'Resubmission requested to verify IFSC branch details.';
    setBusy(true);
    try {
      if (isAdminLive) {
        await callReviewCandidateBankSubmission({ submissionId: row.id, action, reason });
      }
      const next = action === 'VERIFY' ? 'VERIFIED' : 'RESUBMISSION_REQUIRED';
      setBankQueue((prev) =>
        prev.map((b) =>
          b.id === row.id ? { ...b, submissionStatus: next, manualReviewStatus: next } : b
        )
      );
      onNotify?.(`Bank submission ${row.id} marked ${next} (manual review only; external verification remains separate).`);
    } catch (err) {
      onNotify?.(err?.message || 'Bank review action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawalDecision = async (row, nextStatus) => {
    setBusy(true);
    try {
      const ref = nextStatus === 'PAID' ? `LEDGER-REF-${Date.now().toString().slice(-6)}` : null;
      if (isAdminLive) {
        await callReviewCandidateWithdrawal({
          withdrawalId: row.id,
          nextStatus,
          reason: `Finance Admin transitioned withdrawal to ${nextStatus}.`,
          paymentReference: ref,
        });
      }
      setWithdrawals((prev) =>
        prev.map((w) =>
          w.id === row.id
            ? { ...w, status: nextStatus, paymentReference: ref || w.paymentReference }
            : w
        )
      );
      onNotify?.(`Withdrawal ${row.id} transitioned to ${nextStatus} (ledger recorded; no real money moved).`);
    } catch (err) {
      onNotify?.(err?.message || 'Withdrawal transition failed.');
    } finally {
      setBusy(false);
    }
  };

  const exportFinanceCsv = () => {
    const header = 'WithdrawalID,CandidateID,CandidateName,AmountINR,Destination,Status,Reference';
    const body = withdrawals
      .map(
        (w) =>
          `${w.id},${w.candidateId},"${w.candidateName}",${w.amountInr},"${w.maskedDestination}",${w.status},${w.paymentReference}`
      )
      .join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `futurezar_finance_withdrawals_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            Finance, Wallet, Withdrawals &amp; Bank Verification
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Integer-paise server ledger • Separate Company Receivables &amp; Candidate Payables • Audited Bank Review Queue (masked by default).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={exportFinanceCsv}>
          <Download className="h-4 w-4" /> Export Finance CSV
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Company Receivables" value={formatCurrency(285000)} subtitle="Separate corporate ledger" tone="navy" icon={Landmark} />
        <KpiCard label="Candidate Payables" value={formatCurrency(196500)} subtitle="Final approved net payable" tone="sky" icon={Wallet} />
        <KpiCard
          label="Pending Withdrawals"
          value={withdrawals.filter((w) => w.status === 'REQUESTED' || w.status === 'APPROVED').length}
          subtitle="Min ₹1,000 • Atomic hold"
          tone="orange"
          icon={IndianRupee}
        />
        <KpiCard
          label="Bank Reviews Queued"
          value={bankQueue.filter((b) => b.submissionStatus === 'UNDER_REVIEW').length}
          subtitle="Masked queue + KMS audit detail"
          tone="emerald"
          icon={ShieldCheck}
        />
      </div>

      {/* Withdrawal Approval Queue */}
      <div className="space-y-3">
        <h2 className="font-display text-lg font-bold text-[#16324F]">Candidate Withdrawal Requests</h2>
        <DataTable
          columns={[
            { key: 'id', label: 'Request ID' },
            { key: 'candidateName', label: 'Candidate', render: (r) => <span className="font-semibold text-[#16324F]">{r.candidateName} ({r.candidateId})</span> },
            { key: 'amountInr', label: 'Amount', render: (r) => <span className="font-bold">{formatCurrency(r.amountInr)}</span> },
            { key: 'maskedDestination', label: 'Destination (Masked)' },
            { key: 'paymentReference', label: 'Ledger Ref' },
            { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            {
              key: 'actions',
              label: 'Finance Actions',
              align: 'right',
              render: (r) => (
                <div className="inline-flex flex-wrap justify-end gap-1.5">
                  {r.status === 'REQUESTED' && (
                    <>
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => handleWithdrawalDecision(r, 'APPROVED')}>
                        Approve
                      </Button>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => handleWithdrawalDecision(r, 'REJECTED')}>
                        Reject
                      </Button>
                    </>
                  )}
                  {r.status === 'APPROVED' && (
                    <Button size="sm" variant="cta" disabled={busy} onClick={() => handleWithdrawalDecision(r, 'PAID')}>
                      Record Paid Ref
                    </Button>
                  )}
                  {(r.status === 'PAID' || r.status === 'REJECTED') && (
                    <span className="text-xs text-[#64748B]">Settled</span>
                  )}
                </div>
              ),
            },
          ]}
          data={withdrawals}
          searchableKeys={['id', 'candidateName', 'candidateId', 'status']}
          filterKey="status"
        />
      </div>

      {/* Masked Bank Review Queue */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#16324F]">
              Bank / UPI Verification Queue (Permanently Masked)
            </h2>
            <p className="text-xs text-[#64748B]">
              Full account numbers never appear in list queues. Use Audited Reveal to log <code className="rounded bg-[#F5F8FA] px-1">BANK_SENSITIVE_DETAIL_ACCESSED</code> before KMS decryption.
            </p>
          </div>
          <Badge variant="navy"><Lock className="mr-1 inline h-3 w-3" /> Admin / Super Admin Only</Badge>
        </div>
        <DataTable
          columns={[
            { key: 'id', label: 'Submission ID' },
            { key: 'accountHolderName', label: 'Account Holder', render: (r) => <span className="font-semibold text-[#16324F]">{r.accountHolderName}</span> },
            { key: 'bankName', label: 'Bank / IFSC', render: (r) => `${r.bankName} (${r.ifscCode})` },
            { key: 'maskedAccountNumber', label: 'Account (Masked)' },
            { key: 'maskedUpiId', label: 'UPI (Masked)' },
            { key: 'submissionStatus', label: 'Manual Status', render: (r) => <Badge autoStatus>{r.submissionStatus}</Badge> },
            {
              key: 'actions',
              label: 'Review',
              align: 'right',
              render: (r) => (
                <div className="inline-flex flex-wrap justify-end gap-1.5">
                  {r.submissionStatus === 'UNDER_REVIEW' && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => setRevealTarget(r)}>
                        <Eye className="h-3.5 w-3.5" /> Audited Reveal
                      </Button>
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => handleBankDecision(r, 'VERIFY')}>
                        Verify
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleBankDecision(r, 'REQUEST_RESUBMISSION')}>
                        Resubmit
                      </Button>
                    </>
                  )}
                  {r.submissionStatus !== 'UNDER_REVIEW' && (
                    <span className="text-xs text-[#64748B]">Reviewed</span>
                  )}
                </div>
              ),
            },
          ]}
          data={bankQueue}
          searchableKeys={['id', 'accountHolderName', 'bankName', 'ifscCode']}
        />
      </div>

      {/* Separate Company Receivables Ledger */}
      <div className="space-y-3">
        <h2 className="font-display text-lg font-bold text-[#16324F]">Company Receivables Ledger (Separate from Candidate Wallet)</h2>
        <DataTable
          columns={[
            { key: 'id', label: 'Receivable ID' },
            { key: 'sourceCompany', label: 'Corporate Client' },
            { key: 'period', label: 'Billing Period' },
            { key: 'receivableInr', label: 'Company Receivable', render: (r) => <span className="font-bold text-[#16324F]">{formatCurrency(r.receivableInr)}</span> },
            { key: 'candidatePayableInr', label: 'Candidate Payable', render: (r) => formatCurrency(r.candidatePayableInr) },
            { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
          ]}
          data={receivables}
        />
      </div>

      {/* Audited Sensitive Bank Detail Modal */}
      <Modal
        isOpen={Boolean(revealTarget)}
        onClose={closeRevealModal}
        title="Audited Bank Verification Detail"
        subtitle={revealTarget ? `Submission ${revealTarget.id} • Persists immutable audit_logs BEFORE decryption` : ''}
      >
        {!revealedDetail ? (
          <form onSubmit={handleAuditedReveal} className="space-y-4">
            <FormTextarea
              label="Mandatory Business Reason (min 10 chars)"
              required
              rows={3}
              value={revealReason}
              onChange={(e) => setRevealReason(e.target.value)}
              placeholder="e.g., Manual verification of account holder name and account number against onboarding packet."
            />
            {revealError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {revealError}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={closeRevealModal}>Cancel</Button>
              <Button type="submit" variant="cta" disabled={busy}>
                <Lock className="h-4 w-4" /> Log Audit &amp; Decrypt Detail
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Audit Log ID: <strong>{revealedDetail.auditLogId}</strong> • Transient display only; cleared immediately when closed.
            </div>
            <div className="grid grid-cols-1 gap-2 rounded-2xl bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div><span className="text-xs text-[#64748B]">Account Holder</span><div className="font-bold text-[#16324F]">{revealedDetail.accountHolderName}</div></div>
              <div><span className="text-xs text-[#64748B]">Bank / IFSC</span><div className="font-bold text-[#16324F]">{revealedDetail.bankName} / {revealedDetail.ifscCode}</div></div>
              <div><span className="text-xs text-[#64748B]">Account Number</span><div className="font-mono font-bold text-[#16324F]">{revealedDetail.accountNumber}</div></div>
              <div><span className="text-xs text-[#64748B]">UPI ID</span><div className="font-mono font-bold text-[#16324F]">{revealedDetail.upiId || 'Not provided'}</div></div>
            </div>
            <div className="flex justify-end">
              <Button variant="primary" onClick={closeRevealModal}>Close &amp; Clear Memory</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
