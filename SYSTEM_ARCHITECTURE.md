# FutureZar — System Architecture

**Project:** FutureZar AI Workforce & Data Marketplace Platform  
**Firebase Project:** `futurezar-b9ba2`  
**Architecture Baseline:** React 18 SPA + Cloudflare Workers API + Firebase Auth + Cloud Firestore (Spark-compatible) + Private Backblaze B2 Object Storage.

---

## 1. High-Level Topology

```mermaid
flowchart LR
  subgraph Clients["Browser Clients (Desktop & Mobile)"]
    PUB["Public Website & Pricing & Careers"]
    CAND["Contributor Portal & Full-Screen Recorder"]
    CLI["Client / Customer Marketplace Portal"]
    VEND["Vendor / Partner Portal"]
    STAFF["HR / QC / TL / Employee Portals"]
    ADMIN["Super Admin Command Center"]
  end

  subgraph FrontendHost["Static SPA Hosting"]
    VERCEL["Vercel Staging (futurezarin.vercel.app)"]
    GODADDY["GoDaddy Production (futurezar.ai)"]
  end

  subgraph AuthDB["Firebase Spark Platform (futurezar-b9ba2)"]
    FAUTH["Firebase Authentication (Email/Password + Custom Claims)"]
    FS["Cloud Firestore (Strict Deny-by-Default Rules)"]
  end

  subgraph WorkerAPI["Cloudflare Workers (futurezar-api)"]
    AUTHMW["Web Crypto RS256 Firebase JWT Verifier"]
    B2SIG["Backblaze B2 AWS4-HMAC-SHA256 Signer"]
    FSREST["Firestore REST Service-Account Client"]
    EMAILGW["Transactional Email Dispatcher (Phase 6)"]
    PAYGW["Payment Gateway + Webhook Verifier (Phase 2/7)"]
    VERIFGW["PAN & Bank Verification Gateway (Phase 7)"]
    OTPGW["Careers Email OTP Service (Phase 3)"]
    CALGW["Calendly Webhook & Booking Sync (Phase 2)"]
    TRANSGW["Task Translation & Cache Service"]
  end

  subgraph Storage["Private Object Storage"]
    B2["Private Backblaze B2 Bucket (futurezar-private-datasets)"]
  end

  subgraph External["External API Providers (Server-Side Secrets Only)"]
    EMAILPROV["Transactional Email Provider (SPF/DKIM/DMARC)"]
    PAYPROV["Payment Gateway (Razorpay / Cashfree / Stripe)"]
    KYCPROV["PAN & Bank Verification APIs"]
    CALPROV["Calendly API"]
    TRANSPROV["Translation API (Google / Azure / Custom)"]
  end

  Clients --> FrontendHost
  Clients <--> FAUTH
  Clients <--> FS
  Clients <--> WorkerAPI
  CAND -- "Direct Presigned PUT / Multipart (No Binary Proxy)" --> B2
  CLI -- "Short-Lived Signed GET (Entitled Files Only)" --> B2
  ADMIN -- "Short-Lived Signed Preview / Export" --> B2
  WorkerAPI --> FSREST --> FS
  WorkerAPI --> B2SIG
  B2SIG -. "Presigned URLs + 1-Byte Range Verification" .-> B2
  EMAILGW --> EMAILPROV
  PAYGW <--> PAYPROV
  VERIFGW --> KYCPROV
  CALGW <--> CALPROV
  TRANSGW --> TRANSPROV
```

---

## 2. Core Architectural Principles (Non-Negotiable)

1. **Zero Video / Large Binary Proxying:** Raw dataset videos, demo clips, downloadable customer datasets, and career resumes are uploaded/downloaded directly between browser and private Backblaze B2 via short-lived presigned URLs issued by Cloudflare Workers. Binaries never transit Firestore, Vercel, or Worker request bodies.
2. **Firebase Spark Compatibility:** All privileged server-side workflows (B2 signing, QC decisions, upload verification, payment webhooks, email dispatch, OTP verification, PAN/Bank API calls, dataset entitlement downloads) run inside **Cloudflare Workers** (`workers/futurezar-api/`) using a Google Service Account over Firestore REST API — avoiding Firebase Blaze Cloud Functions lock-in.
3. **Strict Client vs. FutureZar Dataset Separation:** `CLIENT_PROJECT` and `FUTUREZAR_OWNED_DATASET` remain separated across Firestore collections, B2 key prefixes (`datasets/CLIENT_PROJECT/...`, `datasets/FUTUREZAR_OWNED_DATASET/...`, `marketplace/samples/...`, `marketplace/deliverables/...`, `careers/resumes/...`), QC queues, and exports.
4. **Server-Side Financial & Entitlement Authority:**
   - No client-side browser redirect can mark an order paid, unlock a dataset, grant a PAN verification retry, or credit a wallet.
   - All payment confirmations flow through cryptographically signed server-side webhooks in Cloudflare Workers.
5. **Preserve Established Media Validation Rules:**
   - Minimum actual decoded video duration: **60 seconds** (`MIN_RECORDING_DURATION_SECONDS = 60`).
   - Configurable maximum upload size: **10 GB default** (`system_config/video_upload_settings`, up to 10 TB Backblaze B2 ceiling), enforced consistently in browser, Worker, and Firestore rules.
   - No artificial minimum file-size floor; empty `0 B` files are always rejected.

---

## 3. Frontend Application Architecture (`src/`)

| Layer | Responsibility | Key Paths |
|---|---|---|
| **Routing & Lazy Loading** | Route-level `React.lazy` splitting across Website, Auth, Candidate, Client, Vendor, Staff, and Super Admin portals | `src/routes/AppRoutes.jsx` |
| **Auth & Role Guards** | Firebase Auth session + Custom Claims + Spark `staff_profiles`/`approved_vendors`/`approved_corporate_clients` resolution | `src/context/AuthContext.jsx`, `src/lib/roleRouting.js`, `src/components/auth/` |
| **Global i18n Provider** | Root-mounted language state, 39-language registry, country suggestions, RTL direction, lazy locale chunks | `src/context/CandidateLanguageContext.jsx`, `src/i18n/` |
| **Service Layer** | Domain-scoped Firestore & Worker API adapters (zero raw Firebase queries in presentational components) | `src/services/*.js` |
| **Design System** | FutureZar Sky Blue (`#159BD7`), Deep Navy (`#16324F`), Action Orange (`#FF8A35`), Frosted Glass surfaces, mobile-first Tailwind | `src/index.css`, `src/components/common/` |

---

## 4. Storage Object Key Architecture (Private Backblaze B2)

All objects reside inside the **private** Backblaze B2 bucket with **zero public read access**:

| Purpose | B2 Key Pattern | Access Policy |
|---|---|---|
| **FutureZar Dataset Clips** | `datasets/FUTUREZAR_OWNED_DATASET/{projectId}/{taskId}/{candidateUid}/{submissionId}.{ext}` | Candidate upload via presigned PUT/multipart; Admin/QC playback via short-lived signed GET |
| **Client Project Clips** | `datasets/CLIENT_PROJECT/{projectId}/{taskId}/{candidateUid}/{submissionId}.{ext}` | Candidate upload via presigned PUT/multipart; Admin/QC playback via short-lived signed GET |
| **Marketplace Sample Demos (Phase 2)** | `marketplace/samples/{datasetId}/{assetId}.{ext}` | Watermarked / low-res demo assets ONLY; signed GET issued only to verified authenticated Customers/Admins |
| **Marketplace Deliverable Packages (Phase 2)** | `marketplace/deliverables/{datasetId}/{version}/{fileId}.{ext}` | Signed GET (TTL ≤ 180s) issued ONLY after verifying active `dataset_entitlements` record matching `callerUid`, expiry, and download count |
| **Career Applicant Resumes (Phase 3)** | `careers/resumes/{jobId}/{applicationId}/{sanitizedName}.pdf` | Presigned PUT after server-verified email OTP; signed GET restricted strictly to Super Admin / HR recruitment staff |

---

## 5. Centralized Transactional Email Gateway (Stage 2 / Phase 6 — Implemented Locally)
- **Runtime:** Cloudflare Workers (`workers/futurezar-api/src/emailService.js` + `emailTemplates.js`), pure Web `fetch()` REST transport (zero Node SMTP / Firebase Blaze Cloud Functions).
- **Recommended Primary Provider:** **Resend** (with adapter support for `postmark`, `brevo`, and `custom_http`).
- **Canonical Identities (`thefuturezar.ai`):** `no-reply@thefuturezar.ai` (system/auth/onboarding/meetings), `contact@thefuturezar.ai` (public inquiries/support), `finance@thefuturezar.ai` (payouts/PAN/Bank/escalations).
- **Operational Controls:** Non-secret toggles (`system_config/email_settings`) managed in existing Admin Platform Settings (`AdminGovernancePanel.jsx`), Firestore-backed rate limits (`email_rate_limits`), idempotency (`email_idempotency`), bounded retries, and redacted delivery logs (`email_dispatch_logs`).

---

## 6. Deployment & Environment Architecture

- **Frontend Staging:** Vercel (`futurezarin.vercel.app`) with `VITE_VIDEO_API_BASE_URL=https://futurezar-api.vivekpratapsingh250.workers.dev`.
- **Frontend Production:** GoDaddy Shared Hosting static build (`dist/` + `.htaccess` SPA fallback) on `https://futurezar.ai` / `https://www.futurezar.ai`.
- **Backend API:** Cloudflare Workers (`workers/futurezar-api/`, `wrangler.toml`), CORS allowlist restricting browser calls to authorized origins.
- **Database & Rules:** Firebase Project `futurezar-b9ba2` (`firestore.rules`, `firestore.indexes.json`).

---

## 6. Stage 3 — Careers & Recruitment Sub-Architecture
- **Public Website (`/careers`, `/careers/:slug`, `public/sitemap.xml`):**
  - `CareersPage.jsx` queries Worker `GET /api/careers/jobs` (search, department, location, employmentType, pagination; Published jobs only).
  - `CareerJobDetailPage.jsx` renders full job details, updates document title/description/canonical URL, injects Schema.org `JobPosting` JSON-LD strictly for Published open roles, and hosts the OTP-verified Application Form reusing `InternationalPhoneInput` (`libphonenumber-js/max`).
- **Cloudflare Worker Careers Engine (`workers/futurezar-api/src/careersService.js`):**
  - Generates 6-digit CSPRNG OTPs stored exclusively as salted SHA-256 hashes in `career_application_otps` and dispatches via Stage 2 `emailService.js` (`career_application_otp`).
  - Issues short-lived private Backblaze B2 presigned PUT URLs (`careers/resumes/{jobId}/{randomHex}.{ext}`) ONLY after OTP verification; verifies uploaded resume existence, size, and PDF/DOC/DOCX magic bytes via signed 16-byte Range GET (`readB2ObjectHeaderBytes`).
  - Persists applications atomically via `career_application_locks` + `career_applications` + OTP consumption + resume claim, then dispatches decoupled Stage 2 applicant/admin emails (`career_application_received`, `career_admin_new_application`).
  - Admin routes (`/api/admin/careers/*`) enforce `admin`/`super_admin` JWT claims, issue ≤180s signed B2 GET URLs with mandatory `career_application_audit_logs` records, and clean up abandoned expired B2 resume uploads (`deleteB2Object`).

---

## 7. Stage 4 — Client Marketplace, Quotations & Calendly Sub-Architecture
- **Client Portal Extension (`CorporateDashboard.jsx` + `ClientMarketplaceModules.jsx`):**
  - Strictly gated by `ProtectedRoleRoute` + server-side `resolveApprovedClientAuthorization()` (`approved_corporate_clients/{uid}` with `status == 'APPROVED' && accountStatus == 'ACTIVE'`).
  - Lazy-loads `Marketplace`, `Sample Library`, `My Inquiries`, `Quotations` (with printable PDF sheet & explicit confirmation), and `Meetings` (lazy-loads `https://assets.calendly.com/assets/external/widget.js` only when configured and opened).
- **Cloudflare Worker Marketplace & Calendly Services (`marketplaceService.js` + `calendlyService.js`):**
  - Dynamic categories & Published-only listings; isolated private B2 sample previews (`marketplace/samples/{datasetId}/{randomHex}.{ext}`, ≤180s signed GET + audit log); idempotent client inquiries; immutable sent quotation snapshots (`client_quotation_versions`); official Calendly v2 HMAC-SHA256 webhook receiver (`POST /api/meetings/calendly-webhook`, 5-min replay tolerance, deduplication, reschedule/cancel handling) + optional `scheduled()` reminder handler (inactive until `[triggers] crons` is enabled).
  - Stage 5 payments and paid dataset entitlements are strictly excluded from Stage 4.

---

## 8. Stage 5 — Payment Gateway, Paid Entitlements & Secure Dataset Downloads Sub-Architecture
- **Provider-Agnostic Payment Adapter (`workers/futurezar-api/src/paymentAdapters.js`):**
  - Pure Web Crypto (`crypto.subtle`) + Fetch API implementation (100% Cloudflare Workers & Firebase Spark compatible; zero Node SDKs).
  - Supports **Razorpay** (recommended primary for India INR/UPI/cards/netbanking/international), **Cashfree**, **PayU**, and **Custom HTTPS**, controlled solely via Worker secrets (`PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`). Fails closed (`503 PAYMENT_GATEWAY_NOT_CONFIGURED`) when unconfigured.
- **Orders, Verified Webhooks, Reconciliation & Refunds (`workers/futurezar-api/src/paymentsAndEntitlementsService.js`):**
  - Orders (`client_orders`) are created strictly from immutable Accepted Stage 4 quotation snapshots (`client_quotation_versions/{quotationId}_v{versionNumber}`), computing authoritative `amountMinor` and `currency` server-side with atomic duplicate-order prevention.
  - Browser checkout return callbacks NEVER grant dataset access; entitlements activate ONLY after server-side payment verification or cryptographically verified webhook delivery (`POST /api/payments/webhook/:provider`), exact amount/currency match, atomic event deduplication (`payment_webhook_events`), and canonical 10-state transition (`Created` → `Captured`). Discrepancies write `payment_reconciliation_records` and block access activation.
  - Refunds (`refund_requests`) revoke active linked entitlements (`Refunded`) and log immutable audit trails.
- **Private B2 Deliverables & Honest Large-File Download Architecture:**
  - Deliverables are strictly isolated under `marketplace/deliverables/{datasetId}/{randomHex}.{ext}` (never `datasets/` or `marketplace/samples/`), uploaded directly by Admin via short-lived presigned PUT and verified via B2 Range check.
  - Authorized downloads verify approved client identity, entitlement ownership, `Active` status, non-expiry, download quota, and linked `Captured` payment before issuing ≤180s signed B2 GET URLs.
  - Backblaze B2 signed GET URLs natively support standard HTTP `Range` headers for resumable downloads and multi-part manifest archives without proxying bytes through Cloudflare Workers or Firestore.
  - **Honest Completion Limitation:** Issuing a B2 presigned GET URL only proves download authorization (`eventType: 'AUTHORIZATION_ISSUED'`, `downloadCompletionVerified: false` in `dataset_download_logs`), not client-side transfer completion or byte-count receipt.
- **Portal Separation Preserved:**
  - Corporate Client Dashboard (`CorporateDashboard.jsx` + lazy `ClientPaymentsAndDownloadsModules.jsx`): adds `Orders & Payments` and `Dataset Downloads` tabs.
  - Super Admin Command Center (`SuperAdminDashboard.jsx` + lazy `PaymentAndEntitlementsPanel.jsx` under `PARTNERS & COMPLIANCE` → `Payments & Access`): strictly separate from Candidate Payouts (`SuperAdminFinancePanel.jsx`).

---

## 9. Stage 6 — Candidate Finance, PAN/Bank Verification & Payouts Sub-Architecture
- **Complete Separation from Stage 5 Client Commerce:** Candidate finance uses dedicated Worker routes (`/api/candidate-finance/*`, `/api/admin/candidate-finance/*`, `/api/candidate-finance/payout-webhook/:provider`), dedicated adapters (`workers/futurezar-api/src/candidatePayoutAdapters.js`), and the extended existing `SuperAdminFinancePanel.jsx` & `CandidateWalletPage.jsx` — never overlapping Stage 5 client orders, payments, or dataset entitlements.
- **Provider-Agnostic KYC & Indian Payout Adapters (`candidatePayoutAdapters.js`):**
  - Pure Web Crypto + Fetch API (100% Cloudflare Workers & Firebase Spark compatible).
  - **PAN Verification Adapter:** Supports `cashfree_verification`, `surepass`, `signzy`, `custom_http`; falls back honestly to `UnderReview` (`MANUAL_REVIEW`) when unconfigured — format validation NEVER marks PAN `Verified`.
  - **Bank Verification Adapter (Penny-Drop / Penniless):** Supports `razorpayx_fav`, `cashfree_verification`, `surepass`, `custom_http`; falls back honestly to `UnderReview` (`MANUAL_REVIEW`) when unconfigured — IFSC/account format NEVER marks bank `Verified`.
  - **Indian Payout Provider Adapter:** Supports **RazorpayX (`razorpayx`, recommended primary)**, **Cashfree Payouts (`cashfree_payouts`)**, **PayU Payouts (`payu_payouts`)**, and **Custom HTTPS (`custom_http`)** with idempotency keys (`fz_payout_{withdrawalId}_a{n}`), timeout guards, cryptographic webhook verification, and mandatory pre-retry provider status checks (`fetchCandidatePayoutStatus`). Fails closed (`503 PAYOUT_PROVIDER_NOT_CONFIGURED`) when unconfigured; manual UTR confirmation remains explicitly supported for Super Admin.
- **Server-Authoritative Withdrawal Eligibility & Atomic Balance Protection (`candidateFinanceService.js`):**
  - Enforces active candidate status, verified PAN (configurable policy, default `true`), verified bank account, ₹1,000 minimum withdrawal, sufficient available balance, and atomic `withdrawal_locks/{uid}` creation (`exists: false`) on the server.
  - Protects against negative balances using optimistic concurrency (`_updateTime`) on `wallet_accounts` and blocks blind retries of uncertain payout outcomes (`409 RECONCILIATION_REQUIRED`) until provider reconciliation confirms status.

---

## 10. Stage 7 — Unified Admin Command Center, RBAC & Operational Telemetry Sub-Architecture
- **Single Unified Command Center (`SuperAdminDashboard.jsx`):** Extends the existing lazy-loaded Super Admin Command Center into 15 operational areas (Overview, Candidates, HR & Staff, Work Reports, Dataset Tasks, Careers & Recruitment, Corporate Clients, Marketplace & Quotes, Orders & Payments, Candidate Finance, KYC & Verification, Meetings & Calendly, Email & Communications, Platform Settings, Security & Audit Logs) with URL query synchronization (`?tab=...&subTab=...&status=...&view=...`) so browser back/forward preserves exact drill-down filters.
- **Server-Authoritative Aggregation, Search & Unified Audit (`workers/futurezar-api/src/adminCommandCenterService.js`):**
  - Strictly distinguishes verified Firebase custom claims (`super_admin`, `admin`) from `staff_profiles` records (`hr`, `finance_executive`, `support_executive`, `quality_analyst`, `staff_admin_scoped`).
  - Aggregates cross-module KPIs server-side with date-range filtering (`all`, `7d`, `30d`, `90d`), vendor deduplication across `vendors` + `approved_vendors`, HR scoping (`assignedStaffUid || assignedHrUid`), and `null` redaction for unauthorized modules (never fabricating counts).
  - Provides permission-aware operational search (never exposing unauthorized modules or raw PAN/bank fields) and a read-only paginated aggregator (`AdminUnifiedAuditPanel.jsx`) across existing immutable audit collections without merging or altering write protections.
