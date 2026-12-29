# FutureZar — Database Architecture (Cloud Firestore)

**Database:** Cloud Firestore (`futurezar-b9ba2`, Standard Edition, Spark-Compatible)  
**Design Principle:** Additive, normalized collections with deterministic IDs for idempotency/locking, immutable audit trails, and zero binary payloads stored in Firestore.

---

## 1. Existing Active Collections (Preserved Without Breaking Changes)

### 1.1 Identity, Roles & Core Profiles
- `users/{uid}` — Core user metadata (`uid`, `displayName`, `email`, `mobile`, `emailVerified`, timestamps). Never a role authority.
- `candidates/{uid}` — Contributor profile (doc ID == Firebase Auth UID). Includes newly added backward-compatible fields: `country`, `countryCode`, `dialCode`, `nationalMobile`, `mobileE164`, `preferredLanguage`, `recordingDevice` (`Smartphone` or `Other` multi-equipment), `preferredIndustry`, `customIndustry`.
- `candidate_private/{uid}` — Restricted private candidate details (owner + authorized admin/finance).
- `candidate_payout_profiles/{uid}` — Masked/private PAN & Bank details (strictly owner + Finance/Super Admin read).
- `staff_profiles/{uid}` — Super-Admin-authored active staff records (`staffRole`, `permissions[]`, `status`).
- `custom_roles/{roleId}`, `teams/{teamId}`, `tasks/{taskId}`, `task_history/{historyId}`, `candidate_assignments/{assignmentId}`.

### 1.2 Partners & Corporate Onboarding
- `vendor_applications/{appId}`, `vendor_application_locks/{uid}`, `vendor_application_history/{id}`, `approved_vendors/{uid}`, `vendors/{vendorId}`, `vendor_team_members/{id}`, `vendor_tasks/{id}`, `vendor_work_reports/{id}`, `vendor_email_logs/{id}`.
- `corporate_applications/{appId}`, `corporate_application_locks/{uid}`, `corporate_application_history/{id}`, `approved_corporate_clients/{uid}`, `corporate_clients/{clientId}`, `corporate_project_requests/{requestId}`.

### 1.3 Client Recording Workflow (Preserved)
- `work_report_batches/{batchId}`, `work_reports/{reportId}`, `work_report_revisions/{id}`, `unmatched_work_reports/{id}`.
- `recording_app_config/{configId}`, `recording_instructions/{instructionId}` (22-language guides).
- `wallet_accounts/{uid}`, `wallet_transactions/{txId}`, `withdrawal_requests/{id}`, `withdrawal_locks/{uid}` (enforces ₹1,000 min + single active request).

### 1.4 FutureZar Dataset Recording, Upload, QC & Library
- `dataset_projects/{projectId}` (`ownershipType`: `CLIENT_PROJECT` | `FUTUREZAR_OWNED_DATASET`).
- `dataset_tasks/{taskId}` (per-task duration, resolution, orientation, quality profile, restriction policy, `taskVersion`).
- `dataset_task_assignments/{assignmentId}` (`{taskId}_{candidateUid}`, per-candidate `restrictionOverrides`, submission lock status).
- `dataset_upload_sessions/{sessionId}` (Worker-only B2 Single PUT & Multipart upload tracking, optimistic concurrency `_updateTime`).
- `dataset_video_submissions/{submissionId}` (B2 object keys, actual decoded duration, smart quality report, QC review status, QC staff assignment, revision history).
- `dataset_qc_history/{id}`, `qc_assignment_history/{id}`, `task_translations/{taskId}_v{n}_{lang}`.

### 1.5 Configuration & Immutable Governance
- `system_config/recording_restriction_presets`, `system_config/video_upload_settings` (10 GB default), `system_config/qc_assignment_state`, `system_config/{configId}`.
- `audit_logs/{logId}`, `platform_activity_logs/{logId}`, `notifications/{id}`, `support_tickets/{id}`, `support_ticket_messages/{id}`.

---

## 2. New Additive Collections Required (Phases 1–8)

### 2.1 Public Website & Configurable CMS Settings (Phase 1 & Phase 5)
| Collection / Doc | Document ID | Key Fields | Access |
|---|---|---|---|
| `public_site_config/footer` | `footer` | `contactEmail` (`contact@thefuturezar.ai`), `socialLinks: { instagram, x, youtube, facebook, linkedin }`, `updatedByUid`, `updatedAt` | Public Read; Super Admin Write |
| `public_site_config/pricing` | `pricing` | `tiers[]` (Sample Data, Pilot Collections, Enterprise Programs — descriptions, feature bullets, CTA routing, active flag) | Public Read; Super Admin Write |
| `public_site_config/countries_languages` | `countries_languages` | Country-to-language overrides, enabled languages, default fallback | Public Read; Super Admin Write |

### 2.2 Client Marketplace, Sample Library & Inquiries (Phase 2)
| Collection | Document ID | Key Fields | Access |
|---|---|---|---|
| `customer_profiles/{uid}` | Firebase Auth UID | `uid`, `fullName`, `companyName`, `businessEmail`, `country`, `countryCode`, `dialCode`, `nationalMobile`, `mobileE164`, `emailVerified`, `accountStatus` (`ACTIVE`\|`SUSPENDED`), `preferredLanguage`, `createdAt`, `updatedAt` | Owner Read/Edit (non-protected); Admin/Super Admin Read/Manage |
| `marketplace_categories/{categoryId}` | Slug ID | `name`, `slug`, `description`, `displayOrder`, `basePricePerHour`, `currency`, `bulkDiscounts[]`, `pilotPricing`, `enterpriseNotes`, `isActive` | Authenticated Customer & Admin Read; Super Admin Write |
| `marketplace_datasets/{datasetId}` | Auto ID | `name`, `categoryId`, `categoryName`, `description`, `availableHours`, `resolution`, `fileFormats[]`, `totalStorageBytes`, `languages[]`, `recordingSpecs`, `annotationAvailable`, `annotationDetails`, `pricingSummary`, `samplePreviewAllowed`, `availabilityStatus` (`DRAFT`\|`PUBLISHED`\|`ARCHIVED`), `sampleAssets[]` (`assetId`, `type`: `video`\|`image`, `b2SampleKey`, `durationSec`, `caption`), `deliverableCount` | Customer Read ONLY when `availabilityStatus == 'PUBLISHED'` (never includes full-dataset B2 keys); Super Admin Write |
| `marketplace_dataset_files/{fileId}` | Auto ID | `datasetId`, `version`, `fileName`, `b2ObjectKey`, `fileSizeBytes`, `mimeType`, `sha256`, `categoryId`, `uploadedByUid`, `createdAt` | **Worker & Super Admin ONLY** (Customers NEVER read raw B2 keys) |
| `customer_inquiries/{inquiryId}` | Auto ID | `inquiryRef` (`FZ-INQ-...`), `customerUid`, `customerEmail`, `companyName`, `categoryId`, `categoryName`, `datasetId`, `tierInterest` (`SAMPLE`\|`PILOT`\|`ENTERPRISE`), `requiredHoursRange`, `requiredFormat`, `resolution`, `annotationRequirements`, `additionalRequirements`, `status` (11 lifecycle states), `assignedAdminUid`, `createdAt`, `updatedAt` | Owner Create/Read own; Admin/Super Admin Read/Update |
| `customer_inquiry_messages/{msgId}` | Auto ID | `inquiryId`, `customerUid`, `senderUid`, `senderRole`, `body`, `createdAt` | Inquiry Owner + Admin Read/Create |
| `customer_quotations/{quotationId}` | Auto ID | `quotationRef` (`FZ-QTN-...`), `inquiryId`, `customerUid`, `categoryId`, `datasetId`, `hoursQuoted`, `unitPricePerHour`, `subtotal`, `discountAmount`, `taxAmount`, `totalAmount`, `currency`, `validUntil`, `datasetSpecs`, `commercialTerms`, `status` (`DRAFT`\|`SENT`\|`ACCEPTED`\|`EXPIRED`\|`CANCELLED`), `createdByUid`, `createdAt` | Customer Read own (`SENT`+); Super Admin/Finance Manage |
| `customer_meetings/{meetingId}` | `cal_{inviteeUuid}` | `customerUid`, `inquiryId`, `inquiryRef`, `datasetId`, `companyName`, `calendlyEventUri`, `calendlyInviteeUri`, `inviteeName`, `inviteeEmail`, `customerTimezone`, `startTimeUtc`, `endTimeUtc`, `joinUrl`, `rescheduleUrl`, `cancelUrl`, `status` (`SCHEDULED`\|`RESCHEDULED`\|`CANCELLED`\|`COMPLETED`\|`NO_SHOW`), `previousMeetingId`, `rescheduledToMeetingId`, `remindersSent`, `adminNotes`, `associationSource`, `createdAt`, `updatedAt` | Owner Read own; Admin Read & update `adminNotes`/post-call outcome; Worker Webhook Write (full schema in [CALENDLY_INTEGRATION_ARCHITECTURE.md](file:///e:/Websites/Clients/futurezar.in/CALENDLY_INTEGRATION_ARCHITECTURE.md)) |
| `customer_meeting_history/{historyId}` | Auto ID | `meetingId`, `customerUid`, `inquiryId`, `eventType`, `actorRole`, `details`, `createdAt` | Owner Read own; Admin Read; **Immutable Worker-only Create** |
| `calendly_webhook_events/{eventId}` | Calendly Event ID | `eventType`, `signatureVerified`, `meetingId`, `receivedAtUtc` | **Worker ONLY** (webhook idempotency & replay guard) |

### 2.3 Payments, Orders & Dataset Entitlements (Phase 2.7–2.8)
| Collection | Document ID | Key Fields | Access |
|---|---|---|---|
| `payment_orders/{orderId}` | Auto ID | `orderRef` (`FZ-ORD-...`), `orderType` (`DATASET_PURCHASE`\|`PAN_VERIFICATION_RETRY`), `payerUid`, `quotationId`, `inquiryId`, `datasetId`, `amount`, `currency`, `gatewayProvider`, `gatewayOrderId`, `gatewayPaymentId`, `paymentLinkUrl`, `status` (`PENDING`\|`PAID_VERIFIED`\|`FAILED`\|`REFUNDED`\|`EXPIRED`), `verifiedByWebhookAt`, `webhookEventId`, `createdAt` | Payer Read own; Admin/Finance Read; **Worker Webhook ONLY Write `PAID_VERIFIED`** |
| `payment_webhook_events/{eventId}` | Gateway Event ID | `provider`, `eventId`, `orderId`, `signatureVerified`, `processedAt`, `payloadHash` | **Worker ONLY** (idempotency & replay guard) |
| `dataset_entitlements/{entitlementId}` | `{customerUid}_{datasetId}_{orderId}` | `customerUid`, `datasetId`, `categoryId`, `orderId`, `quotationId`, `allowedFileIds[]`, `datasetVersion`, `status` (`ACTIVE`\|`REVOKED`\|`EXPIRED`), `maxDownloads`, `downloadCount`, `expiresAt`, `grantedByUid`, `grantedAt`, `revokedAt` | Owner Read own; Admin Manage; Worker enforces & increments count |
| `dataset_download_logs/{logId}` | Auto ID | `entitlementId`, `customerUid`, `datasetId`, `fileId`, `datasetVersion`, `ipHash`, `userAgent`, `signedUrlIssuedAt`, `expiresAt` | Owner Read own; Admin Read; **Immutable Worker-only Create** |

### 2.4 Careers & Recruitment (Phase 3)
| Collection | Document ID | Key Fields | Access |
|---|---|---|---|
| `career_jobs/{jobId}` | Auto ID | `title`, `department`, `location`, `employmentType`, `salaryRange`, `experienceRequired`, `qualifications`, `shortDescription`, `fullDescription`, `deadline`, `status` (`DRAFT`\|`PUBLISHED`\|`ARCHIVED`), `publishedAt`, `createdByUid`, `updatedAt` | Public Read ONLY when `status == 'PUBLISHED'`; Super Admin / HR Manager Write |
| `career_otp_challenges/{challengeId}` | Auto ID | `jobId`, `emailLower`, `otpHash`, `attempts`, `maxAttempts` (`5`), `expiresAt`, `verifiedAt`, `consumedAt` | **Worker ONLY** (never readable by clients) |
| `career_applications/{appId}` | Auto ID | `applicationRef` (`FZ-JOB-...`), `jobId`, `jobTitle`, `fullName`, `email`, `countryCode`, `dialCode`, `nationalMobile`, `mobileE164`, `linkedinUrl`, `relevantExperience`, `resumeB2Key`, `resumeFileName`, `resumeMimeType`, `resumeSizeBytes`, `emailVerifiedByOtp: true`, `status` (`NEW`\|`UNDER_REVIEW`\|`SHORTLISTED`\|`INTERVIEW_SCHEDULED`\|`SELECTED`\|`REJECTED`), `reviewerNotes`, `createdAt`, `updatedAt` | **Worker Create (post-OTP only)**; Super Admin / HR Read & Update status |

### 2.5 Email System & Contributor Verification (Phase 6 & Phase 7)
| Collection | Document ID | Key Fields | Access |
|---|---|---|---|
| `system_config/email_settings` | `email_settings` | **Stage 2 Active Locally (Non-Secret):** `enabled`, `defaultLanguage` (`en`\|`hi`), `disabledTemplates[]`, `disabledSenders[]`, `updatedAtIso`, `updatedByEmail` (uses existing `system_config/{configId}` Super Admin write / Admin read rule; NEVER stores API secrets) | Admin Read; Super Admin Write; Worker Read |
| `email_dispatch_logs/{logId}` | `eml_{ts}_{rand}` | **Stage 2 Active Locally:** `templateKey`, `language`, `senderAlias`, `senderEmail`, `recipientMasked`, `workflowRef`, `idempotencyKey`, `provider`, `providerMessageId`, `status` (`SENT`\|`FAILED`\|`EMAIL_PROVIDER_NOT_CONFIGURED`\|`DISABLED_BY_ADMIN`), `attemptCount`, `retryable`, `failureReason` (sanitized), `actorUid`, `actorRole`, `createdAtIso` | **Worker-only Write & Admin API Read (`GET /api/email/logs`)** |
| `email_idempotency/{keyHash}` | `idem_{sha256}` | **Stage 2 Active Locally:** `status`, `provider`, `messageId`, `templateKey`, `recipientMasked`, `sentAtIso` | **Worker ONLY** (duplicate send guard) |
| `email_rate_limits/{bucketId}` | `rl_{sha256}` | **Stage 2 Active Locally:** `count`, `windowBucket`, `windowSeconds`, `expiresAtIso`, `updatedAtIso` | **Worker ONLY** (fixed-window rate limit counter) |
| `email_templates/{templateKey}` *(future CMS override)* | e.g., `customer_quotation` | Planned future Admin CMS custom copy overrides (currently code-managed in `workers/futurezar-api/src/emailTemplates.js`) | Super Admin Read/Write; Worker Read |
| `verification_attempts/{attemptId}` | Auto ID | `candidateUid`, `verificationType` (`PAN`\|`BANK`), `attemptNumber` (`1..5`), `provider`, `outcome` (`VERIFIED`\|`FAILED`\|`PROVIDER_ERROR`), `countedAgainstLimit` (`boolean`), `paidRetryOrderId`, `maskedTarget`, `errorCode`, `createdAt` | Candidate Read own (masked); Finance/Super Admin Read; **Worker-only Create** |
| `candidate_verification_state/{uid}` | Firebase Auth UID | `panStatus` (`UNVERIFIED`\|`VERIFIED`\|`LOCKED_LIMIT`), `panUsedAttempts` (`0..5`), `panPaidRetryCredits`, `panVerifiedAt`, `bankStatus` (`UNVERIFIED`\|`VERIFIED`\|`LOCKED_LIMIT`), `bankUsedAttempts` (`0..5`), `bankVerifiedAt`, `financeEscalationRequired` | Owner Read own; Finance/Super Admin Read; **Worker-only Write** |
| `candidate_profile_audit/{logId}` | Auto ID | `candidateUid`, `changedFields[]`, `actorUid`, `actorRole`, `createdAt` | Owner Read own; Admin Read; Immutable Create |
| `system_config/integrations_public` | `integrations_public` | Non-secret public settings only (Calendly embed URL, PAN retry fee ₹5, max attempts 5, active provider display names) | Authenticated Read; Super Admin Write |
| `system_config/integrations_private` | `integrations_private` | Non-secret operational toggles, rate limits, sender mappings (actual API keys stay in **Cloudflare Worker Secrets**, never in Firestore plaintext!) | Super Admin Read/Write |

---

## 3. Required Composite Indexes (Planned Additions to `firestore.indexes.json`)
- `marketplace_datasets`: `(availabilityStatus ASC, categoryId ASC, createdAt DESC)`
- `customer_inquiries`: `(customerUid ASC, createdAt DESC)` and `(status ASC, createdAt DESC)`
- `customer_quotations`: `(customerUid ASC, createdAt DESC)` and `(inquiryId ASC, createdAt DESC)`
- `payment_orders`: `(payerUid ASC, createdAt DESC)` and `(orderType ASC, status ASC, createdAt DESC)`
- `dataset_entitlements`: `(customerUid ASC, status ASC, grantedAt DESC)`
- `dataset_download_logs`: `(customerUid ASC, signedUrlIssuedAt DESC)` and `(datasetId ASC, signedUrlIssuedAt DESC)`
- `career_jobs`: `(status ASC, createdAt DESC)`
- `career_applications`: `(jobId ASC, status ASC, createdAt DESC)`
- `verification_attempts`: `(candidateUid ASC, verificationType ASC, createdAt DESC)`

---

## 5. Stage 3 — Careers & Recruitment Collections (Implemented Locally)

| Collection | Access Pattern | Purpose & Security Invariants |
|---|---|---|
| `career_jobs` | Public `get`/`list` ONLY where `status == 'Published'`; Admin/Super Admin CRUD; Delete ONLY `Draft` with `applicationCount == 0` | Internal job openings (`title`, `slug`, `department`, `employmentType`, `location`, `workMode`, `vacancies`, `description`, `responsibilities[]`, `qualifications[]`, `skills[]`, `experienceRequirement`, `salaryRange`, `deadline`, `resumeRequired`, `applicantFieldConfig`, `customQuestions[]`, `status`, `applicationCount`, `publishedAt`). Never stores admin personal emails on public-readable docs. |
| `career_applications` | Admin/Super Admin read ONLY; ALL client writes `false` (Worker Service Account only) | Verified applicant submissions (`applicationRef`, `jobId`, `fullName`, `email`, `emailHash`, `emailVerified`, E.164 phone fields, profile fields, `customAnswers`, private B2 `resume` metadata without permanent URLs, `status`, `internalNotes[]`, `statusHistory[]`, `notificationStatus`). |
| `career_application_otps` | Client `read, write: if false` (Worker only) | Salted SHA-256 OTP hashes, salt, attempts, expiry, resend cooldown pointers, and single-use `verificationTokenHash`. Zero plaintext OTPs ever persisted. |
| `career_resume_upload_sessions` | Client `read, write: if false` (Worker only) | Short-lived private B2 upload slots bound to `(otpSessionId, email, jobId)` with `PENDING` → `CLAIMED` / `CLEANED_UP` lifecycle. |
| `career_application_locks` | Client `read, write: if false` (Worker only) | Deterministic lock docs (`{jobId}_{emailHash}`) created with `exists: false` precondition to prevent duplicate applications per job & email. |
| `career_application_audit_logs` | Admin/Super Admin read ONLY; immutable (`write: if false`) | Append-only audit log for job changes, submissions, status updates, CSV exports, abandoned resume cleanups, and every Admin resume preview/download URL issuance (never logs signed URLs or OTPs). |

### Stage 3 Composite Indexes Added (`firestore.indexes.json`)
- `career_jobs`: `(status ASC, publishedAt DESC)`
- `career_jobs`: `(status ASC, department ASC, publishedAt DESC)`
- `career_jobs`: `(status ASC, location ASC, publishedAt DESC)`
- `career_applications`: `(jobId ASC, submittedAt DESC)`
- `career_applications`: `(status ASC, submittedAt DESC)`
- `career_applications`: `(jobId ASC, status ASC, submittedAt DESC)`
- `career_application_audit_logs`: `(jobId ASC, createdAtIso DESC)`

### Recommended Applicant Data Retention Policy (Operational Guidance — Not Auto-Enforced)
- **No Unapproved Auto-Deletion:** FutureZar does **not** automatically delete submitted `career_applications` or linked private B2 resumes until the company approves and publishes a formal recruitment privacy & retention policy.
- **Recommended Operational Baseline (Subject to Legal Review):**
  - Abandoned/unclaimed temporary resume upload sessions (`career_resume_upload_sessions` with `status == 'PENDING'` past expiry): eligible for immediate safe cleanup via Admin `POST /api/admin/careers/cleanup-abandoned`.
  - Expired/consumed OTP records (`career_application_otps`): contain no plaintext OTPs and may be purged periodically after 30 days once a retention job is approved.
  - Non-selected / rejected applications & resumes: recommended review window of 12–24 months (or earlier upon verified applicant erasure request), retaining anonymized aggregate metrics if required by approved policy.
  - Hired / selected applicant records: retain per applicable employment & HR record-keeping requirements.
- *Disclaimer: This is an operational engineering recommendation, not legal advice or a compliance certification.*

---

## 6. Stage 4 — Client Marketplace, Quotations & Calendly Collections (Implemented Locally)

| Collection | Access Pattern | Purpose & Security Invariants |
|---|---|---|
| `marketplace_categories` | Approved Active Client read `Active` only; Admin/Super Admin CRUD | Dynamic marketplace categories (`name`, `slug`, `description`, `subcategories[]`, `displayOrder`, `status`). |
| `marketplace_datasets` | Approved Active Client read `Published` only; Admin/Super Admin CRUD; Super Admin delete Draft only | Dataset listings (`title`, `slug`, `categoryId/Name`, `subcategory`, descriptions, `intendedUseCases[]`, `industry`, `dataType`, `languages[]`, `geographicCoverage`, `availableSampleSize`, `datasetFormat`, `qualityInfo`, `customizationAvailable`, `typicalEngagement`, `pricingMode`, `indicativePriceLabel`, `sampleAvailable`, `status`). |
| `marketplace_samples` | Approved Active Client read `Published` only; Admin/Super Admin CRUD | Sample metadata linked to datasets; Firestore rules strictly enforce `storageObjectKey` prefix `^marketplace/samples/.*` (blocking `datasets/` production videos & `..` traversal). Never stores permanent signed URLs. |
| `client_inquiries` | Direct Firestore read Admin/Super Admin only; Clients read sanitized view via Worker (`GET /api/marketplace/inquiries`); ALL direct writes `false` | 9-status inquiry workflow (`New` → `Closed`), verified client profile data, private `internalNotes[]` (never exposed to clients), `timeline[]`. |
| `client_quotations` | Approved Active Client read own non-Draft only; Admin/Super Admin read all; ALL direct writes `false` | Versioned commercial quotations (`quotationRef`, `versionNumber`, line items, discount, optional configured tax, milestones, validity, `clientDecision` with `paymentProcessed: false`, `datasetAccessGranted: false`). |
| `client_quotation_versions` | Approved Active Client read own only; Admin/Super Admin read all; ALL direct writes `false` | Immutable historical snapshots (`{quotationId}_v{n}`) persisted every time a quotation version is sent. |
| `client_meetings` | Direct Firestore read Admin/Super Admin only (protects `adminNotes`); Clients read sanitized view via Worker (`GET /api/meetings`); ALL direct writes `false` | Calendly-synced meetings (`cal_{inviteeUuid}`) storing UTC ISO-8601 `startTimeUtc`/`endTimeUtc`, IANA `clientTimezone`, `joinUrl`/`rescheduleUrl`/`cancelUrl`, reschedule links (`previousMeetingId`/`rescheduledToMeetingId`), `eventHistory[]`. |
| `calendly_webhook_events` | Client `read, write: if false` (Worker only) | Atomic deduplication records (`calwh_{hash}`) preventing duplicate webhook processing. |
| `marketplace_audit_logs` | Admin/Super Admin read only; immutable (`write: if false`) | Append-only audit trail for dataset changes, sample previews, inquiry updates, quotation sends/revisions/responses, and Calendly webhook events. |

### Stage 4 Composite Indexes Added (`firestore.indexes.json`)
- `marketplace_datasets`: `(status ASC, publishedAt DESC)` and `(status ASC, categoryId ASC, publishedAt DESC)`
- `marketplace_samples`: `(status ASC, datasetId ASC, updatedAt DESC)`
- `client_inquiries`: `(clientUid ASC, updatedAt DESC)` and `(status ASC, updatedAt DESC)`
- `client_quotations`: `(clientUid ASC, updatedAt DESC)`
- `client_quotation_versions`: `(quotationId ASC, versionNumber DESC)`
- `client_meetings`: `(clientUid ASC, startTimeUtc DESC)` and `(status ASC, startTimeUtc DESC)`

---

## 7. Stage 5 — Payments, Refunds, Paid Entitlements & Private Deliverables Collections (Implemented Locally)

| Collection | Access Pattern | Purpose & Security Invariants |
|---|---|---|
| `marketplace_deliverables` | Admin/Super Admin read ONLY; ALL direct client writes `false` (Worker only) | Private B2 deliverable package metadata (`datasetId`, `title`, `versionLabel`, `fileName`, `mimeType`, `sizeBytes`, `checksumSha256`, `storageObjectKey`, `partIndex`/`totalParts`, `status`). Firestore rules strictly enforce `storageObjectKey` prefix `^marketplace/deliverables/.*` and block `..` traversal & `datasets/`/`marketplace/samples/` leaks. Never readable directly by clients. |
| `client_orders` | Admin/Super Admin direct read ONLY; Clients read sanitized view via Worker (`GET /api/payments/orders`); ALL direct writes `false` | Authoritative orders created strictly from immutable Accepted Stage 4 quotation snapshots (`quotationId`, `quotationVersionNumber`, `snapshotId`, `datasetIds[]`, `amountMinor`, `currency`, `paymentStatus`, `provider`, `providerOrderId`, `entitlementIds[]`). Deterministic lock blocks duplicate orders per quotation version. |
| `client_payments` | Admin/Super Admin direct read ONLY; Clients read sanitized view via Worker (`GET /api/payments/history`); ALL direct writes `false` | Payment attempts & verified payment records across canonical 10-state machine (`Created`, `Pending`, `Authorized`, `Captured`, `Failed`, `Cancelled`, `RefundPending`, `PartiallyRefunded`, `Refunded`, `Expired`), storing masked gateway metadata (`providerPaymentId`, `verifiedAtIso`, `verificationSource`). |
| `payment_webhook_events` | Client `read, write: if false` (Worker only) | Atomic deduplication records (`pwh_{provider}_{hash}`) created with `exists: false` precondition to block webhook replay attacks. |
| `dataset_entitlements` | Admin/Super Admin direct read ONLY; Clients read sanitized view via Worker (`GET /api/entitlements`); ALL direct writes `false` | Paid dataset access grants (`clientUid`, `orderId`, `paymentId`, `datasetId`, `datasetVersion`, `status`: `PendingPayment` \| `Active` \| `Expired` \| `Revoked` \| `Refunded` \| `Suspended`, `downloadLimit`, `downloadCount`, `expiresAtIso`, `activatedAtIso`). Supports single or multi-dataset orders. |
| `dataset_download_logs` | Admin/Super Admin direct read ONLY; Clients read own sanitized history via Worker (`GET /api/entitlements/download-history`); immutable (`write: if false`) | Append-only download authorization audit log (`eventType: 'AUTHORIZATION_ISSUED'`, `downloadCompletionVerified: false`, `entitlementId`, `deliverableId`, `datasetId`, `clientUid`, `ipHash`, `userAgent`, `expiresAtIso` — never persists signed URLs). |
| `refund_requests` | Admin/Super Admin direct read ONLY; Clients submit & view own via Worker; ALL direct writes `false` | Refund lifecycle records (`orderId`, `paymentId`, `clientUid`, `amountMinor`, `currency`, `reason`, `status`: `Requested` \| `UnderReview` \| `Approved` \| `Processing` \| `Refunded` \| `Rejected`, `providerRefundId`, `adminNotes` stripped from client view). |
| `payment_reconciliation_records` | Admin/Super Admin direct read ONLY; ALL direct writes `false` | Automated & manual discrepancy records (`AMOUNT_MISMATCH`, `CURRENCY_MISMATCH`, `UNKNOWN_ORDER`, `DUPLICATE_CAPTURE`, `MANUAL_SYNC`) blocking unauthorized entitlement activation until reconciled. |
| `payment_audit_logs` | Admin/Super Admin direct read ONLY; immutable (`write: if false`) | Append-only financial & entitlement governance trail (order creation, verification, webhook processing, entitlement grant/revoke/extend, refund transitions, reconciliation). |

### Stage 5 Composite Indexes Added (`firestore.indexes.json`)
- `marketplace_deliverables`: `(datasetId ASC, status ASC, updatedAt DESC)`
- `client_orders`: `(clientUid ASC, createdAt DESC)` and `(paymentStatus ASC, updatedAt DESC)`
- `client_payments`: `(clientUid ASC, createdAt DESC)` and `(orderId ASC, createdAt DESC)`
- `dataset_entitlements`: `(clientUid ASC, status ASC, updatedAt DESC)` and `(orderId ASC, createdAt DESC)`
- `dataset_download_logs`: `(clientUid ASC, issuedAtIso DESC)`
- `refund_requests`: `(status ASC, createdAt DESC)`

---

## 8. Stage 6 — Candidate Finance, PAN/Bank KYC & Payout Collections (Implemented Locally)

### Preserved Existing Collections Reused
- `wallet_accounts/{candidateUid}`, `wallet_transactions/{txId}`, `withdrawal_requests/{withdrawalId}` (added `'Failed'` status to Super Admin update list), `withdrawal_locks/{candidateUid}`, `candidate_payout_profiles/{candidateUid}`, `work_reports/{reportId}`, `system_config/candidate_finance_policy`.

### Additive Stage 6 Collections (Section 25 in `firestore.rules`)
| Collection | Access Pattern | Purpose & Security Invariants |
|---|---|---|
| `candidate_pan_verifications/{candidateUid}` | Admin/Super Admin/Active Finance direct read ONLY; ALL client writes `false` (Worker only) | 7-state PAN verification record (`NotSubmitted`..`VerificationFailed`), masked PAN (`ABXXXXXX4F`), holder name, provider mode (`MANUAL_REVIEW` \| `PROVIDER_API`), review history, private `internalNotes`. Never stores plaintext PAN (kept strictly in restricted `candidate_payout_profiles/{uid}`). |
| `candidate_bank_verifications/{candidateUid}` | Admin/Super Admin/Active Finance direct read ONLY; ALL client writes `false` (Worker only) | 7-state Bank verification record, masked account (`XXXX XXXX 9012`), IFSC, bank/branch name, provider mode, review history, private `internalNotes`. Never stores full account number. |
| `kyc_uniqueness_locks/{lockId}` | Client `read, write: if false` (Worker only) | Deterministic salted SHA-256 locks (`pan_{hash}`, `bank_{hash}`) preventing duplicate PAN/bank registrations across multiple candidate accounts without exposing plaintext. |
| `candidate_payout_webhook_events/{eventId}` | Client `read, write: if false` (Worker only) | Atomic deduplication records (`pwh_{provider}_{hash}`) created with `exists: false` precondition to block payout webhook replays. |
| `candidate_payout_reconciliations/{recId}` | Admin/Super Admin/Active Finance read ONLY; ALL client writes `false` (Worker only) | Tracks `UNCERTAIN_INITIATION_TIMEOUT`, `PAYOUT_FAILED`, `AMOUNT_MISMATCH`, and `UNKNOWN_WITHDRAWAL_WEBHOOK` discrepancies. |
| `candidate_finance_audit_logs/{logId}` | Admin/Super Admin/Active Finance read ONLY; immutable (`write: if false`) | Append-only redacted audit trail for PAN/bank submissions & reviews, sensitive KYC reveals, withdrawal requests/transitions, payout initiations/reconciliations/retries (automatically scrubs any accidental PAN or 9–18 digit account strings). |

### Stage 6 Composite Indexes Added (`firestore.indexes.json`)
- `candidate_pan_verifications`: `(status ASC, submittedAtIso DESC)`
- `candidate_bank_verifications`: `(status ASC, submittedAtIso DESC)`
- `candidate_payout_reconciliations`: `(status ASC, createdAtIso DESC)`
- `candidate_finance_audit_logs`: `(candidateUid ASC, createdAtIso DESC)`
- `withdrawal_requests`: `(candidateUid ASC, status ASC)` and `(status ASC, requestedAtIso DESC)`
