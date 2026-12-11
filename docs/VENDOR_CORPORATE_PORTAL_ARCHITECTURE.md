# FutureZar — Vendor, Corporate Client & HR Portal Architecture (Phase 2F + HR)

## 1. Vendor Partner Portal (`/vendor/dashboard`)
- **Backend:** `getVendorPortalData` requires `vendor` Custom Claim (or `admin`/`super_admin`). Vendors can strictly inspect only their own `vendorUid`.
- **Data Isolation:** Returns vendor profile, projects where `assignedVendorUids` contains `vendorUid` (with `corporateClientUid` and peer vendor lists stripped), and allowlisted non-PII `project_assignments` (`candidateId`, `candidateName`, `projectTitle`, `targetHours`, `status`).
- **Prohibited Data:** Vendors NEVER receive candidate KYC documents, masked/unmasked bank details, phone numbers, email addresses, or private profiles.

## 2. Corporate Client Portal (`/corporate/dashboard`)
- **Backend:** `getCorporatePortalData` and `submitCorporateProjectBrief` enforce strict multi-tenant isolation (`corporateClientUid === auth.uid`).
- **Data Isolation:** Corporate users see ONLY their own company profile, their own projects, aggregated non-PII workforce summaries per project, and their own project brief submissions (`corporate_project_requests`). Cross-company reads return `permission-denied`.

## 3. HR Screening Portal (`/hr/dashboard`)
- **Backend:** `getHrCandidateQueue` and `saveHrCandidateReview` require `hr`, `admin`, or `super_admin` Custom Claims.
- **Least-Privilege Scope:** HR views non-sensitive registration profiles, updates screening notes & `contactVerified`, and executes ONLY HR-authorized lifecycle transitions (`Registration Pending -> HR Verification -> KYC Pending / Rejected`).
- **Strict Exclusions:** HR is denied access to `candidate_private`, `kyc_*`, `candidate_bank_*`, `wallet_*`, `withdrawal_requests`, `company_receivables`, `system_config`, and `audit_logs` at both Firestore Rules and Cloud Functions layers.
