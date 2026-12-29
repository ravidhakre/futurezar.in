/**
 * FutureZar — Stage 6 Candidate Finance, PAN Verification, Bank Verification & Payout Service
 *
 * Completely separate from Stage 5 client commerce (`paymentsAndEntitlementsService.js`).
 * Reuses existing candidate wallet & withdrawal collections (`wallet_accounts`,
 * `wallet_transactions`, `withdrawal_requests`, `withdrawal_locks`, `candidate_payout_profiles`)
 * and preserves the ₹1,000 minimum withdrawal rule and atomic lock guarantees.
 *
 * Additive Stage 6 Collections (Worker-Write-Only):
 *   - candidate_pan_verifications/{candidateUid}
 *   - candidate_bank_verifications/{candidateUid}
 *   - kyc_uniqueness_locks/{pan_<hash> | bank_<hash>}
 *   - candidate_payout_webhook_events/{pwh_<provider>_<hash>}
 *   - candidate_payout_reconciliations/{recId}
 *   - candidate_finance_audit_logs/{logId}
 *
 * Security & Privacy Invariants:
 * 1. NEVER logs plaintext PAN numbers or bank account numbers in audit logs or error messages.
 * 2. Ordinary candidate & admin APIs ALWAYS return masked PAN (`ABXXXXXX4F`) and masked
 *    bank account numbers (`XXXX XXXX 9012`).
 * 3. Full PAN / Bank account reveal requires explicit `super_admin` or active `finance_executive`
 *    authorization + mandatory audit reason logged BEFORE returning data.
 * 4. Format validation NEVER marks a PAN or bank account as `Verified`.
 * 5. Candidates can NEVER modify `wallet_accounts`, `wallet_transactions`, or approve/mark paid
 *    their own withdrawals.
 * 6. Withdrawal eligibility (active candidate, verified PAN per policy, verified bank account,
 *    >= ₹1,000, sufficient balance, no active withdrawal lock) is strictly enforced server-side.
 * 7. Atomic `withdrawal_locks/{uid}` creation (`exists: false`) prevents concurrent/duplicate
 *    withdrawals, and optimistic concurrency (`_updateTime`) prevents negative balances.
 * 8. Uncertain payout outcomes are NEVER retried blindly — reconciliation must run first.
 */

import {
  INDIAN_PAYOUT_PROVIDER_EVALUATION,
  SUPPORTED_BANK_PROVIDERS,
  SUPPORTED_PAN_PROVIDERS,
  comparePanAndBankNames,
  decryptKycSecret,
  encryptKycSecret,
  fetchCandidatePayoutStatus,
  getCandidatePayoutConfig,
  getKycProviderConfig,
  initiateCandidatePayout,
  maskApiKey,
  parseCandidatePayoutWebhookEvent,
  sha256Hex,
  verifyBankAccountWithProvider,
  verifyCandidatePayoutWebhookSignature,
  verifyPanWithProvider,
} from './candidatePayoutAdapters.js';
import { dispatchTransactionalEmail } from './emailService.js';

export const CANDIDATE_MINIMUM_WITHDRAWAL_INR = 1000;
export const CANDIDATE_MINIMUM_WITHDRAWAL_PAISE = 100000;
export const DEFAULT_CANDIDATE_TDS_RATE_PERCENT = 2;

export const KYC_STATUSES = [
  'NotSubmitted',
  'Pending',
  'UnderReview',
  'Verified',
  'Rejected',
  'ResubmissionRequired',
  'VerificationFailed',
];

export const CANDIDATE_RESUBMITTABLE_KYC_STATUSES = [
  'NotSubmitted',
  'Rejected',
  'ResubmissionRequired',
  'VerificationFailed',
];

export const WITHDRAWAL_STATUSES = [
  'Requested',
  'Under Review',
  'Approved',
  'Processing',
  'Paid',
  'Failed',
  'Rejected',
];

export const ACTIVE_WITHDRAWAL_STATUSES = [
  'Requested',
  'Under Review',
  'Approved',
  'Processing',
  'Failed',
];

const DISQUALIFIED_CANDIDATE_STATES = ['suspended', 'rejected', 'blocked', 'disabled', 'terminated'];

function paiseToInr(paise) {
  return Math.round(Number(paise || 0)) / 100;
}

function formatInrLabel(paise) {
  const inr = paiseToInr(paise);
  return `INR ${inr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function maskPan(raw = '') {
  const clean = String(raw || '').trim().toUpperCase();
  if (!clean || clean.length < 4) return '';
  return `${clean.slice(0, 2)}${'X'.repeat(Math.max(0, clean.length - 4))}${clean.slice(-2)}`;
}

export function maskBankAccount(raw = '') {
  const digits = String(raw || '').replace(/\s+/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return `XXXX ${digits}`;
  return `XXXX XXXX ${digits.slice(-4)}`;
}

export function validatePanInputServer({ panNumber = '', holderName = '', consentAccepted = false }) {
  const cleanPan = String(panNumber || '').trim().toUpperCase();
  const cleanName = String(holderName || '').trim().replace(/\s+/g, ' ');
  if (cleanName.length < 2 || cleanName.length > 120) {
    return { valid: false, message: 'Enter the exact PAN holder name (2–120 characters).' };
  }
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
    return { valid: false, message: 'Enter a valid 10-character PAN (e.g., ABCDE1234F).' };
  }
  if (!consentAccepted) {
    return { valid: false, message: 'Consent is required before submitting PAN details for verification.' };
  }
  return {
    valid: true,
    normalized: {
      panNumber: cleanPan,
      panMasked: maskPan(cleanPan),
      holderName: cleanName,
      consentAccepted: true,
    },
  };
}

export function validateBankInputServer({
  accountHolderName = '',
  bankName = '',
  branchName = '',
  accountNumber = '',
  confirmAccountNumber = '',
  ifscCode = '',
  accountType = 'Savings',
  consentAccepted = false,
}) {
  const holder = String(accountHolderName || '').trim().replace(/\s+/g, ' ');
  const bank = String(bankName || '').trim().replace(/\s+/g, ' ');
  const branch = String(branchName || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const acc = String(accountNumber || '').replace(/\s+/g, '');
  const confirmAcc = String(confirmAccountNumber || '').replace(/\s+/g, '');
  const ifsc = String(ifscCode || '').trim().toUpperCase();
  const type = ['Savings', 'Current'].includes(String(accountType)) ? String(accountType) : '';

  if (holder.length < 2 || holder.length > 120) {
    return { valid: false, message: 'Account holder name is required (2–120 characters).' };
  }
  if (bank.length < 2 || bank.length > 120) {
    return { valid: false, message: 'Bank name is required.' };
  }
  if (!/^\d{9,18}$/.test(acc)) {
    return { valid: false, message: 'Enter a valid bank account number (9 to 18 digits).' };
  }
  if (confirmAcc && confirmAcc !== acc) {
    return { valid: false, message: 'Confirm account number must exactly match the account number.' };
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return { valid: false, message: 'Enter a valid 11-character IFSC code (e.g., SBIN0001234).' };
  }
  if (!type) {
    return { valid: false, message: 'Account type must be Savings or Current.' };
  }
  if (!consentAccepted) {
    return { valid: false, message: 'Consent is required before submitting bank account details.' };
  }
  return {
    valid: true,
    normalized: {
      accountHolderName: holder,
      bankName: bank,
      branchName: branch,
      accountNumber: acc,
      maskedAccountNumber: maskBankAccount(acc),
      ifscCode: ifsc,
      accountType: type,
      consentAccepted: true,
    },
  };
}

function makeId(prefix) {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

function sanitizeText(val, max = 300) {
  return String(val || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

async function readJsonBodySafe(parseBoundedJsonBody, request) {
  try {
    const body = await parseBoundedJsonBody(request);
    return { ok: true, body: body && typeof body === 'object' ? body : {} };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Invalid JSON body.',
      httpStatus: err?.httpStatus || 400,
    };
  }
}

/**
 * Redacts any accidental 10-char PAN or 9-18 digit bank account number from log summaries.
 */
export function redactSensitiveFinanceText(text = '') {
  return String(text || '')
    .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi, '[REDACTED_PAN]')
    .replace(/\b\d{9,18}\b/g, '[REDACTED_ACCOUNT]');
}

async function computeSaltedKycHash(kind, value, env = {}) {
  const pepper = String(
    env.KYC_HASH_PEPPER || env.CAREERS_OTP_PEPPER || env.FIREBASE_PROJECT_ID || 'futurezar-kyc-v1'
  );
  return sha256Hex(`${kind}|${value}|${pepper}`);
}

async function writeFinanceAuditLog(firestore, {
  action,
  actorUid,
  actorRole,
  actorEmail = '',
  candidateUid = '',
  targetCollection = '',
  targetId = '',
  summary = '',
  metadata = {},
  now = new Date(),
}) {
  const safeMeta = {};
  for (const [k, v] of Object.entries(metadata || {})) {
    const lk = k.toLowerCase();
    if (lk.includes('pannumber') || lk === 'pan' || lk.includes('accountnumber')) continue;
    safeMeta[k] = typeof v === 'string' ? redactSensitiveFinanceText(v).slice(0, 240) : v;
  }
  const logId = makeId('cflog');
  await firestore.setDoc('candidate_finance_audit_logs', logId, {
    logId,
    action: sanitizeText(action, 80),
    actorUid: sanitizeText(actorUid, 128),
    actorRole: sanitizeText(actorRole, 48),
    actorEmail: sanitizeText(actorEmail, 160),
    candidateUid: sanitizeText(candidateUid, 128),
    targetCollection: sanitizeText(targetCollection, 80),
    targetId: sanitizeText(targetId, 128),
    summary: redactSensitiveFinanceText(summary).slice(0, 400),
    metadata: safeMeta,
    createdAtIso: now.toISOString(),
  });
  return logId;
}

async function safeSendFinanceEmail({
  env,
  firestore,
  deps,
  now,
  templateKey,
  to,
  language = 'en',
  variables = {},
  idempotencyKey = '',
  workflowRef = '',
  actorUid = 'system',
  actorRole = 'system',
}) {
  if (!to || !String(to).includes('@')) return { skipped: true };
  try {
    return await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps?.fetchImpl || fetch,
      sleepImpl: deps?.sleepImpl,
      now,
      templateKey,
      to,
      language,
      senderAlias: null,
      variables,
      idempotencyKey,
      workflowRef,
      actorUid,
      actorRole,
    });
  } catch {
    return { ok: false, skipped: false, message: 'Email dispatch failed gracefully.' };
  }
}

// ---------------------------------------------------------------------------
// RBAC Helpers (Strict Separation: Candidate vs General Finance vs Sensitive KYC)
// ---------------------------------------------------------------------------
async function resolveCandidateFinanceActor(caller, firestore) {
  const tokenRole = String(caller?.role || '').trim().toLowerCase();
  if (tokenRole === 'super_admin') {
    return {
      isSuperAdmin: true,
      isAdmin: true,
      isFinanceStaff: true,
      canViewSensitiveKyc: true,
      canApproveKyc: true,
      canManagePayouts: true,
      effectiveRole: 'super_admin',
    };
  }
  if (tokenRole === 'admin' || tokenRole === 'management') {
    return {
      isSuperAdmin: false,
      isAdmin: true,
      isFinanceStaff: false,
      canViewSensitiveKyc: false, // General admin sees MASKED KYC only unless explicitly granted finance role/permission
      canApproveKyc: true,
      canManagePayouts: false,
      effectiveRole: tokenRole,
    };
  }
  const staff = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
  const staffStatus = String(staff?.status || '').toUpperCase();
  const staffRole = String(staff?.staffRole || staff?.role || '').toLowerCase();
  const perms = Array.isArray(staff?.permissions) ? staff.permissions : [];

  if (staff && staffStatus === 'ACTIVE' && staffRole === 'finance_executive') {
    return {
      isSuperAdmin: false,
      isAdmin: false,
      isFinanceStaff: true,
      canViewSensitiveKyc: perms.length === 0 || perms.includes('finance:kyc_sensitive_read'),
      canApproveKyc: true,
      canManagePayouts: true,
      effectiveRole: 'finance_executive',
    };
  }
  if (staff && staffStatus === 'ACTIVE' && (staffRole === 'admin' || staffRole === 'management')) {
    return {
      isSuperAdmin: false,
      isAdmin: true,
      isFinanceStaff: false,
      canViewSensitiveKyc: perms.includes('finance:kyc_sensitive_read'),
      canApproveKyc: true,
      canManagePayouts: perms.includes('finance:payout_execute'),
      effectiveRole: staffRole,
    };
  }

  const isCandidateCaller =
    !tokenRole || tokenRole === 'candidate' || tokenRole === 'contributor';
  return {
    isSuperAdmin: false,
    isAdmin: false,
    isFinanceStaff: false,
    canViewSensitiveKyc: false,
    canApproveKyc: false,
    canManagePayouts: false,
    isCandidate: isCandidateCaller && !staff,
    effectiveRole: staff ? staffRole || 'staff' : tokenRole || 'candidate',
  };
}

async function loadEffectiveKycProviderConfig(env = {}, firestore = null) {
  const envCfg = getKycProviderConfig(env);
  if (!firestore || (!firestore.configured && typeof firestore.getDoc !== 'function')) {
    return {
      ...envCfg,
      pan: {
        ...envCfg.pan,
        enabled: envCfg.pan.configured,
        apiKeyMasked: maskApiKey(envCfg.pan.apiKey),
        hasApiSecret: Boolean(envCfg.pan.apiSecret),
        source: envCfg.pan.configured ? 'worker_env' : 'unconfigured',
        updatedAtIso: '',
        updatedByEmail: '',
      },
      bank: {
        ...envCfg.bank,
        enabled: envCfg.bank.configured,
        apiKeyMasked: maskApiKey(envCfg.bank.apiKey),
        hasApiSecret: Boolean(envCfg.bank.apiSecret),
        source: envCfg.bank.configured ? 'worker_env' : 'unconfigured',
        updatedAtIso: '',
        updatedByEmail: '',
      },
    };
  }

  const [panDoc, bankDoc] = await Promise.all([
    firestore.getDoc('server_kyc_provider_secrets', 'pan').catch(() => null),
    firestore.getDoc('server_kyc_provider_secrets', 'bank').catch(() => null),
  ]);

  const resolveSlot = async (kind, slotDoc, envSlot, supportedList) => {
    if (slotDoc && slotDoc.provider) {
      const enabled = slotDoc.enabled !== false;
      const provider = supportedList.includes(String(slotDoc.provider).toLowerCase())
        ? String(slotDoc.provider).toLowerCase()
        : 'manual_review_only';
      const apiBaseUrl = String(slotDoc.apiBaseUrl || '').trim();
      const apiKey = slotDoc.apiKeyEnc ? await decryptKycSecret(slotDoc.apiKeyEnc, env) : '';
      const apiSecret = slotDoc.apiSecretEnc ? await decryptKycSecret(slotDoc.apiSecretEnc, env) : '';

      const missingKeys = [];
      if (provider === 'manual_review_only') missingKeys.push(`${kind.toUpperCase()}_PROVIDER`);
      if (!apiKey) missingKeys.push(`${kind.toUpperCase()}_API_KEY`);
      if (provider !== 'surepass' && provider !== 'manual_review_only' && !apiSecret) {
        missingKeys.push(`${kind.toUpperCase()}_API_SECRET`);
      }
      if (provider === 'custom_http' && !apiBaseUrl) {
        missingKeys.push(`${kind.toUpperCase()}_API_BASE_URL`);
      }

      const configured = enabled && provider !== 'manual_review_only' && missingKeys.length === 0;
      return {
        configured,
        enabled,
        provider,
        apiKey,
        apiSecret,
        apiBaseUrl,
        apiKeyMasked: String(slotDoc.apiKeyMasked || maskApiKey(apiKey)),
        hasApiSecret: Boolean(apiSecret),
        missingKeys: enabled ? missingKeys : ['DISABLED_BY_ADMIN'],
        mode: configured ? 'PROVIDER_API' : 'MANUAL_REVIEW',
        source: 'admin_panel',
        updatedAtIso: String(slotDoc.updatedAtIso || ''),
        updatedByEmail: String(slotDoc.updatedByEmail || ''),
      };
    }

    return {
      ...envSlot,
      enabled: envSlot.configured,
      apiKeyMasked: maskApiKey(envSlot.apiKey),
      hasApiSecret: Boolean(envSlot.apiSecret),
      source: envSlot.configured ? 'worker_env' : 'unconfigured',
      updatedAtIso: '',
      updatedByEmail: '',
    };
  };

  const [pan, bank] = await Promise.all([
    resolveSlot('pan', panDoc, envCfg.pan, SUPPORTED_PAN_PROVIDERS),
    resolveSlot('bank', bankDoc, envCfg.bank, SUPPORTED_BANK_PROVIDERS),
  ]);

  return {
    pan,
    bank,
    timeoutMs: envCfg.timeoutMs,
  };
}

export async function loadCandidateFinancePolicy(firestore) {
  const docData = await firestore.getDoc('system_config', 'candidate_finance_policy').catch(() => null);
  const minInr = Math.max(
    CANDIDATE_MINIMUM_WITHDRAWAL_INR,
    Math.round(Number(docData?.minimumWithdrawalInr || CANDIDATE_MINIMUM_WITHDRAWAL_INR))
  );
  const rawTds =
    docData?.tdsRatePercent !== undefined ? Number(docData.tdsRatePercent) : DEFAULT_CANDIDATE_TDS_RATE_PERCENT;
  const tdsRatePercent = Number.isFinite(rawTds) ? Math.max(0, Math.min(30, Number(rawTds.toFixed(2)))) : DEFAULT_CANDIDATE_TDS_RATE_PERCENT;

  return {
    minimumWithdrawalInr: minInr,
    minimumWithdrawalPaise: minInr * 100,
    tdsRatePercent,
    requireVerifiedPanForWithdrawal:
      docData?.requireVerifiedPanForWithdrawal !== undefined
        ? Boolean(docData.requireVerifiedPanForWithdrawal)
        : true,
    requirePanNameMatchForBank:
      docData?.requirePanNameMatchForBank !== undefined
        ? Boolean(docData.requirePanNameMatchForBank)
        : true,
    requireVerifiedBankForWithdrawal: true, // Always required by Stage 6 contract
    defaultPayoutMode: ['IMPS', 'NEFT', 'RTGS', 'UPI'].includes(String(docData?.defaultPayoutMode || ''))
      ? String(docData.defaultPayoutMode)
      : 'IMPS',
    updatedAtIso: String(docData?.updatedAtIso || ''),
    updatedByEmail: String(docData?.updatedByEmail || ''),
  };
}

function sanitizePanDocForClient(docData, fallbackPayout = null) {
  if (!docData) {
    if (fallbackPayout && (fallbackPayout.panMasked || fallbackPayout.panNumber)) {
      return {
        status: 'NotSubmitted',
        verificationMode: 'MANUAL_REVIEW',
        panMasked: fallbackPayout.panMasked || maskPan(fallbackPayout.panNumber),
        holderName: '',
        submittedAtIso: '',
        reviewedAtIso: '',
        rejectionReason: '',
        canResubmit: true,
        legacySelfDeclaredOnly: true,
      };
    }
    return {
      status: 'NotSubmitted',
      verificationMode: 'MANUAL_REVIEW',
      panMasked: '',
      holderName: '',
      submittedAtIso: '',
      reviewedAtIso: '',
      rejectionReason: '',
      canResubmit: true,
    };
  }
  const status = KYC_STATUSES.includes(docData.status) ? docData.status : 'NotSubmitted';
  return {
    candidateUid: docData.candidateUid || '',
    status,
    verificationMode: docData.verificationMode || 'MANUAL_REVIEW',
    provider: docData.provider || 'manual_review_only',
    panMasked: docData.panMasked || '',
    holderName: docData.holderName || '',
    registeredNameAtProvider: docData.registeredNameAtProvider || '',
    submittedAtIso: docData.submittedAtIso || '',
    reviewedAtIso: docData.reviewedAtIso || '',
    verifiedAtIso: docData.verifiedAtIso || '',
    rejectionReason: docData.rejectionReason || '',
    canResubmit: CANDIDATE_RESUBMITTABLE_KYC_STATUSES.includes(status),
    historyCount: Array.isArray(docData.history) ? docData.history.length : 0,
  };
}

function sanitizeBankDocForClient(docData, fallbackPayout = null) {
  if (!docData) {
    if (fallbackPayout && fallbackPayout.bankReady) {
      return {
        status: 'NotSubmitted',
        verificationMode: 'MANUAL_REVIEW',
        accountHolderName: fallbackPayout.accountHolderName || '',
        bankName: fallbackPayout.bankName || '',
        branchName: '',
        maskedAccountNumber: fallbackPayout.maskedAccountNumber || maskBankAccount(fallbackPayout.accountNumber),
        ifscCode: fallbackPayout.ifscCode || '',
        accountType: fallbackPayout.accountType || 'Savings',
        submittedAtIso: '',
        reviewedAtIso: '',
        rejectionReason: '',
        canResubmit: true,
        legacySelfDeclaredOnly: true,
      };
    }
    return {
      status: 'NotSubmitted',
      verificationMode: 'MANUAL_REVIEW',
      accountHolderName: '',
      bankName: '',
      branchName: '',
      maskedAccountNumber: '',
      ifscCode: '',
      accountType: 'Savings',
      submittedAtIso: '',
      reviewedAtIso: '',
      rejectionReason: '',
      canResubmit: true,
    };
  }
  const status = KYC_STATUSES.includes(docData.status) ? docData.status : 'NotSubmitted';
  return {
    candidateUid: docData.candidateUid || '',
    status,
    verificationMode: docData.verificationMode || 'MANUAL_REVIEW',
    provider: docData.provider || 'manual_review_only',
    accountHolderName: docData.accountHolderName || '',
    bankName: docData.bankName || '',
    branchName: docData.branchName || '',
    maskedAccountNumber: docData.maskedAccountNumber || '',
    ifscCode: docData.ifscCode || '',
    accountType: docData.accountType || 'Savings',
    beneficiaryNameAtBank: docData.beneficiaryNameAtBank || '',
    linkedPanMasked: docData.linkedPanMasked || '',
    linkedPanHolderName: docData.linkedPanHolderName || '',
    panNameMatched: docData.panNameMatched !== undefined ? Boolean(docData.panNameMatched) : null,
    panNameMatchScore: docData.panNameMatchScore !== undefined ? Number(docData.panNameMatchScore) : null,
    submittedAtIso: docData.submittedAtIso || '',
    reviewedAtIso: docData.reviewedAtIso || '',
    verifiedAtIso: docData.verifiedAtIso || '',
    rejectionReason: docData.rejectionReason || '',
    canResubmit: CANDIDATE_RESUBMITTABLE_KYC_STATUSES.includes(status),
    historyCount: Array.isArray(docData.history) ? docData.history.length : 0,
  };
}

export function evaluateWithdrawalEligibility({
  candidateProfile,
  panVerification,
  bankVerification,
  walletAccount,
  hasActiveLock,
  activeWithdrawals = [],
  policy,
  requestedAmountPaise = null,
}) {
  const reasons = [];
  const lifecycle = String(
    candidateProfile?.accountStatus || candidateProfile?.lifecycleState || candidateProfile?.status || 'Active'
  ).toLowerCase();
  const candidateEligible = !DISQUALIFIED_CANDIDATE_STATES.some((s) => lifecycle.includes(s));
  if (!candidateEligible) {
    reasons.push('Your candidate account status is not currently eligible for withdrawals.');
  }

  const panStatus = String(panVerification?.status || 'NotSubmitted');
  const panOk = !policy.requireVerifiedPanForWithdrawal || panStatus === 'Verified';
  if (!panOk) {
    reasons.push(`Verified PAN is required before withdrawal (current status: ${panStatus}).`);
  }

  const bankStatus = String(bankVerification?.status || 'NotSubmitted');
  const bankOk = bankStatus === 'Verified';
  if (!bankOk) {
    reasons.push(`Verified bank account is required before withdrawal (current status: ${bankStatus}).`);
  }

  const availableBalancePaise =
    walletAccount?.availableBalancePaise !== undefined
      ? Math.round(Number(walletAccount.availableBalancePaise || 0))
      : Math.round(Number(walletAccount?.availableBalanceInr || 0) * 100);
  const minPaise = Math.max(CANDIDATE_MINIMUM_WITHDRAWAL_PAISE, Number(policy?.minimumWithdrawalPaise || CANDIDATE_MINIMUM_WITHDRAWAL_PAISE));

  const balanceMeetsMin = availableBalancePaise >= minPaise;
  if (!balanceMeetsMin) {
    reasons.push(
      `Minimum withdrawable balance of ₹${paiseToInr(minPaise).toLocaleString('en-IN')} is required (available: ₹${paiseToInr(availableBalancePaise).toLocaleString('en-IN')}).`
    );
  }

  const hasConflict = Boolean(hasActiveLock) || activeWithdrawals.length > 0;
  if (hasConflict) {
    reasons.push('You already have an active withdrawal request or payout lock in progress.');
  }

  if (requestedAmountPaise !== null) {
    if (!Number.isFinite(requestedAmountPaise) || requestedAmountPaise < minPaise) {
      reasons.push(`Minimum withdrawal request amount is ₹${paiseToInr(minPaise).toLocaleString('en-IN')}.`);
    } else if (requestedAmountPaise > availableBalancePaise) {
      reasons.push('Requested withdrawal amount exceeds your available wallet balance.');
    }
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    checks: {
      candidateEligible,
      panRequired: Boolean(policy.requireVerifiedPanForWithdrawal),
      panStatus,
      panVerified: panStatus === 'Verified',
      bankStatus,
      bankVerified: bankStatus === 'Verified',
      availableBalancePaise,
      availableBalanceInr: paiseToInr(availableBalancePaise),
      minimumWithdrawalInr: paiseToInr(minPaise),
      balanceMeetsMinimum: balanceMeetsMin,
      noActiveLock: !hasConflict,
    },
  };
}

function paginateItems(items, pageRaw, pageSizeRaw, maxPageSize = 100) {
  const page = Math.max(1, Math.floor(Number(pageRaw || 1)) || 1);
  const pageSize = Math.max(1, Math.min(maxPageSize, Math.floor(Number(pageSizeRaw || 25)) || 25));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: { page: safePage, pageSize, total, totalPages },
  };
}

// ---------------------------------------------------------------------------
// Shared Atomic Payout Completion / Failure Applicator (Used by Webhook + Reconcile)
// ---------------------------------------------------------------------------
async function applyVerifiedPayoutOutcome({
  firestore,
  env,
  deps,
  now,
  withdrawalDoc,
  outcomeStatus, // 'Paid' | 'Failed'
  utr = '',
  failureReason = '',
  providerPayoutId = '',
  providerStatus = '',
  source = 'payout_webhook',
  actorUid = 'system',
  actorRole = 'system',
}) {
  const wdId = withdrawalDoc.id || withdrawalDoc.withdrawalId;
  const candidateUid = withdrawalDoc.candidateUid;
  const amountPaise = Math.round(
    Number(withdrawalDoc.amountPaise || Math.round(Number(withdrawalDoc.amountInr || 0) * 100))
  );
  const amountInr = paiseToInr(amountPaise);
  const currentStatus = String(withdrawalDoc.status || '');

  if (currentStatus === 'Paid' || currentStatus === 'Rejected') {
    return { ok: true, idempotent: true, status: currentStatus };
  }

  const candidateProfile = await firestore.getDoc('candidates', candidateUid).catch(() => null);
  const candidateEmail = candidateProfile?.email || '';
  const candidateName = withdrawalDoc.candidateName || candidateProfile?.fullName || 'Candidate';
  const candidateLang = candidateProfile?.preferredLanguage === 'hi' ? 'hi' : 'en';

  if (outcomeStatus === 'Paid') {
    const wallet = await firestore.getDoc('wallet_accounts', candidateUid);
    if (!wallet) {
      return { ok: false, httpStatus: 409, code: 'WALLET_NOT_FOUND', message: 'Candidate wallet missing.' };
    }
    const avail = Math.round(Number(wallet.availableBalancePaise || 0));
    const onHold = Math.round(Number(wallet.onHoldBalancePaise || 0));
    const paid = Math.round(Number(wallet.paidAmountPaise || 0));
    const nextHold = Math.max(0, onHold - amountPaise);
    const nextPaid = paid + amountPaise;
    const cleanRef = sanitizeText(utr || providerPayoutId || `PAYOUT-${wdId.slice(0, 10)}`, 80);

    await firestore.patchDoc(
      'wallet_accounts',
      candidateUid,
      {
        onHoldBalancePaise: nextHold,
        onHoldBalanceInr: paiseToInr(nextHold),
        paidAmountPaise: nextPaid,
        paidAmountInr: paiseToInr(nextPaid),
        updatedAtIso: now.toISOString(),
      },
      wallet._updateTime ? { updateTime: wallet._updateTime } : undefined
    );

    await firestore.patchDoc(
      'withdrawal_requests',
      wdId,
      {
        status: 'Paid',
        paymentReference: cleanRef,
        providerPayoutId: sanitizeText(providerPayoutId || withdrawalDoc.providerPayoutId || '', 80),
        providerStatus: sanitizeText(providerStatus || 'processed', 40),
        payoutOutcomeUncertain: false,
        payoutConfirmedSource: source,
        paidAtIso: now.toISOString(),
        updatedAtIso: now.toISOString(),
      },
      withdrawalDoc._updateTime ? { updateTime: withdrawalDoc._updateTime } : undefined
    );

    await firestore.deleteDoc('withdrawal_locks', candidateUid).catch(() => {});

    const txId = `payout_paid_${wdId}`;
    await firestore.setDoc('wallet_transactions', txId, {
      transactionId: `TX-${wdId.slice(0, 10).toUpperCase()}-PAID`,
      candidateUid,
      candidateName,
      withdrawalId: wdId,
      type: 'Withdrawal Paid',
      amountPaise: -amountPaise,
      amountInr: -amountInr,
      balanceAfterPaise: avail,
      status: 'Paid',
      reference: cleanRef,
      remarks: `Verified payout completed via ${source} (Ref: ${cleanRef}).`,
      actorUid,
      createdAtIso: now.toISOString(),
    });

    await writeFinanceAuditLog(firestore, {
      action: 'CANDIDATE_PAYOUT_PAID',
      actorUid,
      actorRole,
      candidateUid,
      targetCollection: 'withdrawal_requests',
      targetId: wdId,
      summary: `Withdrawal ${wdId} (${formatInrLabel(amountPaise)}) marked Paid via ${source}. Ref: ${cleanRef}.`,
      metadata: { withdrawalId: wdId, amountPaise, source, providerPayoutId, paymentReference: cleanRef },
      now,
    });

    await safeSendFinanceEmail({
      env,
      firestore,
      deps,
      now,
      templateKey: 'payout_completed',
      to: candidateEmail,
      language: candidateLang,
      variables: {
        candidateName,
        withdrawalRef: wdId,
        amountLabel: formatInrLabel(amountPaise),
        paymentReference: cleanRef,
      },
      idempotencyKey: `payout_paid_${wdId}`,
      workflowRef: wdId,
      actorUid,
      actorRole,
    });

    return { ok: true, status: 'Paid', paymentReference: cleanRef };
  }

  if (outcomeStatus === 'Failed') {
    const cleanReason = sanitizeText(failureReason || 'Bank payout failed at provider.', 260);
    await firestore.patchDoc(
      'withdrawal_requests',
      wdId,
      {
        status: 'Failed',
        payoutFailureReason: cleanReason,
        providerPayoutId: sanitizeText(providerPayoutId || withdrawalDoc.providerPayoutId || '', 80),
        providerStatus: sanitizeText(providerStatus || 'failed', 40),
        payoutOutcomeUncertain: false,
        retryAllowed: true,
        failedAtIso: now.toISOString(),
        updatedAtIso: now.toISOString(),
      },
      withdrawalDoc._updateTime ? { updateTime: withdrawalDoc._updateTime } : undefined
    );

    const recId = makeId('crec');
    await firestore.setDoc('candidate_payout_reconciliations', recId, {
      reconciliationId: recId,
      withdrawalId: wdId,
      candidateUid,
      provider: withdrawalDoc.payoutProvider || 'unknown',
      providerPayoutId: sanitizeText(providerPayoutId || withdrawalDoc.providerPayoutId || '', 80),
      issueType: 'PAYOUT_FAILED',
      severity: 'HIGH',
      status: 'Open',
      details: cleanReason,
      amountPaise,
      source,
      createdAtIso: now.toISOString(),
    });

    await writeFinanceAuditLog(firestore, {
      action: 'CANDIDATE_PAYOUT_FAILED',
      actorUid,
      actorRole,
      candidateUid,
      targetCollection: 'withdrawal_requests',
      targetId: wdId,
      summary: `Withdrawal ${wdId} payout failed via ${source}: ${cleanReason}`,
      metadata: { withdrawalId: wdId, amountPaise, source, providerPayoutId },
      now,
    });

    await safeSendFinanceEmail({
      env,
      firestore,
      deps,
      now,
      templateKey: 'payout_failed',
      to: candidateEmail,
      language: candidateLang,
      variables: {
        candidateName,
        withdrawalRef: wdId,
        amountLabel: formatInrLabel(amountPaise),
        reason: cleanReason,
      },
      idempotencyKey: `payout_failed_${wdId}_${withdrawalDoc.payoutAttemptCount || 1}`,
      workflowRef: wdId,
      actorUid,
      actorRole,
    });

    return { ok: true, status: 'Failed', failureReason: cleanReason };
  }

  return { ok: true, status: currentStatus };
}

// ---------------------------------------------------------------------------
// Public Cryptographically Verified Payout Webhook Receiver
// ---------------------------------------------------------------------------
export async function handleCandidatePayoutWebhookRequest({
  provider,
  request,
  env,
  firestore,
  deps = {},
  now = new Date(),
  jsonResponse,
}) {
  if (!firestore?.configured) {
    return jsonResponse(
      { ok: false, status: 'FIRESTORE_NOT_CONFIGURED', message: 'Firestore backend is not configured.' },
      503,
      request,
      env
    );
  }

  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse({ ok: false, status: 'INVALID_BODY', message: 'Unable to read webhook body.' }, 400, request, env);
  }
  if (!rawBody || rawBody.length > 65536) {
    return jsonResponse({ ok: false, status: 'INVALID_BODY', message: 'Invalid webhook payload size.' }, 400, request, env);
  }

  const sigCheck = await verifyCandidatePayoutWebhookSignature({
    provider,
    rawBody,
    headers: request.headers,
    env,
    now,
  });
  if (!sigCheck.ok) {
    return jsonResponse(
      { ok: false, status: sigCheck.code, message: sigCheck.message },
      sigCheck.httpStatus || 401,
      request,
      env
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, status: 'INVALID_JSON', message: 'Malformed webhook JSON.' }, 400, request, env);
  }

  const event = parseCandidatePayoutWebhookEvent(sigCheck.provider, payload);
  const eventHash = await sha256Hex(`${sigCheck.provider}|${event.eventId}|${event.providerPayoutId}|${event.providerStatus}`);
  const eventDocId = `pwh_${sigCheck.provider}_${eventHash.slice(0, 32)}`;

  // Atomic webhook deduplication (blocks replay attacks)
  try {
    await firestore.setDoc(
      'candidate_payout_webhook_events',
      eventDocId,
      {
        eventDocId,
        provider: sigCheck.provider,
        eventId: sanitizeText(event.eventId, 120),
        eventType: sanitizeText(event.eventType, 80),
        providerPayoutId: sanitizeText(event.providerPayoutId, 120),
        withdrawalId: sanitizeText(event.withdrawalId, 120),
        canonicalStatus: event.canonicalStatus,
        signatureVerified: true,
        receivedAtIso: now.toISOString(),
      },
      { exists: false }
    );
  } catch (err) {
    if (err?.status === 409 || String(err?.message || '').includes('ALREADY_EXISTS')) {
      return jsonResponse(
        { ok: true, duplicate: true, status: 'ALREADY_PROCESSED', eventDocId },
        200,
        request,
        env
      );
    }
    throw err;
  }

  // Locate authoritative withdrawal document
  let withdrawalDoc = null;
  if (event.withdrawalId) {
    withdrawalDoc = await firestore.getDoc('withdrawal_requests', event.withdrawalId).catch(() => null);
  }
  if (!withdrawalDoc && event.providerPayoutId) {
    const matches = await firestore
      .queryCollection('withdrawal_requests', {
        filters: [{ field: 'providerPayoutId', op: 'EQUAL', value: event.providerPayoutId }],
        limit: 1,
      })
      .catch(() => []);
    withdrawalDoc = matches[0] || null;
  }
  if (!withdrawalDoc && event.idempotencyKey) {
    const matches = await firestore
      .queryCollection('withdrawal_requests', {
        filters: [{ field: 'payoutIdempotencyKey', op: 'EQUAL', value: event.idempotencyKey }],
        limit: 1,
      })
      .catch(() => []);
    withdrawalDoc = matches[0] || null;
  }

  if (!withdrawalDoc) {
    const recId = makeId('crec');
    await firestore.setDoc('candidate_payout_reconciliations', recId, {
      reconciliationId: recId,
      withdrawalId: event.withdrawalId || '',
      candidateUid: '',
      provider: sigCheck.provider,
      providerPayoutId: event.providerPayoutId,
      issueType: 'UNKNOWN_WITHDRAWAL_WEBHOOK',
      severity: 'HIGH',
      status: 'Open',
      details: `Received verified payout webhook for unknown withdrawal (${event.providerPayoutId || event.withdrawalId}).`,
      amountPaise: event.amountPaise || 0,
      source: 'payout_webhook',
      createdAtIso: now.toISOString(),
    });
    return jsonResponse({ ok: true, status: 'RECONCILIATION_LOGGED', reconciliationId: recId }, 200, request, env);
  }

  const expectedPaise = Math.round(
    Number(withdrawalDoc.amountPaise || Math.round(Number(withdrawalDoc.amountInr || 0) * 100))
  );
  if (event.amountPaise !== null && event.amountPaise !== expectedPaise) {
    const recId = makeId('crec');
    await firestore.setDoc('candidate_payout_reconciliations', recId, {
      reconciliationId: recId,
      withdrawalId: withdrawalDoc.id,
      candidateUid: withdrawalDoc.candidateUid || '',
      provider: sigCheck.provider,
      providerPayoutId: event.providerPayoutId,
      issueType: 'AMOUNT_MISMATCH',
      severity: 'CRITICAL',
      status: 'Open',
      details: `Webhook amount (${event.amountPaise} paise) did not match withdrawal (${expectedPaise} paise). Settlement blocked.`,
      amountPaise: event.amountPaise,
      expectedAmountPaise: expectedPaise,
      source: 'payout_webhook',
      createdAtIso: now.toISOString(),
    });
    return jsonResponse(
      { ok: true, status: 'AMOUNT_MISMATCH_BLOCKED', reconciliationId: recId },
      200,
      request,
      env
    );
  }

  if (event.canonicalStatus === 'Paid' || event.canonicalStatus === 'Failed') {
    const applied = await applyVerifiedPayoutOutcome({
      firestore,
      env,
      deps,
      now,
      withdrawalDoc,
      outcomeStatus: event.canonicalStatus,
      utr: event.utr,
      failureReason: event.failureReason,
      providerPayoutId: event.providerPayoutId,
      providerStatus: event.providerStatus,
      source: `webhook:${sigCheck.provider}`,
    });
    return jsonResponse({ ok: true, ...applied, eventDocId }, 200, request, env);
  }

  return jsonResponse({ ok: true, status: 'ACKNOWLEDGED', canonicalStatus: event.canonicalStatus, eventDocId }, 200, request, env);
}

// ---------------------------------------------------------------------------
// Main Authenticated Stage 6 Route Handler
// ---------------------------------------------------------------------------
export async function handleStage6CandidateFinanceRoutes({
  method,
  pathname,
  url,
  request,
  env,
  caller,
  firestore,
  deps = {},
  now = new Date(),
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!firestore?.configured) {
    return jsonResponse(
      { ok: false, status: 'FIRESTORE_NOT_CONFIGURED', message: 'Firestore backend is not configured.' },
      503,
      request,
      env
    );
  }

  const actor = await resolveCandidateFinanceActor(caller, firestore);

  // =========================================================================
  // PART A: CANDIDATE SELF-SERVICE FINANCE & KYC ROUTES (`/api/candidate-finance/*`)
  // =========================================================================
  if (pathname.startsWith('/api/candidate-finance')) {
    if (!actor.isCandidate && !actor.isSuperAdmin) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Candidate authentication is required for this endpoint.' },
        403,
        request,
        env
      );
    }

    // 1. GET /api/candidate-finance/summary
    if (method === 'GET' && pathname === '/api/candidate-finance/summary') {
      const uid = caller.uid;
      const [
        profile,
        payoutProfile,
        panDoc,
        bankDoc,
        walletDoc,
        lockDoc,
        withdrawals,
        transactions,
        policy,
      ] = await Promise.all([
        firestore.getDoc('candidates', uid).catch(() => null),
        firestore.getDoc('candidate_payout_profiles', uid).catch(() => null),
        firestore.getDoc('candidate_pan_verifications', uid).catch(() => null),
        firestore.getDoc('candidate_bank_verifications', uid).catch(() => null),
        firestore.getDoc('wallet_accounts', uid).catch(() => null),
        firestore.getDoc('withdrawal_locks', uid).catch(() => null),
        firestore
          .queryCollection('withdrawal_requests', {
            filters: [{ field: 'candidateUid', op: 'EQUAL', value: uid }],
            limit: 100,
          })
          .catch(() => []),
        firestore
          .queryCollection('wallet_transactions', {
            filters: [{ field: 'candidateUid', op: 'EQUAL', value: uid }],
            limit: 100,
          })
          .catch(() => []),
        loadCandidateFinancePolicy(firestore),
      ]);

      const panSummary = sanitizePanDocForClient(panDoc, payoutProfile);
      const bankSummary = sanitizeBankDocForClient(bankDoc, payoutProfile);
      const activeWithdrawals = withdrawals.filter((w) =>
        ACTIVE_WITHDRAWAL_STATUSES.includes(String(w.status || ''))
      );
      const eligibility = evaluateWithdrawalEligibility({
        candidateProfile: profile,
        panVerification: panSummary,
        bankVerification: bankSummary,
        walletAccount: walletDoc,
        hasActiveLock: Boolean(lockDoc),
        activeWithdrawals,
        policy,
      });

      const kycCfg = await loadEffectiveKycProviderConfig(env, firestore);

      return jsonResponse(
        {
          ok: true,
          policy,
          providerModes: {
            panVerificationMode: kycCfg.pan.mode,
            bankVerificationMode: kycCfg.bank.mode,
          },
          pan: panSummary,
          bank: bankSummary,
          eligibility,
          wallet: {
            availableBalanceInr: walletDoc
              ? walletDoc.availableBalanceInr !== undefined
                ? Number(walletDoc.availableBalanceInr)
                : paiseToInr(walletDoc.availableBalancePaise)
              : 0,
            onHoldBalanceInr: walletDoc
              ? walletDoc.onHoldBalanceInr !== undefined
                ? Number(walletDoc.onHoldBalanceInr)
                : paiseToInr(walletDoc.onHoldBalancePaise)
              : 0,
            totalEarningsInr: walletDoc
              ? walletDoc.totalEarningsInr !== undefined
                ? Number(walletDoc.totalEarningsInr)
                : paiseToInr(walletDoc.totalEarningsPaise)
              : 0,
            pendingEarningsInr: walletDoc
              ? walletDoc.pendingAmountInr !== undefined
                ? Number(walletDoc.pendingAmountInr)
                : paiseToInr(walletDoc.pendingAmountPaise)
              : 0,
            paidAmountInr: walletDoc
              ? walletDoc.paidAmountInr !== undefined
                ? Number(walletDoc.paidAmountInr)
                : paiseToInr(walletDoc.paidAmountPaise)
              : 0,
          },
          withdrawals: withdrawals
            .map((w) => {
              const gross = w.grossAmountInr !== undefined
                ? Number(w.grossAmountInr)
                : w.amountInr !== undefined
                  ? Number(w.amountInr)
                  : paiseToInr(w.amountPaise);
              const tdsRate = w.tdsRatePercent !== undefined ? Number(w.tdsRatePercent) : policy.tdsRatePercent;
              const tdsAmt = w.tdsAmountInr !== undefined ? Number(w.tdsAmountInr) : Number(((gross * tdsRate) / 100).toFixed(2));
              const netAmt = w.netPayableInr !== undefined ? Number(w.netPayableInr) : Number((gross - tdsAmt).toFixed(2));
              return {
                id: w.id,
                amountInr: w.amountInr !== undefined ? Number(w.amountInr) : paiseToInr(w.amountPaise),
                grossAmountInr: gross,
                tdsRatePercent: tdsRate,
                tdsAmountInr: tdsAmt,
                netPayableInr: netAmt,
                bankName: w.bankName || '',
                maskedAccountNumber: w.maskedAccountNumber || '',
                ifscCode: w.ifscCode || '',
                status: w.status || 'Requested',
                remarks: w.remarks || '',
                rejectionReason: w.rejectionReason || '',
                payoutFailureReason: w.payoutFailureReason || '',
                paymentReference: w.paymentReference || '',
                requestedAtIso: w.requestedAtIso || w.createdAtIso || '',
                paidAtIso: w.paidAtIso || '',
              };
            })
            .sort((a, b) => String(b.requestedAtIso).localeCompare(String(a.requestedAtIso))),
          transactions: transactions
            .map((t) => ({
              id: t.transactionId || t.id,
              type: t.type || 'Transaction',
              amountInr: t.amountInr !== undefined ? Number(t.amountInr) : paiseToInr(t.amountPaise),
              status: t.status || 'POSTED',
              reference: t.reference || t.paymentReference || t.remarks || '—',
              createdAtIso: t.createdAtIso || '',
            }))
            .sort((a, b) => String(b.createdAtIso).localeCompare(String(a.createdAtIso))),
        },
        200,
        request,
        env
      );
    }

    // 2. POST /api/candidate-finance/pan — Submit / Resubmit PAN
    if (method === 'POST' && pathname === '/api/candidate-finance/pan') {
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const uid = caller.uid;
      const existingPan = await firestore.getDoc('candidate_pan_verifications', uid).catch(() => null);
      if (existingPan && !CANDIDATE_RESUBMITTABLE_KYC_STATUSES.includes(existingPan.status)) {
        return jsonResponse(
          {
            ok: false,
            status: 'PAN_LOCKED_IN_STATUS',
            message: `PAN cannot be modified while status is "${existingPan.status}".`,
          },
          409,
          request,
          env
        );
      }

      const check = validatePanInputServer(parsed.body || {});
      if (!check.valid) {
        return jsonResponse({ ok: false, status: 'VALIDATION_ERROR', message: check.message }, 400, request, env);
      }

      const panHash = await computeSaltedKycHash('PAN', check.normalized.panNumber, env);
      const lockId = `pan_${panHash.slice(0, 40)}`;
      const existingLock = await firestore.getDoc('kyc_uniqueness_locks', lockId).catch(() => null);
      if (existingLock && existingLock.candidateUid && existingLock.candidateUid !== uid) {
        return jsonResponse(
          {
            ok: false,
            status: 'DUPLICATE_PAN_DETECTED',
            message: 'This PAN is already associated with another FutureZar account. Contact finance@thefuturezar.ai if you believe this is an error.',
          },
          409,
          request,
          env
        );
      }

      // Release prior uniqueness lock if resubmitting a different PAN
      if (existingPan?.panHashLockId && existingPan.panHashLockId !== lockId) {
        await firestore.deleteDoc('kyc_uniqueness_locks', existingPan.panHashLockId).catch(() => {});
      }

      if (!existingLock) {
        try {
          await firestore.setDoc(
            'kyc_uniqueness_locks',
            lockId,
            {
              lockId,
              kind: 'PAN',
              candidateUid: uid,
              createdAtIso: now.toISOString(),
            },
            { exists: false }
          );
        } catch (err) {
          if (err?.status === 409) {
            return jsonResponse(
              { ok: false, status: 'DUPLICATE_PAN_DETECTED', message: 'This PAN is already registered to another account.' },
              409,
              request,
              env
            );
          }
          throw err;
        }
      }

      const requestId = makeId('panreq');
      const effectiveKycCfg = await loadEffectiveKycProviderConfig(env, firestore);
      const providerRes = await verifyPanWithProvider({
        env,
        resolvedConfig: effectiveKycCfg,
        panNumber: check.normalized.panNumber,
        holderName: check.normalized.holderName,
        requestId,
        fetchImpl: deps.fetchImpl || fetch,
      });

      const nextStatus = providerRes.verified
        ? 'Verified'
        : providerRes.status === 'VerificationFailed'
          ? 'VerificationFailed'
          : 'UnderReview';

      const prevHistory = Array.isArray(existingPan?.history) ? existingPan.history : [];
      const historyEntry = {
        atIso: now.toISOString(),
        actorUid: uid,
        actorRole: 'candidate',
        status: nextStatus,
        mode: providerRes.mode,
        note: providerRes.verified
          ? 'Verified by configured PAN provider.'
          : providerRes.mode === 'MANUAL_REVIEW'
            ? 'Submitted for manual Finance review (no automated PAN provider configured).'
            : sanitizeText(providerRes.message, 180),
      };

      const candidateProfile = await firestore.getDoc('candidates', uid).catch(() => null);
      const candidateName = candidateProfile?.fullName || caller.name || 'Candidate';

      await firestore.setDoc('candidate_pan_verifications', uid, {
        candidateUid: uid,
        candidateName,
        candidateEmail: caller.email || candidateProfile?.email || '',
        panMasked: check.normalized.panMasked,
        holderName: check.normalized.holderName,
        panHashLockId: lockId,
        status: nextStatus,
        verificationMode: providerRes.mode,
        provider: providerRes.provider,
        providerRequestId: providerRes.providerRequestId || requestId,
        registeredNameAtProvider: providerRes.registeredName || '',
        rejectionReason: nextStatus === 'VerificationFailed' ? providerRes.message : '',
        consentAccepted: true,
        submittedAtIso: now.toISOString(),
        verifiedAtIso: nextStatus === 'Verified' ? now.toISOString() : '',
        reviewedAtIso: nextStatus === 'Verified' ? now.toISOString() : '',
        updatedAtIso: now.toISOString(),
        history: [...prevHistory.slice(-19), historyEntry],
      });

      // Keep restricted `candidate_payout_profiles/{uid}` synced (owner + Finance/Super Admin ONLY)
      await firestore.patchDoc('candidate_payout_profiles', uid, {
        candidateUid: uid,
        panNumber: check.normalized.panNumber,
        panMasked: check.normalized.panMasked,
        panHolderName: check.normalized.holderName,
        panConsentAccepted: true,
        panVerificationStatus: nextStatus,
        panUpdatedAtIso: now.toISOString(),
        updatedAtIso: now.toISOString(),
      });

      await writeFinanceAuditLog(firestore, {
        action: 'CANDIDATE_PAN_SUBMITTED',
        actorUid: uid,
        actorRole: 'candidate',
        actorEmail: caller.email || '',
        candidateUid: uid,
        targetCollection: 'candidate_pan_verifications',
        targetId: uid,
        summary: `Candidate submitted PAN (${check.normalized.panMasked}); status=${nextStatus}, mode=${providerRes.mode}.`,
        metadata: { panMasked: check.normalized.panMasked, status: nextStatus, mode: providerRes.mode },
        now,
      });

      await safeSendFinanceEmail({
        env,
        firestore,
        deps,
        now,
        templateKey: 'pan_verification_updated',
        to: caller.email || candidateProfile?.email || '',
        language: candidateProfile?.preferredLanguage === 'hi' ? 'hi' : 'en',
        variables: {
          candidateName,
          panMasked: check.normalized.panMasked,
          kycStatus: nextStatus,
          remarks: providerRes.message,
        },
        idempotencyKey: `pan_submit_${uid}_${requestId}`,
        workflowRef: requestId,
        actorUid: uid,
        actorRole: 'candidate',
      });

      return jsonResponse(
        {
          ok: true,
          status: nextStatus,
          verificationMode: providerRes.mode,
          message: providerRes.message,
          pan: sanitizePanDocForClient({
            candidateUid: uid,
            panMasked: check.normalized.panMasked,
            holderName: check.normalized.holderName,
            status: nextStatus,
            verificationMode: providerRes.mode,
            provider: providerRes.provider,
            submittedAtIso: now.toISOString(),
            verifiedAtIso: nextStatus === 'Verified' ? now.toISOString() : '',
            rejectionReason: nextStatus === 'VerificationFailed' ? providerRes.message : '',
            history: [...prevHistory.slice(-19), historyEntry],
          }),
        },
        200,
        request,
        env
      );
    }

    // 3. POST /api/candidate-finance/bank — Submit / Resubmit Bank Account
    if (method === 'POST' && pathname === '/api/candidate-finance/bank') {
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const uid = caller.uid;
      const existingBank = await firestore.getDoc('candidate_bank_verifications', uid).catch(() => null);
      if (existingBank && !CANDIDATE_RESUBMITTABLE_KYC_STATUSES.includes(existingBank.status)) {
        return jsonResponse(
          {
            ok: false,
            status: 'BANK_LOCKED_IN_STATUS',
            message: `Bank details cannot be modified while status is "${existingBank.status}".`,
          },
          409,
          request,
          env
        );
      }

      const check = validateBankInputServer(parsed.body || {});
      if (!check.valid) {
        return jsonResponse({ ok: false, status: 'VALIDATION_ERROR', message: check.message }, 400, request, env);
      }

      const bankHash = await computeSaltedKycHash(
        'BANK',
        `${check.normalized.ifscCode}|${check.normalized.accountNumber}`,
        env
      );
      const lockId = `bank_${bankHash.slice(0, 40)}`;
      const existingLock = await firestore.getDoc('kyc_uniqueness_locks', lockId).catch(() => null);
      if (existingLock && existingLock.candidateUid && existingLock.candidateUid !== uid) {
        return jsonResponse(
          {
            ok: false,
            status: 'DUPLICATE_BANK_ACCOUNT_DETECTED',
            message: 'This bank account is already linked to another FutureZar candidate account.',
          },
          409,
          request,
          env
        );
      }

      if (existingBank?.bankHashLockId && existingBank.bankHashLockId !== lockId) {
        await firestore.deleteDoc('kyc_uniqueness_locks', existingBank.bankHashLockId).catch(() => {});
      }

      if (!existingLock) {
        try {
          await firestore.setDoc(
            'kyc_uniqueness_locks',
            lockId,
            {
              lockId,
              kind: 'BANK',
              candidateUid: uid,
              createdAtIso: now.toISOString(),
            },
            { exists: false }
          );
        } catch (err) {
          if (err?.status === 409) {
            return jsonResponse(
              { ok: false, status: 'DUPLICATE_BANK_ACCOUNT_DETECTED', message: 'This bank account is already linked to another account.' },
              409,
              request,
              env
            );
          }
          throw err;
        }
      }

      const [effectiveKycCfg, policy, panDoc, payoutProfileDoc] = await Promise.all([
        loadEffectiveKycProviderConfig(env, firestore),
        loadCandidateFinancePolicy(firestore),
        firestore.getDoc('candidate_pan_verifications', uid).catch(() => null),
        firestore.getDoc('candidate_payout_profiles', uid).catch(() => null),
      ]);

      // When automated Bank Verification API is enabled & PAN-name match is required,
      // require Verified PAN first so bank verification is strictly bound to PAN details.
      if (effectiveKycCfg.bank.configured && policy.requirePanNameMatchForBank && panDoc?.status !== 'Verified') {
        return jsonResponse(
          {
            ok: false,
            status: 'PAN_VERIFICATION_REQUIRED_FIRST',
            message: 'Please complete PAN verification first so your bank account can be verified against your verified PAN name and number.',
          },
          400,
          request,
          env
        );
      }

      const linkedPanHolderName = String(panDoc?.registeredNameAtProvider || panDoc?.holderName || '').trim();
      const linkedPanMasked = String(panDoc?.panMasked || '').trim();
      const linkedPanNumber = String(payoutProfileDoc?.panNumber || '').trim();

      const requestId = makeId('bnkreq');
      const providerRes = await verifyBankAccountWithProvider({
        env,
        resolvedConfig: effectiveKycCfg,
        accountHolderName: check.normalized.accountHolderName,
        accountNumber: check.normalized.accountNumber,
        ifscCode: check.normalized.ifscCode,
        panNumber: linkedPanNumber,
        panHolderName: linkedPanHolderName,
        requestId,
        fetchImpl: deps.fetchImpl || fetch,
      });

      // Cross-match bank account holder name (preferring bank-returned beneficiary name) with PAN holder name
      const bankNameForMatch = providerRes.beneficiaryNameAtBank || check.normalized.accountHolderName;
      const panNameCheck = linkedPanHolderName
        ? comparePanAndBankNames(linkedPanHolderName, bankNameForMatch)
        : null;

      let nextStatus = providerRes.verified
        ? 'Verified'
        : providerRes.status === 'VerificationFailed'
          ? 'VerificationFailed'
          : 'UnderReview';
      let effectiveMessage = providerRes.message;

      if (
        nextStatus === 'Verified' &&
        policy.requirePanNameMatchForBank &&
        panNameCheck &&
        !panNameCheck.matched
      ) {
        nextStatus = 'VerificationFailed';
        effectiveMessage = `Bank account holder name ("${bankNameForMatch}") does not match your verified PAN name ("${linkedPanHolderName}"). Please link a bank account in your own PAN name.`;
      }

      const prevHistory = Array.isArray(existingBank?.history) ? existingBank.history : [];
      const historyEntry = {
        atIso: now.toISOString(),
        actorUid: uid,
        actorRole: 'candidate',
        status: nextStatus,
        mode: providerRes.mode,
        note:
          nextStatus === 'Verified'
            ? `Verified by configured bank verification provider${panNameCheck ? ` (PAN name match ${panNameCheck.score}%)` : ''}.`
            : providerRes.mode === 'MANUAL_REVIEW'
              ? 'Submitted for manual Finance review (no automated penny-drop provider configured).'
              : sanitizeText(effectiveMessage, 180),
      };

      const candidateProfile = await firestore.getDoc('candidates', uid).catch(() => null);
      const candidateName = candidateProfile?.fullName || caller.name || 'Candidate';

      await firestore.setDoc('candidate_bank_verifications', uid, {
        candidateUid: uid,
        candidateName,
        candidateEmail: caller.email || candidateProfile?.email || '',
        accountHolderName: check.normalized.accountHolderName,
        bankName: providerRes.bankNameResolved || check.normalized.bankName,
        branchName: providerRes.branchNameResolved || check.normalized.branchName,
        maskedAccountNumber: check.normalized.maskedAccountNumber,
        ifscCode: check.normalized.ifscCode,
        accountType: check.normalized.accountType,
        bankHashLockId: lockId,
        status: nextStatus,
        verificationMode: providerRes.mode,
        provider: providerRes.provider,
        providerRequestId: providerRes.providerRequestId || requestId,
        beneficiaryNameAtBank: providerRes.beneficiaryNameAtBank || '',
        linkedPanMasked,
        linkedPanHolderName,
        panNameMatched: panNameCheck ? panNameCheck.matched : null,
        panNameMatchScore: panNameCheck ? panNameCheck.score : null,
        rejectionReason: nextStatus === 'VerificationFailed' ? effectiveMessage : '',
        consentAccepted: true,
        submittedAtIso: now.toISOString(),
        verifiedAtIso: nextStatus === 'Verified' ? now.toISOString() : '',
        reviewedAtIso: nextStatus === 'Verified' ? now.toISOString() : '',
        updatedAtIso: now.toISOString(),
        history: [...prevHistory.slice(-19), historyEntry],
      });

      // Keep restricted `candidate_payout_profiles/{uid}` synced (never exposed to general APIs)
      await firestore.patchDoc('candidate_payout_profiles', uid, {
        candidateUid: uid,
        accountHolderName: check.normalized.accountHolderName,
        bankName: providerRes.bankNameResolved || check.normalized.bankName,
        branchName: providerRes.branchNameResolved || check.normalized.branchName,
        accountNumber: check.normalized.accountNumber,
        maskedAccountNumber: check.normalized.maskedAccountNumber,
        ifscCode: check.normalized.ifscCode,
        accountType: check.normalized.accountType,
        bankConsentAccepted: true,
        bankReady: nextStatus === 'Verified',
        bankVerificationStatus: nextStatus,
        bankUpdatedAtIso: now.toISOString(),
        updatedAtIso: now.toISOString(),
      });

      await writeFinanceAuditLog(firestore, {
        action: 'CANDIDATE_BANK_SUBMITTED',
        actorUid: uid,
        actorRole: 'candidate',
        actorEmail: caller.email || '',
        candidateUid: uid,
        targetCollection: 'candidate_bank_verifications',
        targetId: uid,
        summary: `Candidate submitted bank account (${check.normalized.maskedAccountNumber} / ${check.normalized.ifscCode}); status=${nextStatus}, mode=${providerRes.mode}${panNameCheck ? `, panNameMatch=${panNameCheck.matched}` : ''}.`,
        metadata: {
          maskedAccountNumber: check.normalized.maskedAccountNumber,
          ifscCode: check.normalized.ifscCode,
          status: nextStatus,
          mode: providerRes.mode,
          panNameMatched: panNameCheck ? panNameCheck.matched : null,
        },
        now,
      });

      await safeSendFinanceEmail({
        env,
        firestore,
        deps,
        now,
        templateKey: 'bank_verification_updated',
        to: caller.email || candidateProfile?.email || '',
        language: candidateProfile?.preferredLanguage === 'hi' ? 'hi' : 'en',
        variables: {
          candidateName,
          maskedAccountNumber: check.normalized.maskedAccountNumber,
          kycStatus: nextStatus,
          remarks: effectiveMessage,
        },
        idempotencyKey: `bank_submit_${uid}_${requestId}`,
        workflowRef: requestId,
        actorUid: uid,
        actorRole: 'candidate',
      });

      return jsonResponse(
        {
          ok: true,
          status: nextStatus,
          verificationMode: providerRes.mode,
          message: effectiveMessage,
          bank: sanitizeBankDocForClient({
            candidateUid: uid,
            accountHolderName: check.normalized.accountHolderName,
            bankName: providerRes.bankNameResolved || check.normalized.bankName,
            branchName: providerRes.branchNameResolved || check.normalized.branchName,
            maskedAccountNumber: check.normalized.maskedAccountNumber,
            ifscCode: check.normalized.ifscCode,
            accountType: check.normalized.accountType,
            beneficiaryNameAtBank: providerRes.beneficiaryNameAtBank || '',
            linkedPanMasked,
            linkedPanHolderName,
            panNameMatched: panNameCheck ? panNameCheck.matched : null,
            panNameMatchScore: panNameCheck ? panNameCheck.score : null,
            status: nextStatus,
            verificationMode: providerRes.mode,
            provider: providerRes.provider,
            submittedAtIso: now.toISOString(),
            verifiedAtIso: nextStatus === 'Verified' ? now.toISOString() : '',
            rejectionReason: nextStatus === 'VerificationFailed' ? effectiveMessage : '',
            history: [...prevHistory.slice(-19), historyEntry],
          }),
        },
        200,
        request,
        env
      );
    }

    // 4. POST /api/candidate-finance/withdrawals — Server-Authoritative Withdrawal Request
    if (method === 'POST' && pathname === '/api/candidate-finance/withdrawals') {
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const uid = caller.uid;
      const amountInrRaw = Number(parsed.body?.amountInr);
      if (!Number.isFinite(amountInrRaw) || amountInrRaw <= 0) {
        return jsonResponse({ ok: false, status: 'INVALID_AMOUNT', message: 'Enter a valid withdrawal amount.' }, 400, request, env);
      }
      const amountPaise = Math.round(amountInrRaw * 100);
      const amountInr = paiseToInr(amountPaise);
      const remarks = sanitizeText(parsed.body?.remarks || '', 300);

      const [profile, panDoc, bankDoc, walletDoc, lockDoc, existingWithdrawals, policy] = await Promise.all([
        firestore.getDoc('candidates', uid).catch(() => null),
        firestore.getDoc('candidate_pan_verifications', uid).catch(() => null),
        firestore.getDoc('candidate_bank_verifications', uid).catch(() => null),
        firestore.getDoc('wallet_accounts', uid).catch(() => null),
        firestore.getDoc('withdrawal_locks', uid).catch(() => null),
        firestore
          .queryCollection('withdrawal_requests', {
            filters: [{ field: 'candidateUid', op: 'EQUAL', value: uid }],
            limit: 50,
          })
          .catch(() => []),
        loadCandidateFinancePolicy(firestore),
      ]);

      const activeWithdrawals = existingWithdrawals.filter((w) =>
        ACTIVE_WITHDRAWAL_STATUSES.includes(String(w.status || ''))
      );

      const eligibility = evaluateWithdrawalEligibility({
        candidateProfile: profile,
        panVerification: panDoc,
        bankVerification: bankDoc,
        walletAccount: walletDoc,
        hasActiveLock: Boolean(lockDoc),
        activeWithdrawals,
        policy,
        requestedAmountPaise: amountPaise,
      });

      if (!eligibility.eligible) {
        return jsonResponse(
          {
            ok: false,
            status: 'WITHDRAWAL_INELIGIBLE',
            message: eligibility.reasons[0],
            reasons: eligibility.reasons,
            checks: eligibility.checks,
          },
          400,
          request,
          env
        );
      }

      const withdrawalId = makeId('wd');
      // Atomic single-active-withdrawal lock via Firestore `exists: false` precondition
      try {
        await firestore.setDoc(
          'withdrawal_locks',
          uid,
          {
            candidateUid: uid,
            withdrawalId,
            amountInr,
            amountPaise,
            createdAtIso: now.toISOString(),
          },
          { exists: false }
        );
      } catch (err) {
        if (err?.status === 409 || String(err?.message || '').includes('ALREADY_EXISTS')) {
          return jsonResponse(
            {
              ok: false,
              status: 'CONCURRENT_WITHDRAWAL_BLOCKED',
              message: 'Another withdrawal request is already active for your account.',
            },
            409,
            request,
            env
          );
        }
        throw err;
      }

      const tdsRatePercent = Number(policy?.tdsRatePercent ?? DEFAULT_CANDIDATE_TDS_RATE_PERCENT);
      const tdsAmountPaise = Math.round((amountPaise * tdsRatePercent) / 100);
      const netPayablePaise = Math.max(0, amountPaise - tdsAmountPaise);
      const tdsAmountInr = paiseToInr(tdsAmountPaise);
      const netPayableInr = paiseToInr(netPayablePaise);

      const candidateName = profile?.fullName || caller.name || 'Candidate';
      try {
        await firestore.setDoc(
          'withdrawal_requests',
          withdrawalId,
          {
            withdrawalId,
            candidateUid: uid,
            candidateId: String(profile?.candidateId || uid.slice(0, 12)),
            candidateName,
            amountInr,
            amountPaise,
            grossAmountInr: amountInr,
            grossAmountPaise: amountPaise,
            tdsRatePercent,
            tdsAmountInr,
            tdsAmountPaise,
            netPayableInr,
            netPayablePaise,
            panMasked: panDoc?.panMasked || '',
            currency: 'INR',
            bankName: bankDoc.bankName || '',
            maskedAccountNumber: bankDoc.maskedAccountNumber || '',
            ifscCode: bankDoc.ifscCode || '',
            panVerifiedSnapshot: panDoc?.status === 'Verified',
            bankVerifiedSnapshot: bankDoc?.status === 'Verified',
            status: 'Requested',
            remarks,
            payoutAttemptCount: 0,
            payoutOutcomeUncertain: false,
            requestedAtIso: now.toISOString(),
            createdAtIso: now.toISOString(),
            updatedAtIso: now.toISOString(),
          },
          { exists: false }
        );
      } catch (err) {
        // Roll back lock if request write fails
        await firestore.deleteDoc('withdrawal_locks', uid).catch(() => {});
        throw err;
      }

      await writeFinanceAuditLog(firestore, {
        action: 'CANDIDATE_WITHDRAWAL_REQUESTED',
        actorUid: uid,
        actorRole: 'candidate',
        actorEmail: caller.email || '',
        candidateUid: uid,
        targetCollection: 'withdrawal_requests',
        targetId: withdrawalId,
        summary: `Candidate requested withdrawal ${withdrawalId} for ${formatInrLabel(amountPaise)} (TDS ${tdsRatePercent}% = ${formatInrLabel(tdsAmountPaise)}, Net = ${formatInrLabel(netPayablePaise)}).`,
        metadata: { withdrawalId, amountPaise, tdsRatePercent, tdsAmountPaise, netPayablePaise, bankName: bankDoc.bankName || '' },
        now,
      });

      await safeSendFinanceEmail({
        env,
        firestore,
        deps,
        now,
        templateKey: 'withdrawal_requested',
        to: caller.email || profile?.email || '',
        language: profile?.preferredLanguage === 'hi' ? 'hi' : 'en',
        variables: {
          candidateName,
          withdrawalRef: withdrawalId,
          amountLabel: `${formatInrLabel(amountPaise)} (Net after ${tdsRatePercent}% TDS: ${formatInrLabel(netPayablePaise)})`,
        },
        idempotencyKey: `wd_req_${withdrawalId}`,
        workflowRef: withdrawalId,
        actorUid: uid,
        actorRole: 'candidate',
      });

      return jsonResponse(
        {
          ok: true,
          withdrawalId,
          amountInr,
          grossAmountInr: amountInr,
          tdsRatePercent,
          tdsAmountInr,
          netPayableInr,
          status: 'Requested',
          message: `Withdrawal request submitted (Gross ₹${amountInr.toFixed(2)}, ${tdsRatePercent}% TDS ₹${tdsAmountInr.toFixed(2)}, Net Payable ₹${netPayableInr.toFixed(2)}).`,
        },
        201,
        request,
        env
      );
    }

    return null;
  }

  // =========================================================================
  // PART B: ADMIN / FINANCE COMMAND CENTER ROUTES (`/api/admin/candidate-finance/*`)
  // =========================================================================
  if (pathname.startsWith('/api/admin/candidate-finance')) {
    if (!actor.isSuperAdmin && !actor.isAdmin && !actor.isFinanceStaff) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Authorized Finance or Admin role is required.' },
        403,
        request,
        env
      );
    }

    // 1. GET /api/admin/candidate-finance/overview
    if (method === 'GET' && pathname === '/api/admin/candidate-finance/overview') {
      const [policy, panDocs, bankDocs, withdrawals, reconciliations] = await Promise.all([
        loadCandidateFinancePolicy(firestore),
        firestore.queryCollection('candidate_pan_verifications', { limit: 300 }).catch(() => []),
        firestore.queryCollection('candidate_bank_verifications', { limit: 300 }).catch(() => []),
        firestore.queryCollection('withdrawal_requests', { limit: 300 }).catch(() => []),
        firestore.queryCollection('candidate_payout_reconciliations', { limit: 150 }).catch(() => []),
      ]);

      const kycCfg = await loadEffectiveKycProviderConfig(env, firestore);
      const payoutCfg = getCandidatePayoutConfig(env);

      return jsonResponse(
        {
          ok: true,
          actorCapabilities: {
            effectiveRole: actor.effectiveRole,
            isSuperAdmin: actor.isSuperAdmin,
            canViewSensitiveKyc: actor.canViewSensitiveKyc,
            canApproveKyc: actor.canApproveKyc,
            canManagePayouts: actor.canManagePayouts,
          },
          policy,
          providers: {
            pan: {
              configured: kycCfg.pan.configured,
              enabled: kycCfg.pan.enabled,
              provider: kycCfg.pan.provider,
              mode: kycCfg.pan.mode,
              apiBaseUrl: kycCfg.pan.apiBaseUrl,
              apiKeyMasked: kycCfg.pan.apiKeyMasked,
              hasApiSecret: kycCfg.pan.hasApiSecret,
              source: kycCfg.pan.source,
              updatedAtIso: kycCfg.pan.updatedAtIso,
              updatedByEmail: kycCfg.pan.updatedByEmail,
              missingKeys: kycCfg.pan.missingKeys,
              supportedProviders: SUPPORTED_PAN_PROVIDERS,
            },
            bank: {
              configured: kycCfg.bank.configured,
              enabled: kycCfg.bank.enabled,
              provider: kycCfg.bank.provider,
              mode: kycCfg.bank.mode,
              apiBaseUrl: kycCfg.bank.apiBaseUrl,
              apiKeyMasked: kycCfg.bank.apiKeyMasked,
              hasApiSecret: kycCfg.bank.hasApiSecret,
              source: kycCfg.bank.source,
              updatedAtIso: kycCfg.bank.updatedAtIso,
              updatedByEmail: kycCfg.bank.updatedByEmail,
              missingKeys: kycCfg.bank.missingKeys,
              supportedProviders: SUPPORTED_BANK_PROVIDERS,
            },
            payout: {
              configured: payoutCfg.configured,
              webhookConfigured: payoutCfg.webhookConfigured,
              provider: payoutCfg.provider,
              mode: payoutCfg.mode,
              missingKeys: payoutCfg.missingKeys,
              missingWebhookKeys: payoutCfg.missingWebhookKeys,
            },
            payoutEvaluation: INDIAN_PAYOUT_PROVIDER_EVALUATION,
          },
          counts: {
            panPendingReview: panDocs.filter((p) => ['Pending', 'UnderReview', 'VerificationFailed'].includes(p.status)).length,
            panVerified: panDocs.filter((p) => p.status === 'Verified').length,
            bankPendingReview: bankDocs.filter((b) => ['Pending', 'UnderReview', 'VerificationFailed'].includes(b.status)).length,
            bankVerified: bankDocs.filter((b) => b.status === 'Verified').length,
            withdrawalsPending: withdrawals.filter((w) => ['Requested', 'Under Review'].includes(w.status)).length,
            withdrawalsApproved: withdrawals.filter((w) => ['Approved', 'Processing'].includes(w.status)).length,
            withdrawalsFailed: withdrawals.filter((w) => w.status === 'Failed').length,
            withdrawalsPaid: withdrawals.filter((w) => w.status === 'Paid').length,
            openReconciliations: reconciliations.filter((r) => r.status === 'Open').length,
          },
        },
        200,
        request,
        env
      );
    }

    // 2. PATCH /api/admin/candidate-finance/policy (Super Admin ONLY)
    if (method === 'PATCH' && pathname === '/api/admin/candidate-finance/policy') {
      if (!actor.isSuperAdmin) {
        return jsonResponse(
          { ok: false, status: 'FORBIDDEN', message: 'Only Super Admin can update candidate finance policy.' },
          403,
          request,
          env
        );
      }
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }
      const current = await loadCandidateFinancePolicy(firestore);
      const nextMinInr =
        parsed.body?.minimumWithdrawalInr !== undefined
          ? Math.max(CANDIDATE_MINIMUM_WITHDRAWAL_INR, Math.round(Number(parsed.body.minimumWithdrawalInr)))
          : current.minimumWithdrawalInr;
      const nextTdsRate =
        parsed.body?.tdsRatePercent !== undefined
          ? Math.max(0, Math.min(30, Number(Number(parsed.body.tdsRatePercent).toFixed(2))))
          : current.tdsRatePercent;
      const nextRequirePan =
        parsed.body?.requireVerifiedPanForWithdrawal !== undefined
          ? Boolean(parsed.body.requireVerifiedPanForWithdrawal)
          : current.requireVerifiedPanForWithdrawal;
      const nextRequirePanNameMatch =
        parsed.body?.requirePanNameMatchForBank !== undefined
          ? Boolean(parsed.body.requirePanNameMatchForBank)
          : current.requirePanNameMatchForBank;
      const nextMode = ['IMPS', 'NEFT', 'RTGS', 'UPI'].includes(String(parsed.body?.defaultPayoutMode || ''))
        ? String(parsed.body.defaultPayoutMode)
        : current.defaultPayoutMode;

      await firestore.setDoc('system_config', 'candidate_finance_policy', {
        minimumWithdrawalInr: nextMinInr,
        tdsRatePercent: Number.isFinite(nextTdsRate) ? nextTdsRate : DEFAULT_CANDIDATE_TDS_RATE_PERCENT,
        requireVerifiedPanForWithdrawal: nextRequirePan,
        requirePanNameMatchForBank: nextRequirePanNameMatch,
        defaultPayoutMode: nextMode,
        updatedAtIso: now.toISOString(),
        updatedByUid: caller.uid,
        updatedByEmail: caller.email || '',
      });

      await writeFinanceAuditLog(firestore, {
        action: 'CANDIDATE_FINANCE_POLICY_UPDATED',
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        targetCollection: 'system_config',
        targetId: 'candidate_finance_policy',
        summary: `Updated policy: minWithdrawal=INR ${nextMinInr}, tdsRate=${nextTdsRate}%, requireVerifiedPan=${nextRequirePan}, requirePanNameMatchForBank=${nextRequirePanNameMatch}, defaultMode=${nextMode}.`,
        now,
      });

      return jsonResponse(
        {
          ok: true,
          policy: {
            minimumWithdrawalInr: nextMinInr,
            minimumWithdrawalPaise: nextMinInr * 100,
            tdsRatePercent: nextTdsRate,
            requireVerifiedPanForWithdrawal: nextRequirePan,
            requirePanNameMatchForBank: nextRequirePanNameMatch,
            requireVerifiedBankForWithdrawal: true,
            defaultPayoutMode: nextMode,
          },
        },
        200,
        request,
        env
      );
    }

    // 2B. PUT /api/admin/candidate-finance/kyc-api-config (Super Admin ONLY — Encrypted at Rest)
    if (method === 'PUT' && pathname === '/api/admin/candidate-finance/kyc-api-config') {
      if (!actor.isSuperAdmin) {
        return jsonResponse(
          { ok: false, status: 'FORBIDDEN', message: 'Only Super Admin can manage PAN & Bank Verification API credentials.' },
          403,
          request,
          env
        );
      }
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const target = String(parsed.body?.target || '').trim().toLowerCase();
      if (target !== 'pan' && target !== 'bank') {
        return jsonResponse(
          { ok: false, status: 'INVALID_TARGET', message: 'target must be "pan" or "bank".' },
          400,
          request,
          env
        );
      }

      const supported = target === 'pan' ? SUPPORTED_PAN_PROVIDERS : SUPPORTED_BANK_PROVIDERS;
      const clearCredentials = Boolean(parsed.body?.clearCredentials);
      const existing = await firestore.getDoc('server_kyc_provider_secrets', target).catch(() => null);

      if (clearCredentials) {
        await firestore.deleteDoc('server_kyc_provider_secrets', target).catch(() => {});
        await writeFinanceAuditLog(firestore, {
          action: 'KYC_API_CONFIG_CLEARED',
          actorUid: caller.uid,
          actorRole: actor.effectiveRole,
          actorEmail: caller.email || '',
          targetCollection: 'server_kyc_provider_secrets',
          targetId: target,
          summary: `Super Admin cleared ${target.toUpperCase()} verification API credentials.`,
          now,
        });
        const refreshed = await loadEffectiveKycProviderConfig(env, firestore);
        const slot = refreshed[target];
        return jsonResponse(
          {
            ok: true,
            target,
            message: `${target.toUpperCase()} verification API credentials cleared.`,
            providerStatus: {
              configured: slot.configured,
              enabled: slot.enabled,
              provider: slot.provider,
              mode: slot.mode,
              apiBaseUrl: slot.apiBaseUrl,
              apiKeyMasked: slot.apiKeyMasked,
              hasApiSecret: slot.hasApiSecret,
              source: slot.source,
            },
          },
          200,
          request,
          env
        );
      }

      const rawProvider = String(parsed.body?.provider || existing?.provider || 'manual_review_only').trim().toLowerCase();
      if (rawProvider !== 'manual_review_only' && !supported.includes(rawProvider)) {
        return jsonResponse(
          { ok: false, status: 'UNSUPPORTED_PROVIDER', message: `Unsupported ${target.toUpperCase()} provider "${rawProvider}".` },
          400,
          request,
          env
        );
      }

      const rawBaseUrl = String(parsed.body?.apiBaseUrl ?? existing?.apiBaseUrl ?? '').trim();
      if (rawBaseUrl) {
        try {
          const u = new URL(rawBaseUrl);
          if (u.protocol !== 'https:') {
            return jsonResponse(
              { ok: false, status: 'INVALID_API_URL', message: 'API Base URL must use HTTPS.' },
              400,
              request,
              env
            );
          }
        } catch {
          return jsonResponse(
            { ok: false, status: 'INVALID_API_URL', message: 'Enter a valid HTTPS API endpoint URL.' },
            400,
            request,
            env
          );
        }
      }

      const enabled = parsed.body?.enabled !== undefined ? Boolean(parsed.body.enabled) : existing?.enabled !== false;
      const incomingApiKey = String(parsed.body?.apiKey || '').trim();
      const incomingApiSecret = String(parsed.body?.apiSecret || '').trim();

      const nextApiKeyEnc = incomingApiKey
        ? await encryptKycSecret(incomingApiKey, env)
        : existing?.apiKeyEnc || '';
      const nextApiKeyMasked = incomingApiKey
        ? maskApiKey(incomingApiKey)
        : existing?.apiKeyMasked || '';
      const nextApiSecretEnc = incomingApiSecret
        ? await encryptKycSecret(incomingApiSecret, env)
        : existing?.apiSecretEnc || '';

      await firestore.setDoc('server_kyc_provider_secrets', target, {
        target,
        provider: rawProvider,
        enabled,
        apiBaseUrl: rawBaseUrl,
        apiKeyEnc: nextApiKeyEnc,
        apiKeyMasked: nextApiKeyMasked,
        apiSecretEnc: nextApiSecretEnc,
        updatedAtIso: now.toISOString(),
        updatedByUid: caller.uid,
        updatedByEmail: caller.email || '',
      });

      await writeFinanceAuditLog(firestore, {
        action: 'KYC_API_CONFIG_UPDATED',
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        targetCollection: 'server_kyc_provider_secrets',
        targetId: target,
        summary: `Super Admin updated ${target.toUpperCase()} verification API config (provider=${rawProvider}, enabled=${enabled}, keyUpdated=${Boolean(incomingApiKey)}, secretUpdated=${Boolean(incomingApiSecret)}).`,
        now,
      });

      const refreshed = await loadEffectiveKycProviderConfig(env, firestore);
      const slot = refreshed[target];
      return jsonResponse(
        {
          ok: true,
          target,
          message: `${target.toUpperCase()} verification API configuration saved securely (encrypted at rest).`,
          providerStatus: {
            configured: slot.configured,
            enabled: slot.enabled,
            provider: slot.provider,
            mode: slot.mode,
            apiBaseUrl: slot.apiBaseUrl,
            apiKeyMasked: slot.apiKeyMasked,
            hasApiSecret: slot.hasApiSecret,
            source: slot.source,
            updatedAtIso: slot.updatedAtIso,
            updatedByEmail: slot.updatedByEmail,
            missingKeys: slot.missingKeys,
          },
        },
        200,
        request,
        env
      );
    }

    // 3. GET /api/admin/candidate-finance/pan (Masked PAN queue with search, filter, pagination)
    if (method === 'GET' && pathname === '/api/admin/candidate-finance/pan') {
      const statusFilter = url.searchParams.get('status') || 'ALL';
      const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
      const rawDocs = await firestore.queryCollection('candidate_pan_verifications', { limit: 300 }).catch(() => []);
      const filtered = rawDocs
        .map((d) => ({
          candidateUid: d.candidateUid || d.id,
          candidateName: d.candidateName || '',
          candidateEmail: d.candidateEmail || '',
          holderName: d.holderName || '',
          panMasked: d.panMasked || '',
          status: d.status || 'NotSubmitted',
          verificationMode: d.verificationMode || 'MANUAL_REVIEW',
          provider: d.provider || 'manual_review_only',
          rejectionReason: d.rejectionReason || '',
          internalNotes: d.internalNotes || '',
          submittedAtIso: d.submittedAtIso || '',
          reviewedAtIso: d.reviewedAtIso || '',
          reviewedByEmail: d.reviewedByEmail || '',
          history: Array.isArray(d.history) ? d.history : [],
        }))
        .filter((item) => {
          if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
          if (search) {
            const hay = `${item.candidateUid} ${item.candidateName} ${item.candidateEmail} ${item.holderName} ${item.panMasked}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        })
        .sort((a, b) => String(b.submittedAtIso).localeCompare(String(a.submittedAtIso)));

      const paged = paginateItems(filtered, url.searchParams.get('page'), url.searchParams.get('pageSize'));
      return jsonResponse({ ok: true, ...paged }, 200, request, env);
    }

    // 4. PATCH /api/admin/candidate-finance/pan/:candidateUid (Approve / Reject / Resubmit / Reverify)
    const panMatch = pathname.match(/^\/api\/admin\/candidate-finance\/pan\/([^/]+)$/);
    if (method === 'PATCH' && panMatch) {
      const targetUid = decodeURIComponent(panMatch[1]);
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const existing = await firestore.getDoc('candidate_pan_verifications', targetUid).catch(() => null);
      if (!existing) {
        return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'PAN verification record not found.' }, 404, request, env);
      }

      const action = String(parsed.body?.action || '').trim().toLowerCase();
      const reason = sanitizeText(parsed.body?.reason || '', 280);
      const internalNote = sanitizeText(parsed.body?.internalNote || '', 300);

      let nextStatus = '';
      if (action === 'approve') nextStatus = 'Verified';
      else if (action === 'reject') nextStatus = 'Rejected';
      else if (action === 'request_resubmission') nextStatus = 'ResubmissionRequired';
      else if (action === 'mark_under_review') nextStatus = 'UnderReview';
      else {
        return jsonResponse(
          { ok: false, status: 'INVALID_ACTION', message: 'Action must be approve, reject, request_resubmission, or mark_under_review.' },
          400,
          request,
          env
        );
      }

      if (['Rejected', 'ResubmissionRequired'].includes(nextStatus) && reason.length < 5) {
        return jsonResponse(
          { ok: false, status: 'REASON_REQUIRED', message: 'Provide a clear reason (at least 5 characters) when rejecting or requesting resubmission.' },
          400,
          request,
          env
        );
      }

      const prevHistory = Array.isArray(existing.history) ? existing.history : [];
      const historyEntry = {
        atIso: now.toISOString(),
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        status: nextStatus,
        note: reason || internalNote || `Admin transitioned PAN to ${nextStatus}.`,
      };

      await firestore.patchDoc('candidate_pan_verifications', targetUid, {
        status: nextStatus,
        rejectionReason: ['Rejected', 'ResubmissionRequired'].includes(nextStatus) ? reason : '',
        internalNotes: internalNote || existing.internalNotes || '',
        reviewedByUid: caller.uid,
        reviewedByEmail: caller.email || '',
        reviewedAtIso: now.toISOString(),
        verifiedAtIso: nextStatus === 'Verified' ? now.toISOString() : existing.verifiedAtIso || '',
        updatedAtIso: now.toISOString(),
        history: [...prevHistory.slice(-19), historyEntry],
      });

      await firestore
        .patchDoc('candidate_payout_profiles', targetUid, {
          panVerificationStatus: nextStatus,
          updatedAtIso: now.toISOString(),
        })
        .catch(() => {});

      await writeFinanceAuditLog(firestore, {
        action: `ADMIN_PAN_${nextStatus.toUpperCase()}`,
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        candidateUid: targetUid,
        targetCollection: 'candidate_pan_verifications',
        targetId: targetUid,
        summary: `PAN (${existing.panMasked || 'masked'}) moved to ${nextStatus}.${reason ? ` Reason: ${reason}` : ''}`,
        metadata: { panMasked: existing.panMasked || '', nextStatus },
        now,
      });

      await safeSendFinanceEmail({
        env,
        firestore,
        deps,
        now,
        templateKey: 'pan_verification_updated',
        to: existing.candidateEmail || '',
        variables: {
          candidateName: existing.candidateName || 'Candidate',
          panMasked: existing.panMasked || '',
          kycStatus: nextStatus,
          remarks: reason || (nextStatus === 'Verified' ? 'Verified by FutureZar Finance.' : ''),
        },
        idempotencyKey: `pan_review_${targetUid}_${nextStatus}_${now.getTime()}`,
        workflowRef: targetUid,
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
      });

      return jsonResponse({ ok: true, candidateUid: targetUid, status: nextStatus }, 200, request, env);
    }

    // 5. GET /api/admin/candidate-finance/bank (Masked bank queue with search, filter, pagination)
    if (method === 'GET' && pathname === '/api/admin/candidate-finance/bank') {
      const statusFilter = url.searchParams.get('status') || 'ALL';
      const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
      const rawDocs = await firestore.queryCollection('candidate_bank_verifications', { limit: 300 }).catch(() => []);
      const filtered = rawDocs
        .map((d) => ({
          candidateUid: d.candidateUid || d.id,
          candidateName: d.candidateName || '',
          candidateEmail: d.candidateEmail || '',
          accountHolderName: d.accountHolderName || '',
          bankName: d.bankName || '',
          branchName: d.branchName || '',
          maskedAccountNumber: d.maskedAccountNumber || '',
          ifscCode: d.ifscCode || '',
          accountType: d.accountType || 'Savings',
          status: d.status || 'NotSubmitted',
          verificationMode: d.verificationMode || 'MANUAL_REVIEW',
          provider: d.provider || 'manual_review_only',
          rejectionReason: d.rejectionReason || '',
          internalNotes: d.internalNotes || '',
          submittedAtIso: d.submittedAtIso || '',
          reviewedAtIso: d.reviewedAtIso || '',
          reviewedByEmail: d.reviewedByEmail || '',
          history: Array.isArray(d.history) ? d.history : [],
        }))
        .filter((item) => {
          if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
          if (search) {
            const hay = `${item.candidateUid} ${item.candidateName} ${item.candidateEmail} ${item.bankName} ${item.ifscCode} ${item.maskedAccountNumber}`.toLowerCase();
            if (!hay.includes(search)) return false;
          }
          return true;
        })
        .sort((a, b) => String(b.submittedAtIso).localeCompare(String(a.submittedAtIso)));

      const paged = paginateItems(filtered, url.searchParams.get('page'), url.searchParams.get('pageSize'));
      return jsonResponse({ ok: true, ...paged }, 200, request, env);
    }

    // 6. PATCH /api/admin/candidate-finance/bank/:candidateUid
    const bankMatch = pathname.match(/^\/api\/admin\/candidate-finance\/bank\/([^/]+)$/);
    if (method === 'PATCH' && bankMatch) {
      const targetUid = decodeURIComponent(bankMatch[1]);
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const existing = await firestore.getDoc('candidate_bank_verifications', targetUid).catch(() => null);
      if (!existing) {
        return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Bank verification record not found.' }, 404, request, env);
      }

      const action = String(parsed.body?.action || '').trim().toLowerCase();
      const reason = sanitizeText(parsed.body?.reason || '', 280);
      const internalNote = sanitizeText(parsed.body?.internalNote || '', 300);

      let nextStatus = '';
      if (action === 'approve') nextStatus = 'Verified';
      else if (action === 'reject') nextStatus = 'Rejected';
      else if (action === 'request_resubmission') nextStatus = 'ResubmissionRequired';
      else if (action === 'mark_under_review') nextStatus = 'UnderReview';
      else {
        return jsonResponse(
          { ok: false, status: 'INVALID_ACTION', message: 'Action must be approve, reject, request_resubmission, or mark_under_review.' },
          400,
          request,
          env
        );
      }

      if (['Rejected', 'ResubmissionRequired'].includes(nextStatus) && reason.length < 5) {
        return jsonResponse(
          { ok: false, status: 'REASON_REQUIRED', message: 'Provide a clear reason (at least 5 characters) when rejecting or requesting resubmission.' },
          400,
          request,
          env
        );
      }

      const prevHistory = Array.isArray(existing.history) ? existing.history : [];
      const historyEntry = {
        atIso: now.toISOString(),
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        status: nextStatus,
        note: reason || internalNote || `Admin transitioned Bank verification to ${nextStatus}.`,
      };

      await firestore.patchDoc('candidate_bank_verifications', targetUid, {
        status: nextStatus,
        rejectionReason: ['Rejected', 'ResubmissionRequired'].includes(nextStatus) ? reason : '',
        internalNotes: internalNote || existing.internalNotes || '',
        reviewedByUid: caller.uid,
        reviewedByEmail: caller.email || '',
        reviewedAtIso: now.toISOString(),
        verifiedAtIso: nextStatus === 'Verified' ? now.toISOString() : existing.verifiedAtIso || '',
        updatedAtIso: now.toISOString(),
        history: [...prevHistory.slice(-19), historyEntry],
      });

      await firestore
        .patchDoc('candidate_payout_profiles', targetUid, {
          bankReady: nextStatus === 'Verified',
          bankVerificationStatus: nextStatus,
          updatedAtIso: now.toISOString(),
        })
        .catch(() => {});

      await writeFinanceAuditLog(firestore, {
        action: `ADMIN_BANK_${nextStatus.toUpperCase()}`,
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        candidateUid: targetUid,
        targetCollection: 'candidate_bank_verifications',
        targetId: targetUid,
        summary: `Bank (${existing.maskedAccountNumber || 'masked'} / ${existing.ifscCode || ''}) moved to ${nextStatus}.${reason ? ` Reason: ${reason}` : ''}`,
        metadata: { maskedAccountNumber: existing.maskedAccountNumber || '', nextStatus },
        now,
      });

      await safeSendFinanceEmail({
        env,
        firestore,
        deps,
        now,
        templateKey: 'bank_verification_updated',
        to: existing.candidateEmail || '',
        variables: {
          candidateName: existing.candidateName || 'Candidate',
          maskedAccountNumber: existing.maskedAccountNumber || '',
          kycStatus: nextStatus,
          remarks: reason || (nextStatus === 'Verified' ? 'Verified by FutureZar Finance.' : ''),
        },
        idempotencyKey: `bank_review_${targetUid}_${nextStatus}_${now.getTime()}`,
        workflowRef: targetUid,
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
      });

      return jsonResponse({ ok: true, candidateUid: targetUid, status: nextStatus }, 200, request, env);
    }

    // 7. POST /api/admin/candidate-finance/kyc-reveal/:candidateUid (Strictly Separate Permission)
    const revealMatch = pathname.match(/^\/api\/admin\/candidate-finance\/kyc-reveal\/([^/]+)$/);
    if (method === 'POST' && revealMatch) {
      if (!actor.canViewSensitiveKyc) {
        return jsonResponse(
          {
            ok: false,
            status: 'FORBIDDEN_SENSITIVE_KYC',
            message: 'Full PAN and bank account access requires Super Admin or authorized Finance Executive permission.',
          },
          403,
          request,
          env
        );
      }
      const targetUid = decodeURIComponent(revealMatch[1]);
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }
      const reason = sanitizeText(parsed.body?.reason || '', 240);
      if (reason.length < 5) {
        return jsonResponse(
          { ok: false, status: 'AUDIT_REASON_REQUIRED', message: 'Provide a mandatory audit reason (min 5 characters).' },
          400,
          request,
          env
        );
      }

      // Mandatory immutable audit BEFORE revealing full sensitive values
      await writeFinanceAuditLog(firestore, {
        action: 'SENSITIVE_KYC_REVEALED',
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        candidateUid: targetUid,
        targetCollection: 'candidate_payout_profiles',
        targetId: targetUid,
        summary: `Authorized ${actor.effectiveRole} revealed sensitive PAN/Bank profile for ${targetUid}. Reason: ${reason}`,
        metadata: { reason },
        now,
      });

      const payoutProfile = await firestore.getDoc('candidate_payout_profiles', targetUid).catch(() => null);
      if (!payoutProfile) {
        return jsonResponse({ ok: true, exists: false, data: null }, 200, request, env);
      }

      return jsonResponse(
        {
          ok: true,
          exists: true,
          data: {
            candidateUid: targetUid,
            panNumber: payoutProfile.panNumber || '',
            panMasked: payoutProfile.panMasked || maskPan(payoutProfile.panNumber || ''),
            panHolderName: payoutProfile.panHolderName || '',
            accountHolderName: payoutProfile.accountHolderName || '',
            bankName: payoutProfile.bankName || '',
            branchName: payoutProfile.branchName || '',
            accountNumber: payoutProfile.accountNumber || '',
            maskedAccountNumber: payoutProfile.maskedAccountNumber || maskBankAccount(payoutProfile.accountNumber || ''),
            ifscCode: payoutProfile.ifscCode || '',
            accountType: payoutProfile.accountType || '',
          },
        },
        200,
        request,
        env
      );
    }

    // 8. POST /api/admin/candidate-finance/withdrawals/:id/transition (Atomic Balance-Protected Transitions)
    const transMatch = pathname.match(/^\/api\/admin\/candidate-finance\/withdrawals\/([^/]+)\/transition$/);
    if (method === 'POST' && transMatch) {
      if (!actor.canManagePayouts) {
        return jsonResponse(
          { ok: false, status: 'FORBIDDEN', message: 'Super Admin or authorized Finance Executive permission required.' },
          403,
          request,
          env
        );
      }
      const wdId = decodeURIComponent(transMatch[1]);
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }
      const nextStatus = String(parsed.body?.nextStatus || '').trim();
      const rejectionReason = sanitizeText(parsed.body?.rejectionReason || '', 280);
      const paymentReference = sanitizeText(parsed.body?.paymentReference || '', 80);
      const manualTransferConfirmed = Boolean(parsed.body?.manualTransferConfirmed);

      const wd = await firestore.getDoc('withdrawal_requests', wdId).catch(() => null);
      if (!wd) {
        return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Withdrawal request not found.' }, 404, request, env);
      }
      const currentStatus = String(wd.status || 'Requested');
      if (['Paid', 'Rejected'].includes(currentStatus)) {
        return jsonResponse(
          { ok: false, status: 'ALREADY_FINALIZED', message: `Withdrawal is already finalized (${currentStatus}).` },
          409,
          request,
          env
        );
      }

      const candidateUid = wd.candidateUid;
      const amountPaise = Math.round(Number(wd.amountPaise || Math.round(Number(wd.amountInr || 0) * 100)));
      const amountInr = paiseToInr(amountPaise);
      const wallet = await firestore.getDoc('wallet_accounts', candidateUid).catch(() => null);
      const avail = Math.round(Number(wallet?.availableBalancePaise || 0));
      const onHold = Math.round(Number(wallet?.onHoldBalancePaise || 0));

      const candidateProfile = await firestore.getDoc('candidates', candidateUid).catch(() => null);
      const candidateEmail = candidateProfile?.email || '';
      const candidateName = wd.candidateName || candidateProfile?.fullName || 'Candidate';

      if (nextStatus === 'Under Review') {
        if (currentStatus !== 'Requested') {
          return jsonResponse({ ok: false, status: 'INVALID_TRANSITION', message: 'Only Requested withdrawals can move to Under Review.' }, 409, request, env);
        }
        await firestore.patchDoc(
          'withdrawal_requests',
          wdId,
          { status: 'Under Review', reviewedBy: caller.uid, reviewedAtIso: now.toISOString(), updatedAtIso: now.toISOString() },
          wd._updateTime ? { updateTime: wd._updateTime } : undefined
        );
      } else if (nextStatus === 'Approved') {
        if (!['Requested', 'Under Review'].includes(currentStatus)) {
          return jsonResponse({ ok: false, status: 'INVALID_TRANSITION', message: 'Only Requested or Under Review withdrawals can be Approved.' }, 409, request, env);
        }
        if (avail < amountPaise) {
          return jsonResponse(
            { ok: false, status: 'INSUFFICIENT_BALANCE', message: 'Insufficient available wallet balance to approve without going negative.' },
            409,
            request,
            env
          );
        }
        const nextAvail = avail - amountPaise;
        const nextHold = onHold + amountPaise;
        await firestore.patchDoc(
          'wallet_accounts',
          candidateUid,
          {
            availableBalancePaise: nextAvail,
            availableBalanceInr: paiseToInr(nextAvail),
            onHoldBalancePaise: nextHold,
            onHoldBalanceInr: paiseToInr(nextHold),
            updatedAtIso: now.toISOString(),
          },
          wallet?._updateTime ? { updateTime: wallet._updateTime } : undefined
        );
        await firestore.patchDoc(
          'withdrawal_requests',
          wdId,
          {
            status: 'Approved',
            approvedBy: caller.uid,
            approvedAtIso: now.toISOString(),
            updatedAtIso: now.toISOString(),
          },
          wd._updateTime ? { updateTime: wd._updateTime } : undefined
        );
        await firestore.setDoc('wallet_transactions', `wd_approve_${wdId}`, {
          transactionId: `TX-${wdId.slice(0, 10).toUpperCase()}-APR`,
          candidateUid,
          candidateName,
          withdrawalId: wdId,
          type: 'Withdrawal Approved (Reserved)',
          amountPaise: -amountPaise,
          amountInr: -amountInr,
          balanceAfterPaise: nextAvail,
          status: 'Approved',
          reference: wdId,
          remarks: 'Funds reserved on hold awaiting verified payout confirmation.',
          actorUid: caller.uid,
          createdAtIso: now.toISOString(),
        });
        await safeSendFinanceEmail({
          env,
          firestore,
          deps,
          now,
          templateKey: 'withdrawal_approved',
          to: candidateEmail,
          variables: { candidateName, withdrawalRef: wdId, amountLabel: formatInrLabel(amountPaise) },
          idempotencyKey: `wd_approved_${wdId}`,
          workflowRef: wdId,
          actorUid: caller.uid,
          actorRole: actor.effectiveRole,
        });
      } else if (nextStatus === 'Paid') {
        if (!['Approved', 'Processing', 'Failed'].includes(currentStatus)) {
          return jsonResponse({ ok: false, status: 'INVALID_TRANSITION', message: 'Withdrawal must be Approved or Processing before marking Paid.' }, 409, request, env);
        }
        if (!manualTransferConfirmed || paymentReference.length < 4) {
          return jsonResponse(
            { ok: false, status: 'UTR_CONFIRMATION_REQUIRED', message: 'Confirm manual bank transfer and provide a genuine UTR/reference (min 4 chars).' },
            400,
            request,
            env
          );
        }
        const paidRes = await applyVerifiedPayoutOutcome({
          firestore,
          env,
          deps,
          now,
          withdrawalDoc: wd,
          outcomeStatus: 'Paid',
          utr: paymentReference,
          source: 'manual_utr_confirmation',
          actorUid: caller.uid,
          actorRole: actor.effectiveRole,
        });
        return jsonResponse(paidRes, paidRes.ok ? 200 : paidRes.httpStatus || 500, request, env);
      } else if (nextStatus === 'Rejected') {
        if (rejectionReason.length < 5) {
          return jsonResponse({ ok: false, status: 'REASON_REQUIRED', message: 'Mandatory rejection reason (min 5 characters) required.' }, 400, request, env);
        }
        const wasReserved = ['Approved', 'Processing', 'Failed'].includes(currentStatus);
        if (wasReserved && wallet) {
          const nextAvail = avail + amountPaise;
          const nextHold = Math.max(0, onHold - amountPaise);
          await firestore.patchDoc(
            'wallet_accounts',
            candidateUid,
            {
              availableBalancePaise: nextAvail,
              availableBalanceInr: paiseToInr(nextAvail),
              onHoldBalancePaise: nextHold,
              onHoldBalanceInr: paiseToInr(nextHold),
              updatedAtIso: now.toISOString(),
            },
            wallet._updateTime ? { updateTime: wallet._updateTime } : undefined
          );
        }
        await firestore.patchDoc(
          'withdrawal_requests',
          wdId,
          {
            status: 'Rejected',
            rejectionReason,
            reviewedBy: caller.uid,
            reviewedAtIso: now.toISOString(),
            updatedAtIso: now.toISOString(),
          },
          wd._updateTime ? { updateTime: wd._updateTime } : undefined
        );
        await firestore.deleteDoc('withdrawal_locks', candidateUid).catch(() => {});
        await firestore.setDoc('wallet_transactions', `wd_reject_${wdId}`, {
          transactionId: `TX-${wdId.slice(0, 10).toUpperCase()}-REJ`,
          candidateUid,
          candidateName,
          withdrawalId: wdId,
          type: wasReserved ? 'Withdrawal Rejected (Hold Released)' : 'Withdrawal Rejected',
          amountPaise: wasReserved ? amountPaise : 0,
          amountInr: wasReserved ? amountInr : 0,
          balanceAfterPaise: wasReserved ? avail + amountPaise : avail,
          status: 'Rejected',
          reference: wdId,
          remarks: rejectionReason,
          actorUid: caller.uid,
          createdAtIso: now.toISOString(),
        });
        await safeSendFinanceEmail({
          env,
          firestore,
          deps,
          now,
          templateKey: 'withdrawal_rejected',
          to: candidateEmail,
          variables: { candidateName, withdrawalRef: wdId, amountLabel: formatInrLabel(amountPaise), reason: rejectionReason },
          idempotencyKey: `wd_rejected_${wdId}`,
          workflowRef: wdId,
          actorUid: caller.uid,
          actorRole: actor.effectiveRole,
        });
      } else {
        return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: `Unsupported status transition: ${nextStatus}` }, 400, request, env);
      }

      await writeFinanceAuditLog(firestore, {
        action: `WITHDRAWAL_TRANSITION_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        candidateUid,
        targetCollection: 'withdrawal_requests',
        targetId: wdId,
        summary: `Withdrawal ${wdId} (${formatInrLabel(amountPaise)}) transitioned to ${nextStatus}.`,
        now,
      });

      return jsonResponse({ ok: true, withdrawalId: wdId, status: nextStatus }, 200, request, env);
    }

    // 9. POST /api/admin/candidate-finance/withdrawals/:id/initiate-payout (Provider Adapter)
    const initMatch = pathname.match(/^\/api\/admin\/candidate-finance\/withdrawals\/([^/]+)\/initiate-payout$/);
    if (method === 'POST' && initMatch) {
      if (!actor.canManagePayouts) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Payout execution requires Super Admin or Finance Executive.' }, 403, request, env);
      }
      const wdId = decodeURIComponent(initMatch[1]);
      const parsed = await readJsonBodySafe(parseBoundedJsonBody, request);
      if (!parsed.ok) {
        return jsonResponse({ ok: false, status: 'INVALID_BODY', message: parsed.error }, parsed.httpStatus || 400, request, env);
      }

      const wd = await firestore.getDoc('withdrawal_requests', wdId).catch(() => null);
      if (!wd) return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Withdrawal not found.' }, 404, request, env);
      if (wd.status !== 'Approved') {
        return jsonResponse(
          { ok: false, status: 'INVALID_STATE', message: `Withdrawal must be Approved before initiating provider payout (current: ${wd.status}).` },
          409,
          request,
          env
        );
      }
      if (wd.payoutOutcomeUncertain) {
        return jsonResponse(
          { ok: false, status: 'RECONCILIATION_REQUIRED', message: 'Previous payout outcome is uncertain. Run provider reconciliation before retrying.' },
          409,
          request,
          env
        );
      }

      const payoutProfile = await firestore.getDoc('candidate_payout_profiles', wd.candidateUid).catch(() => null);
      const bankDoc = await firestore.getDoc('candidate_bank_verifications', wd.candidateUid).catch(() => null);
      if (!payoutProfile?.accountNumber || !payoutProfile?.ifscCode || bankDoc?.status !== 'Verified') {
        return jsonResponse(
          { ok: false, status: 'VERIFIED_BANK_REQUIRED', message: 'Candidate bank account must be Verified before payout initiation.' },
          409,
          request,
          env
        );
      }

      const attemptNum = Math.max(1, Number(wd.payoutAttemptCount || 0) + 1);
      const idempotencyKey = `fz_payout_${wdId}_a${attemptNum}`;
      const policy = await loadCandidateFinancePolicy(firestore);
      const amountPaise = Math.round(Number(wd.amountPaise || Math.round(Number(wd.amountInr || 0) * 100)));

      const initRes = await initiateCandidatePayout({
        env,
        withdrawalId: wdId,
        idempotencyKey,
        amountPaise,
        currency: 'INR',
        mode: parsed.body?.mode || policy.defaultPayoutMode,
        beneficiary: {
          candidateUid: wd.candidateUid,
          accountHolderName: payoutProfile.accountHolderName || wd.candidateName || 'Candidate',
          accountNumber: payoutProfile.accountNumber,
          ifscCode: payoutProfile.ifscCode,
          bankName: payoutProfile.bankName || '',
        },
        fetchImpl: deps.fetchImpl || fetch,
      });

      if (initRes.uncertainOutcome) {
        await firestore.patchDoc('withdrawal_requests', wdId, {
          status: 'Processing',
          payoutProvider: initRes.provider,
          payoutIdempotencyKey: idempotencyKey,
          payoutAttemptCount: attemptNum,
          payoutOutcomeUncertain: true,
          retryAllowed: false,
          updatedAtIso: now.toISOString(),
        });
        const recId = makeId('crec');
        await firestore.setDoc('candidate_payout_reconciliations', recId, {
          reconciliationId: recId,
          withdrawalId: wdId,
          candidateUid: wd.candidateUid,
          provider: initRes.provider,
          idempotencyKey,
          issueType: 'UNCERTAIN_INITIATION_TIMEOUT',
          severity: 'HIGH',
          status: 'Open',
          details: initRes.message,
          amountPaise,
          source: 'initiate_payout',
          createdAtIso: now.toISOString(),
        });
        return jsonResponse(
          { ok: false, status: 'PAYOUT_OUTCOME_UNCERTAIN', reconciliationId: recId, message: initRes.message },
          504,
          request,
          env
        );
      }

      if (!initRes.ok) {
        return jsonResponse(
          { ok: false, status: initRes.code || 'PAYOUT_FAILED', message: initRes.message, missingKeys: initRes.missingKeys },
          initRes.httpStatus || 502,
          request,
          env
        );
      }

      await firestore.patchDoc('withdrawal_requests', wdId, {
        status: 'Processing',
        payoutProvider: initRes.provider,
        providerPayoutId: initRes.providerPayoutId,
        payoutIdempotencyKey: idempotencyKey,
        payoutAttemptCount: attemptNum,
        providerStatus: initRes.providerStatus,
        payoutOutcomeUncertain: false,
        payoutInitiatedBy: caller.uid,
        payoutInitiatedAtIso: now.toISOString(),
        updatedAtIso: now.toISOString(),
      });

      await writeFinanceAuditLog(firestore, {
        action: 'CANDIDATE_PAYOUT_INITIATED',
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        candidateUid: wd.candidateUid,
        targetCollection: 'withdrawal_requests',
        targetId: wdId,
        summary: `Initiated payout via ${initRes.provider} (attempt ${attemptNum}, ref ${initRes.providerPayoutId || idempotencyKey}).`,
        metadata: { withdrawalId: wdId, provider: initRes.provider, attemptNum, idempotencyKey },
        now,
      });

      if (initRes.canonicalStatus === 'Paid') {
        const refreshed = await firestore.getDoc('withdrawal_requests', wdId);
        const applied = await applyVerifiedPayoutOutcome({
          firestore,
          env,
          deps,
          now,
          withdrawalDoc: refreshed,
          outcomeStatus: 'Paid',
          utr: initRes.utr,
          providerPayoutId: initRes.providerPayoutId,
          providerStatus: initRes.providerStatus,
          source: `provider_sync:${initRes.provider}`,
          actorUid: caller.uid,
          actorRole: actor.effectiveRole,
        });
        return jsonResponse({ ok: true, ...applied, providerPayoutId: initRes.providerPayoutId, idempotencyKey }, 200, request, env);
      }

      return jsonResponse(
        {
          ok: true,
          withdrawalId: wdId,
          status: 'Processing',
          provider: initRes.provider,
          providerPayoutId: initRes.providerPayoutId,
          idempotencyKey,
          attemptNum,
        },
        200,
        request,
        env
      );
    }

    // 10. POST /api/admin/candidate-finance/withdrawals/:id/reconcile (Mandatory Pre-Retry Status Check)
    const recMatch = pathname.match(/^\/api\/admin\/candidate-finance\/withdrawals\/([^/]+)\/reconcile$/);
    if (method === 'POST' && recMatch) {
      if (!actor.canManagePayouts) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Reconciliation requires Super Admin or Finance Executive.' }, 403, request, env);
      }
      const wdId = decodeURIComponent(recMatch[1]);
      const wd = await firestore.getDoc('withdrawal_requests', wdId).catch(() => null);
      if (!wd) return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Withdrawal not found.' }, 404, request, env);

      const statusRes = await fetchCandidatePayoutStatus({
        env,
        providerPayoutId: wd.providerPayoutId || '',
        idempotencyKey: wd.payoutIdempotencyKey || '',
        fetchImpl: deps.fetchImpl || fetch,
      });
      if (!statusRes.ok) {
        return jsonResponse(
          { ok: false, status: statusRes.code, message: statusRes.message },
          statusRes.httpStatus || 502,
          request,
          env
        );
      }

      if (statusRes.canonicalStatus === 'Paid' || statusRes.canonicalStatus === 'Failed') {
        const applied = await applyVerifiedPayoutOutcome({
          firestore,
          env,
          deps,
          now,
          withdrawalDoc: wd,
          outcomeStatus: statusRes.canonicalStatus,
          utr: statusRes.utr,
          failureReason: statusRes.failureReason,
          providerPayoutId: statusRes.providerPayoutId,
          providerStatus: statusRes.providerStatus,
          source: `reconcile:${statusRes.provider}`,
          actorUid: caller.uid,
          actorRole: actor.effectiveRole,
        });
        return jsonResponse({ ok: true, reconciled: true, ...applied }, 200, request, env);
      }

      await firestore.patchDoc('withdrawal_requests', wdId, {
        providerStatus: statusRes.providerStatus,
        payoutOutcomeUncertain: false,
        lastReconciledAtIso: now.toISOString(),
        updatedAtIso: now.toISOString(),
      });

      return jsonResponse(
        { ok: true, reconciled: true, status: wd.status, providerStatus: statusRes.providerStatus },
        200,
        request,
        env
      );
    }

    // 11. POST /api/admin/candidate-finance/withdrawals/:id/retry-payout (Never Blind Retry!)
    const retryMatch = pathname.match(/^\/api\/admin\/candidate-finance\/withdrawals\/([^/]+)\/retry-payout$/);
    if (method === 'POST' && retryMatch) {
      if (!actor.canManagePayouts) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Retry requires Super Admin or Finance Executive.' }, 403, request, env);
      }
      const wdId = decodeURIComponent(retryMatch[1]);
      const wd = await firestore.getDoc('withdrawal_requests', wdId).catch(() => null);
      if (!wd) return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Withdrawal not found.' }, 404, request, env);

      // STRICT RULE: Never retry an uncertain or non-Failed payout blindly!
      if (wd.payoutOutcomeUncertain || wd.status !== 'Failed' || wd.retryAllowed !== true) {
        return jsonResponse(
          {
            ok: false,
            status: 'RECONCILIATION_REQUIRED',
            message:
              'Cannot retry this payout blindly. Only payouts confirmed as Failed by provider reconciliation/webhook may be safely retried.',
          },
          409,
          request,
          env
        );
      }

      // First double-check provider status before issuing a new attempt if providerPayoutId exists
      if (wd.providerPayoutId || wd.payoutIdempotencyKey) {
        const preCheck = await fetchCandidatePayoutStatus({
          env,
          providerPayoutId: wd.providerPayoutId || '',
          idempotencyKey: wd.payoutIdempotencyKey || '',
          fetchImpl: deps.fetchImpl || fetch,
        });
        if (!preCheck.ok) {
          return jsonResponse(
            {
              ok: false,
              status: 'PRE_RETRY_CHECK_FAILED',
              message: 'Unable to confirm prior payout status with provider; retry aborted for safety.',
            },
            502,
            request,
            env
          );
        }
        if (preCheck.canonicalStatus === 'Paid') {
          const settled = await applyVerifiedPayoutOutcome({
            firestore,
            env,
            deps,
            now,
            withdrawalDoc: wd,
            outcomeStatus: 'Paid',
            utr: preCheck.utr,
            providerPayoutId: preCheck.providerPayoutId,
            providerStatus: preCheck.providerStatus,
            source: 'pre_retry_safety_check',
            actorUid: caller.uid,
            actorRole: actor.effectiveRole,
          });
          return jsonResponse(
            {
              ok: true,
              preventedDuplicatePayout: true,
              message: 'Pre-retry check discovered the previous payout already succeeded! Marked Paid without duplicate transfer.',
              ...settled,
            },
            200,
            request,
            env
          );
        }
        if (preCheck.canonicalStatus !== 'Failed') {
          return jsonResponse(
            {
              ok: false,
              status: 'PREVIOUS_PAYOUT_STILL_ACTIVE',
              message: `Previous payout is still "${preCheck.providerStatus || preCheck.canonicalStatus}" at the provider. Retry blocked.`,
            },
            409,
            request,
            env
          );
        }
      }

      const payoutProfile = await firestore.getDoc('candidate_payout_profiles', wd.candidateUid).catch(() => null);
      if (!payoutProfile?.accountNumber || !payoutProfile?.ifscCode) {
        return jsonResponse({ ok: false, status: 'BANK_DETAILS_MISSING', message: 'Candidate bank details unavailable.' }, 409, request, env);
      }

      const nextAttempt = Math.max(2, Number(wd.payoutAttemptCount || 1) + 1);
      const idempotencyKey = `fz_payout_${wdId}_a${nextAttempt}`;
      const policy = await loadCandidateFinancePolicy(firestore);
      const amountPaise = Math.round(Number(wd.amountPaise || Math.round(Number(wd.amountInr || 0) * 100)));

      const retryRes = await initiateCandidatePayout({
        env,
        withdrawalId: wdId,
        idempotencyKey,
        amountPaise,
        currency: 'INR',
        mode: policy.defaultPayoutMode,
        beneficiary: {
          candidateUid: wd.candidateUid,
          accountHolderName: payoutProfile.accountHolderName || wd.candidateName || 'Candidate',
          accountNumber: payoutProfile.accountNumber,
          ifscCode: payoutProfile.ifscCode,
          bankName: payoutProfile.bankName || '',
        },
        fetchImpl: deps.fetchImpl || fetch,
      });

      if (!retryRes.ok) {
        return jsonResponse(
          { ok: false, status: retryRes.code || 'RETRY_FAILED', message: retryRes.message },
          retryRes.httpStatus || 502,
          request,
          env
        );
      }

      await firestore.patchDoc('withdrawal_requests', wdId, {
        status: 'Processing',
        payoutProvider: retryRes.provider,
        providerPayoutId: retryRes.providerPayoutId,
        payoutIdempotencyKey: idempotencyKey,
        payoutAttemptCount: nextAttempt,
        providerStatus: retryRes.providerStatus,
        payoutOutcomeUncertain: false,
        retryAllowed: false,
        updatedAtIso: now.toISOString(),
      });

      await writeFinanceAuditLog(firestore, {
        action: 'CANDIDATE_PAYOUT_RETRIED',
        actorUid: caller.uid,
        actorRole: actor.effectiveRole,
        actorEmail: caller.email || '',
        candidateUid: wd.candidateUid,
        targetCollection: 'withdrawal_requests',
        targetId: wdId,
        summary: `Safely retried payout ${wdId} (attempt ${nextAttempt}, ref ${retryRes.providerPayoutId || idempotencyKey}) after confirming prior failure.`,
        metadata: { withdrawalId: wdId, attempt: nextAttempt, idempotencyKey },
        now,
      });

      return jsonResponse(
        {
          ok: true,
          withdrawalId: wdId,
          status: 'Processing',
          attemptNum: nextAttempt,
          idempotencyKey,
          providerPayoutId: retryRes.providerPayoutId,
        },
        200,
        request,
        env
      );
    }

    // 12. GET /api/admin/candidate-finance/reconciliations
    if (method === 'GET' && pathname === '/api/admin/candidate-finance/reconciliations') {
      const items = (await firestore.queryCollection('candidate_payout_reconciliations', { limit: 200 }).catch(() => []))
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      const paged = paginateItems(items, url.searchParams.get('page'), url.searchParams.get('pageSize'));
      return jsonResponse({ ok: true, ...paged }, 200, request, env);
    }

    // 13. GET /api/admin/candidate-finance/audit-logs
    if (method === 'GET' && pathname === '/api/admin/candidate-finance/audit-logs') {
      const items = (await firestore.queryCollection('candidate_finance_audit_logs', { limit: 250 }).catch(() => []))
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      const paged = paginateItems(items, url.searchParams.get('page'), url.searchParams.get('pageSize'));
      return jsonResponse({ ok: true, ...paged }, 200, request, env);
    }

    return null;
  }

  return null;
}
