/**
 * FutureZar — Shared Candidate Classification & Super Admin Dashboard Metrics Helper
 *
 * Single source of truth for candidate views (All, Pending Verification, Verified,
 * Rejected/Suspended, Assigned/Unassigned) and Super Admin Overview KPI counters so
 * dashboard metrics and their destination listing pages ALWAYS match 100%.
 */

export const CANDIDATE_DIRECTORY_VIEWS = [
  { id: 'ALL', label: 'All Candidates' },
  { id: 'PENDING_VERIFICATION', label: 'Pending Verification' },
  { id: 'VERIFIED', label: 'Verified Candidates' },
  { id: 'REJECTED_SUSPENDED', label: 'Rejected / Suspended' },
];

export const CANDIDATE_ASSIGNMENT_FILTERS = [
  { id: 'ALL', label: 'All Allocations' },
  { id: 'UNASSIGNED', label: 'Unassigned' },
  { id: 'ASSIGNED', label: 'Assigned' },
];

export const VERIFIED_CANDIDATE_STATES = [
  'Approved',
  'Training Active',
  'Training Completed',
  'Work Active',
  'Active',
];

export const REJECTED_SUSPENDED_CANDIDATE_STATES = ['Rejected', 'Suspended'];

export function isCandidateVerified(candidate = {}) {
  return VERIFIED_CANDIDATE_STATES.includes(String(candidate?.lifecycleState || '').trim());
}

export function isCandidateRejectedOrSuspended(candidate = {}) {
  return REJECTED_SUSPENDED_CANDIDATE_STATES.includes(String(candidate?.lifecycleState || '').trim());
}

/**
 * Any newly registered candidate whose lifecycleState is missing, 'Registration Pending',
 * 'HR Verification', 'Under Review', 'KYC Pending', or 'Agreement Pending' (i.e. not yet
 * Verified and not Rejected/Suspended) belongs in Pending Verification so no newly registered
 * candidate is ever silently dropped from admin queues.
 */
export function isCandidatePendingVerification(candidate = {}) {
  if (isCandidateVerified(candidate)) return false;
  if (isCandidateRejectedOrSuspended(candidate)) return false;
  return true;
}

export function isCandidateAssignedToStaff(candidate = {}) {
  return Boolean(candidate?.assignedStaffUid || candidate?.assignedHrUid);
}

/**
 * Sorts candidates newest-first without ever burying brand-new registrations whose
 * Firestore serverTimestamp is momentarily pending resolution.
 */
export function sortCandidatesNewestFirst(candidates = []) {
  return [...candidates].sort((a, b) => {
    const aIso = a?.createdAtIso || a?.updatedAtIso || '';
    const bIso = b?.createdAtIso || b?.updatedAtIso || '';
    if (!aIso && bIso) return -1; // Pending serverTimestamp (just created) floats to top
    if (aIso && !bIso) return 1;
    return String(bIso).localeCompare(String(aIso));
  });
}

export function filterCandidatesByDirectoryView(
  candidates = [],
  { view = 'ALL', assignmentFilter = 'ALL', search = '' } = {}
) {
  const q = String(search || '').trim().toLowerCase();
  const filtered = candidates.filter((c) => {
    if (view === 'PENDING_VERIFICATION' && !isCandidatePendingVerification(c)) return false;
    if (view === 'VERIFIED' && !isCandidateVerified(c)) return false;
    if (view === 'REJECTED_SUSPENDED' && !isCandidateRejectedOrSuspended(c)) return false;

    const assigned = isCandidateAssignedToStaff(c);
    if (assignmentFilter === 'ASSIGNED' && !assigned) return false;
    if (assignmentFilter === 'UNASSIGNED' && assigned) return false;

    if (q) {
      const hay = `${c.fullName || ''} ${c.email || ''} ${c.mobile || ''} ${c.city || ''} ${c.state || ''} ${
        c.candidateId || ''
      } ${c.uid || c.id || ''} ${c.assignedStaffName || c.assignedHrName || ''} ${
        c.assignedProjectName || ''
      } ${c.lifecycleState || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return sortCandidatesNewestFirst(filtered);
}

export function computeCandidateDirectoryCounts(candidates = []) {
  let pendingVerification = 0;
  let verified = 0;
  let rejectedSuspended = 0;
  let assigned = 0;
  let unassigned = 0;

  for (const c of candidates) {
    if (isCandidateVerified(c)) verified += 1;
    else if (isCandidateRejectedOrSuspended(c)) rejectedSuspended += 1;
    else pendingVerification += 1;

    if (isCandidateAssignedToStaff(c)) assigned += 1;
    else unassigned += 1;
  }

  return {
    all: candidates.length,
    pendingVerification,
    verified,
    rejectedSuspended,
    assigned,
    unassigned,
  };
}

export function computeSuperAdminOverviewMetrics({
  candidates = [],
  staff = [],
  tasks = [],
  datasetProjects = [],
  datasetTasks = [],
  kycSubmissions = [],
  supportTickets = [],
  vendors = [],
  corporateClients = [],
  workReportBatches = [],
} = {}) {
  const candCounts = computeCandidateDirectoryCounts(candidates);
  const hrUids = new Set(
    staff
      .filter((s) => ['hr', 'hr_executive', 'hr_manager'].includes(s.staffRole))
      .map((s) => s.uid || s.id)
  );

  const activeStaff = staff.filter((s) => s.status === 'ACTIVE').length;
  const hrPendingTasks = tasks.filter(
    (t) => hrUids.has(t.assigneeUid) && !['Approved', 'Rejected'].includes(t.status)
  ).length;
  const pendingKyc = kycSubmissions.filter((k) =>
    ['SUBMITTED', 'UNDER_REVIEW'].includes(k.submissionStatus)
  ).length;
  const pendingSupport = supportTickets.filter((t) =>
    ['OPEN', 'IN_PROGRESS'].includes(t.status)
  ).length;
  const approvedTasks = tasks.filter((t) => t.status === 'Approved').length;
  const completionPct =
    tasks.length > 0 ? `${Math.round((approvedTasks / tasks.length) * 100)}%` : '0%';

  const activeDatasetProjects = datasetProjects.filter((p) => p.status === 'ACTIVE').length;
  const activeDatasetTasks = datasetTasks.filter((t) => t.status === 'ACTIVE').length;

  return {
    totalCandidates: candCounts.all,
    pendingVerification: candCounts.pendingVerification,
    activeCandidates: candCounts.verified,
    verifiedCandidates: candCounts.verified,
    rejectedSuspendedCandidates: candCounts.rejectedSuspended,
    assignedCandidates: candCounts.assigned,
    unassignedCandidates: candCounts.unassigned,
    totalStaff: staff.length,
    activeStaff,
    hrPendingTasks,
    pendingKyc,
    pendingSupport,
    totalTasks: tasks.length,
    approvedTasks,
    completionPct,
    totalDatasetProjects: datasetProjects.length,
    activeDatasetProjects,
    totalDatasetTasks: datasetTasks.length,
    activeDatasetTasks,
    totalVendors: vendors.length,
    totalCorporateClients: corporateClients.length,
    totalWorkReportBatches: workReportBatches.length,
  };
}
