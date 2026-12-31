import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CAPACITY_MESSAGES,
  buildAdminProjectCapacityReport,
  computeSharedCapacitySnapshot,
} from '../../workers/futurezar-api/src/recordingCapacityEngine.js';
import { validateRecordedVideo } from '../../src/services/videoRecordingEngine.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

const TEST_ENV = {
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  B2_KEY_ID: 'test-key',
  B2_APPLICATION_KEY: 'test-secret',
  B2_BUCKET_NAME: 'futurezar-private-datasets',
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
};

function createCapacityMockFirestore(initial = {}) {
  const store = {};
  for (const [col, docs] of Object.entries(initial)) {
    store[col] = {};
    for (const [id, data] of Object.entries(docs)) {
      store[col][id] = { id, ...JSON.parse(JSON.stringify(data)) };
    }
  }
  const ensure = (col) => {
    if (!store[col]) store[col] = {};
    return store[col];
  };
  return {
    configured: true,
    _store: store,
    async getDoc(col, id) {
      const found = ensure(col)[id];
      return found ? JSON.parse(JSON.stringify(found)) : null;
    },
    async listDocs(col) {
      return Object.values(ensure(col)).map((d) => JSON.parse(JSON.stringify(d)));
    },
    async queryCollection(col, { filters = [] } = {}) {
      let rows = Object.values(ensure(col));
      for (const f of filters) {
        if (f.op === 'EQUAL') {
          rows = rows.filter((r) => r[f.field] === f.value);
        }
      }
      return rows.map((d) => JSON.parse(JSON.stringify(d)));
    },
    async setDoc(col, id, data, precondition = null) {
      if (precondition?.exists === false && ensure(col)[id]) {
        const err = new Error('ALREADY_EXISTS');
        err.code = 'FIRESTORE_PRECONDITION_CONFLICT';
        err.httpStatus = 409;
        throw err;
      }
      ensure(col)[id] = { id, ...JSON.parse(JSON.stringify(data)) };
      return true;
    },
    async patchDoc(col, id, patch) {
      const cur = ensure(col)[id] || { id };
      ensure(col)[id] = { ...cur, ...JSON.parse(JSON.stringify(patch)) };
      return true;
    },
    async deleteDoc(col, id) {
      delete ensure(col)[id];
      return true;
    },
    async commitWrites(writes) {
      for (const w of writes) {
        if (w.type === 'create') {
          if (ensure(w.collection)[w.docId]) {
            const err = new Error(`ALREADY_EXISTS: ${w.collection}/${w.docId}`);
            err.code = 'FIRESTORE_PRECONDITION_CONFLICT';
            err.httpStatus = 409;
            throw err;
          }
          ensure(w.collection)[w.docId] = { id: w.docId, ...JSON.parse(JSON.stringify(w.data)) };
        } else if (w.type === 'patch') {
          const cur = ensure(w.collection)[w.docId] || { id: w.docId };
          ensure(w.collection)[w.docId] = { ...cur, ...JSON.parse(JSON.stringify(w.data)) };
        } else if (w.type === 'set') {
          ensure(w.collection)[w.docId] = { id: w.docId, ...JSON.parse(JSON.stringify(w.data)) };
        }
      }
    },
  };
}

function makeReq(pathname, { method = 'POST', token = 'candA', body = null } = {}) {
  return new Request(`https://worker.test${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== null && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  });
}

function makeFixtures() {
  const project = {
    id: 'proj-shared-1',
    name: 'Shared Kitchen Video Project',
    category: 'Household Activities',
    language: 'English, Hindi',
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    status: 'ACTIVE',
    recordingRequirements: {
      minDurationSec: 60,
      maxDurationSec: 900, // 900s shared cumulative Project capacity
      audioRequired: true,
    },
  };
  const taskA = {
    id: 'task-cut',
    projectId: project.id,
    title: 'Tomato Cutting',
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    language: 'Hindi',
    requiredDurationMinutes: 10,
    requiredDurationSeconds: 600, // 600s shared cumulative Task capacity
    status: 'ACTIVE',
    recordingRequirements: { minDurationSec: 60, maxDurationSec: 900, audioRequired: true },
  };
  const taskB = {
    id: 'task-wash',
    projectId: project.id,
    title: 'Utensil Washing',
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    language: 'English',
    requiredDurationMinutes: 8,
    requiredDurationSeconds: 480, // 480s shared cumulative Task capacity
    status: 'ACTIVE',
    recordingRequirements: { minDurationSec: 60, maxDurationSec: 900, audioRequired: true },
  };
  const assignA_cut = {
    id: 'task-cut_cand-a',
    projectId: project.id,
    projectName: project.name,
    taskId: taskA.id,
    taskTitle: taskA.title,
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    candidateUid: 'cand-a',
    candidateId: 'FZ-A01',
    candidateName: 'Aarav Sharma',
    candidateEmail: 'aarav@example.in',
    requiredDurationMinutes: 10,
    requiredDurationSeconds: 600,
    recordingRequirements: { minDurationSec: 60, maxDurationSec: 900, audioRequired: true },
    status: 'Assigned',
  };
  const assignB_cut = {
    ...assignA_cut,
    id: 'task-cut_cand-b',
    candidateUid: 'cand-b',
    candidateId: 'FZ-B02',
    candidateName: 'Priya Nair',
    candidateEmail: 'priya@example.in',
  };
  const assignB_wash = {
    ...assignB_cut,
    id: 'task-wash_cand-b',
    taskId: taskB.id,
    taskTitle: taskB.title,
    requiredDurationMinutes: 8,
    requiredDurationSeconds: 480,
  };
  return { project, taskA, taskB, assignA_cut, assignB_cut, assignB_wash };
}

describe('FutureZar — Shared Project & Task Recording Capacity, Cumulative Sessions & Automatic Completion', () => {
  it('accepts 73s clip with 60s min / 600s task cap, rejects 45s clip, computes MIN(Project, Task) accurately, and separates QC-approved vs QC-rejected duration', () => {
    const { project, taskA, taskB, assignA_cut } = makeFixtures();

    // 1. 73-second clip accepted on 600s shared task (does NOT force 600s in one session!)
    const ok73 = validateRecordedVideo({
      assignment: assignA_cut,
      currentUserUid: 'cand-a',
      recording: { mimeType: 'video/mp4', sizeBytes: 4_000_000, durationSec: 73, metadataDurationSec: 73, hasAudio: true },
      allowedRecordingDurationSec: 600,
      allowMultiSession: true,
    });
    expect(ok73.valid).toBe(true);

    // 2. 45-second clip rejected (< 60s floor)
    const bad45 = validateRecordedVideo({
      assignment: assignA_cut,
      currentUserUid: 'cand-a',
      recording: { mimeType: 'video/mp4', sizeBytes: 2_000_000, durationSec: 45, metadataDurationSec: 45, hasAudio: true },
      allowedRecordingDurationSec: 600,
      allowMultiSession: true,
    });
    expect(bad45.valid).toBe(false);
    expect(bad45.errors[0]).toMatch(/shorter/i);

    // 3. Project remaining (100s) smaller than Task remaining (480s) -> allowed = 100s
    const snapProjTighter = computeSharedCapacitySnapshot({
      project,
      task: taskB,
      submissions: [
        { id: 's1', projectId: project.id, taskId: taskA.id, candidateUid: 'cand-a', durationSec: 600, qcStatus: 'APPROVED' },
        { id: 's2', projectId: project.id, taskId: 'task-other', candidateUid: 'cand-b', durationSec: 200, qcStatus: 'REJECTED' },
      ],
      reservations: [],
      nowMs: Date.parse('2026-12-31T10:00:00.000Z'),
      candidateUid: 'cand-b',
    });
    expect(snapProjTighter.project.submittedDurationSec).toBe(800);
    expect(snapProjTighter.project.remainingCapacitySec).toBe(100);
    expect(snapProjTighter.task.remainingCapacitySec).toBe(480);
    expect(snapProjTighter.nextAllowedDurationSec).toBe(100);
    // Rejected duration (200s) is tracked separately and NEVER refunded to shared capacity!
    expect(snapProjTighter.project.approvedDurationSec).toBe(600);
    expect(snapProjTighter.project.rejectedDurationSec).toBe(200);

    // 4. Task remaining (120s) smaller than Project remaining (420s) -> allowed = 120s
    const snapTaskTighter = computeSharedCapacitySnapshot({
      project,
      task: taskA,
      submissions: [
        { id: 's1', projectId: project.id, taskId: taskA.id, candidateUid: 'cand-a', durationSec: 480, qcStatus: 'PENDING_QC' },
      ],
      reservations: [],
      nowMs: Date.parse('2026-12-31T10:00:00.000Z'),
      candidateUid: 'cand-b',
    });
    expect(snapTaskTighter.project.remainingCapacitySec).toBe(420);
    expect(snapTaskTighter.task.remainingCapacitySec).toBe(120);
    expect(snapTaskTighter.nextAllowedDurationSec).toBe(120);

    // 5. Remaining < 60s (e.g. 45s left) blocks recording cleanly without bypassing 60s floor
    const snapUnderMin = computeSharedCapacitySnapshot({
      project,
      task: taskA,
      submissions: [
        { id: 's1', projectId: project.id, taskId: taskA.id, candidateUid: 'cand-a', durationSec: 555, qcStatus: 'PENDING_QC' },
      ],
      reservations: [],
      nowMs: Date.parse('2026-12-31T10:00:00.000Z'),
      candidateUid: 'cand-b',
    });
    expect(snapUnderMin.canRecord).toBe(false);
    expect(snapUnderMin.task.capacityStatus).toBe('CAPACITY_FULL');
  });

  it('enforces multi-session cumulative recording, shared Project/Task capacity across candidates, concurrent reservation safety, expiry/release, duplicate prevention, and automatic CAPACITY_FULL transitions', async () => {
    const { project, taskA, taskB, assignA_cut, assignB_cut, assignB_wash } = makeFixtures();

    const firestore = createCapacityMockFirestore({
      dataset_projects: { [project.id]: project },
      dataset_tasks: { [taskA.id]: taskA, [taskB.id]: taskB },
      dataset_task_assignments: {
        [assignA_cut.id]: assignA_cut,
        [assignB_cut.id]: assignB_cut,
        [assignB_wash.id]: assignB_wash,
      },
    });

    const tokens = {
      candA: { uid: 'cand-a', email: 'aarav@example.in', role: 'candidate', emailVerified: true },
      candB: { uid: 'cand-b', email: 'priya@example.in', role: 'candidate', emailVerified: true },
      admin: { uid: 'admin-1', email: 'admin@futurezar.ai', role: 'super_admin', emailVerified: true },
    };
    const mockPresign = async ({ objectKey }) => ({
      url: `https://b2.mock/${objectKey}?sig=1`,
      requiredHeaders: { 'Content-Type': 'video/mp4' },
      expiresInSeconds: 900,
      expiresAtIso: '2026-12-31T12:00:00.000Z',
    });
    const mockHead = async () => ({
      exists: true,
      sizeBytes: 5_000_000,
      contentType: 'video/mp4',
      etag: 'etag-ok',
    });

    let currentNow = new Date('2026-12-31T10:00:00.000Z');
    const makeDeps = () => ({
      now: currentNow,
      firestore,
      verifyToken: async (tok) => tokens[tok] || null,
      generateB2PresignedUrl: mockPresign,
      verifyB2ObjectExists: mockHead,
    });

    async function completeClip({ token, assignment, durationSec, reservationId }) {
      const presignRes = await handleWorkerRequest(
        makeReq('/api/b2-presign', {
          token,
          body: {
            assignmentId: assignment.id,
            projectId: assignment.projectId,
            taskId: assignment.taskId,
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            contentType: 'video/mp4',
            fileSizeBytes: 5_000_000,
            durationSec,
            reservationId,
          },
        }),
        TEST_ENV,
        makeDeps()
      );
      const presignData = await presignRes.json();
      if (!presignRes.ok) return { step: 'presign', status: presignRes.status, data: presignData };

      const compRes = await handleWorkerRequest(
        makeReq('/api/b2-complete', {
          token,
          body: {
            uploadSessionId: presignData.uploadSessionId,
            assignmentId: assignment.id,
            objectKey: presignData.objectKey,
            mimeType: 'video/mp4',
            durationSec,
            hasAudio: true,
          },
        }),
        TEST_ENV,
        makeDeps()
      );
      return { step: 'complete', status: compRes.status, data: await compRes.json() };
    }

    // 1. Candidate A reserves capacity on Task A (600s shared) and submits 3 cumulative sessions: 120s + 180s + 100s = 400s!
    const r1 = await (
      await handleWorkerRequest(
        makeReq('/api/recording-capacity/reserve', {
          token: 'candA',
          body: { assignmentId: assignA_cut.id, sessionKey: 'tab-a-1' },
        }),
        TEST_ENV,
        makeDeps()
      )
    ).json();
    expect(r1.ok).toBe(true);
    expect(r1.reservation.reservedDurationSec).toBe(600); // MIN(900, 600)

    // Multi-tab guard: Candidate A opening a second tab MUST be blocked with ACTIVE_RESERVATION_EXISTS
    const dupTab = await handleWorkerRequest(
      makeReq('/api/recording-capacity/reserve', {
        token: 'candA',
        body: { assignmentId: assignA_cut.id, sessionKey: 'tab-a-SECOND' },
      }),
      TEST_ENV,
      makeDeps()
    );
    expect(dupTab.status).toBe(409);
    expect((await dupTab.json()).status).toBe('ACTIVE_RESERVATION_EXISTS');

    // Candidate B concurrently tries to reserve on Task A while all 600s is reserved by Candidate A -> blocked (0s unreserved!)
    const candBWhileReserved = await handleWorkerRequest(
      makeReq('/api/recording-capacity/reserve', {
        token: 'candB',
        body: { assignmentId: assignB_cut.id, sessionKey: 'tab-b-1' },
      }),
      TEST_ENV,
      makeDeps()
    );
    expect(candBWhileReserved.status).toBe(409);

    // Candidate A submits 120s (unused 480s automatically released back to shared pool!)
    const s1 = await completeClip({
      token: 'candA',
      assignment: assignA_cut,
      durationSec: 120,
      reservationId: r1.reservation.reservationId,
    });
    expect(s1.status).toBe(200);
    expect(s1.data.canContinueRecording).toBe(true);
    expect(s1.data.capacity.task.submittedDurationSec).toBe(120);
    expect(s1.data.capacity.task.remainingCapacitySec).toBe(480);

    // Duplicate submission of the SAME reservationId MUST fail with 409 DUPLICATE_SUBMISSION
    const dupSub = await completeClip({
      token: 'candA',
      assignment: assignA_cut,
      durationSec: 120,
      reservationId: r1.reservation.reservationId,
    });
    expect(dupSub.status).toBe(409);
    expect(dupSub.data.status).toBe('DUPLICATE_SUBMISSION');

    // Candidate A submits session 2 (180s) & session 3 (100s) -> cumulative 400s!
    const r2 = await (
      await handleWorkerRequest(
        makeReq('/api/recording-capacity/reserve', {
          token: 'candA',
          body: { assignmentId: assignA_cut.id, sessionKey: 'tab-a-2', requestedDurationSec: 200 },
        }),
        TEST_ENV,
        makeDeps()
      )
    ).json();
    expect(r2.reservation.reservedDurationSec).toBe(200);
    const s2 = await completeClip({
      token: 'candA',
      assignment: assignA_cut,
      durationSec: 180,
      reservationId: r2.reservation.reservationId,
    });
    expect(s2.status).toBe(200);
    expect(s2.data.capacity.candidate.taskSubmittedDurationSec).toBe(300);

    const r3 = await (
      await handleWorkerRequest(
        makeReq('/api/recording-capacity/reserve', {
          token: 'candA',
          body: { assignmentId: assignA_cut.id, sessionKey: 'tab-a-3', requestedDurationSec: 150 },
        }),
        TEST_ENV,
        makeDeps()
      )
    ).json();
    const s3 = await completeClip({
      token: 'candA',
      assignment: assignA_cut,
      durationSec: 100,
      reservationId: r3.reservation.reservationId,
    });
    expect(s3.status).toBe(200);
    expect(s3.data.capacity.candidate.taskSubmittedDurationSec).toBe(400);
    expect(s3.data.capacity.candidate.sessionsCount).toBe(3);
    expect(s3.data.capacity.task.remainingCapacitySec).toBe(200);

    // 2. Reservation expiry & release recovery: Candidate B reserves 200s, abandons -> expires after 30 min -> recovered!
    const rExp = await (
      await handleWorkerRequest(
        makeReq('/api/recording-capacity/reserve', {
          token: 'candB',
          body: { assignmentId: assignB_cut.id, sessionKey: 'tab-b-abandon', requestedDurationSec: 200 },
        }),
        TEST_ENV,
        makeDeps()
      )
    ).json();
    expect(rExp.reservation.reservedDurationSec).toBe(200);

    // Advance clock past TTL -> expired reservation auto-recovers 200s!
    currentNow = new Date('2026-12-31T11:00:00.000Z');
    const rB2 = await (
      await handleWorkerRequest(
        makeReq('/api/recording-capacity/reserve', {
          token: 'candB',
          body: { assignmentId: assignB_cut.id, sessionKey: 'tab-b-real' },
        }),
        TEST_ENV,
        makeDeps()
      )
    ).json();
    expect(rB2.ok).toBe(true);
    expect(rB2.reservation.reservedDurationSec).toBe(200);

    // Candidate B submits final 200s on Task A -> Task A becomes CAPACITY_FULL (600/600), while Project still has 300s left!
    const sB_cut = await completeClip({
      token: 'candB',
      assignment: assignB_cut,
      durationSec: 200,
      reservationId: rB2.reservation.reservationId,
    });
    expect(sB_cut.status).toBe(200);
    expect(sB_cut.data.capacity.task.capacityStatus).toBe('CAPACITY_FULL');
    expect(sB_cut.data.capacity.project.capacityStatus).toBe('ACTIVE');
    expect(sB_cut.data.capacity.project.remainingCapacitySec).toBe(300);
    expect((await firestore.getDoc('dataset_tasks', taskA.id)).capacityStatus).toBe('CAPACITY_FULL');

    // New reservation on full Task A MUST be blocked with TASK_CAPACITY_FULL
    const blockedTaskA = await handleWorkerRequest(
      makeReq('/api/recording-capacity/reserve', {
        token: 'candA',
        body: { assignmentId: assignA_cut.id, sessionKey: 'tab-a-full' },
      }),
      TEST_ENV,
      makeDeps()
    );
    expect(blockedTaskA.status).toBe(409);
    expect((await blockedTaskA.json()).status).toBe('TASK_CAPACITY_FULL');

    // 3. Sibling Task B (480s cap) is STILL open, capped at Project Remaining = 300s!
    const rB_wash = await (
      await handleWorkerRequest(
        makeReq('/api/recording-capacity/reserve', {
          token: 'candB',
          body: { assignmentId: assignB_wash.id, sessionKey: 'tab-b-wash' },
        }),
        TEST_ENV,
        makeDeps()
      )
    ).json();
    expect(rB_wash.ok).toBe(true);
    expect(rB_wash.reservation.reservedDurationSec).toBe(300); // MIN(Project 300, Task 480) = 300s!

    // Candidate B submits 300s on Task B -> Project hits 900/900 -> PROJECT CAPACITY_FULL!
    const sB_wash = await completeClip({
      token: 'candB',
      assignment: assignB_wash,
      durationSec: 300,
      reservationId: rB_wash.reservation.reservationId,
    });
    expect(sB_wash.status).toBe(200);
    expect(sB_wash.data.capacity.project.capacityStatus).toBe('CAPACITY_FULL');
    const updatedProjectDoc = await firestore.getDoc('dataset_projects', project.id);
    expect(updatedProjectDoc.capacityStatus).toBe('CAPACITY_FULL');
    expect(updatedProjectDoc.capacityCompletedAtIso).toBeTruthy();

    // 4. Admin Shared Capacity Reporting API (PII-free candidate contributions)
    const adminRepRes = await handleWorkerRequest(
      makeReq(`/api/admin/recording-capacity/project/${project.id}`, {
        method: 'GET',
        token: 'admin',
      }),
      TEST_ENV,
      makeDeps()
    );
    expect(adminRepRes.status).toBe(200);
    const adminRep = (await adminRepRes.json()).report;
    expect(adminRep.project.totalCapacitySec).toBe(900);
    expect(adminRep.project.submittedDurationSec).toBe(900);
    expect(adminRep.project.participatingCandidatesCount).toBe(2);
    expect(adminRep.project.submissionsCount).toBe(5);
    expect(adminRep.project.capacityStatus).toBe('CAPACITY_FULL');
    expect(adminRep.candidateContributions).toHaveLength(2);
    // Verify zero email/mobile PII leaked in Admin contribution rows
    expect(adminRep.candidateContributions[0].candidateEmail).toBeUndefined();
    expect(adminRep.candidateContributions[0].mobile).toBeUndefined();

    // Non-admin candidate blocked from Admin capacity reporting
    const candBlockedAdmin = await handleWorkerRequest(
      makeReq('/api/admin/recording-capacity/overview', { method: 'GET', token: 'candA' }),
      TEST_ENV,
      makeDeps()
    );
    expect(candBlockedAdmin.status).toBe(403);
  });

  it('wires exact Recording Capacity Completed messages, automatic stop, Firestore rules, and Admin Shared Capacity UI', () => {
    const root = process.cwd();
    const recorderSrc = fs.readFileSync(
      path.join(root, 'src/pages/candidate/sections/CandidateTaskRecorderPage.jsx'),
      'utf8'
    );
    const tasksPageSrc = fs.readFileSync(
      path.join(root, 'src/pages/candidate/sections/CandidateRecordingTasksPage.jsx'),
      'utf8'
    );
    const adminPanelSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/DatasetProjectsTasksPanel.jsx'),
      'utf8'
    );
    const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    const indexesSrc = fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8');

    expect(CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE).toBe('Recording Capacity Completed');
    expect(CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE).toBe('Task Recording Capacity Completed');
    expect(recorderSrc).toContain('reserveRecordingCapacity');
    expect(recorderSrc).toContain('handleCapacityAutoStop');
    expect(recorderSrc).toContain('updateCapacityReservationState');
    expect(tasksPageSrc).toContain('fetchAssignmentSharedCapacity');
    expect(adminPanelSrc).toContain('fetchAdminSharedCapacityOverview');
    expect(rulesSrc).toContain('match /recording_capacity_reservations/{reservationId}');
    expect(rulesSrc).toContain('match /recording_capacity_locks/{lockId}');
    expect(rulesSrc).toContain('match /recording_capacity_audit_logs/{logId}');
    expect(indexesSrc).toContain('"collectionGroup": "recording_capacity_reservations"');
  });
});
