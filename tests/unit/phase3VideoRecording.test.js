import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  acquireBestCameraStream,
  buildMediaConstraints,
  buildMediaRecorderOptions,
  checkRecordingCapabilities,
  enterFullscreenAndLandscape,
  exitFullscreenAndRestoreOrientation,
  formatFileSize,
  formatRecordingDuration,
  mapMediaError,
  selectBestRecordingMimeType,
  validateRecordedVideo,
} from '../../src/services/videoRecordingEngine';
import {
  buildB2ObjectKey,
  createBackblazeB2StorageAdapter,
} from '../../src/services/videoStorageAdapter';
import {
  assertNoBinarySubmissionPayload,
  buildVideoSubmissionMetadataPayload,
  submitTaskVideoRecording,
} from '../../src/services/videoSubmissionService';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import { getB2Config } from '../../workers/futurezar-api/src/b2Signer.js';

const SAMPLE_ASSIGNMENT = {
  id: 'task-101_cand-1',
  projectId: 'proj-fz-1',
  projectName: 'FutureZar Household POV v1',
  taskId: 'task-101',
  taskTitle: 'Kitchen Prep Clip',
  ownershipType: 'FUTUREZAR_OWNED_DATASET',
  language: 'Hindi',
  candidateUid: 'cand-1',
  candidateId: 'FZ-CAN-101',
  candidateName: 'Aarav Kulkarni',
  candidateEmail: 'aarav@futurezar-test.in',
  status: 'In Progress',
  recordingRequirements: {
    resolution: '1080p Full HD',
    orientation: 'Landscape (16:9)',
    videoFormat: 'MP4 (H.264)',
    fps: '30 fps',
    audioRequired: true,
    minDurationSec: 30,
    maxDurationSec: 300,
  },
};

function makeValidRecording(overrides = {}) {
  return {
    blob: new Blob([new Uint8Array(4096)], { type: 'video/webm;codecs=vp9,opus' }),
    mimeType: 'video/webm;codecs=vp9,opus',
    codec: 'vp9,opus',
    sizeBytes: 4096,
    durationSec: 65,
    width: 1920,
    height: 1080,
    hasAudio: true,
    cameraFacingMode: 'environment',
    recordedAtClientIso: '2026-12-24T15:00:00.000Z',
    ...overrides,
  };
}

describe('FutureZar Phase 3 — Candidate Video Recording Engine Unit Tests', () => {
  it('checks browser MediaDevices/MediaRecorder compatibility and negotiates MP4/WebM codecs safely', () => {
    // 1. Insecure HTTP context blocked
    const insecure = checkRecordingCapabilities({ isSecureContext: false });
    expect(insecure.supported).toBe(false);
    expect(insecure.reason).toMatch(/HTTPS/i);

    // 2. Missing getUserMedia blocked
    const noGum = checkRecordingCapabilities({ isSecureContext: true, navigator: {} });
    expect(noGum.supported).toBe(false);
    expect(noGum.reason).toMatch(/getUserMedia/i);

    // 3. Missing MediaRecorder blocked
    const noRecorder = checkRecordingCapabilities({
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: () => {} } },
    });
    expect(noRecorder.supported).toBe(false);
    expect(noRecorder.reason).toMatch(/MediaRecorder/i);

    // 4. Chrome/Edge WebM-only MediaRecorder fallback
    const ChromeMockRecorder = class {
      static isTypeSupported(mime) {
        return mime === 'video/webm;codecs=vp9,opus' || mime === 'video/webm';
      }
    };
    const chromeCaps = checkRecordingCapabilities({
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: () => {}, enumerateDevices: () => {} } },
      MediaRecorder: ChromeMockRecorder,
    });
    expect(chromeCaps.supported).toBe(true);
    expect(chromeCaps.preferredMimeType).toBe('video/webm;codecs=vp9,opus');

    // 5. Safari/Modern Chromium MP4 preferred selection
    const SafariMockRecorder = class {
      static isTypeSupported(mime) {
        return mime === 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' || mime === 'video/mp4';
      }
    };
    const bestSafari = selectBestRecordingMimeType({ videoFormat: 'MP4 (H.264)' }, SafariMockRecorder);
    expect(bestSafari.container).toBe('mp4');
    expect(bestSafari.extension).toBe('mp4');
  });

  it('builds orientation/resolution-aware camera constraints and maps denied/hardware permission errors', () => {
    const landscape = buildMediaConstraints({
      recordingRequirements: { resolution: '1080p Full HD', orientation: 'Landscape (16:9)', audioRequired: true },
      facingMode: 'environment',
    });
    expect(landscape.video.width.ideal).toBe(1920);
    expect(landscape.video.height.ideal).toBe(1080);
    expect(landscape.video.facingMode.ideal).toBe('environment');
    expect(landscape.audio).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });

    const portraitSilent = buildMediaConstraints({
      recordingRequirements: { resolution: '720p HD', orientation: 'Portrait (9:16)', audioRequired: false },
      facingMode: 'user',
    });
    expect(portraitSilent.video.width.ideal).toBe(720);
    expect(portraitSilent.video.height.ideal).toBe(1280);
    expect(portraitSilent.audio).toBe(false);

    expect(mapMediaError({ name: 'NotAllowedError' }).code).toBe('PERMISSION_DENIED');
    expect(mapMediaError({ name: 'NotFoundError' }).code).toBe('DEVICE_NOT_FOUND');
    expect(mapMediaError({ name: 'NotReadableError' }).code).toBe('DEVICE_IN_USE');
    expect(mapMediaError({ name: 'OverconstrainedError' }).code).toBe('CONSTRAINTS_UNSUPPORTED');
    expect(mapMediaError({ name: 'SecurityError' }).code).toBe('INSECURE_CONTEXT');
  });

  it('enforces all recording validation rules: duration, audio, format, size, status, ownership & duplicates', () => {
    // Valid recording passes
    const pass = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      recording: makeValidRecording(),
    });
    expect(pass.valid).toBe(true);
    expect(pass.errors).toHaveLength(0);

    // Too short (< 30s)
    const tooShort = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      recording: makeValidRecording({ durationSec: 12 }),
    });
    expect(tooShort.valid).toBe(false);
    expect(tooShort.errors.join(' ')).toMatch(/shorter than the required minimum/i);

    // Too long (> 300s)
    const tooLong = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      recording: makeValidRecording({ durationSec: 360 }),
    });
    expect(tooLong.valid).toBe(false);
    expect(tooLong.errors.join(' ')).toMatch(/exceeds the maximum allowed limit/i);

    // Missing required audio
    const noAudio = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      recording: makeValidRecording({ hasAudio: false }),
    });
    expect(noAudio.valid).toBe(false);
    expect(noAudio.errors.join(' ')).toMatch(/microphone audio track/i);

    // Unsupported format
    const badFormat = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      recording: makeValidRecording({ mimeType: 'image/png' }),
    });
    expect(badFormat.valid).toBe(false);
    expect(badFormat.errors.join(' ')).toMatch(/not supported/i);

    // Exceeds file size limit (> 500 MB)
    const oversized = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      recording: makeValidRecording({ sizeBytes: DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES + 1 }),
    });
    expect(oversized.valid).toBe(false);
    expect(oversized.errors.join(' ')).toMatch(/exceeds maximum allowed size/i);

    // Wrong task status (Completed / Submitted)
    const wrongStatus = validateRecordedVideo({
      assignment: { ...SAMPLE_ASSIGNMENT, status: 'Submitted' },
      currentUserUid: 'cand-1',
      recording: makeValidRecording(),
    });
    expect(wrongStatus.valid).toBe(false);
    expect(wrongStatus.errors.join(' ')).toMatch(/Submitted/i);

    // Ownership mismatch
    const wrongOwner = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-other',
      recording: makeValidRecording(),
    });
    expect(wrongOwner.valid).toBe(false);
    expect(wrongOwner.errors.join(' ')).toMatch(/ownership verification failed/i);

    // Duplicate submission blocked
    const duplicate = validateRecordedVideo({
      assignment: SAMPLE_ASSIGNMENT,
      currentUserUid: 'cand-1',
      existingSubmission: { id: 'task-101_cand-1', qcStatus: 'PENDING_QC' },
      recording: makeValidRecording(),
    });
    expect(duplicate.valid).toBe(false);
    expect(duplicate.errors.join(' ')).toMatch(/Duplicate submissions are blocked/i);

    expect(formatRecordingDuration(125)).toBe('02:05');
    expect(formatFileSize(1024 * 1024 * 12.5)).toBe('12.50 MB');
  });

  it('builds structured B2 object keys, fails closed when B2 is unconfigured, and streams directly when presigned', async () => {
    const key = buildB2ObjectKey({
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      projectId: 'proj-fz-1',
      taskId: 'task-101',
      candidateUid: 'cand-1',
      submissionId: 'task-101_cand-1',
      mimeType: 'video/mp4;codecs=h264,aac',
    });
    expect(key).toBe('datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-101/cand-1/task-101_cand-1.mp4');

    // Unconfigured B2 backend fails closed honestly
    const unconfiguredFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: { get: () => 'application/json' },
      json: async () => ({
        ok: false,
        status: 'STORAGE_NOT_CONFIGURED',
        message: 'Backblaze B2 credentials are not configured yet.',
      }),
    });
    const unconfiguredAdapter = createBackblazeB2StorageAdapter({ fetchImpl: unconfiguredFetch });
    const unconfRes = await unconfiguredAdapter.uploadVideo({
      blob: new Blob([new Uint8Array(2048)], { type: 'video/webm' }),
      metadata: {
        assignmentId: 'task-101_cand-1',
        projectId: 'proj-fz-1',
        taskId: 'task-101',
        candidateUid: 'cand-1',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        mimeType: 'video/webm',
        durationSec: 45,
      },
      idToken: 'fake-id-token',
    });
    expect(unconfRes.ok).toBe(false);
    expect(unconfRes.uploaded).toBe(false);
    expect(unconfRes.status).toBe('STORAGE_NOT_CONFIGURED');

    // Configured presigner -> tiny JSON metadata sent to API, video Blob sent directly to B2 URL
    const presignFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        ok: true,
        status: 'PRESIGNED_READY',
        bucket: 'futurezar-private-datasets',
        objectKey: key,
        contentType: 'video/mp4',
        uploadUrl: 'https://s3.us-west-004.backblazeb2.com/futurezar-private-datasets/presigned',
      }),
    });
    const directUploadSpy = vi.fn().mockImplementation(async ({ onProgress }) => {
      onProgress?.({ loadedBytes: 4096, totalBytes: 4096, percent: 100 });
      return { status: 200, etag: 'etag-12345' };
    });

    const configuredAdapter = createBackblazeB2StorageAdapter({
      presignEndpoint: 'https://api.futurezar.ai/api/b2-presign',
      fetchImpl: presignFetch,
      directUploadImpl: directUploadSpy,
    });
    const progressEvents = [];
    const uploadRes = await configuredAdapter.uploadVideo({
      blob: new Blob([new Uint8Array(4096)], { type: 'video/mp4' }),
      metadata: {
        assignmentId: 'task-101_cand-1',
        projectId: 'proj-fz-1',
        taskId: 'task-101',
        candidateUid: 'cand-1',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        mimeType: 'video/mp4',
        durationSec: 65,
      },
      idToken: 'valid-token',
      onProgress: (p) => progressEvents.push(p.percent),
    });

    expect(uploadRes.ok).toBe(true);
    expect(uploadRes.uploaded).toBe(true);
    expect(uploadRes.bucket).toBe('futurezar-private-datasets');
    expect(uploadRes.etag).toBe('etag-12345');
    expect(progressEvents).toEqual([100]);
    expect(directUploadSpy).toHaveBeenCalledTimes(1);

    // Ensure the presign API request body was tiny JSON metadata, never binary video
    const apiBody = presignFetch.mock.calls[0][1].body;
    expect(typeof apiBody).toBe('string');
    expect(apiBody.length).toBeLessThan(1024);
  });

  it('rejects binary fields in Firestore metadata and preserves recordings when B2 backend is unconfigured', async () => {
    expect(() => assertNoBinarySubmissionPayload({ videoData: 'AAAA' })).toThrow(/strictly prohibited/i);
    expect(() => assertNoBinarySubmissionPayload({ storageObjectKey: 'data:video/mp4;base64,AAA' })).toThrow(
      /Inline data\/blob URL/i
    );
    expect(() => assertNoBinarySubmissionPayload({ storageObjectKey: 'blob:https://futurezar.ai/123' })).toThrow(
      /Inline data\/blob URL/i
    );

    const meta = buildVideoSubmissionMetadataPayload({
      assignment: SAMPLE_ASSIGNMENT,
      recording: makeValidRecording(),
      uploadResult: {
        uploaded: true,
        provider: 'backblaze_b2',
        bucket: 'futurezar-private-datasets',
        objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-101/cand-1/task-101_cand-1.webm',
        etag: 'abc123',
      },
      candidateNotes: 'Clear lighting.',
    });
    expect(meta.qcStatus).toBe('PENDING_QC');
    expect(meta.approvalStatus).toBe('Pending');
    expect(meta.storageProvider).toBe('backblaze_b2');
    expect(meta.storageStatus).toBe('UPLOADED');
    expect(meta).not.toHaveProperty('blob');
    expect(meta).not.toHaveProperty('videoData');

    // Unconfigured adapter fails cleanly in submitTaskVideoRecording without touching Firestore
    const res = await submitTaskVideoRecording({
      assignment: SAMPLE_ASSIGNMENT,
      recording: makeValidRecording(),
      storageAdapter: {
        uploadVideo: async () => ({
          ok: false,
          uploaded: false,
          status: 'STORAGE_NOT_CONFIGURED',
          message: 'B2 credentials missing.',
        }),
      },
      firestoreDb: null,
      authInstance: { currentUser: { uid: 'cand-1', getIdToken: async () => 'tok' } },
    });
    expect(res.ok).toBe(false);
    expect(res.submitted).toBe(false);
    expect(res.status).toBe('STORAGE_NOT_CONFIGURED');
  });

  it('enforces Cloudflare Worker /api/health & /api/b2-presign auth check and 16 KB body cap (blocks binary uploads)', async () => {
    const cfg = getB2Config({});
    expect(cfg.configured).toBe(false);
    expect(cfg.missing.length).toBeGreaterThanOrEqual(5);

    // GET /api/health returns honest unconfigured status
    const healthResp = await handleWorkerRequest(new Request('https://api.futurezar.ai/api/health'), {});
    const healthJson = await healthResp.json();
    expect(healthResp.status).toBe(200);
    expect(healthJson.configured).toBe(false);
    expect(healthJson.provider).toBe('backblaze_b2');
    expect(healthJson.backend).toBe('cloudflare_workers');

    // POST /api/b2-presign without Bearer token rejected with 401
    const unauthResp = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      {}
    );
    expect(unauthResp.status).toBe(401);
    expect((await unauthResp.json()).status).toBe('UNAUTHENTICATED');

    // POST /api/b2-presign with > 16 KB body rejected with 413 so video files never pass through Worker
    const bigResp = await handleWorkerRequest(
      new Request('https://api.futurezar.ai/api/b2-presign', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok',
          'Content-Type': 'application/json',
          'content-length': String(10 * 1024 * 1024),
        },
        body: 'x'.repeat(20 * 1024),
      }),
      {},
      { verifyToken: async () => ({ uid: 'cand-1', email: 'c@test.in', emailVerified: true, role: 'candidate' }) }
    );
    expect(bigResp.status).toBe(413);
    expect((await bigResp.json()).status).toBe('BINARY_UPLOAD_NOT_ALLOWED_ON_API');
  });

  it('keeps CandidateTaskRecorderPage lazy-loaded, exposes zero B2 secrets in frontend, and enables microphone in vercel.json', () => {
    const portalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/candidate/CandidatePortal.jsx'),
      'utf8'
    );
    const adapterSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/videoStorageAdapter.js'),
      'utf8'
    );
    const vercelCfg = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');

    expect(portalSrc).toContain("lazy(() => import('./sections/CandidateTaskRecorderPage'))");
    expect(adapterSrc).not.toContain('VITE_B2_APPLICATION_KEY');
    expect(adapterSrc).not.toContain('VITE_B2_KEY_ID');
    expect(vercelCfg).toContain('camera=(self), microphone=(self)');
  });

  it('acquires best native camera quality without upscaling, picks resolution-appropriate bitrate, and handles fullscreen/landscape lock gracefully', async () => {
    // 1. Progressive fallback (1080p OverconstrainedError -> 720p succeeds) + capability clamping (never upscales 720p sensor)
    const appliedUpgrades = [];
    let callIdx = 0;
    const mockTrack = {
      getCapabilities: () => ({ width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 30 }, focusMode: ['continuous'] }),
      getSettings: () => ({ width: 640, height: 480, frameRate: 24 }),
      applyConstraints: async (c) => {
        appliedUpgrades.push(c);
      },
      getTracks: () => [],
    };
    const mockStream = {
      getVideoTracks: () => [mockTrack],
      getAudioTracks: () => [{ readyState: 'live' }],
      getTracks: () => [mockTrack],
    };
    const gumMock = vi.fn().mockImplementation(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        const err = new Error('1080p overconstrained');
        err.name = 'OverconstrainedError';
        throw err;
      }
      return mockStream;
    });

    const stream = await acquireBestCameraStream({
      recordingRequirements: { resolution: '1080p Full HD', orientation: 'Landscape (16:9)', audioRequired: true },
      facingMode: 'environment',
      env: { navigator: { mediaDevices: { getUserMedia: gumMock } } },
    });
    expect(stream).toBe(mockStream);
    expect(gumMock).toHaveBeenCalledTimes(2);
    // Clamped to real hardware max 1280x720 (never upscaled to 1920x1080!)
    expect(appliedUpgrades[0]).toMatchObject({
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
      focusMode: 'continuous',
    });

    // 2. MediaRecorder bitrate options adapt cleanly to actual captured stream resolution
    const MockMR = class {
      static isTypeSupported(mime) {
        return mime.startsWith('video/mp4');
      }
    };
    const opt1080 = buildMediaRecorderOptions({
      recordingRequirements: { videoFormat: 'MP4 (H.264)' },
      stream: { getVideoTracks: () => [{ getSettings: () => ({ width: 1920, height: 1080 }) }], getAudioTracks: () => [{}] },
      MediaRecorderCtor: MockMR,
    });
    expect(opt1080.videoBitsPerSecond).toBe(8_000_000);
    expect(opt1080.options.audioBitsPerSecond).toBe(128_000);

    const opt720 = buildMediaRecorderOptions({
      recordingRequirements: { videoFormat: 'MP4 (H.264)' },
      stream: { getVideoTracks: () => [{ getSettings: () => ({ width: 1280, height: 720 }) }], getAudioTracks: () => [] },
      MediaRecorderCtor: MockMR,
    });
    expect(opt720.videoBitsPerSecond).toBe(4_500_000);
    expect(opt720.options.audioBitsPerSecond).toBeUndefined();

    const opt480 = buildMediaRecorderOptions({
      recordingRequirements: { videoFormat: 'MP4 (H.264)' },
      stream: { getVideoTracks: () => [{ getSettings: () => ({ width: 640, height: 480 }) }], getAudioTracks: () => [] },
      MediaRecorderCtor: MockMR,
    });
    expect(opt480.videoBitsPerSecond).toBe(2_500_000);

    // 3. Fullscreen API + Landscape orientation lock succeed when supported and degrade safely on unsupported browsers
    let lockedTo = '';
    let unlocked = false;
    let exited = false;
    const okEnv = {
      document: {
        fullscreenElement: null,
        exitFullscreen: async () => {
          exited = true;
        },
      },
      screen: {
        orientation: {
          lock: async (mode) => {
            lockedTo = mode;
          },
          unlock: () => {
            unlocked = true;
          },
        },
      },
    };
    const mockEl = {
      requestFullscreen: async () => {
        okEnv.document.fullscreenElement = mockEl;
      },
    };
    const entered = await enterFullscreenAndLandscape({ element: mockEl, preferLandscape: true, settleMs: 0, env: okEnv });
    expect(entered).toEqual({ fullscreenEntered: true, orientationLocked: true, orientationChanged: false });
    expect(lockedTo).toBe('landscape');

    // Rotating from portrait -> landscape marks orientationChanged: true
    const portraitEnv = {
      ...okEnv,
      innerWidth: 390,
      innerHeight: 844,
    };
    const rotated = await enterFullscreenAndLandscape({ element: mockEl, preferLandscape: true, settleMs: 0, env: portraitEnv });
    expect(rotated).toEqual({ fullscreenEntered: true, orientationLocked: true, orientationChanged: true });

    await exitFullscreenAndRestoreOrientation({ env: okEnv });
    expect(unlocked).toBe(true);
    expect(exited).toBe(true);

    // Unsupported browser (e.g. iOS Safari rejecting fullscreen & orientation lock) fails silently without throwing
    const restrictedEnv = {
      document: {},
      screen: {
        orientation: {
          lock: async () => {
            throw new Error('NotSupportedError');
          },
          unlock: () => {
            throw new Error('NotSupportedError');
          },
        },
      },
    };
    const degraded = await enterFullscreenAndLandscape({
      element: { requestFullscreen: async () => { throw new Error('NotAllowedError'); } },
      preferLandscape: true,
      settleMs: 0,
      env: restrictedEnv,
    });
    expect(degraded).toEqual({ fullscreenEntered: false, orientationLocked: false, orientationChanged: false });
    await expect(exitFullscreenAndRestoreOrientation({ env: restrictedEnv })).resolves.toBeUndefined();

    // 4. Android Chrome prefers distortion-free WebM VP8/VP9 over buggy MP4 H.264 Level 3.0,
    //    while desktop/iOS Safari uses H.264 Level 4.0 (never Level 3.0 avc1.42E01E)
    const AndroidChromeMR = class {
      static isTypeSupported(mime) {
        return [
          'video/mp4;codecs=avc1.640028,mp4a.40.2',
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/webm;codecs=vp8,opus',
          'video/webm;codecs=vp9,opus',
          'video/webm',
        ].includes(mime);
      }
    };
    const androidBest = selectBestRecordingMimeType(
      { videoFormat: 'MP4 (H.264)' },
      AndroidChromeMR,
      { navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36' } }
    );
    expect(androidBest.mimeType).toBe('video/webm;codecs=vp8,opus');
    expect(androidBest.container).toBe('webm');

    const iosBest = selectBestRecordingMimeType(
      { videoFormat: 'MP4 (H.264)' },
      AndroidChromeMR,
      { navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Version/17.6 Mobile/15E148 Safari/604.1' } }
    );
    expect(iosBest.mimeType).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(iosBest.mimeType).not.toContain('avc1.42E01E');

    // 5. Portrait 1080x1920 Android stream MUST NOT trigger applyConstraints({ width: 1920, height: 1080 }) cropping
    const portraitUpgrades = [];
    const portrait1080Track = {
      getCapabilities: () => ({ width: { max: 4000 }, height: { max: 3000 }, frameRate: { max: 30 } }),
      getSettings: () => ({ width: 1080, height: 1920, frameRate: 30 }),
      applyConstraints: async (c) => portraitUpgrades.push(c),
    };
    await acquireBestCameraStream({
      recordingRequirements: { resolution: '1080p Full HD', orientation: 'Landscape (16:9)', audioRequired: false },
      facingMode: 'environment',
      env: {
        navigator: {
          mediaDevices: {
            getUserMedia: async () => ({
              getVideoTracks: () => [portrait1080Track],
              getAudioTracks: () => [],
              getTracks: () => [portrait1080Track],
            }),
          },
        },
      },
    });
    expect(portraitUpgrades).toHaveLength(0);

    // 6. Verify CandidateTaskRecorderPage awaits fullscreen+landscape BEFORE MediaRecorder init and shows review diagnostics
    const recorderSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/candidate/sections/CandidateTaskRecorderPage.jsx'),
      'utf8'
    );
    expect(recorderSrc).toContain('data-testid="fullscreen-camera-studio"');
    expect(recorderSrc).toContain("height: '100dvh', width: '100dvw'");
    expect(recorderSrc).toContain('data-testid="active-recording-timer"');
    expect(recorderSrc).toContain('data-testid="active-recording-controls"');
    expect(recorderSrc).toContain('await enterFullscreenAndLandscape');
    expect(recorderSrc).toContain('exitFullscreenAndRestoreOrientation');
    const awaitFsIdx = recorderSrc.indexOf('await enterFullscreenAndLandscape');
    const newMrIdx = recorderSrc.indexOf('new MediaRecorder(streamRef.current');
    expect(awaitFsIdx).toBeGreaterThan(-1);
    expect(newMrIdx).toBeGreaterThan(awaitFsIdx);
  });
});
