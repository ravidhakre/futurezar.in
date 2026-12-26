/**
 * FutureZar Module B — Pure QC Team Workload, Automatic Assignment & Queue Summary Engine
 *
 * Shared between Cloudflare Worker (`workers/futurezar-api/src/index.js`) and React frontend
 * (`src/services/qcAssignmentService.js`) so server-side auto-assignment and UI previews
 * execute the exact same deterministic rules.
 *
 * Strict Invariants:
 * 1. Reviewer assignment status (`UNASSIGNED` | `ASSIGNED` | `IN_REVIEW` | `COMPLETED` | `REASSIGNED`)
 *    is completely separate from candidate submission QC status (`PENDING_QC` | `APPROVED` | `REJECTED` | `REVISION_REQUESTED`).
 * 2. Automatic assignment priority:
 *      (1) Active QC Staff only (`status === 'ACTIVE'`, `permissions.includes('qc.review')`, `qcAvailable !== false`)
 *      (2) Strictly below configured workload capacity (`currentWorkload < maxActiveWorkload`)
 *      (3) Task/category/language expertise match when configured on eligible staff
 *      (4) Lowest active workload
 *      (5) Deterministic round-robin tie-breaker after `lastAssignedQcUid`
 * 3. Never assigns to inactive or over-capacity reviewers; returns `{ assigned: false }` cleanly
 *    so the submission stays safely in `PENDING_QC` + `UNASSIGNED`.
 */

export const QC_ASSIGNMENT_STATUSES = Object.freeze({
  UNASSIGNED: 'UNASSIGNED',
  ASSIGNED: 'ASSIGNED',
  IN_REVIEW: 'IN_REVIEW',
  COMPLETED: 'COMPLETED',
  REASSIGNED: 'REASSIGNED',
});

export const QC_ASSIGNMENT_STATUS_META = Object.freeze({
  UNASSIGNED: { label: 'Unassigned', variant: 'warning' },
  ASSIGNED: { label: 'Assigned', variant: 'sky' },
  IN_REVIEW: { label: 'In Review', variant: 'indigo' },
  COMPLETED: { label: 'Completed', variant: 'success' },
  REASSIGNED: { label: 'Reassigned', variant: 'orange' },
});

export const QC_PRIORITIES = Object.freeze(['NORMAL', 'HIGH', 'URGENT']);
export const DEFAULT_QC_MAX_WORKLOAD = 15;
export const DEFAULT_OVERDUE_HOURS = 48;

export function isQcStaffMember(staff = {}) {
  if (!staff || typeof staff !== 'object') return false;
  const perms = Array.isArray(staff.permissions) ? staff.permissions : [];
  const role = String(staff.staffRole || staff.role || '').toLowerCase();
  return perms.includes('qc.review') || role === 'quality_analyst';
}

export function isEligibleQcReviewer(staff = {}) {
  if (!staff || typeof staff !== 'object') return false;
  const status = String(staff.status || '').toUpperCase();
  const perms = Array.isArray(staff.permissions) ? staff.permissions : [];
  const available = staff.qcAvailable !== false;
  return status === 'ACTIVE' && perms.includes('qc.review') && available;
}

export function resolveStaffMaxWorkload(staff = {}) {
  const n = Number(staff?.qcMaxActiveWorkload);
  if (Number.isFinite(n) && n >= 1 && n <= 500) {
    return Math.round(n);
  }
  return DEFAULT_QC_MAX_WORKLOAD;
}

export function normalizeQcAssignmentStatus(submission = {}) {
  const raw = String(submission?.qcAssignmentStatus || '').trim().toUpperCase();
  if (QC_ASSIGNMENT_STATUSES[raw]) return raw;
  const qcStatus = String(submission?.qcStatus || 'PENDING_QC').toUpperCase();
  if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus)) {
    return QC_ASSIGNMENT_STATUSES.COMPLETED;
  }
  return submission?.assignedQcUid
    ? QC_ASSIGNMENT_STATUSES.ASSIGNED
    : QC_ASSIGNMENT_STATUSES.UNASSIGNED;
}

export function isSubmissionActiveForWorkload(submission = {}) {
  const qcStatus = String(submission?.qcStatus || 'PENDING_QC').toUpperCase();
  if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus)) return false;
  const assignStatus = normalizeQcAssignmentStatus(submission);
  return (
    Boolean(submission?.assignedQcUid) &&
    [
      QC_ASSIGNMENT_STATUSES.ASSIGNED,
      QC_ASSIGNMENT_STATUSES.IN_REVIEW,
      QC_ASSIGNMENT_STATUSES.REASSIGNED,
    ].includes(assignStatus)
  );
}

export function isSubmissionOverdue(submission = {}, now = new Date()) {
  const qcStatus = String(submission?.qcStatus || 'PENDING_QC').toUpperCase();
  if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus)) return false;
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();

  const deadlineRaw = submission?.qcReviewDeadline || '';
  if (deadlineRaw) {
    const dMs = new Date(deadlineRaw).getTime();
    if (Number.isFinite(dMs) && dMs > 0) {
      return nowMs > dMs;
    }
  }

  const assignedOrSubRaw =
    submission?.assignedQcAt ||
    submission?.submittedAtIso ||
    submission?.submittedAt ||
    submission?.createdAtIso ||
    submission?.createdAt ||
    '';
  const baseMs = new Date(assignedOrSubRaw).getTime();
  if (Number.isFinite(baseMs) && baseMs > 0) {
    return nowMs - baseMs > DEFAULT_OVERDUE_HOURS * 3600 * 1000;
  }
  return false;
}

/**
 * Counts currently active QC reviews per reviewer UID.
 */
export function computeActiveWorkloadsByReviewer(submissions = []) {
  const counts = {};
  for (const sub of submissions || []) {
    if (!isSubmissionActiveForWorkload(sub)) continue;
    const uid = String(sub.assignedQcUid || '').trim();
    if (!uid) continue;
    counts[uid] = (counts[uid] || 0) + 1;
  }
  return counts;
}

function computeSkillMatchScore(staff = {}, submission = {}) {
  const skills = Array.isArray(staff.qcSkills)
    ? staff.qcSkills.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (skills.length === 0) return 0;

  const targets = [
    submission?.projectCategory,
    submission?.category,
    submission?.language,
    submission?.ownershipType,
    submission?.taskTitle,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  let hits = 0;
  for (const sk of skills) {
    if (targets.some((t) => t === sk || t.includes(sk) || sk.includes(t))) {
      hits += 1;
    }
  }
  return hits;
}

/**
 * Deterministic automatic QC reviewer selection engine.
 * Priority:
 *  1. Active QC staff only (`status === 'ACTIVE'`, `qc.review` permission, `qcAvailable !== false`)
 *  2. Below configured max workload (`currentWorkload < maxWorkload`)
 *  3. Expertise/skill match when configured on eligible staff
 *  4. Lowest active workload
 *  5. Round-robin tie-breaker after `roundRobinState.lastAssignedQcUid`
 */
export function selectEligibleQcReviewer({
  staffList = [],
  activeCountsByUid = {},
  submission = {},
  roundRobinState = null,
  excludeUids = [],
} = {}) {
  const excluded = new Set((excludeUids || []).map((u) => String(u || '').trim()).filter(Boolean));
  const candidates = [];

  for (const staff of staffList || []) {
    const uid = String(staff.uid || staff.id || '').trim();
    if (!uid || excluded.has(uid)) continue;
    if (!isEligibleQcReviewer(staff)) continue;

    const maxWorkload = resolveStaffMaxWorkload(staff);
    const currentWorkload = Number(activeCountsByUid[uid] || 0);
    if (currentWorkload >= maxWorkload) continue;

    candidates.push({
      uid,
      fullName: String(staff.fullName || staff.displayName || staff.email || 'QC Reviewer').trim(),
      email: String(staff.email || '').trim().toLowerCase(),
      staffRole: String(staff.staffRole || 'quality_analyst').trim(),
      currentWorkload,
      maxWorkload,
      skillScore: computeSkillMatchScore(staff, submission),
    });
  }

  if (candidates.length === 0) {
    return {
      assigned: false,
      reviewer: null,
      reason: 'NO_ELIGIBLE_REVIEWER',
      eligibleCount: 0,
    };
  }

  // Sort deterministically by UID first to establish stable round-robin ring
  candidates.sort((a, b) => a.uid.localeCompare(b.uid));
  const lastUid = String(roundRobinState?.lastAssignedQcUid || '').trim();
  const lastIdx = lastUid ? candidates.findIndex((c) => c.uid === lastUid) : -1;
  const total = candidates.length;
  const ringRank = new Map();
  for (let i = 0; i < total; i += 1) {
    const rank = lastIdx >= 0 ? (i - lastIdx - 1 + total) % total : i;
    ringRank.set(candidates[i].uid, rank);
  }

  // If any eligible reviewer matches configured task/category/language expertise, prefer them
  const maxSkillScore = Math.max(...candidates.map((c) => c.skillScore));
  const pool =
    maxSkillScore > 0 ? candidates.filter((c) => c.skillScore === maxSkillScore) : candidates;

  pool.sort((a, b) => {
    if (a.currentWorkload !== b.currentWorkload) {
      return a.currentWorkload - b.currentWorkload;
    }
    return (ringRank.get(a.uid) ?? 0) - (ringRank.get(b.uid) ?? 0);
  });

  const winner = pool[0];
  return {
    assigned: true,
    reviewer: winner,
    reason: maxSkillScore > 0 ? 'SKILL_AND_WORKLOAD_BALANCED' : 'WORKLOAD_AND_ROUND_ROBIN',
    eligibleCount: candidates.length,
  };
}

/**
 * Computes per-staff QC Team Management metrics from existing `staff_profiles` + `dataset_video_submissions`.
 */
export function computeQcTeamMetrics({ staffList = [], submissions = [], now = new Date() } = {}) {
  const qcStaff = (staffList || []).filter((s) => isQcStaffMember(s));
  const subsByReviewer = new Map();

  for (const sub of submissions || []) {
    const uid = String(sub.assignedQcUid || '').trim();
    if (!uid) continue;
    if (!subsByReviewer.has(uid)) subsByReviewer.set(uid, []);
    subsByReviewer.get(uid).push(sub);
  }

  return qcStaff.map((staff) => {
    const uid = String(staff.uid || staff.id || '').trim();
    const assignedSubs = subsByReviewer.get(uid) || [];
    let pendingReviews = 0;
    let inReview = 0;
    let completedReviews = 0;
    let overdueReviews = 0;
    let reviewDurationSumMin = 0;
    let reviewDurationCount = 0;

    for (const sub of assignedSubs) {
      const qcStatus = String(sub.qcStatus || 'PENDING_QC').toUpperCase();
      const assignStatus = normalizeQcAssignmentStatus(sub);
      if (['APPROVED', 'REJECTED', 'REVISION_REQUESTED'].includes(qcStatus) || assignStatus === 'COMPLETED') {
        completedReviews += 1;
        const startMs = new Date(
          sub.assignedQcAt || sub.submittedAtIso || sub.submittedAt || sub.createdAtIso || ''
        ).getTime();
        const endMs = new Date(sub.reviewedAtIso || sub.reviewedAt || '').getTime();
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
          reviewDurationSumMin += (endMs - startMs) / 60000;
          reviewDurationCount += 1;
        }
      } else {
        if (assignStatus === 'IN_REVIEW') inReview += 1;
        else pendingReviews += 1;
        if (isSubmissionOverdue(sub, now)) overdueReviews += 1;
      }
    }

    const currentWorkload = pendingReviews + inReview;
    const maxActiveWorkload = resolveStaffMaxWorkload(staff);
    const active = String(staff.status || '').toUpperCase() === 'ACTIVE';
    const available = isEligibleQcReviewer(staff);

    return {
      uid,
      id: uid,
      fullName: String(staff.fullName || staff.displayName || staff.email || 'QC Staff').trim(),
      email: String(staff.email || '').trim().toLowerCase(),
      designation: String(staff.designation || 'Quality Analyst').trim(),
      department: String(staff.department || 'Quality Control').trim(),
      status: active ? 'ACTIVE' : String(staff.status || 'INACTIVE').toUpperCase(),
      hasQcPermission: Array.isArray(staff.permissions) && staff.permissions.includes('qc.review'),
      qcAvailable: staff.qcAvailable !== false,
      eligibleForAutoAssign: available && currentWorkload < maxActiveWorkload,
      qcSkills: Array.isArray(staff.qcSkills) ? staff.qcSkills : [],
      assignedVideos: assignedSubs.length,
      pendingReviews,
      inReview,
      completedReviews,
      overdueReviews,
      currentWorkload,
      maxActiveWorkload,
      avgReviewMinutes:
        reviewDurationCount > 0 ? Math.round((reviewDurationSumMin / reviewDurationCount) * 10) / 10 : null,
    };
  });
}

/**
 * Computes all 7 Super Admin QC Queue summary KPIs.
 */
export function computeSuperAdminQcQueueSummary({ submissions = [], staffList = [], now = new Date() } = {}) {
  const todayKey = (now instanceof Date ? now : new Date(now)).toISOString().slice(0, 10);
  let totalPendingQc = 0;
  let unassignedVideos = 0;
  let assignedVideos = 0;
  let inReview = 0;
  let overdueReviews = 0;
  let completedToday = 0;

  for (const sub of submissions || []) {
    const qcStatus = String(sub.qcStatus || 'PENDING_QC').toUpperCase();
    const assignStatus = normalizeQcAssignmentStatus(sub);
    const isOpen = qcStatus === 'PENDING_QC' || qcStatus === 'UNDER_REVIEW';

    if (isOpen) {
      totalPendingQc += 1;
      if (!sub.assignedQcUid || assignStatus === QC_ASSIGNMENT_STATUSES.UNASSIGNED) {
        unassignedVideos += 1;
      } else {
        assignedVideos += 1;
        if (assignStatus === QC_ASSIGNMENT_STATUSES.IN_REVIEW) {
          inReview += 1;
        }
      }
      if (isSubmissionOverdue(sub, now)) {
        overdueReviews += 1;
      }
    } else {
      const revDate = String(sub.reviewedAtIso || sub.reviewedAt || sub.updatedAtIso || '').slice(0, 10);
      if (revDate === todayKey) {
        completedToday += 1;
      }
    }
  }

  const activeQcStaff = (staffList || []).filter((s) => isEligibleQcReviewer(s)).length;

  return {
    totalPendingQc,
    unassignedVideos,
    assignedVideos,
    inReview,
    overdueReviews,
    completedToday,
    activeQcStaff,
  };
}
