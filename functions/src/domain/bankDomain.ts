import crypto from 'node:crypto';
import type {
  BankAccountType,
  BankReviewAction,
  BankVerificationStatus,
  SanitizedBankSubmissionInput,
} from '../types/bank';

export const BANK_VERIFICATION_STATUSES: readonly BankVerificationStatus[] = [
  'NOT_SUBMITTED',
  'SUBMITTED',
  'UNDER_REVIEW',
  'RESUBMISSION_REQUIRED',
  'VERIFIED',
  'REJECTED',
] as const;

export const ALLOWED_BANK_ACCOUNT_TYPES = new Set<BankAccountType>(['SAVINGS', 'CURRENT']);

const FORBIDDEN_BANK_CLIENT_KEYS = new Set<string>([
  'role',
  'roles',
  'candidateId',
  'candidateUid',
  'uid',
  'bankStatus',
  'submissionStatus',
  'manualReviewStatus',
  'externalBankVerificationStatus',
  'kycStatus',
  'lifecycleState',
  'approvalStatus',
  'withdrawalEligible',
  'payoutEligible',
  'verifiedBy',
  'reviewedBy',
  'otp',
]);

const ALLOWED_BANK_INPUT_KEYS = new Set<string>([
  'accountHolderName',
  'bankName',
  'accountNumber',
  'ifscCode',
  'accountType',
  'upiId',
  'idempotencyKey',
]);

const HOLDER_NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{1,99}$/;
const BANK_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9 &.,'()-]{1,99}$/;
const ACCOUNT_NUMBER_REGEX = /^\d{9,18}$/;
// Standard Indian IFSC: 4 uppercase alpha + 0 + 6 alphanumeric
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;

export function maskBankAccountNumber(accountNumber: string): string {
  const clean = accountNumber.replace(/\s+/g, '');
  if (clean.length <= 4) return 'XXXX';
  return `${'X'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

export function maskUpiId(upiId: string | null | undefined): string | null {
  if (!upiId) return null;
  const trimmed = upiId.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return null;
  const local = trimmed.slice(0, atIdx);
  const handle = trimmed.slice(atIdx);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***${handle}`;
}

export function hashBankIdentifier(value: string): string {
  return crypto.createHash('sha256').update(value.trim()).digest('hex');
}

export function validateBankSubmissionInput(raw: unknown): {
  ok: boolean;
  data?: SanitizedBankSubmissionInput;
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid bank details payload.' };
  }
  const input = raw as Record<string, unknown>;

  for (const key of Object.keys(input)) {
    if (FORBIDDEN_BANK_CLIENT_KEYS.has(key)) {
      return {
        ok: false,
        error: `Field "${key}" is server-controlled and cannot be supplied by clients.`,
      };
    }
    if (!ALLOWED_BANK_INPUT_KEYS.has(key)) {
      return { ok: false, error: `Unknown field "${key}" is not allowed in bank submission.` };
    }
  }

  const accountHolderName =
    typeof input.accountHolderName === 'string' ? input.accountHolderName.trim() : '';
  if (!HOLDER_NAME_REGEX.test(accountHolderName)) {
    return {
      ok: false,
      error: 'Valid accountHolderName (2–100 alphabetic characters) is required.',
    };
  }

  const bankName = typeof input.bankName === 'string' ? input.bankName.trim() : '';
  if (!BANK_NAME_REGEX.test(bankName)) {
    return { ok: false, error: 'Valid bankName (2–100 characters) is required.' };
  }

  const accountNumber =
    typeof input.accountNumber === 'string' ? input.accountNumber.replace(/\s+/g, '') : '';
  if (!ACCOUNT_NUMBER_REGEX.test(accountNumber)) {
    return { ok: false, error: 'Valid bank accountNumber (9–18 digits) is required.' };
  }

  const ifscCode =
    typeof input.ifscCode === 'string' ? input.ifscCode.trim().toUpperCase() : '';
  if (!IFSC_REGEX.test(ifscCode)) {
    return {
      ok: false,
      error: 'Valid 11-character Indian IFSC code (e.g., SBIN0001234) is required.',
    };
  }

  const rawAccountType =
    typeof input.accountType === 'string' ? input.accountType.trim().toUpperCase() : 'SAVINGS';
  if (!ALLOWED_BANK_ACCOUNT_TYPES.has(rawAccountType as BankAccountType)) {
    return { ok: false, error: 'accountType must be SAVINGS or CURRENT.' };
  }
  const accountType = rawAccountType as BankAccountType;

  let upiId: string | null = null;
  if (input.upiId !== undefined && input.upiId !== null && String(input.upiId).trim() !== '') {
    const trimmedUpi = String(input.upiId).trim().toLowerCase();
    if (!UPI_REGEX.test(trimmedUpi)) {
      return { ok: false, error: 'Invalid UPI ID format (expected format: name@bankhandle).' };
    }
    upiId = trimmedUpi;
  }

  let idempotencyKey: string | null = null;
  if (input.idempotencyKey !== undefined && input.idempotencyKey !== null) {
    const ik = String(input.idempotencyKey).trim();
    if (ik.length < 8 || ik.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(ik)) {
      return { ok: false, error: 'idempotencyKey must be 8–128 safe alphanumeric characters.' };
    }
    idempotencyKey = ik;
  }

  return {
    ok: true,
    data: {
      accountHolderName,
      bankName,
      accountNumber,
      maskedAccountNumber: maskBankAccountNumber(accountNumber),
      accountNumberLast4: accountNumber.slice(-4),
      accountNumberHash: hashBankIdentifier(`${accountNumber}::${ifscCode}`),
      ifscCode,
      accountType,
      upiId,
      maskedUpiId: maskUpiId(upiId),
      idempotencyKey,
    },
  };
}

export function validateBankAdminReviewAction(params: {
  currentStatus: BankVerificationStatus;
  action: unknown;
  reason: unknown;
}): {
  ok: boolean;
  nextStatus?: BankVerificationStatus;
  normalizedAction?: Extract<BankReviewAction, 'VERIFY' | 'REJECT' | 'REQUEST_RESUBMISSION'>;
  error?: string;
} {
  const { currentStatus, action, reason } = params;

  if (currentStatus !== 'UNDER_REVIEW' && currentStatus !== 'SUBMITTED') {
    return {
      ok: false,
      error: `Bank submission cannot be reviewed while in status "${currentStatus}".`,
    };
  }

  if (action !== 'VERIFY' && action !== 'REJECT' && action !== 'REQUEST_RESUBMISSION') {
    return {
      ok: false,
      error: 'Review action must be VERIFY, REJECT, or REQUEST_RESUBMISSION.',
    };
  }

  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500) {
    return {
      ok: false,
      error: 'A clear review reason (5–500 characters) is required for every bank review decision.',
    };
  }

  const nextStatus: BankVerificationStatus =
    action === 'VERIFY'
      ? 'VERIFIED'
      : action === 'REJECT'
        ? 'REJECTED'
        : 'RESUBMISSION_REQUIRED';

  return { ok: true, nextStatus, normalizedAction: action };
}
