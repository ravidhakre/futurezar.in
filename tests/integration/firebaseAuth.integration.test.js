import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  confirmPasswordReset,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getDoc,
  getFirestore,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

const AUTH_ORIGIN = `http://${AUTH_EMULATOR_HOST}`;
const [FS_HOST, FS_PORT_STR] = FIRESTORE_EMULATOR_HOST.split(':');
const FS_PORT = Number(FS_PORT_STR || 8080);

async function clearAuthEmulator() {
  await fetch(`${AUTH_ORIGIN}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
}

async function fetchEmulatorOobCodes() {
  const res = await fetch(`${AUTH_ORIGIN}/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
  const data = await res.json();
  return data.oobCodes || [];
}

let app;
let auth;
let db;

describe('FutureZar Phase 1B — Firebase Auth & Firestore Emulator Integration', () => {
  const candA = {
    email: 'candidate.a@futurezar-test.in',
    password: 'StrongPassword#2026',
    newPassword: 'UpdatedPassword#2026',
    fullName: 'Aarav Kulkarni',
  };
  const candB = {
    email: 'candidate.b@futurezar-test.in',
    password: 'StrongPassword#2026',
    fullName: 'Priya Menon',
  };

  let uidA = '';
  let uidB = '';

  beforeAll(async () => {
    await clearAuthEmulator();

    app = initializeApp(
      {
        apiKey: 'demo-emulator-api-key',
        authDomain: `${PROJECT_ID}.firebaseapp.com`,
        projectId: PROJECT_ID,
      },
      'futurezar-auth-integration-test'
    );

    auth = getAuth(app);
    db = getFirestore(app);
    connectAuthEmulator(auth, AUTH_ORIGIN, { disableWarnings: true });
    connectFirestoreEmulator(db, FS_HOST, FS_PORT);
  });

  afterAll(async () => {
    if (auth?.currentUser) {
      await signOut(auth);
    }
    if (app) {
      await deleteApp(app);
    }
    await clearAuthEmulator();
  });

  it('1. registers Candidate A via Firebase Auth, sends verification email, and saves permitted profile fields', async () => {
    const cred = await createUserWithEmailAndPassword(auth, candA.email, candA.password);
    uidA = cred.user.uid;
    expect(uidA).toBeTruthy();
    expect(cred.user.emailVerified).toBe(false);

    await updateProfile(cred.user, { displayName: candA.fullName });
    await sendEmailVerification(cred.user);

    // Candidate cannot have self-assigned privileged role claims
    const tokenResult = await cred.user.getIdTokenResult();
    expect(tokenResult.claims.role).toBeUndefined();

    // Save permitted user & candidate profile under live firestore.rules
    await setDoc(doc(db, 'users', uidA), {
      uid: uidA,
      displayName: candA.fullName,
      email: candA.email,
      mobile: '9820451290',
      emailVerified: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await setDoc(doc(db, 'candidates', uidA), {
      uid: uidA,
      fullName: candA.fullName,
      email: candA.email,
      mobile: '9820451290',
      state: 'Maharashtra',
      city: 'Pune',
      pinCode: '411045',
      education: 'Graduate (B.A / B.Sc / B.Com / B.Tech)',
      workPreference: 'Hybrid (Both Home & Field)',
      preferredIndustry: 'Household Activities',
      recordingDevice: {
        deviceType: 'Android',
        brand: 'OnePlus',
        model: 'OnePlus 13',
        customModel: '',
      },
      termsAccepted: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const snap = await getDoc(doc(db, 'candidates', uidA));
    expect(snap.exists()).toBe(true);
    expect(snap.data().recordingDevice.model).toBe('OnePlus 13');
  });

  it('2. verifies email via Auth Emulator OOB link and updates emailVerified to true', async () => {
    const oobCodes = await fetchEmulatorOobCodes();
    const verifyEntry = oobCodes.find(
      (item) => item.email === candA.email && item.requestType === 'VERIFY_EMAIL'
    );
    expect(verifyEntry).toBeTruthy();

    const verifyRes = await fetch(verifyEntry.oobLink);
    expect(verifyRes.ok).toBe(true);

    await reload(auth.currentUser);
    expect(auth.currentUser.emailVerified).toBe(true);
  });

  it('3. handles logout, blocks unauthenticated reads, and restores access on login', async () => {
    await signOut(auth);
    expect(auth.currentUser).toBeNull();

    await expect(getDoc(doc(db, 'candidates', uidA))).rejects.toMatchObject({
      code: 'permission-denied',
    });

    const loginCred = await signInWithEmailAndPassword(auth, candA.email, candA.password);
    expect(loginCred.user.uid).toBe(uidA);
    expect(loginCred.user.emailVerified).toBe(true);

    const ownSnap = await getDoc(doc(db, 'candidates', uidA));
    expect(ownSnap.exists()).toBe(true);
  });

  it('4. completes password reset flow and enforces the new password on login', async () => {
    await signOut(auth);
    await sendPasswordResetEmail(auth, candA.email);

    const oobCodes = await fetchEmulatorOobCodes();
    const resetEntry = oobCodes.find(
      (item) => item.email === candA.email && item.requestType === 'PASSWORD_RESET'
    );
    expect(resetEntry).toBeTruthy();

    await confirmPasswordReset(auth, resetEntry.oobCode, candA.newPassword);

    // Old password must fail
    await expect(signInWithEmailAndPassword(auth, candA.email, candA.password)).rejects.toThrow();

    // New password must succeed
    const newCred = await signInWithEmailAndPassword(auth, candA.email, candA.newPassword);
    expect(newCred.user.uid).toBe(uidA);
  });

  it('5. blocks Candidate A from accessing Candidate B account or self-escalating roles', async () => {
    // Register Candidate B in a clean session
    await signOut(auth);
    const credB = await createUserWithEmailAndPassword(auth, candB.email, candB.password);
    uidB = credB.user.uid;

    await setDoc(doc(db, 'candidates', uidB), {
      uid: uidB,
      fullName: candB.fullName,
      email: candB.email,
      mobile: '9845177210',
      state: 'Karnataka',
      city: 'Bengaluru',
      pinCode: '560001',
      education: 'Graduate (B.A / B.Sc / B.Com / B.Tech)',
      workPreference: 'Work From Home / Remote',
      preferredIndustry: 'Retail & Commerce',
      recordingDevice: {
        deviceType: 'iPhone',
        brand: 'Apple',
        model: 'iPhone 16 Pro',
        customModel: '',
      },
      termsAccepted: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Sign back in as Candidate A
    await signOut(auth);
    await signInWithEmailAndPassword(auth, candA.email, candA.newPassword);

    // Cross-candidate access MUST be denied
    await expect(getDoc(doc(db, 'candidates', uidB))).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(updateDoc(doc(db, 'candidates', uidB), { city: 'Hacked' })).rejects.toMatchObject({
      code: 'permission-denied',
    });

    // Self-role escalation & approval tampering MUST be denied
    await expect(updateDoc(doc(db, 'candidates', uidA), { role: 'admin' })).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(
      updateDoc(doc(db, 'candidates', uidA), { approvalStatus: 'approved' })
    ).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });
});
