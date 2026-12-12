/**
 * FutureZar — Spark-Compatible Vendor Portal Service
 *
 * Security & Architecture Invariants:
 * 1. Strict tenant isolation: EVERY query scopes strictly by `vendorUid == uid`.
 * 2. Zero dummy data, zero fake Firebase Auth users, zero plaintext passwords.
 * 3. Permanent deletion of team members, tasks, or work reports is strictly forbidden.
 * 4. Verified email (`emailVerified === true`) and verified mobile (`phoneVerified === true`)
 *    cannot be modified by the Vendor (enforced both here and in `firestore.rules`).
 * 5. Disabled team members cannot receive new work assignments or submit work, while
 *    retaining all historical work records and earnings.
 * 6. Vendors cannot approve or modify financial earnings (`vendor_work_reports` writes are
 *    strictly Super Admin only).
 */

import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  getPresetDateBounds,
  serializeTimestamp,
  toIsoDateString,
} from './candidatePortalSparkService';

export const VENDOR_DESIGNATIONS = [
  'Field Data Contributor',
  'Household Activity Contributor',
  'Retail & Warehouse Associate',
  'Quality Reviewer',
  'Shift Coordinator',
  'Team Supervisor',
  'Operations Contributor',
];

export const VENDOR_TASK_STATUSES = [
  'Assigned',
  'In Progress',
  'Submitted',
  'Reviewed',
  'Completed',
];

function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'FZ-VTM-';
  for (let i = 0; i < 6; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

async function logVendorActivity({ action, targetCollection, targetId, summary }) {
  const user = auth?.currentUser;
  if (!db || !user) return;
  try {
    await addDoc(collection(db, 'platform_activity_logs'), {
      action,
      actorUid: user.uid,
      actorEmail: user.email || '',
      targetCollection,
      targetId,
      summary,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking
  }
}

export function normalizeVendorReport(snapOrObj) {
  const raw = typeof snapOrObj?.data === 'function' ? { id: snapOrObj.id, ...snapOrObj.data() } : { ...snapOrObj };
  const dateYmd =
    toIsoDateString(raw.workDate) ||
    toIsoDateString(raw.reportDate) ||
    toIsoDateString(raw.date) ||
    toIsoDateString(raw.createdAt);
  const workHours = Number(raw.workHours ?? raw.workingHours ?? raw.submittedHours ?? 0) || 0;
  const approvedHours = Number(raw.approvedHours ?? raw.billableHours ?? 0) || 0;
  const ratePerHour = Number(raw.ratePerHour ?? raw.hourlyRateInr ?? 0) || 0;
  const earningAmount =
    raw.earningAmount !== undefined && raw.earningAmount !== null
      ? Number(raw.earningAmount) || 0
      : Math.round(approvedHours * ratePerHour * 100) / 100;
  const approvalStatus = String(raw.approvalStatus || raw.status || 'Pending').trim();
  const workStatus = String(raw.workStatus || raw.status || 'Submitted').trim();

  return {
    id: raw.id || 'VRPT',
    vendorUid: raw.vendorUid || '',
    memberId: raw.memberId || '',
    memberUid: raw.memberUid || '',
    memberName: raw.memberName || 'Team Member',
    project: raw.projectName || raw.project || raw.projectId || 'Assigned Project',
    industry: raw.industry || 'General',
    date: dateYmd,
    workHours,
    approvedHours,
    ratePerHour,
    earningAmount,
    workStatus,
    approvalStatus,
    remarks: raw.remarks || raw.notes || '',
    createdAtIso: serializeTimestamp(raw.createdAt) || '',
  };
}

export function filterVendorReports(reports = [], filters = {}, referenceDate = new Date()) {
  const {
    datePreset = 'all',
    customStart = '',
    customEnd = '',
    memberId = 'ALL',
    project = 'ALL',
    workStatus = 'ALL',
    approvalStatus = 'ALL',
    search = '',
  } = filters;

  const bounds =
    datePreset === 'custom'
      ? { start: customStart || '', end: customEnd || '' }
      : getPresetDateBounds(datePreset, referenceDate);

  const q = String(search || '').trim().toLowerCase();

  return reports.filter((r) => {
    const d = r.date || '';
    if (bounds.start && (!d || d < bounds.start)) return false;
    if (bounds.end && (!d || d > bounds.end)) return false;
    if (memberId !== 'ALL' && r.memberId !== memberId && r.memberName !== memberId) return false;
    if (project !== 'ALL' && r.project !== project) return false;
    if (workStatus !== 'ALL' && String(r.workStatus || '').toLowerCase() !== workStatus.toLowerCase()) {
      return false;
    }
    if (approvalStatus !== 'ALL' && String(r.approvalStatus || '').toLowerCase() !== approvalStatus.toLowerCase()) {
      return false;
    }
    if (q) {
      const hay = `${r.id} ${r.date} ${r.memberName} ${r.project} ${r.workStatus} ${r.approvalStatus} ${r.remarks}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function computeVendorOverviewMetrics({ teamMembers = [], tasks = [], workReports = [] }) {
  const totalTeamMembers = teamMembers.length;
  const activeTeamMembers = teamMembers.filter((m) => m.status === 'ACTIVE').length;
  const disabledTeamMembers = teamMembers.filter((m) => m.status === 'DISABLED').length;

  const totalAssignedWork = tasks.length;
  const workInProgress = tasks.filter((t) => ['Assigned', 'In Progress'].includes(t.status)).length;
  const completedWork = tasks.filter((t) => ['Completed', 'Reviewed'].includes(t.status)).length;
  const pendingApprovals =
    tasks.filter((t) => t.status === 'Submitted').length +
    workReports.filter((r) => String(r.approvalStatus || '').toLowerCase() === 'pending').length;

  let approvedEarnings = 0;
  let pendingEarnings = 0;
  let totalWorkHours = 0;
  let totalApprovedHours = 0;

  for (const r of workReports) {
    totalWorkHours += Number(r.workHours || 0);
    totalApprovedHours += Number(r.approvedHours || 0);
    const st = String(r.approvalStatus || '').toLowerCase();
    if (st === 'approved') {
      approvedEarnings += Number(r.earningAmount || 0);
    } else if (st !== 'rejected') {
      const est =
        Number(r.earningAmount || 0) > 0
          ? Number(r.earningAmount)
          : Number(r.workHours || 0) * Number(r.ratePerHour || 0);
      pendingEarnings += est;
    }
  }

  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  return {
    totalTeamMembers,
    activeTeamMembers,
    disabledTeamMembers,
    totalAssignedWork,
    workInProgress,
    completedWork,
    pendingApprovals,
    totalTeamEarnings: round2(approvedEarnings + pendingEarnings),
    approvedEarnings: round2(approvedEarnings),
    pendingEarnings: round2(pendingEarnings),
    totalWorkHours: round2(totalWorkHours),
    totalApprovedHours: round2(totalApprovedHours),
  };
}

export function buildVendorEarningsBreakdowns(reports = []) {
  const byMember = new Map();
  const byProject = new Map();
  const byDate = new Map();

  for (const r of reports) {
    const isApproved = String(r.approvalStatus || '').toLowerCase() === 'approved';
    const isRejected = String(r.approvalStatus || '').toLowerCase() === 'rejected';
    const amt = Number(r.earningAmount || 0);
    const pendingAmt = !isApproved && !isRejected
      ? (amt > 0 ? amt : Number(r.workHours || 0) * Number(r.ratePerHour || 0))
      : 0;
    const approvedAmt = isApproved ? amt : 0;

    const mKey = r.memberId || r.memberName || 'Unassigned';
    const mCur = byMember.get(mKey) || {
      key: mKey,
      label: r.memberName || mKey,
      workHours: 0,
      approvedHours: 0,
      approvedEarnings: 0,
      pendingEarnings: 0,
      reportsCount: 0,
    };
    mCur.workHours += Number(r.workHours || 0);
    mCur.approvedHours += Number(r.approvedHours || 0);
    mCur.approvedEarnings += approvedAmt;
    mCur.pendingEarnings += pendingAmt;
    mCur.reportsCount += 1;
    byMember.set(mKey, mCur);

    const pKey = r.project || 'General Project';
    const pCur = byProject.get(pKey) || {
      key: pKey,
      label: pKey,
      workHours: 0,
      approvedHours: 0,
      approvedEarnings: 0,
      pendingEarnings: 0,
      reportsCount: 0,
    };
    pCur.workHours += Number(r.workHours || 0);
    pCur.approvedHours += Number(r.approvedHours || 0);
    pCur.approvedEarnings += approvedAmt;
    pCur.pendingEarnings += pendingAmt;
    pCur.reportsCount += 1;
    byProject.set(pKey, pCur);

    const dKey = r.date || 'Undated';
    const dCur = byDate.get(dKey) || {
      key: dKey,
      label: dKey,
      workHours: 0,
      approvedHours: 0,
      approvedEarnings: 0,
      pendingEarnings: 0,
      reportsCount: 0,
    };
    dCur.workHours += Number(r.workHours || 0);
    dCur.approvedHours += Number(r.approvedHours || 0);
    dCur.approvedEarnings += approvedAmt;
    dCur.pendingEarnings += pendingAmt;
    dCur.reportsCount += 1;
    byDate.set(dKey, dCur);
  }

  return {
    byMember: Array.from(byMember.values()).sort((a, b) => b.approvedEarnings - a.approvedEarnings),
    byProject: Array.from(byProject.values()).sort((a, b) => b.approvedEarnings - a.approvedEarnings),
    byDate: Array.from(byDate.values()).sort((a, b) => String(b.key).localeCompare(String(a.key))),
  };
}

export function buildVendorReportsCsv(reports = []) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Report ID',
    'Date',
    'Team Member',
    'Project',
    'Work Hours',
    'Approved Hours',
    'Rate/Hr (INR)',
    'Earnings (INR)',
    'Work Status',
    'Approval Status',
    'Remarks',
  ];
  const rows = reports.map((r) => [
    r.id,
    r.date,
    r.memberName,
    r.project,
    r.workHours,
    r.approvedHours,
    r.ratePerHour,
    r.earningAmount,
    r.workStatus,
    r.approvalStatus,
    r.remarks,
  ]);
  return [headers, ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
}

// ---------------------------------------------------------------------------
// Live Cloud Firestore Operations (Tenant-Scoped by vendorUid)
// ---------------------------------------------------------------------------
export async function fetchVendorPortalBundle(vendorUid) {
  if (!db || !vendorUid) {
    return {
      ok: false,
      profile: null,
      teamMembers: [],
      tasks: [],
      projectAssignments: [],
      workReports: [],
      errorMessage: 'Authentication required to load Vendor Portal.',
    };
  }

  const [profileSnap, teamSnap, tasksSnap, assignSnap, reportsSnap] = await Promise.all([
    getDoc(doc(db, 'vendors', vendorUid)).catch(() => null),
    getDocs(query(collection(db, 'vendor_team_members'), where('vendorUid', '==', vendorUid), limit(200))).catch(() => ({
      docs: [],
    })),
    getDocs(query(collection(db, 'vendor_tasks'), where('vendorUid', '==', vendorUid), limit(250))).catch(() => ({
      docs: [],
    })),
    getDocs(query(collection(db, 'project_assignments'), where('vendorUid', '==', vendorUid), limit(150))).catch(() => ({
      docs: [],
    })),
    getDocs(query(collection(db, 'vendor_work_reports'), where('vendorUid', '==', vendorUid), limit(300))).catch(() => ({
      docs: [],
    })),
  ]);

  const teamMembers = teamSnap.docs
    .map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        ...data,
        emailVerified: Boolean(data.emailVerified),
        phoneVerified: Boolean(data.phoneVerified),
        status: data.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
        inviteStatus: data.inviteStatus || 'INVITED',
        createdAtIso: serializeTimestamp(data.createdAt) || '',
        updatedAtIso: serializeTimestamp(data.updatedAt) || '',
      };
    })
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  const tasks = tasksSnap.docs
    .map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        ...data,
        status: data.status || 'Assigned',
        createdAtIso: serializeTimestamp(data.createdAt) || '',
        updatedAtIso: serializeTimestamp(data.updatedAt) || '',
      };
    })
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  const projectAssignments = assignSnap.docs.map((d) => ({
    id: d.id,
    ...d.data(),
  }));

  const workReports = reportsSnap.docs
    .map(normalizeVendorReport)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  return {
    ok: true,
    profile: profileSnap?.exists() ? { id: profileSnap.id, ...profileSnap.data() } : null,
    teamMembers,
    tasks,
    projectAssignments,
    workReports,
  };
}

/**
 * Spark-Compatible Team Member Invitation Entry.
 * Does NOT create Firebase Auth users or store passwords.
 * Team member completes their own registration & verification, then links their verified UID.
 */
export async function inviteVendorTeamMember(vendorUid, input) {
  if (!db || !vendorUid) throw new Error('Vendor authentication required.');
  const fullName = String(input.fullName || '').trim();
  const email = String(input.email || '').trim().toLowerCase();
  const mobile = String(input.mobile || '').trim();
  const designation = String(input.designation || '').trim() || VENDOR_DESIGNATIONS[0];

  if (fullName.length < 2) throw new Error('Team member full name is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (!/^[6-9]\d{9}$/.test(mobile.replace(/\D/g, ''))) {
    throw new Error('Enter a valid 10-digit Indian mobile number.');
  }

  const inviteCode = generateInviteCode();
  const payload = {
    vendorUid,
    fullName,
    email,
    mobile: mobile.replace(/\D/g, ''),
    designation,
    city: String(input.city || '').trim(),
    skills: String(input.skills || '').trim(),
    notes: String(input.notes || '').trim(),
    status: 'ACTIVE',
    inviteStatus: 'INVITED',
    inviteCode,
    linkedUid: null,
    emailVerified: false,
    phoneVerified: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const created = await addDoc(collection(db, 'vendor_team_members'), payload);
  await logVendorActivity({
    action: 'VENDOR_TEAM_MEMBER_INVITED',
    targetCollection: 'vendor_team_members',
    targetId: created.id,
    summary: `Vendor invited team member ${fullName} (${designation}).`,
  });

  return { ok: true, memberId: created.id, inviteCode };
}

/**
 * Updates permitted Vendor team member fields.
 * Enforces immutability of verified email and verified mobile BOTH client-side and in firestore.rules.
 */
export async function updateVendorTeamMember(existingMember, updates) {
  if (!db || !existingMember?.id) throw new Error('Team member record is required.');

  const nextEmail = String(updates.email ?? existingMember.email ?? '').trim().toLowerCase();
  const nextMobile = String(updates.mobile ?? existingMember.mobile ?? '').replace(/\D/g, '');

  if (existingMember.emailVerified && nextEmail !== existingMember.email) {
    throw new Error(
      'Verified email address is read-only for Vendors. Only the account owner may initiate a Firebase-supported email change.'
    );
  }
  if (existingMember.phoneVerified && nextMobile !== existingMember.mobile) {
    throw new Error(
      'Verified mobile number is read-only for Vendors. Phone changes require a secure verification flow.'
    );
  }

  const patch = {
    fullName: String(updates.fullName ?? existingMember.fullName ?? '').trim(),
    designation: String(updates.designation ?? existingMember.designation ?? '').trim(),
    city: String(updates.city ?? existingMember.city ?? '').trim(),
    skills: String(updates.skills ?? existingMember.skills ?? '').trim(),
    notes: String(updates.notes ?? existingMember.notes ?? '').trim(),
    email: existingMember.emailVerified ? existingMember.email : nextEmail,
    mobile: existingMember.phoneVerified ? existingMember.mobile : nextMobile,
    updatedAt: serverTimestamp(),
  };

  await updateDoc(doc(db, 'vendor_team_members', existingMember.id), patch);
  await logVendorActivity({
    action: 'VENDOR_TEAM_MEMBER_UPDATED',
    targetCollection: 'vendor_team_members',
    targetId: existingMember.id,
    summary: `Updated team member ${patch.fullName} (${patch.designation}).`,
  });
  return { ok: true };
}

/**
 * Enables or disables a team member (NO permanent deletion!).
 * Historical work and earnings are preserved intact.
 */
export async function setVendorTeamMemberStatus(member, nextStatus) {
  if (!db || !member?.id) throw new Error('Team member record is required.');
  const status = nextStatus === 'DISABLED' ? 'DISABLED' : 'ACTIVE';
  await updateDoc(doc(db, 'vendor_team_members', member.id), {
    status,
    updatedAt: serverTimestamp(),
  });
  await logVendorActivity({
    action: status === 'ACTIVE' ? 'VENDOR_MEMBER_ENABLED' : 'VENDOR_MEMBER_DISABLED',
    targetCollection: 'vendor_team_members',
    targetId: member.id,
    summary: `Set vendor team member ${member.fullName} status to ${status}.`,
  });
  return { ok: true, status };
}

/**
 * Assigns a permitted task ONLY to an ACTIVE team member belonging to this Vendor.
 * Disabled team members are blocked here AND in Firestore Security Rules.
 */
export async function assignVendorTask(vendorUid, member, taskInput) {
  if (!db || !vendorUid) throw new Error('Vendor authentication required.');
  if (!member?.id) throw new Error('Select a team member.');
  if (member.status !== 'ACTIVE') {
    throw new Error('Disabled team members cannot receive new work assignments.');
  }
  const title = String(taskInput.title || '').trim();
  if (title.length < 3) throw new Error('Task title must be at least 3 characters.');

  const payload = {
    vendorUid,
    memberId: member.id,
    assigneeUid: member.linkedUid || null,
    assigneeName: member.fullName,
    projectName: String(taskInput.projectName || 'General Project').trim(),
    industry: String(taskInput.industry || 'AI Operations').trim(),
    title,
    description: String(taskInput.description || '').trim(),
    deadline: String(taskInput.deadline || '').trim() || null,
    priority: ['Low', 'Medium', 'High', 'Critical'].includes(taskInput.priority)
      ? taskInput.priority
      : 'Medium',
    status: 'Assigned',
    submissionNotes: '',
    reviewRemarks: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const created = await addDoc(collection(db, 'vendor_tasks'), payload);
  await logVendorActivity({
    action: 'VENDOR_TASK_ASSIGNED',
    targetCollection: 'vendor_tasks',
    targetId: created.id,
    summary: `Assigned "${title}" to active team member ${member.fullName}.`,
  });
  return { ok: true, taskId: created.id };
}

/**
 * Updates vendor task operational review status (does NOT approve financial earnings!).
 */
export async function updateVendorTaskStatus(taskId, { status, reviewRemarks = '' }) {
  if (!db || !taskId) throw new Error('Task ID is required.');
  if (!VENDOR_TASK_STATUSES.includes(status)) {
    throw new Error('Invalid vendor task status.');
  }
  await updateDoc(doc(db, 'vendor_tasks', taskId), {
    status,
    reviewRemarks: String(reviewRemarks || '').trim(),
    updatedAt: serverTimestamp(),
  });
  return { ok: true };
}
