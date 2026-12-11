import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileBarChart2,
  FileSignature,
  FolderKanban,
  Globe,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  Lock,
  Receipt,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { BrandAreaChart, BrandBarChart, BrandLineChart } from '../../components/charts/DashboardCharts';
import {
  activityLogs,
  adminActiveProjects,
  corporateClientsTable,
  internalTeamList,
  managementCharts,
  managementKpis,
  managementNotifications,
  managementProfile,
  pendingKycReviews,
  recentCandidateRegistrations,
  recentPaymentRequests,
  recentVendorRegistrations,
  recentWorkSubmissions,
  supportTickets,
} from '../../data/mock/managementMock';
import { formatCurrency } from '../../utils/formatters';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuth } from '../../context/AuthContext';
import { callGetGovernanceDashboardData } from '../../services/hrAndAdminService';
import AdminAgreementManagement from './AdminAgreementManagement';
import AdminTrainingProjectsPanel from './AdminTrainingProjectsPanel';
import AdminWorkOperationsPanel from './AdminWorkOperationsPanel';
import AdminFinancePanel from './AdminFinancePanel';
import {
  AdminNotificationsBroadcastPanel,
  AdminSystemConfigPanel,
} from './AdminGovernancePanel';

const NAV_GROUPS = [
  {
    title: 'MAIN',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'WORKFORCE',
    items: [
      { id: 'candidates', label: 'Candidates', icon: UserCheck },
      { id: 'vendors', label: 'Vendors', icon: Users },
      { id: 'corporate-clients', label: 'Corporate Clients', icon: Building2 },
      { id: 'internal-team', label: 'Internal Team', icon: ShieldCheck },
    ],
  },
  {
    title: 'OPERATIONS',
    items: [
      { id: 'projects', label: 'Projects', icon: FolderKanban, badge: '64' },
      { id: 'tasks', label: 'Task Management', icon: ClipboardCheck },
      { id: 'allocation', label: 'Workforce Allocation', icon: Activity },
      { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
      { id: 'submissions', label: 'Work Submissions', icon: UploadCloud },
      { id: 'quality', label: 'Quality Control', icon: ShieldAlert },
    ],
  },
  {
    title: 'FINANCE',
    items: [
      { id: 'payments', label: 'Payments', icon: CreditCard },
      { id: 'settlements', label: 'Vendor Settlements', icon: Wallet },
      { id: 'invoices', label: 'Invoices', icon: Receipt },
    ],
  },
  {
    title: 'MANAGEMENT',
    items: [
      { id: 'agreements', label: 'Agreements', icon: FileSignature },
      { id: 'reports', label: 'Reports', icon: FileBarChart2 },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'tickets', label: 'Support Tickets', icon: HelpCircle, badge: '2' },
      { id: 'cms', label: 'Website Content', icon: Globe },
      { id: 'settings', label: 'Settings', icon: Settings },
      { id: 'roles', label: 'Roles & Permissions', icon: Lock },
      { id: 'logs', label: 'Activity Logs', icon: ScrollText },
    ],
  },
];

const KPI_ICONS = {
  candidates: UserCheck,
  vendors: Users,
  clients: Building2,
  activeProjects: Briefcase,
  assignedWorkers: Activity,
  tasksCompleted: CheckCircle2,
  pendingApprovals: Clock,
  projectValue: IndianRupee,
};

const OVERVIEW_TABLE_TABS = [
  { id: 'candidates', label: 'Recent Candidates' },
  { id: 'vendors', label: 'Recent Vendors' },
  { id: 'projects', label: 'Active Projects' },
  { id: 'kyc', label: 'Pending KYC Reviews' },
  { id: 'submissions', label: 'Work Submissions' },
  { id: 'payments', label: 'Payment Requests' },
];

export default function ManagementDashboard() {
  useDocumentTitle('Management & Admin Dashboard');
  const { user, role } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [range, setRange] = useState('6M');
  const [overviewTableTab, setOverviewTableTab] = useState('candidates');
  const [candidateRows, setCandidateRows] = useState(
    import.meta.env.DEV ? recentCandidateRegistrations : []
  );
  const [vendorRows, setVendorRows] = useState(import.meta.env.DEV ? recentVendorRegistrations : []);
  const [corporateRows, setCorporateRows] = useState(import.meta.env.DEV ? corporateClientsTable : []);
  const [projectRows, setProjectRows] = useState(import.meta.env.DEV ? adminActiveProjects : []);
  const [kycRows, setKycRows] = useState(import.meta.env.DEV ? pendingKycReviews : []);
  const [paymentRows, setPaymentRows] = useState(
    import.meta.env.DEV ? recentPaymentRequests : []
  );
  const [ticketRows, setTicketRows] = useState(import.meta.env.DEV ? supportTickets : []);
  const [auditRows, setAuditRows] = useState(import.meta.env.DEV ? activityLogs : []);
  const [actionToast, setActionToast] = useState('');

  useEffect(() => {
    if (!user || !['management', 'admin', 'super_admin'].includes(role || '')) return;
    let active = true;
    callGetGovernanceDashboardData()
      .then((res) => {
        if (!active || !res?.ok) return;
        if (Array.isArray(res.candidates)) {
          setCandidateRows(
            res.candidates.map((c) => ({
              id: c.candidateId || c.uid,
              name: c.fullName || 'Candidate',
              city: [c.city, c.state].filter(Boolean).join(', ') || '—',
              industry: c.preferredIndustry || 'General',
              mode: c.workPreference || '—',
              registeredOn: c.createdAt?.toDate
                ? c.createdAt.toDate().toLocaleDateString()
                : typeof c.createdAt === 'string'
                  ? c.createdAt
                  : 'Recorded',
              status: c.lifecycleState || 'Registration Pending',
            }))
          );
        }
        if (Array.isArray(res.vendors)) {
          setVendorRows(
            res.vendors.map((v) => ({
              id: v.id,
              company: v.businessName || 'Vendor',
              owner: v.ownerName || '—',
              city: [v.city, v.state].filter(Boolean).join(', ') || '—',
              teamSize: v.teamSize || 0,
              specialty: v.industryExperience || 'General',
              status: v.status || 'Active',
            }))
          );
        }
        if (Array.isArray(res.corporateClients)) {
          setCorporateRows(
            res.corporateClients.map((c) => ({
              id: c.id,
              company: c.companyName || 'Corporate Client',
              contact: c.contactPerson || '—',
              industry: c.industry || 'Enterprise AI',
              activeProjects: c.activeProjects || 0,
              totalSpend: c.totalSpend || '—',
              status: c.status || 'Active',
            }))
          );
        }
        if (Array.isArray(res.projects)) {
          setProjectRows(
            res.projects.map((p) => ({
              id: p.projectId || p.id,
              name: p.title || 'Project',
              client: p.corporateClientId || 'FutureZar',
              industry: p.industry || 'AI Training',
              workers: `${p.assignedWorkers || 0} / ${p.requiredWorkers || 0}`,
              completion: p.completion || '—',
              value: p.budget ? formatCurrency(p.budget) : '—',
              status: p.status || 'ACTIVE',
            }))
          );
        }
        if (Array.isArray(res.kycSubmissions)) {
          setKycRows(
            res.kycSubmissions.map((k) => ({
              id: k.id || k.submissionId,
              entity: k.candidateId || k.candidateUid,
              type: 'Candidate',
              document: Array.isArray(k.documentTypes) ? k.documentTypes.join(', ') : 'KYC Packet',
              city: '—',
              status: k.submissionStatus || 'UNDER_REVIEW',
            }))
          );
        }
        if (Array.isArray(res.withdrawalRequests)) {
          setPaymentRows(
            res.withdrawalRequests.map((w) => ({
              id: w.id || w.withdrawalId,
              recipient: w.candidateId || w.candidateUid,
              role: 'Candidate',
              project: 'Wallet Withdrawal',
              amount: Number(w.amountInr || 0),
              status: w.status || 'REQUESTED',
            }))
          );
        }
        if (Array.isArray(res.supportTickets)) {
          setTicketRows(
            res.supportTickets.map((t) => ({
              id: t.ticketNumber || t.id,
              requester: t.requesterEmail || t.requesterUid || 'User',
              role: t.requesterRole || 'Candidate',
              subject: t.subject || '—',
              priority: t.priority || 'Normal',
              updated: t.createdAt || 'Recent',
              status: t.status || 'OPEN',
            }))
          );
        }
        if (Array.isArray(res.auditLogs)) {
          setAuditRows(
            res.auditLogs.map((l) => ({
              id: l.id,
              actor: `${l.actorRole || 'system'} (${l.actorUid || '—'})`,
              action: `${l.action || 'AUDIT_EVENT'} -> ${l.targetCollection || ''}/${l.targetId || ''}`,
              time: l.createdAt || 'Recent',
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, role]);

  const charts = managementCharts[range];
  const liveKpis = import.meta.env.DEV
    ? managementKpis
    : [
        { id: 'candidates', label: 'Registered Candidates', value: String(candidateRows.length), delta: 'Live', sub: 'Cloud Firestore', tone: 'sky' },
        { id: 'vendors', label: 'Vendor Partners', value: String(vendorRows.length), delta: 'Live', sub: 'Cloud Firestore', tone: 'navy' },
        { id: 'clients', label: 'Corporate Clients', value: String(corporateRows.length), delta: 'Live', sub: 'Cloud Firestore', tone: 'sky' },
        { id: 'activeProjects', label: 'Active Projects', value: String(projectRows.length), delta: 'Live', sub: 'Cloud Firestore', tone: 'orange' },
        { id: 'pendingApprovals', label: 'Pending KYC Reviews', value: String(kycRows.length), delta: 'Live', sub: 'Requires Admin review', tone: 'orange' },
        { id: 'projectValue', label: 'Withdrawal Requests', value: String(paymentRows.length), delta: 'Live', sub: 'Finance ledger', tone: 'navy' },
      ];

  const notify = (msg) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(''), 4500);
  };

  const handleKycStatus = (id, nextStatus) => {
    if (!import.meta.env.DEV) {
      notify(
        `KYC ${nextStatus} for ${id} requires deployed Cloud Functions v2 (reviewKycSubmission) and verified malware scan verdicts.`
      );
      return;
    }
    setKycRows((prev) => prev.map((r) => (r.id === id ? { ...r, status: nextStatus } : r)));
    notify(`DEV KYC item ${id} marked as ${nextStatus}.`);
  };

  const handlePaymentStatus = (id, nextStatus) => {
    if (!import.meta.env.DEV) {
      notify(
        `Withdrawal ${nextStatus} for ${id} requires deployed Cloud Functions v2 (reviewCandidateWithdrawal) on Blaze plan.`
      );
      return;
    }
    setPaymentRows((prev) => prev.map((r) => (r.id === id ? { ...r, status: nextStatus } : r)));
    notify(`DEV payment request ${id} updated to ${nextStatus}.`);
  };

  const candidateCols = [
    { key: 'id', label: 'ID' },
    { key: 'name', label: 'Candidate Name', render: (r) => <span className="font-semibold text-[#16324F]">{r.name}</span> },
    { key: 'city', label: 'Location' },
    { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
    { key: 'mode', label: 'Work Mode' },
    { key: 'registeredOn', label: 'Registered' },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  const vendorCols = [
    { key: 'id', label: 'ID' },
    { key: 'company', label: 'Vendor Company', render: (r) => <span className="font-semibold text-[#16324F]">{r.company}</span> },
    { key: 'owner', label: 'Owner' },
    { key: 'city', label: 'City' },
    { key: 'teamSize', label: 'Team Size', render: (r) => `${r.teamSize} workers` },
    { key: 'specialty', label: 'Industry Focus' },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  const projectCols = [
    {
      key: 'name',
      label: 'Project Name',
      render: (r) => (
        <div>
          <div className="font-semibold text-[#16324F]">{r.name}</div>
          <div className="text-xs text-[#64748B]">{r.id} • {r.client}</div>
        </div>
      ),
    },
    { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
    { key: 'workers', label: 'Workers' },
    { key: 'completion', label: 'Completion' },
    { key: 'value', label: 'Est. Value', render: (r) => <span className="font-bold">{r.value}</span> },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  const kycCols = [
    { key: 'id', label: 'KYC ID' },
    { key: 'entity', label: 'Applicant / Entity', render: (r) => <span className="font-semibold text-[#16324F]">{r.entity}</span> },
    { key: 'type', label: 'Role', render: (r) => <Badge variant={r.type === 'Vendor' ? 'orange' : 'sky'}>{r.type}</Badge> },
    { key: 'document', label: 'Submission Type' },
    { key: 'city', label: 'City' },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
    {
      key: 'actions',
      label: 'Demo Action',
      align: 'right',
      render: (r) =>
        r.status === 'Approved' ? (
          <span className="text-xs font-semibold text-emerald-600">Verified</span>
        ) : (
          <div className="inline-flex gap-1.5">
            <Button size="sm" variant="primary" onClick={() => handleKycStatus(r.id, 'Approved')}>
              Approve
            </Button>
            <Button size="sm" variant="outline" onClick={() => handleKycStatus(r.id, 'Flagged')}>
              Flag
            </Button>
          </div>
        ),
    },
  ];

  const submissionCols = [
    { key: 'id', label: 'Batch ID' },
    { key: 'contributor', label: 'Contributor / Team', render: (r) => <span className="font-semibold text-[#16324F]">{r.contributor}</span> },
    { key: 'project', label: 'Project' },
    { key: 'items', label: 'Deliverables' },
    { key: 'qaScore', label: 'QA Score', render: (r) => <span className="font-bold text-[#159BD7]">{r.qaScore}</span> },
    { key: 'submittedAt', label: 'Submitted' },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  const paymentCols = [
    { key: 'id', label: 'Request ID' },
    { key: 'recipient', label: 'Recipient', render: (r) => <span className="font-semibold text-[#16324F]">{r.recipient}</span> },
    { key: 'role', label: 'Category', render: (r) => <Badge variant="neutral">{r.role}</Badge> },
    { key: 'project', label: 'Project' },
    { key: 'amount', label: 'Amount', render: (r) => <span className="font-bold">{formatCurrency(r.amount)}</span> },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
    {
      key: 'action',
      label: 'Demo Action',
      align: 'right',
      render: (r) =>
        r.status === 'Pending' ? (
          <Button size="sm" variant="cta" onClick={() => handlePaymentStatus(r.id, 'Approved')}>
            Approve
          </Button>
        ) : (
          <span className="text-xs text-[#64748B]">Logged</span>
        ),
    },
  ];

  const renderOverviewCharts = () => (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card>
        <div className="mb-4">
          <h3 className="font-display text-base font-bold text-[#16324F]">Monthly Project Growth</h3>
          <p className="text-xs text-[#64748B]">Active vs. completed real-world AI projects (fictional demo scale)</p>
        </div>
        <BrandAreaChart
          data={charts.monthlyProjectGrowth}
          xKey="month"
          series={[
            { key: 'projects', label: 'Active Projects', color: '#159BD7' },
            { key: 'completed', label: 'Completed Projects', color: '#FF8A35' },
          ]}
        />
      </Card>

      <Card>
        <div className="mb-4">
          <h3 className="font-display text-base font-bold text-[#16324F]">Candidate Registration Growth</h3>
          <p className="text-xs text-[#64748B]">Monthly demo onboarding velocity across Indian regions</p>
        </div>
        <BrandBarChart
          data={charts.candidateRegistrationGrowth}
          xKey="month"
          series={[{ key: 'candidates', label: 'New Candidates', color: '#16324F' }]}
        />
      </Card>

      <Card>
        <div className="mb-4">
          <h3 className="font-display text-base font-bold text-[#16324F]">Workforce Performance by Industry</h3>
          <p className="text-xs text-[#64748B]">Average QA pass rate (%) vs. workforce utilization (%)</p>
        </div>
        <BrandBarChart
          data={charts.workforcePerformance}
          xKey="industry"
          series={[
            { key: 'qaScore', label: 'QA Pass Rate (%)', color: '#159BD7' },
            { key: 'utilization', label: 'Utilization (%)', color: '#FF8A35' },
          ]}
        />
      </Card>

      <Card>
        <div className="mb-4">
          <h3 className="font-display text-base font-bold text-[#16324F]">Project Completion Rate vs. SLA</h3>
          <p className="text-xs text-[#64748B]">Monthly milestone delivery percentage against target SLA (%)</p>
        </div>
        <BrandLineChart
          data={charts.projectCompletionRate}
          xKey="month"
          series={[
            { key: 'rate', label: 'Completion Rate (%)', color: '#159BD7' },
            { key: 'slaTarget', label: 'SLA Benchmark (%)', color: '#FF8A35' },
          ]}
        />
      </Card>
    </div>
  );

  return (
    <DashboardShell
      roleId="management"
      roleLabel="Management Command Center"
      userProfile={{
        name: user?.displayName || (import.meta.env.DEV ? managementProfile.name : 'FutureZar Admin'),
        subtitle: role ? `Role: ${role.toUpperCase()}` : managementProfile.role,
        email: user?.email || (import.meta.env.DEV ? managementProfile.email : ''),
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      notifications={import.meta.env.DEV ? managementNotifications : []}
    >
      {actionToast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          <span>{actionToast}</span>
          <button type="button" onClick={() => setActionToast('')} className="text-xs font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Header Command Banner */}
          <div className="flex flex-col justify-between gap-4 rounded-3xl bg-[#16324F] p-6 text-white shadow-card md:flex-row md:items-center">
            <div>
              <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                {managementProfile.department} • Sample Enterprise Telemetry
              </span>
              <h1 className="mt-2.5 font-display text-2xl font-extrabold sm:text-3xl">
                FutureZar Management Overview
              </h1>
              <p className="mt-1 text-sm text-slate-300">
                Unified visibility across candidate registries, workforce vendors, corporate AI projects, quality control, and settlements.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-xl border border-white/15 bg-white/10 p-1">
                {['3M', '6M'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRange(r)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      range === r ? 'bg-[#FF8A35] text-white' : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    Last {r}
                  </button>
                ))}
              </div>
              <Button variant="primary" size="sm" onClick={() => setActiveTab('reports')}>
                Export Demo Digest
              </Button>
            </div>
          </div>

          {/* Overview KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {liveKpis.map((kpi) => (
              <KpiCard
                key={kpi.id}
                label={kpi.label}
                value={kpi.value}
                delta={kpi.delta}
                subtitle={kpi.sub}
                tone={kpi.tone}
                icon={KPI_ICONS[kpi.id]}
              />
            ))}
          </div>

          {/* Analytics Charts (DEV mock telemetry hidden in production until live metrics exist) */}
          {import.meta.env.DEV && renderOverviewCharts()}

          {/* Interactive 6-Table Operational Command Hub */}
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-xl font-bold text-[#16324F]">Operational Queues & Registries</h2>
                <p className="text-xs text-[#64748B]">
                  Switch views to review candidates, vendors, active projects, pending KYC, work submissions, and payment requests.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {OVERVIEW_TABLE_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setOverviewTableTab(t.id)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                    overviewTableTab === t.id
                      ? 'bg-[#16324F] text-white shadow-sm'
                      : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {overviewTableTab === 'candidates' && (
              <DataTable
                columns={candidateCols}
                data={candidateRows}
                searchableKeys={['name', 'city', 'industry']}
                filterKey="status"
              />
            )}
            {overviewTableTab === 'vendors' && (
              <DataTable
                columns={vendorCols}
                data={vendorRows}
                searchableKeys={['company', 'owner', 'city', 'specialty']}
                filterKey="status"
              />
            )}
            {overviewTableTab === 'projects' && (
              <DataTable
                columns={projectCols}
                data={projectRows}
                searchableKeys={['name', 'client', 'industry']}
                filterKey="industry"
              />
            )}
            {overviewTableTab === 'kyc' && (
              <DataTable
                columns={kycCols}
                data={kycRows}
                searchableKeys={['entity', 'city', 'document']}
                filterKey="type"
                filterLabel="All Roles"
              />
            )}
            {overviewTableTab === 'submissions' && (
              <DataTable
                columns={submissionCols}
                data={import.meta.env.DEV ? recentWorkSubmissions : []}
                searchableKeys={['contributor', 'project', 'id']}
                filterKey="status"
              />
            )}
            {overviewTableTab === 'payments' && (
              <DataTable
                columns={paymentCols}
                data={paymentRows}
                searchableKeys={['recipient', 'project', 'id']}
                filterKey="status"
              />
            )}
          </div>
        </div>
      )}

      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Platform Analytics</h1>
              <p className="text-sm text-[#64748B]">Cross-industry workforce growth, QA benchmarks, and SLA tracking.</p>
            </div>
            <div className="flex rounded-xl border border-[#E5EAF0] bg-white p-1">
              {['3M', '6M'].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    range === r ? 'bg-[#159BD7] text-white' : 'text-[#64748B]'
                  }`}
                >
                  Last {r}
                </button>
              ))}
            </div>
          </div>
          {renderOverviewCharts()}
        </div>
      )}

      {activeTab === 'candidates' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Candidate Registry</h1>
          <DataTable
            columns={candidateCols}
            data={candidateRows}
            searchableKeys={['name', 'city', 'industry', 'mode']}
            filterKey="status"
            pageSize={6}
          />
        </div>
      )}

      {activeTab === 'vendors' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Vendor Partner Directory</h1>
          <DataTable
            columns={vendorCols}
            data={vendorRows}
            searchableKeys={['company', 'owner', 'city', 'specialty']}
            filterKey="status"
            pageSize={6}
          />
        </div>
      )}

      {activeTab === 'corporate-clients' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Corporate Clients</h1>
          <DataTable
            columns={[
              { key: 'id', label: 'Client ID' },
              { key: 'company', label: 'Organization', render: (r) => <span className="font-semibold text-[#16324F]">{r.company}</span> },
              { key: 'contact', label: 'Primary Contact' },
              { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
              { key: 'activeProjects', label: 'Active Projects' },
              { key: 'totalSpend', label: 'Project Value', render: (r) => <span className="font-bold">{r.totalSpend}</span> },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={corporateRows}
            searchableKeys={['company', 'contact', 'industry']}
            filterKey="status"
          />
        </div>
      )}

      {activeTab === 'internal-team' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Internal Operations Team</h1>
          <DataTable
            columns={[
              { key: 'id', label: 'Staff ID' },
              { key: 'name', label: 'Name', render: (r) => <span className="font-semibold text-[#16324F]">{r.name}</span> },
              { key: 'role', label: 'Role' },
              { key: 'region', label: 'Operational Region' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={import.meta.env.DEV ? internalTeamList : []}
            searchableKeys={['name', 'role', 'region']}
          />
        </div>
      )}

      {(activeTab === 'projects' || activeTab === 'tasks' || activeTab === 'allocation' || activeTab === 'attendance') && (
        <AdminTrainingProjectsPanel onNotify={notify} />
      )}

      {(activeTab === 'submissions' || activeTab === 'quality') && (
        <div className="space-y-6">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            {activeTab === 'quality' ? 'Quality Control & KYC Verification' : 'Recent Work Submissions'}
          </h1>
          <DataTable
            columns={submissionCols}
            data={import.meta.env.DEV ? recentWorkSubmissions : []}
            searchableKeys={['contributor', 'project', 'id']}
            filterKey="status"
          />
          <div>
            <h2 className="mb-3 font-display text-lg font-bold text-[#16324F]">Pending KYC Reviews</h2>
            <DataTable columns={kycCols} data={kycRows} searchableKeys={['entity', 'city']} filterKey="type" />
          </div>
        </div>
      )}

      {(activeTab === 'payments' || activeTab === 'settlements' || activeTab === 'invoices') && (
        <AdminFinancePanel onNotify={notify} />
      )}

      {activeTab === 'tickets' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Support Tickets</h1>
          <DataTable
            columns={[
              { key: 'id', label: 'Ticket #' },
              { key: 'requester', label: 'Requester', render: (r) => <span className="font-semibold text-[#16324F]">{r.requester}</span> },
              { key: 'role', label: 'Portal', render: (r) => <Badge variant="sky">{r.role}</Badge> },
              { key: 'subject', label: 'Subject' },
              { key: 'priority', label: 'Priority', render: (r) => <Badge variant={r.priority === 'High' ? 'danger' : 'neutral'}>{r.priority}</Badge> },
              { key: 'updated', label: 'Updated' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={ticketRows}
            searchableKeys={['requester', 'subject', 'role']}
            filterKey="status"
          />
        </div>
      )}

      {activeTab === 'logs' && (
        <Card>
          <h1 className="font-display text-xl font-bold text-[#16324F]">System Activity Logs</h1>
          <div className="mt-5 space-y-3">
            {auditRows.length === 0 ? (
              <p className="text-sm text-[#64748B]">
                No audit log entries found (or requires Super Admin Custom Claim to read `audit_logs`).
              </p>
            ) : (
              auditRows.map((log) => (
                <div key={log.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/70 p-4 sm:flex-row sm:items-center">
                  <div>
                    <div className="text-sm font-bold text-[#16324F]">{log.actor}</div>
                    <div className="text-xs text-[#64748B]">{log.action}</div>
                  </div>
                  <span className="text-xs font-medium text-[#64748B] shrink-0">{log.time}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {activeTab === 'roles' && (
        <Card>
          <h1 className="font-display text-xl font-bold text-[#16324F]">Roles & Permissions Matrix</h1>
          <p className="mt-1 text-sm text-[#64748B]">Role-based access control enforced via Firebase Authentication Custom Claims and deny-by-default Firestore Security Rules.</p>
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              { role: 'Super Admin / Operations VP', scope: 'Full visibility across projects, approvals, finance, and role configuration.' },
              { role: 'QA Lead & Reviewers', scope: 'Inspect submissions, assign accuracy scores, flag rework, and approve SOP modules.' },
              { role: 'Vendor Ops Manager', scope: 'Onboard partner agencies, allocate multi-worker rosters, and audit attendance.' },
              { role: 'Finance & Settlements', scope: 'Reconcile project milestones, verify vendor statements, and generate client invoices.' },
            ].map((item) => (
              <div key={item.role} className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5">
                <div className="font-display text-base font-bold text-[#16324F]">{item.role}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{item.scope}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {activeTab === 'agreements' && (
        <AdminAgreementManagement onNotify={notify} />
      )}

      {activeTab === 'reports' && (
        <AdminWorkOperationsPanel onNotify={notify} />
      )}

      {activeTab === 'notifications' && (
        <AdminNotificationsBroadcastPanel onNotify={notify} />
      )}

      {(activeTab === 'settings' || activeTab === 'cms') && (
        <AdminSystemConfigPanel onNotify={notify} />
      )}
    </DashboardShell>
  );
}
