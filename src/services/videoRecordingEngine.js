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

import { resolveProjectOwnershipType } from './datasetProjectsService';

export const DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB safe browser upload ceiling
export const DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES = 1024; // 1 KB minimum non-empty clip
export const ALLOWED_VIDEO_MIME_PREFIXES = ['video/webm', 'video/mp4', 'video/quicktime'];
export const RECORDABLE_ASSIGNMENT_STATUSES = ['Pending', 'Assigned', 'In Progress', 'Revision Requested'];

const MP4_PREFERRED_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
];

const WEBM_PREFERRED_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=h264,opus',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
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

  return {
    supported: true,
    isSecureContext: true,
    hasGetUserMedia: true,
    hasEnumerateDevices,
    hasMediaRecorder: true,
    supportedMimeTypes,
    preferredMimeType,
    reason: '',
  };
}

/**
 * Returns supported video MIME types ordered by quality/compatibility.
 */
export function getSupportedVideoMimeTypes(
  MediaRecorderCtor = globalThis?.MediaRecorder,
  preferredFormat = 'MP4'
) {
  if (!MediaRecorderCtor || typeof MediaRecorderCtor.isTypeSupported !== 'function') {
    return [];
  }
  const wantsMp4 = String(preferredFormat || '').toUpperCase().includes('MP4');
  const candidates = wantsMp4 ? MP4_PREFERRED_MIME_CANDIDATES : WEBM_PREFERRED_MIME_CANDIDATES;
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
  MediaRecorderCtor = globalThis?.MediaRecorder
) {
  const preferredFormat = recordingRequirements?.videoFormat || 'MP4 (H.264)';
  const supported = getSupportedVideoMimeTypes(MediaRecorderCtor, preferredFormat);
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
} = {}) {
  const errors = [];
  const warnings = [];
  const checks = [];

  const req = assignment?.recordingRequirements || {};
  const minDurationSec =
    Number.isFinite(Number(req.minDurationSec)) && Number(req.minDurationSec) >= 0
      ? Number(req.minDurationSec)
      : 60;
  const maxDurationSec =
    Number.isFinite(Number(req.maxDurationSec)) && Number(req.maxDurationSec) > 0
      ? Number(req.maxDurationSec)
      : 600;
  const audioRequired = req.audioRequired !== false;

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

  // 2. Duplicate submission prevention (allows re-recording ONLY when Super Admin explicitly sets REVISION_REQUESTED)
  const hasBlockingExistingSubmission = Boolean(
    existingSubmission && existingSubmission.qcStatus !== 'REVISION_REQUESTED'
  );
  const duplicateOk = !hasBlockingExistingSubmission;
  checks.push({
    id: 'duplicate',
    label: 'Duplicate submission check',
    passed: duplicateOk,
    detail: duplicateOk
      ? existingSubmission?.qcStatus === 'REVISION_REQUESTED'
        ? 'Authorized revision re-recording enabled'
        : 'No existing submission on file'
      : 'A video submission already exists for this task assignment.',
  });
  if (!duplicateOk) {
    errors.push('A recording has already been submitted for this task assignment. Duplicate submissions are blocked.');
  }

  // 3. Task status eligibility
  const statusOk = Boolean(
    assignment && RECORDABLE_ASSIGNMENT_STATUSES.includes(assignment.status)
  );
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
      `Task status is "${assignment?.status || 'Unknown'}". Only Pending, Assigned, or In Progress tasks accept recordings.`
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

  // 5. File size limits
  const sizeBytes = Number(recording?.sizeBytes ?? recording?.blob?.size ?? 0);
  const sizeOk =
    Number.isFinite(sizeBytes) &&
    sizeBytes >= DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES &&
    sizeBytes <= maxFileSizeBytes;
  checks.push({
    id: 'fileSize',
    label: 'File size limit',
    passed: sizeOk,
    detail: sizeOk
      ? `${formatFileSize(sizeBytes)} (max ${formatFileSize(maxFileSizeBytes)})`
      : sizeBytes < DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES
        ? 'Recording file is empty or corrupted.'
        : `${formatFileSize(sizeBytes)} exceeds ${formatFileSize(maxFileSizeBytes)} limit.`,
  });
  if (!sizeOk) {
    errors.push(
      sizeBytes < DEFAULT_MIN_VIDEO_FILE_SIZE_BYTES
        ? 'Recorded video is empty. Please record again.'
        : `Recorded file size (${formatFileSize(sizeBytes)}) exceeds maximum allowed size (${formatFileSize(maxFileSizeBytes)}).`
    );
  }

  // 6. Minimum duration
  const durationSec = Number(recording?.durationSec || 0);
  const minDurOk = Number.isFinite(durationSec) && durationSec >= minDurationSec;
  checks.push({
    id: 'minDuration',
    label: `Minimum duration (${formatRecordingDuration(minDurationSec)})`,
    passed: minDurOk,
    detail: minDurOk
      ? `Recorded ${formatRecordingDuration(durationSec)}`
      : `Recorded ${formatRecordingDuration(durationSec)} — minimum required is ${formatRecordingDuration(minDurationSec)}.`,
  });
  if (!minDurOk) {
    errors.push(
      `Recording duration (${formatRecordingDuration(durationSec)}) is shorter than the required minimum of ${formatRecordingDuration(minDurationSec)}.`
    );
  }

  // 7. Maximum duration
  const maxDurOk = Number.isFinite(durationSec) && durationSec > 0 && durationSec <= maxDurationSec;
  checks.push({
    id: 'maxDuration',
    label: `Maximum duration (${formatRecordingDuration(maxDurationSec)})`,
    passed: maxDurOk,
    detail: maxDurOk
      ? `Within ${formatRecordingDuration(maxDurationSec)} limit`
      : `Recorded ${formatRecordingDuration(durationSec)} exceeds maximum ${formatRecordingDuration(maxDurationSec)}.`,
  });
  if (!maxDurOk && durationSec > maxDurationSec) {
    errors.push(
      `Recording duration (${formatRecordingDuration(durationSec)}) exceeds the maximum allowed limit of ${formatRecordingDuration(maxDurationSec)}.`
    );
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
      'Your browser recorded in WebM because native MP4 MediaRecorder encoding is unavailable on this browser; server-side transcoding may be applied in QC.'
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checks,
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
