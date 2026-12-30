import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Combine,
  History,
  Loader2,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import Badge from '../common/Badge';
import Button from '../common/Button';
import AdvancedQcTimelinePlayer from './AdvancedQcTimelinePlayer';
import {
  applySegmentMark,
  calculateQcPayableAmount,
  computeSegmentTotals,
  evaluateSubmissionQcResult,
  fetchSubmissionSegments,
  finalizeSubmissionSegments,
  formatMsTimestamp,
  mergeAdjacentSegments,
  normalizeSegments,
  resetSegmentToPending,
  saveSubmissionSegmentsDraft,
  splitSegmentAt,
  updateSegmentBounds,
  validateCompleteTimeline,
} from '../../services/videoQcSegmentClient';
import { formatFileSize } from '../../services/videoRecordingEngine';
import { formatHourlyRateForCountry, getDailyInrFxRates } from '../../services/currencyExchangeService';

/**
 * Full-Screen 3-Column + Bottom Bar Professional Segment Video QC Studio:
 * - LEFT: Submission Info, Candidate Details, Project/Task Info, Hourly Rate, Quality Ratio, Collapsible QC History
 * - CENTER: Advanced Timeline Video Player with Hover Thumbnails + Interactive Zoomable Segment Timeline
 * - RIGHT: Mark Range & Selected Segment Editor (Approve/Reject, Reason, Note, Edit Start/End, Split, Merge, Undo/Redo)
 * - BOTTOM: Live Approved / Rejected / Pending Duration, Approval %, Approved Hours & Payable INR, Finalize QC Button
 */
export default function SegmentQcStudioModal({
  isOpen,
  onClose,
  submission,
  project = null,
  playbackState = { loading: false, url: '', error: '' },
  onRefreshPlayback,
  qcHistory = [],
  onFinalized,
}) {
  const [loadingSegs, setLoadingSegs] = useState(false);
  const [originalDurationMs, setOriginalDurationMs] = useState(60000);
  const [segments, setSegments] = useState([]);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const [rejectionReasons, setRejectionReasons] = useState([]);
  const [projectPolicy, setProjectPolicy] = useState(null);
  const [projectRate, setProjectRate] = useState({ hourlyRateInr: 0, paymentModel: 'PER_APPROVED_HOUR', unitRateInr: 0 });
  const [fxRates, setFxRates] = useState(null);

  // Marking range state (supports both Method A playback marking & Method B timeline drag)
  const [markStartMs, setMarkStartMs] = useState(null);
  const [markEndMs, setMarkEndMs] = useState(null);
  const [draftDecision, setDraftDecision] = useState('APPROVED');
  const [draftReason, setDraftReason] = useState('');
  const [draftComment, setDraftComment] = useState('');

  // Overall QC notes + UI feedback
  const [overallNotes, setOverallNotes] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [banner, setBanner] = useState(null); // { type, text }

  const pushSegments = useCallback(
    (nextSegs) => {
      setUndoStack((prev) => [...prev.slice(-29), segments]);
      setRedoStack([]);
      setSegments(nextSegs);
    },
    [segments]
  );

  useEffect(() => {
    getDailyInrFxRates().then((res) => setFxRates(res?.rates || null)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isOpen || !submission?.id) return;
    let active = true;
    setLoadingSegs(true);
    setBanner(null);
    setUndoStack([]);
    setRedoStack([]);
    setMarkStartMs(null);
    setMarkEndMs(null);
    setOverallNotes(submission.qcNotes || '');

    fetchSubmissionSegments(submission, project)
      .then((res) => {
        if (!active) return;
        setOriginalDurationMs(res.originalDurationMs);
        setSegments(res.segments || []);
        setSelectedSegmentId(res.segments?.[0]?.segmentId || '');
        setRejectionReasons(res.rejectionReasons || []);
        setProjectPolicy(res.projectPolicy || null);
        setProjectRate(res.projectRate || { hourlyRateInr: Number(project?.hourlyRateInr || 0), paymentModel: project?.paymentModel || 'PER_APPROVED_HOUR' });
      })
      .catch((err) => {
        if (!active) return;
        const durMs = Math.max(1000, Math.round(Number(submission.durationSec || 60) * 1000));
        setOriginalDurationMs(durMs);
        const init = normalizeSegments([], durMs, { submissionId: submission.id });
        setSegments(init);
        setSelectedSegmentId(init[0]?.segmentId || '');
        setBanner({ type: 'error', text: err?.message || 'Loaded default timeline.' });
      })
      .finally(() => {
        if (active) setLoadingSegs(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, submission, project]);

  const handleDurationDetected = useCallback(
    (detectedMs) => {
      if (!Number.isFinite(detectedMs) || detectedMs < 1000) return;
      setOriginalDurationMs((prev) => {
        if (Math.abs(prev - detectedMs) < 500) return prev;
        // Re-align single initial pending segment cleanly to true media duration
        setSegments((cur) => {
          if (cur.length === 1 && cur[0].decision === 'PENDING' && cur[0].startMs === 0) {
            return [{ ...cur[0], endMs: detectedMs, durationMs: detectedMs }];
          }
          return cur;
        });
        return detectedMs;
      });
    },
    []
  );

  const selectedSegment = useMemo(
    () => segments.find((s) => s.segmentId === selectedSegmentId) || null,
    [segments, selectedSegmentId]
  );

  const selectedIdx = useMemo(
    () => segments.findIndex((s) => s.segmentId === selectedSegmentId),
    [segments, selectedSegmentId]
  );

  const totals = useMemo(
    () => computeSegmentTotals(segments, originalDurationMs),
    [segments, originalDurationMs]
  );

  const timelineValidation = useMemo(
    () => validateCompleteTimeline(segments, originalDurationMs),
    [segments, originalDurationMs]
  );

  const projectedResult = useMemo(
    () => evaluateSubmissionQcResult(totals, projectPolicy),
    [totals, projectPolicy]
  );

  const projectedPayment = useMemo(
    () =>
      calculateQcPayableAmount({
        totals,
        project: {
          ...(project || {}),
          hourlyRateInr: projectRate.hourlyRateInr,
          paymentModel: projectRate.paymentModel,
          unitRateInr: projectRate.unitRateInr,
          qcPolicy: projectPolicy,
        },
        qcResult: projectedResult,
      }),
    [totals, project, projectRate, projectPolicy, projectedResult]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, segments]);
    setSegments(prev);
  }, [undoStack, segments]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, segments]);
    setSegments(next);
  }, [redoStack, segments]);

  const handleApplyMarkedRange = useCallback(
    (decisionOverride = null) => {
      const dec = decisionOverride || draftDecision;
      const sMs = markStartMs !== null ? markStartMs : selectedSegment?.startMs ?? 0;
      const eMs = markEndMs !== null ? markEndMs : selectedSegment?.endMs ?? originalDurationMs;

      if (eMs <= sMs) {
        setBanner({ type: 'error', text: 'End timestamp must be greater than Start timestamp.' });
        return;
      }
      if (dec === 'REJECTED' && !draftReason.trim()) {
        setBanner({ type: 'error', text: 'Select a Rejection Reason before rejecting a segment.' });
        return;
      }

      const next = applySegmentMark(segments, {
        startMs: sMs,
        endMs: eMs,
        decision: dec,
        rejectionReason: dec === 'REJECTED' ? draftReason : '',
        reviewerComment: draftComment,
        totalDurationMs: originalDurationMs,
        meta: {
          submissionId: submission?.id,
          candidateUid: submission?.candidateUid,
          candidateId: submission?.candidateId,
          projectId: submission?.projectId,
          taskId: submission?.taskId,
        },
      });
      pushSegments(next);
      const created = next.find((seg) => seg.startMs === Math.round(sMs) && seg.endMs === Math.round(eMs));
      if (created) setSelectedSegmentId(created.segmentId);
      setMarkStartMs(null);
      setMarkEndMs(null);
      setDraftComment('');
      setBanner(null);
    },
    [
      draftDecision,
      markStartMs,
      markEndMs,
      selectedSegment,
      originalDurationMs,
      draftReason,
      draftComment,
      segments,
      submission,
      pushSegments,
    ]
  );

  const handleApproveEntireVideo = () => {
    const next = applySegmentMark(segments, {
      startMs: 0,
      endMs: originalDurationMs,
      decision: 'APPROVED',
      reviewerComment: overallNotes || 'Full video approved.',
      totalDurationMs: originalDurationMs,
      meta: { submissionId: submission?.id },
    });
    pushSegments(next);
    setSelectedSegmentId(next[0]?.segmentId || '');
    setBanner(null);
  };

  const handleApproveAllRemainingPending = () => {
    const next = segments.map((s) =>
      s.decision === 'PENDING'
        ? { ...s, decision: 'APPROVED', reviewedAtIso: new Date().toISOString() }
        : s
    );
    pushSegments(next);
    setBanner(null);
  };

  const handleSplitSelected = () => {
    if (!selectedSegment) return;
    const mid = Math.round((selectedSegment.startMs + selectedSegment.endMs) / 2);
    if (mid <= selectedSegment.startMs || mid >= selectedSegment.endMs) return;
    const next = splitSegmentAt(segments, selectedSegment.segmentId, mid);
    pushSegments(next);
  };

  const handleMergeWithNext = () => {
    if (selectedIdx < 0 || selectedIdx >= segments.length - 1) return;
    const next = mergeAdjacentSegments(segments, segments[selectedIdx].segmentId, segments[selectedIdx + 1].segmentId);
    pushSegments(next);
    setSelectedSegmentId(next[selectedIdx]?.segmentId || '');
  };

  const handleDeleteToPending = () => {
    if (!selectedSegment) return;
    const next = resetSegmentToPending(segments, selectedSegment.segmentId);
    pushSegments(next);
    setSelectedSegmentId(next[0]?.segmentId || '');
  };

  const handleUpdateBoundaryDrag = useCallback(
    (segId, edge, ms) => {
      setSegments((cur) =>
        updateSegmentBounds(cur, segId, edge === 'start' ? { startMs: ms, totalDurationMs: originalDurationMs } : { endMs: ms, totalDurationMs: originalDurationMs })
      );
    },
    [originalDurationMs]
  );

  const handleSaveDraft = async () => {
    if (!submission?.id) return;
    setSavingDraft(true);
    setBanner(null);
    try {
      await saveSubmissionSegmentsDraft({
        submissionId: submission.id,
        originalDurationMs,
        segments,
      });
      setBanner({ type: 'success', text: 'Draft segment review saved. No payment generated until Finalize QC.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to save draft.' });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleFinalize = async (overrideAction = '') => {
    if (!submission?.id) return;
    if (!timelineValidation.valid) {
      setBanner({ type: 'error', text: timelineValidation.errors[0] });
      return;
    }
    setFinalizing(true);
    setBanner(null);
    try {
      const res = await finalizeSubmissionSegments({
        submission,
        project: {
          ...(project || {}),
          hourlyRateInr: projectRate.hourlyRateInr,
          paymentModel: projectRate.paymentModel,
          unitRateInr: projectRate.unitRateInr,
          qcPolicy: projectPolicy,
        },
        originalDurationMs,
        segments,
        qcNotes: overallNotes,
        overrideAction,
      });
      onFinalized?.(res);
      onClose?.();
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to finalize segment QC.' });
    } finally {
      setFinalizing(false);
    }
  };

  if (!isOpen || !submission) return null;

  const qualityScore = Math.max(
    0,
    Math.min(100, Math.round(Number(submission.qualityReport?.technicalQualityScore || 0)))
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Segment Video QC Studio — ${submission.taskTitle}`}
      className="fixed inset-0 z-[90] flex flex-col bg-[#F1F5F9]"
    >
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE5EE] bg-[#16324F] px-4 py-2.5 text-white">
        <div className="flex flex-wrap items-center gap-2.5">
          <Scissors className="h-4 w-4 text-[#38BDF8]" />
          <span className="font-display text-sm font-bold">{submission.taskTitle}</span>
          <span className="text-xs text-slate-300">• {submission.projectName}</span>
          <Badge variant="sky">{submission.candidateName}</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outlineLight" disabled={undoStack.length === 0} onClick={handleUndo} title="Undo (Ctrl+Z)">
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </Button>
          <Button size="sm" variant="outlineLight" disabled={redoStack.length === 0} onClick={handleRedo} title="Redo (Ctrl+Y)">
            <Redo2 className="h-3.5 w-3.5" /> Redo
          </Button>
          <Button size="sm" variant="outlineLight" disabled={savingDraft || finalizing} onClick={handleSaveDraft}>
            <Save className="h-3.5 w-3.5" /> {savingDraft ? 'Saving...' : 'Save Draft'}
          </Button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QC Studio"
            className="rounded-lg border border-white/20 bg-white/10 p-1.5 text-white hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between px-4 py-2 text-xs font-semibold ${
            banner.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-b border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-b border-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* MAIN 3-COLUMN WORKSPACE: LEFT (Info) | CENTER (Player + Timeline) | RIGHT (Segment Controls) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-12">
        {/* LEFT COLUMN (3 cols): Submission Info, Candidate, Rate, Quality Ratio, Collapsible History */}
        <div className="space-y-3 lg:col-span-3 lg:overflow-y-auto">
          <div className="rounded-2xl border border-[#DCE5EE] bg-white p-3.5 text-xs space-y-2.5">
            <div className="font-bold uppercase tracking-wider text-[10px] text-[#64748B]">Submission &amp; Candidate</div>
            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-[10px] text-[#64748B]">Candidate</span><strong className="block text-[#16324F]">{submission.candidateName}</strong></div>
              <div><span className="text-[10px] text-[#64748B]">Candidate ID</span><strong className="block text-[#16324F]">{submission.candidateId || '—'}</strong></div>
              <div><span className="text-[10px] text-[#64748B]">Language</span><strong className="block text-[#16324F]">{submission.language || '—'}</strong></div>
              <div><span className="text-[10px] text-[#64748B]">Original Size</span><strong className="block text-[#16324F]">{formatFileSize(submission.fileSizeBytes || 0)}</strong></div>
              <div><span className="text-[10px] text-[#64748B]">Pay Rate (INR)</span><strong className="block text-emerald-700">{projectRate.hourlyRateInr > 0 ? formatHourlyRateForCountry(projectRate.hourlyRateInr, 'IN', fxRates) : 'Not set'}</strong></div>
              <div><span className="text-[10px] text-[#64748B]">Revision</span><strong className="block text-[#16324F]">Rev #{submission.revisionNumber || 1}</strong></div>
            </div>
            {submission.candidateNotes && (
              <div className="rounded-xl bg-[#F8FAFC] p-2 text-[11px] text-[#334155]">
                <strong>Candidate Notes:</strong> {submission.candidateNotes}
              </div>
            )}
          </div>

          {submission.qualityReport && (
            <div className="rounded-2xl border border-[#DCE5EE] bg-white p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Video Quality Ratio</span>
                <Badge variant={submission.qualityReport.state === 'GOOD' ? 'success' : submission.qualityReport.state === 'POOR' ? 'danger' : 'warning'}>
                  {qualityScore}% ({submission.qualityReport.state})
                </Badge>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full ${
                    submission.qualityReport.state === 'GOOD' ? 'bg-emerald-500' : submission.qualityReport.state === 'POOR' ? 'bg-rose-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${qualityScore}%` }}
                />
              </div>
              {Array.isArray(submission.qualityReport.reasons) && submission.qualityReport.reasons.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-[#475569]">
                  {submission.qualityReport.reasons.slice(0, 4).map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              )}
            </div>
          )}

          {/* Segments List Overview */}
          <div className="rounded-2xl border border-[#DCE5EE] bg-white p-3.5 text-xs">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                Timeline Segments ({segments.length})
              </span>
            </div>
            <div className="max-h-52 space-y-1.5 overflow-y-auto">
              {segments.map((seg, i) => {
                const active = seg.segmentId === selectedSegmentId;
                return (
                  <button
                    key={seg.segmentId}
                    type="button"
                    onClick={() => setSelectedSegmentId(seg.segmentId)}
                    className={`flex w-full items-center justify-between rounded-xl border px-2.5 py-2 text-left transition ${
                      active ? 'border-[#159BD7] bg-[#EAF7FF]' : 'border-[#E5EAF0] bg-[#F8FAFC] hover:bg-white'
                    }`}
                  >
                    <div>
                      <div className="font-mono text-[11px] font-bold text-[#16324F]">
                        #{i + 1} • {formatMsTimestamp(seg.startMs)} – {formatMsTimestamp(seg.endMs)}
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        {formatMsTimestamp(seg.durationMs)}
                        {seg.rejectionReason ? ` • ${seg.rejectionReason}` : ''}
                      </div>
                    </div>
                    <Badge variant={seg.decision === 'APPROVED' ? 'success' : seg.decision === 'REJECTED' ? 'danger' : 'warning'}>
                      {seg.decision}
                    </Badge>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible QC History (kept tucked away by default so QC screen stays clean) */}
          <div className="rounded-2xl border border-[#DCE5EE] bg-white p-3 text-xs">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="flex w-full items-center justify-between font-bold text-[#16324F]"
            >
              <span className="inline-flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-[#159BD7]" /> QC Audit History ({qcHistory.length})
              </span>
              <span className="text-[11px] text-[#159BD7]">{showHistory ? 'Hide' : 'Show'}</span>
            </button>
            {showHistory && (
              <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                {qcHistory.length === 0 ? (
                  <p className="text-[11px] text-[#64748B]">No prior QC actions.</p>
                ) : (
                  qcHistory.map((h) => (
                    <div key={h.id} className="rounded-lg border border-slate-100 bg-[#F8FAFC] p-2 text-[10px]">
                      <div className="font-bold text-[#16324F]">{h.action}</div>
                      {h.reason && <div className="text-[#475569]">{h.reason}</div>}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* CENTER COLUMN (6 cols): Advanced Video Player + YouTube Hover Thumbnails + Zoomable Segment Timeline */}
        <div className="space-y-3 lg:col-span-6">
          {playbackState.loading || loadingSegs ? (
            <div className="flex h-80 flex-col items-center justify-center rounded-2xl border border-[#DCE5EE] bg-[#0B1727] text-white">
              <Loader2 className="h-6 w-6 animate-spin text-[#38BDF8]" />
              <p className="mt-2 text-xs text-slate-300">Loading private Backblaze B2 video &amp; segment timeline...</p>
            </div>
          ) : playbackState.error ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-xs text-rose-800">
              <p className="font-bold">{playbackState.error}</p>
              {onRefreshPlayback && (
                <Button size="sm" variant="outline" className="mt-3" onClick={onRefreshPlayback}>
                  Retry Signed Playback Link
                </Button>
              )}
            </div>
          ) : (
            <AdvancedQcTimelinePlayer
              src={playbackState.url}
              submissionKey={submission.id}
              totalDurationMs={originalDurationMs}
              onDurationDetected={handleDurationDetected}
              segments={segments}
              selectedSegmentId={selectedSegmentId}
              onSelectSegment={setSelectedSegmentId}
              pendingMarkStartMs={markStartMs}
              pendingMarkEndMs={markEndMs}
              onMarkStart={(ms) => {
                setMarkStartMs(ms);
                if (markEndMs !== null && markEndMs <= ms) setMarkEndMs(null);
              }}
              onMarkEnd={(ms) => setMarkEndMs(ms)}
              onTimelineRangeDrag={(sMs, eMs) => {
                setMarkStartMs(sMs);
                setMarkEndMs(eMs);
              }}
              onUpdateSegmentBoundary={handleUpdateBoundaryDrag}
              onRefreshLink={onRefreshPlayback}
              onShortcutAction={(act) => {
                if (act === 'undo') handleUndo();
                else if (act === 'redo') handleRedo();
                else if (act === 'approve') handleApplyMarkedRange('APPROVED');
                else if (act === 'reject') setDraftDecision('REJECTED');
              }}
            />
          )}

          {/* Quick Whole-Timeline Shortcuts */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#DCE5EE] bg-white px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="outline" onClick={handleApproveEntireVideo}>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Approve Full Video
              </Button>
              <Button size="sm" variant="outline" onClick={handleApproveAllRemainingPending} disabled={totals.pendingDurationMs === 0}>
                Approve Remaining Pending ({formatMsTimestamp(totals.pendingDurationMs)})
              </Button>
            </div>
            <span className="text-[11px] text-[#64748B]">
              Shortcuts: <code>Space</code> Play • <code>,/.</code> Frame • <code>I/O</code> Mark • <code>A/R</code> Decide
            </span>
          </div>
        </div>

        {/* RIGHT COLUMN (3 cols): Segment Marking, Approve/Reject Controls, Split/Merge/Edit, Notes */}
        <div className="space-y-3 lg:col-span-3 lg:overflow-y-auto">
          <div className="rounded-2xl border border-[#DCE5EE] bg-white p-3.5 text-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#16324F]">
                {markStartMs !== null || markEndMs !== null ? 'New Marked Range' : 'Selected Segment Controls'}
              </span>
              {selectedSegment && (
                <Badge variant={selectedSegment.decision === 'APPROVED' ? 'success' : selectedSegment.decision === 'REJECTED' ? 'danger' : 'warning'}>
                  {selectedSegment.decision}
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[10px] font-bold text-[#64748B]">Start (sec)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max={originalDurationMs / 1000}
                  value={((markStartMs ?? selectedSegment?.startMs ?? 0) / 1000).toFixed(1)}
                  onChange={(e) => {
                    const ms = Math.max(0, Math.round(Number(e.target.value) * 1000));
                    if (markStartMs !== null || markEndMs !== null) {
                      setMarkStartMs(ms);
                    } else if (selectedSegment) {
                      pushSegments(updateSegmentBounds(segments, selectedSegment.segmentId, { startMs: ms, totalDurationMs: originalDurationMs }));
                    }
                  }}
                  className="w-full rounded-lg border border-[#E5EAF0] px-2 py-1.5 font-mono text-xs text-[#16324F]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold text-[#64748B]">End (sec)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max={originalDurationMs / 1000}
                  value={((markEndMs ?? selectedSegment?.endMs ?? originalDurationMs) / 1000).toFixed(1)}
                  onChange={(e) => {
                    const ms = Math.min(originalDurationMs, Math.round(Number(e.target.value) * 1000));
                    if (markStartMs !== null || markEndMs !== null) {
                      setMarkEndMs(ms);
                    } else if (selectedSegment) {
                      pushSegments(updateSegmentBounds(segments, selectedSegment.segmentId, { endMs: ms, totalDurationMs: originalDurationMs }));
                    }
                  }}
                  className="w-full rounded-lg border border-[#E5EAF0] px-2 py-1.5 font-mono text-xs text-[#16324F]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDraftDecision('APPROVED')}
                className={`inline-flex items-center justify-center gap-1 rounded-xl border py-2 font-bold ${
                  draftDecision === 'APPROVED'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                    : 'border-[#E5EAF0] bg-white text-[#475569]'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Approve
              </button>
              <button
                type="button"
                onClick={() => setDraftDecision('REJECTED')}
                className={`inline-flex items-center justify-center gap-1 rounded-xl border py-2 font-bold ${
                  draftDecision === 'REJECTED'
                    ? 'border-rose-500 bg-rose-50 text-rose-800'
                    : 'border-[#E5EAF0] bg-white text-[#475569]'
                }`}
              >
                <XCircle className="h-3.5 w-3.5" /> Reject
              </button>
            </div>

            {draftDecision === 'REJECTED' && (
              <div>
                <label className="mb-1 block text-[10px] font-bold text-rose-700">Rejection Reason *</label>
                <select
                  value={draftReason}
                  onChange={(e) => setDraftReason(e.target.value)}
                  className="w-full rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-[#16324F]"
                >
                  <option value="">Select rejection reason...</option>
                  {rejectionReasons.map((r) => (
                    <option key={r.id} value={r.label}>{r.label}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[10px] font-bold text-[#64748B]">Segment QC Note (Optional)</label>
              <textarea
                rows={2}
                value={draftComment}
                onChange={(e) => setDraftComment(e.target.value)}
                placeholder="Specific timestamp observation..."
                className="w-full rounded-lg border border-[#E5EAF0] px-2.5 py-1.5 text-xs text-[#16324F]"
              />
            </div>

            <Button type="button" size="sm" variant="cta" className="w-full" onClick={() => handleApplyMarkedRange()}>
              Save Segment Decision
            </Button>

            {/* Split / Merge / Delete to Pending */}
            <div className="grid grid-cols-3 gap-1.5 border-t border-slate-100 pt-2.5">
              <button
                type="button"
                disabled={!selectedSegment}
                onClick={handleSplitSelected}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#E5EAF0] bg-[#F8FAFC] py-1.5 text-[10px] font-bold text-[#16324F] hover:border-[#159BD7] disabled:opacity-40"
              >
                <Scissors className="h-3 w-3" /> Split
              </button>
              <button
                type="button"
                disabled={selectedIdx < 0 || selectedIdx >= segments.length - 1}
                onClick={handleMergeWithNext}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#E5EAF0] bg-[#F8FAFC] py-1.5 text-[10px] font-bold text-[#16324F] hover:border-[#159BD7] disabled:opacity-40"
              >
                <Combine className="h-3 w-3" /> Merge
              </button>
              <button
                type="button"
                disabled={!selectedSegment}
                onClick={handleDeleteToPending}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 py-1.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" /> Reset
              </button>
            </div>
          </div>

          {/* Overall QC Notes & Optional Request Revision Override */}
          <div className="rounded-2xl border border-[#DCE5EE] bg-white p-3.5 text-xs space-y-2.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
              Final QC Reviewer Summary Note
            </label>
            <textarea
              rows={2}
              value={overallNotes}
              onChange={(e) => setOverallNotes(e.target.value)}
              placeholder="Summary feedback for candidate / finance record..."
              className="w-full rounded-lg border border-[#E5EAF0] px-2.5 py-1.5 text-xs text-[#16324F]"
            />
            {projectPolicy && (
              <div className="rounded-xl bg-[#F8FAFC] p-2 text-[10px] text-[#475569]">
                <strong>Project QC Policy:</strong> Min {projectPolicy.minApprovedPct}% approved • Partial Approval:{' '}
                {projectPolicy.allowPartialApproval ? 'Allowed' : 'Disabled'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM SUMMARY & FINALIZE BAR */}
      <div className="border-t border-[#DCE5EE] bg-white px-4 py-3">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5">
              <div className="text-[10px] font-bold text-emerald-700">Approved</div>
              <div className="font-mono text-xs font-extrabold text-emerald-950">
                {formatMsTimestamp(totals.approvedDurationMs)} ({totals.approvedPct}%)
              </div>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5">
              <div className="text-[10px] font-bold text-rose-700">Rejected</div>
              <div className="font-mono text-xs font-extrabold text-rose-950">
                {formatMsTimestamp(totals.rejectedDurationMs)} ({totals.rejectedPct}%)
              </div>
            </div>
            <div className={`rounded-xl border px-3 py-1.5 ${totals.pendingDurationMs > 0 ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
              <div className="text-[10px] font-bold text-amber-800">Pending</div>
              <div className="font-mono text-xs font-extrabold text-[#16324F]">
                {formatMsTimestamp(totals.pendingDurationMs)}
              </div>
            </div>
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5">
              <div className="text-[10px] font-bold text-[#0E76A8]">Result Status</div>
              <div className="text-xs font-extrabold text-[#16324F]">{projectedResult.qcStatus.replace(/_/g, ' ')}</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-white px-3 py-1.5">
              <div className="text-[10px] font-bold text-[#64748B]">Payable Output (INR)</div>
              <div className="text-xs font-extrabold text-emerald-700">
                ₹{projectedPayment.payableAmountInr.toFixed(2)} ({totals.approvedHours.toFixed(3)} hr)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!timelineValidation.valid && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                <AlertTriangle className="h-3.5 w-3.5" /> Review remaining {formatMsTimestamp(totals.pendingDurationMs)} to finalize
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={!timelineValidation.valid || finalizing}
              onClick={() => handleFinalize('REVISION_REQUESTED')}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Request Retake
            </Button>
            <Button
              size="md"
              variant="cta"
              disabled={!timelineValidation.valid || finalizing}
              onClick={() => handleFinalize('')}
            >
              <CheckCircle2 className="h-4 w-4" />
              {finalizing ? 'Finalizing QC...' : 'Finalize QC & Sync Payout'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
