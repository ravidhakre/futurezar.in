# FutureZar — API & Integration Documentation

**Backend Runtime:** Cloudflare Workers (`workers/futurezar-api/src/index.js`)  
**Staging Worker Base URL:** `https://futurezar-api.vivekpratapsingh250.workers.dev`  
**Authentication Header:** `Authorization: Bearer <Firebase_Auth_ID_Token>` (unless explicitly public/webhook).

---

## 1. Existing Live Cloudflare Worker Endpoints (17 Routes — Preserved)

| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Worker health, B2 & Firebase readiness (no secrets) |
| `GET` | `/api/translation-status` | Public | Translation provider readiness & supported language codes |
| `GET` | `/api/upload-policy` | Authenticated | Authoritative dynamic max video file size & min duration from Firestore |
| `POST` | `/api/b2-presign` | Candidate (Assigned) | Short-lived SigV4 Single PUT upload URL (< 50 MB) |
| `POST` | `/api/b2-complete` | Candidate (Session Owner) | Verifies B2 object (HEAD + 1-byte Range GET fallback) & creates submission |
| `POST` | `/api/b2-multipart/init` | Candidate (Assigned) | Initiates B2 multipart upload (up to dynamic 10 GB+ limit) |
| `POST` | `/api/b2-multipart/sign-part` | Candidate (Session Owner) | Signs individual 10 MiB part URL |
| `POST` | `/api/b2-multipart/complete` | Candidate (Session Owner) | Completes multipart XML, verifies B2 size/MIME, commits Firestore atomically |
| `POST` | `/api/b2-multipart/abort` | Candidate (Session Owner) | Aborts abandoned multipart upload on B2 |
| `GET` | `/api/b2-playback/:submissionId` | Super Admin / Assigned QC / Owner | Short-lived signed playback URL (TTL 300s) |
| `GET` | `/api/b2-download/:submissionId` | Super Admin | Short-lived signed download URL with `Content-Disposition: attachment` |
| `POST` | `/api/b2-export-links` | Super Admin | Bulk short-lived signed export URLs for Dataset Library |
| `POST` | `/api/qc/:submissionId/decision` | Super Admin / Assigned QC | Records `APPROVED` / `REJECTED` / `REVISION_REQUESTED` + immutable `dataset_qc_history` |
| `POST` | `/api/qc/:submissionId/start-review` | Super Admin / Assigned QC | Transitions submission to `UNDER_REVIEW` |
| `POST` | `/api/qc-assignments/assign` | Super Admin | Assigns individual submission to QC reviewer |
| `POST` | `/api/qc-assignments/bulk` | Super Admin | Bulk assigns submissions to QC reviewers |
| `POST` | `/api/tasks/translate` | Assigned Candidate / Admin | Translates English task fields with technical-token protection & Firestore cache |

---

## 2. Planned Additive Worker API Endpoints (Phases 2, 3, 6, 7, 8)

### 2.1 Marketplace Sample Preview & Entitled Downloads (Phase 2)
| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/marketplace/admin/presign-asset` | Super Admin | Presigned B2 PUT URL for sample demo assets (`marketplace/samples/...`) or full deliverable files (`marketplace/deliverables/...`) |
| `GET` | `/api/marketplace/samples/:datasetId/:assetId` | Verified Customer / Admin | Short-lived signed GET (TTL 300s) for published demo video/image ONLY |
| `GET` | `/api/marketplace/download/:entitlementId/:fileId` | Entitled Customer | Verifies paid order + active entitlement + expiry + download limit → issues short-lived signed GET (TTL 180s) & writes immutable `dataset_download_logs` |

### 2.2 Payment Gateway & Webhooks (Phase 2.7 & Phase 7.3)
| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/payments/create-order` | Super Admin / Finance (Dataset Quote) or Candidate (₹5 PAN Retry) | Creates authoritative `payment_orders` doc + provider payment link/order ID |
| `POST` | `/api/payments/webhook` | Gateway Cryptographic Signature | Verifies signature, deduplicates via `payment_webhook_events`, marks order `PAID_VERIFIED`, unlocks dataset entitlement OR grants PAN retry credit, dispatches confirmation email |

### 2.3 Calendly Scheduling Integration (Phase 2.5)
> Full end-to-end sequence, webhook security, timezone normalization, OAuth/PAT secrets, and reminder architecture are detailed in [CALENDLY_INTEGRATION_ARCHITECTURE.md](file:///e:/Websites/Clients/futurezar.in/CALENDLY_INTEGRATION_ARCHITECTURE.md).

| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/api/meetings/config` | Verified Customer / Admin | Returns non-secret Calendly scheduling URL, event type metadata, and HMAC-signed `trackingToken` bound to `caller.uid` + verified `inquiryId` |
| `POST` | `/api/meetings/calendly-webhook` | `Calendly-Webhook-Signature` HMAC | Verifies signature & 5-min replay window; syncs `invitee.created` / `invitee.canceled` / reschedules into `customer_meetings` & `customer_inquiries`; triggers Phase 6 emails |
| `POST` | `/api/meetings/:meetingId/cancel` | Meeting Owner / Super Admin | Cancels scheduled meeting via Calendly API v2 and logs immutable `customer_meeting_history` |
| `GET` | `/api/meetings/admin/oauth/start` | Super Admin | Initiates Calendly OAuth 2.0 flow with CSRF-signed `state` |
| `GET` | `/api/meetings/oauth/callback` | Verified OAuth `state` HMAC | Exchanges OAuth code, encrypts tokens (AES-256-GCM), and registers webhook subscription |
| `GET` | `/api/meetings/admin/health` | Super Admin | Reports masked auth mode, token health, and webhook subscription status (zero secrets exposed) |
| **Cron** | `scheduled()` (`*/15 * * * *`) | Cloudflare Internal | Dispatches idempotent 24h & 1h branded meeting reminders |

### 2.4 Careers Email OTP & Resume Storage (Phase 3)
| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/careers/otp/send` | Public (Rate-Limited) | Validates application fields, hashes 6-digit OTP into `career_otp_challenges`, dispatches OTP email from `no-reply@thefuturezar.ai` |
| `POST` | `/api/careers/otp/verify-and-submit` | Public (OTP Challenge Token) | Verifies server-side OTP hash & expiry, issues single-use presigned B2 PUT for PDF/DOCX resume (≤ 5 MB), commits `career_applications`, sends confirmation email |
| `GET` | `/api/careers/resumes/:applicationId` | Super Admin / HR Manager | Issues short-lived signed B2 GET (TTL 180s) for applicant resume download |

### 2.5 Transactional Email System (Stage 2 / Phase 6 — Implemented Locally, Not Deployed)
| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `GET` | `/api/email/status` | Admin / Super Admin | Non-secret provider readiness, recommended provider (`resend`), missing secret names only, sender identities, 12 template metadata entries, and `system_config/email_settings` |
| `GET` | `/api/email/logs` | Admin / Super Admin | Filtered structured delivery logs from `email_dispatch_logs` (`?status=&templateKey=&limit=`), masked recipients & redacted error reasons |
| `POST` | `/api/email/send` | Authenticated (RBAC per template) | Renders validated `en`/`hi` template, enforces admin toggles, rate limits, idempotency, bounded retries, and dispatches via configured Worker provider |
| `POST` | `/api/email/contact-inquiry` | Public (Honeypot + IP/Email Rate-Limited) | Validates contact inquiry, sends internal alert strictly to `contact@thefuturezar.ai` and acknowledgement to validated inquirer email |

#### Worker Secrets Required (Set via `wrangler secret put` — Never in Frontend or Firestore)
- `EMAIL_PROVIDER` — Recommended: `resend` (also supports `postmark`, `brevo`, `custom_http`)
- `EMAIL_API_KEY` (or `RESEND_API_KEY` shorthand for Resend)
- `EMAIL_API_ENDPOINT` — Required ONLY when `EMAIL_PROVIDER=custom_http`

#### Domain Authentication & Mailbox Requirements for `thefuturezar.ai` (Manual DNS Setup — No Fabricated Values)
Before live email delivery can succeed, the domain owner must complete these steps in the chosen email provider console (recommended: **Resend**) and the `thefuturezar.ai` DNS registrar:
1. **Domain Ownership / Sending Domain Registration:** Add `thefuturezar.ai` (or a dedicated transactional subdomain such as `mail.thefuturezar.ai` if preferred by operations) in the Resend dashboard to generate provider-issued verification records.
2. **SPF Record (TXT / MX on return-path subdomain):** Publish the exact SPF include/return-path record issued by the provider so receiving mail servers authorize Cloudflare Worker outbound mail for `thefuturezar.ai`. Do not publish multiple conflicting `v=spf1` TXT records on the same host.
3. **DKIM Records (TXT / CNAME):** Publish all provider-generated DKIM selector records (exact selector hostnames and public keys issued by Resend/provider) to cryptographically sign every outgoing email.
4. **DMARC Record (`_dmarc.thefuturezar.ai` TXT):** Publish a DMARC policy aligned with SPF/DKIM starting with monitoring (`v=DMARC1; p=none; rua=mailto:<dmarc-report-inbox>`) and tightening to `p=quarantine` → `p=reject` after verifying clean alignment reports.
5. **Custom Return-Path / Bounce Domain:** Publish the provider's bounce subdomain MX/TXT record (e.g., `send.thefuturezar.ai` in Resend) for clean SPF alignment and bounce tracking.
6. **Mailbox / Inbox Provisioning Check (Do Not Assume Existing):**
   - `no-reply@thefuturezar.ai` — Outbound sending identity verified via domain DNS (no inbound mailbox strictly required, `Reply-To` points to `contact@thefuturezar.ai`).
   - `contact@thefuturezar.ai` — **Must exist as a monitored mailbox or forwarding alias** on the domain mail host to receive public contact inquiries and replies.
   - `finance@thefuturezar.ai` — **Must exist as a monitored finance mailbox or alias** on the domain mail host to receive payout & verification escalations.

### 2.5B Careers & Recruitment Management API (Stage 3 / Phase 3 — Implemented Locally)

#### Public Careers Endpoints (Rate-Limited & OTP-Gated)
| Method | Route | Auth / Gate | Purpose |
|---|---|---|---|
| `GET` | `/api/careers/jobs` | Public | Paginated listing of `Published` jobs only (`?search=&department=&location=&employmentType=&page=&pageSize=`), facets, and active `maxResumeBytes` |
| `GET` | `/api/careers/jobs/:slug` | Public | Single `Published` job detail + `acceptingApplications` flag (`404` for Draft/Closed/Archived) |
| `POST` | `/api/careers/otp/request` | Public (IP + Email Rate-Limited + 60s Cooldown) | Generates 6-digit CSPRNG OTP, invalidates prior active OTP, dispatches `career_application_otp` via Stage 2 Email Gateway, stores salted SHA-256 hash only |
| `POST` | `/api/careers/otp/verify` | Public | Verifies 6-digit OTP against `(otpSessionId, email, jobId)`, enforces max attempts & expiry, returns single-use `verificationToken` |
| `POST` | `/api/careers/resume/presign` | Verified OTP Session | Validates PDF/DOC/DOCX extension, MIME, and `<= CAREERS_MAX_RESUME_BYTES`; returns short-lived B2 presigned PUT URL (`300s`) for `careers/resumes/{jobId}/{randomHex}.{ext}` |
| `POST` | `/api/careers/applications` | Verified OTP Session | Validates job rules & custom questions, verifies B2 object size & magic bytes via 16-byte Range GET, atomically locks `(jobId, emailHash)` + saves application + consumes OTP + dispatches decoupled `career_application_received` & `career_admin_new_application` emails |

#### Admin / Super Admin Careers Endpoints (`admin` | `super_admin` JWT Claim Required)
| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/admin/careers/jobs` | Paginated listing of all jobs across all statuses + status counts |
| `POST` | `/api/admin/careers/jobs` | Create new job opening with unique slug, field rules & custom questions |
| `PATCH` | `/api/admin/careers/jobs/:jobId` | Edit job, publish/unpublish, close, or archive |
| `POST` | `/api/admin/careers/jobs/:jobId/duplicate` | Duplicate existing job as a fresh `Draft` with unique slug |
| `DELETE` | `/api/admin/careers/jobs/:jobId` | Safe delete strictly allowed ONLY when `status === 'Draft'` and `applicationCount === 0` (`409` otherwise) |
| `GET` | `/api/admin/careers/applications` | Paginated application queue with search, job/status/date filters, and `?format=csv` authorized export |
| `PATCH` | `/api/admin/careers/applications/:appId` | Update recruitment status, append private `internalNotes` & `statusHistory`, optionally send `career_application_status_update` email (strictly excluding `internalNotes`) |
| `GET` | `/api/admin/careers/applications/:appId/resume-url` | Issues short-lived (`<= 180s`) signed B2 GET URL (`?mode=download|preview`) + mandatory immutable `career_application_audit_logs` entry |
| `POST` | `/api/admin/careers/cleanup-abandoned` | Safely deletes expired unclaimed temporary resume uploads from private B2 (`deleteB2Object`) |

#### Stage 3 Worker Environment Variables & Secrets (`workers/futurezar-api/wrangler.toml`)
- Non-secret `[vars]`: `CAREERS_OTP_TTL_SECONDS = "600"`, `CAREERS_OTP_COOLDOWN_SECONDS = "60"`, `CAREERS_MAX_RESUME_BYTES = "10485760"`, `CAREERS_ADMIN_NOTIFY_EMAIL = "contact@thefuturezar.ai"`.
- Secret (set via `wrangler secret put`): `CAREERS_OTP_PEPPER` (32+ char random string; never commit).
- Reuses Stage 2 Email Gateway secrets (`EMAIL_PROVIDER`, `EMAIL_API_KEY` / `RESEND_API_KEY`) and existing Private Backblaze B2 secrets (`B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_KEY_ID`, `B2_APPLICATION_KEY`).

### 2.5C Client Marketplace, Quotations & Calendly API (Stage 4 / Phase 2A & 2B — Implemented Locally)

#### Approved Corporate Client Endpoints (`approved_corporate_clients` APPROVED/ACTIVE or Admin)
| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/marketplace/categories` | Active dynamic marketplace categories |
| `GET` | `/api/marketplace/datasets` | Paginated `Published` listings (`?search=&category=&industry=&dataType=&page=&pageSize=`) |
| `GET` | `/api/marketplace/datasets/:slug` | Single `Published` dataset detail + published sample metadata (`404` for Draft/Archived) |
| `GET` | `/api/marketplace/samples` | Paginated `Published` sample library (`?category=&datasetId=`) — zero raw B2 URLs |
| `GET` | `/api/marketplace/samples/:sampleId/preview-url` | Short-lived (`<=180s`) signed private B2 preview URL + mandatory audit log |
| `GET` / `POST` | `/api/marketplace/inquiries` | List own sanitized inquiries / submit validated idempotent inquiry + decoupled Stage 2 emails |
| `GET` | `/api/marketplace/quotations` | List own non-Draft quotations (auto-detects expiry) |
| `GET` | `/api/marketplace/quotations/:quotationId` | Single quotation detail + immutable `client_quotation_versions` history (anti-IDOR) |
| `POST` | `/api/marketplace/quotations/:quotationId/respond` | Server-recorded `accept` / `reject` / `clarification` with explicit `confirmed: true` & version guard |
| `GET` | `/api/meetings/config` | Non-secret Calendly scheduling URL, verified prefill, and HMAC-signed `trackingToken` |
| `GET` | `/api/meetings` | Client's own synced Calendly meetings (UTC ISO + IANA timezone) |
| `POST` | `/api/meetings/:meetingId/cancel` | Owner/Admin cancellation via Calendly API v2 (or honest `503` fallback when token unset) |

#### Admin / Super Admin Marketplace & Meetings Endpoints (`admin` | `super_admin` JWT Claim Required)
| Method | Route | Purpose |
|---|---|---|
| `GET` / `POST` / `PATCH` | `/api/admin/marketplace/categories[/:id]` | Manage dynamic categories & subcategories |
| `GET` / `POST` / `PATCH` | `/api/admin/marketplace/datasets[/:id]` | Create, edit, publish/unpublish, archive dataset listings |
| `GET` / `POST` / `PATCH` | `/api/admin/marketplace/samples[/presign|/:id]` | Presign private B2 upload (`marketplace/samples/{datasetId}/...`), register & manage samples |
| `GET` / `PATCH` | `/api/admin/marketplace/inquiries[/:id]` | Review all inquiries, update 9-step status, add private `internalNotes` & timeline |
| `GET` / `POST` / `PATCH` | `/api/admin/marketplace/quotations[/:id]` | List, create Draft, edit Draft (`409` on already-Sent quotes) |
| `POST` | `/api/admin/marketplace/quotations/:id/send` | Publish immutable snapshot (`client_quotation_versions/{id}_v{n}`) & notify client |
| `POST` | `/api/admin/marketplace/quotations/:id/revise` | Create editable revision `v{n+1}` while preserving prior sent snapshot |
| `POST` | `/api/admin/marketplace/quotations/:id/withdraw` | Withdraw non-accepted quotation |
| `GET` / `PATCH` | `/api/admin/meetings[/:id|/health]` | List all synced meetings, view non-secret Calendly health, record `COMPLETED`/`NO_SHOW` & `adminNotes` |

#### Calendly Webhook v2 Receiver (HMAC-SHA256 Signed — No Firebase JWT)
| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/meetings/calendly-webhook` | Verifies `Calendly-Webhook-Signature` (`t=...,v1=...`, 5-min replay window), deduplicates via `calendly_webhook_events`, syncs `invitee.created` / `invitee.canceled` / reschedules into `client_meetings`, dispatches decoupled Stage 2 meeting emails |

#### Stage 4 Email Templates Added (`emailTemplates.js` — `en` & `hi`)
- `client_inquiry_received`, `admin_client_inquiry_notification`, `client_quotation_sent`, `admin_quotation_response_notification`, `client_quotation_response_confirmation` (reusing Stage 2's `meeting_confirmation`, `meeting_cancelled`, `meeting_rescheduled`, `meeting_reminder`).

### 2.5D Payment Gateway, Paid Entitlements & Secure Deliverable Downloads API (Stage 5 / Phase 2C — Implemented Locally)

#### Payment Provider Evaluation & Recommended Primary (`workers/futurezar-api/src/paymentAdapters.js`)
| Provider | Cloudflare Workers Compatibility | India INR / UPI / Cards / International | Recommendation Status |
|---|---|---|---|
| **Razorpay (`razorpay`)** | 100% pure Fetch + Web Crypto HMAC-SHA256 (`X-Razorpay-Signature`) | Native INR, UPI, domestic/international cards, NetBanking, Indian GST invoicing support | **Recommended Primary for FutureZar (India)** |
| **Cashfree (`cashfree`)** | 100% pure Fetch + Web Crypto HMAC-SHA256 + timestamp replay header | Native INR, UPI, cards, NetBanking, competitive Indian fees | Supported Alternative #1 |
| **PayU (`payu`)** | 100% pure Fetch + Web Crypto SHA-512 hash | Native INR, UPI, cards, NetBanking | Supported Alternative #2 |
| **Custom HTTPS (`custom_http`)** | 100% pure Fetch + Web Crypto HMAC-SHA256 + timestamp replay header | Depends on custom enterprise gateway / Stripe proxy | Extensible Fallback |

> **Honesty Rule:** No merchant account or live API keys exist yet. Until the owner provisions a gateway account and adds secrets via `wrangler secret put`, order creation/verification/refund execution fails closed with `503 PAYMENT_GATEWAY_NOT_CONFIGURED` and webhooks fail closed with `503 PAYMENT_WEBHOOK_NOT_CONFIGURED`.

#### Public Cryptographically Signed Webhook Receiver (No Firebase JWT)
| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/payments/webhook/:provider` | Verifies provider cryptographic signature (constant-time HMAC/SHA-512 + 5-min replay window where supported), deduplicates atomically via `payment_webhook_events`, checks exact `amountMinor` & `currency` against `client_orders` (logging `payment_reconciliation_records` on mismatch), updates canonical 10-state payment status, activates/revokes `dataset_entitlements`, and triggers decoupled bilingual emails |

#### Approved Corporate Client Payment & Download Endpoints (`approved_corporate_clients` APPROVED/ACTIVE or Admin)
| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/payments/config` | Non-secret payment gateway readiness & active provider display label |
| `GET` / `POST` | `/api/payments/orders` | List own sanitized orders / create authoritative order strictly from own immutable Accepted Stage 4 quotation snapshot (`exists: false` duplicate-order lock) |
| `GET` | `/api/payments/orders/:orderId` | Own order detail, payment attempts & linked entitlements (anti-IDOR) |
| `POST` | `/api/payments/orders/:orderId/verify` | Triggers server-to-server provider payment status check (`fetchProviderPaymentStatus`) — never trusts browser callback params |
| `GET` | `/api/payments/history` | Own sanitized payment attempt & capture history |
| `GET` / `POST` | `/api/payments/refunds` | List own refund requests / submit validated refund request for own captured order |
| `GET` | `/api/entitlements` | List own dataset entitlements (status, expiry, download usage, deliverable list without raw B2 keys) |
| `GET` | `/api/entitlements/download-history` | Own sanitized download authorization history (`AUTHORIZATION_ISSUED`, `downloadCompletionVerified: false`) |
| `POST` | `/api/entitlements/:entitlementId/download` | Enforces ownership, `Active` status, non-expiry, download limit, `Captured` order & deliverable dataset match → issues ≤180s signed private B2 GET URL (supports HTTP Range resumable downloads) & appends immutable `dataset_download_logs` |

#### Admin / Super Admin Payments, Entitlements & Deliverables Endpoints (`admin` | `super_admin` JWT Claim Required)
| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/admin/payments/config` | Non-secret gateway readiness, missing secret names only, provider evaluation matrix, default entitlement expiry & download limits |
| `GET` | `/api/admin/payments/orders` | Paginated/filtered listing of all client orders |
| `POST` | `/api/admin/payments/orders/:orderId/reconcile` | Server-side provider status sync & manual discrepancy resolution |
| `GET` | `/api/admin/payments/history` | All payment records across canonical 10 states |
| `GET` / `PATCH` | `/api/admin/payments/refunds[/:refundId]` | Review refund requests, approve/reject, initiate provider refund, and automatically revoke linked entitlements (`Refunded`) |
| `GET` / `PATCH` | `/api/admin/payments/entitlements[/:entitlementId]` | View all entitlements; revoke, suspend, reactivate, extend expiry, or adjust download limits (audited) |
| `GET` / `POST` / `PATCH` | `/api/admin/payments/deliverables[/presign|/:deliverableId]` | Presign private B2 deliverable upload (`marketplace/deliverables/{datasetId}/{randomHex}.{ext}`), verify & register deliverable metadata, archive/update status |
| `GET` | `/api/admin/payments/download-logs` | Full download authorization audit trail across clients/datasets |
| `GET` | `/api/admin/payments/reconciliation` | Discrepancy queue (`AMOUNT_MISMATCH`, `CURRENCY_MISMATCH`, etc.) + `payment_audit_logs` |

#### Stage 5 Email Templates Added (`emailTemplates.js` — `en` & `hi`)
- `order_created`, `payment_successful`, `payment_failed`, `payment_pending`, `refund_initiated`, `refund_completed`, `dataset_access_activated`, `dataset_access_expiring`, `dataset_access_revoked`.

#### Stage 5 Worker Environment Variables & Secrets (`workers/futurezar-api/wrangler.toml`)
- Non-secret `[vars]`: `PAYMENT_DEFAULT_CURRENCY = "INR"`, `PAYMENT_ENTITLEMENT_DEFAULT_EXPIRY_DAYS = "30"`, `PAYMENT_ENTITLEMENT_DEFAULT_MAX_DOWNLOADS = "5"`, `PAYMENT_DOWNLOAD_URL_TTL_SECONDS = "180"`, `PAYMENT_WEBHOOK_TOLERANCE_SECONDS = "300"`.
- Secrets (set via `wrangler secret put` — never in frontend or Firestore): `PAYMENT_PROVIDER` (`razorpay` | `cashfree` | `payu` | `custom_http`), `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`, optional `PAYMENT_GATEWAY_API_BASE`.

### 2.5E Candidate Finance, PAN/Bank Verification & Payouts API (Stage 6 / Phase 7 — Implemented Locally)

#### Indian Payout Provider Evaluation (`workers/futurezar-api/src/candidatePayoutAdapters.js`)
| Provider | Modes | Cloudflare Workers Auth / Webhooks | Recommendation |
|---|---|---|---|
| **RazorpayX (`razorpayx`)** | IMPS, NEFT, RTGS, UPI | Pure Fetch + Basic Auth + `X-Payout-Idempotency` + `X-Razorpay-Signature` HMAC-SHA256 | **Recommended Primary (India)** |
| **Cashfree Payouts (`cashfree_payouts`)** | IMPS, NEFT, RTGS, UPI | Pure Fetch + `transfer_id` idempotency + `x-webhook-timestamp` / `x-webhook-signature` HMAC-SHA256 | Supported Alternative #1 |
| **PayU Payouts (`payu_payouts`)** | IMPS, NEFT, RTGS | Pure Fetch + `merchantRefId` + timestamped HMAC-SHA256 | Supported Alternative #2 |
| **Custom HTTPS (`custom_http`)** | IMPS, NEFT, RTGS | Pure Fetch + `Idempotency-Key` + `X-FutureZar-Payout-Timestamp` / `Signature` | Extensible Fallback |

#### Public Cryptographically Signed Payout Webhook Receiver (No Firebase JWT)
| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/candidate-finance/payout-webhook/:provider` | Verifies provider signature + replay window, atomically deduplicates via `candidate_payout_webhook_events`, checks exact `amountPaise`, settles `Paid` (deducting `onHold`, releasing `withdrawal_locks/{uid}`, writing `wallet_transactions` & `payout_completed` email) or `Failed` (logging reconciliation & `payout_failed` email) |

#### Candidate Self-Service Finance & KYC Routes (Candidate JWT Only)
| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/candidate-finance/summary` | Candidate's own wallet summary, masked PAN & Bank verification status, policy, server-evaluated withdrawal eligibility checklist, withdrawals (with failure reasons), and recent transactions |
| `POST` | `/api/candidate-finance/pan` | Server format check + salted SHA-256 duplicate PAN guard + provider adapter (or honest `MANUAL_REVIEW` -> `UnderReview`) |
| `POST` | `/api/candidate-finance/bank` | Server account/IFSC check + salted SHA-256 duplicate account guard + penny-drop adapter (or honest `MANUAL_REVIEW` -> `UnderReview`) |
| `POST` | `/api/candidate-finance/withdrawals` | Enforces active status, verified PAN (per policy), verified bank, ₹1,000 minimum, sufficient balance, and atomic `withdrawal_locks/{uid}` creation (`exists: false`) |

#### Admin / Authorized Finance Command Center Routes (`/api/admin/candidate-finance/*`)
| Method | Route | Role Gate | Purpose |
|---|---|---|---|
| `GET` | `/api/admin/candidate-finance/overview` | Admin / Finance / Super Admin | Non-secret KYC & payout provider readiness, counts, actor capabilities & policy |
| `PATCH` | `/api/admin/candidate-finance/policy` | **Super Admin Only** | Update `system_config/candidate_finance_policy` (`minimumWithdrawalInr >= 1000`, `requireVerifiedPanForWithdrawal`, `defaultPayoutMode`) |
| `GET` / `PATCH` | `/api/admin/candidate-finance/pan[/:candidateUid]` | Admin / Finance / Super Admin | Paginated masked PAN queue; Approve / Reject / Request Resubmission / Under Review (audited + email) |
| `GET` / `PATCH` | `/api/admin/candidate-finance/bank[/:candidateUid]` | Admin / Finance / Super Admin | Paginated masked Bank queue; Approve / Reject / Request Resubmission / Under Review (audited + email) |
| `POST` | `/api/admin/candidate-finance/kyc-reveal/:candidateUid` | **Super Admin / Authorized Finance Exec Only** | Logs mandatory audit reason BEFORE revealing full PAN / Bank account (never logs raw values) |
| `POST` | `/api/admin/candidate-finance/withdrawals/:id/transition` | Super Admin / Finance Exec | Atomic balance-protected transitions (`Under Review`, `Approved`, `Paid` with manual UTR, `Rejected`) |
| `POST` | `/api/admin/candidate-finance/withdrawals/:id/initiate-payout` | Super Admin / Finance Exec | Initiates provider payout with deterministic idempotency key (`fz_payout_{id}_a{n}`); marks uncertain timeouts to block blind retries |
| `POST` | `/api/admin/candidate-finance/withdrawals/:id/reconcile` | Super Admin / Finance Exec | Queries `fetchCandidatePayoutStatus()` and settles/updates withdrawal & reconciliation queue |
| `POST` | `/api/admin/candidate-finance/withdrawals/:id/retry-payout` | Super Admin / Finance Exec | Mandatory pre-retry provider status check before issuing fresh attempt `_a{n+1}` (`409` if uncertain or active) |
| `GET` | `/api/admin/candidate-finance/reconciliations` | Admin / Finance / Super Admin | Paginated payout discrepancy & failure queue |
| `GET` | `/api/admin/candidate-finance/audit-logs` | Admin / Finance / Super Admin | Paginated redacted finance & KYC audit trail |

#### Stage 6 Email Templates Added (`emailTemplates.js` — `en` & `hi`, `finance@thefuturezar.ai`)
- `pan_verification_updated`, `bank_verification_updated`, `withdrawal_requested`, `withdrawal_approved`, `withdrawal_rejected`, `payout_completed`, `payout_failed`.

#### Stage 6 Worker Secrets Required Only When Enabling Automated APIs (`wrangler secret put`)
- `KYC_HASH_PEPPER` (recommended 32+ char random secret for salted PAN/Bank uniqueness hashing)
- Optional PAN API: `PAN_VERIFICATION_PROVIDER`, `PAN_VERIFICATION_API_KEY`, `PAN_VERIFICATION_API_SECRET`, `PAN_VERIFICATION_API_BASE_URL`
- Optional Bank API: `BANK_VERIFICATION_PROVIDER`, `BANK_VERIFICATION_API_KEY`, `BANK_VERIFICATION_API_SECRET`, `BANK_VERIFICATION_API_BASE_URL`
- Optional Payout API: `PAYOUT_PROVIDER`, `PAYOUT_PROVIDER_KEY_ID`, `PAYOUT_PROVIDER_KEY_SECRET`, `PAYOUT_SOURCE_ACCOUNT_NUMBER`, `PAYOUT_WEBHOOK_SECRET`, `PAYOUT_PROVIDER_API_BASE_URL`

### 2.5F Unified Admin Command Center API (Stage 7 / Phase 8 — Implemented Locally)
| Method | Route | Role Gate | Purpose |
|---|---|---|---|
| `GET` | `/api/admin/command-center/permissions` | Authorized Admin / Operational Staff | Returns server-resolved `roleKey`, `authoritySource` (`firebase_custom_claim` vs `staff_profile`), `allowedModules[]`, and sensitive capability flags |
| `GET` | `/api/admin/command-center/overview` | Authorized Admin / Operational Staff | Server-authoritative KPI aggregation across authorized modules (`?range=all\|7d\|30d\|90d`), vendor deduplication, HR `assignedStaffUid \|\| assignedHrUid` scoping, and `null` redaction for unauthorized metrics |
| `GET` | `/api/admin/command-center/candidates` | Roles with `candidates` permission | Server-paginated candidate directory (`?view=&assignmentFilter=&search=&page=&pageSize=`), stable newest-first sorting, zero raw PAN/bank fields |
| `GET` | `/api/admin/command-center/search` | Authorized Admin / Operational Staff | Permission-aware operational search (`?q=...`) restricted strictly to caller's authorized modules |
| `GET` | `/api/admin/command-center/audit-logs` | Super Admin / Claim Admin / Finance Exec | Read-only paginated aggregator over existing immutable audit collections (`?module=&actor=&action=&search=&from=&to=&page=&pageSize=`) |

### 2.6 Contributor PAN & Bank Verification (Phase 7)
| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/verification/pan/verify` | Verified Candidate | Enforces 5-attempt cap + ₹5 paid retry check (attempts 2–5), calls configured PAN API server-side, records `verification_attempts`, updates `candidate_verification_state` (never charges on provider network error) |
| `POST` | `/api/verification/bank/verify` | Verified Candidate | Enforces separate 5-attempt cap, calls configured Bank API server-side, records `verification_attempts`, updates `candidate_verification_state` |
| `GET` | `/api/verification/admin/status` | Super Admin | Returns masked configuration status, provider health, and recent verification error logs |

---

## 3. External Third-Party Credentials Required (Request Only When Ready for Each Phase)

| Phase | Integration | Credentials / Setup Needed from Owner |
|---|---|---|
| **Phase 6 (Early Prerequisite)** | Transactional Email Provider (e.g., Resend / ZeptoMail / Postmark / Brevo) | Provider choice, API key, DNS verification (SPF, DKIM, DMARC) for `thefuturezar.ai` (`no-reply@`, `contact@`, `finance@`) |
| **Phase 2.5** | Calendly | Calendly organization/event scheduling URL, Personal Access Token (optional for API sync), Webhook Signing Key |
| **Phase 2.7 & 7.3** | Payment Gateway (e.g., Razorpay / Cashfree / Stripe) | Gateway choice, API Key ID, API Key Secret, Webhook Signing Secret (test + live keys) |
| **Phase 7.3 & 7.4** | PAN & Bank Verification API | Provider choice (e.g., Cashfree Verification / Karza / Signzy / Surepass), API Base URL, Client ID / API Key / Secret |
| **Phase 5 (Optional Task Auto-Translate)** | Translation API | `TRANSLATION_PROVIDER` (`google` / `azure` / `custom_http`) + provider API key |

> **Honesty Rule:** Until live provider secrets are supplied and verified end-to-end, each external integration will implement a clean provider adapter + explicit `NOT_CONFIGURED` status response and will NEVER simulate or fabricate payment/PAN/bank/email verification success.
