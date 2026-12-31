import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { collection, doc, limit, query } from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Database,
  Eye,
  FileBarChart2,
  FileSpreadsheet,
  FolderArchive,
  HelpCircle,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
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
  Video,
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
import { filterNavGroupsByRole } from '../../lib/adminRbacMatrix';
import { buildAdminNavGroups } from '../../lib/adminNavigationConfig';
import {
  computeSuperAdminOverviewMetrics,
  sortCandidatesNewestFirst,
} from '../../services/candidateDirectoryHelper';
import { formatCandidatePhoneDisplay } from '../../utils/phoneValidation';
import {
  AdminPermissionAwareSearchBar,
  AdminServerOperationalKpis,
} from './AdminOverviewExtensions';
import {
  AdminPendingApprovalsPanel,
  AdminSupportHelpDeskPanel,
} from './AdminRestructuredSubPanels';
const LegalGovernanceCenter = lazy(() => import('./LegalGovernanceCenter'));
const FinanceOperationsCenter = lazy(() => import('./FinanceOperationsCenter'));
// Lazy-loaded Super Admin panels — keep initial bundle fast and prevent eager loading of xlsx / heavy tabs
const StaffManagementPanel = lazy(() =>
  import('./StaffAndRolesPanel').then((m) => ({ default: m.StaffManagementPanel }))
);
const RolePermissionPanel = lazy(() =>
  import('./StaffAndRolesPanel').then((m) => ({ default: m.RolePermissionPanel }))
);
const TeamManagementPanel = lazy(() =>
  import('./StaffAndRolesPanel').then((m) => ({ default: m.TeamManagementPanel }))
);
const CandidateAssignmentPanel = lazy(() => import('./CandidateAssignmentPanel'));
const SuperAdminAccountPanel = lazy(() => import('./SuperAdminAccountPanel'));
const SuperAdminFinancePanel = lazy(() => import('./SuperAdminFinancePanel'));
const SuperAdminVendorManagementPanel = lazy(() => import('./SuperAdminVendorManagementPanel'));
const WorkReportUploadCenterPanel = lazy(() =>
  import('./WorkReportUploadCenterPanel').then((m) => ({ default: m.WorkReportUploadCenterPanel }))
);
const UploadHistoryPanel = lazy(() =>
  import('./WorkReportUploadCenterPanel').then((m) => ({ default: m.UploadHistoryPanel }))
);
const UnmatchedReportsPanel = lazy(() =>
  import('./WorkReportUploadCenterPanel').then((m) => ({ default: m.UnmatchedReportsPanel }))
);
const CandidateReportOverviewPanel = lazy(() =>
  import('./WorkReportUploadCenterPanel').then((m) => ({ default: m.CandidateReportOverviewPanel }))
);
const RecordingAppSettingsPanel = lazy(() =>
  import('./RecordingAppAndInstructionsPanel').then((m) => ({ default: m.RecordingAppSettingsPanel }))
);
const InstructionManagementPanel = lazy(() =>
  import('./RecordingAppAndInstructionsPanel').then((m) => ({ default: m.InstructionManagementPanel }))
);
const AdminSystemConfigPanel = lazy(() =>
  import('../management/AdminGovernancePanel').then((m) => ({ default: m.AdminSystemConfigPanel }))
);

// Lazy-loaded Phase 2, Phase 4, Phase 5 & Module B modules — mount Firestore queries ONLY when active
const DatasetProjectsTasksPanel = lazy(() => import('./DatasetProjectsTasksPanel'));
const CandidateAssignmentEnginePanel = lazy(() => import('./CandidateAssignmentEnginePanel'));
const VideoQcReviewPanel = lazy(() => import('./VideoQcReviewPanel'));
const QcTeamManagementPanel = lazy(() => import('./QcTeamManagementPanel'));
const DatasetLibraryPanel = lazy(() => import('./DatasetLibraryPanel'));
const CorporateApplicationReviewPanel = lazy(() => import('./CorporateApplicationReviewPanel'));
const CareersManagementPanel = lazy(() => import('./CareersManagementPanel'));
const MarketplaceOperationsPanel = lazy(() => import('./MarketplaceOperationsPanel'));
const PaymentAndEntitlementsPanel = lazy(() => import('./PaymentAndEntitlementsPanel'));
const AdminUnifiedAuditPanel = lazy(() => import('./AdminUnifiedAuditPanel'));

function PanelLoadingFallback({ label = 'Loading module...' }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
      <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
      <span>{label}</span>
    </div>
  );
}

const SUPER_ADMIN_PROFILE_MENU = [
  { label: 'View Profile', icon: User, tabId: 'account-overview' },
  { label: 'Edit Profile', icon: UserCog, tabId: 'account-profile' },
  { label: 'Change Password', icon: KeyRound, tabId: 'account-security' },
  { label: 'Security Settings', icon: Lock, tabId: 'account-activity' },
];

const INITIAL_CORE_ADMIN_DATA = {
  candidates: [],
  staff: [],
  tasks: [],
  vendors: [],
  approvedVendors: [],
  corporateClients: [],
  kycSubmissions: [],
  supportTickets: [],
  workReportBatches: [],
};

const INITIAL_TAB_ADMIN_DATA = {
  users: [],
  customRoles: [],
  teams: [],
  candidateAssignments: [],
  platformLogs: [],
  auditLogs: [],
  workReports: [],
  unmatchedReports: [],
  workReportRevisions: [],
  recordingAppConfig: null,
  recordingInstructions: [],
};

export default function SuperAdminDashboard() {
  useDocumentTitle('Super Admin Command Center');
  const { user, role } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabFromUrl = searchParams.get('tab') || 'overview';
  const [activeTab, setActiveTabState] = useState(initialTabFromUrl);
  const [candidateDirectoryTarget, setCandidateDirectoryTarget] = useState({
    view: searchParams.get('view') || 'ALL',
    assignmentFilter: searchParams.get('assign') || 'ALL',
    nonce: 0,
  });
  const [financeTarget, setFinanceTarget] = useState({
    subTab: searchParams.get('subTab') || 'withdrawals',
    status: searchParams.get('status') || 'ALL',
    nonce: 0,
  });
  const [assignmentEngineTarget, setAssignmentEngineTarget] = useState({
    view: searchParams.get('view') || 'overview',
    projectId: searchParams.get('projectId') || '',
    taskId: searchParams.get('taskId') || '',
    nonce: 0,
  });
  const [headerNameOverride, setHeaderNameOverride] = useState('');
  const [toast, setToast] = useState('');
  const [detailHr, setDetailHr] = useState(null);

  // Preserve drill-down tab & filter state across browser back/forward navigation
  const setActiveTab = useCallback(
    (nextTab, extraParams = {}) => {
      setActiveTabState(nextTab);
      const next = new URLSearchParams();
      if (nextTab && nextTab !== 'overview') next.set('tab', nextTab);
      for (const [k, v] of Object.entries(extraParams)) {
        if (v && v !== 'ALL') next.set(k, String(v));
      }
      setSearchParams(next, { replace: false });
    },
    [setSearchParams]
  );

  useEffect(() => {
    const urlTab = searchParams.get('tab') || 'overview';
    if (urlTab !== activeTab) setActiveTabState(urlTab);
    const urlView = searchParams.get('view');
    const urlAssign = searchParams.get('assign');
    if (urlTab === 'candidates' && (urlView || urlAssign)) {
      setCandidateDirectoryTarget((prev) => ({
        view: urlView || 'ALL',
        assignmentFilter: urlAssign || 'ALL',
        nonce: prev.nonce + 1,
      }));
    }
    const urlSubTab = searchParams.get('subTab');
    const urlStatus = searchParams.get('status');
    if ((urlTab === 'finance' || urlTab === 'kyc') && (urlSubTab || urlStatus)) {
      setFinanceTarget((prev) => ({
        subTab: urlSubTab || (urlTab === 'kyc' ? 'pan_kyc' : 'withdrawals'),
        status: urlStatus || 'ALL',
        nonce: prev.nonce + 1,
      }));
    }
    if (urlTab === 'assignment-engine') {
      const urlEngineView = searchParams.get('view');
      const urlProjectId = searchParams.get('projectId') || '';
      const urlTaskId = searchParams.get('taskId') || '';
      if (urlEngineView || urlProjectId || urlTaskId) {
        setAssignmentEngineTarget((prev) => ({
          view: urlEngineView || 'overview',
          projectId: urlProjectId,
          taskId: urlTaskId,
          nonce: prev.nonce + 1,
        }));
      }
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const openAssignmentEngine = useCallback(
    ({ view = 'overview', projectId = '', taskId = '' } = {}) => {
      setAssignmentEngineTarget((prev) => ({
        view,
        projectId,
        taskId,
        nonce: prev.nonce + 1,
      }));
      setActiveTab('assignment-engine', {
        ...(view && view !== 'overview' ? { view } : {}),
        ...(projectId ? { projectId } : {}),
        ...(taskId ? { taskId } : {}),
      });
    },
    [setActiveTab]
  );

  const openCandidatesView = useCallback(
    (view = 'ALL', assignmentFilter = 'ALL') => {
      setCandidateDirectoryTarget((prev) => ({
        view,
        assignmentFilter,
        nonce: prev.nonce + 1,
      }));
      setActiveTab('candidates', { view, assign: assignmentFilter });
    },
    [setActiveTab]
  );

  const handleOperationalDrillDown = useCallback(
    (target = {}) => {
      if (!target?.tab) return;
      if (target.tab === 'candidates') {
        openCandidatesView(target.view || 'ALL', target.assign || 'ALL');
        return;
      }
      if (target.tab === 'finance' || target.tab === 'kyc') {
        const sub = target.subTab || (target.tab === 'kyc' ? 'pan_kyc' : 'withdrawals');
        const st = target.status || 'ALL';
        setFinanceTarget((prev) => ({ subTab: sub, status: st, nonce: prev.nonce + 1 }));
        setActiveTab(target.tab, { subTab: sub, status: st });
        return;
      }
      setActiveTab(target.tab, target.subTab ? { subTab: target.subTab } : {});
    },
    [openCandidatesView, setActiveTab]
  );

  const notify = useCallback((msg) => {
    const text = typeof msg === 'string' ? msg : msg?.text || '';
    if (!text) return;
    setToast(text);
    setTimeout(() => setToast(''), 5000);
  }, []);

  // Core overview listeners (9 essential collections; stays subscribed across tab switches)
  const { data: coreWorkspace, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      return {
        candidates: {
          type: 'collection',
          query: query(collection(db, 'candidates'), limit(1000)),
          sort: sortCandidatesNewestFirst,
        },
        staff: { type: 'collection', query: query(collection(db, 'staff_profiles'), limit(200)), sort: sortByIsoDesc },
        tasks: { type: 'collection', query: query(collection(db, 'tasks'), limit(300)), sort: sortByIsoDesc },
        vendors: { type: 'collection', query: query(collection(db, 'vendors'), limit(150)), sort: sortByIsoDesc },
        approvedVendors: { type: 'collection', query: query(collection(db, 'approved_vendors'), limit(150)), sort: sortByIsoDesc },
        corporateClients: { type: 'collection', query: query(collection(db, 'corporate_clients'), limit(150)), sort: sortByIsoDesc },
        kycSubmissions: { type: 'collection', query: query(collection(db, 'kyc_submissions'), limit(150)), sort: sortByIsoDesc },
        supportTickets: { type: 'collection', query: query(collection(db, 'support_tickets'), limit(150)), sort: sortByIsoDesc },
        workReportBatches: { type: 'collection', query: query(collection(db, 'work_report_batches'), limit(150)), sort: sortByIsoDesc },
      };
    },
    INITIAL_CORE_ADMIN_DATA,
    [user?.uid]
  );

  // Tab-scoped secondary listeners: subscribe ONLY to the collections required by the active tab
  const { data: tabWorkspace } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      if (activeTab === 'staff' || activeTab === 'staff-invite') {
        return {
          users: { type: 'collection', query: query(collection(db, 'users'), limit(300)), sort: sortByIsoDesc },
          customRoles: { type: 'collection', query: query(collection(db, 'custom_roles'), limit(100)), sort: sortByIsoDesc },
          teams: { type: 'collection', query: query(collection(db, 'teams'), limit(100)), sort: sortByIsoDesc },
        };
      }
      if (activeTab === 'roles') {
        return {
          customRoles: { type: 'collection', query: query(collection(db, 'custom_roles'), limit(100)), sort: sortByIsoDesc },
        };
      }
      if (activeTab === 'teams' || activeTab === 'reports') {
        return {
          teams: { type: 'collection', query: query(collection(db, 'teams'), limit(100)), sort: sortByIsoDesc },
        };
      }
      if (
        activeTab === 'candidates' ||
        activeTab === 'candidates-pending' ||
        activeTab === 'candidates-suspended'
      ) {
        return {
          candidateAssignments: { type: 'collection', query: query(collection(db, 'candidate_assignments'), limit(300)), sort: sortByIsoDesc },
        };
      }
      if (activeTab === 'report-upload') {
        return {
          workReports: { type: 'collection', query: query(collection(db, 'work_reports'), limit(500)), sort: sortByIsoDesc },
        };
      }
      if (activeTab === 'unmatched-reports') {
        return {
          unmatchedReports: { type: 'collection', query: query(collection(db, 'unmatched_work_reports'), limit(300)), sort: sortByIsoDesc },
        };
      }
      if (activeTab === 'candidate-reports') {
        return {
          workReports: { type: 'collection', query: query(collection(db, 'work_reports'), limit(500)), sort: sortByIsoDesc },
          workReportRevisions: { type: 'collection', query: query(collection(db, 'work_report_revisions'), limit(200)), sort: sortByIsoDesc },
        };
      }
      if (activeTab === 'recording-app') {
        return {
          recordingAppConfig: { type: 'doc', ref: doc(db, 'recording_app_config', 'current') },
        };
      }
      if (activeTab === 'instructions') {
        return {
          recordingInstructions: {
            type: 'collection',
            query: query(collection(db, 'recording_instructions'), limit(150)),
            sort: (items) => [...items].sort((a, b) => Number(a.orderIndex || 999) - Number(b.orderIndex || 999)),
          },
        };
      }
      if (activeTab === 'logs') {
        return {
          platformLogs: { type: 'collection', query: query(collection(db, 'platform_activity_logs'), limit(150)), sort: sortByIsoDesc },
          auditLogs: { type: 'collection', query: query(collection(db, 'audit_logs'), limit(100)), sort: sortByIsoDesc },
        };
      }
      return null;
    },
    INITIAL_TAB_ADMIN_DATA,
    [user?.uid, activeTab]
  );

  const workspace = useMemo(() => {
    const vendorMap = new Map();
    for (const v of [...(coreWorkspace.vendors || []), ...(coreWorkspace.approvedVendors || [])]) {
      vendorMap.set(v.vendorUid || v.ownerUid || v.id, v);
    }
    const mergedLogs =
      activeTab === 'logs'
        ? sortByIsoDesc([...(tabWorkspace.platformLogs || []), ...(tabWorkspace.auditLogs || [])])
        : [];
    return {
      ...INITIAL_TAB_ADMIN_DATA,
      ...coreWorkspace,
      ...tabWorkspace,
      vendors: Array.from(vendorMap.values()),
      activityLogs: mergedLogs,
    };
  }, [coreWorkspace, tabWorkspace, activeTab]);

  // No-op refresh hook retained for child component compatibility (data updates live via onSnapshot)
  const loadData = useCallback(() => Promise.resolve(), []);

  const metrics = useMemo(
    () =>
      computeSuperAdminOverviewMetrics({
        candidates: workspace.candidates,
        staff: workspace.staff,
        tasks: workspace.tasks,
        kycSubmissions: workspace.kycSubmissions,
        supportTickets: workspace.supportTickets,
        vendors: workspace.vendors,
        corporateClients: workspace.corporateClients,
        workReportBatches: workspace.workReportBatches,
      }),
    [workspace]
  );

  const hrStaffSummary = useMemo(() => {
    return workspace.staff
      .filter((s) => ['hr', 'hr_executive', 'hr_manager'].includes(s.staffRole))
      .map((hr) => {
        const uid = hr.uid || hr.id;
        const assigned = workspace.candidates.filter(
          (c) => c.assignedStaffUid === uid || c.assignedHrUid === uid
        );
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

  const visibleNavGroups = useMemo(() => {
    const unmatchedCount = (workspace.workReportBatches || []).reduce(
      (sum, b) => sum + Number(b.unmatchedCount || 0) + Number(b.conflictCount || 0),
      0
    );
    const structuredGroups = buildAdminNavGroups({
      pendingCandidates: metrics.pendingVerification,
      pendingKyc: metrics.pendingKyc,
      pendingSupport: metrics.pendingSupport,
      unmatchedReports: unmatchedCount,
    });
    return filterNavGroupsByRole(structuredGroups, role || 'super_admin');
  }, [role, metrics.pendingVerification, metrics.pendingKyc, metrics.pendingSupport, workspace.workReportBatches]);

  return (
    <DashboardShell
      roleId="super_admin"
      roleLabel="Super Admin Command Center"
      userProfile={{
        name: headerNameOverride || user?.displayName || 'FutureZar Super Admin',
        subtitle: 'ROOT SUPER ADMIN',
        email: user?.email || '',
      }}
      navGroups={visibleNavGroups}
      activeTab={activeTab}
      onSelectTab={(tabId) => setActiveTab(tabId)}
      profileMenuItems={SUPER_ADMIN_PROFILE_MENU}
      syncStatus={syncStatus}
      enableCommandNavigation
      notifications={[]}
    >
      {toast && (
        <div className="mb-4 flex items-center justify-between rounded-2xl border border-[#159BD7]/30 bg-white/85 px-4 py-2.5 text-xs font-semibold text-[#16324F] shadow-sm backdrop-blur-md">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="text-[11px] font-bold text-[#159BD7] hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* 1. OVERVIEW DASHBOARD */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Compact Frosted Glass Hero */}
          <div className="fz-glass-hero flex flex-col justify-between gap-4 rounded-2xl p-4 text-white sm:p-5 md:flex-row md:items-center">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF] backdrop-blur-md">
                Super Admin Root Authority • Live Cloud Firestore
              </span>
              <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
                FutureZar Platform Command Center
              </h1>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
                Unified control across FutureZar Owned Datasets, Client Project Reports, Workforce, Vendors, and Corporate Approvals.
              </p>
              <div className="mt-3">
                <AdminPermissionAwareSearchBar onNavigateTarget={handleOperationalDrillDown} />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={() => setActiveTab('dataset-projects')}>
                <Database className="h-3.5 w-3.5" /> Dataset Projects
              </Button>
              <Button variant="cta" size="sm" onClick={() => setActiveTab('report-upload')}>
                <FileSpreadsheet className="h-3.5 w-3.5" /> Upload Excel
              </Button>
              <Button variant="outlineLight" size="sm" onClick={() => setActiveTab('video-qc')}>
                <Video className="h-3.5 w-3.5" /> Video QC
              </Button>
            </div>
          </div>

          {/* 3-Part Separated Platform Workspace Hub */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* PART 1: FUTUREZAR OWNED DATASETS */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveTab('dataset-projects')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('dataset-projects');
                }
              }}
              className="fz-glass-surface relative cursor-pointer overflow-hidden rounded-2xl border-[#159BD7]/25 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#159BD7]/55 hover:shadow-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7]"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#159BD7]/25 bg-[#159BD7]/12 text-[#0E76A8]">
                    <Database className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-bold uppercase tracking-wider text-[#0E76A8]">
                      Part 1 • Own Datasets
                    </div>
                    <h2 className="truncate font-display text-sm font-bold text-[#16324F]">
                      FutureZar Owned Datasets
                    </h2>
                  </div>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-[#159BD7]/12 px-2 py-0.5 text-[10px] font-bold text-[#0E76A8]">
                  B2 + QC
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#64748B]">
                Create projects &amp; recording tasks, review candidate videos in Manual QC, and export approved datasets.
              </p>
              <div className="mt-3.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('dataset-projects');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#159BD7]/25 bg-[#159BD7]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#0E76A8] transition hover:bg-[#159BD7] hover:text-white"
                >
                  <Database className="h-3.5 w-3.5" /> Projects &amp; Tasks
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('video-qc');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#159BD7]/25 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:border-[#159BD7]/50 hover:bg-[#EAF7FF]"
                >
                  <Video className="h-3.5 w-3.5 text-[#159BD7]" /> Video QC Review
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('dataset-library');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#159BD7]/25 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:border-[#159BD7]/50 hover:bg-[#EAF7FF]"
                >
                  <FolderArchive className="h-3.5 w-3.5 text-[#159BD7]" /> Dataset Library
                </button>
              </div>
            </div>

            {/* PART 2: CLIENT PROJECTS & EXTERNAL RECORDING */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => setActiveTab('report-upload')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveTab('report-upload');
                }
              }}
              className="fz-glass-surface relative cursor-pointer overflow-hidden rounded-2xl border-[#FF8A35]/25 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#FF8A35]/55 hover:shadow-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8A35]"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#FF8A35]/25 bg-[#FF8A35]/12 text-[#D96814]">
                    <FileSpreadsheet className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-bold uppercase tracking-wider text-[#D96814]">
                      Part 2 • Client Flow
                    </div>
                    <h2 className="truncate font-display text-sm font-bold text-[#16324F]">
                      Client Projects &amp; Reports
                    </h2>
                  </div>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-[#FF8A35]/12 px-2 py-0.5 text-[10px] font-bold text-[#D96814]">
                  {metrics.totalWorkReportBatches} batches
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#64748B]">
                Import client Excel recording reports, manage the external recording app link, and maintain 22-language guides.
              </p>
              <div className="mt-3.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('report-upload');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF8A35]/25 bg-[#FF8A35]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#C2590C] transition hover:bg-[#FF8A35] hover:text-white"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Excel Upload Center
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('recording-app');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF8A35]/25 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:border-[#FF8A35]/50 hover:bg-[#FFF5EC]"
                >
                  <Smartphone className="h-3.5 w-3.5 text-[#FF8A35]" /> Recording App
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('instructions');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#FF8A35]/25 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:border-[#FF8A35]/50 hover:bg-[#FFF5EC]"
                >
                  <BookOpen className="h-3.5 w-3.5 text-[#FF8A35]" /> 22-Lang Guides
                </button>
              </div>
            </div>

            {/* PART 3: WORKFORCE, VENDORS & CORPORATE CLIENTS */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => openCandidatesView('ALL', 'ALL')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openCandidatesView('ALL', 'ALL');
                }
              }}
              className="fz-glass-surface relative cursor-pointer overflow-hidden rounded-2xl border-[#16324F]/15 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#16324F]/45 hover:shadow-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7]"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#16324F]/15 bg-[#16324F]/10 text-[#16324F]">
                    <Building2 className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                      Part 3 • People &amp; Approvals
                    </div>
                    <h2 className="truncate font-display text-sm font-bold text-[#16324F]">
                      Workforce, Vendors &amp; Clients
                    </h2>
                  </div>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-[#16324F]/10 px-2 py-0.5 text-[10px] font-bold text-[#16324F]">
                  {metrics.totalVendors}V • {metrics.totalCorporateClients}C
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#64748B]">
                Manage contributors, allocate HR staff, approve Vendor/Partner agencies, and review Corporate Client applications.
              </p>
              <div className="mt-3.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openCandidatesView('ALL', 'ALL');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#16324F]/15 bg-[#16324F]/8 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:bg-[#16324F] hover:text-white"
                >
                  <UserCheck className="h-3.5 w-3.5" /> Candidates ({metrics.totalCandidates})
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('vendors');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#16324F]/15 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:bg-slate-100"
                >
                  <Building2 className="h-3.5 w-3.5 text-[#159BD7]" /> Vendors ({metrics.totalVendors})
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveTab('corporate');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#16324F]/15 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-[#16324F] transition hover:bg-slate-100"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#0E76A8]" /> Corporate ({metrics.totalCorporateClients})
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Total Candidates"
              value={String(metrics.totalCandidates)}
              subtitle={`${metrics.activeCandidates} verified`}
              tone="sky"
              icon={UserCheck}
              onClick={() => openCandidatesView('ALL', 'ALL')}
            />
            <KpiCard
              label="Pending Verification"
              value={String(metrics.pendingVerification)}
              subtitle="Registration / HR queue"
              tone="orange"
              icon={Clock}
              onClick={() => openCandidatesView('PENDING_VERIFICATION', 'ALL')}
            />
            <KpiCard
              label="Total Staff / Active"
              value={`${metrics.totalStaff} / ${metrics.activeStaff}`}
              subtitle="Super Admin provisioned"
              tone="navy"
              icon={Users}
              onClick={() => setActiveTab('staff')}
            />
            <KpiCard
              label="HR Pending Tasks"
              value={String(metrics.hrPendingTasks)}
              subtitle="Open HR task items"
              tone="orange"
              icon={Briefcase}
              onClick={() => setActiveTab('hr')}
            />
            <KpiCard
              label="Assigned / Unassigned"
              value={`${metrics.assignedCandidates} / ${metrics.unassignedCandidates}`}
              subtitle="HR allocation split"
              tone="sky"
              icon={Activity}
              onClick={() => openCandidatesView('ALL', metrics.unassignedCandidates > 0 ? 'UNASSIGNED' : 'ALL')}
            />
            <KpiCard
              label="Pending KYC Reviews"
              value={String(metrics.pendingKyc)}
              subtitle="Live Firestore queue"
              tone="navy"
              icon={ShieldAlert}
              onClick={() => setActiveTab('kyc')}
            />
            <KpiCard
              label="Pending Support Tickets"
              value={String(metrics.pendingSupport)}
              subtitle="Open / In Progress"
              tone="orange"
              icon={HelpCircle}
              onClick={() => setActiveTab('support')}
            />
            <KpiCard
              label="Task Completion Rate"
              value={metrics.completionPct}
              subtitle={`${metrics.approvedTasks} of ${metrics.totalTasks} tasks approved`}
              tone="sky"
              icon={CheckCircle2}
              onClick={() => setActiveTab('reports')}
            />
          </div>

          <AdminServerOperationalKpis onDrillDown={handleOperationalDrillDown} />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">Recent Registered Candidates</h2>
                <Button size="sm" variant="ghost" onClick={() => openCandidatesView('ALL', 'ALL')}>Manage All</Button>
              </div>
              <div className="mt-3.5 space-y-2">
                {workspace.candidates.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No registered candidates in Firestore yet.</p>
                ) : (
                  workspace.candidates.slice(0, 5).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => openCandidatesView('ALL', 'ALL')}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-white/70 p-2.5 text-left text-xs backdrop-blur-sm transition hover:border-[#159BD7]/40 hover:bg-white/95"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#16324F]">{c.fullName || c.email}</div>
                        <div className="truncate text-[11px] text-[#64748B]">{c.email || '—'} • {formatCandidatePhoneDisplay(c)}</div>
                        <div className="truncate text-[11px] text-[#64748B]">{[c.city, c.state].filter(Boolean).join(', ') || 'Location pending'} • Staff: {c.assignedStaffName || c.assignedHrName || 'Unassigned'}</div>
                      </div>
                      <Badge autoStatus>{c.lifecycleState || 'Registration Pending'}</Badge>
                    </button>
                  ))
                )}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">Recent Excel Report Uploads</h2>
                <Button size="sm" variant="ghost" onClick={() => setActiveTab('report-upload')}>Upload Center</Button>
              </div>
              <div className="mt-3.5 space-y-2">
                {workspace.workReportBatches.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No Excel reports uploaded yet. Open Excel Upload Center to import and auto-distribute candidate reports.</p>
                ) : (
                  workspace.workReportBatches.slice(0, 5).map((b) => (
                    <div key={b.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/70 bg-white/70 p-2.5 text-xs backdrop-blur-sm transition hover:bg-white/95">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#16324F]">{b.fileName || b.uploadId || b.id}</div>
                        <div className="text-[11px] text-[#64748B]">Imported: {b.importedCount ?? 0} • Unmatched/Conflict: {(b.unmatchedCount ?? 0) + (b.conflictCount ?? 0)}</div>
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

      {/* 1B. PENDING APPROVALS & ACTION QUEUES HUB */}
      {activeTab === 'pending-approvals' && (
        <AdminPendingApprovalsPanel
          role={role || 'super_admin'}
          metrics={metrics}
          unmatchedCount={(workspace.workReportBatches || []).reduce(
            (sum, b) => sum + Number(b.unmatchedCount || 0) + Number(b.conflictCount || 0),
            0
          )}
          onNavigate={(tabId) => setActiveTab(tabId)}
          onOpenCandidates={openCandidatesView}
        />
      )}

      {/* 2. STAFF MANAGEMENT & STAFF INVITATIONS */}
      {(activeTab === 'staff' || activeTab === 'staff-invite') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Staff Management..." />}>
          <StaffManagementPanel
            users={workspace.users}
            candidates={workspace.candidates}
            staff={workspace.staff}
            teams={workspace.teams}
            tasks={workspace.tasks}
            customRoles={workspace.customRoles}
            initialSectionTab={activeTab === 'staff-invite' ? 'invitations' : 'active'}
            onRefresh={loadData}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 3. ROLE & PERMISSION MANAGEMENT */}
      {activeTab === 'roles' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Roles & Permissions..." />}>
          <RolePermissionPanel
            customRoles={workspace.customRoles}
            onRefresh={loadData}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 3B. IN-HOUSE & CLIENT DATASET PROJECTS — SEPARATED OWNERSHIP VIEWS */}
      {(activeTab === 'dataset-projects' || activeTab === 'client-dataset-projects') && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Dataset Projects &amp; Tasks...</span>
            </div>
          }
        >
          <DatasetProjectsTasksPanel
            candidates={workspace.candidates}
            initialOwnershipFilter={
              activeTab === 'client-dataset-projects' ? 'CLIENT_PROJECT' : 'FUTUREZAR_OWNED_DATASET'
            }
            onOpenAssignmentEngine={openAssignmentEngine}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 3B2. CANDIDATE ASSIGNMENT & ELIGIBILITY ENGINE (AUTOMATIC / RULE-BASED / MANUAL) */}
      {activeTab === 'assignment-engine' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Assignment & Eligibility Engine..." />}>
          <CandidateAssignmentEnginePanel
            candidates={workspace.candidates}
            initialView={assignmentEngineTarget.view}
            initialProjectId={assignmentEngineTarget.projectId}
            initialTaskId={assignmentEngineTarget.taskId}
            navigationNonce={assignmentEngineTarget.nonce}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 3C. FUTUREZAR DATASETS — LAZY-LOADED SUPER ADMIN MANUAL VIDEO QC REVIEW */}
      {activeTab === 'video-qc' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Video QC Review Queue..." />}>
          <VideoQcReviewPanel onNotify={notify} onOpenQcTeam={() => setActiveTab('qc-team')} />
        </Suspense>
      )}

      {/* 3C-2. FUTUREZAR DATASETS — LAZY-LOADED QC TEAM MANAGEMENT */}
      {activeTab === 'qc-team' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading QC Team Management..." />}>
          <QcTeamManagementPanel onNotify={notify} onOpenQcQueue={() => setActiveTab('video-qc')} />
        </Suspense>
      )}

      {/* 3D. FUTUREZAR DATASETS — LAZY-LOADED DATASET LIBRARY & EXPORT */}
      {activeTab === 'dataset-library' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Dataset Library...</span>
            </div>
          }
        >
          <DatasetLibraryPanel
            onNotify={notify}
            onOpenQcPanel={() => setActiveTab('video-qc')}
          />
        </Suspense>
      )}

      {/* 4A-4F. WORK REPORTS UPLOAD CENTER, HISTORY, UNMATCHED, OVERVIEW, RECORDING APP & INSTRUCTIONS */}
      {activeTab === 'report-upload' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Excel Upload Center..." />}>
          <WorkReportUploadCenterPanel
            candidates={workspace.candidates}
            existingReports={workspace.workReports}
            onNotify={notify}
            onOpenHistory={() => setActiveTab('upload-history')}
            onOpenUnmatched={() => setActiveTab('unmatched-reports')}
          />
        </Suspense>
      )}

      {activeTab === 'upload-history' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Upload History..." />}>
          <UploadHistoryPanel batches={workspace.workReportBatches} />
        </Suspense>
      )}

      {activeTab === 'unmatched-reports' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Unmatched Reports..." />}>
          <UnmatchedReportsPanel
            unmatchedRecords={workspace.unmatchedReports}
            candidates={workspace.candidates}
            onNotify={notify}
          />
        </Suspense>
      )}

      {activeTab === 'candidate-reports' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Candidate Reports..." />}>
          <CandidateReportOverviewPanel
            workReports={workspace.workReports}
            revisions={workspace.workReportRevisions}
            isSuperAdmin
            onNotify={notify}
          />
        </Suspense>
      )}

      {activeTab === 'recording-app' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Recording App Settings..." />}>
          <RecordingAppSettingsPanel
            appConfig={workspace.recordingAppConfig}
            onNotify={notify}
          />
        </Suspense>
      )}

      {activeTab === 'instructions' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading 22-Language Guides..." />}>
          <InstructionManagementPanel
            instructions={workspace.recordingInstructions}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 5. CANDIDATE MANAGEMENT & SIMPLIFIED ASSIGNMENT */}
      {(activeTab === 'candidates' ||
        activeTab === 'candidates-pending' ||
        activeTab === 'candidates-suspended') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Candidate Management..." />}>
          <CandidateAssignmentPanel
            candidates={workspace.candidates}
            staff={workspace.staff}
            vendors={workspace.vendors}
            candidateAssignments={workspace.candidateAssignments}
            initialView={
              activeTab === 'candidates-pending'
                ? 'PENDING_VERIFICATION'
                : activeTab === 'candidates-suspended'
                  ? 'REJECTED_SUSPENDED'
                  : candidateDirectoryTarget.view
            }
            initialAssignFilter={candidateDirectoryTarget.assignmentFilter}
            filterNonce={
              candidateDirectoryTarget.nonce +
              (activeTab === 'candidates-pending' ? 1000 : activeTab === 'candidates-suspended' ? 2000 : 0)
            }
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 6. HR MANAGEMENT */}
      {activeTab === 'hr' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">HR Management</h1>
              <p className="mt-0.5 text-xs text-[#64748B]">Monitor HR Executives &amp; Managers, candidate screening load, and open HR tasks.</p>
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
        <Suspense fallback={<PanelLoadingFallback label="Loading Team Management..." />}>
          <TeamManagementPanel
            teams={workspace.teams}
            staff={workspace.staff}
            onRefresh={loadData}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 7B. CAREERS & RECRUITMENT MANAGEMENT (STAGE 3 — LAZY-LOADED) */}
      {(activeTab === 'careers' || activeTab === 'careers-applications') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Careers & Recruitment..." />}>
          <CareersManagementPanel
            initialSubTab={activeTab === 'careers-applications' ? 'applications' : 'jobs'}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 8. VENDOR MANAGEMENT */}
      {(activeTab === 'vendors' || activeTab === 'vendors-applications') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Vendor Management..." />}>
          <SuperAdminVendorManagementPanel
            initialView={activeTab === 'vendors-applications' ? 'applications' : 'approved'}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 9. CORPORATE CLIENT MANAGEMENT — LAZY APPLICATION REVIEW & APPROVED CLIENTS */}
      {activeTab === 'corporate' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Corporate Client Management...</span>
            </div>
          }
        >
          <CorporateApplicationReviewPanel onNotify={notify} />
        </Suspense>
      )}

      {/* 9B. CLIENT MARKETPLACE, CUSTOMER ENQUIRIES, QUOTATIONS & CALENDLY MEETINGS */}
      {(activeTab === 'marketplace-ops' || activeTab === 'customer-enquiries' || activeTab === 'meetings') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Marketplace, Enquiries & Meetings..." />}>
          <MarketplaceOperationsPanel
            initialSubTab={
              activeTab === 'customer-enquiries'
                ? 'inquiries'
                : activeTab === 'meetings'
                  ? 'meetings'
                  : 'datasets'
            }
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 9C. CLIENT PAYMENTS, REFUNDS, PAID ENTITLEMENTS & GATEWAY SETTINGS */}
      {(activeTab === 'payments-access' ||
        activeTab === 'payments-refunds' ||
        activeTab === 'payments-gateway') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Payments & Dataset Access..." />}>
          <PaymentAndEntitlementsPanel
            initialSubTab={
              activeTab === 'payments-refunds'
                ? 'refunds'
                : activeTab === 'payments-gateway'
                  ? 'config'
                  : 'orders'
            }
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* 10. KYC & VERIFICATION (PAN KYC + BANK VERIFICATION + COMPLIANCE HUB) */}
      {(activeTab === 'kyc' || activeTab === 'kyc-bank') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading KYC & Verification Queues..." />}>
          <SuperAdminFinancePanel
            candidates={workspace.candidates}
            onNotify={notify}
            workspaceMode="kyc"
            initialSubTab={
              activeTab === 'kyc-bank' || financeTarget.subTab === 'bank_kyc' ? 'bank_kyc' : 'pan_kyc'
            }
            initialStatusFilter={financeTarget.status}
            filterNonce={financeTarget.nonce + (activeTab === 'kyc-bank' ? 500 : 0)}
          />
        </Suspense>
      )}

      {activeTab === 'compliance-hub' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Legal, Agreements & Compliance Center..." />}>
          <LegalGovernanceCenter onNotify={notify} />
        </Suspense>
      )}

      {/* 11. CANDIDATE FINANCE, LEDGER & FINANCE OPERATIONS CENTER */}
      {(activeTab === 'finance' || activeTab === 'finance-ledger') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Finance & Withdrawals..." />}>
          <SuperAdminFinancePanel
            candidates={workspace.candidates}
            onNotify={notify}
            workspaceMode="finance"
            initialSubTab={
              activeTab === 'finance-ledger'
                ? 'transactions'
                : financeTarget.subTab === 'pan_kyc' || financeTarget.subTab === 'bank_kyc'
                  ? 'withdrawals'
                  : financeTarget.subTab
            }
            initialStatusFilter={financeTarget.status}
            filterNonce={financeTarget.nonce + (activeTab === 'finance-ledger' ? 600 : 0)}
          />
        </Suspense>
      )}

      {activeTab === 'finance-reconciliation' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Finance Operations, Tax & Reconciliation Center..." />}>
          <FinanceOperationsCenter onNavigate={(tabId) => setActiveTab(tabId)} onNotify={notify} />
        </Suspense>
      )}

      {/* 12. SUPPORT & HELP DESK */}
      {activeTab === 'support' && (
        <AdminSupportHelpDeskPanel
          supportTickets={workspace.supportTickets}
          role={role || 'super_admin'}
          onNavigate={(tabId) => setActiveTab(tabId)}
        />
      )}

      {/* 13. PLATFORM SETTINGS & STAGE 2 EMAIL COMMUNICATIONS */}
      {(activeTab === 'settings' || activeTab === 'email-comms') && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Platform & Email Settings..." />}>
          <AdminSystemConfigPanel onNotify={notify} />
        </Suspense>
      )}

      {/* 14. UNIFIED SECURITY & AUDIT LOGS */}
      {activeTab === 'logs' && (
        <Suspense fallback={<PanelLoadingFallback label="Loading Unified Security & Audit Logs..." />}>
          <AdminUnifiedAuditPanel fallbackLogs={workspace.activityLogs} />
        </Suspense>
      )}

      {/* 15. REPORTS & ANALYTICS */}
      {activeTab === 'reports' && (
        <div className="space-y-5">
          <div>
            <h1 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">Reports &amp; Analytics</h1>
            <p className="mt-0.5 text-xs text-[#64748B]">Live operational metrics computed strictly from Cloud Firestore records.</p>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Candidate Assignment Coverage" value={metrics.totalCandidates ? `${Math.round((metrics.assignedCandidates / metrics.totalCandidates) * 100)}%` : '0%'} subtitle={`${metrics.assignedCandidates}/${metrics.totalCandidates} assigned`} tone="sky" icon={UserCheck} onClick={() => openCandidatesView('ALL', 'ALL')} />
            <KpiCard label="Active Staff Utilization" value={metrics.totalStaff ? `${Math.round((metrics.activeStaff / metrics.totalStaff) * 100)}%` : '0%'} subtitle={`${metrics.activeStaff}/${metrics.totalStaff} active`} tone="navy" icon={Users} onClick={() => setActiveTab('staff')} />
            <KpiCard label="Task Approval Rate" value={metrics.completionPct} subtitle={`${metrics.approvedTasks}/${metrics.totalTasks} approved`} tone="orange" icon={CheckCircle2} onClick={() => setActiveTab('dataset-projects')} />
            <KpiCard label="Operational Teams" value={String(workspace.teams.length)} subtitle="Configured teams" tone="sky" icon={UsersRound} onClick={() => setActiveTab('teams')} />
          </div>
          <Card>
            <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">Task Status Breakdown</h2>
            <div className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {['Assigned', 'Accepted', 'In Progress', 'Submitted', 'Under Review', 'Approved', 'Rejected', 'Reassigned'].map((st) => (
                <div key={st} className="rounded-xl border border-slate-200/70 bg-white/75 p-3.5 backdrop-blur-sm">
                  <div className="text-[11px] font-semibold text-[#64748B]">{st}</div>
                  <div className="mt-1 font-display text-lg font-bold text-[#16324F]">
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
        <Suspense fallback={<PanelLoadingFallback label="Loading Account & Security..." />}>
          <SuperAdminAccountPanel
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            onProfileUpdated={(updated) => {
              if (updated?.displayName) setHeaderNameOverride(updated.displayName);
            }}
            onNotify={notify}
          />
        </Suspense>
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
    </DashboardShell>
  );
}
