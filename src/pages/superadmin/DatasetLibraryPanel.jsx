import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  Filter,
  FolderArchive,
  HardDrive,
  Info,
  Loader2,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Video,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import QcVideoPlayer from '../../components/video/QcVideoPlayer';
import { db } from '../../lib/firebase';
import {
  OWNERSHIP_TYPE_META,
  PROJECT_OWNERSHIP_TYPES,
  resolveProjectOwnershipType,
} from '../../services/datasetProjectsService';
import { formatFileSize, formatRecordingDuration } from '../../services/videoRecordingEngine';
import { createBackblazeB2StorageAdapter } from '../../services/videoStorageAdapter';
import { QC_STATUS_META, fetchAuthorizedPlaybackUrl } from '../../services/videoQcService';
import {
  DATASET_LIBRARY_PAGE_SIZES,
  DURATION_FILTER_OPTIONS,
  buildDatasetMetadataCsv,
  buildDatasetMetadataXlsx,
  computeDatasetLibrarySummary,
  fetchDatasetLibraryPage,
  filterDatasetLibraryRecords,
  logDatasetLibraryAudit,
  requestApprovedVideoDownload,
  requestBulkApprovedVideoExports,
} from '../../services/datasetLibraryService';

function formatIsoDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function triggerBrowserBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DatasetLibraryPanel({ onNotify, onOpenQcPanel }) {
  const storageAdapter = useMemo(() => createBackblazeB2StorageAdapter(), []);
  const [workerHealth, setWorkerHealth] = useState({ checked: false, configured: false, message: '' });

  // Reference metadata for project/task filter dropdowns (bounded lightweight fetch)
  const [projects, setProjects] = useState([]);
  const [tasks, setTasks] = useState([]);

  // Filters (default strictly APPROVED)
  const [ownershipType, setOwnershipType] = useState('ALL'); // ALL | FUTUREZAR_OWNED_DATASET | CLIENT_PROJECT
  const [qcStatus, setQcStatus] = useState('APPROVED');
  const [clientProjectId, setClientProjectId] = useState('ALL');
  const [datasetProjectId, setDatasetProjectId] = useState('ALL');
  const [taskId, setTaskId] = useState('ALL');
  const [language, setLanguage] = useState('ALL');
  const [candidateInput, setCandidateInput] = useState('');
  const [debouncedCandidate, setDebouncedCandidate] = useState('');
  const [approvalDateFrom, setApprovalDateFrom] = useState('');
  const [approvalDateTo, setApprovalDateTo] = useState('');
  const [submissionDate, setSubmissionDate] = useState('');
  const [durationBucket, setDurationBucket] = useState('ALL');

  // Cursor-based Pagination state (NEVER fetches full collection into memory)
  const [pageSize, setPageSize] = useState(25);
  const [pageIndex, setPageIndex] = useState(0);
  const [cursorStack, setCursorStack] = useState([null]); // cursorStack[pageIndex] = startAfter doc
  const [nextCursor, setNextCursor] = useState(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [pageItems, setPageItems] = useState([]);
  const [loadingPage, setLoadingPage] = useState(true);
  const [pageError, setPageError] = useState('');

  // Strict single-ownership selection map: Map<submissionId, submissionObj>
  const [selectedMap, setSelectedMap] = useState(() => new Map());
  const [selectedOwnershipLock, setSelectedOwnershipLock] = useState(null);

  // Modals & Action States
  const [previewSub, setPreviewSub] = useState(null);
  const [playbackState, setPlaybackState] = useState({ loading: false, url: '', expiresAtIso: '', error: '' });
  const [detailSub, setDetailSub] = useState(null);
  const [downloadingId, setDownloadingId] = useState('');

  // Bulk Export Review Modal
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [bulkVideoResult, setBulkVideoResult] = useState(null);
  const [exportError, setExportError] = useState('');

  const accessLoggedRef = useRef(false);

  // Debounce candidate search (300ms)
  useEffect(() => {
    const t = setTimeout(() => setDebouncedCandidate(candidateInput.trim()), 300);
    return () => clearTimeout(t);
  }, [candidateInput]);

  // Check Worker readiness + log library access once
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

    if (!accessLoggedRef.current) {
      accessLoggedRef.current = true;
      logDatasetLibraryAudit({
        action: 'DATASET_LIBRARY_ACCESS',
        ownershipType: 'ALL',
        selectedSubmissionIds: [],
        status: 'SUCCESS',
        summary: 'Super Admin opened Dataset Library.',
      }).catch(() => {});
    }

    return () => {
      mounted = false;
    };
  }, [storageAdapter]);

  // Load bounded project/task reference lists for dropdown filters
  useEffect(() => {
    if (!db) return undefined;
    let active = true;
    Promise.all([
      getDocs(query(collection(db, 'dataset_projects'), limit(200))).catch(() => ({ docs: [] })),
      getDocs(query(collection(db, 'dataset_tasks'), limit(300))).catch(() => ({ docs: [] })),
    ]).then(([projSnap, taskSnap]) => {
      if (!active) return;
      setProjects(projSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setTasks(taskSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => {
      active = false;
    };
  }, []);

  // Derive active server projectId filter when single project selected
  const activeServerProjectId =
    clientProjectId !== 'ALL'
      ? clientProjectId
      : datasetProjectId !== 'ALL'
        ? datasetProjectId
        : 'ALL';

  // Fetch paginated slice from Firestore
  const loadPage = useCallback(
    async (targetPageIdx, stackOverride = null) => {
      setLoadingPage(true);
      setPageError('');
      try {
        const activeStack = stackOverride || cursorStack;
        const cursorDoc = activeStack[targetPageIdx] || null;
        const res = await fetchDatasetLibraryPage({
          pageSize,
          cursorDoc,
          qcStatus,
          ownershipType,
          projectId: activeServerProjectId,
        });
        setPageItems(res.items);
        setNextCursor(res.nextCursor);
        setHasNextPage(res.hasNextPage);
        setPageIndex(targetPageIdx);
      } catch (err) {
        setPageItems([]);
        setHasNextPage(false);
        setPageError(
          err?.code === 'permission-denied'
            ? 'Super Admin authentication is required to query the Dataset Library.'
            : err?.message || 'Unable to load Dataset Library page.'
        );
      } finally {
        setLoadingPage(false);
      }
    },
    [cursorStack, pageSize, qcStatus, ownershipType, activeServerProjectId]
  );

  // Reset pagination whenever server-side query dimensions change
  useEffect(() => {
    const freshStack = [null];
    setCursorStack(freshStack);
    setNextCursor(null);
    setHasNextPage(false);
    loadPage(0, freshStack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize, qcStatus, ownershipType, activeServerProjectId]);

  const handleOwnershipChange = (nextOw) => {
    setOwnershipType(nextOw);
    if (nextOw === 'FUTUREZAR_OWNED_DATASET') setClientProjectId('ALL');
    if (nextOw === 'CLIENT_PROJECT') setDatasetProjectId('ALL');
    // Strict ownership separation: clear selection if incompatible with new ownership filter
    if (nextOw !== 'ALL' && selectedOwnershipLock && selectedOwnershipLock !== nextOw) {
      setSelectedMap(new Map());
      setSelectedOwnershipLock(null);
    }
  };

  const handleNextPage = () => {
    if (!hasNextPage || !nextCursor || loadingPage) return;
    const nextIdx = pageIndex + 1;
    const updatedStack = [...cursorStack.slice(0, nextIdx), nextCursor];
    setCursorStack(updatedStack);
    loadPage(nextIdx, updatedStack);
  };

  const handlePrevPage = () => {
    if (pageIndex <= 0 || loadingPage) return;
    loadPage(pageIndex - 1);
  };

  const clientProjects = useMemo(
    () => projects.filter((p) => resolveProjectOwnershipType(p) === 'CLIENT_PROJECT'),
    [projects]
  );
  const futurezarProjects = useMemo(
    () => projects.filter((p) => resolveProjectOwnershipType(p) === 'FUTUREZAR_OWNED_DATASET'),
    [projects]
  );

  const filteredTasksDropdown = useMemo(() => {
    if (activeServerProjectId !== 'ALL') {
      return tasks.filter((t) => t.projectId === activeServerProjectId);
    }
    if (ownershipType !== 'ALL') {
      return tasks.filter((t) => resolveProjectOwnershipType(t) === ownershipType);
    }
    return tasks;
  }, [tasks, activeServerProjectId, ownershipType]);

  const availableLanguages = useMemo(() => {
    const set = new Set();
    for (const item of pageItems) {
      if (item.language) set.add(item.language);
    }
    return Array.from(set).sort();
  }, [pageItems]);

  // Apply fine-grained client filters without ever bypassing ownershipType or qcStatus
  const filteredItems = useMemo(
    () =>
      filterDatasetLibraryRecords(pageItems, {
        ownershipType,
        qcStatus,
        clientProjectId,
        datasetProjectId,
        taskId,
        language,
        candidate: debouncedCandidate,
        approvalDateFrom,
        approvalDateTo,
        submissionDate,
        durationBucket,
      }),
    [
      pageItems,
      ownershipType,
      qcStatus,
      clientProjectId,
      datasetProjectId,
      taskId,
      language,
      debouncedCandidate,
      approvalDateFrom,
      approvalDateTo,
      submissionDate,
      durationBucket,
    ]
  );

  const summary = useMemo(() => computeDatasetLibrarySummary(filteredItems), [filteredItems]);

  const selectedList = useMemo(() => Array.from(selectedMap.values()), [selectedMap]);

  // Selection handlers (Approved-only + strict single-ownership lock!)
  const toggleSelectItem = (item) => {
    if (item.qcStatus !== 'APPROVED') return;
    const itemOw = resolveProjectOwnershipType(item);

    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
        if (next.size === 0) setSelectedOwnershipLock(null);
        return next;
      }
      if (selectedOwnershipLock && selectedOwnershipLock !== itemOw) {
        onNotify?.({
          type: 'error',
          text: `Ownership separation enforced: clear your ${OWNERSHIP_TYPE_META[selectedOwnershipLock]?.shortLabel} selection before selecting ${OWNERSHIP_TYPE_META[itemOw]?.shortLabel} videos.`,
        });
        return prev;
      }
      next.set(item.id, item);
      setSelectedOwnershipLock(itemOw);
      return next;
    });
  };

  const handleSelectAllFilteredApproved = () => {
    const approvedFiltered = filteredItems.filter((i) => i.qcStatus === 'APPROVED');
    if (approvedFiltered.length === 0) return;

    const targetOw =
      ownershipType !== 'ALL'
        ? ownershipType
        : selectedOwnershipLock || resolveProjectOwnershipType(approvedFiltered[0]);

    const matching = approvedFiltered.filter((i) => resolveProjectOwnershipType(i) === targetOw);
    const skippedCount = approvedFiltered.length - matching.length;

    setSelectedMap((prev) => {
      const next = new Map(prev);
      for (const item of matching) next.set(item.id, item);
      return next;
    });
    setSelectedOwnershipLock(targetOw);

    if (skippedCount > 0) {
      onNotify?.({
        type: 'info',
        text: `Selected ${matching.length} ${OWNERSHIP_TYPE_META[targetOw]?.shortLabel} video(s). ${skippedCount} video(s) from the other ownership category were excluded to preserve strict ownership separation.`,
      });
    }
  };

  const handleRemoveSelected = (id) => {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      next.delete(id);
      if (next.size === 0) setSelectedOwnershipLock(null);
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedMap(new Map());
    setSelectedOwnershipLock(null);
    setBulkVideoResult(null);
    setExportError('');
  };

  // Preview via existing Cloudflare Worker playback endpoint
  const loadSignedPreview = async (sub) => {
    setPlaybackState({ loading: true, url: '', expiresAtIso: '', error: '' });
    const res = await fetchAuthorizedPlaybackUrl(sub.id, { storageAdapter });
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
        error: res?.message || 'Short-lived signed playback URL unavailable.',
      });
    }
  };

  const openPreview = (sub) => {
    setPreviewSub(sub);
    loadSignedPreview(sub);
  };

  // Individual secure approved video download via Worker GET /api/b2-download/:id
  const handleDownloadSingle = async (sub) => {
    if (sub.qcStatus !== 'APPROVED') {
      onNotify?.({ type: 'error', text: 'Only QC-approved videos may be downloaded.' });
      return;
    }
    setDownloadingId(sub.id);
    try {
      const res = await requestApprovedVideoDownload(sub, { storageAdapter });
      if (res?.ok && res.downloadUrl) {
        window.open(res.downloadUrl, '_blank', 'noopener,noreferrer');
        onNotify?.({
          type: 'success',
          text: `Authorized short-lived download link opened for "${sub.taskTitle || sub.id}" (expires in ${res.expiresInSeconds || 180}s).`,
        });
      } else {
        onNotify?.({
          type: 'error',
          text: res?.message || 'Secure download unavailable. Verify Cloudflare Worker and Backblaze B2 setup.',
        });
      }
    } finally {
      setDownloadingId('');
    }
  };

  // Metadata Export: CSV
  const handleExportCsv = async () => {
    setExportError('');
    const targetOw = selectedOwnershipLock || (ownershipType !== 'ALL' ? ownershipType : null);
    if (!targetOw) {
      setExportError('Select a single ownership type (CLIENT_PROJECT or FUTUREZAR_OWNED_DATASET) before exporting.');
      return;
    }

    try {
      const csv = buildDatasetMetadataCsv(selectedList, { expectedOwnershipType: targetOw });
      const dateStamp = new Date().toISOString().slice(0, 10);
      const filename = `futurezar-${targetOw.toLowerCase()}-metadata-${dateStamp}.csv`;
      triggerBrowserBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);

      await logDatasetLibraryAudit({
        action: 'DATASET_METADATA_EXPORT_CSV',
        ownershipType: targetOw,
        selectedSubmissionIds: selectedList.map((s) => s.id),
        status: 'SUCCESS',
        summary: `Exported ${selectedList.length} approved ${targetOw} video metadata records as CSV.`,
      });

      onNotify?.({ type: 'success', text: `Exported ${selectedList.length} approved records to ${filename}.` });
    } catch (err) {
      setExportError(err?.message || 'Unable to generate CSV export.');
      await logDatasetLibraryAudit({
        action: 'DATASET_METADATA_EXPORT_CSV',
        ownershipType: targetOw || 'UNKNOWN',
        selectedSubmissionIds: selectedList.map((s) => s.id),
        status: 'FAILED',
        summary: err?.message || 'CSV export failed.',
      });
    }
  };

  // Metadata Export: Real Excel XLSX
  const handleExportXlsx = async () => {
    setExportError('');
    const targetOw = selectedOwnershipLock || (ownershipType !== 'ALL' ? ownershipType : null);
    if (!targetOw) {
      setExportError('Select a single ownership type (CLIENT_PROJECT or FUTUREZAR_OWNED_DATASET) before exporting.');
      return;
    }

    try {
      const { buffer, rowCount } = buildDatasetMetadataXlsx(selectedList, { expectedOwnershipType: targetOw });
      const dateStamp = new Date().toISOString().slice(0, 10);
      const filename = `futurezar-${targetOw.toLowerCase()}-metadata-${dateStamp}.xlsx`;
      triggerBrowserBlobDownload(
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        filename
      );

      await logDatasetLibraryAudit({
        action: 'DATASET_METADATA_EXPORT_XLSX',
        ownershipType: targetOw,
        selectedSubmissionIds: selectedList.map((s) => s.id),
        status: 'SUCCESS',
        summary: `Exported ${rowCount} approved ${targetOw} video metadata records as Excel XLSX.`,
      });

      onNotify?.({ type: 'success', text: `Exported ${rowCount} approved records to ${filename}.` });
    } catch (err) {
      setExportError(err?.message || 'Unable to generate XLSX export.');
      await logDatasetLibraryAudit({
        action: 'DATASET_METADATA_EXPORT_XLSX',
        ownershipType: targetOw || 'UNKNOWN',
        selectedSubmissionIds: selectedList.map((s) => s.id),
        status: 'FAILED',
        summary: err?.message || 'XLSX export failed.',
      });
    }
  };

  // Bulk Video Export: Controlled short-lived signed download list via Worker
  const handleRequestBulkVideoLinks = async () => {
    setExportError('');
    setBulkVideoResult(null);
    const targetOw = selectedOwnershipLock || (ownershipType !== 'ALL' ? ownershipType : null);
    if (!targetOw) {
      setExportError('Select a single ownership category before requesting bulk video downloads.');
      return;
    }

    setExportBusy(true);
    try {
      const res = await requestBulkApprovedVideoExports(selectedList, {
        expectedOwnershipType: targetOw,
        storageAdapter,
      });
      if (!res?.ok) {
        setExportError(
          res?.message || 'Unable to generate signed bulk download links. Verify Cloudflare Worker and Backblaze B2 setup.'
        );
      } else {
        setBulkVideoResult(res);
      }
    } finally {
      setExportBusy(false);
    }
  };

  const resetFilters = () => {
    setOwnershipType('ALL');
    setQcStatus('APPROVED');
    setClientProjectId('ALL');
    setDatasetProjectId('ALL');
    setTaskId('ALL');
    setLanguage('ALL');
    setCandidateInput('');
    setDebouncedCandidate('');
    setApprovalDateFrom('');
    setApprovalDateTo('');
    setSubmissionDate('');
    setDurationBucket('ALL');
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
                <FolderArchive className="h-3.5 w-3.5 text-[#38BDF8]" /> Part 1 • Super Admin Dataset Library
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  workerHealth.configured
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                }`}
              >
                {workerHealth.configured ? (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" /> Worker &amp; B2 Export Ready
                  </>
                ) : (
                  <>
                    <CloudOff className="h-3.5 w-3.5" /> B2 Downloads Pending Worker Setup
                  </>
                )}
              </span>
            </div>
            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              Dataset Library &amp; Export
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
              Browse, filter, preview, and export QC-approved video datasets with strict separation between{' '}
              <strong>Client Projects</strong> and <strong>FutureZar Owned Datasets</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenQcPanel && (
              <Button size="sm" variant="outlineLight" onClick={onOpenQcPanel}>
                <Video className="h-3.5 w-3.5" /> Open Video QC Review
              </Button>
            )}
            <Button
              size="sm"
              variant="cta"
              disabled={selectedList.length === 0}
              onClick={() => {
                setExportError('');
                setBulkVideoResult(null);
                setExportModalOpen(true);
              }}
            >
              <Download className="h-3.5 w-3.5" /> Export Selected ({selectedList.length})
            </Button>
          </div>
        </div>
      </div>

      {/* Ownership Category Switcher — Strict Separation */}
      <div className="fz-glass-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'ALL', label: 'All Approved Datasets' },
            { id: 'FUTUREZAR_OWNED_DATASET', label: 'FutureZar Owned Dataset' },
            { id: 'CLIENT_PROJECT', label: 'Client Projects' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleOwnershipChange(tab.id)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                ownershipType === tab.id
                  ? tab.id === 'CLIENT_PROJECT'
                    ? 'bg-[#FF8A35] text-white'
                    : 'bg-[#159BD7] text-white'
                  : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F] hover:border-[#159BD7]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] font-medium text-[#64748B]">
          Strict separation: exports never mix <strong className="text-[#16324F]">CLIENT_PROJECT</strong> and{' '}
          <strong className="text-[#16324F]">FUTUREZAR_OWNED_DATASET</strong>.
        </span>
      </div>

      {/* 5 Summary Cards (Honest values only — never fabricated) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <KpiCard
          label="Approved Videos"
          value={String(summary.totalApprovedVideos)}
          subtitle="Current filtered page"
          tone="navy"
          icon={CheckCircle2}
        />
        <KpiCard
          label="Client Project"
          value={String(summary.clientProjectVideos)}
          subtitle="Client-owned datasets"
          tone="orange"
          icon={Database}
        />
        <KpiCard
          label="FutureZar Owned"
          value={String(summary.futurezarOwnedVideos)}
          subtitle="FutureZar-owned datasets"
          tone="sky"
          icon={FolderArchive}
        />
        <KpiCard
          label="Approved Duration"
          value={formatRecordingDuration(summary.totalApprovedDurationSec)}
          subtitle="Verified duration"
          tone="sky"
          icon={Clock}
        />
        <KpiCard
          label="Storage Size"
          value={summary.hasReliableStorage ? formatFileSize(summary.totalStorageBytes) : 'Unavailable'}
          subtitle={
            summary.hasReliableStorage
              ? `${summary.reliableStorageCount} verified file(s)`
              : 'No verified file sizes'
          }
          tone="navy"
          icon={HardDrive}
        />
      </div>

      {/* Non-Approved Read-Only Notice */}
      {qcStatus !== 'APPROVED' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Viewing non-approved QC records (<strong>{QC_STATUS_META[qcStatus]?.label || qcStatus}</strong>) in read-only inspection mode. Downloads and dataset exports remain strictly locked to <strong>Approved</strong> videos.
            </span>
          </div>
          <Button size="sm" variant="primary" onClick={() => setQcStatus('APPROVED')}>
            Return to Approved Only
          </Button>
        </div>
      )}

      {/* Search & Filters + Paginated Library Table */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[#16324F]">
            <Filter className="h-4 w-4 text-[#159BD7]" /> Dataset Library Search &amp; Filters
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleSelectAllFilteredApproved}>
              Select Page Approved
            </Button>
            {selectedList.length > 0 && (
              <Button size="sm" variant="outline" onClick={handleClearSelection}>
                Clear Selected ({selectedList.length})
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={resetFilters}>
              Reset Filters
            </Button>
            <Button size="sm" variant="outline" onClick={() => loadPage(pageIndex)}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>
        </div>

        {/* Filter Controls Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <select
            aria-label="Filter by Ownership Type"
            value={ownershipType}
            onChange={(e) => handleOwnershipChange(e.target.value)}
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
            aria-label="Filter by Client Project"
            value={clientProjectId}
            disabled={ownershipType === 'FUTUREZAR_OWNED_DATASET'}
            onChange={(e) => {
              setClientProjectId(e.target.value);
              if (e.target.value !== 'ALL') {
                setDatasetProjectId('ALL');
                handleOwnershipChange('CLIENT_PROJECT');
              }
            }}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] disabled:bg-slate-50 disabled:text-slate-400"
          >
            <option value="ALL">All Client Projects</option>
            {clientProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by FutureZar Dataset Project"
            value={datasetProjectId}
            disabled={ownershipType === 'CLIENT_PROJECT'}
            onChange={(e) => {
              setDatasetProjectId(e.target.value);
              if (e.target.value !== 'ALL') {
                setClientProjectId('ALL');
                handleOwnershipChange('FUTUREZAR_OWNED_DATASET');
              }
            }}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] disabled:bg-slate-50 disabled:text-slate-400"
          >
            <option value="ALL">All FutureZar Dataset Projects</option>
            {futurezarProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Task"
            value={taskId}
            onChange={(e) => setTaskId(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Tasks</option>
            {filteredTasksDropdown.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Languages</option>
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              aria-label="Search Candidate"
              value={candidateInput}
              onChange={(e) => setCandidateInput(e.target.value)}
              placeholder="Search candidate, ID, submission..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
            />
          </div>

          <select
            aria-label="Filter by Video Duration"
            value={durationBucket}
            onChange={(e) => setDurationBucket(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            {DURATION_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by QC Status"
            value={qcStatus}
            onChange={(e) => setQcStatus(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="APPROVED">QC Status: Approved (Default)</option>
            <option value="PENDING_QC">Inspect: Pending QC (No Export)</option>
            <option value="REVISION_REQUESTED">Inspect: Revision Requested (No Export)</option>
            <option value="REJECTED">Inspect: Rejected (No Export)</option>
          </select>

          <div className="flex items-center gap-2">
            <label className="shrink-0 text-[11px] font-semibold text-[#64748B]">Approved From</label>
            <input
              type="date"
              aria-label="Approval Date From"
              value={approvalDateFrom}
              onChange={(e) => setApprovalDateFrom(e.target.value)}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-2 text-xs text-[#16324F]"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="shrink-0 text-[11px] font-semibold text-[#64748B]">Approved To</label>
            <input
              type="date"
              aria-label="Approval Date To"
              value={approvalDateTo}
              onChange={(e) => setApprovalDateTo(e.target.value)}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-2 text-xs text-[#16324F]"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="shrink-0 text-[11px] font-semibold text-[#64748B]">Submitted</label>
            <input
              type="date"
              aria-label="Submission Date"
              value={submissionDate}
              onChange={(e) => setSubmissionDate(e.target.value)}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-2 text-xs text-[#16324F]"
            />
          </div>

          <div className="flex items-center gap-2">
            <label className="shrink-0 text-[11px] font-semibold text-[#64748B]">Page Size</label>
            <select
              aria-label="Page Size"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
            >
              {DATASET_LIBRARY_PAGE_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz} per page
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Selection Tray */}
        {selectedList.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF]/70 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={selectedOwnershipLock === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                {OWNERSHIP_TYPE_META[selectedOwnershipLock]?.label || selectedOwnershipLock}
              </Badge>
              <span className="font-bold text-[#16324F]">
                {selectedList.length} approved video(s) selected for export
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="cta"
                onClick={() => {
                  setExportError('');
                  setBulkVideoResult(null);
                  setExportModalOpen(true);
                }}
              >
                <Download className="h-3.5 w-3.5" /> Review &amp; Export
              </Button>
              <Button size="sm" variant="outline" onClick={handleClearSelection}>
                Clear
              </Button>
            </div>
          </div>
        )}

        {/* Loading / Error / Table */}
        {loadingPage ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs font-semibold text-[#64748B]">
            <Loader2 className="h-5 w-5 animate-spin text-[#159BD7]" />
            <span>Loading paginated Dataset Library page...</span>
          </div>
        ) : pageError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-xs text-rose-800">
            <AlertCircle className="mx-auto h-6 w-6 text-rose-600" />
            <p className="mt-2 font-bold">{pageError}</p>
            <div className="mt-3">
              <Button size="sm" variant="primary" onClick={() => loadPage(pageIndex)}>
                <RefreshCw className="h-3.5 w-3.5" /> Retry Query
              </Button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3 py-3">Select</th>
                  <th className="px-3 py-3">Preview / ID</th>
                  <th className="px-3 py-3">Ownership</th>
                  <th className="px-3 py-3">Project &amp; Task</th>
                  <th className="px-3 py-3">Candidate &amp; Lang</th>
                  <th className="px-3 py-3">Duration / Size</th>
                  <th className="px-3 py-3">Approval &amp; QC</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-sm text-[#64748B]">
                      No {qcStatus === 'APPROVED' ? 'approved dataset videos' : 'matching submissions'} found on this page.
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((item) => {
                    const isApproved = item.qcStatus === 'APPROVED';
                    const isChecked = selectedMap.has(item.id);
                    const meta = QC_STATUS_META[item.qcStatus] || QC_STATUS_META.PENDING_QC;
                    return (
                      <tr key={item.id} className={isChecked ? 'bg-[#EAF7FF]/45' : 'hover:bg-[#F8FAFC]'}>
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select submission ${item.id}`}
                            disabled={!isApproved}
                            checked={isChecked}
                            onChange={() => toggleSelectItem(item)}
                            className="h-4 w-4 rounded border-[#CBD5E1] text-[#159BD7] focus:ring-[#159BD7] disabled:cursor-not-allowed disabled:opacity-40"
                          />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => openPreview(item)}
                              title="Preview video via short-lived signed URL"
                              className="flex h-10 w-14 shrink-0 items-center justify-center rounded-xl bg-[#16324F] text-[#38BDF8] transition hover:bg-[#159BD7] hover:text-white"
                            >
                              <PlayCircle className="h-5 w-5" />
                            </button>
                            <div className="min-w-0">
                              <div className="truncate font-mono text-[11px] font-bold text-[#16324F]">
                                {item.id}
                              </div>
                              <div className="text-[10px] text-[#64748B]">
                                {item.width && item.height
                                  ? `${item.width}×${item.height}`
                                  : item.fileExtension?.toUpperCase() || 'VIDEO'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3">
                          <Badge variant={item.ownershipType === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                            {OWNERSHIP_TYPE_META[item.ownershipType]?.shortLabel || item.ownershipType}
                          </Badge>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-bold text-[#16324F]">{item.projectName || '—'}</div>
                          <div className="text-[11px] text-[#64748B]">{item.taskTitle || '—'}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-[#16324F]">{item.candidateName || 'Candidate'}</div>
                          <div className="text-[11px] text-[#64748B]">
                            {item.candidateId || item.candidateUid} • {item.language || 'English'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-[11px] text-[#475569]">
                          <div className="font-semibold text-[#16324F]">
                            {formatRecordingDuration(item.durationSec)}
                          </div>
                          <div>{item.fileSizeBytes ? formatFileSize(item.fileSizeBytes) : 'Unavailable'}</div>
                        </td>
                        <td className="px-3 py-3">
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <div className="mt-1 text-[11px] text-[#64748B]">
                            {formatIsoDate(item.approvedAtIso)}
                          </div>
                          <div className="truncate text-[10px] text-[#64748B]">
                            {item.reviewedByEmail || item.reviewedBy || '—'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => openPreview(item)}>
                              <PlayCircle className="h-3.5 w-3.5" /> Preview
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => setDetailSub(item)}>
                              <Eye className="h-3.5 w-3.5" /> Details
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={!isApproved || downloadingId === item.id}
                              onClick={() => handleDownloadSingle(item)}
                            >
                              <Download className="h-3.5 w-3.5" />
                              {downloadingId === item.id ? 'Signing...' : 'Download'}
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

        {/* Pagination Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF0] pt-3 text-xs text-[#64748B]">
          <span>
            Page <strong className="text-[#16324F]">{pageIndex + 1}</strong> • Showing{' '}
            <strong className="text-[#16324F]">{filteredItems.length}</strong> record(s) (cursor paginated)
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={pageIndex === 0 || loadingPage} onClick={handlePrevPage}>
              <ChevronLeft className="h-4 w-4" /> Previous
            </Button>
            <Button size="sm" variant="outline" disabled={!hasNextPage || loadingPage} onClick={handleNextPage}>
              Next Page <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Card>

      {/* SIGNED VIDEO PREVIEW MODAL */}
      <Modal
        isOpen={Boolean(previewSub)}
        onClose={() => setPreviewSub(null)}
        title={previewSub ? `Dataset Preview — ${previewSub.taskTitle || previewSub.id}` : ''}
        subtitle={
          previewSub
            ? `${OWNERSHIP_TYPE_META[previewSub.ownershipType]?.label} • ${previewSub.projectName}`
            : ''
        }
        size="lg"
      >
        {previewSub && (
          <div className="space-y-4 text-xs">
            <div className="overflow-hidden rounded-2xl border border-[#E5EAF0] bg-[#0F2338]">
              {playbackState.loading ? (
                <div className="flex min-h-[240px] flex-col items-center justify-center p-6 text-white">
                  <Loader2 className="h-7 w-7 animate-spin text-[#159BD7]" />
                  <p className="mt-2 font-semibold">Generating short-lived signed playback URL...</p>
                </div>
              ) : playbackState.url ? (
                <QcVideoPlayer
                  src={playbackState.url}
                  submissionKey={previewSub.id}
                  footerLabel="Short-lived Worker signed URL (never permanent public URL)"
                  refreshLabel="Refresh Link"
                  onError={() =>
                    setPlaybackState((prev) => ({
                      ...prev,
                      url: '',
                      error:
                        'Your short-lived playback link expired or failed to stream. Click Refresh Signed Link to generate a fresh URL.',
                    }))
                  }
                  onRefreshLink={() => loadSignedPreview(previewSub)}
                />
              ) : (
                <>
                  <div className="flex min-h-[220px] flex-col items-center justify-center p-6 text-center text-white">
                    <CloudOff className="h-8 w-8 text-amber-300" />
                    <p className="mt-2 font-bold">Signed B2 Playback Unavailable</p>
                    <p className="mt-1 max-w-md text-[11px] text-slate-300">{playbackState.error}</p>
                    <div className="mt-4">
                      <Button size="sm" variant="outlineLight" onClick={() => loadSignedPreview(previewSub)}>
                        <RefreshCw className="h-3.5 w-3.5" /> Refresh Signed Link
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-[#16324F] px-4 py-2 text-[11px] text-slate-200">
                    <span>Short-lived Worker signed URL (never permanent public URL)</span>
                    <button
                      type="button"
                      onClick={() => loadSignedPreview(previewSub)}
                      className="inline-flex items-center gap-1 font-semibold text-[#38BDF8] hover:underline"
                    >
                      <RefreshCw className="h-3 w-3" /> Refresh Link
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2">
              {previewSub.qcStatus === 'APPROVED' && (
                <Button size="sm" variant="cta" onClick={() => handleDownloadSingle(previewSub)}>
                  <Download className="h-4 w-4" /> Download Approved Video
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setPreviewSub(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* SUBMISSION DETAILS MODAL */}
      <Modal
        isOpen={Boolean(detailSub)}
        onClose={() => setDetailSub(null)}
        title={detailSub ? `Dataset Record Details — ${detailSub.id}` : ''}
        subtitle={detailSub ? `${detailSub.projectName} • ${detailSub.taskTitle}` : ''}
        size="lg"
      >
        {detailSub && (
          <div className="space-y-4 text-xs">
            <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:grid-cols-3">
              <div>
                <dt className="text-[#64748B]">Ownership Type</dt>
                <dd className="mt-0.5 font-bold text-[#16324F]">{detailSub.ownershipType}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">QC Status</dt>
                <dd className="mt-0.5 font-bold text-[#16324F]">{detailSub.qcStatus}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Language</dt>
                <dd className="mt-0.5 font-bold text-[#16324F]">{detailSub.language || 'English'}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Candidate</dt>
                <dd className="mt-0.5 font-bold text-[#16324F]">
                  {detailSub.candidateName} ({detailSub.candidateId || detailSub.candidateUid})
                </dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Duration / Size</dt>
                <dd className="mt-0.5 font-bold text-[#16324F]">
                  {formatRecordingDuration(detailSub.durationSec)} •{' '}
                  {detailSub.fileSizeBytes ? formatFileSize(detailSub.fileSizeBytes) : 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt className="text-[#64748B]">QC Reviewer</dt>
                <dd className="mt-0.5 font-bold text-[#16324F]">
                  {detailSub.reviewedByEmail || detailSub.reviewedBy || '—'}
                </dd>
              </div>
              <div className="col-span-2 sm:col-span-3">
                <dt className="text-[#64748B]">Internal B2 Storage Object Reference (Private)</dt>
                <dd className="mt-0.5 break-all rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#16324F]">
                  {detailSub.storageObjectKey || '—'}
                </dd>
              </div>
            </dl>
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => setDetailSub(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* BULK EXPORT CONFIRMATION & CONTROLLED DOWNLOAD MODAL */}
      <Modal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Review Selection & Export Dataset"
        subtitle={
          selectedOwnershipLock
            ? `Ownership Category: ${OWNERSHIP_TYPE_META[selectedOwnershipLock]?.label} (${selectedList.length} approved video(s))`
            : 'Review selected approved records'
        }
        size="xl"
      >
        <div className="space-y-4 text-xs">
          {/* Ownership Lock Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 p-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#159BD7]" />
              <span className="font-bold text-[#16324F]">
                Strict Ownership Scope: {selectedOwnershipLock || 'Select single ownership category'}
              </span>
            </div>
            <span className="text-[11px] text-[#475569]">
              Metadata exports NEVER include signed URLs, tokens, or B2 credentials.
            </span>
          </div>

          {/* Review Selected Items */}
          <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
            {selectedList.length === 0 ? (
              <p className="py-4 text-center text-[#64748B]">No videos currently selected.</p>
            ) : (
              selectedList.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[#16324F]">
                      {s.taskTitle} <span className="font-mono text-[10px] font-normal text-[#64748B]">({s.id})</span>
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {s.projectName} • {s.candidateName} • {formatRecordingDuration(s.durationSec)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveSelected(s.id)}
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                    title="Remove from export selection"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Export Type A: Metadata Export */}
          <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
            <div className="font-bold text-[#16324F]">Export Type A — Metadata Export</div>
            <p className="mt-1 text-[11px] text-[#64748B]">
              Exports verified metadata and internal private storage object references only (zero signed URLs or secrets).
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="primary" disabled={selectedList.length === 0} onClick={handleExportCsv}>
                <FileText className="h-4 w-4" /> Export Metadata (CSV)
              </Button>
              <Button size="sm" variant="cta" disabled={selectedList.length === 0} onClick={handleExportXlsx}>
                <FileSpreadsheet className="h-4 w-4" /> Export Metadata (Excel XLSX)
              </Button>
            </div>
          </div>

          {/* Export Type B: Controlled Secure Video Downloads */}
          <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
            <div className="font-bold text-[#16324F]">Export Type B — Controlled Video Downloads (Private B2)</div>
            <p className="mt-1 text-[11px] text-[#64748B]">
              Generates short-lived Worker-signed individual Backblaze B2 download links. Videos stream directly from Backblaze B2 without loading all binaries into browser memory (no in-browser ZIP).
            </p>
            <div className="mt-3">
              <Button
                size="sm"
                variant="outline"
                disabled={selectedList.length === 0 || exportBusy}
                onClick={handleRequestBulkVideoLinks}
              >
                {exportBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Generating Short-Lived Signed Links...
                  </>
                ) : (
                  <>
                    <Film className="h-4 w-4" /> Generate Authorized Video Download Links
                  </>
                )}
              </Button>
            </div>

            {bulkVideoResult && (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <Badge variant="success">Ready: {bulkVideoResult.succeededCount}</Badge>
                  {bulkVideoResult.failedCount > 0 && (
                    <Badge variant="danger">Failed: {bulkVideoResult.failedCount}</Badge>
                  )}
                </div>

                {bulkVideoResult.items?.length > 0 && (
                  <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-emerald-200 bg-emerald-50/40 p-2.5">
                    {bulkVideoResult.items.map((linkItem) => (
                      <div
                        key={linkItem.submissionId}
                        className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 border border-emerald-100"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold text-[#16324F]">{linkItem.filename}</div>
                          <div className="text-[10px] text-[#64748B]">
                            Expires in {linkItem.expiresInSeconds}s • {formatFileSize(linkItem.fileSizeBytes)}
                          </div>
                        </div>
                        <a
                          href={linkItem.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#159BD7] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#0F82B8]"
                        >
                          Download <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    ))}
                  </div>
                )}

                {bulkVideoResult.failed?.length > 0 && (
                  <div className="space-y-1 rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] text-rose-900">
                    <div className="font-bold">Failed / Excluded Items:</div>
                    {bulkVideoResult.failed.map((f) => (
                      <div key={f.submissionId} className="flex items-start gap-1.5">
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                        <span>
                          <strong>{f.submissionId}:</strong> {f.message}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {exportError && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{exportError}</span>
            </div>
          )}

          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => setExportModalOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
