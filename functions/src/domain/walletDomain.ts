import type { WithdrawalStatus } from '../types/wallet';

/**
 * Strict integer-paise financial math utilities (zero floating-point drift).
 */
export const MIN_WITHDRAWAL_PAISE = 50000; // ₹500.00 minimum withdrawal
export const MAX_SINGLE_WITHDRAWAL_PAISE = 50000000; // ₹5,00,000.00 safety ceiling per request

export function rupeesToPaise(amountInr: number): number {
  if (!Number.isFinite(amountInr)) {
    throw new Error('Financial amount must be a finite number.');
  }
  return Math.round(amountInr * 100);
}

export function paiseToRupees(amountPaise: number): number {
  if (!Number.isInteger(amountPaise)) {
    throw new Error('Paise amount must be an exact integer.');
  }
  return Math.round(amountPaise) / 100;
}

export function computeNetReconciliationPaise(params: {
  finalApprovedHours: number;
  hourlyRateInr: number;
  dailyPaymentsMadeInr: number;
}): {
  finalEarningsPaise: number;
  dailyPaymentsMadePaise: number;
  netPayablePaise: number;
  additionalPayablePaise: number;
  negativeAdjustmentUnderReviewPaise: number;
  autoDeduct: false;
} {
  const ratePaise = rupeesToPaise(params.hourlyRateInr);
  const finalEarningsPaise = Math.round(params.finalApprovedHours * ratePaise);
  const dailyPaymentsMadePaise = rupeesToPaise(params.dailyPaymentsMadeInr);
  const netPayablePaise = finalEarningsPaise - dailyPaymentsMadePaise;

  return {
    finalEarningsPaise,
    dailyPaymentsMadePaise,
    netPayablePaise,
    additionalPayablePaise: netPayablePaise > 0 ? netPayablePaise : 0,
    // Negative differences go strictly to manual review; NEVER auto-deducted from wallet!
    negativeAdjustmentUnderReviewPaise: netPayablePaise < 0 ? Math.abs(netPayablePaise) : 0,
    autoDeduct: false,
  };
}

export function validateWithdrawalRequestAmount(amountInrRaw: unknown): {
  ok: boolean;
  amountPaise?: number;
  error?: string;
} {
  const num = Number(amountInrRaw);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, error: 'Withdrawal amount must be a positive number.' };
  }
  const amountPaise = Math.round(num * 100);
  if (amountPaise < MIN_WITHDRAWAL_PAISE) {
    return { ok: false, error: 'Minimum withdrawal amount is ₹500 (50000 paise).' };
  }
  if (amountPaise > MAX_SINGLE_WITHDRAWAL_PAISE) {
    return { ok: false, error: 'Withdrawal amount exceeds single-request maximum limit.' };
  }
  return { ok: true, amountPaise };
}

const ALLOWED_WITHDRAWAL_TRANSITIONS: Record<WithdrawalStatus, WithdrawalStatus[]> = {
  REQUESTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED'],
  APPROVED: ['PROCESSING', 'PAID', 'REJECTED'],
  PROCESSING: ['PAID', 'REJECTED'],
  PAID: [],
  REJECTED: [],
};

export function canTransitionWithdrawalStatus(
  from: WithdrawalStatus,
  to: WithdrawalStatus
): boolean {
  return (ALLOWED_WITHDRAWAL_TRANSITIONS[from] || []).includes(to);
}
