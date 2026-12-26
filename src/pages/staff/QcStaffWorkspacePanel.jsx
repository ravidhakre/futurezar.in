import React, { useMemo, useState } from 'react';
import { collection, limit, query, where } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CloudOff,
  Eye,
  Loader2,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Video,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import QcVideoPlayer from '../../components/video/QcVideoPlayer';
import { FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import { formatFileSize, formatRecordingDuration } from '../../services/videoRecordingEngine';
import { createBackblazeB2StorageAdapter } from '../../services/videoStorageAdapter';
import {
  QC_STATUS_META,
  executeManualQcDecision,
  fetchAuthorizedPlaybackUrl,
} from '../../services/videoQcService';
import {
  QC_ASSIGNMENT_STATUSES,
  QC_ASSIGNMENT_STATUS_META,
  isSubmissionOverdue,
  markQcSubmissionInReview,
  normalizeQcAssignmentStatus,
} from '../../services/qcAssignmentService';

const INITIAL_QC_STAFF_DATA = {
  assignedSubmissions: [],
};

function formatIsoShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * QC Staff Dedicated Video Review Workspace (`EmployeeDashboard` tab for staff with `qc.review`).
 * Strictly scoped to `where('assignedQcUid', '==', authUid)` matching Firestore Security Rules.
 * QC Staff cannot access other reviewers' submissions or modify recording policies / upload limits / settings.
 */
export default function QcStaffWorkspacePanel({ authUid, onNotify }) {
  const storageAdapter = useMemo(() => createBackblazeB2StorageAdapter(), []);
  const [statusFilter, setStatusFilter] = useState('OPEN'); // OPEN | ALL | IN_REVIEW | COMPLETED
  const [selectedSub, setSelectedSub] = useState(null);
  const [playbackState, setPlaybackState] = useState({ loading: false, url: '', error: '' });
  const [decisionAction, setDecisionAction] = useState('approve');
  const [reason, setReason] = useState('');
  const [qcNotes, setQcNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [decisionError, setDecisionError] = useState('');

  // Strict reviewer-scoped query matching Firestore security rules
  const { data, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !authUid) return null;
      return {
        assignedSubmissions: {
          type: 'collection',
          query: query(
            collection(db, 'dataset_video_submissions'),
            where('assignedQcUid', '==', authUid),
            limit(200)
          ),
        },
      };
    },
    INITIAL_QC_STAFF_DATA,
    [authUid]
  );

  const submissions = useMemo(
    () =>
      (data.assignedSubmissions || [])
        .map((s) => ({
          ...s,
          submittedAtIso: serializeSnapshotTimestamp(s.submittedAt) || s.createdAtIso || '',
          assignedAtIso: serializeSnapshotTimestamp(s.assignedQcAt) || s.assignedQcAt || '',
          assignmentStatus: normalizeQcAssignmentStatus(s),
          overdue: isSubmissionOverdue(s),
        }))
        .sort((a, b) => String(b.assignedAtIso || b.submittedAtIso).localeCompare(String(a.assignedAtIso || a.submittedAtIso))),
    [data.assignedSubmissions]
  );

  const kpis = useMemo(() => {
    let pending = 0;
    let inReview = 0;
    let completed = 0;
    for (const s of submissions) {
      if (s.assignmentStatus === QC_ASSIGNMENT_STATUSES.COMPLETED) completed += 1;
      else if (s.assignmentStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW) inReview += 1;
      else pending += 1;
    }
    return { total: submissions.length, pending, inReview, completed };
  }, [submissions]);

  const filtered = useMemo(() => {
    return submissions.filter((s) => {
      if (statusFilter === 'OPEN') return s.assignmentStatus !== QC_ASSIGNMENT_STATUSES.COMPLETED;
      if (statusFilter === 'IN_REVIEW') return s.assignmentStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW;
      if (statusFilter === 'COMPLETED') return s.assignmentStatus === QC_ASSIGNMENT_STATUSES.COMPLETED;
      return true;
    });
  }, [submissions, statusFilter]);

  const loadPlayback = async (submissionId) => {
    setPlaybackState({ loading: true, url: '', error: '' });
    const res = await fetchAuthorizedPlaybackUrl(submissionId, { storageAdapter });
    if (res?.ok && res.playbackUrl) {
      setPlaybackState({ loading: false, url: res.playbackUrl, error: '' });
    } else {
      setPlaybackState({
        loading: false,
        url: '',
        error: res?.message || 'Unable to generate short-lived signed playback URL.',
      });
    }
  };

  const openReview = (sub) => {
    setSelectedSub(sub);
    setDecisionAction('approve');
    setReason('');
    setQcNotes(sub.qcNotes || '');
    setDecisionError('');
    loadPlayback(sub.id);

    // Transition assignment status to IN_REVIEW (never alters candidate qcStatus)
    if (sub.assignmentStatus === QC_ASSIGNMENT_STATUSES.ASSIGNED || sub.assignmentStatus === QC_ASSIGNMENT_STATUSES.REASSIGNED) {
      markQcSubmissionInReview({ submission: sub, storageAdapter }).catch(() => {});
    }
  };

  const handleSubmitDecision = async (e) => {
    e.preventDefault();
    if (!selectedSub) return;
    setDecisionError('');
    setSubmitting(true);
    try {
      const res = await executeManualQcDecision({
        submission: selectedSub,
        action: decisionAction,
        reason,
        qcNotes,
        storageAdapter,
      });
      onNotify?.(`Review completed (${res.qcStatus}) for "${selectedSub.taskTitle || selectedSub.id}".`);
      setSelectedSub(null);
    } catch (err) {
      setDecisionError(err?.message || 'Unable to submit QC decision.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="fz-glass-hero rounded-2xl p-5 text-white">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" /> Authorized QC Reviewer Queue
          </span>
          <LiveStatusBadge status={syncStatus} />
        </div>
        <h1 className="mt-2 font-display text-xl font-bold tracking-tight">My Assigned QC Videos</h1>
        <p className="mt-1 text-xs text-slate-200/90">
          Showing only video submissions explicitly assigned to your account. Playback uses short-lived signed private URLs.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard label="My Assigned Videos" value={String(kpis.total)} subtitle="Total in your queue" tone="navy" icon={Video} />
        <KpiCard label="Pending Reviews" value={String(kpis.pending)} subtitle="Awaiting review start" tone="orange" icon={Clock} />
        <KpiCard label="In Review" value={String(kpis.inReview)} subtitle="Currently reviewing" tone="sky" icon={PlayCircle} />
        <KpiCard label="Completed Reviews" value={String(kpis.completed)} subtitle="Decisions submitted" tone="sky" icon={CheckCircle2} />
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'OPEN', label: `Open Queue (${kpis.pending + kpis.inReview})` },
              { id: 'IN_REVIEW', label: `In Review (${kpis.inReview})` },
              { id: 'COMPLETED', label: `Completed (${kpis.completed})` },
              { id: 'ALL', label: `All (${kpis.total})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  statusFilter === tab.id
                    ? 'bg-[#159BD7] text-white'
                    : 'border border-[#E5EAF0] bg-white text-[#475569] hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
            <span>Loading your assigned QC submissions...</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Task &amp; Candidate</th>
                  <th className="px-3.5 py-3">Priority &amp; Assigned</th>
                  <th className="px-3.5 py-3">Deadline</th>
                  <th className="px-3.5 py-3">Assignment Status</th>
                  <th className="px-3.5 py-3">Submission QC Status</th>
                  <th className="px-3.5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No assigned QC videos match this filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((sub) => {
                    const aMeta =
                      QC_ASSIGNMENT_STATUS_META[sub.assignmentStatus] || QC_ASSIGNMENT_STATUS_META.ASSIGNED;
                    const qMeta = QC_STATUS_META[sub.qcStatus || 'PENDING_QC'] || QC_STATUS_META.PENDING_QC;
                    return (
                      <tr key={sub.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">{sub.taskTitle}</div>
                          <div className="text-[11px] text-[#64748B]">
                            {sub.projectName} • {sub.candidateName || sub.candidateUid} •{' '}
                            {formatRecordingDuration(sub.durationSec || 0)}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex items-center gap-1.5">
                            <Badge variant={sub.qcPriority === 'URGENT' ? 'danger' : sub.qcPriority === 'HIGH' ? 'orange' : 'sky'}>
                              {sub.qcPriority || 'NORMAL'}
                            </Badge>
                            {sub.overdue && <Badge variant="danger">Overdue</Badge>}
                          </div>
                          <div className="mt-1 text-[11px] text-[#64748B]">{formatIsoShort(sub.assignedAtIso)}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-[#64748B]">
                          {sub.qcReviewDeadline ? formatIsoShort(sub.qcReviewDeadline) : '48h SLA'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={aMeta.variant}>{aMeta.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={qMeta.variant}>{qMeta.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <Button size="sm" variant="primary" onClick={() => openReview(sub)}>
                            <Eye className="h-3.5 w-3.5" /> Review
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* QC Staff Review Modal */}
      <Modal
        isOpen={Boolean(selectedSub)}
        onClose={() => !submitting && setSelectedSub(null)}
        title={selectedSub ? `QC Review — ${selectedSub.taskTitle}` : ''}
        subtitle={selectedSub ? `${selectedSub.projectName} • ${selectedSub.candidateName || selectedSub.candidateUid}` : ''}
        size="xl"
      >
        {selectedSub && (
          <div className="space-y-4 text-xs">
            <div className="overflow-hidden rounded-2xl border border-[#E5EAF0] bg-[#0F2338]">
              {playbackState.loading ? (
                <div className="flex min-h-[220px] flex-col items-center justify-center p-6 text-white">
                  <Loader2 className="h-7 w-7 animate-spin text-[#159BD7]" />
                  <p className="mt-2 font-semibold">Signing private Backblaze B2 playback URL...</p>
                </div>
              ) : playbackState.url ? (
                <QcVideoPlayer
                  src={playbackState.url}
                  submissionKey={selectedSub.id}
                  onError={() =>
                    setPlaybackState((prev) => ({
                      ...prev,
                      url: '',
                      error: 'Your short-lived playback link expired or failed to stream. Click Retry Signed Link.',
                    }))
                  }
                  onRefreshLink={() => loadPlayback(selectedSub.id)}
                />
              ) : (
                <div className="flex min-h-[200px] flex-col items-center justify-center p-6 text-center text-white">
                  <CloudOff className="h-7 w-7 text-amber-300" />
                  <p className="mt-2 font-bold">Playback Unavailable</p>
                  <p className="mt-1 text-[11px] text-slate-300">{playbackState.error}</p>
                  <Button size="sm" variant="outlineLight" className="mt-3" onClick={() => loadPlayback(selectedSub.id)}>
                    <RefreshCw className="h-3.5 w-3.5" /> Retry Signed Link
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 sm:grid-cols-4">
              <div><span className="text-[#64748B]">Duration</span><strong className="block text-[#16324F]">{formatRecordingDuration(selectedSub.durationSec || 0)}</strong></div>
              <div><span className="text-[#64748B]">Size</span><strong className="block text-[#16324F]">{formatFileSize(selectedSub.fileSizeBytes || 0)}</strong></div>
              <div><span className="text-[#64748B]">Resolution</span><strong className="block text-[#16324F]">{selectedSub.width && selectedSub.height ? `${selectedSub.width}×${selectedSub.height}` : '—'}</strong></div>
              <div><span className="text-[#64748B]">Technical Quality</span><strong className="block text-[#16324F]">{selectedSub.qualityReport?.state || 'Not Sampled'}</strong></div>
            </div>

            {selectedSub.qcStatus === 'APPROVED' ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                This submission is already <strong>Approved</strong> and locked.
              </div>
            ) : (
              <form onSubmit={handleSubmitDecision} className="space-y-3 rounded-2xl border border-[#E5EAF0] p-4">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    { id: 'approve', label: 'Approve', icon: CheckCircle2 },
                    { id: 'request-revision', label: 'Request Revision', icon: RotateCcw },
                    { id: 'reject', label: 'Reject', icon: XCircle },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDecisionAction(opt.id)}
                        className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold ${
                          decisionAction === opt.id
                            ? 'border-[#159BD7] bg-[#EAF7FF] text-[#0E76A8]'
                            : 'border-[#E5EAF0] bg-white text-[#475569]'
                        }`}
                      >
                        <Icon className="h-4 w-4" /> {opt.label}
                      </button>
                    );
                  })}
                </div>

                {(decisionAction === 'reject' || decisionAction === 'request-revision') && (
                  <FormTextarea
                    label="Reason (Required, min 5 characters)"
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Explain clearly what must be corrected..."
                    required
                  />
                )}

                <FormTextarea
                  label="Reviewer Notes (Optional)"
                  rows={2}
                  value={qcNotes}
                  onChange={(e) => setQcNotes(e.target.value)}
                  placeholder="Optional internal QC notes..."
                />

                {decisionError && (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-rose-800">
                    <AlertCircle className="h-4 w-4 shrink-0" /> {decisionError}
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelectedSub(null)} disabled={submitting}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" variant="cta" disabled={submitting}>
                    {submitting ? 'Submitting...' : 'Submit QC Decision'}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
