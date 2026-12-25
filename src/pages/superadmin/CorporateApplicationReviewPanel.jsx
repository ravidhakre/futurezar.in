import React, { useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  History,
  Loader2,
  Mail,
  MessageSquarePlus,
  Phone,
  Power,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import { FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  CORPORATE_APPLICATION_STATUSES,
  decideCorporateApplication,
  toggleApprovedCorporateStatus,
} from '../../services/corporateApplicationService';

const INITIAL_CORP_ADMIN_DATA = {
  appsRaw: [],
  approvedRaw: [],
  clientsRaw: [],
  historyRaw: [],
};

function formatDateDisplay(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CorporateApplicationReviewPanel({ onNotify }) {
  const [subTab, setSubTab] = useState('applications'); // applications | approved
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [selectedApp, setSelectedApp] = useState(null);
  const [decisionStatus, setDecisionStatus] = useState('Approved');
  const [adminNotes, setAdminNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [additionalInfoRequest, setAdditionalInfoRequest] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Lazy Firestore subscriptions — ONLY mounted when Super Admin opens Corporate Client Management
  const { data: raw, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db) return null;
      return {
        appsRaw: { type: 'collection', query: query(collection(db, 'corporate_applications'), limit(300)) },
        approvedRaw: { type: 'collection', query: query(collection(db, 'approved_corporate_clients'), limit(250)) },
        clientsRaw: { type: 'collection', query: query(collection(db, 'corporate_clients'), limit(250)) },
        historyRaw: { type: 'collection', query: query(collection(db, 'corporate_application_history'), limit(400)) },
      };
    },
    INITIAL_CORP_ADMIN_DATA,
    []
  );

  const applications = useMemo(() => {
    return (raw.appsRaw || [])
      .map((a) => ({
        ...a,
        submittedAtIso: serializeSnapshotTimestamp(a.submittedAt) || serializeSnapshotTimestamp(a.createdAt) || '',
        approvedAtIso: serializeSnapshotTimestamp(a.approvedAt) || '',
        rejectedAtIso: serializeSnapshotTimestamp(a.rejectedAt) || '',
      }))
      .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));
  }, [raw.appsRaw]);

  const approvedClients = useMemo(() => {
    const profileByUid = new Map();
    for (const c of raw.clientsRaw || []) {
      profileByUid.set(c.ownerUid || c.id, c);
    }
    return (raw.approvedRaw || [])
      .map((ac) => {
        const uid = ac.clientUid || ac.id;
        const prof = profileByUid.get(uid) || {};
        return {
          ...prof,
          ...ac,
          clientUid: uid,
          approvedAtIso: serializeSnapshotTimestamp(ac.approvedAt) || '',
        };
      })
      .sort((a, b) => String(b.approvedAtIso || '').localeCompare(String(a.approvedAtIso || '')));
  }, [raw.approvedRaw, raw.clientsRaw]);

  const historyByAppId = useMemo(() => {
    const map = new Map();
    for (const h of raw.historyRaw || []) {
      const key = h.applicationId || h.applicantUid;
      if (!key) continue;
      const entry = { ...h, createdAtIso: serializeSnapshotTimestamp(h.createdAt) || '' };
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
    for (const list of map.values()) {
      list.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
    }
    return map;
  }, [raw.historyRaw]);

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (q) {
        const hay = `${a.companyName || ''} ${a.contactPerson || ''} ${a.businessEmail || ''} ${a.applicationRef || ''} ${a.industry || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [applications, statusFilter, search]);

  const filteredApproved = useMemo(() => {
    const q = search.trim().toLowerCase();
    return approvedClients.filter((c) => {
      if (!q) return true;
      const hay = `${c.companyName || ''} ${c.contactPerson || ''} ${c.businessEmail || ''} ${c.industry || ''} ${c.location || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [approvedClients, search]);

  const counts = useMemo(() => {
    return {
      totalApps: applications.length,
      pending: applications.filter((a) => ['Pending', 'Under Review'].includes(a.status)).length,
      infoRequested: applications.filter((a) => a.status === 'Additional Information Required').length,
      approved: approvedClients.length,
    };
  }, [applications, approvedClients]);

  const openReviewModal = (app) => {
    setSelectedApp(app);
    setDecisionStatus('Approved');
    setAdminNotes(app.adminNotes || '');
    setRejectionReason(app.rejectionReason || '');
    setAdditionalInfoRequest(app.additionalInfoRequest || '');
    setFormError('');
  };

  const handleDecisionSubmit = async (e) => {
    e.preventDefault();
    if (!selectedApp) return;
    setFormError('');
    setSubmitting(true);
    try {
      await decideCorporateApplication({
        application: selectedApp,
        nextStatus: decisionStatus,
        adminNotes,
        rejectionReason,
        additionalInfoRequest,
      });
      onNotify?.({
        type: 'success',
        text: `Corporate application ${selectedApp.applicationRef || selectedApp.companyName} marked ${decisionStatus}.`,
      });
      setSelectedApp(null);
    } catch (err) {
      setFormError(err?.message || 'Unable to save corporate application decision.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAccountStatus = async (client) => {
    const next = client.accountStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    try {
      await toggleApprovedCorporateStatus(client.clientUid, next, client.companyName);
      onNotify?.({
        type: 'success',
        text: `${client.companyName} account set to ${next}.`,
      });
    } catch (err) {
      onNotify?.({
        type: 'error',
        text: err?.message || 'Unable to update corporate client account status.',
      });
    }
  };

  const selectedHistory = selectedApp
    ? historyByAppId.get(selectedApp.id) || historyByAppId.get(selectedApp.applicantUid) || []
    : [];

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
            <Building2 className="h-3.5 w-3.5 text-[#38BDF8]" /> Corporate Client Onboarding &amp; Governance
          </span>
          <LiveStatusBadge status={syncStatus} />
        </div>
        <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
          Corporate Client Management
        </h1>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
          Review incoming Client applications from `corporate_applications`, approve verified enterprise accounts into `approved_corporate_clients`, request clarifying info, or manage active corporate access.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="Applications" value={String(counts.totalApps)} subtitle="All requests" tone="navy" icon={Building2} />
        <KpiCard label="Pending Review" value={String(counts.pending)} subtitle="Awaiting review" tone="orange" icon={Clock} />
        <KpiCard label="More Info" value={String(counts.infoRequested)} subtitle="Waiting on client" tone="sky" icon={MessageSquarePlus} />
        <KpiCard label="Approved Clients" value={String(counts.approved)} subtitle="Active & pending" tone="sky" icon={ShieldCheck} />
      </div>

      {/* Sub-Tabs & Filters */}
      <Card className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSubTab('applications')}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                subTab === 'applications'
                  ? 'bg-[#159BD7] text-white'
                  : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F] hover:border-[#159BD7]'
              }`}
            >
              Client Applications ({applications.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('approved')}
              className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                subTab === 'approved'
                  ? 'bg-[#159BD7] text-white'
                  : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F] hover:border-[#159BD7]'
              }`}
            >
              Approved Corporate Clients ({approvedClients.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {subTab === 'applications' && (
              <select
                aria-label="Filter Corporate Application Status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
              >
                <option value="ALL">All Statuses</option>
                {CORPORATE_APPLICATION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            )}
            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search company, contact, ref..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
            <span>Loading corporate applications...</span>
          </div>
        ) : subTab === 'applications' ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Company &amp; Ref</th>
                  <th className="px-3.5 py-3">Contact</th>
                  <th className="px-3.5 py-3">Industry / Size</th>
                  <th className="px-3.5 py-3">Submitted</th>
                  <th className="px-3.5 py-3">Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredApps.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No corporate client applications found.
                    </td>
                  </tr>
                ) : (
                  filteredApps.map((app) => (
                    <tr key={app.id} className="hover:bg-[#EAF7FF]/25">
                      <td className="px-3.5 py-3">
                        <div className="font-bold text-[#16324F]">{app.companyName}</div>
                        <div className="text-[11px] text-[#64748B]">{app.applicationRef || app.id}</div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-semibold text-[#16324F]">{app.contactPerson}</div>
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <Mail className="h-3 w-3 text-[#159BD7]" /> {app.businessEmail}
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <Phone className="h-3 w-3" /> {app.mobile || '—'}
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <Badge variant="sky">{app.industry || 'Enterprise AI'}</Badge>
                        <div className="mt-1 text-[11px] text-[#64748B]">
                          {app.companySize || '—'} • {app.location || '—'}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-[#64748B]">
                        {formatDateDisplay(app.submittedAtIso)}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3">
                        <Badge autoStatus>{app.status || 'Pending'}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <Button size="sm" variant="primary" onClick={() => openReviewModal(app)}>
                          <Eye className="h-3.5 w-3.5" /> Review
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Company</th>
                  <th className="px-3.5 py-3">Contact</th>
                  <th className="px-3.5 py-3">Industry / Location</th>
                  <th className="px-3.5 py-3">Account Status</th>
                  <th className="px-3.5 py-3 text-right">Access Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredApproved.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No approved corporate clients yet.
                    </td>
                  </tr>
                ) : (
                  filteredApproved.map((c) => (
                    <tr key={c.clientUid} className="hover:bg-[#EAF7FF]/25">
                      <td className="px-3.5 py-3">
                        <div className="font-bold text-[#16324F]">{c.companyName}</div>
                        <div className="text-[11px] text-[#64748B]">{c.applicationRef || c.clientUid}</div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-semibold text-[#16324F]">{c.contactPerson}</div>
                        <div className="text-[11px] text-[#64748B]">{c.businessEmail}</div>
                      </td>
                      <td className="px-3.5 py-3">
                        <Badge variant="sky">{c.industry || 'Enterprise AI'}</Badge>
                        <div className="mt-1 text-[11px] text-[#64748B]">{c.location || '—'}</div>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3">
                        <Badge
                          variant={
                            c.accountStatus === 'ACTIVE'
                              ? 'success'
                              : c.accountStatus === 'SUSPENDED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {c.accountStatus || 'PENDING_ACTIVATION'}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <Button
                          size="sm"
                          variant={c.accountStatus === 'SUSPENDED' ? 'primary' : 'outline'}
                          onClick={() => handleToggleAccountStatus(c)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {c.accountStatus === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* APPLICATION REVIEW MODAL */}
      <Modal
        isOpen={Boolean(selectedApp)}
        onClose={() => setSelectedApp(null)}
        title={selectedApp ? `Corporate Application — ${selectedApp.companyName}` : ''}
        subtitle={selectedApp ? `Ref: ${selectedApp.applicationRef || selectedApp.id} • Current Status: ${selectedApp.status}` : ''}
        size="lg"
      >
        {selectedApp && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:grid-cols-3">
              <div>
                <div className="text-[#64748B]">Contact Person</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selectedApp.contactPerson}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Business Email</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selectedApp.businessEmail}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Mobile</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selectedApp.mobile || '—'}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Industry</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selectedApp.industry || '—'}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Company Size</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selectedApp.companySize || '—'}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Location</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selectedApp.location || '—'}</div>
              </div>
              {selectedApp.projectSummary && (
                <div className="col-span-2 sm:col-span-3">
                  <div className="text-[#64748B]">Project Summary</div>
                  <p className="mt-0.5 whitespace-pre-line text-[#334155]">{selectedApp.projectSummary}</p>
                </div>
              )}
              {selectedApp.additionalInfoResponse && (
                <div className="col-span-2 sm:col-span-3 rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-3">
                  <div className="font-bold text-[#16324F]">Applicant Response to Info Request</div>
                  <p className="mt-1 text-[#334155]">{selectedApp.additionalInfoResponse}</p>
                </div>
              )}
            </div>

            <form onSubmit={handleDecisionSubmit} className="space-y-4 rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <div className="font-bold text-[#16324F]">Super Admin Review Action</div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  { id: 'Approved', label: 'Approve Client', icon: CheckCircle2, cls: 'border-emerald-500 bg-emerald-50 text-emerald-900' },
                  { id: 'Additional Information Required', label: 'Request More Info', icon: MessageSquarePlus, cls: 'border-sky-500 bg-sky-50 text-sky-900' },
                  { id: 'Rejected', label: 'Reject Application', icon: XCircle, cls: 'border-rose-500 bg-rose-50 text-rose-900' },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const active = decisionStatus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDecisionStatus(opt.id);
                        setFormError('');
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                        active ? opt.cls : 'border-[#E5EAF0] bg-[#F8FAFC] text-[#475569] hover:border-[#159BD7]'
                      }`}
                    >
                      <Icon className="h-4 w-4" /> {opt.label}
                    </button>
                  );
                })}
              </div>

              {decisionStatus === 'Rejected' && (
                <FormTextarea
                  label="Rejection Reason (Required)"
                  required
                  rows={2}
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Provide clear reason for rejecting this corporate client application..."
                />
              )}

              {decisionStatus === 'Additional Information Required' && (
                <FormTextarea
                  label="Information Requested from Client (Required)"
                  required
                  rows={2}
                  value={additionalInfoRequest}
                  onChange={(e) => setAdditionalInfoRequest(e.target.value)}
                  placeholder="Specify GST/company verification details or project scope questions..."
                />
              )}

              <FormTextarea
                label="Internal Admin Notes (Optional)"
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Internal audit notes..."
              />

              {formError && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setSelectedApp(null)}>
                  Cancel
                </Button>
                <Button type="submit" variant="cta" size="sm" disabled={submitting}>
                  {submitting ? 'Saving...' : `Confirm: ${decisionStatus}`}
                </Button>
              </div>
            </form>

            {/* Immutable Application History */}
            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div className="flex items-center gap-1.5 font-bold text-[#16324F]">
                <History className="h-4 w-4 text-[#159BD7]" /> Application Audit History ({selectedHistory.length})
              </div>
              {selectedHistory.length === 0 ? (
                <p className="mt-2 text-[11px] text-[#64748B]">No history entries yet.</p>
              ) : (
                <div className="mt-2.5 space-y-2">
                  {selectedHistory.map((h) => (
                    <div key={h.id} className="rounded-xl border border-[#E5EAF0] bg-white p-2.5">
                      <div className="flex flex-wrap justify-between gap-2 font-semibold text-[#16324F]">
                        <span>{h.action} ({h.previousStatus || 'NEW'} → {h.newStatus})</span>
                        <span className="text-[11px] font-normal text-[#64748B]">{formatDateDisplay(h.createdAtIso)}</span>
                      </div>
                      {h.note && <p className="mt-1 text-[11px] text-[#475569]">{h.note}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
