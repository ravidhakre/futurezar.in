import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import type { AgreementApplicability, AgreementClause } from '../types/agreement';
import {
  computeAgreementContentHash,
  generateOtpSalt,
  generateSixDigitOtp,
  hashOtpChallenge,
  isAgreementApplicableToCandidate,
  nextSemanticVersion,
  resolveOtpHmacPepperConfig,
  validateAgreementContentInput,
  verifyOtpChallengeWithPeppers,
} from '../domain/agreementDomain';
import {
  AgreementOtpEmailProvider,
  peekEmulatorTestOtpForChallenge,
  resolveAgreementOtpEmailProvider,
} from '../services/otpEmailProvider';
import { isLocalEmulatorRuntime } from '../domain/kycDomain';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

const OTP_TTL_SECONDS = 300; // 5 minutes
const OTP_RESEND_COOLDOWN_SECONDS = 60; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

function serializeTimestamp(val: unknown): string | null {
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
  for (const k of [
    'createdAt',
    'updatedAt',
    'publishedAt',
    'archivedAt',
    'acceptedAt',
    'expiresAt',
    'cooldownUntil',
    'consumedAt',
  ]) {
    if (k in out) out[k] = serializeTimestamp(out[k]);
  }
  delete out.otpHash;
  delete out.salt;
  return out;
}

function requireAdminCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin staff may manage agreements.'
    );
  }
  return auth;
}

function requireCandidateCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (auth.role && auth.role !== 'candidate') {
    throw new HttpsError(
      'permission-denied',
      'Only candidate owners may initiate or complete candidate agreement acceptance.'
    );
  }
  return auth;
}

function todayIsoUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

// ============================================================================
// ADMIN AGREEMENT CRUD & IMMUTABLE VERSIONING
// ============================================================================

/**
 * 1. Admin creates a new dynamic agreement template + initial DRAFT version (`v1.0`).
 */
export async function handleCreateAgreementDraft(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const validated = validateAgreementContentInput(rawPayload);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid agreement payload.');
  }
  const c = validated.data;

  const tmplRef = db.collection('agreement_templates').doc();
  const verRef = db.collection('agreement_versions').doc();
  const histRef = db.collection('agreement_admin_history').doc();
  const auditRef = db.collection('audit_logs').doc();

  const versionNumber = '1.0';
  const contentHash = computeAgreementContentHash({
    agreementId: tmplRef.id,
    versionNumber,
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    contentBody: c.contentBody,
    clauses: c.clauses,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    language: c.language,
  });

  const writeBatch = db.batch();

  writeBatch.set(tmplRef, {
    agreementId: tmplRef.id,
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    language: c.language,
    applicability: c.applicability,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    activeVersionId: null,
    activeVersionNumber: null,
    latestVersionId: verRef.id,
    latestVersionNumber: versionNumber,
    latestVersionSequence: 1,
    status: 'DRAFT',
    createdBy: auth.uid,
    updatedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    publishedAt: null,
    archivedAt: null,
  });

  writeBatch.set(verRef, {
    versionId: verRef.id,
    agreementId: tmplRef.id,
    versionNumber,
    versionSequence: 1,
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    contentBody: c.contentBody,
    clauses: c.clauses,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    language: c.language,
    applicability: c.applicability,
    contentHash,
    status: 'DRAFT',
    createdBy: auth.uid,
    updatedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    publishedAt: null,
    archivedAt: null,
  });

  writeBatch.set(histRef, {
    historyId: histRef.id,
    agreementId: tmplRef.id,
    versionId: verRef.id,
    action: 'AGREEMENT_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    reason: 'Initial agreement draft v1.0 created.',
    summary: { title: c.title, agreementType: c.agreementType, versionNumber },
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(auditRef, {
    action: 'AGREEMENT_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'agreement_templates',
    targetId: tmplRef.id,
    metadata: { versionId: verRef.id, versionNumber, agreementType: c.agreementType },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    agreementId: tmplRef.id,
    versionId: verRef.id,
    versionNumber,
    status: 'DRAFT',
    contentHash,
  };
}

/**
 * 2. Admin edits an existing DRAFT version ONLY.
 *    STRICT IMMUTABILITY: Published or Archived versions CANNOT be modified!
 */
export async function handleUpdateAgreementDraft(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '';
  if (!versionId) {
    throw new HttpsError('invalid-argument', 'versionId is required.');
  }

  const verRef = db.collection('agreement_versions').doc(versionId);
  const verSnap = await verRef.get();
  if (!verSnap.exists) {
    throw new HttpsError('not-found', 'Agreement version not found.');
  }
  const verData = verSnap.data() || {};
  if (verData.status !== 'DRAFT') {
    throw new HttpsError(
      'failed-precondition',
      `Agreement version v${verData.versionNumber} is ${verData.status} and strictly immutable. Create a new draft version instead.`
    );
  }

  const validated = validateAgreementContentInput(input);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid agreement update payload.');
  }
  const c = validated.data;
  const agreementId = String(verData.agreementId);
  const versionNumber = String(verData.versionNumber);

  const contentHash = computeAgreementContentHash({
    agreementId,
    versionNumber,
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    contentBody: c.contentBody,
    clauses: c.clauses,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    language: c.language,
  });

  const tmplRef = db.collection('agreement_templates').doc(agreementId);
  const tmplSnap = await tmplRef.get();
  const tmplData = tmplSnap.data() || {};

  const writeBatch = db.batch();
  writeBatch.update(verRef, {
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    contentBody: c.contentBody,
    clauses: c.clauses,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    language: c.language,
    applicability: c.applicability,
    contentHash,
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Update template summary only if template is still a DRAFT (never overwrite active published metadata!)
  if (tmplData.status === 'DRAFT') {
    writeBatch.update(tmplRef, {
      title: c.title,
      agreementType: c.agreementType,
      description: c.description,
      language: c.language,
      applicability: c.applicability,
      effectiveDate: c.effectiveDate,
      expiryDate: c.expiryDate,
      updatedBy: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    writeBatch.update(tmplRef, {
      updatedBy: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  writeBatch.set(db.collection('agreement_admin_history').doc(), {
    agreementId,
    versionId,
    action: 'AGREEMENT_DRAFT_EDITED',
    actorUid: auth.uid,
    actorRole: auth.role,
    reason: 'Draft agreement version updated.',
    summary: { versionNumber, title: c.title },
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'AGREEMENT_EDITED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'agreement_versions',
    targetId: versionId,
    metadata: { agreementId, versionNumber, contentHash },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return { ok: true, agreementId, versionId, versionNumber, contentHash };
}

/**
 * 3. Admin creates a new DRAFT version (`v1.1` / `v2.0`) of an existing agreement
 *    without modifying any prior published version.
 */
export async function handleCreateAgreementVersion(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const agreementId = typeof input.agreementId === 'string' ? input.agreementId.trim() : '';
  const bump = input.versionBump === 'major' ? 'major' : 'minor';
  if (!agreementId) {
    throw new HttpsError('invalid-argument', 'agreementId is required.');
  }

  const tmplRef = db.collection('agreement_templates').doc(agreementId);
  const tmplSnap = await tmplRef.get();
  if (!tmplSnap.exists) {
    throw new HttpsError('not-found', 'Agreement template not found.');
  }
  const tmplData = tmplSnap.data() || {};

  const validated = validateAgreementContentInput(input);
  if (!validated.ok || !validated.data) {
    throw new HttpsError('invalid-argument', validated.error || 'Invalid new version payload.');
  }
  const c = validated.data;

  const nextVersionNumber = nextSemanticVersion(String(tmplData.latestVersionNumber || '1.0'), bump);
  const nextSeq = Number(tmplData.latestVersionSequence || 1) + 1;
  const verRef = db.collection('agreement_versions').doc();

  const contentHash = computeAgreementContentHash({
    agreementId,
    versionNumber: nextVersionNumber,
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    contentBody: c.contentBody,
    clauses: c.clauses,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    language: c.language,
  });

  const writeBatch = db.batch();

  writeBatch.set(verRef, {
    versionId: verRef.id,
    agreementId,
    versionNumber: nextVersionNumber,
    versionSequence: nextSeq,
    title: c.title,
    agreementType: c.agreementType,
    description: c.description,
    contentBody: c.contentBody,
    clauses: c.clauses,
    effectiveDate: c.effectiveDate,
    expiryDate: c.expiryDate,
    language: c.language,
    applicability: c.applicability,
    contentHash,
    status: 'DRAFT',
    createdBy: auth.uid,
    updatedBy: auth.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    publishedAt: null,
    archivedAt: null,
  });

  writeBatch.update(tmplRef, {
    latestVersionId: verRef.id,
    latestVersionNumber: nextVersionNumber,
    latestVersionSequence: nextSeq,
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('agreement_admin_history').doc(), {
    agreementId,
    versionId: verRef.id,
    action: 'AGREEMENT_VERSION_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    reason: `Created new draft version v${nextVersionNumber}.`,
    summary: { versionNumber: nextVersionNumber, bump },
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'AGREEMENT_VERSION_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'agreement_versions',
    targetId: verRef.id,
    metadata: { agreementId, versionNumber: nextVersionNumber, bump },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    agreementId,
    versionId: verRef.id,
    versionNumber: nextVersionNumber,
    status: 'DRAFT',
    contentHash,
  };
}

/**
 * 4. Admin publishes a DRAFT agreement version (becomes strictly immutable).
 *    Preserves all previously published versions and candidate acceptance records untouched!
 */
export async function handlePublishAgreementVersion(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '';
  const reason =
    typeof input.reason === 'string' && input.reason.trim().length >= 5
      ? input.reason.trim()
      : 'Published agreement version for applicable candidates.';

  if (!versionId) {
    throw new HttpsError('invalid-argument', 'versionId is required.');
  }

  const verRef = db.collection('agreement_versions').doc(versionId);
  const verSnap = await verRef.get();
  if (!verSnap.exists) {
    throw new HttpsError('not-found', 'Agreement version not found.');
  }
  const verData = verSnap.data() || {};
  if (verData.status !== 'DRAFT') {
    throw new HttpsError(
      'failed-precondition',
      `Only DRAFT versions can be published (current status: ${verData.status}).`
    );
  }

  const agreementId = String(verData.agreementId);
  const tmplRef = db.collection('agreement_templates').doc(agreementId);
  const tmplSnap = await tmplRef.get();
  const previousActiveVersionId = tmplSnap.data()?.activeVersionId || null;

  const writeBatch = db.batch();

  // Archive previous active version status ONLY on template pointer; keep prior version doc immutable!
  if (previousActiveVersionId && previousActiveVersionId !== versionId) {
    writeBatch.update(db.collection('agreement_versions').doc(String(previousActiveVersionId)), {
      status: 'ARCHIVED',
      archivedAt: FieldValue.serverTimestamp(),
      updatedBy: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  writeBatch.update(verRef, {
    status: 'PUBLISHED',
    publishedAt: FieldValue.serverTimestamp(),
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.update(tmplRef, {
    title: verData.title,
    agreementType: verData.agreementType,
    description: verData.description,
    language: verData.language,
    applicability: verData.applicability,
    effectiveDate: verData.effectiveDate,
    expiryDate: verData.expiryDate ?? null,
    activeVersionId: versionId,
    activeVersionNumber: verData.versionNumber,
    status: 'PUBLISHED',
    publishedAt: FieldValue.serverTimestamp(),
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('agreement_admin_history').doc(), {
    agreementId,
    versionId,
    action: 'AGREEMENT_PUBLISHED',
    actorUid: auth.uid,
    actorRole: auth.role,
    reason,
    summary: {
      versionNumber: verData.versionNumber,
      previousActiveVersionId,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'AGREEMENT_PUBLISHED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'agreement_versions',
    targetId: versionId,
    metadata: {
      agreementId,
      versionNumber: verData.versionNumber,
      previousActiveVersionId,
      contentHash: verData.contentHash,
      reason,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    agreementId,
    versionId,
    versionNumber: verData.versionNumber,
    previousActiveVersionId,
    status: 'PUBLISHED',
  };
}

/**
 * 5. Admin unpublishes/archives an agreement without erasing any version or acceptance history.
 */
export async function handleArchiveAgreement(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const agreementId = typeof input.agreementId === 'string' ? input.agreementId.trim() : '';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!agreementId) {
    throw new HttpsError('invalid-argument', 'agreementId is required.');
  }
  if (reason.length < 5) {
    throw new HttpsError('invalid-argument', 'A clear archive reason (min 5 chars) is required.');
  }

  const tmplRef = db.collection('agreement_templates').doc(agreementId);
  const tmplSnap = await tmplRef.get();
  if (!tmplSnap.exists) {
    throw new HttpsError('not-found', 'Agreement template not found.');
  }
  const activeVersionId = tmplSnap.data()?.activeVersionId || null;

  const writeBatch = db.batch();
  writeBatch.update(tmplRef, {
    status: 'ARCHIVED',
    activeVersionId: null,
    archivedAt: FieldValue.serverTimestamp(),
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (activeVersionId) {
    writeBatch.update(db.collection('agreement_versions').doc(String(activeVersionId)), {
      status: 'ARCHIVED',
      archivedAt: FieldValue.serverTimestamp(),
      updatedBy: auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  writeBatch.set(db.collection('agreement_admin_history').doc(), {
    agreementId,
    versionId: activeVersionId,
    action: 'AGREEMENT_ARCHIVED',
    actorUid: auth.uid,
    actorRole: auth.role,
    reason,
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'AGREEMENT_ARCHIVED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'agreement_templates',
    targetId: agreementId,
    metadata: { previousActiveVersionId: activeVersionId, reason },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return { ok: true, agreementId, status: 'ARCHIVED' };
}

/**
 * 6. Admin deletes an UNUSED DRAFT version ONLY.
 *    STRICT SAFETY: Published/Archived versions and ANY version with candidate acceptances CANNOT be deleted!
 */
export async function handleDeleteAgreementDraft(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '';
  if (!versionId) {
    throw new HttpsError('invalid-argument', 'versionId is required.');
  }

  const verRef = db.collection('agreement_versions').doc(versionId);
  const verSnap = await verRef.get();
  if (!verSnap.exists) {
    throw new HttpsError('not-found', 'Agreement version not found.');
  }
  const verData = verSnap.data() || {};
  if (verData.status !== 'DRAFT') {
    throw new HttpsError(
      'failed-precondition',
      `Cannot delete ${verData.status} agreement version. Only unused DRAFT versions may be deleted.`
    );
  }

  // Double-check zero acceptance records exist for this version
  const accSnap = await db
    .collection('candidate_agreement_acceptances')
    .where('versionId', '==', versionId)
    .limit(1)
    .get();
  if (!accSnap.empty) {
    throw new HttpsError(
      'failed-precondition',
      'Cannot delete an agreement version referenced by candidate acceptance records.'
    );
  }

  const agreementId = String(verData.agreementId);
  const otherVersSnap = await db
    .collection('agreement_versions')
    .where('agreementId', '==', agreementId)
    .get();
  const remaining = otherVersSnap.docs.filter((d) => d.id !== versionId);

  const writeBatch = db.batch();
  writeBatch.delete(verRef);

  if (remaining.length === 0) {
    // Also remove empty template if it has no other versions & zero acceptances
    writeBatch.delete(db.collection('agreement_templates').doc(agreementId));
  }

  writeBatch.set(db.collection('agreement_admin_history').doc(), {
    agreementId,
    versionId,
    action: 'AGREEMENT_DRAFT_DELETED',
    actorUid: auth.uid,
    actorRole: auth.role,
    reason: `Deleted unused draft v${verData.versionNumber}.`,
    createdAt: FieldValue.serverTimestamp(),
  });

  writeBatch.set(db.collection('audit_logs').doc(), {
    action: 'AGREEMENT_DRAFT_DELETED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'agreement_versions',
    targetId: versionId,
    metadata: { agreementId, versionNumber: verData.versionNumber, templateDeleted: remaining.length === 0 },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return { ok: true, deletedVersionId: versionId, templateDeleted: remaining.length === 0 };
}

/**
 * 7. Admin lists all agreements, versions, and acceptance counts.
 */
export async function handleListAdminAgreements(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  requireAdminCaller(caller);
  const [tmplsSnap, versSnap, accSnap] = await Promise.all([
    db.collection('agreement_templates').get(),
    db.collection('agreement_versions').get(),
    db.collection('candidate_agreement_acceptances').get(),
  ]);

  const versions = versSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) }));
  const acceptances = accSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) }));
  const templates = tmplsSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) }));

  return { ok: true, templates, versions, acceptances };
}

/**
 * 8. Admin inspects full agreement details, version history, and candidate acceptances.
 */
export async function handleGetAdminAgreementDetail(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const agreementId = typeof input.agreementId === 'string' ? input.agreementId.trim() : '';
  if (!agreementId) {
    throw new HttpsError('invalid-argument', 'agreementId is required.');
  }

  const [tmplSnap, versSnap, accSnap, histSnap] = await Promise.all([
    db.collection('agreement_templates').doc(agreementId).get(),
    db.collection('agreement_versions').where('agreementId', '==', agreementId).get(),
    db.collection('candidate_agreement_acceptances').where('agreementId', '==', agreementId).get(),
    db.collection('agreement_admin_history').where('agreementId', '==', agreementId).get(),
  ]);

  if (!tmplSnap.exists) {
    throw new HttpsError('not-found', 'Agreement not found.');
  }

  return {
    ok: true,
    template: { id: tmplSnap.id, ...serializeDoc(tmplSnap.data() || {}) },
    versions: versSnap.docs
      .map((d) => ({ id: d.id, ...serializeDoc(d.data()) }))
      .sort((a, b) => Number((b as Record<string, unknown>).versionSequence || 0) - Number((a as Record<string, unknown>).versionSequence || 0)),
    acceptances: accSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
    adminHistory: histSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
  };
}

// ============================================================================
// CANDIDATE APPLICABLE AGREEMENTS & SECURE OTP ACCEPTANCE
// ============================================================================

/**
 * 9. Server-side determination of applicable published agreements for the authenticated candidate.
 *    NEVER trusts client-supplied version IDs as proof of applicability.
 */
export async function handleGetCandidateApplicableAgreements(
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
      'You are not authorized to view another candidate agreements.'
    );
  }

  const [candSnap, pubVersSnap, accSnap] = await Promise.all([
    db.collection('candidates').doc(targetUid).get(),
    db.collection('agreement_versions').where('status', '==', 'PUBLISHED').get(),
    db.collection('candidate_agreement_acceptances').where('candidateUid', '==', targetUid).get(),
  ]);

  const candData = candSnap.exists ? candSnap.data() || {} : {};
  const assignedProjectId = candData.assignedProjectId ? String(candData.assignedProjectId) : null;
  const today = todayIsoUtc();

  const acceptances = accSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) }));
  const acceptedVersionIds = new Set(
    acceptances.map((a) => String((a as Record<string, unknown>).versionId || ''))
  );
  const acceptedAgreementIds = new Set(
    acceptances.map((a) => String((a as Record<string, unknown>).agreementId || ''))
  );

  const applicableAgreements: Array<Record<string, unknown>> = [];
  let pendingMandatoryCount = 0;

  for (const d of pubVersSnap.docs) {
    const v = d.data() || {};
    const app = v.applicability as AgreementApplicability;
    const isApplicable = isAgreementApplicableToCandidate({
      version: {
        status: String(v.status || ''),
        effectiveDate: String(v.effectiveDate || ''),
        expiryDate: v.expiryDate ? String(v.expiryDate) : null,
        applicability: app,
      },
      candidateRole: 'candidate',
      assignedProjectId,
      todayIsoDate: today,
    });
    if (!isApplicable) continue;

    const acceptedExact = acceptedVersionIds.has(d.id);
    const acceptedEarlierVersion =
      !acceptedExact && acceptedAgreementIds.has(String(v.agreementId || ''));
    const requiresAction =
      !acceptedExact && (!acceptedEarlierVersion || app?.requireReacceptanceOnNewVersion !== false);

    if (app?.mandatory && requiresAction) {
      pendingMandatoryCount += 1;
    }

    applicableAgreements.push({
      ...serializeDoc(v),
      versionId: d.id,
      acceptedExactVersion: acceptedExact,
      acceptedEarlierVersion,
      requiresAcceptance: requiresAction,
    });
  }

  return {
    ok: true,
    candidateUid: targetUid,
    applicableAgreements,
    acceptances,
    pendingMandatoryCount,
    allMandatoryAccepted: pendingMandatoryCount === 0,
  };
}

/**
 * 10. Initiates a short-lived, single-use Email OTP challenge bound to
 *     (candidateUid, agreementId, versionId, sessionId).
 *     - Fails closed if no production email provider is configured (never invents fake OTP!).
 *     - Never stores or logs plaintext OTP.
 *     - Enforces 60s resend cooldown and blocks duplicate acceptance.
 */
export async function handleInitiateAgreementAcceptanceOtp(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  providerOverride?: AgreementOtpEmailProvider,
  env: NodeJS.ProcessEnv = process.env
) {
  const auth = requireCandidateCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const agreementId = typeof input.agreementId === 'string' ? input.agreementId.trim() : '';
  const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '';
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';

  if (!agreementId || !versionId || sessionId.length < 8 || sessionId.length > 128) {
    throw new HttpsError(
      'invalid-argument',
      'Valid agreementId, versionId, and sessionId (8–128 chars) are required.'
    );
  }

  // Server-side verification that version is PUBLISHED and applicable to this candidate
  const [candSnap, verSnap] = await Promise.all([
    db.collection('candidates').doc(auth.uid).get(),
    db.collection('agreement_versions').doc(versionId).get(),
  ]);
  if (!candSnap.exists) {
    throw new HttpsError('not-found', 'Candidate profile not found.');
  }
  if (!verSnap.exists) {
    throw new HttpsError('not-found', 'Agreement version not found.');
  }
  const candData = candSnap.data() || {};
  const verData = verSnap.data() || {};

  if (String(verData.agreementId) !== agreementId) {
    throw new HttpsError('invalid-argument', 'versionId does not belong to the specified agreementId.');
  }

  const applicable = isAgreementApplicableToCandidate({
    version: {
      status: String(verData.status || ''),
      effectiveDate: String(verData.effectiveDate || ''),
      expiryDate: verData.expiryDate ? String(verData.expiryDate) : null,
      applicability: verData.applicability as AgreementApplicability,
    },
    candidateRole: 'candidate',
    assignedProjectId: candData.assignedProjectId ? String(candData.assignedProjectId) : null,
    todayIsoDate: todayIsoUtc(),
  });
  if (!applicable) {
    throw new HttpsError(
      'failed-precondition',
      'Specified agreement version is not currently published or applicable to this candidate.'
    );
  }

  // Prevent duplicate acceptance for the same immutable version
  const acceptanceDocId = `${auth.uid}_${versionId}`;
  const existingAcc = await db
    .collection('candidate_agreement_acceptances')
    .doc(acceptanceDocId)
    .get();
  if (existingAcc.exists) {
    throw new HttpsError(
      'already-exists',
      'You have already accepted this exact agreement version.'
    );
  }

  // Enforce 60s resend cooldown on active challenges for this candidate + version
  const nowMs = Date.now();
  const recentSnap = await db
    .collection('agreement_acceptance_challenges')
    .where('candidateUid', '==', auth.uid)
    .where('versionId', '==', versionId)
    .get();

  for (const chDoc of recentSnap.docs) {
    const ch = chDoc.data();
    const cdDate =
      ch.cooldownUntil && typeof ch.cooldownUntil.toDate === 'function'
        ? ch.cooldownUntil.toDate()
        : null;
    if (ch.status === 'PENDING' && cdDate && nowMs < cdDate.getTime()) {
      throw new HttpsError(
        'resource-exhausted',
        'Please wait for the resend cooldown period (60 seconds) before requesting a new OTP.'
      );
    }
  }

  const recipientEmail = String(auth.email || candData.email || '').trim();
  if (!recipientEmail) {
    throw new HttpsError('failed-precondition', 'Candidate email address is required for email OTP.');
  }

  const pepperConfig = resolveOtpHmacPepperConfig(env);
  if (!pepperConfig.ok || !pepperConfig.activePepper) {
    throw new HttpsError(
      'failed-precondition',
      pepperConfig.error || 'Server OTP HMAC pepper is not configured.'
    );
  }

  const provider = providerOverride || resolveAgreementOtpEmailProvider(env);
  if (!provider.isConfigured()) {
    throw new HttpsError(
      'failed-precondition',
      'Email OTP provider is not configured. Acceptance cannot proceed without a verified email OTP provider.'
    );
  }

  const challengeRef = db.collection('agreement_acceptance_challenges').doc();
  const otpCode = generateSixDigitOtp();
  const salt = generateOtpSalt();
  const otpHash = hashOtpChallenge({
    otpCode,
    salt,
    pepper: pepperConfig.activePepper,
    candidateUid: auth.uid,
    agreementId,
    versionId,
    sessionId,
  });

  const expiresAt = Timestamp.fromMillis(nowMs + OTP_TTL_SECONDS * 1000);
  const cooldownUntil = Timestamp.fromMillis(nowMs + OTP_RESEND_COOLDOWN_SECONDS * 1000);

  // Dispatch via configured provider BEFORE activating challenge (fails closed on dispatch error!)
  const dispatch = await provider.sendOtpEmail({
    challengeId: challengeRef.id,
    recipientEmail,
    agreementTitle: String(verData.title || ''),
    versionNumber: String(verData.versionNumber || ''),
    otpCode,
    expiresMinutes: Math.round(OTP_TTL_SECONDS / 60),
  });

  if (!dispatch.ok) {
    throw new HttpsError(
      'failed-precondition',
      dispatch.error || 'Failed to dispatch OTP email challenge.'
    );
  }

  const auditRef = db.collection('audit_logs').doc();
  const writeBatch = db.batch();

  // NEVER store plaintext OTP or server pepper! Only peppered, salted HMAC-SHA256 hash.
  writeBatch.set(challengeRef, {
    challengeId: challengeRef.id,
    candidateUid: auth.uid,
    agreementId,
    versionId,
    versionNumber: verData.versionNumber,
    sessionId,
    otpHash,
    salt,
    hashAlgorithm: 'hmac-sha256-peppered-v1',
    attemptCount: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    consumed: false,
    consumedAt: null,
    status: 'PENDING',
    providerId: dispatch.providerId,
    expiresAt,
    cooldownUntil,
    createdAt: FieldValue.serverTimestamp(),
  });

  // Mandatory audit log — NEVER logs OTP value!
  writeBatch.set(auditRef, {
    action: 'AGREEMENT_ACCEPTANCE_INITIATED',
    actorUid: auth.uid,
    actorRole: auth.role || 'candidate',
    targetUid: auth.uid,
    targetCollection: 'agreement_versions',
    targetId: versionId,
    metadata: {
      agreementId,
      versionNumber: verData.versionNumber,
      challengeId: challengeRef.id,
      providerId: dispatch.providerId,
      expiresInSeconds: OTP_TTL_SECONDS,
    },
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatch.commit();

  return {
    ok: true,
    challengeId: challengeRef.id,
    agreementId,
    versionId,
    expiresAt: expiresAt.toDate().toISOString(),
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    providerStatus: dispatch.status,
  };
}

/**
 * 11. Verifies OTP challenge + explicit candidate consent and writes an IMMUTABLE acceptance record.
 *     - Enforces explicitConsentAccepted === true (no preselected acceptance).
 *     - Enforces UID + agreementId + versionId + sessionId binding.
 *     - Enforces server-side expiry, max attempts (5), single-use consumption (anti-replay), and duplicate-acceptance prevention.
 *     - Persists mandatory audit logs (`AGREEMENT_OTP_VERIFIED`, `AGREEMENT_ACCEPTED`); fails closed if audit write fails.
 */
export async function handleVerifyOtpAndAcceptAgreement(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  env: NodeJS.ProcessEnv = process.env
) {
  const auth = requireCandidateCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const challengeId = typeof input.challengeId === 'string' ? input.challengeId.trim() : '';
  const agreementId = typeof input.agreementId === 'string' ? input.agreementId.trim() : '';
  const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : '';
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
  const otpCode = typeof input.otpCode === 'string' ? input.otpCode.trim() : '';
  const explicitConsentAccepted = input.explicitConsentAccepted === true;

  if (!explicitConsentAccepted) {
    throw new HttpsError(
      'invalid-argument',
      'Explicit candidate consent checkbox acceptance is required.'
    );
  }
  if (!challengeId || !agreementId || !versionId || !sessionId || !/^\d{6}$/.test(otpCode)) {
    throw new HttpsError(
      'invalid-argument',
      'Valid challengeId, agreementId, versionId, sessionId, and 6-digit otpCode are required.'
    );
  }

  const challengeRef = db.collection('agreement_acceptance_challenges').doc(challengeId);
  const verRef = db.collection('agreement_versions').doc(versionId);
  const candRef = db.collection('candidates').doc(auth.uid);
  const acceptanceDocId = `${auth.uid}_${versionId}`;
  const acceptanceRef = db.collection('candidate_agreement_acceptances').doc(acceptanceDocId);

  const [challengeSnap, verSnap, candSnap, existingAccSnap] = await Promise.all([
    challengeRef.get(),
    verRef.get(),
    candRef.get(),
    acceptanceRef.get(),
  ]);

  if (existingAccSnap.exists) {
    throw new HttpsError(
      'already-exists',
      'This agreement version has already been accepted by your account.'
    );
  }
  if (!challengeSnap.exists) {
    throw new HttpsError('not-found', 'OTP verification challenge not found.');
  }

  const ch = challengeSnap.data() || {};

  // Strict session & identity binding MUST run before checking other records!
  if (
    ch.candidateUid !== auth.uid ||
    ch.agreementId !== agreementId ||
    ch.versionId !== versionId ||
    ch.sessionId !== sessionId
  ) {
    throw new HttpsError(
      'permission-denied',
      'OTP challenge binding mismatch (candidate, agreement, version, or session does not match).'
    );
  }

  if (!verSnap.exists || !candSnap.exists) {
    throw new HttpsError('not-found', 'Agreement version or candidate profile not found.');
  }

  const verData = verSnap.data() || {};
  const candData = candSnap.data() || {};

  if (ch.consumed === true || ch.status === 'CONSUMED') {
    throw new HttpsError(
      'failed-precondition',
      'OTP challenge has already been consumed (replay prevented).'
    );
  }

  const expiresDate =
    ch.expiresAt && typeof ch.expiresAt.toDate === 'function' ? ch.expiresAt.toDate() : null;
  if (!expiresDate || Date.now() > expiresDate.getTime()) {
    await challengeRef.update({ status: 'EXPIRED', updatedAt: FieldValue.serverTimestamp() });
    throw new HttpsError('failed-precondition', 'OTP has expired. Request a new OTP challenge.');
  }

  const currentAttempts = Number(ch.attemptCount || 0);
  const maxAttempts = Number(ch.maxAttempts || OTP_MAX_ATTEMPTS);
  if (currentAttempts >= maxAttempts || ch.status === 'LOCKED') {
    throw new HttpsError(
      'resource-exhausted',
      'Maximum OTP verification attempts exceeded. Challenge is locked.'
    );
  }

  const pepperConfig = resolveOtpHmacPepperConfig(env);
  if (!pepperConfig.ok || !pepperConfig.activePepper) {
    throw new HttpsError(
      'failed-precondition',
      pepperConfig.error || 'Server OTP HMAC pepper is not configured.'
    );
  }

  const verification = verifyOtpChallengeWithPeppers({
    expectedHashHex: String(ch.otpHash || ''),
    otpCode,
    salt: String(ch.salt || ''),
    candidateUid: auth.uid,
    agreementId,
    versionId,
    sessionId,
    activePepper: pepperConfig.activePepper,
    previousPepper: pepperConfig.previousPepper,
  });

  if (!verification.matched) {
    const nextAttempts = currentAttempts + 1;
    await challengeRef.update({
      attemptCount: nextAttempts,
      status: nextAttempts >= maxAttempts ? 'LOCKED' : 'PENDING',
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError(
      'permission-denied',
      nextAttempts >= maxAttempts
        ? 'Invalid OTP. Maximum attempts reached; challenge is now locked.'
        : `Invalid OTP code. ${maxAttempts - nextAttempts} attempt(s) remaining.`
    );
  }

  // Re-verify version is still PUBLISHED and applicable
  const stillApplicable = isAgreementApplicableToCandidate({
    version: {
      status: String(verData.status || ''),
      effectiveDate: String(verData.effectiveDate || ''),
      expiryDate: verData.expiryDate ? String(verData.expiryDate) : null,
      applicability: verData.applicability as AgreementApplicability,
    },
    candidateRole: 'candidate',
    assignedProjectId: candData.assignedProjectId ? String(candData.assignedProjectId) : null,
    todayIsoDate: todayIsoUtc(),
  });
  if (!stillApplicable) {
    throw new HttpsError(
      'failed-precondition',
      'Agreement version is no longer published or applicable.'
    );
  }

  const agreementSnapshot = {
    agreementId,
    versionId,
    versionNumber: String(verData.versionNumber || ''),
    title: String(verData.title || ''),
    agreementType: String(verData.agreementType || ''),
    description: String(verData.description || ''),
    contentBody: String(verData.contentBody || ''),
    clauses: (verData.clauses || []) as AgreementClause[],
    effectiveDate: String(verData.effectiveDate || ''),
    expiryDate: verData.expiryDate ? String(verData.expiryDate) : null,
    language: String(verData.language || 'en-IN'),
  };

  // Atomic transaction: consume challenge + create immutable acceptance + write mandatory audit logs
  await db.runTransaction(async (tx) => {
    const freshCh = await tx.get(challengeRef);
    const freshAcc = await tx.get(acceptanceRef);
    if (freshAcc.exists) {
      throw new HttpsError('already-exists', 'Agreement version already accepted.');
    }
    if (freshCh.data()?.consumed === true) {
      throw new HttpsError('failed-precondition', 'OTP challenge already consumed.');
    }

    tx.update(challengeRef, {
      consumed: true,
      consumedAt: FieldValue.serverTimestamp(),
      status: 'CONSUMED',
      attemptCount: currentAttempts + 1,
    });

    tx.set(acceptanceRef, {
      acceptanceId: acceptanceDocId,
      candidateUid: auth.uid,
      candidateId: String(candData.candidateId || ''),
      agreementId,
      versionId,
      versionNumber: String(verData.versionNumber || ''),
      contentHash: String(verData.contentHash || ''),
      agreementSnapshot,
      acceptedAt: FieldValue.serverTimestamp(),
      otpVerificationStatus: 'VERIFIED',
      challengeId,
      acceptanceStatus: 'ACCEPTED',
      idempotencyKey: acceptanceDocId,
      auditMetadata: {
        consentType: 'email_otp_authenticated_consent',
        legalNote:
          'OTP acceptance records authenticated candidate consent; legally certified e-signature requires a separate e-sign provider/legal review.',
        sessionId,
      },
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.update(candRef, {
      agreementStatus: 'ACCEPTED',
      latestAcceptedAgreementVersionId: versionId,
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: 'AGREEMENT_OTP_VERIFIED',
      actorUid: auth.uid,
      actorRole: auth.role || 'candidate',
      targetUid: auth.uid,
      targetCollection: 'agreement_acceptance_challenges',
      targetId: challengeId,
      metadata: { agreementId, versionId, versionNumber: verData.versionNumber },
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: 'AGREEMENT_ACCEPTED',
      actorUid: auth.uid,
      actorRole: auth.role || 'candidate',
      targetUid: auth.uid,
      targetCollection: 'candidate_agreement_acceptances',
      targetId: acceptanceDocId,
      metadata: {
        agreementId,
        versionId,
        versionNumber: verData.versionNumber,
        contentHash: verData.contentHash,
        challengeId,
      },
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return {
    ok: true,
    acceptanceId: acceptanceDocId,
    agreementId,
    versionId,
    versionNumber: verData.versionNumber,
    contentHash: verData.contentHash,
    acceptanceStatus: 'ACCEPTED',
    otpVerificationStatus: 'VERIFIED',
  };
}

/**
 * STRICTLY EMULATOR-ONLY test helper callable to inspect the in-memory OTP for automated E2E tests.
 * Always fails closed (`permission-denied`) in production or when `AGREEMENT_OTP_EMULATOR_TEST_MODE !== 'true'`.
 */
export async function handleReadEmulatorTestOtp(
  caller: AuthContextInfo | null,
  rawPayload: unknown,
  env: NodeJS.ProcessEnv = process.env
) {
  requireAuthContext(caller);
  if (!isLocalEmulatorRuntime(env) || env.AGREEMENT_OTP_EMULATOR_TEST_MODE !== 'true') {
    throw new HttpsError(
      'permission-denied',
      'Test OTP retrieval is strictly disabled outside local Emulator test mode.'
    );
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const challengeId = typeof input.challengeId === 'string' ? input.challengeId.trim() : '';
  const otp = peekEmulatorTestOtpForChallenge(challengeId, env);
  if (!otp) {
    throw new HttpsError('not-found', 'No emulator test OTP found for this challengeId.');
  }
  return { ok: true, otpCode: otp };
}
