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

describe('FutureZar Phase 4 — Manual QC, Immutable QC History, Upload Sessions & Corporate Spark Rules', () => {
  it('enforces QC reviewer authorization, immutable dataset_qc_history, and server-only dataset_upload_sessions', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const candB = authedDb('cand-b', { role: 'candidate' });
    const hrStaff = authedDb('hr-1', { role: 'hr' });
    const qcStaff = authedDb('qc-1', { role: 'employee' });

    // Seed active HR staff (NO qc.review) and active QC staff (WITH qc.review)
    await assertSucceeds(
      setDoc(doc(superAdmin, 'staff_profiles', 'hr-1'), {
        uid: 'hr-1',
        status: 'ACTIVE',
        staffRole: 'hr_executive',
        permissions: ['candidates.view'],
      })
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'staff_profiles', 'qc-1'), {
        uid: 'qc-1',
        status: 'ACTIVE',
        staffRole: 'quality_analyst',
        permissions: ['qc.review'],
      })
    );

    // Seed project, task, assignment, and candidate submission
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_projects', 'proj-1'), {
        name: 'FutureZar Dataset',
        description: 'Dataset capture project.',
        category: 'Household Activities',
        language: 'Hindi',
        instructions: 'Clear lighting.',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        ownerName: 'FutureZar Ops',
        ownerOrganization: 'FutureZar Technologies',
        ownerEmail: 'ops@futurezar.ai',
        recordingRequirements: { minDurationSec: 30, maxDurationSec: 300, audioRequired: true },
        deadline: '2027-03-31',
        status: 'ACTIVE',
        createdByUid: 'super-1',
        createdByEmail: 'super-1@futurezar-test.in',
        updatedByUid: 'super-1',
        createdAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_tasks', 'task-1'), {
        projectId: 'proj-1',
        projectName: 'FutureZar Dataset',
        projectCategory: 'Household Activities',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        title: 'Clip 1',
        instructions: 'Record clip.',
        language: 'Hindi',
        expectedDurationMinutes: 5,
        recordingRequirements: { minDurationSec: 30, maxDurationSec: 300, audioRequired: true },
        deadline: '2027-03-31',
        status: 'ACTIVE',
        createdByUid: 'super-1',
        createdByEmail: 'super-1@futurezar-test.in',
        updatedByUid: 'super-1',
        createdAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );
    const assignmentId = 'task-1_cand-a';
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_task_assignments', assignmentId), {
        projectId: 'proj-1',
        projectName: 'FutureZar Dataset',
        projectCategory: 'Household Activities',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        taskId: 'task-1',
        taskTitle: 'Clip 1',
        taskInstructions: 'Record clip.',
        language: 'Hindi',
        expectedDurationMinutes: 5,
        recordingRequirements: { minDurationSec: 30, maxDurationSec: 300, audioRequired: true },
        deadline: '2027-03-31',
        candidateUid: 'cand-a',
        candidateId: 'FZ-CAN-001',
        candidateName: 'Aarav',
        candidateEmail: 'cand-a@futurezar-test.in',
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
      })
    );

    const submitBatch = writeBatch(candA);
    submitBatch.set(doc(candA, 'dataset_video_submissions', assignmentId), {
      assignmentId,
      projectId: 'proj-1',
      projectName: 'FutureZar Dataset',
      taskId: 'task-1',
      taskTitle: 'Clip 1',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      language: 'Hindi',
      candidateUid: 'cand-a',
      candidateId: 'FZ-CAN-001',
      candidateName: 'Aarav',
      candidateEmail: 'cand-a@futurezar-test.in',
      storageProvider: 'backblaze_b2',
      storageBucket: 'futurezar-private-datasets',
      storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-1/task-1/cand-a/task-1_cand-a.mp4',
      storageEtag: 'etag-1',
      storageStatus: 'UPLOADED',
      mimeType: 'video/mp4',
      codec: 'h264',
      fileExtension: 'mp4',
      fileSizeBytes: 2048000,
      durationSec: 60,
      width: 1920,
      height: 1080,
      hasAudio: true,
      cameraFacingMode: 'environment',
      recordedAtClientIso: '2026-12-24T16:00:00Z',
      candidateNotes: 'Clear audio',
      qcStatus: 'PENDING_QC',
      approvalStatus: 'Pending',
      createdAt: '2026-12-24',
      updatedAt: '2026-12-24',
    });
    submitBatch.update(doc(candA, 'dataset_task_assignments', assignmentId), {
      status: 'Submitted',
      candidateNotes: 'Clear audio',
      latestSubmissionId: assignmentId,
      submittedAt: '2026-12-24',
      updatedAt: '2026-12-24',
    });
    await assertSucceeds(submitBatch.commit());

    // 1. Unauthorized HR staff CANNOT approve submission or create QC history
    await assertFails(
      updateDoc(doc(hrStaff, 'dataset_video_submissions', assignmentId), {
        qcStatus: 'APPROVED',
        approvalStatus: 'Approved',
      })
    );
    await assertFails(
      setDoc(doc(hrStaff, 'dataset_qc_history', 'h-hr'), {
        submissionId: assignmentId,
        assignmentId,
        projectId: 'proj-1',
        taskId: 'task-1',
        candidateUid: 'cand-a',
        action: 'QC_APPROVED',
        previousQcStatus: 'PENDING_QC',
        newQcStatus: 'APPROVED',
        reason: '',
        qcNotes: '',
        actorUid: 'hr-1',
        actorEmail: 'hr-1@futurezar-test.in',
        actorRole: 'hr',
        revisionNumber: 1,
        createdAt: '2026-12-24',
      })
    );

    // 2. Candidate CANNOT edit submission, delete submission, change ownershipType, or write QC history
    await assertFails(updateDoc(doc(candA, 'dataset_video_submissions', assignmentId), { qcStatus: 'APPROVED' }));
    await assertFails(updateDoc(doc(candA, 'dataset_video_submissions', assignmentId), { ownershipType: 'CLIENT_PROJECT' }));
    await assertFails(deleteDoc(doc(candA, 'dataset_video_submissions', assignmentId)));
    await assertFails(
      setDoc(doc(candA, 'dataset_qc_history', 'h-cand'), {
        submissionId: assignmentId,
        assignmentId,
        projectId: 'proj-1',
        taskId: 'task-1',
        candidateUid: 'cand-a',
        action: 'QC_APPROVED',
        previousQcStatus: 'PENDING_QC',
        newQcStatus: 'APPROVED',
        reason: '',
        qcNotes: '',
        actorUid: 'cand-a',
        actorEmail: 'cand-a@futurezar-test.in',
        actorRole: 'candidate',
        revisionNumber: 1,
        createdAt: '2026-12-24',
      })
    );

    // 3. Explicitly authorized QC staff & Super Admin CAN approve and append immutable QC history
    await assertSucceeds(
      updateDoc(doc(qcStaff, 'dataset_video_submissions', assignmentId), {
        qcStatus: 'REVISION_REQUESTED',
        approvalStatus: 'Revision Requested',
        qcReason: 'Needs brighter lighting.',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'dataset_video_submissions', assignmentId), {
        qcStatus: 'APPROVED',
        approvalStatus: 'Approved',
        reviewedBy: 'super-1',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'dataset_qc_history', 'h-super-1'), {
        submissionId: assignmentId,
        assignmentId,
        projectId: 'proj-1',
        taskId: 'task-1',
        candidateUid: 'cand-a',
        action: 'QC_APPROVED',
        previousQcStatus: 'REVISION_REQUESTED',
        newQcStatus: 'APPROVED',
        reason: '',
        qcNotes: 'Looks great.',
        actorUid: 'super-1',
        actorEmail: 'super-1@futurezar-test.in',
        actorRole: 'super_admin',
        revisionNumber: 1,
        createdAt: '2026-12-24',
      })
    );

    // 4. Candidate A can read own QC history; Candidate B CANNOT; NO ONE can tamper/delete QC history
    await assertSucceeds(getDoc(doc(candA, 'dataset_qc_history', 'h-super-1')));
    await assertFails(getDoc(doc(candB, 'dataset_qc_history', 'h-super-1')));
    await assertFails(updateDoc(doc(candA, 'dataset_qc_history', 'h-super-1'), { newQcStatus: 'REJECTED' }));
    await assertFails(updateDoc(doc(superAdmin, 'dataset_qc_history', 'h-super-1'), { qcNotes: 'Tamper' }));
    await assertFails(deleteDoc(doc(superAdmin, 'dataset_qc_history', 'h-super-1')));

    // 5. Server-only dataset_upload_sessions is locked for ALL clients (even Super Admin)
    await assertFails(setDoc(doc(candA, 'dataset_upload_sessions', 'sess-1'), { status: 'PENDING' }));
    await assertFails(getDoc(doc(superAdmin, 'dataset_upload_sessions', 'sess-1')));
  });

  it('enforces tenant isolation on Spark-compatible corporate_project_requests and restricts corporate application decisions', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const corpA = authedDb('corp-a', { role: 'corporate', email: 'a@corp.com', emailVerified: true });
    const corpB = authedDb('corp-b', { role: 'corporate', email: 'b@corp.com', emailVerified: true });
    const candA = authedDb('cand-a', { role: 'candidate' });

    const validBrief = {
      clientUid: 'corp-a',
      clientEmail: 'a@corp.com',
      companyName: 'Alpha Robotics',
      ownershipType: 'CLIENT_PROJECT',
      title: 'Warehouse Picking Dataset',
      industry: 'Logistics & Warehousing',
      description: 'Collect 200 hours of warehouse picking video.',
      workType: 'POV Capture',
      workMode: 'On-Site',
      location: 'Pune',
      requiredWorkers: 25,
      startDate: '2027-01-10',
      endDate: '2027-03-10',
      specialRequirements: 'Safety vests required.',
      status: 'SUBMITTED_FOR_REVIEW',
      createdAt: '2026-12-24',
      updatedAt: '2026-12-24',
    };

    // Candidate cannot create corporate project request
    await assertFails(addDoc(collection(candA, 'corporate_project_requests'), { ...validBrief, clientUid: 'cand-a' }));

    // Corporate A cannot spoof FUTUREZAR_OWNED_DATASET or pre-approve status
    await assertFails(
      addDoc(collection(corpA, 'corporate_project_requests'), { ...validBrief, ownershipType: 'FUTUREZAR_OWNED_DATASET' })
    );
    await assertFails(
      addDoc(collection(corpA, 'corporate_project_requests'), { ...validBrief, status: 'ACTIVE' })
    );

    // Corporate A CAN create valid CLIENT_PROJECT brief & read own brief; Corporate B DENIED
    await assertSucceeds(setDoc(doc(corpA, 'corporate_project_requests', 'req-1'), validBrief));
    await assertSucceeds(getDoc(doc(corpA, 'corporate_project_requests', 'req-1')));
    await assertFails(getDoc(doc(corpB, 'corporate_project_requests', 'req-1')));

    // Only Admin / Super Admin can update status; Corporate A cannot delete or self-approve
    await assertFails(updateDoc(doc(corpA, 'corporate_project_requests', 'req-1'), { status: 'ACTIVE' }));
    await assertFails(deleteDoc(doc(corpA, 'corporate_project_requests', 'req-1')));
    await assertSucceeds(updateDoc(doc(superAdmin, 'corporate_project_requests', 'req-1'), { status: 'ACTIVE', updatedAt: '2026-12-25' }));
  });
});
