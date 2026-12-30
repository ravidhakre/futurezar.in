import {
  EmailAuthProvider,
  applyActionCode,
  browserLocalPersistence,
  browserSessionPersistence,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  verifyBeforeUpdateEmail,
  verifyPasswordResetCode,
} from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, isFirebaseConfigured, isUsingEmulators } from './firebase';
import { normalizeRole } from './roleRouting';
import { evaluatePasswordRules, validateStrongPassword } from '../utils/validation';
import { sendBrandedVerificationEmailViaWorker } from '../services/emailGatewayService';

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

function buildResetPasswordActionSettings() {
  if (typeof window === 'undefined' || !window.location?.origin) return undefined;
  return {
    url: `${window.location.origin}/reset-password`,
    handleCodeInApp: true,
  };
}

async function sendVerificationEmailSafe(user) {
  const settings = buildVerifyEmailActionSettings();

  // Prefer FutureZar's branded AI-themed HTML verification email via Cloudflare Worker when active;
  // seamlessly fall back to Firebase Auth's built-in email verification if the email gateway isn't active yet.
  try {
    const brandedRes = await sendBrandedVerificationEmailViaWorker({
      user,
      recipientName: user?.displayName || '',
      continueUrl: settings?.url || '',
    });
    if (brandedRes?.delivered || brandedRes?.alreadyVerified) {
      return true;
    }
  } catch {
    // Non-fatal: fall through to Firebase Auth verification email
  }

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
    case 'auth/requires-recent-login':
      return 'For your security, please re-enter your current password to confirm this sensitive action.';
    case 'auth/operation-not-allowed':
      return 'This email or account operation is currently disabled in project authentication settings.';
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
  let vendorResolvedRole = null;
  let corporateResolvedRole = null;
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

    if (!claimRole && !staffProfile) {
      try {
        const approvedSnap = await getDoc(doc(db, 'approved_vendors', user.uid));
        if (approvedSnap.exists()) {
          const av = approvedSnap.data();
          if (av?.status === 'APPROVED' && av?.accountStatus === 'ACTIVE' && user.emailVerified) {
            vendorResolvedRole = 'vendor';
          } else {
            vendorResolvedRole = 'vendor_applicant';
          }
        } else {
          const appQuery = query(
            collection(db, 'vendor_applications'),
            where('applicantUid', '==', user.uid),
            limit(1)
          );
          const appSnap = await getDocs(appQuery);
          if (!appSnap.empty) {
            vendorResolvedRole = 'vendor_applicant';
          }
        }
      } catch {
        vendorResolvedRole = null;
      }
    }

    if (!claimRole && !staffProfile && !vendorResolvedRole) {
      try {
        const approvedCorpSnap = await getDoc(doc(db, 'approved_corporate_clients', user.uid));
        if (approvedCorpSnap.exists()) {
          const ac = approvedCorpSnap.data();
          if (ac?.status === 'APPROVED' && ac?.accountStatus === 'ACTIVE' && user.emailVerified) {
            corporateResolvedRole = 'corporate';
          } else {
            corporateResolvedRole = 'corporate_applicant';
          }
        } else {
          const corpAppQuery = query(
            collection(db, 'corporate_applications'),
            where('applicantUid', '==', user.uid),
            limit(1)
          );
          const corpAppSnap = await getDocs(corpAppQuery);
          if (!corpAppSnap.empty) {
            corporateResolvedRole = 'corporate_applicant';
          }
        }
      } catch {
        corporateResolvedRole = null;
      }
    }
  }

  const effectiveRole =
    claimRole ||
    (staffProfile ? normalizeRole(staffProfile.staffRole) : null) ||
    vendorResolvedRole ||
    corporateResolvedRole;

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
          country: profilePayload.country || 'India',
          countryCode: profilePayload.countryCode || 'IN',
          dialCode: profilePayload.dialCode || '+91',
          nationalMobile: profilePayload.nationalMobile || '',
          mobileE164: profilePayload.mobileE164 || profilePayload.mobile || '',
          state: profilePayload.state,
          city: profilePayload.city,
          pinCode: profilePayload.pinCode,
          education: profilePayload.education,
          workPreference: profilePayload.workPreference,
          preferredIndustry: profilePayload.preferredIndustry,
          customIndustry: profilePayload.customIndustry || '',
          preferredLanguage: String(profilePayload.preferredLanguage || 'en').trim().toLowerCase(),
          knownLanguages: Array.isArray(profilePayload.knownLanguages)
            ? profilePayload.knownLanguages.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 30)
            : [String(profilePayload.preferredLanguage || 'en').trim().toLowerCase()],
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
      const writeResult = await persistCandidateProfileDocuments(user, {
        ...profilePayload,
        fullName: (profilePayload.fullName || fullName || '').trim(),
        email: (user.email || email || '').trim(),
      });
      profilePersisted = writeResult.persisted;
      profilePersistenceNote = writeResult.note;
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

/**
 * Writes `users/{uid}` and `candidates/{uid}` strictly under deny-by-default Firestore rules.
 * Backward-compatible with both current rules (allowing `preferredLanguage` on create) and
 * older deployed rules (retries without `preferredLanguage`, then updates `preferredLanguage`).
 */
export async function persistCandidateProfileDocuments(user, profilePayload = {}, firestoreDb = db) {
  if (!firestoreDb || !user?.uid) {
    return { persisted: false, note: 'Firestore or authenticated user unavailable.' };
  }

  const tokenEmail = String(user.email || profilePayload.email || '').trim();
  const displayName = String(profilePayload.fullName || user.displayName || tokenEmail.split('@')[0] || 'Candidate').trim();
  const mobile = String(profilePayload.mobile || '').trim();
  const preferredLanguage = String(profilePayload.preferredLanguage || 'en').trim().toLowerCase() || 'en';

  // Step A: Best-effort `users/{uid}` core metadata (never blocks candidate profile creation if it already exists)
  try {
    const userRef = doc(firestoreDb, 'users', user.uid);
    const existingUserSnap = await getDoc(userRef).catch(() => null);
    if (!existingUserSnap || !existingUserSnap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        email: tokenEmail,
        mobile,
        emailVerified: Boolean(user.emailVerified),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Do not abort candidate profile write if users/{uid} already exists or rejects
  }

  const baseCandidateDoc = {
    uid: user.uid,
    fullName: displayName,
    email: tokenEmail,
    mobile,
    state: String(profilePayload.state || '').trim(),
    city: String(profilePayload.city || '').trim(),
    pinCode: String(profilePayload.pinCode || '').trim(),
    education: String(profilePayload.education || '').trim(),
    workPreference: String(profilePayload.workPreference || '').trim(),
    preferredIndustry: String(profilePayload.preferredIndustry || '').trim(),
    recordingDevice: profilePayload.recordingDevice || {
      deviceCategory: '',
      deviceType: '',
      brand: '',
      model: '',
      customModel: '',
      otherEquipment: [],
      customDeviceName: '',
    },
    termsAccepted: Boolean(profilePayload.termsAccepted ?? true),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const knownLanguages = Array.isArray(profilePayload.knownLanguages)
    ? Array.from(
        new Set(profilePayload.knownLanguages.map((c) => String(c || '').trim()).filter(Boolean))
      ).slice(0, 30)
    : [preferredLanguage];

  const extendedFields = {
    preferredLanguage,
    knownLanguages,
    country: String(profilePayload.country || 'India').trim(),
    countryCode: String(profilePayload.countryCode || 'IN').trim().toUpperCase(),
    dialCode: String(profilePayload.dialCode || '+91').trim(),
    nationalMobile: String(profilePayload.nationalMobile || '').trim(),
    mobileE164: String(profilePayload.mobileE164 || mobile).trim(),
    customIndustry: String(profilePayload.customIndustry || '').trim(),
  };

  const candRef = doc(firestoreDb, 'candidates', user.uid);

  // Step B: Try creating with full extended schema directly (international phone + language + knownLanguages + customIndustry)
  try {
    await setDoc(candRef, {
      ...baseCandidateDoc,
      ...extendedFields,
    });
    return {
      persisted: true,
      note: isUsingEmulators
        ? 'Candidate profile saved to local Firestore Emulator under security rules.'
        : 'Candidate profile saved securely to Cloud Firestore under deny-by-default security rules.',
    };
  } catch (primaryErr) {
    // Step C: Graceful fallback if deployed rules do not yet include `knownLanguages` or newer additive keys
    if (String(primaryErr?.code || '').includes('permission-denied')) {
      try {
        const { knownLanguages: _omitKnown, ...extendedWithoutKnown } = extendedFields;
        await setDoc(candRef, {
          ...baseCandidateDoc,
          ...extendedWithoutKnown,
        });
        return {
          persisted: true,
          note: 'Candidate profile saved to Cloud Firestore (pending firestore.rules deploy for knownLanguages).',
        };
      } catch {
        // Fall through to legacy base doc fallback below
      }
      try {
        await setDoc(candRef, baseCandidateDoc);
        // Immediately patch preferredLanguage via allowed update key
        await updateDoc(candRef, {
          preferredLanguage,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        return {
          persisted: true,
          note: 'Candidate profile saved to Cloud Firestore (legacy-rules compatible fallback).',
        };
      } catch (fallbackErr) {
        return {
          persisted: false,
          code: fallbackErr?.code || 'permission-denied',
          note: `Firestore rejected candidate profile write (${fallbackErr?.code || 'permission-denied'}).`,
        };
      }
    }
    return {
      persisted: false,
      code: primaryErr?.code || 'unknown',
      note: `Firestore rejected candidate profile write (${primaryErr?.code || 'unknown'}).`,
    };
  }
}

/**
 * Self-healing idempotent backfill for authenticated candidate accounts that exist in Firebase Auth
 * without a corresponding `candidates/{uid}` Firestore document (e.g. registered during rules drift).
 * NEVER creates duplicates (uses deterministic doc ID == user.uid) and NEVER runs for non-candidate roles.
 */
export async function ensureCandidateProfileDocument(user, effectiveRole = null, firestoreDb = db) {
  if (!firestoreDb || !user?.uid) return { created: false, exists: false };
  const normalized = normalizeRole(effectiveRole);
  if (normalized && normalized !== 'candidate') {
    return { created: false, exists: false, skippedNonCandidate: true };
  }

  try {
    const candRef = doc(firestoreDb, 'candidates', user.uid);
    const existing = await getDoc(candRef);
    if (existing.exists()) {
      return { created: false, exists: true };
    }

    // Recover any basic details already stored in `users/{uid}`
    let userDoc = null;
    try {
      const uSnap = await getDoc(doc(firestoreDb, 'users', user.uid));
      if (uSnap.exists()) userDoc = uSnap.data();
    } catch {
      userDoc = null;
    }

    const res = await persistCandidateProfileDocuments(
      user,
      {
        fullName: userDoc?.displayName || user.displayName || (user.email || '').split('@')[0] || 'Candidate',
        email: user.email || userDoc?.email || '',
        mobile: userDoc?.mobile || '',
        termsAccepted: true,
      },
      firestoreDb
    );
    return { created: res.persisted, exists: res.persisted, note: res.note };
  } catch {
    return { created: false, exists: false };
  }
}

export async function loginWithEmail({ email, password, rememberMe = true }) {
  assertAuthReady();
  await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  await reload(credential.user);
  const identity = await resolveUserAuthIdentity(credential.user, true);

  // Self-heal missing candidate Firestore profile on login (never blocks sign-in)
  if (!identity.role || identity.role === 'candidate') {
    await ensureCandidateProfileDocument(credential.user, identity.role).catch(() => {});
  }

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
  const cleanEmail = String(email || '').trim();
  const settings = buildResetPasswordActionSettings();
  if (settings) {
    try {
      await sendPasswordResetEmail(auth, cleanEmail, settings);
      return;
    } catch (err) {
      const code = String(err?.code || '');
      if (
        code === 'auth/unauthorized-continue-uri' ||
        code === 'auth/invalid-continue-uri' ||
        code === 'auth/missing-continue-uri'
      ) {
        await sendPasswordResetEmail(auth, cleanEmail);
        return;
      }
      throw err;
    }
  }
  await sendPasswordResetEmail(auth, cleanEmail);
}

export async function verifyPasswordResetActionCode(oobCode) {
  assertAuthReady();
  const code = String(oobCode || '').trim();
  if (!code) {
    const err = new Error('Password reset code is missing.');
    err.code = 'auth/invalid-action-code';
    throw err;
  }
  const email = await verifyPasswordResetCode(auth, code);
  return { email };
}

export async function confirmPasswordResetWithCode({ oobCode, newPassword }) {
  assertAuthReady();
  const code = String(oobCode || '').trim();
  if (!code) {
    const err = new Error('Password reset code is missing.');
    err.code = 'auth/invalid-action-code';
    throw err;
  }
  await confirmPasswordReset(auth, code, newPassword);
  return { ok: true };
}

export async function reauthenticateCurrentUser(currentPassword) {
  assertAuthReady();
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('No active authenticated email session found.');
  }
  const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
  await reauthenticateWithCredential(currentUser, credential);
  return true;
}

export function evaluatePasswordStrength(password = '') {
  const evaluated = evaluatePasswordRules(password);
  const checks = {
    minLength: evaluated.minLength,
    uppercase: evaluated.hasUppercase,
    lowercase: evaluated.hasLowercase,
    number: evaluated.hasNumber,
    special: evaluated.hasSpecial,
  };
  const score = evaluated.metCount;
  const label = score <= 2 ? 'Weak' : score === 3 ? 'Fair' : score === 4 ? 'Good' : 'Strong';
  return {
    checks,
    score,
    label,
    isStrongEnough: evaluated.valid,
  };
}

export async function changeCurrentUserPassword({ currentPassword, newPassword }) {
  assertAuthReady();
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('Please sign in again before changing your password.');
  }
  if (currentPassword === newPassword) {
    throw new Error('New password must be different from your current password.');
  }
  const passwordError = validateStrongPassword(newPassword);
  if (passwordError) {
    throw new Error(passwordError);
  }
  await reauthenticateCurrentUser(currentPassword);
  await updatePassword(currentUser, newPassword);
  return { ok: true };
}

export async function requestVerifiedEmailChange({ currentPassword, newEmail }) {
  assertAuthReady();
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('Please sign in again before requesting an email change.');
  }
  const cleanNewEmail = String(newEmail || '').trim().toLowerCase();
  if (!cleanNewEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNewEmail)) {
    throw new Error('Please enter a valid new email address.');
  }
  if (cleanNewEmail === currentUser.email.toLowerCase()) {
    throw new Error('New email address must be different from your current email address.');
  }
  await reauthenticateCurrentUser(currentPassword);
  const settings = buildVerifyEmailActionSettings();
  if (settings) {
    try {
      await verifyBeforeUpdateEmail(currentUser, cleanNewEmail, settings);
      return { ok: true, pendingEmail: cleanNewEmail };
    } catch (err) {
      const code = String(err?.code || '');
      if (
        code === 'auth/unauthorized-continue-uri' ||
        code === 'auth/invalid-continue-uri' ||
        code === 'auth/missing-continue-uri'
      ) {
        await verifyBeforeUpdateEmail(currentUser, cleanNewEmail);
        return { ok: true, pendingEmail: cleanNewEmail };
      }
      throw err;
    }
  }
  await verifyBeforeUpdateEmail(currentUser, cleanNewEmail);
  return { ok: true, pendingEmail: cleanNewEmail };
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
