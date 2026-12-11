/**
 * FutureZar — Candidate Lifecycle Engine (11 States)
 * Centralizes display metadata, progress tracking, and strict action gating
 * so candidates only see actions and modules allowed by their current status.
 */

export const CANDIDATE_LIFECYCLE_STATES = [
  'Registration Pending',
  'HR Verification',
  'KYC Pending',
  'Agreement Pending',
  'Under Review',
  'Approved',
  'Training Active',
  'Training Completed',
  'Work Active',
  'Suspended',
  'Rejected',
];

export const LIFECYCLE_PROGRESSION_ORDER = [
  'Registration Pending',
  'HR Verification',
  'KYC Pending',
  'Agreement Pending',
  'Under Review',
  'Approved',
  'Training Active',
  'Training Completed',
  'Work Active',
];

export const LIFECYCLE_META = {
  'Registration Pending': {
    badgeVariant: 'warning',
    stepIndex: 0,
    summary: 'Complete your basic profile and recording device details to begin HR screening.',
    nextActionLabel: 'Complete My Profile',
    nextActionRoute: '/candidate/profile',
    kycStatus: 'Locked',
    agreementStatus: 'Locked',
    trainingStatus: 'Not Started',
  },
  'HR Verification': {
    badgeVariant: 'info',
    stepIndex: 1,
    summary: 'Your profile has been received and is currently being reviewed by FutureZar HR.',
    nextActionLabel: 'Review My Profile',
    nextActionRoute: '/candidate/profile',
    kycStatus: 'Pending HR Approval',
    agreementStatus: 'Locked',
    trainingStatus: 'Not Started',
  },
  'KYC Pending': {
    badgeVariant: 'orange',
    stepIndex: 2,
    summary: 'HR screening is complete. Submit your KYC verification documents and Bank/UPI details.',
    nextActionLabel: 'Complete KYC Verification',
    nextActionRoute: '/candidate/kyc',
    kycStatus: 'Action Required',
    agreementStatus: 'Locked',
    trainingStatus: 'Not Started',
  },
  'Agreement Pending': {
    badgeVariant: 'orange',
    stepIndex: 3,
    summary: 'Your KYC packet is received. Review and accept your FutureZar Participant Agreement.',
    nextActionLabel: 'Review & Sign Agreement',
    nextActionRoute: '/candidate/agreement',
    kycStatus: 'Submitted',
    agreementStatus: 'Action Required',
    trainingStatus: 'Not Started',
  },
  'Under Review': {
    badgeVariant: 'warning',
    stepIndex: 4,
    summary: 'Your KYC documents, payout details, and signed agreement are under final compliance review.',
    nextActionLabel: 'View Verification Status',
    nextActionRoute: '/candidate/kyc',
    kycStatus: 'Under Review',
    agreementStatus: 'Signed (Under Review)',
    trainingStatus: 'Queued',
  },
  Approved: {
    badgeVariant: 'success',
    stepIndex: 5,
    summary: 'Your candidate account is approved! Start your required SOP training and download the Recording App.',
    nextActionLabel: 'Start Training Dashboard',
    nextActionRoute: '/candidate/training',
    kycStatus: 'Approved',
    agreementStatus: 'Executed',
    trainingStatus: 'Ready to Start',
  },
  'Training Active': {
    badgeVariant: 'sky',
    stepIndex: 6,
    summary: 'Complete your required SOP modules and target training hours to unlock active paid projects.',
    nextActionLabel: 'Continue Training',
    nextActionRoute: '/candidate/training',
    kycStatus: 'Approved',
    agreementStatus: 'Executed',
    trainingStatus: 'In Progress',
  },
  'Training Completed': {
    badgeVariant: 'success',
    stepIndex: 7,
    summary: 'Training target achieved! Your assigned project activation is being finalized.',
    nextActionLabel: 'Inspect Assigned Project',
    nextActionRoute: '/candidate/projects',
    kycStatus: 'Approved',
    agreementStatus: 'Executed',
    trainingStatus: 'Completed',
  },
  'Work Active': {
    badgeVariant: 'success',
    stepIndex: 8,
    summary: 'You are active on assigned AI training projects. Log daily work reports and track verified earnings.',
    nextActionLabel: 'Submit Daily Work Report',
    nextActionRoute: '/candidate/daily-reports',
    kycStatus: 'Approved',
    agreementStatus: 'Executed',
    trainingStatus: 'Completed',
  },
  Suspended: {
    badgeVariant: 'danger',
    stepIndex: -1,
    summary: 'Your candidate portal access is currently suspended pending compliance or quality review. Contact Support.',
    nextActionLabel: 'Contact Support',
    nextActionRoute: '/candidate/support',
    kycStatus: 'Hold',
    agreementStatus: 'Suspended',
    trainingStatus: 'Paused',
  },
  Rejected: {
    badgeVariant: 'danger',
    stepIndex: -1,
    summary: 'Your application was not approved for the current cohort. You may contact Support for clarification.',
    nextActionLabel: 'Contact Support',
    nextActionRoute: '/candidate/support',
    kycStatus: 'Rejected',
    agreementStatus: 'Not Applicable',
    trainingStatus: 'Closed',
  },
};

const RANK = Object.fromEntries(
  LIFECYCLE_PROGRESSION_ORDER.map((state, idx) => [state, idx])
);

export function getCandidatePermissions(lifecycleState = 'Registration Pending') {
  const isSuspended = lifecycleState === 'Suspended';
  const isRejected = lifecycleState === 'Rejected';
  const isRestricted = isSuspended || isRejected;
  const rank = RANK[lifecycleState] ?? -1;

  return {
    lifecycleState,
    meta: LIFECYCLE_META[lifecycleState] || LIFECYCLE_META['Registration Pending'],
    isSuspended,
    isRejected,
    isRestricted,

    // Profile editing allowed while active/onboarding (never when suspended/rejected)
    canEditProfile: !isRestricted,

    // KYC unlocks at KYC Pending; becomes read-only once Under Review or Approved
    canViewKyc: !isRejected,
    canSubmitKyc: !isRestricted && lifecycleState === 'KYC Pending',
    isKycLockedReadOnly: rank >= RANK['Under Review'] || isSuspended,

    // Bank/UPI unlocks from KYC Pending onward; editable before final approval lock
    canViewBankUpi: !isRejected && rank >= RANK['KYC Pending'],
    canEditBankUpi: !isRestricted && ['KYC Pending', 'Agreement Pending'].includes(lifecycleState),

    // Agreement unlocks from Agreement Pending onward; signable only while Agreement Pending
    canViewAgreement: !isRejected && rank >= RANK['Agreement Pending'],
    canSignAgreement: !isRestricted && lifecycleState === 'Agreement Pending',

    // Training, Tutorials & App Download unlock once Approved
    canAccessTraining: !isRestricted && rank >= RANK.Approved,
    canAccessTutorials: !isRestricted && rank >= RANK['HR Verification'],
    canDownloadApp: !isRestricted && rank >= RANK.Approved,

    // Recording App Access unlocks from Approved / Training Active onward
    canAccessRecordingApp: !isRestricted && rank >= RANK.Approved,

    // Projects unlock from Training Active onward (viewing) & Work Active (full execution)
    canViewProjects: !isRestricted && rank >= RANK['Training Active'],

    // Daily & Weekly Work Reports unlock only once Work Active (or read-only in Suspended)
    canViewWorkReports: rank >= RANK['Training Completed'] || isSuspended,
    canSubmitDailyReport: !isRestricted && lifecycleState === 'Work Active',

    // Financial views (read-only always!) & withdrawal request (only when Work Active & Approved KYC)
    canViewFinances: rank >= RANK['Training Completed'] || isSuspended,
    canRequestWithdrawal: !isRestricted && lifecycleState === 'Work Active',

    // Support & Notifications always accessible
    canAccessSupport: true,
    canViewNotifications: true,
  };
}
