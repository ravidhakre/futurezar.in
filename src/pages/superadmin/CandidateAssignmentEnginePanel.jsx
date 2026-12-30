import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardList,
  Copy,
  Edit3,
  Eye,
  Filter,
  FolderKanban,
  History,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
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
  executeCandidateAssignment,
  fetchAssignmentEngineOverview,
  manageExistingAssignment,
  previewCandidateAssignment,
  runAutomationRuleNow,
  saveAutomationRule,
  saveReusableRuleTemplate,
  toggleAutomationRuleStatus,
  toggleRuleTemplateActive,
} from '../../services/assignmentEngineService';

const EMPTY_RULE_SET = { groupCombinator: 'AND', groups: [] };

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

export default function CandidateAssignmentEnginePanel({
  candidates = [],
  onNotify,
}) {
  const [subTab, setSubTab] = useState('overview'); // overview | assign | rules | automation | queue | history
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [overview, setOverview] = useState({
    kpis: {
      totalCandidates: 0,
      totalProjects: 0,
      totalTasks: 0,
      totalAssignments: 0,
      activeAssignments: 0,
      reusableRulesCount: 0,
      activeAutomationRules: 0,
      totalRuns: 0,
    },
    projects: [],
    tasks: [],
    assignments: [],
    ruleTemplates: [],
    automationRules: [],
    runs: [],
    logs: [],
  });

  // =========================================================================
  // Assignment Workspace State (Automatic / Rule-Based / Manual + Preview)
  // =========================================================================
  const [assignMode, setAssignMode] = useState('RULE_BASED'); // AUTOMATIC | RULE_BASED | MANUAL
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState([]);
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
    allowReassignRejected: false,
  });
  const [deadline, setDeadline] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [autoRuleName, setAutoRuleName] = useState('');

  // Manual Mode candidate picker state
  const [manualSearch, setManualSearch] = useState('');
  const [manualSelectedUids, setManualSelectedUids] = useState([]);

  // Eligibility Preview & Execution State
  const [previewBusy, setPreviewBusy] = useState(false);
  const [executeBusy, setExecuteBusy] = useState(false);
  const [previewResult, setPreviewResult] = useState(null);
  const [previewTab, setPreviewTab] = useState('selected'); // selected | excluded
  const [previewSearch, setPreviewSearch] = useState('');
  const [checkedPreviewUids, setCheckedPreviewUids] = useState([]);
  const [lastExecutionResult, setLastExecutionResult] = useState(null);

  // Reusable Rule Modal State
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState({
    id: '',
    name: '',
    description: '',
    scope: 'REUSABLE',
    projectId: '',
    active: true,
    isBuiltIn: false,
    ruleSet: EMPTY_RULE_SET,
  });
  const [savingRule, setSavingRule] = useState(false);

  // Queue Management & Reassign Modal State
  const [queueViewMode, setQueueViewMode] = useState('candidate'); // candidate | task
  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatusFilter, setQueueStatusFilter] = useState('ALL');
  const [queueProjectFilter, setQueueProjectFilter] = useState('ALL');
  const [queueBusyId, setQueueBusyId] = useState('');
  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignSearch, setReassignSearch] = useState('');
  const [reassignCandidateUid, setReassignCandidateUid] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  // History / Logs View State
  const [historySubView, setHistorySubView] = useState('runs'); // runs | logs
  const [expandedRunId, setExpandedRunId] = useState('');
  const [autoBusyId, setAutoBusyId] = useState('');

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError('');
    try {
      const res = await fetchAssignmentEngineOverview();
      if (res?.ok) {
        setOverview(res);
        setSelectedProjectId((prev) => prev || res.projects?.[0]?.id || '');
      }
    } catch (err) {
      setError(err?.message || 'Unable to load Assignment & Eligibility Engine data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const projectTasks = useMemo(
    () => (overview.tasks || []).filter((t) => t.projectId === selectedProjectId),
    [overview.tasks, selectedProjectId]
  );

  useEffect(() => {
    setSelectedTaskIds((prev) => {
      const validIds = new Set(projectTasks.map((t) => t.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return projectTasks.filter((t) => t.status === 'ACTIVE').slice(0, 1).map((t) => t.id);
    });
    setPreviewResult(null);
  }, [selectedProjectId, projectTasks]);

  const activeTemplates = useMemo(
    () => (overview.ruleTemplates || []).filter((r) => r.active !== false),
    [overview.ruleTemplates]
  );

  const manualCandidatesFiltered = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    return candidates
      .filter((c) => {
        if (!q) return true;
        const hay = `${c.fullName || ''} ${c.email || ''} ${c.candidateId || ''} ${c.city || ''} ${c.state || ''} ${c.mobile || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 50);
  }, [candidates, manualSearch]);

  const toggleTaskSelection = (taskId) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
    setPreviewResult(null);
  };

  const toggleManualCandidate = (uid) => {
    setManualSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
    setPreviewResult(null);
  };

  // STEP 1: Preview Candidate Eligibility (NEVER mutates!)
  const handleRunPreview = async () => {
    setError('');
    setLastExecutionResult(null);
    if (!selectedProjectId) {
      setError('Please select a project first.');
      return;
    }
    if (selectedTaskIds.length === 0) {
      setError('Please select at least one task under this project.');
      return;
    }
    if (assignMode === 'MANUAL' && manualSelectedUids.length === 0) {
      setError('Select at least one candidate in Manual Assignment mode before previewing.');
      return;
    }

    setPreviewBusy(true);
    try {
      const res = await previewCandidateAssignment({
        mode: assignMode,
        projectId: selectedProjectId,
        taskIds: selectedTaskIds,
        projectRuleTemplateId: assignMode === 'MANUAL' ? '' : projectRuleTemplateId,
        taskRuleTemplateId: assignMode === 'MANUAL' ? '' : taskRuleTemplateId,
        projectRuleSet: assignMode === 'MANUAL' || projectRuleTemplateId ? null : projectRuleSet,
        taskRuleSet: assignMode === 'MANUAL' || taskRuleTemplateId ? null : taskRuleSet,
        manualCandidateUids: assignMode === 'MANUAL' ? manualSelectedUids : [],
        controls,
      });
      setPreviewResult(res);
      setPreviewTab('selected');
      setCheckedPreviewUids((res.selectedCandidates || []).map((c) => c.uid));
    } catch (err) {
      setError(err?.message || 'Unable to evaluate candidate eligibility preview.');
    } finally {
      setPreviewBusy(false);
    }
  };

  // STEP 2: Confirm & Execute Assignment (server re-evaluates eligibility + capacity atomically!)
  const handleConfirmExecute = async () => {
    if (!previewResult) return;
    if (checkedPreviewUids.length === 0) {
      setError('Select at least one eligible candidate from the preview table to confirm assignment.');
      return;
    }
    setExecuteBusy(true);
    setError('');
    try {
      const res = await executeCandidateAssignment({
        mode: assignMode,
        projectId: selectedProjectId,
        taskIds: selectedTaskIds,
        projectRuleTemplateId: assignMode === 'MANUAL' ? '' : projectRuleTemplateId,
        taskRuleTemplateId: assignMode === 'MANUAL' ? '' : taskRuleTemplateId,
        projectRuleSet: assignMode === 'MANUAL' || projectRuleTemplateId ? null : projectRuleSet,
        taskRuleSet: assignMode === 'MANUAL' || taskRuleTemplateId ? null : taskRuleSet,
        manualCandidateUids: assignMode === 'MANUAL' ? manualSelectedUids : [],
        restrictToCandidateUids: checkedPreviewUids,
        controls,
        deadline,
        adminNotes,
      });
      setLastExecutionResult(res);
      setPreviewResult(null);
      setManualSelectedUids([]);
      const shortageNote =
        res.summary?.shortage > 0 ? ` (Shortage: ${res.summary.shortage} candidate(s))` : '';
      onNotify?.(
        `Assigned ${res.summary?.assignedAssignmentsCount || 0} task assignment(s) across ${
          res.summary?.assignedCandidatesCount || 0
        } candidate(s)${shortageNote}.`
      );
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to execute candidate assignments.');
    } finally {
      setExecuteBusy(false);
    }
  };

  // Save Current Configuration as an Automatic Assignment Rule
  const handleSaveAsAutomation = async () => {
    setError('');
    const proj = (overview.projects || []).find((p) => p.id === selectedProjectId);
    const cleanName = autoRuleName.trim() || `Auto Assign — ${proj?.name || 'Project'}`;
    if (!selectedProjectId || selectedTaskIds.length === 0) {
      setError('Select a project and at least one task to save an Automatic Assignment Rule.');
      return;
    }
    setExecuteBusy(true);
    try {
      await saveAutomationRule({
        name: cleanName,
        projectId: selectedProjectId,
        taskIds: selectedTaskIds,
        projectRuleTemplateId,
        taskRuleTemplateId,
        projectRuleSet: projectRuleTemplateId ? EMPTY_RULE_SET : projectRuleSet,
        taskRuleSet: taskRuleTemplateId ? EMPTY_RULE_SET : taskRuleSet,
        controls,
        deadline,
        adminNotes,
        status: 'ACTIVE',
      });
      setAutoRuleName('');
      onNotify?.(`Saved and enabled Automatic Assignment Rule "${cleanName}".`);
      await loadData({ silent: true });
      setSubTab('automation');
    } catch (err) {
      setError(err?.message || 'Unable to save Automatic Assignment Rule.');
    } finally {
      setExecuteBusy(false);
    }
  };

  // Reusable Rule Template CRUD
  const openCreateRuleModal = (duplicateFrom = null) => {
    if (duplicateFrom) {
      setRuleForm({
        id: '',
        name: `${duplicateFrom.name} (Copy)`,
        description: duplicateFrom.description || '',
        scope: duplicateFrom.scope || 'REUSABLE',
        projectId: duplicateFrom.projectId || '',
        active: true,
        isBuiltIn: false,
        ruleSet: JSON.parse(JSON.stringify(duplicateFrom.ruleSet || EMPTY_RULE_SET)),
      });
    } else {
      setRuleForm({
        id: '',
        name: '',
        description: '',
        scope: 'REUSABLE',
        projectId: '',
        active: true,
        isBuiltIn: false,
        ruleSet: EMPTY_RULE_SET,
      });
    }
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (rule) => {
    setRuleForm({
      id: rule.id,
      name: rule.name || '',
      description: rule.description || '',
      scope: rule.scope || 'REUSABLE',
      projectId: rule.projectId || '',
      active: rule.active !== false,
      isBuiltIn: Boolean(rule.isBuiltIn),
      ruleSet: JSON.parse(JSON.stringify(rule.ruleSet || EMPTY_RULE_SET)),
    });
    setRuleModalOpen(true);
  };

  const handleSaveRuleTemplate = async (e) => {
    e.preventDefault();
    setSavingRule(true);
    setError('');
    try {
      await saveReusableRuleTemplate(ruleForm);
      setRuleModalOpen(false);
      onNotify?.(`Saved eligibility rule template "${ruleForm.name}".`);
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to save eligibility rule template.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleRuleActive = async (rule) => {
    try {
      await toggleRuleTemplateActive(rule.id, rule.active === false);
      onNotify?.(
        `Rule "${rule.name}" ${rule.active === false ? 'activated' : 'deactivated'}. Historical assignments unchanged.`
      );
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to update rule status.');
    }
  };

  // Automatic Assignment Rule Actions
  const handleToggleAutoRule = async (rule, nextStatus) => {
    setAutoBusyId(rule.id);
    setError('');
    try {
      await toggleAutomationRuleStatus(rule.id, nextStatus);
      onNotify?.(`Automatic rule "${rule.name}" set to ${nextStatus}.`);
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to update automatic rule status.');
    } finally {
      setAutoBusyId('');
    }
  };

  const handleRunAutoNow = async (rule) => {
    setAutoBusyId(rule.id);
    setError('');
    try {
      const res = await runAutomationRuleNow(rule);
      const shortageMsg = res.summary?.shortage > 0 ? ` — Shortage: ${res.summary.shortage}` : '';
      onNotify?.(
        `Auto rule "${rule.name}" executed: ${res.summary?.assignedAssignmentsCount || 0} assignment(s) across ${
          res.summary?.assignedCandidatesCount || 0
        } candidate(s)${shortageMsg}.`
      );
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to execute automatic rule.');
    } finally {
      setAutoBusyId('');
    }
  };

  // Queue Operational Actions (Pause / Resume / Cancel / Reassign)
  const handleQueueAction = async (assignment, action) => {
    setQueueBusyId(assignment.id);
    setError('');
    try {
      await manageExistingAssignment(assignment.id, { action });
      onNotify?.(`Assignment ${action} completed for ${assignment.candidateName}.`);
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || `Unable to ${action} assignment.`);
    } finally {
      setQueueBusyId('');
    }
  };

  const handleReassignSubmit = async (e) => {
    e.preventDefault();
    if (!reassignTarget || !reassignCandidateUid) return;
    setQueueBusyId(reassignTarget.id);
    setError('');
    try {
      await manageExistingAssignment(reassignTarget.id, {
        action: 'reassign',
        newCandidateUid: reassignCandidateUid,
        reason: reassignReason,
      });
      setReassignTarget(null);
      setReassignCandidateUid('');
      setReassignReason('');
      onNotify?.('Reassigned task to replacement candidate and recorded audit log.');
      await loadData({ silent: true });
    } catch (err) {
      setError(err?.message || 'Unable to reassign candidate.');
    } finally {
      setQueueBusyId('');
    }
  };

  // Filtered Preview Rows
  const previewRows = useMemo(() => {
    if (!previewResult) return [];
    const base =
      previewTab === 'excluded'
        ? previewResult.excludedCandidates || []
        : previewResult.selectedCandidates || [];
    const q = previewSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((c) => {
      const hay = `${c.fullName || ''} ${c.candidateId || ''} ${c.state || ''} ${c.city || ''} ${c.deviceType || ''} ${(c.knownLanguages || []).join(' ')} ${(c.exclusionReasons || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [previewResult, previewTab, previewSearch]);

  // Filtered Queue Assignments
  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return (overview.assignments || []).filter((a) => {
      if (queueProjectFilter !== 'ALL' && a.projectId !== queueProjectFilter) return false;
      if (queueStatusFilter !== 'ALL' && a.status !== queueStatusFilter) return false;
      if (q) {
        const hay = `${a.candidateName || ''} ${a.candidateId || ''} ${a.taskTitle || ''} ${a.projectName || ''} ${a.status || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.assignments, queueProjectFilter, queueStatusFilter, queueSearch]);

  const queueGroupedByTask = useMemo(() => {
    const map = new Map();
    for (const a of filteredQueue) {
      if (!map.has(a.taskId)) {
        map.set(a.taskId, {
          taskId: a.taskId,
          taskTitle: a.taskTitle || a.taskId,
          projectName: a.projectName || 'Project',
          language: a.language || '',
          items: [],
        });
      }
      map.get(a.taskId).items.push(a);
    }
    return Array.from(map.values());
  }, [filteredQueue]);

  const reassignCandidatesList = useMemo(() => {
    const q = reassignSearch.trim().toLowerCase();
    return candidates
      .filter((c) => {
        const uid = c.uid || c.id;
        if (reassignTarget && uid === reassignTarget.candidateUid) return false;
        if (['Suspended', 'Rejected'].includes(c.status)) return false;
        if (!q) return true;
        const hay = `${c.fullName || ''} ${c.email || ''} ${c.candidateId || ''} ${c.city || ''} ${c.state || ''}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 30);
  }, [candidates, reassignSearch, reassignTarget]);

  const kpis = overview.kpis || {};

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="fz-glass-hero flex flex-col justify-between gap-4 rounded-2xl p-4 text-white sm:p-5 md:flex-row md:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#38BDF8]" /> Centralized Eligibility &amp; Assignment Engine
            </span>
          </div>
          <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
            Candidate Assignment &amp; Eligibility Engine
          </h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
            Assign contributors via Automatic Rules, multi-group AND/OR Eligibility Rules, or Manual Selection — with mandatory preview, shortage tracking, duplicate prevention, and server-side capacity enforcement.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="cta"
            size="sm"
            onClick={() => {
              setAssignMode('RULE_BASED');
              setSubTab('assign');
            }}
          >
            <Filter className="h-3.5 w-3.5" /> New Assignment
          </Button>
          <Button variant="primary" size="sm" onClick={() => openCreateRuleModal(null)}>
            <Plus className="h-3.5 w-3.5" /> New Rule Template
          </Button>
          <Button variant="outlineLight" size="sm" disabled={refreshing} onClick={() => loadData({ silent: true })}>
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-800">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} className="text-rose-500 hover:text-rose-800">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Primary Workspace Navigation */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'overview', label: 'Assignment Dashboard', icon: Layers },
          { id: 'assign', label: 'Create Assignment & Preview', icon: UserPlus },
          { id: 'rules', label: `Rule Builder & Templates (${overview.ruleTemplates?.length || 0})`, icon: Filter },
          { id: 'automation', label: `Automatic Rules (${overview.automationRules?.length || 0})`, icon: Bot },
          { id: 'queue', label: `Assignment Queue (${overview.assignments?.length || 0})`, icon: ClipboardList },
          { id: 'history', label: `History & Logs (${overview.runs?.length || 0})`, icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#16324F] text-white shadow-xs'
                  : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <Card className="py-12 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#159BD7]" />
          <p className="mt-2.5 text-xs font-semibold text-[#64748B]">
            Loading projects, tasks, eligibility rules, and assignment queues...
          </p>
        </Card>
      ) : (
        <>
          {/* =============================================================== */}
          {/* TAB 1: OVERVIEW / ASSIGNMENT DASHBOARD                          */}
          {/* =============================================================== */}
          {subTab === 'overview' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
                <KpiCard
                  label="Registered Candidates"
                  value={String(kpis.totalCandidates || candidates.length || 0)}
                  subtitle="Evaluated from live profiles"
                  tone="navy"
                  icon={Users}
                  onClick={() => setSubTab('assign')}
                />
                <KpiCard
                  label="Active Task Assignments"
                  value={String(kpis.activeAssignments || 0)}
                  subtitle={`${kpis.totalAssignments || 0} total assignments`}
                  tone="sky"
                  icon={UserCheck}
                  onClick={() => setSubTab('queue')}
                />
                <KpiCard
                  label="Active Auto-Assign Rules"
                  value={String(kpis.activeAutomationRules || 0)}
                  subtitle={`${kpis.reusableRulesCount || 0} reusable rule templates`}
                  tone="orange"
                  icon={Bot}
                  onClick={() => setSubTab('automation')}
                />
                <KpiCard
                  label="Assignment Runs Executed"
                  value={String(kpis.totalRuns || 0)}
                  subtitle="Audited server-side runs"
                  tone="sky"
                  icon={History}
                  onClick={() => setSubTab('history')}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {[
                  {
                    mode: 'AUTOMATIC',
                    title: 'A. Automatic Assignment',
                    desc: 'Configure project, tasks, eligibility rules, target count, and capacity limits — preview and enable repeatable auto-assignment.',
                    cta: 'Launch Automatic Mode',
                    icon: Bot,
                  },
                  {
                    mode: 'RULE_BASED',
                    title: 'B. Rule-Based Assignment',
                    desc: 'Build multi-group AND/OR conditions across location, languages, devices, KYC, and QC score — preview matching & excluded candidates before confirming.',
                    cta: 'Launch Rule Builder',
                    icon: Filter,
                  },
                  {
                    mode: 'MANUAL',
                    title: 'C. Manual Assignment',
                    desc: 'Search and select one or multiple specific candidates, verify capacity & duplicates in preview, and assign cleanly.',
                    cta: 'Launch Manual Mode',
                    icon: UserPlus,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Card key={item.mode} className="flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-[#16324F]">
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#0E76A8]">
                            <Icon className="h-4 w-4" />
                          </span>
                          <h2 className="font-display text-sm font-bold">{item.title}</h2>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{item.desc}</p>
                      </div>
                      <Button
                        size="sm"
                        variant={item.mode === 'RULE_BASED' ? 'cta' : 'primary'}
                        onClick={() => {
                          setAssignMode(item.mode);
                          setPreviewResult(null);
                          setSubTab('assign');
                        }}
                      >
                        {item.cta}
                      </Button>
                    </Card>
                  );
                })}
              </div>

              {/* Recent Runs Quick Summary */}
              <Card>
                <div className="flex items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
                  <h2 className="font-display text-sm font-bold text-[#16324F]">Recent Assignment Executions</h2>
                  <Button size="sm" variant="outline" onClick={() => setSubTab('history')}>
                    View Full History &amp; Logs
                  </Button>
                </div>
                {(overview.runs || []).length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#64748B]">
                    No assignment engine runs yet. Use <strong>Create Assignment &amp; Preview</strong> to run your first eligibility-verified batch.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                      <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                        <tr>
                          <th className="px-3 py-2">Project &amp; Mode</th>
                          <th className="px-3 py-2">Assigned</th>
                          <th className="px-3 py-2">Shortage</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Executed At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5EAF0]">
                        {(overview.runs || []).slice(0, 6).map((r) => (
                          <tr key={r.runId || r.id}>
                            <td className="px-3 py-2.5">
                              <div className="font-bold text-[#16324F]">{r.projectName || r.projectId}</div>
                              <div className="text-[11px] text-[#64748B]">{r.mode} • {(r.taskTitles || []).length} task(s)</div>
                            </td>
                            <td className="px-3 py-2.5 font-semibold text-[#16324F]">
                              {r.assignedCandidatesCount || 0} cand / {r.assignedAssignmentsCount || 0} assign
                            </td>
                            <td className="px-3 py-2.5">
                              {r.shortage > 0 ? (
                                <Badge variant="warning">Shortage: {r.shortage}</Badge>
                              ) : (
                                <span className="text-[#64748B]">0</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <Badge variant={r.status === 'FAILED' ? 'danger' : r.shortage > 0 ? 'warning' : 'success'}>
                                {r.status || 'COMPLETED'}
                              </Badge>
                            </td>
                            <td className="px-3 py-2.5 text-[#64748B]">{fmtDate(r.createdAtIso)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: CREATE ASSIGNMENT + RULE BUILDER + PREVIEW -> CONFIRM    */}
          {/* =============================================================== */}
          {subTab === 'assign' && (
            <div className="space-y-4">
              {lastExecutionResult && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      Assignment Run Completed ({lastExecutionResult.run?.runId})
                    </div>
                    <Badge variant={lastExecutionResult.summary?.shortage > 0 ? 'warning' : 'success'}>
                      {lastExecutionResult.summary?.assignedCandidatesCount || 0} Candidates Assigned
                      {lastExecutionResult.summary?.shortage > 0
                        ? ` • Shortage: ${lastExecutionResult.summary.shortage}`
                        : ''}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px]">
                    Created <strong>{lastExecutionResult.summary?.assignedAssignmentsCount || 0}</strong> task assignment(s), skipped{' '}
                    <strong>{lastExecutionResult.summary?.skippedDuplicatesCount || 0}</strong> duplicate(s), failed{' '}
                    <strong>{lastExecutionResult.summary?.failedCount || 0}</strong>. Candidates now see their assigned tasks immediately under <strong>My Projects</strong>.
                  </p>
                </div>
              )}

              <Card className="space-y-4">
                {/* Mode Selector */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3.5">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#16324F]">
                      Step 1 — Configure Project, Tasks, Mode &amp; Eligibility Rules
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      Project eligibility, task eligibility, capacity caps, and duplicate prevention are evaluated independently before any assignment is created.
                    </p>
                  </div>
                  <div className="inline-flex rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-1">
                    {[
                      { id: 'AUTOMATIC', label: 'Automatic' },
                      { id: 'RULE_BASED', label: 'Rule-Based' },
                      { id: 'MANUAL', label: 'Manual' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setAssignMode(m.id);
                          setPreviewResult(null);
                        }}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                          assignMode === m.id ? 'bg-[#159BD7] text-white' : 'text-[#16324F] hover:bg-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Project & Tasks Selection */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="lg:col-span-5">
                    <FormSelect
                      label="Select Project"
                      required
                      value={selectedProjectId}
                      onChange={(e) => setSelectedProjectId(e.target.value)}
                      options={(overview.projects || []).map((p) => ({
                        value: p.id,
                        label: `${p.name} (${p.category} • ${p.status})`,
                      }))}
                      placeholder="Select a project..."
                    />
                  </div>
                  <div className="lg:col-span-7">
                    <label className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                      Select Task(s) Under Project <span className="text-[#FF8A35]">*</span>
                    </label>
                    {projectTasks.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2.5 text-xs text-[#64748B]">
                        No tasks found under this project. Create a task under Dataset Projects first.
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                        {projectTasks.map((t) => {
                          const checked = selectedTaskIds.includes(t.id);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => toggleTaskSelection(t.id)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                                checked
                                  ? 'border-[#159BD7] bg-[#EAF7FF] text-[#0E76A8]'
                                  : 'border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7]/50'
                              }`}
                            >
                              <input type="checkbox" readOnly checked={checked} className="pointer-events-none h-3.5 w-3.5" />
                              <span>{t.title}</span>
                              <span className="text-[10px] opacity-75">({t.language})</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Mode-Specific Candidate Selection or Rules */}
                {assignMode === 'MANUAL' ? (
                  <div className="space-y-3 rounded-2xl border border-[#DCE5EE] bg-[#F8FAFC] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[#16324F]">
                          Manual Candidate Selection ({manualSelectedUids.length} selected)
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Search and select one or multiple registered candidates. Capacity and duplicate checks still run in preview.
                        </div>
                      </div>
                      <div className="relative w-full sm:w-72">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                        <input
                          type="text"
                          value={manualSearch}
                          onChange={(e) => setManualSearch(e.target.value)}
                          placeholder="Search name, email, city, mobile..."
                          className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
                        />
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto rounded-xl border border-[#E5EAF0] bg-white">
                      <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                        <thead className="sticky top-0 bg-[#F8FAFC] text-[10px] font-bold uppercase text-[#64748B]">
                          <tr>
                            <th className="w-9 px-3 py-2">Pick</th>
                            <th className="px-3 py-2">Candidate</th>
                            <th className="px-3 py-2">Location</th>
                            <th className="px-3 py-2">Device</th>
                            <th className="px-3 py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5EAF0]">
                          {manualCandidatesFiltered.map((c) => {
                            const uid = c.uid || c.id;
                            const picked = manualSelectedUids.includes(uid);
                            return (
                              <tr
                                key={uid}
                                onClick={() => toggleManualCandidate(uid)}
                                className={`cursor-pointer ${picked ? 'bg-[#EAF7FF]/60' : 'hover:bg-slate-50'}`}
                              >
                                <td className="px-3 py-2">
                                  <input type="checkbox" readOnly checked={picked} className="h-3.5 w-3.5" />
                                </td>
                                <td className="px-3 py-2">
                                  <div className="font-bold text-[#16324F]">{c.fullName || 'Candidate'}</div>
                                  <div className="text-[11px] text-[#64748B]">{c.candidateId || c.email}</div>
                                </td>
                                <td className="px-3 py-2 text-[#475569]">
                                  {[c.city, c.state, c.country].filter(Boolean).join(', ') || '—'}
                                </td>
                                <td className="px-3 py-2 text-[#475569]">
                                  {c.recordingDevice?.deviceType || c.recordingDevice?.deviceCategory || '—'}
                                </td>
                                <td className="px-3 py-2">
                                  <Badge autoStatus>{c.status || 'Pending'}</Badge>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Project-Level Eligibility Rules (Independent) */}
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <FormSelect
                          label="Project Eligibility Rule Template (Optional)"
                          value={projectRuleTemplateId}
                          onChange={(e) => {
                            setProjectRuleTemplateId(e.target.value);
                            setPreviewResult(null);
                          }}
                          options={[
                            { value: '', label: 'Custom Inline Project Rules (Below)' },
                            ...activeTemplates.map((r) => ({ value: r.id, label: `${r.name} (${r.scope})` })),
                          ]}
                        />
                        <FormSelect
                          label="Task-Level Eligibility Rule Template (Optional)"
                          value={taskRuleTemplateId}
                          onChange={(e) => {
                            setTaskRuleTemplateId(e.target.value);
                            setPreviewResult(null);
                          }}
                          options={[
                            { value: '', label: 'Custom Inline Task Rules (Below)' },
                            ...activeTemplates.map((r) => ({ value: r.id, label: `${r.name} (${r.scope})` })),
                          ]}
                        />
                      </div>

                      {!projectRuleTemplateId && (
                        <EligibilityRuleBuilder
                          title="Project-Level Eligibility Rules (AND / OR Groups)"
                          subtitle="Candidates must qualify for the project before task-level rules are evaluated."
                          value={projectRuleSet}
                          onChange={(next) => {
                            setProjectRuleSet(next);
                            setPreviewResult(null);
                          }}
                        />
                      )}

                      {!taskRuleTemplateId && (
                        <EligibilityRuleBuilder
                          title="Task-Level Eligibility Rules (Independent from Project Rules)"
                          subtitle="Optional additional conditions applied strictly to the selected task(s)."
                          value={taskRuleSet}
                          onChange={(next) => {
                            setTaskRuleSet(next);
                            setPreviewResult(null);
                          }}
                          compact
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Capacity, Target, Priority & Controls */}
                <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
                  <div className="mb-3 text-xs font-bold text-[#16324F]">
                    Assignment Limits, Capacity &amp; Priority Controls
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <FormInput
                      label="Target Candidates to Assign"
                      type="number"
                      min="0"
                      value={controls.targetCount}
                      onChange={(e) => {
                        setControls((c) => ({ ...c, targetCount: e.target.value }));
                        setPreviewResult(null);
                      }}
                      placeholder="e.g., 500 (leave blank for all eligible)"
                    />
                    <FormInput
                      label="Max Candidates per Project"
                      type="number"
                      min="0"
                      value={controls.maxCandidatesPerProject}
                      onChange={(e) => {
                        setControls((c) => ({ ...c, maxCandidatesPerProject: e.target.value }));
                        setPreviewResult(null);
                      }}
                      placeholder="0 = unlimited"
                    />
                    <FormInput
                      label="Max Candidates per Task"
                      type="number"
                      min="0"
                      value={controls.maxCandidatesPerTask}
                      onChange={(e) => {
                        setControls((c) => ({ ...c, maxCandidatesPerTask: e.target.value }));
                        setPreviewResult(null);
                      }}
                      placeholder="0 = unlimited"
                    />
                    <FormInput
                      label="Max Active Projects / Candidate"
                      type="number"
                      min="0"
                      value={controls.maxActiveProjectsPerCandidate}
                      onChange={(e) => {
                        setControls((c) => ({ ...c, maxActiveProjectsPerCandidate: e.target.value }));
                        setPreviewResult(null);
                      }}
                      placeholder="e.g., 2"
                    />
                    <FormInput
                      label="Max Active Tasks / Candidate"
                      type="number"
                      min="0"
                      value={controls.maxActiveTasksPerCandidate}
                      onChange={(e) => {
                        setControls((c) => ({ ...c, maxActiveTasksPerCandidate: e.target.value }));
                        setPreviewResult(null);
                      }}
                      placeholder="e.g., 5"
                    />
                    <FormSelect
                      label="Assignment Priority Order"
                      value={controls.priority}
                      onChange={(e) => {
                        setControls((c) => ({ ...c, priority: e.target.value }));
                        setPreviewResult(null);
                      }}
                      options={ASSIGNMENT_PRIORITIES.map((p) => ({ value: p.id, label: p.label }))}
                    />
                    <FormInput
                      label="Deadline Override (Optional)"
                      type="date"
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                    />
                    <FormInput
                      label="Admin Notes for Candidates (Optional)"
                      value={adminNotes}
                      onChange={(e) => setAdminNotes(e.target.value)}
                      placeholder="Batch / priority instructions..."
                    />
                    <div className="flex items-end pb-2">
                      <FormCheckbox
                        id="allow-reassign-rejected"
                        checked={Boolean(controls.allowReassignRejected)}
                        onChange={(e) => {
                          setControls((c) => ({ ...c, allowReassignRejected: e.target.checked }));
                          setPreviewResult(null);
                        }}
                        label="Allow reassigning previously Rejected candidates"
                      />
                    </div>
                  </div>
                </div>

                {/* Action Footer: Preview Candidates (Mandatory Before Execute) + Optional Save Auto Rule */}
                <div className="flex flex-col justify-between gap-3 border-t border-[#E5EAF0] pt-3 sm:flex-row sm:items-center">
                  {assignMode !== 'MANUAL' ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={autoRuleName}
                        onChange={(e) => setAutoRuleName(e.target.value)}
                        placeholder="Auto-rule name (optional)"
                        className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={executeBusy}
                        onClick={handleSaveAsAutomation}
                      >
                        <Bot className="h-3.5 w-3.5 text-[#159BD7]" /> Save &amp; Enable Auto Rule
                      </Button>
                    </div>
                  ) : (
                    <div className="text-xs text-[#64748B]">
                      Opening preview never creates assignments — confirm explicitly in Step 2.
                    </div>
                  )}

                  <Button
                    type="button"
                    size="md"
                    variant="cta"
                    disabled={previewBusy}
                    onClick={handleRunPreview}
                  >
                    {previewBusy ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Evaluating Eligibility...
                      </>
                    ) : (
                      <>
                        <Eye className="h-4 w-4" /> Preview Candidates
                      </>
                    )}
                  </Button>
                </div>
              </Card>

              {/* STEP 2: CANDIDATE ELIGIBILITY PREVIEW TABLE -> CONFIRM ASSIGNMENT */}
              {previewResult && (
                <Card className="space-y-4 border-[#159BD7]/35">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="sky">Preview Only — Not Assigned Yet</Badge>
                        <h2 className="font-display text-base font-bold text-[#16324F]">
                          Step 2 — Candidate Eligibility Preview ({previewResult.project?.name})
                        </h2>
                      </div>
                      <p className="mt-0.5 text-xs text-[#64748B]">
                        Review selected candidates, inspect exclusion reasons, adjust bulk selection if needed, then click <strong>Confirm Assignment</strong>.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="md"
                      variant="cta"
                      disabled={executeBusy || checkedPreviewUids.length === 0}
                      onClick={handleConfirmExecute}
                    >
                      {executeBusy ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" /> Assigning...
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-4 w-4" /> Confirm Assignment ({checkedPreviewUids.length})
                        </>
                      )}
                    </Button>
                  </div>

                  {/* Shortage Alert */}
                  {previewResult.summary?.shortage > 0 && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div>
                        <strong>Candidate Shortage Detected:</strong> Target requested{' '}
                        <strong>{previewResult.summary.requestedTarget}</strong> candidates, but only{' '}
                        <strong>{previewResult.summary.selectedCount}</strong> eligible available candidates match all rules and capacity caps (shortage of{' '}
                        <strong>{previewResult.summary.shortage}</strong>). Confirming will assign strictly the{' '}
                        <strong>{previewResult.summary.selectedCount}</strong> eligible candidates without exceeding limits.
                      </div>
                    </div>
                  )}

                  {/* Full 7-Metric Eligibility Breakdown */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
                    {[
                      { label: 'Total Registered', val: previewResult.summary.totalRegistered, cls: 'bg-slate-50 text-[#16324F]' },
                      { label: 'Matching All Rules', val: previewResult.summary.matchingAllRulesCount, cls: 'bg-sky-50 text-[#0E76A8]' },
                      { label: 'Eligible Available', val: previewResult.summary.availableCount, cls: 'bg-emerald-50 text-emerald-800' },
                      { label: 'Already Assigned', val: previewResult.summary.alreadyAssignedCount, cls: 'bg-amber-50 text-amber-800' },
                      { label: 'Ineligible / Excluded', val: previewResult.excludedCandidates.length, cls: 'bg-rose-50 text-rose-800' },
                      { label: 'Selected to Assign', val: checkedPreviewUids.length, cls: 'bg-[#16324F] text-white' },
                      { label: 'Remaining Shortage', val: previewResult.summary.shortage, cls: previewResult.summary.shortage > 0 ? 'bg-orange-100 text-orange-900' : 'bg-slate-50 text-[#64748B]' },
                    ].map((stat) => (
                      <div key={stat.label} className={`rounded-xl border border-[#E5EAF0] p-2.5 text-center ${stat.cls}`}>
                        <div className="text-lg font-extrabold">{stat.val}</div>
                        <div className="text-[10px] font-semibold opacity-85">{stat.label}</div>
                      </div>
                    ))}
                  </div>

                  {/* Preview Table Filter Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('selected')}
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                          previewTab === 'selected'
                            ? 'bg-emerald-600 text-white'
                            : 'border border-[#E5EAF0] bg-white text-[#16324F]'
                        }`}
                      >
                        Selected Candidates ({previewResult.selectedCandidates.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('excluded')}
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                          previewTab === 'excluded'
                            ? 'bg-rose-600 text-white'
                            : 'border border-[#E5EAF0] bg-white text-[#16324F]'
                        }`}
                      >
                        Excluded Candidates ({previewResult.excludedCandidates.length})
                      </button>
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                      <input
                        type="text"
                        value={previewSearch}
                        onChange={(e) => setPreviewSearch(e.target.value)}
                        placeholder="Search preview table..."
                        className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#16324F]"
                      />
                    </div>
                  </div>

                  <div className="max-h-80 overflow-auto rounded-xl border border-[#E5EAF0]">
                    <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                      <thead className="sticky top-0 bg-[#F8FAFC] text-[10px] font-bold uppercase text-[#64748B]">
                        <tr>
                          {previewTab === 'selected' && (
                            <th className="w-9 px-3 py-2.5">
                              <input
                                type="checkbox"
                                aria-label="Select all preview candidates"
                                checked={
                                  previewResult.selectedCandidates.length > 0 &&
                                  checkedPreviewUids.length === previewResult.selectedCandidates.length
                                }
                                onChange={(e) =>
                                  setCheckedPreviewUids(
                                    e.target.checked ? previewResult.selectedCandidates.map((c) => c.uid) : []
                                  )
                                }
                                className="h-3.5 w-3.5"
                              />
                            </th>
                          )}
                          <th className="px-3 py-2.5">Candidate</th>
                          <th className="px-3 py-2.5">Location</th>
                          <th className="px-3 py-2.5">Device &amp; Languages</th>
                          <th className="px-3 py-2.5">Active Load / QC</th>
                          <th className="px-3 py-2.5">
                            {previewTab === 'selected' ? 'Tasks to Assign' : 'Exclusion Reason(s)'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5EAF0] bg-white">
                        {previewRows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                              No candidates in this view.
                            </td>
                          </tr>
                        ) : (
                          previewRows.map((c) => (
                            <tr key={c.uid} className="hover:bg-[#EAF7FF]/20">
                              {previewTab === 'selected' && (
                                <td className="px-3 py-2.5">
                                  <input
                                    type="checkbox"
                                    checked={checkedPreviewUids.includes(c.uid)}
                                    onChange={(e) =>
                                      setCheckedPreviewUids((prev) =>
                                        e.target.checked ? [...prev, c.uid] : prev.filter((id) => id !== c.uid)
                                      )
                                    }
                                    className="h-3.5 w-3.5"
                                  />
                                </td>
                              )}
                              <td className="px-3 py-2.5">
                                <div className="font-bold text-[#16324F]">{c.fullName}</div>
                                <div className="text-[10px] text-[#64748B]">
                                  {c.candidateId} • {c.accountStatus} • KYC: {c.kycStatus}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-[#475569]">
                                {[c.city, c.state, c.country].filter((v) => v && v !== '—').join(', ') || '—'}
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-[#16324F]">{c.deviceType}</div>
                                <div className="text-[10px] text-[#64748B]">
                                  {(c.knownLanguages || []).join(', ') || '—'}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-[11px] text-[#475569]">
                                <div>
                                  {c.activeProjectsCount} proj • {c.activeTasksCount} task(s)
                                </div>
                                <div>
                                  QC Avg: {c.previousQcScoreAvg !== null && c.previousQcScoreAvg !== undefined ? `${c.previousQcScoreAvg}%` : 'N/A'}
                                </div>
                              </td>
                              <td className="px-3 py-2.5">
                                {previewTab === 'selected' ? (
                                  <Badge variant="success">{(c.assignedTaskIds || []).length} task(s)</Badge>
                                ) : (
                                  <div className="flex flex-wrap gap-1">
                                    {(c.exclusionReasons || []).map((reason, idx) => (
                                      <span
                                        key={idx}
                                        className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-800"
                                      >
                                        {reason}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: REUSABLE RULE TEMPLATES                                  */}
          {/* =============================================================== */}
          {subTab === 'rules' && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3.5">
                <div>
                  <h2 className="font-display text-base font-bold text-[#16324F]">
                    Reusable &amp; Project-Specific Eligibility Rule Templates
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Save, edit, duplicate, or deactivate rule templates. Editing a template never silently alters already-created assignments or historical run snapshots.
                  </p>
                </div>
                <Button size="sm" variant="cta" onClick={() => openCreateRuleModal(null)}>
                  <Plus className="h-3.5 w-3.5" /> Create Rule Template
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(overview.ruleTemplates || []).map((rule) => {
                  const groupCount = rule.ruleSet?.groups?.length || 0;
                  const condCount = (rule.ruleSet?.groups || []).reduce(
                    (acc, g) => acc + (g.conditions?.length || 0),
                    0
                  );
                  return (
                    <div
                      key={rule.id}
                      className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 ${
                        rule.active === false
                          ? 'border-slate-200 bg-slate-50/70 opacity-75'
                          : 'border-[#DCE5EE] bg-white'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-display text-sm font-bold text-[#16324F]">{rule.name}</span>
                          <div className="flex items-center gap-1.5">
                            <Badge variant={rule.isBuiltIn ? 'sky' : 'neutral'}>
                              {rule.isBuiltIn ? 'Built-in' : rule.scope || 'REUSABLE'}
                            </Badge>
                            <Badge variant={rule.active === false ? 'danger' : 'success'}>
                              {rule.active === false ? 'Inactive' : 'Active'}
                            </Badge>
                          </div>
                        </div>
                        {rule.description && (
                          <p className="mt-1 text-xs text-[#64748B]">{rule.description}</p>
                        )}
                        <div className="mt-2 text-[11px] font-semibold text-[#0E76A8]">
                          {groupCount} group(s) ({rule.ruleSet?.groupCombinator || 'AND'}) • {condCount} condition(s)
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2.5">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={rule.active === false}
                          onClick={() => {
                            setAssignMode('RULE_BASED');
                            setProjectRuleTemplateId(rule.id);
                            setPreviewResult(null);
                            setSubTab('assign');
                          }}
                        >
                          Use in Assignment
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => openCreateRuleModal(rule)}>
                          <Copy className="h-3.5 w-3.5" /> Duplicate
                        </Button>
                        {!rule.isBuiltIn && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => openEditRuleModal(rule)}>
                              <Edit3 className="h-3.5 w-3.5" /> Edit
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => handleToggleRuleActive(rule)}>
                              {rule.active === false ? 'Activate' : 'Deactivate'}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* =============================================================== */}
          {/* TAB 4: AUTOMATIC ASSIGNMENT RULES                               */}
          {/* =============================================================== */}
          {subTab === 'automation' && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3.5">
                <div>
                  <h2 className="font-display text-base font-bold text-[#16324F]">
                    Automatic Assignment Rules
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Manage project/task automation rules with capacity limits, priority order, pause/resume controls, and one-click execution.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="cta"
                  onClick={() => {
                    setAssignMode('AUTOMATIC');
                    setSubTab('assign');
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> Configure New Auto Rule
                </Button>
              </div>

              {(overview.automationRules || []).length === 0 ? (
                <div className="py-10 text-center text-xs text-[#64748B]">
                  No automatic assignment rules configured yet. Switch to <strong>Create Assignment &amp; Preview</strong> and click <strong>Save &amp; Enable Auto Rule</strong>.
                </div>
              ) : (
                <div className="space-y-3">
                  {(overview.automationRules || []).map((rule) => {
                    const busy = autoBusyId === rule.id;
                    return (
                      <div
                        key={rule.id}
                        className="flex flex-col justify-between gap-3 rounded-2xl border border-[#DCE5EE] bg-white p-4 sm:flex-row sm:items-center"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display text-sm font-bold text-[#16324F]">{rule.name}</span>
                            <Badge
                              variant={
                                rule.status === 'ACTIVE'
                                  ? 'success'
                                  : rule.status === 'PAUSED'
                                    ? 'warning'
                                    : 'danger'
                              }
                            >
                              {rule.status}
                            </Badge>
                          </div>
                          <div className="text-xs text-[#475569]">
                            Project: <strong>{rule.projectName || rule.projectId}</strong> •{' '}
                            {(rule.taskIds || []).length} task(s) • Priority:{' '}
                            <strong>{rule.controls?.priority || 'LEAST_LOADED'}</strong>
                          </div>
                          <div className="flex flex-wrap gap-2 text-[11px] text-[#64748B]">
                            <span>Target: {rule.controls?.targetCount || 'All eligible'}</span>
                            <span>• Max/Project: {rule.controls?.maxCandidatesPerProject || '∞'}</span>
                            <span>• Max/Task: {rule.controls?.maxCandidatesPerTask || '∞'}</span>
                            <span>• Max Active Tasks/Cand: {rule.controls?.maxActiveTasksPerCandidate || '∞'}</span>
                          </div>
                          {rule.lastRunAtIso && (
                            <div className="text-[11px] text-[#0E76A8]">
                              Last run: {fmtDate(rule.lastRunAtIso)} — {rule.lastRunSummary?.assignedCandidatesCount || 0} assigned
                              {rule.lastRunSummary?.shortage > 0 ? ` (Shortage: ${rule.lastRunSummary.shortage})` : ''}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="cta"
                            disabled={busy || rule.status !== 'ACTIVE'}
                            onClick={() => handleRunAutoNow(rule)}
                          >
                            <PlayCircle className="h-3.5 w-3.5" /> Run Now
                          </Button>
                          {rule.status === 'ACTIVE' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleToggleAutoRule(rule, 'PAUSED')}
                            >
                              <PauseCircle className="h-3.5 w-3.5" /> Pause
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleToggleAutoRule(rule, 'ACTIVE')}
                            >
                              <PlayCircle className="h-3.5 w-3.5 text-emerald-600" /> Resume
                            </Button>
                          )}
                          {rule.status !== 'DISABLED' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => handleToggleAutoRule(rule, 'DISABLED')}
                            >
                              Disable
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {/* =============================================================== */}
          {/* TAB 5: ASSIGNMENT QUEUE (CANDIDATE-WISE & TASK-WISE MANAGEMENT) */}
          {/* =============================================================== */}
          {subTab === 'queue' && (
            <Card className="space-y-4">
              <div className="flex flex-col justify-between gap-3 border-b border-[#E5EAF0] pb-3.5 lg:flex-row lg:items-center">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQueueViewMode('candidate')}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      queueViewMode === 'candidate'
                        ? 'bg-[#16324F] text-white'
                        : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F]'
                    }`}
                  >
                    Candidate-Wise View ({filteredQueue.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueueViewMode('task')}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      queueViewMode === 'task'
                        ? 'bg-[#16324F] text-white'
                        : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F]'
                    }`}
                  >
                    Task-Wise View ({queueGroupedByTask.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter queue by project"
                    value={queueProjectFilter}
                    onChange={(e) => setQueueProjectFilter(e.target.value)}
                    className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#16324F]"
                  >
                    <option value="ALL">All Projects</option>
                    {(overview.projects || []).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter queue by status"
                    value={queueStatusFilter}
                    onChange={(e) => setQueueStatusFilter(e.target.value)}
                    className="rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#16324F]"
                  >
                    <option value="ALL">All Statuses</option>
                    {['Pending', 'Assigned', 'In Progress', 'Submitted', 'Revision Requested', 'Rejected', 'Completed'].map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                  <div className="relative w-full sm:w-52">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                    <input
                      type="text"
                      value={queueSearch}
                      onChange={(e) => setQueueSearch(e.target.value)}
                      placeholder="Search queue..."
                      className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#16324F]"
                    />
                  </div>
                </div>
              </div>

              {queueViewMode === 'candidate' ? (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                    <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-[#64748B]">
                      <tr>
                        <th className="px-3 py-2.5">Candidate</th>
                        <th className="px-3 py-2.5">Project &amp; Task</th>
                        <th className="px-3 py-2.5">Assigned / Deadline</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Manage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAF0] bg-white">
                      {filteredQueue.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                            No assignments match your filters.
                          </td>
                        </tr>
                      ) : (
                        filteredQueue.slice(0, 100).map((a) => {
                          const locked = ['Completed', 'Submitted'].includes(a.status);
                          const busy = queueBusyId === a.id;
                          return (
                            <tr key={a.id} className="hover:bg-[#EAF7FF]/20">
                              <td className="px-3 py-2.5">
                                <div className="font-bold text-[#16324F]">{a.candidateName}</div>
                                <div className="text-[11px] text-[#64748B]">{a.candidateId || a.candidateEmail}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-semibold text-[#16324F]">{a.taskTitle}</div>
                                <div className="text-[11px] text-[#64748B]">{a.projectName} • {a.language}</div>
                              </td>
                              <td className="px-3 py-2.5 text-[11px] text-[#64748B]">
                                <div>Assigned: {fmtDate(a.assignedAtIso || a.assignedAt)}</div>
                                <div>Deadline: {a.deadline || 'None'}</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <Badge autoStatus>{a.status}</Badge>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-right">
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  {!locked && (
                                    <>
                                      {a.status === 'Pending' ? (
                                        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleQueueAction(a, 'resume')}>
                                          Resume
                                        </Button>
                                      ) : (
                                        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleQueueAction(a, 'pause')}>
                                          Pause
                                        </Button>
                                      )}
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        onClick={() => {
                                          setReassignTarget(a);
                                          setReassignCandidateUid('');
                                          setReassignReason('');
                                          setReassignSearch('');
                                        }}
                                      >
                                        Reassign
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="text-rose-600 hover:bg-rose-50"
                                        disabled={busy}
                                        onClick={() => handleQueueAction(a, 'cancel')}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" /> Cancel
                                      </Button>
                                    </>
                                  )}
                                  {locked && (
                                    <span className="text-[11px] font-medium text-[#64748B]">Locked ({a.status})</span>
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
              ) : (
                <div className="space-y-3">
                  {queueGroupedByTask.length === 0 ? (
                    <div className="py-8 text-center text-xs text-[#64748B]">No task assignments found.</div>
                  ) : (
                    queueGroupedByTask.map((grp) => (
                      <div key={grp.taskId} className="rounded-2xl border border-[#DCE5EE] bg-white p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                          <div>
                            <div className="font-bold text-[#16324F]">{grp.taskTitle}</div>
                            <div className="text-[11px] text-[#64748B]">{grp.projectName} • {grp.language}</div>
                          </div>
                          <Badge variant="sky">{grp.items.length} Candidate(s)</Badge>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {grp.items.map((item) => (
                            <span
                              key={item.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF0] bg-[#F8FAFC] px-2.5 py-1 text-[11px]"
                            >
                              <strong className="text-[#16324F]">{item.candidateName}</strong>
                              <Badge autoStatus>{item.status}</Badge>
                            </span>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </Card>
          )}

          {/* =============================================================== */}
          {/* TAB 6: ASSIGNMENT HISTORY & AUDIT LOGS                          */}
          {/* =============================================================== */}
          {subTab === 'history' && (
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3.5">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setHistorySubView('runs')}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      historySubView === 'runs'
                        ? 'bg-[#16324F] text-white'
                        : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F]'
                    }`}
                  >
                    Assignment Runs ({overview.runs?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistorySubView('logs')}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
                      historySubView === 'logs'
                        ? 'bg-[#16324F] text-white'
                        : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F]'
                    }`}
                  >
                    Audit Logs ({overview.logs?.length || 0})
                  </button>
                </div>
              </div>

              {historySubView === 'runs' ? (
                <div className="space-y-2.5">
                  {(overview.runs || []).length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#64748B]">No assignment runs recorded yet.</p>
                  ) : (
                    (overview.runs || []).map((run) => {
                      const runKey = run.runId || run.id;
                      const expanded = expandedRunId === runKey;
                      return (
                        <div key={runKey} className="rounded-xl border border-[#DCE5EE] bg-white p-3.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <strong className="text-[#16324F]">{run.projectName || run.projectId}</strong>
                                <Badge variant="sky">{run.mode}</Badge>
                                <Badge variant={run.status === 'FAILED' ? 'danger' : run.shortage > 0 ? 'warning' : 'success'}>
                                  {run.status || 'COMPLETED'}
                                </Badge>
                              </div>
                              <div className="mt-1 text-[11px] text-[#64748B]">
                                Assigned: <strong>{run.assignedCandidatesCount || 0}</strong> candidates (
                                {run.assignedAssignmentsCount || 0} tasks) • Skipped duplicates:{' '}
                                <strong>{run.skippedDuplicatesCount || 0}</strong> • Failed:{' '}
                                <strong>{run.failedCount || 0}</strong>
                                {run.requestedTarget > 0 ? ` • Target: ${run.requestedTarget} (Shortage: ${run.shortage || 0})` : ''}
                              </div>
                            </div>
                            <div className="text-right text-[11px] text-[#64748B]">
                              <div>{fmtDate(run.createdAtIso)}</div>
                              <div>By: {run.actorEmail || run.actorUid}</div>
                              {(run.failures || []).length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedRunId(expanded ? '' : runKey)}
                                  className="mt-1 font-semibold text-rose-600 hover:underline"
                                >
                                  {expanded ? 'Hide failures' : `View ${run.failures.length} failure(s)`}
                                </button>
                              )}
                            </div>
                          </div>
                          {expanded && (run.failures || []).length > 0 && (
                            <div className="mt-2.5 space-y-1 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-900">
                              {run.failures.map((f, idx) => (
                                <div key={idx}>
                                  <strong>{f.assignmentId}:</strong> {f.reason}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                    <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-[#64748B]">
                      <tr>
                        <th className="px-3 py-2">Timestamp</th>
                        <th className="px-3 py-2">Action</th>
                        <th className="px-3 py-2">Summary</th>
                        <th className="px-3 py-2">Actor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAF0]">
                      {(overview.logs || []).length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-[#64748B]">
                            No assignment audit logs yet.
                          </td>
                        </tr>
                      ) : (
                        (overview.logs || []).map((log) => (
                          <tr key={log.logId || log.id}>
                            <td className="whitespace-nowrap px-3 py-2 text-[11px] text-[#64748B]">{fmtDate(log.createdAtIso)}</td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <Badge variant="neutral">{log.action}</Badge>
                            </td>
                            <td className="px-3 py-2 text-[#16324F]">{log.summary}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-[11px] text-[#64748B]">
                              {log.actorEmail || log.actorUid}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </>
      )}

      {/* CREATE / EDIT REUSABLE RULE TEMPLATE MODAL */}
      <Modal
        isOpen={ruleModalOpen}
        onClose={() => !savingRule && setRuleModalOpen(false)}
        title={ruleForm.id ? `Edit Rule Template — ${ruleForm.name}` : 'Create Eligibility Rule Template'}
        subtitle="Save reusable or project-specific AND/OR eligibility criteria. Historical assignments are never modified."
        size="xl"
      >
        <form onSubmit={handleSaveRuleTemplate} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormInput
              label="Template Name"
              required
              value={ruleForm.name}
              onChange={(e) => setRuleForm((r) => ({ ...r, name: e.target.value }))}
              placeholder="e.g., Verified Android Candidates (UP)"
            />
            <FormSelect
              label="Rule Scope"
              value={ruleForm.scope}
              onChange={(e) => setRuleForm((r) => ({ ...r, scope: e.target.value }))}
              options={[
                { value: 'REUSABLE', label: 'Reusable Across All Projects' },
                { value: 'PROJECT', label: 'Project-Specific Rule' },
              ]}
            />
            {ruleForm.scope === 'PROJECT' && (
              <FormSelect
                label="Associated Project"
                required
                value={ruleForm.projectId}
                onChange={(e) => setRuleForm((r) => ({ ...r, projectId: e.target.value }))}
                options={(overview.projects || []).map((p) => ({ value: p.id, label: p.name }))}
                placeholder="Select project..."
              />
            )}
            <FormInput
              label="Description (Optional)"
              value={ruleForm.description}
              onChange={(e) => setRuleForm((r) => ({ ...r, description: e.target.value }))}
              placeholder="Short operational note..."
            />
          </div>

          <EligibilityRuleBuilder
            title="Eligibility Rule Conditions"
            value={ruleForm.ruleSet}
            onChange={(next) => setRuleForm((r) => ({ ...r, ruleSet: next }))}
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" size="sm" variant="outline" disabled={savingRule} onClick={() => setRuleModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="cta" disabled={savingRule}>
              {savingRule ? 'Saving...' : ruleForm.id ? 'Save Rule Changes' : 'Create Rule Template'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* REASSIGN CANDIDATE MODAL */}
      <Modal
        isOpen={Boolean(reassignTarget)}
        onClose={() => !queueBusyId && setReassignTarget(null)}
        title={reassignTarget ? `Reassign Task — ${reassignTarget.taskTitle}` : ''}
        subtitle={
          reassignTarget
            ? `Currently assigned to ${reassignTarget.candidateName} (${reassignTarget.projectName}). Select an eligible replacement.`
            : ''
        }
      >
        {reassignTarget && (
          <form onSubmit={handleReassignSubmit} className="space-y-4 text-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={reassignSearch}
                onChange={(e) => setReassignSearch(e.target.value)}
                placeholder="Search replacement candidate by name, ID, email, city..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
              />
            </div>

            <div className="max-h-52 divide-y divide-[#E5EAF0] overflow-y-auto rounded-xl border border-[#E5EAF0]">
              {reassignCandidatesList.map((c) => {
                const uid = c.uid || c.id;
                const active = reassignCandidateUid === uid;
                return (
                  <button
                    key={uid}
                    type="button"
                    onClick={() => setReassignCandidateUid(uid)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left ${
                      active ? 'bg-[#EAF7FF] font-semibold text-[#0E76A8]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-[#16324F]">{c.fullName || 'Candidate'}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {c.candidateId || c.email} • {[c.city, c.state].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    {active && <CheckCircle2 className="h-4 w-4 text-[#159BD7]" />}
                  </button>
                );
              })}
            </div>

            <FormTextarea
              label="Reassignment Reason (Optional)"
              rows={2}
              value={reassignReason}
              onChange={(e) => setReassignReason(e.target.value)}
              placeholder="e.g., Candidate unavailable, shifted to replacement..."
            />

            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setReassignTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="cta" disabled={!reassignCandidateUid || Boolean(queueBusyId)}>
                {queueBusyId ? 'Reassigning...' : 'Confirm Reassignment'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
