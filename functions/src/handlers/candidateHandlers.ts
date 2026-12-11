import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  AuthContextInfo,
  CandidateLifecycleState,
  RoleClaim,
} from '../types/candidate';
import {
  deriveLinkedStatuses,
  isValidLifecycleState,
  validateLifecycleTransition,
} from '../domain/lifecycle';
import {
  validateCandidateCreateInput,
  validateCandidateUpdateInput,
} from '../domain/validation';
import { nextCandidateIdInTransaction } from '../services/candidateIdGenerator';

const INTERNAL_READ_ROLES = new Set<RoleClaim>(['hr', 'management', 'admin', 'super_admin']);

export function requireAuthContext(auth?: AuthContextInfo | null): AuthContextInfo {
  if (!auth || !auth.uid) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }
  return auth;
}

function canReadCandidate(caller: AuthContextInfo, targetUid: string): boolean {
  if (caller.uid === targetUid) return true;
  return caller.role !== null && INTERNAL_READ_ROLES.has(caller.role);
}

/**
 * Trusted backend creation of a Candidate Profile.
 * - Uses Auth UID as document ID (never email).
 * - Mints sequential Candidate ID (`FZ-CAN-000001`).
 * - Forces initial lifecycle state = `Registration Pending`.
 * - Appends immutable initial `candidate_status_history` + `audit_logs`.
 */
export async function handleCreateCandidateProfile(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);

  if (auth.role && auth.role !== 'candidate') {
    throw new HttpsError(
      'permission-denied',
      'Only candidate accounts may create a candidate profile.'
    );
  }

  const validated = validateCandidateCreateInput(rawPayload);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid candidate input.');
  }

  const candidateRef = db.collection('candidates').doc(auth.uid);
  const userRef = db.collection('users').doc(auth.uid);
  const historyRef = db.collection('candidate_status_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  const initialState: CandidateLifecycleState = 'Registration Pending';
  const linked = deriveLinkedStatuses(initialState);

  const created = await db.runTransaction(async (tx) => {
    const existing = await tx.get(candidateRef);
    if (existing.exists) {
      throw new HttpsError('already-exists', 'Candidate profile already exists for this account.');
    }

    const candidateId = await nextCandidateIdInTransaction(db, tx);

    const profileDoc = {
      uid: auth.uid,
      candidateId,
      email: auth.email || '',
      ...validated.data,
      lifecycleState: initialState,
      approvalStatus: linked.approvalStatus,
      kycStatus: linked.kycStatus,
      agreementStatus: linked.agreementStatus,
      trainingStatus: linked.trainingStatus,
      assignedProjectId: null,
      approvedWorkHours: 0,
      pendingWorkHours: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.set(candidateRef, profileDoc);

    tx.set(
      userRef,
      {
        uid: auth.uid,
        displayName: validated.data!.fullName,
        email: auth.email || '',
        mobile: validated.data!.mobile,
        emailVerified: auth.emailVerified,
        updatedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(historyRef, {
      candidateUid: auth.uid,
      candidateId,
      previousStatus: null,
      newStatus: initialState,
      actorUid: auth.uid,
      actorRole: 'candidate',
      reason: 'Initial candidate profile created.',
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(auditRef, {
      action: 'CANDIDATE_PROFILE_CREATED',
      actorUid: auth.uid,
      actorRole: auth.role || 'candidate',
      targetUid: auth.uid,
      targetCollection: 'candidates',
      targetId: auth.uid,
      metadata: { candidateId, initialState },
      createdAt: FieldValue.serverTimestamp(),
    });

    return { uid: auth.uid, candidateId, lifecycleState: initialState };
  });

  return created;
}

function serializeTimestamp(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function serializeDoc(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  if ('createdAt' in out) out.createdAt = serializeTimestamp(out.createdAt);
  if ('updatedAt' in out) out.updatedAt = serializeTimestamp(out.updatedAt);
  return out;
}

/**
 * Fetches a candidate profile with independent Admin-SDK authorization checks.
 * Never returns sensitive `candidate_private` data.
 */
export async function handleGetCandidateProfile(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const targetUid =
    typeof requestedUid === 'string' && requestedUid.trim() ? requestedUid.trim() : auth.uid;

  if (!canReadCandidate(auth, targetUid)) {
    throw new HttpsError(
      'permission-denied',
      'You are not authorized to view another candidate profile.'
    );
  }

  const snap = await db.collection('candidates').doc(targetUid).get();
  if (!snap.exists) {
    return { exists: false, profile: null };
  }

  const data = serializeDoc(snap.data() || {});
  // Strip internal adminReviewNotes from candidate self-reads
  if (auth.uid === targetUid && auth.role !== 'admin' && auth.role !== 'super_admin') {
    const { adminReviewNotes: _omit, ...safeProfile } = data;
    return { exists: true, profile: safeProfile };
  }

  return { exists: true, profile: data };
}

/**
 * Updates ONLY allowlisted editable personal/work-preference fields for the signed-in candidate.
 * Independently enforces ownership, allowlist, and non-suspended/non-rejected lifecycle status.
 */
export async function handleUpdateCandidateProfile(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawUpdates: unknown
) {
  const auth = requireAuthContext(caller);

  if (auth.role && auth.role !== 'candidate') {
    throw new HttpsError(
      'permission-denied',
      'Self-service profile updates are restricted to candidate owners.'
    );
  }

  const validated = validateCandidateUpdateInput(rawUpdates);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid profile update.');
  }

  const candidateRef = db.collection('candidates').doc(auth.uid);
  const snap = await candidateRef.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Candidate profile does not exist.');
  }

  const currentState = snap.data()?.lifecycleState as CandidateLifecycleState | undefined;
  if (currentState === 'Suspended' || currentState === 'Rejected') {
    throw new HttpsError(
      'failed-precondition',
      `Profile updates are locked while candidate status is "${currentState}".`
    );
  }

  await candidateRef.update({
    ...validated.data,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (validated.data.fullName || validated.data.mobile) {
    const userPatch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (validated.data.fullName) userPatch.displayName = validated.data.fullName;
    if (validated.data.mobile) userPatch.mobile = validated.data.mobile;
    await db.collection('users').doc(auth.uid).set(userPatch, { merge: true });
  }

  return {
    ok: true,
    updatedFields: Object.keys(validated.data),
  };
}

/**
 * Fetches candidate's current lifecycle status and immutable status history.
 */
export async function handleGetCandidateStatus(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const targetUid =
    typeof requestedUid === 'string' && requestedUid.trim() ? requestedUid.trim() : auth.uid;

  if (!canReadCandidate(auth, targetUid)) {
    throw new HttpsError(
      'permission-denied',
      'You are not authorized to inspect another candidate status.'
    );
  }

  const candSnap = await db.collection('candidates').doc(targetUid).get();
  if (!candSnap.exists) {
    return {
      exists: false,
      candidateId: null,
      lifecycleState: 'Registration Pending' as CandidateLifecycleState,
      history: [],
    };
  }

  const candData = candSnap.data() || {};
  const historySnap = await db
    .collection('candidate_status_history')
    .where('candidateUid', '==', targetUid)
    .orderBy('createdAt', 'desc')
    .limit(50)
    .get();

  const history = historySnap.docs.map((d) => ({
    id: d.id,
    ...serializeDoc(d.data() || {}),
  }));

  return {
    exists: true,
    candidateId: candData.candidateId || null,
    lifecycleState: (candData.lifecycleState || 'Registration Pending') as CandidateLifecycleState,
    approvalStatus: candData.approvalStatus || 'pending',
    kycStatus: candData.kycStatus || 'locked',
    agreementStatus: candData.agreementStatus || 'locked',
    trainingStatus: candData.trainingStatus || 'not_started',
    history,
  };
}

/**
 * Transitions a candidate's lifecycle state via an atomic Firestore transaction.
 * - Independently verifies caller role (`hr`, `admin`, `super_admin`).
 * - Validates directed state machine transition & reason.
 * - Updates candidate document + appends immutable `candidate_status_history` + `audit_logs`.
 */
export async function handleTransitionCandidateStatus(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawData: unknown
) {
  const auth = requireAuthContext(caller);
  const input = (rawData || {}) as Record<string, unknown>;
  const targetUid = typeof input.candidateUid === 'string' ? input.candidateUid.trim() : '';
  const nextStatus = input.nextStatus;
  const reason = input.reason;

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'candidateUid is required.');
  }

  if (targetUid === auth.uid && auth.role !== 'super_admin') {
    throw new HttpsError(
      'permission-denied',
      'Users cannot transition their own candidate lifecycle status.'
    );
  }

  const candidateRef = db.collection('candidates').doc(targetUid);
  const historyRef = db.collection('candidate_status_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(candidateRef);
    if (!snap.exists) {
      throw new HttpsError('not-found', 'Candidate profile not found.');
    }

    const candData = snap.data() || {};
    const rawCurrent = candData.lifecycleState;
    const currentState: CandidateLifecycleState = isValidLifecycleState(rawCurrent)
      ? rawCurrent
      : 'Registration Pending';

    const verdict = validateLifecycleTransition({
      currentState,
      nextState: nextStatus,
      actorRole: auth.role,
      reason,
    });

    if (!verdict.allowed) {
      throw new HttpsError(verdict.code || 'permission-denied', verdict.message || 'Transition denied.');
    }

    const validNext = nextStatus as CandidateLifecycleState;
    const trimmedReason = (reason as string).trim();
    const linked = deriveLinkedStatuses(validNext);

    tx.update(candidateRef, {
      lifecycleState: validNext,
      ...linked,
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(historyRef, {
      candidateUid: targetUid,
      candidateId: candData.candidateId || null,
      previousStatus: currentState,
      newStatus: validNext,
      actorUid: auth.uid,
      actorRole: auth.role,
      reason: trimmedReason,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(auditRef, {
      action: 'CANDIDATE_STATUS_TRANSITIONED',
      actorUid: auth.uid,
      actorRole: auth.role,
      targetUid,
      targetCollection: 'candidates',
      targetId: targetUid,
      metadata: {
        candidateId: candData.candidateId || null,
        previousStatus: currentState,
        newStatus: validNext,
        reason: trimmedReason,
      },
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      ok: true,
      candidateUid: targetUid,
      candidateId: candData.candidateId || null,
      previousStatus: currentState,
      newStatus: validNext,
      historyId: historyRef.id,
    };
  });
}
