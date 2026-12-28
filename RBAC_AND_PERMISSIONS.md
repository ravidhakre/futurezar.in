# FutureZar — RBAC & Permissions Architecture

**Authority Model:** Server-issued Firebase Auth Custom Claims (`request.auth.token.role`) + Super-Admin-authored `staff_profiles/{uid}` (`status == 'ACTIVE'`, strictly Super-Admin-write-only in `firestore.rules`). Client-editable documents (`users/{uid}`, `candidates/{uid}`, `customer_profiles/{uid}`) are **NEVER** trusted for role escalation.

---

## 1. Canonical Platform Roles

| Role Key | Portal Route | Provisioning Method | Authority Source |
|---|---|---|---|
| `super_admin` | `/super-admin/dashboard` | Admin SDK bootstrap script (`scripts/bootstrap-super-admin.mjs`) | Firebase Auth Custom Claim ONLY (`role == 'super_admin'`) |
| `admin` / `management` | `/management/dashboard` | Super Admin provisioned | Custom Claim or `staff_profiles/{uid}` |
| `hr_manager` / `hr_executive` / `hr` | `/hr/dashboard` | Super Admin provisioned | Custom Claim or `staff_profiles/{uid}` |
| `team_leader` | `/team-leader/dashboard` | Super Admin provisioned | Custom Claim or `staff_profiles/{uid}` |
| `quality_analyst` | `/employee/dashboard` (QC Workspace) | Super Admin provisioned | `staff_profiles/{uid}` (`staffRole == 'quality_analyst'`) |
| `finance_executive` | `/employee/dashboard` (Finance Scope) | Super Admin provisioned | `staff_profiles/{uid}` (`staffRole == 'finance_executive'`) |
| `support_executive` / `operations_executive` / `field_executive` / `employee` | `/employee/dashboard` | Super Admin provisioned | `staff_profiles/{uid}` |
| `vendor` | `/vendor/dashboard` | Public registration → Email verify → Super Admin approval → Verified activation | Custom Claim or `approved_vendors/{uid}` (`APPROVED` + `ACTIVE` + `emailVerified`) |
| `vendor_applicant` | `/vendor/status` | Public Vendor registration (pending approval) | `vendor_applications` (`applicantUid == uid`) |
| `corporate` / `customer` | `/corporate/dashboard` (Client Portal & Marketplace) | Public Client registration (from Pricing CTA or `/register?role=corporate`) → Mandatory Email Verification | `customer_profiles/{uid}` (`ACTIVE` + `emailVerified`) or `approved_corporate_clients/{uid}` |
| `corporate_applicant` | `/corporate/status` | Legacy enterprise workforce approval flow (if pending) | `corporate_applications` (`applicantUid == uid`) |
| `candidate` (default public contributor) | `/candidate/dashboard` | Public Contributor registration → Mandatory Email Verification | Default (`tokenRole() == null` or `role == 'candidate'`) |

> **Critical Client Onboarding Distinction (Phase 1.1 & Phase 2):**
> - Every verified Customer (`emailVerified == true`) gains **immediate read-only Sample Marketplace & Inquiry access** in the Client Dashboard so Pricing CTA visitors can explore permitted sample demos, submit purchase inquiries, and book Calendly meetings.
> - **Restricted full datasets & downloads remain 100% locked** unless a server-verified `payment_orders` (`PAID_VERIFIED`) AND an active `dataset_entitlements` record exist for that exact `customerUid` + `datasetId`.

---

## 2. Granular Permission Matrix

| Module / Capability | Public | Candidate | Customer | Vendor | HR Staff | QC Staff | Finance Staff | Admin / Mgmt | Super Admin |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Public Website, Pricing, Published Careers | Read | Read | Read | Read | Read | Read | Read | Read | Read / Config |
| Job Application (OTP-Verified) | Create (via Worker) | Create (via Worker) | Create (via Worker) | — | Read / Review | — | — | Read / Review | Full CRUD |
| Contributor Profile (Own Editable Fields) | — | Read / Edit | — | — | Read Assigned | Read Assigned | Read Payouts | Read / Notes | Full |
| Contributor PAN / Bank Verification (≤5 attempts) | — | Submit Own (Worker) | — | — | — | — | Read Logs / Escalation | — | Full + API Config |
| Contributor Wallet & Withdrawal (≥ ₹1,000) | — | Read Own / Request | — | — | — | — | Review / Disburse | Read | Full |
| Dataset Projects & Tasks (`dataset_projects`, `dataset_tasks`) | — | Read Assigned Only | — | — | — | Read Assigned | — | — | **Full CRUD** |
| Recording & B2 Video Upload | — | Assigned Tasks Only | — | — | — | — | — | — | View / Manage |
| Video QC Review (`APPROVE` / `REJECT` / `REVISION`) | — | Read Own Result | — | — | — | Assigned Queue Only | — | — | Full + Bulk Assign |
| Dataset Library & Export | — | — | — | — | — | — | — | — | **Full** |
| Marketplace Sample Datasets (Demos) | — | — | Browse Published + Signed Demo | — | — | — | — | Read | **Full CRUD** |
| Customer Inquiries & Messages | — | — | Own Only | — | — | — | Read | Read / Respond | **Full** |
| Quotations & Category Pricing Rules | — | — | Read Own Sent | — | — | — | Draft / Send | Read | **Full CRUD** |
| Payment Orders & Webhook Verification | — | Pay Own ₹5 Retry | Pay Own Order | — | — | — | View / Reconcile | Read | Full (Webhook-Verified Only) |
| Paid Dataset Entitlements & Signed Downloads | — | — | **Entitled Files Only** | — | — | — | Read | Read | Allocate / Revoke / Logs |
| Email Templates, Provider & Verification API Config | — | — | — | — | — | — | — | — | **Super Admin Only** |
| Audit Logs (`audit_logs`, `dataset_download_logs`, etc.) | — | — | Own Download History | — | — | — | Finance Logs | Read | Read All (Immutable) |

---

## 3. Root Super Admin Task Creation & Candidate Visibility Verification

1. **Candidate Registration Visibility (Phase 8.2):**
   - `firestore.rules` permits `candidates/{candidateId}` `allow create` when `isOwner(candidateId) && (isCandidate() || tokenRole() == null) && request.resource.data.email.lower() == request.auth.token.email.lower()` regardless of `emailVerified`, while strictly enforcing `hasNoProtectedKeys(...)` and `hasOnlyKeys(...)`.
   - Super Admin (`isSuperAdmin()` via Custom Claim `role == 'super_admin'`) has unrestricted read access to `candidates` and views newly registered contributors immediately across `All Candidates`, `Pending Verification`, `Verified Candidates`, and `Rejected / Suspended`.
2. **Dataset Task Creation Permission Chain (Phase 8.2):**
   - `dataset_projects` and `dataset_tasks` allow `create`, `update`, and status transitions (`ACTIVE` / `PAUSED` / `CLOSED`) strictly for `isSuperAdmin()` (and explicitly authorized admins where configured).
   - Normal staff (`hr_executive`, `quality_analyst`, `employee`) and candidates are **strictly denied** creating, modifying, or deleting projects or tasks.
   - **Action Required:** Deploy the verified local `firestore.rules` to `futurezar-b9ba2` to eliminate the legacy production rules drift causing `Missing or insufficient permissions`.
