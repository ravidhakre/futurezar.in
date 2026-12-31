/**
 * FutureZar — Advanced Project & Task Assignment Engine (Cloudflare Worker Backend)
 *
 * Routes mounted under `/api/admin/assignment-engine/*`:
 *   GET  /api/admin/assignment-engine/overview
 *   GET  /api/admin/assignment-engine/candidates           (Server-side paginated & filtered search)
 *   GET  /api/admin/assignment-engine/rules
 *   POST /api/admin/assignment-engine/rules
 *   PATCH /api/admin/assignment-engine/rules/:ruleId
 *   POST /api/admin/assignment-engine/preview              (Read-only Project OR Task preview)
 *   POST /api/admin/assignment-engine/execute              (Atomic & chunked batch execution)
 *   POST /api/admin/assignment-engine/batches/:runId/process-chunk
 *   POST /api/admin/assignment-engine/batches/:runId/control (pause | resume | cancel | retry-failed)
 *   POST /api/admin/assignment-engine/automation
 *   POST /api/admin/assignment-engine/automation/:autoId/toggle
 *   POST /api/admin/assignment-engine/automation/:autoId/run
 *   POST /api/admin/assignment-engine/assignments/:assignmentId/manage
 *   POST /api/admin/assignment-engine/project-assignments/:assignmentId/manage
 *
 * Security Invariants:
 * 1. Strictly Admin / Super Admin / explicitly authorized Project Manager staff ONLY.
 *    HR, Finance, Support, Quality Analyst, Candidate, Vendor, Corporate are strictly 403 FORBIDDEN.
 *    Scoped Project Managers with `assignedProjectIds` are restricted strictly to their projects.
 * 2. NEVER trusts client-provided eligibility previews or flags — always re-evaluates
 *    candidate profile data, rules, capacity caps, and duplicate assignments server-side.
 * 3. Uses deterministic IDs (`${projectId}_${candidateUid}` for Project Access,
 *    `${taskId}_${candidateUid}` for Task Assignments) + concurrency lock
 *    (`assignment_locks/{projectId}`) to prevent duplicate writes & race conditions.
 * 4. Separates Project Assignment (`dataset_project_assignments`) from Recording Task Assignment
 *    (`dataset_task_assignments`) cleanly without duplicating engines or candidate data.
 * 5. Writes sanitized candidate-safe payloads (never exposes client owner details or internal
 *    admin notes to candidates) and immutable `assignment_logs` + tracked `assignment_runs`.
 */

import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ASSIGNMENT_MODES,
  ASSIGNMENT_TARGET_SCOPES,
  BUILT_IN_RULE_TEMPLATES,
  DISTRIBUTION_METHODS,
  buildCandidateTelemetryMap,
  evaluateAssignmentEligibility,
  filterAndPaginateCandidates,
  resolveCandidateAccountStatus,
  validateRuleSet,
} from './assignmentEligibilityEngine.js';

function generateId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

function normalizeRole(raw) {
  return String(raw || '').trim().toLowerCase();
}

async function resolveAssignmentAdminAuth(caller, firestore) {
  if (!caller?.uid) return { authorized: false, role: '', assignedProjectIds: null };
  const tokenRole = normalizeRole(caller.role);

  if (tokenRole === 'super_admin' || tokenRole === 'admin' || tokenRole === 'management') {
    return { authorized: true, role: tokenRole, assignedProjectIds: null };
  }

  // Strictly reject non-admin portals
  if (
    [
      'candidate',
      'vendor',
      'corporate',
      'hr',
      'finance_executive',
      'support_executive',
      'quality_analyst',
    ].includes(tokenRole)
  ) {
    return { authorized: false, role: tokenRole, assignedProjectIds: null };
  }

  // Check Firestore staff_profiles for explicit project/task assignment permission
  try {
    const staffDoc = await firestore.getDoc('staff_profiles', caller.uid);
    if (!staffDoc) return { authorized: false, role: tokenRole, assignedProjectIds: null };
    const status = String(staffDoc.status || '').toUpperCase();
    const staffRole = normalizeRole(staffDoc.staffRole || staffDoc.role);
    if (status !== 'ACTIVE') return { authorized: false, role: staffRole, assignedProjectIds: null };
    if (staffRole === 'super_admin' || staffRole === 'admin' || staffRole === 'management') {
      return { authorized: true, role: staffRole, assignedProjectIds: null };
    }
    const perms = Array.isArray(staffDoc.permissions) ? staffDoc.permissions : [];
    const hasAssignPerm =
      perms.includes('assignment.manage') ||
      perms.includes('dataset_tasks.create') ||
      staffRole === 'project_manager';
    if (hasAssignPerm) {
      const scopedIds = Array.isArray(staffDoc.assignedProjectIds)
        ? staffDoc.assignedProjectIds.map((id) => String(id || '').trim()).filter(Boolean)
        : null;
      return {
        authorized: true,
        role: staffRole || 'project_manager',
        assignedProjectIds: scopedIds && scopedIds.length > 0 ? scopedIds : null,
      };
    }
  } catch {
    return { authorized: false, role: tokenRole, assignedProjectIds: null };
  }

  return { authorized: false, role: tokenRole, assignedProjectIds: null };
}

function isProjectAllowedForAuth(authz, projectId) {
  if (!authz?.authorized) return false;
  if (!authz.assignedProjectIds || authz.assignedProjectIds.length === 0) return true;
  return authz.assignedProjectIds.includes(String(projectId || '').trim());
}

function resolveOwnershipType(record) {
  const raw = String(record?.ownershipType || '').trim().toUpperCase();
  return raw === 'FUTUREZAR_OWNED_DATASET' ? 'FUTUREZAR_OWNED_DATASET' : 'CLIENT_PROJECT';
}

function buildSanitizedProjectAssignmentDoc({
  project,
  candidate,
  deadline = '',
  actor,
  nowIso,
  assignmentSource = 'ASSIGNMENT_ENGINE',
  runId = '',
}) {
  const uid = String(candidate.uid || candidate.id || '').trim();
  const ownershipType = resolveOwnershipType(project);
  return {
    projectId: project.id,
    projectName: String(project.name || '').trim(),
    projectCategory: String(project.category || '').trim(),
    projectDescription: String(project.description || '').trim().slice(0, 1200),
    projectInstructions: String(project.instructions || '').trim().slice(0, 3000),
    generalGuidelines: String(project.generalGuidelines || '').trim().slice(0, 2000),
    projectStatus: String(project.status || 'ACTIVE').trim(),
    language: String(project.language || 'English').trim(),
    ...(Number(project.hourlyRateInr) > 0
      ? {
          hourlyRateInr: Math.round(Number(project.hourlyRateInr) * 100) / 100,
          paymentModel: String(project.paymentModel || 'PER_APPROVED_HOUR').trim(),
        }
      : {}),
    ownershipType,
    deadline: String(deadline || project.deadline || '').trim(),
    candidateUid: uid,
    candidateId: String(candidate.candidateId || `FZ-${uid.slice(0, 8).toUpperCase()}`).trim(),
    candidateName: String(candidate.fullName || candidate.displayName || 'Candidate').trim(),
    candidateEmail: String(candidate.email || '').trim().toLowerCase(),
    status: 'Assigned',
    assignedByUid: actor.uid,
    assignedByEmail: actor.email || '',
    assignmentSource,
    assignmentRunId: runId,
    assignedAtIso: nowIso,
    assignedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function buildSanitizedAssignmentDoc({
  project,
  task,
  candidate,
  deadline = '',
  adminNotes = '',
  actor,
  nowIso,
  assignmentSource = 'ASSIGNMENT_ENGINE',
  runId = '',
}) {
  const uid = String(candidate.uid || candidate.id || '').trim();
  const ownershipType = resolveOwnershipType(task || project);
  const req = task.recordingRequirements || project.recordingRequirements || {};
  const minDurSec = Math.max(
    60,
    Math.round(
      Number(
        task.requiredDurationSeconds ||
          Number(task.requiredDurationMinutes || task.expectedDurationMinutes || 0) * 60 ||
          req.minDurationSec ||
          60
      )
    )
  );
  const reqMinutes = Math.round((minDurSec / 60) * 100) / 100;

  return {
    projectId: project.id,
    projectName: String(project.name || '').trim(),
    projectCategory: String(project.category || '').trim(),
    projectDescription: String(project.description || '').trim().slice(0, 1200),
    projectInstructions: String(project.instructions || '').trim().slice(0, 3000),
    generalGuidelines: String(project.generalGuidelines || '').trim().slice(0, 2000),
    projectStatus: String(project.status || 'ACTIVE').trim(),
    ...(Number(project.hourlyRateInr) > 0
      ? {
          hourlyRateInr: Math.round(Number(project.hourlyRateInr) * 100) / 100,
          paymentModel: String(project.paymentModel || 'PER_APPROVED_HOUR').trim(),
        }
      : {}),
    ownershipType,
    taskId: task.id,
    taskVersion: Math.max(1, Math.floor(Number(task.taskVersion || 1))),
    taskTitle: String(task.title || '').trim(),
    taskDescription: String(task.description || '').trim().slice(0, 1200),
    taskInstructions: String(task.instructions || project.instructions || '').trim(),
    stepByStepInstructions: String(task.stepByStepInstructions || '').trim().slice(0, 3000),
    language: String(task.language || project.language || 'English').trim(),
    expectedDurationMinutes: reqMinutes,
    requiredDurationMinutes: reqMinutes,
    requiredDurationSeconds: minDurSec,
    recordingRequirements: {
      resolution: String(req.resolution || '1080p Full HD'),
      orientation: String(req.orientation || 'Landscape (16:9)'),
      videoFormat: String(req.videoFormat || 'MP4 (H.264)'),
      fps: String(req.fps || '30 fps'),
      audioRequired: req.audioRequired !== false,
      minDurationSec: minDurSec,
      maxDurationSec: Math.max(0, Math.round(Number(req.maxDurationSec || 0))),
      notes: String(req.notes || '').trim().slice(0, 600),
      ...(req.qualityProfileId ? { qualityProfileId: String(req.qualityProfileId).slice(0, 60) } : {}),
    },
    ...(task.restrictionPolicy ? { restrictionPolicy: task.restrictionPolicy } : {}),
    deadline: String(deadline || task.deadline || project.deadline || '').trim(),
    candidateUid: uid,
    candidateId: String(candidate.candidateId || `FZ-${uid.slice(0, 8).toUpperCase()}`).trim(),
    candidateName: String(candidate.fullName || candidate.displayName || 'Candidate').trim(),
    candidateEmail: String(candidate.email || '').trim().toLowerCase(),
    status: 'Assigned',
    qcStatus: 'NOT_SUBMITTED',
    approvalStatus: 'Pending',
    // Candidate-visible coordinator notes only when explicitly provided; internal engine logs live in assignment_logs
    adminNotes: String(adminNotes || '').trim().slice(0, 500),
    candidateNotes: '',
    assignedByUid: actor.uid,
    assignedByEmail: actor.email || '',
    assignmentSource,
    assignmentRunId: runId,
    assignedAtIso: nowIso,
    assignedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Scales safely across thousands of documents via `listAllDocs` pagination when available,
 * falling back cleanly to `listDocs` for lightweight mock clients in unit tests.
 */
async function listDocsSafe(firestore, collectionName, limitCount = 500) {
  try {
    if (typeof firestore.listAllDocs === 'function') {
      const pageSize = Math.min(500, Math.max(50, limitCount));
      const maxPages = Math.min(25, Math.max(1, Math.ceil(limitCount / pageSize)));
      const res = await firestore.listAllDocs(collectionName, { pageSize, maxPages });
      if (Array.isArray(res?.docs)) return res.docs.slice(0, limitCount);
    }
    const res = await firestore.listDocs(collectionName, { pageSize: Math.min(500, limitCount) });
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

async function writeAssignmentAuditLog(
  firestore,
  { action, actor, actorRole, targetId, projectId = '', summary, metadata = {}, nowIso }
) {
  const logId = generateId('alog');
  await firestore.setDoc('assignment_logs', logId, {
    logId,
    action,
    targetId: String(targetId || ''),
    projectId: String(projectId || ''),
    summary: String(summary || '').slice(0, 1000),
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    actorRole: actorRole || 'admin',
    metadata,
    createdAtIso: nowIso,
    createdAt: nowIso,
  });
  return logId;
}

async function resolveRuleSetFromInput(firestore, { ruleTemplateId = '', ruleSet = null } = {}) {
  if (ruleTemplateId) {
    const builtIn = BUILT_IN_RULE_TEMPLATES.find((t) => t.id === ruleTemplateId);
    if (builtIn) return { ok: true, ruleSet: builtIn.ruleSet, templateName: builtIn.name };
    const doc = await firestore.getDoc('assignment_rule_templates', ruleTemplateId);
    if (!doc) {
      return { ok: false, error: `Reusable rule template "${ruleTemplateId}" not found.` };
    }
    if (doc.active === false) {
      return { ok: false, error: `Rule template "${doc.name}" is deactivated and cannot be used.` };
    }
    return {
      ok: true,
      ruleSet: doc.ruleSet || { groupCombinator: 'AND', groups: [] },
      templateName: doc.name,
    };
  }
  return { ok: true, ruleSet: ruleSet || { groupCombinator: 'AND', groups: [] }, templateName: '' };
}

/**
 * Commits a bounded chunk of Project OR Task assignment items idempotently.
 */
async function commitAssignmentChunk({
  firestore,
  targetScope,
  items,
  project,
  taskMap,
  candMap,
  existingTaskMap,
  existingProjectMap,
  allowReassignRejected,
  deadline,
  adminNotes,
  actor,
  nowIso,
  assignmentSource,
  runId,
}) {
  const createdAssignments = [];
  const skippedDuplicates = [];
  const failures = [];
  const pendingWrites = [];

  for (const item of items) {
    const candidateUid = String(item.candidateUid || '').trim();
    const candidate = candMap.get(candidateUid);

    if (targetScope === 'PROJECT') {
      const assignmentId = `${project.id}_${candidateUid}`;
      const existing = existingProjectMap.get(assignmentId);
      if (existing && existing.status !== 'Cancelled' && existing.status !== 'Removed') {
        skippedDuplicates.push({
          assignmentId,
          candidateUid,
          projectId: project.id,
          reason: 'Duplicate project assignment already exists',
        });
        continue;
      }
      if (!candidate) {
        failures.push({
          assignmentId,
          candidateUid,
          projectId: project.id,
          reason: 'Candidate record no longer exists',
        });
        continue;
      }
      const docPayload = buildSanitizedProjectAssignmentDoc({
        project,
        candidate,
        deadline,
        actor,
        nowIso,
        assignmentSource,
        runId,
      });
      pendingWrites.push({
        type: existing ? 'patch' : 'create',
        collection: 'dataset_project_assignments',
        docId: assignmentId,
        data: docPayload,
        item: { candidateUid, projectId: project.id },
      });
    } else {
      const taskId = String(item.taskId || '').trim();
      const assignmentId = `${taskId}_${candidateUid}`;
      const existing = existingTaskMap.get(assignmentId);
      if (existing && !(allowReassignRejected && existing.status === 'Rejected')) {
        skippedDuplicates.push({
          assignmentId,
          candidateUid,
          taskId,
          reason: 'Duplicate assignment already exists',
        });
        continue;
      }
      const task = taskMap.get(taskId);
      if (!candidate || !task) {
        failures.push({
          assignmentId,
          candidateUid,
          taskId,
          reason: 'Candidate or task record no longer exists',
        });
        continue;
      }
      const docPayload = buildSanitizedAssignmentDoc({
        project,
        task,
        candidate,
        deadline,
        adminNotes,
        actor,
        nowIso,
        assignmentSource,
        runId,
      });
      pendingWrites.push({
        type: existing ? 'patch' : 'create',
        collection: 'dataset_task_assignments',
        docId: assignmentId,
        data: docPayload,
        item: { candidateUid, taskId, projectId: project.id },
      });
    }
  }

  const WRITE_BATCH_SIZE = 25;
  for (let i = 0; i < pendingWrites.length; i += WRITE_BATCH_SIZE) {
    const slice = pendingWrites.slice(i, i + WRITE_BATCH_SIZE);
    try {
      await firestore.commitWrites(
        slice.map(({ type, collection, docId, data }) => ({ type, collection, docId, data }))
      );
      for (const w of slice) {
        createdAssignments.push({
          assignmentId: w.docId,
          ...w.item,
        });
      }
    } catch {
      // Fall back to individual writes so clean documents succeed and conflicts are isolated
      for (const w of slice) {
        try {
          await firestore.commitWrites([
            { type: w.type, collection: w.collection, docId: w.docId, data: w.data },
          ]);
          createdAssignments.push({
            assignmentId: w.docId,
            ...w.item,
          });
        } catch (singleErr) {
          failures.push({
            assignmentId: w.docId,
            ...w.item,
            reason: singleErr?.message || 'Concurrent conflict or write rejected',
          });
        }
      }
    }
  }

  return { createdAssignments, skippedDuplicates, failures };
}

function resolveBatchRunStatus({
  remainingCount,
  assignedCount,
  failedCount,
  shortage,
  currentStatus = '',
}) {
  if (currentStatus === 'PAUSED' || currentStatus === 'CANCELLED') return currentStatus;
  if (remainingCount > 0) return 'PROCESSING';
  if (failedCount > 0 && assignedCount === 0) return 'FAILED';
  if (failedCount > 0 && assignedCount > 0) return 'PARTIALLY_COMPLETED';
  if (shortage > 0) return 'PARTIALLY_COMPLETED';
  return 'COMPLETED';
}

/**
 * Shared atomic server-side execution helper used by `/execute` and `/automation/:id/run`.
 * Supports BOTH Project-level and Task-level assignments, 4 distribution methods,
 * cross-page `selectAllEligible` + `excludedCandidateUids`, and controlled chunked batch queueing.
 */
async function executeServerAuthoritativeAssignment({
  firestore,
  caller,
  authz,
  nowIso,
  mode,
  targetScope = 'TASK',
  projectId,
  taskIds = [],
  taskOrderConfig = [],
  projectRuleSet = null,
  taskRuleSet = null,
  projectRuleTemplateId = '',
  taskRuleTemplateId = '',
  manualCandidateUids = [],
  selectAllEligible = false,
  excludedCandidateUids = [],
  manualFilters = null,
  restrictToCandidateUids = [],
  controls = {},
  deadline = '',
  adminNotes = '',
  automationRuleId = '',
  batchChunkSize = 50,
  asyncQueue = false,
}) {
  const scope = ASSIGNMENT_TARGET_SCOPES.includes(String(targetScope || '').toUpperCase())
    ? String(targetScope).toUpperCase()
    : 'TASK';

  if (!projectId) {
    return { ok: false, httpStatus: 400, status: 'PROJECT_REQUIRED', message: 'Select a valid project.' };
  }
  if (!isProjectAllowedForAuth(authz, projectId)) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'FORBIDDEN_PROJECT_SCOPE',
      message: 'Your role is not authorized to manage assignments for this project.',
    };
  }

  const project = await firestore.getDoc('dataset_projects', projectId);
  if (!project) {
    return { ok: false, httpStatus: 404, status: 'PROJECT_NOT_FOUND', message: 'Selected project not found.' };
  }

  let selectedTasks = [];
  if (scope === 'TASK') {
    const allTasks = await listDocsSafe(firestore, 'dataset_tasks', 1000);
    const projectTasks = allTasks.filter((t) => t.projectId === projectId);
    selectedTasks =
      Array.isArray(taskIds) && taskIds.length > 0
        ? projectTasks.filter((t) => taskIds.includes(t.id))
        : projectTasks.filter((t) => t.status === 'ACTIVE');

    if (selectedTasks.length === 0) {
      return {
        ok: false,
        httpStatus: 400,
        status: 'TASKS_REQUIRED',
        message: 'Select at least one valid task under this project.',
      };
    }
  }

  const projRuleRes = await resolveRuleSetFromInput(firestore, {
    ruleTemplateId: projectRuleTemplateId,
    ruleSet: projectRuleSet,
  });
  if (!projRuleRes.ok) {
    return { ok: false, httpStatus: 400, status: 'INVALID_PROJECT_RULE', message: projRuleRes.error };
  }

  const taskRuleRes =
    scope === 'PROJECT'
      ? { ok: true, ruleSet: { groupCombinator: 'AND', groups: [] }, templateName: '' }
      : await resolveRuleSetFromInput(firestore, {
          ruleTemplateId: taskRuleTemplateId,
          ruleSet: taskRuleSet,
        });
  if (!taskRuleRes.ok) {
    return { ok: false, httpStatus: 400, status: 'INVALID_TASK_RULE', message: taskRuleRes.error };
  }

  // Acquire short-lived project assignment lock to guard concurrent execution races
  const lockId = `assign_lock_${projectId}`;
  const lockAcquiredAtMs = Date.parse(nowIso) || Date.now();
  const existingLock = await firestore.getDoc('assignment_locks', lockId);
  if (existingLock && existingLock.expiresAtMs && Number(existingLock.expiresAtMs) > lockAcquiredAtMs) {
    return {
      ok: false,
      httpStatus: 409,
      status: 'CONCURRENT_ASSIGNMENT_IN_PROGRESS',
      message: 'Another assignment execution is currently running for this project. Retry in a few seconds.',
    };
  }

  await firestore.setDoc('assignment_locks', lockId, {
    lockId,
    projectId,
    actorUid: caller.uid,
    acquiredAtIso: nowIso,
    expiresAtMs: lockAcquiredAtMs + 45_000,
  });

  try {
    // Reload authoritative Firestore collections AFTER acquiring lock
    const [candidates, existingAssignments, existingProjectAssignments, submissions] =
      await Promise.all([
        listDocsSafe(firestore, 'candidates', 10000),
        listDocsSafe(firestore, 'dataset_task_assignments', 10000),
        listDocsSafe(firestore, 'dataset_project_assignments', 10000),
        listDocsSafe(firestore, 'dataset_video_submissions', 5000),
      ]);

    const evaluation = evaluateAssignmentEligibility({
      mode,
      targetScope: scope,
      project,
      tasks: selectedTasks,
      candidates,
      existingAssignments,
      existingProjectAssignments,
      submissions,
      projectRuleSet: projRuleRes.ruleSet,
      taskRuleSet: taskRuleRes.ruleSet,
      manualCandidateUids,
      selectAllEligible: Boolean(selectAllEligible),
      excludedCandidateUids: Array.isArray(excludedCandidateUids) ? excludedCandidateUids : [],
      manualFilters,
      taskOrderConfig,
      controls,
    });

    if (!evaluation.ok) {
      return {
        ok: false,
        httpStatus: 400,
        status: 'INVALID_RULES',
        message: evaluation.ruleErrors[0] || 'Rule validation failed.',
        ruleErrors: evaluation.ruleErrors,
      };
    }

    // Optional UI subset selection: ONLY intersect with server-approved candidates (never expand!)
    const restrictSet =
      Array.isArray(restrictToCandidateUids) && restrictToCandidateUids.length > 0
        ? new Set(restrictToCandidateUids.map((u) => String(u || '').trim()).filter(Boolean))
        : null;

    const plannedItems =
      scope === 'PROJECT'
        ? evaluation.plannedProjectAssignments
        : evaluation.plannedPairs;

    const approvedItems = restrictSet
      ? plannedItems.filter((p) => restrictSet.has(p.candidateUid))
      : plannedItems;

    const candMap = new Map(candidates.map((c) => [String(c.uid || c.id), c]));
    const taskMap = new Map(selectedTasks.map((t) => [t.id, t]));
    const existingTaskMap = new Map(existingAssignments.map((a) => [a.id, a]));
    const existingProjectMap = new Map(existingProjectAssignments.map((a) => [a.id, a]));

    const runId = generateId('arun');
    const safeChunkSize = Math.max(1, Math.min(200, Math.floor(Number(batchChunkSize || 50))));
    const assignmentSource = automationRuleId
      ? `AUTO_RULE:${automationRuleId}`
      : `ENGINE_${mode}_${scope}`;

    // If batch exceeds chunk size or asyncQueue is requested, process first chunk immediately
    // and persist remainingItems in `assignment_runs/{runId}` for resumable chunked processing.
    const shouldChunk = Boolean(asyncQueue) || approvedItems.length > safeChunkSize;
    const firstChunk = shouldChunk ? approvedItems.slice(0, safeChunkSize) : approvedItems;
    const remainingItems = shouldChunk ? approvedItems.slice(safeChunkSize) : [];

    const { createdAssignments, skippedDuplicates, failures } = await commitAssignmentChunk({
      firestore,
      targetScope: scope,
      items: firstChunk,
      project,
      taskMap,
      candMap,
      existingTaskMap,
      existingProjectMap,
      allowReassignRejected: Boolean(controls?.allowReassignRejected),
      deadline,
      adminNotes,
      actor: caller,
      nowIso,
      assignmentSource,
      runId,
    });

    const uniqueAssignedCandidates = Array.from(new Set(createdAssignments.map((a) => a.candidateUid)));
    const requestedTarget = Number(controls?.targetCount || 0);
    const shortage =
      remainingItems.length === 0 && requestedTarget > 0
        ? Math.max(0, requestedTarget - uniqueAssignedCandidates.length)
        : 0;

    const distributionMethod = DISTRIBUTION_METHODS.some(
      (d) => d.id === String(controls?.distributionMethod || '').toUpperCase()
    )
      ? String(controls.distributionMethod).toUpperCase()
      : 'WORKLOAD_BASED';

    const status = resolveBatchRunStatus({
      remainingCount: remainingItems.length,
      assignedCount: createdAssignments.length,
      failedCount: failures.length,
      shortage,
    });

    const runRecord = {
      runId,
      mode,
      targetScope: scope,
      distributionMethod,
      projectId,
      projectName: project.name || '',
      taskIds: selectedTasks.map((t) => t.id),
      taskTitles: selectedTasks.map((t) => t.title || ''),
      automationRuleId: automationRuleId || '',
      projectRuleTemplateId: projectRuleTemplateId || '',
      projectRuleTemplateName: projRuleRes.templateName || '',
      taskRuleTemplateId: taskRuleTemplateId || '',
      taskRuleTemplateName: taskRuleRes.templateName || '',
      projectRuleSnapshot: projRuleRes.ruleSet,
      taskRuleSnapshot: taskRuleRes.ruleSet,
      controlsSnapshot: {
        targetCount: requestedTarget,
        maxCandidatesPerProject: Number(controls?.maxCandidatesPerProject || 0),
        maxCandidatesPerTask: Number(controls?.maxCandidatesPerTask || 0),
        maxActiveProjectsPerCandidate: Number(controls?.maxActiveProjectsPerCandidate || 0),
        maxActiveTasksPerCandidate: Number(controls?.maxActiveTasksPerCandidate || 0),
        priority: String(controls?.priority || 'LEAST_LOADED'),
        distributionMethod,
        allowReassignRejected: Boolean(controls?.allowReassignRejected),
      },
      deadline: String(deadline || '').trim(),
      adminNotes: String(adminNotes || '').trim().slice(0, 500),
      assignmentSource,
      totalRegistered: evaluation.summary.totalRegistered,
      eligibleCount: evaluation.summary.eligibleCount,
      totalPlannedCount: approvedItems.length,
      processedCount: firstChunk.length,
      remainingCount: remainingItems.length,
      remainingItems: remainingItems.slice(0, 2000),
      chunkSize: safeChunkSize,
      assignedCandidateUidsSample: uniqueAssignedCandidates.slice(0, 200),
      assignedCandidatesCount: uniqueAssignedCandidates.length,
      assignedAssignmentsCount: createdAssignments.length,
      skippedDuplicatesCount: skippedDuplicates.length,
      failedCount: failures.length,
      requestedTarget,
      shortage,
      failures: failures.slice(0, 100),
      status,
      actorUid: caller.uid,
      actorEmail: caller.email || '',
      actorRole: authz.role,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('assignment_runs', runId, runRecord);

    await writeAssignmentAuditLog(firestore, {
      action: `ASSIGNMENT_EXECUTE_${mode}_${scope}`,
      actor: caller,
      actorRole: authz.role,
      targetId: runId,
      projectId,
      summary: `${
        remainingItems.length > 0 ? 'Queued chunked' : 'Executed'
      } ${mode} ${scope.toLowerCase()} assignment on "${project.name}": ${
        createdAssignments.length
      }/${approvedItems.length} created across ${uniqueAssignedCandidates.length} candidate(s)${
        remainingItems.length > 0 ? ` (${remainingItems.length} queued)` : ''
      }${shortage > 0 ? ` (shortage: ${shortage})` : ''}.`,
      metadata: {
        runId,
        projectId,
        targetScope: scope,
        distributionMethod,
        taskCount: selectedTasks.length,
        totalPlannedCount: approvedItems.length,
        processedCount: firstChunk.length,
        remainingCount: remainingItems.length,
        assignedAssignmentsCount: createdAssignments.length,
        assignedCandidatesCount: uniqueAssignedCandidates.length,
        skippedDuplicatesCount: skippedDuplicates.length,
        failedCount: failures.length,
        shortage,
        status,
      },
      nowIso,
    });

    return {
      ok: true,
      httpStatus: 200,
      run: runRecord,
      createdAssignments,
      skippedDuplicates,
      failures,
      hasMoreChunks: remainingItems.length > 0,
      summary: {
        ...evaluation.summary,
        assignedCandidatesCount: uniqueAssignedCandidates.length,
        assignedAssignmentsCount: createdAssignments.length,
        skippedDuplicatesCount: skippedDuplicates.length,
        failedCount: failures.length,
        remainingCount: remainingItems.length,
        shortage,
      },
    };
  } finally {
    try {
      await firestore.deleteDoc('assignment_locks', lockId);
    } catch {
      // Ignore lock cleanup failure (auto-expires after 45s)
    }
  }
}

/**
 * Processes the next bounded chunk of an active chunked assignment batch (`assignment_runs/{runId}`).
 */
async function processNextBatchChunk({ firestore, caller, authz, runId, nowIso }) {
  const run = await firestore.getDoc('assignment_runs', runId);
  if (!run) {
    return { ok: false, httpStatus: 404, status: 'BATCH_NOT_FOUND', message: 'Assignment batch not found.' };
  }
  if (!isProjectAllowedForAuth(authz, run.projectId)) {
    return {
      ok: false,
      httpStatus: 403,
      status: 'FORBIDDEN_PROJECT_SCOPE',
      message: 'Your role is not authorized to process batches for this project.',
    };
  }
  if (!['PENDING', 'PROCESSING'].includes(String(run.status || ''))) {
    return {
      ok: false,
      httpStatus: 409,
      status: 'BATCH_NOT_PROCESSABLE',
      message: `Batch is currently "${run.status}" and cannot process chunks.`,
    };
  }

  const remainingAll = Array.isArray(run.remainingItems) ? run.remainingItems : [];
  if (remainingAll.length === 0) {
    const finalStatus = resolveBatchRunStatus({
      remainingCount: 0,
      assignedCount: Number(run.assignedAssignmentsCount || 0),
      failedCount: Number(run.failedCount || 0),
      shortage: Number(run.shortage || 0),
    });
    await firestore.patchDoc('assignment_runs', runId, {
      status: finalStatus,
      remainingCount: 0,
      updatedAtIso: nowIso,
      updatedAt: nowIso,
    });
    return { ok: true, httpStatus: 200, run: { ...run, status: finalStatus, remainingCount: 0 }, hasMoreChunks: false };
  }

  const lockId = `assign_lock_${run.projectId}`;
  const lockAcquiredAtMs = Date.parse(nowIso) || Date.now();
  const existingLock = await firestore.getDoc('assignment_locks', lockId);
  if (existingLock && existingLock.expiresAtMs && Number(existingLock.expiresAtMs) > lockAcquiredAtMs) {
    return {
      ok: false,
      httpStatus: 409,
      status: 'CONCURRENT_ASSIGNMENT_IN_PROGRESS',
      message: 'Another batch chunk is currently processing for this project. Retry shortly.',
    };
  }

  await firestore.setDoc('assignment_locks', lockId, {
    lockId,
    projectId: run.projectId,
    actorUid: caller.uid,
    acquiredAtIso: nowIso,
    expiresAtMs: lockAcquiredAtMs + 45_000,
  });

  try {
    const scope = run.targetScope === 'PROJECT' ? 'PROJECT' : 'TASK';
    const chunkSize = Math.max(1, Math.min(200, Math.floor(Number(run.chunkSize || 50))));
    const slice = remainingAll.slice(0, chunkSize);
    const nextRemaining = remainingAll.slice(chunkSize);

    const [project, allTasks, candidates, existingAssignments, existingProjectAssignments] =
      await Promise.all([
        firestore.getDoc('dataset_projects', run.projectId),
        scope === 'TASK' ? listDocsSafe(firestore, 'dataset_tasks', 1000) : Promise.resolve([]),
        listDocsSafe(firestore, 'candidates', 10000),
        scope === 'TASK' ? listDocsSafe(firestore, 'dataset_task_assignments', 10000) : Promise.resolve([]),
        scope === 'PROJECT' ? listDocsSafe(firestore, 'dataset_project_assignments', 10000) : Promise.resolve([]),
      ]);

    if (!project) {
      return { ok: false, httpStatus: 404, status: 'PROJECT_NOT_FOUND', message: 'Batch target project no longer exists.' };
    }

    const candMap = new Map(candidates.map((c) => [String(c.uid || c.id), c]));
    const taskMap = new Map(allTasks.filter((t) => t.projectId === run.projectId).map((t) => [t.id, t]));
    const existingTaskMap = new Map(existingAssignments.map((a) => [a.id, a]));
    const existingProjectMap = new Map(existingProjectAssignments.map((a) => [a.id, a]));

    const { createdAssignments, skippedDuplicates, failures } = await commitAssignmentChunk({
      firestore,
      targetScope: scope,
      items: slice,
      project,
      taskMap,
      candMap,
      existingTaskMap,
      existingProjectMap,
      allowReassignRejected: Boolean(run.controlsSnapshot?.allowReassignRejected),
      deadline: run.deadline || '',
      adminNotes: run.adminNotes || '',
      actor: caller,
      nowIso,
      assignmentSource: run.assignmentSource || `ENGINE_${run.mode}_${scope}`,
      runId,
    });

    const prevSample = Array.isArray(run.assignedCandidateUidsSample) ? run.assignedCandidateUidsSample : [];
    const mergedCandSet = new Set([...prevSample, ...createdAssignments.map((a) => a.candidateUid)]);
    const totalAssignedAssignments = Number(run.assignedAssignmentsCount || 0) + createdAssignments.length;
    const totalSkipped = Number(run.skippedDuplicatesCount || 0) + skippedDuplicates.length;
    const prevFailures = Array.isArray(run.failures) ? run.failures : [];
    const totalFailures = [...prevFailures, ...failures];
    const totalProcessed = Number(run.processedCount || 0) + slice.length;
    const totalAssignedCandidates = Math.max(
      Number(run.assignedCandidatesCount || 0),
      mergedCandSet.size
    );
    const requestedTarget = Number(run.requestedTarget || 0);
    const shortage =
      nextRemaining.length === 0 && requestedTarget > 0
        ? Math.max(0, requestedTarget - totalAssignedCandidates)
        : 0;

    const nextStatus = resolveBatchRunStatus({
      remainingCount: nextRemaining.length,
      assignedCount: totalAssignedAssignments,
      failedCount: totalFailures.length,
      shortage,
    });

    const patch = {
      processedCount: totalProcessed,
      remainingCount: nextRemaining.length,
      remainingItems: nextRemaining,
      assignedCandidateUidsSample: Array.from(mergedCandSet).slice(0, 200),
      assignedCandidatesCount: totalAssignedCandidates,
      assignedAssignmentsCount: totalAssignedAssignments,
      skippedDuplicatesCount: totalSkipped,
      failedCount: totalFailures.length,
      failures: totalFailures.slice(0, 100),
      shortage,
      status: nextStatus,
      updatedAtIso: nowIso,
      updatedAt: nowIso,
    };

    await firestore.patchDoc('assignment_runs', runId, patch);

    if (nextRemaining.length === 0) {
      await writeAssignmentAuditLog(firestore, {
        action: `ASSIGNMENT_BATCH_${nextStatus}`,
        actor: caller,
        actorRole: authz.role,
        targetId: runId,
        projectId: run.projectId,
        summary: `Batch ${runId} finished (${nextStatus}): ${totalAssignedAssignments} created, ${totalSkipped} skipped, ${totalFailures.length} failed.`,
        metadata: {
          runId,
          status: nextStatus,
          assignedAssignmentsCount: totalAssignedAssignments,
          skippedDuplicatesCount: totalSkipped,
          failedCount: totalFailures.length,
        },
        nowIso,
      });
    }

    return {
      ok: true,
      httpStatus: 200,
      run: { ...run, ...patch },
      chunkResult: {
        processed: slice.length,
        created: createdAssignments.length,
        skipped: skippedDuplicates.length,
        failed: failures.length,
      },
      hasMoreChunks: nextRemaining.length > 0,
    };
  } finally {
    try {
      await firestore.deleteDoc('assignment_locks', lockId);
    } catch {
      // ignore
    }
  }
}

export async function handleAssignmentEngineRoutes({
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
  if (!pathname.startsWith('/api/admin/assignment-engine')) {
    return null;
  }

  const authz = await resolveAssignmentAdminAuth(caller, firestore);
  if (!authz.authorized) {
    return jsonResponse(
      {
        ok: false,
        status: 'FORBIDDEN_ASSIGNMENT_ENGINE',
        message: 'Only authorized Admin, Super Admin, or scoped Project Manager personnel may access the Assignment Engine.',
      },
      403,
      request,
      env
    );
  }

  const nowIso = now.toISOString();

  // 1. GET /api/admin/assignment-engine/overview
  if (method === 'GET' && pathname === '/api/admin/assignment-engine/overview') {
    const [
      allProjects,
      allTasks,
      allAssignments,
      allProjectAssignments,
      customRules,
      allAutomationRules,
      allRuns,
      allLogs,
      candidates,
    ] = await Promise.all([
      listDocsSafe(firestore, 'dataset_projects', 500),
      listDocsSafe(firestore, 'dataset_tasks', 1000),
      listDocsSafe(firestore, 'dataset_task_assignments', 5000),
      listDocsSafe(firestore, 'dataset_project_assignments', 5000),
      listDocsSafe(firestore, 'assignment_rule_templates', 250),
      listDocsSafe(firestore, 'assignment_automation_rules', 250),
      listDocsSafe(firestore, 'assignment_runs', 200),
      listDocsSafe(firestore, 'assignment_logs', 250),
      listDocsSafe(firestore, 'candidates', 10000),
    ]);

    // Enforce project scope for Project Manager staff
    const projects = allProjects.filter((p) => isProjectAllowedForAuth(authz, p.id));
    const allowedProjectSet = new Set(projects.map((p) => p.id));
    const tasks = allTasks.filter((t) => allowedProjectSet.has(t.projectId));
    const assignments = allAssignments.filter((a) => allowedProjectSet.has(a.projectId));
    const projectAssignments = allProjectAssignments.filter((pa) => allowedProjectSet.has(pa.projectId));
    const automationRules = allAutomationRules.filter((r) => allowedProjectSet.has(r.projectId));
    const runs = allRuns.filter((r) => allowedProjectSet.has(r.projectId));
    const logs = authz.assignedProjectIds
      ? allLogs.filter((l) => !l.projectId || allowedProjectSet.has(l.projectId))
      : allLogs;

    const sortDesc = (arr) =>
      [...arr].sort((a, b) =>
        String(b.updatedAtIso || b.createdAtIso || b.createdAt || '').localeCompare(
          String(a.updatedAtIso || a.createdAtIso || a.createdAt || '')
        )
      );

    // Build accurate workforce availability KPIs across ALL assignments (global workload truth)
    const telemetryMap = buildCandidateTelemetryMap({
      assignments: allAssignments,
      projectAssignments: allProjectAssignments,
      submissions: [],
    });

    let eligibleCandidates = 0;
    let assignedCandidates = 0;
    let availableCandidates = 0;
    let workingOnOtherProjectsCount = 0;

    for (const c of candidates) {
      const uid = String(c.uid || c.id || '').trim();
      if (!uid) continue;
      const status = resolveCandidateAccountStatus(c);
      const standingOk = status !== 'Suspended' && status !== 'Rejected';
      if (standingOk) eligibleCandidates += 1;

      const t = telemetryMap.get(uid);
      const activeTasks = t ? t.activeTaskIds.size : 0;
      const activeProjects = t ? t.activeProjectIds.size : 0;
      const hasAnyAssignment = Boolean(t && (t.assignedTaskIds.size > 0 || t.projectAccessIds.size > 0));
      if (hasAnyAssignment) assignedCandidates += 1;
      if (standingOk && activeTasks === 0 && activeProjects === 0) availableCandidates += 1;
      if (activeProjects > 0) workingOnOtherProjectsCount += 1;
    }

    const activeAutoRules = automationRules.filter((r) => r.status === 'ACTIVE').length;
    const activeAssignments = assignments.filter((a) => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).length;
    const pendingAssignments = assignments.filter((a) => ['Pending', 'Assigned'].includes(a.status)).length;
    const pendingQueueBatchesCount = runs.filter((r) => ['PENDING', 'PROCESSING', 'PAUSED'].includes(r.status)).length;
    const failedAssignmentsCount = runs.reduce((acc, r) => acc + Number(r.failedCount || 0), 0);

    return jsonResponse(
      {
        ok: true,
        actorScope: {
          role: authz.role,
          scopedProjectIds: authz.assignedProjectIds || null,
        },
        kpis: {
          totalCandidates: candidates.length,
          eligibleCandidates,
          assignedCandidates,
          availableCandidates,
          workingOnOtherProjectsCount,
          totalProjects: projects.length,
          totalTasks: tasks.length,
          totalProjectAssignments: projectAssignments.filter(
            (pa) => pa.status !== 'Cancelled' && pa.status !== 'Removed'
          ).length,
          totalAssignments: assignments.length,
          activeAssignments,
          pendingAssignments,
          pendingQueueBatchesCount,
          failedAssignmentsCount,
          reusableRulesCount:
            BUILT_IN_RULE_TEMPLATES.length + customRules.filter((r) => r.active !== false).length,
          activeAutomationRules: activeAutoRules,
          totalRuns: runs.length,
        },
        projects,
        tasks,
        projectAssignments: sortDesc(projectAssignments).slice(0, 300),
        assignments: sortDesc(assignments).slice(0, 300),
        ruleTemplates: [...BUILT_IN_RULE_TEMPLATES, ...sortDesc(customRules)],
        automationRules: sortDesc(automationRules),
        runs: sortDesc(runs).slice(0, 80),
        logs: sortDesc(logs).slice(0, 120),
      },
      200,
      request,
      env
    );
  }

  // 2. GET /api/admin/assignment-engine/candidates — Scalable Server-Side Paginated & Filtered Candidate Search
  if (method === 'GET' && pathname === '/api/admin/assignment-engine/candidates') {
    const url = new URL(request.url);
    const projectId = String(url.searchParams.get('projectId') || '').trim();
    if (projectId && !isProjectAllowedForAuth(authz, projectId)) {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN_PROJECT_SCOPE',
          message: 'Your role is not authorized to inspect candidate eligibility for this project.',
        },
        403,
        request,
        env
      );
    }

    const [candidates, existingAssignments, existingProjectAssignments, submissions] =
      await Promise.all([
        listDocsSafe(firestore, 'candidates', 10000),
        listDocsSafe(firestore, 'dataset_task_assignments', 10000),
        listDocsSafe(firestore, 'dataset_project_assignments', 10000),
        listDocsSafe(firestore, 'dataset_video_submissions', 5000),
      ]);

    const result = filterAndPaginateCandidates({
      candidates,
      existingAssignments,
      existingProjectAssignments,
      submissions,
      projectId,
      taskId: String(url.searchParams.get('taskId') || '').trim(),
      targetScope: String(url.searchParams.get('targetScope') || 'TASK').trim(),
      page: Number(url.searchParams.get('page') || 1),
      pageSize: Number(url.searchParams.get('pageSize') || 25),
      filters: {
        search: url.searchParams.get('search') || '',
        countryCode: url.searchParams.get('countryCode') || '',
        state: url.searchParams.get('state') || '',
        city: url.searchParams.get('city') || '',
        deviceType: url.searchParams.get('deviceType') || '',
        language: url.searchParams.get('language') || '',
        status: url.searchParams.get('status') || '',
        kycStatus: url.searchParams.get('kycStatus') || '',
        eligibilityFilter: url.searchParams.get('eligibilityFilter') || 'all',
      },
      controls: {
        maxActiveProjectsPerCandidate: Number(url.searchParams.get('maxActiveProjectsPerCandidate') || 0),
        maxActiveTasksPerCandidate: Number(url.searchParams.get('maxActiveTasksPerCandidate') || 0),
        allowReassignRejected: url.searchParams.get('allowReassignRejected') === 'true',
      },
    });

    return jsonResponse({ ok: true, ...result }, 200, request, env);
  }

  // 3. GET /api/admin/assignment-engine/rules
  if (method === 'GET' && pathname === '/api/admin/assignment-engine/rules') {
    const customRules = await listDocsSafe(firestore, 'assignment_rule_templates', 250);
    return jsonResponse(
      {
        ok: true,
        rules: [...BUILT_IN_RULE_TEMPLATES, ...customRules],
      },
      200,
      request,
      env
    );
  }

  // 4. POST /api/admin/assignment-engine/rules — Save new reusable, project, or task rule template
  if (method === 'POST' && pathname === '/api/admin/assignment-engine/rules') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const name = String(body?.name || '').trim().slice(0, 160);
    if (name.length < 2) {
      return jsonResponse({ ok: false, status: 'INVALID_NAME', message: 'Rule template name must be at least 2 characters.' }, 400, request, env);
    }

    const scope = ['PROJECT', 'TASK'].includes(String(body?.scope || '').toUpperCase())
      ? String(body.scope).toUpperCase()
      : 'REUSABLE';
    const projectId = scope !== 'REUSABLE' ? String(body?.projectId || '').trim() : '';
    if (projectId && !isProjectAllowedForAuth(authz, projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project.' }, 403, request, env);
    }

    const ruleCheck = validateRuleSet(body?.ruleSet);
    if (!ruleCheck.valid) {
      return jsonResponse({ ok: false, status: 'INVALID_RULESET', message: ruleCheck.errors[0], errors: ruleCheck.errors }, 400, request, env);
    }

    const ruleId = generateId('rule');
    const doc = {
      id: ruleId,
      name,
      description: String(body?.description || '').trim().slice(0, 500),
      scope,
      projectId,
      taskId: scope === 'TASK' ? String(body?.taskId || '').trim() : '',
      ruleSet: ruleCheck.normalized,
      active: body?.active !== false,
      isBuiltIn: false,
      version: 1,
      createdByUid: caller.uid,
      createdByEmail: caller.email || '',
      updatedByUid: caller.uid,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('assignment_rule_templates', ruleId, doc);
    await writeAssignmentAuditLog(firestore, {
      action: 'ASSIGNMENT_RULE_CREATED',
      actor: caller,
      actorRole: authz.role,
      targetId: ruleId,
      projectId,
      summary: `Created ${doc.scope.toLowerCase()} eligibility rule "${name}".`,
      nowIso,
    });

    return jsonResponse({ ok: true, rule: doc }, 200, request, env);
  }

  // 5. PATCH /api/admin/assignment-engine/rules/:ruleId
  const patchRuleMatch = pathname.match(/^\/api\/admin\/assignment-engine\/rules\/([^/]+)$/);
  if (method === 'PATCH' && patchRuleMatch) {
    const ruleId = decodeURIComponent(patchRuleMatch[1]);
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const existing = await firestore.getDoc('assignment_rule_templates', ruleId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'RULE_NOT_FOUND', message: 'Rule template not found (built-in templates can be duplicated instead).' }, 404, request, env);
    }
    if (existing.projectId && !isProjectAllowedForAuth(authz, existing.projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project rule.' }, 403, request, env);
    }

    const patch = {
      updatedByUid: caller.uid,
      updatedAtIso: nowIso,
      updatedAt: nowIso,
      version: Number(existing.version || 1) + 1,
    };

    if (body.name !== undefined) {
      const cleanName = String(body.name || '').trim().slice(0, 160);
      if (cleanName.length < 2) {
        return jsonResponse({ ok: false, status: 'INVALID_NAME', message: 'Rule name must be at least 2 characters.' }, 400, request, env);
      }
      patch.name = cleanName;
    }
    if (body.description !== undefined) {
      patch.description = String(body.description || '').trim().slice(0, 500);
    }
    if (body.active !== undefined) {
      patch.active = Boolean(body.active);
    }
    if (body.ruleSet !== undefined) {
      const ruleCheck = validateRuleSet(body.ruleSet);
      if (!ruleCheck.valid) {
        return jsonResponse({ ok: false, status: 'INVALID_RULESET', message: ruleCheck.errors[0], errors: ruleCheck.errors }, 400, request, env);
      }
      patch.ruleSet = ruleCheck.normalized;
    }

    await firestore.patchDoc('assignment_rule_templates', ruleId, patch);
    await writeAssignmentAuditLog(firestore, {
      action: body.active === false ? 'ASSIGNMENT_RULE_DEACTIVATED' : 'ASSIGNMENT_RULE_UPDATED',
      actor: caller,
      actorRole: authz.role,
      targetId: ruleId,
      projectId: existing.projectId || '',
      summary: `Updated rule "${patch.name || existing.name}" (v${patch.version}). Historical assignments unaffected.`,
      nowIso,
    });

    return jsonResponse({ ok: true, rule: { ...existing, ...patch } }, 200, request, env);
  }

  // 6. POST /api/admin/assignment-engine/preview — Read-Only Project OR Task Eligibility Preview (NEVER mutates!)
  if (method === 'POST' && pathname === '/api/admin/assignment-engine/preview') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const mode = ASSIGNMENT_MODES.includes(body?.mode) ? body.mode : 'RULE_BASED';
    const targetScope = ASSIGNMENT_TARGET_SCOPES.includes(String(body?.targetScope || '').toUpperCase())
      ? String(body.targetScope).toUpperCase()
      : 'TASK';
    const projectId = String(body?.projectId || '').trim();
    if (!projectId) {
      return jsonResponse({ ok: false, status: 'PROJECT_REQUIRED', message: 'Select a project to preview candidate eligibility.' }, 400, request, env);
    }
    if (!isProjectAllowedForAuth(authz, projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized to preview assignments for this project.' }, 403, request, env);
    }

    const project = await firestore.getDoc('dataset_projects', projectId);
    if (!project) {
      return jsonResponse({ ok: false, status: 'PROJECT_NOT_FOUND', message: 'Selected project not found.' }, 404, request, env);
    }

    const [allTasks, candidates, existingAssignments, existingProjectAssignments, submissions] =
      await Promise.all([
        targetScope === 'TASK' ? listDocsSafe(firestore, 'dataset_tasks', 1000) : Promise.resolve([]),
        listDocsSafe(firestore, 'candidates', 10000),
        listDocsSafe(firestore, 'dataset_task_assignments', 10000),
        listDocsSafe(firestore, 'dataset_project_assignments', 10000),
        listDocsSafe(firestore, 'dataset_video_submissions', 5000),
      ]);

    const taskIds = Array.isArray(body?.taskIds) ? body.taskIds : [];
    const projectTasks = allTasks.filter((t) => t.projectId === projectId);
    const targetTasks =
      targetScope === 'PROJECT'
        ? []
        : taskIds.length > 0
          ? projectTasks.filter((t) => taskIds.includes(t.id))
          : projectTasks.filter((t) => t.status === 'ACTIVE');

    const projRuleRes = await resolveRuleSetFromInput(firestore, {
      ruleTemplateId: body?.projectRuleTemplateId,
      ruleSet: body?.projectRuleSet,
    });
    if (!projRuleRes.ok) {
      return jsonResponse({ ok: false, status: 'INVALID_PROJECT_RULE', message: projRuleRes.error }, 400, request, env);
    }
    const taskRuleRes =
      targetScope === 'PROJECT'
        ? { ok: true, ruleSet: { groupCombinator: 'AND', groups: [] } }
        : await resolveRuleSetFromInput(firestore, {
            ruleTemplateId: body?.taskRuleTemplateId,
            ruleSet: body?.taskRuleSet,
          });
    if (!taskRuleRes.ok) {
      return jsonResponse({ ok: false, status: 'INVALID_TASK_RULE', message: taskRuleRes.error }, 400, request, env);
    }

    const preview = evaluateAssignmentEligibility({
      mode,
      targetScope,
      project,
      tasks: targetTasks,
      candidates,
      existingAssignments,
      existingProjectAssignments,
      submissions,
      projectRuleSet: projRuleRes.ruleSet,
      taskRuleSet: taskRuleRes.ruleSet,
      manualCandidateUids: body?.manualCandidateUids || [],
      selectAllEligible: Boolean(body?.selectAllEligible),
      excludedCandidateUids: Array.isArray(body?.excludedCandidateUids) ? body.excludedCandidateUids : [],
      manualFilters: body?.manualFilters || null,
      taskOrderConfig: Array.isArray(body?.taskOrderConfig) ? body.taskOrderConfig : [],
      controls: body?.controls || {},
    });

    if (!preview.ok) {
      return jsonResponse(
        { ok: false, status: 'INVALID_RULES', message: preview.ruleErrors[0], ruleErrors: preview.ruleErrors },
        400,
        request,
        env
      );
    }

    // Cap serialized candidate arrays in preview response for fast mobile/desktop rendering on 10,000+ candidate sets
    const previewLimit = Math.max(25, Math.min(500, Number(body?.previewLimit || 200)));
    return jsonResponse(
      {
        ok: true,
        previewOnly: true,
        targetScope,
        project: { id: project.id, name: project.name, category: project.category, status: project.status },
        tasks: targetTasks.map((t) => ({ id: t.id, title: t.title, language: t.language, status: t.status })),
        summary: preview.summary,
        selectedCandidates: preview.selectedCandidates.slice(0, previewLimit),
        selectedCandidatesTruncated: preview.selectedCandidates.length > previewLimit,
        excludedCandidates: preview.excludedCandidates.slice(0, previewLimit),
        excludedCandidatesTruncated: preview.excludedCandidates.length > previewLimit,
      },
      200,
      request,
      env
    );
  }

  // 7. POST /api/admin/assignment-engine/execute — Server-Authoritative Re-Evaluated Atomic / Chunked Assignment
  if (method === 'POST' && pathname === '/api/admin/assignment-engine/execute') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const mode = ASSIGNMENT_MODES.includes(body?.mode) ? body.mode : 'RULE_BASED';
    const result = await executeServerAuthoritativeAssignment({
      firestore,
      caller,
      authz,
      nowIso,
      mode,
      targetScope: body?.targetScope || 'TASK',
      projectId: String(body?.projectId || '').trim(),
      taskIds: Array.isArray(body?.taskIds) ? body.taskIds : [],
      taskOrderConfig: Array.isArray(body?.taskOrderConfig) ? body.taskOrderConfig : [],
      projectRuleSet: body?.projectRuleSet || null,
      taskRuleSet: body?.taskRuleSet || null,
      projectRuleTemplateId: String(body?.projectRuleTemplateId || '').trim(),
      taskRuleTemplateId: String(body?.taskRuleTemplateId || '').trim(),
      manualCandidateUids: Array.isArray(body?.manualCandidateUids) ? body.manualCandidateUids : [],
      selectAllEligible: Boolean(body?.selectAllEligible),
      excludedCandidateUids: Array.isArray(body?.excludedCandidateUids) ? body.excludedCandidateUids : [],
      manualFilters: body?.manualFilters || null,
      restrictToCandidateUids: Array.isArray(body?.restrictToCandidateUids) ? body.restrictToCandidateUids : [],
      controls: body?.controls || {},
      deadline: String(body?.deadline || '').trim(),
      adminNotes: String(body?.adminNotes || '').trim(),
      batchChunkSize: Number(body?.batchChunkSize || 50),
      asyncQueue: Boolean(body?.asyncQueue),
    });

    return jsonResponse(result, result.httpStatus || (result.ok ? 200 : 400), request, env);
  }

  // 8. POST /api/admin/assignment-engine/batches/:runId/process-chunk
  const chunkMatch = pathname.match(/^\/api\/admin\/assignment-engine\/batches\/([^/]+)\/process-chunk$/);
  if (method === 'POST' && chunkMatch) {
    const runId = decodeURIComponent(chunkMatch[1]);
    const result = await processNextBatchChunk({ firestore, caller, authz, runId, nowIso });
    return jsonResponse(result, result.httpStatus || (result.ok ? 200 : 400), request, env);
  }

  // 9. POST /api/admin/assignment-engine/batches/:runId/control — Pause / Resume / Cancel / Retry-Failed
  const controlMatch = pathname.match(/^\/api\/admin\/assignment-engine\/batches\/([^/]+)\/control$/);
  if (method === 'POST' && controlMatch) {
    const runId = decodeURIComponent(controlMatch[1]);
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const action = String(body?.action || '').trim().toLowerCase();
    const run = await firestore.getDoc('assignment_runs', runId);
    if (!run) {
      return jsonResponse({ ok: false, status: 'BATCH_NOT_FOUND', message: 'Assignment batch not found.' }, 404, request, env);
    }
    if (!isProjectAllowedForAuth(authz, run.projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project batch.' }, 403, request, env);
    }

    if (action === 'pause') {
      if (!['PENDING', 'PROCESSING'].includes(run.status)) {
        return jsonResponse({ ok: false, status: 'INVALID_BATCH_STATE', message: `Cannot pause a batch in "${run.status}" status.` }, 409, request, env);
      }
      await firestore.patchDoc('assignment_runs', runId, { status: 'PAUSED', updatedAtIso: nowIso, updatedAt: nowIso });
      await writeAssignmentAuditLog(firestore, {
        action: 'ASSIGNMENT_BATCH_PAUSED',
        actor: caller,
        actorRole: authz.role,
        targetId: runId,
        projectId: run.projectId,
        summary: `Paused queued assignment batch ${runId} (${run.remainingCount || 0} remaining).`,
        nowIso,
      });
      return jsonResponse({ ok: true, runId, status: 'PAUSED' }, 200, request, env);
    }

    if (action === 'resume') {
      if (run.status !== 'PAUSED') {
        return jsonResponse({ ok: false, status: 'INVALID_BATCH_STATE', message: `Only PAUSED batches can be resumed (current: ${run.status}).` }, 409, request, env);
      }
      await firestore.patchDoc('assignment_runs', runId, { status: 'PROCESSING', updatedAtIso: nowIso, updatedAt: nowIso });
      await writeAssignmentAuditLog(firestore, {
        action: 'ASSIGNMENT_BATCH_RESUMED',
        actor: caller,
        actorRole: authz.role,
        targetId: runId,
        projectId: run.projectId,
        summary: `Resumed assignment batch ${runId}.`,
        nowIso,
      });
      return jsonResponse({ ok: true, runId, status: 'PROCESSING' }, 200, request, env);
    }

    if (action === 'cancel') {
      if (['COMPLETED', 'CANCELLED'].includes(run.status)) {
        return jsonResponse({ ok: false, status: 'INVALID_BATCH_STATE', message: `Batch is already "${run.status}".` }, 409, request, env);
      }
      await firestore.patchDoc('assignment_runs', runId, {
        status: 'CANCELLED',
        remainingItems: [],
        remainingCount: 0,
        updatedAtIso: nowIso,
        updatedAt: nowIso,
      });
      await writeAssignmentAuditLog(firestore, {
        action: 'ASSIGNMENT_BATCH_CANCELLED',
        actor: caller,
        actorRole: authz.role,
        targetId: runId,
        projectId: run.projectId,
        summary: `Cancelled assignment batch ${runId}; already-created assignments preserved.`,
        nowIso,
      });
      return jsonResponse({ ok: true, runId, status: 'CANCELLED' }, 200, request, env);
    }

    if (action === 'retry-failed') {
      const failedItems = Array.isArray(run.failures) ? run.failures : [];
      if (failedItems.length === 0) {
        return jsonResponse({ ok: false, status: 'NO_FAILED_ITEMS', message: 'This batch has no failed items to retry.' }, 400, request, env);
      }
      const retryQueue = failedItems
        .map((f) => ({
          candidateUid: String(f.candidateUid || '').trim(),
          ...(f.taskId ? { taskId: String(f.taskId).trim() } : {}),
          projectId: run.projectId,
        }))
        .filter((f) => f.candidateUid);

      const existingRemaining = Array.isArray(run.remainingItems) ? run.remainingItems : [];
      const mergedQueue = [...existingRemaining, ...retryQueue];
      await firestore.patchDoc('assignment_runs', runId, {
        status: 'PROCESSING',
        remainingItems: mergedQueue,
        remainingCount: mergedQueue.length,
        failures: [],
        failedCount: 0,
        updatedAtIso: nowIso,
        updatedAt: nowIso,
      });
      await writeAssignmentAuditLog(firestore, {
        action: 'ASSIGNMENT_BATCH_RETRY_FAILED',
        actor: caller,
        actorRole: authz.role,
        targetId: runId,
        projectId: run.projectId,
        summary: `Queued ${retryQueue.length} failed item(s) for retry in batch ${runId}.`,
        nowIso,
      });
      const processed = await processNextBatchChunk({ firestore, caller, authz, runId, nowIso });
      return jsonResponse(processed, processed.httpStatus || (processed.ok ? 200 : 400), request, env);
    }

    return jsonResponse({ ok: false, status: 'INVALID_ACTION', message: `Unsupported batch control action "${action}".` }, 400, request, env);
  }

  // 10. POST /api/admin/assignment-engine/automation — Create / Update Automatic Assignment Rule
  if (method === 'POST' && pathname === '/api/admin/assignment-engine/automation') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const name = String(body?.name || '').trim().slice(0, 160);
    const projectId = String(body?.projectId || '').trim();
    const targetScope = ASSIGNMENT_TARGET_SCOPES.includes(String(body?.targetScope || '').toUpperCase())
      ? String(body.targetScope).toUpperCase()
      : 'TASK';
    const taskIds = Array.isArray(body?.taskIds) ? body.taskIds.filter(Boolean) : [];
    if (name.length < 2) {
      return jsonResponse({ ok: false, status: 'INVALID_NAME', message: 'Automation rule name is required.' }, 400, request, env);
    }
    if (!projectId || (targetScope === 'TASK' && taskIds.length === 0)) {
      return jsonResponse(
        {
          ok: false,
          status: 'PROJECT_AND_TASKS_REQUIRED',
          message:
            targetScope === 'PROJECT'
              ? 'Select a project for this automatic project assignment rule.'
              : 'Select a project and at least one task.',
        },
        400,
        request,
        env
      );
    }
    if (!isProjectAllowedForAuth(authz, projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project.' }, 403, request, env);
    }

    const projRuleCheck = validateRuleSet(body?.projectRuleSet);
    const taskRuleCheck = validateRuleSet(targetScope === 'PROJECT' ? null : body?.taskRuleSet);
    const allErrors = [...projRuleCheck.errors, ...taskRuleCheck.errors];
    if (allErrors.length > 0) {
      return jsonResponse({ ok: false, status: 'INVALID_RULESET', message: allErrors[0], errors: allErrors }, 400, request, env);
    }

    const project = await firestore.getDoc('dataset_projects', projectId);
    if (!project) {
      return jsonResponse({ ok: false, status: 'PROJECT_NOT_FOUND', message: 'Selected project not found.' }, 404, request, env);
    }

    const autoId = String(body?.id || '').trim() || generateId('auto');
    const existing = body?.id ? await firestore.getDoc('assignment_automation_rules', autoId) : null;
    const status = ['ACTIVE', 'PAUSED', 'DISABLED'].includes(body?.status) ? body.status : 'ACTIVE';

    const autoDoc = {
      id: autoId,
      name,
      targetScope,
      projectId,
      projectName: project.name || '',
      taskIds: targetScope === 'PROJECT' ? [] : taskIds,
      taskOrderConfig: Array.isArray(body?.taskOrderConfig) ? body.taskOrderConfig : [],
      projectRuleTemplateId: String(body?.projectRuleTemplateId || '').trim(),
      taskRuleTemplateId: String(body?.taskRuleTemplateId || '').trim(),
      projectRuleSet: projRuleCheck.normalized,
      taskRuleSet: taskRuleCheck.normalized,
      controls: {
        targetCount: Math.max(0, Math.floor(Number(body?.controls?.targetCount || 0))),
        maxCandidatesPerProject: Math.max(0, Math.floor(Number(body?.controls?.maxCandidatesPerProject || 0))),
        maxCandidatesPerTask: Math.max(0, Math.floor(Number(body?.controls?.maxCandidatesPerTask || 0))),
        maxActiveProjectsPerCandidate: Math.max(0, Math.floor(Number(body?.controls?.maxActiveProjectsPerCandidate || 0))),
        maxActiveTasksPerCandidate: Math.max(0, Math.floor(Number(body?.controls?.maxActiveTasksPerCandidate || 0))),
        priority: String(body?.controls?.priority || 'LEAST_LOADED'),
        distributionMethod: String(body?.controls?.distributionMethod || 'WORKLOAD_BASED'),
        allowReassignRejected: Boolean(body?.controls?.allowReassignRejected),
      },
      deadline: String(body?.deadline || '').trim(),
      adminNotes: String(body?.adminNotes || '').trim().slice(0, 500),
      status,
      lastRunAtIso: existing?.lastRunAtIso || '',
      lastRunSummary: existing?.lastRunSummary || null,
      createdByUid: existing?.createdByUid || caller.uid,
      createdByEmail: existing?.createdByEmail || caller.email || '',
      updatedByUid: caller.uid,
      createdAtIso: existing?.createdAtIso || nowIso,
      updatedAtIso: nowIso,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('assignment_automation_rules', autoId, autoDoc);
    await writeAssignmentAuditLog(firestore, {
      action: existing ? 'AUTO_ASSIGNMENT_RULE_UPDATED' : 'AUTO_ASSIGNMENT_RULE_CREATED',
      actor: caller,
      actorRole: authz.role,
      targetId: autoId,
      projectId,
      summary: `${existing ? 'Updated' : 'Created'} automatic ${targetScope.toLowerCase()} assignment rule "${name}" (${status}) for "${project.name}".`,
      nowIso,
    });

    return jsonResponse({ ok: true, automationRule: autoDoc }, 200, request, env);
  }

  // 11. POST /api/admin/assignment-engine/automation/:autoId/toggle
  const toggleAutoMatch = pathname.match(/^\/api\/admin\/assignment-engine\/automation\/([^/]+)\/toggle$/);
  if (method === 'POST' && toggleAutoMatch) {
    const autoId = decodeURIComponent(toggleAutoMatch[1]);
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const existing = await firestore.getDoc('assignment_automation_rules', autoId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'AUTO_RULE_NOT_FOUND', message: 'Automatic assignment rule not found.' }, 404, request, env);
    }
    if (!isProjectAllowedForAuth(authz, existing.projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project.' }, 403, request, env);
    }

    const nextStatus = ['ACTIVE', 'PAUSED', 'DISABLED'].includes(body?.status)
      ? body.status
      : existing.status === 'ACTIVE'
        ? 'PAUSED'
        : 'ACTIVE';

    await firestore.patchDoc('assignment_automation_rules', autoId, {
      status: nextStatus,
      updatedByUid: caller.uid,
      updatedAtIso: nowIso,
      updatedAt: nowIso,
    });
    await writeAssignmentAuditLog(firestore, {
      action: `AUTO_ASSIGNMENT_RULE_${nextStatus}`,
      actor: caller,
      actorRole: authz.role,
      targetId: autoId,
      projectId: existing.projectId,
      summary: `Changed automatic assignment rule "${existing.name}" to ${nextStatus}.`,
      nowIso,
    });

    return jsonResponse({ ok: true, autoId, status: nextStatus }, 200, request, env);
  }

  // 12. POST /api/admin/assignment-engine/automation/:autoId/run
  const runAutoMatch = pathname.match(/^\/api\/admin\/assignment-engine\/automation\/([^/]+)\/run$/);
  if (method === 'POST' && runAutoMatch) {
    const autoId = decodeURIComponent(runAutoMatch[1]);
    const rule = await firestore.getDoc('assignment_automation_rules', autoId);
    if (!rule) {
      return jsonResponse({ ok: false, status: 'AUTO_RULE_NOT_FOUND', message: 'Automatic assignment rule not found.' }, 404, request, env);
    }
    if (!isProjectAllowedForAuth(authz, rule.projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project.' }, 403, request, env);
    }
    if (rule.status !== 'ACTIVE') {
      return jsonResponse(
        {
          ok: false,
          status: 'AUTO_RULE_NOT_ACTIVE',
          message: `Automatic assignment rule "${rule.name}" is ${rule.status}. Resume it before running.`,
        },
        409,
        request,
        env
      );
    }

    const result = await executeServerAuthoritativeAssignment({
      firestore,
      caller,
      authz,
      nowIso,
      mode: 'AUTOMATIC',
      targetScope: rule.targetScope || 'TASK',
      projectId: rule.projectId,
      taskIds: rule.taskIds || [],
      taskOrderConfig: rule.taskOrderConfig || [],
      projectRuleSet: rule.projectRuleSet || null,
      taskRuleSet: rule.taskRuleSet || null,
      projectRuleTemplateId: rule.projectRuleTemplateId || '',
      taskRuleTemplateId: rule.taskRuleTemplateId || '',
      controls: rule.controls || {},
      deadline: rule.deadline || '',
      adminNotes: rule.adminNotes || '',
      automationRuleId: autoId,
    });

    if (result.ok) {
      await firestore.patchDoc('assignment_automation_rules', autoId, {
        lastRunAtIso: nowIso,
        lastRunSummary: {
          runId: result.run.runId,
          assignedCandidatesCount: result.run.assignedCandidatesCount,
          assignedAssignmentsCount: result.run.assignedAssignmentsCount,
          shortage: result.run.shortage,
          status: result.run.status,
        },
        updatedAtIso: nowIso,
        updatedAt: nowIso,
      });
    }

    return jsonResponse(result, result.httpStatus || (result.ok ? 200 : 400), request, env);
  }

  // 13. POST /api/admin/assignment-engine/project-assignments/:assignmentId/manage
  const manageProjMatch = pathname.match(
    /^\/api\/admin\/assignment-engine\/project-assignments\/([^/]+)\/manage$/
  );
  if (method === 'POST' && manageProjMatch) {
    const assignmentId = decodeURIComponent(manageProjMatch[1]);
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const action = String(body?.action || '').trim().toLowerCase();
    const reason = String(body?.reason || '').trim().slice(0, 500);
    const existing = await firestore.getDoc('dataset_project_assignments', assignmentId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'PROJECT_ASSIGNMENT_NOT_FOUND', message: 'Project assignment not found.' }, 404, request, env);
    }
    if (!isProjectAllowedForAuth(authz, existing.projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project.' }, 403, request, env);
    }

    if (action === 'pause' || action === 'resume') {
      const nextStatus = action === 'pause' ? 'Paused' : 'Assigned';
      await firestore.patchDoc('dataset_project_assignments', assignmentId, {
        status: nextStatus,
        updatedByUid: caller.uid,
        updatedAt: nowIso,
      });
      await writeAssignmentAuditLog(firestore, {
        action: action === 'pause' ? 'PROJECT_ASSIGNMENT_PAUSED' : 'PROJECT_ASSIGNMENT_RESUMED',
        actor: caller,
        actorRole: authz.role,
        targetId: assignmentId,
        projectId: existing.projectId,
        summary: `${action === 'pause' ? 'Paused' : 'Resumed'} project access for ${existing.candidateName} on "${existing.projectName}".`,
        metadata: { previousStatus: existing.status, newStatus: nextStatus, reason },
        nowIso,
      });
      return jsonResponse({ ok: true, assignmentId, status: nextStatus }, 200, request, env);
    }

    if (action === 'cancel') {
      await firestore.deleteDoc('dataset_project_assignments', assignmentId);
      await writeAssignmentAuditLog(firestore, {
        action: 'PROJECT_ASSIGNMENT_CANCELLED',
        actor: caller,
        actorRole: authz.role,
        targetId: assignmentId,
        projectId: existing.projectId,
        summary: `Removed project access for ${existing.candidateName} on "${existing.projectName}".`,
        metadata: { candidateUid: existing.candidateUid, projectId: existing.projectId, reason },
        nowIso,
      });
      return jsonResponse({ ok: true, cancelled: true, assignmentId }, 200, request, env);
    }

    return jsonResponse({ ok: false, status: 'INVALID_ACTION', message: `Unsupported project assignment action "${action}".` }, 400, request, env);
  }

  // 14. POST /api/admin/assignment-engine/assignments/:assignmentId/manage — Pause / Resume / Cancel / Reassign
  const manageMatch = pathname.match(/^\/api\/admin\/assignment-engine\/assignments\/([^/]+)\/manage$/);
  if (method === 'POST' && manageMatch) {
    const assignmentId = decodeURIComponent(manageMatch[1]);
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const action = String(body?.action || '').trim().toLowerCase();
    const reason = String(body?.reason || '').trim().slice(0, 500);
    const existing = await firestore.getDoc('dataset_task_assignments', assignmentId);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'ASSIGNMENT_NOT_FOUND', message: 'Task assignment not found.' }, 404, request, env);
    }
    if (!isProjectAllowedForAuth(authz, existing.projectId)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_PROJECT_SCOPE', message: 'Not authorized for this project.' }, 403, request, env);
    }

    if (action === 'pause' || action === 'resume') {
      if (['Completed', 'Submitted'].includes(existing.status)) {
        return jsonResponse(
          { ok: false, status: 'ASSIGNMENT_LOCKED', message: `Cannot ${action} an assignment in "${existing.status}" status.` },
          409,
          request,
          env
        );
      }
      const nextStatus = action === 'pause' ? 'Pending' : 'Assigned';
      await firestore.patchDoc('dataset_task_assignments', assignmentId, {
        status: nextStatus,
        adminNotes: reason || existing.adminNotes || '',
        updatedByUid: caller.uid,
        updatedAt: nowIso,
      });
      await writeAssignmentAuditLog(firestore, {
        action: action === 'pause' ? 'ASSIGNMENT_PAUSED' : 'ASSIGNMENT_RESUMED',
        actor: caller,
        actorRole: authz.role,
        targetId: assignmentId,
        projectId: existing.projectId,
        summary: `${action === 'pause' ? 'Paused' : 'Resumed'} assignment for ${existing.candidateName} on "${existing.taskTitle}".`,
        metadata: { previousStatus: existing.status, newStatus: nextStatus, reason },
        nowIso,
      });
      return jsonResponse({ ok: true, assignmentId, status: nextStatus }, 200, request, env);
    }

    if (action === 'cancel') {
      if (['Completed', 'Submitted'].includes(existing.status)) {
        return jsonResponse(
          { ok: false, status: 'CANNOT_CANCEL_SUBMITTED', message: `Cannot cancel a "${existing.status}" assignment.` },
          409,
          request,
          env
        );
      }
      await firestore.deleteDoc('dataset_task_assignments', assignmentId);
      await writeAssignmentAuditLog(firestore, {
        action: 'ASSIGNMENT_CANCELLED',
        actor: caller,
        actorRole: authz.role,
        targetId: assignmentId,
        projectId: existing.projectId,
        summary: `Cancelled assignment for ${existing.candidateName} on "${existing.taskTitle}".`,
        metadata: { candidateUid: existing.candidateUid, taskId: existing.taskId, reason },
        nowIso,
      });
      return jsonResponse({ ok: true, cancelled: true, assignmentId }, 200, request, env);
    }

    if (action === 'reassign') {
      const newCandidateUid = String(body?.newCandidateUid || '').trim();
      if (!newCandidateUid) {
        return jsonResponse({ ok: false, status: 'CANDIDATE_REQUIRED', message: 'Select a replacement candidate.' }, 400, request, env);
      }
      if (newCandidateUid === existing.candidateUid) {
        return jsonResponse({ ok: false, status: 'SAME_CANDIDATE', message: 'Replacement candidate must be different from the current candidate.' }, 400, request, env);
      }
      if (['Completed', 'Submitted'].includes(existing.status)) {
        return jsonResponse(
          { ok: false, status: 'CANNOT_REASSIGN_LOCKED', message: `Cannot reassign a "${existing.status}" assignment.` },
          409,
          request,
          env
        );
      }

      const [project, task, newCand] = await Promise.all([
        firestore.getDoc('dataset_projects', existing.projectId),
        firestore.getDoc('dataset_tasks', existing.taskId),
        firestore.getDoc('candidates', newCandidateUid),
      ]);
      if (!project || !task || !newCand) {
        return jsonResponse({ ok: false, status: 'REASSIGN_TARGET_MISSING', message: 'Project, task, or replacement candidate not found.' }, 404, request, env);
      }
      if (['Suspended', 'Rejected'].includes(String(newCand.status || ''))) {
        return jsonResponse({ ok: false, status: 'CANDIDATE_INELIGIBLE', message: `Replacement candidate status is "${newCand.status}".` }, 409, request, env);
      }

      const newAssignmentId = `${existing.taskId}_${newCandidateUid}`;
      const dup = await firestore.getDoc('dataset_task_assignments', newAssignmentId);
      if (dup) {
        return jsonResponse(
          { ok: false, status: 'DUPLICATE_ASSIGNMENT', message: 'Replacement candidate is already assigned to this task.' },
          409,
          request,
          env
        );
      }

      const newDoc = buildSanitizedAssignmentDoc({
        project,
        task,
        candidate: newCand,
        deadline: existing.deadline || '',
        adminNotes: reason || existing.adminNotes || '',
        actor: caller,
        nowIso,
        assignmentSource: 'ENGINE_REASSIGN',
      });

      await firestore.commitWrites([
        { type: 'create', collection: 'dataset_task_assignments', docId: newAssignmentId, data: newDoc },
      ]);
      await firestore.deleteDoc('dataset_task_assignments', assignmentId);

      await writeAssignmentAuditLog(firestore, {
        action: 'ASSIGNMENT_REASSIGNED',
        actor: caller,
        actorRole: authz.role,
        targetId: newAssignmentId,
        projectId: existing.projectId,
        summary: `Reassigned "${existing.taskTitle}" from ${existing.candidateName} to ${newDoc.candidateName}.`,
        metadata: {
          previousAssignmentId: assignmentId,
          previousCandidateUid: existing.candidateUid,
          newAssignmentId,
          newCandidateUid,
          reason,
        },
        nowIso,
      });

      return jsonResponse({ ok: true, previousAssignmentId: assignmentId, newAssignmentId }, 200, request, env);
    }

    return jsonResponse({ ok: false, status: 'INVALID_ACTION', message: `Unsupported management action "${action}".` }, 400, request, env);
  }

  return jsonResponse({ ok: false, status: 'NOT_FOUND', message: `Unsupported assignment-engine route: ${method} ${pathname}` }, 404, request, env);
}
