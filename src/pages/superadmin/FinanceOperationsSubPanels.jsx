import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  Info,
  Landmark,
  Lock,
  Plus,
  Receipt,
  Scale,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import { formatCurrency } from '../../utils/formatters';
import { updateCandidateFinancePolicy } from '../../services/candidateFinanceService';
import { saveAdminPaymentNonSecretSettings } from '../../services/paymentsAndEntitlementsService';
import {
  exportFinanceRowsToCsv,
  recordFinanceAdjustment,
} from '../../services/financeOperationsService';

function StatusBadge({ status }) {
  const s = String(status || '').toUpperCase();
  const cls =
    ['PAID', 'COMPLETED', 'MATCHED', 'MANUALLY_RECONCILED', 'VERIFIED', 'POSTED', 'ACTIVE'].includes(s)
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : ['UNMATCHED', 'FAILED', 'REJECTED', 'DISPUTED', 'DISPUTED_OPEN'].includes(s)
        ? 'bg-rose-100 text-rose-700 border-rose-200'
        : ['APPROVED', 'PROCESSING', 'UNDER REVIEW', 'PENDING_SETTLEMENT', 'REQUESTED', 'PENDING'].includes(s)
          ? 'bg-amber-100 text-amber-800 border-amber-200'
          : 'bg-slate-100 text-slate-600 border-slate-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>
      {String(status || 'UNKNOWN').replace(/_/g, ' ')}
    </span>
  );
}

// ============================================================================
// SECTION 2: TAX & TDS MANAGEMENT
// ============================================================================
export function FinanceTaxTdsPanel({
  tax = {},
  policy = {},
  adjustments = [],
  canEditTaxPolicy = false,
  canRecordAdjustment = false,
  backendConfigured = true,
  onRefresh,
  onNotify,
}) {
  const [subView, setSubView] = useState('register'); // register | candidate | pan | fy | certificates | config | adjustments
  const [fyFilter, setFyFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  // Configurable Tax Policy (dirty-only Audit Change Reason!)
  const [tdsRate, setTdsRate] = useState(String(policy.tdsRatePercent ?? 2));
  const [minWithdrawal, setMinWithdrawal] = useState(String(policy.minimumWithdrawalInr ?? 1000));
  const [requirePan, setRequirePan] = useState(policy.requireVerifiedPanForWithdrawal !== false);
  const [requirePanMatch, setRequirePanMatch] = useState(policy.requirePanNameMatchForBank !== false);
  const [payoutMode, setPayoutMode] = useState(policy.defaultPayoutMode || 'IMPS');
  const [auditReason, setAuditReason] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Tax Adjustment modal state
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjForm, setAdjForm] = useState({ referenceId: '', amountInr: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const isPolicyDirty =
    String(tdsRate) !== String(policy.tdsRatePercent ?? 2) ||
    String(minWithdrawal) !== String(policy.minimumWithdrawalInr ?? 1000) ||
    requirePan !== (policy.requireVerifiedPanForWithdrawal !== false) ||
    requirePanMatch !== (policy.requirePanNameMatchForBank !== false) ||
    payoutMode !== (policy.defaultPayoutMode || 'IMPS');

  const tdsRegister = tax.tdsRegister || [];
  const candidateWise = tax.candidateWiseTds || [];
  const fySummary = tax.financialYearSummary || [];
  const taxAdjustments = adjustments.filter((a) => a.adjustmentType === 'TAX_TDS_ADJUSTMENT');

  const financialYears = useMemo(
    () => Array.from(new Set(tdsRegister.map((r) => r.financialYear).filter(Boolean))),
    [tdsRegister]
  );

  const filteredRegister = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tdsRegister.filter((r) => {
      if (fyFilter !== 'ALL' && r.financialYear !== fyFilter) return false;
      if (q && !`${r.candidateName} ${r.panMasked} ${r.withdrawalId} ${r.paymentReference}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tdsRegister, fyFilter, search]);

  const handleSaveTaxPolicy = async (e) => {
    e.preventDefault();
    if (auditReason.trim().length < 5) {
      setFeedback({ type: 'error', text: 'Please enter an Audit Change Reason (minimum 5 characters).' });
      return;
    }
    setSavingPolicy(true);
    setFeedback(null);
    try {
      await updateCandidateFinancePolicy({
        tdsRatePercent: Number(tdsRate),
        minimumWithdrawalInr: Number(minWithdrawal),
        requireVerifiedPanForWithdrawal: requirePan,
        requirePanNameMatchForBank: requirePanMatch,
        defaultPayoutMode: payoutMode,
        auditReason: auditReason.trim(),
      });
      setAuditReason('');
      setFeedback({ type: 'success', text: 'Configurable tax & payout policy updated and audit-logged.' });
      onNotify?.('Tax & TDS configuration saved.');
      await onRefresh?.();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save tax configuration.' });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCreateTaxAdjustment = async (e) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await recordFinanceAdjustment({
        adjustmentType: 'TAX_TDS_ADJUSTMENT',
        referenceId: adjForm.referenceId,
        amountInr: Number(adjForm.amountInr || 0),
        matchStatus: 'ADJUSTMENT_RECORDED',
        reason: adjForm.reason,
      });
      setAdjOpen(false);
      setAdjForm({ referenceId: '', amountInr: '', reason: '' });
      setFeedback({ type: 'success', text: 'Audited tax adjustment recorded.' });
      onNotify?.('Tax adjustment recorded.');
      await onRefresh?.();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save tax adjustment.' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportTdsCsv = () => {
    exportFinanceRowsToCsv(
      `futurezar-tds-register-${fyFilter === 'ALL' ? 'all-fy' : fyFilter}.csv`,
      [
        { key: 'withdrawalId', label: 'Withdrawal ID' },
        { key: 'candidateName', label: 'Candidate' },
        { key: 'panMasked', label: 'Masked PAN' },
        { key: 'financialYear', label: 'Financial Year' },
        { key: 'grossAmountInr', label: 'Gross INR' },
        { key: 'tdsRatePercent', label: 'Applied TDS %' },
        { key: 'tdsAmountInr', label: 'TDS Deducted INR' },
        { key: 'netPayableInr', label: 'Net Payable INR' },
        { key: 'paymentReference', label: 'Payment Ref' },
        { key: 'status', label: 'Status' },
      ],
      filteredRegister
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">Tax &amp; TDS Management</h2>
          <p className="text-xs text-[#64748B]">
            Configurable TDS rules calculated strictly from verified payout transactions. Current configured rule: <strong>{policy.tdsRatePercent ?? 2}% TDS</strong> (editable by Super Admin; never hardcoded universally).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={handleExportTdsCsv} disabled={filteredRegister.length === 0}>
            <Download className="h-3.5 w-3.5" /> Export TDS CSV
          </Button>
          {canRecordAdjustment && (
            <Button size="sm" variant="primary" disabled={!backendConfigured} onClick={() => setAdjOpen((s) => !s)}>
              <Plus className="h-3.5 w-3.5" /> Record Tax Adjustment
            </Button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'register', label: `TDS Deduction Register (${tdsRegister.length})` },
          { id: 'candidate', label: `Candidate-wise TDS (${candidateWise.length})` },
          { id: 'pan', label: 'PAN-linked Tax Records' },
          { id: 'fy', label: `FY-wise Reports (${fySummary.length})` },
          { id: 'certificates', label: 'TDS Statements & Certificates' },
          { id: 'config', label: 'Tax Configuration' },
          { id: 'adjustments', label: `Tax Adjustment History (${taxAdjustments.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubView(t.id)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
              subView === t.id
                ? 'border-[#16324F] bg-[#16324F] text-white'
                : 'border-[#E5EAF0] bg-white text-[#475569]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {adjOpen && (
        <Card className="border-sky-200">
          <form onSubmit={handleCreateTaxAdjustment} className="space-y-3">
            <div className="text-xs font-extrabold uppercase text-[#16324F]">Record Audited Tax / TDS Adjustment</div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <input
                type="text"
                required
                placeholder="Withdrawal / Transaction ID *"
                value={adjForm.referenceId}
                onChange={(e) => setAdjForm({ ...adjForm, referenceId: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
              />
              <input
                type="number"
                step="0.01"
                required
                placeholder="Adjustment Amount (INR) *"
                value={adjForm.amountInr}
                onChange={(e) => setAdjForm({ ...adjForm, amountInr: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
              />
              <input
                type="text"
                required
                minLength={10}
                placeholder="Mandatory audit reason (min 10 chars) *"
                value={adjForm.reason}
                onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setAdjOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm" variant="cta" disabled={busy}>Save Tax Adjustment</Button>
            </div>
          </form>
        </Card>
      )}

      {(subView === 'register' || subView === 'pan') && (
        <Card className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="relative md:col-span-8">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search candidate, masked PAN, withdrawal ID, or UTR..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-xs"
              />
            </div>
            <select
              value={fyFilter}
              onChange={(e) => setFyFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold md:col-span-4"
            >
              <option value="ALL">All Financial Years</option>
              {financialYears.map((fy) => (
                <option key={fy} value={fy}>{fy}</option>
              ))}
            </select>
          </div>
          {filteredRegister.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No TDS deduction records match this filter.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                    <th className="px-3 py-2">Candidate &amp; Masked PAN</th>
                    <th className="px-3 py-2">FY</th>
                    <th className="px-3 py-2">Gross</th>
                    <th className="px-3 py-2">TDS Rate / Deducted</th>
                    <th className="px-3 py-2">Net Payable</th>
                    <th className="px-3 py-2">Ref &amp; Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filteredRegister.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-[#16324F]">{r.candidateName}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">
                          PAN: {r.panMasked} ({r.panStatus})
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-[#16324F]">{r.financialYear}</td>
                      <td className="px-3 py-2.5 font-semibold">{formatCurrency(r.grossAmountInr)}</td>
                      <td className="px-3 py-2.5 text-amber-800 font-bold">
                        {r.tdsRatePercent}% • {formatCurrency(r.tdsAmountInr)}
                      </td>
                      <td className="px-3 py-2.5 font-bold text-emerald-700">{formatCurrency(r.netPayableInr)}</td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={r.status} />
                        <div className="mt-0.5 font-mono text-[10px] text-[#64748B]">{r.paymentReference}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {subView === 'candidate' && (
        <Card>
          {candidateWise.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No candidate-wise TDS totals recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                    <th className="px-3 py-2">Candidate</th>
                    <th className="px-3 py-2">Masked PAN</th>
                    <th className="px-3 py-2">Payouts</th>
                    <th className="px-3 py-2">Total Gross</th>
                    <th className="px-3 py-2">Total TDS</th>
                    <th className="px-3 py-2">Total Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {candidateWise.map((c) => (
                    <tr key={c.candidateUid || c.candidateName}>
                      <td className="px-3 py-2.5 font-bold text-[#16324F]">{c.candidateName}</td>
                      <td className="px-3 py-2.5 font-mono text-[#64748B]">{c.panMasked} ({c.panStatus})</td>
                      <td className="px-3 py-2.5">{c.transactionCount}</td>
                      <td className="px-3 py-2.5 font-semibold">{formatCurrency(c.totalGrossInr)}</td>
                      <td className="px-3 py-2.5 font-bold text-amber-800">{formatCurrency(c.totalTdsInr)}</td>
                      <td className="px-3 py-2.5 font-bold text-emerald-700">{formatCurrency(c.totalNetInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {subView === 'fy' && (
        <Card>
          {fySummary.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No financial year TDS summaries yet.</div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {fySummary.map((fy) => (
                <div key={fy.financialYear} className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
                  <div className="font-display text-base font-extrabold text-[#16324F]">{fy.financialYear}</div>
                  <div className="mt-2 space-y-1 text-xs text-[#475569]">
                    <div>Records: <strong>{fy.recordsCount}</strong></div>
                    <div>Gross Payouts: <strong>{formatCurrency(fy.totalGrossInr)}</strong></div>
                    <div>Total TDS Calculated: <strong className="text-amber-800">{formatCurrency(fy.totalTdsInr)}</strong></div>
                    <div>Settled (Paid) TDS: <strong className="text-emerald-700">{formatCurrency(fy.paidTdsInr)}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {subView === 'certificates' && (
        <Card>
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <div className="font-bold">Statutory TDS Filing &amp; Form 16A Certificates: Not Configured</div>
              <p className="mt-1 leading-relaxed">
                FutureZar calculates and logs TDS deductions from verified payout transactions and lets you export structured TDS registers (CSV) by Financial Year. Official statutory TDS return filing (26Q / TRACES) and signed Form 16A certificate generation are not automated in-app and must be completed via your authorized tax filing portal. No simulated tax certificates are generated here.
              </p>
            </div>
          </div>
        </Card>
      )}

      {subView === 'config' && (
        <Card>
          <div className="flex items-center gap-2 font-display text-base font-extrabold text-[#16324F]">
            <Settings2 className="h-4 w-4 text-[#159BD7]" /> Configurable Tax &amp; Payout Rules
          </div>
          <p className="mt-1 text-xs text-[#64748B]">
            Tax rules are centrally configurable and audit-logged. Only Super Admin may modify active rules.
          </p>
          <form onSubmit={handleSaveTaxPolicy} className="mt-4 max-w-3xl space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Applicable TDS Rate (%)</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  step="0.1"
                  disabled={!canEditTaxPolicy}
                  value={tdsRate}
                  onChange={(e) => setTdsRate(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Minimum Withdrawal (₹)</label>
                <input
                  type="number"
                  min={100}
                  disabled={!canEditTaxPolicy}
                  value={minWithdrawal}
                  onChange={(e) => setMinWithdrawal(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Default Payout Mode</label>
                <select
                  disabled={!canEditTaxPolicy}
                  value={payoutMode}
                  onChange={(e) => setPayoutMode(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                >
                  <option value="IMPS">IMPS</option>
                  <option value="NEFT">NEFT</option>
                  <option value="UPI">UPI</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-xs">
              <label className="flex items-center gap-2 font-semibold text-[#16324F]">
                <input
                  type="checkbox"
                  disabled={!canEditTaxPolicy}
                  checked={requirePan}
                  onChange={(e) => setRequirePan(e.target.checked)}
                />
                Require verified PAN before payout
              </label>
              <label className="flex items-center gap-2 font-semibold text-[#16324F]">
                <input
                  type="checkbox"
                  disabled={!canEditTaxPolicy}
                  checked={requirePanMatch}
                  onChange={(e) => setRequirePanMatch(e.target.checked)}
                />
                Require PAN holder name match on bank account
              </label>
            </div>
            {canEditTaxPolicy && isPolicyDirty && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                <label className="block text-xs font-bold text-[#16324F]">
                  Audit Change Reason (Mandatory) *
                </label>
                <input
                  type="text"
                  required
                  value={auditReason}
                  onChange={(e) => setAuditReason(e.target.value)}
                  placeholder="Explain the statutory or business reason for changing tax/payout rules..."
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs"
                />
                <Button type="submit" size="sm" variant="cta" disabled={savingPolicy}>
                  {savingPolicy ? 'Saving...' : 'Save Tax Configuration (Audited)'}
                </Button>
              </div>
            )}
          </form>
        </Card>
      )}

      {subView === 'adjustments' && (
        <Card>
          {taxAdjustments.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No tax adjustments recorded yet.</div>
          ) : (
            <div className="divide-y divide-[#E5EAF0]">
              {taxAdjustments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <div className="font-bold text-[#16324F]">Ref: {a.referenceId} • {formatCurrency(a.amountInr)}</div>
                    <div className="text-[#475569]">{a.reason}</div>
                    <div className="text-[11px] text-[#64748B]">By {a.actorEmail}</div>
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {a.createdAtIso ? new Date(a.createdAtIso).toLocaleString('en-IN') : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

// ============================================================================
// SECTION 3: FINANCIAL RECONCILIATION CENTER
// ============================================================================
export function FinanceReconciliationPanel({
  reconciliations = [],
  adjustments = [],
  canRecordAdjustment = false,
  backendConfigured = true,
  onRefresh,
  onNotify,
}) {
  const [catTab, setCatTab] = useState('ALL');
  const [search, setSearch] = useState('');
  const [modalRow, setModalRow] = useState(null);
  const [adjForm, setAdjForm] = useState({ externalReference: '', matchStatus: 'MATCHED_CONFIRMED', reason: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reconciliations.filter((r) => {
      if (catTab === 'UNMATCHED' && r.matchStatus !== 'UNMATCHED') return false;
      if (catTab === 'BANK' && r.category !== 'BANK_RECONCILIATION') return false;
      if (catTab === 'GATEWAY' && r.category !== 'GATEWAY_RECONCILIATION') return false;
      if (catTab === 'PAYOUT' && r.sourceType !== 'CANDIDATE_PAYOUT' && r.sourceType !== 'PAYOUT_EXCEPTION') return false;
      if (catTab === 'CLIENT' && r.sourceType !== 'CLIENT_PAYMENT') return false;
      if (q && !`${r.referenceId} ${r.externalReference || ''} ${r.partyName} ${r.issueDetail}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [reconciliations, catTab, search]);

  const recAdjustments = adjustments.filter((a) => a.adjustmentType !== 'TAX_TDS_ADJUSTMENT');

  const handleRecordAdjustment = async (e) => {
    e.preventDefault();
    if (!modalRow) return;
    setBusy(true);
    setErr('');
    try {
      await recordFinanceAdjustment({
        adjustmentType: modalRow.category || 'BANK_RECONCILIATION',
        referenceId: modalRow.referenceId,
        externalReference: adjForm.externalReference || modalRow.externalReference || '',
        amountInr: modalRow.amountInr,
        matchStatus: adjForm.matchStatus,
        reason: adjForm.reason,
      });
      setModalRow(null);
      setAdjForm({ externalReference: '', matchStatus: 'MATCHED_CONFIRMED', reason: '' });
      onNotify?.('Reconciliation decision recorded and audited.');
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to record reconciliation adjustment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">Financial Reconciliation Center</h2>
          <p className="text-xs text-[#64748B]">
            Reference, amount, date, and status matching across Bank Transfers, Payment Gateway, Candidate Payouts, and Client Payments. Unmatched items are never auto-reconciled.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={filtered.length === 0}
          onClick={() =>
            exportFinanceRowsToCsv(
              'futurezar-reconciliation-report.csv',
              [
                { key: 'referenceId', label: 'Source Ref' },
                { key: 'externalReference', label: 'External / UTR / Gateway Ref' },
                { key: 'partyName', label: 'Party' },
                { key: 'sourceType', label: 'Type' },
                { key: 'amountInr', label: 'Amount INR' },
                { key: 'sourceStatus', label: 'Source Status' },
                { key: 'matchStatus', label: 'Reconciliation Status' },
                { key: 'issueDetail', label: 'Detail' },
              ],
              filtered
            )
          }
        >
          <Download className="h-3.5 w-3.5" /> Export Reconciliation Report
        </Button>
      </div>

      {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">{err}</div>}

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'ALL', label: `All (${reconciliations.length})` },
          { id: 'UNMATCHED', label: `Unmatched (${reconciliations.filter((r) => r.matchStatus === 'UNMATCHED').length})` },
          { id: 'BANK', label: 'Bank Reconciliation' },
          { id: 'GATEWAY', label: 'Payment Gateway' },
          { id: 'PAYOUT', label: 'Candidate Payouts' },
          { id: 'CLIENT', label: 'Client Payments' },
          { id: 'HISTORY', label: `Reconciliation History (${recAdjustments.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setCatTab(t.id)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
              catTab === t.id
                ? 'border-[#16324F] bg-[#16324F] text-white'
                : 'border-[#E5EAF0] bg-white text-[#475569]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {catTab === 'HISTORY' ? (
        <Card>
          {recAdjustments.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No manual reconciliation adjustments recorded yet.</div>
          ) : (
            <div className="divide-y divide-[#E5EAF0]">
              {recAdjustments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <div className="font-bold text-[#16324F]">
                      {a.adjustmentType.replace(/_/g, ' ')} • Ref: {a.referenceId} ({formatCurrency(a.amountInr)})
                    </div>
                    <div className="text-[#475569]">{a.reason}</div>
                    <div className="text-[11px] text-[#64748B]">By {a.actorEmail}</div>
                  </div>
                  <div className="text-right">
                    <StatusBadge status={a.matchStatus} />
                    <div className="mt-1 text-[11px] text-[#64748B]">
                      {a.createdAtIso ? new Date(a.createdAtIso).toLocaleString('en-IN') : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : (
        <Card className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search transaction reference, UTR, gateway ID, or party..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-xs"
            />
          </div>
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No reconciliation entries match this view.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                    <th className="px-3 py-2">Source &amp; External Ref</th>
                    <th className="px-3 py-2">Party &amp; Type</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Checks</th>
                    <th className="px-3 py-2">Match Status</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filtered.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-mono font-bold text-[#16324F]">{row.referenceId}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">
                          Ext: {row.externalReference || 'Missing Ref'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-[#16324F]">{row.partyName}</div>
                        <div className="text-[11px] text-[#64748B]">{row.sourceType.replace(/_/g, ' ')} • {row.sourceStatus}</div>
                      </td>
                      <td className="px-3 py-2.5 font-bold text-[#16324F]">{formatCurrency(row.amountInr)}</td>
                      <td className="px-3 py-2.5 text-[11px]">
                        <div>Ref: {row.referenceMatched ? '✓' : '✗'} • Amt: {row.amountMatched ? '✓' : '✗'}</div>
                        <div className="text-[#64748B]">{row.issueDetail}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={row.matchStatus} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        {canRecordAdjustment && backendConfigured && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setModalRow(row);
                              setAdjForm({
                                externalReference: row.externalReference || '',
                                matchStatus: 'MATCHED_CONFIRMED',
                                reason: '',
                              });
                            }}
                          >
                            Record Adjustment
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {modalRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2439]/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-3">
              <h3 className="font-display text-base font-extrabold text-[#16324F]">
                Record Audited Reconciliation Adjustment
              </h3>
              <button type="button" onClick={() => setModalRow(null)}><X className="h-4 w-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleRecordAdjustment} className="mt-4 space-y-3.5 text-xs">
              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                <strong>Ref:</strong> {modalRow.referenceId} • <strong>Party:</strong> {modalRow.partyName} • <strong>Amount:</strong> {formatCurrency(modalRow.amountInr)}
              </div>
              <div>
                <label className="mb-1 block font-bold text-[#16324F]">Verified Bank / Gateway Reference (UTR / Payment ID)</label>
                <input
                  type="text"
                  value={adjForm.externalReference}
                  onChange={(e) => setAdjForm({ ...adjForm, externalReference: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-[#16324F]">Reconciliation Outcome</label>
                <select
                  value={adjForm.matchStatus}
                  onChange={(e) => setAdjForm({ ...adjForm, matchStatus: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 font-semibold"
                >
                  <option value="MATCHED_CONFIRMED">Verified Match Confirmed</option>
                  <option value="ADJUSTMENT_RECORDED">Adjustment Recorded (Remains Under Review)</option>
                  <option value="DISPUTED_OPEN">Flagged Disputed / Open</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-bold text-[#16324F]">Mandatory Audit Reason (min 10 chars) *</label>
                <textarea
                  rows={3}
                  required
                  minLength={10}
                  value={adjForm.reason}
                  onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                  placeholder="Document bank statement confirmation, gateway settlement reference, or variance explanation..."
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setModalRow(null)}>Cancel</Button>
                <Button type="submit" size="sm" variant="cta" disabled={busy}>
                  {busy ? 'Saving...' : 'Save Reconciliation Record'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// SECTION 4 & 5: CLIENT BILLING & PAYMENT GATEWAY CONFIGURATION
// ============================================================================
export function FinanceClientBillingPanel({ clientBilling = {}, onOpenClientOrders }) {
  const orders = clientBilling.orders || [];
  const refunds = clientBilling.refunds || [];
  const received = orders.filter((o) => ['PAID', 'COMPLETED'].includes(o.status));
  const outstanding = orders.filter((o) => ['PENDING', 'CREATED', 'AWAITING_PAYMENT'].includes(o.status));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">Client Billing &amp; Revenue</h2>
          <p className="text-xs text-[#64748B]">
            Live read-through of existing Client Orders, Invoices, Received Payments, Outstanding Balances, and Refunds (no duplicate billing system).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={orders.length === 0}
            onClick={() =>
              exportFinanceRowsToCsv(
                'futurezar-client-revenue.csv',
                [
                  { key: 'id', label: 'Order / Invoice ID' },
                  { key: 'clientName', label: 'Client' },
                  { key: 'projectName', label: 'Project / Dataset' },
                  { key: 'amountInr', label: 'Amount INR' },
                  { key: 'status', label: 'Status' },
                  { key: 'paymentReference', label: 'Gateway Ref' },
                ],
                orders
              )
            }
          >
            <Download className="h-3.5 w-3.5" /> Export Revenue CSV
          </Button>
          {onOpenClientOrders && (
            <Button size="sm" variant="primary" onClick={onOpenClientOrders}>
              Manage Client Billing &amp; Orders <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Received Payments</div>
          <div className="mt-1 font-display text-xl font-extrabold text-emerald-700">
            {formatCurrency(received.reduce((s, o) => s + o.amountInr, 0))}
          </div>
          <div className="text-[11px] text-[#64748B]">{received.length} paid order(s)</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Outstanding Payments</div>
          <div className="mt-1 font-display text-xl font-extrabold text-amber-700">
            {formatCurrency(outstanding.reduce((s, o) => s + o.amountInr, 0))}
          </div>
          <div className="text-[11px] text-[#64748B]">{outstanding.length} pending order(s)</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Refunds &amp; Adjustments</div>
          <div className="mt-1 font-display text-xl font-extrabold text-[#16324F]">
            {formatCurrency(refunds.reduce((s, r) => s + r.amountInr, 0))}
          </div>
          <div className="text-[11px] text-[#64748B]">{refunds.length} refund record(s)</div>
        </Card>
      </div>

      <Card>
        {orders.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#64748B]">No client billing orders recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                  <th className="px-3 py-2">Invoice / Order</th>
                  <th className="px-3 py-2">Client &amp; Project</th>
                  <th className="px-3 py-2">Amount</th>
                  <th className="px-3 py-2">Gateway Ref</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-3 py-2.5 font-mono font-bold text-[#16324F]">{o.id}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-[#16324F]">{o.clientName}</div>
                      <div className="text-[11px] text-[#64748B]">{o.projectName}</div>
                    </td>
                    <td className="px-3 py-2.5 font-bold">{formatCurrency(o.amountInr)}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-[#64748B]">{o.paymentReference || '—'}</td>
                    <td className="px-3 py-2.5"><StatusBadge status={o.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function FinanceGatewayConfigPanel({
  gatewayStatus = {},
  gatewayTransactions = [],
  canEditConfig = false,
  onRefresh,
  onNotify,
}) {
  const [provider, setProvider] = useState(
    gatewayStatus.paymentGatewayProvider && gatewayStatus.paymentGatewayProvider !== 'unconfigured'
      ? gatewayStatus.paymentGatewayProvider
      : 'razorpay'
  );
  const [mode, setMode] = useState(gatewayStatus.paymentGatewayMode || 'sandbox');
  const [enabled, setEnabled] = useState(gatewayStatus.paymentGatewayEnabled !== false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      await saveAdminPaymentNonSecretSettings({
        enabled,
        activeProvider: provider,
        mode,
      });
      setMsg({ type: 'success', text: 'Non-secret gateway preferences saved. Live mode is never switched automatically.' });
      onNotify?.('Payment gateway settings updated.');
      await onRefresh?.();
    } catch (err) {
      setMsg({ type: 'error', text: err?.message || 'Unable to update gateway settings.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-lg font-extrabold text-[#16324F]">Payment Gateway &amp; Payout Configuration</h2>
        <p className="text-xs text-[#64748B]">
          All API keys and webhook signing secrets live strictly in server-side Cloudflare Worker Secrets and are never exposed in frontend code or Firestore.
        </p>
      </div>

      {msg && (
        <div className={`rounded-xl border px-4 py-2.5 text-xs font-semibold ${msg.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
          {msg.text}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Client Payment Provider</div>
          <div className="mt-1 font-display text-base font-extrabold text-[#16324F]">
            {gatewayStatus.paymentGatewayProvider || 'Unconfigured'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">
            Secrets: {gatewayStatus.paymentGatewaySecretsConfigured ? 'Configured in Worker' : 'Not Configured'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Environment Mode</div>
          <div className="mt-1 font-display text-base font-extrabold uppercase text-amber-700">
            {gatewayStatus.paymentGatewayMode || 'sandbox'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">Manual control only</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Webhook Verification</div>
          <div className="mt-1 font-display text-base font-extrabold text-[#16324F]">
            {gatewayStatus.webhookSecretConfigured ? 'Configured' : 'Not Configured'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">Server-side HMAC check</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Candidate Payout Adapter</div>
          <div className="mt-1 font-display text-base font-extrabold text-[#16324F]">
            {gatewayStatus.payoutProviderConfigured ? gatewayStatus.payoutProvider : 'Manual Bank Transfer'}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B]">UTR confirmation required</div>
        </Card>
      </div>

      <Card>
        <div className="text-xs font-extrabold uppercase text-[#16324F]">Non-Secret Gateway Preferences</div>
        <form onSubmit={handleSave} className="mt-4 grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-[#16324F]">Active Provider</label>
            <select
              disabled={!canEditConfig}
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
            >
              <option value="razorpay">Razorpay</option>
              <option value="cashfree">Cashfree</option>
              <option value="stripe">Stripe</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[#16324F]">Gateway Mode</label>
            <select
              disabled={!canEditConfig}
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
            >
              <option value="sandbox">Sandbox / Test</option>
              <option value="live">Live (Requires Verified Worker Secrets)</option>
            </select>
          </div>
          <div className="flex items-end pb-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#16324F]">
              <input type="checkbox" disabled={!canEditConfig} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              Enable Client Checkout
            </label>
          </div>
          {canEditConfig && (
            <div className="md:col-span-3">
              <Button type="submit" size="sm" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Gateway Preferences'}
              </Button>
            </div>
          )}
        </form>
      </Card>

      <Card>
        <div className="text-xs font-extrabold uppercase text-[#16324F]">
          Gateway Transaction Logs ({gatewayTransactions.length})
        </div>
        {gatewayTransactions.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#64748B]">No gateway transactions logged yet.</div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                  <th className="px-3 py-2">Order ID</th>
                  <th className="px-3 py-2">Provider &amp; Payment Ref</th>
                  <th className="px-3 py-2">Amount</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {gatewayTransactions.slice(0, 25).map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-3 py-2 font-mono font-bold text-[#16324F]">{tx.orderId || tx.id}</td>
                    <td className="px-3 py-2 font-mono text-[#64748B]">{tx.provider} • {tx.providerPaymentId || '—'}</td>
                    <td className="px-3 py-2 font-bold">{formatCurrency(tx.amountInr)}</td>
                    <td className="px-3 py-2"><StatusBadge status={tx.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

// ============================================================================
// SECTION 6: FINANCE REPORTS & AUDIT
// ============================================================================
export function FinanceReportsAndAuditPanel({
  reports = {},
  walletTransactions = [],
  adjustments = [],
  auditLogs = [],
}) {
  const [view, setView] = useState('monthly'); // daily | monthly | ledger | adjustments | audit
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [detailRow, setDetailRow] = useState(null);

  const periodRows = view === 'daily' ? reports.daily || [] : reports.monthly || [];

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return walletTransactions.filter((t) => {
      if (q && !`${t.id} ${t.candidateName} ${t.type} ${t.reference}`.toLowerCase().includes(q)) return false;
      const d = (t.createdAtIso || '').slice(0, 10);
      if (fromDate && (!d || d < fromDate)) return false;
      if (toDate && (!d || d > toDate)) return false;
      return true;
    });
  }, [walletTransactions, search, fromDate, toDate]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">Finance Reports &amp; Audit Trail</h2>
          <p className="text-xs text-[#64748B]">
            Daily and monthly summaries, transaction ledgers, adjustments, and immutable finance audit logs derived strictly from recorded transactions.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            exportFinanceRowsToCsv(
              `futurezar-finance-${view}.csv`,
              view === 'ledger'
                ? [
                    { key: 'id', label: 'Transaction ID' },
                    { key: 'candidateName', label: 'Candidate' },
                    { key: 'type', label: 'Type' },
                    { key: 'amountInr', label: 'Amount INR' },
                    { key: 'status', label: 'Status' },
                    { key: 'reference', label: 'Reference' },
                    { key: 'createdAtIso', label: 'Timestamp' },
                  ]
                : [
                    { key: 'period', label: 'Period' },
                    { key: 'clientRevenueInr', label: 'Client Revenue INR' },
                    { key: 'candidatePayoutsInr', label: 'Candidate Net Payouts INR' },
                    { key: 'tdsDeductedInr', label: 'TDS Deducted INR' },
                    { key: 'txCount', label: 'Transactions' },
                  ],
              view === 'ledger' ? filteredLedger : periodRows
            )
          }
        >
          <Download className="h-3.5 w-3.5" /> Export Report CSV
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'monthly', label: `Monthly Summary (${(reports.monthly || []).length})` },
          { id: 'daily', label: `Daily Summary (${(reports.daily || []).length})` },
          { id: 'ledger', label: `Transaction Ledger (${walletTransactions.length})` },
          { id: 'adjustments', label: `Adjustments History (${adjustments.length})` },
          { id: 'audit', label: `Finance Audit Logs (${auditLogs.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setView(t.id)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
              view === t.id
                ? 'border-[#16324F] bg-[#16324F] text-white'
                : 'border-[#E5EAF0] bg-white text-[#475569]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {(view === 'daily' || view === 'monthly') && (
        <Card>
          {periodRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No settled financial summary periods recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                    <th className="px-3 py-2">Period</th>
                    <th className="px-3 py-2">Client Revenue</th>
                    <th className="px-3 py-2">Candidate Net Payouts</th>
                    <th className="px-3 py-2">TDS Deducted</th>
                    <th className="px-3 py-2">Transactions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {periodRows.map((p) => (
                    <tr key={p.period}>
                      <td className="px-3 py-2.5 font-mono font-bold text-[#16324F]">{p.period}</td>
                      <td className="px-3 py-2.5 font-bold text-emerald-700">{formatCurrency(p.clientRevenueInr)}</td>
                      <td className="px-3 py-2.5 font-bold text-[#16324F]">{formatCurrency(p.candidatePayoutsInr)}</td>
                      <td className="px-3 py-2.5 font-semibold text-amber-800">{formatCurrency(p.tdsDeductedInr)}</td>
                      <td className="px-3 py-2.5">{p.txCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {view === 'ledger' && (
        <Card className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search transaction ID, candidate, type, reference..."
              className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs md:col-span-6"
            />
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs md:col-span-3" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs md:col-span-3" />
          </div>
          {filteredLedger.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No ledger transactions match this filter.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead>
                  <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                    <th className="px-3 py-2">Transaction ID</th>
                    <th className="px-3 py-2">Candidate &amp; Type</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filteredLedger.slice(0, 60).map((t) => (
                    <tr key={t.id}>
                      <td className="px-3 py-2 font-mono font-bold text-[#16324F]">{t.id}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-[#16324F]">{t.candidateName || t.candidateUid}</div>
                        <div className="text-[11px] text-[#64748B]">{t.type}</div>
                      </td>
                      <td className="px-3 py-2 font-bold">{formatCurrency(t.amountInr)}</td>
                      <td className="px-3 py-2"><StatusBadge status={t.status} /></td>
                      <td className="px-3 py-2 text-right">
                        <Button size="sm" variant="outline" onClick={() => setDetailRow(t)}>
                          <Eye className="h-3.5 w-3.5" /> View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {view === 'adjustments' && (
        <Card>
          {adjustments.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No financial adjustments recorded yet.</div>
          ) : (
            <div className="divide-y divide-[#E5EAF0]">
              {adjustments.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <div className="font-bold text-[#16324F]">{a.adjustmentType.replace(/_/g, ' ')} • {a.referenceId}</div>
                    <div className="text-[#475569]">{a.reason}</div>
                    <div className="text-[11px] text-[#64748B]">Actor: {a.actorEmail} • {formatCurrency(a.amountInr)}</div>
                  </div>
                  <StatusBadge status={a.matchStatus} />
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {view === 'audit' && (
        <Card>
          {auditLogs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">No finance audit logs recorded yet.</div>
          ) : (
            <div className="max-h-96 divide-y divide-[#E5EAF0] overflow-y-auto">
              {auditLogs.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <div>
                    <span className="font-mono text-[10px] font-bold text-[#159BD7]">{l.action}</span>
                    <div className="font-medium text-[#16324F]">{l.summary}</div>
                    <div className="text-[11px] text-[#64748B]">Actor: {l.actorEmail || l.actorUid}</div>
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {l.createdAtIso ? new Date(l.createdAtIso).toLocaleString('en-IN') : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {detailRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2439]/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-2xl text-xs space-y-2.5">
            <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-2">
              <h3 className="font-display text-base font-extrabold text-[#16324F]">Transaction Detail</h3>
              <button type="button" onClick={() => setDetailRow(null)}><X className="h-4 w-4 text-[#64748B]" /></button>
            </div>
            <div><strong>ID:</strong> <span className="font-mono">{detailRow.id}</span></div>
            <div><strong>Candidate:</strong> {detailRow.candidateName || detailRow.candidateUid}</div>
            <div><strong>Type:</strong> {detailRow.type}</div>
            <div><strong>Amount:</strong> {formatCurrency(detailRow.amountInr)}</div>
            <div><strong>Status:</strong> {detailRow.status}</div>
            <div><strong>Reference:</strong> <span className="font-mono">{detailRow.reference}</span></div>
            <div><strong>Timestamp:</strong> {detailRow.createdAtIso ? new Date(detailRow.createdAtIso).toLocaleString('en-IN') : '—'}</div>
          </div>
        </div>
      )}
    </div>
  );
}
