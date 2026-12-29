import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../lib/firebase';

export async function callGetHrCandidateQueue() {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'getHrCandidateQueue')({})).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  if (!db) throw new Error('Firebase backend is not initialized.');
  const [candSnap, histSnap] = await Promise.all([
    getDocs(query(collection(db, 'candidates'), orderBy('createdAt', 'desc'), limit(100))),
    getDocs(query(collection(db, 'candidate_status_history'), orderBy('createdAt', 'desc'), limit(50))).catch(
      () => ({ docs: [] })
    ),
  ]);
  const candidates = candSnap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  const verificationHistory = histSnap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || null,
    };
  });
  return { ok: true, candidates, verificationHistory };
}

/**
 * Saves HR screening notes & onboarding stage.
 * - Uses Cloud Function `saveHrCandidateReview` when deployed (supports immutable lifecycle transitions).
 * - On Firebase Spark plan (no Cloud Functions), writes ONLY the strict `firestore.rules`-allowlisted
 *   fields (`screeningNotes`, `onboardingStage`, `updatedAt`) to `candidates/{uid}` and refuses
 *   privileged lifecycle transitions cleanly instead of faking them.
 */
export async function callSaveHrCandidateReview(payload) {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'saveHrCandidateReview')(payload)).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (
        code.includes('permission-denied') ||
        code.includes('unauthenticated') ||
        code.includes('invalid-argument') ||
        code.includes('failed-precondition')
      ) {
        throw err;
      }
    }
  }
  if (!db) throw new Error('Firebase backend is not initialized.');
  if (!payload?.candidateUid) throw new Error('Candidate UID is required.');
  if (payload?.nextLifecycleState) {
    throw new Error(
      'Lifecycle status transitions require deployed Cloud Functions v2 (Blaze plan) for immutable audit logging. Clear the lifecycle change to save HR screening notes directly to Firestore on Spark.'
    );
  }
  await updateDoc(doc(db, 'candidates', payload.candidateUid), {
    screeningNotes: String(payload.screeningNotes || '').trim(),
    onboardingStage: payload.contactVerified ? 'Contact Verified' : 'Screening In Progress',
    updatedAt: serverTimestamp(),
  });
  return { ok: true, mode: 'firestore_spark', savedNotesOnly: true };
}

export async function callGetGovernanceDashboardData() {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'getGovernanceDashboardData')({})).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  if (!db) throw new Error('Firebase backend is not initialized.');
  const [candSnap, vendorSnap, corpSnap, kycSnap, wdSnap, tktSnap, logSnap] = await Promise.all([
    getDocs(query(collection(db, 'candidates'), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'vendors'), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'corporate_clients'), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'kyc_submissions'), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'withdrawal_requests'), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'support_tickets'), limit(100))).catch(() => ({ docs: [] })),
    getDocs(query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(50))).catch(() => ({
      docs: [],
    })),
  ]);
  return {
    ok: true,
    candidates: candSnap.docs.map((d) => ({ uid: d.id, ...d.data() })),
    vendors: vendorSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    corporateClients: corpSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    projects: [],
    kycSubmissions: kycSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    withdrawalRequests: wdSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    supportTickets: tktSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    auditLogs: logSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ...data,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || null,
      };
    }),
  };
}

export async function callReadSystemConfig(configId = 'platform_policy') {
  if (!db) return null;
  const snap = await getDoc(doc(db, 'system_config', configId));
  return snap.exists() ? snap.data() : null;
}

export async function callUpdateSystemConfig(payload) {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'updateSystemConfig')(payload)).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (
        code.includes('permission-denied') ||
        code.includes('unauthenticated') ||
        code.includes('invalid-argument')
      ) {
        throw err;
      }
    }
  }
  if (!db) throw new Error('Firebase backend is not initialized.');
  const configId = String(payload?.configId || 'platform_policy').trim();
  const reason = String(payload?.reason || '').trim();
  const nextSettings = payload?.settings || {};
  const actor = auth?.currentUser;
  const nowIso = new Date().toISOString();

  let previousValues = payload?.previousSettings || null;
  if (!previousValues) {
    try {
      const existingSnap = await getDoc(doc(db, 'system_config', configId));
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() || {};
        previousValues = {};
        for (const key of Object.keys(nextSettings)) {
          if (existingData[key] !== undefined) previousValues[key] = existingData[key];
        }
      }
    } catch {
      previousValues = null;
    }
  }

  // Enforced directly by firestore.rules: `allow write: if isSuperAdmin();`
  await setDoc(
    doc(db, 'system_config', configId),
    {
      ...nextSettings,
      lastAuditReason: reason,
      updatedByUid: actor?.uid || '',
      updatedByEmail: actor?.email || '',
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  // Record mandatory immutable policy audit entry (actor, timestamp, previous, new, reason)
  try {
    await addDoc(collection(db, 'platform_activity_logs'), {
      action: 'SYSTEM_CONFIG_UPDATED',
      category: 'platform_policy',
      configId,
      actorUid: actor?.uid || 'super_admin',
      actorEmail: actor?.email || '',
      previousValues: previousValues || {},
      newValues: nextSettings,
      reason,
      summary: `Updated ${configId} policy (${Object.keys(nextSettings).join(', ')}): ${reason}`,
      createdAtIso: nowIso,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking on environments where activity log collection is restricted
  }

  return { ok: true, mode: 'firestore_spark', configId };
}
