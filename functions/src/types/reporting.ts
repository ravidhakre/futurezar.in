export type ReportType =
  | 'daily_provisional'
  | 'daily_snapshot'
  | 'weekly_final'
  | 'period_final';

export type SnapshotPeriodSemantics =
  | 'unconfirmed'
  | 'cumulative_period'
  | 'cumulative_all_time'
  | 'standalone_period';

/**
 * Configurable mapping from preserved external Excel columns to candidate payable hours.
 * NEVER assumes `billableHours` automatically equals candidate payable hours while `'unconfirmed'`.
 */
export type PayableHourSource =
  | 'unconfirmed'
  | 'billableHours'
  | 'totalHours'
  | 'totalMinusRejected';

/**
 * Explicit rate resolution policy for Final Approved Hours reconciliation.
 * - `period_locked_rate`: Requires a single consistent historical rate snapshot across the period's daily advances.
 * - `explicit_period_final_rate`: Uses an explicitly approved final rate snapshot (e.g., mid-period rate change or no prior advances),
 *   while preserving all historical daily rate snapshots on the reconciliation record.
 */
export type FinalRatePolicy = 'period_locked_rate' | 'explicit_period_final_rate';

export type BatchStatus =
  | 'uploaded'
  | 'validating'
  | 'validation_failed'
  | 'pending_metadata_confirmation'
  | 'ready_for_review'
  | 'approved'
  | 'rejected'
  | 'superseded';

export type DailyPaymentStatus =
  | 'pending_payout'
  | 'processing'
  | 'paid'
  | 'failed'
  | 'reversed';

export type ReconciliationOutcome =
  | 'additional_payable'
  | 'reconciled'
  | 'adjustment_under_review';

/**
 * Exact preserved external Excel column contract.
 */
export interface ExternalExcelRowInput {
  userId: string;
  username: string;
  email: string;
  totalHours: number;
  billableHours: number;
  rejectedHours: number;
}

export interface ValidatedExternalRow extends ExternalExcelRowInput {
  rowNumber: number;
  candidateUid: string | null;
  candidateId: string | null;
  anomalies: string[];
}

export interface BatchValidationSummary {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateUserRows: number;
  unmatchedUsers: number;
  missingMetadataFields: string[];
  blockingErrors: string[];
  warnings: string[];
}

export interface ImportWorkReportBatchInput {
  sourceFilename: string;
  sourceCompany: string;
  reportType: ReportType;
  periodSemantics?: SnapshotPeriodSemantics;
  workDate?: string | null;
  snapshotDate?: string | null;
  reportingPeriodStart?: string | null;
  reportingPeriodEnd?: string | null;
  sourceFileHash?: string;
  rows: ExternalExcelRowInput[];
}

export interface HistoricalRateSnapshot {
  rateSnapshotId: string;
  applicableHourlyRate: number;
  workDates: string[];
}

export interface SnapshotUserComparison {
  userId: string;
  email: string;
  candidateUid: string | null;
  previousTotalHours: number | null;
  previousBillableHours: number | null;
  previousRejectedHours: number | null;
  currentTotalHours: number | null;
  currentBillableHours: number | null;
  currentRejectedHours: number | null;
  deltaTotalHours: number | null;
  deltaBillableHours: number | null;
  deltaRejectedHours: number | null;
  flags: string[];
}

export interface SnapshotComparisonResult {
  deltaComputed: boolean;
  deltaStatus: 'computed_confirmed_cumulative' | 'blocked_unconfirmed_semantics' | 'blocked_period_mismatch' | 'initial_snapshot';
  comparisons: SnapshotUserComparison[];
  summary: {
    totalUsersCompared: number;
    decreasesDetected: number;
    correctionsDetected: number;
    missingUsers: number;
    newUsers: number;
  };
}

export interface CandidateReconciliationMetrics {
  dailyProvisionalHours: number;
  dailyProvisionalEarnings: number;
  dailyPaymentsPending: number;
  dailyPaymentsMade: number;
  finalApprovedHours: number;
  finalApprovedEarnings: number;
  reconciliationDifference: number;
  additionalPayable: number;
  adjustmentUnderReview: number;
  outcome: ReconciliationOutcome;
  autoDeduct: false;
  recoveryAction: 'none' | 'manual_review_only';
}
