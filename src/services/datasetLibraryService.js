/**
 * FutureZar Phase 5 — Dataset Library & Export Service (Super Admin Only)
 *
 * Security & Architecture Invariants:
 * 1. Strict ownership separation between `CLIENT_PROJECT` and `FUTUREZAR_OWNED_DATASET`.
 *    Legacy records without `ownershipType` ALWAYS resolve to `CLIENT_PROJECT`.
 * 2. Default library view and ALL exports strictly include ONLY `qcStatus === 'APPROVED'` records.
 * 3. Uses cursor-based Firestore pagination (`limit(pageSize + 1)` + `startAfter(cursor)`)
 *    — NEVER fetches the entire `dataset_video_submissions` collection into browser memory.
 * 4. Metadata exports (CSV & XLSX) contain internal B2 object references ONLY — NEVER signed URLs,
 *    permanent public URLs, B2 credentials, Firebase service account info, or auth tokens.
 * 5. Video downloads and bulk video export links use Cloudflare Worker short-lived signed URLs
 *    (`GET /api/b2-download/:id` and `POST /api/b2-export-links`) — NEVER routing binaries through
 *    Workers and NEVER creating an in-browser memory ZIP.
 * 6. Reuses existing `platform_activity_logs` for immutable audit logging (zero signed URLs logged).
 */

import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { auth, db } from '../lib/firebase';
import {
  PROJECT_OWNERSHIP_TYPES,
  resolveProjectOwnershipType,
} from './datasetProjectsService';
import { formatFileSize, formatRecordingDuration } from './videoRecordingEngine';
import { createBackblazeB2StorageAdapter } from './videoStorageAdapter';
import { logPlatformActivity } from './superAdminService';
import { serializeTimestamp } from './candidatePortalSparkService';

export const DATASET_LIBRARY_PAGE_SIZES = [10, 25, 50];

export const DURATION_FILTER_OPTIONS = [
  { value: 'ALL', label: 'Any Duration' },
  { value: 'UNDER_60', label: 'Under 1 min (< 60s)' },
  { value: '60_TO_300', label: '1 – 5 min (60s – 300s)' },
  { value: '300_TO_900', label: '5 – 15 min (300s – 900s)' },
  { value: 'OVER_900', label: 'Over 15 min (> 900s)' },
];

const FORBIDDEN_EXPORT_PATTERNS = [
  /X-Amz-Signature=/i,
  /X-Amz-Credential=/i,
  /B2_APPLICATION_KEY/i,
  /BEGIN PRIVATE KEY/i,
  /Bearer\s+[A-Za-z0-9._-]{20,}/i,
  /^https?:\/\//i,
];

function extractDateKey(val) {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '';
}

export function normalizeLibrarySubmission(docId, data = {}) {
  const ownershipType = resolveProjectOwnershipType(data);
  const submittedAtIso =
    serializeTimestamp(data.submittedAt) ||
    serializeTimestamp(data.createdAt) ||
    String(data.submittedAtIso || data.createdAtIso || '');
  const approvedAtIso =
    serializeTimestamp(data.reviewedAt) ||
    serializeTimestamp(data.approvedAt) ||
    String(data.reviewedAtIso || '');

  const rawBytes = Number(data.fileSizeBytes);
  const rawDuration = Number(data.durationSec);

  return {
    ...data,
    id: docId,
    submissionId: docId,
    ownershipType,
    qcStatus: String(data.qcStatus || 'PENDING_QC').toUpperCase(),
    fileSizeBytes: Number.isFinite(rawBytes) && rawBytes > 0 ? Math.round(rawBytes) : null,
    durationSec: Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : 0,
    submittedAtIso,
    approvedAtIso,
  };
}

/**
 * Computes honest Dataset Library summary metrics from approved submissions.
 * NEVER fabricates storage totals when reliable `fileSizeBytes` data is unavailable.
 */
export function computeDatasetLibrarySummary(records = []) {
  const approvedOnly = records.filter((r) => String(r?.qcStatus || '').toUpperCase() === 'APPROVED');
  let clientProjectVideos = 0;
  let futurezarOwnedVideos = 0;
  let totalApprovedDurationSec = 0;
  let totalStorageBytes = 0;
  let reliableStorageCount = 0;

  for (const r of approvedOnly) {
    const ow = resolveProjectOwnershipType(r);
    if (ow === 'FUTUREZAR_OWNED_DATASET') futurezarOwnedVideos += 1;
    else clientProjectVideos += 1;

    const dur = Number(r.durationSec);
    if (Number.isFinite(dur) && dur > 0) {
      totalApprovedDurationSec += Math.round(dur);
    }

    const bytes = Number(r.fileSizeBytes);
    if (Number.isFinite(bytes) && bytes > 0) {
      totalStorageBytes += Math.round(bytes);
      reliableStorageCount += 1;
    }
  }

  return {
    totalApprovedVideos: approvedOnly.length,
    clientProjectVideos,
    futurezarOwnedVideos,
    totalApprovedDurationSec,
    totalStorageBytes: reliableStorageCount > 0 ? totalStorageBytes : null,
    reliableStorageCount,
    hasReliableStorage: reliableStorageCount > 0,
  };
}

/**
 * Pure multi-filter for Dataset Library records.
 * Strict invariants:
 * - Default `qcStatus` is `'APPROVED'`.
 * - Ownership filter ALWAYS uses `resolveProjectOwnershipType` (missing ownershipType -> CLIENT_PROJECT).
 * - Search and date/duration filters NEVER bypass ownership or QC status filters.
 */
export function filterDatasetLibraryRecords(records = [], filters = {}) {
  const {
    ownershipType = 'ALL',
    qcStatus = 'APPROVED',
    clientProjectId = 'ALL',
    datasetProjectId = 'ALL',
    taskId = 'ALL',
    language = 'ALL',
    candidate = '',
    approvalDateFrom = '',
    approvalDateTo = '',
    submissionDate = '',
    durationBucket = 'ALL',
  } = filters;

  const candQuery = String(candidate || '').trim().toLowerCase();
  const fromDate = String(approvalDateFrom || '').trim();
  const toDate = String(approvalDateTo || '').trim();
  const subDateFilter = String(submissionDate || '').trim();

  return records.filter((rec) => {
    const recQc = String(rec.qcStatus || 'PENDING_QC').toUpperCase();
    if (qcStatus !== 'ALL' && recQc !== qcStatus) return false;

    const recOwnership = resolveProjectOwnershipType(rec);
    if (ownershipType !== 'ALL' && recOwnership !== ownershipType) return false;

    if (clientProjectId !== 'ALL') {
      if (recOwnership !== 'CLIENT_PROJECT' || rec.projectId !== clientProjectId) return false;
    }
    if (datasetProjectId !== 'ALL') {
      if (recOwnership !== 'FUTUREZAR_OWNED_DATASET' || rec.projectId !== datasetProjectId) return false;
    }
    if (taskId !== 'ALL' && rec.taskId !== taskId) return false;

    if (
      language !== 'ALL' &&
      String(rec.language || '').trim().toLowerCase() !== String(language).trim().toLowerCase()
    ) {
      return false;
    }

    if (candQuery) {
      const hay = `${rec.candidateName || ''} ${rec.candidateId || ''} ${rec.candidateEmail || ''} ${rec.candidateUid || ''} ${rec.id || ''}`.toLowerCase();
      if (!hay.includes(candQuery)) return false;
    }

    if (fromDate || toDate) {
      const appDate = extractDateKey(rec.approvedAtIso || rec.reviewedAt);
      if (!appDate) return false;
      if (fromDate && appDate < fromDate) return false;
      if (toDate && appDate > toDate) return false;
    }

    if (subDateFilter) {
      const subDate = extractDateKey(rec.submittedAtIso || rec.submittedAt || rec.createdAt);
      if (subDate !== subDateFilter) return false;
    }

    if (durationBucket !== 'ALL') {
      const dur = Number(rec.durationSec || 0);
      if (durationBucket === 'UNDER_60' && !(dur > 0 && dur < 60)) return false;
      if (durationBucket === '60_TO_300' && !(dur >= 60 && dur <= 300)) return false;
      if (durationBucket === '300_TO_900' && !(dur > 300 && dur <= 900)) return false;
      if (durationBucket === 'OVER_900' && !(dur > 900)) return false;
    }

    return true;
  });
}

/**
 * Cursor-paginated Firestore query for `dataset_video_submissions`.
 * Avoids unbounded reads by fetching strictly `pageSize + 1` documents per page.
 * Preserves legacy records without `ownershipType` as `CLIENT_PROJECT`.
 */
export async function fetchDatasetLibraryPage({
  pageSize = 25,
  cursorDoc = null,
  qcStatus = 'APPROVED',
  ownershipType = 'ALL',
  projectId = 'ALL',
  firestoreDb = db,
} = {}) {
  if (!firestoreDb) {
    return { items: [], nextCursor: null, hasNextPage: false, rawCount: 0 };
  }

  const safePageSize = Math.max(1, Math.min(50, Number(pageSize) || 25));
  const colRef = collection(firestoreDb, 'dataset_video_submissions');

  const constraints = [];
  if (qcStatus && qcStatus !== 'ALL') {
    constraints.push(where('qcStatus', '==', qcStatus));
  }
  // Safe server-side filter for FUTUREZAR_OWNED_DATASET (legacy docs without ownershipType are CLIENT_PROJECT)
  if (ownershipType === 'FUTUREZAR_OWNED_DATASET') {
    constraints.push(where('ownershipType', '==', 'FUTUREZAR_OWNED_DATASET'));
  }
  if (projectId && projectId !== 'ALL') {
    constraints.push(where('projectId', '==', projectId));
  }

  constraints.push(orderBy('createdAt', 'desc'));
  if (cursorDoc) {
    constraints.push(startAfter(cursorDoc));
  }
  constraints.push(limit(safePageSize + 1));

  const snap = await getDocs(query(colRef, ...constraints));
  const docs = snap.docs || [];
  const hasNextPage = docs.length > safePageSize;
  const pageDocs = hasNextPage ? docs.slice(0, safePageSize) : docs;
  const nextCursor = hasNextPage ? pageDocs[pageDocs.length - 1] : null;

  let items = pageDocs.map((d) => normalizeLibrarySubmission(d.id, d.data()));
  if (ownershipType === 'CLIENT_PROJECT') {
    items = items.filter((item) => resolveProjectOwnershipType(item) === 'CLIENT_PROJECT');
  }

  return {
    items,
    nextCursor,
    hasNextPage,
    rawCount: pageDocs.length,
  };
}

/**
 * Validates and builds strictly sanitized metadata export rows for CSV/XLSX.
 * - Enforces ONLY `qcStatus === 'APPROVED'` submissions.
 * - Enforces strict single-ownership separation (`expectedOwnershipType`).
 * - Excludes signed URLs, public URLs, B2 credentials, Firebase service accounts, and tokens.
 */
export function buildDatasetExportRows(submissions = [], { expectedOwnershipType } = {}) {
  if (!PROJECT_OWNERSHIP_TYPES.includes(expectedOwnershipType)) {
    throw new Error(
      'Select a single Dataset Ownership Type (CLIENT_PROJECT or FUTUREZAR_OWNED_DATASET) before exporting.'
    );
  }

  const eligible = [];
  for (const sub of submissions) {
    if (String(sub?.qcStatus || '').toUpperCase() !== 'APPROVED') {
      throw new Error(
        `Submission "${sub?.id || 'unknown'}" is not QC Approved and cannot be included in dataset exports.`
      );
    }
    const actualOwnership = resolveProjectOwnershipType(sub);
    if (actualOwnership !== expectedOwnershipType) {
      throw new Error(
        `Ownership mismatch: submission "${sub?.id || 'unknown'}" belongs to ${actualOwnership} and cannot be exported inside a ${expectedOwnershipType} export.`
      );
    }

    const storageRef = String(sub.storageObjectKey || '').trim();
    const safeStorageRef = storageRef.startsWith('datasets/') ? storageRef : '';

    const row = {
      'Submission ID': String(sub.id || sub.submissionId || ''),
      'Ownership Type': actualOwnership,
      'Project Name': String(sub.projectName || ''),
      'Task Name': String(sub.taskTitle || ''),
      'Candidate ID': String(sub.candidateId || sub.candidateUid || ''),
      'Candidate Name': String(sub.candidateName || ''),
      Language: String(sub.language || ''),
      'Duration (sec)': Number(sub.durationSec || 0),
      Duration: formatRecordingDuration(sub.durationSec || 0),
      'File Size (bytes)': sub.fileSizeBytes ?? '',
      'File Size': sub.fileSizeBytes ? formatFileSize(sub.fileSizeBytes) : 'Unavailable',
      'Approval Date': extractDateKey(sub.approvedAtIso || sub.reviewedAt) || '',
      'QC Reviewer': String(sub.reviewedByEmail || sub.reviewedBy || ''),
      'Storage Object Reference': safeStorageRef,
    };

    for (const val of Object.values(row)) {
      const strVal = String(val ?? '');
      for (const forbidden of FORBIDDEN_EXPORT_PATTERNS) {
        if (forbidden.test(strVal)) {
          throw new Error('Blocked unsafe URL or secret value from appearing in dataset export.');
        }
      }
    }

    eligible.push(row);
  }

  if (eligible.length === 0) {
    throw new Error('No approved videos selected for export.');
  }

  return eligible;
}

function escapeCsvCell(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generates an RFC-4180 CSV string with UTF-8 BOM from verified approved submissions.
 */
export function buildDatasetMetadataCsv(submissions = [], { expectedOwnershipType } = {}) {
  const rows = buildDatasetExportRows(submissions, { expectedOwnershipType });
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

/**
 * Generates a real Excel `.xlsx` binary buffer using the installed `xlsx` library.
 */
export function buildDatasetMetadataXlsx(submissions = [], { expectedOwnershipType } = {}) {
  const rows = buildDatasetExportRows(submissions, { expectedOwnershipType });
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  const sheetName =
    expectedOwnershipType === 'FUTUREZAR_OWNED_DATASET'
      ? 'FutureZar_Dataset'
      : 'Client_Project_Dataset';
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  return {
    buffer,
    rowCount: rows.length,
    sheetName,
  };
}

/**
 * Sanitizes audit metadata to guarantee zero signed URLs, tokens, or secrets are ever logged.
 */
export function sanitizeDatasetAuditMetadata(metadata = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(metadata || {})) {
    if (/(url|secret|token|signature|password|key)/i.test(k)) continue;
    if (typeof v === 'string' && /X-Amz-Signature=|https?:\/\/.*backblazeb2/i.test(v)) continue;
    safe[k] = v;
  }
  return safe;
}

/**
 * Records Dataset Library admin activities into existing `platform_activity_logs`.
 */
export async function logDatasetLibraryAudit({
  action,
  ownershipType = 'ALL',
  selectedSubmissionIds = [],
  status = 'SUCCESS',
  summary = '',
  extra = {},
  logFn = logPlatformActivity,
}) {
  const cleanIds = Array.isArray(selectedSubmissionIds)
    ? selectedSubmissionIds.map((id) => String(id)).slice(0, 50)
    : [];

  const safeMetadata = sanitizeDatasetAuditMetadata({
    ownershipType,
    selectedSubmissionIds: cleanIds,
    selectedCount: Array.isArray(selectedSubmissionIds) ? selectedSubmissionIds.length : 0,
    status,
    ...extra,
  });

  await logFn({
    action,
    targetCollection: 'dataset_video_submissions',
    targetId: cleanIds.length === 1 ? cleanIds[0] : `${ownershipType}:${cleanIds.length}`,
    summary: summary || `${action} (${ownershipType}, ${cleanIds.length} item(s), ${status})`,
    metadata: safeMetadata,
  });

  return { ok: true, metadata: safeMetadata };
}

/**
 * Requests an authorized short-lived signed download URL for an approved video via Cloudflare Worker.
 */
export async function requestApprovedVideoDownload(
  submission,
  { storageAdapter = createBackblazeB2StorageAdapter(), authInstance = auth, signal } = {}
) {
  if (!submission?.id) {
    return { ok: false, status: 'INVALID_SUBMISSION', message: 'Valid submission record required.' };
  }
  if (String(submission.qcStatus || '').toUpperCase() !== 'APPROVED') {
    return {
      ok: false,
      status: 'SUBMISSION_NOT_APPROVED',
      message: 'Only QC-approved videos may be downloaded.',
    };
  }
  const actor = authInstance?.currentUser;
  if (!actor) {
    return { ok: false, status: 'UNAUTHENTICATED', message: 'Super Admin authentication required.' };
  }

  const ownershipType = resolveProjectOwnershipType(submission);
  const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';
  return storageAdapter.getDownloadUrl({
    submissionId: submission.id,
    ownershipType,
    idToken,
    signal,
  });
}

/**
 * Requests controlled short-lived signed download URLs for selected approved videos via Cloudflare Worker.
 */
export async function requestBulkApprovedVideoExports(
  submissions = [],
  { expectedOwnershipType, storageAdapter = createBackblazeB2StorageAdapter(), authInstance = auth, signal } = {}
) {
  if (!PROJECT_OWNERSHIP_TYPES.includes(expectedOwnershipType)) {
    return {
      ok: false,
      status: 'OWNERSHIP_REQUIRED',
      message: 'Select a single ownership type (CLIENT_PROJECT or FUTUREZAR_OWNED_DATASET) before exporting videos.',
    };
  }
  const actor = authInstance?.currentUser;
  if (!actor) {
    return { ok: false, status: 'UNAUTHENTICATED', message: 'Super Admin authentication required.' };
  }

  // Client-side pre-guard (server Worker enforces the exact same rule authoritatively!)
  const approvedMatchingIds = submissions
    .filter(
      (s) =>
        String(s?.qcStatus || '').toUpperCase() === 'APPROVED' &&
        resolveProjectOwnershipType(s) === expectedOwnershipType
    )
    .map((s) => s.id);

  if (approvedMatchingIds.length === 0) {
    return {
      ok: false,
      status: 'NO_ELIGIBLE_VIDEOS',
      message: `No QC-approved ${expectedOwnershipType} videos selected.`,
    };
  }

  const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';
  return storageAdapter.requestBulkDownloadLinks({
    submissionIds: approvedMatchingIds,
    ownershipType: expectedOwnershipType,
    idToken,
    signal,
  });
}
