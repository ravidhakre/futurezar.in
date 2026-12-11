import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, CandidateLifecycleState, RoleClaim } from '../types/candidate';
import { sanitizeStructuredText } from '../domain/agreementDomain';
import { validateLifecycleTransition } from '../domain/lifecycle';
import { requireAuthContext } from './candidateHandlers';

const HR_READ_ROLES = new Set<RoleClaim>(['hr', 'admin', 'super_admin']);
const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

const HR_ALLOWED_NEXT_STATES = new Set<CandidateLifecycleState>([
  'HR Verification',
  'KYC Pending',
  'Rejected',
]);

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

function serializeDoc(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const k of ['createdAt', 'updatedAt', 'reviewedAt']) {
    if (k in out) out[k] = serializeTs(out[k]);
  }
  return out;
}

/**
 * 1. HR Candidate Screening Queue (HR / Admin / Super Admin).
 *    Strictly strips sensitive KYC private references, bank account fields, and wallet ledgers!
 */
export async function handleGetHrCandidateQueue(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  const auth = requireAuthContext(caller);
  if (!auth.role || !HR_READ_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized HR, Admin, or Super Admin staff may access the HR candidate screening queue.'
    );
  }

  const [candsSnap, histSnap] = await Promise.all([
    db.collection('candidates').limit(250).get(),
    db.collection('candidate_status_history').limit(250).get(),
  ]);

  // Explicit allowlist of non-sensitive fields for HR visibility
  const candidates = candsSnap.docs.map((d) => {
    const c = d.data();
    return {
      uid: d.id,
      candidateId: String(c.candidateId || ''),
      fullName: String(c.fullName || ''),
      email: String(c.email || ''),
      mobile: String(c.mobile || ''),
      state: String(c.state || ''),
      city: String(c.city || ''),
      education: String(c.education || ''),
      workPreference: String(c.workPreference || ''),
      preferredIndustry: String(c.preferredIndustry || ''),
      recordingDevice: c.recordingDevice || null,
      lifecycleState: String(c.lifecycleState || 'Registration Pending'),
      screeningNotes: String(c.screeningNotes || ''),
      onboardingStage: String(c.onboardingStage || 'new'),
      contactVerified: Boolean(c.contactVerified),
      createdAt: serializeTs(c.createdAt),
      updatedAt: serializeTs(c.updatedAt),
    };
  });

  const verificationHistory = histSnap.docs.map((d) => ({
    id: d.id,
    ...serializeDoc(d.data()),
  }));

  const stats = {
    totalCandidates: candidates.length,
    registrationPending: candidates.filter((c) => c.lifecycleState === 'Registration Pending').length,
    hrVerification: candidates.filter((c) => c.lifecycleState === 'HR Verification').length,
    kycPending: candidates.filter((c) => c.lifecycleState === 'KYC Pending').length,
    rejected: candidates.filter((c) => c.lifecycleState === 'Rejected').length,
  };

  return { ok: true, stats, candidates, verificationHistory };
}

/**
 * 2. HR Candidate Review Action: updates screening notes, contact verification status,
 *    and optionally executes HR-authorized lifecycle transitions ONLY.
 *    HR cannot approve KYC, bank details, or financial ledgers!
 */
export async function handleSaveHrCandidateReview(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  if (!auth.role || !HR_READ_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized HR, Admin, or Super Admin staff may submit HR screening reviews.'
    );
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const candidateUid = typeof input.candidateUid === 'string' ? input.candidateUid.trim() : '';
  const notesRes = sanitizeStructuredText(input.screeningNotes, 'screeningNotes', 5, 1000);
  if (!candidateUid || !notesRes.ok || !notesRes.value) {
    throw new HttpsError('invalid-argument', notesRes.error || 'candidateUid and screeningNotes (5–1000 chars) are required.');
  }

  const nextStateRaw =
    typeof input.nextLifecycleState === 'string' && input.nextLifecycleState.trim()
      ? (input.nextLifecycleState.trim() as CandidateLifecycleState)
      : null;

  if (nextStateRaw && auth.role === 'hr' && !HR_ALLOWED_NEXT_STATES.has(nextStateRaw)) {
    throw new HttpsError(
      'permission-denied',
      `HR role is restricted to HR Verification, KYC Pending, or Rejected transitions (requested: ${nextStateRaw}).`
    );
  }

  const candRef = db.collection('candidates').doc(candidateUid);
  const candSnap = await candRef.get();
  if (!candSnap.exists) throw new HttpsError('not-found', 'Candidate profile not found.');
  const candData = candSnap.data() || {};
  const currentState = String(candData.lifecycleState || 'Registration Pending') as CandidateLifecycleState;

  if (nextStateRaw && nextStateRaw !== currentState) {
    const check = validateLifecycleTransition({
      currentState,
      nextState: nextStateRaw,
      actorRole: auth.role,
      reason: notesRes.value,
    });
    if (!check.allowed) {
      throw new HttpsError(
        check.code || 'failed-precondition',
        check.message || `Invalid candidate lifecycle transition from "${currentState}" to "${nextStateRaw}".`
      );
    }
  }

  const batch = db.batch();
  const updateFields: Record<string, unknown> = {
    screeningNotes: notesRes.value,
    contactVerified: input.contactVerified === true,
    onboardingStage: typeof input.onboardingStage === 'string' ? input.onboardingStage.trim().slice(0, 60) : 'screened',
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (nextStateRaw && nextStateRaw !== currentState) {
    updateFields.lifecycleState = nextStateRaw;
    batch.set(db.collection('candidate_status_history').doc(), {
      candidateUid,
      candidateId: String(candData.candidateId || ''),
      previousStatus: currentState,
      newStatus: nextStateRaw,
      actorUid: auth.uid,
      actorRole: auth.role,
      reason: notesRes.value,
      createdAt: FieldValue.serverTimestamp(),
    });
    batch.set(db.collection('notifications').doc(), {
      recipientUid: candidateUid,
      category: 'Application Status',
      title: `Application Status Updated: ${nextStateRaw}`,
      body: notesRes.value,
      actionRoute: nextStateRaw === 'KYC Pending' ? '/candidate/kyc' : '/candidate/dashboard',
      read: false,
      readAt: null,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  batch.update(candRef, updateFields);
  batch.set(db.collection('audit_logs').doc(), {
    action: nextStateRaw ? 'HR_CANDIDATE_TRANSITIONED' : 'HR_SCREENING_NOTE_SAVED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: candidateUid,
    targetCollection: 'candidates',
    targetId: candidateUid,
    metadata: {
      previousStatus: currentState,
      newStatus: nextStateRaw || currentState,
      contactVerified: input.contactVerified === true,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return {
    ok: true,
    candidateUid,
    previousStatus: currentState,
    newStatus: nextStateRaw || currentState,
    contactVerified: input.contactVerified === true,
  };
}

/**
 * 3. Distinct Admin vs Super Admin Governance Dashboard Data.
 *    - `super_admin` receives immutable `audit_logs` + `system_config` + security monitoring summary.
 *    - `admin` receives operational summary + read-only `system_config` (strictly ZERO `audit_logs`!).
 */
export async function handleGetGovernanceDashboardData(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin staff may access governance telemetry.'
    );
  }
  const isSuper = auth.role === 'super_admin';

  const [configSnap, auditSnap, kycSnap, bankSnap] = await Promise.all([
    db.collection('system_config').limit(50).get(),
    isSuper ? db.collection('audit_logs').limit(200).get() : Promise.resolve(null),
    db.collection('kyc_submissions').where('submissionStatus', '==', 'UNDER_REVIEW').get(),
    db.collection('candidate_bank_submissions').where('submissionStatus', '==', 'UNDER_REVIEW').get(),
  ]);

  return {
    ok: true,
    callerRole: auth.role,
    canEditSystemConfig: isSuper,
    canViewAuditLogs: isSuper,
    systemConfigs: configSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
    auditLogs: auditSnap ? auditSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })) : [],
    securityMonitoring: {
      pendingKycReviews: kycSnap.size,
      pendingBankReviews: bankSnap.size,
    },
  };
}

/**
 * 4. Update System Configuration — STRICTLY `super_admin` ONLY (Admin & lower roles denied).
 */
export async function handleUpdateSystemConfig(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  if (auth.role !== 'super_admin') {
    throw new HttpsError(
      'permission-denied',
      'Only Super Admin may modify platform system_config settings.'
    );
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const configId = typeof input.configId === 'string' ? input.configId.trim() : '';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const settings = input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings)
    ? (input.settings as Record<string, unknown>)
    : null;

  if (!configId || !/^[A-Za-z0-9_-]{2,64}$/.test(configId) || !settings) {
    throw new HttpsError('invalid-argument', 'Valid configId and settings object are required.');
  }
  if (reason.length < 5) {
    throw new HttpsError('invalid-argument', 'Mandatory change reason (min 5 chars) is required.');
  }

  // Never allow secret material in system_config
  const forbiddenSecretKeys = /secret|password|apikey|api_key|privatekey|pepper|token/i;
  for (const k of Object.keys(settings)) {
    if (forbiddenSecretKeys.test(k)) {
      throw new HttpsError(
        'invalid-argument',
        `Key "${k}" is prohibited in system_config. Store secrets exclusively in Firebase Secret Manager.`
      );
    }
  }

  const batch = db.batch();
  batch.set(
    db.collection('system_config').doc(configId),
    {
      configId,
      settings,
      updatedBy: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(db.collection('audit_logs').doc(), {
    action: 'SYSTEM_CONFIG_UPDATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'system_config',
    targetId: configId,
    metadata: { keysChanged: Object.keys(settings), reason },
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { ok: true, configId, updatedKeys: Object.keys(settings) };
}
