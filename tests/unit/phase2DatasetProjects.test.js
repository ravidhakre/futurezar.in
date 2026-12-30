import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DATASET_ASSIGNMENT_STATUSES,
  DATASET_CATEGORIES,
  DATASET_CATEGORY_OPTIONS,
  OTHER_DATASET_CATEGORY,
  PROJECT_OWNERSHIP_TYPES,
  buildCandidateSafeAssignmentPayload,
  buildDatasetAssignmentId,
  computeDatasetSummaryMetrics,
  filterCandidateAssignments,
  formatProjectLanguagesString,
  parseProjectLanguageCodes,
  resolveDatasetProjectCategory,
  resolveProjectOwnershipType,
  validateDatasetProjectInput,
  validateDatasetTaskInput,
} from '../../src/services/datasetProjectsService';
import { CANDIDATE_ROUTE_MAP } from '../../src/pages/candidate/CandidatePortal';

const root = process.cwd();

describe('FutureZar Phase 2 — Dataset Projects, Tasks & Assignments Unit Tests', () => {
  it('supports both ownership types and defaults legacy records without ownershipType to CLIENT_PROJECT', () => {
    expect(PROJECT_OWNERSHIP_TYPES).toEqual(['FUTUREZAR_OWNED_DATASET', 'CLIENT_PROJECT']);
    expect(resolveProjectOwnershipType({})).toBe('CLIENT_PROJECT');
    expect(resolveProjectOwnershipType(null)).toBe('CLIENT_PROJECT');
    expect(resolveProjectOwnershipType({ ownershipType: '' })).toBe('CLIENT_PROJECT');
    expect(resolveProjectOwnershipType({ ownershipType: 'CLIENT_PROJECT' })).toBe('CLIENT_PROJECT');
    expect(resolveProjectOwnershipType({ ownershipType: 'FUTUREZAR_OWNED_DATASET' })).toBe(
      'FUTUREZAR_OWNED_DATASET'
    );
  });

  it('generates deterministic assignment document IDs to prevent duplicate task assignments', () => {
    expect(buildDatasetAssignmentId('task_01', 'cand_abc')).toBe('task_01_cand_abc');
    expect(() => buildDatasetAssignmentId('', 'cand_abc')).toThrow();
    expect(() => buildDatasetAssignmentId('task_01', '')).toThrow();
  });

  it('validates dataset project and task inputs strictly', () => {
    const badProj = validateDatasetProjectInput({
      name: 'Hi',
      description: 'Short',
      category: '',
      language: '',
      instructions: 'Short',
      ownershipType: 'UNKNOWN',
      status: 'INVALID',
      deadline: '2026/12/31',
    });
    expect(badProj.valid).toBe(false);
    expect(badProj.errors.name).toBeTruthy();
    expect(badProj.errors.ownershipType).toBeTruthy();
    expect(badProj.errors.deadline).toBeTruthy();

    const goodProj = validateDatasetProjectInput({
      name: 'Indian Kitchen POV Dataset v1',
      description: 'Structured kitchen manipulation video dataset owned by FutureZar.',
      category: 'Household Activities',
      language: 'Hindi',
      instructions: 'Record well-lit countertop utensil sorting in 1080p landscape.',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      status: 'ACTIVE',
      deadline: '2027-01-31',
    });
    expect(goodProj.valid).toBe(true);

    const badTask = validateDatasetTaskInput({
      title: 'A',
      instructions: 'Too short',
      language: '',
      expectedDurationMinutes: 0,
      status: 'WRONG',
    });
    expect(badTask.valid).toBe(false);

    const goodTask = validateDatasetTaskInput({
      title: 'Utensil Sorting 15-Min Session',
      instructions: 'Capture 15 minutes of natural kitchen utensil arrangement with clear daylight.',
      language: 'Hindi',
      expectedDurationMinutes: 15,
      status: 'ACTIVE',
      deadline: '2027-01-20',
    });
    expect(goodTask.valid).toBe(true);
  });

  it('strips sensitive client owner fields when building candidate-safe task assignments', () => {
    const project = {
      id: 'proj_client_1',
      name: 'Retail Shelf Audit',
      category: 'Retail & Merchandising',
      language: 'English',
      ownershipType: 'CLIENT_PROJECT',
      ownerName: 'Confidential VP',
      ownerOrganization: 'Secret Client Corp',
      ownerEmail: 'vp@secret-client.com',
      instructions: 'Project instructions',
    };
    const task = {
      id: 'task_101',
      title: 'Aisle Scan Task',
      instructions: 'Walk aisle smoothly in 1080p.',
      language: 'English',
      expectedDurationMinutes: 20,
      ownershipType: 'CLIENT_PROJECT',
    };
    const candidate = {
      uid: 'cand_1',
      candidateId: 'FZ-CAN-001',
      fullName: 'Aarav Kulkarni',
      email: 'aarav@example.in',
    };

    const payload = buildCandidateSafeAssignmentPayload({
      project,
      task,
      candidate,
      actorUid: 'super_1',
      actorEmail: 'srynmanagement@gmail.com',
    });

    expect(payload.ownershipType).toBe('CLIENT_PROJECT');
    expect(payload.status).toBe('Assigned');
    expect(payload.qcStatus).toBe('NOT_SUBMITTED');
    expect(payload.approvalStatus).toBe('Pending');
    expect(payload).not.toHaveProperty('ownerName');
    expect(payload).not.toHaveProperty('ownerOrganization');
    expect(payload).not.toHaveProperty('ownerEmail');
  });

  it('computes dataset summary metrics and filters candidate assignments across all statuses', () => {
    expect(DATASET_ASSIGNMENT_STATUSES).toEqual([
      'Pending',
      'Assigned',
      'In Progress',
      'Submitted',
      'Revision Requested',
      'Rejected',
      'Completed',
    ]);

    const projects = [
      { id: 'p1', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'ACTIVE' },
      { id: 'p2', status: 'PAUSED' }, // legacy record -> treated as CLIENT_PROJECT
    ];
    const tasks = [
      { id: 't1', projectId: 'p1', status: 'ACTIVE' },
      { id: 't2', projectId: 'p2', status: 'CLOSED' },
    ];
    const assignments = [
      { id: 'a1', taskTitle: 'Kitchen POV', projectName: 'Home AI', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'Assigned', language: 'Hindi' },
      { id: 'a2', taskTitle: 'Shelf Walk', projectName: 'Retail', status: 'Completed', language: 'English' },
    ];

    const m = computeDatasetSummaryMetrics({ projects, tasks, assignments });
    expect(m.totalProjects).toBe(2);
    expect(m.ownedProjects).toBe(1);
    expect(m.clientProjects).toBe(1);
    expect(m.activeProjects).toBe(1);
    expect(m.totalTasks).toBe(2);
    expect(m.activeTasks).toBe(1);
    expect(m.totalAssignments).toBe(2);
    expect(m.completedAssignments).toBe(1);

    expect(filterCandidateAssignments(assignments, { status: 'Assigned' }).map((a) => a.id)).toEqual(['a1']);
    expect(filterCandidateAssignments(assignments, { ownershipType: 'CLIENT_PROJECT' }).map((a) => a.id)).toEqual(['a2']);
    expect(filterCandidateAssignments(assignments, { search: 'kitchen' }).map((a) => a.id)).toEqual(['a1']);
  });

  it('lazy-loads Phase 2 modules in SuperAdminDashboard and CandidatePortal without adding eager root listeners', () => {
    const superAdminSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'),
      'utf8'
    );
    const navConfigSrc = fs.readFileSync(
      path.join(root, 'src/lib/adminNavigationConfig.js'),
      'utf8'
    );
    const candidatePortalSrc = fs.readFileSync(
      path.join(root, 'src/pages/candidate/CandidatePortal.jsx'),
      'utf8'
    );

    expect(navConfigSrc).toContain("id: 'projects-operations'");
    expect(navConfigSrc).toContain("id: 'dataset-projects'");
    expect(navConfigSrc).toContain("id: 'client-dataset-projects'");
    expect(superAdminSrc).toContain("lazy(() => import('./DatasetProjectsTasksPanel'))");
    expect(superAdminSrc).not.toContain("collection(db, 'dataset_projects')");
    expect(superAdminSrc).not.toContain("collection(db, 'dataset_tasks')");

    expect(CANDIDATE_ROUTE_MAP['/candidate/tasks']).toBe('recording-tasks');
    expect(candidatePortalSrc).toContain("lazy(() => import('./sections/CandidateRecordingTasksPage'))");
    expect(candidatePortalSrc).not.toContain("collection(db, 'dataset_task_assignments')");
  });

  it('supports Other custom project categories and India + Worldwide multi-select project languages', () => {
    expect(DATASET_CATEGORY_OPTIONS).toEqual([...DATASET_CATEGORIES, OTHER_DATASET_CATEGORY]);
    expect(resolveDatasetProjectCategory('Household Activities', 'Ignored')).toBe('Household Activities');
    expect(resolveDatasetProjectCategory(OTHER_DATASET_CATEGORY, '  Healthcare & Clinical AI  ')).toBe(
      'Healthcare & Clinical AI'
    );
    expect(resolveDatasetProjectCategory(OTHER_DATASET_CATEGORY, '   ')).toBe('');

    const codes = parseProjectLanguageCodes('English, Hindi, Spanish, Arabic, Manipuri (Meitei)');
    expect(codes).toEqual(['en', 'hi', 'es', 'ar', 'mni']);
    expect(formatProjectLanguagesString(codes)).toBe('English, Hindi, Spanish, Arabic, Manipuri');
    expect(parseProjectLanguageCodes('')).toEqual(['en']);
    expect(formatProjectLanguagesString(['ja', 'ta', 'fr', 'ta'])).toBe('Japanese, Tamil, French');

    const panelSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/DatasetProjectsTasksPanel.jsx'),
      'utf8'
    );
    expect(panelSrc).toContain('detailProjectTasks');
    expect(panelSrc).toContain('tasks.filter((t) => t.projectId === activeDetailProject.id)');
    expect(panelSrc).toContain('openProjectTasksTab');
    expect(panelSrc).toContain('Project Tasks ({detailProjectTasks.length})');
  });
});
