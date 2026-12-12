/**
 * FutureZar — Work Report Excel/CSV Import, Matching & Earnings Control Service
 * (100% Firebase Spark-Compatible — Browser-Side Excel Parsing + Authenticated Firestore Batches)
 *
 * Security & Business Invariants:
 * 1. Excel (.xlsx, .xls) and CSV parsing runs locally in the authorized admin browser.
 *    No Cloud Functions or Firebase Storage required.
 * 2. Strict Candidate Matching Priority:
 *      (1) Exact Candidate UID / Candidate ID (or Admin-linked externalUserId)
 *      (2) Registered Mobile Number normalized to country code and digits
 *    - If BOTH Candidate ID and Mobile are present and conflict -> CONFLICT (Manual Review Queue).
 *    - If no candidate matches -> UNMATCHED (Unmatched Records Queue).
 *    - NEVER match a candidate by name alone.
 * 3. Duplicate protection via deterministic duplicate key + deterministic Firestore doc ID.
 *    Previously approved records are NEVER silently overwritten.
 * 4. Report upload NEVER silently creates wallet credits or marks withdrawals as paid.
 * 5. Approved earnings wallet crediting is an explicit Super Admin `runTransaction` using
 *    deterministic transaction ID `credit_report_${reportId}` so duplicate credits are impossible.
 * 6. Chunked Firestore `writeBatch` writes (200 ops per batch, max 2,000 rows per upload)
 *    with per-chunk failure capture and failed-row recovery.
 */

import * as XLSX from 'xlsx';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { logPlatformActivity } from './superAdminService';

export const MAX_IMPORT_ROWS = 2000;
export const FIRESTORE_SAFE_BATCH_SIZE = 200;

export const SYSTEM_REPORT_FIELDS = [
  { key: 'candidateId', label: 'Candidate ID / External User ID', required: false },
  { key: 'mobileNumber', label: 'Mobile Number', required: false },
  { key: 'reportDate', label: 'Report Date', required: false },
  { key: 'project', label: 'Project / Industry', required: false },
  { key: 'industry', label: 'Industry (Optional)', required: false },
  { key: 'recordingHours', label: 'Recording Hours (Total)', required: false },
  { key: 'submittedHours', label: 'Submitted Hours', required: false },
  { key: 'approvedHours', label: 'Approved / Billable Hours', required: false },
  { key: 'rejectedHours', label: 'Rejected Hours', required: false },
  { key: 'pendingHours', label: 'Pending Hours', required: false },
  { key: 'workStatus', label: 'Work Status', required: false },
  { key: 'approvalStatus', label: 'Approval Status', required: false },
  { key: 'ratePerHour', label: 'Rate Per Hour (INR)', required: false },
  { key: 'approvedAmount', label: 'Approved Amount (INR)', required: false },
  { key: 'externalReportRef', label: 'External Report Reference', required: false },
  { key: 'externalUsername', label: 'External Username (Metadata Only)', required: false },
  { key: 'externalEmail', label: 'External Email (Metadata Only)', required: false },
  { key: 'remarks', label: 'Remarks / Notes', required: false },
];

const HEADER_SYNONYMS = {
  candidateId: [
    'candidate id',
    'candidateid',
    'candidate_id',
    'candidate uid',
    'candidateuid',
    'uid',
    'userid',
    'user id',
    'user_id',
    'external userid',
    'external_user_id',
    'emp id',
    'worker id',
  ],
  mobileNumber: [
    'mobile',
    'mobile number',
    'mobilenumber',
    'mobile_number',
    'phone',
    'phone number',
    'phonenumber',
    'contact',
    'contact number',
    'whatsapp',
  ],
  reportDate: [
    'report date',
    'reportdate',
    'report_date',
    'work date',
    'workdate',
    'work_date',
    'date',
    'recording date',
  ],
  project: [
    'project',
    'project name',
    'project_name',
    'project / industry',
    'project/industry',
    'campaign',
    'task',
  ],
  industry: ['industry', 'sector', 'category'],
  recordingHours: [
    'recording hours',
    'recordinghours',
    'recording_hours',
    'total hours',
    'totalhours',
    'total_hours',
    'working hours',
    'workinghours',
    'working_hours',
    'hours',
  ],
  submittedHours: ['submitted hours', 'submittedhours', 'submitted_hours'],
  approvedHours: [
    'approved hours',
    'approvedhours',
    'approved_hours',
    'billable hours',
    'billablehours',
    'billable_hours',
  ],
  rejectedHours: ['rejected hours', 'rejectedhours', 'rejected_hours'],
  pendingHours: ['pending hours', 'pendinghours', 'pending_hours'],
  workStatus: ['work status', 'workstatus', 'work_status', 'task status', 'status'],
  approvalStatus: ['approval status', 'approvalstatus', 'approval_status', 'review status'],
  ratePerHour: ['rate per hour', 'rateperhour', 'rate_per_hour', 'hourly rate', 'rate', 'hourlyrate'],
  approvedAmount: ['approved amount', 'approvedamount', 'approved_amount', 'amount', 'earnings', 'payable amount'],
  externalReportRef: [
    'external report reference',
    'external report ref',
    'report reference',
    'report ref',
    'reference',
    'ref',
    'report id',
    'reportid',
    'external_ref',
  ],
  externalUsername: ['username', 'user name', 'user_name', 'handle', 'external username'],
  externalEmail: ['email', 'email address', 'user email', 'external email'],
  remarks: ['remarks', 'notes', 'comment', 'comments', 'reason'],
};

// ---------------------------------------------------------------------------
// Normalization & Hashing Helpers (Pure, Unit-Testable)
// ---------------------------------------------------------------------------
function normalizeHeaderKey(header) {
  return String(header || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function normalizeMobileNumber(raw) {
  const rawStr = String(raw ?? '').trim();
  if (!rawStr) return { raw: '', digits: '', canonical10: '', e164India: '' };
  const digits = rawStr.replace(/\D/g, '');
  if (!digits) return { raw: rawStr, digits: '', canonical10: '', e164India: '' };

  let canonical10 = '';
  if (digits.length === 10) {
    canonical10 = digits;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    canonical10 = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    canonical10 = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith('091')) {
    canonical10 = digits.slice(3);
  }

  return {
    raw: rawStr,
    digits,
    canonical10,
    e164India: canonical10 ? `+91${canonical10}` : `+${digits}`,
  };
}

export function normalizeIdentifier(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function parseNumericCell(value, { allowEmpty = true } = {}) {
  if (value === null || value === undefined || value === '') {
    return { valid: allowEmpty, value: null, empty: true };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return { valid: false, value: null, error: 'Value must be a non-negative number.' };
    }
    return { valid: true, value: Math.round(value * 10000) / 10000, empty: false };
  }
  const cleaned = String(value)
    .trim()
    .replace(/[₹,\s]/g, '');
  if (!cleaned) return { valid: allowEmpty, value: null, empty: true };
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    return { valid: false, value: null, error: `Invalid numeric value "${value}".` };
  }
  return { valid: true, value: Math.round(num * 10000) / 10000, empty: false };
}

export function parseExcelDate(value, fallbackDate = '') {
  if (value === null || value === undefined || String(value).trim() === '') {
    if (fallbackDate && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)) {
      return { valid: true, value: fallbackDate, usedFallback: true };
    }
    return { valid: false, value: '', error: 'Report Date is missing.' };
  }

  // Excel serial date number (e.g., 46000)
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    const utcDays = Math.floor(value - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return { valid: true, value: d.toISOString().slice(0, 10), usedFallback: false };
    }
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return { valid: true, value: `${y}-${m}-${day}`, usedFallback: false };
  }

  const str = String(value).trim();
  // YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        valid: true,
        value: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        usedFallback: false,
      };
    }
  }

  // DD-MM-YYYY or DD/MM/YYYY (common in Indian Excel exports)
  const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        valid: true,
        value: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        usedFallback: false,
      };
    }
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return { valid: true, value: parsed.toISOString().slice(0, 10), usedFallback: false };
  }

  return { valid: false, value: '', error: `Invalid date "${str}". Use YYYY-MM-DD.` };
}

export function fnv1aHash(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildDuplicateKey({
  candidateUid,
  externalReportRef = '',
  reportDate = '',
  project = '',
  submittedHours = 0,
  approvedHours = 0,
  rejectedHours = 0,
}) {
  const uidPart = String(candidateUid || '').trim();
  const refPart = String(externalReportRef || '').trim().toLowerCase();
  if (refPart) {
    return `ref|${uidPart}|${refPart}`;
  }
  const projPart = String(project || 'general work').trim().toLowerCase();
  const hrsPart = [submittedHours, approvedHours, rejectedHours]
    .map((n) => Number(n || 0).toFixed(4))
    .join('|');
  return `row|${uidPart}|${String(reportDate || '').trim()}|${projPart}|${hrsPart}`;
}

export function buildDeterministicReportDocId(duplicateKey) {
  return `imp_${fnv1aHash(String(duplicateKey || ''))}`;
}

// ---------------------------------------------------------------------------
// Excel / CSV Parsing & Sample Template Generation
// ---------------------------------------------------------------------------
export function autoDetectColumnMapping(headers = []) {
  const mapping = {};
  const normalizedHeaders = headers.map((h) => ({ raw: String(h), norm: normalizeHeaderKey(h) }));

  for (const field of SYSTEM_REPORT_FIELDS) {
    const synonyms = HEADER_SYNONYMS[field.key] || [];
    const exactMatch = normalizedHeaders.find((h) => synonyms.includes(h.norm));
    if (exactMatch) {
      mapping[field.key] = exactMatch.raw;
    } else {
      mapping[field.key] = '';
    }
  }
  return mapping;
}

export function parseSpreadsheetBuffer(arrayBuffer, fileName = 'upload.xlsx') {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded file does not contain any readable worksheet.');
  }
  const sheet = wb.Sheets[sheetName];
  const rawMatrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });
  if (!rawMatrix || rawMatrix.length < 2) {
    throw new Error('The file must contain a header row and at least one data row.');
  }

  const headers = rawMatrix[0].map((h, idx) => String(h || `Column_${idx + 1}`).trim());
  const rows = rawMatrix
    .slice(1)
    .map((cells, idx) => {
      const obj = { __rowNumber: idx + 2 };
      headers.forEach((h, colIdx) => {
        obj[h] = cells[colIdx] !== undefined ? cells[colIdx] : '';
      });
      return obj;
    })
    .filter((row) => headers.some((h) => String(row[h] ?? '').trim() !== ''));

  const suggestedMapping = autoDetectColumnMapping(headers);
  return {
    fileName,
    sheetName,
    headers,
    rows,
    totalRows: rows.length,
    exceedsLimit: rows.length > MAX_IMPORT_ROWS,
    suggestedMapping,
  };
}

export async function parseUploadedSpreadsheetFile(file) {
  if (!file) throw new Error('Select an Excel (.xlsx, .xls) or CSV file first.');
  const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
  if (!['xlsx', 'xls', 'csv'].includes(ext)) {
    throw new Error('Unsupported file format. Please upload a .xlsx, .xls, or .csv file.');
  }
  const buffer = await file.arrayBuffer();
  return parseSpreadsheetBuffer(buffer, file.name);
}

export function downloadSampleReportTemplate() {
  const sampleRows = [
    {
      'Candidate ID': 'FZ-CAN-000001',
      'Mobile Number': '9876543210',
      'Report Date': new Date().toISOString().slice(0, 10),
      'Project / Industry': 'Household Video Capture',
      'Recording Hours': 6.5,
      'Submitted Hours': 6.5,
      'Approved Hours': 6.0,
      'Rejected Hours': 0.5,
      'Pending Hours': 0,
      'Work Status': 'Completed',
      'Approval Status': 'Approved',
      'Rate Per Hour': 250,
      'Approved Amount': 1500,
      'External Report Reference': 'EXT-2026-12-001',
      Remarks: 'Verified clip quality',
    },
    {
      'Candidate ID': 'FZ-CAN-000002',
      'Mobile Number': '+91 9123456780',
      'Report Date': new Date().toISOString().slice(0, 10),
      'Project / Industry': 'Retail Shelf Recording',
      'Recording Hours': 4.0,
      'Submitted Hours': 4.0,
      'Approved Hours': 0,
      'Rejected Hours': 0,
      'Pending Hours': 4.0,
      'Work Status': 'Submitted',
      'Approval Status': 'Pending',
      'Rate Per Hour': 250,
      'Approved Amount': 0,
      'External Report Reference': 'EXT-2026-12-002',
      Remarks: 'Under QA review',
    },
  ];

  const guideRows = [
    { Field: 'Candidate ID', Rule: 'Priority 1 exact match against Candidate UID, Candidate ID (FZ-...), or linked External User ID.' },
    { Field: 'Mobile Number', Rule: 'Priority 2 match normalized to country code and 10 digits. Conflicts with Candidate ID go to Manual Review.' },
    { Field: 'Report Date', Rule: 'YYYY-MM-DD or DD/MM/YYYY. If omitted from external dumps, Admin selects Default Report Date before import.' },
    { Field: 'Approved Hours / Rate Per Hour', Rule: 'Earnings are calculated only from approved records (Approved Hours x Rate Per Hour). Report upload never auto-credits wallet.' },
    { Field: 'External Report Reference', Rule: 'Optional stable ID used to prevent duplicate imports.' },
    { Field: 'External Company Dumps', Rule: 'Also supports external dumps with columns: userId, username, email, totalHours, billableHours, rejectedHours.' },
  ];

  const wb = XLSX.utils.book_new();
  const wsData = XLSX.utils.json_to_sheet(sampleRows);
  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  XLSX.utils.book_append_sheet(wb, wsData, 'Work_Reports_Template');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Import_Instructions');
  XLSX.writeFile(wb, 'FutureZar_Work_Report_Template.xlsx');
}

// ---------------------------------------------------------------------------
// Candidate Index & Strict Matching Engine (No Name-Only Matching!)
// ---------------------------------------------------------------------------
export function buildCandidateMatchIndex(candidates = []) {
  const byExactId = new Map();
  const byMobile = new Map();

  for (const c of candidates) {
    const uid = c.uid || c.id;
    if (!uid) continue;

    const record = {
      uid,
      candidateId: c.candidateId || c.candidateCode || `FZ-${uid.slice(0, 8).toUpperCase()}`,
      fullName: c.fullName || c.displayName || 'Candidate',
      email: c.email || '',
      mobile: c.mobile || '',
      externalUserId: c.externalUserId || c.recordingAppUserId || '',
    };

    const idKeys = [uid, record.candidateId, c.candidateCode, record.externalUserId]
      .map(normalizeIdentifier)
      .filter(Boolean);
    for (const key of idKeys) {
      if (!byExactId.has(key)) byExactId.set(key, record);
    }

    const normMobile = normalizeMobileNumber(c.mobile);
    const mobileKeys = [normMobile.canonical10, normMobile.digits].filter((k) => k && k.length >= 10);
    for (const mKey of mobileKeys) {
      const list = byMobile.get(mKey) || [];
      if (!list.some((item) => item.uid === record.uid)) {
        list.push(record);
        byMobile.set(mKey, list);
      }
    }
  }

  return { byExactId, byMobile };
}

/**
 * Matches a single row strictly by:
 *   Priority 1: Exact Candidate UID / Candidate ID / Linked External User ID
 *   Priority 2: Registered Mobile Number (normalized)
 *
 * Conflict Rule:
 *   If both Candidate ID and Mobile Number are supplied:
 *   - If ID matches Candidate A and Mobile matches Candidate B (A != B) -> CONFLICT
 *   - If ID matches Candidate A, Mobile is supplied, and Candidate A has a different registered mobile -> CONFLICT
 *   - If ID does NOT match any candidate, but Mobile matches Candidate B -> CONFLICT (provided ID contradicts)
 *
 * NEVER matches by candidate name!
 */
export function matchCandidateForRow({ candidateIdRaw = '', mobileRaw = '' }, index) {
  const normId = normalizeIdentifier(candidateIdRaw);
  const normMob = normalizeMobileNumber(mobileRaw);
  const mobileLookupKey = normMob.canonical10 || (normMob.digits.length >= 10 ? normMob.digits : '');

  const idMatch = normId ? index.byExactId.get(normId) || null : null;
  const mobileMatches = mobileLookupKey ? index.byMobile.get(mobileLookupKey) || [] : [];

  // Both identifiers provided -> strict cross-verification
  if (normId && mobileLookupKey) {
    if (mobileMatches.length > 1) {
      return {
        status: 'CONFLICT',
        candidate: null,
        matchMethod: 'conflict',
        reason: `Mobile number (${normMob.raw}) is linked to multiple candidate profiles (${mobileMatches.map((m) => m.candidateId).join(', ')}). Manual review required.`,
      };
    }
    const mobMatch = mobileMatches[0] || null;

    if (idMatch && mobMatch) {
      if (idMatch.uid === mobMatch.uid) {
        return { status: 'MATCHED', candidate: idMatch, matchMethod: 'candidate_id_and_mobile', reason: '' };
      }
      return {
        status: 'CONFLICT',
        candidate: null,
        matchMethod: 'conflict',
        reason: `Candidate ID "${candidateIdRaw}" belongs to ${idMatch.fullName} (${idMatch.candidateId}), but mobile "${mobileRaw}" belongs to ${mobMatch.fullName} (${mobMatch.candidateId}).`,
      };
    }

    if (idMatch && !mobMatch) {
      const candMob = normalizeMobileNumber(idMatch.mobile);
      const registeredKey = candMob.canonical10 || candMob.digits;
      if (registeredKey && registeredKey !== mobileLookupKey) {
        return {
          status: 'CONFLICT',
          candidate: null,
          matchMethod: 'conflict',
          reason: `Candidate ID "${candidateIdRaw}" matched ${idMatch.fullName}, but provided mobile "${mobileRaw}" does not match their registered mobile.`,
        };
      }
      return { status: 'MATCHED', candidate: idMatch, matchMethod: 'candidate_id', reason: '' };
    }

    if (!idMatch && mobMatch) {
      return {
        status: 'CONFLICT',
        candidate: null,
        matchMethod: 'conflict',
        reason: `Mobile "${mobileRaw}" matched ${mobMatch.fullName} (${mobMatch.candidateId}), but provided Candidate ID "${candidateIdRaw}" does not match any registered candidate.`,
      };
    }

    return {
      status: 'UNMATCHED',
      candidate: null,
      matchMethod: 'none',
      reason: `No candidate found for Candidate ID "${candidateIdRaw}" or mobile "${mobileRaw}".`,
    };
  }

  // Priority 1: Candidate ID only
  if (normId) {
    if (idMatch) {
      return { status: 'MATCHED', candidate: idMatch, matchMethod: 'candidate_id', reason: '' };
    }
    return {
      status: 'UNMATCHED',
      candidate: null,
      matchMethod: 'none',
      reason: `Candidate ID "${candidateIdRaw}" not found in FutureZar candidates (link External User ID from Unmatched Records to enable future auto-matching).`,
    };
  }

  // Priority 2: Mobile Number only
  if (mobileLookupKey) {
    if (mobileMatches.length === 1) {
      return { status: 'MATCHED', candidate: mobileMatches[0], matchMethod: 'mobile_number', reason: '' };
    }
    if (mobileMatches.length > 1) {
      return {
        status: 'CONFLICT',
        candidate: null,
        matchMethod: 'conflict',
        reason: `Mobile number "${mobileRaw}" matches multiple candidates (${mobileMatches.map((m) => m.candidateId).join(', ')}). Manual review required.`,
      };
    }
    return {
      status: 'UNMATCHED',
      candidate: null,
      matchMethod: 'none',
      reason: `Registered mobile number "${mobileRaw}" not found in FutureZar candidates.`,
    };
  }

  return {
    status: 'UNMATCHED',
    candidate: null,
    matchMethod: 'none',
    reason: 'Row has neither Candidate ID nor a valid Mobile Number. Matching by name alone is prohibited.',
  };
}

// ---------------------------------------------------------------------------
// Complete Preview & Validation Pipeline
// ---------------------------------------------------------------------------
export function analyzeImportRows({
  rows = [],
  mapping = {},
  candidates = [],
  existingReports = [],
  defaults = {},
}) {
  const index = buildCandidateMatchIndex(candidates);

  const existingByKey = new Map();
  const existingByDocId = new Map();
  for (const r of existingReports) {
    const key =
      r.duplicateKey ||
      buildDuplicateKey({
        candidateUid: r.candidateUid,
        externalReportRef: r.externalReportRef,
        reportDate: r.reportDate || r.workDate || r.date,
        project: r.projectName || r.project,
        submittedHours: r.submittedHours ?? r.workingHours ?? 0,
        approvedHours: r.approvedHours ?? 0,
        rejectedHours: r.rejectedHours ?? 0,
      });
    existingByKey.set(key, r);
    if (r.id) existingByDocId.set(r.id, r);
  }

  const seenInFile = new Set();

  const defaultReportDate = String(defaults.reportDate || '').trim();
  const defaultProject = String(defaults.project || 'External Recording Project').trim();
  const defaultIndustry = String(defaults.industry || 'AI Training').trim();
  const defaultWorkStatus = String(defaults.workStatus || 'Submitted').trim();
  const defaultApprovalStatus = String(defaults.approvalStatus || 'Pending').trim();
  const defaultRateParsed = parseNumericCell(defaults.ratePerHour, { allowEmpty: true });
  const defaultRatePerHour = defaultRateParsed.valid && defaultRateParsed.value !== null ? defaultRateParsed.value : 0;

  const analyzed = [];
  const counts = {
    total: rows.length,
    validMatched: 0,
    unmatched: 0,
    conflict: 0,
    duplicate: 0,
    invalid: 0,
  };

  for (let i = 0; i < rows.length; i += 1) {
    const rawRow = rows[i];
    const rowNumber = rawRow.__rowNumber || i + 2;
    const cell = (fieldKey) => {
      const col = mapping[fieldKey];
      return col ? rawRow[col] : '';
    };

    const candidateIdRaw = String(cell('candidateId') ?? '').trim();
    const mobileRaw = String(cell('mobileNumber') ?? '').trim();
    const externalUsername = String(cell('externalUsername') ?? '').trim();
    const externalEmail = String(cell('externalEmail') ?? '').trim();
    const externalReportRef = String(cell('externalReportRef') ?? '').trim();
    const remarks = String(cell('remarks') ?? '').trim();

    const dateCheck = parseExcelDate(cell('reportDate'), defaultReportDate);
    const recHrsCheck = parseNumericCell(cell('recordingHours'));
    const subHrsCheck = parseNumericCell(cell('submittedHours'));
    const appHrsCheck = parseNumericCell(cell('approvedHours'));
    const rejHrsCheck = parseNumericCell(cell('rejectedHours'));
    const pendHrsCheck = parseNumericCell(cell('pendingHours'));
    const rateCheck = parseNumericCell(cell('ratePerHour'));
    const amtCheck = parseNumericCell(cell('approvedAmount'));

    const errors = [];
    if (!dateCheck.valid) errors.push(dateCheck.error);
    if (!recHrsCheck.valid) errors.push(`Recording Hours: ${recHrsCheck.error}`);
    if (!subHrsCheck.valid) errors.push(`Submitted Hours: ${subHrsCheck.error}`);
    if (!appHrsCheck.valid) errors.push(`Approved Hours: ${appHrsCheck.error}`);
    if (!rejHrsCheck.valid) errors.push(`Rejected Hours: ${rejHrsCheck.error}`);
    if (!pendHrsCheck.valid) errors.push(`Pending Hours: ${pendHrsCheck.error}`);
    if (!rateCheck.valid) errors.push(`Rate Per Hour: ${rateCheck.error}`);
    if (!amtCheck.valid) errors.push(`Approved Amount: ${amtCheck.error}`);

    const recordingHours =
      recHrsCheck.value !== null
        ? recHrsCheck.value
        : subHrsCheck.value !== null
          ? subHrsCheck.value
          : Number(((appHrsCheck.value || 0) + (rejHrsCheck.value || 0) + (pendHrsCheck.value || 0)).toFixed(4));
    const submittedHours = subHrsCheck.value !== null ? subHrsCheck.value : recordingHours;
    const approvedHours = appHrsCheck.value !== null ? appHrsCheck.value : 0;
    const rejectedHours = rejHrsCheck.value !== null ? rejHrsCheck.value : 0;
    const pendingHours =
      pendHrsCheck.value !== null
        ? pendHrsCheck.value
        : Math.max(0, Math.round((submittedHours - approvedHours - rejectedHours) * 10000) / 10000);

    if (
      recHrsCheck.empty &&
      subHrsCheck.empty &&
      appHrsCheck.empty &&
      rejHrsCheck.empty &&
      pendHrsCheck.empty
    ) {
      errors.push('At least one hours column (Recording/Submitted/Approved/Rejected/Pending) must be provided.');
    }

    const projectName = String(cell('project') ?? '').trim() || defaultProject;
    const industry = String(cell('industry') ?? '').trim() || defaultIndustry;

    const rawApprovalStatus = String(cell('approvalStatus') ?? '').trim();
    const approvalStatus =
      rawApprovalStatus ||
      (approvedHours > 0 && pendingHours === 0 && defaultApprovalStatus === 'Pending'
        ? defaultApprovalStatus
        : defaultApprovalStatus);

    const workStatus = String(cell('workStatus') ?? '').trim() || defaultWorkStatus;
    const ratePerHour = rateCheck.value !== null ? rateCheck.value : defaultRatePerHour;

    // Safeguard: Approved earnings ONLY calculated for approved work records using approved rate
    const isApprovedRow = approvalStatus.toLowerCase() === 'approved';
    const computedApprovedAmount = isApprovedRow
      ? Math.round(approvedHours * ratePerHour * 100) / 100
      : 0;
    const approvedAmount =
      isApprovedRow && amtCheck.value !== null && ratePerHour === 0
        ? Math.round(amtCheck.value * 100) / 100
        : computedApprovedAmount;

    if (errors.length > 0) {
      counts.invalid += 1;
      analyzed.push({
        rowNumber,
        classification: 'INVALID',
        reason: errors.join(' '),
        candidate: null,
        matchMethod: 'none',
        rawIdentifiers: { candidateIdRaw, mobileRaw, externalUsername, externalEmail },
        normalized: {
          reportDate: dateCheck.value,
          projectName,
          industry,
          recordingHours,
          submittedHours,
          approvedHours,
          rejectedHours,
          pendingHours,
          workStatus,
          approvalStatus,
          ratePerHour,
          approvedAmount,
          externalReportRef,
          remarks,
        },
      });
      continue;
    }

    const match = matchCandidateForRow({ candidateIdRaw, mobileRaw }, index);

    if (match.status === 'CONFLICT') {
      counts.conflict += 1;
      analyzed.push({
        rowNumber,
        classification: 'CONFLICT',
        reason: match.reason,
        candidate: null,
        matchMethod: 'conflict',
        rawIdentifiers: { candidateIdRaw, mobileRaw, externalUsername, externalEmail },
        normalized: {
          reportDate: dateCheck.value,
          projectName,
          industry,
          recordingHours,
          submittedHours,
          approvedHours,
          rejectedHours,
          pendingHours,
          workStatus,
          approvalStatus,
          ratePerHour,
          approvedAmount,
          externalReportRef,
          remarks,
        },
      });
      continue;
    }

    if (match.status === 'UNMATCHED') {
      counts.unmatched += 1;
      analyzed.push({
        rowNumber,
        classification: 'UNMATCHED',
        reason: match.reason,
        candidate: null,
        matchMethod: 'none',
        rawIdentifiers: { candidateIdRaw, mobileRaw, externalUsername, externalEmail },
        normalized: {
          reportDate: dateCheck.value,
          projectName,
          industry,
          recordingHours,
          submittedHours,
          approvedHours,
          rejectedHours,
          pendingHours,
          workStatus,
          approvalStatus,
          ratePerHour,
          approvedAmount,
          externalReportRef,
          remarks,
        },
      });
      continue;
    }

    const duplicateKey = buildDuplicateKey({
      candidateUid: match.candidate.uid,
      externalReportRef,
      reportDate: dateCheck.value,
      project: projectName,
      submittedHours,
      approvedHours,
      rejectedHours,
    });
    const docId = buildDeterministicReportDocId(duplicateKey);

    if (seenInFile.has(duplicateKey)) {
      counts.duplicate += 1;
      analyzed.push({
        rowNumber,
        classification: 'DUPLICATE',
        reason: 'Duplicate row detected within this uploaded file (same candidate, reference/date, project, and hours).',
        candidate: match.candidate,
        matchMethod: match.matchMethod,
        duplicateKey,
        docId,
        rawIdentifiers: { candidateIdRaw, mobileRaw, externalUsername, externalEmail },
        normalized: {
          reportDate: dateCheck.value,
          projectName,
          industry,
          recordingHours,
          submittedHours,
          approvedHours,
          rejectedHours,
          pendingHours,
          workStatus,
          approvalStatus,
          ratePerHour,
          approvedAmount,
          externalReportRef,
          remarks,
        },
      });
      continue;
    }

    const existing = existingByKey.get(duplicateKey) || existingByDocId.get(docId) || null;
    if (existing) {
      counts.duplicate += 1;
      const isAlreadyApproved = String(existing.approvalStatus || '').toLowerCase() === 'approved';
      analyzed.push({
        rowNumber,
        classification: 'DUPLICATE',
        reason: isAlreadyApproved
          ? 'Already imported and APPROVED in Firestore. Previously approved records cannot be overwritten.'
          : 'Duplicate report already exists in Firestore (same External Reference or deterministic row key).',
        candidate: match.candidate,
        matchMethod: match.matchMethod,
        duplicateKey,
        docId,
        rawIdentifiers: { candidateIdRaw, mobileRaw, externalUsername, externalEmail },
        normalized: {
          reportDate: dateCheck.value,
          projectName,
          industry,
          recordingHours,
          submittedHours,
          approvedHours,
          rejectedHours,
          pendingHours,
          workStatus,
          approvalStatus,
          ratePerHour,
          approvedAmount,
          externalReportRef,
          remarks,
        },
      });
      continue;
    }

    seenInFile.add(duplicateKey);
    counts.validMatched += 1;

    analyzed.push({
      rowNumber,
      classification: 'VALID',
      reason: '',
      candidate: match.candidate,
      matchMethod: match.matchMethod,
      duplicateKey,
      docId,
      rawIdentifiers: { candidateIdRaw, mobileRaw, externalUsername, externalEmail },
      normalized: {
        reportDate: dateCheck.value,
        projectName,
        industry,
        recordingHours,
        submittedHours,
        approvedHours,
        rejectedHours,
        pendingHours,
        workStatus,
        approvalStatus,
        ratePerHour,
        approvedAmount,
        externalReportRef,
        remarks,
      },
    });
  }

  return { rows: analyzed, counts };
}

// ---------------------------------------------------------------------------
// Chunked Firestore Batch Writer (Spark-Compatible, Safe Batch Splitting)
// ---------------------------------------------------------------------------
export function chunkArray(items = [], chunkSize = FIRESTORE_SAFE_BATCH_SIZE) {
  const safeSize = Math.max(1, Math.min(400, Number(chunkSize) || FIRESTORE_SAFE_BATCH_SIZE));
  const chunks = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export async function commitWorkReportImport({
  fileName,
  mapping,
  defaults,
  analysis,
  saveUnmatchedToQueue = true,
  onProgress,
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required to import work reports.');

  if (analysis.counts.total > MAX_IMPORT_ROWS) {
    throw new Error(`Maximum ${MAX_IMPORT_ROWS} rows per upload on Firebase Spark. Split larger files into parts.`);
  }

  const validRows = analysis.rows.filter((r) => r.classification === 'VALID');
  const queueRows = saveUnmatchedToQueue
    ? analysis.rows.filter((r) => r.classification === 'UNMATCHED' || r.classification === 'CONFLICT')
    : [];

  if (validRows.length === 0 && queueRows.length === 0) {
    throw new Error('There are no valid rows or review-queue rows to import.');
  }

  const uploadId = `UPL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase()}`;

  const batchRef = doc(collection(db, 'work_report_batches'));
  const batchId = batchRef.id;

  const validChunks = chunkArray(validRows, FIRESTORE_SAFE_BATCH_SIZE);
  const queueChunks = chunkArray(queueRows, FIRESTORE_SAFE_BATCH_SIZE);
  const totalChunks = validChunks.length + queueChunks.length;

  let importedCount = 0;
  let queuedCount = 0;
  let failedCount = 0;
  const failedRows = [];
  let completedChunks = 0;

  // 1. Commit valid matched candidate work reports in safe chunks
  for (const chunk of validChunks) {
    try {
      const batch = writeBatch(db);
      for (const row of chunk) {
        const reportRef = doc(db, 'work_reports', row.docId);
        const n = row.normalized;
        const isApproved = String(n.approvalStatus || '').toLowerCase() === 'approved';
        batch.set(reportRef, {
          reportId: row.docId,
          batchId,
          uploadId,
          sourceFileName: fileName,
          candidateUid: row.candidate.uid,
          candidateId: row.candidate.candidateId,
          candidateName: row.candidate.fullName,
          candidateMobile: row.candidate.mobile || '',
          matchMethod: row.matchMethod,
          duplicateKey: row.duplicateKey,
          externalReportRef: n.externalReportRef || '',
          externalUserId: row.rawIdentifiers.candidateIdRaw || '',
          externalUsername: row.rawIdentifiers.externalUsername || '',
          externalEmail: row.rawIdentifiers.externalEmail || '',
          reportDate: n.reportDate,
          workDate: n.reportDate,
          projectName: n.projectName,
          industry: n.industry,
          recordingHours: n.recordingHours,
          workingHours: n.recordingHours,
          submittedHours: n.submittedHours,
          approvedHours: n.approvedHours,
          rejectedHours: n.rejectedHours,
          pendingHours: n.pendingHours,
          workStatus: n.workStatus,
          approvalStatus: n.approvalStatus,
          status: n.approvalStatus,
          ratePerHour: n.ratePerHour,
          approvedAmount: n.approvedAmount,
          calculatedAmount: n.approvedAmount,
          remarks: n.remarks || '',
          // Safeguard: NEVER auto-credit wallet during report upload
          walletCredited: false,
          walletCreditTxId: null,
          lockedApproved: isApproved,
          revision: 1,
          uploadedByUid: actor.uid,
          uploadedByEmail: actor.email || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      importedCount += chunk.length;
    } catch (err) {
      failedCount += chunk.length;
      for (const row of chunk) {
        failedRows.push({
          rowNumber: row.rowNumber,
          candidateId: row.candidate?.candidateId || row.rawIdentifiers.candidateIdRaw,
          error: err?.message || 'Batch commit failed.',
          row,
        });
      }
    }
    completedChunks += 1;
    if (typeof onProgress === 'function') {
      onProgress({ completedChunks, totalChunks, importedCount, queuedCount, failedCount });
    }
  }

  // 2. Commit unmatched & identifier-conflict rows to manual review queue
  for (const chunk of queueChunks) {
    try {
      const batch = writeBatch(db);
      for (const row of chunk) {
        const uRef = doc(collection(db, 'unmatched_work_reports'));
        batch.set(uRef, {
          batchId,
          uploadId,
          sourceFileName: fileName,
          rowNumber: row.rowNumber,
          issueType: row.classification, // 'UNMATCHED' | 'CONFLICT'
          reason: row.reason,
          reviewStatus: 'OPEN',
          rawCandidateId: row.rawIdentifiers.candidateIdRaw || '',
          rawMobile: row.rawIdentifiers.mobileRaw || '',
          rawExternalUsername: row.rawIdentifiers.externalUsername || '',
          rawExternalEmail: row.rawIdentifiers.externalEmail || '',
          reportData: row.normalized,
          uploadedByUid: actor.uid,
          uploadedByEmail: actor.email || '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      queuedCount += chunk.length;
    } catch (err) {
      failedCount += chunk.length;
      for (const row of chunk) {
        failedRows.push({
          rowNumber: row.rowNumber,
          candidateId: row.rawIdentifiers.candidateIdRaw || row.rawIdentifiers.mobileRaw,
          error: err?.message || 'Failed to save unmatched record.',
          row,
        });
      }
    }
    completedChunks += 1;
    if (typeof onProgress === 'function') {
      onProgress({ completedChunks, totalChunks, importedCount, queuedCount, failedCount });
    }
  }

  const batchStatus =
    failedCount === 0
      ? 'COMPLETED'
      : importedCount > 0 || queuedCount > 0
        ? 'PARTIAL'
        : 'FAILED';

  // 3. Persist upload history summary batch record
  const summaryBatch = writeBatch(db);
  summaryBatch.set(batchRef, {
    batchId,
    uploadId,
    fileName,
    uploadedByUid: actor.uid,
    uploadedByEmail: actor.email || '',
    totalRows: analysis.counts.total,
    matchedCount: analysis.counts.validMatched,
    importedCount,
    unmatchedCount: analysis.counts.unmatched,
    conflictCount: analysis.counts.conflict,
    queuedForReviewCount: queuedCount,
    duplicateCount: analysis.counts.duplicate,
    invalidCount: analysis.counts.invalid,
    failedCount,
    chunkCount: totalChunks,
    batchStatus,
    columnMapping: mapping || {},
    defaultsUsed: defaults || {},
    errorsSummary: failedRows.slice(0, 20).map((f) => `Row ${f.rowNumber}: ${f.error}`),
    uploadedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await summaryBatch.commit();

  await logPlatformActivity({
    action: 'WORK_REPORT_EXCEL_IMPORTED',
    targetCollection: 'work_report_batches',
    targetId: batchId,
    summary: `Imported ${importedCount} candidate work report(s) from ${fileName} (${queuedCount} queued for review, ${analysis.counts.duplicate} duplicates skipped, ${analysis.counts.invalid} invalid, ${failedCount} failed).`,
    metadata: {
      uploadId,
      fileName,
      importedCount,
      queuedCount,
      duplicateCount: analysis.counts.duplicate,
      invalidCount: analysis.counts.invalid,
      failedCount,
    },
  });

  return {
    batchId,
    uploadId,
    batchStatus,
    importedCount,
    queuedCount,
    duplicateCount: analysis.counts.duplicate,
    invalidCount: analysis.counts.invalid,
    failedCount,
    failedRows,
  };
}

// ---------------------------------------------------------------------------
// Resolve Unmatched / Conflict Record (With Optional External ID Linking)
// ---------------------------------------------------------------------------
export async function resolveUnmatchedReportRecord({
  unmatchedRecord,
  candidate,
  linkExternalUserId = false,
  resolutionNote = '',
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  if (!unmatchedRecord?.id) throw new Error('Unmatched record is required.');
  if (!candidate?.uid) throw new Error('Select a verified candidate to link this report.');

  const n = unmatchedRecord.reportData || {};
  const duplicateKey = buildDuplicateKey({
    candidateUid: candidate.uid,
    externalReportRef: n.externalReportRef || '',
    reportDate: n.reportDate || '',
    project: n.projectName || 'External Recording Project',
    submittedHours: n.submittedHours || 0,
    approvedHours: n.approvedHours || 0,
    rejectedHours: n.rejectedHours || 0,
  });
  const docId = buildDeterministicReportDocId(duplicateKey);

  // Check duplicate in Firestore first
  const existingSnap = await getDoc(doc(db, 'work_reports', docId));
  if (existingSnap.exists()) {
    throw new Error(
      'A matching work report already exists for this candidate (duplicate prevented). Dismiss this unmatched entry instead.'
    );
  }

  const isApproved = String(n.approvalStatus || '').toLowerCase() === 'approved';
  const batch = writeBatch(db);

  batch.set(doc(db, 'work_reports', docId), {
    reportId: docId,
    batchId: unmatchedRecord.batchId || '',
    uploadId: unmatchedRecord.uploadId || '',
    sourceFileName: unmatchedRecord.sourceFileName || '',
    candidateUid: candidate.uid,
    candidateId: candidate.candidateId || `FZ-${candidate.uid.slice(0, 8).toUpperCase()}`,
    candidateName: candidate.fullName || 'Candidate',
    candidateMobile: candidate.mobile || '',
    matchMethod: 'manual_admin_resolution',
    duplicateKey,
    externalReportRef: n.externalReportRef || '',
    externalUserId: unmatchedRecord.rawCandidateId || '',
    externalUsername: unmatchedRecord.rawExternalUsername || '',
    externalEmail: unmatchedRecord.rawExternalEmail || '',
    reportDate: n.reportDate || new Date().toISOString().slice(0, 10),
    workDate: n.reportDate || new Date().toISOString().slice(0, 10),
    projectName: n.projectName || 'External Recording Project',
    industry: n.industry || 'AI Training',
    recordingHours: Number(n.recordingHours || 0),
    workingHours: Number(n.recordingHours || 0),
    submittedHours: Number(n.submittedHours || 0),
    approvedHours: Number(n.approvedHours || 0),
    rejectedHours: Number(n.rejectedHours || 0),
    pendingHours: Number(n.pendingHours || 0),
    workStatus: n.workStatus || 'Submitted',
    approvalStatus: n.approvalStatus || 'Pending',
    status: n.approvalStatus || 'Pending',
    ratePerHour: Number(n.ratePerHour || 0),
    approvedAmount: isApproved ? Number(n.approvedAmount || 0) : 0,
    calculatedAmount: isApproved ? Number(n.approvedAmount || 0) : 0,
    remarks: [n.remarks, resolutionNote].filter(Boolean).join(' | '),
    walletCredited: false,
    walletCreditTxId: null,
    lockedApproved: isApproved,
    revision: 1,
    uploadedByUid: actor.uid,
    uploadedByEmail: actor.email || '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'unmatched_work_reports', unmatchedRecord.id), {
    reviewStatus: 'RESOLVED',
    resolvedCandidateUid: candidate.uid,
    resolvedCandidateId: candidate.candidateId || '',
    resolvedCandidateName: candidate.fullName || '',
    resolvedReportId: docId,
    resolutionNote: resolutionNote || 'Matched and imported by Admin.',
    resolvedByUid: actor.uid,
    resolvedByEmail: actor.email || '',
    resolvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (linkExternalUserId && unmatchedRecord.rawCandidateId) {
    batch.update(doc(db, 'candidates', candidate.uid), {
      externalUserId: String(unmatchedRecord.rawCandidateId).trim(),
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();

  await logPlatformActivity({
    action: 'UNMATCHED_REPORT_RESOLVED',
    targetCollection: 'work_reports',
    targetId: docId,
    summary: `Resolved unmatched row #${unmatchedRecord.rowNumber} from ${unmatchedRecord.sourceFileName} to ${candidate.fullName} (${candidate.candidateId}).`,
    metadata: {
      unmatchedId: unmatchedRecord.id,
      candidateUid: candidate.uid,
      linkedExternalUserId: linkExternalUserId ? unmatchedRecord.rawCandidateId : null,
    },
  });

  return { reportId: docId };
}

export async function dismissUnmatchedReportRecord({ unmatchedId, reason }) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  if (!String(reason || '').trim()) throw new Error('Provide a reason to dismiss this record.');

  await updateDoc(doc(db, 'unmatched_work_reports', unmatchedId), {
    reviewStatus: 'DISMISSED',
    resolutionNote: String(reason).trim(),
    resolvedByUid: actor.uid,
    resolvedByEmail: actor.email || '',
    resolvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: 'UNMATCHED_REPORT_DISMISSED',
    targetCollection: 'unmatched_work_reports',
    targetId: unmatchedId,
    summary: `Dismissed unmatched report record: ${String(reason).trim()}`,
  });
}

// ---------------------------------------------------------------------------
// Eligible Report Correction with Mandatory Audit Trail (Never Silent Overwrite)
// ---------------------------------------------------------------------------
export async function correctWorkReportWithAudit({ report, updates, reason }) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  if (!report?.id) throw new Error('Report record is required.');

  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw new Error('Enter a clear audit reason (at least 5 characters) before saving corrections.');
  }

  if (report.walletCredited) {
    throw new Error(
      'This approved report has already been credited to the candidate wallet and is locked to protect financial ledger integrity.'
    );
  }

  const approvedHours = Number(updates.approvedHours ?? report.approvedHours ?? 0);
  const rejectedHours = Number(updates.rejectedHours ?? report.rejectedHours ?? 0);
  const pendingHours = Number(updates.pendingHours ?? report.pendingHours ?? 0);
  const ratePerHour = Number(updates.ratePerHour ?? report.ratePerHour ?? 0);

  if ([approvedHours, rejectedHours, pendingHours, ratePerHour].some((n) => !Number.isFinite(n) || n < 0)) {
    throw new Error('Hours and hourly rate must be valid non-negative numbers.');
  }

  const nextApprovalStatus = String(updates.approvalStatus || report.approvalStatus || 'Pending').trim();
  const nextWorkStatus = String(updates.workStatus || report.workStatus || 'Submitted').trim();
  const nextRemarks = String(updates.remarks ?? report.remarks ?? '').trim();
  const isApproved = nextApprovalStatus.toLowerCase() === 'approved';
  const nextApprovedAmount = isApproved ? Math.round(approvedHours * ratePerHour * 100) / 100 : 0;
  const nextRevision = Number(report.revision || 1) + 1;

  const previousValues = {
    approvedHours: Number(report.approvedHours || 0),
    rejectedHours: Number(report.rejectedHours || 0),
    pendingHours: Number(report.pendingHours || 0),
    ratePerHour: Number(report.ratePerHour || 0),
    approvedAmount: Number(report.approvedAmount ?? report.calculatedAmount ?? 0),
    workStatus: report.workStatus || '',
    approvalStatus: report.approvalStatus || '',
    remarks: report.remarks || '',
    revision: Number(report.revision || 1),
  };

  const newValues = {
    approvedHours,
    rejectedHours,
    pendingHours,
    ratePerHour,
    approvedAmount: nextApprovedAmount,
    workStatus: nextWorkStatus,
    approvalStatus: nextApprovalStatus,
    remarks: nextRemarks,
    revision: nextRevision,
  };

  const batch = writeBatch(db);
  batch.update(doc(db, 'work_reports', report.id), {
    approvedHours,
    rejectedHours,
    pendingHours,
    ratePerHour,
    approvedAmount: nextApprovedAmount,
    calculatedAmount: nextApprovedAmount,
    workStatus: nextWorkStatus,
    approvalStatus: nextApprovalStatus,
    status: nextApprovalStatus,
    remarks: nextRemarks,
    lockedApproved: isApproved,
    revision: nextRevision,
    lastCorrectedByUid: actor.uid,
    lastCorrectedByEmail: actor.email || '',
    lastCorrectionReason: cleanReason,
    updatedAt: serverTimestamp(),
  });

  const revRef = doc(collection(db, 'work_report_revisions'));
  batch.set(revRef, {
    reportId: report.id,
    candidateUid: report.candidateUid,
    candidateId: report.candidateId || '',
    previousValues,
    newValues,
    reason: cleanReason,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    createdAt: serverTimestamp(),
  });

  await batch.commit();

  await logPlatformActivity({
    action: 'WORK_REPORT_CORRECTED',
    targetCollection: 'work_reports',
    targetId: report.id,
    summary: `Corrected work report ${report.id} (rev ${nextRevision}) for ${report.candidateName || report.candidateUid}: ${cleanReason}`,
    metadata: { previousValues, newValues, reason: cleanReason },
  });

  return { revisionId: revRef.id, revision: nextRevision };
}

// ---------------------------------------------------------------------------
// Explicit Super Admin Approved Earnings -> Wallet Credit (Duplicate-Proof)
// ---------------------------------------------------------------------------
export async function creditApprovedReportToWallet({ reportId }) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');
  if (!reportId) throw new Error('Report ID is required.');

  const reportRef = doc(db, 'work_reports', reportId);
  const deterministicTxId = `credit_report_${reportId}`;
  const txRef = doc(db, 'wallet_transactions', deterministicTxId);

  const result = await runTransaction(db, async (tx) => {
    const reportSnap = await tx.get(reportRef);
    if (!reportSnap.exists()) {
      throw new Error('Work report not found.');
    }
    const r = reportSnap.data();

    if (String(r.approvalStatus || '').toLowerCase() !== 'approved') {
      throw new Error('Only Approved work reports can be credited to the candidate wallet.');
    }
    if (r.walletCredited === true) {
      throw new Error('Duplicate credit blocked: this report has already been credited to the candidate wallet.');
    }

    const existingTxSnap = await tx.get(txRef);
    if (existingTxSnap.exists()) {
      throw new Error('Duplicate wallet ledger entry already exists for this report.');
    }

    const approvedHours = Number(r.approvedHours || 0);
    const ratePerHour = Number(r.ratePerHour || 0);
    // Calculate strictly from approvedHours * approved ratePerHour
    const earningInr = Math.round(approvedHours * ratePerHour * 100) / 100;
    const earningPaise = Math.round(earningInr * 100);

    if (earningPaise <= 0) {
      throw new Error('Approved earnings must be greater than ₹0 (set Approved Hours and Rate Per Hour first).');
    }

    const walletRef = doc(db, 'wallet_accounts', r.candidateUid);
    const walletSnap = await tx.get(walletRef);
    const prev = walletSnap.exists() ? walletSnap.data() : {};

    const prevAvailPaise = Number(prev.availableBalancePaise ?? Math.round(Number(prev.availableBalanceInr || 0) * 100));
    const prevEarningsPaise = Number(prev.totalEarningsPaise ?? Math.round(Number(prev.totalEarningsInr || 0) * 100));
    const nextAvailPaise = prevAvailPaise + earningPaise;
    const nextEarningsPaise = prevEarningsPaise + earningPaise;

    tx.set(
      walletRef,
      {
        candidateUid: r.candidateUid,
        candidateId: r.candidateId || '',
        candidateName: r.candidateName || '',
        availableBalancePaise: nextAvailPaise,
        availableBalanceInr: nextAvailPaise / 100,
        totalEarningsPaise: nextEarningsPaise,
        totalEarningsInr: nextEarningsPaise / 100,
        onHoldBalancePaise: Number(prev.onHoldBalancePaise || 0),
        onHoldBalanceInr: Number(prev.onHoldBalancePaise || 0) / 100,
        paidAmountPaise: Number(prev.paidAmountPaise || 0),
        paidAmountInr: Number(prev.paidAmountPaise || 0) / 100,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(txRef, {
      transactionId: deterministicTxId,
      candidateUid: r.candidateUid,
      candidateId: r.candidateId || '',
      candidateName: r.candidateName || '',
      type: 'Approved Work Earning',
      direction: 'CREDIT',
      amountPaise: earningPaise,
      amountInr: earningInr,
      status: 'POSTED',
      sourceReportId: reportId,
      sourceBatchId: r.batchId || '',
      reference: `Report ${r.reportDate || ''} • ${approvedHours}h @ ₹${ratePerHour}/hr`,
      remarks: `${r.projectName || 'Work Report'} (${reportId})`,
      actorUid: actor.uid,
      actorEmail: actor.email || '',
      createdAt: serverTimestamp(),
    });

    tx.update(reportRef, {
      approvedAmount: earningInr,
      calculatedAmount: earningInr,
      walletCredited: true,
      walletCreditTxId: deterministicTxId,
      walletCreditedAt: serverTimestamp(),
      walletCreditedByUid: actor.uid,
      lockedApproved: true,
      updatedAt: serverTimestamp(),
    });

    return { transactionId: deterministicTxId, amountInr: earningInr, candidateUid: r.candidateUid };
  });

  await logPlatformActivity({
    action: 'FINANCE_WALLET_CREDITED_FROM_REPORT',
    targetCollection: 'wallet_transactions',
    targetId: result.transactionId,
    summary: `Credited ₹${result.amountInr} to candidate wallet from approved report ${reportId}.`,
    metadata: result,
  });

  return result;
}
