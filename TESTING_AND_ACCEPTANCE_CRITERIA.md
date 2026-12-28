# FutureZar — Testing & Acceptance Criteria

**Policy:** No phase is marked complete merely because UI renders. Every phase requires automated unit tests, Firestore Emulator security rules tests, Cloudflare Worker negative security tests, Vite production build verification, and responsive desktop/mobile verification.

---

## 1. Current Verified Baseline (Pre-Phase 1)
- **Unit & Worker Tests (`npm run test:unit`):** **115/115 PASS** across 19 test suites.
- **Firestore Emulator Security Rules (`tests/security`):** **52/52 PASS** across 13 test suites.
- **Production Build (`npm run build`):** **PASS** (zero errors, lazy-chunked routes & locale packs).

---

## 2. Phase-by-Phase Acceptance Gates

### Phase 1 — Public Website Enhancements
- [ ] `Pricing` link appears in desktop header & mobile drawer; `/pricing` renders `Sample Data`, `Pilot Collections`, and `Enterprise Programs` cleanly on 375px mobile and 1440px desktop.
- [ ] Clicking any Pricing CTA routes cleanly into Customer registration with tier context preserved.
- [ ] Footer displays `contact@thefuturezar.ai` and all 5 social icons (`Instagram`, `X`, `YouTube`, `Facebook`, `LinkedIn`) dynamically driven by Admin configuration (`public_site_config/footer`).
- [ ] Static grep test confirms ZERO occurrences of `admin@thefuturezar.ai` or `admin@futurezar.ai` on public-facing pages.
- [ ] `Preview Vendor Dashboard` button and public preview links to `/vendor/dashboard` are completely removed from `BecomeVendorPage.jsx`, `HowItWorksPage.jsx`, and all other public routes; direct unauthenticated visit to `/vendor/dashboard` redirects cleanly to `/login`.
- [ ] `HowItWorksPage.jsx` Vendor section reads `Manage Your Team` (and zero occurrences of `Manage Shift(s) & Attendance`).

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

### Phase 4 — Contributor Registration Enhancements (Remaining Polish)
- [ ] All account creation & password reset forms enforce 5-rule strong password + live checklist.
- [ ] International mobile validation (`libphonenumber-js/max`) rejects invalid/short/long numbers per country and persists `countryCode`, `dialCode`, `nationalMobile`, `mobileE164`.
- [ ] Recording Device (`Smartphone -> Android/iPhone` vs `Other -> 9 multi-select equipment + Other Device custom input`) and `Preferred Industry -> Other` work end-to-end and display accurately in Candidate Profile and Admin Panel.

### Phase 5 — Complete Multilingual System
- [ ] Switching to Hindi (`hi`) or any supported language translates **100% of UI labels**, navigation, buttons, forms, validation errors, modals, tables, empty states, and dashboard cards across Public Website, Candidate, Client, Vendor, Staff, Admin, and Careers portals.
- [ ] Automated completeness script (`scripts/check-i18n-completeness.mjs`) verifies zero missing keys across active UI language packs.
- [ ] Language preference persists across reload, login, logout, and across devices via Firestore profile sync.
- [ ] RTL layout (`dir="rtl"`) renders cleanly for Urdu & Arabic without broken alignment.

### Phase 6 — Professional Email System
- [ ] All 15 responsive HTML email templates render cleanly with FutureZar brand styling across multiple languages and escape dynamic user input (XSS-safe).
- [ ] Senders strictly use `no-reply@thefuturezar.ai`, `contact@thefuturezar.ai`, and `finance@thefuturezar.ai`; zero SMTP/API secrets in frontend bundles or Firestore.
- [ ] Every dispatch writes an immutable record in `email_dispatch_logs`.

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
