# FutureZar — System Architecture

**Project:** FutureZar AI Workforce & Data Marketplace Platform  
**Firebase Project:** `futurezar-b9ba2`  
**Architecture Baseline:** React 18 SPA + Cloudflare Workers API + Firebase Auth + Cloud Firestore (Spark-compatible) + Private Backblaze B2 Object Storage.

---

## 1. High-Level Topology

```mermaid
flowchart LR
  subgraph Clients["Browser Clients (Desktop & Mobile)"]
    PUB["Public Website & Pricing & Careers"]
    CAND["Contributor Portal & Full-Screen Recorder"]
    CLI["Client / Customer Marketplace Portal"]
    VEND["Vendor / Partner Portal"]
    STAFF["HR / QC / TL / Employee Portals"]
    ADMIN["Super Admin Command Center"]
  end

  subgraph FrontendHost["Static SPA Hosting"]
    VERCEL["Vercel Staging (futurezarin.vercel.app)"]
    GODADDY["GoDaddy Production (futurezar.ai)"]
  end

  subgraph AuthDB["Firebase Spark Platform (futurezar-b9ba2)"]
    FAUTH["Firebase Authentication (Email/Password + Custom Claims)"]
    FS["Cloud Firestore (Strict Deny-by-Default Rules)"]
  end

  subgraph WorkerAPI["Cloudflare Workers (futurezar-api)"]
    AUTHMW["Web Crypto RS256 Firebase JWT Verifier"]
    B2SIG["Backblaze B2 AWS4-HMAC-SHA256 Signer"]
    FSREST["Firestore REST Service-Account Client"]
    EMAILGW["Transactional Email Dispatcher (Phase 6)"]
    PAYGW["Payment Gateway + Webhook Verifier (Phase 2/7)"]
    VERIFGW["PAN & Bank Verification Gateway (Phase 7)"]
    OTPGW["Careers Email OTP Service (Phase 3)"]
    CALGW["Calendly Webhook & Booking Sync (Phase 2)"]
    TRANSGW["Task Translation & Cache Service"]
  end

  subgraph Storage["Private Object Storage"]
    B2["Private Backblaze B2 Bucket (futurezar-private-datasets)"]
  end

  subgraph External["External API Providers (Server-Side Secrets Only)"]
    EMAILPROV["Transactional Email Provider (SPF/DKIM/DMARC)"]
    PAYPROV["Payment Gateway (Razorpay / Cashfree / Stripe)"]
    KYCPROV["PAN & Bank Verification APIs"]
    CALPROV["Calendly API"]
    TRANSPROV["Translation API (Google / Azure / Custom)"]
  end

  Clients --> FrontendHost
  Clients <--> FAUTH
  Clients <--> FS
  Clients <--> WorkerAPI
  CAND -- "Direct Presigned PUT / Multipart (No Binary Proxy)" --> B2
  CLI -- "Short-Lived Signed GET (Entitled Files Only)" --> B2
  ADMIN -- "Short-Lived Signed Preview / Export" --> B2
  WorkerAPI --> FSREST --> FS
  WorkerAPI --> B2SIG
  B2SIG -. "Presigned URLs + 1-Byte Range Verification" .-> B2
  EMAILGW --> EMAILPROV
  PAYGW <--> PAYPROV
  VERIFGW --> KYCPROV
  CALGW <--> CALPROV
  TRANSGW --> TRANSPROV
```

---

## 2. Core Architectural Principles (Non-Negotiable)

1. **Zero Video / Large Binary Proxying:** Raw dataset videos, demo clips, downloadable customer datasets, and career resumes are uploaded/downloaded directly between browser and private Backblaze B2 via short-lived presigned URLs issued by Cloudflare Workers. Binaries never transit Firestore, Vercel, or Worker request bodies.
2. **Firebase Spark Compatibility:** All privileged server-side workflows (B2 signing, QC decisions, upload verification, payment webhooks, email dispatch, OTP verification, PAN/Bank API calls, dataset entitlement downloads) run inside **Cloudflare Workers** (`workers/futurezar-api/`) using a Google Service Account over Firestore REST API — avoiding Firebase Blaze Cloud Functions lock-in.
3. **Strict Client vs. FutureZar Dataset Separation:** `CLIENT_PROJECT` and `FUTUREZAR_OWNED_DATASET` remain separated across Firestore collections, B2 key prefixes (`datasets/CLIENT_PROJECT/...`, `datasets/FUTUREZAR_OWNED_DATASET/...`, `marketplace/samples/...`, `marketplace/deliverables/...`, `careers/resumes/...`), QC queues, and exports.
4. **Server-Side Financial & Entitlement Authority:**
   - No client-side browser redirect can mark an order paid, unlock a dataset, grant a PAN verification retry, or credit a wallet.
   - All payment confirmations flow through cryptographically signed server-side webhooks in Cloudflare Workers.
5. **Preserve Established Media Validation Rules:**
   - Minimum actual decoded video duration: **60 seconds** (`MIN_RECORDING_DURATION_SECONDS = 60`).
   - Configurable maximum upload size: **10 GB default** (`system_config/video_upload_settings`, up to 10 TB Backblaze B2 ceiling), enforced consistently in browser, Worker, and Firestore rules.
   - No artificial minimum file-size floor; empty `0 B` files are always rejected.

---

## 3. Frontend Application Architecture (`src/`)

| Layer | Responsibility | Key Paths |
|---|---|---|
| **Routing & Lazy Loading** | Route-level `React.lazy` splitting across Website, Auth, Candidate, Client, Vendor, Staff, and Super Admin portals | `src/routes/AppRoutes.jsx` |
| **Auth & Role Guards** | Firebase Auth session + Custom Claims + Spark `staff_profiles`/`approved_vendors`/`approved_corporate_clients` resolution | `src/context/AuthContext.jsx`, `src/lib/roleRouting.js`, `src/components/auth/` |
| **Global i18n Provider** | Root-mounted language state, 39-language registry, country suggestions, RTL direction, lazy locale chunks | `src/context/CandidateLanguageContext.jsx`, `src/i18n/` |
| **Service Layer** | Domain-scoped Firestore & Worker API adapters (zero raw Firebase queries in presentational components) | `src/services/*.js` |
| **Design System** | FutureZar Sky Blue (`#159BD7`), Deep Navy (`#16324F`), Action Orange (`#FF8A35`), Frosted Glass surfaces, mobile-first Tailwind | `src/index.css`, `src/components/common/` |

---

## 4. Storage Object Key Architecture (Private Backblaze B2)

All objects reside inside the **private** Backblaze B2 bucket with **zero public read access**:

| Purpose | B2 Key Pattern | Access Policy |
|---|---|---|
| **FutureZar Dataset Clips** | `datasets/FUTUREZAR_OWNED_DATASET/{projectId}/{taskId}/{candidateUid}/{submissionId}.{ext}` | Candidate upload via presigned PUT/multipart; Admin/QC playback via short-lived signed GET |
| **Client Project Clips** | `datasets/CLIENT_PROJECT/{projectId}/{taskId}/{candidateUid}/{submissionId}.{ext}` | Candidate upload via presigned PUT/multipart; Admin/QC playback via short-lived signed GET |
| **Marketplace Sample Demos (Phase 2)** | `marketplace/samples/{datasetId}/{assetId}.{ext}` | Watermarked / low-res demo assets ONLY; signed GET issued only to verified authenticated Customers/Admins |
| **Marketplace Deliverable Packages (Phase 2)** | `marketplace/deliverables/{datasetId}/{version}/{fileId}.{ext}` | Signed GET (TTL ≤ 180s) issued ONLY after verifying active `dataset_entitlements` record matching `callerUid`, expiry, and download count |
| **Career Applicant Resumes (Phase 3)** | `careers/resumes/{jobId}/{applicationId}/{sanitizedName}.pdf` | Presigned PUT after server-verified email OTP; signed GET restricted strictly to Super Admin / HR recruitment staff |

---

## 5. Deployment & Environment Architecture

- **Frontend Staging:** Vercel (`futurezarin.vercel.app`) with `VITE_VIDEO_API_BASE_URL=https://futurezar-api.vivekpratapsingh250.workers.dev`.
- **Frontend Production:** GoDaddy Shared Hosting static build (`dist/` + `.htaccess` SPA fallback) on `https://futurezar.ai` / `https://www.futurezar.ai`.
- **Backend API:** Cloudflare Workers (`workers/futurezar-api/`, `wrangler.toml`), CORS allowlist restricting browser calls to authorized origins.
- **Database & Rules:** Firebase Project `futurezar-b9ba2` (`firestore.rules`, `firestore.indexes.json`).
