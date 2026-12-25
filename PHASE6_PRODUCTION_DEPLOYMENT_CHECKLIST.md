# FutureZar — Phase 6 Production Deployment Checklist & Live Integration Test Plan

**Architecture:** GoDaddy Shared Hosting (React + Vite) + Cloudflare Workers (`workers/futurezar-api/`) + Firebase Auth & Firestore (`futurezar-b9ba2`, Spark Plan) + Backblaze B2 Private Bucket.

> Every command marked **`[MANUAL APPROVAL REQUIRED]`** modifies live cloud infrastructure and must be executed manually by the project owner only after review.

---

## PART A — PRODUCTION DEPLOYMENT CHECKLIST (14 STEPS)

### Step 1 — Backblaze B2 Private Bucket Setup `[MANUAL APPROVAL REQUIRED]`
- Create a **Private** bucket in Backblaze B2 with SSE-B2 encryption enabled (see `PHASE6_B2_CONFIGURATION_GUIDE.md`).
- Record `B2_BUCKET_NAME`, `B2_S3_ENDPOINT` (`https://s3.<region>.backblazeb2.com`), and `B2_REGION`.

### Step 2 — Backblaze B2 CORS Configuration `[MANUAL APPROVAL REQUIRED]`
- Apply the production S3 CORS rule for `https://futurezar.ai` and `https://www.futurezar.ai` allowing `s3_put`, `s3_get`, `s3_head` with `content-type` and `range` headers (`PHASE6_B2_CONFIGURATION_GUIDE.md` Section 3).

### Step 3 — Backblaze B2 Application Key Creation `[MANUAL APPROVAL REQUIRED]`
- Create a bucket-scoped Read & Write App Key restricted strictly to prefix `datasets/`.
- Record `B2_KEY_ID` and `B2_APPLICATION_KEY` in a secure password manager (never in Git or `.env`).

### Step 4 — Firebase Service Account Setup (Spark Plan Compatible) `[MANUAL APPROVAL REQUIRED]`
- In Google Cloud IAM for project `futurezar-b9ba2`, create service account `futurezar-worker-firestore` with **ONLY** role `Cloud Datastore User` (`roles/datastore.user`).
- Download the JSON key once, prepare as a single-line JSON string for Step 5, then **securely delete the local JSON file immediately after setting the Worker secret**.

### Step 5 — Cloudflare Worker Secrets Configuration `[MANUAL APPROVAL REQUIRED]`
```powershell
cd e:\Websites\Clients\futurezar.in\workers\futurezar-api

npx wrangler login
npx wrangler secret put B2_S3_ENDPOINT
npx wrangler secret put B2_REGION
npx wrangler secret put B2_BUCKET_NAME
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APPLICATION_KEY
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT

# Confirm all 6 secret names are registered (values are never printed)
npx wrangler secret list
```

### Step 6 — Cloudflare Worker Deployment `[MANUAL APPROVAL REQUIRED]`
```powershell
cd e:\Websites\Clients\futurezar.in\workers\futurezar-api
npx wrangler deploy
```
- Optional recommended step: attach custom domain route (e.g., `api.futurezar.ai`) in Cloudflare Dashboard -> Workers & Pages -> `futurezar-api` -> Settings -> Domains & Routes.
- Record the **actual deployed HTTPS Worker origin** (`https://<actual-worker-domain>`).

### Step 7 — Worker Health Verification
```powershell
curl.exe -s https://<actual-worker-domain>/api/health
```
- Confirm JSON response includes:
  - `"ok": true`
  - `"status": "READY"`
  - `"environment": "production"`
  - `"b2Configured": true`
  - `"firebaseConfigured": true`
  - `"configured": true`
  - Zero secret values, keys, or tokens in the response.

### Step 8 — Firebase Authentication Authorized Domains `[MANUAL APPROVAL REQUIRED]`
- Open Firebase Console -> `futurezar-b9ba2` -> **Authentication -> Settings -> Authorized domains**.
- Verify `futurezar.ai` and `www.futurezar.ai` are listed (required for email verification and password reset continue URLs).

### Step 9 — Firestore Security Rules & Composite Indexes Deployment `[MANUAL APPROVAL REQUIRED]`
```powershell
cd e:\Websites\Clients\futurezar.in
npx firebase deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2
```
- Wait for all composite indexes on `dataset_video_submissions`, `dataset_qc_history`, `dataset_tasks`, `dataset_task_assignments`, and `corporate_project_requests` to reach **Enabled** status in Firebase Console -> Firestore -> Indexes.

### Step 10 — Production Frontend Environment Configuration
- Create `.env.production` locally (gitignored) from `.env.example` containing **ONLY public client variables**:
  ```env
  VITE_FIREBASE_API_KEY=<public-firebase-web-api-key>
  VITE_FIREBASE_AUTH_DOMAIN=futurezar-b9ba2.firebaseapp.com
  VITE_FIREBASE_PROJECT_ID=futurezar-b9ba2
  VITE_FIREBASE_STORAGE_BUCKET=futurezar-b9ba2.firebasestorage.app
  VITE_FIREBASE_MESSAGING_SENDER_ID=<public-sender-id>
  VITE_FIREBASE_APP_ID=<public-app-id>
  VITE_USE_FIREBASE_EMULATORS=false
  VITE_VIDEO_API_BASE_URL=https://<actual-worker-domain>
  ```
- Verify zero B2 secrets or service account keys exist in `.env.production`.

### Step 11 — Production Build & Bundle Verification
```powershell
cd e:\Websites\Clients\futurezar.in
npm.cmd run test:unit
npm.cmd run build
Test-Path dist\.htaccess
```
- Confirm `dist/.htaccess` is `True`.
- Confirm zero private keys or B2 secret values appear in `dist/assets/*.js`.

### Step 12 — GoDaddy Shared Hosting Upload Procedure `[MANUAL APPROVAL REQUIRED]`
1. In GoDaddy cPanel -> File Manager -> `public_html/`, **first compress and download a timestamped backup zip** of the existing `public_html/` contents for rollback.
2. Upload the contents of `e:\Websites\Clients\futurezar.in\dist\` into `public_html/`, ensuring hidden files (`.htaccess`) are shown and uploaded.
3. Verify `public_html/.htaccess` enforces HTTPS (`301`), SPA routing (`RewriteRule ^ index.html [L]`), and `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`.

### Step 13 — Controlled Live Post-Deployment Smoke & E2E Tests (Part B Below)
- Execute Part B strictly using a dedicated synthetic test project (`[QA TEST] Phase 6 Smoke Dataset`), a dedicated test candidate account, and short synthetic test clips (never real customer data).

### Step 14 — Rollback Instructions `[MANUAL APPROVAL REQUIRED]`
- **Cloudflare Worker Rollback:**
  ```powershell
  cd e:\Websites\Clients\futurezar.in\workers\futurezar-api
  npx wrangler deployments list
  npx wrangler rollback <PREVIOUS_VERSION_ID>
  ```
- **GoDaddy Frontend Rollback:** Restore the pre-deployment `public_html/` backup zip in GoDaddy cPanel File Manager.
- **Firestore Rules Rollback:** Firebase Console -> Firestore Database -> Rules -> History -> select prior release -> **Restore**. (All Phase 1–6 collections are additive; rollback preserves existing production data.)

---

## PART B — CONTROLLED LIVE INTEGRATION TEST PLAN (STEP 6)

> **Test Data Hygiene:** Use ONLY a dedicated test project (`QA-TEST-P6`), a dedicated test candidate account, and synthetic 10-second clips. Delete or mark test records `CLOSED` after verification. Never use live customer videos.

### A. Candidate Live Recording & Upload Workflow
1. Sign in as the test Candidate on `https://futurezar.ai/login`; confirm email is verified (`emailVerified === true`).
2. Open **My Recording Tasks** (`/candidate/tasks`); confirm the assigned test task appears with instructions and requirements.
3. Open **Record Video** (`/candidate/tasks/:assignmentId/record`); verify header shows **Backblaze B2 Ready**.
4. Click **Enable Camera & Microphone** -> verify live preview (`Mic Ready`), switch camera if supported, record -> **Pause** -> **Resume** -> **Stop**.
5. Preview recorded video in `<video controls>`; click **Retake Recording** -> confirm **Discard Current Recording?** modal protects against silent discard; record fresh valid clip.
6. Click **Submit Recording** -> observe UI transitions: `Preparing Upload` -> `Uploading (0–100%)` -> `Verifying Upload` -> `Submission Completed • Pending QC`.
7. In Browser DevTools Network tab, confirm:
   - `POST /api/b2-presign` sent JSON metadata only (`< 1 KB`) and returned `200 PRESIGNED_READY`.
   - `PUT https://s3.<region>.backblazeb2.com/...` uploaded binary directly to Backblaze B2 (`200 OK`).
   - `POST /api/b2-complete` returned `200 SUBMITTED` after server-side B2 `HEAD` verification.
8. Confirm Firestore `dataset_video_submissions/{assignmentId}` exists (metadata only, zero binary fields) and `dataset_task_assignments/{assignmentId}` transitioned to `Submitted`.
9. Confirm unsigned direct URL to the B2 object returns **HTTP 403 Access Denied**.

### B. Super Admin Manual QC Workflow (3 Separate Test Submissions)
1. Sign in as Super Admin -> **FUTUREZAR DATASETS -> Video QC Review**.
2. Open Test Submission #1 -> confirm video streams via short-lived signed `GET /api/b2-playback/:id` -> **Approve** -> confirm status becomes `APPROVED`, assignment becomes `Completed`, and immutable entry added to `dataset_qc_history`.
3. Open Test Submission #2 -> attempt **Reject** without reason (confirm blocked) -> enter reason -> **Reject** -> confirm `REJECTED` + assignment `Rejected` + history logged.
4. Open Test Submission #3 -> **Request Revision** with reason -> sign in as test Candidate -> verify revision reason displays on `My Recording Tasks` & Studio -> record & submit `rev2` -> verify new non-overwriting B2 object key (`_rev2_`) -> Super Admin approves `rev2`.

### C. Dataset Library & Export Workflow
1. Open Super Admin -> **FUTUREZAR DATASETS -> Dataset Library**.
2. Confirm only **Approved** test submissions appear by default (Rejected/Pending excluded).
3. Switch between **FutureZar Owned Dataset** and **Client Projects** tabs; confirm strict ownership separation.
4. Click **Preview** -> confirm signed playback works; test expired-link recovery if link expires (> 5 min).
5. Click **Download** -> confirm short-lived `180s` attachment download works via `GET /api/b2-download/:id`.
6. Select approved test submission(s) -> **Review & Export**:
   - Export **CSV** and **Excel XLSX** -> open files and confirm valid metadata + internal `datasets/...` reference with **zero** signed URLs, tokens, or B2 secrets.
   - Click **Generate Authorized Video Download Links** (`POST /api/b2-export-links`) -> verify individual short-lived signed links and download works.
7. Open Super Admin -> **Activity Logs** (`platform_activity_logs`) -> confirm `DATASET_LIBRARY_ACCESS`, `DATASET_VIDEO_PREVIEW`, `DATASET_VIDEO_DOWNLOAD`, `DATASET_METADATA_EXPORT_CSV`, `DATASET_METADATA_EXPORT_XLSX`, and `DATASET_BULK_VIDEO_EXPORT` entries exist with **zero signed URLs or secrets**.

### D. Multi-Role Security Boundary Verification
Attempt unauthorized API and portal access using real test accounts (never bypassing auth):
- **Candidate:** Denied `/super-admin/dashboard`, denied `/api/b2-download/:id` (`403`), denied `/api/b2-export-links` (`403`), denied `/api/qc/:id/approve` (`403`), denied another candidate's `/api/b2-playback/:id` (`403`), denied replay of completed `/api/b2-complete` (`409`).
- **Vendor:** Denied Dataset Library, denied `/api/b2-presign` (`403`), denied `/api/b2-download/:id` (`403`).
- **Corporate Client:** Denied Dataset Library, denied unrelated corporate projects, denied FutureZar-owned datasets (`403`).
- **Unauthorized Staff (e.g. HR Executive without `qc.review`):** Denied `/api/qc/:id/approve` (`403`), denied `/api/b2-download/:id` (`403`).
- **Super Admin:** Permitted Video QC Review, Dataset Library, approved video downloads, and single-ownership exports.
