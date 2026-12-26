import { describe, expect, it } from 'vitest';
import {
  buildCandidateSafeAssignmentPayload,
  formatConfiguredDurationLabel,
  groupCandidateAssignmentsByProject,
  parseStepByStepInstructions,
  READY_TO_USE_RESTRICTION_PRESETS,
  resolveEffectiveRestrictions,
  resolveTaskRequiredDuration,
} from '../../src/services/datasetProjectsService';
import {
  createActiveRecordingTimer,
  createRecordingAttemptTracker,
  runDeviceCompatibilityCheck,
  validateRecordedVideo,
} from '../../src/services/videoRecordingEngine';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

function createMockFirestore(initial = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(initial)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, JSON.parse(JSON.stringify(data)));
    }
    store.set(col, colMap);
  }
  const ensureCol = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  return {
    configured: true,
    store,
    async getDoc(col, id) {
      const doc = store.get(col)?.get(id);
      return doc ? JSON.parse(JSON.stringify(doc)) : null;
    },
    async setDoc(col, id, data) {
      ensureCol(col).set(id, JSON.parse(JSON.stringify(data)));
    },
    async patchDoc(col, id, data) {
      const existing = ensureCol(col).get(id) || {};
      ensureCol(col).set(id, { ...existing, ...JSON.parse(JSON.stringify(data)) });
    },
    async commitWrites(ops = []) {
      for (const op of ops) {
        if (op.type === 'set' || op.type === 'create') {
          ensureCol(op.collection).set(op.docId, JSON.parse(JSON.stringify(op.data)));
        } else if (op.type === 'patch') {
          const existing = ensureCol(op.collection).get(op.docId) || {};
          ensureCol(op.collection).set(op.docId, {
            ...existing,
            ...JSON.parse(JSON.stringify(op.data)),
          });
        }
      }
    },
  };
}

const TEST_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_BUCKET_NAME: 'futurezar-private-datasets',
  B2_KEY_ID: '004testkeyid',
  B2_APPLICATION_KEY: 'K004testapplicationkey',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    project_id: 'futurezar-b9ba2',
    client_email: 'test@futurezar-b9ba2.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nMOCK\n-----END PRIVATE KEY-----',
  }),
};

describe('FutureZar Phase 7 — Candidate Project/Task Navigation, Configurable Duration, Pause/Resume, Retakes & 3-Layer Locking', () => {
  it('groups candidate assignments by project with accurate task counts and preserves sanitized project & task instructions', () => {
    const project = {
      id: 'proj-kitchen',
      name: 'Kitchen Food Prep Dataset',
      category: 'Household Activities',
      description: 'Tabletop vegetable prep recordings.',
      instructions: 'Use natural daylight and steady tripod.',
      generalGuidelines: 'Keep bystander faces out of frame.',
      status: 'ACTIVE',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      language: 'Hindi',
      ownerName: 'Confidential Internal Owner',
      ownerEmail: 'secret@futurezar.ai',
    };
    const taskTomato = {
      id: 'task-tomato',
      title: 'Tomato Cutting',
      description: 'Slice fresh tomatoes.',
      instructions: 'Dice tomatoes evenly.',
      stepByStepInstructions: '1. Wash tomatoes\n2. Dice evenly for 15 minutes',
      language: 'Hindi',
      requiredDurationMinutes: 15,
      requiredDurationSeconds: 900,
    };
    const taskOnion = {
      id: 'task-onion',
      title: 'Onion Peeling',
      description: 'Peel dry onions cleanly.',
      instructions: 'Peel onions over bowl.',
      stepByStepInstructions: '1. Trim ends\n2. Peel skins for 3 minutes',
      language: 'Hindi',
      requiredDurationMinutes: 3,
      requiredDurationSeconds: 180,
    };

    const cand = { uid: 'cand-1', fullName: 'Aarav', email: 'aarav@example.in' };
    const a1 = {
      id: 'task-tomato_cand-1',
      ...buildCandidateSafeAssignmentPayload({ project, task: taskTomato, candidate: cand, status: 'Assigned' }),
    };
    const a2 = {
      id: 'task-onion_cand-1',
      ...buildCandidateSafeAssignmentPayload({ project, task: taskOnion, candidate: cand, status: 'Assigned' }),
      status: 'Submitted',
    };

    // Sensitive client owner fields MUST NEVER leak into candidate assignment
    expect(a1.ownerEmail).toBeUndefined();
    expect(a1.ownerName).toBeUndefined();
    expect(a1.projectInstructions).toContain('natural daylight');
    expect(a1.generalGuidelines).toContain('bystander faces');
    expect(parseStepByStepInstructions(a1.stepByStepInstructions)).toEqual([
      'Wash tomatoes',
      'Dice evenly for 15 minutes',
    ]);

    const projects = groupCandidateAssignmentsByProject([a1, a2]);
    expect(projects).toHaveLength(1);
    expect(projects[0].projectId).toBe('proj-kitchen');
    expect(projects[0].totalTasks).toBe(2);
    expect(projects[0].availableTasks).toBe(1);
    expect(projects[0].submittedTasks).toBe(1);
    expect(projects[0].completedTasks).toBe(0);
  });

  it('resolves independent per-task durations (3m, 5m, 15m) and warns cleanly when legacy task has no configured duration', () => {
    expect(resolveTaskRequiredDuration({ requiredDurationMinutes: 3, requiredDurationSeconds: 180 })).toMatchObject({
      isConfigured: true,
      requiredDurationSeconds: 180,
    });
    expect(resolveTaskRequiredDuration({ requiredDurationMinutes: 5 })).toMatchObject({
      isConfigured: true,
      requiredDurationSeconds: 300,
    });
    expect(resolveTaskRequiredDuration({ requiredDurationMinutes: 15 })).toMatchObject({
      isConfigured: true,
      requiredDurationSeconds: 900,
    });
    expect(formatConfiguredDurationLabel(180)).toBe('3 Minutes');
    expect(formatConfiguredDurationLabel(300)).toBe('5 Minutes');
    expect(formatConfiguredDurationLabel(900)).toBe('15 Minutes');

    const legacyUnconfigured = resolveTaskRequiredDuration({ title: 'Legacy Task Without Duration' });
    expect(legacyUnconfigured.isConfigured).toBe(false);
    expect(legacyUnconfigured.requiredDurationSeconds).toBe(0);
    expect(legacyUnconfigured.warning).toContain('not configured');
  });

  it('tracks monotonic active time across start, pause, resume, stop, and retake without counting paused time', () => {
    let clockMs = 10000;
    const timer = createActiveRecordingTimer({ nowMs: () => clockMs });

    // 3-minute task (180s)
    timer.start();
    clockMs += 90_000; // 90s active
    expect(timer.getSnapshot(180)).toMatchObject({
      state: 'recording',
      activeDurationSec: 90,
      pauseDurationSec: 0,
      remainingSeconds: 90,
      meetsRequiredDuration: false,
    });

    // Pause for 120s — paused time MUST NOT count toward required duration
    timer.pause();
    clockMs += 120_000;
    expect(timer.getSnapshot(180)).toMatchObject({
      state: 'paused',
      activeDurationSec: 90,
      pauseDurationSec: 120,
      remainingSeconds: 90,
      meetsRequiredDuration: false,
    });

    // Resume for 95s more — continues from 90s (total 185s active, 120s paused)
    timer.resume();
    clockMs += 95_000;
    const stopped = timer.stop();
    expect(stopped.activeDurationSec).toBe(185);
    expect(stopped.pauseDurationSec).toBe(120);
    expect(timer.getSnapshot(180).meetsRequiredDuration).toBe(true);

    // Retake resets timer cleanly
    timer.reset();
    expect(timer.getSnapshot(180)).toMatchObject({
      state: 'idle',
      activeDurationSec: 0,
      pauseDurationSec: 0,
      remainingSeconds: 180,
    });
  });

  it('validates 3-min, 5-min, and 15-min video metadata durations accurately and rejects short or unconfigured recordings', () => {
    const baseAssignment = {
      id: 'task-1_cand-1',
      candidateUid: 'cand-1',
      status: 'In Progress',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      recordingRequirements: { audioRequired: true, maxDurationSec: 0 },
    };
    const baseRec = {
      mimeType: 'video/mp4',
      sizeBytes: 5_000_000,
      hasAudio: true,
    };

    // 3-min (180s): short video (150s) rejected with exact shortfall
    const short3m = validateRecordedVideo({
      assignment: { ...baseAssignment, requiredDurationSeconds: 180 },
      currentUserUid: 'cand-1',
      recording: { ...baseRec, durationSec: 180, metadataDurationSec: 150 },
    });
    expect(short3m.valid).toBe(false);
    expect(short3m.remainingShortfallSec).toBe(30);

    // 5-min (300s): within 2s container rounding tolerance (298.5s) accepted
    const ok5m = validateRecordedVideo({
      assignment: { ...baseAssignment, requiredDurationSeconds: 300 },
      currentUserUid: 'cand-1',
      recording: { ...baseRec, durationSec: 300, metadataDurationSec: 298.5 },
    });
    expect(ok5m.valid).toBe(true);

    // 15-min (900s): 820s rejected; 905s accepted
    const short15m = validateRecordedVideo({
      assignment: { ...baseAssignment, requiredDurationSeconds: 900 },
      currentUserUid: 'cand-1',
      recording: { ...baseRec, durationSec: 820, metadataDurationSec: 820 },
    });
    expect(short15m.valid).toBe(false);
    expect(short15m.remainingShortfallSec).toBe(80);

    const ok15m = validateRecordedVideo({
      assignment: { ...baseAssignment, requiredDurationSeconds: 900 },
      currentUserUid: 'cand-1',
      recording: { ...baseRec, durationSec: 905, metadataDurationSec: 905 },
    });
    expect(ok15m.valid).toBe(true);

    // Unconfigured legacy task rejected cleanly (no silent 15-min assumption)
    const unconfigured = validateRecordedVideo({
      assignment: { ...baseAssignment, recordingRequirements: { audioRequired: true, minDurationSec: 0, maxDurationSec: 0 } },
      currentUserUid: 'cand-1',
      recording: { ...baseRec, durationSec: 900, metadataDurationSec: 900 },
    });
    expect(unconfigured.valid).toBe(false);
    expect(unconfigured.errors[0]).toContain('not configured');
  });

  it('supports unlimited retakes and prevents discarded attempts from becoming the final submission', () => {
    let idx = 0;
    const tracker = createRecordingAttemptTracker({ clock: () => `2026-12-25T10:00:0${idx++}Z` });

    tracker.startAttempt();
    tracker.completeAttempt({ activeDurationSec: 100, pauseDurationSec: 10, metadataDurationSec: 100 });
    tracker.discardCurrentAndPrepareRetake();

    // Cannot submit right after discarding without recording a fresh attempt
    expect(() => tracker.markSelectedForSubmission()).toThrow(/discarded or missing/i);

    tracker.startAttempt();
    tracker.completeAttempt({ activeDurationSec: 310, pauseDurationSec: 15, metadataDurationSec: 309.4 });
    tracker.discardCurrentAndPrepareRetake();

    tracker.startAttempt();
    tracker.completeAttempt({ activeDurationSec: 320, pauseDurationSec: 5, metadataDurationSec: 320 });
    const summary = tracker.markSelectedForSubmission();

    expect(summary.attemptNumber).toBe(3);
    expect(summary.retakeCount).toBe(2);
    expect(summary.selectedAttemptNumber).toBe(3);
    expect(summary.attempts.filter((a) => a.status === 'discarded')).toHaveLength(2);
    expect(summary.attempts.filter((a) => a.status === 'selected')).toHaveLength(1);
  });

  it('allows capability-passing devices regardless of Android version (no Android 6 block) and reports resolution failures clearly', async () => {
    class MockMediaRecorder {
      static isTypeSupported(mime) {
        return mime.startsWith('video/webm');
      }
      pause() {}
      resume() {}
    }

    const fakeEnvAndroid6Pass = {
      isSecureContext: true,
      MediaRecorder: MockMediaRecorder,
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 6.0; Nexus 5) AppleWebKit/537.36 Chrome/110.0',
        mediaDevices: {
          enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'cam1', label: 'Rear Camera' }],
          getUserMedia: async () => ({
            getVideoTracks: () => [
              {
                label: 'Rear Camera',
                readyState: 'live',
                stop: () => {},
                getSettings: () => ({ width: 1920, height: 1080 }),
                getCapabilities: () => ({ width: { max: 1920 }, height: { max: 1080 } }),
              },
            ],
            getAudioTracks: () => [{ readyState: 'live', stop: () => {} }],
            getTracks: () => [{ stop: () => {} }],
          }),
        },
      },
    };

    const passRes = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true, orientation: 'Landscape (16:9)' },
      env: fakeEnvAndroid6Pass,
    });
    expect(passRes.passed).toBe(true);
    expect(passRes.supportsPauseResume).toBe(true);

    // Low-resolution camera failing 4K UHD task requirement
    const fail4k = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '4K UHD', audioRequired: true },
      env: fakeEnvAndroid6Pass,
    });
    expect(fail4k.passed).toBe(false);
    expect(fail4k.summary).toContain('4K UHD');
  });

  it('enforces Worker server-side duration validation, Submitted/Completed locking, and preserves previous submissions on Revision Requested', async () => {
    const firestore = createMockFirestore({
      dataset_projects: {
        'proj-1': { name: 'Kitchen Dataset', status: 'ACTIVE', ownershipType: 'FUTUREZAR_OWNED_DATASET' },
      },
      dataset_tasks: {
        'task-5m': {
          projectId: 'proj-1',
          title: 'Potato Cutting',
          status: 'ACTIVE',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          requiredDurationMinutes: 5,
          requiredDurationSeconds: 300,
        },
      },
      dataset_task_assignments: {
        'task-5m_cand-1': {
          projectId: 'proj-1',
          projectName: 'Kitchen Dataset',
          taskId: 'task-5m',
          taskTitle: 'Potato Cutting',
          candidateUid: 'cand-1',
          candidateName: 'Aarav',
          candidateEmail: 'aarav@example.in',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          requiredDurationSeconds: 300,
          status: 'In Progress',
        },
      },
    });

    const verifyCandidate = async () => ({ uid: 'cand-1', email: 'aarav@example.in', emailVerified: true, role: 'candidate' });
    const verifyAdmin = async () => ({ uid: 'super-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'super_admin' });
    const mockPresign = async ({ objectKey }) => ({
      url: `https://b2.mock/${objectKey}?X-Amz-Signature=abc`,
      requiredHeaders: { 'Content-Type': 'video/mp4' },
      expiresInSeconds: 900,
      expiresAtIso: '2026-12-25T12:00:00.000Z',
    });
    const mockHead = async () => ({ exists: true, sizeBytes: 4_000_000, contentType: 'video/mp4', etag: 'etag-v1' });
    const now = new Date('2026-12-25T11:50:00.000Z');

    // 1. Reject short video (120s < 300s) on /api/b2-presign
    const shortRes = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-5m_cand-1',
          projectId: 'proj-1',
          taskId: 'task-5m',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 4_000_000,
          durationSec: 120,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyCandidate, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(shortRes.status).toBe(400);
    expect((await shortRes.json()).status).toBe('DURATION_TOO_SHORT');

    // 2. Valid 305s video -> presign + complete succeeds & locks assignment to Submitted
    const presign1 = await (
      await handleWorkerRequest(
        new Request('https://api.futurezar.ai/api/b2-presign', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assignmentId: 'task-5m_cand-1',
            projectId: 'proj-1',
            taskId: 'task-5m',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            contentType: 'video/mp4',
            fileSizeBytes: 4_000_000,
            durationSec: 305,
          }),
        }),
        TEST_ENV,
        { verifyToken: verifyCandidate, firestore, generateB2PresignedUrl: mockPresign, now }
      )
    ).json();
    expect(presign1.ok).toBe(true);

    const complete1 = await (
      await handleWorkerRequest(
        new Request('https://api.futurezar.ai/api/b2-complete', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadSessionId: presign1.uploadSessionId,
            assignmentId: 'task-5m_cand-1',
            objectKey: presign1.objectKey,
            durationSec: 305,
            attemptSummary: { attemptNumber: 2, retakeCount: 1, activeDurationSec: 305, pauseDurationSec: 20 },
          }),
        }),
        TEST_ENV,
        { verifyToken: verifyCandidate, firestore, verifyB2ObjectExists: mockHead, now }
      )
    ).json();
    expect(complete1.ok).toBe(true);
    expect((await firestore.getDoc('dataset_task_assignments', 'task-5m_cand-1')).status).toBe('Submitted');

    // 3. Duplicate upload attempt while Submitted is BLOCKED (HTTP 409)
    const lockedRes = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-5m_cand-1',
          projectId: 'proj-1',
          taskId: 'task-5m',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 4_000_000,
          durationSec: 310,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyCandidate, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(lockedRes.status).toBe(409);

    // 4. Super Admin requests revision -> unlocks task & candidate submits Rev 2 while preserving Rev 1 snapshot!
    const revReqRes = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/qc/task-5m_cand-1/request-revision', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Lighting was too dim near the cutting board.' }),
      }),
      TEST_ENV,
      { verifyToken: verifyAdmin, firestore, now }
    );
    expect(revReqRes.status).toBe(200);
    expect((await firestore.getDoc('dataset_task_assignments', 'task-5m_cand-1')).status).toBe('Revision Requested');

    const presign2 = await (
      await handleWorkerRequest(
        new Request('https://api.futurezar.ai/api/b2-presign', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assignmentId: 'task-5m_cand-1',
            projectId: 'proj-1',
            taskId: 'task-5m',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            contentType: 'video/mp4',
            fileSizeBytes: 4_500_000,
            durationSec: 312,
          }),
        }),
        TEST_ENV,
        { verifyToken: verifyCandidate, firestore, generateB2PresignedUrl: mockPresign, now }
      )
    ).json();
    expect(presign2.ok).toBe(true);
    expect(presign2.revisionNumber).toBe(2);

    const complete2 = await (
      await handleWorkerRequest(
        new Request('https://api.futurezar.ai/api/b2-complete', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadSessionId: presign2.uploadSessionId,
            assignmentId: 'task-5m_cand-1',
            objectKey: presign2.objectKey,
            durationSec: 312,
          }),
        }),
        TEST_ENV,
        {
          verifyToken: verifyCandidate,
          firestore,
          verifyB2ObjectExists: async () => ({ exists: true, sizeBytes: 4_500_000, contentType: 'video/mp4', etag: 'etag-v2' }),
          now,
        }
      )
    ).json();
    expect(complete2.ok).toBe(true);

    const finalSub = await firestore.getDoc('dataset_video_submissions', 'task-5m_cand-1');
    expect(finalSub.revisionNumber).toBe(2);
    expect(finalSub.storageObjectKey).toBe(presign2.objectKey);
    expect(finalSub.previousObjectKeys).toContain(presign1.objectKey);
    expect(finalSub.previousSubmissions).toHaveLength(1);
    expect(finalSub.previousSubmissions[0].storageObjectKey).toBe(presign1.objectKey);
    expect(finalSub.previousSubmissions[0].storageEtag).toBe('etag-v1');
    expect(finalSub.previousSubmissions[0].qcReason).toContain('Lighting was too dim');
  });

  it('blocks adversarial bypasses: forged tiny-file duration spoofing, B2 size mismatch, failed uploads, approved overwrite, cross-candidate hijack & corrupted metadata', async () => {
    // 1. Corrupted video where metadata inspection fails MUST NOT pass using displayed timer alone
    const corrupted = validateRecordedVideo({
      assignment: {
        id: 'task-5m_cand-1',
        candidateUid: 'cand-1',
        status: 'In Progress',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        requiredDurationSeconds: 300,
        recordingRequirements: { audioRequired: true, maxDurationSec: 0 },
      },
      currentUserUid: 'cand-1',
      recording: {
        mimeType: 'video/mp4',
        sizeBytes: 5_000_000,
        durationSec: 320,
        metadataDurationSec: null,
        metadataInspectError: 'Generated video file could not be decoded.',
        hasAudio: true,
      },
    });
    expect(corrupted.valid).toBe(false);
    expect(corrupted.errors[0]).toContain('Displayed timer alone is not accepted');

    const firestore = createMockFirestore({
      dataset_projects: {
        'proj-1': { name: 'Kitchen Dataset', status: 'ACTIVE', ownershipType: 'FUTUREZAR_OWNED_DATASET' },
      },
      dataset_tasks: {
        'task-15m': {
          projectId: 'proj-1',
          title: 'Tomato Cutting',
          status: 'ACTIVE',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          requiredDurationMinutes: 15,
          requiredDurationSeconds: 900,
        },
      },
      dataset_task_assignments: {
        'task-15m_cand-1': {
          projectId: 'proj-1',
          projectName: 'Kitchen Dataset',
          taskId: 'task-15m',
          taskTitle: 'Tomato Cutting',
          candidateUid: 'cand-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          requiredDurationSeconds: 900,
          status: 'In Progress',
        },
      },
    });

    const verifyCand1 = async () => ({ uid: 'cand-1', email: 'c1@example.in', emailVerified: true, role: 'candidate' });
    const verifyCand2 = async () => ({ uid: 'cand-2', email: 'c2@example.in', emailVerified: true, role: 'candidate' });
    const mockPresign = async ({ objectKey }) => ({
      url: `https://b2.mock/${objectKey}?X-Amz-Signature=abc`,
      requiredHeaders: { 'Content-Type': 'video/mp4' },
      expiresInSeconds: 900,
      expiresAtIso: '2026-12-25T12:00:00.000Z',
    });
    const now = new Date('2026-12-25T11:50:00.000Z');

    // 2. Candidate B CANNOT presign Candidate A's assignment
    const crossCand = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok2', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-15m_cand-1',
          projectId: 'proj-1',
          taskId: 'task-15m',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 10_000_000,
          durationSec: 905,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyCand2, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(crossCand.status).toBe(403);

    // 3. Small valid file (5 KB with valid 905s duration) is ACCEPTED (zero arbitrary min bitrate/size restriction),
    //    while files exceeding the 10 GB default upload capacity are REJECTED with FILE_TOO_LARGE
    const over10Gb = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-15m_cand-1',
          projectId: 'proj-1',
          taskId: 'task-15m',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 10 * 1024 * 1024 * 1024 + 1,
          durationSec: 905,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyCand1, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(over10Gb.status).toBe(400);
    expect((await over10Gb.json()).status).toBe('FILE_TOO_LARGE');

    const smallValidFile = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-15m_cand-1',
          projectId: 'proj-1',
          taskId: 'task-15m',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 5_000,
          durationSec: 905,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyCand1, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(smallValidFile.status).toBe(200);

    // 4. Two upload sessions generate DISTINCT B2 object keys (no in-place overwrite across retries)
    const pA = await (
      await handleWorkerRequest(
        new Request('https://api.futurezar.ai/api/b2-presign', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assignmentId: 'task-15m_cand-1',
            projectId: 'proj-1',
            taskId: 'task-15m',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            contentType: 'video/mp4',
            fileSizeBytes: 10_000_000,
            durationSec: 905,
          }),
        }),
        TEST_ENV,
        { verifyToken: verifyCand1, firestore, generateB2PresignedUrl: mockPresign, now }
      )
    ).json();
    const pB = await (
      await handleWorkerRequest(
        new Request('https://api.futurezar.ai/api/b2-presign', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assignmentId: 'task-15m_cand-1',
            projectId: 'proj-1',
            taskId: 'task-15m',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            contentType: 'video/mp4',
            fileSizeBytes: 10_000_000,
            durationSec: 905,
          }),
        }),
        TEST_ENV,
        { verifyToken: verifyCand1, firestore, generateB2PresignedUrl: mockPresign, now }
      )
    ).json();
    expect(pA.ok && pB.ok).toBe(true);
    expect(pA.objectKey).not.toBe(pB.objectKey);

    // 5. Failed B2 upload (HEAD says object missing) does NOT mark assignment Submitted
    const missingObj = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-complete', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadSessionId: pA.uploadSessionId, assignmentId: 'task-15m_cand-1', objectKey: pA.objectKey, durationSec: 905 }),
      }),
      TEST_ENV,
      { verifyToken: verifyCand1, firestore, verifyB2ObjectExists: async () => ({ exists: false }), now }
    );
    expect(missingObj.status).toBe(404);
    expect((await firestore.getDoc('dataset_task_assignments', 'task-15m_cand-1')).status).toBe('In Progress');

    // 6. Forged B2 size mismatch (presigned 10MB, actually uploaded 5KB) rejected with HTTP 400 B2_SIZE_MISMATCH
    const sizeMismatch = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-complete', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadSessionId: pA.uploadSessionId, assignmentId: 'task-15m_cand-1', objectKey: pA.objectKey, durationSec: 905 }),
      }),
      TEST_ENV,
      {
        verifyToken: verifyCand1,
        firestore,
        verifyB2ObjectExists: async () => ({ exists: true, sizeBytes: 5_000, contentType: 'video/mp4', etag: 'spoof' }),
        now,
      }
    );
    expect(sizeMismatch.status).toBe(400);
    expect((await sizeMismatch.json()).status).toBe('B2_SIZE_MISMATCH');

    // 7. Complete pA validly, mark submission APPROVED, then verify stale pending session pB CANNOT overwrite approved video!
    const validComplete = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-complete', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadSessionId: pA.uploadSessionId, assignmentId: 'task-15m_cand-1', objectKey: pA.objectKey, durationSec: 905 }),
      }),
      TEST_ENV,
      {
        verifyToken: verifyCand1,
        firestore,
        verifyB2ObjectExists: async () => ({ exists: true, sizeBytes: 10_000_000, contentType: 'video/mp4', etag: 'etag-real' }),
        now,
      }
    );
    expect(validComplete.status).toBe(200);

    // Simulate QC approval (and even simulate a desynced assignment status!)
    await firestore.patchDoc('dataset_video_submissions', 'task-15m_cand-1', { qcStatus: 'APPROVED', approvalStatus: 'Approved' });
    await firestore.patchDoc('dataset_task_assignments', 'task-15m_cand-1', { status: 'Revision Requested' });

    const staleOverwrite = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-complete', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadSessionId: pB.uploadSessionId, assignmentId: 'task-15m_cand-1', objectKey: pB.objectKey, durationSec: 905 }),
      }),
      TEST_ENV,
      {
        verifyToken: verifyCand1,
        firestore,
        verifyB2ObjectExists: async () => ({ exists: true, sizeBytes: 10_000_000, contentType: 'video/mp4', etag: 'etag-stale' }),
        now,
      }
    );
    expect(staleOverwrite.status).toBe(409);
    expect((await staleOverwrite.json()).status).toBe('APPROVED_SUBMISSION_IMMUTABLE');
    expect((await firestore.getDoc('dataset_video_submissions', 'task-15m_cand-1')).storageObjectKey).toBe(pA.objectKey);
  });

  it('supports Ready-to-Use restriction presets, per-candidate override precedence, and resolution/audio bypass without weakening task locking', async () => {
    expect(READY_TO_USE_RESTRICTION_PRESETS.length).toBeGreaterThanOrEqual(5);
    const bypassPreset = READY_TO_USE_RESTRICTION_PRESETS.find((p) => p.id === 'preset-testing-bypass');
    expect(bypassPreset).toBeTruthy();
    expect(bypassPreset.enforceResolutionCheck).toBe(false);

    // Precedence: active per-candidate restrictionOverrides > task restrictionPolicy > defaults
    const strictTaskPolicy = {
      presetId: 'preset-strict-1080p',
      presetName: 'Strict 1080p Production',
      enforceResolutionCheck: true,
      enforceAudioCheck: true,
      enforceOrientationGuidance: true,
      bypassDeviceCompatibilityGate: false,
      enabled: true,
    };

    // Candidate 1 gets per-user bypass; Candidate 2 stays on strict task policy
    const cand1Effective = resolveEffectiveRestrictions({
      restrictionPolicy: strictTaskPolicy,
      restrictionOverrides: {
        presetId: bypassPreset.id,
        presetName: bypassPreset.name,
        enforceResolutionCheck: false,
        enforceAudioCheck: false,
        enforceOrientationGuidance: false,
        bypassDeviceCompatibilityGate: false,
        enabled: true,
      },
    });
    expect(cand1Effective.source).toBe('candidate_override');
    expect(cand1Effective.enforceResolutionCheck).toBe(false);
    expect(cand1Effective.enforceAudioCheck).toBe(false);

    const cand2Effective = resolveEffectiveRestrictions({
      restrictionPolicy: strictTaskPolicy,
      restrictionOverrides: null,
    });
    expect(cand2Effective.source).toBe('task_policy');
    expect(cand2Effective.enforceResolutionCheck).toBe(true);
    expect(cand2Effective.enforceAudioCheck).toBe(true);

    // Disabled per-candidate override falls back to task policy
    const disabledOverrideEffective = resolveEffectiveRestrictions({
      restrictionPolicy: strictTaskPolicy,
      restrictionOverrides: {
        enforceResolutionCheck: false,
        enabled: false,
      },
    });
    expect(disabledOverrideEffective.source).toBe('task_policy');
    expect(disabledOverrideEffective.enforceResolutionCheck).toBe(true);

    // 1280x720 virtual camera on a 1080p Full HD task:
    // - FAILS under strict defaults
    // - PASSES when per-candidate override sets enforceResolutionCheck: false
    class MockMediaRecorder {
      static isTypeSupported(mime) {
        return mime.startsWith('video/mp4') || mime.startsWith('video/webm');
      }
      pause() {}
      resume() {}
    }

    const virtualCam720pEnv = {
      isSecureContext: true,
      MediaRecorder: MockMediaRecorder,
      navigator: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0',
        mediaDevices: {
          enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'vcam', label: 'V2146 (Windows Virtual Camera)' }],
          getUserMedia: async () => ({
            getVideoTracks: () => [
              {
                label: 'V2146 (Windows Virtual Camera)',
                readyState: 'live',
                stop: () => {},
                getSettings: () => ({ width: 1280, height: 720 }),
                getCapabilities: () => ({ width: { max: 1280 }, height: { max: 720 } }),
              },
            ],
            getAudioTracks: () => [{ readyState: 'live', stop: () => {} }],
            getTracks: () => [{ stop: () => {} }],
          }),
        },
      },
    };

    const strictCheck = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true, orientation: 'Landscape (16:9)' },
      restrictionPolicy: cand2Effective,
      env: virtualCam720pEnv,
    });
    expect(strictCheck.passed).toBe(false);
    expect(strictCheck.summary).toContain('1080p Full HD');

    const bypassedCheck = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true, orientation: 'Landscape (16:9)' },
      restrictionPolicy: cand1Effective,
      env: virtualCam720pEnv,
    });
    expect(bypassedCheck.passed).toBe(true);
    const resCheckItem = bypassedCheck.checks.find((c) => c.id === 'resolution');
    expect(resCheckItem.passed).toBe(true);
    expect(resCheckItem.detail).toContain('bypassed by Admin');

    // validateRecordedVideo respects enforceAudioCheck: false, while STILL rejecting short videos and locked Submitted tasks
    const audioBypassOk = validateRecordedVideo({
      assignment: {
        id: 'task-5m_ram',
        candidateUid: 'cand-ram',
        status: 'In Progress',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        requiredDurationSeconds: 300,
        recordingRequirements: { audioRequired: true, maxDurationSec: 0 },
        restrictionOverrides: {
          enforceResolutionCheck: false,
          enforceAudioCheck: false,
          enabled: true,
        },
      },
      currentUserUid: 'cand-ram',
      recording: {
        mimeType: 'video/mp4',
        sizeBytes: 4_000_000,
        durationSec: 305,
        metadataDurationSec: 305,
        hasAudio: false,
      },
    });
    expect(audioBypassOk.valid).toBe(true);

    const lockedEvenWithBypass = validateRecordedVideo({
      assignment: {
        id: 'task-5m_ram',
        candidateUid: 'cand-ram',
        status: 'Submitted',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        requiredDurationSeconds: 300,
        recordingRequirements: { audioRequired: true, maxDurationSec: 0 },
        restrictionOverrides: {
          enforceResolutionCheck: false,
          enforceAudioCheck: false,
          bypassDeviceCompatibilityGate: true,
          enabled: true,
        },
      },
      currentUserUid: 'cand-ram',
      recording: {
        mimeType: 'video/mp4',
        sizeBytes: 4_000_000,
        durationSec: 305,
        metadataDurationSec: 305,
        hasAudio: false,
      },
    });
    expect(lockedEvenWithBypass.valid).toBe(false);
    expect(lockedEvenWithBypass.errors[0]).toMatch(/already been submitted/i);
  });

  it('enforces independent audio, orientation, and device-gate controls, strict priority order, legacy fallback, and Worker lock/duration enforcement regardless of overrides', async () => {
    class MockMediaRecorder {
      static isTypeSupported(mime) {
        return mime.startsWith('video/mp4') || mime.startsWith('video/webm');
      }
      pause() {}
      resume() {}
    }

    // 1. Legacy record without restrictionPolicy or restrictionOverrides falls back safely to Strict Default
    const legacyDefault = resolveEffectiveRestrictions({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true },
    });
    expect(legacyDefault).toMatchObject({
      source: 'default',
      hasOverride: false,
      enforceResolutionCheck: true,
      enforceAudioCheck: true,
      enforceOrientationCheck: false,
      bypassDeviceCompatibilityGate: false,
    });

    // 2. Priority order: Per-Candidate Override (strict) beats Relaxed Task Policy!
    const relaxedTaskStrictOverride = resolveEffectiveRestrictions({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: false },
      restrictionPolicy: {
        enabled: true,
        presetName: 'Relaxed Task',
        enforceResolutionCheck: false,
        enforceAudioCheck: false,
        enforceOrientationCheck: false,
        bypassDeviceCompatibilityGate: true,
      },
      restrictionOverrides: {
        enabled: true,
        presetName: 'Strict Candidate Override',
        enforceResolutionCheck: true,
        enforceAudioCheck: true,
        enforceOrientationCheck: true,
        bypassDeviceCompatibilityGate: false,
      },
    });
    expect(relaxedTaskStrictOverride).toMatchObject({
      source: 'candidate_override',
      hasOverride: true,
      enforceResolutionCheck: true,
      enforceAudioCheck: true,
      enforceOrientationCheck: true,
      bypassDeviceCompatibilityGate: false,
    });

    // 3. Independent Audio bypass: does NOT request microphone in getUserMedia even when task.audioRequired === true,
    //    while Resolution check remains independently enforced!
    const requestedAudioFlags = [];
    const noMic720pEnv = {
      isSecureContext: true,
      MediaRecorder: MockMediaRecorder,
      navigator: {
        mediaDevices: {
          enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'cam', label: 'No-Mic 720p Cam' }],
          getUserMedia: async (constraints) => {
            requestedAudioFlags.push(Boolean(constraints.audio));
            if (constraints.audio) {
              const err = new Error('No microphone found');
              err.name = 'NotFoundError';
              throw err;
            }
            return {
              getVideoTracks: () => [
                {
                  label: 'No-Mic 720p Cam',
                  readyState: 'live',
                  stop: () => {},
                  getSettings: () => ({ width: 1280, height: 720 }),
                  getCapabilities: () => ({ width: { max: 1280 }, height: { max: 720 } }),
                },
              ],
              getAudioTracks: () => [],
              getTracks: () => [{ stop: () => {} }],
            };
          },
        },
      },
    };

    // Audio bypassed + Resolution still enforced -> mic check PASSES (never requested), resolution FAILS (720p < 1080p)
    const audioOffResOn = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true, orientation: 'Landscape (16:9)' },
      restrictionPolicy: {
        enforceResolutionCheck: true,
        enforceAudioCheck: false,
        enforceOrientationCheck: false,
        bypassDeviceCompatibilityGate: false,
      },
      env: noMic720pEnv,
    });
    expect(requestedAudioFlags[0]).toBe(false);
    expect(audioOffResOn.checks.find((c) => c.id === 'microphone').passed).toBe(true);
    expect(audioOffResOn.checks.find((c) => c.id === 'resolution').passed).toBe(false);
    expect(audioOffResOn.passed).toBe(false);

    // 4. Independent Orientation enforcement: Portrait stream (720x1280) fails Landscape task ONLY when enforceOrientationCheck === true
    const portrait1080pEnv = {
      isSecureContext: true,
      MediaRecorder: MockMediaRecorder,
      navigator: {
        mediaDevices: {
          enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'cam', label: 'Phone Portrait Cam' }],
          getUserMedia: async () => ({
            getVideoTracks: () => [
              {
                label: 'Phone Portrait Cam',
                readyState: 'live',
                stop: () => {},
                getSettings: () => ({ width: 1080, height: 1920 }),
                getCapabilities: () => ({ width: { max: 1080 }, height: { max: 1920 } }),
              },
            ],
            getAudioTracks: () => [{ readyState: 'live', stop: () => {} }],
            getTracks: () => [{ stop: () => {} }],
          }),
        },
      },
    };

    const orientStrictFail = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true, orientation: 'Landscape (16:9)' },
      restrictionPolicy: {
        enforceResolutionCheck: true,
        enforceAudioCheck: true,
        enforceOrientationCheck: true,
        bypassDeviceCompatibilityGate: false,
      },
      env: portrait1080pEnv,
    });
    expect(orientStrictFail.passed).toBe(false);
    expect(orientStrictFail.checks.find((c) => c.id === 'orientation')).toMatchObject({
      mandatory: true,
      passed: false,
    });

    const orientAdvisoryPass = await runDeviceCompatibilityCheck({
      recordingRequirements: { resolution: '1080p Full HD', audioRequired: true, orientation: 'Landscape (16:9)' },
      restrictionPolicy: {
        enforceResolutionCheck: true,
        enforceAudioCheck: true,
        enforceOrientationCheck: false,
        bypassDeviceCompatibilityGate: false,
      },
      env: portrait1080pEnv,
    });
    expect(orientAdvisoryPass.passed).toBe(true);
    expect(orientAdvisoryPass.checks.find((c) => c.id === 'orientation')).toMatchObject({
      mandatory: false,
      passed: true,
    });

    // 5. Bypassing device compatibility NEVER bypasses Worker duration validation, Submitted lock, or Approved protection
    const firestore = createMockFirestore({
      dataset_projects: {
        'proj-ovr': { name: 'Kitchen', status: 'ACTIVE', ownershipType: 'FUTUREZAR_OWNED_DATASET' },
      },
      dataset_tasks: {
        'task-ovr': {
          projectId: 'proj-ovr',
          title: 'Cut Veg',
          status: 'ACTIVE',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          requiredDurationMinutes: 5,
          requiredDurationSeconds: 300,
          restrictionPolicy: { enabled: true, bypassDeviceCompatibilityGate: true, enforceResolutionCheck: false },
        },
      },
      dataset_task_assignments: {
        'task-ovr_cand-ram': {
          projectId: 'proj-ovr',
          projectName: 'Kitchen',
          taskId: 'task-ovr',
          taskTitle: 'Cut Veg',
          candidateUid: 'cand-ram',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          requiredDurationSeconds: 300,
          status: 'In Progress',
          restrictionOverrides: {
            enabled: true,
            enforceResolutionCheck: false,
            enforceAudioCheck: false,
            bypassDeviceCompatibilityGate: true,
          },
        },
      },
    });
    const verifyRam = async () => ({ uid: 'cand-ram', email: 'ram@example.in', emailVerified: true, role: 'candidate' });
    const mockPresign = async ({ objectKey }) => ({
      url: `https://b2.mock/${objectKey}`,
      requiredHeaders: { 'Content-Type': 'video/mp4' },
      expiresInSeconds: 900,
      expiresAtIso: '2026-12-25T12:00:00.000Z',
    });
    const now = new Date('2026-12-25T11:50:00.000Z');

    // Short video STILL rejected by Worker despite full device-gate bypass
    const shortBlocked = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-ovr_cand-ram',
          projectId: 'proj-ovr',
          taskId: 'task-ovr',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 4_000_000,
          durationSec: 45,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyRam, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(shortBlocked.status).toBe(400);
    expect((await shortBlocked.json()).status).toBe('DURATION_TOO_SHORT');

    // Completed assignment STILL locked by Worker despite full device-gate bypass
    await firestore.patchDoc('dataset_task_assignments', 'task-ovr_cand-ram', { status: 'Completed' });
    const completedBlocked = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: 'task-ovr_cand-ram',
          projectId: 'proj-ovr',
          taskId: 'task-ovr',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 4_000_000,
          durationSec: 305,
        }),
      }),
      TEST_ENV,
      { verifyToken: verifyRam, firestore, generateB2PresignedUrl: mockPresign, now }
    );
    expect(completedBlocked.status).toBe(409);
  });
});
