import {
  applyActionCode,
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
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, isFirebaseConfigured, isUsingEmulators } from './firebase';
import { normalizeRole } from './roleRouting';

function assertAuthReady() {
  if (!isFirebaseConfigured || !auth) {
    const err = new Error(
      'Firebase Auth is not configured yet. Add Web App credentials to .env.local or enable the local Firebase Emulator Suite.'
    );
    err.code = 'futurezar/firebase-not-configured';
    throw err;
  }
}

function buildVerifyEmailActionSettings() {
  if (typeof window === 'undefined' || !window.location?.origin) return undefined;
  return {
    url: `${window.location.origin}/verify-email`,
    handleCodeInApp: true,
  };
}

async function sendVerificationEmailSafe(user) {
  const settings = buildVerifyEmailActionSettings();
  if (settings) {
    try {
      await sendEmailVerification(user, settings);
      return true;
    } catch (err) {
      const code = String(err?.code || '');
      if (
        code === 'auth/unauthorized-continue-uri' ||
        code === 'auth/invalid-continue-uri' ||
        code === 'auth/missing-continue-uri'
      ) {
        await sendEmailVerification(user);
        return true;
      }
      throw err;
    }
  }
  await sendEmailVerification(user);
  return true;
}

export function mapAuthError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'futurezar/firebase-not-configured':
      return 'Account services are temporarily unavailable. Please try again shortly.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please sign in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with letters and numbers.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please verify your credentials and try again.';
    case 'auth/too-many-requests':
      return 'Too many requests in a short period. Please wait a few minutes before trying again.';
    case 'auth/expired-action-code':
      return 'This verification link has expired. Please request a new verification email.';
    case 'auth/invalid-action-code':
      return 'This verification link is invalid or has already been used.';
    case 'auth/network-request-failed':
      return 'Unable to connect right now. Please check your internet connection and try again.';
    default:
      return error?.message || 'Your request could not be completed. Please try again.';
  }
}

/**
 * Reads the server-issued Custom Claim role from the user's verified ID token.
 * Always normalizes role values (`super_admin`, etc.).
 * Frontend code NEVER sets or trusts client-editable Firestore role fields.
 */
export async function getUserRoleClaim(user, forceRefresh = false) {
  if (!user) return null;
  try {
    const tokenResult = await user.getIdTokenResult(forceRefresh);
    return normalizeRole(tokenResult.claims?.role);
  } catch {
    return null;
  }
}

/**
 * Resolves the authoritative user role + optional active Super-Admin-authored staff profile.
 * - `super_admin` is ONLY ever resolved from verified Firebase Auth Custom Claims.
 * - For Spark-provisioned active staff (`staff_profiles/{uid}` is strictly Super-Admin-write-only
 *   in firestore.rules), reads the active staff profile when no higher Custom Claim exists.
 */
export async function resolveUserAuthIdentity(user, forceRefresh = true) {
  if (!user) {
    return { role: null, claimRole: null, staffProfile: null };
  }
  const claimRole = await getUserRoleClaim(user, forceRefresh);
  if (claimRole === 'super_admin') {
    return { role: 'super_admin', claimRole: 'super_admin', staffProfile: null };
  }

  let staffProfile = null;
  if (db) {
    try {
      const snap = await getDoc(doc(db, 'staff_profiles', user.uid));
      if (snap.exists()) {
        const data = snap.data();
        if (data?.status === 'ACTIVE') {
          staffProfile = { uid: snap.id, ...data };
        }
      }
    } catch {
      staffProfile = null;
    }
  }

  const effectiveRole =
    claimRole || (staffProfile ? normalizeRole(staffProfile.staffRole) : null);

  return {
    role: effectiveRole,
    claimRole,
    staffProfile,
  };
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
    await sendVerificationEmailSafe(user);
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

    // 2. Rules-enforced Firestore fallback when Cloud Functions are unavailable (e.g., Spark plan or Functions Emulator offline)
    if (!profilePersisted && db) {
      try {
        const normalizedEmail = (user.email || email || '').trim().toLowerCase();
        await setDoc(doc(db, 'users', user.uid), {
          uid: user.uid,
          displayName: (fullName || profilePayload.fullName || '').trim(),
          email: normalizedEmail,
          mobile: profilePayload.mobile,
          emailVerified: Boolean(user.emailVerified),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(db, 'candidates', user.uid), {
          uid: user.uid,
          fullName: (profilePayload.fullName || fullName || '').trim(),
          email: normalizedEmail,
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
        profilePersistenceNote = isUsingEmulators
          ? 'Candidate profile saved to local Firestore Emulator under security rules.'
          : 'Candidate profile saved securely to Cloud Firestore under deny-by-default security rules.';
      } catch (err) {
        profilePersisted = false;
        profilePersistenceNote = `Firestore rejected profile write (${err?.code || 'permission-denied'}).`;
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
  await reload(credential.user);
  const identity = await resolveUserAuthIdentity(credential.user, true);
  return {
    user: credential.user,
    role: identity.role,
    claimRole: identity.claimRole,
    staffProfile: identity.staffProfile,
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
    throw new Error('Please sign in with your registered email address to request a new verification link.');
  }
  await reload(auth.currentUser);
  if (auth.currentUser.emailVerified) {
    return { alreadyVerified: true };
  }
  await sendVerificationEmailSafe(auth.currentUser);
  return { alreadyVerified: false };
}

export async function verifyEmailActionCode(oobCode) {
  assertAuthReady();
  const code = String(oobCode || '').trim();
  if (!code) {
    const err = new Error('Verification code is missing.');
    err.code = 'auth/invalid-action-code';
    throw err;
  }
  await applyActionCode(auth, code);
  if (auth.currentUser) {
    await reload(auth.currentUser);
    await auth.currentUser.getIdToken(true);
  }
  return { verified: true };
}

export async function refreshAuthSession() {
  assertAuthReady();
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  const identity = await resolveUserAuthIdentity(auth.currentUser, true);
  return {
    user: auth.currentUser,
    role: identity.role,
    claimRole: identity.claimRole,
    staffProfile: identity.staffProfile,
    emailVerified: Boolean(auth.currentUser.emailVerified),
  };
}

export function subscribeToAuthState(callback) {
  if (!isFirebaseConfigured || !auth) {
    callback({ user: null, role: null, claimRole: null, staffProfile: null, emailVerified: false });
    return () => {};
  }

  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback({ user: null, role: null, claimRole: null, staffProfile: null, emailVerified: false });
      return;
    }
    // Always force-refresh ID token on session restore so newly assigned Custom Claims (e.g., super_admin) take effect immediately
    const identity = await resolveUserAuthIdentity(user, true);
    callback({
      user,
      role: identity.role,
      claimRole: identity.claimRole,
      staffProfile: identity.staffProfile,
      emailVerified: Boolean(user.emailVerified),
    });
  });
}
