import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  Filter,
  Mail,
  Power,
  Search,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import { FormInput } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  checkOfficialEmailConfigStatus,
  decideVendorApplication,
  toggleApprovedVendorStatus,
} from '../../services/vendorApplicationService';

const INITIAL_VENDOR_ADMIN_DATA = {
  appsRaw: [],
  approvedRaw: [],
  vendorsRaw: [],
  historyRaw: [],
  emailLogsRaw: [],
  teamMembersRaw: [],
  tasksRaw: [],
  workReportsRaw: [],
};

export default function SuperAdminVendorManagementPanel({ onNotify, initialView = 'applications' }) {
  const [view, setView] = useState(initialView || 'applications');
  useEffect(() => {
    if (initialView) setView(initialView);
  }, [initialView]);
  const [emailStatus, setEmailStatus] = useState(null);

  const { data: raw, syncStatus } = useRealtimeBundle(
    () => {
      if (!db) return null;
      return {
        appsRaw: { type: 'collection', query: query(collection(db, 'vendor_applications'), limit(300)) },
        approvedRaw: { type: 'collection', query: query(collection(db, 'approved_vendors'), limit(250)) },
        vendorsRaw: { type: 'collection', query: query(collection(db, 'vendors'), limit(250)) },
        historyRaw: { type: 'collection', query: query(collection(db, 'vendor_application_history'), limit(300)) },
        emailLogsRaw: { type: 'collection', query: query(collection(db, 'vendor_email_logs'), limit(200)) },
        teamMembersRaw: { type: 'collection', query: query(collection(db, 'vendor_team_members'), limit(300)) },
        tasksRaw: { type: 'collection', query: query(collection(db, 'vendor_tasks'), limit(300)) },
        workReportsRaw: { type: 'collection', query: query(collection(db, 'vendor_work_reports'), limit(300)) },
      };
    },
    INITIAL_VENDOR_ADMIN_DATA,
    []
  );

  useEffect(() => {
    checkOfficialEmailConfigStatus().then(setEmailStatus).catch(() => {});
  }, []);

  const data = useMemo(() => {
    const applications = (raw.appsRaw || [])
      .map((a) => ({
        ...a,
        submittedAtIso: serializeSnapshotTimestamp(a.submittedAt) || a.createdAtIso || '',
        approvedAtIso: serializeSnapshotTimestamp(a.approvedAt) || '',
        rejectedAtIso: serializeSnapshotTimestamp(a.rejectedAt) || '',
      }))
      .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));

    const approvedMap = new Map();
    for (const av of raw.approvedRaw || []) {
      approvedMap.set(av.vendorUid || av.id, {
        ...av,
        vendorUid: av.vendorUid || av.id,
        approvedAtIso: serializeSnapshotTimestamp(av.approvedAt) || av.createdAtIso || '',
      });
    }
    for (const v of raw.vendorsRaw || []) {
      const vUid = v.ownerUid || v.id;
      const existing = approvedMap.get(vUid);
      if (existing) {
        approvedMap.set(vUid, { ...v, ...existing, vendorUid: vUid });
      } else {
        approvedMap.set(vUid, {
          ...v,
          vendorUid: vUid,
          accountStatus: v.approvalStatus === 'suspended' ? 'SUSPENDED' : 'ACTIVE',
          approvedAtIso: v.createdAtIso || '',
        });
      }
    }

    const approvedVendors = Array.from(approvedMap.values()).sort((a, b) =>
      String(b.approvedAtIso || '').localeCompare(String(a.approvedAtIso || ''))
    );

    const history = [...(raw.historyRaw || [])].sort((a, b) =>
      String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))
    );
    const emailLogs = [...(raw.emailLogsRaw || [])].sort((a, b) =>
      String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))
    );

    return {
      applications,
      approvedVendors,
      history,
      emailLogs,
      teamMembers: raw.teamMembersRaw || [],
      tasks: raw.tasksRaw || [],
      workReports: raw.workReportsRaw || [],
    };
  }, [raw]);

  const loadAll = () => Promise.resolve();

  // Filters for Applications view
  const [statusFilter, setStatusFilter] = useState('Pending');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Modals & action states
  const [selectedApp, setSelectedApp] = useState(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [additionalInfoPrompt, setAdditionalInfoPrompt] = useState('');
  const [approveConfirmApp, setApproveConfirmApp] = useState(null);
  const [rejectModalApp, setRejectModalApp] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [selectedVendorProfile, setSelectedVendorProfile] = useState(null);
  const [selectedVendorMember, setSelectedVendorMember] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const counts = useMemo(() => {
    const pending = data.applications.filter((a) =>
      ['Pending', 'Under Review', 'Additional Information Required'].includes(a.status)
    ).length;
    const approvedApps = data.applications.filter((a) => a.status === 'Approved').length;
    const rejectedApps = data.applications.filter((a) => a.status === 'Rejected').length;
    return {
      pending,
      approvedApps,
      rejectedApps,
      approvedVendors: data.approvedVendors.length,
    };
  }, [data.applications, data.approvedVendors]);

  const filteredApplications = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.applications.filter((app) => {
      if (statusFilter === 'Pending') {
        if (!['Pending', 'Under Review', 'Additional Information Required'].includes(app.status)) {
          return false;
        }
      } else if (statusFilter !== 'ALL' && app.status !== statusFilter) {
        return false;
      }
      const subYmd = app.submittedAtIso ? app.submittedAtIso.slice(0, 10) : '';
      if (fromDate && (!subYmd || subYmd < fromDate)) return false;
      if (toDate && (!subYmd || subYmd > toDate)) return false;
      if (q) {
        const hay = `${app.applicationRef} ${app.id} ${app.businessName} ${app.ownerName} ${app.email} ${app.mobile} ${app.city} ${app.state}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.applications, statusFilter, search, fromDate, toDate]);

  const appHistory = useMemo(() => {
    if (!selectedApp) return [];
    return data.history.filter(
      (h) => h.applicationId === selectedApp.id || (selectedApp.applicationRef && h.applicationRef === selectedApp.applicationRef)
    );
  }, [data.history, selectedApp]);

  const vendorProfileContext = useMemo(() => {
    if (!selectedVendorProfile) return null;
    const vUid = selectedVendorProfile.vendorUid || selectedVendorProfile.id;
    return {
      team: data.teamMembers.filter((m) => m.vendorUid === vUid),
      tasks: data.tasks.filter((t) => t.vendorUid === vUid),
      reports: data.workReports.filter((r) => r.vendorUid === vUid),
    };
  }, [selectedVendorProfile, data.teamMembers, data.tasks, data.workReports]);

  const openDetails = (app) => {
    setSelectedApp(app);
    setAdminNotes(app.adminNotes || '');
    setAdditionalInfoPrompt(app.additionalInfoRequest || '');
    setActionError('');
  };

  const formatEmailOutcome = (emailResult) => {
    if (!emailResult) return '';
    if (emailResult.delivered) {
      return ` Official email delivered via ${emailResult.provider?.toUpperCase()} from admin@futurezar.ai.`;
    }
    return ` Official email NOT sent (${emailResult.status}: ${emailResult.message}).`;
  };

  const handleConfirmApprove = async () => {
    if (!approveConfirmApp) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await decideVendorApplication({
        application: approveConfirmApp,
        nextStatus: 'Approved',
        adminNotes,
      });
      setApproveConfirmApp(null);
      setSelectedApp(null);
      if (onNotify) {
        onNotify(
          `Approved ${approveConfirmApp.businessName} (${approveConfirmApp.applicationRef}).${formatEmailOutcome(res.emailResult)}`
        );
      }
      await loadAll();
    } catch (err) {
      setActionError(err?.message || 'Unable to approve application.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (e) => {
    e.preventDefault();
    if (!rejectModalApp) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await decideVendorApplication({
        application: rejectModalApp,
        nextStatus: 'Rejected',
        adminNotes,
        rejectionReason,
      });
      setRejectModalApp(null);
      setRejectionReason('');
      setSelectedApp(null);
      if (onNotify) {
        onNotify(
          `Rejected ${rejectModalApp.businessName} (${rejectModalApp.applicationRef}).${formatEmailOutcome(res.emailResult)}`
        );
      }
      await loadAll();
    } catch (err) {
      setActionError(err?.message || 'Unable to reject application.');
    } finally {
      setBusy(false);
    }
  };

  const handleIntermediateStatus = async (app, nextStatus) => {
    setBusy(true);
    setActionError('');
    try {
      const res = await decideVendorApplication({
        application: app,
        nextStatus,
        adminNotes,
        additionalInfoRequest: additionalInfoPrompt,
      });
      setSelectedApp(null);
      if (onNotify) {
        onNotify(
          `Updated ${app.applicationRef} to "${nextStatus}".${formatEmailOutcome(res.emailResult)}`
        );
      }
      await loadAll();
    } catch (err) {
      setActionError(err?.message || 'Unable to update application status.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVendorAccount = async (vendor) => {
    const next = vendor.accountStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    try {
      await toggleApprovedVendorStatus(vendor.vendorUid || vendor.id, next, vendor.businessName);
      if (onNotify) onNotify(`Set ${vendor.businessName} account status to ${next}.`);
      await loadAll();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to toggle vendor account status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Vendor Management</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Review Vendor applications, approve or reject with permanent audit logs, trigger official emails from <strong>admin@futurezar.ai</strong>, and oversee approved Vendor teams.
          </p>
        </div>
        <LiveStatusBadge status={syncStatus} />
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Pending Review Queue" value={String(counts.pending)} subtitle="Pending / Under Review / Info Needed" tone="orange" icon={Clock} />
        <KpiCard label="Approved Vendors" value={String(counts.approvedVendors)} subtitle="Active & awaiting activation" tone="sky" icon={Building2} />
        <KpiCard label="Approved Applications" value={String(counts.approvedApps)} subtitle="Total approvals recorded" tone="navy" icon={CheckCircle2} />
        <KpiCard label="Rejected Applications" value={String(counts.rejectedApps)} subtitle="Recorded with mandatory reason" tone="navy" icon={XCircle} />
      </div>

      {/* Honest Server-Side Email Provider Status Banner */}
      {emailStatus && (
        <div
          className={`flex items-start gap-2.5 rounded-2xl border p-4 text-xs ${
            emailStatus.configured
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-950'
          }`}
        >
          <Mail className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-bold">
              Official Email Sender: FutureZar Operations &lt;admin@futurezar.ai&gt; —{' '}
              {emailStatus.configured
                ? `CONNECTED (${String(emailStatus.provider).toUpperCase()})`
                : 'SERVER CREDENTIALS NOT YET CONFIGURED IN VERCEL'}
            </div>
            <p className="mt-0.5 opacity-90">
              {emailStatus.configured
                ? 'Approval, rejection, and application confirmation emails will be dispatched automatically via the secure Vercel server endpoint.'
                : 'Application approvals and rejections still save cleanly to Firestore, and every delivery attempt is truthfully logged as PROVIDER_NOT_CONFIGURED until Hostinger SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER=admin@futurezar.ai, SMTP_PASS) or RESEND_API_KEY is added to Vercel Server Environment Variables.'}
            </p>
          </div>
        </div>
      )}

      {/* Main View Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setView('applications')}
          className={`rounded-xl px-4 py-2 text-xs font-bold ${
            view === 'applications'
              ? 'bg-[#16324F] text-white'
              : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
          }`}
        >
          Pending &amp; All Applications ({data.applications.length})
        </button>
        <button
          type="button"
          onClick={() => setView('approved')}
          className={`rounded-xl px-4 py-2 text-xs font-bold ${
            view === 'approved'
              ? 'bg-[#16324F] text-white'
              : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
          }`}
        >
          Approved Vendors ({data.approvedVendors.length})
        </button>
        <button
          type="button"
          onClick={() => setView('email-logs')}
          className={`rounded-xl px-4 py-2 text-xs font-bold ${
            view === 'email-logs'
              ? 'bg-[#16324F] text-white'
              : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
          }`}
        >
          Official Email Logs ({data.emailLogs.length})
        </button>
      </div>

      {/* VIEW A: PENDING & ALL VENDOR APPLICATIONS */}
      {view === 'applications' && (
        <div className="space-y-4">
          <Card>
            <div className="mb-3 flex items-center gap-2 text-xs font-bold text-[#16324F]">
              <Filter className="h-4 w-4 text-[#159BD7]" /> Filter Applications
            </div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {[
                { id: 'Pending', label: `Pending Queue (${counts.pending})` },
                { id: 'Approved', label: `Approved (${counts.approvedApps})` },
                { id: 'Rejected', label: `Rejected (${counts.rejectedApps})` },
                { id: 'ALL', label: `All (${data.applications.length})` },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    statusFilter === pill.id
                      ? 'bg-[#159BD7] text-white'
                      : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="relative sm:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  placeholder="Search by Application ID, business name, owner, email, or mobile..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] py-2 pl-8 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                />
              </div>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                aria-label="From date"
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                aria-label="To date"
              />
            </div>
          </Card>

          <Card className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">Application ID</th>
                    <th className="px-4 py-3">Vendor Business Name</th>
                    <th className="px-4 py-3">Owner Name</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Mobile</th>
                    <th className="px-4 py-3">City / State</th>
                    <th className="px-4 py-3">Registration Date</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] bg-white">
                  {filteredApplications.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-10 text-center text-sm text-[#64748B]">
                        No Vendor applications found matching the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredApplications.map((app) => (
                      <tr key={app.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-[#159BD7]">
                          {app.applicationRef || app.id.slice(0, 12)}
                        </td>
                        <td className="px-4 py-3 font-bold text-[#16324F]">{app.businessName}</td>
                        <td className="px-4 py-3">{app.ownerName}</td>
                        <td className="px-4 py-3 text-[#64748B]">{app.email}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">{app.mobile}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                          {[app.city, app.state].filter(Boolean).join(', ') || '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                          {app.submittedAtIso ? new Date(app.submittedAtIso).toLocaleDateString('en-IN') : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge autoStatus>{app.status}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDetails(app)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#EAF7FF]"
                            >
                              <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> View Details
                            </button>
                            {app.status !== 'Approved' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdminNotes(app.adminNotes || '');
                                  setApproveConfirmApp(app);
                                  setActionError('');
                                }}
                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                Approve
                              </button>
                            )}
                            {app.status !== 'Rejected' && app.status !== 'Approved' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdminNotes(app.adminNotes || '');
                                  setRejectionReason('');
                                  setRejectModalApp(app);
                                  setActionError('');
                                }}
                                className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* VIEW B: APPROVED VENDORS */}
      {view === 'approved' && (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">Vendor Business Name</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Mobile</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Team Size</th>
                  <th className="px-4 py-3">Approval Date</th>
                  <th className="px-4 py-3">Account Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {data.approvedVendors.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No approved vendors yet. Approve a pending application to activate a Vendor Partner.
                    </td>
                  </tr>
                ) : (
                  data.approvedVendors.map((v) => (
                    <tr key={v.vendorUid || v.id} className="hover:bg-[#EAF7FF]/25">
                      <td className="px-4 py-3 font-bold text-[#16324F]">{v.businessName || v.id}</td>
                      <td className="px-4 py-3">{v.ownerName || '—'}</td>
                      <td className="px-4 py-3 text-[#64748B]">{v.email || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">{v.mobile || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                        {[v.city, v.state].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{v.teamSize || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                        {v.approvedAtIso ? new Date(v.approvedAtIso).toLocaleDateString('en-IN') : '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge
                          variant={
                            v.accountStatus === 'ACTIVE'
                              ? 'success'
                              : v.accountStatus === 'SUSPENDED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {v.accountStatus || 'PENDING_ACTIVATION'}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedVendorProfile(v)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2.5 py-1 text-[11px] font-semibold text-[#159BD7] hover:bg-[#EAF7FF]"
                          >
                            <Users className="h-3.5 w-3.5" /> Open Profile
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleVendorAccount(v)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#F5F8FA]"
                          >
                            <Power className="h-3 w-3" /> {v.accountStatus === 'SUSPENDED' ? 'Activate' : 'Suspend'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* VIEW C: OFFICIAL EMAIL LOGS */}
      {view === 'email-logs' && (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Application Ref</th>
                  <th className="px-4 py-3">Template</th>
                  <th className="px-4 py-3">Recipient</th>
                  <th className="px-4 py-3">Delivery Status</th>
                  <th className="px-4 py-3">Provider / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {data.emailLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#64748B]">
                      No official email dispatch attempts logged yet.
                    </td>
                  </tr>
                ) : (
                  data.emailLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                        {log.createdAtIso ? new Date(log.createdAtIso).toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-[#16324F]">
                        {log.applicationRef || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold">{log.template}</td>
                      <td className="px-4 py-3 text-[#64748B]">{log.recipientEmail}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge variant={log.delivered ? 'success' : 'warning'}>{log.status}</Badge>
                      </td>
                      <td className="max-w-[260px] truncate px-4 py-3 text-[#64748B]" title={log.detail || ''}>
                        {log.provider !== 'none' ? `${log.provider} (${log.messageId || 'ok'})` : log.detail}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* APPLICATION DETAILS MODAL */}
      <Modal
        isOpen={Boolean(selectedApp)}
        onClose={() => setSelectedApp(null)}
        title={selectedApp ? `Vendor Application — ${selectedApp.businessName}` : 'Application Details'}
        subtitle={selectedApp ? `Ref: ${selectedApp.applicationRef} • Status: ${selectedApp.status}` : ''}
      >
        {selectedApp && (
          <div className="space-y-4 text-xs">
            {actionError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" /> {actionError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
              <div><span className="text-[#64748B]">Business Name:</span> <strong className="block text-[#16324F]">{selectedApp.businessName}</strong></div>
              <div><span className="text-[#64748B]">Owner Name:</span> <strong className="block text-[#16324F]">{selectedApp.ownerName}</strong></div>
              <div><span className="text-[#64748B]">Email:</span> <strong className="block text-[#16324F]">{selectedApp.email}</strong></div>
              <div><span className="text-[#64748B]">Mobile:</span> <strong className="block text-[#16324F]">{selectedApp.mobile}</strong></div>
              <div><span className="text-[#64748B]">Business Type:</span> <strong className="block text-[#16324F]">{selectedApp.businessType || '—'}</strong></div>
              <div><span className="text-[#64748B]">GST Number:</span> <strong className="block text-[#16324F]">{selectedApp.gstNumber || 'Not provided'}</strong></div>
              <div><span className="text-[#64748B]">Location:</span> <strong className="block text-[#16324F]">{[selectedApp.city, selectedApp.state].filter(Boolean).join(', ')}</strong></div>
              <div><span className="text-[#64748B]">Team Size:</span> <strong className="block text-[#16324F]">{selectedApp.teamSize}</strong></div>
              <div className="col-span-2"><span className="text-[#64748B]">Industry Experience:</span> <strong className="block text-[#16324F]">{selectedApp.industryExperience}</strong></div>
              {selectedApp.additionalInfoResponse && (
                <div className="col-span-2 rounded-xl border border-[#159BD7]/25 bg-white p-3">
                  <span className="font-bold text-[#159BD7]">Vendor&apos;s Submitted Additional Info:</span>
                  <p className="mt-1 text-[#16324F]">{selectedApp.additionalInfoResponse}</p>
                </div>
              )}
              {selectedApp.rejectionReason && (
                <div className="col-span-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
                  <strong>Rejection Reason:</strong> {selectedApp.rejectionReason}
                </div>
              )}
            </div>

            <FormInput
              label="Internal Admin Notes"
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Internal review remarks (recorded in Firestore)"
            />

            {selectedApp.status !== 'Approved' && selectedApp.status !== 'Rejected' && (
              <FormInput
                label="Request Additional Information (Optional — only if requesting info)"
                value={additionalInfoPrompt}
                onChange={(e) => setAdditionalInfoPrompt(e.target.value)}
                placeholder="Specify missing documents or business clarifications needed"
              />
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-[#E5EAF0] pt-3">
              {selectedApp.status === 'Pending' && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleIntermediateStatus(selectedApp, 'Under Review')}
                >
                  Mark Under Review
                </Button>
              )}
              {['Pending', 'Under Review'].includes(selectedApp.status) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleIntermediateStatus(selectedApp, 'Additional Information Required')}
                >
                  Request Additional Info
                </Button>
              )}
              {selectedApp.status !== 'Approved' && selectedApp.status !== 'Rejected' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="border-rose-200 text-rose-700 hover:bg-rose-50"
                  disabled={busy}
                  onClick={() => {
                    setRejectionReason('');
                    setRejectModalApp(selectedApp);
                  }}
                >
                  Reject Application
                </Button>
              )}
              {selectedApp.status !== 'Approved' && (
                <Button
                  size="sm"
                  variant="cta"
                  disabled={busy}
                  onClick={() => setApproveConfirmApp(selectedApp)}
                >
                  <ShieldCheck className="h-4 w-4" /> Approve Application
                </Button>
              )}
            </div>

            {/* Permanent Status History */}
            <div className="border-t border-[#E5EAF0] pt-3">
              <div className="mb-2 font-bold text-[#16324F]">Permanent Application Status History</div>
              {appHistory.length === 0 ? (
                <p className="text-[#64748B]">No history entries found.</p>
              ) : (
                <div className="max-h-36 space-y-1.5 overflow-y-auto">
                  {appHistory.map((h) => (
                    <div key={h.id} className="flex items-center justify-between rounded-lg border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-[11px]">
                      <span><strong>{h.newStatus || h.action}</strong> — {h.note}</span>
                      <span className="shrink-0 text-[#64748B]">
                        {h.createdAtIso ? new Date(h.createdAtIso).toLocaleString('en-IN') : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* APPROVAL CONFIRMATION DIALOG */}
      <Modal
        isOpen={Boolean(approveConfirmApp)}
        onClose={() => setApproveConfirmApp(null)}
        title="Confirm Vendor Application Approval"
        subtitle={approveConfirmApp ? `${approveConfirmApp.businessName} (${approveConfirmApp.applicationRef})` : ''}
      >
        {approveConfirmApp && (
          <div className="space-y-4 text-xs">
            {actionError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" /> {actionError}
              </div>
            )}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 leading-relaxed">
              Approving <strong>{approveConfirmApp.businessName}</strong> will:
              <ul className="mt-2 list-disc pl-4 space-y-1">
                <li>Mark application <strong>{approveConfirmApp.applicationRef}</strong> as <strong>Approved</strong> with your Super Admin UID.</li>
                <li>Create the authorized <code>approved_vendors</code> registry record (awaiting verified Vendor self-linking).</li>
                <li>Trigger the official Approval Email from <strong>FutureZar Operations &lt;admin@futurezar.ai&gt;</strong> to <strong>{approveConfirmApp.email}</strong>.</li>
              </ul>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setApproveConfirmApp(null)} disabled={busy}>
                Cancel
              </Button>
              <Button size="sm" variant="cta" onClick={handleConfirmApprove} disabled={busy}>
                <CheckCircle2 className="h-4 w-4" /> {busy ? 'Approving...' : 'Confirm & Approve Vendor'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* REJECTION REASON DIALOG */}
      <Modal
        isOpen={Boolean(rejectModalApp)}
        onClose={() => setRejectModalApp(null)}
        title="Reject Vendor Application"
        subtitle={rejectModalApp ? `${rejectModalApp.businessName} (${rejectModalApp.applicationRef})` : ''}
      >
        {rejectModalApp && (
          <form onSubmit={handleConfirmReject} className="space-y-4 text-xs">
            {actionError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" /> {actionError}
              </div>
            )}
            <FormInput
              label="Mandatory Rejection Reason"
              required
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Explain why this application is rejected (shared with applicant in decision notice)"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setRejectModalApp(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="cta" disabled={busy}>
                <XCircle className="h-4 w-4" /> {busy ? 'Rejecting...' : 'Confirm Rejection'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* APPROVED VENDOR FULL PROFILE + TEAM & WORK RECORDS MODAL */}
      <Modal
        isOpen={Boolean(selectedVendorProfile)}
        onClose={() => {
          setSelectedVendorProfile(null);
          setSelectedVendorMember(null);
        }}
        title={selectedVendorProfile ? selectedVendorProfile.businessName : 'Vendor Profile'}
        subtitle={selectedVendorProfile ? `Owner: ${selectedVendorProfile.ownerName} • Status: ${selectedVendorProfile.accountStatus}` : ''}
      >
        {selectedVendorProfile && vendorProfileContext && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div><span className="text-[#64748B]">Business Name:</span> <strong className="block text-[#16324F]">{selectedVendorProfile.businessName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Owner Name:</span> <strong className="block text-[#16324F]">{selectedVendorProfile.ownerName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Email Address:</span> <strong className="block text-[#16324F] break-all">{selectedVendorProfile.email || '—'}</strong></div>
              <div><span className="text-[#64748B]">Mobile Number:</span> <strong className="block text-[#16324F]">{selectedVendorProfile.mobile || '—'}</strong></div>
              <div><span className="text-[#64748B]">Business Type / GST:</span> <strong className="block text-[#16324F]">{selectedVendorProfile.businessType || '—'} • {selectedVendorProfile.gstNumber || 'No GST'}</strong></div>
              <div><span className="text-[#64748B]">Location:</span> <strong className="block text-[#16324F]">{[selectedVendorProfile.city, selectedVendorProfile.state].filter(Boolean).join(', ') || '—'}</strong></div>
              <div><span className="text-[#64748B]">Team Size / Industry:</span> <strong className="block text-[#16324F]">{selectedVendorProfile.teamSize || '—'} • {selectedVendorProfile.industryExperience || '—'}</strong></div>
              <div><span className="text-[#64748B]">Roster / Tasks / Reports:</span> <strong className="block text-[#159BD7]">{vendorProfileContext.team.length} member(s) • {vendorProfileContext.tasks.length} tasks • {vendorProfileContext.reports.length} reports</strong></div>
            </div>

            <div>
              <div className="mb-1.5 font-bold text-[#16324F]">Vendor Team Members ({vendorProfileContext.team.length})</div>
              {vendorProfileContext.team.length === 0 ? (
                <p className="text-[#64748B]">This vendor has not added any team members yet.</p>
              ) : (
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {vendorProfileContext.team.map((m) => (
                    <div key={m.id} className="rounded-xl border border-[#E5EAF0] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-[#16324F]">{m.fullName} <span className="font-normal text-[#64748B]">({m.designation})</span></div>
                          <div className="mt-0.5 text-[11px] text-[#64748B]">
                            Email: <strong className="text-[#16324F]">{m.email || '—'}</strong> • Mobile: <strong className="text-[#16324F]">{m.mobile || '—'}</strong>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={m.status === 'ACTIVE' ? 'success' : 'danger'}>{m.status}</Badge>
                          <button
                            type="button"
                            onClick={() => setSelectedVendorMember(selectedVendorMember?.id === m.id ? null : m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#159BD7] hover:bg-[#EAF7FF]"
                          >
                            <Eye className="h-3 w-3" /> {selectedVendorMember?.id === m.id ? 'Hide' : 'Full Details'}
                          </button>
                        </div>
                      </div>

                      {selectedVendorMember?.id === m.id && (
                        <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-[11px]">
                          <div><span className="text-[#64748B]">Email Verified:</span> <strong>{m.emailVerified ? 'Yes' : 'No'}</strong></div>
                          <div><span className="text-[#64748B]">Phone Verified:</span> <strong>{m.phoneVerified ? 'Yes' : 'No'}</strong></div>
                          <div><span className="text-[#64748B]">City:</span> <strong>{m.city || '—'}</strong></div>
                          <div><span className="text-[#64748B]">Skills:</span> <strong>{m.skills || '—'}</strong></div>
                          <div><span className="text-[#64748B]">Invite Code / Linking:</span> <strong>{m.inviteCode || '—'} ({m.inviteStatus || 'INVITED'})</strong></div>
                          <div><span className="text-[#64748B]">Notes:</span> <strong>{m.notes || '—'}</strong></div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => { setSelectedVendorProfile(null); setSelectedVendorMember(null); }}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
