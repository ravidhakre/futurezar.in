# FutureZar — Candidate Project & Task Recording Workflow

**Firebase Project:** `futurezar-b9ba2`  
**Architecture:** React + Vite (GoDaddy Shared Hosting) • Cloudflare Workers API • Firebase Auth + Firestore (Spark) • Private Backblaze B2  

---

## 1. End-to-End Navigation Flow

The Candidate recording workflow uses a structured four-stage progression without creating duplicate Firestore collections:

| Step | Route | Component | Purpose |
|---|---|---|---|
| **Step 1 — Assigned Projects List** | `/candidate/tasks` | `CandidateRecordingTasksPage.jsx` | Groups the logged-in candidate's own `dataset_task_assignments` by `projectId` into separate Project Cards showing category, description, total/available/submitted/completed task counts, and progress bar. |
| **Step 2 — Project Details & Task Cards** | `/candidate/tasks/project/:projectId` | `CandidateRecordingTasksPage.jsx` | Displays project name, description, project-level instructions, general recording guidelines, progress bar, and **all tasks assigned to the candidate under that project together as individual task cards**. |
| **Step 3 — Task Instructions & Compatibility Gate** | `/candidate/tasks/:assignmentId` | `CandidateTaskInstructionsPage.jsx` | Displays 5 separated sections (A. Project Instructions, B. Task-Specific Instructions, C. Step-by-Step Instructions, D. Technical Requirements with prominent Required Video Duration, E. Quality Checklist), runs capability-based Device Compatibility Checks, and enforces instruction acknowledgement before unlocking **Start Recording**. |
| **Step 4 — Recording Studio & Mandatory Review** | `/candidate/tasks/:assignmentId/record` | `CandidateTaskRecorderPage.jsx` | Live preview, camera switch, monotonic `performance.now()` active timer, pause/resume, unlimited retakes, actual video metadata duration inspection, and mandatory Video Review (`Retake Video` vs `Confirm & Submit Video`). |

---

## 2. Additive Schema Extensions (Backward-Compatible)

All new fields are additive on existing Phase 2–4 collections; existing Client Project workflows and legacy records without optional fields continue working cleanly:

- **`dataset_projects`:**
  - `generalGuidelines` (optional string) — general guidelines displayed alongside `instructions` when candidates open the project.
- **`dataset_tasks`:**
  - `description` (optional short summary)
  - `stepByStepInstructions` (optional newline-delimited steps)
  - `requiredDurationMinutes` & `requiredDurationSeconds` (independently configured per task by Super Admin — e.g. 3 min, 5 min, 15 min, 30 min; **zero hardcoded 15-minute assumption**).
  - Legacy tasks without a configured duration return `{ isConfigured: false }` from `resolveTaskRequiredDuration()` and display a clear Admin warning badge instead of silently assuming 15 minutes.
- **`dataset_task_assignments`:**
  - Sanitized candidate-safe copies of `projectDescription`, `projectInstructions`, `generalGuidelines`, `projectStatus`, `taskDescription`, `stepByStepInstructions`, `requiredDurationMinutes`, `requiredDurationSeconds`.
  - Sensitive admin/client owner fields (`ownerName`, `ownerOrganization`, `ownerEmail`) are strictly stripped and never stored in candidate assignments.

---

## 3. Capability-Based Device Compatibility Check (No Android Version Block)

`runDeviceCompatibilityCheck()` in `src/services/videoRecordingEngine.js` verifies actual browser and hardware capabilities:
- Secure HTTPS context
- `navigator.mediaDevices.getUserMedia` availability
- `MediaRecorder` API availability & `pause()`/`resume()` support detection
- Supported video MIME types & codecs
- Live camera availability & permission
- Live microphone availability & permission (when `audioRequired` is true)
- Required resolution capability against active/max camera capabilities
- Orientation guidance (`Portrait` / `Landscape`)

**No Android 6 or OS version block exists anywhere.** Any device passing actual capability checks and task requirements is permitted to record.
