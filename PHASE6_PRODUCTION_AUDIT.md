# FutureZar — Phase 6 Production Architecture Audit

**Project:** FutureZar (`futurezar.ai`)  
**Workspace:** `e:\Websites\Clients\futurezar.in`  
**Firebase Project ID:** `futurezar-b9ba2` (Spark Plan)  
**Target Production Stack:** React + Vite (GoDaddy Shared Hosting) + Cloudflare Workers (`workers/futurezar-api/`) + Firebase Auth & Firestore (Spark) + Backblaze B2 Private Bucket (S3-Compatible API)

---

## 1. Verified Components (Code & Architecture Inspection)

| # | Component | File(s) Inspected | Verification Status | Findings |
|---|---|---|---|---|
| 1 | **Cloudflare Worker Entry Point** | `workers/futurezar-api/wrangler.toml`, `workers/futurezar-api/src/index.js` | **Code Verified** | `main = "src/index.js"` matches real entry file; zero runtime npm dependencies (pure Web Standard APIs); sanitized top-level error handler prevents secret/stack leakage; production `[vars]` CORS locked strictly to `https://futurezar.ai,https://www.futurezar.ai` (localhost isolated to `[env.dev.vars]`). |
| 2 | **Worker Route Registration (All 9 Routes)** | `workers/futurezar-api/src/index.js` | **Code Verified / Mock Tested** | All 9 routes registered and tested: `GET /api/health`, `POST /api/b2-presign`, `POST /api/b2-complete`, `GET /api/b2-playback/:submissionId`, `GET /api/b2-download/:submissionId`, `POST /api/b2-export-links`, `POST /api/qc/:submissionId/approve`, `POST /api/qc/:submissionId/reject`, `POST /api/qc/:submissionId/request-revision`. |
| 3 | **Firebase RS256 Token Verification** | `workers/futurezar-api/src/firebaseAuth.js` | **Code Verified / Mock Tested** | Verifies RS256 signature via `crypto.subtle` against Google JWKS (`securetoken@system.gserviceaccount.com`), checks `aud === "futurezar-b9ba2"`, `iss`, `exp`, `iat`, `sub`, and enforces `emailVerified === true` on all protected routes. |
| 4 | **Firestore REST v1 Integration (Spark)** | `workers/futurezar-api/src/firestoreRest.js` | **Code Verified / Mock Tested** | Signs Google Service Account RS256 OAuth2 JWT via `crypto.subtle`, caches access token with 60s expiry buffer, executes atomic `:commit` writes. Zero Firebase Blaze Cloud Functions required. |
| 5 | **Backblaze B2 SigV4 Signing** | `workers/futurezar-api/src/b2Signer.js` | **Code Verified / Mock Tested** | Pure Web Crypto HMAC-SHA256 / SHA-256 S3 SigV4 signer (zero AWS SDK, zero AWS infrastructure). Signs `PUT` (content-type locked), `GET` (playback), `GET` with `response-content-disposition` (attachment download), and server-side `HEAD` verification. |
| 6 | **Presigned Upload Flow** | `workers/futurezar-api/src/index.js`, `src/services/videoStorageAdapter.js`, `src/services/videoSubmissionService.js` | **Code Verified / Mock Tested** | Server validates auth, email verification, candidate role, assignment ownership, active project/task, `ownershipType`, MIME type (`mp4`/`webm`/`quicktime`), 500 MB cap, and duplicate/revision rules; generates server-controlled key `datasets/{ownershipType}/{projectId}/{taskId}/{candidateUid}/{submissionFileId}.{ext}`; browser streams `Blob` directly to B2 via XHR `PUT`. |
| 7 | **Upload Completion Verification** | `workers/futurezar-api/src/index.js` (`/api/b2-complete`) | **Code Verified / Mock Tested** | Rejects expired sessions (`410 UPLOAD_SESSION_EXPIRED`), completed/replayed sessions (`409 DUPLICATE_COMPLETION`), cross-user session hijack (`403`), and key mismatches (`400`); runs B2 S3 `HEAD` check verifying existence, byte size, and content type before atomic Firestore commit. |
| 8 | **Signed Playback Flow** | `workers/futurezar-api/src/index.js` (`/api/b2-playback/:id`), `VideoQcReviewPanel.jsx`, `DatasetLibraryPanel.jsx`, `CandidateTaskRecorderPage.jsx` | **Code Verified / Mock Tested** | Short-lived (`300s`) signed `GET` URLs; owner candidate, Super Admin, and active `qc.review` staff only; `<video onError>` recovers gracefully on expired links with one-click link refresh. |
| 9 | **Secure Download Endpoint** | `workers/futurezar-api/src/index.js` (`/api/b2-download/:id`) | **Code Verified / Mock Tested** | Super Admin check runs **first** (prevents submission ID enumeration); enforces `qcStatus === 'APPROVED'`, ownership match, and valid `datasets/...` key; returns `180s` attachment signed URL; writes non-secret audit log to `platform_activity_logs`. |
| 10 | **Bulk Export Endpoint** | `workers/futurezar-api/src/index.js` (`/api/b2-export-links`) | **Code Verified / Mock Tested** | Super Admin only; requires explicit single `ownershipType` (`CLIENT_PROJECT` or `FUTUREZAR_OWNED_DATASET`); max 50 items/batch; validates every submission individually and returns controlled short-lived links + per-item failure list; never creates browser ZIP or proxies video binaries. |
| 11 | **QC Approve / Reject / Revision Endpoints** | `workers/futurezar-api/src/index.js`, `src/services/videoQcService.js`, `src/pages/superadmin/VideoQcReviewPanel.jsx` | **Code Verified / Mock Tested** | Server-side Super Admin / `qc.review` authorization; mandatory reason (>= 5 chars) for Reject & Request Revision; atomic update of submission + assignment + immutable `dataset_qc_history`. |
| 12 | **Phase 5 Dataset Library & Export** | `src/services/datasetLibraryService.js`, `src/pages/superadmin/DatasetLibraryPanel.jsx` | **Code Verified / Emulator & Mock Tested** | Lazy-loaded, cursor-paginated (`startAfter`, `limit`), default `APPROVED` only, strict ownership separation (legacy records without `ownershipType` default to `CLIENT_PROJECT`), sanitized CSV & real Excel XLSX exports excluding signed URLs & secrets. |
| 13 | **GoDaddy Shared Hosting Config** | `public/.htaccess`, `.env.example`, `dist/.htaccess` | **Code Verified** | `.htaccess` enforces HTTPS (`301`), Apache SPA rewrite fallback (`index.html`), and `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`. `.env.example` documents public `VITE_*` variables only. |

---

## 2. Missing Configuration (Pending Manual Provisioning)

| Item | Target System | Current State |
|---|---|---|
| Private Backblaze B2 Bucket (`futurezar-datasets-private` or chosen name) | Backblaze B2 | **Not Yet Provisioned** |
| Backblaze B2 S3 CORS Rule (`https://futurezar.ai`, `s3_put`, `s3_get`, `s3_head`) | Backblaze B2 | **Not Yet Configured** |
| Backblaze B2 Application Key (`datasets/` prefix, Read & Write, bucket-scoped) | Backblaze B2 | **Not Yet Created** |
| Least-Privilege Firebase Service Account (`Cloud Datastore User`) JSON Key | Google Cloud / Firebase (`futurezar-b9ba2`) | **Not Yet Provisioned** |
| 6 Encrypted Cloudflare Worker Secrets (`B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_KEY_ID`, `B2_APPLICATION_KEY`, `FIREBASE_SERVICE_ACCOUNT`) | Cloudflare Workers | **Not Yet Configured** |
| Cloudflare Worker Production Deployment (`workers/futurezar-api/`) | Cloudflare Workers | **Not Yet Deployed** |
| Production Firestore Rules & Composite Indexes (`firestore.rules`, `firestore.indexes.json`) | Firebase (`futurezar-b9ba2`) | **Verified on Emulator Only — Not Yet Deployed** |
| `VITE_VIDEO_API_BASE_URL=https://<actual-worker-domain>` in `.env.production` + GoDaddy `public_html/` Upload | GoDaddy Shared Hosting | **Not Yet Configured / Uploaded** |

---

## 3. Security Audit & Risk Review

### Hardened in Phase 6
- **Production CORS Tightening:** Removed `http://localhost:5173` and `http://127.0.0.1:5173` from production `[vars]` in `workers/futurezar-api/wrangler.toml` (moved to `[env.dev.vars]`).
- **Sanitized Worker Error Boundary:** Added top-level `try/catch` in `workers/futurezar-api/src/index.js` so unhandled runtime exceptions return generic JSON `500 INTERNAL_ERROR` without exposing stack traces, credentials, or tokens.
- **Expired Playback Recovery:** Added `<video onError>` recovery handlers across `VideoQcReviewPanel.jsx`, `DatasetLibraryPanel.jsx`, and `CandidateTaskRecorderPage.jsx`.
- **Bundle Secret Scan:** Verified zero private keys, zero B2 credentials, zero service account secrets, and zero Vercel video API references exist in `dist/assets/*.js`.

### Residual Risks & Architectural Notes to Track
1. **Legacy Vendor Email Endpoint (`api/vendor-email.js`):** Existing Phase 0/1 vendor approval email delivery uses `api/vendor-email.js` (designed for Vercel Serverless). On GoDaddy Shared Hosting without Vercel, `vendorApplicationService.js` fails closed cleanly (`PROVIDER_NOT_CONFIGURED`) without breaking vendor approval or portal access; optional future migration of `/api/vendor-email` into `workers/futurezar-api/` is recommended if automated vendor emails are desired from GoDaddy.
2. **Emulator Strings in `src/lib/firebase.js`:** `127.0.0.1` emulator host strings are strictly gated behind `import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true'` and dead-code eliminated in production builds.
3. **Firebase Storage / Cloud Functions Legacy Files (`functions/`, `storage.rules`):** Remain untouched in the repository per Spark preservation rules and are **not** required or deployed for Phases 1–6.

---

## 4. Deployment Blockers & Required Manual Actions

Live end-to-end verification against Backblaze B2, Cloudflare Workers, and GoDaddy Shared Hosting is currently **BLOCKED** pending the manual configuration steps documented in:
- `PHASE6_B2_CONFIGURATION_GUIDE.md`
- `PHASE6_PRODUCTION_DEPLOYMENT_CHECKLIST.md`

No automated deployment, DNS modification, live Firestore rules change, or Git commit/push has been executed.
