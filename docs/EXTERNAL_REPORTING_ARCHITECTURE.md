# FutureZar — External Company Reporting Architecture Specification

**Status:** Phase 2A Reporting, Daily Provisional Advance Ledger & Final Reconciliation Architecture  
**Scope:** External Company Excel Imports (`daily_provisional` / `daily_snapshot` and `weekly_final` / `period_final`), Immutable Daily Payment Ledger, and Period Reconciliation  
**Safety Policy:** All financial writes are strictly server-side through trusted Cloud Functions. No production imports, no live payments, no production deployment, and no Git commit/push during Phase 2A. Original XLSX files are always preserved unmodified.

---

## 1. Confirmed Business Requirements & External Column Contract

1. External partner companies supply **both Daily and Weekly Excel (`.xlsx`) reports**.
2. The referenced file `KVR Dec 1-10 Dump.xlsx` is a **snapshot/cumulative dump**, NOT assumed to be a period-specific incremental daily report.
3. The system **MUST preserve the exact external Excel column names** verbatim in ingestion contracts and immutable raw row storage:
   - `userId`
   - `username`
   - `email`
   - `totalHours`
   - `billableHours`
   - `rejectedHours`

### Strict Financial & Anti-Double-Counting Controls
- **NEVER** add Daily Report hours and Final Report hours together.
- **NEVER** count Daily Payments twice as separate additional earnings — every daily payment is strictly recorded as a **provisional advance** against Final Approved Earnings.
- **NEVER** silently modify or overwrite imported daily or final records; revisions create new immutable batches and `work_report_revisions` entries.
- **NEVER** automatically deduct or recover money from a candidate on a negative reconciliation balance; negative balances ALWAYS create a `review_required` adjustment (`autoDeduct: false`).
- **ALWAYS** preserve historical applicable hourly rate snapshots (`applicableHourlyRate`, `rateSnapshotId`) at approval/settlement time so future rate changes never rewrite history.
- **ALL** financial and reporting ledger writes occur exclusively server-side through trusted Cloud Functions (`allow write: if false` in Firestore Security Rules).

---

## 2. Import Metadata Contract (`work_report_batches`)

Every uploaded Excel file — whether Daily Snapshot or Weekly Final — MUST be stored as an **immutable batch** with the following required metadata fields:

| Field | Type | Description / Enforcement |
| --- | --- | --- |
| `sourceFilename` | `string` | Exact original filename (e.g., `KVR Dec 1-10 Dump.xlsx`). Original file preserved read-only. |
| `sourceCompany` | `string` | Partner/company identifier (e.g., `KVR`). |
| `reportType` | `'daily_snapshot' \| 'weekly_final'` | Explicit import mode. Incoming daily files default to `daily_snapshot` unless explicitly identified otherwise. |
| `snapshotDate` | `string \| null` (`YYYY-MM-DD` / ISO timestamp) | Point-in-time date/timestamp of the external dump. |
| `reportingPeriodStart` | `string \| null` (`YYYY-MM-DD`) | Inclusive start date of the covered reporting window. |
| `reportingPeriodEnd` | `string \| null` (`YYYY-MM-DD`) | Inclusive end date of the covered reporting window. |
| `periodSemantics` | `'unconfirmed' \| 'cumulative_period' \| 'cumulative_all_time' \| 'standalone_period'` | Explicit flag recording whether the company's accumulation semantics for this batch have been confirmed by Admin. Defaults to `'unconfirmed'`. |
| `uploadedBy` | `string` (Auth UID) | Authenticated internal Admin/Ops UID who initiated the import. |
| `uploadedAt` | `Timestamp` (Server) | Server-generated upload timestamp. |
| `sourceFileHash` | `string` (SHA-256 hex) | Cryptographic hash of the raw `.xlsx` binary for tamper detection and duplicate-upload detection. |
| `importRevision` | `number` (integer >= 1) | Monotonic revision number scoped to `(sourceCompany, reportType, reportingPeriodStart, reportingPeriodEnd)` (or snapshot date). Never silently overwrites prior revisions. |
| `supersedesBatchId` | `string \| null` | Points to prior batch/revision when a corrected file is re-uploaded for the same window. |
| `batchStatus` | enum (see Section 2.2) | Controlled server-side workflow status. |
| `validationSummary` | `map` | Structured counts: `totalRows`, `validRows`, `invalidRows`, `duplicateUserRows`, `unmatchedUsers`, `decreasesDetected`, `correctionsDetected`, `missingUsers`, `newUsers`, `missingMetadataFields`, `blockingErrors`, `warnings`. |

### 2.1 Mandatory Metadata Gate (Admin Input Required)
If `snapshotDate`, `reportingPeriodStart`, or `reportingPeriodEnd` are unavailable or ambiguous in the uploaded Excel file:
1. The raw file and parsed rows may be staged in an immutable batch with `batchStatus = 'pending_metadata_confirmation'`.
2. **Approval is strictly blocked** until an authorized Admin explicitly supplies and confirms `snapshotDate`, `reportingPeriodStart`, `reportingPeriodEnd`, and `periodSemantics`.
3. Every Admin metadata confirmation is recorded in `audit_logs` with `actorUid`, timestamp, and reason.

### 2.2 Batch Lifecycle Statuses (`batchStatus`)
```text
uploaded
  -> validating
       -> validation_failed            (schema / corrupt file / duplicate hash conflict)
       -> pending_metadata_confirmation (missing dates, period, or unconfirmed semantics)
       -> ready_for_review             (all metadata confirmed; comparison/reconciliation report generated)
            -> approved                (Admin approved; projects provisional or final metrics)
            -> rejected                (Admin rejected with mandatory reason; preserved immutably)
            -> superseded              (replaced by a newer approved importRevision; preserved immutably)
```

---

## 3. Mode A — Daily Snapshot Import & Snapshot Comparison Rules

### 3.1 Core Ingestion Invariants
1. **Default Mode:** All incoming daily company Excel files are treated as `daily_snapshot` unless their report type is explicitly identified and confirmed otherwise.
2. **Immutability:** Every uploaded snapshot batch (`work_report_batches/{batchId}`) and its parsed row records (`work_report_snapshot_rows/{rowId}`) are **write-once, never mutated or deleted**.
3. **No Naive Summation:** The system **NEVER** sums `totalHours`, `billableHours`, or `rejectedHours` across two or more `daily_snapshot` batches.
4. **Original Column Preservation:** Every row stores the exact parsed external columns (`userId`, `username`, `email`, `totalHours`, `billableHours`, `rejectedHours`), `rowNumber`, and mapped `candidateUid` (`null` if unmatched).

### 3.2 Selecting the Previous Applicable Snapshot
When comparing a new `daily_snapshot` batch `B_curr`, the system locates the single **Previous Applicable Snapshot** `B_prev` using these deterministic criteria:
1. Same `sourceCompany`.
2. `reportType == 'daily_snapshot'`.
3. `batchStatus == 'approved'` (never compare against rejected or failed batches).
4. Same `reportingPeriodStart` (same reporting cycle/window).
5. Highest `snapshotDate` (and highest `importRevision` tie-breaker) strictly earlier than `B_curr` (`B_prev.snapshotDate < B_curr.snapshotDate`, or same `snapshotDate` with `B_prev.importRevision < B_curr.importRevision`).
6. If no `B_prev` exists for the same `reportingPeriodStart`, `B_curr` is tagged `comparisonBaseline: 'initial_snapshot_in_period'`.

### 3.3 Conditional Difference (Delta) Calculation Rule
Differences between `B_curr` and `B_prev`:
- `deltaTotalHours = B_curr.totalHours - B_prev.totalHours`
- `deltaBillableHours = B_curr.billableHours - B_prev.billableHours`
- `deltaRejectedHours = B_curr.rejectedHours - B_prev.rejectedHours`

**CRITICAL GATE:** Deltas are calculated and marked actionable **ONLY WHEN ALL THREE CONDITIONS HOLD**:
1. `B_curr.periodSemantics == 'cumulative_period'` AND `B_prev.periodSemantics == 'cumulative_period'` (confirmed by Admin/company policy — never guessed!).
2. `B_curr.reportingPeriodStart === B_prev.reportingPeriodStart` AND `B_curr.reportingPeriodEnd >= B_prev.reportingPeriodEnd`.
3. Both batches belong to the same `sourceCompany` and have valid non-null dates.

If ANY condition is unmet (e.g., `periodSemantics === 'unconfirmed'` or reporting period changed/reset):
- **Do NOT compute or store incremental deltas as candidate daily work.**
- Store `deltaComputationStatus: 'blocked_unconfirmed_semantics'` (or `'period_boundary_reset'`).
- Present raw snapshot metrics side-by-side for Admin inspection only.

### 3.4 Mandatory Snapshot Anomaly & Drift Detection Rules
Whenever `B_prev` exists, the comparison engine MUST evaluate every external user key (`userId`, with secondary cross-check on normalized `email`) and emit structured flags:

| Anomaly Code | Trigger Condition | System Action |
| --- | --- | --- |
| `DECREASE_DETECTED` | Any of `totalHours`, `billableHours`, or `rejectedHours` is strictly lower in `B_curr` than in `B_prev` within the same reporting period. | Flag row as warning/review-required. **Never clamp negative delta to 0 silently.** Indicates retroactive QA correction, rejection reversal, or unannounced period reset. |
| `CORRECTION_DETECTED` | `totalHours` stayed identical (or changed minimally) while `billableHours` decreased and `rejectedHours` increased (or vice versa). | Record exact before/after tuple for Admin review and audit visibility. |
| `MISSING_USER_DETECTED` | User existed in `B_prev` (with > 0 hours) but is completely absent from `B_curr`. | Flag as missing user. **Never assume 0 hours or auto-delete provisional hours.** Requires Admin verification (deactivated user vs. partial export). |
| `NEW_USER_DETECTED` | User appears in `B_curr` for the first time in this reporting period (absent from `B_prev`). | Flag as newly appearing user; verify mapping to an active FutureZar `candidateUid`. |
| `DUPLICATE_USER_IN_BATCH` | Same `userId` (or same `email`) appears more than once inside the same Excel sheet. | **Block auto-approval** (`validation_failed` or review block) — do not silently sum or drop duplicate rows until company format is verified. |
| `IDENTITY_MISMATCH` | Same `userId` maps to a different `email` or `username` compared to `B_prev` or candidate mapping table. | Flag for Admin review before linking to `candidateUid`. |
| `UNMATCHED_CANDIDATE` | External `userId`/`email` does not match any verified FutureZar candidate record. | Quarantine row in `validationSummary.unmatchedUsers`; do not drop row and do not auto-create candidate accounts. |
| `HOURS_BOUNDARY_WARNING` | `billableHours + rejectedHours > totalHours`, OR any hour field is negative / NaN. | Reject invalid row (`negative`/`NaN`) or flag overflow (`billable + rejected > total`) as blocking validation error. |

---

## 4. Mode B — Weekly Final Import & Reconciliation Rules

### 4.1 Separate Finalization Workflow
- Weekly Final uploads (`reportType: 'weekly_final'`) run through a **dedicated finalization workflow**, completely separate from `daily_snapshot` ingestion.
- Approving a `weekly_final` batch **NEVER deletes, mutates, or erases** prior `daily_snapshot` batches or provisional history.

### 4.2 Anti-Double-Counting Rule (Hard Invariant)
> **INVARIANT:** Daily provisional hours and Weekly Final hours MUST NEVER be added together for the same candidate and reporting period.

How double-counting is structurally prevented:
1. Candidate reporting records are strictly partitioned by `(candidateUid, sourceCompany, reportingPeriodStart, reportingPeriodEnd)` into a single period summary record (`candidate_reporting_summaries/{summaryId}`).
2. While only `daily_snapshot` batches are approved for that period:
   - `provisionalHours` reflects the **latest approved covering daily snapshot** (NOT the sum of daily snapshots).
   - `finalApprovedHours` remains `null` (or `0` with `periodStatus = 'provisional'`).
3. Once a `weekly_final` batch is approved for that period:
   - `periodStatus` transitions to `'finalized'`.
   - `finalApprovedHours` is populated exclusively from the approved `weekly_final` revision (plus any audited `hour_adjustments` tracked separately in `adjustedHours`).
   - Prior `daily_snapshot` values remain archived in `provisionalHours` / `provisionalSnapshotBatchId` as **read-only historical reference**, with `provisionalSupersededByFinal: true`.
   - Any downstream total or Phase 3 payout engine reads **ONLY** `finalApprovedHours + adjustedHours` for finalized periods, and **NEVER** sums `provisionalHours + finalApprovedHours`.

### 4.3 Weekly Final Reconciliation Against Daily Snapshots
Before an Admin can approve a `weekly_final` batch `W_final` covering `[P_start, P_end]`, the reconciliation engine automatically produces a **Reconciliation Report**:

1. **Locate Provisional Baseline:** Find the latest approved `daily_snapshot` batch `B_latest` for the same `sourceCompany` whose window covers or overlaps `[P_start, P_end]`. (Also list all intermediate daily snapshots in that window for audit drill-down.)
2. **Per-Candidate Reconciliation:** For every user in `W_final ∪ B_latest`, compute:
   - `reconciliationDeltaTotal = W_final.totalHours - B_latest.totalHours`
   - `reconciliationDeltaBillable = W_final.billableHours - B_latest.billableHours`
   - `reconciliationDeltaRejected = W_final.rejectedHours - B_latest.rejectedHours`
3. **Discrepancy Classification:**
   - `EXACT_MATCH`: All three metrics match `B_latest` within `0.0001` hours.
   - `PROVISIONAL_INCREASE`: `W_final.billableHours > B_latest.billableHours` (e.g., late QA approvals finalized after last daily dump).
   - `PROVISIONAL_DECREASE`: `W_final.billableHours < B_latest.billableHours` (e.g., post-snapshot QA rejections). Requires Admin acknowledgment before approval.
   - `ONLY_IN_WEEKLY_FINAL`: Candidate present in `W_final` but absent from `B_latest`.
   - `MISSING_FROM_WEEKLY_FINAL`: Candidate present in `B_latest` (> 0 hours) but absent from `W_final`. **Requires explicit Admin resolution before approval.**
   - `PARTIAL_PERIOD_COVERAGE`: `B_latest` did not cover the full `[P_start, P_end]` range (informational flag; expected if last daily dump was earlier than week end).

### 4.4 Immutable Final Revisions (`work_report_revisions`)
If the external company submits a **revised** Weekly Final Excel for a period that was already finalized (e.g., Revision 2 correcting Revision 1):
1. **NEVER silently overwrite** the previous final batch or candidate final record.
2. Create a **new immutable batch** with `importRevision = prevRevision + 1` and `supersedesBatchId = prevFinalBatchId`.
3. Write an immutable `work_report_revisions` record capturing:
   - `previousBatchId`, `newBatchId`, `previousRevision`, `newRevision`
   - Per-candidate before/after diff (`previousValues`, `newValues`, `deltaBillableHours`, `deltaRejectedHours`, `deltaTotalHours`)
   - `actorUid`, `actorRole`, mandatory `reason`, and server `createdAt`.
4. Mark the previous batch `batchStatus = 'superseded'` (retained permanently for audit) and update the active final pointer only upon explicit Admin approval.

### 4.5 Authorized Adjustments (`hour_adjustments`)
If an Admin resolves a reconciliation discrepancy manually (for example, company emails a post-final correction for one candidate without issuing a full Excel):
- Do **NOT** edit the imported Excel row or overwrite `finalApprovedHours` directly.
- Create an immutable `hour_adjustments/{adjustmentId}` record storing:
  - `candidateUid`, `sourceCompany`, `reportingPeriodStart`, `reportingPeriodEnd`
  - `linkedBatchId`, `linkedRevisionId`
  - `deltaHours` (signed number: positive or negative)
  - `reason` (mandatory, 10–500 chars)
  - `approvedByUid`, `approvedByRole` (`admin` or `super_admin` only), `createdAt` (server timestamp)
- Also write a corresponding `audit_logs` record.
- Reflect the net sum strictly in `adjustedHours` (kept separate from `finalApprovedHours` so raw company-approved hours vs. FutureZar-authorized adjustments remain transparent).

---

## 5. Candidate-Level Reporting Metric Definitions

Each candidate reporting period summary (`candidate_reporting_summaries`) maintains **seven distinct, non-conflated metrics**:

| Metric | Source of Truth | Additive Across Batches? | Rules |
| --- | --- | --- | --- |
| `totalHours` | Raw external Excel column (`totalHours`) from the active snapshot/final batch for this period | **NO** | Preserved verbatim from active source row. Never summed across cumulative snapshots. |
| `billableHours` | Raw external Excel column (`billableHours`) from the active snapshot/final batch for this period | **NO** | Preserved verbatim from active source row. Never summed across cumulative snapshots. |
| `rejectedHours` | Raw external Excel column (`rejectedHours`) from the active snapshot/final batch for this period | **NO** | Preserved verbatim from active source row. Never summed across cumulative snapshots. |
| `provisionalHours` | Latest approved `daily_snapshot` `billableHours` (only when snapshot semantics are confirmed for the period) | **NO** | Informational/provisional only. Marked superseded once `weekly_final` is approved; NEVER added to `finalApprovedHours`. |
| `finalApprovedHours` | Active approved `weekly_final` revision's `billableHours` for the period | Across *disjoint* finalized periods only | `null` while period is provisional; populated only by approved `weekly_final`. |
| `pendingReviewHours` | Explicitly reported pending hours **only if confirmed by company semantics** | **NO** | Defaults to `null` (not assumed) until company confirms whether `totalHours - billableHours - rejectedHours` represents pending QA review. |
| `adjustedHours` | Net sum of authorized `hour_adjustments` records linked to this period | Sum of adjustments for this period only | Always tracked separately from `finalApprovedHours`; backed by immutable `hour_adjustments` + `audit_logs`. |

---

## 6. Unconfirmed Business Semantics (Pending Sample Inspection & Owner Confirmation)

Per the strict rule *"Do not assume business semantics that are not established by the sample"*, the following items are **explicitly NOT assumed** and must be verified against the actual `KVR Dec 1-10 Dump.xlsx` file and company confirmation before coding company-specific parsing defaults:

1. **Sample File Inspection (`KVR Dec 1-10 Dump.xlsx`):**
   - Exact worksheet name(s), header row number, and exact header casing/spacing (`userId` vs `User ID` vs `user_id`, etc.).
   - Whether numeric hour columns are stored as decimal hours (e.g., `12.5`), `HH:MM:SS` duration strings, Excel serial time fractions, or minutes.
   - Whether the sheet contains footer summary/totals rows, blank rows, or duplicate `userId` entries.
2. **Accumulation Boundary Semantics:**
   - Does `KVR Dec 1-10 Dump.xlsx` reset on a weekly boundary (e.g., Monday–Sunday), monthly boundary (1st of month), or is it an all-time cumulative dump?
   - For subsequent daily dumps (e.g., Dec 11), does the file represent Dec 1–11 cumulative, or Dec 11 standalone?
3. **Meaning of `totalHours - (billableHours + rejectedHours)`:**
   - If `billableHours + rejectedHours < totalHours` in the sample, does the remainder strictly represent `pendingReviewHours` (awaiting company QA), or can it include idle/non-payable/training time?
4. **Candidate Mapping Key:**
   - Is `userId` in the external Excel a permanent unique external worker ID mapped to FutureZar `candidateUid` (recommended primary join key via an external identity mapping), or should `email` be used as primary/secondary match?
5. **Weekly Final Cadence:**
   - What exact weekday-to-weekday boundary defines a Weekly Final period (e.g., Mon–Sun IST vs. Sun–Sat UTC), and how are cross-month weeks split?

---

## 8. Daily Provisional Payment Ledger & Final Reconciliation Workflow

### 8.1 Daily Classification, Configurable Hour Mapping & Payment Lifecycle Controls

#### A. Strict Daily Report Classification (`daily_provisional` vs. `daily_snapshot`)
1. **`daily_provisional` (Work-Date-Specific Daily Report):**
   - Company supplies the previous working day's report on the next day (`workDate = T - 1`).
   - Requires a confirmed `workDate` within `[reportingPeriodStart, reportingPeriodEnd]`.
   - ONLY `daily_provisional` batches may be approved via `approveDailyReportBatch` to generate provisional payout ledger entries.
2. **`daily_snapshot` (Separate Cumulative / Point-in-Time Snapshot Comparison):**
   - Strictly isolated from `approveDailyReportBatch` (attempting to approve a `daily_snapshot` for direct daily payouts is rejected with `failed-precondition`).
   - Compared exclusively through `compareDailySnapshotBatch` (`snapshot_comparisons` collection).
   - **Never calculates snapshot deltas** unless `periodSemantics === 'cumulative_period'` is explicitly confirmed on **both** the current and previous applicable snapshots and both share the same `sourceCompany` and `reportingPeriodStart`. When semantics are `'unconfirmed'`, `deltaComputed = false` and all delta fields remain `null` while safe anomaly detection still runs.

#### B. Two-Step Payment Lifecycle (Approval vs. Actual Disbursement)
1. **Report Approval (`approveDailyReportBatch`):**
   - Creates immutable provisional payable entries in `daily_payment_ledger` with `paymentStatus = 'pending_payout'` and increments `dailyPaymentsPending`.
   - **NEVER increments `dailyPaymentsMade`** on report approval.
2. **Actual Disbursement (`recordDailyPaymentDisbursement`):**
   - Separate idempotent Admin-SDK operation transitioning `pending_payout` → `paid` with `paymentReference` and server `paidAt`.
   - **`dailyPaymentsMade` includes ONLY successfully recorded actual disbursements (`paymentStatus === 'paid'`)**, never `pending_payout`, `processing`, `failed`, or `reversed` amounts.

#### C. Configurable Candidate Payable-Hour Mapping
- **NEVER assumes `billableHours` automatically equals candidate payable hours.**
- All 6 original external columns (`userId`, `username`, `email`, `totalHours`, `billableHours`, `rejectedHours`) are preserved verbatim on `work_reports` and copied as `rawExternalHours` / `rawFinalExternalHours` on ledger and reconciliation records.
- Payable hours are derived strictly from an explicitly configured company policy (`company_reporting_configs/{companyKey}`, set via `configureCompanyReportingPolicy`) or explicit Admin-confirmed `payableHourSource` (`billableHours` | `totalHours` | `totalMinusRejected`).
- If `payableHourSource` is `'unconfirmed'` (the default), both `approveDailyReportBatch` and `approveFinalReportAndReconcile` reject with `failed-precondition`.

### 8.2 Immutable Daily Payment Ledger (`daily_payment_ledger/{entryId}`)
Every daily payment record MUST store:
- `candidateUid` and `candidateId`
- `sourceBatchId` (immutable link to the approved `daily_provisional` report batch)
- `workDate` (`YYYY-MM-DD`, linked to actual working day)
- `reportingPeriodStart` and `reportingPeriodEnd`
- `rawExternalHours` (`totalHours`, `billableHours`, `rejectedHours`) and `payableHourSource`
- `provisionalHours`
- `applicableHourlyRate` and `rateSnapshotId` (historical rate snapshot)
- `provisionalPayableAmount` (`round2(provisionalHours × applicableHourlyRate)`)
- `paymentType: 'provisional_advance'` (treated as an advance against final approved earnings, never additional earnings)
- `paymentStatus` (`'pending_payout' | 'processing' | 'paid' | 'failed' | 'reversed'`)
- `paymentReference` and `paidAt` timestamp
- `idempotencyKey` (`{sourceBatchId}_{candidateUid}_{workDate}`)

### 8.3 Final Approved Hours Reconciliation & Historical Rate Governance
When the company supplies the authoritative final report (`reportType: 'weekly_final'` or `'period_final'`):
- Daily report batches and `daily_payment_ledger` entries are **NEVER overwritten or deleted**.
- **Historical Rate Snapshot Preservation & Final Rate Resolution Policy (`finalRatePolicy`):**
  - Every unique `{ rateSnapshotId, applicableHourlyRate, workDates[] }` from the period's `daily_payment_ledger` is preserved verbatim in `historicalRateSnapshots` on `period_reconciliations` and `candidate_reporting_summaries`.
  - **`period_locked_rate` (default):** Automatically applies and verifies the single consistent historical daily rate snapshot for that period. If zero historical snapshots exist or if multiple different historical rates occurred mid-period (or if a conflicting rate is passed), reconciliation blocks with `failed-precondition` so Admin cannot accidentally misprice the period.
  - **`explicit_period_final_rate`:** Allows Admin to specify the authoritative final `applicableHourlyRate` + `rateSnapshotId` (requiring an explicit `rateOverrideReason` whenever it differs from any preserved historical daily snapshot).
- **Strict Actual-Disbursement Deduction Formula:**
  $$\text{Final Approved Earnings} = \text{Final Approved Hours} \times \text{Resolved Applicable Rate}$$
  $$\text{Net Payable (Reconciliation Difference)} = \text{Final Approved Earnings} - \text{Actual Daily Payments Made (paid only)}$$

| Reconciliation Difference | Outcome Status | System Action |
| --- | --- | --- |
| `> 0` (Positive) | `additional_payable` | Creates immutable `additional_payables` record for the exact positive difference. |
| `= 0` (Zero) | `reconciled` | Marks candidate period reconciled (`additionalPayable = 0`, `adjustmentUnderReview = 0`). |
| `< 0` (Negative) | `adjustment_under_review` | Creates immutable `hour_adjustments` review record (`status: 'under_review'`, `autoDeduct: false`, `recoveryAction: 'manual_review_only'`). **NEVER automatically deducts or recovers funds from the candidate.** |

### 8.4 Dashboard Separate Display Contract (8 Required Values)
Candidate and Management dashboards MUST display these 8 values separately (never conflated or double-counted):
1. **Daily Provisional Hours**
2. **Daily Provisional Earnings**
3. **Daily Payments Made** *(Advances already paid against final earnings)*
4. **Final Approved Hours**
5. **Final Approved Earnings**
6. **Reconciliation Difference** *(Final Approved Earnings − Daily Payments Made)*
7. **Additional Payable**
8. **Adjustment Under Review**

