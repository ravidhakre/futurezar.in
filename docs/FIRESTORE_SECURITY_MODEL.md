# FutureZar — Firestore & Storage Security Model (Phases 1A – 2B-2)

**Authority:** Firebase Authentication Custom Claims (`request.auth.token.role`) ONLY. Default-deny (`allow read, write: if false`) across both `firestore.rules` and `storage.rules`. All privileged, financial, KYC, bank, and agreement writes occur strictly server-side through trusted Cloud Functions v2 with independent Admin SDK authorization checks.

---

## Role-Based Access Matrix Summary

| Collection / Path | `candidate` | `hr` | `management` | `vendor` / `corporate` | `admin` | `super_admin` | Client Writes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `users/{uid}` | Own R/safe U | R | R | Own R/safe U | R/U (no role/super) | R/U (no role) | Allowlisted only |
| `candidates/{uid}` | Own R/safe U (not Suspended/Rejected) | R / screening notes | R / ops notes | Denied | R / non-ledger U | R / non-ledger U | Protected keys locked |
| `candidate_private/{uid}` | Own R (masked) | Denied | Denied | Denied | R | R | **Server-Only** |
| `candidate_status_history` | Own R | R | R | Denied | R | R | **Server-Only** |
| `work_report_batches` / `revisions` | Denied | Denied | R | Denied | R | R | **Server-Only** |
| `daily_payment_ledger` / `hour_adjustments` / `additional_payables` | Own R | Denied | Denied | Denied | R | R | **Server-Only** |
| `period_reconciliations` / `candidate_reporting_summaries` | Own R | Denied | R | Denied | R | R | **Server-Only** |
| `kyc_submissions` / `kyc_document_metadata` / `kyc_review_history` | Own R | Denied | Denied | Denied | R | R | **Server-Only** |
| `storage://kyc_private/{uid}/{subId}/{file}` | Create ONLY at unexpired server slot; **NO R/U/D** | Denied | Denied | Denied | Audited callable only (**NO direct R**) | Audited callable only (**NO direct R**) | Slot-bound create only |
| `candidate_bank_private/{uid}` | **Denied** | **Denied** | **Denied** | **Denied** | **Denied (Server-Only)** | **Denied (Server-Only)** | **Server-Only** |
| `candidate_bank_submissions` / `candidate_bank_review_history` | Own R (masked) | **Denied** | **Denied** | **Denied** | R (masked) | R (masked) | **Server-Only** |
| `agreement_templates` / `agreement_versions` | R if `PUBLISHED` | R if `PUBLISHED` | R if `PUBLISHED` | R if `PUBLISHED` | R (all) | R (all) | **Server-Only** |
| `candidate_agreement_acceptances` | Own R | Denied | Denied | Denied | R | R | **Server-Only** |
| `agreement_acceptance_challenges` | **Denied** | **Denied** | **Denied** | **Denied** | **Denied** | **Denied** | **Server-Only** |
| `agreement_admin_history` | Denied | Denied | Denied | Denied | R | R | **Server-Only** |
| `training_programs` | R (active) | R (active) | R (active) | R (active) | R (all) | R (all) | **Server-Only** |
| `candidate_training` / `training_attendance` / `training_history` | Own R | Denied | R | Denied | R | R | **Server-Only** |
| `projects` / `payment_rates` / `corporate_project_requests` | **Denied (CF Scrubbed)** | **Denied** | **Denied** | **Denied (CF Scrubbed)** | **Denied (CF Only)** | **Denied (CF Only)** | **Server-Only** |
| `project_assignments` | Own R | Denied | R | Own Vendor / Corp R | R | R | **Server-Only** |
| `wallet_accounts` / `wallet_transactions` / `withdrawal_requests` | Own R | **Denied** | **Denied** | **Denied** | R | R | **Server-Only** |
| `company_receivables` | Denied | **Denied** | **Denied** | **Denied** | R | R | **Server-Only** |
| `notifications` | Own R / `read` U | Own R / `read` U | Own R / `read` U | Own R / `read` U | Own R / `read` U | Own R / `read` U | `read`/`readAt` only |
| `support_tickets` / `support_ticket_messages` | Own R | R | Denied | Own R | R | R | **Server-Only** |
| `audit_logs` | Denied | Denied | Denied | Denied | Denied | R only | **Server-Only** |
| `system_counters` | Denied | Denied | Denied | Denied | Denied | Denied | **Server-Only** |

---

## Audit Fail-Closed & Redaction Rules
- Every sensitive action writes an immutable `audit_logs` entry atomically (in the same `WriteBatch`/`Transaction`) or strictly *before* returning sensitive output (e.g., `getAdminKycDocumentPreview`, `getAdminBankReviewQueue`, `getAdminCandidateBankVerificationDetail`).
- **Strictly Redacted from `audit_logs` & Firestore:** Complete bank account numbers, IFSC/UPI secrets, plaintext OTPs, server-side `AGREEMENT_OTP_HMAC_PEPPER` (Firebase Secret Manager only), raw Aadhaar/PAN numbers, and signed preview URLs.
- **Live Cloud Dependencies Before Production:** (1) Provision live GCP KMS key & enable live KMS transport in `kmsEnvelopeService.ts` (AES-256-GCM envelope encryption + audited `getAdminCandidateBankVerificationDetail` implemented & emulator-verified); (2) Provision `AGREEMENT_OTP_HMAC_PEPPER` in Firebase Secret Manager; (3) Configure verified `futurezar.ai` Email OTP provider; (4) Deploy live KYC malware scanner writing `CLEAN` verdicts; (5) Enable `FIREBASE_ENFORCE_APP_CHECK=true`.
