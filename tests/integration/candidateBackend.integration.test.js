/**
 * FutureZar — Phase 2A Candidate Profile & Lifecycle Backend Emulator Integration Tests
 *
 * Runs exclusively against local Firebase Auth + Firestore + Functions Emulators.
 * Never touches production Firebase services or production data.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  getIdToken,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getFirestore,
  updateDoc,
} from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  httpsCallable,
} from 'firebase/functions';

const PROJECT_ID = 'futurezar-b9ba2';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FS_HOST = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[0];
const FS_PORT = Number((process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[1] || 8080);
const FN_HOST = '127.0.0.1';
const FN_PORT = 5001;

const VALID_CANDIDATE_PAYLOAD = {
  fullName: 'Rohan Deshmukh',
  mobile: '9820451290',
  state: 'Maharashtra',
  city: 'Pune',
  pinCode: '411045',
  education: 'Graduate',
  workPreference: 'Hybrid',
  preferredIndustry: 'Household Activities',
  recordingDevice: {
    deviceType: 'Android',
    brand: 'OnePlus',
    model: 'OnePlus 13',
    customModel: '',
  },
  termsAccepted: true,
};

async function clearEmulators() {
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, {
    method: 'DELETE',
  });
  await fetch(
    `http://${FS_HOST}:${FS_PORT}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
}

/**
 * Uses the local Auth Emulator Admin REST endpoint to assign Custom Claims
 * (simulating server-side Admin SDK `setCustomUserClaims`).
 */
async function setEmulatorCustomRole(uid, role) {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        localId: uid,
        customAttributes: JSON.stringify({ role }),
      }),
    }
  );
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Failed to set emulator custom claim: ${res.status} ${txt}`);
  }
}

describe('FutureZar Phase 2A — Candidate Profile & Lifecycle Backend (Emulator E2E)', () => {
  let app;
  let auth;
  let db;
  let functions;

  let cand1Uid;
  let cand2Uid;
  let hrUid;
  let adminUid;

  beforeAll(async () => {
    await clearEmulators();

    app = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        authDomain: 'futurezar-b9ba2.firebaseapp.com',
        projectId: PROJECT_ID,
      },
      'phase2a-backend-e2e'
    );
    auth = getAuth(app);
    db = getFirestore(app);
    functions = getFunctions(app);

    connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
    connectFirestoreEmulator(db, FS_HOST, FS_PORT);
    connectFunctionsEmulator(functions, FN_HOST, FN_PORT);

    // Provision synthetic emulator test accounts
    const c1 = await createUserWithEmailAndPassword(auth, 'cand1@emulator.test', 'TestPass#2026');
    cand1Uid = c1.user.uid;
    await setEmulatorCustomRole(cand1Uid, 'candidate');

    const c2 = await createUserWithEmailAndPassword(auth, 'cand2@emulator.test', 'TestPass#2026');
    cand2Uid = c2.user.uid;
    await setEmulatorCustomRole(cand2Uid, 'candidate');

    const hr = await createUserWithEmailAndPassword(auth, 'hr1@emulator.test', 'TestPass#2026');
    hrUid = hr.user.uid;
    await setEmulatorCustomRole(hrUid, 'hr');

    const adm = await createUserWithEmailAndPassword(auth, 'admin1@emulator.test', 'TestPass#2026');
    adminUid = adm.user.uid;
    await setEmulatorCustomRole(adminUid, 'admin');

    await signOut(auth);
  }, 30000);

  afterAll(async () => {
    if (auth) await signOut(auth).catch(() => {});
    if (app) await deleteApp(app).catch(() => {});
  });

  async function loginAs(email) {
    const cred = await signInWithEmailAndPassword(auth, email, 'TestPass#2026');
    await getIdToken(cred.user, true);
    return cred.user;
  }

  it('creates a candidate profile via trusted backend with sequential Candidate ID and initial status history', async () => {
    await loginAs('cand1@emulator.test');

    const createFn = httpsCallable(functions, 'createCandidateProfile');
    const created = await createFn(VALID_CANDIDATE_PAYLOAD);

    expect(created.data.uid).toBe(cand1Uid);
    expect(created.data.candidateId).toBe('FZ-CAN-000001');
    expect(created.data.lifecycleState).toBe('Registration Pending');

    // Read own profile & status history
    const getProfileFn = httpsCallable(functions, 'getCandidateProfile');
    const profRes = await getProfileFn({});
    expect(profRes.data.exists).toBe(true);
    expect(profRes.data.profile.candidateId).toBe('FZ-CAN-000001');
    expect(profRes.data.profile.fullName).toBe('Rohan Deshmukh');

    const getStatusFn = httpsCallable(functions, 'getCandidateStatus');
    const statusRes = await getStatusFn({});
    expect(statusRes.data.lifecycleState).toBe('Registration Pending');
    expect(statusRes.data.history).toHaveLength(1);
    expect(statusRes.data.history[0].newStatus).toBe('Registration Pending');
  }, 20000);

  it('allows candidate to update permitted fields and rejects privileged/financial mutations', async () => {
    await loginAs('cand1@emulator.test');
    const updateFn = httpsCallable(functions, 'updateCandidateProfile');

    const okRes = await updateFn({ city: 'Mumbai', preferredIndustry: 'Retail & Commerce' });
    expect(okRes.data.ok).toBe(true);
    expect(okRes.data.updatedFields).toEqual(expect.arrayContaining(['city', 'preferredIndustry']));

    const getProfileFn = httpsCallable(functions, 'getCandidateProfile');
    const profRes = await getProfileFn({});
    expect(profRes.data.profile.city).toBe('Mumbai');

    // Attempt forbidden mutations through callable
    await expect(updateFn({ role: 'admin' })).rejects.toMatchObject({
      code: 'functions/invalid-argument',
    });
    await expect(updateFn({ kycStatus: 'approved' })).rejects.toMatchObject({
      code: 'functions/invalid-argument',
    });
    await expect(updateFn({ walletBalance: 50000 })).rejects.toMatchObject({
      code: 'functions/invalid-argument',
    });
    await expect(updateFn({ lifecycleState: 'Work Active' })).rejects.toMatchObject({
      code: 'functions/invalid-argument',
    });

    // Candidate cannot transition own lifecycle status
    const transitionFn = httpsCallable(functions, 'transitionCandidateStatus');
    await expect(
      transitionFn({
        candidateUid: cand1Uid,
        nextStatus: 'HR Verification',
        reason: 'Candidate self-approval attempt',
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });
  }, 20000);

  it('prevents another candidate from reading Candidate 1 profile or status', async () => {
    await loginAs('cand2@emulator.test');
    const getProfileFn = httpsCallable(functions, 'getCandidateProfile');
    const getStatusFn = httpsCallable(functions, 'getCandidateStatus');

    await expect(getProfileFn({ candidateUid: cand1Uid })).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });
    await expect(getStatusFn({ candidateUid: cand1Uid })).rejects.toMatchObject({
      code: 'functions/permission-denied',
    });
  }, 15000);

  it('enforces HR-scoped transitions, rejects invalid jumps, and records immutable Admin transitions', async () => {
    const transitionFn = httpsCallable(functions, 'transitionCandidateStatus');

    // 1. HR executes permitted initial screening steps
    await loginAs('hr1@emulator.test');
    const step1 = await transitionFn({
      candidateUid: cand1Uid,
      nextStatus: 'HR Verification',
      reason: 'Picked up for initial HR verification.',
    });
    expect(step1.data.previousStatus).toBe('Registration Pending');
    expect(step1.data.newStatus).toBe('HR Verification');

    const step2 = await transitionFn({
      candidateUid: cand1Uid,
      nextStatus: 'KYC Pending',
      reason: 'Screening call passed; unlocking KYC step.',
    });
    expect(step2.data.newStatus).toBe('KYC Pending');

    // HR is blocked from moving past KYC Pending
    await expect(
      transitionFn({
        candidateUid: cand1Uid,
        nextStatus: 'Agreement Pending',
        reason: 'HR attempting compliance step beyond scope.',
      })
    ).rejects.toMatchObject({ code: 'functions/permission-denied' });

    // 2. Admin is still blocked on invalid state jumps (KYC Pending -> Work Active)
    await loginAs('admin1@emulator.test');
    await expect(
      transitionFn({
        candidateUid: cand1Uid,
        nextStatus: 'Work Active',
        reason: 'Attempting illegal skip past agreement and training.',
      })
    ).rejects.toMatchObject({ code: 'functions/failed-precondition' });

    // 3. Admin executes valid sequential compliance & operational transitions
    await transitionFn({
      candidateUid: cand1Uid,
      nextStatus: 'Agreement Pending',
      reason: 'KYC packet received; unlocking agreement signature.',
    });
    await transitionFn({
      candidateUid: cand1Uid,
      nextStatus: 'Under Review',
      reason: 'Agreement signed; queued for final review.',
    });
    await transitionFn({
      candidateUid: cand1Uid,
      nextStatus: 'Approved',
      reason: 'Compliance packet verified and approved by Admin.',
    });

    // 4. Verify candidate reads full immutable status history and cannot tamper with it directly
    await loginAs('cand1@emulator.test');
    const getStatusFn = httpsCallable(functions, 'getCandidateStatus');
    const statusRes = await getStatusFn({});
    expect(statusRes.data.lifecycleState).toBe('Approved');
    expect(statusRes.data.history.length).toBe(6);

    const latestHistoryId = statusRes.data.history[0].id;
    await expect(
      updateDoc(doc(db, 'candidate_status_history', latestHistoryId), {
        reason: 'Candidate tampered with audit history',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });
  }, 25000);
});
