# FUTUREZAR — PHASE 7 SECURITY & DATA INTEGRITY AUDIT

**Project Path:** `e:\Websites\Clients\futurezar.in`  
**Firebase Project:** `futurezar-b9ba2`  
**Audit Date:** 2026-12-25  
**Architecture Audited:** React + Vite Frontend • Cloudflare Workers (`workers/futurezar-api/`) • Firebase Auth + Cloud Firestore (Spark) • Private Backblaze B2 S3-Compatible Bucket  
**Deployment / Git Status:** Zero deployments, zero live data edits, zero DNS changes, and zero Git commit/push commands executed.

---

## 1. Executive Summary & Findings Ledger

A focused red-team security and data-integrity audit was executed across all 8 Phase 7 subsystems. The audit identified **6 fixable defects** (4 **HIGH**, 2 **MEDIUM**) and **2 residual architectural limitations** (1 **HIGH** residual bound inherent to direct browser→B2 uploads without a media-decoding backend, mitigated by mandatory Manual QC; 1 **LOW** operational lifecycle consideration). All 6 fixable defects were patched cleanly and verified with new adversarial unit, Worker, and Firestore Emulator security tests.

| ID | Subsystem | Severity | Finding | Status |
|---|---|---|---|---|
| **SEC-01** | `firestore.rules` (`dataset_task_assignments`) | **HIGH** | Candidate could directly call `updateDoc` on a `Revision Requested` assignment to flip `status` back to `Submitted` without uploading a new video (because Rev 1's `dataset_video_submissions` doc already satisfied `existsAfter`). | **FIXED & EMULATOR-VERIFIED** |
| **SEC-02** | `firestore.rules` (`dataset_video_submissions`) | **HIGH** | Direct Firestore `create` rule did not enforce `assignment.requiredDurationSeconds` and only checked `storageObjectKey.matches('^datasets/.*')`, allowing a modified client to bypass task duration or reference another candidate's B2 key via SDK. | **FIXED & EMULATOR-VERIFIED** |
| **SEC-03** | Worker `/api/b2-presign` & `/api/b2-complete` | **HIGH** | (a) `isAuthorizedRevision` used `\|\|` instead of `&&`; (b) `/api/b2-complete` lacked an unconditional `APPROVED` immutability guard and did not re-verify `project.status` / `task.status` (or `PAUSED` tasks); (c) Rev 1 retry sessions reused identical B2 object key (`{assignmentId}.{ext}`), risking B2 in-place collision across retries. | **FIXED & WORKER-TESTED** |
| **SEC-04** | Worker `/api/b2-presign` & `/api/b2-complete` (Duration / Size Integrity) | **HIGH** | Worker did not verify B2 `HEAD` `sizeBytes === session.expectedFileSizeBytes`, `contentType === session.expectedContentType`, or a minimum plausible bytes-per-second floor (`MIN_PLAUSIBLE_VIDEO_BYTES_PER_SEC = 4000`) to reject forged tiny-file duration spoofing. *(See Section 3 for honest residual limitation on padded high-bitrate short videos.)* | **HARDENED & WORKER-TESTED** *(Residual limitation documented)* |
| **SEC-05** | `CandidateTaskRecorderPage.jsx` & `videoRecordingEngine.js` | **MEDIUM** | (a) If `inspectRecordedVideoMetadata(blob)` failed to decode a corrupted clip, validation silently fell back to timer `activeDurationSec`; (b) `confirmDiscard` did not clear `chunksRef.current = []` or mark `back`-discarded attempts `discarded`; (c) async `onstop` lacked an attempt token guard against a candidate retaking while metadata inspection was still in flight. | **FIXED & UNIT-TESTED** |
| **SEC-06** | Worker `/api/qc/:submissionId/*` | **MEDIUM** | Non-Super-Admin QC staff (`qc.review`) could alter an already `APPROVED` submission or call `approve` while `qcStatus === 'REVISION_REQUESTED'` before the revised video arrived. | **FIXED & WORKER-TESTED** |
| **SEC-07** | Backblaze B2 Object Lifecycle | **LOW** | Failed/abandoned direct B2 PUTs (where browser uploads to B2 then disconnects before `/api/b2-complete`) remain as unreferenced private objects until B2 Bucket Lifecycle Rules or retention policy cleans them. Objects remain private and never appear in Firestore or Dataset Library. | **DOCUMENTED LIMITATION** |

---

## 2. Critical Security Checks — Verification Matrix

| Critical Check | Verdict | Exact Enforcement Details |
|---|---|---|
| **Can a candidate bypass required duration via modified browser request or forged metadata?** | **PARTIALLY BLOCKED SERVER-SIDE + MITIGATED BY MANDATORY QC** | - Short JSON `durationSec` is rejected by **both** Worker (`/api/b2-presign` & `/api/b2-complete`, HTTP 400 `DURATION_TOO_SHORT`) and `firestore.rules` (`durationSec + 2 >= requiredDurationSeconds`).<br>- Tiny forged files claiming long durations (e.g., 5 KB claiming 900s) are rejected by Worker (`B2_SIZE_DURATION_MISMATCH`, HTTP 400).<br>- Presign vs B2 `HEAD` size/MIME mismatches are rejected by Worker (`B2_SIZE_MISMATCH` / `B2_CONTENT_TYPE_MISMATCH`, HTTP 400).<br>- **Honest Residual Limitation:** A determined attacker uploading a *genuinely large* padded short video (e.g., 5 MB of 4K video lasting 5s) with forged JSON `durationSec: 900` cannot be caught by HTTP `HEAD` alone without decoding media container headers; **Super Admin Manual QC video playback is mandatory before any clip becomes `APPROVED`.** |
| **Can submitted tasks be reopened via direct Firestore or Worker API calls?** | **BLOCKED (VERIFIED)** | - `firestore.rules` restricts candidate updates to `resource.data.status in ['Pending', 'Assigned', 'In Progress', 'Revision Requested']` for `In Progress`, and `['Pending', 'Assigned', 'In Progress']` + `!exists(submission)` for `Submitted`. `Submitted` and `Completed` are strictly rejected.<br>- Worker `/api/b2-presign` & `/api/b2-complete` reject `Submitted` and `Completed` with HTTP 409 (`TASK_LOCKED` / `DUPLICATE_SUBMISSION`). |
| **Do revision requests preserve previous video objects and QC history?** | **CONFIRMED (VERIFIED)** | - Every upload session generates a globally unique B2 key (`{assignmentId}_rev{N}_{nonce}.{ext}`) — prior B2 objects are never overwritten.<br>- `/api/b2-complete` archives the full prior submission snapshot into `previousSubmissions[]` and appends prior key to `previousObjectKeys[]`.<br>- `dataset_qc_history` is strictly append-only (`allow update, delete: if false` in `firestore.rules`). |
| **Can failed uploads create false `Submitted` statuses?** | **BLOCKED (VERIFIED)** | - Worker marks assignment `Submitted` ONLY AFTER B2 S3 `HEAD` confirms object existence, exact `expectedFileSizeBytes`, valid `expectedContentType`, and minimum byte-duration floor.<br>- Missing B2 object returns HTTP 404 (`B2_OBJECT_NOT_FOUND`) and leaves assignment in `In Progress`. |
| **Can retrying an upload overwrite an existing approved video?** | **BLOCKED (VERIFIED)** | - Both `/api/b2-presign` and `/api/b2-complete` check `existingSubmission?.qcStatus === 'APPROVED'` **unconditionally first** and return HTTP 409 `APPROVED_SUBMISSION_IMMUTABLE` (even if an assignment status were ever desynced).<br>- Unique per-session B2 nonces prevent B2 key collision across retries. |
| **Can discarded retake attempts become final submissions?** | **BLOCKED (VERIFIED)** | - `confirmDiscard` immediately increments `attemptTokenRef`, clears `chunksRef.current = []`, revokes the previous Object URL, marks the attempt `discarded`, and rejects stale async `onstop` metadata callbacks.<br>- `createRecordingAttemptTracker.markSelectedForSubmission()` throws if attempting to submit a discarded or missing attempt.<br>- Discarded clips never invoke `/api/b2-presign` or touch Backblaze B2. |
| **Can a candidate submit another candidate's recording or assignment?** | **BLOCKED (VERIFIED)** | - Worker enforces `assignment.candidateUid === caller.uid`, `assignmentId === "${taskId}_${caller.uid}"`, `session.candidateUid === caller.uid`, and server-generated candidate-scoped B2 keys (`datasets/{ow}/{projectId}/{taskId}/{uid}/...`).<br>- `firestore.rules` enforces `candidateUid == uid()`, deterministic doc ID `${taskId}_${uid}`, and `storageObjectKey.matches('^datasets/[^/]+/' + projectId + '/' + taskId + '/' + uid() + '/[^/]+$')`. |

---

## 3. Exact Split: Client-Side vs Worker-Side vs Firestore Rules Duration Enforcement

| Layer | File | What It Enforces | Trust Model |
|---|---|---|---|
| **Client UX Timer** | `src/services/videoRecordingEngine.js` (`createActiveRecordingTimer`) | Live active elapsed / paused / remaining duration using monotonic `performance.now()`. Paused time excluded. | **UX guidance only** (attacker can modify client JS). |
| **Client Video Metadata Check** | `src/services/videoRecordingEngine.js` (`inspectRecordedVideoMetadata` + `validateRecordedVideo`) | Decodes actual recorded `Blob` via `<video>` metadata (+ Chromium WebM seek workaround). Rejects short clips (`remainingShortfallSec`) AND rejects corrupted clips where metadata inspection fails (`metadataInspectError` — never accepts timer alone). | **Client-side UX validation** (catches genuine browser/codec/user truncation before uploading; not tamper-proof against DevTools/curl). |
| **Cloudflare Worker Presign & Complete** | `workers/futurezar-api/src/index.js` (`/api/b2-presign`, `/api/b2-complete`) | Independently loads authoritative `dataset_tasks` & `dataset_task_assignments` from Firestore; enforces `durationSec + 2 >= requiredDurationSec`, exact B2 `HEAD` byte-size match (`verifiedSize === session.expectedFileSizeBytes`), exact MIME match, and `verifiedSize >= requiredDurationSec * 4000` bytes/sec floor. | **Authoritative server-side API gate** (blocks forged short JSON durations, tiny-file spoofing, and B2 swap attacks). |
| **Firestore Security Rules** | `firestore.rules` (`dataset_video_submissions`) | Enforces `durationSec + 2 >= requiredDurationSeconds` and candidate-scoped `storageObjectKey` on direct client creation; blocks direct `Revision Requested -> Submitted` flips without Worker completion. | **Authoritative database gate** (blocks direct Firestore SDK bypasses). |
| **Manual QC Playback Review** | `VideoQcReviewPanel.jsx` + `/api/b2-playback/:id` | Human Super Admin watches the actual Backblaze B2 video via short-lived signed GET URL before approving into `Dataset Library`. | **Final ground-truth content & duration verification** before any clip is approved or exported. |

---

## 4. Detailed Summary of Code Fixes Applied

1. **[firestore.rules](file:///e:/Websites/Clients/futurezar.in/firestore.rules):**
   - Tightened `dataset_task_assignments` candidate `Submitted` update rule to require `resource.data.status in ['Pending', 'Assigned', 'In Progress']`, `!exists(dataset_video_submissions/{id})`, `existsAfter(dataset_video_submissions/{id})`, and `getAfter(...).data.qcStatus == 'PENDING_QC'` (closes `SEC-01`).
   - Tightened `dataset_video_submissions` `allow create` rule to enforce `requiredDurationSeconds` (with 2s rounding tolerance) and exact candidate-scoped `storageObjectKey` regex matching `projectId/taskId/uid()` (closes `SEC-02`).
2. **[workers/futurezar-api/src/index.js](file:///e:/Websites/Clients/futurezar.in/workers/futurezar-api/src/index.js):**
   - Added unconditional `APPROVED_SUBMISSION_IMMUTABLE` (HTTP 409) checks in both `/api/b2-presign` and `/api/b2-complete`.
   - Fixed `isAuthorizedRevision` / `isRevision` to require BOTH `assignment.status === 'Revision Requested'` AND `existingSubmission.qcStatus === 'REVISION_REQUESTED'`.
   - Added `task.status === 'PAUSED'` block in `/api/b2-presign` and full `project.status` + `task.status` re-verification in `/api/b2-complete`.
   - Made every upload session generate a unique nonce-suffixed B2 object key (`{assignmentId}_rev{N}_{nonce}.{ext}`) so retries can never overwrite prior B2 objects in-place (closes `SEC-03`).
   - Added exact B2 `HEAD` `sizeBytes === session.expectedFileSizeBytes` (`B2_SIZE_MISMATCH`), `contentType === session.expectedContentType` (`B2_CONTENT_TYPE_MISMATCH`), and `MIN_PLAUSIBLE_VIDEO_BYTES_PER_SEC = 4000` (`B2_SIZE_DURATION_MISMATCH`) checks (hardens `SEC-04`).
   - Added `ALREADY_APPROVED_LOCKED` and `AWAITING_CANDIDATE_REVISION` guards for non-Super-Admin QC staff in `/api/qc/:submissionId/*` (closes `SEC-06`).
3. **[src/services/videoRecordingEngine.js](file:///e:/Websites/Clients/futurezar.in/src/services/videoRecordingEngine.js) & [src/pages/candidate/sections/CandidateTaskRecorderPage.jsx](file:///e:/Websites/Clients/futurezar.in/src/pages/candidate/sections/CandidateTaskRecorderPage.jsx):**
   - Blocked submission when `metadataInspectError` is present so the UI never silently accepts the displayed timer alone if a clip fails metadata decoding.
   - Added `attemptTokenRef` race guard in async `recorder.onstop`, cleared `chunksRef.current = []` on discard, and marked `back`-discarded attempts as `discarded` (closes `SEC-05`).

---

## 5. Verification & Test Results

| Test Suite | Command | Result |
|---|---|---|
| **Unit & Cloudflare Worker Tests** | `npm run test:unit` | **15/15 files, 81/81 tests PASS** *(includes adversarial Phase 7 + Recording Restriction Policy tests in `phase7CandidateWorkflow.test.js`)* |
| **Firestore Emulator Security Rules** | `firebase emulators:exec --only firestore --project futurezar-b9ba2 "npx vitest run tests/security --no-file-parallelism"` | **11/11 files, 45/45 tests PASS** *(includes Super Admin-only preset CRUD, Admin-only overrides, candidate/QC-staff denial, and legacy/lock regression tests in `datasetProjects.rules.test.js` & `videoSubmission.rules.test.js`)* |
| **Production Vite Build** | `npm run build` | **PASS** (`2,526` modules transformed, clean lazy chunks) |

---

## 6. Unresolved / Inherent Architectural Limitations

1. **No Server-Side Video Container Transcoder / `ffprobe` on Cloudflare Workers (Residual `SEC-04`):**
   - Because video binaries never pass through Cloudflare Workers (strict architecture requirement) and no AWS/Blaze media pipeline is used, `/api/b2-complete` validates object existence, exact byte size, content type, and minimum plausible bitrate via Backblaze B2 S3 `HEAD` — it does **not** decode MP4/WebM container duration atoms.
   - **Mitigation:** Mandatory Super Admin Manual QC playback before any submission can be approved or exported in the Dataset Library. *(Optional future hardening within Cloudflare Workers: inspect MP4 `moov/mvhd` or WebM `EBML/Duration` header bytes using a bounded S3 `Range` GET request without buffering the full video.)*
2. **Orphaned B2 Objects on Interrupted Direct Uploads (`SEC-07`):**
   - If a browser finishes a direct `PUT` to private B2 and then crashes before calling `/api/b2-complete`, that unreferenced object remains in private B2 storage (never visible in Firestore, never publicly reachable).
   - **Mitigation:** Configure a Backblaze B2 Lifecycle Rule or scheduled Worker audit script to review/clean uncompleted `dataset_upload_sessions` older than 7–30 days if storage hygiene is needed at scale.
3. **Live Production Deployment Still Pending:**
   - Updated `firestore.rules`, `firestore.indexes.json`, `workers/futurezar-api`, and `dist/` remain local until manually deployed with your approval.

---

## 7. Final Security Verification — Recording Restriction Policies & Per-Candidate Overrides

A targeted security and regression verification was executed against the Ready-to-Use Recording Restriction Policies (`system_config/recording_restriction_presets`), Task-Level `restrictionPolicy`, and Per-Candidate `restrictionOverrides` implementation.

### 7.1 Defects Discovered & Fixed During Verification

| ID | Severity | Finding | Fix Applied |
|---|---|---|---|
| **POL-01** | **MEDIUM** | `firestore.rules` allowed `isAdminOrAbove()` (including non-Super-Admin `admin`) to read `system_config/recording_restriction_presets` via the wildcard `system_config/{configId}` rule. | Added explicit `match /system_config/recording_restriction_presets { allow read, create, update, delete: if isSuperAdmin(); }` and excluded `configId != 'recording_restriction_presets'` from the wildcard rule. |
| **POL-02** | **MEDIUM** | `firestore.rules` grouped `hasStaffPermission('qc.review')` into the same `dataset_task_assignments` `allow update` branch as `isAdminOrAbove()`, allowing non-Admin QC staff to modify `restrictionOverrides` / `restrictionPolicy`; also strict `resource.data.ownershipType` equality could reject updates on legacy assignments missing `ownershipType`. | Split `isAdminOrAbove()` and `hasStaffPermission('qc.review')` into separate `allow update` branches so QC staff can only modify QC/status fields (never `restrictionOverrides` or `restrictionPolicy`), and used `.get('ownershipType', 'CLIENT_PROJECT')` for legacy assignment compatibility. |
| **POL-03** | **MEDIUM** | `runDeviceCompatibilityCheck()` and `CandidateTaskRecorderPage.jsx` passed raw `recordingRequirements` (instead of effective `audioRequired`) to `buildMediaConstraints()`, causing `getUserMedia` to request a microphone even when Admin bypassed audio (`enforceAudioCheck: false`). | Passed `effectiveRequirements = { ...recordingRequirements, audioRequired }` to `buildMediaConstraints()` in both pre-check and recording studio camera initialization. |
| **POL-04** | **MEDIUM** | `runDeviceCompatibilityCheck()` ignored `restrictionPolicy.enforceOrientationCheck` (always returning `mandatory: false, passed: true`), and `resolveEffectiveRestrictions()` used `taskPolicy.enforceAudioCheck && defaultAudio` instead of letting `taskPolicy.enforceAudioCheck` operate independently. | Enforced mandatory Portrait/Landscape frame orientation verification when `enforceOrientationCheck === true` (keeping advisory mode when `false`), made `taskPolicy.enforceAudioCheck` independent of `recordingRequirements.audioRequired`, and added the `Enforce Orientation Check` toggle to the Task modal for full parity. |

### 7.2 Requirement-by-Requirement PASS/FAIL Verification Matrix

| # | Verification Requirement | Status | Verification Evidence |
|---|---|---|---|
| **1** | Existing `dataset_task_assignments` documents can be updated by Super Admin to save, edit, toggle, and delete `restrictionOverrides`. | **PASS** | Emulator-verified in `tests/security/datasetProjects.rules.test.js` (`updateDoc` saving, editing, toggling `restrictionOverrides.enabled`, setting `null`, and `deleteField()`). |
| **2** | `system_config/recording_restriction_presets` supports Super Admin-only create, read, update, and delete. | **PASS** | Enforced in `firestore.rules` (`match /system_config/recording_restriction_presets`) and Emulator-verified against `super_admin` (all 4 ops succeed) vs `admin`, `staff` (`qc.review`), `candidate`, Spark no-claim `candidate`, `vendor`, `corporate`, and unauthenticated callers (all 4 ops denied). |
| **3** | Candidates cannot create, modify, or delete recording policies or restriction overrides, including through direct Firestore API requests. | **PASS** | Emulator-verified in `tests/security/datasetProjects.rules.test.js`: direct `setDoc`/`updateDoc`/`deleteDoc` on `system_config/recording_restriction_presets`, `dataset_tasks.restrictionPolicy`, and `dataset_task_assignments.restrictionOverrides` (even bundled with allowed `status: 'In Progress'`) are strictly denied. |
| **4** | Task-level restrictions and candidate-level overrides resolve in the correct priority order: `Per-Candidate Override → Task Policy → Strict Default`. | **PASS** | Verified in `src/services/datasetProjectsService.js` (`resolveEffectiveRestrictions`) and unit-tested in `tests/unit/phase7CandidateWorkflow.test.js` in both directions (relaxed override beating strict task policy, strict override beating relaxed task policy, disabled override falling back to task policy, missing fields falling back to strict default). |
| **5** | A `1280×720` camera passes only when the effective Admin policy bypasses the `1080p` resolution requirement. | **PASS** | Unit-tested in `tests/unit/phase7CandidateWorkflow.test.js` with mocked `1280×720` camera (`V2146 Windows Virtual Camera`): FAILS under strict `1080p Full HD` default/policy (`passed: false`) and PASSES ONLY when effective policy sets `enforceResolutionCheck: false` (`passed: true`, labeled bypassed by Admin policy). |
| **6** | Audio, orientation, and device-gate restrictions work independently. | **PASS** | Unit-tested in `tests/unit/phase7CandidateWorkflow.test.js`: audio bypass skips microphone in `getUserMedia` while resolution stays enforced; orientation check fails Portrait (`1080×1920`) on a Landscape task only when `enforceOrientationCheck: true`; device-gate bypass operates independently in `CandidateTaskInstructionsPage.jsx`. |
| **7** | Bypassing device compatibility must never bypass task submission locks, video-duration validation, QC requirements, or upload security. | **PASS** | Verified across all 4 layers: UI (`CandidateTaskInstructionsPage.jsx` still requires `isRecordableStatus && durationMeta.isConfigured && acknowledged`), `validateRecordedVideo()`, Cloudflare Worker (`/api/b2-presign` & `/api/b2-complete` ignore overrides and reject short durations with HTTP 400 `DURATION_TOO_SHORT`), and `firestore.rules` (Emulator-verified short 60s < 300s submission blocked despite `bypassDeviceCompatibilityGate: true`). |
| **8** | `Submitted`, `Completed`, and `Approved` records remain protected. | **PASS** | Verified in `CandidateTaskInstructionsPage.jsx`, `CandidateTaskRecorderPage.jsx`, `validateRecordedVideo()`, Cloudflare Worker (`HTTP 409 TASK_LOCKED` & `APPROVED_SUBMISSION_IMMUTABLE`), and Firestore Emulator (`Submitted` assignment cannot be reopened by candidate even with `bypassDeviceCompatibilityGate: true`). |
| **9** | Existing projects, assignments, and legacy tasks continue working when restriction fields are missing. | **PASS** | Verified in `resolveEffectiveRestrictions()` (missing fields resolve to Strict Default), `resolveProjectOwnershipType()` (defaults to `CLIENT_PROJECT`), and Emulator-verified with a legacy `dataset_task_assignments` document missing `restrictionPolicy`, `restrictionOverrides`, and `ownershipType`. |
| **10** | Regression tests cover both allowed Admin updates and denied candidate updates. | **PASS** | Added comprehensive Firestore Emulator tests in `tests/security/datasetProjects.rules.test.js` (45/45 security tests passing) and unit/Worker tests in `tests/unit/phase7CandidateWorkflow.test.js` (81/81 unit tests passing). |

### 7.3 Remaining Blockers (Manual Approval Required)

- **Live Firestore Rules Not Yet Deployed:** The updated `firestore.rules` (including Super Admin-only `system_config/recording_restriction_presets`, split `qc.review` vs Admin `dataset_task_assignments` update rules, and `restrictionPolicy` / `restrictionOverrides` create allowlists) is verified locally in the Emulator and awaits your manual deployment (`npx firebase-tools deploy --only firestore:rules --project futurezar-b9ba2`).
- **Live Frontend & Worker Deployment Pending:** The verified `dist/` bundle and `workers/futurezar-api` + Backblaze B2 secrets remain undeployed per your manual deployment workflow. No live Firebase data, DNS records, or Git history were modified.
