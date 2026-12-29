# FutureZar — Recommended Implementation Roadmap & Execution Order

**Strategy:** Sequence phases strictly by **real technical dependencies** (not blindly 1→10) so shared infrastructure (live Firestore rules, Email OTP/dispatch, Payment Gateway webhooks) is built ONCE and reused cleanly by Careers, Client Marketplace, and Contributor PAN Retry without rework.

---

## Recommended Execution Order

### Step 0 — Immediate Unblock (Before Phase 1 Code Starts)
- **Action:** Owner deploys the already-verified local `firestore.rules` and `firestore.indexes.json` to `futurezar-b9ba2` (`npx firebase-tools deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2`).
- **Why First:** Immediately resolves production `Missing or insufficient permissions` on Candidate My Recording Tasks, new Candidate registration persistence (including international phone & `customIndustry`), and Root Super Admin recording task creation.
- **Decisions Needed from Owner:**
  1. Confirm canonical email domain: `thefuturezar.ai` (`contact@thefuturezar.ai`, `no-reply@thefuturezar.ai`, `finance@thefuturezar.ai`) vs `futurezar.ai`.
  2. Confirm whether Pricing CTA Customers enter `/corporate/dashboard` immediately after email verification (for Sample Data + Inquiries only, with full datasets strictly gated by payment + entitlement).

---

### Stage 1 — Phase 1 (Public Website Enhancements) + Phase 4 Remainder (Universal Strong Password & Phone Consistency)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (zero `firestore.rules` edits required).
- **Completed Locally:**
  1. New `/pricing` page ([PricingPage.jsx](file:///e:/Websites/Clients/futurezar.in/src/pages/website/PricingPage.jsx)) with `Sample Data`, `Pilot Collections`, `Enterprise Programs`, interactive Dataset Category & Recording Hours (`500 – 1,000 Hours`) pre-selector, and `Pricing` link in `Header.jsx` + `Footer.jsx`.
  2. Footer updated via `src/config/publicSiteConfig.js` to `contact@thefuturezar.ai` + all 5 social icons (`Instagram`, `X`, `YouTube`, `Facebook`, `LinkedIn`) safely disabled until genuine URLs are provided (Admin CMS deferred to Phase 2/8).
  3. Removed public exposure of `admin@futurezar.ai` / `admin@thefuturezar.ai` across all public pages and unified public contact email references to `contact@thefuturezar.ai`.
  4. Removed `Preview Vendor Dashboard` and public `/vendor/dashboard` links from `BecomeVendorPage.jsx`, `HowItWorksPage.jsx`, and `Footer.jsx`.
  5. Updated `HowItWorksPage.jsx` Vendor step from `Manage Shifts & Attendance` → `Manage Your Team`.
  6. Unified 5-rule strong password validation & live checklist across `firebaseAuth.js` (`evaluatePasswordStrength`, `changeCurrentUserPassword`), `VendorRegistrationForm`, `CorporateRegistrationForm`, `ResetPasswordPage`, and `CandidateSimplifiedProfile` (while keeping `LoginPage` backward-compatible via `validateLoginPassword`); wired `InternationalPhoneInput` (E.164) into Vendor & Corporate forms; enabled international State/Region & 3–12 alphanumeric postal editing in `CandidateSimplifiedProfile`.
- **Remaining for Deployment:** Manual `firestore.rules` deploy + manual Git commit/push & staging/production deploy; supply genuine official social URLs when ready.

---

### Stage 2 — Phase 6 Foundation (Professional Email System & Worker Email Gateway)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (requires owner provider secrets & DNS setup before live delivery).
- **Completed Locally:**
  - Provider comparison & primary recommendation: **Resend** (with pure Web `fetch()` adapter also supporting `postmark`, `brevo`, `custom_http` — zero external npm dependencies, zero Blaze Cloud Functions).
  - Centralized Worker email gateway (`workers/futurezar-api/src/emailService.js` + `emailTemplates.js`) with 4 routes (`/api/email/status`, `/api/email/logs`, `/api/email/send`, `/api/email/contact-inquiry`), 3 canonical senders (`no-reply@thefuturezar.ai`, `contact@thefuturezar.ai`, `finance@thefuturezar.ai`), 12 bilingual (`en`/`hi`) responsive HTML + plain-text templates, Calendly meeting hooks, rate limiting, idempotency, bounded retries, and sensitive-data log redaction.
  - Extended existing `AdminSystemConfigPanel` (`AdminGovernancePanel.jsx`) with Email Provider Status, Sender/Template Activation Toggles (`system_config/email_settings`), and Delivery Logs viewer.
  - Wired `ContactPage.jsx` to `/api/email/contact-inquiry` with honeypot anti-spam and honest unconfigured fallback.
- **Pending Owner Actions Before Live Production Delivery:** Configure Resend (or approved provider) account, add `EMAIL_PROVIDER` & `EMAIL_API_KEY` via `wrangler secret put`, configure `thefuturezar.ai` SPF/DKIM/DMARC/Return-Path DNS records, provision monitored mailboxes for `contact@thefuturezar.ai` and `finance@thefuturezar.ai`, deploy Worker & frontend manually.

---

### Stage 3 — Phase 3 (Careers & Recruitment Management)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (requires manual Worker/rules/indexes/frontend deployment and Worker secrets `CAREERS_OTP_PEPPER` + Stage 2 Email Provider secrets).
- **Completed Locally:**
  - Extended Stage 2 Email Gateway (`emailTemplates.js`) with 4 bilingual (`en`/`hi`) career templates (`career_application_otp`, `career_application_received`, `career_admin_new_application`, `career_application_status_update`).
  - Built Cloudflare Worker Careers engine (`workers/futurezar-api/src/careersService.js` + `b2Signer.js` 16-byte Range GET magic-byte check & object delete + `firestoreRest.js` `deleteDoc` + 15 routes in `index.js`).
  - Added strict Firestore Security Rules (Section 22 in `firestore.rules`) via `firestore-rules-author` and 7 composite indexes in `firestore.indexes.json` for `career_jobs`, `career_applications`, `career_application_otps`, `career_resume_upload_sessions`, `career_application_locks`, `career_application_audit_logs`.
  - Replaced mock `CareersPage.jsx` with live searchable/filterable/paginated `/careers`, created `/careers/:slug` (`CareerJobDetailPage.jsx`) with Schema.org `JobPosting` JSON-LD SEO, `public/sitemap.xml`, OTP-verified application form reusing `InternationalPhoneInput`, and direct private B2 resume upload.
  - Added lazy-loaded `CareersManagementPanel.jsx` inside `SuperAdminDashboard.jsx` (`WORKFORCE & TEAMS` → `Careers & Recruitment`) for full Job CRUD, Draft-only safe deletion, Application pipeline, Private Internal Notes, Audited Resume Download, CSV Export, and Abandoned Upload Cleanup.
  - Verified with **22/22 unit files (141/141 tests)**, **14/14 Firestore Emulator security files (55/55 tests)**, **Vite production build**, and **desktop `1440×900` & mobile `390×844` browser checks**.

---

### Stage 4 — Phase 2A & 2B (Client Data Marketplace, Sample Library, Inquiries, Quotations & Calendly)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (requires manual Worker/rules/indexes/frontend deployment and external Calendly + Email Provider secrets).
- **Completed Locally:**
  - Extended existing `CorporateDashboard.jsx` with lazy-loaded `ClientMarketplaceModules.jsx` (`Marketplace`, `Sample Library`, `My Inquiries`, `Quotations`, `Meetings`), `/pricing` query preselection, and approval gating (zero second client portal).
  - Added lazy-loaded `MarketplaceOperationsPanel.jsx` inside `SuperAdminDashboard.jsx` (`PARTNERS & COMPLIANCE` → `Marketplace & Quotes`).
  - Built Cloudflare Worker `marketplaceService.js` + `calendlyService.js` (dynamic categories/datasets, isolated private B2 `marketplace/samples/` previews ≤180s, idempotent 9-status inquiries, immutable `client_quotation_versions` snapshots + server-recorded client acceptance, Calendly v2 HMAC-SHA256 webhook receiver with 5-min replay protection + reschedule/cancel sync + lazy inline embed + ready-to-enable `scheduled()` reminder handler).
  - Added 5 bilingual (`en`/`hi`) Marketplace & Quotation templates to Stage 2 `emailTemplates.js`, strict Section 23 Firestore rules (`firestore.rules`), and 9 composite indexes (`firestore.indexes.json`).
  - Verified with **23/23 unit files (145/145 tests)**, **15/15 Firestore Emulator security files (57/57 tests)**, **Vite production build**, and **desktop/mobile browser verification**.
- **Explicitly Deferred to Stage 5:** Payment gateway integration, paid dataset entitlements, and final production dataset downloads.

---

### Stage 5 — Phase 2C (Payment Gateway, Paid Entitlements & Secure Private B2 Dataset Downloads)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (requires manual Worker/rules/indexes/frontend deployment and owner payment gateway merchant secrets).
- **Completed Locally:**
  - Provider-agnostic Cloudflare Worker Payment Adapter (`workers/futurezar-api/src/paymentAdapters.js`) supporting **Razorpay** (recommended primary for India), **Cashfree**, **PayU**, and **Custom HTTPS** using pure Web Crypto & Fetch API (fails closed `503 PAYMENT_GATEWAY_NOT_CONFIGURED` until secrets are set).
  - Full Worker Orders, Payments, Webhooks, Reconciliation, Refunds, Entitlements & Private B2 Deliverable Download service (`workers/futurezar-api/src/paymentsAndEntitlementsService.js`, 22 routes in `index.js`) — orders created strictly from immutable Accepted Stage 4 quotation snapshots, exact minor-unit amount/currency validation, cryptographic webhook verification + replay window + atomic `payment_webhook_events` deduplication, discrepancy tracking (`payment_reconciliation_records`), refund revocation, isolated `marketplace/deliverables/{datasetId}/...` ≤180s signed GET URLs supporting HTTP Range resume, and honest `AUTHORIZATION_ISSUED` (`downloadCompletionVerified: false`) audit logging.
  - Added 9 bilingual (`en`/`hi`) Stage 5 email templates in `emailTemplates.js`, strict Section 24 Firestore security rules (`firestore.rules`) via `firestore-rules-author`, and 9 composite indexes (`firestore.indexes.json`).
  - Extended `CorporateDashboard.jsx` lazily with `ClientPaymentsAndDownloadsModules.jsx` (`Orders & Payments`, `Dataset Downloads`) and `SuperAdminDashboard.jsx` lazily with `PaymentAndEntitlementsPanel.jsx` (`PARTNERS & COMPLIANCE` → `Payments & Access`, preserving Candidate Finance strictly separate).
  - Verified with **24/24 unit files (147/147 tests)**, **16/16 Firestore Emulator security files (58/58 tests)**, **Vite production build**, **secret scan**, and **desktop `1440×900` & mobile `390×844` browser checks**.
- **Pending Owner Actions Before Live Payments:** Provision approved merchant account (Razorpay recommended), add Worker secrets (`PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`), configure gateway webhook URL `https://<worker-host>/api/payments/webhook/<provider>`, deploy Worker/rules/indexes/frontend manually, and run sandbox end-to-end checkout & webhook tests.

---

### Stage 6 — Phase 7 (Candidate Finance, PAN Verification, Bank Account Verification & Candidate Payouts)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (requires manual Worker/rules/indexes/frontend deployment; external KYC & payout provider secrets remain optional with honest Manual Review / Manual UTR fallback).
- **Completed Locally:**
  - Preserved existing `wallet_accounts`, `wallet_transactions`, `withdrawal_requests`, `withdrawal_locks`, `candidate_payout_profiles`, ₹1,000 minimum withdrawal, `work_reports` hourly calculations, and complete separation from Stage 5 client commerce.
  - Built provider-agnostic KYC & Indian Payout adapters (`workers/futurezar-api/src/candidatePayoutAdapters.js`: PAN adapter, Bank penny-drop adapter, RazorpayX primary recommendation / Cashfree Payouts / PayU / Custom HTTPS payout adapter, webhook HMAC verification, mandatory pre-retry status lookup).
  - Built Worker candidate finance engine (`workers/futurezar-api/src/candidateFinanceService.js`, 18 routes in `index.js`, 7 bilingual `en`/`hi` finance templates in `emailTemplates.js`).
  - Added Section 25 Firestore security rules (`firestore.rules` via `firestore-rules-author`) + 6 composite indexes (`firestore.indexes.json`) for `candidate_pan_verifications`, `candidate_bank_verifications`, `kyc_uniqueness_locks`, `candidate_payout_webhook_events`, `candidate_payout_reconciliations`, `candidate_finance_audit_logs`.
  - Extended existing `CandidateWalletPage.jsx` (+ `CandidateKycVerificationCards.jsx`) and `SuperAdminFinancePanel.jsx` (+ `SuperAdminFinanceKycTabs.jsx`) with zero duplicate finance dashboards.
  - Verified with **25/25 unit files (150/150 tests)**, **17/17 Firestore Emulator security files (59/59 tests)**, **Vite production build**, **0-match secret scan**, and **6/6 desktop/mobile browser checks**.

---

### Stage 7 — Phase 8 (Unified Admin Command Center, RBAC & Operational Management)
- **Status:** **IMPLEMENTED LOCALLY — TESTS PASSED — NOT DEPLOYED** (requires manual Worker & frontend deployment; zero `firestore.rules` weakenings).
- **Completed Locally:**
  - Formalized unified 15-module × 9-role RBAC permission matrix (`src/lib/adminRbacMatrix.js`) mirrored server-side in `workers/futurezar-api/src/adminCommandCenterService.js` (strictly distinguishing Firebase custom claims from `staff_profiles` records).
  - Extended existing `SuperAdminDashboard.jsx` (zero duplicate Admin portal) with role-filtered navigation covering all 15 operational areas (adding direct entries for `Meetings & Calendly`, `KYC & Verification`, `Email & Communications`, and `Security & Audit Logs`), URL-synced drill-down state (`useSearchParams`), HR `assignedStaffUid || assignedHrUid` fix, debounced permission-aware search (`AdminOverviewExtensions.jsx`), date-range-filtered server-authoritative KPI grid with exact drill-down parity, lazy-loaded `AdminUnifiedAuditPanel.jsx`, and 25-row pagination in `CandidateAssignmentPanel.jsx`.
  - Verified with **26/26 unit files (152/152 tests)**, **17/17 Firestore Emulator security files (59/59 tests)**, **Vite production build**, **0-match secret scan**, and **8/8 desktop/mobile browser checks**.

---

### Stage 8 — Phase 5 (Complete App-Wide Multilingual Coverage & Completeness Gate)
- **Why After Feature UIs Stabilize:** Performing full key extraction and translation across Public Website, Client, Vendor, Staff, Admin, and Careers once all new screens exist prevents repeated re-translation churn!
- **Deliverables:**
  - Zero hardcoded untranslated UI strings across all portals & website pages.
  - Admin Country & Language Management (`public_site_config/countries_languages`).
  - Automated translation completeness check script (`scripts/check-i18n-completeness.mjs`) verifying key parity before deployment.

---

### Stage 9 — Phase 9 & Phase 10 (Security Hardening, IDOR Audit & Full Acceptance Suite)
- **Deliverables:**
  - Full Firestore Emulator security test expansion for every new collection.
  - Worker unit & negative security tests (IDOR, replay webhooks, forged OTP, attempt cap bypass, unauthorized downloads).
  - Complete end-to-end Contributor, Client, Careers, Admin & Multilingual acceptance verification + documentation refresh.
