# FutureZar — Platform Security Audit Report

**Scope:** Complete platform across Phases 1A, 1B, 1C, 2A, 2B-1, 2B-2 (including KMS & OTP Pepper Hardening), 2C, 2D, 2E, 2F, HR, Notifications, Support, and External Provider Boundaries.

## 1. Access Control & RBAC Verification (7 Roles)
- **Roles:** `candidate`, `vendor`, `corporate`, `hr`, `management`, `admin`, `super_admin`.
- **Authority:** Firebase Auth Custom Claims (`request.auth.token.role`) ONLY, re-verified against live Auth user records (`resolveLiveAuthContext(request, true)`) on every privileged callable.
- **Self-Role Escalation:** Blocked at Firestore Rules (`protectedKeys()`) and Cloud Functions (`roles.ts`, `validation.ts`).
- **Admin vs Super Admin Distinction:** `admin` cannot edit `system_config`, cannot read `audit_logs`, and cannot modify `super_admin` user records (`super_admin` exclusively holds governance write + forensic audit read).
- **Tenant & Ownership Isolation:**
  - Candidate isolated strictly to own `uid` across profile, KYC, bank, agreements, training, wallet, withdrawals, notifications, and support tickets.
  - Vendor isolated strictly to own `vendorUid` and assigned non-PII `project_assignments` (zero access to candidate KYC/bank/contact PII).
  - Corporate isolated strictly to own `corporateClientUid` projects and requests (zero cross-company access).
  - HR restricted to screening notes and HR-permitted lifecycle transitions (zero access to KYC files, bank vaults, wallets, withdrawals, or audit logs).

## 2. Cryptographic & Sensitive Data Controls
- **Bank/UPI Vault (`candidate_bank_private`):** Upgraded from plaintext to AES-256-GCM envelope encryption (`kmsEnvelopeService.ts`) with random 256-bit DEK per record, GCM authentication tag + AAD, KMS-wrapped DEK, key-version tracking, and key-rotation helper. Fails closed if KMS is unconfigured.
- **Audited Admin Bank Detail (`getAdminCandidateBankVerificationDetail`):** Live Admin/Super Admin only, blocks self-access & non-active submissions, requires 10–500 char reason, persists `BANK_SENSITIVE_DETAIL_ACCESSED` in `audit_logs` BEFORE reading/decrypting `candidate_bank_private`, redacts all raw bank data from audit logs, and keeps `getAdminBankReviewQueue` permanently masked.
- **Agreement OTP HMAC Pepper (`hmac-sha256-peppered-v1`):** Secret Manager backed (`defineSecret('AGREEMENT_OTP_HMAC_PEPPER')`, >=32 chars fail-closed), 2-step key derivation with per-challenge 16-byte random salt, context-bound to `candidateUid::agreementId::versionId::sessionId`, constant-time `crypto.timingSafeEqual`, zero-downtime rotation via `AGREEMENT_OTP_HMAC_PEPPER_PREVIOUS`, 5m TTL, single-use, 60s cooldown, 5-attempt lockout, zero plaintext OTP or pepper in Firestore.
- **KYC Private Storage:** Server-issued upload slots with 15-min TTL (`uploadSlotExpiresAt`), cross-service `firestore.get` check in `storage.rules`, MIME/size/magic-byte verification, fail-closed production malware gate (`CLEAN` verdict mandatory), pre-audited <=120s signed preview URLs (`KYC_DOCUMENT_PREVIEW_AUTHORIZED`).
- **Financial Ledgers:** Exact integer-paise math, atomic transactions, deterministic idempotency keys, ₹500 minimum withdrawal, separate `company_receivables` vs `wallet_accounts`, negative reconciliations never auto-deducted (`autoDeduct: false`).

## 3. Issues Found & Fixed During Finalization
1. **Bank Vault Plaintext Representation (Fixed locally; live GCP KMS pending):** Replaced plaintext `accountNumberVault`/`upiIdVault` writes with fail-closed AES-256-GCM KMS envelope encryption (`accountNumberEnvelope`/`upiIdEnvelope`) + `FieldValue.delete()` cleanup of legacy plaintext fields.
2. **Unpeppered OTP HMAC (Fixed):** Upgraded `hashOtpChallenge` to require Secret Manager `AGREEMENT_OTP_HMAC_PEPPER` (>=32 chars, fail-closed) defending against offline brute-force if Firestore is ever exposed.
3. **Missing Audited Full-Detail Admin Bank Endpoint (Fixed):** Implemented dedicated `getAdminCandidateBankVerificationDetail` with fail-closed pre-access audit logging while keeping `getAdminBankReviewQueue` permanently masked.
4. **Cross-Tenant `projects` Protection (Hardened):** Kept `projects` strictly server-only (`allow read, write: if false`) so Cloud Functions strip `corporateClientUid` and `assignedVendorUids` before returning project data to candidates or partners.
5. **Local Secret Hygiene (Hardened):** Added `.secret.local` and `functions/.secret.local` to `.gitignore`.
