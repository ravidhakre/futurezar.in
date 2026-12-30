import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  QUALITY_STATES,
  TASK_QUALITY_PROFILES,
  analyzeFramePixels,
  buildPostRecordingQualityReport,
  buildQualityHintsFromFrame,
  createLiveQualityMonitor,
  resolveTaskQualityProfile,
} from '../../src/services/videoQualityAnalyzer';
import {
  CANDIDATE_APPEAL_WINDOW_MS,
  resolveTaskAppealState,
} from '../../src/services/videoQcService';
import {
  QC_ASSIGNMENT_STATUSES,
  computeActiveWorkloadsByReviewer,
  computeQcTeamMetrics,
  computeSuperAdminQcQueueSummary,
  selectEligibleQcReviewer,
} from '../../workers/futurezar-api/src/qcAssignmentEngine.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

// ============================================================================
// Synthetic RGBA Frame Generators (deterministic computer-vision test fixtures)
// ============================================================================
const TEST_W = 96;
const TEST_H = 54;

function createSolidFrame(r, g, b, width = TEST_W, height = TEST_H) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

/**
 * Generates a sharp, well-lit textured scene with crisp edges in both center and borders.
 * Optional shiftX / shiftY translates the entire frame (simulates whole-frame camera shake).
 * Optional centerOffset moves ONLY pixels inside the middle 3x3 zone (simulates localized hand movement).
 */
function createSharpSceneFrame({
  width = TEST_W,
  height = TEST_H,
  shiftX = 0,
  shiftY = 0,
  centerOffset = 0,
  baseBrightness = 128,
  contrast = 52,
} = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  const cxStart = Math.floor(width / 3);
  const cxEnd = Math.floor((width * 2) / 3);
  const cyStart = Math.floor(height / 3);
  const cyEnd = Math.floor((height * 2) / 3);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inCenter = x >= cxStart && x < cxEnd && y >= cyStart && y < cyEnd;
      const sx = x + shiftX + (inCenter ? centerOffset : 0);
      const sy = y + shiftY;
      const checker = ((Math.floor(sx / 3) + Math.floor(sy / 3)) % 2 === 0 ? 1 : -1) * contrast;
      const fineDetail = ((sx + sy) % 2 === 0 ? 1 : -1) * Math.round(contrast * 0.45);
      const lum = Math.max(15, Math.min(240, baseBrightness + checker + fineDetail));
      const idx = (y * width + x) * 4;
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = lum;
      data[idx + 3] = 255;
    }
  }
  return data;
}

// ============================================================================
// Mock Firestore Store for Cloudflare Worker Module B Integration Tests
// ============================================================================
const TEST_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  PRESIGN_PUT_TTL_SECONDS: '900',
  PRESIGN_GET_TTL_SECONDS: '300',
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES: String(10 * 1024 * 1024 * 1024),
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_BUCKET_NAME: 'futurezar-private-datasets',
  B2_KEY_ID: '004testkeyid123456',
  B2_APPLICATION_KEY: 'K004supersecretmockkeyvalue999',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    project_id: 'futurezar-b9ba2',
    client_email: 'worker@futurezar-b9ba2.iam.gserviceaccount.com',
    private_key: 'MOCK_PRIVATE_KEY',
  }),
};

function createSmartMockFirestore(initialCollections = {}) {
  const store = new Map();
  let versionCounter = 1;

  for (const [colName, docs] of Object.entries(initialCollections)) {
    const colMap = new Map();
    for (const [docId, data] of Object.entries(docs)) {
      colMap.set(docId, {
        ...structuredClone(data),
        _updateTime: `2026-12-26T00:00:${String(versionCounter++).padStart(2, '0')}Z`,
      });
    }
    store.set(colName, colMap);
  }

  return {
    configured: true,
    store,
    async getDoc(colName, docId) {
      const col = store.get(colName);
      if (!col || !col.has(docId)) return null;
      return { id: docId, ...structuredClone(col.get(docId)) };
    },
    async listDocs(colName) {
      const col = store.get(colName);
      if (!col) return [];
      return Array.from(col.entries()).map(([id, data]) => ({ id, ...structuredClone(data) }));
    },
    async setDoc(colName, docId, data) {
      if (!store.has(colName)) store.set(colName, new Map());
      store.get(colName).set(docId, {
        ...structuredClone(data),
        _updateTime: `2026-12-26T00:01:${String(versionCounter++).padStart(2, '0')}Z`,
      });
      return true;
    },
    async commitWrites(operations) {
      for (const op of operations) {
        const col = store.get(op.collection);
        const existing = col?.get(op.docId);
        if (op.type === 'create' && existing) {
          throw Object.assign(new Error(`Document ${op.collection}/${op.docId} already exists.`), {
            code: 'FIRESTORE_PRECONDITION_FAILED',
            httpStatus: 409,
          });
        }
        if (op.updateTime && existing?._updateTime && existing._updateTime !== op.updateTime) {
          throw Object.assign(new Error(`Precondition updateTime mismatch on ${op.collection}/${op.docId}.`), {
            code: 'FIRESTORE_PRECONDITION_FAILED',
            httpStatus: 409,
          });
        }
      }

      for (const op of operations) {
        if (!store.has(op.collection)) store.set(op.collection, new Map());
        const col = store.get(op.collection);
        const nextUpdateTime = `2026-12-26T00:02:${String(versionCounter++).padStart(2, '0')}Z`;
        if (op.type === 'patch') {
          const prev = col.get(op.docId) || {};
          col.set(op.docId, { ...prev, ...structuredClone(op.data), _updateTime: nextUpdateTime });
        } else {
          col.set(op.docId, { ...structuredClone(op.data), _updateTime: nextUpdateTime });
        }
      }
      return true;
    },
  };
}

function makeWorkerRequest(pathname, { method = 'POST', body = null, token = 'tok' } = {}) {
  return new Request(`https://api.futurezar.ai${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
}

function createTokenVerifier(map) {
  return async (token) => {
    const user = map[token];
    if (!user) throw Object.assign(new Error('Invalid token'), { code: 'UNAUTHENTICATED', httpStatus: 401 });
    return { emailVerified: true, ...user };
  };
}

// ============================================================================
// MODULE A — Intelligent Browser-Side Video Quality Control Tests
// ============================================================================
describe('Module A — Browser-Side Video Quality Control (CV + Task Profiles)', () => {
  it('detects stable sharp well-lit frame as GOOD with zero critical issues', () => {
    const profile = resolveTaskQualityProfile({ title: 'Tomato Cutting', category: 'Kitchen' });
    expect(profile.id).toBe('VEGETABLE_CUTTING');

    const monitor = createLiveQualityMonitor({ profile });
    const frame1 = createSharpSceneFrame({ shiftX: 0, shiftY: 0 });
    const frame2 = createSharpSceneFrame({ shiftX: 0, shiftY: 0 });
    const r1 = monitor.ingestFramePixels(frame1, TEST_W, TEST_H);
    const r2 = monitor.ingestFramePixels(frame2, TEST_W, TEST_H);

    expect(r1.frame.ok).toBe(true);
    expect(r2.frame.isLowLight).toBe(false);
    expect(r2.frame.isOverexposed).toBe(false);
    expect(r2.frame.isBlurry).toBe(false);
    expect(r2.frame.isObstructed).toBe(false);
    expect(r2.frame.isShaking).toBe(false);
    expect(r2.topHint).toBeNull();

    const report = buildPostRecordingQualityReport({
      taskOrAssignment: {
        taskTitle: 'Tomato Cutting',
        recordingRequirements: { qualityProfileId: 'VEGETABLE_CUTTING', requireAudio: true },
      },
      recording: {
        width: 1920,
        height: 1080,
        frameRate: 30,
        actualBitrateBps: 4_500_000,
        sizeBytes: 18 * 1024 * 1024,
        durationSec: 65,
        codec: 'vp9',
        hasAudio: true,
      },
      monitorSummary: monitor.getSummary(),
      audioRequired: true,
    });

    expect(report.state).toBe(QUALITY_STATES.GOOD);
    expect(report.technicalQualityScore).toBeGreaterThanOrEqual(82);
    expect(report.originalVideoPreserved).toBe(true);
    expect(report.taskExecutionQuality.status).toBe('MANUAL_QC_REQUIRED');
    expect(report.datasetSuitability).toBe('READY_FOR_REVIEW');
  });

  it('detects low light, overexposure, blur/poor focus, and camera obstruction with plain-language tips', () => {
    const profile = TASK_QUALITY_PROFILES.VEGETABLE_CUTTING;

    const darkFrame = createSolidFrame(10, 10, 10);
    const darkMetrics = analyzeFramePixels(darkFrame, TEST_W, TEST_H, null, profile);
    expect(darkMetrics.isObstructed).toBe(true);
    expect(buildQualityHintsFromFrame(darkMetrics).some((h) => /covered|blocked/i.test(h.text))).toBe(true);

    const dimFrame = createSharpSceneFrame({ baseBrightness: 34, contrast: 14 });
    const dimMetrics = analyzeFramePixels(dimFrame, TEST_W, TEST_H, null, profile);
    expect(dimMetrics.isLowLight).toBe(true);
    expect(dimMetrics.isObstructed).toBe(false);
    expect(buildQualityHintsFromFrame(dimMetrics).some((h) => /improve lighting/i.test(h.text))).toBe(true);

    const blownOutFrame = createSolidFrame(248, 248, 248);
    const brightMetrics = analyzeFramePixels(blownOutFrame, TEST_W, TEST_H, null, profile);
    expect(brightMetrics.isOverexposed).toBe(true);
    expect(buildQualityHintsFromFrame(brightMetrics).some((h) => /glare|bright/i.test(h.text))).toBe(true);

    const flatBlurFrame = createSolidFrame(130, 130, 130);
    const blurMetrics = analyzeFramePixels(flatBlurFrame, TEST_W, TEST_H, null, profile);
    expect(blurMetrics.isBlurry).toBe(true);
    expect(buildQualityHintsFromFrame(blurMetrics).some((h) => /lens|refocus/i.test(h.text))).toBe(true);
  });

  it('distinguishes localized hand movement from whole-frame camera shake and disables stationary shake rules for WALKING', () => {
    const cuttingProfile = TASK_QUALITY_PROFILES.VEGETABLE_CUTTING;
    const walkingProfile = TASK_QUALITY_PROFILES.WALKING;

    const baseFrame = createSharpSceneFrame({ shiftX: 0, shiftY: 0, centerOffset: 0 });
    const baseAnalysis = analyzeFramePixels(baseFrame, TEST_W, TEST_H, null, cuttingProfile);

    // Localized hand movement: ONLY center zone changes; outer border stays steady
    const handMovedFrame = createSharpSceneFrame({ shiftX: 0, shiftY: 0, centerOffset: 3 });
    const handAnalysis = analyzeFramePixels(handMovedFrame, TEST_W, TEST_H, baseAnalysis.luma, cuttingProfile);
    expect(handAnalysis.hasLocalizedTaskMotion).toBe(true);
    expect(handAnalysis.isShaking).toBe(false);

    // Excessive whole-frame camera shake: entire scene shifts across all 9 zones
    const shakenFrame = createSharpSceneFrame({ shiftX: 3, shiftY: 0 });
    const shakeOnCutting = analyzeFramePixels(shakenFrame, TEST_W, TEST_H, baseAnalysis.luma, cuttingProfile);
    expect(shakeOnCutting.isShaking).toBe(true);
    expect(buildQualityHintsFromFrame(shakeOnCutting).some((h) => /stable/i.test(h.text))).toBe(true);

    // Same whole-frame motion on WALKING profile is expected and NOT flagged as stationary camera shake
    const shakeOnWalking = analyzeFramePixels(shakenFrame, TEST_W, TEST_H, baseAnalysis.luma, walkingProfile);
    expect(shakeOnWalking.isShaking).toBe(false);
  });

  it('resolves all task-specific quality profiles and flags POOR quality with clear reasons while preserving original video', () => {
    expect(resolveTaskQualityProfile({ title: 'Vegetable Washing Demo' }).id).toBe('VEGETABLE_WASHING');
    expect(resolveTaskQualityProfile({ title: 'Parcel Packing Station' }).id).toBe('PACKING');
    expect(resolveTaskQualityProfile({ title: 'Outdoor Walking Corridor' }).id).toBe('WALKING');
    expect(resolveTaskQualityProfile({ title: 'PCB Object Inspection' }).id).toBe('OBJECT_INSPECTION');
    expect(resolveTaskQualityProfile({ recordingRequirements: { qualityProfileId: 'WALKING' }, title: 'Tomato Cutting' }).id).toBe('WALKING');

    const originalBlob = new Blob(['raw-original-video-bytes'], { type: 'video/webm' });
    const report = buildPostRecordingQualityReport({
      taskOrAssignment: {
        taskTitle: 'Tomato Cutting',
        recordingRequirements: { qualityProfileId: 'VEGETABLE_CUTTING', requireAudio: true },
      },
      recording: {
        blob: originalBlob,
        width: 640,
        height: 360,
        frameRate: 15,
        actualBitrateBps: 350_000,
        sizeBytes: originalBlob.size,
        durationSec: 62,
        codec: 'vp8',
        hasAudio: false,
      },
      monitorSummary: {
        sampleCount: 10,
        avgBrightness: 22,
        avgSharpness: 4,
        lowLightRatio: 0.8,
        overexposedRatio: 0,
        blurryRatio: 0.9,
        shakeRatio: 0.7,
        obstructedRatio: 0,
        subjectMissingRatio: 0.6,
        localizedTaskMotionRatio: 0,
      },
      audioRequired: true,
    });

    expect(report.state).toBe(QUALITY_STATES.POOR);
    expect(report.datasetSuitability).toBe('RETAKE_RECOMMENDED');
    expect(report.reasons.length).toBeGreaterThanOrEqual(3);
    expect(report.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(report.originalVideoPreserved).toBe(true);
    expect(originalBlob.size).toBe('raw-original-video-bytes'.length);

    // Unsupported camera metadata fallback never throws
    const fallbackReport = buildPostRecordingQualityReport({
      recording: { durationSec: 60 },
      taskOrAssignment: {},
      monitorSummary: null,
      audioRequired: false,
    });
    expect([QUALITY_STATES.GOOD, QUALITY_STATES.WARNING, QUALITY_STATES.POOR]).toContain(fallbackReport.state);
    expect(fallbackReport.originalVideoPreserved).toBe(true);
  });

  it('accumulates lightweight live monitor warnings & summary cleanly without interrupting recording', () => {
    const warnings = [];
    const monitor = createLiveQualityMonitor({
      profile: TASK_QUALITY_PROFILES.PACKING,
      intervalMs: 2500,
      onWarningChange: (hint) => warnings.push(hint),
    });

    monitor.ingestFramePixels(createSharpSceneFrame(), TEST_W, TEST_H);
    monitor.ingestFramePixels(createSolidFrame(12, 12, 12), TEST_W, TEST_H);
    monitor.ingestFramePixels(createSharpSceneFrame(), TEST_W, TEST_H);
    monitor.ingestFramePixels(createSharpSceneFrame(), TEST_W, TEST_H);

    const summary = monitor.getSummary();
    expect(summary.sampleCount).toBe(4);
    expect(summary.obstructedRatio).toBeGreaterThan(0);
    expect(warnings.some((w) => w?.code === 'OBSTRUCTED')).toBe(true);
    expect(warnings[warnings.length - 1]).toBeNull(); // clears automatically once scene stabilizes!

    monitor.reset();
    expect(monitor.getSummary().sampleCount).toBe(0);
  });
});

// ============================================================================
// MODULE B — Pure QC Assignment Engine + Cloudflare Worker API Integration Tests
// ============================================================================
describe('Module B — QC Assignment Engine, Auto-Assign, Bulk Assign & Staff Isolation', () => {
  it('assigns by active status, capacity, skill match, lowest active workload, and round-robin tie-breaker', () => {
    const staffList = [
      { id: 'qc-inactive', uid: 'qc-inactive', fullName: 'Inactive QC', status: 'INACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 10 },
      { id: 'qc-unavail', uid: 'qc-unavail', fullName: 'On Leave QC', status: 'ACTIVE', qcAvailable: false, permissions: ['qc.review'], qcMaxActiveWorkload: 10 },
      { id: 'qc-hr', uid: 'qc-hr', fullName: 'HR Only', status: 'ACTIVE', permissions: ['candidates.view'] },
      { id: 'qc-full', uid: 'qc-full', fullName: 'Full QC', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 2, qcSkills: ['Hindi'] },
      { id: 'qc-a', uid: 'qc-a', fullName: 'QC Alpha', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 5, qcSkills: ['Hindi', 'Kitchen'] },
      { id: 'qc-b', uid: 'qc-b', fullName: 'QC Beta', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 5, qcSkills: ['Hindi', 'Kitchen'] },
    ];

    const submissions = [
      { id: 's1', qcStatus: 'PENDING_QC', qcAssignmentStatus: 'ASSIGNED', assignedQcUid: 'qc-full' },
      { id: 's2', qcStatus: 'PENDING_QC', qcAssignmentStatus: 'IN_REVIEW', assignedQcUid: 'qc-full' },
      { id: 's3', qcStatus: 'PENDING_QC', qcAssignmentStatus: 'ASSIGNED', assignedQcUid: 'qc-a' },
      { id: 's4', qcStatus: 'PENDING_QC', qcAssignmentStatus: 'ASSIGNED', assignedQcUid: 'qc-b' },
      { id: 's5', qcStatus: 'APPROVED', qcAssignmentStatus: 'COMPLETED', assignedQcUid: 'qc-a' },
    ];

    const activeCounts = computeActiveWorkloadsByReviewer(submissions);
    expect(activeCounts['qc-full']).toBe(2);
    expect(activeCounts['qc-a']).toBe(1);
    expect(activeCounts['qc-b']).toBe(1);

    // Round-robin tie-breaker when qc-a was last assigned → picks qc-b
    const pick1 = selectEligibleQcReviewer({
      staffList,
      activeCountsByUid: activeCounts,
      submission: { language: 'Hindi', taskTitle: 'Kitchen Cutting' },
      roundRobinState: { lastAssignedQcUid: 'qc-a' },
    });
    expect(pick1.assigned).toBe(true);
    expect(pick1.reviewer.uid).toBe('qc-b');

    // When all reviewers are at max capacity or inactive → leaves safely unassigned
    const pickFull = selectEligibleQcReviewer({
      staffList: staffList.filter((s) => s.uid === 'qc-full' || s.uid === 'qc-inactive'),
      activeCountsByUid: activeCounts,
      submission: { language: 'Hindi' },
    });
    expect(pickFull.assigned).toBe(false);
    expect(pickFull.reason).toBe('NO_ELIGIBLE_REVIEWER');

    const teamMetrics = computeQcTeamMetrics({ staffList, submissions });
    expect(teamMetrics.length).toBe(5); // excludes qc-hr (no qc.review permission)
    const queueSummary = computeSuperAdminQcQueueSummary({ staffList, submissions });
    expect(queueSummary.totalPendingQc).toBe(4);
    expect(queueSummary.activeQcStaff).toBe(3); // qc-full, qc-a, qc-b
  });

  it('auto-assigns on /api/b2-complete, persists qualityReport, and notifies Super Admin when no reviewer is available', async () => {
    const now = new Date('2026-12-26T10:00:00Z');
    const tokens = createTokenVerifier({
      cand: { uid: 'cand-1', email: 'cand1@test.in', role: 'candidate' },
    });

    // Case 1: Active QC staff available -> automatic assignment succeeds atomically
    const firestore1 = createSmartMockFirestore({
      system_config: {
        video_upload_config: { maxFileSizeBytes: 10 * 1024 * 1024 * 1024, maxVideoFileSizeGb: 10 },
      },
      staff_profiles: {
        'qc-1': { uid: 'qc-1', fullName: 'QC Priya', email: 'priya@futurezar.ai', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 5, qcSkills: ['Hindi'] },
        'qc-2': { uid: 'qc-2', fullName: 'QC Rohan', email: 'rohan@futurezar.ai', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 5, qcSkills: ['Tamil'] },
      },
      dataset_projects: {
        'proj-1': { name: 'Kitchen POV', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'ACTIVE', category: 'Kitchen' },
      },
      dataset_tasks: {
        'task-1': { projectId: 'proj-1', title: 'Tomato Cutting', status: 'ACTIVE', requiredDurationSeconds: 60 },
      },
      dataset_task_assignments: {
        'task-1_cand-1': {
          projectId: 'proj-1',
          projectName: 'Kitchen POV',
          taskId: 'task-1',
          taskTitle: 'Tomato Cutting',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          language: 'Hindi',
          candidateUid: 'cand-1',
          candidateName: 'Asha',
          status: 'In Progress',
          requiredDurationSeconds: 60,
        },
      },
      dataset_upload_sessions: {
        'ups-1': {
          uploadSessionId: 'ups-1',
          assignmentId: 'task-1_cand-1',
          projectId: 'proj-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          candidateUid: 'cand-1',
          bucket: 'futurezar-private-datasets',
          objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-1/task-1/cand-1/task-1_cand-1_rev1_a1.webm',
          expectedContentType: 'video/webm',
          expectedFileSizeBytes: 1200000,
          durationSec: 64,
          revisionNumber: 1,
          status: 'PENDING',
          expiresAtIso: '2026-12-26T12:00:00Z',
        },
      },
    });

    const resp1 = await handleWorkerRequest(
      makeWorkerRequest('/api/b2-complete', {
        token: 'cand',
        body: {
          uploadSessionId: 'ups-1',
          assignmentId: 'task-1_cand-1',
          objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-1/task-1/cand-1/task-1_cand-1_rev1_a1.webm',
          mimeType: 'video/webm',
          durationSec: 64,
          width: 1920,
          height: 1080,
          hasAudio: true,
          qualityReport: {
            state: 'GOOD',
            technicalQualityScore: 92,
            profileId: 'VEGETABLE_CUTTING',
            profileLabel: 'Vegetable Cutting',
            datasetSuitability: 'READY_FOR_REVIEW',
            reasons: ['Video meets technical quality requirements.'],
          },
        },
      }),
      TEST_ENV,
      {
        firestore: firestore1,
        verifyToken: tokens,
        now,
        verifyB2ObjectExists: async () => ({
          exists: true,
          sizeBytes: 1200000,
          contentType: 'video/webm',
          etag: 'etag-123',
        }),
      }
    );

    const data1 = await resp1.json();
    expect(resp1.status).toBe(200);
    expect(data1.ok).toBe(true);

    const savedSub = await firestore1.getDoc('dataset_video_submissions', 'task-1_cand-1');
    expect(savedSub.assignedQcUid).toBe('qc-1'); // Hindi skill match!
    expect(savedSub.qcAssignmentStatus).toBe(QC_ASSIGNMENT_STATUSES.ASSIGNED);
    expect(savedSub.qcStatus).toBe('PENDING_QC');
    expect(savedSub.qualityReport?.state).toBe('GOOD');
    expect(savedSub.qualityReport?.originalVideoPreserved).toBe(true);
    expect(savedSub.qualityReport?.taskExecutionQuality).toBe('MANUAL_QC_REQUIRED');

    const assignHist = await firestore1.listDocs('qc_assignment_history');
    expect(assignHist.length).toBe(1);
    expect(assignHist[0].action).toBe('AUTO_ASSIGNED');

    const rrState = await firestore1.getDoc('system_config', 'qc_assignment_state');
    expect(rrState.lastAssignedQcUid).toBe('qc-1');

    // Case 2: No active QC reviewer available -> submission succeeds cleanly as UNASSIGNED + Super Admin notification!
    const firestore2 = createSmartMockFirestore({
      system_config: {
        video_upload_config: { maxFileSizeBytes: 10 * 1024 * 1024 * 1024, maxVideoFileSizeGb: 10 },
      },
      staff_profiles: {},
      dataset_projects: { 'proj-1': { name: 'Kitchen POV', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'ACTIVE' } },
      dataset_tasks: { 'task-1': { projectId: 'proj-1', title: 'Tomato Cutting', status: 'ACTIVE', requiredDurationSeconds: 60 } },
      dataset_task_assignments: {
        'task-1_cand-1': {
          projectId: 'proj-1',
          projectName: 'Kitchen POV',
          taskId: 'task-1',
          taskTitle: 'Tomato Cutting',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          language: 'Hindi',
          candidateUid: 'cand-1',
          candidateName: 'Asha',
          status: 'In Progress',
          requiredDurationSeconds: 60,
        },
      },
      dataset_upload_sessions: {
        'ups-2': {
          uploadSessionId: 'ups-2',
          assignmentId: 'task-1_cand-1',
          projectId: 'proj-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          candidateUid: 'cand-1',
          bucket: 'futurezar-private-datasets',
          objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-1/task-1/cand-1/task-1_cand-1_rev1_b2.webm',
          expectedContentType: 'video/webm',
          expectedFileSizeBytes: 1200000,
          durationSec: 64,
          revisionNumber: 1,
          status: 'PENDING',
          expiresAtIso: '2026-12-26T12:00:00Z',
        },
      },
    });

    const resp2 = await handleWorkerRequest(
      makeWorkerRequest('/api/b2-complete', {
        token: 'cand',
        body: {
          uploadSessionId: 'ups-2',
          assignmentId: 'task-1_cand-1',
          objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-1/task-1/cand-1/task-1_cand-1_rev1_b2.webm',
          mimeType: 'video/webm',
          durationSec: 64,
        },
      }),
      TEST_ENV,
      {
        firestore: firestore2,
        verifyToken: tokens,
        now,
        verifyB2ObjectExists: async () => ({
          exists: true,
          sizeBytes: 1200000,
          contentType: 'video/webm',
          etag: 'etag-456',
        }),
      }
    );

    expect(resp2.status).toBe(200);
    const savedUnassigned = await firestore2.getDoc('dataset_video_submissions', 'task-1_cand-1');
    expect(savedUnassigned.qcStatus).toBe('PENDING_QC');
    expect(savedUnassigned.qcAssignmentStatus).toBe(QC_ASSIGNMENT_STATUSES.UNASSIGNED);
    expect(savedUnassigned.assignedQcUid).toBe('');

    const notifs = await firestore2.listDocs('notifications');
    expect(notifs.some((n) => n.recipientRole === 'super_admin' && n.type === 'QC_UNASSIGNED_QUEUE')).toBe(true);
  });

  it('enforces manual assign/reassign gates, bulk partial failure reporting, QC staff isolation, and end-to-end review lifecycle', async () => {
    const now = new Date('2026-12-26T11:00:00Z');
    const tokens = createTokenVerifier({
      admin: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin' },
      qc1: { uid: 'qc-1', email: 'qc1@futurezar.ai', role: 'employee' },
      qc2: { uid: 'qc-2', email: 'qc2@futurezar.ai', role: 'employee' },
    });

    const firestore = createSmartMockFirestore({
      staff_profiles: {
        'qc-1': { uid: 'qc-1', fullName: 'QC One', email: 'qc1@futurezar.ai', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 5 },
        'qc-2': { uid: 'qc-2', fullName: 'QC Two', email: 'qc2@futurezar.ai', status: 'ACTIVE', permissions: ['qc.review'], qcMaxActiveWorkload: 5 },
      },
      dataset_task_assignments: {
        'sub-1': { candidateUid: 'cand-1', status: 'Submitted', taskId: 't1', projectId: 'p1' },
        'sub-2': { candidateUid: 'cand-2', status: 'Submitted', taskId: 't1', projectId: 'p1' },
        'sub-3': { candidateUid: 'cand-3', status: 'Completed', taskId: 't1', projectId: 'p1' },
      },
      dataset_video_submissions: {
        'sub-1': {
          assignmentId: 'sub-1',
          projectId: 'p1',
          projectName: 'Kitchen POV',
          taskId: 't1',
          taskTitle: 'Tomato Cutting',
          candidateUid: 'cand-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          storageBucket: 'futurezar-private-datasets',
          storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/p1/t1/cand-1/sub-1.webm',
          qcStatus: 'PENDING_QC',
          approvalStatus: 'Pending',
          qcAssignmentStatus: 'UNASSIGNED',
          assignedQcUid: '',
        },
        'sub-2': {
          assignmentId: 'sub-2',
          projectId: 'p1',
          projectName: 'Kitchen POV',
          taskId: 't1',
          taskTitle: 'Potato Cutting',
          candidateUid: 'cand-2',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          storageBucket: 'futurezar-private-datasets',
          storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/p1/t1/cand-2/sub-2.webm',
          qcStatus: 'PENDING_QC',
          approvalStatus: 'Pending',
          qcAssignmentStatus: 'UNASSIGNED',
          assignedQcUid: '',
        },
        'sub-3': {
          assignmentId: 'sub-3',
          projectId: 'p1',
          projectName: 'Kitchen POV',
          taskId: 't1',
          taskTitle: 'Onion Peeling',
          candidateUid: 'cand-3',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          storageBucket: 'futurezar-private-datasets',
          storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/p1/t1/cand-3/sub-3.webm',
          qcStatus: 'APPROVED',
          approvalStatus: 'Approved',
          qcAssignmentStatus: 'COMPLETED',
          assignedQcUid: 'qc-1',
        },
      },
    });

    const deps = {
      firestore,
      verifyToken: tokens,
      now,
      generateB2PresignedUrl: async () => ({
        url: 'https://s3.us-west-004.backblazeb2.com/signed-test-url',
        expiresAtIso: '2026-12-26T11:05:00Z',
        expiresInSeconds: 300,
      }),
    };

    // 1. Non-admin QC staff cannot call /api/qc-assignments/assign
    const deniedAssign = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/assign', {
        token: 'qc1',
        body: { submissionId: 'sub-1', reviewerUid: 'qc-1' },
      }),
      TEST_ENV,
      deps
    );
    expect(deniedAssign.status).toBe(403);

    // 2. Super Admin manually assigns sub-1 -> qc-1
    const assignOk = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/assign', {
        token: 'admin',
        body: { submissionId: 'sub-1', reviewerUid: 'qc-1', priority: 'HIGH', reason: 'Priority batch' },
      }),
      TEST_ENV,
      deps
    );
    expect(assignOk.status).toBe(200);

    // 3. Duplicate assignment to same reviewer is rejected
    const dupAssign = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/assign', {
        token: 'admin',
        body: { submissionId: 'sub-1', reviewerUid: 'qc-1' },
      }),
      TEST_ENV,
      deps
    );
    expect(dupAssign.status).toBe(409);

    // 4. QC Staff isolation: qc-2 is DENIED playback, start-review, and approve on qc-1's submission!
    const playDenied = await handleWorkerRequest(
      makeWorkerRequest('/api/b2-playback/sub-1', { method: 'GET', token: 'qc2' }),
      TEST_ENV,
      deps
    );
    expect(playDenied.status).toBe(403);

    const startDenied = await handleWorkerRequest(
      makeWorkerRequest('/api/qc/sub-1/start-review', { token: 'qc2', body: {} }),
      TEST_ENV,
      deps
    );
    expect(startDenied.status).toBe(403);

    const approveDenied = await handleWorkerRequest(
      makeWorkerRequest('/api/qc/sub-1/approve', { token: 'qc2', body: { qcNotes: 'Unauthorized' } }),
      TEST_ENV,
      deps
    );
    expect(approveDenied.status).toBe(403);

    // 5. Assigned reviewer qc-1 CAN get playback & start review (IN_REVIEW)
    const playOk = await handleWorkerRequest(
      makeWorkerRequest('/api/b2-playback/sub-1', { method: 'GET', token: 'qc1' }),
      TEST_ENV,
      deps
    );
    expect(playOk.status).toBe(200);

    const startOk = await handleWorkerRequest(
      makeWorkerRequest('/api/qc/sub-1/start-review', { token: 'qc1', body: {} }),
      TEST_ENV,
      deps
    );
    expect(startOk.status).toBe(200);

    // 6. Reassignment while IN_REVIEW requires reason AND explicit confirmActiveReassign
    const noReasonReassign = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/assign', {
        token: 'admin',
        body: { submissionId: 'sub-1', reviewerUid: 'qc-2' },
      }),
      TEST_ENV,
      deps
    );
    expect(noReasonReassign.status).toBe(400);

    const unconfirmedActive = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/assign', {
        token: 'admin',
        body: { submissionId: 'sub-1', reviewerUid: 'qc-2', reason: 'Shift handover' },
      }),
      TEST_ENV,
      deps
    );
    expect(unconfirmedActive.status).toBe(409);

    const confirmedReassign = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/assign', {
        token: 'admin',
        body: {
          submissionId: 'sub-1',
          reviewerUid: 'qc-2',
          reason: 'Shift handover',
          confirmActiveReassign: true,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(confirmedReassign.status).toBe(200);
    const sub1AfterReassign = await firestore.getDoc('dataset_video_submissions', 'sub-1');
    expect(sub1AfterReassign.assignedQcUid).toBe('qc-2');
    expect(sub1AfterReassign.qcStatus).toBe('PENDING_QC'); // QC status strictly preserved!

    // 7. Now qc-2 approves sub-1 -> marks APPROVED + qcAssignmentStatus COMPLETED
    const approveByQc2 = await handleWorkerRequest(
      makeWorkerRequest('/api/qc/sub-1/approve', { token: 'qc2', body: { qcNotes: 'Verified cleanly.' } }),
      TEST_ENV,
      deps
    );
    expect(approveByQc2.status).toBe(200);
    const sub1Final = await firestore.getDoc('dataset_video_submissions', 'sub-1');
    expect(sub1Final.qcStatus).toBe('APPROVED');
    expect(sub1Final.qcAssignmentStatus).toBe(QC_ASSIGNMENT_STATUSES.COMPLETED);

    // 8. Bulk Auto-Assign across mix of valid (sub-2) + already approved (sub-3) + missing ID
    const bulkRes = await handleWorkerRequest(
      makeWorkerRequest('/api/qc-assignments/bulk', {
        token: 'admin',
        body: {
          mode: 'auto',
          submissionIds: ['sub-2', 'sub-3', 'sub-missing'],
          priority: 'NORMAL',
          reason: 'Bulk triage',
        },
      }),
      TEST_ENV,
      deps
    );
    const bulkData = await bulkRes.json();
    expect(bulkRes.status).toBe(200);
    expect(bulkData.succeededCount).toBe(1);
    expect(bulkData.failedCount).toBe(2);
    expect(bulkData.results.find((r) => r.submissionId === 'sub-2')?.ok).toBe(true);
    expect(bulkData.results.find((r) => r.submissionId === 'sub-3')?.code).toBe('COMPLETED_REVIEW_LOCKED');
    expect(bulkData.results.find((r) => r.submissionId === 'sub-missing')?.code).toBe('NOT_FOUND');
  });

  it('enforces single-use candidate appeal on rejected tasks (1-hour Pending Approval -> auto-Rejected), hides quality cards from candidates, and displays quality ratio exclusively to QC', async () => {
    const startMs = Date.parse('2026-12-30T12:00:00.000Z');
    const now = new Date(startMs);
    const tokens = createTokenVerifier({
      cand1: { uid: 'cand-1', email: 'cand1@example.in', role: 'candidate' },
      cand2: { uid: 'cand-2', email: 'cand2@example.in', role: 'candidate' },
    });

    const firestore = createSmartMockFirestore({
      dataset_task_assignments: {
        'task-1_cand-1': {
          projectId: 'proj-1',
          taskId: 'task-1',
          candidateUid: 'cand-1',
          status: 'Rejected',
          qcStatus: 'REJECTED',
        },
        'task-2_cand-1': {
          projectId: 'proj-1',
          taskId: 'task-2',
          candidateUid: 'cand-1',
          status: 'Submitted',
          qcStatus: 'PENDING_QC',
        },
      },
      dataset_video_submissions: {
        'task-1_cand-1': {
          assignmentId: 'task-1_cand-1',
          projectId: 'proj-1',
          taskId: 'task-1',
          candidateUid: 'cand-1',
          qcStatus: 'REJECTED',
          revisionNumber: 1,
        },
      },
    });
    const deps = { firestore, verifyToken: tokens, now };

    // 1. Before appeal: candidate can appeal once
    const beforeState = resolveTaskAppealState(
      await firestore.getDoc('dataset_task_assignments', 'task-1_cand-1'),
      startMs
    );
    expect(beforeState.canAppeal).toBe(true);
    expect(beforeState.effectiveStatus).toBe('Rejected');

    // 2. Non-owner candidate cannot appeal someone else's task
    const crossUserRes = await handleWorkerRequest(
      makeWorkerRequest('/api/candidate/tasks/task-1_cand-1/appeal', { token: 'cand2', body: {} }),
      TEST_ENV,
      deps
    );
    expect(crossUserRes.status).toBe(403);

    // 3. Non-rejected task cannot be appealed
    const nonRejectedRes = await handleWorkerRequest(
      makeWorkerRequest('/api/candidate/tasks/task-2_cand-1/appeal', { token: 'cand1', body: {} }),
      TEST_ENV,
      deps
    );
    expect(nonRejectedRes.status).toBe(409);

    // 4. First appeal succeeds -> sets PENDING_APPROVAL for exact 1 hour
    const appealRes = await handleWorkerRequest(
      makeWorkerRequest('/api/candidate/tasks/task-1_cand-1/appeal', {
        token: 'cand1',
        body: { reason: 'Lighting was clear during cutting.' },
      }),
      TEST_ENV,
      deps
    );
    expect(appealRes.status).toBe(200);
    const appealData = await appealRes.json();
    expect(appealData.ok).toBe(true);
    expect(appealData.appealCount).toBe(1);
    expect(appealData.appealStatus).toBe('PENDING_APPROVAL');
    expect(Date.parse(appealData.appealExpiresAtIso) - Date.parse(appealData.appealRequestedAtIso)).toBe(
      CANDIDATE_APPEAL_WINDOW_MS
    );

    const updatedAssign = await firestore.getDoc('dataset_task_assignments', 'task-1_cand-1');
    const updatedSub = await firestore.getDoc('dataset_video_submissions', 'task-1_cand-1');
    expect(updatedAssign.appealCount).toBe(1);
    expect(updatedSub.appealStatus).toBe('PENDING_APPROVAL');

    // 5. During 1 hour (+30 min): shows Pending Approval and blocks 2nd appeal
    const duringState = resolveTaskAppealState(updatedAssign, startMs + 30 * 60 * 1000);
    expect(duringState.isPendingApproval).toBe(true);
    expect(duringState.canAppeal).toBe(false);
    expect(duringState.effectiveStatus).toBe('Pending Approval');

    const secondAppealRes = await handleWorkerRequest(
      makeWorkerRequest('/api/candidate/tasks/task-1_cand-1/appeal', { token: 'cand1', body: {} }),
      TEST_ENV,
      deps
    );
    expect(secondAppealRes.status).toBe(409);
    const secondAppealData = await secondAppealRes.json();
    expect(secondAppealData.status).toBe('APPEAL_ALREADY_USED');

    // 6. After exactly 1 hour (+60 min): automatically returns to Rejected with no further appeal allowed
    const expiredState = resolveTaskAppealState(updatedAssign, startMs + CANDIDATE_APPEAL_WINDOW_MS);
    expect(expiredState.isPendingApproval).toBe(false);
    expect(expiredState.isAppealExpired).toBe(true);
    expect(expiredState.canAppeal).toBe(false);
    expect(expiredState.effectiveStatus).toBe('Rejected');

    // 7. Candidate review UI hides technical quality report & validation checklist, while QC UI shows Video Quality Ratio
    const root = process.cwd();
    const recorderSrc = fs.readFileSync(
      path.join(root, 'src/pages/candidate/sections/CandidateTaskRecorderPage.jsx'),
      'utf8'
    );
    const qcPanelSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/VideoQcReviewPanel.jsx'),
      'utf8'
    );
    expect(recorderSrc).not.toContain('data-testid="post-recording-quality-report"');
    expect(recorderSrc).not.toContain('Technical Video Quality');
    expect(recorderSrc).toContain('allowQcReviewOnSoftChecks: true');
    expect(qcPanelSrc).toContain('data-testid="qc-only-quality-ratio"');
    expect(qcPanelSrc).toContain('Video Quality Ratio (QC Team Only — Hidden from Candidate)');
  });
});
