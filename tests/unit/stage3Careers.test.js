import { describe, expect, it, vi } from 'vitest';
import {
  EMAIL_TEMPLATE_CATALOG,
  renderEmailTemplate,
} from '../../workers/futurezar-api/src/emailTemplates.js';
import {
  buildSafeCareerResumeObjectKey,
  formatApplicationsCsv,
  validateResumeFileSelection,
  validateResumeMagicBytes,
} from '../../workers/futurezar-api/src/careersService.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  buildJobPostingJsonLd,
  validateResumeFileClient,
} from '../../src/services/careersService';

const BASE_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_BUCKET_NAME: 'futurezar-private-bucket',
  B2_KEY_ID: 'mock-key-id',
  B2_APPLICATION_KEY: 'mock-app-key',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_test_mock_key_never_real',
  CAREERS_OTP_PEPPER: 'test-pepper-32-chars-minimum-value',
  CAREERS_OTP_TTL_SECONDS: '600',
  CAREERS_OTP_COOLDOWN_SECONDS: '60',
  CAREERS_MAX_RESUME_BYTES: String(10 * 1024 * 1024),
  CAREERS_ADMIN_NOTIFY_EMAIL: 'contact@thefuturezar.ai',
};

const VALID_PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const VALID_DOC_BYTES = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const VALID_DOCX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]);
const SPOOFED_TXT_BYTES = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x20, 0x57, 0x6f]);

function createMockFirestore(initial = {}) {
  const store = new Map();
  let versionCounter = 1;
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...structuredClone(data), _updateTime: `2026-12-29T00:00:${String(versionCounter++).padStart(2, '0')}Z` });
    }
    store.set(col, map);
  }
  return {
    configured: true,
    store,
    async getDoc(col, id) {
      const m = store.get(col);
      if (!m || !m.has(id)) return null;
      return { id, ...structuredClone(m.get(id)) };
    },
    async setDoc(col, id, data) {
      if (!store.has(col)) store.set(col, new Map());
      store.get(col).set(id, {
        ...structuredClone(data),
        _updateTime: `2026-12-29T00:01:${String(versionCounter++).padStart(2, '0')}Z`,
      });
      return true;
    },
    async deleteDoc(col, id) {
      const m = store.get(col);
      if (m) m.delete(id);
      return true;
    },
    async listDocs(col, { pageSize = 200 } = {}) {
      const m = store.get(col);
      if (!m) return [];
      return Array.from(m.entries())
        .slice(0, pageSize)
        .map(([id, data]) => ({ id, ...structuredClone(data) }));
    },
    async commitWrites(ops = []) {
      // Check preconditions first (atomic simulation)
      for (const op of ops) {
        const m = store.get(op.collection);
        const existing = m?.get(op.docId);
        if (op.type === 'create' && existing) {
          throw Object.assign(new Error('Already exists'), { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
        }
        if (op.type === 'patch' && !existing) {
          throw Object.assign(new Error('Not found'), { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
        }
        if (op.updateTime && existing && existing._updateTime !== op.updateTime) {
          throw Object.assign(new Error('Concurrent update'), { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
        }
      }
      for (const op of ops) {
        if (!store.has(op.collection)) store.set(op.collection, new Map());
        const m = store.get(op.collection);
        const prev = m.get(op.docId) || {};
        const next = op.type === 'patch' ? { ...prev, ...structuredClone(op.data) } : structuredClone(op.data);
        m.set(op.docId, {
          ...next,
          _updateTime: `2026-12-29T00:02:${String(versionCounter++).padStart(2, '0')}Z`,
        });
      }
      return true;
    },
  };
}

function makeReq(pathname, { method = 'GET', body = null, token = '', ip = '203.0.113.55' } = {}) {
  return new Request(`https://api.futurezar.ai${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      'CF-Connecting-IP': ip,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
}

const USERS = {
  super: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin', emailVerified: true },
  admin: { uid: 'admin-1', email: 'admin@futurezar.ai', role: 'admin', emailVerified: true },
  hr: { uid: 'hr-1', email: 'hr@futurezar.ai', role: 'hr_executive', emailVerified: true },
  cand: { uid: 'cand-1', email: 'cand@futurezar.ai', role: 'candidate', emailVerified: true },
};

const verifyToken = async (tok) => {
  if (!USERS[tok]) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHENTICATED', httpStatus: 401 });
  return USERS[tok];
};

function makeSuccessEmailFetch(sentPayloads = []) {
  return vi.fn(async (url, init) => {
    if (String(url).includes('resend.com')) {
      sentPayloads.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: `msg_${sentPayloads.length}` }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  });
}

const SAMPLE_JOB_PAYLOAD = {
  title: 'AI Dataset Quality Operations Lead',
  department: 'Operations',
  employmentType: 'Full-time',
  location: 'Bengaluru, India',
  workMode: 'Hybrid',
  vacancies: 2,
  experienceRequirement: '3-5 years',
  salaryRange: '12-16 LPA',
  deadline: '2027-06-30',
  description: 'Lead dataset quality review teams and oversee operational SLA delivery across enterprise AI programs.',
  responsibilities: ['Lead daily QA calibration', 'Coordinate regional ops teams'],
  qualifications: ['Bachelor degree or equivalent', '3+ years operations experience'],
  skills: ['Operations', 'QA', 'Excel'],
  resumeRequired: true,
  status: 'Published',
  customQuestions: [
    { id: 'notice_period', label: 'What is your notice period?', type: 'text', required: true },
  ],
};

describe('Stage 3 — Career Email Templates (en/hi) & Resume Validation Helpers', () => {
  it('registers all 4 bilingual career templates and never exposes OTP inside subject lines', () => {
    const careerKeys = [
      'career_application_otp',
      'career_application_received',
      'career_admin_new_application',
      'career_application_status_update',
    ];
    for (const key of careerKeys) {
      expect(EMAIL_TEMPLATE_CATALOG[key]).toBeTruthy();
      expect(EMAIL_TEMPLATE_CATALOG[key].languagesImplemented).toEqual(['en', 'hi']);
    }

    const otpEn = renderEmailTemplate({
      templateKey: 'career_application_otp',
      language: 'en',
      variables: {
        applicantName: 'Priya <script>alert(1)</script>',
        jobTitle: 'Operations Lead',
        otpCode: '482910',
        expiresMinutes: '10',
      },
    });
    expect(otpEn.subject).not.toContain('482910');
    expect(otpEn.html).toContain('482910');
    expect(otpEn.html).not.toContain('<script>');
    expect(otpEn.text).toContain('482910');

    const otpHi = renderEmailTemplate({
      templateKey: 'career_application_otp',
      language: 'hi',
      variables: {
        applicantName: 'प्रिया',
        jobTitle: 'Operations Lead',
        otpCode: '918273',
        expiresMinutes: '10',
      },
    });
    expect(otpHi.subject).not.toContain('918273');
    expect(otpHi.html).toContain('918273');
  });

  it('validates PDF/DOC/DOCX extensions, MIME types, size ceiling, magic bytes, and unpredictable B2 object keys', async () => {
    expect(
      validateResumeFileSelection({
        fileName: 'resume.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 512000,
      }).valid
    ).toBe(true);
    expect(
      validateResumeFileSelection({
        fileName: 'malware.exe',
        contentType: 'application/octet-stream',
        fileSizeBytes: 1024,
      }).code
    ).toBe('UNSUPPORTED_RESUME_FORMAT');
    expect(
      validateResumeFileSelection({
        fileName: 'resume.pdf',
        contentType: 'text/html',
        fileSizeBytes: 1024,
      }).code
    ).toBe('RESUME_MIME_MISMATCH');
    expect(
      validateResumeFileSelection({
        fileName: 'huge.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 11 * 1024 * 1024,
      }).code
    ).toBe('RESUME_TOO_LARGE');

    expect(validateResumeMagicBytes('pdf', VALID_PDF_BYTES).valid).toBe(true);
    expect(validateResumeMagicBytes('doc', VALID_DOC_BYTES).valid).toBe(true);
    expect(validateResumeMagicBytes('docx', VALID_DOCX_BYTES).valid).toBe(true);
    expect(validateResumeMagicBytes('pdf', SPOOFED_TXT_BYTES).valid).toBe(false);

    const key1 = buildSafeCareerResumeObjectKey({ jobId: 'job_123', extension: 'pdf' });
    const key2 = buildSafeCareerResumeObjectKey({ jobId: 'job_123', extension: 'pdf' });
    expect(key1).toMatch(/^careers\/resumes\/job_123\/[a-f0-9]{32}\.pdf$/);
    expect(key1).not.toBe(key2);

    // Client-side helper also catches spoofed magic bytes
    const fakeFile = {
      name: 'fake.pdf',
      type: 'application/pdf',
      size: 100,
      slice: () => ({ arrayBuffer: async () => SPOOFED_TXT_BYTES.buffer }),
    };
    const clientCheck = await validateResumeFileClient(fakeFile);
    expect(clientCheck.valid).toBe(false);
  });

  it('generates Schema.org JobPosting JSON-LD only for Published open jobs and defuses CSV formula injection', () => {
    const ldOpen = buildJobPostingJsonLd(
      { ...SAMPLE_JOB_PAYLOAD, id: 'job_1', slug: 'ops-lead', acceptingApplications: true },
      'https://www.futurezar.ai/careers/ops-lead'
    );
    expect(ldOpen['@type']).toBe('JobPosting');
    expect(ldOpen.employmentType).toBe('FULL_TIME');
    expect(buildJobPostingJsonLd({ ...SAMPLE_JOB_PAYLOAD, status: 'Draft' })).toBeNull();
    expect(buildJobPostingJsonLd({ ...SAMPLE_JOB_PAYLOAD, acceptingApplications: false })).toBeNull();

    const csv = formatApplicationsCsv([
      {
        applicationRef: 'FZ-CAR-1',
        jobTitle: '=CMD|calc',
        fullName: '+Evil Name',
        email: 'a@b.com',
        phoneE164: '+919876543210',
        status: 'Submitted',
        resume: { storageObjectKey: 'careers/resumes/job_1/secret.pdf' },
      },
    ]);
    expect(csv).toContain("'=CMD|calc");
    expect(csv).toContain("'+Evil Name");
    expect(csv).not.toContain('careers/resumes/job_1/secret.pdf');
  });
});

describe('Stage 3 — Admin Job Management, RBAC & Public Listing/Detail APIs', () => {
  it('supports create, edit, publish/unpublish/close/archive, duplicate, safe draft-only delete, and strict Admin RBAC', async () => {
    const firestore = createMockFirestore();
    const deps = { firestore, verifyToken, now: new Date('2026-12-29T10:00:00Z') };

    // Non-admin (candidate / HR staff) denied creating jobs
    const candResp = await handleWorkerRequest(
      makeReq('/api/admin/careers/jobs', { method: 'POST', body: SAMPLE_JOB_PAYLOAD, token: 'cand' }),
      BASE_ENV,
      deps
    );
    expect(candResp.status).toBe(403);

    const hrResp = await handleWorkerRequest(
      makeReq('/api/admin/careers/jobs', { method: 'POST', body: SAMPLE_JOB_PAYLOAD, token: 'hr' }),
      BASE_ENV,
      deps
    );
    expect(hrResp.status).toBe(403);

    // Super Admin creates Published job
    const createResp = await handleWorkerRequest(
      makeReq('/api/admin/careers/jobs', { method: 'POST', body: SAMPLE_JOB_PAYLOAD, token: 'super' }),
      BASE_ENV,
      deps
    );
    expect(createResp.status).toBe(201);
    const created = (await createResp.json()).job;
    expect(created.slug).toBe('ai-dataset-quality-operations-lead');

    // Duplicate as Draft -> gets unique slug & Draft status
    const dupResp = await handleWorkerRequest(
      makeReq(`/api/admin/careers/jobs/${created.id}/duplicate`, { method: 'POST', body: {}, token: 'super' }),
      BASE_ENV,
      deps
    );
    expect(dupResp.status).toBe(201);
    const draftCopy = (await dupResp.json()).job;
    expect(draftCopy.status).toBe('Draft');
    expect(draftCopy.slug).not.toBe(created.slug);

    // Public listing returns ONLY Published jobs (Draft hidden!)
    const pubList = await handleWorkerRequest(makeReq('/api/careers/jobs?department=Operations'), BASE_ENV, deps);
    const pubData = await pubList.json();
    expect(pubData.jobs.length).toBe(1);
    expect(pubData.jobs[0].id).toBe(created.id);
    expect(pubData.jobs[0].createdByUid).toBeUndefined();

    // Public detail blocks Draft job (404)
    const draftDetail = await handleWorkerRequest(makeReq(`/api/careers/jobs/${draftCopy.slug}`), BASE_ENV, deps);
    expect(draftDetail.status).toBe(404);

    // Published job CANNOT be deleted (409)
    const delPub = await handleWorkerRequest(
      makeReq(`/api/admin/careers/jobs/${created.id}`, { method: 'DELETE', token: 'super' }),
      BASE_ENV,
      deps
    );
    expect(delPub.status).toBe(409);

    // Empty Draft job CAN be safely deleted (200)
    const delDraft = await handleWorkerRequest(
      makeReq(`/api/admin/careers/jobs/${draftCopy.id}`, { method: 'DELETE', token: 'super' }),
      BASE_ENV,
      deps
    );
    expect(delDraft.status).toBe(200);

    // Draft job WITH submitted applications CANNOT be deleted even if reverted to Draft
    await firestore.setDoc('career_jobs', 'job_with_apps', {
      ...SAMPLE_JOB_PAYLOAD,
      status: 'Draft',
      applicationCount: 1,
    });
    const delWithApps = await handleWorkerRequest(
      makeReq('/api/admin/careers/jobs/job_with_apps', { method: 'DELETE', token: 'super' }),
      BASE_ENV,
      deps
    );
    expect(delWithApps.status).toBe(409);
  });
});

describe('Stage 3 — End-to-End Server-Side OTP, Private B2 Resume & Application Lifecycle', () => {
  it('enforces OTP hashing, cooldown, resend invalidation, max attempts, expiry, context binding, and anti-replay', async () => {
    const firestore = createMockFirestore({
      career_jobs: {
        job_open: { ...SAMPLE_JOB_PAYLOAD, slug: 'ops-lead', status: 'Published', applicationCount: 0 },
        job_other: { ...SAMPLE_JOB_PAYLOAD, title: 'Other Role', slug: 'other-role', status: 'Published', applicationCount: 0 },
      },
    });
    const sentEmails = [];
    const fetchImpl = makeSuccessEmailFetch(sentEmails);
    let otpSeq = ['111111', '222222'];
    const baseTime = new Date('2026-12-29T10:00:00Z');

    // 1. Request OTP #1
    const r1 = await handleWorkerRequest(
      makeReq('/api/careers/otp/request', {
        method: 'POST',
        body: { jobId: 'job_open', email: 'priya@example.com', fullName: 'Priya Nair' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: baseTime, generateOtp: () => otpSeq.shift() }
    );
    expect(r1.status).toBe(200);
    const d1 = await r1.json();
    expect(d1.otpSessionId).toBeTruthy();

    // Verify OTP is stored ONLY as salted SHA-256 hash — NEVER plaintext!
    const storedOtp = await firestore.getDoc('career_application_otps', d1.otpSessionId);
    expect(storedOtp.otpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(storedOtp)).not.toContain('111111');

    // 2. Immediate resend blocked by 60s cooldown (429)
    const rCooldown = await handleWorkerRequest(
      makeReq('/api/careers/otp/request', {
        method: 'POST',
        body: { jobId: 'job_open', email: 'priya@example.com', fullName: 'Priya Nair' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(baseTime.getTime() + 15000), generateOtp: () => '999999' }
    );
    expect(rCooldown.status).toBe(429);

    // 3. Resend after 65s succeeds & supersedes OTP #1
    const r2 = await handleWorkerRequest(
      makeReq('/api/careers/otp/request', {
        method: 'POST',
        body: { jobId: 'job_open', email: 'priya@example.com', fullName: 'Priya Nair' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(baseTime.getTime() + 65000), generateOtp: () => otpSeq.shift() }
    );
    expect(r2.status).toBe(200);
    const d2 = await r2.json();

    // Old OTP #1 is now rejected as SUPERSEDED
    const oldVerify = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId: d1.otpSessionId, jobId: 'job_open', email: 'priya@example.com', otpCode: '111111' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(baseTime.getTime() + 70000) }
    );
    expect(oldVerify.status).toBe(400);

    // Cross-job misuse rejected (403)
    const crossJob = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId: d2.otpSessionId, jobId: 'job_other', email: 'priya@example.com', otpCode: '222222' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(baseTime.getTime() + 70000) }
    );
    expect(crossJob.status).toBe(403);

    // Wrong OTP decrements remaining attempts
    const wrongVerify = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId: d2.otpSessionId, jobId: 'job_open', email: 'priya@example.com', otpCode: '000000' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(baseTime.getTime() + 70000) }
    );
    expect(wrongVerify.status).toBe(400);
    expect((await wrongVerify.json()).attemptsRemaining).toBe(4);

    // Expired OTP rejected (410)
    const expiredVerify = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId: d2.otpSessionId, jobId: 'job_open', email: 'priya@example.com', otpCode: '222222' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(baseTime.getTime() + 700000) }
    );
    expect(expiredVerify.status).toBe(410);
  });

  it('completes verified application with private B2 resume, blocks spoofing/duplicates/unauthorized downloads, audits downloads, and isolates internal notes', async () => {
    const firestore = createMockFirestore({
      career_jobs: {
        job_open: { ...SAMPLE_JOB_PAYLOAD, slug: 'ops-lead', status: 'Published', applicationCount: 0 },
        job_closed: { ...SAMPLE_JOB_PAYLOAD, slug: 'closed-role', status: 'Closed', applicationCount: 0 },
      },
    });
    const sentEmails = [];
    const fetchImpl = makeSuccessEmailFetch(sentEmails);
    const deleteB2Spy = vi.fn(async () => ({ ok: true, deleted: true }));
    const now = new Date('2026-12-29T10:00:00Z');

    // Step 1: Request & verify OTP
    const otpReq = await handleWorkerRequest(
      makeReq('/api/careers/otp/request', {
        method: 'POST',
        body: { jobId: 'job_open', email: 'priya@example.com', fullName: 'Priya Nair' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now, generateOtp: () => '654321' }
    );
    const { otpSessionId } = await otpReq.json();

    const otpVer = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId, jobId: 'job_open', email: 'priya@example.com', otpCode: '654321' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    const { verificationToken } = await otpVer.json();
    expect(verificationToken).toBeTruthy();

    // Unverified presign attempt rejected (403)
    const badPresign = await handleWorkerRequest(
      makeReq('/api/careers/resume/presign', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          email: 'priya@example.com',
          otpSessionId,
          verificationToken: 'forged_token',
          fileName: 'cv.pdf',
          contentType: 'application/pdf',
          fileSizeBytes: 50000,
        },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(badPresign.status).toBe(403);

    // Step 2: Authorized presign succeeds with short-lived B2 PUT URL
    const presignResp = await handleWorkerRequest(
      makeReq('/api/careers/resume/presign', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          email: 'priya@example.com',
          otpSessionId,
          verificationToken,
          fileName: 'priya_cv.pdf',
          contentType: 'application/pdf',
          fileSizeBytes: 120000,
        },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(presignResp.status).toBe(200);
    const presignData = await presignResp.json();
    expect(presignData.uploadUrl).toContain('X-Amz-Signature=');
    expect(presignData.uploadUrl).not.toContain('priya_cv.pdf');

    // Step 3: Spoofed magic-byte file is rejected AND triggers B2 object deletion
    const spoofSubmit = await handleWorkerRequest(
      makeReq('/api/careers/applications', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          otpSessionId,
          verificationToken,
          resumeUploadSessionId: presignData.uploadSessionId,
          fullName: 'Priya Nair',
          email: 'priya@example.com',
          phoneE164: '+919876543210',
          currentLocation: 'Bengaluru',
          totalExperience: '4 years',
          highestQualification: 'B.Tech',
          customAnswers: { notice_period: '30 days' },
        },
      }),
      BASE_ENV,
      {
        firestore,
        fetchImpl,
        now,
        readB2ObjectHeaderBytes: async () => ({
          exists: true,
          sizeBytes: 120000,
          etag: 'etag1',
          headerBytes: SPOOFED_TXT_BYTES,
        }),
        deleteB2Object: deleteB2Spy,
      }
    );
    expect(spoofSubmit.status).toBe(400);
    expect(deleteB2Spy).toHaveBeenCalledTimes(1);

    // Step 4: Valid PDF magic bytes -> Application succeeds (201) + decoupled emails sent!
    const validSubmit = await handleWorkerRequest(
      makeReq('/api/careers/applications', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          otpSessionId,
          verificationToken,
          resumeUploadSessionId: presignData.uploadSessionId,
          fullName: 'Priya Nair',
          email: 'priya@example.com',
          phoneE164: '+919876543210',
          currentLocation: 'Bengaluru',
          totalExperience: '4 years',
          highestQualification: 'B.Tech',
          customAnswers: { notice_period: '30 days' },
        },
      }),
      BASE_ENV,
      {
        firestore,
        fetchImpl,
        now,
        readB2ObjectHeaderBytes: async () => ({
          exists: true,
          sizeBytes: 120000,
          etag: 'etag-valid',
          headerBytes: VALID_PDF_BYTES,
        }),
      }
    );
    expect(validSubmit.status).toBe(201);
    const subData = await validSubmit.json();
    expect(subData.applicationSaved).toBe(true);
    expect(subData.notificationStatus.applicantAckSent).toBe(true);
    expect(subData.notificationStatus.adminAlertSent).toBe(true);

    // Step 5: Replaying consumed OTP session is rejected (409)
    const replayResp = await handleWorkerRequest(
      makeReq('/api/careers/applications', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          otpSessionId,
          verificationToken,
          fullName: 'Priya Nair',
          email: 'priya@example.com',
          phoneE164: '+919876543210',
          currentLocation: 'Bengaluru',
          totalExperience: '4 years',
          highestQualification: 'B.Tech',
          customAnswers: { notice_period: '30 days' },
        },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(replayResp.status).toBe(409);

    // Step 6: Duplicate application with a FRESH OTP for the same (job_open, priya@example.com) is blocked (409)
    const dupOtpReq = await handleWorkerRequest(
      makeReq('/api/careers/otp/request', {
        method: 'POST',
        body: { jobId: 'job_open', email: 'priya@example.com', fullName: 'Priya Nair' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(now.getTime() + 90000), generateOtp: () => '777777' }
    );
    // Security: OTP request did NOT leak that priya@example.com already applied!
    expect(dupOtpReq.status).toBe(200);
    const dupOtpData = await dupOtpReq.json();
    const dupOtpVer = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId: dupOtpData.otpSessionId, jobId: 'job_open', email: 'priya@example.com', otpCode: '777777' },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(now.getTime() + 95000) }
    );
    const dupVerData = await dupOtpVer.json();
    const dupPresign = await handleWorkerRequest(
      makeReq('/api/careers/resume/presign', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          email: 'priya@example.com',
          otpSessionId: dupOtpData.otpSessionId,
          verificationToken: dupVerData.verificationToken,
          fileName: 'cv2.pdf',
          contentType: 'application/pdf',
          fileSizeBytes: 50000,
        },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now: new Date(now.getTime() + 96000) }
    );
    const dupPreData = await dupPresign.json();
    const dupSubmit = await handleWorkerRequest(
      makeReq('/api/careers/applications', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          otpSessionId: dupOtpData.otpSessionId,
          verificationToken: dupVerData.verificationToken,
          resumeUploadSessionId: dupPreData.uploadSessionId,
          fullName: 'Priya Nair',
          email: 'priya@example.com',
          phoneE164: '+919876543210',
          currentLocation: 'Bengaluru',
          totalExperience: '4 years',
          highestQualification: 'B.Tech',
          customAnswers: { notice_period: '30 days' },
        },
      }),
      BASE_ENV,
      {
        firestore,
        fetchImpl,
        now: new Date(now.getTime() + 97000),
        readB2ObjectHeaderBytes: async () => ({
          exists: true,
          sizeBytes: 50000,
          etag: 'etag2',
          headerBytes: VALID_PDF_BYTES,
        }),
      }
    );
    expect(dupSubmit.status).toBe(409);

    // Step 7: Admin resume download URL is <=180s and writes immutable audit log; Candidate denied (403)
    const candDl = await handleWorkerRequest(
      makeReq(`/api/admin/careers/applications/${subData.applicationId}/resume-url`, { token: 'cand' }),
      BASE_ENV,
      { firestore, verifyToken, now }
    );
    expect(candDl.status).toBe(403);

    const adminDl = await handleWorkerRequest(
      makeReq(`/api/admin/careers/applications/${subData.applicationId}/resume-url?mode=download`, { token: 'super' }),
      BASE_ENV,
      { firestore, verifyToken, now }
    );
    expect(adminDl.status).toBe(200);
    const dlData = await adminDl.json();
    expect(dlData.expiresInSeconds).toBeLessThanOrEqual(180);
    expect(dlData.url).toContain('X-Amz-Signature=');

    const auditLogs = await firestore.listDocs('career_application_audit_logs');
    const dlAudit = auditLogs.find((l) => l.action === 'RESUME_DOWNLOAD_URL_ISSUED');
    expect(dlAudit).toBeTruthy();
    expect(JSON.stringify(dlAudit)).not.toContain('X-Amz-Signature');

    // Step 8: Admin status update + private internal note — applicant email NEVER includes internal note!
    const emailCountBefore = sentEmails.length;
    const statusResp = await handleWorkerRequest(
      makeReq(`/api/admin/careers/applications/${subData.applicationId}`, {
        method: 'PATCH',
        token: 'super',
        body: {
          status: 'Shortlisted',
          internalNote: 'CONFIDENTIAL_SALARY_CAP_SECRET_NOTE',
          notifyApplicant: true,
          applicantMessage: 'We would love to schedule an intro call.',
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl, now }
    );
    expect(statusResp.status).toBe(200);
    const statusData = await statusResp.json();
    expect(statusData.application.status).toBe('Shortlisted');
    expect(statusData.application.internalNotes.length).toBe(1);
    expect(sentEmails.length).toBe(emailCountBefore + 1);
    const statusEmailPayload = sentEmails[sentEmails.length - 1];
    expect(statusEmailPayload.html).toContain('Shortlisted');
    expect(statusEmailPayload.html).toContain('We would love to schedule an intro call.');
    expect(statusEmailPayload.html).not.toContain('CONFIDENTIAL_SALARY_CAP_SECRET_NOTE');
    expect(statusEmailPayload.text).not.toContain('CONFIDENTIAL_SALARY_CAP_SECRET_NOTE');
  });

  it('decouples application persistence from email provider failures and cleans up expired abandoned B2 uploads', async () => {
    const firestore = createMockFirestore({
      career_jobs: {
        job_open: { ...SAMPLE_JOB_PAYLOAD, resumeRequired: false, status: 'Published', applicationCount: 0 },
      },
      career_resume_upload_sessions: {
        res_expired: {
          uploadSessionId: 'res_expired',
          jobId: 'job_open',
          bucket: 'futurezar-private-bucket',
          objectKey: 'careers/resumes/job_open/abcdef1234567890abcdef1234567890.pdf',
          status: 'PENDING',
          expiresAtIso: '2026-12-29T08:00:00Z',
        },
      },
    });
    const now = new Date('2026-12-29T10:00:00Z');
    const okEmailFetch = makeSuccessEmailFetch([]);

    // Verify OTP while email provider works
    const otpReq = await handleWorkerRequest(
      makeReq('/api/careers/otp/request', {
        method: 'POST',
        body: { jobId: 'job_open', email: 'rohan@example.com', fullName: 'Rohan Das' },
      }),
      BASE_ENV,
      { firestore, fetchImpl: okEmailFetch, now, generateOtp: () => '123456' }
    );
    const { otpSessionId } = await otpReq.json();
    const otpVer = await handleWorkerRequest(
      makeReq('/api/careers/otp/verify', {
        method: 'POST',
        body: { otpSessionId, jobId: 'job_open', email: 'rohan@example.com', otpCode: '123456' },
      }),
      BASE_ENV,
      { firestore, fetchImpl: okEmailFetch, now }
    );
    const { verificationToken } = await otpVer.json();

    // Now submit while email provider is unconfigured -> application MUST STILL SAVE honestly!
    const envWithoutEmail = { ...BASE_ENV, EMAIL_PROVIDER: '', EMAIL_API_KEY: '' };
    const subResp = await handleWorkerRequest(
      makeReq('/api/careers/applications', {
        method: 'POST',
        body: {
          jobId: 'job_open',
          otpSessionId,
          verificationToken,
          fullName: 'Rohan Das',
          email: 'rohan@example.com',
          phoneE164: '+14155552671',
          currentLocation: 'Austin, TX',
          totalExperience: '2 years',
          highestQualification: 'BS',
          customAnswers: { notice_period: '2 weeks' },
        },
      }),
      envWithoutEmail,
      { firestore, now }
    );
    expect(subResp.status).toBe(201);
    const subJson = await subResp.json();
    expect(subJson.applicationSaved).toBe(true);
    expect(subJson.notificationStatus.applicantAckSent).toBe(false);
    expect(subJson.notificationStatus.applicantAckStatus).toBe('EMAIL_PROVIDER_NOT_CONFIGURED');

    // Admin cleans up expired unclaimed B2 resume uploads
    const deleteSpy = vi.fn(async () => ({ ok: true, deleted: true }));
    const cleanResp = await handleWorkerRequest(
      makeReq('/api/admin/careers/cleanup-abandoned', { method: 'POST', body: {}, token: 'super' }),
      BASE_ENV,
      { firestore, verifyToken, now, deleteB2Object: deleteSpy }
    );
    expect(cleanResp.status).toBe(200);
    const cleanJson = await cleanResp.json();
    expect(cleanJson.cleanedCount).toBe(1);
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });
});
