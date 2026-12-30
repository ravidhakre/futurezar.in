import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FastForward,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Rewind,
  Scissors,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatMsTimestamp } from '../../services/videoQcSegmentClient';

export const ADVANCED_QC_SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2];
const FRAME_STEP_MS = 34; // ~30 fps frame step

/**
 * Professional Timeline-Based QC Video Player with:
 * - Play/Pause, Volume/Mute, Fullscreen, Speeds (0.25x–2x), Seek & Frame-by-Frame step
 * - Keyboard shortcuts (Space, Left/Right, ,/., I/O, F)
 * - YouTube-style Hover Thumbnail Preview (uses hidden range-seeking video + LRU canvas cache on signed B2 URL)
 * - Zoomable Color-Coded Segment Timeline (Green=Approved, Red=Rejected, Yellow=Pending, Blue=Selected)
 * - Method A (Playback Mark Start / Mark End) & Method B (Timeline Mouse Drag + Boundary Handles)
 */
export default function AdvancedQcTimelinePlayer({
  src,
  submissionKey,
  totalDurationMs = 60000,
  onDurationDetected,
  segments = [],
  selectedSegmentId = '',
  onSelectSegment,
  pendingMarkStartMs = null,
  pendingMarkEndMs = null,
  onMarkStart,
  onMarkEnd,
  onTimelineRangeDrag,
  onUpdateSegmentBoundary,
  onRefreshLink,
  onError,
  onShortcutAction,
}) {
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const thumbVideoRef = useRef(null);
  const thumbCanvasRef = useRef(null);
  const timelineTrackRef = useRef(null);
  const thumbCacheRef = useRef(new Map());
  const thumbSeekBusyRef = useRef(false);
  const queuedThumbSecRef = useRef(null);

  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState(Math.max(1000, Math.round(Number(totalDurationMs) || 60000)));
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [zoom, setZoom] = useState(1);

  // Hover preview state (YouTube-style thumbnail + timestamp)
  const [hoverState, setHoverState] = useState(null); // { xPct, ms, thumbUrl }
  // Dragging range or segment boundary handles
  const [dragRange, setDragRange] = useState(null); // { anchorMs, currentMs }
  const [draggingHandle, setDraggingHandle] = useState(null); // { segmentId, edge: 'start' | 'end' }

  useEffect(() => {
    if (Number(totalDurationMs) > 0) {
      setDurationMs(Math.round(Number(totalDurationMs)));
    }
  }, [totalDurationMs]);

  // Reset thumbnail cache when switching video submission
  useEffect(() => {
    thumbCacheRef.current = new Map();
    setPlaying(false);
    setCurrentMs(0);
    setSpeed(1);
    setZoom(1);
    setHoverState(null);
  }, [submissionKey]);

  // Keep playbackRate synced without reloading video
  useEffect(() => {
    if (videoRef.current) {
      try {
        videoRef.current.playbackRate = speed;
      } catch {
        // Ignore
      }
    }
  }, [speed, src]);

  // Keep volume & mute synced
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = muted ? 0 : volume;
      videoRef.current.muted = muted;
    }
  }, [volume, muted]);

  const seekToMs = useCallback(
    (targetMs) => {
      const clamped = Math.max(0, Math.min(durationMs, Math.round(Number(targetMs) || 0)));
      setCurrentMs(clamped);
      if (videoRef.current && Number.isFinite(clamped)) {
        try {
          videoRef.current.currentTime = clamped / 1000;
        } catch {
          // Ignore seek before metadata ready
        }
      }
    },
    [durationMs]
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  }, []);

  // Keyboard shortcuts for rapid QC review (ignored when typing in inputs/textareas)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = String(e.target?.tagName || '').toLowerCase();
      if (['input', 'textarea', 'select'].includes(tag)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        onShortcutAction?.(e.shiftKey ? 'redo' : 'undo');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        onShortcutAction?.('redo');
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekToMs(currentMs - (e.shiftKey ? 5000 : 1000));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekToMs(currentMs + (e.shiftKey ? 5000 : 1000));
      } else if (e.key === ',') {
        e.preventDefault();
        if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
        seekToMs(currentMs - FRAME_STEP_MS);
      } else if (e.key === '.') {
        e.preventDefault();
        if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
        seekToMs(currentMs + FRAME_STEP_MS);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        onMarkStart?.(currentMs);
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        onMarkEnd?.(currentMs);
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        onShortcutAction?.('approve');
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        onShortcutAction?.('reject');
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentMs, seekToMs, togglePlay, toggleFullscreen, onMarkStart, onMarkEnd, onShortcutAction]);

  // Efficient YouTube-style thumbnail extractor using range-based offscreen video + canvas LRU cache
  const requestThumbnailForSecond = useCallback((sec) => {
    const bucket = Math.max(0, Math.floor(sec));
    if (thumbCacheRef.current.has(bucket)) {
      return thumbCacheRef.current.get(bucket);
    }
    const tv = thumbVideoRef.current;
    if (!tv || !src || tv.readyState < 1) return null;

    if (thumbSeekBusyRef.current) {
      queuedThumbSecRef.current = bucket;
      return null;
    }
    thumbSeekBusyRef.current = true;
    try {
      tv.currentTime = Math.min(bucket + 0.1, Math.max(0, (tv.duration || bucket + 1) - 0.1));
    } catch {
      thumbSeekBusyRef.current = false;
    }
    return null;
  }, [src]);

  const handleThumbSeeked = useCallback(() => {
    const tv = thumbVideoRef.current;
    const canvas = thumbCanvasRef.current;
    if (tv && canvas) {
      const bucket = Math.max(0, Math.floor(tv.currentTime || 0));
      try {
        const ctx = canvas.getContext('2d');
        ctx.drawImage(tv, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        if (thumbCacheRef.current.size > 180) {
          const firstKey = thumbCacheRef.current.keys().next().value;
          thumbCacheRef.current.delete(firstKey);
        }
        thumbCacheRef.current.set(bucket, dataUrl);
        setHoverState((prev) =>
          prev && Math.floor(prev.ms / 1000) === bucket ? { ...prev, thumbUrl: dataUrl } : prev
        );
      } catch {
        // Cross-origin canvas tainting fallback: show clean timestamp preview without crashing
      }
    }
    thumbSeekBusyRef.current = false;
    if (queuedThumbSecRef.current !== null) {
      const nextBucket = queuedThumbSecRef.current;
      queuedThumbSecRef.current = null;
      requestThumbnailForSecond(nextBucket);
    }
  }, [requestThumbnailForSecond]);

  const getMsFromPointerEvent = useCallback(
    (e) => {
      const track = timelineTrackRef.current;
      if (!track) return { ms: 0, xPct: 0 };
      const rect = track.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      return {
        ms: Math.round(ratio * durationMs),
        xPct: ratio * 100,
      };
    },
    [durationMs]
  );

  const handleTrackMouseMove = (e) => {
    const { ms, xPct } = getMsFromPointerEvent(e);
    const cachedThumb = requestThumbnailForSecond(ms / 1000);
    setHoverState({ xPct, ms, thumbUrl: cachedThumb || null });

    if (draggingHandle) {
      onUpdateSegmentBoundary?.(draggingHandle.segmentId, draggingHandle.edge, ms);
      return;
    }
    if (dragRange) {
      setDragRange((prev) => (prev ? { ...prev, currentMs: ms } : null));
    }
  };

  const handleTrackMouseDown = (e) => {
    if (e.button !== 0) return;
    const { ms } = getMsFromPointerEvent(e);
    setDragRange({ anchorMs: ms, currentMs: ms });
  };

  const handleTrackMouseUp = (e) => {
    if (draggingHandle) {
      setDraggingHandle(null);
      return;
    }
    if (!dragRange) return;
    const { ms } = getMsFromPointerEvent(e);
    const startMs = Math.min(dragRange.anchorMs, ms);
    const endMs = Math.max(dragRange.anchorMs, ms);
    setDragRange(null);

    if (endMs - startMs >= 350) {
      // Method B: Dragged range selection on timeline
      onTimelineRangeDrag?.(startMs, endMs);
      seekToMs(startMs);
    } else {
      // Simple click -> seek immediately + select segment under playhead
      seekToMs(ms);
      const hit = segments.find((s) => ms >= s.startMs && ms < s.endMs);
      if (hit) onSelectSegment?.(hit.segmentId);
    }
  };

  // Ruler ticks spaced cleanly according to duration & zoom
  const rulerTicks = useMemo(() => {
    const count = Math.min(24, Math.max(5, Math.round(8 * zoom)));
    const step = durationMs / count;
    const ticks = [];
    for (let i = 0; i <= count; i += 1) {
      const tMs = Math.round(i * step);
      ticks.push({ ms: tMs, pct: (tMs / Math.max(1, durationMs)) * 100 });
    }
    return ticks;
  }, [durationMs, zoom]);

  const playheadPct = Math.min(100, Math.max(0, (currentMs / Math.max(1, durationMs)) * 100));

  return (
    <div ref={containerRef} className="overflow-hidden rounded-2xl border border-[#DCE5EE] bg-[#0B1727] text-white shadow-sm">
      {/* Hidden Thumbnail Extraction Engine (Shares Short-Lived Signed B2 URL via Range Requests) */}
      <video
        ref={thumbVideoRef}
        src={src || undefined}
        preload="metadata"
        muted
        playsInline
        crossOrigin="anonymous"
        onSeeked={handleThumbSeeked}
        className="hidden"
        aria-hidden="true"
      />
      <canvas ref={thumbCanvasRef} width={160} height={90} className="hidden" aria-hidden="true" />

      {/* Main Video Canvas */}
      <div className="relative bg-black">
        <video
          ref={videoRef}
          src={src || undefined}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setCurrentMs(Math.round((e.currentTarget.currentTime || 0) * 1000))}
          onLoadedMetadata={(e) => {
            const dSec = e.currentTarget.duration;
            if (Number.isFinite(dSec) && dSec > 0) {
              const dMs = Math.round(dSec * 1000);
              setDurationMs(dMs);
              onDurationDetected?.(dMs);
            }
          }}
          onError={onError}
          className="aspect-video max-h-[380px] w-full cursor-pointer bg-black object-contain"
        />

        {/* Subtle Top-Right Private B2 Indicator + Refresh Link */}
        <div className="pointer-events-none absolute right-2.5 top-2.5 flex items-center gap-1.5">
          {onRefreshLink && (
            <button
              type="button"
              onClick={onRefreshLink}
              className="pointer-events-auto inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/70 px-2 py-1 text-[10px] font-semibold text-sky-200 hover:bg-black"
            >
              <RefreshCw className="h-3 w-3" /> Refresh Stream
            </button>
          )}
        </div>
      </div>

      {/* Interactive Zoomable Segment Timeline & Hover Thumbnail Preview */}
      <div className="border-t border-white/10 bg-[#10233A] px-3.5 pb-3 pt-2.5">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-emerald-500" /> Approved</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-rose-500" /> Rejected</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-amber-400" /> Pending</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-xs bg-sky-400" /> Selected</span>
            <span className="hidden text-slate-400 sm:inline">• Drag timeline to mark range or click to seek</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Zoom out timeline"
              onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
              className="rounded border border-white/15 bg-white/5 p-1 hover:bg-white/15"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <span className="min-w-[30px] text-center font-mono text-[10px] font-bold">{zoom}x</span>
            <button
              type="button"
              aria-label="Zoom in timeline"
              onClick={() => setZoom((z) => Math.min(8, Math.round((z + 0.5) * 10) / 10))}
              className="rounded border border-white/15 bg-white/5 p-1 hover:bg-white/15"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
          </div>
        </div>

        {/* Scrollable Zoom Container */}
        <div className="relative overflow-x-auto pb-1">
          <div
            ref={timelineTrackRef}
            data-testid="qc-segment-timeline"
            style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
            onMouseMove={handleTrackMouseMove}
            onMouseDown={handleTrackMouseDown}
            onMouseUp={handleTrackMouseUp}
            onMouseLeave={() => {
              setHoverState(null);
              if (draggingHandle) setDraggingHandle(null);
            }}
            className="relative select-none pt-5"
          >
            {/* YouTube-Style Floating Hover Thumbnail Preview */}
            {hoverState && (
              <div
                data-testid="timeline-hover-thumbnail"
                style={{ left: `${Math.min(92, Math.max(8, hoverState.xPct))}%` }}
                className="pointer-events-none absolute -top-28 z-30 -translate-x-1/2 overflow-hidden rounded-xl border border-sky-400/50 bg-[#0B1727] p-1 shadow-2xl"
              >
                {hoverState.thumbUrl ? (
                  <img
                    src={hoverState.thumbUrl}
                    alt={`Preview at ${formatMsTimestamp(hoverState.ms)}`}
                    className="h-[72px] w-[128px] rounded-lg bg-black object-cover"
                  />
                ) : (
                  <div className="flex h-[54px] w-[112px] items-center justify-center rounded-lg bg-slate-900 text-[10px] font-semibold text-slate-300">
                    Seek Preview
                  </div>
                )}
                <div className="mt-1 text-center font-mono text-[10px] font-bold text-sky-300">
                  {formatMsTimestamp(hoverState.ms, true)}
                </div>
              </div>
            )}

            {/* Time Ruler */}
            <div className="relative mb-1 h-3.5 border-b border-white/15">
              {rulerTicks.map((tick, idx) => (
                <span
                  key={idx}
                  style={{ left: `${tick.pct}%` }}
                  className="absolute top-0 -translate-x-1/2 font-mono text-[9px] text-slate-400"
                >
                  {formatMsTimestamp(tick.ms)}
                </span>
              ))}
            </div>

            {/* Colored Segment Track */}
            <div className="relative h-10 w-full overflow-hidden rounded-xl border border-white/15 bg-slate-900">
              {segments.map((seg) => {
                const leftPct = (seg.startMs / Math.max(1, durationMs)) * 100;
                const widthPct = Math.max(0.5, ((seg.endMs - seg.startMs) / Math.max(1, durationMs)) * 100);
                const selected = seg.segmentId === selectedSegmentId;
                const bg =
                  seg.decision === 'APPROVED'
                    ? 'bg-emerald-500/85 hover:bg-emerald-400/95'
                    : seg.decision === 'REJECTED'
                      ? 'bg-rose-500/85 hover:bg-rose-400/95'
                      : 'bg-amber-400/75 hover:bg-amber-300/90';

                return (
                  <div
                    key={seg.segmentId}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectSegment?.(seg.segmentId);
                    }}
                    title={`${seg.decision}: ${formatMsTimestamp(seg.startMs)} – ${formatMsTimestamp(seg.endMs)} (${formatMsTimestamp(seg.durationMs)})`}
                    className={`absolute inset-y-0 cursor-pointer border-r border-black/35 transition-colors ${bg} ${
                      selected ? 'z-20 ring-2 ring-inset ring-sky-300' : 'z-10'
                    }`}
                  >
                    {widthPct > 8 && (
                      <div className="truncate px-1.5 py-2.5 text-[10px] font-bold text-slate-950 drop-shadow-xs">
                        {seg.decision === 'APPROVED' ? 'APP' : seg.decision === 'REJECTED' ? 'REJ' : 'PND'}{' '}
                        {formatMsTimestamp(seg.durationMs)}
                      </div>
                    )}

                    {/* Draggable Left / Right Handles on Selected Segment */}
                    {selected && (
                      <>
                        <div
                          role="slider"
                          aria-label="Drag segment start boundary"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setDraggingHandle({ segmentId: seg.segmentId, edge: 'start' });
                          }}
                          className="absolute inset-y-0 left-0 z-30 w-2 cursor-ew-resize bg-sky-300/95 hover:bg-white"
                        />
                        <div
                          role="slider"
                          aria-label="Drag segment end boundary"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setDraggingHandle({ segmentId: seg.segmentId, edge: 'end' });
                          }}
                          className="absolute inset-y-0 right-0 z-30 w-2 cursor-ew-resize bg-sky-300/95 hover:bg-white"
                        />
                      </>
                    )}
                  </div>
                );
              })}

              {/* Active Drag Selection Highlight */}
              {dragRange && Math.abs(dragRange.currentMs - dragRange.anchorMs) >= 150 && (
                <div
                  style={{
                    left: `${(Math.min(dragRange.anchorMs, dragRange.currentMs) / Math.max(1, durationMs)) * 100}%`,
                    width: `${(Math.abs(dragRange.currentMs - dragRange.anchorMs) / Math.max(1, durationMs)) * 100}%`,
                  }}
                  className="pointer-events-none absolute inset-y-0 z-25 border-2 border-sky-300 bg-sky-400/35"
                />
              )}

              {/* Pending Playback Mark Start / Mark End Band */}
              {pendingMarkStartMs !== null && (
                <div
                  style={{ left: `${(pendingMarkStartMs / Math.max(1, durationMs)) * 100}%` }}
                  className="pointer-events-none absolute inset-y-0 z-25 w-0.5 bg-sky-300"
                />
              )}
              {pendingMarkStartMs !== null && pendingMarkEndMs !== null && pendingMarkEndMs > pendingMarkStartMs && (
                <div
                  style={{
                    left: `${(pendingMarkStartMs / Math.max(1, durationMs)) * 100}%`,
                    width: `${((pendingMarkEndMs - pendingMarkStartMs) / Math.max(1, durationMs)) * 100}%`,
                  }}
                  className="pointer-events-none absolute inset-y-0 z-20 border border-dashed border-sky-300 bg-sky-400/25"
                />
              )}

              {/* Playhead Needle */}
              <div
                style={{ left: `${playheadPct}%` }}
                className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Professional Transport, Frame Step, Marking & Speed Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#0D1E33] px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? 'Pause' : 'Play'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#159BD7] text-white hover:bg-[#0E76A8]"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button
            type="button"
            title="Seek -5s (Shift+Left)"
            onClick={() => seekToMs(currentMs - 5000)}
            className="rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] font-semibold hover:bg-white/15"
          >
            <Rewind className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Step -1 Frame (,)"
            onClick={() => {
              if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
              seekToMs(currentMs - FRAME_STEP_MS);
            }}
            className="rounded-lg border border-white/15 bg-white/5 px-1.5 py-1.5 text-[10px] font-bold hover:bg-white/15"
          >
            <ChevronLeft className="inline h-3.5 w-3.5" />1f
          </button>
          <button
            type="button"
            title="Step +1 Frame (.)"
            onClick={() => {
              if (videoRef.current && !videoRef.current.paused) videoRef.current.pause();
              seekToMs(currentMs + FRAME_STEP_MS);
            }}
            className="rounded-lg border border-white/15 bg-white/5 px-1.5 py-1.5 text-[10px] font-bold hover:bg-white/15"
          >
            1f<ChevronRight className="inline h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Seek +5s (Shift+Right)"
            onClick={() => seekToMs(currentMs + 5000)}
            className="rounded-lg border border-white/15 bg-white/5 px-2 py-1.5 text-[11px] font-semibold hover:bg-white/15"
          >
            <FastForward className="h-3.5 w-3.5" />
          </button>

          <span className="ml-1 font-mono text-[11px] font-bold text-sky-200">
            {formatMsTimestamp(currentMs, true)} / {formatMsTimestamp(durationMs, true)}
          </span>
        </div>

        {/* Method A Playback Marking Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onMarkStart?.(currentMs)}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-bold text-sky-200 hover:bg-sky-500/35"
            title="Mark segment start at current playhead (Shortcut: I)"
          >
            <Scissors className="h-3 w-3" /> Mark Start (I)
          </button>
          <button
            type="button"
            onClick={() => onMarkEnd?.(currentMs)}
            className="inline-flex items-center gap-1 rounded-lg border border-orange-400/40 bg-orange-500/20 px-2.5 py-1.5 text-[11px] font-bold text-orange-200 hover:bg-orange-500/35"
            title="Mark segment end at current playhead (Shortcut: O)"
          >
            <Scissors className="h-3 w-3" /> Mark End (O)
          </button>
        </div>

        {/* Speed, Volume & Fullscreen */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-white/15 bg-white/5 p-0.5">
            {ADVANCED_QC_SPEEDS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSpeed(r)}
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold transition ${
                  speed === r ? 'bg-[#159BD7] text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {r}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute' : 'Mute'}
            className="rounded-lg border border-white/15 bg-white/5 p-1.5 hover:bg-white/15"
          >
            {muted || volume === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <input
            type="range"
            aria-label="Volume"
            min="0"
            max="1"
            step="0.05"
            value={muted ? 0 : volume}
            onChange={(e) => {
              setMuted(false);
              setVolume(Number(e.target.value));
            }}
            className="w-16 accent-[#159BD7]"
          />
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Toggle fullscreen"
            className="rounded-lg border border-white/15 bg-white/5 p-1.5 hover:bg-white/15"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
