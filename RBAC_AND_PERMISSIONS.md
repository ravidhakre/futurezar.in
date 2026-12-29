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

---

## 5. Stage 3 — Careers & Recruitment RBAC Matrix

| Action / Resource | Public (Unauth) | Candidate / Vendor / Corporate | Non-Admin Staff (HR / QC / Employee) | Admin / Super Admin |
|---|---|---|---|---|
| View `Published` Job Openings (`/careers`, `/careers/:slug`) | Allow | Allow | Allow | Allow |
| View `Draft` / `Closed` / `Archived` Jobs | Deny | Deny | Deny | Allow |
| Request/Verify Email OTP & Upload Resume + Submit Application | Allow (OTP + Rate-Limited) | Allow (OTP + Rate-Limited) | Allow (OTP + Rate-Limited) | Allow |
| Create / Edit / Publish / Unpublish / Close / Archive / Duplicate Jobs | Deny | Deny | Deny | Allow |
| Permanently Delete Empty `Draft` Job (`applicationCount == 0`) | Deny | Deny | Deny | Allow (Strictly Blocked if Published or Apps > 0) |
| View Applications, Private Internal Notes & Status Timeline | Deny | Deny | Deny | Allow |
| Update Application Status & Add Private Internal Notes | Deny | Deny | Deny | Allow (Audited Worker API) |
| Generate Short-Lived Signed Resume Preview/Download URL (≤180s) | Deny | Deny | Deny | Allow (Mandatory Audit Log) |
| Export Applications CSV & Clean Abandoned Temp Resumes | Deny | Deny | Deny | Allow |
| Direct Client Read/Write of OTPs, Upload Sessions, Locks, Audit Logs | Deny | Deny | Deny | Read Audit Logs Only (Writes Worker-Only) |

---

## 6. Stage 4 — Client Marketplace, Quotations & Meetings RBAC Matrix

| Action / Resource | Unauth / Candidate / Vendor / Pending Client | Approved & Active Corporate Client | Non-Admin Staff | Admin / Super Admin |
|---|---|---|---|---|
| Browse `Published` Datasets & `Active` Categories | Deny (`403`) | Allow | Deny (`403`) | Allow |
| View `Draft` / `Archived` Datasets or Samples | Deny | Deny (`404`) | Deny | Allow |
| Authorize Private B2 Sample Preview (`<=180s` URL) | Deny (`403`) | Allow (Audited, Published Only) | Deny (`403`) | Allow (Audited) |
| Submit & View Own Dataset Inquiries (No `internalNotes`) | Deny (`403`) | Allow (Own `clientUid` Only) | Deny (`403`) | Allow (All + Notes) |
| View Own Sent Quotations & Respond (`accept`/`reject`/`clarification`) | Deny (`403`) | Allow (Own `clientUid` Only, Non-Draft, Explicit Confirm) | Deny (`403`) | Read All / Manage |
| Manage Categories, Datasets, Samples, Inquiry Status, Quotations & Revisions | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow (Worker Audited) |
| Fetch Calendly Booking Config (`trackingToken`) & Own Meetings | Deny (`403`) | Allow (Own `clientUid` Only) | Deny (`403`) | Allow |
| View All Meetings, Post-Call Outcomes & Calendly Settings | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow |
| Direct Client Firestore Writes on Inquiries, Quotations, Versions, Meetings, Webhooks, Audit Logs | Deny | Deny | Deny | Deny (Worker Service Account Only) |

---

## 7. Stage 5 — Payments, Refunds, Paid Entitlements & Private Deliverables RBAC Matrix

| Action / Resource | Unauth / Candidate / Vendor / Pending Client | Approved & Active Corporate Client | Non-Admin Staff (HR / QC / Employee) | Admin / Super Admin |
|---|---|---|---|---|
| Create Order from Own Accepted Quotation (`POST /api/payments/orders`) | Deny (`403`) | Allow (Own Accepted Snapshot Only) | Deny (`403`) | Allow |
| Verify Payment via Server Status Check (`POST /api/payments/orders/:id/verify`) | Deny (`403`) | Allow (Own Order Only; Server Queries Provider) | Deny (`403`) | Allow |
| Submit Refund Request & View Own Orders / Payments / Entitlements / Download Logs | Deny (`403`) | Allow (Own `clientUid` Only; Sanitized Worker Views) | Deny (`403`) | Allow (All Records) |
| Request Short-Lived Private B2 Deliverable Download URL (`<=180s`) | Deny (`403`) | Allow (ONLY Active, Non-Expired, Within Quota, Paid Entitlement) | Deny (`403`) | Allow (Audited) |
| Upload / Manage Private Deliverables (`marketplace/deliverables/...`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow (Worker Audited) |
| Manage Entitlements (Revoke / Suspend / Extend / Quota), Refunds, Reconciliation & Gateway Status | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow (Worker Audited) |
| Direct Client Firestore Read on `marketplace_deliverables`, `client_orders`, `client_payments`, `dataset_entitlements`, `dataset_download_logs`, `refund_requests`, `payment_reconciliation_records`, `payment_audit_logs` | Deny | Deny (Must Use Sanitized Worker APIs) | Deny | Allow Read Only |
| Direct Client Firestore Write on All 9 Stage 5 Collections (incl. `payment_webhook_events`) | Deny | Deny | Deny | Deny (Worker Service Account Only) |
| Public Webhook Receiver (`POST /api/payments/webhook/:provider`) | Cryptographic Provider Signature Required (`401`/`503` Otherwise) | N/A | N/A | N/A |

---

## 8. Stage 6 — Candidate Finance, PAN/Bank KYC & Payouts RBAC Matrix

| Action / Resource | Unauth / Corporate / Vendor | Candidate (Own UID Only) | Ordinary Staff (HR / QC / Employee) | General Admin (`admin`) | Active Finance (`finance_executive`) / Super Admin |
|---|---|---|---|---|---|
| View Own Wallet Summary, Masked PAN/Bank & Withdrawal Eligibility | Deny (`403`) | Allow (Own UID Only) | Deny (`403`) | Deny | Allow (Own) |
| Submit / Resubmit Own PAN or Bank Details (When Resubmittable) | Deny (`403`) | Allow (Own UID Only) | Deny (`403`) | Deny | Allow (Own) |
| Request Withdrawal (Server-Verified Eligibility ≥ ₹1,000) | Deny (`403`) | Allow (Own UID Only) | Deny (`403`) | Deny | Allow (Own) |
| Modify Own Wallet Balance or Approve/Mark Paid Own Withdrawal | Deny | **Deny** (`firestore.rules` + Worker) | Deny | Deny | Super Admin / Authorized Finance Only |
| View Masked PAN/Bank Queues & Review (Approve / Reject / Resubmit) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow (Masked Only) | Allow |
| Reveal Full Sensitive PAN / Bank Account (`POST /api/admin/candidate-finance/kyc-reveal/:uid`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | **Deny (`403`)** (Requires Explicit Finance KYC Scope) | Allow (Mandatory Audit Reason Logged First) |
| Transition Withdrawals, Initiate Provider Payout, Reconcile, Safe Retry | Deny (`403`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allow |
| Update Candidate Finance Policy (`system_config/candidate_finance_policy`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | **Super Admin Only** |
| Direct Firestore Writes on All 6 Stage 6 Collections (`kyc_uniqueness_locks`, `candidate_payout_webhook_events`, etc.) | Deny | Deny | Deny | Deny | Deny (Worker Service Account Only) |

---

## 9. Stage 7 — Unified 15-Module × 9-Role RBAC Matrix (`src/lib/adminRbacMatrix.js` + `adminCommandCenterService.js`)

| Role Key | Authority Source | Allowed Command Center Modules | Sensitive KYC Reveal | Client Payments / Candidate Finance | Unified Audit Logs |
|---|---|---|---|---|---|
| `super_admin` | Firebase Custom Claim ONLY | All 15 modules (`security_audit_logs` immutable: no delete/edit) | **Allow** (Audited) | Full | Full Read / Export |
| `admin` / `management` | Firebase Custom Claim | Operational modules (View/Approve/Manage per module) | **Deny** (Masked Only) | View / Operational | Read |
| `staff_admin_scoped` | `staff_profiles` (`admin` without Firebase claim) | Scoped operational view (`overview`, `candidates`, `hr_staff`, `work_reports`, `dataset_tasks`, `careers`) | **Deny** | **Deny** | **Deny** |
| `finance_executive` | `staff_profiles` (`ACTIVE`) | `overview`, `candidates`, `work_reports`, `orders_payments` (view), `candidate_finance`, `kyc_verification`, `security_audit_logs` (finance/payments only) | **Allow** (Explicit Scope + Audited) | Candidate Finance Full / Client Payments View | Finance & Payment Logs Only |
| `hr` (`hr_manager`/`hr_executive`) | `staff_profiles` (`ACTIVE`) | `overview`, `candidates` (assigned `assignedStaffUid`/`assignedHrUid` only), `hr_staff`, `work_reports`, `careers` | **Deny** | **Deny** | **Deny** |
| `support_executive` | `staff_profiles` (`ACTIVE`) | `overview`, `candidates` (view), `work_reports` (view) | **Deny** | **Deny** | **Deny** |
| `quality_analyst` | `staff_profiles` (`ACTIVE`) | `overview`, `dataset_tasks` (assigned QC queue only) | **Deny** | **Deny** | **Deny** |
| `candidate` / `vendor` / `corporate` | Isolated Portals | **None** (`0/15` Admin modules; HTTP `403` on all `/api/admin/*`) | **Deny** | **Deny** | **Deny** |
