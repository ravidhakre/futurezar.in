# FutureZar — Recommended Implementation Roadmap & Execution Order

**Strategy:** Sequence phases strictly by **real technical dependencies** (not blindly 1→10) so shared infrastructure (live Firestore rules, Email OTP/dispatch, Payment Gateway webhooks) is built ONCE and reused cleanly by Careers, Client Marketplace, and Contributor PAN Retry without rework.

---

## Recommended Execution Order

### Step 0 — Immediate Unblock (Before Phase 1 Code Starts)
- **Action:** Owner deploys the already-verified local `firestore.rules` and `firestore.indexes.json` to `futurezar-b9ba2` (`npx firebase-tools deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2`).
- **Why First:** Immediately resolves production `Missing or insufficient permissions` on Candidate My Recording Tasks, new Candidate registration persistence (including international phone & `customIndustry`), and Root Super Admin recording task creation.
- **Decisions Needed from Owner:**
  1. Confirm canonical email domain: `thefuturezar.ai` (`contact@thefuturezar.ai`, `no-reply@thefuturezar.ai`, `finance@thefuturezar.ai`) vs `futurezar.ai`.
  2. Confirm whether Pricing CTA Customers enter `/corporate/dashboard` immediately after email verification (for Sample Data + Inquiries only, with full datasets strictly gated by payment + entitlement).

---

### Stage 1 — Phase 1 (Public Website Enhancements) + Phase 4 Remainder (Universal Strong Password & Phone Consistency)
- **Zero External API Blockers** — can ship immediately after Phase 0 sign-off!
- **Deliverables:**
  1. New `/pricing` page (`Sample Data`, `Pilot Collections`, `Enterprise Programs`) + `Pricing` top nav item + Pricing CTA → Client registration flow.
  2. Footer update: `contact@thefuturezar.ai`, 5 social icons (`Instagram`, `X`, `YouTube`, `Facebook`, `LinkedIn`) backed by Admin-editable `public_site_config/footer`.
  3. Remove all public exposure of `admin@futurezar.ai` / `admin@thefuturezar.ai` (`ContactPage.jsx`, etc.).
  4. Completely remove `Preview Vendor Dashboard` from `BecomeVendorPage.jsx` AND remove public Vendor dashboard preview links from `HowItWorksPage.jsx`.
  5. Update `HowItWorksPage.jsx` Vendor step from `Manage Shifts & Attendance` → `Manage Your Team`.
  6. Apply identical 5-rule strong password checklist & international mobile input to `VendorRegistrationForm`, `CorporateRegistrationForm`, `ResetPasswordPage`, and Profile Change Password.
- **Verification:** Unit tests + responsive desktop/mobile browser verification + `npm run build`.

---

### Stage 2 — Phase 6 Foundation (Professional Email System & Worker Email Gateway)
- **Why Before Phase 2 & Phase 3:** Careers Email OTP (Phase 3), Client registration/quotations/meeting confirmations/payment receipts/dataset access notices (Phase 2), and Finance escalation emails (Phase 7) ALL depend on the centralized email dispatcher and templates!
- **Owner Input Requested When Starting Stage 2:** Preferred transactional email provider (Resend / ZeptoMail / Postmark / Brevo) + API key (set as Cloudflare Worker secret) + DNS SPF/DKIM/DMARC verification.
- **Deliverables:**
  - Worker email dispatcher supporting `no-reply@thefuturezar.ai`, `contact@thefuturezar.ai`, `finance@thefuturezar.ai`.
  - All 15 responsive multilingual HTML email templates + `email_templates` + `email_dispatch_logs`.
  - Admin Email Template & Provider Status panel (secrets masked).

---

### Stage 3 — Phase 3 (Careers & Recruitment Management)
- **Why Before Full Marketplace Payments:** Self-contained vertical slice that exercises Worker Email OTP, private B2 resume upload/signed download, and Admin recruitment review without waiting on Payment Gateway credentials.
- **Deliverables:**
  - Admin Job CRUD (`career_jobs`: Create, Edit, Publish/Unpublish, Archive, Delete Unpublished).
  - Live Public `/careers` page with `View More` full description & `Apply Now`.
  - Application form (international mobile, LinkedIn URL, Experience, PDF/DOCX Resume upload) + mandatory server-verified 6-digit Email OTP (`career_otp_challenges`) + `career_applications`.
  - Admin Applications Manager (status pipeline: New → Under Review → Shortlisted → Interview Scheduled → Selected / Rejected + signed resume download).

---

### Stage 4 — Phase 2A & 2B (Client Data Marketplace, Sample Library, Inquiries, Quotations & Calendly)
- **Owner Input Requested for 2B (Calendly):** Calendly scheduling URL + optional Personal Access Token & Webhook Signing Key.
- **Deliverables:**
  - Upgraded Client Portal (`/corporate/dashboard`) replacing legacy mocks with 14 live sections: Overview, Available Sample Datasets, Categories, Demo Videos/Images (short-lived B2 signed demo URLs), Dataset Details, My Inquiries, Meeting Bookings (Calendly), Purchase History, Payment History, Purchased Datasets, Download Center, Company Profile, Support.
  - Admin Sample Dataset Library, Category Pricing Rules (no hardcoded pricing), Customer Inquiries (11-status workflow + messaging), Quotation Builder (hours, price/hr, bulk/pilot/enterprise discounts, tax, currency, validity, terms), and Meeting Tracker.

---

### Stage 5 — Phase 2C (Payment Gateway Webhooks + Private B2 Dataset Allocation & Signed Downloads)
- **Owner Input Requested When Starting Stage 5:** Approved payment gateway (Razorpay / Cashfree / Stripe) API keys & webhook signing secret.
- **Deliverables:**
  - Worker `/api/payments/create-order` & `/api/payments/webhook` (HMAC signature verification, `payment_webhook_events` idempotency, atomic `PAID_VERIFIED` update).
  - Admin Dataset Deliverable Upload (`marketplace_dataset_files` → private B2 `marketplace/deliverables/...`), Entitlement Allocation & Revocation (`dataset_entitlements`), Download Limits & Access Expiry, Version Tracking, and immutable `dataset_download_logs`.
  - Anti-IDOR Customer Download endpoint `/api/marketplace/download/:entitlementId/:fileId`.

---

### Stage 6 — Phase 7 (Contributor Profile Audit, Mandatory PAN Verification + ₹5 Paid Retry, Bank Verification & Admin API Config)
- **Why After Stage 5:** Reuses the exact server-verified Payment Gateway webhook infrastructure from Stage 5 for the ₹5 PAN retry fee!
- **Owner Input Requested When Starting Stage 6:** Approved PAN Verification API & Bank Account Verification API credentials (stored strictly as Cloudflare Worker secrets).
- **Deliverables:**
  - Contributor editable Recording Device + immutable `candidate_profile_audit` history.
  - Mandatory PAN verification gate for payouts + ₹1,000 minimum withdrawal preserved.
  - Worker `/api/verification/pan/verify` (1st attempt free; attempts 2–5 require server-verified ₹5 retry order; network/provider errors never charge or consume attempts).
  - Worker `/api/verification/bank/verify` (separate 5-attempt cap).
  - Hard lockout after 5 attempts + `finance@thefuturezar.ai` escalation notice.
  - Admin PAN & Bank Verification Configuration & Error Logs panel.

---

### Stage 7 — Phase 8 (Super Admin Command Center Consolidation & Exact Metric Navigation)
- **Deliverables:**
  - Consolidate all 20 Super Admin modules into clear color-coded sidebar groups with RBAC enforcement.
  - Wire EVERY overview KPI card (Candidates, Pending Verification, Staff, HR Tasks, KYC, Support, Client Inquiries, Pending Payments, Dataset Downloads, Open Jobs/Applications) to exact destination tab + matching filter with 1:1 count parity.

---

### Stage 8 — Phase 5 (Complete App-Wide Multilingual Coverage & Completeness Gate)
- **Why After Feature UIs Stabilize:** Performing full key extraction and translation across Public Website, Client, Vendor, Staff, Admin, and Careers once all new screens exist prevents repeated re-translation churn!
- **Deliverables:**
  - Zero hardcoded untranslated UI strings across all portals & website pages.
  - Admin Country & Language Management (`public_site_config/countries_languages`).
  - Automated translation completeness check script (`scripts/check-i18n-completeness.mjs`) verifying key parity before deployment.

---

### Stage 9 — Phase 9 & Phase 10 (Security Hardening, IDOR Audit & Full Acceptance Suite)
- **Deliverables:**
  - Full Firestore Emulator security test expansion for every new collection.
  - Worker unit & negative security tests (IDOR, replay webhooks, forged OTP, attempt cap bypass, unauthorized downloads).
  - Complete end-to-end Contributor, Client, Careers, Admin & Multilingual acceptance verification + documentation refresh.
