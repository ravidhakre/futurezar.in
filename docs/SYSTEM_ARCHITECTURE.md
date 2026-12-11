# FutureZar — Complete System Architecture

**Brand:** FutureZar (`futurezar.ai`)  
**Firebase Project ID:** `futurezar-b9ba2`  
**Frontend:** React 18 + Vite 6 + Tailwind CSS + React Router DOM + Lucide Icons + Recharts + Framer Motion  
**Static Hosting Target:** GoDaddy / Hostinger cPanel static deployment (`dist/`)  
**Backend:** Firebase Native (Firebase Authentication, Cloud Firestore, Firebase Storage, Cloud Functions v2 TypeScript, App Check, Security Rules)

---

## 1. High-Level Architecture

- **Public Corporate Website:** Static SPA served on cPanel (`Home`, `About`, `Solutions`, `Industries`, `How It Works`, `Training & Projects`, `Corporate Solutions`, `Become a Vendor`, `Careers`, `FAQs`, `Data Protection`, `Contact`, `Privacy Policy`, `Terms & Conditions`). Zero misleading income or employment guarantees.
- **Multi-Role Workforce Portals:**
  - **Candidate Portal (`/candidate/*` — 17 routes):** Profile, KYC Upload, Bank/UPI, Dynamic Agreements + Email OTP, Training Dashboard, My Projects, Recording App Access, Tutorials, Daily/Weekly Work Reports, Earnings, Wallet, Withdrawals, Notifications, Support, App Download.
  - **HR Screening Portal (`/hr/dashboard`):** Registration queue, contact verification, screening notes, HR-permitted lifecycle transitions, verification history (zero access to unmasked KYC, bank vaults, or financial ledgers).
  - **Vendor Partner Portal (`/vendor/dashboard`):** Strictly isolated vendor profile, assigned projects, non-PII team roster summaries, notices.
  - **Corporate Client Portal (`/corporate/dashboard`):** Strictly tenant-isolated company profile, own projects, aggregated QA/workforce summaries, project brief submission.
  - **Management / Admin / Super Admin Portal (`/management/dashboard`):** Unified operations console with strict role distinction between `management`, `admin`, and `super_admin` enforced server-side.
- **Trusted Backend (`functions/src/` — 66 Cloud Functions v2 Callables):**
  - Every privileged, financial, KYC, Bank/UPI, Agreement, Training, Project, Wallet, Withdrawal, HR, Vendor, Corporate, Support, and System Config write executes strictly inside server-side Cloud Functions using Firebase Admin SDK with independent Custom Claim verification (`resolveLiveAuthContext(request, true)`).
  - **App Check Enforcement Policy (`appCheckPolicy.ts`):** Controlled via `FIREBASE_ENFORCE_APP_CHECK=true` for production enforcement while allowing automated local Firebase Emulator testing.

---

## 2. Security & Isolation Pillars

1. **Authentication Authority:** Firebase Auth Custom Claims (`request.auth.token.role`) exclusively — assigned only via Admin SDK (`roles.ts`), never self-assigned from clients.
2. **Deny-by-Default Data Access:** `firestore.rules` and `storage.rules` both enforce default-deny (`allow read, write: if false`).
3. **Cryptographic Vault & OTP Controls:**
   - Bank/UPI private vault (`candidate_bank_private`) enforces AES-256-GCM KMS envelope encryption (`kmsEnvelopeService.ts`) — fails closed if KMS is unconfigured.
   - Agreement Email OTP uses `AGREEMENT_OTP_HMAC_PEPPER` (Firebase Secret Manager) + per-challenge random salt (`hmac-sha256-peppered-v1`) with constant-time comparison (`crypto.timingSafeEqual`).
4. **Immutable Forensic Trail:** Every sensitive read or mutation writes an immutable `audit_logs` record (server-append-only, readable only by `super_admin`), with strict PII/secret redaction.
