# FutureZar — Configurable Recording Duration, Monotonic Timer, Pause/Resume & Unlimited Retakes

**Primary Module:** `src/services/videoRecordingEngine.js`  
**Studio UI:** `src/pages/candidate/sections/CandidateTaskRecorderPage.jsx`  
**Server Enforcement:** `workers/futurezar-api/src/index.js`

---

## 1. Admin-Configured Independent Task Durations

Super Admin configures **Required Recording Duration (Minutes)** independently for every task (for example: Tomato Cutting `15 min`, Potato Cutting `5 min`, Onion Peeling `3 min`, or custom `30 min`).

Resolution priority in `resolveTaskRequiredDuration(record)`:
1. `requiredDurationSeconds`
2. `requiredDurationMinutes * 60`
3. `recordingRequirements.minDurationSec`
4. `expectedDurationMinutes * 60`
5. Otherwise returns `isConfigured: false` with a clear configuration warning — **never silently assumes 15 minutes**.

Maximum clip duration is enforced **only** when explicitly configured by Super Admin (`recordingRequirements.maxDurationSec > 0`).

---

## 2. Monotonic Active Recording Timer (`performance.now()`)

`createActiveRecordingTimer()` tracks active recording time using `performance.now()` (avoiding wall-clock drift from `Date.now()`):

- **`start()`**: Resets accumulators and starts active segment tracking (`state = 'recording'`).
- **`pause()`**: Freezes active accumulation and begins tracking `pauseDurationMs` separately (`state = 'paused'`). Never resets elapsed time.
- **`resume()`**: Freezes pause accumulation and resumes active accumulation from exact previous elapsed duration (`state = 'recording'`). Paused time **never** counts toward required recording duration.
- **`stop()`**: Finalizes `activeDurationMs` and `pauseDurationMs` (`state = 'stopped'`).
- **`reset()`**: Resets state cleanly for a fresh retake attempt.

UI displays **Active Time**, **Paused Time (excluded)**, **Required Duration**, **Remaining Time**, **Attempt #**, and live state (`LIVE PREVIEW` / `REC` / `PAUSED` / `INSPECTING` / `REVIEW`).

---

## 3. Honest MediaRecorder Pause & Resume

`supportsMediaRecorderPauseResume()` verifies that `MediaRecorder.pause()` and `MediaRecorder.resume()` exist before invoking them. If a browser/codec throws or does not support pause/resume, the UI displays an explicit compatibility warning instead of silently pretending recording paused.

---

## 4. Actual Video Metadata Duration Inspection

When recording stops, `inspectRecordedVideoMetadata(blob)` loads the generated `Blob` into an HTML5 `<video>` element (including the Chromium WebM `duration === Infinity` seek workaround) to measure actual decoded media duration (`metadataDurationSec`):

- `validateRecordedVideo()` prefers `metadataDurationSec` over timer state alone.
- Applies a technical rounding tolerance (`METADATA_DURATION_TOLERANCE_SEC = 2` seconds, capped at 10% of short durations) for container metadata rounding, while rejecting materially shorter clips and showing the exact remaining shortfall time.
- Note: Client-side metadata checks provide immediate contributor UX validation; they are NOT treated as tamper-proof security. Cloudflare Worker `/api/b2-presign` and `/api/b2-complete` independently validate reported duration against the authoritative task configuration in Firestore.

---

## 5. Unlimited Retakes & Mandatory Video Review

`createRecordingAttemptTracker()` tracks every local attempt before final submission:
- `attemptNumber`, `retakeCount`, `startedAtIso`, `endedAtIso`, `activeDurationSec`, `pauseDurationSec`, `metadataDurationSec`, `selectedAttemptNumber`.
- Every retake revokes the previous object URL, marks that attempt `discarded`, resets the timer, and starts a fresh attempt. Discarded clips are **never uploaded to Backblaze B2** and cannot accidentally be submitted.
- After duration validation passes, the **Mandatory Video Review** screen lets the candidate play, pause, seek, inspect audio/video, and choose **`Retake Video`** or **`Confirm & Submit Video`**. No B2 upload begins until the candidate explicitly clicks **`Confirm & Submit Video`**.
