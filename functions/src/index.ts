import * as admin from 'firebase-admin';
import { onCall } from 'firebase-functions/v2/https';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import type { AuthContextInfo, RoleClaim } from './types/candidate';
import {
  handleCreateCandidateProfile,
  handleGetCandidateProfile,
  handleGetCandidateStatus,
  handleTransitionCandidateStatus,
  handleUpdateCandidateProfile,
} from './handlers/candidateHandlers';
import {
  handleApproveDailyReportBatch,
  handleApproveFinalReportAndReconcile,
  handleCompareDailySnapshotBatch,
  handleConfigureCompanyReportingPolicy,
  handleGetCandidateReportingSummary,
  handleGetWorkOperationsOverview,
  handleImportWorkReportBatch,
  handleRecordDailyPaymentDisbursement,
} from './handlers/reportingHandlers';
import {
  handleFinalizeKycDocumentUpload,
  handleGetAdminKycDocumentPreview,
  handleGetCandidateKycState,
  handleInitiateProviderKycVerification,
  handlePrepareKycDocumentUpload,
  handleReviewKycSubmission,
  handleStartOrGetKycDraft,
  handleSubmitKycSubmission,
} from './handlers/kycHandlers';
import {
  handleGetAdminBankReviewQueue,
  handleGetAdminCandidateBankVerificationDetail,
  handleGetCandidateBankState,
  handleReviewCandidateBankSubmission,
  handleSubmitCandidateBankDetails,
} from './handlers/bankHandlers';
import {
  handleAssignCandidatesToProject,
  handleCreateOrUpdateProject,
  handleCreateTrainingProgram,
  handleEnrollCandidateTraining,
  handleGetCandidateTrainingAndProjects,
  handleLogTrainingAttendance,
  handleReviewCandidateTraining,
  handleUpdateProjectStatus,
} from './handlers/trainingProjectsHandlers';
import {
  handleCreditWalletFromReconciliation,
  handleGetAdminFinanceSummary,
  handleGetCandidateWalletOverview,
  handleRequestCandidateWithdrawal,
  handleReviewCandidateWithdrawal,
} from './handlers/walletHandlers';
import {
  handleGetCorporatePortalData,
  handleGetVendorPortalData,
  handleSubmitCorporateProjectBrief,
} from './handlers/partnerPortalHandlers';
import {
  handleGetGovernanceDashboardData,
  handleGetHrCandidateQueue,
  handleSaveHrCandidateReview,
  handleUpdateSystemConfig,
} from './handlers/hrAndAdminHandlers';
import {
  handleCreateSupportTicket,
  handleGetUserNotifications,
  handleListSupportTickets,
  handleMarkNotificationsRead,
  handleReplyOrUpdateSupportTicket,
  handleSendPlatformAnnouncement,
} from './handlers/notificationsSupportHandlers';
import { buildSecureCallableOptions } from './services/appCheckPolicy';
import {
  handleArchiveAgreement,
  handleCreateAgreementDraft,
  handleCreateAgreementVersion,
  handleDeleteAgreementDraft,
  handleGetAdminAgreementDetail,
  handleGetCandidateApplicableAgreements,
  handleInitiateAgreementAcceptanceOtp,
  handleListAdminAgreements,
  handlePublishAgreementVersion,
  handleReadEmulatorTestOtp,
  handleUpdateAgreementDraft,
  handleVerifyOtpAndAcceptAgreement,
} from './handlers/agreementHandlers';

const DEFAULT_STORAGE_BUCKET =
  process.env.FIREBASE_STORAGE_BUCKET || 'futurezar-b9ba2.firebasestorage.app';

if (admin.apps.length === 0) {
  admin.initializeApp({ storageBucket: DEFAULT_STORAGE_BUCKET });
}

const VALID_ROLES = new Set<RoleClaim>([
  'candidate',
  'vendor',
  'corporate',
  'hr',
  'management',
  'admin',
  'super_admin',
]);

async function resolveLiveAuthContext(
  request: CallableRequest<unknown>,
  verifyLiveRecord = false
): Promise<AuthContextInfo | null> {
  if (!request.auth) return null;

  let role: RoleClaim | null =
    typeof request.auth.token.role === 'string' &&
    VALID_ROLES.has(request.auth.token.role as RoleClaim)
      ? (request.auth.token.role as RoleClaim)
      : null;

  if (verifyLiveRecord) {
    const userRecord = await admin.auth().getUser(request.auth.uid);
    const liveRole = userRecord.customClaims?.role;
    role =
      typeof liveRole === 'string' && VALID_ROLES.has(liveRole as RoleClaim)
        ? (liveRole as RoleClaim)
        : null;
  }

  return {
    uid: request.auth.uid,
    email: request.auth.token.email,
    emailVerified: Boolean(request.auth.token.email_verified),
    role,
  };
}

export const createCandidateProfile = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCreateCandidateProfile(admin.firestore(), caller, request.data);
});

export const getCandidateProfile = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateProfile(admin.firestore(), caller, payload.candidateUid);
});

export const updateCandidateProfile = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleUpdateCandidateProfile(admin.firestore(), caller, request.data);
});

export const getCandidateStatus = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateStatus(admin.firestore(), caller, payload.candidateUid);
});

export const transitionCandidateStatus = onCall(async (request) => {
  // Always re-verify live Auth record for privileged lifecycle transitions
  const caller = await resolveLiveAuthContext(request, true);
  return handleTransitionCandidateStatus(admin.firestore(), caller, request.data);
});

// Phase 2A — External Company Reporting, Daily Payment Ledger & Final Reconciliation
export const configureCompanyReportingPolicy = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleConfigureCompanyReportingPolicy(admin.firestore(), caller, request.data);
});

export const importWorkReportBatch = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleImportWorkReportBatch(admin.firestore(), caller, request.data);
});

export const compareDailySnapshotBatch = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCompareDailySnapshotBatch(admin.firestore(), caller, request.data);
});

export const approveDailyReportBatch = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleApproveDailyReportBatch(admin.firestore(), caller, request.data);
});

export const recordDailyPaymentDisbursement = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleRecordDailyPaymentDisbursement(admin.firestore(), caller, request.data);
});

export const approveFinalReportAndReconcile = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleApproveFinalReportAndReconcile(admin.firestore(), caller, request.data);
});

export const getCandidateReportingSummary = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateReportingSummary(admin.firestore(), caller, payload.candidateUid);
});

// Phase 2B-1 — Secure KYC Backend
export const startOrGetKycDraft = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleStartOrGetKycDraft(admin.firestore(), caller, request.data);
});

export const prepareKycDocumentUpload = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handlePrepareKycDocumentUpload(admin.firestore(), caller, request.data);
});

export const finalizeKycDocumentUpload = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleFinalizeKycDocumentUpload(admin.firestore(), caller, request.data);
});

export const submitKycSubmission = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleSubmitKycSubmission(admin.firestore(), caller, request.data);
});

export const reviewKycSubmission = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleReviewKycSubmission(admin.firestore(), caller, request.data);
});

export const getCandidateKycState = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateKycState(admin.firestore(), caller, payload.candidateUid);
});

export const getAdminKycDocumentPreview = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetAdminKycDocumentPreview(admin.firestore(), caller, request.data);
});

export const initiateProviderKycVerification = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleInitiateProviderKycVerification(admin.firestore(), caller, request.data);
});

// Phase 2B-2 — Module A: Secure Bank / UPI Backend
export const submitCandidateBankDetails = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleSubmitCandidateBankDetails(admin.firestore(), caller, request.data);
});

export const getCandidateBankState = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateBankState(admin.firestore(), caller, payload.candidateUid);
});

export const getAdminBankReviewQueue = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetAdminBankReviewQueue(admin.firestore(), caller, request.data);
});

export const reviewCandidateBankSubmission = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleReviewCandidateBankSubmission(admin.firestore(), caller, request.data);
});

export const getAdminCandidateBankVerificationDetail = onCall(
  buildSecureCallableOptions(),
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleGetAdminCandidateBankVerificationDetail(admin.firestore(), caller, request.data);
  }
);

// Phase 2B-2 — Module B: Dynamic Agreement Management & OTP Acceptance
export const createAgreementDraft = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCreateAgreementDraft(admin.firestore(), caller, request.data);
});

export const updateAgreementDraft = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleUpdateAgreementDraft(admin.firestore(), caller, request.data);
});

export const createAgreementVersion = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCreateAgreementVersion(admin.firestore(), caller, request.data);
});

export const publishAgreementVersion = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handlePublishAgreementVersion(admin.firestore(), caller, request.data);
});

export const archiveAgreement = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleArchiveAgreement(admin.firestore(), caller, request.data);
});

export const deleteAgreementDraft = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleDeleteAgreementDraft(admin.firestore(), caller, request.data);
});

export const listAdminAgreements = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleListAdminAgreements(admin.firestore(), caller);
});

export const getAdminAgreementDetail = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetAdminAgreementDetail(admin.firestore(), caller, request.data);
});

export const getCandidateApplicableAgreements = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateApplicableAgreements(admin.firestore(), caller, payload.candidateUid);
});

const AGREEMENT_OTP_HMAC_PEPPER = defineSecret('AGREEMENT_OTP_HMAC_PEPPER');

function buildOtpRuntimeEnv(): NodeJS.ProcessEnv {
  let secretValue: string | undefined;
  try {
    secretValue = AGREEMENT_OTP_HMAC_PEPPER.value();
  } catch {
    secretValue = undefined;
  }
  const activePepper =
    secretValue && secretValue.trim().length > 0
      ? secretValue.trim()
      : process.env.AGREEMENT_OTP_HMAC_PEPPER;
  return {
    ...process.env,
    ...(activePepper ? { AGREEMENT_OTP_HMAC_PEPPER: activePepper } : {}),
  };
}

export const initiateAgreementAcceptanceOtp = onCall(
  { secrets: [AGREEMENT_OTP_HMAC_PEPPER] },
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleInitiateAgreementAcceptanceOtp(
      admin.firestore(),
      caller,
      request.data,
      undefined,
      buildOtpRuntimeEnv()
    );
  }
);

export const verifyOtpAndAcceptAgreement = onCall(
  { secrets: [AGREEMENT_OTP_HMAC_PEPPER] },
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleVerifyOtpAndAcceptAgreement(
      admin.firestore(),
      caller,
      request.data,
      buildOtpRuntimeEnv()
    );
  }
);

export const readEmulatorTestOtp = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  return handleReadEmulatorTestOtp(caller, request.data);
});

// Phase 2C — Training & Project Management
export const createTrainingProgram = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCreateTrainingProgram(admin.firestore(), caller, request.data);
});

export const enrollCandidateTraining = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleEnrollCandidateTraining(admin.firestore(), caller, request.data);
});

export const logTrainingAttendance = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleLogTrainingAttendance(admin.firestore(), caller, request.data);
});

export const reviewCandidateTraining = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleReviewCandidateTraining(admin.firestore(), caller, request.data);
});

export const createOrUpdateProject = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCreateOrUpdateProject(admin.firestore(), caller, request.data);
});

export const updateProjectStatus = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleUpdateProjectStatus(admin.firestore(), caller, request.data);
});

export const assignCandidatesToProject = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleAssignCandidatesToProject(admin.firestore(), caller, request.data);
});

export const getCandidateTrainingAndProjects = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateTrainingAndProjects(admin.firestore(), caller, payload.candidateUid);
});

// Phase 2D — Work Operations Overview
export const getWorkOperationsOverview = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetWorkOperationsOverview(admin.firestore(), caller);
});

// Phase 2E — Earnings, Wallet & Withdrawals (Integer Paise + Atomic Transactions)
export const creditWalletFromReconciliation = onCall(
  buildSecureCallableOptions(),
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleCreditWalletFromReconciliation(admin.firestore(), caller, request.data);
  }
);

export const requestCandidateWithdrawal = onCall(
  buildSecureCallableOptions(),
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleRequestCandidateWithdrawal(admin.firestore(), caller, request.data);
  }
);

export const reviewCandidateWithdrawal = onCall(
  buildSecureCallableOptions(),
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleReviewCandidateWithdrawal(admin.firestore(), caller, request.data);
  }
);

export const getCandidateWalletOverview = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  const payload = (request.data || {}) as { candidateUid?: unknown };
  return handleGetCandidateWalletOverview(admin.firestore(), caller, payload.candidateUid);
});

export const getAdminFinanceSummary = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetAdminFinanceSummary(admin.firestore(), caller);
});

// Phase 2F — Vendor & Corporate Client Portals (Strict Tenant Isolation)
export const getVendorPortalData = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  const payload = (request.data || {}) as { vendorUid?: unknown };
  return handleGetVendorPortalData(admin.firestore(), caller, payload.vendorUid);
});

export const getCorporatePortalData = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  const payload = (request.data || {}) as { corporateUid?: unknown };
  return handleGetCorporatePortalData(admin.firestore(), caller, payload.corporateUid);
});

export const submitCorporateProjectBrief = onCall(
  buildSecureCallableOptions(),
  async (request) => {
    const caller = await resolveLiveAuthContext(request, true);
    return handleSubmitCorporateProjectBrief(admin.firestore(), caller, request.data);
  }
);

// HR & Admin/Super Admin Governance
export const getHrCandidateQueue = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetHrCandidateQueue(admin.firestore(), caller);
});

export const saveHrCandidateReview = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleSaveHrCandidateReview(admin.firestore(), caller, request.data);
});

export const getGovernanceDashboardData = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleGetGovernanceDashboardData(admin.firestore(), caller);
});

export const updateSystemConfig = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleUpdateSystemConfig(admin.firestore(), caller, request.data);
});

// Notifications & Support Tickets
export const getUserNotifications = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  return handleGetUserNotifications(admin.firestore(), caller);
});

export const markNotificationsRead = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  return handleMarkNotificationsRead(admin.firestore(), caller, request.data);
});

export const sendPlatformAnnouncement = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleSendPlatformAnnouncement(admin.firestore(), caller, request.data);
});

export const createSupportTicket = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleCreateSupportTicket(admin.firestore(), caller, request.data);
});

export const listSupportTickets = onCall(async (request) => {
  const caller = await resolveLiveAuthContext(request, false);
  return handleListSupportTickets(admin.firestore(), caller);
});

export const replyOrUpdateSupportTicket = onCall(buildSecureCallableOptions(), async (request) => {
  const caller = await resolveLiveAuthContext(request, true);
  return handleReplyOrUpdateSupportTicket(admin.firestore(), caller, request.data);
});

export { assignDefaultCandidateRole, assignPrivilegedRole } from './roles';
