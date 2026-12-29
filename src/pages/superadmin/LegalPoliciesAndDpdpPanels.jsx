import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  Eye,
  FileCheck2,
  History,
  Plus,
  Scale,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import {
  LEGAL_POLICY_TYPES,
  POLICY_TARGET_PORTALS,
  createDpdpRecord,
  createLegalPolicy,
  createLegalPolicyVersion,
  recordLegalPolicyAcceptance,
  transitionLegalPolicyVersionStatus,
  updateDpdpRecord,
} from '../../services/legalGovernanceService';

function StatusBadge({ status }) {
  const s = String(status || '').toUpperCase();
  const cls =
    s === 'PUBLISHED' || s === 'GRANTED' || s === 'RESOLVED' || s === 'CLOSED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : s === 'DRAFT' || s === 'IN_REVIEW'
        ? 'bg-sky-100 text-sky-800 border-sky-200'
        : s === 'WITHDRAWN' || s === 'BREACH' || s === 'ESCALATED' || s === 'REJECTED'
          ? 'bg-rose-100 text-rose-700 border-rose-200'
          : s === 'ARCHIVED'
            ? 'bg-slate-100 text-slate-600 border-slate-200'
            : 'bg-amber-100 text-amber-800 border-amber-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>
      {s || 'OPEN'}
    </span>
  );
}

// ============================================================================
// SECTION 5: LEGAL POLICIES & DOCUMENT MANAGEMENT
// ============================================================================
export function LegalPoliciesPanel({
  policies = [],
  versions = [],
  acceptances = [],
  canPublish = false,
  backendConfigured = true,
  onRefresh,
  onNotify,
}) {
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [portalFilter, setPortalFilter] = useState('ALL');
  const [selectedPolicyId, setSelectedPolicyId] = useState(null);
  const [previewVersion, setPreviewVersion] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPolicyId, setEditingPolicyId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [form, setForm] = useState({
    title: '',
    policyType: LEGAL_POLICY_TYPES[0],
    summary: '',
    content: '',
    targetPortals: ['Public Website'],
    requireAcceptance: false,
    effectiveDate: '',
    lastReviewDate: new Date().toISOString().slice(0, 10),
    nextReviewDate: '',
    versionBump: 'minor',
  });

  const [accForm, setAccForm] = useState({ userName: '', userEmail: '', userGroup: 'Candidate Portal' });

  const filtered = useMemo(
    () =>
      policies.filter((p) => {
        if (typeFilter !== 'ALL' && p.policyType !== typeFilter) return false;
        if (portalFilter !== 'ALL' && !(p.targetPortals || []).includes(portalFilter)) return false;
        return true;
      }),
    [policies, typeFilter, portalFilter]
  );

  const selectedPolicy = policies.find((p) => (p.policyId || p.id) === selectedPolicyId) || null;
  const selectedVersions = versions.filter((v) => v.policyId === selectedPolicyId);
  const selectedAcceptances = acceptances.filter((a) => a.policyId === selectedPolicyId);

  const togglePortal = (portal) => {
    setForm((prev) => {
      const exists = prev.targetPortals.includes(portal);
      const next = exists
        ? prev.targetPortals.filter((x) => x !== portal)
        : [...prev.targetPortals, portal];
      return { ...prev, targetPortals: next.length ? next : ['Public Website'] };
    });
  };

  const openCreate = () => {
    setEditingPolicyId(null);
    setErrorMsg('');
    setForm({
      title: '',
      policyType: LEGAL_POLICY_TYPES[0],
      summary: '',
      content: '',
      targetPortals: ['Public Website'],
      requireAcceptance: false,
      effectiveDate: '',
      lastReviewDate: new Date().toISOString().slice(0, 10),
      nextReviewDate: '',
      versionBump: 'minor',
    });
    setEditorOpen(true);
  };

  const openNewVersion = (pol) => {
    const latest = versions.find((v) => (v.versionId || v.id) === pol.latestVersionId) || {};
    setEditingPolicyId(pol.policyId || pol.id);
    setErrorMsg('');
    setForm({
      title: latest.title || pol.title,
      policyType: pol.policyType,
      summary: latest.summary || pol.summary || '',
      content: latest.content || '',
      targetPortals: pol.targetPortals || ['Public Website'],
      requireAcceptance: Boolean(pol.requireAcceptance),
      effectiveDate: pol.effectiveDate || '',
      lastReviewDate: new Date().toISOString().slice(0, 10),
      nextReviewDate: pol.nextReviewDate || '',
      versionBump: 'minor',
    });
    setEditorOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    try {
      if (editingPolicyId) {
        await createLegalPolicyVersion(editingPolicyId, form);
        onNotify?.('New policy Draft version created (not auto-published).');
      } else {
        const res = await createLegalPolicy(form);
        setSelectedPolicyId(res.policy?.id || res.policy?.policyId);
        onNotify?.('Legal policy Draft v1.0 created.');
      }
      setEditorOpen(false);
      await onRefresh?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to save policy.');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (policyId, versionId, status) => {
    setBusy(true);
    setErrorMsg('');
    try {
      await transitionLegalPolicyVersionStatus(policyId, versionId, status);
      onNotify?.(`Policy version marked ${status}.`);
      await onRefresh?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to update policy status.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordAcceptance = async (e) => {
    e.preventDefault();
    if (!selectedPolicyId) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await recordLegalPolicyAcceptance(selectedPolicyId, accForm);
      setAccForm({ userName: '', userEmail: '', userGroup: 'Candidate Portal' });
      onNotify?.('Policy acceptance recorded.');
      await onRefresh?.();
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to record acceptance.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">
            Legal Policies &amp; Portal Document Management
          </h2>
          <p className="text-xs text-[#64748B]">
            Independently manage versioned policies across Website, Candidate, Client, Vendor, and Staff portals. Edits always save as Draft and are never auto-published.
          </p>
        </div>
        <Button variant="cta" size="sm" disabled={!backendConfigured} onClick={openCreate}>
          <Plus className="h-4 w-4" /> Create Policy Draft
        </Button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Filters */}
      <Card className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#16324F]"
        >
          <option value="ALL">All 12 Policy Types</option>
          {LEGAL_POLICY_TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          value={portalFilter}
          onChange={(e) => setPortalFilter(e.target.value)}
          className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#16324F]"
        >
          <option value="ALL">All Target Portals</option>
          {POLICY_TARGET_PORTALS.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </Card>

      {/* Policy Editor Form */}
      {editorOpen && (
        <Card className="border-sky-200">
          <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-3">
            <h3 className="font-display text-base font-extrabold text-[#16324F]">
              {editingPolicyId ? 'Author New Policy Version (Draft)' : 'Create New Legal Policy (Draft v1.0)'}
            </h3>
            <button type="button" onClick={() => setEditorOpen(false)} className="text-[#64748B]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={handleSave} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Policy Title *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g., FutureZar Privacy Policy (India DPDP)"
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Policy Type *</label>
                <select
                  disabled={Boolean(editingPolicyId)}
                  value={form.policyType}
                  onChange={(e) => setForm({ ...form, policyType: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                >
                  {LEGAL_POLICY_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Effective Date</label>
                <input
                  type="date"
                  value={form.effectiveDate}
                  onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Last Review Date</label>
                <input
                  type="date"
                  value={form.lastReviewDate}
                  onChange={(e) => setForm({ ...form, lastReviewDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Next Scheduled Review Date</label>
                <input
                  type="date"
                  value={form.nextReviewDate}
                  onChange={(e) => setForm({ ...form, nextReviewDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 text-xs font-semibold text-[#16324F] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.requireAcceptance}
                    onChange={(e) => setForm({ ...form, requireAcceptance: e.target.checked })}
                  />
                  Require explicit user acceptance tracking
                </label>
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-bold text-[#16324F]">Assign to Portals / User Groups *</div>
              <div className="flex flex-wrap gap-2">
                {POLICY_TARGET_PORTALS.map((portal) => {
                  const active = form.targetPortals.includes(portal);
                  return (
                    <button
                      key={portal}
                      type="button"
                      onClick={() => togglePortal(portal)}
                      className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                        active
                          ? 'border-[#159BD7] bg-[#EAF7FF] text-[#16324F]'
                          : 'border-[#E5EAF0] bg-white text-[#64748B]'
                      }`}
                    >
                      {portal}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-[#16324F]">Policy Content *</label>
              <textarea
                rows={7}
                required
                value={form.content}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
                placeholder="Enter Admin-reviewed legal policy wording..."
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={busy}>
                {busy ? 'Saving Draft...' : 'Save as Draft (Not Auto-Published)'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Policy List + Detail Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <div className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
            Managed Policies ({filtered.length})
          </div>
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#64748B]">
              <BookOpen className="mx-auto mb-2 h-7 w-7 text-[#159BD7]/60" />
              No legal policies configured yet. Create a Draft policy to begin versioned governance.
            </div>
          ) : (
            <div className="mt-3 divide-y divide-[#E5EAF0]">
              {filtered.map((pol) => {
                const pid = pol.policyId || pol.id;
                const active = pid === selectedPolicyId;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setSelectedPolicyId(pid)}
                    className={`w-full py-3 text-left transition ${active ? 'bg-sky-50/70 px-2.5 rounded-xl' : 'hover:bg-slate-50 px-1'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#16324F]">{pol.title}</span>
                      <StatusBadge status={pol.status} />
                    </div>
                    <div className="mt-1 text-[11px] text-[#64748B]">
                      {pol.policyType} • Active: {pol.activeVersionNumber ? `v${pol.activeVersionNumber}` : 'None'} • Latest: v{pol.latestVersionNumber}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(pol.targetPortals || []).map((pt) => (
                        <span key={pt} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                          {pt}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-7">
          {!selectedPolicy ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              Select a policy on the left to inspect version history, review dates, preview content, or publish/archive.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-base font-extrabold text-[#16324F]">{selectedPolicy.title}</h3>
                    <StatusBadge status={selectedPolicy.status} />
                  </div>
                  <div className="mt-1 text-xs text-[#64748B]">
                    {selectedPolicy.policyType} • Effective: {selectedPolicy.effectiveDate || 'Not set'} • Last Review: {selectedPolicy.lastReviewDate || '—'} • Next Review: {selectedPolicy.nextReviewDate || 'Not set'}
                  </div>
                </div>
                <Button variant="primary" size="sm" onClick={() => openNewVersion(selectedPolicy)}>
                  <Plus className="h-3.5 w-3.5" /> New Draft Version
                </Button>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#16324F]">
                  <History className="h-4 w-4 text-[#159BD7]" /> Version History ({selectedVersions.length})
                </div>
                <div className="mt-2 divide-y divide-[#E5EAF0] rounded-xl border border-[#E5EAF0]">
                  {selectedVersions.map((ver) => {
                    const vid = ver.versionId || ver.id;
                    return (
                      <div key={vid} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[#16324F]">v{ver.versionNumber}</span>
                            <StatusBadge status={ver.status} />
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            By {ver.createdByEmail} • {ver.publishedAtIso ? `Published ${new Date(ver.publishedAtIso).toLocaleDateString()}` : 'Not published'}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => setPreviewVersion(ver)}>
                            <Eye className="h-3.5 w-3.5" /> Preview
                          </Button>
                          {ver.status === 'DRAFT' && canPublish && (
                            <Button
                              size="sm"
                              variant="cta"
                              disabled={busy}
                              onClick={() => handleStatusChange(selectedPolicyId, vid, 'PUBLISHED')}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Publish
                            </Button>
                          )}
                          {ver.status === 'PUBLISHED' && canPublish && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleStatusChange(selectedPolicyId, vid, 'ARCHIVED')}
                            >
                              <Archive className="h-3.5 w-3.5" /> Archive
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {previewVersion && (
                <div className="rounded-2xl border border-sky-200 bg-[#F8FAFC] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#16324F]">
                      Preview: {previewVersion.title} (v{previewVersion.versionNumber})
                    </span>
                    <button type="button" onClick={() => setPreviewVersion(null)} className="text-xs text-[#64748B]">
                      Close
                    </button>
                  </div>
                  <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[#334155]">
                    {previewVersion.content}
                  </p>
                </div>
              )}

              {/* Policy Acceptance Tracking */}
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#16324F]">
                    Recorded Policy Acceptances ({selectedAcceptances.length})
                  </span>
                  <Users className="h-4 w-4 text-[#159BD7]" />
                </div>
                {selectedPolicy.status === 'PUBLISHED' && (
                  <form onSubmit={handleRecordAcceptance} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                    <input
                      type="text"
                      required
                      placeholder="User name"
                      value={accForm.userName}
                      onChange={(e) => setAccForm({ ...accForm, userName: e.target.value })}
                      className="rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="email"
                      required
                      placeholder="User email"
                      value={accForm.userEmail}
                      onChange={(e) => setAccForm({ ...accForm, userEmail: e.target.value })}
                      className="rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <select
                      value={accForm.userGroup}
                      onChange={(e) => setAccForm({ ...accForm, userGroup: e.target.value })}
                      className="rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5 text-xs"
                    >
                      {POLICY_TARGET_PORTALS.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                    <Button type="submit" size="sm" variant="primary" disabled={busy}>
                      Log Acceptance
                    </Button>
                  </form>
                )}
                {selectedAcceptances.length > 0 && (
                  <div className="max-h-40 divide-y divide-[#E5EAF0] overflow-y-auto rounded-xl border border-[#E5EAF0] bg-white">
                    {selectedAcceptances.map((a) => (
                      <div key={a.id} className="flex items-center justify-between px-3 py-2 text-[11px]">
                        <span>
                          <strong>{a.userName || a.userEmail}</strong> ({a.userGroup}) — v{a.versionNumber}
                        </span>
                        <span className="text-[#64748B]">{new Date(a.acceptedAtIso).toLocaleDateString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ============================================================================
// SECTION 6: DPDP ACT & DATA PROTECTION MANAGEMENT
// ============================================================================
const DPDP_TABS = [
  { id: 'requests', label: 'Data Principal Requests', subtitle: 'Access, Correction, Erasure & DPDP Grievances' },
  { id: 'consents', label: 'Consent & Withdrawal', subtitle: 'Consent records and withdrawal logs' },
  { id: 'processing', label: 'Data Processing Register', subtitle: 'Purposes, categories, legal basis & processors' },
  { id: 'retention', label: 'Data Retention Register', subtitle: 'Configurable retention periods & purge rules' },
  { id: 'breaches', label: 'Data Breach Register', subtitle: 'Incident tracking, assessment & notification log' },
  { id: 'notices', label: 'Privacy Notices', subtitle: 'Notice versions & disclosure registers' },
  { id: 'evidence', label: 'Evidence & Processors', subtitle: 'Compliance evidence & DPA/Vendor references' },
];

export function LegalDpdpPanel({
  dpdpData = {},
  backendConfigured = true,
  onRefresh,
  onNotify,
}) {
  const [subTab, setSubTab] = useState('requests');
  const [showAdd, setShowAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [form, setForm] = useState({
    title: '',
    requestType: 'Access / Information Request',
    requesterName: '',
    requesterEmail: '',
    responsibleOfficer: '',
    receivedDate: new Date().toISOString().slice(0, 10),
    deadlineDate: '',
    applicableRule: '',
    exemptionNotes: '',
    purpose: '',
    dataCategory: '',
    retentionPeriod: '',
    severity: 'MEDIUM',
    evidenceReference: '',
  });

  const activeRows = dpdpData?.[subTab] || [];
  const processorAgreements = dpdpData?.processorAgreements || [];

  const handleCreate = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await createDpdpRecord(subTab, form);
      setShowAdd(false);
      setForm((prev) => ({
        ...prev,
        title: '',
        requesterName: '',
        requesterEmail: '',
        deadlineDate: '',
        applicableRule: '',
        exemptionNotes: '',
        purpose: '',
        dataCategory: '',
        retentionPeriod: '',
        evidenceReference: '',
      }));
      onNotify?.(`DPDP ${subTab} record saved.`);
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to create DPDP record.');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = async (recordId, status) => {
    setBusy(true);
    setErr('');
    try {
      await updateDpdpRecord(subTab, recordId, { status });
      onNotify?.(`Updated DPDP record to ${status}.`);
      await onRefresh?.();
    } catch (e2) {
      setErr(e2?.message || 'Unable to update DPDP record.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-[#16324F]">
            DPDP Act &amp; Data Protection Management
          </h2>
          <p className="text-xs text-[#64748B]">
            Structured compliance registers for India&apos;s Digital Personal Data Protection framework. Requirements, exemptions, and statutory deadlines are configurable by authorized Admins — FutureZar never auto-claims legal certification.
          </p>
        </div>
        <Button variant="cta" size="sm" disabled={!backendConfigured} onClick={() => setShowAdd((s) => !s)}>
          <Plus className="h-4 w-4" /> Log {DPDP_TABS.find((t) => t.id === subTab)?.label}
        </Button>
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
        <Scale className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <span>
          <strong>Governance Notice:</strong> Compliance status is determined exclusively by authorized Legal/Compliance review of recorded evidence against applicable DPDP rules in force.
        </span>
      </div>

      {err && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
          {err}
        </div>
      )}

      {/* Sub-register Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {DPDP_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setSubTab(t.id);
              setShowAdd(false);
            }}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
              subTab === t.id
                ? 'border-[#16324F] bg-[#16324F] text-white'
                : 'border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7]'
            }`}
          >
            {t.label} ({(dpdpData?.[t.id] || []).length})
          </button>
        ))}
      </div>

      {showAdd && (
        <Card className="border-sky-200">
          <form onSubmit={handleCreate} className="space-y-3.5">
            <div className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
              New Record — {DPDP_TABS.find((t) => t.id === subTab)?.label}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Title / Summary *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Descriptive title..."
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              {subTab === 'requests' && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Request Type</label>
                  <select
                    value={form.requestType}
                    onChange={(e) => setForm({ ...form, requestType: e.target.value })}
                    className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs font-semibold"
                  >
                    <option>Access / Information Request</option>
                    <option>Correction Request</option>
                    <option>Erasure Request</option>
                    <option>Consent Withdrawal</option>
                    <option>Data Protection Grievance</option>
                  </select>
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Data Principal / Contact Name</label>
                <input
                  type="text"
                  value={form.requesterName}
                  onChange={(e) => setForm({ ...form, requesterName: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Contact Email</label>
                <input
                  type="email"
                  value={form.requesterEmail}
                  onChange={(e) => setForm({ ...form, requesterEmail: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Responsible Officer</label>
                <input
                  type="text"
                  value={form.responsibleOfficer}
                  onChange={(e) => setForm({ ...form, responsibleOfficer: e.target.value })}
                  placeholder="DPO / Compliance Officer"
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Received / Logged Date</label>
                <input
                  type="date"
                  value={form.receivedDate}
                  onChange={(e) => setForm({ ...form, receivedDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Applicable Deadline</label>
                <input
                  type="date"
                  value={form.deadlineDate}
                  onChange={(e) => setForm({ ...form, deadlineDate: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Applicable Rule / Section</label>
                <input
                  type="text"
                  value={form.applicableRule}
                  onChange={(e) => setForm({ ...form, applicableRule: e.target.value })}
                  placeholder="e.g., DPDP Act Section 11 / Rule"
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">Data Category / Retention / Evidence Ref</label>
                <input
                  type="text"
                  value={subTab === 'retention' ? form.retentionPeriod : subTab === 'evidence' ? form.evidenceReference : form.dataCategory}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      ...(subTab === 'retention'
                        ? { retentionPeriod: e.target.value }
                        : subTab === 'evidence'
                          ? { evidenceReference: e.target.value }
                          : { dataCategory: e.target.value }),
                    })
                  }
                  placeholder={subTab === 'retention' ? 'e.g., 7 years statutory tax' : 'Reference or category'}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-[#16324F]">Purpose / Exemption / Details</label>
              <textarea
                rows={2}
                value={form.purpose}
                onChange={(e) => setForm({ ...form, purpose: e.target.value })}
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowAdd(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={busy}>
                {busy ? 'Saving...' : 'Save Register Entry'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Active Register Table */}
      <Card>
        {activeRows.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#64748B]">
            <Shield className="mx-auto mb-2 h-7 w-7 text-[#159BD7]/60" />
            No entries recorded in <strong>{DPDP_TABS.find((t) => t.id === subTab)?.label}</strong> yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                  <th className="px-3 py-2">Record</th>
                  <th className="px-3 py-2">Principal / Details</th>
                  <th className="px-3 py-2">Officer</th>
                  <th className="px-3 py-2">Received / Deadline</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {activeRows.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-[#16324F]">{row.title}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {row.requestType || row.applicableRule || row.dataCategory || row.retentionPeriod || row.id}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[#475569]">
                      <div>{row.requesterName || row.purpose || row.evidenceReference || '—'}</div>
                      {row.requesterEmail && <div className="text-[11px] text-[#64748B]">{row.requesterEmail}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-[#475569]">{row.responsibleOfficer || '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-[#475569]">
                      <div>Logged: {row.receivedDate || '—'}</div>
                      {row.deadlineDate && <div className="font-semibold text-amber-800">Due: {row.deadlineDate}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <div className="flex justify-end gap-1">
                        {subTab === 'consents' && row.status !== 'WITHDRAWN' && (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleStatusUpdate(row.id, 'WITHDRAWN')}>
                            Record Withdrawal
                          </Button>
                        )}
                        {subTab !== 'consents' && row.status !== 'RESOLVED' && (
                          <Button size="sm" variant="primary" disabled={busy} onClick={() => handleStatusUpdate(row.id, 'RESOLVED')}>
                            Mark Resolved
                          </Button>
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

      {/* Linked Data Processor / Vendor Agreements under Evidence tab */}
      {subTab === 'evidence' && (
        <Card>
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
            <FileCheck2 className="h-4 w-4 text-[#159BD7]" /> Linked Data Processor &amp; Vendor Agreement Templates ({processorAgreements.length})
          </div>
          {processorAgreements.length === 0 ? (
            <p className="mt-2 text-xs text-[#64748B]">
              No Data Processing Agreements (DPA) or Vendor Agreements published yet in Agreement Management.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-[#E5EAF0]">
              {processorAgreements.map((agr) => (
                <div key={agr.agreementId || agr.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <div className="font-bold text-[#16324F]">{agr.title}</div>
                    <div className="text-[11px] text-[#64748B]">{agr.category} • Latest v{agr.latestVersionNumber}</div>
                  </div>
                  <StatusBadge status={agr.status} />
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
