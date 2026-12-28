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
| `email_templates/{templateKey}` | e.g., `customer_quotation` | `templateKey`, `senderAlias` (`no-reply`\|`contact`\|`finance`), `subjectsByLang`, `htmlByLang`, `textByLang`, `isActive`, `updatedByUid`, `updatedAt` | Super Admin Read/Write; Worker Read |
| `email_dispatch_logs/{logId}` | Auto ID | `templateKey`, `senderEmail`, `recipientEmail`, `language`, `providerMessageId`, `status` (`SENT`\|`FAILED`), `errorSummary`, `createdAt` | Super Admin Read; **Worker-only Create** |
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
