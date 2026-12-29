# FutureZar — Calendly Integration Architecture & Configuration Guide

**Module:** Phase 2.5 — Client Portal Sales Consultation Scheduling (Calendly Integration)  
**Status:** Architecture & Configuration Specification Only (No code changes, no credentials hardcoded, ready for Phase 2 implementation once the Calendly account is authorized).  
**Production Backend:** Cloudflare Workers (`workers/futurezar-api/`) + Cloud Firestore (`futurezar-b9ba2`, Spark-compatible).

---

## 1. End-to-End Integration Architecture

```mermaid
sequenceDiagram
  autonumber
  participant C as Client Dashboard (Browser)
  participant W as Cloudflare Worker (futurezar-api)
  participant CAL as Calendly API v2 & Widget
  participant FS as Cloud Firestore (futurezar-b9ba2)
  participant EM as Phase 6 Email Dispatcher

  C->>W: GET /api/meetings/config?inquiryId=... (Bearer Firebase ID Token)
  W->>FS: Verify customer_profiles/{uid} & inquiry ownership + read system_config/calendly_settings
  W-->>C: { configured, schedulingUrl, eventTypeName, trackingToken (HMAC-signed) }

  C->>CAL: Lazy-load Calendly Inline Widget (prefill name/email, timezone, utm_content=trackingToken)
  C->>CAL: Customer selects date/slot (auto-converted to local timezone) & confirms booking

  CAL->>W: POST /api/meetings/calendly-webhook (invitee.created + Calendly-Webhook-Signature)
  W->>W: Verify HMAC-SHA256 webhook signature & replay timestamp (<= 5 min)
  W->>W: Verify utm_content trackingToken HMAC -> extract authoritative customerUid & inquiryId
  W->>FS: Atomic commit: customer_meetings/{id} + customer_meeting_history + update customer_inquiries/{inquiryId}
  W->>EM: Dispatch branded multilingual Meeting Confirmation (Customer + Admin alert)

  Note over W,FS: Cloudflare Worker Cron (every 15 min) scans upcoming SCHEDULED meetings & sends 24h / 1h reminders idempotently
```

---

## 2. Functional Requirements & Design Breakdown

### 2.1 Customer Meeting Booking from Client Dashboard
- **Entry Points:**
  1. Dedicated **Meeting Bookings** tab inside `/corporate/dashboard` (Client Dashboard).
  2. Contextual **"Schedule Sales Consultation"** CTA directly on any open inquiry in **My Inquiries** (automatically binds that exact `inquiryId` and dataset category to the booking).
- **Frontend Implementation Pattern (Zero Bundle Bloat):**
  - Lazily load Calendly's embed script (`https://assets.calendly.com/assets/external/widget.js`) ONLY when the Customer opens the Meeting Bookings tab or booking modal.
  - Pre-populate customer `name`, `email`, and optional inquiry summary using `prefill` props so verified customers never re-type contact details.
  - Pass an opaque Worker-issued HMAC-signed `trackingToken` in `utm_content` (`utmSource: 'futurezar_client_portal'`, `utmCampaign: inquiryRef`).
  - Listen to `calendly.event_scheduled` postMessage event strictly for **UI loading feedback** ("Syncing your booking...") — never treat a browser postMessage as authoritative until the signed Calendly webhook commits `customer_meetings/{meetingId}` in Firestore.
- **Unconfigured Graceful State:**
  - When `GET /api/meetings/config` reports `configured: false`, the Client Dashboard renders a clean status card ("Online meeting scheduling is being activated — email `contact@thefuturezar.ai` to schedule directly") with zero broken embeds or console errors.

### 2.2 Sales Consultation Meeting Type
- **Canonical Event Type:** **"FutureZar AI Dataset Sales Consultation"** (configurable in Calendly, e.g., 30-minute video call via Google Meet / Zoom / Microsoft Teams).
- **Configurable Event Mapping (`system_config/calendly_settings`):**
  - Stores `salesEventTypeUri`, `salesEventTypeSlug`, `salesEventTypeName`, `durationMinutes`, and an optional `tierEventTypes` map (`SAMPLE`, `PILOT`, `ENTERPRISE`) so Super Admin can switch or add consultation event types without frontend or Worker code edits.
- **Event Filtering:** Webhook ingestion verifies that incoming events belong to configured FutureZar event types (or tags non-sales events separately) so unrelated personal calendar events never pollute the Client Portal.

### 2.3 Availability & Timezone Handling
- **Availability Authority:** Managed directly in Calendly (host working hours, buffer times before/after consultations, minimum scheduling notice, maximum booking horizon, and live Google/Outlook busy-calendar conflict checks).
- **Timezone Handling:**
  - **Booking UI:** Detects the customer's IANA timezone automatically (`Intl.DateTimeFormat().resolvedOptions().timeZone`, e.g., `Asia/Kolkata`, `America/New_York`, `Europe/London`, `Asia/Dubai`) and allows the customer to switch timezones natively inside Calendly.
  - **Storage Normalization:** Worker persists every scheduled slot in **UTC ISO-8601** (`startTimeUtc`, `endTimeUtc`) alongside `customerTimezone` (IANA identifier from Calendly invitee payload).
  - **Display Formatting:**
    - Client Dashboard renders times in the customer's active/recorded timezone with timezone abbreviation.
    - Super Admin Command Center renders times in Admin local timezone (e.g., IST) alongside the customer's timezone badge so there is zero ambiguity across international clients or DST shifts.

### 2.4 Meeting Confirmation, Cancellation & Rescheduling
All lifecycle mutations are synchronized authoritatively via **Calendly Webhooks v2**:

| Calendly Event / Trigger | Worker State Transition | Firestore & Notification Effects |
|---|---|---|
| `invitee.created` (new booking) | `SCHEDULED` | Creates `customer_meetings/{meetingId}` with Calendly `joinUrl`, `rescheduleUrl`, `cancelUrl`; appends `customer_meeting_history`; advances linked `customer_inquiries/{inquiryId}.status` to `Meeting Scheduled` (if `New Inquiry` or `Under Review`); sends confirmation email. |
| `invitee.canceled` (`rescheduled == false`) | `CANCELLED` | Updates `status: 'CANCELLED'`, records `canceledBy`, `cancellationReason`, `canceledAtUtc`; appends history; notifies Customer & Admin. |
| `invitee.canceled` (`rescheduled == true`) + subsequent `invitee.created` (`old_invitee` set) | Old record → `RESCHEDULED`; New record → `SCHEDULED` | Links `rescheduledToMeetingId` & `previousMeetingId` cleanly so Admin and Customer see a single coherent reschedule trail instead of an orphan cancellation; resets reminder flags (`h24: false, h1: false`) for the new slot; sends Rescheduled Confirmation email. |
| Customer / Admin clicks **Cancel** inside FutureZar | Worker calls Calendly API `POST /scheduled_events/{eventUuid}/cancellation` | Authorizes ownership (`customerUid == caller.uid` or `isAdminOrAbove`), forwards reason to Calendly API, and updates Firestore cleanly (deduplicated with subsequent webhook). |
| Customer clicks **Reschedule** inside FutureZar | Opens Calendly's authoritative `rescheduleUrl` | Preserves Calendly slot locking & calendar invite update; webhook syncs the new slot automatically. |

### 2.5 Admin Dashboard Meeting Management
Dedicated **Calendly / Meeting Management** module in Super Admin Command Center:
- **Live Meeting Queue & Filters:** Tabs for `Upcoming`, `Today`, `Rescheduled`, `Completed`, `Cancelled`, `No-Show`, and `Unmatched Review` (for bookings made without a signed portal tracking token).
- **Columns & Details:** Customer Name, Company, Business Email, International Phone, Linked Inquiry Ref & Dataset Category, Scheduled Slot (Admin local + Customer TZ), Meeting Join Link, Status Badge, and Audit History.
- **Admin Operations:**
  - Open Join Link directly.
  - Cancel meeting with reason (propagates to Calendly API via Worker).
  - Mark post-call outcome (`COMPLETED` or `NO_SHOW`) and record internal sales consultation notes.
  - One-click jump to linked **Customer Inquiry** or **Create Quotation**.
- **Admin Configuration Section (Super Admin Only):**
  - Displays masked connection status (`Connected via OAuth` / `Connected via PAT` / `Not Configured`), active Organization URI, Webhook Subscription status (`Active` / `Missing`), and last webhook received timestamp.
  - Allows editing non-secret settings (`enabled`, `schedulingUrl`, `salesEventTypeUri`, reminder lead times `[24h, 1h]`, `useBrandedReminders` toggle).
  - Never displays or accepts plaintext API secrets in Firestore or browser localStorage.

### 2.6 Email Notifications & Reminders
Integrates cleanly with the **Phase 6 Professional Email System** (`no-reply@thefuturezar.ai` / `contact@thefuturezar.ai`) while avoiding duplicate email spam:

| Notification Type | Trigger Mechanism | Recipient | Deduplication / Guard |
|---|---|---|---|
| **Meeting Confirmation** | `invitee.created` webhook | Customer + Sales Admin alert | Deduplicated via `calendly_webhook_events/{eventId}` |
| **Meeting Rescheduled** | `invitee.created` with `old_invitee` | Customer + Sales Admin | Links old/new timestamps clearly |
| **Meeting Cancelled** | `invitee.canceled` (`rescheduled == false`) | Customer + Sales Admin | Includes cancellation reason & re-book CTA |
| **24-Hour & 1-Hour Reminders** | **Cloudflare Worker Cron Trigger** (`*/15 * * * *`) | Customer (in customer's preferred language & timezone) | Atomic `remindersSent.h24` / `remindersSent.h1` flags on `customer_meetings/{id}`; skips `CANCELLED`/`RESCHEDULED`/`COMPLETED` |

> **Configuration Recommendation:** When FutureZar branded multilingual reminders are enabled (`useBrandedReminders: true`), disable duplicate reminder emails inside the Calendly Event Type workflow while keeping Calendly's native calendar invitation (`.ics`) active so the event automatically lands on the customer's Google/Outlook/Apple Calendar.

### 2.7 Customer & Inquiry Record Association (Anti-IDOR)
- **Primary Association (Cryptographically Bound):**
  1. When `GET /api/meetings/config` runs for authenticated Customer `uid`, Worker validates that any passed `inquiryId` belongs to `uid` (`customer_inquiries/{inquiryId}.customerUid === uid`).
  2. Worker signs a compact token: `trackingToken = base64url(JSON.stringify({ uid, inquiryId, datasetId, exp, nonce })) + '.' + HMAC_SHA256(CALENDLY_STATE_SIGNING_SECRET)`.
  3. On `invitee.created`, Worker verifies `trackingToken` signature and extracts the authoritative `customerUid` and `inquiryId`. Modifying UTM query params in the browser invalidates the HMAC and is rejected.
- **Fallback Association (Direct Link Bookings):**
  - If no valid `trackingToken` is present, Worker looks up `invitee.email.toLowerCase()` against verified `customer_profiles` (`businessEmail`).
  - If matched, associates with `customerUid` and sets `associationSource: 'email_fallback'`.
  - If unmatched, saves with `customerUid: null`, `associationStatus: 'UNMATCHED'` strictly visible to Super Admin for manual linking — **never readable by any Customer**.
- **Bidirectional Sync:**
  - `customer_meetings/{meetingId}` stores `customerUid`, `inquiryId`, `inquiryRef`, `datasetId`, `companyName`, `calendlyEventUri`, `calendlyInviteeUri`.
  - `customer_inquiries/{inquiryId}` updates `latestMeetingId`, `latestMeetingStartUtc`, `latestMeetingStatus`, and advances inquiry status to `Meeting Scheduled` if currently `New Inquiry` or `Under Review`.

---

## 3. Firestore Data Model Additions (Phase 2.5)

| Collection / Document | Purpose | Read / Write Access |
|---|---|---|
| `system_config/calendly_settings` | Non-secret settings: `enabled`, `schedulingUrl`, `salesEventTypeUri`, `salesEventTypeName`, `durationMinutes`, `tierEventTypes`, `reminderHoursBefore`, `useBrandedReminders`, `webhookSubscriptionUri`, `updatedByUid`, `updatedAt` | Authenticated Read (public subset via Worker); Super Admin Write |
| `system_config_secrets/calendly_oauth` *(optional if OAuth tokens stored in Firestore instead of Cloudflare KV)* | **AES-256-GCM encrypted** OAuth `accessTokenEnc`, `refreshTokenEnc`, `iv`, `expiresAtUtc` — key held ONLY in Worker secret `CALENDLY_TOKEN_ENCRYPTION_KEY` | **Firestore Client Rules: `allow read, write: if false;`** (Worker Service Account ONLY) |
| `customer_meetings/{meetingId}` | Deterministic ID derived from Calendly invitee UUID (`cal_{inviteeUuid}`): `customerUid`, `inquiryId`, `inquiryRef`, `datasetId`, `companyName`, `inviteeName`, `inviteeEmail`, `customerTimezone`, `eventTypeName`, `startTimeUtc`, `endTimeUtc`, `joinUrl`, `rescheduleUrl`, `cancelUrl`, `status`, `previousMeetingId`, `rescheduledToMeetingId`, `remindersSent`, `adminNotes`, `associationSource`, `createdAt`, `updatedAt` | Customer Read own (`customerUid == uid()`); Admin/Super Admin Read & update `adminNotes`/`status` (`COMPLETED`/`NO_SHOW`); Worker Write |
| `customer_meeting_history/{historyId}` | Immutable timeline of every booking, reschedule, cancellation, and status change | Owner Read own; Admin Read; **Immutable Worker-only Create** |
| `calendly_webhook_events/{eventId}` | Idempotency log (`eventId`, `eventType`, `receivedAtUtc`, `signatureVerified`, `meetingId`) preventing replay processing | **Firestore Client Rules: `allow read, write: if false;`** (Worker ONLY) |

---

## 4. Cloudflare Worker API Endpoints (Planned for Phase 2.5)

| Method | Route | Auth | Responsibility |
|---|---|---|---|
| `GET` | `/api/meetings/config` | Verified Customer / Admin | Returns non-secret Calendly scheduling URL, event metadata, and HMAC-signed `trackingToken` bound to `caller.uid` (+ verified `inquiryId`) |
| `POST` | `/api/meetings/calendly-webhook` | `Calendly-Webhook-Signature` HMAC | Verifies signature & timestamp, deduplicates event, syncs `customer_meetings` & `customer_inquiries`, dispatches Phase 6 emails |
| `POST` | `/api/meetings/:meetingId/cancel` | Meeting Owner (`customerUid`) or Super Admin | Cancels scheduled meeting via Calendly API v2 (`POST /scheduled_events/{uuid}/cancellation`) and logs audit history |
| `GET` | `/api/meetings/admin/oauth/start` | Super Admin | Generates CSRF-signed OAuth state and redirects to Calendly OAuth authorize URL (when using OAuth mode) |
| `GET` | `/api/meetings/oauth/callback` | Verified OAuth `state` HMAC | Exchanges authorization `code` for tokens, encrypts with AES-256-GCM, stores encrypted token record, registers webhook subscription |
| `GET` | `/api/meetings/admin/health` | Super Admin | Reports `authMode`, token validity, active webhook subscription status, and configured event type (zero secrets exposed) |
| **Cron** | `scheduled()` (`*/15 * * * *`) | Cloudflare Internal | Dispatches due 24h & 1h branded meeting reminders idempotently |

---

## 5. Secure OAuth / API Configuration Requirements (Backend Environment Variables Only)

> **Security Rule:** NEVER place Calendly credentials in `src/`, `.env`, `.env.local`, `VITE_*` variables, Git commits, or plaintext Firestore documents. All secrets MUST be provisioned strictly via `wrangler secret put` in `workers/futurezar-api/`.

### Option 1 — Calendly OAuth 2.0 (Recommended for Production / Multi-Host / Auto-Refreshing Tokens)
| Cloudflare Worker Secret | Purpose | Required When |
|---|---|---|
| `CALENDLY_AUTH_MODE` | Set to `oauth` | OAuth mode |
| `CALENDLY_CLIENT_ID` | Calendly OAuth App Client ID | OAuth mode |
| `CALENDLY_CLIENT_SECRET` | Calendly OAuth App Client Secret | OAuth mode |
| `CALENDLY_REDIRECT_URI` | Exact callback URL (`https://<worker-host>/api/meetings/oauth/callback`) registered in Calendly Developer Portal | OAuth mode |
| `CALENDLY_TOKEN_ENCRYPTION_KEY` | 32-byte random base64 key for AES-256-GCM encryption of stored OAuth access/refresh tokens | OAuth mode |
| `CALENDLY_WEBHOOK_SIGNING_KEY` | Webhook signing key returned when creating the Calendly webhook subscription | Always (Webhook security) |
| `CALENDLY_STATE_SIGNING_SECRET` | 32-byte random secret signing `utm_content` tracking tokens & OAuth CSRF state | Always (Anti-IDOR & CSRF) |

### Option 2 — Calendly Personal Access Token (Simpler Alternative for Single FutureZar Sales Account)
| Cloudflare Worker Secret | Purpose | Required When |
|---|---|---|
| `CALENDLY_AUTH_MODE` | Set to `pat` | PAT mode |
| `CALENDLY_PAT` | Calendly API v2 Personal Access Token | PAT mode |
| `CALENDLY_WEBHOOK_SIGNING_KEY` | Webhook signing key from Calendly webhook subscription | Always |
| `CALENDLY_STATE_SIGNING_SECRET` | 32-byte random secret signing `utm_content` tracking tokens | Always |

### Non-Secret Worker `[vars]` (Safe in `wrangler.toml`)
- `CALENDLY_API_BASE_URL = "https://api.calendly.com"`
- `CALENDLY_WEBHOOK_TOLERANCE_SECONDS = "300"` (5-minute anti-replay window)

### Calendly Plan Prerequisite Note
- **Calendly Webhooks v2 API** (`POST /webhook_subscriptions`) requires a **Calendly Standard (or higher) paid plan** (Free Calendly plans do not support API webhook subscriptions). When authorizing the account in Phase 2.5, confirm the Calendly plan tier; if on Free temporarily, the inline booking embed still works with honest "Manual Admin Sync" mode until webhooks are active, and full automated confirmation/reschedule/cancel sync activates automatically on Standard+.

---

## 6. Checklist of Inputs Needed Later (Do Not Provide Until Phase 2.5 Starts)
When Phase 2.5 is ready for implementation, we will request:
1. Preferred auth mode (**OAuth App** vs. **Personal Access Token**).
2. Confirmation of Calendly plan tier (for Webhook v2 support) and Sales Consultation Event Type name/duration.
3. Execution of `wrangler secret put` commands on your Cloudflare Worker account (secrets stay strictly in your Cloudflare dashboard, never in repo code).
4. Confirmation of whether to enable **FutureZar branded multilingual reminders** (disabling duplicate Calendly reminder emails) or keep Calendly's native reminders.

---

## 7. Stage 4 Local Implementation Status (Verified Locally — Pending Live Secrets & Deployment)
- **Implemented Locally:**
  - `workers/futurezar-api/src/calendlyService.js` + routes in `index.js`: `GET /api/meetings/config`, `GET /api/meetings`, `POST /api/meetings/:meetingId/cancel`, `POST /api/meetings/calendly-webhook`, `GET /api/admin/meetings`, `GET /api/admin/meetings/health`, `PATCH /api/admin/meetings/:meetingId`, and `scheduled()` reminder runner (`runScheduledMeetingReminders`).
  - `src/pages/corporate/ClientMarketplaceModules.jsx` (`ClientMeetingsSection`): lazy-loads `https://assets.calendly.com/assets/external/widget.js` on demand with prefilled verified name/email and HMAC-signed `trackingToken` (`utmContent`), with honest `contact@thefuturezar.ai` fallback when unconfigured.
  - `src/pages/superadmin/MarketplaceOperationsPanel.jsx` (`Meetings & Calendly` tab): displays non-secret readiness badges, saves non-secret `system_config/calendly_settings`, and lists synced meetings with UTC + client IANA timezone.
  - Firestore collections & strict rules (Section 23 in `firestore.rules`): `client_meetings` (direct SDK read Admin-only; clients read sanitized records via Worker), `calendly_webhook_events` (`read, write: if false`), plus composite indexes in `firestore.indexes.json`.
- **Not Yet Active (Requires Owner External Setup & Manual Deployment):**
  - Setting Worker secrets (`CALENDLY_AUTH_MODE`, `CALENDLY_PAT` or OAuth credentials, `CALENDLY_WEBHOOK_SIGNING_KEY`, `CALENDLY_STATE_SIGNING_SECRET`) via `wrangler secret put`.
  - Creating the live Calendly Webhook Subscription pointing to `https://<worker-host>/api/meetings/calendly-webhook` (requires Calendly Standard+ plan).
  - Enabling `[triggers] crons = ["*/15 * * * *"]` and `CALENDLY_CRON_ENABLED = "true"` in `workers/futurezar-api/wrangler.toml` (reminders remain honestly reported as inactive until configured and deployed).
