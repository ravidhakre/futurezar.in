/**
 * FutureZar — Corporate / Client Application, Super Admin Approval & Verified Activation Service
 *
 * Security & Architecture Invariants:
 * 1. Spark-Compatible: Uses Firebase Auth + Cloud Firestore rules (zero Blaze Cloud Functions).
 * 2. Duplicate Prevention: Atomic batch pairs `corporate_applications/{id}` with
 *    `corporate_application_locks/{applicantUid}` so each applicant has at most one active
 *    or approved application at a time.
 * 3. Zero Client Self-Approval: Only verified `super_admin` may approve, reject, request
 *    additional info, or write `approved_corporate_clients/{uid}`.
 * 4. Separated Activation: Approval writes `approved_corporate_clients/{uid}` with
 *    `accountStatus: 'PENDING_ACTIVATION'`. The client activates `/corporate/dashboard`
 *    ONLY after verifying email ownership (`email_verified === true`).
 * 5. Preserves internal role key `corporate` (never alters existing role contracts).
 */

import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  reload,
  sendEmailVerification,
  setPersistence,
  updateProfile,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { logPlatformActivity } from './superAdminService';
import { serializeTimestamp } from './candidatePortalSparkService';

export const CORPORATE_APPLICATION_STATUSES = [
  'Pending',
  'Under Review',
  'Approved',
  'Rejected',
  'Additional Information Required',
];

export function generateCorporateApplicationRef(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `FZ-CRP-${y}${m}${d}-${suffix}`;
}

/**
 * Registers a Client (Corporate) applicant in Firebase Auth, sends email verification,
 * atomically writes `users/{uid}` + `corporate_application_locks/{uid}` +
 * `corporate_applications/{id}`, and records immutable application history.
 * Does NOT grant Corporate Portal access before Super Admin approval.
 */
export async function submitCorporateApplication(formData) {
  if (!auth || !db) {
    throw new Error('FutureZar registration services are temporarily unavailable. Please try again shortly.');
  }

  const normalizedEmail = String(formData.businessEmail || formData.email || '').trim().toLowerCase();
  const contactPerson = String(formData.contactPerson || '').trim();
  const companyName = String(formData.companyName || '').trim();
  const mobile = String(formData.mobile || '').trim();

  await setPersistence(auth, browserLocalPersistence);
  const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, formData.password);
  const { user } = credential;

  if (contactPerson) {
    await updateProfile(user, { displayName: contactPerson });
  }

  let verificationEmailSent = false;
  try {
    const continueUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}/verify-email`
        : undefined;
    if (continueUrl) {
      await sendEmailVerification(user, { url: continueUrl, handleCodeInApp: true }).catch(() =>
        sendEmailVerification(user)
      );
    } else {
      await sendEmailVerification(user);
    }
    verificationEmailSent = true;
  } catch {
    verificationEmailSent = false;
  }

  const applicationRef = generateCorporateApplicationRef();
  const appDocRef = doc(collection(db, 'corporate_applications'));
  const lockDocRef = doc(db, 'corporate_application_locks', user.uid);
  const userDocRef = doc(db, 'users', user.uid);

  const batch = writeBatch(db);

  batch.set(userDocRef, {
    uid: user.uid,
    displayName: contactPerson || companyName,
    email: normalizedEmail,
    mobile,
    emailVerified: Boolean(user.emailVerified),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(lockDocRef, {
    applicantUid: user.uid,
    applicationId: appDocRef.id,
    applicationRef,
    createdAt: serverTimestamp(),
  });

  batch.set(appDocRef, {
    applicantUid: user.uid,
    applicationRef,
    companyName,
    contactPerson,
    businessEmail: normalizedEmail,
    mobile,
    industry: String(formData.industry || '').trim(),
    companySize: String(formData.companySize || '').trim(),
    location: String(formData.location || '').trim(),
    projectSummary: String(formData.projectSummary || '').trim().slice(0, 600),
    status: 'Pending',
    activationStatus: 'NOT_APPROVED',
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  await addDoc(collection(db, 'corporate_application_history'), {
    applicationId: appDocRef.id,
    applicationRef,
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: normalizedEmail,
    action: 'APPLICATION_SUBMITTED',
    previousStatus: null,
    newStatus: 'Pending',
    note: `Corporate client application submitted for ${companyName}.`,
    createdAt: serverTimestamp(),
  });

  return {
    ok: true,
    applicationId: appDocRef.id,
    applicationRef,
    status: 'Pending',
    verificationEmailSent,
  };
}

/**
 * Allows an authenticated applicant whose prior application was rejected (lock cleared)
 * to submit a fresh Corporate Client application.
 */
export async function resubmitCorporateApplicationAfterRejection(formData) {
  const user = auth?.currentUser;
  if (!db || !user) throw new Error('Please sign in to submit a new application.');

  const normalizedEmail = String(user.email || '').trim().toLowerCase();
  const lockSnap = await getDoc(doc(db, 'corporate_application_locks', user.uid)).catch(() => null);
  if (lockSnap?.exists()) {
    throw new Error(
      'You already have an active or approved client application on file. Duplicate applications are not permitted.'
    );
  }

  const applicationRef = generateCorporateApplicationRef();
  const appDocRef = doc(collection(db, 'corporate_applications'));
  const lockDocRef = doc(db, 'corporate_application_locks', user.uid);
  const companyName = String(formData.companyName || '').trim();
  const contactPerson = String(formData.contactPerson || '').trim();

  const batch = writeBatch(db);
  batch.set(lockDocRef, {
    applicantUid: user.uid,
    applicationId: appDocRef.id,
    applicationRef,
    createdAt: serverTimestamp(),
  });
  batch.set(appDocRef, {
    applicantUid: user.uid,
    applicationRef,
    companyName,
    contactPerson,
    businessEmail: normalizedEmail,
    mobile: String(formData.mobile || '').trim(),
    industry: String(formData.industry || '').trim(),
    companySize: String(formData.companySize || '').trim(),
    location: String(formData.location || '').trim(),
    projectSummary: String(formData.projectSummary || '').trim().slice(0, 600),
    status: 'Pending',
    activationStatus: 'NOT_APPROVED',
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();

  await addDoc(collection(db, 'corporate_application_history'), {
    applicationId: appDocRef.id,
    applicationRef,
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: normalizedEmail,
    action: 'APPLICATION_SUBMITTED',
    previousStatus: null,
    newStatus: 'Pending',
    note: `Revised corporate client application submitted for ${companyName}.`,
    createdAt: serverTimestamp(),
  });

  return { ok: true, applicationId: appDocRef.id, applicationRef };
}

/**
 * Fetches the authenticated client applicant's own application state and timeline.
 */
export async function fetchOwnCorporateApplicationState(uid) {
  if (!db || !uid) {
    return {
      applications: [],
      latestApplication: null,
      approvedClient: null,
      clientProfile: null,
      history: [],
      hasActiveLock: false,
    };
  }

  const [appsSnap, approvedSnap, clientSnap, histSnap, lockSnap] = await Promise.all([
    getDocs(query(collection(db, 'corporate_applications'), where('applicantUid', '==', uid), limit(25))).catch(() => ({
      docs: [],
    })),
    getDoc(doc(db, 'approved_corporate_clients', uid)).catch(() => null),
    getDoc(doc(db, 'corporate_clients', uid)).catch(() => null),
    getDocs(query(collection(db, 'corporate_application_history'), where('applicantUid', '==', uid), limit(50))).catch(() => ({
      docs: [],
    })),
    getDoc(doc(db, 'corporate_application_locks', uid)).catch(() => null),
  ]);

  const applications = appsSnap.docs
    .map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        ...data,
        submittedAtIso: serializeTimestamp(data.submittedAt) || serializeTimestamp(data.createdAt) || '',
        approvedAtIso: serializeTimestamp(data.approvedAt) || '',
        rejectedAtIso: serializeTimestamp(data.rejectedAt) || '',
        updatedAtIso: serializeTimestamp(data.updatedAt) || '',
      };
    })
    .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));

  const history = histSnap.docs
    .map((d) => {
      const data = d.data() || {};
      return {
        id: d.id,
        ...data,
        createdAtIso: serializeTimestamp(data.createdAt) || '',
      };
    })
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  return {
    applications,
    latestApplication: applications[0] || null,
    approvedClient: approvedSnap?.exists() ? { id: approvedSnap.id, ...approvedSnap.data() } : null,
    clientProfile: clientSnap?.exists() ? { id: clientSnap.id, ...clientSnap.data() } : null,
    history,
    hasActiveLock: Boolean(lockSnap?.exists()),
  };
}

/**
 * Applicant submits clarifying information when status === 'Additional Information Required'.
 */
export async function submitAdditionalInfoForCorporateApp(application, responseText) {
  const user = auth?.currentUser;
  if (!db || !user || !application?.id) throw new Error('Authentication required.');
  const clean = String(responseText || '').trim();
  if (clean.length < 5) throw new Error('Please provide the requested details (at least 5 characters).');

  await updateDoc(doc(db, 'corporate_applications', application.id), {
    additionalInfoResponse: clean,
    status: 'Pending',
    updatedAt: serverTimestamp(),
  });

  await addDoc(collection(db, 'corporate_application_history'), {
    applicationId: application.id,
    applicationRef: application.applicationRef || '',
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: user.email || '',
    action: 'ADDITIONAL_INFO_SUBMITTED',
    previousStatus: 'Additional Information Required',
    newStatus: 'Pending',
    note: `Applicant submitted requested details: ${clean}`,
    createdAt: serverTimestamp(),
  });

  return { ok: true };
}

/**
 * Verified Client Account Activation & Self-Linking.
 * Succeeds ONLY when:
 * - Authenticated user has verified email (`emailVerified === true`)
 * - Super Admin approved `approved_corporate_clients/{uid}` (`status === 'APPROVED'`)
 * - Verified email matches approved business email
 */
export async function activateApprovedCorporateAccount(application, approvedClient) {
  const user = auth?.currentUser;
  if (!db || !user) throw new Error('Please sign in to activate your Client account.');

  await reload(user);
  await user.getIdToken(true);

  if (!user.emailVerified) {
    throw new Error('Please verify your email address first before activating your Corporate Portal.');
  }
  if (!approvedClient || approvedClient.status !== 'APPROVED') {
    throw new Error('Your Client application has not been approved by Super Admin yet.');
  }
  if (String(approvedClient.businessEmail || '').toLowerCase() !== String(user.email || '').toLowerCase()) {
    throw new Error('Email mismatch: you can only activate an approved application belonging to your verified email.');
  }

  if (approvedClient.accountStatus === 'PENDING_ACTIVATION') {
    await updateDoc(doc(db, 'approved_corporate_clients', user.uid), {
      accountStatus: 'ACTIVE',
      activatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (application?.id && application.activationStatus === 'AWAITING_CLIENT_LINK') {
    await updateDoc(doc(db, 'corporate_applications', application.id), {
      activationStatus: 'LINKED',
      linkedUid: user.uid,
      linkedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const clientRef = doc(db, 'corporate_clients', user.uid);
  const existingClient = await getDoc(clientRef).catch(() => null);
  if (!existingClient?.exists()) {
    await setDoc(clientRef, {
      ownerUid: user.uid,
      companyName: approvedClient.companyName || application?.companyName || '',
      contactPerson: approvedClient.contactPerson || application?.contactPerson || user.displayName || '',
      businessEmail: String(user.email || '').toLowerCase(),
      mobile: approvedClient.mobile || application?.mobile || '',
      industry: approvedClient.industry || application?.industry || 'Enterprise AI',
      companySize: approvedClient.companySize || application?.companySize || '',
      location: approvedClient.location || application?.location || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await addDoc(collection(db, 'corporate_application_history'), {
    applicationId: application?.id || approvedClient.applicationId || '',
    applicationRef: application?.applicationRef || approvedClient.applicationRef || '',
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: user.email || '',
    action: 'CORPORATE_ACCOUNT_LINKED',
    previousStatus: 'Approved',
    newStatus: 'Approved',
    note: 'Client completed verified email linking and activated Corporate Portal access.',
    createdAt: serverTimestamp(),
  });

  return { ok: true };
}

/**
 * Super Admin decision on a Corporate Client application (strictly `super_admin` in firestore.rules).
 */
export async function decideCorporateApplication({
  application,
  nextStatus,
  adminNotes = '',
  rejectionReason = '',
  additionalInfoRequest = '',
}) {
  const actor = auth?.currentUser;
  if (!db || !actor) throw new Error('Super Admin authentication required.');
  if (!application?.id) throw new Error('Application record is required.');
  if (!CORPORATE_APPLICATION_STATUSES.includes(nextStatus)) {
    throw new Error(`Unsupported application status: ${nextStatus}`);
  }

  const cleanNotes = String(adminNotes || '').trim();
  const cleanReject = String(rejectionReason || '').trim();
  const cleanInfo = String(additionalInfoRequest || '').trim();

  if (nextStatus === 'Rejected' && cleanReject.length < 5) {
    throw new Error('A mandatory rejection reason (at least 5 characters) is required before rejecting.');
  }
  if (nextStatus === 'Additional Information Required' && cleanInfo.length < 5) {
    throw new Error('Specify what additional information is required from the Client.');
  }

  const appRef = doc(db, 'corporate_applications', application.id);
  const applicantUid = application.applicantUid;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(appRef);
    if (!snap.exists()) throw new Error('Corporate application not found.');
    const cur = snap.data();

    const baseUpdate = {
      status: nextStatus,
      adminNotes: cleanNotes || cur.adminNotes || '',
      reviewedBy: actor.uid,
      reviewedByEmail: actor.email || '',
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (nextStatus === 'Approved') {
      tx.update(appRef, {
        ...baseUpdate,
        approvedBy: actor.uid,
        approvedAt: serverTimestamp(),
        activationStatus: cur.activationStatus === 'LINKED' ? 'LINKED' : 'AWAITING_CLIENT_LINK',
      });

      const approvedRef = doc(db, 'approved_corporate_clients', applicantUid);
      tx.set(
        approvedRef,
        {
          clientUid: applicantUid,
          applicationId: application.id,
          applicationRef: cur.applicationRef || '',
          companyName: cur.companyName || '',
          contactPerson: cur.contactPerson || '',
          businessEmail: cur.businessEmail || '',
          mobile: cur.mobile || '',
          industry: cur.industry || '',
          companySize: cur.companySize || '',
          location: cur.location || '',
          status: 'APPROVED',
          accountStatus: cur.activationStatus === 'LINKED' ? 'ACTIVE' : 'PENDING_ACTIVATION',
          approvedBy: actor.uid,
          approvedByEmail: actor.email || '',
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      return;
    }

    if (nextStatus === 'Rejected') {
      tx.update(appRef, {
        ...baseUpdate,
        rejectionReason: cleanReject,
        rejectedBy: actor.uid,
        rejectedAt: serverTimestamp(),
        activationStatus: 'REJECTED',
      });
      tx.delete(doc(db, 'corporate_application_locks', applicantUid));
      return;
    }

    if (nextStatus === 'Additional Information Required') {
      tx.update(appRef, {
        ...baseUpdate,
        additionalInfoRequest: cleanInfo,
      });
      return;
    }

    tx.update(appRef, baseUpdate);
  });

  await addDoc(collection(db, 'corporate_application_history'), {
    applicationId: application.id,
    applicationRef: application.applicationRef || '',
    applicantUid,
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    action: `APPLICATION_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
    previousStatus: application.status || 'Pending',
    newStatus: nextStatus,
    note:
      nextStatus === 'Rejected'
        ? `Rejected: ${cleanReject}`
        : nextStatus === 'Additional Information Required'
          ? `Additional info requested: ${cleanInfo}`
          : cleanNotes || `Application marked ${nextStatus}.`,
    createdAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: `CORPORATE_APPLICATION_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
    targetCollection: 'corporate_applications',
    targetId: application.id,
    summary: `Corporate application ${application.applicationRef} (${application.companyName}) marked ${nextStatus}.`,
  });

  return { ok: true, status: nextStatus };
}

export async function toggleApprovedCorporateStatus(clientUid, nextAccountStatus, companyName = '') {
  const actor = auth?.currentUser;
  if (!db || !actor || !clientUid) throw new Error('Super Admin authentication required.');
  const status = nextAccountStatus === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';

  await updateDoc(doc(db, 'approved_corporate_clients', clientUid), {
    accountStatus: status,
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: status === 'ACTIVE' ? 'CORPORATE_ACCOUNT_ACTIVATED' : 'CORPORATE_ACCOUNT_SUSPENDED',
    targetCollection: 'approved_corporate_clients',
    targetId: clientUid,
    summary: `Set corporate client ${companyName || clientUid} accountStatus to ${status}.`,
  });

  return { ok: true, accountStatus: status };
}
