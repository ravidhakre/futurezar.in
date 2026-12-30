/**
 * FutureZar — Candidate Assignment & Eligibility Engine Frontend Service
 *
 * Primary Path: Cloudflare Worker server-authoritative API (`/api/admin/assignment-engine/*`).
 * Fallback Path: Rules-enforced Firestore Spark operations when Worker API is not configured or
 *                not yet redeployed with the new `/api/admin/assignment-engine` route.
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
  ASSIGNMENT_MODES,
  ASSIGNMENT_PRIORITIES,
  AVAILABLE_ELIGIBILITY_FIELDS,
  BUILT_IN_RULE_TEMPLATES,
  ELIGIBILITY_FIELDS,
  ELIGIBILITY_FIELD_MAP,
  RULE_OPERATORS,
  UNAVAILABLE_ELIGIBILITY_FIELDS,
  evaluateAssignmentEligibility,
  validateRuleSet,
} from '../../workers/futurezar-api/src/assignmentEligibilityEngine';

export {
  ASSIGNMENT_MODES,
  ASSIGNMENT_PRIORITIES,
  AVAILABLE_ELIGIBILITY_FIELDS,
  BUILT_IN_RULE_TEMPLATES,
  ELIGIBILITY_FIELDS,
  ELIGIBILITY_FIELD_MAP,
  RULE_OPERATORS,
  UNAVAILABLE_ELIGIBILITY_FIELDS,
  evaluateAssignmentEligibility,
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
  const [projects, tasks, assignments, submissions, candidates, customRules, automationRules, runs, logs] =
    await Promise.all([
      fetchCol('dataset_projects', 250),
      fetchCol('dataset_tasks', 500),
      fetchCol('dataset_task_assignments', 1000),
      fetchCol('dataset_video_submissions', 1000),
      fetchCol('candidates', 1500),
      fetchCol('assignment_rule_templates', 200),
      fetchCol('assignment_automation_rules', 200),
      fetchCol('assignment_runs', 100),
      fetchCol('assignment_logs', 150),
    ]);
  return { projects, tasks, assignments, submissions, candidates, customRules, automationRules, runs, logs };
}

export async function fetchAssignmentEngineOverview() {
  const api = await callAssignmentApi('/overview');
  if (!api.fallback) return api.data;

  const { projects, tasks, assignments, candidates, customRules, automationRules, runs, logs } =
    await loadSparkCollections();
  const sortDesc = (arr) =>
    [...arr].sort((a, b) =>
      String(b.createdAtIso || b.updatedAtIso || '').localeCompare(String(a.createdAtIso || a.updatedAtIso || ''))
    );

  return {
    ok: true,
    source: 'firestore_spark',
    kpis: {
      totalCandidates: candidates.length,
      totalProjects: projects.length,
      totalTasks: tasks.length,
      totalAssignments: assignments.length,
      activeAssignments: assignments.filter((a) =>
        ['Pending', 'Assigned', 'In Progress', 'Revision Requested'].includes(a.status)
      ).length,
      reusableRulesCount: BUILT_IN_RULE_TEMPLATES.length + customRules.filter((r) => r.active !== false).length,
      activeAutomationRules: automationRules.filter((r) => r.status === 'ACTIVE').length,
      totalRuns: runs.length,
    },
    projects,
    tasks,
    assignments: sortDesc(assignments),
    ruleTemplates: [...BUILT_IN_RULE_TEMPLATES, ...sortDesc(customRules)],
    automationRules: sortDesc(automationRules),
    runs: sortDesc(runs),
    logs: sortDesc(logs),
  };
}

export async function previewCandidateAssignment(payload) {
  const api = await callAssignmentApi('/preview', { method: 'POST', body: payload });
  if (!api.fallback) return api.data;

  const { projects, tasks, assignments, submissions, candidates, customRules } = await loadSparkCollections();
  const project = projects.find((p) => p.id === payload.projectId);
  if (!project) throw new Error('Selected project not found.');

  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const targetTasks =
    Array.isArray(payload.taskIds) && payload.taskIds.length > 0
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
    project,
    tasks: targetTasks,
    candidates,
    existingAssignments: assignments,
    submissions,
    projectRuleSet: resolveTpl(payload.projectRuleTemplateId, payload.projectRuleSet),
    taskRuleSet: resolveTpl(payload.taskRuleTemplateId, payload.taskRuleSet),
    manualCandidateUids: payload.manualCandidateUids || [],
    controls: payload.controls || {},
  });

  if (!result.ok) {
    throw new Error(result.ruleErrors[0] || 'Invalid eligibility rule configuration.');
  }

  return {
    ok: true,
    previewOnly: true,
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

  const { projects, tasks, assignments, submissions, candidates, customRules } = await loadSparkCollections();
  const project = projects.find((p) => p.id === payload.projectId);
  if (!project) throw new Error('Selected project not found.');

  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  const targetTasks =
    Array.isArray(payload.taskIds) && payload.taskIds.length > 0
      ? projectTasks.filter((t) => payload.taskIds.includes(t.id))
      : projectTasks.filter((t) => t.status === 'ACTIVE');
  if (targetTasks.length === 0) throw new Error('Select at least one valid task.');

  const allTemplates = [...BUILT_IN_RULE_TEMPLATES, ...customRules];
  const resolveTpl = (tplId, rawSet) => {
    if (!tplId) return rawSet || null;
    const found = allTemplates.find((t) => t.id === tplId);
    if (!found || found.active === false) throw new Error('Selected rule template is unavailable.');
    return found.ruleSet;
  };

  const evaluation = evaluateAssignmentEligibility({
    mode: payload.mode || 'RULE_BASED',
    project,
    tasks: targetTasks,
    candidates,
    existingAssignments: assignments,
    submissions,
    projectRuleSet: resolveTpl(payload.projectRuleTemplateId, payload.projectRuleSet),
    taskRuleSet: resolveTpl(payload.taskRuleTemplateId, payload.taskRuleSet),
    manualCandidateUids: payload.manualCandidateUids || [],
    controls: payload.controls || {},
  });
  if (!evaluation.ok) throw new Error(evaluation.ruleErrors[0] || 'Rule validation failed.');

  const restrictSet =
    Array.isArray(payload.restrictToCandidateUids) && payload.restrictToCandidateUids.length > 0
      ? new Set(payload.restrictToCandidateUids)
      : null;
  const pairs = restrictSet
    ? evaluation.plannedPairs.filter((p) => restrictSet.has(p.candidateUid))
    : evaluation.plannedPairs;

  const candMap = new Map(candidates.map((c) => [c.uid || c.id, c]));
  const taskMap = new Map(targetTasks.map((t) => [t.id, t]));
  const createdAssignments = [];
  const skippedDuplicates = [];
  const failures = [];
  const nowIso = new Date().toISOString();

  for (const pair of pairs) {
    const assignmentId = buildDatasetAssignmentId(pair.taskId, pair.candidateUid);
    const ref = doc(db, 'dataset_task_assignments', assignmentId);
    const snap = await getDoc(ref);
    if (snap.exists() && !(payload.controls?.allowReassignRejected && snap.data()?.status === 'Rejected')) {
      skippedDuplicates.push({ assignmentId, ...pair, reason: 'Already assigned' });
      continue;
    }
    const candidate = candMap.get(pair.candidateUid);
    const task = taskMap.get(pair.taskId);
    if (!candidate || !task) {
      failures.push({ assignmentId, ...pair, reason: 'Candidate or task not found' });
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
      createdAssignments.push({ assignmentId, ...pair });
    } catch (err) {
      failures.push({ assignmentId, ...pair, reason: err?.message || 'Write failed' });
    }
  }

  const runId = genLocalId('arun');
  const uniqueCandCount = new Set(createdAssignments.map((a) => a.candidateUid)).size;
  const requestedTarget = Number(payload.controls?.targetCount || 0);
  const shortage = requestedTarget > 0 ? Math.max(0, requestedTarget - uniqueCandCount) : 0;

  const runRecord = {
    runId,
    mode: payload.mode || 'RULE_BASED',
    projectId: project.id,
    projectName: project.name,
    taskIds: targetTasks.map((t) => t.id),
    taskTitles: targetTasks.map((t) => t.title),
    assignedCandidatesCount: uniqueCandCount,
    assignedAssignmentsCount: createdAssignments.length,
    skippedDuplicatesCount: skippedDuplicates.length,
    failedCount: failures.length,
    requestedTarget,
    shortage,
    status: shortage > 0 ? 'PARTIAL_SHORTAGE' : 'COMPLETED',
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'assignment_runs', runId), runRecord).catch(() => {});
  await setDoc(doc(db, 'assignment_logs', genLocalId('alog')), {
    action: `ASSIGNMENT_EXECUTE_${payload.mode || 'RULE_BASED'}`,
    targetId: runId,
    summary: `Assigned ${createdAssignments.length} task(s) across ${uniqueCandCount} candidate(s) for "${project.name}".`,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
  }).catch(() => {});
  await logPlatformActivity({
    action: 'ASSIGNMENT_ENGINE_EXECUTED',
    targetCollection: 'dataset_task_assignments',
    targetId: runId,
    summary: `Executed ${payload.mode || 'RULE_BASED'} assignment on "${project.name}" (${createdAssignments.length} created).`,
  }).catch(() => {});

  return {
    ok: true,
    run: runRecord,
    createdAssignments,
    skippedDuplicates,
    failures,
    summary: {
      ...evaluation.summary,
      assignedCandidatesCount: uniqueCandCount,
      assignedAssignmentsCount: createdAssignments.length,
      skippedDuplicatesCount: skippedDuplicates.length,
      failedCount: failures.length,
      shortage,
    },
  };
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
  const payload = {
    id: ruleId,
    name: String(ruleData.name || '').trim(),
    description: String(ruleData.description || '').trim(),
    scope: ruleData.scope === 'PROJECT' ? 'PROJECT' : 'REUSABLE',
    projectId: ruleData.scope === 'PROJECT' ? String(ruleData.projectId || '') : '',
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
    projectId: autoRule.projectId,
    taskIds: autoRule.taskIds || [],
    projectRuleTemplateId: autoRule.projectRuleTemplateId || '',
    taskRuleTemplateId: autoRule.taskRuleTemplateId || '',
    projectRuleSet: autoRule.projectRuleSet || null,
    taskRuleSet: autoRule.taskRuleSet || null,
    controls: autoRule.controls || {},
    deadline: autoRule.deadline || '',
    adminNotes: autoRule.adminNotes || '',
  });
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
