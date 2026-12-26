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
  setDoc,
  updateDoc,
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

describe('FutureZar Multilingual Candidate Portal — Firestore Security Rules', () => {
  it('allows candidates to save & update only their own preferredLanguage and blocks cross-candidate edits', async () => {
    const candA = authedDb('cand-a', { role: 'candidate' });
    const candB = authedDb('cand-b', { role: 'candidate' });

    // Candidate A registers with preferredLanguage: 'hi'
    await assertSucceeds(
      setDoc(doc(candA, 'candidates', 'cand-a'), {
        uid: 'cand-a',
        fullName: 'Asha Devi',
        email: 'cand-a@futurezar-test.in',
        mobile: '9876543210',
        state: 'Maharashtra',
        city: 'Pune',
        pinCode: '411001',
        education: 'Graduate',
        workPreference: 'Work From Home / Remote',
        preferredIndustry: 'Household Activities',
        preferredLanguage: 'hi',
        recordingDevice: { deviceType: 'Android', brand: 'Samsung', model: 'M34', customModel: '' },
        termsAccepted: true,
        createdAt: '2026-12-26',
        updatedAt: '2026-12-26',
      })
    );

    // Candidate A updates preferredLanguage -> 'mr' cleanly
    await assertSucceeds(
      updateDoc(doc(candA, 'candidates', 'cand-a'), {
        preferredLanguage: 'mr',
        updatedAt: '2026-12-26T12:00:00Z',
      })
    );

    // Candidate A CANNOT escalate role while changing preferredLanguage
    await assertFails(
      updateDoc(doc(candA, 'candidates', 'cand-a'), {
        preferredLanguage: 'ta',
        role: 'super_admin',
      })
    );

    // Candidate B CANNOT read or update Candidate A's language preference
    await assertFails(getDoc(doc(candB, 'candidates', 'cand-a')));
    await assertFails(
      updateDoc(doc(candB, 'candidates', 'cand-a'), {
        preferredLanguage: 'bn',
      })
    );
  });

  it('restricts task_translations reads to assigned candidates/admins and blocks candidate/QC writes & English task tampering', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const candB = authedDb('cand-b', { role: 'candidate' });
    const qcStaff = authedDb('qc-1', { role: 'employee' });

    // Seed QC staff profile, project, task (v1), and assignment ONLY for Candidate A
    await assertSucceeds(
      setDoc(doc(superAdmin, 'staff_profiles', 'qc-1'), {
        uid: 'qc-1',
        status: 'ACTIVE',
        staffRole: 'quality_analyst',
        permissions: ['qc.review'],
      })
    );

    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_projects', 'proj-1'), {
        name: 'Household Dataset',
        description: 'Household task collection.',
        category: 'Household Activities',
        language: 'English',
        instructions: 'Keep frame steady.',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        ownerName: 'FutureZar Ops',
        ownerOrganization: 'FutureZar Technologies',
        ownerEmail: 'ops@futurezar.ai',
        recordingRequirements: { resolution: '1080p Full HD' },
        deadline: '2027-03-31',
        status: 'ACTIVE',
        createdByUid: 'super-1',
        createdByEmail: 'super-1@futurezar-test.in',
        updatedByUid: 'super-1',
        createdAt: '2026-12-26',
        updatedAt: '2026-12-26',
      })
    );

    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_tasks', 'task-1'), {
        projectId: 'proj-1',
        projectName: 'Household Dataset',
        projectCategory: 'Household Activities',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        title: 'Vegetable Cutting',
        description: 'Cut fresh vegetables evenly.',
        instructions: 'Wash vegetables properly and cut into equal pieces.',
        stepByStepInstructions: '1. Wash.\n2. Cut.',
        language: 'English',
        expectedDurationMinutes: 5,
        requiredDurationMinutes: 5,
        requiredDurationSeconds: 300,
        recordingRequirements: { resolution: '1080p Full HD', minDurationSec: 300 },
        deadline: '2027-03-31',
        status: 'ACTIVE',
        taskVersion: 1,
        createdByUid: 'super-1',
        createdByEmail: 'super-1@futurezar-test.in',
        updatedByUid: 'super-1',
        createdAt: '2026-12-26',
        updatedAt: '2026-12-26',
      })
    );

    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_task_assignments', 'task-1_cand-a'), {
        projectId: 'proj-1',
        projectName: 'Household Dataset',
        projectCategory: 'Household Activities',
        projectDescription: 'Household task collection.',
        projectInstructions: 'Keep frame steady.',
        generalGuidelines: 'Good lighting.',
        projectStatus: 'ACTIVE',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        taskId: 'task-1',
        taskVersion: 1,
        taskTitle: 'Vegetable Cutting',
        taskDescription: 'Cut fresh vegetables evenly.',
        taskInstructions: 'Wash vegetables properly and cut into equal pieces.',
        stepByStepInstructions: '1. Wash.\n2. Cut.',
        language: 'English',
        expectedDurationMinutes: 5,
        requiredDurationMinutes: 5,
        requiredDurationSeconds: 300,
        recordingRequirements: { resolution: '1080p Full HD', minDurationSec: 300 },
        deadline: '2027-03-31',
        candidateUid: 'cand-a',
        candidateId: 'FZ-CANDA',
        candidateName: 'Asha',
        candidateEmail: 'cand-a@futurezar-test.in',
        status: 'Assigned',
        qcStatus: 'NOT_SUBMITTED',
        approvalStatus: 'Pending',
        adminNotes: '',
        candidateNotes: '',
        assignedByUid: 'super-1',
        assignedByEmail: 'super-1@futurezar-test.in',
        assignedAt: '2026-12-26',
        createdAt: '2026-12-26',
        updatedAt: '2026-12-26',
      })
    );

    const translationId = 'task-1_v1_hi';
    const translationPayload = {
      taskId: 'task-1',
      projectId: 'proj-1',
      taskVersion: 'v1',
      sourceLanguage: 'en',
      targetLanguage: 'hi',
      translatedFields: {
        title: 'सब्ज़ी काटना',
        instructions: 'सब्ज़ियों को अच्छी तरह धोकर बराबर टुकड़ों में काटें।',
      },
      translationProvider: 'google_cloud_translate',
      translationStatus: 'READY',
      createdAt: '2026-12-26',
      updatedAt: '2026-12-26',
    };

    // Candidate A & QC Staff CANNOT create task_translations
    await assertFails(setDoc(doc(candA, 'task_translations', translationId), translationPayload));
    await assertFails(setDoc(doc(qcStaff, 'task_translations', translationId), translationPayload));

    // Super Admin CAN create cached task translation
    await assertSucceeds(setDoc(doc(superAdmin, 'task_translations', translationId), translationPayload));

    // Assigned Candidate A CAN read translation for their assigned task; Candidate B & QC Staff DENIED
    await assertSucceeds(getDoc(doc(candA, 'task_translations', translationId)));
    await assertFails(getDoc(doc(candB, 'task_translations', translationId)));
    await assertFails(getDoc(doc(qcStaff, 'task_translations', translationId)));

    // Candidate A CANNOT list all task_translations or modify/delete cached translations
    await assertFails(getDocs(collection(candA, 'task_translations')));
    await assertFails(
      updateDoc(doc(candA, 'task_translations', translationId), {
        translatedFields: { title: 'Tampered' },
      })
    );
    await assertFails(deleteDoc(doc(candA, 'task_translations', translationId)));

    // Candidate A CANNOT alter the original English dataset_task
    await assertFails(
      updateDoc(doc(candA, 'dataset_tasks', 'task-1'), {
        title: 'Overwritten Task',
      })
    );

    // Super Admin CAN read, list, and delete cached translations
    await assertSucceeds(getDocs(collection(superAdmin, 'task_translations')));
    await assertSucceeds(deleteDoc(doc(superAdmin, 'task_translations', translationId)));
  });
});
