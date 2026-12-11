import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  compareDailySnapshots,
  computeProvisionalPayable,
  reconcileCandidatePeriod,
  resolveFinalApplicableRate,
  resolvePayableHours,
  validateExternalReportRows,
} from '../src/domain/reportingReconciliation';
import {
  handleApproveDailyReportBatch,
  handleApproveFinalReportAndReconcile,
  handleCompareDailySnapshotBatch,
  handleConfigureCompanyReportingPolicy,
  handleGetCandidateReportingSummary,
  handleImportWorkReportBatch,
  handleRecordDailyPaymentDisbursement,
} from '../src/handlers/reportingHandlers';

const SAMPLE_CANDIDATES = [
  { uid: 'uid-a', candidateId: 'FZ-CAN-000001', email: 'a@example.in', externalUserId: 'KVR-101' },
  { uid: 'uid-b', candidateId: 'FZ-CAN-000002', email: 'b@example.in', externalUserId: 'KVR-102' },
];

describe('FutureZar Reporting & Reconciliation — Validation, Classification & Hour Mapping', () => {
  it('validates work-date-specific daily_provisional rows linked to actual workDate', () => {
    const res = validateExternalReportRows({
      rawRows: [
        {
          userId: 'KVR-101',
          username: 'aarav_k',
          email: 'a@example.in',
          totalHours: 9,
          billableHours: 8,
          rejectedHours: 1,
        },
      ],
      candidates: SAMPLE_CANDIDATES,
      reportType: 'daily_provisional',
      workDate: '2026-12-09',
      reportingPeriodStart: '2026-12-07',
      reportingPeriodEnd: '2026-12-13',
    });

    expect(res.recommendedStatus).toBe('ready_for_review');
    expect(res.summary.validRows).toBe(1);
    expect(res.rows[0].candidateUid).toBe('uid-a');
    expect(res.rows[0].candidateId).toBe('FZ-CAN-000001');
  });

  it('rejects daily_provisional when workDate falls outside reporting period', () => {
    const res = validateExternalReportRows({
      rawRows: [
        {
          userId: 'KVR-101',
          username: 'aarav_k',
          email: 'a@example.in',
          totalHours: 8,
          billableHours: 8,
          rejectedHours: 0,
        },
      ],
      candidates: SAMPLE_CANDIDATES,
      reportType: 'daily_provisional',
      workDate: '2026-12-20',
      reportingPeriodStart: '2026-12-07',
      reportingPeriodEnd: '2026-12-13',
    });

    expect(res.recommendedStatus).toBe('validation_failed');
    expect(res.summary.blockingErrors.join(' ')).toMatch(/workDate must fall within/i);
  });

  it('requires Admin date confirmation when report dates or period dates are missing', () => {
    const res = validateExternalReportRows({
      rawRows: [
        {
          userId: 'KVR-101',
          username: 'aarav_k',
          email: 'a@example.in',
          totalHours: 8,
          billableHours: 8,
          rejectedHours: 0,
        },
      ],
      candidates: SAMPLE_CANDIDATES,
      reportType: 'daily_snapshot',
      snapshotDate: null,
      reportingPeriodStart: null,
      reportingPeriodEnd: null,
    });

    expect(res.recommendedStatus).toBe('pending_metadata_confirmation');
    expect(res.summary.missingMetadataFields).toContain('snapshotDate');
    expect(res.summary.missingMetadataFields).toContain('reportingPeriodStart');
    expect(res.summary.missingMetadataFields).toContain('reportingPeriodEnd');
  });

  it('blocks duplicate users, unmatched candidates, and overflowing/negative hours', () => {
    const res = validateExternalReportRows({
      rawRows: [
        {
          userId: 'KVR-101',
          username: 'dup1',
          email: 'a@example.in',
          totalHours: 8,
          billableHours: 7,
          rejectedHours: 1,
        },
        {
          userId: 'KVR-101',
          username: 'dup2',
          email: 'a@example.in',
          totalHours: 5,
          billableHours: 6,
          rejectedHours: 0,
        },
        {
          userId: 'UNKNOWN-999',
          username: 'ghost',
          email: 'ghost@example.in',
          totalHours: 4,
          billableHours: 4,
          rejectedHours: 0,
        },
      ],
      candidates: SAMPLE_CANDIDATES,
      reportType: 'daily_provisional',
      workDate: '2026-12-09',
      reportingPeriodStart: '2026-12-07',
      reportingPeriodEnd: '2026-12-13',
    });

    expect(res.recommendedStatus).toBe('validation_failed');
    expect(res.summary.duplicateUserRows).toBe(1);
    expect(res.summary.unmatchedUsers).toBe(1);
    expect(res.summary.blockingErrors.length).toBeGreaterThanOrEqual(3);
  });

  it('never calculates daily_snapshot deltas unless cumulative semantics are explicitly confirmed', () => {
    const prevRows = [
      { userId: 'KVR-101', email: 'a@example.in', candidateUid: 'uid-a', totalHours: 20, billableHours: 18, rejectedHours: 2 },
      { userId: 'KVR-102', email: 'b@example.in', candidateUid: 'uid-b', totalHours: 15, billableHours: 15, rejectedHours: 0 },
    ];
    const currRows = [
      // Decrease in billableHours + correction
      { userId: 'KVR-101', email: 'a@example.in', candidateUid: 'uid-a', totalHours: 20, billableHours: 16, rejectedHours: 4 },
      // KVR-102 missing; KVR-103 new
      { userId: 'KVR-103', email: 'c@example.in', candidateUid: 'uid-c', totalHours: 5, billableHours: 5, rejectedHours: 0 },
    ];

    const blocked = compareDailySnapshots({
      currentBatch: {
        sourceCompany: 'KVR',
        periodSemantics: 'unconfirmed',
        snapshotDate: '2026-12-10',
        reportingPeriodStart: '2026-12-01',
        reportingPeriodEnd: '2026-12-10',
      },
      previousBatch: {
        sourceCompany: 'KVR',
        periodSemantics: 'unconfirmed',
        snapshotDate: '2026-12-09',
        reportingPeriodStart: '2026-12-01',
        reportingPeriodEnd: '2026-12-09',
      },
      currentRows: currRows,
      previousRows: prevRows,
    });

    expect(blocked.deltaComputed).toBe(false);
    expect(blocked.deltaStatus).toBe('blocked_unconfirmed_semantics');
    expect(blocked.summary.decreasesDetected).toBe(1);
    expect(blocked.summary.correctionsDetected).toBe(1);
    expect(blocked.summary.missingUsers).toBe(1);
    expect(blocked.summary.newUsers).toBe(1);
    for (const c of blocked.comparisons) {
      expect(c.deltaTotalHours).toBeNull();
      expect(c.deltaBillableHours).toBeNull();
      expect(c.deltaRejectedHours).toBeNull();
    }

    const confirmed = compareDailySnapshots({
      currentBatch: {
        sourceCompany: 'KVR',
        periodSemantics: 'cumulative_period',
        snapshotDate: '2026-12-10',
        reportingPeriodStart: '2026-12-01',
        reportingPeriodEnd: '2026-12-10',
      },
      previousBatch: {
        sourceCompany: 'KVR',
        periodSemantics: 'cumulative_period',
        snapshotDate: '2026-12-09',
        reportingPeriodStart: '2026-12-01',
        reportingPeriodEnd: '2026-12-09',
      },
      currentRows: currRows,
      previousRows: prevRows,
    });

    expect(confirmed.deltaComputed).toBe(true);
    expect(confirmed.deltaStatus).toBe('computed_confirmed_cumulative');
    const kvr101 = confirmed.comparisons.find((c) => c.userId === 'KVR-101');
    expect(kvr101?.deltaBillableHours).toBe(-2);
    expect(kvr101?.deltaRejectedHours).toBe(2);
    expect(kvr101?.flags).toContain('DECREASE_DETECTED');
    expect(kvr101?.flags).toContain('CORRECTION_DETECTED');
  });

  it('refuses unconfirmed payable hour mapping and supports configurable hour sources', () => {
    const sampleRow = { totalHours: 10, billableHours: 7.5, rejectedHours: 1.5 };

    expect(resolvePayableHours(sampleRow, 'unconfirmed').ok).toBe(false);
    expect(resolvePayableHours(sampleRow, undefined).ok).toBe(false);

    expect(resolvePayableHours(sampleRow, 'billableHours')).toEqual({ ok: true, hours: 7.5 });
    expect(resolvePayableHours(sampleRow, 'totalHours')).toEqual({ ok: true, hours: 10 });
    expect(resolvePayableHours(sampleRow, 'totalMinusRejected')).toEqual({ ok: true, hours: 8.5 });
  });

  it('calculates provisional payable amount with historical rate snapshot', () => {
    const calc = computeProvisionalPayable(7.5, 320);
    expect(calc).toEqual({
      provisionalHours: 7.5,
      applicableHourlyRate: 320,
      provisionalPayableAmount: 2400,
    });
  });

  it('enforces final rate snapshot resolution policies and blocks silent rate conflicts', () => {
    const singleSnapshot = [
      { rateSnapshotId: 'RATE-DEC-V1', applicableHourlyRate: 300, workDates: ['2026-12-09'] },
    ];
    const multiSnapshots = [
      { rateSnapshotId: 'RATE-DEC-V1', applicableHourlyRate: 300, workDates: ['2026-12-08'] },
      { rateSnapshotId: 'RATE-DEC-V2', applicableHourlyRate: 350, workDates: ['2026-12-09'] },
    ];

    // Locked rate matches historical snapshot
    expect(
      resolveFinalApplicableRate({
        finalRatePolicy: 'period_locked_rate',
        historicalRateSnapshots: singleSnapshot,
      })
    ).toEqual({ ok: true, applicableHourlyRate: 300, rateSnapshotId: 'RATE-DEC-V1' });

    // Locked rate blocks conflicting requested rate
    expect(
      resolveFinalApplicableRate({
        finalRatePolicy: 'period_locked_rate',
        requestedHourlyRate: 350,
        historicalRateSnapshots: singleSnapshot,
      }).ok
    ).toBe(false);

    // Locked rate blocks ambiguous multi-rate period
    expect(
      resolveFinalApplicableRate({
        finalRatePolicy: 'period_locked_rate',
        historicalRateSnapshots: multiSnapshots,
      }).ok
    ).toBe(false);

    // Explicit final rate requires override reason when differing from historical snapshot
    expect(
      resolveFinalApplicableRate({
        finalRatePolicy: 'explicit_period_final_rate',
        requestedHourlyRate: 350,
        requestedRateSnapshotId: 'RATE-DEC-V2',
        historicalRateSnapshots: multiSnapshots,
      }).ok
    ).toBe(false);

    expect(
      resolveFinalApplicableRate({
        finalRatePolicy: 'explicit_period_final_rate',
        requestedHourlyRate: 350,
        requestedRateSnapshotId: 'RATE-DEC-V2',
        rateOverrideReason: 'Mid-week rate revision approved by operations effective W49.',
        historicalRateSnapshots: multiSnapshots,
      })
    ).toEqual({ ok: true, applicableHourlyRate: 350, rateSnapshotId: 'RATE-DEC-V2' });
  });

  it('subtracts ONLY actual dailyPaymentsMade (never pending amounts) and never auto-recovers negatives', () => {
    // Provisional earnings = ₹3,600 (₹2,400 actually paid + ₹1,200 still pending_payout)
    // Final Approved Earnings = 10h * ₹300 = ₹3,000 -> Net = ₹3,000 - ₹2,400 = +₹600 (NOT -₹600!)
    const pos = reconcileCandidatePeriod({
      dailyProvisionalHours: 12,
      dailyProvisionalEarnings: 3600,
      dailyPaymentsPending: 1200,
      dailyPaymentsMade: 2400,
      finalApprovedHours: 10,
      applicableHourlyRate: 300,
    });
    expect(pos.finalApprovedEarnings).toBe(3000);
    expect(pos.dailyPaymentsMade).toBe(2400);
    expect(pos.dailyPaymentsPending).toBe(1200);
    expect(pos.reconciliationDifference).toBe(600);
    expect(pos.additionalPayable).toBe(600);
    expect(pos.outcome).toBe('additional_payable');
    expect(pos.autoDeduct).toBe(false);

    const zero = reconcileCandidatePeriod({
      dailyProvisionalHours: 8,
      dailyProvisionalEarnings: 2400,
      dailyPaymentsMade: 2400,
      finalApprovedHours: 8,
      applicableHourlyRate: 300,
    });
    expect(zero.reconciliationDifference).toBe(0);
    expect(zero.outcome).toBe('reconciled');

    const neg = reconcileCandidatePeriod({
      dailyProvisionalHours: 10,
      dailyProvisionalEarnings: 3000,
      dailyPaymentsMade: 3000,
      finalApprovedHours: 7,
      applicableHourlyRate: 300,
    });
    expect(neg.reconciliationDifference).toBe(-900);
    expect(neg.additionalPayable).toBe(0);
    expect(neg.adjustmentUnderReview).toBe(900);
    expect(neg.outcome).toBe('adjustment_under_review');
    expect(neg.autoDeduct).toBe(false);
    expect(neg.recoveryAction).toBe('manual_review_only');
  });
});

describe('FutureZar Reporting & Reconciliation — Server Authorization Guards', () => {
  const dummyDb = {} as Firestore;
  const candidateCaller = {
    uid: 'cand-1',
    email: 'cand1@test.local',
    emailVerified: true,
    role: 'candidate' as const,
  };

  it('blocks non-admin callers from policy config, importing, snapshot comparison, approving, disbursing, or reconciling', async () => {
    await expect(
      handleConfigureCompanyReportingPolicy(dummyDb, candidateCaller, {})
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(handleImportWorkReportBatch(dummyDb, candidateCaller, {})).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(
      handleCompareDailySnapshotBatch(dummyDb, candidateCaller, {})
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(handleApproveDailyReportBatch(dummyDb, candidateCaller, {})).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(
      handleRecordDailyPaymentDisbursement(dummyDb, candidateCaller, {})
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(
      handleApproveFinalReportAndReconcile(dummyDb, candidateCaller, {})
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('prevents a candidate from reading another candidate reporting summary', async () => {
    await expect(
      handleGetCandidateReportingSummary(dummyDb, candidateCaller, 'cand-2')
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });
});
