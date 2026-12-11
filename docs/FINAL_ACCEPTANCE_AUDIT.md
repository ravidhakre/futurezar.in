# FutureZar — Final Independent Acceptance Audit Report

**Audit Date:** 2026-12-11  
**Project Path:** `e:\Websites\Clients\futurezar.in`  
**Firebase Project ID:** `futurezar-b9ba2`  
**Target Domain:** `futurezar.ai`  
**Audit Scope:** Audits 1–7 (Unbroken Candidate E2E Journey, Financial Integrity, 7-Role Security & Redaction, External Integrations, Live UI/Functional Verification, Exact Filesystem Documentation Counts, and Full Automated Regression).

---

## 1. Verified Completed Modules (Locally Verified in Emulator & Browser)

| Module | Independent Verification Method | Status |
| :--- | :--- | :---: |
| **Phase 1A/1B — Auth, Email Verification & Custom Claims RBAC** | `firebaseFoundation.test.js` (4/4), `firebaseAuth.integration.test.js` (5/5), live browser redirect check (`/candidate/dashboard` -> `/login?redirect=...`) | **VERIFIED** |
| **Phase 1C — Candidate Portal (17 Routes) + Registration Form** | `candidatePortal.test.js` (6/6), DEV Demo + live backend hydration in `CandidatePortal.jsx` | **VERIFIED** |
| **Phase 2A — Candidate Profile, 11-State Lifecycle & Reporting/Reconciliation** | `candidateBackend.test.ts` (16/16), `reportingReconciliation.test.ts` (11/11), Emulator E2E (8/8) | **VERIFIED** |
| **Phase 2B-1 — Secure KYC Backend & Private Firebase Storage** | `kycBackend.test.ts` (11/11), `kycBackend.integration.test.js` (2/2), `finalAcceptanceAudit.integration.test.js` (slot TTL, magic-bytes, fail-closed malware gate, audited preview) | **VERIFIED** |
| **Phase 2B-2 + Hardening — Bank/UPI KMS Envelope + Audited Detail + Dynamic Agreements + Peppered OTP** | `bankAndAgreement.test.ts` (7/7), `platformComplete.test.ts` (KMS + rotation + audit-before-decrypt), `bankAndAgreement.integration.test.js` (3/3), `finalAcceptanceAudit.integration.test.js` | **VERIFIED** |
| **Phase 2C — Training (7–10d, 50–100h) & Project Management** | `platformComplete.test.ts`, `platformWorkflows.integration.test.js`, `finalAcceptanceAudit.integration.test.js`, `AdminTrainingProjectsPanel.jsx` | **VERIFIED** |
| **Phase 2D — Work Operations & CSV/Excel Import Console** | `AdminWorkOperationsPanel.jsx` (exact column preservation + validation preview + approval), `getWorkOperationsOverview` | **VERIFIED** |
| **Phase 2E — Integer-Paise Wallet, Withdrawals & Admin Finance** | `walletDomain.ts`, `walletHandlers.ts`, `platformWorkflows.integration.test.js`, `finalAcceptanceAudit.integration.test.js`, `AdminFinancePanel.jsx` | **VERIFIED** |
| **Phase 2F — Vendor & Corporate Client Portals (Tenant Isolation)** | `partnerPortalHandlers.ts`, `platformWorkflows.integration.test.js`, `VendorDashboard.jsx`, `CorporateDashboard.jsx`, `ProtectedRoleRoute.jsx` | **VERIFIED** |
| **HR Screening Portal & Management/Admin/Super Admin Governance** | `hrAndAdminHandlers.ts`, `HrDashboard.jsx` (`/hr/dashboard`), `ManagementDashboard.jsx`, `AdminGovernancePanel.jsx` | **VERIFIED** |
| **Notifications & Support Tickets** | `notificationsSupportHandlers.ts`, `platformWorkflows.integration.test.js`, wired into `CandidatePortal.jsx` & `AdminGovernancePanel.jsx` | **VERIFIED** |
| **Public Corporate Website** | Live browser audit across all 16 public routes (`/`, `/about`, `/solutions`, `/industries`, `/how-it-works`, `/training-and-projects`, `/faqs`, `/data-protection`, `/contact`, `/careers`, `/corporate`, `/become-a-vendor`, `/privacy-policy`, `/terms-and-conditions`, `/login`, `/register`) | **VERIFIED** |

---

## 2. Partially Implemented Modules (Awaiting External Cloud / Provider Provisioning)

These modules have complete, tested server-side interfaces, fail-closed production guards, and Emulator-only test adapters, but **live external network transports are intentionally disabled** until production credentials and infrastructure are provisioned:

1. **Google Cloud KMS Live Transport (`kmsEnvelopeService.ts`):** AES-256-GCM envelope encryption, per-record random DEKs, GCM auth-tag verification, key rotation, and fail-closed production checks are verified locally; live `@google-cloud/kms` calls require GCP KeyRing/CryptoKey provisioning and `roles/cloudkms.cryptoKeyEncrypterDecrypter` IAM on the Cloud Functions runtime service account.
2. **Transactional Email OTP Transport (`otpEmailProvider.ts`):** Secret Manager `AGREEMENT_OTP_HMAC_PEPPER` binding and fail-closed behavior are verified; live email delivery requires verified `futurezar.ai` SPF/DKIM/DMARC DNS and provider API credentials in Secret Manager.
3. **KYC Malware Scanner & Aadhaar/PAN Identity Provider (`kycProviderAdapter.ts`, `providerAdapters.ts`):** Production KYC approval strictly fails closed without verified `CLEAN` verdicts; live malware scanning worker and licensed Indian KYC API contract remain external dependencies.
4. **Bank Penny-Drop / NPCI Verification & Optional Payout / WhatsApp / SMS Providers (`providerAdapters.ts`):** Typed fail-closed adapters and Emulator mocks are verified; live provider onboarding awaits owner approval.
5. **Firebase App Check Live Enforcement (`appCheckPolicy.ts`):** Policy helper is wired (`FIREBASE_ENFORCE_APP_CHECK=true` in production); reCAPTCHA Enterprise / Play Integrity / DeviceCheck console registration awaits production setup.

---

## 3. Failed or Incomplete Workflows Discovered & Fixed During This Independent Audit

Every locally fixable defect discovered during independent inspection and browser/emulator testing was fixed and re-verified before closing this audit:

| ID | Severity | Defect Found During Audit | Root Cause | Resolution & Re-Verification |
| :--- | :---: | :--- | :--- | :--- |
| **AUD-01** | **CRITICAL** | `CandidatePortal.jsx` crashed on mount (`ReferenceError: Cannot access 'activeBankUpi' before initialization`) | `activeWithdrawalRequests` `useMemo` referenced `activeBankUpi` above its declaration | Reordered `activeWithdrawalRequests` below `activeBankUpi`; re-verified clean render & redirect in browser (**PASS**) |
| **AUD-02** | **HIGH** | Live Admin/HR UI panels (`AdminWorkOperationsPanel`, `AdminFinancePanel`, `AdminTrainingProjectsPanel`, `AdminGovernancePanel`, `HrDashboard`) never triggered live Cloud Functions when authenticated | Destructured `userRole` instead of `role` from `useAuth()` | Fixed to `role` across all 5 files + added live `useEffect` hydration for HR, Admin Finance, Vendor, and Corporate portals (**PASS**) |
| **AUD-03** | **HIGH** | `/vendor/dashboard`, `/corporate/dashboard`, `/hr/dashboard`, `/management/dashboard` lacked a frontend route guard | Routes in `AppRoutes.jsx` rendered dashboard components directly | Added `ProtectedRoleRoute.jsx` enforcing strict auth + Custom Claim role check in production builds (and wrong-role block even in DEV) (**PASS**) |
| **AUD-04** | **HIGH** | Candidate Portal Training, Projects, Wallet, Withdrawals, Notifications, and Support sections read static demo data instead of live callables when authenticated | Live `CandidatePortal.jsx` only fetched Profile/KYC/Bank/Agreement/Reporting | Wired `callGetCandidateTrainingAndProjects`, `callGetCandidateWalletOverview`, `callRequestCandidateWithdrawal`, `callGetUserNotifications`, `callMarkNotificationsRead`, `callListSupportTickets`, `callCreateSupportTicket` cleanly for live sessions while preserving DEV Demo mode (**PASS**) |
| **AUD-05** | **MEDIUM** | Non-Super-Admin users could click the `Save Policy` button on `AdminSystemConfigPanel` (only blocked by toast/server) | Button was not disabled when `!isSuperAdmin` | Disabled button with explicit `Locked — Super Admin Only` label; verified in browser (**PASS**) |
| **AUD-06** | **LOW** | Duplicate `| FutureZar | FutureZar` `<title>` and missing `SectionHeader` descriptions on `/faqs`, `/training-and-projects`, `/data-protection`; `HR Portal` missing from `DashboardShell` switcher | `useDocumentTitle` auto-appends `| FutureZar`; `SectionHeader` expects `description` prop | Fixed titles, descriptions, and added `HR Portal` to `ROLE_SWITCHER_OPTIONS`; re-verified in browser (**PASS**) |
| **AUD-07** | **LOW** | Previous mission report stated `31` created / `13` modified files in headings while listing `38` / `14` | Manual count mismatch | Recomputed exact filesystem & Git counts programmatically (see Section 8) |

*Remaining minor non-blocking UI notes:* Footer social icons (`LinkedIn`, `X / Twitter`, `YouTube`) intentionally remain non-navigating `#` anchors until official company social URLs are provided.

---

## 4. Security Findings Summary (With Severity)

All 7 roles (`candidate`, `vendor`, `corporate`, `hr`, `management`, `admin`, `super_admin`) were tested adversarially through both Firestore/Storage Security Rules AND direct Cloud Functions callables:

| Control | Severity | Audit Result |
| :--- | :---: | :--- |
| Custom Claims RBAC & self-role escalation prevention | Critical | **PASS** — Blocked in `firestore.rules`, `roles.ts`, and `validation.ts` |
| Candidate isolation & cross-candidate IDOR (`profile`, `kyc`, `bank`, `wallet`, `agreement`) | Critical | **PASS** — Cross-candidate reads/writes return `permission-denied` |
| Vendor & Corporate strict multi-tenant isolation | Critical | **PASS** — Vendor 2 & Corporate 2 see 0 peer projects; cross-tenant callable reads return `permission-denied`; candidate phone/KYC/bank PII excluded |
| HR least-privilege boundaries | High | **PASS** — Denied KYC files, Bank queue/detail, Wallet, Withdrawals, Finance summary, `system_config`, and `audit_logs`; cannot transition directly to `Approved`/`Work Active` |
| Admin vs Super Admin separation | High | **PASS** — `admin` cannot modify `system_config`, cannot read `audit_logs`, and cannot edit `super_admin` user docs; `super_admin` has governance write + audit read |
| Bank vault AES-256-GCM KMS encryption & fail-closed guard | Critical | **PASS (Emulator) / BLOCKED FOR PROD** — Zero plaintext in `candidate_bank_private` in Emulator; production fails closed until GCP KMS is provisioned |
| Audited Admin Bank Detail (`getAdminCandidateBankVerificationDetail`) | Critical | **PASS** — Writes `BANK_SENSITIVE_DETAIL_ACCESSED` *before* decrypt; audit outage blocks access; `getAdminBankReviewQueue` permanently masked |
| Agreement OTP HMAC Pepper (`AGREEMENT_OTP_HMAC_PEPPER`) | Critical | **PASS** — Secret Manager bound (`defineSecret`), fails closed if missing/<32 chars, constant-time compare, zero-downtime rotation, zero plaintext OTP or pepper in Firestore |
| KYC Private Storage upload slots & fail-closed malware gate | Critical | **PASS** — 15m TTL slots, `firestore.get` check in `storage.rules`, magic-byte check, production approval fails closed without `CLEAN` verdict |
| Forensic `audit_logs` PII/secret redaction sweep | High | **PASS** — Full dump of Emulator `audit_logs` confirmed zero raw bank account numbers, zero raw UPI IDs, zero OTPs, zero HMAC peppers, and zero KEKs |
| App Check enforcement policy (`appCheckPolicy.ts`) | Medium | **PASS (Ready)** — Enforces App Check in production when `FIREBASE_ENFORCE_APP_CHECK=true` |

---

## 5. Independent Financial Calculation Verification (Expected vs Actual)

Executed in `tests/integration/finalAcceptanceAudit.integration.test.js` and `tests/integration/reportingReconciliation.integration.test.js`:

| Test Case | Formula / Scenario | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :---: |
| **F1 — Daily Provisional Advance** | 8 billable hrs × ₹150/hr (`daily_provisional`, disbursed `paid`) | `dailyPaymentsMade = ₹1200` | `₹1200` | **PASS** |
| **F2 — Weekly Final Reconciliation (Positive)** | 14 approved hrs × ₹150/hr = ₹2100 minus ₹1200 paid advance | `finalApprovedEarnings = ₹2100`, `additionalPayable = ₹900` (`90000` paise) | `₹2100`, `₹900` (`90000` paise) | **PASS** |
| **F3 — Separate Company Receivable** | Company receivable ₹3150 vs Candidate wallet credit ₹900 | `totalCompanyReceivablesInr = ₹3150`, `availableBalanceInr = ₹900` | `₹3150`, `₹900` | **PASS** |
| **F4 — ₹500 Minimum Withdrawal Guard** | Request ₹499 (`49900` paise) | Rejected (`invalid-argument`) | Rejected (`functions/invalid-argument`) | **PASS** |
| **F5 — Atomic Withdrawal Hold + Concurrent Block** | Request ₹600 from ₹900 available; then attempt ₹500 concurrent request | `available = 30000` paise (`₹300`), `onHold = 60000` paise (`₹600`); concurrent blocked | `30000` paise, `60000` paise; concurrent blocked (`failed-precondition`) | **PASS** |
| **F6 — Withdrawal Settlement (`PAID`)** | Admin approves & settles ₹600 withdrawal | `available = ₹300`, `onHold = ₹0`, `paidTotal = ₹1800` (`₹1200` daily + `₹600` wd) | `30000` paise, `0`, `180000` paise | **PASS** |
| **F7 — Negative Reconciliation Difference** | 10h daily advance paid (₹1500) vs 6h weekly final approved (₹900) | `diff = -₹600`, `additionalPayable = ₹0`, `adjustmentUnderReview = ₹600`, `autoDeduct = false`; wallet credit/deduct rejected | `-600`, `0`, `600`, `false`; wallet mutation rejected (`failed-precondition`) | **PASS** |
| **F8 — `daily_snapshot` Payout Isolation** | Attempt `approveDailyReportBatch` on `daily_snapshot` batch | Rejected (`failed-precondition`) | Rejected (`functions/failed-precondition`) | **PASS** |
| **F9 — Withdrawal Rejection Atomic Refund** | Reject ₹600 held withdrawal (`platformWorkflows.integration.test.js`) | `available` restored to `200000` paise (`₹2000`), `onHold = 0` | `200000` paise, `0` | **PASS** |

---

## 6. External Provider Integrations Audit (Audit 4)

| Provider | Adapter File | Live Transport | Required Credentials / Env Names | Failure Behavior | Fails Closed? | Emulator Tested? |
| :--- | :--- | :---: | :--- | :--- | :---: | :---: |
| **Google Cloud KMS** | `kmsEnvelopeService.ts` | Disabled (awaits GCP IAM/Key) | `BANK_KMS_ENABLED`, `BANK_KMS_KEY_RESOURCE_NAME`, `BANK_KMS_KEY_VERSION` + SA IAM | Throws `KMS_NOT_CONFIGURED` / `KMS_TRANSPORT_NOT_ENABLED` | **YES** | **YES** (`EmulatorOnlyKmsWrapper`) |
| **Firebase Secret Manager (OTP Pepper)** | `index.ts`, `agreementDomain.ts` | Bound via `defineSecret` | Secret `AGREEMENT_OTP_HMAC_PEPPER` (>=32 chars); optional `_PREVIOUS` | Throws `failed-precondition` | **YES** | **YES** (ephemeral runtime secret) |
| **Transactional Email OTP** | `otpEmailProvider.ts` | Disabled (awaits DNS + API key) | `AGREEMENT_EMAIL_PROVIDER_ENABLED`, `AGREEMENT_EMAIL_API_KEY`, `AGREEMENT_EMAIL_FROM` | Returns `PROVIDER_NOT_CONFIGURED` -> `failed-precondition` | **YES** | **YES** (`EmulatorOnlyOtpTestAdapter`) |
| **Aadhaar / PAN KYC Provider** | `kycProviderAdapter.ts` | Disabled (awaits vendor contract) | `KYC_PROVIDER_ENABLED`, `KYC_PROVIDER_API_KEY`, `KYC_PROVIDER_BASE_URL` | Returns `PROVIDER_NOT_CONFIGURED` | **YES** | **YES** (`kycBackend.test.ts` + E2E) |
| **Malware Scanner** | `providerAdapters.ts`, `kycDomain.ts` | Disabled (awaits scanner worker) | `MALWARE_SCANNER_ENABLED`, `MALWARE_SCANNER_ENDPOINT`, `MALWARE_SCANNER_API_KEY` | Marks `SCANNER_NOT_CONFIGURED`; blocks production KYC approval | **YES** | **YES** (`platformComplete.test.ts` + `kycBackend.test.ts`) |
| **Bank Penny-Drop / NPCI** | `providerAdapters.ts` | Disabled (awaits banking API) | `BANK_VERIFY_ENABLED`, `BANK_VERIFY_BASE_URL`, `BANK_VERIFY_API_KEY` | Returns `PROVIDER_NOT_CONFIGURED` | **YES** | **YES** (`EmulatorBankVerificationMockAdapter`) |
| **Payout Disbursement** | `providerAdapters.ts` | Disabled (manual ledger active) | `PAYOUT_PROVIDER_ENABLED`, `PAYOUT_PROVIDER_API_KEY`, `PAYOUT_PROVIDER_WEBHOOK_SECRET` | Never simulates transfer; returns `ok: false` | **YES** | **YES** (`platformComplete.test.ts`) |
| **WhatsApp / SMS Messaging** | `providerAdapters.ts` | Disabled (in-app active) | `MESSAGING_PROVIDER_ENABLED`, `MESSAGING_PROVIDER_API_KEY` | Returns `PROVIDER_NOT_CONFIGURED` | **YES** | **YES** (`EmulatorMessagingMockAdapter`) |

---

## 7. Exact Automated Test & Build Results (103 / 103 PASSED)

| Test Suite / Build Gate | Command / File | Passed / Total | Status |
| :--- | :--- | :---: | :---: |
| Frontend Unit Tests | `npm.cmd run test:unit` (2 files) | **10 / 10** | **PASS** |
| Cloud Functions Unit Tests | `npm.cmd --prefix functions test` (5 files) | **51 / 51** | **PASS** |
| Firestore Security Rules Emulator (Sections 1–16) | `tests/security/firestore.rules.test.js` | **19 / 19** | **PASS** |
| Firebase Auth Emulator Integration | `tests/integration/firebaseAuth.integration.test.js` | **5 / 5** | **PASS** |
| Candidate Profile & Lifecycle E2E | `tests/integration/candidateBackend.integration.test.js` | **4 / 4** | **PASS** |
| Reporting & Reconciliation E2E | `tests/integration/reportingReconciliation.integration.test.js` | **4 / 4** | **PASS** |
| KYC & Private Storage E2E | `tests/integration/kycBackend.integration.test.js` | **2 / 2** | **PASS** |
| Bank KMS + Audited Detail + Agreement + Peppered OTP E2E | `tests/integration/bankAndAgreement.integration.test.js` | **3 / 3** | **PASS** |
| Complete Platform Workflows (2C/2E/2F/HR/Governance/Support) E2E | `tests/integration/platformWorkflows.integration.test.js` | **2 / 2** | **PASS** |
| **Independent Acceptance Audit (Unbroken Journey + Financial + 7-Role Security)** | `tests/integration/finalAcceptanceAudit.integration.test.js` | **3 / 3** | **PASS** |
| **Grand Total Automated Tests** | **15 Test Files** | **103 / 103** | **PASS** |
| Cloud Functions Strict TypeScript Compilation (`66` v2 Callables) | `npm.cmd --prefix functions run build` | 0 errors | **PASS** |
| Frontend Vite Production Build | `npm.cmd run build` (`2482` modules, `11.96s`) | 0 errors | **PASS** |
| Live Browser Functional & Responsive Audit (`360px`–`1366px`) | All 16 public routes + Candidate/HR/Vendor/Corporate/Management portals | 0 console errors, 0 overflow | **PASS** |

---

## 8. Exact Filesystem & Git File Counts (Audit 6 — Verified Programmatically)

*(Computed directly via `git ls-files`, `git status --porcelain`, and PowerShell filesystem enumeration excluding `node_modules/`, `dist/`, `functions/lib/`, `*.log`, and Git-ignored `.env.local`.)*

- **Committed Git Baseline Files (`git ls-files`):** `79`
- **Existing Tracked Files Modified Across Uncommitted Phases (`git status` `M`):** `16`
  *(Note: several tracked files such as `src/routes/AppRoutes.jsx`, `src/pages/management/ManagementDashboard.jsx`, `src/pages/vendor/VendorDashboard.jsx`, `src/components/layout/Footer.jsx`, and `.gitignore` were updated iteratively across multiple phases; each is counted once in the `16` unique modified tracked files.)*
- **New Untracked Source, Config, Test & Documentation Files (Cumulative Uncommitted):** `113`
  - Root project configs: `6` (`.firebaserc`, `firebase.json`, `firestore.indexes.json`, `firestore.rules`, `storage.rules`, `vitest.config.js`)
  - `docs/`: `18` (including `FINAL_PROJECT_STATUS.md` and this `FINAL_ACCEPTANCE_AUDIT.md`)
  - `functions/`: `41`
  - `scripts/`: `1`
  - `src/`: `37`
  - `tests/`: `10`
- **Total Project Source/Doc/Test/Config Files (`79 + 113`):** `192`
- **Created Specifically During This Final Acceptance Audit Pass:** `3` (`src/components/auth/ProtectedRoleRoute.jsx`, `tests/integration/finalAcceptanceAudit.integration.test.js`, `docs/FINAL_ACCEPTANCE_AUDIT.md`)
- **Modified Specifically During This Final Acceptance Audit Pass:** `15` (`src/routes/AppRoutes.jsx`, `src/components/layout/DashboardShell.jsx`, `src/pages/candidate/CandidatePortal.jsx`, `src/pages/candidate/sections/CandidateFinanceSection.jsx`, `src/pages/candidate/sections/CandidateSupportAndAppSection.jsx`, `src/pages/hr/HrDashboard.jsx`, `src/pages/vendor/VendorDashboard.jsx`, `src/pages/corporate/CorporateDashboard.jsx`, `src/pages/management/AdminWorkOperationsPanel.jsx`, `src/pages/management/AdminFinancePanel.jsx`, `src/pages/management/AdminTrainingProjectsPanel.jsx`, `src/pages/management/AdminGovernancePanel.jsx`, `src/pages/website/FaqPage.jsx`, `src/pages/website/TrainingProjectsInfoPage.jsx`, `src/pages/website/DataProtectionPage.jsx`).

---

## 9. Production Readiness Assessment

- **Local Software, Security Architecture & Multi-Role Workflow Readiness:** **HIGH / COMPLETE** — 103/103 automated tests passing, 66 Cloud Functions v2 compiling cleanly in strict TypeScript, zero browser console errors, strict 7-role isolation, integer-paise financial integrity, and fail-closed provider boundaries.
- **Immediate Production Go-Live Readiness:** **NOT READY FOR PRODUCTION DEPLOYMENT YET (Blocked Strictly on External Cloud / Provider / Legal Prerequisites)** — Because live Google Cloud KMS transport, Secret Manager `AGREEMENT_OTP_HMAC_PEPPER`, verified `futurezar.ai` Email OTP delivery, live KYC malware scanning, Firebase App Check registration, and legal review are not yet provisioned in GCP/Firebase, production bank/KYC/OTP flows intentionally fail closed by design.

---

## 10. Remaining Owner Actions Before Production Deployment

1. **Google Cloud KMS:** Provision KeyRing + CryptoKey in `futurezar-b9ba2`, grant `roles/cloudkms.cryptoKeyEncrypterDecrypter` strictly to the Cloud Functions runtime service account, and enable live `@google-cloud/kms` transport in `kmsEnvelopeService.ts`.
2. **Firebase Secret Manager:** Set `AGREEMENT_OTP_HMAC_PEPPER` (>=32 cryptographically random chars).
3. **DNS & Email OTP Provider:** Complete `futurezar.ai` SPF/DKIM/DMARC verification, configure transactional email API credentials in Secret Manager, and enable live transport in `otpEmailProvider.ts`.
4. **KYC Malware Scanner:** Deploy an automated malware scanner writing verified `CLEAN` / `QUARANTINED` verdicts to `kyc_document_metadata`.
5. **External KYC / Bank Verification Providers (As Needed):** Onboard licensed Indian Aadhaar/PAN and Penny-Drop/NPCI APIs if moving beyond manual review.
6. **Firebase App Check:** Register reCAPTCHA Enterprise / Play Integrity / DeviceCheck and enable `FIREBASE_ENFORCE_APP_CHECK=true`.
7. **Super Admin Bootstrap & Legal Review:** Execute offline one-time Super Admin bootstrap for the owner UID and complete legal counsel sign-off on Email OTP consent and legal pages.
8. **Git & Deployment (Owner-Executed):** Review working tree, commit/push to Git, then follow [PRODUCTION_DEPLOYMENT_CHECKLIST.md](./PRODUCTION_DEPLOYMENT_CHECKLIST.md) (`firestore:indexes` -> `firestore:rules,storage` -> `functions` -> cPanel `dist/` upload).

---

*Strict Audit Compliance Confirmed: Zero Git commits/pushes, zero production deployments, zero production data access/modification, zero real PII/KYC/bank/payment/email/OTP operations.*
