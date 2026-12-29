import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BookOpen,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileSignature,
  History,
  Info,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import LegalAgreementDesigner, { createBlankAgreementModel } from './LegalAgreementDesigner';
import { LegalDpdpPanel, LegalPoliciesPanel } from './LegalPoliciesAndDpdpPanels';
import {
  LegalComplianceMonitoringPanel,
  LegalExecutionsPanel,
  LegalGrievancesPanel,
} from './LegalGrievancesAndMonitoringPanels';
import {
  AGREEMENT_CATEGORIES,
  createAgreementNewVersion,
  createAgreementTemplate,
  duplicateAgreementTemplate,
  fetchAgreementExecutions,
  fetchDpdpWorkspace,
  fetchLegalAgreements,
  fetchLegalGrievances,
  fetchLegalOverview,
  fetchLegalPolicies,
  openPrintableAgreementPdf,
  transitionAgreementVersionStatus,
  updateAgreementDraftVersion,
} from '../../services/legalGovernanceService';

const CENTER_TABS = [
  { id: 'overview', label: 'Compliance Monitoring', icon: Calendar },
  { id: 'agreements', label: 'Agreements & Designer', icon: FileSignature },
  { id: 'executions', label: 'Execution & Signed Archive', icon: FileCheck2 },
  { id: 'policies', label: 'Legal Policies', icon: BookOpen },
  { id: 'dpdp', label: 'DPDP & Data Protection', icon: Shield },
  { id: 'grievances', label: 'Grievances & Legal Notices', icon: MessageSquareWarning },
];

function StatusPill({ status }) {
  const s = String(status || '').toUpperCase();
  const cls =
    s === 'PUBLISHED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : s === 'PENDING_APPROVAL'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : s === 'ARCHIVED'
          ? 'bg-slate-100 text-slate-600 border-slate-200'
          : 'bg-sky-100 text-sky-800 border-sky-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${cls}`}>
      {s.replace(/_/g, ' ')}
    </span>
  );
}

export default function LegalGovernanceCenter({ onNotify }) {
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backendConfigured, setBackendConfigured] = useState(true);
  const [backendMsg, setBackendMsg] = useState('');
  const [banner, setBanner] = useState(null);

  // Server state (zero fabricated metrics!)
  const [overview, setOverview] = useState(null);
  const [agreementsData, setAgreementsData] = useState({ templates: [], versions: [], history: [] });
  const [executionsData, setExecutionsData] = useState([]);
  const [policiesData, setPoliciesData] = useState({ policies: [], versions: [], acceptances: [] });
  const [dpdpData, setDpdpData] = useState({});
  const [grievancesData, setGrievancesData] = useState({ grievances: [], supportTicketReferences: [] });

  // Agreement tab sub-state
  const [agrSearch, setAgrSearch] = useState('');
  const [agrCategory, setAgrCategory] = useState('ALL');
  const [agrStatus, setAgrStatus] = useState('ALL');
  const [selectedAgreementId, setSelectedAgreementId] = useState(null);
  const [designerState, setDesignerState] = useState(null); // { mode, initialModel }
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const ov = await fetchLegalOverview();
      if (!ov.backendConfigured) {
        setBackendConfigured(false);
        setBackendMsg(ov.message || 'Legal Governance API endpoints are not yet deployed on this environment.');
        setOverview(null);
        return;
      }
      setBackendConfigured(true);
      setBackendMsg('');
      setOverview(ov);

      const [agr, exe, pol, dpdp, grv] = await Promise.all([
        fetchLegalAgreements().catch(() => ({ templates: [], versions: [], history: [] })),
        fetchAgreementExecutions().catch(() => ({ executions: [] })),
        fetchLegalPolicies().catch(() => ({ policies: [], versions: [], acceptances: [] })),
        fetchDpdpWorkspace().catch(() => ({})),
        fetchLegalGrievances().catch(() => ({ grievances: [], supportTicketReferences: [] })),
      ]);

      setAgreementsData({
        templates: agr.templates || [],
        versions: agr.versions || [],
        history: agr.history || [],
      });
      setExecutionsData(exe.executions || []);
      setPoliciesData({
        policies: pol.policies || [],
        versions: pol.versions || [],
        acceptances: pol.acceptances || [],
      });
      setDpdpData(dpdp || {});
      setGrievancesData({
        grievances: grv.grievances || [],
        supportTicketReferences: grv.supportTicketReferences || [],
      });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to load Legal Governance Center.' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const canPublish = Boolean(overview?.permissions?.canPublish);

  const filteredTemplates = useMemo(() => {
    const q = agrSearch.trim().toLowerCase();
    return (agreementsData.templates || []).filter((t) => {
      if (agrCategory !== 'ALL' && t.category !== agrCategory) return false;
      if (agrStatus !== 'ALL' && t.status !== agrStatus) return false;
      if (q) {
        const hay = `${t.title} ${t.category} ${t.agreementId || t.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [agreementsData.templates, agrSearch, agrCategory, agrStatus]);

  const publishedTemplates = useMemo(
    () => (agreementsData.templates || []).filter((t) => t.status === 'PUBLISHED' && t.activeVersionId),
    [agreementsData.templates]
  );

  const selectedTemplate = (agreementsData.templates || []).find(
    (t) => (t.agreementId || t.id) === selectedAgreementId
  );
  const selectedVersions = (agreementsData.versions || []).filter(
    (v) => v.agreementId === selectedAgreementId
  );

  const handleSaveDesignerDraft = async (docPayload) => {
    setBusy(true);
    setBanner(null);
    try {
      if (designerState?.mode === 'create') {
        const res = await createAgreementTemplate(docPayload);
        setSelectedAgreementId(res.template?.agreementId || res.template?.id);
        setDesignerState({ mode: 'edit_draft', initialModel: res.version });
        setBanner({ type: 'success', text: `Agreement template "${docPayload.title}" saved as Draft v1.0.` });
      } else if (designerState?.mode === 'edit_draft') {
        const res = await updateAgreementDraftVersion(docPayload.agreementId, docPayload.versionId, docPayload);
        setDesignerState({ mode: 'edit_draft', initialModel: res.version });
        setBanner({ type: 'success', text: `Draft v${docPayload.versionNumber} updated.` });
      } else if (designerState?.mode === 'new_version') {
        const res = await createAgreementNewVersion(docPayload.agreementId, docPayload);
        setDesignerState({ mode: 'edit_draft', initialModel: res.version });
        setBanner({ type: 'success', text: `New editable Draft v${res.version?.versionNumber} created.` });
      }
      onNotify?.('Agreement template draft saved.');
      await loadAll({ silent: true });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to save agreement draft.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVersionTransition = async (agreementId, versionId, status) => {
    setBusy(true);
    setBanner(null);
    try {
      await transitionAgreementVersionStatus(agreementId, versionId, { status });
      setBanner({ type: 'success', text: `Agreement version transitioned to ${status.replace(/_/g, ' ')}.` });
      onNotify?.(`Agreement version marked ${status}.`);
      setDesignerState(null);
      await loadAll({ silent: true });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to update agreement status.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicate = async (agreementId) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await duplicateAgreementTemplate(agreementId);
      setSelectedAgreementId(res.template?.agreementId || res.template?.id);
      setBanner({ type: 'success', text: `Template duplicated as Draft v1.0 ("${res.template?.title}").` });
      onNotify?.('Agreement template duplicated.');
      await loadAll({ silent: true });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to duplicate template.' });
    } finally {
      setBusy(false);
    }
  };

  const summary = overview?.summary || {};

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-[#16324F] via-[#1C3D63] to-[#134E6F] p-6 text-white shadow-card">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100">
              <Scale className="h-3.5 w-3.5 text-[#38BDF8]" /> Legal Governance &amp; Compliance
            </span>
            {!backendConfigured && (
              <span className="rounded-full bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-200">
                Governance API: Not Configured
              </span>
            )}
          </div>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight">
            Legal, Agreements &amp; Compliance Management Center
          </h1>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-200">
            Centralized workspace for FutureZar agreements, visual template authoring, multi-portal legal policies, India DPDP data protection registers, grievances, legal notices, and deadline monitoring.
          </p>
        </div>

        <Button
          variant="outlineLight"
          size="sm"
          disabled={refreshing || loading}
          onClick={() => loadAll({ silent: true })}
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </Button>
      </div>

      {banner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            banner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {!loading && !backendConfigured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold">Legal Governance Backend Status: Not Configured</div>
            <p className="mt-0.5 leading-relaxed text-amber-900">
              {backendMsg} Deploy the updated backend worker to activate persistent templates, policies, DPDP registers, and grievance records. The Visual Agreement Designer and PDF preview remain available for inspection.
            </p>
          </div>
        </div>
      )}

      {/* Real Summary KPI Cards (Zero Fabricated Metrics) */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-6">
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Agreement Templates</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
            {backendConfigured ? summary.agreementTemplatesCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">
            {backendConfigured ? `${summary.publishedTemplatesCount || 0} published` : 'Not configured'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Awaiting Acceptance</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-[#159BD7]">
            {backendConfigured ? summary.awaitingSignaturesCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">Sent executions</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Accepted Archive</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-emerald-700">
            {backendConfigured ? summary.acceptedAgreementsCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">Immutable records</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Legal Policies</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
            {backendConfigured ? summary.policiesCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">
            {backendConfigured ? `${summary.publishedPoliciesCount || 0} published` : 'Not configured'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Open DPDP Requests</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-amber-700">
            {backendConfigured ? summary.openDpdpRequestsCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">Data principal queue</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Open Grievances</div>
          <div className="mt-1 font-display text-2xl font-extrabold text-rose-700">
            {backendConfigured ? summary.openGrievancesCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">Grievances &amp; notices</div>
        </Card>
      </div>

      {/* Section Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF0] pb-3">
        {CENTER_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setDesignerState(null);
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                active
                  ? 'bg-[#16324F] text-white shadow-sm'
                  : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7] hover:text-[#16324F]'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: COMPLIANCE MONITORING & CALENDAR */}
      {activeTab === 'overview' && (
        <LegalComplianceMonitoringPanel
          calendar={overview?.calendar || []}
          evidenceRepository={overview?.evidenceRepository || []}
          auditTrail={overview?.auditTrail || []}
          backendConfigured={backendConfigured}
        />
      )}

      {/* TAB 2: AGREEMENT MANAGEMENT & VISUAL DESIGNER */}
      {activeTab === 'agreements' && (
        <div className="space-y-5">
          {designerState ? (
            <LegalAgreementDesigner
              initialModel={designerState.initialModel}
              mode={designerState.mode}
              canPublish={canPublish}
              busy={busy}
              onSaveDraft={handleSaveDesignerDraft}
              onSubmitForApproval={(doc) =>
                handleVersionTransition(doc.agreementId, doc.versionId, 'PENDING_APPROVAL')
              }
              onPublish={(doc) => handleVersionTransition(doc.agreementId, doc.versionId, 'PUBLISHED')}
              onCreateNewVersionFromReadonly={(doc) =>
                setDesignerState({
                  mode: 'new_version',
                  initialModel: { ...doc, versionId: null, status: 'DRAFT' },
                })
              }
              onCancel={() => setDesignerState(null)}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                    Agreement Management &amp; Visual Template Library
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Author, version, duplicate, preview PDF, submit for approval, publish, and archive FutureZar agreements across all 9 legal categories.
                  </p>
                </div>
                <Button
                  variant="cta"
                  size="sm"
                  onClick={() =>
                    setDesignerState({
                      mode: 'create',
                      initialModel: createBlankAgreementModel(
                        agrCategory !== 'ALL' ? agrCategory : AGREEMENT_CATEGORIES[0]
                      ),
                    })
                  }
                >
                  <Plus className="h-4 w-4" /> Create New Agreement
                </Button>
              </div>

              <Card className="grid grid-cols-1 gap-3 p-4 md:grid-cols-12">
                <div className="relative md:col-span-5">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="text"
                    value={agrSearch}
                    onChange={(e) => setAgrSearch(e.target.value)}
                    placeholder="Search agreement templates..."
                    className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-xs"
                  />
                </div>
                <div className="md:col-span-4">
                  <select
                    value={agrCategory}
                    onChange={(e) => setAgrCategory(e.target.value)}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold"
                  >
                    <option value="ALL">All 9 Agreement Categories</option>
                    {AGREEMENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-3">
                  <select
                    value={agrStatus}
                    onChange={(e) => setAgrStatus(e.target.value)}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="DRAFT">Draft</option>
                    <option value="PUBLISHED">Published</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </div>
              </Card>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <Card className="lg:col-span-6">
                  <div className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                    Templates ({filteredTemplates.length})
                  </div>
                  {filteredTemplates.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#64748B]">
                      <FileSignature className="mx-auto mb-2 h-8 w-8 text-[#159BD7]/60" />
                      No agreement templates match this filter. Click <strong>Create New Agreement</strong> to open the Visual Designer.
                    </div>
                  ) : (
                    <div className="mt-3 divide-y divide-[#E5EAF0]">
                      {filteredTemplates.map((t) => {
                        const tid = t.agreementId || t.id;
                        return (
                          <div
                            key={tid}
                            className={`flex flex-wrap items-center justify-between gap-2 py-3 ${
                              selectedAgreementId === tid ? 'rounded-xl bg-sky-50/70 px-2.5' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedAgreementId(tid)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-extrabold text-[#16324F]">{t.title}</span>
                                <StatusPill status={t.status} />
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#64748B]">
                                {t.category} • Active: {t.activeVersionNumber ? `v${t.activeVersionNumber}` : 'None'} • Latest: v{t.latestVersionNumber}
                              </div>
                            </button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy || !backendConfigured}
                              onClick={() => handleDuplicate(tid)}
                            >
                              <Copy className="h-3.5 w-3.5" /> Duplicate
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                <Card className="lg:col-span-6">
                  {!selectedTemplate ? (
                    <div className="py-12 text-center text-xs text-[#64748B]">
                      Select an agreement template on the left to inspect its version history, open the Visual Designer, download PDF, publish, or archive.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E5EAF0] pb-3">
                        <div>
                          <h3 className="font-display text-base font-extrabold text-[#16324F]">
                            {selectedTemplate.title}
                          </h3>
                          <p className="text-xs text-[#64748B]">{selectedTemplate.category}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            const latest = selectedVersions[0] || createBlankAgreementModel(selectedTemplate.category);
                            setDesignerState({
                              mode: 'new_version',
                              initialModel: { ...latest, agreementId: selectedAgreementId, versionId: null, status: 'DRAFT' },
                            });
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" /> New Version
                        </Button>
                      </div>

                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#16324F]">
                        <History className="h-4 w-4 text-[#159BD7]" /> Version History ({selectedVersions.length})
                      </div>

                      <div className="divide-y divide-[#E5EAF0] rounded-xl border border-[#E5EAF0]">
                        {selectedVersions.map((ver) => {
                          const vid = ver.versionId || ver.id;
                          const isImmutable = ver.status === 'PUBLISHED' || ver.status === 'ARCHIVED';
                          return (
                            <div key={vid} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-[#16324F]">v{ver.versionNumber}</span>
                                  <StatusPill status={ver.status} />
                                </div>
                                <div className="text-[11px] text-[#64748B]">
                                  Created by {ver.createdByEmail || 'Admin'}
                                  {ver.publishedByEmail ? ` • Published by ${ver.publishedByEmail}` : ''}
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-1">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    setDesignerState({
                                      mode: isImmutable ? 'readonly' : 'edit_draft',
                                      initialModel: ver,
                                    })
                                  }
                                >
                                  {isImmutable ? <Eye className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
                                  {isImmutable ? 'View' : 'Edit'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openPrintableAgreementPdf(ver)}
                                >
                                  <Download className="h-3.5 w-3.5" /> PDF
                                </Button>
                                {ver.status === 'DRAFT' && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() =>
                                      handleVersionTransition(selectedAgreementId, vid, 'PENDING_APPROVAL')
                                    }
                                  >
                                    Submit
                                  </Button>
                                )}
                                {['DRAFT', 'PENDING_APPROVAL'].includes(ver.status) && canPublish && (
                                  <Button
                                    size="sm"
                                    variant="cta"
                                    disabled={busy}
                                    onClick={() => handleVersionTransition(selectedAgreementId, vid, 'PUBLISHED')}
                                  >
                                    Publish
                                  </Button>
                                )}
                                {ver.status === 'PUBLISHED' && canPublish && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => handleVersionTransition(selectedAgreementId, vid, 'ARCHIVED')}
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
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: AGREEMENT EXECUTION & SIGNED ARCHIVE */}
      {activeTab === 'executions' && (
        <LegalExecutionsPanel
          executions={executionsData}
          publishedTemplates={publishedTemplates}
          backendConfigured={backendConfigured}
          onRefresh={() => loadAll({ silent: true })}
          onNotify={onNotify}
        />
      )}

      {/* TAB 4: LEGAL POLICIES */}
      {activeTab === 'policies' && (
        <LegalPoliciesPanel
          policies={policiesData.policies}
          versions={policiesData.versions}
          acceptances={policiesData.acceptances}
          canPublish={canPublish}
          backendConfigured={backendConfigured}
          onRefresh={() => loadAll({ silent: true })}
          onNotify={onNotify}
        />
      )}

      {/* TAB 5: DPDP & DATA PROTECTION */}
      {activeTab === 'dpdp' && (
        <LegalDpdpPanel
          dpdpData={dpdpData}
          backendConfigured={backendConfigured}
          onRefresh={() => loadAll({ silent: true })}
          onNotify={onNotify}
        />
      )}

      {/* TAB 6: GRIEVANCES & LEGAL NOTICES */}
      {activeTab === 'grievances' && (
        <LegalGrievancesPanel
          grievances={grievancesData.grievances}
          supportTicketReferences={grievancesData.supportTicketReferences}
          backendConfigured={backendConfigured}
          onRefresh={() => loadAll({ silent: true })}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
