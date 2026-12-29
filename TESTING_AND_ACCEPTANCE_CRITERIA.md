# FutureZar — Testing & Acceptance Criteria

**Policy:** No phase is marked complete merely because UI renders. Every phase requires automated unit tests, Firestore Emulator security rules tests, Cloudflare Worker negative security tests, Vite production build verification, and responsive desktop/mobile verification.

---

## 1. Current Verified Baseline (Post-Stage 2 Local Build — Not Yet Deployed)
- **Unit & Worker Tests (`npm run test:unit`):** **134/134 PASS** across 21 test suites (including `stage1PublicAndValidation.test.js` and `stage2EmailInfrastructure.test.js`).
- **Firestore Emulator Security Rules (`tests/security`):** **52/52 PASS** across 13 test suites (zero `firestore.rules` weakenings; `system_config/email_settings` uses existing Super Admin rules).
- **Production Build (`npm run build`):** **PASS** (zero errors, lazy-chunked routes, locale packs & Admin panel).

---

## 2. Phase-by-Phase Acceptance Gates

### Phase 1 — Public Website Enhancements *(Stage 1 — Verified Locally, Not Deployed)*
- [x] `Pricing` link appears in desktop header & mobile drawer; `/pricing` renders `Sample Data`, `Pilot Collections`, and `Enterprise Programs` cleanly on mobile and desktop.
- [x] Clicking any Pricing CTA routes cleanly into Customer registration with tier, category, and hour-band context preserved.
- [x] Footer displays `contact@thefuturezar.ai` and all 5 social icons (`Instagram`, `X`, `YouTube`, `Facebook`, `LinkedIn`) backed by non-secret `publicSiteConfig.js` (safely disabled until genuine URLs are supplied; Admin CMS panel pending Phase 2/8).
- [x] Static unit test confirms ZERO occurrences of `admin@thefuturezar.ai` or `admin@futurezar.ai` on public-facing pages.
- [x] `Preview Vendor Dashboard` button and public preview links to `/vendor/dashboard` are completely removed from `BecomeVendorPage.jsx`, `HowItWorksPage.jsx`, and `Footer.jsx`; authenticated `/vendor/dashboard` access remains protected.
- [x] `HowItWorksPage.jsx` Vendor section reads `Manage Your Team` (and zero occurrences of `Manage Shift(s) & Attendance`).

### Phase 2 — Client Portal & Data Marketplace
- [ ] Customer registers with Full Name, Company, Business Email, International Mobile, Country, Strong Password → verifies email → logs into Client Dashboard.
- [ ] Newly registered Customer can browse published sample categories and view signed demo videos/images, but **cannot** access full deliverable files or private B2 keys (verified by HTTP 403 negative test).
- [ ] Customer submits purchase inquiry (category, hours, format, resolution, annotations) → appears immediately in Super Admin Command Center → Admin creates quotation using configurable category pricing → Customer views quotation.
- [ ] Calendly booking embeds/links cleanly, syncs meeting status into `customer_meetings`, and updates Admin visibility.
- [ ] **Payment Security Gate:** Forged client redirect or forged webhook signature is rejected (`HTTP 401/403`); valid signed webhook transitions `payment_orders` to `PAID_VERIFIED` idempotently (replayed event ignored) and allocates `dataset_entitlements`.
- [ ] **Anti-IDOR Download Gate:** Customer A receives short-lived signed URL (TTL ≤ 180s) for allocated file only and logs to `dataset_download_logs`; Customer B attempting Customer A's `entitlementId` or `fileId` receives `HTTP 403`; expired or revoked entitlement returns `HTTP 403`.

### Phase 3 — Careers & Recruitment
- [ ] Admin creates, edits, publishes, unpublishes, archives, and deletes unpublished jobs (`career_jobs`).
- [ ] Only `PUBLISHED` jobs appear on `/careers` (unauthenticated Firestore read of `DRAFT`/`ARCHIVED` jobs denied by rules).
- [ ] Clicking `View More` displays full job description, qualifications, salary range, and deadline.
- [ ] Submitting `Apply Now` validates international mobile, LinkedIn URL, experience, and resume file type/size → sends server-generated OTP to applicant email → rejects wrong/expired OTP → accepts & persists application + private B2 resume ONLY after verified OTP.
- [ ] Admin views applications, updates 6-state recruitment status, and downloads resumes via short-lived signed URL (public/candidate resume access denied).

### Phase 4 — Contributor Registration Enhancements *(Stage 1 Hygiene — Verified Locally, Not Deployed)*
- [x] All account creation, password reset, and password change forms enforce 5-rule strong password + live checklist (while `LoginPage` preserves existing-user login compatibility).
- [x] International mobile validation (`libphonenumber-js/max`) rejects invalid/short/long numbers per country across Candidate, Vendor, and Corporate forms and normalizes to E.164.
- [x] Recording Device (`Smartphone -> Android/iPhone` vs `Other -> 9 multi-select equipment + Other Device custom input`), `Preferred Industry -> Other`, and international Candidate Profile State/Postal editing work end-to-end.

### Phase 5 — Complete Multilingual System
- [ ] Switching to Hindi (`hi`) or any supported language translates **100% of UI labels**, navigation, buttons, forms, validation errors, modals, tables, empty states, and dashboard cards across Public Website, Candidate, Client, Vendor, Staff, Admin, and Careers portals.
- [ ] Automated completeness script (`scripts/check-i18n-completeness.mjs`) verifies zero missing keys across active UI language packs.
- [ ] Language preference persists across reload, login, logout, and across devices via Firestore profile sync.
- [ ] RTL layout (`dir="rtl"`) renders cleanly for Urdu & Arabic without broken alignment.

### Phase 6 — Professional Email System *(Stage 2 — Verified Locally With Mocked Provider, Not Deployed)*
- [x] 12 responsive HTML + plain-text email templates (including 4 Calendly hooks) render cleanly in English (`en`) and Hindi (`hi`) with FutureZar branding and strict HTML escaping (XSS-safe) + HTTPS URL validation.
- [x] Senders strictly locked to `no-reply@thefuturezar.ai`, `contact@thefuturezar.ai`, and `finance@thefuturezar.ai`; zero SMTP/API secrets in frontend bundles or Firestore.
- [x] Rate limiting (`429`), idempotency replay protection (`ALREADY_SENT`), bounded retries on transient `429`/`5xx`/timeouts, fail-closed `503 EMAIL_PROVIDER_NOT_CONFIGURED`, and sensitive-data redaction in `email_dispatch_logs` all verified by automated Worker tests.
- [ ] Live provider delivery test (requires owner Resend/provider account, `wrangler secret put`, and verified `thefuturezar.ai` SPF/DKIM/DMARC DNS records).

### Phase 7 — Contributor Profile & Payout Verification
- [ ] Contributor edits allowed personal, location, contact, device, work preference, education, and industry fields; protected admin/wallet/role fields remain rejected by Firestore rules; edits write to `candidate_profile_audit`.
- [ ] Minimum withdrawal remains strictly **₹1,000** (`validateWithdrawalRequest` + Firestore rules).
- [ ] Payout requests are blocked until PAN verification status is `VERIFIED`.
- [ ] PAN attempt 1 runs free; if failed, UI prompts ₹5 paid retry → gateway webhook verifies ₹5 payment server-side → unlocks attempt 2; provider/network timeouts NEVER charge or decrement remaining attempts.
- [ ] Separate 5-attempt caps enforced server-side for PAN and Bank verification; attempting a 6th call (even via direct API or page refresh) returns `HTTP 429` and displays `finance@thefuturezar.ai` escalation contact.

### Phase 8 — Super Admin Command Center
- [ ] All 20 Admin modules are accessible strictly to authorized roles.
- [ ] Clicking every overview KPI card navigates to the exact target module & filter, and the KPI number matches the filtered record count 1:1.
- [ ] Newly registered contributors appear immediately in Admin Panel (`All`, `Pending Verification`, `Verified`, `Rejected / Suspended`), and Root Super Admin task creation succeeds in live production after deploying `firestore.rules`.

### Phase 9 & Phase 10 — Security & Regression Gate
- [ ] Zero regression in existing Client Recording Workflow (22-language guides, Excel Upload Center), Contributor Video Recording (60s min actual duration, dynamic 10 GB B2 multipart upload), Smart Video QC, 0.5x–3x QC Playback, and Dataset Library & Export.
- [ ] `npm run test:unit` passes 100%, Firestore Emulator `tests/security` passes 100%, `npm run build` succeeds with zero secrets in `dist/assets/*.js`.

---

## Stage 3 (Careers & Recruitment) Automated Verification Ledger (Local — Verified)
- **Unit & Worker Test Suite (`npm.cmd run test:unit`):** **22/22 files, 141/141 tests PASS** (`8.45s`), including `tests/unit/stage3Careers.test.js` (Jobs CRUD & Draft-only delete guard, Admin RBAC, OTP salted SHA-256 hashing/cooldown/resend invalidation/max attempts/expiry/context binding/anti-replay/non-enumeration, PDF/DOC/DOCX MIME & magic-byte validation, spoofed resume auto-deletion, duplicate application lock, decoupled email notification persistence, ≤180s audited Admin resume URL, private internal notes isolation, CSV formula neutralization, abandoned upload cleanup, and `JobPosting` JSON-LD).
- **Firestore Emulator Security Suite (`npx.cmd firebase-tools emulators:exec --only firestore --project futurezar-b9ba2 "npx.cmd vitest run tests/security --fileParallelism=false"`):** **14/14 files, 55/55 tests PASS** (`43.97s`), including `tests/security/stage3Careers.rules.test.js`.
- **Vite Production Build (`npm.cmd run build`):** **PASS** (`15.68s`); lazy chunks verified (`CareerJobDetailPage`: `22.91 kB`, `CareersManagementPanel`: `32.60 kB`); zero secret values in `dist/assets/*.js`.
- **Desktop (`1440×900`) & Mobile (`390×844`) Browser Verification:** **PASS** on `/careers`, `/careers/sample-unavailable-role`, `/pricing`, and `/login` (zero uncaught JS errors, zero horizontal overflow on `390×844`, canonical URL & page title verified, zero hardcoded mock jobs).
- **Pending Live Post-Deploy Verification (Manual Owner Action):** Live Resend/provider OTP email delivery, live Backblaze B2 resume PUT + 16-byte Range GET verification + Admin signed download after deploying Worker, `firestore.rules`, `firestore.indexes.json`, and frontend.

---

## Stage 4 (Client Marketplace, Quotations & Calendly) Automated Verification Ledger (Local — Verified)
- **Unit & Worker Test Suite (`npm.cmd run test:unit`):** **23/23 files, 145/145 tests PASS** (`6.34s`), including `tests/unit/stage4MarketplaceAndCalendly.test.js` (Published vs Draft/Archived visibility, dynamic categories, pending/candidate `403` RBAC, isolated `marketplace/samples/` B2 signing & `datasets/` leak rejection, idempotent inquiries & internal note stripping, immutable sent quotation snapshots & `409` direct-edit block, v2 revision preserving v1, cross-client IDOR `403`, expiry `410`, explicit confirmation & `paymentProcessed: false` recording, Calendly HMAC-SHA256 valid/invalid/expired-replay/duplicate webhooks, booking/cancel/reschedule sync, anti-IDOR `trackingToken` tampering detection, idempotent 24h cron reminders, and all 5 bilingual Stage 4 templates).
- **Firestore Emulator Security Suite (`tests/security --fileParallelism=false`):** **15/15 files, 57/57 tests PASS** (`44.32s`), including `tests/security/stage4Marketplace.rules.test.js`.
- **Vite Production Build (`npm.cmd run build`):** **PASS** (`15.78s`); lazy chunks verified (`ClientMarketplaceModules`: `36.30 kB`, `MarketplaceOperationsPanel`: `29.47 kB`, `CorporateDashboard`: `24.16 kB`); zero Calendly/Email/B2 secret values in `dist/assets/*.js`.
- **Desktop (`1440×900`) & Mobile (`390×844`) Browser Verification:** Verified on local Vite preview (`127.0.0.1:4176`) — unauthenticated `/corporate/dashboard` strictly redirected to `/login?redirect=...`, zero uncaught JS errors, zero mobile horizontal overflow across `/pricing`, `/careers`, and `/login`.
- **Pending External Configuration / Live Testing:** Live Calendly Standard+ webhook subscription test, live `CALENDLY_WEBHOOK_SIGNING_KEY`/`CALENDLY_STATE_SIGNING_SECRET`/`CALENDLY_PAT` secrets, optional `[triggers] crons` activation for 24h/1h reminders, and live Resend email delivery.

---

## Stage 5 (Payment Gateway, Paid Entitlements & Secure Dataset Downloads) Automated Verification Ledger (Local — Verified)
- **Unit & Worker Test Suite (`npm.cmd run test:unit`):** **24/24 files, 147/147 tests PASS** (`6.89s`), including `tests/unit/stage5PaymentsAndEntitlements.test.js` (fail-closed unconfigured gateway `503`, Razorpay/Cashfree/PayU/Custom HTTPS signature verification & replay rejection, immutable Accepted quotation snapshot order creation, client amount/currency tampering rejection, duplicate-order atomic lock, invalid/replayed webhook rejection, amount-mismatch reconciliation alert blocking access, multi-dataset entitlement activation only on verified `Captured` payment, isolated `marketplace/deliverables/{datasetId}/...` B2 upload & ≤180s signed GET authorization, cross-client IDOR `403`, expired/revoked/quota-exceeded `403`, honest `AUTHORIZATION_ISSUED` / `downloadCompletionVerified: false` download logging, refund approval + automatic entitlement revocation to `Refunded`, and all 9 bilingual Stage 5 email templates).
- **Firestore Emulator Security Suite (`npx.cmd firebase-tools emulators:exec --only firestore --project futurezar-b9ba2 "npx.cmd vitest run tests/security --fileParallelism=false"`):** **16/16 files, 58/58 tests PASS** (`41.68s`), including `tests/security/stage5PaymentsAndEntitlements.rules.test.js` (verifying `marketplace_deliverables` prefix isolation, blocking `datasets/`/`marketplace/samples/`/`..` traversal, locking all 9 Stage 5 collections to Worker-only writes, blocking direct client reads of private B2 keys & financial tables, and preserving Admin/Super Admin read access).
- **Vite Production Build (`npm.cmd run build`):** **PASS** (`15.47s`); lazy chunks verified (`PaymentAndEntitlementsPanel-6vYVMHzX.js`: `15.89 kB` / `4.62 kB` gzip; `ClientPaymentsAndDownloadsModules-BcBKY-4c.js`: `16.28 kB` / `4.66 kB` gzip); secret scan confirmed zero payment, Calendly, B2, or email secret values in `dist/assets/*.js`.
- **Desktop (`1440×900`) & Mobile (`390×844`) Browser Verification:** Verified on local Vite preview (`http://127.0.0.1:4177`) — unauthenticated `/corporate/dashboard` redirected strictly to `/login?redirect=%2Fcorporate%2Fdashboard` and `/super-admin/dashboard` redirected strictly to `/login?redirect=%2Fsuper-admin%2Fdashboard` (zero Orders/Payments/Downloads/Admin panels exposed), `/pricing` & `/login` passed at `1440×900` and `390×844` with `0` console errors and no horizontal scroll overflow, and `/careers` rendered cleanly with graceful handling of expected local-origin CORS against the already-deployed production Worker.
- **Pending External Configuration / Live Testing (Manual Owner Action):** Live merchant gateway sandbox/production keys (`PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`), live gateway webhook signature delivery test, live Backblaze B2 large-file HTTP Range resumable download test, live Resend transactional email delivery, and manual deployment of Worker, `firestore.rules`, `firestore.indexes.json`, and frontend.

---

## Stage 6 (Candidate Finance, PAN/Bank Verification & Candidate Payouts) Automated Verification Ledger (Local — Verified)
- **Unit & Worker Test Suite (`npm.cmd run test:unit`):** **25/25 files, 150/150 tests PASS** (`7.32s`), including `tests/unit/stage6CandidateFinance.test.js` (unauthenticated `401`, Stage 5 cross-portal isolation `403`, PAN/Bank manual review fallback without fake `Verified`, salted SHA-256 duplicate PAN/Bank `409`, masked ordinary Admin responses, separate sensitive KYC reveal RBAC denying HR & general Admin `403` while allowing audited Finance Executive/Super Admin with zero plaintext PAN/account in audit logs, ₹1,000 minimum & unverified PAN/Bank rejection, atomic lock duplicate/concurrent blocking, unconfigured payout fail-closed `503`, timeout uncertain-outcome blocking blind retry `409`, reconciliation + mandatory pre-retry check + safe retry attempt 2, forged/tampered webhook rejection & signed RazorpayX webhook atomic settlement + replay deduplication, and all 7 bilingual Stage 6 email templates).
- **Firestore Emulator Security Suite (`npx.cmd firebase-tools emulators:exec --only firestore --project futurezar-b9ba2 "npx.cmd vitest run tests/security --fileParallelism=false"`):** **17/17 files, 59/59 tests PASS** (`46.62s`), including `tests/security/stage6CandidateFinance.rules.test.js` (verifying unauthenticated deny, cross-candidate wallet/KYC isolation, candidate balance-modification deny, HR staff KYC/finance deny, active `finance_executive` & `super_admin` read-only access with Worker-only writes, Worker-only `kyc_uniqueness_locks` & `candidate_payout_webhook_events`, and `'Failed'` withdrawal status update with immutable amount/owner fields).
- **Vite Production Build (`npm.cmd run build`):** **PASS** (`13.05s`); extended chunks verified (`CandidateWalletPage-DuGHWpNJ.js`: `23.39 kB` / `5.96 kB` gzip; `SuperAdminFinancePanel-DVE8fLQj.js`: `44.14 kB` / `9.99 kB` gzip); bundle secret scan returned **0 matches** for any Stage 5/6 payout, PAN, bank, KYC pepper, or payment secrets.
- **Desktop (`1440×900`) & Mobile (`390×844`) Browser Verification:** **6/6 checks PASS** on local Vite preview (`http://127.0.0.1:4178`) — unauthenticated `/candidate/wallet` redirected strictly to `/login?redirect=%2Fcandidate%2Fwallet` and `/super-admin/dashboard` redirected strictly to `/login?redirect=%2Fsuper-admin%2Fdashboard` (zero wallet/KYC/finance UI exposed), `/pricing` & `/login` rendered cleanly at `1440×900` and `390×844` with `0` console errors and `0` overflowing elements.
- **Pending External Configuration / Live Testing (Manual Owner Action):** Optional external PAN verification API, Bank penny-drop API, and RazorpayX / Cashfree / PayU payout provider merchant accounts + `wrangler secret put` secrets (`KYC_HASH_PEPPER`, `PAYOUT_PROVIDER*`, `PAN_VERIFICATION_*`, `BANK_VERIFICATION_*`), webhook URL registration (`https://<worker-host>/api/candidate-finance/payout-webhook/<provider>`), and manual deployment of Worker, `firestore.rules`, `firestore.indexes.json`, and frontend.

---

## Stage 7 (Unified Admin Command Center, RBAC & Operational Management) Automated Verification Ledger (Local — Verified)
- **Unit & Worker Test Suite (`npm.cmd run test:unit`):** **26/26 files, 152/152 tests PASS** (`6.82s`), including `tests/unit/stage7AdminCommandCenter.test.js` (15-module × 9-role RBAC matrix & `filterNavGroupsByRole`, unauthenticated `401`, Candidate/Corporate `403`, `staff_profiles` `admin` without Firebase claim scoped without sensitive KYC/payments/audit access, exact server-authoritative KPI aggregation with vendor deduplication & `7d` vs `all` date-range filtering, HR `assignedStaffUid`/`assignedHrUid` scoping & `null` unauthorized KPIs, server-paginated candidate directory stripping raw PAN/account numbers, permission-aware search denying unauthorized modules, and read-only unified audit log aggregation with role scoping).
- **Firestore Emulator Security Suite (`tests/security --fileParallelism=false`):** **17/17 files, 59/59 tests PASS** (`46.32s`) — zero Firestore rule regressions or weakenings.
- **Vite Production Build (`npm.cmd run build`):** **PASS** (`17.84s`); lazy chunks verified (`SuperAdminDashboard-GaYUI_cz.js`: `55.34 kB` / `13.57 kB` gzip; `CandidateAssignmentPanel-B1h2UNqi.js`: `23.77 kB` / `5.59 kB` gzip; `SuperAdminFinancePanel-Cd0-wH6f.js`: `44.37 kB` / `10.08 kB` gzip); bundle secret scan returned **0 matches**.
- **Desktop (`1440×900`) & Mobile (`390×844`) Browser Verification (`http://127.0.0.1:4179`):** **8/8 checks PASS** — unauthenticated `/super-admin/dashboard?tab=logs`, `/super-admin/dashboard?tab=finance&subTab=pan_kyc`, `/management/dashboard`, and `/hr/dashboard` redirected strictly to `/login?redirect=...` (exposing zero audit/finance/KYC UI), and `/pricing` & `/login` passed at both desktop and mobile viewports with `0` console errors and `0` horizontal overflow.

---

## Stage 8 (Production Deployment & Go-Live Readiness) Final Verification Ledger
- **Production Blockers Resolved Before Go-Live:**
  1. Implemented missing live Firestore REST v1 methods in `workers/futurezar-api/src/firestoreRest.js` (`setDoc` preconditions, `patchDoc` updateMask + preconditions, `:runQuery` `queryCollection`, multi-page `listAllDocs` with `truncated` metadata, and `:runAggregationQuery` `countCollection`).
  2. Upgraded `adminCommandCenterService.js` + `AdminOverviewExtensions.jsx` to emit explicit `completeness` metadata (`complete`, `truncatedCollections`, `exactCandidateCountViaAggregation`) and exact server-side Firestore `COUNT` aggregation so capped slices are NEVER silently presented as complete totals.
  3. Added canonical `https://www.futurezar.ai` alongside `https://futurezar.ai` and `https://futurezarin.vercel.app` in `workers/futurezar-api/wrangler.toml` `ALLOWED_ORIGINS`.
- **Unit & Worker Test Suite (`npm.cmd run test:unit`):** **27/27 files, 155/155 tests PASS** (`5.36s`), including `tests/unit/stage8ProductionReadinessAndRbacE2E.test.js` (full 9-role authenticated RBAC E2E matrix across route guards, nav filtering, Command Center, Sensitive KYC, Audit Logs, Client Payments & cross-client IDOR; KPI truncation/aggregation verification; and live `createFirestoreRestClient` HTTP contract verification).
- **Firestore Emulator Security Suite (`tests/security --fileParallelism=false`):** **17/17 files, 59/59 tests PASS** (`47.37s`).
- **Owner-Controlled Deployment Runbook:** [STAGE8_PRODUCTION_GO_LIVE_RUNBOOK.md](file:///e:/Websites/Clients/futurezar.in/STAGE8_PRODUCTION_GO_LIVE_RUNBOOK.md) (complete environment/secret inventory, mandatory vs. optional launch dependencies, exact deployment sequence, rollback plan, and security sign-off checklist).
