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

### 3.4 Centralized Email Gateway Security Controls (Stage 2 / Phase 6 — Implemented Locally)
- **Zero Frontend Email Secrets:** React never calls SMTP or provider APIs directly; all sends traverse `workers/futurezar-api/` using Cloudflare Worker secrets (`EMAIL_PROVIDER`, `EMAIL_API_KEY` / `RESEND_API_KEY`).
- **Recipient & Sender Anti-Injection:** `validateRecipientEmail()` enforces a single RFC-safe recipient and rejects commas, semicolons, quotes, angle brackets, and CRLF (`\r\n`) header smuggling. Sender identity is locked server-side to the template's authoritative alias (`no-reply` / `contact` / `finance` on `thefuturezar.ai`).
- **Role-Based Template Authorization:**
  - `email_verification`, `password_reset`, and `meeting_*`: strictly `admin` / `super_admin` or trusted internal Worker workflows (prevents phishing URL injection).
  - `finance_notification`: strictly `finance_executive` (active `staff_profiles` or claim), `admin`, or `super_admin`.
  - `*_registration_confirmation`: caller's own verified/registered email address ONLY (or `admin` / `super_admin`).
  - `POST /api/email/contact-inquiry`: public honeypot-protected route with **hard-locked recipients** (`contact@thefuturezar.ai` for admin alert + validated inquirer email for acknowledgement) and strict per-IP (`5/15m`) & per-email (`3/15m`) rate limits.
- **Template & Log Redaction:** All dynamic variables are HTML-escaped; action URLs (`verificationUrl`, `resetUrl`, `joinUrl`, etc.) require `https://` (`javascript:` / `data:` rejected); `email_dispatch_logs` stores masked recipients (`aa***@domain.com`) and scrubs Bearer tokens, API keys (`re_*`, `xkeysib-*`), OTPs, passwords, PAN/bank values, and `oobCode` query strings.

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

---

## 6. Stage 3 — Careers OTP & Private B2 Resume Security Controls
- **Server-Side Email OTP (`career_application_otps`):**
  - 6-digit unbiased CSPRNG code (`crypto.getRandomValues` rejection sampling) generated strictly on Cloudflare Worker.
  - Stored ONLY as salted SHA-256 hash (`purpose|jobId|email|salt|otpCode|CAREERS_OTP_PEPPER`); compared in constant time; NEVER placed in email subject lines, Firestore plaintext fields, API responses, or logs.
  - Configurable TTL (`CAREERS_OTP_TTL_SECONDS`, default `600s`), resend cooldown (`CAREERS_OTP_COOLDOWN_SECONDS`, default `60s`), max verification attempts (`5`), per-IP (`10/15m`) & per-email (`5/15m`) rate limits.
  - Resending marks any previous active OTP `SUPERSEDED`; successful verification issues a single-use `verificationToken` bound to `(otpSessionId, email, jobId)` and atomically marks the session `CONSUMED` upon application submission (anti-replay).
  - Non-enumeration: OTP request & verification NEVER leak whether an email address has already applied to a role.
- **Private Backblaze B2 Resume Uploads & Audited Downloads (`careers/resumes/{jobId}/{randomHex}.{ext}`):**
  - Private bucket only; direct browser PUT via short-lived Worker presigned URL (`300s`); NEVER proxied through Worker/Vercel/Firestore.
  - Strict allowlist: `.pdf` (`application/pdf`), `.doc` (`application/msword`), `.docx` (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`); configurable max size (`CAREERS_MAX_RESUME_BYTES`, default `10 MB`).
  - Dual magic-byte inspection: client pre-check + server-side 16-byte signed Range GET (`readB2ObjectHeaderBytes`: `%PDF-`, OLE2 `D0 CF 11 E0`, PKZIP `50 4B 03 04`); spoofed or oversized objects are immediately deleted from B2 (`deleteB2Object`).
  - Admin preview/download generates short-lived signed B2 GET URL (`TTL <= 180s`) and writes a mandatory immutable `career_application_audit_logs` record without storing the signed URL.
- **Privacy & Export Controls:**
  - `career_applications` private `internalNotes` are strictly isolated to Admin/Super Admin and are NEVER included in applicant status emails.
  - Admin CSV export neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`) and omits raw B2 storage keys and URLs.

---

## 7. Stage 4 — Client Marketplace, Quotation Integrity & Calendly Webhook Security
- **Strict Approved Client Gate:** Every `/api/marketplace/*` and `/api/meetings/*` endpoint runs `resolveApprovedClientAuthorization()`, requiring verified email + `approved_corporate_clients/{uid}` with `status == 'APPROVED' && accountStatus == 'ACTIVE'` (rejecting pending, rejected, suspended, candidate, vendor, and non-admin staff accounts with `403`).
- **Private B2 Sample Prefix Isolation:** Sample uploads and previews enforce `storageObjectKey.startsWith('marketplace/samples/')` with `..` traversal rejection in BOTH Worker code and Firestore rules — production `datasets/` objects can never be registered or signed as samples; preview URLs expire in ≤180s and write immutable `marketplace_audit_logs`.
- **Immutable Sent Quotations & Server-Recorded Acceptance:** Sent quotations write immutable snapshots to `client_quotation_versions/{quotationId}_v{n}` and block in-place `PATCH` edits (`409 IMMUTABLE_SENT_QUOTATION`). Client acceptance requires `clientUid == caller.uid`, explicit `confirmed: true`, exact `versionNumber`, non-expired `validUntil`, and records `paymentProcessed: false, datasetAccessGranted: false` server-side.
- **Defense-in-Depth Note Isolation:** Direct Firestore client reads on `client_inquiries` and `client_meetings` are locked to `isAdminOrAbove()`; approved clients read sanitized responses strictly via Worker endpoints that strip `internalNotes` and `adminNotes`.
- **Calendly Webhook v2 Security:** Verifies `Calendly-Webhook-Signature` (`t=...,v1=...`) via constant-time HMAC-SHA256 over `${t}.${rawBody}`, enforces 5-minute replay window (`CALENDLY_WEBHOOK_TOLERANCE_SECONDS = 300`), fails closed (`503`) if signing key is unset, deduplicates atomically via `calendly_webhook_events`, and binds client/inquiry identity via HMAC-signed `utm_content` `trackingToken` (`CALENDLY_STATE_SIGNING_SECRET`).

---

## 8. Stage 5 — Payment Verification, Webhook Integrity & Paid Deliverable Isolation
- **Zero Client-Side Payment Trust:** Browser checkout callbacks/redirect params can NEVER mark an order `Captured`, activate a `dataset_entitlements` record, or issue a deliverable download URL. Payment state transitions happen strictly on Cloudflare Workers via either server-to-server provider status verification (`fetchProviderPaymentStatus`) or cryptographically verified webhook delivery (`POST /api/payments/webhook/:provider`).
- **Cryptographic Webhook Verification & Replay Defense:**
  - Constant-time HMAC verification (`X-Razorpay-Signature` HMAC-SHA256 for Razorpay; `x-webhook-timestamp` + `x-webhook-signature` base64 HMAC-SHA256 with 5-minute replay window for Cashfree; SHA-512 reverse hash sequence for PayU; `X-FutureZar-Timestamp` + `X-FutureZar-Signature` HMAC-SHA256 with 5-minute replay window for Custom HTTPS).
  - Fails closed (`503 PAYMENT_WEBHOOK_NOT_CONFIGURED`) if `PAYMENT_WEBHOOK_SECRET` is missing; rejects invalid/missing signatures (`401`) and stale timestamps (`401`).
  - Atomic deduplication via `payment_webhook_events/{eventKey}` (`exists: false` precondition) prevents duplicate webhook delivery from re-activating or double-crediting orders.
- **Amount & Currency Tampering Protection:** Orders derive `amountMinor` and `currency` strictly from the immutable Accepted Stage 4 quotation snapshot (`client_quotation_versions/{quotationId}_v{n}`). If a webhook or provider status reports a mismatched amount or currency, the Worker blocks entitlement activation, flags a `payment_reconciliation_records` entry, and logs an immutable `payment_audit_logs` alert.
- **Private B2 Deliverable Prefix Isolation & Anti-IDOR Enforcement:**
  - `marketplace_deliverables` enforces `storageObjectKey.startsWith('marketplace/deliverables/')` and rejects `..` traversal, `datasets/`, and `marketplace/samples/` in BOTH Worker code and Firestore rules (Section 24).
  - Direct Firestore reads on all 9 Stage 5 collections are locked strictly to `isAdminOrAbove()` (and `payment_webhook_events` to `false`), ensuring browser SDK queries can never leak raw B2 `storageObjectKey`s or internal admin/reconciliation notes.
  - Every `POST /api/entitlements/:entitlementId/download` call enforces: verified approved client identity, `entitlement.clientUid === caller.uid`, `entitlement.status === 'Active'`, non-expired `expiresAtIso`, `downloadCount < downloadLimit`, linked order `paymentStatus === 'Captured'`, and deliverable membership in `entitlement.datasetId` before signing a ≤180s B2 GET URL and appending an immutable `dataset_download_logs` (`eventType: 'AUTHORIZATION_ISSUED'`, `downloadCompletionVerified: false`) record.
- **Refund Revocation Integrity:** Completing or approving a refund transitions linked active entitlements to `Refunded`, immediately blocking any subsequent download URL authorization (`403`).
- **Zero Secrets in Frontend / Firestore:** All payment secrets (`PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_KEY_ID`, `PAYMENT_GATEWAY_KEY_SECRET`, `PAYMENT_WEBHOOK_SECRET`, optional `PAYMENT_GATEWAY_API_BASE`) stay strictly in Cloudflare Worker Secrets (`wrangler secret put`); verified zero leakage in `dist/assets/*.js`.

---

## 9. Stage 6 — Candidate PAN/Bank Privacy, Withdrawal Locking & Payout Security Controls
- **Zero Fake Verification:** Server-side format checks (`^[A-Z]{5}[0-9]{4}[A-Z]$` for PAN; 9–18 digits + `^[A-Z]{4}0[A-Z0-9]{6}$` for bank) NEVER mark a candidate `Verified`. Unconfigured verification providers strictly route submissions to `UnderReview` (`MANUAL_REVIEW`) for explicit Finance review.
- **Masking, Redaction & Separate Sensitive KYC Access:**
  - Ordinary candidate and Admin APIs ALWAYS return masked PAN (`ABXXXXXX4F`) and masked bank account (`XXXX XXXX 9012`).
  - Full PAN / Bank account access (`POST /api/admin/candidate-finance/kyc-reveal/:uid`) is separated from general Admin access — restricted strictly to `super_admin` or active `finance_executive` with `finance:kyc_sensitive_read`, requiring an explicit audit reason logged to `candidate_finance_audit_logs` BEFORE returning data.
  - `redactSensitiveFinanceText()` scrubs any accidental 10-character PAN or 9–18 digit bank account numbers from every audit log summary and metadata field.
  - Duplicate PAN / Bank account detection uses salted SHA-256 hashes (`kyc_uniqueness_locks/{pan_<hash>|bank_<hash>}`, Worker-only `read, write: if false`).
- **Atomic Withdrawal Locks & Non-Negative Balance Protection:**
  - `POST /api/candidate-finance/withdrawals` verifies active status, verified PAN (per policy), verified bank, ₹1,000 minimum, and sufficient available balance server-side, then creates `withdrawal_locks/{uid}` with Firestore `exists: false` precondition (blocking concurrent/duplicate requests with `409`).
  - Wallet balance transitions (`Approved`, `Paid`, `Rejected`) use optimistic concurrency (`_updateTime`) so balances can never go negative or double-spend.
- **Payout Webhook Integrity & No-Blind-Retry Guard:**
  - `POST /api/candidate-finance/payout-webhook/:provider` verifies constant-time provider HMAC signatures + replay window (where supported), atomically deduplicates via `candidate_payout_webhook_events` (`exists: false`), and blocks settlement on `AMOUNT_MISMATCH` (logging `candidate_payout_reconciliations`).
  - Timed-out / uncertain payout initiations set `payoutOutcomeUncertain: true` and block `retry-payout` (`409 RECONCILIATION_REQUIRED`) until `reconcile` queries the provider's authoritative status (`fetchCandidatePayoutStatus`). Even after `Failed`, `retry-payout` runs a mandatory pre-retry status check against the provider first to prevent double disbursement.
- **Complete Stage 5 Isolation:** Stage 5 client payment routes reject candidates (`403`), and Stage 6 candidate finance routes reject corporate clients and ordinary staff (`403`). Zero payout/KYC secrets exist in `dist/assets/*.js`.

---

## 10. Stage 7 — Command Center RBAC, Search & Audit Log Security Guarantees
- **Custom Claim vs. Staff Profile Separation:** `resolveCommandCenterActor()` in `adminCommandCenterService.js` strictly distinguishes verified Firebase Auth custom claims (`super_admin`, `admin`) from `staff_profiles` records. A `staff_profiles` entry labeled `admin` without a verified Firebase custom claim NEVER gains `super_admin`, sensitive KYC reveal, client payment, or security audit access.
- **Zero Sensitive Leakage in Overview, Directory & Search:** `stripSensitiveCandidateFields()` omits `panNumber` and `accountNumber` from all paginated candidate directory and global search payloads. Unauthorized modules return `null` KPIs and zero search hits server-side.
- **Read-Only Unified Audit Aggregation:** `GET /api/admin/command-center/audit-logs` aggregates read-only views across existing immutable collections (`platform_activity_logs`, `audit_logs`, `candidate_finance_audit_logs`, `payment_audit_logs`, `marketplace_audit_logs`, `career_application_audit_logs`) scoped strictly by caller role — zero write surface and zero weakening of Firestore immutability rules.
