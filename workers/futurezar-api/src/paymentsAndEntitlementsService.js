/**
 * FutureZar — Stage 5: Orders, Verified Payments, Paid Entitlements & Secure Private B2 Downloads (Cloudflare Worker)
 *
 * Security & Financial Integrity Invariants:
 * 1. Orders are created strictly from immutable Accepted Stage 4 quotation snapshots
 *    (`client_quotation_versions/{quotationId}_v{versionNumber}`). Client-supplied amounts,
 *    currencies, discounts, or taxes are NEVER trusted.
 * 2. Duplicate orders and duplicate entitlements are blocked via atomic Firestore preconditions.
 * 3. Paid dataset entitlements activate ONLY after authoritative server-side payment verification
 *    (cryptographically verified webhook or server-to-server provider status lookup confirming `Captured`
 *    with exact `amountMinor` and `currency` match). Browser callbacks alone NEVER grant access!
 * 4. Private Backblaze B2 deliverable delivery (`marketplace/deliverables/{datasetId}/{randomHex}.{ext}`):
 *    - Strictly isolated from `datasets/`, `marketplace/samples/`, and `careers/resumes/`.
 *    - Never accepts raw object keys from the frontend; resolves files strictly from server entitlements.
 *    - Issues short-lived signed B2 GET URLs (`TTL <= 180s`, Range-request resumable) and logs
 *      `eventType: 'AUTHORIZATION_ISSUED'` (`downloadCompletionVerified: false` — never fabricates completion).
 * 5. Refunded, Revoked, Suspended, Expired, PendingPayment, or Failed orders NEVER authorize downloads.
 */

import {
  generateB2PresignedUrl,
  verifyB2ObjectExists,
} from './b2Signer.js';
import { sanitizeField } from './emailTemplates.js';
import {
  checkEmailRateLimit,
  dispatchTransactionalEmail,
} from './emailService.js';
import {
  isAdminCaller,
  resolveApprovedClientAuthorization,
} from './marketplaceService.js';
import {
  PAYMENT_PROVIDER_EVALUATION,
  PAYMENT_STATES,
  createProviderOrder,
  fetchProviderPaymentStatus,
  getPaymentProviderConfig,
  initiateProviderRefund,
  parsePaymentWebhookEvent,
  verifyPaymentWebhookSignature,
} from './paymentAdapters.js';

export const ENTITLEMENT_STATES = ['PendingPayment', 'Active', 'Expired', 'Revoked', 'Refunded', 'Suspended'];
export const DELIVERABLE_DOWNLOAD_URL_TTL_SECONDS = 180; // <= 3 minutes
export const DEFAULT_ENTITLEMENT_DAYS = 30;
export const DEFAULT_MAX_DOWNLOADS = 5;

const ALLOWED_DELIVERABLE_EXTENSIONS = {
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  mp4: 'video/mp4',
  webm: 'video/webm',
  json: 'application/json',
  jsonl: 'application/x-ndjson',
  csv: 'text/csv',
  parquet: 'application/octet-stream',
  pdf: 'application/pdf',
};

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function randomHex(byteCount = 12) {
  const b = new Uint8Array(byteCount);
  crypto.getRandomValues(b);
  let out = '';
  for (let i = 0; i < b.length; i += 1) out += b[i].toString(16).padStart(2, '0');
  return out;
}

export function generatePaymentEntityId(prefix = 'pay') {
  return `${prefix}_${Date.now().toString(36)}_${randomHex(8)}`;
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(input || '')));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function formatMoneyLabel(currency, amountMajor) {
  return `${String(currency || 'USD').toUpperCase()} ${Number(amountMajor || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildSafeDeliverableObjectKey({ datasetId, extension }) {
  const cleanDs = String(datasetId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  const ext = String(extension || '').trim().toLowerCase();
  if (!cleanDs || !ALLOWED_DELIVERABLE_EXTENSIONS[ext]) {
    throw new Error('Invalid datasetId or unsupported deliverable file extension.');
  }
  return `marketplace/deliverables/${cleanDs}/${randomHex(16)}.${ext}`;
}

export async function loadPaymentSystemSettings(firestore) {
  const defaults = {
    enabled: true,
    activeProvider: '',
    mode: 'sandbox',
    defaultAccessDurationDays: DEFAULT_ENTITLEMENT_DAYS,
    defaultMaxDownloads: DEFAULT_MAX_DOWNLOADS,
    updatedAt: '',
  };
  if (!firestore) return defaults;
  try {
    const doc = await firestore.getDoc('system_config', 'payment_settings');
    if (!doc) return defaults;
    return {
      enabled: doc.enabled !== false,
      activeProvider: String(doc.activeProvider || '').trim().toLowerCase(),
      mode: doc.mode === 'live' ? 'live' : 'sandbox',
      defaultAccessDurationDays: clampInt(doc.defaultAccessDurationDays, 1, 3650, DEFAULT_ENTITLEMENT_DAYS),
      defaultMaxDownloads: clampInt(doc.defaultMaxDownloads, 1, 1000, DEFAULT_MAX_DOWNLOADS),
      updatedAt: String(doc.updatedAt || ''),
    };
  } catch {
    return defaults;
  }
}

async function writePaymentAuditLog(
  firestore,
  { action, actorUid, actorEmail = '', actorRole = '', targetType, targetId, clientUid = '', orderRef = '', summary = '', metadata = {}, nowIso }
) {
  try {
    const safeMeta = {};
    for (const [k, v] of Object.entries(metadata || {})) {
      if (/(url|secret|token|signature|password|key|salt)/i.test(k)) continue;
      safeMeta[k] = v;
    }
    const logId = generatePaymentEntityId('pal');
    await firestore.setDoc('payment_audit_logs', logId, {
      action: String(action || 'EVENT'),
      actorUid: String(actorUid || 'system'),
      actorEmail: String(actorEmail || ''),
      actorRole: String(actorRole || ''),
      targetType: String(targetType || 'payment'),
      targetId: String(targetId || ''),
      clientUid: String(clientUid || ''),
      orderRef: String(orderRef || ''),
      summary: sanitizeField(summary || action, 280),
      metadata: safeMeta,
      createdAtIso: nowIso,
    });
  } catch {
    // Non-blocking audit logging
  }
}

function sanitizeClientOrder(o) {
  return {
    id: o.id || o.orderId,
    orderId: o.orderId || o.id,
    orderRef: o.orderRef || '',
    clientUid: o.clientUid,
    organization: o.organization || '',
    quotationId: o.quotationId || '',
    quotationRef: o.quotationRef || '',
    quotationVersionNumber: Number(o.quotationVersionNumber || 1),
    inquiryId: o.inquiryId || '',
    title: o.title || '',
    currency: o.currency || 'USD',
    subtotal: Number(o.subtotal || 0),
    discountAmount: Number(o.discountAmount || 0),
    taxLabel: o.taxLabel || '',
    taxRatePercent: Number(o.taxRatePercent || 0),
    taxAmount: Number(o.taxAmount || 0),
    amountMajor: Number(o.amountMajor || 0),
    amountMinor: Number(o.amountMinor || 0),
    datasetIds: Array.isArray(o.datasetIds) ? o.datasetIds : [],
    paymentStatus: o.paymentStatus || 'Created',
    entitlementStatus: o.entitlementStatus || 'PendingPayment',
    provider: o.provider || '',
    providerOrderId: o.providerOrderId || '',
    paidAtIso: o.paidAtIso || '',
    createdAtIso: o.createdAtIso || '',
    updatedAtIso: o.updatedAtIso || '',
  };
}

function sanitizeClientEntitlement(ent, now = new Date()) {
  const expMs = ent.expiresAtIso ? Date.parse(ent.expiresAtIso) : NaN;
  const expired = ent.status === 'Active' && Number.isFinite(expMs) && now.getTime() > expMs;
  const files = Array.isArray(ent.deliverableFiles)
    ? ent.deliverableFiles.map((f) => ({
        fileId: f.fileId,
        fileName: f.fileName,
        partLabel: f.partLabel || '',
        extension: f.extension || '',
        fileSizeBytes: Number(f.fileSizeBytes || 0),
        checksumSha256: f.checksumSha256 || '',
      }))
    : [];
  return {
    id: ent.id || ent.entitlementId,
    entitlementId: ent.entitlementId || ent.id,
    orderId: ent.orderId,
    orderRef: ent.orderRef || '',
    quotationId: ent.quotationId || '',
    quotationVersionNumber: Number(ent.quotationVersionNumber || 1),
    datasetId: ent.datasetId || '',
    datasetTitle: ent.datasetTitle || '',
    status: expired ? 'Expired' : ent.status,
    isExpired: expired,
    accessStartIso: ent.accessStartIso || '',
    expiresAtIso: ent.expiresAtIso || '',
    maxDownloads: Number(ent.maxDownloads || DEFAULT_MAX_DOWNLOADS),
    downloadsUsed: Number(ent.downloadsUsed || 0),
    downloadsRemaining: Math.max(0, Number(ent.maxDownloads || DEFAULT_MAX_DOWNLOADS) - Number(ent.downloadsUsed || 0)),
    deliverableFiles: files,
    revocationReason: ent.revocationReason || '',
    createdAtIso: ent.createdAtIso || '',
    updatedAtIso: ent.updatedAtIso || '',
  };
}

/**
 * Idempotently activates paid dataset entitlements ONLY after server-verified `Captured` payment.
 * Supports single or multiple datasets under one order. Never grants duplicate entitlements.
 */
async function activateEntitlementsForCapturedOrder({
  firestore,
  order,
  paymentRef,
  settings,
  env,
  fetchImpl,
  sleepImpl,
  now,
}) {
  const nowIso = now.toISOString();
  const durationDays = clampInt(order.accessDurationDays || settings.defaultAccessDurationDays, 1, 3650, DEFAULT_ENTITLEMENT_DAYS);
  const maxDownloads = clampInt(order.maxDownloads || settings.defaultMaxDownloads, 1, 1000, DEFAULT_MAX_DOWNLOADS);
  const expiresAtIso = new Date(now.getTime() + durationDays * 86400 * 1000).toISOString();

  const datasetIds = Array.isArray(order.datasetIds) && order.datasetIds.length > 0 ? order.datasetIds : [order.primaryDatasetId || `scope_${order.orderId}`];
  const allDeliverables = await firestore.listDocs('marketplace_deliverables', { pageSize: 200 }).catch(() => []);
  const allDatasets = await firestore.listDocs('marketplace_datasets', { pageSize: 200 }).catch(() => []);

  const createdEntitlements = [];
  for (const dsId of datasetIds) {
    const entId = `ent_${order.orderId}_${String(dsId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}`;
    const existingEnt = await firestore.getDoc('dataset_entitlements', entId).catch(() => null);
    if (existingEnt) {
      createdEntitlements.push(existingEnt);
      continue;
    }

    const dsDoc = allDatasets.find((d) => d && d.id === dsId);
    const matchingFiles = allDeliverables
      .filter(
        (del) =>
          del &&
          del.status === 'Active' &&
          del.datasetId === dsId &&
          String(del.storageObjectKey || '').startsWith('marketplace/deliverables/') &&
          !String(del.storageObjectKey || '').includes('..')
      )
      .map((del) => ({
        fileId: del.id,
        fileName: del.fileName || `dataset.${del.extension || 'zip'}`,
        partLabel: del.partLabel || '',
        extension: del.extension || 'zip',
        contentType: del.contentType || 'application/octet-stream',
        fileSizeBytes: Number(del.fileSizeBytes || 0),
        checksumSha256: del.checksumSha256 || '',
        storageBucket: del.storageBucket || '',
        storageObjectKey: del.storageObjectKey,
      }));

    const entDoc = {
      entitlementId: entId,
      clientUid: order.clientUid,
      organization: order.organization || '',
      orderId: order.orderId,
      orderRef: order.orderRef,
      quotationId: order.quotationId,
      quotationVersionNumber: order.quotationVersionNumber,
      paymentRef,
      datasetId: dsId,
      datasetTitle: dsDoc?.title || order.title || 'Licensed Dataset Scope',
      status: 'Active',
      accessStartIso: nowIso,
      expiresAtIso,
      maxDownloads,
      downloadsUsed: 0,
      deliverableFiles: matchingFiles,
      revocationReason: '',
      auditHistory: [
        { action: 'ACTIVATED_BY_VERIFIED_PAYMENT', paymentRef, actorRole: 'system', timestampIso: nowIso },
      ],
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    try {
      await firestore.commitWrites([{ type: 'create', collection: 'dataset_entitlements', docId: entId, data: entDoc }]);
      createdEntitlements.push({ id: entId, ...entDoc });
    } catch (err) {
      if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
        const raced = await firestore.getDoc('dataset_entitlements', entId).catch(() => null);
        if (raced) createdEntitlements.push(raced);
      } else {
        throw err;
      }
    }
  }

  // Update order & quotation payment flags idempotently
  await firestore
    .commitWrites([
      {
        type: 'patch',
        collection: 'client_orders',
        docId: order.orderId,
        data: {
          paymentStatus: 'Captured',
          entitlementStatus: 'Active',
          latestPaymentRef: paymentRef,
          paidAtIso: order.paidAtIso || nowIso,
          updatedAtIso: nowIso,
        },
      },
    ])
    .catch(() => {});

  // Decoupled Stage 2 emails: payment_successful + dataset_access_activated
  if (order.clientEmail) {
    await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl,
      sleepImpl,
      now,
      templateKey: 'payment_successful',
      to: order.clientEmail,
      language: 'en',
      senderAlias: 'finance',
      variables: {
        contactPerson: order.contactPerson || 'Client',
        orderRef: order.orderRef,
        paymentRef,
        totalLabel: formatMoneyLabel(order.currency, order.amountMajor),
      },
      idempotencyKey: `pay_ok:${order.orderId}:${paymentRef}`,
      workflowRef: order.orderRef,
      actorUid: 'system_payments',
      actorRole: 'system',
    }).catch(() => {});

    await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl,
      sleepImpl,
      now,
      templateKey: 'dataset_access_activated',
      to: order.clientEmail,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        contactPerson: order.contactPerson || 'Client',
        orderRef: order.orderRef,
        datasetTitle: createdEntitlements.map((e) => e.datasetTitle).join(', ') || order.title,
        expiresAtLabel: expiresAtIso.slice(0, 10),
      },
      idempotencyKey: `ent_act:${order.orderId}`,
      workflowRef: order.orderRef,
      actorUid: 'system_payments',
      actorRole: 'system',
    }).catch(() => {});
  }

  return createdEntitlements;
}

/**
 * Transitions all entitlements tied to a refunded order to `Refunded` immediately so downloads are blocked.
 */
async function deactivateEntitlementsForRefund({ firestore, orderId, reason, actorRole = 'system', nowIso }) {
  const allEnts = await firestore.listDocs('dataset_entitlements', { pageSize: 500 }).catch(() => []);
  const linked = allEnts.filter((e) => e && e.orderId === orderId && e.status !== 'Refunded');
  for (const ent of linked) {
    await firestore
      .setDoc('dataset_entitlements', ent.id, {
        ...ent,
        status: 'Refunded',
        revocationReason: reason || 'Order refunded.',
        auditHistory: [
          ...(Array.isArray(ent.auditHistory) ? ent.auditHistory : []),
          { action: 'REFUNDED_DEACTIVATED', reason, actorRole, timestampIso: nowIso },
        ],
        updatedAtIso: nowIso,
      })
      .catch(() => {});
  }
  return linked.length;
}

/**
 * Handles PUBLIC Payment Provider Webhook (`POST /api/payments/webhook/:provider`).
 * Authenticated strictly via cryptographic provider signature verification + replay window + deduplication.
 */
export async function handlePaymentWebhookRequest({
  provider,
  request,
  env,
  firestore,
  deps = {},
  now,
  jsonResponse,
}) {
  if (!firestore.configured && !deps.firestore) {
    return jsonResponse({ ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Firestore not configured.' }, 503, request, env);
  }

  const rawBody = await request.text();
  if (rawBody.length > 64 * 1024) {
    return jsonResponse({ ok: false, status: 'PAYLOAD_TOO_LARGE', message: 'Webhook body exceeds 64 KB limit.' }, 413, request, env);
  }

  const settings = await loadPaymentSystemSettings(firestore);
  const cfg = getPaymentProviderConfig(env, settings);

  const sigCheck = await verifyPaymentWebhookSignature({
    provider,
    headers: request.headers,
    rawBody,
    cfg,
    now,
  });
  if (!sigCheck.valid) {
    return jsonResponse({ ok: false, status: sigCheck.code, message: sigCheck.message }, sigCheck.httpStatus, request, env);
  }

  let parsedBody;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, status: 'INVALID_JSON', message: 'Webhook payload must be valid JSON.' }, 400, request, env);
  }

  const event = parsePaymentWebhookEvent({ provider, parsedBody });
  if (!event.providerOrderId && !event.providerPaymentId) {
    return jsonResponse({ ok: false, status: 'INVALID_WEBHOOK_PAYLOAD', message: 'Missing order/payment identifier in webhook.' }, 400, request, env);
  }

  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const dedupId = `pwh_${(await sha256Hex(`${provider}|${event.eventId}|${event.internalStatus}`)).slice(0, 32)}`;

  // Atomic webhook deduplication (prevents replay & duplicate entitlement grants)
  try {
    await firestore.commitWrites([
      {
        type: 'create',
        collection: 'payment_webhook_events',
        docId: dedupId,
        data: {
          dedupId,
          provider,
          eventId: event.eventId,
          eventType: event.eventType,
          providerOrderId: event.providerOrderId,
          providerPaymentId: event.providerPaymentId,
          internalStatus: event.internalStatus,
          signatureVerified: true,
          receivedAtIso: nowIso,
        },
      },
    ]);
  } catch (err) {
    if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
      return jsonResponse({ ok: true, deduplicated: true, dedupId }, 200, request, env);
    }
    throw err;
  }

  // Locate authoritative FutureZar order
  const allOrders = await firestore.listDocs('client_orders', { pageSize: 500 });
  const order = allOrders.find(
    (o) =>
      o &&
      ((event.providerOrderId && (o.providerOrderId === event.providerOrderId || o.orderRef === event.providerOrderId)) ||
        (event.providerPaymentId && o.latestProviderPaymentId === event.providerPaymentId))
  );
  if (!order) {
    await writePaymentAuditLog(firestore, {
      action: 'WEBHOOK_ORDER_NOT_FOUND',
      actorUid: 'payment_webhook',
      actorRole: 'webhook',
      targetType: 'payment_webhook',
      targetId: dedupId,
      summary: `Webhook for unknown providerOrderId ${event.providerOrderId}`,
      nowIso,
    });
    return jsonResponse({ ok: true, processed: false, reason: 'ORDER_NOT_FOUND' }, 200, request, env);
  }

  // Critical integrity check on Captured events: amountMinor & currency MUST match authoritative order!
  if (event.internalStatus === 'Captured') {
    const amountMismatch = event.amountMinor > 0 && event.amountMinor !== Number(order.amountMinor);
    const currencyMismatch = event.currency && event.currency !== String(order.currency || '').toUpperCase();
    if (amountMismatch || currencyMismatch) {
      const recId = generatePaymentEntityId('rec');
      await firestore.setDoc('payment_reconciliation_records', recId, {
        reconciliationId: recId,
        orderId: order.orderId,
        orderRef: order.orderRef,
        provider,
        providerPaymentId: event.providerPaymentId,
        expectedAmountMinor: order.amountMinor,
        observedAmountMinor: event.amountMinor,
        expectedCurrency: order.currency,
        observedCurrency: event.currency,
        discrepancyType: amountMismatch ? 'AMOUNT_MISMATCH' : 'CURRENCY_MISMATCH',
        status: 'NEEDS_REVIEW',
        createdAtIso: nowIso,
      });
      return jsonResponse(
        { ok: false, status: 'PAYMENT_AMOUNT_OR_CURRENCY_MISMATCH', reconciliationId: recId },
        409,
        request,
        env
      );
    }
  }

  // Persist immutable payment attempt record
  const paymentRef = event.providerPaymentId || generatePaymentEntityId('pmt');
  const paymentDocId = `pmt_${(await sha256Hex(`${order.orderId}:${paymentRef}`)).slice(0, 24)}`;
  await firestore.setDoc('client_payments', paymentDocId, {
    paymentId: paymentDocId,
    paymentRef,
    orderId: order.orderId,
    orderRef: order.orderRef,
    clientUid: order.clientUid,
    organization: order.organization || '',
    provider,
    providerOrderId: event.providerOrderId || order.providerOrderId || '',
    providerPaymentId: event.providerPaymentId || '',
    providerRefundId: event.providerRefundId || '',
    amountMinor: event.amountMinor || order.amountMinor,
    amountMajor: (event.amountMinor || order.amountMinor) / 100,
    currency: event.currency || order.currency,
    status: event.internalStatus,
    failureReason: event.failureReason || '',
    verifiedBy: 'webhook_hmac',
    updatedAtIso: nowIso,
    createdAtIso: nowIso,
  });

  if (event.internalStatus === 'Captured') {
    const ents = await activateEntitlementsForCapturedOrder({
      firestore,
      order: { ...order, latestProviderPaymentId: event.providerPaymentId },
      paymentRef,
      settings,
      env,
      fetchImpl,
      sleepImpl: deps.sleepImpl,
      now,
    });
    return jsonResponse(
      { ok: true, processed: true, status: 'Captured', orderId: order.orderId, entitlementsActivated: ents.length },
      200,
      request,
      env
    );
  }

  if (['Refunded', 'PartiallyRefunded'].includes(event.internalStatus)) {
    const nextOrderState = event.internalStatus === 'PartiallyRefunded' ? 'PartiallyRefunded' : 'Refunded';
    await firestore.setDoc('client_orders', order.orderId, {
      ...order,
      paymentStatus: nextOrderState,
      entitlementStatus: nextOrderState === 'Refunded' ? 'Refunded' : order.entitlementStatus,
      updatedAtIso: nowIso,
    });
    if (nextOrderState === 'Refunded') {
      await deactivateEntitlementsForRefund({
        firestore,
        orderId: order.orderId,
        reason: 'Payment refunded via provider webhook.',
        actorRole: 'webhook',
        nowIso,
      });
    }
    if (order.clientEmail) {
      await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'refund_completed',
        to: order.clientEmail,
        language: 'en',
        senderAlias: 'finance',
        variables: {
          contactPerson: order.contactPerson || 'Client',
          orderRef: order.orderRef,
          refundRef: event.providerRefundId || paymentRef,
          refundAmountLabel: formatMoneyLabel(event.currency || order.currency, (event.amountMinor || order.amountMinor) / 100),
        },
        idempotencyKey: `ref_done:${order.orderId}:${event.providerRefundId || dedupId}`,
        workflowRef: order.orderRef,
        actorUid: 'payment_webhook',
        actorRole: 'system',
      }).catch(() => {});
    }
    return jsonResponse({ ok: true, processed: true, status: nextOrderState, orderId: order.orderId }, 200, request, env);
  }

  // Failed / Cancelled / Expired / Pending / Authorized / RefundPending
  await firestore.setDoc('client_orders', order.orderId, {
    ...order,
    paymentStatus: event.internalStatus,
    latestProviderPaymentId: event.providerPaymentId || order.latestProviderPaymentId || '',
    updatedAtIso: nowIso,
  });

  if (event.internalStatus === 'Failed' && order.clientEmail) {
    await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'payment_failed',
      to: order.clientEmail,
      language: 'en',
      senderAlias: 'finance',
      variables: {
        contactPerson: order.contactPerson || 'Client',
        orderRef: order.orderRef,
        totalLabel: formatMoneyLabel(order.currency, order.amountMajor),
        failureReason: event.failureReason || 'Payment failed at gateway.',
      },
      idempotencyKey: `pay_fail:${dedupId}`,
      workflowRef: order.orderRef,
      actorUid: 'payment_webhook',
      actorRole: 'system',
    }).catch(() => {});
  }

  return jsonResponse({ ok: true, processed: true, status: event.internalStatus, orderId: order.orderId }, 200, request, env);
}

/**
 * Handles authenticated CLIENT & ADMIN routes for Stage 5:
 * - `/api/payments/*`
 * - `/api/entitlements/*`
 * - `/api/admin/payments/*`
 */
export async function handleStage5PaymentsAndEntitlementsRoutes({
  method,
  pathname,
  url,
  request,
  env,
  caller,
  firestore,
  b2Cfg,
  deps = {},
  now,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  const isClientPaymentRoute = pathname.startsWith('/api/payments') || pathname.startsWith('/api/entitlements');
  const isAdminPaymentRoute = pathname.startsWith('/api/admin/payments');
  if (!isClientPaymentRoute && !isAdminPaymentRoute) return null;

  if (!firestore.configured && !deps.firestore) {
    return jsonResponse({ ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Firebase service account is not configured.' }, 503, request, env);
  }

  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const checkB2Exists = deps.verifyB2ObjectExists || verifyB2ObjectExists;
  const settings = await loadPaymentSystemSettings(firestore);
  const payCfg = getPaymentProviderConfig(env, settings);

  // ==========================================================================
  // A. APPROVED CORPORATE CLIENT ROUTES (`/api/payments/*`, `/api/entitlements/*`)
  // ==========================================================================
  if (isClientPaymentRoute) {
    const clientAuth = await resolveApprovedClientAuthorization(caller, firestore);
    if (!clientAuth.authorized) {
      return jsonResponse({ ok: false, status: clientAuth.status, message: clientAuth.message }, 403, request, env);
    }

    // 1. POST /api/payments/orders — Create Order strictly from Accepted Immutable Quotation Snapshot
    if (method === 'POST' && pathname === '/api/payments/orders') {
      let body;
      try {
        body = await parseBoundedJsonBody(request, 16 * 1024);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }

      const quotationId = sanitizeField(body.quotationId || '', 80);
      if (!quotationId) {
        return jsonResponse({ ok: false, status: 'INVALID_QUOTATION_ID', message: 'quotationId is required.' }, 400, request, env);
      }

      const quotation = await firestore.getDoc('client_quotations', quotationId);
      if (!quotation) {
        return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
      }
      if (quotation.clientUid !== caller.uid) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN_QUOTATION', message: 'You cannot create an order for another client’s quotation.' }, 403, request, env);
      }
      if (quotation.status !== 'Accepted' || !quotation.clientDecision || quotation.clientDecision.action !== 'Accepted') {
        return jsonResponse({ ok: false, status: 'QUOTATION_NOT_ACCEPTED', message: 'Only formally accepted quotations can proceed to order creation.' }, 409, request, env);
      }

      const acceptedVersion = Number(quotation.clientDecision.versionNumber || quotation.versionNumber || 1);
      const snapshot = await firestore.getDoc('client_quotation_versions', `${quotationId}_v${acceptedVersion}`);
      if (!snapshot) {
        return jsonResponse({ ok: false, status: 'QUOTATION_SNAPSHOT_MISSING', message: 'Immutable accepted quotation snapshot not found.' }, 409, request, env);
      }

      // Reject client tampering with amount or currency explicitly!
      const authoritativeAmountMinor = Math.round(Number(snapshot.grandTotal || 0) * 100);
      const authoritativeCurrency = String(snapshot.currency || 'USD').toUpperCase();
      if (authoritativeAmountMinor <= 0) {
        return jsonResponse({ ok: false, status: 'INVALID_PAYABLE_AMOUNT', message: 'Quotation total must be greater than zero.' }, 400, request, env);
      }
      if (body.expectedAmountMinor !== undefined && Number(body.expectedAmountMinor) !== authoritativeAmountMinor) {
        return jsonResponse({ ok: false, status: 'AMOUNT_TAMPERING_DETECTED', message: 'Order amount is strictly derived from the accepted quotation snapshot.' }, 400, request, env);
      }
      if (body.expectedCurrency !== undefined && String(body.expectedCurrency).toUpperCase() !== authoritativeCurrency) {
        return jsonResponse({ ok: false, status: 'CURRENCY_TAMPERING_DETECTED', message: 'Order currency is strictly derived from the accepted quotation snapshot.' }, 400, request, env);
      }

      // Prevent duplicate orders for the same accepted (quotationId, versionNumber)
      const orderLockId = `ordlock_${quotationId}_v${acceptedVersion}`;
      const existingLock = await firestore.getDoc('payment_audit_logs', orderLockId).catch(() => null);
      if (existingLock?.targetId) {
        const existingOrder = await firestore.getDoc('client_orders', existingLock.targetId).catch(() => null);
        if (existingOrder && !['Cancelled', 'Expired'].includes(existingOrder.paymentStatus)) {
          return jsonResponse(
            {
              ok: false,
              status: 'DUPLICATE_ORDER',
              order: sanitizeClientOrder(existingOrder),
              message: 'An active order already exists for this accepted quotation version.',
            },
            409,
            request,
            env
          );
        }
      }

      // Resolve linked datasetIds from inquiry/quotation (supports single or multi-dataset scope)
      let datasetIds = Array.isArray(quotation.datasetIds) ? [...quotation.datasetIds] : [];
      if (datasetIds.length === 0 && quotation.inquiryId) {
        const inq = await firestore.getDoc('client_inquiries', quotation.inquiryId).catch(() => null);
        if (inq?.datasetId) datasetIds = [inq.datasetId];
      }

      const orderId = generatePaymentEntityId('ord');
      const orderRef = `FZ-ORD-${now.getTime().toString(36).toUpperCase().slice(-6)}-${randomHex(2).toUpperCase()}`;

      const orderDoc = {
        orderId,
        orderRef,
        clientUid: caller.uid,
        clientEmail: clientAuth.profile.businessEmail || caller.email || '',
        clientPhone: clientAuth.profile.mobile || '',
        organization: quotation.organization || clientAuth.profile.companyName || '',
        contactPerson: quotation.contactPerson || clientAuth.profile.contactPerson || '',
        quotationId,
        quotationRef: snapshot.quotationRef || quotation.quotationRef,
        quotationVersionNumber: acceptedVersion,
        quotationSnapshotId: `${quotationId}_v${acceptedVersion}`,
        inquiryId: quotation.inquiryId || '',
        title: snapshot.title || quotation.title || 'Dataset Order',
        currency: authoritativeCurrency,
        subtotal: Number(snapshot.subtotal || 0),
        discountAmount: Number(snapshot.discountAmount || 0),
        taxLabel: snapshot.taxLabel || '',
        taxRatePercent: Number(snapshot.taxRatePercent || 0),
        taxAmount: Number(snapshot.taxAmount || 0),
        amountMajor: Number(snapshot.grandTotal || 0),
        amountMinor: authoritativeAmountMinor,
        datasetIds,
        accessDurationDays: settings.defaultAccessDurationDays,
        maxDownloads: settings.defaultMaxDownloads,
        paymentStatus: 'Created',
        entitlementStatus: 'PendingPayment',
        provider: '',
        providerOrderId: '',
        latestProviderPaymentId: '',
        paidAtIso: '',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };

      try {
        await firestore.commitWrites([
          {
            type: 'create',
            collection: 'payment_audit_logs',
            docId: orderLockId,
            data: {
              action: 'ORDER_DUPLICATE_LOCK',
              actorUid: caller.uid,
              actorEmail: caller.email,
              actorRole: 'corporate',
              targetType: 'client_order',
              targetId: orderId,
              clientUid: caller.uid,
              orderRef,
              summary: `Order lock for ${quotation.quotationRef} v${acceptedVersion}`,
              createdAtIso: nowIso,
            },
          },
          { type: 'create', collection: 'client_orders', docId: orderId, data: orderDoc },
        ]);
      } catch (err) {
        if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
          return jsonResponse({ ok: false, status: 'DUPLICATE_ORDER', message: 'An order already exists for this accepted quotation.' }, 409, request, env);
        }
        throw err;
      }

      // Decoupled order_created email
      if (orderDoc.clientEmail) {
        await dispatchTransactionalEmail({
          env,
          firestore,
          fetchImpl,
          sleepImpl: deps.sleepImpl,
          now,
          templateKey: 'order_created',
          to: orderDoc.clientEmail,
          language: 'en',
          senderAlias: 'no-reply',
          variables: {
            contactPerson: orderDoc.contactPerson || 'Client',
            orderRef,
            quotationRef: `${orderDoc.quotationRef} v${acceptedVersion}`,
            totalLabel: formatMoneyLabel(authoritativeCurrency, orderDoc.amountMajor),
          },
          idempotencyKey: `ord_created:${orderId}`,
          workflowRef: orderRef,
          actorUid: caller.uid,
          actorRole: 'corporate',
        }).catch(() => {});
      }

      return jsonResponse({ ok: true, order: sanitizeClientOrder(orderDoc) }, 201, request, env);
    }

    // 2. GET /api/payments/orders — Client's Own Orders (Paginated)
    if (method === 'GET' && pathname === '/api/payments/orders') {
      const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
      const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 15);
      const all = await firestore.listDocs('client_orders', { pageSize: 500 });
      const own = all
        .filter((o) => o && o.clientUid === caller.uid)
        .map(sanitizeClientOrder)
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      const total = own.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return jsonResponse(
        { ok: true, orders: own.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages }, gatewayConfigured: payCfg.configured },
        200,
        request,
        env
      );
    }

    // 3. GET /api/payments/history — Client's Own Payment Attempts (Paginated)
    if (method === 'GET' && pathname === '/api/payments/history') {
      const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
      const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 15);
      const all = await firestore.listDocs('client_payments', { pageSize: 500 });
      const own = all
        .filter((p) => p && p.clientUid === caller.uid)
        .map((p) => ({
          id: p.id,
          paymentRef: p.paymentRef,
          orderId: p.orderId,
          orderRef: p.orderRef,
          provider: p.provider,
          amountMajor: Number(p.amountMajor || 0),
          currency: p.currency,
          status: p.status,
          failureReason: p.failureReason || '',
          createdAtIso: p.createdAtIso || '',
        }))
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      const total = own.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return jsonResponse(
        { ok: true, payments: own.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages } },
        200,
        request,
        env
      );
    }

    // 4. POST /api/payments/orders/:orderId/initiate — Create Provider Checkout Order (Server Amounts Only)
    const initMatch = method === 'POST' ? pathname.match(/^\/api\/payments\/orders\/([a-zA-Z0-9_-]{3,80})\/initiate$/) : null;
    if (initMatch) {
      const orderId = initMatch[1];
      const order = await firestore.getDoc('client_orders', orderId);
      if (!order) return jsonResponse({ ok: false, status: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404, request, env);
      if (order.clientUid !== caller.uid) return jsonResponse({ ok: false, status: 'FORBIDDEN_ORDER', message: 'Order access denied.' }, 403, request, env);
      if (order.paymentStatus === 'Captured') return jsonResponse({ ok: false, status: 'ALREADY_PAID', message: 'Order is already paid.' }, 409, request, env);
      if (['Cancelled', 'Refunded', 'Expired'].includes(order.paymentStatus)) {
        return jsonResponse({ ok: false, status: 'ORDER_CLOSED', message: `Order status "${order.paymentStatus}" cannot initiate payment.` }, 409, request, env);
      }
      if (!payCfg.configured || !payCfg.adminEnabled) {
        return jsonResponse(
          {
            ok: false,
            status: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
            message: 'Online payment gateway is not configured yet. No charge was attempted.',
            missingSecrets: payCfg.missingSecrets,
          },
          503,
          request,
          env
        );
      }

      const providerRes = await createProviderOrder({ cfg: payCfg, order, fetchImpl });
      const paymentId = generatePaymentEntityId('pmt');
      await firestore.commitWrites([
        {
          type: 'patch',
          collection: 'client_orders',
          docId: orderId,
          data: {
            provider: providerRes.provider,
            providerOrderId: providerRes.providerOrderId,
            paymentStatus: 'Pending',
            updatedAtIso: nowIso,
          },
        },
        {
          type: 'create',
          collection: 'client_payments',
          docId: paymentId,
          data: {
            paymentId,
            paymentRef: providerRes.providerOrderId,
            orderId,
            orderRef: order.orderRef,
            clientUid: caller.uid,
            organization: order.organization || '',
            provider: providerRes.provider,
            providerOrderId: providerRes.providerOrderId,
            amountMinor: order.amountMinor,
            amountMajor: order.amountMajor,
            currency: order.currency,
            status: 'Pending',
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          },
        },
      ]);

      return jsonResponse(
        { ok: true, orderId, paymentId, status: 'Pending', checkout: providerRes.publicCheckoutParams },
        200,
        request,
        env
      );
    }

    // 5. POST /api/payments/orders/:orderId/verify — Server-to-Server Verification (NEVER trusts browser success flag!)
    const verifyMatch = method === 'POST' ? pathname.match(/^\/api\/payments\/orders\/([a-zA-Z0-9_-]{3,80})\/verify$/) : null;
    if (verifyMatch) {
      const orderId = verifyMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const order = await firestore.getDoc('client_orders', orderId);
      if (!order) return jsonResponse({ ok: false, status: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404, request, env);
      if (order.clientUid !== caller.uid) return jsonResponse({ ok: false, status: 'FORBIDDEN_ORDER', message: 'Order access denied.' }, 403, request, env);
      if (order.paymentStatus === 'Captured') {
        return jsonResponse({ ok: true, verified: true, status: 'Captured', order: sanitizeClientOrder(order) }, 200, request, env);
      }
      if (!payCfg.configured) {
        return jsonResponse({ ok: false, verified: false, status: 'PAYMENT_GATEWAY_NOT_CONFIGURED', message: 'Payment gateway is not configured.' }, 503, request, env);
      }
      if (!order.providerOrderId) {
        return jsonResponse({ ok: false, verified: false, status: 'PAYMENT_NOT_INITIATED', message: 'Payment has not been initiated on the server.' }, 409, request, env);
      }

      const providerStatus = await fetchProviderPaymentStatus({
        cfg: payCfg,
        providerOrderId: order.providerOrderId,
        providerPaymentId: sanitizeField(body.providerPaymentId || '', 120),
        fetchImpl,
      });

      if (providerStatus.internalStatus !== 'Captured') {
        await firestore.setDoc('client_orders', orderId, { ...order, paymentStatus: providerStatus.internalStatus, updatedAtIso: nowIso });
        return jsonResponse(
          {
            ok: false,
            verified: false,
            status: providerStatus.internalStatus,
            message: `Provider reports payment status "${providerStatus.internalStatus}". Dataset access remains locked until payment is Captured.`,
          },
          200,
          request,
          env
        );
      }

      // Strict amount & currency integrity verification against authoritative server order
      if (providerStatus.amountMinor !== Number(order.amountMinor) || (providerStatus.currency && providerStatus.currency !== order.currency)) {
        return jsonResponse(
          { ok: false, verified: false, status: 'PAYMENT_AMOUNT_MISMATCH', message: 'Verified payment amount/currency does not match order total.' },
          409,
          request,
          env
        );
      }

      const ents = await activateEntitlementsForCapturedOrder({
        firestore,
        order,
        paymentRef: providerStatus.providerPaymentId || order.providerOrderId,
        settings,
        env,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
      });

      const freshOrder = await firestore.getDoc('client_orders', orderId);
      return jsonResponse(
        { ok: true, verified: true, status: 'Captured', order: sanitizeClientOrder(freshOrder), entitlementsActivated: ents.length },
        200,
        request,
        env
      );
    }

    // 6. POST /api/payments/orders/:orderId/refund-request — Client Submits Refund Request (Admin Processes)
    const refReqMatch = method === 'POST' ? pathname.match(/^\/api\/payments\/orders\/([a-zA-Z0-9_-]{3,80})\/refund-request$/) : null;
    if (refReqMatch) {
      const orderId = refReqMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const order = await firestore.getDoc('client_orders', orderId);
      if (!order) return jsonResponse({ ok: false, status: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404, request, env);
      if (order.clientUid !== caller.uid) return jsonResponse({ ok: false, status: 'FORBIDDEN_ORDER', message: 'Order access denied.' }, 403, request, env);
      if (order.paymentStatus !== 'Captured') {
        return jsonResponse({ ok: false, status: 'ORDER_NOT_REFUNDABLE', message: 'Refund requests apply only to captured paid orders.' }, 409, request, env);
      }
      const reason = sanitizeField(body.reason || '', 600);
      if (reason.length < 10) {
        return jsonResponse({ ok: false, status: 'INVALID_REASON', message: 'Please describe your refund request (at least 10 characters).' }, 400, request, env);
      }

      const refundId = generatePaymentEntityId('ref');
      const refundRef = `FZ-REF-${now.getTime().toString(36).toUpperCase().slice(-6)}`;
      const doc = {
        refundId,
        refundRef,
        orderId,
        orderRef: order.orderRef,
        clientUid: caller.uid,
        organization: order.organization || '',
        requestedAmountMinor: order.amountMinor,
        currency: order.currency,
        reason,
        status: 'Requested',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await firestore.setDoc('refund_requests', refundId, doc);
      return jsonResponse({ ok: true, refundRequest: { id: refundId, ...doc } }, 201, request, env);
    }

    // 7. GET /api/payments/refunds — Client's Own Refund Requests
    if (method === 'GET' && pathname === '/api/payments/refunds') {
      const all = await firestore.listDocs('refund_requests', { pageSize: 200 });
      const own = all
        .filter((r) => r && r.clientUid === caller.uid)
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, refunds: own }, 200, request, env);
    }

    // 8. GET /api/entitlements — Client's Own Paid Dataset Entitlements
    if (method === 'GET' && pathname === '/api/entitlements') {
      const all = await firestore.listDocs('dataset_entitlements', { pageSize: 200 });
      const own = all
        .filter((e) => e && e.clientUid === caller.uid)
        .map((e) => sanitizeClientEntitlement(e, now))
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, entitlements: own }, 200, request, env);
    }

    // 9. GET /api/entitlements/download-history — Client's Own Download Authorization History
    if (method === 'GET' && pathname === '/api/entitlements/download-history') {
      const all = await firestore.listDocs('dataset_download_logs', { pageSize: 300 });
      const own = all
        .filter((l) => l && l.clientUid === caller.uid)
        .map((l) => ({
          id: l.id,
          entitlementId: l.entitlementId,
          orderRef: l.orderRef,
          datasetTitle: l.datasetTitle,
          fileName: l.fileName,
          eventType: l.eventType,
          downloadCompletionVerified: Boolean(l.downloadCompletionVerified),
          issuedAtIso: l.createdAtIso,
        }))
        .sort((a, b) => String(b.issuedAtIso || '').localeCompare(String(a.issuedAtIso || '')));
      return jsonResponse({ ok: true, logs: own }, 200, request, env);
    }

    // 10. POST /api/entitlements/:entitlementId/download-url — Authorized Short-Lived Private B2 Download (<=180s)
    const dlMatch = method === 'POST' ? pathname.match(/^\/api\/entitlements\/([a-zA-Z0-9_-]{3,100})\/download-url$/) : null;
    if (dlMatch) {
      const entitlementId = dlMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }

      if (!b2Cfg?.configured) {
        return jsonResponse({ ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Private Backblaze B2 storage is not configured.' }, 503, request, env);
      }

      // Explicitly reject raw object keys supplied by frontend!
      if (body.objectKey || body.storageObjectKey) {
        return jsonResponse({ ok: false, status: 'RAW_OBJECT_KEY_FORBIDDEN', message: 'Raw storage object keys cannot be supplied by client requests.' }, 400, request, env);
      }

      const ent = await firestore.getDoc('dataset_entitlements', entitlementId);
      if (!ent) return jsonResponse({ ok: false, status: 'ENTITLEMENT_NOT_FOUND', message: 'Dataset entitlement not found.' }, 404, request, env);
      if (ent.clientUid !== caller.uid) {
        return jsonResponse({ ok: false, status: 'FORBIDDEN_ENTITLEMENT', message: 'You do not own this dataset entitlement.' }, 403, request, env);
      }
      if (ent.status !== 'Active') {
        return jsonResponse({ ok: false, status: 'ENTITLEMENT_NOT_ACTIVE', message: `Entitlement status "${ent.status}" is not authorized for download.` }, 403, request, env);
      }

      const expMs = ent.expiresAtIso ? Date.parse(ent.expiresAtIso) : NaN;
      if (Number.isFinite(expMs) && now.getTime() > expMs) {
        await firestore.setDoc('dataset_entitlements', entitlementId, { ...ent, status: 'Expired', updatedAtIso: nowIso }).catch(() => {});
        return jsonResponse({ ok: false, status: 'ENTITLEMENT_EXPIRED', message: 'This dataset download entitlement has expired.' }, 403, request, env);
      }

      // Cross-verify linked order is strictly Captured (blocks refunded/unpaid/failed orders!)
      const order = await firestore.getDoc('client_orders', ent.orderId);
      if (!order || order.clientUid !== caller.uid || order.paymentStatus !== 'Captured') {
        return jsonResponse({ ok: false, status: 'ORDER_NOT_PAID', message: 'Verified paid order required before issuing download authorization.' }, 403, request, env);
      }

      const maxDownloads = Number(ent.maxDownloads || DEFAULT_MAX_DOWNLOADS);
      const downloadsUsed = Number(ent.downloadsUsed || 0);
      if (downloadsUsed >= maxDownloads) {
        return jsonResponse({ ok: false, status: 'DOWNLOAD_LIMIT_REACHED', message: `Download authorization limit (${maxDownloads}) reached.` }, 403, request, env);
      }

      const files = Array.isArray(ent.deliverableFiles) ? ent.deliverableFiles : [];
      const requestedFileId = sanitizeField(body.fileId || '', 80);
      const file = requestedFileId ? files.find((f) => f.fileId === requestedFileId) : files[0];
      if (!file) {
        return jsonResponse({ ok: false, status: 'DELIVERABLE_FILE_NOT_FOUND', message: 'No authorized deliverable file found for this entitlement.' }, 404, request, env);
      }

      const objectKey = String(file.storageObjectKey || '').trim();
      if (!objectKey.startsWith('marketplace/deliverables/') || objectKey.includes('..')) {
        return jsonResponse({ ok: false, status: 'INVALID_DELIVERABLE_KEY', message: 'Deliverable object key failed private storage isolation check.' }, 400, request, env);
      }

      const rate = await checkEmailRateLimit({
        firestore,
        scopeKey: `ent_dl:${caller.uid}`,
        maxRequests: 30,
        windowSeconds: 900,
        now,
      });
      if (!rate.allowed) {
        return jsonResponse({ ok: false, status: 'RATE_LIMIT_EXCEEDED', message: 'Too many download requests. Wait a few minutes.' }, 429, request, env);
      }

      const safeName = String(file.fileName || 'futurezar_dataset.zip').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const signed = await signPresignedUrl({
        method: 'GET',
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: file.storageBucket || b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey,
        responseContentDisposition: `attachment; filename="${safeName}"`,
        expiresInSeconds: DELIVERABLE_DOWNLOAD_URL_TTL_SECONDS,
        now,
      });

      const logId = generatePaymentEntityId('ddl');
      try {
        await firestore.commitWrites([
          {
            type: 'patch',
            collection: 'dataset_entitlements',
            docId: entitlementId,
            data: { downloadsUsed: downloadsUsed + 1, updatedAtIso: nowIso },
            ...(ent._updateTime ? { updateTime: ent._updateTime } : {}),
          },
          {
            type: 'create',
            collection: 'dataset_download_logs',
            docId: logId,
            data: {
              logId,
              entitlementId,
              orderId: ent.orderId,
              orderRef: ent.orderRef || '',
              clientUid: caller.uid,
              actorEmail: caller.email || '',
              datasetId: ent.datasetId || '',
              datasetTitle: ent.datasetTitle || '',
              fileId: file.fileId,
              fileName: safeName,
              eventType: 'AUTHORIZATION_ISSUED',
              downloadCompletionVerified: false, // Honest: B2 presigned GET issuance != verified completion
              expiresInSeconds: signed.expiresInSeconds,
              createdAtIso: nowIso,
            },
          },
        ]);
      } catch (err) {
        if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
          return jsonResponse({ ok: false, status: 'CONCURRENT_DOWNLOAD_CONFLICT', message: 'Concurrent download authorization detected. Please retry.' }, 409, request, env);
        }
        throw err;
      }

      return jsonResponse(
        {
          ok: true,
          eventType: 'AUTHORIZATION_ISSUED',
          downloadCompletionVerified: false,
          url: signed.url,
          fileName: safeName,
          fileSizeBytes: Number(file.fileSizeBytes || 0),
          checksumSha256: file.checksumSha256 || '',
          supportsRangeResumable: true,
          expiresInSeconds: signed.expiresInSeconds,
          expiresAtIso: signed.expiresAtIso,
          downloadsRemaining: Math.max(0, maxDownloads - (downloadsUsed + 1)),
        },
        200,
        request,
        env
      );
    }
  }

  // ==========================================================================
  // B. SUPER ADMIN / ADMIN FINANCIAL & ENTITLEMENT ROUTES (`/api/admin/payments/*`)
  // ==========================================================================
  if (isAdminPaymentRoute) {
    if (!isAdminCaller(caller)) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin privileges required.' }, 403, request, env);
    }

    // 1. GET /api/admin/payments/health
    if (method === 'GET' && pathname === '/api/admin/payments/health') {
      return jsonResponse(
        {
          ok: true,
          configured: payCfg.configured,
          webhookConfigured: payCfg.webhookConfigured,
          activeProvider: payCfg.provider,
          mode: payCfg.mode,
          missingSecrets: payCfg.missingSecrets,
          settings,
          providerEvaluation: PAYMENT_PROVIDER_EVALUATION,
          paymentStates: PAYMENT_STATES,
          entitlementStates: ENTITLEMENT_STATES,
        },
        200,
        request,
        env
      );
    }

    // 2. GET /api/admin/payments/orders
    if (method === 'GET' && pathname === '/api/admin/payments/orders') {
      const statusFilter = String(url.searchParams.get('status') || '').trim();
      const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
      const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);
      const all = await firestore.listDocs('client_orders', { pageSize: 500 });
      const filtered = all
        .filter((o) => !statusFilter || statusFilter === 'All' || o.paymentStatus === statusFilter)
        .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return jsonResponse(
        { ok: true, orders: filtered.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages } },
        200,
        request,
        env
      );
    }

    // 3. GET /api/admin/payments/transactions
    if (method === 'GET' && pathname === '/api/admin/payments/transactions') {
      const all = await firestore.listDocs('client_payments', { pageSize: 500 });
      all.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, payments: all.slice(0, 100) }, 200, request, env);
    }

    // 4. GET /api/admin/payments/refunds & POST /api/admin/payments/refunds/:refundId/process
    if (method === 'GET' && pathname === '/api/admin/payments/refunds') {
      const all = await firestore.listDocs('refund_requests', { pageSize: 200 });
      all.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, refunds: all }, 200, request, env);
    }

    const refProcMatch = method === 'POST' ? pathname.match(/^\/api\/admin\/payments\/refunds\/([a-zA-Z0-9_-]{3,80})\/process$/) : null;
    if (refProcMatch) {
      const refundId = refProcMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const action = String(body.action || '').trim().toLowerCase();
      const refundDoc = await firestore.getDoc('refund_requests', refundId);
      if (!refundDoc) return jsonResponse({ ok: false, status: 'REFUND_NOT_FOUND', message: 'Refund request not found.' }, 404, request, env);
      if (refundDoc.status !== 'Requested') return jsonResponse({ ok: false, status: 'REFUND_ALREADY_PROCESSED', message: 'Refund request already processed.' }, 409, request, env);

      if (action === 'reject') {
        const note = sanitizeField(body.adminNote || 'Rejected by Admin.', 400);
        await firestore.setDoc('refund_requests', refundId, { ...refundDoc, status: 'Rejected', adminNote: note, processedByUid: caller.uid, updatedAtIso: nowIso });
        return jsonResponse({ ok: true, status: 'Rejected' }, 200, request, env);
      }

      if (action !== 'approve') {
        return jsonResponse({ ok: false, status: 'INVALID_ACTION', message: 'Action must be approve or reject.' }, 400, request, env);
      }
      if (!payCfg.configured) {
        return jsonResponse({ ok: false, status: 'PAYMENT_GATEWAY_NOT_CONFIGURED', message: 'Payment gateway secrets are required to initiate provider refunds.' }, 503, request, env);
      }

      const order = await firestore.getDoc('client_orders', refundDoc.orderId);
      if (!order) return jsonResponse({ ok: false, status: 'ORDER_NOT_FOUND', message: 'Order not found.' }, 404, request, env);

      const amountMinor = clampInt(body.amountMinor || refundDoc.requestedAmountMinor, 1, order.amountMinor, order.amountMinor);
      const provRefund = await initiateProviderRefund({
        cfg: payCfg,
        providerOrderId: order.providerOrderId,
        providerPaymentId: order.latestProviderPaymentId || order.latestPaymentRef || '',
        amountMinor,
        refundRef: refundDoc.refundRef,
        reason: refundDoc.reason,
        fetchImpl,
      });

      const isPartial = amountMinor < order.amountMinor;
      const nextOrderState = provRefund.status === 'Refunded' ? (isPartial ? 'PartiallyRefunded' : 'Refunded') : 'RefundPending';

      await firestore.setDoc('refund_requests', refundId, {
        ...refundDoc,
        status: provRefund.status,
        providerRefundId: provRefund.providerRefundId,
        approvedAmountMinor: amountMinor,
        processedByUid: caller.uid,
        updatedAtIso: nowIso,
      });
      await firestore.setDoc('client_orders', order.orderId, {
        ...order,
        paymentStatus: nextOrderState,
        entitlementStatus: nextOrderState === 'Refunded' ? 'Refunded' : order.entitlementStatus,
        updatedAtIso: nowIso,
      });

      if (!isPartial) {
        await deactivateEntitlementsForRefund({
          firestore,
          orderId: order.orderId,
          reason: `Refund ${refundDoc.refundRef} processed by Super Admin.`,
          actorRole: caller.role,
          nowIso,
        });
      }

      await writePaymentAuditLog(firestore, {
        action: 'ADMIN_REFUND_PROCESSED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: caller.role,
        targetType: 'refund_request',
        targetId: refundId,
        clientUid: order.clientUid,
        orderRef: order.orderRef,
        summary: `Processed refund ${refundDoc.refundRef} (${nextOrderState})`,
        nowIso,
      });

      if (order.clientEmail) {
        await dispatchTransactionalEmail({
          env,
          firestore,
          fetchImpl,
          sleepImpl: deps.sleepImpl,
          now,
          templateKey: provRefund.status === 'Refunded' ? 'refund_completed' : 'refund_initiated',
          to: order.clientEmail,
          language: 'en',
          senderAlias: 'finance',
          variables: {
            contactPerson: order.contactPerson || 'Client',
            orderRef: order.orderRef,
            refundRef: refundDoc.refundRef,
            refundAmountLabel: formatMoneyLabel(order.currency, amountMinor / 100),
          },
          idempotencyKey: `ref_admin:${refundId}:${provRefund.status}`,
          workflowRef: refundDoc.refundRef,
          actorUid: caller.uid,
          actorRole: caller.role,
        }).catch(() => {});
      }

      return jsonResponse({ ok: true, status: provRefund.status, providerRefundId: provRefund.providerRefundId }, 200, request, env);
    }

    // 5. GET /api/admin/payments/entitlements & PATCH /api/admin/payments/entitlements/:id
    if (method === 'GET' && pathname === '/api/admin/payments/entitlements') {
      const all = await firestore.listDocs('dataset_entitlements', { pageSize: 300 });
      all.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, entitlements: all }, 200, request, env);
    }

    const entPatchMatch = method === 'PATCH' ? pathname.match(/^\/api\/admin\/payments\/entitlements\/([a-zA-Z0-9_-]{3,100})$/) : null;
    if (entPatchMatch) {
      const entId = entPatchMatch[1];
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const existing = await firestore.getDoc('dataset_entitlements', entId);
      if (!existing) return jsonResponse({ ok: false, status: 'ENTITLEMENT_NOT_FOUND', message: 'Entitlement not found.' }, 404, request, env);
      const nextStatus = body.status ? sanitizeField(body.status, 32) : existing.status;
      if (!ENTITLEMENT_STATES.includes(nextStatus)) {
        return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: `Allowed states: ${ENTITLEMENT_STATES.join(', ')}.` }, 400, request, env);
      }
      const reason = sanitizeField(body.reason || '', 400);
      const updated = {
        ...existing,
        status: nextStatus,
        expiresAtIso: body.expiresAtIso ? sanitizeField(body.expiresAtIso, 64) : existing.expiresAtIso,
        maxDownloads: body.maxDownloads !== undefined ? clampInt(body.maxDownloads, 1, 1000, existing.maxDownloads) : existing.maxDownloads,
        revocationReason: ['Revoked', 'Suspended'].includes(nextStatus) ? reason || existing.revocationReason : existing.revocationReason,
        auditHistory: [
          ...(Array.isArray(existing.auditHistory) ? existing.auditHistory : []),
          { action: `ADMIN_STATUS_${nextStatus.toUpperCase()}`, reason, actorUid: caller.uid, actorRole: caller.role, timestampIso: nowIso },
        ],
        updatedAtIso: nowIso,
      };
      delete updated.id;
      delete updated._updateTime;
      await firestore.setDoc('dataset_entitlements', entId, updated);
      await writePaymentAuditLog(firestore, {
        action: `ENTITLEMENT_${nextStatus.toUpperCase()}`,
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorRole: caller.role,
        targetType: 'dataset_entitlement',
        targetId: entId,
        clientUid: existing.clientUid,
        orderRef: existing.orderRef || '',
        summary: `Updated entitlement ${entId} -> ${nextStatus}`,
        nowIso,
      });

      if (['Revoked', 'Suspended'].includes(nextStatus)) {
        const ord = await firestore.getDoc('client_orders', existing.orderId).catch(() => null);
        if (ord?.clientEmail) {
          await dispatchTransactionalEmail({
            env,
            firestore,
            fetchImpl,
            sleepImpl: deps.sleepImpl,
            now,
            templateKey: 'dataset_access_revoked',
            to: ord.clientEmail,
            language: 'en',
            senderAlias: 'no-reply',
            variables: {
              contactPerson: ord.contactPerson || 'Client',
              datasetTitle: existing.datasetTitle,
              reason: reason || `Access changed to ${nextStatus} by FutureZar Administration.`,
            },
            idempotencyKey: `ent_rev:${entId}:${nowIso.slice(0, 16)}`,
            workflowRef: existing.orderRef || entId,
            actorUid: caller.uid,
            actorRole: caller.role,
          }).catch(() => {});
        }
      }

      return jsonResponse({ ok: true, entitlement: { id: entId, ...updated } }, 200, request, env);
    }

    // 6. GET /api/admin/payments/download-logs & /api/admin/payments/audit-logs
    if (method === 'GET' && pathname === '/api/admin/payments/download-logs') {
      const all = await firestore.listDocs('dataset_download_logs', { pageSize: 300 });
      all.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, logs: all.slice(0, 100) }, 200, request, env);
    }

    if (method === 'GET' && pathname === '/api/admin/payments/audit-logs') {
      const all = await firestore.listDocs('payment_audit_logs', { pageSize: 200 });
      all.sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));
      return jsonResponse({ ok: true, logs: all.slice(0, 100) }, 200, request, env);
    }

    // 7. POST /api/admin/payments/reconcile — Reconcile Pending/Unsettled Orders Against Provider
    if (method === 'POST' && pathname === '/api/admin/payments/reconcile') {
      if (!payCfg.configured) {
        return jsonResponse({ ok: false, status: 'PAYMENT_GATEWAY_NOT_CONFIGURED', message: 'Payment gateway secrets required for reconciliation.' }, 503, request, env);
      }
      const orders = await firestore.listDocs('client_orders', { pageSize: 200 });
      const pending = orders.filter((o) => o && ['Pending', 'Authorized'].includes(o.paymentStatus) && o.providerOrderId);
      let reconciled = 0;
      let discrepancies = 0;

      for (const o of pending.slice(0, 25)) {
        try {
          const st = await fetchProviderPaymentStatus({ cfg: payCfg, providerOrderId: o.providerOrderId, fetchImpl });
          const recId = generatePaymentEntityId('rec');
          const matched = st.internalStatus === 'Captured' && st.amountMinor === Number(o.amountMinor);
          await firestore.setDoc('payment_reconciliation_records', recId, {
            reconciliationId: recId,
            orderId: o.orderId,
            orderRef: o.orderRef,
            provider: payCfg.provider,
            providerStatus: st.internalStatus,
            expectedAmountMinor: o.amountMinor,
            observedAmountMinor: st.amountMinor,
            status: matched ? 'MATCHED_CAPTURED' : st.internalStatus === 'Captured' ? 'DISCREPANCY' : 'STILL_PENDING',
            actorUid: caller.uid,
            createdAtIso: nowIso,
          });
          if (matched) {
            await activateEntitlementsForCapturedOrder({
              firestore,
              order: o,
              paymentRef: st.providerPaymentId || o.providerOrderId,
              settings,
              env,
              fetchImpl,
              sleepImpl: deps.sleepImpl,
              now,
            });
            reconciled += 1;
          } else if (st.internalStatus === 'Captured') {
            discrepancies += 1;
          }
        } catch {
          discrepancies += 1;
        }
      }
      return jsonResponse({ ok: true, scanned: pending.length, reconciled, discrepancies }, 200, request, env);
    }

    // 8. Admin Deliverable Files Registry (`marketplace/deliverables/{datasetId}/...`)
    if (method === 'GET' && pathname === '/api/admin/payments/deliverables') {
      const all = await firestore.listDocs('marketplace_deliverables', { pageSize: 200 });
      return jsonResponse({ ok: true, deliverables: all }, 200, request, env);
    }

    if (method === 'POST' && pathname === '/api/admin/payments/deliverables/presign') {
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      if (!b2Cfg?.configured) {
        return jsonResponse({ ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 not configured.' }, 503, request, env);
      }
      const datasetId = sanitizeField(body.datasetId || '', 80);
      const fileName = sanitizeField(body.fileName || '', 160);
      const extMatch = fileName.toLowerCase().match(/\.([a-z0-9]+)$/);
      const ext = extMatch ? extMatch[1] : '';
      const contentType = ALLOWED_DELIVERABLE_EXTENSIONS[ext];
      if (!datasetId || !contentType) {
        return jsonResponse({ ok: false, status: 'INVALID_DELIVERABLE', message: 'datasetId and supported deliverable file format required.' }, 400, request, env);
      }
      const objectKey = buildSafeDeliverableObjectKey({ datasetId, extension: ext });
      const signed = await signPresignedUrl({
        method: 'PUT',
        endpoint: b2Cfg.endpoint,
        region: b2Cfg.region,
        bucket: b2Cfg.bucket,
        keyId: b2Cfg.keyId,
        applicationKey: b2Cfg.applicationKey,
        objectKey,
        contentType,
        expiresInSeconds: 900,
        now,
      });
      return jsonResponse({ ok: true, objectKey, extension: ext, contentType, uploadUrl: signed.url, requiredHeaders: signed.requiredHeaders }, 200, request, env);
    }

    if (method === 'POST' && pathname === '/api/admin/payments/deliverables') {
      let body;
      try {
        body = await parseBoundedJsonBody(request);
      } catch (err) {
        return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
      }
      const datasetId = sanitizeField(body.datasetId || '', 80);
      const fileName = sanitizeField(body.fileName || '', 160);
      const objectKey = sanitizeField(body.storageObjectKey || '', 260);
      if (!datasetId || !fileName || !objectKey.startsWith(`marketplace/deliverables/${datasetId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}/`) || objectKey.includes('..')) {
        return jsonResponse({ ok: false, status: 'INVALID_DELIVERABLE_KEY', message: 'Deliverable objectKey must be under marketplace/deliverables/{datasetId}/.' }, 400, request, env);
      }
      let sizeBytes = Number(body.fileSizeBytes || 0);
      if (b2Cfg?.configured) {
        const head = await checkB2Exists({
          endpoint: b2Cfg.endpoint,
          region: b2Cfg.region,
          bucket: b2Cfg.bucket,
          keyId: b2Cfg.keyId,
          applicationKey: b2Cfg.applicationKey,
          objectKey,
          fetchImpl,
          now,
        });
        if (!head?.exists) {
          return jsonResponse({ ok: false, status: 'DELIVERABLE_NOT_IN_B2', message: 'Deliverable file not found in Backblaze B2.' }, 400, request, env);
        }
        sizeBytes = head.sizeBytes || sizeBytes;
      }
      const delId = generatePaymentEntityId('del');
      const doc = {
        datasetId,
        fileName,
        partLabel: sanitizeField(body.partLabel || '', 80),
        extension: sanitizeField(body.extension || objectKey.split('.').pop(), 16).toLowerCase(),
        contentType: sanitizeField(body.contentType || 'application/octet-stream', 80),
        fileSizeBytes: sizeBytes,
        checksumSha256: sanitizeField(body.checksumSha256 || '', 128),
        storageProvider: 'backblaze_b2',
        storageBucket: b2Cfg?.bucket || '',
        storageObjectKey: objectKey,
        status: 'Active',
        createdByUid: caller.uid,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await firestore.setDoc('marketplace_deliverables', delId, doc);
      return jsonResponse({ ok: true, deliverable: { id: delId, ...doc } }, 201, request, env);
    }
  }

  return jsonResponse({ ok: false, status: 'NOT_FOUND', message: `Unsupported Stage 5 route: ${method} ${pathname}` }, 404, request, env);
}
