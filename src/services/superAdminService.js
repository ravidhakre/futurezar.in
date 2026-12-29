import {
  addDoc,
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
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { normalizeRole } from '../lib/roleRouting';

export const TASK_STATUSES = [
  'Assigned',
  'Accepted',
  'In Progress',
  'Submitted',
  'Under Review',
  'Approved',
  'Rejected',
  'Reassigned',
];

export const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

export const DEFAULT_PERMISSION_CATALOG = [
  { key: 'candidates.view_assigned', label: 'View Assigned Candidates' },
  { key: 'candidates.screen', label: 'Update Screening Notes & Onboarding Stage' },
  { key: 'candidates.assign', label: 'Assign & Reassign Candidates (Super Admin)' },
  { key: 'tasks.view_own', label: 'View Own / Team Tasks' },
  { key: 'tasks.submit', label: 'Accept & Submit Task Work' },
  { key: 'tasks.assign', label: 'Create, Assign & Review Tasks (Super Admin)' },
  { key: 'teams.view_own', label: 'View Own Team Members & Allocation' },
  { key: 'teams.manage', label: 'Create & Manage Teams (Super Admin)' },
  { key: 'staff.invite', label: 'Invite New Staff Members (Authorized HR)' },
  { key: 'staff.manage', label: 'Create, Activate & Configure Staff (Super Admin)' },
  { key: 'roles.manage', label: 'Create Custom Roles & Permissions (Super Admin)' },
  { key: 'reports.upload', label: 'Upload & Import Excel/CSV Work Reports' },
  { key: 'reports.view', label: 'View Candidate Work Reports & Upload History' },
  { key: 'reports.correct', label: 'Correct Eligible Work Reports (Audit Trail)' },
  { key: 'instructions.manage', label: 'Manage Recording App Instructions & Tutorials' },
  { key: 'settings.manage', label: 'Modify Platform Settings (Super Admin)' },
];

function serializeTs(val) {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') return val.toDate().toISOString();
  return null;
}

function mapDoc(snap) {
  const data = snap.data() || {};
  return {
    id: snap.id,
    ...data,
    createdAtIso: serializeTs(data.createdAt),
    updatedAtIso: serializeTs(data.updatedAt),
    assignedAtIso: serializeTs(data.assignedAt),
    submittedAtIso: serializeTs(data.submittedAt),
    acceptedAtIso: serializeTs(data.acceptedAt),
  };
}

function sortByIsoDesc(items, field = 'createdAtIso') {
  return [...items].sort((a, b) => String(b[field] || '').localeCompare(String(a[field] || '')));
}

export async function logPlatformActivity({ action, targetCollection, targetId, summary, metadata = {} }) {
  const user = auth?.currentUser;
  if (!db || !user) return;
  try {
    await addDoc(collection(db, 'platform_activity_logs'), {
      action,
      actorUid: user.uid,
      actorEmail: user.email || '',
      targetCollection: targetCollection || '',
      targetId: targetId || '',
      summary: summary || action,
      metadata,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit log fallback if caller lacks permission
  }
}

/**
 * Loads ALL live Firestore collections for the Super Admin 15-section dashboard.
 * Uses real Firestore data only — zero dummy counts or synthetic fallbacks.
 */
export async function fetchSuperAdminWorkspaceData() {
  if (!db) throw new Error('Cloud Firestore is not initialized.');

  const safeGet = (colName, max = 200) =>
    getDocs(query(collection(db, colName), limit(max)))
      .then((snap) => snap.docs.map(mapDoc))
      .catch(() => []);

  const [
    users,
    candidates,
    staff,
    customRoles,
    teams,
    tasks,
    taskHistory,
    candidateAssignments,
    vendors,
    corporateClients,
    kycSubmissions,
    withdrawalRequests,
    supportTickets,
    platformLogs,
    auditLogs,
    configSnap,
  ] = await Promise.all([
    safeGet('users', 300),
    safeGet('candidates', 300),
    safeGet('staff_profiles', 200),
    safeGet('custom_roles', 100),
    safeGet('teams', 100),
    safeGet('tasks', 300),
    safeGet('task_history', 300),
    safeGet('candidate_assignments', 300),
    safeGet('vendors', 150),
    safeGet('corporate_clients', 150),
    safeGet('kyc_submissions', 150),
    safeGet('withdrawal_requests', 150),
    safeGet('support_tickets', 150),
    safeGet('platform_activity_logs', 150),
    safeGet('audit_logs', 100),
    getDoc(doc(db, 'system_config', 'platform_policy')).catch(() => null),
  ]);

  return {
    users: sortByIsoDesc(users),
    candidates: sortByIsoDesc(candidates),
    staff: sortByIsoDesc(staff),
    customRoles: sortByIsoDesc(customRoles),
    teams: sortByIsoDesc(teams),
    tasks: sortByIsoDesc(tasks),
    taskHistory: sortByIsoDesc(taskHistory),
    candidateAssignments: sortByIsoDesc(candidateAssignments),
    vendors: sortByIsoDesc(vendors),
    corporateClients: sortByIsoDesc(corporateClients),
    kycSubmissions: sortByIsoDesc(kycSubmissions),
    withdrawalRequests: sortByIsoDesc(withdrawalRequests),
    supportTickets: sortByIsoDesc(supportTickets),
    activityLogs: sortByIsoDesc([...platformLogs, ...auditLogs]),
    systemConfig: configSnap?.exists() ? configSnap.data() : null,
  };
}

// ---------------------------------------------------------------------------
// Staff Management (Strictly Super-Admin-Write-Only in firestore.rules)
// ---------------------------------------------------------------------------
export async function saveStaffProfile({
  uid,
  email,
  fullName,
  mobile = '',
  staffRole,
  designation,
  department,
  teamId = '',
  teamName = '',
  teamLeaderUid = '',
  teamLeaderName = '',
  reportingManagerUid = '',
  reportingManagerName = '',
  customRoleId = '',
  permissions = [],
  status = 'ACTIVE',
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const cleanUid = String(uid || '').trim();
  const normalizedStaffRole = normalizeRole(staffRole);
  if (!cleanUid) throw new Error('Staff user UID is required.');
  if (!normalizedStaffRole || normalizedStaffRole === 'super_admin') {
    throw new Error('Select a valid staff role (super_admin cannot be assigned via staff profiles).');
  }

  const actor = auth?.currentUser;
  const ref = doc(db, 'staff_profiles', cleanUid);
  const existing = await getDoc(ref).catch(() => null);

  const payload = {
    uid: cleanUid,
    email: String(email || '').trim().toLowerCase(),
    fullName: String(fullName || '').trim(),
    mobile: String(mobile || '').trim(),
    staffRole: normalizedStaffRole,
    designation: String(designation || '').trim() || 'Operations Executive',
    department: String(department || '').trim() || 'Operations',
    teamId: String(teamId || '').trim() || null,
    teamName: String(teamName || '').trim() || null,
    teamLeaderUid: String(teamLeaderUid || '').trim() || null,
    teamLeaderName: String(teamLeaderName || '').trim() || null,
    reportingManagerUid: String(reportingManagerUid || '').trim() || null,
    reportingManagerName: String(reportingManagerName || '').trim() || null,
    customRoleId: String(customRoleId || '').trim() || null,
    permissions: Array.isArray(permissions) ? permissions : [],
    status: status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    updatedBy: actor?.uid || null,
    updatedAt: serverTimestamp(),
    ...(existing?.exists() ? {} : { createdBy: actor?.uid || null, createdAt: serverTimestamp() }),
  };

  await setDoc(ref, payload, { merge: true });
  await logPlatformActivity({
    action: existing?.exists() ? 'STAFF_PROFILE_UPDATED' : 'STAFF_PROFILE_CREATED',
    targetCollection: 'staff_profiles',
    targetId: cleanUid,
    summary: `${existing?.exists() ? 'Updated' : 'Activated'} staff ${payload.fullName || payload.email} as ${payload.designation} (${payload.status}).`,
  });

  return payload;
}

export async function toggleStaffStatus(staffUid, nextStatus, staffName = '') {
  if (!db || !staffUid) throw new Error('Staff UID is required.');
  const status = nextStatus === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE';
  await updateDoc(doc(db, 'staff_profiles', staffUid), {
    status,
    updatedBy: auth?.currentUser?.uid || null,
    updatedAt: serverTimestamp(),
  });
  await logPlatformActivity({
    action: status === 'ACTIVE' ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
    targetCollection: 'staff_profiles',
    targetId: staffUid,
    summary: `Set staff ${staffName || staffUid} status to ${status}.`,
  });
}

// ---------------------------------------------------------------------------
// Custom Roles & Permissions Management (Super-Admin-Write-Only)
// ---------------------------------------------------------------------------
export async function saveCustomRole({ roleId, name, description = '', baseRole = 'custom_staff', permissions = [] }) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) throw new Error('Role name must be at least 2 characters.');
  const slug =
    String(roleId || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_') ||
    cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_');

  if (slug === 'super_admin') {
    throw new Error('Reserved role key super_admin cannot be created as a custom role.');
  }

  const ref = doc(db, 'custom_roles', slug);
  const existing = await getDoc(ref).catch(() => null);
  await setDoc(
    ref,
    {
      roleId: slug,
      name: cleanName,
      description: String(description || '').trim(),
      baseRole: normalizeRole(baseRole) || 'custom_staff',
      permissions: Array.isArray(permissions) ? permissions : [],
      updatedBy: auth?.currentUser?.uid || null,
      updatedAt: serverTimestamp(),
      ...(existing?.exists() ? {} : { createdBy: auth?.currentUser?.uid || null, createdAt: serverTimestamp() }),
    },
    { merge: true }
  );

  await logPlatformActivity({
    action: existing?.exists() ? 'CUSTOM_ROLE_UPDATED' : 'CUSTOM_ROLE_CREATED',
    targetCollection: 'custom_roles',
    targetId: slug,
    summary: `Saved custom role "${cleanName}" with ${permissions.length} permission(s).`,
  });
  return { roleId: slug };
}

export async function deleteCustomRole(roleId) {
  if (!db || !roleId) return;
  await deleteDoc(doc(db, 'custom_roles', roleId));
  await logPlatformActivity({
    action: 'CUSTOM_ROLE_DELETED',
    targetCollection: 'custom_roles',
    targetId: roleId,
    summary: `Removed custom role "${roleId}".`,
  });
}

// ---------------------------------------------------------------------------
// Team Management (Super-Admin-Write-Only)
// ---------------------------------------------------------------------------
export async function saveTeam({
  teamId,
  name,
  department,
  teamLeaderUid = '',
  teamLeaderName = '',
  memberUids = [],
  description = '',
  status = 'ACTIVE',
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) throw new Error('Team name is required.');

  const payload = {
    name: cleanName,
    department: String(department || 'Operations').trim(),
    teamLeaderUid: String(teamLeaderUid || '').trim() || null,
    teamLeaderName: String(teamLeaderName || '').trim() || null,
    memberUids: Array.from(new Set((memberUids || []).filter(Boolean))),
    description: String(description || '').trim(),
    status: status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    updatedBy: auth?.currentUser?.uid || null,
    updatedAt: serverTimestamp(),
  };

  let targetId = teamId;
  if (teamId) {
    await setDoc(doc(db, 'teams', teamId), payload, { merge: true });
  } else {
    const created = await addDoc(collection(db, 'teams'), {
      ...payload,
      createdBy: auth?.currentUser?.uid || null,
      createdAt: serverTimestamp(),
    });
    targetId = created.id;
  }

  // Sync team assignment onto member staff_profiles
  for (const mUid of payload.memberUids) {
    try {
      await updateDoc(doc(db, 'staff_profiles', mUid), {
        teamId: targetId,
        teamName: cleanName,
        teamLeaderUid: payload.teamLeaderUid,
        teamLeaderName: payload.teamLeaderName,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Skip if staff doc not created yet
    }
  }

  await logPlatformActivity({
    action: teamId ? 'TEAM_UPDATED' : 'TEAM_CREATED',
    targetCollection: 'teams',
    targetId,
    summary: `${teamId ? 'Updated' : 'Created'} team "${cleanName}" (${payload.memberUids.length} members).`,
  });

  return { teamId: targetId };
}

// ---------------------------------------------------------------------------
// Task & Work Assignment (Super Admin full control; Staff accept/progress/submit)
// ---------------------------------------------------------------------------
export async function createTask({
  title,
  description,
  instructions = '',
  assignmentType = 'individual', // 'individual' | 'team' | 'team_leader'
  assigneeUid = '',
  assigneeName = '',
  teamId = '',
  teamName = '',
  teamLeaderUid = '',
  teamLeaderName = '',
  priority = 'Medium',
  deadline = '',
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  if (!String(title || '').trim()) throw new Error('Task title is required.');

  const taskDoc = {
    title: String(title).trim(),
    description: String(description || '').trim(),
    instructions: String(instructions || '').trim(),
    assignmentType,
    assigneeUid: String(assigneeUid || '').trim() || null,
    assigneeName: String(assigneeName || '').trim() || null,
    teamId: String(teamId || '').trim() || null,
    teamName: String(teamName || '').trim() || null,
    teamLeaderUid: String(teamLeaderUid || '').trim() || null,
    teamLeaderName: String(teamLeaderName || '').trim() || null,
    priority: TASK_PRIORITIES.includes(priority) ? priority : 'Medium',
    deadline: String(deadline || '').trim() || null,
    status: 'Assigned',
    workSubmissionNotes: '',
    workSubmissionLink: '',
    reviewNotes: '',
    createdBy: actor.uid,
    createdByEmail: actor.email || '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const created = await addDoc(collection(db, 'tasks'), taskDoc);
  await addDoc(collection(db, 'task_history'), {
    taskId: created.id,
    taskTitle: taskDoc.title,
    previousStatus: null,
    newStatus: 'Assigned',
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    assigneeUid: taskDoc.assigneeUid,
    teamLeaderUid: taskDoc.teamLeaderUid,
    note: `Assigned to ${taskDoc.assigneeName || taskDoc.teamName || taskDoc.teamLeaderName || 'Unassigned'}`,
    createdAt: serverTimestamp(),
  });
  await logPlatformActivity({
    action: 'TASK_CREATED',
    targetCollection: 'tasks',
    targetId: created.id,
    summary: `Created task "${taskDoc.title}" (${taskDoc.priority}).`,
  });
  return { taskId: created.id };
}

export async function reviewOrReassignTask({
  taskId,
  taskTitle,
  previousStatus,
  nextStatus,
  reviewNotes = '',
  newAssigneeUid,
  newAssigneeName,
  newTeamId,
  newTeamName,
  newTeamLeaderUid,
  newTeamLeaderName,
}) {
  if (!db || !taskId) throw new Error('Task ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');

  const updates = {
    status: nextStatus,
    reviewNotes: String(reviewNotes || '').trim(),
    reviewedBy: actor.uid,
    updatedAt: serverTimestamp(),
  };
  if (newAssigneeUid !== undefined) {
    updates.assigneeUid = newAssigneeUid || null;
    updates.assigneeName = newAssigneeName || null;
  }
  if (newTeamId !== undefined) {
    updates.teamId = newTeamId || null;
    updates.teamName = newTeamName || null;
  }
  if (newTeamLeaderUid !== undefined) {
    updates.teamLeaderUid = newTeamLeaderUid || null;
    updates.teamLeaderName = newTeamLeaderName || null;
  }

  await updateDoc(doc(db, 'tasks', taskId), updates);
  await addDoc(collection(db, 'task_history'), {
    taskId,
    taskTitle: taskTitle || taskId,
    previousStatus: previousStatus || null,
    newStatus: nextStatus,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    assigneeUid: updates.assigneeUid ?? null,
    teamLeaderUid: updates.teamLeaderUid ?? null,
    note:
      reviewNotes.trim() ||
      (nextStatus === 'Reassigned'
        ? `Reassigned to ${newAssigneeName || newTeamName || 'staff'}`
        : `Status updated to ${nextStatus}`),
    createdAt: serverTimestamp(),
  });
  await logPlatformActivity({
    action: `TASK_${String(nextStatus).toUpperCase().replace(/\s+/g, '_')}`,
    targetCollection: 'tasks',
    targetId: taskId,
    summary: `Task "${taskTitle || taskId}" marked ${nextStatus}.`,
  });
}

export async function updateAssignedTaskProgress({
  taskId,
  taskTitle,
  previousStatus,
  nextStatus,
  workSubmissionNotes = '',
  workSubmissionLink = '',
  assigneeUid = null,
  teamLeaderUid = null,
}) {
  if (!db || !taskId) throw new Error('Task ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  if (!['Accepted', 'In Progress', 'Submitted'].includes(nextStatus)) {
    throw new Error('Staff may only move tasks to Accepted, In Progress, or Submitted.');
  }

  const updates = {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  };
  if (nextStatus === 'Accepted') updates.acceptedAt = serverTimestamp();
  if (nextStatus === 'Submitted') {
    updates.submittedAt = serverTimestamp();
    updates.workSubmissionNotes = String(workSubmissionNotes || '').trim();
    updates.workSubmissionLink = String(workSubmissionLink || '').trim();
  } else if (workSubmissionNotes) {
    updates.workSubmissionNotes = String(workSubmissionNotes).trim();
  }

  await updateDoc(doc(db, 'tasks', taskId), updates);
  await addDoc(collection(db, 'task_history'), {
    taskId,
    taskTitle: taskTitle || taskId,
    previousStatus: previousStatus || null,
    newStatus: nextStatus,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    assigneeUid: assigneeUid || actor.uid,
    teamLeaderUid: teamLeaderUid || null,
    note: workSubmissionNotes.trim() || `Moved task to ${nextStatus}`,
    createdAt: serverTimestamp(),
  });
}

// ---------------------------------------------------------------------------
// Simplified Candidate Assignment (Super-Admin-Only) + Permitted Staff Work Status
// ---------------------------------------------------------------------------
export const CANDIDATE_WORK_STATUSES = ['Pending', 'In Progress', 'Completed'];

export async function assignCandidateToStaff({
  candidateUid,
  candidateName,
  assignedStaffUid = '',
  assignedStaffName = '',
  assignedStaffRole = '',
  assignedHrUid = '',
  assignedHrName = '',
  assignedTeamLeaderUid = '',
  assignedTeamLeaderName = '',
  assignedTeamId = '',
  assignedVendorUid = '',
  assignedVendorName = '',
  assignedProjectName = '',
  previousAssignedUid = null,
  previousAssignedName = null,
  workStatus = 'Pending',
  note = '',
}) {
  if (!db || !candidateUid) throw new Error('Candidate UID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');

  const primaryUid = String(assignedStaffUid || assignedHrUid || '').trim() || null;
  const primaryName = String(assignedStaffName || assignedHrName || '').trim() || null;
  const normalizedStaffRole = normalizeRole(assignedStaffRole) || null;
  const isHrStaff = normalizedStaffRole && ['hr', 'hr_executive', 'hr_manager'].includes(normalizedStaffRole);

  // Maintain backwards compatibility with HR Executive queries (`assignedHrUid`)
  const effectiveHrUid = String(assignedHrUid || (isHrStaff ? primaryUid : '') || '').trim() || null;
  const effectiveHrName = String(assignedHrName || (isHrStaff ? primaryName : '') || '').trim() || null;
  const effectiveTlUid = String(assignedTeamLeaderUid || '').trim() || null;
  const effectiveTlName = String(assignedTeamLeaderName || '').trim() || null;
  const effectiveVendorUid = String(assignedVendorUid || '').trim() || null;
  const effectiveVendorName = String(assignedVendorName || '').trim() || null;
  const effectiveProject = String(assignedProjectName || '').trim() || null;

  const isRemoving = !primaryUid && !effectiveHrUid && !effectiveTlUid;
  const actionType = isRemoving
    ? 'REMOVED'
    : previousAssignedUid && previousAssignedUid !== primaryUid
      ? 'REASSIGNED'
      : 'ASSIGNED';

  await updateDoc(doc(db, 'candidates', candidateUid), {
    assignedStaffUid: primaryUid,
    assignedStaffName: primaryName,
    assignedStaffRole: normalizedStaffRole,
    assignedHrUid: effectiveHrUid,
    assignedHrName: effectiveHrName,
    assignedTeamLeaderUid: effectiveTlUid,
    assignedTeamLeaderName: effectiveTlName,
    assignedTeamId: String(assignedTeamId || '').trim() || null,
    assignedVendorUid: effectiveVendorUid,
    assignedVendorName: effectiveVendorName,
    assignedProjectName: effectiveProject,
    workStatus: isRemoving ? 'Pending' : CANDIDATE_WORK_STATUSES.includes(workStatus) ? workStatus : 'Pending',
    assignedAt: isRemoving ? null : serverTimestamp(),
    assignedBy: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await addDoc(collection(db, 'candidate_assignments'), {
    candidateUid,
    candidateName: candidateName || candidateUid,
    action: actionType,
    assignedToUid: primaryUid,
    assignedToName: primaryName,
    assignedStaffRole: normalizedStaffRole,
    previousAssignedUid: previousAssignedUid || null,
    previousAssignedName: previousAssignedName || null,
    assignedHrUid: effectiveHrUid,
    assignedHrName: effectiveHrName,
    assignedTeamLeaderUid: effectiveTlUid,
    assignedTeamLeaderName: effectiveTlName,
    assignedVendorUid: effectiveVendorUid,
    assignedVendorName: effectiveVendorName,
    assignedProjectName: effectiveProject,
    note:
      String(note || '').trim() ||
      (isRemoving
        ? `Assignment removed (previously ${previousAssignedName || 'assigned'}).`
        : actionType === 'REASSIGNED'
          ? `Reassigned from ${previousAssignedName || 'previous staff'} to ${primaryName || 'staff'}.`
          : `Assigned to ${primaryName || effectiveTlName || 'staff'}.`),
    assignedBy: actor.uid,
    assignedByEmail: actor.email || '',
    createdAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: `CANDIDATE_ASSIGNMENT_${actionType}`,
    targetCollection: 'candidates',
    targetId: candidateUid,
    summary: isRemoving
      ? `Removed assignment for ${candidateName || candidateUid}.`
      : `${actionType === 'REASSIGNED' ? 'Reassigned' : 'Assigned'} ${candidateName || candidateUid} to ${primaryName || 'staff'}${effectiveTlName ? ` (TL: ${effectiveTlName})` : ''}.`,
  });
}

export async function removeCandidateAssignment({ candidateUid, candidateName, previousAssignedUid, previousAssignedName }) {
  return assignCandidateToStaff({
    candidateUid,
    candidateName,
    assignedStaffUid: '',
    assignedStaffName: '',
    assignedStaffRole: '',
    assignedHrUid: '',
    assignedHrName: '',
    assignedTeamLeaderUid: '',
    assignedTeamLeaderName: '',
    assignedTeamId: '',
    assignedVendorUid: '',
    assignedVendorName: '',
    assignedProjectName: '',
    previousAssignedUid,
    previousAssignedName,
    note: 'Assignment removed by Super Admin.',
  });
}

export async function updateAssignedCandidateWorkStatus({
  candidateUid,
  workStatus,
  screeningNotes = '',
  onboardingStage,
}) {
  if (!db || !candidateUid) throw new Error('Candidate UID is required.');
  if (!CANDIDATE_WORK_STATUSES.includes(workStatus)) {
    throw new Error('Select Pending, In Progress, or Completed.');
  }
  const updates = {
    workStatus,
    screeningNotes: String(screeningNotes || '').trim(),
    updatedAt: serverTimestamp(),
  };
  if (onboardingStage !== undefined) {
    updates.onboardingStage = String(onboardingStage || '').trim();
  }
  await updateDoc(doc(db, 'candidates', candidateUid), updates);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Scoped Staff Portal Loaders (HR Executive, Team Leader, Employee)
// ---------------------------------------------------------------------------
export async function fetchScopedHrData(uid, role) {
  if (!db || !uid) return { candidates: [], tasks: [], history: [] };
  const isAllHr = ['super_admin', 'admin', 'hr', 'hr_manager'].includes(normalizeRole(role) || '');

  const candQuery = isAllHr
    ? query(collection(db, 'candidates'), limit(200))
    : query(collection(db, 'candidates'), where('assignedHrUid', '==', uid), limit(200));

  const taskQuery = query(collection(db, 'tasks'), where('assigneeUid', '==', uid), limit(100));
  const histQuery = query(collection(db, 'candidate_assignments'), where('assignedHrUid', '==', uid), limit(100));

  const [cSnap, tSnap, hSnap] = await Promise.all([
    getDocs(candQuery).catch(() => ({ docs: [] })),
    getDocs(taskQuery).catch(() => ({ docs: [] })),
    getDocs(histQuery).catch(() => ({ docs: [] })),
  ]);

  return {
    candidates: sortByIsoDesc(cSnap.docs.map(mapDoc)),
    tasks: sortByIsoDesc(tSnap.docs.map(mapDoc)),
    assignmentHistory: sortByIsoDesc(hSnap.docs.map(mapDoc)),
  };
}

export async function fetchScopedTeamLeaderData(uid) {
  if (!db || !uid) return { teams: [], members: [], tasks: [], candidates: [] };

  const [teamsSnap, membersSnap, tlTasksSnap, ownTasksSnap, candSnap] = await Promise.all([
    getDocs(query(collection(db, 'teams'), where('teamLeaderUid', '==', uid), limit(50))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'staff_profiles'), where('teamLeaderUid', '==', uid), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'tasks'), where('teamLeaderUid', '==', uid), limit(150))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'tasks'), where('assigneeUid', '==', uid), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'candidates'), where('assignedTeamLeaderUid', '==', uid), limit(150))).catch(() => ({ docs: [] })),
  ]);

  const taskMap = new Map();
  [...tlTasksSnap.docs, ...ownTasksSnap.docs].forEach((d) => taskMap.set(d.id, mapDoc(d)));

  return {
    teams: sortByIsoDesc(teamsSnap.docs.map(mapDoc)),
    members: sortByIsoDesc(membersSnap.docs.map(mapDoc)),
    tasks: sortByIsoDesc(Array.from(taskMap.values())),
    candidates: sortByIsoDesc(candSnap.docs.map(mapDoc)),
  };
}

export async function fetchScopedEmployeeData(uid, teamId = null) {
  if (!db || !uid) return { tasks: [], history: [], notifications: [] };

  const queries = [
    getDocs(query(collection(db, 'tasks'), where('assigneeUid', '==', uid), limit(150))).catch(() => ({ docs: [] })),
    teamId
      ? getDocs(query(collection(db, 'tasks'), where('teamId', '==', teamId), limit(100))).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
    getDocs(query(collection(db, 'task_history'), where('assigneeUid', '==', uid), limit(150))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'notifications'), where('recipientUid', '==', uid), limit(50))).catch(() => ({ docs: [] })),
  ];

  const [ownSnap, teamSnap, histSnap, notifSnap] = await Promise.all(queries);
  const taskMap = new Map();
  [...ownSnap.docs, ...teamSnap.docs].forEach((d) => taskMap.set(d.id, mapDoc(d)));

  return {
    tasks: sortByIsoDesc(Array.from(taskMap.values())),
    history: sortByIsoDesc(histSnap.docs.map(mapDoc)),
    notifications: sortByIsoDesc(notifSnap.docs.map(mapDoc)),
  };
}
