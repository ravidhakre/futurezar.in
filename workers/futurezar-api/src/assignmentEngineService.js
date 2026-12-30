/**
 * FutureZar — Candidate Assignment & Eligibility Engine (Cloudflare Worker Backend)
 *
 * Routes mounted under `/api/admin/assignment-engine/*`:
 *   GET  /api/admin/assignment-engine/overview
 *   GET  /api/admin/assignment-engine/rules
 *   POST /api/admin/assignment-engine/rules
 *   PATCH /api/admin/assignment-engine/rules/:ruleId
 *   POST /api/admin/assignment-engine/preview
 *   POST /api/admin/assignment-engine/execute
 *   POST /api/admin/assignment-engine/automation
 *   POST /api/admin/assignment-engine/automation/:autoId/toggle
 *   POST /api/admin/assignment-engine/automation/:autoId/run
 *   POST /api/admin/assignment-engine/assignments/:assignmentId/manage
 *
 * Security Invariants:
 * 1. Strictly Admin / Super Admin / explicitly authorized staff ONLY (HR, Finance, Support,
 *    Quality Analyst, Candidate, Vendor, Corporate are strictly 403 FORBIDDEN).
 * 2. NEVER trusts client-provided eligibility previews or flags — always re-evaluates
 *    candidate profile data, rules, capacity caps, and duplicate assignments server-side.
 * 3. Uses deterministic assignment IDs (`${taskId}_${candidateUid}`) + concurrency lock
 *    (`assignment_locks/{projectId}`) to prevent duplicate writes & race conditions.
 * 4. Writes sanitized candidate-safe payloads (never exposes client owner details to candidates)
 *    and immutable `assignment_runs` + `assignment_logs` audit records.
 */

import {
  ASSIGNMENT_MODES,
  BUILT_IN_RULE_TEMPLATES,
  evaluateAssignmentEligibility,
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
  if (!caller?.uid) return { authorized: false, role: '' };
  const tokenRole = normalizeRole(caller.role);

  if (tokenRole === 'super_admin' || tokenRole === 'admin' || tokenRole === 'management') {
    return { authorized: true, role: tokenRole };
  }

  // Strictly reject non-admin portals
  if (['candidate', 'vendor', 'corporate', 'hr', 'finance_executive', 'support_executive', 'quality_analyst'].includes(tokenRole)) {
    return { authorized: false, role: tokenRole };
  }

  // Check Firestore staff_profiles for explicit project/task assignment permission
  try {
    const staffDoc = await firestore.getDoc('staff_profiles', caller.uid);
    if (!staffDoc) return { authorized: false, role: tokenRole };
    const status = String(staffDoc.status || '').toUpperCase();
    const staffRole = normalizeRole(staffDoc.staffRole || staffDoc.role);
    if (status !== 'ACTIVE') return { authorized: false, role: staffRole };
    if (staffRole === 'super_admin' || staffRole === 'admin' || staffRole === 'management') {
      return { authorized: true, role: staffRole };
    }
    const perms = Array.isArray(staffDoc.permissions) ? staffDoc.permissions : [];
    if (perms.includes('assignment.manage') || perms.includes('dataset_tasks.create')) {
      return { authorized: true, role: staffRole };
    }
  } catch {
    return { authorized: false, role: tokenRole };
  }

  return { authorized: false, role: tokenRole };
}

function resolveOwnershipType(record) {
  const raw = String(record?.ownershipType || '').trim().toUpperCase();
  return raw === 'FUTUREZAR_OWNED_DATASET' ? 'FUTUREZAR_OWNED_DATASET' : 'CLIENT_PROJECT';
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
          (Number(task.requiredDurationMinutes || task.expectedDurationMinutes || 0) * 60) ||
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

async function listDocsSafe(firestore, collectionName, limitCount = 500) {
  try {
    const res = await firestore.listDocs(collectionName, limitCount);
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

async function writeAssignmentAuditLog(firestore, { action, actor, actorRole, targetId, summary, metadata = {}, nowIso }) {
  const logId = generateId('alog');
  await firestore.setDoc('assignment_logs', logId, {
    logId,
    action,
    targetId: String(targetId || ''),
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
    return { ok: true, ruleSet: doc.ruleSet || { groupCombinator: 'AND', groups: [] }, templateName: doc.name };
  }
  return { ok: true, ruleSet: ruleSet || { groupCombinator: 'AND', groups: [] }, templateName: '' };
}

/**
 * Shared atomic server-side execution helper used by both `/execute` and `/automation/:id/run`.
 */
async function executeServerAuthoritativeAssignment({
  firestore,
  caller,
  actorRole,
  nowIso,
  mode,
  projectId,
  taskIds = [],
  projectRuleSet = null,
  taskRuleSet = null,
  projectRuleTemplateId = '',
  taskRuleTemplateId = '',
  manualCandidateUids = [],
  restrictToCandidateUids = [],
  controls = {},
  deadline = '',
  adminNotes = '',
  automationRuleId = '',
}) {
  if (!projectId) {
    return { ok: false, httpStatus: 400, status: 'PROJECT_REQUIRED', message: 'Select a valid project.' };
  }

  const project = await firestore.getDoc('dataset_projects', projectId);
  if (!project) {
    return { ok: false, httpStatus: 404, status: 'PROJECT_NOT_FOUND', message: 'Selected project not found.' };
  }

  const allTasks = await listDocsSafe(firestore, 'dataset_tasks', 500);
  const projectTasks = allTasks.filter((t) => t.projectId === projectId);
  const selectedTasks =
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

  const projRuleRes = await resolveRuleSetFromInput(firestore, {
    ruleTemplateId: projectRuleTemplateId,
    ruleSet: projectRuleSet,
  });
  if (!projRuleRes.ok) {
    return { ok: false, httpStatus: 400, status: 'INVALID_PROJECT_RULE', message: projRuleRes.error };
  }

  const taskRuleRes = await resolveRuleSetFromInput(firestore, {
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
    const [candidates, existingAssignments, submissions] = await Promise.all([
      listDocsSafe(firestore, 'candidates', 2000),
      listDocsSafe(firestore, 'dataset_task_assignments', 2000),
      listDocsSafe(firestore, 'dataset_video_submissions', 2000),
    ]);

    const evaluation = evaluateAssignmentEligibility({
      mode,
      project,
      tasks: selectedTasks,
      candidates,
      existingAssignments,
      submissions,
      projectRuleSet: projRuleRes.ruleSet,
      taskRuleSet: taskRuleRes.ruleSet,
      manualCandidateUids,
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

    const approvedPairs = restrictSet
      ? evaluation.plannedPairs.filter((p) => restrictSet.has(p.candidateUid))
      : evaluation.plannedPairs;

    const candMap = new Map(candidates.map((c) => [String(c.uid || c.id), c]));
    const taskMap = new Map(selectedTasks.map((t) => [t.id, t]));
    const existingAssignMap = new Map(existingAssignments.map((a) => [a.id, a]));

    const runId = generateId('arun');
    const createdAssignments = [];
    const skippedDuplicates = [];
    const failures = [];

    // Commit in safe batches (max 25 writes per commit) with duplicate verification
    const pendingWrites = [];
    for (const pair of approvedPairs) {
      const assignmentId = `${pair.taskId}_${pair.candidateUid}`;
      const existing = existingAssignMap.get(assignmentId);
      const allowReassignRejected = Boolean(controls?.allowReassignRejected);

      if (existing && !(allowReassignRejected && existing.status === 'Rejected')) {
        skippedDuplicates.push({
          assignmentId,
          candidateUid: pair.candidateUid,
          taskId: pair.taskId,
          reason: 'Duplicate assignment already exists',
        });
        continue;
      }

      const candidate = candMap.get(pair.candidateUid);
      const task = taskMap.get(pair.taskId);
      if (!candidate || !task) {
        failures.push({
          assignmentId,
          candidateUid: pair.candidateUid,
          taskId: pair.taskId,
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
        actor: caller,
        nowIso,
        assignmentSource: automationRuleId ? `AUTO_RULE:${automationRuleId}` : `ENGINE_${mode}`,
        runId,
      });

      pendingWrites.push({
        type: existing ? 'patch' : 'create',
        collection: 'dataset_task_assignments',
        docId: assignmentId,
        data: docPayload,
        pair,
      });
    }

    const BATCH_SIZE = 25;
    for (let i = 0; i < pendingWrites.length; i += BATCH_SIZE) {
      const slice = pendingWrites.slice(i, i + BATCH_SIZE);
      try {
        await firestore.commitWrites(
          slice.map(({ type, collection, docId, data }) => ({ type, collection, docId, data }))
        );
        for (const item of slice) {
          createdAssignments.push({
            assignmentId: item.docId,
            candidateUid: item.pair.candidateUid,
            taskId: item.pair.taskId,
          });
        }
      } catch {
        // If batch conflicts due to a concurrent write on one doc, commit individually so clean docs succeed & duplicates are skipped safely
        for (const item of slice) {
          try {
            await firestore.commitWrites([
              { type: item.type, collection: item.collection, docId: item.docId, data: item.data },
            ]);
            createdAssignments.push({
              assignmentId: item.docId,
              candidateUid: item.pair.candidateUid,
              taskId: item.pair.taskId,
            });
          } catch (singleErr) {
            failures.push({
              assignmentId: item.docId,
              candidateUid: item.pair.candidateUid,
              taskId: item.pair.taskId,
              reason: singleErr?.message || 'Concurrent conflict or write rejected',
            });
          }
        }
      }
    }

    const uniqueAssignedCandidates = new Set(createdAssignments.map((a) => a.candidateUid)).size;
    const requestedTarget = Number(controls?.targetCount || 0);
    const shortage = requestedTarget > 0 ? Math.max(0, requestedTarget - uniqueAssignedCandidates) : 0;

    const runRecord = {
      runId,
      mode,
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
      },
      totalRegistered: evaluation.summary.totalRegistered,
      eligibleCount: evaluation.summary.eligibleCount,
      assignedCandidatesCount: uniqueAssignedCandidates,
      assignedAssignmentsCount: createdAssignments.length,
      skippedDuplicatesCount: skippedDuplicates.length,
      failedCount: failures.length,
      requestedTarget,
      shortage,
      failures: failures.slice(0, 50),
      status: failures.length > 0 && createdAssignments.length === 0 ? 'FAILED' : shortage > 0 ? 'PARTIAL_SHORTAGE' : 'COMPLETED',
      actorUid: caller.uid,
      actorEmail: caller.email || '',
      actorRole,
      createdAtIso: nowIso,
      createdAt: nowIso,
    };

    await firestore.setDoc('assignment_runs', runId, runRecord);

    await writeAssignmentAuditLog(firestore, {
      action: `ASSIGNMENT_EXECUTE_${mode}`,
      actor: caller,
      actorRole,
      targetId: runId,
      summary: `Executed ${mode} assignment on "${project.name}": ${createdAssignments.length} assignment(s) across ${uniqueAssignedCandidates} candidate(s)${
        shortage > 0 ? ` (shortage: ${shortage})` : ''
      }.`,
      metadata: {
        runId,
        projectId,
        taskCount: selectedTasks.length,
        assignedAssignmentsCount: createdAssignments.length,
        assignedCandidatesCount: uniqueAssignedCandidates,
        skippedDuplicatesCount: skippedDuplicates.length,
        failedCount: failures.length,
        shortage,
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
      summary: {
        ...evaluation.summary,
        assignedCandidatesCount: uniqueAssignedCandidates,
        assignedAssignmentsCount: createdAssignments.length,
        skippedDuplicatesCount: skippedDuplicates.length,
        failedCount: failures.length,
        shortage,
      },
    };
  } finally {
    // Release lock cleanly
    try {
      await firestore.deleteDoc('assignment_locks', lockId);
    } catch {
      // Ignore lock cleanup failure (auto-expires after 45s)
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
        message: 'Only authorized Admin or Super Admin personnel may access the Candidate Assignment & Eligibility Engine.',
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
      projects,
      tasks,
      assignments,
      customRules,
      automationRules,
      runs,
      logs,
      candidates,
    ] = await Promise.all([
      listDocsSafe(firestore, 'dataset_projects', 250),
      listDocsSafe(firestore, 'dataset_tasks', 500),
      listDocsSafe(firestore, 'dataset_task_assignments', 1000),
      listDocsSafe(firestore, 'assignment_rule_templates', 200),
      listDocsSafe(firestore, 'assignment_automation_rules', 200),
      listDocsSafe(firestore, 'assignment_runs', 100),
      listDocsSafe(firestore, 'assignment_logs', 150),
      listDocsSafe(firestore, 'candidates', 2000),
    ]);

    const sortDesc = (arr) =>
      [...arr].sort((a, b) => String(b.createdAtIso || b.createdAt || '').localeCompare(String(a.createdAtIso || a.createdAt || '')));

    const activeAutoRules = automationRules.filter((r) => r.status === 'ACTIVE').length;
    const activeAssignments = assignments.filter((a) =>
      ['Pending', 'Assigned', 'In Progress', 'Revision Requested'].includes(a.status)
    ).length;

    return jsonResponse(
      {
        ok: true,
        kpis: {
          totalCandidates: candidates.length,
          totalProjects: projects.length,
          totalTasks: tasks.length,
          totalAssignments: assignments.length,
          activeAssignments,
          reusableRulesCount: BUILT_IN_RULE_TEMPLATES.length + customRules.filter((r) => r.active !== false).length,
          activeAutomationRules: activeAutoRules,
          totalRuns: runs.length,
        },
        projects,
        tasks,
        assignments: sortDesc(assignments).slice(0, 300),
        ruleTemplates: [...BUILT_IN_RULE_TEMPLATES, ...sortDesc(customRules)],
        automationRules: sortDesc(automationRules),
        runs: sortDesc(runs).slice(0, 50),
        logs: sortDesc(logs).slice(0, 100),
      },
      200,
      request,
      env
    );
  }

  // 2. GET /api/admin/assignment-engine/rules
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

  // 3. POST /api/admin/assignment-engine/rules — Save new reusable or project-specific rule template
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

    const ruleCheck = validateRuleSet(body?.ruleSet);
    if (!ruleCheck.valid) {
      return jsonResponse({ ok: false, status: 'INVALID_RULESET', message: ruleCheck.errors[0], errors: ruleCheck.errors }, 400, request, env);
    }

    const ruleId = generateId('rule');
    const doc = {
      id: ruleId,
      name,
      description: String(body?.description || '').trim().slice(0, 500),
      scope: body?.scope === 'PROJECT' ? 'PROJECT' : 'REUSABLE',
      projectId: body?.scope === 'PROJECT' ? String(body?.projectId || '').trim() : '',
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
      summary: `Created ${doc.scope.toLowerCase()} eligibility rule "${name}".`,
      nowIso,
    });

    return jsonResponse({ ok: true, rule: doc }, 200, request, env);
  }

  // 4. PATCH /api/admin/assignment-engine/rules/:ruleId — Edit or Deactivate reusable rule (never mutates past runs)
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
      summary: `Updated rule "${patch.name || existing.name}" (v${patch.version}). Historical assignments unaffected.`,
      nowIso,
    });

    return jsonResponse({ ok: true, rule: { ...existing, ...patch } }, 200, request, env);
  }

  // 5. POST /api/admin/assignment-engine/preview — Read-Only Candidate Eligibility Preview (NEVER mutates!)
  if (method === 'POST' && pathname === '/api/admin/assignment-engine/preview') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const mode = ASSIGNMENT_MODES.includes(body?.mode) ? body.mode : 'RULE_BASED';
    const projectId = String(body?.projectId || '').trim();
    if (!projectId) {
      return jsonResponse({ ok: false, status: 'PROJECT_REQUIRED', message: 'Select a project to preview candidate eligibility.' }, 400, request, env);
    }

    const project = await firestore.getDoc('dataset_projects', projectId);
    if (!project) {
      return jsonResponse({ ok: false, status: 'PROJECT_NOT_FOUND', message: 'Selected project not found.' }, 404, request, env);
    }

    const [allTasks, candidates, existingAssignments, submissions] = await Promise.all([
      listDocsSafe(firestore, 'dataset_tasks', 500),
      listDocsSafe(firestore, 'candidates', 2000),
      listDocsSafe(firestore, 'dataset_task_assignments', 2000),
      listDocsSafe(firestore, 'dataset_video_submissions', 2000),
    ]);

    const taskIds = Array.isArray(body?.taskIds) ? body.taskIds : [];
    const projectTasks = allTasks.filter((t) => t.projectId === projectId);
    const targetTasks =
      taskIds.length > 0
        ? projectTasks.filter((t) => taskIds.includes(t.id))
        : projectTasks.filter((t) => t.status === 'ACTIVE');

    const projRuleRes = await resolveRuleSetFromInput(firestore, {
      ruleTemplateId: body?.projectRuleTemplateId,
      ruleSet: body?.projectRuleSet,
    });
    if (!projRuleRes.ok) {
      return jsonResponse({ ok: false, status: 'INVALID_PROJECT_RULE', message: projRuleRes.error }, 400, request, env);
    }
    const taskRuleRes = await resolveRuleSetFromInput(firestore, {
      ruleTemplateId: body?.taskRuleTemplateId,
      ruleSet: body?.taskRuleSet,
    });
    if (!taskRuleRes.ok) {
      return jsonResponse({ ok: false, status: 'INVALID_TASK_RULE', message: taskRuleRes.error }, 400, request, env);
    }

    const preview = evaluateAssignmentEligibility({
      mode,
      project,
      tasks: targetTasks,
      candidates,
      existingAssignments,
      submissions,
      projectRuleSet: projRuleRes.ruleSet,
      taskRuleSet: taskRuleRes.ruleSet,
      manualCandidateUids: body?.manualCandidateUids || [],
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

    return jsonResponse(
      {
        ok: true,
        previewOnly: true,
        project: { id: project.id, name: project.name, category: project.category, status: project.status },
        tasks: targetTasks.map((t) => ({ id: t.id, title: t.title, language: t.language, status: t.status })),
        summary: preview.summary,
        selectedCandidates: preview.selectedCandidates,
        excludedCandidates: preview.excludedCandidates,
      },
      200,
      request,
      env
    );
  }

  // 6. POST /api/admin/assignment-engine/execute — Server-Authoritative Re-Evaluated Atomic Assignment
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
      actorRole: authz.role,
      nowIso,
      mode,
      projectId: String(body?.projectId || '').trim(),
      taskIds: Array.isArray(body?.taskIds) ? body.taskIds : [],
      projectRuleSet: body?.projectRuleSet || null,
      taskRuleSet: body?.taskRuleSet || null,
      projectRuleTemplateId: String(body?.projectRuleTemplateId || '').trim(),
      taskRuleTemplateId: String(body?.taskRuleTemplateId || '').trim(),
      manualCandidateUids: Array.isArray(body?.manualCandidateUids) ? body.manualCandidateUids : [],
      restrictToCandidateUids: Array.isArray(body?.restrictToCandidateUids) ? body.restrictToCandidateUids : [],
      controls: body?.controls || {},
      deadline: String(body?.deadline || '').trim(),
      adminNotes: String(body?.adminNotes || '').trim(),
    });

    return jsonResponse(result, result.httpStatus || (result.ok ? 200 : 400), request, env);
  }

  // 7. POST /api/admin/assignment-engine/automation — Create / Update Automatic Assignment Rule
  if (method === 'POST' && pathname === '/api/admin/assignment-engine/automation') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_BODY', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const name = String(body?.name || '').trim().slice(0, 160);
    const projectId = String(body?.projectId || '').trim();
    const taskIds = Array.isArray(body?.taskIds) ? body.taskIds.filter(Boolean) : [];
    if (name.length < 2) {
      return jsonResponse({ ok: false, status: 'INVALID_NAME', message: 'Automation rule name is required.' }, 400, request, env);
    }
    if (!projectId || taskIds.length === 0) {
      return jsonResponse({ ok: false, status: 'PROJECT_AND_TASKS_REQUIRED', message: 'Select a project and at least one task.' }, 400, request, env);
    }

    const projRuleCheck = validateRuleSet(body?.projectRuleSet);
    const taskRuleCheck = validateRuleSet(body?.taskRuleSet);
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
      projectId,
      projectName: project.name || '',
      taskIds,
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
      summary: `${existing ? 'Updated' : 'Created'} automatic assignment rule "${name}" (${status}) for "${project.name}".`,
      nowIso,
    });

    return jsonResponse({ ok: true, automationRule: autoDoc }, 200, request, env);
  }

  // 8. POST /api/admin/assignment-engine/automation/:autoId/toggle — Pause / Resume / Disable Auto Rule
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
      summary: `Changed automatic assignment rule "${existing.name}" to ${nextStatus}.`,
      nowIso,
    });

    return jsonResponse({ ok: true, autoId, status: nextStatus }, 200, request, env);
  }

  // 9. POST /api/admin/assignment-engine/automation/:autoId/run — Execute Active Automatic Assignment Rule
  const runAutoMatch = pathname.match(/^\/api\/admin\/assignment-engine\/automation\/([^/]+)\/run$/);
  if (method === 'POST' && runAutoMatch) {
    const autoId = decodeURIComponent(runAutoMatch[1]);
    const rule = await firestore.getDoc('assignment_automation_rules', autoId);
    if (!rule) {
      return jsonResponse({ ok: false, status: 'AUTO_RULE_NOT_FOUND', message: 'Automatic assignment rule not found.' }, 404, request, env);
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
      actorRole: authz.role,
      nowIso,
      mode: 'AUTOMATIC',
      projectId: rule.projectId,
      taskIds: rule.taskIds || [],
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

  // 10. POST /api/admin/assignment-engine/assignments/:assignmentId/manage — Pause / Resume / Cancel / Reassign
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
