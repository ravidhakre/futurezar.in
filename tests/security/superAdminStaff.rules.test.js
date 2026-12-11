import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'futurezar-b9ba2';
let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // Seed active HR Executive, deactivated HR Executive, Team Leader, Employee, Candidate A (assigned), Candidate B (unassigned), Team, Task
    await setDoc(doc(db, 'staff_profiles', 'hr-exec-1'), {
      uid: 'hr-exec-1',
      email: 'hr1@futurezar.ai',
      fullName: 'HR One',
      staffRole: 'hr_executive',
      designation: 'HR Executive',
      department: 'Human Resources',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'staff_profiles', 'hr-exec-inactive'), {
      uid: 'hr-exec-inactive',
      email: 'hr.off@futurezar.ai',
      fullName: 'HR Off',
      staffRole: 'hr_executive',
      status: 'INACTIVE',
    });
    await setDoc(doc(db, 'staff_profiles', 'tl-1'), {
      uid: 'tl-1',
      email: 'tl1@futurezar.ai',
      fullName: 'Team Lead One',
      staffRole: 'team_leader',
      teamId: 'team-west',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'staff_profiles', 'emp-1'), {
      uid: 'emp-1',
      email: 'emp1@futurezar.ai',
      fullName: 'Employee One',
      staffRole: 'employee',
      teamId: 'team-west',
      teamLeaderUid: 'tl-1',
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'teams', 'team-west'), {
      name: 'West Ops',
      department: 'Operations',
      teamLeaderUid: 'tl-1',
      memberUids: ['tl-1', 'emp-1'],
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'teams', 'team-east'), {
      name: 'East Ops',
      department: 'Operations',
      teamLeaderUid: 'tl-2',
      memberUids: ['tl-2'],
      status: 'ACTIVE',
    });
    await setDoc(doc(db, 'candidates', 'cand-a'), {
      uid: 'cand-a',
      fullName: 'Candidate A',
      email: 'canda@futurezar.ai',
      assignedHrUid: 'hr-exec-1',
      assignedTeamLeaderUid: 'tl-1',
      lifecycleState: 'Registration Pending',
    });
    await setDoc(doc(db, 'candidates', 'cand-b'), {
      uid: 'cand-b',
      fullName: 'Candidate B',
      email: 'candb@futurezar.ai',
      assignedHrUid: 'hr-exec-inactive',
      lifecycleState: 'Registration Pending',
    });
    await setDoc(doc(db, 'tasks', 'task-emp-1'), {
      title: 'Verify Field Batch',
      assigneeUid: 'emp-1',
      teamId: 'team-west',
      teamLeaderUid: 'tl-1',
      priority: 'High',
      status: 'Assigned',
    });
    await setDoc(doc(db, 'tasks', 'task-other'), {
      title: 'East Audit',
      assigneeUid: 'emp-2',
      teamId: 'team-east',
      teamLeaderUid: 'tl-2',
      priority: 'Low',
      status: 'Assigned',
    });
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

describe('FutureZar Super Admin, Staff, Team, Task & Candidate Assignment Security Rules', () => {
  it('allows ONLY Super Admin to create/modify staff_profiles, custom_roles, teams, and candidate assignments', async () => {
    const saDb = testEnv.authenticatedContext('L7O5XoEAjMOJdtvh6OkXw13DC8d2', { role: 'super_admin' }).firestore();
    const adminDb = testEnv.authenticatedContext('admin-1', { role: 'admin' }).firestore();
    const empDb = testEnv.authenticatedContext('emp-1').firestore();

    await assertSucceeds(
      setDoc(doc(saDb, 'staff_profiles', 'new-staff'), { uid: 'new-staff', staffRole: 'employee', status: 'ACTIVE' })
    );
    await assertSucceeds(
      setDoc(doc(saDb, 'custom_roles', 'qa_lead'), { name: 'QA Lead', permissions: ['tasks.view_own'] })
    );
    await assertSucceeds(
      updateDoc(doc(saDb, 'candidates', 'cand-b'), { assignedHrUid: 'hr-exec-1', assignedHrName: 'HR One' })
    );

    // Non-Super-Admin (even admin or employee) cannot write staff_profiles, custom_roles, teams, or assign candidates
    await assertFails(
      setDoc(doc(empDb, 'staff_profiles', 'emp-1'), { uid: 'emp-1', staffRole: 'super_admin', status: 'ACTIVE' })
    );
    await assertFails(
      updateDoc(doc(empDb, 'staff_profiles', 'emp-1'), { staffRole: 'hr_manager' })
    );
    await assertFails(
      setDoc(doc(adminDb, 'staff_profiles', 'hack-staff'), { uid: 'hack-staff', staffRole: 'hr_executive', status: 'ACTIVE' })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'candidates', 'cand-b'), { assignedHrUid: 'hr-exec-other' })
    );
    await assertFails(
      setDoc(doc(adminDb, 'teams', 'team-rogue'), { name: 'Rogue' })
    );
  });

  it('scopes HR Executives strictly to assigned candidates and blocks deactivated HR staff', async () => {
    const hr1Db = testEnv.authenticatedContext('hr-exec-1').firestore();
    const hrOffDb = testEnv.authenticatedContext('hr-exec-inactive').firestore();

    // Active HR Executive can read and add screeningNotes to assigned cand-a
    await assertSucceeds(getDoc(doc(hr1Db, 'candidates', 'cand-a')));
    await assertSucceeds(
      updateDoc(doc(hr1Db, 'candidates', 'cand-a'), { screeningNotes: 'Call completed', onboardingStage: 'Contact Verified' })
    );

    // Active HR Executive CANNOT read or modify unassigned cand-b, nor reassign cand-a
    await assertFails(getDoc(doc(hr1Db, 'candidates', 'cand-b')));
    await assertFails(updateDoc(doc(hr1Db, 'candidates', 'cand-a'), { assignedHrUid: 'other' }));

    // Deactivated HR Executive CANNOT read even their previously assigned candidate
    await assertFails(getDoc(doc(hrOffDb, 'candidates', 'cand-b')));
  });

  it('scopes Team Leaders strictly to their authorized team, members, tasks, and assigned candidates', async () => {
    const tlDb = testEnv.authenticatedContext('tl-1').firestore();

    await assertSucceeds(getDoc(doc(tlDb, 'teams', 'team-west')));
    await assertSucceeds(getDoc(doc(tlDb, 'staff_profiles', 'emp-1')));
    await assertSucceeds(getDoc(doc(tlDb, 'tasks', 'task-emp-1')));
    await assertSucceeds(getDoc(doc(tlDb, 'candidates', 'cand-a')));

    // Denied unauthorized team, tasks, and candidates
    await assertFails(getDoc(doc(tlDb, 'teams', 'team-east')));
    await assertFails(getDoc(doc(tlDb, 'tasks', 'task-other')));
    await assertFails(getDoc(doc(tlDb, 'candidates', 'cand-b')));
  });

  it('allows Employees to submit own tasks but blocks self-approval, deletion, and other employees tasks', async () => {
    const empDb = testEnv.authenticatedContext('emp-1').firestore();
    const saDb = testEnv.authenticatedContext('L7O5XoEAjMOJdtvh6OkXw13DC8d2', { role: 'super_admin' }).firestore();

    await assertSucceeds(getDoc(doc(empDb, 'tasks', 'task-emp-1')));
    await assertSucceeds(
      updateDoc(doc(empDb, 'tasks', 'task-emp-1'), { status: 'In Progress', workSubmissionNotes: 'Working' })
    );
    await assertSucceeds(
      updateDoc(doc(empDb, 'tasks', 'task-emp-1'), { status: 'Submitted', workSubmissionNotes: 'Done' })
    );

    // Employee CANNOT approve own task, change priority, delete task, or read other task
    await assertFails(updateDoc(doc(empDb, 'tasks', 'task-emp-1'), { status: 'Approved' }));
    await assertFails(updateDoc(doc(empDb, 'tasks', 'task-emp-1'), { priority: 'Low' }));
    await assertFails(deleteDoc(doc(empDb, 'tasks', 'task-emp-1')));
    await assertFails(getDoc(doc(empDb, 'tasks', 'task-other')));

    // Super Admin CAN review and approve submitted task
    await assertSucceeds(
      updateDoc(doc(saDb, 'tasks', 'task-emp-1'), { status: 'Approved', reviewNotes: 'Verified' })
    );
  });
});
