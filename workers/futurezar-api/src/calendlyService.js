/**
 * FutureZar — Stage 4: Calendly v2 Integration, Webhook Verification & Meetings Engine (Cloudflare Worker)
 *
 * Strictly implements `CALENDLY_INTEGRATION_ARCHITECTURE.md`:
 * 1. Official Calendly Webhook v2 Signature Verification (`Calendly-Webhook-Signature: t=...,v1=...`):
 *    - Computes HMAC-SHA256 over `${t}.${rawBody}` using `CALENDLY_WEBHOOK_SIGNING_KEY`.
 *    - Enforces configurable replay tolerance (`CALENDLY_WEBHOOK_TOLERANCE_SECONDS`, default `300s` = 5 min).
 *    - Fails CLOSED when webhook signing secret is unconfigured.
 * 2. Strict Webhook Deduplication (`calendly_webhook_events/{eventHash}` with `exists: false`).
 * 3. Anti-IDOR `trackingToken` (`utm_content`) signed with HMAC-SHA256 (`CALENDLY_STATE_SIGNING_SECRET`):
 *    - Binds verified `{ uid, inquiryId, quotationId, consultationType, exp, nonce }`.
 *    - Never trusts client-supplied meeting IDs or unsigned UTM parameters.
 * 4. Official Calendly Events Supported:
 *    - `invitee.created` (new booking + rescheduled booking with `old_invitee`)
 *    - `invitee.canceled` (true cancellation vs. `rescheduled: true` transition)
 * 5. Preserves UTC ISO-8601 (`startTimeUtc`, `endTimeUtc`) + IANA timezone (`clientTimezone`).
 * 6. Dispatches decoupled Stage 2 Email Gateway templates (`meeting_confirmation`, `meeting_cancelled`,
 *    `meeting_rescheduled`, `meeting_reminder`) without rolling back persisted meeting records.
 */

import { PUBLIC_SUPPORT_EMAIL, sanitizeField, validateSafeHttpsUrl } from './emailTemplates.js';
import { dispatchTransactionalEmail } from './emailService.js';
import {
  generateMarketplaceId,
  isAdminCaller,
  resolveApprovedClientAuthorization,
  writeMarketplaceAuditLog,
} from './marketplaceService.js';

export const CONSULTATION_PURPOSES = [
  'general_consultation',
  'dataset_requirements',
  'pilot_collection',
  'enterprise_program',
  'quotation_clarification',
];

export const MEETING_STATUSES = ['SCHEDULED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW'];
const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300; // 5 minutes
const TRACKING_TOKEN_TTL_SEC = 7200; // 2 hours

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToString(b64) {
  const norm = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  return atob(padded);
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message || '')));
  return bytesToHex(new Uint8Array(sig));
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input || '')));
  return bytesToHex(new Uint8Array(digest));
}

function constantTimeEqual(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i += 1) diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  return diff === 0;
}

function randomHex(byteCount = 8) {
  const b = new Uint8Array(byteCount);
  crypto.getRandomValues(b);
  return bytesToHex(b);
}

export function getCalendlyRuntimeConfig(env = {}) {
  const authMode = String(env.CALENDLY_AUTH_MODE || (env.CALENDLY_PAT ? 'pat' : env.CALENDLY_CLIENT_ID ? 'oauth' : 'unconfigured'))
    .trim()
    .toLowerCase();
  const pat = String(env.CALENDLY_PAT || '').trim();
  const clientId = String(env.CALENDLY_CLIENT_ID || '').trim();
  const clientSecret = String(env.CALENDLY_CLIENT_SECRET || '').trim();
  const webhookSigningKey = String(env.CALENDLY_WEBHOOK_SIGNING_KEY || '').trim();
  const stateSigningSecret = String(env.CALENDLY_STATE_SIGNING_SECRET || '').trim();
  const apiBaseUrl = String(env.CALENDLY_API_BASE_URL || 'https://api.calendly.com').trim().replace(/\/+$/, '');
  const webhookToleranceSeconds = clampInt(env.CALENDLY_WEBHOOK_TOLERANCE_SECONDS, 60, 900, DEFAULT_WEBHOOK_TOLERANCE_SEC);
  const defaultSchedulingUrl = validateSafeHttpsUrl(env.CALENDLY_SCHEDULING_URL || '', { allowEmpty: true }) || '';

  const apiConfigured =
    (authMode === 'pat' && Boolean(pat)) ||
    (authMode === 'oauth' && Boolean(clientId && clientSecret));

  return {
    authMode,
    apiBaseUrl,
    apiConfigured,
    pat,
    webhookKeyConfigured: Boolean(webhookSigningKey),
    webhookSigningKey,
    stateSecretConfigured: Boolean(stateSigningSecret),
    stateSigningSecret,
    webhookToleranceSeconds,
    defaultSchedulingUrl,
    cronRemindersConfigured: Boolean(env.CALENDLY_CRON_ENABLED === 'true'),
  };
}

export async function loadCalendlySystemSettings(firestore, env = {}) {
  const runtime = getCalendlyRuntimeConfig(env);
  const defaults = {
    enabled: Boolean(runtime.defaultSchedulingUrl),
    schedulingUrl: runtime.defaultSchedulingUrl,
    salesEventTypeName: 'FutureZar AI Dataset Consultation',
    durationMinutes: 30,
    purposeUrls: {},
    useBrandedReminders: false,
    reminderHoursBefore: [24, 1],
    updatedAt: '',
  };
  if (!firestore) return defaults;
  try {
    const doc = await firestore.getDoc('system_config', 'calendly_settings');
    if (!doc) return defaults;
    const schedulingUrl = validateSafeHttpsUrl(doc.schedulingUrl || runtime.defaultSchedulingUrl, { allowEmpty: true }) || '';
    const rawPurposeUrls = doc.purposeUrls && typeof doc.purposeUrls === 'object' ? doc.purposeUrls : {};
    const purposeUrls = {};
    for (const p of CONSULTATION_PURPOSES) {
      const safe = validateSafeHttpsUrl(rawPurposeUrls[p] || '', { allowEmpty: true });
      if (safe) purposeUrls[p] = safe;
    }
    return {
      enabled: doc.enabled !== false && Boolean(schedulingUrl),
      schedulingUrl,
      salesEventTypeName: sanitizeField(doc.salesEventTypeName || defaults.salesEventTypeName, 120),
      durationMinutes: clampInt(doc.durationMinutes, 10, 180, 30),
      purposeUrls,
      useBrandedReminders: Boolean(doc.useBrandedReminders),
      reminderHoursBefore: Array.isArray(doc.reminderHoursBefore) ? doc.reminderHoursBefore : [24, 1],
      updatedAt: String(doc.updatedAt || ''),
    };
  } catch {
    return defaults;
  }
}

/**
 * Signs an anti-IDOR HMAC tracking token passed in Calendly `utm_content`.
 */
export async function signCalendlyTrackingToken(payload, secret, now = new Date()) {
  if (!secret) return '';
  const body = {
    uid: String(payload.uid || ''),
    inq: String(payload.inquiryId || ''),
    qte: String(payload.quotationId || ''),
    pur: String(payload.purpose || 'general_consultation'),
    exp: Math.floor(now.getTime() / 1000) + TRACKING_TOKEN_TTL_SEC,
    n: randomHex(6),
  };
  const encoded = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(body)));
  const sig = (await hmacSha256Hex(secret, encoded)).slice(0, 32);
  return `${encoded}.${sig}`;
}

export async function verifyCalendlyTrackingToken(token, secret, now = new Date()) {
  if (!token || !secret || !String(token).includes('.')) {
    return { valid: false, reason: 'MISSING_OR_MALFORMED' };
  }
  const [encoded, sig] = String(token).split('.');
  if (!encoded || !sig) return { valid: false, reason: 'MALFORMED' };
  const expected = (await hmacSha256Hex(secret, encoded)).slice(0, 32);
  if (!constantTimeEqual(sig, expected)) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }
  try {
    const parsed = JSON.parse(base64UrlToString(encoded));
    const nowSec = Math.floor(now.getTime() / 1000);
    if (!parsed?.uid || !Number.isFinite(parsed.exp) || parsed.exp < nowSec) {
      return { valid: false, reason: 'EXPIRED_TOKEN' };
    }
    return {
      valid: true,
      clientUid: String(parsed.uid),
      inquiryId: String(parsed.inq || ''),
      quotationId: String(parsed.qte || ''),
      purpose: String(parsed.pur || 'general_consultation'),
    };
  } catch {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
}

/**
 * Verifies official Calendly Webhook v2 `Calendly-Webhook-Signature` header (`t=...,v1=...`)
 * with strict replay tolerance (default 5 minutes = 300s).
 */
export async function verifyCalendlyWebhookSignature({
  signatureHeader = '',
  rawBody = '',
  signingKey = '',
  toleranceSeconds = DEFAULT_WEBHOOK_TOLERANCE_SEC,
  now = new Date(),
}) {
  if (!signingKey) {
    return { valid: false, code: 'WEBHOOK_SIGNING_KEY_NOT_CONFIGURED', httpStatus: 503, message: 'Calendly webhook signing key is not configured.' };
  }
  const header = String(signatureHeader || '').trim();
  if (!header) {
    return { valid: false, code: 'MISSING_SIGNATURE', httpStatus: 401, message: 'Missing Calendly-Webhook-Signature header.' };
  }

  let timestampStr = '';
  const signatures = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=').map((s) => String(s || '').trim());
    if (k === 't') timestampStr = v;
    if (k === 'v1' && v) signatures.push(v);
  }

  const timestampSec = Number(timestampStr);
  if (!timestampStr || !Number.isFinite(timestampSec) || signatures.length === 0) {
    return { valid: false, code: 'INVALID_SIGNATURE_HEADER', httpStatus: 401, message: 'Malformed Calendly-Webhook-Signature header.' };
  }

  const nowSec = Math.floor(now.getTime() / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSeconds) {
    return {
      valid: false,
      code: 'WEBHOOK_TIMESTAMP_EXPIRED',
      httpStatus: 401,
      message: `Webhook timestamp outside ${toleranceSeconds}s replay tolerance window.`,
    };
  }

  const expectedHex = await hmacSha256Hex(signingKey, `${timestampStr}.${rawBody}`);
  const matched = signatures.some((sig) => constantTimeEqual(sig.toLowerCase(), expectedHex.toLowerCase()));
  if (!matched) {
    return { valid: false, code: 'INVALID_WEBHOOK_SIGNATURE', httpStatus: 401, message: 'Invalid Calendly webhook HMAC signature.' };
  }

  return { valid: true, timestampSec };
}

function extractCalendlyUuid(uri = '') {
  const parts = String(uri || '').trim().replace(/\/+$/, '').split('/');
  const last = parts[parts.length - 1] || '';
  return last.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function formatUtcMeetingLabel(isoString) {
  const ms = Date.parse(String(isoString || ''));
  if (!Number.isFinite(ms)) return String(isoString || '');
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

/**
 * Handles public Calendly webhook receiver (`POST /api/meetings/calendly-webhook`).
 * Authenticated strictly via `Calendly-Webhook-Signature` HMAC-SHA256 + 5-min replay window.
 */
export async function handleCalendlyWebhookRequest({
  request,
  env,
  firestore,
  deps = {},
  now,
  jsonResponse,
}) {
  if (!firestore.configured && !deps.firestore) {
    return jsonResponse({ ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Firestore is not configured.' }, 503, request, env);
  }

  const runtime = getCalendlyRuntimeConfig(env);
  const rawBody = await request.text();
  if (rawBody.length > 64 * 1024) {
    return jsonResponse({ ok: false, status: 'PAYLOAD_TOO_LARGE', message: 'Webhook payload exceeds 64 KB cap.' }, 413, request, env);
  }

  const sigCheck = await verifyCalendlyWebhookSignature({
    signatureHeader: request.headers.get('Calendly-Webhook-Signature') || '',
    rawBody,
    signingKey: runtime.webhookSigningKey,
    toleranceSeconds: runtime.webhookToleranceSeconds,
    now,
  });
  if (!sigCheck.valid) {
    return jsonResponse({ ok: false, status: sigCheck.code, message: sigCheck.message }, sigCheck.httpStatus, request, env);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, status: 'INVALID_JSON', message: 'Webhook body must be valid JSON.' }, 400, request, env);
  }

  const eventType = String(parsed?.event || '').trim();
  const payload = parsed?.payload && typeof parsed.payload === 'object' ? parsed.payload : null;
  if (!['invitee.created', 'invitee.canceled'].includes(eventType) || !payload) {
    return jsonResponse(
      { ok: false, status: 'UNSUPPORTED_WEBHOOK_EVENT', message: `Unsupported Calendly event "${eventType || 'none'}".` },
      400,
      request,
      env
    );
  }

  const inviteeUri = String(payload.uri || '').trim();
  const inviteeUuid = extractCalendlyUuid(inviteeUri);
  const inviteeEmail = String(payload.email || '').trim().toLowerCase();
  const inviteeName = sanitizeField(payload.name || 'Client', 120);
  const clientTimezone = sanitizeField(payload.timezone || 'UTC', 64);
  const scheduledEvent = payload.scheduled_event && typeof payload.scheduled_event === 'object' ? payload.scheduled_event : {};
  const eventUri = String(scheduledEvent.uri || payload.event || '').trim();
  const startTimeUtc = String(scheduledEvent.start_time || '').trim();
  const endTimeUtc = String(scheduledEvent.end_time || '').trim();
  const eventTitle = sanitizeField(scheduledEvent.name || 'FutureZar Consultation', 140);
  const joinUrl = validateSafeHttpsUrl(scheduledEvent?.location?.join_url || '', { allowEmpty: true }) || '';
  const cancelUrl = validateSafeHttpsUrl(payload.cancel_url || '', { allowEmpty: true }) || '';
  const rescheduleUrl = validateSafeHttpsUrl(payload.reschedule_url || '', { allowEmpty: true }) || '';

  if (!inviteeUuid || !inviteeEmail || (eventType === 'invitee.created' && !Number.isFinite(Date.parse(startTimeUtc)))) {
    return jsonResponse(
      { ok: false, status: 'INVALID_WEBHOOK_PAYLOAD', message: 'Missing required Calendly invitee or scheduled_event fields.' },
      400,
      request,
      env
    );
  }

  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const dedupInput = `${eventType}|${inviteeUri}|${String(parsed.created_at || '')}|${Boolean(payload.rescheduled)}`;
  const eventDedupId = `calwh_${(await sha256Hex(dedupInput)).slice(0, 32)}`;

  // Atomic deduplication check
  const existingWh = await firestore.getDoc('calendly_webhook_events', eventDedupId).catch(() => null);
  if (existingWh) {
    return jsonResponse({ ok: true, deduplicated: true, eventId: eventDedupId }, 200, request, env);
  }

  const meetingId = `cal_${inviteeUuid}`;

  // Resolve client & inquiry association strictly via HMAC-verified trackingToken (or verified email fallback)
  let clientUid = null;
  let inquiryId = '';
  let inquiryRef = '';
  let quotationId = '';
  let consultationPurpose = 'general_consultation';
  let companyName = '';
  let associationSource = 'unmatched';

  const utmContent = String(payload?.tracking?.utm_content || '').trim();
  if (utmContent && runtime.stateSigningSecret) {
    const tokenRes = await verifyCalendlyTrackingToken(utmContent, runtime.stateSigningSecret, now);
    if (tokenRes.valid) {
      clientUid = tokenRes.clientUid;
      inquiryId = tokenRes.inquiryId;
      quotationId = tokenRes.quotationId;
      consultationPurpose = tokenRes.purpose;
      associationSource = 'hmac_tracking_token';
    }
  }

  if (!clientUid) {
    // Email fallback against verified approved corporate clients ONLY
    const allClients = await firestore.listDocs('approved_corporate_clients', { pageSize: 300 }).catch(() => []);
    const matched = allClients.find(
      (c) =>
        c &&
        String(c.businessEmail || '').trim().toLowerCase() === inviteeEmail &&
        String(c.status || '').toUpperCase() === 'APPROVED'
    );
    if (matched) {
      clientUid = matched.id;
      companyName = matched.companyName || '';
      associationSource = 'email_fallback';
    }
  }

  if (clientUid && !companyName) {
    const clientDoc = await firestore.getDoc('approved_corporate_clients', clientUid).catch(() => null);
    companyName = clientDoc?.companyName || '';
  }

  if (inquiryId) {
    const inqDoc = await firestore.getDoc('client_inquiries', inquiryId).catch(() => null);
    if (inqDoc && inqDoc.clientUid === clientUid) {
      inquiryRef = inqDoc.inquiryRef || inquiryId;
    } else {
      // Anti-IDOR guard: drop inquiry link if not owned by resolved clientUid
      inquiryId = '';
    }
  }

  // Handle `invitee.created` (new booking OR rescheduled booking with `old_invitee`)
  if (eventType === 'invitee.created') {
    const oldInviteeUri = String(payload.old_invitee || '').trim();
    const oldInviteeUuid = oldInviteeUri ? extractCalendlyUuid(oldInviteeUri) : '';
    const previousMeetingId = oldInviteeUuid ? `cal_${oldInviteeUuid}` : '';
    let previousMeeting = null;
    if (previousMeetingId) {
      previousMeeting = await firestore.getDoc('client_meetings', previousMeetingId).catch(() => null);
      if (previousMeeting) {
        if (!clientUid && previousMeeting.clientUid) clientUid = previousMeeting.clientUid;
        if (!inquiryId && previousMeeting.inquiryId) inquiryId = previousMeeting.inquiryId;
        if (!inquiryRef && previousMeeting.inquiryRef) inquiryRef = previousMeeting.inquiryRef;
        if (!quotationId && previousMeeting.quotationId) quotationId = previousMeeting.quotationId;
        if (!companyName && previousMeeting.companyName) companyName = previousMeeting.companyName;
      }
    }

    const isReschedule = Boolean(previousMeetingId);
    const meetingDoc = {
      meetingId,
      calendlyInviteeUri: inviteeUri,
      calendlyEventUri: eventUri,
      clientUid,
      companyName,
      inquiryId,
      inquiryRef,
      quotationId,
      consultationPurpose,
      inviteeName,
      inviteeEmail,
      clientTimezone,
      eventTitle,
      startTimeUtc: new Date(Date.parse(startTimeUtc)).toISOString(),
      endTimeUtc: Number.isFinite(Date.parse(endTimeUtc)) ? new Date(Date.parse(endTimeUtc)).toISOString() : '',
      joinUrl,
      rescheduleUrl,
      cancelUrl,
      status: 'SCHEDULED',
      previousMeetingId,
      rescheduledToMeetingId: '',
      associationSource,
      associationStatus: clientUid ? 'MATCHED' : 'UNMATCHED',
      remindersSent: { h24: false, h1: false },
      adminNotes: '',
      eventHistory: [
        {
          event: isReschedule ? 'MEETING_RESCHEDULED_CREATED' : 'MEETING_BOOKED',
          startTimeUtc: new Date(Date.parse(startTimeUtc)).toISOString(),
          clientTimezone,
          timestampIso: nowIso,
        },
      ],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ops = [
      {
        type: 'create',
        collection: 'calendly_webhook_events',
        docId: eventDedupId,
        data: { eventId: eventDedupId, eventType, meetingId, signatureVerified: true, receivedAtIso: nowIso },
      },
      { type: 'set', collection: 'client_meetings', docId: meetingId, data: meetingDoc },
    ];

    if (previousMeeting) {
      ops.push({
        type: 'patch',
        collection: 'client_meetings',
        docId: previousMeetingId,
        data: {
          status: 'RESCHEDULED',
          rescheduledToMeetingId: meetingId,
          eventHistory: [
            ...(Array.isArray(previousMeeting.eventHistory) ? previousMeeting.eventHistory : []),
            { event: 'RESCHEDULED_TO_NEW_SLOT', rescheduledToMeetingId: meetingId, timestampIso: nowIso },
          ],
          updatedAt: nowIso,
        },
      });
    }

    if (inquiryId) {
      const inqDoc = await firestore.getDoc('client_inquiries', inquiryId).catch(() => null);
      if (inqDoc) {
        ops.push({
          type: 'patch',
          collection: 'client_inquiries',
          docId: inquiryId,
          data: {
            latestMeetingId: meetingId,
            timeline: [
              ...(Array.isArray(inqDoc.timeline) ? inqDoc.timeline : []),
              {
                status: inqDoc.status || 'Under Review',
                label: isReschedule
                  ? `Consultation rescheduled (${formatUtcMeetingLabel(meetingDoc.startTimeUtc)})`
                  : `Consultation booked (${formatUtcMeetingLabel(meetingDoc.startTimeUtc)})`,
                actorRole: 'system',
                timestampIso: nowIso,
              },
            ],
            updatedAt: nowIso,
          },
        });
      }
    }

    try {
      await firestore.commitWrites(ops);
    } catch (err) {
      if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
        return jsonResponse({ ok: true, deduplicated: true, eventId: eventDedupId }, 200, request, env);
      }
      throw err;
    }

    await writeMarketplaceAuditLog(firestore, {
      action: isReschedule ? 'CALENDLY_MEETING_RESCHEDULED' : 'CALENDLY_MEETING_BOOKED',
      actorUid: 'calendly_webhook',
      actorRole: 'webhook',
      targetType: 'client_meeting',
      targetId: meetingId,
      clientUid: clientUid || '',
      summary: `${isReschedule ? 'Rescheduled' : 'Booked'} "${eventTitle}" for ${inviteeName} (${meetingDoc.startTimeUtc})`,
      nowIso,
    });

    // Decoupled Stage 2 Meeting Confirmation / Rescheduled Email
    let emailStatus = { delivered: false, status: 'SKIPPED' };
    try {
      emailStatus = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: isReschedule ? 'meeting_rescheduled' : 'meeting_confirmation',
        to: inviteeEmail,
        language: 'en',
        senderAlias: 'no-reply',
        variables: isReschedule
          ? {
              customerName: inviteeName,
              meetingTitle: eventTitle,
              previousTimeLabel: previousMeeting?.startTimeUtc ? formatUtcMeetingLabel(previousMeeting.startTimeUtc) : '',
              newTimeLabel: formatUtcMeetingLabel(meetingDoc.startTimeUtc),
              timezone: clientTimezone,
              joinUrl,
            }
          : {
              customerName: inviteeName,
              meetingTitle: eventTitle,
              scheduledTimeLabel: formatUtcMeetingLabel(meetingDoc.startTimeUtc),
              timezone: clientTimezone,
              inquiryRef,
              joinUrl,
              rescheduleUrl,
              cancelUrl,
            },
        idempotencyKey: `cal_email:${eventDedupId}`,
        workflowRef: meetingId,
        actorUid: 'calendly_webhook',
        actorRole: 'system',
      });
    } catch {
      emailStatus = { delivered: false, status: 'DELIVERY_ERROR' };
    }

    return jsonResponse(
      { ok: true, processed: true, meetingId, status: 'SCHEDULED', isReschedule, emailDelivered: Boolean(emailStatus.delivered) },
      200,
      request,
      env
    );
  }

  // Handle `invitee.canceled` (distinguish true cancellation vs reschedule!)
  const existingMeeting = await firestore.getDoc('client_meetings', meetingId).catch(() => null);
  const wasRescheduled = Boolean(payload.rescheduled);
  const cancellation = payload.cancellation && typeof payload.cancellation === 'object' ? payload.cancellation : {};
  const canceledBy = sanitizeField(cancellation.canceled_by || '', 120);
  const cancellationReason = sanitizeField(cancellation.reason || '', 400);
  const nextStatus = wasRescheduled ? 'RESCHEDULED' : 'CANCELLED';

  const updatedDoc = existingMeeting
    ? {
        ...existingMeeting,
        status: nextStatus,
        canceledBy,
        cancellationReason,
        canceledAtUtc: nowIso,
        eventHistory: [
          ...(Array.isArray(existingMeeting.eventHistory) ? existingMeeting.eventHistory : []),
          {
            event: wasRescheduled ? 'CANCELED_FOR_RESCHEDULE' : 'MEETING_CANCELLED',
            canceledBy,
            reason: cancellationReason,
            timestampIso: nowIso,
          },
        ],
        updatedAt: nowIso,
      }
    : {
        meetingId,
        calendlyInviteeUri: inviteeUri,
        calendlyEventUri: eventUri,
        clientUid,
        companyName,
        inquiryId,
        inquiryRef,
        quotationId,
        inviteeName,
        inviteeEmail,
        clientTimezone,
        eventTitle,
        startTimeUtc: Number.isFinite(Date.parse(startTimeUtc)) ? new Date(Date.parse(startTimeUtc)).toISOString() : '',
        status: nextStatus,
        canceledBy,
        cancellationReason,
        canceledAtUtc: nowIso,
        associationSource,
        associationStatus: clientUid ? 'MATCHED' : 'UNMATCHED',
        eventHistory: [{ event: wasRescheduled ? 'CANCELED_FOR_RESCHEDULE' : 'MEETING_CANCELLED', reason: cancellationReason, timestampIso: nowIso }],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
  delete updatedDoc.id;
  delete updatedDoc._updateTime;

  try {
    await firestore.commitWrites([
      {
        type: 'create',
        collection: 'calendly_webhook_events',
        docId: eventDedupId,
        data: { eventId: eventDedupId, eventType, meetingId, wasRescheduled, signatureVerified: true, receivedAtIso: nowIso },
      },
      { type: 'set', collection: 'client_meetings', docId: meetingId, data: updatedDoc },
    ]);
  } catch (err) {
    if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
      return jsonResponse({ ok: true, deduplicated: true, eventId: eventDedupId }, 200, request, env);
    }
    throw err;
  }

  let emailDelivered = false;
  // Do NOT fire a misleading "cancelled" email when Calendly is rescheduling (invitee.created sends meeting_rescheduled)
  if (!wasRescheduled) {
    try {
      const res = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'meeting_cancelled',
        to: inviteeEmail,
        language: 'en',
        senderAlias: 'no-reply',
        variables: {
          customerName: inviteeName,
          meetingTitle: eventTitle,
          scheduledTimeLabel: updatedDoc.startTimeUtc ? formatUtcMeetingLabel(updatedDoc.startTimeUtc) : 'Scheduled slot',
          reason: cancellationReason,
        },
        idempotencyKey: `cal_cancel:${eventDedupId}`,
        workflowRef: meetingId,
        actorUid: 'calendly_webhook',
        actorRole: 'system',
      });
      emailDelivered = Boolean(res.delivered);
    } catch {
      emailDelivered = false;
    }
  }

  return jsonResponse(
    { ok: true, processed: true, meetingId, status: nextStatus, wasRescheduled, emailDelivered },
    200,
    request,
    env
  );
}

/**
 * Handles authenticated Client & Admin `/api/meetings/*` and `/api/admin/meetings/*` routes.
 */
export async function handleMeetingsRoutes({
  method,
  pathname,
  url,
  request,
  env,
  caller,
  firestore,
  deps = {},
  now,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/meetings') && !pathname.startsWith('/api/admin/meetings')) {
    return null;
  }

  if (!firestore.configured && !deps.firestore) {
    return jsonResponse({ ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Meetings backend is not configured.' }, 503, request, env);
  }

  const runtime = getCalendlyRuntimeConfig(env);
  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;

  // --- CLIENT MEETINGS ---
  if (pathname.startsWith('/api/meetings')) {
    const clientAuth = await resolveApprovedClientAuthorization(caller, firestore);
    if (!clientAuth.authorized) {
      return jsonResponse({ ok: false, status: clientAuth.status, message: clientAuth.message }, 403, request, env);
    }

    // 1. GET /api/meetings/config — Non-Secret Booking URL + HMAC Tracking Token
    if (method === 'GET' && pathname === '/api/meetings/config') {
      const purpose = CONSULTATION_PURPOSES.includes(url.searchParams.get('purpose'))
        ? url.searchParams.get('purpose')
        : 'general_consultation';
      let inquiryId = sanitizeField(url.searchParams.get('inquiryId') || '', 80);
      let quotationId = sanitizeField(url.searchParams.get('quotationId') || '', 80);
      let inquiryRef = '';

      if (inquiryId) {
        const inq = await firestore.getDoc('client_inquiries', inquiryId).catch(() => null);
        if (!inq || (inq.clientUid !== caller.uid && !clientAuth.isAdmin)) {
          return jsonResponse({ ok: false, status: 'FORBIDDEN_INQUIRY', message: 'Inquiry not owned by caller.' }, 403, request, env);
        }
        inquiryRef = inq.inquiryRef || inquiryId;
      }
      if (quotationId) {
        const q = await firestore.getDoc('client_quotations', quotationId).catch(() => null);
        if (!q || (q.clientUid !== caller.uid && !clientAuth.isAdmin)) {
          return jsonResponse({ ok: false, status: 'FORBIDDEN_QUOTATION', message: 'Quotation not owned by caller.' }, 403, request, env);
        }
      }

      const settings = await loadCalendlySystemSettings(firestore, env);
      const schedulingUrl = settings.purposeUrls?.[purpose] || settings.schedulingUrl || '';
      const trackingToken = runtime.stateSigningSecret
        ? await signCalendlyTrackingToken({ uid: caller.uid, inquiryId, quotationId, purpose }, runtime.stateSigningSecret, now)
        : '';

      return jsonResponse(
        {
          ok: true,
          configured: Boolean(settings.enabled && schedulingUrl),
          schedulingUrl,
          eventTypeName: settings.salesEventTypeName,
          durationMinutes: settings.durationMinutes,
          purpose,
          inquiryRef,
          trackingToken,
          webhooksConfigured: runtime.webhookKeyConfigured,
          cronRemindersActive: runtime.cronRemindersConfigured,
          prefill: {
            name: clientAuth.profile.contactPerson || '',
            email: clientAuth.profile.businessEmail || caller.email || '',
          },
          fallbackContactEmail: PUBLIC_SUPPORT_EMAIL,
        },
        200,
        request,
        env
      );
    }

    // 2. GET /api/meetings — Client's Own Meetings Only
    if (method === 'GET' && pathname === '/api/meetings') {
      const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
      const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 15);
      const all = await firestore.listDocs('client_meetings', { pageSize: 300 });
      const own = all
        .filter((m) => m && m.clientUid === caller.uid)
        .map((m) => ({
          id: m.id,
          meetingId: m.meetingId || m.id,
          eventTitle: m.eventTitle || 'Consultation',
          consultationPurpose: m.consultationPurpose || 'general_consultation',
          inquiryId: m.inquiryId || '',
          inquiryRef: m.inquiryRef || '',
          quotationId: m.quotationId || '',
          startTimeUtc: m.startTimeUtc || '',
          endTimeUtc: m.endTimeUtc || '',
          clientTimezone: m.clientTimezone || 'UTC',
          joinUrl: m.joinUrl || '',
          rescheduleUrl: m.rescheduleUrl || '',
          cancelUrl: m.cancelUrl || '',
          status: m.status || 'SCHEDULED',
          previousMeetingId: m.previousMeetingId || '',
          rescheduledToMeetingId: m.rescheduledToMeetingId || '',
          eventHistory: Array.isArray(m.eventHistory) ? m.eventHistory : [],
        }))
        .sort((a, b) => String(b.startTimeUtc || '').localeCompare(String(a.startTimeUtc || '')));

      const total = own.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return jsonResponse(
        { ok: true, meetings: own.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages } },
        200,
        request,
        env
      );
    }

    // 3. POST /api/meetings/:meetingId/cancel — Owner or Admin Cancellation via Calendly API v2
    const cancelMatch = method === 'POST' ? pathname.match(/^\/api\/meetings\/([a-zA-Z0-9_-]{3,80})\/cancel$/) : null;
    if (cancelMatch) {
      const meetingId = cancelMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const meeting = await firestore.getDoc('client_meetings', meetingId);
      if (!meeting) return jsonResponse({ ok: false, status: 'MEETING_NOT_FOUND', message: 'Meeting not found.' }, 404, request, env);
      if (meeting.clientUid !== caller.uid && !isAdminCaller(caller)) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN_MEETING', message: 'You cannot cancel another organization’s meeting.' }, 403, request, env);
      }
      if (!runtime.apiConfigured || !runtime.pat) {
        return jsonResponse(
          {
            ok: false,
            status: 'CALENDLY_API_NOT_CONFIGURED',
            cancelUrl: meeting.cancelUrl || '',
            message: 'Direct API cancellation requires CALENDLY_PAT or OAuth configuration. Use the Calendly cancel link in your confirmation email.',
          },
          503,
          request,
          env
        );
      }

      const eventUuid = extractCalendlyUuid(meeting.calendlyEventUri);
      if (!eventUuid) {
        return jsonResponse({ ok: false, status: 'MISSING_EVENT_URI', message: 'Calendly event URI unavailable.' }, 400, request, env);
      }
      const reason = sanitizeField(body.reason || 'Cancelled via FutureZar portal', 300);
      const apiResp = await fetchImpl(`${runtime.apiBaseUrl}/scheduled_events/${encodeURIComponent(eventUuid)}/cancellation`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${runtime.pat}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason }),
      });
      if (!apiResp.ok) {
        return jsonResponse(
          { ok: false, status: 'CALENDLY_CANCEL_FAILED', message: `Calendly API returned HTTP ${apiResp.status}.` },
          502,
          request,
          env
        );
      }
      await firestore.setDoc('client_meetings', meetingId, {
        ...meeting,
        status: 'CANCELLED',
        canceledBy: caller.email || caller.uid,
        cancellationReason: reason,
        canceledAtUtc: nowIso,
        updatedAt: nowIso,
      });
      return jsonResponse({ ok: true, status: 'CANCELLED', meetingId }, 200, request, env);
    }
  }

  // --- ADMIN MEETINGS MANAGEMENT ---
  if (pathname.startsWith('/api/admin/meetings')) {
    if (!isAdminCaller(caller)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin access required.' }, 403, request, env);
    }

    if (method === 'GET' && pathname === '/api/admin/meetings/health') {
      const settings = await loadCalendlySystemSettings(firestore, env);
      return jsonResponse(
        {
          ok: true,
          authMode: runtime.authMode,
          apiConfigured: runtime.apiConfigured,
          webhookKeyConfigured: runtime.webhookKeyConfigured,
          stateSecretConfigured: runtime.stateSecretConfigured,
          schedulingUrlConfigured: Boolean(settings.schedulingUrl),
          cronRemindersActive: runtime.cronRemindersConfigured,
          webhookToleranceSeconds: runtime.webhookToleranceSeconds,
          settings,
        },
        200,
        request,
        env
      );
    }

    if (method === 'GET' && pathname === '/api/admin/meetings') {
      const statusFilter = String(url.searchParams.get('status') || '').trim().toUpperCase();
      const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
      const dateFrom = String(url.searchParams.get('dateFrom') || '').trim();
      const dateTo = String(url.searchParams.get('dateTo') || '').trim();
      const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
      const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);

      const all = await firestore.listDocs('client_meetings', { pageSize: 500 });
      const filtered = all
        .filter((m) => {
          if (statusFilter && statusFilter !== 'ALL' && String(m.status || '').toUpperCase() !== statusFilter) return false;
          if (dateFrom && String(m.startTimeUtc || '').slice(0, 10) < dateFrom) return false;
          if (dateTo && String(m.startTimeUtc || '').slice(0, 10) > dateTo) return false;
          if (search && !`${m.inviteeName || ''} ${m.inviteeEmail || ''} ${m.companyName || ''} ${m.inquiryRef || ''} ${m.eventTitle || ''}`.toLowerCase().includes(search)) {
            return false;
          }
          return true;
        })
        .sort((a, b) => String(b.startTimeUtc || b.createdAt || '').localeCompare(String(a.startTimeUtc || a.createdAt || '')));

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return jsonResponse(
        { ok: true, meetings: filtered.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages } },
        200,
        request,
        env
      );
    }

    const adminPatchMatch = method === 'PATCH' ? pathname.match(/^\/api\/admin\/meetings\/([a-zA-Z0-9_-]{3,80})$/) : null;
    if (adminPatchMatch) {
      const meetingId = adminPatchMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const existing = await firestore.getDoc('client_meetings', meetingId);
      if (!existing) return jsonResponse({ ok: false, status: 'MEETING_NOT_FOUND', message: 'Meeting not found.' }, 404, request, env);

      const nextStatus = body.status ? String(body.status).trim().toUpperCase() : existing.status;
      if (!MEETING_STATUSES.includes(nextStatus)) {
        return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: `Invalid meeting status. Allowed: ${MEETING_STATUSES.join(', ')}.` }, 400, request, env);
      }
      const updated = {
        ...existing,
        status: nextStatus,
        adminNotes: body.adminNotes !== undefined ? sanitizeField(body.adminNotes, 1500) : existing.adminNotes || '',
        updatedAt: nowIso,
      };
      delete updated.id;
      delete updated._updateTime;
      await firestore.setDoc('client_meetings', meetingId, updated);
      await writeMarketplaceAuditLog(firestore, {
        action: 'ADMIN_MEETING_UPDATED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: caller.role,
        targetType: 'client_meeting',
        targetId: meetingId,
        clientUid: existing.clientUid || '',
        summary: `Updated meeting ${meetingId} status to ${nextStatus}`,
        nowIso,
      });
      return jsonResponse({ ok: true, meeting: { id: meetingId, ...updated } }, 200, request, env);
    }
  }

  return jsonResponse({ ok: false, status: 'NOT_FOUND', message: `Unsupported meetings route: ${method} ${pathname}` }, 404, request, env);
}

// Scheduled Cloudflare Worker reminder dispatcher (24h & 1h idempotent meeting reminders).
// Remains inactive until `[triggers] crons` (every 15 min) and `CALENDLY_CRON_ENABLED="true"` are configured.
export async function runScheduledMeetingReminders({ env, firestore, fetchImpl = fetch, now = new Date() }) {
  const settings = await loadCalendlySystemSettings(firestore, env);
  if (!settings.useBrandedReminders) {
    return { ok: true, skipped: true, reason: 'BRANDED_REMINDERS_DISABLED', sent: 0 };
  }
  const meetings = await firestore.listDocs('client_meetings', { pageSize: 200 });
  const nowMs = now.getTime();
  let sent = 0;

  for (const m of meetings) {
    if (!m || m.status !== 'SCHEDULED' || !m.startTimeUtc || !m.inviteeEmail) continue;
    const startMs = Date.parse(m.startTimeUtc);
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
    const hoursUntil = (startMs - nowMs) / (3600 * 1000);
    const flags = m.remindersSent && typeof m.remindersSent === 'object' ? { ...m.remindersSent } : { h24: false, h1: false };

    let slotKey = '';
    let leadLabel = '';
    if (!flags.h24 && hoursUntil <= 24.5 && hoursUntil > 2) {
      slotKey = 'h24';
      leadLabel = 'In 24 hours';
    } else if (!flags.h1 && hoursUntil <= 1.25 && hoursUntil > 0.1) {
      slotKey = 'h1';
      leadLabel = 'Starting in 1 hour';
    }
    if (!slotKey) continue;

    const res = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl,
      now,
      templateKey: 'meeting_reminder',
      to: m.inviteeEmail,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        customerName: m.inviteeName || 'Client',
        meetingTitle: m.eventTitle || 'FutureZar Consultation',
        scheduledTimeLabel: formatUtcMeetingLabel(m.startTimeUtc),
        timezone: m.clientTimezone || 'UTC',
        reminderLeadLabel: leadLabel,
        joinUrl: m.joinUrl || '',
      },
      idempotencyKey: `cal_rem:${m.id}:${slotKey}`,
      workflowRef: m.id,
      actorUid: 'system_cron',
      actorRole: 'system',
    }).catch(() => ({ delivered: false }));

    if (res.delivered) {
      flags[slotKey] = true;
      await firestore.setDoc('client_meetings', m.id, { ...m, remindersSent: flags, updatedAt: now.toISOString() }).catch(() => {});
      sent += 1;
    }
  }
  return { ok: true, skipped: false, sent };
}
