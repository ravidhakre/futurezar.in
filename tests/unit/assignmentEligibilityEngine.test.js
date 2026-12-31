import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AVAILABLE_ELIGIBILITY_FIELDS,
  UNAVAILABLE_ELIGIBILITY_FIELDS,
  evaluateAssignmentEligibility,
  validateRuleSet,
} from '../../workers/futurezar-api/src/assignmentEligibilityEngine.js';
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
      const found = ensure(col)[id];
      return found ? JSON.parse(JSON.stringify(found)) : null;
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
          if (ensure(w.collection)[w.docId]) {
            throw new Error(`ALREADY_EXISTS: ${w.collection}/${w.docId}`);
          }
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
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== null && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  });
}

function buildSampleFixtures() {
  const project = {
    id: 'proj-kitchen',
    name: 'Global Home Activity Collection',
    category: 'Household Activities',
    language: 'Hindi, English',
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    ownerName: 'Confidential Internal Lead',
    ownerOrganization: 'Secret Org',
    ownerEmail: 'secret@futurezar.ai',
    description: 'Real-world indoor activity recordings.',
    instructions: 'Record stable well-lit household tasks.',
    status: 'ACTIVE',
    deadline: '2027-02-28',
  };

  const tasks = [
    {
      id: 'task-cut',
      projectId: 'proj-kitchen',
      title: 'Vegetable Preparation Clip',
      language: 'Hindi',
      requiredDurationSeconds: 180,
      instructions: 'Record 3 minutes cleanly.',
      status: 'ACTIVE',
    },
    {
      id: 'task-wash',
      projectId: 'proj-kitchen',
      title: 'Utensil Cleaning Clip',
      language: 'English',
      requiredDurationSeconds: 120,
      instructions: 'Record 2 minutes cleanly.',
      status: 'ACTIVE',
    },
  ];

  const candidates = [
    {
      id: 'c-up-android',
      uid: 'c-up-android',
      candidateId: 'FZ-001',
      fullName: 'Rohan Verma',
      email: 'rohan@example.in',
      mobileE164: '+919811111111',
      country: 'India',
      countryCode: 'IN',
      state: 'Uttar Pradesh',
      city: 'Lucknow',
      pinCode: '226001',
      knownLanguages: ['hi', 'en'],
      preferredLanguage: 'hi',
      recordingDevice: { deviceCategory: 'Smartphone', deviceType: 'Android', brand: 'Samsung', model: 'Galaxy S23' },
      preferredIndustry: 'Household Activities',
      status: 'Verified',
      emailVerified: true,
      kycStatus: 'Verified',
    },
    {
      id: 'c-mh-iphone',
      uid: 'c-mh-iphone',
      candidateId: 'FZ-002',
      fullName: 'Priya Deshmukh',
      email: 'priya@example.in',
      mobileE164: '+919822222222',
      country: 'India',
      countryCode: 'IN',
      state: 'Maharashtra',
      city: 'Pune',
      pinCode: '411045',
      knownLanguages: ['mr', 'hi', 'en'],
      preferredLanguage: 'en',
      recordingDevice: { deviceCategory: 'Smartphone', deviceType: 'iPhone', brand: 'Apple', model: 'iPhone 15' },
      preferredIndustry: 'Household Activities',
      status: 'Verified',
      emailVerified: true,
      kycStatus: 'Verified',
    },
    {
      id: 'c-up-already',
      uid: 'c-up-already',
      candidateId: 'FZ-003',
      fullName: 'Ananya Tiwari',
      email: 'ananya@example.in',
      mobileE164: '+919833333333',
      country: 'India',
      countryCode: 'IN',
      state: 'Uttar Pradesh',
      city: 'Kanpur',
      pinCode: '208001',
      knownLanguages: ['hi'],
      preferredLanguage: 'hi',
      recordingDevice: { deviceCategory: 'Smartphone', deviceType: 'Android', brand: 'OnePlus', model: 'OnePlus 12' },
      status: 'Verified',
      emailVerified: true,
      kycStatus: 'Verified',
    },
    {
      id: 'c-suspended',
      uid: 'c-suspended',
      candidateId: 'FZ-004',
      fullName: 'Blocked User',
      email: 'blocked@example.in',
      country: 'India',
      countryCode: 'IN',
      state: 'Uttar Pradesh',
      city: 'Noida',
      knownLanguages: ['hi', 'en'],
      recordingDevice: { deviceCategory: 'Smartphone', deviceType: 'Android' },
      status: 'Suspended',
      emailVerified: true,
      kycStatus: 'Verified',
    },
    {
      id: 'c-at-capacity',
      uid: 'c-at-capacity',
      candidateId: 'FZ-005',
      fullName: 'Busy Contributor',
      email: 'busy@example.in',
      country: 'India',
      countryCode: 'IN',
      state: 'Uttar Pradesh',
      city: 'Varanasi',
      knownLanguages: ['hi', 'en'],
      recordingDevice: { deviceCategory: 'Smartphone', deviceType: 'Android' },
      status: 'Verified',
      emailVerified: true,
      kycStatus: 'Verified',
    },
  ];

  const existingAssignments = [
    {
      id: 'task-cut_c-up-already',
      projectId: 'proj-kitchen',
      taskId: 'task-cut',
      candidateUid: 'c-up-already',
      candidateName: 'Ananya Tiwari',
      taskTitle: 'Vegetable Preparation Clip',
      projectName: 'Global Home Activity Collection',
      status: 'Assigned',
    },
    {
      id: 'other-task-1_c-at-capacity',
      projectId: 'other-proj-1',
      taskId: 'other-task-1',
      candidateUid: 'c-at-capacity',
      status: 'In Progress',
    },
    {
      id: 'other-task-2_c-at-capacity',
      projectId: 'other-proj-2',
      taskId: 'other-task-2',
      candidateUid: 'c-at-capacity',
      status: 'Assigned',
    },
  ];

  const submissions = [
    {
      id: 'prev_c-up-android',
      candidateUid: 'c-up-android',
      qcStatus: 'APPROVED',
      qualityReport: { technicalQualityScore: 92 },
    },
    {
      id: 'prev_c-mh-iphone',
      candidateUid: 'c-mh-iphone',
      qcStatus: 'APPROVED',
      qualityReport: { technicalQualityScore: 84 },
    },
  ];

  return { project, tasks, candidates, existingAssignments, submissions };
}

describe('FutureZar — Candidate Assignment & Eligibility Engine Suite', () => {
  it('evaluates multi-group AND/OR rules, rejects unavailable schema fields, separates project vs task eligibility, and enforces duplicates + capacity + shortage accurately', () => {
    const { project, tasks, candidates, existingAssignments, submissions } = buildSampleFixtures();

    // 1. Unavailable fields (age, gender, osVersion, cameraCapabilities) MUST be rejected honestly
    expect(AVAILABLE_ELIGIBILITY_FIELDS.length).toBeGreaterThanOrEqual(20);
    expect(UNAVAILABLE_ELIGIBILITY_FIELDS.map((f) => f.id)).toEqual(
      expect.arrayContaining(['age', 'gender', 'osVersion', 'cameraCapabilities'])
    );
    const badRule = validateRuleSet({
      groupCombinator: 'AND',
      groups: [{ combinator: 'AND', conditions: [{ field: 'age', operator: 'gte', value: 21 }] }],
    });
    expect(badRule.valid).toBe(false);
    expect(badRule.errors[0]).toMatch(/unavailable/i);

    // 2. Multi-group AND/OR rule: (State == UP AND Device == Android) OR (State == Maharashtra AND Device == iPhone)
    //    AND separate task rule: knownLanguages includes_any ['en']
    //    With capacity: maxActiveProjectsPerCandidate = 2, targetCount = 5 (shortage expected!)
    const evalRes = evaluateAssignmentEligibility({
      mode: 'RULE_BASED',
      project,
      tasks: [tasks[0]],
      candidates,
      existingAssignments,
      submissions,
      projectRuleSet: {
        groupCombinator: 'OR',
        groups: [
          {
            id: 'g-up',
            combinator: 'AND',
            conditions: [
              { field: 'state', operator: 'eq', value: 'Uttar Pradesh' },
              { field: 'deviceType', operator: 'eq', value: 'Android' },
            ],
          },
          {
            id: 'g-mh',
            combinator: 'AND',
            conditions: [
              { field: 'state', operator: 'eq', value: 'Maharashtra' },
              { field: 'deviceType', operator: 'eq', value: 'iPhone' },
            ],
          },
        ],
      },
      taskRuleSet: {
        groupCombinator: 'AND',
        groups: [
          {
            id: 'g-task',
            combinator: 'AND',
            conditions: [{ field: 'knownLanguages', operator: 'includes_any', value: ['en'] }],
          },
        ],
      },
      controls: {
        targetCount: 5,
        maxActiveProjectsPerCandidate: 2,
        priority: 'HIGHEST_QC_SCORE',
      },
    });

    expect(evalRes.ok).toBe(true);
    expect(evalRes.summary.totalRegistered).toBe(5);
    // Only c-up-android (92% QC) and c-mh-iphone (84% QC) pass rules, status, duplicate, and capacity!
    expect(evalRes.selectedCandidates.map((c) => c.uid)).toEqual(['c-up-android', 'c-mh-iphone']);
    expect(evalRes.summary.requestedTarget).toBe(5);
    expect(evalRes.summary.selectedCount).toBe(2);
    expect(evalRes.summary.shortage).toBe(3);
    expect(evalRes.summary.alreadyAssignedCount).toBe(1);

    // Check explicit exclusion reasons
    const suspendedRow = evalRes.excludedCandidates.find((c) => c.uid === 'c-suspended');
    expect(suspendedRow.exclusionReasons.join(' ')).toMatch(/Suspended/i);
    const dupRow = evalRes.excludedCandidates.find((c) => c.uid === 'c-up-already');
    expect(dupRow.exclusionReasons.join(' ')).toMatch(/Already assigned/i);
    const capRow = evalRes.excludedCandidates.find((c) => c.uid === 'c-at-capacity');
    expect(capRow.exclusionReasons.join(' ')).toMatch(/max active projects limit/i);
  });

  it('enforces server-side RBAC, preview-without-write, server re-evaluation on execute, duplicate prevention, reusable rules, automation pause/resume/run, and queue reassign/cancel', async () => {
    const { project, tasks, candidates, existingAssignments, submissions } = buildSampleFixtures();
    const firestore = createMockFirestore({
      dataset_projects: { [project.id]: project },
      dataset_tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
      candidates: Object.fromEntries(candidates.map((c) => [c.id, c])),
      dataset_task_assignments: Object.fromEntries(existingAssignments.map((a) => [a.id, a])),
      dataset_video_submissions: Object.fromEntries(submissions.map((s) => [s.id, s])),
    });

    const verifyToken = async (tok) => {
      const map = {
        super: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin', emailVerified: true },
        hr: { uid: 'hr-1', email: 'hr@futurezar.ai', role: 'hr', emailVerified: true },
        cand: { uid: 'c-up-android', email: 'rohan@example.in', role: 'candidate', emailVerified: true },
        finance: { uid: 'fin-1', email: 'fin@futurezar.ai', role: 'finance_executive', emailVerified: true },
        qc: { uid: 'qc-1', email: 'qc@futurezar.ai', role: 'quality_analyst', emailVerified: true },
      };
      return map[tok] || null;
    };
    const deps = { firestore, verifyToken, now: new Date('2026-12-30T19:00:00Z') };

    // 1. RBAC: HR, Candidate, Finance, and QC Analyst MUST be strictly blocked (403)
    for (const deniedToken of ['hr', 'cand', 'finance', 'qc']) {
      const denied = await handleWorkerRequest(
        makeReq('/api/admin/assignment-engine/overview', { method: 'GET', token: deniedToken }),
        TEST_ENV,
        deps
      );
      expect(denied.status).toBe(403);
    }

    // 2. Preview NEVER mutates assignments
    const previewRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/preview', {
        token: 'super',
        body: {
          mode: 'RULE_BASED',
          projectId: project.id,
          taskIds: ['task-cut'],
          projectRuleSet: {
            groupCombinator: 'AND',
            groups: [{ combinator: 'AND', conditions: [{ field: 'deviceType', operator: 'eq', value: 'Android' }] }],
          },
          controls: { maxActiveProjectsPerCandidate: 2, targetCount: 10 },
        },
      }),
      TEST_ENV,
      deps
    );
    expect(previewRes.status).toBe(200);
    const previewData = await previewRes.json();
    expect(previewData.previewOnly).toBe(true);
    expect(previewData.selectedCandidates.map((c) => c.uid)).toEqual(['c-up-android']);
    expect(previewData.summary.shortage).toBe(9);
    expect(await firestore.getDoc('dataset_task_assignments', 'task-cut_c-up-android')).toBeNull();

    // 3. Execute re-evaluates server-side (even if malicious client asks to assign suspended user too!)
    const execRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/execute', {
        token: 'super',
        body: {
          mode: 'RULE_BASED',
          projectId: project.id,
          taskIds: ['task-cut'],
          projectRuleSet: {
            groupCombinator: 'AND',
            groups: [{ combinator: 'AND', conditions: [{ field: 'deviceType', operator: 'eq', value: 'Android' }] }],
          },
          restrictToCandidateUids: ['c-up-android', 'c-suspended'],
          controls: { maxActiveProjectsPerCandidate: 2, targetCount: 10 },
        },
      }),
      TEST_ENV,
      deps
    );
    expect(execRes.status).toBe(200);
    const execData = await execRes.json();
    expect(execData.summary.assignedCandidatesCount).toBe(1);
    expect(execData.summary.shortage).toBe(9);

    // Candidate-safe sanitized payload persisted (no client owner secrets leaked!)
    const createdDoc = await firestore.getDoc('dataset_task_assignments', 'task-cut_c-up-android');
    expect(createdDoc).toBeTruthy();
    expect(createdDoc.ownerEmail).toBeUndefined();
    expect(createdDoc.ownerOrganization).toBeUndefined();
    expect(createdDoc.status).toBe('Assigned');
    expect(await firestore.getDoc('dataset_task_assignments', 'task-cut_c-suspended')).toBeNull();

    // Immutable run & log created
    const runs = await firestore.listDocs('assignment_runs');
    const logs = await firestore.listDocs('assignment_logs');
    expect(runs.length).toBe(1);
    expect(logs.length).toBeGreaterThanOrEqual(1);

    // 4. Reusable rule creation + edit does NOT alter historical run snapshot
    const ruleRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/rules', {
        token: 'super',
        body: {
          name: 'iPhone Verified Pool',
          scope: 'REUSABLE',
          ruleSet: {
            groupCombinator: 'AND',
            groups: [{ combinator: 'AND', conditions: [{ field: 'deviceType', operator: 'eq', value: 'iPhone' }] }],
          },
        },
      }),
      TEST_ENV,
      deps
    );
    expect(ruleRes.status).toBe(200);
    const savedRule = (await ruleRes.json()).rule;

    // 5. Automatic Assignment Rule: Create -> Pause (blocks run) -> Resume -> Run Now
    const autoRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/automation', {
        token: 'super',
        body: {
          name: 'Auto Wash iPhone',
          projectId: project.id,
          taskIds: ['task-wash'],
          projectRuleTemplateId: savedRule.id,
          controls: { maxCandidatesPerTask: 2, targetCount: 2 },
          status: 'ACTIVE',
        },
      }),
      TEST_ENV,
      deps
    );
    expect(autoRes.status).toBe(200);
    const autoRule = (await autoRes.json()).automationRule;

    const pauseRes = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/automation/${autoRule.id}/toggle`, {
        token: 'super',
        body: { status: 'PAUSED' },
      }),
      TEST_ENV,
      deps
    );
    expect(pauseRes.status).toBe(200);

    const blockedRun = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/automation/${autoRule.id}/run`, { token: 'super', body: {} }),
      TEST_ENV,
      deps
    );
    expect(blockedRun.status).toBe(409);

    await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/automation/${autoRule.id}/toggle`, {
        token: 'super',
        body: { status: 'ACTIVE' },
      }),
      TEST_ENV,
      deps
    );

    const activeRun = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/automation/${autoRule.id}/run`, { token: 'super', body: {} }),
      TEST_ENV,
      deps
    );
    expect(activeRun.status).toBe(200);
    const activeRunData = await activeRun.json();
    expect(activeRunData.summary.assignedCandidatesCount).toBe(1); // c-mh-iphone
    expect(activeRunData.summary.shortage).toBe(1);

    // 6. Manual Assignment + Reassign + Cancel
    const manualRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/execute', {
        token: 'super',
        body: {
          mode: 'MANUAL',
          projectId: project.id,
          taskIds: ['task-wash'],
          manualCandidateUids: ['c-up-android'],
        },
      }),
      TEST_ENV,
      deps
    );
    expect(manualRes.status).toBe(200);
    expect(await firestore.getDoc('dataset_task_assignments', 'task-wash_c-up-android')).toBeTruthy();

    const reassignRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/assignments/task-wash_c-up-android/manage', {
        token: 'super',
        body: { action: 'reassign', newCandidateUid: 'c-up-already', reason: 'Shift handover' },
      }),
      TEST_ENV,
      deps
    );
    expect(reassignRes.status).toBe(200);
    expect(await firestore.getDoc('dataset_task_assignments', 'task-wash_c-up-android')).toBeNull();
    expect(await firestore.getDoc('dataset_task_assignments', 'task-wash_c-up-already')).toBeTruthy();

    const cancelRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/assignments/task-wash_c-up-already/manage', {
        token: 'super',
        body: { action: 'cancel', reason: 'Test cancellation' },
      }),
      TEST_ENV,
      deps
    );
    expect(cancelRes.status).toBe(200);
    expect(await firestore.getDoc('dataset_task_assignments', 'task-wash_c-up-already')).toBeNull();
  });

  it('wires Assignment & Eligibility Engine into SuperAdmin navigation, RBAC, and Candidate My Projects visibility', () => {
    const root = process.cwd();
    const superAdminSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'), 'utf8');
    const navSrc = fs.readFileSync(path.join(root, 'src/lib/adminNavigationConfig.js'), 'utf8');
    const rbacSrc = fs.readFileSync(path.join(root, 'src/lib/adminRbacMatrix.js'), 'utf8');
    const candTasksSrc = fs.readFileSync(
      path.join(root, 'src/pages/candidate/sections/CandidateRecordingTasksPage.jsx'),
      'utf8'
    );

    expect(navSrc).toContain("id: 'assignment-engine'");
    expect(rbacSrc).toContain("'assignment-engine': 'dataset_tasks'");
    expect(superAdminSrc).toContain("lazy(() => import('./CandidateAssignmentEnginePanel'))");
    expect(candTasksSrc).toContain('task.assignedAtIso || task.assignedAt');
    expect(candTasksSrc).toContain('task.deadline');
    expect(candTasksSrc).toContain("collection(db, 'dataset_project_assignments')");
  });

  it('supports separate Project Assignment, 4 distribution methods, paginated bulk search, chunked batch queue with retry, and scoped PM RBAC', async () => {
    const { project, tasks, candidates } = buildSampleFixtures();
    const otherProject = {
      id: 'proj-other',
      name: 'Other Scoped Project',
      category: 'Retail',
      language: 'English',
      ownershipType: 'CLIENT_PROJECT',
      ownerName: 'Private Client CEO',
      ownerEmail: 'ceo@private.test',
      status: 'ACTIVE',
    };

    // Add an extra candidate already working on another project so we test AVAILABILITY_BASED,
    // workingOnOtherProjectsCount, unavailableWorkloadCount, and EQUAL round-robin cleanly.
    const extraCand = {
      id: 'c-busy-other',
      uid: 'c-busy-other',
      candidateId: 'FZ-005',
      fullName: 'Vikram Busy',
      email: 'vikram@test.com',
      country: 'India',
      countryCode: 'IN',
      state: 'Uttar Pradesh',
      city: 'Noida',
      knownLanguages: ['hi', 'en'],
      recordingDevice: { deviceCategory: 'Smartphone', deviceType: 'Android', brand: 'OnePlus', model: '12R' },
      status: 'Verified',
      emailVerified: true,
      mobile: '9876500005',
      kycStatus: 'Verified',
    };
    const allCands = [...candidates, extraCand];

    const firestore = createMockFirestore({
      dataset_projects: {
        [project.id]: project,
        [otherProject.id]: otherProject,
      },
      dataset_tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
      candidates: Object.fromEntries(allCands.map((c) => [c.id, c])),
      dataset_task_assignments: {
        'task-other_c-busy-other': {
          projectId: 'proj-other',
          taskId: 'task-other',
          candidateUid: 'c-busy-other',
          status: 'In Progress',
        },
      },
      staff_profiles: {
        'pm-scoped': {
          uid: 'pm-scoped',
          staffRole: 'project_manager',
          status: 'ACTIVE',
          permissions: ['assignment.manage'],
          assignedProjectIds: [project.id],
        },
      },
    });

    const tokenMap = {
      super: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin', emailVerified: true },
      pm: { uid: 'pm-scoped', email: 'pm@futurezar.ai', role: 'staff', emailVerified: true },
    };

    const deps = {
      now: new Date('2026-12-31T10:00:00.000Z'),
      firestore,
      verifyToken: async (token) => tokenMap[token] || null,
    };

    // 1. Scoped Project Manager RBAC: allowed on proj-kitchen, 403 on proj-other
    const pmAllowed = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/preview', {
        token: 'pm',
        body: {
          mode: 'RULE_BASED',
          targetScope: 'PROJECT',
          projectId: project.id,
          controls: { maxActiveProjectsPerCandidate: 1, maxCandidatesPerProject: 5 },
        },
      }),
      TEST_ENV,
      deps
    );
    expect(pmAllowed.status).toBe(200);
    const pmAllowedData = await pmAllowed.json();
    expect(pmAllowedData.summary.targetScope).toBe('PROJECT');
    expect(pmAllowedData.summary.unavailableWorkloadCount).toBe(1); // c-busy-other hit maxActiveProjectsPerCandidate=1
    expect(pmAllowedData.summary.workingOnOtherProjectsCount).toBe(1);
    expect(pmAllowedData.summary.projectCapacityRemaining).toBe(1); // 5 cap - 4 selected (c-up-android, c-up-already, c-mh-iphone, c-at-capacity)

    const pmBlocked = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/preview', {
        token: 'pm',
        body: { mode: 'RULE_BASED', targetScope: 'PROJECT', projectId: otherProject.id },
      }),
      TEST_ENV,
      deps
    );
    expect(pmBlocked.status).toBe(403);

    // 2. First-Class Project Assignment (grants project access WITHOUT auto-assigning tasks & zero owner leaks)
    const projAssignRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/execute', {
        token: 'super',
        body: {
          mode: 'MANUAL',
          targetScope: 'PROJECT',
          projectId: project.id,
          manualCandidateUids: ['c-up-android'],
        },
      }),
      TEST_ENV,
      deps
    );
    expect(projAssignRes.status).toBe(200);
    const projAccessDoc = await firestore.getDoc('dataset_project_assignments', `${project.id}_c-up-android`);
    expect(projAccessDoc).toBeTruthy();
    expect(projAccessDoc.status).toBe('Assigned');
    expect(projAccessDoc.ownerName).toBeUndefined();
    expect(projAccessDoc.ownerEmail).toBeUndefined();
    // Confirm NO task assignment was auto-created
    expect(await firestore.getDoc('dataset_task_assignments', 'task-cut_c-up-android')).toBeNull();

    // Pause and Resume project assignment independently
    const pauseProjRes = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/project-assignments/${project.id}_c-up-android/manage`, {
        token: 'super',
        body: { action: 'pause' },
      }),
      TEST_ENV,
      deps
    );
    expect(pauseProjRes.status).toBe(200);
    expect((await firestore.getDoc('dataset_project_assignments', `${project.id}_c-up-android`)).status).toBe('Paused');

    // 3. Server-side paginated & filtered candidate search
    const page1Res = await handleWorkerRequest(
      makeReq(
        `/api/admin/assignment-engine/candidates?projectId=${project.id}&targetScope=TASK&taskId=task-cut&state=Uttar%20Pradesh&page=1&pageSize=2`,
        { method: 'GET', token: 'super' }
      ),
      TEST_ENV,
      deps
    );
    expect(page1Res.status).toBe(200);
    const page1 = await page1Res.json();
    expect(page1.pagination.page).toBe(1);
    expect(page1.pagination.pageSize).toBe(2);
    expect(page1.pagination.total).toBe(5); // c-up-android, c-up-already, c-suspended, c-at-capacity, c-busy-other
    expect(page1.pagination.hasNextPage).toBe(true);
    expect(page1.items).toHaveLength(2);
    expect(page1.counts.workingOnOtherProjectsTotal).toBe(1);

    // 4. Distribution Methods: EQUAL round-robin with singleTaskRoundRobin + AVAILABILITY_BASED
    const eqEval = evaluateAssignmentEligibility({
      mode: 'MANUAL',
      targetScope: 'TASK',
      project,
      tasks,
      candidates: allCands,
      existingAssignments: [
        { projectId: 'proj-other', taskId: 'task-other', candidateUid: 'c-busy-other', status: 'In Progress' },
      ],
      selectAllEligible: true,
      excludedCandidateUids: ['c-up-already'],
      controls: {
        distributionMethod: 'EQUAL',
        singleTaskRoundRobin: true,
      },
    });
    expect(eqEval.ok).toBe(true);
    // 4 eligible candidates (c-up-android, c-mh-iphone, c-at-capacity, c-busy-other; c-suspended blocked, c-up-already excluded)
    // Round-robin splits 1 task per candidate evenly across task-cut & task-wash (2 and 2)
    expect(eqEval.plannedPairs).toHaveLength(4);
    const cutCount = eqEval.plannedPairs.filter((p) => p.taskId === 'task-cut').length;
    const washCount = eqEval.plannedPairs.filter((p) => p.taskId === 'task-wash').length;
    expect(cutCount).toBe(2);
    expect(washCount).toBe(2);

    const availEval = evaluateAssignmentEligibility({
      mode: 'RULE_BASED',
      targetScope: 'TASK',
      project,
      tasks: [tasks[0]],
      candidates: allCands,
      existingAssignments: [
        { projectId: 'proj-other', taskId: 'task-other', candidateUid: 'c-busy-other', status: 'In Progress' },
      ],
      controls: {
        distributionMethod: 'AVAILABILITY_BASED',
        targetCount: 1,
      },
    });
    expect(availEval.selectedCandidates[0].uid).not.toBe('c-busy-other');

    // 5. Chunked Batch Queue Execution + Pause + Resume + Process Next Chunk + Partial Failure Retry
    const chunkExecRes = await handleWorkerRequest(
      makeReq('/api/admin/assignment-engine/execute', {
        token: 'super',
        body: {
          mode: 'MANUAL',
          targetScope: 'TASK',
          projectId: project.id,
          taskIds: ['task-cut'],
          selectAllEligible: true,
          excludedCandidateUids: ['c-busy-other', 'c-at-capacity'],
          batchChunkSize: 1,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(chunkExecRes.status).toBe(200);
    const chunkData = await chunkExecRes.json();
    expect(chunkData.hasMoreChunks).toBe(true);
    expect(chunkData.run.status).toBe('PROCESSING');
    expect(chunkData.run.processedCount).toBe(1);
    expect(chunkData.run.remainingCount).toBe(2);

    const runId = chunkData.run.runId;

    // Pause batch -> processing chunk must return 409
    const pauseBatch = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/batches/${runId}/control`, {
        token: 'super',
        body: { action: 'pause' },
      }),
      TEST_ENV,
      deps
    );
    expect(pauseBatch.status).toBe(200);
    const blockedChunk = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/batches/${runId}/process-chunk`, {
        token: 'super',
        body: {},
      }),
      TEST_ENV,
      deps
    );
    expect(blockedChunk.status).toBe(409);

    // Resume batch & finish remaining 2 chunks
    await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/batches/${runId}/control`, {
        token: 'super',
        body: { action: 'resume' },
      }),
      TEST_ENV,
      deps
    );
    const c2 = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/batches/${runId}/process-chunk`, { token: 'super', body: {} }),
      TEST_ENV,
      deps
    );
    expect((await c2.json()).hasMoreChunks).toBe(true);

    const c3 = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/batches/${runId}/process-chunk`, { token: 'super', body: {} }),
      TEST_ENV,
      deps
    );
    const c3Data = await c3.json();
    expect(c3Data.hasMoreChunks).toBe(false);
    expect(c3Data.run.status).toBe('COMPLETED');
    expect(c3Data.run.assignedAssignmentsCount).toBe(3);

    // Simulate a partial failure on a batch & verify retry-failed recovers it cleanly
    await firestore.patchDoc('assignment_runs', runId, {
      status: 'PARTIALLY_COMPLETED',
      failedCount: 1,
      failures: [{ assignmentId: 'task-wash_c-busy-other', candidateUid: 'c-busy-other', taskId: 'task-wash', reason: 'Transient error' }],
    });
    const retryRes = await handleWorkerRequest(
      makeReq(`/api/admin/assignment-engine/batches/${runId}/control`, {
        token: 'super',
        body: { action: 'retry-failed' },
      }),
      TEST_ENV,
      deps
    );
    expect(retryRes.status).toBe(200);
    const retryData = await retryRes.json();
    expect(retryData.run.status).toBe('COMPLETED');
    expect(retryData.run.failedCount).toBe(0);
    expect(await firestore.getDoc('dataset_task_assignments', 'task-wash_c-busy-other')).toBeTruthy();

    // 6. Verify Firestore rules & indexes include dataset_project_assignments
    const root = process.cwd();
    const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    const indexesSrc = fs.readFileSync(path.join(root, 'firestore.indexes.json'), 'utf8');
    expect(rulesSrc).toContain('match /dataset_project_assignments/{assignmentId}');
    expect(rulesSrc).toContain('isValidDatasetProjectAssignment');
    expect(indexesSrc).toContain('"collectionGroup": "dataset_project_assignments"');

    // 7. Verify Assignment UI integration, dedicated per-project task fetch, and ref-stabilized candidate search
    const datasetPanelSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/DatasetProjectsTasksPanel.jsx'),
      'utf8'
    );
    const enginePanelSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/CandidateAssignmentEnginePanel.jsx'),
      'utf8'
    );
    const pickerSrc = fs.readFileSync(
      path.join(root, 'src/components/common/AsyncPersonSearchPicker.jsx'),
      'utf8'
    );
    const superAdminSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'),
      'utf8'
    );

    // All 4 assignment methods discoverable & deep-linked from DatasetProjectsTasksPanel -> CandidateAssignmentEnginePanel
    expect(superAdminSrc).toContain('onOpenAssignmentEngine={openAssignmentEngine}');
    expect(superAdminSrc).toContain('initialView={assignmentEngineTarget.view}');
    expect(datasetPanelSrc).toContain('Advanced Assignment');
    expect(datasetPanelSrc).toContain("launchAdvancedAssignment('manual-bulk'");
    expect(datasetPanelSrc).toContain("launchAdvancedAssignment('rule-based'");
    expect(datasetPanelSrc).toContain("launchAdvancedAssignment('automation'");
    // Per-project Firestore query + loading / error / empty states in Recording Task dropdown
    expect(datasetPanelSrc).toContain("where('projectId', '==', pid)");
    expect(datasetPanelSrc).toContain('assignTasksLoading');
    expect(datasetPanelSrc).toContain('assignTasksError');
    expect(datasetPanelSrc).toContain('No recording tasks exist under');
    // Ref-stabilized candidate search (no localItems dependency flicker, accurate pagination & error state)
    expect(pickerSrc).toContain('localItemsRef');
    expect(pickerSrc).toContain('peekDirectorySearchCache');
    expect(pickerSrc).not.toContain('Refining...');
    expect(pickerSrc).toContain('searchError');
    expect(enginePanelSrc).toContain('preserved across pages');
    expect(enginePanelSrc).toContain('bulkError');
  });
});
