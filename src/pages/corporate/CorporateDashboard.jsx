import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileBarChart2,
  FilePlus2,
  FolderKanban,
  HelpCircle,
  LayoutDashboard,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { BrandAreaChart } from '../../components/charts/DashboardCharts';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  corporateInvoices,
  corporateKpis,
  corporateNotifications,
  corporateProfile,
  corporateProjects,
  corporateReports,
  corporateWorkforceChart,
} from '../../data/mock/corporateMock';
import { INDUSTRIES } from '../../data/mock/websiteData';
import { formatCurrency } from '../../utils/formatters';
import { runValidators, validateRequired } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuth } from '../../context/AuthContext';
import {
  callGetCorporatePortalData,
  callSubmitCorporateProjectBrief,
} from '../../services/partnerPortalService';

const NAV_GROUPS = [
  {
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'company', label: 'Company Profile', icon: Building2 },
      { id: 'submit-project', label: 'Submit New Project', icon: FilePlus2 },
      { id: 'projects', label: 'My Projects', icon: FolderKanban, badge: '6' },
      { id: 'workforce', label: 'Workforce Overview', icon: Users },
      { id: 'reports', label: 'Project Reports', icon: FileBarChart2 },
      { id: 'quality', label: 'Quality Reports', icon: ShieldCheck },
      { id: 'invoices', label: 'Invoices', icon: Receipt },
      { id: 'support', label: 'Support', icon: HelpCircle },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const KPI_ICONS = {
  total: FolderKanban,
  active: Activity,
  completed: CheckCircle2,
  workers: Users,
  reports: Clock,
};

export default function CorporateDashboard() {
  useDocumentTitle('Corporate Client Portal');
  const { user, role } = useAuth();
  const isCorporateLive = Boolean(user && ['corporate', 'admin', 'super_admin'].includes(role || ''));
  const [activeTab, setActiveTab] = useState('overview');
  const [chartRange, setChartRange] = useState('6M');
  const [projects, setProjects] = useState(import.meta.env.DEV ? corporateProjects : []);
  const [liveCorpProfile, setLiveCorpProfile] = useState(import.meta.env.DEV ? corporateProfile : null);

  useEffect(() => {
    if (!isCorporateLive) return;
    let active = true;
    callGetCorporatePortalData()
      .then((res) => {
        if (!active || !res?.ok) return;
        if (res.profile) {
          setLiveCorpProfile({
            id: res.profile.id || user?.uid?.slice(0, 10) || 'CRP',
            companyName: res.profile.companyName || 'Corporate Client',
            contactPerson: res.profile.contactPerson || user?.displayName || 'Client',
            email: res.profile.businessEmail || user?.email || '',
            industry: res.profile.industry || 'Enterprise AI',
            location: res.profile.location || '—',
            companySize: res.profile.companySize || '—',
          });
        }
        if (Array.isArray(res.projects) && res.projects.length > 0) {
          setProjects(
            res.projects.map((p) => ({
              id: p.projectId || p.id,
              title: p.title || 'Project',
              industry: p.industry || 'AI Training',
              workType: 'Structured Capture',
              workMode: p.workMode || 'Hybrid',
              location: p.location || 'Pan-India',
              workersAllocated:
                res.operationalSummaries?.find((s) => s.projectId === (p.projectId || p.id))
                  ?.assignedWorkers || 0,
              requiredWorkers: p.requiredWorkers || 20,
              startDate: p.startDate || '—',
              endDate: p.endDate || '—',
              qaPassRate: 'Monitored',
              completion: 50,
              status: p.status || 'ACTIVE',
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isCorporateLive]);

  // Submit New Project Form
  const [newProj, setNewProj] = useState({
    title: '',
    industry: '',
    description: '',
    workType: '',
    requiredWorkers: '',
    location: '',
    workMode: '',
    startDate: '',
    endDate: '',
    specialRequirements: '',
  });
  const [projErrors, setProjErrors] = useState({});
  const [projSubmitted, setProjSubmitted] = useState(false);

  const handleSubmitProject = async (e) => {
    e.preventDefault();
    const errs = runValidators({
      title: validateRequired(newProj.title, 'Project Title'),
      industry: validateRequired(newProj.industry, 'Industry'),
      description: validateRequired(newProj.description, 'Project Description'),
      workType: validateRequired(newProj.workType, 'Work Type'),
      requiredWorkers: validateRequired(newProj.requiredWorkers, 'Required Workers'),
      location: validateRequired(newProj.location, 'Location'),
      workMode: validateRequired(newProj.workMode, 'Work Mode'),
      startDate: validateRequired(newProj.startDate, 'Expected Start Date'),
      endDate: validateRequired(newProj.endDate, 'Expected End Date'),
    });
    setProjErrors(errs);
    if (Object.keys(errs).length > 0) return;

    let createdId = `CRP-PRJ-0${projects.length + 1}`;
    if (!import.meta.env.DEV || (user && role === 'corporate')) {
      try {
        const res = await callSubmitCorporateProjectBrief({
          title: newProj.title.trim(),
          industry: newProj.industry,
          description: newProj.description.trim(),
          workMode: newProj.workMode,
          location: newProj.location.trim(),
          requiredWorkers: Number(newProj.requiredWorkers) || 20,
        });
        createdId = res.requestId || createdId;
      } catch (err) {
        setProjErrors({
          title:
            err?.message ||
            'Corporate project brief submission requires deployed Cloud Functions v2 (Blaze plan).',
        });
        return;
      }
    }

    const created = {
      id: createdId,
      title: newProj.title.trim(),
      industry: newProj.industry,
      workType: newProj.workType.trim(),
      workMode: newProj.workMode,
      location: newProj.location.trim(),
      workersAllocated: 0,
      requiredWorkers: Number(newProj.requiredWorkers) || 20,
      startDate: newProj.startDate,
      endDate: newProj.endDate,
      qaPassRate: 'Pending',
      completion: 5,
      status: 'SUBMITTED_FOR_REVIEW',
    };
    setProjects((prev) => [created, ...prev]);
    setProjSubmitted(true);
  };

  const projectColumns = [
    {
      key: 'title',
      label: 'Project Title',
      render: (r) => (
        <div>
          <div className="font-semibold text-[#16324F]">{r.title}</div>
          <div className="text-xs text-[#64748B]">{r.id} • {r.workType}</div>
        </div>
      ),
    },
    { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
    { key: 'location', label: 'Location' },
    {
      key: 'workersAllocated',
      label: 'Workforce',
      render: (r) => `${r.workersAllocated} / ${r.requiredWorkers}`,
    },
    { key: 'qaPassRate', label: 'QA Score' },
    {
      key: 'completion',
      label: 'Progress',
      render: (r) => (
        <div className="flex items-center gap-2 min-w-[100px]">
          <div className="h-2 flex-1 rounded-full bg-[#EAF7FF]">
            <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${r.completion}%` }} />
          </div>
          <span className="text-xs font-bold">{r.completion}%</span>
        </div>
      ),
    },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
  ];

  const activeCorpProfile = liveCorpProfile || {
    id: user?.uid?.slice(0, 10) || 'PENDING',
    companyName: user?.displayName || 'Corporate Client Account',
    contactPerson: user?.displayName || 'Enterprise Contact',
    email: user?.email || '',
    industry: 'Enterprise AI',
    location: '—',
    companySize: '—',
  };
  const activeCorpKpis = import.meta.env.DEV
    ? corporateKpis
    : [
        { id: 'total', label: 'Assigned Projects', value: String(projects.length), change: 'Cloud Firestore', tone: 'sky' },
        { id: 'active', label: 'Active Programs', value: String(projects.filter((p) => p.status === 'ACTIVE').length), change: 'Cloud Firestore', tone: 'navy' },
        { id: 'workers', label: 'Allocated Workers', value: String(projects.reduce((s, p) => s + Number(p.workersAllocated || 0), 0)), change: 'Cloud Firestore', tone: 'orange' },
      ];
  const activeCorpReports = import.meta.env.DEV ? corporateReports : [];
  const activeCorpChart = import.meta.env.DEV ? corporateWorkforceChart[chartRange] : [];
  const activeCorpNotifications = import.meta.env.DEV ? corporateNotifications : [];

  return (
    <DashboardShell
      roleId="corporate"
      roleLabel="Corporate Client Portal"
      userProfile={{
        name: activeCorpProfile.contactPerson,
        subtitle: activeCorpProfile.companyName,
        email: activeCorpProfile.email,
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={(id) => {
        setActiveTab(id);
        setProjSubmitted(false);
      }}
      notifications={activeCorpNotifications}
    >
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 1. Corporate Welcome Panel */}
          <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div>
                <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                  Enterprise Account: {activeCorpProfile.id} • {activeCorpProfile.industry}
                </span>
                <h1 className="mt-3 font-display text-2xl font-extrabold sm:text-3xl">
                  {activeCorpProfile.companyName}
                </h1>
                <p className="mt-1.5 text-sm text-slate-300">
                  Tracking {projects.length} active enterprise AI data programs under tenant-isolated access controls.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="cta" size="sm" onClick={() => setActiveTab('submit-project')}>
                  <FilePlus2 className="h-4 w-4" /> Submit New Project
                </Button>
                <Button variant="outlineLight" size="sm" onClick={() => setActiveTab('reports')}>
                  View QA Reports
                </Button>
              </div>
            </div>
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {activeCorpKpis.map((kpi) => (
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

          {/* Workforce Allocation Chart & Recent Project Reports */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#16324F]">Workforce Allocation Chart</h2>
                  <p className="text-xs text-[#64748B]">Allocated workers vs. active daily delivery output across projects</p>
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
              {activeCorpChart.length === 0 ? (
                <p className="py-10 text-center text-sm text-[#64748B]">
                  Workforce allocation telemetry appears once active project batches are logged.
                </p>
              ) : (
                <BrandAreaChart
                  data={activeCorpChart}
                  xKey="month"
                  series={[
                    { key: 'allocated', label: 'Workers Allocated', color: '#159BD7' },
                    { key: 'activeOutput', label: 'Active Output Headcount', color: '#FF8A35' },
                  ]}
                />
              )}
            </Card>

            <Card className="lg:col-span-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Project Reports</h2>
                <Button variant="ghost" size="sm" onClick={() => setActiveTab('reports')}>
                  All Reports
                </Button>
              </div>
              <div className="space-y-3">
                {activeCorpReports.length === 0 ? (
                  <p className="text-sm text-[#64748B]">No finalized QA reports published yet.</p>
                ) : (
                  activeCorpReports.map((rep) => (
                    <div key={rep.id} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/70 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-bold text-[#16324F]">{rep.title}</div>
                        <Badge autoStatus>{rep.status}</Badge>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-[#64748B]">
                        <span>{rep.date}</span>
                        <span>• {rep.batchCount}</span>
                        <span className="font-semibold text-[#159BD7]">QA: {rep.qaScore}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>

          {/* Project Status Table */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#16324F]">Project Status Table</h2>
                <p className="text-xs text-[#64748B]">Real-time milestone completion and quality metrics across your active scopes.</p>
              </div>
              <Button variant="cta" size="sm" onClick={() => setActiveTab('submit-project')}>
                Submit Project
              </Button>
            </div>
            <DataTable
              columns={projectColumns}
              data={projects}
              searchableKeys={['title', 'industry', 'location', 'workType']}
              filterKey="status"
            />
          </div>
        </div>
      )}

      {activeTab === 'submit-project' && (
        <Card className="max-w-4xl">
          {projSubmitted ? (
            <div className="py-10 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-7 w-7" />
              </div>
              <h2 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
                Project Brief Submitted
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-[#64748B]">
                <strong>{newProj.title}</strong> has been queued for FutureZar Operations review.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Button variant="primary" onClick={() => setActiveTab('projects')}>
                  View in My Projects
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setProjSubmitted(false);
                    setNewProj({
                      title: '',
                      industry: '',
                      description: '',
                      workType: '',
                      requiredWorkers: '',
                      location: '',
                      workMode: '',
                      startDate: '',
                      endDate: '',
                      specialRequirements: '',
                    });
                  }}
                >
                  Submit Another Project
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="border-b border-[#E5EAF0] pb-4">
                <span className="inline-flex rounded-full bg-[#EAF7FF] px-3 py-1 text-xs font-semibold text-[#159BD7]">
                  Managed Operations Brief
                </span>
                <h2 className="mt-2 font-display text-2xl font-extrabold text-[#16324F]">Submit New AI Training Project</h2>
                <p className="mt-1 text-sm text-[#64748B]">
                  Define your project parameters for FutureZar’s operations and workforce allocation team.
                </p>
              </div>

              <form onSubmit={handleSubmitProject} className="mt-6 space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormInput
                    label="Project Title"
                    required
                    value={newProj.title}
                    onChange={(e) => setNewProj({ ...newProj, title: e.target.value })}
                    error={projErrors.title}
                    placeholder="e.g., Commercial Kitchen Utensil Dexterity v1"
                  />
                  <FormSelect
                    label="Industry"
                    required
                    placeholder="Select industry"
                    options={INDUSTRIES.map((i) => i.name)}
                    value={newProj.industry}
                    onChange={(e) => setNewProj({ ...newProj, industry: e.target.value })}
                    error={projErrors.industry}
                  />
                </div>

                <FormTextarea
                  label="Project Description"
                  required
                  rows={4}
                  value={newProj.description}
                  onChange={(e) => setNewProj({ ...newProj, description: e.target.value })}
                  error={projErrors.description}
                  placeholder="Describe the target human activities, camera angle / wearable setup, and expected output..."
                />

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <FormInput
                    label="Work Type"
                    required
                    value={newProj.workType}
                    onChange={(e) => setNewProj({ ...newProj, workType: e.target.value })}
                    error={projErrors.workType}
                    placeholder="e.g., POV Video Capture"
                  />
                  <FormInput
                    label="Required Workers"
                    type="number"
                    min="1"
                    required
                    value={newProj.requiredWorkers}
                    onChange={(e) => setNewProj({ ...newProj, requiredWorkers: e.target.value })}
                    error={projErrors.requiredWorkers}
                    placeholder="e.g., 40"
                  />
                  <FormSelect
                    label="Work Mode"
                    required
                    placeholder="Select mode"
                    options={['Remote / Home', 'On-Site', 'Field-Based', 'Hybrid']}
                    value={newProj.workMode}
                    onChange={(e) => setNewProj({ ...newProj, workMode: e.target.value })}
                    error={projErrors.workMode}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <FormInput
                    label="Location"
                    required
                    value={newProj.location}
                    onChange={(e) => setNewProj({ ...newProj, location: e.target.value })}
                    error={projErrors.location}
                    placeholder="e.g., Pune & Bengaluru"
                  />
                  <FormInput
                    label="Expected Start Date"
                    type="date"
                    required
                    value={newProj.startDate}
                    onChange={(e) => setNewProj({ ...newProj, startDate: e.target.value })}
                    error={projErrors.startDate}
                  />
                  <FormInput
                    label="Expected End Date"
                    type="date"
                    required
                    value={newProj.endDate}
                    onChange={(e) => setNewProj({ ...newProj, endDate: e.target.value })}
                    error={projErrors.endDate}
                  />
                </div>

                <FormTextarea
                  label="Special Requirements (Optional)"
                  rows={3}
                  value={newProj.specialRequirements}
                  onChange={(e) => setNewProj({ ...newProj, specialRequirements: e.target.value })}
                  placeholder="Language requirements, safety gear, NDAs, lighting constraints, or specific facility equipment..."
                />

                <div className="flex justify-end gap-3 pt-2">
                  <Button variant="outline" onClick={() => setActiveTab('overview')}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="cta" size="lg">
                    <ClipboardCheck className="h-4 w-4" /> Submit Project Brief
                  </Button>
                </div>
              </form>
            </>
          )}
        </Card>
      )}

      {activeTab === 'company' && (
        <Card>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Corporate Organization Profile</h2>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FormInput label="Company Name" value={activeCorpProfile.companyName} readOnly />
            <FormInput label="Primary Contact" value={activeCorpProfile.contactPerson} readOnly />
            <FormInput label="Business Email" value={activeCorpProfile.email} readOnly />
            <FormInput label="Industry" value={activeCorpProfile.industry} readOnly />
            <FormInput label="Company Size" value={activeCorpProfile.companySize || '—'} readOnly />
            <FormInput label="Headquarters Location" value={activeCorpProfile.location || '—'} readOnly />
          </div>
        </Card>
      )}

      {activeTab === 'projects' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold text-[#16324F]">My Projects</h2>
            <Button variant="cta" size="sm" onClick={() => setActiveTab('submit-project')}>
              <FilePlus2 className="h-4 w-4" /> Submit New Project
            </Button>
          </div>
          <DataTable
            columns={projectColumns}
            data={projects}
            searchableKeys={['title', 'industry', 'location', 'workType']}
            filterKey="industry"
            pageSize={6}
          />
        </div>
      )}

      {activeTab === 'workforce' && (
        <Card>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Workforce Deployment Overview</h2>
          <p className="mt-1 text-sm text-[#64748B]">6-month headcount mobilization across direct candidates and regional vendor teams.</p>
          <div className="mt-6">
            {activeCorpChart.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#64748B]">
                Workforce deployment charts populate once project allocations and attendance batches are active.
              </p>
            ) : (
              <BrandAreaChart
                data={activeCorpChart}
                xKey="month"
                height={320}
                series={[
                  { key: 'allocated', label: 'Allocated Workforce', color: '#159BD7' },
                  { key: 'activeOutput', label: 'Active Output', color: '#FF8A35' },
                ]}
              />
            )}
          </div>
        </Card>
      )}

      {(activeTab === 'reports' || activeTab === 'quality') && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">
            {activeTab === 'quality' ? 'Quality Assurance Audit Reports' : 'Project Delivery Reports'}
          </h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Report ID' },
              { key: 'title', label: 'Report Title' },
              { key: 'date', label: 'Published Date' },
              { key: 'batchCount', label: 'Volume Audited' },
              { key: 'qaScore', label: 'QA Pass Rate' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={activeCorpReports}
            searchableKeys={['id', 'title']}
          />
        </div>
      )}

      {activeTab === 'invoices' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Enterprise Invoices</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Invoice #' },
              { key: 'project', label: 'Project Scope' },
              { key: 'issuedOn', label: 'Issued Date' },
              { key: 'amount', label: 'Amount', render: (r) => <span className="font-bold">{formatCurrency(r.amount)}</span> },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={import.meta.env.DEV ? corporateInvoices : []}
            searchableKeys={['id', 'project']}
            filterKey="status"
          />
        </div>
      )}

      {(activeTab === 'support' || activeTab === 'settings') && (
        <Card className="max-w-2xl">
          <h2 className="font-display text-xl font-bold text-[#16324F]">
            {activeTab === 'support' ? 'Enterprise Account Support' : 'Corporate Portal Settings'}
          </h2>
          <p className="mt-2 text-sm text-[#64748B]">
            {activeTab === 'support'
              ? 'Your dedicated FutureZar Enterprise Account team is available via corporate@futurezar.ai for SOP revisions, batch expansions, and custom NDA reviews.'
              : 'Automated weekly QA digest emails and billing contact recipients are managed through your FutureZar Enterprise Operations coordinator.'}
          </p>
        </Card>
      )}
    </DashboardShell>
  );
}
