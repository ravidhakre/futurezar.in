# FutureZar — Earnings, Wallet & Withdrawal Architecture (Phase 2E)

## 1. Integer-Paise Financial Precision
- All wallet balances, transactions, receivables, and withdrawal requests store exact integer paise (`1 INR = 100 paise`) via `rupeesToPaise()` and `paiseToRupees()` in `functions/src/domain/walletDomain.ts` to eliminate IEEE-754 floating-point drift.

## 2. Ledger Separation & Reconciliation Integration
- **Candidate Wallet (`wallet_accounts/{candidateUid}`):** Tracks `totalEarningsPaise`, `paidAmountPaise`, `pendingAmountPaise`, `availableBalancePaise`, and `onHoldBalancePaise`. Client writes are strictly denied (`allow write: if false`).
- **Immutable Ledger (`wallet_transactions/{txId}`):** Append-only entries (`RECONCILIATION_CREDIT`, `WITHDRAWAL_HOLD`, `WITHDRAWAL_PAID`, `WITHDRAWAL_RELEASE`) keyed by deterministic idempotency IDs.
- **Separate Company Receivables (`company_receivables/{receivableId}`):** Corporate billing receivables are stored in a dedicated Admin-only collection — completely separated from candidate payable wallet balances.
- **No Auto-Deduction of Negative Differences:** `creditWalletFromReconciliation` credits positive `additionalPayable` only; negative reconciliation adjustments remain in manual review (`autoDeduct: false`).

## 3. Withdrawal System (`withdrawal_requests`)
- **Minimum Withdrawal:** `₹500` (`50000` paise).
- **Eligibility Gates (Server-Enforced):** Candidate must be `Work Active`, `kycStatus === 'APPROVED'`, `bankStatus === 'VERIFIED'`, and hold sufficient `availableBalancePaise`.
- **Atomic Hold & Duplicate Protection:** `requestCandidateWithdrawal` checks for concurrent active requests, uses deterministic doc ID `wd_{uid}_{idempotencyKey}`, atomically transfers `availableBalancePaise -> onHoldBalancePaise`, and logs `WITHDRAWAL_REQUESTED`.
- **Status Transitions:** `REQUESTED` → `UNDER_REVIEW` → `APPROVED` → `PROCESSING` → `PAID` (clears hold, increments `paidAmountPaise`, requires `paymentReference`) or `REJECTED` (atomically refunds `onHoldBalancePaise` back to `availableBalancePaise` with `WITHDRAWAL_RELEASE`).
- **Role Isolation:** Only `admin` / `super_admin` (never `hr`, `management`, `candidate`, or self) may review withdrawals. **No real money transfers occur in local development.**
