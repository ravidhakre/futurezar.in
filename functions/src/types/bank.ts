export type BankVerificationStatus =
  | 'NOT_SUBMITTED'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'RESUBMISSION_REQUIRED'
  | 'VERIFIED'
  | 'REJECTED';

export type ExternalBankVerificationStatus =
  | 'NOT_INITIATED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PENDING_PROVIDER'
  | 'VERIFIED_BY_PROVIDER'
  | 'FAILED_PROVIDER';

export type BankAccountType = 'SAVINGS' | 'CURRENT';

export type BankReviewAction =
  | 'SUBMITTED'
  | 'UPDATED'
  | 'MOVED_TO_UNDER_REVIEW'
  | 'VERIFY'
  | 'REJECT'
  | 'REQUEST_RESUBMISSION';

export interface CandidateBankSubmissionInput {
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  accountType?: BankAccountType;
  upiId?: string | null;
  idempotencyKey?: string;
}

export interface SanitizedBankSubmissionInput {
  accountHolderName: string;
  bankName: string;
  accountNumber: string;
  maskedAccountNumber: string;
  accountNumberLast4: string;
  accountNumberHash: string;
  ifscCode: string;
  accountType: BankAccountType;
  upiId: string | null;
  maskedUpiId: string | null;
  idempotencyKey: string | null;
}
