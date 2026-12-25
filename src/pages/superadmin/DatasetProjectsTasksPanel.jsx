import React, { useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  CheckCircle2,
  ClipboardList,
  Database,
  Edit3,
  Eye,
  FolderKanban,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import {
  FormCheckbox,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import { SUPPORTED_LANGUAGES } from '../../data/indianLanguages';
import {
  DATASET_ASSIGNMENT_STATUSES,
  DATASET_CATEGORIES,
  DATASET_PROJECT_STATUSES,
  DATASET_TASK_STATUSES,
  DEFAULT_RECORDING_REQUIREMENTS,
  OWNERSHIP_TYPE_META,
  PROJECT_OWNERSHIP_TYPES,
  VIDEO_ORIENTATIONS,
  VIDEO_RESOLUTIONS,
  assignCandidateToDatasetTask,
  computeDatasetSummaryMetrics,
  createDatasetProject,
  createDatasetTask,
  formatConfiguredDurationLabel,
  removeDatasetAssignment,
  resolveProjectOwnershipType,
  resolveTaskRequiredDuration,
  setDatasetProjectStatus,
  setDatasetTaskStatus,
  updateDatasetAssignmentStatusByAdmin,
  updateDatasetProject,
  updateDatasetTask,
} from '../../services/datasetProjectsService';

const LANGUAGE_OPTIONS = SUPPORTED_LANGUAGES.map((l) => l.name);

const INITIAL_DATASET_DATA = {
  projects: [],
  tasks: [],
  assignments: [],
};

function createEmptyProjectForm() {
  return {
    id: null,
    name: '',
    description: '',
    category: DATASET_CATEGORIES[0],
    language: 'English',
    instructions: '',
    generalGuidelines: '',
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    ownerName: 'FutureZar Dataset Operations',
    ownerOrganization: 'FutureZar Technologies',
    ownerEmail: '',
    deadline: '',
    status: 'ACTIVE',
    recordingRequirements: { ...DEFAULT_RECORDING_REQUIREMENTS },
  };
}

function createEmptyTaskForm(project = null) {
  return {
    id: null,
    projectId: project?.id || '',
    title: '',
    description: '',
    instructions: '',
    stepByStepInstructions: '',
    language: project?.language || 'English',
    requiredDurationMinutes: '',
    deadline: project?.deadline || '',
    status: 'ACTIVE',
    recordingRequirements: {
      ...DEFAULT_RECORDING_REQUIREMENTS,
      ...(project?.recordingRequirements || {}),
    },
  };
}

export default function DatasetProjectsTasksPanel({ candidates = [], onNotify }) {
  const [subTab, setSubTab] = useState('projects'); // 'projects' | 'tasks' | 'assignments'
  const [ownershipFilter, setOwnershipFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  // Project modal
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectForm, setProjectForm] = useState(createEmptyProjectForm);
  const [detailProject, setDetailProject] = useState(null);

  // Task modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [taskForm, setTaskForm] = useState(() => createEmptyTaskForm(null));

  // Assign candidate modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    projectId: '',
    taskId: '',
    candidateUid: '',
    status: 'Assigned',
    deadline: '',
    adminNotes: '',
  });

  // Update assignment status modal
  const [editAssignment, setEditAssignment] = useState(null);
  const [editAssignStatus, setEditAssignStatus] = useState('Assigned');
  const [editAssignNotes, setEditAssignNotes] = useState('');

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  // Lazy Firestore subscriptions — ONLY active while this tab is mounted!
  const { data, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db) return null;
      return {
        projects: {
          type: 'collection',
          query: query(collection(db, 'dataset_projects'), limit(200)),
          sort: sortByIsoDesc,
        },
        tasks: {
          type: 'collection',
          query: query(collection(db, 'dataset_tasks'), limit(400)),
          sort: sortByIsoDesc,
        },
        assignments: {
          type: 'collection',
          query: query(collection(db, 'dataset_task_assignments'), limit(500)),
          sort: (items) => sortByIsoDesc(items, 'assignedAtIso'),
        },
      };
    },
    INITIAL_DATASET_DATA,
    []
  );

  const projects = data.projects || [];
  const tasks = data.tasks || [];
  const assignments = data.assignments || [];

  const metrics = useMemo(
    () => computeDatasetSummaryMetrics({ projects, tasks, assignments }),
    [projects, tasks, assignments]
  );

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      const ow = resolveProjectOwnershipType(p);
      if (ownershipFilter !== 'ALL' && ow !== ownershipFilter) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (q) {
        const hay = `${p.name || ''} ${p.category || ''} ${p.language || ''} ${p.ownerName || ''} ${p.ownerOrganization || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projects, ownershipFilter, statusFilter, search]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const ow = resolveProjectOwnershipType(t);
      if (ownershipFilter !== 'ALL' && ow !== ownershipFilter) return false;
      if (projectFilter !== 'ALL' && t.projectId !== projectFilter) return false;
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (q) {
        const hay = `${t.title || ''} ${t.projectName || ''} ${t.language || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, ownershipFilter, projectFilter, statusFilter, search]);

  const filteredAssignments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assignments.filter((a) => {
      const ow = resolveProjectOwnershipType(a);
      if (ownershipFilter !== 'ALL' && ow !== ownershipFilter) return false;
      if (projectFilter !== 'ALL' && a.projectId !== projectFilter) return false;
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (q) {
        const hay = `${a.candidateName || ''} ${a.candidateEmail || ''} ${a.taskTitle || ''} ${a.projectName || ''} ${a.status || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assignments, ownershipFilter, projectFilter, statusFilter, search]);

  const tasksForAssignProject = useMemo(
    () => tasks.filter((t) => !assignForm.projectId || t.projectId === assignForm.projectId),
    [tasks, assignForm.projectId]
  );

  // Handlers — Projects
  const openCreateProject = () => {
    setProjectForm(createEmptyProjectForm());
    setModalError('');
    setProjectModalOpen(true);
  };

  const openEditProject = (proj) => {
    setProjectForm({
      id: proj.id,
      name: proj.name || '',
      description: proj.description || '',
      category: proj.category || DATASET_CATEGORIES[0],
      language: proj.language || 'English',
      instructions: proj.instructions || '',
      generalGuidelines: proj.generalGuidelines || '',
      ownershipType: resolveProjectOwnershipType(proj),
      ownerName: proj.ownerName || '',
      ownerOrganization: proj.ownerOrganization || '',
      ownerEmail: proj.ownerEmail || '',
      deadline: proj.deadline || '',
      status: proj.status || 'ACTIVE',
      recordingRequirements: {
        ...DEFAULT_RECORDING_REQUIREMENTS,
        ...(proj.recordingRequirements || {}),
      },
    });
    setModalError('');
    setProjectModalOpen(true);
  };

  const handleSaveProject = async (e) => {
    e.preventDefault();
    setBusy(true);
    setModalError('');
    try {
      if (projectForm.id) {
        await updateDatasetProject(projectForm.id, projectForm);
        onNotify?.(`Updated project "${projectForm.name}".`);
      } else {
        await createDatasetProject(projectForm);
        onNotify?.(`Created ${OWNERSHIP_TYPE_META[projectForm.ownershipType]?.shortLabel || 'dataset'} project "${projectForm.name}".`);
      }
      setProjectModalOpen(false);
    } catch (err) {
      setModalError(err?.message || 'Unable to save project.');
    } finally {
      setBusy(false);
    }
  };

  const handleProjectStatus = async (proj, nextStatus) => {
    try {
      await setDatasetProjectStatus(proj.id, nextStatus, proj.name);
      onNotify?.(`Project "${proj.name}" marked ${nextStatus}.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to update project status.');
    }
  };

  // Handlers — Tasks
  const openCreateTask = (preselectedProject = null) => {
    const target = preselectedProject || projects[0] || null;
    setTaskForm(createEmptyTaskForm(target));
    setModalError('');
    setTaskModalOpen(true);
  };

  const openEditTask = (task) => {
    const durMeta = resolveTaskRequiredDuration(task);
    setTaskForm({
      id: task.id,
      projectId: task.projectId || '',
      title: task.title || '',
      description: task.description || '',
      instructions: task.instructions || '',
      stepByStepInstructions: task.stepByStepInstructions || '',
      language: task.language || 'English',
      requiredDurationMinutes: durMeta.isConfigured ? String(durMeta.requiredDurationMinutes) : '',
      deadline: task.deadline || '',
      status: task.status || 'ACTIVE',
      recordingRequirements: {
        ...DEFAULT_RECORDING_REQUIREMENTS,
        ...(task.recordingRequirements || {}),
      },
    });
    setModalError('');
    setTaskModalOpen(true);
  };

  const handleSaveTask = async (e) => {
    e.preventDefault();
    setBusy(true);
    setModalError('');
    try {
      const parentProject = projectMap.get(taskForm.projectId);
      if (taskForm.id) {
        await updateDatasetTask(taskForm.id, taskForm);
        onNotify?.(`Updated recording task "${taskForm.title}".`);
      } else {
        if (!parentProject) throw new Error('Select a valid parent project first.');
        await createDatasetTask(parentProject, taskForm);
        onNotify?.(`Created recording task "${taskForm.title}" under "${parentProject.name}".`);
      }
      setTaskModalOpen(false);
    } catch (err) {
      setModalError(err?.message || 'Unable to save task.');
    } finally {
      setBusy(false);
    }
  };

  const handleTaskStatus = async (task, nextStatus) => {
    try {
      await setDatasetTaskStatus(task.id, nextStatus, task.title);
      onNotify?.(`Task "${task.title}" marked ${nextStatus}.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to update task status.');
    }
  };

  // Handlers — Candidate Task Assignment
  const openAssignModal = (task = null) => {
    setAssignForm({
      projectId: task?.projectId || projects[0]?.id || '',
      taskId: task?.id || '',
      candidateUid: '',
      status: 'Assigned',
      deadline: task?.deadline || '',
      adminNotes: '',
    });
    setModalError('');
    setAssignModalOpen(true);
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setModalError('');
    try {
      const task = tasks.find((t) => t.id === assignForm.taskId);
      const project = task ? projectMap.get(task.projectId) : projectMap.get(assignForm.projectId);
      const candidate = candidates.find((c) => (c.uid || c.id) === assignForm.candidateUid);
      if (!project || !task) throw new Error('Select a valid project and task.');
      if (!candidate) throw new Error('Select a candidate to assign.');

      await assignCandidateToDatasetTask({
        project,
        task,
        candidate,
        status: assignForm.status,
        deadline: assignForm.deadline,
        adminNotes: assignForm.adminNotes,
      });
      setAssignModalOpen(false);
      onNotify?.(`Assigned ${candidate.fullName || candidate.email} to "${task.title}". Candidate portal updated live.`);
    } catch (err) {
      setModalError(err?.message || 'Unable to assign candidate.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateAssignmentStatus = async (e) => {
    e.preventDefault();
    if (!editAssignment) return;
    setBusy(true);
    setModalError('');
    try {
      await updateDatasetAssignmentStatusByAdmin({
        assignmentId: editAssignment.id,
        status: editAssignStatus,
        adminNotes: editAssignNotes,
      });
      setEditAssignment(null);
      onNotify?.(`Updated assignment status to ${editAssignStatus}.`);
    } catch (err) {
      setModalError(err?.message || 'Unable to update assignment status.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAssignment = async (a) => {
    try {
      await removeDatasetAssignment(a.id, `${a.candidateName} (${a.taskTitle})`);
      onNotify?.(`Unassigned ${a.candidateName} from "${a.taskTitle}".`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to remove assignment.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fz-glass-hero flex flex-col justify-between gap-4 rounded-2xl p-4 text-white sm:p-5 md:flex-row md:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
              <Database className="h-3.5 w-3.5 text-[#38BDF8]" /> Part 1 • FutureZar Datasets
            </span>
            <LiveStatusBadge status={syncStatus} />
          </div>
          <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
            Dataset Projects &amp; Recording Tasks
          </h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
            Create FutureZar-owned dataset projects and client projects, define recording tasks &amp; technical specs, and assign tasks to candidates — completely separate from the external Client Recording App and Excel Upload Center.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="cta" size="sm" onClick={openCreateProject}>
            <Plus className="h-3.5 w-3.5" /> New Project
          </Button>
          <Button variant="primary" size="sm" onClick={() => openCreateTask(null)} disabled={projects.length === 0}>
            <Plus className="h-3.5 w-3.5" /> New Task
          </Button>
          <Button variant="outlineLight" size="sm" onClick={() => openAssignModal(null)} disabled={tasks.length === 0}>
            <UserPlus className="h-3.5 w-3.5" /> Assign Candidate
          </Button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Projects"
          value={String(metrics.totalProjects)}
          subtitle={`${metrics.ownedProjects} FutureZar Owned • ${metrics.clientProjects} Client`}
          tone="navy"
          icon={FolderKanban}
        />
        <KpiCard
          label="Active Projects"
          value={String(metrics.activeProjects)}
          subtitle="Currently open for tasks"
          tone="sky"
          icon={PlayCircle}
        />
        <KpiCard
          label="Recording Tasks"
          value={String(metrics.totalTasks)}
          subtitle={`${metrics.activeTasks} active tasks`}
          tone="orange"
          icon={ClipboardList}
        />
        <KpiCard
          label="Candidate Assignments"
          value={String(metrics.totalAssignments)}
          subtitle={`${metrics.submittedAssignments} submitted • ${metrics.completedAssignments} completed • ${metrics.revisionAssignments} rev • ${metrics.rejectedAssignments} rej`}
          tone="sky"
          icon={CheckCircle2}
        />
      </div>

      {/* Sub-Navigation & Filters */}
      <Card>
        <div className="flex flex-col justify-between gap-3 border-b border-[#E5EAF0] pb-4 lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'projects', label: `Projects (${projects.length})` },
              { id: 'tasks', label: `Tasks (${tasks.length})` },
              { id: 'assignments', label: `Candidate Assignments (${assignments.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSubTab(tab.id);
                  setStatusFilter('ALL');
                }}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                  subTab === tab.id
                    ? 'bg-[#16324F] text-white'
                    : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F] hover:border-[#159BD7]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by ownership type"
              value={ownershipFilter}
              onChange={(e) => setOwnershipFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F]"
            >
              <option value="ALL">All Ownership Types</option>
              <option value="FUTUREZAR_OWNED_DATASET">FutureZar Owned Dataset</option>
              <option value="CLIENT_PROJECT">Client Project</option>
            </select>

            {subTab !== 'projects' && (
              <select
                aria-label="Filter by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F]"
              >
                <option value="ALL">All Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F]"
            >
              <option value="ALL">All Statuses</option>
              {(subTab === 'assignments' ? DATASET_ASSIGNMENT_STATUSES : DATASET_PROJECT_STATUSES).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
              />
            </div>
          </div>
        </div>

        {loading && (
          <div className="mt-4 flex items-center gap-2 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
            <span>Loading live dataset projects and tasks...</span>
          </div>
        )}

        {/* VIEW 1: PROJECTS */}
        {subTab === 'projects' && (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Project &amp; Category</th>
                  <th className="px-3.5 py-3">Ownership Type</th>
                  <th className="px-3.5 py-3">Owner / Language</th>
                  <th className="px-3.5 py-3">Tasks &amp; Progress</th>
                  <th className="px-3.5 py-3">Deadline</th>
                  <th className="px-3.5 py-3">Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredProjects.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No projects found. Click <strong>New Project</strong> to create your first FutureZar dataset or client project.
                    </td>
                  </tr>
                ) : (
                  filteredProjects.map((p) => {
                    const ow = resolveProjectOwnershipType(p);
                    const projTasksCount = tasks.filter((t) => t.projectId === p.id).length;
                    const projAssignments = assignments.filter((a) => a.projectId === p.id);
                    const projSubmitted = projAssignments.filter((a) => a.status === 'Submitted').length;
                    const projCompleted = projAssignments.filter((a) => a.status === 'Completed').length;
                    const projRevision = projAssignments.filter((a) => a.status === 'Revision Requested').length;
                    const projRejected = projAssignments.filter((a) => a.status === 'Rejected').length;
                    return (
                      <tr key={p.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">{p.name}</div>
                          <div className="text-[11px] text-[#64748B]">{p.category}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                            {OWNERSHIP_TYPE_META[ow]?.shortLabel || ow}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-medium text-[#16324F]">{p.ownerOrganization || p.ownerName || '—'}</div>
                          <div className="text-[11px] text-[#64748B]">{p.language}</div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-[#16324F]">
                            {projTasksCount} task(s) • {projAssignments.length} assigned
                          </div>
                          <div className="mt-0.5 text-[10px] text-[#64748B]">
                            {projSubmitted} sub • {projCompleted} done • {projRevision} rev • {projRejected} rej
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[#64748B]">
                          {p.deadline || 'No deadline'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge
                            variant={
                              p.status === 'ACTIVE'
                                ? 'success'
                                : p.status === 'PAUSED'
                                  ? 'warning'
                                  : p.status === 'CLOSED'
                                    ? 'danger'
                                    : 'neutral'
                            }
                          >
                            {p.status}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => setDetailProject(p)}>
                              <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> View
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => openEditProject(p)}>
                              <Edit3 className="h-3.5 w-3.5" /> Edit
                            </Button>
                            <Button size="sm" variant="primary" onClick={() => openCreateTask(p)}>
                              <Plus className="h-3.5 w-3.5" /> Task
                            </Button>
                            {p.status === 'ACTIVE' && (
                              <Button size="sm" variant="outline" onClick={() => handleProjectStatus(p, 'PAUSED')}>
                                <PauseCircle className="h-3.5 w-3.5" /> Pause
                              </Button>
                            )}
                            {(p.status === 'PAUSED' || p.status === 'DRAFT') && (
                              <Button size="sm" variant="outline" onClick={() => handleProjectStatus(p, 'ACTIVE')}>
                                <PlayCircle className="h-3.5 w-3.5 text-emerald-600" /> Activate
                              </Button>
                            )}
                            {p.status !== 'CLOSED' && (
                              <Button size="sm" variant="ghost" onClick={() => handleProjectStatus(p, 'CLOSED')}>
                                <XCircle className="h-3.5 w-3.5 text-rose-600" /> Close
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* VIEW 2: TASKS */}
        {subTab === 'tasks' && (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Task &amp; Project</th>
                  <th className="px-3.5 py-3">Ownership</th>
                  <th className="px-3.5 py-3">Language &amp; Duration</th>
                  <th className="px-3.5 py-3">Assigned</th>
                  <th className="px-3.5 py-3">Deadline</th>
                  <th className="px-3.5 py-3">Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredTasks.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No recording tasks created yet. Select a project and click <strong>New Task</strong>.
                    </td>
                  </tr>
                ) : (
                  filteredTasks.map((t) => {
                    const ow = resolveProjectOwnershipType(t);
                    const taskAssigns = assignments.filter((a) => a.taskId === t.id);
                    const assignedCount = taskAssigns.length;
                    const subCount = taskAssigns.filter((a) => a.status === 'Submitted').length;
                    const doneCount = taskAssigns.filter((a) => a.status === 'Completed').length;
                    const revCount = taskAssigns.filter((a) => a.status === 'Revision Requested').length;
                    const rejCount = taskAssigns.filter((a) => a.status === 'Rejected').length;
                    const durMeta = resolveTaskRequiredDuration(t);
                    return (
                      <tr key={t.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">{t.title}</div>
                          <div className="text-[11px] text-[#64748B]">{t.projectName}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                            {OWNERSHIP_TYPE_META[ow]?.shortLabel || ow}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <div className="font-semibold text-[#16324F]">
                            {t.language} •{' '}
                            {durMeta.isConfigured ? (
                              <span className="text-[#0E76A8]">
                                {formatConfiguredDurationLabel(durMeta.requiredDurationSeconds)}
                              </span>
                            ) : (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                Duration Missing — Edit Task
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#64748B]">
                            {t.recordingRequirements?.resolution || '1080p'} • {t.recordingRequirements?.orientation || 'Landscape'}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-[#159BD7]">{assignedCount} candidate(s)</div>
                          <div className="text-[10px] text-[#64748B]">
                            {subCount} sub • {doneCount} done • {revCount} rev • {rejCount} rej
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[#64748B]">
                          {t.deadline || '—'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge
                            variant={
                              t.status === 'ACTIVE'
                                ? 'success'
                                : t.status === 'PAUSED'
                                  ? 'warning'
                                  : t.status === 'CLOSED'
                                    ? 'danger'
                                    : 'neutral'
                            }
                          >
                            {t.status}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <Button size="sm" variant="cta" onClick={() => openAssignModal(t)}>
                              <UserPlus className="h-3.5 w-3.5" /> Assign
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => openEditTask(t)}>
                              Edit
                            </Button>
                            {t.status === 'ACTIVE' ? (
                              <Button size="sm" variant="outline" onClick={() => handleTaskStatus(t, 'PAUSED')}>
                                Pause
                              </Button>
                            ) : t.status !== 'CLOSED' ? (
                              <Button size="sm" variant="outline" onClick={() => handleTaskStatus(t, 'ACTIVE')}>
                                Activate
                              </Button>
                            ) : null}
                            {t.status !== 'CLOSED' && (
                              <Button size="sm" variant="ghost" onClick={() => handleTaskStatus(t, 'CLOSED')}>
                                Close
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* VIEW 3: CANDIDATE ASSIGNMENTS */}
        {subTab === 'assignments' && (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Candidate</th>
                  <th className="px-3.5 py-3">Task &amp; Project</th>
                  <th className="px-3.5 py-3">Ownership</th>
                  <th className="px-3.5 py-3">Deadline</th>
                  <th className="px-3.5 py-3">Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredAssignments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No candidate task assignments yet. Click <strong>Assign Candidate</strong> to assign a recording task.
                    </td>
                  </tr>
                ) : (
                  filteredAssignments.map((a) => {
                    const ow = resolveProjectOwnershipType(a);
                    return (
                      <tr key={a.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">{a.candidateName}</div>
                          <div className="text-[11px] text-[#64748B]">{a.candidateEmail || a.candidateId}</div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-[#16324F]">{a.taskTitle}</div>
                          <div className="text-[11px] text-[#64748B]">{a.projectName} • {a.language}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                            {OWNERSHIP_TYPE_META[ow]?.shortLabel || ow}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[#64748B]">
                          {a.deadline || '—'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge autoStatus>{a.status}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditAssignment(a);
                                setEditAssignStatus(a.status || 'Assigned');
                                setEditAssignNotes(a.adminNotes || '');
                                setModalError('');
                              }}
                            >
                              Status
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50"
                              onClick={() => handleRemoveAssignment(a)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* PROJECT CREATE / EDIT MODAL */}
      <Modal
        isOpen={projectModalOpen}
        onClose={() => !busy && setProjectModalOpen(false)}
        title={projectForm.id ? `Edit Project — ${projectForm.name}` : 'Create Dataset / Client Project'}
        subtitle="Configure ownership type, owner metadata (admin-only), instructions, and recording requirements."
        size="xl"
      >
        <form onSubmit={handleSaveProject} className="space-y-4 text-xs">
          {modalError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
              {modalError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormInput
              label="Project Name"
              required
              value={projectForm.name}
              onChange={(e) => setProjectForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g., Indian Home Kitchen Activity Dataset v1"
            />
            <FormSelect
              label="Ownership Type"
              required
              value={projectForm.ownershipType}
              onChange={(e) => {
                const nextOw = e.target.value;
                setProjectForm((p) => ({
                  ...p,
                  ownershipType: nextOw,
                  ownerOrganization:
                    nextOw === 'FUTUREZAR_OWNED_DATASET' ? 'FutureZar Technologies' : p.ownerOrganization,
                  ownerName:
                    nextOw === 'FUTUREZAR_OWNED_DATASET' ? 'FutureZar Dataset Operations' : p.ownerName,
                }));
              }}
              options={PROJECT_OWNERSHIP_TYPES.map((t) => ({
                value: t,
                label: OWNERSHIP_TYPE_META[t].label,
              }))}
            />
            <FormSelect
              label="Category"
              required
              value={projectForm.category}
              onChange={(e) => setProjectForm((p) => ({ ...p, category: e.target.value }))}
              options={DATASET_CATEGORIES}
            />
            <FormSelect
              label="Primary Language"
              required
              value={projectForm.language}
              onChange={(e) => setProjectForm((p) => ({ ...p, language: e.target.value }))}
              options={LANGUAGE_OPTIONS}
            />
            <FormInput
              label="Deadline (Optional)"
              type="date"
              value={projectForm.deadline}
              onChange={(e) => setProjectForm((p) => ({ ...p, deadline: e.target.value }))}
            />
            <FormSelect
              label="Project Status"
              required
              value={projectForm.status}
              onChange={(e) => setProjectForm((p) => ({ ...p, status: e.target.value }))}
              options={DATASET_PROJECT_STATUSES}
            />
          </div>

          {/* Admin-Only Owner Information */}
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="mb-2.5 font-bold text-[#16324F]">
              Project Owner Information (Admin-Only — Never Exposed to Candidates)
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormInput
                label="Owner / Contact Name"
                value={projectForm.ownerName}
                onChange={(e) => setProjectForm((p) => ({ ...p, ownerName: e.target.value }))}
                placeholder="Internal lead or client contact"
              />
              <FormInput
                label="Organization"
                value={projectForm.ownerOrganization}
                onChange={(e) => setProjectForm((p) => ({ ...p, ownerOrganization: e.target.value }))}
                placeholder="Company / organization"
              />
              <FormInput
                label="Owner Email (Optional)"
                type="email"
                value={projectForm.ownerEmail}
                onChange={(e) => setProjectForm((p) => ({ ...p, ownerEmail: e.target.value }))}
                placeholder="owner@company.com"
              />
            </div>
          </div>

          <FormTextarea
            label="Project Description"
            required
            rows={2}
            value={projectForm.description}
            onChange={(e) => setProjectForm((p) => ({ ...p, description: e.target.value }))}
            placeholder="Overview of dataset goals, target scenarios, and expected quality..."
          />
          <FormTextarea
            label="Project Recording Instructions"
            required
            rows={3}
            value={projectForm.instructions}
            onChange={(e) => setProjectForm((p) => ({ ...p, instructions: e.target.value }))}
            placeholder="Project-level instructions shown to candidates when they open this project..."
          />
          <FormTextarea
            label="General Recording Guidelines (Optional)"
            rows={2}
            value={projectForm.generalGuidelines}
            onChange={(e) => setProjectForm((p) => ({ ...p, generalGuidelines: e.target.value }))}
            placeholder="General lighting, framing, privacy, audio, and safety guidelines applicable to all tasks under this project..."
          />

          {/* Recording Requirements */}
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="mb-2.5 font-bold text-[#16324F]">Project-Level Recording Requirements</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormSelect
                label="Resolution"
                value={projectForm.recordingRequirements.resolution}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, resolution: e.target.value },
                  }))
                }
                options={VIDEO_RESOLUTIONS}
              />
              <FormSelect
                label="Orientation"
                value={projectForm.recordingRequirements.orientation}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, orientation: e.target.value },
                  }))
                }
                options={VIDEO_ORIENTATIONS}
              />
              <FormInput
                label="Format / FPS"
                value={projectForm.recordingRequirements.videoFormat}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, videoFormat: e.target.value },
                  }))
                }
                placeholder="MP4 (H.264)"
              />
              <FormInput
                label="Min Clip Duration (sec)"
                type="number"
                min="0"
                value={projectForm.recordingRequirements.minDurationSec}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, minDurationSec: e.target.value },
                  }))
                }
              />
              <FormInput
                label="Max Clip Duration (sec)"
                type="number"
                min="1"
                value={projectForm.recordingRequirements.maxDurationSec}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, maxDurationSec: e.target.value },
                  }))
                }
              />
              <div className="flex items-end pb-2">
                <FormCheckbox
                  id="proj-audio-req"
                  checked={Boolean(projectForm.recordingRequirements.audioRequired)}
                  onChange={(e) =>
                    setProjectForm((p) => ({
                      ...p,
                      recordingRequirements: { ...p.recordingRequirements, audioRequired: e.target.checked },
                    }))
                  }
                  label="Clear Audio Required"
                />
              </div>
              <FormInput
                label="Additional Spec Notes (Optional)"
                className="sm:col-span-3"
                value={projectForm.recordingRequirements.notes}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, notes: e.target.value },
                  }))
                }
                placeholder="e.g., Avoid faces/PII, natural daylight only, stable tripod/mount..."
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setProjectModalOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={busy}>
              {busy ? 'Saving...' : projectForm.id ? 'Save Project Changes' : 'Create Project'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* PROJECT DETAILS MODAL */}
      <Modal
        isOpen={Boolean(detailProject)}
        onClose={() => setDetailProject(null)}
        title={detailProject ? detailProject.name : ''}
        subtitle={detailProject ? `${OWNERSHIP_TYPE_META[resolveProjectOwnershipType(detailProject)]?.label} • ${detailProject.status}` : ''}
      >
        {detailProject && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div><span className="text-[#64748B]">Category:</span> <strong className="block text-[#16324F]">{detailProject.category}</strong></div>
              <div><span className="text-[#64748B]">Language:</span> <strong className="block text-[#16324F]">{detailProject.language}</strong></div>
              <div><span className="text-[#64748B]">Owner (Admin-Only):</span> <strong className="block text-[#16324F]">{detailProject.ownerName || '—'} ({detailProject.ownerOrganization || '—'})</strong></div>
              <div><span className="text-[#64748B]">Deadline:</span> <strong className="block text-[#16324F]">{detailProject.deadline || 'None'}</strong></div>
              <div className="col-span-2"><span className="text-[#64748B]">Description:</span> <p className="mt-1 text-[#16324F]">{detailProject.description}</p></div>
              <div className="col-span-2"><span className="text-[#64748B]">Instructions:</span> <p className="mt-1 whitespace-pre-line text-[#16324F]">{detailProject.instructions}</p></div>
              {detailProject.generalGuidelines && (
                <div className="col-span-2"><span className="text-[#64748B]">General Recording Guidelines:</span> <p className="mt-1 whitespace-pre-line text-[#16324F]">{detailProject.generalGuidelines}</p></div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  const target = detailProject;
                  setDetailProject(null);
                  openCreateTask(target);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Add Task Under Project
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDetailProject(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* TASK CREATE / EDIT MODAL */}
      <Modal
        isOpen={taskModalOpen}
        onClose={() => !busy && setTaskModalOpen(false)}
        title={taskForm.id ? `Edit Recording Task — ${taskForm.title}` : 'Create Recording Task'}
        subtitle="Define task-level instructions, language, expected duration, and technical requirements."
        size="lg"
      >
        <form onSubmit={handleSaveTask} className="space-y-4 text-xs">
          {modalError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
              {modalError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormSelect
              label="Parent Project"
              required
              disabled={Boolean(taskForm.id)}
              value={taskForm.projectId}
              onChange={(e) => {
                const proj = projectMap.get(e.target.value);
                setTaskForm((prev) => ({
                  ...prev,
                  projectId: e.target.value,
                  language: proj?.language || prev.language,
                  deadline: proj?.deadline || prev.deadline,
                  instructions: prev.instructions || proj?.instructions || '',
                  recordingRequirements: {
                    ...DEFAULT_RECORDING_REQUIREMENTS,
                    ...(proj?.recordingRequirements || {}),
                  },
                }));
              }}
              options={projects.map((p) => ({
                value: p.id,
                label: `${p.name} (${OWNERSHIP_TYPE_META[resolveProjectOwnershipType(p)]?.shortLabel})`,
              }))}
              placeholder="Select project..."
            />
            <FormInput
              label="Task Title"
              required
              value={taskForm.title}
              onChange={(e) => setTaskForm((t) => ({ ...t, title: e.target.value }))}
              placeholder="e.g., Record 15-min Kitchen Dish Sorting POV"
            />
            <FormSelect
              label="Task Language"
              required
              value={taskForm.language}
              onChange={(e) => setTaskForm((t) => ({ ...t, language: e.target.value }))}
              options={LANGUAGE_OPTIONS}
            />
            <FormInput
              label="Required Recording Duration (Minutes)"
              type="number"
              step="0.5"
              min="0.5"
              max="1440"
              required
              value={taskForm.requiredDurationMinutes}
              onChange={(e) => setTaskForm((t) => ({ ...t, requiredDurationMinutes: e.target.value }))}
              placeholder="e.g., 3, 5, 15, or 30"
            />
            <FormInput
              label="Task Deadline (Optional)"
              type="date"
              value={taskForm.deadline}
              onChange={(e) => setTaskForm((t) => ({ ...t, deadline: e.target.value }))}
            />
            <FormSelect
              label="Task Status"
              required
              value={taskForm.status}
              onChange={(e) => setTaskForm((t) => ({ ...t, status: e.target.value }))}
              options={DATASET_TASK_STATUSES}
            />
          </div>

          <FormTextarea
            label="Task Description (Optional)"
            rows={2}
            value={taskForm.description}
            onChange={(e) => setTaskForm((t) => ({ ...t, description: e.target.value }))}
            placeholder="Short summary of this specific recording task (e.g., Chop fresh tomatoes on a clean cutting board)..."
          />

          <FormTextarea
            label="Task-Specific Instructions"
            required
            rows={3}
            value={taskForm.instructions}
            onChange={(e) => setTaskForm((t) => ({ ...t, instructions: e.target.value }))}
            placeholder="Detailed task-specific guidance for the candidate..."
          />

          <FormTextarea
            label="Step-by-Step Recording Instructions (One Step Per Line)"
            rows={3}
            value={taskForm.stepByStepInstructions}
            onChange={(e) => setTaskForm((t) => ({ ...t, stepByStepInstructions: e.target.value }))}
            placeholder={"1. Set camera at eye/table angle\n2. Introduce task clearly if audio is enabled\n3. Perform continuous action for full required duration"}
          />

          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 sm:grid-cols-3">
            <FormSelect
              label="Resolution"
              value={taskForm.recordingRequirements.resolution}
              onChange={(e) =>
                setTaskForm((t) => ({
                  ...t,
                  recordingRequirements: { ...t.recordingRequirements, resolution: e.target.value },
                }))
              }
              options={VIDEO_RESOLUTIONS}
            />
            <FormSelect
              label="Orientation"
              value={taskForm.recordingRequirements.orientation}
              onChange={(e) =>
                setTaskForm((t) => ({
                  ...t,
                  recordingRequirements: { ...t.recordingRequirements, orientation: e.target.value },
                }))
              }
              options={VIDEO_ORIENTATIONS}
            />
            <div className="flex items-end pb-2">
              <FormCheckbox
                id="task-audio-req"
                checked={Boolean(taskForm.recordingRequirements.audioRequired)}
                onChange={(e) =>
                  setTaskForm((t) => ({
                    ...t,
                    recordingRequirements: { ...t.recordingRequirements, audioRequired: e.target.checked },
                  }))
                }
                label="Audio Required"
              />
            </div>
            <FormInput
              label="Spec Notes"
              className="sm:col-span-3"
              value={taskForm.recordingRequirements.notes}
              onChange={(e) =>
                setTaskForm((t) => ({
                  ...t,
                  recordingRequirements: { ...t.recordingRequirements, notes: e.target.value },
                }))
              }
              placeholder="Lighting / framing notes"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setTaskModalOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={busy}>
              {busy ? 'Saving...' : taskForm.id ? 'Save Task Changes' : 'Create Task'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ASSIGN CANDIDATE TO TASK MODAL */}
      <Modal
        isOpen={assignModalOpen}
        onClose={() => !busy && setAssignModalOpen(false)}
        title="Assign Candidate to Recording Task"
        subtitle="Candidate will see sanitized task instructions and requirements immediately under My Recording Tasks."
      >
        <form onSubmit={handleAssignSubmit} className="space-y-4 text-xs">
          {modalError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
              {modalError}
            </div>
          )}

          <FormSelect
            label="Project"
            required
            value={assignForm.projectId}
            onChange={(e) => setAssignForm((f) => ({ ...f, projectId: e.target.value, taskId: '' }))}
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
            placeholder="Select project..."
          />

          <FormSelect
            label="Recording Task"
            required
            value={assignForm.taskId}
            onChange={(e) => {
              const t = tasks.find((x) => x.id === e.target.value);
              setAssignForm((f) => ({ ...f, taskId: e.target.value, deadline: t?.deadline || f.deadline }));
            }}
            options={tasksForAssignProject.map((t) => {
              const d = resolveTaskRequiredDuration(t);
              const durLabel = d.isConfigured ? formatConfiguredDurationLabel(d.requiredDurationSeconds) : 'Duration Unconfigured';
              return {
                value: t.id,
                label: `${t.title} (${t.language} • ${durLabel})`,
              };
            })}
            placeholder="Select recording task..."
          />

          <FormSelect
            label="Select Candidate"
            required
            value={assignForm.candidateUid}
            onChange={(e) => setAssignForm((f) => ({ ...f, candidateUid: e.target.value }))}
            options={candidates.map((c) => ({
              value: c.uid || c.id,
              label: `${c.fullName || c.email} (${c.mobile || c.email})`,
            }))}
            placeholder="Choose registered candidate..."
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormSelect
              label="Initial Assignment Status"
              value={assignForm.status}
              onChange={(e) => setAssignForm((f) => ({ ...f, status: e.target.value }))}
              options={['Assigned', 'Pending']}
            />
            <FormInput
              label="Deadline Override (Optional)"
              type="date"
              value={assignForm.deadline}
              onChange={(e) => setAssignForm((f) => ({ ...f, deadline: e.target.value }))}
            />
          </div>

          <FormTextarea
            label="Admin Notes for Candidate (Optional)"
            rows={2}
            value={assignForm.adminNotes}
            onChange={(e) => setAssignForm((f) => ({ ...f, adminNotes: e.target.value }))}
            placeholder="Any specific shift, batch, or framing note..."
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setAssignModalOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={busy}>
              <UserPlus className="h-4 w-4" /> {busy ? 'Assigning...' : 'Assign Task'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ADMIN UPDATE ASSIGNMENT STATUS MODAL */}
      <Modal
        isOpen={Boolean(editAssignment)}
        onClose={() => !busy && setEditAssignment(null)}
        title={editAssignment ? `Update Assignment Status — ${editAssignment.candidateName}` : ''}
        subtitle={editAssignment ? `${editAssignment.taskTitle} (${editAssignment.projectName})` : ''}
      >
        {editAssignment && (
          <form onSubmit={handleUpdateAssignmentStatus} className="space-y-4 text-xs">
            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
                {modalError}
              </div>
            )}
            <FormSelect
              label="Assignment Status"
              value={editAssignStatus}
              onChange={(e) => setEditAssignStatus(e.target.value)}
              options={DATASET_ASSIGNMENT_STATUSES}
            />
            <FormTextarea
              label="Admin Notes"
              rows={3}
              value={editAssignNotes}
              onChange={(e) => setEditAssignNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditAssignment(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={busy}>
                {busy ? 'Updating...' : 'Save Status'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
