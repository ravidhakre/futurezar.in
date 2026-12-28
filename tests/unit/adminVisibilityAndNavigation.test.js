import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_DIRECTORY_VIEWS,
  computeCandidateDirectoryCounts,
  computeSuperAdminOverviewMetrics,
  filterCandidatesByDirectoryView,
  isCandidatePendingVerification,
  isCandidateRejectedOrSuspended,
  isCandidateVerified,
  sortCandidatesNewestFirst,
} from '../../src/services/candidateDirectoryHelper';

describe('FutureZar — Candidate Admin Visibility, Data Accuracy & Dashboard Navigation', () => {
  const sampleCandidates = [
    {
      id: 'uid-brand-new',
      uid: 'uid-brand-new',
      fullName: 'Brand New Candidate',
      email: 'new@example.in',
      mobile: '9876543210',
      city: 'Jaipur',
      state: 'Rajasthan',
      createdAtIso: null, // Newly written serverTimestamp not yet resolved
    },
    {
      id: 'uid-pending-hr',
      uid: 'uid-pending-hr',
      fullName: 'Asha Pending',
      email: 'asha@example.in',
      mobile: '9811111111',
      city: 'Pune',
      state: 'Maharashtra',
      lifecycleState: 'HR Verification',
      assignedStaffUid: 'hr-1',
      assignedStaffName: 'HR Priya',
      createdAtIso: '2026-12-28T09:00:00Z',
    },
    {
      id: 'uid-verified',
      uid: 'uid-verified',
      fullName: 'Rohan Verified',
      email: 'rohan@example.in',
      mobile: '9822222222',
      city: 'Bengaluru',
      state: 'Karnataka',
      lifecycleState: 'Work Active',
      assignedStaffUid: 'hr-1',
      assignedStaffName: 'HR Priya',
      createdAtIso: '2026-12-27T08:00:00Z',
    },
    {
      id: 'uid-rejected',
      uid: 'uid-rejected',
      fullName: 'Vikram Suspended',
      email: 'vikram@example.in',
      mobile: '9833333333',
      city: 'Delhi',
      state: 'Delhi',
      lifecycleState: 'Suspended',
      createdAtIso: '2026-12-26T08:00:00Z',
    },
  ];

  it('classifies newly registered candidates accurately across All, Pending Verification, Verified, and Rejected/Suspended views', () => {
    expect(CANDIDATE_DIRECTORY_VIEWS.map((v) => v.id)).toEqual([
      'ALL',
      'PENDING_VERIFICATION',
      'VERIFIED',
      'REJECTED_SUSPENDED',
    ]);

    expect(isCandidatePendingVerification(sampleCandidates[0])).toBe(true);
    expect(isCandidatePendingVerification(sampleCandidates[1])).toBe(true);
    expect(isCandidateVerified(sampleCandidates[2])).toBe(true);
    expect(isCandidateRejectedOrSuspended(sampleCandidates[3])).toBe(true);

    const counts = computeCandidateDirectoryCounts(sampleCandidates);
    expect(counts).toEqual({
      all: 4,
      pendingVerification: 2,
      verified: 1,
      rejectedSuspended: 1,
      assigned: 2,
      unassigned: 2,
    });

    // Newly registered candidate with pending serverTimestamp sorts to row #1 (never hidden!)
    const allSorted = filterCandidatesByDirectoryView(sampleCandidates, { view: 'ALL' });
    expect(allSorted.map((c) => c.id)).toEqual([
      'uid-brand-new',
      'uid-pending-hr',
      'uid-verified',
      'uid-rejected',
    ]);

    // Pending Verification includes brand new candidate immediately
    const pendingList = filterCandidatesByDirectoryView(sampleCandidates, {
      view: 'PENDING_VERIFICATION',
    });
    expect(pendingList.map((c) => c.id)).toEqual(['uid-brand-new', 'uid-pending-hr']);

    // Verified view
    expect(
      filterCandidatesByDirectoryView(sampleCandidates, { view: 'VERIFIED' }).map((c) => c.id)
    ).toEqual(['uid-verified']);

    // Rejected/Suspended view
    expect(
      filterCandidatesByDirectoryView(sampleCandidates, { view: 'REJECTED_SUSPENDED' }).map((c) => c.id)
    ).toEqual(['uid-rejected']);

    // Unassigned filter
    expect(
      filterCandidatesByDirectoryView(sampleCandidates, { view: 'ALL', assignmentFilter: 'UNASSIGNED' }).map(
        (c) => c.id
      )
    ).toEqual(['uid-brand-new', 'uid-rejected']);

    // Search matches candidate by email, city, or UID
    expect(
      filterCandidatesByDirectoryView(sampleCandidates, { view: 'ALL', search: 'jaipur' }).map((c) => c.id)
    ).toEqual(['uid-brand-new']);
    expect(sortCandidatesNewestFirst(sampleCandidates)[0].id).toBe('uid-brand-new');
  });

  it('computes Super Admin overview metrics identically to destination listing pages', () => {
    const metrics = computeSuperAdminOverviewMetrics({
      candidates: sampleCandidates,
      staff: [
        { uid: 'hr-1', staffRole: 'hr_executive', status: 'ACTIVE' },
        { uid: 'qc-1', staffRole: 'quality_analyst', status: 'INACTIVE' },
      ],
      tasks: [
        { assigneeUid: 'hr-1', status: 'In Progress' },
        { assigneeUid: 'hr-1', status: 'Approved' },
      ],
      datasetProjects: [
        { id: 'p1', status: 'ACTIVE' },
        { id: 'p2', status: 'PAUSED' },
      ],
      datasetTasks: [
        { id: 't1', status: 'ACTIVE' },
        { id: 't2', status: 'ACTIVE' },
        { id: 't3', status: 'CLOSED' },
      ],
      kycSubmissions: [{ submissionStatus: 'SUBMITTED' }, { submissionStatus: 'APPROVED' }],
      supportTickets: [{ status: 'OPEN' }, { status: 'CLOSED' }],
      vendors: [{ id: 'v1' }],
      corporateClients: [{ id: 'c1' }, { id: 'c2' }],
      workReportBatches: [{ id: 'b1' }],
    });

    const dirCounts = computeCandidateDirectoryCounts(sampleCandidates);
    expect(metrics.totalCandidates).toBe(dirCounts.all);
    expect(metrics.pendingVerification).toBe(dirCounts.pendingVerification);
    expect(metrics.verifiedCandidates).toBe(dirCounts.verified);
    expect(metrics.assignedCandidates).toBe(dirCounts.assigned);
    expect(metrics.unassignedCandidates).toBe(dirCounts.unassigned);
    expect(metrics.totalStaff).toBe(2);
    expect(metrics.activeStaff).toBe(1);
    expect(metrics.hrPendingTasks).toBe(1);
    expect(metrics.pendingKyc).toBe(1);
    expect(metrics.pendingSupport).toBe(1);
    expect(metrics.completionPct).toBe('50%');
    expect(metrics.totalDatasetProjects).toBe(2);
    expect(metrics.totalDatasetTasks).toBe(3);
    expect(metrics.totalVendors).toBe(1);
    expect(metrics.totalCorporateClients).toBe(2);
  });

  it('wires clickable navigation on every Super Admin overview KPI card and workspace hub card', () => {
    const root = process.cwd();
    const dashboardSrc = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'),
      'utf8'
    );
    const cardSrc = fs.readFileSync(path.join(root, 'src/components/common/Card.jsx'), 'utf8');
    const authSrc = fs.readFileSync(path.join(root, 'src/lib/firebaseAuth.js'), 'utf8');
    const datasetSvcSrc = fs.readFileSync(
      path.join(root, 'src/services/datasetProjectsService.js'),
      'utf8'
    );

    // KpiCard renders full clickable <button> with cursor-pointer when onClick is supplied
    expect(cardSrc).toContain('if (isClickable)');
    expect(cardSrc).toContain('cursor-pointer');

    // Every single required dashboard KPI navigates to its exact destination view/tab
    expect(dashboardSrc).toContain("onClick={() => openCandidatesView('ALL', 'ALL')}");
    expect(dashboardSrc).toContain("onClick={() => openCandidatesView('PENDING_VERIFICATION', 'ALL')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('staff')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('hr')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('kyc')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('support')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('reports')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('dataset-projects')}");
    expect(dashboardSrc).toContain("onClick={() => setActiveTab('report-upload')}");
    expect(dashboardSrc).toContain("setActiveTab('vendors')");
    expect(dashboardSrc).toContain("setActiveTab('corporate')");

    // Registration persistence fallback + self-healing recovery + task creation rules fallback present
    expect(authSrc).toContain('export async function persistCandidateProfileDocuments');
    expect(authSrc).toContain('export async function ensureCandidateProfileDocument');
    expect(datasetSvcSrc).toContain('fallbackWithoutVersion');
  });
});
