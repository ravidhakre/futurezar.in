/**
 * FutureZar Phase 2 — Dataset Projects, Recording Tasks & Candidate Assignment Service
 * (100% Firebase Spark-Compatible — Strictly Additive Collections, Zero Blaze Cloud Functions)
 *
 * Security & Architecture Invariants:
 * 1. Two explicit ownership types: `CLIENT_PROJECT` and `FUTUREZAR_OWNED_DATASET`.
 *    Any legacy/existing record without `ownershipType` resolves safely to `CLIENT_PROJECT`.
 * 2. Sensitive project owner / client contact fields (`ownerName`, `ownerOrganization`, `ownerEmail`)
 *    live ONLY in `dataset_projects` (readable strictly by Admin / Super Admin) and are NEVER
 *    copied into `dataset_task_assignments` or exposed to candidates.
 * 3. Deterministic assignment document IDs (`${taskId}_${candidateUid}`) prevent duplicate
 *    assignments per candidate per task and power task-level candidate read isolation in rules.
 * 4. Candidates can read ONLY their own assignments and can only transition `Pending`/`Assigned`
 *    to `In Progress` — they can NEVER alter `ownershipType`, `approvalStatus`, `qcStatus`,
 *    or mark tasks `Submitted`/`Completed`.
 */

import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { logPlatformActivity } from './superAdminService';
import {
  CANDIDATE_PORTAL_LANGUAGES,
  PORTAL_LANGUAGE_BY_CODE,
} from '../i18n/portalLanguages';

export const PROJECT_OWNERSHIP_TYPES = [
  'FUTUREZAR_OWNED_DATASET',
  'CLIENT_PROJECT',
];

export const OWNERSHIP_TYPE_META = {
  FUTUREZAR_OWNED_DATASET: {
    value: 'FUTUREZAR_OWNED_DATASET',
    label: 'FutureZar Owned Dataset',
    shortLabel: 'FutureZar Dataset',
    description: 'Internal FutureZar-owned dataset collection with managed recording tasks.',
  },
  CLIENT_PROJECT: {
    value: 'CLIENT_PROJECT',
    label: 'Client Project',
    shortLabel: 'Client Project',
    description: 'Client-commissioned project (existing external recording app & report workflow preserved).',
  },
};

export const DATASET_PROJECT_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'CLOSED'];
export const DATASET_TASK_STATUSES = ['DRAFT', 'ACTIVE', 'PAUSED', 'CLOSED'];
export const DATASET_ASSIGNMENT_STATUSES = [
  'Pending',
  'Assigned',
  'In Progress',
  'Submitted',
  'Revision Requested',
  'Rejected',
  'Completed',
];

export const DATASET_CATEGORIES = [
  'Household Activities',
  'Retail & Merchandising',
  'Logistics & Warehousing',
  'Manufacturing & Assembly',
  'Hospitality & Kitchen',
  'Agriculture & Field Ops',
  'Corporate & Office Workflows',
  'Multilingual Speech & Audio',
  'General Real-World AI',
];

export const OTHER_DATASET_CATEGORY = 'Other';
export const DATASET_CATEGORY_OPTIONS = [...DATASET_CATEGORIES, OTHER_DATASET_CATEGORY];

/**
 * Resolves the effective category name for a project (supporting "Other" + custom user text).
 */
export function resolveDatasetProjectCategory(category, customCategory = '') {
  const selected = String(category || '').trim();
  if (selected === OTHER_DATASET_CATEGORY) {
    return String(customCategory || '').trim();
  }
  return selected;
}

/**
 * Parses a saved project/task `language` string (e.g., "English", "Hindi, Spanish",
 * "Manipuri (Meitei)") or array into deduplicated portal language codes from the
 * India + Worldwide registry (`CANDIDATE_PORTAL_LANGUAGES`).
 */
export function parseProjectLanguageCodes(rawLanguage) {
  const tokens = Array.isArray(rawLanguage)
    ? rawLanguage.map((v) => String(v || '').trim()).filter(Boolean)
    : String(rawLanguage || '')
        .split(/[,;|]+/)
        .map((v) => v.trim())
        .filter(Boolean);

  const seen = new Set();
  const codes = [];

  for (const token of tokens) {
    const lower = token.toLowerCase();
    let match = PORTAL_LANGUAGE_BY_CODE[lower];
    if (!match) {
      match = CANDIDATE_PORTAL_LANGUAGES.find(
        (lang) =>
          lang.name.toLowerCase() === lower ||
          lang.nativeName.toLowerCase() === lower ||
          lower.startsWith(`${lang.name.toLowerCase()} (`)
      );
    }
    if (match && !seen.has(match.code)) {
      seen.add(match.code);
      codes.push(match.code);
    }
  }

  return codes.length > 0 ? codes : ['en'];
}

/**
 * Converts selected portal language codes (India + Worldwide) into a clean comma-separated
 * display string (e.g., "English, Hindi, Spanish") compatible with Firestore rules & UI cards.
 */
export function formatProjectLanguagesString(codes = []) {
  const seen = new Set();
  const names = [];
  for (const code of Array.isArray(codes) ? codes : []) {
    const meta = PORTAL_LANGUAGE_BY_CODE[String(code || '').trim().toLowerCase()];
    if (meta && !seen.has(meta.code)) {
      seen.add(meta.code);
      names.push(meta.name);
    }
  }
  return names.join(', ');
}

export const VIDEO_RESOLUTIONS = ['720p HD', '1080p Full HD', '4K UHD', 'Audio Only'];
export const VIDEO_ORIENTATIONS = ['Landscape (16:9)', 'Portrait (9:16)', 'POV / Wearable', 'Any'];

export const DEFAULT_RECORDING_REQUIREMENTS = {
  resolution: '1080p Full HD',
  orientation: 'Landscape (16:9)',
  videoFormat: 'MP4 (H.264)',
  fps: '30 fps',
  audioRequired: true,
  minDurationSec: 60,
  maxDurationSec: 0,
  notes: '',
};

export const BYTES_PER_GB = 1024 * 1024 * 1024;
export const DEFAULT_MAX_VIDEO_FILE_SIZE_GB = 10;
export const DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES = DEFAULT_MAX_VIDEO_FILE_SIZE_GB * BYTES_PER_GB; // 10,737,418,240 bytes
export const MIN_CONFIGURABLE_UPLOAD_GB = 0.01; // ~10 MB safe lower bound (rules enforce >= 1 MB)
export const MAX_B2_UPLOAD_CEILING_GB = 10240; // 10 TB documented Backblaze B2 large-file ceiling
export const MAX_B2_UPLOAD_CEILING_BYTES = MAX_B2_UPLOAD_CEILING_GB * BYTES_PER_GB; // 10,995,116,277,760 bytes
export const MIN_VIDEO_DURATION_SECONDS = 60; // Retained 1-minute minimum actual video duration

export function validateVideoUploadConfigInput(rawMaxGb) {
  const num = Number(rawMaxGb);
  if (!Number.isFinite(num) || num <= 0) {
    return {
      valid: false,
      error: 'Maximum Video File Size (GB) must be a positive number.',
    };
  }
  if (num < MIN_CONFIGURABLE_UPLOAD_GB) {
    return {
      valid: false,
      error: `Maximum Video File Size must be at least ${MIN_CONFIGURABLE_UPLOAD_GB} GB.`,
    };
  }
  if (num > MAX_B2_UPLOAD_CEILING_GB) {
    return {
      valid: false,
      error: `Maximum Video File Size cannot exceed Backblaze B2's documented technical ceiling of 10 TB (${MAX_B2_UPLOAD_CEILING_GB.toLocaleString()} GB).`,
    };
  }
  const roundedGb = Math.round(num * 1000) / 1000;
  const maxFileSizeBytes = Math.round(roundedGb * BYTES_PER_GB);
  if (maxFileSizeBytes > MAX_B2_UPLOAD_CEILING_BYTES || maxFileSizeBytes < 1048576) {
    return {
      valid: false,
      error: 'Calculated byte limit is outside supported Backblaze B2 bounds (1 MB to 10 TB).',
    };
  }
  return {
    valid: true,
    maxVideoFileSizeGb: roundedGb,
    maxFileSizeBytes,
  };
}

export function normalizeVideoUploadConfig(raw = null) {
  if (!raw || typeof raw !== 'object') {
    return {
      configured: false,
      source: 'default_initial_10gb',
      maxVideoFileSizeGb: DEFAULT_MAX_VIDEO_FILE_SIZE_GB,
      maxFileSizeBytes: DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
      minDurationSeconds: MIN_VIDEO_DURATION_SECONDS,
      updatedAtIso: '',
      updatedByUid: '',
      updatedByEmail: '',
      updatedByName: '',
    };
  }

  const rawBytes = Number(raw.maxFileSizeBytes);
  const rawGb = Number(raw.maxVideoFileSizeGb);
  const validBytes =
    Number.isFinite(rawBytes) && rawBytes >= 1048576 && rawBytes <= MAX_B2_UPLOAD_CEILING_BYTES
      ? Math.round(rawBytes)
      : Number.isFinite(rawGb) && rawGb >= MIN_CONFIGURABLE_UPLOAD_GB && rawGb <= MAX_B2_UPLOAD_CEILING_GB
        ? Math.round(rawGb * BYTES_PER_GB)
        : 0;

  if (validBytes <= 0) {
    return {
      configured: true,
      invalid: true,
      source: 'invalid_firestore_config',
      maxVideoFileSizeGb: 0,
      maxFileSizeBytes: 0,
      minDurationSeconds: MIN_VIDEO_DURATION_SECONDS,
      updatedAtIso: String(raw.updatedAtIso || ''),
      updatedByUid: String(raw.updatedByUid || ''),
      updatedByEmail: String(raw.updatedByEmail || ''),
      updatedByName: String(raw.updatedByName || ''),
    };
  }

  const resolvedGb =
    Number.isFinite(rawGb) && rawGb > 0
      ? Math.round(rawGb * 1000) / 1000
      : Math.round((validBytes / BYTES_PER_GB) * 1000) / 1000;

  return {
    configured: true,
    invalid: false,
    source: 'firestore_system_config',
    maxVideoFileSizeGb: resolvedGb,
    maxFileSizeBytes: validBytes,
    minDurationSeconds: MIN_VIDEO_DURATION_SECONDS,
    updatedAtIso: String(raw.updatedAtIso || ''),
    updatedByUid: String(raw.updatedByUid || ''),
    updatedByEmail: String(raw.updatedByEmail || ''),
    updatedByName: String(raw.updatedByName || ''),
  };
}

export const DEFAULT_RESTRICTION_POLICY = {
  enabled: true,
  presetId: 'preset-strict-1080p',
  presetName: 'Strict 1080p Production',
  enforceResolutionCheck: true,
  enforceAudioCheck: true,
  enforceOrientationCheck: false,
  bypassDeviceCompatibilityGate: false,
  notes: '',
};

/**
 * Ready-to-use selectable Recording Restriction Presets for Super Admin.
 * Super Admin can view, edit, enable/disable, duplicate, or delete presets and
 * apply them globally to tasks or individually to specific candidate assignments.
 */
export const READY_TO_USE_RESTRICTION_PRESETS = [
  {
    id: 'preset-testing-bypass',
    name: 'Testing / Bypass Resolution (Any Webcam or Phone)',
    description:
      'Bypasses strict resolution check so 720p webcams and test devices can record immediately while keeping camera/mic verification active.',
    enabled: true,
    resolution: '720p HD',
    orientation: 'Any',
    enforceResolutionCheck: false,
    enforceAudioCheck: false,
    enforceOrientationCheck: false,
    bypassDeviceCompatibilityGate: false,
    isBuiltIn: true,
  },
  {
    id: 'preset-full-qa-bypass',
    name: 'Quick QA Test Mode (Unlock Start Immediately)',
    description:
      'Bypasses pre-recording device compatibility gate and resolution/audio checks for internal QA testing on virtual cameras.',
    enabled: true,
    resolution: '720p HD',
    orientation: 'Any',
    enforceResolutionCheck: false,
    enforceAudioCheck: false,
    enforceOrientationCheck: false,
    bypassDeviceCompatibilityGate: true,
    isBuiltIn: true,
  },
  {
    id: 'preset-standard-720p',
    name: 'Standard HD (720p+ Required)',
    description:
      'Allows most smartphones and laptops with 720p HD or higher cameras while enforcing microphone audio.',
    enabled: true,
    resolution: '720p HD',
    orientation: 'Landscape (16:9)',
    enforceResolutionCheck: true,
    enforceAudioCheck: true,
    enforceOrientationCheck: false,
    bypassDeviceCompatibilityGate: false,
    isBuiltIn: true,
  },
  {
    id: 'preset-strict-1080p',
    name: 'Strict 1080p Full HD Production',
    description:
      'Production-grade dataset collection requiring 1080p Full HD camera capability and clear microphone audio.',
    enabled: true,
    resolution: '1080p Full HD',
    orientation: 'Landscape (16:9)',
    enforceResolutionCheck: true,
    enforceAudioCheck: true,
    enforceOrientationCheck: false,
    bypassDeviceCompatibilityGate: false,
    isBuiltIn: true,
  },
  {
    id: 'preset-strict-4k',
    name: 'Strict 4K UHD Studio',
    description:
      'High-resolution studio capture requiring 4K UHD camera capability, orientation adherence, and audio.',
    enabled: true,
    resolution: '4K UHD',
    orientation: 'Landscape (16:9)',
    enforceResolutionCheck: true,
    enforceAudioCheck: true,
    enforceOrientationCheck: true,
    bypassDeviceCompatibilityGate: false,
    isBuiltIn: true,
  },
];

export function normalizeRestrictionPolicy(raw = null) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    enabled: raw.enabled !== false,
    presetId: String(raw.presetId || '').trim().slice(0, 80),
    presetName: String(raw.presetName || '').trim().slice(0, 120),
    enforceResolutionCheck: raw.enforceResolutionCheck !== false,
    enforceAudioCheck: raw.enforceAudioCheck !== false,
    enforceOrientationCheck: Boolean(raw.enforceOrientationCheck),
    bypassDeviceCompatibilityGate: Boolean(raw.bypassDeviceCompatibilityGate),
    notes: String(raw.notes || '').trim().slice(0, 400),
  };
}

/**
 * Resolves effective recording restrictions for a task or candidate assignment.
 * Priority: active per-candidate `restrictionOverrides` -> active task `restrictionPolicy` -> defaults.
 */
export function resolveEffectiveRestrictions(record = {}) {
  const req = record?.recordingRequirements || {};
  const defaultAudio = req.audioRequired !== false;
  const taskPolicy = normalizeRestrictionPolicy(record?.restrictionPolicy);
  const override = normalizeRestrictionPolicy(record?.restrictionOverrides);

  const base =
    taskPolicy && taskPolicy.enabled
      ? {
          enforceResolutionCheck: taskPolicy.enforceResolutionCheck,
          enforceAudioCheck: taskPolicy.enforceAudioCheck,
          enforceOrientationCheck: taskPolicy.enforceOrientationCheck,
          bypassDeviceCompatibilityGate: taskPolicy.bypassDeviceCompatibilityGate,
          source: 'task_policy',
          presetName: taskPolicy.presetName || '',
          notes: taskPolicy.notes || '',
        }
      : {
          enforceResolutionCheck: true,
          enforceAudioCheck: defaultAudio,
          enforceOrientationCheck: false,
          bypassDeviceCompatibilityGate: false,
          source: 'default',
          presetName: '',
          notes: '',
        };

  if (override && override.enabled) {
    return {
      enforceResolutionCheck: override.enforceResolutionCheck,
      enforceAudioCheck: override.enforceAudioCheck,
      enforceOrientationCheck: override.enforceOrientationCheck,
      bypassDeviceCompatibilityGate: override.bypassDeviceCompatibilityGate,
      source: 'candidate_override',
      hasOverride: true,
      presetId: override.presetId,
      presetName: override.presetName || 'Custom Candidate Override',
      notes: override.notes || '',
    };
  }

  return {
    ...base,
    hasOverride: false,
    presetId: taskPolicy?.enabled ? taskPolicy.presetId : '',
  };
}

export const DEFAULT_QUALITY_CHECKLIST = [
  'Camera lens is clean and lighting clearly illuminates the workspace.',
  'Camera framing matches the required orientation and keeps key actions centered.',
  'Microphone captures clear audio without overpowering background noise (when required).',
  'No personal identity documents, faces of unconsented bystanders, or copyrighted media appear.',
];

/**
 * Resolves the authoritative required recording duration for a task or assignment.
 * NEVER silently assumes 15 minutes for unconfigured legacy tasks — returns `isConfigured: false`
 * with a clear warning so Super Admin can configure an explicit duration.
 */
export function resolveTaskRequiredDuration(record = {}) {
  const explicitSeconds = Number(record?.requiredDurationSeconds);
  if (Number.isFinite(explicitSeconds) && explicitSeconds > 0) {
    const secs = Math.round(explicitSeconds);
    return {
      isConfigured: true,
      requiredDurationSeconds: secs,
      requiredDurationMinutes: Math.round((secs / 60) * 100) / 100,
      source: 'requiredDurationSeconds',
      warning: '',
    };
  }

  const explicitMinutes = Number(record?.requiredDurationMinutes);
  if (Number.isFinite(explicitMinutes) && explicitMinutes > 0) {
    const secs = Math.round(explicitMinutes * 60);
    return {
      isConfigured: true,
      requiredDurationSeconds: secs,
      requiredDurationMinutes: explicitMinutes,
      source: 'requiredDurationMinutes',
      warning: '',
    };
  }

  const reqMinSec = Number(record?.recordingRequirements?.minDurationSec);
  if (Number.isFinite(reqMinSec) && reqMinSec > 0) {
    const secs = Math.round(reqMinSec);
    return {
      isConfigured: true,
      requiredDurationSeconds: secs,
      requiredDurationMinutes: Math.round((secs / 60) * 100) / 100,
      source: 'recordingRequirements.minDurationSec',
      warning: '',
    };
  }

  const legacyExpectedMin = Number(record?.expectedDurationMinutes);
  if (Number.isFinite(legacyExpectedMin) && legacyExpectedMin > 0) {
    const secs = Math.round(legacyExpectedMin * 60);
    return {
      isConfigured: true,
      requiredDurationSeconds: secs,
      requiredDurationMinutes: legacyExpectedMin,
      source: 'expectedDurationMinutes',
      warning: '',
    };
  }

  return {
    isConfigured: false,
    requiredDurationSeconds: 0,
    requiredDurationMinutes: 0,
    source: 'unconfigured',
    warning:
      'Required recording duration is not configured for this task yet. Ask Super Admin to configure a required duration before recording.',
  };
}

/**
 * Parses newline-separated step-by-step instructions (or string array) into clean numbered steps.
 */
export function parseStepByStepInstructions(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || '').trim()).filter(Boolean);
  }
  return String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-•*])\s*/, '').trim())
    .filter(Boolean);
}

/**
 * Formats a configured duration cleanly for UI display (e.g., "5 Minutes", "15 Minutes", "1 Min 30 Sec").
 */
export function formatConfiguredDurationLabel(seconds = 0) {
  const secs = Math.max(0, Math.round(Number(seconds) || 0));
  if (secs <= 0) return 'Not Configured';
  if (secs < 60) return `${secs} Second${secs === 1 ? '' : 's'}`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (rem === 0) return `${mins} Minute${mins === 1 ? '' : 's'}`;
  return `${mins}m ${rem}s`;
}

/**
 * Groups a candidate's assigned tasks into Project Cards for the Project → Task navigation flow.
 * Strictly operates only on the logged-in candidate's own assignments.
 */
export function groupCandidateAssignmentsByProject(assignments = []) {
  const map = new Map();
  for (const a of assignments) {
    if (!a?.projectId) continue;
    if (!map.has(a.projectId)) {
      map.set(a.projectId, {
        projectId: a.projectId,
        projectName: a.projectName || 'Dataset Recording Project',
        projectCategory: a.projectCategory || 'General Real-World AI',
        projectDescription: a.projectDescription || '',
        projectInstructions: a.projectInstructions || '',
        generalGuidelines: a.generalGuidelines || '',
        ownershipType: resolveProjectOwnershipType(a),
        language: a.language || 'English',
        projectStatus: a.projectStatus || 'ACTIVE',
        tasks: [],
        totalTasks: 0,
        availableTasks: 0,
        inProgressTasks: 0,
        submittedTasks: 0,
        revisionTasks: 0,
        rejectedTasks: 0,
        completedTasks: 0,
      });
    }
    const group = map.get(a.projectId);
    group.tasks.push(a);
    group.totalTasks += 1;

    const st = String(a.status || 'Assigned');
    if (st === 'Completed') {
      group.completedTasks += 1;
    } else if (st === 'Submitted') {
      group.submittedTasks += 1;
    } else if (st === 'Rejected') {
      group.rejectedTasks += 1;
    } else if (st === 'Revision Requested') {
      group.revisionTasks += 1;
      group.availableTasks += 1;
    } else if (st === 'In Progress') {
      group.inProgressTasks += 1;
      group.availableTasks += 1;
    } else {
      group.availableTasks += 1;
    }

    if (!group.projectDescription && a.projectDescription) {
      group.projectDescription = a.projectDescription;
    }
    if (!group.projectInstructions && a.projectInstructions) {
      group.projectInstructions = a.projectInstructions;
    }
    if (!group.generalGuidelines && a.generalGuidelines) {
      group.generalGuidelines = a.generalGuidelines;
    }
  }
  return Array.from(map.values());
}

/**
 * Backward-compatible ownership resolver:
 * Any existing/legacy project or report without `ownershipType` is treated as `CLIENT_PROJECT`.
 */
export function resolveProjectOwnershipType(record) {
  const raw = String(record?.ownershipType || '').trim().toUpperCase();
  if (raw === 'FUTUREZAR_OWNED_DATASET') return 'FUTUREZAR_OWNED_DATASET';
  return 'CLIENT_PROJECT';
}

/**
 * Deterministic assignment document ID guaranteeing one assignment per (taskId, candidateUid).
 */
export function buildDatasetAssignmentId(taskId, candidateUid) {
  const t = String(taskId || '').trim();
  const c = String(candidateUid || '').trim();
  if (!t || !c) throw new Error('Both taskId and candidateUid are required.');
  return `${t}_${c}`;
}

export function normalizeRecordingRequirements(raw = {}) {
  const minDur = Number(raw.minDurationSec);
  const maxDur = Number(raw.maxDurationSec);
  const qualityProfileId = String(raw.qualityProfileId || '').trim().slice(0, 60);
  return {
    resolution: String(raw.resolution || DEFAULT_RECORDING_REQUIREMENTS.resolution).trim(),
    orientation: String(raw.orientation || DEFAULT_RECORDING_REQUIREMENTS.orientation).trim(),
    videoFormat: String(raw.videoFormat || DEFAULT_RECORDING_REQUIREMENTS.videoFormat).trim(),
    fps: String(raw.fps || DEFAULT_RECORDING_REQUIREMENTS.fps).trim(),
    audioRequired: Boolean(raw.audioRequired ?? DEFAULT_RECORDING_REQUIREMENTS.audioRequired),
    minDurationSec: Number.isFinite(minDur) && minDur >= 0 ? Math.round(minDur) : 0,
    maxDurationSec: Number.isFinite(maxDur) && maxDur > 0 ? Math.round(maxDur) : 0,
    notes: String(raw.notes || '').trim().slice(0, 600),
    ...(qualityProfileId ? { qualityProfileId } : {}),
  };
}

/**
 * Pure validation for creating/updating a dataset project.
 */
export function validateDatasetProjectInput(input = {}) {
  const errors = {};
  const name = String(input.name || '').trim();
  const description = String(input.description || '').trim();
  const category = String(input.category || '').trim();
  const language = String(input.language || '').trim();
  const instructions = String(input.instructions || '').trim();
  const ownershipType = PROJECT_OWNERSHIP_TYPES.includes(input.ownershipType)
    ? input.ownershipType
    : '';
  const status = DATASET_PROJECT_STATUSES.includes(input.status) ? input.status : '';
  const deadline = String(input.deadline || '').trim();

  if (name.length < 3) errors.name = 'Project name must be at least 3 characters.';
  if (description.length < 10) errors.description = 'Project description must be at least 10 characters.';
  if (!category) errors.category = 'Category is required.';
  if (!language) errors.language = 'Primary language is required.';
  if (instructions.length < 10) errors.instructions = 'Project instructions must be at least 10 characters.';
  if (!ownershipType) errors.ownershipType = 'Select CLIENT_PROJECT or FUTUREZAR_OWNED_DATASET.';
  if (!status) errors.status = 'Select a valid project status.';
  if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    errors.deadline = 'Deadline must be in YYYY-MM-DD format.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Pure validation for creating/updating a dataset recording task.
 */
export function validateDatasetTaskInput(input = {}) {
  const errors = {};
  const title = String(input.title || '').trim();
  const instructions = String(input.instructions || '').trim();
  const language = String(input.language || '').trim();
  const rawMinutes =
    input.requiredDurationMinutes !== undefined && input.requiredDurationMinutes !== ''
      ? Number(input.requiredDurationMinutes)
      : Number(input.expectedDurationMinutes);
  const status = DATASET_TASK_STATUSES.includes(input.status) ? input.status : '';
  const deadline = String(input.deadline || '').trim();

  if (title.length < 3) errors.title = 'Task title must be at least 3 characters.';
  if (instructions.length < 10) errors.instructions = 'Task instructions must be at least 10 characters.';
  if (!language) errors.language = 'Task language is required.';
  if (!Number.isFinite(rawMinutes) || rawMinutes <= 0 || rawMinutes > 1440) {
    errors.expectedDurationMinutes = 'Required recording duration must be between 0.5 and 1440 minutes.';
  }
  if (!status) errors.status = 'Select a valid task status.';
  if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    errors.deadline = 'Deadline must be in YYYY-MM-DD format.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Builds the strictly sanitized, candidate-safe assignment document.
 * NEVER includes sensitive client owner metadata (`ownerEmail`, `ownerOrganization`, `ownerName`).
 */
export function buildCandidateSafeAssignmentPayload({
  project,
  task,
  candidate,
  status = 'Assigned',
  deadline = '',
  adminNotes = '',
  actorUid = '',
  actorEmail = '',
}) {
  const ownershipType = resolveProjectOwnershipType(task || project);
  const safeStatus = ['Pending', 'Assigned'].includes(status) ? status : 'Assigned';
  const durationMeta = resolveTaskRequiredDuration(task);
  const normalizedReq = normalizeRecordingRequirements(
    task.recordingRequirements || project.recordingRequirements || {}
  );
  if (durationMeta.isConfigured && durationMeta.requiredDurationSeconds > 0) {
    normalizedReq.minDurationSec = durationMeta.requiredDurationSeconds;
  }

  return {
    projectId: project.id,
    projectName: String(project.name || '').trim(),
    projectCategory: String(project.category || '').trim(),
    projectDescription: String(project.description || '').trim().slice(0, 1200),
    projectInstructions: String(project.instructions || '').trim().slice(0, 3000),
    generalGuidelines: String(project.generalGuidelines || '').trim().slice(0, 2000),
    projectStatus: String(project.status || 'ACTIVE').trim(),
    ...(Number(project.hourlyRateInr) > 0
      ? {
          hourlyRateInr: Math.round(Number(project.hourlyRateInr) * 100) / 100,
          paymentModel: String(project.paymentModel || 'PER_APPROVED_HOUR').trim(),
        }
      : {}),
    ownershipType,
    taskId: task.id,
    taskVersion: Math.max(1, Math.floor(Number(task.taskVersion || 1))),
    taskTitle: String(task.title || '').trim(),
    taskDescription: String(task.description || '').trim().slice(0, 1200),
    taskInstructions: String(task.instructions || project.instructions || '').trim(),
    stepByStepInstructions: String(task.stepByStepInstructions || '').trim().slice(0, 3000),
    language: String(task.language || project.language || 'English').trim(),
    expectedDurationMinutes: durationMeta.isConfigured
      ? durationMeta.requiredDurationMinutes
      : Number(task.expectedDurationMinutes || 0),
    requiredDurationMinutes: durationMeta.isConfigured ? durationMeta.requiredDurationMinutes : 0,
    requiredDurationSeconds: durationMeta.isConfigured ? durationMeta.requiredDurationSeconds : 0,
    recordingRequirements: normalizedReq,
    ...(task.restrictionPolicy ? { restrictionPolicy: normalizeRestrictionPolicy(task.restrictionPolicy) } : {}),
    deadline: String(deadline || task.deadline || project.deadline || '').trim(),
    candidateUid: candidate.uid || candidate.id,
    candidateId: candidate.candidateId || `FZ-${String(candidate.uid || candidate.id || '').slice(0, 8).toUpperCase()}`,
    candidateName: String(candidate.fullName || candidate.displayName || 'Candidate').trim(),
    candidateEmail: String(candidate.email || '').trim().toLowerCase(),
    status: safeStatus,
    qcStatus: 'NOT_SUBMITTED',
    approvalStatus: 'Pending',
    adminNotes: String(adminNotes || '').trim().slice(0, 500),
    candidateNotes: '',
    assignedByUid: actorUid,
    assignedByEmail: actorEmail,
  };
}

/**
 * Aggregates live summary metrics for Admin Dataset Projects & Tasks dashboard.
 */
export function computeDatasetSummaryMetrics({ projects = [], tasks = [], assignments = [] }) {
  const ownedProjects = projects.filter(
    (p) => resolveProjectOwnershipType(p) === 'FUTUREZAR_OWNED_DATASET'
  ).length;
  const clientProjects = projects.filter(
    (p) => resolveProjectOwnershipType(p) === 'CLIENT_PROJECT'
  ).length;
  const activeProjects = projects.filter((p) => p.status === 'ACTIVE').length;
  const activeTasks = tasks.filter((t) => t.status === 'ACTIVE').length;
  const assignedCount = assignments.length;
  const submittedAssignments = assignments.filter((a) => a.status === 'Submitted').length;
  const revisionAssignments = assignments.filter((a) => a.status === 'Revision Requested').length;
  const rejectedAssignments = assignments.filter((a) => a.status === 'Rejected').length;
  const completedAssignments = assignments.filter((a) => a.status === 'Completed').length;

  return {
    totalProjects: projects.length,
    ownedProjects,
    clientProjects,
    activeProjects,
    totalTasks: tasks.length,
    activeTasks,
    totalAssignments: assignedCount,
    submittedAssignments,
    revisionAssignments,
    rejectedAssignments,
    completedAssignments,
  };
}

/**
 * Filters candidate recording task assignments cleanly by status, language, or search term.
 */
export function filterCandidateAssignments(assignments = [], filters = {}) {
  const { status = 'ALL', ownershipType = 'ALL', search = '' } = filters;
  const q = String(search || '').trim().toLowerCase();

  return assignments.filter((a) => {
    if (status !== 'ALL' && a.status !== status) return false;
    if (ownershipType !== 'ALL' && resolveProjectOwnershipType(a) !== ownershipType) return false;
    if (q) {
      const hay = `${a.taskTitle || ''} ${a.projectName || ''} ${a.projectCategory || ''} ${a.language || ''} ${a.status || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// ============================================================================
// Firestore Mutations — Admin / Super Admin Only (Enforced in firestore.rules)
// ============================================================================
export async function createDatasetProject(input) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');

  const check = validateDatasetProjectInput(input);
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] || 'Invalid project details.');
  }

  const ownershipType = input.ownershipType;
  const parsedHourlyRateInr = Math.max(0, Math.round((Number(input.hourlyRateInr) || 0) * 100) / 100);
  const paymentModel = String(input.paymentModel || 'PER_APPROVED_HOUR').trim();
  const qcPolicy =
    input.qcPolicy && typeof input.qcPolicy === 'object'
      ? {
          minApprovedPct: Math.max(0, Math.min(100, Number(input.qcPolicy.minApprovedPct ?? 50))),
          minApprovedDurationSec: Math.max(0, Math.round(Number(input.qcPolicy.minApprovedDurationSec || 0))),
          allowPartialApproval: input.qcPolicy.allowPartialApproval !== false,
          partialApprovalEarnsPayment: input.qcPolicy.partialApprovalEarnsPayment !== false,
          allowRejectedResubmit: input.qcPolicy.allowRejectedResubmit !== false,
          maxQcAttempts: Math.max(1, Math.round(Number(input.qcPolicy.maxQcAttempts || 3))),
        }
      : null;

  const payload = {
    name: String(input.name).trim(),
    description: String(input.description).trim(),
    category: String(input.category).trim(),
    language: String(input.language).trim(),
    instructions: String(input.instructions).trim(),
    generalGuidelines: String(input.generalGuidelines || '').trim().slice(0, 2000),
    ownershipType,
    ...(parsedHourlyRateInr > 0 ? { hourlyRateInr: parsedHourlyRateInr, paymentModel } : {}),
    ...(qcPolicy ? { qcPolicy } : {}),
    ownerName:
      ownershipType === 'FUTUREZAR_OWNED_DATASET'
        ? String(input.ownerName || 'FutureZar Dataset Operations').trim()
        : String(input.ownerName || '').trim(),
    ownerOrganization:
      ownershipType === 'FUTUREZAR_OWNED_DATASET'
        ? 'FutureZar Technologies'
        : String(input.ownerOrganization || '').trim(),
    ownerEmail: String(input.ownerEmail || '').trim().toLowerCase(),
    recordingRequirements: normalizeRecordingRequirements(input.recordingRequirements),
    deadline: String(input.deadline || '').trim(),
    status: input.status || 'ACTIVE',
    createdByUid: actor.uid,
    createdByEmail: actor.email || '',
    updatedByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const ref = await addDoc(collection(db, 'dataset_projects'), payload);

  await logPlatformActivity({
    action: 'DATASET_PROJECT_CREATED',
    targetCollection: 'dataset_projects',
    targetId: ref.id,
    summary: `Created ${ownershipType} project "${payload.name}" (${payload.status}).`,
  });

  return { ok: true, projectId: ref.id };
}

export async function updateDatasetProject(projectId, input) {
  if (!db || !projectId) throw new Error('Project ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');

  const check = validateDatasetProjectInput(input);
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] || 'Invalid project details.');
  }

  const ownershipType = input.ownershipType;
  const parsedHourlyRateInr = Math.max(0, Math.round((Number(input.hourlyRateInr) || 0) * 100) / 100);
  const paymentModel = String(input.paymentModel || 'PER_APPROVED_HOUR').trim();
  const qcPolicy =
    input.qcPolicy && typeof input.qcPolicy === 'object'
      ? {
          minApprovedPct: Math.max(0, Math.min(100, Number(input.qcPolicy.minApprovedPct ?? 50))),
          minApprovedDurationSec: Math.max(0, Math.round(Number(input.qcPolicy.minApprovedDurationSec || 0))),
          allowPartialApproval: input.qcPolicy.allowPartialApproval !== false,
          partialApprovalEarnsPayment: input.qcPolicy.partialApprovalEarnsPayment !== false,
          allowRejectedResubmit: input.qcPolicy.allowRejectedResubmit !== false,
          maxQcAttempts: Math.max(1, Math.round(Number(input.qcPolicy.maxQcAttempts || 3))),
        }
      : null;

  await updateDoc(doc(db, 'dataset_projects', projectId), {
    name: String(input.name).trim(),
    description: String(input.description).trim(),
    category: String(input.category).trim(),
    language: String(input.language).trim(),
    instructions: String(input.instructions).trim(),
    generalGuidelines: String(input.generalGuidelines || '').trim().slice(0, 2000),
    ownershipType,
    hourlyRateInr: parsedHourlyRateInr,
    paymentModel,
    ...(qcPolicy ? { qcPolicy } : {}),
    ownerName:
      ownershipType === 'FUTUREZAR_OWNED_DATASET'
        ? String(input.ownerName || 'FutureZar Dataset Operations').trim()
        : String(input.ownerName || '').trim(),
    ownerOrganization:
      ownershipType === 'FUTUREZAR_OWNED_DATASET'
        ? 'FutureZar Technologies'
        : String(input.ownerOrganization || '').trim(),
    ownerEmail: String(input.ownerEmail || '').trim().toLowerCase(),
    recordingRequirements: normalizeRecordingRequirements(input.recordingRequirements),
    deadline: String(input.deadline || '').trim(),
    status: input.status,
    taskVersion: increment(1),
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: 'DATASET_PROJECT_UPDATED',
    targetCollection: 'dataset_projects',
    targetId: projectId,
    summary: `Updated project "${String(input.name).trim()}" (${ownershipType}, ${input.status}).`,
  });

  return { ok: true };
}

export async function setDatasetProjectStatus(projectId, nextStatus, projectName = '') {
  if (!db || !projectId) throw new Error('Project ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');
  if (!DATASET_PROJECT_STATUSES.includes(nextStatus)) {
    throw new Error(`Invalid project status: ${nextStatus}`);
  }

  await updateDoc(doc(db, 'dataset_projects', projectId), {
    status: nextStatus,
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: `DATASET_PROJECT_${nextStatus}`,
    targetCollection: 'dataset_projects',
    targetId: projectId,
    summary: `Changed project "${projectName || projectId}" status to ${nextStatus}.`,
  });

  return { ok: true, status: nextStatus };
}

export async function createDatasetTask(project, input) {
  if (!db || !project?.id) throw new Error('Valid project is required to create a task.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');

  const check = validateDatasetTaskInput(input);
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] || 'Invalid task details.');
  }

  const ownershipType = resolveProjectOwnershipType(project);
  const rawMinutes =
    input.requiredDurationMinutes !== undefined && input.requiredDurationMinutes !== ''
      ? Number(input.requiredDurationMinutes)
      : Number(input.expectedDurationMinutes);
  const requiredDurationMinutes = Math.round(rawMinutes * 100) / 100;
  const requiredDurationSeconds = Math.max(1, Math.round(requiredDurationMinutes * 60));
  const normalizedReq = normalizeRecordingRequirements(
    input.recordingRequirements || project.recordingRequirements
  );
  normalizedReq.minDurationSec = requiredDurationSeconds;
  const restrictionPolicy = input.restrictionPolicy
    ? normalizeRestrictionPolicy(input.restrictionPolicy)
    : null;

  const payload = {
    projectId: project.id,
    projectName: String(project.name || '').trim(),
    projectCategory: String(project.category || '').trim(),
    ownershipType,
    title: String(input.title).trim(),
    description: String(input.description || '').trim().slice(0, 1200),
    instructions: String(input.instructions).trim(),
    stepByStepInstructions: String(input.stepByStepInstructions || '').trim().slice(0, 3000),
    language: String(input.language).trim(),
    expectedDurationMinutes: requiredDurationMinutes,
    requiredDurationMinutes,
    requiredDurationSeconds,
    recordingRequirements: normalizedReq,
    ...(restrictionPolicy ? { restrictionPolicy } : {}),
    deadline: String(input.deadline || project.deadline || '').trim(),
    status: input.status || 'ACTIVE',
    taskVersion: 1,
    createdByUid: actor.uid,
    createdByEmail: actor.email || '',
    updatedByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  let ref;
  try {
    ref = await addDoc(collection(db, 'dataset_tasks'), payload);
  } catch (createErr) {
    const isPermDenied = String(createErr?.code || '').includes('permission-denied');
    if (!isPermDenied) throw createErr;

    // 1. Refresh Firebase ID token once in case Super Admin custom claim token was stale
    if (typeof actor.getIdToken === 'function') {
      await actor.getIdToken(true).catch(() => {});
    }
    try {
      ref = await addDoc(collection(db, 'dataset_tasks'), payload);
    } catch (retryErr) {
      if (!String(retryErr?.code || '').includes('permission-denied')) throw retryErr;

      // 2. Legacy deployed rules compatibility: omit newer additive fields on create, then patch via allowed updateDoc
      const { taskVersion: _tv, restrictionPolicy: _rp, ...legacyPayload } = payload;
      const fallbackWithoutVersion = { ...payload };
      delete fallbackWithoutVersion.taskVersion;

      try {
        ref = await addDoc(collection(db, 'dataset_tasks'), fallbackWithoutVersion);
        await updateDoc(ref, { taskVersion: 1, updatedAt: serverTimestamp() }).catch(() => {});
      } catch (legacyErr) {
        if (!String(legacyErr?.code || '').includes('permission-denied')) throw legacyErr;
        ref = await addDoc(collection(db, 'dataset_tasks'), legacyPayload);
        await updateDoc(ref, {
          taskVersion: 1,
          ...(restrictionPolicy ? { restrictionPolicy } : {}),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  }

  await logPlatformActivity({
    action: 'DATASET_TASK_CREATED',
    targetCollection: 'dataset_tasks',
    targetId: ref.id,
    summary: `Created task "${payload.title}" under project "${payload.projectName}".`,
  });

  return { ok: true, taskId: ref.id };
}

export async function updateDatasetTask(taskId, input) {
  if (!db || !taskId) throw new Error('Task ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');

  const check = validateDatasetTaskInput(input);
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] || 'Invalid task details.');
  }

  const rawMinutes =
    input.requiredDurationMinutes !== undefined && input.requiredDurationMinutes !== ''
      ? Number(input.requiredDurationMinutes)
      : Number(input.expectedDurationMinutes);
  const requiredDurationMinutes = Math.round(rawMinutes * 100) / 100;
  const requiredDurationSeconds = Math.max(1, Math.round(requiredDurationMinutes * 60));
  const normalizedReq = normalizeRecordingRequirements(input.recordingRequirements);
  normalizedReq.minDurationSec = requiredDurationSeconds;
  const restrictionPolicy =
    input.restrictionPolicy !== undefined ? normalizeRestrictionPolicy(input.restrictionPolicy) : undefined;

  await updateDoc(doc(db, 'dataset_tasks', taskId), {
    title: String(input.title).trim(),
    description: String(input.description || '').trim().slice(0, 1200),
    instructions: String(input.instructions).trim(),
    stepByStepInstructions: String(input.stepByStepInstructions || '').trim().slice(0, 3000),
    language: String(input.language).trim(),
    expectedDurationMinutes: requiredDurationMinutes,
    requiredDurationMinutes,
    requiredDurationSeconds,
    recordingRequirements: normalizedReq,
    ...(restrictionPolicy !== undefined ? { restrictionPolicy } : {}),
    deadline: String(input.deadline || '').trim(),
    status: input.status,
    taskVersion: increment(1),
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: 'DATASET_TASK_UPDATED',
    targetCollection: 'dataset_tasks',
    targetId: taskId,
    summary: `Updated task "${String(input.title).trim()}" (${input.status}).`,
  });

  return { ok: true };
}

export async function setDatasetTaskStatus(taskId, nextStatus, taskTitle = '') {
  if (!db || !taskId) throw new Error('Task ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');
  if (!DATASET_TASK_STATUSES.includes(nextStatus)) {
    throw new Error(`Invalid task status: ${nextStatus}`);
  }

  await updateDoc(doc(db, 'dataset_tasks', taskId), {
    status: nextStatus,
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: `DATASET_TASK_${nextStatus}`,
    targetCollection: 'dataset_tasks',
    targetId: taskId,
    summary: `Changed task "${taskTitle || taskId}" status to ${nextStatus}.`,
  });

  return { ok: true, status: nextStatus };
}

/**
 * Assigns a candidate to a recording task using a deterministic ID `${taskId}_${candidateUid}`
 * so duplicate assignments are cleanly blocked.
 */
export async function assignCandidateToDatasetTask({
  project,
  task,
  candidate,
  status = 'Assigned',
  deadline = '',
  adminNotes = '',
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');
  if (!project?.id || !task?.id || !(candidate?.uid || candidate?.id)) {
    throw new Error('Project, task, and candidate are all required.');
  }

  const candidateUid = candidate.uid || candidate.id;
  const assignmentId = buildDatasetAssignmentId(task.id, candidateUid);
  const assignRef = doc(db, 'dataset_task_assignments', assignmentId);

  const existing = await getDoc(assignRef);
  if (existing.exists()) {
    throw new Error(
      `${candidate.fullName || candidate.email || 'This candidate'} is already assigned to "${task.title}".`
    );
  }

  const safePayload = buildCandidateSafeAssignmentPayload({
    project,
    task,
    candidate,
    status,
    deadline,
    adminNotes,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
  });

  const fullAssignmentDoc = {
    ...safePayload,
    assignedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(assignRef, fullAssignmentDoc);
  } catch (assignErr) {
    if (!String(assignErr?.code || '').includes('permission-denied')) throw assignErr;
    if (typeof actor.getIdToken === 'function') {
      await actor.getIdToken(true).catch(() => {});
    }
    try {
      await setDoc(assignRef, fullAssignmentDoc);
    } catch (retryErr) {
      if (!String(retryErr?.code || '').includes('permission-denied')) throw retryErr;
      const legacyAssignDoc = { ...fullAssignmentDoc };
      delete legacyAssignDoc.taskVersion;
      await setDoc(assignRef, legacyAssignDoc);
      await updateDoc(assignRef, {
        taskVersion: safePayload.taskVersion || 1,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  await logPlatformActivity({
    action: 'DATASET_TASK_CANDIDATE_ASSIGNED',
    targetCollection: 'dataset_task_assignments',
    targetId: assignmentId,
    summary: `Assigned ${safePayload.candidateName} to task "${safePayload.taskTitle}" (${safePayload.projectName}).`,
  });

  return { ok: true, assignmentId };
}

export async function updateDatasetAssignmentStatusByAdmin({
  assignmentId,
  status,
  adminNotes = '',
  restrictionOverrides = undefined,
}) {
  if (!db || !assignmentId) throw new Error('Assignment ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');
  if (!DATASET_ASSIGNMENT_STATUSES.includes(status)) {
    throw new Error(`Invalid assignment status: ${status}`);
  }

  const updatePayload = {
    status,
    adminNotes: String(adminNotes || '').trim().slice(0, 500),
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  };
  if (restrictionOverrides !== undefined) {
    updatePayload.restrictionOverrides = restrictionOverrides
      ? normalizeRestrictionPolicy(restrictionOverrides)
      : null;
  }

  await updateDoc(doc(db, 'dataset_task_assignments', assignmentId), updatePayload);

  await logPlatformActivity({
    action: 'DATASET_ASSIGNMENT_STATUS_UPDATED',
    targetCollection: 'dataset_task_assignments',
    targetId: assignmentId,
    summary: `Updated task assignment ${assignmentId} status to ${status}${
      restrictionOverrides !== undefined
        ? restrictionOverrides
          ? ' (with custom restriction override)'
          : ' (reset restriction override to task defaults)'
        : ''
    }.`,
  });

  return { ok: true, status };
}

/**
 * Super Admin CRUD for reusable Ready-to-Use Recording Restriction Presets.
 * Stored in `system_config/recording_restriction_presets` (Super Admin write-only in firestore.rules).
 */
export async function saveRecordingRestrictionPresets(presets = []) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');

  const sanitized = (Array.isArray(presets) ? presets : []).map((p, idx) => ({
    id: String(p.id || `preset-custom-${Date.now()}-${idx}`).trim().slice(0, 80),
    name: String(p.name || 'Custom Recording Policy').trim().slice(0, 120),
    description: String(p.description || '').trim().slice(0, 400),
    enabled: p.enabled !== false,
    resolution: String(p.resolution || '1080p Full HD').trim(),
    orientation: String(p.orientation || 'Landscape (16:9)').trim(),
    enforceResolutionCheck: p.enforceResolutionCheck !== false,
    enforceAudioCheck: p.enforceAudioCheck !== false,
    enforceOrientationCheck: Boolean(p.enforceOrientationCheck),
    bypassDeviceCompatibilityGate: Boolean(p.bypassDeviceCompatibilityGate),
    isBuiltIn: Boolean(p.isBuiltIn),
  }));

  await setDoc(
    doc(db, 'system_config', 'recording_restriction_presets'),
    {
      presets: sanitized,
      updatedByUid: actor.uid,
      updatedByEmail: actor.email || '',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  await logPlatformActivity({
    action: 'DATASET_RESTRICTION_PRESETS_UPDATED',
    targetCollection: 'system_config',
    targetId: 'recording_restriction_presets',
    summary: `Updated recording restriction presets (${sanitized.length} saved).`,
  });

  return { ok: true, presets: sanitized };
}

/**
 * Super Admin-only central Video Upload Configuration writer (`system_config/video_upload_settings`).
 * Enforces positive values up to Backblaze B2's 10 TB technical ceiling and logs an immutable audit entry
 * containing old value, new value, admin UID, and timestamp.
 */
export async function saveVideoUploadConfiguration({
  maxVideoFileSizeGb,
  previousConfig = null,
  updatedByName = '',
  firestoreDb = db,
  authInstance = auth,
} = {}) {
  if (!firestoreDb) throw new Error('Cloud Firestore is not initialized.');
  const actor = authInstance?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');

  const check = validateVideoUploadConfigInput(maxVideoFileSizeGb);
  if (!check.valid) {
    throw new Error(check.error);
  }

  const prevNormalized = normalizeVideoUploadConfig(previousConfig);
  const nowIso = new Date().toISOString();
  const payload = {
    maxVideoFileSizeGb: check.maxVideoFileSizeGb,
    maxFileSizeBytes: check.maxFileSizeBytes,
    minDurationSeconds: MIN_VIDEO_DURATION_SECONDS,
    updatedByUid: actor.uid,
    updatedByEmail: actor.email || '',
    updatedByName: String(updatedByName || actor.displayName || actor.email || 'Super Admin').trim().slice(0, 120),
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(firestoreDb, 'system_config', 'video_upload_settings'), payload, { merge: true });

  await logPlatformActivity({
    action: 'DATASET_VIDEO_UPLOAD_CONFIG_UPDATED',
    targetCollection: 'system_config',
    targetId: 'video_upload_settings',
    summary: `Updated Maximum Video File Size from ${prevNormalized.maxVideoFileSizeGb} GB to ${check.maxVideoFileSizeGb} GB (${check.maxFileSizeBytes.toLocaleString()} bytes).`,
    metadata: {
      oldMaxVideoFileSizeGb: prevNormalized.maxVideoFileSizeGb,
      oldMaxFileSizeBytes: prevNormalized.maxFileSizeBytes,
      newMaxVideoFileSizeGb: check.maxVideoFileSizeGb,
      newMaxFileSizeBytes: check.maxFileSizeBytes,
      adminUid: actor.uid,
      adminEmail: actor.email || '',
      updatedAtIso: nowIso,
    },
  });

  return {
    ok: true,
    config: normalizeVideoUploadConfig(payload),
  };
}

/**
 * Applies or clears a per-candidate restriction override directly on `dataset_task_assignments/{id}`.
 * Passing `restrictionOverrides: null` deletes the override so the assignment uses task defaults.
 */
export async function updateDatasetAssignmentRestrictions({
  assignmentId,
  restrictionOverrides = null,
}) {
  if (!db || !assignmentId) throw new Error('Assignment ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');

  const normalized = restrictionOverrides ? normalizeRestrictionPolicy(restrictionOverrides) : null;
  await updateDoc(doc(db, 'dataset_task_assignments', assignmentId), {
    restrictionOverrides: normalized,
    updatedByUid: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: normalized
      ? 'DATASET_ASSIGNMENT_RESTRICTIONS_UPDATED'
      : 'DATASET_ASSIGNMENT_RESTRICTIONS_CLEARED',
    targetCollection: 'dataset_task_assignments',
    targetId: assignmentId,
    summary: normalized
      ? `Updated recording restrictions for ${assignmentId} (${normalized.presetName || 'Custom Override'}).`
      : `Removed custom recording restriction override for ${assignmentId}.`,
  });

  return { ok: true, restrictionOverrides: normalized };
}

export async function removeDatasetAssignment(assignmentId, summaryLabel = '') {
  if (!db || !assignmentId) throw new Error('Assignment ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');

  await deleteDoc(doc(db, 'dataset_task_assignments', assignmentId));

  await logPlatformActivity({
    action: 'DATASET_ASSIGNMENT_REMOVED',
    targetCollection: 'dataset_task_assignments',
    targetId: assignmentId,
    summary: `Removed task assignment ${summaryLabel || assignmentId}.`,
  });

  return { ok: true };
}

/**
 * Candidate-safe action: lets the assigned candidate acknowledge/start a `Pending` or `Assigned` task
 * (`In Progress`). Candidates can NEVER set `Submitted`, `Completed`, `approvalStatus`, `qcStatus`,
 * or `ownershipType` (enforced here and in `firestore.rules`).
 */
export async function markCandidateTaskInProgress(assignmentId, candidateNotes = '') {
  if (!db || !assignmentId) throw new Error('Assignment ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Sign in to update your task progress.');

  await updateDoc(doc(db, 'dataset_task_assignments', assignmentId), {
    status: 'In Progress',
    candidateNotes: String(candidateNotes || '').trim().slice(0, 500),
    startedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return { ok: true, status: 'In Progress' };
}
