/**
 * FutureZar — Advanced Project & Task Assignment Engine Frontend Service
 *
 * Primary Path: Cloudflare Worker server-authoritative API (`/api/admin/assignment-engine/*`).
 * Fallback Path: Rules-enforced Firestore Spark operations when Worker API is not configured or
 *                not yet redeployed with the latest `/api/admin/assignment-engine` endpoints.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';
import {
  buildCandidateSafeAssignmentPayload,
  buildDatasetAssignmentId,
} from './datasetProjectsService';
import { logPlatformActivity } from './superAdminService';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  ASSIGNMENT_MODES,
  ASSIGNMENT_PRIORITIES,
  ASSIGNMENT_TARGET_SCOPES,
  AVAILABLE_ELIGIBILITY_FIELDS,
  BATCH_STATUSES,
  BUILT_IN_RULE_TEMPLATES,
  DISTRIBUTION_METHODS,
  ELIGIBILITY_FIELDS,
  ELIGIBILITY_FIELD_MAP,
  RULE_OPERATORS,
  UNAVAILABLE_ELIGIBILITY_FIELDS,
  buildCandidateTelemetryMap,
  evaluateAssignmentEligibility,
  filterAndPaginateCandidates,
  resolveCandidateAccountStatus,
  validateRuleSet,
} from '../../workers/futurezar-api/src/assignmentEligibilityEngine';

export {
  ASSIGNMENT_MODES,
  ASSIGNMENT_PRIORITIES,
  ASSIGNMENT_TARGET_SCOPES,
  AVAILABLE_ELIGIBILITY_FIELDS,
  BATCH_STATUSES,
  BUILT_IN_RULE_TEMPLATES,
  DISTRIBUTION_METHODS,
  ELIGIBILITY_FIELDS,
  ELIGIBILITY_FIELD_MAP,
  RULE_OPERATORS,
  UNAVAILABLE_ELIGIBILITY_FIELDS,
  evaluateAssignmentEligibility,
  filterAndPaginateCandidates,
  validateRuleSet,
};

function genLocalId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function callAssignmentApi(path, { method = 'GET', body = null } = {}) {
  const baseUrl = resolveVideoApiBaseUrl();
  if (!baseUrl) return { fallback: true };
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Admin authentication required.');
  const idToken = typeof actor.getIdToken === 'function' ? await actor.getIdToken() : '';

  try {
    const resp = await fetch(`${baseUrl}/api/admin/assignment-engine${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });

    if (resp.status === 404) {
      return { fallback: true };
    }
    const text = await resp.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      return { fallback: true };
    }
    if (!resp.ok || !data?.ok) {
      const err = new Error(data?.message || `Assignment Engine API failed (HTTP ${resp.status}).`);
      err.code = data?.status || 'API_ERROR';
      err.httpStatus = resp.status;
      throw err;
    }
    return { fallback: false, data };
  } catch (err) {
    if (err?.httpStatus && err.httpStatus !== 404) throw err;
    if (err?.code && err.code !== 'API_ERROR') throw err;
    return { fallback: true };
  }
}

async function loadSparkCollections() {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const fetchCol = async (name, max = 500) => {
    try {
      const snap = await getDocs(query(collection(db, name), limit(max)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {
      return [];
    }
  };
  const [
    projects,
    tasks,
    assignments,
    projectAssignments,
    submissions,
    candidates,
    customRules,
    automationRules,
    runs,
    logs,
  ] = await Promise.all([
    fetchCol('dataset_projects', 250),
    fetchCol('dataset_tasks', 500),
    fetchCol('dataset_task_assignments', 1500),
    fetchCol('dataset_project_assignments', 1500),
    fetchCol('dataset_video_submissions', 1000),
    fetchCol('candidates', 2000),
    fetchCol('assignment_rule_templates', 200),
    fetchCol('assignment_automation_rules', 200),
    fetchCol('assignment_runs', 150),
    fetchCol('assignment_logs', 150),
  ]);
  return {
    projects,
    tasks,
    assignments,
    projectAssignments,
    submissions,
    candidates,
    customRules,
    automationRules,
    runs,
    logs,
  };
}

export async function fetchAssignmentEngineOverview() {
  const api = await callAssignmentApi('/overview');
  if (!api.fallback) return api.data;

  const {
    projects,
    tasks,
    assignments,
    projectAssignments,
    candidates,
    customRules,
    automationRules,
    runs,
    logs,
  } = await loadSparkCollections();
  const sortDesc = (arr) =>
    [...arr].sort((a, b) =>
      String(b.updatedAtIso || b.createdAtIso || '').localeCompare(
        String(a.updatedAtIso || a.createdAtIso || '')
      )
    );

  const telemetryMap = buildCandidateTelemetryMap({
    assignments,
    projectAssignments,
    submissions: [],
  });

  let eligibleCandidates = 0;
  let assignedCandidates = 0;
  let availableCandidates = 0;
  let workingOnOtherProjectsCount = 0;

  for (const c of candidates) {
    const uid = String(c.uid || c.id || '').trim();
    if (!uid) continue;
    const st = resolveCandidateAccountStatus(c);
    const standingOk = st !== 'Suspended' && st !== 'Rejected';
    if (standingOk) eligibleCandidates += 1;
    const t = telemetryMap.get(uid);
    const activeTasks = t ? t.activeTaskIds.size : 0;
    const activeProjects = t ? t.activeProjectIds.size : 0;
    if (t && (t.assignedTaskIds.size > 0 || t.projectAccessIds.size > 0)) assignedCandidates += 1;
    if (standingOk && activeTasks === 0 && activeProjects === 0) availableCandidates += 1;
    if (activeProjects > 0) workingOnOtherProjectsCount += 1;
  }

  return {
    ok: true,
    source: 'firestore_spark',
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
      activeAssignments: assignments.filter((a) => ACTIVE_ASSIGNMENT_STATUSES.includes(a.status)).length,
      pendingAssignments: assignments.filter((a) => ['Pending', 'Assigned'].includes(a.status)).length,
      pendingQueueBatchesCount: runs.filter((r) => ['PENDING', 'PROCESSING', 'PAUSED'].includes(r.status)).length,
      failedAssignmentsCount: runs.reduce((acc, r) => acc + Number(r.failedCount || 0), 0),
      reusableRulesCount:
        BUILT_IN_RULE_TEMPLATES.length + customRules.filter((r) => r.active !== false).length,
      activeAutomationRules: automationRules.filter((r) => r.status === 'ACTIVE').length,
      totalRuns: runs.length,
    },
    projects,
    tasks,
    projectAssignments: sortDesc(projectAssignments),
    assignments: sortDesc(assignments),
    ruleTemplates: [...BUILT_IN_RULE_TEMPLATES, ...sortDesc(customRules)],
    automationRules: sortDesc(automationRules),
    runs: sortDesc(runs),
    logs: sortDesc(logs),
  };
}

/**
 * Scalable server-side paginated & filtered candidate search for Bulk Manual Assignment.
 */
export async function fetchPaginatedEngineCandidates({
  page = 1,
  pageSize = 25,
  projectId = '',
  taskId = '',
  targetScope = 'TASK',
  search = '',
  countryCode = '',
  state = '',
  city = '',
  deviceType = '',
  language = '',
  status = '',
  kycStatus = '',
  eligibilityFilter = 'all',
  maxActiveProjectsPerCandidate = 0,
  maxActiveTasksPerCandidate = 0,
  allowReassignRejected = false,
} = {}) {
  const qs = new URLSearchParams();
  qs.set('page', String(page));
  qs.set('pageSize', String(pageSize));
  if (projectId) qs.set('projectId', projectId);
  if (taskId) qs.set('taskId', taskId);
  if (targetScope) qs.set('targetScope', targetScope);
  if (search) qs.set('search', search);
  if (countryCode) qs.set('countryCode', countryCode);
  if (state) qs.set('state', state);
  if (city) qs.set('city', city);
  if (deviceType) qs.set('deviceType', deviceType);
  if (language) qs.set('language', language);
  if (status) qs.set('status', status);
  if (kycStatus) qs.set('kycStatus', kycStatus);
  if (eligibilityFilter && eligibilityFilter !== 'all') qs.set('eligibilityFilter', eligibilityFilter);
  if (Number(maxActiveProjectsPerCandidate) > 0) {
    qs.set('maxActiveProjectsPerCandidate', String(maxActiveProjectsPerCandidate));
  }
  if (Number(maxActiveTasksPerCandidate) > 0) {
    qs.set('maxActiveTasksPerCandidate', String(maxActiveTasksPerCandidate));
  }
  if (allowReassignRejected) qs.set('allowReassignRejected', 'true');

  const api = await callAssignmentApi(`/candidates?${qs.toString()}`);
  if (!api.fallback) return api.data;

  // Spark fallback using identical pure filter & pagination engine
  const { candidates, assignments, projectAssignments, submissions } = await loadSparkCollections();
  return {
    ok: true,
    source: 'firestore_spark',
    ...filterAndPaginateCandidates({
      candidates,
      existingAssignments: assignments,
      existingProjectAssignments: projectAssignments,
      submissions,
      projectId,
      taskId,
      targetScope,
      page,
      pageSize,
      filters: { search, countryCode, state, city, deviceType, language, status, kycStatus, eligibilityFilter },
      controls: {
        maxActiveProjectsPerCandidate,
        maxActiveTasksPerCandidate,
        allowReassignRejected,
      },
    }),
  };
}

export async function previewCandidateAssignment(payload) {
  const api = await callAssignmentApi('/preview', { method: 'POST', body: payload });
  if (!api.fallback) return api.data;

  const { projects, tasks, assignments, projectAssignments, submissions, candidates, customRules } =
    await loadSparkCollections();
  const project = projects.find((p) => p.id === payload.projectId);
  if (!project) throw new Error('Selected project not found.');

  const targetScope = String(payload.targetScope || 'TASK').toUpperCase() === 'PROJECT' ? 'PROJECT' : 'TASK';
  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const targetTasks =
    targetScope === 'PROJECT'
      ? []
      : Array.isArray(payload.taskIds) && payload.taskIds.length > 0
        ? projectTasks.filter((t) => payload.taskIds.includes(t.id))
        : projectTasks.filter((t) => t.status === 'ACTIVE');

  const allTemplates = [...BUILT_IN_RULE_TEMPLATES, ...customRules];
  const resolveTpl = (tplId, rawSet) => {
    if (!tplId) return rawSet || null;
    const found = allTemplates.find((t) => t.id === tplId);
    if (!found) throw new Error('Selected rule template not found.');
    if (found.active === false) throw new Error(`Rule template "${found.name}" is deactivated.`);
    return found.ruleSet;
  };

  const result = evaluateAssignmentEligibility({
    mode: payload.mode || 'RULE_BASED',
    targetScope,
    project,
    tasks: targetTasks,
    candidates,
    existingAssignments: assignments,
    existingProjectAssignments: projectAssignments,
    submissions,
    projectRuleSet: resolveTpl(payload.projectRuleTemplateId, payload.projectRuleSet),
    taskRuleSet:
      targetScope === 'PROJECT' ? null : resolveTpl(payload.taskRuleTemplateId, payload.taskRuleSet),
    manualCandidateUids: payload.manualCandidateUids || [],
    selectAllEligible: Boolean(payload.selectAllEligible),
    excludedCandidateUids: payload.excludedCandidateUids || [],
    manualFilters: payload.manualFilters || null,
    taskOrderConfig: payload.taskOrderConfig || [],
    controls: payload.controls || {},
  });

  if (!result.ok) {
    throw new Error(result.ruleErrors[0] || 'Invalid eligibility rule configuration.');
  }

  return {
    ok: true,
    previewOnly: true,
    targetScope,
    project: { id: project.id, name: project.name, category: project.category, status: project.status },
    tasks: targetTasks.map((t) => ({ id: t.id, title: t.title, language: t.language, status: t.status })),
    summary: result.summary,
    selectedCandidates: result.selectedCandidates,
    excludedCandidates: result.excludedCandidates,
  };
}

export async function executeCandidateAssignment(payload) {
  const api = await callAssignmentApi('/execute', { method: 'POST', body: payload });
  if (!api.fallback) return api.data;

  // Rules-enforced Firestore Spark fallback
  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('Admin authentication and Firestore are required.');

  const { projects, tasks, assignments, projectAssignments, submissions, candidates, customRules } =
    await loadSparkCollections();
  const project = projects.find((p) => p.id === payload.projectId);
  if (!project) throw new Error('Selected project not found.');

  const targetScope = String(payload.targetScope || 'TASK').toUpperCase() === 'PROJECT' ? 'PROJECT' : 'TASK';
  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const targetTasks =
    targetScope === 'PROJECT'
      ? []
      : Array.isArray(payload.taskIds) && payload.taskIds.length > 0
        ? projectTasks.filter((t) => payload.taskIds.includes(t.id))
        : projectTasks.filter((t) => t.status === 'ACTIVE');
  if (targetScope === 'TASK' && targetTasks.length === 0) throw new Error('Select at least one valid task.');

  const allTemplates = [...BUILT_IN_RULE_TEMPLATES, ...customRules];
  const resolveTpl = (tplId, rawSet) => {
    if (!tplId) return rawSet || null;
    const found = allTemplates.find((t) => t.id === tplId);
    if (!found || found.active === false) throw new Error('Selected rule template is unavailable.');
    return found.ruleSet;
  };

  const evaluation = evaluateAssignmentEligibility({
    mode: payload.mode || 'RULE_BASED',
    targetScope,
    project,
    tasks: targetTasks,
    candidates,
    existingAssignments: assignments,
    existingProjectAssignments: projectAssignments,
    submissions,
    projectRuleSet: resolveTpl(payload.projectRuleTemplateId, payload.projectRuleSet),
    taskRuleSet:
      targetScope === 'PROJECT' ? null : resolveTpl(payload.taskRuleTemplateId, payload.taskRuleSet),
    manualCandidateUids: payload.manualCandidateUids || [],
    selectAllEligible: Boolean(payload.selectAllEligible),
    excludedCandidateUids: payload.excludedCandidateUids || [],
    manualFilters: payload.manualFilters || null,
    taskOrderConfig: payload.taskOrderConfig || [],
    controls: payload.controls || {},
  });
  if (!evaluation.ok) throw new Error(evaluation.ruleErrors[0] || 'Rule validation failed.');

  const restrictSet =
    Array.isArray(payload.restrictToCandidateUids) && payload.restrictToCandidateUids.length > 0
      ? new Set(payload.restrictToCandidateUids)
      : null;

  const rawItems =
    targetScope === 'PROJECT' ? evaluation.plannedProjectAssignments : evaluation.plannedPairs;
  const items = restrictSet ? rawItems.filter((p) => restrictSet.has(p.candidateUid)) : rawItems;

  const candMap = new Map(candidates.map((c) => [c.uid || c.id, c]));
  const taskMap = new Map(targetTasks.map((t) => [t.id, t]));
  const createdAssignments = [];
  const skippedDuplicates = [];
  const failures = [];
  const nowIso = new Date().toISOString();
  const runId = genLocalId('arun');

  for (const item of items) {
    const candidate = candMap.get(item.candidateUid);
    if (targetScope === 'PROJECT') {
      const assignmentId = `${project.id}_${item.candidateUid}`;
      const ref = doc(db, 'dataset_project_assignments', assignmentId);
      const snap = await getDoc(ref);
      if (snap.exists() && snap.data()?.status !== 'Cancelled' && snap.data()?.status !== 'Removed') {
        skippedDuplicates.push({ assignmentId, ...item, reason: 'Already assigned to project' });
        continue;
      }
      if (!candidate) {
        failures.push({ assignmentId, ...item, reason: 'Candidate not found' });
        continue;
      }
      try {
        await setDoc(ref, {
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
          ownershipType:
            String(project.ownershipType || '').toUpperCase() === 'FUTUREZAR_OWNED_DATASET'
              ? 'FUTUREZAR_OWNED_DATASET'
              : 'CLIENT_PROJECT',
          deadline: String(payload.deadline || project.deadline || '').trim(),
          candidateUid: item.candidateUid,
          candidateId: String(candidate.candidateId || `FZ-${item.candidateUid.slice(0, 8).toUpperCase()}`).trim(),
          candidateName: String(candidate.fullName || candidate.displayName || 'Candidate').trim(),
          candidateEmail: String(candidate.email || '').trim().toLowerCase(),
          status: 'Assigned',
          assignedByUid: actor.uid,
          assignedByEmail: actor.email || '',
          assignmentSource: `ENGINE_${payload.mode || 'RULE_BASED'}_PROJECT`,
          assignmentRunId: runId,
          assignedAtIso: nowIso,
          assignedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdAssignments.push({ assignmentId, ...item });
      } catch (err) {
        failures.push({ assignmentId, ...item, reason: err?.message || 'Write failed' });
      }
      continue;
    }

    const assignmentId = buildDatasetAssignmentId(item.taskId, item.candidateUid);
    const ref = doc(db, 'dataset_task_assignments', assignmentId);
    const snap = await getDoc(ref);
    if (snap.exists() && !(payload.controls?.allowReassignRejected && snap.data()?.status === 'Rejected')) {
      skippedDuplicates.push({ assignmentId, ...item, reason: 'Already assigned' });
      continue;
    }
    const task = taskMap.get(item.taskId);
    if (!candidate || !task) {
      failures.push({ assignmentId, ...item, reason: 'Candidate or task not found' });
      continue;
    }
    try {
      const safePayload = buildCandidateSafeAssignmentPayload({
        project,
        task,
        candidate,
        status: 'Assigned',
        deadline: payload.deadline || '',
        adminNotes: payload.adminNotes || '',
        actorUid: actor.uid,
        actorEmail: actor.email || '',
      });
      await setDoc(ref, {
        ...safePayload,
        assignedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdAssignments.push({ assignmentId, ...item });
    } catch (err) {
      failures.push({ assignmentId, ...item, reason: err?.message || 'Write failed' });
    }
  }

  const uniqueCandCount = new Set(createdAssignments.map((a) => a.candidateUid)).size;
  const requestedTarget = Number(payload.controls?.targetCount || 0);
  const shortage = requestedTarget > 0 ? Math.max(0, requestedTarget - uniqueCandCount) : 0;

  const runRecord = {
    runId,
    mode: payload.mode || 'RULE_BASED',
    targetScope,
    distributionMethod: String(payload.controls?.distributionMethod || 'WORKLOAD_BASED'),
    projectId: project.id,
    projectName: project.name,
    taskIds: targetTasks.map((t) => t.id),
    taskTitles: targetTasks.map((t) => t.title),
    totalPlannedCount: items.length,
    processedCount: items.length,
    remainingCount: 0,
    assignedCandidatesCount: uniqueCandCount,
    assignedAssignmentsCount: createdAssignments.length,
    skippedDuplicatesCount: skippedDuplicates.length,
    failedCount: failures.length,
    requestedTarget,
    shortage,
    status:
      failures.length > 0 && createdAssignments.length === 0
        ? 'FAILED'
        : failures.length > 0 || shortage > 0
          ? 'PARTIALLY_COMPLETED'
          : 'COMPLETED',
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'assignment_runs', runId), runRecord).catch(() => {});
  await setDoc(doc(db, 'assignment_logs', genLocalId('alog')), {
    action: `ASSIGNMENT_EXECUTE_${payload.mode || 'RULE_BASED'}_${targetScope}`,
    targetId: runId,
    projectId: project.id,
    summary: `Assigned ${createdAssignments.length} ${targetScope.toLowerCase()} record(s) across ${uniqueCandCount} candidate(s) for "${project.name}".`,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  }).catch(() => {});
  await logPlatformActivity({
    action: 'ASSIGNMENT_ENGINE_EXECUTED',
    targetCollection:
      targetScope === 'PROJECT' ? 'dataset_project_assignments' : 'dataset_task_assignments',
    targetId: runId,
    summary: `Executed ${payload.mode || 'RULE_BASED'} ${targetScope} assignment on "${project.name}" (${createdAssignments.length} created).`,
  }).catch(() => {});

  return {
    ok: true,
    run: runRecord,
    createdAssignments,
    skippedDuplicates,
    failures,
    hasMoreChunks: false,
    summary: {
      ...evaluation.summary,
      assignedCandidatesCount: uniqueCandCount,
      assignedAssignmentsCount: createdAssignments.length,
      skippedDuplicatesCount: skippedDuplicates.length,
      failedCount: failures.length,
      remainingCount: 0,
      shortage,
    },
  };
}

export async function processAssignmentBatchChunk(runId) {
  const api = await callAssignmentApi(`/batches/${encodeURIComponent(runId)}/process-chunk`, {
    method: 'POST',
    body: {},
  });
  if (!api.fallback) return api.data;
  throw new Error('Chunked batch processing requires the Worker Assignment API.');
}

export async function controlAssignmentBatch(runId, action) {
  const api = await callAssignmentApi(`/batches/${encodeURIComponent(runId)}/control`, {
    method: 'POST',
    body: { action },
  });
  if (!api.fallback) return api.data;
  throw new Error('Batch queue controls require the Worker Assignment API.');
}

export async function saveReusableRuleTemplate(ruleData) {
  const isEdit = Boolean(ruleData?.id && !ruleData?.isBuiltIn);
  const api = await callAssignmentApi(
    isEdit ? `/rules/${encodeURIComponent(ruleData.id)}` : '/rules',
    { method: isEdit ? 'PATCH' : 'POST', body: ruleData }
  );
  if (!api.fallback) return api.data;

  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('Admin authentication required.');
  const ruleCheck = validateRuleSet(ruleData.ruleSet);
  if (!ruleCheck.valid) throw new Error(ruleCheck.errors[0]);

  const nowIso = new Date().toISOString();
  const ruleId = isEdit ? ruleData.id : genLocalId('rule');
  const scope = ['PROJECT', 'TASK'].includes(String(ruleData.scope || '').toUpperCase())
    ? String(ruleData.scope).toUpperCase()
    : 'REUSABLE';
  const payload = {
    id: ruleId,
    name: String(ruleData.name || '').trim(),
    description: String(ruleData.description || '').trim(),
    scope,
    projectId: scope !== 'REUSABLE' ? String(ruleData.projectId || '') : '',
    taskId: scope === 'TASK' ? String(ruleData.taskId || '') : '',
    ruleSet: ruleCheck.normalized,
    active: ruleData.active !== false,
    isBuiltIn: false,
    updatedByUid: actor.uid,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  };

  if (isEdit) {
    await updateDoc(doc(db, 'assignment_rule_templates', ruleId), payload);
  } else {
    await setDoc(doc(db, 'assignment_rule_templates', ruleId), {
      ...payload,
      version: 1,
      createdByUid: actor.uid,
      createdByEmail: actor.email || '',
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  }
  return { ok: true, rule: payload };
}

export async function toggleRuleTemplateActive(ruleId, active) {
  const api = await callAssignmentApi(`/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    body: { active: Boolean(active) },
  });
  if (!api.fallback) return api.data;

  if (!db) throw new Error('Firestore not initialized.');
  await updateDoc(doc(db, 'assignment_rule_templates', ruleId), {
    active: Boolean(active),
    updatedAtIso: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
  return { ok: true };
}

export async function saveAutomationRule(autoData) {
  const api = await callAssignmentApi('/automation', { method: 'POST', body: autoData });
  if (!api.fallback) return api.data;

  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('Admin authentication required.');
  const autoId = autoData.id || genLocalId('auto');
  const nowIso = new Date().toISOString();
  const payload = {
    ...autoData,
    id: autoId,
    targetScope: String(autoData.targetScope || 'TASK').toUpperCase() === 'PROJECT' ? 'PROJECT' : 'TASK',
    status: ['ACTIVE', 'PAUSED', 'DISABLED'].includes(autoData.status) ? autoData.status : 'ACTIVE',
    updatedByUid: actor.uid,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
    ...(autoData.id ? {} : { createdByUid: actor.uid, createdAtIso: nowIso, createdAt: serverTimestamp() }),
  };
  await setDoc(doc(db, 'assignment_automation_rules', autoId), payload, { merge: true });
  return { ok: true, automationRule: payload };
}

export async function toggleAutomationRuleStatus(autoId, status) {
  const api = await callAssignmentApi(`/automation/${encodeURIComponent(autoId)}/toggle`, {
    method: 'POST',
    body: { status },
  });
  if (!api.fallback) return api.data;

  if (!db) throw new Error('Firestore not initialized.');
  await updateDoc(doc(db, 'assignment_automation_rules', autoId), {
    status,
    updatedAtIso: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
  return { ok: true, autoId, status };
}

export async function runAutomationRuleNow(autoRule) {
  const api = await callAssignmentApi(`/automation/${encodeURIComponent(autoRule.id)}/run`, {
    method: 'POST',
    body: {},
  });
  if (!api.fallback) return api.data;

  if (autoRule.status !== 'ACTIVE') {
    throw new Error(`Automatic rule "${autoRule.name}" is ${autoRule.status}. Resume it first.`);
  }
  return executeCandidateAssignment({
    mode: 'AUTOMATIC',
    targetScope: autoRule.targetScope || 'TASK',
    projectId: autoRule.projectId,
    taskIds: autoRule.taskIds || [],
    taskOrderConfig: autoRule.taskOrderConfig || [],
    projectRuleTemplateId: autoRule.projectRuleTemplateId || '',
    taskRuleTemplateId: autoRule.taskRuleTemplateId || '',
    projectRuleSet: autoRule.projectRuleSet || null,
    taskRuleSet: autoRule.taskRuleSet || null,
    controls: autoRule.controls || {},
    deadline: autoRule.deadline || '',
    adminNotes: autoRule.adminNotes || '',
  });
}

export async function manageExistingProjectAssignment(assignmentId, { action, reason = '' } = {}) {
  const api = await callAssignmentApi(`/project-assignments/${encodeURIComponent(assignmentId)}/manage`, {
    method: 'POST',
    body: { action, reason },
  });
  if (!api.fallback) return api.data;

  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('Admin authentication required.');
  const ref = doc(db, 'dataset_project_assignments', assignmentId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Project assignment not found.');

  if (action === 'pause' || action === 'resume') {
    const nextStatus = action === 'pause' ? 'Paused' : 'Assigned';
    await updateDoc(ref, { status: nextStatus, updatedByUid: actor.uid, updatedAt: serverTimestamp() });
    return { ok: true, assignmentId, status: nextStatus };
  }
  if (action === 'cancel') {
    await deleteDoc(ref);
    return { ok: true, cancelled: true, assignmentId };
  }
  throw new Error(`Unsupported project assignment action: ${action}`);
}

export async function manageExistingAssignment(assignmentId, { action, reason = '', newCandidateUid = '' } = {}) {
  const api = await callAssignmentApi(`/assignments/${encodeURIComponent(assignmentId)}/manage`, {
    method: 'POST',
    body: { action, reason, newCandidateUid },
  });
  if (!api.fallback) return api.data;

  const actor = auth?.currentUser;
  if (!actor || !db) throw new Error('Admin authentication required.');
  const ref = doc(db, 'dataset_task_assignments', assignmentId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('Assignment not found.');
  const existing = { id: snap.id, ...snap.data() };

  if (action === 'pause' || action === 'resume') {
    const nextStatus = action === 'pause' ? 'Pending' : 'Assigned';
    await updateDoc(ref, { status: nextStatus, updatedByUid: actor.uid, updatedAt: serverTimestamp() });
    return { ok: true, assignmentId, status: nextStatus };
  }
  if (action === 'cancel') {
    if (['Completed', 'Submitted'].includes(existing.status)) {
      throw new Error(`Cannot cancel a "${existing.status}" assignment.`);
    }
    await deleteDoc(ref);
    return { ok: true, cancelled: true, assignmentId };
  }
  if (action === 'reassign') {
    if (!newCandidateUid) throw new Error('Select a replacement candidate.');
    const [pSnap, tSnap, cSnap] = await Promise.all([
      getDoc(doc(db, 'dataset_projects', existing.projectId)),
      getDoc(doc(db, 'dataset_tasks', existing.taskId)),
      getDoc(doc(db, 'candidates', newCandidateUid)),
    ]);
    if (!pSnap.exists() || !tSnap.exists() || !cSnap.exists()) {
      throw new Error('Project, task, or replacement candidate not found.');
    }
    const newId = buildDatasetAssignmentId(existing.taskId, newCandidateUid);
    const dupSnap = await getDoc(doc(db, 'dataset_task_assignments', newId));
    if (dupSnap.exists()) throw new Error('Replacement candidate is already assigned to this task.');

    const safePayload = buildCandidateSafeAssignmentPayload({
      project: { id: pSnap.id, ...pSnap.data() },
      task: { id: tSnap.id, ...tSnap.data() },
      candidate: { id: cSnap.id, uid: cSnap.id, ...cSnap.data() },
      status: 'Assigned',
      deadline: existing.deadline || '',
      adminNotes: reason || existing.adminNotes || '',
      actorUid: actor.uid,
      actorEmail: actor.email || '',
    });
    await setDoc(doc(db, 'dataset_task_assignments', newId), {
      ...safePayload,
      assignedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await deleteDoc(ref);
    return { ok: true, previousAssignmentId: assignmentId, newAssignmentId: newId };
  }
  throw new Error(`Unsupported action: ${action}`);
}
