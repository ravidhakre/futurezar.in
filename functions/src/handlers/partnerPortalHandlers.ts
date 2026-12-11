import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import { sanitizeStructuredText } from '../domain/agreementDomain';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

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
  for (const k of ['createdAt', 'updatedAt', 'assignedAt']) {
    if (k in out) out[k] = serializeTs(out[k]);
  }
  return out;
}

/**
 * 1. Vendor Portal Data (strictly isolated to own vendorUid; ZERO access to candidate KYC/bank/PII).
 */
export async function handleGetVendorPortalData(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedVendorUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const isAdmin = Boolean(auth.role && ADMIN_ROLES.has(auth.role));
  if (auth.role !== 'vendor' && !isAdmin) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Vendor partners or Admin staff may access the Vendor Portal.'
    );
  }

  const targetVendorUid =
    typeof requestedVendorUid === 'string' && requestedVendorUid.trim()
      ? requestedVendorUid.trim()
      : auth.uid;

  if (!isAdmin && targetVendorUid !== auth.uid) {
    throw new HttpsError(
      'permission-denied',
      'Vendors are strictly isolated and cannot access another vendor partner records.'
    );
  }

  const [vendorSnap, projectsSnap, assignmentsSnap, notifsSnap] = await Promise.all([
    db.collection('vendors').doc(targetVendorUid).get(),
    db
      .collection('projects')
      .where('assignedVendorUids', 'array-contains', targetVendorUid)
      .get(),
    db
      .collection('project_assignments')
      .where('vendorUid', '==', targetVendorUid)
      .get(),
    db
      .collection('notifications')
      .where('recipientUid', '==', targetVendorUid)
      .limit(25)
      .get(),
  ]);

  const projects = projectsSnap.docs.map((d) => {
    const p = serializeDoc(d.data());
    // Strip corporate client UID & other vendors' UIDs for strict multi-tenant privacy
    delete p.corporateClientUid;
    delete p.assignedVendorUids;
    return { id: d.id, ...p };
  });

  // Strict allowlist for vendor-visible team members — NEVER returns KYC, bank, mobile, email, or private PII
  const teamAssignments = assignmentsSnap.docs.map((d) => {
    const a = d.data();
    return {
      assignmentId: d.id,
      projectId: String(a.projectId || ''),
      projectTitle: String(a.projectTitle || ''),
      candidateId: String(a.candidateId || ''),
      candidateName: String(a.candidateName || ''),
      targetHours: Number(a.targetHours || 0),
      status: String(a.status || 'ACTIVE'),
      assignedAt: serializeTs(a.assignedAt),
    };
  });

  return {
    ok: true,
    vendorUid: targetVendorUid,
    profile: vendorSnap.exists ? { id: vendorSnap.id, ...serializeDoc(vendorSnap.data() || {}) } : null,
    projects,
    teamAssignments,
    notices: notifsSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
  };
}

/**
 * 2. Corporate Client Portal Data (strictly tenant-isolated by `corporateClientUid`).
 *    - Never exposes other companies' projects, candidate KYC, or bank details.
 */
export async function handleGetCorporatePortalData(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedCorporateUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const isAdmin = Boolean(auth.role && ADMIN_ROLES.has(auth.role));
  if (auth.role !== 'corporate' && !isAdmin) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Corporate Client users or Admin staff may access the Corporate Portal.'
    );
  }

  const targetCorpUid =
    typeof requestedCorporateUid === 'string' && requestedCorporateUid.trim()
      ? requestedCorporateUid.trim()
      : auth.uid;

  if (!isAdmin && targetCorpUid !== auth.uid) {
    throw new HttpsError(
      'permission-denied',
      'Corporate clients are strictly tenant-isolated and cannot access another company data.'
    );
  }

  const [corpSnap, projectsSnap, requestsSnap, assignmentsSnap, notifsSnap] = await Promise.all([
    db.collection('corporate_clients').doc(targetCorpUid).get(),
    db.collection('projects').where('corporateClientUid', '==', targetCorpUid).get(),
    db
      .collection('corporate_project_requests')
      .where('corporateClientUid', '==', targetCorpUid)
      .get(),
    db
      .collection('project_assignments')
      .where('corporateClientUid', '==', targetCorpUid)
      .get(),
    db
      .collection('notifications')
      .where('recipientUid', '==', targetCorpUid)
      .limit(25)
      .get(),
  ]);

  const projects = projectsSnap.docs.map((d) => {
    const p = serializeDoc(d.data());
    delete p.assignedVendorUids;
    return { id: d.id, ...p };
  });

  // Aggregated non-PII project workforce performance summaries only
  const performanceByProject: Record<
    string,
    { projectId: string; projectTitle: string; assignedWorkers: number; totalTargetHours: number }
  > = {};
  for (const aDoc of assignmentsSnap.docs) {
    const a = aDoc.data();
    const pId = String(a.projectId || '');
    if (!performanceByProject[pId]) {
      performanceByProject[pId] = {
        projectId: pId,
        projectTitle: String(a.projectTitle || ''),
        assignedWorkers: 0,
        totalTargetHours: 0,
      };
    }
    performanceByProject[pId].assignedWorkers += 1;
    performanceByProject[pId].totalTargetHours += Number(a.targetHours || 0);
  }

  return {
    ok: true,
    corporateUid: targetCorpUid,
    profile: corpSnap.exists ? { id: corpSnap.id, ...serializeDoc(corpSnap.data() || {}) } : null,
    projects,
    projectRequests: requestsSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
    operationalSummaries: Object.values(performanceByProject),
    announcements: notifsSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
  };
}

/**
 * 3. Corporate Client submits a new AI Training Project Brief (tenant-bound to auth.uid).
 */
export async function handleSubmitCorporateProjectBrief(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  if (auth.role !== 'corporate') {
    throw new HttpsError(
      'permission-denied',
      'Only Corporate Client accounts may submit corporate project briefs.'
    );
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const title = sanitizeStructuredText(input.title, 'title', 3, 160);
  if (!title.ok || !title.value) throw new HttpsError('invalid-argument', title.error || 'Invalid title.');

  const industry = sanitizeStructuredText(input.industry, 'industry', 2, 80);
  if (!industry.ok || !industry.value) {
    throw new HttpsError('invalid-argument', industry.error || 'Invalid industry.');
  }

  const description = sanitizeStructuredText(input.description, 'description', 10, 3000);
  if (!description.ok || !description.value) {
    throw new HttpsError('invalid-argument', description.error || 'Invalid description.');
  }

  const requiredWorkers = Number(input.requiredWorkers ?? 10);
  if (!Number.isInteger(requiredWorkers) || requiredWorkers < 1 || requiredWorkers > 10000) {
    throw new HttpsError('invalid-argument', 'requiredWorkers must be an integer between 1 and 10000.');
  }

  const reqRef = db.collection('corporate_project_requests').doc();
  const batch = db.batch();
  batch.set(reqRef, {
    requestId: reqRef.id,
    corporateClientUid: auth.uid,
    title: title.value,
    industry: industry.value,
    description: description.value,
    workMode: typeof input.workMode === 'string' ? input.workMode.trim().slice(0, 60) : 'Hybrid',
    location: typeof input.location === 'string' ? input.location.trim().slice(0, 120) : 'Pan-India',
    requiredWorkers,
    status: 'SUBMITTED_FOR_REVIEW',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(db.collection('audit_logs').doc(), {
    action: 'CORPORATE_PROJECT_BRIEF_SUBMITTED',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: auth.uid,
    targetCollection: 'corporate_project_requests',
    targetId: reqRef.id,
    metadata: { title: title.value, industry: industry.value, requiredWorkers },
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { ok: true, requestId: reqRef.id, status: 'SUBMITTED_FOR_REVIEW' };
}
