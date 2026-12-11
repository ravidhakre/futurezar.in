# FutureZar — Production Deployment Checklist & Rollback Plan

**Project ID:** `futurezar-b9ba2`  
**Production Domain:** `futurezar.ai`  
**Static Hosting Target:** GoDaddy / Hostinger cPanel (`dist/`)

> **IMPORTANT:** Do NOT execute any step below until all external prerequisites are provisioned and explicitly approved by the owner.

## 1. Pre-Deployment Security & Infrastructure Prerequisites
1. **Google Cloud KMS (Bank Vault):**
   - Create KeyRing & symmetric CryptoKey in the configured Firebase region.
   - Grant `roles/cloudkms.cryptoKeyEncrypterDecrypter` **ONLY** to the Cloud Functions runtime service account.
   - Wire live `@google-cloud/kms` client transport in `kmsEnvelopeService.ts` and configure `BANK_KMS_ENABLED=true`, `BANK_KMS_KEY_RESOURCE_NAME`, `BANK_KMS_KEY_VERSION`.
   - Confirm zero legacy plaintext bank documents exist (migration guide in `BANK_UPI_SECURITY_ARCHITECTURE.md`).
2. **Firebase Secret Manager (OTP HMAC Pepper):**
   - Provision cryptographically random >= 32-byte secret: `firebase functions:secrets:set AGREEMENT_OTP_HMAC_PEPPER`.
3. **DNS & Transactional Email Provider:**
   - Complete `futurezar.ai` SPF, DKIM, and DMARC verification.
   - Configure transactional email provider credentials in Secret Manager (`AGREEMENT_EMAIL_API_KEY`, `AGREEMENT_EMAIL_FROM`, `AGREEMENT_EMAIL_PROVIDER_ENABLED=true`) and implement live HTTP/SMTP transport in `otpEmailProvider.ts`.
4. **Malware Scanning Engine (KYC):**
   - Deploy approved malware scanning service (e.g., Cloud Run ClamAV / Google Cloud Malware Scanning) writing verified `CLEAN` / `QUARANTINED` verdicts to `kyc_document_metadata`. Production KYC approval fails closed until `CLEAN`.
5. **Firebase App Check:**
   - Register reCAPTCHA Enterprise / Play Integrity / DeviceCheck in Firebase Console and set `FIREBASE_ENFORCE_APP_CHECK=true`.
6. **Super Admin One-Time Bootstrap:**
   - Execute the documented offline Admin SDK bootstrap script using a verified owner UID (zero public Super Admin registration, zero hardcoded credentials).
7. **Legal & Compliance Review:**
   - Counsel review of Email OTP consent vs statutory Aadhaar eSign/DSC and Privacy/Terms/Data Protection pages.

## 2. Ordered Deployment Steps (Only After Owner Approval)
1. Deploy Firestore indexes first: `firebase deploy --only firestore:indexes --project futurezar-b9ba2`.
2. Deploy Firestore & Storage Security Rules: `firebase deploy --only firestore:rules,storage --project futurezar-b9ba2`.
3. Deploy Cloud Functions v2: `firebase deploy --only functions --project futurezar-b9ba2`.
4. Build static frontend (`VITE_USE_FIREBASE_EMULATORS=false`, `npm run build`) and upload `dist/` + SPA `.htaccess` fallback to GoDaddy/Hostinger cPanel `public_html/`.
5. Smoke-test authorized domains (`futurezar.ai`), App Check, login/email verification, and read-only dashboards with a single synthetic QA account.

## 3. Rollback Plan
- **Frontend (cPanel):** Retain previous timestamped `public_html_backup_<date>.zip` on cPanel; restore static files within 60 seconds.
- **Firestore / Storage Rules:** Revert via Firebase Console Rules History (one-click rollback to prior verified ruleset — default-deny fallback if emergency lock is needed).
- **Cloud Functions:** Re-deploy prior tagged release or disable affected endpoint via Cloud Run traffic routing without mutating Firestore ledger collections.
- **Secret Rotation Emergency:** Rotate `AGREEMENT_OTP_HMAC_PEPPER` immediately in Secret Manager without `PREVIOUS` pepper to invalidate all in-flight 5-minute OTP challenges safely.
