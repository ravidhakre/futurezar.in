import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { collection, limit, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Film,
  FolderKanban,
  Globe,
  Loader2,
  Lock,
  Mic,
  PlayCircle,
  Search,
  Sparkles,
  Video,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import LiveStatusBadge from '../../../components/common/LiveStatusBadge';
import { db } from '../../../lib/firebase';
import { useDemoCandidate } from '../../../context/DemoCandidateContext';
import { sortByIsoDesc, useRealtimeBundle } from '../../../lib/realtimeFirestore';
import {
  DATASET_ASSIGNMENT_STATUSES,
  OWNERSHIP_TYPE_META,
  filterCandidateAssignments,
  formatConfiguredDurationLabel,
  groupCandidateAssignmentsByProject,
  resolveProjectOwnershipType,
  resolveTaskRequiredDuration,
} from '../../../services/datasetProjectsService';
import { LOCKED_ASSIGNMENT_STATUSES } from '../../../services/videoRecordingEngine';
import {
  formatAppealRemainingLabel,
  resolveTaskAppealState,
  submitCandidateTaskAppeal,
} from '../../../services/videoQcService';
import {
  formatHourlyRateForCountry,
  getDailyInrFxRates,
} from '../../../services/currencyExchangeService';
import {
  CAPACITY_MESSAGES,
  fetchAssignmentSharedCapacity,
  formatCapacityDuration,
} from '../../../services/recordingCapacityService';
import { useCandidateLanguage } from '../../../context/CandidateLanguageContext';

const INITIAL_TASKS_STATE = {
  assignments: [],
  projectAssignments: [],
};

/**
 * Local DEV-only demo project & multi-task fixtures (never rendered for authenticated production users).
 */
export function buildDevDemoAssignments() {
  return [
    {
      id: 'demo-task-tomato-15m',
      projectId: 'demo-proj-kitchen-01',
      projectName: 'FutureZar Household Kitchen Dataset (DEV Demo)',
      projectCategory: 'Household Activities',
      projectDescription:
        'Structured first-person and tabletop kitchen food-prep recordings for embodied AI perception models.',
      projectInstructions:
        'Record in bright indoor daylight with hands and utensils clearly visible inside the frame. Avoid faces of bystanders or personal documents.',
      generalGuidelines:
        'Keep camera steady on a tripod or mount. Pause if interrupted and resume smoothly without discarding progress.',
      projectStatus: 'ACTIVE',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      taskId: 'demo-task-tomato',
      taskTitle: 'Tomato Cutting (15 Minutes)',
      taskDescription: 'Wash, slice, and dice fresh tomatoes cleanly on a cutting board.',
      taskInstructions:
        'Demonstrate natural kitchen tomato cutting technique from tabletop angle with clear spoken steps.',
      stepByStepInstructions:
        '1. Clean cutting board and arrange fresh tomatoes in frame.\n2. Begin recording and state the task name clearly.\n3. Slice and dice tomatoes steadily until the required timer completes.',
      language: 'English / Hindi',
      requiredDurationMinutes: 15,
      requiredDurationSeconds: 900,
      expectedDurationMinutes: 15,
      recordingRequirements: {
        resolution: '1080p Full HD',
        orientation: 'Landscape (16:9)',
        videoFormat: 'MP4 (H.264)',
        fps: '30 fps',
        audioRequired: true,
        minDurationSec: 900,
        maxDurationSec: 0,
        notes: 'Keep knife and cutting board centered.',
      },
      deadline: '2027-03-31',
      candidateUid: 'dev-demo-candidate',
      candidateId: 'FZ-DEMO-001',
      candidateName: 'DEV Demo Contributor',
      candidateEmail: 'demo@futurezar.ai',
      status: 'Assigned',
      qcStatus: 'NOT_SUBMITTED',
      approvalStatus: 'Pending',
      isDevDemo: true,
    },
    {
      id: 'demo-recording-task',
      projectId: 'demo-proj-kitchen-01',
      projectName: 'FutureZar Household Kitchen Dataset (DEV Demo)',
      projectCategory: 'Household Activities',
      projectDescription:
        'Structured first-person and tabletop kitchen food-prep recordings for embodied AI perception models.',
      projectInstructions:
        'Record in bright indoor daylight with hands and utensils clearly visible inside the frame. Avoid faces of bystanders or personal documents.',
      generalGuidelines:
        'Keep camera steady on a tripod or mount. Pause if interrupted and resume smoothly without discarding progress.',
      projectStatus: 'ACTIVE',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      taskId: 'demo-task-onion',
      taskTitle: 'Onion Peeling Quick Demo (5 Seconds DEV)',
      taskDescription: 'Short 5-second DEV demo task to verify instructions, timer, pause/resume, retake, and review quickly.',
      taskInstructions:
        'Peel onions cleanly on a tabletop surface while narrating each step clearly.',
      stepByStepInstructions:
        '1. Position camera steadily.\n2. Record for at least 5 seconds (DEV demo timer).\n3. Review playback and test Retake or Submit.',
      language: 'English',
      requiredDurationMinutes: 0.08,
      requiredDurationSeconds: 5,
      expectedDurationMinutes: 1,
      recordingRequirements: {
        resolution: '720p HD',
        orientation: 'Landscape (16:9)',
        videoFormat: 'MP4 (H.264)',
        fps: '30 fps',
        audioRequired: true,
        minDurationSec: 5,
        maxDurationSec: 0,
        notes: 'DEV Demo quick 5s required duration.',
      },
      deadline: '2027-03-31',
      candidateUid: 'dev-demo-candidate',
      candidateId: 'FZ-DEMO-001',
      candidateName: 'DEV Demo Contributor',
      candidateEmail: 'demo@futurezar.ai',
      status: 'Assigned',
      qcStatus: 'NOT_SUBMITTED',
      approvalStatus: 'Pending',
      isDevDemo: true,
    },
    {
      id: 'demo-task-potato-submitted',
      projectId: 'demo-proj-kitchen-01',
      projectName: 'FutureZar Household Kitchen Dataset (DEV Demo)',
      projectCategory: 'Household Activities',
      projectDescription:
        'Structured first-person and tabletop kitchen food-prep recordings for embodied AI perception models.',
      projectInstructions:
        'Record in bright indoor daylight with hands and utensils clearly visible inside the frame.',
      generalGuidelines: 'Keep camera steady on a tripod or mount.',
      projectStatus: 'ACTIVE',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      taskId: 'demo-task-potato',
      taskTitle: 'Potato Cutting (5 Minutes)',
      taskDescription: 'Peel and cube washed potatoes steadily in daylight.',
      taskInstructions: 'Cube potatoes evenly on cutting board.',
      stepByStepInstructions: '1. Wash potatoes.\n2. Peel and cube for 5 full minutes.',
      language: 'Hindi',
      requiredDurationMinutes: 5,
      requiredDurationSeconds: 300,
      expectedDurationMinutes: 5,
      recordingRequirements: {
        resolution: '1080p Full HD',
        orientation: 'Landscape (16:9)',
        videoFormat: 'MP4 (H.264)',
        fps: '30 fps',
        audioRequired: true,
        minDurationSec: 300,
        maxDurationSec: 0,
        notes: '',
      },
      deadline: '2027-03-20',
      candidateUid: 'dev-demo-candidate',
      candidateId: 'FZ-DEMO-001',
      candidateName: 'DEV Demo Contributor',
      candidateEmail: 'demo@futurezar.ai',
      status: 'Submitted',
      qcStatus: 'PENDING_QC',
      approvalStatus: 'Pending',
      isDevDemo: true,
    },
  ];
}

export function getDevDemoAssignmentById(assignmentId) {
  return buildDevDemoAssignments().find((a) => a.id === assignmentId) || null;
}

export default function CandidateRecordingTasksPage({ authUid, candidateCountryCode = 'IN' }) {
  const navigate = useNavigate();
  const { projectId: selectedProjectId } = useParams();
  const { isDevDemoAllowed, isDemoActive } = useDemoCandidate();
  const { t } = useCandidateLanguage();
  const showDevDemoData = Boolean(import.meta.env.DEV && isDevDemoAllowed && isDemoActive && !authUid);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [appealNowMs, setAppealNowMs] = useState(() => Date.now());
  const [appealingTaskId, setAppealingTaskId] = useState('');
  const [appealNotice, setAppealNotice] = useState(null);
  const [localAppeals, setLocalAppeals] = useState({});
  const [fxRates, setFxRates] = useState(null);
  const [capacityByAssignmentId, setCapacityByAssignmentId] = useState({});

  useEffect(() => {
    getDailyInrFxRates()
      .then((res) => setFxRates(res?.rates || null))
      .catch(() => {});
  }, []);

  // Lazy Firestore subscription — ONLY mounted when Candidate opens My Projects!
  const { data, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !authUid) return null;
      return {
        assignments: {
          type: 'collection',
          query: query(
            collection(db, 'dataset_task_assignments'),
            where('candidateUid', '==', authUid),
            limit(150)
          ),
          sort: (items) => sortByIsoDesc(items, 'assignedAtIso'),
        },
        projectAssignments: {
          type: 'collection',
          query: query(
            collection(db, 'dataset_project_assignments'),
            where('candidateUid', '==', authUid),
            limit(100)
          ),
          sort: (items) => sortByIsoDesc(items, 'assignedAtIso'),
        },
      };
    },
    INITIAL_TASKS_STATE,
    [authUid]
  );

  const assignments = useMemo(() => {
    const live = data.assignments || [];
    const base = live.length > 0 || !showDevDemoData ? live : buildDevDemoAssignments();
    if (Object.keys(localAppeals).length === 0) return base;
    return base.map((item) => (localAppeals[item.id] ? { ...item, ...localAppeals[item.id] } : item));
  }, [data.assignments, showDevDemoData, localAppeals]);

  const hasActivePendingAppeal = useMemo(
    () => assignments.some((a) => resolveTaskAppealState(a, appealNowMs).isPendingApproval),
    [assignments, appealNowMs]
  );

  useEffect(() => {
    if (!hasActivePendingAppeal) return undefined;
    const id = window.setInterval(() => setAppealNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [hasActivePendingAppeal]);

  const handleTaskAppeal = async (task) => {
    if (!task?.id || appealingTaskId) return;
    setAppealingTaskId(task.id);
    setAppealNotice(null);
    try {
      const res = await submitCandidateTaskAppeal({ assignment: task });
      setLocalAppeals((prev) => ({
        ...prev,
        [task.id]: {
          appealStatus: res.appealStatus || 'PENDING_APPROVAL',
          appealCount: 1,
          appealRequestedAtIso: res.appealRequestedAtIso,
          appealExpiresAtIso: res.appealExpiresAtIso,
        },
      }));
      setAppealNowMs(Date.now());
      setAppealNotice({
        type: 'success',
        text: `Appeal submitted for "${task.taskTitle}". Status will show Pending Approval for 1 hour.`,
      });
    } catch (err) {
      setAppealNotice({
        type: 'error',
        text: err?.message || 'Unable to submit appeal request right now.',
      });
    } finally {
      setAppealingTaskId('');
    }
  };

  const projectGroups = useMemo(() => {
    const baseGroups = groupCandidateAssignmentsByProject(assignments);
    const byProjectId = new Map(baseGroups.map((g) => [g.projectId, g]));
    const activeProjectAccess = (data.projectAssignments || []).filter(
      (pa) => pa && pa.projectId && pa.status !== 'Cancelled' && pa.status !== 'Removed'
    );
    for (const pa of activeProjectAccess) {
      if (!byProjectId.has(pa.projectId)) {
        byProjectId.set(pa.projectId, {
          projectId: pa.projectId,
          projectName: pa.projectName || 'Assigned Project',
          projectCategory: pa.projectCategory || 'General Real-World AI',
          projectDescription: pa.projectDescription || '',
          projectInstructions: pa.projectInstructions || '',
          generalGuidelines: pa.generalGuidelines || '',
          projectStatus: pa.projectStatus || 'ACTIVE',
          ownershipType: resolveProjectOwnershipType(pa),
          language: pa.language || 'English',
          deadline: pa.deadline || '',
          assignedAtIso: pa.assignedAtIso || '',
          projectAccessStatus: pa.status || 'Assigned',
          tasks: [],
          totalTasks: 0,
          availableTasks: 0,
          submittedTasks: 0,
          completedTasks: 0,
          revisionTasks: 0,
        });
      } else {
        const existingGroup = byProjectId.get(pa.projectId);
        if (existingGroup) {
          existingGroup.projectAccessStatus = pa.status || 'Assigned';
        }
      }
    }
    return Array.from(byProjectId.values());
  }, [assignments, data.projectAssignments]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projectGroups;
    return projectGroups.filter((p) => {
      const hay = `${p.projectName} ${p.projectCategory} ${p.projectDescription} ${p.language}`.toLowerCase();
      return hay.includes(q);
    });
  }, [projectGroups, search]);

  const activeProject = useMemo(() => {
    if (!selectedProjectId) return null;
    const decoded = decodeURIComponent(selectedProjectId);
    return projectGroups.find((p) => p.projectId === decoded) || null;
  }, [projectGroups, selectedProjectId]);

  const projectTasksFiltered = useMemo(() => {
    if (!activeProject) return [];
    return filterCandidateAssignments(activeProject.tasks, { status: statusFilter, search });
  }, [activeProject, statusFilter, search]);

  // Fetch live shared capacity snapshots for visible tasks in the active project
  useEffect(() => {
    if (!activeProject || showDevDemoData) return undefined;
    let mounted = true;
    const taskList = activeProject.tasks || [];
    Promise.all(
      taskList.slice(0, 20).map(async (t) => {
        const cap = await fetchAssignmentSharedCapacity(t.id, t).catch(() => null);
        return [t.id, cap];
      })
    ).then((pairs) => {
      if (!mounted) return;
      setCapacityByAssignmentId((prev) => {
        const next = { ...prev };
        for (const [id, cap] of pairs) {
          if (cap) next[id] = cap;
        }
        return next;
      });
    });
    return () => {
      mounted = false;
    };
  }, [activeProject, showDevDemoData]);

  const overallCounts = useMemo(() => {
    const available = assignments.filter((a) =>
      ['Pending', 'Assigned', 'In Progress', 'Revision Requested'].includes(a.status)
    ).length;
    const submitted = assignments.filter((a) => a.status === 'Submitted').length;
    const completed = assignments.filter((a) => a.status === 'Completed').length;
    return {
      projects: projectGroups.length,
      total: assignments.length,
      available,
      submitted,
      completed,
    };
  }, [assignments, projectGroups.length]);

  // ============================================================================
  // STEP 2: PROJECT DETAILS VIEW (Shows Project Instructions + ALL Assigned Tasks Together)
  // ============================================================================
  if (selectedProjectId) {
    if (loading && !activeProject) {
      return (
        <Card className="py-12 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#159BD7]" />
          <p className="mt-2 text-xs font-semibold text-[#64748B]">Loading project details &amp; assigned tasks...</p>
        </Card>
      );
    }

    if (!activeProject) {
      return (
        <Card className="py-12 text-center">
          <h1 className="font-display text-lg font-bold text-[#16324F]">Project Not Found</h1>
          <p className="mt-1.5 text-xs text-[#64748B]">
            This project is not assigned to your account or no longer has active tasks.
          </p>
          <div className="mt-5 flex justify-center">
            <Button size="sm" variant="primary" onClick={() => navigate('/candidate/tasks')}>
              <ArrowLeft className="h-3.5 w-3.5" /> Back to My Assigned Projects
            </Button>
          </div>
        </Card>
      );
    }

    const ow = activeProject.ownershipType;
    const progressPct =
      activeProject.totalTasks > 0
        ? Math.round(((activeProject.submittedTasks + activeProject.completedTasks) / activeProject.totalTasks) * 100)
        : 0;

    return (
      <div className="space-y-5">
        {/* Project Details Hero */}
        <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/candidate/tasks')}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF] transition hover:bg-white/20"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> {t('backToProjects')}
                </button>
                <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                  {OWNERSHIP_TYPE_META[ow]?.shortLabel || 'Recording Project'}
                </Badge>
                <Badge variant="neutral">{activeProject.projectCategory}</Badge>
                <LiveStatusBadge status={syncStatus} />
              </div>
              <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
                {activeProject.projectName}
              </h1>
              {activeProject.projectDescription && (
                <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-200/90">
                  {activeProject.projectDescription}
                </p>
              )}
            </div>

            <div className="shrink-0 rounded-2xl border border-white/20 bg-white/10 px-4 py-2.5 backdrop-blur-md">
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-200">
                Project Progress
              </div>
              <div className="mt-0.5 font-display text-base font-bold text-white">
                {activeProject.completedTasks + activeProject.submittedTasks} / {activeProject.totalTasks} tasks ({progressPct}%)
              </div>
              <div className="mt-1.5 h-1.5 w-36 overflow-hidden rounded-full bg-white/20">
                <div className="h-full rounded-full bg-[#38BDF8]" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          </div>
        </div>

        {/* Project-Level Instructions & General Guidelines */}
        {(activeProject.projectInstructions || activeProject.generalGuidelines) && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[#159BD7]" />
                <h2 className="font-display text-sm font-bold text-[#16324F]">
                  Project-Level Instructions
                </h2>
              </div>
              <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[#475569]">
                {activeProject.projectInstructions || 'Open any task card below to read complete recording instructions.'}
              </p>
            </Card>
            <Card>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#FF8A35]" />
                <h2 className="font-display text-sm font-bold text-[#16324F]">
                  General Recording Guidelines
                </h2>
              </div>
              <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[#475569]">
                {activeProject.generalGuidelines ||
                  'Use steady framing, clear lighting, and clear audio where required. Pause/Resume and unlimited retakes are available before final submission.'}
              </p>
            </Card>
          </div>
        )}

        {/* Filter Bar for Tasks inside Project */}
        <Card>
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap gap-1.5">
              {['ALL', ...DATASET_ASSIGNMENT_STATUSES].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    statusFilter === st
                      ? 'bg-[#159BD7] text-white'
                      : 'border border-[#E5EAF0] bg-white/80 text-[#16324F] hover:border-[#159BD7]'
                  }`}
                >
                  {st === 'ALL' ? `All Tasks (${activeProject.tasks.length})` : st}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tasks in project..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#16324F]"
              />
            </div>
          </div>
        </Card>

        {/* STEP 3: ALL ASSIGNED TASK CARDS TOGETHER */}
        {appealNotice && (
          <div
            role="status"
            className={`rounded-2xl border px-4 py-3 text-xs font-medium ${
              appealNotice.type === 'success'
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            {appealNotice.text}
          </div>
        )}

        {projectTasksFiltered.length === 0 ? (
          <Card className="py-10 text-center text-xs text-[#64748B]">
            {activeProject.tasks.length === 0
              ? 'You have been granted access to this project. Specific recording tasks have not been assigned to you yet — check back soon or review the project guidelines above.'
              : 'No tasks match your current status filter or search query.'}
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {projectTasksFiltered.map((task) => {
              const durMeta = resolveTaskRequiredDuration(task);
              const req = task.recordingRequirements || {};
              const capSnap = capacityByAssignmentId[task.id] || null;
              const isProjCapFull =
                capSnap?.project?.capacityStatus === 'CAPACITY_FULL' ||
                String(task.projectCapacityStatus || '').toUpperCase() === 'CAPACITY_FULL';
              const isTaskCapFull =
                capSnap?.task?.capacityStatus === 'CAPACITY_FULL' ||
                String(task.taskCapacityStatus || '').toUpperCase() === 'CAPACITY_FULL';
              const isCapBlocked = Boolean(isProjCapFull || isTaskCapFull || (capSnap && !capSnap.canRecord));
              const canContinue = Boolean(
                !isCapBlocked &&
                  capSnap?.canRecord &&
                  (capSnap.project?.hasCapacityLimit || capSnap.task?.hasCapacityLimit)
              );
              const isLocked = !canContinue && LOCKED_ASSIGNMENT_STATUSES.includes(task.status);
              const appealState = resolveTaskAppealState(task, appealNowMs);
              const isRejected = appealState.isRejected;
              const isRevision = task.status === 'Revision Requested';
              const displayStatus = isProjCapFull
                ? CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE
                : isTaskCapFull
                  ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE
                  : appealState.isPendingApproval
                    ? 'Pending Approval'
                    : canContinue && Number(capSnap?.candidate?.sessionsCount || task.sessionsCount || 0) > 0
                      ? `In Progress (${capSnap?.candidate?.sessionsCount || task.sessionsCount} session${(capSnap?.candidate?.sessionsCount || task.sessionsCount) === 1 ? '' : 's'})`
                      : task.status === 'Submitted'
                        ? 'Submitted — Awaiting QC'
                        : task.status || 'Assigned';

              return (
                <Card
                  key={task.id}
                  className={`flex flex-col justify-between gap-4 ${
                    isLocked ? 'border-emerald-200/80 bg-white/70' : isRevision ? 'border-orange-300/80' : ''
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-2.5 py-0.5 text-[11px] font-bold text-[#0E76A8]">
                        <Clock className="h-3 w-3" />
                        {durMeta.isConfigured
                          ? formatConfiguredDurationLabel(durMeta.requiredDurationSeconds)
                          : 'Duration Unconfigured'}
                      </span>
                      <Badge autoStatus>{displayStatus}</Badge>
                    </div>

                    <h3 className="mt-2.5 font-display text-sm font-bold text-[#16324F] sm:text-base">
                      {task.taskTitle}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#64748B]">
                      {task.taskDescription || task.taskInstructions}
                    </p>

                    {!durMeta.isConfigured && (
                      <div className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>Required duration not set by Admin yet.</span>
                      </div>
                    )}

                    {(isRevision || isRejected) && task.qcNotes && (
                      <div
                        className={`mt-2.5 rounded-xl border px-3 py-2 text-[11px] ${
                          isRevision
                            ? 'border-orange-200 bg-orange-50 text-orange-950'
                            : 'border-rose-200 bg-rose-50 text-rose-900'
                        }`}
                      >
                        <strong>QC Feedback:</strong> {task.qcNotes}
                      </div>
                    )}

                    {isCapBlocked && (
                      <div className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                        <div className="font-bold">
                          {isProjCapFull
                            ? CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE
                            : CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE}
                        </div>
                        <p className="mt-0.5 leading-relaxed">
                          {isProjCapFull
                            ? CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_BODY
                            : isTaskCapFull
                              ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_BODY
                              : capSnap?.blockMessage || CAPACITY_MESSAGES.INSUFFICIENT_REMAINING_BODY}
                        </p>
                      </div>
                    )}

                    {capSnap && (
                      <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2 text-[10px]">
                        <div>
                          <div className="font-bold text-[#64748B]">Project Left</div>
                          <div className="font-bold text-[#16324F]">
                            {capSnap.project?.hasCapacityLimit
                              ? `${formatCapacityDuration(capSnap.project.remainingCapacitySec ?? 0)} / ${formatCapacityDuration(capSnap.project.totalCapacitySec)}`
                              : 'Unlimited'}
                          </div>
                        </div>
                        <div>
                          <div className="font-bold text-[#64748B]">Task Left</div>
                          <div className="font-bold text-[#16324F]">
                            {capSnap.task?.hasCapacityLimit
                              ? `${formatCapacityDuration(capSnap.task.remainingCapacitySec ?? 0)} / ${formatCapacityDuration(capSnap.task.totalCapacitySec)}`
                              : 'Unlimited'}
                          </div>
                        </div>
                        <div>
                          <div className="font-bold text-emerald-700">Your Total</div>
                          <div className="font-bold text-emerald-800">
                            {formatCapacityDuration(capSnap.candidate?.taskSubmittedDurationSec || task.cumulativeSubmittedDurationSec || 0)}{' '}
                            ({capSnap.candidate?.sessionsCount || task.sessionsCount || 0}s)
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-[#475569]">
                      {Number(task.hourlyRateInr) > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 font-bold text-emerald-800">
                          {formatHourlyRateForCountry(task.hourlyRateInr, candidateCountryCode, fxRates)}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/80 px-2 py-1">
                        <Globe className="h-3 w-3 text-[#159BD7]" /> {task.language || 'English'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/80 px-2 py-1">
                        <Film className="h-3 w-3 text-[#159BD7]" /> {req.resolution || '1080p Full HD'} •{' '}
                        {req.orientation || 'Landscape'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/80 px-2 py-1">
                        <Mic className="h-3 w-3 text-[#FF8A35]" />{' '}
                        {req.audioRequired === false ? 'Audio Optional' : 'Audio Required'}
                      </span>
                      {(task.assignedAtIso || task.assignedAt) && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/80 px-2 py-1">
                          <Calendar className="h-3 w-3 text-[#159BD7]" /> Assigned{' '}
                          {(() => {
                            const raw = task.assignedAtIso || task.assignedAt;
                            const d =
                              typeof raw === 'string'
                                ? new Date(raw)
                                : raw?.toDate
                                  ? raw.toDate()
                                  : null;
                            return d && !Number.isNaN(d.getTime())
                              ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                              : String(raw).slice(0, 10);
                          })()}
                        </span>
                      )}
                      {task.deadline && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white/80 px-2 py-1">
                          <Calendar className="h-3 w-3 text-[#64748B]" /> Due {task.deadline}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-3">
                    {isCapBlocked ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                          <Lock className="h-3.5 w-3.5" />
                          {isProjCapFull
                            ? CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE
                            : CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE}
                        </span>
                        <Button size="sm" variant="outline" disabled>
                          <Lock className="h-3.5 w-3.5" /> Capacity Completed
                        </Button>
                      </>
                    ) : isLocked ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                          <Lock className="h-3.5 w-3.5" />
                          {task.status === 'Completed'
                            ? 'Approved & Completed'
                            : 'Submitted — Awaiting QC'}
                        </span>
                        <Button size="sm" variant="outline" disabled>
                          <Lock className="h-3.5 w-3.5" /> Recording Locked
                        </Button>
                      </>
                    ) : isRejected ? (
                      <>
                        {appealState.isPendingApproval ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                            <Clock className="h-3.5 w-3.5" />
                            Pending Approval ({formatAppealRemainingLabel(appealState.remainingMs)} left)
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-rose-700">
                            {appealState.isAppealExpired
                              ? 'Rejected (Appeal Closed)'
                              : 'Submission Rejected'}
                          </span>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {appealState.canAppeal && (
                            <Button
                              size="sm"
                              variant="cta"
                              disabled={appealingTaskId === task.id}
                              onClick={() => handleTaskAppeal(task)}
                            >
                              {appealingTaskId === task.id ? 'Submitting...' : 'Appeal'}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => navigate(`/candidate/tasks/${encodeURIComponent(task.id)}`)}
                          >
                            View Details
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <span className="text-[11px] font-medium text-[#64748B]">
                          {isRevision
                            ? 'Revision unlocked — review feedback & re-record'
                            : 'Review instructions & check device to record'}
                        </span>
                        <Button
                          size="sm"
                          variant={isRevision ? 'cta' : 'primary'}
                          onClick={() => navigate(`/candidate/tasks/${encodeURIComponent(task.id)}`)}
                        >
                          <Video className="h-3.5 w-3.5" />{' '}
                          {isRevision ? 'Open Revision Instructions' : 'Open Task & Instructions'}
                        </Button>
                      </>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // STEP 1: CANDIDATE ASSIGNED PROJECTS LIST
  // ============================================================================
  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
                <FolderKanban className="h-3.5 w-3.5 text-[#38BDF8]" /> {t('tasksHeroBadge')}
              </span>
              <LiveStatusBadge status={syncStatus} />
            </div>
            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              {t('tasksProjectsHeading')}
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
              {t('tasksProjectsSubtitle')}
            </p>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiCard label={t('totalAssigned')} value={String(overallCounts.projects)} subtitle={`${overallCounts.total} tasks`} tone="navy" icon={FolderKanban} />
        <KpiCard label={t('availableTasks')} value={String(overallCounts.available)} subtitle={t('inProgress')} tone="orange" icon={PlayCircle} />
        <KpiCard label={t('submittedTasks')} value={String(overallCounts.submitted)} subtitle="QC" tone="sky" icon={Clock} />
        <KpiCard label={t('completedTasks')} value={String(overallCounts.completed)} subtitle="QC" tone="sky" icon={CheckCircle2} />
      </div>

      {/* Search Projects */}
      <Card>
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="text-xs font-semibold text-[#16324F]">
            Showing {filteredProjects.length} assigned project{filteredProjects.length === 1 ? '' : 's'}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search project, category, language..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#16324F]"
            />
          </div>
        </div>
      </Card>

      {/* Project Cards Grid */}
      {loading ? (
        <Card className="py-12 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#159BD7]" />
          <p className="mt-2 text-xs font-semibold text-[#64748B]">Loading your assigned projects...</p>
        </Card>
      ) : filteredProjects.length === 0 ? (
        <Card className="py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
            <Sparkles className="h-6 w-6" />
          </div>
          <h2 className="mt-4 font-display text-base font-bold text-[#16324F]">
            {projectGroups.length === 0 ? t('noProjectsAssigned') : 'No Matching Projects'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-[#64748B]">
            {projectGroups.length === 0
              ? t('noProjectsAssignedDesc')
              : 'Try clearing your search filter.'}
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredProjects.map((proj) => {
            const ow = proj.ownershipType;
            const doneOrSub = proj.submittedTasks + proj.completedTasks;
            const pct = proj.totalTasks > 0 ? Math.round((doneOrSub / proj.totalTasks) * 100) : 0;

            return (
              <Card
                key={proj.projectId}
                className="group flex flex-col justify-between gap-4 transition-all hover:border-[#159BD7]/50"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                        {OWNERSHIP_TYPE_META[ow]?.shortLabel || 'Recording Project'}
                      </Badge>
                      <Badge variant="neutral">{proj.projectCategory}</Badge>
                      {proj.totalTasks === 0 && (
                        <Badge variant="sky">Project Access Granted</Badge>
                      )}
                    </div>
                    <Badge variant={proj.projectStatus === 'ACTIVE' ? 'success' : 'warning'}>
                      {proj.projectStatus}
                    </Badge>
                  </div>

                  <h2 className="mt-3 font-display text-base font-bold text-[#16324F] group-hover:text-[#0E76A8]">
                    {proj.projectName}
                  </h2>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#64748B]">
                    {proj.projectDescription || proj.projectInstructions || 'Open this project to view project-level guidelines and all assigned tasks.'}
                  </p>

                  {/* Project Task Breakdown */}
                  <div className="mt-3.5 grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-xl border border-slate-200/75 bg-white/80 p-2">
                      <div className="text-[10px] font-semibold text-[#64748B]">Total</div>
                      <div className="font-display text-sm font-bold text-[#16324F]">{proj.totalTasks}</div>
                    </div>
                    <div className="rounded-xl border border-[#FF8A35]/25 bg-[#FFF5EC]/75 p-2">
                      <div className="text-[10px] font-semibold text-[#C85A0E]">Available</div>
                      <div className="font-display text-sm font-bold text-[#C85A0E]">{proj.availableTasks}</div>
                    </div>
                    <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/75 p-2">
                      <div className="text-[10px] font-semibold text-[#0E76A8]">Submitted</div>
                      <div className="font-display text-sm font-bold text-[#0E76A8]">{proj.submittedTasks}</div>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-2">
                      <div className="text-[10px] font-semibold text-emerald-700">Completed</div>
                      <div className="font-display text-sm font-bold text-emerald-700">{proj.completedTasks}</div>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/75">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#159BD7] to-[#FF8A35]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-bold text-[#16324F]">{pct}%</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                    <Globe className="h-3.5 w-3.5 text-[#159BD7]" /> {proj.language}
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => navigate(`/candidate/tasks/project/${encodeURIComponent(proj.projectId)}`)}
                  >
                    Open Project &amp; Tasks <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
