/**
 * FutureZar — Centralized Cloudflare Worker Email Delivery Gateway (Stage 2 / Phase 6)
 *
 * Security & Reliability Invariants:
 * 1. Provider-agnostic pure Web Fetch API transport (zero Node SMTP/nodemailer dependency;
 *    100% Cloudflare Workers & Firebase Spark compatible).
 * 2. Recommended primary provider: Resend (`RESEND_API_KEY` or `EMAIL_PROVIDER=resend` + `EMAIL_API_KEY`),
 *    with adapter support for Postmark (`postmark`), Brevo (`brevo`), and custom HTTPS (`custom_http`).
 * 3. Fails closed honestly (`EMAIL_PROVIDER_NOT_CONFIGURED`) when secrets are absent; NEVER fabricates delivery.
 * 4. Strict single-recipient validation blocking CRLF header injection and multi-recipient smuggling.
 * 5. Idempotency guard (`email_idempotency/{keyHash}`) + provider `Idempotency-Key` header prevent duplicate sends.
 * 6. Bounded timeout (`AbortController`) + retry ONLY on transient 429/5xx/network errors (never retries 4xx).
 * 7. Rate limiting (`email_rate_limits/{bucketKey}`) protects public contact & authenticated routes from abuse.
 * 8. Structured Firestore audit logging (`email_dispatch_logs`) with strict redaction of OTPs, reset URLs,
 *    verification tokens, passwords, PAN/bank numbers, and API credentials.
 */

import {
  EMAIL_TEMPLATE_CATALOG,
  PUBLIC_SUPPORT_EMAIL,
  SENDER_IDENTITIES,
  normalizeTemplateLanguage,
  renderEmailTemplate,
  sanitizeField,
} from './emailTemplates.js';
import {
  generateSampleVariablesForTemplate,
  renderEmailTemplateWithDesign,
  sanitizeEmailDesignOverride,
  validateTemplateOverrideSafety,
} from './emailTemplateStudioEngine.js';

export const RECOMMENDED_EMAIL_PROVIDER = 'resend';
export const SUPPORTED_EMAIL_PROVIDERS = ['resend', 'postmark', 'brevo', 'custom_http'];

const EMAIL_SIMPLE_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_RETRIES = 2;

const SENSITIVE_KEY_PATTERN = /(password|secret|token|otp|apikey|api_key|authorization|reseturl|verificationurl|pan|accountnumber|ifsc|signature|cookie)/i;

/**
 * Resolves non-secret provider readiness strictly from Cloudflare Worker environment bindings.
 * Never returns secret values.
 */
export function getEmailProviderConfig(env = {}) {
  const explicitProvider = String(env.EMAIL_PROVIDER || '').trim().toLowerCase();
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const genericKey = String(env.EMAIL_API_KEY || '').trim();
  const customEndpoint = String(env.EMAIL_API_ENDPOINT || '').trim();

  let provider = explicitProvider || (resendKey ? 'resend' : '');
  const apiKey = genericKey || (provider === 'resend' ? resendKey : '');

  if (!provider && !apiKey) {
    return {
      configured: false,
      provider: 'unconfigured',
      recommendedProvider: RECOMMENDED_EMAIL_PROVIDER,
      timeoutMs: clampNumber(env.EMAIL_API_TIMEOUT_MS, 1000, 25000, DEFAULT_TIMEOUT_MS),
      maxRetries: clampNumber(env.EMAIL_MAX_RETRIES, 0, 3, DEFAULT_MAX_RETRIES),
      missingSecrets: ['EMAIL_PROVIDER (recommended: resend)', 'EMAIL_API_KEY (or RESEND_API_KEY)'],
    };
  }

  if (!SUPPORTED_EMAIL_PROVIDERS.includes(provider)) {
    return {
      configured: false,
      provider: 'invalid',
      recommendedProvider: RECOMMENDED_EMAIL_PROVIDER,
      timeoutMs: clampNumber(env.EMAIL_API_TIMEOUT_MS, 1000, 25000, DEFAULT_TIMEOUT_MS),
      maxRetries: clampNumber(env.EMAIL_MAX_RETRIES, 0, 3, DEFAULT_MAX_RETRIES),
      missingSecrets: [`Supported EMAIL_PROVIDER: ${SUPPORTED_EMAIL_PROVIDERS.join(' | ')}`],
    };
  }

  const missingSecrets = [];
  if (!apiKey) {
    missingSecrets.push(provider === 'resend' ? 'RESEND_API_KEY (or EMAIL_API_KEY)' : 'EMAIL_API_KEY');
  }
  if (provider === 'custom_http' && !/^https:\/\/[a-z0-9.-]+/i.test(customEndpoint)) {
    missingSecrets.push('EMAIL_API_ENDPOINT (https://...)');
  }

  return {
    configured: missingSecrets.length === 0,
    provider,
    recommendedProvider: RECOMMENDED_EMAIL_PROVIDER,
    apiKey,
    customEndpoint,
    timeoutMs: clampNumber(env.EMAIL_API_TIMEOUT_MS, 1000, 25000, DEFAULT_TIMEOUT_MS),
    maxRetries: clampNumber(env.EMAIL_MAX_RETRIES, 0, 3, DEFAULT_MAX_RETRIES),
    missingSecrets,
  };
}

function clampNumber(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Validates a single recipient email strictly, blocking header/recipient injection.
 */
export function validateRecipientEmail(rawEmail) {
  if (typeof rawEmail !== 'string') {
    return { valid: false, error: 'Recipient email must be a string.' };
  }
  const trimmed = rawEmail.trim();
  if (!trimmed || trimmed.length > 254) {
    return { valid: false, error: 'A valid recipient email address is required.' };
  }
  // Reject CRLF, commas, semicolons, angle brackets, quotes, or whitespace smuggling
  if (/[\r\n,;<>"'\s]/.test(trimmed)) {
    return { valid: false, error: 'Recipient email contains disallowed characters.' };
  }
  const lower = trimmed.toLowerCase();
  if (!EMAIL_SIMPLE_REGEX.test(lower)) {
    return { valid: false, error: 'Invalid recipient email address format.' };
  }
  return { valid: true, email: lower };
}

export function maskEmailForLog(email = '') {
  const clean = String(email || '').trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return '***';
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  const prefix = local.length <= 2 ? local[0] : `${local.slice(0, 2)}`;
  return `${prefix}***@${domain}`;
}

/**
 * Sanitizes any error message or metadata object before storing in Firestore logs
 * so API keys, Bearer headers, OTPs, reset URLs, or passwords can never leak.
 */
export function sanitizeErrorMessageForLog(rawMessage = '') {
  return String(rawMessage || 'Email provider delivery error.')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/re_[A-Za-z0-9_]{8,}/g, '[REDACTED_KEY]')
    .replace(/xkeysib-[A-Za-z0-9-]+/gi, '[REDACTED_KEY]')
    .replace(/https?:\/\/[^\s"'<>]*?(oobCode|token|code|key|secret)=[^\s"'<>]+/gi, '[REDACTED_SENSITIVE_URL]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function redactMetadataForLog(meta = {}) {
  const safe = {};
  if (!meta || typeof meta !== 'object') return safe;
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      safe[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      safe[k] = sanitizeErrorMessageForLog(v).slice(0, 120);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      safe[k] = v;
    }
  }
  return safe;
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Enforces fixed-window rate limits backed by Firestore (`email_rate_limits/{bucketId}`).
 */
export async function checkEmailRateLimit({
  firestore,
  scopeKey,
  maxRequests = 5,
  windowSeconds = 900,
  now = new Date(),
}) {
  if (!firestore || !scopeKey) {
    return { allowed: true, remaining: maxRequests, retryAfterSeconds: 0 };
  }
  const nowSec = Math.floor(now.getTime() / 1000);
  const windowBucket = Math.floor(nowSec / windowSeconds);
  const hash = (await sha256Hex(`${scopeKey}:${windowBucket}`)).slice(0, 32);
  const docId = `rl_${hash}`;

  try {
    const existing = await firestore.getDoc('email_rate_limits', docId);
    const currentCount = Number(existing?.count || 0);
    const windowEndsSec = (windowBucket + 1) * windowSeconds;
    const retryAfterSeconds = Math.max(1, windowEndsSec - nowSec);

    if (currentCount >= maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    await firestore.setDoc('email_rate_limits', docId, {
      count: currentCount + 1,
      windowBucket,
      windowSeconds,
      expiresAtIso: new Date(windowEndsSec * 1000).toISOString(),
      updatedAtIso: now.toISOString(),
    });

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - (currentCount + 1)),
      retryAfterSeconds: 0,
    };
  } catch {
    // Do not block legitimate sends solely on non-critical counter read glitch, except log safely
    return { allowed: true, remaining: maxRequests, retryAfterSeconds: 0 };
  }
}

export async function loadPublishedTemplateDesign(firestore, templateKey) {
  if (!firestore || !templateKey) return null;
  try {
    const primary = await firestore.getDoc('email_template_designs', templateKey).catch(() => null);
    if (primary?.currentPublished?.design) {
      return primary.currentPublished.design;
    }
    const fallback = await firestore.getDoc('system_config', `email_tpl_${templateKey}`).catch(() => null);
    if (fallback?.currentPublished?.design) {
      return fallback.currentPublished.design;
    }
  } catch {
    // Non-blocking: fall back to default built-in template cleanly
  }
  return null;
}

/**
 * Loads non-secret Admin email settings from Firestore `system_config/email_settings`.
 */
export async function loadEmailSystemSettings(firestore) {
  const defaults = {
    enabled: true,
    defaultLanguage: 'en',
    disabledTemplates: [],
    disabledSenders: [],
    updatedAtIso: '',
    updatedByEmail: '',
  };
  if (!firestore) return defaults;
  try {
    const doc = await firestore.getDoc('system_config', 'email_settings');
    if (!doc) return defaults;
    return {
      enabled: doc.enabled !== false,
      defaultLanguage: normalizeTemplateLanguage(doc.defaultLanguage || 'en'),
      disabledTemplates: Array.isArray(doc.disabledTemplates)
        ? doc.disabledTemplates.map((s) => String(s).trim()).filter(Boolean)
        : [],
      disabledSenders: Array.isArray(doc.disabledSenders)
        ? doc.disabledSenders.map((s) => String(s).trim()).filter(Boolean)
        : [],
      updatedAtIso: String(doc.updatedAtIso || ''),
      updatedByEmail: String(doc.updatedByEmail || ''),
    };
  } catch {
    return defaults;
  }
}

/**
 * Executes a single HTTPS transport call to the selected provider with strict AbortController timeout.
 */
async function callEmailProviderOnce({
  cfg,
  message,
  to,
  idempotencyKey = '',
  fetchImpl = fetch,
}) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), cfg.timeoutMs) : null;

  try {
    let endpoint = '';
    let headers = { 'Content-Type': 'application/json' };
    let bodyPayload = {};

    if (cfg.provider === 'resend') {
      endpoint = 'https://api.resend.com/emails';
      headers.Authorization = `Bearer ${cfg.apiKey}`;
      if (idempotencyKey) {
        headers['Idempotency-Key'] = idempotencyKey.slice(0, 128);
      }
      bodyPayload = {
        from: message.from,
        to: [to],
        reply_to: message.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
      };
    } else if (cfg.provider === 'postmark') {
      endpoint = 'https://api.postmarkapp.com/email';
      headers['X-Postmark-Server-Token'] = cfg.apiKey;
      headers.Accept = 'application/json';
      bodyPayload = {
        From: message.from,
        To: to,
        ReplyTo: message.replyTo,
        Subject: message.subject,
        HtmlBody: message.html,
        TextBody: message.text,
        MessageStream: 'outbound',
      };
    } else if (cfg.provider === 'brevo') {
      endpoint = 'https://api.brevo.com/v3/smtp/email';
      headers['api-key'] = cfg.apiKey;
      headers.Accept = 'application/json';
      const senderIdentity = SENDER_IDENTITIES[message.senderAlias] || SENDER_IDENTITIES['no-reply'];
      bodyPayload = {
        sender: { name: senderIdentity.name, email: senderIdentity.email },
        to: [{ email: to }],
        replyTo: { email: message.replyTo },
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      };
    } else if (cfg.provider === 'custom_http') {
      endpoint = cfg.customEndpoint;
      headers.Authorization = `Bearer ${cfg.apiKey}`;
      if (idempotencyKey) {
        headers['Idempotency-Key'] = idempotencyKey.slice(0, 128);
      }
      bodyPayload = {
        from: message.from,
        fromEmail: message.fromEmail,
        replyTo: message.replyTo,
        to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        templateKey: message.templateKey,
        language: message.language,
      };
    } else {
      throw Object.assign(new Error('Unsupported email provider.'), { retryable: false, status: 500 });
    }

    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyPayload),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const retryable = resp.status === 429 || resp.status >= 500;
      const errText = data?.message || data?.Message || data?.error || `Provider HTTP ${resp.status}`;
      throw Object.assign(new Error(sanitizeErrorMessageForLog(errText)), {
        retryable,
        httpStatus: resp.status,
      });
    }

    const messageId = String(data?.id || data?.MessageID || data?.messageId || '').trim();
    if (!messageId) {
      throw Object.assign(new Error('Email provider response did not include a message ID.'), {
        retryable: true,
        httpStatus: 502,
      });
    }

    return { ok: true, provider: cfg.provider, messageId };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort');
    const retryable = isAbort || err?.retryable === true || err?.httpStatus === undefined;
    throw Object.assign(
      new Error(isAbort ? `Email provider timed out after ${cfg.timeoutMs}ms.` : sanitizeErrorMessageForLog(err?.message)),
      { retryable, httpStatus: isAbort ? 504 : err?.httpStatus || 502 }
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function writeDispatchLog(firestore, entry, now) {
  if (!firestore) return null;
  const logId = `eml_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    await firestore.setDoc('email_dispatch_logs', logId, {
      ...entry,
      createdAtIso: now.toISOString(),
    });
    return logId;
  } catch {
    return null;
  }
}

/**
 * Core centralized email dispatch orchestrator.
 * Enforces settings toggles, idempotency, retries, provider transport, and sanitized audit logs.
 */
export async function dispatchTransactionalEmail({
  env = {},
  firestore = null,
  fetchImpl = fetch,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = new Date(),
  templateKey,
  to,
  language = '',
  senderAlias = null,
  variables = {},
  idempotencyKey = '',
  workflowRef = '',
  actorUid = '',
  actorRole = '',
}) {
  // 1. Validate recipient strictly
  const recipientCheck = validateRecipientEmail(to);
  if (!recipientCheck.valid) {
    return {
      ok: false,
      delivered: false,
      httpStatus: 400,
      status: 'INVALID_RECIPIENT',
      message: recipientCheck.error,
    };
  }
  const normalizedTo = recipientCheck.email;

  // 2. Load non-secret Admin email settings & any published visual design override
  const settings = await loadEmailSystemSettings(firestore);
  const resolvedLanguage = normalizeTemplateLanguage(language || settings.defaultLanguage || 'en');
  const publishedDesign = await loadPublishedTemplateDesign(firestore, templateKey);

  // 3. Render & validate template (strict variable & URL validation + optional published design)
  let rendered;
  try {
    rendered = publishedDesign
      ? renderEmailTemplateWithDesign({
          templateKey,
          language: resolvedLanguage,
          variables,
          senderAlias,
          designOverride: publishedDesign,
        })
      : renderEmailTemplate({
          templateKey,
          language: resolvedLanguage,
          variables,
          senderAlias,
        });
  } catch (err) {
    return {
      ok: false,
      delivered: false,
      httpStatus: err?.httpStatus || 400,
      status: err?.code || 'INVALID_TEMPLATE',
      message: err?.message || 'Invalid email template request.',
    };
  }

  // 4. Respect Admin activation switches
  if (!settings.enabled || settings.disabledTemplates.includes(rendered.templateKey)) {
    const logId = await writeDispatchLog(
      firestore,
      {
        templateKey: rendered.templateKey,
        language: rendered.language,
        senderAlias: rendered.senderAlias,
        senderEmail: rendered.fromEmail,
        recipientMasked: maskEmailForLog(normalizedTo),
        workflowRef: sanitizeField(workflowRef, 80),
        status: 'DISABLED_BY_ADMIN',
        provider: 'none',
        attemptCount: 0,
        retryable: false,
        failureReason: 'Email delivery or template is currently paused in Admin Email Settings.',
        actorUid: sanitizeField(actorUid, 128),
        actorRole: sanitizeField(actorRole, 40),
      },
      now
    );
    return {
      ok: false,
      delivered: false,
      httpStatus: 503,
      status: 'TEMPLATE_DISABLED',
      logId,
      message: 'This email template is currently disabled in Admin Platform Settings.',
    };
  }

  if (settings.disabledSenders.includes(rendered.senderAlias)) {
    return {
      ok: false,
      delivered: false,
      httpStatus: 503,
      status: 'SENDER_DISABLED',
      message: `Sender identity "${rendered.fromEmail}" is currently disabled in Admin settings.`,
    };
  }

  // 5. Idempotency check (prevents duplicate sends on network retries / replay)
  const cleanIdempotency = sanitizeField(idempotencyKey, 128);
  let idempotencyDocId = '';
  if (cleanIdempotency && firestore) {
    const hash = (await sha256Hex(`${cleanIdempotency}:${rendered.templateKey}:${normalizedTo}`)).slice(0, 40);
    idempotencyDocId = `idem_${hash}`;
    try {
      const prev = await firestore.getDoc('email_idempotency', idempotencyDocId);
      if (prev && prev.status === 'SENT' && prev.messageId) {
        return {
          ok: true,
          delivered: true,
          duplicate: true,
          httpStatus: 200,
          status: 'ALREADY_SENT',
          provider: prev.provider || 'unknown',
          messageId: prev.messageId,
          sender: rendered.from,
          templateKey: rendered.templateKey,
          language: rendered.language,
          message: 'Idempotent replay detected; original email was already delivered without duplicate send.',
        };
      }
    } catch {
      // Proceed safely if idempotency lookup is unavailable
    }
  }

  // 6. Verify provider secrets (fail closed honestly — NEVER simulate delivery!)
  const cfg = getEmailProviderConfig(env);
  if (!cfg.configured) {
    const logId = await writeDispatchLog(
      firestore,
      {
        templateKey: rendered.templateKey,
        language: rendered.language,
        senderAlias: rendered.senderAlias,
        senderEmail: rendered.fromEmail,
        recipientMasked: maskEmailForLog(normalizedTo),
        workflowRef: sanitizeField(workflowRef, 80),
        idempotencyKey: cleanIdempotency || '',
        status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
        provider: cfg.provider,
        attemptCount: 0,
        retryable: false,
        failureReason: 'Server-side email provider secrets are not configured on Cloudflare Worker.',
        actorUid: sanitizeField(actorUid, 128),
        actorRole: sanitizeField(actorRole, 40),
      },
      now
    );

    return {
      ok: false,
      delivered: false,
      httpStatus: 503,
      status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
      provider: cfg.provider,
      recommendedProvider: cfg.recommendedProvider,
      sender: rendered.from,
      templateKey: rendered.templateKey,
      language: rendered.language,
      logId,
      missingSecrets: cfg.missingSecrets,
      message: 'Email provider secrets are not configured on Cloudflare Worker yet. No email was sent.',
    };
  }

  // 7. Bounded retry loop on transient provider errors (429 / 5xx / timeout)
  const totalMaxAttempts = 1 + cfg.maxRetries;
  let lastError = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= totalMaxAttempts; attempt += 1) {
    attempts = attempt;
    try {
      const providerRes = await callEmailProviderOnce({
        cfg,
        message: rendered,
        to: normalizedTo,
        idempotencyKey: cleanIdempotency || idempotencyDocId,
        fetchImpl,
      });

      if (idempotencyDocId && firestore) {
        await firestore
          .setDoc('email_idempotency', idempotencyDocId, {
            status: 'SENT',
            provider: providerRes.provider,
            messageId: providerRes.messageId,
            templateKey: rendered.templateKey,
            recipientMasked: maskEmailForLog(normalizedTo),
            sentAtIso: now.toISOString(),
          })
          .catch(() => {});
      }

      const logId = await writeDispatchLog(
        firestore,
        {
          templateKey: rendered.templateKey,
          language: rendered.language,
          senderAlias: rendered.senderAlias,
          senderEmail: rendered.fromEmail,
          recipientMasked: maskEmailForLog(normalizedTo),
          workflowRef: sanitizeField(workflowRef, 80),
          idempotencyKey: cleanIdempotency || '',
          provider: providerRes.provider,
          providerMessageId: providerRes.messageId,
          status: 'SENT',
          attemptCount: attempts,
          retryable: false,
          failureReason: '',
          actorUid: sanitizeField(actorUid, 128),
          actorRole: sanitizeField(actorRole, 40),
        },
        now
      );

      return {
        ok: true,
        delivered: true,
        duplicate: false,
        httpStatus: 200,
        status: 'SENT',
        provider: providerRes.provider,
        messageId: providerRes.messageId,
        attemptCount: attempts,
        sender: rendered.from,
        templateKey: rendered.templateKey,
        language: rendered.language,
        logId,
        message: `Email delivered via ${providerRes.provider} from ${rendered.fromEmail}.`,
      };
    } catch (err) {
      lastError = err;
      if (!err?.retryable || attempt >= totalMaxAttempts) {
        break;
      }
      // Small deterministic backoff (150ms, 300ms) within Worker execution budget
      await sleepImpl(150 * attempt);
    }
  }

  const safeFailure = sanitizeErrorMessageForLog(lastError?.message || 'Provider delivery failed.');
  const logId = await writeDispatchLog(
    firestore,
    {
      templateKey: rendered.templateKey,
      language: rendered.language,
      senderAlias: rendered.senderAlias,
      senderEmail: rendered.fromEmail,
      recipientMasked: maskEmailForLog(normalizedTo),
      workflowRef: sanitizeField(workflowRef, 80),
      idempotencyKey: cleanIdempotency || '',
      provider: cfg.provider,
      providerMessageId: '',
      status: 'FAILED',
      attemptCount: attempts,
      retryable: Boolean(lastError?.retryable),
      failureReason: safeFailure,
      actorUid: sanitizeField(actorUid, 128),
      actorRole: sanitizeField(actorRole, 40),
    },
    now
  );

  return {
    ok: false,
    delivered: false,
    httpStatus: lastError?.httpStatus >= 400 && lastError?.httpStatus < 600 ? lastError.httpStatus : 502,
    status: 'DELIVERY_FAILED',
    provider: cfg.provider,
    attemptCount: attempts,
    retryable: Boolean(lastError?.retryable),
    sender: rendered.from,
    templateKey: rendered.templateKey,
    language: rendered.language,
    logId,
    message: 'Email delivery failed temporarily. Please try again shortly or contact support.',
  };
}

/**
 * Sends a safe, non-transactional [TEST PREVIEW] email using ONLY sample placeholder data.
 * Never triggers OTPs, password resets, invitations, payments, or account activations.
 */
export async function dispatchTestPreviewEmail({
  env = {},
  firestore = null,
  fetchImpl = fetch,
  now = new Date(),
  templateKey,
  to,
  language = 'en',
  designOverride = null,
  actorUid = '',
  actorRole = '',
}) {
  const recipientCheck = validateRecipientEmail(to);
  if (!recipientCheck.valid) {
    return { ok: false, delivered: false, httpStatus: 400, status: 'INVALID_RECIPIENT', message: recipientCheck.error };
  }
  const normalizedTo = recipientCheck.email;

  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) {
    return { ok: false, delivered: false, httpStatus: 400, status: 'INVALID_TEMPLATE', message: `Unsupported email template: ${templateKey}` };
  }

  const sanitizedOverride = designOverride ? sanitizeEmailDesignOverride(designOverride) : null;
  if (sanitizedOverride) {
    const safety = validateTemplateOverrideSafety({ templateKey, designOverride: sanitizedOverride });
    if (!safety.valid) {
      return {
        ok: false,
        delivered: false,
        httpStatus: 400,
        status: 'UNSAFE_TEMPLATE_OVERRIDE',
        errors: safety.errors,
        message: safety.errors[0] || 'Template design failed safety validation.',
      };
    }
  }

  const resolvedLanguage = normalizeTemplateLanguage(language || 'en');
  const sampleVars = generateSampleVariablesForTemplate(templateKey);
  const rendered = renderEmailTemplateWithDesign({
    templateKey,
    language: resolvedLanguage,
    variables: sampleVars,
    designOverride: sanitizedOverride,
    isTestPreview: true,
  });

  const cfg = getEmailProviderConfig(env);
  if (!cfg.configured) {
    const logId = await writeDispatchLog(
      firestore,
      {
        templateKey: rendered.templateKey,
        language: rendered.language,
        senderAlias: rendered.senderAlias,
        senderEmail: rendered.fromEmail,
        recipientMasked: maskEmailForLog(normalizedTo),
        workflowRef: 'STUDIO_TEST_PREVIEW',
        isTestEmail: true,
        status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
        provider: cfg.provider,
        attemptCount: 0,
        retryable: false,
        failureReason: 'Email provider secrets are not configured on Cloudflare Worker.',
        actorUid: sanitizeField(actorUid, 128),
        actorRole: sanitizeField(actorRole, 40),
      },
      now
    );
    return {
      ok: false,
      delivered: false,
      httpStatus: 503,
      status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
      provider: cfg.provider,
      missingSecrets: cfg.missingSecrets,
      logId,
      subject: rendered.subject,
      message: 'Email provider secrets (EMAIL_PROVIDER / EMAIL_API_KEY) are not configured on Cloudflare Worker yet. Test email was rendered cleanly but not dispatched.',
    };
  }

  try {
    const providerRes = await callEmailProviderOnce({
      cfg,
      message: rendered,
      to: normalizedTo,
      fetchImpl,
    });
    const logId = await writeDispatchLog(
      firestore,
      {
        templateKey: rendered.templateKey,
        language: rendered.language,
        senderAlias: rendered.senderAlias,
        senderEmail: rendered.fromEmail,
        recipientMasked: maskEmailForLog(normalizedTo),
        workflowRef: 'STUDIO_TEST_PREVIEW',
        isTestEmail: true,
        provider: providerRes.provider,
        providerMessageId: providerRes.messageId,
        status: 'SENT',
        attemptCount: 1,
        retryable: false,
        failureReason: '',
        actorUid: sanitizeField(actorUid, 128),
        actorRole: sanitizeField(actorRole, 40),
      },
      now
    );
    return {
      ok: true,
      delivered: true,
      isTestEmail: true,
      httpStatus: 200,
      status: 'SENT',
      provider: providerRes.provider,
      messageId: providerRes.messageId,
      subject: rendered.subject,
      sender: rendered.from,
      logId,
      message: `Safe [TEST PREVIEW] email sent to ${normalizedTo} via ${providerRes.provider}.`,
    };
  } catch (err) {
    const safeFailure = sanitizeErrorMessageForLog(err?.message || 'Test email delivery failed.');
    const logId = await writeDispatchLog(
      firestore,
      {
        templateKey: rendered.templateKey,
        language: rendered.language,
        senderAlias: rendered.senderAlias,
        senderEmail: rendered.fromEmail,
        recipientMasked: maskEmailForLog(normalizedTo),
        workflowRef: 'STUDIO_TEST_PREVIEW',
        isTestEmail: true,
        provider: cfg.provider,
        status: 'FAILED',
        attemptCount: 1,
        retryable: Boolean(err?.retryable),
        failureReason: safeFailure,
        actorUid: sanitizeField(actorUid, 128),
        actorRole: sanitizeField(actorRole, 40),
      },
      now
    );
    return {
      ok: false,
      delivered: false,
      isTestEmail: true,
      httpStatus: err?.httpStatus >= 400 && err?.httpStatus < 600 ? err.httpStatus : 502,
      status: 'DELIVERY_FAILED',
      provider: cfg.provider,
      logId,
      message: `Test email delivery failed: ${safeFailure}`,
    };
  }
}

/**
 * Calendly-compatible email hook helpers (ready for Phase 2.5 webhook & cron invocation).
 * Preserves CALENDLY_INTEGRATION_ARCHITECTURE.md contracts cleanly without implementing Calendly yet.
 */
export async function dispatchCalendlyMeetingHook(eventType, params) {
  const map = {
    booked: 'meeting_confirmation',
    cancelled: 'meeting_cancelled',
    rescheduled: 'meeting_rescheduled',
    reminder: 'meeting_reminder',
  };
  const templateKey = map[String(eventType || '').toLowerCase()];
  if (!templateKey) {
    return {
      ok: false,
      delivered: false,
      httpStatus: 400,
      status: 'INVALID_MEETING_HOOK',
      message: 'Unsupported meeting notification hook type.',
    };
  }
  return dispatchTransactionalEmail({
    ...params,
    templateKey,
    senderAlias: 'no-reply',
  });
}

/**
 * Resolves strict per-template authorization for `POST /api/email/send`.
 * Prevents arbitrary recipient injection, public access to internal notifications, and privilege escalation.
 */
export function authorizeEmailSendRequest({ caller, staffProfile, templateKey, toEmail }) {
  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) {
    return { allowed: false, httpStatus: 400, status: 'INVALID_TEMPLATE', message: 'Unsupported email template.' };
  }

  const role = String(caller?.role || '').trim().toLowerCase();
  const callerEmail = String(caller?.email || '').trim().toLowerCase();
  const activeStaffRole =
    staffProfile && staffProfile.status === 'ACTIVE'
      ? String(staffProfile.staffRole || '').trim().toLowerCase()
      : '';

  const isAdmin = role === 'super_admin' || role === 'admin';
  const isFinance = isAdmin || role === 'finance_executive' || activeStaffRole === 'finance_executive';

  if (meta.accessLevel === 'system_or_admin') {
    if (!isAdmin) {
      return {
        allowed: false,
        httpStatus: 403,
        status: 'FORBIDDEN_EMAIL_TEMPLATE',
        message: 'Only authorized Admin or Super Admin accounts may dispatch this system email template.',
      };
    }
    return { allowed: true };
  }

  if (meta.accessLevel === 'finance_or_admin') {
    if (!isFinance) {
      return {
        allowed: false,
        httpStatus: 403,
        status: 'FORBIDDEN_FINANCE_EMAIL',
        message: 'Only authorized Finance or Super Admin personnel may dispatch finance notifications.',
      };
    }
    return { allowed: true };
  }

  if (meta.accessLevel === 'self_or_admin') {
    if (isAdmin) return { allowed: true };
    if (!callerEmail || callerEmail !== String(toEmail || '').trim().toLowerCase()) {
      return {
        allowed: false,
        httpStatus: 403,
        status: 'FORBIDDEN_RECIPIENT',
        message: 'Self-service confirmation emails can only be sent to your own authenticated email address.',
      };
    }
    return { allowed: true };
  }

  if (meta.accessLevel === 'public_contact_or_admin') {
    if (!isAdmin) {
      return {
        allowed: false,
        httpStatus: 403,
        status: 'FORBIDDEN_INTERNAL_EMAIL',
        message: 'Use /api/email/contact-inquiry for public website inquiries.',
      };
    }
    return { allowed: true };
  }

  return { allowed: false, httpStatus: 403, status: 'FORBIDDEN', message: 'Unauthorized email request.' };
}

export function buildEmailStatusPayload(env = {}, settings = {}) {
  const cfg = getEmailProviderConfig(env);
  return {
    ok: true,
    configured: cfg.configured,
    provider: cfg.provider,
    recommendedProvider: cfg.recommendedProvider,
    timeoutMs: cfg.timeoutMs,
    maxRetries: cfg.maxRetries,
    missingSecrets: cfg.missingSecrets,
    senders: Object.values(SENDER_IDENTITIES).map((s) => ({
      alias: s.alias,
      name: s.name,
      email: s.email,
      purpose: s.purpose,
      mailboxNote: s.mailboxNote,
      disabled: Array.isArray(settings.disabledSenders) && settings.disabledSenders.includes(s.alias),
    })),
    templates: Object.values(EMAIL_TEMPLATE_CATALOG).map((t) => ({
      key: t.key,
      label: t.label,
      category: t.category,
      defaultSenderAlias: t.defaultSenderAlias,
      languagesImplemented: t.languagesImplemented,
      disabled: Array.isArray(settings.disabledTemplates) && settings.disabledTemplates.includes(t.key),
    })),
    settings: {
      enabled: settings.enabled !== false,
      defaultLanguage: normalizeTemplateLanguage(settings.defaultLanguage || 'en'),
      disabledTemplates: settings.disabledTemplates || [],
      disabledSenders: settings.disabledSenders || [],
      updatedAtIso: settings.updatedAtIso || '',
      updatedByEmail: settings.updatedByEmail || '',
    },
    publicContactEmail: PUBLIC_SUPPORT_EMAIL,
  };
}
