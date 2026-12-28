# FutureZar — Security Architecture

**Security Posture:** Zero-Trust, Deny-by-Default Firestore & Storage Rules, Short-Lived Signed Object Access, Cryptographic Webhook Verification, and Server-Side Secret Isolation.

---

## 1. Authentication & Session Security
- **Identity Provider:** Firebase Authentication (Email/Password) with mandatory email verification before accessing protected portals.
- **Strong Password Policy (Phase 4.2 — Universal across all account creation & reset flows):**
  - Minimum 8 characters, ≥ 1 uppercase (`A-Z`), ≥ 1 lowercase (`a-z`), ≥ 1 digit (`0-9`), ≥ 1 special character.
  - Existing accounts on `/login` use `validateLoginPassword` (non-empty) so legacy accounts are not locked out prior to voluntary password reset.
  - Passwords are NEVER persisted in Firestore, sessionStorage, localStorage, analytics, or Worker logs.
- **Server Token Verification:** Every authenticated Cloudflare Worker route verifies the Firebase Auth ID Token RS256 signature, issuer (`https://securetoken.google.com/futurezar-b9ba2`), audience (`futurezar-b9ba2`), and expiration (`exp`) using Google's live JWKS public keys via Web Crypto API.

---

## 2. Database & Storage Access Protection (IDOR & Escalation Prevention)
1. **Deny-by-Default Firestore Rules (`firestore.rules`):**
   - Terminal catch-all `match /{document=**} { allow read, write: if false; }`.
   - Every writable collection uses explicit field allowlists (`hasOnlyKeys` / `changedKeysOnly`) and protected-key guards (`hasNoProtectedKeys` / `protectedKeysUnchanged`).
   - Sensitive collections (`dataset_upload_sessions`, `marketplace_dataset_files`, `payment_webhook_events`, `career_otp_challenges`, `candidate_verification_state`, `verification_attempts`) are **Worker-write-only** (client writes = `false`).
2. **Anti-IDOR Guarantees:**
   - **Customer Dataset Downloads:** `/api/marketplace/download/:entitlementId/:fileId` verifies on the Worker:
     1. Authenticated Firebase ID token `uid` === `entitlement.customerUid`.
     2. `entitlement.status === 'ACTIVE'` and `now < entitlement.expiresAt`.
     3. `entitlement.downloadCount < entitlement.maxDownloads` (if capped).
     4. `fileId` is explicitly included in `entitlement.allowedFileIds` AND belongs to `entitlement.datasetId`.
     5. Linked `payment_orders/{orderId}.status === 'PAID_VERIFIED'`.
     Changing a URL, `entitlementId`, `datasetId`, or `fileId` returns HTTP `403` and logs a security event.
   - **Sample Previews vs. Full Datasets:** `marketplace_datasets` stores ONLY watermarked/low-res `sampleAssets` keys under `marketplace/samples/...`; full-resolution dataset keys live exclusively in Worker/Super-Admin-only `marketplace_dataset_files` under `marketplace/deliverables/...`.
   - **Career Resumes:** Stored in private B2 (`careers/resumes/...`); only Super Admin / authorized HR receive short-lived signed download URLs (`TTL <= 180s`).

---

## 3. Payment & Verification Security Controls

### 3.1 Payment Webhook Authority (Phase 2.7 & Phase 7.3)
- Client redirects / browser callbacks NEVER update `payment_orders.status` to `PAID_VERIFIED`, NEVER grant dataset entitlements, and NEVER unlock a PAN verification retry credit.
- Worker webhook endpoint `/api/payments/webhook`:
  1. Verifies gateway HMAC-SHA256 / Ed25519 signature using constant-time comparison against Cloudflare Worker secret (`PAYMENT_WEBHOOK_SECRET`).
  2. Checks idempotency doc `payment_webhook_events/{eventId}` (`exists: false` Firestore precondition) to block replay attacks.
  3. Verifies paid amount and currency match the authoritative `payment_orders/{orderId}` record (exact minor-unit match: e.g., `500` paise for ₹5 PAN retry, or exact quotation total).
  4. Atomically commits `payment_orders` (`PAID_VERIFIED`) + either `dataset_entitlements` (or fulfilment trigger) OR `candidate_verification_state.panPaidRetryCredits += 1` + `audit_logs`.

### 3.2 PAN & Bank Verification Abuse Prevention (Phase 7.3–7.5)
- **Strict Format Validation:** PAN regex `^[A-Z]{5}[0-9]{4}[A-Z]{1}$` + valid 4th-character entity code before any API call; IFSC `^[A-Z]{4}0[A-Z0-9]{6}$` + 9–18 digit account number.
- **Separate Attempt Counters (Max 5 Each):**
  - Stored strictly in server-controlled `candidate_verification_state/{uid}` (`panUsedAttempts` 0..5, `bankUsedAttempts` 0..5).
  - Enforced via Firestore optimistic concurrency (`_updateTime` precondition) on the Worker — cannot be bypassed by page refreshes, multiple tabs, new sessions, or direct API calls.
  - **Fairness Rule:** Provider network timeouts / HTTP 5xx / uncompleted calls record `outcome: 'PROVIDER_ERROR'`, `countedAgainstLimit: false`, and do **NOT** consume an attempt or ₹5 retry fee.
  - **Paid Retry Gate (PAN):** Attempt 1 is free (initial attempt). Attempts 2–5 require `panPaidRetryCredits >= 1` granted strictly by a server-verified ₹5 payment webhook (`orderType: 'PAN_VERIFICATION_RETRY'`).
  - **Hard Lockout at 5 Attempts:** Self-service verification is disabled server-side (`HTTP 429 / VERIFICATION_ATTEMPTS_EXHAUSTED`) and user is shown direct Finance escalation (`finance@thefuturezar.ai`).

### 3.3 Careers Email OTP Security (Phase 3.3)
- 6-digit cryptographically random OTP (`crypto.getRandomValues`), stored ONLY as `SHA-256(otp + serverPepper + challengeId)` in `career_otp_challenges` — plaintext OTP is never stored in Firestore.
- Strict 10-minute TTL, maximum 5 wrong guesses per challenge, and per-email / per-IP rate limiting (e.g., max 3 OTP sends per 15 minutes).
- Resume B2 upload slot and `career_applications` document creation are strictly gated behind a verified, single-use OTP token.

---

## 4. Secret Management & Data Protection
- **Cloudflare Worker Secrets ONLY (`wrangler secret put`):**
  - `B2_S3_ENDPOINT`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_KEY_ID`, `B2_APPLICATION_KEY`
  - `FIREBASE_SERVICE_ACCOUNT`
  - `EMAIL_PROVIDER_API_KEY`
  - `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`
  - `PAN_API_KEY`, `PAN_API_SECRET`, `BANK_API_KEY`, `BANK_API_SECRET`
  - `CALENDLY_API_TOKEN`, `CALENDLY_WEBHOOK_SIGNING_KEY`
  - `OTP_HASH_PEPPER`
- **NEVER in Frontend / Git / Firestore:** No `VITE_` secret variables, no plaintext API keys in `system_config`, no unmasked PAN/bank numbers in browser logs or error payloads. Admin UI displays only masked key indicators (e.g., `Configured (••••89ab)`) and runtime health checks.

---

## 5. Preserved Media & Recording Guardrails
- Minimum actual decoded recording duration: **60 seconds** (enforced client + Worker).
- Maximum video file size: centrally configurable via `system_config/video_upload_settings` (default **10 GB**, ceiling **10 TB** B2 limit), enforced consistently in browser, Worker, and Firestore rules.
- Private B2 bucket with zero public URLs; all playback/download links expire within 180–300 seconds.
