/**
 * FutureZar — Candidate Portal Data & Service Layer
 *
 * Security Invariants:
 * 1. Isolates Firebase/Firestore access away from React presentation components.
 * 2. Enforces strict client-side field allowlists: NEVER sends role, approvalStatus,
 *    kycStatus, approvedWorkHours, paymentRate, walletBalance, or ledger edits.
 * 3. Financial records (wallet, earnings, ledger) are strictly read-only to candidates.
 * 4. Withdrawal requests, KYC submissions, Bank/UPI verification, and Agreement execution
 *    require trusted backend validation in production (stubbed clearly in dev/emulator demo).
 */

import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, isUsingEmulators } from '../lib/firebase';

export const ALLOWED_PROFILE_UPDATE_KEYS = [
  'fullName',
  'mobile',
  'country',
  'countryCode',
  'dialCode',
  'nationalMobile',
  'mobileE164',
  'state',
  'city',
  'pinCode',
  'education',
  'workPreference',
  'preferredIndustry',
  'customIndustry',
  'preferredLanguage',
  'knownLanguages',
  'recordingDevice',
];

export const FORBIDDEN_CLIENT_KEYS = [
  'role',
  'roles',
  'customClaims',
  'permissions',
  'candidateId',
  'lifecycleState',
  'approvalStatus',
  'kycStatus',
  'verificationStatus',
  'agreementStatus',
  'trainingStatus',
  'approvedWorkHours',
  'pendingWorkHours',
  'paymentRate',
  'assignedProjectId',
  'adminReviewNotes',
  'walletBalance',
  'pendingEarnings',
  'totalEarnings',
];

export const DEMO_CANDIDATE_DATA = {
  isDemo: true,
  profile: {
    candidateId: 'DEMO-CND-9001',
    fullName: 'Aarav Kulkarni (DEMO)',
    email: 'demo.candidate@futurezar-emulator.test',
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
    joinedDate: '01 Dec 2026',
    cohort: 'Pune Embodied AI Batch #14 (DEMO)',
  },
  defaultLifecycleState: 'Work Active',
  statusHistory: [
    {
      id: 'HIST-DEMO-09',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'Training Completed',
      newStatus: 'Work Active',
      actorRole: 'admin',
      reason: 'Assigned to Smart Kitchen & Utensil Sorting Dataset v3 cohort (DEMO).',
      createdAt: '2026-12-06T09:30:00.000Z',
    },
    {
      id: 'HIST-DEMO-08',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'Training Active',
      newStatus: 'Training Completed',
      actorRole: 'admin',
      reason: 'Completed 12.5/12 SOP training hours with 94% assessment score (DEMO).',
      createdAt: '2026-12-05T17:15:00.000Z',
    },
    {
      id: 'HIST-DEMO-07',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'Approved',
      newStatus: 'Training Active',
      actorRole: 'admin',
      reason: 'Enrolled in Pune Embodied AI Batch #14 mandatory SOP modules (DEMO).',
      createdAt: '2026-12-04T16:45:00.000Z',
    },
    {
      id: 'HIST-DEMO-06',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'Under Review',
      newStatus: 'Approved',
      actorRole: 'admin',
      reason: 'KYC compliance packet and executed participant agreement approved (DEMO).',
      createdAt: '2026-12-04T15:50:00.000Z',
    },
    {
      id: 'HIST-DEMO-05',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'Agreement Pending',
      newStatus: 'Under Review',
      actorRole: 'admin',
      reason: 'Participant agreement executed; queued for final compliance sign-off (DEMO).',
      createdAt: '2026-12-04T15:20:00.000Z',
    },
    {
      id: 'HIST-DEMO-04',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'KYC Pending',
      newStatus: 'Agreement Pending',
      actorRole: 'admin',
      reason: 'Identity & payout details submitted for compliance review (DEMO).',
      createdAt: '2026-12-03T14:10:00.000Z',
    },
    {
      id: 'HIST-DEMO-03',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'HR Verification',
      newStatus: 'KYC Pending',
      actorRole: 'hr',
      reason: 'Initial HR screening & device check passed; unlocked KYC step (DEMO).',
      createdAt: '2026-12-02T11:20:00.000Z',
    },
    {
      id: 'HIST-DEMO-02',
      candidateId: 'DEMO-CND-9001',
      previousStatus: 'Registration Pending',
      newStatus: 'HR Verification',
      actorRole: 'hr',
      reason: 'Application picked up by HR onboarding coordinator (DEMO).',
      createdAt: '2026-12-01T13:05:00.000Z',
    },
    {
      id: 'HIST-DEMO-01',
      candidateId: 'DEMO-CND-9001',
      previousStatus: null,
      newStatus: 'Registration Pending',
      actorRole: 'candidate',
      reason: 'Initial synthetic demo candidate profile created.',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  metrics: {
    assignedProject: 'Smart Kitchen & Utensil Sorting Dataset v3 (DEMO)',
    assignedProjectId: 'PRJ-FZ-401',
    trainingHoursCompleted: 12.5,
    trainingTargetHours: 12,
    approvedWorkHours: 46.5,
    pendingWorkHours: 6.0,
    hourlyRateLabel: '₹320 / approved hr (Read-Only)',
    availableWalletBalance: 11480,
    pendingEarnings: 1920,
    lifetimeApprovedEarnings: 14880,
  },
  kyc: {
    status: 'Approved',
    submittedAt: '03 Dec 2026',
    reviewedAt: '04 Dec 2026',
    idType: 'Government Photo ID (Masked Demo)',
    maskedIdNumber: 'XXXX-XXXX-4821',
    selfieVerified: true,
    addressVerified: true,
    note: 'Synthetic demo KYC record — no real personal identity data stored.',
  },
  bankUpi: {
    verificationStatus: 'Verified (DEMO)',
    payoutMethod: 'Bank Transfer (IMPS/NEFT)',
    accountHolderName: 'Aarav Kulkarni (DEMO)',
    bankName: 'Sample National Bank',
    maskedAccountNumber: 'XXXXXX7842',
    ifscCode: 'SAMP0001042',
    maskedUpiId: 'aarav***@demo-upi',
    lastUpdated: '04 Dec 2026',
  },
  agreement: {
    documentId: 'AGR-FZ-2026-V2',
    title: 'FutureZar Independent AI Training Participant Agreement',
    version: 'v2.1 (December 2026)',
    status: 'Executed',
    signedAt: '04 Dec 2026, 15:20 IST',
    clauses: [
      'Participation is strictly project-based and does not constitute guaranteed employment or fixed wages.',
      'All captured activity recordings must follow project SOPs, privacy boundaries, and non-clinical guidelines.',
      'Never record bystanders without consent, sensitive banking screens, passwords, or personal identity documents.',
      'Earnings accrue strictly on QA-approved work hours and deliverables verified by FutureZar Quality Control.',
      'Payouts and withdrawal requests are processed exclusively after KYC and Bank/UPI backend verification.',
    ],
  },
  training: {
    completedHours: 12.5,
    targetHours: 12,
    assessmentScore: '94%',
    modules: [
      { id: 'TRN-01', title: 'Data Privacy, Consent & Recording Ethics', durationHours: 2.5, progress: 100, status: 'Completed', mandatory: true },
      { id: 'TRN-02', title: 'POV Wearable Mounting, Framing & Lighting SOP', durationHours: 3.0, progress: 100, status: 'Completed', mandatory: true },
      { id: 'TRN-03', title: 'Household Object Manipulation Standards', durationHours: 3.5, progress: 100, status: 'Completed', mandatory: true },
      { id: 'TRN-04', title: 'Quality Checkpoints & Error Avoidance', durationHours: 2.0, progress: 100, status: 'Completed', mandatory: true },
      { id: 'TRN-05', title: 'Recording App Upload & Sync Workflow', durationHours: 1.5, progress: 100, status: 'Completed', mandatory: false },
    ],
  },
  projects: [
    {
      id: 'PRJ-FZ-401',
      name: 'Smart Kitchen & Utensil Sorting Dataset v3 (DEMO)',
      industry: 'Household Activities',
      workMode: 'Work From Home',
      location: 'Pune, Maharashtra',
      role: 'POV Activity Contributor',
      rateLabel: '₹320 / approved hr',
      assignedStatus: 'Assigned (Active)',
      targetHours: 60,
      completedHours: 46.5,
      supervisor: 'Nandini Verma (QA Lead — Demo)',
      description: 'Record natural daily kitchen utensil sorting, counter organization, and dish placement tasks following Lighting SOP v2.',
    },
    {
      id: 'PRJ-FZ-404',
      name: 'Garment Folding & Wardrobe Organization AI (DEMO)',
      industry: 'Household Activities',
      workMode: 'Work From Home',
      location: 'Pan-India',
      role: 'Home Activity Contributor',
      rateLabel: '₹300 / approved hr',
      assignedStatus: 'Eligible Next Cohort',
      targetHours: 30,
      completedHours: 0,
      supervisor: 'Raghavendra Pai (Ops — Demo)',
      description: 'Structured garment folding sequences captured from chest-mount POV for deformable-object robotics training.',
    },
  ],
  recordingApp: {
    accessStatus: 'Provisioned (DEMO)',
    appVersion: 'FutureZar Capture v2.4.0 (Android / iOS)',
    deviceBound: 'OnePlus 13 (Android)',
    accessCodeMasked: 'FZ-CAP-****-9001',
    lastSync: '10 Dec 2026, 18:40 IST',
    checklist: [
      { label: 'Minimum 1080p 30fps rear/POV camera supported', passed: true },
      { label: 'At least 4 GB free storage available for encrypted local clip buffering', passed: true },
      { label: 'Account verified & assigned to active project PRJ-FZ-401', passed: true },
      { label: 'Mandatory SOP & Privacy Training completed', passed: true },
    ],
  },
  tutorials: [
    {
      id: 'TUT-01',
      category: 'Camera & Lighting',
      title: 'Achieving Shadow-Free Kitchen Framing (1080p POV)',
      duration: '6 min guide',
      level: 'Essential',
      steps: [
        'Position overhead or side daylight so your hands and manipulated objects stay clearly visible.',
        'Keep the wearable mount angled 20–30 degrees downward toward the countertop work zone.',
        'Run a 10-second test recording and verify zero motion blur before starting the batch.',
      ],
    },
    {
      id: 'TUT-02',
      category: 'Privacy & Safety',
      title: 'Zero-PII Workspace Clearing Checklist',
      duration: '4 min guide',
      level: 'Mandatory',
      steps: [
        'Remove mail, bills, ID cards, unlocked phones, and family photos from the recording frame.',
        'Ensure no unconsented bystanders or minors enter the active recording zone.',
        'Pause recording immediately if any unexpected interruption occurs.',
      ],
    },
    {
      id: 'TUT-03',
      category: 'Daily Reporting',
      title: 'Logging Accurate Daily Work Reports & Batch IDs',
      duration: '5 min guide',
      level: 'Operations',
      steps: [
        'Sync all encrypted clips inside FutureZar Capture before filing your Daily Work Report.',
        'Enter the exact batch count and honest active session hours — QA cross-checks metadata.',
        'Track approval status under Daily & Weekly Work Reports; approved hours credit automatically after QA.',
      ],
    },
  ],
  dailyReports: [
    { id: 'DWR-108', date: '10 Dec 2026', project: 'PRJ-FZ-401', submittedHours: 3.5, approvedHours: 0, clipsCount: 14, qaScore: 'Pending', status: 'Pending Review', notes: 'Dishwasher rack loading & cutlery sorting batches 19–20.' },
    { id: 'DWR-107', date: '09 Dec 2026', project: 'PRJ-FZ-401', submittedHours: 2.5, approvedHours: 0, clipsCount: 10, qaScore: 'Pending', status: 'Pending Review', notes: 'Countertop wipe and pantry jar alignment batch 18.' },
    { id: 'DWR-106', date: '08 Dec 2026', project: 'PRJ-FZ-401', submittedHours: 4.0, approvedHours: 4.0, clipsCount: 16, qaScore: '98%', status: 'Approved', notes: 'Utensil drawer organization batches 16–17.' },
    { id: 'DWR-105', date: '07 Dec 2026', project: 'PRJ-FZ-401', submittedHours: 4.5, approvedHours: 4.5, clipsCount: 18, qaScore: '96%', status: 'Approved', notes: 'Dry grocery unpacking & shelf placement batches 14–15.' },
    { id: 'DWR-104', date: '06 Dec 2026', project: 'PRJ-FZ-401', submittedHours: 3.5, approvedHours: 3.0, clipsCount: 14, qaScore: '89%', status: 'Partial', notes: '2 clips flagged for low lighting; 3.0 hrs approved.' },
  ],
  weeklyReports: [
    { week: 'Week 49 (Dec 07–13)', submittedHours: 14.5, approvedHours: 8.5, pendingHours: 6.0, qaAvg: '97%', earned: 2720, status: 'In Progress' },
    { week: 'Week 48 (Nov 30–Dec 06)', submittedHours: 18.0, approvedHours: 17.5, pendingHours: 0, qaAvg: '95%', earned: 5600, status: 'Approved' },
    { week: 'Week 47 (Nov 23–29)', submittedHours: 14.0, approvedHours: 13.5, pendingHours: 0, qaAvg: '96%', earned: 4320, status: 'Approved' },
    { week: 'Week 46 (Nov 16–22)', submittedHours: 7.5, approvedHours: 7.0, pendingHours: 0, qaAvg: '94%', earned: 2240, status: 'Approved' },
  ],
  earningsChart: [
    { week: 'W46', approved: 2240, pending: 0 },
    { week: 'W47', approved: 4320, pending: 0 },
    { week: 'W48', approved: 5600, pending: 0 },
    { week: 'W49', approved: 2720, pending: 1920 },
  ],
  reconciliationSummary: {
    reportingPeriodStart: '2026-12-01',
    reportingPeriodEnd: '2026-12-10',
    applicableHourlyRate: 320,
    rateSnapshotId: 'RATE-2026-12-V1',
    periodStatus: 'finalized',
    dailyProvisionalHours: 44.0,
    dailyProvisionalEarnings: 14080,
    dailyPaymentsMade: 14080,
    finalApprovedHours: 46.5,
    finalApprovedEarnings: 14880,
    reconciliationDifference: 800,
    additionalPayable: 800,
    adjustmentUnderReview: 0,
    reconciliationOutcome: 'additional_payable',
    autoDeduct: false,
  },
  dailyPaymentLedger: [
    {
      ledgerEntryId: 'BATCH-D10_DEMO_2026-12-10',
      candidateId: 'DEMO-CND-9001',
      sourceBatchId: 'BATCH-DAILY-20261210',
      workDate: '2026-12-10',
      provisionalHours: 4.5,
      applicableHourlyRate: 320,
      provisionalPayableAmount: 1440,
      paymentType: 'provisional_advance',
      paymentStatus: 'paid',
      paymentReference: 'DEMO-ADV-90211',
      paidAt: '11 Dec 2026, 10:15 IST',
    },
    {
      ledgerEntryId: 'BATCH-D09_DEMO_2026-12-09',
      candidateId: 'DEMO-CND-9001',
      sourceBatchId: 'BATCH-DAILY-20261209',
      workDate: '2026-12-09',
      provisionalHours: 4.0,
      applicableHourlyRate: 320,
      provisionalPayableAmount: 1280,
      paymentType: 'provisional_advance',
      paymentStatus: 'paid',
      paymentReference: 'DEMO-ADV-90184',
      paidAt: '10 Dec 2026, 10:05 IST',
    },
    {
      ledgerEntryId: 'BATCH-D08_DEMO_2026-12-08',
      candidateId: 'DEMO-CND-9001',
      sourceBatchId: 'BATCH-DAILY-20261208',
      workDate: '2026-12-08',
      provisionalHours: 4.0,
      applicableHourlyRate: 320,
      provisionalPayableAmount: 1280,
      paymentType: 'provisional_advance',
      paymentStatus: 'paid',
      paymentReference: 'DEMO-ADV-90120',
      paidAt: '09 Dec 2026, 10:12 IST',
    },
  ],
  walletLedger: [
    { id: 'LDG-905', date: '09 Dec 2026', type: 'Credit', description: 'QA-Approved Hours — DWR-106 (4.0 hrs)', amount: 1280, balanceAfter: 11480, status: 'Settled' },
    { id: 'LDG-904', date: '08 Dec 2026', type: 'Credit', description: 'QA-Approved Hours — DWR-105 (4.5 hrs)', amount: 1440, balanceAfter: 10200, status: 'Settled' },
    { id: 'LDG-903', date: '06 Dec 2026', type: 'Debit', description: 'Demo Withdrawal Payout — WDR-301', amount: -3400, balanceAfter: 8760, status: 'Paid' },
    { id: 'LDG-902', date: '05 Dec 2026', type: 'Credit', description: 'Week 48 Approved Hours Settlement', amount: 5600, balanceAfter: 12160, status: 'Settled' },
  ],
  withdrawalRequests: [
    { id: 'WDR-301', requestedOn: '05 Dec 2026', amount: 3400, destination: 'Sample National Bank (XXXXXX7842)', status: 'Paid', reference: 'DEMO-UTR-88412' },
    { id: 'WDR-294', requestedOn: '24 Nov 2026', amount: 2200, destination: 'Sample National Bank (XXXXXX7842)', status: 'Paid', reference: 'DEMO-UTR-77209' },
  ],
  notifications: [
    { id: 'NTF-01', category: 'Work QA', title: 'Daily Work Report DWR-106 Approved', detail: '4.0 approved hours credited (98% QA score) to your read-only earnings summary.', time: '3h ago', unread: true },
    { id: 'NTF-02', category: 'Training', title: 'SOP Training Target Met (12.5 / 12 hrs)', detail: 'All mandatory household robotics SOP modules are complete.', time: '1d ago', unread: true },
    { id: 'NTF-03', category: 'Compliance', title: 'KYC & Agreement Verified (DEMO)', detail: 'Your synthetic demo compliance packet is marked Approved.', time: '4d ago', unread: false },
    { id: 'NTF-04', category: 'Wallet', title: 'Demo Payout WDR-301 Settled', detail: 'Sample withdrawal of ₹3,400 recorded in your read-only ledger.', time: '5d ago', unread: false },
  ],
  supportTickets: [
    { id: 'TKT-412', category: 'Recording App', subject: 'Optimal mount angle for overhead kitchen lighting', createdOn: '08 Dec 2026', status: 'Resolved' },
    { id: 'TKT-419', category: 'Work Reports', subject: 'Question on partial lighting flag in DWR-104', createdOn: '09 Dec 2026', status: 'In Progress' },
  ],
  appDownloads: {
    android: {
      version: 'v2.4.0 (Build 2409)',
      minOs: 'Android 11+',
      size: '42 MB',
      releaseDate: '04 Dec 2026',
      sha256Preview: 'e3b0c442...demo-checksum',
      channel: 'Google Play / Verified Enterprise APK (Pending Backend Release)',
    },
    ios: {
      version: 'v2.4.0 (Build 2409)',
      minOs: 'iOS 16+',
      size: '48 MB',
      releaseDate: '04 Dec 2026',
      sha256Preview: 'TestFlight Signed Bundle (Pending Backend Release)',
      channel: 'Apple TestFlight / App Store',
    },
  },
};

/**
 * Strips any forbidden/protected fields before sending profile updates.
 */
export function sanitizeProfileUpdates(rawUpdates = {}) {
  const clean = {};
  for (const key of ALLOWED_PROFILE_UPDATE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(rawUpdates, key) && rawUpdates[key] !== undefined) {
      clean[key] = rawUpdates[key];
    }
  }
  return clean;
}

/**
 * Normalizes Firebase Auth / Firestore / Cloud Functions errors into safe UI messages.
 */
export function normalizeBackendError(err) {
  const rawCode = String(err?.code || '').replace(/^functions\//, '');
  if (rawCode === 'permission-denied') {
    return {
      code: 'permission-denied',
      message:
        err?.message ||
        'Access denied by FutureZar security policy. Privileged fields cannot be modified from the client.',
    };
  }
  if (rawCode === 'unauthenticated') {
    return {
      code: 'unauthenticated',
      message: 'Please sign in again to access your candidate profile.',
    };
  }
  if (rawCode === 'failed-precondition') {
    return {
      code: 'failed-precondition',
      message: err?.message || 'This action is not permitted in your current lifecycle state.',
    };
  }
  if (rawCode === 'invalid-argument') {
    return {
      code: 'invalid-argument',
      message: err?.message || 'One or more submitted fields failed server validation.',
    };
  }
  return {
    code: rawCode || 'unknown',
    message: err?.message || 'Unable to communicate with the backend service right now.',
  };
}

/**
 * Trusted Cloud Function callables (Phase 2A Candidate Profile & Lifecycle).
 */
export async function callCreateCandidateProfile(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'createCandidateProfile');
  const res = await fn(payload);
  return res.data;
}

export async function callGetCandidateProfile(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getCandidateProfile');
  const res = await fn(candidateUid ? { candidateUid } : {});
  return res.data;
}

export async function callUpdateCandidateProfile(rawUpdates) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const safeFields = sanitizeProfileUpdates(rawUpdates);
  const fn = httpsCallable(functions, 'updateCandidateProfile');
  const res = await fn(safeFields);
  return { ...res.data, data: safeFields };
}

export async function callGetCandidateStatus(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getCandidateStatus');
  const res = await fn(candidateUid ? { candidateUid } : {});
  return res.data;
}

export async function callGetCandidateReportingSummary(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  const fn = httpsCallable(functions, 'getCandidateReportingSummary');
  const res = await fn(candidateUid ? { candidateUid } : {});
  return res.data;
}

/**
 * Fetches candidate's read-only provisional advance ledger & period reconciliation summary.
 */
export async function fetchOwnCandidateReportingSummary(uid) {
  if (!uid || !functions) {
    return { ok: false, summaries: [], dailyPaymentLedger: [], reconciliations: [], adjustments: [] };
  }
  try {
    const res = await callGetCandidateReportingSummary();
    return {
      ok: true,
      summaries: Array.isArray(res?.summaries) ? res.summaries : [],
      dailyPaymentLedger: Array.isArray(res?.dailyPaymentLedger) ? res.dailyPaymentLedger : [],
      reconciliations: Array.isArray(res?.reconciliations) ? res.reconciliations : [],
      adjustments: Array.isArray(res?.adjustments) ? res.adjustments : [],
    };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return {
      ok: false,
      errorCode: norm.code,
      errorMessage: norm.message,
      summaries: [],
      dailyPaymentLedger: [],
      reconciliations: [],
      adjustments: [],
    };
  }
}

/**
 * Reads the authenticated candidate's own profile via Phase 2A backend callable
 * (falling back to local Firestore Emulator read when Functions Emulator is offline).
 * Returns structured status so UI can render loading, empty, error, or permission-denied states.
 */
export async function fetchOwnCandidateProfile(uid) {
  if (!uid) return { ok: false, exists: false, profile: null, errorCode: 'unauthenticated' };
  if (!db && !functions) {
    return {
      ok: false,
      exists: false,
      profile: null,
      errorCode: 'unavailable',
      errorMessage: 'Firebase backend SDK is not configured.',
    };
  }

  try {
    if (functions) {
      const result = await callGetCandidateProfile();
      return { ok: true, exists: Boolean(result?.exists), profile: result?.profile || null };
    }
  } catch (err) {
    const norm = normalizeBackendError(err);
    if (norm.code === 'permission-denied' || norm.code === 'unauthenticated') {
      return { ok: false, exists: false, profile: null, errorCode: norm.code, errorMessage: norm.message };
    }
    // Fall back to direct Firestore Emulator read if Functions Emulator is not running
  }

  try {
    const snap = await getDoc(doc(db, 'candidates', uid));
    return { ok: true, exists: snap.exists(), profile: snap.exists() ? snap.data() : null };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return { ok: false, exists: false, profile: null, errorCode: norm.code, errorMessage: norm.message };
  }
}

/**
 * Reads the authenticated candidate's lifecycle status and immutable status history.
 */
export async function fetchOwnCandidateStatus(uid) {
  if (!uid) return { ok: false, exists: false, history: [], errorCode: 'unauthenticated' };
  if (!db && !functions) {
    return {
      ok: false,
      exists: false,
      lifecycleState: 'Registration Pending',
      history: [],
      errorCode: 'unavailable',
    };
  }

  try {
    if (functions) {
      const res = await callGetCandidateStatus();
      return {
        ok: true,
        exists: Boolean(res?.exists),
        candidateId: res?.candidateId || null,
        lifecycleState: res?.lifecycleState || 'Registration Pending',
        history: Array.isArray(res?.history) ? res.history : [],
      };
    }
  } catch (err) {
    const norm = normalizeBackendError(err);
    if (norm.code === 'permission-denied' || norm.code === 'unauthenticated') {
      return { ok: false, exists: false, history: [], errorCode: norm.code, errorMessage: norm.message };
    }
  }

  try {
    const q = query(
      collection(db, 'candidate_status_history'),
      where('candidateUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snaps = await getDocs(q);
    const history = snaps.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ...data,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || null,
      };
    });
    return { ok: true, exists: history.length > 0, history };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return { ok: false, exists: false, history: [], errorCode: norm.code, errorMessage: norm.message };
  }
}

/**
 * Reads the authenticated candidate's own isolated private compliance metadata (read-only).
 */
export async function fetchOwnCandidatePrivate(uid) {
  if (!uid || !db) return null;
  const snap = await getDoc(doc(db, 'candidate_private', uid));
  return snap.exists() ? snap.data() : null;
}

/**
 * Updates ONLY safe, editable candidate profile fields.
 * Uses trusted Phase 2A callable `updateCandidateProfile` when Functions Emulator is active,
 * falling back to allowlisted Firestore Emulator update if needed.
 * Never touches role, candidateId, lifecycleState, kycStatus, approvalStatus, or wallet fields.
 */
export async function updateOwnCandidateProfile(uid, rawUpdates, { isDemoMode = false } = {}) {
  const safeFields = sanitizeProfileUpdates(rawUpdates);

  if (isDemoMode) {
    return {
      ok: true,
      persistedToBackend: false,
      data: safeFields,
      message: 'Profile updated in local DEV DEMO state (no production database write).',
    };
  }

  if (!uid || (!db && !functions)) {
    return {
      ok: false,
      persistedToBackend: false,
      errorCode: 'unavailable',
      message: 'Firebase backend service is not initialized.',
    };
  }

  try {
    if (functions) {
      await callUpdateCandidateProfile(safeFields);
      return {
        ok: true,
        persistedToBackend: true,
        data: safeFields,
        message: 'Candidate profile saved via FutureZar backend service.',
      };
    }
  } catch (err) {
    const norm = normalizeBackendError(err);
    if (
      norm.code === 'permission-denied' ||
      norm.code === 'unauthenticated' ||
      norm.code === 'failed-precondition' ||
      norm.code === 'invalid-argument'
    ) {
      return {
        ok: false,
        persistedToBackend: false,
        errorCode: norm.code,
        message: norm.message,
      };
    }
    // Fall back to direct Firestore Emulator write only if Functions Emulator is offline
  }

  try {
    await updateDoc(doc(db, 'candidates', uid), {
      ...safeFields,
      updatedAt: serverTimestamp(),
    });

    return {
      ok: true,
      persistedToBackend: true,
      data: safeFields,
      message: 'Candidate profile saved securely to Cloud Firestore.',
    };
  } catch (err) {
    const norm = normalizeBackendError(err);
    return {
      ok: false,
      persistedToBackend: false,
      errorCode: norm.code,
      message: norm.message,
    };
  }
}

/**
 * Submits a withdrawal request intent (Backend-Only Ledger Enforcement).
 * Never mutates walletBalance or ledger entries from the client.
 */
export async function submitWithdrawalRequestIntent({ amount, availableBalance, kycApproved = true, bankReady = true, isDemoMode = false }) {
  const numericAmount = Number(amount);
  if (bankReady === false) {
    throw new Error('Bank details must be saved before requesting withdrawals.');
  }
  if (kycApproved === false) {
    throw new Error('Account eligibility check must pass before requesting withdrawals.');
  }
  if (!Number.isFinite(numericAmount) || numericAmount < 1000) {
    throw new Error('Minimum withdrawal request amount is ₹1,000.');
  }
  if (numericAmount > availableBalance) {
    throw new Error('Requested amount exceeds your read-only available wallet balance.');
  }

  if (!isDemoMode) {
    throw new Error('Use submitCandidateWithdrawal() with Cloud Firestore rules enforcement for live requests.');
  }

  return {
    ok: true,
    isDemo: true,
    request: {
      id: `WDR-DEMO-${Math.floor(310 + Math.random() * 600)}`,
      requestedOn: 'Today (DEMO)',
      amount: numericAmount,
      destination: DEMO_CANDIDATE_DATA.bankUpi.bankName + ' (' + DEMO_CANDIDATE_DATA.bankUpi.maskedAccountNumber + ')',
      status: 'Requested',
      reference: 'DEMO-ONLY-NO-PAYOUT',
    },
  };
}
