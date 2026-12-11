# FutureZar — Production Go-Live & Live Database Activation Report

**Generated:** 2026-12-11  
**Workspace:** `e:\Websites\Clients\futurezar.in`  
**Firebase Project ID:** `futurezar-b9ba2`  
**Firebase Region (Configured Default):** `us-central1` (Cloud Functions v2 default; unchanged)  
**Vercel Project:** `ravi-6588/futurezar.in` (`prj_1L8puIq36mo7yYGbE4uVKwnMIvAh`)  
**Production URL:** https://futurezarin.vercel.app  
**Vercel Deployment ID:** `dpl_BGfoKsxFLYHHQYYcmEMk7WpgM76H`  
**Canonical Deployment URL:** https://futurezar-4twgjosir-ravi-6588.vercel.app  
**Git Branch / Base Commit:** `main` @ `4ed9a51` (+ local production-hardening edits deployed to Vercel Production; **not committed or pushed** per owner Git rule)

---

## 1. Executive Go-Live Verdict

| Track | Overall Status | Summary |
|---|---|---|
| **Vercel Production Frontend & Config** | **PASS (LIVE)** | Hardened Vite SPA deployed to Vercel Production (`dpl_BGfoKsxFLYHHQYYcmEMk7WpgM76H`) with `vercel.json` SPA rewrites + security headers, 8/8 `VITE_FIREBASE_*` Production env vars configured, zero dev/demo/emulator leaks (`BUNDLE_LEAK_HITS=0`), and 100% live browser smoke test pass. |
| **Firebase Backend Production Deployment** | **BLOCKED (Owner Auth Required)** | `npx firebase login:list` returned zero authorized Firebase CLI accounts, and `gcloud` CLI is not installed on this machine. Per non-negotiable security rules, authentication was not bypassed. Firestore Rules, Indexes, Storage Rules, Cloud Functions v2 (66 callables), Secret Manager, KMS, and App Check remain **undeployed** in production until the owner signs in and runs the activation commands in Section 10. |
| **Live Candidate Registration / Real-User Activation** | **BLOCKED (Awaiting Firebase Deploy)** | Frontend is wired to `futurezar-b9ba2` (`VITE_USE_FIREBASE_EMULATORS=false`), but real candidate registration & portal operations must wait until Firestore Rules, Storage Rules, Cloud Functions v2, and Authorized Domains (`futurezarin.vercel.app` & `futurezar.ai`) are deployed/enabled in Firebase. |
| **Sensitive Workflows (KYC / Bank KMS / Agreement OTP / Payouts)** | **FAIL-CLOSED / BLOCKED** | All sensitive modules fail closed in production by design until their external secrets/providers (Malware Scanner, GCP KMS key, `AGREEMENT_OTP_HMAC_PEPPER`, Email/OTP transport, Payout provider) are provisioned. No fake providers or emulator mocks exist in production. |

---

## 2. Repository & Vercel Production Audit (Phase 1 & Phase 8)

| Audit Check | Status | Details |
|---|---|---|
| Git branch & base commit | **PASS** | Branch `main`, HEAD `4ed9a51` (owner's latest pushed commit). No Git commit or push was executed by automation. |
| Vercel project linkage | **PASS** | Linked to `ravi-6588/futurezar.in` (`prj_1L8puIq36mo7yYGbE4uVKwnMIvAh`), aliased to `https://futurezarin.vercel.app`. |
| Deployment target verification | **PASS** | Confirmed `target: "production"`, `environment: "production"`, `readyState: "READY"`. |
| SPA routing & security headers (`vercel.json`) | **PASS** | Created `vercel.json` with catch-all SPA rewrite (`/(.*) -> /index.html`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`. |
| Vercel Production environment variables | **PASS (8/8)** | Configured directly into Vercel Production environment (values hidden/redacted; zero secrets logged). See Section 4. |
| Emulator code eliminated in production | **PASS** | `src/lib/firebase.js` enforces `isUsingEmulators = import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'`. Vite tree-shakes all emulator hooks out of `dist/`. |
| Demo / Dev banners & mock fallbacks purged | **PASS** | Removed/DEV-gated all preview banners, role-switcher bars, mock dashboard fallbacks, and Phase 1 preview disclaimers across `DashboardShell.jsx`, `Footer.jsx`, `AuthLayout.jsx`, `LoginPage.jsx`, `RegisterPage.jsx`, `CandidatePortal.jsx`, `HrDashboard.jsx`, `VendorDashboard.jsx`, `CorporateDashboard.jsx`, `AdminFinancePanel.jsx`, `AdminWorkOperationsPanel.jsx`, `AdminTrainingProjectsPanel.jsx`, `CareersPage.jsx`, `ContactPage.jsx`, `CorporatePage.jsx`, `PrivacyPolicyPage.jsx`, and `TermsPage.jsx`. |
| Production bundle leak scan (`dist/assets/*.js`) | **PASS** | `BUNDLE_LEAK_HITS=0` for `127.0.0.1`, `SERVICE_ACCOUNT`, `PRIVATE KEY`, `LOCAL DEV PREVIEW`, `Phase 1`, `demo-emulator-api-key`, and `connectAuthEmulator`. |
| Frontend service layer production wiring | **PASS** | Removed local-emulator-only blocks in `firebaseAuth.js`, `candidateService.js`, `kycService.js`, `bankService.js`, `agreementService.js`, and `AdminAgreementManagement.jsx` so production builds invoke live Firebase Cloud Functions v2 and Firestore cleanly. |

---

## 3. Firebase Production Resources Status (Phase 2)

> **Blocker Cause:** `npx.cmd firebase login:list` returned `! No authorized accounts, run "firebase login"` and `gcloud` is not installed (`GCLOUD_NOT_INSTALLED`).

| Firebase Resource | Local Code & Test Status | Live Production Status (`futurezar-b9ba2`) | Notes |
|---|---|---|---|
| Firebase Project Target (`.firebaserc`) | **PASS** (`futurezar-b9ba2`) | **CONFIGURED** | Exact project ID confirmed in `.firebaserc` and Vercel Production env. |
| Firebase Authentication (Email/Password) | **PASS** (Emulator + SDK wired) | **NEEDS DOMAIN CHECK** | Email/Password provider previously confirmed enabled by owner; must add `futurezarin.vercel.app` and `futurezar.ai` under Firebase Console -> Authentication -> Settings -> Authorized Domains. |
| Cloud Firestore Security Rules (`firestore.rules`) | **PASS** (10/10 security tests; deny-by-default) | **BLOCKED (Not Deployed)** | Remains at existing deny-all rules in production until owner runs `firebase deploy --only firestore:rules`. |
| Cloud Firestore Indexes (`firestore.indexes.json`) | **PASS** (Composite indexes defined) | **BLOCKED (Not Deployed)** | Deploy together with rules via `firebase deploy --only firestore:indexes`. |
| Firebase Storage Rules (`storage.rules`) | **PASS** (Tested in Emulator; private paths + upload slots) | **BLOCKED (Not Deployed)** | Deploy via `firebase deploy --only storage`. |
| Cloud Functions v2 (`functions/`, 66 exports) | **PASS** (`tsc` 0 errors, 51/51 unit tests) | **BLOCKED (Not Deployed)** | Requires Blaze billing plan, Secret Manager `AGREEMENT_OTP_HMAC_PEPPER`, and `firebase deploy --only functions`. |
| Firebase App Check | **PASS** (Policy documented & callable config prepared) | **BLOCKED (Not Registered)** | Requires owner to register reCAPTCHA Enterprise site key in Firebase Console -> App Check and add `VITE_FIREBASE_APPCHECK_SITE_KEY` to Vercel Production. |
| Cloud Logging & Error Monitoring | **PASS** (Structured redaction in backend) | **BLOCKED (Awaiting Functions Deploy)** | Automatically active in GCP Cloud Logging once Cloud Functions v2 are deployed. |

---

## 4. Secret & Environment Variable Readiness (Phase 3)

*Strictly names and configuration status only — zero secret values, API keys, or tokens are printed.*

### A. Vercel Production Environment Variables (`ravi-6588/futurezar.in`)

| Variable Name | Target Environment | Type | Status |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY` | Production | Config | **PASS (Configured)** |
| `VITE_FIREBASE_AUTH_DOMAIN` | Production | Config | **PASS (Configured)** |
| `VITE_FIREBASE_PROJECT_ID` | Production | Config | **PASS (Configured — `futurezar-b9ba2`)** |
| `VITE_FIREBASE_STORAGE_BUCKET` | Production | Config | **PASS (Configured)** |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Production | Config | **PASS (Configured)** |
| `VITE_FIREBASE_APP_ID` | Production | Config | **PASS (Configured)** |
| `VITE_FIREBASE_MEASUREMENT_ID` | Production | Config | **PASS (Configured)** |
| `VITE_USE_FIREBASE_EMULATORS` | Production | Config | **PASS (Configured — `false`)** |
| `VITE_FIREBASE_APPCHECK_SITE_KEY` | Production | Config | **PENDING (Optional until App Check registered)** |

### B. Server-Side Secrets & Cloud KMS (Backend / GCP)

| Secret / Key | Store | Status | Production Behavior Without It |
|---|---|---|---|
| `AGREEMENT_OTP_HMAC_PEPPER` | Firebase Secret Manager | **BLOCKED (Owner setup)** | **FAIL-CLOSED:** Agreement OTP challenge generation & verification refuse to execute in production (`failed-precondition`). |
| `BANK_VAULT_KMS_KEY_NAME` (GCP KMS KeyRing/CryptoKey + `roles/cloudkms.cryptoKeyEncrypterDecrypter` on Functions runtime SA) | Google Cloud KMS + Functions Env | **BLOCKED (Owner setup)** | **FAIL-CLOSED:** Bank account encryption & decryption refuse to write/read plaintext in production (`failed-precondition`). |

---

## 5. External Provider Integration Status (Phase 3)

All external integrations use clean server-side adapter boundaries with strict fail-closed behavior. Zero fake providers or emulator mocks can activate in production.

| Provider Category | Implemented Adapter Boundary | Live Credentials Configured | Production Behavior Today |
|---|---|---|---|
| **Transactional Email / OTP Dispatch** | `functions/src/services/providers/emailProvider.ts` (SMTP / SES / Resend interface) | **NO (BLOCKED)** | Fails closed (`PROVIDER_NOT_CONFIGURED`); never claims an OTP or email was sent. Firebase Auth's default email sender remains untouched. |
| **KYC Malware Scanning** | `functions/src/services/kycSecurity.ts` (Scanner verdict gate) | **NO (BLOCKED)** | Fails closed: production `reviewKycSubmission` blocks approval unless every document has a verified `CLEAN` scanner verdict. |
| **KYC Identity (Aadhaar / PAN)** | `functions/src/services/providers/kycProvider.ts` | **NO (BLOCKED)** | Fails closed; manual document review remains strictly separate from external government/API verification. |
| **Bank Verification (Penny-Drop / IFSC)** | `functions/src/services/providers/bankProvider.ts` | **NO (BLOCKED)** | Fails closed; manual review never marks external bank verification as completed. |
| **Payment / Payout Gateway** | `functions/src/services/providers/payoutProvider.ts` | **NO (BLOCKED)** | Fails closed; withdrawal disbursements require manual settlement reference recording by authorized Admin/Super Admin. |
| **SMS / WhatsApp (Optional)** | Adapter interface only | **NO (PENDING)** | Disabled until provider credentials are supplied. |

---

## 6. Security Gates Verification (Phase 4)

| Gate | Requirement | Local Code & Emulator Verification | Live Production Gate Status |
|---|---|---|---|
| **A. KYC** | Private Storage only; server upload slots; audited <=120s Admin preview URLs; fail-closed without verified `CLEAN` malware scan. | **PASS** (Verified in unit + Storage/Firestore Emulator tests) | **BLOCKED** — Awaiting `storage.rules` & Functions deploy + malware scanner engine. |
| **B. Bank / UPI** | AES-256-GCM envelope encryption via GCP KMS; fail-closed if KMS unconfigured; audit-before-decrypt on Admin full-detail view; masked UI responses. | **PASS** (Verified in unit + Emulator E2E tests) | **BLOCKED** — Awaiting GCP KMS KeyRing/CryptoKey creation + IAM binding + Functions deploy. |
| **C. Dynamic Agreements** | Admin-managed DB templates (zero hardcoded text); versioned snapshots; OTP HMAC with Secret Manager pepper; constant-time compare; immutable signatures. | **PASS** (Verified in unit + Emulator E2E tests) | **BLOCKED** — Awaiting `AGREEMENT_OTP_HMAC_PEPPER` secret + live email/OTP transport + Functions deploy. |
| **D. Financial Ledger & Payouts** | Server-only wallet/ledger writes; immutable entries; atomic withdrawal transactions; ₹500 minimum; daily advances subtracted only when actually disbursed; no auto-deduction on negative reconciliation. | **PASS** (Verified in 11 reporting/reconciliation + 6 platform unit tests + Emulator E2E) | **BLOCKED** — Awaiting `firestore.rules` & Functions deploy. |
| **E. Role Isolation & Super Admin** | 7 roles enforced via Auth Custom Claims (`candidate`, `vendor`, `corporate`, `hr`, `management`, `admin`, `super_admin`); zero client role elevation; zero hardcoded admin passwords; `ProtectedCandidateRoute` & `ProtectedRoleRoute` enforced on frontend. | **PASS** (Verified in unit + Emulator + Live Vercel route redirect tests) | **PARTIAL PASS** — Frontend route protection is **LIVE PASS** on Vercel; backend rules & one-time Super Admin bootstrap are **BLOCKED** pending Firebase CLI login & deploy. |

---

## 7. Automated Test & Live Smoke Verification Results (Phase 7 & Phase 8)

### A. Local Automated Tests Executed After Production-Hardening Edits

| Test Suite | Command | Result |
|---|---|---|
| Frontend Unit & Static Security Checks | `npm.cmd run test:unit` | **PASS (10 / 10)** |
| Cloud Functions Strict TypeScript Compilation | `npm.cmd --prefix functions run build` | **PASS (0 errors)** |
| Cloud Functions Backend Unit Tests | `npm.cmd --prefix functions run test` | **PASS (51 / 51)** |
| Vite Production Build | `npm.cmd run build` | **PASS (2482 modules, 0 errors)** |
| Production Bundle Security & Leak Scan | `Select-String` on `dist/assets/*.js` | **PASS (`BUNDLE_LEAK_HITS=0`)** |
| Firebase Emulator E2E & Rules Suite (Baseline `4ed9a51`) | Verified in `docs/FINAL_ACCEPTANCE_AUDIT.md` | **42 / 42 PASS** (Backend & rules files were not modified in this frontend/Vercel deployment pass) |

### B. Live Production Browser Smoke Test (`https://futurezarin.vercel.app/` — `dpl_BGfoKsxFLYHHQYYcmEMk7WpgM76H`)

*Executed read-only via browser against live Vercel Production; zero accounts created, zero forms submitted, zero production writes.*

| Live Smoke Test | Status | Evidence |
|---|---|---|
| Homepage `/` load, HTTP 200, console & network check | **PASS** | Title `Training AI for the Real World | FutureZar`; `0` console errors; `0` failed network requests; `0` requests to `127.0.0.1` or `localhost`. |
| Absence of DEV/Preview banners & role preview footer | **PASS** | Zero `Phase 1`, `LOCAL DEV PREVIEW`, or `Preview Role Portals` elements on `/`, `/login`, `/register`, `/privacy-policy`, `/terms-and-conditions`. |
| Direct SPA refresh on nested public routes (`/faqs`, `/training-and-projects`, `/data-protection`, `/privacy-policy`, `/terms-and-conditions`, `/login`, `/register`) | **PASS (7/7)** | All 7 routes return HTTP `200` and render the exact page without 404. |
| `/terms` alias redirect | **PASS** | Redirects cleanly to `/terms-and-conditions` (HTTP `200`, zero 404). |
| `/login` Firebase production readiness | **PASS** | Displays `Firebase Authentication` badge; zero `Firebase Not Configured` warnings; zero `Demo Login` or `Reviewer Quick Access` controls. |
| Unauthenticated redirect on all 5 protected portals (`/candidate/dashboard`, `/hr/dashboard`, `/vendor/dashboard`, `/corporate/dashboard`, `/management/dashboard`) | **PASS (5/5)** | Every route redirects immediately to `/login?redirect=...` without rendering dashboard content. |
| Mobile viewport (`390x844`) responsiveness | **PASS** | `0` horizontal overflow elements across layout containers. |
| Live Candidate Registration / Login / Email Verification / Password Reset E2E | **NOT TESTED (BLOCKED)** | Intentionally deferred until owner deploys `firestore.rules`, `storage.rules`, Cloud Functions v2, and adds `futurezarin.vercel.app` to Firebase Auth Authorized Domains so real accounts are created cleanly with server-side profiles and Custom Claims. |

---

## 8. Disabled / Pending Production Features

| Feature | Current State | Reason |
|---|---|---|
| **Live Candidate Registration & Portal Writes** | Pending Firebase Deploy | `createCandidateProfile` Cloud Function & `firestore.rules` must be deployed to `futurezar-b9ba2` first. |
| **KYC Production Approval** | Fail-Closed | Requires an integrated Malware Scanning engine returning verified `CLEAN` verdicts. |
| **Bank / UPI Vault Storage** | Fail-Closed | Requires GCP KMS KeyRing/CryptoKey (`BANK_VAULT_KMS_KEY_NAME`) and IAM binding. |
| **Digital Agreement OTP Signing** | Fail-Closed | Requires `AGREEMENT_OTP_HMAC_PEPPER` in Secret Manager + transactional email/OTP provider credentials. |
| **Automated Bank Payouts & External KYC/Bank Verification** | Fail-Closed | Requires live third-party provider API credentials (RazorpayX/Cashfree, Karza/Setu/Signzy, etc.). |
| **Public Contact / Careers / Partner Form Auto-Email** | Honest Manual Routing | Forms validate cleanly and direct users to `contact@futurezar.ai`, `careers@futurezar.ai`, `partners@futurezar.ai`, or `corporate@futurezar.ai` until transactional email dispatch is activated (zero fake "sent" confirmations). |

---

## 9. Files Created & Modified in This Go-Live Pass (Uncommitted)

**Created (2 files):**
- `vercel.json` — Production SPA rewrites + HTTP security headers
- `docs/PRODUCTION_GO_LIVE_REPORT.md` — This report

**Modified (27 files):**
- `.gitignore` — Added `.vercel`
- `src/lib/firebase.js` — Hardened `isUsingEmulators` to `import.meta.env.DEV && ...`
- `src/lib/firebaseAuth.js` — Wired production `registerCandidateAccount` to `createCandidateProfile` callable
- `src/routes/AppRoutes.jsx` — Added `/terms` -> `/terms-and-conditions` redirect
- `src/layouts/AuthLayout.jsx` — Removed production `Phase 1 Frontend Demo` header/footer copy
- `src/components/layout/DashboardShell.jsx` — DEV-gated preview bar & role switcher
- `src/components/layout/Footer.jsx` — DEV-gated role portal preview strip
- `src/components/forms/CandidateRegistrationForm.jsx` — Replaced `Phase 1 Frontend Validation Preview` label
- `src/pages/auth/LoginPage.jsx` — Replaced `Reviewer Quick Access` / Phase 1 copy with production portal access copy
- `src/pages/auth/RegisterPage.jsx` — Removed Phase 1 demo badges & fake preview CTAs; added honest partner provisioning & internal-only management access
- `src/pages/candidate/CandidatePortal.jsx` — Removed production fallback to `DEMO_CANDIDATE_DATA`
- `src/pages/hr/HrDashboard.jsx` — Replaced production mock arrays with clean empty initial state
- `src/pages/vendor/VendorDashboard.jsx` — Replaced production mock arrays & Phase 1 demo copy
- `src/pages/corporate/CorporateDashboard.jsx` — Replaced production mock arrays & Phase 1 preview copy
- `src/pages/management/AdminAgreementManagement.jsx` — Enabled production Cloud Functions calls
- `src/pages/management/AdminFinancePanel.jsx` — Replaced production mock arrays with clean empty state
- `src/pages/management/AdminTrainingProjectsPanel.jsx` — Replaced production mock arrays with clean empty state
- `src/pages/management/AdminWorkOperationsPanel.jsx` — Replaced production mock arrays with clean empty state
- `src/pages/website/CareersPage.jsx` — Replaced demo submission confirmation with honest direct email instruction
- `src/pages/website/ContactPage.jsx` — Replaced demo submission confirmation with honest direct email instruction
- `src/pages/website/CorporatePage.jsx` — Replaced Phase 1 demo footer note
- `src/pages/website/PrivacyPolicyPage.jsx` — Updated Section 2 to production security & controlled activation notice
- `src/pages/website/TermsPage.jsx` — Updated Section 6 to account verification & compliance notice
- `src/services/candidateService.js` — Enabled production Firestore/Functions calls
- `src/services/kycService.js` — Enabled production Functions/Storage calls
- `src/services/bankService.js` — Enabled production Functions calls
- `src/services/agreementService.js` — Enabled production Functions calls

---

## 10. Owner Activation Runbook (Exact Manual Steps to Complete Go-Live)

### Step 1 — Push Production-Hardening Changes to GitHub (CMD)
*(So Vercel Git auto-deploys stay in sync with `dpl_BGfoKsxFLYHHQYYcmEMk7WpgM76H`.)*

```cmd
cd /d e:\Websites\Clients\futurezar.in
git status
git add .gitignore vercel.json src docs/PRODUCTION_GO_LIVE_REPORT.md
git commit -m "Harden production Vercel build, SPA routing, and live Firebase client wiring"
git push origin main
```

### Step 2 — Sign In to Firebase CLI & Set Mandatory Secret
```cmd
cd /d e:\Websites\Clients\futurezar.in
npx firebase login
npx firebase use futurezar-b9ba2
npx firebase functions:secrets:set AGREEMENT_OTP_HMAC_PEPPER --project futurezar-b9ba2
```
*(When prompted, enter a high-entropy 64-character random hex string generated locally—never commit it.)*

### Step 3 — Deploy Tested Security Rules, Indexes & Cloud Functions v2
```cmd
cd /d e:\Websites\Clients\futurezar.in
npm --prefix functions run build
npx firebase deploy --only firestore:indexes,firestore:rules,storage,functions --project futurezar-b9ba2
```
*(Note: Cloud Functions v2 requires the Firebase Blaze pay-as-you-go plan on `futurezar-b9ba2`.)*

### Step 4 — Firebase Console Domain & App Check Configuration
1. **Authentication -> Settings -> Authorized Domains:** Add `futurezarin.vercel.app` and `futurezar.ai` (keep `localhost` only if needed for local testing).
2. **App Check:** Register the web app with **reCAPTCHA Enterprise**, copy the public site key, and add `VITE_FIREBASE_APPCHECK_SITE_KEY` to Vercel Production, then redeploy.
3. **Custom Domain DNS (`futurezar.ai`):** Point Vercel Production custom domain DNS records when ready to cut over from `futurezarin.vercel.app`.

### Step 5 — Provision Google Cloud KMS for Bank/UPI Vault (When Enabling Bank Module)
Install Google Cloud SDK (`gcloud`), then run:
```cmd
gcloud config set project futurezar-b9ba2
gcloud services enable cloudkms.googleapis.com
gcloud kms keyrings create futurezar-vault --location=global
gcloud kms keys create bank-vault-kek --location=global --keyring=futurezar-vault --purpose=encryption
```
Grant `roles/cloudkms.cryptoKeyEncrypterDecrypter` ONLY to the Cloud Functions runtime service account and configure `BANK_VAULT_KMS_KEY_NAME` in Functions runtime environment before redeploying functions.

### Step 6 — One-Time Super Admin Bootstrap
Follow `docs/SUPER_ADMIN_BOOTSTRAP_DESIGN.md` using a secured local Admin SDK script with a temporary service account key (deleted immediately after bootstrap) — never hardcode credentials or expose a public bootstrap endpoint.

---

## 11. Rollback Procedure

### Frontend Rollback (Vercel — Instant, <30s)
1. List recent production deployments:
   ```cmd
   vercel ls futurezar.in
   ```
2. Promote the last known-good deployment immediately via Vercel Dashboard -> Project `futurezar.in` -> Deployments -> `...` -> **Instant Rollback**, or CLI:
   ```cmd
   vercel rollback <previous-deployment-url>
   ```

### Backend Rollback (Firebase Rules & Cloud Functions)
1. **Firestore / Storage Rules:** Firebase Console -> Firestore Database / Storage -> **Rules** tab -> **Version History** -> select previous rule release -> **Restore** (or immediately restore deny-all rules in an emergency).
2. **Cloud Functions:** Re-checkout the previous Git tag/commit, run `npm --prefix functions run build`, and re-run `npx firebase deploy --only functions --project futurezar-b9ba2`.
3. **Emergency Feature Kill-Switch:** Because KYC, Bank KMS, and Agreement OTP fail closed on missing secrets/env flags, removing or disabling the respective provider env/secret immediately halts sensitive mutations without taking down the public website.
