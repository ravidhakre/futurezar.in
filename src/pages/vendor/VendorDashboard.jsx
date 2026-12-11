import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Briefcase,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  Plus,
  Settings,
  UserPlus,
  Users,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { BrandBarChart } from '../../components/charts/DashboardCharts';
import { FormInput, FormSelect } from '../../components/common/FormControls';
import {
  vendorDailyReports,
  vendorKpis,
  vendorNotifications,
  vendorPerformanceChart,
  vendorProfile,
  vendorProjects,
  vendorStatements,
  vendorTeamMembers,
} from '../../data/mock/vendorMock';
import { formatCurrency } from '../../utils/formatters';
import { runValidators, validateRequired } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuth } from '../../context/AuthContext';
import { callGetVendorPortalData } from '../../services/partnerPortalService';

const NAV_GROUPS = [
  {
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'company', label: 'Company Profile', icon: Building2 },
      { id: 'team', label: 'Team Members', icon: Users, badge: '48' },
      { id: 'add-member', label: 'Add Members', icon: UserPlus },
      { id: 'available-projects', label: 'Available Projects', icon: Briefcase },
      { id: 'assigned-projects', label: 'Assigned Projects', icon: ClipboardList },
      { id: 'allocation', label: 'Team Allocation', icon: Activity },
      { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
      { id: 'daily-reports', label: 'Daily Reports', icon: FileText },
      { id: 'performance', label: 'Performance', icon: BarChart3 },
      { id: 'earnings', label: 'Earnings', icon: IndianRupee },
      { id: 'statements', label: 'Payment Statements', icon: FileSpreadsheet },
      { id: 'support', label: 'Support', icon: HelpCircle },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const KPI_ICONS = {
  team: Users,
  activeWorkers: CheckCircle2,
  assigned: Briefcase,
  completed: ClipboardList,
  approvals: Clock,
  earnings: IndianRupee,
};

export default function VendorDashboard() {
  useDocumentTitle('Vendor Partner Portal');
  const { user, role } = useAuth();
  const isVendorLive = Boolean(user && ['vendor', 'admin', 'super_admin'].includes(role || ''));
  const [activeTab, setActiveTab] = useState('overview');
  const [chartRange, setChartRange] = useState('6M');
  const [members, setMembers] = useState(import.meta.env.DEV ? vendorTeamMembers : []);
  const [liveProjects, setLiveProjects] = useState(import.meta.env.DEV ? vendorProjects : []);
  const [liveProfile, setLiveProfile] = useState(import.meta.env.DEV ? vendorProfile : null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newMember, setNewMember] = useState({ name: '', role: '', city: '', project: 'Smart Warehouse Sorting' });
  const [memberErrors, setMemberErrors] = useState({});
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (!isVendorLive) return;
    let active = true;
    callGetVendorPortalData()
      .then((res) => {
        if (!active || !res?.ok) return;
        if (res.profile) {
          setLiveProfile({
            id: res.profile.id || user?.uid?.slice(0, 10) || 'VND',
            companyName: res.profile.businessName || 'Vendor Partner',
            ownerName: res.profile.ownerName || user?.displayName || 'Partner',
            email: res.profile.email || user?.email || '',
            city: res.profile.city || '—',
            state: res.profile.state || '—',
            businessType: res.profile.businessType || 'Workforce Agency',
            gst: res.profile.gstNumber || '—',
            teamSize: res.profile.teamSize || '—',
            industry: res.profile.industryExperience || 'AI Operations',
          });
        }
        if (Array.isArray(res.projects) && res.projects.length > 0) {
          setLiveProjects(
            res.projects.map((p) => ({
              id: p.projectId || p.id,
              name: p.title || 'Assigned Project',
              client: 'FutureZar Enterprise',
              industry: p.industry || 'AI Training',
              location: p.location || 'Pan-India',
              allocated: res.teamAssignments?.filter((a) => a.projectId === (p.projectId || p.id)).length || 0,
              required: p.requiredWorkers || 20,
              progress: 50,
              status: p.status || 'ACTIVE',
            }))
          );
        }
        if (Array.isArray(res.teamAssignments) && res.teamAssignments.length > 0) {
          setMembers(
            res.teamAssignments.map((a) => ({
              id: a.candidateId || a.assignmentId,
              name: a.candidateName || 'Assigned Contributor',
              role: 'AI Data Contributor',
              city: 'Assigned Scope',
              project: a.projectTitle || a.projectId,
              attendance: 'Verified',
              qaScore: 'Active',
              status: a.status || 'ACTIVE',
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isVendorLive]);

  const handleNavChange = (id) => {
    if (id === 'add-member') {
      setAddModalOpen(true);
      return;
    }
    setActiveTab(id);
  };

  const activeProfile = liveProfile || {
    id: user?.uid?.slice(0, 10) || 'PENDING',
    companyName: user?.displayName || 'Vendor Partner Account',
    ownerName: user?.displayName || 'Vendor Partner',
    email: user?.email || '',
    city: '—',
    state: '—',
    businessType: 'Workforce Partner',
    gst: '—',
    teamSize: String(members.length),
    industry: 'AI Operations',
  };
  const activeKpis = import.meta.env.DEV
    ? vendorKpis
    : [
        { id: 'team', label: 'Assigned Team Members', value: String(members.length), change: 'Cloud Firestore', tone: 'sky' },
        { id: 'assigned', label: 'Assigned Projects', value: String(liveProjects.length), change: 'Cloud Firestore', tone: 'navy' },
        { id: 'earnings', label: 'Settled Statements', value: '₹0', change: 'Requires Blaze Finance Backend', tone: 'orange' },
      ];
  const activeDailyReports = import.meta.env.DEV ? vendorDailyReports : [];
  const activeStatements = import.meta.env.DEV ? vendorStatements : [];
  const activeChartData = import.meta.env.DEV ? vendorPerformanceChart[chartRange] : [];
  const activeNotifications = import.meta.env.DEV ? vendorNotifications : [];

  const handleAddMember = (e) => {
    e.preventDefault();
    const errs = runValidators({
      name: validateRequired(newMember.name, 'Worker Name'),
      role: validateRequired(newMember.role, 'Role / Skill'),
      city: validateRequired(newMember.city, 'City'),
    });
    setMemberErrors(errs);
    if (Object.keys(errs).length > 0) return;

    if (!import.meta.env.DEV) {
      setAddModalOpen(false);
      setToast('Worker roster onboarding requires Cloud Functions v2 (Blaze plan) and Admin assignment.');
      setTimeout(() => setToast(''), 5000);
      return;
    }

    const added = {
      id: `WRK-${308 + members.length}`,
      name: newMember.name.trim(),
      role: newMember.role.trim(),
      city: newMember.city.trim(),
      project: newMember.project,
      attendance: '100%',
      qaScore: 'New',
      status: 'Onboarding',
    };
    setMembers((prev) => [added, ...prev]);
    setNewMember({ name: '', role: '', city: '', project: 'Smart Warehouse Sorting' });
    setAddModalOpen(false);
    setToast(`Added ${added.name} (${added.id}) to local DEV team roster.`);
    setTimeout(() => setToast(''), 4000);
  };

  const allocationColumns = [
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
    { key: 'location', label: 'Location' },
    {
      key: 'allocated',
      label: 'Team Allocated',
      render: (r) => (
        <span className="font-semibold text-[#16324F]">
          {r.allocated} / {r.required} workers
        </span>
      ),
    },
    {
      key: 'progress',
      label: 'Progress',
      render: (r) => (
        <div className="flex items-center gap-2 min-w-[110px]">
          <div className="h-2 flex-1 rounded-full bg-[#EAF7FF]">
            <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${r.progress}%` }} />
          </div>
          <span className="text-xs font-bold text-[#16324F]">{r.progress}%</span>
        </div>
      ),
    },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  const teamColumns = [
    { key: 'id', label: 'Worker ID' },
    { key: 'name', label: 'Name', render: (r) => <span className="font-semibold text-[#16324F]">{r.name}</span> },
    { key: 'role', label: 'Role' },
    { key: 'city', label: 'City' },
    { key: 'project', label: 'Assigned Project' },
    { key: 'attendance', label: 'Attendance' },
    { key: 'qaScore', label: 'QA Score' },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  return (
    <DashboardShell
      roleId="vendor"
      roleLabel="Vendor Partner Portal"
      userProfile={{
        name: activeProfile.ownerName,
        subtitle: activeProfile.companyName,
        email: activeProfile.email,
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={handleNavChange}
      notifications={activeNotifications}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="text-xs font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 1. Vendor Welcome Section */}
          <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                  Partner ID: {activeProfile.id} • {activeProfile.city}, {activeProfile.state}
                </span>
                <h1 className="mt-3 font-display text-2xl font-extrabold sm:text-3xl">{activeProfile.companyName}</h1>
                <p className="mt-1.5 text-sm text-slate-300">
                  Managing {members.length} assigned team records across {liveProjects.length} active projects.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="cta" size="sm" onClick={() => setAddModalOpen(true)}>
                  <Plus className="h-4 w-4" /> Add Team Member
                </Button>
                <Button variant="outlineLight" size="sm" onClick={() => setActiveTab('statements')}>
                  Payment Statements
                </Button>
              </div>
            </div>
          </div>

          {/* Vendor KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {activeKpis.map((kpi) => (
              <KpiCard
                key={kpi.id}
                label={kpi.label}
                value={kpi.value}
                subtitle={kpi.change}
                tone={kpi.tone}
                icon={KPI_ICONS[kpi.id]}
              />
            ))}
          </div>

          {/* 2. Team Performance Graph & 3. Project Status Overview */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#16324F]">Team Performance Graph</h2>
                  <p className="text-xs text-[#64748B]">Monthly completed tasks vs. QA compliance rate (%)</p>
                </div>
                <div className="flex rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-1">
                  {['3M', '6M'].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setChartRange(r)}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                        chartRange === r ? 'bg-[#159BD7] text-white' : 'text-[#64748B]'
                      }`}
                    >
                      Last {r}
                    </button>
                  ))}
                </div>
              </div>
              {activeChartData.length === 0 ? (
                <p className="py-10 text-center text-sm text-[#64748B]">
                  Performance telemetry populates automatically once project work reports are finalized.
                </p>
              ) : (
                <BrandBarChart
                  data={activeChartData}
                  xKey="month"
                  series={[
                    { key: 'tasks', label: 'Completed Tasks', color: '#159BD7' },
                    { key: 'qaRate', label: 'QA Pass Rate (%)', color: '#FF8A35' },
                  ]}
                />
              )}
            </Card>

            <Card className="lg:col-span-4">
              <h2 className="font-display text-lg font-bold text-[#16324F]">Project Status Overview</h2>
              <p className="text-xs text-[#64748B]">Live completion progress across assigned programs</p>
              <div className="mt-4 space-y-3.5">
                {liveProjects.length === 0 ? (
                  <p className="text-sm text-[#64748B]">No active projects assigned yet.</p>
                ) : (
                  liveProjects.map((p) => (
                    <div key={p.id}>
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className="truncate text-[#16324F] pr-2">{p.name}</span>
                        <span className="text-[#159BD7]">{p.progress}%</span>
                      </div>
                      <div className="mt-1.5 h-2 w-full rounded-full bg-[#EAF7FF]">
                        <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${p.progress}%` }} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          {/* 6. Project Allocation Table */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#16324F]">Project Allocation Table</h2>
                <p className="text-xs text-[#64748B]">Track worker headcount filled against project requirements.</p>
              </div>
              <Button variant="cta" size="sm" onClick={() => setAddModalOpen(true)}>
                <Plus className="h-4 w-4" /> Add Worker
              </Button>
            </div>
            <DataTable
              columns={allocationColumns}
              data={liveProjects}
              searchableKeys={['name', 'client', 'industry', 'location']}
              filterKey="status"
            />
          </div>

          {/* 4. Recent Team Activity, 5. Worker Attendance, 7. Payment Overview */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Worker Attendance & Daily Reports</h2>
                <Button variant="ghost" size="sm" onClick={() => setActiveTab('daily-reports')}>
                  All Reports
                </Button>
              </div>
              <div className="space-y-3">
                {activeDailyReports.length === 0 ? (
                  <p className="text-sm text-[#64748B]">No daily attendance reports recorded yet.</p>
                ) : (
                  activeDailyReports.map((rep) => (
                    <div
                      key={rep.id}
                      className="flex flex-col gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <div className="text-sm font-bold text-[#16324F]">{rep.project}</div>
                        <div className="text-xs text-[#64748B]">
                          {rep.date} • Present: {rep.workersPresent} • {rep.tasksLogged} tasks logged
                        </div>
                      </div>
                      <Badge autoStatus>{rep.status}</Badge>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card className="lg:col-span-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Payment Overview</h2>
                <Button variant="ghost" size="sm" onClick={() => setActiveTab('statements')}>
                  Statements
                </Button>
              </div>
              <div className="space-y-3">
                {activeStatements.length === 0 && (
                  <p className="text-sm text-[#64748B]">No settlement statements generated yet.</p>
                )}
                {activeStatements.map((st) => (
                  <div key={st.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] p-3.5">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#16324F] truncate">{st.project}</div>
                      <div className="text-xs text-[#64748B]">{st.id} • {st.period}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-display text-sm font-extrabold text-[#16324F]">{formatCurrency(st.amount)}</div>
                      <Badge autoStatus className="mt-1">{st.status}</Badge>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'company' && (
        <Card>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Vendor Company Profile</h2>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FormInput label="Company Name" value={activeProfile.companyName} readOnly />
            <FormInput label="Owner / Director" value={activeProfile.ownerName} readOnly />
            <FormInput label="Email" value={activeProfile.email} readOnly />
            <FormInput label="Business Type" value={activeProfile.businessType} readOnly />
            <FormInput label="GST Number" value={activeProfile.gst || '—'} readOnly />
            <FormInput label="City" value={activeProfile.city} readOnly />
            <FormInput label="State" value={activeProfile.state} readOnly />
            <FormInput label="Industry Experience" value={activeProfile.industry || '—'} readOnly />
          </div>
        </Card>
      )}

      {(activeTab === 'team' || activeTab === 'attendance') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-[#16324F]">
                {activeTab === 'attendance' ? 'Team Attendance Roster' : 'Team Members Directory'}
              </h2>
              <p className="text-sm text-[#64748B]">Search workers by name, city, or project allocation.</p>
            </div>
            <Button variant="cta" size="sm" onClick={() => setAddModalOpen(true)}>
              <Plus className="h-4 w-4" /> Add Team Member
            </Button>
          </div>
          <DataTable
            columns={teamColumns}
            data={members}
            searchableKeys={['name', 'role', 'city', 'project']}
            filterKey="status"
            pageSize={6}
          />
        </div>
      )}

      {(activeTab === 'available-projects' || activeTab === 'assigned-projects' || activeTab === 'allocation') && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Vendor Project Allocations</h2>
          <DataTable
            columns={allocationColumns}
            data={liveProjects}
            searchableKeys={['name', 'client', 'industry', 'location']}
            filterKey="industry"
          />
        </div>
      )}

      {activeTab === 'daily-reports' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Daily Shift & Task Reports</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Report ID' },
              { key: 'date', label: 'Date' },
              { key: 'project', label: 'Project' },
              { key: 'workersPresent', label: 'Attendance' },
              { key: 'tasksLogged', label: 'Tasks Logged' },
              { key: 'qaIssues', label: 'QA Flags' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={activeDailyReports}
            searchableKeys={['id', 'project']}
          />
        </div>
      )}

      {(activeTab === 'performance' || activeTab === 'earnings') && (
        <Card>
          <h2 className="font-display text-xl font-bold text-[#16324F]">
            {activeTab === 'earnings' ? 'Monthly Vendor Revenue' : 'Workforce Performance Analytics'}
          </h2>
          <div className="mt-6">
            {activeChartData.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#64748B]">
                Analytics populate automatically once finalized project batches are recorded.
              </p>
            ) : (
              <BrandBarChart
                data={activeChartData}
                xKey="month"
                height={320}
                series={
                  activeTab === 'earnings'
                    ? [{ key: 'revenue', label: 'Monthly Billing (₹)', color: '#FF8A35' }]
                    : [
                        { key: 'tasks', label: 'Tasks Completed', color: '#159BD7' },
                        { key: 'qaRate', label: 'QA Pass Rate (%)', color: '#16324F' },
                      ]
                }
              />
            )}
          </div>
        </Card>
      )}

      {activeTab === 'statements' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Project-Level Payment Statements</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Statement ID' },
              { key: 'period', label: 'Period' },
              { key: 'project', label: 'Project' },
              { key: 'workers', label: 'Workers Billed' },
              { key: 'amount', label: 'Amount', render: (r) => <span className="font-bold">{formatCurrency(r.amount)}</span> },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={activeStatements}
            searchableKeys={['id', 'project', 'period']}
            filterKey="status"
          />
        </div>
      )}

      {(activeTab === 'support' || activeTab === 'settings') && (
        <Card className="max-w-2xl">
          <h2 className="font-display text-xl font-bold text-[#16324F]">
            {activeTab === 'support' ? 'Vendor Operations Support' : 'Vendor Portal Preferences'}
          </h2>
          <p className="mt-2 text-sm text-[#64748B]">
            {activeTab === 'support'
              ? 'Dedicated vendor partner coordinators assist with roster scaling, shift schedules, and milestone billing statements at partners@futurezar.ai.'
              : 'Daily report reminders, worker onboarding alerts, and billing notifications are configured with your FutureZar Vendor Operations coordinator.'}
          </p>
        </Card>
      )}

      {/* Add Team Member Modal */}
      <Modal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add Team Member"
        subtitle="Add a field worker to your vendor roster."
      >
        <form onSubmit={handleAddMember} className="space-y-4">
          <FormInput
            label="Worker Full Name"
            required
            value={newMember.name}
            onChange={(e) => setNewMember({ ...newMember, name: e.target.value })}
            error={memberErrors.name}
            placeholder="e.g., Arjun Deshpande"
          />
          <FormInput
            label="Role / Specialization"
            required
            value={newMember.role}
            onChange={(e) => setNewMember({ ...newMember, role: e.target.value })}
            error={memberErrors.role}
            placeholder="e.g., Warehouse Associate / Retail Auditor"
          />
          <FormInput
            label="City"
            required
            value={newMember.city}
            onChange={(e) => setNewMember({ ...newMember, city: e.target.value })}
            error={memberErrors.city}
            placeholder="e.g., Bengaluru"
          />
          <FormSelect
            label="Initial Project Allocation"
            options={vendorProjects.map((p) => p.name)}
            value={newMember.project}
            onChange={(e) => setNewMember({ ...newMember, project: e.target.value })}
          />
          <div className="flex justify-end gap-2.5 pt-2">
            <Button variant="outline" onClick={() => setAddModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta">
              <UserPlus className="h-4 w-4" /> Add to Team Roster
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardShell>
  );
}
