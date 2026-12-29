import { describe, expect, it, vi } from 'vitest';
import {
  EMAIL_TEMPLATE_CATALOG,
  renderEmailTemplate,
} from '../../workers/futurezar-api/src/emailTemplates.js';
import {
  PAYMENT_PROVIDER_EVALUATION,
  mapProviderStatusToInternal,
  verifyPaymentWebhookSignature,
} from '../../workers/futurezar-api/src/paymentAdapters.js';
import { buildSafeDeliverableObjectKey } from '../../workers/futurezar-api/src/paymentsAndEntitlementsService.js';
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
  PAYMENT_PROVIDER: 'razorpay',
  PAYMENT_GATEWAY_MODE: 'sandbox',
  PAYMENT_GATEWAY_KEY_ID: 'rzp_test_mock_key_id',
  PAYMENT_GATEWAY_KEY_SECRET: 'rzp_test_mock_secret_never_real',
  PAYMENT_WEBHOOK_SECRET: 'rzp_test_webhook_secret_12345',
  PAYMENT_WEBHOOK_TOLERANCE_SECONDS: '300',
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
  staff: { uid: 'hr-1', email: 'hr@futurezar.ai', role: 'hr_executive', emailVerified: true },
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

async function signHmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signHmacBase64(secret, message) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  let bin = '';
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function makeSeededStore() {
  return createMockFirestore({
    approved_corporate_clients: {
      'corp-a': { status: 'APPROVED', accountStatus: 'ACTIVE', companyName: 'Kinetix Robotics', contactPerson: 'Maya Chen', businessEmail: 'maya@kinetix.ai' },
      'corp-b': { status: 'APPROVED', accountStatus: 'ACTIVE', companyName: 'OtherAI Labs', contactPerson: 'Liam Brooks', businessEmail: 'liam@otherai.com' },
      'corp-pending': { status: 'PENDING', accountStatus: 'INACTIVE', companyName: 'Pending Corp', contactPerson: 'Wait', businessEmail: 'wait@newco.ai' },
    },
    marketplace_datasets: {
      ds_kitchen: { title: 'Kitchen Dexterity 200h', status: 'Published' },
      ds_warehouse: { title: 'Warehouse Picking 100h', status: 'Published' },
    },
    marketplace_deliverables: {
      del_1: {
        datasetId: 'ds_kitchen',
        fileName: 'kitchen_200h_part1.zip',
        partLabel: 'Part 1 of 1',
        extension: 'zip',
        contentType: 'application/zip',
        fileSizeBytes: 512000000,
        checksumSha256: 'abc123def456',
        storageBucket: 'futurezar-private-bucket',
        storageObjectKey: 'marketplace/deliverables/ds_kitchen/0123456789abcdef0123456789abcdef.zip',
        status: 'Active',
      },
      del_2: {
        datasetId: 'ds_warehouse',
        fileName: 'warehouse_100h.zip',
        extension: 'zip',
        contentType: 'application/zip',
        fileSizeBytes: 256000000,
        storageBucket: 'futurezar-private-bucket',
        storageObjectKey: 'marketplace/deliverables/ds_warehouse/fedcba9876543210fedcba9876543210.zip',
        status: 'Active',
      },
    },
    client_quotations: {
      qte_accepted: {
        quotationRef: 'FZ-QTE-500',
        versionNumber: 2,
        clientUid: 'corp-a',
        organization: 'Kinetix Robotics',
        contactPerson: 'Maya Chen',
        title: 'Multi-Dataset Robotics Bundle',
        datasetIds: ['ds_kitchen', 'ds_warehouse'],
        status: 'Accepted',
        clientDecision: { action: 'Accepted', versionNumber: 2, decidedByUid: 'corp-a', paymentProcessed: false, datasetAccessGranted: false },
      },
      qte_unaccepted: {
        quotationRef: 'FZ-QTE-501',
        versionNumber: 1,
        clientUid: 'corp-a',
        status: 'Sent',
      },
    },
    client_quotation_versions: {
      qte_accepted_v2: {
        quotationId: 'qte_accepted',
        quotationRef: 'FZ-QTE-500',
        versionNumber: 2,
        clientUid: 'corp-a',
        title: 'Multi-Dataset Robotics Bundle',
        currency: 'INR',
        subtotal: 100000,
        discountAmount: 10000,
        taxLabel: 'Configured Tax',
        taxRatePercent: 18,
        taxAmount: 16200,
        grandTotal: 106200,
        validUntil: '2027-06-30',
      },
    },
    system_config: {
      payment_settings: {
        enabled: true,
        activeProvider: 'razorpay',
        mode: 'sandbox',
        defaultAccessDurationDays: 30,
        defaultMaxDownloads: 2,
      },
    },
  });
}

describe('Stage 5 — Bilingual Payment Templates, Provider Adapter & Isolated Deliverable Keys', () => {
  it('registers all 9 bilingual (en/hi) Stage 5 templates, maps provider states consistently, and validates Cashfree replay protection', async () => {
    const keys = [
      'order_created',
      'payment_successful',
      'payment_failed',
      'payment_pending',
      'refund_initiated',
      'refund_completed',
      'dataset_access_activated',
      'dataset_access_expiring',
      'dataset_access_revoked',
    ];
    for (const k of keys) {
      expect(EMAIL_TEMPLATE_CATALOG[k]).toBeTruthy();
      expect(EMAIL_TEMPLATE_CATALOG[k].languagesImplemented).toEqual(['en', 'hi']);
    }

    const rendered = renderEmailTemplate({
      templateKey: 'payment_successful',
      language: 'hi',
      variables: { contactPerson: 'माया <script>1</script>', orderRef: 'FZ-ORD-1', paymentRef: 'pay_1', totalLabel: 'INR 106,200.00' },
    });
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('FZ-ORD-1');

    expect(Object.keys(PAYMENT_PROVIDER_EVALUATION)).toEqual(['razorpay', 'cashfree', 'payu', 'custom_http']);
    expect(mapProviderStatusToInternal('razorpay', 'payment.captured')).toBe('Captured');
    expect(mapProviderStatusToInternal('cashfree', 'PAYMENT_SUCCESS_WEBHOOK')).toBe('Captured');
    expect(mapProviderStatusToInternal('payu', 'failure')).toBe('Failed');
    expect(mapProviderStatusToInternal('razorpay', 'refund.processed')).toBe('Refunded');

    // Cashfree timestamp replay window check
    const now = new Date('2026-12-29T10:00:00Z');
    const nowSec = Math.floor(now.getTime() / 1000);
    const rawBody = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK' });
    const validSig = await signHmacBase64('cf_secret', `${nowSec}${rawBody}`);
    const okCf = await verifyPaymentWebhookSignature({
      provider: 'cashfree',
      headers: new Headers({ 'x-webhook-signature': validSig, 'x-webhook-timestamp': String(nowSec) }),
      rawBody,
      cfg: { webhookSecret: 'cf_secret', webhookToleranceSeconds: 300 },
      now,
    });
    expect(okCf.valid).toBe(true);

    const oldTs = nowSec - 600;
    const oldSig = await signHmacBase64('cf_secret', `${oldTs}${rawBody}`);
    const replayCf = await verifyPaymentWebhookSignature({
      provider: 'cashfree',
      headers: new Headers({ 'x-webhook-signature': oldSig, 'x-webhook-timestamp': String(oldTs) }),
      rawBody,
      cfg: { webhookSecret: 'cf_secret', webhookToleranceSeconds: 300 },
      now,
    });
    expect(replayCf.valid).toBe(false);
    expect(replayCf.code).toBe('WEBHOOK_TIMESTAMP_EXPIRED');

    const delKey = buildSafeDeliverableObjectKey({ datasetId: 'ds_kitchen', extension: 'zip' });
    expect(delKey).toMatch(/^marketplace\/deliverables\/ds_kitchen\/[a-f0-9]{32}\.zip$/);
  });
});

describe('Stage 5 — Orders, Tampering Guards, Verified Webhooks, Multi-Dataset Entitlements, B2 Downloads & Refunds', () => {
  it('enforces full lifecycle, anti-tampering, webhook signature/dedup/mismatch, download limits, revocation, refunds & anti-IDOR', async () => {
    const firestore = makeSeededStore();
    const sentEmails = [];
    const now = new Date('2026-12-29T10:00:00Z');

    const fetchImpl = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.includes('resend.com')) {
        sentEmails.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: `em_${sentEmails.length}` }), { status: 200 });
      }
      if (u.includes('api.razorpay.com/v1/orders') && init.method === 'POST') {
        return new Response(JSON.stringify({ id: 'order_rzp_mock_001', status: 'created' }), { status: 200 });
      }
      if (u.includes('api.razorpay.com/v1/orders/order_rzp_mock_001') && init.method === 'GET') {
        // Mock server-side lookup returning Pending (proves browser callback cannot fake Captured!)
        return new Response(JSON.stringify({ id: 'order_rzp_mock_001', status: 'created', amount: 10620000, currency: 'INR' }), { status: 200 });
      }
      if (u.includes('api.razorpay.com/v1/payments/') && u.includes('/refund')) {
        return new Response(JSON.stringify({ id: 'rfnd_mock_001', status: 'processed' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    const deps = { firestore, verifyToken, fetchImpl, now };

    // 1. Unauthenticated / Pending Client / Candidate / Staff blocked (401/403)
    expect((await handleWorkerRequest(makeReq('/api/payments/orders'), BASE_ENV, deps)).status).toBe(401);
    expect((await handleWorkerRequest(makeReq('/api/payments/orders', { token: 'pendingClient' }), BASE_ENV, deps)).status).toBe(403);
    expect((await handleWorkerRequest(makeReq('/api/payments/orders', { token: 'cand' }), BASE_ENV, deps)).status).toBe(403);
    expect((await handleWorkerRequest(makeReq('/api/admin/payments/orders', { token: 'staff' }), BASE_ENV, deps)).status).toBe(403);

    // 2. Unaccepted quotation, Cross-Client IDOR, Amount Tampering, Currency Tampering all rejected!
    expect(
      (await handleWorkerRequest(makeReq('/api/payments/orders', { method: 'POST', token: 'clientA', body: { quotationId: 'qte_unaccepted' } }), BASE_ENV, deps)).status
    ).toBe(409);
    expect(
      (await handleWorkerRequest(makeReq('/api/payments/orders', { method: 'POST', token: 'clientB', body: { quotationId: 'qte_accepted' } }), BASE_ENV, deps)).status
    ).toBe(403);
    expect(
      (await handleWorkerRequest(makeReq('/api/payments/orders', { method: 'POST', token: 'clientA', body: { quotationId: 'qte_accepted', expectedAmountMinor: 100 } }), BASE_ENV, deps)).status
    ).toBe(400);
    expect(
      (await handleWorkerRequest(makeReq('/api/payments/orders', { method: 'POST', token: 'clientA', body: { quotationId: 'qte_accepted', expectedCurrency: 'USD' } }), BASE_ENV, deps)).status
    ).toBe(400);

    // 3. Valid Order creation from immutable accepted snapshot (106,200 INR = 10,620,000 paise)
    const ordRes = await handleWorkerRequest(
      makeReq('/api/payments/orders', { method: 'POST', token: 'clientA', body: { quotationId: 'qte_accepted' } }),
      BASE_ENV,
      deps
    );
    expect(ordRes.status).toBe(201);
    const order = (await ordRes.json()).order;
    expect(order.amountMinor).toBe(10620000);
    expect(order.currency).toBe('INR');

    // Duplicate order for same accepted quotation version blocked (409)
    expect(
      (await handleWorkerRequest(makeReq('/api/payments/orders', { method: 'POST', token: 'clientA', body: { quotationId: 'qte_accepted' } }), BASE_ENV, deps)).status
    ).toBe(409);

    // Unconfigured payment gateway fails closed (503) without faking payment
    const uncfgEnv = { ...BASE_ENV, PAYMENT_GATEWAY_KEY_SECRET: '' };
    expect(
      (await handleWorkerRequest(makeReq(`/api/payments/orders/${order.orderId}/initiate`, { method: 'POST', token: 'clientA', body: {} }), uncfgEnv, deps)).status
    ).toBe(503);

    // 4. Initiate payment via mocked Razorpay sandbox
    const initRes = await handleWorkerRequest(
      makeReq(`/api/payments/orders/${order.orderId}/initiate`, { method: 'POST', token: 'clientA', body: {} }),
      BASE_ENV,
      deps
    );
    expect(initRes.status).toBe(200);
    const initData = await initRes.json();
    expect(initData.checkout.providerOrderId).toBe('order_rzp_mock_001');
    // Never expose secret key in checkout params
    expect(JSON.stringify(initData)).not.toContain('rzp_test_mock_secret_never_real');

    // Forged browser verification when provider still says Created -> does NOT activate entitlement!
    const forgedVer = await handleWorkerRequest(
      makeReq(`/api/payments/orders/${order.orderId}/verify`, { method: 'POST', token: 'clientA', body: { browserClaimsSuccess: true } }),
      BASE_ENV,
      deps
    );
    expect((await forgedVer.json()).verified).toBe(false);
    expect((await firestore.listDocs('dataset_entitlements')).length).toBe(0);

    // 5. Webhook Security: invalid signature (401) & amount tampering mismatch (409 + reconciliation record!)
    const tamperedWebhookBody = JSON.stringify({
      id: 'evt_tamper_1',
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_bad_1', order_id: 'order_rzp_mock_001', amount: 500, currency: 'INR', status: 'captured' } } },
    });
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/payments/webhook/razorpay', {
            method: 'POST',
            body: tamperedWebhookBody,
            headers: { 'X-Razorpay-Signature': 'deadbeef' },
          }),
          BASE_ENV,
          deps
        )
      ).status
    ).toBe(401);

    const tamperSig = await signHmacHex(BASE_ENV.PAYMENT_WEBHOOK_SECRET, tamperedWebhookBody);
    const mismatchRes = await handleWorkerRequest(
      makeReq('/api/payments/webhook/razorpay', {
        method: 'POST',
        body: tamperedWebhookBody,
        headers: { 'X-Razorpay-Signature': tamperSig },
      }),
      BASE_ENV,
      deps
    );
    expect(mismatchRes.status).toBe(409);
    expect((await firestore.listDocs('payment_reconciliation_records')).length).toBe(1);
    expect((await firestore.listDocs('dataset_entitlements')).length).toBe(0);

    // 6. Valid signed Captured webhook -> activates BOTH multi-dataset entitlements atomically!
    const validWebhookBody = JSON.stringify({
      id: 'evt_ok_1',
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_ok_001', order_id: 'order_rzp_mock_001', amount: 10620000, currency: 'INR', status: 'captured' } } },
    });
    const okSig = await signHmacHex(BASE_ENV.PAYMENT_WEBHOOK_SECRET, validWebhookBody);
    const okWh = await handleWorkerRequest(
      makeReq('/api/payments/webhook/razorpay', {
        method: 'POST',
        body: validWebhookBody,
        headers: { 'X-Razorpay-Signature': okSig },
      }),
      BASE_ENV,
      deps
    );
    expect(okWh.status).toBe(200);
    expect((await okWh.json()).entitlementsActivated).toBe(2);

    // Duplicate webhook deduplicates cleanly (no duplicate entitlements)
    const dupWh = await handleWorkerRequest(
      makeReq('/api/payments/webhook/razorpay', {
        method: 'POST',
        body: validWebhookBody,
        headers: { 'X-Razorpay-Signature': okSig },
      }),
      BASE_ENV,
      deps
    );
    expect((await dupWh.json()).deduplicated).toBe(true);
    expect((await firestore.listDocs('dataset_entitlements')).length).toBe(2);

    // 7. Secure Private B2 Download Authorization, Raw-Key Block, IDOR Block & Download Limit Enforcement
    const entsRes = await handleWorkerRequest(makeReq('/api/entitlements', { token: 'clientA' }), BASE_ENV, deps);
    const ents = (await entsRes.json()).entitlements;
    expect(ents.length).toBe(2);
    const kitchenEnt = ents.find((e) => e.datasetId === 'ds_kitchen');
    expect(kitchenEnt.deliverableFiles.length).toBe(1);
    // Raw B2 storageObjectKey must NEVER leak in client entitlement listing!
    expect(JSON.stringify(ents)).not.toContain('marketplace/deliverables/');

    // Raw client objectKey injection rejected (400)
    expect(
      (
        await handleWorkerRequest(
          makeReq(`/api/entitlements/${kitchenEnt.entitlementId}/download-url`, {
            method: 'POST',
            token: 'clientA',
            body: { objectKey: 'datasets/CLIENT_PROJECT/secret.mp4' },
          }),
          BASE_ENV,
          deps
        )
      ).status
    ).toBe(400);

    // Cross-client IDOR download rejected (403)
    expect(
      (
        await handleWorkerRequest(
          makeReq(`/api/entitlements/${kitchenEnt.entitlementId}/download-url`, {
            method: 'POST',
            token: 'clientB',
            body: { fileId: 'del_1' },
          }),
          BASE_ENV,
          deps
        )
      ).status
    ).toBe(403);

    // Valid authorized download #1 & #2 (maxDownloads = 2), then #3 blocked (403)!
    const dl1 = await handleWorkerRequest(
      makeReq(`/api/entitlements/${kitchenEnt.entitlementId}/download-url`, { method: 'POST', token: 'clientA', body: { fileId: 'del_1' } }),
      BASE_ENV,
      deps
    );
    expect(dl1.status).toBe(200);
    const dl1Json = await dl1.json();
    expect(dl1Json.expiresInSeconds).toBeLessThanOrEqual(180);
    expect(dl1Json.eventType).toBe('AUTHORIZATION_ISSUED');
    expect(dl1Json.downloadCompletionVerified).toBe(false);
    expect(dl1Json.downloadsRemaining).toBe(1);

    const dl2 = await handleWorkerRequest(
      makeReq(`/api/entitlements/${kitchenEnt.entitlementId}/download-url`, { method: 'POST', token: 'clientA', body: { fileId: 'del_1' } }),
      BASE_ENV,
      deps
    );
    expect(dl2.status).toBe(200);
    const dl3 = await handleWorkerRequest(
      makeReq(`/api/entitlements/${kitchenEnt.entitlementId}/download-url`, { method: 'POST', token: 'clientA', body: { fileId: 'del_1' } }),
      BASE_ENV,
      deps
    );
    expect(dl3.status).toBe(403);

    // 8. Refund Workflow: Client A requests refund -> Non-admin denied processing (403) -> Super Admin approves -> Entitlements immediately Refunded & Download blocked (403)!
    const refReqRes = await handleWorkerRequest(
      makeReq(`/api/payments/orders/${order.orderId}/refund-request`, {
        method: 'POST',
        token: 'clientA',
        body: { reason: 'Project cancelled internally prior to dataset ingestion.' },
      }),
      BASE_ENV,
      deps
    );
    expect(refReqRes.status).toBe(201);
    const refundId = (await refReqRes.json()).refundRequest.id;

    expect(
      (await handleWorkerRequest(makeReq(`/api/admin/payments/refunds/${refundId}/process`, { method: 'POST', token: 'clientA', body: { action: 'approve' } }), BASE_ENV, deps)).status
    ).toBe(403);

    const refProc = await handleWorkerRequest(
      makeReq(`/api/admin/payments/refunds/${refundId}/process`, { method: 'POST', token: 'super', body: { action: 'approve' } }),
      BASE_ENV,
      deps
    );
    expect(refProc.status).toBe(200);

    // Warehouse entitlement (which still had 2/2 downloads left!) is now Refunded and blocked (403)!
    const whEnt = ents.find((e) => e.datasetId === 'ds_warehouse');
    const dlAfterRefund = await handleWorkerRequest(
      makeReq(`/api/entitlements/${whEnt.entitlementId}/download-url`, { method: 'POST', token: 'clientA', body: { fileId: 'del_2' } }),
      BASE_ENV,
      deps
    );
    expect(dlAfterRefund.status).toBe(403);

    // Admin deliverable traversal / datasets/ key rejection
    const badDel = await handleWorkerRequest(
      makeReq('/api/admin/payments/deliverables', {
        method: 'POST',
        token: 'super',
        body: { datasetId: 'ds_kitchen', fileName: 'leak.mp4', storageObjectKey: 'datasets/CLIENT_PROJECT/leak.mp4' },
      }),
      BASE_ENV,
      deps
    );
    expect(badDel.status).toBe(400);
  });
});
