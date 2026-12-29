/**
 * FutureZar — Stage 5 Provider-Agnostic Payment Gateway Adapter (Cloudflare Worker)
 *
 * Pure Web Crypto & Fetch API implementation (100% Firebase Spark & Cloudflare Workers compatible):
 * - Supported Providers: Razorpay (`razorpay`), Cashfree (`cashfree`), PayU (`payu`), Custom HTTPS (`custom_http`).
 * - ZERO hardcoded credentials; fails closed (`PAYMENT_GATEWAY_NOT_CONFIGURED`) until owner configures
 *   Worker secrets via `wrangler secret put`.
 * - Performs real cryptographic webhook signature verification and replay tolerance checks per provider.
 * - Normalizes provider-native statuses into FutureZar's canonical 10-state payment state machine.
 */

export const SUPPORTED_PAYMENT_PROVIDERS = ['razorpay', 'cashfree', 'payu', 'custom_http'];

export const PAYMENT_STATES = [
  'Created',
  'Pending',
  'Authorized',
  'Captured',
  'Failed',
  'Cancelled',
  'RefundPending',
  'PartiallyRefunded',
  'Refunded',
  'Expired',
];

export const PAYMENT_PROVIDER_EVALUATION = {
  razorpay: {
    id: 'razorpay',
    name: 'Razorpay',
    authMethod: 'HTTP Basic (Key ID : Key Secret)',
    webhookSignatureHeader: 'X-Razorpay-Signature',
    webhookVerification: 'HMAC-SHA256 hex over raw JSON body using Webhook Secret',
    supportedMethods: ['UPI', 'Cards (Visa/Mastercard/RuPay)', 'NetBanking', 'Wallets', 'EMI', 'International Cards (if enabled)'],
    refundSupport: 'Full & Partial Refunds via POST /v1/payments/{id}/refund',
    sandboxAvailable: true,
    settlementNotes: 'T+2 standard domestic settlement; Settlements & Fetch Payments APIs support automated reconciliation.',
  },
  cashfree: {
    id: 'cashfree',
    name: 'Cashfree Payments',
    authMethod: 'Headers x-client-id + x-client-secret + x-api-version',
    webhookSignatureHeader: 'x-webhook-signature + x-webhook-timestamp',
    webhookVerification: 'Base64 HMAC-SHA256 over `${timestamp}${rawBody}` with 5-minute replay tolerance',
    supportedMethods: ['UPI', 'Cards', 'NetBanking', 'Wallets', 'Bank Transfer / NEFT / RTGS'],
    refundSupport: 'Full & Partial Refunds via POST /pg/orders/{order_id}/refunds',
    sandboxAvailable: true,
    settlementNotes: 'Supports instant/T+1 settlements and order-level reconciliation APIs.',
  },
  payu: {
    id: 'payu',
    name: 'PayU India',
    authMethod: 'Merchant Key + Merchant Salt (SHA-512 request/response hashing)',
    webhookSignatureHeader: 'SHA-512 reverse hash in payload (or X-PayU-Signature HMAC)',
    webhookVerification: 'SHA-512 reverse hash verification using Merchant Salt',
    supportedMethods: ['UPI', 'Cards', 'NetBanking', 'Wallets', 'EMI'],
    refundSupport: 'Full & Partial Refunds via cancel_refund_transaction command API',
    sandboxAvailable: true,
    settlementNotes: 'Verify Payment (`verify_payment`) server API used for reconciliation.',
  },
  custom_http: {
    id: 'custom_http',
    name: 'Custom HTTPS Gateway Adapter',
    authMethod: 'Bearer API Key',
    webhookSignatureHeader: 'X-Payment-Signature (t=<unix_sec>,v1=<hex_hmac_sha256>)',
    webhookVerification: 'HMAC-SHA256 hex over `${t}.${rawBody}` with 5-minute replay tolerance',
    supportedMethods: ['Provider-defined'],
    refundSupport: 'Configurable HTTPS refund endpoint',
    sandboxAvailable: true,
    settlementNotes: 'Generic adapter for enterprise/international gateways without rewriting orders or entitlements.',
  },
};

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_WEBHOOK_TOLERANCE_SEC = 300; // 5 minutes

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function hmacSha256Bytes(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message || '')));
  return new Uint8Array(sig);
}

async function sha512Hex(message) {
  const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(String(message || '')));
  return bytesToHex(new Uint8Array(digest));
}

export function constantTimeEqual(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i += 1) diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  return diff === 0;
}

/**
 * Resolves payment gateway configuration strictly from Cloudflare Worker environment secrets
 * plus non-secret Admin operational settings. Never returns secrets to frontend responses.
 */
export function getPaymentProviderConfig(env = {}, adminSettings = null) {
  const envProvider = String(env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  const settingsProvider = String(adminSettings?.activeProvider || '').trim().toLowerCase();
  const provider = envProvider || settingsProvider || 'unconfigured';
  const mode = String(env.PAYMENT_GATEWAY_MODE || adminSettings?.mode || 'sandbox').trim().toLowerCase() === 'live' ? 'live' : 'sandbox';

  const keyId = String(env.PAYMENT_GATEWAY_KEY_ID || '').trim();
  const keySecret = String(env.PAYMENT_GATEWAY_KEY_SECRET || '').trim();
  const webhookSecret = String(env.PAYMENT_WEBHOOK_SECRET || '').trim();
  const customBaseUrl = String(env.PAYMENT_GATEWAY_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const timeoutMs = clampInt(env.PAYMENT_API_TIMEOUT_MS, 2000, 25000, DEFAULT_TIMEOUT_MS);
  const webhookToleranceSeconds = clampInt(env.PAYMENT_WEBHOOK_TOLERANCE_SECONDS, 60, 900, DEFAULT_WEBHOOK_TOLERANCE_SEC);

  const missingSecrets = [];
  if (!SUPPORTED_PAYMENT_PROVIDERS.includes(provider)) {
    missingSecrets.push(`PAYMENT_PROVIDER (${SUPPORTED_PAYMENT_PROVIDERS.join(' | ')})`);
  }
  if (!keyId) missingSecrets.push('PAYMENT_GATEWAY_KEY_ID');
  if (!keySecret) missingSecrets.push('PAYMENT_GATEWAY_KEY_SECRET');
  if (!webhookSecret) missingSecrets.push('PAYMENT_WEBHOOK_SECRET');
  if (provider === 'custom_http' && !/^https:\/\/[a-z0-9.-]+/i.test(customBaseUrl)) {
    missingSecrets.push('PAYMENT_GATEWAY_API_BASE_URL (https://...)');
  }

  return {
    configured: missingSecrets.length === 0,
    webhookConfigured: Boolean(SUPPORTED_PAYMENT_PROVIDERS.includes(provider) && webhookSecret),
    provider: SUPPORTED_PAYMENT_PROVIDERS.includes(provider) ? provider : 'unconfigured',
    mode,
    keyId,
    keySecret,
    webhookSecret,
    customBaseUrl,
    timeoutMs,
    webhookToleranceSeconds,
    missingSecrets,
    adminEnabled: adminSettings ? adminSettings.enabled !== false : true,
  };
}

/**
 * Maps provider-specific raw statuses into FutureZar's canonical internal PAYMENT_STATES.
 */
export function mapProviderStatusToInternal(provider, rawStatus = '') {
  const p = String(provider || '').toLowerCase();
  const s = String(rawStatus || '').trim().toLowerCase();

  if (p === 'razorpay') {
    if (['captured', 'payment.captured', 'order.paid', 'paid'].includes(s)) return 'Captured';
    if (['authorized', 'payment.authorized'].includes(s)) return 'Authorized';
    if (['failed', 'payment.failed'].includes(s)) return 'Failed';
    if (['refund.created', 'refund.pending'].includes(s)) return 'RefundPending';
    if (['refund.processed', 'refunded'].includes(s)) return 'Refunded';
    if (['partially_refunded'].includes(s)) return 'PartiallyRefunded';
    if (['expired'].includes(s)) return 'Expired';
    if (['cancelled'].includes(s)) return 'Cancelled';
    if (['created'].includes(s)) return 'Created';
    return 'Pending';
  }

  if (p === 'cashfree') {
    if (['success', 'paid', 'payment_success_webhook'].includes(s)) return 'Captured';
    if (['failed', 'payment_failed_webhook'].includes(s)) return 'Failed';
    if (['user_dropped', 'cancelled', 'payment_user_dropped_webhook'].includes(s)) return 'Cancelled';
    if (['expired'].includes(s)) return 'Expired';
    if (['refund_initiated', 'pending_refund'].includes(s)) return 'RefundPending';
    if (['refund_processed', 'refund_status_webhook', 'refunded'].includes(s)) return 'Refunded';
    if (['active', 'pending'].includes(s)) return 'Pending';
    return 'Pending';
  }

  if (p === 'payu') {
    if (['success', 'captured'].includes(s)) return 'Captured';
    if (['failure', 'failed', 'bounced'].includes(s)) return 'Failed';
    if (['usercancelled', 'cancelled'].includes(s)) return 'Cancelled';
    if (['refunded'].includes(s)) return 'Refunded';
    if (['pending', 'in progress'].includes(s)) return 'Pending';
    return 'Pending';
  }

  // custom_http or direct canonical state
  const matched = PAYMENT_STATES.find((st) => st.toLowerCase() === s);
  if (matched) return matched;
  if (s === 'succeeded' || s === 'paid' || s === 'captured') return 'Captured';
  if (s === 'failed') return 'Failed';
  if (s === 'refunded') return 'Refunded';
  return 'Pending';
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, { ...init, ...(controller ? { signal: controller.signal } : {}) });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Creates a server-side payment order at the configured provider using trusted server amounts only.
 */
export async function createProviderOrder({ cfg, order, fetchImpl = fetch }) {
  if (!cfg.configured) {
    throw Object.assign(new Error('Payment gateway secrets are not configured on Cloudflare Worker.'), {
      code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
      httpStatus: 503,
    });
  }

  if (cfg.provider === 'razorpay') {
    const resp = await fetchWithTimeout(
      fetchImpl,
      'https://api.razorpay.com/v1/orders',
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: order.amountMinor,
          currency: order.currency,
          receipt: order.orderRef,
          notes: { orderId: order.orderId, quotationRef: order.quotationRef, clientUid: order.clientUid },
        }),
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.id) {
      throw Object.assign(new Error(data?.error?.description || `Razorpay order creation failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_ORDER_FAILED',
        httpStatus: 502,
      });
    }
    return {
      provider: 'razorpay',
      providerOrderId: String(data.id),
      publicCheckoutParams: {
        provider: 'razorpay',
        keyId: cfg.keyId, // Razorpay public key_id ONLY (never keySecret!)
        providerOrderId: String(data.id),
        amountMinor: order.amountMinor,
        currency: order.currency,
      },
    };
  }

  if (cfg.provider === 'cashfree') {
    const base = cfg.mode === 'live' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const resp = await fetchWithTimeout(
      fetchImpl,
      `${base}/orders`,
      {
        method: 'POST',
        headers: {
          'x-client-id': cfg.keyId,
          'x-client-secret': cfg.keySecret,
          'x-api-version': '2023-08-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          order_id: order.orderRef,
          order_amount: order.amountMajor,
          order_currency: order.currency,
          customer_details: {
            customer_id: order.clientUid,
            customer_email: order.clientEmail,
            customer_phone: order.clientPhone || '9999999999',
            customer_name: order.contactPerson || 'Client',
          },
        }),
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.cf_order_id) {
      throw Object.assign(new Error(data?.message || `Cashfree order creation failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_ORDER_FAILED',
        httpStatus: 502,
      });
    }
    return {
      provider: 'cashfree',
      providerOrderId: String(data.cf_order_id || data.order_id),
      publicCheckoutParams: {
        provider: 'cashfree',
        mode: cfg.mode,
        paymentSessionId: String(data.payment_session_id || ''),
        providerOrderId: String(data.order_id || order.orderRef),
      },
    };
  }

  if (cfg.provider === 'payu') {
    // PayU hosted checkout requires server-computed SHA-512 hash (never exposes Merchant Salt!)
    const txnid = order.orderRef;
    const amountStr = Number(order.amountMajor).toFixed(2);
    const productinfo = `FutureZar_${order.quotationRef}`;
    const firstname = String(order.contactPerson || 'Client').replace(/[^a-zA-Z0-9 ]/g, '').slice(0, 40) || 'Client';
    const email = order.clientEmail;
    const hashString = `${cfg.keyId}|${txnid}|${amountStr}|${productinfo}|${firstname}|${email}|||||||||||${cfg.keySecret}`;
    const hash = await sha512Hex(hashString);
    return {
      provider: 'payu',
      providerOrderId: txnid,
      publicCheckoutParams: {
        provider: 'payu',
        mode: cfg.mode,
        actionUrl: cfg.mode === 'live' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment',
        key: cfg.keyId,
        txnid,
        amount: amountStr,
        productinfo,
        firstname,
        email,
        hash,
      },
    };
  }

  // custom_http
  const resp = await fetchWithTimeout(
    fetchImpl,
    `${cfg.customBaseUrl}/orders`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.keySecret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderRef: order.orderRef,
        amountMinor: order.amountMinor,
        currency: order.currency,
        clientUid: order.clientUid,
      }),
    },
    cfg.timeoutMs
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.providerOrderId) {
    throw Object.assign(new Error(data?.message || `Custom gateway order creation failed (HTTP ${resp.status}).`), {
      code: 'PROVIDER_ORDER_FAILED',
      httpStatus: 502,
    });
  }
  return {
    provider: 'custom_http',
    providerOrderId: String(data.providerOrderId),
    publicCheckoutParams: {
      provider: 'custom_http',
      providerOrderId: String(data.providerOrderId),
      checkoutUrl: String(data.checkoutUrl || ''),
    },
  };
}

/**
 * Authoritative server-side payment status lookup against the configured provider API.
 * NEVER relies solely on browser callback parameters.
 */
export async function fetchProviderPaymentStatus({
  cfg,
  providerOrderId,
  providerPaymentId = '',
  fetchImpl = fetch,
}) {
  if (!cfg.configured) {
    throw Object.assign(new Error('Payment gateway secrets are not configured.'), {
      code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
      httpStatus: 503,
    });
  }

  if (cfg.provider === 'razorpay') {
    const endpoint = providerPaymentId
      ? `https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}`
      : `https://api.razorpay.com/v1/orders/${encodeURIComponent(providerOrderId)}`;
    const resp = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}` },
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw Object.assign(new Error(`Razorpay status lookup failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_VERIFY_FAILED',
        httpStatus: 502,
      });
    }
    return {
      provider: 'razorpay',
      providerOrderId: String(data.order_id || providerOrderId),
      providerPaymentId: String(data.id || providerPaymentId),
      internalStatus: mapProviderStatusToInternal('razorpay', data.status),
      amountMinor: Number(data.amount ?? data.amount_paid ?? 0),
      currency: String(data.currency || '').toUpperCase(),
      rawStatus: String(data.status || ''),
    };
  }

  if (cfg.provider === 'cashfree') {
    const base = cfg.mode === 'live' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const resp = await fetchWithTimeout(
      fetchImpl,
      `${base}/orders/${encodeURIComponent(providerOrderId)}`,
      {
        method: 'GET',
        headers: {
          'x-client-id': cfg.keyId,
          'x-client-secret': cfg.keySecret,
          'x-api-version': '2023-08-01',
        },
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw Object.assign(new Error(`Cashfree order status lookup failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_VERIFY_FAILED',
        httpStatus: 502,
      });
    }
    return {
      provider: 'cashfree',
      providerOrderId: String(data.order_id || providerOrderId),
      providerPaymentId: String(data.cf_order_id || providerPaymentId),
      internalStatus: mapProviderStatusToInternal('cashfree', data.order_status),
      amountMinor: Math.round(Number(data.order_amount || 0) * 100),
      currency: String(data.order_currency || '').toUpperCase(),
      rawStatus: String(data.order_status || ''),
    };
  }

  if (cfg.provider === 'payu') {
    const command = 'verify_payment';
    const hash = await sha512Hex(`${cfg.keyId}|${command}|${providerOrderId}|${cfg.keySecret}`);
    const endpoint = cfg.mode === 'live' ? 'https://info.payu.in/merchant/postservice?form=2' : 'https://test.payu.in/merchant/postservice?form=2';
    const resp = await fetchWithTimeout(
      fetchImpl,
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ key: cfg.keyId, command, var1: providerOrderId, hash }).toString(),
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    const txn = data?.transaction_details?.[providerOrderId] || {};
    if (!resp.ok || !txn.status) {
      throw Object.assign(new Error(`PayU verify_payment failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_VERIFY_FAILED',
        httpStatus: 502,
      });
    }
    return {
      provider: 'payu',
      providerOrderId,
      providerPaymentId: String(txn.mihpayid || providerPaymentId),
      internalStatus: mapProviderStatusToInternal('payu', txn.status),
      amountMinor: Math.round(Number(txn.amt || txn.transaction_amount || 0) * 100),
      currency: 'INR',
      rawStatus: String(txn.status),
    };
  }

  const resp = await fetchWithTimeout(
    fetchImpl,
    `${cfg.customBaseUrl}/orders/${encodeURIComponent(providerOrderId)}`,
    { method: 'GET', headers: { Authorization: `Bearer ${cfg.keySecret}` } },
    cfg.timeoutMs
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw Object.assign(new Error(`Custom gateway status lookup failed (HTTP ${resp.status}).`), {
      code: 'PROVIDER_VERIFY_FAILED',
      httpStatus: 502,
    });
  }
  return {
    provider: 'custom_http',
    providerOrderId: String(data.providerOrderId || providerOrderId),
    providerPaymentId: String(data.providerPaymentId || providerPaymentId),
    internalStatus: mapProviderStatusToInternal('custom_http', data.status),
    amountMinor: Number(data.amountMinor || 0),
    currency: String(data.currency || '').toUpperCase(),
    rawStatus: String(data.status || ''),
  };
}

/**
 * Initiates an authorized provider refund (Super Admin only).
 */
export async function initiateProviderRefund({
  cfg,
  providerOrderId,
  providerPaymentId,
  amountMinor,
  refundRef,
  reason = '',
  fetchImpl = fetch,
}) {
  if (!cfg.configured) {
    throw Object.assign(new Error('Payment gateway secrets are not configured.'), {
      code: 'PAYMENT_GATEWAY_NOT_CONFIGURED',
      httpStatus: 503,
    });
  }

  if (cfg.provider === 'razorpay') {
    const resp = await fetchWithTimeout(
      fetchImpl,
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(providerPaymentId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ amount: amountMinor, receipt: refundRef, notes: { reason } }),
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.id) {
      throw Object.assign(new Error(data?.error?.description || `Razorpay refund failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_REFUND_FAILED',
        httpStatus: 502,
      });
    }
    return { providerRefundId: String(data.id), status: data.status === 'processed' ? 'Refunded' : 'RefundPending' };
  }

  if (cfg.provider === 'cashfree') {
    const base = cfg.mode === 'live' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
    const resp = await fetchWithTimeout(
      fetchImpl,
      `${base}/orders/${encodeURIComponent(providerOrderId)}/refunds`,
      {
        method: 'POST',
        headers: {
          'x-client-id': cfg.keyId,
          'x-client-secret': cfg.keySecret,
          'x-api-version': '2023-08-01',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refund_amount: amountMinor / 100, refund_id: refundRef, refund_note: reason }),
      },
      cfg.timeoutMs
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw Object.assign(new Error(data?.message || `Cashfree refund failed (HTTP ${resp.status}).`), {
        code: 'PROVIDER_REFUND_FAILED',
        httpStatus: 502,
      });
    }
    return { providerRefundId: String(data.cf_refund_id || refundRef), status: data.refund_status === 'SUCCESS' ? 'Refunded' : 'RefundPending' };
  }

  // payu / custom_http
  const endpoint = cfg.provider === 'custom_http'
    ? `${cfg.customBaseUrl}/refunds`
    : cfg.mode === 'live'
      ? 'https://info.payu.in/merchant/postservice?form=2'
      : 'https://test.payu.in/merchant/postservice?form=2';
  const resp = await fetchWithTimeout(
    fetchImpl,
    endpoint,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.keySecret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerOrderId, providerPaymentId, amountMinor, refundRef, reason }),
    },
    cfg.timeoutMs
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw Object.assign(new Error(data?.message || `Refund API failed (HTTP ${resp.status}).`), {
      code: 'PROVIDER_REFUND_FAILED',
      httpStatus: 502,
    });
  }
  return { providerRefundId: String(data.providerRefundId || refundRef), status: data.status === 'Refunded' ? 'Refunded' : 'RefundPending' };
}

/**
 * Cryptographically verifies incoming payment provider webhook signatures & replay windows.
 * Fails closed (`503`) if webhook secret is unconfigured, `401` on invalid/expired signature.
 */
export async function verifyPaymentWebhookSignature({
  provider,
  headers,
  rawBody,
  cfg,
  now = new Date(),
}) {
  const p = String(provider || '').toLowerCase();
  if (!SUPPORTED_PAYMENT_PROVIDERS.includes(p)) {
    return { valid: false, httpStatus: 400, code: 'UNSUPPORTED_PROVIDER', message: `Unsupported payment provider "${p}".` };
  }
  if (!cfg.webhookSecret) {
    return { valid: false, httpStatus: 503, code: 'PAYMENT_WEBHOOK_SECRET_NOT_CONFIGURED', message: 'Payment webhook signing secret is not configured.' };
  }

  const getHeader = (name) => String(headers.get(name) || '').trim();
  const nowSec = Math.floor(now.getTime() / 1000);

  if (p === 'razorpay') {
    const sig = getHeader('X-Razorpay-Signature');
    if (!sig) return { valid: false, httpStatus: 401, code: 'MISSING_SIGNATURE', message: 'Missing X-Razorpay-Signature header.' };
    const expected = bytesToHex(await hmacSha256Bytes(cfg.webhookSecret, rawBody));
    if (!constantTimeEqual(sig.toLowerCase(), expected.toLowerCase())) {
      return { valid: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid Razorpay webhook signature.' };
    }
    return { valid: true };
  }

  if (p === 'cashfree') {
    const sig = getHeader('x-webhook-signature');
    const tsRaw = getHeader('x-webhook-timestamp');
    if (!sig || !tsRaw) {
      return { valid: false, httpStatus: 401, code: 'MISSING_SIGNATURE', message: 'Missing Cashfree webhook signature or timestamp.' };
    }
    const tsNum = Number(tsRaw);
    const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : tsNum;
    if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > cfg.webhookToleranceSeconds) {
      return { valid: false, httpStatus: 401, code: 'WEBHOOK_TIMESTAMP_EXPIRED', message: 'Cashfree webhook timestamp outside replay window.' };
    }
    const expected = bytesToBase64(await hmacSha256Bytes(cfg.webhookSecret, `${tsRaw}${rawBody}`));
    if (!constantTimeEqual(sig, expected)) {
      return { valid: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid Cashfree webhook signature.' };
    }
    return { valid: true };
  }

  if (p === 'payu') {
    const sig = getHeader('X-PayU-Signature');
    if (sig) {
      const expected = bytesToHex(await hmacSha256Bytes(cfg.webhookSecret, rawBody));
      if (!constantTimeEqual(sig.toLowerCase(), expected.toLowerCase())) {
        return { valid: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid PayU webhook signature.' };
      }
      return { valid: true };
    }
    return { valid: false, httpStatus: 401, code: 'MISSING_SIGNATURE', message: 'Missing X-PayU-Signature header.' };
  }

  // custom_http: `X-Payment-Signature: t=<sec>,v1=<hex>`
  const header = getHeader('X-Payment-Signature');
  if (!header) return { valid: false, httpStatus: 401, code: 'MISSING_SIGNATURE', message: 'Missing X-Payment-Signature header.' };
  let tStr = '';
  let v1 = '';
  for (const part of header.split(',')) {
    const [k, v] = part.split('=').map((x) => String(x || '').trim());
    if (k === 't') tStr = v;
    if (k === 'v1') v1 = v;
  }
  const tSec = Number(tStr);
  if (!tStr || !v1 || !Number.isFinite(tSec) || Math.abs(nowSec - tSec) > cfg.webhookToleranceSeconds) {
    return { valid: false, httpStatus: 401, code: 'WEBHOOK_TIMESTAMP_EXPIRED', message: 'Custom payment webhook signature malformed or expired.' };
  }
  const expected = bytesToHex(await hmacSha256Bytes(cfg.webhookSecret, `${tStr}.${rawBody}`));
  if (!constantTimeEqual(v1.toLowerCase(), expected.toLowerCase())) {
    return { valid: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid custom payment webhook signature.' };
  }
  return { valid: true };
}

/**
 * Normalizes provider-specific webhook JSON payloads into a consistent internal structure.
 */
export function parsePaymentWebhookEvent({ provider, parsedBody = {} }) {
  const p = String(provider || '').toLowerCase();

  if (p === 'razorpay') {
    const eventName = String(parsedBody.event || '');
    const payEntity = parsedBody?.payload?.payment?.entity || {};
    const refEntity = parsedBody?.payload?.refund?.entity || {};
    const ordEntity = parsedBody?.payload?.order?.entity || {};
    return {
      eventId: String(parsedBody.id || `${eventName}:${payEntity.id || refEntity.id || ordEntity.id}:${parsedBody.created_at || ''}`),
      eventType: eventName,
      providerOrderId: String(payEntity.order_id || ordEntity.id || ''),
      providerPaymentId: String(payEntity.id || refEntity.payment_id || ''),
      providerRefundId: String(refEntity.id || ''),
      internalStatus: mapProviderStatusToInternal('razorpay', eventName || payEntity.status),
      amountMinor: Number(refEntity.amount || payEntity.amount || ordEntity.amount || 0),
      currency: String(payEntity.currency || ordEntity.currency || '').toUpperCase(),
      failureReason: String(payEntity.error_description || payEntity.error_reason || ''),
      createdAtSec: Number(parsedBody.created_at || 0),
    };
  }

  if (p === 'cashfree') {
    const eventName = String(parsedBody.type || '');
    const data = parsedBody.data || {};
    const ord = data.order || {};
    const pay = data.payment || {};
    const ref = data.refund || {};
    return {
      eventId: String(parsedBody.event_id || `${eventName}:${pay.cf_payment_id || ref.cf_refund_id || ord.order_id}:${parsedBody.event_time || ''}`),
      eventType: eventName,
      providerOrderId: String(ord.order_id || ref.order_id || ''),
      providerPaymentId: String(pay.cf_payment_id || ''),
      providerRefundId: String(ref.cf_refund_id || ''),
      internalStatus: mapProviderStatusToInternal('cashfree', ref.refund_status || pay.payment_status || eventName),
      amountMinor: Math.round(Number(ref.refund_amount || pay.payment_amount || ord.order_amount || 0) * 100),
      currency: String(pay.payment_currency || ord.order_currency || '').toUpperCase(),
      failureReason: String(pay.payment_message || ''),
      createdAtSec: Number.isFinite(Date.parse(parsedBody.event_time)) ? Math.floor(Date.parse(parsedBody.event_time) / 1000) : 0,
    };
  }

  // payu / custom_http
  return {
    eventId: String(parsedBody.eventId || parsedBody.mihpayid || `${parsedBody.event || 'evt'}:${parsedBody.txnid || parsedBody.providerOrderId || ''}`),
    eventType: String(parsedBody.event || parsedBody.status || ''),
    providerOrderId: String(parsedBody.providerOrderId || parsedBody.txnid || ''),
    providerPaymentId: String(parsedBody.providerPaymentId || parsedBody.mihpayid || ''),
    providerRefundId: String(parsedBody.providerRefundId || ''),
    internalStatus: mapProviderStatusToInternal(p, parsedBody.status || parsedBody.event),
    amountMinor: parsedBody.amountMinor !== undefined
      ? Number(parsedBody.amountMinor)
      : Math.round(Number(parsedBody.amount || 0) * 100),
    currency: String(parsedBody.currency || 'INR').toUpperCase(),
    failureReason: String(parsedBody.failureReason || parsedBody.error_Message || ''),
    createdAtSec: Number(parsedBody.createdAtSec || 0),
  };
}
