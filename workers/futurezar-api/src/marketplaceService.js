/**
 * FutureZar — Stage 4: Client Dataset Marketplace, Sample Library, Inquiries & Quotations (Cloudflare Worker)
 *
 * Security & Architecture Invariants:
 * 1. Firebase Spark-compatible (zero Firebase Cloud Functions) — Cloudflare Workers + Firestore REST + Private B2.
 * 2. Strict RBAC:
 *    - Admin / Super Admin (`admin` | `super_admin` JWT claim) for catalog CRUD, sample management,
 *      inquiry workflow transitions, quotation creation/publishing/revising, and audit visibility.
 *    - Approved & Active Corporate Clients ONLY (`approved_corporate_clients/{uid}` with
 *      `status == 'APPROVED' && accountStatus == 'ACTIVE'` + verified email) for marketplace browsing,
 *      authorized sample previews, inquiry submission, and quotation responses.
 *    - Pending, Rejected, Suspended, Candidate, Vendor, or Staff accounts are strictly denied (`403`).
 * 3. Private Backblaze B2 Sample Storage Isolation:
 *    - Strictly isolated prefix: `marketplace/samples/{datasetId}/{randomHex}.{ext}`.
 *    - NEVER accepts client-supplied object keys and NEVER accesses `datasets/` production videos.
 *    - Short-lived signed GET preview URLs (`TTL <= 180s`) with mandatory `marketplace_audit_logs`.
 * 4. Immutable Quotation Versioning:
 *    - Sent quotation snapshots are persisted to `client_quotation_versions/{quotationId}_v{n}` and
 *      NEVER silently overwritten; revisions always increment `versionNumber`.
 *    - Client acceptance records server-side UID, timestamp, and exact version number — NEVER triggers
 *      payment or automatic Stage 5 dataset entitlements.
 * 5. Decoupled Stage 2 Email Notifications:
 *    - Email provider failures NEVER roll back persisted inquiries or quotations, and NEVER fabricate delivery.
 */

import {
  generateB2PresignedUrl,
  verifyB2ObjectExists,
} from './b2Signer.js';
import {
  PUBLIC_SUPPORT_EMAIL,
  normalizeTemplateLanguage,
  sanitizeField,
} from './emailTemplates.js';
import {
  checkEmailRateLimit,
  dispatchTransactionalEmail,
} from './emailService.js';

export const DATASET_STATUSES = ['Draft', 'Published', 'Archived'];
export const CATEGORY_STATUSES = ['Active', 'Archived'];
export const SAMPLE_STATUSES = ['Draft', 'Published', 'Archived'];

export const INQUIRY_TYPES = [
  'Specific Dataset',
  'Custom Dataset',
  'Pilot Collection',
  'Enterprise Program',
  'General Consultation',
];

export const INQUIRY_STATUSES = [
  'New',
  'Under Review',
  'Requirements Clarification',
  'Quote Preparation',
  'Quote Sent',
  'Negotiation',
  'Accepted',
  'Rejected',
  'Closed',
];

export const QUOTATION_STATUSES = [
  'Draft',
  'Sent',
  'Clarification Requested',
  'Accepted',
  'Rejected',
  'Expired',
  'Withdrawn',
];

export const ALLOWED_SAMPLE_FORMATS = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  json: 'application/json',
  csv: 'text/csv',
};

export const MAX_SAMPLE_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB sample preview cap
export const SAMPLE_PREVIEW_URL_TTL_SECONDS = 180; // <= 3 minutes

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function randomHex(byteCount = 12) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function generateMarketplaceId(prefix = 'mkt') {
  return `${prefix}_${Date.now().toString(36)}_${randomHex(8)}`;
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function slugifyText(raw = '', fallback = 'item') {
  const s = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return s || fallback;
}

function sanitizeStringList(raw, { maxItems = 25, maxLen = 160 } = {}) {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/\r?\n|,/)
      : [];
  return arr
    .map((item) => sanitizeField(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function isAdminCaller(caller) {
  return caller?.role === 'super_admin' || caller?.role === 'admin';
}

/**
 * Authoritatively verifies whether the caller is an Approved & Active Corporate Client (or Admin).
 * Rejects pending, rejected, suspended, unverified, candidate, vendor, and non-admin staff accounts.
 */
export async function resolveApprovedClientAuthorization(caller, firestore) {
  if (!caller || !caller.uid) {
    return { authorized: false, status: 'UNAUTHENTICATED', message: 'Authentication required.' };
  }
  if (isAdminCaller(caller)) {
    return {
      authorized: true,
      isAdmin: true,
      clientUid: caller.uid,
      profile: {
        uid: caller.uid,
        companyName: 'FutureZar Admin Preview',
        contactPerson: caller.name || caller.email || 'Admin',
        businessEmail: caller.email || '',
        mobile: '',
      },
    };
  }
  if (!caller.emailVerified) {
    return {
      authorized: false,
      status: 'EMAIL_NOT_VERIFIED',
      message: 'Please verify your business email address before accessing the Client Marketplace.',
    };
  }

  const approvedDoc = await firestore.getDoc('approved_corporate_clients', caller.uid).catch(() => null);
  const clientDoc = await firestore.getDoc('corporate_clients', caller.uid).catch(() => null);

  if (approvedDoc) {
    const st = String(approvedDoc.status || '').toUpperCase();
    const acct = String(approvedDoc.accountStatus || '').toUpperCase();
    if (st === 'APPROVED' && acct === 'ACTIVE') {
      return {
        authorized: true,
        isAdmin: false,
        clientUid: caller.uid,
        profile: {
          uid: caller.uid,
          companyName: clientDoc?.companyName || approvedDoc.companyName || 'Corporate Client',
          contactPerson: clientDoc?.contactPerson || approvedDoc.contactPerson || caller.email,
          businessEmail: clientDoc?.businessEmail || approvedDoc.businessEmail || caller.email,
          mobile: clientDoc?.phoneE164 || clientDoc?.mobile || approvedDoc.mobile || '',
          industry: clientDoc?.industry || approvedDoc.industry || '',
          location: clientDoc?.location || approvedDoc.location || '',
        },
      };
    }
    return {
      authorized: false,
      status: 'CLIENT_ACCOUNT_NOT_ACTIVE',
      message: `Your corporate account status (${st}/${acct}) is not approved for marketplace access.`,
    };
  }

  return {
    authorized: false,
    status: 'CLIENT_APPROVAL_REQUIRED',
    message: 'Approved and active Corporate Client access is required for the FutureZar Dataset Marketplace.',
  };
}

export async function writeMarketplaceAuditLog(
  firestore,
  { action, actorUid, actorEmail = '', actorRole = '', targetType, targetId, clientUid = '', summary = '', metadata = {}, nowIso }
) {
  try {
    const safeMeta = {};
    for (const [k, v] of Object.entries(metadata || {})) {
      if (/(url|secret|token|signature|password|key)/i.test(k)) continue;
      safeMeta[k] = v;
    }
    const logId = generateMarketplaceId('mal');
    await firestore.setDoc('marketplace_audit_logs', logId, {
      action: String(action || 'EVENT'),
      actorUid: String(actorUid || 'system'),
      actorEmail: String(actorEmail || ''),
      actorRole: String(actorRole || ''),
      targetType: String(targetType || 'marketplace'),
      targetId: String(targetId || ''),
      clientUid: String(clientUid || ''),
      summary: sanitizeField(summary || action, 280),
      metadata: safeMeta,
      createdAtIso: nowIso,
    });
  } catch {
    // Audit logging never breaks already-committed operations
  }
}

/**
 * Generates strictly isolated private B2 key under `marketplace/samples/{datasetId}/{randomHex}.{ext}`.
 * Never trusts client-supplied object keys and never touches production `datasets/` prefix.
 */
export function buildSafeMarketplaceSampleObjectKey({ datasetId, extension }) {
  const cleanDatasetId = String(datasetId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  const ext = String(extension || '').trim().toLowerCase();
  if (!cleanDatasetId || !ALLOWED_SAMPLE_FORMATS[ext]) {
    throw new Error('Invalid datasetId or unsupported sample file extension.');
  }
  return `marketplace/samples/${cleanDatasetId}/${randomHex(16)}.${ext}`;
}

export function validateMarketplaceCategoryInput(raw = {}, { existing = null } = {}) {
  const m = existing ? { ...existing, ...raw } : raw;
  const name = sanitizeField(m.name, 80);
  if (!name || name.length < 2) {
    return { valid: false, message: 'Category name must be at least 2 characters.' };
  }
  const slug = slugifyText(m.slug || name, 'category');
  const description = sanitizeField(m.description || '', 500);
  const subcategories = sanitizeStringList(m.subcategories, { maxItems: 30, maxLen: 80 });
  const displayOrder = clampInt(m.displayOrder ?? 10, 0, 9999, 10);
  const status = sanitizeField(m.status || 'Active', 24);
  if (!CATEGORY_STATUSES.includes(status)) {
    return { valid: false, message: `Invalid category status. Allowed: ${CATEGORY_STATUSES.join(', ')}.` };
  }
  return {
    valid: true,
    data: { name, slug, description, subcategories, displayOrder, status },
  };
}

export function validateMarketplaceDatasetInput(raw = {}, { existing = null } = {}) {
  const m = existing ? { ...existing, ...raw } : raw;
  const title = sanitizeField(m.title, 160);
  if (!title || title.length < 3) {
    return { valid: false, message: 'Dataset title must be at least 3 characters.' };
  }
  const slug = slugifyText(m.slug || title, 'dataset');
  const categoryId = sanitizeField(m.categoryId || '', 80);
  const categoryName = sanitizeField(m.categoryName || '', 80);
  if (!categoryId && !categoryName) {
    return { valid: false, message: 'Category is required for a marketplace dataset listing.' };
  }
  const subcategory = sanitizeField(m.subcategory || '', 80);
  const shortDescription = sanitizeField(m.shortDescription || '', 320);
  if (!shortDescription || shortDescription.length < 10) {
    return { valid: false, message: 'Short description must be at least 10 characters.' };
  }
  const detailedDescription = sanitizeField(m.detailedDescription || shortDescription, 5000);
  const intendedUseCases = sanitizeStringList(m.intendedUseCases, { maxItems: 20, maxLen: 160 });
  const industry = sanitizeField(m.industry || '', 100);
  const dataType = sanitizeField(m.dataType || '', 100);
  if (!dataType) {
    return { valid: false, message: 'Available recording/data type is required.' };
  }
  const languages = sanitizeStringList(m.languages, { maxItems: 40, maxLen: 60 });
  const geographicCoverage = sanitizeField(m.geographicCoverage || '', 160);
  const availableSampleSize = sanitizeField(m.availableSampleSize || '', 120);
  const datasetFormat = sanitizeField(m.datasetFormat || '', 160);
  const qualityInfo = sanitizeField(m.qualityInfo || '', 1000);
  const customizationAvailable = Boolean(m.customizationAvailable ?? true);
  const typicalEngagement = sanitizeField(m.typicalEngagement || '', 300);
  const pricingMode = m.pricingMode === 'indicative' ? 'indicative' : 'price_on_request';
  const indicativePriceLabel =
    pricingMode === 'indicative' ? sanitizeField(m.indicativePriceLabel || '', 120) : '';
  const sampleAvailable = Boolean(m.sampleAvailable);
  const inquiryRequirements = sanitizeField(m.inquiryRequirements || '', 600);
  const status = sanitizeField(m.status || 'Draft', 24);
  if (!DATASET_STATUSES.includes(status)) {
    return { valid: false, message: `Invalid listing status. Allowed: ${DATASET_STATUSES.join(', ')}.` };
  }

  return {
    valid: true,
    data: {
      title,
      slug,
      categoryId,
      categoryName,
      subcategory,
      shortDescription,
      detailedDescription,
      intendedUseCases,
      industry,
      dataType,
      languages,
      geographicCoverage,
      availableSampleSize,
      datasetFormat,
      qualityInfo,
      customizationAvailable,
      typicalEngagement,
      pricingMode,
      indicativePriceLabel,
      sampleAvailable,
      inquiryRequirements,
      status,
    },
  };
}

export function sanitizeClientDataset(ds) {
  return {
    id: ds.id,
    title: ds.title || '',
    slug: ds.slug || '',
    categoryId: ds.categoryId || '',
    categoryName: ds.categoryName || '',
    subcategory: ds.subcategory || '',
    shortDescription: ds.shortDescription || '',
    detailedDescription: ds.detailedDescription || '',
    intendedUseCases: Array.isArray(ds.intendedUseCases) ? ds.intendedUseCases : [],
    industry: ds.industry || '',
    dataType: ds.dataType || '',
    languages: Array.isArray(ds.languages) ? ds.languages : [],
    geographicCoverage: ds.geographicCoverage || '',
    availableSampleSize: ds.availableSampleSize || '',
    datasetFormat: ds.datasetFormat || '',
    qualityInfo: ds.qualityInfo || '',
    customizationAvailable: Boolean(ds.customizationAvailable),
    typicalEngagement: ds.typicalEngagement || '',
    pricingMode: ds.pricingMode || 'price_on_request',
    indicativePriceLabel: ds.pricingMode === 'indicative' ? ds.indicativePriceLabel || '' : '',
    sampleAvailable: Boolean(ds.sampleAvailable),
    inquiryRequirements: ds.inquiryRequirements || '',
    status: ds.status || 'Published',
    publishedAt: ds.publishedAt || ds.createdAt || '',
    updatedAt: ds.updatedAt || '',
  };
}

export function sanitizeClientSample(sample) {
  return {
    id: sample.id,
    datasetId: sample.datasetId || '',
    datasetTitle: sample.datasetTitle || '',
    categoryId: sample.categoryId || '',
    categoryName: sample.categoryName || '',
    title: sample.title || '',
    description: sample.description || '',
    mediaType: sample.mediaType || '',
    extension: sample.extension || '',
    fileSizeBytes: Number(sample.fileSizeBytes || 0),
    durationLabel: sample.durationLabel || '',
    resolutionLabel: sample.resolutionLabel || '',
    language: sample.language || '',
    previewAvailable: Boolean(sample.storageObjectKey && sample.status === 'Published'),
    status: sample.status || 'Published',
    updatedAt: sample.updatedAt || '',
  };
}

export function sanitizeClientInquiry(inq) {
  return {
    id: inq.id,
    inquiryRef: inq.inquiryRef || inq.id,
    clientUid: inq.clientUid,
    organization: inq.organization || '',
    contactPerson: inq.contactPerson || '',
    contactEmail: inq.contactEmail || '',
    contactMobile: inq.contactMobile || '',
    inquiryType: inq.inquiryType || 'Specific Dataset',
    datasetId: inq.datasetId || '',
    datasetTitle: inq.datasetTitle || '',
    categoryName: inq.categoryName || '',
    expectedDataVolume: inq.expectedDataVolume || '',
    recordingHoursOrQuantity: inq.recordingHoursOrQuantity || '',
    geographicRequirements: inq.geographicRequirements || '',
    languageRequirements: inq.languageRequirements || '',
    intendedUse: inq.intendedUse || '',
    customizationRequirements: inq.customizationRequirements || '',
    additionalDetails: inq.additionalDetails || '',
    requestedTimeline: inq.requestedTimeline || '',
    status: inq.status || 'New',
    latestQuotationId: inq.latestQuotationId || '',
    latestMeetingId: inq.latestMeetingId || '',
    timeline: Array.isArray(inq.timeline) ? inq.timeline : [],
    createdAt: inq.createdAt || '',
    updatedAt: inq.updatedAt || '',
  };
}

/**
 * Transparent, deterministic quotation calculation engine.
 * Never invents GST/tax rates — taxRatePercent defaults to 0 unless explicitly configured.
 */
export function calculateQuotationTotals({
  lineItems = [],
  discountType = 'none',
  discountValue = 0,
  taxRatePercent = 0,
  taxLabel = '',
}) {
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    return { valid: false, message: 'At least one quotation line item is required.' };
  }
  const normalizedItems = [];
  let subtotal = 0;

  for (let i = 0; i < Math.min(lineItems.length, 50); i += 1) {
    const item = lineItems[i];
    if (!item || typeof item !== 'object') continue;
    const description = sanitizeField(item.description || item.title || '', 240);
    const unit = sanitizeField(item.unit || 'Hours', 40);
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    if (!description) {
      return { valid: false, message: `Line item #${i + 1} requires a description.` };
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { valid: false, message: `Line item #${i + 1} requires a positive quantity.` };
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return { valid: false, message: `Line item #${i + 1} requires a valid non-negative unit price.` };
    }
    const lineTotal = roundMoney(quantity * unitPrice);
    subtotal = roundMoney(subtotal + lineTotal);
    normalizedItems.push({
      id: sanitizeField(item.id || `li_${i + 1}`, 40),
      description,
      quantity: roundMoney(quantity),
      unit,
      unitPrice: roundMoney(unitPrice),
      lineTotal,
    });
  }

  const dType = ['percent', 'fixed', 'none'].includes(discountType) ? discountType : 'none';
  const rawDisc = Math.max(0, Number(discountValue) || 0);
  let discountAmount = 0;
  if (dType === 'percent') {
    const cappedPct = Math.min(100, rawDisc);
    discountAmount = roundMoney((subtotal * cappedPct) / 100);
  } else if (dType === 'fixed') {
    discountAmount = roundMoney(Math.min(subtotal, rawDisc));
  }

  const taxableAmount = roundMoney(Math.max(0, subtotal - discountAmount));
  const safeTaxRate = Math.max(0, Math.min(100, Number(taxRatePercent) || 0));
  const taxAmount = safeTaxRate > 0 ? roundMoney((taxableAmount * safeTaxRate) / 100) : 0;
  const grandTotal = roundMoney(taxableAmount + taxAmount);

  return {
    valid: true,
    lineItems: normalizedItems,
    subtotal,
    discountType: dType,
    discountValue: dType === 'none' ? 0 : roundMoney(rawDisc),
    discountAmount,
    taxableAmount,
    taxRatePercent: roundMoney(safeTaxRate),
    taxLabel: safeTaxRate > 0 ? sanitizeField(taxLabel || 'Configured Tax', 60) : '',
    taxAmount,
    grandTotal,
  };
}

export function isQuotationExpired(quotation, now = new Date()) {
  if (!quotation?.validUntil) return false;
  const raw = String(quotation.validUntil).trim();
  const endMs = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(`${raw}T23:59:59.999Z`) : Date.parse(raw);
  return Number.isFinite(endMs) && now.getTime() > endMs;
}

export function sanitizeClientQuotation(q, now = new Date()) {
  const expired = q.status === 'Sent' && isQuotationExpired(q, now);
  return {
    id: q.id,
    quotationRef: q.quotationRef || q.id,
    versionNumber: Number(q.versionNumber || 1),
    inquiryId: q.inquiryId || '',
    inquiryRef: q.inquiryRef || '',
    clientUid: q.clientUid,
    organization: q.organization || '',
    contactPerson: q.contactPerson || '',
    title: q.title || '',
    currency: q.currency || 'USD',
    lineItems: Array.isArray(q.lineItems) ? q.lineItems : [],
    subtotal: Number(q.subtotal || 0),
    discountType: q.discountType || 'none',
    discountValue: Number(q.discountValue || 0),
    discountAmount: Number(q.discountAmount || 0),
    taxableAmount: Number(q.taxableAmount || 0),
    taxRatePercent: Number(q.taxRatePercent || 0),
    taxLabel: q.taxLabel || '',
    taxAmount: Number(q.taxAmount || 0),
    grandTotal: Number(q.grandTotal || 0),
    deliveryMilestones: Array.isArray(q.deliveryMilestones) ? q.deliveryMilestones : [],
    estimatedDeliveryTimeline: q.estimatedDeliveryTimeline || '',
    scopeAndAssumptions: q.scopeAndAssumptions || '',
    exclusions: q.exclusions || '',
    paymentTermsInfo: q.paymentTermsInfo || '',
    validUntil: q.validUntil || '',
    status: expired ? 'Expired' : q.status,
    isExpired: expired,
    sentAt: q.sentAt || '',
    clientDecision: q.clientDecision || null,
    revisionHistory: Array.isArray(q.revisionHistory) ? q.revisionHistory : [],
    createdAt: q.createdAt || '',
    updatedAt: q.updatedAt || '',
  };
}

function formatMoneyLabel(currency, amount) {
  const code = String(currency || 'USD').toUpperCase();
  const formatted = Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${code} ${formatted}`;
}

/**
 * Handles all APPROVED CLIENT `/api/marketplace/*` routes.
 */
export async function handleMarketplaceClientRoutes({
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
  if (!pathname.startsWith('/api/marketplace')) return null;

  if (!firestore.configured && !deps.firestore) {
    return jsonResponse(
      { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Marketplace backend is not configured.' },
      503,
      request,
      env
    );
  }

  const clientAuth = await resolveApprovedClientAuthorization(caller, firestore);
  if (!clientAuth.authorized) {
    return jsonResponse(
      { ok: false, status: clientAuth.status, message: clientAuth.message },
      403,
      request,
      env
    );
  }

  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const adminNotifyEmail = String(env.CAREERS_ADMIN_NOTIFY_EMAIL || PUBLIC_SUPPORT_EMAIL).trim().toLowerCase();

  // 1. GET /api/marketplace/categories — Active Categories
  if (method === 'GET' && pathname === '/api/marketplace/categories') {
    const allCats = await firestore.listDocs('marketplace_categories', { pageSize: 100 });
    const active = allCats
      .filter((c) => c && c.status === 'Active')
      .sort((a, b) => Number(a.displayOrder || 10) - Number(b.displayOrder || 10) || String(a.name || '').localeCompare(String(b.name || '')));
    return jsonResponse({ ok: true, categories: active }, 200, request, env);
  }

  // 2. GET /api/marketplace/datasets — Paginated Published Dataset Listings
  if (method === 'GET' && pathname === '/api/marketplace/datasets') {
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const category = String(url.searchParams.get('category') || '').trim().toLowerCase();
    const industry = String(url.searchParams.get('industry') || '').trim().toLowerCase();
    const dataType = String(url.searchParams.get('dataType') || '').trim().toLowerCase();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 12);

    const all = await firestore.listDocs('marketplace_datasets', { pageSize: 200 });
    const published = all
      .filter((d) => d && d.status === 'Published')
      .map(sanitizeClientDataset);

    const facets = {
      categories: Array.from(new Set(published.map((d) => d.categoryName).filter(Boolean))).sort(),
      industries: Array.from(new Set(published.map((d) => d.industry).filter(Boolean))).sort(),
      dataTypes: Array.from(new Set(published.map((d) => d.dataType).filter(Boolean))).sort(),
    };

    const filtered = published
      .filter((d) => {
        if (search) {
          const hay = `${d.title} ${d.shortDescription} ${d.categoryName} ${d.subcategory} ${d.industry} ${d.dataType} ${(d.languages || []).join(' ')}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        if (category && category !== 'all' && d.categoryName.toLowerCase() !== category && d.categoryId.toLowerCase() !== category) {
          return false;
        }
        if (industry && industry !== 'all' && d.industry.toLowerCase() !== industry) return false;
        if (dataType && dataType !== 'all' && d.dataType.toLowerCase() !== dataType) return false;
        return true;
      })
      .sort((a, b) => String(b.publishedAt || b.updatedAt || '').localeCompare(String(a.publishedAt || a.updatedAt || '')));

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

    return jsonResponse(
      { ok: true, datasets: items, pagination: { page: safePage, pageSize, total, totalPages }, facets },
      200,
      request,
      env
    );
  }

  // 3. GET /api/marketplace/datasets/:slug — Single Published Dataset Detail + Published Samples Metadata
  const dsSlugMatch = method === 'GET' ? pathname.match(/^\/api\/marketplace\/datasets\/([a-zA-Z0-9_-]{2,100})$/) : null;
  if (dsSlugMatch) {
    const slugOrId = decodeURIComponent(dsSlugMatch[1]).toLowerCase();
    const all = await firestore.listDocs('marketplace_datasets', { pageSize: 200 });
    const found = all.find(
      (d) =>
        d &&
        d.status === 'Published' &&
        (String(d.slug || '').toLowerCase() === slugOrId || String(d.id || '').toLowerCase() === slugOrId)
    );
    if (!found) {
      return jsonResponse(
        { ok: false, status: 'DATASET_NOT_FOUND', message: 'Dataset listing is unavailable or not published.' },
        404,
        request,
        env
      );
    }
    const allSamples = await firestore.listDocs('marketplace_samples', { pageSize: 200 });
    const samples = allSamples
      .filter((s) => s && s.status === 'Published' && s.datasetId === found.id)
      .map(sanitizeClientSample);

    return jsonResponse(
      { ok: true, dataset: sanitizeClientDataset(found), samples },
      200,
      request,
      env
    );
  }

  // 4. GET /api/marketplace/samples — Authorized Paginated Sample Library (Published Only, Zero Raw B2 URLs)
  if (method === 'GET' && pathname === '/api/marketplace/samples') {
    const category = String(url.searchParams.get('category') || '').trim().toLowerCase();
    const datasetId = String(url.searchParams.get('datasetId') || '').trim();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 12);

    const [allDatasets, allSamples] = await Promise.all([
      firestore.listDocs('marketplace_datasets', { pageSize: 200 }),
      firestore.listDocs('marketplace_samples', { pageSize: 200 }),
    ]);
    const publishedDatasetIds = new Set(allDatasets.filter((d) => d && d.status === 'Published').map((d) => d.id));

    const visible = allSamples
      .filter((s) => s && s.status === 'Published' && (!s.datasetId || publishedDatasetIds.has(s.datasetId)))
      .filter((s) => {
        if (category && category !== 'all' && String(s.categoryName || '').toLowerCase() !== category) return false;
        if (datasetId && s.datasetId !== datasetId) return false;
        return true;
      })
      .map(sanitizeClientSample)
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

    const total = visible.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = visible.slice((safePage - 1) * pageSize, safePage * pageSize);

    return jsonResponse(
      { ok: true, samples: items, pagination: { page: safePage, pageSize, total, totalPages } },
      200,
      request,
      env
    );
  }

  // 5. GET /api/marketplace/samples/:sampleId/preview-url — Short-Lived Signed B2 Preview URL (<=180s) + Audit Log
  const samplePreviewMatch =
    method === 'GET' ? pathname.match(/^\/api\/marketplace\/samples\/([a-zA-Z0-9_-]{3,80})\/preview-url$/) : null;
  if (samplePreviewMatch) {
    const sampleId = samplePreviewMatch[1];
    if (!b2Cfg?.configured) {
      return jsonResponse(
        { ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Private Backblaze B2 sample storage is not configured.' },
        503,
        request,
        env
      );
    }

    const sample = await firestore.getDoc('marketplace_samples', sampleId);
    if (!sample || sample.status !== 'Published') {
      return jsonResponse(
        { ok: false, status: 'SAMPLE_NOT_FOUND', message: 'Sample preview is unavailable or not published.' },
        404,
        request,
        env
      );
    }

    if (sample.datasetId) {
      const ds = await firestore.getDoc('marketplace_datasets', sample.datasetId);
      if (!ds || ds.status !== 'Published') {
        return jsonResponse(
          { ok: false, status: 'DATASET_NOT_PUBLISHED', message: 'Associated dataset listing is not published.' },
          404,
          request,
          env
        );
      }
    }

    const objectKey = String(sample.storageObjectKey || '').trim();
    // Critical security invariant: NEVER sign production datasets (`datasets/`) or arbitrary keys!
    if (!objectKey.startsWith('marketplace/samples/') || objectKey.includes('..')) {
      return jsonResponse(
        { ok: false, status: 'INVALID_SAMPLE_KEY', message: 'Sample object key failed private sample storage prefix validation.' },
        400,
        request,
        env
      );
    }

    const rate = await checkEmailRateLimit({
      firestore,
      scopeKey: `sample_preview:${caller.uid}`,
      maxRequests: 40,
      windowSeconds: 900,
      now,
    });
    if (!rate.allowed) {
      return jsonResponse(
        { ok: false, status: 'RATE_LIMIT_EXCEEDED', message: 'Too many sample preview requests. Please wait a few minutes.' },
        429,
        request,
        env
      );
    }

    const signed = await signPresignedUrl({
      method: 'GET',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: sample.storageBucket || b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey,
      responseContentDisposition: 'inline',
      expiresInSeconds: SAMPLE_PREVIEW_URL_TTL_SECONDS,
      now,
    });

    await writeMarketplaceAuditLog(firestore, {
      action: 'MARKETPLACE_SAMPLE_PREVIEW_ISSUED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: clientAuth.isAdmin ? caller.role : 'corporate',
      targetType: 'marketplace_sample',
      targetId: sampleId,
      clientUid: caller.uid,
      summary: `Issued ${signed.expiresInSeconds}s signed B2 sample preview for ${sample.title}`,
      metadata: { datasetId: sample.datasetId || '', ttlSeconds: signed.expiresInSeconds },
      nowIso,
    });

    return jsonResponse(
      {
        ok: true,
        sampleId,
        title: sample.title,
        mediaType: sample.mediaType || ALLOWED_SAMPLE_FORMATS[sample.extension] || 'application/octet-stream',
        url: signed.url,
        expiresInSeconds: signed.expiresInSeconds,
        expiresAtIso: signed.expiresAtIso,
      },
      200,
      request,
      env
    );
  }

  // 6. GET /api/marketplace/inquiries — Client's Own Inquiries (Paginated, Internal Notes Stripped)
  if (method === 'GET' && pathname === '/api/marketplace/inquiries') {
    const statusFilter = String(url.searchParams.get('status') || '').trim();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 15);

    const all = await firestore.listDocs('client_inquiries', { pageSize: 500 });
    const own = all
      .filter((inq) => inq && inq.clientUid === caller.uid)
      .filter((inq) => !statusFilter || statusFilter === 'All' || inq.status === statusFilter)
      .map(sanitizeClientInquiry)
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

    const total = own.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = own.slice((safePage - 1) * pageSize, safePage * pageSize);

    return jsonResponse(
      { ok: true, inquiries: items, pagination: { page: safePage, pageSize, total, totalPages } },
      200,
      request,
      env
    );
  }

  // 7. POST /api/marketplace/inquiries — Submit Validated Client Inquiry (Idempotent + Decoupled Stage 2 Emails)
  if (method === 'POST' && pathname === '/api/marketplace/inquiries') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, 24 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const rate = await checkEmailRateLimit({
      firestore,
      scopeKey: `client_inquiry:${caller.uid}`,
      maxRequests: 15,
      windowSeconds: 900,
      now,
    });
    if (!rate.allowed) {
      return jsonResponse(
        { ok: false, status: 'RATE_LIMIT_EXCEEDED', message: 'Too many inquiries submitted recently. Please wait a few minutes.' },
        429,
        request,
        env
      );
    }

    const inquiryType = sanitizeField(body.inquiryType || 'Specific Dataset', 60);
    if (!INQUIRY_TYPES.includes(inquiryType)) {
      return jsonResponse(
        { ok: false, status: 'INVALID_INQUIRY_TYPE', message: `Invalid inquiry type. Allowed: ${INQUIRY_TYPES.join(', ')}.` },
        400,
        request,
        env
      );
    }

    const datasetId = sanitizeField(body.datasetId || '', 80);
    let datasetTitle = sanitizeField(body.datasetTitle || '', 160);
    let categoryName = sanitizeField(body.categoryName || '', 100);

    if (datasetId) {
      const ds = await firestore.getDoc('marketplace_datasets', datasetId);
      if (!ds || ds.status !== 'Published') {
        return jsonResponse(
          { ok: false, status: 'DATASET_NOT_FOUND', message: 'Selected dataset listing is not available.' },
          404,
          request,
          env
        );
      }
      datasetTitle = ds.title;
      categoryName = ds.categoryName || categoryName;
    }

    const expectedDataVolume = sanitizeField(body.expectedDataVolume || '', 140);
    const recordingHoursOrQuantity = sanitizeField(body.recordingHoursOrQuantity || '', 120);
    const geographicRequirements = sanitizeField(body.geographicRequirements || '', 200);
    const languageRequirements = sanitizeField(body.languageRequirements || '', 200);
    const intendedUse = sanitizeField(body.intendedUse || '', 400);
    const customizationRequirements = sanitizeField(body.customizationRequirements || '', 1000);
    const additionalDetails = sanitizeField(body.additionalDetails || '', 2000);
    const requestedTimeline = sanitizeField(body.requestedTimeline || '', 120);
    const idempotencyKey = sanitizeField(body.idempotencyKey || '', 96);

    if (!intendedUse && !additionalDetails) {
      return jsonResponse(
        { ok: false, status: 'INVALID_INQUIRY_DATA', message: 'Please provide your intended use case or project details.' },
        400,
        request,
        env
      );
    }

    // Duplicate prevention via idempotency key bound to caller.uid
    if (idempotencyKey) {
      const idemHash = (await sha256Hex(`inq:${caller.uid}:${idempotencyKey}`)).slice(0, 32);
      const existingLock = await firestore.getDoc('marketplace_audit_logs', `idem_inq_${idemHash}`).catch(() => null);
      if (existingLock?.targetId) {
        const existingInq = await firestore.getDoc('client_inquiries', existingLock.targetId).catch(() => null);
        if (existingInq && existingInq.clientUid === caller.uid) {
          return jsonResponse(
            {
              ok: true,
              deduplicated: true,
              inquiry: sanitizeClientInquiry(existingInq),
              message: 'This inquiry was already submitted.',
            },
            200,
            request,
            env
          );
        }
      }
    }

    const inquiryId = generateMarketplaceId('inq');
    const inquiryRef = `FZ-INQ-${now.getTime().toString(36).toUpperCase().slice(-6)}-${randomHex(2).toUpperCase()}`;
    const organization = sanitizeField(body.organization || clientAuth.profile.companyName || 'Corporate Client', 160);
    const contactPerson = sanitizeField(body.contactPerson || clientAuth.profile.contactPerson || caller.email, 120);
    const contactEmail = String(clientAuth.profile.businessEmail || caller.email || '').trim().toLowerCase();
    const contactMobile = sanitizeField(body.contactMobile || clientAuth.profile.mobile || '', 32);

    const inquiryDoc = {
      inquiryId,
      inquiryRef,
      clientUid: caller.uid,
      organization,
      contactPerson,
      contactEmail,
      contactMobile,
      inquiryType,
      datasetId,
      datasetTitle,
      categoryName: categoryName || inquiryType,
      expectedDataVolume,
      recordingHoursOrQuantity,
      geographicRequirements,
      languageRequirements,
      intendedUse,
      customizationRequirements,
      additionalDetails,
      requestedTimeline,
      status: 'New',
      internalNotes: [],
      timeline: [
        {
          status: 'New',
          label: 'Inquiry Submitted',
          actorRole: 'corporate',
          timestampIso: nowIso,
        },
      ],
      latestQuotationId: '',
      latestMeetingId: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const ops = [
      { type: 'create', collection: 'client_inquiries', docId: inquiryId, data: inquiryDoc },
    ];
    if (idempotencyKey) {
      const idemHash = (await sha256Hex(`inq:${caller.uid}:${idempotencyKey}`)).slice(0, 32);
      ops.push({
        type: 'create',
        collection: 'marketplace_audit_logs',
        docId: `idem_inq_${idemHash}`,
        data: {
          action: 'INQUIRY_IDEMPOTENCY_LOCK',
          actorUid: caller.uid,
          actorEmail: contactEmail,
          actorRole: 'corporate',
          targetType: 'client_inquiry',
          targetId: inquiryId,
          clientUid: caller.uid,
          summary: `Idempotency lock for ${inquiryRef}`,
          createdAtIso: nowIso,
        },
      });
    }

    try {
      await firestore.commitWrites(ops);
    } catch (err) {
      if (err?.code === 'FIRESTORE_PRECONDITION_CONFLICT' || err?.httpStatus === 409) {
        return jsonResponse(
          { ok: false, status: 'DUPLICATE_INQUIRY', message: 'Duplicate inquiry submission detected.' },
          409,
          request,
          env
        );
      }
      throw err;
    }

    // Decoupled Stage 2 emails (never undo saved inquiry on email provider failure!)
    let clientAck = { delivered: false, status: 'SKIPPED' };
    let adminAlert = { delivered: false, status: 'SKIPPED' };
    try {
      clientAck = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'client_inquiry_received',
        to: contactEmail,
        language: normalizeTemplateLanguage(body.language || 'en'),
        senderAlias: 'contact',
        variables: {
          contactPerson,
          organization,
          inquiryRef,
          inquiryCategory: categoryName || inquiryType,
          datasetTitle,
        },
        idempotencyKey: `inq_ack:${inquiryId}`,
        workflowRef: inquiryRef,
        actorUid: caller.uid,
        actorRole: 'corporate',
      });
    } catch {
      clientAck = { delivered: false, status: 'DELIVERY_ERROR' };
    }
    try {
      adminAlert = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'admin_client_inquiry_notification',
        to: adminNotifyEmail,
        language: 'en',
        senderAlias: 'no-reply',
        variables: {
          contactPerson,
          organization,
          clientEmail: contactEmail,
          inquiryRef,
          inquiryCategory: categoryName || inquiryType,
          datasetTitle: datasetTitle || 'Custom / General',
          expectedVolume: expectedDataVolume || recordingHoursOrQuantity || 'Not specified',
        },
        idempotencyKey: `inq_admin:${inquiryId}`,
        workflowRef: inquiryRef,
        actorUid: caller.uid,
        actorRole: 'corporate',
      });
    } catch {
      adminAlert = { delivered: false, status: 'DELIVERY_ERROR' };
    }

    return jsonResponse(
      {
        ok: true,
        inquiry: sanitizeClientInquiry({ id: inquiryId, ...inquiryDoc }),
        notificationStatus: {
          clientAckSent: Boolean(clientAck.delivered),
          clientAckStatus: clientAck.status || 'UNKNOWN',
          adminAlertSent: Boolean(adminAlert.delivered),
          adminAlertStatus: adminAlert.status || 'UNKNOWN',
        },
        message: `Inquiry ${inquiryRef} submitted successfully.`,
      },
      201,
      request,
      env
    );
  }

  // 8. GET /api/marketplace/quotations — Client's Own Published/Sent Quotations (No Drafts, No Cross-Client Access)
  if (method === 'GET' && pathname === '/api/marketplace/quotations') {
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 50, 15);
    const all = await firestore.listDocs('client_quotations', { pageSize: 500 });
    const own = all
      .filter((q) => q && q.clientUid === caller.uid && q.status !== 'Draft')
      .map((q) => sanitizeClientQuotation(q, now))
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

    const total = own.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = own.slice((safePage - 1) * pageSize, safePage * pageSize);

    return jsonResponse(
      { ok: true, quotations: items, pagination: { page: safePage, pageSize, total, totalPages } },
      200,
      request,
      env
    );
  }

  // 9. GET /api/marketplace/quotations/:quotationId — Single Client Quotation + Immutable Version History
  const qDetailMatch = method === 'GET' ? pathname.match(/^\/api\/marketplace\/quotations\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (qDetailMatch) {
    const quotationId = qDetailMatch[1];
    const q = await firestore.getDoc('client_quotations', quotationId);
    if (!q || q.status === 'Draft') {
      return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
    }
    if (q.clientUid !== caller.uid && !clientAuth.isAdmin) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN_QUOTATION', message: 'You do not have access to this quotation.' }, 403, request, env);
    }
    const allVersions = await firestore.listDocs('client_quotation_versions', { pageSize: 200 });
    const versions = allVersions
      .filter((v) => v && v.quotationId === quotationId)
      .sort((a, b) => Number(b.versionNumber || 0) - Number(a.versionNumber || 0));

    return jsonResponse(
      { ok: true, quotation: sanitizeClientQuotation(q, now), versions },
      200,
      request,
      env
    );
  }

  // 10. POST /api/marketplace/quotations/:quotationId/respond — Server-Recorded Accept / Reject / Clarification
  const qRespondMatch =
    method === 'POST' ? pathname.match(/^\/api\/marketplace\/quotations\/([a-zA-Z0-9_-]{3,80})\/respond$/) : null;
  if (qRespondMatch) {
    const quotationId = qRespondMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request, 16 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }

    const action = String(body.action || '').trim().toLowerCase();
    const confirmed = Boolean(body.confirmed);
    const comment = sanitizeField(body.comment || '', 1000);
    const expectedVersionNumber = Number(body.versionNumber || 0);

    if (!['accept', 'reject', 'clarification'].includes(action)) {
      return jsonResponse(
        { ok: false, status: 'INVALID_ACTION', message: 'Action must be accept, reject, or clarification.' },
        400,
        request,
        env
      );
    }
    if ((action === 'accept' || action === 'reject') && !confirmed) {
      return jsonResponse(
        { ok: false, status: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation is required to accept or reject a quotation.' },
        400,
        request,
        env
      );
    }
    if (action === 'clarification' && comment.length < 5) {
      return jsonResponse(
        { ok: false, status: 'COMMENT_REQUIRED', message: 'Please enter your clarification question (at least 5 characters).' },
        400,
        request,
        env
      );
    }

    const q = await firestore.getDoc('client_quotations', quotationId);
    if (!q || q.status === 'Draft') {
      return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
    }
    if (q.clientUid !== caller.uid) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN_QUOTATION', message: 'You cannot respond to another organization’s quotation.' },
        403,
        request,
        env
      );
    }
    if (expectedVersionNumber > 0 && Number(q.versionNumber || 1) !== expectedVersionNumber) {
      return jsonResponse(
        { ok: false, status: 'VERSION_MISMATCH', message: 'This quotation has been revised. Please refresh and review the latest version.' },
        409,
        request,
        env
      );
    }
    if (!['Sent', 'Clarification Requested'].includes(q.status)) {
      return jsonResponse(
        { ok: false, status: 'QUOTATION_NOT_RESPONDABLE', message: `Quotation status "${q.status}" cannot be changed.` },
        409,
        request,
        env
      );
    }
    if (isQuotationExpired(q, now)) {
      await firestore.setDoc('client_quotations', quotationId, { ...q, status: 'Expired', updatedAt: nowIso }).catch(() => {});
      return jsonResponse(
        { ok: false, status: 'QUOTATION_EXPIRED', message: 'This quotation has expired. Please request a revised quotation from FutureZar.' },
        410,
        request,
        env
      );
    }

    const nextQuoteStatus =
      action === 'accept' ? 'Accepted' : action === 'reject' ? 'Rejected' : 'Clarification Requested';
    const nextInquiryStatus =
      action === 'accept' ? 'Accepted' : action === 'reject' ? 'Rejected' : 'Requirements Clarification';

    const decisionRecord = {
      action: nextQuoteStatus,
      decidedByUid: caller.uid,
      decidedByEmail: caller.email || '',
      decidedAtIso: nowIso,
      versionNumber: Number(q.versionNumber || 1),
      comment,
      paymentProcessed: false,
      datasetAccessGranted: false,
    };

    const nextRevisionHistory = [
      ...(Array.isArray(q.revisionHistory) ? q.revisionHistory : []),
      {
        versionNumber: Number(q.versionNumber || 1),
        event: `CLIENT_${action.toUpperCase()}`,
        actorUid: caller.uid,
        actorRole: 'corporate',
        note: comment || `Client recorded ${nextQuoteStatus}.`,
        timestampIso: nowIso,
      },
    ];

    const commitOps = [
      {
        type: 'patch',
        collection: 'client_quotations',
        docId: quotationId,
        data: {
          status: nextQuoteStatus,
          clientDecision: decisionRecord,
          revisionHistory: nextRevisionHistory,
          updatedAt: nowIso,
        },
        ...(q._updateTime ? { updateTime: q._updateTime } : {}),
      },
    ];

    if (q.inquiryId) {
      const inq = await firestore.getDoc('client_inquiries', q.inquiryId).catch(() => null);
      if (inq) {
        commitOps.push({
          type: 'patch',
          collection: 'client_inquiries',
          docId: q.inquiryId,
          data: {
            status: nextInquiryStatus,
            timeline: [
              ...(Array.isArray(inq.timeline) ? inq.timeline : []),
              {
                status: nextInquiryStatus,
                label: `Client ${nextQuoteStatus} Quotation ${q.quotationRef} v${q.versionNumber}`,
                actorRole: 'corporate',
                timestampIso: nowIso,
              },
            ],
            updatedAt: nowIso,
          },
        });
      }
    }

    await firestore.commitWrites(commitOps);

    await writeMarketplaceAuditLog(firestore, {
      action: `QUOTATION_${action.toUpperCase()}`,
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'corporate',
      targetType: 'client_quotation',
      targetId: quotationId,
      clientUid: caller.uid,
      summary: `Client ${nextQuoteStatus} quotation ${q.quotationRef} v${q.versionNumber}`,
      metadata: { versionNumber: Number(q.versionNumber || 1), inquiryId: q.inquiryId || '' },
      nowIso,
    });

    // Decoupled notifications
    let adminNotify = { delivered: false, status: 'SKIPPED' };
    let clientNotify = { delivered: false, status: 'SKIPPED' };
    try {
      adminNotify = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'admin_quotation_response_notification',
        to: adminNotifyEmail,
        language: 'en',
        senderAlias: 'no-reply',
        variables: {
          contactPerson: q.contactPerson || clientAuth.profile.contactPerson,
          organization: q.organization || clientAuth.profile.companyName,
          quotationRef: q.quotationRef,
          versionNumber: String(q.versionNumber || 1),
          responseAction: nextQuoteStatus,
          clientComment: comment,
        },
        idempotencyKey: `qresp_admin:${quotationId}:v${q.versionNumber}:${action}`,
        workflowRef: q.quotationRef,
        actorUid: caller.uid,
        actorRole: 'corporate',
      });
    } catch {
      adminNotify = { delivered: false, status: 'DELIVERY_ERROR' };
    }
    try {
      clientNotify = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'client_quotation_response_confirmation',
        to: q.clientEmail || caller.email,
        language: 'en',
        senderAlias: 'no-reply',
        variables: {
          contactPerson: q.contactPerson || clientAuth.profile.contactPerson,
          quotationRef: q.quotationRef,
          versionNumber: String(q.versionNumber || 1),
          responseAction: nextQuoteStatus,
        },
        idempotencyKey: `qresp_client:${quotationId}:v${q.versionNumber}:${action}`,
        workflowRef: q.quotationRef,
        actorUid: caller.uid,
        actorRole: 'corporate',
      });
    } catch {
      clientNotify = { delivered: false, status: 'DELIVERY_ERROR' };
    }

    const updatedQuote = await firestore.getDoc('client_quotations', quotationId);
    return jsonResponse(
      {
        ok: true,
        quotation: sanitizeClientQuotation(updatedQuote, now),
        notificationStatus: {
          clientConfirmSent: Boolean(clientNotify.delivered),
          adminAlertSent: Boolean(adminNotify.delivered),
        },
        message:
          action === 'accept'
            ? `Quotation ${q.quotationRef} v${q.versionNumber} accepted. Payment processing and dataset delivery provisioning happen in the next commercial phase.`
            : `Your response (${nextQuoteStatus}) has been recorded for ${q.quotationRef}.`,
      },
      200,
      request,
      env
    );
  }

  return jsonResponse(
    { ok: false, status: 'NOT_FOUND', message: `Unsupported marketplace route: ${method} ${pathname}` },
    404,
    request,
    env
  );
}

/**
 * Handles all ADMIN / SUPER ADMIN `/api/admin/marketplace/*` routes.
 */
export async function handleMarketplaceAdminRoutes({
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
  if (!pathname.startsWith('/api/admin/marketplace')) return null;

  if (!isAdminCaller(caller)) {
    return jsonResponse(
      { ok: false, status: 'FORBIDDEN', message: 'Admin or Super Admin privileges are required.' },
      403,
      request,
      env
    );
  }
  if (!firestore.configured && !deps.firestore) {
    return jsonResponse(
      { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Firebase service account is not configured.' },
      503,
      request,
      env
    );
  }

  const nowIso = now.toISOString();
  const fetchImpl = deps.fetchImpl || fetch;
  const signPresignedUrl = deps.generateB2PresignedUrl || generateB2PresignedUrl;
  const checkB2Exists = deps.verifyB2ObjectExists || verifyB2ObjectExists;

  // --- CATEGORIES ---
  if (method === 'GET' && pathname === '/api/admin/marketplace/categories') {
    const all = await firestore.listDocs('marketplace_categories', { pageSize: 200 });
    all.sort((a, b) => Number(a.displayOrder || 10) - Number(b.displayOrder || 10));
    return jsonResponse({ ok: true, categories: all }, 200, request, env);
  }

  if (method === 'POST' && pathname === '/api/admin/marketplace/categories') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const check = validateMarketplaceCategoryInput(body);
    if (!check.valid) return jsonResponse({ ok: false, status: 'INVALID_CATEGORY', message: check.message }, 400, request, env);
    const catId = generateMarketplaceId('cat');
    const doc = { ...check.data, createdByUid: caller.uid, updatedByUid: caller.uid, createdAt: nowIso, updatedAt: nowIso };
    await firestore.setDoc('marketplace_categories', catId, doc);
    await writeMarketplaceAuditLog(firestore, {
      action: 'MARKETPLACE_CATEGORY_CREATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'marketplace_category',
      targetId: catId,
      summary: `Created marketplace category "${doc.name}"`,
      nowIso,
    });
    return jsonResponse({ ok: true, category: { id: catId, ...doc } }, 201, request, env);
  }

  const catPatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/marketplace\/categories\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (catPatchMatch) {
    const catId = catPatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const existing = await firestore.getDoc('marketplace_categories', catId);
    if (!existing) return jsonResponse({ ok: false, status: 'CATEGORY_NOT_FOUND', message: 'Category not found.' }, 404, request, env);
    const check = validateMarketplaceCategoryInput(body, { existing });
    if (!check.valid) return jsonResponse({ ok: false, status: 'INVALID_CATEGORY', message: check.message }, 400, request, env);
    const updated = { ...existing, ...check.data, updatedByUid: caller.uid, updatedAt: nowIso };
    delete updated.id;
    delete updated._updateTime;
    await firestore.setDoc('marketplace_categories', catId, updated);
    return jsonResponse({ ok: true, category: { id: catId, ...updated } }, 200, request, env);
  }

  // --- DATASETS ---
  if (method === 'GET' && pathname === '/api/admin/marketplace/datasets') {
    const statusFilter = String(url.searchParams.get('status') || '').trim();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);
    const all = await firestore.listDocs('marketplace_datasets', { pageSize: 200 });
    const filtered = all
      .filter((d) => {
        if (statusFilter && statusFilter !== 'All' && d.status !== statusFilter) return false;
        if (search && !`${d.title || ''} ${d.categoryName || ''} ${d.industry || ''} ${d.slug || ''}`.toLowerCase().includes(search)) return false;
        return true;
      })
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    return jsonResponse(
      {
        ok: true,
        datasets: filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
        pagination: { page: safePage, pageSize, total, totalPages },
        counts: {
          total: all.length,
          published: all.filter((d) => d.status === 'Published').length,
          draft: all.filter((d) => d.status === 'Draft').length,
          archived: all.filter((d) => d.status === 'Archived').length,
        },
      },
      200,
      request,
      env
    );
  }

  if (method === 'POST' && pathname === '/api/admin/marketplace/datasets') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const check = validateMarketplaceDatasetInput(body);
    if (!check.valid) return jsonResponse({ ok: false, status: 'INVALID_DATASET', message: check.message }, 400, request, env);
    const existingAll = await firestore.listDocs('marketplace_datasets', { pageSize: 200 });
    const takenSlugs = new Set(existingAll.map((d) => String(d.slug || '').toLowerCase()));
    let slug = check.data.slug;
    if (takenSlugs.has(slug)) slug = `${slug}-${randomHex(2)}`;

    const datasetId = generateMarketplaceId('ds');
    const doc = {
      ...check.data,
      slug,
      publishedAt: check.data.status === 'Published' ? nowIso : '',
      createdByUid: caller.uid,
      updatedByUid: caller.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await firestore.setDoc('marketplace_datasets', datasetId, doc);
    await writeMarketplaceAuditLog(firestore, {
      action: 'MARKETPLACE_DATASET_CREATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'marketplace_dataset',
      targetId: datasetId,
      summary: `Created marketplace listing "${doc.title}" (${doc.status})`,
      nowIso,
    });
    return jsonResponse({ ok: true, dataset: { id: datasetId, ...doc } }, 201, request, env);
  }

  const dsPatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/marketplace\/datasets\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (dsPatchMatch) {
    const datasetId = dsPatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const existing = await firestore.getDoc('marketplace_datasets', datasetId);
    if (!existing) return jsonResponse({ ok: false, status: 'DATASET_NOT_FOUND', message: 'Dataset not found.' }, 404, request, env);
    const check = validateMarketplaceDatasetInput(body, { existing });
    if (!check.valid) return jsonResponse({ ok: false, status: 'INVALID_DATASET', message: check.message }, 400, request, env);

    const updated = {
      ...existing,
      ...check.data,
      publishedAt: check.data.status === 'Published' ? existing.publishedAt || nowIso : existing.publishedAt || '',
      updatedByUid: caller.uid,
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;
    await firestore.setDoc('marketplace_datasets', datasetId, updated);
    await writeMarketplaceAuditLog(firestore, {
      action: existing.status !== updated.status ? `MARKETPLACE_DATASET_${updated.status.toUpperCase()}` : 'MARKETPLACE_DATASET_UPDATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'marketplace_dataset',
      targetId: datasetId,
      summary: `Updated dataset "${updated.title}" (${existing.status} -> ${updated.status})`,
      nowIso,
    });
    return jsonResponse({ ok: true, dataset: { id: datasetId, ...updated } }, 200, request, env);
  }

  // --- SAMPLES (PRIVATE BACKBLAZE B2 `marketplace/samples/...`) ---
  if (method === 'GET' && pathname === '/api/admin/marketplace/samples') {
    const all = await firestore.listDocs('marketplace_samples', { pageSize: 200 });
    all.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    return jsonResponse({ ok: true, samples: all }, 200, request, env);
  }

  if (method === 'POST' && pathname === '/api/admin/marketplace/samples/presign') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    if (!b2Cfg?.configured) {
      return jsonResponse({ ok: false, status: 'STORAGE_NOT_CONFIGURED', message: 'Backblaze B2 is not configured.' }, 503, request, env);
    }
    const datasetId = sanitizeField(body.datasetId || '', 80);
    const fileName = sanitizeField(body.fileName || '', 160);
    const fileSizeBytes = Number(body.fileSizeBytes || 0);
    const extMatch = fileName.toLowerCase().match(/\.([a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : '';
    const canonicalMime = ALLOWED_SAMPLE_FORMATS[ext];

    if (!datasetId || !canonicalMime) {
      return jsonResponse(
        { ok: false, status: 'INVALID_SAMPLE_FILE', message: `datasetId and supported file type (${Object.keys(ALLOWED_SAMPLE_FORMATS).join(', ')}) are required.` },
        400,
        request,
        env
      );
    }
    if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_SAMPLE_FILE_SIZE_BYTES) {
      return jsonResponse(
        { ok: false, status: 'INVALID_SAMPLE_SIZE', message: 'Sample file must be between 1 byte and 50 MB.' },
        400,
        request,
        env
      );
    }
    const ds = await firestore.getDoc('marketplace_datasets', datasetId);
    if (!ds) return jsonResponse({ ok: false, status: 'DATASET_NOT_FOUND', message: 'Target dataset not found.' }, 404, request, env);

    const objectKey = buildSafeMarketplaceSampleObjectKey({ datasetId, extension: ext });
    const signedPut = await signPresignedUrl({
      method: 'PUT',
      endpoint: b2Cfg.endpoint,
      region: b2Cfg.region,
      bucket: b2Cfg.bucket,
      keyId: b2Cfg.keyId,
      applicationKey: b2Cfg.applicationKey,
      objectKey,
      contentType: canonicalMime,
      expiresInSeconds: 600,
      now,
    });

    return jsonResponse(
      {
        ok: true,
        objectKey,
        bucket: b2Cfg.bucket,
        extension: ext,
        mediaType: canonicalMime,
        uploadUrl: signedPut.url,
        requiredHeaders: signedPut.requiredHeaders,
        expiresInSeconds: signedPut.expiresInSeconds,
      },
      200,
      request,
      env
    );
  }

  if (method === 'POST' && pathname === '/api/admin/marketplace/samples') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const datasetId = sanitizeField(body.datasetId || '', 80);
    const title = sanitizeField(body.title || '', 140);
    const description = sanitizeField(body.description || '', 800);
    const objectKey = sanitizeField(body.storageObjectKey || '', 260);
    const status = SAMPLE_STATUSES.includes(body.status) ? body.status : 'Published';

    if (!datasetId || !title) {
      return jsonResponse({ ok: false, status: 'INVALID_SAMPLE', message: 'datasetId and sample title are required.' }, 400, request, env);
    }
    const ds = await firestore.getDoc('marketplace_datasets', datasetId);
    if (!ds) return jsonResponse({ ok: false, status: 'DATASET_NOT_FOUND', message: 'Associated dataset not found.' }, 404, request, env);

    let verifiedSize = Number(body.fileSizeBytes || 0);
    let verifiedMime = sanitizeField(body.mediaType || '', 80);
    let ext = sanitizeField(body.extension || '', 12).toLowerCase();

    if (objectKey) {
      if (!objectKey.startsWith(`marketplace/samples/${datasetId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}/`)) {
        return jsonResponse({ ok: false, status: 'INVALID_SAMPLE_KEY', message: 'Sample storageObjectKey must be scoped to marketplace/samples/{datasetId}/.' }, 400, request, env);
      }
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
          return jsonResponse({ ok: false, status: 'SAMPLE_OBJECT_NOT_FOUND', message: 'Uploaded sample file was not found in Backblaze B2.' }, 400, request, env);
        }
        verifiedSize = head.sizeBytes || verifiedSize;
        verifiedMime = head.contentType || verifiedMime;
      }
      if (!ext) ext = objectKey.split('.').pop().toLowerCase();
    }

    const sampleId = generateMarketplaceId('smp');
    const doc = {
      datasetId,
      datasetTitle: ds.title || '',
      categoryId: ds.categoryId || '',
      categoryName: ds.categoryName || '',
      title,
      description,
      storageProvider: objectKey ? 'backblaze_b2' : '',
      storageBucket: objectKey ? b2Cfg?.bucket || '' : '',
      storageObjectKey: objectKey,
      extension: ext,
      mediaType: verifiedMime || ALLOWED_SAMPLE_FORMATS[ext] || '',
      fileSizeBytes: verifiedSize,
      durationLabel: sanitizeField(body.durationLabel || '', 60),
      resolutionLabel: sanitizeField(body.resolutionLabel || '', 60),
      language: sanitizeField(body.language || '', 60),
      status,
      createdByUid: caller.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('marketplace_samples', sampleId, doc);
    if (status === 'Published' && objectKey && !ds.sampleAvailable) {
      await firestore.setDoc('marketplace_datasets', datasetId, { ...ds, sampleAvailable: true, updatedAt: nowIso }).catch(() => {});
    }
    await writeMarketplaceAuditLog(firestore, {
      action: 'MARKETPLACE_SAMPLE_CREATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'marketplace_sample',
      targetId: sampleId,
      summary: `Created sample "${title}" for dataset ${datasetId}`,
      nowIso,
    });
    return jsonResponse({ ok: true, sample: { id: sampleId, ...doc } }, 201, request, env);
  }

  const samplePatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/marketplace\/samples\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (samplePatchMatch) {
    const sampleId = samplePatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const existing = await firestore.getDoc('marketplace_samples', sampleId);
    if (!existing) return jsonResponse({ ok: false, status: 'SAMPLE_NOT_FOUND', message: 'Sample not found.' }, 404, request, env);
    const nextStatus = body.status ? (SAMPLE_STATUSES.includes(body.status) ? body.status : existing.status) : existing.status;
    const updated = {
      ...existing,
      title: body.title ? sanitizeField(body.title, 140) : existing.title,
      description: body.description !== undefined ? sanitizeField(body.description, 800) : existing.description,
      durationLabel: body.durationLabel !== undefined ? sanitizeField(body.durationLabel, 60) : existing.durationLabel,
      resolutionLabel: body.resolutionLabel !== undefined ? sanitizeField(body.resolutionLabel, 60) : existing.resolutionLabel,
      status: nextStatus,
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;
    await firestore.setDoc('marketplace_samples', sampleId, updated);
    return jsonResponse({ ok: true, sample: { id: sampleId, ...updated } }, 200, request, env);
  }

  // --- ADMIN INQUIRIES ---
  if (method === 'GET' && pathname === '/api/admin/marketplace/inquiries') {
    const statusFilter = String(url.searchParams.get('status') || '').trim();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);
    const all = await firestore.listDocs('client_inquiries', { pageSize: 500 });
    const filtered = all
      .filter((inq) => {
        if (statusFilter && statusFilter !== 'All' && inq.status !== statusFilter) return false;
        if (search && !`${inq.inquiryRef || ''} ${inq.organization || ''} ${inq.contactPerson || ''} ${inq.contactEmail || ''} ${inq.datasetTitle || ''}`.toLowerCase().includes(search)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    return jsonResponse(
      { ok: true, inquiries: filtered.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages } },
      200,
      request,
      env
    );
  }

  const inqPatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/marketplace\/inquiries\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (inqPatchMatch) {
    const inquiryId = inqPatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const existing = await firestore.getDoc('client_inquiries', inquiryId);
    if (!existing) return jsonResponse({ ok: false, status: 'INQUIRY_NOT_FOUND', message: 'Inquiry not found.' }, 404, request, env);

    const nextStatus = body.status ? sanitizeField(body.status, 40) : existing.status;
    if (!INQUIRY_STATUSES.includes(nextStatus)) {
      return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: `Invalid inquiry status. Allowed: ${INQUIRY_STATUSES.join(', ')}.` }, 400, request, env);
    }
    const internalNote = sanitizeField(body.internalNote || '', 1500);
    const publicUpdate = sanitizeField(body.publicStatusNote || '', 400);

    const internalNotes = Array.isArray(existing.internalNotes) ? [...existing.internalNotes] : [];
    if (internalNote) {
      internalNotes.push({
        id: generateMarketplaceId('note'),
        text: internalNote,
        authorUid: caller.uid,
        authorEmail: caller.email || '',
        createdAtIso: nowIso,
      });
    }
    const timeline = Array.isArray(existing.timeline) ? [...existing.timeline] : [];
    if (nextStatus !== existing.status || publicUpdate) {
      timeline.push({
        status: nextStatus,
        label: publicUpdate || `Status updated to ${nextStatus}`,
        actorRole: caller.role,
        timestampIso: nowIso,
      });
    }

    const updated = { ...existing, status: nextStatus, internalNotes, timeline, updatedAt: nowIso };
    delete updated.id;
    delete updated._updateTime;
    await firestore.setDoc('client_inquiries', inquiryId, updated);
    await writeMarketplaceAuditLog(firestore, {
      action: 'CLIENT_INQUIRY_UPDATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'client_inquiry',
      targetId: inquiryId,
      clientUid: existing.clientUid,
      summary: `Inquiry ${existing.inquiryRef} updated (${existing.status} -> ${nextStatus})`,
      nowIso,
    });
    return jsonResponse({ ok: true, inquiry: { id: inquiryId, ...updated } }, 200, request, env);
  }

  // --- ADMIN QUOTATIONS (IMMUTABLE VERSIONING) ---
  if (method === 'GET' && pathname === '/api/admin/marketplace/quotations') {
    const statusFilter = String(url.searchParams.get('status') || '').trim();
    const page = clampInt(url.searchParams.get('page'), 1, 100, 1);
    const pageSize = clampInt(url.searchParams.get('pageSize'), 1, 100, 20);
    const all = await firestore.listDocs('client_quotations', { pageSize: 500 });
    const filtered = all
      .filter((q) => !statusFilter || statusFilter === 'All' || q.status === statusFilter)
      .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    return jsonResponse(
      { ok: true, quotations: filtered.slice((safePage - 1) * pageSize, safePage * pageSize), pagination: { page: safePage, pageSize, total, totalPages } },
      200,
      request,
      env
    );
  }

  if (method === 'POST' && pathname === '/api/admin/marketplace/quotations') {
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const inquiryId = sanitizeField(body.inquiryId || '', 80);
    if (!inquiryId) return jsonResponse({ ok: false, status: 'INVALID_INQUIRY_ID', message: 'inquiryId is required.' }, 400, request, env);
    const inquiry = await firestore.getDoc('client_inquiries', inquiryId);
    if (!inquiry) return jsonResponse({ ok: false, status: 'INQUIRY_NOT_FOUND', message: 'Associated inquiry not found.' }, 404, request, env);

    const calc = calculateQuotationTotals({
      lineItems: body.lineItems,
      discountType: body.discountType,
      discountValue: body.discountValue,
      taxRatePercent: body.taxRatePercent,
      taxLabel: body.taxLabel,
    });
    if (!calc.valid) return jsonResponse({ ok: false, status: 'INVALID_LINE_ITEMS', message: calc.message }, 400, request, env);

    const validUntil = sanitizeField(body.validUntil || '', 24);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) {
      return jsonResponse({ ok: false, status: 'INVALID_VALIDITY', message: 'Valid until date (YYYY-MM-DD) is required.' }, 400, request, env);
    }

    const quotationId = generateMarketplaceId('qte');
    const quotationRef = `FZ-QTE-${now.getTime().toString(36).toUpperCase().slice(-6)}-${randomHex(2).toUpperCase()}`;
    const doc = {
      quotationId,
      quotationRef,
      versionNumber: 1,
      inquiryId,
      inquiryRef: inquiry.inquiryRef || inquiryId,
      clientUid: inquiry.clientUid,
      clientEmail: inquiry.contactEmail || '',
      organization: inquiry.organization || '',
      contactPerson: inquiry.contactPerson || '',
      title: sanitizeField(body.title || `Quotation for ${inquiry.datasetTitle || inquiry.categoryName || 'Dataset Scope'}`, 160),
      currency: sanitizeField(body.currency || 'USD', 8).toUpperCase(),
      lineItems: calc.lineItems,
      subtotal: calc.subtotal,
      discountType: calc.discountType,
      discountValue: calc.discountValue,
      discountAmount: calc.discountAmount,
      taxableAmount: calc.taxableAmount,
      taxRatePercent: calc.taxRatePercent,
      taxLabel: calc.taxLabel,
      taxAmount: calc.taxAmount,
      grandTotal: calc.grandTotal,
      deliveryMilestones: sanitizeStringList(body.deliveryMilestones, { maxItems: 20, maxLen: 240 }),
      estimatedDeliveryTimeline: sanitizeField(body.estimatedDeliveryTimeline || '', 160),
      scopeAndAssumptions: sanitizeField(body.scopeAndAssumptions || '', 3000),
      exclusions: sanitizeField(body.exclusions || '', 1500),
      paymentTermsInfo: sanitizeField(body.paymentTermsInfo || '', 1000),
      validUntil,
      status: 'Draft',
      sentAt: '',
      clientDecision: null,
      revisionHistory: [
        { versionNumber: 1, event: 'DRAFT_CREATED', actorUid: caller.uid, actorRole: caller.role, note: 'Initial draft created.', timestampIso: nowIso },
      ],
      createdByUid: caller.uid,
      createdByEmail: caller.email || '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await firestore.setDoc('client_quotations', quotationId, doc);
    await writeMarketplaceAuditLog(firestore, {
      action: 'QUOTATION_DRAFT_CREATED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'client_quotation',
      targetId: quotationId,
      clientUid: inquiry.clientUid,
      summary: `Created Draft quotation ${quotationRef} v1 for ${inquiry.inquiryRef}`,
      nowIso,
    });
    return jsonResponse({ ok: true, quotation: { id: quotationId, ...doc } }, 201, request, env);
  }

  const qPatchMatch =
    method === 'PATCH' ? pathname.match(/^\/api\/admin\/marketplace\/quotations\/([a-zA-Z0-9_-]{3,80})$/) : null;
  if (qPatchMatch) {
    const quotationId = qPatchMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const existing = await firestore.getDoc('client_quotations', quotationId);
    if (!existing) return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
    // Security invariant: NEVER silently mutate a previously sent quotation!
    if (existing.status !== 'Draft') {
      return jsonResponse(
        {
          ok: false,
          status: 'IMMUTABLE_SENT_QUOTATION',
          message: 'Previously sent quotations are immutable. Create a new revision (/revise) instead.',
        },
        409,
        request,
        env
      );
    }

    const calc = calculateQuotationTotals({
      lineItems: body.lineItems ?? existing.lineItems,
      discountType: body.discountType ?? existing.discountType,
      discountValue: body.discountValue ?? existing.discountValue,
      taxRatePercent: body.taxRatePercent ?? existing.taxRatePercent,
      taxLabel: body.taxLabel ?? existing.taxLabel,
    });
    if (!calc.valid) return jsonResponse({ ok: false, status: 'INVALID_LINE_ITEMS', message: calc.message }, 400, request, env);

    const updated = {
      ...existing,
      title: body.title ? sanitizeField(body.title, 160) : existing.title,
      currency: body.currency ? sanitizeField(body.currency, 8).toUpperCase() : existing.currency,
      lineItems: calc.lineItems,
      subtotal: calc.subtotal,
      discountType: calc.discountType,
      discountValue: calc.discountValue,
      discountAmount: calc.discountAmount,
      taxableAmount: calc.taxableAmount,
      taxRatePercent: calc.taxRatePercent,
      taxLabel: calc.taxLabel,
      taxAmount: calc.taxAmount,
      grandTotal: calc.grandTotal,
      deliveryMilestones: body.deliveryMilestones !== undefined ? sanitizeStringList(body.deliveryMilestones, { maxItems: 20, maxLen: 240 }) : existing.deliveryMilestones,
      estimatedDeliveryTimeline: body.estimatedDeliveryTimeline !== undefined ? sanitizeField(body.estimatedDeliveryTimeline, 160) : existing.estimatedDeliveryTimeline,
      scopeAndAssumptions: body.scopeAndAssumptions !== undefined ? sanitizeField(body.scopeAndAssumptions, 3000) : existing.scopeAndAssumptions,
      exclusions: body.exclusions !== undefined ? sanitizeField(body.exclusions, 1500) : existing.exclusions,
      paymentTermsInfo: body.paymentTermsInfo !== undefined ? sanitizeField(body.paymentTermsInfo, 1000) : existing.paymentTermsInfo,
      validUntil: body.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(body.validUntil) ? body.validUntil : existing.validUntil,
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;
    await firestore.setDoc('client_quotations', quotationId, updated);
    return jsonResponse({ ok: true, quotation: { id: quotationId, ...updated } }, 200, request, env);
  }

  // POST /api/admin/marketplace/quotations/:quotationId/send — Publish Immutable Version Snapshot + Notify Client
  const qSendMatch =
    method === 'POST' ? pathname.match(/^\/api\/admin\/marketplace\/quotations\/([a-zA-Z0-9_-]{3,80})\/send$/) : null;
  if (qSendMatch) {
    const quotationId = qSendMatch[1];
    const existing = await firestore.getDoc('client_quotations', quotationId);
    if (!existing) return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
    if (existing.status !== 'Draft') {
      return jsonResponse({ ok: false, status: 'ALREADY_SENT', message: `Quotation is currently "${existing.status}" and cannot be re-sent as Draft.` }, 409, request, env);
    }
    if (isQuotationExpired(existing, now)) {
      return jsonResponse({ ok: false, status: 'EXPIRED_VALIDITY', message: 'Update Valid Until to a future date before sending.' }, 400, request, env);
    }

    const versionNumber = Number(existing.versionNumber || 1);
    const snapshotId = `${quotationId}_v${versionNumber}`;
    const snapshotDoc = {
      snapshotId,
      quotationId,
      quotationRef: existing.quotationRef,
      versionNumber,
      inquiryId: existing.inquiryId,
      clientUid: existing.clientUid,
      title: existing.title,
      currency: existing.currency,
      lineItems: existing.lineItems,
      subtotal: existing.subtotal,
      discountType: existing.discountType,
      discountValue: existing.discountValue,
      discountAmount: existing.discountAmount,
      taxableAmount: existing.taxableAmount,
      taxRatePercent: existing.taxRatePercent,
      taxLabel: existing.taxLabel,
      taxAmount: existing.taxAmount,
      grandTotal: existing.grandTotal,
      deliveryMilestones: existing.deliveryMilestones,
      estimatedDeliveryTimeline: existing.estimatedDeliveryTimeline,
      scopeAndAssumptions: existing.scopeAndAssumptions,
      exclusions: existing.exclusions,
      paymentTermsInfo: existing.paymentTermsInfo,
      validUntil: existing.validUntil,
      sentByUid: caller.uid,
      sentByEmail: caller.email || '',
      sentAtIso: nowIso,
    };

    const nextHistory = [
      ...(Array.isArray(existing.revisionHistory) ? existing.revisionHistory : []),
      { versionNumber, event: 'SENT_TO_CLIENT', actorUid: caller.uid, actorRole: caller.role, note: `Published version v${versionNumber} to client.`, timestampIso: nowIso },
    ];

    const ops = [
      { type: 'create', collection: 'client_quotation_versions', docId: snapshotId, data: snapshotDoc },
      {
        type: 'patch',
        collection: 'client_quotations',
        docId: quotationId,
        data: { status: 'Sent', sentAt: nowIso, revisionHistory: nextHistory, updatedAt: nowIso },
      },
    ];

    if (existing.inquiryId) {
      const inq = await firestore.getDoc('client_inquiries', existing.inquiryId).catch(() => null);
      if (inq) {
        ops.push({
          type: 'patch',
          collection: 'client_inquiries',
          docId: existing.inquiryId,
          data: {
            status: 'Quote Sent',
            latestQuotationId: quotationId,
            timeline: [
              ...(Array.isArray(inq.timeline) ? inq.timeline : []),
              { status: 'Quote Sent', label: `Quotation ${existing.quotationRef} v${versionNumber} Sent`, actorRole: caller.role, timestampIso: nowIso },
            ],
            updatedAt: nowIso,
          },
        });
      }
    }

    await firestore.commitWrites(ops);
    await writeMarketplaceAuditLog(firestore, {
      action: 'QUOTATION_SENT',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'client_quotation',
      targetId: quotationId,
      clientUid: existing.clientUid,
      summary: `Sent quotation ${existing.quotationRef} v${versionNumber} (${formatMoneyLabel(existing.currency, existing.grandTotal)})`,
      nowIso,
    });

    let emailRes = { delivered: false, status: 'SKIPPED' };
    try {
      emailRes = await dispatchTransactionalEmail({
        env,
        firestore,
        fetchImpl,
        sleepImpl: deps.sleepImpl,
        now,
        templateKey: 'client_quotation_sent',
        to: existing.clientEmail,
        language: 'en',
        senderAlias: 'no-reply',
        variables: {
          contactPerson: existing.contactPerson || 'Client',
          organization: existing.organization || '',
          quotationRef: existing.quotationRef,
          versionNumber: String(versionNumber),
          totalLabel: formatMoneyLabel(existing.currency, existing.grandTotal),
          validUntil: existing.validUntil,
          inquiryRef: existing.inquiryRef || '',
        },
        idempotencyKey: `quote_sent:${quotationId}:v${versionNumber}`,
        workflowRef: existing.quotationRef,
        actorUid: caller.uid,
        actorRole: caller.role,
      });
    } catch {
      emailRes = { delivered: false, status: 'DELIVERY_ERROR' };
    }

    const updatedQuote = await firestore.getDoc('client_quotations', quotationId);
    return jsonResponse(
      {
        ok: true,
        quotation: updatedQuote,
        snapshotId,
        notificationStatus: { clientEmailSent: Boolean(emailRes.delivered), status: emailRes.status || 'UNKNOWN' },
      },
      200,
      request,
      env
    );
  }

  // POST /api/admin/marketplace/quotations/:quotationId/revise — Create New Editable Version While Preserving Prior Sent Snapshot
  const qReviseMatch =
    method === 'POST' ? pathname.match(/^\/api\/admin\/marketplace\/quotations\/([a-zA-Z0-9_-]{3,80})\/revise$/) : null;
  if (qReviseMatch) {
    const quotationId = qReviseMatch[1];
    let body;
    try {
      body = await parseBoundedJsonBody(request, 32 * 1024);
    } catch (err) {
      return jsonResponse({ ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message }, err?.httpStatus || 400, request, env);
    }
    const existing = await firestore.getDoc('client_quotations', quotationId);
    if (!existing) return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
    if (existing.status === 'Draft') {
      return jsonResponse({ ok: false, status: 'ALREADY_DRAFT', message: 'Quotation is already in Draft status and can be edited directly.' }, 409, request, env);
    }
    if (existing.status === 'Accepted') {
      return jsonResponse({ ok: false, status: 'ACCEPTED_QUOTATION_LOCKED', message: 'Accepted quotations cannot be revised in place.' }, 409, request, env);
    }

    const calc = calculateQuotationTotals({
      lineItems: body.lineItems ?? existing.lineItems,
      discountType: body.discountType ?? existing.discountType,
      discountValue: body.discountValue ?? existing.discountValue,
      taxRatePercent: body.taxRatePercent ?? existing.taxRatePercent,
      taxLabel: body.taxLabel ?? existing.taxLabel,
    });
    if (!calc.valid) return jsonResponse({ ok: false, status: 'INVALID_LINE_ITEMS', message: calc.message }, 400, request, env);

    const nextVersion = Number(existing.versionNumber || 1) + 1;
    const revisionNote = sanitizeField(body.revisionNote || `Revised from v${existing.versionNumber}`, 300);

    const updated = {
      ...existing,
      versionNumber: nextVersion,
      title: body.title ? sanitizeField(body.title, 160) : existing.title,
      currency: body.currency ? sanitizeField(body.currency, 8).toUpperCase() : existing.currency,
      lineItems: calc.lineItems,
      subtotal: calc.subtotal,
      discountType: calc.discountType,
      discountValue: calc.discountValue,
      discountAmount: calc.discountAmount,
      taxableAmount: calc.taxableAmount,
      taxRatePercent: calc.taxRatePercent,
      taxLabel: calc.taxLabel,
      taxAmount: calc.taxAmount,
      grandTotal: calc.grandTotal,
      deliveryMilestones: body.deliveryMilestones !== undefined ? sanitizeStringList(body.deliveryMilestones, { maxItems: 20, maxLen: 240 }) : existing.deliveryMilestones,
      estimatedDeliveryTimeline: body.estimatedDeliveryTimeline !== undefined ? sanitizeField(body.estimatedDeliveryTimeline, 160) : existing.estimatedDeliveryTimeline,
      scopeAndAssumptions: body.scopeAndAssumptions !== undefined ? sanitizeField(body.scopeAndAssumptions, 3000) : existing.scopeAndAssumptions,
      exclusions: body.exclusions !== undefined ? sanitizeField(body.exclusions, 1500) : existing.exclusions,
      paymentTermsInfo: body.paymentTermsInfo !== undefined ? sanitizeField(body.paymentTermsInfo, 1000) : existing.paymentTermsInfo,
      validUntil: body.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(body.validUntil) ? body.validUntil : existing.validUntil,
      status: 'Draft',
      clientDecision: null,
      revisionHistory: [
        ...(Array.isArray(existing.revisionHistory) ? existing.revisionHistory : []),
        { versionNumber: nextVersion, event: 'REVISION_DRAFT_CREATED', actorUid: caller.uid, actorRole: caller.role, note: revisionNote, timestampIso: nowIso },
      ],
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;

    await firestore.setDoc('client_quotations', quotationId, updated);
    await writeMarketplaceAuditLog(firestore, {
      action: 'QUOTATION_REVISED',
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      targetType: 'client_quotation',
      targetId: quotationId,
      clientUid: existing.clientUid,
      summary: `Created revision v${nextVersion} of ${existing.quotationRef} (prior v${existing.versionNumber} snapshot preserved)`,
      nowIso,
    });
    return jsonResponse({ ok: true, quotation: { id: quotationId, ...updated } }, 200, request, env);
  }

  // POST /api/admin/marketplace/quotations/:quotationId/withdraw — Withdraw or Expire Quotation
  const qWithdrawMatch =
    method === 'POST' ? pathname.match(/^\/api\/admin\/marketplace\/quotations\/([a-zA-Z0-9_-]{3,80})\/withdraw$/) : null;
  if (qWithdrawMatch) {
    const quotationId = qWithdrawMatch[1];
    const existing = await firestore.getDoc('client_quotations', quotationId);
    if (!existing) return jsonResponse({ ok: false, status: 'QUOTATION_NOT_FOUND', message: 'Quotation not found.' }, 404, request, env);
    if (existing.status === 'Accepted') {
      return jsonResponse({ ok: false, status: 'ACCEPTED_QUOTATION_LOCKED', message: 'Accepted quotations cannot be withdrawn.' }, 409, request, env);
    }
    const updated = {
      ...existing,
      status: 'Withdrawn',
      revisionHistory: [
        ...(Array.isArray(existing.revisionHistory) ? existing.revisionHistory : []),
        { versionNumber: Number(existing.versionNumber || 1), event: 'WITHDRAWN', actorUid: caller.uid, actorRole: caller.role, note: 'Withdrawn by Admin.', timestampIso: nowIso },
      ],
      updatedAt: nowIso,
    };
    delete updated.id;
    delete updated._updateTime;
    await firestore.setDoc('client_quotations', quotationId, updated);
    return jsonResponse({ ok: true, quotation: { id: quotationId, ...updated } }, 200, request, env);
  }

  return jsonResponse(
    { ok: false, status: 'NOT_FOUND', message: `Unsupported admin marketplace route: ${method} ${pathname}` },
    404,
    request,
    env
  );
}
