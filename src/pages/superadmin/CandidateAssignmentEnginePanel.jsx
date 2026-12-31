import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bot,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Edit3,
  Eye,
  FileText,
  Filter,
  FolderKanban,
  History,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import EligibilityRuleBuilder from '../../components/admin/EligibilityRuleBuilder';
import { FormCheckbox, FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  ASSIGNMENT_PRIORITIES,
  DISTRIBUTION_METHODS,
  controlAssignmentBatch,
  executeCandidateAssignment,
  fetchAssignmentEngineOverview,
  fetchPaginatedEngineCandidates,
  manageExistingAssignment,
  manageExistingProjectAssignment,
  previewCandidateAssignment,
  processAssignmentBatchChunk,
  runAutomationRuleNow,
  saveAutomationRule,
  saveReusableRuleTemplate,
  toggleAutomationRuleStatus,
  toggleRuleTemplateActive,
} from '../../services/assignmentEngineService';

const EMPTY_RULE_SET = { groupCombinator: 'AND', groups: [] };

const ENGINE_VIEWS = [
  { id: 'overview', label: 'Dashboard', icon: Layers },
  { id: 'project-assignment', label: 'Project Assignment', icon: FolderKanban },
  { id: 'task-assignment', label: 'Task Assignment', icon: ClipboardList },
  { id: 'automation', label: 'Auto Rules', icon: Bot },
  { id: 'rule-based', label: 'Rule-Based', icon: Filter },
  { id: 'manual-bulk', label: 'Manual / Bulk', icon: Users },
  { id: 'queue', label: 'Queue', icon: SlidersHorizontal },
  { id: 'history', label: 'History', icon: History },
  { id: 'logs', label: 'Logs', icon: FileText },
];

function fmtDate(val) {
  if (!val) return '—';
  const str = typeof val === 'string' ? val : val?.toDate ? val.toDate().toISOString() : '';
  if (!str) return '—';
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str.slice(0, 16);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function batchBadgeVariant(status) {
  if (status === 'COMPLETED') return 'success';
  if (status === 'PROCESSING' || status === 'PENDING') return 'sky';
  if (status === 'PAUSED' || status === 'PARTIALLY_COMPLETED' || status === 'PARTIAL_SHORTAGE') return 'warning';
  if (status === 'FAILED' || status === 'CANCELLED') return 'danger';
  return 'neutral';
}

export default function CandidateAssignmentEnginePanel({
  candidates = [],
  initialView = 'overview',
  initialProjectId = '',
  initialTaskId = '',
  navigationNonce = 0,
  onNotify,
}) {
  const [subTab, setSubTab] = useState(
    ENGINE_VIEWS.some((v) => v.id === initialView) ? initialView : 'overview'
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [overview, setOverview] = useState({
    actorScope: null,
    kpis: {
      totalCandidates: 0,
      eligibleCandidates: 0,
      assignedCandidates: 0,
      availableCandidates: 0,
      workingOnOtherProjectsCount: 0,
      totalProjects: 0,
      totalTasks: 0,
      totalProjectAssignments: 0,
      totalAssignments: 0,
      activeAssignments: 0,
      pendingAssignments: 0,
      pendingQueueBatchesCount: 0,
      failedAssignmentsCount: 0,
      reusableRulesCount: 0,
      activeAutomationRules: 0,
      totalRuns: 0,
    },
    projects: [],
    tasks: [],
    projectAssignments: [],
    assignments: [],
    ruleTemplates: [],
    automationRules: [],
    runs: [],
    logs: [],
  });

  // =========================================================================
  // Shared Assignment Builder State (Project vs Task Scope, Rules, Controls)
  // =========================================================================
  const [targetScope, setTargetScope] = useState('TASK'); // PROJECT | TASK
  const [assignMode, setAssignMode] = useState('RULE_BASED'); // AUTOMATIC | RULE_BASED | MANUAL
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState([]);
  const [taskOrderConfig, setTaskOrderConfig] = useState([]); // [{ taskId, priority, maxCandidates }]
  const [projectRuleTemplateId, setProjectRuleTemplateId] = useState('');
  const [taskRuleTemplateId, setTaskRuleTemplateId] = useState('');
  const [projectRuleSet, setProjectRuleSet] = useState(EMPTY_RULE_SET);
  const [taskRuleSet, setTaskRuleSet] = useState(EMPTY_RULE_SET);
  const [controls, setControls] = useState({
    targetCount: '',
    maxCandidatesPerProject: '',
    maxCandidatesPerTask: '',
    maxActiveProjectsPerCandidate: '',
    maxActiveTasksPerCandidate: '',
    priority: 'LEAST_LOADED',
    distributionMethod: 'WORKLOAD_BASED',
    singleTaskRoundRobin: false,
    allowReassignRejected: false,
  });
  const [deadline, setDeadline] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [autoRuleName, setAutoRuleName] = useState('');

  // =========================================================================
  // Scalable Server-Side Paginated Bulk Manual Selection State
  // =========================================================================
  const [bulkFilters, setBulkFilters] = useState({
    search: '',
    countryCode: '',
    state: '',
    city: '',
    deviceType: '',
    language: '',
    status: '',
    eligibilityFilter: 'all',
  });
  const [bulkPage, setBulkPage] = useState(1);
  const [bulkPageSize, setBulkPageSize] = useState(25);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [bulkData, setBulkData] = useState({
    items: [],
    pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
    counts: {
      matchedTotal: 0,
      eligibleTotal: 0,
      alreadyAssignedTotal: 0,
      unavailableTotal: 0,
      workingOnOtherProjectsTotal: 0,
    },
  });
  // Persistent cross-page multi-selection + "Select All Eligible" with exclusions
  const [manualSelectedUids, setManualSelectedUids] = useState([]);
  const [selectAllEligible, setSelectAllEligible] = useState(false);
  const [excludedCandidateUids, setExcludedCandidateUids] = useState([]);
  const bulkReqSeq = useRef(0);

  // =========================================================================
  // Preview, Chunked Execution Progress, Rule Modal, Queue & Filters
  // =========================================================================
  const [previewBusy, setPreviewBusy] = useState(false);
  const [executeBusy, setExecuteBusy] = useState(false);
  const [previewResult, setPreviewResult] = useState(null);
  const [previewSelectedUids, setPreviewSelectedUids] = useState([]);
  const [previewExcludedSearch, setPreviewExcludedSearch] = useState('');
  const [activeChunkProgress, setActiveChunkProgress] = useState(null);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState({
    id: '',
    name: '',
    description: '',
    scope: 'REUSABLE',
    projectId: '',
    ruleSet: EMPTY_RULE_SET,
    isBuiltIn: false,
  });
  const [ruleBusy, setRuleBusy] = useState(false);

  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatusFilter, setQueueStatusFilter] = useState('ALL');
  const [queueActionBusyId, setQueueActionBusyId] = useState('');
  const [batchBusyId, setBatchBusyId] = useState('');
  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignCandidateUid, setReassignCandidateUid] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const [historySearch, setHistorySearch] = useState('');
  const [logSearch, setLogSearch] = useState('');
  const [projectAccessSearch, setProjectAccessSearch] = useState('');

  const notify = useCallback(
    (type, text) => {
      if (typeof onNotify === 'function') {
        onNotify(type, text);
      }
    },
    [onNotify]
  );

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await fetchAssignmentEngineOverview();
      setOverview((prev) => ({
        ...prev,
        ...res,
        kpis: { ...prev.kpis, ...(res.kpis || {}) },
      }));
      if (!selectedProjectId && Array.isArray(res.projects) && res.projects.length > 0) {
        const activeProj = res.projects.find((p) => p.status === 'ACTIVE') || res.projects[0];
        if (activeProj?.id) setSelectedProjectId(activeProj.id);
      }
    } catch (err) {
      setError(err?.message || 'Unable to load Assignment Engine overview.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Synchronize view mode defaults cleanly when switching between the 8 views
  const switchView = useCallback((nextView) => {
    setSubTab(nextView);
    setPreviewResult(null);
    if (nextView === 'project-assignment') {
      setTargetScope('PROJECT');
      setAssignMode('RULE_BASED');
    } else if (nextView === 'task-assignment') {
      setTargetScope('TASK');
      setAssignMode('RULE_BASED');
    } else if (nextView === 'rule-based') {
      setAssignMode('RULE_BASED');
    } else if (nextView === 'manual-bulk') {
      setAssignMode('MANUAL');
    }
  }, []);

  // Honor deep-link navigation from DatasetProjectsTasksPanel ("Advanced Assignment", "Bulk Manual", "Rule-Based", "Automatic")
  const pendingInitialTaskRef = useRef('');
  useEffect(() => {
    const validView = ENGINE_VIEWS.some((v) => v.id === initialView) ? initialView : 'overview';
    if (navigationNonce > 0 || initialView !== 'overview' || initialProjectId) {
      switchView(validView);
      if (initialProjectId) {
        setSelectedProjectId(initialProjectId);
      }
      if (initialTaskId) {
        pendingInitialTaskRef.current = initialTaskId;
      }
    }
  }, [initialView, initialProjectId, initialTaskId, navigationNonce, switchView]);

  const projectTasks = useMemo(
    () => (overview.tasks || []).filter((t) => String(t.projectId || '').trim() === String(selectedProjectId || '').trim()),
    [overview.tasks, selectedProjectId]
  );

  const selectedProjectObj = useMemo(
    () => (overview.projects || []).find((p) => p.id === selectedProjectId) || null,
    [overview.projects, selectedProjectId]
  );

  // Sync selected tasks and taskOrderConfig when project changes (preserving deep-linked taskId if present)
  useEffect(() => {
    const deepTaskId = pendingInitialTaskRef.current;
    const hasDeepTask = deepTaskId && projectTasks.some((t) => t.id === deepTaskId);
    let nextIds;
    if (hasDeepTask) {
      nextIds = [deepTaskId];
      pendingInitialTaskRef.current = '';
    } else {
      const activeIds = projectTasks.filter((t) => t.status === 'ACTIVE').map((t) => t.id);
      nextIds = activeIds.length > 0 ? activeIds : projectTasks.map((t) => t.id);
    }
    setSelectedTaskIds(nextIds);
    setTaskOrderConfig(
      nextIds.map((taskId, idx) => ({ taskId, priority: idx + 1, maxCandidates: '' }))
    );
    setPreviewResult(null);
  }, [selectedProjectId, projectTasks]);

  const toggleTaskSelection = (taskId) => {
    setSelectedTaskIds((prev) => {
      const exists = prev.includes(taskId);
      const next = exists ? prev.filter((id) => id !== taskId) : [...prev, taskId];
      setTaskOrderConfig((prevCfg) => {
        if (exists) return prevCfg.filter((c) => c.taskId !== taskId);
        return [...prevCfg, { taskId, priority: prevCfg.length + 1, maxCandidates: '' }];
      });
      return next;
    });
    setPreviewResult(null);
  };

  const moveTaskPriority = (taskId, direction) => {
    setTaskOrderConfig((prev) => {
      const idx = prev.findIndex((c) => c.taskId === taskId);
      if (idx < 0) return prev;
      const targetIdx = idx + direction;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next.map((item, i) => ({ ...item, priority: i + 1 }));
    });
  };

  const updateTaskMaxCandidates = (taskId, value) => {
    setTaskOrderConfig((prev) =>
      prev.map((c) => (c.taskId === taskId ? { ...c, maxCandidates: value } : c))
    );
  };

  // =========================================================================
  // Server-Side Paginated Candidate Loader for Manual / Bulk View
  // =========================================================================
  const loadBulkCandidates = useCallback(async () => {
    const seq = ++bulkReqSeq.current;
    setBulkLoading(true);
    setBulkError('');
    try {
      const res = await fetchPaginatedEngineCandidates({
        page: bulkPage,
        pageSize: bulkPageSize,
        projectId: selectedProjectId,
        taskId: targetScope === 'TASK' && selectedTaskIds.length === 1 ? selectedTaskIds[0] : '',
        targetScope,
        ...bulkFilters,
        maxActiveProjectsPerCandidate: Number(controls.maxActiveProjectsPerCandidate || 0),
        maxActiveTasksPerCandidate: Number(controls.maxActiveTasksPerCandidate || 0),
        allowReassignRejected: Boolean(controls.allowReassignRejected),
      });
      if (seq === bulkReqSeq.current) {
        setBulkData({
          items: res.items || [],
          pagination: res.pagination || { page: 1, pageSize: bulkPageSize, total: 0, totalPages: 1 },
          counts: res.counts || {
            matchedTotal: 0,
            eligibleTotal: 0,
            alreadyAssignedTotal: 0,
            unavailableTotal: 0,
            workingOnOtherProjectsTotal: 0,
          },
        });
      }
    } catch (err) {
      if (seq === bulkReqSeq.current) {
        setBulkError(err?.message || 'Unable to load candidates from directory.');
      }
    } finally {
      if (seq === bulkReqSeq.current) {
        setBulkLoading(false);
      }
    }
  }, [
    bulkPage,
    bulkPageSize,
    bulkFilters,
    selectedProjectId,
    selectedTaskIds,
    targetScope,
    controls.maxActiveProjectsPerCandidate,
    controls.maxActiveTasksPerCandidate,
    controls.allowReassignRejected,
  ]);

  useEffect(() => {
    if (subTab !== 'manual-bulk') return undefined;
    const timer = window.setTimeout(() => {
      loadBulkCandidates();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [subTab, loadBulkCandidates]);

  const isCandidateChecked = useCallback(
    (uid) => {
      if (selectAllEligible) return !excludedCandidateUids.includes(uid);
      return manualSelectedUids.includes(uid);
    },
    [selectAllEligible, excludedCandidateUids, manualSelectedUids]
  );

  const toggleBulkCandidate = (uid) => {
    if (selectAllEligible) {
      setExcludedCandidateUids((prev) =>
        prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
      );
    } else {
      setManualSelectedUids((prev) =>
        prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
      );
    }
    setPreviewResult(null);
  };

  const selectAllOnCurrentPage = () => {
    const eligiblePageUids = bulkData.items
      .filter((c) => c.availabilityState === 'ELIGIBLE')
      .map((c) => c.uid);
    if (selectAllEligible) {
      setExcludedCandidateUids((prev) => prev.filter((uid) => !eligiblePageUids.includes(uid)));
    } else {
      setManualSelectedUids((prev) => Array.from(new Set([...prev, ...eligiblePageUids])));
    }
    setPreviewResult(null);
  };

  const deselectCurrentPage = () => {
    const pageUids = bulkData.items.map((c) => c.uid);
    if (selectAllEligible) {
      setExcludedCandidateUids((prev) => Array.from(new Set([...prev, ...pageUids])));
    } else {
      setManualSelectedUids((prev) => prev.filter((uid) => !pageUids.includes(uid)));
    }
    setPreviewResult(null);
  };

  const effectiveManualSelectedCount = useMemo(() => {
    if (selectAllEligible) {
      return Math.max(0, Number(bulkData.counts.eligibleTotal || 0) - excludedCandidateUids.length);
    }
    return manualSelectedUids.length;
  }, [selectAllEligible, bulkData.counts.eligibleTotal, excludedCandidateUids.length, manualSelectedUids.length]);

  const activeRuleTemplates = useMemo(
    () => (overview.ruleTemplates || []).filter((r) => r.active !== false),
    [overview.ruleTemplates]
  );

  const buildRequestPayload = (overrideMode = null) => {
    const modeToUse = overrideMode || assignMode;
    return {
      mode: modeToUse,
      targetScope,
      projectId: selectedProjectId,
      taskIds: targetScope === 'PROJECT' ? [] : selectedTaskIds,
      taskOrderConfig:
        targetScope === 'PROJECT'
          ? []
          : taskOrderConfig.map((c, idx) => ({
              taskId: c.taskId,
              priority: idx + 1,
              maxCandidates: Number(c.maxCandidates || 0),
            })),
      projectRuleTemplateId,
      taskRuleTemplateId: targetScope === 'PROJECT' ? '' : taskRuleTemplateId,
      projectRuleSet: projectRuleTemplateId ? null : projectRuleSet,
      taskRuleSet: targetScope === 'PROJECT' || taskRuleTemplateId ? null : taskRuleSet,
      manualCandidateUids: modeToUse === 'MANUAL' && !selectAllEligible ? manualSelectedUids : [],
      selectAllEligible: modeToUse === 'MANUAL' ? selectAllEligible : false,
      excludedCandidateUids: modeToUse === 'MANUAL' ? excludedCandidateUids : [],
      manualFilters: modeToUse === 'MANUAL' && selectAllEligible ? bulkFilters : null,
      controls: {
        targetCount: Number(controls.targetCount || 0),
        maxCandidatesPerProject: Number(controls.maxCandidatesPerProject || 0),
        maxCandidatesPerTask: Number(controls.maxCandidatesPerTask || 0),
        maxActiveProjectsPerCandidate: Number(controls.maxActiveProjectsPerCandidate || 0),
        maxActiveTasksPerCandidate: Number(controls.maxActiveTasksPerCandidate || 0),
        priority: controls.priority,
        distributionMethod: controls.distributionMethod,
        singleTaskRoundRobin: Boolean(controls.singleTaskRoundRobin),
        allowReassignRejected: Boolean(controls.allowReassignRejected),
      },
      deadline,
      adminNotes,
      batchChunkSize: 50,
    };
  };

  const handlePreview = async () => {
    if (!selectedProjectId) {
      setError('Select a project first.');
      return;
    }
    if (targetScope === 'TASK' && selectedTaskIds.length === 0) {
      setError('Select at least one recording task (or switch to Project Assignment).');
      return;
    }
    if (assignMode === 'MANUAL' && !selectAllEligible && manualSelectedUids.length === 0) {
      setError('Select at least one candidate or click "Select All Eligible" before previewing.');
      return;
    }

    setPreviewBusy(true);
    setError('');
    try {
      const res = await previewCandidateAssignment(buildRequestPayload());
      setPreviewResult(res);
      setPreviewSelectedUids((res.selectedCandidates || []).map((c) => c.uid));
    } catch (err) {
      setError(err?.message || 'Unable to generate eligibility preview.');
      setPreviewResult(null);
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleExecuteAssignment = async () => {
    if (!previewResult) {
      await handlePreview();
      return;
    }
    const useRestrictSubset =
      !previewResult.selectedCandidatesTruncated &&
      previewSelectedUids.length > 0 &&
      previewSelectedUids.length < (previewResult.selectedCandidates || []).length;

    if (!previewResult.selectedCandidatesTruncated && previewSelectedUids.length === 0) {
      setError('No candidates are checked for assignment.');
      return;
    }

    setExecuteBusy(true);
    setError('');
    setActiveChunkProgress(null);
    try {
      const payload = {
        ...buildRequestPayload(),
        ...(useRestrictSubset ? { restrictToCandidateUids: previewSelectedUids } : {}),
      };
      let res = await executeCandidateAssignment(payload);
      let currentRun = res.run;
      let hasMore = Boolean(res.hasMoreChunks);

      // Drive resumable server-side chunked processing smoothly without freezing the browser
      while (hasMore && currentRun?.runId && currentRun?.status === 'PROCESSING') {
        setActiveChunkProgress({
          runId: currentRun.runId,
          processed: Number(currentRun.processedCount || 0),
          total: Number(currentRun.totalPlannedCount || 0),
          created: Number(currentRun.assignedAssignmentsCount || 0),
          failed: Number(currentRun.failedCount || 0),
          status: currentRun.status,
        });
        const nextChunk = await processAssignmentBatchChunk(currentRun.runId);
        currentRun = nextChunk.run;
        hasMore = Boolean(nextChunk.hasMoreChunks);
      }

      setActiveChunkProgress(null);
      const createdCount = Number(currentRun?.assignedAssignmentsCount || res.summary?.assignedAssignmentsCount || 0);
      const candCount = Number(currentRun?.assignedCandidatesCount || res.summary?.assignedCandidatesCount || 0);
      const failedCount = Number(currentRun?.failedCount || 0);
      const shortage = Number(currentRun?.shortage || 0);

      notify(
        failedCount > 0 ? 'warning' : 'success',
        `Assigned ${createdCount} ${targetScope.toLowerCase()} record(s) across ${candCount} candidate(s)${
          failedCount > 0 ? ` (${failedCount} failed — retryable from Queue)` : ''
        }${shortage > 0 ? ` • Target shortage: ${shortage}` : ''}.`
      );
      setPreviewResult(null);
      setManualSelectedUids([]);
      setSelectAllEligible(false);
      setExcludedCandidateUids([]);
      await loadOverview({ silent: true });
      if (subTab === 'manual-bulk') await loadBulkCandidates();
    } catch (err) {
      setError(err?.message || 'Assignment execution failed.');
    } finally {
      setExecuteBusy(false);
    }
  };

  const handleSaveAsAutomationRule = async () => {
    const cleanName = autoRuleName.trim();
    if (cleanName.length < 2) {
      setError('Enter an Automatic Assignment Rule name (at least 2 characters).');
      return;
    }
    if (!selectedProjectId || (targetScope === 'TASK' && selectedTaskIds.length === 0)) {
      setError(
        targetScope === 'PROJECT'
          ? 'Select a project before saving an automatic rule.'
          : 'Select a project and at least one task before saving an automatic rule.'
      );
      return;
    }
    setExecuteBusy(true);
    setError('');
    try {
      await saveAutomationRule({
        name: cleanName,
        targetScope,
        projectId: selectedProjectId,
        taskIds: targetScope === 'PROJECT' ? [] : selectedTaskIds,
        taskOrderConfig:
          targetScope === 'PROJECT'
            ? []
            : taskOrderConfig.map((c, idx) => ({
                taskId: c.taskId,
                priority: idx + 1,
                maxCandidates: Number(c.maxCandidates || 0),
              })),
        projectRuleTemplateId,
        taskRuleTemplateId: targetScope === 'PROJECT' ? '' : taskRuleTemplateId,
        projectRuleSet: projectRuleTemplateId ? null : projectRuleSet,
        taskRuleSet: targetScope === 'PROJECT' || taskRuleTemplateId ? null : taskRuleSet,
        controls: {
          targetCount: Number(controls.targetCount || 0),
          maxCandidatesPerProject: Number(controls.maxCandidatesPerProject || 0),
          maxCandidatesPerTask: Number(controls.maxCandidatesPerTask || 0),
          maxActiveProjectsPerCandidate: Number(controls.maxActiveProjectsPerCandidate || 0),
          maxActiveTasksPerCandidate: Number(controls.maxActiveTasksPerCandidate || 0),
          priority: controls.priority,
          distributionMethod: controls.distributionMethod,
          allowReassignRejected: Boolean(controls.allowReassignRejected),
        },
        deadline,
        adminNotes,
        status: 'ACTIVE',
      });
      notify('success', `Automatic ${targetScope.toLowerCase()} rule "${cleanName}" saved & activated.`);
      setAutoRuleName('');
      await loadOverview({ silent: true });
      setSubTab('automation');
    } catch (err) {
      setError(err?.message || 'Unable to save automatic assignment rule.');
    } finally {
      setExecuteBusy(false);
    }
  };

  // =========================================================================
  // Rule Template Library Actions
  // =========================================================================
  const openCreateRuleModal = () => {
    setRuleForm({
      id: '',
      name: '',
      description: '',
      scope: 'REUSABLE',
      projectId: selectedProjectId || '',
      ruleSet: {
        groupCombinator: 'AND',
        groups: [
          {
            id: `g_${Date.now()}`,
            combinator: 'AND',
            conditions: [{ id: `c_${Date.now()}`, field: 'deviceType', operator: 'eq', value: 'Android' }],
          },
        ],
      },
      isBuiltIn: false,
    });
    setRuleModalOpen(true);
  };

  const openEditOrDuplicateRule = (tpl, duplicate = false) => {
    setRuleForm({
      id: duplicate || tpl.isBuiltIn ? '' : tpl.id,
      name: duplicate || tpl.isBuiltIn ? `${tpl.name} (Copy)` : tpl.name,
      description: tpl.description || '',
      scope: tpl.scope || 'REUSABLE',
      projectId: tpl.projectId || selectedProjectId || '',
      ruleSet: JSON.parse(JSON.stringify(tpl.ruleSet || EMPTY_RULE_SET)),
      isBuiltIn: false,
    });
    setRuleModalOpen(true);
  };

  const handleSaveRuleTemplate = async (e) => {
    e.preventDefault();
    setRuleBusy(true);
    setError('');
    try {
      await saveReusableRuleTemplate(ruleForm);
      notify('success', `Eligibility rule "${ruleForm.name}" saved.`);
      setRuleModalOpen(false);
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || 'Failed to save eligibility rule.');
    } finally {
      setRuleBusy(false);
    }
  };

  const handleToggleRuleActive = async (tpl) => {
    setError('');
    try {
      await toggleRuleTemplateActive(tpl.id, tpl.active === false);
      notify('success', `Rule "${tpl.name}" ${tpl.active === false ? 'activated' : 'deactivated'}.`);
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to update rule status.');
    }
  };

  // =========================================================================
  // Automation & Batch Queue Actions
  // =========================================================================
  const handleToggleAutoRule = async (rule, nextStatus) => {
    setQueueActionBusyId(rule.id);
    setError('');
    try {
      await toggleAutomationRuleStatus(rule.id, nextStatus);
      notify('success', `Automatic rule "${rule.name}" set to ${nextStatus}.`);
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to update automatic rule.');
    } finally {
      setQueueActionBusyId('');
    }
  };

  const handleRunAutoRuleNow = async (rule) => {
    setQueueActionBusyId(rule.id);
    setError('');
    try {
      const res = await runAutomationRuleNow(rule);
      notify(
        'success',
        `Ran "${rule.name}": ${res.summary?.assignedAssignmentsCount || 0} created across ${
          res.summary?.assignedCandidatesCount || 0
        } candidate(s).`
      );
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to execute automatic rule.');
    } finally {
      setQueueActionBusyId('');
    }
  };

  const handleBatchControl = async (run, action) => {
    setBatchBusyId(run.runId || run.id);
    setError('');
    try {
      if (action === 'process-chunk') {
        const res = await processAssignmentBatchChunk(run.runId || run.id);
        notify(
          'success',
          `Processed chunk (${res.chunkResult?.created || 0} created, ${
            res.run?.remainingCount || 0
          } remaining).`
        );
      } else {
        await controlAssignmentBatch(run.runId || run.id, action);
        notify('success', `Batch ${run.runId || run.id}: action "${action}" applied.`);
      }
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || `Unable to ${action} batch.`);
    } finally {
      setBatchBusyId('');
    }
  };

  // =========================================================================
  // Active Task & Project Assignment Queue Actions
  // =========================================================================
  const handleQueueAction = async (assignment, action) => {
    setQueueActionBusyId(assignment.id);
    setError('');
    try {
      await manageExistingAssignment(assignment.id, { action });
      notify('success', `Task assignment ${action} completed for ${assignment.candidateName}.`);
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || `Failed to ${action} assignment.`);
    } finally {
      setQueueActionBusyId('');
    }
  };

  const handleProjectAccessAction = async (pa, action) => {
    setQueueActionBusyId(pa.id);
    setError('');
    try {
      await manageExistingProjectAssignment(pa.id, { action });
      notify('success', `Project access ${action} completed for ${pa.candidateName}.`);
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || `Failed to ${action} project assignment.`);
    } finally {
      setQueueActionBusyId('');
    }
  };

  const handleConfirmReassign = async (e) => {
    e.preventDefault();
    if (!reassignTarget || !reassignCandidateUid) return;
    setQueueActionBusyId(reassignTarget.id);
    setError('');
    try {
      await manageExistingAssignment(reassignTarget.id, {
        action: 'reassign',
        newCandidateUid: reassignCandidateUid,
        reason: reassignReason,
      });
      notify('success', `Reassigned "${reassignTarget.taskTitle}" successfully.`);
      setReassignTarget(null);
      setReassignCandidateUid('');
      setReassignReason('');
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err?.message || 'Reassignment failed.');
    } finally {
      setQueueActionBusyId('');
    }
  };

  // Filtered Views
  const filteredQueueAssignments = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return (overview.assignments || []).filter((a) => {
      if (queueStatusFilter !== 'ALL' && a.status !== queueStatusFilter) return false;
      if (!q) return true;
      return `${a.candidateName} ${a.candidateId} ${a.projectName} ${a.taskTitle} ${a.status}`
        .toLowerCase()
        .includes(q);
    });
  }, [overview.assignments, queueSearch, queueStatusFilter]);

  const filteredProjectAssignments = useMemo(() => {
    const q = projectAccessSearch.trim().toLowerCase();
    return (overview.projectAssignments || []).filter((pa) => {
      if (selectedProjectId && subTab === 'project-assignment' && pa.projectId !== selectedProjectId) {
        return false;
      }
      if (!q) return true;
      return `${pa.candidateName} ${pa.candidateId} ${pa.projectName} ${pa.status}`
        .toLowerCase()
        .includes(q);
    });
  }, [overview.projectAssignments, projectAccessSearch, selectedProjectId, subTab]);

  const filteredRuns = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return overview.runs || [];
    return (overview.runs || []).filter((r) =>
      `${r.runId} ${r.projectName} ${r.mode} ${r.targetScope} ${r.status} ${r.actorEmail}`
        .toLowerCase()
        .includes(q)
    );
  }, [overview.runs, historySearch]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return overview.logs || [];
    return (overview.logs || []).filter((l) =>
      `${l.action} ${l.summary} ${l.actorEmail} ${l.targetId}`
        .toLowerCase()
        .includes(q)
    );
  }, [overview.logs, logSearch]);

  const activeQueueBatches = useMemo(
    () =>
      (overview.runs || []).filter((r) =>
        ['PENDING', 'PROCESSING', 'PAUSED', 'PARTIALLY_COMPLETED', 'FAILED'].includes(r.status)
      ),
    [overview.runs]
  );

  // =========================================================================
  // Reusable Assignment Preview & Confirm Card
  // =========================================================================
  const renderPreviewSection = () => {
    if (!previewResult) return null;
    const s = previewResult.summary || {};
    const taskCaps = Object.values(s.taskCapacityRemainingByTaskId || {});
    const filteredExcluded = (previewResult.excludedCandidates || []).filter((c) => {
      if (!previewExcludedSearch.trim()) return true;
      return `${c.fullName} ${c.candidateId} ${(c.exclusionReasons || []).join(' ')}`
        .toLowerCase()
        .includes(previewExcludedSearch.trim().toLowerCase());
    });

    return (
      <Card className="border-sky-200 bg-sky-50/30">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-sm font-bold text-[#16324F]">
                Live Eligibility &amp; Capacity Preview — {previewResult.project?.name}
              </h3>
              <Badge variant="sky">{s.targetScope === 'PROJECT' ? 'Project Access' : 'Recording Tasks'}</Badge>
              <Badge variant="neutral">{s.distributionMethod || 'WORKLOAD_BASED'}</Badge>
            </div>
            <p className="text-[11px] text-[#64748B]">
              Read-only server simulation. No assignments are created until you click Confirm &amp; Execute.
            </p>
          </div>
          <Button
            size="sm"
            variant="cta"
            disabled={executeBusy || (!previewResult.selectedCandidatesTruncated && previewSelectedUids.length === 0)}
            onClick={handleExecuteAssignment}
          >
            {executeBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
            Confirm &amp; Assign ({s.finalAssignmentCount || 0} {s.targetScope === 'PROJECT' ? 'Project Access' : 'Task Assignments'})
          </Button>
        </div>

        {/* Chunked Batch Live Progress Bar */}
        {activeChunkProgress && (
          <div className="mt-3 rounded-xl border border-sky-300 bg-white p-3 text-xs">
            <div className="flex items-center justify-between font-semibold text-[#16324F]">
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#159BD7]" />
                Processing Batch {activeChunkProgress.runId} in safe server chunks...
              </span>
              <span>
                {activeChunkProgress.processed} / {activeChunkProgress.total} ({activeChunkProgress.created} created)
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#159BD7] transition-all"
                style={{
                  width: `${
                    activeChunkProgress.total > 0
                      ? Math.min(100, Math.round((activeChunkProgress.processed / activeChunkProgress.total) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Complete 8-Metric Breakdown */}
        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
          <div className="rounded-xl border border-[#E5EAF0] bg-white p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-[#64748B]">Matching</div>
            <div className="font-display text-base font-bold text-[#16324F]">{s.totalMatchingCandidates ?? s.matchingAllRulesCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-emerald-700">Eligible</div>
            <div className="font-display text-base font-bold text-emerald-700">{s.eligibleCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-[#E5EAF0] bg-white p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-[#64748B]">Ineligible</div>
            <div className="font-display text-base font-bold text-slate-600">{s.ineligibleCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-amber-700">Already Assigned</div>
            <div className="font-display text-base font-bold text-amber-700">{s.alreadyAssignedCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-orange-700">Workload Full</div>
            <div className="font-display text-base font-bold text-orange-700">{s.unavailableWorkloadCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-rose-700">Excluded Rules</div>
            <div className="font-display text-base font-bold text-rose-700">{s.excludedByRulesCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-[#0E7490]">Final Count</div>
            <div className="font-display text-base font-bold text-[#0E7490]">{s.finalAssignmentCount ?? 0}</div>
          </div>
          <div className="rounded-xl border border-[#E5EAF0] bg-white p-2.5 text-center">
            <div className="text-[10px] font-bold uppercase text-[#64748B]">Project Cap Left</div>
            <div className="font-display text-base font-bold text-[#16324F]">
              {s.projectCapacityRemaining === null || s.projectCapacityRemaining === undefined
                ? '∞'
                : s.projectCapacityRemaining}
            </div>
          </div>
        </div>

        {/* Per-Task Remaining Capacity Bar */}
        {taskCaps.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {taskCaps.map((tc) => (
              <span
                key={tc.taskId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1 text-[11px] text-[#334155]"
              >
                <strong className="text-[#16324F]">{tc.taskTitle}:</strong>
                <span>{tc.used} assigned</span>
                <span className="text-[#64748B]">•</span>
                <span className="font-semibold text-sky-700">
                  {tc.cap ? `${tc.remaining} / ${tc.cap} cap left` : 'Unlimited cap'}
                </span>
              </span>
            ))}
          </div>
        )}

        {Number(s.shortage || 0) > 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Target Shortage:</strong> Requested {s.requestedTarget} candidate(s), but only {s.selectedCount} eligible candidate(s) available (short by {s.shortage}).
            </span>
          </div>
        )}

        {/* Selected Eligible Candidates Table */}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs font-bold text-[#16324F]">
            <span>
              Selected Eligible Candidates ({previewResult.selectedCandidates?.length || 0}
              {previewResult.selectedCandidatesTruncated ? ` of ${s.selectedCount} shown` : ''})
            </span>
            {!previewResult.selectedCandidatesTruncated && (previewResult.selectedCandidates || []).length > 0 && (
              <button
                type="button"
                className="text-[11px] font-semibold text-[#159BD7] hover:underline"
                onClick={() =>
                  setPreviewSelectedUids(
                    previewSelectedUids.length === previewResult.selectedCandidates.length
                      ? []
                      : previewResult.selectedCandidates.map((c) => c.uid)
                  )
                }
              >
                {previewSelectedUids.length === previewResult.selectedCandidates.length
                  ? 'Deselect All'
                  : 'Select All'}
              </button>
            )}
          </div>
          <div className="max-h-72 overflow-auto rounded-xl border border-[#E5EAF0] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase text-[#64748B]">
                <tr>
                  {!previewResult.selectedCandidatesTruncated && <th className="w-8 px-2.5 py-2" />}
                  <th className="px-2.5 py-2">Candidate</th>
                  <th className="px-2.5 py-2">Location</th>
                  <th className="px-2.5 py-2">Device &amp; Languages</th>
                  <th className="px-2.5 py-2">Workload</th>
                  <th className="px-2.5 py-2">QC / Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {(previewResult.selectedCandidates || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-[#64748B]">
                      No eligible candidates matched these criteria.
                    </td>
                  </tr>
                ) : (
                  (previewResult.selectedCandidates || []).map((c) => {
                    const checked = previewSelectedUids.includes(c.uid);
                    return (
                      <tr key={c.uid} className={checked ? 'bg-sky-50/40' : ''}>
                        {!previewResult.selectedCandidatesTruncated && (
                          <td className="px-2.5 py-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setPreviewSelectedUids((prev) =>
                                  prev.includes(c.uid)
                                    ? prev.filter((id) => id !== c.uid)
                                    : [...prev, c.uid]
                                )
                              }
                            />
                          </td>
                        )}
                        <td className="px-2.5 py-2">
                          <div className="font-semibold text-[#16324F]">{c.fullName}</div>
                          <div className="text-[10px] text-[#64748B]">{c.candidateId}</div>
                        </td>
                        <td className="px-2.5 py-2 text-[#475569]">
                          {c.city !== '—' ? `${c.city}, ` : ''}
                          {c.state} ({c.country})
                        </td>
                        <td className="px-2.5 py-2 text-[#475569]">
                          <div>{c.deviceType} {c.deviceModel !== '—' ? `• ${c.deviceModel}` : ''}</div>
                          <div className="text-[10px] text-[#64748B]">
                            {(c.knownLanguages || []).join(', ') || '—'}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-[#475569]">
                          <div>{c.activeProjectsCount} proj • {c.activeTasksCount} active tasks</div>
                          {c.workingOnOtherProjects && (
                            <span className="text-[10px] font-semibold text-amber-700">Working on another project</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2">
                          <Badge variant="success">{c.accountStatus}</Badge>
                          <div className="mt-0.5 text-[10px] text-[#64748B]">
                            QC: {c.previousQcScoreAvg !== null ? `${c.previousQcScoreAvg}%` : 'New'}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Excluded Candidates Breakdown */}
        {(previewResult.excludedCandidates || []).length > 0 && (
          <div className="mt-4">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#64748B]">
                Excluded / Ineligible Candidates ({previewResult.excludedCandidates.length}
                {previewResult.excludedCandidatesTruncated ? ' shown' : ''})
              </span>
              <input
                type="text"
                value={previewExcludedSearch}
                onChange={(e) => setPreviewExcludedSearch(e.target.value)}
                placeholder="Filter excluded reasons..."
                className="rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1 text-[11px] text-[#16324F]"
              />
            </div>
            <div className="max-h-52 overflow-auto rounded-xl border border-[#E5EAF0] bg-white">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase text-[#64748B]">
                  <tr>
                    <th className="px-2.5 py-1.5">Candidate</th>
                    <th className="px-2.5 py-1.5">Category</th>
                    <th className="px-2.5 py-1.5">Exclusion Reasons</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filteredExcluded.slice(0, 80).map((c) => (
                    <tr key={c.uid}>
                      <td className="px-2.5 py-1.5 font-semibold text-[#16324F]">
                        {c.fullName}{' '}
                        <span className="font-normal text-[#64748B]">({c.candidateId})</span>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <Badge
                          variant={
                            c.exclusionCategory === 'WORKLOAD'
                              ? 'warning'
                              : c.exclusionCategory === 'ALREADY_ASSIGNED'
                                ? 'sky'
                                : 'neutral'
                          }
                        >
                          {c.exclusionCategory || 'EXCLUDED'}
                        </Badge>
                      </td>
                      <td className="px-2.5 py-1.5 text-rose-700">
                        {(c.exclusionReasons || []).join(' • ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>
    );
  };

  // =========================================================================
  // Reusable Project + Task + Distribution + Capacity Configuration Block
  // =========================================================================
  const renderTargetAndControlsCard = ({ showScopeToggle = false, showTaskOrder = true } = {}) => (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#16324F]">
            Target {targetScope === 'PROJECT' ? 'Project' : 'Project & Recording Tasks'} + Capacity &amp; Distribution
          </h3>
          <p className="text-[11px] text-[#64748B]">
            {targetScope === 'PROJECT'
              ? 'Grants candidate access to the selected Project independently of individual recording tasks.'
              : 'Configure task priority order, per-task candidate caps, workload limits, and distribution strategy.'}
          </p>
        </div>
        {showScopeToggle && (
          <div className="inline-flex rounded-xl border border-[#E5EAF0] bg-slate-50 p-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setTargetScope('PROJECT');
                setPreviewResult(null);
              }}
              className={`rounded-lg px-3 py-1 font-semibold transition ${
                targetScope === 'PROJECT' ? 'bg-[#16324F] text-white' : 'text-[#475569] hover:text-[#16324F]'
              }`}
            >
              Project Assignment
            </button>
            <button
              type="button"
              onClick={() => {
                setTargetScope('TASK');
                setPreviewResult(null);
              }}
              className={`rounded-lg px-3 py-1 font-semibold transition ${
                targetScope === 'TASK' ? 'bg-[#16324F] text-white' : 'text-[#475569] hover:text-[#16324F]'
              }`}
            >
              Task Assignment
            </button>
          </div>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FormSelect
          label="Project"
          required
          value={selectedProjectId}
          onChange={(e) => setSelectedProjectId(e.target.value)}
          options={(overview.projects || []).map((p) => ({
            value: p.id,
            label: `${p.name} (${p.status})`,
          }))}
          placeholder="Select project..."
        />
        <FormSelect
          label="Distribution Method"
          value={controls.distributionMethod}
          onChange={(e) => setControls((c) => ({ ...c, distributionMethod: e.target.value }))}
          options={DISTRIBUTION_METHODS.map((d) => ({ value: d.id, label: d.label }))}
        />
        <FormSelect
          label="Candidate Ranking Priority"
          value={controls.priority}
          onChange={(e) => setControls((c) => ({ ...c, priority: e.target.value }))}
          options={ASSIGNMENT_PRIORITIES.map((p) => ({ value: p.id, label: p.label }))}
        />
        <FormInput
          label="Deadline Override (Optional)"
          type="date"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
        />
      </div>

      {/* Multi-Task Selector + Priority Ordering + Per-Task Limits */}
      {targetScope === 'TASK' && (
        <div className="mt-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#16324F]">
              Recording Tasks Under {selectedProjectObj?.name || 'Project'} ({selectedTaskIds.length}/{projectTasks.length} selected)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                className="text-[11px] font-semibold text-[#159BD7] hover:underline"
                onClick={() => {
                  const allIds = projectTasks.map((t) => t.id);
                  setSelectedTaskIds(allIds);
                  setTaskOrderConfig(allIds.map((id, i) => ({ taskId: id, priority: i + 1, maxCandidates: '' })));
                }}
              >
                Select All Tasks
              </button>
              <button
                type="button"
                className="text-[11px] font-semibold text-[#64748B] hover:underline"
                onClick={() => {
                  setSelectedTaskIds([]);
                  setTaskOrderConfig([]);
                }}
              >
                Clear
              </button>
            </div>
          </div>

          {projectTasks.length === 0 ? (
            <p className="mt-2 text-xs text-[#64748B]">
              No recording tasks exist under this project yet. You can still assign candidates at the Project level using the Project Assignment tab.
            </p>
          ) : (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {projectTasks.map((t) => {
                const checked = selectedTaskIds.includes(t.id);
                const cfg = taskOrderConfig.find((c) => c.taskId === t.id);
                const cfgIdx = taskOrderConfig.findIndex((c) => c.taskId === t.id);
                return (
                  <div
                    key={t.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5 text-xs ${
                      checked ? 'border-sky-300 bg-white' : 'border-[#E5EAF0] bg-slate-50/70 opacity-80'
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTaskSelection(t.id)}
                      />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#16324F]">
                          {checked && showTaskOrder ? `#${cfgIdx + 1} ` : ''}
                          {t.title}
                        </div>
                        <div className="text-[10px] text-[#64748B]">
                          {t.language} • {t.status}
                        </div>
                      </div>
                    </label>
                    {checked && showTaskOrder && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          placeholder="Cap"
                          title="Max candidates for this specific task"
                          value={cfg?.maxCandidates ?? ''}
                          onChange={(e) => updateTaskMaxCandidates(t.id, e.target.value)}
                          className="w-16 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px]"
                        />
                        <button
                          type="button"
                          title="Increase task priority"
                          disabled={cfgIdx <= 0}
                          onClick={() => moveTaskPriority(t.id, -1)}
                          className="rounded border border-[#E5EAF0] p-1 text-[#475569] hover:bg-slate-100 disabled:opacity-40"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Decrease task priority"
                          disabled={cfgIdx < 0 || cfgIdx >= taskOrderConfig.length - 1}
                          onClick={() => moveTaskPriority(t.id, 1)}
                          className="rounded border border-[#E5EAF0] p-1 text-[#475569] hover:bg-slate-100 disabled:opacity-40"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Capacity & Workload Controls */}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <FormInput
          label="Target Candidates"
          type="number"
          min="0"
          placeholder="Unlimited"
          value={controls.targetCount}
          onChange={(e) => setControls((c) => ({ ...c, targetCount: e.target.value }))}
        />
        <FormInput
          label="Max / Project"
          type="number"
          min="0"
          placeholder="Unlimited"
          value={controls.maxCandidatesPerProject}
          onChange={(e) => setControls((c) => ({ ...c, maxCandidatesPerProject: e.target.value }))}
        />
        <FormInput
          label="Max / Task"
          type="number"
          min="0"
          placeholder="Unlimited"
          disabled={targetScope === 'PROJECT'}
          value={controls.maxCandidatesPerTask}
          onChange={(e) => setControls((c) => ({ ...c, maxCandidatesPerTask: e.target.value }))}
        />
        <FormInput
          label="Max Active Projects / Cand"
          type="number"
          min="0"
          placeholder="Unlimited"
          value={controls.maxActiveProjectsPerCandidate}
          onChange={(e) => setControls((c) => ({ ...c, maxActiveProjectsPerCandidate: e.target.value }))}
        />
        <FormInput
          label="Max Active Tasks / Cand"
          type="number"
          min="0"
          placeholder="Unlimited"
          disabled={targetScope === 'PROJECT'}
          value={controls.maxActiveTasksPerCandidate}
          onChange={(e) => setControls((c) => ({ ...c, maxActiveTasksPerCandidate: e.target.value }))}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
        {targetScope === 'TASK' && controls.distributionMethod === 'EQUAL' && (
          <FormCheckbox
            id="equal-one-task-per-cand"
            checked={controls.singleTaskRoundRobin}
            onChange={(e) => setControls((c) => ({ ...c, singleTaskRoundRobin: e.target.checked }))}
            label="Equal Split: Assign 1 least-filled task per candidate (round-robin)"
          />
        )}
        {targetScope === 'TASK' && (
          <FormCheckbox
            id="allow-reassign-rejected"
            checked={controls.allowReassignRejected}
            onChange={(e) => setControls((c) => ({ ...c, allowReassignRejected: e.target.checked }))}
            label="Allow Re-Assigning Previously Rejected Task Assignments"
          />
        )}
      </div>

      <div className="mt-3">
        <FormInput
          label="Coordinator Note (Optional — Only shown if entered)"
          value={adminNotes}
          onChange={(e) => setAdminNotes(e.target.value)}
          placeholder="Optional instructions or shift note..."
        />
      </div>
    </Card>
  );

  // =========================================================================
  // Reusable Rule Builder Card (Project + Optional Task Rules)
  // =========================================================================
  const renderRuleSelectionCard = () => (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#16324F]">
            Eligibility Rules (AND / OR Condition Groups)
          </h3>
          <p className="text-[11px] text-[#64748B]">
            Reuse saved rule templates or build live Project &amp; Task rules using verified registration fields.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={openCreateRuleModal}>
          <Plus className="h-3.5 w-3.5" /> Save New Rule Template
        </Button>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
          <FormSelect
            label="Project Eligibility Rule Template (Optional)"
            value={projectRuleTemplateId}
            onChange={(e) => {
              setProjectRuleTemplateId(e.target.value);
              setPreviewResult(null);
            }}
            options={[
              { value: '', label: 'Custom Project Rule Builder Below' },
              ...activeRuleTemplates.map((r) => ({ value: r.id, label: `${r.name} (${r.scope})` })),
            ]}
          />
          {!projectRuleTemplateId && (
            <EligibilityRuleBuilder
              title="Project-Level Eligibility Rules"
              value={projectRuleSet}
              onChange={(next) => {
                setProjectRuleSet(next);
                setPreviewResult(null);
              }}
            />
          )}
        </div>

        {targetScope === 'TASK' && (
          <div className="space-y-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
            <FormSelect
              label="Task-Level Eligibility Rule Template (Optional)"
              value={taskRuleTemplateId}
              onChange={(e) => {
                setTaskRuleTemplateId(e.target.value);
                setPreviewResult(null);
              }}
              options={[
                { value: '', label: 'Custom Task Rule Builder Below' },
                ...activeRuleTemplates.map((r) => ({ value: r.id, label: `${r.name} (${r.scope})` })),
              ]}
            />
            {!taskRuleTemplateId && (
              <EligibilityRuleBuilder
                title="Task-Level Eligibility Rules"
                value={taskRuleSet}
                onChange={(next) => {
                  setTaskRuleSet(next);
                  setPreviewResult(null);
                }}
              />
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF0] pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" disabled={previewBusy} onClick={handlePreview}>
            {previewBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
            Preview Matching Candidates
          </Button>
          {previewResult && (
            <Button size="sm" variant="cta" disabled={executeBusy} onClick={handleExecuteAssignment}>
              {executeBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
              Confirm &amp; Execute Assignment
            </Button>
          )}
        </div>

        {/* Save Rules Directly as Automatic Rule */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={autoRuleName}
            onChange={(e) => setAutoRuleName(e.target.value)}
            placeholder="Name to save as Auto Rule..."
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs text-[#16324F]"
          />
          <Button size="sm" variant="outline" disabled={executeBusy} onClick={handleSaveAsAutomationRule}>
            <Bot className="h-3.5 w-3.5" /> Save &amp; Enable Auto Rule
          </Button>
        </div>
      </div>
    </Card>
  );

  if (loading) {
    return (
      <Card className="py-14 text-center">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#159BD7]" />
        <p className="mt-2 text-xs font-semibold text-[#64748B]">
          Loading Advanced Project &amp; Task Assignment Engine...
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header + 9 Navigation Views */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg font-bold text-[#16324F]">
              Advanced Project &amp; Task Assignment Engine
            </h2>
            {overview.actorScope?.scopedProjectIds && (
              <Badge variant="warning">
                Scoped PM ({overview.actorScope.scopedProjectIds.length} projects)
              </Badge>
            )}
          </div>
          <p className="text-xs text-[#64748B]">
            Scalable Project Assignment, Recording Task Assignment, Automatic Rules, AND/OR Rule-Based Matching, Bulk Server-Paginated Selection &amp; Chunked Queue.
          </p>
        </div>
        <Button size="sm" variant="outline" disabled={refreshing} onClick={() => loadOverview({ silent: true })}>
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      {/* 8-View Navigation Bar */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#E5EAF0] bg-white p-1.5">
        {ENGINE_VIEWS.map((view) => {
          const Icon = view.icon;
          const active = subTab === view.id;
          return (
            <button
              key={view.id}
              type="button"
              onClick={() => switchView(view.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'bg-[#16324F] text-white shadow-sm'
                  : 'text-[#475569] hover:bg-slate-100 hover:text-[#16324F]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {view.label}
              {view.id === 'queue' && Number(overview.kpis.pendingQueueBatchesCount || 0) > 0 && (
                <span className="rounded-full bg-[#FF8A35] px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {overview.kpis.pendingQueueBatchesCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="text-rose-500 hover:text-rose-700">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 0: CENTRALIZED ASSIGNMENT DASHBOARD OVERVIEW                   */}
      {/* =================================================================== */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <KpiCard
              title="Projects / Tasks"
              value={`${overview.kpis.totalProjects} / ${overview.kpis.totalTasks}`}
              subtitle={`${overview.kpis.totalProjectAssignments} project access`}
              icon={FolderKanban}
              tone="navy"
            />
            <KpiCard
              title="Total Candidates"
              value={overview.kpis.totalCandidates}
              subtitle={`${overview.kpis.eligibleCandidates} eligible standing`}
              icon={Users}
              tone="sky"
            />
            <KpiCard
              title="Assigned Candidates"
              value={overview.kpis.assignedCandidates}
              subtitle={`${overview.kpis.activeAssignments} active task items`}
              icon={UserCheck}
              tone="success"
            />
            <KpiCard
              title="Available (Idle)"
              value={overview.kpis.availableCandidates}
              subtitle="0 active projects & tasks"
              icon={CheckCircle2}
              tone="success"
            />
            <KpiCard
              title="Working Other Projects"
              value={overview.kpis.workingOnOtherProjectsCount}
              subtitle="Active on >=1 project"
              icon={Layers}
              tone="warning"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <KpiCard
              title="Pending Assignments"
              value={overview.kpis.pendingAssignments}
              subtitle="Assigned / Pending start"
              icon={ClipboardList}
              tone="sky"
            />
            <KpiCard
              title="Assignment Failures"
              value={overview.kpis.failedAssignmentsCount}
              subtitle="Retryable in Queue"
              icon={AlertTriangle}
              tone={overview.kpis.failedAssignmentsCount > 0 ? 'danger' : 'neutral'}
            />
            <KpiCard
              title="Active Auto Rules"
              value={overview.kpis.activeAutomationRules}
              subtitle={`${overview.kpis.reusableRulesCount} rule templates`}
              icon={Bot}
              tone="navy"
            />
            <KpiCard
              title="Queued / Total Runs"
              value={`${overview.kpis.pendingQueueBatchesCount} / ${overview.kpis.totalRuns}`}
              subtitle="Batch execution history"
              icon={History}
              tone="neutral"
            />
          </div>

          {/* Quick Launch Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <Card className="flex flex-col justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">1. Project Assignment</h3>
                <p className="mt-1 text-xs text-[#64748B]">
                  Grant project-level access to eligible contributors without auto-assigning every task.
                </p>
              </div>
              <Button size="sm" variant="primary" onClick={() => switchView('project-assignment')}>
                Open Project Assignment
              </Button>
            </Card>
            <Card className="flex flex-col justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">2. Recording Task Assignment</h3>
                <p className="mt-1 text-xs text-[#64748B]">
                  Distribute specific recording tasks with Equal, Workload, Priority, or Availability logic.
                </p>
              </div>
              <Button size="sm" variant="primary" onClick={() => switchView('task-assignment')}>
                Open Task Assignment
              </Button>
            </Card>
            <Card className="flex flex-col justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">3. Bulk Manual Selection</h3>
                <p className="mt-1 text-xs text-[#64748B]">
                  Server-paginated search across thousands of candidates with cross-page selection &amp; exclusions.
                </p>
              </div>
              <Button size="sm" variant="cta" onClick={() => switchView('manual-bulk')}>
                Open Bulk Manual Picker
              </Button>
            </Card>
            <Card className="flex flex-col justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">4. Automatic Rules &amp; Queue</h3>
                <p className="mt-1 text-xs text-[#64748B]">
                  Pause, resume, run automatic rules, monitor chunked batches, and retry failed writes.
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => switchView('queue')}>
                Open Assignment Queue
              </Button>
            </Card>
          </div>

          {/* Recent Activity Feed */}
          <Card>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[#16324F]">Recent Assignment Activity</h3>
              <button
                type="button"
                className="text-xs font-semibold text-[#159BD7] hover:underline"
                onClick={() => switchView('logs')}
              >
                View All Logs
              </button>
            </div>
            <div className="mt-2.5 divide-y divide-[#E5EAF0]">
              {(overview.logs || []).slice(0, 8).map((l) => (
                <div key={l.id || l.logId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <div>
                    <Badge variant="neutral">{l.action}</Badge>
                    <span className="ml-2 text-[#16324F]">{l.summary}</span>
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {l.actorEmail || l.actorUid} • {fmtDate(l.createdAtIso)}
                  </span>
                </div>
              ))}
              {(overview.logs || []).length === 0 && (
                <p className="py-4 text-center text-xs text-[#64748B]">No assignment activity logged yet.</p>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 1: PROJECT ASSIGNMENT (Independent of Recording Tasks)         */}
      {/* =================================================================== */}
      {subTab === 'project-assignment' && (
        <div className="space-y-4">
          {renderTargetAndControlsCard({ showScopeToggle: false, showTaskOrder: false })}
          {renderRuleSelectionCard()}
          {renderPreviewSection()}

          {/* Active Project Assignments Registry */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">
                  Active Project Assignments ({filteredProjectAssignments.length})
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Candidates with direct Project Access (separate from individual task assignments).
                </p>
              </div>
              <input
                type="text"
                value={projectAccessSearch}
                onChange={(e) => setProjectAccessSearch(e.target.value)}
                placeholder="Search project access..."
                className="rounded-xl border border-[#E5EAF0] px-3 py-1.5 text-xs"
              />
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase text-[#64748B]">
                  <tr>
                    <th className="px-3 py-2">Candidate</th>
                    <th className="px-3 py-2">Project</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Assigned At</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filteredProjectAssignments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-[#64748B]">
                        No project-level assignments for this project yet.
                      </td>
                    </tr>
                  ) : (
                    filteredProjectAssignments.slice(0, 60).map((pa) => (
                      <tr key={pa.id}>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-[#16324F]">{pa.candidateName}</div>
                          <div className="text-[10px] text-[#64748B]">{pa.candidateId}</div>
                        </td>
                        <td className="px-3 py-2 text-[#475569]">{pa.projectName}</td>
                        <td className="px-3 py-2">
                          <Badge variant={pa.status === 'Assigned' ? 'success' : 'warning'}>{pa.status}</Badge>
                        </td>
                        <td className="px-3 py-2 text-[#64748B]">{fmtDate(pa.assignedAtIso)}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex gap-1.5">
                            {pa.status === 'Paused' ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={queueActionBusyId === pa.id}
                                onClick={() => handleProjectAccessAction(pa, 'resume')}
                              >
                                <PlayCircle className="h-3.5 w-3.5" /> Resume
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={queueActionBusyId === pa.id}
                                onClick={() => handleProjectAccessAction(pa, 'pause')}
                              >
                                <PauseCircle className="h-3.5 w-3.5" /> Pause
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50"
                              disabled={queueActionBusyId === pa.id}
                              onClick={() => handleProjectAccessAction(pa, 'cancel')}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove
                            </Button>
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

      {/* =================================================================== */}
      {/* VIEW 2: RECORDING TASK ASSIGNMENT                                   */}
      {/* =================================================================== */}
      {subTab === 'task-assignment' && (
        <div className="space-y-4">
          {renderTargetAndControlsCard({ showScopeToggle: false, showTaskOrder: true })}
          {renderRuleSelectionCard()}
          {renderPreviewSection()}
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 3: AUTOMATIC ASSIGNMENT RULES                                  */}
      {/* =================================================================== */}
      {subTab === 'automation' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">
                  Configured Automatic Assignment Rules ({(overview.automationRules || []).length})
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Enable, pause, resume, disable, or run automatic project &amp; task assignment rules on demand.
                </p>
              </div>
              <Button size="sm" variant="primary" onClick={() => switchView('task-assignment')}>
                <Plus className="h-3.5 w-3.5" /> Configure New Auto Rule
              </Button>
            </div>

            <div className="mt-3 space-y-2.5">
              {(overview.automationRules || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] p-6 text-center text-xs text-[#64748B]">
                  No automatic assignment rules configured yet. Build rules in Project Assignment or Task Assignment and click &quot;Save &amp; Enable Auto Rule&quot;.
                </div>
              ) : (
                (overview.automationRules || []).map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm font-bold text-[#16324F]">{rule.name}</span>
                        <Badge
                          variant={
                            rule.status === 'ACTIVE'
                              ? 'success'
                              : rule.status === 'PAUSED'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {rule.status}
                        </Badge>
                        <Badge variant="sky">{rule.targetScope === 'PROJECT' ? 'Project Scope' : 'Task Scope'}</Badge>
                        <Badge variant="neutral">{rule.controls?.distributionMethod || 'WORKLOAD_BASED'}</Badge>
                      </div>
                      <div className="mt-1 text-xs text-[#475569]">
                        Project: <strong>{rule.projectName || rule.projectId}</strong>
                        {rule.targetScope !== 'PROJECT' && (
                          <> • Tasks: {(rule.taskIds || []).length}</>
                        )}
                        {' '}• Priority: {rule.controls?.priority || 'LEAST_LOADED'}
                        {Number(rule.controls?.targetCount) > 0 && ` • Target: ${rule.controls.targetCount}`}
                      </div>
                      {rule.lastRunAtIso && (
                        <div className="mt-1 text-[11px] text-[#64748B]">
                          Last run: {fmtDate(rule.lastRunAtIso)} • Assigned:{' '}
                          {rule.lastRunSummary?.assignedAssignmentsCount ?? 0} ({rule.lastRunSummary?.status || 'DONE'})
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="cta"
                        disabled={rule.status !== 'ACTIVE' || queueActionBusyId === rule.id}
                        onClick={() => handleRunAutoRuleNow(rule)}
                      >
                        {queueActionBusyId === rule.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <PlayCircle className="h-3.5 w-3.5" />
                        )}
                        Run Now
                      </Button>
                      {rule.status === 'ACTIVE' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={queueActionBusyId === rule.id}
                          onClick={() => handleToggleAutoRule(rule, 'PAUSED')}
                        >
                          <PauseCircle className="h-3.5 w-3.5" /> Pause
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={queueActionBusyId === rule.id}
                          onClick={() => handleToggleAutoRule(rule, 'ACTIVE')}
                        >
                          <PlayCircle className="h-3.5 w-3.5" /> Resume
                        </Button>
                      )}
                      {rule.status !== 'DISABLED' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600 hover:bg-rose-50"
                          disabled={queueActionBusyId === rule.id}
                          onClick={() => handleToggleAutoRule(rule, 'DISABLED')}
                        >
                          Disable
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 4: RULE-BASED ASSIGNMENT + REUSABLE RULE TEMPLATE LIBRARY      */}
      {/* =================================================================== */}
      {subTab === 'rule-based' && (
        <div className="space-y-4">
          {renderTargetAndControlsCard({ showScopeToggle: true, showTaskOrder: true })}
          {renderRuleSelectionCard()}
          {renderPreviewSection()}

          {/* Reusable / Project / Task Rule Templates Library */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">
                  Saved &amp; Built-In Eligibility Rule Templates ({(overview.ruleTemplates || []).length})
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Reusable rules can be applied to any project or task, duplicated, edited, or soft-deactivated without mutating historical runs.
                </p>
              </div>
              <Button size="sm" variant="primary" onClick={openCreateRuleModal}>
                <Plus className="h-3.5 w-3.5" /> Create Rule Template
              </Button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
              {(overview.ruleTemplates || []).map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-[#16324F]">{tpl.name}</span>
                      <Badge variant={tpl.isBuiltIn ? 'sky' : 'neutral'}>{tpl.isBuiltIn ? 'Built-In' : tpl.scope}</Badge>
                      <Badge variant={tpl.active === false ? 'danger' : 'success'}>
                        {tpl.active === false ? 'Inactive' : 'Active'}
                      </Badge>
                    </div>
                    {tpl.description && <p className="mt-1 text-[11px] text-[#64748B]">{tpl.description}</p>}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={tpl.active === false}
                      onClick={() => {
                        setProjectRuleTemplateId(tpl.id);
                        setPreviewResult(null);
                        notify('success', `Applied "${tpl.name}" as Project Eligibility Rule.`);
                      }}
                    >
                      Use Rule
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openEditOrDuplicateRule(tpl, true)}>
                      <Copy className="h-3 w-3" /> Duplicate
                    </Button>
                    {!tpl.isBuiltIn && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => openEditOrDuplicateRule(tpl, false)}>
                          <Edit3 className="h-3 w-3" /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handleToggleRuleActive(tpl)}>
                          {tpl.active === false ? 'Activate' : 'Deactivate'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 5: SCALABLE MANUAL / BULK ASSIGNMENT (SERVER-PAGINATED)        */}
      {/* =================================================================== */}
      {subTab === 'manual-bulk' && (
        <div className="space-y-4">
          {renderTargetAndControlsCard({ showScopeToggle: true, showTaskOrder: true })}

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">
                  Scalable Server-Paginated Candidate Selector
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Search &amp; filter thousands of candidates server-side with persistent cross-page selection, Select All Eligible, and exclusion overrides.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="sky">Selected: {effectiveManualSelectedCount}</Badge>
                <Badge variant="success">Eligible: {bulkData.counts.eligibleTotal}</Badge>
                <Badge variant="warning">Already Assigned: {bulkData.counts.alreadyAssignedTotal}</Badge>
                <Badge variant="neutral">Unavailable: {bulkData.counts.unavailableTotal}</Badge>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
              <div className="col-span-2">
                <input
                  type="text"
                  value={bulkFilters.search}
                  onChange={(e) => {
                    setBulkFilters((f) => ({ ...f, search: e.target.value }));
                    setBulkPage(1);
                  }}
                  placeholder="Search name, email, Candidate ID, city..."
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-1.5 text-xs"
                />
              </div>
              <input
                type="text"
                value={bulkFilters.state}
                onChange={(e) => {
                  setBulkFilters((f) => ({ ...f, state: e.target.value }));
                  setBulkPage(1);
                }}
                placeholder="State (e.g. UP)"
                className="rounded-xl border border-[#E5EAF0] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={bulkFilters.language}
                onChange={(e) => {
                  setBulkFilters((f) => ({ ...f, language: e.target.value }));
                  setBulkPage(1);
                }}
                placeholder="Language (hi, en)"
                className="rounded-xl border border-[#E5EAF0] px-2.5 py-1.5 text-xs"
              />
              <select
                value={bulkFilters.deviceType}
                onChange={(e) => {
                  setBulkFilters((f) => ({ ...f, deviceType: e.target.value }));
                  setBulkPage(1);
                }}
                className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Devices</option>
                <option value="Android">Android</option>
                <option value="iPhone">iPhone</option>
                <option value="Other">Other</option>
              </select>
              <select
                value={bulkFilters.status}
                onChange={(e) => {
                  setBulkFilters((f) => ({ ...f, status: e.target.value }));
                  setBulkPage(1);
                }}
                className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All Account Status</option>
                <option value="Verified">Verified</option>
                <option value="Approved">Approved</option>
                <option value="Active">Active</option>
                <option value="Pending Verification">Pending Verification</option>
              </select>
              <select
                value={bulkFilters.eligibilityFilter}
                onChange={(e) => {
                  setBulkFilters((f) => ({ ...f, eligibilityFilter: e.target.value }));
                  setBulkPage(1);
                }}
                className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="all">All Availability</option>
                <option value="eligible">Eligible Only</option>
                <option value="already_assigned">Already Assigned</option>
                <option value="unavailable_workload">Workload Full</option>
                <option value="working_other">Working Other Projects</option>
              </select>
              <select
                value={bulkPageSize}
                onChange={(e) => {
                  setBulkPageSize(Number(e.target.value));
                  setBulkPage(1);
                }}
                className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            {/* Bulk Selection Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={selectAllOnCurrentPage}>
                  <CheckSquare className="h-3.5 w-3.5" /> Select Eligible on Page
                </Button>
                <Button size="sm" variant="outline" onClick={deselectCurrentPage}>
                  <Square className="h-3.5 w-3.5" /> Deselect Page
                </Button>
                <Button
                  size="sm"
                  variant={selectAllEligible ? 'cta' : 'primary'}
                  onClick={() => {
                    setSelectAllEligible((prev) => !prev);
                    setExcludedCandidateUids([]);
                    setPreviewResult(null);
                  }}
                >
                  {selectAllEligible
                    ? `All ${bulkData.counts.eligibleTotal} Eligible Selected (Click to Exit)`
                    : `Select All ${bulkData.counts.eligibleTotal} Matching Eligible`}
                </Button>
                {(manualSelectedUids.length > 0 || selectAllEligible || excludedCandidateUids.length > 0) && (
                  <button
                    type="button"
                    className="text-xs font-semibold text-rose-600 hover:underline"
                    onClick={() => {
                      setManualSelectedUids([]);
                      setSelectAllEligible(false);
                      setExcludedCandidateUids([]);
                      setPreviewResult(null);
                    }}
                  >
                    Clear Selection
                  </button>
                )}
              </div>

              <Button size="sm" variant="cta" disabled={previewBusy || effectiveManualSelectedCount === 0} onClick={handlePreview}>
                {previewBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                Preview Selected ({effectiveManualSelectedCount})
              </Button>
            </div>

            {bulkError && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <span className="font-semibold">{bulkError}</span>
                <button
                  type="button"
                  onClick={loadBulkCandidates}
                  className="font-bold text-rose-700 underline hover:text-rose-900"
                >
                  Retry Search
                </button>
              </div>
            )}

            {selectAllEligible && excludedCandidateUids.length > 0 && (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                <strong>Select All Eligible active:</strong> {excludedCandidateUids.length} specific candidate(s) manually excluded across pages.
              </div>
            )}

            {/* Paginated Candidate Table */}
            <div className="mt-3 overflow-x-auto rounded-xl border border-[#E5EAF0]">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase text-[#64748B]">
                  <tr>
                    <th className="w-9 px-3 py-2">Pick</th>
                    <th className="px-3 py-2">Candidate</th>
                    <th className="px-3 py-2">Location</th>
                    <th className="px-3 py-2">Device &amp; Languages</th>
                    <th className="px-3 py-2">Active Workload</th>
                    <th className="px-3 py-2">Availability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] bg-white">
                  {bulkLoading ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-[#64748B]">
                        <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#159BD7]" />
                      </td>
                    </tr>
                  ) : bulkData.items.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-[#64748B]">
                        No candidates match your current filters.
                      </td>
                    </tr>
                  ) : (
                    bulkData.items.map((c) => {
                      const canPick = c.availabilityState === 'ELIGIBLE';
                      const checked = canPick && isCandidateChecked(c.uid);
                      return (
                        <tr key={c.uid} className={checked ? 'bg-sky-50/40' : !canPick ? 'bg-slate-50/60 opacity-75' : ''}>
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              disabled={!canPick}
                              checked={checked}
                              onChange={() => toggleBulkCandidate(c.uid)}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-semibold text-[#16324F]">{c.fullName}</div>
                            <div className="text-[10px] text-[#64748B]">{c.candidateId} • {c.email}</div>
                          </td>
                          <td className="px-3 py-2 text-[#475569]">
                            {c.city !== '—' ? `${c.city}, ` : ''}{c.state} ({c.country})
                          </td>
                          <td className="px-3 py-2 text-[#475569]">
                            <div>{c.deviceType} {c.deviceModel !== '—' ? `• ${c.deviceModel}` : ''}</div>
                            <div className="text-[10px] text-[#64748B]">{(c.knownLanguages || []).join(', ') || '—'}</div>
                          </td>
                          <td className="px-3 py-2 text-[#475569]">
                            <div>{c.activeProjectsCount} proj • {c.activeTasksCount} tasks</div>
                            {c.workingOnOtherProjects && (
                              <span className="text-[10px] font-semibold text-amber-700">
                                Working on {c.otherActiveProjectsCount} other project(s)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <Badge
                              variant={
                                c.availabilityState === 'ELIGIBLE'
                                  ? 'success'
                                  : c.availabilityState === 'ALREADY_ASSIGNED'
                                    ? 'sky'
                                    : 'warning'
                              }
                            >
                              {c.availabilityState.replace('_', ' ')}
                            </Badge>
                            <div className="mt-0.5 text-[10px] text-[#64748B]">{c.availabilityReason}</div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
              <span>
                Showing{' '}
                <strong>
                  {bulkData.pagination.total === 0
                    ? 0
                    : (bulkData.pagination.page - 1) * bulkData.pagination.pageSize + 1}
                  –
                  {Math.min(
                    bulkData.pagination.page * bulkData.pagination.pageSize,
                    bulkData.pagination.total
                  )}
                </strong>{' '}
                of <strong>{bulkData.pagination.total}</strong> matching candidates • Page{' '}
                <strong>{bulkData.pagination.page}</strong> of{' '}
                <strong>{bulkData.pagination.totalPages}</strong>
                {effectiveManualSelectedCount > 0 && (
                  <> • <strong className="text-[#0E76A8]">{effectiveManualSelectedCount} selected (preserved across pages)</strong></>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!bulkData.pagination.hasPrevPage || bulkLoading}
                  onClick={() => setBulkPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!bulkData.pagination.hasNextPage || bulkLoading}
                  onClick={() => setBulkPage((p) => p + 1)}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </Card>

          {renderPreviewSection()}
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 6: ASSIGNMENT QUEUE (Chunked Batches + Active Assignments)     */}
      {/* =================================================================== */}
      {subTab === 'queue' && (
        <div className="space-y-4">
          {/* Batch Processing Queue */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">
                  Chunked Batch Processing Queue ({activeQueueBatches.length} active/attention)
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Monitor large batches, process remaining chunks, pause/resume/cancel, or retry failed writes idempotently.
                </p>
              </div>
            </div>

            <div className="mt-3 space-y-2.5">
              {activeQueueBatches.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#CBD5E1] py-5 text-center text-xs text-[#64748B]">
                  All assignment batches are completed with zero pending chunks or unresolved failures.
                </p>
              ) : (
                activeQueueBatches.map((run) => {
                  const total = Number(run.totalPlannedCount || run.assignedAssignmentsCount || 0);
                  const done = Number(run.processedCount || run.assignedAssignmentsCount || 0);
                  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;
                  const busy = batchBusyId === (run.runId || run.id);
                  return (
                    <div
                      key={run.runId || run.id}
                      className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[#16324F]">{run.runId || run.id}</span>
                          <Badge variant={batchBadgeVariant(run.status)}>{run.status}</Badge>
                          <Badge variant="neutral">{run.mode} • {run.targetScope || 'TASK'}</Badge>
                          <span className="font-semibold text-[#334155]">{run.projectName}</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {['PENDING', 'PROCESSING'].includes(run.status) && Number(run.remainingCount || 0) > 0 && (
                            <Button size="sm" variant="primary" disabled={busy} onClick={() => handleBatchControl(run, 'process-chunk')}>
                              <PlayCircle className="h-3.5 w-3.5" /> Process Next Chunk
                            </Button>
                          )}
                          {['PENDING', 'PROCESSING'].includes(run.status) && (
                            <Button size="sm" variant="outline" disabled={busy} onClick={() => handleBatchControl(run, 'pause')}>
                              <PauseCircle className="h-3.5 w-3.5" /> Pause
                            </Button>
                          )}
                          {run.status === 'PAUSED' && (
                            <Button size="sm" variant="primary" disabled={busy} onClick={() => handleBatchControl(run, 'resume')}>
                              <PlayCircle className="h-3.5 w-3.5" /> Resume
                            </Button>
                          )}
                          {Number(run.failedCount || 0) > 0 && (
                            <Button size="sm" variant="cta" disabled={busy} onClick={() => handleBatchControl(run, 'retry-failed')}>
                              <RotateCcw className="h-3.5 w-3.5" /> Retry Failed ({run.failedCount})
                            </Button>
                          )}
                          {!['COMPLETED', 'CANCELLED'].includes(run.status) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50"
                              disabled={busy}
                              onClick={() => handleBatchControl(run, 'cancel')}
                            >
                              Cancel
                            </Button>
                          )}
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
                        <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-[#64748B]">
                        <span>Progress: {done}/{total} ({pct}%)</span>
                        <span>Created: {run.assignedAssignmentsCount || 0}</span>
                        <span>Skipped: {run.skippedDuplicatesCount || 0}</span>
                        <span>Failed: {run.failedCount || 0}</span>
                        <span>Remaining: {run.remainingCount || 0}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Card>

          {/* Active Task Assignment Management */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-[#16324F]">
                Active Recording Task Assignments ({filteredQueueAssignments.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Search candidate, project, task..."
                  className="rounded-xl border border-[#E5EAF0] px-3 py-1.5 text-xs"
                />
                <select
                  value={queueStatusFilter}
                  onChange={(e) => setQueueStatusFilter(e.target.value)}
                  className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="Assigned">Assigned</option>
                  <option value="Pending">Pending / Paused</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Submitted">Submitted</option>
                  <option value="Completed">Completed</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>
            </div>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase text-[#64748B]">
                  <tr>
                    <th className="px-3 py-2">Candidate</th>
                    <th className="px-3 py-2">Project / Task</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Assigned</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filteredQueueAssignments.slice(0, 80).map((a) => {
                    const locked = ['Completed', 'Submitted'].includes(a.status);
                    return (
                      <tr key={a.id}>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-[#16324F]">{a.candidateName}</div>
                          <div className="text-[10px] text-[#64748B]">{a.candidateId}</div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-[#16324F]">{a.taskTitle}</div>
                          <div className="text-[10px] text-[#64748B]">{a.projectName}</div>
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            variant={
                              a.status === 'Completed'
                                ? 'success'
                                : a.status === 'Rejected'
                                  ? 'danger'
                                  : a.status === 'Pending'
                                    ? 'warning'
                                    : 'sky'
                            }
                          >
                            {a.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-[#64748B]">{fmtDate(a.assignedAtIso)}</td>
                        <td className="px-3 py-2 text-right">
                          {locked ? (
                            <span className="text-[10px] font-semibold text-[#64748B]">Locked ({a.status})</span>
                          ) : (
                            <div className="inline-flex flex-wrap gap-1">
                              {a.status === 'Pending' ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={queueActionBusyId === a.id}
                                  onClick={() => handleQueueAction(a, 'resume')}
                                >
                                  Resume
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={queueActionBusyId === a.id}
                                  onClick={() => handleQueueAction(a, 'pause')}
                                >
                                  Pause
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={queueActionBusyId === a.id}
                                onClick={() => {
                                  setReassignTarget(a);
                                  setReassignCandidateUid('');
                                  setReassignReason('');
                                }}
                              >
                                Reassign
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-rose-600 hover:bg-rose-50"
                                disabled={queueActionBusyId === a.id}
                                onClick={() => handleQueueAction(a, 'cancel')}
                              >
                                Cancel
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* =================================================================== */}
      {/* VIEW 7: ASSIGNMENT HISTORY                                          */}
      {/* =================================================================== */}
      {subTab === 'history' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16324F]">
                Assignment Execution History ({filteredRuns.length})
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Complete record of every Automatic, Rule-Based, and Bulk Manual run with distribution strategy, snapshots, and outcomes.
              </p>
            </div>
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search run ID, project, mode, actor..."
              className="rounded-xl border border-[#E5EAF0] px-3 py-1.5 text-xs"
            />
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-[#64748B]">
                <tr>
                  <th className="px-3 py-2">Run ID / Time</th>
                  <th className="px-3 py-2">Project &amp; Scope</th>
                  <th className="px-3 py-2">Mode / Distribution</th>
                  <th className="px-3 py-2">Outcome</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {filteredRuns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-[#64748B]">
                      No assignment runs recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredRuns.map((r) => (
                    <tr key={r.runId || r.id}>
                      <td className="px-3 py-2">
                        <div className="font-mono font-semibold text-[#16324F]">{r.runId || r.id}</div>
                        <div className="text-[10px] text-[#64748B]">{fmtDate(r.createdAtIso)}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-[#16324F]">{r.projectName}</div>
                        <div className="text-[10px] text-[#64748B]">
                          {r.targetScope === 'PROJECT' ? 'Project Access' : `${(r.taskIds || []).length} Task(s)`}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant="neutral">{r.mode}</Badge>
                        <div className="mt-0.5 text-[10px] text-[#64748B]">
                          {r.distributionMethod || r.controlsSnapshot?.distributionMethod || 'WORKLOAD_BASED'}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[#475569]">
                        <div>
                          <strong>{r.assignedAssignmentsCount || 0}</strong> created ({r.assignedCandidatesCount || 0} cand)
                        </div>
                        <div className="text-[10px] text-[#64748B]">
                          Skipped: {r.skippedDuplicatesCount || 0} • Failed: {r.failedCount || 0}
                          {Number(r.shortage || 0) > 0 ? ` • Shortage: ${r.shortage}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={batchBadgeVariant(r.status)}>{r.status}</Badge>
                      </td>
                      <td className="px-3 py-2 text-[11px] text-[#64748B]">{r.actorEmail || r.actorUid}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* =================================================================== */}
      {/* VIEW 8: IMMUTABLE ASSIGNMENT AUDIT LOGS                             */}
      {/* =================================================================== */}
      {subTab === 'logs' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16324F]">
                Immutable Assignment Audit Logs ({filteredLogs.length})
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Append-only record of every rule change, automatic trigger, batch run, pause, cancel, and reassignment.
              </p>
            </div>
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search action, summary, actor..."
              className="rounded-xl border border-[#E5EAF0] px-3 py-1.5 text-xs"
            />
          </div>
          <div className="mt-3 divide-y divide-[#E5EAF0]">
            {filteredLogs.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#64748B]">No assignment audit logs found.</p>
            ) : (
              filteredLogs.map((l) => (
                <div key={l.id || l.logId} className="flex flex-col justify-between gap-1 py-2.5 text-xs sm:flex-row sm:items-center">
                  <div>
                    <Badge variant="neutral">{l.action}</Badge>
                    <span className="ml-2 text-[#16324F]">{l.summary}</span>
                  </div>
                  <div className="shrink-0 text-[11px] text-[#64748B]">
                    {l.actorEmail || l.actorUid} ({l.actorRole || 'admin'}) • {fmtDate(l.createdAtIso)}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* CREATE / EDIT RULE TEMPLATE MODAL */}
      <Modal
        isOpen={ruleModalOpen}
        onClose={() => !ruleBusy && setRuleModalOpen(false)}
        title={ruleForm.id ? 'Edit Eligibility Rule Template' : 'Create Eligibility Rule Template'}
        subtitle="Save reusable, project-specific, or task-specific eligibility rule templates."
        size="lg"
      >
        <form onSubmit={handleSaveRuleTemplate} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormInput
              label="Rule Name"
              required
              value={ruleForm.name}
              onChange={(e) => setRuleForm((r) => ({ ...r, name: e.target.value }))}
              placeholder="e.g., Verified UP Hindi Smartphone Contributors"
            />
            <FormSelect
              label="Rule Scope"
              value={ruleForm.scope}
              onChange={(e) => setRuleForm((r) => ({ ...r, scope: e.target.value }))}
              options={[
                { value: 'REUSABLE', label: 'Reusable Global Template' },
                { value: 'PROJECT', label: 'Project-Specific Rule' },
                { value: 'TASK', label: 'Task-Specific Rule' },
              ]}
            />
          </div>
          <FormTextarea
            label="Description"
            rows={2}
            value={ruleForm.description}
            onChange={(e) => setRuleForm((r) => ({ ...r, description: e.target.value }))}
          />
          <EligibilityRuleBuilder
            title="Rule Conditions"
            value={ruleForm.ruleSet}
            onChange={(next) => setRuleForm((r) => ({ ...r, ruleSet: next }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRuleModalOpen(false)} disabled={ruleBusy}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={ruleBusy}>
              {ruleBusy ? 'Saving...' : 'Save Rule Template'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* REASSIGN CANDIDATE MODAL */}
      <Modal
        isOpen={Boolean(reassignTarget)}
        onClose={() => setReassignTarget(null)}
        title="Reassign Recording Task"
        subtitle={reassignTarget ? `${reassignTarget.taskTitle} (Current: ${reassignTarget.candidateName})` : ''}
      >
        <form onSubmit={handleConfirmReassign} className="space-y-4 text-xs">
          <FormSelect
            label="Replacement Candidate"
            required
            value={reassignCandidateUid}
            onChange={(e) => setReassignCandidateUid(e.target.value)}
            options={(candidates || [])
              .filter((c) => (c.uid || c.id) !== reassignTarget?.candidateUid)
              .slice(0, 200)
              .map((c) => ({
                value: c.uid || c.id,
                label: `${c.fullName || c.displayName || 'Candidate'} (${c.candidateId || (c.uid || c.id).slice(0, 8)})`,
              }))}
            placeholder="Select replacement candidate..."
          />
          <FormTextarea
            label="Reason for Reassignment (Optional)"
            rows={2}
            value={reassignReason}
            onChange={(e) => setReassignReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setReassignTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={!reassignCandidateUid}>
              Confirm Reassignment
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
