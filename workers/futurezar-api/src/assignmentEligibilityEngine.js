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
 * Builds an authoritative per-candidate telemetry index from existing assignments and submissions.
 */
export function buildCandidateTelemetryMap({ assignments = [], submissions = [] } = {}) {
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
        qcScores: [],
        qcReviewedCount: 0,
        qcApprovedCount: 0,
      });
    }
    return byUid.get(uid);
  };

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
 * Sorts eligible candidates deterministically according to Admin-selected assignment priority.
 */
export function sortCandidatesByPriority(items = [], priority = 'LEAST_LOADED') {
  const list = [...items];
  list.sort((a, b) => {
    if (priority === 'HIGHEST_QC_SCORE') {
      const sa = a.facts.previousQcScoreAvg ?? -1;
      const sb = b.facts.previousQcScoreAvg ?? -1;
      if (sb !== sa) return sb - sa;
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
 * Core Eligibility & Assignment Preview Engine.
 * Evaluates Project Rules, Task Rules, Account Status, Duplicate Assignments, and Capacity Caps
 * across one or multiple tasks under a Project.
 *
 * PURE & SIDE-EFFECT FREE: NEVER mutates Firestore or creates assignments.
 */
export function evaluateAssignmentEligibility({
  mode = 'RULE_BASED',
  project,
  tasks = [],
  candidates = [],
  existingAssignments = [],
  submissions = [],
  projectRuleSet = null,
  taskRuleSet = null,
  manualCandidateUids = [],
  controls = {},
} = {}) {
  const safeTasks = Array.isArray(tasks) ? tasks.filter((t) => t?.id) : [];
  const projectId = String(project?.id || safeTasks[0]?.projectId || '').trim();
  const priority = String(controls.priority || 'LEAST_LOADED').trim();

  const maxCandidatesPerProject = Math.max(0, Math.floor(Number(controls.maxCandidatesPerProject || 0)));
  const maxCandidatesPerTask = Math.max(0, Math.floor(Number(controls.maxCandidatesPerTask || 0)));
  const maxActiveProjectsPerCandidate = Math.max(0, Math.floor(Number(controls.maxActiveProjectsPerCandidate || 0)));
  const maxActiveTasksPerCandidate = Math.max(0, Math.floor(Number(controls.maxActiveTasksPerCandidate || 0)));
  const targetCount = Math.max(0, Math.floor(Number(controls.targetCount || 0)));
  const allowReassignRejected = Boolean(controls.allowReassignRejected);

  // Validate rule sets first (fail closed on unavailable/invalid fields)
  const projRuleCheck = validateRuleSet(projectRuleSet);
  const taskRuleCheck = validateRuleSet(taskRuleSet);
  const ruleErrors = [...projRuleCheck.errors, ...taskRuleCheck.errors];
  if (ruleErrors.length > 0) {
    return {
      ok: false,
      ruleErrors,
      summary: null,
      selectedCandidates: [],
      excludedCandidates: [],
      plannedPairs: [],
    };
  }

  const telemetryMap = buildCandidateTelemetryMap({
    assignments: existingAssignments,
    submissions,
  });

  // Track existing assignments by (taskId, candidateUid) and distinct candidates already on this project
  const existingPairMap = new Map();
  const existingProjectCandidates = new Set();
  const existingTaskCandidateCounts = new Map();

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

  const candidatePool =
    mode === 'MANUAL' && manualUidSet.size > 0
      ? candidates.filter((c) => manualUidSet.has(String(c.uid || c.id || '').trim()))
      : candidates;

  const matchingRulesCandidates = [];
  const excludedCandidates = [];
  let alreadyAssignedCount = 0;
  let matchingAllRulesCount = 0;

  for (const rawCand of candidatePool) {
    const uid = String(rawCand?.uid || rawCand?.id || '').trim();
    if (!uid) continue;
    const telemetry = telemetryMap.get(uid) || null;
    const facts = extractCandidateFacts(rawCand, telemetry);

    const exclusionReasons = [];

    // 1. Account standing (Suspended / Rejected accounts cannot be assigned)
    if (facts.accountStatus === 'Suspended' || facts.accountStatus === 'Rejected') {
      exclusionReasons.push(`Candidate account status is ${facts.accountStatus}`);
    }

    // 2. Project-level eligibility rules (evaluated independently)
    let matchedRules = true;
    if (mode !== 'MANUAL') {
      const pEval = evaluateRuleSet(facts, projRuleCheck.normalized, 'Project rule: ');
      const tEval = evaluateRuleSet(facts, taskRuleCheck.normalized, 'Task rule: ');
      if (!pEval.matched) {
        matchedRules = false;
        exclusionReasons.push(...pEval.reasons);
      }
      if (!tEval.matched) {
        matchedRules = false;
        exclusionReasons.push(...tEval.reasons);
      }
    }
    if (matchedRules) {
      matchingAllRulesCount += 1;
    }

    // 3. Determine which target tasks this candidate is NOT already assigned to
    const eligibleTaskIdsForCandidate = [];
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

    // 4. Candidate capacity limits
    const alreadyActiveOnThisProject = telemetry ? telemetry.activeProjectIds.has(projectId) : false;
    if (
      maxActiveProjectsPerCandidate > 0 &&
      !alreadyActiveOnThisProject &&
      facts.activeProjectsCount >= maxActiveProjectsPerCandidate
    ) {
      exclusionReasons.push(
        `Candidate at max active projects limit (${facts.activeProjectsCount}/${maxActiveProjectsPerCandidate})`
      );
    }
    if (
      maxActiveTasksPerCandidate > 0 &&
      facts.activeTasksCount >= maxActiveTasksPerCandidate
    ) {
      exclusionReasons.push(
        `Candidate at max active tasks limit (${facts.activeTasksCount}/${maxActiveTasksPerCandidate})`
      );
    }

    if (exclusionReasons.length > 0) {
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
        previousQcScoreAvg: facts.previousQcScoreAvg,
        exclusionReasons,
      });
    } else {
      matchingRulesCandidates.push({
        candidate: rawCand,
        facts,
        eligibleTaskIds: eligibleTaskIdsForCandidate,
      });
    }
  }

  // Sort eligible available candidates by priority
  const orderedEligible = sortCandidatesByPriority(matchingRulesCandidates, priority);

  // Apply project-level cap, per-task cap, per-candidate remaining task slots, and targetCount
  const projectCurrentSet = new Set(existingProjectCandidates);
  const taskCounts = new Map(existingTaskCandidateCounts);

  const selectedCandidates = [];
  const plannedPairs = [];

  for (const item of orderedEligible) {
    const { facts, eligibleTaskIds } = item;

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
        previousQcScoreAvg: facts.previousQcScoreAvg,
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
        previousQcScoreAvg: facts.previousQcScoreAvg,
        exclusionReasons: [`Project candidate capacity limit reached (${maxCandidatesPerProject})`],
      });
      continue;
    }

    // Per-task cap + candidate remaining active task slots
    const remainingCandTaskSlots =
      maxActiveTasksPerCandidate > 0
        ? Math.max(0, maxActiveTasksPerCandidate - facts.activeTasksCount)
        : Infinity;

    const assignedTaskIdsForThisCand = [];
    for (const taskId of eligibleTaskIds) {
      if (assignedTaskIdsForThisCand.length >= remainingCandTaskSlots) break;
      const currentTaskCount = taskCounts.get(taskId) || 0;
      if (maxCandidatesPerTask > 0 && currentTaskCount >= maxCandidatesPerTask) continue;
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
        previousQcScoreAvg: facts.previousQcScoreAvg,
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
      completedTasksCount: facts.completedTasksCount,
      previousQcScoreAvg: facts.previousQcScoreAvg,
      assignedTaskIds: assignedTaskIdsForThisCand,
    });
  }

  const totalRegistered = candidates.length;
  const availableCount = orderedEligible.length;
  const selectedCount = selectedCandidates.length;
  const shortage = targetCount > 0 ? Math.max(0, targetCount - selectedCount) : 0;

  return {
    ok: true,
    ruleErrors: [],
    summary: {
      mode,
      projectId,
      taskCount: safeTasks.length,
      totalRegistered,
      evaluatedPool: candidatePool.length,
      matchingAllRulesCount,
      eligibleCount: availableCount,
      ineligibleCount: Math.max(0, candidatePool.length - availableCount),
      alreadyAssignedCount,
      availableCount,
      selectedCount,
      plannedAssignmentsCount: plannedPairs.length,
      requestedTarget: targetCount,
      shortage,
      priority,
    },
    selectedCandidates,
    excludedCandidates,
    plannedPairs,
  };
}
