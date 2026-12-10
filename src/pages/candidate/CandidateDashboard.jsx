import React, { useState } from 'react';
import {
  Bell,
  BookOpen,
  Briefcase,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  FileCheck2,
  FolderKanban,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  MapPin,
  Settings,
  UploadCloud,
  User,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { BrandAreaChart } from '../../components/charts/DashboardCharts';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  candidateApplications,
  candidateAttendance,
  candidateAvailableProjects,
  candidateEarningsChart,
  candidateKpis,
  candidateNotifications,
  candidatePayments,
  candidateProfile,
  candidateSubmissions,
  candidateTasks,
  candidateTrainingModules,
} from '../../data/mock/candidateMock';
import { formatCurrency } from '../../utils/formatters';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const NAV_GROUPS = [
  {
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'profile', label: 'My Profile', icon: User },
      { id: 'projects', label: 'Available Projects', icon: Briefcase, badge: '6' },
      { id: 'applications', label: 'My Applications', icon: ClipboardList },
      { id: 'tasks', label: 'My Tasks', icon: FolderKanban },
      { id: 'training', label: 'Training Center', icon: BookOpen },
      { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
      { id: 'submissions', label: 'Work Submissions', icon: UploadCloud },
      { id: 'earnings', label: 'Earnings', icon: IndianRupee },
      { id: 'payments', label: 'Payment History', icon: CreditCard },
      { id: 'support', label: 'Support', icon: HelpCircle },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const KPI_ICONS = {
  apps: ClipboardList,
  active: Briefcase,
  completed: CheckCircle2,
  pending: Clock,
  earnings: IndianRupee,
};

export default function CandidateDashboard() {
  useDocumentTitle('Candidate Dashboard (Demo)');
  const [activeTab, setActiveTab] = useState('overview');
  const [chartRange, setChartRange] = useState('6M');
  const [selectedProject, setSelectedProject] = useState(null);
  const [appliedIds, setAppliedIds] = useState(['PRJ-FZ-401', 'PRJ-FZ-402']);
  const [supportSent, setSupportSent] = useState(false);
  const [supportMsg, setSupportMsg] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  const handleApplyProject = (projectId) => {
    if (!appliedIds.includes(projectId)) {
      setAppliedIds((prev) => [...prev, projectId]);
    }
  };

  const projectColumns = [
    {
      key: 'name',
      label: 'Project Name',
      render: (row) => (
        <div>
          <div className="font-semibold text-[#16324F]">{row.name}</div>
          <div className="text-xs text-[#64748B]">{row.id} • {row.payoutRange}</div>
        </div>
      ),
    },
    { key: 'industry', label: 'Industry', render: (row) => <Badge variant="sky">{row.industry}</Badge> },
    { key: 'workType', label: 'Work Type' },
    { key: 'location', label: 'Location' },
    { key: 'workMode', label: 'Work Mode', render: (row) => <Badge variant="neutral">{row.workMode}</Badge> },
    { key: 'duration', label: 'Est. Duration' },
    { key: 'status', label: 'Status', render: (row) => <Badge autoStatus>{row.status}</Badge> },
    {
      key: 'action',
      label: 'Action',
      align: 'right',
      render: (row) => (
        <Button size="sm" variant="outline" onClick={() => setSelectedProject(row)}>
          View Details
        </Button>
      ),
    },
  ];

  return (
    <DashboardShell
      roleId="candidate"
      roleLabel="Candidate Portal"
      userProfile={{
        name: candidateProfile.name,
        subtitle: candidateProfile.id,
        email: candidateProfile.email,
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      notifications={candidateNotifications}
    >
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 1. Welcome Message & Profile Completion */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                    Candidate ID: {candidateProfile.id}
                  </span>
                  <h1 className="mt-3 font-display text-2xl font-extrabold sm:text-3xl">
                    Welcome back, {candidateProfile.name}
                  </h1>
                  <p className="mt-1.5 max-w-xl text-sm text-slate-300">
                    You have 3 active AI training projects and 6 submitted task batches currently in quality review. Keep your SOP modules updated for faster matching.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <Button variant="cta" size="sm" onClick={() => setActiveTab('projects')}>
                    Browse Projects
                  </Button>
                  <Button variant="outlineLight" size="sm" onClick={() => setActiveTab('submissions')}>
                    View Submissions
                  </Button>
                </div>
              </div>
            </div>

            {/* 2. Profile Completion Card */}
            <Card className="lg:col-span-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-[#16324F]">Profile Completion</h2>
                  <span className="font-display text-lg font-extrabold text-[#159BD7]">
                    {candidateProfile.profileCompletion}%
                  </span>
                </div>
                <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#EAF7FF]">
                  <div
                    className="h-full rounded-full bg-[#159BD7]"
                    style={{ width: `${candidateProfile.profileCompletion}%` }}
                  />
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#64748B]">
                  Complete your Retail SOP orientation module to unlock field-based merchandising tasks in Pune & Mumbai.
                </p>
              </div>
              <Button variant="soft" size="sm" className="mt-4 w-full" onClick={() => setActiveTab('profile')}>
                Update Candidate Profile
              </Button>
            </Card>
          </div>

          {/* 5 Overview KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {candidateKpis.map((kpi) => (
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

          {/* 3. Available Projects Table */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#16324F]">Available Projects</h2>
                <p className="text-xs text-[#64748B]">Filter by industry or search open remote and field-based AI training projects.</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setActiveTab('projects')}>
                View All
              </Button>
            </div>
            <DataTable
              columns={projectColumns}
              data={candidateAvailableProjects}
              searchableKeys={['name', 'industry', 'location', 'workType']}
              filterKey="industry"
              filterLabel="All Industries"
              pageSize={4}
            />
          </div>

          {/* 4. Earnings Chart & 5. Attendance Summary */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#16324F]">Earnings Overview (Demo Data)</h2>
                  <p className="text-xs text-[#64748B]">Monthly project-based payouts across approved submissions (₹)</p>
                </div>
                <div className="flex rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-1">
                  {['3M', '6M'].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setChartRange(r)}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                        chartRange === r ? 'bg-[#159BD7] text-white' : 'text-[#64748B] hover:text-[#16324F]'
                      }`}
                    >
                      Last {r}
                    </button>
                  ))}
                </div>
              </div>
              <BrandAreaChart
                data={candidateEarningsChart[chartRange]}
                xKey="month"
                series={[{ key: 'amount', label: 'Earnings (₹)', color: '#159BD7' }]}
              />
            </Card>

            <Card className="lg:col-span-4 flex flex-col justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-[#16324F]">Attendance Summary</h2>
                <p className="text-xs text-[#64748B]">Current 30-day cycle across remote & on-site shifts</p>
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-[#EAF7FF] p-3.5">
                    <div className="text-xs font-semibold text-[#159BD7]">Present Days</div>
                    <div className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
                      {candidateAttendance.summary.presentDays}/{candidateAttendance.summary.totalScheduled}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#F5F8FA] p-3.5">
                    <div className="text-xs font-semibold text-[#64748B]">On-Time Rate</div>
                    <div className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
                      {candidateAttendance.summary.onTimeRate}
                    </div>
                  </div>
                  <div className="col-span-2 rounded-xl border border-[#E5EAF0] p-3.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#64748B]">Total Logged Hours</span>
                    <span className="font-display text-lg font-extrabold text-[#FF8A35]">
                      {candidateAttendance.summary.totalHours} hrs
                    </span>
                  </div>
                </div>
              </div>
              <Button variant="outline" size="sm" className="mt-5 w-full" onClick={() => setActiveTab('attendance')}>
                View Attendance Log
              </Button>
            </Card>
          </div>

          {/* 6. Recent Task Activity & 7. Notifications */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Task Activity</h2>
                <Button variant="ghost" size="sm" onClick={() => setActiveTab('tasks')}>
                  All Tasks
                </Button>
              </div>
              <div className="space-y-3">
                {candidateTasks.slice(0, 4).map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-col gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/60 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <div className="text-sm font-bold text-[#16324F]">{t.title}</div>
                      <div className="text-xs text-[#64748B]">{t.project} • Due {t.due}</div>
                    </div>
                    <Badge autoStatus>{t.status}</Badge>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="lg:col-span-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="font-display text-lg font-bold text-[#16324F]">Notifications</h2>
                <Bell className="h-4 w-4 text-[#159BD7]" />
              </div>
              <div className="space-y-3">
                {candidateNotifications.map((n) => (
                  <div key={n.id} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/70 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#16324F]">{n.title}</span>
                      <span className="text-[11px] text-[#64748B]">{n.time}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#64748B]">{n.detail}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'profile' && (
        <Card>
          <h2 className="font-display text-xl font-bold text-[#16324F]">My Candidate Profile</h2>
          <p className="mt-1 text-sm text-[#64748B]">Manage personal details, work preferences, and industry interests (Demo UI).</p>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <FormInput label="Full Name" defaultValue={candidateProfile.name} />
            <FormInput label="Email" defaultValue={candidateProfile.email} />
            <FormInput label="Mobile Number" defaultValue={candidateProfile.mobile} />
            <FormInput label="City" defaultValue={candidateProfile.city} />
            <FormInput label="State" defaultValue={candidateProfile.state} />
            <FormInput label="PIN Code" defaultValue={candidateProfile.pinCode} />
            <FormInput label="Education" defaultValue={candidateProfile.education} />
            <FormInput label="Work Preference" defaultValue={candidateProfile.workPreference} />
            <FormInput label="Preferred Industry" defaultValue={candidateProfile.preferredIndustry} />
          </div>
          <div className="mt-6 flex items-center gap-3">
            <Button variant="cta" onClick={() => setSavedNotice(true)}>Save Demo Profile</Button>
            {savedNotice && <span className="text-xs font-semibold text-emerald-600">Changes saved in local demo state.</span>}
          </div>
        </Card>
      )}

      {activeTab === 'projects' && (
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#16324F]">Available AI Training Projects</h2>
            <p className="text-sm text-[#64748B]">Explore remote household and on-site field opportunities across India.</p>
          </div>
          <DataTable
            columns={projectColumns}
            data={candidateAvailableProjects}
            searchableKeys={['name', 'industry', 'location', 'workType', 'workMode']}
            filterKey="workMode"
            filterLabel="All Work Modes"
            pageSize={6}
          />
        </div>
      )}

      {activeTab === 'applications' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">My Project Applications</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Application ID' },
              { key: 'project', label: 'Project Name' },
              { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
              { key: 'appliedOn', label: 'Applied On' },
              { key: 'stage', label: 'Current Stage' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={candidateApplications}
            searchableKeys={['project', 'industry', 'stage']}
            filterKey="status"
          />
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">My Assigned Tasks</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Task ID' },
              { key: 'title', label: 'Task Description' },
              { key: 'project', label: 'Project' },
              { key: 'mode', label: 'Mode', render: (r) => <Badge variant="neutral">{r.mode}</Badge> },
              { key: 'due', label: 'Due Date' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={candidateTasks}
            searchableKeys={['title', 'project']}
            filterKey="status"
          />
        </div>
      )}

      {activeTab === 'training' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">SOP Training Center</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {candidateTrainingModules.map((mod) => (
              <Card key={mod.id}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-semibold text-[#159BD7]">{mod.id} • {mod.duration}</span>
                    <h3 className="mt-1 font-display text-base font-bold text-[#16324F]">{mod.title}</h3>
                  </div>
                  <Badge autoStatus>{mod.status}</Badge>
                </div>
                <div className="mt-4 h-2 w-full rounded-full bg-[#EAF7FF]">
                  <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${mod.progress}%` }} />
                </div>
                <div className="mt-2 text-right text-xs font-semibold text-[#64748B]">{mod.progress}% complete</div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'attendance' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Attendance & Shift Logs</h2>
          <DataTable
            columns={[
              { key: 'date', label: 'Date' },
              { key: 'project', label: 'Project' },
              { key: 'mode', label: 'Work Mode' },
              { key: 'hours', label: 'Logged Hours' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={candidateAttendance.records}
            searchableKeys={['project', 'mode']}
          />
        </div>
      )}

      {activeTab === 'submissions' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Work Submissions & QA Scores</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Submission ID' },
              { key: 'task', label: 'Task Batch' },
              { key: 'submittedAt', label: 'Submitted At' },
              { key: 'qaScore', label: 'QA Score' },
              { key: 'status', label: 'Review Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={candidateSubmissions}
            searchableKeys={['id', 'task']}
            filterKey="status"
          />
        </div>
      )}

      {activeTab === 'earnings' && (
        <Card>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Earnings Analytics (Demo)</h2>
          <p className="mt-1 text-sm text-[#64748B]">Monthly project-based payouts for QA-approved deliverables.</p>
          <div className="mt-6">
            <BrandAreaChart
              data={candidateEarningsChart['6M']}
              xKey="month"
              height={320}
              series={[{ key: 'amount', label: 'Monthly Earnings (₹)', color: '#159BD7' }]}
            />
          </div>
        </Card>
      )}

      {activeTab === 'payments' && (
        <div className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Payment History (Sample Statements)</h2>
          <DataTable
            columns={[
              { key: 'id', label: 'Statement ID' },
              { key: 'period', label: 'Billing Period' },
              { key: 'project', label: 'Project' },
              { key: 'tasks', label: 'Approved Tasks' },
              { key: 'amount', label: 'Amount', render: (r) => <span className="font-bold">{formatCurrency(r.amount)}</span> },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={candidatePayments}
            searchableKeys={['id', 'project']}
            filterKey="status"
          />
        </div>
      )}

      {activeTab === 'support' && (
        <Card className="max-w-2xl">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Candidate Support Desk</h2>
          <p className="mt-1 text-sm text-[#64748B]">Raise a question regarding project instructions, attendance, or QA review.</p>
          {supportSent ? (
            <div className="mt-5 rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-sm text-emerald-800">
              Demo support ticket created! Our operations coordinators review tickets within 1 business day in production.
            </div>
          ) : (
            <form
              className="mt-5 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (supportMsg.trim()) setSupportSent(true);
              }}
            >
              <FormSelect
                label="Topic"
                options={['Task Instructions / SOP', 'Attendance Correction', 'QA Feedback Query', 'Payment Statement']}
              />
              <FormTextarea
                label="Describe your issue"
                required
                value={supportMsg}
                onChange={(e) => setSupportMsg(e.target.value)}
                placeholder="Include project ID or task batch number..."
              />
              <Button type="submit" variant="cta">Submit Demo Ticket</Button>
            </form>
          )}
        </Card>
      )}

      {activeTab === 'settings' && (
        <Card className="max-w-2xl">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Portal Settings</h2>
          <p className="mt-1 text-sm text-[#64748B]">Configure notification preferences for this Phase 1 frontend preview.</p>
          <div className="mt-5 space-y-3 text-sm">
            {['Email alerts for newly matched projects', 'SMS reminders for scheduled on-site shifts', 'Instant alerts when QA reviews complete'].map(
              (pref) => (
                <label key={pref} className="flex items-center justify-between rounded-xl border border-[#E5EAF0] p-4">
                  <span className="font-medium text-[#16324F]">{pref}</span>
                  <input type="checkbox" defaultChecked className="h-4 w-4 accent-[#159BD7]" />
                </label>
              )
            )}
          </div>
        </Card>
      )}

      {/* Project Details Modal */}
      <Modal
        isOpen={Boolean(selectedProject)}
        onClose={() => setSelectedProject(null)}
        title={selectedProject?.name}
        subtitle={selectedProject ? `${selectedProject.id} • ${selectedProject.industry} • ${selectedProject.workMode}` : ''}
      >
        {selectedProject && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#F5F8FA] p-4">
              <div>
                <div className="text-xs text-[#64748B]">Location</div>
                <div className="mt-0.5 flex items-center gap-1 font-semibold text-[#16324F]">
                  <MapPin className="h-3.5 w-3.5 text-[#159BD7]" /> {selectedProject.location}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#64748B]">Estimated Duration</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selectedProject.duration}</div>
              </div>
              <div className="col-span-2">
                <div className="text-xs text-[#64748B]">Sample Project Payout Rate</div>
                <div className="mt-0.5 font-bold text-[#159BD7]">{selectedProject.payoutRange}</div>
              </div>
            </div>

            <div>
              <h4 className="font-display font-bold text-[#16324F]">Scope Overview</h4>
              <p className="mt-1 text-[#64748B] leading-relaxed">{selectedProject.description}</p>
            </div>

            <div>
              <h4 className="font-display font-bold text-[#16324F]">Eligibility & Requirements</h4>
              <ul className="mt-2 space-y-1.5">
                {selectedProject.requirements.map((req) => (
                  <li key={req} className="flex items-center gap-2 text-xs text-[#16324F]">
                    <FileCheck2 className="h-4 w-4 text-[#159BD7]" /> {req}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex justify-end gap-2.5 border-t border-[#E5EAF0] pt-4">
              <Button variant="outline" onClick={() => setSelectedProject(null)}>
                Close
              </Button>
              {appliedIds.includes(selectedProject.id) ? (
                <Button variant="soft" disabled>
                  <CheckCircle2 className="h-4 w-4" /> Applied (Demo)
                </Button>
              ) : (
                <Button variant="cta" onClick={() => handleApplyProject(selectedProject.id)}>
                  Apply to Project (Demo)
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </DashboardShell>
  );
}
