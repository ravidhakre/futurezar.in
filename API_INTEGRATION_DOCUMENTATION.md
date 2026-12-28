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

### 2.5 Transactional Email System (Phase 6)
| Method | Route | Auth / Role | Purpose |
|---|---|---|---|
| `POST` | `/api/email/send-internal` | Super Admin / Finance / HR | Dispatches templated multi-language email using configured sender (`no-reply@thefuturezar.ai`, `contact@thefuturezar.ai`, `finance@thefuturezar.ai`) & logs to `email_dispatch_logs` |
| `GET` | `/api/email/health` | Super Admin | Reports provider readiness, active sender aliases, and recent error counts (zero secrets exposed) |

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
