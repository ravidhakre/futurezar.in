import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applySegmentMark,
  calculateQcPayableAmount,
  computeSegmentTotals,
  convertInrForCountry,
  evaluateSubmissionQcResult,
  mergeAdjacentSegments,
  normalizeSegments,
  resetSegmentToPending,
  splitSegmentAt,
  updateSegmentBounds,
  validateCompleteTimeline,
} from '../../workers/futurezar-api/src/videoQcSegmentEngine.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

const TEST_ENV = {
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
};

function createMockFirestore(initial = {}) {
  const store = {};
  for (const [col, docs] of Object.entries(initial)) {
    store[col] = {};
    for (const [id, data] of Object.entries(docs)) {
      store[col][id] = { id, ...JSON.parse(JSON.stringify(data)) };
    }
  }
  const ensure = (col) => {
    if (!store[col]) store[col] = {};
    return store[col];
  };
  return {
    configured: true,
    async getDoc(col, id) {
      const f = ensure(col)[id];
      return f ? JSON.parse(JSON.stringify(f)) : null;
    },
    async listDocs(col) {
      return Object.values(ensure(col)).map((d) => JSON.parse(JSON.stringify(d)));
    },
    async setDoc(col, id, data) {
      ensure(col)[id] = { id, ...JSON.parse(JSON.stringify(data)) };
    },
    async patchDoc(col, id, data) {
      const cur = ensure(col)[id] || { id };
      ensure(col)[id] = { ...cur, ...JSON.parse(JSON.stringify(data)) };
    },
    async deleteDoc(col, id) {
      delete ensure(col)[id];
    },
    async commitWrites(writes) {
      for (const w of writes) {
        if (w.type === 'create') {
          if (ensure(w.collection)[w.docId]) throw new Error(`ALREADY_EXISTS: ${w.collection}/${w.docId}`);
          ensure(w.collection)[w.docId] = { id: w.docId, ...JSON.parse(JSON.stringify(w.data)) };
        } else if (w.type === 'patch') {
          const cur = ensure(w.collection)[w.docId] || { id: w.docId };
          ensure(w.collection)[w.docId] = { ...cur, ...JSON.parse(JSON.stringify(w.data)) };
        } else if (w.type === 'set') {
          ensure(w.collection)[w.docId] = { id: w.docId, ...JSON.parse(JSON.stringify(w.data)) };
        }
      }
    },
  };
}

function makeReq(pathname, { method = 'POST', token = 'super', body = null } = {}) {
  return new Request(`https://worker.test${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
    },
    ...(body !== null && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  });
}

describe('FutureZar — Advanced Segment Video QC, Hourly INR Payouts & Multi-Currency FX Suite', () => {
  it('computes exact millisecond segment splits/merges/totals matching the 60s specification (35s approved = 58.33%, 25s rejected = 41.67%)', () => {
    const totalMs = 60_000;
    let segs = normalizeSegments([], totalMs, { submissionId: 'sub-60' });
    expect(segs).toHaveLength(1);
    expect(segs[0].decision).toBe('PENDING');

    segs = applySegmentMark(segs, { startMs: 0, endMs: 10_000, decision: 'REJECTED', rejectionReason: 'Blurry Video', totalDurationMs: totalMs });
    segs = applySegmentMark(segs, { startMs: 10_000, endMs: 20_000, decision: 'APPROVED', totalDurationMs: totalMs });
    segs = applySegmentMark(segs, { startMs: 20_000, endMs: 35_000, decision: 'REJECTED', rejectionReason: 'Camera Shake', totalDurationMs: totalMs });
    segs = applySegmentMark(segs, { startMs: 35_000, endMs: 60_000, decision: 'APPROVED', totalDurationMs: totalMs });

    const validation = validateCompleteTimeline(segs, totalMs);
    expect(validation.valid).toBe(true);
    expect(validation.totals.originalDurationMs).toBe(60_000);
    expect(validation.totals.approvedDurationMs).toBe(35_000);
    expect(validation.totals.rejectedDurationMs).toBe(25_000);
    expect(validation.totals.pendingDurationMs).toBe(0);
    expect(validation.totals.approvedPct).toBe(58.33);
    expect(validation.totals.rejectedPct).toBe(41.67);

    // Spec Section 12 exact payment example: 35s at ₹10/approved minute = ₹5.83
    const qcResult = evaluateSubmissionQcResult(validation.totals, { minApprovedPct: 50, allowPartialApproval: true });
    expect(qcResult.qcStatus).toBe('PARTIALLY_APPROVED');
    const payMin = calculateQcPayableAmount({
      totals: validation.totals,
      project: { paymentModel: 'PER_APPROVED_MINUTE', unitRateInr: 10, qcPolicy: { allowPartialApproval: true, partialApprovalEarnsPayment: true } },
      qcResult,
    });
    expect(payMin.payableAmountInr).toBe(5.83);

    // Primary INR hourly rate model: 18 approved minutes (1,080,000 ms = 0.3 hr) at ₹300/hr = ₹90.00
    const totals18m = computeSegmentTotals([{ startMs: 0, endMs: 1_080_000, decision: 'APPROVED' }], 1_080_000);
    const payHr = calculateQcPayableAmount({
      totals: totals18m,
      project: { paymentModel: 'PER_APPROVED_HOUR', hourlyRateInr: 300 },
      qcResult: { qcStatus: 'APPROVED' },
    });
    expect(payHr.approvedHours).toBe(0.3);
    expect(payHr.payableAmountInr).toBe(90);

    // Split, update boundary, merge, and reset to pending preserve continuity
    const splitSegs = splitSegmentAt(segs, segs[3].segmentId, 45_000);
    expect(splitSegs).toHaveLength(5);
    const resized = updateSegmentBounds(splitSegs, splitSegs[3].segmentId, { endMs: 48_000, totalDurationMs: totalMs });
    expect(resized[3].endMs).toBe(48_000);
    expect(resized[4].startMs).toBe(48_000);
    const merged = mergeAdjacentSegments(resized, resized[3].segmentId, resized[4].segmentId);
    expect(merged).toHaveLength(4);
    const withPending = resetSegmentToPending(merged, merged[0].segmentId);
    expect(validateCompleteTimeline(withPending, totalMs).valid).toBe(false);
  });

  it('converts INR hourly rates to viewer country currencies using daily FX rates and serves GET /api/fx-rates', async () => {
    const rates = { INR: 1, USD: 0.012, GBP: 0.0095, AED: 0.044 };
    const india = convertInrForCountry(300, 'IN', rates);
    expect(india.currencyCode).toBe('INR');
    expect(india.formattedLocal).toBe('₹300');

    const usa = convertInrForCountry(300, 'US', rates);
    expect(usa.currencyCode).toBe('USD');
    expect(usa.convertedAmount).toBe(3.6);
    expect(usa.displayLabel).toContain('$3.60');
    expect(usa.displayLabel).toContain('₹300 INR');

    const uae = convertInrForCountry(300, 'AE', rates);
    expect(uae.currencyCode).toBe('AED');
    expect(uae.convertedAmount).toBe(13.2);

    const firestore = createMockFirestore();
    const fxRes = await handleWorkerRequest(
      makeReq('/api/fx-rates', { method: 'GET', token: '' }),
      TEST_ENV,
      {
        firestore,
        now: new Date('2026-12-31T01:00:00Z'),
        fetchFxRates: async () => rates,
      }
    );
    expect(fxRes.status).toBe(200);
    const fxJson = await fxRes.json();
    expect(fxJson.ok).toBe(true);
    expect(fxJson.base).toBe('INR');
    expect(fxJson.rates.USD).toBe(0.012);
  });

  it('enforces complete timeline validation, QC isolation, idempotent central wallet/work_report payout credit, and removes cluttered Immutable QC History from VideoQcReviewPanel', async () => {
    const firestore = createMockFirestore({
      staff_profiles: {
        'qc-1': { uid: 'qc-1', fullName: 'Reviewer One', status: 'ACTIVE', staffRole: 'quality_analyst', permissions: ['qc.review'] },
        'qc-2': { uid: 'qc-2', fullName: 'Reviewer Two', status: 'ACTIVE', staffRole: 'quality_analyst', permissions: ['qc.review'] },
      },
      dataset_projects: {
        'proj-1': {
          name: 'Kitchen POV Dataset',
          hourlyRateInr: 600,
          paymentModel: 'PER_APPROVED_HOUR',
          qcPolicy: { minApprovedPct: 50, allowPartialApproval: true, partialApprovalEarnsPayment: true },
        },
      },
      dataset_task_assignments: {
        't1_cand-1': {
          projectId: 'proj-1',
          taskId: 't1',
          candidateUid: 'cand-1',
          candidateName: 'Aarav',
          status: 'Submitted',
        },
      },
      dataset_video_submissions: {
        't1_cand-1': {
          assignmentId: 't1_cand-1',
          projectId: 'proj-1',
          projectName: 'Kitchen POV Dataset',
          taskId: 't1',
          taskTitle: 'Cutting Task 30m',
          candidateUid: 'cand-1',
          candidateId: 'FZ-001',
          candidateName: 'Aarav',
          durationSec: 1800, // 30 minutes
          assignedQcUid: 'qc-1',
          qcStatus: 'PENDING_QC',
          revisionNumber: 1,
        },
      },
    });

    const verifyToken = async (tok) => {
      const map = {
        super: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin', emailVerified: true },
        qc1: { uid: 'qc-1', email: 'qc1@futurezar.ai', role: 'employee', emailVerified: true },
        qc2: { uid: 'qc-2', email: 'qc2@futurezar.ai', role: 'employee', emailVerified: true },
        cand: { uid: 'cand-1', email: 'cand@example.in', role: 'candidate', emailVerified: true },
      };
      return map[tok] || null;
    };
    const deps = { firestore, verifyToken, now: new Date('2026-12-31T02:00:00Z') };

    // 1. Candidate & unassigned QC reviewer blocked (403)
    expect(
      (await handleWorkerRequest(makeReq('/api/qc/t1_cand-1/segments', { method: 'GET', token: 'cand' }), TEST_ENV, deps)).status
    ).toBe(403);
    expect(
      (await handleWorkerRequest(makeReq('/api/qc/t1_cand-1/segments', { method: 'GET', token: 'qc2' }), TEST_ENV, deps)).status
    ).toBe(403);

    // 2. Draft save does NOT credit wallet
    const draftRes = await handleWorkerRequest(
      makeReq('/api/qc/t1_cand-1/segments/draft', {
        method: 'PUT',
        token: 'qc1',
        body: {
          originalDurationMs: 1_800_000,
          segments: [
            { startMs: 0, endMs: 900_000, decision: 'APPROVED' },
            { startMs: 900_000, endMs: 1_800_000, decision: 'PENDING' },
          ],
        },
      }),
      TEST_ENV,
      deps
    );
    expect(draftRes.status).toBe(200);
    expect(await firestore.getDoc('wallet_transactions', 'qc_credit_t1_cand-1')).toBeNull();

    // 3. Finalize with PENDING segment MUST fail (400 TIMELINE_INCOMPLETE)
    const badFinalize = await handleWorkerRequest(
      makeReq('/api/qc/t1_cand-1/segments/finalize', {
        token: 'qc1',
        body: {
          originalDurationMs: 1_800_000,
          segments: [
            { startMs: 0, endMs: 900_000, decision: 'APPROVED' },
            { startMs: 900_000, endMs: 1_800_000, decision: 'PENDING' },
          ],
        },
      }),
      TEST_ENV,
      deps
    );
    expect(badFinalize.status).toBe(400);

    // 4. Complete review (20 min approved = 1,200,000 ms, 10 min rejected = 600,000 ms) at ₹600/hr -> ₹200.00!
    const okFinalize = await handleWorkerRequest(
      makeReq('/api/qc/t1_cand-1/segments/finalize', {
        token: 'qc1',
        body: {
          originalDurationMs: 1_800_000,
          segments: [
            { startMs: 0, endMs: 1_200_000, decision: 'APPROVED', reviewerComment: 'Clear lighting' },
            { startMs: 1_200_000, endMs: 1_800_000, decision: 'REJECTED', rejectionReason: 'Camera Shake' },
          ],
          qcNotes: 'First 20 min approved, last 10 min shaky.',
        },
      }),
      TEST_ENV,
      deps
    );
    expect(okFinalize.status).toBe(200);
    const finData = await okFinalize.json();
    expect(finData.qcResult.qcStatus).toBe('PARTIALLY_APPROVED');
    expect(finData.totals.approvedPct).toBe(66.67);
    expect(finData.payment.payableAmountInr).toBe(200);
    expect(finData.payment.credited).toBe(true);

    // Central wallet_accounts, wallet_transactions, and work_reports updated atomically
    const wallet = await firestore.getDoc('wallet_accounts', 'cand-1');
    const tx = await firestore.getDoc('wallet_transactions', 'qc_credit_t1_cand-1');
    const wr = await firestore.getDoc('work_reports', 'qc_wr_t1_cand-1');
    expect(wallet.availableBalanceInr).toBe(200);
    expect(tx.amountInr).toBe(200);
    expect(wr.calculatedAmount).toBe(200);
    expect(wr.ratePerHour).toBe(600);

    // Original submission duration remains completely untouched!
    const subAfter = await firestore.getDoc('dataset_video_submissions', 't1_cand-1');
    expect(subAfter.durationSec).toBe(1800);
    expect(subAfter.approvedDurationMs).toBe(1_200_000);

    // 5. Re-finalizing after payout NEVER duplicates wallet credit (flags finance adjustment if amount changed)
    const reFinalize = await handleWorkerRequest(
      makeReq('/api/qc/t1_cand-1/segments/finalize', {
        token: 'super',
        body: {
          originalDurationMs: 1_800_000,
          segments: [{ startMs: 0, endMs: 1_800_000, decision: 'APPROVED' }],
        },
      }),
      TEST_ENV,
      deps
    );
    expect(reFinalize.status).toBe(200);
    const reFinData = await reFinalize.json();
    expect(reFinData.payment.credited).toBe(false);
    expect(reFinData.payment.alreadyCredited).toBe(true);
    expect(reFinData.payment.requiresFinanceAdjustment).toBe(true);
    expect((await firestore.getDoc('wallet_accounts', 'cand-1')).availableBalanceInr).toBe(200);

    // 6. UI verification: Immutable QC History removed from VideoQcReviewPanel, SegmentQcStudio wired, hourlyRateInr added
    const root = process.cwd();
    const qcPanelSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/VideoQcReviewPanel.jsx'), 'utf8');
    const projPanelSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/DatasetProjectsTasksPanel.jsx'), 'utf8');
    expect(qcPanelSrc).not.toContain('Immutable QC History');
    expect(qcPanelSrc).toContain('SegmentQcStudioModal');
    expect(projPanelSrc).toContain('Rate per Approved Hour (INR ₹)');
  });
});
