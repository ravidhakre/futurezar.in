import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormCheckbox, FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  APPLICATION_STATUSES,
  EMPLOYMENT_TYPES,
  JOB_STATUSES,
  WORK_MODES,
  cleanupAdminAbandonedResumes,
  createAdminCareerJob,
  deleteAdminDraftCareerJob,
  duplicateAdminCareerJob,
  exportAdminCareerApplicationsCsv,
  fetchAdminCareerApplications,
  fetchAdminCareerJobs,
  getAdminCareerResumeSignedUrl,
  updateAdminCareerApplication,
  updateAdminCareerJob,
} from '../../services/careersService';

const FIELD_CONFIG_LABELS = [
  { key: 'currentLocation', label: 'Current Location' },
  { key: 'totalExperience', label: 'Total Experience' },
  { key: 'highestQualification', label: 'Highest Qualification' },
  { key: 'employmentStatus', label: 'Employment Status' },
  { key: 'skills', label: 'Relevant Skills' },
  { key: 'linkedinUrl', label: 'LinkedIn URL' },
  { key: 'portfolioUrl', label: 'Portfolio URL' },
  { key: 'coverLetter', label: 'Cover Letter / Intro' },
];

const EMPTY_JOB_FORM = {
  title: '',
  slug: '',
  department: 'Operations',
  employmentType: 'Full-time',
  location: 'Bengaluru / Remote (India)',
  workMode: 'Hybrid',
  vacancies: 1,
  experienceRequirement: '',
  salaryRange: '',
  deadline: '',
  description: '',
  responsibilitiesText: '',
  qualificationsText: '',
  skillsText: '',
  resumeRequired: true,
  status: 'Draft',
  applicantFieldConfig: {
    currentLocation: 'required',
    totalExperience: 'required',
    highestQualification: 'required',
    employmentStatus: 'optional',
    skills: 'optional',
    linkedinUrl: 'optional',
    portfolioUrl: 'optional',
    coverLetter: 'optional',
  },
  customQuestions: [],
};

function statusBadgeVariant(status) {
  switch (status) {
    case 'Published':
    case 'Selected':
    case 'Shortlisted':
      return 'success';
    case 'Draft':
    case 'Under Review':
    case 'Interview Scheduled':
      return 'sky';
    case 'Closed':
    case 'Rejected':
      return 'danger';
    default:
      return 'neutral';
  }
}

export default function CareersManagementPanel({ onNotify, initialSubTab = 'jobs' }) {
  const [subTab, setSubTab] = useState(initialSubTab || 'jobs'); // jobs | applications
  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Jobs state
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState('');
  const [jobs, setJobs] = useState([]);
  const [jobCounts, setJobCounts] = useState({ total: 0, published: 0, draft: 0, closed: 0, archived: 0 });
  const [jobsPagination, setJobsPagination] = useState({ page: 1, pageSize: 15, total: 0, totalPages: 1 });
  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState('All');

  // Job Create/Edit modal state
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJobId, setEditingJobId] = useState(null);
  const [jobForm, setJobForm] = useState(EMPTY_JOB_FORM);
  const [jobSaving, setJobSaving] = useState(false);
  const [jobFormError, setJobFormError] = useState('');

  // Applications state
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState('');
  const [applications, setApplications] = useState([]);
  const [appsPagination, setAppsPagination] = useState({ page: 1, pageSize: 15, total: 0, totalPages: 1 });
  const [appSearch, setAppSearch] = useState('');
  const [appJobFilter, setAppJobFilter] = useState('All');
  const [appStatusFilter, setAppStatusFilter] = useState('All');
  const [appDateFrom, setAppDateFrom] = useState('');
  const [appDateTo, setAppDateTo] = useState('');

  // Application Detail modal state
  const [selectedApp, setSelectedApp] = useState(null);
  const [nextAppStatus, setNextAppStatus] = useState('Submitted');
  const [internalNoteInput, setInternalNoteInput] = useState('');
  const [notifyApplicant, setNotifyApplicant] = useState(false);
  const [applicantMessageInput, setApplicantMessageInput] = useState('');
  const [appUpdating, setAppUpdating] = useState(false);
  const [resumeLoading, setResumeLoading] = useState(false);

  const loadJobs = useCallback(
    async (pageOverride = null) => {
      setJobsLoading(true);
      setJobsError('');
      const res = await fetchAdminCareerJobs({
        status: jobStatusFilter,
        search: jobSearch.trim(),
        page: pageOverride || jobsPagination.page,
        pageSize: 15,
      });
      if (res.ok) {
        setJobs(Array.isArray(res.jobs) ? res.jobs : []);
        if (res.counts) setJobCounts(res.counts);
        if (res.pagination) setJobsPagination(res.pagination);
      } else {
        setJobsError(res.message || 'Unable to load jobs.');
      }
      setJobsLoading(false);
    },
    [jobStatusFilter, jobSearch, jobsPagination.page]
  );

  const loadApplications = useCallback(
    async (pageOverride = null) => {
      setAppsLoading(true);
      setAppsError('');
      const res = await fetchAdminCareerApplications({
        jobId: appJobFilter,
        status: appStatusFilter,
        search: appSearch.trim(),
        dateFrom: appDateFrom,
        dateTo: appDateTo,
        page: pageOverride || appsPagination.page,
        pageSize: 15,
      });
      if (res.ok) {
        setApplications(Array.isArray(res.applications) ? res.applications : []);
        if (res.pagination) setAppsPagination(res.pagination);
      } else {
        setAppsError(res.message || 'Unable to load applications.');
      }
      setAppsLoading(false);
    },
    [appJobFilter, appStatusFilter, appSearch, appDateFrom, appDateTo, appsPagination.page]
  );

  useEffect(() => {
    loadJobs(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobStatusFilter]);

  useEffect(() => {
    if (subTab === 'applications') {
      loadApplications(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, appJobFilter, appStatusFilter, appDateFrom, appDateTo]);

  const openCreateJobModal = () => {
    setEditingJobId(null);
    setJobForm(structuredClone(EMPTY_JOB_FORM));
    setJobFormError('');
    setJobModalOpen(true);
  };

  const openEditJobModal = (job) => {
    setEditingJobId(job.id);
    setJobForm({
      title: job.title || '',
      slug: job.slug || '',
      department: job.department || '',
      employmentType: job.employmentType || 'Full-time',
      location: job.location || '',
      workMode: job.workMode || 'Hybrid',
      vacancies: Number(job.vacancies || 1),
      experienceRequirement: job.experienceRequirement || '',
      salaryRange: job.salaryRange || '',
      deadline: job.deadline || '',
      description: job.description || '',
      responsibilitiesText: Array.isArray(job.responsibilities) ? job.responsibilities.join('\n') : '',
      qualificationsText: Array.isArray(job.qualifications) ? job.qualifications.join('\n') : '',
      skillsText: Array.isArray(job.skills) ? job.skills.join(', ') : '',
      resumeRequired: job.resumeRequired !== false,
      status: job.status || 'Draft',
      applicantFieldConfig: {
        ...EMPTY_JOB_FORM.applicantFieldConfig,
        ...(job.applicantFieldConfig || {}),
      },
      customQuestions: Array.isArray(job.customQuestions) ? job.customQuestions : [],
    });
    setJobFormError('');
    setJobModalOpen(true);
  };

  const handleSaveJob = async (e) => {
    e.preventDefault();
    setJobFormError('');
    setJobSaving(true);

    const payload = {
      title: jobForm.title.trim(),
      slug: jobForm.slug.trim(),
      department: jobForm.department.trim(),
      employmentType: jobForm.employmentType,
      location: jobForm.location.trim(),
      workMode: jobForm.workMode,
      vacancies: Number(jobForm.vacancies || 1),
      experienceRequirement: jobForm.experienceRequirement.trim(),
      salaryRange: jobForm.salaryRange.trim(),
      deadline: jobForm.deadline.trim(),
      description: jobForm.description.trim(),
      responsibilities: jobForm.responsibilitiesText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      qualifications: jobForm.qualificationsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      skills: jobForm.skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      resumeRequired: Boolean(jobForm.resumeRequired),
      status: jobForm.status,
      applicantFieldConfig: jobForm.applicantFieldConfig,
      customQuestions: jobForm.customQuestions,
    };

    const res = editingJobId
      ? await updateAdminCareerJob(editingJobId, payload)
      : await createAdminCareerJob(payload);

    setJobSaving(false);
    if (res.ok) {
      setJobModalOpen(false);
      onNotify?.(editingJobId ? 'Job opening updated.' : 'Job opening created.');
      loadJobs(1);
    } else {
      setJobFormError(res.message || 'Unable to save job opening.');
    }
  };

  const handleQuickJobStatus = async (job, nextStatus) => {
    const res = await updateAdminCareerJob(job.id, { status: nextStatus });
    if (res.ok) {
      onNotify?.(`"${job.title}" marked as ${nextStatus}.`);
      loadJobs();
    } else {
      onNotify?.(res.message || 'Status update failed.');
    }
  };

  const handleDuplicateJob = async (job) => {
    const res = await duplicateAdminCareerJob(job.id);
    if (res.ok) {
      onNotify?.(`Duplicated "${job.title}" as a new Draft.`);
      loadJobs(1);
    } else {
      onNotify?.(res.message || 'Duplicate failed.');
    }
  };

  const handleDeleteDraftJob = async (job) => {
    if (job.status !== 'Draft' || Number(job.applicationCount || 0) > 0) return;
    if (!window.confirm(`Permanently delete empty Draft job "${job.title}"?`)) return;
    const res = await deleteAdminDraftCareerJob(job.id);
    if (res.ok) {
      onNotify?.(`Deleted Draft job "${job.title}".`);
      loadJobs(1);
    } else {
      onNotify?.(res.message || 'Could not delete job.');
    }
  };

  const addCustomQuestion = () => {
    setJobForm((prev) => ({
      ...prev,
      customQuestions: [
        ...prev.customQuestions,
        {
          id: `q_${Date.now().toString(36)}`,
          label: '',
          type: 'text',
          required: false,
          options: [],
        },
      ],
    }));
  };

  const updateCustomQuestion = (idx, patch) => {
    setJobForm((prev) => ({
      ...prev,
      customQuestions: prev.customQuestions.map((q, i) => (i === idx ? { ...q, ...patch } : q)),
    }));
  };

  const removeCustomQuestion = (idx) => {
    setJobForm((prev) => ({
      ...prev,
      customQuestions: prev.customQuestions.filter((_, i) => i !== idx),
    }));
  };

  const openApplicationDetail = (app) => {
    setSelectedApp(app);
    setNextAppStatus(app.status || 'Submitted');
    setInternalNoteInput('');
    setNotifyApplicant(false);
    setApplicantMessageInput('');
  };

  const handleSaveApplicationUpdate = async () => {
    if (!selectedApp) return;
    setAppUpdating(true);
    const res = await updateAdminCareerApplication(selectedApp.id, {
      status: nextAppStatus,
      internalNote: internalNoteInput.trim(),
      notifyApplicant,
      applicantMessage: applicantMessageInput.trim(),
    });
    setAppUpdating(false);
    if (res.ok && res.application) {
      setSelectedApp(res.application);
      setInternalNoteInput('');
      setApplicantMessageInput('');
      setNotifyApplicant(false);
      onNotify?.(
        res.statusEmail?.attempted
          ? res.statusEmail.delivered
            ? 'Application updated and status notification email sent.'
            : `Application updated (email status: ${res.statusEmail.status}).`
          : 'Application updated.'
      );
      loadApplications();
    } else {
      onNotify?.(res.message || 'Could not update application.');
    }
  };

  const handleResumeAccess = async (appId, mode = 'download') => {
    setResumeLoading(true);
    const res = await getAdminCareerResumeSignedUrl(appId, { mode });
    setResumeLoading(false);
    if (res.ok && res.url) {
      window.open(res.url, '_blank', 'noopener,noreferrer');
      onNotify?.(`Audited short-lived resume ${mode} link opened (expires in ${res.expiresInSeconds}s).`);
    } else {
      onNotify?.(res.message || 'Could not generate authorized resume download link.');
    }
  };

  const handleExportCsv = async () => {
    const res = await exportAdminCareerApplicationsCsv({
      jobId: appJobFilter,
      status: appStatusFilter,
      search: appSearch.trim(),
      dateFrom: appDateFrom,
      dateTo: appDateTo,
    });
    if (res.ok && typeof res.csv === 'string') {
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.fileName || 'futurezar-career-applications.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify?.(`Exported ${res.count} application(s) to CSV.`);
    } else {
      onNotify?.(res.message || 'CSV export failed.');
    }
  };

  const handleCleanupAbandoned = async () => {
    const res = await cleanupAdminAbandonedResumes();
    if (res.ok) {
      onNotify?.(`Cleaned ${res.cleanedCount} expired unclaimed resume file(s) from private B2.`);
    } else {
      onNotify?.(res.message || 'Cleanup could not run.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">
            Careers &amp; Recruitment Management
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Publish internal job openings on `/careers`, review OTP-verified applicants, record private internal notes, and access resumes via audited short-lived Backblaze B2 links.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => (subTab === 'jobs' ? loadJobs() : loadApplications())}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          {subTab === 'jobs' ? (
            <Button variant="cta" size="sm" onClick={openCreateJobModal}>
              <Plus className="h-4 w-4" /> Create Job Opening
            </Button>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={handleCleanupAbandoned}>
                Clean Expired Temp Resumes
              </Button>
              <Button variant="primary" size="sm" onClick={handleExportCsv}>
                <Download className="h-3.5 w-3.5" /> Export CSV
              </Button>
            </>
          )}
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiCard label="Total Jobs" value={String(jobCounts.total)} subtitle="All statuses" tone="navy" icon={Briefcase} />
        <KpiCard label="Published Jobs" value={String(jobCounts.published)} subtitle="Live on /careers" tone="sky" icon={Globe} />
        <KpiCard label="Draft Jobs" value={String(jobCounts.draft)} subtitle="Editable drafts" tone="orange" icon={Edit3} />
        <KpiCard
          label="Closed / Archived"
          value={String(jobCounts.closed + jobCounts.archived)}
          subtitle="Historical openings"
          tone="sky"
          icon={Archive}
        />
      </div>

      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF0] pb-3">
        <button
          type="button"
          onClick={() => setSubTab('jobs')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'jobs'
              ? 'bg-[#16324F] text-white'
              : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
          }`}
        >
          <Briefcase className="h-3.5 w-3.5" /> Jobs Management ({jobCounts.total})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('applications')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
            subTab === 'applications'
              ? 'bg-[#16324F] text-white'
              : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
          }`}
        >
          <Users className="h-3.5 w-3.5" /> Applications &amp; Resumes
        </button>
      </div>

      {/* ================================================================= */}
      {/* SUB-TAB 1: JOBS MANAGEMENT                                        */}
      {/* ================================================================= */}
      {subTab === 'jobs' && (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={jobSearch}
                onChange={(e) => setJobSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadJobs(1)}
                placeholder="Search jobs by title, department, or location..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-9 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>
            <select
              value={jobStatusFilter}
              onChange={(e) => setJobStatusFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F]"
            >
              <option value="All">All Statuses</option>
              {JOB_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <Button size="sm" variant="soft" onClick={() => loadJobs(1)}>
              Search
            </Button>
          </div>

          {jobsLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#64748B]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading jobs...
            </div>
          ) : jobsError ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
              {jobsError}
            </div>
          ) : jobs.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              No job openings found. Click <strong>Create Job Opening</strong> to publish your first role.
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAF0] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2.5 pr-3">Job Title &amp; Slug</th>
                    <th className="py-2.5 px-3">Department / Location</th>
                    <th className="py-2.5 px-3">Type / Mode</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Apps</th>
                    <th className="py-2.5 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {jobs.map((job) => {
                    const canDelete = job.status === 'Draft' && Number(job.applicationCount || 0) === 0;
                    return (
                      <tr key={job.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 pr-3">
                          <div className="font-bold text-[#16324F]">{job.title}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">/careers/{job.slug}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-[#16324F]">{job.department}</div>
                          <div className="text-[11px] text-[#64748B]">{job.location}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div>{job.employmentType}</div>
                          <div className="text-[11px] text-[#64748B]">{job.workMode} • {job.vacancies || 1} vac.</div>
                        </td>
                        <td className="py-3 px-3">
                          <Badge variant={statusBadgeVariant(job.status)}>{job.status}</Badge>
                          {job.deadline && (
                            <div className="mt-1 text-[10px] text-[#64748B]">Due: {job.deadline}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 font-bold text-[#16324F]">
                          {Number(job.applicationCount || 0)}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => openEditJobModal(job)}>
                              <Edit3 className="h-3 w-3" /> Edit
                            </Button>
                            {job.status !== 'Published' ? (
                              <Button size="sm" variant="primary" onClick={() => handleQuickJobStatus(job, 'Published')}>
                                Publish
                              </Button>
                            ) : (
                              <Button size="sm" variant="soft" onClick={() => handleQuickJobStatus(job, 'Closed')}>
                                Close
                              </Button>
                            )}
                            {job.status !== 'Archived' && (
                              <Button size="sm" variant="outline" onClick={() => handleQuickJobStatus(job, 'Archived')}>
                                Archive
                              </Button>
                            )}
                            <Button size="sm" variant="outline" title="Duplicate as Draft" onClick={() => handleDuplicateJob(job)}>
                              <Copy className="h-3 w-3" />
                            </Button>
                            {job.status === 'Published' && (
                              <a
                                href={`/careers/${job.slug}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center rounded-lg border border-[#E5EAF0] px-2 py-1.5 text-[#159BD7] hover:bg-[#EAF7FF]"
                                title="Open Public Job Page"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                            {canDelete && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-rose-200 text-rose-600 hover:bg-rose-50"
                                title="Delete Empty Draft"
                                onClick={() => handleDeleteDraftJob(job)}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {jobsPagination.totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-[#E5EAF0] pt-3 text-xs">
              <span className="text-[#64748B]">
                Page {jobsPagination.page} of {jobsPagination.totalPages} ({jobsPagination.total} total)
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={jobsPagination.page <= 1} onClick={() => loadJobs(jobsPagination.page - 1)}>
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={jobsPagination.page >= jobsPagination.totalPages}
                  onClick={() => loadJobs(jobsPagination.page + 1)}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: APPLICATIONS & RESUMES                                 */}
      {/* ================================================================= */}
      {subTab === 'applications' && (
        <Card>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadApplications(1)}
                placeholder="Search name, email, ref, or job..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-9 pr-3 text-xs text-[#16324F]"
              />
            </div>

            <select
              value={appJobFilter}
              onChange={(e) => setAppJobFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
            >
              <option value="All">All Jobs</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </select>

            <select
              value={appStatusFilter}
              onChange={(e) => setAppStatusFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
            >
              <option value="All">All Statuses</option>
              {APPLICATION_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={appDateFrom}
              onChange={(e) => setAppDateFrom(e.target.value)}
              aria-label="Date from"
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
            />

            <div className="flex gap-1.5">
              <input
                type="date"
                value={appDateTo}
                onChange={(e) => setAppDateTo(e.target.value)}
                aria-label="Date to"
                className="min-w-0 flex-1 rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-2 text-xs text-[#16324F]"
              />
              <Button size="sm" variant="soft" onClick={() => loadApplications(1)}>
                Go
              </Button>
            </div>
          </div>

          {appsLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-[#64748B]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading applications...
            </div>
          ) : appsError ? (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800">
              {appsError}
            </div>
          ) : applications.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              No applications match your filters yet.
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAF0] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2.5 pr-3">Applicant</th>
                    <th className="py-2.5 px-3">Role &amp; Ref</th>
                    <th className="py-2.5 px-3">Contact &amp; Experience</th>
                    <th className="py-2.5 px-3">Resume</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 pl-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {applications.map((app) => (
                    <tr key={app.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 pr-3">
                        <div className="font-bold text-[#16324F]">{app.fullName}</div>
                        <div className="text-[11px] text-[#64748B]">{app.email}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#16324F]">{app.jobTitle}</div>
                        <div className="font-mono text-[10px] text-[#64748B]">{app.applicationRef}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div>{app.phoneE164}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {app.totalExperience || '—'} • {app.currentLocation || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {app.resume?.storageObjectKey ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <FileText className="h-3.5 w-3.5" /> {String(app.resume.extension || 'PDF').toUpperCase()}
                          </span>
                        ) : (
                          <span className="text-[#94A3B8]">None</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <Badge variant={statusBadgeVariant(app.status)}>{app.status}</Badge>
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <Button size="sm" variant="outline" onClick={() => openApplicationDetail(app)}>
                          <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Inspect
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {appsPagination.totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-[#E5EAF0] pt-3 text-xs">
              <span className="text-[#64748B]">
                Page {appsPagination.page} of {appsPagination.totalPages} ({appsPagination.total} applications)
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={appsPagination.page <= 1} onClick={() => loadApplications(appsPagination.page - 1)}>
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={appsPagination.page >= appsPagination.totalPages}
                  onClick={() => loadApplications(appsPagination.page + 1)}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* ================================================================= */}
      {/* MODAL 1: CREATE / EDIT JOB                                        */}
      {/* ================================================================= */}
      <Modal
        isOpen={jobModalOpen}
        onClose={() => setJobModalOpen(false)}
        title={editingJobId ? 'Edit Job Opening' : 'Create New Job Opening'}
        subtitle="Configure role details, required fields, custom questions, and publishing status."
        size="lg"
      >
        <form onSubmit={handleSaveJob} className="max-h-[75vh] space-y-4 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormInput
              label="Job Title"
              required
              value={jobForm.title}
              onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })}
              placeholder="e.g., Senior AI Dataset Operations Lead"
            />
            <FormInput
              label="URL Slug (auto-generated if blank)"
              value={jobForm.slug}
              onChange={(e) => setJobForm({ ...jobForm, slug: e.target.value })}
              placeholder="senior-ai-dataset-operations-lead"
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <FormInput
              label="Department"
              required
              value={jobForm.department}
              onChange={(e) => setJobForm({ ...jobForm, department: e.target.value })}
              placeholder="Operations / Engineering / QA"
            />
            <FormSelect
              label="Employment Type"
              required
              value={jobForm.employmentType}
              onChange={(e) => setJobForm({ ...jobForm, employmentType: e.target.value })}
              options={EMPLOYMENT_TYPES}
            />
            <FormSelect
              label="Work Mode"
              required
              value={jobForm.workMode}
              onChange={(e) => setJobForm({ ...jobForm, workMode: e.target.value })}
              options={WORK_MODES}
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <FormInput
              label="Location"
              required
              value={jobForm.location}
              onChange={(e) => setJobForm({ ...jobForm, location: e.target.value })}
              placeholder="Bengaluru / Remote"
            />
            <FormInput
              label="Vacancies"
              type="number"
              min={1}
              max={500}
              value={jobForm.vacancies}
              onChange={(e) => setJobForm({ ...jobForm, vacancies: Number(e.target.value || 1) })}
            />
            <FormInput
              label="Application Deadline"
              type="date"
              value={jobForm.deadline}
              onChange={(e) => setJobForm({ ...jobForm, deadline: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            <FormInput
              label="Experience Requirement"
              value={jobForm.experienceRequirement}
              onChange={(e) => setJobForm({ ...jobForm, experienceRequirement: e.target.value })}
              placeholder="e.g., 2–4 years"
            />
            <FormInput
              label="Salary / Compensation (Optional)"
              value={jobForm.salaryRange}
              onChange={(e) => setJobForm({ ...jobForm, salaryRange: e.target.value })}
              placeholder="e.g., ₹8–12 LPA"
            />
            <FormSelect
              label="Status"
              required
              value={jobForm.status}
              onChange={(e) => setJobForm({ ...jobForm, status: e.target.value })}
              options={JOB_STATUSES}
            />
          </div>

          <FormTextarea
            label="Job Description"
            required
            rows={4}
            value={jobForm.description}
            onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })}
            placeholder="Describe the role mission, team impact, and day-to-day scope..."
          />

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormTextarea
              label="Responsibilities (one per line)"
              rows={3}
              value={jobForm.responsibilitiesText}
              onChange={(e) => setJobForm({ ...jobForm, responsibilitiesText: e.target.value })}
            />
            <FormTextarea
              label="Qualifications (one per line)"
              rows={3}
              value={jobForm.qualificationsText}
              onChange={(e) => setJobForm({ ...jobForm, qualificationsText: e.target.value })}
            />
          </div>

          <FormInput
            label="Required Skills (comma-separated)"
            value={jobForm.skillsText}
            onChange={(e) => setJobForm({ ...jobForm, skillsText: e.target.value })}
            placeholder="Data Quality, Team Leadership, Excel, SQL"
          />

          <FormCheckbox
            id="job-resume-required"
            label="Require applicants to upload a resume (PDF, DOC, or DOCX stored privately in Backblaze B2)"
            checked={jobForm.resumeRequired}
            onChange={(e) => setJobForm({ ...jobForm, resumeRequired: e.target.checked })}
          />

          {/* Configurable Applicant Field Modes */}
          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-xs font-bold text-[#16324F]">Applicant Form Field Rules</div>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {FIELD_CONFIG_LABELS.map((f) => (
                <div key={f.key} className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs border border-[#E5EAF0]">
                  <span className="font-medium text-[#16324F]">{f.label}</span>
                  <select
                    value={jobForm.applicantFieldConfig[f.key] || 'optional'}
                    onChange={(e) =>
                      setJobForm((prev) => ({
                        ...prev,
                        applicantFieldConfig: {
                          ...prev.applicantFieldConfig,
                          [f.key]: e.target.value,
                        },
                      }))
                    }
                    className="rounded-md border border-[#CBD5E1] px-2 py-0.5 text-[11px] font-semibold text-[#16324F]"
                  >
                    <option value="required">Required</option>
                    <option value="optional">Optional</option>
                    <option value="hidden">Hidden</option>
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Custom Job Questions Builder */}
          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#16324F]">
                Custom Job-Specific Questions ({jobForm.customQuestions.length})
              </span>
              <Button type="button" size="sm" variant="soft" onClick={addCustomQuestion}>
                <Plus className="h-3.5 w-3.5" /> Add Question
              </Button>
            </div>
            <div className="mt-3 space-y-2.5">
              {jobForm.customQuestions.map((q, idx) => (
                <div key={q.id} className="rounded-xl border border-[#E5EAF0] bg-white p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={q.label}
                      onChange={(e) => updateCustomQuestion(idx, { label: e.target.value })}
                      placeholder="Question prompt (e.g., Notice period in days?)"
                      className="flex-1 rounded-lg border border-[#E5EAF0] px-2.5 py-1.5 text-xs text-[#16324F]"
                    />
                    <select
                      value={q.type}
                      onChange={(e) => updateCustomQuestion(idx, { type: e.target.value })}
                      className="rounded-lg border border-[#E5EAF0] px-2 py-1.5 text-xs text-[#16324F]"
                    >
                      <option value="text">Short Text</option>
                      <option value="textarea">Long Text</option>
                      <option value="yes_no">Yes / No</option>
                      <option value="select">Dropdown</option>
                      <option value="url">HTTPS URL</option>
                    </select>
                    <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16324F]">
                      <input
                        type="checkbox"
                        checked={Boolean(q.required)}
                        onChange={(e) => updateCustomQuestion(idx, { required: e.target.checked })}
                      />
                      Req.
                    </label>
                    <button
                      type="button"
                      onClick={() => removeCustomQuestion(idx)}
                      className="text-rose-500 hover:text-rose-700"
                      aria-label="Remove question"
                    >
                      <XCircle className="h-4 w-4" />
                    </button>
                  </div>
                  {q.type === 'select' && (
                    <input
                      type="text"
                      value={Array.isArray(q.options) ? q.options.join(', ') : ''}
                      onChange={(e) =>
                        updateCustomQuestion(idx, {
                          options: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="Comma-separated dropdown options..."
                      className="w-full rounded-lg border border-[#E5EAF0] px-2.5 py-1.5 text-xs text-[#16324F]"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          {jobFormError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
              {jobFormError}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#E5EAF0] pt-3">
            <Button type="button" variant="outline" onClick={() => setJobModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" disabled={jobSaving}>
              {jobSaving ? 'Saving...' : editingJobId ? 'Save Changes' : 'Create Job'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ================================================================= */}
      {/* MODAL 2: APPLICATION REVIEW, RESUME ACCESS & PRIVATE NOTES        */}
      {/* ================================================================= */}
      <Modal
        isOpen={Boolean(selectedApp)}
        onClose={() => setSelectedApp(null)}
        title={selectedApp ? `${selectedApp.fullName} — ${selectedApp.jobTitle}` : ''}
        subtitle={selectedApp ? `Ref: ${selectedApp.applicationRef} • Submitted ${new Date(selectedApp.submittedAt || selectedApp.createdAt).toLocaleString()}` : ''}
        size="lg"
      >
        {selectedApp && (
          <div className="max-h-[76vh] space-y-4 overflow-y-auto pr-1 text-xs">
            {/* Applicant Summary */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:grid-cols-2">
              <div>
                <span className="text-[#64748B]">Verified Email</span>
                <strong className="mt-0.5 flex items-center gap-1 text-[#16324F] break-all">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" /> {selectedApp.email}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">International Mobile</span>
                <strong className="mt-0.5 block text-[#16324F]">{selectedApp.phoneE164}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Current Location</span>
                <strong className="mt-0.5 block text-[#16324F]">{selectedApp.currentLocation || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Experience / Qualification</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {selectedApp.totalExperience || '—'} • {selectedApp.highestQualification || '—'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Employment Status</span>
                <strong className="mt-0.5 block text-[#16324F]">{selectedApp.employmentStatus || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Links</span>
                <div className="mt-0.5 flex flex-wrap gap-2">
                  {selectedApp.linkedinUrl ? (
                    <a href={selectedApp.linkedinUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#159BD7] underline">
                      LinkedIn
                    </a>
                  ) : null}
                  {selectedApp.portfolioUrl ? (
                    <a href={selectedApp.portfolioUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#159BD7] underline">
                      Portfolio
                    </a>
                  ) : null}
                  {!selectedApp.linkedinUrl && !selectedApp.portfolioUrl && <span className="text-[#94A3B8]">None</span>}
                </div>
              </div>
            </div>

            {selectedApp.coverLetter && (
              <div className="rounded-xl border border-[#E5EAF0] bg-white p-3.5">
                <div className="font-bold text-[#16324F]">Cover Letter / Introduction</div>
                <p className="mt-1.5 whitespace-pre-line text-[#475569]">{selectedApp.coverLetter}</p>
              </div>
            )}

            {selectedApp.customAnswers && Object.keys(selectedApp.customAnswers).length > 0 && (
              <div className="rounded-xl border border-[#E5EAF0] bg-white p-3.5">
                <div className="font-bold text-[#16324F]">Role-Specific Answers</div>
                <div className="mt-2 space-y-1.5">
                  {Object.entries(selectedApp.customAnswers).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4 border-b border-[#F1F5F9] pb-1">
                      <span className="font-mono text-[#64748B]">{k}</span>
                      <span className="font-semibold text-[#16324F] text-right">{String(v)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Audited Private Backblaze B2 Resume Access */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/50 p-3.5">
              <div>
                <div className="flex items-center gap-1.5 font-bold text-[#16324F]">
                  <Lock className="h-3.5 w-3.5 text-[#159BD7]" /> Private Resume (Backblaze B2)
                </div>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  {selectedApp.resume?.storageObjectKey
                    ? `${selectedApp.resume.originalFileName || 'resume'} (${Math.round((selectedApp.resume.fileSizeBytes || 0) / 1024)} KB) • Access generates an audited ≤180s signed URL.`
                    : 'No resume attached.'}
                </p>
              </div>
              {selectedApp.resume?.storageObjectKey && (
                <div className="flex gap-2">
                  {selectedApp.resume.extension === 'pdf' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={resumeLoading}
                      onClick={() => handleResumeAccess(selectedApp.id, 'preview')}
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview PDF
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={resumeLoading}
                    onClick={() => handleResumeAccess(selectedApp.id, 'download')}
                  >
                    <Download className="h-3.5 w-3.5" /> Download Resume
                  </Button>
                </div>
              )}
            </div>

            {/* Status Transition & Private Internal Notes */}
            <div className="rounded-xl border border-[#E5EAF0] bg-white p-4 space-y-3">
              <div className="font-bold text-[#16324F]">Update Recruitment Status &amp; Private Notes</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormSelect
                  label="Application Status"
                  value={nextAppStatus}
                  onChange={(e) => setNextAppStatus(e.target.value)}
                  options={APPLICATION_STATUSES}
                />
                <div className="flex items-end pb-1">
                  <FormCheckbox
                    id="notify-applicant-status"
                    label="Send status update email to applicant (never includes internal notes)"
                    checked={notifyApplicant}
                    onChange={(e) => setNotifyApplicant(e.target.checked)}
                  />
                </div>
              </div>

              {notifyApplicant && (
                <FormTextarea
                  label="Optional Applicant-Facing Message (included in status email)"
                  rows={2}
                  value={applicantMessageInput}
                  onChange={(e) => setApplicantMessageInput(e.target.value)}
                  placeholder="Optional polite update for the applicant..."
                />
              )}

              <FormTextarea
                label="Add Private Internal Note (Admin-Only — NEVER visible to applicant)"
                rows={2}
                value={internalNoteInput}
                onChange={(e) => setInternalNoteInput(e.target.value)}
                placeholder="Interview feedback, salary expectations, screening notes..."
              />

              <div className="flex justify-end">
                <Button size="sm" variant="cta" disabled={appUpdating} onClick={handleSaveApplicationUpdate}>
                  {appUpdating ? 'Saving Update...' : 'Save Status & Note'}
                </Button>
              </div>
            </div>

            {/* Private Internal Notes History */}
            {Array.isArray(selectedApp.internalNotes) && selectedApp.internalNotes.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
                <div className="font-bold text-[#16324F]">Private Internal Notes ({selectedApp.internalNotes.length})</div>
                <div className="mt-2 space-y-2">
                  {selectedApp.internalNotes.map((n) => (
                    <div key={n.id} className="rounded-lg border border-amber-200/70 bg-white p-2.5">
                      <p className="text-[#16324F]">{n.text}</p>
                      <div className="mt-1 text-[10px] text-[#64748B]">
                        {n.authorEmail} • {new Date(n.createdAtIso).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Status Timeline */}
            {Array.isArray(selectedApp.statusHistory) && selectedApp.statusHistory.length > 0 && (
              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                <div className="font-bold text-[#16324F]">Status Timeline</div>
                <div className="mt-2 space-y-1.5">
                  {selectedApp.statusHistory.map((h, idx) => (
                    <div key={idx} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-1.5 last:border-0">
                      <div>
                        <strong className="text-[#16324F]">
                          {h.fromStatus ? `${h.fromStatus} → ${h.toStatus}` : h.toStatus}
                        </strong>
                        <span className="ml-2 text-[#64748B]">{h.note}</span>
                      </div>
                      <span className="text-[10px] text-[#64748B]">
                        {h.changedByEmail} • {new Date(h.changedAtIso).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
