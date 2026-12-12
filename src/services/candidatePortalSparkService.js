/**
 * FutureZar — Spark-Compatible Candidate Portal Service
 *
 * Security & Architecture Invariants:
 * 1. Real Cloud Firestore reads scoped strictly to the authenticated candidate (`uid`).
 * 2. Zero dummy data, zero hardcoded earnings, zero fake verification claims.
 * 3. PAN is collected strictly for TDS records (optional, NO verification status).
 * 4. Bank details are masked (last 4 digits only) in ordinary UI; full details stored
 *    strictly in `candidate_payout_profiles/{uid}` (owner + Finance/Super Admin read only).
 * 5. Never logs full PAN numbers or full bank account numbers.
 * 6. Minimum withdrawal is ₹1,000; duplicate pending requests are blocked atomically via
 *    `withdrawal_locks/{uid}` + `withdrawal_requests/{id}` in a single Firestore batch.
 * 7. Candidates NEVER write to `wallet_accounts` or `wallet_transactions` or approve withdrawals.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../lib/firebase';

export const MINIMUM_WITHDRAWAL_INR = 1000;

export const WITHDRAWAL_STATUSES = [
  'Requested',
  'Under Review',
  'Approved',
  'Rejected',
  'Processing',
  'Paid',
];

export const ACTIVE_WITHDRAWAL_STATUSES = [
  'Requested',
  'Under Review',
  'Approved',
  'Processing',
  'REQUESTED',
  'UNDER_REVIEW',
  'APPROVED',
  'PROCESSING',
];

export const ACCOUNT_TYPES = ['Savings', 'Current'];

export const DATE_FILTER_PRESETS = [
  { id: 'all', label: 'All Dates' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This Week' },
  { id: 'last_week', label: 'Last Week' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'custom', label: 'Custom Range' },
];

// ---------------------------------------------------------------------------
// Date & Formatting Utilities
// ---------------------------------------------------------------------------
export function toIsoDateString(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return formatLocalYmd(parsed);
    return '';
  }
  if (typeof value?.toDate === 'function') {
    return formatLocalYmd(value.toDate());
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatLocalYmd(value);
  }
  return '';
}

export function serializeTimestamp(val) {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString();
  return null;
}

export function formatLocalYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getPresetDateBounds(preset, referenceDate = new Date()) {
  const ref = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const today = formatLocalYmd(ref);

  if (preset === 'today') {
    return { start: today, end: today };
  }
  if (preset === 'yesterday') {
    const y = new Date(ref);
    y.setDate(y.getDate() - 1);
    const ymd = formatLocalYmd(y);
    return { start: ymd, end: ymd };
  }
  if (preset === 'this_week') {
    const day = ref.getDay(); // 0=Sun..6=Sat -> Monday start
    const diffToMon = day === 0 ? 6 : day - 1;
    const mon = new Date(ref);
    mon.setDate(ref.getDate() - diffToMon);
    return { start: formatLocalYmd(mon), end: today };
  }
  if (preset === 'last_week') {
    const day = ref.getDay();
    const diffToMon = day === 0 ? 6 : day - 1;
    const thisMon = new Date(ref);
    thisMon.setDate(ref.getDate() - diffToMon);
    const lastMon = new Date(thisMon);
    lastMon.setDate(thisMon.getDate() - 7);
    const lastSun = new Date(thisMon);
    lastSun.setDate(thisMon.getDate() - 1);
    return { start: formatLocalYmd(lastMon), end: formatLocalYmd(lastSun) };
  }
  if (preset === 'this_month') {
    const first = new Date(ref.getFullYear(), ref.getMonth(), 1);
    return { start: formatLocalYmd(first), end: today };
  }
  if (preset === 'last_month') {
    const first = new Date(ref.getFullYear(), ref.getMonth() - 1, 1);
    const last = new Date(ref.getFullYear(), ref.getMonth(), 0);
    return { start: formatLocalYmd(first), end: formatLocalYmd(last) };
  }
  return { start: '', end: '' };
}

export function normalizeWorkReport(snapOrObj) {
  const raw = typeof snapOrObj?.data === 'function' ? { id: snapOrObj.id, ...snapOrObj.data() } : { ...snapOrObj };
  const dateYmd =
    toIsoDateString(raw.workDate) ||
    toIsoDateString(raw.reportDate) ||
    toIsoDateString(raw.date) ||
    toIsoDateString(raw.createdAt);

  const submittedHours = Number(raw.submittedHours ?? raw.recordingHours ?? raw.totalHours ?? raw.workingHours ?? 0) || 0;
  const workingHours = Number(raw.workingHours ?? raw.recordingHours ?? raw.totalHours ?? submittedHours) || 0;
  const approvedHours = Number(raw.approvedHours ?? raw.billableHours ?? 0) || 0;
  const rejectedHours = Number(raw.rejectedHours ?? 0) || 0;
  const pendingHours =
    raw.pendingHours !== undefined && raw.pendingHours !== null
      ? Number(raw.pendingHours) || 0
      : Math.max(0, Math.round((submittedHours - approvedHours - rejectedHours) * 10000) / 10000);
  const ratePerHour = Number(raw.ratePerHour ?? raw.applicableHourlyRate ?? raw.hourlyRateInr ?? 0) || 0;

  const approvalStatus = String(
    raw.approvalStatus || raw.status || (approvedHours > 0 ? 'Approved' : 'Pending')
  ).trim();
  const isApproved = approvalStatus.toLowerCase() === 'approved';
  const calculatedAmount = isApproved
    ? raw.approvedAmount !== undefined && raw.approvedAmount !== null
      ? Number(raw.approvedAmount) || 0
      : raw.calculatedAmount !== undefined && raw.calculatedAmount !== null
        ? Number(raw.calculatedAmount) || 0
        : Math.round(approvedHours * ratePerHour * 100) / 100
    : 0;
  const workStatus = String(raw.workStatus || raw.status || approvalStatus || 'Submitted').trim();

  return {
    id: raw.id || raw.reportId || 'RPT',
    candidateUid: raw.candidateUid || '',
    date: dateYmd,
    project: raw.projectName || raw.projectTitle || raw.project || raw.projectId || 'General Work',
    industry: raw.industry || 'General',
    workingHours,
    recordingHours: workingHours,
    submittedHours,
    approvedHours,
    rejectedHours,
    pendingHours,
    ratePerHour,
    calculatedAmount,
    approvedAmount: calculatedAmount,
    workStatus,
    approvalStatus,
    status: raw.status || approvalStatus,
    walletCredited: Boolean(raw.walletCredited),
    externalReportRef: raw.externalReportRef || '',
    remarks: raw.remarks || raw.reviewNotes || raw.notes || '',
    sourceCompany: raw.sourceCompany || '',
    batchId: raw.batchId || raw.sourceBatchId || '',
    createdAtIso: serializeTimestamp(raw.createdAt),
  };
}

export function filterWorkReports(reports = [], filters = {}, referenceDate = new Date()) {
  const {
    datePreset = 'all',
    customStart = '',
    customEnd = '',
    workStatus = 'ALL',
    project = 'ALL',
    industry = 'ALL',
    approvalStatus = 'ALL',
    search = '',
  } = filters;

  const bounds =
    datePreset === 'custom'
      ? { start: customStart || '', end: customEnd || '' }
      : getPresetDateBounds(datePreset, referenceDate);

  const q = String(search || '').trim().toLowerCase();

  return reports.filter((r) => {
    const d = r.date || '';
    if (bounds.start && (!d || d < bounds.start)) return false;
    if (bounds.end && (!d || d > bounds.end)) return false;
    if (workStatus !== 'ALL' && String(r.workStatus || '').toLowerCase() !== workStatus.toLowerCase()) {
      return false;
    }
    if (approvalStatus !== 'ALL' && String(r.approvalStatus || '').toLowerCase() !== approvalStatus.toLowerCase()) {
      return false;
    }
    if (project !== 'ALL' && r.project !== project) return false;
    if (industry !== 'ALL' && r.industry !== industry) return false;
    if (q) {
      const hay = `${r.id} ${r.date} ${r.project} ${r.industry} ${r.workStatus} ${r.approvalStatus} ${r.remarks}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Dashboard Metrics Aggregation (Real Firestore Data Only)
// ---------------------------------------------------------------------------
export function computeCandidateDashboardMetrics(
  { workReports = [], walletAccount = null, withdrawalRequests = [] },
  referenceDate = new Date()
) {
  const todayBounds = getPresetDateBounds('today', referenceDate);
  const weekBounds = getPresetDateBounds('this_week', referenceDate);
  const monthBounds = getPresetDateBounds('this_month', referenceDate);

  let totalWorkingHours = 0;
  let todayWorkingHours = 0;
  let thisWeekWorkingHours = 0;
  let thisMonthWorkingHours = 0;
  let totalApprovedHours = 0;
  let totalRejectedHours = 0;
  let pendingApprovalHours = 0;
  let reportsApprovedEarnings = 0;
  let reportsPendingEarnings = 0;

  for (const r of workReports) {
    const hrs = Number(r.workingHours || 0);
    const appHrs = Number(r.approvedHours || 0);
    const rejHrs = Number(r.rejectedHours || 0);
    const subHrs = Number(r.submittedHours || hrs);
    const isApproved = String(r.approvalStatus || '').toLowerCase() === 'approved';
    const isRejected = String(r.approvalStatus || '').toLowerCase() === 'rejected';

    totalWorkingHours += hrs;
    if (r.date && r.date >= todayBounds.start && r.date <= todayBounds.end) {
      todayWorkingHours += hrs;
    }
    if (r.date && r.date >= weekBounds.start && r.date <= weekBounds.end) {
      thisWeekWorkingHours += hrs;
    }
    if (r.date && r.date >= monthBounds.start && r.date <= monthBounds.end) {
      thisMonthWorkingHours += hrs;
    }

    totalApprovedHours += appHrs;
    totalRejectedHours += rejHrs;
    if (!isApproved && !isRejected) {
      const pendingHrs =
        r.pendingHours !== undefined && r.pendingHours !== null
          ? Number(r.pendingHours) || 0
          : Math.max(0, subHrs - appHrs - rejHrs);
      pendingApprovalHours += pendingHrs;
      reportsPendingEarnings += pendingHrs * Number(r.ratePerHour || 0);
    }
    if (isApproved) {
      reportsApprovedEarnings += Number(r.calculatedAmount || 0);
    }
  }

  const paiseToInr = (paise) => Math.round(Number(paise || 0)) / 100;

  const availableWalletBalance = walletAccount
    ? walletAccount.availableBalanceInr !== undefined
      ? Number(walletAccount.availableBalanceInr) || 0
      : paiseToInr(walletAccount.availableBalancePaise)
    : 0;

  const totalApprovedEarnings = walletAccount
    ? walletAccount.totalEarningsInr !== undefined
      ? Number(walletAccount.totalEarningsInr) || 0
      : walletAccount.totalEarningsPaise !== undefined
        ? paiseToInr(walletAccount.totalEarningsPaise)
        : reportsApprovedEarnings
    : reportsApprovedEarnings;

  const pendingEarnings = walletAccount
    ? walletAccount.pendingAmountInr !== undefined
      ? Number(walletAccount.pendingAmountInr) || 0
      : walletAccount.pendingAmountPaise !== undefined
        ? paiseToInr(walletAccount.pendingAmountPaise)
        : reportsPendingEarnings
    : reportsPendingEarnings;

  let totalAmountWithdrawn = 0;
  let pendingWithdrawalAmount = 0;
  let rejectedWithdrawalAmount = 0;

  for (const w of withdrawalRequests) {
    const amt =
      w.amountInr !== undefined && w.amountInr !== null
        ? Number(w.amountInr) || 0
        : paiseToInr(w.amountPaise);
    const st = String(w.status || '').toLowerCase();
    if (st === 'paid') {
      totalAmountWithdrawn += amt;
    } else if (st === 'rejected') {
      rejectedWithdrawalAmount += amt;
    } else if (['requested', 'under review', 'under_review', 'approved', 'processing'].includes(st)) {
      pendingWithdrawalAmount += amt;
    }
  }

  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  return {
    totalWorkingHours: round2(totalWorkingHours),
    todayWorkingHours: round2(todayWorkingHours),
    thisWeekWorkingHours: round2(thisWeekWorkingHours),
    thisMonthWorkingHours: round2(thisMonthWorkingHours),
    totalApprovedHours: round2(totalApprovedHours),
    totalRejectedHours: round2(totalRejectedHours),
    pendingApprovalHours: round2(pendingApprovalHours),
    totalApprovedEarnings: round2(totalApprovedEarnings),
    pendingEarnings: round2(pendingEarnings),
    availableWalletBalance: round2(availableWalletBalance),
    totalAmountWithdrawn: round2(totalAmountWithdrawn),
    pendingWithdrawalAmount: round2(pendingWithdrawalAmount),
    rejectedWithdrawalAmount: round2(rejectedWithdrawalAmount),
  };
}

// ---------------------------------------------------------------------------
// PAN (TDS Only — No Verification) & Bank Transfer Details Masking/Validation
// ---------------------------------------------------------------------------
export function validatePanNumber(rawPan = '') {
  const clean = String(rawPan || '').trim().toUpperCase();
  if (!clean) return { valid: true, normalized: '', error: '' }; // Optional
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(clean)) {
    return {
      valid: false,
      normalized: clean,
      error: 'Enter a valid 10-character PAN (e.g., ABCDE1234F).',
    };
  }
  return { valid: true, normalized: clean, error: '' };
}

export function maskPanNumber(rawPan = '') {
  const clean = String(rawPan || '').trim().toUpperCase();
  if (!clean || clean.length < 4) return '';
  return `${clean.slice(0, 2)}${'X'.repeat(Math.max(0, clean.length - 4))}${clean.slice(-2)}`;
}

export function maskBankAccountNumber(rawAccount = '') {
  const digits = String(rawAccount || '').replace(/\s+/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return `XXXX ${digits}`;
  const last4 = digits.slice(-4);
  return `XXXX XXXX ${last4}`;
}

export function validateBankTransferForm({
  accountHolderName = '',
  bankName = '',
  accountNumber = '',
  confirmAccountNumber = '',
  ifscCode = '',
  accountType = 'Savings',
  bankConsentAccepted = false,
}) {
  const errors = {};
  const holder = String(accountHolderName || '').trim();
  const bank = String(bankName || '').trim();
  const acc = String(accountNumber || '').replace(/\s+/g, '');
  const confirmAcc = String(confirmAccountNumber || '').replace(/\s+/g, '');
  const ifsc = String(ifscCode || '').trim().toUpperCase();

  if (holder.length < 2) errors.accountHolderName = 'Account holder name is required.';
  if (bank.length < 2) errors.bankName = 'Bank name is required.';
  if (!/^\d{9,18}$/.test(acc)) {
    errors.accountNumber = 'Enter a valid bank account number (9 to 18 digits).';
  }
  if (!confirmAcc || acc !== confirmAcc) {
    errors.confirmAccountNumber = 'Confirm Account Number must exactly match Account Number.';
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    errors.ifscCode = 'Enter a valid 11-character IFSC code (e.g., SBIN0001234).';
  }
  if (!ACCOUNT_TYPES.includes(accountType)) {
    errors.accountType = 'Select Savings or Current account type.';
  }
  if (!bankConsentAccepted) {
    errors.bankConsentAccepted = 'Please confirm consent to use these bank details for payment transfers.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized: {
      accountHolderName: holder,
      bankName: bank,
      accountNumber: acc,
      maskedAccountNumber: maskBankAccountNumber(acc),
      ifscCode: ifsc,
      accountType,
      bankConsentAccepted: Boolean(bankConsentAccepted),
    },
  };
}

// ---------------------------------------------------------------------------
// Withdrawal Validation (₹1,000 Minimum, Balance Guard, Duplicate Guard)
// ---------------------------------------------------------------------------
export function validateWithdrawalRequest({
  amountInr,
  availableBalanceInr,
  bankReady,
  hasActivePendingWithdrawal,
}) {
  const amount = Number(amountInr);
  if (!bankReady) {
    return {
      valid: false,
      error: 'Please save your Bank Details in My Profile before requesting a withdrawal.',
    };
  }
  if (hasActivePendingWithdrawal) {
    return {
      valid: false,
      error:
        'You already have an active withdrawal request in progress. Wait until it is completed or rejected before submitting another.',
    };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { valid: false, error: 'Enter a valid withdrawal amount.' };
  }
  if (amount < MINIMUM_WITHDRAWAL_INR) {
    return {
      valid: false,
      error: `Minimum withdrawal request amount is ₹${MINIMUM_WITHDRAWAL_INR.toLocaleString('en-IN')}.`,
    };
  }
  if (Math.round(amount * 100) > Math.round(Number(availableBalanceInr || 0) * 100)) {
    return {
      valid: false,
      error: `Requested amount exceeds your available withdrawable balance (₹${Number(availableBalanceInr || 0).toLocaleString('en-IN')}).`,
    };
  }
  return {
    valid: true,
    amountInr: Math.round(amount * 100) / 100,
    amountPaise: Math.round(amount * 100),
    error: '',
  };
}

// ---------------------------------------------------------------------------
// CSV Export Helper
// ---------------------------------------------------------------------------
function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCandidateReportsCsv(reports = []) {
  const headers = [
    'Report ID',
    'Date',
    'Project / Work',
    'Industry',
    'Working Hours',
    'Submitted Hours',
    'Approved Hours',
    'Rate Per Hour (INR)',
    'Calculated Amount (INR)',
    'Work Status',
    'Approval Status',
    'Remarks',
  ];
  const rows = reports.map((r) => [
    r.id,
    r.date,
    r.project,
    r.industry,
    r.workingHours,
    r.submittedHours,
    r.approvedHours,
    r.ratePerHour,
    r.calculatedAmount,
    r.workStatus,
    r.approvalStatus,
    r.remarks,
  ]);
  return [headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\r\n');
}

export function triggerCsvDownload(csvContent, filename) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Live Cloud Firestore Data Loaders & Mutations (Spark-Native)
// ---------------------------------------------------------------------------
export async function fetchCandidatePortalBundle(uid) {
  if (!db || !uid) {
    return {
      ok: false,
      profile: null,
      payoutProfile: null,
      workReports: [],
      walletAccount: null,
      walletTransactions: [],
      withdrawalRequests: [],
      hasActiveWithdrawalLock: false,
      errorMessage: 'Authentication required to load candidate portal records.',
    };
  }

  const [
    profileSnap,
    payoutSnap,
    reportsSnap,
    walletSnap,
    txSnap,
    wdSnap,
    lockSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'candidates', uid)).catch(() => null),
    getDoc(doc(db, 'candidate_payout_profiles', uid)).catch(() => null),
    getDocs(query(collection(db, 'work_reports'), where('candidateUid', '==', uid), limit(300))).catch(() => ({
      docs: [],
    })),
    getDoc(doc(db, 'wallet_accounts', uid)).catch(() => null),
    getDocs(query(collection(db, 'wallet_transactions'), where('candidateUid', '==', uid), limit(250))).catch(() => ({
      docs: [],
    })),
    getDocs(query(collection(db, 'withdrawal_requests'), where('candidateUid', '==', uid), limit(150))).catch(() => ({
      docs: [],
    })),
    getDoc(doc(db, 'withdrawal_locks', uid)).catch(() => null),
  ]);

  const workReports = reportsSnap.docs
    .map(normalizeWorkReport)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  const walletTransactions = txSnap.docs
    .map((d) => {
      const data = d.data() || {};
      const amountInr =
        data.amountInr !== undefined && data.amountInr !== null
          ? Number(data.amountInr) || 0
          : Math.round(Number(data.amountPaise || 0)) / 100;
      return {
        id: data.transactionId || d.id,
        docId: d.id,
        dateTime: serializeTimestamp(data.createdAt) || data.dateTime || '',
        amountInr,
        type: data.type || 'Transaction',
        status: data.status || 'POSTED',
        reference: data.reference || data.paymentReference || data.description || data.remarks || '—',
        remarks: data.remarks || data.description || '',
      };
    })
    .sort((a, b) => String(b.dateTime || '').localeCompare(String(a.dateTime || '')));

  const withdrawalRequests = wdSnap.docs
    .map((d) => {
      const data = d.data() || {};
      const amountInr =
        data.amountInr !== undefined && data.amountInr !== null
          ? Number(data.amountInr) || 0
          : Math.round(Number(data.amountPaise || 0)) / 100;
      return {
        id: d.id,
        candidateUid: data.candidateUid || uid,
        candidateId: data.candidateId || '',
        candidateName: data.candidateName || '',
        amountInr,
        amountPaise: Number(data.amountPaise || Math.round(amountInr * 100)),
        bankName: data.bankName || '',
        maskedAccountNumber: data.maskedAccountNumber || '',
        ifscCode: data.ifscCode || '',
        status: data.status || 'Requested',
        remarks: data.remarks || '',
        rejectionReason: data.rejectionReason || '',
        paymentReference: data.paymentReference || '',
        requestedAt: serializeTimestamp(data.requestedAt) || serializeTimestamp(data.createdAt) || '',
        paidAt: serializeTimestamp(data.paidAt) || '',
      };
    })
    .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));

  const payoutRaw = payoutSnap?.exists() ? payoutSnap.data() : null;
  // Expose masked summary for ordinary UI (never print raw PAN/account to console)
  const payoutProfile = payoutRaw
    ? {
        hasPan: Boolean(payoutRaw.panNumber || payoutRaw.panMasked),
        panMasked: payoutRaw.panMasked || maskPanNumber(payoutRaw.panNumber || ''),
        panConsentAccepted: Boolean(payoutRaw.panConsentAccepted),
        panUpdatedAt: serializeTimestamp(payoutRaw.panUpdatedAt),
        bankReady: Boolean(payoutRaw.bankReady && payoutRaw.maskedAccountNumber && payoutRaw.ifscCode),
        accountHolderName: payoutRaw.accountHolderName || '',
        bankName: payoutRaw.bankName || '',
        maskedAccountNumber: payoutRaw.maskedAccountNumber || maskBankAccountNumber(payoutRaw.accountNumber || ''),
        ifscCode: payoutRaw.ifscCode || '',
        accountType: payoutRaw.accountType || 'Savings',
        bankConsentAccepted: Boolean(payoutRaw.bankConsentAccepted),
        bankUpdatedAt: serializeTimestamp(payoutRaw.bankUpdatedAt),
      }
    : null;

  return {
    ok: true,
    profileExists: Boolean(profileSnap?.exists()),
    profile: profileSnap?.exists() ? { id: profileSnap.id, ...profileSnap.data() } : null,
    payoutProfile,
    workReports,
    walletAccount: walletSnap?.exists() ? { id: walletSnap.id, ...walletSnap.data() } : null,
    walletTransactions,
    withdrawalRequests,
    hasActiveWithdrawalLock: Boolean(lockSnap?.exists()),
  };
}

/**
 * Saves optional PAN details strictly for TDS records (NO verification performed or claimed).
 */
export async function saveCandidatePanForTds(uid, { panNumber, panConsentAccepted }) {
  if (!db || !uid) throw new Error('Authentication is required.');
  const check = validatePanNumber(panNumber);
  if (!check.valid) throw new Error(check.error);
  if (check.normalized && !panConsentAccepted) {
    throw new Error('Please accept the TDS privacy consent notice before saving PAN details.');
  }

  const ref = doc(db, 'candidate_payout_profiles', uid);
  await setDoc(
    ref,
    {
      candidateUid: uid,
      panNumber: check.normalized,
      panMasked: check.normalized ? maskPanNumber(check.normalized) : '',
      panConsentAccepted: Boolean(check.normalized && panConsentAccepted),
      panUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return {
    ok: true,
    panMasked: check.normalized ? maskPanNumber(check.normalized) : '',
  };
}

/**
 * Saves Bank Transfer details in Finance/Super-Admin-restricted `candidate_payout_profiles/{uid}`.
 * Stores masked last-4 account number for normal display; never logs raw account number.
 */
export async function saveCandidateBankTransferDetails(uid, formInput) {
  if (!db || !uid) throw new Error('Authentication is required.');
  const check = validateBankTransferForm(formInput);
  if (!check.valid) {
    const firstErr = Object.values(check.errors)[0] || 'Invalid bank details.';
    throw new Error(firstErr);
  }

  const ref = doc(db, 'candidate_payout_profiles', uid);
  await setDoc(
    ref,
    {
      candidateUid: uid,
      accountHolderName: check.normalized.accountHolderName,
      bankName: check.normalized.bankName,
      accountNumber: check.normalized.accountNumber,
      maskedAccountNumber: check.normalized.maskedAccountNumber,
      ifscCode: check.normalized.ifscCode,
      accountType: check.normalized.accountType,
      bankConsentAccepted: true,
      bankReady: true,
      bankUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return {
    ok: true,
    maskedAccountNumber: check.normalized.maskedAccountNumber,
  };
}

/**
 * Submits a candidate withdrawal request (`status: 'Requested'`) atomically paired with
 * `withdrawal_locks/{uid}` to enforce ₹1,000 minimum, balance ceiling, bank readiness,
 * and duplicate-request prevention at BOTH client and Firestore Security Rules layers.
 * NEVER mutates `wallet_accounts` or `wallet_transactions` from the candidate browser.
 */
export async function submitCandidateWithdrawal({
  uid,
  candidateId = '',
  candidateName = '',
  amountInr,
  availableBalanceInr,
  payoutProfile,
  existingWithdrawals = [],
  hasActiveWithdrawalLock = false,
  remarks = '',
}) {
  if (!db || !uid) throw new Error('Authentication is required.');

  const hasPending =
    Boolean(hasActiveWithdrawalLock) ||
    existingWithdrawals.some((w) => ACTIVE_WITHDRAWAL_STATUSES.includes(String(w.status || '')));

  const check = validateWithdrawalRequest({
    amountInr,
    availableBalanceInr,
    bankReady: Boolean(payoutProfile?.bankReady),
    hasActivePendingWithdrawal: hasPending,
  });

  if (!check.valid) throw new Error(check.error);

  const wdRef = doc(collection(db, 'withdrawal_requests'));
  const lockRef = doc(db, 'withdrawal_locks', uid);
  const batch = writeBatch(db);

  batch.set(lockRef, {
    candidateUid: uid,
    withdrawalId: wdRef.id,
    amountInr: check.amountInr,
    createdAt: serverTimestamp(),
  });

  batch.set(wdRef, {
    candidateUid: uid,
    candidateId: String(candidateId || uid.slice(0, 12)),
    candidateName: String(candidateName || 'Candidate'),
    amountInr: check.amountInr,
    amountPaise: check.amountPaise,
    bankName: payoutProfile.bankName || '',
    maskedAccountNumber: payoutProfile.maskedAccountNumber || '',
    ifscCode: payoutProfile.ifscCode || '',
    status: 'Requested',
    remarks: String(remarks || '').trim().slice(0, 300),
    requestedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();
  return { ok: true, withdrawalId: wdRef.id, amountInr: check.amountInr };
}
