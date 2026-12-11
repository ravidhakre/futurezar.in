import crypto from 'node:crypto';
import type {
  BatchStatus,
  BatchValidationSummary,
  CandidateReconciliationMetrics,
  ExternalExcelRowInput,
  FinalRatePolicy,
  HistoricalRateSnapshot,
  PayableHourSource,
  ReportType,
  SnapshotComparisonResult,
  SnapshotPeriodSemantics,
  SnapshotUserComparison,
  ValidatedExternalRow,
} from '../types/reporting';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_REPORT_TYPES = new Set<ReportType>([
  'daily_provisional',
  'daily_snapshot',
  'weekly_final',
  'period_final',
]);

const VALID_SNAPSHOT_SEMANTICS = new Set<SnapshotPeriodSemantics>([
  'unconfirmed',
  'cumulative_period',
  'cumulative_all_time',
  'standalone_period',
]);

const VALID_PAYABLE_HOUR_SOURCES = new Set<PayableHourSource>([
  'unconfirmed',
  'billableHours',
  'totalHours',
  'totalMinusRejected',
]);

const VALID_FINAL_RATE_POLICIES = new Set<FinalRatePolicy>([
  'period_locked_rate',
  'explicit_period_final_rate',
]);

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundHours(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round((value + Number.EPSILON) * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function isValidReportType(value: unknown): value is ReportType {
  return typeof value === 'string' && VALID_REPORT_TYPES.has(value as ReportType);
}

export function isValidSnapshotSemantics(value: unknown): value is SnapshotPeriodSemantics {
  return typeof value === 'string' && VALID_SNAPSHOT_SEMANTICS.has(value as SnapshotPeriodSemantics);
}

export function isValidPayableHourSource(value: unknown): value is PayableHourSource {
  return typeof value === 'string' && VALID_PAYABLE_HOUR_SOURCES.has(value as PayableHourSource);
}

export function isValidFinalRatePolicy(value: unknown): value is FinalRatePolicy {
  return typeof value === 'string' && VALID_FINAL_RATE_POLICIES.has(value as FinalRatePolicy);
}

export function isDailyProvisionalType(type: ReportType): boolean {
  return type === 'daily_provisional';
}

export function isDailySnapshotType(type: ReportType): boolean {
  return type === 'daily_snapshot';
}

export function isDailyReportType(type: ReportType): boolean {
  return type === 'daily_provisional' || type === 'daily_snapshot';
}

export function isFinalReportType(type: ReportType): boolean {
  return type === 'weekly_final' || type === 'period_final';
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && ISO_DATE_REGEX.test(value.trim());
}

export function computeDeterministicBatchHash(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Configurable candidate payable-hour mapper.
 * NEVER assumes `billableHours` automatically equals candidate payable hours.
 * Rejects `'unconfirmed'` until the company's payment-hour definition is explicitly configured/confirmed.
 */
export function resolvePayableHours(
  row: Pick<ExternalExcelRowInput, 'totalHours' | 'billableHours' | 'rejectedHours'>,
  payableHourSource: PayableHourSource | null | undefined
): { ok: boolean; hours?: number; error?: string } {
  if (!payableHourSource || !isValidPayableHourSource(payableHourSource) || payableHourSource === 'unconfirmed') {
    return {
      ok: false,
      error:
        'Payable hour mapping is unconfirmed. Configure or confirm payableHourSource (billableHours | totalHours | totalMinusRejected) before calculating payable amounts.',
    };
  }

  const total = Number(row.totalHours);
  const billable = Number(row.billableHours);
  const rejected = Number(row.rejectedHours);
  if (!Number.isFinite(total) || !Number.isFinite(billable) || !Number.isFinite(rejected)) {
    return { ok: false, error: 'External hour columns must be finite numbers.' };
  }

  switch (payableHourSource) {
    case 'billableHours':
      return { ok: true, hours: roundHours(Math.max(0, billable)) };
    case 'totalHours':
      return { ok: true, hours: roundHours(Math.max(0, total)) };
    case 'totalMinusRejected':
      return { ok: true, hours: roundHours(Math.max(0, total - rejected)) };
  }
}

/**
 * Resolves the authoritative hourly rate for Final Approved Hours reconciliation while
 * preserving all historical rate snapshots from the period's daily payment ledger.
 */
export function resolveFinalApplicableRate(params: {
  finalRatePolicy: FinalRatePolicy;
  requestedHourlyRate?: number;
  requestedRateSnapshotId?: string;
  rateOverrideReason?: string;
  historicalRateSnapshots: HistoricalRateSnapshot[];
}): {
  ok: boolean;
  applicableHourlyRate?: number;
  rateSnapshotId?: string;
  error?: string;
} {
  const {
    finalRatePolicy,
    requestedHourlyRate,
    requestedRateSnapshotId,
    rateOverrideReason,
    historicalRateSnapshots,
  } = params;

  if (!isValidFinalRatePolicy(finalRatePolicy)) {
    return {
      ok: false,
      error: 'finalRatePolicy must be "period_locked_rate" or "explicit_period_final_rate".',
    };
  }

  if (finalRatePolicy === 'period_locked_rate') {
    if (historicalRateSnapshots.length === 0) {
      return {
        ok: false,
        error:
          'No historical daily rate snapshot exists for this period. Use "explicit_period_final_rate" with an Admin-approved rate snapshot.',
      };
    }
    if (historicalRateSnapshots.length > 1) {
      return {
        ok: false,
        error:
          'Multiple historical daily hourly rates exist in this period. Use "explicit_period_final_rate" with an explicit rateOverrideReason to define the authoritative final rate.',
      };
    }
    const locked = historicalRateSnapshots[0];
    if (
      requestedHourlyRate !== undefined &&
      Number.isFinite(requestedHourlyRate) &&
      roundCurrency(requestedHourlyRate) !== roundCurrency(locked.applicableHourlyRate)
    ) {
      return {
        ok: false,
        error: `Requested rate ₹${requestedHourlyRate} conflicts with locked period historical rate snapshot ₹${locked.applicableHourlyRate} (${locked.rateSnapshotId}).`,
      };
    }
    return {
      ok: true,
      applicableHourlyRate: roundCurrency(locked.applicableHourlyRate),
      rateSnapshotId: locked.rateSnapshotId,
    };
  }

  // explicit_period_final_rate
  if (!Number.isFinite(requestedHourlyRate) || Number(requestedHourlyRate) <= 0) {
    return {
      ok: false,
      error: 'explicit_period_final_rate requires a positive applicableHourlyRate.',
    };
  }
  if (!requestedRateSnapshotId || !requestedRateSnapshotId.trim()) {
    return {
      ok: false,
      error: 'explicit_period_final_rate requires an explicit rateSnapshotId.',
    };
  }
  if (
    historicalRateSnapshots.length > 0 &&
    historicalRateSnapshots.some(
      (s) => roundCurrency(s.applicableHourlyRate) !== roundCurrency(Number(requestedHourlyRate))
    ) &&
    (!rateOverrideReason || rateOverrideReason.trim().length < 5)
  ) {
    return {
      ok: false,
      error:
        'A rateOverrideReason (min 5 chars) is required when the explicit final rate differs from historical daily rate snapshots.',
    };
  }

  return {
    ok: true,
    applicableHourlyRate: roundCurrency(Number(requestedHourlyRate)),
    rateSnapshotId: requestedRateSnapshotId.trim(),
  };
}

/**
 * Separate `daily_snapshot` comparison logic.
 * NEVER calculates snapshot deltas unless cumulative snapshot semantics (`cumulative_period`)
 * and matching reporting period start are explicitly confirmed on BOTH snapshots.
 */
export function compareDailySnapshots(params: {
  currentBatch: {
    sourceCompany: string;
    periodSemantics: SnapshotPeriodSemantics;
    snapshotDate: string | null;
    reportingPeriodStart: string | null;
    reportingPeriodEnd: string | null;
  };
  previousBatch: {
    sourceCompany: string;
    periodSemantics: SnapshotPeriodSemantics;
    snapshotDate: string | null;
    reportingPeriodStart: string | null;
    reportingPeriodEnd: string | null;
  } | null;
  currentRows: Array<
    Pick<
      ValidatedExternalRow,
      'userId' | 'email' | 'candidateUid' | 'totalHours' | 'billableHours' | 'rejectedHours'
    >
  >;
  previousRows: Array<
    Pick<
      ValidatedExternalRow,
      'userId' | 'email' | 'candidateUid' | 'totalHours' | 'billableHours' | 'rejectedHours'
    >
  >;
}): SnapshotComparisonResult {
  const { currentBatch, previousBatch, currentRows, previousRows } = params;

  const prevMap = new Map<string, (typeof previousRows)[number]>();
  for (const r of previousRows) {
    prevMap.set(r.userId.trim().toLowerCase(), r);
  }
  const currMap = new Map<string, (typeof currentRows)[number]>();
  for (const r of currentRows) {
    currMap.set(r.userId.trim().toLowerCase(), r);
  }

  let deltaComputed = false;
  let deltaStatus: SnapshotComparisonResult['deltaStatus'] = 'initial_snapshot';

  if (previousBatch) {
    const semanticsConfirmed =
      currentBatch.periodSemantics === 'cumulative_period' &&
      previousBatch.periodSemantics === 'cumulative_period';
    const sameCompanyAndPeriod =
      currentBatch.sourceCompany === previousBatch.sourceCompany &&
      Boolean(currentBatch.reportingPeriodStart) &&
      currentBatch.reportingPeriodStart === previousBatch.reportingPeriodStart;

    if (!semanticsConfirmed) {
      deltaStatus = 'blocked_unconfirmed_semantics';
    } else if (!sameCompanyAndPeriod) {
      deltaStatus = 'blocked_period_mismatch';
    } else {
      deltaComputed = true;
      deltaStatus = 'computed_confirmed_cumulative';
    }
  }

  const allKeys = new Set<string>([...prevMap.keys(), ...currMap.keys()]);
  const comparisons: SnapshotUserComparison[] = [];

  let decreasesDetected = 0;
  let correctionsDetected = 0;
  let missingUsers = 0;
  let newUsers = 0;

  for (const key of allKeys) {
    const prev = prevMap.get(key) || null;
    const curr = currMap.get(key) || null;
    const flags: string[] = [];

    if (!prev && curr) {
      flags.push('NEW_USER_DETECTED');
      newUsers += 1;
    } else if (prev && !curr) {
      flags.push('MISSING_USER_DETECTED');
      missingUsers += 1;
    } else if (prev && curr) {
      const totalDec = curr.totalHours < prev.totalHours;
      const billDec = curr.billableHours < prev.billableHours;
      const rejDec = curr.rejectedHours < prev.rejectedHours;
      if (totalDec || billDec || rejDec) {
        flags.push('DECREASE_DETECTED');
        decreasesDetected += 1;
      }
      if (
        Math.abs(curr.totalHours - prev.totalHours) < 0.0001 &&
        (Math.abs(curr.billableHours - prev.billableHours) >= 0.0001 ||
          Math.abs(curr.rejectedHours - prev.rejectedHours) >= 0.0001)
      ) {
        flags.push('CORRECTION_DETECTED');
        correctionsDetected += 1;
      }
    }

    const canDelta = deltaComputed && prev !== null && curr !== null;

    comparisons.push({
      userId: (curr || prev)!.userId,
      email: (curr || prev)!.email,
      candidateUid: (curr || prev)!.candidateUid,
      previousTotalHours: prev ? prev.totalHours : null,
      previousBillableHours: prev ? prev.billableHours : null,
      previousRejectedHours: prev ? prev.rejectedHours : null,
      currentTotalHours: curr ? curr.totalHours : null,
      currentBillableHours: curr ? curr.billableHours : null,
      currentRejectedHours: curr ? curr.rejectedHours : null,
      deltaTotalHours: canDelta ? roundHours(curr!.totalHours - prev!.totalHours) : null,
      deltaBillableHours: canDelta ? roundHours(curr!.billableHours - prev!.billableHours) : null,
      deltaRejectedHours: canDelta ? roundHours(curr!.rejectedHours - prev!.rejectedHours) : null,
      flags,
    });
  }

  return {
    deltaComputed,
    deltaStatus,
    comparisons,
    summary: {
      totalUsersCompared: comparisons.length,
      decreasesDetected,
      correctionsDetected,
      missingUsers,
      newUsers,
    },
  };
}

export interface CandidateLookupEntry {
  uid: string;
  candidateId: string;
  email: string;
  externalUserId?: string;
}

export interface RowValidationResult {
  rows: ValidatedExternalRow[];
  summary: BatchValidationSummary;
  recommendedStatus: BatchStatus;
}

/**
 * Validates raw external Excel rows preserving exact external column names:
 * userId, username, email, totalHours, billableHours, rejectedHours.
 */
export function validateExternalReportRows(params: {
  rawRows: unknown;
  candidates: CandidateLookupEntry[];
  reportType: ReportType;
  workDate?: string | null;
  snapshotDate?: string | null;
  reportingPeriodStart?: string | null;
  reportingPeriodEnd?: string | null;
}): RowValidationResult {
  const {
    rawRows,
    candidates,
    reportType,
    workDate,
    snapshotDate,
    reportingPeriodStart,
    reportingPeriodEnd,
  } = params;

  const missingMetadataFields: string[] = [];
  const blockingErrors: string[] = [];
  const warnings: string[] = [];

  if (isDailyProvisionalType(reportType) && !isIsoDate(workDate)) {
    missingMetadataFields.push('workDate');
  }
  if (isDailySnapshotType(reportType) && !isIsoDate(snapshotDate)) {
    missingMetadataFields.push('snapshotDate');
  }
  if (!isIsoDate(reportingPeriodStart)) {
    missingMetadataFields.push('reportingPeriodStart');
  }
  if (!isIsoDate(reportingPeriodEnd)) {
    missingMetadataFields.push('reportingPeriodEnd');
  }
  if (
    isIsoDate(reportingPeriodStart) &&
    isIsoDate(reportingPeriodEnd) &&
    reportingPeriodStart > reportingPeriodEnd
  ) {
    blockingErrors.push('reportingPeriodStart cannot be later than reportingPeriodEnd.');
  }
  if (
    isDailyProvisionalType(reportType) &&
    isIsoDate(workDate) &&
    isIsoDate(reportingPeriodStart) &&
    isIsoDate(reportingPeriodEnd) &&
    (workDate < reportingPeriodStart || workDate > reportingPeriodEnd)
  ) {
    blockingErrors.push('daily_provisional workDate must fall within [reportingPeriodStart, reportingPeriodEnd].');
  }

  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    blockingErrors.push('Excel report must contain at least one data row.');
    return {
      rows: [],
      summary: {
        totalRows: 0,
        validRows: 0,
        invalidRows: 0,
        duplicateUserRows: 0,
        unmatchedUsers: 0,
        missingMetadataFields,
        blockingErrors,
        warnings,
      },
      recommendedStatus: 'validation_failed',
    };
  }

  const byExternalId = new Map<string, CandidateLookupEntry>();
  const byCandidateId = new Map<string, CandidateLookupEntry>();
  const byEmail = new Map<string, CandidateLookupEntry>();

  for (const c of candidates) {
    if (c.externalUserId) byExternalId.set(c.externalUserId.trim().toLowerCase(), c);
    if (c.candidateId) byCandidateId.set(c.candidateId.trim().toLowerCase(), c);
    if (c.email) byEmail.set(c.email.trim().toLowerCase(), c);
  }

  const seenUserIds = new Set<string>();
  const seenEmails = new Set<string>();
  const validatedRows: ValidatedExternalRow[] = [];

  let validRows = 0;
  let invalidRows = 0;
  let duplicateUserRows = 0;
  let unmatchedUsers = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 1;
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<ExternalExcelRowInput>;
    const anomalies: string[] = [];

    const userId = typeof obj.userId === 'string' ? obj.userId.trim() : String(obj.userId ?? '').trim();
    const username = typeof obj.username === 'string' ? obj.username.trim() : '';
    const email = typeof obj.email === 'string' ? obj.email.trim().toLowerCase() : '';
    const totalHours = Number(obj.totalHours);
    const billableHours = Number(obj.billableHours);
    const rejectedHours = Number(obj.rejectedHours);

    if (!userId) anomalies.push('MISSING_USER_ID');
    if (!email) anomalies.push('MISSING_EMAIL');

    const hoursValid =
      Number.isFinite(totalHours) &&
      Number.isFinite(billableHours) &&
      Number.isFinite(rejectedHours) &&
      totalHours >= 0 &&
      billableHours >= 0 &&
      rejectedHours >= 0 &&
      totalHours <= 744;

    if (!hoursValid) {
      anomalies.push('INVALID_HOURS');
    } else if (roundHours(billableHours + rejectedHours) > roundHours(totalHours) + 0.001) {
      anomalies.push('HOURS_OVERFLOW');
    }

    const userKey = userId.toLowerCase();
    if (userKey && seenUserIds.has(userKey)) {
      anomalies.push('DUPLICATE_USER_IN_BATCH');
      duplicateUserRows += 1;
    } else if (userKey) {
      seenUserIds.add(userKey);
    }

    if (email && seenEmails.has(email)) {
      if (!anomalies.includes('DUPLICATE_USER_IN_BATCH')) {
        anomalies.push('DUPLICATE_EMAIL_IN_BATCH');
        duplicateUserRows += 1;
      }
    } else if (email) {
      seenEmails.add(email);
    }

    const matched =
      (userKey && (byExternalId.get(userKey) || byCandidateId.get(userKey))) ||
      (email && byEmail.get(email)) ||
      null;

    if (!matched) {
      anomalies.push('UNMATCHED_CANDIDATE');
      unmatchedUsers += 1;
    }

    if (anomalies.length === 0) {
      validRows += 1;
    } else {
      invalidRows += 1;
    }

    validatedRows.push({
      rowNumber,
      userId,
      username,
      email,
      totalHours: Number.isFinite(totalHours) ? roundHours(totalHours) : 0,
      billableHours: Number.isFinite(billableHours) ? roundHours(billableHours) : 0,
      rejectedHours: Number.isFinite(rejectedHours) ? roundHours(rejectedHours) : 0,
      candidateUid: matched ? matched.uid : null,
      candidateId: matched ? matched.candidateId : null,
      anomalies,
    });
  });

  if (duplicateUserRows > 0) {
    blockingErrors.push(`Detected ${duplicateUserRows} duplicate user/email row(s) inside batch.`);
  }
  if (unmatchedUsers > 0) {
    blockingErrors.push(`Detected ${unmatchedUsers} unmatched external user(s) without verified candidate mapping.`);
  }
  if (validatedRows.some((r) => r.anomalies.includes('INVALID_HOURS') || r.anomalies.includes('HOURS_OVERFLOW'))) {
    blockingErrors.push('One or more rows contain invalid, negative, or overflowing hour totals.');
  }

  let recommendedStatus: BatchStatus = 'ready_for_review';
  if (blockingErrors.length > 0) {
    recommendedStatus = 'validation_failed';
  } else if (missingMetadataFields.length > 0) {
    recommendedStatus = 'pending_metadata_confirmation';
    warnings.push(`Admin date/period confirmation required for: ${missingMetadataFields.join(', ')}.`);
  }

  return {
    rows: validatedRows,
    summary: {
      totalRows: validatedRows.length,
      validRows,
      invalidRows,
      duplicateUserRows,
      unmatchedUsers,
      missingMetadataFields,
      blockingErrors,
      warnings,
    },
    recommendedStatus,
  };
}

/**
 * Calculates candidate provisional payable amount for a daily report advance.
 * Preserves exact applicable rate snapshot.
 */
export function computeProvisionalPayable(provisionalHours: number, applicableHourlyRate: number): {
  provisionalHours: number;
  applicableHourlyRate: number;
  provisionalPayableAmount: number;
} {
  if (!Number.isFinite(provisionalHours) || provisionalHours < 0) {
    throw new Error('provisionalHours must be a non-negative finite number.');
  }
  if (!Number.isFinite(applicableHourlyRate) || applicableHourlyRate <= 0) {
    throw new Error('applicableHourlyRate must be a positive finite number.');
  }
  const safeHours = roundHours(provisionalHours);
  const safeRate = roundCurrency(applicableHourlyRate);
  return {
    provisionalHours: safeHours,
    applicableHourlyRate: safeRate,
    provisionalPayableAmount: roundCurrency(safeHours * safeRate),
  };
}

/**
 * Authoritative Final Reconciliation Formula:
 * - Final Approved Earnings = Final Approved Hours * Applicable Hourly Rate
 * - Net Payable (Reconciliation Difference) = Final Approved Earnings - Actual Daily Payments Made
 *   (strictly `paymentStatus === 'paid'` disbursements ONLY — never pending or merely approved amounts!)
 * - Positive balance -> Additional Payable
 * - Zero balance -> Reconciled
 * - Negative balance -> Adjustment Under Review (`autoDeduct: false`, `recoveryAction: 'manual_review_only'`)
 */
export function reconcileCandidatePeriod(params: {
  dailyProvisionalHours: number;
  dailyProvisionalEarnings: number;
  dailyPaymentsPending?: number;
  dailyPaymentsMade: number;
  finalApprovedHours: number;
  applicableHourlyRate: number;
}): CandidateReconciliationMetrics {
  const {
    dailyProvisionalHours,
    dailyProvisionalEarnings,
    dailyPaymentsPending = 0,
    dailyPaymentsMade,
    finalApprovedHours,
    applicableHourlyRate,
  } = params;

  if (!Number.isFinite(finalApprovedHours) || finalApprovedHours < 0) {
    throw new Error('finalApprovedHours must be a non-negative finite number.');
  }
  if (!Number.isFinite(applicableHourlyRate) || applicableHourlyRate <= 0) {
    throw new Error('applicableHourlyRate must be a positive finite number.');
  }
  if (!Number.isFinite(dailyPaymentsMade) || dailyPaymentsMade < 0) {
    throw new Error('dailyPaymentsMade must be a non-negative finite number.');
  }

  const safeProvHours = roundHours(Math.max(0, dailyProvisionalHours));
  const safeProvEarnings = roundCurrency(Math.max(0, dailyProvisionalEarnings));
  const safePaymentsPending = roundCurrency(Math.max(0, dailyPaymentsPending));
  const safePaymentsMade = roundCurrency(dailyPaymentsMade);
  const safeFinalHours = roundHours(finalApprovedHours);
  const finalApprovedEarnings = roundCurrency(safeFinalHours * roundCurrency(applicableHourlyRate));
  const reconciliationDifference = roundCurrency(finalApprovedEarnings - safePaymentsMade);

  if (reconciliationDifference > 0) {
    return {
      dailyProvisionalHours: safeProvHours,
      dailyProvisionalEarnings: safeProvEarnings,
      dailyPaymentsPending: safePaymentsPending,
      dailyPaymentsMade: safePaymentsMade,
      finalApprovedHours: safeFinalHours,
      finalApprovedEarnings,
      reconciliationDifference,
      additionalPayable: reconciliationDifference,
      adjustmentUnderReview: 0,
      outcome: 'additional_payable',
      autoDeduct: false,
      recoveryAction: 'none',
    };
  }

  if (reconciliationDifference < 0) {
    return {
      dailyProvisionalHours: safeProvHours,
      dailyProvisionalEarnings: safeProvEarnings,
      dailyPaymentsPending: safePaymentsPending,
      dailyPaymentsMade: safePaymentsMade,
      finalApprovedHours: safeFinalHours,
      finalApprovedEarnings,
      reconciliationDifference,
      additionalPayable: 0,
      adjustmentUnderReview: roundCurrency(Math.abs(reconciliationDifference)),
      outcome: 'adjustment_under_review',
      autoDeduct: false,
      recoveryAction: 'manual_review_only',
    };
  }

  return {
    dailyProvisionalHours: safeProvHours,
    dailyProvisionalEarnings: safeProvEarnings,
    dailyPaymentsPending: safePaymentsPending,
    dailyPaymentsMade: safePaymentsMade,
    finalApprovedHours: safeFinalHours,
    finalApprovedEarnings,
    reconciliationDifference: 0,
    additionalPayable: 0,
    adjustmentUnderReview: 0,
    outcome: 'reconciled',
    autoDeduct: false,
    recoveryAction: 'none',
  };
}
