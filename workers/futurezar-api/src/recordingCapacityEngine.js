/**
 * FutureZar — Shared Project & Task Recording Capacity Engine (Pure Shared Core)
 *
 * Authoritative duration & shared-capacity calculation engine shared by:
 * 1. Cloudflare Worker (`workers/futurezar-api/src/recordingCapacityService.js` & `index.js`)
 * 2. React Candidate & Admin UI (`src/services/recordingCapacityService.js`)
 *
 * Domain Semantics:
 * - Project `recordingRequirements.minDurationSec`: minimum individual video clip duration (floor >= 60s).
 * - Project `recordingRequirements.maxDurationSec`: maximum cumulative recording capacity of the ENTIRE
 *   Project, shared across ALL participating candidates (0 = unlimited).
 * - Task `requiredDurationSeconds` / `requiredDurationMinutes`: maximum cumulative recording capacity
 *   of that specific Task, shared across ALL candidates assigned to that Task (0 = unlimited).
 *   It is NEVER a mandatory per-clip minimum duration — candidates may record multiple clips across
 *   multiple sessions (e.g., 73s, 120s, 180s) until shared capacity is exhausted.
 * - Recording capacity is consumed by SUBMITTED duration (never refunded automatically on QC rejection),
 *   while QC-Approved and QC-Rejected durations are tracked separately for payouts and reporting.
 */

export const CAPACITY_STATUSES = ['ACTIVE', 'CAPACITY_FULL', 'PAUSED', 'CLOSED'];

export const RESERVATION_STATUSES = [
  'RESERVED',
  'RECORDING',
  'SUBMITTED',
  'RELEASED',
  'EXPIRED',
  'CANCELLED',
];

export const ACTIVE_RESERVATION_STATUSES = ['RESERVED', 'RECORDING'];

export const DEFAULT_MIN_CLIP_DURATION_SEC = 60;
export const DEFAULT_RESERVATION_TTL_SECONDS = 25 * 60; // 25 minutes safe expiry window
export const DURATION_TOLERANCE_SECONDS = 2;

export const CAPACITY_MESSAGES = {
  PROJECT_CAPACITY_FULL_TITLE: 'Recording Capacity Completed',
  PROJECT_CAPACITY_FULL_BODY:
    'The maximum recording capacity for this project has been reached. New recordings and submissions are no longer available.',
  TASK_CAPACITY_FULL_TITLE: 'Task Recording Capacity Completed',
  TASK_CAPACITY_FULL_BODY:
    'The maximum recording capacity for this task has been reached. No further recordings can be submitted for this task.',
  INSUFFICIENT_REMAINING_BODY:
    'The remaining shared recording capacity is shorter than the minimum required video clip duration (60 seconds). No further valid recordings can be started.',
};

export function formatCapacityDuration(totalSec = 0) {
  const sec = Math.max(0, Math.round(Number(totalSec) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins}m ${remSec > 0 ? `${remSec}s` : ''}`.trim();
  }
  if (mins > 0) {
    return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  }
  return `${remSec}s`;
}

export function resolveProjectCapacityConfig(project = {}) {
  const req = project?.recordingRequirements || {};
  const configuredMin = Number(req.minDurationSec);
  const minClipDurationSec =
    Number.isFinite(configuredMin) && configuredMin >= DEFAULT_MIN_CLIP_DURATION_SEC
      ? Math.round(configuredMin)
      : DEFAULT_MIN_CLIP_DURATION_SEC;

  const rawMax = Number(req.maxDurationSec);
  const maxProjectCapacitySec =
    Number.isFinite(rawMax) && rawMax > 0 ? Math.round(rawMax) : 0;

  return {
    minClipDurationSec,
    maxProjectCapacitySec,
    hasProjectCap: maxProjectCapacitySec > 0,
  };
}

export function resolveTaskCapacityConfig(task = {}, project = {}) {
  const projCfg = resolveProjectCapacityConfig(project);
  const taskReq = task?.recordingRequirements || {};
  const taskMinRaw = Number(taskReq.minDurationSec);
  const minClipDurationSec =
    Number.isFinite(taskMinRaw) && taskMinRaw >= DEFAULT_MIN_CLIP_DURATION_SEC
      ? Math.max(projCfg.minClipDurationSec, Math.round(taskMinRaw))
      : projCfg.minClipDurationSec;

  const candidates = [
    Number(task?.requiredDurationSeconds),
    Number(task?.requiredDurationMinutes) * 60,
    Number(task?.expectedDurationMinutes) * 60,
  ];
  let maxTaskCapacitySec = 0;
  for (const val of candidates) {
    if (Number.isFinite(val) && val > 0) {
      maxTaskCapacitySec = Math.round(val);
      break;
    }
  }

  return {
    minClipDurationSec,
    maxTaskCapacitySec,
    hasTaskCap: maxTaskCapacitySec > 0,
  };
}

export function isReservationActive(reservation, nowMs = Date.now()) {
  if (!reservation || !ACTIVE_RESERVATION_STATUSES.includes(String(reservation.status || '').toUpperCase())) {
    return false;
  }
  const expMs = Date.parse(String(reservation.expiresAtIso || ''));
  if (!Number.isFinite(expMs)) return false;
  return expMs > nowMs;
}

export function isReservationExpired(reservation, nowMs = Date.now()) {
  if (!reservation || !ACTIVE_RESERVATION_STATUSES.includes(String(reservation.status || '').toUpperCase())) {
    return false;
  }
  const expMs = Date.parse(String(reservation.expiresAtIso || ''));
  if (!Number.isFinite(expMs)) return true;
  return expMs <= nowMs;
}

/**
 * Extracts honest submitted, QC-approved, and QC-rejected durations from a submission document
 * (including any archived `previousSubmissions[]` from legacy revision flows so no submitted duration is lost).
 */
export function extractSubmissionDurationAccounting(sub = {}) {
  const primarySubmitted = Math.max(0, Math.round(Number(sub.durationSec || 0)));
  const prevList = Array.isArray(sub.previousSubmissions) ? sub.previousSubmissions : [];
  let archivedSubmitted = 0;
  let archivedRejected = 0;
  for (const prev of prevList) {
    const pDur = Math.max(0, Math.round(Number(prev?.durationSec || 0)));
    archivedSubmitted += pDur;
    if (String(prev?.qcStatus || '').toUpperCase() === 'REJECTED') {
      archivedRejected += pDur;
    }
  }

  const submittedSec = primarySubmitted + archivedSubmitted;

  let approvedSec = 0;
  let rejectedSec = archivedRejected;
  const segSummary = sub.qcSegmentSummary || sub.segmentQcSummary || null;
  const qcStatus = String(sub.qcStatus || '').toUpperCase();

  if (segSummary && typeof segSummary === 'object' && Number.isFinite(Number(segSummary.approvedDurationSec))) {
    approvedSec = Math.max(0, Math.round(Number(segSummary.approvedDurationSec || 0)));
    rejectedSec += Math.max(0, Math.round(Number(segSummary.rejectedDurationSec || 0)));
  } else if (qcStatus === 'APPROVED') {
    approvedSec = primarySubmitted;
  } else if (qcStatus === 'REJECTED') {
    rejectedSec += primarySubmitted;
  }

  return {
    submittedSec,
    primarySubmittedSec: primarySubmitted,
    approvedSec,
    rejectedSec,
  };
}

function resolveCapacityLifecycleStatus({
  entityStatus = 'ACTIVE',
  maxCapSec = 0,
  submittedSec = 0,
  reservedSec = 0,
  minClipDurationSec = DEFAULT_MIN_CLIP_DURATION_SEC,
}) {
  const upperEntity = String(entityStatus || 'ACTIVE').trim().toUpperCase();
  if (upperEntity === 'CLOSED') return 'CLOSED';
  if (upperEntity === 'PAUSED') return 'PAUSED';
  if (maxCapSec > 0) {
    const unsubmittedLeft = Math.max(0, maxCapSec - submittedSec);
    // Permanently full once committed submitted duration leaves less than minimum valid clip duration (60s)
    // and no active reservations can still complete, OR submitted >= maxCapSec.
    if (unsubmittedLeft === 0 || (unsubmittedLeft < minClipDurationSec && reservedSec === 0)) {
      return 'CAPACITY_FULL';
    }
  }
  return 'ACTIVE';
}

/**
 * Computes authoritative shared capacity across a Project and optional Task, plus candidate contribution.
 */
export function computeSharedCapacitySnapshot({
  project = {},
  task = null,
  submissions = [],
  reservations = [],
  nowMs = Date.now(),
  candidateUid = '',
  excludeReservationId = '',
} = {}) {
  const projectId = String(project?.id || task?.projectId || '').trim();
  const taskId = String(task?.id || '').trim();
  const projCfg = resolveProjectCapacityConfig(project);
  const taskCfg = task ? resolveTaskCapacityConfig(task, project) : {
    minClipDurationSec: projCfg.minClipDurationSec,
    maxTaskCapacitySec: 0,
    hasTaskCap: false,
  };
  const minClipDurationSec = taskCfg.minClipDurationSec;

  const projectSubmissions = submissions.filter(
    (s) => s && String(s.projectId || '').trim() === projectId && !s.deleted
  );
  const taskSubmissions = taskId
    ? projectSubmissions.filter((s) => String(s.taskId || '').trim() === taskId)
    : [];

  let projectSubmittedSec = 0;
  let projectApprovedSec = 0;
  let projectRejectedSec = 0;
  const projectCandidateSet = new Set();

  for (const s of projectSubmissions) {
    const acc = extractSubmissionDurationAccounting(s);
    projectSubmittedSec += acc.submittedSec;
    projectApprovedSec += acc.approvedSec;
    projectRejectedSec += acc.rejectedSec;
    if (s.candidateUid) projectCandidateSet.add(String(s.candidateUid));
  }

  let taskSubmittedSec = 0;
  let taskApprovedSec = 0;
  let taskRejectedSec = 0;
  const taskCandidateSet = new Set();

  for (const s of taskSubmissions) {
    const acc = extractSubmissionDurationAccounting(s);
    taskSubmittedSec += acc.submittedSec;
    taskApprovedSec += acc.approvedSec;
    taskRejectedSec += acc.rejectedSec;
    if (s.candidateUid) taskCandidateSet.add(String(s.candidateUid));
  }

  // Active (unexpired) reservations across project & task
  let projectReservedSec = 0;
  let taskReservedSec = 0;
  const activeProjectReservations = [];
  const activeTaskReservations = [];

  for (const r of reservations) {
    if (!r || String(r.projectId || '').trim() !== projectId) continue;
    const rId = String(r.reservationId || r.id || '');
    if (excludeReservationId && rId === excludeReservationId) continue;
    if (!isReservationActive(r, nowMs)) continue;
    const rDur = Math.max(0, Math.round(Number(r.reservedDurationSec || 0)));
    projectReservedSec += rDur;
    activeProjectReservations.push(r);
    if (taskId && String(r.taskId || '').trim() === taskId) {
      taskReservedSec += rDur;
      activeTaskReservations.push(r);
    }
  }

  const projectRemainingSec = projCfg.hasProjectCap
    ? Math.max(0, projCfg.maxProjectCapacitySec - projectSubmittedSec - projectReservedSec)
    : null;
  const projectUnsubmittedSec = projCfg.hasProjectCap
    ? Math.max(0, projCfg.maxProjectCapacitySec - projectSubmittedSec)
    : null;

  const taskRemainingSec = taskCfg.hasTaskCap
    ? Math.max(0, taskCfg.maxTaskCapacitySec - taskSubmittedSec - taskReservedSec)
    : null;
  const taskUnsubmittedSec = taskCfg.hasTaskCap
    ? Math.max(0, taskCfg.maxTaskCapacitySec - taskSubmittedSec)
    : null;

  const projectCapacityStatus = resolveCapacityLifecycleStatus({
    entityStatus: project?.status || 'ACTIVE',
    maxCapSec: projCfg.maxProjectCapacitySec,
    submittedSec: projectSubmittedSec,
    reservedSec: projectReservedSec,
    minClipDurationSec,
  });

  const taskCapacityStatus = task
    ? resolveCapacityLifecycleStatus({
        entityStatus: task?.status || 'ACTIVE',
        maxCapSec: taskCfg.maxTaskCapacitySec,
        submittedSec: taskSubmittedSec,
        reservedSec: taskReservedSec,
        minClipDurationSec,
      })
    : 'ACTIVE';

  // Next allowed recording duration = MIN(Project Remaining, Task Remaining)
  let nextAllowedDurationSec = null;
  if (projectRemainingSec !== null && taskRemainingSec !== null) {
    nextAllowedDurationSec = Math.min(projectRemainingSec, taskRemainingSec);
  } else if (projectRemainingSec !== null) {
    nextAllowedDurationSec = projectRemainingSec;
  } else if (taskRemainingSec !== null) {
    nextAllowedDurationSec = taskRemainingSec;
  }

  let canRecord = true;
  let blockCode = '';
  let blockTitle = '';
  let blockMessage = '';

  if (projectCapacityStatus === 'CLOSED' || projectCapacityStatus === 'PAUSED') {
    canRecord = false;
    blockCode = `PROJECT_${projectCapacityStatus}`;
    blockTitle = `Project ${projectCapacityStatus}`;
    blockMessage = `This project is currently ${projectCapacityStatus.toLowerCase()} and not accepting new recordings.`;
  } else if (projectCapacityStatus === 'CAPACITY_FULL') {
    canRecord = false;
    blockCode = 'PROJECT_CAPACITY_FULL';
    blockTitle = CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE;
    blockMessage = CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_BODY;
  } else if (task && (taskCapacityStatus === 'CLOSED' || taskCapacityStatus === 'PAUSED')) {
    canRecord = false;
    blockCode = `TASK_${taskCapacityStatus}`;
    blockTitle = `Task ${taskCapacityStatus}`;
    blockMessage = `This recording task is currently ${taskCapacityStatus.toLowerCase()}.`;
  } else if (task && taskCapacityStatus === 'CAPACITY_FULL') {
    canRecord = false;
    blockCode = 'TASK_CAPACITY_FULL';
    blockTitle = CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE;
    blockMessage = CAPACITY_MESSAGES.TASK_CAPACITY_FULL_BODY;
  } else if (nextAllowedDurationSec !== null && nextAllowedDurationSec < minClipDurationSec) {
    canRecord = false;
    if (projectRemainingSec !== null && projectRemainingSec < minClipDurationSec) {
      blockCode = projectReservedSec > 0 ? 'PROJECT_CAPACITY_RESERVED' : 'PROJECT_CAPACITY_FULL';
      blockTitle =
        projectReservedSec > 0
          ? 'Project Capacity Temporarily Reserved'
          : CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE;
      blockMessage =
        projectReservedSec > 0
          ? `Only ${projectRemainingSec}s of project capacity is currently unreserved while other candidates finish recording. Check back shortly.`
          : CAPACITY_MESSAGES.INSUFFICIENT_REMAINING_BODY;
    } else {
      blockCode = taskReservedSec > 0 ? 'TASK_CAPACITY_RESERVED' : 'TASK_CAPACITY_FULL';
      blockTitle =
        taskReservedSec > 0
          ? 'Task Capacity Temporarily Reserved'
          : CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE;
      blockMessage =
        taskReservedSec > 0
          ? `Only ${taskRemainingSec}s of task capacity is currently unreserved while another recording is in progress. Check back shortly.`
          : CAPACITY_MESSAGES.INSUFFICIENT_REMAINING_BODY;
    }
  }

  // Candidate's own cumulative contribution
  const cleanCandUid = String(candidateUid || '').trim();
  const candTaskSubs = cleanCandUid
    ? taskSubmissions.filter((s) => String(s.candidateUid || '').trim() === cleanCandUid)
    : [];
  const candProjectSubs = cleanCandUid
    ? projectSubmissions.filter((s) => String(s.candidateUid || '').trim() === cleanCandUid)
    : [];

  let candidateTaskSubmittedSec = 0;
  let candidateTaskApprovedSec = 0;
  let candidateTaskRejectedSec = 0;
  for (const s of candTaskSubs) {
    const acc = extractSubmissionDurationAccounting(s);
    candidateTaskSubmittedSec += acc.submittedSec;
    candidateTaskApprovedSec += acc.approvedSec;
    candidateTaskRejectedSec += acc.rejectedSec;
  }

  let candidateProjectSubmittedSec = 0;
  for (const s of candProjectSubs) {
    candidateProjectSubmittedSec += extractSubmissionDurationAccounting(s).submittedSec;
  }

  const candidateActiveReservation = cleanCandUid
    ? activeProjectReservations.find(
        (r) =>
          String(r.candidateUid || '').trim() === cleanCandUid &&
          (!taskId || String(r.taskId || '').trim() === taskId)
      ) || null
    : null;

  return {
    projectId,
    taskId,
    minClipDurationSec,
    project: {
      projectId,
      projectName: String(project?.name || '').trim(),
      totalCapacitySec: projCfg.maxProjectCapacitySec,
      hasCapacityLimit: projCfg.hasProjectCap,
      submittedDurationSec: projectSubmittedSec,
      reservedDurationSec: projectReservedSec,
      remainingCapacitySec: projectRemainingSec,
      unsubmittedCapacitySec: projectUnsubmittedSec,
      approvedDurationSec: projectApprovedSec,
      rejectedDurationSec: projectRejectedSec,
      participatingCandidatesCount: projectCandidateSet.size,
      submissionsCount: projectSubmissions.length,
      activeReservationsCount: activeProjectReservations.length,
      capacityStatus: projectCapacityStatus,
      capacityLabel:
        projectCapacityStatus === 'CAPACITY_FULL'
          ? CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE
          : projectCapacityStatus,
      capacityCompletedAtIso: String(project?.capacityCompletedAtIso || ''),
    },
    task: task
      ? {
          taskId,
          taskTitle: String(task?.title || '').trim(),
          totalCapacitySec: taskCfg.maxTaskCapacitySec,
          hasCapacityLimit: taskCfg.hasTaskCap,
          submittedDurationSec: taskSubmittedSec,
          reservedDurationSec: taskReservedSec,
          remainingCapacitySec: taskRemainingSec,
          unsubmittedCapacitySec: taskUnsubmittedSec,
          approvedDurationSec: taskApprovedSec,
          rejectedDurationSec: taskRejectedSec,
          participatingCandidatesCount: taskCandidateSet.size,
          submissionsCount: taskSubmissions.length,
          activeReservationsCount: activeTaskReservations.length,
          capacityStatus: taskCapacityStatus,
          capacityLabel:
            taskCapacityStatus === 'CAPACITY_FULL'
              ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE
              : taskCapacityStatus,
          capacityCompletedAtIso: String(task?.capacityCompletedAtIso || ''),
        }
      : null,
    nextAllowedDurationSec,
    canRecord,
    blockCode,
    blockTitle,
    blockMessage,
    candidate: cleanCandUid
      ? {
          candidateUid: cleanCandUid,
          projectSubmittedDurationSec: candidateProjectSubmittedSec,
          taskSubmittedDurationSec: candidateTaskSubmittedSec,
          taskApprovedDurationSec: candidateTaskApprovedSec,
          taskRejectedDurationSec: candidateTaskRejectedSec,
          sessionsCount: candTaskSubs.length,
          projectSessionsCount: candProjectSubs.length,
          activeReservation: candidateActiveReservation
            ? {
                reservationId: String(candidateActiveReservation.reservationId || candidateActiveReservation.id || ''),
                reservedDurationSec: Number(candidateActiveReservation.reservedDurationSec || 0),
                status: candidateActiveReservation.status,
                expiresAtIso: candidateActiveReservation.expiresAtIso,
                sessionKey: candidateActiveReservation.sessionKey || '',
              }
            : null,
          submissionHistory: candTaskSubs
            .map((s) => ({
              submissionId: s.id,
              sessionNumber: Number(s.sessionNumber || s.revisionNumber || 1),
              durationSec: Number(s.durationSec || 0),
              qcStatus: String(s.qcStatus || 'PENDING_QC'),
              submittedAtIso: String(s.submittedAt || s.createdAt || ''),
            }))
            .sort((a, b) => b.submittedAtIso.localeCompare(a.submittedAtIso)),
        }
      : null,
  };
}

/**
 * Builds PII-safe Admin Shared Capacity & Candidate Contribution Report for a Project and all its Tasks.
 */
export function buildAdminProjectCapacityReport({
  project = {},
  tasks = [],
  submissions = [],
  reservations = [],
  nowMs = Date.now(),
} = {}) {
  const projectId = String(project?.id || '').trim();
  const projectTasks = (tasks || []).filter((t) => String(t?.projectId || '').trim() === projectId);
  const projectSubmissions = (submissions || []).filter(
    (s) => s && String(s.projectId || '').trim() === projectId && !s.deleted
  );

  const projectSnap = computeSharedCapacitySnapshot({
    project,
    task: null,
    submissions: projectSubmissions,
    reservations,
    nowMs,
  });

  const taskSummaries = projectTasks.map((t) => {
    const tSnap = computeSharedCapacitySnapshot({
      project,
      task: t,
      submissions: projectSubmissions,
      reservations,
      nowMs,
    });
    return {
      ...tSnap.task,
      status: t.status || 'ACTIVE',
      language: t.language || project.language || 'English',
    };
  });

  // Candidate-wise contribution aggregation (strictly PII-free: candidateId + candidateName only)
  const candMap = new Map();
  for (const s of projectSubmissions) {
    const uid = String(s.candidateUid || '').trim();
    if (!uid) continue;
    if (!candMap.has(uid)) {
      candMap.set(uid, {
        candidateUid: uid,
        candidateId: String(s.candidateId || `FZ-${uid.slice(0, 8).toUpperCase()}`),
        candidateName: String(s.candidateName || 'Candidate'),
        sessionsCount: 0,
        submittedDurationSec: 0,
        approvedDurationSec: 0,
        rejectedDurationSec: 0,
        taskContributions: {},
      });
    }
    const entry = candMap.get(uid);
    const acc = extractSubmissionDurationAccounting(s);
    entry.sessionsCount += 1;
    entry.submittedDurationSec += acc.submittedSec;
    entry.approvedDurationSec += acc.approvedSec;
    entry.rejectedDurationSec += acc.rejectedSec;

    const tid = String(s.taskId || '').trim();
    if (tid) {
      if (!entry.taskContributions[tid]) {
        entry.taskContributions[tid] = {
          taskId: tid,
          taskTitle: String(s.taskTitle || tid),
          sessionsCount: 0,
          submittedDurationSec: 0,
        };
      }
      entry.taskContributions[tid].sessionsCount += 1;
      entry.taskContributions[tid].submittedDurationSec += acc.submittedSec;
    }
  }

  const candidateContributions = Array.from(candMap.values())
    .map((c) => ({
      ...c,
      taskContributions: Object.values(c.taskContributions),
    }))
    .sort((a, b) => b.submittedDurationSec - a.submittedDurationSec);

  return {
    project: projectSnap.project,
    minClipDurationSec: projectSnap.minClipDurationSec,
    tasks: taskSummaries,
    candidateContributions,
  };
}
