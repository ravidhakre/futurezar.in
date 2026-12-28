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

describe('FutureZar — Candidate Registration Visibility & Root Super Admin Task Creation Rules', () => {
  it('persists newly registered candidate (even before email verification & with mixed-case email) and shows immediately to Root Super Admin', async () => {
    // Unverified newly registered candidate with Spark tokenRole() == null and mixed-case email
    const newCand = authedDb('cand-new-1', {
      email: 'NewUser@Example.IN',
      emailVerified: false,
    });
    const superAdmin = authedDb('root-super-1', { role: 'super_admin' });

    await assertSucceeds(
      setDoc(doc(newCand, 'users', 'cand-new-1'), {
        uid: 'cand-new-1',
        displayName: 'New Candidate',
        email: 'newuser@example.in',
        mobile: '9876543210',
        emailVerified: false,
        createdAt: '2026-12-28',
        updatedAt: '2026-12-28',
      })
    );

    await assertSucceeds(
      setDoc(doc(newCand, 'candidates', 'cand-new-1'), {
        uid: 'cand-new-1',
        fullName: 'New Candidate',
        email: 'newuser@example.in',
        mobile: '9876543210',
        state: 'Rajasthan',
        city: 'Jaipur',
        pinCode: '302001',
        education: 'Graduate',
        workPreference: 'Work From Home / Remote',
        preferredIndustry: 'Household Activities',
        preferredLanguage: 'hi',
        recordingDevice: { deviceType: 'Android', brand: 'Samsung', model: 'A54', customModel: '' },
        termsAccepted: true,
        createdAt: '2026-12-28',
        updatedAt: '2026-12-28',
      })
    );

    // Root Super Admin immediately sees the newly registered candidate in `candidates` listing
    const listSnap = await assertSucceeds(getDocs(collection(superAdmin, 'candidates')));
    if (listSnap.docs.length !== 1 || listSnap.docs[0].id !== 'cand-new-1') {
      throw new Error('Expected newly registered candidate to appear in Super Admin candidates list.');
    }
  });

  it('persists enhanced Contributor registration payload (international phone, Other multi-equipment, Other customIndustry) while blocking privilege escalation', async () => {
    const intlCand = authedDb('cand-intl-1', {
      email: 'global.contributor@example.com',
      emailVerified: false,
    });

    await assertSucceeds(
      setDoc(doc(intlCand, 'candidates', 'cand-intl-1'), {
        uid: 'cand-intl-1',
        fullName: 'Maya Patel',
        email: 'global.contributor@example.com',
        mobile: '+14155552671',
        country: 'United States',
        countryCode: 'US',
        dialCode: '+1',
        nationalMobile: '4155552671',
        mobileE164: '+14155552671',
        state: 'California',
        city: 'San Francisco',
        pinCode: '94107',
        education: 'Graduate (B.A / B.Sc / B.Com / B.Tech)',
        workPreference: 'Work From Home / Remote',
        preferredIndustry: 'Other',
        customIndustry: 'Drone Aerial Mapping',
        preferredLanguage: 'es',
        recordingDevice: {
          deviceCategory: 'Other',
          deviceType: 'Other',
          brand: '',
          model: '',
          customModel: '',
          otherEquipment: ['gopro', 'dslr_mirrorless', 'other_device'],
          customDeviceName: 'Insta360 X4',
        },
        termsAccepted: true,
        createdAt: '2026-12-28',
        updatedAt: '2026-12-28',
      })
    );

    // Candidate can update their own customIndustry & international phone
    await assertSucceeds(
      updateDoc(doc(intlCand, 'candidates', 'cand-intl-1'), {
        country: 'United Kingdom',
        countryCode: 'GB',
        dialCode: '+44',
        nationalMobile: '7911123456',
        mobileE164: '+447911123456',
        mobile: '+447911123456',
        customIndustry: 'Robotics Teleoperation',
        updatedAt: '2026-12-28T13:00:00Z',
      })
    );

    // Candidate is STILL blocked from injecting protected role or approval fields
    await assertFails(
      updateDoc(doc(intlCand, 'candidates', 'cand-intl-1'), {
        role: 'super_admin',
        walletBalance: 99999,
      })
    );
  });

  it('allows Root Super Admin to create, view, edit, activate/deactivate dataset tasks while blocking normal staff and candidates', async () => {
    const superAdmin = authedDb('root-super-1', { role: 'super_admin' });
    const hrStaff = authedDb('hr-staff-1', { role: 'employee' });
    const cand = authedDb('cand-1', { role: 'candidate' });

    await assertSucceeds(
      setDoc(doc(superAdmin, 'staff_profiles', 'hr-staff-1'), {
        uid: 'hr-staff-1',
        status: 'ACTIVE',
        staffRole: 'hr_executive',
        permissions: ['candidates.view_assigned'],
      })
    );

    // 1. Root Super Admin creates parent dataset project
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_projects', 'proj-fz-1'), {
        name: 'Kitchen POV Dataset',
        description: 'Household kitchen activities.',
        category: 'Household Activities',
        language: 'English',
        instructions: 'Record in bright lighting.',
        generalGuidelines: 'Keep phone steady.',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        ownerName: 'FutureZar Dataset Operations',
        ownerOrganization: 'FutureZar Technologies',
        ownerEmail: 'ops@futurezar.ai',
        recordingRequirements: { resolution: '1080p Full HD', qualityProfileId: 'VEGETABLE_CUTTING' },
        deadline: '2027-03-31',
        status: 'ACTIVE',
        createdByUid: 'root-super-1',
        createdByEmail: 'root-super-1@futurezar-test.in',
        updatedByUid: 'root-super-1',
        createdAt: '2026-12-28',
        updatedAt: '2026-12-28',
      })
    );

    const taskPayload = {
      projectId: 'proj-fz-1',
      projectName: 'Kitchen POV Dataset',
      projectCategory: 'Household Activities',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      title: 'Tomato Cutting',
      description: 'Slice fresh tomatoes evenly.',
      instructions: 'Wash and slice tomatoes for 5 minutes.',
      stepByStepInstructions: '1. Wash.\n2. Slice.',
      language: 'English',
      expectedDurationMinutes: 5,
      requiredDurationMinutes: 5,
      requiredDurationSeconds: 300,
      recordingRequirements: {
        resolution: '1080p Full HD',
        orientation: 'Landscape (16:9)',
        videoFormat: 'MP4 (H.264)',
        fps: '30 fps',
        audioRequired: true,
        minDurationSec: 300,
        maxDurationSec: 0,
        qualityProfileId: 'VEGETABLE_CUTTING',
        notes: 'Keep knife visible.',
      },
      restrictionPolicy: {
        enforceResolutionCheck: true,
        enforceAudioCheck: true,
        enforceOrientationCheck: false,
        bypassDeviceCompatibilityGate: false,
      },
      deadline: '2027-03-31',
      status: 'ACTIVE',
      taskVersion: 1,
      createdByUid: 'root-super-1',
      createdByEmail: 'root-super-1@futurezar-test.in',
      updatedByUid: 'root-super-1',
      createdAt: '2026-12-28',
      updatedAt: '2026-12-28',
    };

    // 2. Normal staff & candidates are DENIED creating tasks
    await assertFails(
      setDoc(doc(hrStaff, 'dataset_tasks', 'task-unauth-hr'), {
        ...taskPayload,
        createdByUid: 'hr-staff-1',
      })
    );
    await assertFails(
      setDoc(doc(cand, 'dataset_tasks', 'task-unauth-cand'), {
        ...taskPayload,
        createdByUid: 'cand-1',
      })
    );

    // 3. Root Super Admin creates, reads, edits, and pauses/reactivates the recording task
    await assertSucceeds(setDoc(doc(superAdmin, 'dataset_tasks', 'task-tomato-1'), taskPayload));
    await assertSucceeds(getDoc(doc(superAdmin, 'dataset_tasks', 'task-tomato-1')));
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_tasks', 'task-tomato-1'), {
        instructions: 'Updated tomato cutting instructions.',
        status: 'PAUSED',
        taskVersion: 2,
        updatedByUid: 'root-super-1',
        updatedAt: '2026-12-28T12:00:00Z',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_tasks', 'task-tomato-1'), {
        status: 'ACTIVE',
        updatedByUid: 'root-super-1',
        updatedAt: '2026-12-28T12:05:00Z',
      })
    );

    // 4. Normal staff & candidates are DENIED updating/toggling Super Admin tasks
    await assertFails(
      updateDoc(doc(hrStaff, 'dataset_tasks', 'task-tomato-1'), { status: 'CLOSED' })
    );
    await assertFails(
      updateDoc(doc(cand, 'dataset_tasks', 'task-tomato-1'), { status: 'CLOSED' })
    );
  });
});
