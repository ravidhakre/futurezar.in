# FutureZar — Phase 6 Backblaze B2 Private Storage Configuration Guide

This guide configures Backblaze B2 as a **private, S3-compatible object store** for FutureZar video datasets (`CLIENT_PROJECT` and `FUTUREZAR_OWNED_DATASET`) accessed strictly through short-lived SigV4 presigned URLs issued by Cloudflare Workers (`workers/futurezar-api/`).

> **STRICT SECURITY RULE:** The bucket MUST remain **Private**. NEVER make the bucket public, NEVER issue permanent public URLs, and NEVER put `B2_KEY_ID` or `B2_APPLICATION_KEY` into frontend `.env` or `VITE_*` variables.

---

## 1. Create a Private Backblaze B2 Bucket

1. Sign in to the Backblaze B2 Console -> **Buckets** -> **Create a Bucket**.
2. Configure:
   - **Bucket Unique Name:** e.g., `futurezar-datasets-private` *(record this exact value for `B2_BUCKET_NAME`)*
   - **Files in Bucket are:** **Private**
   - **Default Encryption:** **Enable** (SSE-B2 Server-Side Encryption)
   - **Object Lock:** Disabled (unless regulatory WORM lock is explicitly required)
3. After creation, inspect the bucket summary card and note the **S3-Compatible Endpoint**:
   - Example: `s3.us-west-004.backblazeb2.com`
   - `B2_S3_ENDPOINT` = `https://s3.us-west-004.backblazeb2.com` *(must include `https://`, no trailing slash)*
   - `B2_REGION` = `us-west-004` *(must exactly match the region segment in `B2_S3_ENDPOINT` so SigV4 signatures validate!)*

---

## 2. Create a Least-Privilege Application Key (`datasets/` Prefix Scoped)

1. In Backblaze B2 Console -> **Application Keys** -> **Add a New Application Key**.
2. Configure strict least-privilege permissions:
   - **Name of Key:** `futurezar-worker-dataset-signer`
   - **Allow access to Bucket(s):** Select **ONLY** your private bucket (e.g., `futurezar-datasets-private`)
   - **Type of Access:** **Read and Write**
     - Required for: presigned `PUT` (candidate upload), server-side `HEAD` (`/api/b2-complete` verification), presigned `GET` (playback & attachment download).
   - **Allow List All Bucket Names:** Unchecked *(not needed)*
   - **File name prefix:** `datasets/` *(strictly confines the key to `datasets/{ownershipType}/{projectId}/{taskId}/{candidateUid}/{submissionId}.{ext}`)*
   - **Duration:** Leave blank or rotate periodically per security policy.
3. Click **Create New Key** and copy immediately (shown once):
   - `keyID` -> store as Cloudflare Worker secret `B2_KEY_ID`
   - `applicationKey` -> store as Cloudflare Worker secret `B2_APPLICATION_KEY`

---

## 3. Configure S3-Compatible CORS for Production & Staging Origins

Browser direct uploads (single `PUT` and multipart part `PUT`) and video playback/download (`GET`, `HEAD`) require an explicit S3-compatible CORS rule on the private bucket.

### Exact CORS Policy JSON

```json
[
  {
    "corsRuleName": "futurezar-video-s3-cors",
    "allowedOrigins": [
      "https://futurezar.ai",
      "https://futurezarin.vercel.app"
    ],
    "allowedOperations": [
      "s3_put",
      "s3_get",
      "s3_head"
    ],
    "allowedHeaders": [
      "*"
    ],
    "exposeHeaders": [
      "ETag",
      "Content-Length",
      "Content-Type",
      "Content-Range",
      "Accept-Ranges"
    ],
    "maxAgeSeconds": 3600
  }
]
```

> **Critical Multipart & Browser CORS Requirements:**
> - **Allowed Origins:** Include `https://futurezar.ai` (canonical production origin) and `https://futurezarin.vercel.app` (staging/testing origin). Remove `https://futurezarin.vercel.app` once testing is complete and traffic runs solely on `https://futurezar.ai`. *(Also add `https://www.futurezar.ai` only if not 301-redirecting `www` to apex.)*
> - **Multipart `s3_put` & Request Headers:** Direct browser part `PUT` uploads require `s3_put` and appropriate `allowedHeaders` (`["*"]` or an explicit allowlist covering `content-type`, `range`, `if-modified-since`, `if-none-match`, `x-amz-date`, `x-amz-content-sha256`).
> - **`ETag` Header Exposure (Mandatory for Multipart Completion):** Browser JavaScript (`xhr.getResponseHeader('ETag')`, matched case-insensitively per the HTTP/Fetch spec as `ETag` / `etag`) **must** be permitted to read the response `ETag` header on every uploaded part. Without `ETag` in `exposeHeaders`, browser multipart uploads will fail with `MISSING_PART_ETAG`.
> - **`Range` / `Content-Range` / `Accept-Ranges`:** Enables HTML5 `<video>` seeking/scrubbing during Super Admin QC and Dataset Library preview playback.
> - Do **NOT** use `"*"` in `allowedOrigins` for `s3_put`.

### Applying CORS via Backblaze B2 CLI `[MANUAL APPROVAL REQUIRED]`

```powershell
# Authenticate B2 CLI with an account key that has writeBucketRevisions permission
b2 account authorize

# Apply the CORS JSON file saved locally (e.g. b2-cors.json)
b2 bucket update --cors-rules "$(Get-Content -Raw b2-cors.json)" futurezar-datasets-private allPrivate
```

*(Alternatively, configure the S3 CORS rule directly in the Backblaze B2 Web Console -> Bucket Settings -> CORS Rules -> **Share everything in this bucket with this one origin** / Custom S3 CORS JSON.)*

---

## 4. Object Key Layout & Lifecycle Verification

Every object key is generated exclusively server-side by `workers/futurezar-api/src/b2Signer.js` (frontend-supplied object keys are ignored during `/api/b2-presign` and strictly checked against the upload session during `/api/b2-complete`):

```text
datasets/FUTUREZAR_OWNED_DATASET/{projectId}/{taskId}/{candidateUid}/{taskId}_{candidateUid}.mp4
datasets/FUTUREZAR_OWNED_DATASET/{projectId}/{taskId}/{candidateUid}/{taskId}_{candidateUid}_rev2_{ts}.mp4
datasets/CLIENT_PROJECT/{projectId}/{taskId}/{candidateUid}/{taskId}_{candidateUid}.webm
```

| Operation | Signing Method (`b2Signer.js`) | Default TTL | Server Enforcement |
|---|---|---|---|
| **Candidate Upload (Single PUT <= 5 MB)** | SigV4 Presigned `PUT` (`content-type;host`) | `900s` (15 min) | Verified candidate, verified email, owns assignment, active project & task, valid MIME, `>= 1 min` duration & `1 B .. active Admin limit` (10 GB default, configurable up to 10 TB), no duplicate unless `Revision Requested` |
| **Candidate Upload (Multipart > 5 MB up to active Admin limit)** | Worker `POST /api/b2-multipart/init` (`?uploads`) + Presigned `PUT` parts (`?partNumber=N&uploadId=...`, 10 MiB default parts, auto-scaled for 10,000-part limit) + Worker `POST /api/b2-multipart/complete` + `POST /api/b2-multipart/abort` | `900s` per part URL / `14400s` (4 hr) session | Same strict auth, ownership, task duration (`>= 1 min`) & authoritative Firestore `system_config/video_upload_settings` capacity checks (10 GB default, up to 10 TB B2 ceiling); zero arbitrary minimum bitrate/size floor; per-part retry & resumable ETag tracking; Worker assembles B2 object then runs Presigned `HEAD` before atomic Firestore commit |
| **Completion Check** | SigV4 Presigned `HEAD` (Worker -> B2, with `cf: { cacheTtl: 0, cacheEverything: false }` + 1-byte `Range` diagnostic `GET` on HTTP 403) | Immediate | Session `PENDING` & non-expired (`410` if expired), candidate owns session, object exists (`200`), size matches session (`1 B .. active Admin limit`), strict video `Content-Type` match |
| **Video Playback** | SigV4 Presigned `GET` | `300s` (5 min) | Owner candidate OR Super Admin OR active `qc.review` staff; logs non-secret `DATASET_VIDEO_PREVIEW` audit entry |
| **Approved Download** | SigV4 Presigned `GET` + `response-content-disposition: attachment` | `180s` (3 min) | Super Admin ONLY, `qcStatus === 'APPROVED'`, ownership verified, valid `datasets/...` key; logs non-secret `DATASET_VIDEO_DOWNLOAD` |
| **Bulk Export Links** | SigV4 Presigned `GET` + `response-content-disposition: attachment` (per item, max 50) | `180s` (3 min) | Super Admin ONLY, explicit single `ownershipType`, `qcStatus === 'APPROVED'` per item; logs `DATASET_BULK_VIDEO_EXPORT` |

---

## 5. Abandoned Multipart Upload Lifecycle Cleanup Strategy (Native Backblaze B2 Rule)

In addition to the Worker's explicit `POST /api/b2-multipart/abort` endpoint (called when candidates cancel/discard an unfinished upload, replace an older saved session, or clean up after a browser refresh), configure a **native Backblaze B2 Bucket Lifecycle Rule** so orphaned multipart parts left behind by sudden tab closure or device power-off are automatically canceled after 7 days without incurring indefinite storage costs.

### Verified Object-Key Prefix Scope
- Confirmed in `workers/futurezar-api/src/b2Signer.js` (`buildSafeB2ObjectKey`): **100% of single PUT and multipart upload object keys** are server-generated under the prefix `datasets/` (`datasets/{ownershipType}/{projectId}/{taskId}/{candidateUid}/{assignmentId}_rev{N}_{nonce}.{ext}`).
- Therefore, `"fileNamePrefix": "datasets/"` accurately matches every FutureZar multipart upload without touching unrelated objects.

### Exact Native Backblaze B2 Lifecycle JSON (Cancels Unfinished Multipart Uploads ONLY)

```json
[
  {
    "fileNamePrefix": "datasets/",
    "daysFromHidingToDeleting": null,
    "daysFromUploadingToHiding": null,
    "daysFromStartingToCancelingUnfinishedLargeFiles": 7
  }
]
```

> **Safety Guarantee:** Both `daysFromUploadingToHiding` and `daysFromHidingToDeleting` are explicitly `null`. This rule **ONLY** cancels unfinished multipart uploads older than 7 days (`daysFromStartingToCancelingUnfinishedLargeFiles: 7`); it **never** hides or deletes completed dataset videos.

### Manual Command to Apply via Backblaze B2 CLI `[MANUAL APPROVAL REQUIRED — DO NOT AUTO-RUN]`

```powershell
# Authenticate B2 CLI with an account key that has writeBucketRevisions permission
b2 account authorize

# Apply native lifecycle rule (zero AWS CLI tools required)
b2 bucket update --lifecycle-rules '[{"fileNamePrefix":"datasets/","daysFromHidingToDeleting":null,"daysFromUploadingToHiding":null,"daysFromStartingToCancelingUnfinishedLargeFiles":7}]' <B2_BUCKET_NAME> allPrivate
```

> **Note:** `exposeHeaders: ["ETag"]` in the B2 CORS rule (Section 3) is **mandatory** for multipart uploads because browser JavaScript reads each part's `ETag` response header (case-insensitively) and sends it to `POST /api/b2-multipart/complete`.

---

## 6. Verify Bucket Privacy Before Go-Live

After uploading a single test video in Phase 6 Step 6:
1. Copy the unsigned S3 URL (`https://<B2_S3_ENDPOINT>/<B2_BUCKET_NAME>/<storageObjectKey>`) and open it in an incognito browser tab.
2. Confirm Backblaze B2 returns **HTTP 403 Access Denied** (proving the bucket is strictly private and unsigned access is blocked).
3. Confirm playback works ONLY via the short-lived signed URL from `GET /api/b2-playback/:submissionId` and expires automatically after 300 seconds.
