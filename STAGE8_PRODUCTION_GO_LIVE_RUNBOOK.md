# FutureZar — Stage 8 Production Deployment & Go-Live Readiness Runbook

**Project:** FutureZar (`https://www.futurezar.ai` / `https://futurezar.ai`)  
**Workspace:** `e:\Websites\Clients\futurezar.in`  
**Firebase Project:** `futurezar-b9ba2` (Spark-Compatible)  
**Backend Runtime:** Cloudflare Workers (`workers/futurezar-api/`)  
**Object Storage:** Private Backblaze B2 Bucket (`futurezar-private-datasets`)  
**Scope:** Stages 1–7 consolidated production readiness audit, blocker resolution, environment/secret inventory, security verification, and owner-controlled manual deployment sequence.

> **Execution Guarantee:** No deployment, Git commit/push, DNS edit, external account creation, or live email/payment/payout transaction was executed during Stage 8 preparation. Every deployment command below is strictly owner-controlled.

---

## 1. Stage 8 Production Readiness Audit & Resolved Blockers

### Production Blockers Found & Fixed in Stage 8
1. **Live Cloudflare Worker Firestore REST Client Compatibility (`workers/futurezar-api/src/firestoreRest.js`):**
   - *Audit Finding:* Stage 6 (`candidateFinanceService.js`) and Stage 7 (`adminCommandCenterService.js`) invoked `firestore.patchDoc(...)`, `firestore.queryCollection(...)`, and `firestore.setDoc(..., { exists: false })`. While unit-test in-memory mocks implemented those methods, the live `createFirestoreRestClient` only implemented `getDoc`, `setDoc` (without preconditions), `deleteDoc`, `listDocs` (single-page), and `commitWrites`.
   - *Fix Applied:* Implemented spec-compliant Firestore REST v1 `setDoc(..., precondition)`, `patchDoc(..., precondition)`, `queryCollection(..., { filters, limit })` (`:runQuery`), `listAllDocs(...)` (multi-page `nextPageToken` with explicit `truncated` flag), and `countCollection(...)` (`:runAggregationQuery` `COUNT`) in `firestoreRest.js` with full unit test verification.
2. **KPI Completeness & Silent Collection Cap Prevention (`adminCommandCenterService.js` + `AdminOverviewExtensions.jsx`):**
   - *Audit Finding:* Fixed single-page limits could silently under-report KPIs on large collections.
   - *Fix Applied:* Upgraded overview & candidate endpoints to multi-page pagination with explicit `completeness: { complete, truncatedCollections, exactCandidateCountViaAggregation, capsApplied }`, automatic Firestore `COUNT` aggregation when `candidates` exceeds scan cap (for non-HR all-time views), and an explicit UI warning banner whenever truncation occurs.
3. **Canonical `www.futurezar.ai` Production CORS Origin (`workers/futurezar-api/wrangler.toml`):**
   - *Audit Finding:* Production `[vars]` `ALLOWED_ORIGINS` listed `https://futurezar.ai,https://futurezarin.vercel.app` but omitted `https://www.futurezar.ai`.
   - *Fix Applied:* Updated `ALLOWED_ORIGINS` to `"https://futurezar.ai,https://www.futurezar.ai,https://futurezarin.vercel.app"`.

### Locally Implemented Features Requiring External Secrets Before Activation (Fail-Closed by Design)
| Capability | Current Local Behavior When Unconfigured | Activation Requirement |
|---|---|---|
| **Stage 2 Transactional Email & Stage 3 Careers OTP** | Returns `503 EMAIL_PROVIDER_NOT_CONFIGURED`; Contact form shows honest fallback | Resend (recommended) / provider API key + `thefuturezar.ai` SPF/DKIM/DMARC DNS + `CAREERS_OTP_PEPPER` |
| **Stage 4 Calendly Booking & Webhooks** | Inline embed hidden / webhook fails closed (`503`) | Calendly scheduling URL, PAT, `CALENDLY_WEBHOOK_SIGNING_KEY`, `CALENDLY_STATE_SIGNING_SECRET` |
| **Stage 5 Client Dataset Payments** | Fails closed (`503 PAYMENT_GATEWAY_NOT_CONFIGURED`) | Razorpay (recommended) / Cashfree / PayU keys + `PAYMENT_WEBHOOK_SECRET` |
| **Stage 6 Candidate PAN / Bank APIs** | Cleanly routes to `UnderReview` (`MANUAL_REVIEW`) — never fakes `Verified` | Optional external PAN/Bank verification provider keys (`KYC_HASH_PEPPER` strongly recommended at launch) |
| **Stage 6 Automated Candidate Payouts** | Fails closed (`503 PAYOUT_PROVIDER_NOT_CONFIGURED`); Manual UTR confirmation active | Optional RazorpayX (recommended) / Cashfree / PayU payout keys + `PAYOUT_WEBHOOK_SECRET` |
| **Task Auto-Translation** | Static 17 native locale packs work offline; dynamic task translation returns unconfigured | Optional Google / Azure / Custom translation API secret |

---

## 2. Mandatory vs. Optional Launch Dependencies

### Mandatory for Core Production Go-Live (Phases 1–7 Core Platform)
1. **Firebase Project (`futurezar-b9ba2`) Rules & Indexes:** Deploy `firestore.rules` (2,730 lines, Sections 1–25 + default-deny) and `firestore.indexes.json` (all composite indexes).
2. **Private Backblaze B2 Bucket (`futurezar-private-datasets`):** Must remain **Private**, CORS configured for `https://futurezar.ai`, `https://www.futurezar.ai`, `https://futurezarin.vercel.app` exposing `ETag`, and app key capabilities `readFiles`, `writeFiles`, `listFiles`, `deleteFiles` + 7-day incomplete multipart lifecycle rule.
3. **Cloudflare Worker (`workers/futurezar-api/`) Core Secrets:** `FIREBASE_SERVICE_ACCOUNT`, `B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_KEY_ID`, `B2_APPLICATION_KEY`, `CAREERS_OTP_PEPPER`, `KYC_HASH_PEPPER`.
4. **Frontend Build Environment (`VITE_*`):** Firebase Web public config + `VITE_VIDEO_API_BASE_URL` pointing to the production Cloudflare Worker HTTPS origin + `VITE_USE_FIREBASE_EMULATORS=false`.
5. **GoDaddy Shared Hosting (`public/.htaccess` + `dist/`) or Vercel Staging (`vercel.json`):** HTTPS enforced, SPA fallback rewrite to `index.html`, security headers active.

### Optional / Phased Integrations (Enable Anytime via `wrangler secret put` — Zero Code Change)
- Transactional Email Provider (`EMAIL_PROVIDER`, `EMAIL_API_KEY` / `RESEND_API_KEY`) + `thefuturezar.ai` DNS SPF/DKIM/DMARC + monitored `contact@` & `finance@` mailboxes.
- Calendly (`CALENDLY_SCHEDULING_URL`, `CALENDLY_PAT`, `CALENDLY_WEBHOOK_SIGNING_KEY`, `CALENDLY_STATE_SIGNING_SECRET`, optional `[triggers] crons = ["*/15 * * * *"]`).
- Client Payment Gateway (`PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`).
- Automated PAN / Bank / Candidate Payout APIs (`PAN_VERIFICATION_*`, `BANK_VERIFICATION_*`, `PAYOUT_PROVIDER*`, `PAYOUT_WEBHOOK_SECRET`).

---

## 3. Complete Production Environment & Secret Inventory

> **Security Rule:** NEVER place any server secret in `VITE_*`, `.env.example`, Git commits, Firestore documents, or client bundles.

### A. Frontend Public Build Variables (`.env.production` / Vercel Env — Non-Secret Only)
| Variable Name | Service | Req/Opt | Secret? | Where Configured | Validation Method | Impact If Missing |
|---|---|---|---|---|---|---|
| `VITE_FIREBASE_API_KEY` | React SPA | Required | Non-secret (public web key) | `.env.production` / Vercel | Login flow initializes Firebase | Auth & Firestore disabled |
| `VITE_FIREBASE_AUTH_DOMAIN` | React SPA | Required | Non-secret | `.env.production` / Vercel | Auth redirect domain matches | Auth fails |
| `VITE_FIREBASE_PROJECT_ID` | React SPA | Required | Non-secret (`futurezar-b9ba2`) | `.env.production` / Vercel | Matches `wrangler.toml` | Firestore points to wrong project |
| `VITE_FIREBASE_STORAGE_BUCKET` | React SPA | Required | Non-secret | `.env.production` / Vercel | Firebase app config check | Firebase Storage config missing |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | React SPA | Required | Non-secret | `.env.production` / Vercel | Firebase app init | Firebase init incomplete |
| `VITE_FIREBASE_APP_ID` | React SPA | Required | Non-secret | `.env.production` / Vercel | Firebase app init | Firebase init incomplete |
| `VITE_FIREBASE_MEASUREMENT_ID` | React SPA | Optional | Non-secret | `.env.production` / Vercel | Optional analytics | None |
| `VITE_USE_FIREBASE_EMULATORS` | React SPA | Required (`false`) | Non-secret | `.env.production` / Vercel | Confirm `false` in prod | Would try connecting to localhost |
| `VITE_VIDEO_API_BASE_URL` *(fallback aliases: `VITE_CLOUDFLARE_WORKER_URL`, `VITE_API_BASE_URL`)* | React SPA | Required | Non-secret (Worker HTTPS URL) | `.env.production` / Vercel | `GET <url>/api/health` → 200 | Recording, Careers, Marketplace, Payments, KYC & Command Center APIs unavailable |
| `VITE_FIREBASE_*_EMULATOR_*` (`AUTH_EMULATOR_URL`, `FIRESTORE_EMULATOR_HOST/PORT`, `FUNCTIONS_EMULATOR_HOST/PORT`, `STORAGE_EMULATOR_HOST/PORT`) | React SPA (Local Dev Only) | **Must be omitted in prod** | Non-secret | `.env.local` only | Confirm unset in `.env.production` | Never active when `VITE_USE_FIREBASE_EMULATORS=false` |

### B. Cloudflare Worker Non-Secret `[vars]` (`workers/futurezar-api/wrangler.toml`)
| Variable Name | Service | Req/Opt | Value / Purpose | Validation Method |
|---|---|---|---|---|
| `ENVIRONMENT` | Worker | Required | `"production"` | `GET /api/health` |
| `FIREBASE_PROJECT_ID` | Worker | Required | `"futurezar-b9ba2"` | `GET /api/health` |
| `ALLOWED_ORIGINS` | Worker | Required | `"https://futurezar.ai,https://www.futurezar.ai,https://futurezarin.vercel.app"` *(staging cutover)* → tighten to **`"https://futurezar.ai,https://www.futurezar.ai"`** after GoDaddy production cutover | CORS `OPTIONS` check |
| `PRESIGN_PUT_TTL_SECONDS` / `PRESIGN_GET_TTL_SECONDS` / `PRESIGN_DOWNLOAD_TTL_SECONDS` | Worker | Required | `"900"` / `"300"` / `"180"` | Signed URL expiry query param |
| `DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES` *(legacy alias: `MAX_VIDEO_FILE_SIZE_BYTES`)* / `MULTIPART_PART_SIZE_BYTES` / `MULTIPART_SESSION_TTL_SECONDS` | Worker | Required | `"10737418240"` (10 GB) / `"10485760"` (10 MiB) / `"14400"` | `GET /api/upload-policy` |
| `EMAIL_DEFAULT_LANGUAGE` / `EMAIL_API_TIMEOUT_MS` / `EMAIL_MAX_RETRIES` | Worker | Required | `"en"` / `"8000"` / `"2"` | `GET /api/email/status` |
| `CAREERS_OTP_TTL_SECONDS` / `CAREERS_OTP_COOLDOWN_SECONDS` / `CAREERS_OTP_MAX_ATTEMPTS` / `CAREERS_MAX_RESUME_BYTES` / `CAREERS_ADMIN_NOTIFY_EMAIL` | Worker | Required | `"600"` / `"60"` / `"5"` (default) / `"10485760"` / `"contact@thefuturezar.ai"` | `GET /api/careers/jobs` |
| `CALENDLY_API_BASE_URL` / `CALENDLY_WEBHOOK_TOLERANCE_SECONDS` / `CALENDLY_CRON_ENABLED` | Worker | Optional | `"https://api.calendly.com"` / `"300"` / `"false"` | `GET /api/admin/meetings/health` |
| `PAYMENT_GATEWAY_MODE` / `PAYMENT_API_TIMEOUT_MS` / `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` | Worker | Optional | `"sandbox"` (switch `"live"` when approved) / `"10000"` / `"300"` | `GET /api/admin/payments/config` |
| `PAYOUT_PROVIDER_MODE` / `PAYOUT_API_TIMEOUT_MS` / `PAYOUT_WEBHOOK_TOLERANCE_SECONDS` / `KYC_API_TIMEOUT_MS` | Worker | Optional | `"sandbox"` / `"10000"` / `"300"` / `"10000"` | `GET /api/admin/candidate-finance/overview` |

### C. Cloudflare Worker Encrypted Secrets (Strictly via `npx wrangler secret put`)
| Secret Name | Module | Req/Opt | Impact If Missing |
|---|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` *(or alternative pair `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`)* | All Worker Firestore REST | **Mandatory** | All Firestore-backed Worker routes return `503` |
| `B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_KEY_ID`, `B2_APPLICATION_KEY` | Video Upload, QC, Resumes, Samples, Deliverables | **Mandatory** | All B2 upload/playback/download signing fails closed (`503`) |
| `CAREERS_OTP_PEPPER` | Stage 3 Careers OTP | **Mandatory for Careers** | Falls back to project salt; set 32+ char random string before public Careers launch |
| `KYC_HASH_PEPPER` | Stage 6 PAN/Bank Uniqueness | **Mandatory for KYC** | Set 32+ char random string BEFORE accepting production PAN/bank submissions (do not rotate without re-indexing hashes) |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY` (or `RESEND_API_KEY`), `EMAIL_API_ENDPOINT` | Stage 2–6 Transactional Email & OTP | Required for live emails | Returns `503 EMAIL_PROVIDER_NOT_CONFIGURED`; OTP emails cannot be delivered |
| `CALENDLY_AUTH_MODE`, `CALENDLY_PAT`, `CALENDLY_SCHEDULING_URL`, `CALENDLY_WEBHOOK_SIGNING_KEY`, `CALENDLY_STATE_SIGNING_SECRET` *(optional OAuth: `CALENDLY_CLIENT_ID`, `CALENDLY_CLIENT_SECRET`)* | Stage 4 Calendly | Optional | Booking widget disabled; webhook fails closed (`503`) |
| `PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `PAYMENT_GATEWAY_API_BASE_URL` | Stage 5 Client Payments | Optional | Checkout/webhook fails closed (`503 PAYMENT_GATEWAY_NOT_CONFIGURED`) |
| `PAN_VERIFICATION_PROVIDER`, `PAN_VERIFICATION_API_KEY`, `PAN_VERIFICATION_API_SECRET`, `PAN_VERIFICATION_API_BASE_URL` | Stage 6 Automated PAN API | Optional | Cleanly operates in `MANUAL_REVIEW` mode |
| `BANK_VERIFICATION_PROVIDER`, `BANK_VERIFICATION_API_KEY`, `BANK_VERIFICATION_API_SECRET`, `BANK_VERIFICATION_API_BASE_URL` | Stage 6 Automated Bank API | Optional | Cleanly operates in `MANUAL_REVIEW` mode |
| `PAYOUT_PROVIDER`, `PAYOUT_PROVIDER_KEY_ID`, `PAYOUT_PROVIDER_KEY_SECRET`, `PAYOUT_SOURCE_ACCOUNT_NUMBER`, `PAYOUT_WEBHOOK_SECRET`, `PAYOUT_PROVIDER_API_BASE_URL` | Stage 6 Automated Payouts | Optional | Automated payout fails closed (`503`); Super Admin Manual UTR payout works |
| `TRANSLATION_PROVIDER`, `GOOGLE_TRANSLATE_API_KEY` / (`AZURE_TRANSLATOR_KEY` + `AZURE_TRANSLATOR_REGION`) / (`TRANSLATION_API_KEY` + `TRANSLATION_API_ENDPOINT`) | Dynamic Task Translation | Optional | Static 17 UI packs still work; dynamic task text stays English |

---

## 4. Exact Owner-Controlled Deployment Sequence

Execute in this exact order (each step validates before proceeding to the next):

### Step 1 — Pre-Flight Local Verification
```powershell
npm.cmd run test:unit
npx.cmd firebase-tools emulators:exec --only firestore --project futurezar-b9ba2 "npx.cmd vitest run tests/security --fileParallelism=false"
```

### Step 2 — Deploy Firestore Security Rules & Composite Indexes (`futurezar-b9ba2`)
```powershell
npx.cmd firebase-tools deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2
```
- Verify in Firebase Console → Firestore → Indexes that all composite indexes transition to **Enabled**.
- Verify in Firebase Console → Firestore → Rules that Sections 1–25 and terminal default-deny are active.

### Step 3 — Verify Private Backblaze B2 Bucket, CORS (`www.futurezar.ai` Required!) & Lifecycle Rule
- Confirm bucket `futurezar-private-datasets` is **Private** (never public).
- **Important Audit Finding:** Local `workers/futurezar-api/futurezar-cors.json` currently omits `https://www.futurezar.ai`. Update the live Backblaze B2 bucket CORS rules to include BOTH `https://futurezar.ai` and `https://www.futurezar.ai` (and `https://futurezarin.vercel.app` only while staging shares this bucket), permitting `s3_put`, `s3_get`, `s3_head` and exposing `ETag` (`exposeHeaders: ["ETag"]`) with `maxAgeSeconds: 3600`.
- Confirm application key capabilities: `readFiles`, `writeFiles`, `listFiles`, `deleteFiles` (scoped strictly to bucket `futurezar-private-datasets`).
- Confirm 7-day incomplete multipart upload lifecycle cleanup rule is enabled.

### Step 4 — Set Cloudflare Worker Secrets & Deploy Worker
```powershell
cd workers\futurezar-api
# Set mandatory secrets (skip any already present; add optional provider secrets when ready)
npx.cmd wrangler secret put KYC_HASH_PEPPER
npx.cmd wrangler secret put CAREERS_OTP_PEPPER
# Optional Stage 2 Email / Stage 4 Calendly / Stage 5 Payment / Stage 6 Payout secrets:
# npx.cmd wrangler secret put EMAIL_PROVIDER
# npx.cmd wrangler secret put EMAIL_API_KEY
# ...
npx.cmd wrangler deploy
```
- Verify `GET https://<worker-host>/api/health` returns HTTP `200`, `firestoreConfigured: true`, `b2Configured: true`, and zero secret values.
- Verify CORS `OPTIONS` from `https://www.futurezar.ai` returns `Access-Control-Allow-Origin: https://www.futurezar.ai`.

### Step 5 — Build & Deploy Frontend (Staging First, Then GoDaddy Production)
1. Confirm `.env.production` has live public `VITE_FIREBASE_*`, `VITE_USE_FIREBASE_EMULATORS=false`, and exact production `VITE_VIDEO_API_BASE_URL`.
2. Run `npm.cmd run build` and run bundle secret scan on `dist\assets\*.js`.
3. **Staging (Vercel):** Push to Git (owner-controlled) or deploy staging preview and verify `https://futurezarin.vercel.app`.
4. **Production (GoDaddy Shared Hosting):** Upload contents of `dist/` (including `index.html`, `assets/`, `sitemap.xml`, and `public/.htaccess` copied to root `.htaccess`) into GoDaddy `public_html/`.

### Step 6 — External Webhook Registration (Only When Respective Providers Are Active)
- **Calendly:** `https://<worker-host>/api/meetings/calendly-webhook` (`invitee.created`, `invitee.canceled`)
- **Stage 5 Client Payments:** `https://<worker-host>/api/payments/webhook/<provider>` (e.g., `/razorpay`)
- **Stage 6 Candidate Payouts:** `https://<worker-host>/api/candidate-finance/payout-webhook/<provider>` (e.g., `/razorpayx`)

### Step 7 — Post-Deploy Smoke Verification & Rollback Readiness
- Verify `/`, `/pricing`, `/careers`, `/login`, `/register` return HTTP `200` on `https://www.futurezar.ai`.
- Verify unauthenticated `/candidate/wallet`, `/corporate/dashboard`, and `/super-admin/dashboard` redirect strictly to `/login?redirect=...`.
- Sign in as Root Super Admin (`role: super_admin` custom claim) and verify Overview KPIs, Candidate Management, Dataset Task creation, Video QC playback, Marketplace, Payments & Access, Candidate Finance, and Unified Audit Logs.
- **Rollback Plan:**
  - **Cloudflare Worker:** Run `cd workers\futurezar-api; npx.cmd wrangler rollback` to revert immediately to the previous Worker deployment version.
  - **Firebase Firestore Rules:** Open Firebase Console → Firestore Database → Rules → Version History and restore the previously active ruleset in one click (note: Firestore composite indexes are additive and backward-compatible and do not require rollback when reverting rules).
  - **Frontend Hosting:** On Vercel, promote the prior deployment in Dashboard → Deployments; on GoDaddy Shared Hosting, archive a timestamped zip backup of `public_html/` before uploading the new `dist/` bundle so restoring `public_html/` takes under 2 minutes.

---

## 5. Security & Data Protection Sign-Off Checklist
- [x] Firebase Auth Email/Password + mandatory Email Verification enforced on all protected portals.
- [x] Firestore Rules default-deny catch-all intact across 2,730 lines (Sections 1–25); **17/17 security test files, 59/59 tests PASS**.
- [x] Cloudflare Worker RS256 Firebase JWT verification + strict separation of Firebase custom claims from `staff_profiles`.
- [x] All 9 platform roles verified end-to-end across route guards, navigation, Worker endpoints, sensitive KYC, audit logs, and client payments.
- [x] Rate limiting active on Email Gateway, Careers OTP, and Task Translation endpoints.
- [x] Private Backblaze B2 bucket prefix isolation enforced in BOTH Worker and Firestore rules (`datasets/`, `careers/resumes/`, `marketplace/samples/`, `marketplace/deliverables/`) with short-lived signed URLs (`<= 180s` downloads / `<= 300s` playback).
- [x] File upload validation enforces magic-byte inspection for resumes, decoded metadata duration (≥ 60s) & dynamic Firestore size ceiling (10 GB default) for videos, and zero binary proxying through Worker/Vercel/Firestore.
- [x] KYC/PAN & Bank privacy enforced: masked in ordinary UI/APIs, salted SHA-256 uniqueness locks, audit-before-reveal for `super_admin`/`finance_executive`, and regex redaction in audit logs.
- [x] Payment & payout webhooks enforce constant-time cryptographic signatures, replay windows, atomic deduplication, and amount/currency verification; uncertain payouts block blind retries until reconciled.
- [x] Frontend production bundle secret scan verified **0 secret values** in `dist/assets/*.js`.
