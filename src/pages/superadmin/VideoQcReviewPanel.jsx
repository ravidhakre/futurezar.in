import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  CloudOff,
  Eye,
  Film,
  Filter,
  Globe,
  History,
  Loader2,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Video,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import { FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  OWNERSHIP_TYPE_META,
  PROJECT_OWNERSHIP_TYPES,
  resolveProjectOwnershipType,
} from '../../services/datasetProjectsService';
import { formatFileSize, formatRecordingDuration } from '../../services/videoRecordingEngine';
import { createBackblazeB2StorageAdapter } from '../../services/videoStorageAdapter';
import {
  QC_STATUS_FILTER_OPTIONS,
  QC_STATUS_META,
  computeQcSummaryMetrics,
  executeManualQcDecision,
  fetchAuthorizedPlaybackUrl,
  filterQcSubmissions,
} from '../../services/videoQcService';

const INITIAL_QC_DATA = {
  submissionsRaw: [],
  historyRaw: [],
  projectsRaw: [],
  tasksRaw: [],
};

function formatIsoDisplay(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function VideoQcReviewPanel({ onNotify }) {
  const storageAdapter = useMemo(() => createBackblazeB2StorageAdapter(), []);
  const [workerHealth, setWorkerHealth] = useState({ checked: false, configured: false, message: '' });

  // Filters
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [taskFilter, setTaskFilter] = useState('ALL');
  const [ownershipFilter, setOwnershipFilter] = useState('ALL');
  const [languageFilter, setLanguageFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [candidateSearch, setCandidateSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');

  // Active QC Review Modal
  const [selectedSub, setSelectedSub] = useState(null);
  const [playbackState, setPlaybackState] = useState({
    loading: false,
    url: '',
    expiresAtIso: '',
    error: '',
  });
  const [decisionAction, setDecisionAction] = useState('approve'); // approve | reject | request-revision
  const [reason, setReason] = useState('');
  const [qcNotes, setQcNotes] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState('');

  // Lazy Firestore subscriptions — ONLY mounted when Super Admin opens Video QC Review
  const { data: raw, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db) return null;
      return {
        submissionsRaw: {
          type: 'collection',
          query: query(collection(db, 'dataset_video_submissions'), limit(300)),
        },
        historyRaw: {
          type: 'collection',
          query: query(collection(db, 'dataset_qc_history'), limit(500)),
        },
        projectsRaw: {
          type: 'collection',
          query: query(collection(db, 'dataset_projects'), limit(200)),
        },
        tasksRaw: {
          type: 'collection',
          query: query(collection(db, 'dataset_tasks'), limit(300)),
        },
      };
    },
    INITIAL_QC_DATA,
    []
  );

  useEffect(() => {
    let mounted = true;
    storageAdapter.checkStatus().then((res) => {
      if (!mounted) return;
      setWorkerHealth({
        checked: true,
        configured: Boolean(res?.configured),
        message: res?.message || '',
      });
    });
    return () => {
      mounted = false;
    };
  }, [storageAdapter]);

  const submissions = useMemo(() => {
    return (raw.submissionsRaw || [])
      .map((s) => ({
        ...s,
        submittedAtIso:
          serializeSnapshotTimestamp(s.submittedAt) ||
          serializeSnapshotTimestamp(s.createdAt) ||
          s.createdAtIso ||
          '',
        reviewedAtIso: serializeSnapshotTimestamp(s.reviewedAt) || '',
      }))
      .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));
  }, [raw.submissionsRaw]);

  const historyBySubmission = useMemo(() => {
    const map = new Map();
    for (const h of raw.historyRaw || []) {
      const key = h.submissionId || h.assignmentId;
      if (!key) continue;
      const entry = {
        ...h,
        createdAtIso: serializeSnapshotTimestamp(h.createdAt) || h.createdAtIso || '',
      };
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
    for (const list of map.values()) {
      list.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
    }
    return map;
  }, [raw.historyRaw]);

  const projects = raw.projectsRaw || [];
  const tasks = raw.tasksRaw || [];

  const filteredTasksForDropdown = useMemo(() => {
    if (projectFilter === 'ALL') return tasks;
    return tasks.filter((t) => t.projectId === projectFilter);
  }, [tasks, projectFilter]);

  const availableLanguages = useMemo(() => {
    const set = new Set();
    for (const s of submissions) {
      if (s.language) set.add(s.language);
    }
    return Array.from(set).sort();
  }, [submissions]);

  const metrics = useMemo(() => computeQcSummaryMetrics(submissions), [submissions]);

  const filteredSubmissions = useMemo(
    () =>
      filterQcSubmissions(submissions, {
        projectId: projectFilter,
        taskId: taskFilter,
        ownershipType: ownershipFilter,
        language: languageFilter,
        qcStatus: statusFilter,
        candidate: candidateSearch,
        submissionDate: dateFilter,
      }),
    [
      submissions,
      projectFilter,
      taskFilter,
      ownershipFilter,
      languageFilter,
      statusFilter,
      candidateSearch,
      dateFilter,
    ]
  );

  const loadPlaybackUrl = async (submissionId) => {
    setPlaybackState({ loading: true, url: '', expiresAtIso: '', error: '' });
    const res = await fetchAuthorizedPlaybackUrl(submissionId, { storageAdapter });
    if (res?.ok && res.playbackUrl) {
      setPlaybackState({
        loading: false,
        url: res.playbackUrl,
        expiresAtIso: res.expiresAtIso || '',
        error: '',
      });
    } else {
      setPlaybackState({
        loading: false,
        url: '',
        expiresAtIso: '',
        error:
          res?.message ||
          'Short-lived signed playback URL unavailable. Verify Cloudflare Worker (VITE_VIDEO_API_BASE_URL) and Backblaze B2 secrets.',
      });
    }
  };

  const openQcReview = (sub) => {
    setSelectedSub(sub);
    setDecisionAction('approve');
    setReason(sub.qcReason || '');
    setQcNotes(sub.qcNotes || '');
    setDecisionError('');
    loadPlaybackUrl(sub.id);
  };

  const handleSubmitDecision = async (e) => {
    e.preventDefault();
    if (!selectedSub) return;
    setDecisionError('');
    setSubmittingDecision(true);
    try {
      const res = await executeManualQcDecision({
        submission: selectedSub,
        action: decisionAction,
        reason,
        qcNotes,
        storageAdapter,
      });

      const statusLabel = QC_STATUS_META[res.qcStatus]?.label || res.qcStatus;
      onNotify?.({
        type: 'success',
        text: `QC decision saved: "${selectedSub.taskTitle}" marked ${statusLabel}.`,
      });
      setSelectedSub((prev) =>
        prev
          ? {
              ...prev,
              qcStatus: res.qcStatus,
              approvalStatus: res.approvalStatus,
              qcReason: reason,
              qcNotes,
            }
          : null
      );
    } catch (err) {
      setDecisionError(err?.message || 'Unable to save QC decision.');
    } finally {
      setSubmittingDecision(false);
    }
  };

  const resetFilters = () => {
    setProjectFilter('ALL');
    setTaskFilter('ALL');
    setOwnershipFilter('ALL');
    setLanguageFilter('ALL');
    setStatusFilter('ALL');
    setCandidateSearch('');
    setDateFilter('');
  };

  const selectedHistory = selectedSub ? historyBySubmission.get(selectedSub.id) || [] : [];

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
                <Video className="h-3.5 w-3.5 text-[#38BDF8]" /> Part 1 • Manual Video QC
              </span>
              <LiveStatusBadge status={syncStatus} />
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  workerHealth.configured
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                }`}
              >
                {workerHealth.configured ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" /> Worker &amp; B2 Playback Ready
                  </>
                ) : (
                  <>
                    <CloudOff className="h-3.5 w-3.5" /> Signed B2 Playback Pending Setup
                  </>
                )}
              </span>
            </div>
            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              Video QC Review Queue
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
              Manually inspect contributor video submissions via short-lived Backblaze B2 signed URLs, approve verified clips, reject defective recordings, or request targeted revisions with a full immutable audit trail.
            </p>
          </div>
        </div>
      </div>

      {/* KPI Strip (6 Metrics) */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 2xl:grid-cols-6">
        <KpiCard label="Total Submissions" value={String(metrics.total)} subtitle="All recordings" tone="navy" icon={Video} />
        <KpiCard label="Pending QC" value={String(metrics.pendingQc)} subtitle="Awaiting review" tone="orange" icon={Clock} />
        <KpiCard label="Approved" value={String(metrics.approved)} subtitle="QC passed" tone="sky" icon={CheckCircle2} />
        <KpiCard label="Rejected" value={String(metrics.rejected)} subtitle="Failed QC" tone="navy" icon={XCircle} />
        <KpiCard label="Revision Requested" value={String(metrics.revisionRequested)} subtitle="Re-record open" tone="orange" icon={RotateCcw} />
        <KpiCard label="Submitted Today" value={String(metrics.submittedToday)} subtitle="Last 24h date" tone="sky" icon={Calendar} />
      </div>

      {/* Filter Bar */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#16324F]">
            <Filter className="h-4 w-4 text-[#159BD7]" /> QC Queue Filters
          </div>
          <Button size="sm" variant="outline" onClick={resetFilters}>
            Reset Filters
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <select
            aria-label="Filter by Project"
            value={projectFilter}
            onChange={(e) => {
              setProjectFilter(e.target.value);
              setTaskFilter('ALL');
            }}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Task"
            value={taskFilter}
            onChange={(e) => setTaskFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Tasks</option>
            {filteredTasksForDropdown.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Ownership Type"
            value={ownershipFilter}
            onChange={(e) => setOwnershipFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Ownership Types</option>
            {PROJECT_OWNERSHIP_TYPES.map((ow) => (
              <option key={ow} value={ow}>
                {OWNERSHIP_TYPE_META[ow]?.label || ow}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Languages</option>
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Submission Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            {QC_STATUS_FILTER_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st === 'ALL' ? 'All QC Statuses' : QC_STATUS_META[st]?.label || st}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              aria-label="Search Candidate"
              value={candidateSearch}
              onChange={(e) => setCandidateSearch(e.target.value)}
              placeholder="Candidate name, ID, email..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
            />
          </div>

          <input
            type="date"
            aria-label="Filter by Submission Date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          />
        </div>

        {/* Submissions Table */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
            <span>Loading video submission queue...</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">Candidate</th>
                  <th className="px-3.5 py-3">Project &amp; Task</th>
                  <th className="px-3.5 py-3">Ownership / Lang</th>
                  <th className="px-3.5 py-3">Specs</th>
                  <th className="px-3.5 py-3">Submitted</th>
                  <th className="px-3.5 py-3">QC Status</th>
                  <th className="px-3.5 py-3 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredSubmissions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No video submissions match the current QC filters.
                    </td>
                  </tr>
                ) : (
                  filteredSubmissions.map((sub) => {
                    const ow = resolveProjectOwnershipType(sub);
                    const meta = QC_STATUS_META[sub.qcStatus || 'PENDING_QC'] || QC_STATUS_META.PENDING_QC;
                    return (
                      <tr key={sub.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">{sub.candidateName || 'Candidate'}</div>
                          <div className="text-[11px] text-[#64748B]">{sub.candidateId || sub.candidateUid}</div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-[#16324F]">{sub.taskTitle}</div>
                          <div className="text-[11px] text-[#64748B]">{sub.projectName}</div>
                        </td>
                        <td className="px-3.5 py-3">
                          <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                            {OWNERSHIP_TYPE_META[ow]?.shortLabel || ow}
                          </Badge>
                          <div className="mt-1 text-[11px] text-[#64748B]">{sub.language || 'English'}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-[#475569]">
                          <div>{formatRecordingDuration(sub.durationSec || 0)} • {formatFileSize(sub.fileSizeBytes || 0)}</div>
                          <div>{sub.width && sub.height ? `${sub.width}×${sub.height}` : sub.fileExtension?.toUpperCase() || 'VIDEO'}</div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-[#64748B]">
                          {formatIsoDisplay(sub.submittedAtIso)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <Button size="sm" variant="primary" onClick={() => openQcReview(sub)}>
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

      {/* QC REVIEW MODAL */}
      <Modal
        isOpen={Boolean(selectedSub)}
        onClose={() => setSelectedSub(null)}
        title={selectedSub ? `Manual QC Review — ${selectedSub.taskTitle}` : ''}
        subtitle={
          selectedSub
            ? `${selectedSub.projectName} • Candidate: ${selectedSub.candidateName} (${selectedSub.candidateId || selectedSub.candidateUid})`
            : ''
        }
        size="xl"
      >
        {selectedSub && (
          <div className="space-y-5 text-xs">
            {/* Video Player (Short-Lived Signed GET URL ONLY) */}
            <div className="overflow-hidden rounded-2xl border border-[#E5EAF0] bg-[#0F2338]">
              {playbackState.loading ? (
                <div className="flex min-h-[240px] flex-col items-center justify-center p-6 text-white">
                  <Loader2 className="h-7 w-7 animate-spin text-[#159BD7]" />
                  <p className="mt-2 font-semibold">Requesting short-lived signed Backblaze B2 playback URL...</p>
                </div>
              ) : playbackState.url ? (
                <video
                  key={playbackState.url}
                  src={playbackState.url}
                  controls
                  playsInline
                  onError={() =>
                    setPlaybackState((prev) => ({
                      ...prev,
                      url: '',
                      error:
                        'Your short-lived playback link expired or failed to stream. Click Retry Signed Playback Link to request a fresh signed URL.',
                    }))
                  }
                  className="aspect-video w-full bg-black"
                />
              ) : (
                <div className="flex min-h-[220px] flex-col items-center justify-center p-6 text-center text-white">
                  <CloudOff className="h-8 w-8 text-amber-300" />
                  <p className="mt-2 font-bold">Signed Private B2 Playback Unavailable</p>
                  <p className="mt-1 max-w-md text-[11px] leading-relaxed text-slate-300">
                    {playbackState.error ||
                      'Configure Cloudflare Worker (VITE_VIDEO_API_BASE_URL) and Backblaze B2 secrets to stream private videos via short-lived signed GET URLs.'}
                  </p>
                  <div className="mt-4">
                    <Button size="sm" variant="outlineLight" onClick={() => loadPlaybackUrl(selectedSub.id)}>
                      <RefreshCw className="h-3.5 w-3.5" /> Retry Signed Playback Link
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#16324F] px-4 py-2 text-[11px] text-slate-200">
                <span className="inline-flex items-center gap-1.5">
                  <PlayCircle className="h-3.5 w-3.5 text-[#38BDF8]" />
                  Private Backblaze B2 Stream (Short-lived signed URL — never permanent public URL)
                </span>
                <button
                  type="button"
                  onClick={() => loadPlaybackUrl(selectedSub.id)}
                  className="inline-flex items-center gap-1 font-semibold text-[#38BDF8] hover:underline"
                >
                  <RefreshCw className="h-3 w-3" /> Refresh Link
                </button>
              </div>
            </div>

            {/* Submission Metadata Grid */}
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:grid-cols-4">
              <div>
                <div className="text-[#64748B]">Candidate</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selectedSub.candidateName}</div>
                <div className="text-[11px] text-[#64748B]">{selectedSub.candidateId || selectedSub.candidateUid}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Project / Ownership</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selectedSub.projectName}</div>
                <div className="text-[11px] text-[#159BD7]">
                  {OWNERSHIP_TYPE_META[resolveProjectOwnershipType(selectedSub)]?.shortLabel}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Language / Duration</div>
                <div className="mt-0.5 flex items-center gap-1 font-bold text-[#16324F]">
                  <Globe className="h-3 w-3 text-[#159BD7]" /> {selectedSub.language || 'English'}
                </div>
                <div className="text-[11px] text-[#64748B]">
                  {formatRecordingDuration(selectedSub.durationSec || 0)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Resolution / Size</div>
                <div className="mt-0.5 flex items-center gap-1 font-bold text-[#16324F]">
                  <Film className="h-3 w-3 text-[#159BD7]" />
                  {selectedSub.width && selectedSub.height
                    ? `${selectedSub.width}×${selectedSub.height}`
                    : selectedSub.fileExtension?.toUpperCase() || 'VIDEO'}
                </div>
                <div className="text-[11px] text-[#64748B]">
                  {formatFileSize(selectedSub.fileSizeBytes || 0)} • Rev #{selectedSub.revisionNumber || 1}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[#64748B]">Submitted At</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">
                  {formatIsoDisplay(selectedSub.submittedAtIso)}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-[#64748B]">Candidate Notes</div>
                <div className="mt-0.5 font-medium text-[#16324F]">
                  {selectedSub.candidateNotes || 'No notes provided.'}
                </div>
              </div>
            </div>

            {/* Manual QC Decision Form */}
            <form onSubmit={handleSubmitDecision} className="space-y-4 rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-[#16324F]">Super Admin Manual QC Decision</h3>
                <Badge variant={(QC_STATUS_META[selectedSub.qcStatus || 'PENDING_QC'] || QC_STATUS_META.PENDING_QC).variant}>
                  Current: {(QC_STATUS_META[selectedSub.qcStatus || 'PENDING_QC'] || QC_STATUS_META.PENDING_QC).label}
                </Badge>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  { id: 'approve', label: 'Approve Submission', icon: CheckCircle2, activeCls: 'border-emerald-500 bg-emerald-50 text-emerald-900' },
                  { id: 'request-revision', label: 'Request Revision', icon: RotateCcw, activeCls: 'border-orange-500 bg-orange-50 text-orange-950' },
                  { id: 'reject', label: 'Reject Submission', icon: XCircle, activeCls: 'border-rose-500 bg-rose-50 text-rose-900' },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const active = decisionAction === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDecisionAction(opt.id);
                        setDecisionError('');
                      }}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-bold transition ${
                        active ? opt.activeCls : 'border-[#E5EAF0] bg-[#F8FAFC] text-[#475569] hover:border-[#159BD7]'
                      }`}
                    >
                      <Icon className="h-4 w-4" /> {opt.label}
                    </button>
                  );
                })}
              </div>

              {(decisionAction === 'reject' || decisionAction === 'request-revision') && (
                <FormTextarea
                  label={
                    decisionAction === 'reject'
                      ? 'Rejection Reason (Required — shown to candidate)'
                      : 'Revision Instructions / Reason (Required — shown to candidate)'
                  }
                  required
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Describe the exact framing, audio, lighting, or guideline issue..."
                />
              )}

              <FormTextarea
                label="Internal QC Notes (Optional)"
                rows={2}
                value={qcNotes}
                onChange={(e) => setQcNotes(e.target.value)}
                placeholder="Optional internal QA review notes recorded in QC audit history..."
              />

              {decisionError && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{decisionError}</span>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setSelectedSub(null)}>
                  Close
                </Button>
                <Button type="submit" variant="cta" size="sm" disabled={submittingDecision}>
                  {submittingDecision
                    ? 'Saving Decision...'
                    : decisionAction === 'approve'
                      ? 'Confirm Approval'
                      : decisionAction === 'reject'
                        ? 'Confirm Rejection'
                        : 'Send Revision Request'}
                </Button>
              </div>
            </form>

            {/* Immutable QC History Timeline */}
            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div className="flex items-center gap-1.5 font-bold text-[#16324F]">
                <History className="h-4 w-4 text-[#159BD7]" /> Immutable QC History ({selectedHistory.length})
              </div>
              {selectedHistory.length === 0 ? (
                <p className="mt-2 text-[11px] text-[#64748B]">No QC review actions recorded yet.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {selectedHistory.map((h) => (
                    <div key={h.id} className="rounded-xl border border-[#E5EAF0] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#16324F]">
                          {h.action} ({h.previousQcStatus || '—'} → {h.newQcStatus || '—'})
                        </span>
                        <span className="text-[11px] text-[#64748B]">{formatIsoDisplay(h.createdAtIso)}</span>
                      </div>
                      {(h.reason || h.qcNotes) && (
                        <p className="mt-1 text-[11px] text-[#334155]">
                          {h.reason ? `Reason: ${h.reason}` : ''}
                          {h.reason && h.qcNotes ? ' • ' : ''}
                          {h.qcNotes ? `Notes: ${h.qcNotes}` : ''}
                        </p>
                      )}
                      <div className="mt-1 text-[10px] text-[#64748B]">
                        Actor: {h.actorEmail || h.actorUid} ({h.actorRole || 'admin'})
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
