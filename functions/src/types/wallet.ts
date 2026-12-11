export type WithdrawalStatus =
  | 'REQUESTED'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'PROCESSING'
  | 'PAID'
  | 'REJECTED';

export type WalletTransactionType =
  | 'RECONCILIATION_CREDIT'
  | 'DAILY_ADVANCE_RECORD'
  | 'WITHDRAWAL_HOLD'
  | 'WITHDRAWAL_PAID'
  | 'WITHDRAWAL_RELEASE'
  | 'ADMIN_ADJUSTMENT_CREDIT';

export interface WalletAccountSummary {
  candidateUid: string;
  currency: 'INR';
  totalEarningsPaise: number;
  paidAmountPaise: number;
  pendingAmountPaise: number;
  availableBalancePaise: number;
  onHoldBalancePaise: number;
  // Derived display rupee fields (always computed from integer paise)
  totalEarningsInr: number;
  paidAmountInr: number;
  pendingAmountInr: number;
  availableBalanceInr: number;
  onHoldBalanceInr: number;
}
