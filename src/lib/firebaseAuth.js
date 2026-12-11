import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, isFirebaseConfigured, isUsingEmulators } from './firebase';

function assertAuthReady() {
  if (!isFirebaseConfigured || !auth) {
    const err = new Error(
      'Firebase Auth is not configured yet. Add Web App credentials to .env.local or enable the local Firebase Emulator Suite.'
    );
    err.code = 'futurezar/firebase-not-configured';
    throw err;
  }
}

export function mapAuthError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'futurezar/firebase-not-configured':
      return error.message;
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please log in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with letters and numbers.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please verify your credentials and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/network-request-failed':
      return isUsingEmulators
        ? 'Could not reach the local Firebase Auth Emulator (127.0.0.1:9099). Ensure emulators are running.'
        : 'Network error communicating with Firebase Authentication.';
    default:
      return error?.message || 'Authentication request could not be completed.';
  }
}

/**
 * Reads the server-issued Custom Claim role from the user's verified ID token.
 * Frontend code NEVER sets or trusts client-editable Firestore role fields.
 */
export async function getUserRoleClaim(user, forceRefresh = false) {
  if (!user) return null;
  try {
    const tokenResult = await user.getIdTokenResult(forceRefresh);
    return typeof tokenResult.claims?.role === 'string' ? tokenResult.claims.role : null;
  } catch {
    return null;
  }
}

/**
 * Phase 1 Candidate Email/Password Registration.
 * - Creates Firebase Auth identity.
 * - Sets displayName and triggers email verification.
 * - Attempts candidate profile persistence ONLY when explicitly running against
 *   the tested local Emulator Suite (never claims production Firestore persistence
 *   while production Firestore rules remain deny-all).
 */
export async function registerCandidateAccount({ email, password, fullName, profilePayload }) {
  assertAuthReady();

  await setPersistence(auth, browserLocalPersistence);
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const { user } = credential;

  if (fullName?.trim()) {
    await updateProfile(user, { displayName: fullName.trim() });
  }

  let verificationSent = false;
  try {
    await sendEmailVerification(user);
    verificationSent = true;
  } catch {
    verificationSent = false;
  }

  let profilePersisted = false;
  let candidateId = null;
  let profilePersistenceNote =
    'Account created in Firebase Auth. Backend candidate profile provisioning requires deployed Cloud Functions.';

  if (profilePayload) {
    // 1. Primary path (Production + Emulator): trusted backend Cloud Function `createCandidateProfile`
    if (functions) {
      try {
        const createFn = httpsCallable(functions, 'createCandidateProfile');
        const res = await createFn({
          fullName: profilePayload.fullName,
          mobile: profilePayload.mobile,
          state: profilePayload.state,
          city: profilePayload.city,
          pinCode: profilePayload.pinCode,
          education: profilePayload.education,
          workPreference: profilePayload.workPreference,
          preferredIndustry: profilePayload.preferredIndustry,
          recordingDevice: profilePayload.recordingDevice,
          termsAccepted: Boolean(profilePayload.termsAccepted),
        });
        profilePersisted = true;
        candidateId = res?.data?.candidateId || null;
        profilePersistenceNote = candidateId
          ? `Candidate profile provisioned securely (${candidateId}).`
          : 'Candidate profile provisioned securely via backend service.';
      } catch (fnErr) {
        profilePersisted = false;
        profilePersistenceNote = `Backend profile provisioning unavailable (${fnErr?.code || 'functions/unavailable'}).`;
      }
    }

    // 2. Emulator-only fallback when running Firestore Emulator without Functions Emulator
    if (!profilePersisted && isUsingEmulators && db) {
      try {
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          displayName: fullName.trim(),
          email: email.trim(),
          mobile: profilePayload.mobile,
          emailVerified: Boolean(user.emailVerified),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, 'candidates', user.uid), {
          uid: user.uid,
          fullName: profilePayload.fullName,
          email: profilePayload.email,
          mobile: profilePayload.mobile,
          state: profilePayload.state,
          city: profilePayload.city,
          pinCode: profilePayload.pinCode,
          education: profilePayload.education,
          workPreference: profilePayload.workPreference,
          preferredIndustry: profilePayload.preferredIndustry,
          recordingDevice: profilePayload.recordingDevice,
          termsAccepted: Boolean(profilePayload.termsAccepted),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        profilePersisted = true;
        profilePersistenceNote = 'Candidate profile saved to local Firestore Emulator under security rules.';
      } catch (err) {
        profilePersisted = false;
        profilePersistenceNote = `Firestore Emulator rejected profile write (${err?.code || 'permission-denied'}).`;
      }
    }
  }

  const role = await getUserRoleClaim(user, true);

  return {
    user,
    role,
    candidateId,
    emailVerified: Boolean(user.emailVerified),
    verificationSent,
    profilePersisted,
    profilePersistenceNote,
  };
}

export async function loginWithEmail({ email, password, rememberMe = true }) {
  assertAuthReady();
  await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  const role = await getUserRoleClaim(credential.user);
  return {
    user: credential.user,
    role,
    emailVerified: Boolean(credential.user.emailVerified),
  };
}

export async function logoutCurrentUser() {
  assertAuthReady();
  await signOut(auth);
}

export async function sendPasswordReset(email) {
  assertAuthReady();
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail() {
  assertAuthReady();
  if (!auth.currentUser) {
    throw new Error('No authenticated user session found.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function refreshAuthSession() {
  assertAuthReady();
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  const role = await getUserRoleClaim(auth.currentUser, true);
  return {
    user: auth.currentUser,
    role,
    emailVerified: Boolean(auth.currentUser.emailVerified),
  };
}

export function subscribeToAuthState(callback) {
  if (!isFirebaseConfigured || !auth) {
    callback({ user: null, role: null, emailVerified: false });
    return () => {};
  }

  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback({ user: null, role: null, emailVerified: false });
      return;
    }
    const role = await getUserRoleClaim(user);
    callback({
      user,
      role,
      emailVerified: Boolean(user.emailVerified),
    });
  });
}
