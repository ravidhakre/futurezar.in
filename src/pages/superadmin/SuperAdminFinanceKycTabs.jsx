import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileText,
  KeyRound,
  Landmark,
  Loader2,
  Lock,
  RefreshCw,
  ScrollText,
  Settings2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormCheckbox, FormInput, FormSelect } from '../../components/common/FormControls';
import { callUpdateSystemConfig } from '../../services/hrAndAdminService';
import {
  fetchAdminBankQueue,
  fetchAdminFinanceAuditLogs,
  fetchAdminPanQueue,
  fetchAdminPayoutReconciliations,
  reviewAdminBankSubmission,
  reviewAdminPanSubmission,
  saveAdminKycApiConfig,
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
                          {item.linkedPanMasked && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px]">
                              <span className="font-mono text-[#475569]">PAN: {item.linkedPanMasked}</span>
                              {item.panNameMatched === true && (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-700">
                                  PAN Match ✓
                                </span>
                              )}
                              {item.panNameMatched === false && (
                                <span className="rounded bg-rose-50 px-1.5 py-0.5 font-bold text-rose-700">
                                  PAN Mismatch ✗
                                </span>
                              )}
                            </div>
                          )}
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
  const [requirePanNameMatch, setRequirePanNameMatch] = useState(overview?.policy?.requirePanNameMatchForBank ?? true);
  const [tdsRate, setTdsRate] = useState(String(overview?.policy?.tdsRatePercent ?? 2));
  const [minInr, setMinInr] = useState(String(overview?.policy?.minimumWithdrawalInr || 1000));
  const [payoutMode, setPayoutMode] = useState(overview?.policy?.defaultPayoutMode || 'IMPS');
  const [policyAuditReason, setPolicyAuditReason] = useState('');
  const [savedPolicyBaseline, setSavedPolicyBaseline] = useState({
    requirePan: overview?.policy?.requireVerifiedPanForWithdrawal ?? true,
    requirePanNameMatch: overview?.policy?.requirePanNameMatchForBank ?? true,
    tdsRate: String(overview?.policy?.tdsRatePercent ?? 2),
    minInr: String(overview?.policy?.minimumWithdrawalInr || 1000),
    payoutMode: overview?.policy?.defaultPayoutMode || 'IMPS',
  });

  const isPolicyDirty = useMemo(
    () =>
      requirePan !== savedPolicyBaseline.requirePan ||
      requirePanNameMatch !== savedPolicyBaseline.requirePanNameMatch ||
      String(tdsRate) !== String(savedPolicyBaseline.tdsRate) ||
      String(minInr) !== String(savedPolicyBaseline.minInr) ||
      payoutMode !== savedPolicyBaseline.payoutMode,
    [requirePan, requirePanNameMatch, tdsRate, minInr, payoutMode, savedPolicyBaseline]
  );

  // Super Admin PAN & Bank Verification API Config State (Write-Only Secrets)
  const [panApiForm, setPanApiForm] = useState({
    provider: overview?.providers?.pan?.provider || 'manual_review_only',
    apiBaseUrl: overview?.providers?.pan?.apiBaseUrl || '',
    apiKey: '',
    apiSecret: '',
    enabled: overview?.providers?.pan?.enabled ?? true,
  });
  const [bankApiForm, setBankApiForm] = useState({
    provider: overview?.providers?.bank?.provider || 'manual_review_only',
    apiBaseUrl: overview?.providers?.bank?.apiBaseUrl || '',
    apiKey: '',
    apiSecret: '',
    enabled: overview?.providers?.bank?.enabled ?? true,
  });
  const [savingApiTarget, setSavingApiTarget] = useState('');
  const [apiFeedback, setApiFeedback] = useState(null);

  useEffect(() => {
    if (overview?.policy) {
      const nextBaseline = {
        requirePan: Boolean(overview.policy.requireVerifiedPanForWithdrawal),
        requirePanNameMatch: overview.policy.requirePanNameMatchForBank !== false,
        tdsRate: String(overview.policy.tdsRatePercent ?? 2),
        minInr: String(overview.policy.minimumWithdrawalInr || 1000),
        payoutMode: overview.policy.defaultPayoutMode || 'IMPS',
      };
      setRequirePan(nextBaseline.requirePan);
      setRequirePanNameMatch(nextBaseline.requirePanNameMatch);
      setTdsRate(nextBaseline.tdsRate);
      setMinInr(nextBaseline.minInr);
      setPayoutMode(nextBaseline.payoutMode);
      setSavedPolicyBaseline(nextBaseline);
    }
    if (overview?.providers?.pan) {
      setPanApiForm((prev) => ({
        ...prev,
        provider: overview.providers.pan.provider || 'manual_review_only',
        apiBaseUrl: overview.providers.pan.apiBaseUrl || '',
        enabled: overview.providers.pan.enabled ?? true,
      }));
    }
    if (overview?.providers?.bank) {
      setBankApiForm((prev) => ({
        ...prev,
        provider: overview.providers.bank.provider || 'manual_review_only',
        apiBaseUrl: overview.providers.bank.apiBaseUrl || '',
        enabled: overview.providers.bank.enabled ?? true,
      }));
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
    if (!isPolicyDirty) {
      if (onNotify) onNotify('No finance policy changes to save.');
      return;
    }
    const cleanReason = policyAuditReason.trim();
    if (cleanReason.length < 5) {
      if (onNotify) onNotify('Audit Change Reason (min 5 characters) is mandatory when updating Finance policy.');
      return;
    }
    setSavingPolicy(true);
    try {
      const nextMin = Math.max(1000, Number(minInr || 1000));
      const nextTds = Math.max(0, Math.min(30, Number(tdsRate || 0)));
      await updateCandidateFinancePolicy({
        requireVerifiedPanForWithdrawal: requirePan,
        requirePanNameMatchForBank: requirePanNameMatch,
        tdsRatePercent: nextTds,
        minimumWithdrawalInr: nextMin,
        defaultPayoutMode: payoutMode,
        auditReason: cleanReason,
      });
      // Sync Minimum Withdrawal + mandatory audit record (actor, timestamp, previous, new, reason)
      await callUpdateSystemConfig({
        configId: 'platform_policy',
        reason: cleanReason,
        previousSettings: {
          minWithdrawalInr: Number(savedPolicyBaseline.minInr) || 1000,
          tdsRatePercent: Number(savedPolicyBaseline.tdsRate) || 2,
          defaultPayoutMode: savedPolicyBaseline.payoutMode,
        },
        settings: {
          minWithdrawalInr: nextMin,
        },
      }).catch(() => {});
      setSavedPolicyBaseline({
        requirePan,
        requirePanNameMatch,
        tdsRate: String(nextTds),
        minInr: String(nextMin),
        payoutMode,
      });
      setPolicyAuditReason('');
      if (onNotify) onNotify('Candidate finance & withdrawal policy saved with audit log.');
      if (onRefreshOverview) onRefreshOverview();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to save policy.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveKycApi = async (target, e) => {
    e.preventDefault();
    const draft = target === 'pan' ? panApiForm : bankApiForm;
    setSavingApiTarget(target);
    setApiFeedback(null);
    try {
      const res = await saveAdminKycApiConfig({
        target,
        provider: draft.provider,
        apiBaseUrl: draft.apiBaseUrl.trim(),
        apiKey: draft.apiKey.trim(),
        apiSecret: draft.apiSecret.trim(),
        enabled: draft.enabled,
      });
      if (target === 'pan') {
        setPanApiForm((prev) => ({ ...prev, apiKey: '', apiSecret: '' }));
      } else {
        setBankApiForm((prev) => ({ ...prev, apiKey: '', apiSecret: '' }));
      }
      setApiFeedback({ type: 'success', text: res.message || `${target.toUpperCase()} API saved securely.` });
      if (onNotify) onNotify(res.message || `${target.toUpperCase()} verification API updated.`);
      if (onRefreshOverview) onRefreshOverview();
    } catch (err) {
      setApiFeedback({ type: 'error', text: err?.message || `Unable to save ${target.toUpperCase()} API configuration.` });
    } finally {
      setSavingApiTarget('');
    }
  };

  const handleClearKycApi = async (target) => {
    setSavingApiTarget(`clear_${target}`);
    setApiFeedback(null);
    try {
      const res = await saveAdminKycApiConfig({ target, clearCredentials: true });
      if (target === 'pan') {
        setPanApiForm({ provider: 'manual_review_only', apiBaseUrl: '', apiKey: '', apiSecret: '', enabled: false });
      } else {
        setBankApiForm({ provider: 'manual_review_only', apiBaseUrl: '', apiKey: '', apiSecret: '', enabled: false });
      }
      setApiFeedback({ type: 'success', text: res.message || `${target.toUpperCase()} API credentials cleared.` });
      if (onRefreshOverview) onRefreshOverview();
    } catch (err) {
      setApiFeedback({ type: 'error', text: err?.message || 'Unable to clear API credentials.' });
    } finally {
      setSavingApiTarget('');
    }
  };

  const providers = overview?.providers || {};
  const isSuperAdmin = overview?.actorCapabilities?.isSuperAdmin !== false && overview?.actorCapabilities?.effectiveRole === 'super_admin';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex items-center gap-2">
            <Settings2 className="h-5 w-5 text-[#159BD7]" />
            <h2 className="font-display text-base font-bold text-[#16324F]">Candidate Withdrawal &amp; TDS Policy</h2>
          </div>
          <form onSubmit={handleSavePolicy} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormInput
                label="Minimum Withdrawal (₹ — Floor ₹1,000)"
                type="number"
                min={1000}
                value={minInr}
                onChange={(e) => setMinInr(e.target.value)}
              />
              <FormInput
                label="Statutory TDS Rate (%)"
                type="number"
                min={0}
                max={30}
                step="0.5"
                value={tdsRate}
                onChange={(e) => setTdsRate(e.target.value)}
              />
            </div>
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
              label="Mandatory: Require Verified PAN before withdrawal (for 2% TDS compliance)"
            />
            <FormCheckbox
              id="policy-require-pan-bank-match"
              checked={requirePanNameMatch}
              onChange={(e) => setRequirePanNameMatch(e.target.checked)}
              label="Verify Bank Account holder name against Verified PAN number & name"
            />
            {isPolicyDirty && (
              <div className="space-y-3 rounded-xl border border-[#159BD7]/25 bg-[#F4FAFF] p-3">
                <FormInput
                  label="Audit Change Reason (Mandatory)"
                  required
                  value={policyAuditReason}
                  onChange={(e) => setPolicyAuditReason(e.target.value)}
                  placeholder="Enter reason for updating withdrawal / finance policy (min 5 chars)..."
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" size="sm" variant="primary" disabled={savingPolicy}>
                    {savingPolicy ? 'Saving...' : 'Save Finance Policy'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setRequirePan(savedPolicyBaseline.requirePan);
                      setRequirePanNameMatch(savedPolicyBaseline.requirePanNameMatch);
                      setTdsRate(savedPolicyBaseline.tdsRate);
                      setMinInr(savedPolicyBaseline.minInr);
                      setPayoutMode(savedPolicyBaseline.payoutMode);
                      setPolicyAuditReason('');
                    }}
                  >
                    Discard Changes
                  </Button>
                </div>
              </div>
            )}
          </form>
        </Card>

        <Card>
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-[#FF8A35]" />
            <h2 className="font-display text-base font-bold text-[#16324F]">Live Verification &amp; Payout Status</h2>
          </div>
          <div className="mt-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div>
                <div className="font-bold text-[#16324F]">PAN Verification Adapter</div>
                <div className="text-[#64748B]">
                  Provider: <strong>{providers.pan?.provider || 'manual_review_only'}</strong>
                  {providers.pan?.apiKeyMasked ? ` • Key: ${providers.pan.apiKeyMasked}` : ''}
                </div>
              </div>
              <Badge variant={providers.pan?.configured ? 'success' : 'warning'}>
                {providers.pan?.configured ? 'API Active' : 'Manual Review'}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div>
                <div className="font-bold text-[#16324F]">Bank Verification Adapter (PAN-Linked)</div>
                <div className="text-[#64748B]">
                  Provider: <strong>{providers.bank?.provider || 'manual_review_only'}</strong>
                  {providers.bank?.apiKeyMasked ? ` • Key: ${providers.bank.apiKeyMasked}` : ''}
                </div>
              </div>
              <Badge variant={providers.bank?.configured ? 'success' : 'warning'}>
                {providers.bank?.configured ? 'API Active' : 'Manual Review'}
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

      {/* Super Admin PAN & Bank Verification API Key Setup (AES-256-GCM Encrypted Server-Side) */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[#16324F]">
                PAN &amp; Bank Verification API Configuration (Super Admin Only)
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Enter your PAN Verification API and Bank Verification API credentials here. Keys are encrypted with AES-256-GCM inside the Cloudflare Worker and are never exposed back to browsers.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700">
            <Lock className="h-3 w-3" /> Encrypted Server-Side
          </span>
        </div>

        {apiFeedback && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
              apiFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {apiFeedback.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
            <span>{apiFeedback.text}</span>
          </div>
        )}

        {!isSuperAdmin ? (
          <p className="mt-4 text-xs text-[#64748B]">
            Only Root Super Admin can view or update PAN &amp; Bank Verification API credentials.
          </p>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* PAN Verification API Form */}
            <form
              onSubmit={(e) => handleSaveKycApi('pan', e)}
              className="space-y-3.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-[#16324F]">
                  <FileText className="h-4 w-4 text-[#FF8A35]" /> PAN Verification API
                </div>
                <Badge variant={providers.pan?.configured ? 'success' : 'neutral'}>
                  {providers.pan?.configured ? 'Active' : 'Not Active'}
                </Badge>
              </div>
              <FormSelect
                label="PAN API Provider"
                options={[
                  { value: 'manual_review_only', label: 'Manual Review Only (No API)' },
                  { value: 'cashfree_verification', label: 'Cashfree Verification Suite (PAN)' },
                  { value: 'surepass', label: 'Surepass PAN API' },
                  { value: 'signzy', label: 'Signzy PAN API' },
                  { value: 'custom_http', label: 'Custom HTTPS PAN Verification API' },
                ]}
                value={panApiForm.provider}
                onChange={(e) => setPanApiForm((prev) => ({ ...prev, provider: e.target.value }))}
              />
              <FormInput
                label="API Endpoint URL (Optional — Required for Custom API)"
                value={panApiForm.apiBaseUrl}
                onChange={(e) => setPanApiForm((prev) => ({ ...prev, apiBaseUrl: e.target.value }))}
                placeholder="https://api.provider.com/verification/pan"
              />
              <FormInput
                label={`API Key / Client ID ${providers.pan?.apiKeyMasked ? `(Saved: ${providers.pan.apiKeyMasked})` : ''}`}
                type="password"
                value={panApiForm.apiKey}
                onChange={(e) => setPanApiForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                placeholder={providers.pan?.apiKeyMasked ? 'Leave blank to keep existing key' : 'Enter PAN API Key / Client ID'}
              />
              <FormInput
                label={`API Secret / Client Secret ${providers.pan?.hasApiSecret ? '(Encrypted Secret Saved)' : ''}`}
                type="password"
                value={panApiForm.apiSecret}
                onChange={(e) => setPanApiForm((prev) => ({ ...prev, apiSecret: e.target.value }))}
                placeholder={providers.pan?.hasApiSecret ? 'Leave blank to keep existing secret' : 'Enter API Secret (optional for Surepass)'}
              />
              <FormCheckbox
                id="pan-api-enabled"
                checked={panApiForm.enabled}
                onChange={(e) => setPanApiForm((prev) => ({ ...prev, enabled: e.target.checked }))}
                label="Enable automated PAN API verification"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button type="submit" size="sm" variant="cta" disabled={savingApiTarget === 'pan'}>
                  {savingApiTarget === 'pan' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save PAN API
                </Button>
                {providers.pan?.source === 'admin_panel' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingApiTarget === 'clear_pan'}
                    onClick={() => handleClearKycApi('pan')}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear Keys
                  </Button>
                )}
              </div>
            </form>

            {/* Bank Verification API Form */}
            <form
              onSubmit={(e) => handleSaveKycApi('bank', e)}
              className="space-y-3.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-[#16324F]">
                  <Landmark className="h-4 w-4 text-[#159BD7]" /> Bank Verification API (PAN-Matched)
                </div>
                <Badge variant={providers.bank?.configured ? 'success' : 'neutral'}>
                  {providers.bank?.configured ? 'Active' : 'Not Active'}
                </Badge>
              </div>
              <FormSelect
                label="Bank Verification Provider"
                options={[
                  { value: 'manual_review_only', label: 'Manual Review Only (No API)' },
                  { value: 'cashfree_verification', label: 'Cashfree Bank Account Verification' },
                  { value: 'razorpayx_fav', label: 'RazorpayX Fund Account Validation' },
                  { value: 'surepass', label: 'Surepass Bank Verification API' },
                  { value: 'custom_http', label: 'Custom HTTPS Bank Verification API' },
                ]}
                value={bankApiForm.provider}
                onChange={(e) => setBankApiForm((prev) => ({ ...prev, provider: e.target.value }))}
              />
              <FormInput
                label="API Endpoint URL (Optional — Required for Custom API)"
                value={bankApiForm.apiBaseUrl}
                onChange={(e) => setBankApiForm((prev) => ({ ...prev, apiBaseUrl: e.target.value }))}
                placeholder="https://api.provider.com/verification/bank-account"
              />
              <FormInput
                label={`API Key / Client ID ${providers.bank?.apiKeyMasked ? `(Saved: ${providers.bank.apiKeyMasked})` : ''}`}
                type="password"
                value={bankApiForm.apiKey}
                onChange={(e) => setBankApiForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                placeholder={providers.bank?.apiKeyMasked ? 'Leave blank to keep existing key' : 'Enter Bank API Key / Client ID'}
              />
              <FormInput
                label={`API Secret / Client Secret ${providers.bank?.hasApiSecret ? '(Encrypted Secret Saved)' : ''}`}
                type="password"
                value={bankApiForm.apiSecret}
                onChange={(e) => setBankApiForm((prev) => ({ ...prev, apiSecret: e.target.value }))}
                placeholder={providers.bank?.hasApiSecret ? 'Leave blank to keep existing secret' : 'Enter API Secret (optional for Surepass)'}
              />
              <FormCheckbox
                id="bank-api-enabled"
                checked={bankApiForm.enabled}
                onChange={(e) => setBankApiForm((prev) => ({ ...prev, enabled: e.target.checked }))}
                label="Enable automated Bank Verification API"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button type="submit" size="sm" variant="primary" disabled={savingApiTarget === 'bank'}>
                  {savingApiTarget === 'bank' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save Bank API
                </Button>
                {providers.bank?.source === 'admin_panel' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingApiTarget === 'clear_bank'}
                    onClick={() => handleClearKycApi('bank')}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear Keys
                  </Button>
                )}
              </div>
            </form>
          </div>
        )}
      </Card>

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
