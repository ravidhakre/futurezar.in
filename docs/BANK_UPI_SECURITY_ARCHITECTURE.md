# FutureZar — Bank / UPI Security Architecture (Phase 2B-2 Module A)

**Project ID:** `futurezar-b9ba2`  
**Scope:** Secure Candidate Bank Account & UPI Management Backend (Local Emulator Verified; Not Deployed)

---

## 1. Firestore Collections & PII Isolation

1. **`candidates/{candidateUid}` (Non-Sensitive Summary Only):**
   - Stores ONLY `bankStatus`, `bankSubmittedAt`, `bankReviewedAt`, `bankReviewVersion`, `bankResubmissionRequired`.
   - **Prohibited here:** Full bank account numbers, IFSC codes, UPI IDs, or bank verification secrets. Locked in `firestore.rules` `protectedKeys()`.
2. **`candidate_bank_private/{candidateUid}` (Server-Only Vault — `allow read, write: if false`):**
   - Stores `accountHolderName`, `bankName`, `encryptionMode` (`aes-256-gcm-kms-v1`), `kmsProviderId`, `kmsKeyVersion`, `accountNumberEnvelope` (`{ version, ciphertextB64, ivB64, authTagB64, wrappedDekB64, kmsKeyVersion, encryptedAtIso }`), `maskedAccountNumber`, `accountNumberLast4`, `accountNumberHash` (SHA-256), `ifscCode`, `accountType`, `upiIdEnvelope` (optional encrypted envelope), `maskedUpiId`, `bankStatus`, `manualReviewStatus`, `externalBankVerificationStatus`, `latestSubmissionId`, `submissionVersion`, `updatedAt`.
   - **Zero client reads or writes permitted** (blocked even for HR, Management, Candidate, and Admin client SDK).
   - **KMS Envelope Encryption Architecture (`functions/src/services/kmsEnvelopeService.ts`):** Every bank submission encrypts `accountNumber` and optional `upiId` with a fresh cryptographically random 256-bit DEK using AES-256-GCM (AAD `futurezar:bank-vault:v1`), wraps the DEK via the configured `KmsKeyWrapper`, zeroes the plaintext DEK buffer, and deletes legacy plaintext fields. Fails closed if KMS is not configured! Local Emulator tests use `EmulatorOnlyKmsWrapper` (strictly disabled outside Emulator); **production encryption becomes active only after GCP KMS key creation, IAM binding (`roles/cloudkms.cryptoKeyEncrypterDecrypter` strictly on Cloud Functions SA), and enabling live KMS transport**.
3. **`candidate_bank_submissions/{submissionId}` (Server-Generated ID, Immutable, Masked Only):**
   - Stores `submissionId`, `candidateUid`, `candidateId`, `submissionVersion`, `accountHolderName`, `bankName`, `maskedAccountNumber` (e.g., `XXXXXXXX7842`), `accountNumberLast4`, `accountNumberHash`, `ifscCode`, `accountType`, `maskedUpiId`, `hasUpi`, `submissionStatus`, `manualReviewStatus`, `externalBankVerificationStatus`, `submittedAt`, `reviewedAt`, `reviewedBy`, `reviewReason`, `idempotencyKey`, `createdAt`, `updatedAt`.
   - Never contains raw complete bank account numbers or plaintext UPI secrets.
4. **`candidate_bank_review_history/{historyId}` (Immutable Append-Only):**
   - Stores `historyId`, `candidateUid`, `submissionId`, `previousStatus`, `newStatus`, `action`, `reason`, `reviewedBy`, `createdAt`.

---

## 2. Controlled Verification Workflow & Separation Guarantees

- **Statuses:** `NOT_SUBMITTED`, `SUBMITTED`, `UNDER_REVIEW`, `RESUBMISSION_REQUIRED`, `VERIFIED`, `REJECTED`.
- **Manual vs. External Verification Separation:** Admin `VERIFY` updates `manualReviewStatus: 'VERIFIED'` ONLY. `externalBankVerificationStatus` remains `'NOT_INITIATED'` until an approved penny-drop / bank verification provider is integrated in a later phase.
- **No Cross-Domain Auto-Approval:** Bank verification NEVER auto-approves KYC (`kycStatus`), candidate lifecycle (`lifecycleState`), or automatic withdrawal eligibility.
- **Role Restrictions:** Candidate reads/submits own only; `admin`/`super_admin` review; **HR, Management, Vendor, Corporate are strictly denied bank details and review queues**.

---

## 3. Cloud Functions v2 Callables

| Callable | Authorized Caller | Audit Action |
| --- | --- | --- |
| `submitCandidateBankDetails` | Candidate owner (non-suspended/rejected) | `BANK_DETAILS_SUBMITTED` / `BANK_DETAILS_UPDATED` (masked only) |
| `getCandidateBankState` | Candidate owner (self) or `admin` / `super_admin` | Returns masked details + submission/review history |
| `getAdminBankReviewQueue` | `admin` / `super_admin` ONLY | `BANK_REVIEW_OPENED` (persisted before returning queue) |
| `reviewCandidateBankSubmission` | `admin` / `super_admin` (no self-review) | `BANK_VERIFICATION_APPROVED` / `BANK_VERIFICATION_REJECTED` / `BANK_RESUBMISSION_REQUESTED` |
| `getAdminCandidateBankVerificationDetail` | `admin` / `super_admin` ONLY (no self-access, active submission + mandatory 10–500 char reason) | `BANK_SENSITIVE_DETAIL_ACCESSED` persisted & awaited **BEFORE** reading/decrypting `candidate_bank_private` (zero raw bank data in audit log) |

---

## 4. Key Rotation, Migration & Remaining Production Prerequisites

### 4.1 Google Cloud KMS Live Activation (Production Prerequisite)
- AES-256-GCM envelope encryption, random DEK generation, GCM auth-tag verification, key-rotation helper (`reencryptBankFieldEnvelope`), and fail-closed production guard (`GoogleCloudKmsWrapper`) are implemented and verified in unit + Emulator E2E tests.
- **Production Encryption Not Yet Live:** Live GCP Cloud KMS transport remains intentionally disabled until GCP CryptoKey provisioning, IAM binding (`roles/cloudkms.cryptoKeyEncrypterDecrypter` strictly on the Cloud Functions runtime service account), and owner-approved production deployment.
- **Legacy Plaintext Migration Plan (No Production Data Migrated):** If any non-production or staging plaintext `accountNumberVault` records exist prior to launch, run a one-time authenticated Admin SDK migration job reading `accountNumberVault`/`upiIdVault`, encrypting into `accountNumberEnvelope`/`upiIdEnvelope` via `encryptBankFieldEnvelope`, deleting legacy plaintext fields (`FieldValue.delete()`), and auditing each migrated document ID (never logging values). Zero real production data exists or was migrated.

### 4.2 Audited Admin Full-Detail Access (`getAdminCandidateBankVerificationDetail`)
- **Implemented & Verified:** Dedicated callable enforces live `admin`/`super_admin` claims, blocks `candidate`/`hr`/`management`/`vendor`/`corporate` and self-access, requires active `UNDER_REVIEW`/`SUBMITTED` submission + mandatory reason (10–500 chars), writes `BANK_SENSITIVE_DETAIL_ACCESSED` BEFORE decrypting `candidate_bank_private` (audit failure aborts access), and keeps `getAdminBankReviewQueue` permanently masked.

### 4.3 External Bank Verification Provider
- `FailClosedBankVerificationAdapter` + `EmulatorBankVerificationMockAdapter` are implemented in `functions/src/services/providerAdapters.ts`. No live penny-drop / NPCI API is connected; `externalBankVerificationStatus` remains `'NOT_INITIATED'` separate from manual review (`manualReviewStatus`).
