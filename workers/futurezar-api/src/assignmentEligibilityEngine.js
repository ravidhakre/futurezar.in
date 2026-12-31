/**
 * FutureZar — Candidate Assignment & Eligibility Engine (Pure Shared Core)
 *
 * Used identically by:
 * 1. Cloudflare Worker (`workers/futurezar-api/src/assignmentEngineService.js`) for
 *    authoritative server-side eligibility evaluation, capacity enforcement, and atomic assignment.
 * 2. React Admin UI (`CandidateAssignmentEnginePanel.jsx`) for dynamic rule-builder metadata,
 *    field introspection, and preset definitions (never trusted for actual server execution).
 *
 * Architectural Guarantees:
 * - Zero hardcoded project types (works dynamically with any Firestore `dataset_projects` & `dataset_tasks`).
 * - Strictly distinguishes Project Eligibility, Task Eligibility, Candidate Qualification, and Actual Assignment.
 * - Uses ONLY verified/available candidate registration & live platform fields; explicitly marks
 *   unavailable schema fields (age, gender, osVersion, cameraCapabilities) as unavailable and
 *   rejects them from eligibility evaluation rather than fabricating data.
 */

export const ASSIGNMENT_MODES = ['AUTOMATIC', 'RULE_BASED', 'MANUAL'];

export const ASSIGNMENT_TARGET_SCOPES = ['PROJECT', 'TASK'];

export const DISTRIBUTION_METHODS = [
  { id: 'EQUAL', label: 'Equal Distribution (Balanced Round-Robin Across Tasks)' },
  { id: 'WORKLOAD_BASED', label: 'Workload-Based (Fewest Active Tasks & Projects First)' },
  { id: 'PRIORITY_BASED', label: 'Priority-Based (Task Priority Order & Top QC/Experience)' },
  { id: 'AVAILABILITY_BASED', label: 'Availability-Based (Idle Available Candidates First)' },
];

export const BATCH_STATUSES = [
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'PARTIALLY_COMPLETED',
  'FAILED',
  'PAUSED',
  'CANCELLED',
];

export const ASSIGNMENT_PRIORITIES = [
  { id: 'LEAST_LOADED', label: 'Least Active Tasks First (Balanced Workload)' },
  { id: 'HIGHEST_QC_SCORE', label: 'Highest Previous QC Quality Score' },
  { id: 'MOST_EXPERIENCED', label: 'Most Completed Tasks First' },
  { id: 'PROFILE_COMPLETION', label: 'Highest Profile Completion First' },
  { id: 'NEWEST_REGISTERED', label: 'Most Recently Registered First' },
];

export const ACTIVE_ASSIGNMENT_STATUSES = [
  'Pending',
  'Assigned',
  'In Progress',
  'Revision Requested',
];

export const NON_BLOCKING_REASSIGN_STATUSES = ['Rejected'];

export const RULE_OPERATORS = [
  { id: 'eq', label: 'Equals', types: ['string', 'enum', 'number'] },
  { id: 'neq', label: 'Does not equal', types: ['string', 'enum', 'number'] },
  { id: 'in', label: 'Is any of', types: ['string', 'enum'] },
  { id: 'not_in', label: 'Is none of', types: ['string', 'enum'] },
  { id: 'contains', label: 'Contains text', types: ['string'] },
  { id: 'starts_with', label: 'Starts with', types: ['string'] },
  { id: 'includes_any', label: 'Includes any of', types: ['array'] },
  { id: 'includes_all', label: 'Includes all of', types: ['array'] },
  { id: 'gte', label: 'At least (>=)', types: ['number'] },
  { id: 'lte', label: 'At most (<=)', types: ['number'] },
  { id: 'between', label: 'Between (min, max)', types: ['number'] },
  { id: 'is_true', label: 'Is Yes / True', types: ['boolean'] },
  { id: 'is_false', label: 'Is No / False', types: ['boolean'] },
];

/**
 * Dynamic Candidate Field Registry grounded strictly in actual Firestore `candidates/{uid}`
 * documents and live derived assignment/submission telemetry.
 */
export const ELIGIBILITY_FIELDS = [
  // Location
  {
    id: 'country',
    label: 'Country Name',
    category: 'Location',
    type: 'string',
    available: true,
    placeholder: 'e.g., India, United States',
  },
  {
    id: 'countryCode',
    label: 'Country ISO Code',
    category: 'Location',
    type: 'string',
    available: true,
    placeholder: 'e.g., IN, US, GB, AE',
  },
  {
    id: 'state',
    label: 'State / Region',
    category: 'Location',
    type: 'string',
    available: true,
    placeholder: 'e.g., Uttar Pradesh, Maharashtra',
  },
  {
    id: 'city',
    label: 'City',
    category: 'Location',
    type: 'string',
    available: true,
    placeholder: 'e.g., Lucknow, Pune, Bengaluru',
  },
  {
    id: 'pinCode',
    label: 'PIN / Postal Code',
    category: 'Location',
    type: 'string',
    available: true,
    placeholder: 'e.g., 226001 or prefix 226',
  },

  // Languages
  {
    id: 'knownLanguages',
    label: 'Known Languages (Multi-Select)',
    category: 'Languages',
    type: 'array',
    available: true,
    placeholder: 'e.g., en, hi, mr, ta, es',
  },
  {
    id: 'preferredLanguage',
    label: 'Preferred Portal Language',
    category: 'Languages',
    type: 'string',
    available: true,
    placeholder: 'e.g., en, hi, bn, ta',
  },

  // Device & Equipment
  {
    id: 'deviceCategory',
    label: 'Primary Device Category',
    category: 'Device & Equipment',
    type: 'enum',
    available: true,
    options: ['Smartphone', 'Other'],
  },
  {
    id: 'deviceType',
    label: 'Smartphone OS / Device Type',
    category: 'Device & Equipment',
    type: 'enum',
    available: true,
    options: ['Android', 'iPhone', 'Other'],
  },
  {
    id: 'deviceBrand',
    label: 'Device Brand',
    category: 'Device & Equipment',
    type: 'string',
    available: true,
    placeholder: 'e.g., Samsung, Apple, OnePlus, Xiaomi',
  },
  {
    id: 'deviceModel',
    label: 'Device Model',
    category: 'Device & Equipment',
    type: 'string',
    available: true,
    placeholder: 'e.g., iPhone 15, Galaxy S24',
  },
  {
    id: 'equipment',
    label: 'Owned Recording Equipment',
    category: 'Device & Equipment',
    type: 'array',
    available: true,
    options: [
      'macbook',
      'windows_laptop_camera',
      'action_camera',
      'dslr_mirrorless',
      'external_webcam',
      'external_mic',
      'tablet_camera',
      'other_device',
    ],
  },

  // Skills, Education & Work Preference
  {
    id: 'preferredIndustry',
    label: 'Preferred Industry / Skill Domain',
    category: 'Skills & Preferences',
    type: 'string',
    available: true,
    placeholder: 'e.g., Household Activities, Retail & Merchandising',
  },
  {
    id: 'workPreference',
    label: 'Work Preference',
    category: 'Skills & Preferences',
    type: 'enum',
    available: true,
    options: [
      'Work From Home',
      'Field Work',
      'Hybrid (Both Home & Field)',
    ],
  },
  {
    id: 'education',
    label: 'Education Level',
    category: 'Skills & Preferences',
    type: 'string',
    available: true,
    placeholder: 'e.g., Graduate, Postgraduate, 12th Pass',
  },

  // Verification, KYC & Availability
  {
    id: 'accountStatus',
    label: 'Candidate Verification / Account Status',
    category: 'Verification & Status',
    type: 'enum',
    available: true,
    options: ['Verified', 'Approved', 'Active', 'Pending Verification', 'Pending', 'Suspended', 'Rejected'],
  },
  {
    id: 'emailVerified',
    label: 'Email Verified',
    category: 'Verification & Status',
    type: 'boolean',
    available: true,
  },
  {
    id: 'mobileAvailable',
    label: 'Valid Mobile Number on File',
    category: 'Verification & Status',
    type: 'boolean',
    available: true,
  },
  {
    id: 'kycStatus',
    label: 'KYC Verification Status',
    category: 'Verification & Status',
    type: 'enum',
    available: true,
    options: ['Verified', 'Approved', 'Pending', 'Submitted', 'Not Submitted', 'Rejected'],
  },
  {
    id: 'panVerified',
    label: 'PAN Verified',
    category: 'Verification & Status',
    type: 'boolean',
    available: true,
  },
  {
    id: 'bankVerified',
    label: 'Bank Account Verified',
    category: 'Verification & Status',
    type: 'boolean',
    available: true,
  },
  {
    id: 'profileCompletionPct',
    label: 'Profile Completion (%)',
    category: 'Verification & Status',
    type: 'number',
    available: true,
    placeholder: '0 - 100',
  },

  // Live Platform Experience & QC Telemetry
  {
    id: 'completedProjectsCount',
    label: 'Previous Completed Projects',
    category: 'Experience & Performance',
    type: 'number',
    available: true,
    placeholder: 'e.g., 1',
  },
  {
    id: 'completedTasksCount',
    label: 'Previous Completed Tasks',
    category: 'Experience & Performance',
    type: 'number',
    available: true,
    placeholder: 'e.g., 3',
  },
  {
    id: 'activeProjectsCount',
    label: 'Current Active Projects',
    category: 'Experience & Performance',
    type: 'number',
    available: true,
    placeholder: 'e.g., 0',
  },
  {
    id: 'activeTasksCount',
    label: 'Current Active Tasks',
    category: 'Experience & Performance',
    type: 'number',
    available: true,
    placeholder: 'e.g., 2',
  },
  {
    id: 'previousQcScoreAvg',
    label: 'Average Technical QC Score (0-100)',
    category: 'Experience & Performance',
    type: 'number',
    available: true,
    placeholder: 'e.g., 75 (requires prior QC submission)',
  },
  {
    id: 'previousQcApprovalRate',
    label: 'Previous QC Approval Rate (%)',
    category: 'Experience & Performance',
    type: 'number',
    available: true,
    placeholder: 'e.g., 80 (requires prior reviewed submission)',
  },

  // Explicitly Unavailable Fields — Never Fabricated!
  {
    id: 'age',
    label: 'Age Range',
    category: 'Unavailable in Registration Schema',
    type: 'number',
    available: false,
    unavailableReason: 'Age / Date of Birth is not collected during contributor registration.',
  },
  {
    id: 'gender',
    label: 'Gender',
    category: 'Unavailable in Registration Schema',
    type: 'enum',
    available: false,
    unavailableReason: 'Gender is not collected during contributor registration.',
  },
  {
    id: 'osVersion',
    label: 'Operating System Version',
    category: 'Unavailable in Registration Schema',
    type: 'string',
    available: false,
    unavailableReason: 'OS version is not collected in contributor profiles.',
  },
  {
    id: 'cameraCapabilities',
    label: 'Hardware Camera Resolution / Capabilities',
    category: 'Unavailable in Registration Schema',
    type: 'string',
    available: false,
    unavailableReason: 'Live camera resolution is verified on-device inside the Recording Studio, not stored at registration.',
  },
];

export const ELIGIBILITY_FIELD_MAP = Object.fromEntries(
  ELIGIBILITY_FIELDS.map((f) => [f.id, f])
);

export const AVAILABLE_ELIGIBILITY_FIELDS = ELIGIBILITY_FIELDS.filter((f) => f.available);
export const UNAVAILABLE_ELIGIBILITY_FIELDS = ELIGIBILITY_FIELDS.filter((f) => !f.available);

/**
 * Built-in reusable rule templates that Admins can immediately use, duplicate, or customize.
 */
export const BUILT_IN_RULE_TEMPLATES = [
  {
    id: 'tpl-verified-android',
    name: 'Verified Android Candidates',
    description: 'Candidates with Android smartphones and verified/active account status.',
    scope: 'REUSABLE',
    active: true,
    isBuiltIn: true,
    ruleSet: {
      groupCombinator: 'AND',
      groups: [
        {
          id: 'g1',
          combinator: 'AND',
          conditions: [
            { id: 'c1', field: 'deviceType', operator: 'eq', value: 'Android' },
            { id: 'c2', field: 'accountStatus', operator: 'in', value: ['Verified', 'Approved', 'Active'] },
          ],
        },
      ],
    },
  },
  {
    id: 'tpl-uttar-pradesh',
    name: 'Uttar Pradesh Candidates',
    description: 'Registered contributors located in Uttar Pradesh, India.',
    scope: 'REUSABLE',
    active: true,
    isBuiltIn: true,
    ruleSet: {
      groupCombinator: 'AND',
      groups: [
        {
          id: 'g1',
          combinator: 'AND',
          conditions: [
            { id: 'c1', field: 'countryCode', operator: 'eq', value: 'IN' },
            { id: 'c2', field: 'state', operator: 'eq', value: 'Uttar Pradesh' },
          ],
        },
      ],
    },
  },
  {
    id: 'tpl-smartphone-hindi-english',
    name: 'Smartphone Contributors (Hindi or English)',
    description: 'Android or iPhone contributors who know Hindi or English.',
    scope: 'REUSABLE',
    active: true,
    isBuiltIn: true,
    ruleSet: {
      groupCombinator: 'AND',
      groups: [
        {
          id: 'g1',
          combinator: 'AND',
          conditions: [
            { id: 'c1', field: 'deviceType', operator: 'in', value: ['Android', 'iPhone'] },
            { id: 'c2', field: 'knownLanguages', operator: 'includes_any', value: ['hi', 'en'] },
          ],
        },
      ],
    },
  },
  {
    id: 'tpl-experienced-high-qc',
    name: 'Experienced Contributors (QC >= 75%)',
    description: 'Contributors with at least 1 completed task and average technical QC score >= 75.',
    scope: 'REUSABLE',
    active: true,
    isBuiltIn: true,
    ruleSet: {
      groupCombinator: 'AND',
      groups: [
        {
          id: 'g1',
          combinator: 'AND',
          conditions: [
            { id: 'c1', field: 'completedTasksCount', operator: 'gte', value: 1 },
            { id: 'c2', field: 'previousQcScoreAvg', operator: 'gte', value: 75 },
          ],
        },
      ],
    },
  },
];

const LANGUAGE_NAME_TO_CODE = {
  english: 'en',
  hindi: 'hi',
  bengali: 'bn',
  telugu: 'te',
  marathi: 'mr',
  tamil: 'ta',
  gujarati: 'gu',
  kannada: 'kn',
  malayalam: 'ml',
  punjabi: 'pa',
  odia: 'or',
  assamese: 'as',
  urdu: 'ur',
  sanskrit: 'sa',
  kashmiri: 'ks',
  konkani: 'kok',
  manipuri: 'mni',
  nepali: 'ne',
  sindhi: 'sd',
  dogri: 'doi',
  bodo: 'brx',
  santali: 'sat',
  maithili: 'mai',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  arabic: 'ar',
  portuguese: 'pt',
  russian: 'ru',
  japanese: 'ja',
  korean: 'ko',
  italian: 'it',
  dutch: 'nl',
  turkish: 'tr',
  indonesian: 'id',
  thai: 'th',
  vietnamese: 'vi',
  'chinese (simplified)': 'zh-cn',
  'chinese (traditional)': 'zh-tw',
};

function normalizeToken(val) {
  const clean = String(val ?? '').trim().toLowerCase();
  return LANGUAGE_NAME_TO_CODE[clean] || clean;
}

function parseListValue(val) {
  if (Array.isArray(val)) {
    return val.map((v) => String(v ?? '').trim()).filter(Boolean);
  }
  return String(val ?? '')
    .split(/[,;|]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Computes honest profile completion percentage from actual stored registration fields.
 */
export function computeCandidateProfileCompletion(candidate = {}) {
  const dev = candidate.recordingDevice && typeof candidate.recordingDevice === 'object'
    ? candidate.recordingDevice
    : {};
  const checks = [
    Boolean(String(candidate.fullName || '').trim()),
    Boolean(String(candidate.email || '').trim()),
    Boolean(String(candidate.mobile || candidate.mobileE164 || '').trim()),
    Boolean(String(candidate.country || candidate.countryCode || '').trim()),
    Boolean(String(candidate.state || '').trim()),
    Boolean(String(candidate.city || '').trim()),
    Boolean(String(candidate.pinCode || '').trim()),
    Boolean(
      String(dev.deviceType || dev.deviceCategory || '').trim() ||
        (Array.isArray(dev.otherEquipment) && dev.otherEquipment.length > 0)
    ),
    Boolean(
      (Array.isArray(candidate.knownLanguages) && candidate.knownLanguages.length > 0) ||
        String(candidate.preferredLanguage || '').trim()
    ),
    Boolean(String(candidate.preferredIndustry || candidate.customIndustry || '').trim()),
  ];
  const filled = checks.filter(Boolean).length;
  return Math.round((filled / checks.length) * 100);
}

/**
 * Resolves canonical account status for a candidate document.
 */
export function resolveCandidateAccountStatus(candidate = {}) {
  const raw = String(
    candidate.status || candidate.approvalStatus || candidate.verificationStatus || 'Pending Verification'
  ).trim();
  const lower = raw.toLowerCase();
  if (lower === 'suspended' || lower === 'blocked' || lower === 'deactivated') return 'Suspended';
  if (lower === 'rejected') return 'Rejected';
  if (lower === 'verified' || lower === 'approved' || lower === 'active') {
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }
  return raw || 'Pending Verification';
}

/**
 * Builds an authoritative per-candidate telemetry index from existing task assignments,
 * project assignments, and video submissions.
 */
export function buildCandidateTelemetryMap({
  assignments = [],
  projectAssignments = [],
  submissions = [],
} = {}) {
  const byUid = new Map();

  const ensure = (uid) => {
    if (!byUid.has(uid)) {
      byUid.set(uid, {
        activeTaskIds: new Set(),
        activeProjectIds: new Set(),
        completedTaskIds: new Set(),
        completedProjectIds: new Set(),
        assignedTaskIds: new Set(),
        assignedProjectIds: new Set(),
        projectAccessIds: new Set(),
        qcScores: [],
        qcReviewedCount: 0,
        qcApprovedCount: 0,
      });
    }
    return byUid.get(uid);
  };

  for (const pa of projectAssignments) {
    const uid = String(pa?.candidateUid || '').trim();
    const projectId = String(pa?.projectId || '').trim();
    if (!uid || !projectId) continue;
    const status = String(pa?.status || 'Assigned').trim();
    if (status === 'Cancelled' || status === 'Removed') continue;
    const entry = ensure(uid);
    entry.projectAccessIds.add(projectId);
    entry.assignedProjectIds.add(projectId);
    if (['Assigned', 'Active', 'In Progress', 'Pending'].includes(status)) {
      entry.activeProjectIds.add(projectId);
    } else if (status === 'Completed') {
      entry.completedProjectIds.add(projectId);
    }
  }

  for (const a of assignments) {
    const uid = String(a?.candidateUid || '').trim();
    if (!uid) continue;
    const entry = ensure(uid);
    const status = String(a?.status || 'Assigned').trim();
    const taskId = String(a?.taskId || '').trim();
    const projectId = String(a?.projectId || '').trim();

    if (taskId) entry.assignedTaskIds.add(taskId);
    if (projectId) entry.assignedProjectIds.add(projectId);

    if (ACTIVE_ASSIGNMENT_STATUSES.includes(status)) {
      if (taskId) entry.activeTaskIds.add(taskId);
      if (projectId) entry.activeProjectIds.add(projectId);
    } else if (status === 'Completed') {
      if (taskId) entry.completedTaskIds.add(taskId);
      if (projectId) entry.completedProjectIds.add(projectId);
    }
  }

  for (const s of submissions) {
    const uid = String(s?.candidateUid || '').trim();
    if (!uid) continue;
    const entry = ensure(uid);
    const score = Number(s?.qualityReport?.technicalQualityScore);
    if (Number.isFinite(score) && score >= 0 && score <= 100) {
      entry.qcScores.push(score);
    }
    const qcStatus = String(s?.qcStatus || '').toUpperCase();
    if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus)) {
      entry.qcReviewedCount += 1;
      if (qcStatus === 'APPROVED') entry.qcApprovedCount += 1;
    }
  }

  return byUid;
}

/**
 * Projects a candidate document + live telemetry into normalized evaluatable facts.
 */
export function extractCandidateFacts(candidate = {}, telemetry = null) {
  const uid = String(candidate.uid || candidate.id || '').trim();
  const dev =
    candidate.recordingDevice && typeof candidate.recordingDevice === 'object'
      ? candidate.recordingDevice
      : {};
  const deviceCategory =
    String(dev.deviceCategory || '').trim() ||
    (['Android', 'iPhone'].includes(dev.deviceType) ? 'Smartphone' : dev.deviceType ? 'Other' : '');
  const deviceType = String(dev.deviceType || '').trim();
  const deviceBrand = String(dev.brand || '').trim();
  const deviceModel = String(dev.customModel || dev.model || '').trim();
  const equipment = Array.isArray(dev.otherEquipment)
    ? dev.otherEquipment.map((x) => String(x || '').trim()).filter(Boolean)
    : [];

  const rawKnown = Array.isArray(candidate.knownLanguages)
    ? candidate.knownLanguages
    : candidate.preferredLanguage
      ? [candidate.preferredLanguage]
      : [];
  const knownLanguages = Array.from(
    new Set(rawKnown.map((l) => normalizeToken(l)).filter(Boolean))
  );

  const preferredLanguage = normalizeToken(candidate.preferredLanguage || knownLanguages[0] || '');
  const accountStatus = resolveCandidateAccountStatus(candidate);
  const kycStatus = String(candidate.kycStatus || 'Not Submitted').trim();
  const panVerified = Boolean(
    candidate.panVerified || String(candidate.panVerificationStatus || '').toUpperCase() === 'VERIFIED'
  );
  const bankVerified = Boolean(
    candidate.bankVerified || String(candidate.bankVerificationStatus || '').toUpperCase() === 'VERIFIED'
  );

  const activeProjectsCount = telemetry ? telemetry.activeProjectIds.size : 0;
  const activeTasksCount = telemetry ? telemetry.activeTaskIds.size : 0;
  const completedProjectsCount = telemetry ? telemetry.completedProjectIds.size : 0;
  const completedTasksCount = telemetry ? telemetry.completedTaskIds.size : 0;
  const previousQcScoreAvg =
    telemetry && telemetry.qcScores.length > 0
      ? Math.round(telemetry.qcScores.reduce((a, b) => a + b, 0) / telemetry.qcScores.length)
      : null;
  const previousQcApprovalRate =
    telemetry && telemetry.qcReviewedCount > 0
      ? Math.round((telemetry.qcApprovedCount / telemetry.qcReviewedCount) * 100)
      : null;

  return {
    uid,
    candidateId: String(candidate.candidateId || `FZ-${uid.slice(0, 8).toUpperCase()}`).trim(),
    fullName: String(candidate.fullName || candidate.displayName || 'Candidate').trim(),
    email: String(candidate.email || '').trim().toLowerCase(),
    country: String(candidate.country || (candidate.countryCode === 'IN' ? 'India' : '')).trim(),
    countryCode: String(candidate.countryCode || '').trim().toUpperCase(),
    state: String(candidate.state || '').trim(),
    city: String(candidate.city || '').trim(),
    pinCode: String(candidate.pinCode || '').trim(),
    knownLanguages,
    preferredLanguage,
    deviceCategory,
    deviceType,
    deviceBrand,
    deviceModel,
    equipment,
    preferredIndustry: String(candidate.customIndustry || candidate.preferredIndustry || '').trim(),
    workPreference: String(candidate.workPreference || '').trim(),
    education: String(candidate.education || '').trim(),
    accountStatus,
    emailVerified: Boolean(candidate.emailVerified),
    mobileAvailable: Boolean(String(candidate.mobileE164 || candidate.mobile || '').trim().length >= 7),
    kycStatus,
    panVerified,
    bankVerified,
    profileCompletionPct: computeCandidateProfileCompletion(candidate),
    completedProjectsCount,
    completedTasksCount,
    activeProjectsCount,
    activeTasksCount,
    previousQcScoreAvg,
    previousQcApprovalRate,
    createdAtIso: String(candidate.createdAtIso || candidate.createdAt || ''),
  };
}

/**
 * Normalizes and validates a ruleSet `{ groupCombinator: 'AND'|'OR', groups: [...] }`.
 * Rejects unavailable or unknown fields so unverified data can never silently filter candidates.
 */
export function validateRuleSet(ruleSet = null) {
  if (!ruleSet || !Array.isArray(ruleSet.groups) || ruleSet.groups.length === 0) {
    return {
      valid: true,
      normalized: { groupCombinator: 'AND', groups: [] },
      errors: [],
    };
  }

  const errors = [];
  const groupCombinator = String(ruleSet.groupCombinator || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
  const normalizedGroups = [];

  for (let gi = 0; gi < ruleSet.groups.length; gi += 1) {
    const rawGroup = ruleSet.groups[gi];
    if (!rawGroup || typeof rawGroup !== 'object') continue;
    const combinator = String(rawGroup.combinator || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
    const rawConds = Array.isArray(rawGroup.conditions) ? rawGroup.conditions : [];
    const normalizedConds = [];

    for (let ci = 0; ci < rawConds.length; ci += 1) {
      const cond = rawConds[ci];
      if (!cond || typeof cond !== 'object') continue;
      const fieldId = String(cond.field || '').trim();
      const fieldMeta = ELIGIBILITY_FIELD_MAP[fieldId];
      if (!fieldMeta) {
        errors.push(`Unknown eligibility field "${fieldId || 'empty'}" in group ${gi + 1}.`);
        continue;
      }
      if (!fieldMeta.available) {
        errors.push(
          `Field "${fieldMeta.label}" is unavailable in current candidate profiles (${fieldMeta.unavailableReason}).`
        );
        continue;
      }
      const operator = String(cond.operator || 'eq').trim();
      const opMeta = RULE_OPERATORS.find((o) => o.id === operator);
      if (!opMeta || !opMeta.types.includes(fieldMeta.type)) {
        errors.push(`Operator "${operator}" is not valid for field "${fieldMeta.label}".`);
        continue;
      }

      if (!['is_true', 'is_false'].includes(operator)) {
        if (operator === 'between') {
          const minV = Number(cond.min ?? cond.value?.[0]);
          const maxV = Number(cond.max ?? cond.value?.[1]);
          if (!Number.isFinite(minV) || !Number.isFinite(maxV) || minV > maxV) {
            errors.push(`Field "${fieldMeta.label}" between range requires valid min <= max.`);
            continue;
          }
          normalizedConds.push({
            id: String(cond.id || `c_${gi}_${ci}`),
            field: fieldId,
            operator,
            min: minV,
            max: maxV,
            value: [minV, maxV],
          });
          continue;
        }
        const emptyVal =
          Array.isArray(cond.value)
            ? cond.value.filter((v) => String(v ?? '').trim() !== '').length === 0
            : String(cond.value ?? '').trim() === '';
        if (emptyVal) {
          errors.push(`Value is required for "${fieldMeta.label}" (${opMeta.label}).`);
          continue;
        }
      }

      normalizedConds.push({
        id: String(cond.id || `c_${gi}_${ci}`),
        field: fieldId,
        operator,
        value: cond.value ?? '',
      });
    }

    if (normalizedConds.length > 0) {
      normalizedGroups.push({
        id: String(rawGroup.id || `g_${gi}`),
        combinator,
        conditions: normalizedConds,
      });
    }
  }

  return {
    valid: errors.length === 0,
    normalized: { groupCombinator, groups: normalizedGroups },
    errors,
  };
}

/**
 * Evaluates a single condition against extracted candidate facts.
 */
export function evaluateCondition(facts, condition) {
  const fieldMeta = ELIGIBILITY_FIELD_MAP[condition.field];
  if (!fieldMeta || !fieldMeta.available) {
    return {
      passed: false,
      reason: `Unavailable field: ${condition.field}`,
    };
  }

  const actual = facts[condition.field];
  const op = condition.operator;
  const label = fieldMeta.label;

  if (fieldMeta.type === 'boolean') {
    const boolVal = Boolean(actual);
    const passed = op === 'is_true' ? boolVal === true : boolVal === false;
    return {
      passed,
      reason: passed ? '' : `${label} is ${boolVal ? 'Yes' : 'No'} (expected ${op === 'is_true' ? 'Yes' : 'No'})`,
    };
  }

  if (fieldMeta.type === 'number') {
    if (actual === null || actual === undefined || !Number.isFinite(Number(actual))) {
      return {
        passed: false,
        reason: `${label} is unavailable for this candidate (no prior records)`,
      };
    }
    const num = Number(actual);
    if (op === 'between') {
      const minV = Number(condition.min ?? condition.value?.[0]);
      const maxV = Number(condition.max ?? condition.value?.[1]);
      const passed = num >= minV && num <= maxV;
      return {
        passed,
        reason: passed ? '' : `${label} is ${num} (required ${minV}–${maxV})`,
      };
    }
    const target = Number(condition.value);
    let passed = false;
    if (op === 'eq') passed = num === target;
    else if (op === 'neq') passed = num !== target;
    else if (op === 'gte') passed = num >= target;
    else if (op === 'lte') passed = num <= target;
    return {
      passed,
      reason: passed ? '' : `${label} is ${num} (required ${op} ${target})`,
    };
  }

  if (fieldMeta.type === 'array') {
    const actualList = Array.isArray(actual)
      ? actual.map((v) => (condition.field === 'knownLanguages' ? normalizeToken(v) : String(v).trim().toLowerCase()))
      : [];
    const targetList = parseListValue(condition.value).map((v) =>
      condition.field === 'knownLanguages' ? normalizeToken(v) : v.toLowerCase()
    );
    const actualSet = new Set(actualList);
    if (op === 'includes_all') {
      const missing = targetList.filter((t) => !actualSet.has(t));
      return {
        passed: missing.length === 0,
        reason: missing.length === 0 ? '' : `${label} missing: ${missing.join(', ')}`,
      };
    }
    // includes_any
    const matched = targetList.some((t) => actualSet.has(t));
    return {
      passed: matched,
      reason: matched ? '' : `${label} does not include any of: ${targetList.join(', ')}`,
    };
  }

  // string / enum
  const actualStr =
    condition.field === 'preferredLanguage'
      ? normalizeToken(actual)
      : String(actual ?? '').trim().toLowerCase();

  if (op === 'in' || op === 'not_in') {
    const targets = parseListValue(condition.value).map((v) =>
      condition.field === 'preferredLanguage' ? normalizeToken(v) : v.toLowerCase()
    );
    const inList = targets.includes(actualStr);
    const passed = op === 'in' ? inList : !inList;
    return {
      passed,
      reason: passed
        ? ''
        : `${label} is "${actual || 'Not set'}" (required ${op === 'in' ? 'one of' : 'none of'}: ${parseListValue(condition.value).join(', ')})`,
    };
  }

  const targetStr =
    condition.field === 'preferredLanguage'
      ? normalizeToken(condition.value)
      : String(condition.value ?? '').trim().toLowerCase();

  let passed = false;
  if (op === 'eq') passed = actualStr === targetStr;
  else if (op === 'neq') passed = actualStr !== targetStr;
  else if (op === 'contains') passed = actualStr.includes(targetStr);
  else if (op === 'starts_with') passed = actualStr.startsWith(targetStr);

  return {
    passed,
    reason: passed
      ? ''
      : `${label} is "${actual || 'Not set'}" (required ${op} "${condition.value}")`,
  };
}

/**
 * Evaluates a full multi-group AND/OR ruleSet against a candidate's extracted facts.
 */
export function evaluateRuleSet(facts, ruleSet = null, labelPrefix = '') {
  const checked = validateRuleSet(ruleSet);
  if (!checked.valid) {
    return {
      matched: false,
      reasons: checked.errors,
    };
  }
  const { groupCombinator, groups } = checked.normalized;
  if (groups.length === 0) {
    return { matched: true, reasons: [] };
  }

  const groupResults = groups.map((group) => {
    const condResults = group.conditions.map((c) => evaluateCondition(facts, c));
    const passed =
      group.combinator === 'OR'
        ? condResults.some((r) => r.passed)
        : condResults.every((r) => r.passed);
    const failedReasons = condResults.filter((r) => !r.passed).map((r) => r.reason).filter(Boolean);
    return { passed, failedReasons, combinator: group.combinator };
  });

  const matched =
    groupCombinator === 'OR'
      ? groupResults.some((g) => g.passed)
      : groupResults.every((g) => g.passed);

  if (matched) return { matched: true, reasons: [] };

  const reasons = [];
  for (const gr of groupResults) {
    if (!gr.passed) {
      if (gr.combinator === 'OR') {
        reasons.push(`${labelPrefix}None of OR conditions met (${gr.failedReasons.join(' OR ')})`);
      } else {
        for (const r of gr.failedReasons) {
          reasons.push(`${labelPrefix}${r}`);
        }
      }
    }
  }
  return { matched: false, reasons };
}

/**
 * Sorts eligible candidates deterministically according to Admin-selected assignment priority
 * and distribution method.
 */
export function sortCandidatesByPriority(
  items = [],
  priority = 'LEAST_LOADED',
  distributionMethod = ''
) {
  const list = [...items];
  const dist = String(distributionMethod || '').toUpperCase();

  list.sort((a, b) => {
    if (dist === 'AVAILABILITY_BASED') {
      const aIdle = a.facts.activeTasksCount === 0 && a.facts.activeProjectsCount === 0 ? 0 : 1;
      const bIdle = b.facts.activeTasksCount === 0 && b.facts.activeProjectsCount === 0 ? 0 : 1;
      if (aIdle !== bIdle) return aIdle - bIdle;
      if (a.facts.activeProjectsCount !== b.facts.activeProjectsCount) {
        return a.facts.activeProjectsCount - b.facts.activeProjectsCount;
      }
      if (a.facts.activeTasksCount !== b.facts.activeTasksCount) {
        return a.facts.activeTasksCount - b.facts.activeTasksCount;
      }
    } else if (dist === 'WORKLOAD_BASED') {
      if (a.facts.activeTasksCount !== b.facts.activeTasksCount) {
        return a.facts.activeTasksCount - b.facts.activeTasksCount;
      }
      if (a.facts.activeProjectsCount !== b.facts.activeProjectsCount) {
        return a.facts.activeProjectsCount - b.facts.activeProjectsCount;
      }
    }

    if (priority === 'HIGHEST_QC_SCORE' || (dist === 'PRIORITY_BASED' && priority === 'LEAST_LOADED')) {
      const sa = a.facts.previousQcScoreAvg ?? -1;
      const sb = b.facts.previousQcScoreAvg ?? -1;
      if (sb !== sa) return sb - sa;
      if (b.facts.completedTasksCount !== a.facts.completedTasksCount) {
        return b.facts.completedTasksCount - a.facts.completedTasksCount;
      }
    } else if (priority === 'MOST_EXPERIENCED') {
      if (b.facts.completedTasksCount !== a.facts.completedTasksCount) {
        return b.facts.completedTasksCount - a.facts.completedTasksCount;
      }
    } else if (priority === 'PROFILE_COMPLETION') {
      if (b.facts.profileCompletionPct !== a.facts.profileCompletionPct) {
        return b.facts.profileCompletionPct - a.facts.profileCompletionPct;
      }
    } else if (priority === 'NEWEST_REGISTERED') {
      const da = String(a.facts.createdAtIso || '');
      const db = String(b.facts.createdAtIso || '');
      if (db !== da) return db.localeCompare(da);
    } else {
      // LEAST_LOADED (default)
      if (a.facts.activeTasksCount !== b.facts.activeTasksCount) {
        return a.facts.activeTasksCount - b.facts.activeTasksCount;
      }
      if (a.facts.activeProjectsCount !== b.facts.activeProjectsCount) {
        return a.facts.activeProjectsCount - b.facts.activeProjectsCount;
      }
    }
    return a.facts.uid.localeCompare(b.facts.uid);
  });
  return list;
}

/**
 * Matches a candidate against lightweight operational search & filter criteria
 * used by server-side paginated bulk candidate browsing and "Select All Eligible".
 */
export function matchesCandidateSearchFilters(facts, filters = {}) {
  const search = String(filters.search || '').trim().toLowerCase();
  if (search) {
    const hay = `${facts.fullName} ${facts.email} ${facts.candidateId} ${facts.state} ${facts.city} ${facts.deviceModel} ${facts.deviceBrand}`.toLowerCase();
    if (!hay.includes(search)) return false;
  }
  const countryCode = String(filters.countryCode || '').trim().toUpperCase();
  if (countryCode && facts.countryCode !== countryCode) return false;
  const state = String(filters.state || '').trim().toLowerCase();
  if (state && !facts.state.toLowerCase().includes(state)) return false;
  const city = String(filters.city || '').trim().toLowerCase();
  if (city && !facts.city.toLowerCase().includes(city)) return false;
  const deviceType = String(filters.deviceType || '').trim().toLowerCase();
  if (deviceType && facts.deviceType.toLowerCase() !== deviceType) return false;
  const language = String(filters.language || '').trim();
  if (language) {
    const normLang = normalizeToken(language);
    if (!facts.knownLanguages.includes(normLang) && facts.preferredLanguage !== normLang) {
      return false;
    }
  }
  const status = String(filters.status || '').trim().toLowerCase();
  if (status && facts.accountStatus.toLowerCase() !== status) return false;
  const kycStatus = String(filters.kycStatus || '').trim().toLowerCase();
  if (kycStatus && facts.kycStatus.toLowerCase() !== kycStatus) return false;
  return true;
}

/**
 * Server-side paginated & filtered candidate directory view for scalable Bulk Manual Selection.
 * Never returns sensitive KYC/PAN/bank fields — strictly sanitized operational attributes + workload state.
 */
export function filterAndPaginateCandidates({
  candidates = [],
  existingAssignments = [],
  existingProjectAssignments = [],
  submissions = [],
  projectId = '',
  taskId = '',
  targetScope = 'TASK',
  filters = {},
  controls = {},
  page = 1,
  pageSize = 25,
} = {}) {
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safePageSize = Math.max(1, Math.min(100, Math.floor(Number(pageSize) || 25)));
  const scope = String(targetScope || 'TASK').toUpperCase() === 'PROJECT' ? 'PROJECT' : 'TASK';
  const maxActiveProjects = Math.max(0, Math.floor(Number(controls.maxActiveProjectsPerCandidate || 0)));
  const maxActiveTasks = Math.max(0, Math.floor(Number(controls.maxActiveTasksPerCandidate || 0)));
  const allowReassignRejected = Boolean(controls.allowReassignRejected);

  const telemetryMap = buildCandidateTelemetryMap({
    assignments: existingAssignments,
    projectAssignments: existingProjectAssignments,
    submissions,
  });

  const existingTaskMap = new Map();
  for (const a of existingAssignments) {
    if (a?.taskId && a?.candidateUid) {
      existingTaskMap.set(`${a.taskId}_${a.candidateUid}`, a);
    }
  }
  const existingProjectAccessMap = new Map();
  for (const pa of existingProjectAssignments) {
    if (pa?.projectId && pa?.candidateUid && pa.status !== 'Cancelled' && pa.status !== 'Removed') {
      existingProjectAccessMap.set(`${pa.projectId}_${pa.candidateUid}`, pa);
    }
  }

  const eligibilityFilter = String(filters.eligibilityFilter || 'all').trim().toLowerCase();
  const rows = [];
  let eligibleTotal = 0;
  let alreadyAssignedTotal = 0;
  let unavailableTotal = 0;
  let workingOnOtherProjectsTotal = 0;

  for (const rawCand of candidates) {
    const uid = String(rawCand?.uid || rawCand?.id || '').trim();
    if (!uid) continue;
    const telemetry = telemetryMap.get(uid) || null;
    const facts = extractCandidateFacts(rawCand, telemetry);

    if (!matchesCandidateSearchFilters(facts, filters)) continue;

    const otherProjects = telemetry
      ? Array.from(telemetry.activeProjectIds).filter((pid) => !projectId || pid !== projectId)
      : [];
    const workingOnOtherProjects = otherProjects.length > 0;
    const alreadyAssignedToProject = Boolean(
      projectId &&
        (existingProjectAccessMap.has(`${projectId}_${uid}`) ||
          (telemetry && telemetry.assignedProjectIds.has(projectId)))
    );
    const existingTask = taskId ? existingTaskMap.get(`${taskId}_${uid}`) : null;
    const alreadyAssignedToTask = Boolean(
      existingTask && !(allowReassignRejected && existingTask.status === 'Rejected')
    );
    const isAlreadyAssignedForTarget =
      scope === 'PROJECT' ? alreadyAssignedToProject : Boolean(taskId && alreadyAssignedToTask);

    const accountBlocked = facts.accountStatus === 'Suspended' || facts.accountStatus === 'Rejected';
    const alreadyActiveOnTargetProject = Boolean(projectId && telemetry && telemetry.activeProjectIds.has(projectId));
    const overProjectCap =
      maxActiveProjects > 0 && !alreadyActiveOnTargetProject && facts.activeProjectsCount >= maxActiveProjects;
    const overTaskCap = scope === 'TASK' && maxActiveTasks > 0 && facts.activeTasksCount >= maxActiveTasks;
    const workloadUnavailable = overProjectCap || overTaskCap;

    let availabilityState = 'ELIGIBLE';
    let availabilityReason = 'Available for assignment';
    if (accountBlocked) {
      availabilityState = 'INELIGIBLE';
      availabilityReason = `Account status is ${facts.accountStatus}`;
    } else if (isAlreadyAssignedForTarget) {
      availabilityState = 'ALREADY_ASSIGNED';
      availabilityReason =
        scope === 'PROJECT' ? 'Already assigned to this project' : 'Already assigned to this task';
    } else if (workloadUnavailable) {
      availabilityState = 'UNAVAILABLE_WORKLOAD';
      availabilityReason = overProjectCap
        ? `At max active projects (${facts.activeProjectsCount}/${maxActiveProjects})`
        : `At max active tasks (${facts.activeTasksCount}/${maxActiveTasks})`;
    }

    if (workingOnOtherProjects) workingOnOtherProjectsTotal += 1;
    if (availabilityState === 'ELIGIBLE') eligibleTotal += 1;
    else if (availabilityState === 'ALREADY_ASSIGNED') alreadyAssignedTotal += 1;
    else unavailableTotal += 1;

    if (eligibilityFilter === 'eligible' && availabilityState !== 'ELIGIBLE') continue;
    if (eligibilityFilter === 'already_assigned' && availabilityState !== 'ALREADY_ASSIGNED') continue;
    if (eligibilityFilter === 'unavailable_workload' && availabilityState !== 'UNAVAILABLE_WORKLOAD') continue;
    if (eligibilityFilter === 'working_other' && !workingOnOtherProjects) continue;

    rows.push({
      uid,
      candidateId: facts.candidateId,
      fullName: facts.fullName,
      email: facts.email,
      country: facts.country || facts.countryCode || '—',
      countryCode: facts.countryCode || '',
      state: facts.state || '—',
      city: facts.city || '—',
      deviceType: facts.deviceType || facts.deviceCategory || '—',
      deviceModel: facts.deviceModel || facts.deviceBrand || '—',
      knownLanguages: facts.knownLanguages,
      accountStatus: facts.accountStatus,
      kycStatus: facts.kycStatus,
      profileCompletionPct: facts.profileCompletionPct,
      activeProjectsCount: facts.activeProjectsCount,
      activeTasksCount: facts.activeTasksCount,
      completedTasksCount: facts.completedTasksCount,
      previousQcScoreAvg: facts.previousQcScoreAvg,
      workingOnOtherProjects,
      otherActiveProjectsCount: otherProjects.length,
      alreadyAssignedToProject,
      alreadyAssignedToTask,
      availabilityState,
      availabilityReason,
    });
  }

  rows.sort((a, b) => a.fullName.localeCompare(b.fullName) || a.uid.localeCompare(b.uid));

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const clampedPage = Math.min(safePage, totalPages);
  const start = (clampedPage - 1) * safePageSize;
  const items = rows.slice(start, start + safePageSize);

  return {
    items,
    pagination: {
      page: clampedPage,
      pageSize: safePageSize,
      total,
      totalPages,
      hasNextPage: clampedPage < totalPages,
      hasPrevPage: clampedPage > 1,
    },
    counts: {
      matchedTotal: eligibleTotal + alreadyAssignedTotal + unavailableTotal,
      eligibleTotal,
      alreadyAssignedTotal,
      unavailableTotal,
      workingOnOtherProjectsTotal,
    },
  };
}

/**
 * Core Eligibility & Assignment Preview Engine.
 * Evaluates Project Rules, Task Rules, Account Status, Duplicate Assignments, Distribution Methods,
 * Multi-Task Priority Ordering, and Capacity Caps across Project-level OR Task-level assignments.
 *
 * PURE & SIDE-EFFECT FREE: NEVER mutates Firestore or creates assignments.
 */
export function evaluateAssignmentEligibility({
  mode = 'RULE_BASED',
  targetScope = 'TASK',
  project,
  tasks = [],
  candidates = [],
  existingAssignments = [],
  existingProjectAssignments = [],
  submissions = [],
  projectRuleSet = null,
  taskRuleSet = null,
  manualCandidateUids = [],
  selectAllEligible = false,
  excludedCandidateUids = [],
  manualFilters = null,
  taskOrderConfig = [],
  controls = {},
} = {}) {
  const scope = String(targetScope || 'TASK').toUpperCase() === 'PROJECT' ? 'PROJECT' : 'TASK';
  const rawTasks = Array.isArray(tasks) ? tasks.filter((t) => t?.id) : [];

  // Apply explicit task priority ordering & per-task candidate caps when configured
  const taskConfigMap = new Map();
  if (Array.isArray(taskOrderConfig)) {
    taskOrderConfig.forEach((cfg, idx) => {
      const tid = String(cfg?.taskId || '').trim();
      if (!tid) return;
      taskConfigMap.set(tid, {
        order: Number.isFinite(Number(cfg.order)) ? Number(cfg.order) : idx,
        priority: Number.isFinite(Number(cfg.priority)) ? Number(cfg.priority) : idx + 1,
        maxCandidates: Math.max(0, Math.floor(Number(cfg.maxCandidates || 0))),
      });
    });
  }

  const safeTasks = [...rawTasks].sort((a, b) => {
    const ca = taskConfigMap.get(a.id);
    const cb = taskConfigMap.get(b.id);
    if (ca && cb) {
      if (ca.priority !== cb.priority) return ca.priority - cb.priority;
      if (ca.order !== cb.order) return ca.order - cb.order;
    } else if (ca) {
      return -1;
    } else if (cb) {
      return 1;
    }
    return String(a.title || a.id).localeCompare(String(b.title || b.id));
  });

  const projectId = String(project?.id || safeTasks[0]?.projectId || '').trim();
  const priority = String(controls.priority || 'LEAST_LOADED').trim();
  const distributionMethod = DISTRIBUTION_METHODS.some((d) => d.id === String(controls.distributionMethod || '').toUpperCase())
    ? String(controls.distributionMethod).toUpperCase()
    : 'WORKLOAD_BASED';

  const maxCandidatesPerProject = Math.max(0, Math.floor(Number(controls.maxCandidatesPerProject || 0)));
  const maxCandidatesPerTask = Math.max(0, Math.floor(Number(controls.maxCandidatesPerTask || 0)));
  const maxActiveProjectsPerCandidate = Math.max(0, Math.floor(Number(controls.maxActiveProjectsPerCandidate || 0)));
  const maxActiveTasksPerCandidate = Math.max(0, Math.floor(Number(controls.maxActiveTasksPerCandidate || 0)));
  const targetCount = Math.max(0, Math.floor(Number(controls.targetCount || 0)));
  const allowReassignRejected = Boolean(controls.allowReassignRejected);
  const singleTaskRoundRobin = Boolean(controls.singleTaskRoundRobin);

  // Validate rule sets first (fail closed on unavailable/invalid fields)
  const projRuleCheck = validateRuleSet(projectRuleSet);
  const taskRuleCheck = validateRuleSet(scope === 'PROJECT' ? null : taskRuleSet);
  const ruleErrors = [...projRuleCheck.errors, ...taskRuleCheck.errors];
  if (ruleErrors.length > 0) {
    return {
      ok: false,
      ruleErrors,
      summary: null,
      selectedCandidates: [],
      excludedCandidates: [],
      plannedPairs: [],
      plannedProjectAssignments: [],
    };
  }

  const telemetryMap = buildCandidateTelemetryMap({
    assignments: existingAssignments,
    projectAssignments: existingProjectAssignments,
    submissions,
  });

  // Track existing assignments by (taskId, candidateUid) and distinct candidates already on this project
  const existingPairMap = new Map();
  const existingProjectCandidates = new Set();
  const existingProjectAccessSet = new Set();
  const existingTaskCandidateCounts = new Map();

  for (const pa of existingProjectAssignments) {
    const aUid = String(pa?.candidateUid || '').trim();
    const aProjId = String(pa?.projectId || '').trim();
    const aStatus = String(pa?.status || 'Assigned').trim();
    if (!aUid || !aProjId) continue;
    if (aProjId === projectId && aStatus !== 'Cancelled' && aStatus !== 'Removed') {
      existingProjectAccessSet.add(aUid);
      existingProjectCandidates.add(aUid);
    }
  }

  for (const a of existingAssignments) {
    const aTaskId = String(a?.taskId || '').trim();
    const aUid = String(a?.candidateUid || '').trim();
    const aProjId = String(a?.projectId || '').trim();
    const aStatus = String(a?.status || '').trim();
    if (!aUid) continue;
    if (aProjId === projectId && aStatus !== 'Rejected') {
      existingProjectCandidates.add(aUid);
    }
    if (aTaskId) {
      existingPairMap.set(`${aTaskId}_${aUid}`, a);
      if (aStatus !== 'Rejected') {
        existingTaskCandidateCounts.set(aTaskId, (existingTaskCandidateCounts.get(aTaskId) || 0) + 1);
      }
    }
  }

  const manualUidSet = new Set(
    (Array.isArray(manualCandidateUids) ? manualCandidateUids : [])
      .map((u) => String(u || '').trim())
      .filter(Boolean)
  );
  const excludedUidSet = new Set(
    (Array.isArray(excludedCandidateUids) ? excludedCandidateUids : [])
      .map((u) => String(u || '').trim())
      .filter(Boolean)
  );

  let candidatePool = candidates;
  if (mode === 'MANUAL') {
    if (selectAllEligible) {
      candidatePool = candidates.filter((c) => {
        const uid = String(c.uid || c.id || '').trim();
        if (!uid || excludedUidSet.has(uid)) return false;
        if (manualFilters) {
          const facts = extractCandidateFacts(c, telemetryMap.get(uid) || null);
          return matchesCandidateSearchFilters(facts, manualFilters);
        }
        return true;
      });
    } else if (manualUidSet.size > 0) {
      candidatePool = candidates.filter((c) => {
        const uid = String(c.uid || c.id || '').trim();
        return manualUidSet.has(uid) && !excludedUidSet.has(uid);
      });
    } else if (excludedUidSet.size > 0) {
      candidatePool = candidates.filter((c) => !excludedUidSet.has(String(c.uid || c.id || '').trim()));
    }
  } else if (excludedUidSet.size > 0) {
    candidatePool = candidates.filter((c) => !excludedUidSet.has(String(c.uid || c.id || '').trim()));
  }

  const matchingRulesCandidates = [];
  const excludedCandidates = [];
  let alreadyAssignedCount = 0;
  let matchingAllRulesCount = 0;
  let unavailableWorkloadCount = 0;
  let excludedByRulesCount = 0;
  let workingOnOtherProjectsCount = 0;

  for (const rawCand of candidatePool) {
    const uid = String(rawCand?.uid || rawCand?.id || '').trim();
    if (!uid) continue;
    const telemetry = telemetryMap.get(uid) || null;
    const facts = extractCandidateFacts(rawCand, telemetry);

    const otherProjects = telemetry
      ? Array.from(telemetry.activeProjectIds).filter((pid) => !projectId || pid !== projectId)
      : [];
    const workingOnOtherProjects = otherProjects.length > 0;
    if (workingOnOtherProjects) workingOnOtherProjectsCount += 1;

    const exclusionReasons = [];
    let failedByRule = false;
    let failedByWorkload = false;

    // 1. Account standing (Suspended / Rejected accounts cannot be assigned)
    if (facts.accountStatus === 'Suspended' || facts.accountStatus === 'Rejected') {
      failedByRule = true;
      exclusionReasons.push(`Candidate account status is ${facts.accountStatus}`);
    }

    // 2. Project-level and Task-level eligibility rules (evaluated independently)
    let matchedRules = true;
    if (mode !== 'MANUAL') {
      const pEval = evaluateRuleSet(facts, projRuleCheck.normalized, 'Project rule: ');
      const tEval =
        scope === 'PROJECT'
          ? { matched: true, reasons: [] }
          : evaluateRuleSet(facts, taskRuleCheck.normalized, 'Task rule: ');
      if (!pEval.matched) {
        matchedRules = false;
        failedByRule = true;
        exclusionReasons.push(...pEval.reasons);
      }
      if (!tEval.matched) {
        matchedRules = false;
        failedByRule = true;
        exclusionReasons.push(...tEval.reasons);
      }
    }
    if (matchedRules) {
      matchingAllRulesCount += 1;
    }

    // 3. Duplicate check (strictly separated for PROJECT scope vs TASK scope)
    const eligibleTaskIdsForCandidate = [];
    if (scope === 'PROJECT') {
      const alreadyOnProject = existingProjectAccessSet.has(uid);
      if (alreadyOnProject) {
        alreadyAssignedCount += 1;
        exclusionReasons.push('Already assigned to this project');
      }
    } else {
      let alreadyOnAllTargetTasks = safeTasks.length > 0;
      for (const t of safeTasks) {
        const existing = existingPairMap.get(`${t.id}_${uid}`);
        const isDuplicate = Boolean(
          existing && !(allowReassignRejected && existing.status === 'Rejected')
        );
        if (!isDuplicate) {
          alreadyOnAllTargetTasks = false;
          eligibleTaskIdsForCandidate.push(t.id);
        }
      }
      if (safeTasks.length > 0 && alreadyOnAllTargetTasks) {
        alreadyAssignedCount += 1;
        exclusionReasons.push(
          safeTasks.length === 1
            ? 'Already assigned to this task'
            : 'Already assigned to all selected tasks'
        );
      }
    }

    // 4. Candidate workload / capacity limits
    const alreadyActiveOnThisProject = telemetry ? telemetry.activeProjectIds.has(projectId) : false;
    if (
      maxActiveProjectsPerCandidate > 0 &&
      !alreadyActiveOnThisProject &&
      facts.activeProjectsCount >= maxActiveProjectsPerCandidate
    ) {
      failedByWorkload = true;
      exclusionReasons.push(
        `Candidate at max active projects limit (${facts.activeProjectsCount}/${maxActiveProjectsPerCandidate})`
      );
    }
    if (
      scope === 'TASK' &&
      maxActiveTasksPerCandidate > 0 &&
      facts.activeTasksCount >= maxActiveTasksPerCandidate
    ) {
      failedByWorkload = true;
      exclusionReasons.push(
        `Candidate at max active tasks limit (${facts.activeTasksCount}/${maxActiveTasksPerCandidate})`
      );
    }

    if (exclusionReasons.length > 0) {
      if (failedByRule) excludedByRulesCount += 1;
      if (failedByWorkload) unavailableWorkloadCount += 1;
      excludedCandidates.push({
        uid,
        candidateId: facts.candidateId,
        fullName: facts.fullName,
        country: facts.country || facts.countryCode || '—',
        state: facts.state || '—',
        city: facts.city || '—',
        deviceType: facts.deviceType || facts.deviceCategory || '—',
        knownLanguages: facts.knownLanguages,
        accountStatus: facts.accountStatus,
        kycStatus: facts.kycStatus,
        activeProjectsCount: facts.activeProjectsCount,
        activeTasksCount: facts.activeTasksCount,
        workingOnOtherProjects,
        previousQcScoreAvg: facts.previousQcScoreAvg,
        exclusionCategory: failedByRule
          ? 'RULE'
          : failedByWorkload
            ? 'WORKLOAD'
            : 'ALREADY_ASSIGNED',
        exclusionReasons,
      });
    } else {
      matchingRulesCandidates.push({
        candidate: rawCand,
        facts,
        workingOnOtherProjects,
        eligibleTaskIds: eligibleTaskIdsForCandidate,
      });
    }
  }

  // Sort eligible available candidates by distribution method + priority
  const orderedEligible = sortCandidatesByPriority(
    matchingRulesCandidates,
    priority,
    distributionMethod
  );

  // Apply project-level cap, per-task cap (including per-task overrides), candidate task slots, and targetCount
  const projectCurrentSet = new Set(existingProjectCandidates);
  const taskCounts = new Map(existingTaskCandidateCounts);

  const getTaskCap = (taskId) => {
    const specific = taskConfigMap.get(taskId)?.maxCandidates || 0;
    return specific > 0 ? specific : maxCandidatesPerTask;
  };

  const selectedCandidates = [];
  const plannedPairs = [];
  const plannedProjectAssignments = [];

  for (const item of orderedEligible) {
    const { facts, eligibleTaskIds, workingOnOtherProjects } = item;

    if (targetCount > 0 && selectedCandidates.length >= targetCount) {
      excludedCandidates.push({
        uid: facts.uid,
        candidateId: facts.candidateId,
        fullName: facts.fullName,
        country: facts.country || facts.countryCode || '—',
        state: facts.state || '—',
        city: facts.city || '—',
        deviceType: facts.deviceType || facts.deviceCategory || '—',
        knownLanguages: facts.knownLanguages,
        accountStatus: facts.accountStatus,
        kycStatus: facts.kycStatus,
        activeProjectsCount: facts.activeProjectsCount,
        activeTasksCount: facts.activeTasksCount,
        workingOnOtherProjects,
        previousQcScoreAvg: facts.previousQcScoreAvg,
        exclusionCategory: 'CAPACITY',
        exclusionReasons: [`Target candidate limit reached (${targetCount})`],
      });
      continue;
    }

    // Project cap check
    if (
      maxCandidatesPerProject > 0 &&
      !projectCurrentSet.has(facts.uid) &&
      projectCurrentSet.size >= maxCandidatesPerProject
    ) {
      excludedCandidates.push({
        uid: facts.uid,
        candidateId: facts.candidateId,
        fullName: facts.fullName,
        country: facts.country || facts.countryCode || '—',
        state: facts.state || '—',
        city: facts.city || '—',
        deviceType: facts.deviceType || facts.deviceCategory || '—',
        knownLanguages: facts.knownLanguages,
        accountStatus: facts.accountStatus,
        kycStatus: facts.kycStatus,
        activeProjectsCount: facts.activeProjectsCount,
        activeTasksCount: facts.activeTasksCount,
        workingOnOtherProjects,
        previousQcScoreAvg: facts.previousQcScoreAvg,
        exclusionCategory: 'CAPACITY',
        exclusionReasons: [`Project candidate capacity limit reached (${maxCandidatesPerProject})`],
      });
      continue;
    }

    if (scope === 'PROJECT') {
      projectCurrentSet.add(facts.uid);
      plannedProjectAssignments.push({ candidateUid: facts.uid, projectId });
      selectedCandidates.push({
        uid: facts.uid,
        candidateId: facts.candidateId,
        fullName: facts.fullName,
        country: facts.country || facts.countryCode || '—',
        state: facts.state || '—',
        city: facts.city || '—',
        pinCode: facts.pinCode || '—',
        deviceType: facts.deviceType || facts.deviceCategory || '—',
        deviceModel: facts.deviceModel || facts.deviceBrand || '—',
        knownLanguages: facts.knownLanguages,
        preferredIndustry: facts.preferredIndustry || '—',
        accountStatus: facts.accountStatus,
        kycStatus: facts.kycStatus,
        profileCompletionPct: facts.profileCompletionPct,
        activeProjectsCount: facts.activeProjectsCount,
        activeTasksCount: facts.activeTasksCount,
        workingOnOtherProjects,
        completedTasksCount: facts.completedTasksCount,
        previousQcScoreAvg: facts.previousQcScoreAvg,
        assignedProjectId: projectId,
        assignedTaskIds: [],
      });
      continue;
    }

    // TASK SCOPE: Per-task cap + distribution strategy + candidate remaining active task slots
    const remainingCandTaskSlots =
      maxActiveTasksPerCandidate > 0
        ? Math.max(0, maxActiveTasksPerCandidate - facts.activeTasksCount)
        : Infinity;

    const maxTasksForCandidateThisRun =
      distributionMethod === 'EQUAL' && (singleTaskRoundRobin || safeTasks.length > 1 && maxActiveTasksPerCandidate === 0 && controls.equalSplitOnePerCandidate)
        ? 1
        : remainingCandTaskSlots;

    // Order eligible tasks based on distribution method:
    // - EQUAL: always pick least-filled tasks first so task distribution stays balanced!
    // - PRIORITY_BASED / WORKLOAD_BASED / AVAILABILITY_BASED: preserve Admin-configured task order.
    const candidateOrderedTasks =
      distributionMethod === 'EQUAL'
        ? [...eligibleTaskIds].sort((ta, tb) => {
            const ca = taskCounts.get(ta) || 0;
            const cb = taskCounts.get(tb) || 0;
            if (ca !== cb) return ca - cb;
            return eligibleTaskIds.indexOf(ta) - eligibleTaskIds.indexOf(tb);
          })
        : eligibleTaskIds;

    const assignedTaskIdsForThisCand = [];
    for (const taskId of candidateOrderedTasks) {
      if (assignedTaskIdsForThisCand.length >= maxTasksForCandidateThisRun) break;
      const currentTaskCount = taskCounts.get(taskId) || 0;
      const cap = getTaskCap(taskId);
      if (cap > 0 && currentTaskCount >= cap) continue;
      assignedTaskIdsForThisCand.push(taskId);
      taskCounts.set(taskId, currentTaskCount + 1);
    }

    if (safeTasks.length > 0 && assignedTaskIdsForThisCand.length === 0) {
      excludedCandidates.push({
        uid: facts.uid,
        candidateId: facts.candidateId,
        fullName: facts.fullName,
        country: facts.country || facts.countryCode || '—',
        state: facts.state || '—',
        city: facts.city || '—',
        deviceType: facts.deviceType || facts.deviceCategory || '—',
        knownLanguages: facts.knownLanguages,
        accountStatus: facts.accountStatus,
        kycStatus: facts.kycStatus,
        activeProjectsCount: facts.activeProjectsCount,
        activeTasksCount: facts.activeTasksCount,
        workingOnOtherProjects,
        previousQcScoreAvg: facts.previousQcScoreAvg,
        exclusionCategory: 'CAPACITY',
        exclusionReasons: ['Selected task(s) reached maximum candidate capacity'],
      });
      continue;
    }

    projectCurrentSet.add(facts.uid);
    for (const taskId of assignedTaskIdsForThisCand) {
      plannedPairs.push({ candidateUid: facts.uid, taskId });
    }

    selectedCandidates.push({
      uid: facts.uid,
      candidateId: facts.candidateId,
      fullName: facts.fullName,
      country: facts.country || facts.countryCode || '—',
      state: facts.state || '—',
      city: facts.city || '—',
      pinCode: facts.pinCode || '—',
      deviceType: facts.deviceType || facts.deviceCategory || '—',
      deviceModel: facts.deviceModel || facts.deviceBrand || '—',
      knownLanguages: facts.knownLanguages,
      preferredIndustry: facts.preferredIndustry || '—',
      accountStatus: facts.accountStatus,
      kycStatus: facts.kycStatus,
      profileCompletionPct: facts.profileCompletionPct,
      activeProjectsCount: facts.activeProjectsCount,
      activeTasksCount: facts.activeTasksCount,
      workingOnOtherProjects,
      completedTasksCount: facts.completedTasksCount,
      previousQcScoreAvg: facts.previousQcScoreAvg,
      assignedTaskIds: assignedTaskIdsForThisCand,
    });
  }

  const totalRegistered = candidates.length;
  const availableCount = orderedEligible.length;
  const selectedCount = selectedCandidates.length;
  const shortage = targetCount > 0 ? Math.max(0, targetCount - selectedCount) : 0;
  const finalAssignmentCount =
    scope === 'PROJECT' ? plannedProjectAssignments.length : plannedPairs.length;

  const projectCapacityRemaining =
    maxCandidatesPerProject > 0
      ? Math.max(0, maxCandidatesPerProject - projectCurrentSet.size)
      : null;

  const taskCapacityRemainingByTaskId = {};
  for (const t of safeTasks) {
    const cap = getTaskCap(t.id);
    const used = taskCounts.get(t.id) || 0;
    taskCapacityRemainingByTaskId[t.id] = {
      taskId: t.id,
      taskTitle: t.title || t.id,
      used,
      cap: cap > 0 ? cap : null,
      remaining: cap > 0 ? Math.max(0, cap - used) : null,
    };
  }

  return {
    ok: true,
    ruleErrors: [],
    summary: {
      mode,
      targetScope: scope,
      distributionMethod,
      projectId,
      taskCount: safeTasks.length,
      totalRegistered,
      evaluatedPool: candidatePool.length,
      totalMatchingCandidates: matchingAllRulesCount,
      matchingAllRulesCount,
      eligibleCount: availableCount,
      ineligibleCount: Math.max(0, candidatePool.length - availableCount),
      alreadyAssignedCount,
      unavailableWorkloadCount,
      excludedByRulesCount,
      workingOnOtherProjectsCount,
      availableCount,
      selectedCount,
      finalAssignmentCount,
      plannedAssignmentsCount: finalAssignmentCount,
      requestedTarget: targetCount,
      shortage,
      priority,
      projectCapacityRemaining,
      taskCapacityRemainingByTaskId,
    },
    selectedCandidates,
    excludedCandidates,
    plannedPairs,
    plannedProjectAssignments,
  };
}
