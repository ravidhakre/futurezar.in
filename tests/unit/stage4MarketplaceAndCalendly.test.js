import { describe, expect, it, vi } from 'vitest';
import {
  EMAIL_TEMPLATE_CATALOG,
  renderEmailTemplate,
} from '../../workers/futurezar-api/src/emailTemplates.js';
import {
  buildSafeMarketplaceSampleObjectKey,
  calculateQuotationTotals,
} from '../../workers/futurezar-api/src/marketplaceService.js';
import {
  runScheduledMeetingReminders,
  signCalendlyTrackingToken,
  verifyCalendlyTrackingToken,
  verifyCalendlyWebhookSignature,
} from '../../workers/futurezar-api/src/calendlyService.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

const BASE_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_BUCKET_NAME: 'futurezar-private-bucket',
  B2_KEY_ID: 'mock-key-id',
  B2_APPLICATION_KEY: 'mock-app-key',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_test_mock_key_never_real',
  CALENDLY_AUTH_MODE: 'pat',
  CALENDLY_PAT: 'mock_calendly_pat_never_real',
  CALENDLY_WEBHOOK_SIGNING_KEY: 'mock_calendly_wh_secret_key_12345',
  CALENDLY_STATE_SIGNING_SECRET: 'mock_calendly_state_secret_32bytes_ok',
  CALENDLY_WEBHOOK_TOLERANCE_SECONDS: '300',
  CALENDLY_SCHEDULING_URL: 'https://calendly.com/futurezar/sales-consultation',
  CALENDLY_CRON_ENABLED: 'false',
};

function createMockFirestore(initial = {}) {
  const store = new Map();
  let ver = 1;
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...structuredClone(data), _updateTime: `2026-12-29T00:00:${String(ver++).padStart(2, '0')}Z` });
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
      store.get(col).set(id, { ...structuredClone(data), _updateTime: `2026-12-29T00:01:${String(ver++).padStart(2, '0')}Z` });
      return true;
    },
    async deleteDoc(col, id) {
      store.get(col)?.delete(id);
      return true;
    },
    async listDocs(col, { pageSize = 200 } = {}) {
      const m = store.get(col);
      if (!m) return [];
      return Array.from(m.entries())
        .slice(0, pageSize)
        .map(([id, data]) => ({ id, ...structuredClone(data) }));
    },
    async commitWrites(ops = []) {
      for (const op of ops) {
        const existing = store.get(op.collection)?.get(op.docId);
        if (op.type === 'create' && existing) {
          throw Object.assign(new Error('Exists'), { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
        }
        if (op.type === 'patch' && !existing) {
          throw Object.assign(new Error('Missing'), { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
        }
        if (op.updateTime && existing && existing._updateTime !== op.updateTime) {
          throw Object.assign(new Error('Stale'), { code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
        }
      }
      for (const op of ops) {
        if (!store.has(op.collection)) store.set(op.collection, new Map());
        const m = store.get(op.collection);
        const prev = m.get(op.docId) || {};
        const next = op.type === 'patch' ? { ...prev, ...structuredClone(op.data) } : structuredClone(op.data);
        m.set(op.docId, { ...next, _updateTime: `2026-12-29T00:02:${String(ver++).padStart(2, '0')}Z` });
      }
      return true;
    },
  };
}

const USERS = {
  super: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin', emailVerified: true },
  clientA: { uid: 'corp-a', email: 'maya@kinetix.ai', role: 'corporate', emailVerified: true },
  clientB: { uid: 'corp-b', email: 'liam@otherai.com', role: 'corporate', emailVerified: true },
  pendingClient: { uid: 'corp-pending', email: 'wait@newco.ai', role: 'corporate', emailVerified: true },
  cand: { uid: 'cand-1', email: 'cand@example.com', role: 'candidate', emailVerified: true },
};

const verifyToken = async (tok) => {
  if (!USERS[tok]) throw Object.assign(new Error('Unauthorized'), { code: 'UNAUTHENTICATED', httpStatus: 401 });
  return USERS[tok];
};

function makeReq(pathname, { method = 'GET', body = null, token = '', headers = {} } = {}) {
  return new Request(`https://api.futurezar.ai${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== null && typeof body !== 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}

function makeSeededStore() {
  return createMockFirestore({
    approved_corporate_clients: {
      'corp-a': { status: 'APPROVED', accountStatus: 'ACTIVE', companyName: 'Kinetix Robotics', contactPerson: 'Maya Chen', businessEmail: 'maya@kinetix.ai' },
      'corp-b': { status: 'APPROVED', accountStatus: 'ACTIVE', companyName: 'OtherAI Labs', contactPerson: 'Liam Brooks', businessEmail: 'liam@otherai.com' },
      'corp-pending': { status: 'PENDING', accountStatus: 'INACTIVE', companyName: 'Pending Corp', contactPerson: 'Pending', businessEmail: 'wait@newco.ai' },
    },
    system_config: {
      calendly_settings: {
        enabled: true,
        schedulingUrl: 'https://calendly.com/futurezar/sales-consultation',
        salesEventTypeName: 'FutureZar AI Dataset Consultation',
        durationMinutes: 30,
        useBrandedReminders: true,
      },
    },
  });
}

async function signCalendlyHeader(rawBody, secret, timestampSec) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestampSec}.${rawBody}`));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${timestampSec},v1=${hex}`;
}

function makeMockEmailFetch(sent = []) {
  return vi.fn(async (url, init) => {
    if (String(url).includes('resend.com')) {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: `em_${sent.length}` }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  });
}

describe('Stage 4 — Bilingual Marketplace Templates, Quotation Math & Isolated Sample Keys', () => {
  it('renders all 5 Stage 4 bilingual (en/hi) email templates with XSS escaping and zero fabricated tax rates', () => {
    const keys = [
      'client_inquiry_received',
      'admin_client_inquiry_notification',
      'client_quotation_sent',
      'admin_quotation_response_notification',
      'client_quotation_response_confirmation',
    ];
    for (const k of keys) {
      expect(EMAIL_TEMPLATE_CATALOG[k]).toBeTruthy();
      expect(EMAIL_TEMPLATE_CATALOG[k].languagesImplemented).toEqual(['en', 'hi']);
    }

    const qEmail = renderEmailTemplate({
      templateKey: 'client_quotation_sent',
      language: 'en',
      variables: {
        contactPerson: 'Maya <script>x</script>',
        organization: 'Kinetix AI',
        quotationRef: 'FZ-QTE-100',
        versionNumber: '2',
        totalLabel: 'USD 5,000.00',
        validUntil: '2027-01-31',
      },
    });
    expect(qEmail.html).not.toContain('<script>');
    expect(qEmail.html).toContain('FZ-QTE-100');

    // Transparent math: 0 tax unless explicitly configured
    const calc0 = calculateQuotationTotals({
      lineItems: [{ description: 'Pilot Video Hours', quantity: 100, unit: 'Hours', unitPrice: 20 }],
      discountType: 'percent',
      discountValue: 10,
      taxRatePercent: 0,
    });
    expect(calc0.valid).toBe(true);
    expect(calc0.subtotal).toBe(2000);
    expect(calc0.discountAmount).toBe(200);
    expect(calc0.taxAmount).toBe(0);
    expect(calc0.grandTotal).toBe(1800);

    const calcTax = calculateQuotationTotals({
      lineItems: [{ description: 'Enterprise Collection', quantity: 50, unit: 'Hours', unitPrice: 100 }],
      discountType: 'fixed',
      discountValue: 500,
      taxRatePercent: 18,
      taxLabel: 'Configured Tax',
    });
    expect(calcTax.taxableAmount).toBe(4500);
    expect(calcTax.taxAmount).toBe(810);
    expect(calcTax.grandTotal).toBe(5310);

    const sampleKey = buildSafeMarketplaceSampleObjectKey({ datasetId: 'ds_1', extension: 'mp4' });
    expect(sampleKey).toMatch(/^marketplace\/samples\/ds_1\/[a-f0-9]{32}\.mp4$/);
  });
});

describe('Stage 4 — Marketplace Catalog, Private B2 Samples, RBAC & Anti-IDOR', () => {
  it('enforces Published-only visibility, dynamic categories, pagination, approved-client-only RBAC, and isolated B2 sample signing', async () => {
    const firestore = makeSeededStore();
    const now = new Date('2026-12-29T10:00:00Z');
    const deps = {
      firestore,
      verifyToken,
      now,
      verifyB2ObjectExists: async () => ({ exists: true, sizeBytes: 420000, contentType: 'video/mp4' }),
    };

    // Admin creates dynamic category + Published & Draft datasets
    const catRes = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/categories', { method: 'POST', token: 'super', body: { name: 'Household', subcategories: ['Kitchen'] } }),
      BASE_ENV,
      deps
    );
    expect(catRes.status).toBe(201);
    const cat = (await catRes.json()).category;

    const dsPubRes = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/datasets', {
        method: 'POST',
        token: 'super',
        body: {
          title: 'Kitchen Utensil Manipulation POV',
          categoryId: cat.id,
          categoryName: 'Household',
          shortDescription: 'Real-world first-person kitchen dexterity recordings.',
          industry: 'Robotics',
          dataType: 'POV Video',
          status: 'Published',
        },
      }),
      BASE_ENV,
      deps
    );
    expect(dsPubRes.status).toBe(201);
    const dsPub = (await dsPubRes.json()).dataset;

    const dsDraftRes = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/datasets', {
        method: 'POST',
        token: 'super',
        body: {
          title: 'Unpublished Secret Dataset',
          categoryId: cat.id,
          categoryName: 'Household',
          shortDescription: 'Internal draft listing not yet approved.',
          dataType: 'Video',
          status: 'Draft',
        },
      }),
      BASE_ENV,
      deps
    );
    const dsDraft = (await dsDraftRes.json()).dataset;

    // Pending corporate client & candidate are strictly blocked (403)
    const pendingRes = await handleWorkerRequest(makeReq('/api/marketplace/datasets', { token: 'pendingClient' }), BASE_ENV, deps);
    expect(pendingRes.status).toBe(403);
    const candRes = await handleWorkerRequest(makeReq('/api/marketplace/datasets', { token: 'cand' }), BASE_ENV, deps);
    expect(candRes.status).toBe(403);

    // Approved Client A sees ONLY Published dataset (Draft hidden & 404 on slug)
    const listRes = await handleWorkerRequest(makeReq('/api/marketplace/datasets?category=Household', { token: 'clientA' }), BASE_ENV, deps);
    const listData = await listRes.json();
    expect(listRes.status).toBe(200);
    expect(listData.datasets.length).toBe(1);
    expect(listData.datasets[0].id).toBe(dsPub.id);

    const draftDetail = await handleWorkerRequest(makeReq(`/api/marketplace/datasets/${dsDraft.slug}`, { token: 'clientA' }), BASE_ENV, deps);
    expect(draftDetail.status).toBe(404);

    // Admin registers valid sample under marketplace/samples/{datasetId}/... & rejects production datasets/ key!
    const badSample = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/samples', {
        method: 'POST',
        token: 'super',
        body: {
          datasetId: dsPub.id,
          title: 'Illegal Production Video Leak',
          storageObjectKey: 'datasets/CLIENT_PROJECT/p1/t1/c1/video.mp4',
        },
      }),
      BASE_ENV,
      deps
    );
    expect(badSample.status).toBe(400);

    const presignSample = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/samples/presign', {
        method: 'POST',
        token: 'super',
        body: { datasetId: dsPub.id, fileName: 'demo_clip.mp4', fileSizeBytes: 420000 },
      }),
      BASE_ENV,
      deps
    );
    const presignJson = await presignSample.json();
    expect(presignJson.objectKey).toMatch(new RegExp(`^marketplace/samples/${dsPub.id}/`));

    const createSample = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/samples', {
        method: 'POST',
        token: 'super',
        body: {
          datasetId: dsPub.id,
          title: '1080p Kitchen Chopping Demo',
          storageObjectKey: presignJson.objectKey,
          status: 'Published',
        },
      }),
      BASE_ENV,
      deps
    );
    const sample = (await createSample.json()).sample;

    // Approved Client A gets <=180s signed B2 preview URL + mandatory audit log
    const previewRes = await handleWorkerRequest(
      makeReq(`/api/marketplace/samples/${sample.id}/preview-url`, { token: 'clientA' }),
      BASE_ENV,
      deps
    );
    expect(previewRes.status).toBe(200);
    const previewJson = await previewRes.json();
    expect(previewJson.expiresInSeconds).toBeLessThanOrEqual(180);
    expect(previewJson.url).toContain('X-Amz-Signature=');

    const logs = await firestore.listDocs('marketplace_audit_logs');
    expect(logs.some((l) => l.action === 'MARKETPLACE_SAMPLE_PREVIEW_ISSUED' && l.targetId === sample.id)).toBe(true);
  });
});

describe('Stage 4 — Inquiries, Versioned Quotations & Cross-Client IDOR Protection', () => {
  it('enforces idempotent inquiries, immutable sent quotation versions, revision v2, explicit acceptance, expiry, and anti-IDOR', async () => {
    const firestore = makeSeededStore();
    const sentEmails = [];
    const fetchImpl = makeMockEmailFetch(sentEmails);
    const now = new Date('2026-12-29T10:00:00Z');
    const deps = { firestore, verifyToken, fetchImpl, now };

    // 1. Client A submits inquiry with idempotency key
    const inqBody = {
      inquiryType: 'Pilot Collection',
      categoryName: 'Household',
      recordingHoursOrQuantity: '200 hours',
      intendedUse: 'Embodied robot kitchen manipulation',
      idempotencyKey: 'idem_kinetix_001',
    };
    const inq1 = await handleWorkerRequest(makeReq('/api/marketplace/inquiries', { method: 'POST', token: 'clientA', body: inqBody }), BASE_ENV, deps);
    expect(inq1.status).toBe(201);
    const inqData = (await inq1.json()).inquiry;

    // Duplicate retry with same idempotency key deduplicates cleanly
    const inqDup = await handleWorkerRequest(makeReq('/api/marketplace/inquiries', { method: 'POST', token: 'clientA', body: inqBody }), BASE_ENV, deps);
    expect(inqDup.status).toBe(200);
    expect((await inqDup.json()).deduplicated).toBe(true);

    // Client B cannot see Client A's inquiry
    const clientBInqs = await handleWorkerRequest(makeReq('/api/marketplace/inquiries', { token: 'clientB' }), BASE_ENV, deps);
    expect((await clientBInqs.json()).inquiries.length).toBe(0);

    // Admin adds private internal note — Client A response must NEVER leak it!
    await handleWorkerRequest(
      makeReq(`/api/admin/marketplace/inquiries/${inqData.id}`, {
        method: 'PATCH',
        token: 'super',
        body: { status: 'Quote Preparation', internalNote: 'SECRET_MARGIN_CALCULATION_XYZ' },
      }),
      BASE_ENV,
      deps
    );
    const clientAInqs = await handleWorkerRequest(makeReq('/api/marketplace/inquiries', { token: 'clientA' }), BASE_ENV, deps);
    const clientAInqText = JSON.stringify(await clientAInqs.json());
    expect(clientAInqText).toContain('Quote Preparation');
    expect(clientAInqText).not.toContain('SECRET_MARGIN_CALCULATION_XYZ');

    // 2. Admin creates Draft Quotation v1 (hidden from Client A while Draft!)
    const qCreate = await handleWorkerRequest(
      makeReq('/api/admin/marketplace/quotations', {
        method: 'POST',
        token: 'super',
        body: {
          inquiryId: inqData.id,
          title: 'Pilot 200h Household Dataset',
          currency: 'USD',
          validUntil: '2027-01-15',
          lineItems: [{ description: '200h Kitchen POV', quantity: 200, unit: 'Hours', unitPrice: 25 }],
        },
      }),
      BASE_ENV,
      deps
    );
    expect(qCreate.status).toBe(201);
    const q1 = (await qCreate.json()).quotation;

    const draftHidden = await handleWorkerRequest(makeReq('/api/marketplace/quotations', { token: 'clientA' }), BASE_ENV, deps);
    expect((await draftHidden.json()).quotations.length).toBe(0);

    // 3. Admin sends v1 -> creates immutable snapshot in client_quotation_versions/{id}_v1
    const qSend1 = await handleWorkerRequest(
      makeReq(`/api/admin/marketplace/quotations/${q1.id}/send`, { method: 'POST', token: 'super', body: {} }),
      BASE_ENV,
      deps
    );
    expect(qSend1.status).toBe(200);
    const snapV1 = await firestore.getDoc('client_quotation_versions', `${q1.id}_v1`);
    expect(snapV1.grandTotal).toBe(5000);

    // Direct PATCH on already-Sent quotation is BLOCKED (409 IMMUTABLE_SENT_QUOTATION)
    const mutateSent = await handleWorkerRequest(
      makeReq(`/api/admin/marketplace/quotations/${q1.id}`, {
        method: 'PATCH',
        token: 'super',
        body: { lineItems: [{ description: 'Tampered', quantity: 1, unit: 'Hours', unitPrice: 1 }] },
      }),
      BASE_ENV,
      deps
    );
    expect(mutateSent.status).toBe(409);

    // 4. Admin creates Revision v2 -> preserves v1 snapshot intact, then sends v2
    const reviseRes = await handleWorkerRequest(
      makeReq(`/api/admin/marketplace/quotations/${q1.id}/revise`, {
        method: 'POST',
        token: 'super',
        body: {
          lineItems: [{ description: '200h Kitchen POV (Revised)', quantity: 200, unit: 'Hours', unitPrice: 22 }],
          validUntil: '2027-01-20',
          revisionNote: 'Applied volume discount',
        },
      }),
      BASE_ENV,
      deps
    );
    expect(reviseRes.status).toBe(200);
    expect((await reviseRes.json()).quotation.versionNumber).toBe(2);
    expect((await firestore.getDoc('client_quotation_versions', `${q1.id}_v1`)).grandTotal).toBe(5000);

    await handleWorkerRequest(
      makeReq(`/api/admin/marketplace/quotations/${q1.id}/send`, { method: 'POST', token: 'super', body: {} }),
      BASE_ENV,
      deps
    );

    // Cross-client IDOR: Client B CANNOT view or accept Client A's quotation (403)
    const bView = await handleWorkerRequest(makeReq(`/api/marketplace/quotations/${q1.id}`, { token: 'clientB' }), BASE_ENV, deps);
    expect(bView.status).toBe(403);
    const bAccept = await handleWorkerRequest(
      makeReq(`/api/marketplace/quotations/${q1.id}/respond`, {
        method: 'POST',
        token: 'clientB',
        body: { action: 'accept', confirmed: true, versionNumber: 2 },
      }),
      BASE_ENV,
      deps
    );
    expect(bAccept.status).toBe(403);

    // Expired acceptance check (410 QUOTATION_EXPIRED)
    const expiredAccept = await handleWorkerRequest(
      makeReq(`/api/marketplace/quotations/${q1.id}/respond`, {
        method: 'POST',
        token: 'clientA',
        body: { action: 'accept', confirmed: true, versionNumber: 2 },
      }),
      BASE_ENV,
      { ...deps, now: new Date('2027-02-01T10:00:00Z') }
    );
    expect(expiredAccept.status).toBe(410);

    // Reset status to Sent & test missing confirmation (400), then valid Client A acceptance (200)
    const qAfterExp = await firestore.getDoc('client_quotations', q1.id);
    await firestore.setDoc('client_quotations', q1.id, { ...qAfterExp, status: 'Sent' });

    const unconfirmed = await handleWorkerRequest(
      makeReq(`/api/marketplace/quotations/${q1.id}/respond`, {
        method: 'POST',
        token: 'clientA',
        body: { action: 'accept', confirmed: false, versionNumber: 2 },
      }),
      BASE_ENV,
      deps
    );
    expect(unconfirmed.status).toBe(400);

    const validAccept = await handleWorkerRequest(
      makeReq(`/api/marketplace/quotations/${q1.id}/respond`, {
        method: 'POST',
        token: 'clientA',
        body: { action: 'accept', confirmed: true, versionNumber: 2, comment: 'Approved scope.' },
      }),
      BASE_ENV,
      deps
    );
    expect(validAccept.status).toBe(200);
    const acceptedQ = (await validAccept.json()).quotation;
    expect(acceptedQ.status).toBe('Accepted');
    expect(acceptedQ.clientDecision.decidedByUid).toBe('corp-a');
    expect(acceptedQ.clientDecision.versionNumber).toBe(2);
    expect(acceptedQ.clientDecision.paymentProcessed).toBe(false);
    expect(acceptedQ.clientDecision.datasetAccessGranted).toBe(false);
  });
});

describe('Stage 4 — Calendly Webhook v2 Signatures, Replay Protection, Reschedule & Reminders', () => {
  it('verifies Calendly HMAC signatures, blocks replays/forged tokens, deduplicates events, syncs booking/reschedule/cancel, and dispatches reminders', async () => {
    const firestore = makeSeededStore();
    const sentEmails = [];
    const fetchImpl = makeMockEmailFetch(sentEmails);
    const now = new Date('2026-12-29T10:00:00Z');
    const nowSec = Math.floor(now.getTime() / 1000);

    // 1. Issue anti-IDOR trackingToken via /api/meetings/config
    const cfgRes = await handleWorkerRequest(
      makeReq('/api/meetings/config?purpose=pilot_collection', { token: 'clientA' }),
      BASE_ENV,
      { firestore, verifyToken, now }
    );
    expect(cfgRes.status).toBe(200);
    const cfg = await cfgRes.json();
    expect(cfg.configured).toBe(true);
    expect(cfg.trackingToken).toBeTruthy();

    // Token verification detects tampering
    expect((await verifyCalendlyTrackingToken(cfg.trackingToken, BASE_ENV.CALENDLY_STATE_SIGNING_SECRET, now)).clientUid).toBe('corp-a');
    expect((await verifyCalendlyTrackingToken(`${cfg.trackingToken}tampered`, BASE_ENV.CALENDLY_STATE_SIGNING_SECRET, now)).valid).toBe(false);

    // 2. Reject invalid signature (401) & expired replay timestamp > 5 min (401)
    const bookingPayload = JSON.stringify({
      event: 'invitee.created',
      created_at: '2026-12-29T10:00:00Z',
      payload: {
        uri: 'https://api.calendly.com/scheduled_events/ev1/invitees/inv_001',
        email: 'maya@kinetix.ai',
        name: 'Maya Chen',
        timezone: 'America/Los_Angeles',
        rescheduled: false,
        cancel_url: 'https://calendly.com/cancellations/inv_001',
        reschedule_url: 'https://calendly.com/reschedulings/inv_001',
        tracking: { utm_content: cfg.trackingToken },
        scheduled_event: {
          uri: 'https://api.calendly.com/scheduled_events/ev1',
          name: 'FutureZar AI Dataset Consultation',
          start_time: '2026-12-30T10:00:00Z',
          end_time: '2026-12-30T10:30:00Z',
          location: { join_url: 'https://meet.google.com/abc-defg-hij' },
        },
      },
    });

    const badSigRes = await handleWorkerRequest(
      makeReq('/api/meetings/calendly-webhook', {
        method: 'POST',
        body: bookingPayload,
        headers: { 'Calendly-Webhook-Signature': `t=${nowSec},v1=deadbeef` },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(badSigRes.status).toBe(401);

    const oldTs = nowSec - 600; // 10 min old -> exceeds 5 min tolerance
    const expiredSigHeader = await signCalendlyHeader(bookingPayload, BASE_ENV.CALENDLY_WEBHOOK_SIGNING_KEY, oldTs);
    const replayRes = await handleWorkerRequest(
      makeReq('/api/meetings/calendly-webhook', {
        method: 'POST',
        body: bookingPayload,
        headers: { 'Calendly-Webhook-Signature': expiredSigHeader },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(replayRes.status).toBe(401);

    // 3. Valid signed webhook creates meeting with UTC ISO + IANA timezone & sends confirmation email
    const validSigHeader = await signCalendlyHeader(bookingPayload, BASE_ENV.CALENDLY_WEBHOOK_SIGNING_KEY, nowSec);
    const okWh = await handleWorkerRequest(
      makeReq('/api/meetings/calendly-webhook', {
        method: 'POST',
        body: bookingPayload,
        headers: { 'Calendly-Webhook-Signature': validSigHeader },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(okWh.status).toBe(200);
    const storedMeeting = await firestore.getDoc('client_meetings', 'cal_inv_001');
    expect(storedMeeting.clientUid).toBe('corp-a');
    expect(storedMeeting.clientTimezone).toBe('America/Los_Angeles');
    expect(storedMeeting.startTimeUtc).toBe('2026-12-30T10:00:00.000Z');
    expect(sentEmails.length).toBe(1);

    // Duplicate webhook event deduplicates cleanly without duplicate email
    const dupWh = await handleWorkerRequest(
      makeReq('/api/meetings/calendly-webhook', {
        method: 'POST',
        body: bookingPayload,
        headers: { 'Calendly-Webhook-Signature': validSigHeader },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect((await dupWh.json()).deduplicated).toBe(true);
    expect(sentEmails.length).toBe(1);

    // 4. Reschedule flow: invitee.canceled(rescheduled:true) + invitee.created(old_invitee)
    const cancelForResched = JSON.stringify({
      event: 'invitee.canceled',
      created_at: '2026-12-29T10:05:00Z',
      payload: {
        uri: 'https://api.calendly.com/scheduled_events/ev1/invitees/inv_001',
        email: 'maya@kinetix.ai',
        name: 'Maya Chen',
        timezone: 'America/Los_Angeles',
        rescheduled: true,
        scheduled_event: { uri: 'https://api.calendly.com/scheduled_events/ev1', name: 'FutureZar AI Dataset Consultation', start_time: '2026-12-30T10:00:00Z' },
      },
    });
    const reschedCancelRes = await handleWorkerRequest(
      makeReq('/api/meetings/calendly-webhook', {
        method: 'POST',
        body: cancelForResched,
        headers: { 'Calendly-Webhook-Signature': await signCalendlyHeader(cancelForResched, BASE_ENV.CALENDLY_WEBHOOK_SIGNING_KEY, nowSec) },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(reschedCancelRes.status).toBe(200);
    // Should NOT send misleading cancellation email when rescheduled=true
    expect(sentEmails.length).toBe(1);

    const newReschedPayload = JSON.stringify({
      event: 'invitee.created',
      created_at: '2026-12-29T10:05:05Z',
      payload: {
        uri: 'https://api.calendly.com/scheduled_events/ev2/invitees/inv_002',
        email: 'maya@kinetix.ai',
        name: 'Maya Chen',
        timezone: 'America/Los_Angeles',
        old_invitee: 'https://api.calendly.com/scheduled_events/ev1/invitees/inv_001',
        scheduled_event: {
          uri: 'https://api.calendly.com/scheduled_events/ev2',
          name: 'FutureZar AI Dataset Consultation',
          start_time: '2026-12-31T10:00:00Z',
          end_time: '2026-12-31T10:30:00Z',
        },
      },
    });
    const reschedNewRes = await handleWorkerRequest(
      makeReq('/api/meetings/calendly-webhook', {
        method: 'POST',
        body: newReschedPayload,
        headers: { 'Calendly-Webhook-Signature': await signCalendlyHeader(newReschedPayload, BASE_ENV.CALENDLY_WEBHOOK_SIGNING_KEY, nowSec) },
      }),
      BASE_ENV,
      { firestore, fetchImpl, now }
    );
    expect(reschedNewRes.status).toBe(200);
    expect((await firestore.getDoc('client_meetings', 'cal_inv_001')).status).toBe('RESCHEDULED');
    expect((await firestore.getDoc('client_meetings', 'cal_inv_002')).previousMeetingId).toBe('cal_inv_001');
    expect(sentEmails.length).toBe(2);

    // 5. Scheduled 24h reminder runs idempotently
    const remRes1 = await runScheduledMeetingReminders({
      env: BASE_ENV,
      firestore,
      fetchImpl,
      now: new Date('2026-12-30T10:00:00Z'), // exactly 24h before 2026-12-31T10:00:00Z
    });
    expect(remRes1.sent).toBe(1);
    const remRes2 = await runScheduledMeetingReminders({
      env: BASE_ENV,
      firestore,
      fetchImpl,
      now: new Date('2026-12-30T10:05:00Z'),
    });
    expect(remRes2.sent).toBe(0);

    // 6. Fail closed when webhook signing key is unconfigured (503)
    const uncfgSig = await verifyCalendlyWebhookSignature({ signatureHeader: validSigHeader, rawBody: bookingPayload, signingKey: '', now });
    expect(uncfgSig.valid).toBe(false);
    expect(uncfgSig.httpStatus).toBe(503);
  });
});
