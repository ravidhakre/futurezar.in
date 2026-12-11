import {
  collection,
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
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../lib/firebase';

export async function callGetVendorPortalData(vendorUid = undefined) {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'getVendorPortalData')(vendorUid ? { vendorUid } : {})).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  const targetUid = vendorUid || auth?.currentUser?.uid;
  if (!db || !targetUid) return { ok: true, profile: null, projects: [], teamAssignments: [] };
  const [profileSnap, assignSnap] = await Promise.all([
    getDoc(doc(db, 'vendors', targetUid)).catch(() => null),
    getDocs(
      query(collection(db, 'project_assignments'), where('vendorUid', '==', targetUid), limit(100))
    ).catch(() => ({ docs: [] })),
  ]);
  return {
    ok: true,
    profile: profileSnap?.exists() ? { id: profileSnap.id, ...profileSnap.data() } : null,
    projects: [],
    teamAssignments: assignSnap.docs.map((d) => ({ assignmentId: d.id, ...d.data() })),
  };
}

export async function saveOwnVendorProfile(uid, updates) {
  if (!db || !uid) throw new Error('Authentication is required.');
  const ref = doc(db, 'vendors', uid);
  const existing = await getDoc(ref).catch(() => null);
  if (existing?.exists()) {
    await updateDoc(ref, {
      businessName: updates.businessName,
      ownerName: updates.ownerName,
      mobile: updates.mobile,
      state: updates.state,
      city: updates.city,
      teamSize: updates.teamSize,
      industryExperience: updates.industryExperience,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(ref, {
      ownerUid: uid,
      businessName: updates.businessName,
      ownerName: updates.ownerName,
      email: updates.email || auth?.currentUser?.email || '',
      mobile: updates.mobile,
      businessType: updates.businessType || 'Workforce Agency',
      gstNumber: updates.gstNumber || '',
      state: updates.state,
      city: updates.city,
      teamSize: updates.teamSize,
      industryExperience: updates.industryExperience,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  return { ok: true };
}

export async function callGetCorporatePortalData(corporateUid = undefined) {
  if (functions) {
    try {
      return (
        await httpsCallable(functions, 'getCorporatePortalData')(
          corporateUid ? { corporateUid } : {}
        )
      ).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  const targetUid = corporateUid || auth?.currentUser?.uid;
  if (!db || !targetUid) return { ok: true, profile: null, projects: [], operationalSummaries: [] };
  const [profileSnap, assignSnap] = await Promise.all([
    getDoc(doc(db, 'corporate_clients', targetUid)).catch(() => null),
    getDocs(
      query(
        collection(db, 'project_assignments'),
        where('corporateClientUid', '==', targetUid),
        limit(100)
      )
    ).catch(() => ({ docs: [] })),
  ]);
  return {
    ok: true,
    profile: profileSnap?.exists() ? { id: profileSnap.id, ...profileSnap.data() } : null,
    projects: [],
    operationalSummaries: assignSnap.docs.map((d) => ({ assignmentId: d.id, ...d.data() })),
  };
}

export async function callSubmitCorporateProjectBrief(payload) {
  if (!functions) {
    throw new Error('Corporate project brief submission requires deployed Cloud Functions v2 (Blaze plan).');
  }
  try {
    return (await httpsCallable(functions, 'submitCorporateProjectBrief')(payload)).data;
  } catch (err) {
    throw new Error(
      err?.message || 'Corporate project brief submission requires deployed Cloud Functions v2 (Blaze plan).'
    );
  }
}
