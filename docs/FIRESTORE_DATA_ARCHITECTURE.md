# FutureZar — Firestore Data Architecture Specification (Phase 2A+)

**Project ID:** `futurezar-b9ba2`  
**Identity Key Standard:** Firebase Auth `uid` is the authoritative identity key across all user-scoped records. Email addresses are **never** used as document IDs.  
**Candidate Business Identifier:** Server-generated sequential `candidateId` (`FZ-CAN-000001`, `FZ-CAN-000002`, ...) minted atomically via `system_counters/candidate_id` inside Cloud Functions.  
**PII Isolation Standard:** Full Aadhaar, PAN, government ID images, and full bank account numbers are **never** stored in ordinary `candidates` documents; sensitive fields are isolated in `candidate_private` (server-only writes) and encrypted Cloud Storage paths.  
**Authorization Authority:** Firebase Authentication Custom Claims (`request.auth.token.role`) only. All collections default to **deny-all** unless explicitly approved and rule-tested.

---

## Collection Specifications (22 Core Collections)

### 1. `users` *(Active — Phase 1/2A)*
- **Document ID Strategy:** `{uid}` (Firebase Auth UID).
- **Required Fields & Types:** `uid: string`, `displayName: string`, `email: string`, `mobile: string`, `emailVerified: boolean`, `createdAt: Timestamp`, `updatedAt: Timestamp`, `accountStatus?: string`, `isSuperAdmin?: boolean`.
- **Owner & Access Permissions:** Owner reads & updates safe fields; internal staff (`hr`, `management`, `admin`, `super_admin`) read; deletes server-only.
- **Server-Controlled Fields:** `uid`, `email`, `emailVerified`, `accountStatus`, `isSuperAdmin`, `createdAt` (never stores authoritative `role` — roles live only in Auth Custom Claims).
- **Candidate-Editable Fields:** `displayName`, `mobile`, `updatedAt`.
- **Relevant Indexes:** Single-field defaults (`email`, `createdAt`).
- **Relationships:** 1:1 with Firebase Auth user and `candidates/{uid}` / `vendors/{uid}` / `corporate_clients/{uid}`.

### 2. `candidates` *(Active — Phase 2A)*
- **Document ID Strategy:** `{uid}` (Firebase Auth UID).
- **Required Fields & Types:** `uid: string`, `candidateId: string` (`FZ-CAN-000001`), `fullName: string`, `email: string`, `mobile: string`, `state: string`, `city: string`, `pinCode: string`, `education: string`, `workPreference: string`, `preferredIndustry: string`, `recordingDevice: { deviceType: 'Android'|'iPhone', brand: string, model: string, customModel: string }`, `termsAccepted: boolean`, `lifecycleState: CandidateLifecycleState`, `approvalStatus: string`, `kycStatus: string`, `agreementStatus: string`, `trainingStatus: string`, `assignedProjectId: string | null`, `approvedWorkHours: number`, `pendingWorkHours: number`, `createdAt: Timestamp`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads/updates allowlisted fields only; `hr` reads & updates screening notes; `management` reads & updates ops notes; `admin`/`super_admin` read & update non-ledger governance fields via Cloud Functions.
- **Server-Controlled Fields:** `uid`, `candidateId`, `email`, `lifecycleState`, `approvalStatus`, `kycStatus`, `verificationStatus`, `agreementStatus`, `trainingStatus`, `assignedProjectId`, `approvedWorkHours`, `pendingWorkHours`, `paymentRate`, `walletBalance`, `adminReviewNotes`, `createdAt`.
- **Candidate-Editable Fields:** `fullName`, `mobile`, `state`, `city`, `pinCode`, `education`, `workPreference`, `preferredIndustry`, `recordingDevice`, `updatedAt`.
- **Relevant Indexes:** `(lifecycleState ASC, createdAt DESC)`, `(state ASC, city ASC, lifecycleState ASC)`.
- **Relationships:** 1:1 with `users/{uid}`, `candidate_private/{uid}`, `wallet_accounts/{uid}`; 1:N with `candidate_status_history`, `project_assignments`, `work_reports`.

### 3. `candidate_private` *(Active Schema — Phase 2A/2B-1)*
- **Document ID Strategy:** `{uid}` (Firebase Auth UID).
- **Required Fields & Types:** `uid: string`, `latestSubmissionId?: string`, `verificationMethod?: string`, `verificationProvider?: string`, `verificationReference?: string`, `maskedIdentifier?: string`, `kycStatus?: string`, `bankName?: string`, `maskedAccountNumber?: string`, `ifscCode?: string`, `maskedUpiId?: string`, `payoutVerified?: boolean`, `updatedAt: Timestamp`.
- **Prohibited Data:** Never stores Aadhaar OTP, Aadhaar biometrics, Aadhaar auth secrets, full 12-digit Aadhaar, raw PAN, or public document download URLs.
- **Owner & Access Permissions:** Owner reads own masked fields; `admin`/`super_admin` read; **all client writes denied (`allow write: if false`)** — strictly Admin SDK / Cloud Functions only.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None directly (submitted via trusted Cloud Function endpoints with validation & masking).
- **Relevant Indexes:** Default document ID lookup only.
- **Relationships:** 1:1 with `candidates/{uid}`.

### 3b. `kyc_submissions`, `kyc_document_metadata` & `kyc_review_history` *(Active — Phase 2B-1)*
- **`kyc_submissions/{submissionId}`:** Server-generated ID; fields: `candidateUid`, `candidateId`, `submissionVersion`, `documentTypes[]`, `verificationMethod`, `verificationProvider`, `verificationReference`, `maskedIdentifier`, `storageObjectPaths[]`, `submissionStatus` (`NOT_STARTED | DRAFT | SUBMITTED | UNDER_REVIEW | RESUBMISSION_REQUIRED | APPROVED | REJECTED`), `submittedAt`, `reviewedAt`, `reviewedBy`, `reviewReason`, `createdAt`, `updatedAt`.
- **`kyc_document_metadata/{documentId}`:** Server-generated ID; fields: `candidateUid`, `submissionId`, `documentType`, `storageObjectPath`, `originalFilename`, `detectedMimeType`, `fileSize`, `uploadStatus`, `malwareScanStatus`, `documentStatus`, `uploadedAt`, `reviewedAt`.
- **`kyc_review_history/{historyId}`:** Immutable append-only; fields: `candidateUid`, `submissionId`, `previousStatus`, `newStatus`, `action`, `reason`, `reviewedBy`, `createdAt`.
- **Permissions:** Owner reads own (`resource.data.candidateUid == uid()`); `admin`/`super_admin` read; **all client writes denied (`allow write: if false`)**. Full security specification in [KYC_SECURITY_ARCHITECTURE.md](./KYC_SECURITY_ARCHITECTURE.md).

### 4. `candidate_status_history` *(Active — Phase 2A)*
- **Document ID Strategy:** Auto-generated Firestore ID (`{historyId}`).
- **Required Fields & Types:** `candidateUid: string`, `candidateId: string`, `previousStatus: string | null`, `newStatus: string`, `actorUid: string`, `actorRole: string`, `reason: string`, `createdAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own history (`resource.data.candidateUid == request.auth.uid`); `hr`, `management`, `admin`, `super_admin` read; **all client writes/updates/deletes denied (`allow write: if false`)** — immutable server append-only.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** Composite index `(candidateUid ASC, createdAt DESC)` (configured in `firestore.indexes.json`).
- **Relationships:** N:1 to `candidates/{candidateUid}`; mirrored to `audit_logs`.

### 5. `agreement_templates` & `agreement_versions` *(Active — Phase 2B-2 Module B)*
- **`agreement_templates/{agreementId}`:** Server-generated ID; fields: `agreementId`, `title`, `agreementType`, `description`, `language`, `applicability` (`roles[]`, `projectIds[]`, `mandatory`, `requireReacceptanceOnNewVersion`), `effectiveDate`, `expiryDate`, `activeVersionId`, `activeVersionNumber`, `latestVersionId`, `latestVersionNumber`, `latestVersionSequence`, `status` (`DRAFT | PUBLISHED | ARCHIVED`), `createdBy`, `updatedBy`, `createdAt`, `updatedAt`, `publishedAt`, `archivedAt`.
- **`agreement_versions/{versionId}`:** Server-generated ID; immutable once `PUBLISHED`; fields: `versionId`, `agreementId`, `versionNumber`, `versionSequence`, `title`, `agreementType`, `description`, `contentBody` (sanitized structured text), `clauses[]`, `effectiveDate`, `expiryDate`, `language`, `applicability`, `contentHash` (SHA-256), `status`, `createdBy`, `updatedBy`, `createdAt`, `updatedAt`, `publishedAt`, `archivedAt`.
- **Owner & Access Permissions:** Authenticated users read `PUBLISHED` records; `admin`/`super_admin` read all; **all client writes denied (`allow write: if false`)**.

### 6. `candidate_agreement_acceptances`, `agreement_acceptance_challenges` & `agreement_admin_history` *(Active — Phase 2B-2 Module B)*
- **`candidate_agreement_acceptances/{candidateUid}_{versionId}`:** Immutable append-only acceptance record storing `acceptanceId`, `candidateUid`, `candidateId`, `agreementId`, `versionId`, `versionNumber`, `contentHash`, `agreementSnapshot`, `acceptedAt`, `otpVerificationStatus`, `challengeId`, `acceptanceStatus`, `idempotencyKey`, `auditMetadata`. Owner reads own; `admin`/`super_admin` read; `allow write: if false`.
- **`agreement_acceptance_challenges/{challengeId}`:** Strictly server-only (`allow read, write: if false`); stores peppered, salted HMAC-SHA256 `otpHash` (`hashAlgorithm: 'hmac-sha256-peppered-v1'`; server pepper stored ONLY in Firebase Secret Manager `AGREEMENT_OTP_HMAC_PEPPER`, never in Firestore or plaintext OTP), `salt`, `expiresAt` (5m), `cooldownUntil` (60s), `attemptCount`, `maxAttempts`, `consumed`, `status`.
- **`agreement_admin_history/{historyId}`:** Immutable Admin CRUD history; `admin`/`super_admin` read; `allow write: if false`.

### 6b. `candidate_bank_private`, `candidate_bank_submissions` & `candidate_bank_review_history` *(Active — Phase 2B-2 Module A)*
- **`candidate_bank_private/{candidateUid}`:** Strictly server-only (`allow read, write: if false`); currently stores plaintext `accountNumberVault` and `upiIdVault` isolated from candidate profile, notifications, and audit logs (**no application-layer encryption yet — Google Cloud KMS envelope encryption is a mandatory production blocker**; full-detail Admin verification access is not yet implemented and must use a separate pre-audited callable).
- **`candidate_bank_submissions/{submissionId}`:** Server-generated ID, immutable masked submissions (`maskedAccountNumber`, `accountNumberLast4`, `ifscCode`, `accountType`, `maskedUpiId`, `submissionStatus`, `manualReviewStatus`, `externalBankVerificationStatus`, `reviewReason`, `idempotencyKey`). Owner reads own; `admin`/`super_admin` read; HR/Management/Vendor/Corporate denied; `allow write: if false`.
- **`candidate_bank_review_history/{historyId}`:** Immutable append-only bank review audit trail. Owner reads own; `admin`/`super_admin` read; `allow write: if false`. See [BANK_UPI_SECURITY_ARCHITECTURE.md](./BANK_UPI_SECURITY_ARCHITECTURE.md) & [AGREEMENT_MANAGEMENT_ARCHITECTURE.md](./AGREEMENT_MANAGEMENT_ARCHITECTURE.md).

### 7. `training_programs` *(Phase 2C)*
- **Document ID Strategy:** Program code (e.g., `trn-household-sop-v1`).
- **Required Fields & Types:** `programId: string`, `title: string`, `industry: string`, `targetHours: number`, `modules: Array<{ id, title, durationHours, mandatory }>`, `passingScore: number`, `isActive: boolean`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Approved+ candidates read; `admin`/`super_admin`/server writes.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(industry ASC, isActive ASC)`.
- **Relationships:** Referenced by `candidate_training` and `projects`.

### 8. `candidate_training` *(Phase 2C)*
- **Document ID Strategy:** `{candidateUid}_{programId}`.
- **Required Fields & Types:** `candidateUid: string`, `programId: string`, `completedHours: number`, `targetHours: number`, `completedModuleIds: string[]`, `assessmentScore: number | null`, `status: 'not_started' | 'in_progress' | 'completed'`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Owner reads own; `hr`/`management`/`admin`/`super_admin` read; completion/scores written by trusted backend only.
- **Server-Controlled Fields:** `completedHours`, `assessmentScore`, `status`, `updatedAt`.
- **Candidate-Editable Fields:** None directly (module check-ins submitted via backend endpoint).
- **Relevant Indexes:** `(candidateUid ASC, status ASC)`.
- **Relationships:** Links `candidates/{uid}` and `training_programs/{programId}`.

### 9. `projects` *(Phase 2C)*
- **Document ID Strategy:** Auto-ID or structured project code (`PRJ-FZ-401`).
- **Required Fields & Types:** `projectId: string`, `corporateClientId: string`, `title: string`, `industry: string`, `workMode: string`, `location: string`, `requiredWorkers: number`, `trainingProgramId: string`, `status: 'draft' | 'open' | 'active' | 'paused' | 'completed'`, `createdAt: Timestamp`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Assigned/eligible candidates read public scope fields; owning corporate client reads own; `management`/`admin`/`super_admin` manage via backend.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(status ASC, industry ASC)`, `(corporateClientId ASC, createdAt DESC)`.
- **Relationships:** Links `corporate_clients`, `training_programs`, `project_assignments`, `payment_rates`.

### 10. `project_assignments` *(Phase 2C)*
- **Document ID Strategy:** `{projectId}_{candidateUid}`.
- **Required Fields & Types:** `projectId: string`, `candidateUid: string`, `candidateId: string`, `vendorUid: string | null`, `assignedByUid: string`, `status: 'assigned' | 'active' | 'paused' | 'completed' | 'removed'`, `targetHours: number`, `assignedAt: Timestamp`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own assignments; vendor reads own team's assignments; `management`/`admin`/`super_admin` manage via backend.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(candidateUid ASC, status ASC)`, `(projectId ASC, status ASC)`.
- **Relationships:** Links `projects` and `candidates`.

### 11. `recording_app_access` *(Phase 2C)*
- **Document ID Strategy:** `{candidateUid}`.
- **Required Fields & Types:** `candidateUid: string`, `accessStatus: 'locked' | 'provisioned' | 'revoked'`, `boundDeviceModel: string`, `boundPlatform: 'Android' | 'iPhone'`, `pairingTokenHash: string`, `maskedPairingCode: string`, `lastSyncAt: Timestamp | null`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Owner reads own non-secret status/masked code; `admin`/`super_admin` read; strictly server-written.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(accessStatus ASC, updatedAt DESC)`.
- **Relationships:** 1:1 with `candidates/{uid}`.

### 12. `work_report_batches` *(Phase 2D — External Company Import Batches)*
- **Document ID Strategy:** Auto-ID (`{batchId}`). Immutable once created; corrections create a new `importRevision`.
- **Required Fields & Types:**
  - `sourceFilename: string`, `sourceCompany: string`, `reportType: 'daily_snapshot' | 'weekly_final'`
  - `snapshotDate: string | null`, `reportingPeriodStart: string | null`, `reportingPeriodEnd: string | null`
  - `periodSemantics: 'unconfirmed' | 'cumulative_period' | 'cumulative_all_time' | 'standalone_period'`
  - `uploadedBy: string` (Admin UID), `uploadedAt: Timestamp`, `sourceFileHash: string` (SHA-256)
  - `importRevision: number`, `supersedesBatchId: string | null`
  - `batchStatus: 'uploaded' | 'validating' | 'validation_failed' | 'pending_metadata_confirmation' | 'ready_for_review' | 'approved' | 'rejected' | 'superseded'`
  - `validationSummary: map` (`totalRows`, `validRows`, `invalidRows`, `duplicateUserRows`, `unmatchedUsers`, `decreasesDetected`, `correctionsDetected`, `missingUsers`, `newUsers`, `missingMetadataFields`, `blockingErrors`, `warnings`)
- **Owner & Access Permissions:** `management`/`admin`/`super_admin` read; strictly server-written via validated Admin import/approval callables (`allow write: if false`). If `snapshotDate` or reporting period dates are missing, approval is blocked until Admin explicitly confirms metadata.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(sourceCompany ASC, reportType ASC, reportingPeriodStart DESC, snapshotDate DESC)`, `(sourceCompany ASC, sourceFileHash ASC)`, `(batchStatus ASC, uploadedAt DESC)`.
- **Relationships:** Parent of immutable raw snapshot/final rows (`work_reports`) and `work_report_revisions`. Full snapshot comparison & weekly reconciliation specification in [EXTERNAL_REPORTING_ARCHITECTURE.md](./EXTERNAL_REPORTING_ARCHITECTURE.md).

### 13. `work_reports` *(Phase 2D — Immutable External Rows & Candidate Period Summaries)*
- **Document ID Strategy:**
  - **Immutable Imported Rows** (`work_reports/{batchId}_{rowNumber}` or auto-ID): preserves the exact external Excel columns verbatim without assuming additivity across batches:
    - `batchId: string`, `sourceCompany: string`, `reportType: 'daily_snapshot' | 'weekly_final'`, `importRevision: number`
    - `snapshotDate: string | null`, `reportingPeriodStart: string | null`, `reportingPeriodEnd: string | null`
    - **Exact External Columns:** `userId: string`, `username: string`, `email: string`, `totalHours: number`, `billableHours: number`, `rejectedHours: number`
    - **Resolution & Comparison Metadata:** `candidateUid: string | null`, `comparisonBaselineBatchId: string | null`, `deltaComputationStatus: string`, `anomalies: string[]`, `createdAt: Timestamp`
  - **Candidate-Level Period Summary** (`candidate_reporting_summaries/{candidateUid}_{sourceCompany}_{reportingPeriodStart}_{reportingPeriodEnd}`): prevents double-counting daily provisional snapshots and weekly finals by maintaining 7 separate metrics:
    - `totalHours: number`, `billableHours: number`, `rejectedHours: number` *(raw active-source values; never summed across cumulative snapshots)*
    - `provisionalHours: number | null` *(latest approved covering daily snapshot; superseded on finalization, never added to `finalApprovedHours`)*
    - `finalApprovedHours: number | null` *(populated solely from active approved `weekly_final` revision)*
    - `pendingReviewHours: number | null` *(only populated when confirmed by company semantics)*
    - `adjustedHours: number` *(signed net sum of authorized `hour_adjustments`)*
    - `periodStatus: 'provisional' | 'finalized'`, `provisionalSupersededByFinal: boolean`, `activeFinalBatchId: string | null`, `activeFinalRevision: number | null`, `updatedAt: Timestamp`
- **Owner & Access Permissions:** Candidate reads own resolved summaries/rows (`candidateUid == uid()`); `management`/`admin`/`super_admin` read; strictly server-written (`allow write: if false`). No earnings/wallet calculation occurs here.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(batchId ASC, userId ASC)`, `(candidateUid ASC, reportingPeriodStart DESC)`, `(sourceCompany ASC, reportType ASC, reportingPeriodStart ASC)`.
- **Relationships:** Links `candidates`, `work_report_batches`, `work_report_revisions`, and `hour_adjustments`.

### 14. `work_report_revisions` *(Phase 2D — Immutable Final Revisions & Reconciliation Log)*
- **Document ID Strategy:** Auto-ID (`{revisionId}`).
- **Required Fields & Types:** `sourceCompany: string`, `reportingPeriodStart: string`, `reportingPeriodEnd: string`, `previousBatchId: string | null`, `newBatchId: string`, `previousRevision: number | null`, `newRevision: number`, `reconciliationSummary: map`, `discrepancies: array`, `actorUid: string`, `actorRole: string`, `reason: string`, `createdAt: Timestamp`.
- **Owner & Access Permissions:** Internal ops/admin read (candidate reads own scoped discrepancy/revision view via backend); strictly immutable server append-only (`allow write: if false`). Never silently overwrites prior weekly final records.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(sourceCompany ASC, reportingPeriodStart DESC, newRevision DESC)`, `(newBatchId ASC)`.
- **Relationships:** Links `work_report_batches` revisions and `audit_logs`.

### 15. `hour_adjustments` *(Active Local Draft — Authorized & Review-Required Adjustments)*
- **Document ID Strategy:** Auto-ID (`{adjustmentId}`).
- **Required Fields & Types:** `candidateUid: string`, `candidateId: string`, `sourceCompany: string`, `reportingPeriodStart: string`, `reportingPeriodEnd: string`, `linkedBatchId: string`, `linkedReconciliationId: string | null`, `linkedRevisionId: string | null`, `deltaHours: number | null`, `amount: number`, `adjustmentType: 'negative_reconciliation_review' | 'manual_hour_adjustment'`, `status: 'under_review' | 'resolved' | 'waived'`, `autoDeduct: false`, `reason: string`, `createdByUid: string`, `approvedByUid: string | null`, `createdAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own; `admin`/`super_admin` read; strictly server-written with mandatory reason and `audit_logs` entry (`allow write: if false`). **Negative reconciliation balances NEVER auto-deduct (`autoDeduct` is strictly `false`).**
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(candidateUid ASC, reportingPeriodStart DESC, createdAt DESC)`.
- **Relationships:** Links `period_reconciliations`, `work_report_batches`, and `candidate_reporting_summaries`.

### 15b. `daily_payment_ledger` *(Active Local Draft — Immutable Daily Provisional Advance Ledger)*
- **Document ID Strategy:** Deterministic idempotency key `{sourceBatchId}_{candidateUid}_{workDate}`.
- **Required Fields & Types:** `candidateUid: string`, `candidateId: string`, `sourceBatchId: string`, `sourceCompany: string`, `workDate: string` (`YYYY-MM-DD`), `reportingPeriodStart: string`, `reportingPeriodEnd: string`, `provisionalHours: number`, `applicableHourlyRate: number`, `rateSnapshotId: string`, `currency: 'INR'`, `provisionalPayableAmount: number`, `paymentType: 'provisional_advance'`, `paymentStatus: 'pending_payout' | 'processing' | 'paid' | 'failed' | 'reversed'`, `paymentReference: string | null`, `paidAt: Timestamp | null`, `createdByUid: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own (`resource.data.candidateUid == uid()`); `admin`/`super_admin` read; strictly server-written (`allow write: if false`).
- **Invariant:** Daily payments are strictly advances against Final Approved Earnings — NEVER counted twice as earnings.

### 15c. `period_reconciliations`, `additional_payables`, `company_reporting_configs` & `snapshot_comparisons` *(Active Local Draft)*
- **`period_reconciliations/{reconciliationId}`:** Immutable per-candidate finalization ledger recording `candidateUid`, `candidateId`, `sourceCompany`, `reportingPeriodStart`, `reportingPeriodEnd`, `finalBatchId`, `finalRevision`, `payableHourSource`, `rawFinalExternalHours`, `finalRatePolicy`, `applicableHourlyRate`, `rateSnapshotId`, `rateOverrideReason`, `historicalRateSnapshots[]`, `dailyProvisionalHours`, `dailyProvisionalEarnings`, `dailyPaymentsPending`, `dailyPaymentsMade` *(strictly `paid` disbursements only)*, `finalApprovedHours`, `finalApprovedEarnings`, `reconciliationDifference`, `additionalPayable`, `adjustmentUnderReview`, `outcome`, `autoDeduct: false`, `recoveryAction`, `reconciledByUid`, `createdAt`.
- **`additional_payables/{payableId}`:** Created only when `reconciliationDifference > 0`; tracks `candidateUid`, `candidateId`, `reconciliationId`, `finalBatchId`, `amount`, `currency: 'INR'`, `status: 'pending_payout' | 'paid'`, `createdAt`.
- **`company_reporting_configs/{companyKey}`:** Server-controlled per-company policy storing `sourceCompany`, `payableHourSource` (`'unconfirmed' | 'billableHours' | 'totalHours' | 'totalMinusRejected'`), `defaultFinalRatePolicy`, `confirmedByUid`, `reason`. Never assumes `billableHours` = payable hours while `'unconfirmed'`.
- **`snapshot_comparisons/{comparisonId}`:** Separate immutable audit output for `daily_snapshot` batch comparisons; stores `currentBatchId`, `previousBatchId`, `deltaComputed`, `deltaStatus` (`'computed_confirmed_cumulative' | 'blocked_unconfirmed_semantics' | 'blocked_period_mismatch' | 'initial_snapshot'`), `summary`, `comparisons[]`.
- **Permissions:** Candidate reads own reconciliations/payables; `management`/`admin`/`super_admin` read configs, comparisons, and reconciliations (`admin`/`super_admin` read payables); **all client writes denied (`allow write: if false`)**.

### 16. `payment_rates` *(Phase 3)*
- **Document ID Strategy:** `{projectId}_{roleTier}` or auto-ID.
- **Required Fields & Types:** `projectId: string`, `currency: 'INR'`, `ratePerApprovedHour: number`, `effectiveFrom: Timestamp`, `effectiveTo: Timestamp | null`, `isActive: boolean`, `createdByUid: string`.
- **Owner & Access Permissions:** Assigned candidates read active rate for their project; `admin`/`super_admin` write via audited backend only.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(projectId ASC, isActive ASC, effectiveFrom DESC)`.
- **Relationships:** Referenced by `projects` and payout calculations.

### 17. `wallet_accounts` *(Phase 3)*
- **Document ID Strategy:** `{candidateUid}` (1:1 with candidate).
- **Required Fields & Types:** `candidateUid: string`, `currency: 'INR'`, `availableBalance: number`, `pendingBalance: number`, `heldBalance: number`, `lifetimeCredited: number`, `lifetimeWithdrawn: number`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own **read-only**; `admin`/`super_admin` read; **all client writes denied (`allow write: if false`)** — mutated solely inside atomic backend transactions.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** Default document ID lookup.
- **Relationships:** 1:1 with `candidates/{uid}`; backed by `wallet_transactions`.

### 18. `wallet_transactions` *(Phase 3)*
- **Document ID Strategy:** Auto-ID (`{txId}`) with idempotency key field.
- **Required Fields & Types:** `candidateUid: string`, `idempotencyKey: string`, `type: 'credit_work' | 'adjustment' | 'debit_withdrawal' | 'reversal'`, `amount: number`, `balanceBefore: number`, `balanceAfter: number`, `referenceType: string`, `referenceId: string`, `status: 'posted'`, `createdAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own; `admin`/`super_admin` read; immutable server append-only (`allow write: if false`).
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(candidateUid ASC, createdAt DESC)`, `(idempotencyKey ASC)`.
- **Relationships:** Ledger backing `wallet_accounts/{uid}` and `withdrawal_requests`.

### 19. `withdrawal_requests` *(Phase 3)*
- **Document ID Strategy:** Auto-ID (`{withdrawalId}`).
- **Required Fields & Types:** `candidateUid: string`, `candidateId: string`, `amount: number`, `currency: 'INR'`, `maskedDestination: string`, `status: 'pending' | 'approved' | 'processing' | 'paid' | 'rejected'`, `reviewedByUid: string | null`, `payoutReference: string | null`, `requestedAt: Timestamp`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Candidate reads own; requests created exclusively through backend callable validating KYC, Bank/UPI, minimum ₹500 threshold, and balance hold; direct client writes denied.
- **Server-Controlled Fields:** 100% of fields (validated on backend submission).
- **Candidate-Editable Fields:** None directly.
- **Relevant Indexes:** `(candidateUid ASC, requestedAt DESC)`, `(status ASC, requestedAt ASC)`.
- **Relationships:** Links `wallet_accounts`, `wallet_transactions`, `candidate_private`.

### 20. `notifications` *(Phase 2B)*
- **Document ID Strategy:** Auto-ID (`{notificationId}`).
- **Required Fields & Types:** `recipientUid: string`, `category: string`, `title: string`, `body: string`, `actionRoute: string | null`, `read: boolean`, `createdAt: Timestamp`, `readAt: Timestamp | null`.
- **Owner & Access Permissions:** Owner reads own and may update **only** `['read', 'readAt']`; creation/deletion strictly server-only.
- **Server-Controlled Fields:** `recipientUid`, `category`, `title`, `body`, `actionRoute`, `createdAt`.
- **Candidate-Editable Fields:** `read`, `readAt` only.
- **Relevant Indexes:** `(recipientUid ASC, createdAt DESC)`, `(recipientUid ASC, read ASC, createdAt DESC)`.
- **Relationships:** Linked to `users/{recipientUid}`.

### 21. `support_tickets` *(Phase 2B)*
- **Document ID Strategy:** Auto-ID (`{ticketId}`).
- **Required Fields & Types:** `ticketNumber: string`, `requesterUid: string`, `requesterRole: string`, `category: string`, `subject: string`, `description: string`, `priority: 'low' | 'medium' | 'high'`, `status: 'open' | 'in_progress' | 'resolved' | 'closed'`, `assignedToUid: string | null`, `createdAt: Timestamp`, `updatedAt: Timestamp`.
- **Owner & Access Permissions:** Requester reads own and creates with forced `status: 'open'`; internal staff triage and resolve.
- **Server-Controlled Fields:** `ticketNumber`, `requesterRole`, `priority`, `assignedToUid`, `status` transitions.
- **Candidate-Editable Fields:** `category`, `subject`, `description` (on create).
- **Relevant Indexes:** `(requesterUid ASC, createdAt DESC)`, `(status ASC, priority DESC, createdAt DESC)`.
- **Relationships:** Linked to `users/{requesterUid}`.

### 22. `audit_logs` *(Active — Phase 1/2A)*
- **Document ID Strategy:** Auto-ID (`{logId}`).
- **Required Fields & Types:** `action: string`, `actorUid: string`, `actorRole: string`, `targetUid: string | null`, `targetCollection: string | null`, `targetId: string | null`, `metadata: map`, `createdAt: Timestamp`.
- **Owner & Access Permissions:** Readable **only** by `super_admin`; **all client writes/updates/deletes denied (`allow write: if false`)** — strictly server append-only.
- **Server-Controlled Fields:** 100% of fields.
- **Candidate-Editable Fields:** None.
- **Relevant Indexes:** `(action ASC, createdAt DESC)`, `(targetUid ASC, createdAt DESC)`.
- **Relationships:** Cross-cutting forensic trail for every privileged action across the platform.

### Supporting Internal Collection: `system_counters` *(Active — Phase 2A)*
- **Document ID Strategy:** Counter key (e.g., `candidate_id`).
- **Fields:** `seq: number`, `updatedAt: Timestamp`.
- **Permissions:** `allow read, write: if false;` — Admin SDK transactional access only for generating sequential IDs (`FZ-CAN-000001`).
