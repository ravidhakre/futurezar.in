/**
 * FutureZar Phase 4 — Firebase Spark-Compatible Corporate Portal Service
 *
 * Replaces undeployed Firebase Blaze Cloud Functions (`callGetCorporatePortalData` and
 * `callSubmitCorporateProjectBrief`) with strictly tenant-isolated Cloud Firestore operations.
 *
 * Security & Ownership Invariants:
 * 1. Client can read ONLY their own `corporate_clients/{uid}`, `approved_corporate_clients/{uid}`,
 *    and `corporate_project_requests` (`where('clientUid', '==', uid)`).
 * 2. Every submitted project brief defaults explicitly to `ownershipType: 'CLIENT_PROJECT'`
 *    and `status: 'SUBMITTED_FOR_REVIEW'` (enforced both here and in `firestore.rules`).
 * 3. Preserves all existing Client Project recording & report workflows untouched.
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
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { serializeTimestamp } from './candidatePortalSparkService';

/**
 * Loads the authenticated Corporate Client's own profile and submitted project requests directly
 * from Cloud Firestore (100% Spark-compatible, zero Cloud Functions).
 */
export async function fetchCorporatePortalDataSpark(uid, firestoreDb = db) {
  if (!firestoreDb || !uid) {
    return { ok: false, profile: null, projects: [] };
  }

  const [clientSnap, approvedSnap, requestsSnap] = await Promise.all([
    getDoc(doc(firestoreDb, 'corporate_clients', uid)).catch(() => null),
    getDoc(doc(firestoreDb, 'approved_corporate_clients', uid)).catch(() => null),
    getDocs(
      query(
        collection(firestoreDb, 'corporate_project_requests'),
        where('clientUid', '==', uid),
        limit(100)
      )
    ).catch(() => ({ docs: [] })),
  ]);

  const approvedData = approvedSnap?.exists() ? approvedSnap.data() : null;
  const clientData = clientSnap?.exists() ? clientSnap.data() : null;
  const mergedProfile = clientData || approvedData ? { id: uid, ...(approvedData || {}), ...(clientData || {}) } : null;

  const projects = (requestsSnap?.docs || [])
    .map((d) => {
      const p = d.data() || {};
      return {
        id: d.id,
        requestId: d.id,
        title: p.title || 'Client Project Brief',
        industry: p.industry || 'Enterprise AI',
        description: p.description || '',
        workType: p.workType || 'Structured Capture',
        workMode: p.workMode || 'Hybrid',
        location: p.location || 'Pan-India',
        workersAllocated: Number(p.workersAllocated || 0),
        requiredWorkers: Number(p.requiredWorkers || 20),
        startDate: p.startDate || '—',
        endDate: p.endDate || '—',
        specialRequirements: p.specialRequirements || '',
        ownershipType: p.ownershipType || 'CLIENT_PROJECT',
        qaPassRate: p.qaPassRate || 'Pending',
        completion: Number(p.completion ?? 5),
        status: p.status || 'SUBMITTED_FOR_REVIEW',
        createdAtIso: serializeTimestamp(p.createdAt) || '',
      };
    })
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  return {
    ok: true,
    profile: mergedProfile,
    projects,
  };
}

/**
 * Submits a new Client Project Brief directly to Firestore `corporate_project_requests`
 * under strict Spark security rules (`ownershipType == 'CLIENT_PROJECT'`, `clientUid == uid`).
 */
export async function submitCorporateProjectBriefSpark(
  brief,
  { firestoreDb = db, authInstance = auth, companyName = '' } = {}
) {
  const actor = authInstance?.currentUser;
  if (!firestoreDb || !actor) {
    throw new Error('Corporate client authentication is required to submit a project brief.');
  }

  const title = String(brief?.title || '').trim();
  const industry = String(brief?.industry || '').trim();
  const description = String(brief?.description || '').trim();
  const workType = String(brief?.workType || 'Structured Capture').trim();
  const workMode = String(brief?.workMode || 'Hybrid').trim();
  const location = String(brief?.location || '').trim();
  const requiredWorkers = Math.max(1, Math.round(Number(brief?.requiredWorkers || 20)));
  const startDate = String(brief?.startDate || '').trim();
  const endDate = String(brief?.endDate || '').trim();
  const specialRequirements = String(brief?.specialRequirements || '').trim().slice(0, 1000);

  if (title.length < 3) throw new Error('Project title must be at least 3 characters.');
  if (!industry) throw new Error('Industry is required.');
  if (description.length < 10) throw new Error('Project description must be at least 10 characters.');

  const ref = await addDoc(collection(firestoreDb, 'corporate_project_requests'), {
    clientUid: actor.uid,
    clientEmail: String(actor.email || '').trim().toLowerCase(),
    companyName: String(companyName || actor.displayName || 'Corporate Client').trim(),
    ownershipType: 'CLIENT_PROJECT',
    title,
    industry,
    description: description.slice(0, 2000),
    workType,
    workMode,
    location,
    requiredWorkers,
    startDate,
    endDate,
    specialRequirements,
    status: 'SUBMITTED_FOR_REVIEW',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return {
    ok: true,
    requestId: ref.id,
    ownershipType: 'CLIENT_PROJECT',
    status: 'SUBMITTED_FOR_REVIEW',
  };
}
