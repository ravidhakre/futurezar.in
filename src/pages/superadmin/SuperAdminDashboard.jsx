import React, { useCallback, useMemo, useState } from 'react';
import { collection, doc, limit, query } from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  FileBarChart2,
  FileSpreadsheet,
  HelpCircle,
  History,
  KeyRound,
  LayoutDashboard,
  Lock,
  Mail,
  Phone,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  User,
  UserCheck,
  UserCog,
  Users,
  UsersRound,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  RolePermissionPanel,
  StaffManagementPanel,
  TeamManagementPanel,
} from './StaffAndRolesPanel';
import CandidateAssignmentPanel from './CandidateAssignmentPanel';
import SuperAdminAccountPanel from './SuperAdminAccountPanel';
import SuperAdminFinancePanel from './SuperAdminFinancePanel';
import SuperAdminVendorManagementPanel from './SuperAdminVendorManagementPanel';
import {
  CandidateReportOverviewPanel,
  UnmatchedReportsPanel,
  UploadHistoryPanel,
  WorkReportUploadCenterPanel,
} from './WorkReportUploadCenterPanel';
import {
  InstructionManagementPanel,
  RecordingAppSettingsPanel,
} from './RecordingAppAndInstructionsPanel';
import { AdminSystemConfigPanel } from '../management/AdminGovernancePanel';

const NAV_GROUPS = [
  {
    title: 'COMMAND CENTER',
    items: [
      { id: 'overview', label: 'Overview Dashboard', icon: LayoutDashboard },
      { id: 'staff', label: 'Staff Management', icon: Users },
      { id: 'roles', label: 'Role & Permission Management', icon: KeyRound },
    ],
  },
  {
    title: 'WORK REPORTS & RECORDING APP',
    items: [
      { id: 'report-upload', label: 'Work Report Upload Center', icon: FileSpreadsheet },
      { id: 'upload-history', label: 'Upload History', icon: History },
      { id: 'unmatched-reports', label: 'Unmatched Report Records', icon: AlertTriangle },
      { id: 'candidate-reports', label: 'Candidate Report Overview', icon: FileBarChart2 },
      { id: 'recording-app', label: 'Recording App Settings', icon: Smartphone },
      { id: 'instructions', label: 'Instruction & Tutorial Management', icon: BookOpen },
    ],
  },
  {
    title: 'WORKFORCE & TEAMS',
    items: [
      { id: 'candidates', label: 'Candidate Management', icon: UserCheck },
      { id: 'hr', label: 'HR Management', icon: Briefcase },
      { id: 'teams', label: 'Team Management', icon: UsersRound },
    ],
  },
  {
    title: 'PARTNERS & COMPLIANCE',
    items: [
      { id: 'vendors', label: 'Vendor Management', icon: Building2 },
      { id: 'corporate', label: 'Corporate Client Management', icon: ShieldCheck },
      { id: 'kyc', label: 'KYC Management', icon: ShieldAlert },
      { id: 'finance', label: 'Finance & Withdrawals', icon: CreditCard },
      { id: 'support', label: 'Support Management', icon: HelpCircle },
    ],
  },
  {
    title: 'GOVERNANCE',
    items: [
      { id: 'settings', label: 'Platform Settings', icon: Settings },
      { id: 'logs', label: 'Activity Logs', icon: ScrollText },
      { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'ACCOUNT SETTINGS',
    items: [
      { id: 'account-overview', label: 'My Account', icon: User },
      { id: 'account-profile', label: 'Personal Information', icon: UserCog },
      { id: 'account-security', label: 'Password & Security', icon: Lock },
      { id: 'account-activity', label: 'Login Activity', icon: Clock },
      { id: 'account-management', label: 'Account Management', icon: ShieldAlert },
    ],
  },
];

const SUPER_ADMIN_PROFILE_MENU = [
  { label: 'View Profile', icon: User, tabId: 'account-overview' },
  { label: 'Edit Profile', icon: UserCog, tabId: 'account-profile' },
  { label: 'Change Password', icon: KeyRound, tabId: 'account-security' },
  { label: 'Security Settings', icon: Lock, tabId: 'account-activity' },
];

const INITIAL_SUPER_ADMIN_DATA = {
  users: [],
  candidates: [],
  staff: [],
  customRoles: [],
  teams: [],
  tasks: [],
  taskHistory: [],
  candidateAssignments: [],
  vendors: [],
  approvedVendors: [],
  corporateClients: [],
  kycSubmissions: [],
  withdrawalRequests: [],
  supportTickets: [],
  platformLogs: [],
  auditLogs: [],
  systemConfig: null,
  workReports: [],
  workReportBatches: [],
  unmatchedReports: [],
  workReportRevisions: [],
  recordingAppConfig: null,
  recordingInstructions: [],
};

export default function SuperAdminDashboard() {
  useDocumentTitle('Super Admin Command Center');
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [headerNameOverride, setHeaderNameOverride] = useState('');
  const [toast, setToast] = useState('');
  const [detailHr, setDetailHr] = useState(null);
  const [detailCorporate, setDetailCorporate] = useState(null);

  const notify = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 5000);
  }, []);

  const { data: rawWorkspace, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      return {
        users: { type: 'collection', query: query(collection(db, 'users'), limit(300)), sort: sortByIsoDesc },
        candidates: { type: 'collection', query: query(collection(db, 'candidates'), limit(300)), sort: sortByIsoDesc },
        staff: { type: 'collection', query: query(collection(db, 'staff_profiles'), limit(200)), sort: sortByIsoDesc },
        customRoles: { type: 'collection', query: query(collection(db, 'custom_roles'), limit(100)), sort: sortByIsoDesc },
        teams: { type: 'collection', query: query(collection(db, 'teams'), limit(100)), sort: sortByIsoDesc },
        tasks: { type: 'collection', query: query(collection(db, 'tasks'), limit(300)), sort: sortByIsoDesc },
        taskHistory: { type: 'collection', query: query(collection(db, 'task_history'), limit(300)), sort: sortByIsoDesc },
        candidateAssignments: { type: 'collection', query: query(collection(db, 'candidate_assignments'), limit(300)), sort: sortByIsoDesc },
        vendors: { type: 'collection', query: query(collection(db, 'vendors'), limit(150)), sort: sortByIsoDesc },
        approvedVendors: { type: 'collection', query: query(collection(db, 'approved_vendors'), limit(150)), sort: sortByIsoDesc },
        corporateClients: { type: 'collection', query: query(collection(db, 'corporate_clients'), limit(150)), sort: sortByIsoDesc },
        kycSubmissions: { type: 'collection', query: query(collection(db, 'kyc_submissions'), limit(150)), sort: sortByIsoDesc },
        withdrawalRequests: { type: 'collection', query: query(collection(db, 'withdrawal_requests'), limit(150)), sort: sortByIsoDesc },
        supportTickets: { type: 'collection', query: query(collection(db, 'support_tickets'), limit(150)), sort: sortByIsoDesc },
        platformLogs: { type: 'collection', query: query(collection(db, 'platform_activity_logs'), limit(150)), sort: sortByIsoDesc },
        auditLogs: { type: 'collection', query: query(collection(db, 'audit_logs'), limit(100)), sort: sortByIsoDesc },
        systemConfig: { type: 'doc', ref: doc(db, 'system_config', 'platform_policy') },
        workReports: { type: 'collection', query: query(collection(db, 'work_reports'), limit(500)), sort: sortByIsoDesc },
        workReportBatches: { type: 'collection', query: query(collection(db, 'work_report_batches'), limit(150)), sort: sortByIsoDesc },
        unmatchedReports: { type: 'collection', query: query(collection(db, 'unmatched_work_reports'), limit(300)), sort: sortByIsoDesc },
        workReportRevisions: { type: 'collection', query: query(collection(db, 'work_report_revisions'), limit(200)), sort: sortByIsoDesc },
        recordingAppConfig: { type: 'doc', ref: doc(db, 'recording_app_config', 'current') },
        recordingInstructions: {
          type: 'collection',
          query: query(collection(db, 'recording_instructions'), limit(150)),
          sort: (items) => [...items].sort((a, b) => Number(a.orderIndex || 999) - Number(b.orderIndex || 999)),
        },
      };
    },
    INITIAL_SUPER_ADMIN_DATA,
    [user?.uid]
  );

  const workspace = useMemo(() => {
    const vendorMap = new Map();
    for (const v of [...(rawWorkspace.vendors || []), ...(rawWorkspace.approvedVendors || [])]) {
      vendorMap.set(v.vendorUid || v.ownerUid || v.id, v);
    }
    return {
      ...rawWorkspace,
      vendors: Array.from(vendorMap.values()),
      activityLogs: sortByIsoDesc([...(rawWorkspace.platformLogs || []), ...(rawWorkspace.auditLogs || [])]),
    };
  }, [rawWorkspace]);

  // No-op refresh hook retained for child component compatibility (data updates live via onSnapshot)
  const loadData = useCallback(() => Promise.resolve(), []);

  const metrics = useMemo(() => {
    const cands = workspace.candidates;
    const staff = workspace.staff;
    const tasks = workspace.tasks;
    const hrUids = new Set(
      staff
        .filter((s) => ['hr', 'hr_executive', 'hr_manager'].includes(s.staffRole))
        .map((s) => s.uid || s.id)
    );

    const pendingVerification = cands.filter((c) =>
      ['Registration Pending', 'HR Verification', 'Under Review', undefined, null].includes(c.lifecycleState)
    ).length;
    const activeCandidates = cands.filter((c) =>
      ['Approved', 'Training Active', 'Training Completed', 'Work Active'].includes(c.lifecycleState)
    ).length;
    const assignedCandidates = cands.filter((c) => Boolean(c.assignedStaffUid || c.assignedHrUid)).length;
    const unassignedCandidates = cands.length - assignedCandidates;
    const activeStaff = staff.filter((s) => s.status === 'ACTIVE').length;
    const hrPendingTasks = tasks.filter(
      (t) => hrUids.has(t.assigneeUid) && !['Approved', 'Rejected'].includes(t.status)
    ).length;
    const pendingKyc = workspace.kycSubmissions.filter((k) =>
      ['SUBMITTED', 'UNDER_REVIEW'].includes(k.submissionStatus)
    ).length;
    const pendingSupport = workspace.supportTickets.filter((t) =>
      ['OPEN', 'IN_PROGRESS'].includes(t.status)
    ).length;
    const approvedTasks = tasks.filter((t) => t.status === 'Approved').length;
    const completionPct = tasks.length > 0 ? `${Math.round((approvedTasks / tasks.length) * 100)}%` : '0%';

    return {
      totalCandidates: cands.length,
      pendingVerification,
      activeCandidates,
      totalStaff: staff.length,
      activeStaff,
      hrPendingTasks,
      assignedCandidates,
      unassignedCandidates,
      pendingKyc,
      pendingSupport,
      totalTasks: tasks.length,
      approvedTasks,
      completionPct,
    };
  }, [workspace]);

  const hrStaffSummary = useMemo(() => {
    return workspace.staff
      .filter((s) => ['hr', 'hr_executive', 'hr_manager'].includes(s.staffRole))
      .map((hr) => {
        const uid = hr.uid || hr.id;
        const assigned = workspace.candidates.filter((c) => c.assignedHrUid === uid);
        const screened = assigned.filter((c) => Boolean(c.screeningNotes)).length;
        const openTasks = workspace.tasks.filter(
          (t) => t.assigneeUid === uid && !['Approved', 'Rejected'].includes(t.status)
        ).length;
        return {
          ...hr,
          assignedCount: assigned.length,
          screenedCount: screened,
          openTasks,
        };
      });
  }, [workspace.staff, workspace.candidates, workspace.tasks]);

  return (
    <DashboardShell
      roleId="super_admin"
      roleLabel="Super Admin Command Center"
      userProfile={{
        name: headerNameOverride || user?.displayName || 'FutureZar Super Admin',
        subtitle: 'ROOT SUPER ADMIN',
        email: user?.email || '',
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      profileMenuItems={SUPER_ADMIN_PROFILE_MENU}
      syncStatus={syncStatus}
      notifications={[]}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-3 text-sm font-semibold text-[#16324F]">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="text-xs font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 1. OVERVIEW DASHBOARD */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="flex flex-col justify-between gap-4 rounded-3xl bg-[#16324F] p-6 text-white shadow-card md:flex-row md:items-center">
            <div>
              <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                Super Admin Root Authority • Live Cloud Firestore (Spark)
              </span>
              <h1 className="mt-2.5 font-display text-2xl font-extrabold sm:text-3xl">
                FutureZar Platform Command Center
              </h1>
              <p className="mt-1 text-sm text-slate-300">
                Real-time telemetry across candidates, staff, teams, task assignments, compliance, and platform governance.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="cta" size="sm" onClick={() => setActiveTab('report-upload')}>
                Upload Excel Report
              </Button>
              <Button variant="primary" size="sm" onClick={() => setActiveTab('recording-app')}>
                Recording App &amp; Guides
              </Button>
              <Button variant="outlineLight" size="sm" onClick={() => setActiveTab('candidates')}>
                Candidates
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Total Candidates" value={String(metrics.totalCandidates)} subtitle={`${metrics.activeCandidates} active`} tone="sky" icon={UserCheck} />
            <KpiCard label="Pending Verification" value={String(metrics.pendingVerification)} subtitle="Registration / HR queue" tone="orange" icon={Clock} />
            <KpiCard label="Total Staff / Active" value={`${metrics.totalStaff} / ${metrics.activeStaff}`} subtitle="Super Admin provisioned" tone="navy" icon={Users} />
            <KpiCard label="HR Pending Tasks" value={String(metrics.hrPendingTasks)} subtitle="Open HR task items" tone="orange" icon={Briefcase} />
            <KpiCard label="Assigned / Unassigned Candidates" value={`${metrics.assignedCandidates} / ${metrics.unassignedCandidates}`} subtitle="HR allocation split" tone="sky" icon={Activity} />
            <KpiCard label="Pending KYC Reviews" value={String(metrics.pendingKyc)} subtitle="Live Firestore queue" tone="navy" icon={ShieldAlert} />
            <KpiCard label="Pending Support Tickets" value={String(metrics.pendingSupport)} subtitle="Open / In Progress" tone="orange" icon={HelpCircle} />
            <KpiCard label="Task Completion Rate" value={metrics.completionPct} subtitle={`${metrics.approvedTasks} of ${metrics.totalTasks} tasks approved`} tone="sky" icon={CheckCircle2} />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Registered Candidates</h2>
                <Button size="sm" variant="ghost" onClick={() => setActiveTab('candidates')}>Manage All</Button>
              </div>
              <div className="mt-4 space-y-2.5">
                {workspace.candidates.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No registered candidates in Firestore yet.</p>
                ) : (
                  workspace.candidates.slice(0, 5).map((c) => (
                    <div key={c.id} className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs">
                      <div>
                        <div className="font-bold text-[#16324F]">{c.fullName || c.email}</div>
                        <div className="text-[#64748B]">{c.email || '—'} • {c.mobile || '—'}</div>
                        <div className="text-[#64748B]">{[c.city, c.state].filter(Boolean).join(', ') || 'Location pending'} • Staff: {c.assignedStaffName || c.assignedHrName || 'Unassigned'}</div>
                      </div>
                      <Badge autoStatus>{c.lifecycleState || 'Registration Pending'}</Badge>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Excel Report Uploads</h2>
                <Button size="sm" variant="ghost" onClick={() => setActiveTab('report-upload')}>Upload Center</Button>
              </div>
              <div className="mt-4 space-y-2.5">
                {workspace.workReportBatches.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No Excel reports uploaded yet. Open Work Report Upload Center to import and auto-distribute candidate reports.</p>
                ) : (
                  workspace.workReportBatches.slice(0, 5).map((b) => (
                    <div key={b.id} className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs">
                      <div>
                        <div className="font-bold text-[#16324F]">{b.fileName || b.uploadId || b.id}</div>
                        <div className="text-[#64748B]">Imported: {b.importedCount ?? 0} • Unmatched/Conflict: {(b.unmatchedCount ?? 0) + (b.conflictCount ?? 0)}</div>
                      </div>
                      <Badge autoStatus>{b.batchStatus || 'COMPLETED'}</Badge>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 2. STAFF MANAGEMENT */}
      {activeTab === 'staff' && (
        <StaffManagementPanel
          users={workspace.users}
          staff={workspace.staff}
          teams={workspace.teams}
          tasks={workspace.tasks}
          customRoles={workspace.customRoles}
          onRefresh={loadData}
          onNotify={notify}
        />
      )}

      {/* 3. ROLE & PERMISSION MANAGEMENT */}
      {activeTab === 'roles' && (
        <RolePermissionPanel
          customRoles={workspace.customRoles}
          onRefresh={loadData}
          onNotify={notify}
        />
      )}

      {/* 4A-4F. WORK REPORTS UPLOAD CENTER, HISTORY, UNMATCHED, OVERVIEW, RECORDING APP & INSTRUCTIONS */}
      {activeTab === 'report-upload' && (
        <WorkReportUploadCenterPanel
          candidates={workspace.candidates}
          existingReports={workspace.workReports}
          onNotify={notify}
          onOpenHistory={() => setActiveTab('upload-history')}
          onOpenUnmatched={() => setActiveTab('unmatched-reports')}
        />
      )}

      {activeTab === 'upload-history' && (
        <UploadHistoryPanel batches={workspace.workReportBatches} />
      )}

      {activeTab === 'unmatched-reports' && (
        <UnmatchedReportsPanel
          unmatchedRecords={workspace.unmatchedReports}
          candidates={workspace.candidates}
          onNotify={notify}
        />
      )}

      {activeTab === 'candidate-reports' && (
        <CandidateReportOverviewPanel
          workReports={workspace.workReports}
          revisions={workspace.workReportRevisions}
          isSuperAdmin
          onNotify={notify}
        />
      )}

      {activeTab === 'recording-app' && (
        <RecordingAppSettingsPanel
          appConfig={workspace.recordingAppConfig}
          onNotify={notify}
        />
      )}

      {activeTab === 'instructions' && (
        <InstructionManagementPanel
          instructions={workspace.recordingInstructions}
          onNotify={notify}
        />
      )}

      {/* 5. CANDIDATE MANAGEMENT & SIMPLIFIED ASSIGNMENT */}
      {activeTab === 'candidates' && (
        <CandidateAssignmentPanel
          candidates={workspace.candidates}
          staff={workspace.staff}
          vendors={workspace.vendors}
          candidateAssignments={workspace.candidateAssignments}
          onNotify={notify}
        />
      )}

      {/* 6. HR MANAGEMENT */}
      {activeTab === 'hr' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-extrabold text-[#16324F]">HR Management</h1>
              <p className="mt-1 text-sm text-[#64748B]">Monitor HR Executives &amp; Managers, candidate screening load, and open HR tasks.</p>
            </div>
            <Button variant="cta" size="sm" onClick={() => setActiveTab('candidates')}>Assign Candidates to HR</Button>
          </div>
          <DataTable
            columns={[
              { key: 'fullName', label: 'HR Staff', render: (r) => <span className="font-bold text-[#16324F]">{r.fullName || r.email}</span> },
              {
                key: 'contact',
                label: 'Email & Mobile',
                render: (r) => (
                  <div className="text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-[#16324F]"><Mail className="h-3.5 w-3.5 text-[#159BD7]" /> {r.email || '—'}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[#64748B]"><Phone className="h-3.5 w-3.5" /> {r.mobile || '—'}</div>
                  </div>
                ),
              },
              { key: 'designation', label: 'Designation', render: (r) => <Badge variant="sky">{r.designation}</Badge> },
              { key: 'assignedCount', label: 'Assigned Candidates' },
              { key: 'openTasks', label: 'Open Tasks' },
              { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'ACTIVE' ? 'success' : 'danger'}>{r.status}</Badge> },
              {
                key: 'actions',
                label: 'Details',
                align: 'right',
                render: (r) => (
                  <Button size="sm" variant="outline" onClick={() => setDetailHr(r)}>
                    <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
                  </Button>
                ),
              },
            ]}
            data={hrStaffSummary}
            searchableKeys={['fullName', 'email', 'mobile', 'designation']}
          />
        </div>
      )}

      {/* 7. TEAM MANAGEMENT */}
      {activeTab === 'teams' && (
        <TeamManagementPanel
          teams={workspace.teams}
          staff={workspace.staff}
          onRefresh={loadData}
          onNotify={notify}
        />
      )}

      {/* 8. VENDOR MANAGEMENT */}
      {activeTab === 'vendors' && (
        <SuperAdminVendorManagementPanel onNotify={notify} />
      )}

      {/* 9. CORPORATE CLIENT MANAGEMENT */}
      {activeTab === 'corporate' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Corporate Client Management</h1>
          <DataTable
            columns={[
              { key: 'companyName', label: 'Company', render: (r) => <span className="font-bold text-[#16324F]">{r.companyName || r.id}</span> },
              { key: 'contactPerson', label: 'Contact Person' },
              {
                key: 'contact',
                label: 'Email & Mobile',
                render: (r) => (
                  <div className="text-xs">
                    <div className="flex items-center gap-1.5 font-medium text-[#16324F]"><Mail className="h-3.5 w-3.5 text-[#159BD7]" /> {r.businessEmail || r.email || '—'}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[#64748B]"><Phone className="h-3.5 w-3.5" /> {r.mobile || '—'}</div>
                  </div>
                ),
              },
              { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry || '—'}</Badge> },
              { key: 'location', label: 'Location' },
              {
                key: 'actions',
                label: 'Details',
                align: 'right',
                render: (r) => (
                  <Button size="sm" variant="outline" onClick={() => setDetailCorporate(r)}>
                    <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
                  </Button>
                ),
              },
            ]}
            data={workspace.corporateClients}
            searchableKeys={['companyName', 'contactPerson', 'businessEmail', 'mobile', 'industry']}
          />
        </div>
      )}

      {/* 10. KYC MANAGEMENT */}
      {activeTab === 'kyc' && (
        <div className="space-y-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">KYC Management</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Live Firestore read view of `kyc_submissions`. Private document uploads, malware scan gating, and KYC approval mutations require Firebase Storage + Cloud Functions v2 (Blaze plan) and remain securely fail-closed on Spark.
            </p>
          </div>
          <DataTable
            columns={[
              { key: 'id', label: 'Submission ID' },
              { key: 'candidateId', label: 'Candidate', render: (r) => r.candidateId || r.candidateUid },
              { key: 'submissionStatus', label: 'Status', render: (r) => <Badge autoStatus>{r.submissionStatus || 'SUBMITTED'}</Badge> },
              { key: 'reviewReason', label: 'Review Reason', render: (r) => r.reviewReason || '—' },
            ]}
            data={workspace.kycSubmissions}
            searchableKeys={['id', 'candidateId', 'submissionStatus']}
          />
        </div>
      )}

      {/* 11. FINANCE & WITHDRAWALS */}
      {activeTab === 'finance' && (
        <SuperAdminFinancePanel
          candidates={workspace.candidates}
          onNotify={notify}
        />
      )}

      {/* 12. SUPPORT MANAGEMENT */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Support Management</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Live Firestore read view of `support_tickets`. Server-audited ticket replies require Cloud Functions v2 (Blaze plan).
            </p>
          </div>
          <DataTable
            columns={[
              { key: 'id', label: 'Ticket ID' },
              { key: 'requesterEmail', label: 'Requester', render: (r) => r.requesterEmail || r.requesterUid },
              { key: 'subject', label: 'Subject' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status || 'OPEN'}</Badge> },
            ]}
            data={workspace.supportTickets}
            searchableKeys={['id', 'requesterEmail', 'subject', 'status']}
          />
        </div>
      )}

      {/* 13. PLATFORM SETTINGS */}
      {activeTab === 'settings' && <AdminSystemConfigPanel onNotify={notify} />}

      {/* 14. ACTIVITY LOGS */}
      {activeTab === 'logs' && (
        <Card>
          <h1 className="font-display text-xl font-bold text-[#16324F]">Platform &amp; Governance Activity Logs</h1>
          <p className="mt-1 text-xs text-[#64748B]">Immutable append-only activity trail from `platform_activity_logs` and `audit_logs`.</p>
          <div className="mt-5 space-y-2.5">
            {workspace.activityLogs.length === 0 ? (
              <p className="text-sm text-[#64748B]">No activity log entries recorded yet.</p>
            ) : (
              workspace.activityLogs.map((log) => (
                <div key={log.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5 text-xs sm:flex-row sm:items-center">
                  <div>
                    <div className="font-bold text-[#16324F]">{log.action}</div>
                    <div className="text-[#64748B]">{log.summary || `${log.targetCollection}/${log.targetId}`} • Actor: {log.actorEmail || log.actorUid}</div>
                  </div>
                  <span className="shrink-0 text-[#64748B]">{log.createdAtIso ? new Date(log.createdAtIso).toLocaleString() : 'Recorded'}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* 15. REPORTS & ANALYTICS */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Reports &amp; Analytics</h1>
            <p className="mt-1 text-sm text-[#64748B]">Live operational metrics computed strictly from Cloud Firestore records.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Candidate Assignment Coverage" value={metrics.totalCandidates ? `${Math.round((metrics.assignedCandidates / metrics.totalCandidates) * 100)}%` : '0%'} subtitle={`${metrics.assignedCandidates}/${metrics.totalCandidates} assigned`} tone="sky" icon={UserCheck} />
            <KpiCard label="Active Staff Utilization" value={metrics.totalStaff ? `${Math.round((metrics.activeStaff / metrics.totalStaff) * 100)}%` : '0%'} subtitle={`${metrics.activeStaff}/${metrics.totalStaff} active`} tone="navy" icon={Users} />
            <KpiCard label="Task Approval Rate" value={metrics.completionPct} subtitle={`${metrics.approvedTasks}/${metrics.totalTasks} approved`} tone="orange" icon={CheckCircle2} />
            <KpiCard label="Operational Teams" value={String(workspace.teams.length)} subtitle="Configured teams" tone="sky" icon={UsersRound} />
          </div>
          <Card>
            <h2 className="font-display text-lg font-bold text-[#16324F]">Task Status Breakdown</h2>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {['Assigned', 'Accepted', 'In Progress', 'Submitted', 'Under Review', 'Approved', 'Rejected', 'Reassigned'].map((st) => (
                <div key={st} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                  <div className="text-xs font-semibold text-[#64748B]">{st}</div>
                  <div className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
                    {workspace.tasks.filter((t) => t.status === st).length}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
      {/* 16. MY ACCOUNT & SECURITY MANAGEMENT */}
      {activeTab.startsWith('account-') && (
        <SuperAdminAccountPanel
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onProfileUpdated={(updated) => {
            if (updated?.displayName) setHeaderNameOverride(updated.displayName);
          }}
          onNotify={notify}
        />
      )}

      {/* FULL HR STAFF DETAILS MODAL */}
      <Modal
        isOpen={Boolean(detailHr)}
        onClose={() => setDetailHr(null)}
        title={detailHr ? `HR Staff Details — ${detailHr.fullName || detailHr.email}` : ''}
        subtitle={detailHr ? `UID: ${detailHr.uid || detailHr.id}` : ''}
      >
        {detailHr && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div><span className="text-[#64748B]">Full Name</span><strong className="mt-0.5 block text-[#16324F]">{detailHr.fullName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Email Address</span><strong className="mt-0.5 block text-[#16324F] break-all">{detailHr.email || '—'}</strong></div>
              <div><span className="text-[#64748B]">Mobile Number</span><strong className="mt-0.5 block text-[#16324F]">{detailHr.mobile || '—'}</strong></div>
              <div><span className="text-[#64748B]">Designation / Role</span><strong className="mt-0.5 block text-[#16324F]">{detailHr.designation} ({detailHr.staffRole})</strong></div>
              <div><span className="text-[#64748B]">Department</span><strong className="mt-0.5 block text-[#16324F]">{detailHr.department || 'Human Resources'}</strong></div>
              <div><span className="text-[#64748B]">Status</span><strong className="mt-0.5 block text-[#16324F]">{detailHr.status}</strong></div>
              <div><span className="text-[#64748B]">Assigned Candidates</span><strong className="mt-0.5 block text-[#159BD7]">{detailHr.assignedCount} ({detailHr.screenedCount} screened)</strong></div>
              <div><span className="text-[#64748B]">Open Tasks</span><strong className="mt-0.5 block text-[#16324F]">{detailHr.openTasks}</strong></div>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => setDetailHr(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* FULL CORPORATE CLIENT DETAILS MODAL */}
      <Modal
        isOpen={Boolean(detailCorporate)}
        onClose={() => setDetailCorporate(null)}
        title={detailCorporate ? `Corporate Client Details — ${detailCorporate.companyName || detailCorporate.id}` : ''}
      >
        {detailCorporate && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div><span className="text-[#64748B]">Company Name</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.companyName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Contact Person</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.contactPerson || '—'}</strong></div>
              <div><span className="text-[#64748B]">Business Email</span><strong className="mt-0.5 block text-[#16324F] break-all">{detailCorporate.businessEmail || detailCorporate.email || '—'}</strong></div>
              <div><span className="text-[#64748B]">Mobile Number</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.mobile || '—'}</strong></div>
              <div><span className="text-[#64748B]">Industry</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.industry || '—'}</strong></div>
              <div><span className="text-[#64748B]">Company Size</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.companySize || '—'}</strong></div>
              <div><span className="text-[#64748B]">Location</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.location || '—'}</strong></div>
              <div><span className="text-[#64748B]">Account Manager</span><strong className="mt-0.5 block text-[#16324F]">{detailCorporate.accountManager || '—'}</strong></div>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => setDetailCorporate(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </DashboardShell>
  );
}
