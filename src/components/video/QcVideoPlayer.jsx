import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Gauge, Minus, PlayCircle, Plus, RefreshCw, RotateCcw } from 'lucide-react';

/**
 * FutureZar — QC Video Playback Speed Controls
 *
 * Strictly uses native HTMLVideoElement.playbackRate:
 * - Never reloads the video source or resets playback currentTime when changing speed.
 * - Never modifies the underlying Backblaze B2 video, Blob, duration, QC metadata, or quality report.
 * - Automatically resets speed to 1x when switching to a different submission (`submissionKey`).
 */
export const QC_PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.05, 1.25, 1.5, 2, 3];
export const DEFAULT_QC_PLAYBACK_SPEED = 1;

export function normalizePlaybackSpeed(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num)) return DEFAULT_QC_PLAYBACK_SPEED;
  const exact = QC_PLAYBACK_SPEEDS.find((s) => Math.abs(s - num) < 0.001);
  if (exact !== undefined) return exact;
  // Snap to nearest allowed speed within supported range
  let nearest = DEFAULT_QC_PLAYBACK_SPEED;
  let minDiff = Infinity;
  for (const s of QC_PLAYBACK_SPEEDS) {
    const diff = Math.abs(s - num);
    if (diff < minDiff) {
      minDiff = diff;
      nearest = s;
    }
  }
  return nearest;
}

export function getNextPlaybackSpeed(currentRate) {
  const normalized = normalizePlaybackSpeed(currentRate);
  const idx = QC_PLAYBACK_SPEEDS.indexOf(normalized);
  if (idx === -1 || idx >= QC_PLAYBACK_SPEEDS.length - 1) {
    return QC_PLAYBACK_SPEEDS[QC_PLAYBACK_SPEEDS.length - 1];
  }
  return QC_PLAYBACK_SPEEDS[idx + 1];
}

export function getPrevPlaybackSpeed(currentRate) {
  const normalized = normalizePlaybackSpeed(currentRate);
  const idx = QC_PLAYBACK_SPEEDS.indexOf(normalized);
  if (idx <= 0) {
    return QC_PLAYBACK_SPEEDS[0];
  }
  return QC_PLAYBACK_SPEEDS[idx - 1];
}

export function formatPlaybackSpeedLabel(rate) {
  const normalized = normalizePlaybackSpeed(rate);
  return `${normalized}x`;
}

/**
 * Applies playbackRate safely to an HTMLVideoElement without reloading or altering currentTime.
 */
export function applyPlaybackRateToVideo(videoEl, rate) {
  const nextRate = normalizePlaybackSpeed(rate);
  if (!videoEl) return nextRate;
  try {
    videoEl.defaultPlaybackRate = nextRate;
    videoEl.playbackRate = nextRate;
  } catch {
    // Ignore unsupported browser quirks safely
  }
  return nextRate;
}

export default function QcVideoPlayer({
  src,
  submissionKey,
  onError,
  onRefreshLink,
  footerLabel = 'Private Backblaze B2 Stream (Short-lived signed URL — never permanent public URL)',
  refreshLabel = 'Refresh Link',
}) {
  const videoRef = useRef(null);
  const [speed, setSpeed] = useState(DEFAULT_QC_PLAYBACK_SPEED);
  const speedRef = useRef(DEFAULT_QC_PLAYBACK_SPEED);

  // Reset speed to 1x whenever reviewer switches to a different submission
  useEffect(() => {
    speedRef.current = DEFAULT_QC_PLAYBACK_SPEED;
    setSpeed(DEFAULT_QC_PLAYBACK_SPEED);
    if (videoRef.current) {
      applyPlaybackRateToVideo(videoRef.current, DEFAULT_QC_PLAYBACK_SPEED);
    }
  }, [submissionKey]);

  // Apply playbackRate directly to active <video> element without reloading src or losing position
  useEffect(() => {
    speedRef.current = speed;
    if (videoRef.current) {
      applyPlaybackRateToVideo(videoRef.current, speed);
    }
  }, [speed, src]);

  const handleSelectSpeed = useCallback((nextRate) => {
    const normalized = normalizePlaybackSpeed(nextRate);
    speedRef.current = normalized;
    setSpeed(normalized);
    if (videoRef.current) {
      applyPlaybackRateToVideo(videoRef.current, normalized);
    }
  }, []);

  const handleDecrease = useCallback(() => {
    handleSelectSpeed(getPrevPlaybackSpeed(speedRef.current));
  }, [handleSelectSpeed]);

  const handleIncrease = useCallback(() => {
    handleSelectSpeed(getNextPlaybackSpeed(speedRef.current));
  }, [handleSelectSpeed]);

  const handleReset = useCallback(() => {
    handleSelectSpeed(DEFAULT_QC_PLAYBACK_SPEED);
  }, [handleSelectSpeed]);

  const syncRateOnMediaEvent = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (Math.abs((el.playbackRate || 1) - speedRef.current) > 0.001) {
      applyPlaybackRateToVideo(el, speedRef.current);
    }
  }, []);

  const isMin = speed <= QC_PLAYBACK_SPEEDS[0];
  const isMax = speed >= QC_PLAYBACK_SPEEDS[QC_PLAYBACK_SPEEDS.length - 1];
  const isDefault = Math.abs(speed - DEFAULT_QC_PLAYBACK_SPEED) < 0.001;

  return (
    <div className="w-full" data-testid="qc-video-player">
      <video
        ref={videoRef}
        key={src}
        src={src}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={syncRateOnMediaEvent}
        onPlay={syncRateOnMediaEvent}
        onSeeked={syncRateOnMediaEvent}
        onError={onError}
        className="aspect-video w-full bg-black"
      />

      {/* Responsive QC Playback Speed Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#102740] px-3 py-2 text-[11px] text-slate-100 sm:px-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 font-bold text-[#38BDF8]">
            <Gauge className="h-3.5 w-3.5" />
            <span>Speed: {formatPlaybackSpeedLabel(speed)}</span>
          </span>

          <button
            type="button"
            onClick={handleDecrease}
            disabled={isMin}
            aria-label="Decrease playback speed"
            title="Decrease speed"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          {/* Compact Dropdown Selector (always accessible, ideal on mobile) */}
          <select
            aria-label="Playback speed"
            value={speed}
            onChange={(e) => handleSelectSpeed(Number(e.target.value))}
            className="h-7 rounded-lg border border-white/20 bg-[#16324F] px-2 text-[11px] font-bold text-white focus:border-[#38BDF8] focus:outline-none sm:hidden"
          >
            {QC_PLAYBACK_SPEEDS.map((rate) => (
              <option key={rate} value={rate}>
                {formatPlaybackSpeedLabel(rate)}
              </option>
            ))}
          </select>

          {/* Direct Pill Buttons on Tablet & Desktop */}
          <div className="hidden flex-wrap items-center gap-1 sm:flex" role="group" aria-label="Playback speed options">
            {QC_PLAYBACK_SPEEDS.map((rate) => {
              const active = Math.abs(speed - rate) < 0.001;
              return (
                <button
                  key={rate}
                  type="button"
                  onClick={() => handleSelectSpeed(rate)}
                  aria-pressed={active}
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                    active
                      ? 'bg-[#159BD7] text-white shadow-xs ring-1 ring-[#38BDF8]'
                      : 'bg-white/5 text-slate-200 hover:bg-white/15'
                  }`}
                >
                  {formatPlaybackSpeedLabel(rate)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleIncrease}
            disabled={isMax}
            aria-label="Increase playback speed"
            title="Increase speed"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleReset}
          disabled={isDefault}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
            isDefault
              ? 'cursor-default border-white/10 bg-white/5 text-slate-400'
              : 'border-[#FF8A35]/60 bg-[#FF8A35]/20 text-[#FFD2AD] hover:bg-[#FF8A35]/30'
          }`}
        >
          <RotateCcw className="h-3 w-3" /> Reset 1x
        </button>
      </div>

      {/* Private Signed Stream Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#16324F] px-3 py-2 text-[11px] text-slate-200 sm:px-4">
        <span className="inline-flex items-center gap-1.5">
          <PlayCircle className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>{footerLabel}</span>
        </span>
        {typeof onRefreshLink === 'function' && (
          <button
            type="button"
            onClick={onRefreshLink}
            className="inline-flex items-center gap-1 font-semibold text-[#38BDF8] hover:underline"
          >
            <RefreshCw className="h-3 w-3" /> {refreshLabel}
          </button>
        )}
      </div>
    </div>
  );
}
