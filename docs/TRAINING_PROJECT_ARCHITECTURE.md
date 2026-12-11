# FutureZar — Training & Project Management Architecture (Phase 2C)

## 1. Configurable Candidate Training (`training_programs`, `candidate_training`, `training_attendance`, `training_history`)
- **Configurable Defaults:** Duration 7–10 days (`durationDays`, range 1–60), minimum hours `50` (`minRequiredHours`), target hours configurable up to `100` (`targetHours`), passing score default `80%`.
- **Lifecycle Gating:** Enrollment requires candidate lifecycle in `Approved` / `Training Active` / `Training Completed` / `Work Active`.
- **Attendance & Evaluation:** Verified daily attendance (`logTrainingAttendance`) updates `completedHours` atomically inside a Firestore transaction. Training approval (`reviewCandidateTraining` with `APPROVE`) strictly enforces `completedHours >= minRequiredHours`. Supports `EXTEND_RETRAINING` (tracks `extensionCount` & `extendedEndDate`) and `REJECT` with mandatory remarks.
- **Compliance Notice:** Training prepares candidates for project eligibility and explicitly makes **no guaranteed employment or guaranteed income claims**.

## 2. Project Management & Assignments (`projects`, `project_assignments`, `payment_rates`)
- **Server-Only Project Registry:** `projects` and `payment_rates` enforce `allow read, write: if false` in Firestore rules; all reads/writes pass through Cloud Functions that scrub `corporateClientUid` and `assignedVendorUids` before returning data to candidates or cross-tenant partners.
- **Rate History:** Every project creation or hourly rate update automatically writes an immutable `payment_rates` snapshot (`hourlyRateInr`, `hourlyRatePaise`, `effectiveFrom`) linked via `activeRateSnapshotId`.
- **Batch Assignment:** `assignCandidatesToProject` supports 1–50 candidates per call, optional `vendorUid`, updates `candidates/{uid}.assignedProjectId` and `paymentRate`, writes immutable `audit_logs`, and sends candidate in-app notifications.
- **Lifecycle Controls:** `updateProjectStatus` supports `DRAFT`, `ACTIVE`, `PAUSED`, `CLOSED`, and `ARCHIVED` with mandatory audit reasons.
