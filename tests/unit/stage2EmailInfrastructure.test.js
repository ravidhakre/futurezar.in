import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  EMAIL_TEMPLATE_CATALOG,
  PUBLIC_SUPPORT_EMAIL,
  SENDER_IDENTITIES,
  renderEmailTemplate,
  validateSafeHttpsUrl,
} from '../../workers/futurezar-api/src/emailTemplates.js';
import {
  dispatchCalendlyMeetingHook,
  dispatchTransactionalEmail,
  getEmailProviderConfig,
  maskEmailForLog,
  redactMetadataForLog,
  sanitizeErrorMessageForLog,
  validateRecipientEmail,
} from '../../workers/futurezar-api/src/emailService.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  fetchAdminEmailStatus,
  submitPublicContactInquiry,
} from '../../src/services/emailGatewayService';

const BASE_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_test_mock_key_never_real',
  EMAIL_API_TIMEOUT_MS: '5000',
  EMAIL_MAX_RETRIES: '2',
};

const UNCONFIGURED_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
};

function createMockFirestore(initial = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, structuredClone(data));
    }
    store.set(col, map);
  }
  return {
    configured: true,
    store,
    async getDoc(col, id) {
      const m = store.get(col);
      if (!m || !m.has(id)) return null;
      return { id, ...structuredClone(m.get(id)) };
    },
    async setDoc(col, id, data) {
      if (!store.has(col)) store.set(col, new Map());
      store.get(col).set(id, structuredClone(data));
      return true;
    },
    async listDocs(col, { pageSize = 200 } = {}) {
      const m = store.get(col);
      if (!m) return [];
      return Array.from(m.entries())
        .slice(0, pageSize)
        .map(([id, data]) => ({ id, ...structuredClone(data) }));
    },
  };
}

function makeReq(pathname, { method = 'POST', body = null, token = 'super', ip = '203.0.113.10' } = {}) {
  return new Request(`https://api.futurezar.ai${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      'CF-Connecting-IP': ip,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
}

function makeVerifier(users) {
  return async (token) => {
    const u = users[token];
    if (!u) throw Object.assign(new Error('Invalid token'), { code: 'UNAUTHENTICATED', httpStatus: 401 });
    return { emailVerified: true, ...u };
  };
}

describe('Stage 2 — Email Templates, Escaping, Senders & Bilingual (en/hi) Coverage', () => {
  it('defines the three canonical sender identities on thefuturezar.ai without admin@ exposure', () => {
    expect(SENDER_IDENTITIES['no-reply'].email).toBe('no-reply@thefuturezar.ai');
    expect(SENDER_IDENTITIES.contact.email).toBe('contact@thefuturezar.ai');
    expect(SENDER_IDENTITIES.finance.email).toBe('finance@thefuturezar.ai');
    expect(PUBLIC_SUPPORT_EMAIL).toBe('contact@thefuturezar.ai');
    expect(Object.keys(EMAIL_TEMPLATE_CATALOG).length).toBeGreaterThanOrEqual(12);
  });

  it('renders all 12 templates in both English (en) and Hindi (hi) with HTML + plain-text fallback and escapes XSS payloads', () => {
    const sampleVarsByKey = {
      email_verification: { recipientName: 'Aarav <script>alert(1)</script>', verificationUrl: 'https://futurezar.ai/verify-email?oobCode=abc' },
      password_reset: { recipientName: 'Aarav', resetUrl: 'https://futurezar.ai/reset-password?oobCode=xyz' },
      candidate_registration_confirmation: { fullName: 'Aarav Kulkarni' },
      vendor_registration_confirmation: { ownerName: 'Rohan', businessName: 'Apex <b>Field</b>', applicationRef: 'FZ-VND-01' },
      corporate_registration_confirmation: { contactPerson: 'Maya', companyName: 'Kinetix AI', applicationRef: 'FZ-CRP-01' },
      contact_inquiry_acknowledgement: { fullName: 'Neha', inquiryType: 'Enterprise', inquiryRef: 'FZ-CNT-01' },
      admin_inquiry_notification: { fullName: 'Neha', inquirerEmail: 'neha@co.com', inquiryType: 'Enterprise\r\nBcc: evil@x.com', inquiryRef: 'FZ-CNT-01', messageSummary: 'Need <b>500 hrs</b>' },
      finance_notification: { recipientName: 'Aarav', eventTitle: 'Withdrawal Approved', summary: 'Your payout is processed.', referenceId: 'WDR-101' },
      meeting_confirmation: { customerName: 'Maya', meetingTitle: 'Sales Consultation', scheduledTimeLabel: 'Mon 10:00 AM', timezone: 'Asia/Kolkata', joinUrl: 'https://meet.google.com/abc-def' },
      meeting_cancelled: { customerName: 'Maya', meetingTitle: 'Sales Consultation', scheduledTimeLabel: 'Mon 10:00 AM', reason: 'Schedule conflict' },
      meeting_rescheduled: { customerName: 'Maya', meetingTitle: 'Sales Consultation', previousTimeLabel: 'Mon 10:00 AM', newTimeLabel: 'Tue 2:00 PM', timezone: 'Asia/Kolkata' },
      meeting_reminder: { customerName: 'Maya', meetingTitle: 'Sales Consultation', scheduledTimeLabel: 'Tue 2:00 PM', timezone: 'Asia/Kolkata', reminderLeadLabel: 'Starts in 1 hour' },
    };

    for (const [key, vars] of Object.entries(sampleVarsByKey)) {
      const enRendered = renderEmailTemplate({ templateKey: key, language: 'en', variables: vars });
      const hiRendered = renderEmailTemplate({ templateKey: key, language: 'hi', variables: vars });

      expect(enRendered.html).toContain('Future<span style="color:#159BD7;">Zar</span>');
      expect(enRendered.html).toContain('contact@thefuturezar.ai');
      expect(enRendered.text.length).toBeGreaterThan(20);
      expect(enRendered.subject).not.toMatch(/[\r\n]/);

      expect(hiRendered.language).toBe('hi');
      expect(hiRendered.html.length).toBeGreaterThan(200);
      expect(hiRendered.text.length).toBeGreaterThan(20);
    }

    // Verify HTML escaping & unsafe URL rejection
    const escaped = renderEmailTemplate({
      templateKey: 'email_verification',
      language: 'en',
      variables: sampleVarsByKey.email_verification,
    });
    expect(escaped.html).not.toContain('<script>');
    expect(escaped.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(escaped.html).toContain('24 hours');

    expect(validateSafeHttpsUrl('javascript:alert(1)', { allowEmpty: false })).toBeNull();
    expect(validateSafeHttpsUrl('data:text/html,evil', { allowEmpty: false })).toBeNull();
    expect(() =>
      renderEmailTemplate({
        templateKey: 'password_reset',
        variables: { recipientName: 'Aarav', resetUrl: 'javascript:alert(1)' },
      })
    ).toThrow(/unsafe URL/i);
  });
});

describe('Stage 2 — Validation, Redaction, Retries, Idempotency & Provider Adapter', () => {
  it('blocks multi-recipient and CRLF header injection and redacts sensitive secrets/tokens in logs', () => {
    expect(validateRecipientEmail('user@example.com').valid).toBe(true);
    expect(validateRecipientEmail('user@example.com, evil@attacker.com').valid).toBe(false);
    expect(validateRecipientEmail('user@example.com\r\nBcc: evil@attacker.com').valid).toBe(false);
    expect(validateRecipientEmail('not-an-email').valid).toBe(false);

    expect(maskEmailForLog('aarav.kulkarni@example.in')).toBe('aa***@example.in');

    const redactedErr = sanitizeErrorMessageForLog(
      'Failed Bearer re_live_1234567890abcdef at https://futurezar.ai/reset?oobCode=SECRET123'
    );
    expect(redactedErr).not.toContain('re_live_1234567890abcdef');
    expect(redactedErr).not.toContain('SECRET123');
    expect(redactedErr).toContain('[REDACTED]');

    const safeMeta = redactMetadataForLog({
      otp: '482910',
      resetUrl: 'https://futurezar.ai/reset?oobCode=123',
      panNumber: 'ABCDE1234F',
      workflowRef: 'FZ-123',
    });
    expect(safeMeta.otp).toBe('[REDACTED]');
    expect(safeMeta.resetUrl).toBe('[REDACTED]');
    expect(safeMeta.panNumber).toBe('[REDACTED]');
    expect(safeMeta.workflowRef).toBe('FZ-123');
  });

  it('fails closed honestly when provider secrets are unconfigured and never reports delivered: true', async () => {
    const firestore = createMockFirestore();
    const cfg = getEmailProviderConfig(UNCONFIGURED_ENV);
    expect(cfg.configured).toBe(false);
    expect(cfg.recommendedProvider).toBe('resend');

    const res = await dispatchTransactionalEmail({
      env: UNCONFIGURED_ENV,
      firestore,
      templateKey: 'candidate_registration_confirmation',
      to: 'cand@example.in',
      variables: { fullName: 'Aarav' },
      workflowRef: 'REG-1',
    });
    expect(res.ok).toBe(false);
    expect(res.delivered).toBe(false);
    expect(res.status).toBe('EMAIL_PROVIDER_NOT_CONFIGURED');
    expect(res.httpStatus).toBe(503);

    const logs = await firestore.listDocs('email_dispatch_logs');
    expect(logs.length).toBe(1);
    expect(logs[0].status).toBe('EMAIL_PROVIDER_NOT_CONFIGURED');
    expect(logs[0].recipientMasked).toBe('ca***@example.in');
  });

  it('retries transient HTTP 503 failures and prevents duplicate sends via idempotency key', async () => {
    const firestore = createMockFirestore();
    const sleepImpl = vi.fn(async () => {});
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ message: 'Temporary provider outage' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 're_msg_999' }),
      });

    const first = await dispatchTransactionalEmail({
      env: BASE_ENV,
      firestore,
      fetchImpl,
      sleepImpl,
      templateKey: 'finance_notification',
      to: 'cand@example.in',
      language: 'hi',
      variables: {
        recipientName: 'Aarav',
        eventTitle: 'Payout Processed',
        summary: 'Your withdrawal of ₹1,200 has been initiated.',
        referenceId: 'WDR-2026-01',
      },
      idempotencyKey: 'payout-WDR-2026-01',
      workflowRef: 'WDR-2026-01',
      actorUid: 'fin-1',
      actorRole: 'finance_executive',
    });

    expect(first.ok).toBe(true);
    expect(first.delivered).toBe(true);
    expect(first.attemptCount).toBe(2);
    expect(first.messageId).toBe('re_msg_999');
    expect(first.sender).toBe('FutureZar Finance <finance@thefuturezar.ai>');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledTimes(1);

    // Replay with same idempotencyKey MUST NOT invoke provider a 3rd time
    const replay = await dispatchTransactionalEmail({
      env: BASE_ENV,
      firestore,
      fetchImpl,
      sleepImpl,
      templateKey: 'finance_notification',
      to: 'cand@example.in',
      language: 'hi',
      variables: {
        recipientName: 'Aarav',
        eventTitle: 'Payout Processed',
        summary: 'Your withdrawal of ₹1,200 has been initiated.',
        referenceId: 'WDR-2026-01',
      },
      idempotencyKey: 'payout-WDR-2026-01',
      workflowRef: 'WDR-2026-01',
    });

    expect(replay.ok).toBe(true);
    expect(replay.duplicate).toBe(true);
    expect(replay.status).toBe('ALREADY_SENT');
    expect(replay.messageId).toBe('re_msg_999');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-retryable HTTP 422 provider rejections and supports Calendly meeting hooks', async () => {
    const firestore = createMockFirestore();
    const failFetch = vi.fn(async () => ({
      ok: false,
      status: 422,
      json: async () => ({ message: 'Domain not verified yet' }),
    }));

    const failed = await dispatchTransactionalEmail({
      env: BASE_ENV,
      firestore,
      fetchImpl: failFetch,
      sleepImpl: async () => {},
      templateKey: 'candidate_registration_confirmation',
      to: 'cand@example.in',
      variables: { fullName: 'Aarav' },
    });
    expect(failed.ok).toBe(false);
    expect(failed.attemptCount).toBe(1);
    expect(failFetch).toHaveBeenCalledTimes(1);

    // Calendly meeting hook test (booked / cancelled / rescheduled / reminder)
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_cal_1' }),
    }));
    const calRes = await dispatchCalendlyMeetingHook('booked', {
      env: BASE_ENV,
      firestore,
      fetchImpl: okFetch,
      to: 'client@corp.com',
      language: 'en',
      variables: {
        customerName: 'Maya',
        meetingTitle: 'FutureZar Dataset Sales Consultation',
        scheduledTimeLabel: 'Mon, 29 Dec 2026 3:00 PM',
        timezone: 'Asia/Kolkata',
        inquiryRef: 'FZ-INQ-42',
      },
      idempotencyKey: 'cal-booked-42',
      workflowRef: 'FZ-INQ-42',
    });
    expect(calRes.ok).toBe(true);
    expect(calRes.delivered).toBe(true);
    expect(calRes.templateKey).toBe('meeting_confirmation');
  });
});

describe('Stage 2 — Worker Email Routes Security, RBAC, Admin Controls & Rate Limiting', () => {
  const verifyToken = makeVerifier({
    super: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin' },
    cand: { uid: 'cand-1', email: 'cand@example.in', role: 'candidate' },
    unverifiedCand: { uid: 'cand-2', email: 'newcand@example.in', role: null, emailVerified: false },
    finStaff: { uid: 'fin-1', email: 'fin@futurezar.ai', role: 'employee' },
  });

  it('enforces auth & RBAC on /api/email/status, /api/email/logs, and /api/email/send', async () => {
    const firestore = createMockFirestore({
      staff_profiles: {
        'fin-1': { uid: 'fin-1', status: 'ACTIVE', staffRole: 'finance_executive' },
      },
    });
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_ok_123' }),
    }));

    // 1. Unauthenticated caller -> 401
    expect(
      (await handleWorkerRequest(makeReq('/api/email/status', { method: 'GET', token: null }), BASE_ENV, { firestore, verifyToken })).status
    ).toBe(401);
    expect(
      (await handleWorkerRequest(makeReq('/api/email/send', { token: null, body: {} }), BASE_ENV, { firestore, verifyToken })).status
    ).toBe(401);

    // 2. Candidate denied /api/email/status & /api/email/logs -> 403
    expect(
      (await handleWorkerRequest(makeReq('/api/email/status', { method: 'GET', token: 'cand' }), BASE_ENV, { firestore, verifyToken })).status
    ).toBe(403);
    expect(
      (await handleWorkerRequest(makeReq('/api/email/logs', { method: 'GET', token: 'cand' }), BASE_ENV, { firestore, verifyToken })).status
    ).toBe(403);

    // 3. Super Admin reads /api/email/status (never leaks EMAIL_API_KEY!)
    const statusResp = await handleWorkerRequest(
      makeReq('/api/email/status', { method: 'GET', token: 'super' }),
      BASE_ENV,
      { firestore, verifyToken }
    );
    const statusText = await statusResp.text();
    const statusJson = JSON.parse(statusText);
    expect(statusResp.status).toBe(200);
    expect(statusJson.configured).toBe(true);
    expect(statusJson.provider).toBe('resend');
    expect(statusText).not.toContain('re_test_mock_key_never_real');

    // 4. Candidate CANNOT inject another recipient or send finance/system templates -> 403
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/email/send', {
            token: 'cand',
            body: {
              templateKey: 'candidate_registration_confirmation',
              to: 'victim@other.com',
              variables: { fullName: 'Victim' },
            },
          }),
          BASE_ENV,
          { firestore, verifyToken, fetchImpl: okFetch }
        )
      ).status
    ).toBe(403);

    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/email/send', {
            token: 'cand',
            body: {
              templateKey: 'finance_notification',
              to: 'cand@example.in',
              variables: { recipientName: 'Cand', eventTitle: 'Fake', summary: 'Fake' },
            },
          }),
          BASE_ENV,
          { firestore, verifyToken, fetchImpl: okFetch }
        )
      ).status
    ).toBe(403);

    // 5. Newly registered unverified candidate CAN send self-confirmation to own email ONLY
    const selfResp = await handleWorkerRequest(
      makeReq('/api/email/send', {
        token: 'unverifiedCand',
        body: {
          templateKey: 'candidate_registration_confirmation',
          to: 'newcand@example.in',
          variables: { fullName: 'New Contributor' },
          idempotencyKey: 'cand-welcome-1',
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch }
    );
    expect(selfResp.status).toBe(200);
    expect((await selfResp.json()).delivered).toBe(true);

    // 6. Active finance_executive CAN send finance_notification, CANNOT send email_verification
    const finOk = await handleWorkerRequest(
      makeReq('/api/email/send', {
        token: 'finStaff',
        body: {
          templateKey: 'finance_notification',
          to: 'cand@example.in',
          variables: { recipientName: 'Cand', eventTitle: 'PAN Escalation', summary: 'Please contact finance.' },
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch }
    );
    expect(finOk.status).toBe(200);

    const finBlocked = await handleWorkerRequest(
      makeReq('/api/email/send', {
        token: 'finStaff',
        body: {
          templateKey: 'email_verification',
          to: 'cand@example.in',
          variables: { recipientName: 'Cand', verificationUrl: 'https://futurezar.ai/verify-email' },
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch }
    );
    expect(finBlocked.status).toBe(403);

    // 7. Super Admin reads structured delivery logs
    const logsResp = await handleWorkerRequest(
      makeReq('/api/email/logs', { method: 'GET', token: 'super' }),
      BASE_ENV,
      { firestore, verifyToken }
    );
    const logsJson = await logsResp.json();
    expect(logsResp.status).toBe(200);
    expect(logsJson.count).toBe(2);
    expect(logsJson.logs[0].recipientMasked).toContain('***@');
  });

  it('enforces public contact inquiry recipient locking, admin template disable toggle, and rate limiting', async () => {
    const firestore = createMockFirestore();
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_cnt_1' }),
    }));
    const now = new Date('2026-12-29T05:00:00Z');

    const contactPayload = {
      fullName: 'Priya Sharma',
      email: 'priya@enterprise.com',
      mobile: '+919876543210',
      organization: 'Vision AI',
      inquiryType: 'Corporate AI Project Requirement',
      message: 'We need 500 hours of kitchen dataset recordings in Q1.',
      language: 'en',
    };

    // First 3 requests from same email succeed; 4th hits 429 RATE_LIMIT_EXCEEDED
    for (let i = 1; i <= 3; i += 1) {
      const resp = await handleWorkerRequest(
        makeReq('/api/email/contact-inquiry', {
          token: null,
          body: { ...contactPayload, inquiryRef: `FZ-CNT-${i}` },
        }),
        BASE_ENV,
        { firestore, verifyToken, fetchImpl: okFetch, now }
      );
      expect(resp.status).toBe(200);
      const data = await resp.json();
      expect(data.delivered).toBe(true);
      expect(data.adminNotified).toBe(true);
      expect(data.acknowledgementSent).toBe(true);
    }

    const rateLimited = await handleWorkerRequest(
      makeReq('/api/email/contact-inquiry', {
        token: null,
        body: { ...contactPayload, inquiryRef: 'FZ-CNT-4' },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch, now }
    );
    expect(rateLimited.status).toBe(429);
    expect((await rateLimited.json()).status).toBe('RATE_LIMIT_EXCEEDED');

    // Admin disabling template pauses delivery cleanly
    await firestore.setDoc('system_config', 'email_settings', {
      enabled: true,
      defaultLanguage: 'en',
      disabledTemplates: ['candidate_registration_confirmation'],
      disabledSenders: [],
    });
    const disabledResp = await handleWorkerRequest(
      makeReq('/api/email/send', {
        token: 'super',
        body: {
          templateKey: 'candidate_registration_confirmation',
          to: 'cand@example.in',
          variables: { fullName: 'Aarav' },
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch, now }
    );
    expect(disabledResp.status).toBe(503);
    expect((await disabledResp.json()).status).toBe('TEMPLATE_DISABLED');
  });

  it('keeps frontend emailGatewayService secret-free and preserves Firebase Auth verification/reset compatibility', async () => {
    const root = process.cwd();
    const svcSrc = fs.readFileSync(path.join(root, 'src/services/emailGatewayService.js'), 'utf8');
    const authSrc = fs.readFileSync(path.join(root, 'src/lib/firebaseAuth.js'), 'utf8');

    expect(svcSrc).not.toContain('RESEND_API_KEY');
    expect(svcSrc).not.toContain('SMTP_PASS');
    expect(svcSrc).not.toContain('nodemailer');
    expect(authSrc).toContain('sendEmailVerification');
    expect(authSrc).toContain('sendPasswordResetEmail');

    const unconfiguredClient = await fetchAdminEmailStatus({ apiBaseUrl: '' });
    expect(unconfiguredClient.configured).toBe(false);

    const unconfiguredContact = await submitPublicContactInquiry({
      fullName: 'Test',
      email: 'test@example.com',
      inquiryType: 'General',
      message: 'Hello FutureZar team',
      apiBaseUrl: '',
    });
    expect(unconfiguredContact.delivered).toBe(false);
    expect(unconfiguredContact.message).toContain('contact@thefuturezar.ai');
  });

  it('enforces Contact Sales Enquiry Email OTP lifecycle, stores structured requirements, and blocks OTP replay', async () => {
    const firestore = createMockFirestore();
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_otp_1' }),
    }));
    const now = new Date('2026-12-29T10:15:00Z');

    // 1. Request OTP -> sends contact_inquiry_otp and never exposes raw OTP in response/storage
    const otpReqResp = await handleWorkerRequest(
      makeReq('/api/email/contact-otp/request', {
        token: null,
        body: { email: 'saleslead@ailab.com', fullName: 'Rohan Mehta', language: 'en' },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch, now, generateOtp: () => '482913' }
    );
    expect(otpReqResp.status).toBe(200);
    const otpReqData = await otpReqResp.json();
    expect(otpReqData.ok).toBe(true);
    expect(otpReqData.delivered).toBe(true);
    expect(otpReqData.otpSessionId).toBeTruthy();
    expect(JSON.stringify(otpReqData)).not.toContain('482913');

    const storedSession = await firestore.getDoc('contact_inquiry_otps', otpReqData.otpSessionId);
    expect(storedSession.otpHash).toBeTruthy();
    expect(JSON.stringify(storedSession)).not.toContain('482913');

    // 2. Wrong OTP fails cleanly
    const wrongResp = await handleWorkerRequest(
      makeReq('/api/email/contact-otp/verify', {
        token: null,
        body: { otpSessionId: otpReqData.otpSessionId, email: 'saleslead@ailab.com', otpCode: '000000' },
      }),
      BASE_ENV,
      { firestore, verifyToken, now }
    );
    expect(wrongResp.status).toBe(400);
    expect((await wrongResp.json()).status).toBe('OTP_INVALID');

    // 3. Correct OTP verifies and issues verificationToken
    const okVerifyResp = await handleWorkerRequest(
      makeReq('/api/email/contact-otp/verify', {
        token: null,
        body: { otpSessionId: otpReqData.otpSessionId, email: 'saleslead@ailab.com', otpCode: '482913' },
      }),
      BASE_ENV,
      { firestore, verifyToken, now }
    );
    expect(okVerifyResp.status).toBe(200);
    const okVerifyData = await okVerifyResp.json();
    expect(okVerifyData.verified).toBe(true);
    expect(okVerifyData.verificationToken).toBeTruthy();

    // 4. Submit enquiry with requireOtp: true + Pricing requirement fields
    const submitResp = await handleWorkerRequest(
      makeReq('/api/email/contact-inquiry', {
        token: null,
        body: {
          fullName: 'Rohan Mehta',
          email: 'saleslead@ailab.com',
          mobile: '+919876543210',
          organization: 'RoboVision Labs',
          inquiryType: 'AI Dataset & Pricing Enquiry',
          programTier: 'Pilot Collections',
          datasetCategory: 'Vegetable Cutting & Kitchen Prep',
          recordingHours: '50 – 250 Hours (Pilot Scope)',
          message: 'Looking for 150 hours of multi-angle kitchen cutting videos with Hindi & English annotations.',
          otpSessionId: otpReqData.otpSessionId,
          verificationToken: okVerifyData.verificationToken,
          requireOtp: true,
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch, now }
    );
    expect(submitResp.status).toBe(200);
    const submitData = await submitResp.json();
    expect(submitData.delivered).toBe(true);
    expect(submitData.emailVerified).toBe(true);
    expect(submitData.message).toMatch(/sales team will contact you/i);

    const savedLead = await firestore.getDoc('public_contact_inquiries', submitData.inquiryRef);
    expect(savedLead.programTier).toBe('Pilot Collections');
    expect(savedLead.datasetCategory).toBe('Vegetable Cutting & Kitchen Prep');
    expect(savedLead.emailVerified).toBe(true);

    // 5. Replay attempt with same consumed OTP is rejected (409 OTP_ALREADY_USED)
    const replayResp = await handleWorkerRequest(
      makeReq('/api/email/contact-inquiry', {
        token: null,
        body: {
          fullName: 'Rohan Mehta',
          email: 'saleslead@ailab.com',
          inquiryType: 'AI Dataset & Pricing Enquiry',
          message: 'Attempting replay with consumed verification token.',
          otpSessionId: otpReqData.otpSessionId,
          verificationToken: okVerifyData.verificationToken,
          requireOtp: true,
        },
      }),
      BASE_ENV,
      { firestore, verifyToken, fetchImpl: okFetch, now }
    );
    expect(replayResp.status).toBe(409);
    expect((await replayResp.json()).status).toBe('OTP_ALREADY_USED');
  });

  it('renders AI-themed FutureZar branded HTML email verification and dispatches via POST /api/email/send-verification', async () => {
    const rendered = renderEmailTemplate({
      templateKey: 'email_verification',
      language: 'en',
      variables: {
        recipientName: 'Sryn',
        verificationUrl: 'https://futurezar.ai/verify-email?oobCode=test123',
      },
    });
    expect(rendered.subject).toContain('FutureZar AI');
    expect(rendered.html).toContain('AI PLATFORM');
    expect(rendered.html).toContain('Kickstart Vision to Reality Private Limited');
    expect(rendered.html).toContain('www.futurezar.ai');
    expect(rendered.html).toContain('Verify Email Address');
    expect(rendered.html).toContain('Real-World Data');

    const firestore = createMockFirestore();
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_verify_1' }),
    }));
    const unverifiedVerifyToken = vi.fn(async () => ({
      uid: 'new-user-1',
      email: 'sryn@example.com',
      name: 'Sryn',
      role: 'candidate',
      emailVerified: false,
    }));

    const resp = await handleWorkerRequest(
      makeReq('/api/email/send-verification', {
        token: 'unverified-jwt',
        body: { recipientName: 'Sryn', continueUrl: 'https://futurezar.ai/verify-email' },
      }),
      BASE_ENV,
      {
        firestore,
        verifyToken: unverifiedVerifyToken,
        fetchImpl: okFetch,
        generateEmailActionLink: async () => 'https://futurezar-b9ba2.firebaseapp.com/__/auth/action?mode=verifyEmail&oobCode=abc',
      }
    );
    expect(resp.status).toBe(200);
    const data = await resp.json();
    expect(data.ok).toBe(true);
    expect(data.delivered).toBe(true);
  });
});
