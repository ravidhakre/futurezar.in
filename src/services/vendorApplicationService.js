/**
 * FutureZar — Vendor Application, Super Admin Approval, Official Email & Verified Activation Service
 *
 * Security & Architecture Invariants:
 * 1. Spark-Compatible: Uses Cloud Firestore rules + Vercel Serverless `/api/vendor-email` (zero Blaze upgrade).
 * 2. Official Sender: FutureZar Operations <admin@futurezar.ai> (never manual partners@futurezar.ai).
 * 3. Truthful Delivery: NEVER reports "Email Sent" unless `/api/vendor-email` returns `delivered: true`
 *    confirmed by an actual server-side email provider.
 * 4. Zero Client Self-Approval: Only verified `super_admin` can approve/reject applications or write
 *    `approved_vendors/{uid}`.
 * 5. Separated Activation: Approval creates `approved_vendors/{uid}` (`PENDING_ACTIVATION`). The Vendor
 *    activates their dashboard ONLY after verifying email ownership (`email_verified === true`).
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
import { OFFICIAL_SENDER_EMAIL, OFFICIAL_SENDER_HEADER } from './vendorEmailTemplates';

export const VENDOR_APPLICATION_STATUSES = [
  'Pending',
  'Under Review',
  'Approved',
  'Rejected',
  'Additional Information Required',
];

export function generateVendorApplicationRef(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `FZ-VND-${y}${m}${d}-${suffix}`;
}

export async function checkOfficialEmailConfigStatus() {
  try {
    const resp = await fetch('/api/vendor-email', { method: 'GET' });
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return {
        configured: false,
        provider: 'none',
        senderEmail: OFFICIAL_SENDER_EMAIL,
        message: 'Server-side email endpoint is active on Vercel Production (unavailable in static Vite dev preview).',
      };
    }
    return await resp.json();
  } catch {
    return {
      configured: false,
      provider: 'none',
      senderEmail: OFFICIAL_SENDER_EMAIL,
      message: 'Unable to reach /api/vendor-email endpoint.',
    };
  }
}

/**
 * Calls the secure server-side Vercel Serverless Function `/api/vendor-email`.
 * Never uses browser API keys and never fabricates delivery confirmation.
 */
export async function sendOfficialVendorEmail({ template, to, data = {}, applicationId = '', applicationRef = '' }) {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    return {
      ok: false,
      delivered: false,
      status: 'UNAUTHENTICATED',
      sender: OFFICIAL_SENDER_HEADER,
      message: 'Active authenticated session is required to request official email delivery.',
    };
  }

  let result;
  try {
    const idToken = await currentUser.getIdToken(true);
    const resp = await fetch('/api/vendor-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        template,
        to: String(to || '').trim().toLowerCase(),
        data: {
          ...data,
          appOrigin: typeof window !== 'undefined' ? window.location.origin : 'https://futurezarin.vercel.app',
        },
      }),
    });

    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      result = {
        ok: false,
        delivered: false,
        status: 'ENDPOINT_UNAVAILABLE',
        provider: 'none',
        sender: OFFICIAL_SENDER_HEADER,
        message: 'Server-side email API is only active on Vercel deployment; no email was sent locally.',
      };
    } else {
      result = await resp.json();
    }
  } catch (err) {
    result = {
      ok: false,
      delivered: false,
      status: 'NETWORK_ERROR',
      provider: 'none',
      sender: OFFICIAL_SENDER_HEADER,
      message: err?.message || 'Unable to reach server-side email service.',
    };
  }

  // Record truthful immutable email delivery attempt in Firestore
  if (db) {
    try {
      await addDoc(collection(db, 'vendor_email_logs'), {
        actorUid: currentUser.uid,
        actorEmail: currentUser.email || '',
        applicationId: applicationId || '',
        applicationRef: applicationRef || '',
        template,
        recipientEmail: String(to || '').trim().toLowerCase(),
        sender: OFFICIAL_SENDER_HEADER,
        delivered: Boolean(result?.delivered),
        status: String(result?.status || 'UNKNOWN'),
        provider: String(result?.provider || 'none'),
        messageId: result?.messageId || null,
        detail: String(result?.message || ''),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking audit log
    }
  }

  return result;
}

/**
 * Registers a Vendor Applicant in Firebase Auth, triggers Firebase email verification,
 * atomically saves their application in `vendor_applications` + duplicate lock,
 * records immutable history, and triggers the official application-received email.
 * Does NOT grant Vendor role or Vendor Dashboard access prior to Super Admin approval.
 */
export async function submitVendorApplication(formData) {
  if (!auth || !db) {
    throw new Error('FutureZar registration services are temporarily unavailable. Please try again shortly.');
  }

  const normalizedEmail = String(formData.email || '').trim().toLowerCase();
  const ownerName = String(formData.ownerName || '').trim();
  const businessName = String(formData.businessName || '').trim();
  const mobile = String(formData.mobile || '').trim();

  await setPersistence(auth, browserLocalPersistence);
  const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, formData.password);
  const { user } = credential;

  if (ownerName) {
    await updateProfile(user, { displayName: ownerName });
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

  const applicationRef = generateVendorApplicationRef();
  const appDocRef = doc(collection(db, 'vendor_applications'));
  const lockDocRef = doc(db, 'vendor_application_locks', user.uid);
  const userDocRef = doc(db, 'users', user.uid);

  const batch = writeBatch(db);

  batch.set(userDocRef, {
    uid: user.uid,
    displayName: ownerName || businessName,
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
    businessName,
    ownerName,
    email: normalizedEmail,
    mobile,
    businessType: String(formData.businessType || '').trim(),
    gstNumber: String(formData.gstNumber || '').trim().toUpperCase(),
    state: String(formData.state || '').trim(),
    city: String(formData.city || '').trim(),
    teamSize: String(formData.teamSize || '').trim(),
    industryExperience: String(formData.industryExperience || '').trim(),
    status: 'Pending',
    activationStatus: 'NOT_APPROVED',
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await batch.commit();

  await addDoc(collection(db, 'vendor_application_history'), {
    applicationId: appDocRef.id,
    applicationRef,
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: normalizedEmail,
    action: 'APPLICATION_SUBMITTED',
    previousStatus: null,
    newStatus: 'Pending',
    note: `Vendor application submitted for ${businessName}.`,
    createdAt: serverTimestamp(),
  });

  const emailResult = await sendOfficialVendorEmail({
    template: 'application_received',
    to: normalizedEmail,
    applicationId: appDocRef.id,
    applicationRef,
    data: {
      ownerName,
      businessName,
      applicationRef,
      submittedDate: new Date().toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    },
  });

  return {
    ok: true,
    applicationId: appDocRef.id,
    applicationRef,
    status: 'Pending',
    verificationEmailSent,
    emailResult,
  };
}

/**
 * Allows an authenticated applicant whose previous application was Rejected (and lock cleared)
 * to submit a fresh Vendor application without creating a duplicate Auth user.
 */
export async function resubmitVendorApplicationAfterRejection(formData) {
  const user = auth?.currentUser;
  if (!db || !user) throw new Error('Please sign in to submit a new application.');

  const normalizedEmail = String(user.email || '').trim().toLowerCase();
  const lockSnap = await getDoc(doc(db, 'vendor_application_locks', user.uid)).catch(() => null);
  if (lockSnap?.exists()) {
    throw new Error(
      'You already have an active or approved Vendor application on file. Duplicate applications are not permitted.'
    );
  }

  const applicationRef = generateVendorApplicationRef();
  const appDocRef = doc(collection(db, 'vendor_applications'));
  const lockDocRef = doc(db, 'vendor_application_locks', user.uid);
  const businessName = String(formData.businessName || '').trim();
  const ownerName = String(formData.ownerName || '').trim();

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
    businessName,
    ownerName,
    email: normalizedEmail,
    mobile: String(formData.mobile || '').trim(),
    businessType: String(formData.businessType || '').trim(),
    gstNumber: String(formData.gstNumber || '').trim().toUpperCase(),
    state: String(formData.state || '').trim(),
    city: String(formData.city || '').trim(),
    teamSize: String(formData.teamSize || '').trim(),
    industryExperience: String(formData.industryExperience || '').trim(),
    status: 'Pending',
    activationStatus: 'NOT_APPROVED',
    submittedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();

  await addDoc(collection(db, 'vendor_application_history'), {
    applicationId: appDocRef.id,
    applicationRef,
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: normalizedEmail,
    action: 'APPLICATION_SUBMITTED',
    previousStatus: null,
    newStatus: 'Pending',
    note: `New Vendor application submitted for ${businessName} after prior rejection.`,
    createdAt: serverTimestamp(),
  });

  const emailResult = await sendOfficialVendorEmail({
    template: 'application_received',
    to: normalizedEmail,
    applicationId: appDocRef.id,
    applicationRef,
    data: {
      ownerName,
      businessName,
      applicationRef,
      submittedDate: new Date().toLocaleDateString('en-IN'),
    },
  });

  return { ok: true, applicationId: appDocRef.id, applicationRef, emailResult };
}

/**
 * Fetches the authenticated Vendor applicant's own applications, approval registry, and timeline.
 */
export async function fetchOwnVendorApplicationState(uid) {
  if (!db || !uid) {
    return { applications: [], latestApplication: null, approvedVendor: null, vendorProfile: null, history: [], hasActiveLock: false };
  }

  const [appsSnap, approvedSnap, vendorSnap, histSnap, lockSnap] = await Promise.all([
    getDocs(query(collection(db, 'vendor_applications'), where('applicantUid', '==', uid), limit(25))).catch(() => ({ docs: [] })),
    getDoc(doc(db, 'approved_vendors', uid)).catch(() => null),
    getDoc(doc(db, 'vendors', uid)).catch(() => null),
    getDocs(query(collection(db, 'vendor_application_history'), where('applicantUid', '==', uid), limit(50))).catch(() => ({ docs: [] })),
    getDoc(doc(db, 'vendor_application_locks', uid)).catch(() => null),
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
    approvedVendor: approvedSnap?.exists() ? { id: approvedSnap.id, ...approvedSnap.data() } : null,
    vendorProfile: vendorSnap?.exists() ? { id: vendorSnap.id, ...vendorSnap.data() } : null,
    history,
    hasActiveLock: Boolean(lockSnap?.exists()),
  };
}

/**
 * Applicant submits additional requested details when status === 'Additional Information Required'.
 */
export async function submitAdditionalInfoForVendorApp(application, responseText) {
  const user = auth?.currentUser;
  if (!db || !user || !application?.id) throw new Error('Authentication required.');
  const clean = String(responseText || '').trim();
  if (clean.length < 5) throw new Error('Please provide the requested details (at least 5 characters).');

  await updateDoc(doc(db, 'vendor_applications', application.id), {
    additionalInfoResponse: clean,
    status: 'Pending',
    updatedAt: serverTimestamp(),
  });

  await addDoc(collection(db, 'vendor_application_history'), {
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
 * Step 6: Verified Vendor Account Activation & Linking.
 * Only succeeds when:
 * - User is authenticated and `emailVerified === true` (verified via Firebase Auth reload)
 * - Super Admin has approved the application (`approved_vendors/{uid}` exists with `status === 'APPROVED'`)
 * - Applicant email matches the approved application email
 */
export async function activateApprovedVendorAccount(application, approvedVendor) {
  const user = auth?.currentUser;
  if (!db || !user) throw new Error('Please sign in to activate your Vendor account.');

  await reload(user);
  await user.getIdToken(true);

  if (!user.emailVerified) {
    throw new Error('Please verify your email address first before activating your Vendor Portal.');
  }
  if (!approvedVendor || approvedVendor.status !== 'APPROVED') {
    throw new Error('Your Vendor application has not been approved by Super Admin yet.');
  }
  if (String(approvedVendor.email || '').toLowerCase() !== String(user.email || '').toLowerCase()) {
    throw new Error('Email mismatch: you can only activate an approved application belonging to your verified email.');
  }

  // 1. Transition approved_vendors/{uid} from PENDING_ACTIVATION -> ACTIVE
  if (approvedVendor.accountStatus === 'PENDING_ACTIVATION') {
    await updateDoc(doc(db, 'approved_vendors', user.uid), {
      accountStatus: 'ACTIVE',
      activatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 2. Link vendor_applications/{id}
  if (application?.id && application.activationStatus === 'AWAITING_VENDOR_LINK') {
    await updateDoc(doc(db, 'vendor_applications', application.id), {
      activationStatus: 'LINKED',
      linkedUid: user.uid,
      linkedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Provision or update the Vendor's operational profile in `vendors/{uid}`
  const vendorRef = doc(db, 'vendors', user.uid);
  const existingVendor = await getDoc(vendorRef).catch(() => null);
  if (!existingVendor?.exists()) {
    await setDoc(vendorRef, {
      ownerUid: user.uid,
      businessName: approvedVendor.businessName || application?.businessName || '',
      ownerName: approvedVendor.ownerName || application?.ownerName || user.displayName || '',
      email: String(user.email || '').toLowerCase(),
      mobile: approvedVendor.mobile || application?.mobile || '',
      businessType: approvedVendor.businessType || application?.businessType || 'Workforce Agency',
      gstNumber: approvedVendor.gstNumber || application?.gstNumber || '',
      state: approvedVendor.state || application?.state || '',
      city: approvedVendor.city || application?.city || '',
      teamSize: approvedVendor.teamSize || application?.teamSize || '',
      industryExperience: approvedVendor.industryExperience || application?.industryExperience || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // 4. Append immutable activation audit history
  await addDoc(collection(db, 'vendor_application_history'), {
    applicationId: application?.id || approvedVendor.applicationId || '',
    applicationRef: application?.applicationRef || approvedVendor.applicationRef || '',
    applicantUid: user.uid,
    actorUid: user.uid,
    actorEmail: user.email || '',
    action: 'VENDOR_ACCOUNT_LINKED',
    previousStatus: 'Approved',
    newStatus: 'Approved',
    note: 'Vendor completed verified email linking and activated Vendor Dashboard access.',
    createdAt: serverTimestamp(),
  });

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Super Admin Vendor Management Loaders & Decisions (Strictly super_admin)
// ---------------------------------------------------------------------------
export async function fetchSuperAdminVendorManagementData() {
  if (!db) throw new Error('Cloud Firestore is not initialized.');

  const safeGet = (colName, max = 250) =>
    getDocs(query(collection(db, colName), limit(max)))
      .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      .catch(() => []);

  const [
    appsRaw,
    approvedRaw,
    vendorsRaw,
    historyRaw,
    emailLogsRaw,
    teamMembersRaw,
    tasksRaw,
    workReportsRaw,
  ] = await Promise.all([
    safeGet('vendor_applications', 300),
    safeGet('approved_vendors', 250),
    safeGet('vendors', 250),
    safeGet('vendor_application_history', 300),
    safeGet('vendor_email_logs', 200),
    safeGet('vendor_team_members', 300),
    safeGet('vendor_tasks', 300),
    safeGet('vendor_work_reports', 300),
  ]);

  const applications = appsRaw
    .map((a) => ({
      ...a,
      submittedAtIso: serializeTimestamp(a.submittedAt) || serializeTimestamp(a.createdAt) || '',
      approvedAtIso: serializeTimestamp(a.approvedAt) || '',
      rejectedAtIso: serializeTimestamp(a.rejectedAt) || '',
      updatedAtIso: serializeTimestamp(a.updatedAt) || '',
    }))
    .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));

  const approvedMap = new Map();
  for (const av of approvedRaw) {
    approvedMap.set(av.vendorUid || av.id, {
      ...av,
      vendorUid: av.vendorUid || av.id,
      approvedAtIso: serializeTimestamp(av.approvedAt) || serializeTimestamp(av.createdAt) || '',
      activatedAtIso: serializeTimestamp(av.activatedAt) || '',
    });
  }
  for (const v of vendorsRaw) {
    const vUid = v.ownerUid || v.id;
    const existing = approvedMap.get(vUid);
    if (existing) {
      approvedMap.set(vUid, { ...v, ...existing, vendorUid: vUid });
    } else {
      approvedMap.set(vUid, {
        ...v,
        vendorUid: vUid,
        accountStatus: v.approvalStatus === 'suspended' ? 'SUSPENDED' : 'ACTIVE',
        approvedAtIso: serializeTimestamp(v.createdAt) || '',
      });
    }
  }

  const approvedVendors = Array.from(approvedMap.values()).sort((a, b) =>
    String(b.approvedAtIso || '').localeCompare(String(a.approvedAtIso || ''))
  );

  const history = historyRaw
    .map((h) => ({ ...h, createdAtIso: serializeTimestamp(h.createdAt) || '' }))
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  const emailLogs = emailLogsRaw
    .map((e) => ({ ...e, createdAtIso: serializeTimestamp(e.createdAt) || '' }))
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  return {
    applications,
    approvedVendors,
    history,
    emailLogs,
    teamMembers: teamMembersRaw,
    tasks: tasksRaw,
    workReports: workReportsRaw,
  };
}

/**
 * Super Admin decision on a Vendor application:
 * - 'Under Review'
 * - 'Additional Information Required' (requires info note + sends official email)
 * - 'Approved' (atomically creates `approved_vendors/{uid}` + logs + sends official approval email)
 * - 'Rejected' (requires mandatory rejection reason + releases lock + logs + sends official rejection email)
 */
export async function decideVendorApplication({
  application,
  nextStatus,
  adminNotes = '',
  rejectionReason = '',
  additionalInfoRequest = '',
}) {
  const actor = auth?.currentUser;
  if (!db || !actor) throw new Error('Super Admin authentication required.');
  if (!application?.id) throw new Error('Application record is required.');
  if (!VENDOR_APPLICATION_STATUSES.includes(nextStatus)) {
    throw new Error(`Unsupported application status: ${nextStatus}`);
  }

  const cleanNotes = String(adminNotes || '').trim();
  const cleanReject = String(rejectionReason || '').trim();
  const cleanInfo = String(additionalInfoRequest || '').trim();

  if (nextStatus === 'Rejected' && cleanReject.length < 5) {
    throw new Error('A mandatory rejection reason (at least 5 characters) is required before rejecting.');
  }
  if (nextStatus === 'Additional Information Required' && cleanInfo.length < 5) {
    throw new Error('Specify what additional information is required from the Vendor.');
  }

  const appRef = doc(db, 'vendor_applications', application.id);
  const applicantUid = application.applicantUid;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(appRef);
    if (!snap.exists()) throw new Error('Vendor application not found.');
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
        activationStatus: cur.activationStatus === 'LINKED' ? 'LINKED' : 'AWAITING_VENDOR_LINK',
      });

      const approvedRef = doc(db, 'approved_vendors', applicantUid);
      tx.set(
        approvedRef,
        {
          vendorUid: applicantUid,
          applicationId: application.id,
          applicationRef: cur.applicationRef || '',
          businessName: cur.businessName || '',
          ownerName: cur.ownerName || '',
          email: cur.email || '',
          mobile: cur.mobile || '',
          businessType: cur.businessType || '',
          gstNumber: cur.gstNumber || '',
          state: cur.state || '',
          city: cur.city || '',
          teamSize: cur.teamSize || '',
          industryExperience: cur.industryExperience || '',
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
      // Release lock so vendor may submit a new application after addressing feedback
      tx.delete(doc(db, 'vendor_application_locks', applicantUid));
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

  await addDoc(collection(db, 'vendor_application_history'), {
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
    action: `VENDOR_APPLICATION_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
    targetCollection: 'vendor_applications',
    targetId: application.id,
    summary: `Vendor application ${application.applicationRef} (${application.businessName}) marked ${nextStatus}.`,
  });

  // Trigger official server-side email for Approved, Rejected, or Additional Information Required
  let emailResult = null;
  if (nextStatus === 'Approved') {
    emailResult = await sendOfficialVendorEmail({
      template: 'approved',
      to: application.email,
      applicationId: application.id,
      applicationRef: application.applicationRef,
      data: {
        ownerName: application.ownerName,
        businessName: application.businessName,
        applicationRef: application.applicationRef,
      },
    });
  } else if (nextStatus === 'Rejected') {
    emailResult = await sendOfficialVendorEmail({
      template: 'rejected',
      to: application.email,
      applicationId: application.id,
      applicationRef: application.applicationRef,
      data: {
        ownerName: application.ownerName,
        businessName: application.businessName,
        applicationRef: application.applicationRef,
        rejectionReason: cleanReject,
      },
    });
  } else if (nextStatus === 'Additional Information Required') {
    emailResult = await sendOfficialVendorEmail({
      template: 'additional_info',
      to: application.email,
      applicationId: application.id,
      applicationRef: application.applicationRef,
      data: {
        ownerName: application.ownerName,
        businessName: application.businessName,
        applicationRef: application.applicationRef,
        additionalInfoRequest: cleanInfo,
      },
    });
  }

  return { ok: true, nextStatus, emailResult };
}

export async function toggleApprovedVendorStatus(vendorUid, nextAccountStatus, businessName = '') {
  if (!db || !vendorUid) throw new Error('Vendor UID is required.');
  const accountStatus = nextAccountStatus === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';
  await updateDoc(doc(db, 'approved_vendors', vendorUid), {
    accountStatus,
    updatedAt: serverTimestamp(),
  });
  await logPlatformActivity({
    action: accountStatus === 'ACTIVE' ? 'APPROVED_VENDOR_ACTIVATED' : 'APPROVED_VENDOR_SUSPENDED',
    targetCollection: 'approved_vendors',
    targetId: vendorUid,
    summary: `Set approved vendor ${businessName || vendorUid} account status to ${accountStatus}.`,
  });
  return { ok: true, accountStatus };
}
