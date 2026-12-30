/**
 * FutureZar — Advanced Video QC Segment Engine, Payment Calculator & Multi-Currency FX Core
 *
 * Shared pure module used by BOTH:
 * - Cloudflare Worker (`videoQcSegmentService.js`) for server-authoritative validation,
 *   finalization, and central wallet/work_report payout calculation.
 * - React QC Studio (`AdvancedQcTimelinePlayer.jsx` & `SegmentQcStudioModal.jsx`) and
 *   Candidate/Admin project views for live segment editing and country-aware currency display.
 *
 * Precision & Financial Invariants:
 * 1. All segment start/end/duration math uses integer MILLISECONDS (`startMs`, `endMs`, `durationMs`).
 *    NEVER computes payment from rounded display timestamps.
 * 2. Original video files and original submitted durations are NEVER modified.
 * 3. Pending segments NEVER earn payment and NEVER count as approved.
 * 4. All project rates are authored and accounted in Indian Rupees (INR ₹); multi-currency display
 *    converts from INR using daily FX rates based on viewer country while preserving INR as truth.
 */

export const SEGMENT_DECISIONS = ['APPROVED', 'REJECTED', 'PENDING'];

export const QC_SUBMISSION_STATUSES = [
  'PENDING_QC', // Awaiting QC
  'ASSIGNED',
  'UNDER_REVIEW', // In Review
  'PARTIALLY_APPROVED',
  'APPROVED',
  'REJECTED',
  'REVISION_REQUESTED',
  'RE_SUBMITTED',
  'RE_REVIEW_REQUIRED',
];

export const PAYMENT_MODELS = [
  { id: 'PER_APPROVED_HOUR', label: 'Per Approved Hour (INR / hr) — Recommended' },
  { id: 'PER_APPROVED_MINUTE', label: 'Per Approved Minute (INR / min)' },
  { id: 'PER_APPROVED_SECOND', label: 'Per Approved Second (INR / sec)' },
  { id: 'PER_APPROVED_VIDEO', label: 'Per Fully Approved Video (Flat INR)' },
  { id: 'FIXED_AMOUNT', label: 'Fixed Amount per Approved Task (Flat INR)' },
];

export const DEFAULT_PROJECT_QC_POLICY = {
  minApprovedPct: 50, // Configurable per project (never globally hardcoded)
  minApprovedDurationSec: 0,
  allowPartialApproval: true,
  partialApprovalEarnsPayment: true,
  allowRejectedResubmit: true,
  maxQcAttempts: 3,
  reReviewRequiredBelowPct: 0,
};

export const DEFAULT_QC_REJECTION_REASONS = [
  { id: 'blurry_video', label: 'Blurry Video', active: true, projectId: '' },
  { id: 'camera_shake', label: 'Camera Shake', active: true, projectId: '' },
  { id: 'face_not_visible', label: 'Face Not Visible', active: true, projectId: '' },
  { id: 'incorrect_angle', label: 'Incorrect Recording Angle', active: true, projectId: '' },
  { id: 'poor_lighting', label: 'Poor Lighting', active: true, projectId: '' },
  { id: 'incorrect_recording', label: 'Incorrect Recording', active: true, projectId: '' },
  { id: 'background_distraction', label: 'Background Distraction', active: true, projectId: '' },
  { id: 'audio_problem', label: 'Audio Problem', active: true, projectId: '' },
  { id: 'instructions_not_followed', label: 'Task Instructions Not Followed', active: true, projectId: '' },
  { id: 'invalid_content', label: 'Invalid Content', active: true, projectId: '' },
  { id: 'other', label: 'Other', active: true, projectId: '' },
];

export const COUNTRY_TO_CURRENCY = {
  IN: { code: 'INR', symbol: '₹', locale: 'en-IN' },
  US: { code: 'USD', symbol: '$', locale: 'en-US' },
  GB: { code: 'GBP', symbol: '£', locale: 'en-GB' },
  AE: { code: 'AED', symbol: 'AED ', locale: 'en-AE' },
  CA: { code: 'CAD', symbol: 'C$', locale: 'en-CA' },
  AU: { code: 'AUD', symbol: 'A$', locale: 'en-AU' },
  SG: { code: 'SGD', symbol: 'S$', locale: 'en-SG' },
  DE: { code: 'EUR', symbol: '€', locale: 'de-DE' },
  FR: { code: 'EUR', symbol: '€', locale: 'fr-FR' },
  ES: { code: 'EUR', symbol: '€', locale: 'es-ES' },
  IT: { code: 'EUR', symbol: '€', locale: 'it-IT' },
  NL: { code: 'EUR', symbol: '€', locale: 'nl-NL' },
  IE: { code: 'EUR', symbol: '€', locale: 'en-IE' },
  PT: { code: 'EUR', symbol: '€', locale: 'pt-PT' },
  JP: { code: 'JPY', symbol: '¥', locale: 'ja-JP' },
  KR: { code: 'KRW', symbol: '₩', locale: 'ko-KR' },
  CN: { code: 'CNY', symbol: '¥', locale: 'zh-CN' },
  SA: { code: 'SAR', symbol: 'SAR ', locale: 'en-SA' },
  QA: { code: 'QAR', symbol: 'QAR ', locale: 'en-QA' },
  KW: { code: 'KWD', symbol: 'KWD ', locale: 'en-KW' },
  BR: { code: 'BRL', symbol: 'R$', locale: 'pt-BR' },
  MX: { code: 'MXN', symbol: 'MX$', locale: 'es-MX' },
  ID: { code: 'IDR', symbol: 'Rp ', locale: 'id-ID' },
  TH: { code: 'THB', symbol: '฿', locale: 'th-TH' },
  VN: { code: 'VND', symbol: '₫', locale: 'vi-VN' },
  PH: { code: 'PHP', symbol: '₱', locale: 'en-PH' },
  MY: { code: 'MYR', symbol: 'RM ', locale: 'ms-MY' },
  PK: { code: 'PKR', symbol: 'Rs ', locale: 'en-PK' },
  BD: { code: 'BDT', symbol: '৳', locale: 'bn-BD' },
  NP: { code: 'NPR', symbol: 'NPR ', locale: 'ne-NP' },
  LK: { code: 'LKR', symbol: 'LKR ', locale: 'en-LK' },
  ZA: { code: 'ZAR', symbol: 'R ', locale: 'en-ZA' },
  NG: { code: 'NGN', symbol: '₦', locale: 'en-NG' },
  KE: { code: 'KES', symbol: 'KSh ', locale: 'en-KE' },
  EG: { code: 'EGP', symbol: 'E£', locale: 'en-EG' },
  TR: { code: 'TRY', symbol: '₺', locale: 'tr-TR' },
  RU: { code: 'RUB', symbol: '₽', locale: 'ru-RU' },
  CH: { code: 'CHF', symbol: 'CHF ', locale: 'de-CH' },
  NZ: { code: 'NZD', symbol: 'NZ$', locale: 'en-NZ' },
};

// Safe fallback INR-base rates used ONLY when live daily FX feed is unreachable
export const FALLBACK_INR_FX_RATES = {
  INR: 1,
  USD: 0.0117,
  EUR: 0.0108,
  GBP: 0.0092,
  AED: 0.043,
  CAD: 0.0164,
  AUD: 0.0182,
  SGD: 0.0158,
  JPY: 1.81,
  KRW: 16.4,
  CNY: 0.085,
  SAR: 0.0439,
  QAR: 0.0426,
  KWD: 0.0036,
  BRL: 0.068,
  MXN: 0.235,
  IDR: 186.0,
  THB: 0.40,
  VND: 298.0,
  PHP: 0.68,
  MYR: 0.052,
  PKR: 3.26,
  BDT: 1.40,
  NPR: 1.60,
  LKR: 3.45,
  ZAR: 0.21,
  NGN: 18.5,
  KES: 1.51,
  EGP: 0.58,
  TRY: 0.41,
  RUB: 1.12,
  CHF: 0.0104,
  NZD: 0.0198,
};

export function resolveCurrencyForCountry(countryIso2 = 'IN') {
  const iso = String(countryIso2 || 'IN').trim().toUpperCase();
  return COUNTRY_TO_CURRENCY[iso] || { code: 'USD', symbol: '$', locale: 'en-US' };
}

/**
 * Converts an INR amount to the viewer's country currency using daily INR-base FX rates.
 * Always keeps INR as authoritative source value.
 */
export function convertInrForCountry(amountInr, countryIso2 = 'IN', fxRates = FALLBACK_INR_FX_RATES) {
  const inr = Number(amountInr);
  if (!Number.isFinite(inr) || inr < 0) {
    return {
      amountInr: 0,
      currencyCode: 'INR',
      convertedAmount: 0,
      rateUsed: 1,
      formattedLocal: '₹0',
      formattedInr: '₹0',
      displayLabel: '₹0',
    };
  }

  const target = resolveCurrencyForCountry(countryIso2);
  const rates = fxRates && typeof fxRates === 'object' ? fxRates : FALLBACK_INR_FX_RATES;
  const rate =
    target.code === 'INR'
      ? 1
      : Number(rates[target.code]) || Number(FALLBACK_INR_FX_RATES[target.code]) || 0;

  const formattedInr = `₹${inr.toLocaleString('en-IN', {
    minimumFractionDigits: inr % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

  if (target.code === 'INR' || !Number.isFinite(rate) || rate <= 0) {
    return {
      amountInr: Math.round(inr * 100) / 100,
      currencyCode: 'INR',
      convertedAmount: Math.round(inr * 100) / 100,
      rateUsed: 1,
      formattedLocal: formattedInr,
      formattedInr,
      displayLabel: formattedInr,
    };
  }

  const converted = Math.round(inr * rate * 100) / 100;
  const zeroDec = ['JPY', 'KRW', 'IDR', 'VND'].includes(target.code);
  const formattedLocal = `${target.symbol}${converted.toLocaleString(target.locale || 'en-US', {
    minimumFractionDigits: zeroDec ? 0 : 2,
    maximumFractionDigits: zeroDec ? 0 : 2,
  })}`;

  return {
    amountInr: Math.round(inr * 100) / 100,
    currencyCode: target.code,
    convertedAmount: converted,
    rateUsed: rate,
    formattedLocal,
    formattedInr,
    displayLabel: `${formattedLocal} (${formattedInr} INR)`,
  };
}

export function makeSegmentId(prefix = 'seg') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatMsTimestamp(ms = 0, includeMs = false) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const totalSec = Math.floor(safe / 1000);
  const remMs = safe % 1000;
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const base =
    hrs > 0
      ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return includeMs ? `${base}.${String(remMs).padStart(3, '0')}` : base;
}

export function normalizeProjectQcPolicy(raw = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const minPct = Number(src.minApprovedPct);
  const minSec = Number(src.minApprovedDurationSec);
  const maxAttempts = Number(src.maxQcAttempts);
  const reRevPct = Number(src.reReviewRequiredBelowPct);
  return {
    minApprovedPct: Number.isFinite(minPct) && minPct >= 0 && minPct <= 100 ? minPct : DEFAULT_PROJECT_QC_POLICY.minApprovedPct,
    minApprovedDurationSec: Number.isFinite(minSec) && minSec >= 0 ? Math.round(minSec) : 0,
    allowPartialApproval: src.allowPartialApproval !== false,
    partialApprovalEarnsPayment: src.partialApprovalEarnsPayment !== false,
    allowRejectedResubmit: src.allowRejectedResubmit !== false,
    maxQcAttempts: Number.isFinite(maxAttempts) && maxAttempts >= 1 ? Math.round(maxAttempts) : 3,
    reReviewRequiredBelowPct: Number.isFinite(reRevPct) && reRevPct >= 0 && reRevPct <= 100 ? reRevPct : 0,
  };
}

/**
 * Normalizes and sorts segments into a clean timeline covering [0, totalDurationMs] with integer ms.
 */
export function normalizeSegments(segments = [], totalDurationMs = 0, meta = {}) {
  const total = Math.max(0, Math.round(Number(totalDurationMs) || 0));
  if (total <= 0) return [];
  if (!Array.isArray(segments) || segments.length === 0) {
    return [
      {
        segmentId: makeSegmentId('seg'),
        submissionId: String(meta.submissionId || ''),
        candidateUid: String(meta.candidateUid || ''),
        candidateId: String(meta.candidateId || ''),
        projectId: String(meta.projectId || ''),
        taskId: String(meta.taskId || ''),
        startMs: 0,
        endMs: total,
        durationMs: total,
        decision: 'PENDING',
        rejectionReason: '',
        reviewerComment: '',
        reviewerId: '',
        reviewedAtIso: '',
        version: Number(meta.version || 1),
      },
    ];
  }

  return [...segments]
    .map((s) => {
      const startMs = Math.max(0, Math.min(total, Math.round(Number(s.startMs) || 0)));
      const endMs = Math.max(0, Math.min(total, Math.round(Number(s.endMs) || 0)));
      const dec = String(s.decision || 'PENDING').toUpperCase();
      return {
        segmentId: String(s.segmentId || makeSegmentId('seg')),
        submissionId: String(s.submissionId || meta.submissionId || ''),
        candidateUid: String(s.candidateUid || meta.candidateUid || ''),
        candidateId: String(s.candidateId || meta.candidateId || ''),
        projectId: String(s.projectId || meta.projectId || ''),
        taskId: String(s.taskId || meta.taskId || ''),
        startMs,
        endMs,
        durationMs: Math.max(0, endMs - startMs),
        decision: SEGMENT_DECISIONS.includes(dec) ? dec : 'PENDING',
        rejectionReason: dec === 'REJECTED' ? String(s.rejectionReason || '').trim().slice(0, 160) : '',
        reviewerComment: String(s.reviewerComment || '').trim().slice(0, 500),
        reviewerId: String(s.reviewerId || '').trim(),
        reviewedAtIso: String(s.reviewedAtIso || '').trim(),
        version: Math.max(1, Math.round(Number(s.version || meta.version || 1))),
      };
    })
    .filter((s) => s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs);
}

/**
 * Applies a newly marked range [startMs, endMs] onto an existing contiguous timeline,
 * automatically trimming/splitting overlapping segments so ZERO overlaps or gaps ever occur!
 */
export function applySegmentMark(
  existingSegments = [],
  {
    startMs,
    endMs,
    decision = 'APPROVED',
    rejectionReason = '',
    reviewerComment = '',
    reviewerId = '',
    reviewedAtIso = new Date().toISOString(),
    totalDurationMs,
    meta = {},
  }
) {
  const total = Math.max(1, Math.round(Number(totalDurationMs) || 0));
  const sMs = Math.max(0, Math.min(total, Math.round(Number(startMs) || 0)));
  const eMs = Math.max(0, Math.min(total, Math.round(Number(endMs) || 0)));
  if (eMs <= sMs) return normalizeSegments(existingSegments, total, meta);

  const dec = SEGMENT_DECISIONS.includes(String(decision).toUpperCase())
    ? String(decision).toUpperCase()
    : 'APPROVED';

  const current = normalizeSegments(existingSegments, total, meta);
  const next = [];

  for (const seg of current) {
    // Completely before or after new mark -> keep untouched
    if (seg.endMs <= sMs || seg.startMs >= eMs) {
      next.push(seg);
      continue;
    }
    // Left remnant before new mark
    if (seg.startMs < sMs) {
      next.push({
        ...seg,
        segmentId: makeSegmentId('seg'),
        endMs: sMs,
        durationMs: sMs - seg.startMs,
      });
    }
    // Right remnant after new mark
    if (seg.endMs > eMs) {
      next.push({
        ...seg,
        segmentId: makeSegmentId('seg'),
        startMs: eMs,
        durationMs: seg.endMs - eMs,
      });
    }
  }

  next.push({
    segmentId: makeSegmentId('seg'),
    submissionId: String(meta.submissionId || ''),
    candidateUid: String(meta.candidateUid || ''),
    candidateId: String(meta.candidateId || ''),
    projectId: String(meta.projectId || ''),
    taskId: String(meta.taskId || ''),
    startMs: sMs,
    endMs: eMs,
    durationMs: eMs - sMs,
    decision: dec,
    rejectionReason: dec === 'REJECTED' ? String(rejectionReason || '').trim().slice(0, 160) : '',
    reviewerComment: String(reviewerComment || '').trim().slice(0, 500),
    reviewerId: String(reviewerId || ''),
    reviewedAtIso: dec === 'PENDING' ? '' : String(reviewedAtIso || new Date().toISOString()),
    version: Number(meta.version || 1),
  });

  next.sort((a, b) => a.startMs - b.startMs);
  return next;
}

/**
 * Splits a single segment into two contiguous segments at `splitMs`.
 */
export function splitSegmentAt(segments = [], segmentId, splitMs) {
  const split = Math.round(Number(splitMs) || 0);
  const out = [];
  for (const seg of segments) {
    if (seg.segmentId !== segmentId || split <= seg.startMs || split >= seg.endMs) {
      out.push(seg);
      continue;
    }
    out.push({
      ...seg,
      segmentId: makeSegmentId('seg'),
      endMs: split,
      durationMs: split - seg.startMs,
    });
    out.push({
      ...seg,
      segmentId: makeSegmentId('seg'),
      startMs: split,
      durationMs: seg.endMs - split,
    });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Merges two adjacent segments (same or chosen decision) cleanly without gaps.
 */
export function mergeAdjacentSegments(segments = [], segIdA, segIdB) {
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
  const idxA = sorted.findIndex((s) => s.segmentId === segIdA);
  const idxB = sorted.findIndex((s) => s.segmentId === segIdB);
  if (idxA === -1 || idxB === -1 || Math.abs(idxA - idxB) !== 1) return sorted;

  const firstIdx = Math.min(idxA, idxB);
  const first = sorted[firstIdx];
  const second = sorted[firstIdx + 1];
  if (first.endMs !== second.startMs) return sorted;

  const merged = {
    ...first,
    segmentId: makeSegmentId('seg'),
    endMs: second.endMs,
    durationMs: second.endMs - first.startMs,
    reviewerComment: [first.reviewerComment, second.reviewerComment].filter(Boolean).join(' | ').slice(0, 500),
  };
  return [...sorted.slice(0, firstIdx), merged, ...sorted.slice(firstIdx + 2)];
}

/**
 * Updates a segment's start/end boundary and smoothly adjusts adjacent segments to keep continuity.
 */
export function updateSegmentBounds(segments = [], segmentId, { startMs, endMs, totalDurationMs }) {
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
  const idx = sorted.findIndex((s) => s.segmentId === segmentId);
  if (idx === -1) return sorted;

  const total = Math.max(1, Math.round(Number(totalDurationMs) || sorted[sorted.length - 1]?.endMs || 1));
  const minStart = idx === 0 ? 0 : sorted[idx - 1].startMs + 100;
  const maxEnd = idx === sorted.length - 1 ? total : sorted[idx + 1].endMs - 100;

  const nextStart =
    startMs !== undefined
      ? Math.max(idx === 0 ? 0 : minStart, Math.min(sorted[idx].endMs - 100, Math.round(Number(startMs))))
      : sorted[idx].startMs;
  const nextEnd =
    endMs !== undefined
      ? Math.min(idx === sorted.length - 1 ? total : maxEnd, Math.max(nextStart + 100, Math.round(Number(endMs))))
      : sorted[idx].endMs;

  if (nextEnd <= nextStart) return sorted;

  const copy = sorted.map((s) => ({ ...s }));
  copy[idx].startMs = nextStart;
  copy[idx].endMs = nextEnd;
  copy[idx].durationMs = nextEnd - nextStart;

  if (idx > 0) {
    copy[idx - 1].endMs = nextStart;
    copy[idx - 1].durationMs = copy[idx - 1].endMs - copy[idx - 1].startMs;
  }
  if (idx < copy.length - 1) {
    copy[idx + 1].startMs = nextEnd;
    copy[idx + 1].durationMs = copy[idx + 1].endMs - copy[idx + 1].startMs;
  }

  return copy.filter((s) => s.endMs > s.startMs);
}

/**
 * Deletes an unsaved/reviewed segment decision by resetting that range to PENDING (coalescing adjacent PENDING segments).
 */
export function resetSegmentToPending(segments = [], segmentId) {
  const updated = segments.map((s) =>
    s.segmentId === segmentId
      ? { ...s, decision: 'PENDING', rejectionReason: '', reviewerComment: '', reviewedAtIso: '' }
      : s
  );
  const sorted = [...updated].sort((a, b) => a.startMs - b.startMs);
  const coalesced = [];
  for (const seg of sorted) {
    const prev = coalesced[coalesced.length - 1];
    if (prev && prev.decision === 'PENDING' && seg.decision === 'PENDING' && prev.endMs === seg.startMs) {
      prev.endMs = seg.endMs;
      prev.durationMs = prev.endMs - prev.startMs;
    } else {
      coalesced.push({ ...seg });
    }
  }
  return coalesced;
}

/**
 * Computes exact millisecond totals, percentages, approved minutes, and approved hours.
 */
export function computeSegmentTotals(segments = [], totalDurationMs = 0) {
  const originalDurationMs = Math.max(0, Math.round(Number(totalDurationMs) || 0));
  let approvedDurationMs = 0;
  let rejectedDurationMs = 0;
  let pendingDurationMs = 0;
  let approvedSegmentsCount = 0;
  let rejectedSegmentsCount = 0;
  let pendingSegmentsCount = 0;

  for (const seg of Array.isArray(segments) ? segments : []) {
    const dur = Math.max(0, Math.round(Number(seg.endMs || 0) - Number(seg.startMs || 0)));
    const dec = String(seg.decision || 'PENDING').toUpperCase();
    if (dec === 'APPROVED') {
      approvedDurationMs += dur;
      approvedSegmentsCount += 1;
    } else if (dec === 'REJECTED') {
      rejectedDurationMs += dur;
      rejectedSegmentsCount += 1;
    } else {
      pendingDurationMs += dur;
      pendingSegmentsCount += 1;
    }
  }

  const coveredMs = approvedDurationMs + rejectedDurationMs + pendingDurationMs;
  if (originalDurationMs > coveredMs) {
    pendingDurationMs += originalDurationMs - coveredMs;
  }

  const denom = Math.max(1, originalDurationMs);
  const approvedPct = Math.round((approvedDurationMs / denom) * 10000) / 100;
  const rejectedPct = Math.round((rejectedDurationMs / denom) * 10000) / 100;
  const pendingPct = Math.round((pendingDurationMs / denom) * 10000) / 100;

  return {
    originalDurationMs,
    approvedDurationMs,
    rejectedDurationMs,
    pendingDurationMs,
    approvedPct,
    rejectedPct,
    pendingPct,
    approvedSeconds: Math.round((approvedDurationMs / 1000) * 1000) / 1000,
    approvedMinutes: Math.round((approvedDurationMs / 60000) * 10000) / 10000,
    approvedHours: Math.round((approvedDurationMs / 3600000) * 1000000) / 1000000,
    approvedSegmentsCount,
    rejectedSegmentsCount,
    pendingSegmentsCount,
  };
}

/**
 * Strict Complete Timeline Validation required BEFORE final QC completion.
 */
export function validateCompleteTimeline(segments = [], totalDurationMs = 0) {
  const errors = [];
  const total = Math.max(0, Math.round(Number(totalDurationMs) || 0));
  if (total <= 0) {
    return { valid: false, errors: ['Original video duration must be greater than 0 ms.'], totals: computeSegmentTotals([], 0) };
  }
  if (!Array.isArray(segments) || segments.length === 0) {
    return {
      valid: false,
      errors: ['No reviewed segments found. Review the entire timeline before finalizing QC.'],
      totals: computeSegmentTotals([], total),
    };
  }

  const sorted = [...segments].sort((a, b) => Number(a.startMs) - Number(b.startMs));
  let expectedStart = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const seg = sorted[i];
    const s = Math.round(Number(seg.startMs));
    const e = Math.round(Number(seg.endMs));
    const dec = String(seg.decision || 'PENDING').toUpperCase();

    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s) {
      errors.push(`Segment #${i + 1} has invalid timestamps (${s}ms – ${e}ms).`);
      continue;
    }
    if (e > total) {
      errors.push(`Segment #${i + 1} ends at ${formatMsTimestamp(e, true)}, exceeding video duration (${formatMsTimestamp(total, true)}).`);
    }
    if (s < expectedStart) {
      errors.push(`Segment #${i + 1} overlaps the previous segment at ${formatMsTimestamp(s, true)}.`);
    } else if (s > expectedStart) {
      errors.push(`Unreviewed gap detected between ${formatMsTimestamp(expectedStart, true)} and ${formatMsTimestamp(s, true)}.`);
    }
    if (dec === 'PENDING') {
      errors.push(`Pending segment (${formatMsTimestamp(s)} – ${formatMsTimestamp(e)}) must be Approved or Rejected before finalizing.`);
    }
    if (dec === 'REJECTED' && !String(seg.rejectionReason || '').trim()) {
      errors.push(`Rejected segment (${formatMsTimestamp(s)} – ${formatMsTimestamp(e)}) requires a rejection reason.`);
    }
    expectedStart = Math.max(expectedStart, e);
  }

  if (expectedStart < total) {
    errors.push(`Timeline ends at ${formatMsTimestamp(expectedStart, true)} — remaining ${formatMsTimestamp(total - expectedStart, true)} is unreviewed.`);
  }

  const totals = computeSegmentTotals(sorted, total);
  if (totals.pendingDurationMs > 0) {
    errors.push(`Remaining pending duration (${formatMsTimestamp(totals.pendingDurationMs)}) must be 0 before finalizing.`);
  }
  if (totals.approvedDurationMs + totals.rejectedDurationMs !== total) {
    errors.push('Total approved + rejected duration must equal original video duration.');
  }

  return {
    valid: errors.length === 0,
    errors,
    totals,
  };
}

/**
 * Evaluates overall submission QC result dynamically using project QC policy (never hardcoded).
 */
export function evaluateSubmissionQcResult(totals, rawPolicy = null) {
  const policy = normalizeProjectQcPolicy(rawPolicy);
  const minDurMs = policy.minApprovedDurationSec * 1000;

  if (totals.pendingDurationMs > 0) {
    return {
      qcStatus: 'UNDER_REVIEW',
      assignmentStatus: 'Submitted',
      approvalStatus: 'Pending',
      reason: 'Pending unreviewed segments remain.',
    };
  }

  if (totals.approvedDurationMs <= 0) {
    return {
      qcStatus: 'REJECTED',
      assignmentStatus: 'Rejected',
      approvalStatus: 'Rejected',
      reason: '0% of video approved.',
    };
  }

  if (totals.approvedDurationMs === totals.originalDurationMs) {
    return {
      qcStatus: 'APPROVED',
      assignmentStatus: 'Completed',
      approvalStatus: 'Approved',
      reason: '100% of original video approved.',
    };
  }

  if (policy.reReviewRequiredBelowPct > 0 && totals.approvedPct < policy.reReviewRequiredBelowPct) {
    return {
      qcStatus: 'RE_REVIEW_REQUIRED',
      assignmentStatus: 'Submitted',
      approvalStatus: 'Pending',
      reason: `Approved percentage (${totals.approvedPct}%) is below re-review threshold (${policy.reReviewRequiredBelowPct}%).`,
    };
  }

  const meetsPct = totals.approvedPct >= policy.minApprovedPct;
  const meetsDur = totals.approvedDurationMs >= minDurMs;

  if (policy.allowPartialApproval && meetsPct && meetsDur) {
    return {
      qcStatus: 'PARTIALLY_APPROVED',
      assignmentStatus: 'Completed',
      approvalStatus: 'Partially Approved',
      reason: `${totals.approvedPct}% approved (${formatMsTimestamp(totals.approvedDurationMs)}) meets project threshold (${policy.minApprovedPct}%).`,
    };
  }

  return {
    qcStatus: 'REJECTED',
    assignmentStatus: 'Rejected',
    approvalStatus: 'Rejected',
    reason: !policy.allowPartialApproval
      ? 'Project policy does not allow partial approval.'
      : `Approved output (${totals.approvedPct}% / ${formatMsTimestamp(totals.approvedDurationMs)}) is below project minimum (${policy.minApprovedPct}% / ${policy.minApprovedDurationSec}s).`,
  };
}

/**
 * Computes exact INR payable amount from finalized QC-approved output using project's payment model.
 * Default FutureZar model: `PER_APPROVED_HOUR` using Admin-entered `hourlyRateInr` (₹/hr).
 * NEVER pays for Pending segments.
 */
export function calculateQcPayableAmount({ totals, project = {}, qcResult = null }) {
  const policy = normalizeProjectQcPolicy(project.qcPolicy);
  const paymentModel = String(project.paymentModel || 'PER_APPROVED_HOUR').toUpperCase();
  const hourlyRateInr = Math.max(0, Number(project.hourlyRateInr || 0));
  const unitRateInr = Math.max(0, Number(project.unitRateInr ?? hourlyRateInr));

  // Never generate payment for Pending or Rejected or Re-review submissions
  const status = String(qcResult?.qcStatus || '').toUpperCase();
  if (
    totals.pendingDurationMs > 0 ||
    !['APPROVED', 'PARTIALLY_APPROVED'].includes(status)
  ) {
    return {
      payable: false,
      paymentModel,
      hourlyRateInr,
      approvedDurationMs: totals.approvedDurationMs,
      approvedHours: totals.approvedHours,
      approvedMinutes: totals.approvedMinutes,
      payableAmountInr: 0,
      payableAmountPaise: 0,
      formula: 'Non-payable QC decision (0 INR)',
    };
  }

  if (status === 'PARTIALLY_APPROVED' && !policy.partialApprovalEarnsPayment) {
    return {
      payable: false,
      paymentModel,
      hourlyRateInr,
      approvedDurationMs: totals.approvedDurationMs,
      approvedHours: totals.approvedHours,
      approvedMinutes: totals.approvedMinutes,
      payableAmountInr: 0,
      payableAmountPaise: 0,
      formula: 'Project policy disables payment for partial approval',
    };
  }

  let rawInr = 0;
  let formula = '';

  if (paymentModel === 'PER_APPROVED_MINUTE') {
    const ratePerMin = Number(project.unitRateInr) > 0 ? Number(project.unitRateInr) : hourlyRateInr / 60;
    rawInr = (totals.approvedDurationMs / 60_000) * ratePerMin;
    formula = `(${totals.approvedDurationMs}ms / 60,000) × ₹${ratePerMin.toFixed(2)}/min`;
  } else if (paymentModel === 'PER_APPROVED_SECOND') {
    const ratePerSec = Number(project.unitRateInr) > 0 ? Number(project.unitRateInr) : hourlyRateInr / 3600;
    rawInr = (totals.approvedDurationMs / 1000) * ratePerSec;
    formula = `(${totals.approvedDurationMs}ms / 1,000) × ₹${ratePerSec.toFixed(4)}/sec`;
  } else if (paymentModel === 'PER_APPROVED_VIDEO') {
    rawInr = status === 'APPROVED' ? unitRateInr : 0;
    formula = status === 'APPROVED' ? `Flat ₹${unitRateInr.toFixed(2)} per fully approved video` : 'Requires 100% approval';
  } else if (paymentModel === 'FIXED_AMOUNT') {
    rawInr = unitRateInr;
    formula = `Fixed ₹${unitRateInr.toFixed(2)} per approved task`;
  } else {
    // Primary FutureZar Default: PER_APPROVED_HOUR (exact ms / 3,600,000 * hourlyRateInr)
    rawInr = (totals.approvedDurationMs / 3_600_000) * hourlyRateInr;
    formula = `(${totals.approvedDurationMs}ms / 3,600,000) × ₹${hourlyRateInr.toFixed(2)}/hr`;
  }

  const payableAmountInr = Math.round(rawInr * 100) / 100;
  const payableAmountPaise = Math.round(payableAmountInr * 100);

  return {
    payable: payableAmountPaise > 0,
    paymentModel,
    hourlyRateInr,
    unitRateInr,
    approvedDurationMs: totals.approvedDurationMs,
    approvedHours: totals.approvedHours,
    approvedMinutes: totals.approvedMinutes,
    payableAmountInr,
    payableAmountPaise,
    formula,
  };
}
