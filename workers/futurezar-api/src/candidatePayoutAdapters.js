/**
 * FutureZar — Stage 6 Provider-Agnostic KYC (PAN & Bank) & Candidate Payout Adapters
 *
 * 100% Cloudflare Workers & Firebase Spark compatible (pure Web Crypto + Fetch API).
 * Completely separate from Stage 5 client payment gateways (`paymentAdapters.js`).
 *
 * Security & Honesty Invariants:
 * 1. NEVER hardcodes live credentials or assumes an active provider subscription.
 * 2. Format validation NEVER marks a PAN or bank account as verified.
 * 3. When no external verification provider is configured, PAN/Bank verification cleanly
 *    reports `MANUAL_REVIEW_REQUIRED` (never a fake `Verified` status).
 * 4. When no payout provider is configured, automated payout initiation fails closed
 *    with `503 PAYOUT_PROVIDER_NOT_CONFIGURED` (manual UTR payout remains an explicit
 *    Super Admin action).
 * 5. Sensitive PAN and bank account values are NEVER logged in plaintext.
 * 6. Payout webhooks enforce constant-time cryptographic signature verification and
 *    replay-window validation where timestamp headers are provided.
 * 7. Uncertain payouts must NEVER be retried blindly — callers MUST invoke
 *    `fetchCandidatePayoutStatus()` first before authorizing any retry.
 */

export const SUPPORTED_PAN_PROVIDERS = ['cashfree_verification', 'surepass', 'signzy', 'custom_http'];
export const SUPPORTED_BANK_PROVIDERS = ['razorpayx_fav', 'cashfree_verification', 'surepass', 'custom_http'];
export const SUPPORTED_PAYOUT_PROVIDERS = ['razorpayx', 'cashfree_payouts', 'payu_payouts', 'custom_http'];

export const INDIAN_PAYOUT_PROVIDER_EVALUATION = [
  {
    id: 'razorpayx',
    name: 'RazorpayX Payouts',
    recommended: true,
    modes: ['IMPS', 'NEFT', 'RTGS', 'UPI'],
    workerCompatibility: 'Pure HTTPS REST + Web Crypto HMAC-SHA256 (`X-Razorpay-Signature`)',
    idempotencySupport: 'Native `X-Payout-Idempotency` header + `reference_id`',
    notes: 'Recommended primary Indian payout provider: native IMPS/NEFT/RTGS, fund account validation (penny-drop/penniless), strong webhook signatures, and clean status polling.',
  },
  {
    id: 'cashfree_payouts',
    name: 'Cashfree Payouts',
    recommended: false,
    modes: ['IMPS', 'NEFT', 'RTGS', 'UPI'],
    workerCompatibility: 'Pure HTTPS REST + Web Crypto HMAC-SHA256 (`x-webhook-timestamp` + `x-webhook-signature`)',
    idempotencySupport: 'Native `transfer_id` uniqueness',
    notes: 'Strong alternative for high-volume Indian IMPS/NEFT payouts with built-in Cashfree Verification Suite (PAN + Bank).',
  },
  {
    id: 'payu_payouts',
    name: 'PayU Payouts',
    recommended: false,
    modes: ['IMPS', 'NEFT', 'RTGS'],
    workerCompatibility: 'Pure HTTPS REST + Web Crypto HMAC-SHA256 / SHA-512 verification',
    idempotencySupport: 'Native `merchantRefId` uniqueness',
    notes: 'Supported alternative when operating an existing PayU enterprise disbursement account.',
  },
  {
    id: 'custom_http',
    name: 'Custom HTTPS Payout Gateway',
    recommended: false,
    modes: ['IMPS', 'NEFT', 'RTGS'],
    workerCompatibility: 'Pure HTTPS REST + Web Crypto HMAC-SHA256 (`X-FutureZar-Payout-Timestamp` + `X-FutureZar-Payout-Signature`)',
    idempotencySupport: 'Standard `Idempotency-Key` header',
    notes: 'Extensible adapter for direct corporate banking APIs or custom disbursement middleware.',
  },
];

export const DEFAULT_PAYOUT_API_TIMEOUT_MS = 10000;
export const DEFAULT_PAYOUT_WEBHOOK_TOLERANCE_SECONDS = 300;

// ---------------------------------------------------------------------------
// Crypto & Encoding Utilities (Web Crypto API)
// ---------------------------------------------------------------------------
function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(digest);
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(message)));
  return toHex(sig);
}

export async function hmacSha256Base64(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(message)));
  return toBase64(sig);
}

export function constantTimeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

export function maskApiKey(raw = '') {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.length <= 6) return `${clean.slice(0, 1)}****${clean.slice(-1)}`;
  return `${clean.slice(0, 3)}${'*'.repeat(Math.min(10, Math.max(4, clean.length - 7)))}${clean.slice(-4)}`;
}

async function deriveKycAesKey(env = {}) {
  const secretSeed = String(
    env.KYC_CONFIG_ENCRYPTION_KEY ||
      env.KYC_HASH_PEPPER ||
      env.CAREERS_OTP_PEPPER ||
      env.FIREBASE_SERVICE_ACCOUNT ||
      env.FIREBASE_PROJECT_ID ||
      'futurezar-kyc-aes-v1'
  );
  const rawHash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`futurezar-kyc-aes-256-gcm:${secretSeed}`)
  );
  return crypto.subtle.importKey('raw', rawHash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptKycSecret(plaintext = '', env = {}) {
  const value = String(plaintext || '').trim();
  if (!value) return '';
  const key = await deriveKycAesKey(env);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(value)
  );
  return `v1:${toBase64(iv)}:${toBase64(cipherBuf)}`;
}

function fromBase64ToBytes(b64 = '') {
  const binary = atob(String(b64 || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function decryptKycSecret(ciphertext = '', env = {}) {
  const raw = String(ciphertext || '').trim();
  if (!raw) return '';
  const parts = raw.split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') return '';
  try {
    const key = await deriveKycAesKey(env);
    const iv = fromBase64ToBytes(parts[1]);
    const data = fromBase64ToBytes(parts[2]);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return '';
  }
}

const NAME_HONORIFICS = new Set(['MR', 'MRS', 'MS', 'MISS', 'DR', 'SHRI', 'SMT', 'KUMARI', 'MD', 'MOHD']);

function normalizePersonNameTokens(raw = '') {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t && !NAME_HONORIFICS.has(t));
}

/**
 * Compares PAN holder name against Bank account holder name (ignoring honorifics,
 * punctuation, order variations, and single-letter middle initials).
 */
export function comparePanAndBankNames(panName = '', bankName = '') {
  const panTokens = normalizePersonNameTokens(panName);
  const bankTokens = normalizePersonNameTokens(bankName);
  const normalizedPanName = panTokens.join(' ');
  const normalizedBankName = bankTokens.join(' ');
  if (panTokens.length === 0 || bankTokens.length === 0) {
    return { matched: false, score: 0, normalizedPanName, normalizedBankName };
  }
  if (normalizedPanName === normalizedBankName) {
    return { matched: true, score: 100, normalizedPanName, normalizedBankName };
  }

  const bankSet = new Set(bankTokens);
  const panSet = new Set(panTokens);
  let matchedPanCount = 0;
  for (const pt of panTokens) {
    if (
      bankSet.has(pt) ||
      (pt.length === 1 && bankTokens.some((bt) => bt.startsWith(pt))) ||
      bankTokens.some((bt) => bt.length === 1 && pt.startsWith(bt))
    ) {
      matchedPanCount += 1;
    }
  }
  let matchedBankCount = 0;
  for (const bt of bankTokens) {
    if (
      panSet.has(bt) ||
      (bt.length === 1 && panTokens.some((pt) => pt.startsWith(bt))) ||
      panTokens.some((pt) => pt.length === 1 && bt.startsWith(pt))
    ) {
      matchedBankCount += 1;
    }
  }

  const score = Math.round(
    ((matchedPanCount / panTokens.length + matchedBankCount / bankTokens.length) / 2) * 100
  );
  // Require at least 75% token overlap AND first or last significant token match
  const significantPan = panTokens.filter((t) => t.length > 1);
  const significantBank = bankTokens.filter((t) => t.length > 1);
  const hasCoreMatch =
    significantPan.length > 0 &&
    significantBank.length > 0 &&
    significantPan.some((t) => significantBank.includes(t));

  return {
    matched: score >= 75 && hasCoreMatch,
    score,
    normalizedPanName,
    normalizedBankName,
  };
}

function getHeaderCaseInsensitive(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return headers.get(name) || headers.get(name.toLowerCase()) || '';
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (String(k).toLowerCase() === target) return String(v || '');
  }
  return '';
}

async function fetchJsonWithTimeout(fetchImpl, url, options = {}, timeoutMs = DEFAULT_PAYOUT_API_TIMEOUT_MS) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, {
      ...options,
      signal: controller?.signal,
    });
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { rawText: text.slice(0, 300) };
    }
    return { ok: res.ok, status: res.status, data: json };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, status: 504, timeout: true, data: { message: 'Provider request timed out.' } };
    }
    return { ok: false, status: 502, networkError: true, data: { message: 'Provider network error.' } };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Configuration Resolvers (Zero Secrets Exposed in Return Payloads)
// ---------------------------------------------------------------------------
export function getKycProviderConfig(env = {}) {
  const panProvider = String(env.PAN_VERIFICATION_PROVIDER || '').trim().toLowerCase();
  const panApiKey = String(env.PAN_VERIFICATION_API_KEY || '').trim();
  const panApiSecret = String(env.PAN_VERIFICATION_API_SECRET || '').trim();
  const panApiBaseUrl = String(env.PAN_VERIFICATION_API_BASE_URL || '').trim();

  const bankProvider = String(env.BANK_VERIFICATION_PROVIDER || '').trim().toLowerCase();
  const bankApiKey = String(env.BANK_VERIFICATION_API_KEY || '').trim();
  const bankApiSecret = String(env.BANK_VERIFICATION_API_SECRET || '').trim();
  const bankApiBaseUrl = String(env.BANK_VERIFICATION_API_BASE_URL || '').trim();

  const panMissing = [];
  if (!SUPPORTED_PAN_PROVIDERS.includes(panProvider)) panMissing.push('PAN_VERIFICATION_PROVIDER');
  if (!panApiKey) panMissing.push('PAN_VERIFICATION_API_KEY');
  if (panProvider !== 'surepass' && !panApiSecret) panMissing.push('PAN_VERIFICATION_API_SECRET');
  if (panProvider === 'custom_http' && !panApiBaseUrl) panMissing.push('PAN_VERIFICATION_API_BASE_URL');

  const bankMissing = [];
  if (!SUPPORTED_BANK_PROVIDERS.includes(bankProvider)) bankMissing.push('BANK_VERIFICATION_PROVIDER');
  if (!bankApiKey) bankMissing.push('BANK_VERIFICATION_API_KEY');
  if (bankProvider !== 'surepass' && !bankApiSecret) bankMissing.push('BANK_VERIFICATION_API_SECRET');
  if (bankProvider === 'custom_http' && !bankApiBaseUrl) bankMissing.push('BANK_VERIFICATION_API_BASE_URL');

  const timeoutMs = Math.max(
    2000,
    Math.min(30000, Number(env.KYC_API_TIMEOUT_MS || DEFAULT_PAYOUT_API_TIMEOUT_MS) || DEFAULT_PAYOUT_API_TIMEOUT_MS)
  );

  return {
    pan: {
      configured: panMissing.length === 0,
      provider: SUPPORTED_PAN_PROVIDERS.includes(panProvider) ? panProvider : 'manual_review_only',
      apiKey: panApiKey,
      apiSecret: panApiSecret,
      apiBaseUrl: panApiBaseUrl,
      missingKeys: panMissing,
      mode: panMissing.length === 0 ? 'PROVIDER_API' : 'MANUAL_REVIEW',
    },
    bank: {
      configured: bankMissing.length === 0,
      provider: SUPPORTED_BANK_PROVIDERS.includes(bankProvider) ? bankProvider : 'manual_review_only',
      apiKey: bankApiKey,
      apiSecret: bankApiSecret,
      apiBaseUrl: bankApiBaseUrl,
      missingKeys: bankMissing,
      mode: bankMissing.length === 0 ? 'PROVIDER_API' : 'MANUAL_REVIEW',
    },
    timeoutMs,
  };
}

export function getCandidatePayoutConfig(env = {}) {
  const provider = String(env.PAYOUT_PROVIDER || '').trim().toLowerCase();
  const mode = String(env.PAYOUT_PROVIDER_MODE || 'sandbox').trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
  const keyId = String(env.PAYOUT_PROVIDER_KEY_ID || '').trim();
  const keySecret = String(env.PAYOUT_PROVIDER_KEY_SECRET || '').trim();
  const accountNumber = String(env.PAYOUT_SOURCE_ACCOUNT_NUMBER || '').trim();
  const webhookSecret = String(env.PAYOUT_WEBHOOK_SECRET || '').trim();
  const apiBaseUrl = String(env.PAYOUT_PROVIDER_API_BASE_URL || '').trim();

  const missingKeys = [];
  if (!SUPPORTED_PAYOUT_PROVIDERS.includes(provider)) missingKeys.push('PAYOUT_PROVIDER');
  if (!keyId) missingKeys.push('PAYOUT_PROVIDER_KEY_ID');
  if (!keySecret) missingKeys.push('PAYOUT_PROVIDER_KEY_SECRET');
  if (provider === 'razorpayx' && !accountNumber) missingKeys.push('PAYOUT_SOURCE_ACCOUNT_NUMBER');
  if (provider === 'custom_http' && !apiBaseUrl) missingKeys.push('PAYOUT_PROVIDER_API_BASE_URL');

  const timeoutMs = Math.max(
    2000,
    Math.min(30000, Number(env.PAYOUT_API_TIMEOUT_MS || DEFAULT_PAYOUT_API_TIMEOUT_MS) || DEFAULT_PAYOUT_API_TIMEOUT_MS)
  );
  const webhookToleranceSec = Math.max(
    60,
    Math.min(
      900,
      Number(env.PAYOUT_WEBHOOK_TOLERANCE_SECONDS || DEFAULT_PAYOUT_WEBHOOK_TOLERANCE_SECONDS) ||
        DEFAULT_PAYOUT_WEBHOOK_TOLERANCE_SECONDS
    )
  );

  return {
    configured: missingKeys.length === 0,
    webhookConfigured: Boolean(webhookSecret) && SUPPORTED_PAYOUT_PROVIDERS.includes(provider),
    provider: SUPPORTED_PAYOUT_PROVIDERS.includes(provider) ? provider : 'unconfigured',
    mode,
    keyId,
    keySecret,
    accountNumber,
    webhookSecret,
    apiBaseUrl,
    missingKeys,
    missingWebhookKeys: webhookSecret ? [] : ['PAYOUT_WEBHOOK_SECRET'],
    timeoutMs,
    webhookToleranceSec,
  };
}

// ---------------------------------------------------------------------------
// 1. PAN Verification Provider Adapter (Manual Review Fallback if Unconfigured)
// ---------------------------------------------------------------------------
export async function verifyPanWithProvider({
  env = {},
  resolvedConfig = null,
  panNumber,
  holderName,
  requestId,
  fetchImpl = fetch,
}) {
  const cfg = resolvedConfig || getKycProviderConfig(env);
  if (!cfg.pan.configured) {
    return {
      ok: true,
      mode: 'MANUAL_REVIEW',
      provider: 'manual_review_only',
      verified: false,
      status: 'UnderReview',
      providerRequestId: requestId || '',
      message:
        'Automated PAN verification API is not configured yet. Your PAN has been submitted for authorized Finance manual review.',
    };
  }

  let endpoint = cfg.pan.apiBaseUrl;
  const headers = { 'Content-Type': 'application/json', 'X-Idempotency-Key': String(requestId || '') };
  let body = {};

  if (cfg.pan.provider === 'cashfree_verification') {
    endpoint = endpoint || 'https://sandbox.cashfree.com/verification/pan';
    headers['x-client-id'] = cfg.pan.apiKey;
    headers['x-client-secret'] = cfg.pan.apiSecret;
    body = { pan: panNumber, name: holderName };
  } else if (cfg.pan.provider === 'surepass') {
    endpoint = endpoint || 'https://kyc-api.surepass.io/api/v1/pan/pan';
    headers.Authorization = `Bearer ${cfg.pan.apiKey}`;
    body = { id_number: panNumber };
  } else if (cfg.pan.provider === 'signzy') {
    endpoint = endpoint || 'https://api-preproduction.signzy.app/api/v3/pan/fetchV2';
    headers.Authorization = cfg.pan.apiKey;
    headers['x-api-secret'] = cfg.pan.apiSecret;
    body = { number: panNumber, name: holderName };
  } else {
    headers.Authorization = `Bearer ${cfg.pan.apiKey}`;
    if (cfg.pan.apiSecret) headers['X-Api-Secret'] = cfg.pan.apiSecret;
    body = { panNumber, holderName, requestId };
  }

  const res = await fetchJsonWithTimeout(
    fetchImpl,
    endpoint,
    { method: 'POST', headers, body: JSON.stringify(body) },
    cfg.timeoutMs
  );

  if (res.timeout || res.networkError || res.status >= 500) {
    return {
      ok: false,
      transientError: true,
      mode: 'PROVIDER_API',
      provider: cfg.pan.provider,
      verified: false,
      status: 'UnderReview',
      providerRequestId: String(res.data?.reference_id || res.data?.request_id || requestId || ''),
      message: 'PAN verification provider is temporarily unavailable. Submission queued for manual review.',
    };
  }

  const d = res.data || {};
  const validFlag =
    d.valid === true ||
    d.verified === true ||
    String(d.status || d.pan_status || '').toUpperCase() === 'VALID' ||
    String(d.status || '').toUpperCase() === 'VERIFIED' ||
    d.data?.valid === true;

  if (res.ok && validFlag) {
    return {
      ok: true,
      mode: 'PROVIDER_API',
      provider: cfg.pan.provider,
      verified: true,
      status: 'Verified',
      providerRequestId: String(d.reference_id || d.request_id || d.data?.reference_id || requestId || ''),
      registeredName: String(d.registered_name || d.name_provided || d.data?.full_name || holderName || '').slice(0, 120),
      message: 'PAN verified through configured verification provider.',
    };
  }

  return {
    ok: true,
    mode: 'PROVIDER_API',
    provider: cfg.pan.provider,
    verified: false,
    status: 'VerificationFailed',
    providerRequestId: String(d.reference_id || d.request_id || requestId || ''),
    failureCode: String(d.code || d.error_code || 'PAN_VERIFICATION_FAILED').slice(0, 60),
    message: 'PAN could not be verified by the configured provider. Please verify your details or await Finance review.',
  };
}

// ---------------------------------------------------------------------------
// 2. Bank Account Verification Provider Adapter (Penny-Drop / Penniless)
// ---------------------------------------------------------------------------
export async function verifyBankAccountWithProvider({
  env = {},
  resolvedConfig = null,
  accountHolderName,
  accountNumber,
  ifscCode,
  panNumber = '',
  panHolderName = '',
  requestId,
  fetchImpl = fetch,
}) {
  const cfg = resolvedConfig || getKycProviderConfig(env);
  if (!cfg.bank.configured) {
    return {
      ok: true,
      mode: 'MANUAL_REVIEW',
      provider: 'manual_review_only',
      verified: false,
      status: 'UnderReview',
      providerRequestId: requestId || '',
      message:
        'Automated bank account verification (penny-drop) API is not configured yet. Your bank account has been submitted for authorized Finance manual review.',
    };
  }

  let endpoint = cfg.bank.apiBaseUrl;
  const headers = { 'Content-Type': 'application/json', 'X-Idempotency-Key': String(requestId || '') };
  let body = {};

  if (cfg.bank.provider === 'razorpayx_fav') {
    endpoint = endpoint || 'https://api.razorpay.com/v1/fund_accounts/validations';
    headers.Authorization = `Basic ${btoa(`${cfg.bank.apiKey}:${cfg.bank.apiSecret}`)}`;
    body = {
      account_number: String(env.PAYOUT_SOURCE_ACCOUNT_NUMBER || ''),
      fund_account: {
        account_type: 'bank_account',
        bank_account: {
          name: accountHolderName,
          ifsc: ifscCode,
          account_number: accountNumber,
        },
      },
      amount: 100,
      currency: 'INR',
      notes: { requestId: String(requestId || '') },
    };
  } else if (cfg.bank.provider === 'cashfree_verification') {
    endpoint = endpoint || 'https://sandbox.cashfree.com/verification/bank-account/sync';
    headers['x-client-id'] = cfg.bank.apiKey;
    headers['x-client-secret'] = cfg.bank.apiSecret;
    body = { bank_account: accountNumber, ifsc: ifscCode, name: accountHolderName };
  } else if (cfg.bank.provider === 'surepass') {
    endpoint = endpoint || 'https://kyc-api.surepass.io/api/v1/bank-verification/';
    headers.Authorization = `Bearer ${cfg.bank.apiKey}`;
    body = { id_number: accountNumber, ifsc: ifscCode, ifsc_details: true };
  } else {
    headers.Authorization = `Bearer ${cfg.bank.apiKey}`;
    if (cfg.bank.apiSecret) headers['X-Api-Secret'] = cfg.bank.apiSecret;
    body = {
      accountHolderName,
      accountNumber,
      ifscCode,
      ...(panNumber ? { panNumber } : {}),
      ...(panHolderName ? { panHolderName } : {}),
      requestId,
    };
  }

  const res = await fetchJsonWithTimeout(
    fetchImpl,
    endpoint,
    { method: 'POST', headers, body: JSON.stringify(body) },
    cfg.timeoutMs
  );

  if (res.timeout || res.networkError || res.status >= 500) {
    return {
      ok: false,
      transientError: true,
      mode: 'PROVIDER_API',
      provider: cfg.bank.provider,
      verified: false,
      status: 'UnderReview',
      providerRequestId: String(res.data?.reference_id || res.data?.id || requestId || ''),
      message: 'Bank verification provider is temporarily unavailable. Submission queued for manual review.',
    };
  }

  const d = res.data || {};
  const verifiedFlag =
    d.verified === true ||
    d.account_exists === true ||
    String(d.account_status || d.status || '').toUpperCase() === 'VALID' ||
    String(d.status || '').toUpperCase() === 'VERIFIED' ||
    String(d.results?.account_status || '').toLowerCase() === 'active' ||
    d.data?.account_exists === true;

  if (res.ok && verifiedFlag) {
    return {
      ok: true,
      mode: 'PROVIDER_API',
      provider: cfg.bank.provider,
      verified: true,
      status: 'Verified',
      providerRequestId: String(d.reference_id || d.id || d.data?.reference_id || requestId || ''),
      beneficiaryNameAtBank: String(
        d.name_at_bank || d.results?.registered_name || d.data?.full_name || accountHolderName || ''
      ).slice(0, 120),
      bankNameResolved: String(d.bank_name || d.data?.ifsc_details?.bank || '').slice(0, 100),
      branchNameResolved: String(d.branch || d.data?.ifsc_details?.branch || '').slice(0, 120),
      message: 'Bank account verified through configured verification provider.',
    };
  }

  return {
    ok: true,
    mode: 'PROVIDER_API',
    provider: cfg.bank.provider,
    verified: false,
    status: 'VerificationFailed',
    providerRequestId: String(d.reference_id || d.id || requestId || ''),
    failureCode: String(d.code || d.account_status_code || 'BANK_VERIFICATION_FAILED').slice(0, 60),
    message: 'Bank account verification failed at the provider. Please re-check account number & IFSC.',
  };
}

// ---------------------------------------------------------------------------
// 3. Provider-Agnostic Candidate Payout Adapter
// ---------------------------------------------------------------------------
export function mapProviderPayoutStateToCanonical(rawStatus = '') {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (['processed', 'success', 'succeeded', 'paid', 'completed', 'settled'].includes(s)) {
    return 'Paid';
  }
  if (['failed', 'rejected', 'reversed', 'cancelled', 'canceled', 'bounced', 'error'].includes(s)) {
    return 'Failed';
  }
  if (['queued', 'pending', 'processing', 'initiated', 'accepted', 'in_progress'].includes(s)) {
    return 'Processing';
  }
  return 'Unknown';
}

export async function initiateCandidatePayout({
  env = {},
  withdrawalId,
  idempotencyKey,
  amountPaise,
  currency = 'INR',
  mode = 'IMPS',
  beneficiary,
  narration = 'FutureZar Contributor Payout',
  fetchImpl = fetch,
}) {
  const cfg = getCandidatePayoutConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      provider: cfg.provider,
      missingKeys: cfg.missingKeys,
      message:
        'Automated payout provider credentials are not configured on Cloudflare Workers. Configure provider secrets or use explicit Manual Bank Transfer confirmation.',
    };
  }

  const safeMode = ['IMPS', 'NEFT', 'RTGS', 'UPI'].includes(String(mode || '').toUpperCase())
    ? String(mode).toUpperCase()
    : 'IMPS';

  let endpoint = cfg.apiBaseUrl;
  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': String(idempotencyKey),
  };
  let body = {};

  if (cfg.provider === 'razorpayx') {
    endpoint = endpoint || 'https://api.razorpay.com/v1/payouts';
    headers.Authorization = `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`;
    headers['X-Payout-Idempotency'] = String(idempotencyKey);
    body = {
      account_number: cfg.accountNumber,
      amount: Math.round(Number(amountPaise)),
      currency,
      mode: safeMode,
      purpose: 'payout',
      queue_if_low_balance: false,
      reference_id: String(withdrawalId),
      narration: String(narration).slice(0, 30),
      fund_account: {
        account_type: 'bank_account',
        bank_account: {
          name: beneficiary.accountHolderName,
          ifsc: beneficiary.ifscCode,
          account_number: beneficiary.accountNumber,
        },
      },
    };
  } else if (cfg.provider === 'cashfree_payouts') {
    const base =
      endpoint ||
      (cfg.mode === 'live' ? 'https://api.cashfree.com/payout' : 'https://sandbox.cashfree.com/payout');
    endpoint = `${base.replace(/\/+$/, '')}/transfers`;
    headers['x-client-id'] = cfg.keyId;
    headers['x-client-secret'] = cfg.keySecret;
    headers['x-api-version'] = '2024-01-01';
    body = {
      transfer_id: String(idempotencyKey),
      transfer_amount: Math.round(Number(amountPaise)) / 100,
      transfer_currency: currency,
      transfer_mode: safeMode.toLowerCase(),
      beneficiary_details: {
        beneficiary_id: `cand_${String(beneficiary.candidateUid || '').slice(0, 24)}`,
        beneficiary_name: beneficiary.accountHolderName,
        beneficiary_instrument_details: {
          bank_account_number: beneficiary.accountNumber,
          bank_ifsc: beneficiary.ifscCode,
        },
      },
      transfer_remarks: String(narration).slice(0, 60),
    };
  } else if (cfg.provider === 'payu_payouts') {
    const base =
      endpoint ||
      (cfg.mode === 'live' ? 'https://payout.payu.in' : 'https://uatoneapi.payu.in');
    endpoint = `${base.replace(/\/+$/, '')}/payout/payment`;
    headers.Authorization = `Bearer ${cfg.keySecret}`;
    headers['merchantId'] = cfg.keyId;
    body = {
      merchantRefId: String(idempotencyKey),
      amount: Math.round(Number(amountPaise)) / 100,
      paymentType: safeMode,
      beneficiaryName: beneficiary.accountHolderName,
      beneficiaryAccountNumber: beneficiary.accountNumber,
      beneficiaryIfscCode: beneficiary.ifscCode,
      purpose: String(narration).slice(0, 40),
    };
  } else {
    headers.Authorization = `Bearer ${cfg.keySecret}`;
    headers['X-Key-Id'] = cfg.keyId;
    body = {
      withdrawalId,
      idempotencyKey,
      amountPaise: Math.round(Number(amountPaise)),
      currency,
      mode: safeMode,
      beneficiary: {
        accountHolderName: beneficiary.accountHolderName,
        accountNumber: beneficiary.accountNumber,
        ifscCode: beneficiary.ifscCode,
        bankName: beneficiary.bankName || '',
      },
      narration,
    };
  }

  const res = await fetchJsonWithTimeout(
    fetchImpl,
    endpoint,
    { method: 'POST', headers, body: JSON.stringify(body) },
    cfg.timeoutMs
  );

  if (res.timeout || res.networkError) {
    return {
      ok: false,
      uncertainOutcome: true,
      httpStatus: 504,
      code: 'PAYOUT_PROVIDER_UNCERTAIN',
      provider: cfg.provider,
      idempotencyKey,
      message:
        'Payout provider timed out or dropped connection. Outcome is UNCERTAIN — do NOT retry blindly; run status reconciliation first.',
    };
  }

  const d = res.data || {};
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: res.status >= 400 && res.status < 500 ? 422 : 502,
      code: String(d.error?.code || d.code || 'PAYOUT_INITIATION_FAILED').slice(0, 60),
      provider: cfg.provider,
      idempotencyKey,
      providerPayoutId: String(d.id || d.cf_transfer_id || d.transfer_id || d.payoutId || ''),
      message: String(d.error?.description || d.message || 'Payout provider rejected initiation request.').slice(0, 240),
    };
  }

  const providerPayoutId = String(
    d.id || d.cf_transfer_id || d.transfer_id || d.payoutId || d.data?.payoutId || ''
  );
  const rawStatus = String(d.status || d.transfer_status || d.data?.status || 'processing');
  const canonicalStatus = mapProviderPayoutStateToCanonical(rawStatus);
  const utr = String(d.utr || d.transfer_utr || d.bank_reference || d.data?.utr || '').slice(0, 64);

  return {
    ok: true,
    provider: cfg.provider,
    idempotencyKey,
    providerPayoutId,
    providerStatus: rawStatus,
    canonicalStatus: canonicalStatus === 'Unknown' ? 'Processing' : canonicalStatus,
    utr,
    amountPaise: Math.round(Number(amountPaise)),
    currency,
  };
}

export async function fetchCandidatePayoutStatus({
  env = {},
  providerPayoutId = '',
  idempotencyKey = '',
  fetchImpl = fetch,
}) {
  const cfg = getCandidatePayoutConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      provider: cfg.provider,
      message: 'Payout provider is not configured.',
    };
  }

  const lookupId = encodeURIComponent(String(providerPayoutId || idempotencyKey || ''));
  if (!lookupId) {
    return { ok: false, httpStatus: 400, code: 'MISSING_PAYOUT_REF', message: 'Missing provider payout reference.' };
  }

  let endpoint = cfg.apiBaseUrl;
  const headers = { 'Content-Type': 'application/json' };

  if (cfg.provider === 'razorpayx') {
    endpoint = `${(endpoint || 'https://api.razorpay.com/v1/payouts').replace(/\/+$/, '')}/${lookupId}`;
    headers.Authorization = `Basic ${btoa(`${cfg.keyId}:${cfg.keySecret}`)}`;
  } else if (cfg.provider === 'cashfree_payouts') {
    const base =
      endpoint ||
      (cfg.mode === 'live' ? 'https://api.cashfree.com/payout' : 'https://sandbox.cashfree.com/payout');
    endpoint = `${base.replace(/\/+$/, '')}/transfers?transfer_id=${encodeURIComponent(String(idempotencyKey || providerPayoutId))}`;
    headers['x-client-id'] = cfg.keyId;
    headers['x-client-secret'] = cfg.keySecret;
    headers['x-api-version'] = '2024-01-01';
  } else if (cfg.provider === 'payu_payouts') {
    const base = endpoint || (cfg.mode === 'live' ? 'https://payout.payu.in' : 'https://uatoneapi.payu.in');
    endpoint = `${base.replace(/\/+$/, '')}/payout/status/${lookupId}`;
    headers.Authorization = `Bearer ${cfg.keySecret}`;
    headers['merchantId'] = cfg.keyId;
  } else {
    endpoint = `${endpoint.replace(/\/+$/, '')}/${lookupId}`;
    headers.Authorization = `Bearer ${cfg.keySecret}`;
    headers['X-Key-Id'] = cfg.keyId;
  }

  const res = await fetchJsonWithTimeout(fetchImpl, endpoint, { method: 'GET', headers }, cfg.timeoutMs);
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: res.status || 502,
      code: res.timeout ? 'PAYOUT_STATUS_TIMEOUT' : 'PAYOUT_STATUS_LOOKUP_FAILED',
      provider: cfg.provider,
      message: String(res.data?.error?.description || res.data?.message || 'Unable to query provider payout status.').slice(0, 200),
    };
  }

  const d = res.data || {};
  const rawStatus = String(d.status || d.transfer_status || d.data?.status || '');
  const canonicalStatus = mapProviderPayoutStateToCanonical(rawStatus);
  const amountPaise =
    d.amount !== undefined
      ? cfg.provider === 'razorpayx'
        ? Math.round(Number(d.amount))
        : Math.round(Number(d.amount) * 100)
      : d.transfer_amount !== undefined
        ? Math.round(Number(d.transfer_amount) * 100)
        : d.amountPaise !== undefined
          ? Math.round(Number(d.amountPaise))
          : null;

  return {
    ok: true,
    provider: cfg.provider,
    providerPayoutId: String(d.id || d.cf_transfer_id || providerPayoutId || ''),
    idempotencyKey: String(d.transfer_id || d.merchantRefId || idempotencyKey || ''),
    providerStatus: rawStatus,
    canonicalStatus,
    utr: String(d.utr || d.transfer_utr || d.bank_reference || d.data?.utr || '').slice(0, 64),
    failureReason: String(d.failure_reason || d.status_description || d.reason || '').slice(0, 240),
    amountPaise,
    currency: String(d.currency || d.transfer_currency || 'INR').toUpperCase(),
  };
}

// ---------------------------------------------------------------------------
// 4. Cryptographic Payout Webhook Verification & Normalization
// ---------------------------------------------------------------------------
export async function verifyCandidatePayoutWebhookSignature({
  provider,
  rawBody,
  headers,
  env = {},
  now = new Date(),
}) {
  const cfg = getCandidatePayoutConfig(env);
  const normProvider = String(provider || '').trim().toLowerCase();
  if (!SUPPORTED_PAYOUT_PROVIDERS.includes(normProvider)) {
    return { ok: false, httpStatus: 400, code: 'UNSUPPORTED_PAYOUT_PROVIDER', message: 'Unsupported payout provider.' };
  }
  if (!cfg.webhookSecret) {
    return {
      ok: false,
      httpStatus: 503,
      code: 'PAYOUT_WEBHOOK_NOT_CONFIGURED',
      message: 'Payout webhook signing secret is not configured.',
    };
  }
  if (cfg.provider !== 'unconfigured' && cfg.provider !== normProvider) {
    return {
      ok: false,
      httpStatus: 403,
      code: 'PAYOUT_PROVIDER_MISMATCH',
      message: 'Webhook provider does not match configured payout provider.',
    };
  }

  const nowSec = Math.floor(now.getTime() / 1000);

  if (normProvider === 'razorpayx') {
    const sig = getHeaderCaseInsensitive(headers, 'x-razorpay-signature').trim();
    if (!sig) {
      return { ok: false, httpStatus: 401, code: 'MISSING_WEBHOOK_SIGNATURE', message: 'Missing RazorpayX signature header.' };
    }
    const expected = await hmacSha256Hex(cfg.webhookSecret, rawBody);
    if (!constantTimeEqual(sig.toLowerCase(), expected.toLowerCase())) {
      return { ok: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid RazorpayX webhook signature.' };
    }
    return { ok: true, provider: normProvider };
  }

  if (normProvider === 'cashfree_payouts') {
    const tsRaw = getHeaderCaseInsensitive(headers, 'x-webhook-timestamp').trim();
    const sig = getHeaderCaseInsensitive(headers, 'x-webhook-signature').trim();
    if (!tsRaw || !sig) {
      return { ok: false, httpStatus: 401, code: 'MISSING_WEBHOOK_SIGNATURE', message: 'Missing Cashfree Payouts webhook headers.' };
    }
    const tsNum = Number(tsRaw);
    const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : Math.floor(tsNum);
    if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > cfg.webhookToleranceSec) {
      return { ok: false, httpStatus: 401, code: 'WEBHOOK_TIMESTAMP_OUT_OF_RANGE', message: 'Webhook timestamp outside replay window.' };
    }
    const expected = await hmacSha256Base64(cfg.webhookSecret, `${tsRaw}${rawBody}`);
    if (!constantTimeEqual(sig, expected)) {
      return { ok: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid Cashfree Payouts webhook signature.' };
    }
    return { ok: true, provider: normProvider };
  }

  // payu_payouts & custom_http: timestamp + HMAC-SHA256 hex
  const tsRaw =
    getHeaderCaseInsensitive(headers, 'x-futurezar-payout-timestamp').trim() ||
    getHeaderCaseInsensitive(headers, 'x-payu-timestamp').trim();
  const sig =
    getHeaderCaseInsensitive(headers, 'x-futurezar-payout-signature').trim() ||
    getHeaderCaseInsensitive(headers, 'x-payu-signature').trim();
  if (!tsRaw || !sig) {
    return { ok: false, httpStatus: 401, code: 'MISSING_WEBHOOK_SIGNATURE', message: 'Missing payout webhook signature headers.' };
  }
  const tsSec = Number(tsRaw);
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > cfg.webhookToleranceSec) {
    return { ok: false, httpStatus: 401, code: 'WEBHOOK_TIMESTAMP_OUT_OF_RANGE', message: 'Webhook timestamp outside replay window.' };
  }
  const expected = await hmacSha256Hex(cfg.webhookSecret, `${tsRaw}.${rawBody}`);
  if (!constantTimeEqual(sig.toLowerCase(), expected.toLowerCase())) {
    return { ok: false, httpStatus: 401, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid payout webhook signature.' };
  }
  return { ok: true, provider: normProvider };
}

export function parseCandidatePayoutWebhookEvent(provider, payload = {}) {
  const normProvider = String(provider || '').trim().toLowerCase();

  if (normProvider === 'razorpayx') {
    const entity = payload?.payload?.payout?.entity || payload?.payout || {};
    const eventName = String(payload?.event || '').toLowerCase();
    const rawStatus =
      entity.status ||
      (eventName.includes('processed')
        ? 'processed'
        : eventName.includes('reversed') || eventName.includes('failed') || eventName.includes('rejected')
          ? 'failed'
          : 'processing');
    return {
      eventId: String(payload?.id || payload?.event_id || `${eventName}_${entity.id || ''}_${entity.status || ''}`),
      eventType: eventName || 'payout.updated',
      providerPayoutId: String(entity.id || ''),
      withdrawalId: String(entity.reference_id || ''),
      idempotencyKey: String(entity.notes?.idempotencyKey || ''),
      amountPaise: entity.amount !== undefined ? Math.round(Number(entity.amount)) : null,
      currency: String(entity.currency || 'INR').toUpperCase(),
      providerStatus: String(rawStatus),
      canonicalStatus: mapProviderPayoutStateToCanonical(rawStatus),
      utr: String(entity.utr || '').slice(0, 64),
      failureReason: String(entity.failure_reason || entity.status_details?.description || '').slice(0, 240),
    };
  }

  if (normProvider === 'cashfree_payouts') {
    const data = payload?.data || payload;
    const rawStatus = data.status || payload?.type || '';
    return {
      eventId: String(payload?.event_id || data.cf_transfer_id || `${payload?.type || 'cf'}_${data.transfer_id || ''}`),
      eventType: String(payload?.type || 'TRANSFER_UPDATED'),
      providerPayoutId: String(data.cf_transfer_id || data.reference_id || ''),
      withdrawalId: String(data.withdrawal_id || ''),
      idempotencyKey: String(data.transfer_id || ''),
      amountPaise:
        data.transfer_amount !== undefined ? Math.round(Number(data.transfer_amount) * 100) : null,
      currency: String(data.transfer_currency || 'INR').toUpperCase(),
      providerStatus: String(rawStatus),
      canonicalStatus: mapProviderPayoutStateToCanonical(rawStatus),
      utr: String(data.transfer_utr || data.utr || '').slice(0, 64),
      failureReason: String(data.status_description || data.reason || '').slice(0, 240),
    };
  }

  // payu_payouts / custom_http
  const d = payload?.data || payload;
  const rawStatus = String(d.status || payload?.status || '');
  return {
    eventId: String(payload?.eventId || payload?.id || d.eventId || `${d.payoutId || d.withdrawalId}_${rawStatus}`),
    eventType: String(payload?.event || payload?.eventType || 'payout.updated'),
    providerPayoutId: String(d.providerPayoutId || d.payoutId || d.id || ''),
    withdrawalId: String(d.withdrawalId || ''),
    idempotencyKey: String(d.idempotencyKey || d.merchantRefId || ''),
    amountPaise:
      d.amountPaise !== undefined
        ? Math.round(Number(d.amountPaise))
        : d.amount !== undefined
          ? Math.round(Number(d.amount) * 100)
          : null,
    currency: String(d.currency || 'INR').toUpperCase(),
    providerStatus: rawStatus,
    canonicalStatus: mapProviderPayoutStateToCanonical(rawStatus),
    utr: String(d.utr || d.bankReference || '').slice(0, 64),
    failureReason: String(d.failureReason || d.reason || '').slice(0, 240),
  };
}
