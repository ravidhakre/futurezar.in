import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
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
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import QcVideoPlayer from '../../components/video/QcVideoPlayer';
import SegmentQcStudioModal from '../../components/video/SegmentQcStudioModal';
import { FormCheckbox, FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  DEFAULT_QC_REJECTION_REASONS,
  fetchQcRejectionReasons,
  saveQcRejectionReasons,
} from '../../services/videoQcSegmentClient';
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
  formatAppealRemainingLabel,
  resolveTaskAppealState,
} from '../../services/videoQcService';
import {
  QC_ASSIGNMENT_STATUSES,
  QC_ASSIGNMENT_STATUS_META,
  QC_PRIORITIES,
  assignOrReassignQcSubmission,
  computeQcTeamMetrics,
  computeSuperAdminQcQueueSummary,
  executeBulkQcAssignment,
  isSubmissionOverdue,
  normalizeQcAssignmentStatus,
} from '../../services/qcAssignmentService';

const INITIAL_QC_DATA = {
  submissionsRaw: [],
  historyRaw: [],
  projectsRaw: [],
  tasksRaw: [],
  staffRaw: [],
  assignHistoryRaw: [],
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

export default function VideoQcReviewPanel({ onNotify, onOpenQcTeam }) {
  const storageAdapter = useMemo(() => createBackblazeB2StorageAdapter(), []);
  const [workerHealth, setWorkerHealth] = useState({ checked: false, configured: false, message: '' });

  // Filters
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [taskFilter, setTaskFilter] = useState('ALL');
  const [ownershipFilter, setOwnershipFilter] = useState('ALL');
  const [languageFilter, setLanguageFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [reviewerFilter, setReviewerFilter] = useState('ALL'); // ALL | UNASSIGNED | <uid>
  const [assignmentStatusFilter, setAssignmentStatusFilter] = useState('ALL');
  const [candidateSearch, setCandidateSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [qcPage, setQcPage] = useState(1);
  const QC_PAGE_SIZE = 20;

  // Bulk Selection & Bulk Assignment Modal state
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkModal, setBulkModal] = useState({ open: false, mode: 'assign' }); // assign | reassign | auto
  const [bulkReviewerUid, setBulkReviewerUid] = useState('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkPriority, setBulkPriority] = useState('NORMAL');
  const [bulkConfirmActive, setBulkConfirmActive] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState(null);

  // Single Assign / Reassign Modal state
  const [assignModalSub, setAssignModalSub] = useState(null);
  const [singleReviewerUid, setSingleReviewerUid] = useState('');
  const [singleReason, setSingleReason] = useState('');
  const [singlePriority, setSinglePriority] = useState('NORMAL');
  const [singleDeadline, setSingleDeadline] = useState('');
  const [singleConfirmActive, setSingleConfirmActive] = useState(false);
  const [singleBusy, setSingleBusy] = useState(false);
  const [singleError, setSingleError] = useState('');

  useEffect(() => {
    setQcPage(1);
  }, [
    projectFilter,
    taskFilter,
    ownershipFilter,
    languageFilter,
    statusFilter,
    reviewerFilter,
    assignmentStatusFilter,
    candidateSearch,
    dateFilter,
  ]);

  // Active QC Review Modal & Segment QC Studio
  const [quickQueueView, setQuickQueueView] = useState('all');
  const [selectedSub, setSelectedSub] = useState(null);
  const [segmentStudioSub, setSegmentStudioSub] = useState(null);
  const [reasonsModalOpen, setReasonsModalOpen] = useState(false);
  const [reasonsList, setReasonsList] = useState(DEFAULT_QC_REJECTION_REASONS);
  const [newReasonLabel, setNewReasonLabel] = useState('');
  const [savingReasons, setSavingReasons] = useState(false);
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
        staffRaw: {
          type: 'collection',
          query: query(collection(db, 'staff_profiles'), limit(200)),
        },
        assignHistoryRaw: {
          type: 'collection',
          query: query(collection(db, 'qc_assignment_history'), limit(300)),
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

  const qcTeam = useMemo(
    () =>
      computeQcTeamMetrics({
        staffList: raw.staffRaw || [],
        submissions,
      }),
    [raw.staffRaw, submissions]
  );

  const eligibleReviewers = useMemo(
    () => qcTeam.filter((m) => m.status === 'ACTIVE' && m.hasQcPermission),
    [qcTeam]
  );

  const assignHistoryBySubmission = useMemo(() => {
    const map = new Map();
    for (const h of raw.assignHistoryRaw || []) {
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
  }, [raw.assignHistoryRaw]);

  const queueSummary = useMemo(
    () =>
      computeSuperAdminQcQueueSummary({
        submissions,
        staffList: raw.staffRaw || [],
      }),
    [submissions, raw.staffRaw]
  );

  const metrics = useMemo(() => computeQcSummaryMetrics(submissions), [submissions]);

  const filteredSubmissions = useMemo(() => {
    const base = filterQcSubmissions(submissions, {
      projectId: projectFilter,
      taskId: taskFilter,
      ownershipType: ownershipFilter,
      language: languageFilter,
      qcStatus: statusFilter,
      candidate: candidateSearch,
      submissionDate: dateFilter,
    });
    return base.filter((s) => {
      const aStatus = normalizeQcAssignmentStatus(s);
      if (reviewerFilter === 'UNASSIGNED') {
        if (s.assignedQcUid && aStatus !== QC_ASSIGNMENT_STATUSES.UNASSIGNED) return false;
      } else if (reviewerFilter !== 'ALL' && s.assignedQcUid !== reviewerFilter) {
        return false;
      }
      if (assignmentStatusFilter !== 'ALL' && aStatus !== assignmentStatusFilter) {
        return false;
      }
      const st = String(s.qcStatus || 'PENDING_QC').toUpperCase();
      if (quickQueueView === 'unassigned' && s.assignedQcUid) return false;
      if (quickQueueView === 'in_progress' && aStatus !== QC_ASSIGNMENT_STATUSES.IN_REVIEW && st !== 'UNDER_REVIEW') return false;
      if (quickQueueView === 'awaiting_qc' && st !== 'PENDING_QC') return false;
      if (quickQueueView === 'partially_approved' && st !== 'PARTIALLY_APPROVED') return false;
      if (quickQueueView === 'rejected' && st !== 'REJECTED') return false;
      if (quickQueueView === 'resubmitted' && Number(s.revisionNumber || 1) < 2 && st !== 'RE_SUBMITTED') return false;
      if (quickQueueView === 're_review' && st !== 'RE_REVIEW_REQUIRED') return false;
      if (quickQueueView === 'completed' && !['APPROVED', 'PARTIALLY_APPROVED', 'REJECTED'].includes(st)) return false;
      return true;
    });
  }, [
    submissions,
    projectFilter,
    taskFilter,
    ownershipFilter,
    languageFilter,
    statusFilter,
    reviewerFilter,
    assignmentStatusFilter,
    quickQueueView,
    candidateSearch,
    dateFilter,
  ]);

  const selectedSubmissions = useMemo(
    () => submissions.filter((s) => selectedIds.has(s.id)),
    [submissions, selectedIds]
  );

  const toggleSelectOne = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    const allFilteredSelected =
      filteredSubmissions.length > 0 && filteredSubmissions.every((s) => selectedIds.has(s.id));
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredSubmissions.map((s) => s.id)));
    }
  };

  const openBulkModal = (mode) => {
    setBulkModal({ open: true, mode });
    setBulkReviewerUid('');
    setBulkReason('');
    setBulkPriority('NORMAL');
    setBulkConfirmActive(false);
    setBulkResult(null);
  };

  const handleExecuteBulk = async (e) => {
    e.preventDefault();
    if (selectedSubmissions.length === 0) return;
    setBulkBusy(true);
    setBulkResult(null);
    try {
      const reviewerObj = eligibleReviewers.find((r) => r.uid === bulkReviewerUid) || null;
      const res = await executeBulkQcAssignment({
        mode: bulkModal.mode,
        submissions: selectedSubmissions,
        reviewer: reviewerObj,
        staffList: raw.staffRaw || [],
        allSubmissions: submissions,
        reason: bulkReason,
        priority: bulkPriority,
        confirmActiveReassign: bulkConfirmActive,
        storageAdapter,
      });
      setBulkResult(res);
      if (res.succeededCount > 0) {
        onNotify?.({
          type: res.failedCount > 0 ? 'warning' : 'success',
          text: `Bulk QC ${bulkModal.mode}: ${res.succeededCount} succeeded, ${res.failedCount} failed.`,
        });
        if (res.failedCount === 0) {
          setSelectedIds(new Set());
        }
      }
    } catch (err) {
      setBulkResult({
        ok: false,
        totalRequested: selectedSubmissions.length,
        succeededCount: 0,
        failedCount: selectedSubmissions.length,
        results: [{ submissionId: 'bulk', ok: false, message: err?.message || 'Bulk assignment failed.' }],
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const openSingleAssignModal = (sub) => {
    setAssignModalSub(sub);
    setSingleReviewerUid(sub.assignedQcUid || '');
    setSingleReason('');
    setSinglePriority(sub.qcPriority || 'NORMAL');
    setSingleDeadline(sub.qcReviewDeadline ? String(sub.qcReviewDeadline).slice(0, 10) : '');
    setSingleConfirmActive(false);
    setSingleError('');
  };

  const handleSingleAssignSubmit = async (e) => {
    e.preventDefault();
    if (!assignModalSub) return;
    setSingleBusy(true);
    setSingleError('');
    try {
      const reviewerObj = eligibleReviewers.find((r) => r.uid === singleReviewerUid);
      if (!reviewerObj) throw new Error('Select an active QC reviewer.');
      await assignOrReassignQcSubmission({
        submission: assignModalSub,
        reviewer: reviewerObj,
        reason: singleReason,
        priority: singlePriority,
        reviewDeadline: singleDeadline ? `${singleDeadline}T23:59:59.000Z` : '',
        confirmActiveReassign: singleConfirmActive,
        storageAdapter,
      });
      onNotify?.({
        type: 'success',
        text: `Assigned "${assignModalSub.taskTitle}" to ${reviewerObj.fullName}.`,
      });
      setAssignModalSub(null);
    } catch (err) {
      setSingleError(err?.message || 'Unable to assign QC reviewer.');
    } finally {
      setSingleBusy(false);
    }
  };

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

  const openSegmentStudio = (sub) => {
    setSelectedSub(null);
    setSegmentStudioSub(sub);
    loadPlaybackUrl(sub.id);
  };

  const openRejectionReasonsManager = async () => {
    setReasonsModalOpen(true);
    try {
      const list = await fetchQcRejectionReasons();
      setReasonsList(list);
    } catch {
      setReasonsList(DEFAULT_QC_REJECTION_REASONS);
    }
  };

  const handleSaveRejectionReasons = async (nextList) => {
    setSavingReasons(true);
    try {
      await saveQcRejectionReasons(nextList);
      setReasonsList(nextList);
      onNotify?.({ type: 'success', text: 'Updated configurable QC rejection reasons.' });
    } catch (err) {
      onNotify?.({ type: 'error', text: err?.message || 'Unable to save rejection reasons.' });
    } finally {
      setSavingReasons(false);
    }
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
    setQuickQueueView('all');
    setProjectFilter('ALL');
    setTaskFilter('ALL');
    setOwnershipFilter('ALL');
    setLanguageFilter('ALL');
    setStatusFilter('ALL');
    setReviewerFilter('ALL');
    setAssignmentStatusFilter('ALL');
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
          <div className="flex flex-wrap gap-2">
            {onOpenQcTeam && (
              <Button size="sm" variant="outlineLight" onClick={onOpenQcTeam}>
                <Users className="h-3.5 w-3.5" /> QC Team ({queueSummary.activeQcStaff})
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Super Admin QC Queue Summary Metrics (7 Core KPIs) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <KpiCard label="Total Pending QC" value={String(queueSummary.totalPendingQc)} subtitle={`${metrics.total} total`} tone="orange" icon={Clock} />
        <KpiCard label="Unassigned Videos" value={String(queueSummary.unassignedVideos)} subtitle="Needs reviewer" tone="orange" icon={AlertTriangle} />
        <KpiCard label="Assigned Videos" value={String(queueSummary.assignedVideos)} subtitle="In staff queues" tone="sky" icon={UserCheck} />
        <KpiCard label="In Review" value={String(queueSummary.inReview)} subtitle="Active now" tone="navy" icon={PlayCircle} />
        <KpiCard label="Overdue Reviews" value={String(queueSummary.overdueReviews)} subtitle="Past SLA / deadline" tone="orange" icon={AlertCircle} />
        <KpiCard label="Completed Today" value={String(queueSummary.completedToday)} subtitle={`${metrics.approved} approved`} tone="sky" icon={CheckCircle2} />
        <KpiCard label="Active QC Staff" value={String(queueSummary.activeQcStaff)} subtitle="Auto-assign ready" tone="navy" icon={Users} />
      </div>

      {/* Filter Bar + Bulk Assignment Toolbar */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#16324F]">
            <Filter className="h-4 w-4 text-[#159BD7]" /> QC Queue Filters
            <button
              type="button"
              onClick={() => setReviewerFilter((prev) => (prev === 'UNASSIGNED' ? 'ALL' : 'UNASSIGNED'))}
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                reviewerFilter === 'UNASSIGNED'
                  ? 'bg-[#FF8A35] text-white'
                  : 'border border-[#FF8A35]/35 bg-[#FFF2E6] text-[#C85A0E] hover:bg-[#FFE6CE]'
              }`}
            >
              Unassigned Only ({queueSummary.unassignedVideos})
            </button>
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

          <select
            aria-label="Filter by Assigned Reviewer"
            value={reviewerFilter}
            onChange={(e) => setReviewerFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Reviewers</option>
            <option value="UNASSIGNED">Unassigned Only</option>
            {qcTeam.map((m) => (
              <option key={m.uid} value={m.uid}>
                {m.fullName} ({m.currentWorkload}/{m.maxActiveWorkload})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Assignment Status"
            value={assignmentStatusFilter}
            onChange={(e) => setAssignmentStatusFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Assignment Statuses</option>
            {Object.values(QC_ASSIGNMENT_STATUSES).map((st) => (
              <option key={st} value={st}>
                {QC_ASSIGNMENT_STATUS_META[st]?.label || st}
              </option>
            ))}
          </select>
        </div>

        {/* Quick Queue Views */}
        <div className="flex flex-wrap items-center gap-1.5 pb-1">
          {[
            { id: 'all', label: 'All Submissions' },
            { id: 'unassigned', label: 'Unassigned' },
            { id: 'awaiting_qc', label: 'Awaiting QC' },
            { id: 'in_progress', label: 'In Progress' },
            { id: 'partially_approved', label: 'Partially Approved' },
            { id: 'rejected', label: 'Rejected' },
            { id: 'resubmitted', label: 'Re-submitted' },
            { id: 're_review', label: 'Re-review Required' },
            { id: 'completed', label: 'Completed' },
          ].map((qv) => (
            <button
              key={qv.id}
              type="button"
              onClick={() => {
                setQuickQueueView(qv.id);
                setQcPage(1);
              }}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                quickQueueView === qv.id
                  ? 'bg-[#16324F] text-white'
                  : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#475569] hover:border-[#159BD7]'
              }`}
            >
              {qv.label}
            </button>
          ))}
        </div>

        {/* Bulk Assignment Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#159BD7]/20 bg-[#EAF7FF]/55 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              className="rounded-lg border border-[#159BD7]/30 bg-white px-2.5 py-1 font-semibold text-[#0E76A8] hover:bg-[#EAF7FF]"
            >
              {filteredSubmissions.length > 0 && filteredSubmissions.every((s) => selectedIds.has(s.id))
                ? 'Clear Selection'
                : `Select All Filtered (${filteredSubmissions.length})`}
            </button>
            <span className="font-semibold text-[#16324F]">
              Selected: <strong>{selectedIds.size}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={openRejectionReasonsManager}>
              <SlidersHorizontal className="h-3.5 w-3.5" /> Rejection Reasons
            </Button>
            <Button size="sm" variant="primary" disabled={selectedIds.size === 0} onClick={() => openBulkModal('assign')}>
              Bulk Assign
            </Button>
            <Button size="sm" variant="cta" disabled={selectedIds.size === 0} onClick={() => openBulkModal('auto')}>
              Auto Assign Selected
            </Button>
            <Button size="sm" variant="outline" disabled={selectedIds.size === 0} onClick={() => openBulkModal('reassign')}>
              Bulk Reassign
            </Button>
          </div>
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
                  <th className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all filtered submissions"
                      checked={
                        filteredSubmissions.length > 0 &&
                        filteredSubmissions.every((s) => selectedIds.has(s.id))
                      }
                      onChange={handleSelectAllFiltered}
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                  </th>
                  <th className="px-3.5 py-3">Candidate</th>
                  <th className="px-3.5 py-3">Project &amp; Task</th>
                  <th className="px-3.5 py-3">Assigned Reviewer</th>
                  <th className="px-3.5 py-3">Specs &amp; Tech Quality</th>
                  <th className="px-3.5 py-3">Submitted</th>
                  <th className="px-3.5 py-3">QC Status</th>
                  <th className="px-3.5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredSubmissions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No video submissions match the current QC filters.
                    </td>
                  </tr>
                ) : (
                  filteredSubmissions
                    .slice((qcPage - 1) * QC_PAGE_SIZE, qcPage * QC_PAGE_SIZE)
                    .map((sub) => {
                      const ow = resolveProjectOwnershipType(sub);
                      const meta = QC_STATUS_META[sub.qcStatus || 'PENDING_QC'] || QC_STATUS_META.PENDING_QC;
                      const assignSt = normalizeQcAssignmentStatus(sub);
                      const assignMeta =
                        QC_ASSIGNMENT_STATUS_META[assignSt] || QC_ASSIGNMENT_STATUS_META.UNASSIGNED;
                      const overdue = isSubmissionOverdue(sub);
                      return (
                        <tr key={sub.id} className="hover:bg-[#EAF7FF]/25">
                          <td className="px-3 py-3">
                            <input
                              type="checkbox"
                              aria-label={`Select submission ${sub.id}`}
                              checked={selectedIds.has(sub.id)}
                              onChange={() => toggleSelectOne(sub.id)}
                              className="h-3.5 w-3.5 rounded border-slate-300"
                            />
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-bold text-[#16324F]">{sub.candidateName || 'Candidate'}</div>
                            <div className="text-[11px] text-[#64748B]">{sub.candidateId || sub.candidateUid}</div>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-semibold text-[#16324F]">{sub.taskTitle}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-[#64748B]">
                              <span>{sub.projectName}</span>
                              <span>•</span>
                              <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                                {OWNERSHIP_TYPE_META[ow]?.shortLabel || ow}
                              </Badge>
                            </div>
                          </td>
                          <td className="px-3.5 py-3">
                            <div className="font-semibold text-[#16324F]">
                              {sub.assignedQcName || sub.assignedQcEmail || 'Unassigned'}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              <Badge variant={assignMeta.variant}>{assignMeta.label}</Badge>
                              {overdue && <Badge variant="danger">Overdue</Badge>}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-[#475569]">
                            <div>{formatRecordingDuration(sub.durationSec || 0)} • {formatFileSize(sub.fileSizeBytes || 0)}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span>{sub.width && sub.height ? `${sub.width}×${sub.height}` : sub.fileExtension?.toUpperCase() || 'VIDEO'}</span>
                              {sub.qualityReport && (
                                <Badge
                                  variant={
                                    sub.qualityReport.state === 'GOOD'
                                      ? 'success'
                                      : sub.qualityReport.state === 'POOR'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {sub.qualityReport.state === 'GOOD'
                                    ? 'Good'
                                    : sub.qualityReport.state === 'POOR'
                                      ? 'Poor'
                                      : 'Avg'}{' '}
                                  • {Math.max(0, Math.min(100, Math.round(Number(sub.qualityReport.technicalQualityScore || 0))))}%
                                </Badge>
                              )}
                            </div>
                            {sub.qualityReport && (
                              <div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-slate-200">
                                <div
                                  className={`h-full rounded-full ${
                                    sub.qualityReport.state === 'GOOD'
                                      ? 'bg-emerald-500'
                                      : sub.qualityReport.state === 'POOR'
                                        ? 'bg-rose-500'
                                        : 'bg-amber-500'
                                  }`}
                                  style={{
                                    width: `${Math.max(
                                      0,
                                      Math.min(100, Math.round(Number(sub.qualityReport.technicalQualityScore || 0)))
                                    )}%`,
                                  }}
                                />
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-[#64748B]">
                            {formatIsoDisplay(sub.submittedAtIso)}
                          </td>
                          <td className="whitespace-nowrap px-3.5 py-3">
                            {(() => {
                              const subAppeal = resolveTaskAppealState(sub);
                              return (
                                <div className="flex flex-col items-start gap-1">
                                  <Badge variant={meta.variant}>{meta.label}</Badge>
                                  {subAppeal.isPendingApproval && (
                                    <Badge variant="warning">
                                      Appeal • Pending ({formatAppealRemainingLabel(subAppeal.remainingMs)})
                                    </Badge>
                                  )}
                                  {subAppeal.isAppealExpired && (
                                    <span className="text-[10px] font-semibold text-rose-600">
                                      Appeal Expired
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="whitespace-nowrap px-3.5 py-3 text-right">
                            <div className="flex justify-end gap-1.5">
                              <Button size="sm" variant="outline" onClick={() => openSingleAssignModal(sub)}>
                                {sub.assignedQcUid ? 'Reassign' : 'Assign'}
                              </Button>
                              <Button size="sm" variant="cta" onClick={() => openSegmentStudio(sub)}>
                                <Scissors className="h-3.5 w-3.5" /> Segment QC
                              </Button>
                              <Button size="sm" variant="primary" onClick={() => openQcReview(sub)}>
                                <Eye className="h-3.5 w-3.5" /> Quick Review
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
        )}
        {!loading && filteredSubmissions.length > QC_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5EAF0] pt-3 text-xs text-[#64748B]">
            <span>
              Showing <strong className="text-[#16324F]">{(qcPage - 1) * QC_PAGE_SIZE + 1}</strong>–
              <strong className="text-[#16324F]">
                {Math.min(qcPage * QC_PAGE_SIZE, filteredSubmissions.length)}
              </strong>{' '}
              of <strong className="text-[#16324F]">{filteredSubmissions.length}</strong> submissions
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={qcPage <= 1}
                onClick={() => setQcPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="font-semibold text-[#16324F]">
                Page {qcPage} / {Math.max(1, Math.ceil(filteredSubmissions.length / QC_PAGE_SIZE))}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={qcPage >= Math.ceil(filteredSubmissions.length / QC_PAGE_SIZE)}
                onClick={() =>
                  setQcPage((p) => Math.min(Math.ceil(filteredSubmissions.length / QC_PAGE_SIZE), p + 1))
                }
              >
                Next
              </Button>
            </div>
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
                <QcVideoPlayer
                  src={playbackState.url}
                  submissionKey={selectedSub.id}
                  onError={() =>
                    setPlaybackState((prev) => ({
                      ...prev,
                      url: '',
                      error:
                        'Your short-lived playback link expired or failed to stream. Click Retry Signed Playback Link to request a fresh signed URL.',
                    }))
                  }
                  onRefreshLink={() => loadPlaybackUrl(selectedSub.id)}
                />
              ) : (
                <>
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
                </>
              )}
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

            {(() => {
              const selectedAppeal = resolveTaskAppealState(selectedSub);
              if (!selectedAppeal.isPendingApproval && !selectedAppeal.isAppealExpired) return null;
              return (
                <div
                  className={`rounded-2xl border p-3.5 text-xs ${
                    selectedAppeal.isPendingApproval
                      ? 'border-amber-200 bg-amber-50/85 text-amber-950'
                      : 'border-rose-200 bg-rose-50/80 text-rose-900'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">
                      {selectedAppeal.isPendingApproval
                        ? 'Candidate Appeal Active — Pending Approval'
                        : 'Candidate Appeal Window Closed (Auto-Rejected)'}
                    </span>
                    <Badge variant={selectedAppeal.isPendingApproval ? 'warning' : 'danger'}>
                      {selectedAppeal.isPendingApproval
                        ? `${formatAppealRemainingLabel(selectedAppeal.remainingMs)} remaining`
                        : 'Appeal Expired'}
                    </Badge>
                  </div>
                  {selectedSub.appealReason && (
                    <p className="mt-1 text-[11px]">
                      <strong>Appeal Note:</strong> {selectedSub.appealReason}
                    </p>
                  )}
                </div>
              );
            })()}

            {selectedSub.qualityReport && (() => {
              const ratioPct = Math.max(
                0,
                Math.min(100, Math.round(Number(selectedSub.qualityReport.technicalQualityScore || 0)))
              );
              const qState = selectedSub.qualityReport.state || 'WARNING';
              const verdictLabel =
                qState === 'GOOD'
                  ? 'Good Quality Video'
                  : qState === 'POOR'
                    ? 'Poor Quality — Retake Recommended'
                    : 'Average Quality — Review Carefully';
              return (
                <div
                  data-testid="qc-only-quality-ratio"
                  className={`rounded-2xl border p-4 ${
                    qState === 'GOOD'
                      ? 'border-emerald-200 bg-emerald-50/60'
                      : qState === 'POOR'
                        ? 'border-rose-200 bg-rose-50/65'
                        : 'border-amber-200 bg-amber-50/65'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#16324F]">
                        Video Quality Ratio (QC Team Only — Hidden from Candidate)
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#475569]">
                        Profile:{' '}
                        <strong className="text-[#16324F]">
                          {selectedSub.qualityReport.profileLabel || selectedSub.qualityReport.profileId}
                        </strong>{' '}
                        • Suitability:{' '}
                        <strong className="text-[#16324F]">
                          {String(selectedSub.qualityReport.datasetSuitability || 'MANUAL_QC_REQUIRED').replace(
                            /_/g,
                            ' '
                          )}
                        </strong>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-lg font-extrabold text-[#16324F]">
                        {ratioPct}%
                      </span>
                      <Badge
                        variant={
                          qState === 'GOOD'
                            ? 'success'
                            : qState === 'POOR'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {verdictLabel}
                      </Badge>
                    </div>
                  </div>
                  <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-white/90">
                    <div
                      className={`h-full rounded-full transition-all ${
                        qState === 'GOOD'
                          ? 'bg-emerald-500'
                          : qState === 'POOR'
                            ? 'bg-rose-500'
                            : 'bg-amber-500'
                      }`}
                      style={{ width: `${ratioPct}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-[#64748B]">
                    <span>0% (Poor)</span>
                    <span>Quality Score: {ratioPct} / 100</span>
                    <span>100% (Excellent)</span>
                  </div>
                  {Array.isArray(selectedSub.qualityReport.reasons) && selectedSub.qualityReport.reasons.length > 0 && (
                    <ul className="mt-2.5 list-disc space-y-0.5 pl-4 text-[11px] text-[#334155]">
                      {selectedSub.qualityReport.reasons.map((reason, idx) => (
                        <li key={idx}>{reason}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })()}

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
          </div>
        )}
      </Modal>

      {/* ADVANCED 3-COLUMN SEGMENT VIDEO QC STUDIO */}
      <SegmentQcStudioModal
        isOpen={Boolean(segmentStudioSub)}
        onClose={() => setSegmentStudioSub(null)}
        submission={segmentStudioSub}
        project={
          segmentStudioSub
            ? (raw.projectsRaw || []).find((p) => p.id === segmentStudioSub.projectId) || null
            : null
        }
        playbackState={playbackState}
        onRefreshPlayback={() => segmentStudioSub && loadPlaybackUrl(segmentStudioSub.id)}
        qcHistory={segmentStudioSub ? historyBySubmission.get(segmentStudioSub.id) || [] : []}
        onFinalized={(res) => {
          const payText = res?.payment?.credited
            ? ` • Credited ₹${Number(res.payment.payableAmountInr || 0).toFixed(2)} (${Number(
                res.totals?.approvedHours || 0
              ).toFixed(3)} approved hr) to wallet`
            : '';
          onNotify?.({
            type: 'success',
            text: `Segment QC finalized: ${res?.qcResult?.qcStatus || 'COMPLETED'} (${res?.totals?.approvedPct || 0}% approved)${payText}.`,
          });
        }}
      />

      {/* CONFIGURABLE QC REJECTION REASONS MANAGER MODAL */}
      <Modal
        isOpen={reasonsModalOpen}
        onClose={() => !savingReasons && setReasonsModalOpen(false)}
        title="Configure QC Rejection Reasons"
        subtitle="Add, activate, or deactivate rejection reasons available in the Segment QC Studio."
        size="md"
      >
        <div className="space-y-3 text-xs">
          <div className="flex gap-2">
            <input
              type="text"
              value={newReasonLabel}
              onChange={(e) => setNewReasonLabel(e.target.value)}
              placeholder="Add new rejection reason (e.g., Obstruction in Frame)..."
              className="flex-1 rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
            />
            <Button
              size="sm"
              variant="cta"
              disabled={savingReasons || newReasonLabel.trim().length < 2}
              onClick={() => {
                const next = [
                  ...reasonsList,
                  {
                    id: `rej_${Date.now().toString(36)}`,
                    label: newReasonLabel.trim(),
                    active: true,
                    projectId: '',
                  },
                ];
                setNewReasonLabel('');
                handleSaveRejectionReasons(next);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          </div>
          <div className="max-h-72 divide-y divide-[#E5EAF0] overflow-y-auto rounded-xl border border-[#E5EAF0]">
            {reasonsList.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 bg-white px-3 py-2">
                <span className={`font-semibold ${r.active === false ? 'line-through text-[#94A3B8]' : 'text-[#16324F]'}`}>
                  {r.label}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={savingReasons}
                  onClick={() => {
                    const next = reasonsList.map((item) =>
                      item.id === r.id ? { ...item, active: item.active === false } : item
                    );
                    handleSaveRejectionReasons(next);
                  }}
                >
                  {r.active === false ? 'Activate' : 'Deactivate'}
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      {/* BULK ASSIGNMENT / REASSIGNMENT / AUTO-ASSIGN MODAL */}
      <Modal
        isOpen={bulkModal.open}
        onClose={() => !bulkBusy && setBulkModal({ open: false, mode: 'assign' })}
        title={
          bulkModal.mode === 'auto'
            ? `Auto-Assign ${selectedSubmissions.length} Selected Video(s)`
            : bulkModal.mode === 'reassign'
              ? `Bulk Reassign ${selectedSubmissions.length} Selected Video(s)`
              : `Bulk Assign ${selectedSubmissions.length} Selected Video(s)`
        }
        subtitle="Changing QC reviewer assignments never alters the candidate's submission QC status."
        size="md"
      >
        <form onSubmit={handleExecuteBulk} className="space-y-4 text-xs">
          <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/55 p-3">
            <strong>{selectedSubmissions.length}</strong> submission(s) selected.{' '}
            {bulkModal.mode === 'auto'
              ? 'Each video will be routed to the lowest-workload active QC staff below capacity using round-robin and skill matching.'
              : 'Choose an active QC reviewer below and confirm execution.'}
          </div>

          {bulkModal.mode !== 'auto' && (
            <div className="space-y-2">
              <FormSelect
                label="Select Available QC Staff Reviewer *"
                value={bulkReviewerUid}
                onChange={(e) => setBulkReviewerUid(e.target.value)}
                options={[
                  { value: '', label: 'Select a QC reviewer...' },
                  ...eligibleReviewers.map((r) => ({
                    value: r.uid,
                    label: `${r.fullName} — Active Load: ${r.currentWorkload}/${r.maxActiveWorkload}${
                      r.qcSkills.length ? ` (${r.qcSkills.join(', ')})` : ''
                    }`,
                  })),
                ]}
                required
              />
            </div>
          )}

          <FormSelect
            label="Review Priority"
            value={bulkPriority}
            onChange={(e) => setBulkPriority(e.target.value)}
            options={QC_PRIORITIES.map((p) => ({ value: p, label: p }))}
          />

          <FormTextarea
            label={bulkModal.mode === 'reassign' ? 'Reassignment Reason (Required) *' : 'Assignment Note (Optional)'}
            rows={2}
            value={bulkReason}
            onChange={(e) => setBulkReason(e.target.value)}
            placeholder="Reason for assigning or reassigning these submissions..."
            required={bulkModal.mode === 'reassign'}
          />

          <FormCheckbox
            id="bulk-confirm-active-reassign"
            checked={bulkConfirmActive}
            onChange={(e) => setBulkConfirmActive(e.target.checked)}
            label="Confirm reassignment for any selected submissions currently In Review"
          />

          {bulkResult && (
            <div
              className={`rounded-xl border p-3 ${
                bulkResult.failedCount === 0
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-amber-200 bg-amber-50 text-amber-950'
              }`}
            >
              <div className="font-bold">
                Result: {bulkResult.succeededCount} succeeded • {bulkResult.failedCount} failed (out of {bulkResult.totalRequested})
              </div>
              {bulkResult.results?.some((r) => !r.ok) && (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px]">
                  {bulkResult.results
                    .filter((r) => !r.ok)
                    .slice(0, 8)
                    .map((r, i) => (
                      <li key={i}>
                        <code>{r.submissionId}</code>: {r.message}
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#E5EAF0] pt-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={bulkBusy}
              onClick={() => setBulkModal({ open: false, mode: 'assign' })}
            >
              Close
            </Button>
            <Button type="submit" size="sm" variant="cta" disabled={bulkBusy || selectedSubmissions.length === 0}>
              {bulkBusy ? 'Processing...' : 'Confirm Bulk Action'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* SINGLE MANUAL ASSIGN / REASSIGN + IMMUTABLE ASSIGNMENT HISTORY MODAL */}
      <Modal
        isOpen={Boolean(assignModalSub)}
        onClose={() => !singleBusy && setAssignModalSub(null)}
        title={assignModalSub ? `${assignModalSub.assignedQcUid ? 'Reassign' : 'Assign'} QC Reviewer` : ''}
        subtitle={assignModalSub ? `${assignModalSub.taskTitle} • ${assignModalSub.candidateName || assignModalSub.candidateUid}` : ''}
        size="md"
      >
        {assignModalSub && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
              <div>
                <span className="text-[#64748B]">Current Reviewer</span>
                <strong className="block text-[#16324F]">
                  {assignModalSub.assignedQcName || assignModalSub.assignedQcEmail || 'Unassigned'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Assignment Date</span>
                <strong className="block text-[#16324F]">
                  {assignModalSub.assignedQcAt ? formatIsoDisplay(assignModalSub.assignedQcAt) : 'Not assigned yet'}
                </strong>
              </div>
            </div>

            <form onSubmit={handleSingleAssignSubmit} className="space-y-3">
              <FormSelect
                label="QC Reviewer *"
                value={singleReviewerUid}
                onChange={(e) => setSingleReviewerUid(e.target.value)}
                options={[
                  { value: '', label: 'Select active QC staff...' },
                  ...eligibleReviewers.map((r) => ({
                    value: r.uid,
                    label: `${r.fullName} (Load ${r.currentWorkload}/${r.maxActiveWorkload})`,
                  })),
                ]}
                required
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormSelect
                  label="Priority"
                  value={singlePriority}
                  onChange={(e) => setSinglePriority(e.target.value)}
                  options={QC_PRIORITIES.map((p) => ({ value: p, label: p }))}
                />
                <FormInput
                  label="Review Deadline (Optional)"
                  type="date"
                  value={singleDeadline}
                  onChange={(e) => setSingleDeadline(e.target.value)}
                />
              </div>

              <FormTextarea
                label={assignModalSub.assignedQcUid ? 'Reassignment Reason (Required) *' : 'Assignment Note (Optional)'}
                rows={2}
                value={singleReason}
                onChange={(e) => setSingleReason(e.target.value)}
                placeholder="Explain why this video is being assigned or reassigned..."
                required={Boolean(assignModalSub.assignedQcUid)}
              />

              {normalizeQcAssignmentStatus(assignModalSub) === QC_ASSIGNMENT_STATUSES.IN_REVIEW && (
                <FormCheckbox
                  id="single-confirm-active-reassign"
                  checked={singleConfirmActive}
                  onChange={(e) => setSingleConfirmActive(e.target.checked)}
                  label="Confirm reassigning this actively In Review submission"
                />
              )}

              {singleError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-rose-800">
                  {singleError}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" disabled={singleBusy} onClick={() => setAssignModalSub(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" variant="cta" disabled={singleBusy}>
                  {singleBusy ? 'Saving...' : assignModalSub.assignedQcUid ? 'Confirm Reassignment' : 'Confirm Assignment'}
                </Button>
              </div>
            </form>

            {/* Immutable Assignment History */}
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
              <div className="font-bold text-[#16324F]">
                Assignment Audit History ({(assignHistoryBySubmission.get(assignModalSub.id) || []).length})
              </div>
              {(assignHistoryBySubmission.get(assignModalSub.id) || []).length === 0 ? (
                <p className="mt-1.5 text-[11px] text-[#64748B]">No assignment changes recorded yet.</p>
              ) : (
                <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                  {(assignHistoryBySubmission.get(assignModalSub.id) || []).map((h) => (
                    <div key={h.id} className="rounded-lg border border-[#E5EAF0] bg-white p-2 text-[11px]">
                      <div className="flex justify-between gap-2 font-semibold text-[#16324F]">
                        <span>{h.action}</span>
                        <span className="text-[10px] text-[#64748B]">{formatIsoDisplay(h.createdAtIso)}</span>
                      </div>
                      <div className="text-[#475569]">
                        {h.previousReviewerName || 'Unassigned'} → <strong>{h.newReviewerName || 'Unassigned'}</strong>
                      </div>
                      {h.reason && <div className="text-[10px] text-[#64748B]">Reason: {h.reason}</div>}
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
