import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import type { ProjectStatus, TrainingCompletionStatus } from '../types/trainingProjects';
import {
  ALLOWED_PROJECT_STATUSES,
  PROJECT_VISIBLE_LIFECYCLE_STATES,
  TRAINING_ELIGIBLE_LIFECYCLE_STATES,
  validateProjectInput,
  validateTrainingProgramInput,
} from '../domain/trainingProjectsDomain';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);
const TRAINING_ATTENDANCE_ROLES = new Set<RoleClaim>(['management', 'admin', 'super_admin']);

function serializeTs(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function serializeObj(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const k of ['createdAt', 'updatedAt', 'assignedAt', 'reviewedAt', 'enrolledAt', 'loggedAt']) {
    if (k in out) out[k] = serializeTs(out[k]);
  }
  return out;
}

function requireAdminCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin staff may manage training programs and projects.'
    );
  }
  return auth;
}

// ============================================================================
// TRAINING MANAGEMENT
// ============================================================================

export async function handleCreateTrainingProgram(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const validated = validateTrainingProgramInput(rawPayload);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid training program.');
  }
  const d = validated.data;
  const ref = db.collection('training_programs').doc();
  const auditRef = db.collection('audit_logs').doc();

  const batch = db.batch();
  batch.set(ref, {
    programId: ref.id,
    ...d,
    isActive: true,
    createdBy: auth.uid,
    updatedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(auditRef, {
    action: 'TRAINING_PROGRAM_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'training_programs',
    targetId: ref.id,
    metadata: {
      title: d.title,
      durationDays: d.durationDays,
      minRequiredHours: d.minRequiredHours,
      targetHours: d.targetHours,
    },
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { ok: true, programId: ref.id, ...d };
}

export async function handleEnrollCandidateTraining(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const candidateUid = typeof input.candidateUid === 'string' ? input.candidateUid.trim() : '';
  const programId = typeof input.programId === 'string' ? input.programId.trim() : '';
  const startDate = typeof input.startDate === 'string' ? input.startDate.trim() : '';
  const endDate = typeof input.endDate === 'string' ? input.endDate.trim() : '';

  if (!candidateUid || !programId || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    throw new HttpsError(
      'invalid-argument',
      'candidateUid, programId, and startDate (YYYY-MM-DD) are required.'
    );
  }

  const [candSnap, progSnap] = await Promise.all([
    db.collection('candidates').doc(candidateUid).get(),
    db.collection('training_programs').doc(programId).get(),
  ]);
  if (!candSnap.exists) throw new HttpsError('not-found', 'Candidate profile not found.');
  if (!progSnap.exists) throw new HttpsError('not-found', 'Training program not found.');

  const candData = candSnap.data() || {};
  const progData = progSnap.data() || {};
  const lifecycleState = String(candData.lifecycleState || 'Registration Pending');
  if (!TRAINING_ELIGIBLE_LIFECYCLE_STATES.has(lifecycleState)) {
    throw new HttpsError(
      'failed-precondition',
      `Candidate must be in Approved/Training lifecycle state before enrollment (current: ${lifecycleState}).`
    );
  }

  const minRequiredHours = Number(input.minRequiredHours ?? progData.minRequiredHours ?? 50);
  const targetHours = Number(input.targetHours ?? progData.targetHours ?? 50);
  if (minRequiredHours < 1 || targetHours < minRequiredHours || targetHours > 100) {
    throw new HttpsError('invalid-argument', 'minRequiredHours and targetHours must be valid (<= 100).');
  }

  const enrollmentId = `${candidateUid}_${programId}`;
  const enrollRef = db.collection('candidate_training').doc(enrollmentId);
  const histRef = db.collection('training_history').doc();
  const notifRef = db.collection('notifications').doc();
  const auditRef = db.collection('audit_logs').doc();

  const batch = db.batch();
  batch.set(
    enrollRef,
    {
      enrollmentId,
      candidateUid,
      candidateId: String(candData.candidateId || ''),
      programId,
      programTitle: String(progData.title || ''),
      industry: String(progData.industry || ''),
      startDate,
      endDate: /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : null,
      durationDays: Number(progData.durationDays || 7),
      minRequiredHours,
      targetHours,
      completedHours: 0,
      assessmentScore: null,
      trainerRemarks: '',
      extensionCount: 0,
      status: 'IN_PROGRESS' as TrainingCompletionStatus,
      enrolledBy: auth.uid,
      enrolledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  batch.update(db.collection('candidates').doc(candidateUid), {
    trainingStatus: 'IN_PROGRESS',
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.set(histRef, {
    historyId: histRef.id,
    enrollmentId,
    candidateUid,
    programId,
    action: 'ENROLLED',
    previousStatus: null,
    newStatus: 'IN_PROGRESS',
    remarks: `Enrolled in ${progData.title} (min ${minRequiredHours}h, target ${targetHours}h).`,
    actorUid: auth.uid,
    actorRole: auth.role,
    createdAt: FieldValue.serverTimestamp(),
  });

  batch.set(notifRef, {
    notificationId: notifRef.id,
    recipientUid: candidateUid,
    category: 'Training',
    title: 'Training Program Assigned',
    body: `You have been enrolled in "${progData.title}" (${minRequiredHours}–${targetHours} hours). Training prepares you for project eligibility and does not guarantee employment or fixed income.`,
    actionRoute: '/candidate/training',
    read: false,
    readAt: null,
    createdAt: FieldValue.serverTimestamp(),
  });

  batch.set(auditRef, {
    action: 'CANDIDATE_TRAINING_ENROLLED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: candidateUid,
    targetCollection: 'candidate_training',
    targetId: enrollmentId,
    metadata: { programId, minRequiredHours, targetHours, startDate },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return { ok: true, enrollmentId, candidateUid, programId, status: 'IN_PROGRESS', minRequiredHours, targetHours };
}

export async function handleLogTrainingAttendance(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  if (!auth.role || !TRAINING_ATTENDANCE_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Management, Admin, or Super Admin staff may log verified training attendance.'
    );
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const enrollmentId = typeof input.enrollmentId === 'string' ? input.enrollmentId.trim() : '';
  const attendanceDate = typeof input.attendanceDate === 'string' ? input.attendanceDate.trim() : '';
  const hoursCompleted = Number(input.hoursCompleted);
  const status = input.attendanceStatus === 'ABSENT' ? 'ABSENT' : 'PRESENT';
  const remarks = typeof input.remarks === 'string' ? input.remarks.trim().slice(0, 500) : '';

  if (!enrollmentId || !/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate)) {
    throw new HttpsError('invalid-argument', 'enrollmentId and attendanceDate (YYYY-MM-DD) are required.');
  }
  if (!Number.isFinite(hoursCompleted) || hoursCompleted < 0 || hoursCompleted > 16) {
    throw new HttpsError('invalid-argument', 'hoursCompleted must be between 0 and 16 per day.');
  }

  const enrollRef = db.collection('candidate_training').doc(enrollmentId);
  const attRef = db.collection('training_attendance').doc(`${enrollmentId}_${attendanceDate}`);

  const result = await db.runTransaction(async (tx) => {
    const enrollSnap = await tx.get(enrollRef);
    if (!enrollSnap.exists) {
      throw new HttpsError('not-found', 'Candidate training enrollment not found.');
    }
    const existingAtt = await tx.get(attRef);
    const prevHoursForDay = existingAtt.exists ? Number(existingAtt.data()?.hoursCompleted || 0) : 0;
    const enrollData = enrollSnap.data() || {};
    const prevTotal = Number(enrollData.completedHours || 0);
    const effectiveHours = status === 'ABSENT' ? 0 : Math.round(hoursCompleted * 100) / 100;
    const nextTotal = Math.max(0, Math.round((prevTotal - prevHoursForDay + effectiveHours) * 100) / 100);
    const minReq = Number(enrollData.minRequiredHours || 50);

    const nextStatus: TrainingCompletionStatus =
      enrollData.status === 'APPROVED'
        ? 'APPROVED'
        : nextTotal >= minReq
          ? 'COMPLETED_PENDING_APPROVAL'
          : (String(enrollData.status || 'IN_PROGRESS') as TrainingCompletionStatus);

    tx.set(attRef, {
      attendanceId: attRef.id,
      enrollmentId,
      candidateUid: enrollData.candidateUid,
      programId: enrollData.programId,
      attendanceDate,
      attendanceStatus: status,
      hoursCompleted: effectiveHours,
      remarks,
      loggedBy: auth.uid,
      loggedAt: FieldValue.serverTimestamp(),
    });

    tx.update(enrollRef, {
      completedHours: nextTotal,
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: 'TRAINING_ATTENDANCE_LOGGED',
      actorUid: auth.uid,
      actorRole: auth.role,
      targetUid: enrollData.candidateUid,
      targetCollection: 'training_attendance',
      targetId: attRef.id,
      metadata: { attendanceDate, status, hoursCompleted: effectiveHours, completedHours: nextTotal },
      createdAt: FieldValue.serverTimestamp(),
    });

    return { completedHours: nextTotal, status: nextStatus, candidateUid: String(enrollData.candidateUid) };
  });

  return { ok: true, enrollmentId, attendanceDate, ...result };
}

export async function handleReviewCandidateTraining(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const enrollmentId = typeof input.enrollmentId === 'string' ? input.enrollmentId.trim() : '';
  const action = String(input.action || '').trim().toUpperCase();
  const remarks = typeof input.remarks === 'string' ? input.remarks.trim() : '';
  const assessmentScore =
    input.assessmentScore !== undefined && input.assessmentScore !== null
      ? Number(input.assessmentScore)
      : null;

  if (!enrollmentId) throw new HttpsError('invalid-argument', 'enrollmentId is required.');
  if (!['APPROVE', 'REJECT', 'EXTEND_RETRAINING'].includes(action)) {
    throw new HttpsError('invalid-argument', 'action must be APPROVE, REJECT, or EXTEND_RETRAINING.');
  }
  if (remarks.length < 5 || remarks.length > 500) {
    throw new HttpsError('invalid-argument', 'Mandatory trainer/admin remarks (5–500 chars) are required.');
  }
  if (assessmentScore !== null && (!Number.isFinite(assessmentScore) || assessmentScore < 0 || assessmentScore > 100)) {
    throw new HttpsError('invalid-argument', 'assessmentScore must be between 0 and 100.');
  }

  const enrollRef = db.collection('candidate_training').doc(enrollmentId);
  const enrollSnap = await enrollRef.get();
  if (!enrollSnap.exists) throw new HttpsError('not-found', 'Training enrollment not found.');
  const data = enrollSnap.data() || {};
  const candidateUid = String(data.candidateUid || '');
  const completedHours = Number(data.completedHours || 0);
  const minRequiredHours = Number(data.minRequiredHours || 50);

  if (action === 'APPROVE' && completedHours < minRequiredHours) {
    throw new HttpsError(
      'failed-precondition',
      `Cannot approve training: candidate has ${completedHours}h completed, below required minimum ${minRequiredHours}h.`
    );
  }

  const nextStatus: TrainingCompletionStatus =
    action === 'APPROVE'
      ? 'APPROVED'
      : action === 'REJECT'
        ? 'REJECTED'
        : 'EXTENDED_RETRAINING';

  const newEndDate =
    action === 'EXTEND_RETRAINING' && typeof input.extendedEndDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.extendedEndDate)
      ? input.extendedEndDate
      : data.endDate ?? null;

  const batch = db.batch();
  batch.update(enrollRef, {
    status: nextStatus,
    trainerRemarks: remarks,
    assessmentScore: assessmentScore ?? data.assessmentScore ?? null,
    endDate: newEndDate,
    extensionCount:
      action === 'EXTEND_RETRAINING' ? Number(data.extensionCount || 0) + 1 : Number(data.extensionCount || 0),
    reviewedBy: auth.uid,
    reviewedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.update(db.collection('candidates').doc(candidateUid), {
    trainingStatus: nextStatus,
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.set(db.collection('training_history').doc(), {
    enrollmentId,
    candidateUid,
    programId: data.programId,
    action,
    previousStatus: data.status,
    newStatus: nextStatus,
    assessmentScore: assessmentScore ?? data.assessmentScore ?? null,
    remarks,
    actorUid: auth.uid,
    actorRole: auth.role,
    createdAt: FieldValue.serverTimestamp(),
  });

  batch.set(db.collection('notifications').doc(), {
    recipientUid: candidateUid,
    category: 'Training',
    title:
      action === 'APPROVE'
        ? 'Training Approved'
        : action === 'EXTEND_RETRAINING'
          ? 'Training Extended / Re-Training Scheduled'
          : 'Training Review Update',
    body: remarks,
    actionRoute: '/candidate/training',
    read: false,
    readAt: null,
    createdAt: FieldValue.serverTimestamp(),
  });

  batch.set(db.collection('audit_logs').doc(), {
    action: `TRAINING_${action}`,
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: candidateUid,
    targetCollection: 'candidate_training',
    targetId: enrollmentId,
    metadata: { previousStatus: data.status, newStatus: nextStatus, completedHours, assessmentScore, remarks },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return { ok: true, enrollmentId, candidateUid, previousStatus: data.status, newStatus: nextStatus };
}

// ============================================================================
// PROJECT MANAGEMENT & ASSIGNMENT
// ============================================================================

export async function handleCreateOrUpdateProject(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const existingId = typeof input.projectId === 'string' && input.projectId.trim() ? input.projectId.trim() : null;

  const validated = validateProjectInput(rawPayload);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid project data.');
  }
  const d = validated.data;

  const projRef = existingId
    ? db.collection('projects').doc(existingId)
    : db.collection('projects').doc();

  const existingSnap = existingId ? await projRef.get() : null;
  if (existingId && (!existingSnap || !existingSnap.exists)) {
    throw new HttpsError('not-found', 'Project not found for update.');
  }

  // Record immutable rate history entry whenever project is created or hourly rate changes
  const prevRate = existingSnap?.data()?.hourlyRateInr;
  const rateChanged = !existingSnap || Number(prevRate) !== d.hourlyRateInr;
  const rateRef = rateChanged ? db.collection('payment_rates').doc() : null;
  const activeRateSnapshotId = rateRef
    ? rateRef.id
    : String(existingSnap?.data()?.activeRateSnapshotId || '');

  const batch = db.batch();
  batch.set(
    projRef,
    {
      projectId: projRef.id,
      ...d,
      activeRateSnapshotId,
      updatedBy: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
      ...(existingSnap
        ? {}
        : {
            createdBy: auth.uid,
            createdAt: FieldValue.serverTimestamp(),
          }),
    },
    { merge: true }
  );

  if (rateRef) {
    batch.set(rateRef, {
      rateSnapshotId: rateRef.id,
      projectId: projRef.id,
      currency: 'INR',
      hourlyRateInr: d.hourlyRateInr,
      hourlyRatePaise: Math.round(d.hourlyRateInr * 100),
      effectiveFrom: d.startDate,
      isActive: true,
      createdBy: auth.uid,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  batch.set(db.collection('audit_logs').doc(), {
    action: existingSnap ? 'PROJECT_UPDATED' : 'PROJECT_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'projects',
    targetId: projRef.id,
    metadata: {
      title: d.title,
      industry: d.industry,
      status: d.status,
      hourlyRateInr: d.hourlyRateInr,
      activeRateSnapshotId,
      corporateClientUid: d.corporateClientUid,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return { ok: true, projectId: projRef.id, activeRateSnapshotId, ...d };
}

export async function handleUpdateProjectStatus(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
  const status = String(input.status || '').trim().toUpperCase() as ProjectStatus;
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';

  if (!projectId || !ALLOWED_PROJECT_STATUSES.has(status)) {
    throw new HttpsError('invalid-argument', 'Valid projectId and status (DRAFT/ACTIVE/PAUSED/CLOSED/ARCHIVED) are required.');
  }
  if (reason.length < 5) {
    throw new HttpsError('invalid-argument', 'A clear reason (min 5 chars) is required.');
  }

  const projRef = db.collection('projects').doc(projectId);
  const snap = await projRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Project not found.');
  const prevStatus = String(snap.data()?.status || 'DRAFT');

  const batch = db.batch();
  batch.update(projRef, {
    status,
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(db.collection('audit_logs').doc(), {
    action: 'PROJECT_STATUS_CHANGED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'projects',
    targetId: projectId,
    metadata: { previousStatus: prevStatus, newStatus: status, reason },
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { ok: true, projectId, previousStatus: prevStatus, newStatus: status };
}

export async function handleAssignCandidatesToProject(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() : '';
  const candidateUids = Array.isArray(input.candidateUids)
    ? Array.from(new Set(input.candidateUids.map((u) => String(u).trim()).filter(Boolean)))
    : [];
  const vendorUid =
    typeof input.vendorUid === 'string' && input.vendorUid.trim() ? input.vendorUid.trim() : null;
  const targetHours = Number(input.targetHours ?? 80);

  if (!projectId || candidateUids.length === 0 || candidateUids.length > 50) {
    throw new HttpsError(
      'invalid-argument',
      'projectId and 1–50 candidateUids are required for assignment.'
    );
  }

  const projSnap = await db.collection('projects').doc(projectId).get();
  if (!projSnap.exists) throw new HttpsError('not-found', 'Project not found.');
  const projData = projSnap.data() || {};
  if (projData.status === 'ARCHIVED' || projData.status === 'CLOSED') {
    throw new HttpsError('failed-precondition', `Cannot assign candidates to a ${projData.status} project.`);
  }

  const assigned: string[] = [];
  const rejected: Array<{ candidateUid: string; reason: string }> = [];
  const batch = db.batch();

  for (const candUid of candidateUids) {
    const cSnap = await db.collection('candidates').doc(candUid).get();
    if (!cSnap.exists) {
      rejected.push({ candidateUid: candUid, reason: 'Candidate profile not found.' });
      continue;
    }
    const cData = cSnap.data() || {};
    const lc = String(cData.lifecycleState || 'Registration Pending');
    if (lc === 'Suspended' || lc === 'Rejected') {
      rejected.push({ candidateUid: candUid, reason: `Lifecycle state is ${lc}.` });
      continue;
    }

    const assignId = `${projectId}_${candUid}`;
    batch.set(
      db.collection('project_assignments').doc(assignId),
      {
        assignmentId: assignId,
        projectId,
        projectTitle: String(projData.title || ''),
        corporateClientUid: projData.corporateClientUid ?? null,
        candidateUid: candUid,
        candidateId: String(cData.candidateId || ''),
        candidateName: String(cData.fullName || ''),
        vendorUid,
        hourlyRateInr: Number(projData.hourlyRateInr || 0),
        rateSnapshotId: String(projData.activeRateSnapshotId || ''),
        targetHours,
        status: 'ACTIVE',
        assignedBy: auth.uid,
        assignedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    batch.update(db.collection('candidates').doc(candUid), {
      assignedProjectId: projectId,
      paymentRate: Number(projData.hourlyRateInr || 0),
      updatedAt: FieldValue.serverTimestamp(),
    });

    batch.set(db.collection('notifications').doc(), {
      recipientUid: candUid,
      category: 'Projects',
      title: `Assigned to Project: ${projData.title}`,
      body: 'Review your project instructions, SOP requirements, and training completion criteria in My Projects.',
      actionRoute: '/candidate/projects',
      read: false,
      readAt: null,
      createdAt: FieldValue.serverTimestamp(),
    });

    assigned.push(candUid);
  }

  if (vendorUid) {
    batch.update(db.collection('projects').doc(projectId), {
      assignedVendorUids: FieldValue.arrayUnion(vendorUid),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  batch.set(db.collection('audit_logs').doc(), {
    action: 'PROJECT_CANDIDATES_ASSIGNED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'project_assignments',
    targetId: projectId,
    metadata: { assignedCount: assigned.length, rejectedCount: rejected.length, vendorUid },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return { ok: true, projectId, assigned, rejected };
}

/**
 * Strictly lifecycle- and project-assignment-gated Candidate Training & Projects reader.
 */
export async function handleGetCandidateTrainingAndProjects(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const targetUid =
    typeof requestedUid === 'string' && requestedUid.trim() ? requestedUid.trim() : auth.uid;

  if (targetUid !== auth.uid && (!auth.role || !ADMIN_ROLES.has(auth.role))) {
    throw new HttpsError(
      'permission-denied',
      'You are not authorized to inspect another candidate training or project assignments.'
    );
  }

  const candSnap = await db.collection('candidates').doc(targetUid).get();
  if (!candSnap.exists) {
    throw new HttpsError('not-found', 'Candidate profile not found.');
  }
  const candData = candSnap.data() || {};
  const lifecycleState = String(candData.lifecycleState || 'Registration Pending');
  const trainingUnlocked = TRAINING_ELIGIBLE_LIFECYCLE_STATES.has(lifecycleState);
  const projectsUnlocked = PROJECT_VISIBLE_LIFECYCLE_STATES.has(lifecycleState);
  const workEligible = lifecycleState === 'Work Active';

  const [trainSnap, attSnap, histSnap, assignSnap] = await Promise.all([
    trainingUnlocked
      ? db.collection('candidate_training').where('candidateUid', '==', targetUid).get()
      : Promise.resolve(null),
    trainingUnlocked
      ? db.collection('training_attendance').where('candidateUid', '==', targetUid).get()
      : Promise.resolve(null),
    trainingUnlocked
      ? db.collection('training_history').where('candidateUid', '==', targetUid).get()
      : Promise.resolve(null),
    projectsUnlocked
      ? db.collection('project_assignments').where('candidateUid', '==', targetUid).get()
      : Promise.resolve(null),
  ]);

  const assignments = assignSnap ? assignSnap.docs.map((d) => ({ id: d.id, ...serializeObj(d.data()) })) : [];
  const projects: Array<Record<string, unknown>> = [];
  if (projectsUnlocked && assignments.length > 0) {
    for (const a of assignments) {
      const pId = String((a as Record<string, unknown>).projectId || '');
      if (!pId) continue;
      const pSnap = await db.collection('projects').doc(pId).get();
      if (pSnap.exists) {
        const pd = serializeObj(pSnap.data() || {});
        // Never leak corporate client UID or internal vendor UID lists to candidates
        delete pd.corporateClientUid;
        delete pd.assignedVendorUids;
        projects.push({ ...pd, assignment: a });
      }
    }
  }

  return {
    ok: true,
    candidateUid: targetUid,
    lifecycleState,
    eligibility: {
      trainingUnlocked,
      projectsUnlocked,
      recordingAppUnlocked: trainingUnlocked,
      workEligible,
    },
    trainings: trainSnap ? trainSnap.docs.map((d) => ({ id: d.id, ...serializeObj(d.data()) })) : [],
    attendance: attSnap ? attSnap.docs.map((d) => ({ id: d.id, ...serializeObj(d.data()) })) : [],
    trainingHistory: histSnap ? histSnap.docs.map((d) => ({ id: d.id, ...serializeObj(d.data()) })) : [],
    projects,
  };
}
