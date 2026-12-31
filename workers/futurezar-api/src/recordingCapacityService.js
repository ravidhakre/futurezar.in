/**
 * FutureZar — Shared Project & Task Recording Capacity Service (Cloudflare Worker Backend)
 *
 * Routes:
 *   GET  /api/recording-capacity/assignment/:assignmentId
 *   POST /api/recording-capacity/reserve
 *   POST /api/recording-capacity/reservations/:reservationId/state
 *   GET  /api/admin/recording-capacity/overview
 *   GET  /api/admin/recording-capacity/project/:projectId
 *
 * Also exports server-authoritative helpers consumed directly by `/api/b2-presign`,
 * `/api/b2-complete`, `/api/b2-multipart/init`, and `/api/b2-multipart/complete`:
 *   - validateUploadAgainstSharedCapacity
 *   - finalizeUploadSharedCapacityConsumption
 *   - acquireProjectCapacityLock / releaseProjectCapacityLock
 *
 * Security & Concurrency Guarantees:
 * - Atomic lock `recording_capacity_locks/cap_lock_${projectId}` with Firestore `exists: false`
 *   precondition prevents concurrent over-allocation across simultaneous candidates or tabs.
 * - Strictly server-authoritative: candidate cannot spoof remaining capacity, max duration,
 *   or duplicate-consume capacity.
 * - Single active reservation per candidate per task/project (prevents multi-tab/multi-device bypass).
 * - Automatically expires abandoned reservations and releases unused reserved seconds on
 *   cancel, release, or submission completion.
 * - Immutable append-only `recording_capacity_audit_logs` records all lifecycle transitions.
 */

import {
  ACTIVE_RESERVATION_STATUSES,
  CAPACITY_MESSAGES,
  DEFAULT_MIN_CLIP_DURATION_SEC,
  DEFAULT_RESERVATION_TTL_SECONDS,
  DURATION_TOLERANCE_SECONDS,
  buildAdminProjectCapacityReport,
  computeSharedCapacitySnapshot,
  isReservationActive,
  isReservationExpired,
  resolveProjectCapacityConfig,
  resolveTaskCapacityConfig,
} from './recordingCapacityEngine.js';

const CAPACITY_LOCK_TTL_MS = 20_000;
const ELIGIBLE_ASSIGNMENT_STATUSES = ['Pending', 'Assigned', 'In Progress', 'Revision Requested', 'Submitted'];

function generateCapId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

function normalizeRole(raw) {
  return String(raw || '').trim().toLowerCase();
}

async function resolveCapacityAdminAuth(caller, firestore) {
  if (!caller?.uid) return { authorized: false, role: '', assignedProjectIds: null };
  const tokenRole = normalizeRole(caller.role);
  if (['super_admin', 'admin', 'management'].includes(tokenRole)) {
    return { authorized: true, role: tokenRole, assignedProjectIds: null };
  }
  if (['candidate', 'vendor', 'corporate', 'hr', 'finance_executive', 'support_executive'].includes(tokenRole)) {
    return { authorized: false, role: tokenRole, assignedProjectIds: null };
  }
  try {
    const staffDoc = await firestore.getDoc('staff_profiles', caller.uid);
    if (!staffDoc || String(staffDoc.status || '').toUpperCase() !== 'ACTIVE') {
      return { authorized: false, role: tokenRole, assignedProjectIds: null };
    }
    const staffRole = normalizeRole(staffDoc.staffRole || staffDoc.role);
    if (['super_admin', 'admin', 'management'].includes(staffRole)) {
      return { authorized: true, role: staffRole, assignedProjectIds: null };
    }
    const perms = Array.isArray(staffDoc.permissions) ? staffDoc.permissions : [];
    if (
      staffRole === 'project_manager' ||
      perms.includes('assignment.manage') ||
      perms.includes('dataset_tasks.create') ||
      perms.includes('dataset_projects.read')
    ) {
      const scoped = Array.isArray(staffDoc.assignedProjectIds)
        ? staffDoc.assignedProjectIds.map((x) => String(x || '').trim()).filter(Boolean)
        : null;
      return {
        authorized: true,
        role: staffRole || 'project_manager',
        assignedProjectIds: scoped && scoped.length > 0 ? scoped : null,
      };
    }
  } catch {
    return { authorized: false, role: tokenRole, assignedProjectIds: null };
  }
  return { authorized: false, role: tokenRole, assignedProjectIds: null };
}

function isProjectAllowed(authz, projectId) {
  if (!authz?.authorized) return false;
  if (!authz.assignedProjectIds || authz.assignedProjectIds.length === 0) return true;
  return authz.assignedProjectIds.includes(String(projectId || '').trim());
}

async function listCollectionSafe(firestore, collectionName, limitCount = 2000) {
  try {
    if (typeof firestore.listAllDocs === 'function') {
      const pageSize = Math.min(500, Math.max(50, limitCount));
      const maxPages = Math.min(20, Math.max(1, Math.ceil(limitCount / pageSize)));
      const res = await firestore.listAllDocs(collectionName, { pageSize, maxPages });
      if (Array.isArray(res?.docs)) return res.docs.slice(0, limitCount);
    }
    const res = await firestore.listDocs(collectionName, { pageSize: Math.min(500, limitCount) });
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

async function queryByProjectSafe(firestore, collectionName, projectId, fallbackLimit = 2000) {
  if (typeof firestore.queryCollection === 'function') {
    try {
      const rows = await firestore.queryCollection(collectionName, {
        filters: [{ field: 'projectId', op: 'EQUAL', value: projectId }],
        limit: fallbackLimit,
      });
      if (Array.isArray(rows)) return rows;
    } catch {
      // Fall back to filtered list for mock clients
    }
  }
  const all = await listCollectionSafe(firestore, collectionName, fallbackLimit);
  return all.filter((d) => d && String(d.projectId || '').trim() === String(projectId || '').trim());
}

async function writeCapacityAuditLog(
  firestore,
  { action, projectId, taskId = '', assignmentId = '', reservationId = '', submissionId = '', actor, summary, metadata = {}, nowIso }
) {
  const logId = generateCapId('caplog');
  try {
    await firestore.setDoc('recording_capacity_audit_logs', logId, {
      logId,
      action,
      projectId: String(projectId || ''),
      taskId: String(taskId || ''),
      assignmentId: String(assignmentId || ''),
      reservationId: String(reservationId || ''),
      submissionId: String(submissionId || ''),
      actorUid: String(actor?.uid || ''),
      actorEmail: String(actor?.email || ''),
      summary: String(summary || '').slice(0, 1000),
      metadata,
      createdAtIso: nowIso,
      createdAt: nowIso,
    });
  } catch {
    // Non-fatal audit write error should not crash read/release path
  }
  return logId;
}

/**
 * Concurrency-safe distributed project capacity lock using Firestore precondition (`exists: false`).
 * Prevents simultaneous candidates or tabs from allocating overlapping shared capacity.
 */
export async function acquireProjectCapacityLock(firestore, { projectId, actorUid, nowMs = Date.now(), nowIso }) {
  const lockId = `cap_lock_${projectId}`;
  const lockPayload = {
    lockId,
    projectId,
    actorUid: String(actorUid || ''),
    acquiredAtIso: nowIso,
    expiresAtMs: nowMs + CAPACITY_LOCK_TTL_MS,
  };

  try {
    await firestore.setDoc('recording_capacity_locks', lockId, lockPayload, { exists: false });
    return { acquired: true, lockId };
  } catch (err) {
    const isConflict =
      err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' ||
      err?.httpStatus === 409 ||
      err?.status === 409 ||
      String(err?.message || '').includes('ALREADY_EXISTS');
    if (!isConflict) throw err;

    // Inspect existing lock: allow takeover ONLY if expired
    const existing = await firestore.getDoc('recording_capacity_locks', lockId).catch(() => null);
    if (existing && Number(existing.expiresAtMs || 0) > nowMs) {
      return { acquired: false, lockId };
    }
    try {
      await firestore.setDoc(
        'recording_capacity_locks',
        lockId,
        lockPayload,
        existing?._updateTime ? { updateTime: existing._updateTime } : undefined
      );
      return { acquired: true, lockId };
    } catch {
      return { acquired: false, lockId };
    }
  }
}

export async function releaseProjectCapacityLock(firestore, lockId) {
  if (!lockId) return;
  try {
    await firestore.deleteDoc('recording_capacity_locks', lockId);
  } catch {
    // Auto-expires after CAPACITY_LOCK_TTL_MS
  }
}

/**
 * Marks any stale active reservations for this project as EXPIRED so abandoned capacity
 * is recovered immediately and safely.
 */
async function expireStaleProjectReservations(firestore, { projectId, reservations = [], nowMs, nowIso, actor }) {
  const updated = [];
  for (const r of reservations) {
    if (!isReservationExpired(r, nowMs)) {
      updated.push(r);
      continue;
    }
    const rId = String(r.reservationId || r.id || '');
    if (rId) {
      try {
        await firestore.patchDoc('recording_capacity_reservations', rId, {
          status: 'EXPIRED',
          releasedAtIso: nowIso,
          updatedAtIso: nowIso,
          updatedAt: nowIso,
        });
        await writeCapacityAuditLog(firestore, {
          action: 'CAPACITY_RESERVATION_EXPIRED',
          projectId,
          taskId: r.taskId || '',
          assignmentId: r.assignmentId || '',
          reservationId: rId,
          actor: actor || { uid: 'system', email: 'system@futurezar.ai' },
          summary: `Expired stale reservation (${r.reservedDurationSec || 0}s) and released capacity back to shared pool.`,
          metadata: { reservedDurationSec: Number(r.reservedDurationSec || 0) },
          nowIso,
        });
      } catch {
        // ignore patch race
      }
    }
    updated.push({ ...r, status: 'EXPIRED', releasedAtIso: nowIso });
  }
  return updated;
}

/**
 * Persists live denormalized capacity metrics & `capacityStatus` onto `dataset_projects/{projectId}`
 * and `dataset_tasks/{taskId}` so Candidate Portal & Admin real-time listeners update instantly.
 */
async function syncDenormalizedCapacityDocs(firestore, { project, task, snapshot, nowIso, actor }) {
  if (project?.id && snapshot?.project) {
    const prevStatus = String(project.capacityStatus || 'ACTIVE').toUpperCase();
    const nextStatus = snapshot.project.capacityStatus;
    const becameFull = nextStatus === 'CAPACITY_FULL' && prevStatus !== 'CAPACITY_FULL';
    const completedAtIso =
      nextStatus === 'CAPACITY_FULL'
        ? project.capacityCompletedAtIso || nowIso
        : '';

    try {
      await firestore.patchDoc('dataset_projects', project.id, {
        capacityStatus: nextStatus,
        submittedDurationSec: snapshot.project.submittedDurationSec,
        reservedDurationSec: snapshot.project.reservedDurationSec,
        approvedDurationSec: snapshot.project.approvedDurationSec,
        rejectedDurationSec: snapshot.project.rejectedDurationSec,
        ...(completedAtIso ? { capacityCompletedAtIso: completedAtIso } : {}),
        updatedAt: nowIso,
      });
    } catch {
      // non-fatal denormalization update
    }

    if (becameFull) {
      await writeCapacityAuditLog(firestore, {
        action: 'PROJECT_CAPACITY_COMPLETED',
        projectId: project.id,
        actor,
        summary: `Project "${project.name || project.id}" reached full shared recording capacity (${snapshot.project.submittedDurationSec}s / ${snapshot.project.totalCapacitySec}s).`,
        metadata: {
          submittedDurationSec: snapshot.project.submittedDurationSec,
          totalCapacitySec: snapshot.project.totalCapacitySec,
          capacityCompletedAtIso: completedAtIso,
        },
        nowIso,
      });
    }
  }

  if (task?.id && snapshot?.task) {
    const prevStatus = String(task.capacityStatus || 'ACTIVE').toUpperCase();
    const nextStatus = snapshot.task.capacityStatus;
    const becameFull = nextStatus === 'CAPACITY_FULL' && prevStatus !== 'CAPACITY_FULL';
    const completedAtIso =
      nextStatus === 'CAPACITY_FULL'
        ? task.capacityCompletedAtIso || nowIso
        : '';

    try {
      await firestore.patchDoc('dataset_tasks', task.id, {
        capacityStatus: nextStatus,
        submittedDurationSec: snapshot.task.submittedDurationSec,
        reservedDurationSec: snapshot.task.reservedDurationSec,
        approvedDurationSec: snapshot.task.approvedDurationSec,
        rejectedDurationSec: snapshot.task.rejectedDurationSec,
        ...(completedAtIso ? { capacityCompletedAtIso: completedAtIso } : {}),
        updatedAt: nowIso,
      });
    } catch {
      // non-fatal denormalization update
    }

    if (becameFull) {
      await writeCapacityAuditLog(firestore, {
        action: 'TASK_CAPACITY_COMPLETED',
        projectId: project?.id || task.projectId || '',
        taskId: task.id,
        actor,
        summary: `Task "${task.title || task.id}" reached full shared recording capacity (${snapshot.task.submittedDurationSec}s / ${snapshot.task.totalCapacitySec}s).`,
        metadata: {
          submittedDurationSec: snapshot.task.submittedDurationSec,
          totalCapacitySec: snapshot.task.totalCapacitySec,
          capacityCompletedAtIso: completedAtIso,
        },
        nowIso,
      });
    }
  }
}

/**
 * Authoritative pre-upload validation called by `/api/b2-presign` and `/api/b2-multipart/init`.
 *
 * Enforces:
 * 1. Individual clip minimum duration floor (>= 60s or configured project/task minDurationSec).
 *    Does NOT force the entire Task cumulative capacity (e.g. 600s) in a single clip!
 * 2. Reservation integrity (when `reservationId` supplied): verifies ownership, scope, non-expired,
 *    not already `SUBMITTED` (prevents duplicate submission of same reservation), and clip duration
 *    does not exceed `reservedDurationSec + 2s` rounding tolerance.
 * 3. Live shared Project & Task capacity boundaries: rejects if Project or Task capacity is full
 *    or if `durationSec` exceeds remaining shared capacity.
 * 4. Multi-session cumulative support: allows session 2, 3, ... on the same assignment while
 *    shared capacity remains, generating a clean unique submission ID per clip while keeping
 *    legacy single-clip Revision Requested flows 100% compatible.
 */
export async function validateUploadAgainstSharedCapacity({
  firestore,
  project,
  task,
  assignment,
  existingPrimarySubmission = null,
  caller,
  durationSec,
  reservationId = '',
  now = new Date(),
}) {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const projCfg = resolveProjectCapacityConfig(project || {});
  const taskCfg = resolveTaskCapacityConfig(task || assignment || {}, project || {});
  const cleanResId = String(reservationId || '').trim();
  const isSharedCapacityUpload = Boolean(cleanResId || projCfg.hasProjectCap);
  const minClipDurationSec = isSharedCapacityUpload
    ? taskCfg.minClipDurationSec
    : Math.max(taskCfg.minClipDurationSec, taskCfg.maxTaskCapacitySec || 0);
  const roundedDur = Math.round(Number(durationSec || 0));

  // 1. Minimum individual video duration check (60s floor in Shared Capacity Mode — e.g. 45s rejected, 73s accepted!)
  const minTolerance = Math.min(DURATION_TOLERANCE_SECONDS, Math.floor(minClipDurationSec * 0.1));
  if (roundedDur + minTolerance < minClipDurationSec) {
    return {
      ok: false,
      httpStatus: 400,
      status: 'DURATION_TOO_SHORT',
      requiredDurationSec: minClipDurationSec,
      reportedDurationSec: roundedDur,
      message: `Video duration (${roundedDur}s) is shorter than the minimum required duration (${minClipDurationSec}s).`,
    };
  }

  // Legacy non-reservation uploads on uncapped projects skip shared capacity ceilings so existing single-clip workflows remain 100% compatible
  if (!isSharedCapacityUpload) {
    const isRevision = Boolean(
      existingPrimarySubmission &&
        (existingPrimarySubmission.qcStatus === 'REVISION_REQUESTED' ||
          assignment?.status === 'Revision Requested')
    );
    return {
      ok: true,
      minClipDurationSec,
      reservationDoc: null,
      snapshot: null,
      isRevision,
      isAdditionalSession: false,
      sessionNumber: 1,
      isSharedCapacityUpload: false,
    };
  }

  const projectId = String(assignment?.projectId || project?.id || '').trim();
  const taskId = String(assignment?.taskId || task?.id || '').trim();
  const assignmentId = String(assignment?.id || '').trim();

  // 2. Load live project submissions & reservations (and expire stale reservations cleanly)
  const [projectSubmissions, rawReservations] = await Promise.all([
    queryByProjectSafe(firestore, 'dataset_video_submissions', projectId, 2000),
    queryByProjectSafe(firestore, 'recording_capacity_reservations', projectId, 1000),
  ]);
  const reservations = await expireStaleProjectReservations(firestore, {
    projectId,
    reservations: rawReservations,
    nowMs,
    nowIso,
    actor: caller,
  });

  // 3. Validate explicit capacity reservation if provided
  let reservationDoc = null;
  if (cleanResId) {
    reservationDoc =
      reservations.find((r) => String(r.reservationId || r.id || '') === cleanResId) ||
      (await firestore.getDoc('recording_capacity_reservations', cleanResId).catch(() => null));

    if (!reservationDoc) {
      return {
        ok: false,
        httpStatus: 404,
        status: 'RESERVATION_NOT_FOUND',
        message: 'Recording capacity reservation was not found. Please start a fresh recording session.',
      };
    }
    if (String(reservationDoc.candidateUid || '') !== String(caller.uid || '')) {
      return {
        ok: false,
        httpStatus: 403,
        status: 'RESERVATION_OWNERSHIP_MISMATCH',
        message: 'Capacity reservation does not belong to your account.',
      };
    }
    if (
      String(reservationDoc.projectId || '') !== projectId ||
      String(reservationDoc.taskId || '') !== taskId ||
      String(reservationDoc.assignmentId || '') !== assignmentId
    ) {
      return {
        ok: false,
        httpStatus: 400,
        status: 'RESERVATION_SCOPE_MISMATCH',
        message: 'Capacity reservation does not match the selected project or task.',
      };
    }
    if (String(reservationDoc.status || '').toUpperCase() === 'SUBMITTED') {
      return {
        ok: false,
        httpStatus: 409,
        status: 'DUPLICATE_SUBMISSION',
        message: 'This recording reservation has already been submitted. Duplicate submission blocked.',
      };
    }
    if (!isReservationActive(reservationDoc, nowMs)) {
      return {
        ok: false,
        httpStatus: 409,
        status: 'RESERVATION_EXPIRED',
        message:
          'Your recording capacity reservation expired or was released. Please refresh to check remaining capacity.',
      };
    }

    const reservedSec = Math.max(0, Math.round(Number(reservationDoc.reservedDurationSec || 0)));
    if (reservedSec > 0 && roundedDur > reservedSec + DURATION_TOLERANCE_SECONDS) {
      return {
        ok: false,
        httpStatus: 400,
        status: 'EXCEEDS_RESERVED_CAPACITY',
        reservedDurationSec: reservedSec,
        reportedDurationSec: roundedDur,
        message: `Recorded clip duration (${roundedDur}s) exceeds your authorized reservation limit (${reservedSec}s).`,
      };
    }
  }

  // 4. Compute authoritative live remaining shared capacity (excluding THIS reservation so we don't double-count it)
  const snapshot = computeSharedCapacitySnapshot({
    project: project || { id: projectId, recordingRequirements: assignment?.recordingRequirements || {} },
    task: task || {
      id: taskId,
      projectId,
      requiredDurationSeconds: assignment?.requiredDurationSeconds,
      requiredDurationMinutes: assignment?.requiredDurationMinutes,
      recordingRequirements: assignment?.recordingRequirements || {},
    },
    submissions: projectSubmissions,
    reservations,
    nowMs,
    candidateUid: caller.uid,
    excludeReservationId: cleanResId,
  });

  if (snapshot.project.capacityStatus === 'CAPACITY_FULL') {
    return {
      ok: false,
      httpStatus: 409,
      status: 'PROJECT_CAPACITY_FULL',
      capacitySnapshot: snapshot,
      message: CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_BODY,
    };
  }
  if (snapshot.task && snapshot.task.capacityStatus === 'CAPACITY_FULL') {
    return {
      ok: false,
      httpStatus: 409,
      status: 'TASK_CAPACITY_FULL',
      capacitySnapshot: snapshot,
      message: CAPACITY_MESSAGES.TASK_CAPACITY_FULL_BODY,
    };
  }

  if (
    snapshot.nextAllowedDurationSec !== null &&
    roundedDur > snapshot.nextAllowedDurationSec + DURATION_TOLERANCE_SECONDS
  ) {
    const projectTighter =
      snapshot.project.remainingCapacitySec !== null &&
      (snapshot.task?.remainingCapacitySec === null ||
        snapshot.project.remainingCapacitySec <= snapshot.task.remainingCapacitySec);
    return {
      ok: false,
      httpStatus: 409,
      status: projectTighter ? 'EXCEEDS_PROJECT_CAPACITY' : 'EXCEEDS_TASK_CAPACITY',
      remainingCapacitySec: snapshot.nextAllowedDurationSec,
      reportedDurationSec: roundedDur,
      capacitySnapshot: snapshot,
      message: `Recording duration (${roundedDur}s) exceeds remaining shared ${
        projectTighter ? 'project' : 'task'
      } capacity (${snapshot.nextAllowedDurationSec}s available).`,
    };
  }

  // 5. Determine multi-session cumulative submission eligibility vs legacy single-clip duplicate guard
  const isCumulativeCapMode = Boolean(cleanResId || projCfg.hasProjectCap || taskCfg.hasTaskCap);
  const existingTaskSubsForCandidate = projectSubmissions.filter(
    (s) => String(s.assignmentId || '') === assignmentId && String(s.candidateUid || '') === caller.uid
  );
  const nextSessionNumber = existingTaskSubsForCandidate.length + 1;

  // Determine whether this is a cumulative additional session (multi-session clip) or a revision or first clip
  const isRevision = Boolean(
    existingPrimarySubmission &&
      (existingPrimarySubmission.qcStatus === 'REVISION_REQUESTED' ||
        assignment?.status === 'Revision Requested')
  );

  let isAdditionalSession = false;
  if (existingPrimarySubmission && !isRevision) {
    if (!isCumulativeCapMode) {
      return {
        ok: false,
        httpStatus: 409,
        status: 'DUPLICATE_SUBMISSION',
        message: 'A recording has already been submitted for this task assignment.',
      };
    }
    // Cumulative multi-session recording: allowed as long as remaining shared capacity fits!
    isAdditionalSession = true;
  }

  return {
    ok: true,
    minClipDurationSec,
    reservationDoc,
    snapshot,
    isRevision,
    isAdditionalSession,
    sessionNumber: isRevision ? Number(existingPrimarySubmission?.sessionNumber || 1) : nextSessionNumber,
  };
}

/**
 * Concurrency-safe consumption of shared capacity during `/api/b2-complete` & `/api/b2-multipart/complete`.
 * Runs INSIDE `acquireProjectCapacityLock` so two simultaneous submissions competing for the final
 * available capacity can NEVER both succeed and over-allocate!
 */
export async function finalizeUploadSharedCapacityConsumption({
  firestore,
  project,
  task,
  assignment,
  session,
  reportedDurationSec,
  submissionId,
  caller,
  now = new Date(),
}) {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const projectId = String(assignment?.projectId || project?.id || '').trim();
  const taskId = String(assignment?.taskId || task?.id || '').trim();
  const reservationId = String(session?.reservationId || '').trim();

  const [projectSubmissions, rawReservations] = await Promise.all([
    queryByProjectSafe(firestore, 'dataset_video_submissions', projectId, 2000),
    queryByProjectSafe(firestore, 'recording_capacity_reservations', projectId, 1000),
  ]);
  const reservations = await expireStaleProjectReservations(firestore, {
    projectId,
    reservations: rawReservations,
    nowMs,
    nowIso,
    actor: caller,
  });

  // Check duplicate consumption of reservation
  let reservationDoc = null;
  if (reservationId) {
    reservationDoc =
      reservations.find((r) => String(r.reservationId || r.id || '') === reservationId) ||
      (await firestore.getDoc('recording_capacity_reservations', reservationId).catch(() => null));
    if (reservationDoc && String(reservationDoc.status || '').toUpperCase() === 'SUBMITTED') {
      return {
        ok: false,
        httpStatus: 409,
        status: 'DUPLICATE_SUBMISSION',
        message: 'This recording reservation has already been consumed by a completed submission.',
      };
    }
    if (reservationDoc) {
      const reservedSec = Math.max(0, Math.round(Number(reservationDoc.reservedDurationSec || 0)));
      if (reservedSec > 0 && reportedDurationSec > reservedSec + DURATION_TOLERANCE_SECONDS) {
        return {
          ok: false,
          httpStatus: 400,
          status: 'EXCEEDS_RESERVED_CAPACITY',
          message: `Completed clip duration (${reportedDurationSec}s) exceeds authorized reservation (${reservedSec}s).`,
        };
      }
    }
  }

  // Re-check shared capacity right before final commit
  const preSnapshot = computeSharedCapacitySnapshot({
    project: project || { id: projectId, recordingRequirements: assignment?.recordingRequirements || {} },
    task: task || {
      id: taskId,
      projectId,
      requiredDurationSeconds: assignment?.requiredDurationSeconds,
      requiredDurationMinutes: assignment?.requiredDurationMinutes,
      recordingRequirements: assignment?.recordingRequirements || {},
    },
    submissions: projectSubmissions,
    reservations,
    nowMs,
    candidateUid: caller.uid,
    excludeReservationId: reservationId,
  });

  if (
    preSnapshot.nextAllowedDurationSec !== null &&
    reportedDurationSec > preSnapshot.nextAllowedDurationSec + DURATION_TOLERANCE_SECONDS
  ) {
    return {
      ok: false,
      httpStatus: 409,
      status:
        preSnapshot.project.remainingCapacitySec !== null &&
        (preSnapshot.task?.remainingCapacitySec === null ||
          preSnapshot.project.remainingCapacitySec <= preSnapshot.task.remainingCapacitySec)
          ? 'PROJECT_CAPACITY_FULL'
          : 'TASK_CAPACITY_FULL',
      remainingCapacitySec: preSnapshot.nextAllowedDurationSec,
      message: `Unable to commit ${reportedDurationSec}s clip because only ${preSnapshot.nextAllowedDurationSec}s of shared capacity remains.`,
    };
  }

  // Compute POST-submission snapshot (with this submission counted and this reservation marked SUBMITTED -> 0 reserved)
  const simulatedSubs = [
    ...projectSubmissions.filter((s) => s.id !== submissionId),
    {
      id: submissionId,
      projectId,
      taskId,
      assignmentId: assignment.id,
      candidateUid: caller.uid,
      durationSec: reportedDurationSec,
      qcStatus: 'PENDING_QC',
      submittedAt: nowIso,
    },
  ];
  const simulatedReservations = reservations.map((r) =>
    reservationId && String(r.reservationId || r.id || '') === reservationId
      ? { ...r, status: 'SUBMITTED', submittedDurationSec: reportedDurationSec }
      : r
  );

  const postSnapshot = computeSharedCapacitySnapshot({
    project: project || { id: projectId, recordingRequirements: assignment?.recordingRequirements || {} },
    task: task || {
      id: taskId,
      projectId,
      requiredDurationSeconds: assignment?.requiredDurationSeconds,
      requiredDurationMinutes: assignment?.requiredDurationMinutes,
      recordingRequirements: assignment?.recordingRequirements || {},
    },
    submissions: simulatedSubs,
    reservations: simulatedReservations,
    nowMs,
    candidateUid: caller.uid,
  });

  // Extra atomic writes for reservation conversion
  const extraCommitOps = [];
  if (reservationId && reservationDoc) {
    extraCommitOps.push({
      type: 'patch',
      collection: 'recording_capacity_reservations',
      docId: reservationId,
      data: {
        status: 'SUBMITTED',
        submittedDurationSec: reportedDurationSec,
        releasedUnusedDurationSec: Math.max(
          0,
          Number(reservationDoc.reservedDurationSec || 0) - reportedDurationSec
        ),
        submissionId,
        uploadSessionId: String(session?.uploadSessionId || ''),
        submittedAtIso: nowIso,
        updatedAtIso: nowIso,
        updatedAt: nowIso,
      },
      ...(reservationDoc._updateTime ? { updateTime: reservationDoc._updateTime } : {}),
    });
  }

  return {
    ok: true,
    postSnapshot,
    extraCommitOps,
    afterCommitSync: async () => {
      await syncDenormalizedCapacityDocs(firestore, {
        project,
        task,
        snapshot: postSnapshot,
        nowIso,
        actor: caller,
      });
      await writeCapacityAuditLog(firestore, {
        action: 'CAPACITY_CONSUMED_BY_SUBMISSION',
        projectId,
        taskId,
        assignmentId: assignment.id,
        reservationId,
        submissionId,
        actor: caller,
        summary: `Consumed ${reportedDurationSec}s shared capacity via submission ${submissionId}. Project remaining: ${
          postSnapshot.project.remainingCapacitySec ?? 'unlimited'
        }s, Task remaining: ${postSnapshot.task?.remainingCapacitySec ?? 'unlimited'}s.`,
        metadata: {
          reportedDurationSec,
          projectSubmittedSec: postSnapshot.project.submittedDurationSec,
          projectRemainingSec: postSnapshot.project.remainingCapacitySec,
          taskSubmittedSec: postSnapshot.task?.submittedDurationSec ?? 0,
          taskRemainingSec: postSnapshot.task?.remainingCapacitySec ?? null,
          projectCapacityStatus: postSnapshot.project.capacityStatus,
          taskCapacityStatus: postSnapshot.task?.capacityStatus || 'ACTIVE',
        },
        nowIso,
      });
    },
  };
}

export async function handleRecordingCapacityRoutes({
  method,
  pathname,
  request,
  env,
  caller,
  firestore,
  now,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (
    !pathname.startsWith('/api/recording-capacity') &&
    !pathname.startsWith('/api/admin/recording-capacity')
  ) {
    return null;
  }

  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  // -------------------------------------------------------------------------
  // 1. GET /api/recording-capacity/assignment/:assignmentId
  //    Returns live Project + Task shared capacity + candidate's cumulative progress
  // -------------------------------------------------------------------------
  const assignCapMatch = pathname.match(/^\/api\/recording-capacity\/assignment\/([^/]+)$/);
  if (method === 'GET' && assignCapMatch) {
    const assignmentId = decodeURIComponent(assignCapMatch[1]);
    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment) {
      return jsonResponse({ ok: false, status: 'ASSIGNMENT_NOT_FOUND', message: 'Task assignment not found.' }, 404, request, env);
    }

    const isOwner = String(assignment.candidateUid || '') === String(caller.uid || '');
    if (!isOwner) {
      const adminAuth = await resolveCapacityAdminAuth(caller, firestore);
      if (!adminAuth.authorized || !isProjectAllowed(adminAuth, assignment.projectId)) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Not authorized to inspect capacity for this assignment.' }, 403, request, env);
      }
    }

    const [project, task, projectSubmissions, rawReservations] = await Promise.all([
      firestore.getDoc('dataset_projects', assignment.projectId),
      firestore.getDoc('dataset_tasks', assignment.taskId),
      queryByProjectSafe(firestore, 'dataset_video_submissions', assignment.projectId, 2000),
      queryByProjectSafe(firestore, 'recording_capacity_reservations', assignment.projectId, 1000),
    ]);

    const reservations = await expireStaleProjectReservations(firestore, {
      projectId: assignment.projectId,
      reservations: rawReservations,
      nowMs,
      nowIso,
      actor: caller,
    });

    const snapshot = computeSharedCapacitySnapshot({
      project: project || { id: assignment.projectId, name: assignment.projectName, recordingRequirements: assignment.recordingRequirements || {} },
      task: task || {
        id: assignment.taskId,
        projectId: assignment.projectId,
        title: assignment.taskTitle,
        requiredDurationSeconds: assignment.requiredDurationSeconds,
        requiredDurationMinutes: assignment.requiredDurationMinutes,
        recordingRequirements: assignment.recordingRequirements || {},
      },
      submissions: projectSubmissions,
      reservations,
      nowMs,
      candidateUid: assignment.candidateUid,
    });

    return jsonResponse({ ok: true, assignmentId, capacity: snapshot }, 200, request, env);
  }

  // -------------------------------------------------------------------------
  // 2. POST /api/recording-capacity/reserve
  //    Concurrency-safe shared capacity reservation before recording starts
  // -------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/recording-capacity/reserve') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const assignmentId = String(body?.assignmentId || '').trim();
    const sessionKey = String(body?.sessionKey || '').trim().slice(0, 120) || generateCapId('sess');
    const requestedDurationSec = Math.max(0, Math.round(Number(body?.requestedDurationSec || 0)));

    if (!assignmentId) {
      return jsonResponse({ ok: false, status: 'ASSIGNMENT_REQUIRED', message: 'Valid task assignment ID is required.' }, 400, request, env);
    }

    const assignment = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!assignment) {
      return jsonResponse({ ok: false, status: 'ASSIGNMENT_NOT_FOUND', message: 'Task assignment not found.' }, 404, request, env);
    }
    if (String(assignment.candidateUid || '') !== String(caller.uid || '')) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_OWNERSHIP', message: 'You can only reserve capacity for your own assigned tasks.' }, 403, request, env);
    }
    if (!ELIGIBLE_ASSIGNMENT_STATUSES.includes(assignment.status)) {
      return jsonResponse(
        { ok: false, status: 'ASSIGNMENT_NOT_ELIGIBLE', message: `Assignment status "${assignment.status}" is not eligible for new recordings.` },
        409,
        request,
        env
      );
    }

    const projectId = String(assignment.projectId || '').trim();
    const taskId = String(assignment.taskId || '').trim();

    // Acquire atomic project capacity lock
    const lock = await acquireProjectCapacityLock(firestore, {
      projectId,
      actorUid: caller.uid,
      nowMs,
      nowIso,
    });
    if (!lock.acquired) {
      return jsonResponse(
        {
          ok: false,
          status: 'CONCURRENT_CAPACITY_UPDATE',
          message: 'Another recording reservation is currently being processed for this project. Please retry in a moment.',
        },
        409,
        request,
        env
      );
    }

    try {
      const [project, task, projectSubmissions, rawReservations] = await Promise.all([
        firestore.getDoc('dataset_projects', projectId),
        firestore.getDoc('dataset_tasks', taskId),
        queryByProjectSafe(firestore, 'dataset_video_submissions', projectId, 2000),
        queryByProjectSafe(firestore, 'recording_capacity_reservations', projectId, 1000),
      ]);

      const reservations = await expireStaleProjectReservations(firestore, {
        projectId,
        reservations: rawReservations,
        nowMs,
        nowIso,
        actor: caller,
      });

      // Prevent duplicate active reservations across multiple tabs / devices for the same candidate on this project/task
      const existingActiveForCandidate = reservations.find(
        (r) =>
          String(r.candidateUid || '') === String(caller.uid || '') &&
          String(r.projectId || '') === projectId &&
          isReservationActive(r, nowMs)
      );

      if (existingActiveForCandidate) {
        const sameSession =
          String(existingActiveForCandidate.sessionKey || '') === sessionKey &&
          String(existingActiveForCandidate.assignmentId || '') === assignmentId;
        if (sameSession) {
          // Idempotent reuse for the exact same browser session
          const snapshot = computeSharedCapacitySnapshot({
            project: project || { id: projectId, recordingRequirements: assignment.recordingRequirements || {} },
            task: task || {
              id: taskId,
              projectId,
              requiredDurationSeconds: assignment.requiredDurationSeconds,
              requiredDurationMinutes: assignment.requiredDurationMinutes,
              recordingRequirements: assignment.recordingRequirements || {},
            },
            submissions: projectSubmissions,
            reservations,
            nowMs,
            candidateUid: caller.uid,
          });
          return jsonResponse(
            { ok: true, idempotent: true, reservation: existingActiveForCandidate, capacity: snapshot },
            200,
            request,
            env
          );
        }
        return jsonResponse(
          {
            ok: false,
            status: 'ACTIVE_RESERVATION_EXISTS',
            activeReservationId: existingActiveForCandidate.reservationId || existingActiveForCandidate.id,
            message:
              'You already have an active recording session reserved on another tab or device for this project. Finish or release that session first.',
          },
          409,
          request,
          env
        );
      }

      const snapshot = computeSharedCapacitySnapshot({
        project: project || { id: projectId, recordingRequirements: assignment.recordingRequirements || {} },
        task: task || {
          id: taskId,
          projectId,
          requiredDurationSeconds: assignment.requiredDurationSeconds,
          requiredDurationMinutes: assignment.requiredDurationMinutes,
          recordingRequirements: assignment.recordingRequirements || {},
        },
        submissions: projectSubmissions,
        reservations,
        nowMs,
        candidateUid: caller.uid,
      });

      if (!snapshot.canRecord) {
        await syncDenormalizedCapacityDocs(firestore, { project, task, snapshot, nowIso, actor: caller });
        return jsonResponse(
          {
            ok: false,
            status: snapshot.blockCode || 'CAPACITY_UNAVAILABLE',
            title: snapshot.blockTitle,
            message: snapshot.blockMessage,
            remainingCapacitySec: snapshot.nextAllowedDurationSec ?? 0,
            capacity: snapshot,
          },
          409,
          request,
          env
        );
      }

      // Compute exact server-authorized reserved duration:
      // NEVER exceeds MIN(Project Remaining, Task Remaining)!
      const availableSec = snapshot.nextAllowedDurationSec;
      const minClipSec = snapshot.minClipDurationSec || DEFAULT_MIN_CLIP_DURATION_SEC;
      let reservedDurationSec = 0;

      if (availableSec !== null) {
        reservedDurationSec =
          requestedDurationSec >= minClipSec
            ? Math.min(requestedDurationSec, availableSec)
            : availableSec;
      } else {
        // Both project and task are uncapped -> reserve safe session window (e.g., requested or 3600s)
        reservedDurationSec = requestedDurationSec >= minClipSec ? Math.min(requestedDurationSec, 14400) : 3600;
      }

      const ttlSec = Math.max(
        DEFAULT_RESERVATION_TTL_SECONDS,
        Math.min(4 * 3600, reservedDurationSec + 10 * 60)
      );
      const expiresAtIso = new Date(nowMs + ttlSec * 1000).toISOString();
      const reservationId = generateCapId('capres');

      const reservationDoc = {
        reservationId,
        projectId,
        taskId,
        assignmentId,
        candidateUid: caller.uid,
        candidateId: String(assignment.candidateId || ''),
        candidateName: String(assignment.candidateName || 'Candidate'),
        sessionKey,
        requestedDurationSec: requestedDurationSec || reservedDurationSec,
        reservedDurationSec,
        minClipDurationSec: minClipSec,
        submittedDurationSec: 0,
        status: 'RESERVED',
        uploadSessionId: '',
        submissionId: '',
        createdAtIso: nowIso,
        recordingStartedAtIso: '',
        expiresAtIso,
        releasedAtIso: '',
        submittedAtIso: '',
        updatedAtIso: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await firestore.setDoc('recording_capacity_reservations', reservationId, reservationDoc, { exists: false });

      const updatedReservations = [...reservations, reservationDoc];
      const postSnapshot = computeSharedCapacitySnapshot({
        project: project || { id: projectId, recordingRequirements: assignment.recordingRequirements || {} },
        task: task || {
          id: taskId,
          projectId,
          requiredDurationSeconds: assignment.requiredDurationSeconds,
          requiredDurationMinutes: assignment.requiredDurationMinutes,
          recordingRequirements: assignment.recordingRequirements || {},
        },
        submissions: projectSubmissions,
        reservations: updatedReservations,
        nowMs,
        candidateUid: caller.uid,
      });

      await syncDenormalizedCapacityDocs(firestore, {
        project,
        task,
        snapshot: postSnapshot,
        nowIso,
        actor: caller,
      });

      await writeCapacityAuditLog(firestore, {
        action: 'CAPACITY_RESERVED',
        projectId,
        taskId,
        assignmentId,
        reservationId,
        actor: caller,
        summary: `Reserved ${reservedDurationSec}s recording capacity (min ${minClipSec}s) for session ${sessionKey}.`,
        metadata: {
          reservedDurationSec,
          minClipDurationSec: minClipSec,
          expiresAtIso,
          projectRemainingAfterSec: postSnapshot.project.remainingCapacitySec,
          taskRemainingAfterSec: postSnapshot.task?.remainingCapacitySec ?? null,
        },
        nowIso,
      });

      return jsonResponse(
        {
          ok: true,
          reservation: reservationDoc,
          capacity: postSnapshot,
        },
        200,
        request,
        env
      );
    } finally {
      await releaseProjectCapacityLock(firestore, lock.lockId);
    }
  }

  // -------------------------------------------------------------------------
  // 3. POST /api/recording-capacity/reservations/:reservationId/state
  //    Transitions: start_recording | heartbeat | release | cancel
  // -------------------------------------------------------------------------
  const stateMatch = pathname.match(/^\/api\/recording-capacity\/reservations\/([^/]+)\/state$/);
  if (method === 'POST' && stateMatch) {
    const reservationId = decodeURIComponent(stateMatch[1]);
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const action = String(body?.action || '').trim().toLowerCase();
    const reservation = await firestore.getDoc('recording_capacity_reservations', reservationId);
    if (!reservation) {
      return jsonResponse({ ok: false, status: 'RESERVATION_NOT_FOUND', message: 'Reservation not found.' }, 404, request, env);
    }
    if (String(reservation.candidateUid || '') !== String(caller.uid || '')) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_OWNERSHIP', message: 'Not authorized to modify this reservation.' }, 403, request, env);
    }

    const currentStatus = String(reservation.status || '').toUpperCase();
    if (currentStatus === 'SUBMITTED') {
      return jsonResponse({ ok: false, status: 'RESERVATION_ALREADY_SUBMITTED', message: 'Reservation is already consumed by a submission.' }, 409, request, env);
    }

    if (action === 'start_recording' || action === 'heartbeat') {
      if (!isReservationActive(reservation, nowMs)) {
        await firestore.patchDoc('recording_capacity_reservations', reservationId, {
          status: 'EXPIRED',
          releasedAtIso: nowIso,
          updatedAtIso: nowIso,
        }).catch(() => {});
        return jsonResponse({ ok: false, status: 'RESERVATION_EXPIRED', message: 'Recording reservation expired.' }, 409, request, env);
      }
      const ttlSec = Math.max(
        DEFAULT_RESERVATION_TTL_SECONDS,
        Math.min(4 * 3600, Number(reservation.reservedDurationSec || 600) + 10 * 60)
      );
      const nextExpiry = new Date(nowMs + ttlSec * 1000).toISOString();
      const patch = {
        status: 'RECORDING',
        ...(action === 'start_recording' && !reservation.recordingStartedAtIso
          ? { recordingStartedAtIso: nowIso }
          : {}),
        expiresAtIso: nextExpiry,
        updatedAtIso: nowIso,
        updatedAt: nowIso,
      };
      await firestore.patchDoc('recording_capacity_reservations', reservationId, patch);
      return jsonResponse({ ok: true, reservation: { ...reservation, ...patch } }, 200, request, env);
    }

    if (action === 'release' || action === 'cancel') {
      if (!ACTIVE_RESERVATION_STATUSES.includes(currentStatus)) {
        return jsonResponse({ ok: true, alreadyReleased: true, status: currentStatus }, 200, request, env);
      }
      const nextStatus = action === 'cancel' ? 'CANCELLED' : 'RELEASED';
      const lock = await acquireProjectCapacityLock(firestore, {
        projectId: reservation.projectId,
        actorUid: caller.uid,
        nowMs,
        nowIso,
      });
      try {
        await firestore.patchDoc('recording_capacity_reservations', reservationId, {
          status: nextStatus,
          releasedAtIso: nowIso,
          updatedAtIso: nowIso,
          updatedAt: nowIso,
        });

        const [project, task, projectSubmissions, rawReservations] = await Promise.all([
          firestore.getDoc('dataset_projects', reservation.projectId),
          firestore.getDoc('dataset_tasks', reservation.taskId),
          queryByProjectSafe(firestore, 'dataset_video_submissions', reservation.projectId, 2000),
          queryByProjectSafe(firestore, 'recording_capacity_reservations', reservation.projectId, 1000),
        ]);
        const updatedReservations = rawReservations.map((r) =>
          String(r.reservationId || r.id || '') === reservationId ? { ...r, status: nextStatus } : r
        );
        const postSnapshot = computeSharedCapacitySnapshot({
          project: project || { id: reservation.projectId },
          task: task || { id: reservation.taskId, projectId: reservation.projectId },
          submissions: projectSubmissions,
          reservations: updatedReservations,
          nowMs,
          candidateUid: caller.uid,
        });

        await syncDenormalizedCapacityDocs(firestore, {
          project,
          task,
          snapshot: postSnapshot,
          nowIso,
          actor: caller,
        });
        await writeCapacityAuditLog(firestore, {
          action: nextStatus === 'CANCELLED' ? 'CAPACITY_CANCELLED' : 'CAPACITY_RELEASED',
          projectId: reservation.projectId,
          taskId: reservation.taskId,
          assignmentId: reservation.assignmentId,
          reservationId,
          actor: caller,
          summary: `${nextStatus} reservation (${reservation.reservedDurationSec || 0}s) and returned unused capacity to shared pool.`,
          metadata: { releasedDurationSec: Number(reservation.reservedDurationSec || 0) },
          nowIso,
        });

        return jsonResponse({ ok: true, reservationId, status: nextStatus, capacity: postSnapshot }, 200, request, env);
      } finally {
        if (lock.acquired) await releaseProjectCapacityLock(firestore, lock.lockId);
      }
    }

    return jsonResponse({ ok: false, status: 'INVALID_ACTION', message: `Unsupported reservation action "${action}".` }, 400, request, env);
  }

  // -------------------------------------------------------------------------
  // 4. GET /api/admin/recording-capacity/overview
  //    GET /api/admin/recording-capacity/project/:projectId
  //    PII-safe Admin & Scoped PM Shared Capacity & Candidate Contribution Reports
  // -------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/recording-capacity/overview') {
    const adminAuth = await resolveCapacityAdminAuth(caller, firestore);
    if (!adminAuth.authorized) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Admin or authorized Project Manager access required.' }, 403, request, env);
    }

    const [allProjects, allTasks, allSubmissions, allReservations] = await Promise.all([
      listCollectionSafe(firestore, 'dataset_projects', 300),
      listCollectionSafe(firestore, 'dataset_tasks', 1000),
      listCollectionSafe(firestore, 'dataset_video_submissions', 3000),
      listCollectionSafe(firestore, 'recording_capacity_reservations', 2000),
    ]);

    const projects = allProjects.filter((p) => isProjectAllowed(adminAuth, p.id));
    const reports = projects.map((project) =>
      buildAdminProjectCapacityReport({
        project,
        tasks: allTasks,
        submissions: allSubmissions,
        reservations: allReservations,
        nowMs,
      })
    );

    return jsonResponse({ ok: true, projects: reports }, 200, request, env);
  }

  const adminProjMatch = pathname.match(/^\/api\/admin\/recording-capacity\/project\/([^/]+)$/);
  if (method === 'GET' && adminProjMatch) {
    const projectId = decodeURIComponent(adminProjMatch[1]);
    const adminAuth = await resolveCapacityAdminAuth(caller, firestore);
    if (!adminAuth.authorized || !isProjectAllowed(adminAuth, projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Not authorized to inspect capacity for this project.' }, 403, request, env);
    }

    const [project, projectTasks, projectSubmissions, rawReservations] = await Promise.all([
      firestore.getDoc('dataset_projects', projectId),
      queryByProjectSafe(firestore, 'dataset_tasks', projectId, 500),
      queryByProjectSafe(firestore, 'dataset_video_submissions', projectId, 2000),
      queryByProjectSafe(firestore, 'recording_capacity_reservations', projectId, 1000),
    ]);
    if (!project) {
      return jsonResponse({ ok: false, status: 'PROJECT_NOT_FOUND', message: 'Project not found.' }, 404, request, env);
    }

    const reservations = await expireStaleProjectReservations(firestore, {
      projectId,
      reservations: rawReservations,
      nowMs,
      nowIso,
      actor: caller,
    });

    const report = buildAdminProjectCapacityReport({
      project,
      tasks: projectTasks,
      submissions: projectSubmissions,
      reservations,
      nowMs,
    });

    return jsonResponse({ ok: true, report }, 200, request, env);
  }

  return jsonResponse({ ok: false, status: 'NOT_FOUND', message: `Unsupported capacity route: ${method} ${pathname}` }, 404, request, env);
}
