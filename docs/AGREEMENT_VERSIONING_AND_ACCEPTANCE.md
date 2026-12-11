# FutureZar — Agreement Versioning, OTP Security & Candidate Acceptance Specification

## 1. Immutable Versioning Rules
1. **Editable Drafts:** Only `DRAFT` versions may be edited (`updateAgreementDraft`) or deleted (`deleteAgreementDraft`) when zero candidate acceptance records exist.
2. **Immutable Published Versions:** Publishing (`publishAgreementVersion`) computes canonical SHA-256 `contentHash` and freezes the `agreement_versions` document. Subsequent attempts to edit or delete a `PUBLISHED` or `ARCHIVED` version fail with `failed-precondition`.
3. **Non-Destructive Upgrades:** Updating a published agreement requires `createAgreementVersion` (`v1.1` / `v2.0`). Publishing the new version updates the template's `activeVersionId` while archiving the previous version intact — **never modifying or deleting prior accepted candidate snapshots**.
4. **Immutable Candidate Acceptance Snapshots:** `candidate_agreement_acceptances/{candidateUid}_{versionId}` embeds the exact `agreementSnapshot` (title, type, versionNumber, body, clauses, effectiveDate) + `contentHash`. Deterministic ID `{candidateUid}_{versionId}` guarantees duplicate-acceptance prevention.

---

## 2. Candidate Workflow & Gating
- Candidates fetch applicable agreements via `getCandidateApplicableAgreements`, which returns `pendingMandatoryCount` and `allMandatoryAccepted`.
- No acceptance checkbox is preselected; `verifyOtpAndAcceptAgreement` rejects calls where `explicitConsentAccepted !== true`.
- Candidates can download a plain-text copy of their accepted agreement snapshot with SHA-256 integrity hash from authorized `candidate_agreement_acceptances`.

---

## 3. Email OTP Acceptance Security & Limitations
- **Generation & Peppered HMAC Storage (`hmac-sha256-peppered-v1`):**
  - Cryptographically random 6-digit OTP (`crypto.randomInt`) + random 16-byte per-challenge `salt`.
  - Requires a server-side secret pepper (`AGREEMENT_OTP_HMAC_PEPPER`, >= 32 chars) loaded exclusively from **Firebase Secret Manager** (`defineSecret('AGREEMENT_OTP_HMAC_PEPPER')`). **Fails closed** (`failed-precondition`) if missing or shorter than 32 characters — zero hardcoded fallback or committed env value.
  - Two-step key derivation: `derivedKey = HMAC-SHA256(pepper, "futurezar:agreement-otp-key:v1:" || salt)` followed by `otpHash = HMAC-SHA256(derivedKey, candidateUid::agreementId::versionId::sessionId::otpCode)`.
  - **Offline Brute-Force Resistance:** Because `AGREEMENT_OTP_HMAC_PEPPER` is stored ONLY in Firebase Secret Manager and NEVER in Firestore, even a full compromise of `agreement_acceptance_challenges` (`salt`, `otpHash`, metadata) cannot offline-brute-force the 10^6 6-digit OTP space without also compromising Secret Manager.
  - **Constant-Time Verification:** Verified strictly with `crypto.timingSafeEqual` (`verifyOtpHashTimingSafe`).
  - Plaintext OTP and server pepper are **never** written to Firestore, `audit_logs`, or `console.log`.
- **Secret Rotation Procedure:**
  - *Zero-Downtime Rotation (Recommended):* Set the outgoing secret in optional `AGREEMENT_OTP_HMAC_PEPPER_PREVIOUS`, publish a new >= 32-char random secret to `AGREEMENT_OTP_HMAC_PEPPER`, deploy Functions (`initiateAgreementAcceptanceOtp` signs with active pepper; `verifyOtpAndAcceptAgreement` verifies against active pepper first and falls back in constant time to previous pepper for in-flight <= 5-minute OTPs), and remove `AGREEMENT_OTP_HMAC_PEPPER_PREVIOUS` after 10 minutes.
  - *Emergency Revocation:* Rotate `AGREEMENT_OTP_HMAC_PEPPER` immediately without setting a previous pepper; any in-flight OTPs issued in the last 5 minutes safely fail verification and candidates request a fresh OTP.
- **Anti-Abuse Controls:**
  - Short expiry: **5 minutes** (`300s`), validated strictly against server time.
  - Single-use consumption: atomically marked `consumed: true` inside the acceptance Firestore transaction (blocks replay).
  - Resend cooldown: **60 seconds** per candidate + version.
  - Attempt limit: **5 wrong attempts** permanently locks the challenge (`status: 'LOCKED'`).
  - Strict binding: bound to `candidateUid`, `agreementId`, `versionId`, and `sessionId`.
- **Fail-Closed Email Provider:**
  - In production, `FailClosedOtpEmailProvider` requires `AGREEMENT_EMAIL_PROVIDER_ENABLED=true`, `AGREEMENT_EMAIL_API_KEY`, and `AGREEMENT_EMAIL_FROM`. Missing credentials strictly fail closed (`PROVIDER_NOT_CONFIGURED`) and never invent or return a fake OTP.
  - `EmulatorOnlyOtpTestAdapter` activates ONLY when `isLocalEmulatorRuntime()` AND `AGREEMENT_OTP_EMULATOR_TEST_MODE=true` for automated Emulator verification.
- **Legal Disclaimer (Important Limitation):**
  - Email OTP acceptance provides an **authenticated consent & audit record**, NOT a legally certified digital/electronic signature (e.g., Aadhaar eSign / DSC under IT Act, 2000). Legal review and/or integration with a licensed e-signature provider is required if statutory e-signatures are needed.
