# FutureZar — Dynamic Agreement Management Architecture (Phase 2B-2 Module B)

**Project ID:** `futurezar-b9ba2`  
**Core Requirement:** Agreement content is NEVER hardcoded in React components or Cloud Functions as authoritative legal text. Administrators manage templates, structured clauses, applicability, versions, publication, and archival dynamically.

---

## 1. Firestore Collections

1. **`agreement_templates/{agreementId}`:** Stable agreement metadata (`agreementId`, `title`, `agreementType`, `description`, `language`, `applicability`, `effectiveDate`, `expiryDate`, `activeVersionId`, `activeVersionNumber`, `latestVersionId`, `latestVersionNumber`, `latestVersionSequence`, `status`, `createdBy`, `updatedBy`, `createdAt`, `updatedAt`, `publishedAt`, `archivedAt`).
2. **`agreement_versions/{versionId}`:** Separate immutable version records (`versionId`, `agreementId`, `versionNumber`, `versionSequence`, `title`, `agreementType`, `description`, `contentBody`, `clauses[]`, `effectiveDate`, `expiryDate`, `language`, `applicability`, `contentHash` SHA-256, `status`, `createdBy`, `updatedBy`, `createdAt`, `updatedAt`, `publishedAt`, `archivedAt`).
3. **`candidate_agreement_acceptances/{candidateUid}_{versionId}`:** Append-only immutable candidate acceptance records storing exact `agreementSnapshot`, `contentHash`, `versionNumber`, `acceptedAt`, `otpVerificationStatus`, `challengeId`, `acceptanceStatus`, `idempotencyKey`, and `auditMetadata`.
4. **`agreement_acceptance_challenges/{challengeId}`:** Server-only (`allow read, write: if false`) short-lived OTP challenges storing peppered, salted HMAC-SHA256 `otpHash` (`hashAlgorithm: 'hmac-sha256-peppered-v1'`, keyed with Firebase Secret Manager `AGREEMENT_OTP_HMAC_PEPPER` + per-challenge `salt`; never plaintext OTP or pepper), `salt`, `expiresAt` (5 min), `cooldownUntil` (60s), `attemptCount`, `maxAttempts` (5), `consumed`, `status`.
5. **`agreement_admin_history/{historyId}`:** Immutable log of Admin CRUD/version actions.

---

## 2. Supported Agreement Types & Applicability
- Types: `Candidate Work Agreement`, `Confidentiality Agreement`, `Data Protection Agreement`, `Training Agreement`, `Project-Specific Agreement`, `Additional Terms Agreement`.
- Admin configures per agreement/version:
  - `applicability.roles` (e.g., `['candidate']`)
  - `applicability.projectIds` (empty = all projects; populated = project-scoped only)
  - `applicability.mandatory` (boolean)
  - `applicability.requireReacceptanceOnNewVersion` (boolean)
  - `effectiveDate` and optional `expiryDate`
- Server-side `getCandidateApplicableAgreements` authoritatively computes which published versions apply to each candidate — never trusting client-supplied version IDs.

---

## 3. Stored XSS Prevention
- All agreement titles, descriptions, bodies, and structured clauses pass through `sanitizeStructuredText()` rejecting `<script>`, `<iframe>`, `javascript:`, inline `on*=` event handlers, and stripping angle brackets.
- React renders structured plain-text clauses directly without `dangerouslySetInnerHTML`.

---

## 4. Admin CRUD Callables (`admin` / `super_admin` ONLY)
- `createAgreementDraft` (`AGREEMENT_CREATED`)
- `updateAgreementDraft` (`AGREEMENT_EDITED` — strictly DRAFT only; rejects PUBLISHED/ARCHIVED)
- `createAgreementVersion` (`AGREEMENT_VERSION_CREATED` — minor `v1.1` or major `v2.0`)
- `publishAgreementVersion` (`AGREEMENT_PUBLISHED` — freezes version as immutable)
- `archiveAgreement` (`AGREEMENT_ARCHIVED` — preserves all versions and acceptances)
- `deleteAgreementDraft` (`AGREEMENT_DRAFT_DELETED` — strictly unused DRAFTs only; blocks published/accepted versions)
- `listAdminAgreements` & `getAdminAgreementDetail`
