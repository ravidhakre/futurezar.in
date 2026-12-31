import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ClipboardList,
  Database,
  Edit3,
  Eye,
  Filter,
  FolderKanban,
  HardDrive,
  Layers,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import AsyncPersonSearchPicker from '../../components/common/AsyncPersonSearchPicker';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import SearchableLanguageSelect from '../../components/common/SearchableLanguageSelect';
import {
  FormCheckbox,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import { callUpdateSystemConfig } from '../../services/hrAndAdminService';
import { clearStorageStatusCache } from '../../services/videoStorageAdapter';
import { TASK_QUALITY_PROFILE_OPTIONS } from '../../services/videoQualityAnalyzer';
import { PAYMENT_MODELS } from '../../services/videoQcSegmentClient';
import {
  CAPACITY_MESSAGES,
  fetchAdminSharedCapacityOverview,
  formatCapacityDuration,
} from '../../services/recordingCapacityService';
import {
  DATASET_ASSIGNMENT_STATUSES,
  DATASET_CATEGORIES,
  DATASET_CATEGORY_OPTIONS,
  DATASET_PROJECT_STATUSES,
  DATASET_TASK_STATUSES,
  DEFAULT_MAX_VIDEO_FILE_SIZE_GB,
  DEFAULT_RECORDING_REQUIREMENTS,
  DEFAULT_RESTRICTION_POLICY,
  MAX_B2_UPLOAD_CEILING_GB,
  MIN_CONFIGURABLE_UPLOAD_GB,
  OTHER_DATASET_CATEGORY,
  OWNERSHIP_TYPE_META,
  PROJECT_OWNERSHIP_TYPES,
  READY_TO_USE_RESTRICTION_PRESETS,
  VIDEO_ORIENTATIONS,
  VIDEO_RESOLUTIONS,
  assignCandidateToDatasetTask,
  computeDatasetSummaryMetrics,
  createDatasetProject,
  createDatasetTask,
  formatConfiguredDurationLabel,
  formatProjectLanguagesString,
  normalizeVideoUploadConfig,
  parseProjectLanguageCodes,
  removeDatasetAssignment,
  resolveDatasetProjectCategory,
  resolveEffectiveRestrictions,
  resolveProjectOwnershipType,
  resolveTaskRequiredDuration,
  saveRecordingRestrictionPresets,
  saveVideoUploadConfiguration,
  setDatasetProjectStatus,
  setDatasetTaskStatus,
  updateDatasetAssignmentRestrictions,
  updateDatasetAssignmentStatusByAdmin,
  updateDatasetProject,
  updateDatasetTask,
  validateVideoUploadConfigInput,
} from '../../services/datasetProjectsService';

const INITIAL_DATASET_DATA = {
  projects: [],
  tasks: [],
  assignments: [],
  restrictionPresetsDoc: null,
  videoUploadSettingsDoc: null,
  platformPolicyDoc: null,
};

function createEmptyProjectForm() {
  return {
    id: null,
    name: '',
    description: '',
    category: DATASET_CATEGORIES[0],
    customCategory: '',
    language: 'English',
    languageCodes: ['en'],
    hourlyRateInr: '',
    paymentModel: 'PER_APPROVED_HOUR',
    qcPolicy: {
      minApprovedPct: 50,
      minApprovedDurationSec: 0,
      allowPartialApproval: true,
      partialApprovalEarnsPayment: true,
      maxQcAttempts: 3,
    },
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
  const inheritedCodes = parseProjectLanguageCodes(project?.language || 'English');
  return {
    id: null,
    projectId: project?.id || '',
    title: '',
    description: '',
    instructions: '',
    stepByStepInstructions: '',
    language: formatProjectLanguagesString(inheritedCodes) || project?.language || 'English',
    languageCodes: inheritedCodes,
    requiredDurationMinutes: '',
    deadline: project?.deadline || '',
    status: 'ACTIVE',
    recordingRequirements: {
      ...DEFAULT_RECORDING_REQUIREMENTS,
      ...(project?.recordingRequirements || {}),
    },
    restrictionPolicy: { ...DEFAULT_RESTRICTION_POLICY },
  };
}

function createEmptyPresetForm() {
  return {
    id: null,
    name: '',
    description: '',
    enabled: true,
    resolution: '1080p Full HD',
    orientation: 'Landscape (16:9)',
    enforceResolutionCheck: true,
    enforceAudioCheck: true,
    enforceOrientationCheck: false,
    bypassDeviceCompatibilityGate: false,
    isBuiltIn: false,
  };
}

export default function DatasetProjectsTasksPanel({
  candidates = [],
  initialOwnershipFilter = 'ALL',
  onOpenAssignmentEngine,
  onNotify,
}) {
  const [subTab, setSubTab] = useState('projects'); // 'projects' | 'tasks' | 'assignments'
  const [ownershipFilter, setOwnershipFilter] = useState(initialOwnershipFilter || 'ALL');
  useEffect(() => {
    if (initialOwnershipFilter) setOwnershipFilter(initialOwnershipFilter);
  }, [initialOwnershipFilter]);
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
  const [assignProjectTasksRemote, setAssignProjectTasksRemote] = useState([]);
  const [assignTasksLoading, setAssignTasksLoading] = useState(false);
  const [assignTasksError, setAssignTasksError] = useState('');
  const [assignTasksReloadTick, setAssignTasksReloadTick] = useState(0);

  // Update assignment status modal
  const [editAssignment, setEditAssignment] = useState(null);
  const [editAssignStatus, setEditAssignStatus] = useState('Assigned');
  const [editAssignNotes, setEditAssignNotes] = useState('');
  const [selectedAssignCandidate, setSelectedAssignCandidate] = useState(null);

  // Per-candidate recording restrictions override modal
  const [restrictAssignment, setRestrictAssignment] = useState(null);
  const [restrictForm, setRestrictForm] = useState({
    enabled: true,
    presetId: '',
    presetName: '',
    enforceResolutionCheck: false,
    enforceAudioCheck: true,
    enforceOrientationCheck: false,
    bypassDeviceCompatibilityGate: false,
    notes: '',
  });

  // Reusable Recording Policy Preset CRUD modals
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [presetForm, setPresetForm] = useState(createEmptyPresetForm);
  const [viewPreset, setViewPreset] = useState(null);

  // Super Admin-only Video Upload Configuration (central Firestore setting)
  const [uploadLimitInputGb, setUploadLimitInputGb] = useState(String(DEFAULT_MAX_VIDEO_FILE_SIZE_GB));
  const [savingUploadConfig, setSavingUploadConfig] = useState(false);
  const [uploadConfigError, setUploadConfigError] = useState('');

  // Training & Project Policy Defaults (Default Training Days & Minimum Training Hours)
  const [defaultTrainingDays, setDefaultTrainingDays] = useState('7');
  const [defaultMinHours, setDefaultMinHours] = useState('50');
  const [trainingBaseline, setTrainingBaseline] = useState({ days: '7', hours: '50' });
  const [trainingAuditReason, setTrainingAuditReason] = useState('');
  const [savingTrainingPolicy, setSavingTrainingPolicy] = useState(false);
  const [trainingPolicyError, setTrainingPolicyError] = useState('');

  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  // Admin Shared Capacity Overview & Candidate Contribution Report
  const [capacityReports, setCapacityReports] = useState([]);
  const [capacityLoading, setCapacityLoading] = useState(false);
  const [capacityError, setCapacityError] = useState('');
  const [selectedCapacityProjectId, setSelectedCapacityProjectId] = useState('');

  const loadCapacityOverview = useCallback(async () => {
    setCapacityLoading(true);
    setCapacityError('');
    try {
      const list = await fetchAdminSharedCapacityOverview();
      setCapacityReports(list);
      if (!selectedCapacityProjectId && list.length > 0) {
        setSelectedCapacityProjectId(list[0]?.project?.projectId || '');
      }
    } catch (err) {
      setCapacityError(err?.message || 'Unable to load shared recording capacity report.');
    } finally {
      setCapacityLoading(false);
    }
  }, [selectedCapacityProjectId]);

  useEffect(() => {
    if (subTab === 'capacity') {
      loadCapacityOverview();
    }
  }, [subTab, loadCapacityOverview]);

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
        restrictionPresetsDoc: {
          type: 'doc',
          ref: doc(db, 'system_config', 'recording_restriction_presets'),
        },
        videoUploadSettingsDoc: {
          type: 'doc',
          ref: doc(db, 'system_config', 'video_upload_settings'),
        },
        platformPolicyDoc: {
          type: 'doc',
          ref: doc(db, 'system_config', 'platform_policy'),
        },
      };
    },
    INITIAL_DATASET_DATA,
    []
  );

  const projects = data.projects || [];
  const tasks = data.tasks || [];
  const assignments = data.assignments || [];
  const uploadConfig = useMemo(
    () => normalizeVideoUploadConfig(data.videoUploadSettingsDoc),
    [data.videoUploadSettingsDoc]
  );

  useEffect(() => {
    const cfg = data.platformPolicyDoc;
    if (!cfg) return;
    const nextDays = cfg.defaultTrainingDays !== undefined ? String(cfg.defaultTrainingDays) : '7';
    const nextHours = cfg.defaultMinHours !== undefined ? String(cfg.defaultMinHours) : '50';
    setDefaultTrainingDays(nextDays);
    setDefaultMinHours(nextHours);
    setTrainingBaseline({ days: nextDays, hours: nextHours });
  }, [data.platformPolicyDoc]);

  const isTrainingPolicyDirty =
    String(defaultTrainingDays) !== String(trainingBaseline.days) ||
    String(defaultMinHours) !== String(trainingBaseline.hours);

  const handleSaveTrainingPolicy = async (e) => {
    e.preventDefault();
    setTrainingPolicyError('');
    if (!isTrainingPolicyDirty) return;
    const cleanReason = trainingAuditReason.trim();
    if (cleanReason.length < 5) {
      setTrainingPolicyError('Audit Change Reason (minimum 5 characters) is mandatory when changing training policy.');
      return;
    }
    const parsedDays = Math.max(1, Math.min(60, Math.round(Number(defaultTrainingDays) || 7)));
    const parsedHours = Math.max(1, Math.min(100, Math.round(Number(defaultMinHours) || 50)));
    setSavingTrainingPolicy(true);
    try {
      await callUpdateSystemConfig({
        configId: 'platform_policy',
        reason: cleanReason,
        previousSettings: {
          defaultTrainingDays: Number(trainingBaseline.days) || 7,
          defaultMinHours: Number(trainingBaseline.hours) || 50,
        },
        settings: {
          defaultTrainingDays: parsedDays,
          defaultMinHours: parsedHours,
        },
      });
      setDefaultTrainingDays(String(parsedDays));
      setDefaultMinHours(String(parsedHours));
      setTrainingBaseline({ days: String(parsedDays), hours: String(parsedHours) });
      setTrainingAuditReason('');
      onNotify?.(`Training defaults updated (${parsedDays} days, ${parsedHours} min hours) and logged to audit trail.`);
    } catch (err) {
      setTrainingPolicyError(err?.message || 'Unable to update training configuration.');
    } finally {
      setSavingTrainingPolicy(false);
    }
  };

  useEffect(() => {
    if (uploadConfig.maxVideoFileSizeGb > 0) {
      setUploadLimitInputGb(String(uploadConfig.maxVideoFileSizeGb));
    }
  }, [uploadConfig.maxVideoFileSizeGb]);

  const handleSaveUploadConfig = async (e) => {
    e.preventDefault();
    setUploadConfigError('');
    const check = validateVideoUploadConfigInput(uploadLimitInputGb);
    if (!check.valid) {
      setUploadConfigError(check.error);
      return;
    }
    setSavingUploadConfig(true);
    try {
      const res = await saveVideoUploadConfiguration({
        maxVideoFileSizeGb: check.maxVideoFileSizeGb,
        previousConfig: uploadConfig,
      });
      clearStorageStatusCache();
      onNotify?.(
        `Video Upload Configuration updated to ${res.config.maxVideoFileSizeGb} GB (${res.config.maxFileSizeBytes.toLocaleString()} bytes). Applied immediately across Worker, Firestore rules, and Candidate Portal.`
      );
    } catch (err) {
      setUploadConfigError(err?.message || 'Unable to update Video Upload Configuration.');
    } finally {
      setSavingUploadConfig(false);
    }
  };
  const policyPresets = useMemo(() => {
    const saved = data.restrictionPresetsDoc?.presets;
    if (Array.isArray(saved) && saved.length > 0) return saved;
    return READY_TO_USE_RESTRICTION_PRESETS;
  }, [data.restrictionPresetsDoc]);
  const enabledPresets = useMemo(
    () => policyPresets.filter((p) => p.enabled !== false),
    [policyPresets]
  );

  const metrics = useMemo(
    () => computeDatasetSummaryMetrics({ projects, tasks, assignments }),
    [projects, tasks, assignments]
  );

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const activeDetailProject = useMemo(
    () => (detailProject ? projectMap.get(detailProject.id) || detailProject : null),
    [detailProject, projectMap]
  );

  const detailProjectTasks = useMemo(() => {
    if (!activeDetailProject?.id) return [];
    return tasks.filter((t) => t.projectId === activeDetailProject.id);
  }, [tasks, activeDetailProject]);

  const openProjectTasksTab = (proj) => {
    if (!proj?.id) return;
    setDetailProject(null);
    setProjectFilter(proj.id);
    setStatusFilter('ALL');
    setSearch('');
    setSubTab('tasks');
  };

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

  // Dedicated per-project task fetch when Assign Modal is open so tasks are never hidden by global caps or stale snapshots
  useEffect(() => {
    const pid = String(assignForm.projectId || '').trim();
    if (!assignModalOpen || !pid) {
      setAssignProjectTasksRemote([]);
      setAssignTasksLoading(false);
      setAssignTasksError('');
      return undefined;
    }
    if (!db) {
      setAssignProjectTasksRemote([]);
      setAssignTasksLoading(false);
      setAssignTasksError('');
      return undefined;
    }

    let cancelled = false;
    setAssignTasksLoading(true);
    setAssignTasksError('');

    getDocs(
      query(collection(db, 'dataset_tasks'), where('projectId', '==', pid), limit(200))
    )
      .then((snap) => {
        if (cancelled) return;
        const fetched = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setAssignProjectTasksRemote(fetched);
        setAssignTasksLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setAssignProjectTasksRemote([]);
        setAssignTasksError(err?.message || 'Unable to load recording tasks for this project.');
        setAssignTasksLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [assignModalOpen, assignForm.projectId, assignTasksReloadTick]);

  // Merge live bundle tasks + fresh per-project Firestore query, normalized by projectId (with legacy projectName fallback)
  const tasksForAssignProject = useMemo(() => {
    const pid = String(assignForm.projectId || '').trim();
    if (!pid) return [];
    const selectedProj = projectMap.get(pid);
    const projNameLower = String(selectedProj?.name || '').trim().toLowerCase();

    const byId = new Map();
    const ingest = (list) => {
      for (const t of list || []) {
        if (!t?.id) continue;
        const tPid = String(t.projectId || '').trim();
        const tPname = String(t.projectName || '').trim().toLowerCase();
        const matchesId = tPid === pid;
        const matchesLegacyName = !tPid && projNameLower && tPname === projNameLower;
        if (matchesId || matchesLegacyName) {
          byId.set(t.id, t);
        }
      }
    };

    ingest(tasks);
    ingest(assignProjectTasksRemote);

    const statusWeight = (st) => {
      const upper = String(st || 'ACTIVE').trim().toUpperCase();
      if (upper === 'ACTIVE') return 0;
      if (upper === 'DRAFT') return 1;
      if (upper === 'PAUSED') return 2;
      return 3;
    };

    return Array.from(byId.values()).sort(
      (a, b) =>
        statusWeight(a.status) - statusWeight(b.status) ||
        String(a.title || '').localeCompare(String(b.title || ''))
    );
  }, [tasks, assignProjectTasksRemote, assignForm.projectId, projectMap]);

  const launchAdvancedAssignment = useCallback(
    (view = 'overview', { projectId = '', taskId = '' } = {}) => {
      setAssignModalOpen(false);
      if (typeof onOpenAssignmentEngine === 'function') {
        onOpenAssignmentEngine({ view, projectId, taskId });
      }
    },
    [onOpenAssignmentEngine]
  );

  // Handlers — Projects
  const openCreateProject = () => {
    setProjectForm(createEmptyProjectForm());
    setModalError('');
    setProjectModalOpen(true);
  };

  const openEditProject = (proj) => {
    const savedCategory = String(proj.category || '').trim();
    const isCustomCategory = Boolean(savedCategory) && !DATASET_CATEGORIES.includes(savedCategory);
    const parsedLangCodes = parseProjectLanguageCodes(proj.language || 'English');
    setProjectForm({
      id: proj.id,
      name: proj.name || '',
      description: proj.description || '',
      category: isCustomCategory ? OTHER_DATASET_CATEGORY : savedCategory || DATASET_CATEGORIES[0],
      customCategory: isCustomCategory ? savedCategory : '',
      language: formatProjectLanguagesString(parsedLangCodes) || proj.language || 'English',
      languageCodes: parsedLangCodes,
      hourlyRateInr: proj.hourlyRateInr !== undefined && proj.hourlyRateInr !== null ? String(proj.hourlyRateInr) : '',
      paymentModel: proj.paymentModel || 'PER_APPROVED_HOUR',
      qcPolicy: {
        minApprovedPct: proj.qcPolicy?.minApprovedPct ?? 50,
        minApprovedDurationSec: proj.qcPolicy?.minApprovedDurationSec ?? 0,
        allowPartialApproval: proj.qcPolicy?.allowPartialApproval !== false,
        partialApprovalEarnsPayment: proj.qcPolicy?.partialApprovalEarnsPayment !== false,
        maxQcAttempts: proj.qcPolicy?.maxQcAttempts ?? 3,
      },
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
    setModalError('');

    const resolvedCategory = resolveDatasetProjectCategory(
      projectForm.category,
      projectForm.customCategory
    );
    if (projectForm.category === OTHER_DATASET_CATEGORY && resolvedCategory.length < 2) {
      setModalError('Please enter a custom category name (at least 2 characters).');
      return;
    }

    const resolvedLanguage = formatProjectLanguagesString(projectForm.languageCodes);
    if (!resolvedLanguage) {
      setModalError('Please select at least one language (India or Worldwide) for this project.');
      return;
    }

    const payload = {
      ...projectForm,
      category: resolvedCategory,
      language: resolvedLanguage,
    };

    setBusy(true);
    try {
      if (projectForm.id) {
        await updateDatasetProject(projectForm.id, payload);
        onNotify?.(`Updated project "${projectForm.name}".`);
      } else {
        await createDatasetProject(payload);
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
    const parsedLangCodes = parseProjectLanguageCodes(task.language || 'English');
    setTaskForm({
      id: task.id,
      projectId: task.projectId || '',
      title: task.title || '',
      description: task.description || '',
      instructions: task.instructions || '',
      stepByStepInstructions: task.stepByStepInstructions || '',
      language: formatProjectLanguagesString(parsedLangCodes) || task.language || 'English',
      languageCodes: parsedLangCodes,
      requiredDurationMinutes: durMeta.isConfigured ? String(durMeta.requiredDurationMinutes) : '',
      deadline: task.deadline || '',
      status: task.status || 'ACTIVE',
      recordingRequirements: {
        ...DEFAULT_RECORDING_REQUIREMENTS,
        ...(task.recordingRequirements || {}),
      },
      restrictionPolicy: {
        ...DEFAULT_RESTRICTION_POLICY,
        ...(task.restrictionPolicy || {}),
      },
    });
    setModalError('');
    setTaskModalOpen(true);
  };

  // Handlers — Ready-to-Use Recording Restriction Presets (Create, View, Edit, Toggle, Delete)
  const openCreatePreset = () => {
    setPresetForm(createEmptyPresetForm());
    setModalError('');
    setPresetModalOpen(true);
  };

  const openEditPreset = (preset) => {
    setPresetForm({ ...createEmptyPresetForm(), ...preset });
    setModalError('');
    setPresetModalOpen(true);
  };

  const handleSavePreset = async (e) => {
    e.preventDefault();
    if (!presetForm.name.trim()) {
      setModalError('Policy preset name is required.');
      return;
    }
    setBusy(true);
    setModalError('');
    try {
      const nextItem = {
        ...presetForm,
        id: presetForm.id || `preset-custom-${Date.now().toString(36)}`,
        name: presetForm.name.trim(),
        description: presetForm.description.trim(),
      };
      const exists = policyPresets.some((p) => p.id === nextItem.id);
      const nextList = exists
        ? policyPresets.map((p) => (p.id === nextItem.id ? nextItem : p))
        : [nextItem, ...policyPresets];
      await saveRecordingRestrictionPresets(nextList);
      setPresetModalOpen(false);
      onNotify?.(`Saved recording policy preset "${nextItem.name}".`);
    } catch (err) {
      setModalError(err?.message || 'Unable to save recording policy preset.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePresetEnabled = async (preset) => {
    try {
      const nextList = policyPresets.map((p) =>
        p.id === preset.id ? { ...p, enabled: p.enabled === false } : p
      );
      await saveRecordingRestrictionPresets(nextList);
      onNotify?.(`Policy "${preset.name}" ${preset.enabled === false ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to toggle policy preset.');
    }
  };

  const handleDeletePreset = async (preset) => {
    try {
      const nextList = policyPresets.filter((p) => p.id !== preset.id);
      await saveRecordingRestrictionPresets(nextList);
      onNotify?.(`Deleted recording policy preset "${preset.name}".`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to delete policy preset.');
    }
  };

  const handleRestoreDefaultPresets = async () => {
    try {
      await saveRecordingRestrictionPresets(READY_TO_USE_RESTRICTION_PRESETS);
      onNotify?.('Restored built-in ready-to-use recording policy presets.');
    } catch (err) {
      onNotify?.(err?.message || 'Unable to restore default presets.');
    }
  };

  // Handlers — Per-Candidate Assignment Recording Restrictions Override
  const openAssignmentRestrictions = (assignment) => {
    const existing = assignment.restrictionOverrides;
    const eff = resolveEffectiveRestrictions(assignment);
    setRestrictAssignment(assignment);
    setRestrictForm({
      enabled: existing ? existing.enabled !== false : true,
      presetId: existing?.presetId || '',
      presetName: existing?.presetName || '',
      enforceResolutionCheck: existing ? existing.enforceResolutionCheck !== false : eff.enforceResolutionCheck,
      enforceAudioCheck: existing ? existing.enforceAudioCheck !== false : eff.enforceAudioCheck,
      enforceOrientationCheck: existing ? Boolean(existing.enforceOrientationCheck) : eff.enforceOrientationCheck,
      bypassDeviceCompatibilityGate: existing
        ? Boolean(existing.bypassDeviceCompatibilityGate)
        : eff.bypassDeviceCompatibilityGate,
      notes: existing?.notes || '',
    });
    setModalError('');
  };

  const applyPresetToRestrictionForm = (presetId) => {
    const found = policyPresets.find((p) => p.id === presetId);
    if (!found) {
      setRestrictForm((prev) => ({ ...prev, presetId: '', presetName: 'Custom Override' }));
      return;
    }
    setRestrictForm((prev) => ({
      ...prev,
      enabled: true,
      presetId: found.id,
      presetName: found.name,
      enforceResolutionCheck: found.enforceResolutionCheck !== false,
      enforceAudioCheck: found.enforceAudioCheck !== false,
      enforceOrientationCheck: Boolean(found.enforceOrientationCheck),
      bypassDeviceCompatibilityGate: Boolean(found.bypassDeviceCompatibilityGate),
    }));
  };

  const handleSaveAssignmentRestrictions = async (e) => {
    e.preventDefault();
    if (!restrictAssignment) return;
    setBusy(true);
    setModalError('');
    try {
      await updateDatasetAssignmentRestrictions({
        assignmentId: restrictAssignment.id,
        restrictionOverrides: restrictForm,
      });
      setRestrictAssignment(null);
      onNotify?.(
        `Updated recording restrictions for ${restrictAssignment.candidateName} (${restrictAssignment.taskTitle}). Candidate view updated live.`
      );
    } catch (err) {
      setModalError(err?.message || 'Unable to save candidate restrictions.');
    } finally {
      setBusy(false);
    }
  };

  const handleClearAssignmentRestrictions = async (assignment) => {
    setBusy(true);
    setModalError('');
    try {
      await updateDatasetAssignmentRestrictions({
        assignmentId: assignment.id,
        restrictionOverrides: null,
      });
      setRestrictAssignment(null);
      onNotify?.(`Removed custom restriction override for ${assignment.candidateName}. Task defaults restored.`);
    } catch (err) {
      setModalError(err?.message || 'Unable to reset candidate restrictions.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTask = async (e) => {
    e.preventDefault();
    setModalError('');
    const resolvedLanguage = formatProjectLanguagesString(taskForm.languageCodes);
    if (!resolvedLanguage) {
      setModalError('Please select at least one language for this recording task.');
      return;
    }
    const payload = {
      ...taskForm,
      language: resolvedLanguage,
    };
    setBusy(true);
    try {
      const parentProject = projectMap.get(taskForm.projectId);
      if (taskForm.id) {
        await updateDatasetTask(taskForm.id, payload);
        onNotify?.(`Updated recording task "${taskForm.title}".`);
      } else {
        if (!parentProject) throw new Error('Select a valid parent project first.');
        await createDatasetTask(parentProject, payload);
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
    setSelectedAssignCandidate(null);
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
      const task =
        tasksForAssignProject.find((t) => t.id === assignForm.taskId) ||
        tasks.find((t) => t.id === assignForm.taskId);
      const project = projectMap.get(assignForm.projectId) || (task ? projectMap.get(task.projectId) : null);
      const candidate =
        (selectedAssignCandidate && (selectedAssignCandidate.uid || selectedAssignCandidate.id) === assignForm.candidateUid
          ? selectedAssignCandidate
          : null) || candidates.find((c) => (c.uid || c.id) === assignForm.candidateUid);
      if (!project || !task) throw new Error('Select a valid project and recording task.');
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
          <Button variant="outlineLight" size="sm" onClick={() => openAssignModal(null)} disabled={projects.length === 0}>
            <UserPlus className="h-3.5 w-3.5" /> Assign Candidate
          </Button>
          {typeof onOpenAssignmentEngine === 'function' && (
            <Button
              variant="primary"
              size="sm"
              onClick={() =>
                launchAdvancedAssignment('overview', {
                  projectId: projectFilter !== 'ALL' ? projectFilter : '',
                })
              }
            >
              <Layers className="h-3.5 w-3.5" /> Advanced Assignment
            </Button>
          )}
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
              { id: 'capacity', label: 'Shared Capacity' },
              { id: 'policies', label: `Recording Policies (${policyPresets.length})` },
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
                          <button
                            type="button"
                            onClick={() => setDetailProject(p)}
                            className="group text-left font-bold text-[#16324F] transition-colors hover:text-[#159BD7] hover:underline focus:outline-none focus:underline"
                            title={`View ${p.name} and its ${projTasksCount} task(s)`}
                          >
                            {p.name}
                          </button>
                          <div className="text-[11px] text-[#64748B]">{p.category}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                            {OWNERSHIP_TYPE_META[ow]?.shortLabel || ow}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-medium text-[#16324F]">{p.ownerOrganization || p.ownerName || '—'}</div>
                          <div className="text-[11px] text-[#64748B]">
                            {p.language}
                            {Number(p.hourlyRateInr) > 0 && (
                              <span className="ml-1.5 font-bold text-emerald-700">
                                • ₹{Number(p.hourlyRateInr).toLocaleString('en-IN')}/hr
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <button
                            type="button"
                            onClick={() => setDetailProject(p)}
                            className="text-left font-semibold text-[#159BD7] hover:text-[#0E76A8] hover:underline focus:outline-none"
                            title={`Open tasks list for ${p.name}`}
                          >
                            {projTasksCount} task(s) • {projAssignments.length} assigned
                          </button>
                          <div className="mt-0.5 text-[10px] text-[#64748B]">
                            {projSubmitted} sub • {projCompleted} done • {projRevision} rev • {projRejected} rej
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[#64748B]">
                          {p.deadline || 'No deadline'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <div className="flex flex-col items-start gap-1">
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
                            {String(p.capacityStatus || '').toUpperCase() === 'CAPACITY_FULL' && (
                              <Badge variant="warning">
                                {CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE}
                              </Badge>
                            )}
                          </div>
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
          <div className="mt-4 space-y-3">
            {projectFilter !== 'ALL' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF]/70 px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-[#16324F]">
                  <FolderKanban className="h-4 w-4 text-[#159BD7]" />
                  <span>
                    Showing tasks for project:{' '}
                    <strong className="text-[#0E76A8]">
                      {projectMap.get(projectFilter)?.name || 'Selected Project'}
                    </strong>{' '}
                    ({filteredTasks.length})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {projectMap.get(projectFilter) && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => openCreateTask(projectMap.get(projectFilter))}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Task to Project
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setProjectFilter('ALL')}>
                    Show All Projects
                  </Button>
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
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
          </div>
        )}

        {/* VIEW 3: CANDIDATE ASSIGNMENTS */}
        {subTab === 'assignments' && (
          <div className="mt-4 space-y-3">
            {typeof onOpenAssignmentEngine === 'function' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#159BD7]/25 bg-[#F4FAFF] px-3.5 py-2.5 text-xs">
                <div>
                  <div className="font-bold text-[#16324F]">
                    Need Bulk, Rule-Based, or Automatic Assignment?
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Assign individual candidates here, or launch the centralized Advanced Assignment Engine for large-scale operations.
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => openAssignModal(null)} disabled={projects.length === 0}>
                    <UserPlus className="h-3.5 w-3.5" /> Individual
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      launchAdvancedAssignment('manual-bulk', {
                        projectId: projectFilter !== 'ALL' ? projectFilter : '',
                      })
                    }
                  >
                    <Users className="h-3.5 w-3.5 text-[#159BD7]" /> Bulk Manual
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      launchAdvancedAssignment('rule-based', {
                        projectId: projectFilter !== 'ALL' ? projectFilter : '',
                      })
                    }
                  >
                    <Filter className="h-3.5 w-3.5 text-[#159BD7]" /> Rule-Based
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      launchAdvancedAssignment('automation', {
                        projectId: projectFilter !== 'ALL' ? projectFilter : '',
                      })
                    }
                  >
                    <Bot className="h-3.5 w-3.5" /> Automatic
                  </Button>
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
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
                          <div className="flex flex-col items-start gap-1">
                            <Badge autoStatus>{a.status}</Badge>
                            {a.restrictionOverrides?.enabled && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[#159BD7]/30 bg-[#EAF7FF] px-1.5 py-0.5 text-[10px] font-bold text-[#0E76A8]">
                                <SlidersHorizontal className="h-2.5 w-2.5" />
                                {!a.restrictionOverrides.enforceResolutionCheck
                                  ? 'Resolution Bypassed'
                                  : a.restrictionOverrides.presetName || 'Custom Policy'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant={a.restrictionOverrides?.enabled ? 'primary' : 'outline'}
                              onClick={() => openAssignmentRestrictions(a)}
                              title="Configure or bypass resolution, audio, or device checks for this specific candidate"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" /> Restrictions
                            </Button>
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
          </div>
        )}

        {/* VIEW 3B: SHARED RECORDING CAPACITY & CANDIDATE CONTRIBUTION OVERVIEW */}
        {subTab === 'capacity' && (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#16324F]">
                  Shared Project &amp; Task Recording Capacity Accounting
                </h3>
                <p className="text-[11px] text-[#64748B]">
                  Tracks shared cumulative submitted duration, live reserved sessions, remaining capacity, QC-approved vs QC-rejected durations, and PII-safe candidate contributions.
                </p>
              </div>
              <Button size="sm" variant="outline" disabled={capacityLoading} onClick={loadCapacityOverview}>
                <RotateCcw className={`h-3.5 w-3.5 ${capacityLoading ? 'animate-spin' : ''}`} /> Refresh Capacity
              </Button>
            </div>

            {capacityError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {capacityError}
              </div>
            )}

            {capacityLoading ? (
              <div className="py-10 text-center text-xs text-[#64748B]">
                <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#159BD7]" />
                <p className="mt-2">Calculating live shared capacity &amp; candidate contributions...</p>
              </div>
            ) : capacityReports.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#CBD5E1] py-8 text-center text-xs text-[#64748B]">
                No dataset projects found for shared capacity tracking.
              </div>
            ) : (() => {
              const activeRep =
                capacityReports.find((r) => r.project?.projectId === selectedCapacityProjectId) ||
                capacityReports[0];
              const pCap = activeRep?.project || {};
              return (
                <div className="space-y-4">
                  {/* Project Selector */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-[#16324F]">Select Project:</span>
                    <select
                      value={pCap.projectId || ''}
                      onChange={(e) => setSelectedCapacityProjectId(e.target.value)}
                      className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F]"
                    >
                      {capacityReports.map((r) => (
                        <option key={r.project?.projectId} value={r.project?.projectId}>
                          {r.project?.projectName} ({r.project?.capacityStatus === 'CAPACITY_FULL' ? 'Recording Capacity Completed' : r.project?.capacityStatus || 'ACTIVE'})
                        </option>
                      ))}
                    </select>
                    <Badge variant={pCap.capacityStatus === 'CAPACITY_FULL' ? 'warning' : 'success'}>
                      {pCap.capacityStatus === 'CAPACITY_FULL'
                        ? CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE
                        : pCap.capacityStatus || 'ACTIVE'}
                    </Badge>
                    {pCap.capacityCompletedAtIso && (
                      <span className="text-[11px] font-semibold text-amber-800">
                        Completed: {new Date(pCap.capacityCompletedAtIso).toLocaleString('en-IN')}
                      </span>
                    )}
                  </div>

                  {/* Project-Level Capacity Cards */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8 text-xs">
                    <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#64748B]">Total Capacity</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                        {pCap.hasCapacityLimit ? formatCapacityDuration(pCap.totalCapacitySec) : 'Unlimited'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#0E76A8]">Submitted</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-[#0E76A8]">
                        {formatCapacityDuration(pCap.submittedDurationSec)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5">
                      <div className="text-[10px] font-bold uppercase text-amber-700">Reserved</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-amber-800">
                        {formatCapacityDuration(pCap.reservedDurationSec)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#E5EAF0] bg-white p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#64748B]">Remaining</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                        {pCap.hasCapacityLimit ? formatCapacityDuration(pCap.remainingCapacitySec ?? 0) : 'Unlimited'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
                      <div className="text-[10px] font-bold uppercase text-emerald-700">QC Approved</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-emerald-800">
                        {formatCapacityDuration(pCap.approvedDurationSec)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-2.5">
                      <div className="text-[10px] font-bold uppercase text-rose-700">QC Rejected</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-rose-800">
                        {formatCapacityDuration(pCap.rejectedDurationSec)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#64748B]">Candidates</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                        {pCap.participatingCandidatesCount || 0}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#64748B]">Submissions</div>
                      <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                        {pCap.submissionsCount || 0}
                      </div>
                    </div>
                  </div>

                  {/* Task-Level Shared Capacity Breakdown */}
                  <div className="rounded-2xl border border-[#E5EAF0] bg-white p-3.5">
                    <div className="mb-2 font-display text-xs font-bold uppercase tracking-wider text-[#16324F]">
                      Task-Level Shared Capacity ({(activeRep?.tasks || []).length})
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-[#64748B]">
                          <tr>
                            <th className="px-3 py-2">Task</th>
                            <th className="px-3 py-2">Capacity</th>
                            <th className="px-3 py-2">Submitted</th>
                            <th className="px-3 py-2">Reserved</th>
                            <th className="px-3 py-2">Remaining</th>
                            <th className="px-3 py-2">Approved / Rejected</th>
                            <th className="px-3 py-2">Participants</th>
                            <th className="px-3 py-2">Capacity Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5EAF0]">
                          {(activeRep?.tasks || []).map((t) => (
                            <tr key={t.taskId}>
                              <td className="px-3 py-2 font-semibold text-[#16324F]">{t.taskTitle}</td>
                              <td className="px-3 py-2">{t.hasCapacityLimit ? formatCapacityDuration(t.totalCapacitySec) : 'Unlimited'}</td>
                              <td className="px-3 py-2 font-semibold text-[#0E76A8]">{formatCapacityDuration(t.submittedDurationSec)}</td>
                              <td className="px-3 py-2 text-amber-700">{formatCapacityDuration(t.reservedDurationSec)}</td>
                              <td className="px-3 py-2 font-semibold">{t.hasCapacityLimit ? formatCapacityDuration(t.remainingCapacitySec ?? 0) : 'Unlimited'}</td>
                              <td className="px-3 py-2">
                                <span className="text-emerald-700">{formatCapacityDuration(t.approvedDurationSec)}</span>
                                {' / '}
                                <span className="text-rose-700">{formatCapacityDuration(t.rejectedDurationSec)}</span>
                              </td>
                              <td className="px-3 py-2">{t.participatingCandidatesCount || 0} ({t.submissionsCount || 0} clips)</td>
                              <td className="px-3 py-2">
                                <Badge variant={t.capacityStatus === 'CAPACITY_FULL' ? 'warning' : 'success'}>
                                  {t.capacityStatus === 'CAPACITY_FULL'
                                    ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE
                                    : t.capacityStatus}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Candidate-Wise Contribution Breakdown (PII-Free) */}
                  <div className="rounded-2xl border border-[#E5EAF0] bg-white p-3.5">
                    <div className="mb-2 font-display text-xs font-bold uppercase tracking-wider text-[#16324F]">
                      Candidate-Wise Contributions ({(activeRep?.candidateContributions || []).length}) — PII Redacted
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F8FAFC] text-[10px] font-bold uppercase text-[#64748B]">
                          <tr>
                            <th className="px-3 py-2">Candidate</th>
                            <th className="px-3 py-2">Sessions</th>
                            <th className="px-3 py-2">Submitted</th>
                            <th className="px-3 py-2">QC Approved</th>
                            <th className="px-3 py-2">QC Rejected</th>
                            <th className="px-3 py-2">Task Breakdown</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5EAF0]">
                          {(activeRep?.candidateContributions || []).length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-5 text-center text-[#64748B]">
                                No candidate recording contributions submitted for this project yet.
                              </td>
                            </tr>
                          ) : (
                            (activeRep?.candidateContributions || []).map((c) => (
                              <tr key={c.candidateUid}>
                                <td className="px-3 py-2">
                                  <div className="font-semibold text-[#16324F]">{c.candidateName}</div>
                                  <div className="font-mono text-[10px] text-[#64748B]">{c.candidateId}</div>
                                </td>
                                <td className="px-3 py-2">{c.sessionsCount}</td>
                                <td className="px-3 py-2 font-semibold text-[#0E76A8]">
                                  {formatCapacityDuration(c.submittedDurationSec)}
                                </td>
                                <td className="px-3 py-2 text-emerald-700">
                                  {formatCapacityDuration(c.approvedDurationSec)}
                                </td>
                                <td className="px-3 py-2 text-rose-700">
                                  {formatCapacityDuration(c.rejectedDurationSec)}
                                </td>
                                <td className="px-3 py-2 text-[11px] text-[#475569]">
                                  {(c.taskContributions || [])
                                    .map((tc) => `${tc.taskTitle}: ${formatCapacityDuration(tc.submittedDurationSec)} (${tc.sessionsCount})`)
                                    .join(' • ') || '—'}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* VIEW 4: VIDEO UPLOAD CONFIGURATION & READY-TO-USE RECORDING POLICIES */}
        {subTab === 'policies' && (
          <div className="mt-4 space-y-5">
            {/* Super Admin-Only Central Video Upload Configuration */}
            <div className="rounded-2xl border border-[#159BD7]/30 bg-white p-4 shadow-xs sm:p-5">
              <div className="flex flex-col justify-between gap-3 border-b border-[#E5EAF0] pb-3.5 sm:flex-row sm:items-center">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <HardDrive className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-sm font-bold text-[#16324F]">
                        Video Upload Configuration
                      </h2>
                      <Badge variant={uploadConfig.invalid ? 'danger' : uploadConfig.configured ? 'success' : 'sky'}>
                        {uploadConfig.invalid
                          ? 'Invalid — Fail-Closed'
                          : uploadConfig.configured
                            ? 'Live Firestore Policy'
                            : 'Default Initial (10 GB)'}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">
                      Central Super Admin-only upload ceiling enforced simultaneously by Candidate UI, Cloudflare Worker, and Firestore Security Rules without code redeployment.
                    </p>
                  </div>
                </div>
                <div className="shrink-0 rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-3.5 py-2 text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#0E76A8]">
                    Current Active Limit
                  </div>
                  <div className="font-display text-base font-extrabold text-[#16324F]">
                    {uploadConfig.invalid ? 'Blocked (Invalid)' : `${uploadConfig.maxVideoFileSizeGb} GB`}
                  </div>
                  {!uploadConfig.invalid && (
                    <div className="text-[10px] text-[#475569]">
                      {uploadConfig.maxFileSizeBytes.toLocaleString()} bytes
                    </div>
                  )}
                </div>
              </div>

              <form onSubmit={handleSaveUploadConfig} className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-end">
                <div className="lg:col-span-5">
                  <FormInput
                    label="Maximum Video File Size (GB)"
                    type="number"
                    step="0.5"
                    min={String(MIN_CONFIGURABLE_UPLOAD_GB)}
                    max={String(MAX_B2_UPLOAD_CEILING_GB)}
                    required
                    value={uploadLimitInputGb}
                    onChange={(e) => {
                      setUploadLimitInputGb(e.target.value);
                      setUploadConfigError('');
                    }}
                    placeholder="10"
                  />
                  <p className="mt-1 text-[10px] text-[#64748B]">
                    Positive values up to Backblaze B2 technical ceiling: <strong>10 TB ({MAX_B2_UPLOAD_CEILING_GB.toLocaleString()} GB)</strong>. Minimum file size: any non-empty file (&gt; 0 bytes). Minimum duration retained: <strong>1 minute</strong>.
                  </p>
                </div>

                <div className="flex items-center gap-2 lg:col-span-3">
                  <Button type="submit" size="sm" variant="cta" disabled={savingUploadConfig} className="w-full sm:w-auto">
                    <Save className="h-3.5 w-3.5" />
                    {savingUploadConfig ? 'Saving...' : 'Save / Update'}
                  </Button>
                </div>

                <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-[11px] text-[#475569] lg:col-span-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#16324F]">Last Updated:</span>
                    <span>
                      {uploadConfig.updatedAtIso
                        ? new Date(uploadConfig.updatedAtIso).toLocaleString()
                        : 'Using initial 10 GB default'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#16324F]">Updated By:</span>
                    <span className="truncate">
                      {uploadConfig.updatedByName || uploadConfig.updatedByEmail || 'System Default'}
                      {uploadConfig.updatedByUid ? ` (${uploadConfig.updatedByUid.slice(0, 8)}…)` : ''}
                    </span>
                  </div>
                </div>

                {uploadConfigError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 lg:col-span-12">
                    {uploadConfigError}
                  </div>
                )}
              </form>
            </div>

            {/* TRAINING & PROJECT CONFIGURATION (Moved from Platform Settings — Audited) */}
            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-3.5">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#0E76A8]">
                    <SlidersHorizontal className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h2 className="font-display text-sm font-bold text-[#16324F]">
                      Training &amp; Project Configuration
                    </h2>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">
                      Default onboarding training duration and minimum hours applied to new project schedules. Changes are audit-logged with actor, timestamp, old/new values, and reason.
                    </p>
                  </div>
                </div>
                <Badge variant="sky">
                  Active: {trainingBaseline.days} days • {trainingBaseline.hours} hrs
                </Badge>
              </div>

              <form onSubmit={handleSaveTrainingPolicy} className="mt-4 space-y-3.5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:max-w-xl">
                  <FormInput
                    label="Default Training Days"
                    type="number"
                    min="1"
                    max="60"
                    value={defaultTrainingDays}
                    onChange={(e) => {
                      setDefaultTrainingDays(e.target.value);
                      setTrainingPolicyError('');
                    }}
                  />
                  <FormInput
                    label="Minimum Training Hours"
                    type="number"
                    min="1"
                    max="100"
                    value={defaultMinHours}
                    onChange={(e) => {
                      setDefaultMinHours(e.target.value);
                      setTrainingPolicyError('');
                    }}
                  />
                </div>

                {isTrainingPolicyDirty && (
                  <div className="space-y-3 rounded-xl border border-[#159BD7]/25 bg-[#F4FAFF] p-3.5">
                    <FormInput
                      label="Audit Change Reason (Mandatory)"
                      required
                      value={trainingAuditReason}
                      onChange={(e) => {
                        setTrainingAuditReason(e.target.value);
                        setTrainingPolicyError('');
                      }}
                      placeholder="Enter reason for changing training policy defaults (min 5 characters)..."
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="submit" size="sm" variant="primary" disabled={savingTrainingPolicy}>
                        <Save className="h-3.5 w-3.5" />
                        {savingTrainingPolicy ? 'Saving...' : 'Save Training Configuration'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDefaultTrainingDays(trainingBaseline.days);
                          setDefaultMinHours(trainingBaseline.hours);
                          setTrainingAuditReason('');
                          setTrainingPolicyError('');
                        }}
                      >
                        Discard Changes
                      </Button>
                    </div>
                  </div>
                )}

                {trainingPolicyError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    {trainingPolicyError}
                  </div>
                )}
              </form>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#159BD7]/20 bg-[#EAF7FF]/55 p-3.5 text-xs">
              <div>
                <div className="font-bold text-[#16324F]">
                  Ready-to-Use Recording Restriction Presets
                </div>
                <p className="mt-0.5 text-[11px] text-[#475569]">
                  Create, view, edit, enable/disable, or delete reusable restriction policies. Apply any preset to a Task or bypass Resolution / Audio / Device Gate for an individual candidate under <strong>Candidate Assignments → Restrictions</strong>.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={handleRestoreDefaultPresets}>
                  <RotateCcw className="h-3.5 w-3.5" /> Restore Defaults
                </Button>
                <Button size="sm" variant="cta" onClick={openCreatePreset}>
                  <Plus className="h-3.5 w-3.5" /> New Policy Preset
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {policyPresets.map((preset) => (
                <div
                  key={preset.id}
                  className={`rounded-2xl border p-4 text-xs transition ${
                    preset.enabled === false
                      ? 'border-slate-200 bg-slate-50/75 opacity-75'
                      : 'border-[#E5EAF0] bg-white shadow-xs'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="font-display text-sm font-bold text-[#16324F]">{preset.name}</h3>
                        <Badge variant={preset.enabled === false ? 'neutral' : 'success'}>
                          {preset.enabled === false ? 'Disabled' : 'Enabled'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#64748B]">
                        {preset.description || 'Reusable recording restriction policy.'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                    <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[#16324F]">
                      Target: {preset.resolution} • {preset.orientation}
                    </span>
                    <span
                      className={`rounded-lg px-2 py-0.5 ${
                        preset.enforceResolutionCheck !== false
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      Resolution Check: {preset.enforceResolutionCheck !== false ? 'Enforced' : 'Bypassed'}
                    </span>
                    <span
                      className={`rounded-lg px-2 py-0.5 ${
                        preset.enforceAudioCheck !== false
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      Audio Check: {preset.enforceAudioCheck !== false ? 'Enforced' : 'Bypassed'}
                    </span>
                    <span
                      className={`rounded-lg px-2 py-0.5 ${
                        preset.bypassDeviceCompatibilityGate
                          ? 'bg-orange-50 text-[#C85A0E] border border-orange-200'
                          : 'bg-sky-50 text-[#0E76A8] border border-sky-200'
                      }`}
                    >
                      Device Gate: {preset.bypassDeviceCompatibilityGate ? 'Bypassed' : 'Required'}
                    </span>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-3">
                    <Button size="sm" variant="outline" onClick={() => setViewPreset(preset)}>
                      <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> View
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openEditPreset(preset)}>
                      <Edit3 className="h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleTogglePresetEnabled(preset)}
                    >
                      {preset.enabled === false ? 'Enable' : 'Disable'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-600 hover:bg-rose-50"
                      onClick={() => handleDeletePreset(preset)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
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
              onChange={(e) => {
                const nextCategory = e.target.value;
                setProjectForm((p) => ({
                  ...p,
                  category: nextCategory,
                  customCategory: nextCategory === OTHER_DATASET_CATEGORY ? p.customCategory : '',
                }));
              }}
              options={DATASET_CATEGORY_OPTIONS}
            />
            {projectForm.category === OTHER_DATASET_CATEGORY && (
              <FormInput
                label="Custom Category Name"
                required
                value={projectForm.customCategory}
                onChange={(e) => setProjectForm((p) => ({ ...p, customCategory: e.target.value }))}
                placeholder="Enter custom project category (e.g., Healthcare & Clinical AI)"
              />
            )}
            <div className="sm:col-span-2">
              <SearchableLanguageSelect
                id="project-languages-multiselect"
                label="Languages (India & Worldwide — Select Multiple)"
                required
                multiple
                values={projectForm.languageCodes}
                countryIso2="IN"
                onChange={(codes) =>
                  setProjectForm((p) => ({
                    ...p,
                    languageCodes: codes,
                    language: formatProjectLanguagesString(codes),
                  }))
                }
                placeholder="Search & select one or more languages..."
                searchPlaceholder="Search language (English, Hindi, Tamil, Spanish, Arabic, Japanese)..."
                helper="Search across all Indian and major worldwide languages. Select one or multiple languages."
              />
            </div>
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

          {/* Hourly Rate (INR) & Segment QC Payout Policy */}
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/45 p-4">
            <div className="mb-2.5 font-bold text-[#16324F]">
              Candidate Payout Rate (INR ₹) &amp; Segment QC Policy
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormInput
                label="Rate per Approved Hour (INR ₹)"
                type="number"
                min="0"
                step="0.01"
                value={projectForm.hourlyRateInr}
                onChange={(e) => setProjectForm((p) => ({ ...p, hourlyRateInr: e.target.value }))}
                placeholder="e.g., 300 (INR/hr)"
              />
              <FormSelect
                label="Payment Calculation Model"
                value={projectForm.paymentModel}
                onChange={(e) => setProjectForm((p) => ({ ...p, paymentModel: e.target.value }))}
                options={PAYMENT_MODELS.map((m) => ({ value: m.id, label: m.label }))}
              />
              <FormInput
                label="Min Approved % for Partial Approval"
                type="number"
                min="0"
                max="100"
                value={projectForm.qcPolicy?.minApprovedPct ?? 50}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    qcPolicy: { ...(p.qcPolicy || {}), minApprovedPct: e.target.value },
                  }))
                }
              />
            </div>
            <p className="mt-2 text-[11px] text-[#475569]">
              Rates are entered in <strong>Indian Rupees (₹ INR)</strong> per approved hour and displayed to international candidates in their local currency using daily exchange rates. Payouts are calculated strictly from QC-approved hours across minute-based tasks.
            </p>
            <div className="mt-2.5 flex flex-wrap gap-4">
              <FormCheckbox
                id="proj-allow-partial"
                checked={projectForm.qcPolicy?.allowPartialApproval !== false}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    qcPolicy: { ...(p.qcPolicy || {}), allowPartialApproval: e.target.checked },
                  }))
                }
                label="Allow Partial Segment Approval"
              />
              <FormCheckbox
                id="proj-partial-pays"
                checked={projectForm.qcPolicy?.partialApprovalEarnsPayment !== false}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    qcPolicy: { ...(p.qcPolicy || {}), partialApprovalEarnsPayment: e.target.checked },
                  }))
                }
                label="Partial Approval Earns Pro-Rata Payment"
              />
            </div>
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
                label="Min Clip Duration (sec — per video floor >= 60s)"
                type="number"
                min="60"
                value={projectForm.recordingRequirements.minDurationSec}
                onChange={(e) =>
                  setProjectForm((p) => ({
                    ...p,
                    recordingRequirements: { ...p.recordingRequirements, minDurationSec: e.target.value },
                  }))
                }
              />
              <FormInput
                label="Max Clip Duration (sec — Shared Project Capacity)"
                type="number"
                min="0"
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

      {/* PROJECT DETAILS & RELATED TASKS MODAL */}
      <Modal
        isOpen={Boolean(activeDetailProject)}
        onClose={() => setDetailProject(null)}
        title={activeDetailProject ? activeDetailProject.name : ''}
        subtitle={
          activeDetailProject
            ? `${OWNERSHIP_TYPE_META[resolveProjectOwnershipType(activeDetailProject)]?.label} • ${activeDetailProject.status} • ${detailProjectTasks.length} Task(s)`
            : ''
        }
        size="xl"
      >
        {activeDetailProject && (
          <div className="space-y-4 text-xs">
            {/* Compact Project Metadata Strip */}
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 sm:grid-cols-4">
              <div>
                <span className="text-[11px] text-[#64748B]">Category</span>
                <strong className="mt-0.5 block text-[#16324F]">{activeDetailProject.category}</strong>
              </div>
              <div>
                <span className="text-[11px] text-[#64748B]">Languages</span>
                <strong className="mt-0.5 block text-[#16324F]">{activeDetailProject.language}</strong>
              </div>
              <div>
                <span className="text-[11px] text-[#64748B]">Owner (Admin-Only)</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {activeDetailProject.ownerName || '—'} ({activeDetailProject.ownerOrganization || '—'})
                </strong>
              </div>
              <div>
                <span className="text-[11px] text-[#64748B]">Deadline</span>
                <strong className="mt-0.5 block text-[#16324F]">{activeDetailProject.deadline || 'None'}</strong>
              </div>
            </div>

            {/* Project's Related Tasks List */}
            <div className="rounded-2xl border border-[#DCE5EE] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] bg-[#F8FAFC] px-4 py-3">
                <div className="flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-[#159BD7]" />
                  <h3 className="font-bold text-[#16324F]">
                    Project Tasks ({detailProjectTasks.length})
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openProjectTasksTab(activeDetailProject)}
                  >
                    Open in Tasks Tab
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const target = activeDetailProject;
                      setDetailProject(null);
                      openCreateTask(target);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Task
                  </Button>
                </div>
              </div>

              {detailProjectTasks.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="font-semibold text-[#16324F]">
                    No tasks created under &ldquo;{activeDetailProject.name}&rdquo; yet.
                  </p>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    Click <strong>Add Task</strong> to create the first recording task for this project.
                  </p>
                </div>
              ) : (
                <div className="max-h-[340px] divide-y divide-[#E5EAF0] overflow-y-auto">
                  {detailProjectTasks.map((t) => {
                    const taskAssigns = assignments.filter((a) => a.taskId === t.id);
                    const subCount = taskAssigns.filter((a) => a.status === 'Submitted').length;
                    const doneCount = taskAssigns.filter((a) => a.status === 'Completed').length;
                    const revCount = taskAssigns.filter((a) => a.status === 'Revision Requested').length;
                    const rejCount = taskAssigns.filter((a) => a.status === 'Rejected').length;
                    const durMeta = resolveTaskRequiredDuration(t);
                    return (
                      <div
                        key={t.id}
                        className="flex flex-col justify-between gap-3 px-4 py-3 transition-colors hover:bg-[#EAF7FF]/25 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[#16324F]">{t.title}</span>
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
                          </div>
                          {t.description && (
                            <p className="line-clamp-2 text-[11px] text-[#475569]">{t.description}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                            <span>
                              <strong className="text-[#16324F]">{t.language}</strong>
                            </span>
                            <span>
                              Duration:{' '}
                              {durMeta.isConfigured ? (
                                <strong className="text-[#0E76A8]">
                                  {formatConfiguredDurationLabel(durMeta.requiredDurationSeconds)}
                                </strong>
                              ) : (
                                <span className="font-semibold text-amber-700">Unconfigured</span>
                              )}
                            </span>
                            <span>
                              {t.recordingRequirements?.resolution || '1080p'} •{' '}
                              {t.recordingRequirements?.orientation || 'Landscape'}
                            </span>
                            <span>
                              <strong className="text-[#159BD7]">{taskAssigns.length} assigned</strong> (
                              {subCount} sub • {doneCount} done • {revCount} rev • {rejCount} rej)
                            </span>
                            {t.deadline && <span>Deadline: {t.deadline}</span>}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="cta"
                            onClick={() => {
                              setDetailProject(null);
                              openAssignModal(t);
                            }}
                          >
                            <UserPlus className="h-3.5 w-3.5" /> Assign
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setDetailProject(null);
                              openEditTask(t);
                            }}
                          >
                            <Edit3 className="h-3.5 w-3.5" /> Edit
                          </Button>
                          {t.status === 'ACTIVE' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleTaskStatus(t, 'PAUSED')}
                            >
                              Pause
                            </Button>
                          ) : t.status !== 'CLOSED' ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleTaskStatus(t, 'ACTIVE')}
                            >
                              Activate
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Project Description & Instructions */}
            <div className="space-y-2.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div>
                <span className="font-semibold text-[#64748B]">Description:</span>
                <p className="mt-0.5 text-[#16324F]">{activeDetailProject.description}</p>
              </div>
              <div>
                <span className="font-semibold text-[#64748B]">Project Instructions:</span>
                <p className="mt-0.5 whitespace-pre-line text-[#16324F]">{activeDetailProject.instructions}</p>
              </div>
              {activeDetailProject.generalGuidelines && (
                <div>
                  <span className="font-semibold text-[#64748B]">General Recording Guidelines:</span>
                  <p className="mt-0.5 whitespace-pre-line text-[#16324F]">
                    {activeDetailProject.generalGuidelines}
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setDetailProject(null)}>
                Close
              </Button>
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
                const inheritedCodes = proj?.language
                  ? parseProjectLanguageCodes(proj.language)
                  : taskForm.languageCodes;
                setTaskForm((prev) => ({
                  ...prev,
                  projectId: e.target.value,
                  languageCodes: inheritedCodes,
                  language: formatProjectLanguagesString(inheritedCodes) || proj?.language || prev.language,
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
            <div className="sm:col-span-2">
              <SearchableLanguageSelect
                id="task-languages-multiselect"
                label="Task Languages (India & Worldwide — Select Multiple)"
                required
                multiple
                values={taskForm.languageCodes}
                countryIso2="IN"
                onChange={(codes) =>
                  setTaskForm((t) => ({
                    ...t,
                    languageCodes: codes,
                    language: formatProjectLanguagesString(codes),
                  }))
                }
                placeholder="Search & select task languages..."
                searchPlaceholder="Search language (English, Hindi, Marathi, Spanish, French, Arabic)..."
              />
            </div>
            <FormInput
              label="Required Recording Duration (Minutes — Shared Task Capacity)"
              type="number"
              step="0.5"
              min="1"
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
            <FormSelect
              label="Video Quality Control Profile (Task-Specific)"
              className="sm:col-span-3"
              value={taskForm.recordingRequirements.qualityProfileId || ''}
              onChange={(e) =>
                setTaskForm((t) => ({
                  ...t,
                  recordingRequirements: {
                    ...t.recordingRequirements,
                    qualityProfileId: e.target.value,
                  },
                }))
              }
              options={[
                { value: '', label: 'Auto-Detect from Task Name / Category' },
                ...TASK_QUALITY_PROFILE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                })),
              ]}
            />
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

          {/* Task-Level Ready-to-Use Recording Restriction Policy */}
          <div className="space-y-3 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-[#16324F]">
                <Shield className="h-4 w-4 text-[#159BD7]" /> Recording Restriction Policy (Task Default)
              </div>
            </div>
            <FormSelect
              label="Apply Ready-to-Use Policy Preset"
              value={taskForm.restrictionPolicy?.presetId || ''}
              onChange={(e) => {
                const p = policyPresets.find((item) => item.id === e.target.value);
                if (!p) return;
                setTaskForm((t) => ({
                  ...t,
                  recordingRequirements: {
                    ...t.recordingRequirements,
                    resolution: p.resolution || t.recordingRequirements.resolution,
                    orientation: p.orientation || t.recordingRequirements.orientation,
                    audioRequired: p.enforceAudioCheck !== false,
                  },
                  restrictionPolicy: {
                    enabled: true,
                    presetId: p.id,
                    presetName: p.name,
                    enforceResolutionCheck: p.enforceResolutionCheck !== false,
                    enforceAudioCheck: p.enforceAudioCheck !== false,
                    enforceOrientationCheck: Boolean(p.enforceOrientationCheck),
                    bypassDeviceCompatibilityGate: Boolean(p.bypassDeviceCompatibilityGate),
                    notes: p.description || '',
                  },
                }));
              }}
              options={enabledPresets.map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Select ready-to-use policy preset..."
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <FormCheckbox
                id="task-enforce-res"
                checked={taskForm.restrictionPolicy?.enforceResolutionCheck !== false}
                onChange={(e) =>
                  setTaskForm((t) => ({
                    ...t,
                    restrictionPolicy: {
                      ...(t.restrictionPolicy || DEFAULT_RESTRICTION_POLICY),
                      enabled: true,
                      enforceResolutionCheck: e.target.checked,
                    },
                  }))
                }
                label="Enforce Resolution Capability Check"
              />
              <FormCheckbox
                id="task-enforce-audio"
                checked={taskForm.restrictionPolicy?.enforceAudioCheck !== false}
                onChange={(e) =>
                  setTaskForm((t) => ({
                    ...t,
                    restrictionPolicy: {
                      ...(t.restrictionPolicy || DEFAULT_RESTRICTION_POLICY),
                      enabled: true,
                      enforceAudioCheck: e.target.checked,
                    },
                  }))
                }
                label="Enforce Microphone Audio Check"
              />
              <FormCheckbox
                id="task-enforce-orient"
                checked={Boolean(taskForm.restrictionPolicy?.enforceOrientationCheck)}
                onChange={(e) =>
                  setTaskForm((t) => ({
                    ...t,
                    restrictionPolicy: {
                      ...(t.restrictionPolicy || DEFAULT_RESTRICTION_POLICY),
                      enabled: true,
                      enforceOrientationCheck: e.target.checked,
                    },
                  }))
                }
                label="Enforce Orientation Check"
              />
              <FormCheckbox
                id="task-bypass-gate"
                checked={Boolean(taskForm.restrictionPolicy?.bypassDeviceCompatibilityGate)}
                onChange={(e) =>
                  setTaskForm((t) => ({
                    ...t,
                    restrictionPolicy: {
                      ...(t.restrictionPolicy || DEFAULT_RESTRICTION_POLICY),
                      enabled: true,
                      bypassDeviceCompatibilityGate: e.target.checked,
                    },
                  }))
                }
                label="Bypass Pre-Recording Device Gate (Testing)"
              />
            </div>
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
        subtitle="Use Individual Assignment below, or switch directly to Bulk, Rule-Based, or Automatic Assignment in the Advanced Assignment Engine."
        size="lg"
      >
        <form onSubmit={handleAssignSubmit} className="space-y-4 text-xs">
          {/* 4-Method Assignment Switcher (Preserves Individual Modal + Direct Entry to Advanced Engine) */}
          {typeof onOpenAssignmentEngine === 'function' && (
            <div className="rounded-2xl border border-[#159BD7]/25 bg-[#F4FAFF] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#0E76A8]">
                  Assignment Method
                </span>
                <button
                  type="button"
                  onClick={() =>
                    launchAdvancedAssignment('overview', {
                      projectId: assignForm.projectId,
                      taskId: assignForm.taskId,
                    })
                  }
                  className="text-[11px] font-bold text-[#159BD7] hover:underline"
                >
                  Open Full Advanced Assignment Dashboard →
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <div className="flex items-center justify-center gap-1.5 rounded-xl bg-[#16324F] px-2.5 py-2 text-[11px] font-bold text-white shadow-xs">
                  <UserPlus className="h-3.5 w-3.5" /> Individual Manual
                </div>
                <button
                  type="button"
                  onClick={() =>
                    launchAdvancedAssignment('manual-bulk', {
                      projectId: assignForm.projectId,
                      taskId: assignForm.taskId,
                    })
                  }
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE5EE] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#16324F] transition hover:border-[#159BD7] hover:bg-[#EAF7FF]"
                >
                  <Users className="h-3.5 w-3.5 text-[#159BD7]" /> Bulk Manual
                </button>
                <button
                  type="button"
                  onClick={() =>
                    launchAdvancedAssignment('rule-based', {
                      projectId: assignForm.projectId,
                      taskId: assignForm.taskId,
                    })
                  }
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE5EE] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#16324F] transition hover:border-[#159BD7] hover:bg-[#EAF7FF]"
                >
                  <Filter className="h-3.5 w-3.5 text-[#159BD7]" /> Rule-Based
                </button>
                <button
                  type="button"
                  onClick={() =>
                    launchAdvancedAssignment('automation', {
                      projectId: assignForm.projectId,
                      taskId: assignForm.taskId,
                    })
                  }
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[#DCE5EE] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#16324F] transition hover:border-[#159BD7] hover:bg-[#EAF7FF]"
                >
                  <Bot className="h-3.5 w-3.5 text-[#FF8A35]" /> Automatic
                </button>
              </div>
            </div>
          )}

          {modalError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
              {modalError}
            </div>
          )}

          <FormSelect
            label="Project"
            required
            value={assignForm.projectId}
            onChange={(e) => {
              const nextPid = e.target.value;
              setAssignForm((f) => ({ ...f, projectId: nextPid, taskId: '' }));
              setModalError('');
            }}
            options={projects.map((p) => {
              const count = tasks.filter(
                (t) => String(t.projectId || '').trim() === String(p.id || '').trim()
              ).length;
              return {
                value: p.id,
                label: `${p.name} (${count} task${count === 1 ? '' : 's'} • ${p.status || 'ACTIVE'})`,
              };
            })}
            placeholder="Select project..."
          />

          {/* Recording Task Dropdown with Dedicated Loading, Error, and Empty States */}
          <div className="space-y-1.5">
            <FormSelect
              label="Recording Task"
              required
              disabled={!assignForm.projectId || assignTasksLoading}
              value={assignForm.taskId}
              onChange={(e) => {
                const t = tasksForAssignProject.find((x) => x.id === e.target.value);
                setAssignForm((f) => ({
                  ...f,
                  taskId: e.target.value,
                  deadline: t?.deadline || f.deadline,
                }));
              }}
              options={tasksForAssignProject.map((t) => {
                const d = resolveTaskRequiredDuration(t);
                const durLabel = d.isConfigured
                  ? formatConfiguredDurationLabel(d.requiredDurationSeconds)
                  : 'Duration Unconfigured';
                const statusTag =
                  t.status && String(t.status).toUpperCase() !== 'ACTIVE'
                    ? ` [${t.status}]`
                    : '';
                return {
                  value: t.id,
                  label: `${t.title}${statusTag} (${t.language || 'English'} • ${durLabel})`,
                };
              })}
              placeholder={
                !assignForm.projectId
                  ? 'Select a project first...'
                  : assignTasksLoading
                    ? 'Loading recording tasks...'
                    : tasksForAssignProject.length === 0
                      ? 'No recording tasks found for this project'
                      : `Select recording task (${tasksForAssignProject.length} available)...`
              }
            />

            {assignTasksLoading && (
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#159BD7]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading recording tasks for {projectMap.get(assignForm.projectId)?.name || 'selected project'}...
              </div>
            )}

            {!assignTasksLoading && assignTasksError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                <span className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                  {assignTasksError}
                </span>
                <button
                  type="button"
                  onClick={() => setAssignTasksReloadTick((n) => n + 1)}
                  className="font-bold text-rose-700 underline hover:text-rose-900"
                >
                  Retry
                </button>
              </div>
            )}

            {!assignTasksLoading &&
              !assignTasksError &&
              assignForm.projectId &&
              tasksForAssignProject.length === 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-900">
                  <div>
                    <div className="font-bold">
                      No recording tasks exist under &ldquo;{projectMap.get(assignForm.projectId)?.name || 'this project'}&rdquo; yet.
                    </div>
                    <p className="mt-0.5 text-amber-800">
                      Create a recording task for this project first, or grant Project-level access in Advanced Assignment.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        const targetProj = projectMap.get(assignForm.projectId) || null;
                        setAssignModalOpen(false);
                        openCreateTask(targetProj);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" /> Create Task
                    </Button>
                    {typeof onOpenAssignmentEngine === 'function' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          launchAdvancedAssignment('project-assignment', {
                            projectId: assignForm.projectId,
                          })
                        }
                      >
                        Assign Project Access
                      </Button>
                    )}
                  </div>
                </div>
              )}
          </div>

          <AsyncPersonSearchPicker
            id="dataset-assign-candidate-picker"
            label="Search & Select Candidate"
            required
            type="candidates"
            value={assignForm.candidateUid}
            selectedDisplay={selectedAssignCandidate}
            localItems={candidates}
            onSelect={(picked) => {
              setSelectedAssignCandidate(picked || null);
              setAssignForm((f) => ({ ...f, candidateUid: picked?.uid || '' }));
            }}
            placeholder="Search candidate by name, mobile number, email, or Candidate ID..."
            helperText="Instant indexed search across all registered candidates. Need to assign dozens or thousands? Use Assignment & Eligibility Engine."
          />

          {/* Candidate Status, Workload & Duplicate Pre-Validation Banner */}
          {assignForm.candidateUid && (() => {
            const candAssignments = assignments.filter((a) => a.candidateUid === assignForm.candidateUid);
            const activeTasks = candAssignments.filter((a) =>
              ['Pending', 'Assigned', 'In Progress', 'Revision Requested'].includes(a.status)
            );
            const activeProjects = new Set(activeTasks.map((a) => a.projectId).filter(Boolean));
            const otherActiveProjects = Array.from(activeProjects).filter((pid) => pid !== assignForm.projectId);
            const duplicateOnTask = assignForm.taskId
              ? candAssignments.find((a) => a.taskId === assignForm.taskId && a.status !== 'Rejected')
              : null;
            const candStatus = selectedAssignCandidate?.status || 'Registered';
            const blockedStanding = ['Suspended', 'Rejected'].includes(String(candStatus));
            return (
              <div
                className={`rounded-xl border p-3 text-[11px] ${
                  duplicateOnTask || blockedStanding
                    ? 'border-rose-200 bg-rose-50 text-rose-900'
                    : otherActiveProjects.length > 0
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                  <span>
                    Candidate Status: {candStatus} • Active Workload: {activeProjects.size} project(s), {activeTasks.length} task(s)
                  </span>
                  {duplicateOnTask && <Badge variant="danger">Already Assigned</Badge>}
                  {!duplicateOnTask && blockedStanding && <Badge variant="danger">Account {candStatus}</Badge>}
                  {!duplicateOnTask && !blockedStanding && <Badge variant="success">Available</Badge>}
                </div>
                {duplicateOnTask && (
                  <p className="mt-1 font-semibold">
                    This candidate is already assigned to the selected recording task (status: {duplicateOnTask.status}). Duplicate assignments are prevented.
                  </p>
                )}
                {!duplicateOnTask && otherActiveProjects.length > 0 && (
                  <p className="mt-1">
                    Note: Currently active on {otherActiveProjects.length} other project(s). Verify capacity before confirming.
                  </p>
                )}
              </div>
            );
          })()}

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
            <Button
              type="submit"
              variant="cta"
              size="sm"
              disabled={
                busy ||
                Boolean(
                  assignForm.candidateUid &&
                    assignForm.taskId &&
                    assignments.some(
                      (a) =>
                        a.candidateUid === assignForm.candidateUid &&
                        a.taskId === assignForm.taskId &&
                        a.status !== 'Rejected'
                    )
                )
              }
            >
              <UserPlus className="h-4 w-4" /> {busy ? 'Assigning...' : 'Confirm & Assign Task'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* PER-CANDIDATE RECORDING RESTRICTIONS OVERRIDE MODAL */}
      <Modal
        isOpen={Boolean(restrictAssignment)}
        onClose={() => !busy && setRestrictAssignment(null)}
        title={
          restrictAssignment
            ? `Candidate Recording Restrictions — ${restrictAssignment.candidateName}`
            : ''
        }
        subtitle={
          restrictAssignment
            ? `${restrictAssignment.taskTitle} (${restrictAssignment.projectName}) — Override or bypass checks ONLY for this candidate.`
            : ''
        }
        size="lg"
      >
        {restrictAssignment && (
          <form onSubmit={handleSaveAssignmentRestrictions} className="space-y-4 text-xs">
            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <FormSelect
              label="Select Ready-to-Use Policy Preset"
              value={restrictForm.presetId}
              onChange={(e) => applyPresetToRestrictionForm(e.target.value)}
              options={enabledPresets.map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Choose a ready-to-use preset (or customize toggles below)..."
            />

            <div className="space-y-2.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div className="font-bold text-[#16324F]">Individual Restriction Toggles (Enable / Disable)</div>
              <FormCheckbox
                id="override-enabled"
                checked={restrictForm.enabled}
                onChange={(e) => setRestrictForm((f) => ({ ...f, enabled: e.target.checked }))}
                label="Enable Custom Restriction Override for This Candidate"
              />
              <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                <FormCheckbox
                  id="override-res"
                  checked={restrictForm.enforceResolutionCheck}
                  disabled={!restrictForm.enabled}
                  onChange={(e) =>
                    setRestrictForm((f) => ({ ...f, enforceResolutionCheck: e.target.checked }))
                  }
                  label="Enforce Resolution Check (uncheck to bypass)"
                />
                <FormCheckbox
                  id="override-audio"
                  checked={restrictForm.enforceAudioCheck}
                  disabled={!restrictForm.enabled}
                  onChange={(e) =>
                    setRestrictForm((f) => ({ ...f, enforceAudioCheck: e.target.checked }))
                  }
                  label="Enforce Microphone Audio Check"
                />
                <FormCheckbox
                  id="override-orient"
                  checked={restrictForm.enforceOrientationCheck}
                  disabled={!restrictForm.enabled}
                  onChange={(e) =>
                    setRestrictForm((f) => ({ ...f, enforceOrientationCheck: e.target.checked }))
                  }
                  label="Enforce Orientation Guidance"
                />
                <FormCheckbox
                  id="override-gate"
                  checked={restrictForm.bypassDeviceCompatibilityGate}
                  disabled={!restrictForm.enabled}
                  onChange={(e) =>
                    setRestrictForm((f) => ({
                      ...f,
                      bypassDeviceCompatibilityGate: e.target.checked,
                    }))
                  }
                  label="Bypass Pre-Recording Compatibility Gate"
                />
              </div>
            </div>

            <FormTextarea
              label="Admin Override Notes (Optional)"
              rows={2}
              value={restrictForm.notes}
              onChange={(e) => setRestrictForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="e.g., Resolution bypassed for internal laptop webcam QA testing"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {restrictAssignment.restrictionOverrides ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-rose-600 hover:bg-rose-50"
                  disabled={busy}
                  onClick={() => handleClearAssignmentRestrictions(restrictAssignment)}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete Override (Use Task Default)
                </Button>
              ) : (
                <span className="text-[11px] text-[#64748B]">
                  Other candidates remain unaffected and follow task defaults.
                </span>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setRestrictAssignment(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" variant="cta" disabled={busy}>
                  {busy ? 'Saving...' : 'Save Candidate Restrictions'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* CREATE / EDIT RECORDING POLICY PRESET MODAL */}
      <Modal
        isOpen={presetModalOpen}
        onClose={() => !busy && setPresetModalOpen(false)}
        title={presetForm.id ? `Edit Policy Preset — ${presetForm.name}` : 'Create Ready-to-Use Recording Policy'}
        subtitle="Configure reusable recording restrictions that Super Admin can select on any task or candidate."
        size="lg"
      >
        <form onSubmit={handleSavePreset} className="space-y-4 text-xs">
          {modalError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-semibold text-rose-700">
              {modalError}
            </div>
          )}

          <FormInput
            label="Policy Name"
            required
            value={presetForm.name}
            onChange={(e) => setPresetForm((p) => ({ ...p, name: e.target.value }))}
            placeholder="e.g., Field Mobile 720p Relaxed"
          />
          <FormTextarea
            label="Description"
            rows={2}
            value={presetForm.description}
            onChange={(e) => setPresetForm((p) => ({ ...p, description: e.target.value }))}
            placeholder="When should admins select this recording restriction policy?"
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormSelect
              label="Target Resolution"
              value={presetForm.resolution}
              onChange={(e) => setPresetForm((p) => ({ ...p, resolution: e.target.value }))}
              options={VIDEO_RESOLUTIONS}
            />
            <FormSelect
              label="Target Orientation"
              value={presetForm.orientation}
              onChange={(e) => setPresetForm((p) => ({ ...p, orientation: e.target.value }))}
              options={VIDEO_ORIENTATIONS}
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:grid-cols-2">
            <FormCheckbox
              id="preset-enabled"
              checked={presetForm.enabled}
              onChange={(e) => setPresetForm((p) => ({ ...p, enabled: e.target.checked }))}
              label="Policy Enabled (Selectable)"
            />
            <FormCheckbox
              id="preset-res-check"
              checked={presetForm.enforceResolutionCheck}
              onChange={(e) =>
                setPresetForm((p) => ({ ...p, enforceResolutionCheck: e.target.checked }))
              }
              label="Enforce Resolution Capability Check"
            />
            <FormCheckbox
              id="preset-audio-check"
              checked={presetForm.enforceAudioCheck}
              onChange={(e) =>
                setPresetForm((p) => ({ ...p, enforceAudioCheck: e.target.checked }))
              }
              label="Enforce Microphone Audio Check"
            />
            <FormCheckbox
              id="preset-orient-check"
              checked={presetForm.enforceOrientationCheck}
              onChange={(e) =>
                setPresetForm((p) => ({ ...p, enforceOrientationCheck: e.target.checked }))
              }
              label="Enforce Orientation Check"
            />
            <FormCheckbox
              id="preset-bypass-gate"
              checked={presetForm.bypassDeviceCompatibilityGate}
              onChange={(e) =>
                setPresetForm((p) => ({ ...p, bypassDeviceCompatibilityGate: e.target.checked }))
              }
              label="Bypass Pre-Recording Compatibility Gate"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setPresetModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="cta" disabled={busy}>
              {busy ? 'Saving...' : presetForm.id ? 'Save Policy Changes' : 'Create Policy'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* VIEW POLICY PRESET MODAL */}
      <Modal
        isOpen={Boolean(viewPreset)}
        onClose={() => setViewPreset(null)}
        title={viewPreset ? viewPreset.name : ''}
        subtitle="Recording Restriction Policy Details"
      >
        {viewPreset && (
          <div className="space-y-3 text-xs">
            <p className="text-[#475569]">{viewPreset.description || 'No description provided.'}</p>
            <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div><span className="text-[#64748B]">Status</span><strong className="block text-[#16324F]">{viewPreset.enabled === false ? 'Disabled' : 'Enabled'}</strong></div>
              <div><span className="text-[#64748B]">Resolution / Orientation</span><strong className="block text-[#16324F]">{viewPreset.resolution} • {viewPreset.orientation}</strong></div>
              <div><span className="text-[#64748B]">Resolution Check</span><strong className="block text-[#16324F]">{viewPreset.enforceResolutionCheck !== false ? 'Enforced' : 'Bypassed'}</strong></div>
              <div><span className="text-[#64748B]">Audio Check</span><strong className="block text-[#16324F]">{viewPreset.enforceAudioCheck !== false ? 'Enforced' : 'Bypassed'}</strong></div>
              <div><span className="text-[#64748B]">Orientation Check</span><strong className="block text-[#16324F]">{viewPreset.enforceOrientationCheck ? 'Enforced' : 'Advisory'}</strong></div>
              <div><span className="text-[#64748B]">Pre-Recording Device Gate</span><strong className="block text-[#16324F]">{viewPreset.bypassDeviceCompatibilityGate ? 'Bypassed' : 'Required'}</strong></div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const target = viewPreset;
                  setViewPreset(null);
                  openEditPreset(target);
                }}
              >
                Edit Policy
              </Button>
              <Button size="sm" variant="primary" onClick={() => setViewPreset(null)}>Close</Button>
            </div>
          </div>
        )}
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
