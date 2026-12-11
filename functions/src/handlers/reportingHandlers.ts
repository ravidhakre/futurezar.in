import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import type {
  FinalRatePolicy,
  HistoricalRateSnapshot,
  ImportWorkReportBatchInput,
  PayableHourSource,
  ReportType,
  SnapshotPeriodSemantics,
} from '../types/reporting';
import {
  CandidateLookupEntry,
  compareDailySnapshots,
  computeDeterministicBatchHash,
  computeProvisionalPayable,
  isDailyProvisionalType,
  isDailyReportType,
  isDailySnapshotType,
  isFinalReportType,
  isIsoDate,
  isValidFinalRatePolicy,
  isValidPayableHourSource,
  isValidReportType,
  isValidSnapshotSemantics,
  reconcileCandidatePeriod,
  resolveFinalApplicableRate,
  resolvePayableHours,
  roundCurrency,
  roundHours,
  validateExternalReportRows,
} from '../domain/reportingReconciliation';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);
const INTERNAL_READ_ROLES = new Set<RoleClaim>(['hr', 'management', 'admin', 'super_admin']);

function requireAdminCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin staff may perform report imports, configuration, approvals, or financial reconciliation.'
    );
  }
  return auth;
}

function normalizeCompanyKey(sourceCompany: string): string {
  return sourceCompany.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

function buildPeriodSummaryId(
  candidateUid: string,
  sourceCompany: string,
  periodStart: string,
  periodEnd: string
): string {
  return `${candidateUid}_${normalizeCompanyKey(sourceCompany)}_${periodStart}_${periodEnd}`;
}

function serializeTimestamp(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function serializeRecord(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const key of ['createdAt', 'updatedAt', 'uploadedAt', 'approvedAt', 'paidAt']) {
    if (key in out) out[key] = serializeTimestamp(out[key]);
  }
  return out;
}

async function resolveCompanyHourMapping(
  db: Firestore,
  sourceCompany: string,
  explicitSource?: unknown
): Promise<PayableHourSource> {
  if (explicitSource !== undefined && explicitSource !== null && explicitSource !== '') {
    if (!isValidPayableHourSource(explicitSource)) {
      throw new HttpsError(
        'invalid-argument',
        'payableHourSource must be billableHours, totalHours, totalMinusRejected, or unconfirmed.'
      );
    }
    return explicitSource;
  }

  const configSnap = await db
    .collection('company_reporting_configs')
    .doc(normalizeCompanyKey(sourceCompany))
    .get();
  if (configSnap.exists) {
    const configured = configSnap.data()?.payableHourSource;
    if (isValidPayableHourSource(configured)) {
      return configured;
    }
  }
  return 'unconfirmed';
}

/**
 * 0. Configures a company's explicit payable-hour mapping and default final rate policy.
 *    Prevents assuming `billableHours` automatically equals candidate payable hours.
 */
export async function handleConfigureCompanyReportingPolicy(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload || {}) as Record<string, unknown>;
  const sourceCompany = typeof input.sourceCompany === 'string' ? input.sourceCompany.trim() : '';
  const payableHourSource = input.payableHourSource;
  const defaultFinalRatePolicy = input.defaultFinalRatePolicy ?? 'period_locked_rate';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (!sourceCompany) {
    throw new HttpsError('invalid-argument', 'sourceCompany is required.');
  }
  if (!isValidPayableHourSource(payableHourSource)) {
    throw new HttpsError(
      'invalid-argument',
      'payableHourSource must be unconfirmed, billableHours, totalHours, or totalMinusRejected.'
    );
  }
  if (!isValidFinalRatePolicy(defaultFinalRatePolicy)) {
    throw new HttpsError(
      'invalid-argument',
      'defaultFinalRatePolicy must be period_locked_rate or explicit_period_final_rate.'
    );
  }
  if (reason.length < 5) {
    throw new HttpsError('invalid-argument', 'A clear policy confirmation reason (min 5 chars) is required.');
  }

  const companyKey = normalizeCompanyKey(sourceCompany);
  const configRef = db.collection('company_reporting_configs').doc(companyKey);
  const writeBatch = db.batch();

  writeBatch.set(
    configRef,
    {
      companyKey,
      sourceCompany,
      payableHourSource,
      defaultFinalRatePolicy,
      confirmedByUid: auth.uid,
      reason,
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'COMPANY_REPORTING_POLICY_UPDATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'company_reporting_configs',
    targetId: companyKey,
    metadata: {
      sourceCompany,
      payableHourSource,
      defaultFinalRatePolicy,
      reason,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    companyKey,
    sourceCompany,
    payableHourSource,
    defaultFinalRatePolicy,
  };
}

/**
 * 1. Imports an external company Excel report (`daily_provisional`, `daily_snapshot`, `weekly_final`, `period_final`).
 *    - `daily_provisional` is linked to the actual working day (`workDate`).
 *    - `daily_snapshot` defaults to `periodSemantics: 'unconfirmed'` and stays isolated from provisional payouts.
 *    - Enforces idempotency via `sourceFileHash`.
 *    - Preserves all 6 original external columns verbatim.
 */
export async function handleImportWorkReportBatch(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload || {}) as Partial<ImportWorkReportBatchInput>;

  const sourceFilename = typeof input.sourceFilename === 'string' ? input.sourceFilename.trim() : '';
  const sourceCompany = typeof input.sourceCompany === 'string' ? input.sourceCompany.trim() : '';
  const reportType = input.reportType;

  if (!sourceFilename || !sourceCompany) {
    throw new HttpsError('invalid-argument', 'sourceFilename and sourceCompany are required.');
  }
  if (!isValidReportType(reportType)) {
    throw new HttpsError(
      'invalid-argument',
      'reportType must be daily_provisional, daily_snapshot, weekly_final, or period_final.'
    );
  }

  let periodSemantics: SnapshotPeriodSemantics = 'unconfirmed';
  if (input.periodSemantics !== undefined) {
    if (!isValidSnapshotSemantics(input.periodSemantics)) {
      throw new HttpsError('invalid-argument', 'Invalid periodSemantics value.');
    }
    periodSemantics = input.periodSemantics;
  } else if (isDailyProvisionalType(reportType) || isFinalReportType(reportType)) {
    periodSemantics = 'standalone_period';
  }

  const workDate = isIsoDate(input.workDate) ? input.workDate.trim() : null;
  const snapshotDate = isIsoDate(input.snapshotDate) ? input.snapshotDate.trim() : workDate;
  const reportingPeriodStart = isIsoDate(input.reportingPeriodStart)
    ? input.reportingPeriodStart.trim()
    : null;
  const reportingPeriodEnd = isIsoDate(input.reportingPeriodEnd)
    ? input.reportingPeriodEnd.trim()
    : null;

  const sourceFileHash =
    typeof input.sourceFileHash === 'string' && input.sourceFileHash.trim().length >= 16
      ? input.sourceFileHash.trim().toLowerCase()
      : computeDeterministicBatchHash({
          sourceFilename,
          sourceCompany,
          reportType,
          periodSemantics,
          workDate,
          snapshotDate,
          reportingPeriodStart,
          reportingPeriodEnd,
          rows: input.rows || [],
        });

  // Duplicate / Idempotent import detection by sourceFileHash
  const existingHashSnap = await db
    .collection('work_report_batches')
    .where('sourceCompany', '==', sourceCompany)
    .where('reportType', '==', reportType)
    .where('sourceFileHash', '==', sourceFileHash)
    .limit(1)
    .get();

  if (!existingHashSnap.empty) {
    throw new HttpsError(
      'already-exists',
      `Duplicate file import blocked: an identical ${reportType} batch (${existingHashSnap.docs[0].id}) already exists for hash ${sourceFileHash.slice(0, 12)}.`
    );
  }

  // Load candidate directory for server-side candidate mapping validation
  const candSnap = await db.collection('candidates').get();
  const candidates: CandidateLookupEntry[] = candSnap.docs.map((d) => {
    const data = d.data() || {};
    return {
      uid: d.id,
      candidateId: String(data.candidateId || ''),
      email: String(data.email || ''),
      externalUserId: data.externalUserId ? String(data.externalUserId) : undefined,
    };
  });

  const validation = validateExternalReportRows({
    rawRows: input.rows,
    candidates,
    reportType,
    workDate,
    snapshotDate,
    reportingPeriodStart,
    reportingPeriodEnd,
  });

  // Compute monotonic importRevision scoped to (sourceCompany, reportType, period/date)
  const existingPeriodSnap = await db
    .collection('work_report_batches')
    .where('sourceCompany', '==', sourceCompany)
    .where('reportType', '==', reportType)
    .get();

  let maxRevision = 0;
  for (const docSnap of existingPeriodSnap.docs) {
    const d = docSnap.data();
    const sameScope = isDailyReportType(reportType)
      ? d.workDate === workDate && d.snapshotDate === snapshotDate
      : d.reportingPeriodStart === reportingPeriodStart &&
        d.reportingPeriodEnd === reportingPeriodEnd;
    if (sameScope && Number(d.importRevision || 0) > maxRevision) {
      maxRevision = Number(d.importRevision || 0);
    }
  }
  const importRevision = maxRevision + 1;

  const batchRef = db.collection('work_report_batches').doc();
  const auditRef = db.collection('audit_logs').doc();
  const writeBatch = db.batch();

  writeBatch.set(batchRef, {
    batchId: batchRef.id,
    sourceFilename,
    sourceCompany,
    reportType,
    periodSemantics,
    workDate,
    snapshotDate,
    reportingPeriodStart,
    reportingPeriodEnd,
    uploadedBy: auth.uid,
    uploadedAt: FieldValue.serverTimestamp(),
    sourceFileHash,
    importRevision,
    supersedesBatchId: null,
    batchStatus: validation.recommendedStatus,
    validationSummary: validation.summary,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const row of validation.rows) {
    const rowRef = db.collection('work_reports').doc(`${batchRef.id}_r${row.rowNumber}`);
    writeBatch.set(rowRef, {
      batchId: batchRef.id,
      sourceCompany,
      reportType,
      periodSemantics,
      importRevision,
      workDate,
      snapshotDate,
      reportingPeriodStart,
      reportingPeriodEnd,
      rowNumber: row.rowNumber,
      // All 6 exact external Excel columns preserved verbatim
      userId: row.userId,
      username: row.username,
      email: row.email,
      totalHours: row.totalHours,
      billableHours: row.billableHours,
      rejectedHours: row.rejectedHours,
      // Candidate resolution & validation audit
      candidateUid: row.candidateUid,
      candidateId: row.candidateId,
      anomalies: row.anomalies,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  writeBatch.set(auditRef, {
    action: 'WORK_REPORT_BATCH_IMPORTED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'work_report_batches',
    targetId: batchRef.id,
    metadata: {
      sourceFilename,
      sourceCompany,
      reportType,
      periodSemantics,
      importRevision,
      sourceFileHash,
      batchStatus: validation.recommendedStatus,
      totalRows: validation.summary.totalRows,
      validRows: validation.summary.validRows,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    batchId: batchRef.id,
    reportType,
    periodSemantics,
    importRevision,
    batchStatus: validation.recommendedStatus,
    sourceFileHash,
    validationSummary: validation.summary,
  };
}

/**
 * 1b. Separate `daily_snapshot` comparison workflow.
 *     Compares a `daily_snapshot` batch against its previous applicable `daily_snapshot`.
 *     NEVER calculates snapshot deltas unless cumulative snapshot semantics (`cumulative_period`)
 *     are explicitly confirmed on BOTH snapshots.
 */
export async function handleCompareDailySnapshotBatch(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload || {}) as Record<string, unknown>;
  const currentBatchId = typeof input.currentBatchId === 'string' ? input.currentBatchId.trim() : '';
  const previousBatchId =
    typeof input.previousBatchId === 'string' && input.previousBatchId.trim()
      ? input.previousBatchId.trim()
      : null;

  if (!currentBatchId) {
    throw new HttpsError('invalid-argument', 'currentBatchId is required.');
  }

  const currBatchSnap = await db.collection('work_report_batches').doc(currentBatchId).get();
  if (!currBatchSnap.exists) {
    throw new HttpsError('not-found', 'Current snapshot batch not found.');
  }
  const currBatch = currBatchSnap.data() || {};
  if (!isDailySnapshotType(currBatch.reportType as ReportType)) {
    throw new HttpsError(
      'failed-precondition',
      'compareDailySnapshotBatch is restricted exclusively to daily_snapshot batches.'
    );
  }

  let prevBatch: Record<string, unknown> | null = null;
  let prevRows: Array<{
    userId: string;
    email: string;
    candidateUid: string | null;
    totalHours: number;
    billableHours: number;
    rejectedHours: number;
  }> = [];

  if (previousBatchId) {
    const prevSnap = await db.collection('work_report_batches').doc(previousBatchId).get();
    if (!prevSnap.exists) {
      throw new HttpsError('not-found', 'Previous snapshot batch not found.');
    }
    prevBatch = prevSnap.data() || {};
    if (!isDailySnapshotType(prevBatch.reportType as ReportType)) {
      throw new HttpsError(
        'failed-precondition',
        'previousBatchId must also be a daily_snapshot batch.'
      );
    }
    const prevRowsSnap = await db
      .collection('work_reports')
      .where('batchId', '==', previousBatchId)
      .get();
    prevRows = prevRowsSnap.docs.map((d) => {
      const r = d.data();
      return {
        userId: String(r.userId || ''),
        email: String(r.email || ''),
        candidateUid: r.candidateUid ? String(r.candidateUid) : null,
        totalHours: Number(r.totalHours || 0),
        billableHours: Number(r.billableHours || 0),
        rejectedHours: Number(r.rejectedHours || 0),
      };
    });
  }

  const currRowsSnap = await db
    .collection('work_reports')
    .where('batchId', '==', currentBatchId)
    .get();
  const currRows = currRowsSnap.docs.map((d) => {
    const r = d.data();
    return {
      userId: String(r.userId || ''),
      email: String(r.email || ''),
      candidateUid: r.candidateUid ? String(r.candidateUid) : null,
      totalHours: Number(r.totalHours || 0),
      billableHours: Number(r.billableHours || 0),
      rejectedHours: Number(r.rejectedHours || 0),
    };
  });

  const comparison = compareDailySnapshots({
    currentBatch: {
      sourceCompany: String(currBatch.sourceCompany || ''),
      periodSemantics: (currBatch.periodSemantics || 'unconfirmed') as SnapshotPeriodSemantics,
      snapshotDate: currBatch.snapshotDate ? String(currBatch.snapshotDate) : null,
      reportingPeriodStart: currBatch.reportingPeriodStart
        ? String(currBatch.reportingPeriodStart)
        : null,
      reportingPeriodEnd: currBatch.reportingPeriodEnd ? String(currBatch.reportingPeriodEnd) : null,
    },
    previousBatch: prevBatch
      ? {
          sourceCompany: String(prevBatch.sourceCompany || ''),
          periodSemantics: (prevBatch.periodSemantics || 'unconfirmed') as SnapshotPeriodSemantics,
          snapshotDate: prevBatch.snapshotDate ? String(prevBatch.snapshotDate) : null,
          reportingPeriodStart: prevBatch.reportingPeriodStart
            ? String(prevBatch.reportingPeriodStart)
            : null,
          reportingPeriodEnd: prevBatch.reportingPeriodEnd
            ? String(prevBatch.reportingPeriodEnd)
            : null,
        }
      : null,
    currentRows: currRows,
    previousRows: prevRows,
  });

  const compRef = db.collection('snapshot_comparisons').doc();
  const writeBatch = db.batch();

  writeBatch.set(compRef, {
    comparisonId: compRef.id,
    sourceCompany: String(currBatch.sourceCompany || ''),
    currentBatchId,
    previousBatchId,
    deltaComputed: comparison.deltaComputed,
    deltaStatus: comparison.deltaStatus,
    summary: comparison.summary,
    comparisons: comparison.comparisons,
    comparedByUid: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'DAILY_SNAPSHOT_COMPARED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'snapshot_comparisons',
    targetId: compRef.id,
    metadata: {
      currentBatchId,
      previousBatchId,
      deltaComputed: comparison.deltaComputed,
      deltaStatus: comparison.deltaStatus,
      summary: comparison.summary,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    comparisonId: compRef.id,
    ...comparison,
  };
}

/**
 * 2. Admin approves a validated work-date-specific Daily Provisional Report Batch (`daily_provisional` ONLY).
 *    - Strictly rejects `daily_snapshot` (snapshot comparison is a separate workflow).
 *    - Uses configurable `payableHourSource` (rejects `'unconfirmed'` — NEVER assumes `billableHours`).
 *    - Snapshots the historical applicable hourly rate.
 *    - Creates provisional payable records (`paymentStatus: 'pending_payout'`) in `daily_payment_ledger`.
 *    - Does NOT add pending/approved amounts to `dailyPaymentsMade` (actual disbursements are separate).
 */
export async function handleApproveDailyReportBatch(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload || {}) as Record<string, unknown>;
  const batchId = typeof input.batchId === 'string' ? input.batchId.trim() : '';
  const applicableHourlyRate = Number(input.applicableHourlyRate);
  const rateSnapshotId =
    typeof input.rateSnapshotId === 'string' && input.rateSnapshotId.trim()
      ? input.rateSnapshotId.trim()
      : `RATE-${Date.now()}`;

  if (!batchId) {
    throw new HttpsError('invalid-argument', 'batchId is required.');
  }
  if (!Number.isFinite(applicableHourlyRate) || applicableHourlyRate <= 0) {
    throw new HttpsError('invalid-argument', 'A positive applicableHourlyRate is required.');
  }

  const batchRef = db.collection('work_report_batches').doc(batchId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) {
    throw new HttpsError('not-found', 'Work report batch not found.');
  }

  const batchData = batchSnap.data() || {};
  const reportType = batchData.reportType as ReportType;
  if (!isDailyProvisionalType(reportType)) {
    throw new HttpsError(
      'failed-precondition',
      'approveDailyReportBatch strictly accepts work-date-specific daily_provisional batches only. Keep daily_snapshot in the separate snapshot comparison workflow.'
    );
  }
  if (batchData.batchStatus !== 'ready_for_review') {
    throw new HttpsError(
      'failed-precondition',
      `Daily batch cannot be approved while status is "${batchData.batchStatus}".`
    );
  }

  const workDate = String(batchData.workDate || '');
  const periodStart = String(batchData.reportingPeriodStart || '');
  const periodEnd = String(batchData.reportingPeriodEnd || '');
  const sourceCompany = String(batchData.sourceCompany || '');

  if (!isIsoDate(workDate) || !isIsoDate(periodStart) || !isIsoDate(periodEnd)) {
    throw new HttpsError(
      'failed-precondition',
      'Confirmed workDate, reportingPeriodStart, and reportingPeriodEnd are required before approval.'
    );
  }

  // Configurable hour mapping — never silently assumes billableHours
  const payableHourSource = await resolveCompanyHourMapping(
    db,
    sourceCompany,
    input.payableHourSource
  );
  if (payableHourSource === 'unconfirmed') {
    throw new HttpsError(
      'failed-precondition',
      `Payable hour mapping for "${sourceCompany}" is unconfirmed. Configure company reporting policy or specify confirmed payableHourSource before approving provisional payouts.`
    );
  }

  const rowsSnap = await db.collection('work_reports').where('batchId', '==', batchId).get();
  if (rowsSnap.empty) {
    throw new HttpsError('failed-precondition', 'Batch contains no imported rows.');
  }

  const ledgerEntriesCreated: Array<{
    ledgerEntryId: string;
    candidateUid: string;
    candidateId: string;
    provisionalHours: number;
    provisionalPayableAmount: number;
    payableHourSource: PayableHourSource;
  }> = [];

  await db.runTransaction(async (tx) => {
    const freshBatch = await tx.get(batchRef);
    if (freshBatch.data()?.batchStatus !== 'ready_for_review') {
      throw new HttpsError('failed-precondition', 'Daily batch was already processed.');
    }

    const rowItems = rowsSnap.docs.map((d) => d.data());
    const summaryRefs = new Map<string, FirebaseFirestore.DocumentReference>();
    const existingSummaries = new Map<string, Record<string, unknown>>();

    for (const row of rowItems) {
      const candUid = String(row.candidateUid || '');
      if (!candUid) {
        throw new HttpsError(
          'failed-precondition',
          'Cannot approve batch containing unmatched candidates.'
        );
      }
      const summaryId = buildPeriodSummaryId(candUid, sourceCompany, periodStart, periodEnd);
      if (!summaryRefs.has(candUid)) {
        const sRef = db.collection('candidate_reporting_summaries').doc(summaryId);
        summaryRefs.set(candUid, sRef);
        const sSnap = await tx.get(sRef);
        existingSummaries.set(candUid, sSnap.exists ? sSnap.data() || {} : {});
      }
    }

    for (const row of rowItems) {
      const candUid = String(row.candidateUid);
      const candId = String(row.candidateId || '');

      const mapped = resolvePayableHours(
        {
          totalHours: Number(row.totalHours || 0),
          billableHours: Number(row.billableHours || 0),
          rejectedHours: Number(row.rejectedHours || 0),
        },
        payableHourSource
      );
      if (!mapped.ok || mapped.hours === undefined) {
        throw new HttpsError('failed-precondition', mapped.error || 'Unable to resolve payable hours.');
      }

      const calc = computeProvisionalPayable(mapped.hours, applicableHourlyRate);

      const ledgerEntryId = `${batchId}_${candUid}_${workDate}`;
      const ledgerRef = db.collection('daily_payment_ledger').doc(ledgerEntryId);

      tx.set(ledgerRef, {
        ledgerEntryId,
        idempotencyKey: ledgerEntryId,
        candidateUid: candUid,
        candidateId: candId,
        sourceBatchId: batchId,
        sourceCompany,
        workDate,
        reportingPeriodStart: periodStart,
        reportingPeriodEnd: periodEnd,
        // Preserved original external hour columns alongside configured mapping
        rawExternalHours: {
          totalHours: Number(row.totalHours || 0),
          billableHours: Number(row.billableHours || 0),
          rejectedHours: Number(row.rejectedHours || 0),
        },
        payableHourSource,
        provisionalHours: calc.provisionalHours,
        applicableHourlyRate: calc.applicableHourlyRate,
        rateSnapshotId,
        currency: 'INR',
        provisionalPayableAmount: calc.provisionalPayableAmount,
        paymentType: 'provisional_advance',
        paymentStatus: 'pending_payout', // Approval creates provisional payable ONLY; disbursement is separate!
        paymentReference: null,
        paidAt: null,
        createdByUid: auth.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      ledgerEntriesCreated.push({
        ledgerEntryId,
        candidateUid: candUid,
        candidateId: candId,
        provisionalHours: calc.provisionalHours,
        provisionalPayableAmount: calc.provisionalPayableAmount,
        payableHourSource,
      });

      const prevSummary = existingSummaries.get(candUid) || {};
      const nextDailyProvHours = roundHours(
        Number(prevSummary.dailyProvisionalHours || 0) + calc.provisionalHours
      );
      const nextDailyProvEarnings = roundCurrency(
        Number(prevSummary.dailyProvisionalEarnings || 0) + calc.provisionalPayableAmount
      );
      const nextDailyPending = roundCurrency(
        Number(prevSummary.dailyPaymentsPending || 0) + calc.provisionalPayableAmount
      );

      const sRef = summaryRefs.get(candUid)!;
      tx.set(
        sRef,
        {
          candidateUid: candUid,
          candidateId: candId,
          sourceCompany,
          reportingPeriodStart: periodStart,
          reportingPeriodEnd: periodEnd,
          applicableHourlyRate: calc.applicableHourlyRate,
          rateSnapshotId,
          payableHourSource,
          // dailyPaymentsMade is NEVER incremented on approval — only upon actual disbursement!
          dailyProvisionalHours: nextDailyProvHours,
          dailyProvisionalEarnings: nextDailyProvEarnings,
          dailyPaymentsPending: nextDailyPending,
          dailyPaymentsMade: Number(prevSummary.dailyPaymentsMade || 0),
          finalApprovedHours: prevSummary.finalApprovedHours ?? null,
          finalApprovedEarnings: prevSummary.finalApprovedEarnings ?? null,
          reconciliationDifference: prevSummary.reconciliationDifference ?? null,
          additionalPayable: Number(prevSummary.additionalPayable || 0),
          adjustmentUnderReview: Number(prevSummary.adjustmentUnderReview || 0),
          periodStatus: prevSummary.periodStatus || 'provisional',
          provisionalSupersededByFinal: Boolean(prevSummary.provisionalSupersededByFinal),
          latestDailyBatchId: batchId,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    tx.update(batchRef, {
      batchStatus: 'approved',
      approvedByUid: auth.uid,
      approvedAt: FieldValue.serverTimestamp(),
      applicableHourlyRate: roundCurrency(applicableHourlyRate),
      rateSnapshotId,
      payableHourSource,
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: 'DAILY_REPORT_BATCH_APPROVED',
      actorUid: auth.uid,
      actorRole: auth.role,
      targetUid: null,
      targetCollection: 'work_report_batches',
      targetId: batchId,
      metadata: {
        sourceCompany,
        workDate,
        applicableHourlyRate: roundCurrency(applicableHourlyRate),
        rateSnapshotId,
        payableHourSource,
        ledgerEntriesCount: ledgerEntriesCreated.length,
      },
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return {
    ok: true,
    batchId,
    batchStatus: 'approved',
    rateSnapshotId,
    applicableHourlyRate: roundCurrency(applicableHourlyRate),
    payableHourSource,
    ledgerEntriesCreated,
  };
}

/**
 * 3. Separate operation: Records an actual next-day daily payment disbursement.
 *    - Only entries transitioned to `paymentStatus: 'paid'` contribute to `dailyPaymentsMade`.
 *    - Idempotent: blocks double payment of the same ledger entry.
 *    - Local ledger recording only — NO live payment gateway integration in Phase 2A.
 */
export async function handleRecordDailyPaymentDisbursement(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload || {}) as Record<string, unknown>;
  const ledgerEntryId = typeof input.ledgerEntryId === 'string' ? input.ledgerEntryId.trim() : '';
  const paymentReference =
    typeof input.paymentReference === 'string' ? input.paymentReference.trim() : '';

  if (!ledgerEntryId || !paymentReference) {
    throw new HttpsError('invalid-argument', 'ledgerEntryId and paymentReference are required.');
  }

  const ledgerRef = db.collection('daily_payment_ledger').doc(ledgerEntryId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ledgerRef);
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Daily payment ledger entry not found.');
    }
    const entry = snap.data() || {};
    if (entry.paymentStatus === 'paid') {
      throw new HttpsError(
        'already-exists',
        `Ledger entry ${ledgerEntryId} is already marked paid (${entry.paymentReference}).`
      );
    }
    if (entry.paymentStatus !== 'pending_payout' && entry.paymentStatus !== 'processing') {
      throw new HttpsError(
        'failed-precondition',
        `Cannot disburse entry in status "${entry.paymentStatus}".`
      );
    }

    const summaryId = buildPeriodSummaryId(
      String(entry.candidateUid),
      String(entry.sourceCompany),
      String(entry.reportingPeriodStart),
      String(entry.reportingPeriodEnd)
    );
    const summaryRef = db.collection('candidate_reporting_summaries').doc(summaryId);
    const summarySnap = await tx.get(summaryRef);
    const prevSummary = summarySnap.exists ? summarySnap.data() || {} : {};
    const paidAmt = Number(entry.provisionalPayableAmount || 0);
    const nextPaymentsMade = roundCurrency(Number(prevSummary.dailyPaymentsMade || 0) + paidAmt);
    const nextPaymentsPending = roundCurrency(
      Math.max(0, Number(prevSummary.dailyPaymentsPending || 0) - paidAmt)
    );

    tx.update(ledgerRef, {
      paymentStatus: 'paid',
      paymentReference,
      paidAt: FieldValue.serverTimestamp(),
      disbursedByUid: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(
      summaryRef,
      {
        dailyPaymentsMade: nextPaymentsMade,
        dailyPaymentsPending: nextPaymentsPending,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(db.collection('audit_logs').doc(), {
      action: 'DAILY_PROVISIONAL_PAYMENT_RECORDED',
      actorUid: auth.uid,
      actorRole: auth.role,
      targetUid: String(entry.candidateUid),
      targetCollection: 'daily_payment_ledger',
      targetId: ledgerEntryId,
      metadata: {
        candidateId: entry.candidateId,
        workDate: entry.workDate,
        provisionalPayableAmount: entry.provisionalPayableAmount,
        paymentReference,
      },
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      ok: true,
      ledgerEntryId,
      paymentStatus: 'paid',
      paymentReference,
      provisionalPayableAmount: entry.provisionalPayableAmount,
      dailyPaymentsMade: nextPaymentsMade,
      dailyPaymentsPending: nextPaymentsPending,
    };
  });
}

/**
 * 4. Admin approves an authoritative Final Approved Hours Report (`weekly_final` / `period_final`)
 *    and reconciles each candidate strictly against ACTUAL daily disbursements (`paymentStatus === 'paid'`).
 *    - Uses configurable `payableHourSource` (rejects `'unconfirmed'`).
 *    - Preserves all historical daily rate snapshots and enforces explicit `finalRatePolicy`.
 *    - NEVER overwrites daily report records or daily payment ledger entries.
 *    - NEVER automatically recovers negative differences (`autoDeduct: false`, `recoveryAction: 'manual_review_only'`).
 */
export async function handleApproveFinalReportAndReconcile(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload || {}) as Record<string, unknown>;
  const batchId = typeof input.batchId === 'string' ? input.batchId.trim() : '';
  const requestedHourlyRate =
    input.applicableHourlyRate !== undefined ? Number(input.applicableHourlyRate) : undefined;
  const requestedRateSnapshotId =
    typeof input.rateSnapshotId === 'string' && input.rateSnapshotId.trim()
      ? input.rateSnapshotId.trim()
      : undefined;
  const finalRatePolicy = (input.finalRatePolicy ?? 'period_locked_rate') as FinalRatePolicy;
  const rateOverrideReason =
    typeof input.rateOverrideReason === 'string' ? input.rateOverrideReason.trim() : undefined;
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (!batchId) {
    throw new HttpsError('invalid-argument', 'batchId is required.');
  }
  if (!isValidFinalRatePolicy(finalRatePolicy)) {
    throw new HttpsError(
      'invalid-argument',
      'finalRatePolicy must be period_locked_rate or explicit_period_final_rate.'
    );
  }
  if (reason.length < 5) {
    throw new HttpsError(
      'invalid-argument',
      'A clear approval/reconciliation reason (min 5 chars) is required.'
    );
  }

  const batchRef = db.collection('work_report_batches').doc(batchId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) {
    throw new HttpsError('not-found', 'Final report batch not found.');
  }

  const batchData = batchSnap.data() || {};
  const reportType = batchData.reportType as ReportType;
  if (!isFinalReportType(reportType)) {
    throw new HttpsError(
      'failed-precondition',
      'approveFinalReportAndReconcile requires a weekly_final or period_final batch.'
    );
  }
  if (batchData.batchStatus !== 'ready_for_review') {
    throw new HttpsError(
      'failed-precondition',
      `Final batch cannot be approved while status is "${batchData.batchStatus}".`
    );
  }

  const sourceCompany = String(batchData.sourceCompany || '');
  const periodStart = String(batchData.reportingPeriodStart || '');
  const periodEnd = String(batchData.reportingPeriodEnd || '');
  const importRevision = Number(batchData.importRevision || 1);

  if (!isIsoDate(periodStart) || !isIsoDate(periodEnd)) {
    throw new HttpsError(
      'failed-precondition',
      'Confirmed reportingPeriodStart and reportingPeriodEnd are required before finalization.'
    );
  }

  // Configurable hour mapping — never silently assumes billableHours
  const payableHourSource = await resolveCompanyHourMapping(
    db,
    sourceCompany,
    input.payableHourSource
  );
  if (payableHourSource === 'unconfirmed') {
    throw new HttpsError(
      'failed-precondition',
      `Payable hour mapping for "${sourceCompany}" is unconfirmed. Configure company reporting policy or supply confirmed payableHourSource before finalizing reconciliation.`
    );
  }

  // Locate any prior approved final batch for the same period (never silently overwrite!)
  const priorFinalsSnap = await db
    .collection('work_report_batches')
    .where('sourceCompany', '==', sourceCompany)
    .where('reportType', '==', reportType)
    .where('reportingPeriodStart', '==', periodStart)
    .where('reportingPeriodEnd', '==', periodEnd)
    .where('batchStatus', '==', 'approved')
    .get();

  const priorFinalDoc = priorFinalsSnap.docs.find((d) => d.id !== batchId) || null;

  const finalRowsSnap = await db.collection('work_reports').where('batchId', '==', batchId).get();
  if (finalRowsSnap.empty) {
    throw new HttpsError('failed-precondition', 'Final batch contains no imported rows.');
  }

  // Query all daily payment ledger entries for this company & reporting period (never mutated!)
  const ledgerSnap = await db
    .collection('daily_payment_ledger')
    .where('sourceCompany', '==', sourceCompany)
    .where('reportingPeriodStart', '==', periodStart)
    .where('reportingPeriodEnd', '==', periodEnd)
    .get();

  const dailyTotalsByCandidate = new Map<
    string,
    {
      provisionalHours: number;
      provisionalEarnings: number;
      paymentsPending: number;
      paymentsMade: number;
      rateSnapshotsMap: Map<string, HistoricalRateSnapshot>;
    }
  >();

  for (const docSnap of ledgerSnap.docs) {
    const l = docSnap.data() || {};
    const cUid = String(l.candidateUid || '');
    if (!cUid) continue;
    const acc = dailyTotalsByCandidate.get(cUid) || {
      provisionalHours: 0,
      provisionalEarnings: 0,
      paymentsPending: 0,
      paymentsMade: 0,
      rateSnapshotsMap: new Map<string, HistoricalRateSnapshot>(),
    };

    const status = String(l.paymentStatus || '');
    const amount = Number(l.provisionalPayableAmount || 0);
    if (status !== 'reversed' && status !== 'failed') {
      acc.provisionalHours = roundHours(acc.provisionalHours + Number(l.provisionalHours || 0));
      acc.provisionalEarnings = roundCurrency(acc.provisionalEarnings + amount);
    }

    // STRICT PAYMENT LIFECYCLE RULE:
    // ONLY actual successfully disbursed (`paid`) ledger records count toward `dailyPaymentsMade`!
    if (status === 'paid') {
      acc.paymentsMade = roundCurrency(acc.paymentsMade + amount);
    } else if (status === 'pending_payout' || status === 'processing') {
      acc.paymentsPending = roundCurrency(acc.paymentsPending + amount);
    }

    // Preserve every historical hourly rate snapshot applied during the period
    const snapId = String(l.rateSnapshotId || 'UNKNOWN');
    const snapRate = roundCurrency(Number(l.applicableHourlyRate || 0));
    const snapKey = `${snapId}::${snapRate}`;
    const existingSnap = acc.rateSnapshotsMap.get(snapKey) || {
      rateSnapshotId: snapId,
      applicableHourlyRate: snapRate,
      workDates: [],
    };
    const wd = String(l.workDate || '');
    if (wd && !existingSnap.workDates.includes(wd)) {
      existingSnap.workDates.push(wd);
    }
    acc.rateSnapshotsMap.set(snapKey, existingSnap);

    dailyTotalsByCandidate.set(cUid, acc);
  }

  const reconciliations: Array<Record<string, unknown>> = [];
  const writeBatch = db.batch();

  // Supersede prior approved final batch & record immutable revision
  let revisionId: string | null = null;
  if (priorFinalDoc) {
    writeBatch.update(priorFinalDoc.ref, {
      batchStatus: 'superseded',
      supersededByBatchId: batchId,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const revRef = db.collection('work_report_revisions').doc();
    revisionId = revRef.id;
    writeBatch.set(revRef, {
      revisionId: revRef.id,
      sourceCompany,
      reportingPeriodStart: periodStart,
      reportingPeriodEnd: periodEnd,
      previousBatchId: priorFinalDoc.id,
      newBatchId: batchId,
      previousRevision: Number(priorFinalDoc.data()?.importRevision || 1),
      newRevision: importRevision,
      actorUid: auth.uid,
      actorRole: auth.role,
      reason,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  let appliedBatchRateSummary: { rate: number; snapshotId: string } | null = null;

  for (const rowDoc of finalRowsSnap.docs) {
    const row = rowDoc.data() || {};
    const candUid = String(row.candidateUid || '');
    const candId = String(row.candidateId || '');
    if (!candUid) {
      throw new HttpsError('failed-precondition', 'Final batch contains an unmatched candidate row.');
    }

    const mappedFinalHours = resolvePayableHours(
      {
        totalHours: Number(row.totalHours || 0),
        billableHours: Number(row.billableHours || 0),
        rejectedHours: Number(row.rejectedHours || 0),
      },
      payableHourSource
    );
    if (!mappedFinalHours.ok || mappedFinalHours.hours === undefined) {
      throw new HttpsError(
        'failed-precondition',
        mappedFinalHours.error || 'Unable to resolve final approved hours.'
      );
    }

    const dailyAcc = dailyTotalsByCandidate.get(candUid) || {
      provisionalHours: 0,
      provisionalEarnings: 0,
      paymentsPending: 0,
      paymentsMade: 0,
      rateSnapshotsMap: new Map<string, HistoricalRateSnapshot>(),
    };

    const historicalRateSnapshots = Array.from(dailyAcc.rateSnapshotsMap.values());
    const rateDecision = resolveFinalApplicableRate({
      finalRatePolicy,
      requestedHourlyRate,
      requestedRateSnapshotId,
      rateOverrideReason,
      historicalRateSnapshots,
    });

    if (!rateDecision.ok || !rateDecision.applicableHourlyRate || !rateDecision.rateSnapshotId) {
      throw new HttpsError(
        'failed-precondition',
        rateDecision.error || 'Unable to resolve authoritative final hourly rate.'
      );
    }

    appliedBatchRateSummary = {
      rate: rateDecision.applicableHourlyRate,
      snapshotId: rateDecision.rateSnapshotId,
    };

    const result = reconcileCandidatePeriod({
      dailyProvisionalHours: dailyAcc.provisionalHours,
      dailyProvisionalEarnings: dailyAcc.provisionalEarnings,
      dailyPaymentsPending: dailyAcc.paymentsPending,
      dailyPaymentsMade: dailyAcc.paymentsMade, // Strictly `paid` disbursements only!
      finalApprovedHours: mappedFinalHours.hours,
      applicableHourlyRate: rateDecision.applicableHourlyRate,
    });

    const reconciliationId = `${batchId}_${candUid}`;
    const recRef = db.collection('period_reconciliations').doc(reconciliationId);

    const recPayload = {
      reconciliationId,
      candidateUid: candUid,
      candidateId: candId,
      sourceCompany,
      reportingPeriodStart: periodStart,
      reportingPeriodEnd: periodEnd,
      finalBatchId: batchId,
      finalRevision: importRevision,
      revisionId,
      payableHourSource,
      rawFinalExternalHours: {
        totalHours: Number(row.totalHours || 0),
        billableHours: Number(row.billableHours || 0),
        rejectedHours: Number(row.rejectedHours || 0),
      },
      finalRatePolicy,
      applicableHourlyRate: rateDecision.applicableHourlyRate,
      rateSnapshotId: rateDecision.rateSnapshotId,
      rateOverrideReason: rateOverrideReason || null,
      historicalRateSnapshots,
      currency: 'INR',
      // Separate dashboard values
      dailyProvisionalHours: result.dailyProvisionalHours,
      dailyProvisionalEarnings: result.dailyProvisionalEarnings,
      dailyPaymentsPending: result.dailyPaymentsPending,
      dailyPaymentsMade: result.dailyPaymentsMade,
      finalApprovedHours: result.finalApprovedHours,
      finalApprovedEarnings: result.finalApprovedEarnings,
      reconciliationDifference: result.reconciliationDifference,
      additionalPayable: result.additionalPayable,
      adjustmentUnderReview: result.adjustmentUnderReview,
      outcome: result.outcome,
      autoDeduct: false as const,
      recoveryAction: result.recoveryAction,
      reconciledByUid: auth.uid,
      reason,
      createdAt: FieldValue.serverTimestamp(),
    };

    writeBatch.set(recRef, recPayload);

    // Positive balance -> create immutable Additional Payable
    if (result.outcome === 'additional_payable' && result.additionalPayable > 0) {
      const payRef = db.collection('additional_payables').doc(reconciliationId);
      writeBatch.set(payRef, {
        payableId: reconciliationId,
        reconciliationId,
        candidateUid: candUid,
        candidateId: candId,
        sourceCompany,
        reportingPeriodStart: periodStart,
        reportingPeriodEnd: periodEnd,
        finalBatchId: batchId,
        amount: result.additionalPayable,
        currency: 'INR',
        status: 'pending_payout',
        createdByUid: auth.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    // Negative balance -> create review-required adjustment (NEVER auto-deduct or auto-recover!)
    if (result.outcome === 'adjustment_under_review' && result.adjustmentUnderReview > 0) {
      const adjRef = db.collection('hour_adjustments').doc(`REV_${reconciliationId}`);
      writeBatch.set(adjRef, {
        adjustmentId: `REV_${reconciliationId}`,
        candidateUid: candUid,
        candidateId: candId,
        sourceCompany,
        reportingPeriodStart: periodStart,
        reportingPeriodEnd: periodEnd,
        linkedBatchId: batchId,
        linkedReconciliationId: reconciliationId,
        linkedRevisionId: revisionId,
        deltaHours: roundHours(result.finalApprovedHours - result.dailyProvisionalHours),
        amount: result.adjustmentUnderReview,
        currency: 'INR',
        adjustmentType: 'negative_reconciliation_review',
        status: 'under_review',
        autoDeduct: false,
        recoveryAction: 'manual_review_only',
        reason:
          'Actual daily advances exceeded final approved earnings. Manual Admin review required; no automatic deduction or recovery applied.',
        createdByUid: auth.uid,
        approvedByUid: null,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    // Update Candidate Period Summary
    const summaryId = buildPeriodSummaryId(candUid, sourceCompany, periodStart, periodEnd);
    const summaryRef = db.collection('candidate_reporting_summaries').doc(summaryId);
    writeBatch.set(
      summaryRef,
      {
        candidateUid: candUid,
        candidateId: candId,
        sourceCompany,
        reportingPeriodStart: periodStart,
        reportingPeriodEnd: periodEnd,
        payableHourSource,
        finalRatePolicy,
        applicableHourlyRate: rateDecision.applicableHourlyRate,
        rateSnapshotId: rateDecision.rateSnapshotId,
        historicalRateSnapshots,
        dailyProvisionalHours: result.dailyProvisionalHours,
        dailyProvisionalEarnings: result.dailyProvisionalEarnings,
        dailyPaymentsPending: result.dailyPaymentsPending,
        dailyPaymentsMade: result.dailyPaymentsMade,
        finalApprovedHours: result.finalApprovedHours,
        finalApprovedEarnings: result.finalApprovedEarnings,
        reconciliationDifference: result.reconciliationDifference,
        additionalPayable: result.additionalPayable,
        adjustmentUnderReview: result.adjustmentUnderReview,
        reconciliationOutcome: result.outcome,
        autoDeduct: false,
        recoveryAction: result.recoveryAction,
        periodStatus: 'finalized',
        provisionalSupersededByFinal: true,
        activeFinalBatchId: batchId,
        activeFinalRevision: importRevision,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    reconciliations.push({
      reconciliationId,
      candidateUid: candUid,
      candidateId: candId,
      appliedHourlyRate: rateDecision.applicableHourlyRate,
      appliedRateSnapshotId: rateDecision.rateSnapshotId,
      finalRatePolicy,
      payableHourSource,
      historicalRateSnapshots,
      ...result,
    });
  }

  writeBatch.update(batchRef, {
    batchStatus: 'approved',
    supersedesBatchId: priorFinalDoc ? priorFinalDoc.id : null,
    approvedByUid: auth.uid,
    approvedAt: FieldValue.serverTimestamp(),
    payableHourSource,
    finalRatePolicy,
    applicableHourlyRate: appliedBatchRateSummary?.rate ?? null,
    rateSnapshotId: appliedBatchRateSummary?.snapshotId ?? null,
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'FINAL_REPORT_APPROVED_AND_RECONCILED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'work_report_batches',
    targetId: batchId,
    metadata: {
      sourceCompany,
      reportingPeriodStart: periodStart,
      reportingPeriodEnd: periodEnd,
      importRevision,
      supersededBatchId: priorFinalDoc ? priorFinalDoc.id : null,
      revisionId,
      payableHourSource,
      finalRatePolicy,
      applicableHourlyRate: appliedBatchRateSummary?.rate ?? null,
      rateSnapshotId: appliedBatchRateSummary?.snapshotId ?? null,
      reconciledCandidates: reconciliations.length,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    batchId,
    importRevision,
    supersededBatchId: priorFinalDoc ? priorFinalDoc.id : null,
    revisionId,
    payableHourSource,
    finalRatePolicy,
    reconciliations,
  };
}

/**
 * 5. Read-only candidate reporting & reconciliation summary endpoint.
 *    - Enforces candidate self-only isolation (or internal staff read).
 */
export async function handleGetCandidateReportingSummary(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const targetUid =
    typeof requestedUid === 'string' && requestedUid.trim() ? requestedUid.trim() : auth.uid;

  if (targetUid !== auth.uid && (!auth.role || !INTERNAL_READ_ROLES.has(auth.role))) {
    throw new HttpsError(
      'permission-denied',
      'You are not authorized to view another candidate reporting or payment ledger summary.'
    );
  }

  const [summariesSnap, ledgerSnap, reconciliationsSnap, adjustmentsSnap] = await Promise.all([
    db.collection('candidate_reporting_summaries').where('candidateUid', '==', targetUid).get(),
    db.collection('daily_payment_ledger').where('candidateUid', '==', targetUid).get(),
    db.collection('period_reconciliations').where('candidateUid', '==', targetUid).get(),
    db.collection('hour_adjustments').where('candidateUid', '==', targetUid).get(),
  ]);

  return {
    candidateUid: targetUid,
    summaries: summariesSnap.docs.map((d) => ({ id: d.id, ...serializeRecord(d.data()) })),
    dailyPaymentLedger: ledgerSnap.docs.map((d) => ({ id: d.id, ...serializeRecord(d.data()) })),
    reconciliations: reconciliationsSnap.docs.map((d) => ({
      id: d.id,
      ...serializeRecord(d.data()),
    })),
    adjustments: adjustmentsSnap.docs.map((d) => ({ id: d.id, ...serializeRecord(d.data()) })),
  };
}

/**
 * 6. Operations Dashboard Overview (Management / Admin / Super Admin).
 *    Returns active candidates, project counts, pending batches, rejected hours,
 *    discrepancies, import errors, and revision history.
 */
export async function handleGetWorkOperationsOverview(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  const auth = requireAuthContext(caller);
  if (!auth.role || !INTERNAL_READ_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Management, Admin, or Super Admin staff may inspect work operations telemetry.'
    );
  }

  const [candsSnap, projsSnap, batchesSnap, revsSnap, adjSnap, reportsSnap] = await Promise.all([
    db.collection('candidates').limit(500).get(),
    db.collection('projects').limit(200).get(),
    db.collection('work_report_batches').limit(200).get(),
    db.collection('work_report_revisions').limit(100).get(),
    db.collection('hour_adjustments').limit(200).get(),
    db.collection('work_reports').limit(500).get(),
  ]);

  let activeCandidates = 0;
  const projectWiseCandidates: Record<string, number> = {};
  for (const d of candsSnap.docs) {
    const c = d.data();
    if (c.lifecycleState === 'Work Active') activeCandidates += 1;
    if (c.assignedProjectId) {
      const pId = String(c.assignedProjectId);
      projectWiseCandidates[pId] = (projectWiseCandidates[pId] || 0) + 1;
    }
  }

  const batches: Array<Record<string, unknown>> = batchesSnap.docs.map((d) => ({
    id: d.id,
    ...serializeRecord(d.data()),
  }));
  const pendingBatches = batches.filter(
    (b) =>
      b.batchStatus === 'ready_for_review' || b.batchStatus === 'pending_metadata_confirmation'
  ).length;
  const importErrorBatches = batches.filter(
    (b) => b.batchStatus === 'validation_failed'
  ).length;

  let totalRejectedHours = 0;
  for (const r of reportsSnap.docs) {
    totalRejectedHours += Number(r.data().rejectedHours || 0);
  }

  const discrepancies = adjSnap.docs.map((d) => ({ id: d.id, ...serializeRecord(d.data()) }));
  const revisions = revsSnap.docs.map((d) => ({ id: d.id, ...serializeRecord(d.data()) }));

  return {
    ok: true,
    metrics: {
      totalCandidates: candsSnap.size,
      activeCandidates,
      totalProjects: projsSnap.size,
      pendingBatches,
      importErrorBatches,
      totalRejectedHours: Math.round(totalRejectedHours * 100) / 100,
      discrepancyCount: discrepancies.length,
    },
    projectWiseCandidates,
    batches,
    revisions,
    discrepancies,
  };
}
