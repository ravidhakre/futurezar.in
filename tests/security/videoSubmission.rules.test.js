import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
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

async function seedAssignment({
  projectId = 'proj-fz-1',
  taskId = 'task-1',
  candidateUid = 'cand-a',
  status = 'In Progress',
  ownershipType = 'FUTUREZAR_OWNED_DATASET',
} = {}) {
  const superAdmin = authedDb('super-1', { role: 'super_admin' });
  const assignmentId = `${taskId}_${candidateUid}`;

  await setDoc(doc(superAdmin, 'dataset_projects', projectId), {
    name: 'FutureZar Kitchen POV Dataset',
    description: 'High quality kitchen video capture.',
    category: 'Household Activities',
    language: 'Hindi',
    instructions: 'Record in clear daylight.',
    ownershipType,
    ownerName: 'FutureZar Ops',
    ownerOrganization: 'FutureZar Technologies',
    ownerEmail: 'ops@futurezar.ai',
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 30,
      maxDurationSec: 300,
      notes: '',
    },
    deadline: '2027-03-31',
    status: 'ACTIVE',
    createdByUid: 'super-1',
    createdByEmail: 'super-1@futurezar-test.in',
    updatedByUid: 'super-1',
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
  });

  await setDoc(doc(superAdmin, 'dataset_tasks', taskId), {
    projectId,
    projectName: 'FutureZar Kitchen POV Dataset',
    projectCategory: 'Household Activities',
    ownershipType,
    title: 'Utensil Sorting 5m',
    instructions: 'Sort utensils cleanly with voice description.',
    language: 'Hindi',
    expectedDurationMinutes: 5,
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 30,
      maxDurationSec: 300,
      notes: '',
    },
    deadline: '2027-03-15',
    status: 'ACTIVE',
    createdByUid: 'super-1',
    createdByEmail: 'super-1@futurezar-test.in',
    updatedByUid: 'super-1',
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
  });

  await setDoc(doc(superAdmin, 'dataset_task_assignments', assignmentId), {
    projectId,
    projectName: 'FutureZar Kitchen POV Dataset',
    projectCategory: 'Household Activities',
    ownershipType,
    taskId,
    taskTitle: 'Utensil Sorting 5m',
    taskInstructions: 'Sort utensils cleanly with voice description.',
    language: 'Hindi',
    expectedDurationMinutes: 5,
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 30,
      maxDurationSec: 300,
      notes: '',
    },
    deadline: '2027-03-15',
    candidateUid,
    candidateId: 'FZ-CAN-001',
    candidateName: 'Aarav Kulkarni',
    candidateEmail: `${candidateUid}@futurezar-test.in`,
    status: 'Assigned',
    qcStatus: 'NOT_SUBMITTED',
    approvalStatus: 'Pending',
    adminNotes: '',
    candidateNotes: '',
    assignedByUid: 'super-1',
    assignedByEmail: 'super-1@futurezar-test.in',
    assignedAt: '2026-12-24',
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
  });

  if (status !== 'Assigned') {
    await updateDoc(doc(superAdmin, 'dataset_task_assignments', assignmentId), {
      status,
      updatedAt: '2026-12-24',
    });
  }

  return assignmentId;
}

function buildValidSubmissionMetadata({
  projectId = 'proj-fz-1',
  taskId = 'task-1',
  candidateUid = 'cand-a',
  ownershipType = 'FUTUREZAR_OWNED_DATASET',
  durationSec = 90,
  storageObjectKey = '',
} = {}) {
  const assignmentId = `${taskId}_${candidateUid}`;
  return {
    assignmentId,
    projectId,
    projectName: 'FutureZar Kitchen POV Dataset',
    taskId,
    taskTitle: 'Utensil Sorting 5m',
    ownershipType,
    language: 'Hindi',
    candidateUid,
    candidateId: 'FZ-CAN-001',
    candidateName: 'Aarav Kulkarni',
    candidateEmail: `${candidateUid}@futurezar-test.in`,
    storageProvider: 'backblaze_b2',
    storageBucket: 'futurezar-private-datasets',
    storageObjectKey:
      storageObjectKey ||
      `datasets/${ownershipType}/${projectId}/${taskId}/${candidateUid}/${assignmentId}.webm`,
    storageEtag: 'etag-abc123',
    storageStatus: 'UPLOADED',
    mimeType: 'video/webm;codecs=vp9,opus',
    codec: 'vp9,opus',
    fileExtension: 'webm',
    fileSizeBytes: 5242880,
    durationSec,
    width: 1920,
    height: 1080,
    hasAudio: true,
    cameraFacingMode: 'environment',
    recordedAtClientIso: '2026-12-24T15:10:00.000Z',
    candidateNotes: 'Clear indoor daylight.',
    qcStatus: 'PENDING_QC',
    approvalStatus: 'Pending',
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

describe('FutureZar Phase 3 — Dataset Video Submission Metadata Security Rules', () => {
  it('allows assigned candidate to submit metadata atomically, enforces isolation, and blocks duplicates & QC tampering', async () => {
    const assignmentId = await seedAssignment({ candidateUid: 'cand-a', status: 'In Progress' });
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const candB = authedDb('cand-b', { role: 'candidate' });
    const vendor = authedDb('vend-1', { role: 'vendor' });
    const corporate = authedDb('corp-1', { role: 'corporate' });

    // 1. Unrelated candidate, vendor, and corporate CANNOT create submission for Candidate A's task
    await assertFails(
      setDoc(doc(candB, 'dataset_video_submissions', assignmentId), buildValidSubmissionMetadata({ candidateUid: 'cand-b' }))
    );
    await assertFails(
      setDoc(doc(vendor, 'dataset_video_submissions', assignmentId), buildValidSubmissionMetadata({ candidateUid: 'vend-1' }))
    );
    await assertFails(
      setDoc(doc(corporate, 'dataset_video_submissions', assignmentId), buildValidSubmissionMetadata({ candidateUid: 'corp-1' }))
    );

    // 2. Candidate A CANNOT inject binary data, inline data:/blob: URLs, or pre-approved QC/approval fields
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', assignmentId), {
        ...buildValidSubmissionMetadata(),
        videoData: 'BASE64_BINARY_BLOCKED',
      })
    );
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', assignmentId), {
        ...buildValidSubmissionMetadata(),
        storageObjectKey: 'data:video/webm;base64,AAAA',
      })
    );
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', assignmentId), {
        ...buildValidSubmissionMetadata(),
        qcStatus: 'APPROVED',
      })
    );
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', assignmentId), {
        ...buildValidSubmissionMetadata(),
        approvalStatus: 'Approved',
      })
    );
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', 'random-id-override'), buildValidSubmissionMetadata())
    );

    // 3. Candidate A CAN atomically write valid metadata submission + transition assignment -> Submitted
    const batch = writeBatch(candA);
    batch.set(doc(candA, 'dataset_video_submissions', assignmentId), buildValidSubmissionMetadata());
    batch.update(doc(candA, 'dataset_task_assignments', assignmentId), {
      status: 'Submitted',
      candidateNotes: 'Clear indoor daylight.',
      latestSubmissionId: assignmentId,
      submittedAt: '2026-12-24',
      updatedAt: '2026-12-24',
    });
    await assertSucceeds(batch.commit());

    // 4. Candidate A & Super Admin CAN read the submission; Candidate B, Vendor, Corporate CANNOT
    await assertSucceeds(getDoc(doc(candA, 'dataset_video_submissions', assignmentId)));
    await assertSucceeds(getDoc(doc(superAdmin, 'dataset_video_submissions', assignmentId)));
    await assertFails(getDoc(doc(candB, 'dataset_video_submissions', assignmentId)));
    await assertFails(getDoc(doc(vendor, 'dataset_video_submissions', assignmentId)));
    await assertFails(getDoc(doc(corporate, 'dataset_video_submissions', assignmentId)));

    // 5. Duplicate submission / overwrite / QC tamper / delete by Candidate A are ALL strictly blocked
    await assertFails(
      setDoc(doc(candA, 'dataset_video_submissions', assignmentId), buildValidSubmissionMetadata())
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_video_submissions', assignmentId), {
        qcStatus: 'APPROVED',
        approvalStatus: 'Approved',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_video_submissions', assignmentId), {
        candidateNotes: 'Trying to modify after submit',
      })
    );
    await assertFails(deleteDoc(doc(candA, 'dataset_video_submissions', assignmentId)));

    // 6. Super Admin CAN update QC/approval fields while immutable ownership/storage keys remain protected
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_video_submissions', assignmentId), {
        qcStatus: 'APPROVED',
        approvalStatus: 'Approved',
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(superAdmin, 'dataset_video_submissions', assignmentId), {
        storageObjectKey: 'datasets/tampered/key.mp4',
      })
    );
  });

  it('blocks submissions for unassigned tasks or already Completed assignments', async () => {
    const completedId = await seedAssignment({
      taskId: 'task-done',
      candidateUid: 'cand-a',
      status: 'Completed',
    });
    const candA = authedDb('cand-a', { role: 'candidate' });

    // Already Completed assignment cannot accept a new video submission
    await assertFails(
      setDoc(
        doc(candA, 'dataset_video_submissions', completedId),
        buildValidSubmissionMetadata({ taskId: 'task-done', candidateUid: 'cand-a' })
      )
    );

    // Non-existent / unassigned task cannot accept a submission
    await assertFails(
      setDoc(
        doc(candA, 'dataset_video_submissions', 'task-unassigned_cand-a'),
        buildValidSubmissionMetadata({ taskId: 'task-unassigned', candidateUid: 'cand-a' })
      )
    );
  });

  it('enforces requiredDurationSeconds, candidate-scoped B2 key, Submitted lock, and blocks direct Revision Requested -> Submitted bypass', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const assignmentId = await seedAssignment({
      projectId: 'proj-sec',
      taskId: 'task-sec',
      candidateUid: 'cand-a',
      status: 'In Progress',
    });

    // Configure 5-minute (300s) required duration on the assignment
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignmentId), {
        requiredDurationSeconds: 300,
        updatedAt: '2026-12-25',
      })
    );

    // 1. Short video (120s < 300s) MUST fail in Firestore rules
    await assertFails(
      setDoc(
        doc(candA, 'dataset_video_submissions', assignmentId),
        buildValidSubmissionMetadata({
          projectId: 'proj-sec',
          taskId: 'task-sec',
          candidateUid: 'cand-a',
          durationSec: 120,
          storageObjectKey: `datasets/FUTUREZAR_OWNED_DATASET/proj-sec/task-sec/cand-a/${assignmentId}.mp4`,
        })
      )
    );

    // 2. Foreign B2 object key (referencing cand-b) MUST fail in Firestore rules
    await assertFails(
      setDoc(
        doc(candA, 'dataset_video_submissions', assignmentId),
        buildValidSubmissionMetadata({
          projectId: 'proj-sec',
          taskId: 'task-sec',
          candidateUid: 'cand-a',
          durationSec: 305,
          storageObjectKey: `datasets/FUTUREZAR_OWNED_DATASET/proj-sec/task-sec/cand-b/stolen.mp4`,
        })
      )
    );

    // 3. Valid 305s submission with own B2 key succeeds atomically
    const batch = writeBatch(candA);
    batch.set(
      doc(candA, 'dataset_video_submissions', assignmentId),
      buildValidSubmissionMetadata({
        projectId: 'proj-sec',
        taskId: 'task-sec',
        candidateUid: 'cand-a',
        durationSec: 305,
        storageObjectKey: `datasets/FUTUREZAR_OWNED_DATASET/proj-sec/task-sec/cand-a/${assignmentId}.mp4`,
      })
    );
    batch.update(doc(candA, 'dataset_task_assignments', assignmentId), {
      status: 'Submitted',
      candidateNotes: 'Initial valid submission.',
      latestSubmissionId: assignmentId,
      submittedAt: '2026-12-25',
      updatedAt: '2026-12-25',
    });
    await assertSucceeds(batch.commit());

    // 4. Candidate CANNOT reopen a Submitted assignment back to In Progress
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', assignmentId), {
        status: 'In Progress',
        updatedAt: '2026-12-25',
      })
    );

    // 5. Super Admin sets Revision Requested; Candidate CANNOT flip back to Submitted directly in Firestore without Worker upload!
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_video_submissions', assignmentId), {
        qcStatus: 'REVISION_REQUESTED',
        approvalStatus: 'Revision Requested',
        updatedAt: '2026-12-25',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_task_assignments', assignmentId), {
        status: 'Revision Requested',
        updatedAt: '2026-12-25',
      })
    );
    await assertFails(
      updateDoc(doc(candA, 'dataset_task_assignments', assignmentId), {
        status: 'Submitted',
        latestSubmissionId: assignmentId,
        submittedAt: '2026-12-25',
        updatedAt: '2026-12-25',
      })
    );
  });

  it('allows valid small clips (no arbitrary min size) and large videos up to 5 GB, while blocking 0-byte and > 5 GB submissions', async () => {
    const FIVE_GB = 5 * 1024 * 1024 * 1024;
    const candA = authedDb('cand-a', { role: 'candidate' });

    const smallAssignId = await seedAssignment({
      projectId: 'proj-sz',
      taskId: 'task-small',
      candidateUid: 'cand-a',
      status: 'In Progress',
    });

    // 0-byte empty file blocked
    await assertFails(
      setDoc(
        doc(candA, 'dataset_video_submissions', smallAssignId),
        {
          ...buildValidSubmissionMetadata({
            projectId: 'proj-sz',
            taskId: 'task-small',
            candidateUid: 'cand-a',
            durationSec: 60,
          }),
          fileSizeBytes: 0,
        }
      )
    );

    // > 5 GB file blocked
    await assertFails(
      setDoc(
        doc(candA, 'dataset_video_submissions', smallAssignId),
        {
          ...buildValidSubmissionMetadata({
            projectId: 'proj-sz',
            taskId: 'task-small',
            candidateUid: 'cand-a',
            durationSec: 60,
          }),
          fileSizeBytes: FIVE_GB + 1,
        }
      )
    );

    // Small valid file (512 bytes) allowed (zero arbitrary 1 KB / 4 KB/s floor)
    await assertSucceeds(
      setDoc(
        doc(candA, 'dataset_video_submissions', smallAssignId),
        {
          ...buildValidSubmissionMetadata({
            projectId: 'proj-sz',
            taskId: 'task-small',
            candidateUid: 'cand-a',
            durationSec: 60,
          }),
          fileSizeBytes: 512,
        }
      )
    );

    // Exact 5 GB large video allowed
    const largeAssignId = await seedAssignment({
      projectId: 'proj-sz',
      taskId: 'task-5gb',
      candidateUid: 'cand-a',
      status: 'In Progress',
    });
    await assertSucceeds(
      setDoc(
        doc(candA, 'dataset_video_submissions', largeAssignId),
        {
          ...buildValidSubmissionMetadata({
            projectId: 'proj-sz',
            taskId: 'task-5gb',
            candidateUid: 'cand-a',
            durationSec: 900,
          }),
          fileSizeBytes: FIVE_GB,
        }
      )
    );
  });
});
