# FutureZar — Three-Layer Task Submission Locking & Revision Preservation

**Enforcement Layers:**
1. Candidate UI (`CandidateRecordingTasksPage.jsx`, `CandidateTaskInstructionsPage.jsx`, `CandidateTaskRecorderPage.jsx`)
2. Cloud Firestore Security Rules (`firestore.rules`)
3. Cloudflare Worker Backend API (`workers/futurezar-api/src/index.js`)

---

## 1. Lock Behavior After Final Submission

Once `/api/b2-complete` confirms the uploaded object exists in private Backblaze B2 (via S3 `HEAD` size + MIME check) and commits Firestore atomically:

- Assignment `status` transitions to **`Submitted`**, `qcStatus` to **`PENDING_QC`**, `approvalStatus` to **`Pending`**.
- **Layer 1 (Candidate UI):**
  - Task Cards in Project Details display **`Submitted — Awaiting QC`** and disable the recording button (**Recording Locked**).
  - Direct visits or browser refreshes to `/candidate/tasks/:assignmentId` or `/candidate/tasks/:assignmentId/record` re-fetch live Firestore assignment status and display the locked status card instead of the recorder.
  - A `submittingRef` mutex lock prevents duplicate uploads from rapid/repeated clicks on **Confirm & Submit Video**.
- **Layer 2 (Firestore Security Rules):**
  - `dataset_task_assignments` candidate `allow update` restricts `resource.data.status in ['Pending', 'Assigned', 'In Progress', 'Revision Requested']` — strictly blocking any candidate write once `Submitted` or `Completed`.
  - `dataset_video_submissions` allows `create` only once per deterministic ID `${taskId}_${candidateUid}` and restricts `update` strictly to `isSuperAdmin() || hasStaffPermission('qc.review')` — preventing candidates from overwriting submitted videos or modifying QC fields.
- **Layer 3 (Cloudflare Worker API):**
  - `POST /api/b2-presign` and `POST /api/b2-complete` reject any upload request for a `Submitted` or `Completed` assignment with **HTTP 409 (`TASK_LOCKED` / `DUPLICATE_SUBMISSION`)** unless Super Admin / authorized QC staff explicitly set `Revision Requested`.
  - Single-use upload sessions (`dataset_upload_sessions`) prevent replay of completed or expired sessions.

---

## 2. Authorized Revision Unlock & Immutable Previous Submission Preservation

Only verified Super Admin (`role == 'super_admin'`) or active staff with explicit `qc.review` permission may invoke `POST /api/qc/:submissionId/request-revision` (requiring a mandatory revision reason):

1. Assignment `status` updates to **`Revision Requested`**, displaying the reviewer's revision notes prominently on the Task Card, Instructions page, and Recording Studio.
2. Recording is re-enabled with unlimited local retakes for the new revision attempt.
3. On revision completion (`POST /api/b2-complete`):
   - A brand-new private Backblaze B2 object key (`..._rev{N}_...`) is generated server-side — the previous B2 video object is **never overwritten**.
   - A full immutable snapshot of the previous submission (`revisionNumber`, `storageBucket`, `storageObjectKey`, `storageEtag`, `fileSizeBytes`, `durationSec`, `mimeType`, `submittedAt`, `qcStatus`, `qcReason`, `qcNotes`, `reviewedBy`, `reviewedAt`, `archivedAt`) is appended to `previousSubmissions[]` (alongside `previousObjectKeys[]`).
   - An immutable `REVISION_RESUBMITTED` entry is appended to `dataset_qc_history`.
   - Assignment locks back to **`Submitted` (`PENDING_QC`)** awaiting the next QC review.
4. Once approved (**`Completed`**), the task is permanently locked across all three layers.
