import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  MessageSquareWarning,
  Plus,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import {
  AGREEMENT_CATEGORIES,
  GRIEVANCE_CATEGORIES,
  createLegalGrievance,
  openPrintableAgreementPdf,
  sendAgreementForExecution,
  updateAgreementExecutionStatus,
  updateLegalGrievance,
} from '../../services/legalGovernanceService';

function ExecBadge({ status }) {
  const s = String(status || '').toUpperCase();
  const cls =
    s === 'ACCEPTED' || s === 'SIGNED' || s === 'RESOLVED' || s === 'CLOSED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : s === 'AWAITING_ACCEPTANCE' || s === 'SENT' || s === 'IN_REVIEW'
        ? 'bg-sky-100 text-sky-800 border-sky-200'
        : s === 'REJECTED' || s === 'EXPIRED' || s === 'ESCALATED' || s === 'CRITICAL'
          ? 'bg-rose-100 text-rose-700 border-rose-200'
          : 'bg-amber-100 text-amber-800 border-amber-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>
      {s.replace(/_/g, ' ')}
    </span>
  );
}

// ============================================================================
// SECTION 8: AGREEMENT EXECUTION & SIGNED DOCUMENT ARCHIVE
// ============================================================================
const EXECUTION_VIEWS = [
  { id: 'ALL', label: 'All Records' },
  { id: 'PENDING', label: 'Pending / Awaiting Signatures' },
  { id: 'ACCEPTED', label: 'Accepted / Signed Archive' },
  { id: 'REJECTED', label: 'Rejected' },
  { id: 'EXPIRED', label: 'Expired' },
  { id: 'RENEWAL', label: 'Renewals' },
  { id: 'AMENDMENT', label: 'Amendments' },
];

export function LegalExecutionsPanel({
  executions = [],
  publishedTemplates = [],
  backendConfigured = true,
  onRefresh,
  onNotify,
}) {
  const [view, setView] = useState('ALL');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [sendOpen, setSendOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [sendForm, setSendForm] = useState({
    agreementId: '',
    versionId: '',
    partyName: '',
    partyEmail: '',
    partyType: 'Client',
    projectName: '',
    recordType: 'STANDARD',
    effectiveDate: new Date().toISOString().slice(0, 10),
    expiryDate: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return executions.filter((ex) => {
      if (view === 'PENDING' && !['SENT', 'AWAITING_ACCEPTANCE'].includes(ex.status)) return false;
      if (view === 'ACCEPTED' && !['ACCEPTED', 'SIGNED'].includes(ex.status)) return false;
      if (view === 'REJECTED' && ex.status !== 'REJECTED') return false;
      if (view === 'EXPIRED' && ex.status !== 'EXPIRED') return false;
      if (view === 'RENEWAL' && ex.recordType !== 'RENEWAL') return false;
      if (view === 'AMENDMENT' && ex.recordType !== 'AMENDMENT') return false;
      if (categoryFilter !== 'ALL' && ex.category !== categoryFilter) return false;
      if (q) {
        const hay = `${ex.agreementTitle} ${ex.partyName} ${ex.partyEmail} ${ex.projectName || ''} ${ex.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [executions, view, categoryFilter, search]);

  const handleSelectTemplate = (agrId) => {
    const found = publishedTemplates.find((t) => (t.agreementId || t.id) === agrId);
    setSendForm((prev) => ({
      ...prev,
      agreementId: agrId,
      versionId: found?.activeVersionId || '',
    }));
  };

  const handleSend = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await sendAgreementForExecution({
        ...sendForm,
        variables: {
          client_name: sendForm.partyName,
          vendor_name: sendForm.partyName,
          candidate_name: sendForm.partyName,
          project_name: sendForm.projectName,
          effective_date: sendForm.effectiveDate,
          agreement_date: new Date().toISOString().slice(0, 10),
        },
      });
      setSendOpen(false);
      onNotify?.('Published agreement sent for acceptance with frozen document snapshot.');
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to send agreement.');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = async (executionId, status) => {
    setBusy(true);
    setErr('');
    try {
      await updateAgreementExecutionStatus(executionId, { status });
      onNotify?.(`Agreement execution marked ${status}.`);
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to update execution status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">
            Agreement Execution, Renewals &amp; Signed Archive
          </h2>
          <p className="text-xs text-[#64748B]">
            Every sent agreement freezes an immutable document snapshot. Accepted agreements cannot be altered — issue a Renewal or Amendment against a newer published version instead.
          </p>
        </div>
        <Button
          variant="cta"
          size="sm"
          disabled={!backendConfigured || publishedTemplates.length === 0}
          onClick={() => setSendOpen((s) => !s)}
        >
          <Send className="h-4 w-4" /> Send Published Agreement
        </Button>
      </div>

      <div className="rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-[#16324F]">
        <strong>Electronic Acceptance vs. Digital Signature:</strong> Built-in tracking captures timestamped electronic acceptance evidence. Legally binding cryptographic digital signatures require integrating an external verified signing provider (e.g., Aadhaar eSign / DocuSign / Zoho Sign — currently <strong>Not Configured</strong>).
      </div>

      {err && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
          {err}
        </div>
      )}

      {sendOpen && (
        <Card className="border-sky-200">
          <form onSubmit={handleSend} className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase text-[#16324F]">
                Send Published Agreement for Acceptance
              </span>
              <button type="button" onClick={() => setSendOpen(false)}>
                <X className="h-4 w-4 text-[#64748B]" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Published Template *</label>
                <select
                  required
                  value={sendForm.agreementId}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                >
                  <option value="">Select published agreement...</option>
                  {publishedTemplates.map((t) => (
                    <option key={t.agreementId || t.id} value={t.agreementId || t.id}>
                      {t.title} (v{t.activeVersionNumber})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Counterparty Name *</label>
                <input
                  type="text"
                  required
                  value={sendForm.partyName}
                  onChange={(e) => setSendForm({ ...sendForm, partyName: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Counterparty Email *</label>
                <input
                  type="email"
                  required
                  value={sendForm.partyEmail}
                  onChange={(e) => setSendForm({ ...sendForm, partyEmail: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Execution Type</label>
                <select
                  value={sendForm.recordType}
                  onChange={(e) => setSendForm({ ...sendForm, recordType: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                >
                  <option value="STANDARD">Standard Agreement</option>
                  <option value="RENEWAL">Renewal</option>
                  <option value="AMENDMENT">Amendment</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Project / Reference</label>
                <input
                  type="text"
                  value={sendForm.projectName}
                  onChange={(e) => setSendForm({ ...sendForm, projectName: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Expiry / Renewal Date</label>
                <input
                  type="date"
                  value={sendForm.expiryDate}
                  onChange={(e) => setSendForm({ ...sendForm, expiryDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setSendOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={busy}>
                {busy ? 'Sending...' : 'Freeze Snapshot & Send'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Views + Search/Filters */}
      <div className="flex flex-wrap gap-1.5">
        {EXECUTION_VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setView(v.id)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
              view === v.id
                ? 'border-[#16324F] bg-[#16324F] text-white'
                : 'border-[#E5EAF0] bg-white text-[#475569]'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      <Card className="grid grid-cols-1 gap-3 p-4 md:grid-cols-12">
        <div className="relative md:col-span-7">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by party name, email, agreement title, or project..."
            className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-xs"
          />
        </div>
        <div className="md:col-span-5">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold"
          >
            <option value="ALL">All Agreement Categories</option>
            {AGREEMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
      </Card>

      <Card>
        {filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#64748B]">
            <FileCheck2 className="mx-auto mb-2 h-7 w-7 text-[#159BD7]/60" />
            No agreement execution records match this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                  <th className="px-3 py-2">Agreement &amp; Version</th>
                  <th className="px-3 py-2">Party &amp; Project</th>
                  <th className="px-3 py-2">Dates</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {filtered.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-[#16324F]">
                        {ex.agreementTitle} <span className="text-[#159BD7]">v{ex.versionNumber}</span>
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {ex.category} {ex.recordType && ex.recordType !== 'STANDARD' ? `• ${ex.recordType}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-[#16324F]">{ex.partyName}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {ex.partyEmail} {ex.projectName ? `• ${ex.projectName}` : ''}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-[#475569]">
                      <div>Sent: {ex.sentAtIso ? new Date(ex.sentAtIso).toLocaleDateString() : '—'}</div>
                      {ex.acceptedAtIso && (
                        <div className="font-semibold text-emerald-700">
                          Accepted: {new Date(ex.acceptedAtIso).toLocaleDateString()}
                        </div>
                      )}
                      {ex.expiryDate && <div>Expires: {ex.expiryDate}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <ExecBadge status={ex.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <div className="flex justify-end gap-1">
                        {ex.frozenSnapshot && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openPrintableAgreementPdf(ex.frozenSnapshot, ex.frozenSnapshot.variables || {})}
                          >
                            <Download className="h-3.5 w-3.5" /> PDF
                          </Button>
                        )}
                        {!ex.legacyRecord && ['SENT', 'AWAITING_ACCEPTANCE'].includes(ex.status) && (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={busy}
                              onClick={() => handleStatusUpdate(ex.id, 'ACCEPTED')}
                            >
                              Record Acceptance
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleStatusUpdate(ex.id, 'REJECTED')}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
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
// SECTION 7: GRIEVANCE & LEGAL NOTICE MANAGEMENT
// ============================================================================
export function LegalGrievancesPanel({
  grievances = [],
  supportTicketReferences = [],
  backendConfigured = true,
  onRefresh,
  onNotify,
}) {
  const [catFilter, setCatFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [form, setForm] = useState({
    category: GRIEVANCE_CATEGORIES[0],
    subject: '',
    description: '',
    complainantName: '',
    complainantEmail: '',
    assignedOfficer: '',
    priority: 'MEDIUM',
    dueDate: '',
    linkedSupportTicketId: '',
  });

  const [updateForm, setUpdateForm] = useState({
    addInternalNote: '',
    formalResponse: '',
    docName: '',
    docRef: '',
  });

  const filtered = grievances.filter((g) => catFilter === 'ALL' || g.category === catFilter);
  const selected = grievances.find((g) => g.id === selectedId) || null;

  const handleCreate = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const res = await createLegalGrievance(form);
      setCreateOpen(false);
      setSelectedId(res.grievance?.id);
      setForm({
        category: GRIEVANCE_CATEGORIES[0],
        subject: '',
        description: '',
        complainantName: '',
        complainantEmail: '',
        assignedOfficer: '',
        priority: 'MEDIUM',
        dueDate: '',
        linkedSupportTicketId: '',
      });
      onNotify?.('Grievance / Legal Notice logged.');
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to log grievance.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdate = async (patch) => {
    if (!selected) return;
    setBusy(true);
    setErr('');
    try {
      await updateLegalGrievance(selected.id, patch);
      setUpdateForm({ addInternalNote: '', formalResponse: '', docName: '', docRef: '' });
      onNotify?.('Grievance updated and audited.');
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to update grievance.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">
            Grievance &amp; Legal Notice Management
          </h2>
          <p className="text-xs text-[#64748B]">
            Track formal grievances, privacy complaints, legal notices, and disputes with officer assignment, statutory due dates, and optional links to existing Support Tickets.
          </p>
        </div>
        <Button variant="cta" size="sm" disabled={!backendConfigured} onClick={() => setCreateOpen((s) => !s)}>
          <Plus className="h-4 w-4" /> Log Grievance / Legal Notice
        </Button>
      </div>

      {err && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
          {err}
        </div>
      )}

      {createOpen && (
        <Card className="border-sky-200">
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Category *</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                >
                  {GRIEVANCE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Subject *</label>
                <input
                  type="text"
                  required
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Complainant / Sender Name</label>
                <input
                  type="text"
                  value={form.complainantName}
                  onChange={(e) => setForm({ ...form, complainantName: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Complainant Email</label>
                <input
                  type="email"
                  value={form.complainantEmail}
                  onChange={(e) => setForm({ ...form, complainantEmail: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Responsible Officer</label>
                <input
                  type="text"
                  value={form.assignedOfficer}
                  onChange={(e) => setForm({ ...form, assignedOfficer: e.target.value })}
                  placeholder="Grievance / Legal Officer"
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Priority</label>
                <select
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Due Date</label>
                <input
                  type="date"
                  value={form.dueDate}
                  onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">
                  Link Existing Support Ticket (Optional)
                </label>
                <select
                  value={form.linkedSupportTicketId}
                  onChange={(e) => setForm({ ...form, linkedSupportTicketId: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                >
                  <option value="">None (Standalone Legal / Grievance Record)</option>
                  {supportTicketReferences.map((st) => (
                    <option key={st.id} value={st.id}>
                      #{st.id} — {st.subject} ({st.status})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#16324F]">Description &amp; Facts *</label>
              <textarea
                rows={3}
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={busy}>
                {busy ? 'Saving...' : 'Create Grievance Record'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setCatFilter('ALL')}
          className={`rounded-xl border px-3 py-1 text-xs font-bold ${
            catFilter === 'ALL' ? 'border-[#16324F] bg-[#16324F] text-white' : 'border-[#E5EAF0] bg-white text-[#475569]'
          }`}
        >
          All ({grievances.length})
        </button>
        {GRIEVANCE_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setCatFilter(c)}
            className={`rounded-xl border px-3 py-1 text-xs font-bold ${
              catFilter === c ? 'border-[#16324F] bg-[#16324F] text-white' : 'border-[#E5EAF0] bg-white text-[#475569]'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">
              <MessageSquareWarning className="mx-auto mb-2 h-7 w-7 text-amber-500/70" />
              No grievances or legal notices logged.
            </div>
          ) : (
            <div className="divide-y divide-[#E5EAF0]">
              {filtered.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedId(g.id)}
                  className={`w-full py-3 text-left ${selectedId === g.id ? 'rounded-xl bg-sky-50/70 px-2.5' : 'px-1 hover:bg-slate-50'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#16324F]">{g.subject}</span>
                    <ExecBadge status={g.status} />
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    {g.category} • Priority: {g.priority} • Due: {g.dueDate || 'Not set'}
                  </div>
                  {g.linkedSupportTicketId && (
                    <div className="mt-1 text-[10px] font-bold text-[#159BD7]">
                      Linked Support Ticket: #{g.linkedSupportTicketId}
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-7">
          {!selected ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              Select a grievance or legal notice to manage notes, supporting documents, responses, resolution, or audit history.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E5EAF0] pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-base font-extrabold text-[#16324F]">{selected.subject}</h3>
                    <ExecBadge status={selected.status} />
                  </div>
                  <div className="mt-1 text-xs text-[#64748B]">
                    {selected.category} • Officer: {selected.assignedOfficer} • Priority: {selected.priority} • Due: {selected.dueDate || 'Not set'}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selected.status !== 'ESCALATED' && selected.status !== 'CLOSED' && (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => handleUpdate({ status: 'ESCALATED' })}>
                      Escalate
                    </Button>
                  )}
                  {!['RESOLVED', 'CLOSED'].includes(selected.status) ? (
                    <Button size="sm" variant="cta" disabled={busy} onClick={() => handleUpdate({ status: 'RESOLVED' })}>
                      Resolve
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => handleUpdate({ status: 'REOPENED' })}>
                      Reopen
                    </Button>
                  )}
                  {selected.status === 'RESOLVED' && (
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => handleUpdate({ status: 'CLOSED' })}>
                      Close
                    </Button>
                  )}
                </div>
              </div>

              <p className="whitespace-pre-line rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-xs text-[#334155]">
                {selected.description}
              </p>

              {/* Record Formal Response & Internal Note */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-2 rounded-xl border border-[#E5EAF0] p-3">
                  <div className="text-[11px] font-bold text-[#16324F]">Add Internal Legal Note</div>
                  <textarea
                    rows={2}
                    value={updateForm.addInternalNote}
                    onChange={(e) => setUpdateForm({ ...updateForm, addInternalNote: e.target.value })}
                    className="w-full rounded-lg border border-[#E5EAF0] p-2 text-xs"
                    placeholder="Internal review note..."
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !updateForm.addInternalNote.trim()}
                    onClick={() => handleUpdate({ addInternalNote: updateForm.addInternalNote })}
                  >
                    Save Internal Note
                  </Button>
                </div>

                <div className="space-y-2 rounded-xl border border-[#E5EAF0] p-3">
                  <div className="text-[11px] font-bold text-[#16324F]">Record Formal Response</div>
                  <textarea
                    rows={2}
                    value={updateForm.formalResponse}
                    onChange={(e) => setUpdateForm({ ...updateForm, formalResponse: e.target.value })}
                    className="w-full rounded-lg border border-[#E5EAF0] p-2 text-xs"
                    placeholder={selected.formalResponse || 'Official response recorded for complainant...'}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy || !updateForm.formalResponse.trim()}
                    onClick={() => handleUpdate({ formalResponse: updateForm.formalResponse })}
                  >
                    Save Response
                  </Button>
                </div>
              </div>

              {/* Supporting Document Reference */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                <input
                  type="text"
                  value={updateForm.docName}
                  onChange={(e) => setUpdateForm({ ...updateForm, docName: e.target.value })}
                  placeholder="Supporting document title"
                  className="flex-1 rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={updateForm.docRef}
                  onChange={(e) => setUpdateForm({ ...updateForm, docRef: e.target.value })}
                  placeholder="Document ref / B2 object key"
                  className="flex-1 rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !updateForm.docName.trim()}
                  onClick={() =>
                    handleUpdate({
                      addSupportingDoc: { name: updateForm.docName, ref: updateForm.docRef },
                    })
                  }
                >
                  Attach Reference
                </Button>
              </div>

              {/* Chronological Audit History */}
              <div>
                <div className="text-xs font-extrabold text-[#16324F]">Case Audit History</div>
                <div className="mt-2 max-h-44 divide-y divide-[#E5EAF0] overflow-y-auto rounded-xl border border-[#E5EAF0]">
                  {(selected.history || []).map((h, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
                      <span>
                        <strong>{h.action}</strong> — {h.note} <span className="text-[#64748B]">({h.actorEmail})</span>
                      </span>
                      <span className="whitespace-nowrap text-[#64748B]">
                        {h.atIso ? new Date(h.atIso).toLocaleString() : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ============================================================================
// SECTION 9: COMPLIANCE MONITORING, CALENDAR & EVIDENCE REPOSITORY
// ============================================================================
export function LegalComplianceMonitoringPanel({
  calendar = [],
  evidenceRepository = [],
  auditTrail = [],
  backendConfigured = true,
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Compliance Calendar & Upcoming Deadlines */}
        <Card className="lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-3">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#159BD7]" />
              <h3 className="font-display text-base font-extrabold text-[#16324F]">
                Compliance Calendar &amp; Statutory Deadlines
              </h3>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-[#475569]">
              {backendConfigured ? `${calendar.length} Tracked Item(s)` : 'Not Configured'}
            </span>
          </div>
          {calendar.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">
              No upcoming agreement expiries, policy review dates, DPDP request deadlines, or grievance due dates stored yet.
            </div>
          ) : (
            <div className="mt-3 divide-y divide-[#E5EAF0]">
              {calendar.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <div className="font-bold text-[#16324F]">{item.title}</div>
                    <div className="text-[11px] text-[#64748B]">{item.type.replace(/_/g, ' ')} • Due {item.dueDate}</div>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                      item.severity === 'overdue'
                        ? 'border-rose-200 bg-rose-100 text-rose-700'
                        : item.severity === 'urgent'
                          ? 'border-amber-200 bg-amber-100 text-amber-800'
                          : 'border-sky-200 bg-sky-50 text-sky-800'
                    }`}
                  >
                    {item.daysRemaining < 0
                      ? `${Math.abs(item.daysRemaining)}d overdue`
                      : `${item.daysRemaining}d remaining`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Compliance Evidence Repository */}
        <Card className="lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-[#E5EAF0] pb-3">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h3 className="font-display text-base font-extrabold text-[#16324F]">
              Compliance Evidence Repository
            </h3>
          </div>
          {evidenceRepository.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">
              No compliance evidence records uploaded yet. Log evidence under DPDP &amp; Data Protection → Evidence &amp; Processors.
            </div>
          ) : (
            <div className="mt-3 divide-y divide-[#E5EAF0]">
              {evidenceRepository.slice(0, 8).map((ev) => (
                <div key={ev.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#16324F]">{ev.title}</span>
                    <ExecBadge status={ev.status} />
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">
                    {ev.evidenceReference || ev.applicableRule || 'Recorded review evidence'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Immutable Legal Audit History */}
      <Card>
        <div className="flex items-center gap-2 border-b border-[#E5EAF0] pb-3">
          <Clock className="h-4 w-4 text-[#16324F]" />
          <h3 className="font-display text-base font-extrabold text-[#16324F]">
            Immutable Legal &amp; Compliance Review History
          </h3>
        </div>
        {auditTrail.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#64748B]">
            No legal governance audit events recorded yet.
          </div>
        ) : (
          <div className="mt-3 max-h-72 divide-y divide-[#E5EAF0] overflow-y-auto">
            {auditTrail.map((log) => (
              <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div>
                  <span className="font-mono text-[10px] font-bold text-[#159BD7]">{log.action}</span>
                  <div className="font-medium text-[#16324F]">{log.summary}</div>
                  <div className="text-[11px] text-[#64748B]">Actor: {log.actorEmail}</div>
                </div>
                <span className="text-[11px] text-[#64748B]">
                  {log.createdAtIso ? new Date(log.createdAtIso).toLocaleString() : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
