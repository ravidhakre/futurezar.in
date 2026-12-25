# FutureZar — Phase 4 Production Deployment Guide
## GoDaddy Shared Hosting + Cloudflare Workers + Backblaze B2 + Firebase Spark

This guide provides exact, step-by-step manual deployment and configuration instructions for FutureZar Phase 4.

**Production Architecture:**
- **Frontend SPA:** React 18 + Vite static build hosted on **GoDaddy Shared Hosting** (`https://futurezar.ai`)
- **Backend API:** **Cloudflare Workers** (`workers/futurezar-api/`, e.g. `https://api.futurezar.ai`)
- **Authentication:** **Firebase Authentication** (Spark Free Plan — Email/Password + Custom Claims)
- **Database:** **Cloud Firestore** (Spark Free Plan — metadata only; zero binary video storage)
- **Video Object Storage:** **Backblaze B2 Private Bucket** (S3-compatible API, direct browser `PUT` via short-lived SigV4 presigned URLs, playback via short-lived SigV4 signed `GET` URLs)

> **Important:** Do NOT use Vercel Serverless Functions for production video APIs, do NOT enable Firebase Blaze Cloud Functions, do NOT use AWS infrastructure, and NEVER expose Backblaze B2 or Firebase service account secrets in `VITE_*` frontend variables.

---

## 1. Cloudflare Account & Worker Setup

1. Sign in to [dash.cloudflare.com](https://dash.cloudflare.com) and verify your Cloudflare account.
2. Install Wrangler locally (or use `npx wrangler`) and authenticate:
   ```powershell
   cd e:\Websites\Clients\futurezar.in\workers\futurezar-api
   npx wrangler login
   ```
3. Review [wrangler.toml](workers/futurezar-api/wrangler.toml):
   - Confirm `FIREBASE_PROJECT_ID = "futurezar-b9ba2"`.
   - Confirm `ALLOWED_ORIGINS` lists your production GoDaddy domain(s), e.g.:
     ```toml
     ALLOWED_ORIGINS = "https://futurezar.ai,https://www.futurezar.ai"
     ```
   - Optional: Map a custom domain route such as `api.futurezar.ai/*` in Cloudflare DNS/Workers Triggers (recommended so CORS and HTTPS work seamlessly with `https://futurezar.ai`).

---

## 2. Worker Deployment Commands

Run from `workers/futurezar-api`:

```powershell
cd e:\Websites\Clients\futurezar.in\workers\futurezar-api

# Test Worker locally with Wrangler
npx wrangler dev

# Deploy Worker to Cloudflare production (manual step — run only when secrets are ready)
npx wrangler deploy
```

Note the deployed Worker HTTPS origin (e.g., `https://api.futurezar.ai` or `https://futurezar-api.<subdomain>.workers.dev`).

---

## 3. Worker Secrets Configuration Commands

**NEVER** put secrets into `wrangler.toml`, `.env.local`, Git, or frontend `VITE_*` variables. Set all 6 secrets encrypted in Cloudflare Workers:

```powershell
cd e:\Websites\Clients\futurezar.in\workers\futurezar-api

npx wrangler secret put B2_S3_ENDPOINT
# Example value: https://s3.us-west-004.backblazeb2.com

npx wrangler secret put B2_REGION
# Example value: us-west-004

npx wrangler secret put B2_BUCKET_NAME
# Example value: futurezar-datasets-private

npx wrangler secret put B2_KEY_ID
# Paste Backblaze B2 applicationKeyId (scoped to the private bucket only)

npx wrangler secret put B2_APPLICATION_KEY
# Paste Backblaze B2 secret applicationKey

npx wrangler secret put FIREBASE_SERVICE_ACCOUNT
# Paste the single-line JSON contents of the least-privilege Firebase service account key
```

Verify secrets are registered (names only — Cloudflare never prints values):
```powershell
npx wrangler secret list
```

---

## 4. Backblaze B2 Private Bucket Setup

1. Sign in to Backblaze B2 Console -> **Buckets** -> **Create a Bucket**:
   - **Bucket Unique Name:** e.g. `futurezar-datasets-private`
   - **Files in Bucket are:** **Private** *(STRICT — never select Public)*
   - **Default Encryption:** Enable Server-Side Encryption (SSE-B2)
   - **Object Lock:** Optional (keep disabled unless compliance retention lock is required)
2. Note the **Endpoint** shown on the bucket card (e.g. `s3.us-west-004.backblazeb2.com`).
   - `B2_S3_ENDPOINT` = `https://s3.us-west-004.backblazeb2.com`
   - `B2_REGION` = `us-west-004` (the middle segment between `s3.` and `.backblazeb2.com`)
3. Create a least-privilege Application Key (**App Keys** -> **Add a New Application Key**):
   - **Name:** `futurezar-worker-video-signer`
   - **Allow access to Bucket(s):** Select **only** `futurezar-datasets-private`
   - **Type of Access:** **Read and Write** *(needed for presigned PUT, HEAD verification, and presigned GET playback)*
   - **File name prefix:** `datasets/` *(restricts key exclusively to dataset objects)*
   - Copy `keyID` -> `B2_KEY_ID` and `applicationKey` -> `B2_APPLICATION_KEY` immediately (shown once).

---

## 5. Backblaze B2 CORS Configuration

Configure S3-compatible CORS on the private bucket (via Backblaze B2 CLI `b2 bucket update` or S3 CORS JSON) permitting **only** `PUT`, `GET`, `HEAD` from your production origins:

```json
[
  {
    "corsRuleName": "futurezar-direct-video-upload-and-playback",
    "allowedOrigins": [
      "https://futurezar.ai",
      "https://www.futurezar.ai"
    ],
    "allowedOperations": [
      "s3_put",
      "s3_get",
      "s3_head"
    ],
    "allowedHeaders": [
      "content-type",
      "x-amz-*"
    ],
    "exposeHeaders": [
      "ETag",
      "Content-Length",
      "Content-Type"
    ],
    "maxAgeSeconds": 3600
  }
]
```

> Never allow wildcard `"*"` origins with write operations in production.

---

## 6. Firebase Service Account Setup (Spark Compatible)

Because FutureZar stays on the **Firebase Spark Plan** (zero Cloud Functions), the Cloudflare Worker talks to Cloud Firestore via the official **Firestore REST API v1** using a Google Cloud Service Account OAuth2 JWT signed with Web Crypto (`crypto.subtle`):

1. Open [Firebase Console](https://console.firebase.google.com) -> Project `futurezar-b9ba2` -> **Project Settings** -> **Service Accounts**.
2. Click **Manage service account permissions** (Google Cloud IAM) and create a dedicated least-privilege service account:
   - Name: `futurezar-worker-firestore`
   - Role: **Cloud Datastore User** (`roles/datastore.user`) — allows Firestore document reads/writes without granting IAM admin, Auth admin, or billing privileges.
3. Generate a JSON key for `futurezar-worker-firestore`, minify to single-line JSON, upload it via `npx wrangler secret put FIREBASE_SERVICE_ACCOUNT`, and **delete the local `.json` file immediately** (never commit it to Git).

---

## 7. Firebase Auth Verification Approach

- Every protected Cloudflare Worker route (`/api/b2-presign`, `/api/b2-complete`, `/api/b2-playback/:id`, `/api/qc/:id/*`) requires `Authorization: Bearer <Firebase ID Token>`.
- `workers/futurezar-api/src/firebaseAuth.js` fetches Google's official JWKS keys (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`), caches per `Cache-Control: max-age`, and verifies the RS256 cryptographic signature, `aud === "futurezar-b9ba2"`, `iss`, `exp`, `iat`, and `sub` using Web Crypto (`crypto.subtle.verify`).
- The Worker **never trusts role claims from request bodies** — it verifies JWT custom claims (`role`) and queries authoritative `staff_profiles/{uid}` and `dataset_task_assignments/{id}` directly from Firestore.

---

## 8. Firestore Rules & Composite Indexes Deployment

Deploy the updated Phase 1–4 security rules and indexes manually after reviewing `firestore.rules` and `firestore.indexes.json`:

```powershell
cd e:\Websites\Clients\futurezar.in
npx firebase deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2
```

**New Phase 4 Collections Protected by Rules:**
- `dataset_qc_history`: Append-only QC audit log (Super Admin / `qc.review` staff create only; candidates read own only; update/delete permanently denied).
- `dataset_upload_sessions`: Server-only upload session tracking (`allow read, write: if false;` for all browser clients; accessed exclusively by Cloudflare Worker).
- `corporate_project_requests`: Tenant-isolated Spark-compatible client project briefs (`isCorporate()` + `clientUid == uid()` + `ownershipType == 'CLIENT_PROJECT'`).

---

## 9. Frontend API Base URL Configuration

Set ONLY the public Cloudflare Worker base URL in your build environment (`.env.production` — **never** any secret!):

```env
VITE_VIDEO_API_BASE_URL=https://api.futurezar.ai
```

Then build the production static bundle:

```powershell
cd e:\Websites\Clients\futurezar.in
npm run build
```

Verify that:
- `dist/index.html` and `dist/assets/*` were generated cleanly.
- `dist/.htaccess` was copied automatically from `public/.htaccess`.
- Zero `B2_APPLICATION_KEY`, `B2_KEY_ID`, or `FIREBASE_SERVICE_ACCOUNT` strings appear in `dist/`.

---

## 10. GoDaddy Shared Hosting Compatibility

1. Upload the **entire contents of `dist/`** (including the hidden `.htaccess` file) into your GoDaddy cPanel `public_html/` directory via cPanel File Manager or SFTP.
2. Confirm `public_html/.htaccess` is present and active:
   - Forces HTTPS (`301` redirect — mandatory for browser `navigator.mediaDevices.getUserMedia`).
   - Rewrites React Router client paths (`/candidate/tasks/:id/record`, `/super-admin/dashboard`, `/corporate/dashboard`, etc.) to `index.html`.
   - Sets `Permissions-Policy: camera=(self), microphone=(self), geolocation=()` so mobile & desktop browsers permit camera and microphone capture on `https://futurezar.ai`.
3. In Firebase Console -> **Authentication -> Settings -> Authorized Domains**, confirm `futurezar.ai` and `www.futurezar.ai` are authorized.

---

## 11. End-to-End Production Verification Checklist

1. **Worker Health:** Open `https://api.futurezar.ai/api/health` -> verify `ok: true`, `b2Configured: true`, `firebaseConfigured: true`, `configured: true`, and zero secrets in JSON.
2. **Candidate Recording & Direct Upload:**
   - Sign in as a test Candidate with an assigned `FUTUREZAR_OWNED_DATASET` task.
   - Open **My Recording Tasks** -> **Record Video** -> grant camera & mic -> record -> pause/resume -> stop -> preview playback -> click **Submit Recording**.
   - Confirm UI progresses through `Preparing Upload` -> `Uploading (0–100%)` -> `Verifying Upload` -> `Submission Completed • Pending QC`.
   - Confirm Network tab shows video bytes sent via `PUT` directly to `https://s3.<region>.backblazeb2.com/...` (NOT to Cloudflare Worker and NOT to Firestore).
   - Confirm object exists in private Backblaze B2 under `datasets/FUTUREZAR_OWNED_DATASET/{projectId}/{taskId}/{candidateUid}/{submissionId}.{ext}` and is NOT publicly downloadable without a signature.
3. **Super Admin Manual QC:**
   - Sign in as Super Admin -> **FUTUREZAR DATASETS** -> **Video QC Review**.
   - Open the submission -> verify video streams via short-lived signed `GET` URL (`X-Amz-Expires=300`).
   - Test **Request Revision** (verify mandatory reason check, candidate sees revision instructions & can re-record a versioned `rev2` clip) and **Approve** (verify assignment becomes `Completed`, `dataset_qc_history` logs immutable entry).
4. **Corporate Application Review & Spark Corporate Portal:**
   - Register a test Client -> Super Admin reviews under **Corporate Client Management** -> **Approve** -> Client verifies email & activates -> submits a Client Project Brief on `/corporate/dashboard` without Cloud Functions.
5. **Existing Client Workflow Preservation:**
   - Verify **Work Report Upload Center**, **22-Language Recording Instructions**, **Candidate Reports & Wallet**, and **Vendor/Staff Portals** remain unaffected.

---

## 12. Rollback Steps

- **Cloudflare Worker Rollback:**
  ```powershell
  cd e:\Websites\Clients\futurezar.in\workers\futurezar-api
  npx wrangler deployments list
  npx wrangler rollback <PREVIOUS_VERSION_ID>
  ```
- **GoDaddy Frontend Rollback:** Restore the previous `public_html/` backup zip in GoDaddy cPanel File Manager (always archive `public_html/` before uploading a new `dist/`).
- **Firestore Rules Rollback:** Open Firebase Console -> **Firestore Database -> Rules -> History**, select the previous ruleset version, and click **Restore**. (All Phase 4 collections are strictly additive; rolling back leaves existing Phase 1–3 data intact.)
