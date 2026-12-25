import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, { role = undefined, email = `${uid}@futurezar-test.in`, emailVerified = true } = {}) {
  const claims = {
    email,
    email_verified: emailVerified,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
}

function buildValidProject(actorUid, ownershipType = 'FUTUREZAR_OWNED_DATASET') {
  return {
    name: ownershipType === 'FUTUREZAR_OWNED_DATASET' ? 'FutureZar Kitchen Dataset v1' : 'Confidential Client Retail Audit',
    description: 'Structured video capture dataset for embodied AI.',
    category: 'Household Activities',
    language: 'Hindi',
    instructions: 'Record 1080p landscape video with clear daylight.',
    ownershipType,
    ownerName: ownershipType === 'FUTUREZAR_OWNED_DATASET' ? 'FutureZar Ops' : 'Secret Client Lead',
    ownerOrganization: ownershipType === 'FUTUREZAR_OWNED_DATASET' ? 'FutureZar Technologies' : 'Confidential Robotics Inc',
    ownerEmail: ownershipType === 'FUTUREZAR_OWNED_DATASET' ? 'ops@futurezar.ai' : 'secret@client.com',
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 60,
      maxDurationSec: 600,
      notes: 'No PII in frame.',
    },
    deadline: '2027-02-28',
    status: 'ACTIVE',
    createdByUid: actorUid,
    createdByEmail: `${actorUid}@futurezar-test.in`,
    updatedByUid: actorUid,
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
  };
}

function buildValidTask(actorUid, projectId, ownershipType = 'FUTUREZAR_OWNED_DATASET') {
  return {
    projectId,
    projectName: 'FutureZar Kitchen Dataset v1',
    projectCategory: 'Household Activities',
    ownershipType,
    title: 'Utensil Sorting POV 15m',
    instructions: 'Sort kitchen utensils naturally for 15 minutes.',
    language: 'Hindi',
    expectedDurationMinutes: 15,
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 60,
      maxDurationSec: 600,
      notes: '',
    },
    deadline: '2027-02-15',
    status: 'ACTIVE',
    createdByUid: actorUid,
    createdByEmail: `${actorUid}@futurezar-test.in`,
    updatedByUid: actorUid,
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
  };
}

function buildValidAssignment(actorUid, projectId, taskId, candidateUid, ownershipType = 'FUTUREZAR_OWNED_DATASET') {
  return {
    projectId,
    projectName: 'FutureZar Kitchen Dataset v1',
    projectCategory: 'Household Activities',
    ownershipType,
    taskId,
    taskTitle: 'Utensil Sorting POV 15m',
    taskInstructions: 'Sort kitchen utensils naturally for 15 minutes.',
    language: 'Hindi',
    expectedDurationMinutes: 15,
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 60,
      maxDurationSec: 600,
      notes: '',
    },
    deadline: '2027-02-15',
    candidateUid,
    candidateId: 'FZ-CAN-001',
    candidateName: 'Aarav Kulkarni',
    candidateEmail: `${candidateUid}@futurezar-test.in`,
    status: 'Assigned',
    qcStatus: 'NOT_SUBMITTED',
    approvalStatus: 'Pending',
    adminNotes: '',
    candidateNotes: '',
    assignedByUid: actorUid,
    assignedByEmail: `${actorUid}@futurezar-test.in`,
    assignedAt: '2026-12-24',
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
  };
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

describe('FutureZar Phase 2 — Dataset Projects, Tasks & Assignments Security Rules', () => {
  it('allows Admin/Super Admin to manage projects, tasks & assignments while blocking unauthorized roles and protecting sensitive client data', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const admin = authedDb('admin-1', { role: 'admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const candB = authedDb('cand-b', { role: 'candidate' });
    const vendor = authedDb('vend-1', { role: 'vendor' });
    const corporate = authedDb('corp-1', { role: 'corporate' });

    // 1. Non-admin roles CANNOT create projects
    await assertFails(
      setDoc(doc(candA, 'dataset_projects', 'proj-bad'), buildValidProject('cand-a'))
    );
    await assertFails(
      setDoc(doc(vendor, 'dataset_projects', 'proj-bad'), buildValidProject('vend-1'))
    );
    await assertFails(
      setDoc(doc(corporate, 'dataset_projects', 'proj-bad'), buildValidProject('corp-1'))
    );

    // 2. Super Admin creates FUTUREZAR_OWNED_DATASET & Admin creates CLIENT_PROJECT
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_projects', 'proj-fz-1'), buildValidProject('super-1', 'FUTUREZAR_OWNED_DATASET'))
    );
    await assertSucceeds(
      setDoc(doc(admin, 'dataset_projects', 'proj-cli-1'), buildValidProject('admin-1', 'CLIENT_PROJECT'))
    );

    // 3. Candidates, Vendors, and Corporate users CANNOT read dataset_projects (sensitive client owner data isolated!)
    await assertFails(getDoc(doc(candA, 'dataset_projects', 'proj-fz-1')));
    await assertFails(getDoc(doc(candA, 'dataset_projects', 'proj-cli-1')));
    await assertFails(getDoc(doc(vendor, 'dataset_projects', 'proj-cli-1')));
    await assertFails(getDoc(doc(corporate, 'dataset_projects', 'proj-cli-1')));

    // 4. Projects can be paused/closed by Admin/Super Admin, NEVER hard-deleted
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_projects', 'proj-fz-1'), { status: 'PAUSED', updatedAt: '2026-12-25' })
    );
    await assertFails(deleteDoc(doc(superAdmin, 'dataset_projects', 'proj-fz-1')));

    // 5. Admin creates a task under proj-fz-1; candidate cannot create or read unassigned task
    await assertFails(
      setDoc(doc(candA, 'dataset_tasks', 'task-bad'), buildValidTask('cand-a', 'proj-fz-1'))
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_tasks', 'task-1'), buildValidTask('super-1', 'proj-fz-1'))
    );
    await assertFails(getDoc(doc(candA, 'dataset_tasks', 'task-1')));
    await assertFails(getDoc(doc(candB, 'dataset_tasks', 'task-1')));
    await assertFails(deleteDoc(doc(superAdmin, 'dataset_tasks', 'task-1')));

    // 6. Assignment with non-deterministic ID or leaked client ownerEmail MUST fail
    await assertFails(
      setDoc(
        doc(superAdmin, 'dataset_task_assignments', 'random-id-123'),
        buildValidAssignment('super-1', 'proj-fz-1', 'task-1', 'cand-a')
      )
    );
    await assertFails(
      setDoc(doc(superAdmin, 'dataset_task_assignments', 'task-1_cand-a'), {
        ...buildValidAssignment('super-1', 'proj-fz-1', 'task-1', 'cand-a'),
        ownerEmail: 'secret@client.com',
      })
    );

    // 7. Legitimate deterministic assignment succeeds; ONLY Candidate A can read their assignment & task
    await assertSucceeds(
      setDoc(
        doc(superAdmin, 'dataset_task_assignments', 'task-1_cand-a'),
        buildValidAssignment('super-1', 'proj-fz-1', 'task-1', 'cand-a')
      )
    );
    await assertSucceeds(getDoc(doc(candA, 'dataset_task_assignments', 'task-1_cand-a')));
    await assertSucceeds(getDoc(doc(candA, 'dataset_tasks', 'task-1')));

    // Unrelated Candidate B is strictly denied both assignment and task!
    await assertFails(getDoc(doc(candB, 'dataset_task_assignments', 'task-1_cand-a')));
    await assertFails(getDoc(doc(candB, 'dataset_tasks', 'task-1')));
  });

  it('restricts candidate assignment updates strictly to In Progress and blocks ownership, QC, or approval tampering', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });

    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_projects', 'proj-fz-2'), buildValidProject('super-1', 'FUTUREZAR_OWNED_DATASET'))
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_tasks', 'task-2'), buildValidTask('super-1', 'proj-fz-2'))
    );
    await assertSucceeds(
      setDoc(
        doc(superAdmin, 'dataset_task_assignments', 'task-2_cand-a'),
        buildValidAssignment('super-1', 'proj-fz-2', 'task-2', 'cand-a')
      )
    );

    // Candidate A CANNOT tamper with ownershipType, qcStatus, approvalStatus, or self-mark Completed/Submitted
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        ownershipType: 'CLIENT_PROJECT',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        qcStatus: 'APPROVED',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        approvalStatus: 'Approved',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        status: 'Completed',
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        status: 'Submitted',
        updatedAt: '2026-12-25',
      })
    );

    // Candidate A CAN move Assigned -> In Progress with candidateNotes
    await assertSucceeds(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        status: 'In Progress',
        candidateNotes: 'Started recording in morning daylight.',
        startedAt: '2026-12-25',
        updatedAt: '2026-12-25',
      })
    );

    // Super Admin CAN transition status to Submitted / Completed and unassign cleanly
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', 'task-2_cand-a'), {
        status: 'Submitted',
        updatedAt: '2026-12-25',
      })
    );
    // Once Submitted, Candidate A can no longer revert back to In Progress
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a'), {
        status: 'In Progress',
        candidateNotes: 'Trying to overwrite submitted',
        startedAt: '2026-12-25',
        updatedAt: '2026-12-25',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', 'task-2_cand-a'), {
        status: 'Completed',
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(deleteDoc(doc(candA, 'dataset_task_assignments', 'task-2_cand-a')));
    await assertSucceeds(deleteDoc(doc(superAdmin, 'dataset_task_assignments', 'task-2_cand-a')));
  });

  it('allows exact CandidateRecordingTasksPage list queries (with or without candidate custom claim, empty or populated) and Super Admin addDoc project creation', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candNoClaim = authedDb('cand-spark-1'); // Spark self-registered candidate has tokenRole() == null
    const candWithClaim = authedDb('cand-claim-1', { role: 'candidate' });

    // 1. Exact CandidateRecordingTasksPage list query on EMPTY collection (both no-claim Spark candidate & claimed candidate)
    await assertSucceeds(
      getDocs(
        query(
          collection(candNoClaim, 'dataset_task_assignments'),
          where('candidateUid', '==', 'cand-spark-1'),
          limit(150)
        )
      )
    );
    await assertSucceeds(
      getDocs(
        query(
          collection(candWithClaim, 'dataset_task_assignments'),
          where('candidateUid', '==', 'cand-claim-1'),
          limit(150)
        )
      )
    );

    // 2. Unscoped list query (missing candidateUid == uid filter) MUST still fail for candidates
    await assertFails(
      getDocs(query(collection(candNoClaim, 'dataset_task_assignments'), limit(10)))
    );
    await assertFails(
      getDocs(
        query(
          collection(candNoClaim, 'dataset_task_assignments'),
          where('candidateUid', '==', 'cand-claim-1'),
          limit(10)
        )
      )
    );

    // 3. Exact Super Admin createDatasetProject addDoc payload + task + assignment
    const projRef = await assertSucceeds(
      addDoc(collection(superAdmin, 'dataset_projects'), buildValidProject('super-1', 'FUTUREZAR_OWNED_DATASET'))
    );
    const taskRef = await assertSucceeds(
      addDoc(collection(superAdmin, 'dataset_tasks'), buildValidTask('super-1', projRef.id, 'FUTUREZAR_OWNED_DATASET'))
    );
    await assertSucceeds(
      setDoc(
        doc(superAdmin, 'dataset_task_assignments', `${taskRef.id}_cand-spark-1`),
        buildValidAssignment('super-1', projRef.id, taskRef.id, 'cand-spark-1', 'FUTUREZAR_OWNED_DATASET')
      )
    );

    // 4. Exact CandidateRecordingTasksPage list query on POPULATED collection
    await assertSucceeds(
      getDocs(
        query(
          collection(candNoClaim, 'dataset_task_assignments'),
          where('candidateUid', '==', 'cand-spark-1'),
          limit(150)
        )
      )
    );

    // 5. Candidate reading own non-existent dataset_video_submissions doc (CandidateTaskRecorderPage pre-submission check)
    await assertSucceeds(
      getDoc(doc(candNoClaim, 'dataset_video_submissions', `${taskRef.id}_cand-spark-1`))
    );
    // Unrelated candidate MUST still be denied probing another candidate's non-existent submission (zero enumeration)
    await assertFails(
      getDoc(doc(candWithClaim, 'dataset_video_submissions', `${taskRef.id}_cand-spark-1`))
    );
  });

  it('enforces Super Admin-only CRUD on system_config/recording_restriction_presets and Admin-only restrictionOverrides while blocking candidate & QC-staff tampering and preserving legacy & locked records', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const admin = authedDb('admin-1', { role: 'admin' });
    const qcStaff = authedDb('qc-staff-1', { role: 'staff' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const candSpark = authedDb('cand-spark-no-claim');
    const vendor = authedDb('vend-1', { role: 'vendor' });
    const corporate = authedDb('corp-1', { role: 'corporate' });
    const unauth = testEnv.unauthenticatedContext().firestore();

    // Seed active QC staff permission doc
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'staff_members', 'qc-staff-1'), {
        uid: 'qc-staff-1',
        role: 'staff',
        status: 'ACTIVE',
        permissions: ['qc.review'],
      });
    });

    const presetRef = (dbCtx) => doc(dbCtx, 'system_config', 'recording_restriction_presets');
    const presetPayload = {
      presets: [
        {
          id: 'preset-testing-bypass',
          name: 'Testing / Bypass Resolution',
          enabled: true,
          enforceResolutionCheck: false,
          enforceAudioCheck: false,
          enforceOrientationCheck: false,
          bypassDeviceCompatibilityGate: false,
        },
      ],
      updatedByUid: 'super-1',
      updatedAt: '2026-12-25',
    };

    // 1. Non-Super-Admin roles CANNOT create system_config/recording_restriction_presets
    await assertFails(setDoc(presetRef(unauth), presetPayload));
    await assertFails(setDoc(presetRef(candA), presetPayload));
    await assertFails(setDoc(presetRef(candSpark), presetPayload));
    await assertFails(setDoc(presetRef(vendor), presetPayload));
    await assertFails(setDoc(presetRef(corporate), presetPayload));
    await assertFails(setDoc(presetRef(qcStaff), presetPayload));
    await assertFails(setDoc(presetRef(admin), presetPayload));

    // 2. Super Admin CAN create, read, update, and delete system_config/recording_restriction_presets
    await assertSucceeds(setDoc(presetRef(superAdmin), presetPayload));
    await assertSucceeds(getDoc(presetRef(superAdmin)));
    await assertSucceeds(
      updateDoc(presetRef(superAdmin), {
        presets: [{ ...presetPayload.presets[0], enabled: false }],
        updatedAt: '2026-12-25T12:00:00Z',
      })
    );

    // 3. Non-Super-Admin roles CANNOT read, update, or delete system_config/recording_restriction_presets
    for (const ctxDb of [unauth, candA, candSpark, vendor, corporate, qcStaff, admin]) {
      await assertFails(getDoc(presetRef(ctxDb)));
      await assertFails(updateDoc(presetRef(ctxDb), { presets: [] }));
      await assertFails(deleteDoc(presetRef(ctxDb)));
    }

    // Super Admin CAN delete the presets config doc and recreate it cleanly
    await assertSucceeds(deleteDoc(presetRef(superAdmin)));
    await assertSucceeds(setDoc(presetRef(superAdmin), presetPayload));

    // 4. Existing assignment (including legacy assignment missing restriction fields & ownershipType):
    //    Super Admin CAN save, edit, toggle, and delete restrictionOverrides
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_projects', 'proj-pol-1'), buildValidProject('super-1', 'FUTUREZAR_OWNED_DATASET'))
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_tasks', 'task-pol-1'), buildValidTask('super-1', 'proj-pol-1'))
    );
    const assignId = 'task-pol-1_cand-a';
    await assertSucceeds(
      setDoc(
        doc(superAdmin, 'dataset_task_assignments', assignId),
        buildValidAssignment('super-1', 'proj-pol-1', 'task-pol-1', 'cand-a')
      )
    );

    // Save override
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        restrictionOverrides: {
          enabled: true,
          presetId: 'preset-testing-bypass',
          presetName: 'Testing / Bypass Resolution',
          enforceResolutionCheck: false,
          enforceAudioCheck: true,
          enforceOrientationCheck: false,
          bypassDeviceCompatibilityGate: false,
          notes: 'Bypass 1080p for laptop webcam QA',
        },
        updatedByUid: 'super-1',
        updatedAt: '2026-12-25',
      })
    );
    // Edit override
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        restrictionOverrides: {
          enabled: true,
          presetId: 'preset-full-qa-bypass',
          presetName: 'Quick QA Test Mode',
          enforceResolutionCheck: false,
          enforceAudioCheck: false,
          enforceOrientationCheck: false,
          bypassDeviceCompatibilityGate: true,
          notes: 'Updated QA policy',
        },
        updatedByUid: 'super-1',
        updatedAt: '2026-12-25',
      })
    );
    // Toggle override enabled -> false
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        'restrictionOverrides.enabled': false,
        updatedAt: '2026-12-25',
      })
    );
    // Delete override via null AND via deleteField()
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        restrictionOverrides: null,
        updatedAt: '2026-12-25',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        restrictionOverrides: deleteField(),
        updatedAt: '2026-12-25',
      })
    );

    // 5. Candidate & QC-review staff CANNOT create, modify, toggle, or delete restrictionOverrides or restrictionPolicy
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', assignId), {
        status: 'In Progress',
        restrictionOverrides: {
          enabled: true,
          enforceResolutionCheck: false,
          bypassDeviceCompatibilityGate: true,
        },
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', assignId), {
        restrictionPolicy: { enabled: true, bypassDeviceCompatibilityGate: true },
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_tasks', 'task-pol-1'), {
        restrictionPolicy: { enabled: true, enforceResolutionCheck: false },
      })
    );
    await assertFails(
      updateDoc(doc(qcStaff, 'dataset_task_assignments', assignId), {
        restrictionOverrides: { enabled: true, bypassDeviceCompatibilityGate: true },
        updatedAt: '2026-12-25',
      })
    );

    // 6. Legacy assignment document missing restrictionPolicy, restrictionOverrides, and ownershipType still works cleanly
    const legacyId = 'task-legacy_cand-a';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dataset_task_assignments', legacyId), {
        projectId: 'proj-legacy',
        taskId: 'task-legacy',
        candidateUid: 'cand-a',
        taskTitle: 'Legacy Recording Task',
        status: 'Assigned',
        createdAt: '2025-11-01',
      });
    });
    await assertSucceeds(getDoc(doc(candA, 'dataset_task_assignments', legacyId)));
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', legacyId), {
        restrictionOverrides: { enabled: true, enforceResolutionCheck: false },
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', legacyId), {
        restrictionOverrides: null,
        updatedAt: '2026-12-25',
      })
    );

    // 7. Even when Admin sets bypassDeviceCompatibilityGate: true, Submitted/Completed locks & duration rules remain enforced!
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        requiredDurationSeconds: 300,
        restrictionOverrides: {
          enabled: true,
          enforceResolutionCheck: false,
          enforceAudioCheck: false,
          bypassDeviceCompatibilityGate: true,
        },
        updatedAt: '2026-12-25',
      })
    );
    // Short submission (60s < 300s) is STILL blocked by Firestore rules despite device gate bypass
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', assignId), {
        assignmentId: assignId,
        projectId: 'proj-pol-1',
        projectName: 'FutureZar Kitchen Dataset v1',
        taskId: 'task-pol-1',
        taskTitle: 'Utensil Sorting POV 15m',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        language: 'Hindi',
        candidateUid: 'cand-a',
        candidateId: 'FZ-CAN-001',
        candidateName: 'Aarav Kulkarni',
        candidateEmail: 'cand-a@futurezar-test.in',
        storageProvider: 'backblaze_b2',
        storageBucket: 'futurezar-private-datasets',
        storageObjectKey: `datasets/FUTUREZAR_OWNED_DATASET/proj-pol-1/task-pol-1/cand-a/${assignId}.mp4`,
        storageEtag: 'etag-1',
        storageStatus: 'UPLOADED',
        mimeType: 'video/mp4',
        codec: 'avc1',
        fileExtension: 'mp4',
        fileSizeBytes: 2_000_000,
        durationSec: 60,
        width: 1280,
        height: 720,
        hasAudio: false,
        cameraFacingMode: 'environment',
        recordedAtClientIso: '2026-12-25T10:00:00Z',
        candidateNotes: '',
        qcStatus: 'PENDING_QC',
        approvalStatus: 'Pending',
        createdAt: '2026-12-25',
        updatedAt: '2026-12-25',
      })
    );
    // Lock assignment to Submitted -> candidate STILL cannot reopen even with bypassDeviceCompatibilityGate: true
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignId), {
        status: 'Submitted',
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', assignId), {
        status: 'In Progress',
        updatedAt: '2026-12-25',
      })
    );
  });
});
