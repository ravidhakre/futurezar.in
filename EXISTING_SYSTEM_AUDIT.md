# FutureZar — Existing System Audit (Phase 0)

**Project Path:** `e:\Websites\Clients\futurezar.in`  
**Firebase Project ID:** `futurezar-b9ba2`  
**Audit Date:** 2026-12-28  
**Audit Scope:** Read-only end-to-end audit of frontend, Cloudflare Worker backend, legacy Cloud Functions codebase, Firebase Auth, Firestore schema/rules/indexes, Backblaze B2 storage, Firebase Storage rules, email, payments, multilingual system, and role portals.

---

## 1. Executive Summary

FutureZar is an actively developed **React 18 + Vite 6 + Tailwind CSS** web application backed by **Firebase Authentication**, **Cloud Firestore** (Firebase Spark-compatible), **Cloudflare Workers** (`workers/futurezar-api/`), and a **private Backblaze B2 S3-compatible bucket** for dataset videos.

Core contributor workflows (4-step registration, email verification, project/task instructions, full-screen browser video recording with 60s minimum decoded duration & 10 GB dynamic B2 multipart upload, smart video quality analysis, Super Admin + QC Staff manual review with 0.5x–3x playback speed, and Dataset Library & Export) are implemented and verified locally (**115/115 unit tests**, **52/52 Firestore Emulator security tests**, and clean **Vite production build**).

However, several enterprise platform capabilities required by the new 10-phase roadmap are either **missing**, **partially built with mock data**, **out of sync with live deployed Firestore rules**, or **blocked pending third-party API credentials**.

---

## 2. Verified Current Architecture & Technology Stack

| Layer | Verified Implementation | Status |
|---|---|---|
| **Frontend** | React `18.3.1`, Vite `6.0.0`, React Router `6.28.0`, Tailwind CSS `3.4.17`, Lucide icons, Recharts, Framer Motion, SheetJS (`xlsx`), `libphonenumber-js` | Operational (lazy-chunked routes & locale packs) |
| **Frontend Hosting** | Staging: Vercel (`https://futurezarin.vercel.app`); Production target: GoDaddy Shared Hosting (`https://www.futurezar.ai` / `https://futurezar.ai`) | Staging deployed; GoDaddy manual deploy pending |
| **Production Backend API** | Cloudflare Workers (`workers/futurezar-api/src/index.js`, Wrangler v4, Web Crypto RS256 Firebase JWT verifier, Firestore REST client, Backblaze B2 SigV4 signer) | Deployed at `https://futurezar-api.vivekpratapsingh250.workers.dev` (17 routes) |
| **Legacy Backend Codebase** | `functions/src/index.ts` (Firebase Cloud Functions v2 TypeScript) | Present locally; **NOT deployed** (requires Firebase Blaze plan; superseded by Spark-compatible Firestore + Cloudflare Workers) |
| **Authentication** | Firebase Auth Email/Password + mandatory Email Verification (`/verify-email` via `applyActionCode`) + Password Reset (`/forgot-password`, `/reset-password`) | Operational |
| **Database** | Cloud Firestore (`futurezar-b9ba2`), 75+ collection rule match blocks in `firestore.rules`, 30 composite indexes in `firestore.indexes.json` | Local rules hardened & tested; **production rules deployment required** |
| **Video Object Storage** | Private Backblaze B2 bucket via S3-compatible API; browser direct Single PUT (< 50 MB) & Multipart Upload (up to dynamic 10 GB default / 10 TB ceiling); signed playback/download URLs | Operational on Worker (`1-byte Range GET` verification fallback active for B2 HEAD 403) |
| **Firebase Storage** | `storage.rules` configured for private KYC uploads (`kyc_private/{uid}/...`, deny-all reads) | Local rules draft; not used for video binaries |

---

## 3. Module-by-Module Status Audit

### 3.1 Public Website (`src/pages/website/`, `src/components/layout/`)
- **Implemented Locally (Stage 1 — Verified, Not Deployed):**
  - `HomePage`, `AboutPage`, `SolutionsPage`, `IndustriesPage`, `HowItWorksPage`, `PricingPage` (`/pricing`), `CareersPage`, `ContactPage`, `CorporatePage`, `BecomeVendorPage`, `TrainingProjectsInfoPage`, `FaqPage`, `DataProtectionPage`, `PrivacyPolicyPage`, `TermsPage`, `NotFoundPage`.
  - **Pricing Page (`/pricing`):** Implemented locally with `Sample Data`, `Pilot Collections`, and `Enterprise Programs`, inquiry scope pre-selector (category + `500 – 1,000 Hours` bands), and `Pricing` link in `Header.jsx` and `Footer.jsx`.
  - **Footer (`Footer.jsx` + `src/config/publicSiteConfig.js`):** Updated locally to `contact@thefuturezar.ai` with all 5 social icons (`Instagram`, `X`, `YouTube`, `Facebook`, `LinkedIn`) safely disabled until genuine official URLs are provided (Admin social-link editor pending Phase 2/8).
  - **Public Email Privacy:** Removed `admin@futurezar.ai` / `admin@thefuturezar.ai` from public pages (`ContactPage.jsx`, etc.) and unified public inquiries to `contact@thefuturezar.ai`.
  - **Become a Vendor & How It Works:** Removed `Preview Vendor Dashboard` from `BecomeVendorPage.jsx` and public `/vendor/dashboard` links from `HowItWorksPage.jsx` and `Footer.jsx`; replaced `Manage Shifts & Attendance` with `Manage Your Team`.
- **Remaining Gaps (Future Phases):**
  1. **Contact Form Backend Dispatch:** Still client-side validation only until Phase 6 email infrastructure.
  2. **Careers Page (`CareersPage.jsx`):** Still uses static `CAREER_OPENINGS` pending Phase 3 Careers & Recruitment Management.
  3. **Admin CMS for Footer/Pricing:** Non-secret `publicSiteConfig.js` in place locally; live Firestore CMS editing pending Phase 2/8.

### 3.2 Authentication & Registration (`src/pages/auth/`, `src/components/forms/`, `src/lib/firebaseAuth.js`)
- **Implemented & Verified:**
  - Three public registration journeys on `/register`: **Contributor** (`candidate`), **Vendor / Partner** (`vendor`), **Client** (`corporate`). Staff & Super Admin remain strictly admin-controlled.
  - **Contributor Registration (`CandidateRegistrationForm.jsx`)** — ALREADY upgraded in latest local changes:
    - International mobile selector (`InternationalPhoneInput.jsx`, 45 countries, `libphonenumber-js/max`, E.164 + country/dial/national storage, India `+91` default).
    - 5-rule strong password validation + live checklist (`GuidedStepHeader.jsx` + `validation.js`).
    - 39-language searchable selector with country suggestions (`SearchableLanguageSelect.jsx`).
    - Mutually exclusive **Smartphone** (`Android` / `iPhone` preserved) vs **Other** (9 multi-select equipment cards + conditional custom device name).
    - **Preferred Industry** includes `Other` + conditional `Please Specify Your Industry`.
- **Confirmed Gaps:**
  - `VendorRegistrationForm.jsx`, `CorporateRegistrationForm.jsx`, `ResetPasswordPage.jsx`, and `CandidateSimplifiedProfile.jsx` (Change Password) do not yet display the live 5-rule password checklist or international phone input uniformly.
  - Client registration (`CorporateRegistrationForm.jsx`) currently funnels into `corporate_applications` requiring manual Super Admin approval before `/corporate/dashboard` access. Phase 1.1 / Phase 2 requires Pricing CTA customers to register → verify email → immediately enter the Client Dashboard to browse permitted **Sample Datasets** and submit **Purchase Inquiries** (while strictly keeping restricted/paid full datasets locked until payment verification and admin allocation).

### 3.3 Contributor / Candidate Portal (`src/pages/candidate/`)
- **Implemented:** Dashboard overview, Recording App & 22-Language Guides (Client Project workflow), My Recording Tasks (FutureZar & Client Dataset Projects), Task Instructions + Device Compatibility Check + Admin Restriction Policy Overrides, Full-Screen Landscape-First Video Recorder, Smart Pre/Live/Post Quality Analyzer, Direct B2 Single PUT & Multipart Upload (60s min actual duration, dynamic 10 GB default limit), Work Reports, Wallet (₹1,000 minimum withdrawal + atomic `withdrawal_locks/{uid}`), Profile (with PAN for TDS & masked Bank Details).
- **Confirmed Gaps:**
  - **Profile Editing (`CandidateSimplifiedProfile.jsx`):** Personal/contact/industry editable, but **Recording Device** is currently read-only (`Registered Device (Read-Only)`) and profile edits do not yet write an immutable contributor profile-change audit log.
  - **PAN Verification:** Currently self-declared & optional ("Recorded for TDS Only (Unverified)"). No live PAN verification API, no mandatory payout gate, no ₹5 paid retry flow, and no 5-attempt server-side cap.
  - **Bank Account Verification:** Currently self-declared ("Automated bank verification (penny-drop) is not active"). No live bank verification API, no attempt counter, and no Finance escalation (`finance@thefuturezar.ai`) after 5 failed attempts.

### 3.4 Client / Corporate Portal (`src/pages/corporate/CorporateDashboard.jsx`)
- **Implemented:** Workforce project-brief submission (`corporate_project_requests`), company profile view, and basic live fetch via `corporatePortalSparkService.js`.
- **Confirmed Gaps:**
  - Several tabs (`Workforce Overview`, `Project Reports`, `Quality Reports`, `Invoices`) still fall back to static mock data (`corporateMock.js`) in DEV or render empty stubs in production.
  - **Completely Missing Data Marketplace Modules:** Sample Dataset Library (categories, demo videos, demo images, dataset detail view), Purchase Inquiries (hours/format/resolution/annotations), Calendly Meeting Booking, Quotation review/approval, Payment Link & Payment History, Purchased Datasets entitlement view, and Secure Signed Download Center.

### 3.5 Vendor / Partner Portal (`src/pages/vendor/`)
- **Implemented:** Vendor application (`vendor_applications`), Super Admin approval, verified activation (`/vendor/status`), Vendor Dashboard (`VendorDashboard.jsx`, team roster, tasks, attendance/work reports, earnings/statements).
- **Confirmed Gaps:** Not yet localized via centralized i18n keys; Vendor Dashboard still uses hardcoded English labels.

### 3.6 Staff & Super Admin Command Center (`src/pages/staff/`, `src/pages/hr/`, `src/pages/management/`, `src/pages/superadmin/`)
- **Implemented:**
  - Super Admin Command Center with 6 visual navigation groups (25 tabs): Overview, Staff, Roles & Permissions, Dataset Projects & Tasks, Video QC Review (0.5x–3x playback speed), QC Team Management (auto/manual/bulk assignment), Dataset Library & Export, Client Excel Upload Center, Upload History, Unmatched Reports, Candidate Reports, Recording App Settings, 22-Language Guides, Candidate Management (4 verification tabs + assignment split), HR Management, Team Management, Vendor Management, Corporate Clients, KYC Management, Finance & Withdrawals, Support, Platform Settings, Activity Logs, Reports & Analytics, and Account Settings.
  - **Candidate Registration Visibility & Task Creation Fix:** Already fixed locally in `firestore.rules`, `firebaseAuth.js` (`persistCandidateProfileDocuments` + `ensureCandidateProfileDocument`), `candidateDirectoryHelper.js`, and `SuperAdminDashboard.jsx` (all KPI cards clickable).
- **Confirmed Gaps & Production Blockers:**
  1. **Live Production Firestore Rules Drift:** Local `firestore.rules` fixes are verified in Emulator (`52/52` PASS), **but must be deployed to live `futurezar-b9ba2`** to resolve production `Missing or insufficient permissions` errors.
  2. **Missing Admin Modules for New Scope:** Public Website Settings (footer contact/social links), Sample Dataset Marketplace Manager, Customer Inquiries & Quotation Manager, Category Pricing Rules, Orders & Payment Verification Manager, Dataset Entitlement & Download Logs, Calendly Configuration & Meeting Tracker, Careers & Job Applications Manager, Email Templates & Provider Config, Country & Language Manager, PAN/Bank Verification API Config & Error Logs.

### 3.7 Multilingual System (`src/i18n/`, `src/context/CandidateLanguageContext.jsx`)
- **Implemented:** Root-level `CandidateLanguageProvider`, 39 languages registered (23 Indian + 16 International), country-based language grouping, RTL detection (`ur`, `ar`, `ks`, `sd`), 17 lazy-loaded locale packs (`en`, `hi`, `bn`, `te`, `mr`, `ta`, `gu`, `kn`, `ml`, `pa`, `or`, `as`, `ur`, `es`, `fr`, `de`, `ar`), Worker `/api/tasks/translate` endpoint with Firestore versioned caching (`task_translations`).
- **Confirmed Gaps:**
  - Only **Candidate Portal + Auth screens** currently consume `t(...)`. Public Website, Client Portal, Vendor Portal, Staff Portals, Super Admin Command Center, and Careers pages still render hardcoded English strings.
  - 22 of 39 registered languages currently fall back to English UI strings (no dedicated pack yet).
  - No automated translation completeness audit script (`npm run i18n:check`) exists yet.
  - Cloudflare Worker task translation provider secret (`TRANSLATION_PROVIDER` + API key) is not configured yet.

### 3.8 Email, Payment & External Integrations
| Integration | Current Verified State | Blockers / Required Inputs |
|---|---|---|
| **Auth Emails** | Firebase Auth built-in verification & reset emails | Active; customize sender domain (`thefuturezar.ai` / `futurezar.ai`) in Firebase Auth console |
| **Transactional Email System** | **Stage 2 Implemented Locally (Not Deployed):** Centralized Cloudflare Worker email gateway (`workers/futurezar-api/src/emailService.js`, `emailTemplates.js`, 4 Worker routes, 12 `en`/`hi` templates, `no-reply@`/`contact@`/`finance@thefuturezar.ai`, Admin monitoring UI in `AdminGovernancePanel.jsx`, ContactPage wired). Legacy `api/vendor-email.js` preserved untouched for backward compatibility. | Needs provider account & Cloudflare Worker secrets (`EMAIL_PROVIDER=resend` + `EMAIL_API_KEY` or `RESEND_API_KEY`) + `thefuturezar.ai` DNS SPF/DKIM/DMARC + monitored mailboxes for `contact@` & `finance@` |
| **Payment Gateway** | **Stage 5 Implemented Locally (Not Deployed — Provider Secrets Pending):** Provider-agnostic Cloudflare Worker adapter (`workers/futurezar-api/src/paymentAdapters.js`, `paymentsAndEntitlementsService.js`) supporting **Razorpay** (recommended primary for India), **Cashfree**, **PayU**, and **Custom HTTPS** via pure Web Crypto & Fetch API. Fails closed (`503 PAYMENT_GATEWAY_NOT_CONFIGURED`) until owner configures secrets. Preserves Candidate Finance (`SuperAdminFinancePanel.jsx`) strictly separate from Client Dataset Payments (`PaymentAndEntitlementsPanel.jsx`). | Needs owner merchant account approval + Cloudflare Worker secrets (`PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`, optional `PAYMENT_GATEWAY_API_BASE`) |
| **Calendly / Scheduling** | **None implemented** | Needs Calendly booking URL / Personal Access Token & Webhook signing key (or native slot fallback config) |
| **PAN Verification API** | **None implemented** (self-declared TDS format check only) | Needs approved provider (e.g., Cashfree Verification / Karza / Signzy / Surepass) endpoint & API secrets |
| **Bank Verification API** | **None implemented** (masked self-declared storage only) | Needs approved penny-drop / penniless verification API endpoint & secrets |

### 3.9 Duplicate / Legacy Code Observations
1. **`functions/` vs `workers/futurezar-api/`:** `functions/src/` contains a large TypeScript Cloud Functions v2 suite requiring Firebase Blaze. Active production runs on Spark + Cloudflare Workers. New backend endpoints should be added cleanly to `workers/futurezar-api/` (not `functions/`) to preserve Spark compatibility and avoid maintaining two divergent backends.
2. **Legacy Mock Data Imports in Live Portals:** `CorporateDashboard.jsx` imports `corporateMock.js` (gated by `import.meta.env.DEV`, but several tabs still read mock arrays directly). These must be replaced with live Firestore queries in Phase 2.
3. **Domain Alignment Warning (`futurezar.ai` vs `thefuturezar.ai`):** Existing codebase uses `https://www.futurezar.ai` and `contact@futurezar.ai` / `admin@futurezar.ai`, whereas the Phase 1/6/7 requirements specify `contact@thefuturezar.ai`, `no-reply@thefuturezar.ai`, and `finance@thefuturezar.ai`. Confirm DNS ownership & email domain alignment before provisioning SPF/DKIM/DMARC.

---

## 4. Module Dependency Map

```mermaid
flowchart TD
  P0["Phase 0: Audit, Docs & Live Rules Sync"] --> P1["Phase 1: Public Website (Pricing, Footer, Vendor, How It Works)"]
  P0 --> P6["Phase 6: Professional Email Infrastructure (Worker + Templates)"]
  P0 --> P4["Phase 4: Contributor Reg Polish (All Forms 5-Rule Password)"]

  P1 --> P2A["Phase 2A: Client Marketplace Portal & Sample Library"]
  P6 --> P2A
  P6 --> P3["Phase 3: Careers & Job Management (Email OTP + Resume Storage)"]

  P2A --> P2B["Phase 2B: Inquiries, Quotations & Calendly Integration"]
  P2B --> P2C["Phase 2C: Payment Gateway Webhooks & Signed Dataset Downloads"]

  P2C --> P7["Phase 7: Contributor Profile Audit, PAN & Bank Verification + ₹5 Retry"]
  P6 --> P7

  P2C --> P8["Phase 8: Super Admin Command Center Extensions & Metrics Routing"]
  P3 --> P8
  P7 --> P8

  P1 --> P5["Phase 5: Complete Multilingual System + Completeness Checker"]
  P2A --> P5
  P3 --> P5
  P8 --> P5

  P5 --> P9["Phase 9: Security Hardening, IDOR & Rules Verification"]
  P9 --> P10["Phase 10: End-to-End Acceptance & Staging Verification"]
```

---

## 5. Immediate Pre-Phase-1 Actions (No Code Change Required Yet)
1. **Deploy already-verified local `firestore.rules` & `firestore.indexes.json`** to `futurezar-b9ba2` (fixes production candidate visibility, Super Admin task creation, and new international registration fields).
2. **Confirm domain email alignment:** `thefuturezar.ai` vs `futurezar.ai` for `no-reply@`, `contact@`, `finance@`.
3. **Approve Phase 0 documentation & recommended execution sequence** before starting Phase 1 implementation.

---

## 6. Deep-Dive Investigation of the 5 Priority Audit Areas

Every finding below strictly separates **Confirmed Findings** (verified directly in repository files/tests), **Suspected Causes** (live production state not observable without live Console access), **Missing Information**, and **Recommended Fixes**.

### 6.1 Newly Registered Contributors Not Appearing in Admin Panel Despite Successful Login

- **Confirmed Findings:**
  1. **Auth-First Registration Decoupling (`src/lib/firebaseAuth.js`):** `registerCandidateAccount()` creates the Firebase Auth user first (`createUserWithEmailAndPassword`), then attempts Cloud Function `createCandidateProfile` (which fails on Firebase Spark where Functions are undeployed), then falls back to `persistCandidateProfileDocuments()` writing `users/{uid}` and `candidates/{uid}`. If Firestore rejects `candidates/{uid}` with `permission-denied`, Firebase Auth still succeeds — so the contributor can verify email and log in, while having **no `candidates/{uid}` document** for the Admin Panel to list.
  2. **Local Rules & Backfill Already Patched Locally (`firestore.rules` L263–L327, `firebaseAuth.js`):** Local `firestore.rules` allows `candidates/{candidateId}` `allow create` when `isOwner(candidateId) && (isCandidate() || tokenRole() == null) && email.lower() == token.email.lower()` (regardless of `emailVerified`), allows `preferredLanguage` and the 6 new international-phone/`customIndustry` fields, and `ensureCandidateProfileDocument()` performs an idempotent login-time backfill using deterministic `docId == uid`. Verified in `tests/security/registrationAndTaskAdmin.rules.test.js`.
  3. **Legacy-Rules Fallback Partial Drop (`firebaseAuth.js`):** If live deployed rules reject the extended create payload, `persistCandidateProfileDocuments()` falls back to `baseCandidateDoc` (omitting `country`, `countryCode`, `dialCode`, `nationalMobile`, `mobileE164`, `customIndustry`).
  4. **Unordered 1,000-Document Cap Risk (`SuperAdminDashboard.jsx` L253–L257):** The core `candidates` listener queries `query(collection(db, 'candidates'), limit(1000))` **without** a server-side `orderBy('createdAt', 'desc')`. Once the collection exceeds 1,000 documents, Firestore returns arbitrary document-ID order and can hide brand-new registrations whose UID sorts past the first 1,000.
  5. **HR Summary Count Mismatch (`SuperAdminDashboard.jsx` L391):** `hrStaffSummary` filters by `c.assignedHrUid === uid` only, ignoring candidates assigned via the newer unified `c.assignedStaffUid === uid` field.
- **Suspected Causes (Live Production):**
  1. Live Firebase Console (`futurezar-b9ba2`) likely still has an **older deployed `firestore.rules` ruleset** (previously observed as an older Phase 2A draft) that either rejects `candidates/{uid}` writes when `email_verified == false`, rejects case-mismatched email strings, or rejects newer fields (`preferredLanguage`, `countryCode`, etc.) — creating Auth-only orphan users.
  2. Previously registered orphan Auth users who have not logged back in since `ensureCandidateProfileDocument()` was added still lack `candidates/{uid}` documents in live Firestore.
- **Missing Information:**
  - Exact currently active `firestore.rules` timestamp/version published in Firebase Console for `futurezar-b9ba2`.
  - Count of existing Firebase Auth accounts in `futurezar-b9ba2` that lack a matching `candidates/{uid}` document.
- **Recommended Fixes:**
  1. Deploy verified local `firestore.rules` and `firestore.indexes.json` to `futurezar-b9ba2`.
  2. Replace unordered `limit(1000)` on `candidates` with server-side `orderBy('createdAt', 'desc')` + cursor pagination (while keeping newly created pending-timestamp records visible at top).
  3. Fix `hrStaffSummary` to match `c.assignedStaffUid === uid || c.assignedHrUid === uid`.
  4. Run a one-time audited Admin SDK reconciliation check (if needed) to backfill any historical Auth-only candidate accounts that never signed back in.

---

### 6.2 `"Missing or insufficient permissions"` Error While Creating Recording Tasks

- **Confirmed Findings:**
  1. **Strict Local Allowlist Match (`firestore.rules` L1530–L1576 vs. `datasetProjectsService.js` L840–L905):** Local `firestore.rules` grants `dataset_projects` and `dataset_tasks` `create`/`update` to `isAdminOrAbove()` (`hasAnyRole(['admin', 'super_admin'])`) with `hasOnlyKeys([...])` matching all 22 fields emitted by `createDatasetTask()` (including `requiredDurationMinutes`, `requiredDurationSeconds`, `restrictionPolicy`, `taskVersion`, `description`, `stepByStepInstructions`). Verified passing in `tests/security/registrationAndTaskAdmin.rules.test.js`.
  2. **Spark-Provisioned Staff Admin Gap (`firestore.rules` L82–L84):** `isAdminOrAbove()` checks **only Firebase Auth Custom Claims** (`request.auth.token.role in ['admin', 'super_admin']`). An admin provisioned solely via `staff_profiles/{uid}` (`staffRole == 'admin'`) without a Custom Claim fails `isAdminOrAbove()` with `permission-denied`.
  3. **Parent Project Existence Check (`firestore.rules` L1540):** `dataset_tasks` `allow create` requires `exists(/databases/$(database)/documents/dataset_projects/$(request.resource.data.projectId))`. If parent project creation failed or was not committed, task creation is denied.
- **Suspected Causes (Live Production):**
  1. **Primary Suspected Cause:** Live deployed `firestore.rules` in Firebase Console is still older than the local ruleset (lacking `dataset_projects` / `dataset_tasks` rules or lacking the newer additive task keys like `restrictionPolicy`, `requiredDurationSeconds`, `taskVersion`).
  2. **Secondary Suspected Cause:** The logged-in admin account in production either lacks a live Custom Claim (`role: 'super_admin'` or `'admin'`) on its Firebase Auth user record, or holds a cached ID token issued prior to setting the claim (though `createDatasetTask` attempts one `getIdToken(true)` refresh on retry).
- **Missing Information:**
  - Confirmation of the exact Custom Claims currently attached to the live production Super Admin UID (`srynmanagement@gmail.com`) and exact published rules revision in Firebase Console.
- **Recommended Fixes:**
  1. Deploy verified local `firestore.rules` to `futurezar-b9ba2` (never weaken to `request.auth != null`).
  2. Verify live Super Admin custom claim via `scripts/bootstrap-super-admin.mjs` (or Firebase Auth token inspection) and sign out/in once after rules deploy.
  3. If Super-Admin-provisioned `staff_profiles` admins (`staffRole == 'admin'` with `status == 'ACTIVE'`) are intended to create tasks on Firebase Spark without Custom Claims, explicitly add `isActiveStaffAdmin()` to `isAdminOrAbove()` in a scoped rule update with Emulator regression tests (while keeping HR/QC/Employee/Candidate strictly denied).

---

### 6.3 Dashboard Metrics Not Navigating to Their Corresponding Filtered Management Pages

- **Confirmed Findings:**
  1. **Working Today (`SuperAdminDashboard.jsx` L660–L707):** All 8 existing Overview KPI cards have `onClick` handlers, and `Total Candidates`, `Pending Verification`, and `Assigned / Unassigned` pass `openCandidatesView(view, assignmentFilter)` with a `filterNonce` into `CandidateAssignmentPanel.jsx` (so candidate counts and filtered tabs match 1:1).
  2. **Confirmed Gaps (No Destination Filter Applied):**
     - `HR Pending Tasks` calls `setActiveTab('hr')` without filtering to pending/open HR tasks.
     - `Pending KYC Reviews` calls `setActiveTab('kyc')` without activating a `SUBMITTED` / `UNDER_REVIEW` filter on the destination queue.
     - `Pending Support Tickets` calls `setActiveTab('support')` without activating an `OPEN` / `IN_PROGRESS` filter.
     - `Task Completion Rate` calls `setActiveTab('reports')` instead of a filtered Task Management / Task Reports view with approved vs. total breakdown.
  3. **Unwired & Missing Metrics:**
     - `computeSuperAdminOverviewMetrics()` accepts `datasetProjects` and `datasetTasks`, but `SuperAdminDashboard.jsx` L378 omits both (they always compute as `0`).
     - New platform metrics required by Phases 2, 3, and 8 (`Client Inquiries`, `Pending Payments`, `Dataset Downloads`, `Published Jobs / New Applications`, `Pending Verification Escalations`) do not exist yet.
- **Suspected Causes:**
  - Older Vercel/production builds deployed before the recent `openCandidatesView` refactor may still show non-clickable cards or unaligned tabs in live production until frontend changes are pushed/deployed.
- **Missing Information:**
  - None — all current KPI card wiring is directly verified in `src/pages/superadmin/SuperAdminDashboard.jsx` and `src/services/candidateDirectoryHelper.js`.
- **Recommended Fixes:**
  1. Introduce a shared tab-navigation state payload (`{ tabId, filterKey, filterValue, nonce }`) in `SuperAdminDashboard.jsx` so every destination panel (`HR`, `KYC`, `Support`, `Tasks/Reports`, `Inquiries`, `Payments`, `Downloads`, `Careers`) receives and applies the exact matching filter automatically.
  2. Share pure metric helper functions (`candidateDirectoryHelper.js` pattern) between Overview KPI cards and destination panels so every KPI count matches its filtered destination list 1:1.

---

### 6.4 Existing Candidate Registration & Email Verification Workflows

- **Confirmed Findings:**
  1. **4-Step Contributor Wizard (`CandidateRegistrationForm.jsx`):**
     - Already upgraded locally with `InternationalPhoneInput` (`libphonenumber-js/max`, India `+91` default, E.164 + split country/dial/national storage), 5-rule strong password + live checklist (`GuidedStepHeader.jsx`), 39-language searchable selector with country suggestions (`SearchableLanguageSelect.jsx`), mutually exclusive `Smartphone` (`Android`/`iPhone`) vs `Other` (9 multi-select equipment cards + conditional custom device name), and `Preferred Industry` with `Other` + conditional custom industry.
     - Verified with **115/115 unit tests** and **52/52 Firestore security tests**.
  2. **Email Verification Flow (`firebaseAuth.js`, `VerifyEmailPage.jsx`, `LoginPage.jsx`):**
     - Registration triggers Firebase Auth `sendEmailVerification()` targeting `/verify-email` (`handleCodeInApp: true`, with automatic fallback if continue URI is unauthorized).
     - `/verify-email` verifies `oobCode` server-side via `applyActionCode(auth, oobCode)` (never trusts client query flags).
     - `LoginPage.jsx` blocks portal entry while `!user.emailVerified`, displaying Resend Verification Email and `I've Verified — Continue` (`reload()` + `getIdTokenResult(true)`).
  3. **Confirmed Gaps Across Other Flows:**
     - `VendorRegistrationForm.jsx`, `CorporateRegistrationForm.jsx`, `ResetPasswordPage.jsx`, and `CandidateSimplifiedProfile.jsx` (Change Password) do not yet share the 5-rule live password checklist or international phone input uniformly.
     - Firebase Auth default verification email uses Firebase's generic template/sender rather than FutureZar's branded multi-language HTML template on `no-reply@thefuturezar.ai`.
     - Mobile number OTP verification (optional where enabled in Phase 10) is not implemented; currently only syntactic + `libphonenumber-js/max` numbering-plan validation is active.
- **Suspected Causes:**
  - If Firebase Auth Authorized Domains in Firebase Console does not include the active staging/production domain (`futurezarin.vercel.app`, `futurezar.ai`, `www.futurezar.ai`), `sendEmailVerification(user, settings)` falls back to Firebase's default handler URL instead of `/verify-email`.
- **Missing Information:**
  - Current Firebase Console → Authentication → Settings → Authorized Domains list and SMTP/email template customization status.
- **Recommended Fixes:**
  1. Standardize the 5-rule password checklist and `InternationalPhoneInput` across Vendor, Client, Reset Password, and Change Password forms in Stage 1.
  2. Verify `futurezar.ai`, `www.futurezar.ai`, and `futurezarin.vercel.app` are listed under Firebase Auth Authorized Domains.
  3. Integrate FutureZar-branded responsive multi-language email templates in Stage 2 (Phase 6).

---

### 6.5 Existing Storage & Video Upload Restrictions

- **Confirmed Findings:**
  1. **Private Backblaze B2 Architecture (`videoStorageAdapter.js`, `workers/futurezar-api/src/index.js`, `wrangler.toml`):**
     - Private B2 bucket (`futurezar-private-datasets`) via S3-compatible AWS4-HMAC-SHA256 signing in Cloudflare Workers — zero public bucket access, zero B2 credentials in frontend, zero video binaries passing through Worker/Vercel/Firestore.
     - Single PUT for files ≤ 5 MB (`DEFAULT_MULTIPART_THRESHOLD_BYTES = 5 MiB`); S3 Multipart Upload (10 MiB parts, concurrency 3, 3 retries/part, 60s pre-expiry URL re-signing, Firebase ID token auto-refresh, abort cleanup) for larger files.
     - B2 HEAD HTTP 403 workaround (`1-byte signed Range GET` verification fallback) is deployed and active on Worker version `1d734132-b3e9-427a-bfed-d3b1356ccc43`.
  2. **Established Video Duration & File-Size Policies (MUST PRESERVE):**
     - **Minimum actual decoded video duration:** **60 seconds** (`MIN_VIDEO_DURATION_SECONDS = 60`, tolerance 2s for container metadata rounding; paused time excluded; validated both via browser decoded video metadata and Worker).
     - **Dynamic maximum file size:** Default **10 GB** (`10,737,418,240 bytes`), centrally configurable by Super Admin in `system_config/video_upload_settings` up to Backblaze B2's **10 TB** ceiling, enforced authoritatively across Frontend, Worker (`/api/upload-policy`, `/api/b2-presign`, `/api/b2-multipart/init`, `/api/b2-multipart/complete`), and Firestore rules (fail-closed if config is corrupt).
     - **Minimum file size:** **1 byte** (rejects empty `0 B` files only — zero artificial minimum size or minimum bitrate floor).
  3. **Device / Resolution Restriction Policy Engine (`datasetProjectsService.js`, `videoRecordingEngine.js`):**
     - Admin-configurable priority chain: `Per-Candidate Override` → `Task Policy` → `Strict 1080p Default`, with 5 built-in presets (`Testing / Bypass Resolution`, `Quick QA Test Mode`, `Standard 720p`, `Strict 1080p`, `Strict 4K`).
     - Android Chrome codec safeguard prefers `video/webm;codecs=vp8,opus` / `vp9,opus` before MP4 to avoid Android MediaCodec YUV green/grey band corruption.
  4. **Firebase Storage (`storage.rules`):**
     - Local draft locks `kyc_private/{uid}/{submissionId}/{fileName}` to server-issued upload slots (≤ 5 MB, JPEG/PNG/WebP/PDF) with `allow read: if false` everywhere else; **not used** for video binaries or marketplace deliverables.
  5. **Confirmed Storage Gaps for Phases 2 & 3:**
     - No B2 key prefixes or Worker signing routes exist yet for **Marketplace Sample Demos** (`marketplace/samples/...`), **Marketplace Full Deliverables** (`marketplace/deliverables/...`), or **Career Resumes** (`careers/resumes/...`).
     - No Backblaze B2 7-day incomplete-multipart lifecycle cleanup rule verification record is stored in repo (manual B2 console step).
- **Suspected Causes:**
  - Live `system_config/video_upload_settings` may not have been explicitly saved yet in Firestore (falls back safely to the 10 GB code default in `DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES`, which works cleanly, while saving from Admin UI creates the audited Firestore doc).
- **Missing Information:**
  - Confirmation of live Backblaze B2 bucket CORS rule (`ETag` exposed in `ExposeHeaders` + `https://futurezar.ai` & `https://futurezarin.vercel.app` origins) and 7-day incomplete-multipart lifecycle rule status in B2 Console.
- **Recommended Fixes:**
  1. Preserve the existing 60-second minimum actual duration, 10 GB dynamic upload policy, and private B2 architecture untouched.
  2. Extend `workers/futurezar-api/` with isolated B2 prefixes (`marketplace/samples/`, `marketplace/deliverables/`, `careers/resumes/`) and strict role/entitlement/OTP authorization in Phases 2 and 3.
  3. Verify B2 bucket CORS + 7-day lifecycle rule in Backblaze Console prior to large-file production launch.

---

### 6.6 Stage 3 Update — Careers & Recruitment Management (Locally Implemented)
- **Mock Careers Replaced:** `src/pages/website/CareersPage.jsx` no longer renders hardcoded mock `CAREER_OPENINGS`; `/careers` and `/careers/:slug` (`CareerJobDetailPage.jsx`) now render live Published roles via Cloudflare Worker `/api/careers/jobs` (with read-only Firestore `Published` fallback), Schema.org `JobPosting` JSON-LD, canonical SEO metadata, and `public/sitemap.xml`.
- **Admin Module Added:** Lazy-loaded `src/pages/superadmin/CareersManagementPanel.jsx` integrated into `SuperAdminDashboard.jsx` (`WORKFORCE & TEAMS` → `Careers & Recruitment`), supporting full Job lifecycle (Create, Edit, Publish/Unpublish, Close, Archive, Duplicate, Safe Draft-only zero-application Delete) and Application management (Filters, Status History, Private Internal Notes, Audited Resume Download, CSV Export, Abandoned Upload Cleanup).
- **Private B2 Resumes Prefix Added:** `careers/resumes/{jobId}/{randomHex}.{ext}` added in `workers/futurezar-api/src/careersService.js` + `b2Signer.js` (`readB2ObjectHeaderBytes` 16-byte Range GET magic-byte check & `deleteB2Object` cleanup). Existing video prefixes (`datasets/...`), 60-second min duration, and dynamic 10 GB video policy remain completely untouched.
- **Pending Live Activation:** Deploying `firestore.rules`, `firestore.indexes.json`, updated Cloudflare Worker (`CAREERS_OTP_PEPPER` + Stage 2 Email Provider secrets), and frontend build remains under manual owner control.

---

### 6.7 Stage 4 Update — Client Dataset Marketplace, Quotations & Calendly Integration (Locally Implemented)
- **Extended Existing Client Portal (No Second Portal):** `src/pages/corporate/CorporateDashboard.jsx` now hosts lazy-loaded `src/pages/corporate/ClientMarketplaceModules.jsx` (`Marketplace`, `Sample Library`, `My Inquiries`, `Quotations`, `Meetings`) alongside preserved Managed Projects & Organization Profile tabs, with `/pricing` query-param preselection (`?tab=inquiries&tier=...&category=...&hours=...`) and strict approval-status gating.
- **Admin Marketplace Operations Module:** Added lazy-loaded `src/pages/superadmin/MarketplaceOperationsPanel.jsx` under `PARTNERS & COMPLIANCE` in `SuperAdminDashboard.jsx` (`Categories & Datasets`, `Sample Library (B2)`, `Client Inquiries`, `Quotations`, `Meetings & Calendly`).
- **Private B2 Sample Storage Isolation:** Added strict `marketplace/samples/{datasetId}/{randomHex}.{ext}` prefix in `workers/futurezar-api/src/marketplaceService.js` (isolated from `datasets/` production videos and `careers/resumes/`) with ≤180s signed GET preview URLs and immutable audit logs.
- **Calendly v2 & Versioned Quotations:** Built `workers/futurezar-api/src/calendlyService.js` (HMAC-SHA256 `Calendly-Webhook-Signature` verification, 5-min replay window, deduplication, reschedule/cancel sync, anti-IDOR HMAC `trackingToken`) and immutable quotation versioning (`client_quotation_versions/{quotationId}_v{n}`). Stage 5 payment processing & paid dataset entitlements remain strictly deferred.

