import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, { role = undefined, email = `${uid}@futurezar-test.in`, emailVerified = true } = {}) {
  return testEnv
    .authenticatedContext(uid, {
      email,
      email_verified: emailVerified,
      ...(role ? { role } : {}),
    })
    .firestore();
}

const VALID_DRAFT_JOB = {
  title: 'Operations QA Specialist',
  slug: 'operations-qa-specialist',
  department: 'Operations',
  employmentType: 'Full-time',
  location: 'Bengaluru, India',
  workMode: 'Hybrid',
  vacancies: 2,
  description: 'Review physical AI data pipelines and maintain enterprise quality compliance across teams.',
  responsibilities: ['Audit daily quality metrics'],
  qualifications: ['Graduate degree'],
  skills: ['QA', 'Operations'],
  experienceRequirement: '2+ years',
  salaryRange: '',
  deadline: '2027-06-30',
  resumeRequired: true,
  applicantFieldConfig: { currentLocation: 'required' },
  customQuestions: [],
  status: 'Draft',
  applicationCount: 0,
  publishedAt: '',
  createdByUid: 'super-1',
  createdByEmail: 'super-1@futurezar-test.in',
  updatedByUid: 'super-1',
  updatedByEmail: 'super-1@futurezar-test.in',
  createdAt: '2026-12-29T10:00:00Z',
  updatedAt: '2026-12-29T10:00:00Z',
};

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, 'utf8'),
      host: process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] || '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || 8080),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

describe('Stage 3 Careers & Recruitment — Firestore Security Rules', () => {
  it('allows public reads ONLY for Published career_jobs, enforces Admin-only writes, and restricts delete to zero-application Drafts', async () => {
    const anon = testEnv.unauthenticatedContext().firestore();
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const cand = authedDb('cand-1', { role: 'candidate' });
    const hr = authedDb('hr-1', { role: 'hr_executive' });

    // Seed Draft, Published, and Draft-with-applications jobs via admin/bypass
    await assertSucceeds(setDoc(doc(superAdmin, 'career_jobs', 'job-draft'), VALID_DRAFT_JOB));
    await assertSucceeds(
      setDoc(doc(superAdmin, 'career_jobs', 'job-pub'), {
        ...VALID_DRAFT_JOB,
        slug: 'published-role',
        status: 'Published',
        publishedAt: '2026-12-29T10:05:00Z',
      })
    );
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'career_jobs', 'job-draft-with-apps'), {
        ...VALID_DRAFT_JOB,
        slug: 'draft-with-apps',
        status: 'Draft',
        applicationCount: 3,
      });
    });

    // Public can get Published job & query Published jobs, but CANNOT read Drafts
    await assertSucceeds(getDoc(doc(anon, 'career_jobs', 'job-pub')));
    await assertSucceeds(
      getDocs(query(collection(anon, 'career_jobs'), where('status', '==', 'Published')))
    );
    await assertFails(getDoc(doc(anon, 'career_jobs', 'job-draft')));
    await assertFails(getDocs(collection(anon, 'career_jobs')));

    // Non-admins (anon, candidate, HR staff) CANNOT create, update, or delete jobs
    await assertFails(setDoc(doc(anon, 'career_jobs', 'job-anon'), VALID_DRAFT_JOB));
    await assertFails(setDoc(doc(cand, 'career_jobs', 'job-cand'), VALID_DRAFT_JOB));
    await assertFails(setDoc(doc(hr, 'career_jobs', 'job-hr'), VALID_DRAFT_JOB));
    await assertFails(updateDoc(doc(cand, 'career_jobs', 'job-pub'), { status: 'Closed' }));
    await assertFails(deleteDoc(doc(cand, 'career_jobs', 'job-draft')));

    // Admin CANNOT delete Published job or Draft job with submitted applications
    await assertFails(deleteDoc(doc(superAdmin, 'career_jobs', 'job-pub')));
    await assertFails(deleteDoc(doc(superAdmin, 'career_jobs', 'job-draft-with-apps')));

    // Admin CAN delete empty Draft job with 0 applications
    await assertSucceeds(deleteDoc(doc(superAdmin, 'career_jobs', 'job-draft')));
  });

  it('locks career_applications reads strictly to Admin/Super Admin and blocks all direct client writes', async () => {
    const anon = testEnv.unauthenticatedContext().firestore();
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const cand = authedDb('cand-1', { role: 'candidate' });
    const vendor = authedDb('vend-1', { role: 'vendor' });
    const hr = authedDb('hr-1', { role: 'hr_executive' });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'career_applications', 'app-1'), {
        applicationId: 'app-1',
        applicationRef: 'FZ-CAR-001',
        jobId: 'job-pub',
        fullName: 'Priya Nair',
        email: 'priya@example.com',
        status: 'Submitted',
        internalNotes: [{ id: 'n1', text: 'Private HR note' }],
      });
    });

    // Only Admin/Super Admin can read career_applications
    await assertSucceeds(getDoc(doc(superAdmin, 'career_applications', 'app-1')));
    await assertFails(getDoc(doc(anon, 'career_applications', 'app-1')));
    await assertFails(getDoc(doc(cand, 'career_applications', 'app-1')));
    await assertFails(getDoc(doc(vendor, 'career_applications', 'app-1')));
    await assertFails(getDoc(doc(hr, 'career_applications', 'app-1')));

    // Direct client create/update/delete denied for ALL roles (Worker Service Account only!)
    await assertFails(setDoc(doc(anon, 'career_applications', 'app-fake'), { jobId: 'job-pub' }));
    await assertFails(setDoc(doc(cand, 'career_applications', 'app-fake'), { jobId: 'job-pub' }));
    await assertFails(updateDoc(doc(superAdmin, 'career_applications', 'app-1'), { status: 'Selected' }));
    await assertFails(deleteDoc(doc(superAdmin, 'career_applications', 'app-1')));
  });

  it('denies ALL client access to OTPs, resume upload sessions, locks, and enforces immutable audit logs', async () => {
    const anon = testEnv.unauthenticatedContext().firestore();
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const cand = authedDb('cand-1', { role: 'candidate' });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'career_application_otps', 'otp-1'), { otpHash: 'abc' });
      await setDoc(doc(ctx.firestore(), 'career_resume_upload_sessions', 'res-1'), { objectKey: 'careers/resumes/j/x.pdf' });
      await setDoc(doc(ctx.firestore(), 'career_application_locks', 'lock-1'), { jobId: 'job-pub' });
      await setDoc(doc(ctx.firestore(), 'career_application_audit_logs', 'log-1'), {
        action: 'RESUME_DOWNLOAD_URL_ISSUED',
        actorUid: 'super-1',
      });
    });

    // Zero client read/write on OTPs, upload sessions, and duplicate locks — even for Super Admin!
    for (const colName of ['career_application_otps', 'career_resume_upload_sessions', 'career_application_locks']) {
      await assertFails(getDoc(doc(anon, colName, colName === 'career_application_otps' ? 'otp-1' : colName === 'career_resume_upload_sessions' ? 'res-1' : 'lock-1')));
      await assertFails(getDoc(doc(superAdmin, colName, colName === 'career_application_otps' ? 'otp-1' : colName === 'career_resume_upload_sessions' ? 'res-1' : 'lock-1')));
      await assertFails(setDoc(doc(superAdmin, colName, 'new-doc'), { test: true }));
    }

    // Audit logs: Admin/Super Admin read-only, immutable (zero client writes), denied to non-admins
    await assertSucceeds(getDoc(doc(superAdmin, 'career_application_audit_logs', 'log-1')));
    await assertFails(getDoc(doc(cand, 'career_application_audit_logs', 'log-1')));
    await assertFails(getDoc(doc(anon, 'career_application_audit_logs', 'log-1')));
    await assertFails(setDoc(doc(superAdmin, 'career_application_audit_logs', 'log-2'), { action: 'FAKE' }));
    await assertFails(deleteDoc(doc(superAdmin, 'career_application_audit_logs', 'log-1')));
  });
});
