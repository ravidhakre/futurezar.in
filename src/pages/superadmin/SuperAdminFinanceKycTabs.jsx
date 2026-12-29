import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileText,
  Landmark,
  Loader2,
  RefreshCw,
  ScrollText,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormCheckbox, FormInput, FormSelect } from '../../components/common/FormControls';
import {
  fetchAdminBankQueue,
  fetchAdminFinanceAuditLogs,
  fetchAdminPanQueue,
  fetchAdminPayoutReconciliations,
  reviewAdminBankSubmission,
  reviewAdminPanSubmission,
  updateCandidateFinancePolicy,
} from '../../services/candidateFinanceService';

const KYC_FILTER_OPTIONS = [
  'ALL',
  'Pending',
  'UnderReview',
  'Verified',
  'Rejected',
  'ResubmissionRequired',
  'VerificationFailed',
];

function statusTone(status) {
  if (status === 'Verified' || status === 'Resolved') return 'success';
  if (status === 'UnderReview' || status === 'Pending' || status === 'Open') return 'warning';
  if (status === 'Rejected' || status === 'ResubmissionRequired' || status === 'VerificationFailed') return 'danger';
  return 'neutral';
}

export function AdminKycQueueTab({ kind = 'pan', canViewSensitiveKyc = false, onOpenSensitiveReveal, onNotify }) {
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reviewModal, setReviewModal] = useState(null);
  const [actionType, setActionType] = useState('approve');
  const [reason, setReason] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadQueue = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const fn = kind === 'pan' ? fetchAdminPanQueue : fetchAdminBankQueue;
      const res = await fn({ status, search, page, pageSize: 20 });
      setItems(res.items || []);
      setPagination(res.pagination || { page: 1, pageSize: 20, total: 0, totalPages: 1 });
    } catch (err) {
      setError(err?.message || `Unable to load ${kind.toUpperCase()} verification queue.`);
    } finally {
      setLoading(false);
    }
  }, [kind, status, search]);

  useEffect(() => {
    loadQueue(1);
  }, [loadQueue]);

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    if (!reviewModal) return;
    setSubmitting(true);
    try {
      const fn = kind === 'pan' ? reviewAdminPanSubmission : reviewAdminBankSubmission;
      await fn(reviewModal.candidateUid, { action: actionType, reason, internalNote });
      setReviewModal(null);
      setReason('');
      setInternalNote('');
      if (onNotify) onNotify(`${kind.toUpperCase()} status updated for ${reviewModal.candidateName || reviewModal.candidateUid}.`);
      loadQueue(pagination.page);
    } catch (err) {
      setError(err?.message || 'Unable to update verification status.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-[#16324F]">
            {kind === 'pan' ? <FileText className="h-4 w-4 text-[#FF8A35]" /> : <Landmark className="h-4 w-4 text-[#159BD7]" />}
            {kind === 'pan' ? 'PAN Verification Queue (Masked View)' : 'Bank Account Verification Queue (Masked View)'}
          </div>
          <Button size="sm" variant="outline" onClick={() => loadQueue(pagination.page)} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            placeholder={kind === 'pan' ? 'Search name, email, masked PAN...' : 'Search name, bank, IFSC, masked account...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none sm:col-span-2"
          />
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          >
            {KYC_FILTER_OPTIONS.map((st) => (
              <option key={st} value={st}>{st === 'ALL' ? 'All KYC Statuses' : st}</option>
            ))}
          </select>
        </div>
        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Candidate</th>
                <th className="px-4 py-3">{kind === 'pan' ? 'Masked PAN & Holder' : 'Masked Bank & IFSC'}</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Submitted</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    {loading ? 'Loading verification queue...' : `No ${kind.toUpperCase()} verification submissions found.`}
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.candidateUid} className="hover:bg-[#F5F8FA]/60">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#16324F]">{item.candidateName || item.candidateUid}</div>
                      <div className="text-[11px] text-[#64748B]">{item.candidateEmail || item.candidateUid}</div>
                    </td>
                    <td className="px-4 py-3">
                      {kind === 'pan' ? (
                        <>
                          <div className="font-mono font-bold text-[#16324F]">{item.panMasked || '—'}</div>
                          <div className="text-[11px] text-[#64748B]">{item.holderName || '—'}</div>
                        </>
                      ) : (
                        <>
                          <div className="font-bold text-[#16324F]">{item.bankName || '—'}</div>
                          <div className="font-mono text-[11px] text-[#64748B]">
                            {item.maskedAccountNumber || '—'} • {item.ifscCode}
                          </div>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#64748B]">{item.verificationMode || 'MANUAL_REVIEW'}</td>
                    <td className="px-4 py-3">
                      <Badge variant={statusTone(item.status)}>{item.status}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {item.submittedAtIso ? new Date(item.submittedAtIso).toLocaleString('en-IN') : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {canViewSensitiveKyc && onOpenSensitiveReveal && (
                          <button
                            type="button"
                            onClick={() => onOpenSensitiveReveal({ candidateUid: item.candidateUid, candidateName: item.candidateName || item.candidateUid })}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#EAF7FF]"
                          >
                            <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Audited Reveal
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setReviewModal(item);
                            setActionType('approve');
                            setReason('');
                            setInternalNote(item.internalNotes || '');
                          }}
                          className="rounded-lg bg-[#16324F] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#159BD7]"
                        >
                          Review
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5EAF0] px-4 py-3 text-xs text-[#64748B]">
            <span>Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={pagination.page <= 1} onClick={() => loadQueue(pagination.page - 1)}>Prev</Button>
              <Button size="sm" variant="outline" disabled={pagination.page >= pagination.totalPages} onClick={() => loadQueue(pagination.page + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>

      <Modal
        isOpen={Boolean(reviewModal)}
        onClose={() => setReviewModal(null)}
        title={`Review ${kind.toUpperCase()} Verification`}
        subtitle={reviewModal ? `${reviewModal.candidateName || reviewModal.candidateUid}` : ''}
      >
        <form onSubmit={handleReviewSubmit} className="space-y-4">
          <FormSelect
            label="Decision"
            options={[
              { value: 'approve', label: 'Approve (Mark Verified)' },
              { value: 'request_resubmission', label: 'Request Resubmission' },
              { value: 'reject', label: 'Reject Verification' },
              { value: 'mark_under_review', label: 'Keep Under Review' },
            ]}
            value={actionType}
            onChange={(e) => setActionType(e.target.value)}
          />
          {['reject', 'request_resubmission'].includes(actionType) && (
            <FormInput
              label="Candidate-Visible Reason (Mandatory)"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Clear reason for rejection or correction..."
            />
          )}
          <FormInput
            label="Internal Finance Review Note (Admin Only)"
            value={internalNote}
            onChange={(e) => setInternalNote(e.target.value)}
            placeholder="Optional internal verification reference"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setReviewModal(null)}>Cancel</Button>
            <Button type="submit" size="sm" variant="cta" disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Save Decision
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminReconciliationAndPolicyTab({ overview, onRefreshOverview, onNotify }) {
  const [recs, setRecs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [requirePan, setRequirePan] = useState(overview?.policy?.requireVerifiedPanForWithdrawal ?? true);
  const [minInr, setMinInr] = useState(String(overview?.policy?.minimumWithdrawalInr || 1000));
  const [payoutMode, setPayoutMode] = useState(overview?.policy?.defaultPayoutMode || 'IMPS');

  useEffect(() => {
    if (overview?.policy) {
      setRequirePan(Boolean(overview.policy.requireVerifiedPanForWithdrawal));
      setMinInr(String(overview.policy.minimumWithdrawalInr || 1000));
      setPayoutMode(overview.policy.defaultPayoutMode || 'IMPS');
    }
  }, [overview]);

  const loadRecs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminPayoutReconciliations();
      setRecs(res.items || []);
    } catch {
      // ignore if worker unavailable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRecs();
  }, [loadRecs]);

  const handleSavePolicy = async (e) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      await updateCandidateFinancePolicy({
        requireVerifiedPanForWithdrawal: requirePan,
        minimumWithdrawalInr: Math.max(1000, Number(minInr || 1000)),
        defaultPayoutMode: payoutMode,
      });
      if (onNotify) onNotify('Candidate finance policy updated.');
      if (onRefreshOverview) onRefreshOverview();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to save policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const providers = overview?.providers || {};

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-[#159BD7]" />
            <h2 className="font-display text-base font-bold text-[#16324F]">Candidate Withdrawal Policy</h2>
          </div>
          <form onSubmit={handleSavePolicy} className="mt-4 space-y-3">
            <FormInput
              label="Minimum Withdrawal Amount (₹ — Floor ₹1,000)"
              type="number"
              min={1000}
              value={minInr}
              onChange={(e) => setMinInr(e.target.value)}
            />
            <FormSelect
              label="Default Payout Transfer Mode"
              options={['IMPS', 'NEFT', 'RTGS', 'UPI']}
              value={payoutMode}
              onChange={(e) => setPayoutMode(e.target.value)}
            />
            <FormCheckbox
              id="policy-require-pan"
              checked={requirePan}
              onChange={(e) => setRequirePan(e.target.checked)}
              label="Require Verified PAN before candidate withdrawal eligibility"
            />
            <Button type="submit" size="sm" variant="primary" disabled={savingPolicy}>
              {savingPolicy ? 'Saving...' : 'Save Policy'}
            </Button>
          </form>
        </Card>

        <Card>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-[#FF8A35]" />
            <h2 className="font-display text-base font-bold text-[#16324F]">Provider Configuration Status (Non-Secret)</h2>
          </div>
          <div className="mt-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div>
                <div className="font-bold text-[#16324F]">PAN Verification Adapter</div>
                <div className="text-[#64748B]">Provider: {providers.pan?.provider || 'manual_review_only'}</div>
              </div>
              <Badge variant={providers.pan?.configured ? 'success' : 'warning'}>
                {providers.pan?.configured ? 'Configured' : 'Manual Review'}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div>
                <div className="font-bold text-[#16324F]">Bank Verification Adapter</div>
                <div className="text-[#64748B]">Provider: {providers.bank?.provider || 'manual_review_only'}</div>
              </div>
              <Badge variant={providers.bank?.configured ? 'success' : 'warning'}>
                {providers.bank?.configured ? 'Configured' : 'Manual Review'}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div>
                <div className="font-bold text-[#16324F]">Candidate Payout Adapter (RazorpayX / Cashfree / PayU)</div>
                <div className="text-[#64748B]">
                  Provider: {providers.payout?.provider || 'unconfigured'} • Mode: {providers.payout?.mode || 'sandbox'}
                </div>
              </div>
              <Badge variant={providers.payout?.configured ? 'success' : 'warning'}>
                {providers.payout?.configured ? 'Configured' : 'Manual UTR Only'}
              </Badge>
            </div>
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-[#E5EAF0] px-5 py-4">
          <h3 className="font-display text-base font-bold text-[#16324F]">Payout Reconciliation &amp; Failure Queue</h3>
          <Button size="sm" variant="outline" onClick={loadRecs} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Record ID</th>
                <th className="px-4 py-3">Withdrawal</th>
                <th className="px-4 py-3">Issue Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {recs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                    No payout reconciliation discrepancies recorded.
                  </td>
                </tr>
              ) : (
                recs.map((r) => (
                  <tr key={r.reconciliationId || r.id}>
                    <td className="px-4 py-3 font-mono font-semibold text-[#16324F]">{r.reconciliationId || r.id}</td>
                    <td className="px-4 py-3 font-mono text-[#64748B]">{r.withdrawalId || '—'}</td>
                    <td className="px-4 py-3 font-bold text-rose-700">{r.issueType}</td>
                    <td className="px-4 py-3"><Badge variant={statusTone(r.status)}>{r.status}</Badge></td>
                    <td className="max-w-xs truncate px-4 py-3 text-[#64748B]" title={r.details}>{r.details}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {r.createdAtIso ? new Date(r.createdAtIso).toLocaleString('en-IN') : '—'}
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

export function AdminServerAuditLogsCard() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAdminFinanceAuditLogs();
      setLogs(res.items || []);
    } catch {
      // ignore if worker unavailable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ScrollText className="h-5 w-5 text-[#159BD7]" />
          <h2 className="font-display text-base font-bold text-[#16324F]">
            Server-Authoritative Finance &amp; KYC Audit Trail (Redacted)
          </h2>
        </div>
        <Button size="sm" variant="outline" onClick={loadLogs} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>
      <div className="mt-4 space-y-2">
        {logs.length === 0 ? (
          <p className="text-xs text-[#64748B]">No server-side candidate finance audit entries yet.</p>
        ) : (
          logs.map((log) => (
            <div key={log.logId || log.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs sm:flex-row sm:items-center">
              <div>
                <div className="font-bold text-[#16324F]">{log.action}</div>
                <div className="mt-0.5 text-[#64748B]">
                  {log.summary} • Actor: {log.actorEmail || log.actorUid} ({log.actorRole})
                </div>
              </div>
              <span className="shrink-0 text-[#64748B]">
                {log.createdAtIso ? new Date(log.createdAtIso).toLocaleString('en-IN') : '—'}
              </span>
            </div>
          ))
        )}
      </div>
    </Card>
  );
}
