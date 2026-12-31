/**
 * FutureZar Phase 3 — Browser Video Recording Engine & Validation Module
 *
 * Pure browser MediaDevices + MediaRecorder utilities with strict validation:
 * - Browser capability & secure-context checks
 * - Cross-browser codec selection (MP4/H.264 on Safari/modern Chromium, WebM VP9/VP8 fallback)
 * - Camera/microphone constraint builder & front/rear camera switching support
 * - Human-readable permission & hardware error mapping
 * - Strict recording validation (min/max duration, audio, format, file size, status, ownership, duplicate)
 */

import {
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES as CENTRAL_DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  MIN_VIDEO_DURATION_SECONDS,
  formatConfiguredDurationLabel,
  resolveEffectiveRestrictions,
  resolveProjectOwnershipType,
  resolveTaskRequiredDuration,
} from './datasetProjectsService';

export const DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES = CENTRAL_DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES; // 10 GB (10,737,418,240 bytes) initial default
export const DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES = 1; // Non-empty file guard only — no arbitrary min bitrate/size limit
export const MIN_REQUIRED_VIDEO_DURATION_SECONDS = MIN_VIDEO_DURATION_SECONDS; // 1 minute minimum actual video duration
export const METADATA_DURATION_TOLERANCE_SEC = 2; // Technical tolerance for container metadata rounding
export const ALLOWED_VIDEO_MIME_PREFIXES = ['video/webm', 'video/mp4', 'video/quicktime'];
export const RECORDABLE_ASSIGNMENT_STATUSES = ['Pending', 'Assigned', 'In Progress', 'Revision Requested'];
export const LOCKED_ASSIGNMENT_STATUSES = ['Submitted', 'Completed'];

const MP4_PREFERRED_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2', // H.264 High Profile Level 4.0 (1080p@30fps spec)
  'video/mp4;codecs=avc1.4D4028,mp4a.40.2', // H.264 Main Profile Level 4.0 (1080p@30fps spec)
  'video/mp4;codecs=avc1.42E028,mp4a.40.2', // H.264 Constrained Baseline Level 4.0
  'video/mp4;codecs=h264,aac',
  'video/mp4',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm',
];

// Android Chrome's experimental MP4/H.264 MediaCodec muxer exhibits green/blue/grey YUV stride
// corruption and low-bitrate throttling across Qualcomm/MediaTek/Exynos GPUs.
// Prefer Chromium's mature WebM VP8/VP9+Opus pipeline first on Android, falling back to Level 4.0 MP4.
const ANDROID_SAFE_MIME_CANDIDATES = [
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm',
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.4D4028,mp4a.40.2',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
];

const WEBM_PREFERRED_MIME_CANDIDATES = [
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4',
];

const RESOLUTION_PRESETS = {
  '720p HD': { width: 1280, height: 720 },
  '1080p Full HD': { width: 1920, height: 1080 },
  '4K UHD': { width: 3840, height: 2160 },
};

/**
 * Inspects browser support for camera/mic capture and MediaRecorder.
 * Accepts optional injected `env` for deterministic unit testing.
 */
export function checkRecordingCapabilities(env = globalThis) {
  const isSecureContext =
    env?.isSecureContext !== undefined
      ? Boolean(env.isSecureContext)
      : true;

  const mediaDevices = env?.navigator?.mediaDevices || null;
  const hasGetUserMedia = typeof mediaDevices?.getUserMedia === 'function';
  const hasEnumerateDevices = typeof mediaDevices?.enumerateDevices === 'function';
  const MediaRecorderCtor = env?.MediaRecorder || null;
  const hasMediaRecorder = typeof MediaRecorderCtor === 'function';

  if (!isSecureContext) {
    return {
      supported: false,
      isSecureContext: false,
      hasGetUserMedia,
      hasEnumerateDevices,
      hasMediaRecorder,
      supportedMimeTypes: [],
      preferredMimeType: '',
      reason: 'Camera and microphone recording requires a secure HTTPS connection (or localhost).',
    };
  }

  if (!hasGetUserMedia) {
    return {
      supported: false,
      isSecureContext: true,
      hasGetUserMedia: false,
      hasEnumerateDevices,
      hasMediaRecorder,
      supportedMimeTypes: [],
      preferredMimeType: '',
      reason: 'This browser does not support camera/microphone capture (MediaDevices.getUserMedia). Please use the latest Chrome, Edge, Firefox, or Safari.',
    };
  }

  if (!hasMediaRecorder) {
    return {
      supported: false,
      isSecureContext: true,
      hasGetUserMedia: true,
      hasEnumerateDevices,
      hasMediaRecorder: false,
      supportedMimeTypes: [],
      preferredMimeType: '',
      reason: 'This browser does not support in-browser video recording (MediaRecorder API). Please update your browser.',
    };
  }

  const supportedMimeTypes = getSupportedVideoMimeTypes(MediaRecorderCtor);
  const preferredMimeType = supportedMimeTypes[0] || '';
  const supportsPauseResume = supportsMediaRecorderPauseResume(MediaRecorderCtor);

  return {
    supported: true,
    isSecureContext: true,
    hasGetUserMedia: true,
    hasEnumerateDevices,
    hasMediaRecorder: true,
    supportsPauseResume,
    supportedMimeTypes,
    preferredMimeType,
    reason: '',
  };
}

/**
 * Checks whether MediaRecorder explicitly exposes pause() and resume().
 * Never silently pretends pause/resume is supported when unavailable.
 */
export function supportsMediaRecorderPauseResume(recorderOrCtor = globalThis?.MediaRecorder) {
  if (!recorderOrCtor) return false;
  if (typeof recorderOrCtor === 'function') {
    return (
      typeof recorderOrCtor.prototype?.pause === 'function' &&
      typeof recorderOrCtor.prototype?.resume === 'function'
    );
  }
  return (
    typeof recorderOrCtor.pause === 'function' &&
    typeof recorderOrCtor.resume === 'function'
  );
}

/**
 * Runs live capability-based device compatibility checks for a task BEFORE entering the studio.
 * IMPORTANT: NEVER blocks by Android OS version or User-Agent — allows ANY device whose
 * browser & hardware pass actual recording capability checks and task requirements.
 */
export async function runDeviceCompatibilityCheck({
  recordingRequirements = {},
  restrictionPolicy = null,
  facingMode = 'environment',
  env = globalThis,
} = {}) {
  const checks = [];
  const baseCaps = checkRecordingCapabilities(env);
  const enforceResolution = restrictionPolicy ? restrictionPolicy.enforceResolutionCheck !== false : true;
  const audioRequired = restrictionPolicy
    ? Boolean(restrictionPolicy.enforceAudioCheck)
    : recordingRequirements?.audioRequired !== false;
  const enforceOrientation = Boolean(restrictionPolicy?.enforceOrientationCheck);
  const effectiveRequirements = {
    ...recordingRequirements,
    audioRequired,
  };
  const requiredResolution = String(recordingRequirements?.resolution || '1080p Full HD');
  const requiredOrientation = String(recordingRequirements?.orientation || 'Any');

  checks.push({
    id: 'secureContext',
    label: 'Secure HTTPS Context',
    mandatory: true,
    passed: baseCaps.isSecureContext,
    detail: baseCaps.isSecureContext
      ? 'Verified HTTPS / secure origin'
      : 'Camera recording requires HTTPS (or localhost).',
  });

  checks.push({
    id: 'mediaDevices',
    label: 'MediaDevices API',
    mandatory: true,
    passed: baseCaps.hasGetUserMedia,
    detail: baseCaps.hasGetUserMedia
      ? 'Browser supports camera & microphone capture'
      : 'Browser does not support MediaDevices.getUserMedia.',
  });

  checks.push({
    id: 'mediaRecorder',
    label: 'MediaRecorder API',
    mandatory: true,
    passed: baseCaps.hasMediaRecorder,
    detail: baseCaps.hasMediaRecorder
      ? baseCaps.supportsPauseResume
        ? 'MediaRecorder ready (Pause/Resume supported)'
        : 'MediaRecorder available (Pause/Resume may be limited on this browser)'
      : 'Browser does not support MediaRecorder video encoding.',
  });

  const mimeSelection = selectBestRecordingMimeType(recordingRequirements, env?.MediaRecorder);
  const hasSupportedMime = Boolean(mimeSelection.mimeType || baseCaps.hasMediaRecorder);
  checks.push({
    id: 'codecs',
    label: 'Supported Video Format & Codec',
    mandatory: true,
    passed: hasSupportedMime,
    detail: mimeSelection.mimeType
      ? `Supported: ${mimeSelection.mimeType}`
      : baseCaps.hasMediaRecorder
        ? 'Browser default MediaRecorder codec will be used'
        : 'No supported video MIME type detected.',
  });

  if (!baseCaps.supported) {
    return {
      passed: false,
      checks,
      detectedCamera: null,
      supportsPauseResume: baseCaps.supportsPauseResume,
      preferredMimeType: mimeSelection.mimeType,
      summary: baseCaps.reason || 'Browser does not meet mandatory recording requirements.',
    };
  }

  // Probe live camera/microphone permissions & actual hardware capabilities, then immediately release stream
  let stream = null;
  let cameraPermissionOk = false;
  let micPermissionOk = !audioRequired;
  let resolutionOk = true;
  let resolutionDetail = `Requested ${requiredResolution}`;
  let detectedCamera = null;
  let permissionErrorMsg = '';

  const mediaDevices = env.navigator.mediaDevices;
  try {
    const constraints = buildMediaConstraints({ recordingRequirements: effectiveRequirements, facingMode });
    try {
      stream = await mediaDevices.getUserMedia(constraints);
    } catch (err) {
      if (err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError') {
        stream = await mediaDevices.getUserMedia(
          buildMediaConstraints({ recordingRequirements: effectiveRequirements, facingMode, fallbackSimple: true })
        );
      } else {
        throw err;
      }
    }

    const vTrack = stream.getVideoTracks?.()[0] || null;
    const aTrack = stream.getAudioTracks?.()[0] || null;

    cameraPermissionOk = Boolean(vTrack && vTrack.readyState !== 'ended');
    micPermissionOk = !audioRequired || Boolean(aTrack && aTrack.readyState !== 'ended');

    const vSettings = typeof vTrack?.getSettings === 'function' ? vTrack.getSettings() : {};
    const vCaps = typeof vTrack?.getCapabilities === 'function' ? vTrack.getCapabilities() : {};
    const actualW = Number(vSettings.width || 0);
    const actualH = Number(vSettings.height || 0);
    const maxCapW = Number(vCaps?.width?.max || actualW || 0);
    const maxCapH = Number(vCaps?.height?.max || actualH || 0);

    detectedCamera = {
      label: vTrack?.label || 'Camera',
      width: actualW,
      height: actualH,
      maxWidth: maxCapW,
      maxHeight: maxCapH,
      hasAudio: Boolean(aTrack),
    };

    // Check required resolution against actual/max camera capability (strictly only when numeric dimensions reported)
    const preset = RESOLUTION_PRESETS[requiredResolution];
    if (preset && (maxCapW > 0 || actualW > 0)) {
      const reqLong = Math.max(preset.width, preset.height);
      const reqShort = Math.min(preset.width, preset.height);
      const availLong = Math.max(maxCapW, maxCapH, actualW, actualH);
      const availShort = Math.min(
        maxCapW > 0 && maxCapH > 0 ? Math.min(maxCapW, maxCapH) : Math.min(actualW, actualH),
        availLong
      );
      // Allow reasonable sensor variance (e.g. 90% of nominal preset height) while catching truly incompatible hardware
      resolutionOk = availLong >= Math.round(reqLong * 0.85) && availShort >= Math.round(reqShort * 0.85);
      resolutionDetail = resolutionOk
        ? `Camera ready (${actualW || maxCapW}×${actualH || maxCapH} meets ${requiredResolution})`
        : `Camera max resolution (${availLong}×${availShort}) does not meet required ${requiredResolution} (${reqLong}×${reqShort}).`;
    } else if (requiredResolution === 'Audio Only') {
      resolutionOk = true;
      resolutionDetail = 'Audio-only specification';
    } else {
      resolutionDetail = actualW && actualH ? `Active camera ${actualW}×${actualH}` : `Requested ${requiredResolution}`;
    }
  } catch (err) {
    const mapped = mapMediaError(err);
    permissionErrorMsg = mapped.message;
    cameraPermissionOk = false;
    if (audioRequired) micPermissionOk = false;
    resolutionOk = false;
    resolutionDetail = 'Camera access required to verify resolution capability.';
  } finally {
    stopMediaStream(stream);
  }

  checks.push({
    id: 'camera',
    label: 'Camera Availability & Permission',
    mandatory: true,
    passed: cameraPermissionOk,
    detail: cameraPermissionOk
      ? `${detectedCamera?.label || 'Camera'} authorized and ready`
      : permissionErrorMsg || 'Camera permission denied or no camera detected.',
  });

  checks.push({
    id: 'microphone',
    label: audioRequired ? 'Microphone Availability & Permission' : 'Microphone (Optional)',
    mandatory: audioRequired,
    passed: micPermissionOk,
    detail: !audioRequired
      ? 'Audio is optional for this task'
      : micPermissionOk
        ? 'Microphone authorized and ready'
        : permissionErrorMsg || 'Microphone permission denied or no microphone detected.',
  });

  checks.push({
    id: 'resolution',
    label: enforceResolution
      ? `Resolution Capability (${requiredResolution})`
      : `Resolution Capability (${requiredResolution} — Bypassed by Admin)`,
    mandatory: enforceResolution,
    passed: enforceResolution ? resolutionOk : true,
    detail: enforceResolution
      ? resolutionDetail
      : `${resolutionDetail} — Resolution restriction bypassed by Admin policy.`,
  });

  const orientationLower = requiredOrientation.toLowerCase();
  const isStrictOrientation = orientationLower.includes('portrait') || orientationLower.includes('landscape');
  let orientationPassed = true;
  let orientationDetail = isStrictOrientation
    ? `Hold your device in ${requiredOrientation} mode while recording.`
    : 'Any stable camera orientation is accepted.';

  if (isStrictOrientation && enforceOrientation) {
    const w = Number(detectedCamera?.width || 0);
    const h = Number(detectedCamera?.height || 0);
    if (!cameraPermissionOk || w <= 0 || h <= 0) {
      orientationPassed = false;
      orientationDetail = `Camera access is required to verify ${requiredOrientation} orientation.`;
    } else {
      const expectsPortrait = orientationLower.includes('portrait');
      const isActualPortrait = h >= w;
      orientationPassed = expectsPortrait ? isActualPortrait : w >= h;
      orientationDetail = orientationPassed
        ? `Camera stream (${w}×${h}) matches required ${requiredOrientation}.`
        : `Camera stream is ${isActualPortrait ? 'Portrait' : 'Landscape'} (${w}×${h}), which does not match required ${requiredOrientation}. Rotate your device and re-run check.`;
    }
  }

  checks.push({
    id: 'orientation',
    label:
      isStrictOrientation && enforceOrientation
        ? `Orientation Requirement (${requiredOrientation})`
        : `Orientation Guidance (${requiredOrientation})`,
    mandatory: isStrictOrientation && enforceOrientation,
    passed: orientationPassed,
    detail: orientationDetail,
  });

  const allMandatoryPassed = checks.filter((c) => c.mandatory).every((c) => c.passed);
  const failedMandatory = checks.filter((c) => c.mandatory && !c.passed);

  return {
    passed: allMandatoryPassed,
    checks,
    detectedCamera,
    supportsPauseResume: baseCaps.supportsPauseResume,
    preferredMimeType: mimeSelection.mimeType,
    summary: allMandatoryPassed
      ? 'All mandatory device compatibility checks passed. You may start recording.'
      : failedMandatory.map((f) => `${f.label}: ${f.detail}`).join(' '),
  };
}

/**
 * Monotonic active recording timer using `performance.now()` (injected clock for deterministic unit tests).
 * - Pause stops active-time accumulation and tracks pause duration separately.
 * - Resume continues cleanly from previous active duration (never resets elapsed time).
 * - Paused time NEVER counts toward required recording duration.
 */
export function createActiveRecordingTimer({
  nowMs = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now(),
} = {}) {
  let state = 'idle'; // 'idle' | 'recording' | 'paused' | 'stopped'
  let activeAccumMs = 0;
  let pauseAccumMs = 0;
  let segmentStartMs = null;
  let pauseStartMs = null;

  const currentActiveMs = () => {
    if (state === 'recording' && segmentStartMs !== null) {
      return Math.max(0, activeAccumMs + Math.max(0, nowMs() - segmentStartMs));
    }
    return Math.max(0, activeAccumMs);
  };

  const currentPauseMs = () => {
    if (state === 'paused' && pauseStartMs !== null) {
      return Math.max(0, pauseAccumMs + Math.max(0, nowMs() - pauseStartMs));
    }
    return Math.max(0, pauseAccumMs);
  };

  return {
    start() {
      activeAccumMs = 0;
      pauseAccumMs = 0;
      pauseStartMs = null;
      segmentStartMs = nowMs();
      state = 'recording';
      return this.getSnapshot();
    },
    pause() {
      if (state !== 'recording') return this.getSnapshot();
      const t = nowMs();
      if (segmentStartMs !== null) {
        activeAccumMs += Math.max(0, t - segmentStartMs);
      }
      segmentStartMs = null;
      pauseStartMs = t;
      state = 'paused';
      return this.getSnapshot();
    },
    resume() {
      if (state !== 'paused') return this.getSnapshot();
      const t = nowMs();
      if (pauseStartMs !== null) {
        pauseAccumMs += Math.max(0, t - pauseStartMs);
      }
      pauseStartMs = null;
      segmentStartMs = t;
      state = 'recording';
      return this.getSnapshot();
    },
    stop() {
      const t = nowMs();
      if (state === 'recording' && segmentStartMs !== null) {
        activeAccumMs += Math.max(0, t - segmentStartMs);
      } else if (state === 'paused' && pauseStartMs !== null) {
        pauseAccumMs += Math.max(0, t - pauseStartMs);
      }
      segmentStartMs = null;
      pauseStartMs = null;
      state = 'stopped';
      return this.getSnapshot();
    },
    reset() {
      state = 'idle';
      activeAccumMs = 0;
      pauseAccumMs = 0;
      segmentStartMs = null;
      pauseStartMs = null;
      return this.getSnapshot();
    },
    getSnapshot(requiredDurationSeconds = 0) {
      const activeDurationMs = currentActiveMs();
      const pauseDurationMs = currentPauseMs();
      const activeDurationSec = Math.floor(activeDurationMs / 1000);
      const pauseDurationSec = Math.floor(pauseDurationMs / 1000);
      const reqSec = Math.max(0, Math.round(Number(requiredDurationSeconds) || 0));
      const remainingSeconds = reqSec > 0 ? Math.max(0, reqSec - activeDurationSec) : 0;
      const progressPct =
        reqSec > 0 ? Math.min(100, Math.round((activeDurationMs / (reqSec * 1000)) * 100)) : 0;
      return {
        state,
        activeDurationMs,
        activeDurationSec,
        pauseDurationMs,
        pauseDurationSec,
        requiredDurationSeconds: reqSec,
        remainingSeconds,
        progressPct,
        meetsRequiredDuration: reqSec > 0 ? activeDurationSec >= reqSec : activeDurationSec > 0,
      };
    },
  };
}

/**
 * Tracks unlimited local recording attempts before final submission.
 * Ensures discarded attempts can NEVER accidentally become the final submission,
 * while preserving clean attempt audit metadata.
 */
export function createRecordingAttemptTracker({ clock = () => new Date().toISOString() } = {}) {
  let attemptCounter = 0;
  let retakeCount = 0;
  let activeAttempt = null;
  const attempts = [];

  return {
    startAttempt() {
      if (activeAttempt && activeAttempt.status === 'active') {
        activeAttempt.status = 'discarded';
        activeAttempt.endedAtIso = activeAttempt.endedAtIso || clock();
      }
      attemptCounter += 1;
      activeAttempt = {
        attemptNumber: attemptCounter,
        startedAtIso: clock(),
        endedAtIso: '',
        activeDurationSec: 0,
        pauseDurationSec: 0,
        metadataDurationSec: null,
        status: 'active',
      };
      attempts.push(activeAttempt);
      return { ...activeAttempt };
    },
    completeAttempt({ activeDurationSec = 0, pauseDurationSec = 0, metadataDurationSec = null } = {}) {
      if (!activeAttempt) {
        this.startAttempt();
      }
      activeAttempt.endedAtIso = clock();
      activeAttempt.activeDurationSec = Math.max(0, Math.round(Number(activeDurationSec) || 0));
      activeAttempt.pauseDurationSec = Math.max(0, Math.round(Number(pauseDurationSec) || 0));
      activeAttempt.metadataDurationSec =
        Number.isFinite(Number(metadataDurationSec)) && Number(metadataDurationSec) > 0
          ? Math.round(Number(metadataDurationSec) * 10) / 10
          : null;
      activeAttempt.status = 'ready_for_review';
      return { ...activeAttempt };
    },
    discardCurrentAndPrepareRetake() {
      if (activeAttempt) {
        activeAttempt.status = 'discarded';
        activeAttempt.endedAtIso = activeAttempt.endedAtIso || clock();
        activeAttempt = null;
      }
      retakeCount += 1;
      return this.getAuditSummary();
    },
    markSelectedForSubmission() {
      if (!activeAttempt || activeAttempt.status === 'discarded') {
        throw new Error('Cannot submit a discarded or missing recording attempt.');
      }
      for (const a of attempts) {
        if (a !== activeAttempt && a.status !== 'discarded') {
          a.status = 'discarded';
        }
      }
      activeAttempt.status = 'selected';
      return this.getAuditSummary();
    },
    getCurrentAttempt() {
      return activeAttempt ? { ...activeAttempt } : null;
    },
    getAuditSummary() {
      const selected = attempts.find((a) => a.status === 'selected') || activeAttempt;
      return {
        attemptNumber: selected?.attemptNumber || attemptCounter,
        totalAttempts: attempts.length,
        retakeCount,
        startedAtIso: selected?.startedAtIso || '',
        endedAtIso: selected?.endedAtIso || '',
        activeDurationSec: selected?.activeDurationSec || 0,
        pauseDurationSec: selected?.pauseDurationSec || 0,
        metadataDurationSec: selected?.metadataDurationSec ?? null,
        selectedAttemptNumber: selected?.attemptNumber || null,
        attempts: attempts.map((a) => ({ ...a })),
      };
    },
  };
}

/**
 * Inspects actual generated video Blob duration and dimensions using browser HTMLVideoElement metadata.
 * Includes the Chromium WebM `Infinity` duration seek workaround so short videos cannot sneak past.
 */
export function inspectRecordedVideoMetadata(blob, { timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    if (!blob || typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      resolve({ ok: false, metadataDurationSec: null, videoWidth: 0, videoHeight: 0, error: 'Video metadata inspection unavailable in this environment.' });
      return;
    }

    const tempUrl = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.ondurationchange = null;
      video.ontimeupdate = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup errors
      }
      URL.revokeObjectURL(tempUrl);
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        metadataDurationSec: null,
        videoWidth: video.videoWidth || 0,
        videoHeight: video.videoHeight || 0,
        error: 'Timed out inspecting video metadata.',
      });
    }, timeoutMs);

    const resolveValidDuration = () => {
      const dur = Number(video.duration);
      if (Number.isFinite(dur) && dur > 0) {
        finish({
          ok: true,
          metadataDurationSec: Math.round(dur * 10) / 10,
          videoWidth: Number(video.videoWidth || 0),
          videoHeight: Number(video.videoHeight || 0),
          error: '',
        });
        return true;
      }
      return false;
    };

    video.onloadedmetadata = () => {
      if (resolveValidDuration()) return;
      // Known Chromium WebM MediaRecorder quirk: duration is Infinity until seeking near end
      if (video.duration === Infinity) {
        video.ontimeupdate = () => {
          video.ontimeupdate = null;
          video.currentTime = 0;
          if (!resolveValidDuration()) {
            finish({
              ok: false,
              metadataDurationSec: null,
              videoWidth: Number(video.videoWidth || 0),
              videoHeight: Number(video.videoHeight || 0),
              error: 'Could not determine exact video metadata duration.',
            });
          }
        };
        try {
          video.currentTime = 1e101;
        } catch {
          finish({
            ok: false,
            metadataDurationSec: null,
            videoWidth: Number(video.videoWidth || 0),
            videoHeight: Number(video.videoHeight || 0),
            error: 'Could not seek video to inspect metadata duration.',
          });
        }
      }
    };

    video.ondurationchange = () => {
      resolveValidDuration();
    };

    video.onerror = () => {
      finish({
        ok: false,
        metadataDurationSec: null,
        videoWidth: 0,
        videoHeight: 0,
        error: 'Generated video file could not be decoded by browser playback engine.',
      });
    };

    video.src = tempUrl;
  });
}

/**
 * Returns supported video MIME types ordered by quality/compatibility.
 */
export function getSupportedVideoMimeTypes(
  MediaRecorderCtor = globalThis?.MediaRecorder,
  preferredFormat = 'MP4',
  env = globalThis
) {
  if (!MediaRecorderCtor || typeof MediaRecorderCtor.isTypeSupported !== 'function') {
    return [];
  }
  const ua = String(env?.navigator?.userAgent || '');
  const isAndroid = /android/i.test(ua);
  const wantsMp4 = String(preferredFormat || '').toUpperCase().includes('MP4');
  const candidates = isAndroid
    ? ANDROID_SAFE_MIME_CANDIDATES
    : wantsMp4
      ? MP4_PREFERRED_MIME_CANDIDATES
      : WEBM_PREFERRED_MIME_CANDIDATES;
  const unique = [];
  for (const mime of candidates) {
    try {
      if (MediaRecorderCtor.isTypeSupported(mime) && !unique.includes(mime)) {
        unique.push(mime);
      }
    } catch {
      // Ignore browser-specific codec probe errors
    }
  }
  return unique;
}

/**
 * Picks the best supported codec/container for the task's videoFormat preference.
 */
export function selectBestRecordingMimeType(
  recordingRequirements = {},
  MediaRecorderCtor = globalThis?.MediaRecorder,
  env = globalThis
) {
  const preferredFormat = recordingRequirements?.videoFormat || 'MP4 (H.264)';
  const supported = getSupportedVideoMimeTypes(MediaRecorderCtor, preferredFormat, env);
  const mimeType = supported[0] || '';
  const { container, extension, codec } = parseVideoMimeDetails(mimeType);
  return {
    mimeType,
    container,
    extension,
    codec,
    supportedCount: supported.length,
  };
}

export function parseVideoMimeDetails(mimeType = '') {
  const raw = String(mimeType || '').trim().toLowerCase();
  const base = raw.split(';')[0].trim();
  const codecMatch = raw.match(/codecs\s*=\s*"?([^";]+)"?/i);
  const codec = codecMatch ? codecMatch[1].trim() : '';

  if (base === 'video/mp4') {
    return { baseMime: base, container: 'mp4', extension: 'mp4', codec };
  }
  if (base === 'video/quicktime') {
    return { baseMime: base, container: 'mov', extension: 'mov', codec };
  }
  if (base === 'video/webm') {
    return { baseMime: base, container: 'webm', extension: 'webm', codec };
  }
  return { baseMime: base || 'video/webm', container: 'webm', extension: 'webm', codec };
}

/**
 * Builds MediaDevices.getUserMedia constraints tailored to task recording requirements
 * and the selected front/rear camera facingMode (or explicit deviceId).
 */
export function buildMediaConstraints({
  recordingRequirements = {},
  facingMode = 'environment',
  deviceId = '',
  fallbackSimple = false,
} = {}) {
  const audioRequired = recordingRequirements?.audioRequired !== false;
  const audioConstraint = audioRequired
    ? fallbackSimple
      ? true
      : {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
    : false;

  if (fallbackSimple) {
    return {
      video: deviceId
        ? { deviceId: { exact: deviceId } }
        : facingMode
          ? { facingMode: { ideal: facingMode } }
          : true,
      audio: audioConstraint,
    };
  }

  const resKey = String(recordingRequirements?.resolution || '1080p Full HD');
  const baseRes = RESOLUTION_PRESETS[resKey] || RESOLUTION_PRESETS['1080p Full HD'];
  const isPortrait = String(recordingRequirements?.orientation || '')
    .toLowerCase()
    .includes('portrait');

  const idealWidth = isPortrait ? Math.min(baseRes.width, baseRes.height) : Math.max(baseRes.width, baseRes.height);
  const idealHeight = isPortrait ? Math.max(baseRes.width, baseRes.height) : Math.min(baseRes.width, baseRes.height);

  const fpsNum = Number.parseInt(String(recordingRequirements?.fps || '30'), 10);
  const idealFps = Number.isFinite(fpsNum) && fpsNum >= 15 && fpsNum <= 60 ? fpsNum : 30;

  const videoConstraint = {
    width: { ideal: idealWidth },
    height: { ideal: idealHeight },
    frameRate: { ideal: idealFps, max: 60 },
  };

  if (deviceId) {
    videoConstraint.deviceId = { exact: deviceId };
  } else if (facingMode === 'user' || facingMode === 'environment') {
    videoConstraint.facingMode = { ideal: facingMode };
  }

  return {
    video: videoConstraint,
    audio: audioConstraint,
  };
}

/**
 * Acquires the highest practical native camera stream without upscaling low-resolution hardware.
 * Tries preferred resolution (defaulting to 1080p Full HD @ 30fps) -> 1080p relaxed -> 720p HD -> native default,
 * and upgrades track constraints via `applyConstraints()` strictly clamped to `track.getCapabilities()` max values.
 */
export async function acquireBestCameraStream({
  recordingRequirements = {},
  facingMode = 'environment',
  deviceId = '',
  env = globalThis,
} = {}) {
  const mediaDevices = env?.navigator?.mediaDevices;
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
    throw Object.assign(new Error('MediaDevices.getUserMedia is unavailable.'), { name: 'NotSupportedError' });
  }

  const audioRequired = recordingRequirements?.audioRequired !== false;
  const resKey = String(recordingRequirements?.resolution || '1080p Full HD');
  const targetRes = RESOLUTION_PRESETS[resKey] || RESOLUTION_PRESETS['1080p Full HD'];
  const isPortrait = String(recordingRequirements?.orientation || '')
    .toLowerCase()
    .includes('portrait');
  const fpsNum = Number.parseInt(String(recordingRequirements?.fps || '30'), 10);
  const idealFps = Number.isFinite(fpsNum) && fpsNum >= 15 && fpsNum <= 60 ? fpsNum : 30;

  const targetW = isPortrait ? Math.min(targetRes.width, targetRes.height) : Math.max(targetRes.width, targetRes.height);
  const targetH = isPortrait ? Math.max(targetRes.width, targetRes.height) : Math.min(targetRes.width, targetRes.height);

  const primaryConstraints = buildMediaConstraints({
    recordingRequirements,
    facingMode,
    deviceId,
    fallbackSimple: false,
  });

  // Progressive fallback ladder: Task Target (default 1080p) -> 720p HD -> simple native camera
  const ladder = [
    primaryConstraints,
    buildMediaConstraints({
      recordingRequirements: { ...recordingRequirements, resolution: '720p HD', audioRequired },
      facingMode,
      deviceId,
      fallbackSimple: false,
    }),
    buildMediaConstraints({
      recordingRequirements: { ...recordingRequirements, audioRequired },
      facingMode,
      deviceId: '',
      fallbackSimple: true,
    }),
  ];

  let stream = null;
  let lastError = null;
  for (let i = 0; i < ladder.length; i += 1) {
    try {
      stream = await mediaDevices.getUserMedia(ladder[i]);
      break;
    } catch (err) {
      lastError = err;
      const retryable =
        err?.name === 'OverconstrainedError' ||
        err?.name === 'ConstraintNotSatisfiedError' ||
        (i === 0 && Boolean(deviceId) && err?.name === 'NotFoundError');
      if (!retryable || i === ladder.length - 1) {
        throw err;
      }
    }
  }

  if (!stream) {
    throw lastError || new Error('Unable to acquire camera stream.');
  }

  // Upgrade stream resolution/frameRate strictly within real hardware capabilities (never upscaling!)
  // Compare long-edge vs long-edge & preserve current track orientation so we NEVER force landscape
  // width/height onto a portrait sensor (which causes Android Camera2 odd-stride cropping/corruption).
  const videoTrack = stream.getVideoTracks?.()[0];
  if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
    const caps = typeof videoTrack.getCapabilities === 'function' ? videoTrack.getCapabilities() : null;
    const settings = typeof videoTrack.getSettings === 'function' ? videoTrack.getSettings() : {};
    const capMaxW = Number(caps?.width?.max || 0);
    const capMaxH = Number(caps?.height?.max || 0);
    const capMaxFps = Number(caps?.frameRate?.max || 0);
    const curW = Number(settings.width || 0);
    const curH = Number(settings.height || 0);
    const targetLong = Math.max(targetW, targetH);
    const targetShort = Math.min(targetW, targetH);
    const curLong = Math.max(curW, curH);
    const curShort = Math.min(curW, curH);

    const upgrade = {};
    if (capMaxW > 0 && capMaxH > 0) {
      const capLong = Math.max(capMaxW, capMaxH);
      const capShort = Math.min(capMaxW, capMaxH);
      const clampedLong = Math.min(targetLong, capLong);
      const clampedShort = Math.min(targetShort, capShort);
      if (clampedLong > curLong || clampedShort > curShort) {
        const streamIsPortrait = curH > curW && curW > 0;
        upgrade.width = { ideal: streamIsPortrait ? clampedShort : clampedLong };
        upgrade.height = { ideal: streamIsPortrait ? clampedLong : clampedShort };
      }
    }
    if (capMaxFps > 0) {
      const clampedFps = Math.min(idealFps, capMaxFps);
      if (!settings.frameRate || settings.frameRate < clampedFps) {
        upgrade.frameRate = { ideal: clampedFps };
      }
    }
    if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
      upgrade.focusMode = 'continuous';
    }
    if (Object.keys(upgrade).length > 0) {
      try {
        await videoTrack.applyConstraints(upgrade);
      } catch {
        // Gracefully retain already-active stream if device rejects post-open constraint tuning
      }
    }
  }

  return stream;
}

/**
 * Selects optimal MediaRecorder options (codec + resolution-appropriate video/audio bitrate)
 * so mobile browsers do not default to overly compressed low-bitrate video while never
 * claiming or upscaling unsupported quality.
 */
export function buildMediaRecorderOptions({
  recordingRequirements = {},
  stream = null,
  MediaRecorderCtor = globalThis?.MediaRecorder,
  env = globalThis,
} = {}) {
  const bestMime = selectBestRecordingMimeType(recordingRequirements, MediaRecorderCtor, env);
  const videoTrack = stream?.getVideoTracks?.()[0] || null;
  const audioTracks = stream?.getAudioTracks?.() || [];
  const settings = typeof videoTrack?.getSettings === 'function' ? videoTrack.getSettings() : {};
  const actualWidth = Number(settings.width || 0);
  const actualHeight = Number(settings.height || 0);
  const actualFrameRate = Math.round(Number(settings.frameRate || 0));
  const actualLong = Math.max(actualWidth, actualHeight);
  const actualShort = Math.min(actualWidth, actualHeight);
  const isVp9 = String(bestMime.codec || '').toLowerCase().includes('vp9');

  let videoBitsPerSecond = isVp9 ? 6_000_000 : 8_000_000; // Crisp 1080p capture
  if (actualLong >= 3840 || actualShort >= 2160) {
    videoBitsPerSecond = isVp9 ? 11_000_000 : 14_000_000; // 4K UHD
  } else if (actualLong >= 1920 || actualShort >= 1080) {
    videoBitsPerSecond = isVp9 ? 6_000_000 : 8_000_000; // 1080p Full HD
  } else if (actualLong >= 1280 || actualShort >= 720) {
    videoBitsPerSecond = isVp9 ? 3_500_000 : 4_500_000; // 720p HD
  } else if (actualLong > 0) {
    videoBitsPerSecond = 2_500_000; // Sub-720p native sensors (no upscaling)
  }

  const options = { videoBitsPerSecond };
  if (bestMime.mimeType) {
    options.mimeType = bestMime.mimeType;
  }
  let audioBitsPerSecond = 0;
  if (audioTracks.length > 0) {
    audioBitsPerSecond = 128_000;
    options.audioBitsPerSecond = audioBitsPerSecond;
  }

  return {
    options,
    bestMime,
    videoBitsPerSecond,
    audioBitsPerSecond,
    actualWidth,
    actualHeight,
    actualFrameRate,
  };
}

/**
 * Best-effort Fullscreen API + Landscape Orientation lock for mobile full-screen camera recording.
 * Waits briefly for Android screen rotation to settle when orientation changes from portrait -> landscape
 * so MediaRecorder never starts mid-rotation (which causes YUV stride corruption bands).
 * Gracefully handles unsupported or restricted browsers (e.g. iOS Safari) without throwing.
 */
export async function enterFullscreenAndLandscape({
  element = null,
  preferLandscape = true,
  settleMs = 350,
  env = globalThis,
} = {}) {
  let fullscreenEntered = false;
  let orientationLocked = false;
  let orientationChanged = false;
  const doc = env?.document;
  const target = element || doc?.documentElement || null;
  const wasPortraitBefore =
    Number(env?.innerHeight || 0) > Number(env?.innerWidth || 0) ||
    String(env?.screen?.orientation?.type || '').includes('portrait');

  if (target) {
    try {
      const alreadyFullscreen = Boolean(doc?.fullscreenElement || doc?.webkitFullscreenElement);
      if (alreadyFullscreen) {
        fullscreenEntered = true;
      } else if (typeof target.requestFullscreen === 'function') {
        await target.requestFullscreen({ navigationUI: 'hide' });
        fullscreenEntered = true;
      } else if (typeof target.webkitRequestFullscreen === 'function') {
        await target.webkitRequestFullscreen();
        fullscreenEntered = true;
      }
    } catch {
      fullscreenEntered = false;
    }
  }

  if (preferLandscape) {
    const orientationApi = env?.screen?.orientation;
    if (orientationApi && typeof orientationApi.lock === 'function') {
      try {
        await orientationApi.lock('landscape');
        orientationLocked = true;
        orientationChanged = wasPortraitBefore;
      } catch {
        orientationLocked = false;
      }
    }
  }

  // Wait briefly for Android display & Camera2 HAL rotation to complete before opening/recording
  if (orientationLocked && orientationChanged && settleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  }

  return { fullscreenEntered, orientationLocked, orientationChanged };
}

/**
 * Safely unlocks screen orientation and exits Fullscreen API when recording finishes or user exits.
 */
export async function exitFullscreenAndRestoreOrientation({ env = globalThis } = {}) {
  const orientationApi = env?.screen?.orientation;
  if (orientationApi && typeof orientationApi.unlock === 'function') {
    try {
      orientationApi.unlock();
    } catch {
      // Ignore browsers where orientation unlock throws when not locked
    }
  }

  const doc = env?.document;
  if (!doc) return;
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore already-exited fullscreen errors
  }
}

/**
 * Maps browser MediaDevices / MediaRecorder errors into actionable contributor messages.
 */
export function mapMediaError(error) {
  const name = String(error?.name || '');
  const message = String(error?.message || '');

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      code: 'PERMISSION_DENIED',
      title: 'Camera or Microphone Permission Denied',
      message:
        'Please allow camera and microphone access in your browser address bar or device settings, then click Retry Camera.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'DEVICE_NOT_FOUND',
      title: 'No Camera or Microphone Found',
      message:
        'We could not detect a working camera or microphone on this device. Connect a camera/mic and try again.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'DEVICE_IN_USE',
      title: 'Camera or Microphone Already In Use',
      message:
        'Another app or browser tab is currently using your camera or microphone. Close other apps and click Retry Camera.',
    };
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'CONSTRAINTS_UNSUPPORTED',
      title: 'Requested Camera Mode Unavailable',
      message:
        'Your camera could not match the exact requested resolution or facing mode. Switching to standard camera settings.',
    };
  }
  if (name === 'SecurityError') {
    return {
      code: 'INSECURE_CONTEXT',
      title: 'Secure HTTPS Connection Required',
      message:
        'Browser security policies require HTTPS to access your camera and microphone.',
    };
  }

  return {
    code: 'MEDIA_ERROR',
    title: 'Unable to Initialize Camera',
    message: message || 'An unexpected error occurred while starting your camera or microphone.',
  };
}

/**
 * Safely stops every track in a MediaStream to release camera/mic hardware LED immediately.
 */
export function stopMediaStream(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-ended track
    }
  }
}

/**
 * Enumerates available video input devices (cameras) so the UI knows whether camera switching is supported.
 */
export async function listAvailableCameras(env = globalThis) {
  const mediaDevices = env?.navigator?.mediaDevices;
  if (!mediaDevices || typeof mediaDevices.enumerateDevices !== 'function') {
    return [];
  }
  try {
    const devices = await mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'videoinput')
      .map((d, index) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${index + 1}`,
      }));
  } catch {
    return [];
  }
}

/**
 * Strictly validates a recorded video against task requirements, assignment ownership,
 * task lifecycle status, file size, format, audio presence, and duplicate submission prevention.
 */
export function validateRecordedVideo({
  assignment,
  currentUserUid,
  existingSubmission = null,
  recording = {},
  maxFileSizeBytes = DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  durationToleranceSec = METADATA_DURATION_TOLERANCE_SEC,
  allowedRecordingDurationSec = 0,
  allowMultiSession = false,
} = {}) {
  const errors = [];
  const warnings = [];
  const checks = [];

  const req = assignment?.recordingRequirements || {};
  const effectiveRestrictions = resolveEffectiveRestrictions(assignment || {});
  const durationConfig = resolveTaskRequiredDuration(assignment);
  const isSharedCapacityMode = Boolean(
    allowMultiSession || (Number.isFinite(Number(allowedRecordingDurationSec)) && Number(allowedRecordingDurationSec) > 0)
  );
  // In Shared Capacity Mode: per-clip floor is Project/Task minDurationSec (>= 60s), while
  // Task `requiredDurationSeconds` is the SHARED CUMULATIVE TASK CAPACITY (not a per-clip minimum).
  // In Legacy Single-Clip Mode (direct calls without reservation/shared-capacity args): preserve existing tests.
  const configuredMinClip = Number(req.minDurationSec);
  const minDurationSec = isSharedCapacityMode
    ? Number.isFinite(configuredMinClip) && configuredMinClip >= MIN_REQUIRED_VIDEO_DURATION_SECONDS
      ? Math.round(configuredMinClip)
      : MIN_REQUIRED_VIDEO_DURATION_SECONDS
    : durationConfig.isConfigured
      ? Math.max(MIN_REQUIRED_VIDEO_DURATION_SECONDS, durationConfig.requiredDurationSeconds)
      : 0;
  const configuredTaskCapacitySec = durationConfig.isConfigured
    ? durationConfig.requiredDurationSeconds
    : 0;
  const configuredProjectMaxSec =
    Number.isFinite(Number(req.maxDurationSec)) && Number(req.maxDurationSec) > 0
      ? Number(req.maxDurationSec)
      : 0;
  const activeMaxAllowedSec = isSharedCapacityMode
    ? Number.isFinite(Number(allowedRecordingDurationSec)) && Number(allowedRecordingDurationSec) > 0
      ? Math.round(Number(allowedRecordingDurationSec))
      : configuredTaskCapacitySec > 0 && configuredProjectMaxSec > 0
        ? Math.min(configuredTaskCapacitySec, configuredProjectMaxSec)
        : configuredTaskCapacitySec || configuredProjectMaxSec
    : configuredProjectMaxSec;
  const audioRequired = effectiveRestrictions.enforceAudioCheck;

  // 0. Task duration configuration check
  if (!durationConfig.isConfigured) {
    checks.push({
      id: 'durationConfig',
      label: 'Task shared duration configuration',
      passed: false,
      detail: durationConfig.warning,
    });
    errors.push(durationConfig.warning);
  }

  // 1. Task ownership verification
  const ownerOk = Boolean(
    assignment && currentUserUid && assignment.candidateUid === currentUserUid
  );
  checks.push({
    id: 'ownership',
    label: 'Assigned task ownership',
    passed: ownerOk,
    detail: ownerOk ? 'Verified for your account' : 'This recording task is not assigned to your account.',
  });
  if (!ownerOk) {
    errors.push('Task ownership verification failed. You can only record tasks assigned to your account.');
  }

  // 2. Duplicate submission prevention (allows cumulative multi-session clips when shared capacity remains
  //    OR explicit QC Revision Requested re-recordings)
  const isLockedStatus = Boolean(
    assignment &&
      (assignment.status === 'Completed' ||
        (!allowMultiSession && LOCKED_ASSIGNMENT_STATUSES.includes(assignment.status)))
  );
  const hasBlockingExistingSubmission = Boolean(
    !allowMultiSession &&
      existingSubmission &&
      existingSubmission.qcStatus !== 'REVISION_REQUESTED' &&
      assignment?.status !== 'Revision Requested'
  );
  const duplicateOk = !isLockedStatus && !hasBlockingExistingSubmission;
  checks.push({
    id: 'duplicate',
    label: 'Duplicate submission & task lock check',
    passed: duplicateOk,
    detail: duplicateOk
      ? allowMultiSession
        ? 'Multi-session shared recording enabled'
        : assignment?.status === 'Revision Requested' || existingSubmission?.qcStatus === 'REVISION_REQUESTED'
          ? 'Authorized revision re-recording enabled'
          : 'No existing submission on file'
      : assignment?.status === 'Completed'
        ? 'This task is already completed and locked.'
        : 'This task has already been submitted and is locked awaiting QC.',
  });
  if (!duplicateOk) {
    errors.push(
      assignment?.status === 'Completed'
        ? 'This task is already completed and locked against further recording.'
        : 'A recording has already been submitted for this task assignment. Duplicate submissions are blocked.'
    );
  }

  // 3. Task status eligibility
  const allowedStatuses = allowMultiSession
    ? [...RECORDABLE_ASSIGNMENT_STATUSES, 'Submitted']
    : RECORDABLE_ASSIGNMENT_STATUSES;
  const statusOk = Boolean(assignment && allowedStatuses.includes(assignment.status));
  checks.push({
    id: 'taskStatus',
    label: 'Task status eligibility',
    passed: statusOk,
    detail: statusOk
      ? `Status "${assignment.status}" accepts recording`
      : `Status "${assignment?.status || 'Unknown'}" cannot accept new recordings.`,
  });
  if (!statusOk) {
    errors.push(
      `Task status is "${assignment?.status || 'Unknown'}". Only Pending, Assigned, In Progress, or Revision Requested tasks accept recordings.`
    );
  }

  // 4. Video format & non-empty recording
  const rawMime = String(recording?.mimeType || '').trim().toLowerCase();
  const baseMime = rawMime.split(';')[0].trim();
  const formatOk = ALLOWED_VIDEO_MIME_PREFIXES.includes(baseMime);
  checks.push({
    id: 'format',
    label: 'Supported video format',
    passed: formatOk,
    detail: formatOk ? `${baseMime} (${parseVideoMimeDetails(rawMime).extension.toUpperCase()})` : `Unsupported format "${rawMime || 'none'}"`,
  });
  if (!formatOk) {
    errors.push(`Recorded video format "${rawMime || 'unknown'}" is not supported. Use WebM or MP4 video.`);
  }

  // 5. Technical upload capacity limit (central Firestore policy; fail-closed if invalid; zero arbitrary min size)
  const sizeBytes = Number(recording?.sizeBytes ?? recording?.blob?.size ?? 0);
  const hasValidCeiling = Number.isFinite(maxFileSizeBytes) && maxFileSizeBytes > 0;
  const sizeOk =
    hasValidCeiling &&
    Number.isFinite(sizeBytes) &&
    sizeBytes >= DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES &&
    sizeBytes <= maxFileSizeBytes;
  checks.push({
    id: 'fileSize',
    label: 'Upload capacity limit',
    passed: sizeOk,
    detail: !hasValidCeiling
      ? 'Authoritative upload size configuration could not be loaded (fail-closed).'
      : sizeOk
        ? `${formatFileSize(sizeBytes)} (within ${formatFileSize(maxFileSizeBytes)} active limit)`
        : sizeBytes < DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES
          ? 'Recording file is empty (0 bytes).'
          : `${formatFileSize(sizeBytes)} exceeds ${formatFileSize(maxFileSizeBytes)} active limit.`,
  });
  if (!sizeOk) {
    errors.push(
      !hasValidCeiling
        ? 'Active video upload size configuration could not be loaded or validated. Please refresh or contact Super Admin.'
        : sizeBytes < DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES
          ? 'Recorded video is empty. Please record again.'
          : `Recorded file size (${formatFileSize(sizeBytes)}) exceeds maximum allowed size (${formatFileSize(maxFileSizeBytes)}). Please record a smaller clip or lower camera resolution.`
    );
  }

  // 6. Minimum duration (prefer actual inspected video metadata duration; reject if metadata inspection explicitly errored;
  //    strictly enforce >= 1 minute minimum actual duration as well as Admin-configured task duration)
  const metadataInspectError = String(recording?.metadataInspectError || '').trim();
  const hasMetadataDuration =
    !metadataInspectError &&
    Number.isFinite(Number(recording?.metadataDurationSec)) &&
    Number(recording.metadataDurationSec) > 0;
  const effectiveDurationSec = hasMetadataDuration
    ? Number(recording.metadataDurationSec)
    : Number(recording?.durationSec || 0);
  const safeTolerance = hasMetadataDuration
    ? Math.min(Math.max(0, Number(durationToleranceSec) || 0), Math.floor(minDurationSec * 0.1))
    : 0;
  const meetsOneMinuteFloor =
    Number.isFinite(effectiveDurationSec) && effectiveDurationSec >= MIN_REQUIRED_VIDEO_DURATION_SECONDS;
  const minDurOk =
    !metadataInspectError &&
    durationConfig.isConfigured &&
    meetsOneMinuteFloor &&
    effectiveDurationSec + safeTolerance >= minDurationSec;
  const remainingShortfallSec = minDurationSec > 0
    ? Math.max(0, Math.ceil(minDurationSec - effectiveDurationSec))
    : 0;

  checks.push({
    id: 'minDuration',
    label: `Required duration (${formatConfiguredDurationLabel(minDurationSec)})`,
    passed: minDurOk,
    detail: metadataInspectError
      ? `Video metadata could not be verified (${metadataInspectError}). Please retake the recording.`
      : !durationConfig.isConfigured
        ? 'Admin must configure a required duration'
        : minDurOk
          ? `Verified ${formatRecordingDuration(Math.round(effectiveDurationSec))}${hasMetadataDuration ? ' (from video metadata)' : ''}`
          : `Recorded ${formatRecordingDuration(Math.floor(effectiveDurationSec))} — short by ${formatRecordingDuration(remainingShortfallSec)} (required ${formatRecordingDuration(minDurationSec)}).`,
  });
  if (metadataInspectError) {
    errors.push(
      `Actual video metadata duration could not be verified (${metadataInspectError}). Displayed timer alone is not accepted — please retake your recording.`
    );
  } else if (durationConfig.isConfigured && !minDurOk) {
    errors.push(
      `Recording duration (${formatRecordingDuration(Math.floor(effectiveDurationSec))}) is shorter than the required minimum of ${formatConfiguredDurationLabel(minDurationSec)} by ${formatRecordingDuration(remainingShortfallSec)}. Please record a longer video.`
    );
  }

  // 7. Maximum allowed recording duration (enforces active shared capacity reservation or project/task cap)
  if (activeMaxAllowedSec > 0) {
    const maxTol = Math.max(0, Number(durationToleranceSec) || 0);
    const maxDurOk =
      Number.isFinite(effectiveDurationSec) &&
      effectiveDurationSec > 0 &&
      effectiveDurationSec <= activeMaxAllowedSec + maxTol;
    checks.push({
      id: 'maxDuration',
      label: `Remaining shared capacity (${formatRecordingDuration(activeMaxAllowedSec)})`,
      passed: maxDurOk,
      detail: maxDurOk
        ? `Within ${formatRecordingDuration(activeMaxAllowedSec)} remaining capacity`
        : `Recorded ${formatRecordingDuration(Math.round(effectiveDurationSec))} exceeds allowed ${formatRecordingDuration(activeMaxAllowedSec)}.`,
    });
    if (!maxDurOk && effectiveDurationSec > activeMaxAllowedSec + maxTol) {
      errors.push(
        `Recording duration (${formatRecordingDuration(Math.round(effectiveDurationSec))}) exceeds the maximum allowed limit of ${formatRecordingDuration(activeMaxAllowedSec)}.`
      );
    }
  }

  // 8. Audio requirement
  const hasAudio = Boolean(recording?.hasAudio);
  const audioOk = !audioRequired || hasAudio;
  checks.push({
    id: 'audio',
    label: audioRequired ? 'Audio track required' : 'Audio optional',
    passed: audioOk,
    detail: audioOk
      ? hasAudio
        ? 'Microphone audio captured'
        : 'Video-only allowed for this task'
      : 'Microphone audio track is missing.',
  });
  if (!audioOk) {
    errors.push('This task requires clear audio, but no microphone audio track was captured.');
  }

  // Advisory warnings (non-blocking)
  if (resolveProjectOwnershipType(assignment) === 'CLIENT_PROJECT') {
    warnings.push(
      'This task belongs to a Client Project. Confirm with your coordinator whether you should submit here or via the external Client Recording App.'
    );
  }
  const expectedFormat = String(req.videoFormat || '').toUpperCase();
  if (expectedFormat.includes('MP4') && baseMime === 'video/webm') {
    warnings.push(
      'Recorded in WebM (VP8/VP9) for clean, distortion-free mobile capture; fully supported in QC playback and dataset export.'
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checks,
    effectiveDurationSec,
    requiredDurationSeconds: minDurationSec,
    remainingShortfallSec,
  };
}

export function formatRecordingDuration(totalSeconds = 0) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatFileSize(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
