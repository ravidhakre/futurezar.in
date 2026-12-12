import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import {
  changeCurrentUserPassword,
  reauthenticateCurrentUser,
  requestVerifiedEmailChange,
  sendPasswordReset,
} from '../lib/firebaseAuth';
import { logPlatformActivity } from './superAdminService';

export const PRIMARY_ROOT_SUPER_ADMIN_EMAIL = 'srynmanagement@gmail.com';

const ALLOWED_SUPER_ADMIN_PROFILE_FIELDS = ['displayName', 'mobile', 'title', 'location'];

function sanitizeSuperAdminProfileInput(raw = {}) {
  const clean = {};
  if (raw.displayName !== undefined) {
    const name = String(raw.displayName || '').trim();
    if (name.length < 2 || name.length > 100) {
      throw new Error('Full name must be between 2 and 100 characters.');
    }
    clean.displayName = name;
  }
  if (raw.mobile !== undefined) {
    const digits = String(raw.mobile || '').trim();
    if (digits && !/^[+\d][\d\s-]{8,15}$/.test(digits)) {
      throw new Error('Please enter a valid mobile number (10–15 digits).');
    }
    clean.mobile = digits;
  }
  if (raw.title !== undefined) {
    clean.title = String(raw.title || '').trim().slice(0, 80);
  }
  if (raw.location !== undefined) {
    clean.location = String(raw.location || '').trim().slice(0, 100);
  }
  // Explicitly reject any attempt to inject forbidden security keys
  for (const key of Object.keys(clean)) {
    if (!ALLOWED_SUPER_ADMIN_PROFILE_FIELDS.includes(key)) {
      delete clean[key];
    }
  }
  return clean;
}

/**
 * Fetches the authenticated Super Admin's real Firebase Auth metadata + Firestore `users/{uid}` profile.
 * Never fabricates IPs, devices, or synthetic login history.
 */
export async function fetchSuperAdminAccountProfile() {
  const currentUser = auth?.currentUser;
  if (!currentUser) throw new Error('Authenticated Super Admin session is required.');

  let firestoreDoc = null;
  if (db) {
    try {
      const snap = await getDoc(doc(db, 'users', currentUser.uid));
      if (snap.exists()) firestoreDoc = snap.data();
    } catch {
      firestoreDoc = null;
    }
  }

  return {
    uid: currentUser.uid,
    displayName: firestoreDoc?.displayName || currentUser.displayName || 'FutureZar Super Admin',
    email: currentUser.email || '',
    mobile: firestoreDoc?.mobile || '',
    title: firestoreDoc?.title || 'Platform Root Administrator',
    location: firestoreDoc?.location || '',
    photoURL: currentUser.photoURL || null,
    emailVerified: Boolean(currentUser.emailVerified),
    creationTime: currentUser.metadata?.creationTime || null,
    lastSignInTime: currentUser.metadata?.lastSignInTime || null,
    providerIds: (currentUser.providerData || []).map((p) => p.providerId).filter(Boolean),
    accountStatus: 'ACTIVE',
    roleLabel: 'ROOT SUPER ADMIN',
    isPrimaryRoot:
      (currentUser.email || '').toLowerCase() === PRIMARY_ROOT_SUPER_ADMIN_EMAIL.toLowerCase(),
  };
}

/**
 * Saves ONLY allowlisted personal fields for the authenticated Super Admin.
 * Never allows editing UID, email directly in Firestore, role, or security claims.
 */
export async function updateSuperAdminPersonalProfile(rawUpdates) {
  const currentUser = auth?.currentUser;
  if (!currentUser || !db) throw new Error('Authenticated session and Firestore are required.');

  const safe = sanitizeSuperAdminProfileInput(rawUpdates);

  if (safe.displayName && safe.displayName !== currentUser.displayName) {
    await updateProfile(currentUser, { displayName: safe.displayName });
  }

  const userRef = doc(db, 'users', currentUser.uid);
  const existing = await getDoc(userRef).catch(() => null);

  if (!existing?.exists()) {
    // First-time creation strictly obeys firestore.rules users/{uid} create allowlist
    await setDoc(userRef, {
      uid: currentUser.uid,
      displayName: safe.displayName || currentUser.displayName || 'FutureZar Super Admin',
      email: (currentUser.email || '').toLowerCase(),
      mobile: safe.mobile || '',
      emailVerified: Boolean(currentUser.emailVerified),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (safe.title !== undefined || safe.location !== undefined) {
      await updateDoc(userRef, {
        ...(safe.title !== undefined ? { title: safe.title } : {}),
        ...(safe.location !== undefined ? { location: safe.location } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } else {
    await updateDoc(userRef, {
      ...safe,
      updatedAt: serverTimestamp(),
    });
  }

  await logPlatformActivity({
    action: 'SUPER_ADMIN_PROFILE_UPDATED',
    targetCollection: 'users',
    targetId: currentUser.uid,
    summary: `Updated personal profile fields (${Object.keys(safe).join(', ')}).`,
  });

  return fetchSuperAdminAccountProfile();
}

export async function executeSuperAdminPasswordChange({ currentPassword, newPassword }) {
  const currentUser = auth?.currentUser;
  if (!currentUser) throw new Error('Authenticated session required.');
  await changeCurrentUserPassword({ currentPassword, newPassword });
  await logPlatformActivity({
    action: 'SUPER_ADMIN_PASSWORD_CHANGED',
    targetCollection: 'users',
    targetId: currentUser.uid,
    summary: 'Super Admin password updated after reauthentication.',
  });
  return { ok: true };
}

export async function executeSuperAdminPasswordResetEmail() {
  const currentUser = auth?.currentUser;
  if (!currentUser?.email) throw new Error('No registered email found on active session.');
  await sendPasswordReset(currentUser.email);
  await logPlatformActivity({
    action: 'SUPER_ADMIN_PASSWORD_RESET_REQUESTED',
    targetCollection: 'users',
    targetId: currentUser.uid,
    summary: 'Password reset link requested for Super Admin email.',
  });
  return { ok: true, email: currentUser.email };
}

export async function executeSuperAdminEmailChange({ currentPassword, newEmail }) {
  const currentUser = auth?.currentUser;
  if (!currentUser) throw new Error('Authenticated session required.');
  const res = await requestVerifiedEmailChange({ currentPassword, newEmail });
  await logPlatformActivity({
    action: 'SUPER_ADMIN_EMAIL_CHANGE_VERIFICATION_SENT',
    targetCollection: 'users',
    targetId: currentUser.uid,
    summary: `Sent Firebase email verification link to update login email to ${res.pendingEmail}.`,
  });
  return res;
}

/**
 * Exports ONLY permitted personal profile data (zero tokens, keys, or secrets).
 */
export async function buildSuperAdminPersonalExport() {
  const profile = await fetchSuperAdminAccountProfile();
  await logPlatformActivity({
    action: 'SUPER_ADMIN_PROFILE_DATA_EXPORTED',
    targetCollection: 'users',
    targetId: profile.uid,
    summary: 'Exported permitted Super Admin personal profile JSON.',
  });
  return {
    exportedAt: new Date().toISOString(),
    platform: 'FutureZar',
    account: {
      uid: profile.uid,
      fullName: profile.displayName,
      email: profile.email,
      mobile: profile.mobile,
      title: profile.title,
      location: profile.location,
      role: profile.roleLabel,
      emailVerified: profile.emailVerified,
      accountStatus: profile.accountStatus,
      createdAt: profile.creationTime,
      lastSignInAt: profile.lastSignInTime,
    },
  };
}

/**
 * Evaluates root Super Admin deletion/deactivation safeguards.
 * - Requires recent reauthentication and exact typed confirmation.
 * - Always protects the primary Root Super Admin (`srynmanagement@gmail.com`) from
 *   self-deletion or leaving the platform without a verified secondary Root Super Admin.
 * - Clearly reports Spark/Admin SDK requirement instead of simulating deletion.
 */
export async function evaluateRootAccountDeletionSafeguard({
  actionType = 'delete', // 'delete' | 'deactivate'
  currentPassword,
  typedConfirmation,
}) {
  const currentUser = auth?.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('Authenticated Super Admin session is required.');
  }

  const expectedPhrase =
    actionType === 'deactivate'
      ? `DEACTIVATE ROOT ${currentUser.email}`
      : `DELETE ROOT ACCOUNT ${currentUser.email}`;

  if (String(typedConfirmation || '').trim() !== expectedPhrase) {
    throw new Error(`Confirmation text must exactly match: ${expectedPhrase}`);
  }

  // Enforce recent authentication via Firebase Auth before evaluating safeguard
  await reauthenticateCurrentUser(currentPassword);

  const isPrimaryRoot =
    currentUser.email.toLowerCase() === PRIMARY_ROOT_SUPER_ADMIN_EMAIL.toLowerCase();

  await logPlatformActivity({
    action:
      actionType === 'deactivate'
        ? 'ROOT_DEACTIVATION_BLOCKED_SAFEGUARD'
        : 'ROOT_DELETION_BLOCKED_SAFEGUARD',
    targetCollection: 'users',
    targetId: currentUser.uid,
    summary: `Blocked self-${actionType} attempt for root account (${currentUser.email}) under Root Super Admin Safeguard Policy.`,
  });

  if (isPrimaryRoot) {
    return {
      allowed: false,
      code: 'ROOT_SAFEGUARD_BLOCKED',
      message:
        'Blocked by Root Super Admin Safeguard: srynmanagement@gmail.com is the primary Root Super Admin account. Self-deletion and self-deactivation are prohibited until a second verified Root Super Admin Custom Claim account is provisioned and root responsibility is transferred via Firebase Admin SDK.',
    };
  }

  return {
    allowed: false,
    code: 'SPARK_ADMIN_SDK_REQUIRED',
    message:
      'Account deletion and Super Admin claim revocation cannot be performed from the browser on the Firebase Spark plan. Use an audited Firebase Admin SDK governance workflow after verifying another active Root Super Admin exists.',
  };
}
