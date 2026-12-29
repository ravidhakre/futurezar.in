/**
 * FutureZar — Stage 3: Careers & Recruitment Management Service (Cloudflare Worker)
 *
 * Security & Architecture Invariants:
 * 1. Firebase Spark-compatible (zero Cloud Functions) — runs on Cloudflare Workers + Firestore REST + Private B2.
 * 2. Strict RBAC: Admin/Super Admin only (`admin` | `super_admin`) for job management, application review,
 *    private internal notes, status transitions, and audited signed resume downloads.
 * 3. Server-Side Email OTP Verification:
 *    - 6-digit CSPRNG OTP generated strictly on Worker; stored ONLY as salted SHA-256 hash (`career_application_otps`).
 *    - Short expiry (default 10 min), resend cooldown (default 60s), max attempts (5), per-IP & per-email rate limits.
 *    - Resending invalidates prior active OTPs; OTP bound strictly to `(email, jobId, purpose='career_application')`.
 *    - Single-use verification session consumed atomically upon application submission (anti-replay).
 *    - Never leaks whether an email already applied during OTP request/verification.
 * 4. Private Backblaze B2 Resume Uploads & Signed Admin Downloads:
 *    - Never makes the B2 bucket public; never proxies resume bytes through Worker or Firestore.
 *    - Strict allowlist: PDF, DOC, DOCX only; configurable max size (default 10 MB); validates extension,
 *      MIME type, AND actual file magic-byte signature via signed 16-byte Range GET on B2.
 *    - Unpredictable server-generated object keys: `careers/resumes/{jobId}/{randomHex}.{ext}`.
 *    - Binds upload slot strictly to verified OTP session + `(email, jobId)`.
 *    - Supports safe cleanup of abandoned/expired temporary uploads (`deleteB2Object`).
 *    - Admin download uses short-lived signed B2 GET URL (TTL <= 180s) + mandatory immutable audit log.
 * 5. Decoupled Email Notifications via Stage 2 Email Gateway:
 *    - Application persistence succeeds independently of email provider delivery status.
 *    - Never fabricates email delivery; records honest `notificationStatus`.
 *    - Status update emails strictly exclude private `internalNotes`.
 */

import {
  deleteB2Object,
  generateB2PresignedUrl,
  readB2ObjectHeaderBytes,
} from './b2Signer.js';
import {
  PUBLIC_SUPPORT_EMAIL,
  normalizeTemplateLanguage,
  sanitizeField,
  validateSafeHttpsUrl,
} from './emailTemplates.js';
import {
  checkEmailRateLimit,
  dispatchTransactionalEmail,
  maskEmailForLog,
  validateRecipientEmail,
} from './emailService.js';

export const JOB_STATUSES = ['Draft', 'Published', 'Closed', 'Archived'];
export const WORK_MODES = ['On-site', 'Remote', 'Hybrid'];
export const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship', 'Freelance'];
export const APPLICATION_STATUSES = [
  'Submitted',
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
  'Withdrawn',
];

export const RESUME_FORMAT_MAP = {
  pdf: {
    ext: 'pdf',
    mimeTypes: ['application/pdf'],
    canonicalMime: 'application/pdf',
  },
  doc: {
    ext: 'doc',
    mimeTypes: ['application/msword'],
    canonicalMime: 'application/msword',
  },
  docx: {
    ext: 'docx',
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    canonicalMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
};

export const DEFAULT_MAX_RESUME_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_OTP_TTL_SECONDS = 600; // 10 minutes
export const DEFAULT_OTP_COOLDOWN_SECONDS = 60; // 60 seconds
export const DEFAULT_OTP_MAX_ATTEMPTS = 5;
export const DEFAULT_VERIFIED_SESSION_TTL_SECONDS = 1800; // 30 minutes
export const MAX_ADMIN_RESUME_URL_TTL_SECONDS = 180; // <= 3 minutes

export const DEFAULT_APPLICANT_FIELD_CONFIG = {
  currentLocation: 'required',
  totalExperience: 'required',
  highestQualification: 'required',
  employmentStatus: 'optional',
  skills: 'optional',
  linkedinUrl: 'optional',
  portfolioUrl: 'optional',
  coverLetter: 'optional',
};

const VALID_FIELD_MODES = ['required', 'optional', 'hidden'];
const VALID_CUSTOM_QUESTION_TYPES = ['text', 'textarea', 'select', 'url', 'yes_no'];
const INTERNATIONAL_E164_REGEX = /^\+[1-9]\d{6,14}$/;

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function getCareersConfig(env = {}) {
  return {
    otpTtlSeconds: clampInt(env.CAREERS_OTP_TTL_SECONDS, 120, 1800, DEFAULT_OTP_TTL_SECONDS),
    otpCooldownSeconds: clampInt(env.CAREERS_OTP_COOLDOWN_SECONDS, 15, 300, DEFAULT_OTP_COOLDOWN_SECONDS),
    otpMaxAttempts: clampInt(env.CAREERS_OTP_MAX_ATTEMPTS, 3, 10, DEFAULT_OTP_MAX_ATTEMPTS),
    maxResumeBytes: clampInt(env.CAREERS_MAX_RESUME_BYTES, 1024 * 1024, 25 * 1024 * 1024, DEFAULT_MAX_RESUME_BYTES),
    resumeDownloadTtlSeconds: clampInt(env.PRESIGN_DOWNLOAD_TTL_SECONDS, 60, MAX_ADMIN_RESUME_URL_TTL_SECONDS, MAX_ADMIN_RESUME_URL_TTL_SECONDS),
    adminNotifyEmail: String(env.CAREERS_ADMIN_NOTIFY_EMAIL || PUBLIC_SUPPORT_EMAIL).trim().toLowerCase(),
    otpPepper: String(env.CAREERS_OTP_PEPPER || env.FIREBASE_PROJECT_ID || 'futurezar-careers-otp').trim(),
  };
}

function randomHex(byteCount = 16) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function generateCareerId(prefix = 'car') {
  return `${prefix}_${Date.now().toString(36)}_${randomHex(10)}`;
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function constantTimeEqualHex(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i += 1) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates an unbiased 6-digit numeric OTP using CSPRNG rejection sampling.
 */
export function generateSecureOtpCode() {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / 1000000) * 1000000;
  let value = 0;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return String(value % 1000000).padStart(6, '0');
}

export async function hashEmailForCareerKey(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return (await sha256Hex(`career_email:${normalized}`)).slice(0, 32);
}

export async function hashCareerOtp({
  otpCode,
  salt,
  email,
  jobId,
  purpose = 'career_application',
  pepper = '',
}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const payload = [
    purpose,
    String(jobId || '').trim(),
    normalizedEmail,
    String(salt || '').trim(),
    String(otpCode || '').trim(),
    String(pepper || ''),
  ].join('|');
  return sha256Hex(payload);
}

export function slugifyJobTitle(rawTitle = '') {
  const base = String(rawTitle || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return base || 'role';
}

export function ensureUniqueJobSlug(desiredSlug, existingJobs = [], excludeJobId = '') {
  const cleanBase = slugifyJobTitle(desiredSlug);
  const taken = new Set(
    existingJobs
      .filter((j) => j && j.id !== excludeJobId && j.slug)
      .map((j) => String(j.slug).toLowerCase())
  );
  if (!taken.has(cleanBase)) return cleanBase;
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${cleanBase}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${cleanBase}-${randomHex(3)}`;
}

function sanitizeStringList(raw, { maxItems = 30, maxLen = 240 } = {}) {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/\r?\n|,/)
      : [];
  return list
    .map((item) => sanitizeField(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sanitizeApplicantFieldConfig(raw) {
  const cfg = { ...DEFAULT_APPLICANT_FIELD_CONFIG };
  if (!raw || typeof raw !== 'object') return cfg;
  for (const key of Object.keys(DEFAULT_APPLICANT_FIELD_CONFIG)) {
    const val = String(raw[key] || '').trim().toLowerCase();
    if (VALID_FIELD_MODES.includes(val)) {
      cfg[key] = val;
    }
  }
  return cfg;
}

function sanitizeCustomQuestions(raw = []) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < Math.min(raw.length, 15); i += 1) {
    const q = raw[i];
    if (!q || typeof q !== 'object') continue;
    const label = sanitizeField(q.label || q.question || '', 200);
    if (!label) continue;
    const id = sanitizeField(q.id || `q_${i + 1}`, 40).replace(/[^a-zA-Z0-9_-]/g, '_') || `q_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const type = VALID_CUSTOM_QUESTION_TYPES.includes(q.type) ? q.type : 'text';
    const options = type === 'select' ? sanitizeStringList(q.options, { maxItems: 20, maxLen: 80 }) : [];
    out.push({
      id,
      label,
      type,
      required: Boolean(q.required),
      placeholder: sanitizeField(q.placeholder || '', 120),
      options,
    });
  }
  return out;
}

function normalizeDeadlineIso(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  // Accept YYYY-MM-DD or full ISO string
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  const ms = Date.parse(str);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Validates and normalizes Admin job create/update payload.
 */
export function validateCareerJobInput(raw = {}, { existing = null } = {}) {
  const merged = existing ? { ...existing, ...raw } : raw;
  const title = sanitizeField(merged.title, 140);
  if (!title || title.length < 3) {
    return { valid: false, message: 'Job title must be at least 3 characters.' };
  }

  const department = sanitizeField(merged.department, 80);
  if (!department) {
    return { valid: false, message: 'Department is required.' };
  }

  const employmentType = sanitizeField(merged.employmentType || 'Full-time', 40);
  if (!EMPLOYMENT_TYPES.includes(employmentType)) {
    return { valid: false, message: `Invalid employment type. Allowed: ${EMPLOYMENT_TYPES.join(', ')}.` };
  }

  const location = sanitizeField(merged.location, 120);
  if (!location) {
    return { valid: false, message: 'Job location is required.' };
  }

  const workMode = sanitizeField(merged.workMode || 'Hybrid', 30);
  if (!WORK_MODES.includes(workMode)) {
    return { valid: false, message: `Invalid work mode. Allowed: ${WORK_MODES.join(', ')}.` };
  }

  const vacancies = clampInt(merged.vacancies ?? 1, 1, 500, 1);
  const description = sanitizeField(merged.description, 4000);
  if (!description || description.length < 20) {
    return { valid: false, message: 'Job description must be at least 20 characters.' };
  }

  const responsibilities = sanitizeStringList(merged.responsibilities, { maxItems: 25, maxLen: 300 });
  const qualifications = sanitizeStringList(merged.qualifications, { maxItems: 25, maxLen: 300 });
  const skills = sanitizeStringList(merged.skills, { maxItems: 30, maxLen: 80 });
  const experienceRequirement = sanitizeField(merged.experienceRequirement || '', 120);
  const salaryRange = sanitizeField(merged.salaryRange || '', 120);

  const deadline = normalizeDeadlineIso(merged.deadline);
  if (deadline === null) {
    return { valid: false, message: 'Application deadline must be a valid YYYY-MM-DD date.' };
  }

  const status = sanitizeField(merged.status || 'Draft', 24);
  if (!JOB_STATUSES.includes(status)) {
    return { valid: false, message: `Invalid job status. Allowed: ${JOB_STATUSES.join(', ')}.` };
  }

  const desiredSlug = merged.slug ? slugifyJobTitle(merged.slug) : slugifyJobTitle(title);
  const resumeRequired = merged.resumeRequired !== false;
  const applicantFieldConfig = sanitizeApplicantFieldConfig(merged.applicantFieldConfig);
  const customQuestions = sanitizeCustomQuestions(merged.customQuestions);

  return {
    valid: true,
    data: {
      title,
      slug: desiredSlug,
      department,
      employmentType,
      location,
      workMode,
      vacancies,
      description,
      responsibilities,
      qualifications,
      skills,
      experienceRequirement,
      salaryRange,
      deadline,
      resumeRequired,
      applicantFieldConfig,
      customQuestions,
      status,
    },
  };
}

/**
 * Checks whether a job is currently open for public applications.
 */
export function isJobAcceptingApplications(job, now = new Date()) {
  if (!job) return { accepting: false, reason: 'JOB_NOT_FOUND' };
  if (job.status !== 'Published') {
    return { accepting: false, reason: job.status === 'Closed' ? 'JOB_CLOSED' : 'JOB_NOT_PUBLISHED' };
  }
  if (job.deadline) {
    // Allow through end of deadline day UTC (23:59:59.999Z)
    const endOfDayMs = /^\d{4}-\d{2}-\d{2}$/.test(String(job.deadline))
      ? Date.parse(`${job.deadline}T23:59:59.999Z`)
      : Date.parse(String(job.deadline));
    if (Number.isFinite(endOfDayMs) && now.getTime() > endOfDayMs) {
      return { accepting: false, reason: 'DEADLINE_PASSED' };
    }
  }
  return { accepting: true, reason: 'OPEN' };
}

/**
 * Produces a strictly public-safe job view (never leaks internal admin UIDs or internal fields).
 */
export function sanitizePublicJob(job, now = new Date()) {
  const eligibility = isJobAcceptingApplications(job, now);
  return {
    id: job.id,
    title: job.title || '',
    slug: job.slug || '',
    department: job.department || '',
    employmentType: job.employmentType || 'Full-time',
    location: job.location || '',
    workMode: job.workMode || 'Hybrid',
    vacancies: Number(job.vacancies || 1),
    description: job.description || '',
    responsibilities: Array.isArray(job.responsibilities) ? job.responsibilities : [],
    qualifications: Array.isArray(job.qualifications) ? job.qualifications : [],
    skills: Array.isArray(job.skills) ? job.skills : [],
    experienceRequirement: job.experienceRequirement || '',
    salaryRange: job.salaryRange || '',
    deadline: job.deadline || '',
    resumeRequired: job.resumeRequired !== false,
    applicantFieldConfig: sanitizeApplicantFieldConfig(job.applicantFieldConfig),
    customQuestions: Array.isArray(job.customQuestions) ? job.customQuestions : [],
    status: job.status || 'Published',
    publishedAt: job.publishedAt || job.createdAt || '',
    updatedAt: job.updatedAt || '',
    acceptingApplications: eligibility.accepting,
    closedReason: eligibility.accepting ? '' : eligibility.reason,
  };
}

/**
 * Strictly validates resume extension, MIME type, and file size before issuing a private B2 upload URL.
 */
export function validateResumeFileSelection({
  fileName = '',
  contentType = '',
  fileSizeBytes = 0,
  maxResumeBytes = DEFAULT_MAX_RESUME_BYTES,
}) {
  const cleanName = String(fileName || '').trim();
  const extMatch = cleanName.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';
  const format = RESUME_FORMAT_MAP[ext];
  if (!format) {
    return {
      valid: false,
      code: 'UNSUPPORTED_RESUME_FORMAT',
      message: 'Only PDF, DOC, and DOCX resume files are accepted.',
    };
  }

  const normalizedMime = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!normalizedMime || !format.mimeTypes.includes(normalizedMime)) {
    return {
      valid: false,
      code: 'RESUME_MIME_MISMATCH',
      message: `Resume MIME type "${normalizedMime || 'unknown'}" does not match .${ext.toUpperCase()} format.`,
    };
  }

  const size = Number(fileSizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return {
      valid: false,
      code: 'EMPTY_RESUME_FILE',
      message: 'Resume file cannot be empty.',
    };
  }
  if (size > maxResumeBytes) {
    const maxMb = Math.round((maxResumeBytes / (1024 * 1024)) * 10) / 10;
    return {
      valid: false,
      code: 'RESUME_TOO_LARGE',
      message: `Resume file exceeds the maximum allowed size of ${maxMb} MB.`,
    };
  }

  return {
    valid: true,
    ext: format.ext,
    canonicalMime: format.canonicalMime,
    sizeBytes: Math.round(size),
    safeOriginalFileName: cleanName.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120),
  };
}

/**
 * Verifies actual file magic-byte signatures against the declared resume extension.
 * - PDF:  %PDF- (25 50 44 46 2D)
 * - DOC:  OLE2 Compound Binary (D0 CF 11 E0 A1 B1 1A E1)
 * - DOCX: ZIP OpenXML container (50 4B 03 04 or 50 4B 05 06)
 */
export function validateResumeMagicBytes(extension, headerBytes) {
  const bytes = headerBytes instanceof Uint8Array ? headerBytes : new Uint8Array(headerBytes || []);
  const ext = String(extension || '').toLowerCase();
  if (bytes.length < 4) {
    return { valid: false, message: 'Uploaded resume file header is incomplete or corrupted.' };
  }

  if (ext === 'pdf') {
    const ok =
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d;
    return ok
      ? { valid: true }
      : { valid: false, message: 'Uploaded file does not have a valid PDF signature.' };
  }

  if (ext === 'doc') {
    const ok =
      bytes.length >= 8 &&
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0 &&
      bytes[4] === 0xa1 &&
      bytes[5] === 0xb1 &&
      bytes[6] === 0x1a &&
      bytes[7] === 0xe1;
    return ok
      ? { valid: true }
      : { valid: false, message: 'Uploaded file does not have a valid DOC (OLE2) signature.' };
  }

  if (ext === 'docx') {
    const ok =
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
    return ok
      ? { valid: true }
      : { valid: false, message: 'Uploaded file does not have a valid DOCX container signature.' };
  }

  return { valid: false, message: 'Unsupported resume file extension.' };
}

/**
 * Generates an unpredictable server-controlled private Backblaze B2 object key for a resume.
 * NEVER uses user-supplied filenames or predictable applicant identifiers.
 */
export function buildSafeCareerResumeObjectKey({ jobId, extension }) {
  const cleanJobId = String(jobId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  const ext = String(extension || '').toLowerCase();
  if (!cleanJobId || !RESUME_FORMAT_MAP[ext]) {
    throw new Error('Invalid jobId or resume extension for private B2 object key.');
  }
  return `careers/resumes/${cleanJobId}/${randomHex(16)}.${ext}`;
}

function buildSafeResumeDownloadFilename(application) {
  const clean = (s, fb) =>
    String(s || fb)
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .slice(0, 40) || fb;
  const ext = String(application?.resume?.extension || 'pdf').toLowerCase();
  const safeExt = RESUME_FORMAT_MAP[ext] ? ext : 'pdf';
  return `FutureZar_${clean(application?.applicationRef, 'APP')}_${clean(application?.fullName, 'Applicant')}.${safeExt}`;
}

/**
 * Validates applicant submission fields against the job's configurable field requirements & custom questions.
 */
export function validateCareerApplicationPayload({ body = {}, job }) {
  const fullName = sanitizeField(body.fullName, 120);
  if (!fullName || fullName.length < 2) {
    return { valid: false, field: 'fullName', message: 'Full name is required (at least 2 characters).' };
  }

  const emailCheck = validateRecipientEmail(body.email);
  if (!emailCheck.valid) {
    return { valid: false, field: 'email', message: emailCheck.error };
  }

  const phoneE164 = sanitizeField(body.phoneE164 || body.mobile || '', 24).replace(/[\s\-()]/g, '');
  if (!INTERNATIONAL_E164_REGEX.test(phoneE164)) {
    return {
      valid: false,
      field: 'phoneE164',
      message: 'Please provide a valid international mobile number in E.164 format (e.g., +919876543210).',
    };
  }
  const phoneCountryIso = sanitizeField(body.phoneCountryIso || 'IN', 8).toUpperCase();
  const phoneDialCode = sanitizeField(body.phoneDialCode || '', 12);
  const phoneNational = sanitizeField(body.phoneNational || '', 24);

  const cfg = sanitizeApplicantFieldConfig(job?.applicantFieldConfig);
  const currentLocation = sanitizeField(body.currentLocation || '', 140);
  const totalExperience = sanitizeField(body.totalExperience || '', 80);
  const highestQualification = sanitizeField(body.highestQualification || '', 140);
  const employmentStatus = sanitizeField(body.employmentStatus || '', 80);
  const skills = sanitizeStringList(body.skills, { maxItems: 30, maxLen: 60 });
  const coverLetter = sanitizeField(body.coverLetter || '', 3000);

  if (cfg.currentLocation === 'required' && !currentLocation) {
    return { valid: false, field: 'currentLocation', message: 'Current location is required for this role.' };
  }
  if (cfg.totalExperience === 'required' && !totalExperience) {
    return { valid: false, field: 'totalExperience', message: 'Total experience is required for this role.' };
  }
  if (cfg.highestQualification === 'required' && !highestQualification) {
    return { valid: false, field: 'highestQualification', message: 'Highest qualification is required for this role.' };
  }
  if (cfg.employmentStatus === 'required' && !employmentStatus) {
    return { valid: false, field: 'employmentStatus', message: 'Current employment status is required for this role.' };
  }
  if (cfg.skills === 'required' && skills.length === 0) {
    return { valid: false, field: 'skills', message: 'Please list at least one relevant skill.' };
  }
  if (cfg.coverLetter === 'required' && coverLetter.length < 20) {
    return { valid: false, field: 'coverLetter', message: 'A short cover letter or introduction (at least 20 characters) is required.' };
  }

  const linkedinUrl = validateSafeHttpsUrl(body.linkedinUrl || '', { allowEmpty: cfg.linkedinUrl !== 'required' });
  if (linkedinUrl === null) {
    return { valid: false, field: 'linkedinUrl', message: 'LinkedIn URL must be a valid https:// link.' };
  }
  if (cfg.linkedinUrl === 'required' && !linkedinUrl) {
    return { valid: false, field: 'linkedinUrl', message: 'LinkedIn profile URL is required for this role.' };
  }

  const portfolioUrl = validateSafeHttpsUrl(body.portfolioUrl || '', { allowEmpty: cfg.portfolioUrl !== 'required' });
  if (portfolioUrl === null) {
    return { valid: false, field: 'portfolioUrl', message: 'Portfolio URL must be a valid https:// link.' };
  }
  if (cfg.portfolioUrl === 'required' && !portfolioUrl) {
    return { valid: false, field: 'portfolioUrl', message: 'Portfolio / website URL is required for this role.' };
  }

  const rawAnswers = body.customAnswers && typeof body.customAnswers === 'object' ? body.customAnswers : {};
  const customAnswers = {};
  const questions = Array.isArray(job?.customQuestions) ? job.customQuestions : [];
  for (const q of questions) {
    const val = sanitizeField(rawAnswers[q.id] ?? '', 1000);
    if (q.required && !val) {
      return {
        valid: false,
        field: `customAnswers.${q.id}`,
        message: `Please answer the required question: "${q.label}".`,
      };
    }
    if (val && q.type === 'url') {
      const safeQ = validateSafeHttpsUrl(val, { allowEmpty: false });
      if (!safeQ) {
        return {
          valid: false,
          field: `customAnswers.${q.id}`,
          message: `Question "${q.label}" requires a valid https:// URL.`,
        };
      }
      customAnswers[q.id] = safeQ;
    } else if (val && q.type === 'select' && Array.isArray(q.options) && q.options.length > 0) {
      if (!q.options.includes(val)) {
        return {
          valid: false,
          field: `customAnswers.${q.id}`,
          message: `Please select a valid option for "${q.label}".`,
        };
      }
      customAnswers[q.id] = val;
    } else if (val) {
      customAnswers[q.id] = val;
    }
  }

  return {
    valid: true,
    data: {
      fullName,
      email: emailCheck.email,
      phoneE164,
      phoneCountryIso,
      phoneDialCode,
      phoneNational,
      currentLocation,
      totalExperience,
      highestQualification,
      employmentStatus,
      skills,
      linkedinUrl: linkedinUrl || '',
      portfolioUrl: portfolioUrl || '',
      coverLetter,
      customAnswers,
      language: normalizeTemplateLanguage(body.language || 'en'),
    },
  };
}

function escapeCsvCell(raw) {
  let str = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
  // Defuse spreadsheet formula injection (=, +, -, @, tab)
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an authorized CSV export of career applications (never exposes B2 object keys, URLs, or secrets).
 */
export function formatApplicationsCsv(applications = []) {
  const headers = [
    'Application Ref',
    'Job Title',
    'Department',
    'Applicant Name',
    'Email',
    'Phone (E.164)',
    'Location',
    'Experience',
    'Highest Qualification',
    'Employment Status',
    'Skills',
    'Status',
    'Has Resume',
    'Submitted At',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const app of applications) {
    lines.push(
      [
        app.applicationRef || app.id,
        app.jobTitle || '',
        app.department || '',
        app.fullName || '',
        app.email || '',
        app.phoneE164 || '',
        app.currentLocation || '',
        app.totalExperience || '',
        app.highestQualification || '',
        app.employmentStatus || '',
        Array.isArray(app.skills) ? app.skills.join('; ') : '',
        app.status || 'Submitted',
        app.resume?.storageObjectKey ? 'Yes' : 'No',
        app.submittedAt || app.createdAt || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

async function writeCareerAuditLog(firestore, { action, actorUid, actorEmail, actorRole, targetType, targetId, applicationRef = '', jobId = '', result = 'SUCCESS', summary = '', metadata = {}, nowIso }) {
  try {
    const safeMeta = {};
    for (const [k, v] of Object.entries(metadata || {})) {
      if (/(url|secret|token|otp|hash|salt|signature|password|key)/i.test(k)) continue;
      safeMeta[k] = v;
    }
    const logId = generateCareerId('cal');
    await firestore.setDoc('career_application_audit_logs', logId, {
      action,
      actorUid: String(actorUid || 'system'),
      actorEmail: String(actorEmail || ''),
      actorRole: String(actorRole || 'system'),
      targetType: String(targetType || 'career_application'),
      targetId: String(targetId || ''),
      applicationRef: String(applicationRef || ''),
      jobId: String(jobId || ''),
      result: String(result || 'SUCCESS'),
      summary: sanitizeField(summary || action, 260),
      metadata: safeMeta,
      createdAtIso: nowIso,
    });
  } catch {
    // Audit logging should not crash already-completed response paths
  }
}

function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/**
 * Verifies a verified OTP session token bound strictly to `(email, jobId, purpose='career_application')`.
 */
async function loadAndVerifyOtpSession({ firestore, otpSessionId, verificationToken, email, jobId, now }) {
  if (!otpSessionId || !verificationToken) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'OTP_VERIFICATION_REQUIRED',
      message: 'Verified email OTP session is required before uploading a resume or submitting an application.',
    };
  }

  const session = await firestore.getDoc('career_application_otps', otpSessionId);
  if (!session) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'OTP_SESSION_NOT_FOUND',
      message: 'Email verification session was not found. Please request a new verification code.',
    };
  }
  if (session.purpose !== 'career_application') {
    return {
      ok: false,
      httpStatus: 403,
      status: 'OTP_PURPOSE_MISMATCH',
      message: 'Invalid verification session purpose.',
    };
  }
  if (session.status === 'CONSUMED' || session.consumedAtIso) {
    return {
      ok: false,
      httpStatus: 409,
      status: 'OTP_ALREADY_USED',
      message: 'This email verification session has already been used. Please request a new code if needed.',
    };
  }
  if (session.status !== 'VERIFIED' || !session.verificationTokenHash) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'OTP_NOT_VERIFIED',
      message: 'Please complete email OTP verification before continuing.',
    };
  }

  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (session.email !== normalizedEmail || session.jobId !== String(jobId || '').trim()) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'OTP_CONTEXT_MISMATCH',
      message: 'Email verification session does not match this email address or job opening.',
    };
  }

  const tokenExpiresMs = Date.parse(String(session.verifiedExpiresAtIso || ''));
  if (!Number.isFinite(tokenExpiresMs) || tokenExpiresMs <= now.getTime()) {
    return {
      ok: false,
      httpStatus: 410,
      status: 'OTP_SESSION_EXPIRED',
      message: 'Your verified email session expired. Please request a fresh verification code.',
    };
  }

  const presentedHash = await sha256Hex(`${verificationToken}|${session.salt}|${session.email}|${session.jobId}`);
  if (!constantTimeEqualHex(presentedHash, session.verificationTokenHash)) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'INVALID_VERIFICATION_TOKEN',
      message: 'Invalid email verification token. Please verify your email again.',
    };
  }

  return { ok: true, session };
}

/**
 * Handles all PUBLIC `/api/careers/*` endpoints (no Firebase Auth required; OTP + rate-limit protected).
 * Returns `null` if the pathname is not a public careers route.
 */
export async function handleCareersPublicRoutes({
  method,
  pathname,
  url,
  request,
  env,
  firestore,
  b2Cfg,
  deps = {},
  now,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/careers')) return null;

  const cfg = getCareersConfig(env);
  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const inspectB2Header = deps.readB2ObjectHeaderBytes || readB2ObjectHeaderBytes;
  const removeB2Object = deps.deleteB2Object || deleteB2Object;

  // --------------------------------------------------------------------------
  // 1. GET /api/careers/jobs — Paginated Published Job Listing + Search/Filters
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/careers/jobs') {
    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Careers backend is not configured.' },
        503,
        request,
        env
      );
    }

    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const department = String(url.searchParams.get('department') || '').trim().toLowerCase();
    const location = String(url.searchParams.get('location') || '').trim().toLowerCase();
    const employmentType = String(url.searchParams.get('employmentType') || '').trim().toLowerCase();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 12);

    const allJobs = await firestore.listDocs('career_jobs', { pageSize: 200 });
    const published = allJobs
      .filter((j) => j && j.status === 'Published')
      .map((j) => sanitizePublicJob(j, now));

    // Filter facets computed across all published jobs so dropdowns stay complete
    const facets = {
      departments: Array.from(new Set(published.map((j) => j.department).filter(Boolean))).sort(),
      locations: Array.from(new Set(published.map((j) => j.location).filter(Boolean))).sort(),
      employmentTypes: Array.from(new Set(published.map((j) => j.employmentType).filter(Boolean))).sort(),
    };

    const filtered = published
      .filter((j) => {
        if (search) {
          const hay = `${j.title} ${j.department} ${j.location} ${(j.skills || []).join(' ')}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        if (department && department !== 'all' && j.department.toLowerCase() !== department) return false;
        if (location && location !== 'all' && !j.location.toLowerCase().includes(location)) return false;
        if (employmentType && employmentType !== 'all' && j.employmentType.toLowerCase() !== employmentType) {
          return false;
        }
        return true;
      })
      .sort((a, b) => String(b.publishedAt || b.updatedAt || '').localeCompare(String(a.publishedAt || a.updatedAt || '')));

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    return jsonResponse(
      {
        ok: true,
        jobs: items,
        pagination: { page: safePage, pageSize, total, totalPages },
        facets,
        maxResumeBytes: cfg.maxResumeBytes,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 2. GET /api/careers/jobs/:slug — Single Published Job Detail
  // --------------------------------------------------------------------------
  const slugMatch = method === 'GET' ? pathname.match(/^\/api\/careers\/jobs\/([a-zA-Z0-9_-]{2,100})$/) : null;
  if (slugMatch) {
    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Careers backend is not configured.' },
        503,
        request,
        env
      );
    }
    const slugOrId = decodeURIComponent(slugMatch[1]).toLowerCase();
    const allJobs = await firestore.listDocs('career_jobs', { pageSize: 200 });
    const found = allJobs.find(
      (j) =>
        j &&
        j.status === 'Published' &&
        (String(j.slug || '').toLowerCase() === slugOrId || String(j.id || '').toLowerCase() === slugOrId)
    );
    if (!found) {
      return jsonResponse(
        { ok: false, status: 'JOB_NOT_FOUND', message: 'This job opening is not available or no longer published.' },
        404,
        request,
        env
      );
    }

    return jsonResponse(
      {
        ok: true,
        job: sanitizePublicJob(found, now),
        maxResumeBytes: cfg.maxResumeBytes,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 3. POST /api/careers/otp/request — Generate CSPRNG 6-Digit Email OTP & Send via Stage 2 Gateway
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/careers/otp/request') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Careers backend is not configured.' },
        503,
        request,
        env
      );
    }

    const jobId = sanitizeField(body.jobId || '', 80);
    const applicantName = sanitizeField(body.fullName || 'Applicant', 120);
    const emailCheck = validateRecipientEmail(body.email);
    const language = normalizeTemplateLanguage(body.language || 'en');

    if (!jobId) {
      return jsonResponse({ ok: false, status: 'INVALID_JOB_ID', message: 'jobId is required.' }, 400, request, env);
    }
    if (!emailCheck.valid) {
      return jsonResponse({ ok: false, status: 'INVALID_EMAIL', message: emailCheck.error }, 400, request, env);
    }

    const job = await firestore.getDoc('career_jobs', jobId);
    const eligibility = isJobAcceptingApplications(job, now);
    if (!eligibility.accepting) {
      return jsonResponse(
        {
          ok: false,
          status: eligibility.reason,
          message:
            eligibility.reason === 'DEADLINE_PASSED'
              ? 'The application deadline for this role has passed.'
              : 'This job opening is not currently accepting applications.',
        },
        eligibility.reason === 'JOB_NOT_FOUND' ? 404 : 409,
        request,
        env
      );
    }

    const clientIp = getClientIp(request);
    const ipLimit = await checkEmailRateLimit({
      firestore,
      scopeKey: `career_otp_ip:${clientIp}`,
      maxRequests: 10,
      windowSeconds: 900,
      now,
    });
    if (!ipLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: ipLimit.retryAfterSeconds,
          message: 'Too many OTP requests from this network. Please wait a few minutes and try again.',
        },
        429,
        request,
        env
      );
    }

    const emailHash = await hashEmailForCareerKey(emailCheck.email);
    const emailLimit = await checkEmailRateLimit({
      firestore,
      scopeKey: `career_otp_email:${emailHash}`,
      maxRequests: 5,
      windowSeconds: 900,
      now,
    });
    if (!emailLimit.allowed) {
      return jsonResponse(
        {
          ok: false,
          status: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: emailLimit.retryAfterSeconds,
          message: 'Too many verification codes requested for this email address. Please wait before retrying.',
        },
        429,
        request,
        env
      );
    }

    // Enforce resend cooldown & invalidate prior active OTP for the same (jobId, emailHash)
    const activePointerId = `ptr_${jobId}_${emailHash}`;
    const existingPointer = await firestore.getDoc('career_application_otps', activePointerId).catch(() => null);
    if (existingPointer?.lastSentAtIso) {
      const elapsedSec = Math.floor((now.getTime() - Date.parse(existingPointer.lastSentAtIso)) / 1000);
      if (Number.isFinite(elapsedSec) && elapsedSec >= 0 && elapsedSec < cfg.otpCooldownSeconds) {
        const retryAfterSeconds = cfg.otpCooldownSeconds - elapsedSec;
        return jsonResponse(
          {
            ok: false,
            status: 'OTP_COOLDOWN_ACTIVE',
            retryAfterSeconds,
            message: `Please wait ${retryAfterSeconds} seconds before requesting a new verification code.`,
          },
          429,
          request,
          env
        );
      }
    }

    // Invalidate previous OTP session so only the newest OTP is valid
    if (existingPointer?.activeSessionId) {
      const prevSession = await firestore
        .getDoc('career_application_otps', existingPointer.activeSessionId)
        .catch(() => null);
      if (prevSession && prevSession.status === 'PENDING') {
        await firestore
          .setDoc('career_application_otps', existingPointer.activeSessionId, {
            ...prevSession,
            status: 'SUPERSEDED',
            updatedAtIso: nowIso,
          })
          .catch(() => {});
      }
    }

    const otpCode = typeof deps.generateOtp === 'function' ? deps.generateOtp() : generateSecureOtpCode();
    const salt = randomHex(16);
    const otpHash = await hashCareerOtp({
      otpCode,
      salt,
      email: emailCheck.email,
      jobId,
      purpose: 'career_application',
      pepper: cfg.otpPepper,
    });

    const otpSessionId = generateCareerId('otp');
    const expiresAtIso = new Date(now.getTime() + cfg.otpTtlSeconds * 1000).toISOString();
    const expiresMinutes = Math.max(1, Math.round(cfg.otpTtlSeconds / 60));

    // Dispatch OTP strictly via Stage 2 Email Gateway (NEVER log or return otpCode!)
    const emailRes = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'career_application_otp',
      to: emailCheck.email,
      language,
      senderAlias: 'no-reply',
      variables: {
        applicantName,
        jobTitle: job.title,
        otpCode,
        expiresMinutes: String(expiresMinutes),
      },
      idempotencyKey: `career_otp:${otpSessionId}`,
      workflowRef: `CAREER_OTP:${jobId}`,
      actorUid: 'public_career_applicant',
      actorRole: 'public',
    });

    if (!emailRes.delivered) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: emailRes.status || 'EMAIL_DELIVERY_FAILED',
          message:
            emailRes.status === 'EMAIL_PROVIDER_NOT_CONFIGURED'
              ? 'Email OTP delivery is temporarily unavailable because the transactional email provider is not configured yet.'
              : emailRes.message || 'Unable to deliver verification email. Please try again shortly.',
        },
        emailRes.httpStatus || 503,
        request,
        env
      );
    }

    // Persist ONLY salted hash (zero plaintext OTP!) + update active pointer
    await firestore.setDoc('career_application_otps', otpSessionId, {
      otpSessionId,
      purpose: 'career_application',
      jobId,
      email: emailCheck.email,
      emailHash,
      otpHash,
      salt,
      status: 'PENDING',
      attempts: 0,
      maxAttempts: cfg.otpMaxAttempts,
      expiresAtIso,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    await firestore.setDoc('career_application_otps', activePointerId, {
      purpose: 'career_application_pointer',
      jobId,
      emailHash,
      activeSessionId: otpSessionId,
      lastSentAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    // Security: never reveal whether this email already applied
    return jsonResponse(
      {
        ok: true,
        delivered: true,
        status: 'OTP_SENT',
        otpSessionId,
        emailMasked: maskEmailForLog(emailCheck.email),
        expiresInSeconds: cfg.otpTtlSeconds,
        cooldownSeconds: cfg.otpCooldownSeconds,
        message: 'A 6-digit verification code has been sent to your email address.',
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 4. POST /api/careers/otp/verify — Verify 6-Digit OTP & Issue Single-Use Verification Token
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/careers/otp/verify') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Careers backend is not configured.' },
        503,
        request,
        env
      );
    }

    const otpSessionId = sanitizeField(body.otpSessionId || '', 80);
    const jobId = sanitizeField(body.jobId || '', 80);
    const emailCheck = validateRecipientEmail(body.email);
    const otpCode = String(body.otpCode || '').trim();

    if (!otpSessionId || !jobId || !emailCheck.valid || !/^\d{6}$/.test(otpCode)) {
      return jsonResponse(
        { ok: false, status: 'INVALID_OTP_PAYLOAD', message: 'Please enter a valid 6-digit verification code.' },
        400,
        request,
        env
      );
    }

    const session = await firestore.getDoc('career_application_otps', otpSessionId);
    if (!session || session.purpose !== 'career_application') {
      return jsonResponse(
        { ok: false, status: 'OTP_NOT_FOUND', message: 'Verification code session not found. Please request a new code.' },
        400,
        request,
        env
      );
    }

    if (session.email !== emailCheck.email || session.jobId !== jobId) {
      return jsonResponse(
        { ok: false, status: 'OTP_CONTEXT_MISMATCH', message: 'Verification code does not match this email address or job opening.' },
        403,
        request,
        env
      );
    }

    if (session.status === 'SUPERSEDED') {
      return jsonResponse(
        { ok: false, status: 'OTP_SUPERSEDED', message: 'A newer verification code was sent. Please use the latest code.' },
        400,
        request,
        env
      );
    }
    if (session.status === 'CONSUMED' || session.status === 'VERIFIED') {
      return jsonResponse(
        { ok: false, status: 'OTP_ALREADY_USED', message: 'This verification code has already been used. Request a new code if needed.' },
        409,
        request,
        env
      );
    }
    if (session.status === 'LOCKED') {
      return jsonResponse(
        { ok: false, status: 'OTP_MAX_ATTEMPTS', message: 'Maximum verification attempts exceeded. Please request a new code.' },
        429,
        request,
        env
      );
    }

    const expiresMs = Date.parse(String(session.expiresAtIso || ''));
    if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) {
      await firestore
        .setDoc('career_application_otps', otpSessionId, {
          ...session,
          status: 'EXPIRED',
          updatedAtIso: nowIso,
        })
        .catch(() => {});
      return jsonResponse(
        { ok: false, status: 'OTP_EXPIRED', message: 'Verification code has expired. Please request a new code.' },
        410,
        request,
        env
      );
    }

    const maxAttempts = Number(session.maxAttempts || cfg.otpMaxAttempts);
    const currentAttempts = Number(session.attempts || 0);
    if (currentAttempts >= maxAttempts) {
      return jsonResponse(
        { ok: false, status: 'OTP_MAX_ATTEMPTS', message: 'Maximum verification attempts exceeded. Please request a new code.' },
        429,
        request,
        env
      );
    }

    const candidateHash = await hashCareerOtp({
      otpCode,
      salt: session.salt,
      email: emailCheck.email,
      jobId,
      purpose: 'career_application',
      pepper: cfg.otpPepper,
    });

    if (!constantTimeEqualHex(candidateHash, session.otpHash)) {
      const nextAttempts = currentAttempts + 1;
      const locked = nextAttempts >= maxAttempts;
      await firestore.setDoc('career_application_otps', otpSessionId, {
        ...session,
        attempts: nextAttempts,
        status: locked ? 'LOCKED' : 'PENDING',
        updatedAtIso: nowIso,
      });
      return jsonResponse(
        {
          ok: false,
          status: locked ? 'OTP_MAX_ATTEMPTS' : 'OTP_INVALID',
          attemptsRemaining: Math.max(0, maxAttempts - nextAttempts),
          message: locked
            ? 'Maximum verification attempts reached. Please request a new verification code.'
            : `Incorrect verification code. ${Math.max(0, maxAttempts - nextAttempts)} attempt(s) remaining.`,
        },
        locked ? 429 : 400,
        request,
        env
      );
    }

    // Issue single-use verification token bound to (otpSessionId, email, jobId)
    const verificationToken = `vtok_${randomHex(24)}`;
    const verificationTokenHash = await sha256Hex(`${verificationToken}|${session.salt}|${session.email}|${session.jobId}`);
    const verifiedExpiresAtIso = new Date(
      now.getTime() + DEFAULT_VERIFIED_SESSION_TTL_SECONDS * 1000
    ).toISOString();

    await firestore.setDoc('career_application_otps', otpSessionId, {
      ...session,
      status: 'VERIFIED',
      verifiedAtIso: nowIso,
      verifiedExpiresAtIso,
      verificationTokenHash,
      updatedAtIso: nowIso,
    });

    // Security: never reveal whether this email already applied
    return jsonResponse(
      {
        ok: true,
        verified: true,
        status: 'OTP_VERIFIED',
        otpSessionId,
        verificationToken,
        verifiedExpiresAtIso,
        message: 'Email address verified. You can now attach your resume and submit your application.',
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 5. POST /api/careers/resume/presign — Authorized Short-Lived Private B2 PUT URL
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/careers/resume/presign') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (!b2Cfg?.configured || (!firestore.configured && !deps.firestore)) {
      return jsonResponse(
        {
          ok: false,
          status: 'STORAGE_NOT_CONFIGURED',
          message: 'Private Backblaze B2 resume storage is not configured on the backend yet.',
        },
        503,
        request,
        env
      );
    }

    const jobId = sanitizeField(body.jobId || '', 80);
    const emailCheck = validateRecipientEmail(body.email);
    const otpSessionId = sanitizeField(body.otpSessionId || '', 80);
    const verificationToken = sanitizeField(body.verificationToken || '', 120);

    if (!jobId || !emailCheck.valid) {
      return jsonResponse(
        { ok: false, status: 'INVALID_REQUEST', message: 'jobId and valid email are required.' },
        400,
        request,
        env
      );
    }

    const otpCheck = await loadAndVerifyOtpSession({
      firestore,
      otpSessionId,
      verificationToken,
      email: emailCheck.email,
      jobId,
      now,
    });
    if (!otpCheck.ok) {
      return jsonResponse(
        { ok: false, status: otpCheck.status, message: otpCheck.message },
        otpCheck.httpStatus,
        request,
        env
      );
    }

    const job = await firestore.getDoc('career_jobs', jobId);
    const eligibility = isJobAcceptingApplications(job, now);
    if (!eligibility.accepting) {
      return jsonResponse(
        { ok: false, status: eligibility.reason, message: 'This job opening is no longer accepting applications.' },
        eligibility.reason === 'JOB_NOT_FOUND' ? 404 : 409,
        request,
        env
      );
    }

    const fileCheck = validateResumeFileSelection({
      fileName: body.fileName,
      contentType: body.contentType,
      fileSizeBytes: body.fileSizeBytes,
      maxResumeBytes: cfg.maxResumeBytes,
    });
    if (!fileCheck.valid) {
      return jsonResponse(
        { ok: false, status: fileCheck.code, message: fileCheck.message },
        400,
        request,
        env
      );
    }

    const uploadSessionId = generateCareerId('res');
    const objectKey = buildSafeCareerResumeObjectKey({ jobId, extension: fileCheck.ext });
    const putTtl = 300; // 5-minute single-PUT upload window
    const signedPut = await signPresignedUrl({
      method: 'PUT',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey,
      contentType: fileCheck.canonicalMime,
      expiresInSeconds: putTtl,
      now,
    });

    const expiresAtIso = new Date(now.getTime() + 1800 * 1000).toISOString();
    await firestore.setDoc('career_resume_upload_sessions', uploadSessionId, {
      uploadSessionId,
      jobId,
      otpSessionId,
      email: emailCheck.email,
      emailHash: await hashEmailForCareerKey(emailCheck.email),
      bucket: b2Cfg.bucket,
      objectKey,
      extension: fileCheck.ext,
      expectedContentType: fileCheck.canonicalMime,
      expectedFileSizeBytes: fileCheck.sizeBytes,
      originalFileName: fileCheck.safeOriginalFileName,
      status: 'PENDING',
      expiresAtIso,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    return jsonResponse(
      {
        ok: true,
        status: 'PRESIGNED',
        uploadSessionId,
        uploadUrl: signedPut.url,
        requiredHeaders: signedPut.requiredHeaders,
        expiresInSeconds: signedPut.expiresInSeconds,
        expiresAtIso: signedPut.expiresAtIso,
        maxResumeBytes: cfg.maxResumeBytes,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 6. POST /api/careers/applications — Verified Application Submission (Atomic Lock + B2 Verification + Decoupled Emails)
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/careers/applications') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    if (!firestore.configured && !deps.firestore) {
      return jsonResponse(
        { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Careers backend is not configured.' },
        503,
        request,
        env
      );
    }

    const jobId = sanitizeField(body.jobId || '', 80);
    const otpSessionId = sanitizeField(body.otpSessionId || '', 80);
    const verificationToken = sanitizeField(body.verificationToken || '', 120);
    const resumeUploadSessionId = sanitizeField(body.resumeUploadSessionId || '', 80);

    if (!jobId) {
      return jsonResponse({ ok: false, status: 'INVALID_JOB_ID', message: 'jobId is required.' }, 400, request, env);
    }

    const job = await firestore.getDoc('career_jobs', jobId);
    const eligibility = isJobAcceptingApplications(job, now);
    if (!eligibility.accepting) {
      return jsonResponse(
        {
          ok: false,
          status: eligibility.reason,
          message:
            eligibility.reason === 'DEADLINE_PASSED'
              ? 'The application deadline for this role has passed.'
              : 'This job opening is not accepting new applications.',
        },
        eligibility.reason === 'JOB_NOT_FOUND' ? 404 : 409,
        request,
        env
      );
    }

    const validation = validateCareerApplicationPayload({ body, job });
    if (!validation.valid) {
      return jsonResponse(
        {
          ok: false,
          status: 'INVALID_APPLICATION_DATA',
          field: validation.field,
          message: validation.message,
        },
        400,
        request,
        env
      );
    }
    const appData = validation.data;

    // 1. Verify email OTP session strictly matches (email, jobId) and is unused
    const otpCheck = await loadAndVerifyOtpSession({
      firestore,
      otpSessionId,
      verificationToken,
      email: appData.email,
      jobId,
      now,
    });
    if (!otpCheck.ok) {
      return jsonResponse(
        { ok: false, status: otpCheck.status, message: otpCheck.message },
        otpCheck.httpStatus,
        request,
        env
      );
    }

    // 2. Verify resume upload session (if required or provided) + magic-byte B2 verification
    let resumeMetadata = null;
    let resumeSession = null;

    if (job.resumeRequired !== false && !resumeUploadSessionId) {
      return jsonResponse(
        { ok: false, status: 'RESUME_REQUIRED', message: 'Please upload your resume (PDF, DOC, or DOCX) before submitting.' },
        400,
        request,
        env
      );
    }

    if (resumeUploadSessionId) {
      if (!b2Cfg?.configured) {
        return jsonResponse(
          { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Private Backblaze B2 storage is not configured.' },
          503,
          request,
          env
        );
      }

      resumeSession = await firestore.getDoc('career_resume_upload_sessions', resumeUploadSessionId);
      if (!resumeSession) {
        return jsonResponse(
          { ok: false, status: 'RESUME_SESSION_NOT_FOUND', message: 'Resume upload session not found. Please upload your resume again.' },
          404,
          request,
          env
        );
      }
      if (
        resumeSession.email !== appData.email ||
        resumeSession.jobId !== jobId ||
        resumeSession.otpSessionId !== otpSessionId
      ) {
        return jsonResponse(
          { ok: false, status: 'FORBIDDEN_RESUME_SESSION', message: 'Resume upload session does not belong to this verified application.' },
          403,
          request,
          env
        );
      }
      if (resumeSession.status !== 'PENDING') {
        return jsonResponse(
          { ok: false, status: 'RESUME_SESSION_ALREADY_USED', message: 'This resume upload session has already been used or expired.' },
          409,
          request,
          env
        );
      }
      const resExpMs = Date.parse(String(resumeSession.expiresAtIso || ''));
      if (!Number.isFinite(resExpMs) || resExpMs <= now.getTime()) {
        return jsonResponse(
          { ok: false, status: 'RESUME_SESSION_EXPIRED', message: 'Resume upload session expired. Please re-upload your resume.' },
          410,
          request,
          env
        );
      }
      if (!String(resumeSession.objectKey || '').startsWith(`careers/resumes/${jobId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}/`)) {
        return jsonResponse(
          { ok: false, status: 'INVALID_RESUME_OBJECT_KEY', message: 'Invalid resume storage path.' },
          400,
          request,
          env
        );
      }

      // Inspect object existence, authoritative byte size, and magic-byte header on B2
      let b2Inspect;
      try {
        b2Inspect = await inspectB2Header({
          endpoint: b2Cfg.endpoint,
          region: b2Cfg.region,
          bucket: resumeSession.bucket || b2Cfg.bucket,
          keyId: b2Cfg.keyId,
          applicationKey: b2Cfg.applicationKey,
          objectKey: resumeSession.objectKey,
          byteCount: 16,
          fetchImpl,
          now,
        });
      } catch (err) {
        return jsonResponse(
          { ok: false, status: 'B2_VERIFICATION_FAILED', message: err?.message || 'Unable to verify uploaded resume in storage.' },
          502,
          request,
          env
        );
      }

      if (!b2Inspect?.exists) {
        return jsonResponse(
          { ok: false, status: 'RESUME_NOT_UPLOADED', message: 'Resume file was not found in private storage. Please re-upload and try again.' },
          400,
          request,
          env
        );
      }
      if (b2Inspect.sizeBytes <= 0 || b2Inspect.sizeBytes > cfg.maxResumeBytes) {
        // Delete invalid/oversized uploaded object immediately
        await removeB2Object({
          endpoint: b2Cfg.endpoint,
          region: b2Cfg.region,
          bucket: resumeSession.bucket || b2Cfg.bucket,
          keyId: b2Cfg.keyId,
          applicationKey: b2Cfg.applicationKey,
          objectKey: resumeSession.objectKey,
          fetchImpl,
          now,
        }).catch(() => {});
        return jsonResponse(
          { ok: false, status: 'RESUME_TOO_LARGE', message: 'Uploaded resume file size is empty or exceeds the permitted limit.' },
          400,
          request,
          env
        );
      }

      const magicCheck = validateResumeMagicBytes(resumeSession.extension, b2Inspect.headerBytes);
      if (!magicCheck.valid) {
        // Clean up spoofed/corrupted uploaded file from private B2 immediately
        await removeB2Object({
          endpoint: b2Cfg.endpoint,
          region: b2Cfg.region,
          bucket: resumeSession.bucket || b2Cfg.bucket,
          keyId: b2Cfg.keyId,
          applicationKey: b2Cfg.applicationKey,
          objectKey: resumeSession.objectKey,
          fetchImpl,
          now,
        }).catch(() => {});
        return jsonResponse(
          { ok: false, status: 'INVALID_RESUME_SIGNATURE', message: magicCheck.message },
          400,
          request,
          env
        );
      }

      resumeMetadata = {
        storageProvider: 'backblaze_b2',
        storageBucket: resumeSession.bucket || b2Cfg.bucket,
        storageObjectKey: resumeSession.objectKey,
        extension: resumeSession.extension,
        mimeType: resumeSession.expectedContentType,
        fileSizeBytes: b2Inspect.sizeBytes,
        etag: b2Inspect.etag || '',
        originalFileName: resumeSession.originalFileName || `resume.${resumeSession.extension}`,
        uploadedAtIso: nowIso,
      };
    }

    // 3. Duplicate prevention lock per (jobId, emailHash) — atomic create with exists:false
    const emailHash = await hashEmailForCareerKey(appData.email);
    const lockId = `${jobId}_${emailHash}`;
    const existingLock = await firestore.getDoc('career_application_locks', lockId).catch(() => null);
    if (existingLock) {
      return jsonResponse(
        {
          ok: false,
          status: 'DUPLICATE_APPLICATION',
          applicationRef: existingLock.applicationRef || '',
          message: 'An application with this email address has already been submitted for this position.',
        },
        409,
        request,
        env
      );
    }

    const applicationId = generateCareerId('app');
    const applicationRef = `FZ-CAR-${now.getTime().toString(36).toUpperCase().slice(-6)}-${randomHex(2).toUpperCase()}`;

    const applicationDoc = {
      applicationId,
      applicationRef,
      jobId,
      jobSlug: job.slug || '',
      jobTitle: job.title || '',
      department: job.department || '',
      location: job.location || '',
      fullName: appData.fullName,
      email: appData.email,
      emailHash,
      emailVerified: true,
      emailVerifiedAtIso: otpCheck.session.verifiedAtIso || nowIso,
      phoneE164: appData.phoneE164,
      phoneCountryIso: appData.phoneCountryIso,
      phoneDialCode: appData.phoneDialCode,
      phoneNational: appData.phoneNational,
      currentLocation: appData.currentLocation,
      totalExperience: appData.totalExperience,
      highestQualification: appData.highestQualification,
      employmentStatus: appData.employmentStatus,
      skills: appData.skills,
      linkedinUrl: appData.linkedinUrl,
      portfolioUrl: appData.portfolioUrl,
      coverLetter: appData.coverLetter,
      customAnswers: appData.customAnswers,
      resume: resumeMetadata,
      status: 'Submitted',
      internalNotes: [],
      statusHistory: [
        {
          fromStatus: '',
          toStatus: 'Submitted',
          changedByUid: 'applicant',
          changedByEmail: appData.email,
          changedByRole: 'applicant',
          note: 'Application submitted with verified email OTP.',
          changedAtIso: nowIso,
        },
      ],
      language: appData.language,
      notificationStatus: {
        applicantAckSent: false,
        applicantAckStatus: 'PENDING',
        adminAlertSent: false,
        adminAlertStatus: 'PENDING',
      },
      submittedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const commitOps = [
      {
        type: 'create',
        collection: 'career_application_locks',
        docId: lockId,
        data: {
          jobId,
          emailHash,
          applicationId,
          applicationRef,
          createdAtIso: nowIso,
        },
      },
      {
        type: 'create',
        collection: 'career_applications',
        docId: applicationId,
        data: applicationDoc,
      },
      {
        type: 'patch',
        collection: 'career_application_otps',
        docId: otpSessionId,
        data: {
          status: 'CONSUMED',
          consumedAtIso: nowIso,
          applicationId,
          updatedAtIso: nowIso,
        },
        ...(otpCheck.session?._updateTime ? { updateTime: otpCheck.session._updateTime } : {}),
      },
      {
        type: 'patch',
        collection: 'career_jobs',
        docId: jobId,
        data: {
          applicationCount: Number(job.applicationCount || 0) + 1,
          updatedAt: nowIso,
        },
      },
    ];

    if (resumeSession) {
      commitOps.push({
        type: 'patch',
        collection: 'career_resume_upload_sessions',
        docId: resumeUploadSessionId,
        data: {
          status: 'CLAIMED',
          applicationId,
          claimedAtIso: nowIso,
          updatedAtIso: nowIso,
        },
        ...(resumeSession?._updateTime ? { updateTime: resumeSession._updateTime } : {}),
      });
    }

    try {
      await firestore.commitWrites(commitOps);
    } catch (err) {
      if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
        return jsonResponse(
          {
            ok: false,
            status: 'DUPLICATE_APPLICATION',
            message: 'An application with this email address or verification session was already submitted.',
          },
          409,
          request,
          env
        );
      }
      throw err;
    }

    await writeCareerAuditLog(firestore, {
      action: 'APPLICATION_SUBMITTED',
      actorUid: 'applicant',
      actorEmail: maskEmailForLog(appData.email),
      actorRole: 'applicant',
      targetType: 'career_application',
      targetId: applicationId,
      applicationRef,
      jobId,
      result: 'SUCCESS',
      summary: `Verified career application ${applicationRef} submitted for ${job.title}`,
      metadata: { hasResume: Boolean(resumeMetadata) },
      nowIso,
    });

    // 4. Decoupled Stage 2 Email Notifications (application persistence NEVER fails if email delivery fails!)
    let applicantAckRes = { delivered: false, status: 'SKIPPED' };
    let adminAlertRes = { delivered: false, status: 'SKIPPED' };

    try {
      applicantAckRes = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'career_application_received',
        to: appData.email,
        language: appData.language,
        senderAlias: 'no-reply',
        variables: {
          applicantName: appData.fullName,
          jobTitle: job.title,
          applicationRef,
          department: job.department || '',
          location: job.location || '',
        },
        idempotencyKey: `career_ack:${applicationId}`,
        workflowRef: applicationRef,
        actorUid: 'system_careers',
        actorRole: 'system',
      });
    } catch {
      applicantAckRes = { delivered: false, status: 'DELIVERY_ERROR' };
    }

    try {
      adminAlertRes = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'career_admin_new_application',
        to: cfg.adminNotifyEmail,
        language: 'en',
        senderAlias: 'no-reply',
        variables: {
          applicantName: appData.fullName,
          applicantEmail: appData.email,
          applicantPhone: appData.phoneE164,
          jobTitle: job.title,
          applicationRef,
          experience: appData.totalExperience || 'Not specified',
          location: appData.currentLocation || 'Not specified',
          hasResume: Boolean(resumeMetadata),
        },
        idempotencyKey: `career_admin_alert:${applicationId}`,
        workflowRef: applicationRef,
        actorUid: 'system_careers',
        actorRole: 'system',
      });
    } catch {
      adminAlertRes = { delivered: false, status: 'DELIVERY_ERROR' };
    }

    const notificationStatus = {
      applicantAckSent: Boolean(applicantAckRes.delivered),
      applicantAckStatus: applicantAckRes.status || (applicantAckRes.delivered ? 'SENT' : 'FAILED'),
      adminAlertSent: Boolean(adminAlertRes.delivered),
      adminAlertStatus: adminAlertRes.status || (adminAlertRes.delivered ? 'SENT' : 'FAILED'),
    };

    // Best-effort update of honest notification delivery status on stored application
    await firestore
      .setDoc('career_applications', applicationId, {
        ...applicationDoc,
        notificationStatus,
        updatedAt: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        applicationSaved: true,
        status: 'SUBMITTED',
        applicationId,
        applicationRef,
        jobId,
        jobTitle: job.title,
        notificationStatus,
        message: notificationStatus.applicantAckSent
          ? `Your application (${applicationRef}) has been submitted and a confirmation email has been sent.`
          : `Your application (${applicationRef}) has been saved successfully. Email confirmation could not be sent right now—please save your reference ID.`,
      },
      201,
      request,
      env
    );
  }

  return jsonResponse(
    { ok: false, status: 'NOT_FOUND', message: `Unsupported careers route: ${method} ${pathname}` },
    404,
    request,
    env
  );
}

/**
 * Handles all ADMIN / SUPER ADMIN `/api/admin/careers/*` endpoints.
 * Strictly requires `caller.role === 'super_admin' || caller.role === 'admin'`.
 * Returns `null` if the pathname is not an admin careers route.
 */
export async function handleCareersAdminRoutes({
  method,
  pathname,
  url,
  request,
  env,
  caller,
  firestore,
  b2Cfg,
  deps = {},
  now,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/admin/careers')) return null;

  const isAdmin = caller.role === 'super_admin' || caller.role === 'admin';
  if (!isAdmin) {
    return jsonResponse(
      { ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin privileges are required for Careers Management.' },
      403,
      request,
      env
    );
  }

  if (!firestore.configured && !deps.firestore) {
    return jsonResponse(
      { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Firebase service account is not configured.' },
      503,
      request,
      env
    );
  }

  const cfg = getCareersConfig(env);
  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const removeB2Object = deps.deleteB2Object || deleteB2Object;

  // --------------------------------------------------------------------------
  // A1. GET /api/admin/careers/jobs — List All Jobs (All Statuses) with Pagination
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/careers/jobs') {
    const statusFilter = String(url.searchParams.get('status') || '').trim();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);

    const allJobs = await firestore.listDocs('career_jobs', { pageSize: 200 });
    const filtered = allJobs
      .filter((j) => {
        if (statusFilter && statusFilter !== 'All' && j.status !== statusFilter) return false;
        if (search) {
          const hay = `${j.title || ''} ${j.department || ''} ${j.location || ''} ${j.slug || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    return jsonResponse(
      {
        ok: true,
        jobs: items,
        pagination: { page: safePage, pageSize, total, totalPages },
        counts: {
          total: allJobs.length,
          published: allJobs.filter((j) => j.status === 'Published').length,
          draft: allJobs.filter((j) => j.status === 'Draft').length,
          closed: allJobs.filter((j) => j.status === 'Closed').length,
          archived: allJobs.filter((j) => j.status === 'Archived').length,
        },
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // A2. POST /api/admin/careers/jobs — Create New Job
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/careers/jobs') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const check = validateCareerJobInput(body);
    if (!check.valid) {
      return jsonResponse({ ok: false, status: 'INVALID_JOB_INPUT', message: check.message }, 400, request, env);
    }

    const existingJobs = await firestore.listDocs('career_jobs', { pageSize: 200 });
    const uniqueSlug = ensureUniqueJobSlug(check.data.slug, existingJobs);
    const jobId = generateCareerId('job');

    const doc = {
      ...check.data,
      slug: uniqueSlug,
      applicationCount: 0,
      publishedAt: check.data.status === 'Published' ? nowIso : '',
      createdByUid: caller.uid,
      updatedByUid: caller.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('career_jobs', jobId, doc);
    await writeCareerAuditLog(firestore, {
      action: 'CAREER_JOB_CREATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_job',
      targetId: jobId,
      jobId,
      summary: `Created job "${doc.title}" (${doc.status})`,
      nowIso,
    });

    return jsonResponse({ ok: true, job: { id: jobId, ...doc } }, 201, request, env);
  }

  // --------------------------------------------------------------------------
  // A3. POST /api/admin/careers/jobs/:jobId/duplicate — Duplicate Job as Draft
  // --------------------------------------------------------------------------
  const dupMatch =
    method === 'POST' ? pathname.match(/^\/api\/admin\/careers\/jobs\/([a-zA-Z0-9_-]{3,80})\/duplicate$/) : null;
  if (dupMatch) {
    const sourceId = dupMatch[1];
    const source = await firestore.getDoc('career_jobs', sourceId);
    if (!source) {
      return jsonResponse({ ok: false, status: 'JOB_NOT_FOUND', message: 'Source job not found.' }, 404, request, env);
    }
    const existingJobs = await firestore.listDocs('career_jobs', { pageSize: 200 });
    const newTitle = sanitizeField(`${source.title} (Copy)`, 140);
    const uniqueSlug = ensureUniqueJobSlug(`${source.slug || source.title}-copy`, existingJobs);
    const newJobId = generateCareerId('job');

    const duplicated = {
      title: newTitle,
      slug: uniqueSlug,
      department: source.department || 'Operations',
      employmentType: source.employmentType || 'Full-time',
      location: source.location || 'Remote',
      workMode: source.workMode || 'Hybrid',
      vacancies: Number(source.vacancies || 1),
      description: source.description || '',
      responsibilities: Array.isArray(source.responsibilities) ? source.responsibilities : [],
      qualifications: Array.isArray(source.qualifications) ? source.qualifications : [],
      skills: Array.isArray(source.skills) ? source.skills : [],
      experienceRequirement: source.experienceRequirement || '',
      salaryRange: source.salaryRange || '',
      deadline: '',
      resumeRequired: source.resumeRequired !== false,
      applicantFieldConfig: sanitizeApplicantFieldConfig(source.applicantFieldConfig),
      customQuestions: Array.isArray(source.customQuestions) ? source.customQuestions : [],
      status: 'Draft',
      applicationCount: 0,
      publishedAt: '',
      duplicatedFromJobId: sourceId,
      createdByUid: caller.uid,
      updatedByUid: caller.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('career_jobs', newJobId, duplicated);
    await writeCareerAuditLog(firestore, {
      action: 'CAREER_JOB_DUPLICATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_job',
      targetId: newJobId,
      jobId: newJobId,
      summary: `Duplicated job ${sourceId} into Draft "${newTitle}"`,
      nowIso,
    });

    return jsonResponse({ ok: true, job: { id: newJobId, ...duplicated } }, 201, request, env);
  }

  // --------------------------------------------------------------------------
  // A4. PATCH /api/admin/careers/jobs/:jobId — Edit / Publish / Unpublish / Close / Archive
  // --------------------------------------------------------------------------
  const jobPatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/careers\/jobs\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (jobPatchMatch) {
    const jobId = jobPatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const existing = await firestore.getDoc('career_jobs', jobId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'JOB_NOT_FOUND', message: 'Job not found.' }, 404, request, env);
    }

    const check = validateCareerJobInput(body, { existing });
    if (!check.valid) {
      return jsonResponse({ ok: false, status: 'INVALID_JOB_INPUT', message: check.message }, 400, request, env);
    }

    const existingJobs = await firestore.listDocs('career_jobs', { pageSize: 200 });
    const uniqueSlug = ensureUniqueJobSlug(check.data.slug, existingJobs, jobId);

    const updated = {
      ...existing,
      ...check.data,
      slug: uniqueSlug,
      publishedAt:
        check.data.status === 'Published'
          ? existing.publishedAt || nowIso
          : existing.publishedAt || '',
      updatedByUid: caller.uid,
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;
    delete updated.createdByEmail;
    delete updated.updatedByEmail;

    await firestore.setDoc('career_jobs', jobId, updated);
    await writeCareerAuditLog(firestore, {
      action:
        existing.status !== updated.status ? `CAREER_JOB_STATUS_${updated.status.toUpperCase()}` : 'CAREER_JOB_UPDATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_job',
      targetId: jobId,
      jobId,
      summary: `Updated job "${updated.title}" (status: ${existing.status} -> ${updated.status})`,
      nowIso,
    });

    return jsonResponse({ ok: true, job: { id: jobId, ...updated } }, 200, request, env);
  }

  // --------------------------------------------------------------------------
  // A5. DELETE /api/admin/careers/jobs/:jobId — Safe Delete ONLY for Drafts with ZERO Applications
  // --------------------------------------------------------------------------
  const jobDeleteMatch =
    method === 'DELETE' ? pathname.match(/^\/api\/admin\/careers\/jobs\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (jobDeleteMatch) {
    const jobId = jobDeleteMatch[1];
    const existing = await firestore.getDoc('career_jobs', jobId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'JOB_NOT_FOUND', message: 'Job not found.' }, 404, request, env);
    }

    if (existing.status !== 'Draft') {
      return jsonResponse(
        {
          ok: false,
          status: 'JOB_DELETE_REQUIRES_DRAFT',
          message: 'Only Draft jobs with zero applications may be deleted. Close or Archive published jobs instead.',
        },
        409,
        request,
        env
      );
    }

    const apps = await firestore.listDocs('career_applications', { pageSize: 500 });
    const linkedAppsCount = apps.filter((a) => a && a.jobId === jobId).length;
    if (Number(existing.applicationCount || 0) > 0 || linkedAppsCount > 0) {
      return jsonResponse(
        {
          ok: false,
          status: 'JOB_HAS_APPLICATIONS',
          message: 'Jobs that have submitted applications can never be permanently deleted. Archive the job instead.',
        },
        409,
        request,
        env
      );
    }

    await firestore.deleteDoc('career_jobs', jobId);
    await writeCareerAuditLog(firestore, {
      action: 'CAREER_DRAFT_JOB_DELETED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_job',
      targetId: jobId,
      jobId,
      summary: `Deleted empty Draft job "${existing.title}"`,
      nowIso,
    });

    return jsonResponse({ ok: true, deleted: true, jobId }, 200, request, env);
  }

  // --------------------------------------------------------------------------
  // A6. GET /api/admin/careers/applications — Paginated Applications List, Filters & Authorized CSV Export
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/careers/applications') {
    const jobIdFilter = String(url.searchParams.get('jobId') || '').trim();
    const statusFilter = String(url.searchParams.get('status') || '').trim();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const dateFrom = String(url.searchParams.get('dateFrom') || '').trim();
    const dateTo = String(url.searchParams.get('dateTo') || '').trim();
    const format = String(url.searchParams.get('format') || 'json').trim().toLowerCase();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);

    const allApps = await firestore.listDocs('career_applications', { pageSize: 500 });
    const filtered = allApps
      .filter((app) => {
        if (!app) return false;
        if (jobIdFilter && jobIdFilter !== 'All' && app.jobId !== jobIdFilter) return false;
        if (statusFilter && statusFilter !== 'All' && app.status !== statusFilter) return false;
        if (dateFrom && String(app.submittedAt || app.createdAt || '').slice(0, 10) < dateFrom) return false;
        if (dateTo && String(app.submittedAt || app.createdAt || '').slice(0, 10) > dateTo) return false;
        if (search) {
          const hay = `${app.fullName || ''} ${app.email || ''} ${app.jobTitle || ''} ${app.applicationRef || ''} ${app.phoneE164 || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.submittedAt || b.createdAt || '').localeCompare(String(a.submittedAt || a.createdAt || '')));

    if (format === 'csv') {
      await writeCareerAuditLog(firestore, {
        action: 'CAREER_APPLICATIONS_CSV_EXPORTED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: caller.role,
        targetType: 'career_application_export',
        targetId: jobIdFilter || 'all',
        jobId: jobIdFilter || '',
        summary: `Exported ${filtered.length} career application(s) to CSV`,
        metadata: { count: filtered.length },
        nowIso,
      });
      return jsonResponse(
        {
          ok: true,
          format: 'csv',
          count: filtered.length,
          fileName: `futurezar-career-applications-${nowIso.slice(0, 10)}.csv`,
          csv: formatApplicationsCsv(filtered),
        },
        200,
        request,
        env
      );
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    return jsonResponse(
      {
        ok: true,
        applications: items,
        pagination: { page: safePage, pageSize, total, totalPages },
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // A7. PATCH /api/admin/careers/applications/:appId — Status Update, Private Internal Notes & Optional Notification
  // --------------------------------------------------------------------------
  const appPatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/careers\/applications\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (appPatchMatch) {
    const appId = appPatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request, 16 * 1024);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const existing = await firestore.getDoc('career_applications', appId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'APPLICATION_NOT_FOUND', message: 'Application not found.' }, 404, request, env);
    }

    const nextStatus = body.status ? sanitizeField(body.status, 40) : existing.status;
    if (!APPLICATION_STATUSES.includes(nextStatus)) {
      return jsonResponse(
        { ok: false, status: 'INVALID_STATUS', message: `Invalid application status. Allowed: ${APPLICATION_STATUSES.join(', ')}.` },
        400,
        request,
        env
      );
    }

    const newInternalNoteText = sanitizeField(body.internalNote || '', 1500);
    const notifyApplicant = Boolean(body.notifyApplicant);
    const applicantMessage = sanitizeField(body.applicantMessage || '', 600);

    const internalNotes = Array.isArray(existing.internalNotes) ? [...existing.internalNotes] : [];
    if (newInternalNoteText) {
      internalNotes.push({
        id: generateCareerId('note'),
        text: newInternalNoteText,
        authorUid: caller.uid,
        authorEmail: caller.email || '',
        authorRole: caller.role,
        createdAtIso: nowIso,
      });
    }

    const statusHistory = Array.isArray(existing.statusHistory) ? [...existing.statusHistory] : [];
    const statusChanged = nextStatus !== existing.status;
    if (statusChanged) {
      statusHistory.push({
        fromStatus: existing.status || 'Submitted',
        toStatus: nextStatus,
        changedByUid: caller.uid,
        changedByEmail: caller.email || '',
        changedByRole: caller.role,
        note: newInternalNoteText ? 'Status updated (internal note added).' : 'Status updated by Admin.',
        changedAtIso: nowIso,
      });
    }

    const updated = {
      ...existing,
      status: nextStatus,
      internalNotes,
      statusHistory,
      reviewedByUid: caller.uid,
      reviewedByEmail: caller.email || '',
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;

    await firestore.setDoc('career_applications', appId, updated);

    await writeCareerAuditLog(firestore, {
      action: statusChanged ? 'APPLICATION_STATUS_UPDATED' : 'APPLICATION_INTERNAL_NOTE_ADDED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_application',
      targetId: appId,
      applicationRef: existing.applicationRef || appId,
      jobId: existing.jobId || '',
      summary: statusChanged
        ? `Updated ${existing.applicationRef || appId} status: ${existing.status} -> ${nextStatus}`
        : `Added private internal note to ${existing.applicationRef || appId}`,
      nowIso,
    });

    // Optional applicant status email — strictly EXCLUDES private internal notes!
    let statusEmailOutcome = { attempted: false, delivered: false, status: 'NOT_REQUESTED' };
    if (notifyApplicant && statusChanged) {
      try {
        const res = await dispatchTransactionalEmail({
          env,
          firestore,
          fetchImpl,
          sleepImpl: deps.sleepImpl,
          now,
          templateKey: 'career_application_status_update',
          to: existing.email,
          language: existing.language || 'en',
          senderAlias: 'no-reply',
          variables: {
            applicantName: existing.fullName,
            jobTitle: existing.jobTitle,
            applicationRef: existing.applicationRef || appId,
            newStatus: nextStatus,
            applicantMessage, // ONLY explicit public applicant message — never internalNotes
          },
          idempotencyKey: `career_status:${appId}:${nextStatus}:${nowIso.slice(0, 16)}`,
          workflowRef: existing.applicationRef || appId,
          actorUid: caller.uid,
          actorRole: caller.role,
        });
        statusEmailOutcome = {
          attempted: true,
          delivered: Boolean(res.delivered),
          status: res.status || (res.delivered ? 'SENT' : 'FAILED'),
        };
      } catch {
        statusEmailOutcome = { attempted: true, delivered: false, status: 'DELIVERY_ERROR' };
      }
    }

    return jsonResponse(
      {
        ok: true,
        application: { id: appId, ...updated },
        statusEmail: statusEmailOutcome,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // A8. GET /api/admin/careers/applications/:appId/resume-url — Short-Lived Signed B2 GET + Mandatory Audit Log
  // --------------------------------------------------------------------------
  const resumeUrlMatch =
    method === 'GET' ? pathname.match(/^\/api\/admin\/careers\/applications\/([a-zA-Z0-9_-]{3,80})\/resume-url$/) : null;
  if (resumeUrlMatch) {
    const appId = resumeUrlMatch[1];
    if (!b2Cfg?.configured) {
      return jsonResponse(
        { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 storage is not configured.' },
        503,
        request,
        env
      );
    }

    const app = await firestore.getDoc('career_applications', appId);
    if (!app) {
      return jsonResponse({ ok: false, status: 'APPLICATION_NOT_FOUND', message: 'Application not found.' }, 404, request, env);
    }
    const objectKey = String(app.resume?.storageObjectKey || '').trim();
    if (!objectKey || !objectKey.startsWith('careers/resumes/')) {
      return jsonResponse({ ok: false, status: 'RESUME_NOT_FOUND', message: 'No private resume is attached to this application.' }, 404, request, env);
    }

    const mode = String(url.searchParams.get('mode') || 'download').trim().toLowerCase() === 'preview' ? 'inline' : 'attachment';
    const downloadFileName = buildSafeResumeDownloadFilename(app);
    const ttl = Math.min(MAX_ADMIN_RESUME_URL_TTL_SECONDS, cfg.resumeDownloadTtlSeconds);

    const signed = await signPresignedUrl({
      method: 'GET',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: app.resume.storageBucket || b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey,
      responseContentDisposition: `${mode}; filename="${downloadFileName}"`,
      expiresInSeconds: ttl,
      now,
    });

    await writeCareerAuditLog(firestore, {
      action: mode === 'inline' ? 'RESUME_PREVIEW_URL_ISSUED' : 'RESUME_DOWNLOAD_URL_ISSUED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_resume',
      targetId: appId,
      applicationRef: app.applicationRef || appId,
      jobId: app.jobId || '',
      result: 'SUCCESS',
      summary: `Issued ${ttl}s signed B2 resume ${mode} URL for ${app.applicationRef || appId}`,
      metadata: { mode, ttlSeconds: ttl },
      nowIso,
    });

    return jsonResponse(
      {
        ok: true,
        url: signed.url,
        fileName: downloadFileName,
        mimeType: app.resume.mimeType || 'application/pdf',
        expiresInSeconds: signed.expiresInSeconds,
        expiresAtIso: signed.expiresAtIso,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // A9. POST /api/admin/careers/cleanup-abandoned — Safe Cleanup of Expired Unclaimed B2 Resume Uploads
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/careers/cleanup-abandoned') {
    if (!b2Cfg?.configured) {
      return jsonResponse(
        { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 storage is not configured.' },
        503,
        request,
        env
      );
    }

    const sessions = await firestore.listDocs('career_resume_upload_sessions', { pageSize: 200 });
    const expiredPending = sessions.filter((s) => {
      if (!s || s.status !== 'PENDING') return false;
      const expMs = Date.parse(String(s.expiresAtIso || ''));
      return Number.isFinite(expMs) && expMs <= now.getTime();
    });

    let cleanedCount = 0;
    let failedCount = 0;
    for (const s of expiredPending.slice(0, 50)) {
      if (!String(s.objectKey || '').startsWith('careers/resumes/')) continue;
      try {
        await removeB2Object({
          endpoint: b2Cfg.endpoint,
          region: b2Cfg.region,
          bucket: s.bucket || b2Cfg.bucket,
          keyId: b2Cfg.keyId,
          applicationKey: b2Cfg.applicationKey,
          objectKey: s.objectKey,
          fetchImpl,
          now,
        });
        await firestore.setDoc('career_resume_upload_sessions', s.id, {
          ...s,
          status: 'CLEANED_UP',
          cleanedUpAtIso: nowIso,
          updatedAtIso: nowIso,
        });
        cleanedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    await writeCareerAuditLog(firestore, {
      action: 'ABANDONED_RESUMES_CLEANUP',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'career_resume_cleanup',
      targetId: 'batch',
      summary: `Cleaned up ${cleanedCount} expired unclaimed resume upload(s) (${failedCount} failed)`,
      metadata: { cleanedCount, failedCount },
      nowIso,
    });

    return jsonResponse(
      { ok: true, cleanedCount, failedCount, scannedExpiredCount: expiredPending.length },
      200,
      request,
      env
    );
  }

  return jsonResponse(
    { ok: false, status: 'NOT_FOUND', message: `Unsupported admin careers route: ${method} ${pathname}` },
    404,
    request,
    env
  );
}
