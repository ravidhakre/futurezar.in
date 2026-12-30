/**
 * FutureZar — Advanced Video QC Segment Approval, Queue Filter & Daily FX Worker Service
 *
 * Routes:
 *   GET  /api/fx-rates                          (Daily INR exchange rates, 24h cached)
 *   GET  /api/qc/rejection-reasons              (Configurable rejection reasons)
 *   POST /api/qc/rejection-reasons              (Admin/QC Manager update rejection reasons)
 *   GET  /api/qc/queue                          (Backend-filtered, sorted, paginated QC queue)
 *   GET  /api/qc/:submissionId/segments         (Fetch segment timeline, versions & policy)
 *   PUT  /api/qc/:submissionId/segments/draft   (Save draft segment review — never pays)
 *   POST /api/qc/:submissionId/segments/finalize (Complete timeline validation + atomic payout credit)
 */

import {
  DEFAULT_QC_REJECTION_REASONS,
  FALLBACK_INR_FX_RATES,
  calculateQcPayableAmount,
  computeSegmentTotals,
  evaluateSubmissionQcResult,
  normalizeProjectQcPolicy,
  normalizeSegments,
  validateCompleteTimeline,
} from './videoQcSegmentEngine.js';

function genId(prefix) {
  const bytes = new Uint8Array(7);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Date.now().toString(36)}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

let inMemoryFxCache = null;

/**
 * Fetches daily INR-base exchange rates with 24-hour caching in memory + Firestore `system_config/fx_rates_daily`.
 * Falls back cleanly to `FALLBACK_INR_FX_RATES` if upstream feed is unreachable.
 */
export async function handlePublicFxRatesRoute({ method, pathname, request, env, firestore, deps = {}, now, jsonResponse }) {
  if (method !== 'GET' || pathname !== '/api/fx-rates') return null;
  const nowMs = now.getTime();
  const todayKey = now.toISOString().slice(0, 10);

  if (inMemoryFxCache && inMemoryFxCache.dateKey === todayKey && nowMs - inMemoryFxCache.cachedAtMs < 6 * 3600 * 1000) {
    return jsonResponse({ ok: true, ...inMemoryFxCache.payload }, 200, request, env);
  }

  // 1. Check Firestore daily cache
  if (firestore?.configured || deps?.firestore) {
    try {
      const stored = await firestore.getDoc('system_config', 'fx_rates_daily');
      if (stored && stored.dateKey === todayKey && stored.rates && typeof stored.rates === 'object') {
        const payload = {
          base: 'INR',
          dateKey: stored.dateKey,
          source: stored.source || 'firestore_daily_cache',
          updatedAtIso: stored.updatedAtIso || now.toISOString(),
          rates: stored.rates,
        };
        inMemoryFxCache = { dateKey: todayKey, cachedAtMs: nowMs, payload };
        return jsonResponse({ ok: true, ...payload }, 200, request, env);
      }
    } catch {
      // Proceed to live fetch / fallback
    }
  }

  // 2. Attempt live zero-key daily FX fetch (open.er-api.com) if allowed in runtime
  let fetchedRates = null;
  let source = 'fallback_reference_rates';
  if (typeof deps.fetchFxRates === 'function') {
    try {
      fetchedRates = await deps.fetchFxRates();
      if (fetchedRates) source = 'live_daily_fx';
    } catch {
      fetchedRates = null;
    }
  } else if (typeof fetch === 'function') {
    try {
      const ctrl = new AbortController();
      const tId = setTimeout(() => ctrl.abort(), 3500);
      const resp = await fetch('https://open.er-api.com/v6/latest/INR', { signal: ctrl.signal });
      clearTimeout(tId);
      if (resp.ok) {
        const json = await resp.json();
        if (json?.rates && typeof json.rates === 'object' && Number(json.rates.USD) > 0) {
          fetchedRates = { INR: 1, ...json.rates };
          source = 'open_er_api_daily';
        }
      }
    } catch {
      fetchedRates = null;
    }
  }

  const rates = fetchedRates || { ...FALLBACK_INR_FX_RATES };
  const payload = {
    base: 'INR',
    dateKey: todayKey,
    source,
    updatedAtIso: now.toISOString(),
    rates,
  };

  if (fetchedRates && (firestore?.configured || deps?.firestore)) {
    await firestore
      .setDoc('system_config', 'fx_rates_daily', {
        ...payload,
        updatedAt: now.toISOString(),
      })
      .catch(() => {});
  }

  inMemoryFxCache = { dateKey: todayKey, cachedAtMs: nowMs, payload };
  return jsonResponse({ ok: true, ...payload }, 200, request, env);
}

async function resolveQcReviewerAuth(caller, firestore) {
  if (!caller?.uid) return { authorized: false, isAdmin: false, role: '' };
  const r = String(caller.role || '').trim().toLowerCase();
  if (r === 'super_admin' || r === 'admin' || r === 'management') {
    return { authorized: true, isAdmin: true, role: r };
  }
  if (['candidate', 'vendor', 'corporate'].includes(r)) {
    return { authorized: false, isAdmin: false, role: r };
  }
  try {
    const staff = await firestore.getDoc('staff_profiles', caller.uid);
    if (!staff || String(staff.status || '').toUpperCase() !== 'ACTIVE') {
      return { authorized: false, isAdmin: false, role: r };
    }
    const staffRole = String(staff.staffRole || staff.role || r).toLowerCase();
    const perms = Array.isArray(staff.permissions) ? staff.permissions : [];
    const isAdmin = ['super_admin', 'admin', 'management'].includes(staffRole);
    if (isAdmin || staffRole === 'quality_analyst' || perms.includes('qc.review')) {
      return { authorized: true, isAdmin, role: staffRole };
    }
  } catch {
    return { authorized: false, isAdmin: false, role: r };
  }
  return { authorized: false, isAdmin: false, role: r };
}

async function listSafe(firestore, col, max = 500) {
  try {
    const docs = await firestore.listDocs(col, max);
    return Array.isArray(docs) ? docs : [];
  } catch {
    return [];
  }
}

export async function handleVideoQcSegmentRoutes({
  method,
  pathname,
  url,
  request,
  env,
  caller,
  firestore,
  now,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  const isRejectionReasonsRoute = pathname === '/api/qc/rejection-reasons';
  const isQueueRoute = pathname === '/api/qc/queue';
  const segMatch = pathname.match(/^\/api\/qc\/([^/]+)\/segments(?:\/(draft|finalize))?$/);

  if (!isRejectionReasonsRoute && !isQueueRoute && !segMatch) {
    return null;
  }

  const authz = await resolveQcReviewerAuth(caller, firestore);
  if (!authz.authorized) {
    return jsonResponse(
      { ok: false, status: 'FORBIDDEN_QC_ACCESS', message: 'Authorized QC reviewer or Admin access required.' },
      403,
      request,
      env
    );
  }

  const nowIso = now.toISOString();

  // 1. GET /api/qc/rejection-reasons
  if (isRejectionReasonsRoute && method === 'GET') {
    const doc = await firestore.getDoc('system_config', 'qc_rejection_reasons').catch(() => null);
    const reasons =
      Array.isArray(doc?.reasons) && doc.reasons.length > 0
        ? doc.reasons
        : DEFAULT_QC_REJECTION_REASONS;
    return jsonResponse({ ok: true, reasons }, 200, request, env);
  }

  // 2. POST /api/qc/rejection-reasons (Admin/Super Admin manages configurable rejection reasons)
  if (isRejectionReasonsRoute && method === 'POST') {
    if (!authz.isAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_ADMIN_ONLY', message: 'Only Admin or Super Admin may configure QC rejection reasons.' },
        403,
        request,
        env
      );
    }
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const rawList = Array.isArray(body?.reasons) ? body.reasons : [];
    const cleaned = rawList
      .map((r) => ({
        id: String(r?.id || genId('rej')).trim().slice(0, 64),
        label: String(r?.label || '').trim().slice(0, 120),
        active: r?.active !== false,
        projectId: String(r?.projectId || '').trim().slice(0, 128),
      }))
      .filter((r) => r.label.length >= 2)
      .slice(0, 60);

    if (cleaned.length === 0) {
      return jsonResponse({ ok: false, status: 'EMPTY_REASONS', message: 'At least one rejection reason is required.' }, 400, request, env);
    }

    await firestore.setDoc('system_config', 'qc_rejection_reasons', {
      reasons: cleaned,
      updatedByUid: caller.uid,
      updatedByEmail: caller.email || '',
      updatedAtIso: nowIso,
      updatedAt: nowIso,
    });
    return jsonResponse({ ok: true, reasons: cleaned }, 200, request, env);
  }

  // 3. GET /api/qc/queue — Backend-filtered, sorted, paginated QC work queue
  if (isQueueRoute && method === 'GET') {
    const allSubs = await listSafe(firestore, 'dataset_video_submissions', 1000);
    const params = url.searchParams;
    const quickView = String(params.get('view') || 'all').toLowerCase();
    const projectId = String(params.get('projectId') || 'ALL');
    const taskId = String(params.get('taskId') || 'ALL');
    const qcStatus = String(params.get('qcStatus') || 'ALL').toUpperCase();
    const reviewerUid = String(params.get('reviewerUid') || 'ALL');
    const assignmentStatus = String(params.get('assignmentStatus') || 'ALL').toUpperCase();
    const priority = String(params.get('priority') || 'ALL').toUpperCase();
    const search = String(params.get('search') || '').trim().toLowerCase();
    const dateFrom = String(params.get('dateFrom') || '').trim();
    const minDurSec = Number(params.get('minDurSec') || 0);
    const maxDurSec = Number(params.get('maxDurSec') || 0);
    const page = Math.max(1, Math.floor(Number(params.get('page') || 1)));
    const pageSize = Math.max(5, Math.min(100, Math.floor(Number(params.get('pageSize') || 25))));

    // Strict QC reviewer isolation for non-admin reviewers
    let filtered = authz.isAdmin ? allSubs : allSubs.filter((s) => s.assignedQcUid === caller.uid);

    filtered = filtered.filter((s) => {
      const st = String(s.qcStatus || 'PENDING_QC').toUpperCase();
      const assignSt = String(s.qcAssignmentStatus || (s.assignedQcUid ? 'ASSIGNED' : 'UNASSIGNED')).toUpperCase();
      const revNum = Number(s.revisionNumber || 1);

      if (quickView === 'unassigned' && s.assignedQcUid) return false;
      if (quickView === 'my_pending' && (s.assignedQcUid !== caller.uid || !['PENDING_QC', 'UNDER_REVIEW', 'RE_SUBMITTED', 'RE_REVIEW_REQUIRED'].includes(st))) return false;
      if (quickView === 'in_progress' && assignSt !== 'IN_REVIEW' && st !== 'UNDER_REVIEW') return false;
      if (quickView === 'awaiting_qc' && st !== 'PENDING_QC') return false;
      if (quickView === 'partially_approved' && st !== 'PARTIALLY_APPROVED') return false;
      if (quickView === 'rejected' && st !== 'REJECTED') return false;
      if (quickView === 'resubmitted' && revNum < 2 && st !== 'RE_SUBMITTED') return false;
      if (quickView === 're_review' && st !== 'RE_REVIEW_REQUIRED') return false;
      if (quickView === 'completed' && !['APPROVED', 'PARTIALLY_APPROVED', 'REJECTED'].includes(st)) return false;

      if (projectId !== 'ALL' && s.projectId !== projectId) return false;
      if (taskId !== 'ALL' && s.taskId !== taskId) return false;
      if (qcStatus !== 'ALL' && st !== qcStatus) return false;
      if (reviewerUid !== 'ALL' && (reviewerUid === 'UNASSIGNED' ? Boolean(s.assignedQcUid) : s.assignedQcUid !== reviewerUid)) return false;
      if (assignmentStatus !== 'ALL' && assignSt !== assignmentStatus) return false;
      if (priority !== 'ALL' && String(s.qcPriority || 'NORMAL').toUpperCase() !== priority) return false;
      if (minDurSec > 0 && Number(s.durationSec || 0) < minDurSec) return false;
      if (maxDurSec > 0 && Number(s.durationSec || 0) > maxDurSec) return false;
      if (dateFrom && String(s.submittedAtIso || s.createdAt || '').slice(0, 10) < dateFrom) return false;

      if (search) {
        const hay = `${s.id || ''} ${s.candidateName || ''} ${s.candidateId || ''} ${s.projectName || ''} ${s.taskTitle || ''} ${s.assignedQcName || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered.sort((a, b) =>
      String(b.submittedAtIso || b.updatedAt || b.createdAt || '').localeCompare(
        String(a.submittedAtIso || a.updatedAt || a.createdAt || '')
      )
    );

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = filtered.slice((page - 1) * pageSize, page * pageSize);

    return jsonResponse(
      { ok: true, total, page, pageSize, totalPages, items },
      200,
      request,
      env
    );
  }

  // 4. Segment Routes: GET /segments, PUT /segments/draft, POST /segments/finalize
  if (segMatch) {
    const submissionId = decodeURIComponent(segMatch[1]);
    const subAction = segMatch[2] || '';

    const submission = await firestore.getDoc('dataset_video_submissions', submissionId);
    if (!submission) {
      return jsonResponse({ ok: false, status: 'SUBMISSION_NOT_FOUND', message: 'Video submission not found.' }, 404, request, env);
    }

    if (!authz.isAdmin && submission.assignedQcUid !== caller.uid) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_UNASSIGNED_SUBMISSION', message: 'You can only review submissions assigned to your QC queue.' },
        403,
        request,
        env
      );
    }

    const [project, segDoc, reasonsDoc] = await Promise.all([
      submission.projectId ? firestore.getDoc('dataset_projects', submission.projectId).catch(() => null) : null,
      firestore.getDoc('dataset_qc_segments', submissionId).catch(() => null),
      firestore.getDoc('system_config', 'qc_rejection_reasons').catch(() => null),
    ]);

    const originalDurationMs = Math.max(
      1000,
      Math.round(Number(segDoc?.originalDurationMs || Number(submission.durationSec || 0) * 1000))
    );
    const projectPolicy = normalizeProjectQcPolicy(project?.qcPolicy);
    const rejectionReasons =
      Array.isArray(reasonsDoc?.reasons) && reasonsDoc.reasons.length > 0
        ? reasonsDoc.reasons
        : DEFAULT_QC_REJECTION_REASONS;

    // 4A. GET /api/qc/:submissionId/segments
    if (method === 'GET' && !subAction) {
      const segments = normalizeSegments(segDoc?.segments, originalDurationMs, {
        submissionId,
        candidateUid: submission.candidateUid,
        candidateId: submission.candidateId,
        projectId: submission.projectId,
        taskId: submission.taskId,
        version: Number(segDoc?.version || 1),
      });
      const totals = computeSegmentTotals(segments, originalDurationMs);
      return jsonResponse(
        {
          ok: true,
          submissionId,
          originalDurationMs,
          segments,
          totals,
          version: Number(segDoc?.version || 1),
          versions: Array.isArray(segDoc?.versions) ? segDoc.versions : [],
          projectPolicy,
          projectRate: {
            hourlyRateInr: Number(project?.hourlyRateInr || 0),
            paymentModel: project?.paymentModel || 'PER_APPROVED_HOUR',
            unitRateInr: Number(project?.unitRateInr ?? project?.hourlyRateInr ?? 0),
          },
          rejectionReasons: rejectionReasons.filter(
            (r) => r.active !== false && (!r.projectId || r.projectId === submission.projectId)
          ),
        },
        200,
        request,
        env
      );
    }

    // 4B. PUT /api/qc/:submissionId/segments/draft — Save draft segments cleanly (never pays!)
    if (method === 'PUT' && subAction === 'draft') {
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
      }

      const durMs = Math.max(1000, Math.round(Number(body?.originalDurationMs || originalDurationMs)));
      const normalized = normalizeSegments(body?.segments, durMs, {
        submissionId,
        candidateUid: submission.candidateUid,
        candidateId: submission.candidateId,
        projectId: submission.projectId,
        taskId: submission.taskId,
        version: Number(segDoc?.version || 1),
      });
      const totals = computeSegmentTotals(normalized, durMs);

      await firestore.setDoc('dataset_qc_segments', submissionId, {
        submissionId,
        assignmentId: submission.assignmentId || submissionId,
        candidateUid: submission.candidateUid || '',
        projectId: submission.projectId || '',
        taskId: submission.taskId || '',
        originalDurationMs: durMs,
        segments: normalized,
        totals,
        draftSaved: true,
        finalized: Boolean(segDoc?.finalized),
        version: Number(segDoc?.version || 1),
        versions: Array.isArray(segDoc?.versions) ? segDoc.versions : [],
        updatedByUid: caller.uid,
        updatedByEmail: caller.email || '',
        updatedAtIso: nowIso,
        updatedAt: nowIso,
      });

      await firestore.patchDoc('dataset_video_submissions', submissionId, {
        qcAssignmentStatus: 'IN_REVIEW',
        updatedAt: nowIso,
      });

      return jsonResponse({ ok: true, draftSaved: true, segments: normalized, totals }, 200, request, env);
    }

    // 4C. POST /api/qc/:submissionId/segments/finalize — Strict Complete Timeline Validation + Atomic Payout Integration
    if (method === 'POST' && subAction === 'finalize') {
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
      }

      const durMs = Math.max(1000, Math.round(Number(body?.originalDurationMs || originalDurationMs)));
      const nextVersion = Number(segDoc?.version || 0) + 1;
      const normalized = normalizeSegments(body?.segments, durMs, {
        submissionId,
        candidateUid: submission.candidateUid,
        candidateId: submission.candidateId,
        projectId: submission.projectId,
        taskId: submission.taskId,
        version: nextVersion,
      }).map((seg) => ({
        ...seg,
        reviewerId: seg.reviewerId || caller.uid,
        reviewedAtIso: seg.reviewedAtIso || nowIso,
        version: nextVersion,
      }));

      // 1. Strict complete timeline validation (NO gaps, NO overlaps, NO pending ms, reasons on all rejected!)
      const validation = validateCompleteTimeline(normalized, durMs);
      if (!validation.valid) {
        return jsonResponse(
          {
            ok: false,
            status: 'TIMELINE_INCOMPLETE',
            message: validation.errors[0] || 'All portions of the video timeline must be reviewed before finalizing.',
            errors: validation.errors,
            totals: validation.totals,
          },
          400,
          request,
          env
        );
      }

      const totals = validation.totals;
      const qcResult = evaluateSubmissionQcResult(totals, project?.qcPolicy);
      const overrideAction = String(body?.overrideAction || '').trim().toUpperCase();
      const finalQcResult =
        overrideAction === 'REVISION_REQUESTED'
          ? {
              qcStatus: 'REVISION_REQUESTED',
              assignmentStatus: 'Revision Requested',
              approvalStatus: 'Revision Requested',
              reason: String(body?.qcNotes || 'Revision requested after segment review.').trim(),
            }
          : qcResult;

      const paymentCalc = calculateQcPayableAmount({
        totals,
        project: project || {},
        qcResult: finalQcResult,
      });

      const reviewerNotes = String(body?.qcNotes || '').trim().slice(0, 1000);
      const prevVersions = Array.isArray(segDoc?.versions) ? [...segDoc.versions] : [];
      if (segDoc?.finalized && Array.isArray(segDoc.segments)) {
        prevVersions.push({
          version: Number(segDoc.version || 1),
          finalizedAtIso: segDoc.finalizedAtIso || segDoc.updatedAtIso || '',
          finalizedByUid: segDoc.finalizedByUid || '',
          finalizedByEmail: segDoc.finalizedByEmail || '',
          qcStatus: segDoc.finalQcStatus || '',
          totals: segDoc.totals || null,
          segments: segDoc.segments,
        });
      }

      // 2. Central FutureZar Payment Integration (Idempotent — never duplicates or silently overwrites finalized payout!)
      const creditTxId = `qc_credit_${submissionId}`;
      const existingCreditTx = await firestore.getDoc('wallet_transactions', creditTxId).catch(() => null);
      let paymentIntegration = {
        credited: false,
        alreadyCredited: Boolean(existingCreditTx),
        requiresFinanceAdjustment: false,
        transactionId: existingCreditTx?.transactionId || '',
        workReportId: existingCreditTx?.workReportId || '',
        payableAmountInr: paymentCalc.payableAmountInr,
      };

      const writes = [];

      if (existingCreditTx) {
        const prevPaise = Number(existingCreditTx.amountPaise || 0);
        if (prevPaise !== paymentCalc.payableAmountPaise) {
          paymentIntegration.requiresFinanceAdjustment = true;
        }
      } else if (paymentCalc.payable && paymentCalc.payableAmountPaise > 0 && submission.candidateUid) {
        const walletDoc = await firestore.getDoc('wallet_accounts', submission.candidateUid).catch(() => null);
        const prevAvailPaise = Math.max(0, Math.round(Number(walletDoc?.availableBalancePaise ?? Number(walletDoc?.availableBalanceInr || 0) * 100)));
        const prevEarnedPaise = Math.max(0, Math.round(Number(walletDoc?.totalEarnedPaise ?? Number(walletDoc?.totalEarnedInr || 0) * 100)));
        const nextAvailPaise = prevAvailPaise + paymentCalc.payableAmountPaise;
        const nextEarnedPaise = prevEarnedPaise + paymentCalc.payableAmountPaise;
        const workReportId = `qc_wr_${submissionId}`;
        const dateKey = nowIso.slice(0, 10);

        // Create verified work report linked to exact QC approved hours
        writes.push({
          type: 'create',
          collection: 'work_reports',
          docId: workReportId,
          data: {
            candidateUid: submission.candidateUid,
            candidateId: submission.candidateId || '',
            candidateName: submission.candidateName || 'Candidate',
            candidateEmail: submission.candidateEmail || '',
            projectId: submission.projectId || '',
            project: submission.projectName || 'Dataset Project',
            taskId: submission.taskId || '',
            taskTitle: submission.taskTitle || '',
            submissionId,
            date: dateKey,
            submittedHours: Math.round((durMs / 3_600_000) * 10000) / 10000,
            approvedHours: totals.approvedHours,
            workingHours: totals.approvedHours,
            ratePerHour: paymentCalc.hourlyRateInr,
            calculatedAmount: paymentCalc.payableAmountInr,
            workStatus: 'Completed',
            approvalStatus: 'Approved',
            source: 'VIDEO_QC_SEGMENT_APPROVAL',
            qcVersion: nextVersion,
            createdAtIso: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        });

        // Update central wallet_accounts
        writes.push({
          type: walletDoc ? 'patch' : 'set',
          collection: 'wallet_accounts',
          docId: submission.candidateUid,
          data: {
            candidateUid: submission.candidateUid,
            candidateName: submission.candidateName || 'Candidate',
            availableBalancePaise: nextAvailPaise,
            availableBalanceInr: Math.round(nextAvailPaise) / 100,
            totalEarnedPaise: nextEarnedPaise,
            totalEarnedInr: Math.round(nextEarnedPaise) / 100,
            updatedAtIso: nowIso,
            updatedAt: nowIso,
          },
        });

        // Append idempotent wallet_transactions entry (`create` guarantees zero duplicate credit!)
        writes.push({
          type: 'create',
          collection: 'wallet_transactions',
          docId: creditTxId,
          data: {
            transactionId: `TX-QC-${submissionId.slice(0, 10).toUpperCase()}`,
            candidateUid: submission.candidateUid,
            candidateName: submission.candidateName || 'Candidate',
            type: 'QC Approved Earnings',
            amountPaise: paymentCalc.payableAmountPaise,
            amountInr: paymentCalc.payableAmountInr,
            balanceAfterPaise: nextAvailPaise,
            status: 'Approved',
            reference: submissionId,
            sourceSubmissionId: submissionId,
            workReportId,
            projectId: submission.projectId || '',
            projectName: submission.projectName || '',
            taskId: submission.taskId || '',
            approvedDurationMs: totals.approvedDurationMs,
            approvedHours: totals.approvedHours,
            hourlyRateInr: paymentCalc.hourlyRateInr,
            paymentModel: paymentCalc.paymentModel,
            formula: paymentCalc.formula,
            createdAtIso: nowIso,
            createdAt: nowIso,
          },
        });

        paymentIntegration = {
          credited: true,
          alreadyCredited: false,
          requiresFinanceAdjustment: false,
          transactionId: `TX-QC-${submissionId.slice(0, 10).toUpperCase()}`,
          workReportId,
          payableAmountInr: paymentCalc.payableAmountInr,
        };
      }

      const paymentSnapshot = {
        ...paymentCalc,
        ...paymentIntegration,
        originalDurationMs: durMs,
        qcVersion: nextVersion,
        finalizedAtIso: nowIso,
      };

      const rejectedSummaryReasons = Array.from(
        new Set(normalized.filter((s) => s.decision === 'REJECTED' && s.rejectionReason).map((s) => s.rejectionReason))
      ).join(', ');

      // 3. Persist segment doc + submission + assignment + immutable history atomically
      writes.push(
        {
          type: 'set',
          collection: 'dataset_qc_segments',
          docId: submissionId,
          data: {
            submissionId,
            assignmentId: submission.assignmentId || submissionId,
            candidateUid: submission.candidateUid || '',
            projectId: submission.projectId || '',
            taskId: submission.taskId || '',
            originalDurationMs: durMs,
            segments: normalized,
            totals,
            finalQcStatus: finalQcResult.qcStatus,
            paymentCalculationSnapshot: paymentSnapshot,
            finalized: true,
            draftSaved: false,
            version: nextVersion,
            versions: prevVersions.slice(-15),
            finalizedByUid: caller.uid,
            finalizedByEmail: caller.email || '',
            finalizedAtIso: nowIso,
            updatedAtIso: nowIso,
            updatedAt: nowIso,
          },
        },
        {
          type: 'patch',
          collection: 'dataset_video_submissions',
          docId: submissionId,
          data: {
            qcStatus: finalQcResult.qcStatus,
            approvalStatus: finalQcResult.approvalStatus,
            qcAssignmentStatus: 'COMPLETED',
            approvedDurationMs: totals.approvedDurationMs,
            rejectedDurationMs: totals.rejectedDurationMs,
            approvedPct: totals.approvedPct,
            rejectedPct: totals.rejectedPct,
            approvedHours: totals.approvedHours,
            qcVersion: nextVersion,
            paymentCalculationSnapshot: paymentSnapshot,
            reviewedBy: caller.uid,
            reviewedByEmail: caller.email || '',
            reviewedAt: nowIso,
            qcNotes: reviewerNotes || finalQcResult.reason,
            qcReason: rejectedSummaryReasons || reviewerNotes || finalQcResult.reason,
            updatedAt: nowIso,
          },
        },
        {
          type: 'patch',
          collection: 'dataset_task_assignments',
          docId: submission.assignmentId || submissionId,
          data: {
            status: finalQcResult.assignmentStatus,
            qcStatus: finalQcResult.qcStatus,
            approvalStatus: finalQcResult.approvalStatus,
            approvedDurationMs: totals.approvedDurationMs,
            approvedHours: totals.approvedHours,
            qcNotes: reviewerNotes || rejectedSummaryReasons || finalQcResult.reason,
            updatedByUid: caller.uid,
            updatedAt: nowIso,
            ...(finalQcResult.assignmentStatus === 'Completed' ? { completedAt: nowIso } : {}),
          },
        },
        {
          type: 'create',
          collection: 'dataset_qc_history',
          docId: genId('qch'),
          data: {
            submissionId,
            assignmentId: submission.assignmentId || submissionId,
            projectId: submission.projectId || '',
            taskId: submission.taskId || '',
            candidateUid: submission.candidateUid || '',
            action: `SEGMENT_QC_${finalQcResult.qcStatus}`,
            previousQcStatus: submission.qcStatus || 'PENDING_QC',
            newQcStatus: finalQcResult.qcStatus,
            reason: rejectedSummaryReasons || finalQcResult.reason,
            qcNotes: reviewerNotes,
            totalsSnapshot: totals,
            paymentSnapshot,
            segmentCount: normalized.length,
            actorUid: caller.uid,
            actorEmail: caller.email || '',
            actorRole: authz.role,
            revisionNumber: Number(submission.revisionNumber || 1),
            qcVersion: nextVersion,
            createdAtIso: nowIso,
            createdAt: nowIso,
          },
        }
      );

      await firestore.commitWrites(writes);

      return jsonResponse(
        {
          ok: true,
          finalized: true,
          submissionId,
          qcVersion: nextVersion,
          qcResult: finalQcResult,
          totals,
          payment: paymentSnapshot,
          segments: normalized,
        },
        200,
        request,
        env
      );
    }
  }

  return null;
}
