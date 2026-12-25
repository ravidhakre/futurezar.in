# FUTUREZAR — FIRESTORE PERMISSION ERROR INVESTIGATION & AUDIT

**Firebase Project ID:** `futurezar-b9ba2`  
**Audit Date:** 2026-12-25  
**Scope:** Root-cause investigation of production `Missing or insufficient permissions.` (Super Admin Create Dataset Project) and Candidate Portal `Sync Issue` (`My Recording Tasks`), plus complete security rules, custom claims, role matrix, and composite index verification.  
**Deployment Status:** Local audit and local rule/index fixes ONLY. **No rules published, no indexes deployed, no production data modified, no Git commit/push executed.**

---

## 1. Executive Summary

Both observed production failures trace directly to **one primary deployment gap** plus **two secondary local hardening defects** uncovered during Firestore Emulator verification:

| # | Symptom Observed | Primary Root Cause | Severity | Status |
|---|---|---|---|---|
| **1** | Super Admin **Create Dataset / Client Project** fails with `Missing or insufficient permissions.` | Live Firebase project `futurezar-b9ba2` is still running an older pre-Phase 2 `firestore.rules` ruleset (lacking all 11 Phase 1–5 collections including `dataset_projects`). Writes fall through to `match /{document=**} { allow read, write: if false; }`. | **CRITICAL (Production Blocker)** | **Pending Manual Rules Deploy** |
| **2** | Candidate Portal **My Recording Tasks** displays `Sync Issue` while the main Candidate Portal header shows `Live` | Same older deployed ruleset lacks `match /dataset_task_assignments/{assignmentId}`. Candidate's `onSnapshot` query falls through to default-deny `permission-denied`, causing `useRealtimeBundle` to emit `syncStatus = 'error'` (`Sync Issue`). | **CRITICAL (Production Blocker)** | **Pending Manual Rules Deploy** |
| **3** | Candidate opening **Recording Studio** before first submission triggered a silent `permission-denied` on `dataset_video_submissions/{assignmentId}` | Local `firestore.rules` required `resource != null && resource.data.candidateUid == uid()` on `allow read`, which denied `getDoc` when the submission doc did not yet exist (`resource == null`). | **MEDIUM (Local Rule Defect)** | **FIXED LOCALLY & EMULATOR-VERIFIED** |
| **4** | Local `firestore.rules` still carried a stale header `Phase 2A ... (LOCAL DRAFT) / DO NOT DEPLOY TO PRODUCTION` and `firestore.indexes.json` missed 3 `dataset_video_submissions` indexes | Header comment was never updated across Phases 2–6; Dataset Library queries with `qcStatus === 'ALL'` + `projectId`/`ownershipType` required 3 additional composite indexes. | **MEDIUM (Config / Index Defect)** | **FIXED LOCALLY & EMULATOR-VERIFIED** |

---

## 2. Exact Failing Operations & Rule Comparison

### Failure A — Super Admin Creating a Dataset Project

- **UI Action:** Super Admin → `Dataset Projects & Tasks` → `New Project` → Submit (`Cut the Veg`, `FUTUREZAR_OWNED_DATASET`)
- **Service Function:** `createDatasetProject(input)` in `src/services/datasetProjectsService.js` (lines 280–332)
- **Exact Firestore Operation:**
  1. `addDoc(collection(db, 'dataset_projects'), payload)` (auto-generated `{projectId}`)
  2. Followed by non-blocking `addDoc(collection(db, 'platform_activity_logs'), ...)` (`logPlatformActivity` catches errors silently, so the thrown UI error comes strictly from step 1)
- **Collection / Document Path:** `/dataset_projects/{projectId}` (`create`)
- **Exact Fields Written (17 keys):**
  `name`, `description`, `category`, `language`, `instructions`, `ownershipType`, `ownerName`, `ownerOrganization`, `ownerEmail`, `recordingRequirements`, `deadline`, `status`, `createdByUid`, `createdByEmail`, `updatedByUid`, `createdAt`, `updatedAt`
- **Expected Role / Claim:** `request.auth.token.role in ['admin', 'super_admin']` (verified Super Admin custom claim `{ role: 'super_admin' }`)
- **Local `firestore.rules` Condition (`match /dataset_projects/{projectId}`):**
  ```firestore
  allow create: if isAdminOrAbove()
    && request.resource.data.ownershipType in ['CLIENT_PROJECT', 'FUTUREZAR_OWNED_DATASET']
    && request.resource.data.status in ['DRAFT', 'ACTIVE', 'PAUSED', 'CLOSED']
    && request.resource.data.createdByUid == uid()
    && hasOnlyKeys([
      'name', 'description', 'category', 'language', 'instructions',
      'ownershipType', 'ownerName', 'ownerOrganization', 'ownerEmail',
      'recordingRequirements', 'deadline', 'status', 'createdByUid',
      'createdByEmail', 'updatedByUid', 'createdAt', 'updatedAt'
    ]);
  ```
- **Exact Payload vs Rule Match:** **17/17 keys match identically.** Verified via `addDoc` in Firestore Emulator (`tests/security/datasetProjects.rules.test.js`) → **PASS**.
- **Root Cause on Live Production:** `dataset_projects` did not exist in the older ruleset deployed to `futurezar-b9ba2` (pre-commit `bc75006`), so Firestore evaluated the catch-all `match /{document=**} { allow read, write: if false; }`.

### Failure B — Candidate Portal `My Recording Tasks` (`Sync Issue`)

- **UI Route:** `/candidate/tasks` (`CandidateRecordingTasksPage.jsx`, lines 50–67)
- **Exact Firestore Operation:**
  ```js
  onSnapshot(
    query(
      collection(db, 'dataset_task_assignments'),
      where('candidateUid', '==', authUid),
      limit(150)
    )
  )
  ```
- **Collection / Document Path:** `/dataset_task_assignments` (`list`)
- **Expected Role / Claim:** Any authenticated user matching `resource.data.candidateUid == request.auth.uid` (supports BOTH `{ role: 'candidate' }` AND Spark self-registered candidates with `tokenRole() == null`)
- **Local `firestore.rules` Condition (`match /dataset_task_assignments/{assignmentId}`):**
  ```firestore
  allow get: if isAdminOrAbove()
    || (isSignedIn() && resource != null && resource.data.candidateUid == uid());

  allow list: if isAdminOrAbove()
    || (isSignedIn() && resource.data.candidateUid == uid());
  ```
- **Emulator Verification:** Tested exact `query(collection(db, 'dataset_task_assignments'), where('candidateUid', '==', uid), limit(150))` on both **empty** and **populated** collections for both **no-claim Spark candidates** (`tokenRole() == null`) and **claimed candidates** (`role == 'candidate'`) → **PASS**. Unscoped queries or cross-candidate queries → **FAIL (properly blocked)**.
- **Root Cause on Live Production:** `dataset_task_assignments` does not exist in the older ruleset deployed to `futurezar-b9ba2`, so `onSnapshot` immediately receives `permission-denied`, which `subscribeRealtimeBundle` (`src/lib/realtimeFirestore.js`) maps to `syncStatus = 'error'` → `LiveStatusBadge` renders **`Sync Issue`**.

### Secondary Local Rule Bug Fixed — Recording Studio Pre-Submission Lookup

- **UI Route:** `/candidate/tasks/:assignmentId/record` (`CandidateTaskRecorderPage.jsx`, line 237)
- **Exact Operation:** `getDoc(doc(db, 'dataset_video_submissions', assignmentId))` before the candidate has submitted a video (`resource == null`).
- **Previous Local Rule Defect:** `allow read` checked `resource != null && resource.data.candidateUid == uid()`, which returned `PERMISSION_DENIED` whenever the submission document did not exist yet.
- **Local Fix Applied:** Split `allow read` into `allow get` + `allow list` on `dataset_video_submissions`:
  - `allow get` permits `resource == null` **ONLY IF** `exists(/databases/$(database)/documents/dataset_task_assignments/$(submissionId))` AND that assignment's `candidateUid == uid()`.
  - Unrelated candidates remain strictly denied even for non-existent documents (zero submission ID enumeration; verified in Emulator).

---

## 3. Complete Inventory of Firestore Collections Accessed by Candidate Portal & My Recording Tasks

### A. Root Candidate Portal (`src/pages/candidate/CandidatePortal.jsx` — Always Mounted)

| Collection | Operation | Query / Path | Deployed Pre-Phase 2 Rule Exists? | Status Observed in Live Screenshot |
|---|---|---|---|---|
| `candidates` | `get` (`onSnapshot`) | `doc(db, 'candidates', uid)` | Yes | `Live` |
| `candidate_payout_profiles` | `get` (`onSnapshot`) | `doc(db, 'candidate_payout_profiles', uid)` | Yes | `Live` |
| `work_reports` | `list` (`onSnapshot`) | `where('candidateUid', '==', uid), limit(300)` | Yes | `Live` |
| `wallet_accounts` | `get` (`onSnapshot`) | `doc(db, 'wallet_accounts', uid)` | Yes | `Live` |
| `wallet_transactions` | `list` (`onSnapshot`) | `where('candidateUid', '==', uid), limit(250)` | Yes | `Live` |
| `withdrawal_requests` | `list` (`onSnapshot`) | `where('candidateUid', '==', uid), limit(150)` | Yes | `Live` |
| `withdrawal_locks` | `get` (`onSnapshot`) | `doc(db, 'withdrawal_locks', uid)` | Yes | `Live` |
| `recording_app_config` | `get` (`onSnapshot`) | `doc(db, 'recording_app_config', 'current')` | Yes | `Live` |
| `recording_instructions` | `list` (`onSnapshot`) | `where('status', '==', 'PUBLISHED'), limit(100)` | Yes | `Live` |

### B. Lazy-Loaded My Recording Tasks (`src/pages/candidate/sections/CandidateRecordingTasksPage.jsx`)

| Collection | Operation | Query / Path | Fields Read / Written | Local Rule Match |
|---|---|---|---|---|
| `dataset_task_assignments` | `list` (`onSnapshot`) | `where('candidateUid', '==', authUid), limit(150)` | Reads own sanitized assignments (zero client owner PII) | **MATCHES** (`allow list`) |
| `dataset_task_assignments` | `update` (`markCandidateTaskInProgress`) | `doc(db, 'dataset_task_assignments', assignmentId)` | Writes ONLY `status: 'In Progress'`, `candidateNotes`, `startedAt`, `updatedAt` | **MATCHES** (`changedKeysOnly`) |

### C. Lazy-Loaded Candidate Task Recorder (`src/pages/candidate/sections/CandidateTaskRecorderPage.jsx`)

| Collection | Operation | Query / Path | Fields Read / Written | Local Rule Match |
|---|---|---|---|---|
| `dataset_task_assignments` | `get` | `doc(db, 'dataset_task_assignments', assignmentId)` | Verifies `candidateUid == authUid`, status, requirements | **MATCHES** (`allow get`) |
| `dataset_video_submissions` | `get` | `doc(db, 'dataset_video_submissions', assignmentId)` | Checks for existing submission (may be `resource == null`) | **FIXED & MATCHES** (`allow get`) |
| `dataset_task_assignments` | `update` | `markCandidateTaskInProgress` | `status: 'In Progress'`, `candidateNotes`, `startedAt`, `updatedAt` | **MATCHES** |
| `dataset_video_submissions` + `dataset_task_assignments` | Production: Cloudflare Worker `POST /api/b2-complete` (service account); Fallback: atomic `writeBatch` | Deterministic ID `${taskId}_${candidateUid}` | Metadata only (30 allowlisted keys, `qcStatus: 'PENDING_QC'`, `approvalStatus: 'Pending'`; zero binary fields) | **MATCHES** (`allow create` + `allow update`) |

---

## 4. Authentication, Custom Claims & Role Values Audit

### Custom Claim Field Name
- **Confirmed:** Firebase Authentication Custom Claims use the exact top-level key **`role`** (`request.auth.token.role` in `firestore.rules`, `tokenResult.claims?.role` in `src/lib/firebaseAuth.js`, and `{ role: 'super_admin' }` in `scripts/bootstrap-super-admin.mjs`).
- `normalizeRole()` in `src/lib/roleRouting.js` normalizes strings (`trim().toLowerCase().replace(/[\s-]+/g, '_')` and maps `superadmin` → `super_admin`).

### Verified Role Values & Spark Resolution Matrix

| User Category | Exact Role Value(s) | Authority Source (Firebase Spark) | How `firestore.rules` Verifies Role |
|---|---|---|---|
| **Super Admin** | `super_admin` | **Custom Claim ONLY** (`{ role: 'super_admin' }`, set via `scripts/bootstrap-super-admin.mjs`) | `isSuperAdmin()` → `request.auth.token.role == 'super_admin'` |
| **Admin** | `admin` | Custom Claim `{ role: 'admin' }` (note: Spark-provisioned `staff_profiles` with `staffRole: 'admin'` do NOT automatically bypass custom-claim `isAdmin()`) | `isAdmin()` → `request.auth.token.role == 'admin'`; `isAdminOrAbove()` → `role in ['admin', 'super_admin']` |
| **Candidate / Contributor** | `candidate` (or `null` on Spark self-signup) | Firebase Auth Email/Password (no Cloud Function sets a custom claim on Spark, so `tokenRole() == null` for new signups) | `(isCandidate() || tokenRole() == null)` + strict `uid()` ownership on every read/write |
| **Vendor / Partner** | `vendor` (approved) / `vendor_applicant` (pending UI state) | Custom Claim `{ role: 'vendor' }` **OR** `email_verified == true` + Super-Admin-authored `approved_vendors/{uid}` (`status == 'APPROVED'`, `accountStatus == 'ACTIVE'`) | `isVendor()` → `hasRole('vendor') || isApprovedActiveVendor()` |
| **Corporate Client** | `corporate` (approved) / `corporate_applicant` (pending UI state) | Custom Claim `{ role: 'corporate' }` **OR** `email_verified == true` + Super-Admin-authored `approved_corporate_clients/{uid}` (`status == 'APPROVED'`, `accountStatus == 'ACTIVE'`) | `isCorporate()` → `hasRole('corporate') || isApprovedActiveCorporate()` |
| **Internal Staff** | `hr`, `hr_executive`, `hr_manager`, `team_leader`, `employee`, `field_executive`, `operations_executive`, `quality_analyst`, `support_executive`, `finance_executive`, `management`, `custom_staff` | Custom Claim **OR** Super-Admin-authored `staff_profiles/{uid}` (`status == 'ACTIVE'`, strictly `allow create, update, delete: if isSuperAdmin()`) | `isActiveStaff()`, `isActiveHrExecutive()`, `isActiveHrManager()`, `isActiveTeamLeader()`, `isActiveFinanceStaff()`, `hasStaffPermission(perm)` |

### Important Note on Super Admin Live Claim Status
- **Confirmed from live Super Admin screenshot:** On live `futurezar-b9ba2`, Ravi Dhakre (`srynmanagement@gmail.com`) successfully read `candidates` (`6` records) and `staff_profiles` (`2/2`) with a green `Live` badge. In `firestore.rules`, reading all `candidates` and `staff_profiles` requires `isSuperAdmin()` / `isInternalStaff()`, which strictly evaluates `request.auth.token.role`. Therefore, **the live Super Admin account ALREADY has the valid `{ role: 'super_admin' }` custom claim** — the `dataset_projects` denial is NOT caused by a missing Super Admin claim.

---

## 5. Service Queries & Writes vs Local `firestore.rules` Audit

| Service File | Collection(s) | Operations Audited | Result vs Local `firestore.rules` |
|---|---|---|---|
| `src/services/datasetProjectsService.js` | `dataset_projects`, `dataset_tasks`, `dataset_task_assignments`, `platform_activity_logs` | `createDatasetProject`, `updateDatasetProject`, `setDatasetProjectStatus`, `createDatasetTask`, `updateDatasetTask`, `setDatasetTaskStatus`, `assignCandidateToDatasetTask`, `updateDatasetAssignmentStatusByAdmin`, `removeDatasetAssignment`, `markCandidateTaskInProgress` | **ALL MATCH** (17/17 project keys, 16/16 task keys, 26/26 assignment keys, candidate update strictly `In Progress` + `changedKeysOnly`) |
| `src/services/videoSubmissionService.js` | `dataset_video_submissions`, `dataset_task_assignments` | `getTaskVideoSubmission`, `submitTaskVideoRecording` (Worker primary + atomic batch fallback) | **ALL MATCH** after `allow get` fix for `resource == null` on own assignment |
| `src/services/videoQcService.js` | `dataset_video_submissions`, `dataset_task_assignments`, `dataset_qc_history`, `platform_activity_logs` | `executeManualQcDecision` (`approve`, `reject`, `request-revision`) | **ALL MATCH** (`isSuperAdmin() || hasStaffPermission('qc.review')`, immutable `dataset_qc_history`) |
| `src/services/datasetLibraryService.js` | `dataset_video_submissions`, `platform_activity_logs` | `fetchDatasetLibraryPage` (cursor pagination), `logDatasetLibraryAudit` (`DATASET_*`) | **RULES MATCH** (`isSuperAdmin()` / `isAdminOrAbove()`). **3 composite indexes added** to `firestore.indexes.json` (see Section 7). |
| `src/services/corporateApplicationService.js` | `corporate_applications`, `corporate_application_locks`, `corporate_application_history`, `approved_corporate_clients`, `corporate_clients`, `users` | `submitCorporateApplication`, `resubmitCorporateApplicationAfterRejection`, `fetchOwnCorporateApplicationState`, `submitAdditionalInfoForCorporateApp`, `decideCorporateApplication`, `activateApprovedCorporateAccount`, `toggleApprovedCorporateStatus` | **ALL MATCH** (`corporateApplication.rules.test.js` PASS) |
| `src/services/corporatePortalSparkService.js` | `corporate_clients`, `approved_corporate_clients`, `corporate_project_requests` | `fetchCorporatePortalDataSpark`, `submitCorporateProjectBriefSpark` | **ALL MATCH** (`phase4QcAndCorporate.rules.test.js` PASS) |

---

## 6. Deployed Production Rules vs Local `firestore.rules` — Confirmed Facts vs Assumptions

### Confirmed Facts (100% Verified from Codebase, Git History, Screenshots & Emulator)
1. **Git history proves 11 collections were added after commit `8a6ea27`:** Running `git diff 8a6ea27..HEAD -- firestore.rules` confirms **+518 lines** were added in commit `bc75006`, introducing all 11 Phase 1–5 collections (`corporate_application_locks`, `corporate_applications`, `corporate_application_history`, `approved_corporate_clients`, `dataset_projects`, `dataset_tasks`, `dataset_task_assignments`, `dataset_video_submissions`, `dataset_qc_history`, `dataset_upload_sessions`, `corporate_project_requests`).
2. **Git history proves 92 lines of composite indexes were added after commit `8a6ea27`:** `firestore.indexes.json` added indexes for `dataset_tasks`, `dataset_task_assignments`, `dataset_video_submissions`, `dataset_qc_history`, and `corporate_project_requests`.
3. **No Firebase deployment was executed during Phases 1–6:** All Phases 1–6 explicitly prohibited deploying Firestore rules or indexes automatically, and `git push` only deploys frontend builds (Vercel/GoDaddy), never Firebase rules/indexes.
4. **Live Super Admin & Candidate screenshots corroborate exact collection split:** Pre-Phase 2 collections (`candidates`, `staff_profiles`, `work_reports`, `wallet_accounts`, `recording_instructions`) all show **`Live`** on production `futurezar-b9ba2`, while Phase 2 collections (`dataset_projects`, `dataset_task_assignments`) fail with `Missing or insufficient permissions.` / `Sync Issue`.
5. **Stale warning comment existed in local `firestore.rules` too:** Local `firestore.rules` lines 3–5 previously still contained the original Phase 2A text `FutureZar — Phase 2A Deny-by-Default Firestore Security Rules (LOCAL DRAFT) ... DO NOT DEPLOY TO PRODUCTION` — which also explains why that warning text appears at the top of any ruleset previously copied/deployed from earlier phases.
6. **Local `firestore.rules` passes all 43 security assertions in the real Firebase Firestore Emulator** (including exact `CandidateRecordingTasksPage` list queries and exact `createDatasetProject` `addDoc` writes).

### Assumptions / Items Requiring Direct Live Verification by Operator
1. **Exact revision currently active in Firebase Console:** Because this audit does not connect to or query live Firebase Console rules, the exact line count/commit of the currently published rules in `futurezar-b9ba2` is inferred as pre-commit `bc75006` (consistent with the user's observation that the Console displays the older Phase 2A `LOCAL DRAFT` ruleset). Before publishing, review the Firebase Console **Rules → Releases** history to confirm.
2. **Live Composite Index Build Status:** Live Firestore index state in `futurezar-b9ba2` was not queried directly; all Phase 2–5 indexes in `firestore.indexes.json` must be deployed alongside `firestore.rules`.

---

## 7. Composite Indexes Audit (`firestore.indexes.json`) — Separate from Permission Errors

Permission errors (`permission-denied`) and missing index errors (`failed-precondition: The query requires an index`) are distinct Firestore failure modes:

- **Candidate `My Recording Tasks` (`CandidateRecordingTasksPage.jsx`):**
  - Query: `where('candidateUid', '==', authUid), limit(150)` — **NO `orderBy()`** (sorted client-side via `sortByIsoDesc`).
  - **Composite Index Required?** **NO** (single-field automatic index). Its `Sync Issue` is **100% a permission error**, not an index error.
- **Super Admin `DatasetProjectsTasksPanel` & `VideoQcReviewPanel`:**
  - Queries: `collection(db, 'dataset_projects'), limit(200)`, `collection(db, 'dataset_tasks'), limit(400)`, `collection(db, 'dataset_task_assignments'), limit(500)`, `collection(db, 'dataset_video_submissions'), limit(300)`, `collection(db, 'dataset_qc_history'), limit(500)` — **NO compound filters or `orderBy`**.
  - **Composite Index Required?** **NO**.
- **Super Admin `DatasetLibraryPanel` (`fetchDatasetLibraryPage` in `src/services/datasetLibraryService.js`):**
  - Uses server-side `where(...)` + `orderBy('createdAt', 'desc')` + `startAfter(cursor)` + `limit(pageSize + 1)` on `dataset_video_submissions`.
  - **Already present in `firestore.indexes.json`:**
    - `(qcStatus ASC, createdAt DESC)`
    - `(qcStatus ASC, ownershipType ASC, createdAt DESC)`
    - `(qcStatus ASC, ownershipType ASC, projectId ASC, createdAt DESC)`
    - `(projectId ASC, qcStatus ASC, createdAt DESC)`
    - `(candidateUid ASC, createdAt DESC)`
    - `(taskId ASC, createdAt DESC)`
  - **3 Missing Indexes Discovered & Added Locally to `firestore.indexes.json`** (triggered when Super Admin sets QC Status filter to `ALL` while filtering by Project and/or Ownership Type):
    1. `dataset_video_submissions`: `projectId ASC`, `createdAt DESC`
    2. `dataset_video_submissions`: `ownershipType ASC`, `createdAt DESC`
    3. `dataset_video_submissions`: `ownershipType ASC`, `projectId ASC`, `createdAt DESC`

---

## 8. Local Corrections Applied (Not Yet Deployed)

1. **`firestore.rules`**
   - Replaced stale `Phase 2A ... LOCAL DRAFT / DO NOT DEPLOY TO PRODUCTION` header with accurate **Phases 1–6 Production-Ready Deny-by-Default Firestore Security Rules (Firebase Spark Compatible)** header; removed obsolete reference to `corporate_project_requests` in the bottom default-deny comment.
   - Split `allow read` into explicit `allow get` + `allow list` on:
     - `dataset_task_assignments/{assignmentId}`
     - `dataset_video_submissions/{submissionId}` (plus safe `resource == null` `get` check strictly bound to the candidate's own existing `dataset_task_assignments/{submissionId}` doc — zero enumeration)
     - `dataset_qc_history/{historyId}`
     - `corporate_project_requests/{requestId}`
   - **Zero security weakening:** Every deny-by-default boundary, field allowlist, QC immutability guard, and role check from Phases 1–6 is preserved 100%.
2. **`firestore.indexes.json`**
   - Added the 3 missing `dataset_video_submissions` composite indexes for `qcStatus === 'ALL'` Dataset Library queries.
3. **`tests/security/datasetProjects.rules.test.js`**
   - Added regression tests verifying exact `CandidateRecordingTasksPage` list queries (both empty & populated, with and without `candidate` custom claim), exact `createDatasetProject` `addDoc`, own pre-submission `dataset_video_submissions` `getDoc`, and cross-candidate non-existent submission enumeration denial.

---

## 9. Verification Results (Local Emulator & Unit Tests)

- **Firestore Emulator Security Suite (`firebase emulators:exec --only firestore --project futurezar-b9ba2 "npx vitest run tests/security --no-file-parallelism"`):**
  - **11/11 test files PASSED — 43/43 security tests PASSED (exit code 0)**
- **Unit & Worker Test Suite (`npm run test:unit`):**
  - Verified clean alongside rules/index changes (see completion summary).

---

## 10. Safe Production Deployment Recommendation (Manual Approval Required)

> **Do NOT deploy without reviewing `git diff firestore.rules firestore.indexes.json` first.**

### Step 1 — Pre-Deployment Check (Read-Only)
```powershell
git diff firestore.rules firestore.indexes.json
firebase projects:list
firebase use futurezar-b9ba2
```
*(Optional backup: Copy the currently published rules from Firebase Console → Firestore Database → Rules into a local backup file outside Git before publishing, or note the current Release timestamp in Firebase Console → Rules → Releases for 1-click rollback.)*

### Step 2 — Deploy Rules & Indexes to `futurezar-b9ba2` (Requires Your Explicit Approval)
```powershell
firebase deploy --only firestore:rules,firestore:indexes --project futurezar-b9ba2
```

### Step 3 — Post-Deployment Live Verification Checklist
1. **Wait 1–3 minutes** for composite indexes on `dataset_video_submissions` to reach `Enabled` status in Firebase Console → Firestore → Indexes.
2. **Super Admin (`srynmanagement@gmail.com`):** Hard-refresh (`Ctrl + Shift + R`) → open `Dataset Projects & Tasks` → create a test `FUTUREZAR_OWNED_DATASET` project → confirm save succeeds without `Missing or insufficient permissions.`.
3. **Candidate (`1996dhakre1996@gmail.com`):** Hard-refresh (`Ctrl + Shift + R`) → open `My Recording Tasks` → confirm `Sync Issue` turns green **`Live`**.
4. **Assign Test Task → Open Recording Studio:** Assign the test task to the test candidate → confirm task appears in `My Recording Tasks` and opens in Recording Studio with zero console `permission-denied` errors.
5. **Security Spot-Check:** Verify a different candidate account cannot see the test candidate's assignment, and a candidate cannot access `Dataset Projects & Tasks`, `Video QC Review`, or `Dataset Library`.

### Rollback Plan
- In Firebase Console → **Firestore Database → Rules → Releases**, select the previous release timestamp and click **Restore** to revert rules immediately in < 5 seconds without touching any Firestore documents.
