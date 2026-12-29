/**
 * FutureZar — Stage 3 Careers & Recruitment Frontend Service Adapter
 *
 * Security & Architecture Invariants:
 * 1. NEVER holds Backblaze B2 credentials, OTP secrets, or permanent resume URLs.
 * 2. All OTP generation/verification, resume presigning, application submission, and Admin
 *    mutations execute through the Cloudflare Worker API (`VITE_API_BASE_URL` / `VITE_VIDEO_API_BASE_URL`).
 * 3. Resume uploads stream directly from the browser to the private Backblaze B2 bucket via
 *    short-lived presigned PUT URLs (never through Worker/Vercel/Firestore).
 * 4. Fails closed honestly when the Worker API URL is not configured in the current build.
 */

import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

export const DEFAULT_MAX_RESUME_BYTES = 10 * 1024 * 1024; // 10 MB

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

const RESUME_EXTENSION_MIMES = {
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};

export function getCareersApiBaseUrl() {
  if (typeof import.meta === 'undefined' || !import.meta.env) return '';
  const explicit = String(import.meta.env.VITE_API_BASE_URL || '').trim();
  const workerBase = String(import.meta.env.VITE_VIDEO_API_BASE_URL || '').trim();
  return (explicit || workerBase).replace(/\/+$/, '');
}

async function getAdminAuthHeaders(authInstance = auth) {
  const user = authInstance?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    throw new Error('Admin authentication required.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

/**
 * Validates selected resume file in the browser (extension, MIME, size, and leading magic bytes).
 * Server-side Worker independently re-verifies extension, MIME, size, and magic bytes on B2.
 */
export async function validateResumeFileClient(file, { maxResumeBytes = DEFAULT_MAX_RESUME_BYTES } = {}) {
  if (!file) {
    return { valid: false, error: 'Please select a resume file (PDF, DOC, or DOCX).' };
  }
  const name = String(file.name || '').trim();
  const extMatch = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';
  const allowedMimes = RESUME_EXTENSION_MIMES[ext];
  if (!allowedMimes) {
    return { valid: false, error: 'Only PDF, DOC, and DOCX files are allowed.' };
  }

  const size = Number(file.size || 0);
  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, error: 'Selected resume file is empty.' };
  }
  if (size > maxResumeBytes) {
    const maxMb = Math.round((maxResumeBytes / (1024 * 1024)) * 10) / 10;
    return { valid: false, error: `Resume file exceeds the maximum allowed size of ${maxMb} MB.` };
  }

  const rawType = String(file.type || '').split(';')[0].trim().toLowerCase();
  const contentType = allowedMimes.includes(rawType) ? rawType : allowedMimes[0];

  // Inspect leading magic bytes where browser supports File.slice().arrayBuffer()
  if (typeof file.slice === 'function') {
    try {
      const slice = file.slice(0, 8);
      const buf = typeof slice.arrayBuffer === 'function' ? await slice.arrayBuffer() : null;
      if (buf && buf.byteLength >= 4) {
        const b = new Uint8Array(buf);
        if (ext === 'pdf' && !(b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d)) {
          return { valid: false, error: 'This file does not appear to be a valid PDF document.' };
        }
        if (
          ext === 'doc' &&
          !(b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 && b[4] === 0xa1 && b[5] === 0xb1 && b[6] === 0x1a && b[7] === 0xe1)
        ) {
          return { valid: false, error: 'This file does not appear to be a valid DOC document.' };
        }
        if (
          ext === 'docx' &&
          !(b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 0x03 && b[3] === 0x04) || (b[2] === 0x05 && b[3] === 0x06)))
        ) {
          return { valid: false, error: 'This file does not appear to be a valid DOCX document.' };
        }
      }
    } catch {
      // Fallback to server-side magic-byte verification
    }
  }

  return {
    valid: true,
    ext,
    contentType,
    fileSizeBytes: size,
    fileName: name,
  };
}

/**
 * Builds valid Schema.org JobPosting JSON-LD strictly for Published, open jobs.
 */
export function buildJobPostingJsonLd(job, canonicalUrl = '') {
  if (!job || job.status !== 'Published' || job.acceptingApplications === false) {
    return null;
  }
  const empMap = {
    'Full-time': 'FULL_TIME',
    'Part-time': 'PART_TIME',
    Contract: 'CONTRACTOR',
    Internship: 'INTERN',
    Freelance: 'CONTRACTOR',
  };
  const payload = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: job.title,
    description: job.description,
    datePosted: String(job.publishedAt || job.createdAt || new Date().toISOString()).slice(0, 10),
    employmentType: empMap[job.employmentType] || 'FULL_TIME',
    hiringOrganization: {
      '@type': 'Organization',
      name: 'FutureZar (Kickstart Vision to Reality Private Limited)',
      sameAs: 'https://www.futurezar.ai',
    },
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: job.location || 'India',
      },
    },
    ...(canonicalUrl ? { url: canonicalUrl } : {}),
    ...(job.deadline ? { validThrough: `${String(job.deadline).slice(0, 10)}T23:59:59Z` } : {}),
    ...(job.workMode === 'Remote' ? { jobLocationType: 'TELECOMMUTE' } : {}),
    ...(job.department ? { occupationalCategory: job.department } : {}),
  };
  return payload;
}

// ============================================================================
// PUBLIC CAREERS API
// ============================================================================
export async function fetchPublicCareerJobs({
  search = '',
  department = '',
  location = '',
  employmentType = '',
  page = 1,
  pageSize = 12,
  fetchImpl = fetch,
  apiBaseUrl = '',
} = {}) {
  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (base) {
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (search) params.set('search', search);
      if (department && department !== 'All') params.set('department', department);
      if (location && location !== 'All') params.set('location', location);
      if (employmentType && employmentType !== 'All') params.set('employmentType', employmentType);

      const resp = await fetchImpl(`${base}/api/careers/jobs?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.ok) {
        return data;
      }
      return {
        ok: false,
        jobs: [],
        pagination: { page: 1, pageSize, total: 0, totalPages: 1 },
        facets: { departments: [], locations: [], employmentTypes: [] },
        status: data.status || 'FETCH_ERROR',
        message: data.message || 'Unable to load open roles right now.',
      };
    } catch {
      // Fall through to read-only Firestore Published query if available
    }
  }

  // Read-only Firestore fallback strictly for Published jobs (matches Firestore rule: status == 'Published')
  if (db) {
    try {
      const q = query(collection(db, 'career_jobs'), where('status', '==', 'Published'), limit(100));
      const snap = await getDocs(q);
      const nowMs = Date.now();
      const all = snap.docs.map((d) => {
        const data = d.data();
        const deadlineMs = data.deadline ? Date.parse(`${String(data.deadline).slice(0, 10)}T23:59:59.999Z`) : NaN;
        const acceptingApplications = !Number.isFinite(deadlineMs) || nowMs <= deadlineMs;
        return {
          id: d.id,
          ...data,
          acceptingApplications,
          closedReason: acceptingApplications ? '' : 'DEADLINE_PASSED',
        };
      });
      const facets = {
        departments: Array.from(new Set(all.map((j) => j.department).filter(Boolean))).sort(),
        locations: Array.from(new Set(all.map((j) => j.location).filter(Boolean))).sort(),
        employmentTypes: Array.from(new Set(all.map((j) => j.employmentType).filter(Boolean))).sort(),
      };
      const s = search.trim().toLowerCase();
      const filtered = all.filter((j) => {
        if (s && !`${j.title} ${j.department} ${j.location} ${(j.skills || []).join(' ')}`.toLowerCase().includes(s)) return false;
        if (department && department !== 'All' && j.department !== department) return false;
        if (location && location !== 'All' && !String(j.location || '').toLowerCase().includes(location.toLowerCase())) return false;
        if (employmentType && employmentType !== 'All' && j.employmentType !== employmentType) return false;
        return true;
      });
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return {
        ok: true,
        source: 'firestore_readonly_fallback',
        jobs: filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
        pagination: { page: safePage, pageSize, total, totalPages },
        facets,
        maxResumeBytes: DEFAULT_MAX_RESUME_BYTES,
      };
    } catch {
      return {
        ok: false,
        jobs: [],
        pagination: { page: 1, pageSize, total: 0, totalPages: 1 },
        facets: { departments: [], locations: [], employmentTypes: [] },
        status: 'SERVICE_UNAVAILABLE',
        message: 'Unable to load career openings right now. Please try again shortly.',
      };
    }
  }

  return {
    ok: false,
    jobs: [],
    pagination: { page: 1, pageSize, total: 0, totalPages: 1 },
    facets: { departments: [], locations: [], employmentTypes: [] },
    status: 'WORKER_NOT_CONFIGURED',
    message: 'Careers backend API is not configured in this environment.',
  };
}

export async function fetchPublicCareerJobBySlug(slug, { fetchImpl = fetch, apiBaseUrl = '' } = {}) {
  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return { ok: false, status: 'NOT_FOUND', job: null };

  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (base) {
    try {
      const resp = await fetchImpl(`${base}/api/careers/jobs/${encodeURIComponent(cleanSlug)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.ok) {
        return data;
      }
      return { ok: false, status: data.status || 'NOT_FOUND', job: null, message: data.message || 'Job opening not found.' };
    } catch {
      // Fallback below
    }
  }

  if (db) {
    try {
      const q = query(
        collection(db, 'career_jobs'),
        where('status', '==', 'Published'),
        where('slug', '==', cleanSlug),
        limit(1)
      );
      const snap = await getDocs(q);
      if (snap.empty) return { ok: false, status: 'JOB_NOT_FOUND', job: null, message: 'Job opening not found.' };
      const d = snap.docs[0];
      const data = d.data();
      const deadlineMs = data.deadline ? Date.parse(`${String(data.deadline).slice(0, 10)}T23:59:59.999Z`) : NaN;
      const acceptingApplications = !Number.isFinite(deadlineMs) || Date.now() <= deadlineMs;
      return {
        ok: true,
        job: {
          id: d.id,
          ...data,
          acceptingApplications,
          closedReason: acceptingApplications ? '' : 'DEADLINE_PASSED',
        },
        maxResumeBytes: DEFAULT_MAX_RESUME_BYTES,
      };
    } catch {
      return { ok: false, status: 'FETCH_ERROR', job: null, message: 'Unable to load job details right now.' };
    }
  }

  return { ok: false, status: 'WORKER_NOT_CONFIGURED', job: null, message: 'Careers backend API is not configured.' };
}

export async function requestCareerEmailOtp({
  jobId,
  email,
  fullName = '',
  language = 'en',
  fetchImpl = fetch,
  apiBaseUrl = '',
}) {
  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Careers backend API is not configured in this build. Please configure VITE_VIDEO_API_BASE_URL.',
    };
  }
  const resp = await fetchImpl(`${base}/api/careers/otp/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jobId, email, fullName, language }),
  });
  const data = await resp.json().catch(() => ({}));
  return { ...data, httpStatus: resp.status };
}

export async function verifyCareerEmailOtp({
  otpSessionId,
  jobId,
  email,
  otpCode,
  fetchImpl = fetch,
  apiBaseUrl = '',
}) {
  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return { ok: false, status: 'WORKER_NOT_CONFIGURED', message: 'Careers backend API is not configured.' };
  }
  const resp = await fetchImpl(`${base}/api/careers/otp/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ otpSessionId, jobId, email, otpCode }),
  });
  const data = await resp.json().catch(() => ({}));
  return { ...data, httpStatus: resp.status };
}

/**
 * Uploads applicant resume directly to private Backblaze B2 via short-lived Worker presigned PUT URL.
 * Never passes binary resume bytes through Cloudflare Worker, Vercel, or Firestore.
 */
export async function uploadCareerResumeToPrivateB2({
  jobId,
  email,
  otpSessionId,
  verificationToken,
  file,
  maxResumeBytes = DEFAULT_MAX_RESUME_BYTES,
  fetchImpl = fetch,
  apiBaseUrl = '',
}) {
  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return { ok: false, status: 'WORKER_NOT_CONFIGURED', message: 'Careers backend API is not configured.' };
  }

  const check = await validateResumeFileClient(file, { maxResumeBytes });
  if (!check.valid) {
    return { ok: false, status: 'INVALID_RESUME_FILE', message: check.error };
  }

  const presignResp = await fetchImpl(`${base}/api/careers/resume/presign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      jobId,
      email,
      otpSessionId,
      verificationToken,
      fileName: check.fileName,
      contentType: check.contentType,
      fileSizeBytes: check.fileSizeBytes,
    }),
  });
  const presignData = await presignResp.json().catch(() => ({}));
  if (!presignResp.ok || !presignData.ok || !presignData.uploadUrl) {
    return {
      ok: false,
      status: presignData.status || 'PRESIGN_FAILED',
      message: presignData.message || 'Unable to authorize private resume upload.',
    };
  }

  const putResp = await fetchImpl(presignData.uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': check.contentType,
      ...(presignData.requiredHeaders || {}),
    },
    body: file,
  });

  if (!putResp.ok) {
    return {
      ok: false,
      status: 'B2_UPLOAD_FAILED',
      message: `Private storage upload failed (HTTP ${putResp.status}). Please retry.`,
    };
  }

  return {
    ok: true,
    uploadSessionId: presignData.uploadSessionId,
    fileName: check.fileName,
    fileSizeBytes: check.fileSizeBytes,
    contentType: check.contentType,
  };
}

export async function submitCareerApplication(payload, { fetchImpl = fetch, apiBaseUrl = '' } = {}) {
  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return { ok: false, status: 'WORKER_NOT_CONFIGURED', message: 'Careers backend API is not configured.' };
  }
  const resp = await fetchImpl(`${base}/api/careers/applications`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  return { ...data, httpStatus: resp.status };
}

// ============================================================================
// ADMIN / SUPER ADMIN CAREERS MANAGEMENT API
// ============================================================================
async function adminCareersFetch(path, { method = 'GET', body = null, authInstance = auth, fetchImpl = fetch, apiBaseUrl = '' } = {}) {
  const base = (apiBaseUrl || getCareersApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Cloudflare Worker API URL is not configured in this build.',
    };
  }
  const authHeaders = await getAdminAuthHeaders(authInstance);
  const resp = await fetchImpl(`${base}${path}`, {
    method,
    headers: {
      ...authHeaders,
      Accept: 'application/json',
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
  const data = await resp.json().catch(() => ({}));
  return { ...data, httpStatus: resp.status };
}

export function fetchAdminCareerJobs({ status = '', search = '', page = 1, pageSize = 20, ...opts } = {}) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'All') params.set('status', status);
  if (search) params.set('search', search);
  return adminCareersFetch(`/api/admin/careers/jobs?${params.toString()}`, opts);
}

export function createAdminCareerJob(payload, opts = {}) {
  return adminCareersFetch('/api/admin/careers/jobs', { method: 'POST', body: payload, ...opts });
}

export function updateAdminCareerJob(jobId, payload, opts = {}) {
  return adminCareersFetch(`/api/admin/careers/jobs/${encodeURIComponent(jobId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}

export function duplicateAdminCareerJob(jobId, opts = {}) {
  return adminCareersFetch(`/api/admin/careers/jobs/${encodeURIComponent(jobId)}/duplicate`, {
    method: 'POST',
    body: {},
    ...opts,
  });
}

export function deleteAdminDraftCareerJob(jobId, opts = {}) {
  return adminCareersFetch(`/api/admin/careers/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
    ...opts,
  });
}

export function fetchAdminCareerApplications({
  jobId = '',
  status = '',
  search = '',
  dateFrom = '',
  dateTo = '',
  page = 1,
  pageSize = 20,
  ...opts
} = {}) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (jobId && jobId !== 'All') params.set('jobId', jobId);
  if (status && status !== 'All') params.set('status', status);
  if (search) params.set('search', search);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  return adminCareersFetch(`/api/admin/careers/applications?${params.toString()}`, opts);
}

export function exportAdminCareerApplicationsCsv({
  jobId = '',
  status = '',
  search = '',
  dateFrom = '',
  dateTo = '',
  ...opts
} = {}) {
  const params = new URLSearchParams({ format: 'csv' });
  if (jobId && jobId !== 'All') params.set('jobId', jobId);
  if (status && status !== 'All') params.set('status', status);
  if (search) params.set('search', search);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);
  return adminCareersFetch(`/api/admin/careers/applications?${params.toString()}`, opts);
}

export function updateAdminCareerApplication(appId, payload, opts = {}) {
  return adminCareersFetch(`/api/admin/careers/applications/${encodeURIComponent(appId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}

export function getAdminCareerResumeSignedUrl(appId, { mode = 'download', ...opts } = {}) {
  return adminCareersFetch(
    `/api/admin/careers/applications/${encodeURIComponent(appId)}/resume-url?mode=${encodeURIComponent(mode)}`,
    opts
  );
}

export function cleanupAdminAbandonedResumes(opts = {}) {
  return adminCareersFetch('/api/admin/careers/cleanup-abandoned', {
    method: 'POST',
    body: {},
    ...opts,
  });
}
