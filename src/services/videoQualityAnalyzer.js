/**
 * FutureZar Module A — Intelligent Browser-Side Technical Video Quality Analyzer
 *
 * Architecture & Honesty Invariants:
 * 1. Pure browser-side computer vision (downscaled 96x54 offscreen canvas) — ZERO paid external AI APIs.
 * 2. Strictly separates:
 *      - `technicalVideoQuality` (measurable brightness, exposure, sharpness, stability, resolution, FPS, bitrate, audio)
 *      - `taskExecutionQuality` (`MANUAL_QC_REQUIRED` — never claims CV verified task execution)
 *      - `datasetSuitability` (advisory recommendation: READY_FOR_REVIEW | REVIEW_WITH_WARNINGS | RETAKE_RECOMMENDED)
 * 3. Distinguishes global camera shake (whole-frame 3x3 background shift) from localized task hand movement
 *    (foreground/center motion while outer background zones remain steady).
 * 4. Task-specific quality profiles (Vegetable Cutting, Vegetable Washing, Packing, Walking/Mobile POV,
 *    Object Inspection, General Standard) — never applies one universal shake threshold to walking POV tasks.
 * 5. Preserves original video 100% untouched — read-only canvas sampling; never stabilizes, sharpens,
 *    denoises, or overwrites source recordings.
 */

export const QUALITY_STATES = Object.freeze({
  GOOD: 'GOOD',
  WARNING: 'WARNING',
  POOR: 'POOR',
});

export const TASK_QUALITY_PROFILES = Object.freeze({
  GENERAL_STANDARD: {
    id: 'GENERAL_STANDARD',
    label: 'General Standard Recording',
    description: 'Balanced technical quality checks suitable for general indoor or outdoor recording tasks.',
    cameraStabilityMode: 'stationary', // 'stationary' | 'semi_stable' | 'mobile'
    minBrightness: 48,
    maxBrightness: 220,
    maxOverexposedRatio: 0.22,
    minSharpnessVariance: 42,
    shakeZoneThreshold: 6, // Out of 9 zones moving simultaneously -> global camera shake
    shakeDeltaThreshold: 22,
    allowHighForegroundMotion: false,
    requireCenterSubject: true,
    minCenterEdgeEnergy: 12,
    targetMinHeight: 720,
    targetMinFps: 24,
  },
  VEGETABLE_CUTTING: {
    id: 'VEGETABLE_CUTTING',
    label: 'Vegetable Cutting / Kitchen Prep',
    description: 'Stationary camera recommended; natural hand, knife, and vegetable movement in the work zone is expected.',
    cameraStabilityMode: 'stationary',
    minBrightness: 52,
    maxBrightness: 220,
    maxOverexposedRatio: 0.22,
    minSharpnessVariance: 45,
    shakeZoneThreshold: 7, // Allow 1-6 active foreground zones for hands/knife without triggering shake warning
    shakeDeltaThreshold: 24,
    allowHighForegroundMotion: true,
    requireCenterSubject: true,
    minCenterEdgeEnergy: 14,
    targetMinHeight: 720,
    targetMinFps: 24,
  },
  VEGETABLE_WASHING: {
    id: 'VEGETABLE_WASHING',
    label: 'Vegetable Washing / Water Activity',
    description: 'Allows natural hand and water motion while checking visibility, lighting, and focus.',
    cameraStabilityMode: 'semi_stable',
    minBrightness: 50,
    maxBrightness: 225,
    maxOverexposedRatio: 0.26,
    minSharpnessVariance: 36,
    shakeZoneThreshold: 8, // Water splashes + hands can span multiple zones; only extreme whole-frame jolt counts as shake
    shakeDeltaThreshold: 28,
    allowHighForegroundMotion: true,
    requireCenterSubject: true,
    minCenterEdgeEnergy: 11,
    targetMinHeight: 720,
    targetMinFps: 24,
  },
  PACKING: {
    id: 'PACKING',
    label: 'Packing & Tabletop Assembly',
    description: 'Stationary framing over product and packing area; natural hand movement is expected.',
    cameraStabilityMode: 'stationary',
    minBrightness: 50,
    maxBrightness: 220,
    maxOverexposedRatio: 0.22,
    minSharpnessVariance: 44,
    shakeZoneThreshold: 7,
    shakeDeltaThreshold: 24,
    allowHighForegroundMotion: true,
    requireCenterSubject: true,
    minCenterEdgeEnergy: 14,
    targetMinHeight: 720,
    targetMinFps: 24,
  },
  WALKING: {
    id: 'WALKING',
    label: 'Walking / Mobile POV Movement',
    description: 'Natural camera movement is expected — stationary-camera shake rules are disabled.',
    cameraStabilityMode: 'mobile',
    minBrightness: 42,
    maxBrightness: 230,
    maxOverexposedRatio: 0.28,
    minSharpnessVariance: 30,
    shakeZoneThreshold: 9,
    shakeDeltaThreshold: 999, // Disabled for mobile POV walking
    allowHighForegroundMotion: true,
    requireCenterSubject: false,
    minCenterEdgeEnergy: 8,
    targetMinHeight: 720,
    targetMinFps: 24,
  },
  OBJECT_INSPECTION: {
    id: 'OBJECT_INSPECTION',
    label: 'Object Inspection / Close-Up',
    description: 'Prioritizes sharp focus, clear close-up framing, and balanced exposure on the inspected object.',
    cameraStabilityMode: 'stationary',
    minBrightness: 58,
    maxBrightness: 215,
    maxOverexposedRatio: 0.18,
    minSharpnessVariance: 60,
    shakeZoneThreshold: 6,
    shakeDeltaThreshold: 20,
    allowHighForegroundMotion: false,
    requireCenterSubject: true,
    minCenterEdgeEnergy: 18,
    targetMinHeight: 720,
    targetMinFps: 24,
  },
});

export const TASK_QUALITY_PROFILE_OPTIONS = Object.values(TASK_QUALITY_PROFILES).map((p) => ({
  value: p.id,
  label: p.label,
  description: p.description,
}));

/**
 * Resolves the effective quality profile for a task or assignment.
 * Priority: explicit `qualityProfile.id` / `qualityProfileId` -> keyword inference from task title/category -> GENERAL_STANDARD.
 * Merges any Super Admin numeric overrides cleanly without mutating defaults.
 */
export function resolveTaskQualityProfile(taskOrAssignment = {}) {
  const req = taskOrAssignment?.recordingRequirements || {};
  const custom = taskOrAssignment?.qualityProfile || req?.qualityProfile || null;
  let profileId =
    (typeof custom === 'string' ? custom : custom?.id) ||
    taskOrAssignment?.qualityProfileId ||
    req?.qualityProfileId ||
    '';

  if (!profileId || !TASK_QUALITY_PROFILES[profileId]) {
    const hint = `${taskOrAssignment?.taskTitle || taskOrAssignment?.title || ''} ${
      taskOrAssignment?.projectCategory || taskOrAssignment?.category || ''
    }`.toLowerCase();

    if (/walk|stroll|street|outdoor.*move|patrol|commute|delivery.*walk/.test(hint)) {
      profileId = 'WALKING';
    } else if (/wash|rinse|sink|clean.*veg|water/.test(hint)) {
      profileId = 'VEGETABLE_WASHING';
    } else if (/cut|chop|slice|peel|dice|kitchen|tomato|potato|onion|veg/.test(hint)) {
      profileId = 'VEGETABLE_CUTTING';
    } else if (/pack|box|wrap|fold|parcel|sort|assembl/.test(hint)) {
      profileId = 'PACKING';
    } else if (/inspect|close.?up|defect|label|read|scan|micro/.test(hint)) {
      profileId = 'OBJECT_INSPECTION';
    } else {
      profileId = 'GENERAL_STANDARD';
    }
  }

  const base = TASK_QUALITY_PROFILES[profileId] || TASK_QUALITY_PROFILES.GENERAL_STANDARD;
  const overrides = custom && typeof custom === 'object' ? custom : {};
  return {
    ...base,
    ...(overrides.cameraStabilityMode &&
    ['stationary', 'semi_stable', 'mobile'].includes(overrides.cameraStabilityMode)
      ? { cameraStabilityMode: overrides.cameraStabilityMode }
      : {}),
    ...(Number.isFinite(Number(overrides.minBrightness)) && Number(overrides.minBrightness) > 0
      ? { minBrightness: Number(overrides.minBrightness) }
      : {}),
    ...(Number.isFinite(Number(overrides.minSharpnessVariance)) && Number(overrides.minSharpnessVariance) > 0
      ? { minSharpnessVariance: Number(overrides.minSharpnessVariance) }
      : {}),
  };
}

/**
 * Pure, deterministic pixel-buffer frame analyzer (works in Node unit tests & browsers).
 * Designed for tiny downscaled frames (e.g. 96x54 RGBA) so execution takes < 1 ms on low-end Android phones.
 *
 * Computes:
 * - Mean luminance (brightness 0..255), dark pixel ratio, blown highlight (overexposure) ratio
 * - Discrete 4-neighbor Laplacian variance (focus / sharpness / motion blur proxy)
 * - Camera lens obstruction detection (very dark + near-zero spatial variance)
 * - Center subject framing energy (center 3x3 cell edge density)
 * - 3x3 spatial motion localization against `prevLuma` to separate global camera shake from localized hand motion
 */
export function analyzeFramePixels(rgba, width, height, prevLuma = null, profile = TASK_QUALITY_PROFILES.GENERAL_STANDARD) {
  const w = Math.max(1, Math.floor(Number(width) || 0));
  const h = Math.max(1, Math.floor(Number(height) || 0));
  const pixelCount = w * h;
  if (!rgba || rgba.length < pixelCount * 4 || w < 6 || h < 6) {
    return {
      ok: false,
      luma: null,
      brightness: 0,
      darkRatio: 0,
      overexposedRatio: 0,
      sharpnessVariance: 0,
      centerEdgeEnergy: 0,
      isObstructed: false,
      isLowLight: false,
      isOverexposed: false,
      isBlurry: false,
      isShaking: false,
      hasLocalizedTaskMotion: false,
      movingZones: 0,
      globalMotionDelta: 0,
      subjectVisible: true,
    };
  }

  const luma = new Float32Array(pixelCount);
  let sumLuma = 0;
  let sumSqLuma = 0;
  let darkCount = 0;
  let brightCount = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const y = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    luma[i] = y;
    sumLuma += y;
    sumSqLuma += y * y;
    if (y < 35) darkCount += 1;
    if (y > 240) brightCount += 1;
  }

  const brightness = sumLuma / pixelCount;
  const lumaVariance = Math.max(0, sumSqLuma / pixelCount - brightness * brightness);
  const darkRatio = darkCount / pixelCount;
  const overexposedRatio = brightCount / pixelCount;

  // Discrete 4-neighbor Laplacian variance for sharpness/focus + center-cell edge energy for subject framing
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  let centerEdgeSum = 0;
  let centerEdgeCount = 0;

  const cX0 = Math.floor(w / 3);
  const cX1 = Math.floor((2 * w) / 3);
  const cY0 = Math.floor(h / 3);
  const cY1 = Math.floor((2 * h) / 3);

  for (let y = 1; y < h - 1; y += 1) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const i = rowOff + x;
      const lap =
        luma[i - 1] + luma[i + 1] + luma[i - w] + luma[i + w] - 4 * luma[i];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;

      if (x >= cX0 && x < cX1 && y >= cY0 && y < cY1) {
        centerEdgeSum += Math.abs(lap);
        centerEdgeCount += 1;
      }
    }
  }

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpnessVariance = lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;
  const centerEdgeEnergy = centerEdgeCount > 0 ? centerEdgeSum / centerEdgeCount : 0;

  // 3x3 Spatial Zone Motion Analysis: separates whole-frame camera shake from localized hand/object movement
  let movingZones = 0;
  let centerMotionDelta = 0;
  let outerMovingZones = 0;
  let globalMotionDelta = 0;

  if (prevLuma && prevLuma.length === pixelCount) {
    const zoneDiffs = new Float32Array(9);
    const zoneCounts = new Uint32Array(9);
    let totalDiff = 0;

    for (let y = 0; y < h; y += 1) {
      const zy = Math.min(2, Math.floor((y * 3) / h));
      const rowOff = y * w;
      for (let x = 0; x < w; x += 1) {
        const zx = Math.min(2, Math.floor((x * 3) / w));
        const z = zy * 3 + zx;
        const d = Math.abs(luma[rowOff + x] - prevLuma[rowOff + x]);
        zoneDiffs[z] += d;
        zoneCounts[z] += 1;
        totalDiff += d;
      }
    }

    globalMotionDelta = totalDiff / pixelCount;
    const deltaThresh = Number(profile?.shakeDeltaThreshold || 22);
    for (let z = 0; z < 9; z += 1) {
      const avgZ = zoneCounts[z] > 0 ? zoneDiffs[z] / zoneCounts[z] : 0;
      if (z === 4) centerMotionDelta = avgZ;
      if (avgZ >= deltaThresh) {
        movingZones += 1;
        if (z !== 4) outerMovingZones += 1;
      }
    }
  }

  const isObstructed = brightness < 18 && lumaVariance < 25;
  const isLowLight = !isObstructed && (brightness < Number(profile?.minBrightness || 48) || darkRatio > 0.65);
  const isOverexposed =
    brightness > Number(profile?.maxBrightness || 220) ||
    overexposedRatio > Number(profile?.maxOverexposedRatio || 0.22);

  // Localized task motion (e.g. hands cutting/washing/packing in center while outer background is mostly calm)
  const hasLocalizedTaskMotion =
    centerMotionDelta >= 14 &&
    outerMovingZones <= Math.max(2, Number(profile?.shakeZoneThreshold || 6) - 3);

  // Global camera shake: disabled in mobile/walking profile; requires broad multi-zone background shift
  const isShaking =
    profile?.cameraStabilityMode !== 'mobile' &&
    movingZones >= Number(profile?.shakeZoneThreshold || 6) &&
    outerMovingZones >= Math.max(5, Number(profile?.shakeZoneThreshold || 6) - 1) &&
    globalMotionDelta >= Number(profile?.shakeDeltaThreshold || 22);

  // Focus/blur check (ignore obstruction; avoid penalizing sharpness when fast localized foreground motion occurs in washing/cutting)
  const effectiveMinSharpness =
    hasLocalizedTaskMotion && profile?.allowHighForegroundMotion
      ? Number(profile?.minSharpnessVariance || 42) * 0.65
      : Number(profile?.minSharpnessVariance || 42);
  const isBlurry = !isObstructed && sharpnessVariance < effectiveMinSharpness;

  const subjectVisible =
    !isObstructed &&
    (!profile?.requireCenterSubject || centerEdgeEnergy >= Number(profile?.minCenterEdgeEnergy || 12));

  return {
    ok: true,
    luma,
    brightness: Math.round(brightness * 10) / 10,
    lumaVariance: Math.round(lumaVariance * 10) / 10,
    darkRatio: Math.round(darkRatio * 1000) / 1000,
    overexposedRatio: Math.round(overexposedRatio * 1000) / 1000,
    sharpnessVariance: Math.round(sharpnessVariance * 10) / 10,
    centerEdgeEnergy: Math.round(centerEdgeEnergy * 10) / 10,
    isObstructed,
    isLowLight,
    isOverexposed,
    isBlurry,
    isShaking,
    hasLocalizedTaskMotion,
    movingZones,
    globalMotionDelta: Math.round(globalMotionDelta * 10) / 10,
    subjectVisible,
  };
}

/**
 * Maps a single frame analysis + optional stream settings into simple, actionable candidate tips.
 */
export function buildQualityHintsFromFrame(frame, { streamSettings = {}, requiredOrientation = 'Landscape' } = {}) {
  const hints = [];
  if (!frame?.ok) return hints;

  if (frame.isObstructed) {
    hints.push({ code: 'OBSTRUCTED', severity: 'high', text: 'Camera lens appears covered or blocked. Check your lens.' });
  } else if (frame.isLowLight) {
    hints.push({ code: 'LOW_LIGHT', severity: 'medium', text: 'Please improve lighting.' });
  } else if (frame.isOverexposed) {
    hints.push({ code: 'OVEREXPOSED', severity: 'medium', text: 'Avoid direct glare or bright light behind the task area.' });
  }

  if (frame.isShaking) {
    hints.push({ code: 'CAMERA_SHAKE', severity: 'medium', text: 'Keep your phone stable.' });
  }

  if (frame.isBlurry) {
    hints.push({ code: 'POOR_FOCUS', severity: 'medium', text: 'Clean your camera lens or refocus on the task area.' });
  }

  if (!frame.subjectVisible && !frame.isObstructed) {
    hints.push({ code: 'FRAMING', severity: 'low', text: 'Make sure the task area is clearly visible and move the camera slightly closer.' });
  }

  const w = Number(streamSettings.width || 0);
  const h = Number(streamSettings.height || 0);
  const reqOrient = String(requiredOrientation || '').toLowerCase();
  if (w > 0 && h > 0) {
    if (reqOrient.includes('landscape') && h > w) {
      hints.push({ code: 'ORIENTATION', severity: 'low', text: 'Rotate your phone to landscape mode for best framing.' });
    } else if (reqOrient.includes('portrait') && w > h) {
      hints.push({ code: 'ORIENTATION', severity: 'low', text: 'Hold your phone upright in portrait mode.' });
    }
  }

  return hints;
}

/**
 * Captures one tiny downscaled RGBA buffer (96x54) from a live or recorded HTMLVideoElement.
 * Returns null cleanly if video is not ready or canvas API is unavailable.
 */
export function sampleVideoFrameRgba(videoEl, sampleWidth = 96, sampleHeight = 54, reusableCanvas = null) {
  if (
    !videoEl ||
    typeof document === 'undefined' ||
    Number(videoEl.readyState || 0) < 2 ||
    Number(videoEl.videoWidth || 0) <= 0 ||
    Number(videoEl.videoHeight || 0) <= 0
  ) {
    return null;
  }

  const canvas = reusableCanvas || document.createElement('canvas');
  if (canvas.width !== sampleWidth) canvas.width = sampleWidth;
  if (canvas.height !== sampleHeight) canvas.height = sampleHeight;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.drawImage(videoEl, 0, 0, sampleWidth, sampleHeight);
    const img = ctx.getImageData(0, 0, sampleWidth, sampleHeight);
    return { rgba: img.data, width: sampleWidth, height: sampleHeight, canvas };
  } catch {
    return null;
  }
}

/**
 * Lightweight, controlled-interval live quality monitor (default: 1 tiny 96x54 frame every 2,500 ms).
 * Designed for low-end Android phones: never processes every frame, never auto-stops recording,
 * and accumulates rolling telemetry for the post-recording quality report.
 */
export function createLiveQualityMonitor({
  profile = TASK_QUALITY_PROFILES.GENERAL_STANDARD,
  intervalMs = 2500,
  sampleWidth = 96,
  sampleHeight = 54,
  onWarningChange = null,
} = {}) {
  let timerId = null;
  let running = false;
  let prevLuma = null;
  let canvas = null;
  let lastWarningCode = '';
  let lastWarningText = '';

  const stats = {
    sampleCount: 0,
    brightnessSum: 0,
    sharpnessSum: 0,
    overexposedSum: 0,
    lowLightSamples: 0,
    overexposedSamples: 0,
    blurrySamples: 0,
    shakeSamples: 0,
    obstructedSamples: 0,
    subjectMissingSamples: 0,
    localizedTaskMotionSamples: 0,
  };

  function recordFrameResult(frame) {
    if (!frame?.ok) return null;
    prevLuma = frame.luma;
    stats.sampleCount += 1;
    stats.brightnessSum += frame.brightness;
    stats.sharpnessSum += frame.sharpnessVariance;
    stats.overexposedSum += frame.overexposedRatio;
    if (frame.isLowLight) stats.lowLightSamples += 1;
    if (frame.isOverexposed) stats.overexposedSamples += 1;
    if (frame.isBlurry) stats.blurrySamples += 1;
    if (frame.isShaking) stats.shakeSamples += 1;
    if (frame.isObstructed) stats.obstructedSamples += 1;
    if (!frame.subjectVisible) stats.subjectMissingSamples += 1;
    if (frame.hasLocalizedTaskMotion) stats.localizedTaskMotionSamples += 1;

    const hints = buildQualityHintsFromFrame(frame);
    const topHint = hints[0] || null;
    const nextCode = topHint?.code || '';
    const nextText = topHint?.text || '';
    if (nextCode !== lastWarningCode || nextText !== lastWarningText) {
      lastWarningCode = nextCode;
      lastWarningText = nextText;
      onWarningChange?.(topHint);
    }
    return { frame, topHint };
  }

  return {
    start(videoEl) {
      this.stop();
      running = true;
      const tick = () => {
        if (!running || !videoEl) return;
        const sampled = sampleVideoFrameRgba(videoEl, sampleWidth, sampleHeight, canvas);
        if (!sampled) return;
        canvas = sampled.canvas;
        const frame = analyzeFramePixels(sampled.rgba, sampled.width, sampled.height, prevLuma, profile);
        recordFrameResult(frame);
      };
      // First sample after 800ms so camera auto-exposure settles, then every intervalMs
      timerId = setTimeout(() => {
        tick();
        if (running) {
          timerId = setInterval(tick, Math.max(1000, intervalMs));
        }
      }, 800);
    },
    ingestFramePixels(rgba, width, height) {
      const frame = analyzeFramePixels(rgba, width, height, prevLuma, profile);
      return recordFrameResult(frame);
    },
    pause() {
      running = false;
      if (timerId) {
        clearTimeout(timerId);
        clearInterval(timerId);
        timerId = null;
      }
      prevLuma = null;
    },
    stop() {
      this.pause();
      canvas = null;
      lastWarningCode = '';
      lastWarningText = '';
    },
    reset() {
      this.stop();
      stats.sampleCount = 0;
      stats.brightnessSum = 0;
      stats.sharpnessSum = 0;
      stats.overexposedSum = 0;
      stats.lowLightSamples = 0;
      stats.overexposedSamples = 0;
      stats.blurrySamples = 0;
      stats.shakeSamples = 0;
      stats.obstructedSamples = 0;
      stats.subjectMissingSamples = 0;
      stats.localizedTaskMotionSamples = 0;
    },
    getSummary() {
      const n = stats.sampleCount;
      if (n === 0) {
        return {
          sampleCount: 0,
          avgBrightness: null,
          avgSharpness: null,
          avgOverexposedRatio: null,
          lowLightRatio: 0,
          overexposedRatio: 0,
          blurryRatio: 0,
          shakeRatio: 0,
          obstructedRatio: 0,
          subjectMissingRatio: 0,
          localizedTaskMotionRatio: 0,
        };
      }
      return {
        sampleCount: n,
        avgBrightness: Math.round((stats.brightnessSum / n) * 10) / 10,
        avgSharpness: Math.round((stats.sharpnessSum / n) * 10) / 10,
        avgOverexposedRatio: Math.round((stats.overexposedSum / n) * 1000) / 1000,
        lowLightRatio: Math.round((stats.lowLightSamples / n) * 1000) / 1000,
        overexposedRatio: Math.round((stats.overexposedSamples / n) * 1000) / 1000,
        blurryRatio: Math.round((stats.blurrySamples / n) * 1000) / 1000,
        shakeRatio: Math.round((stats.shakeSamples / n) * 1000) / 1000,
        obstructedRatio: Math.round((stats.obstructedSamples / n) * 1000) / 1000,
        subjectMissingRatio: Math.round((stats.subjectMissingSamples / n) * 1000) / 1000,
        localizedTaskMotionRatio: Math.round((stats.localizedTaskMotionSamples / n) * 1000) / 1000,
      };
    },
  };
}

/**
 * Builds the comprehensive post-recording Technical Video Quality Report.
 * Strictly separates Technical Video Quality from Task Execution Quality (`MANUAL_QC_REQUIRED`)
 * and Dataset Suitability, preserves original video untouched, and explains every issue in plain language.
 */
export function buildPostRecordingQualityReport({
  taskOrAssignment = {},
  recording = {},
  monitorSummary = null,
  audioRequired = true,
} = {}) {
  const profile = resolveTaskQualityProfile(taskOrAssignment);
  const width = Number(recording.width || 0);
  const height = Number(recording.height || 0);
  const shortEdge = width > 0 && height > 0 ? Math.min(width, height) : 0;
  const frameRate = Math.round(Number(recording.frameRate || 0));
  const actualBitrateBps = Number(recording.actualBitrateBps || 0);
  const hasAudio = Boolean(recording.hasAudio);
  const codec = String(recording.codec || '').trim();
  const mimeType = String(recording.mimeType || '').trim();
  const ms = monitorSummary || {};
  const hasVisualSamples = Number(ms.sampleCount || 0) > 0;

  let score = 100;
  const issues = []; // { code, severity: 'warning' | 'poor', reason, suggestion }

  // 1. Resolution check (never claims upscaling; penalizes genuinely low native resolution)
  if (shortEdge > 0 && shortEdge < 480) {
    score -= 30;
    issues.push({
      code: 'LOW_RESOLUTION',
      severity: 'poor',
      reason: `Captured video resolution (${width}×${height}) is below standard HD.`,
      suggestion: 'Use your main rear camera in good light for sharper capture.',
    });
  } else if (shortEdge > 0 && shortEdge < profile.targetMinHeight) {
    score -= 12;
    issues.push({
      code: 'BELOW_TARGET_RESOLUTION',
      severity: 'warning',
      reason: `Captured resolution (${width}×${height}) is below the preferred ${profile.targetMinHeight}p target.`,
      suggestion: 'Switch to your rear camera if your device supports higher HD/1080p capture.',
    });
  }

  // 2. Frame rate check (when reported by browser)
  if (frameRate > 0 && frameRate < 15) {
    score -= 22;
    issues.push({
      code: 'LOW_FPS',
      severity: 'poor',
      reason: `Video frame rate (${frameRate} fps) is very choppy.`,
      suggestion: 'Close background apps and record in brighter lighting so the camera maintains 24–30 fps.',
    });
  } else if (frameRate > 0 && frameRate < profile.targetMinFps) {
    score -= 8;
    issues.push({
      code: 'MODERATE_FPS',
      severity: 'warning',
      reason: `Frame rate (${frameRate} fps) is slightly below ${profile.targetMinFps} fps.`,
      suggestion: 'Ensure bright lighting to keep camera frame rate smooth.',
    });
  }

  // 3. Bitrate check (only when duration > 0 and bitrate is computed)
  if (actualBitrateBps > 0 && actualBitrateBps < 600_000) {
    score -= 20;
    issues.push({
      code: 'LOW_BITRATE',
      severity: 'warning',
      reason: `Video compression bitrate (~${(actualBitrateBps / 1_000_000).toFixed(2)} Mbps) is low and may show blockiness.`,
      suggestion: 'Review playback carefully and retake if details look blurry or pixelated.',
    });
  }

  // 4. Audio requirement check
  if (audioRequired && !hasAudio) {
    score -= 35;
    issues.push({
      code: 'MISSING_AUDIO',
      severity: 'poor',
      reason: 'Required microphone audio track was not captured.',
      suggestion: 'Enable microphone permission and retake the recording.',
    });
  }

  // 5. Visual CV metrics from controlled-interval sampling (if sampled)
  if (hasVisualSamples) {
    if (ms.obstructedRatio >= 0.25) {
      score -= 45;
      issues.push({
        code: 'CAMERA_OBSTRUCTED',
        severity: 'poor',
        reason: `Camera lens appeared covered or blocked for ${Math.round(ms.obstructedRatio * 100)}% of the recording.`,
        suggestion: 'Keep fingers and objects clear of the camera lens and retake.',
      });
    }

    if (ms.lowLightRatio >= 0.5) {
      score -= 30;
      issues.push({
        code: 'LOW_LIGHT',
        severity: 'poor',
        reason: 'Recording was consistently too dark to clearly inspect details.',
        suggestion: 'Please improve lighting in the task area before retaking.',
      });
    } else if (ms.lowLightRatio >= 0.2) {
      score -= 12;
      issues.push({
        code: 'DIM_LIGHT',
        severity: 'warning',
        reason: 'Parts of the recording had dim lighting.',
        suggestion: 'Turn on nearby lights or face a brighter light source.',
      });
    }

    if (ms.overexposedRatio >= 0.45) {
      score -= 25;
      issues.push({
        code: 'OVEREXPOSED',
        severity: 'poor',
        reason: 'Strong glare or overexposure washed out parts of the video.',
        suggestion: 'Angle the camera away from direct bright light or windows.',
      });
    } else if (ms.overexposedRatio >= 0.2) {
      score -= 10;
      issues.push({
        code: 'HIGH_EXPOSURE',
        severity: 'warning',
        reason: 'Some frames appeared overexposed.',
        suggestion: 'Adjust camera angle to reduce glare on the workspace.',
      });
    }

    if (ms.blurryRatio >= 0.55) {
      score -= 30;
      issues.push({
        code: 'POOR_FOCUS_BLUR',
        severity: 'poor',
        reason: 'Video appeared out of focus or blurry throughout most of the recording.',
        suggestion: 'Clean your camera lens, tap to focus, and hold steady.',
      });
    } else if (ms.blurryRatio >= 0.25) {
      score -= 12;
      issues.push({
        code: 'MODERATE_BLUR',
        severity: 'warning',
        reason: 'Some moments showed mild motion blur or soft focus.',
        suggestion: 'Clean your camera lens and avoid rapid camera jolts.',
      });
    }

    // Camera shake: NEVER penalized for mobile/walking tasks!
    if (profile.cameraStabilityMode !== 'mobile') {
      if (ms.shakeRatio >= 0.4) {
        score -= 30;
        issues.push({
          code: 'EXCESSIVE_SHAKE',
          severity: 'poor',
          reason: 'Frequent whole-frame camera shake detected during a stationary task.',
          suggestion: 'Place your phone on a stable stand or tripod and retake.',
        });
      } else if (ms.shakeRatio >= 0.18) {
        score -= 12;
        issues.push({
          code: 'MODERATE_SHAKE',
          severity: 'warning',
          reason: 'Noticeable camera shake occurred in portions of the recording.',
          suggestion: 'Keep your phone steady on a stable surface while recording.',
        });
      }
    }

    if (profile.requireCenterSubject && ms.subjectMissingRatio >= 0.5) {
      score -= 15;
      issues.push({
        code: 'FRAMING_UNCLEAR',
        severity: 'warning',
        reason: 'Task area had low visual detail in the center frame during much of the clip.',
        suggestion: 'Move the camera slightly closer and keep the task area centered.',
      });
    }
  }

  const technicalQualityScore = Math.max(0, Math.min(100, Math.round(score)));
  const hasPoorIssue = issues.some((i) => i.severity === 'poor');
  const state =
    hasPoorIssue || technicalQualityScore < 55
      ? QUALITY_STATES.POOR
      : issues.length > 0 || technicalQualityScore < 82
        ? QUALITY_STATES.WARNING
        : QUALITY_STATES.GOOD;

  const datasetSuitability =
    state === QUALITY_STATES.GOOD
      ? 'READY_FOR_REVIEW'
      : state === QUALITY_STATES.WARNING
        ? 'REVIEW_WITH_WARNINGS'
        : 'RETAKE_RECOMMENDED';

  return {
    state,
    technicalQualityScore,
    // Strictly separated quality concepts (never claims CV verified task execution)
    technicalVideoQuality: {
      state,
      score: technicalQualityScore,
      analysisMethod: hasVisualSamples
        ? 'browser_cv_interval_sampling'
        : 'stream_metadata_only',
    },
    taskExecutionQuality: {
      status: 'MANUAL_QC_REQUIRED',
      note: 'Task execution accuracy is evaluated by FutureZar QC reviewers — automated checks measure technical video quality only.',
    },
    datasetSuitability,
    profileId: profile.id,
    profileLabel: profile.label,
    cameraStabilityMode: profile.cameraStabilityMode,
    originalVideoPreserved: true,
    metrics: {
      width,
      height,
      frameRate,
      actualBitrateBps,
      codec,
      mimeType,
      hasAudio,
      sampleCount: Number(ms.sampleCount || 0),
      avgBrightness: ms.avgBrightness ?? null,
      avgSharpness: ms.avgSharpness ?? null,
      shakeRatio: Number(ms.shakeRatio || 0),
      blurryRatio: Number(ms.blurryRatio || 0),
      lowLightRatio: Number(ms.lowLightRatio || 0),
      overexposedRatio: Number(ms.overexposedRatio || 0),
      obstructedRatio: Number(ms.obstructedRatio || 0),
      localizedTaskMotionRatio: Number(ms.localizedTaskMotionRatio || 0),
    },
    reasons: issues.map((i) => i.reason),
    recommendations: Array.from(new Set(issues.map((i) => i.suggestion))),
    issues,
  };
}
