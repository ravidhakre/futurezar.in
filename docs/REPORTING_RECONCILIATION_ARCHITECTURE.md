# FutureZar — External Reporting, Daily Provisional Advances & Final Reconciliation Architecture

See also detailed sample analysis in [EXTERNAL_REPORTING_ARCHITECTURE.md](./EXTERNAL_REPORTING_ARCHITECTURE.md).

## 1. Strict Separation of Report Types
- **`daily_snapshot`:** Cumulative/point-in-time dumps stored immutably. Compared via `compareDailySnapshotBatch` ONLY when cumulative semantics are explicitly confirmed; never added together and never generates daily payouts.
- **`daily_provisional`:** Work-date-specific daily reports (next-day reporting). Admin approval (`approveDailyReportBatch`) generates `daily_payment_ledger` entries (`paymentStatus: 'pending_payout'`).
- **`weekly_final` / `period_final`:** Authoritative final approved hours report (`approveFinalReportAndReconcile`). Never overwrites daily records; creates immutable `work_report_revisions`.

## 2. Exact Source Column Preservation & Configurable Hour Mapping
- Preserves exact external columns verbatim: `userId`, `username`, `email`, `totalHours`, `billableHours`, `rejectedHours`.
- Never assumes `billableHours === candidatePayableHours`. Per-company `company_reporting_configs` requires Admin confirmation (`billableHours` | `totalHours` | `totalMinusRejected`; `'unconfirmed'` blocks financial approval).

## 3. Payment Lifecycle & Final Reconciliation Invariants
- Actual disbursements are recorded via a separate idempotent operation (`recordDailyPaymentDisbursement`). Only entries with `paymentStatus === 'paid'` count toward `dailyPaymentsMade`.
- Final reconciliation formula:
  - `Final Approved Earning = Final Approved Hours × Applicable Historical Rate`
  - `Net Payable = Final Approved Earning − Actual Daily Payments Made`
  - Positive balance → `additional_payables` (eligible for idempotent integer-paise wallet credit via `creditWalletFromReconciliation`).
  - Zero balance → marked reconciled.
  - Negative balance → `hour_adjustments` (`status: 'under_review'`, `autoDeduct: false`) — **NEVER automatically deducted or recovered from the candidate**.
