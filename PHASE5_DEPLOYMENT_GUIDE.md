# FutureZar — Phase 5 Deployment Notes (Dataset Library & Export)

Phase 5 extends the Phase 4 production stack (**GoDaddy Shared Hosting + Cloudflare Workers + Backblaze B2 Private Bucket + Firebase Spark**) without adding paid services, AWS, Vercel, or Firebase Blaze Cloud Functions.

Refer to `PHASE4_DEPLOYMENT_GUIDE.md` for initial account/bucket setup, then apply these Phase 5 additions:

## 1. Cloudflare Worker Additions (`workers/futurezar-api/`)

New routes added in `workers/futurezar-api/src/index.js`:
- `GET /api/b2-download/:submissionId` — Super Admin only; validates `qcStatus === 'APPROVED'`, ownership match, and valid private B2 object reference; returns short-lived signed `GET` attachment URL (`PRESIGN_DOWNLOAD_TTL_SECONDS`, default `180s`); logs audit entry to `platform_activity_logs` (zero signed URLs logged).
- `POST /api/b2-export-links` — Super Admin only; requires explicit single `ownershipType` (`CLIENT_PROJECT` or `FUTUREZAR_OWNED_DATASET`); validates each selected submission server-side; returns controlled list of individual short-lived signed download links + per-item failure reasons; logs audit entry to `platform_activity_logs`.

Deploy updated Worker:
```powershell
cd e:\Websites\Clients\futurezar.in\workers\futurezar-api
npx wrangler deploy
```

No new Cloudflare Worker secrets are required beyond the 6 Phase 4 secrets (`B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_KEY_ID`, `B2_APPLICATION_KEY`, `FIREBASE_SERVICE_ACCOUNT`).

## 2. Firestore Rules & Composite Indexes

Phase 5 adds 3 composite indexes on `dataset_video_submissions` for cursor-paginated Dataset Library queries (`qcStatus + createdAt`, `qcStatus + ownershipType + createdAt`, `qcStatus + ownershipType + projectId + createdAt`) and tightens `platform_activity_logs` so `DATASET_*` audit entries require `isAdminOrAbove()`.

Deploy manually:
```powershell
cd e:\Websites\Clients\futurezar.in
npx firebase deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2
```

## 3. Frontend Build & GoDaddy Upload

Confirm `VITE_VIDEO_API_BASE_URL` points to your deployed Cloudflare Worker origin, then build and upload `dist/` (including `.htaccess`) to GoDaddy `public_html/`:
```powershell
cd e:\Websites\Clients\futurezar.in
npm run build
```

## 4. Post-Deployment Verification Checklist (Phase 5)
1. Open Super Admin Dashboard -> **FUTUREZAR DATASETS** -> **Dataset Library**.
2. Confirm only **Approved** submissions appear by default and cursor pagination (`Next Page` / `Previous`) loads bounded pages cleanly.
3. Verify switching between **FutureZar Owned Dataset** and **Client Projects** preserves strict separation and prevents mixed-ownership selection/export.
4. Preview an approved video via short-lived signed playback URL (`GET /api/b2-playback/:id`).
5. Download an approved video via `GET /api/b2-download/:id` and confirm a non-secret `DATASET_VIDEO_DOWNLOAD` entry appears in `platform_activity_logs`.
6. Export selected approved records as **CSV** and **Excel XLSX** and verify zero signed URLs or credentials appear in exported files.
7. Request bulk video download links (`POST /api/b2-export-links`) and confirm individual short-lived signed links + per-item failure reporting work cleanly without in-browser ZIP memory overhead.
