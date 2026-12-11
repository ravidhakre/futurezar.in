# FutureZar — Phase 2B-1 Secure KYC Backend Architecture & Security Audit Record

**Project ID:** `futurezar-b9ba2`  
**Scope:** Phase 2B-1 KYC Backend ONLY (Bank/UPI and Agreement modules are intentionally deferred).  
**Safety Policy:** Local Emulator verification only; zero production deployment, zero production data modification, zero external provider API calls, zero public storage URLs, zero raw Aadhaar/OTP/biometric storage.

---

## 1. KYC Data Architecture (5 Segregated Collections)

1. **`candidates/{candidateUid}` (Non-Sensitive Summary Only):**
   - Stores ONLY `kycStatus`, `kycSubmittedAt`, `kycReviewedAt`, `kycReviewVersion`, `kycResubmissionRequired`, `kycApprovedAt`.
   - **Prohibited here:** Full Aadhaar, full PAN, bank account numbers, document URLs, or verification payloads.
   - All KYC summary fields are locked in `firestore.rules` `protectedKeys()` — server Cloud Functions write only.
2. **`candidate_private/{candidateUid}` (Server-Write-Only Masked Reference):**
   - Stores ONLY `verificationMethod`, `verificationProvider`, `verificationReference`, `maskedIdentifier` (e.g., `XXXX-XXXX-4821`), `latestSubmissionId`, `kycStatus`, `updatedAt`.
   - **Strictly prohibited everywhere:** Aadhaar OTP, Aadhaar biometrics, Aadhaar authentication secrets, full 12-digit Aadhaar numbers, raw PAN numbers, or unnecessary document copies.
3. **`kyc_submissions/{submissionId}` (Server-Generated ID, Server-Write-Only):**
   - Fields: `submissionId`, `candidateUid`, `candidateId`, `submissionVersion`, `documentTypes`, `verificationMethod`, `verificationProvider`, `verificationReference`, `maskedIdentifier`, `storageObjectPaths`, `submissionStatus`, `manualReviewStatus`, `providerVerificationStatus`, `submittedAt`, `reviewedAt`, `reviewedBy`, `reviewReason`, `createdAt`, `updatedAt`.
   - Explicitly separates **`manualReviewStatus`** (Admin document review) from **`providerVerificationStatus`** (government/provider API verification) so manual approval NEVER falsely marks a candidate as provider-verified.
4. **`kyc_document_metadata/{documentId}` (Server-Generated ID, Server-Write-Only):**
   - Fields: `documentId`, `candidateUid`, `submissionId`, `documentType`, `storageObjectPath`, `originalFilename`, `declaredMimeType`, `detectedMimeType`, `fileSize`, `uploadStatus`, `malwareScanStatus`, `malwareScanNote`, `documentStatus`, `uploadedAt`, `reviewedAt`.
5. **`kyc_review_history/{historyId}` (Immutable Append-Only Audit Trail):**
   - Fields: `historyId`, `candidateUid`, `submissionId`, `previousStatus`, `newStatus`, `action`, `reason`, `reviewedBy`, `createdAt`.

---

## 2. Security Audit Controls & Known Production Limitations

### 2.1 Malware Scanning (EXPLICIT LIMITATION — NOT YET CONFIGURED)
- **Current Status:** **NO malware scanning engine (e.g., ClamAV on Cloud Run / Cloud Malware Scanner) is configured in Phase 2B-1.**
- **Explicit Clarification:** Binary magic-byte inspection (`detectMimeTypeFromMagicBytes`) checks file header signatures (JPEG, PNG, WebP, PDF) ONLY. **Magic-byte validation is NOT malware scanning** and does not detect malicious PDF scripts, polyglots, or embedded exploits.
- **Honest Status Enforcement:** Uploaded documents are NEVER falsely marked `'CLEAN'` without an actual scanner verdict. Without a configured scanner (`KYC_MALWARE_SCANNER_ENABLED !== 'true'`), documents remain `'SCANNER_NOT_CONFIGURED'` (or `'PENDING_SCAN'` when enabled and awaiting scan verdict), and invalid/spoofed binaries are marked `'QUARANTINED'` and deleted.
- **Approval Gate (Production Fail-Closed):** `reviewKycSubmission` ALWAYS blocks `APPROVE` on any `'QUARANTINED'` document. In **production (non-emulator) runtime**, `isMalwareCleanVerdictRequiredForApproval()` **ALWAYS returns `true`** — missing or `false` environment variables can **NEVER** silently disable the malware scan approval requirement. Every uploaded document MUST have a genuine, verified `'CLEAN'` scanner verdict before production KYC approval (`SCANNER_NOT_CONFIGURED`, `PENDING_SCAN`, `QUARANTINED`, and missing verdicts all fail closed). Local Emulator behavior is explicitly separated via `isLocalEmulatorRuntime()`.

### 2.2 External Aadhaar / PAN Provider Architecture (Fail-Closed)
- **Adapter Implementation:** Implemented in `functions/src/services/kycProviderAdapter.ts` (`KycIdentityProviderAdapter`, `AadhaarKycProviderAdapter`, `PanKycProviderAdapter`, `getKycIdentityProviderAdapter`).
- **Fail-Closed Guarantee:** Missing credentials (`KYC_EXTERNAL_PROVIDERS_ENABLED !== 'true'`, missing API key, or missing endpoint) ALWAYS return `{ ok: false, verified: false, providerStatus: 'PROVIDER_NOT_CONFIGURED' }`. Missing credentials can **never** produce a successful verification result.
- **Zero External Calls in Phase 2B-1:** No real government or third-party KYC API calls are made.
- **Separation from Manual Review:** `reviewKycSubmission` updates `manualReviewStatus` only; `providerVerificationStatus` is updated only via `initiateProviderKycVerification`.

### 2.3 Admin Document Access (Audited Private Preview Only)
- **Zero Direct Client Reads:** `storage.rules` enforces `allow read: if false` on `kyc_private/**` — even authenticated Admins cannot silently read private KYC files via client Storage SDK without audit logging.
- **Zero Permanent Public URLs:** `getDownloadURL()` is never called; no download tokens or public URLs are stored in Firestore.
- **Audited Callable (`getAdminKycDocumentPreview`):**
  - Strictly enforces authenticated `admin` or `super_admin` Custom Claim (blocks `candidate`, `hr`, `management`, `vendor`, `corporate`, and unauthenticated callers).
  - Requires a mandatory audit `reason` (5–300 chars) and blocks quarantined or un-uploaded documents.
  - Persists an immutable `KYC_DOCUMENT_PREVIEW_AUTHORIZED` record in `audit_logs` (`accessEventType: 'preview_authorization_issued'`) **before** issuing preview access; fails closed if audit persistence fails. Explicitly records access authorization rather than proof of a completed client download.
  - Signed URL expiry is strictly `<= 120` seconds and signed URLs are **never** persisted in Firestore, `audit_logs`, or Storage metadata.

### 2.4 Firebase Storage Authorization & Upload Slot Lifecycle (`storage.rules`)
- **Cross-Service Server-Authorized Path & TTL Binding:** `storage.rules` uses `firestore.get(/databases/(default)/documents/kyc_document_metadata/$(docId))` to verify that every client upload matches an exact, unexpired (`request.time < slot.data.uploadSlotExpiresAt`, 15-minute default TTL) server-issued `PENDING_UPLOAD` slot (`candidateUid == request.auth.uid`, matching `submissionId`, exact `storageObjectPath`, exact `declaredMimeType`, and exact `fileSize <= 5 MB`).
- **Single-Use Slot Invalidation:** Once finalized (`UPLOADED`), failed/quarantined (`VALIDATION_FAILED`), expired (`EXPIRED`), or superseded (`SUPERSEDED`), the slot can **never** authorize another upload.
- **Blocked Abuse Vectors:** Arbitrary path creation under own UID, replayed/expired/consumed upload slots, cross-candidate upload/read, object overwrite (`resource == null`, `allow update: if false`), client-side deletion (`allow delete: if false`), direct client reads (`allow read: if false`), path traversal, disallowed MIME types, and oversized uploads are all blocked at the Storage rules boundary.

---

## 3. Cloud Functions v2 Callable Endpoints

| Callable | Authorized Caller | Purpose |
| --- | --- | --- |
| `startOrGetKycDraft` | Candidate owner (lifecycle gated) | Creates/reuses `DRAFT` submission with monotonic `submissionVersion` |
| `prepareKycDocumentUpload` | Candidate owner (`DRAFT` only) | Validates filename/MIME/size; issues unique server-controlled `storageObjectPath` + `PENDING_UPLOAD` slot |
| `finalizeKycDocumentUpload` | Candidate owner | Inspects actual Storage header bytes (magic bytes + size), deletes spoofed files, sets honest `malwareScanStatus` (`SCANNER_NOT_CONFIGURED` / `PENDING_SCAN`) |
| `submitKycSubmission` | Candidate owner (`DRAFT` only) | Verifies required docs & masked ID (blocks raw Aadhaar/PAN/OTP/biometrics); moves to `UNDER_REVIEW` |
| `reviewKycSubmission` | `admin` / `super_admin` (no self-review) | Executes `APPROVE`, `REJECT`, or `REQUEST_RESUBMISSION` (blocks quarantined/unscanned under strict flag; never auto-approves candidate lifecycle or provider status) |
| `getCandidateKycState` | Candidate owner (self) or `admin` / `super_admin` | Returns read-only summary, submissions, document metadata, and review history |
| `getAdminKycDocumentPreview` | `admin` / `super_admin` ONLY | Audited short-lived private preview; writes `KYC_DOCUMENT_ACCESSED_BY_ADMIN` to `audit_logs` |
| `initiateProviderKycVerification` | `admin` / `super_admin` ONLY | Fail-closed Aadhaar/PAN provider verification gate (returns `PROVIDER_NOT_CONFIGURED` without credentials) |
