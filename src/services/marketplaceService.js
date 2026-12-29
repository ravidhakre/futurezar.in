/**
 * FutureZar — Stage 4 Frontend Service Adapter
 * Client Dataset Marketplace, Private B2 Sample Library, Inquiries, Versioned Quotations & Calendly Meetings
 *
 * Security Invariants:
 * 1. NEVER holds Backblaze B2 credentials, Calendly API tokens, webhook secrets, or permanent B2 URLs.
 * 2. Authenticates every request with the active user's Firebase ID token (`Authorization: Bearer`).
 * 3. Sample file uploads (Admin) stream directly to private Backblaze B2 via short-lived presigned PUT URLs.
 * 4. Fails closed honestly when Worker API URL or external Calendly/B2/Email integrations are not configured.
 */

import { auth } from '../lib/firebase';
import { callUpdateSystemConfig } from './hrAndAdminService';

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

export const CONSULTATION_PURPOSE_OPTIONS = [
  { value: 'general_consultation', label: 'General Consultation' },
  { value: 'dataset_requirements', label: 'Dataset Requirements Discussion' },
  { value: 'pilot_collection', label: 'Pilot Collection Discussion' },
  { value: 'enterprise_program', label: 'Enterprise Program Discussion' },
  { value: 'quotation_clarification', label: 'Quotation Clarification' },
];

export function getMarketplaceApiBaseUrl() {
  if (typeof import.meta === 'undefined' || !import.meta.env) return '';
  const explicit = String(import.meta.env.VITE_API_BASE_URL || '').trim();
  const workerBase = String(import.meta.env.VITE_VIDEO_API_BASE_URL || '').trim();
  return (explicit || workerBase).replace(/\/+$/, '');
}

async function authedWorkerFetch(
  path,
  { method = 'GET', body = null, authInstance = auth, fetchImpl = fetch, apiBaseUrl = '' } = {}
) {
  const base = (apiBaseUrl || getMarketplaceApiBaseUrl()).replace(/\/+$/, '');
  if (!base) {
    return {
      ok: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Cloudflare Worker API URL is not configured in this build.',
    };
  }
  const user = authInstance?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    return {
      ok: false,
      status: 'UNAUTHENTICATED',
      message: 'Sign in with a verified FutureZar account to continue.',
    };
  }
  try {
    const token = await user.getIdToken();
    const resp = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch (err) {
    return {
      ok: false,
      status: 'NETWORK_ERROR',
      message: err?.message || 'Unable to reach FutureZar API right now.',
    };
  }
}

// ============================================================================
// CLIENT MARKETPLACE, SAMPLES, INQUIRIES, QUOTATIONS & MEETINGS
// ============================================================================
export function fetchClientMarketplaceCategories(opts = {}) {
  return authedWorkerFetch('/api/marketplace/categories', opts);
}

export function fetchClientMarketplaceDatasets({
  search = '',
  category = '',
  industry = '',
  dataType = '',
  page = 1,
  pageSize = 12,
  ...opts
} = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (search) p.set('search', search);
  if (category && category !== 'All') p.set('category', category);
  if (industry && industry !== 'All') p.set('industry', industry);
  if (dataType && dataType !== 'All') p.set('dataType', dataType);
  return authedWorkerFetch(`/api/marketplace/datasets?${p.toString()}`, opts);
}

export function fetchClientDatasetDetail(slug, opts = {}) {
  return authedWorkerFetch(`/api/marketplace/datasets/${encodeURIComponent(slug)}`, opts);
}

export function fetchClientMarketplaceSamples({ category = '', datasetId = '', page = 1, pageSize = 12, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (category && category !== 'All') p.set('category', category);
  if (datasetId) p.set('datasetId', datasetId);
  return authedWorkerFetch(`/api/marketplace/samples?${p.toString()}`, opts);
}

export function getClientSamplePreviewUrl(sampleId, opts = {}) {
  return authedWorkerFetch(`/api/marketplace/samples/${encodeURIComponent(sampleId)}/preview-url`, opts);
}

export function fetchClientInquiries({ status = '', page = 1, pageSize = 15, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'All') p.set('status', status);
  return authedWorkerFetch(`/api/marketplace/inquiries?${p.toString()}`, opts);
}

export function submitClientInquiry(payload, opts = {}) {
  return authedWorkerFetch('/api/marketplace/inquiries', { method: 'POST', body: payload, ...opts });
}

export function fetchClientQuotations({ page = 1, pageSize = 15, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  return authedWorkerFetch(`/api/marketplace/quotations?${p.toString()}`, opts);
}

export function fetchClientQuotationDetail(quotationId, opts = {}) {
  return authedWorkerFetch(`/api/marketplace/quotations/${encodeURIComponent(quotationId)}`, opts);
}

export function respondToClientQuotation(quotationId, payload, opts = {}) {
  return authedWorkerFetch(`/api/marketplace/quotations/${encodeURIComponent(quotationId)}/respond`, {
    method: 'POST',
    body: payload,
    ...opts,
  });
}

export function fetchClientMeetingConfig({ purpose = 'general_consultation', inquiryId = '', quotationId = '', ...opts } = {}) {
  const p = new URLSearchParams({ purpose });
  if (inquiryId) p.set('inquiryId', inquiryId);
  if (quotationId) p.set('quotationId', quotationId);
  return authedWorkerFetch(`/api/meetings/config?${p.toString()}`, opts);
}

export function fetchClientMeetings({ page = 1, pageSize = 15, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  return authedWorkerFetch(`/api/meetings?${p.toString()}`, opts);
}

export function cancelClientMeeting(meetingId, reason = '', opts = {}) {
  return authedWorkerFetch(`/api/meetings/${encodeURIComponent(meetingId)}/cancel`, {
    method: 'POST',
    body: { reason },
    ...opts,
  });
}

// ============================================================================
// ADMIN / SUPER ADMIN MARKETPLACE, SAMPLES, INQUIRIES, QUOTATIONS & MEETINGS
// ============================================================================
export function fetchAdminCategories(opts = {}) {
  return authedWorkerFetch('/api/admin/marketplace/categories', opts);
}
export function createAdminCategory(payload, opts = {}) {
  return authedWorkerFetch('/api/admin/marketplace/categories', { method: 'POST', body: payload, ...opts });
}
export function updateAdminCategory(categoryId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/categories/${encodeURIComponent(categoryId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}

export function fetchAdminDatasets({ status = '', search = '', page = 1, pageSize = 20, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'All') p.set('status', status);
  if (search) p.set('search', search);
  return authedWorkerFetch(`/api/admin/marketplace/datasets?${p.toString()}`, opts);
}
export function createAdminDataset(payload, opts = {}) {
  return authedWorkerFetch('/api/admin/marketplace/datasets', { method: 'POST', body: payload, ...opts });
}
export function updateAdminDataset(datasetId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/datasets/${encodeURIComponent(datasetId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}

export function fetchAdminSamples(opts = {}) {
  return authedWorkerFetch('/api/admin/marketplace/samples', opts);
}
export async function uploadAdminSampleFileToPrivateB2({ datasetId, file, fetchImpl = fetch, ...opts }) {
  const presign = await authedWorkerFetch('/api/admin/marketplace/samples/presign', {
    method: 'POST',
    body: { datasetId, fileName: file.name, fileSizeBytes: file.size },
    fetchImpl,
    ...opts,
  });
  if (!presign.ok || !presign.uploadUrl) return presign;

  const putResp = await fetchImpl(presign.uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': presign.mediaType || file.type || 'application/octet-stream',
      ...(presign.requiredHeaders || {}),
    },
    body: file,
  });
  if (!putResp.ok) {
    return { ok: false, status: 'B2_UPLOAD_FAILED', message: `Private sample upload failed (HTTP ${putResp.status}).` };
  }
  return {
    ok: true,
    storageObjectKey: presign.objectKey,
    extension: presign.extension,
    mediaType: presign.mediaType,
    fileSizeBytes: file.size,
  };
}
export function createAdminSample(payload, opts = {}) {
  return authedWorkerFetch('/api/admin/marketplace/samples', { method: 'POST', body: payload, ...opts });
}
export function updateAdminSample(sampleId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/samples/${encodeURIComponent(sampleId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}

export function fetchAdminInquiries({ status = '', search = '', page = 1, pageSize = 20, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'All') p.set('status', status);
  if (search) p.set('search', search);
  return authedWorkerFetch(`/api/admin/marketplace/inquiries?${p.toString()}`, opts);
}
export function updateAdminInquiry(inquiryId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/inquiries/${encodeURIComponent(inquiryId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}

export function fetchAdminQuotations({ status = '', page = 1, pageSize = 20, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'All') p.set('status', status);
  return authedWorkerFetch(`/api/admin/marketplace/quotations?${p.toString()}`, opts);
}
export function createAdminQuotation(payload, opts = {}) {
  return authedWorkerFetch('/api/admin/marketplace/quotations', { method: 'POST', body: payload, ...opts });
}
export function updateAdminDraftQuotation(quotationId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/quotations/${encodeURIComponent(quotationId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}
export function sendAdminQuotation(quotationId, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/quotations/${encodeURIComponent(quotationId)}/send`, {
    method: 'POST',
    body: {},
    ...opts,
  });
}
export function reviseAdminQuotation(quotationId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/quotations/${encodeURIComponent(quotationId)}/revise`, {
    method: 'POST',
    body: payload,
    ...opts,
  });
}
export function withdrawAdminQuotation(quotationId, opts = {}) {
  return authedWorkerFetch(`/api/admin/marketplace/quotations/${encodeURIComponent(quotationId)}/withdraw`, {
    method: 'POST',
    body: {},
    ...opts,
  });
}

export function fetchAdminMeetings({ status = '', search = '', dateFrom = '', dateTo = '', page = 1, pageSize = 20, ...opts } = {}) {
  const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (status && status !== 'ALL') p.set('status', status);
  if (search) p.set('search', search);
  if (dateFrom) p.set('dateFrom', dateFrom);
  if (dateTo) p.set('dateTo', dateTo);
  return authedWorkerFetch(`/api/admin/meetings?${p.toString()}`, opts);
}
export function fetchAdminMeetingsHealth(opts = {}) {
  return authedWorkerFetch('/api/admin/meetings/health', opts);
}
export function updateAdminMeeting(meetingId, payload, opts = {}) {
  return authedWorkerFetch(`/api/admin/meetings/${encodeURIComponent(meetingId)}`, {
    method: 'PATCH',
    body: payload,
    ...opts,
  });
}
export function saveAdminCalendlyNonSecretSettings(settings) {
  return callUpdateSystemConfig('calendly_settings', {
    enabled: Boolean(settings.enabled),
    schedulingUrl: String(settings.schedulingUrl || '').trim(),
    salesEventTypeName: String(settings.salesEventTypeName || 'FutureZar AI Dataset Consultation').trim(),
    durationMinutes: Number(settings.durationMinutes || 30),
    purposeUrls: settings.purposeUrls || {},
    useBrandedReminders: Boolean(settings.useBrandedReminders),
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Opens a safe, HTML-escaped printable Quotation summary window so clients can save as PDF
 * using the browser's built-in Print-to-PDF without external paid dependencies.
 */
export function openPrintableQuotationPdf(quotation) {
  if (!quotation || typeof window === 'undefined') return;
  const esc = (v) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  const money = (n) =>
    `${esc(quotation.currency || 'USD')} ${Number(n || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const rowsHtml = (quotation.lineItems || [])
    .map(
      (item) =>
        `<tr><td>${esc(item.description)}</td><td>${esc(item.quantity)} ${esc(item.unit)}</td><td style="text-align:right">${money(item.unitPrice)}</td><td style="text-align:right">${money(item.lineTotal)}</td></tr>`
    )
    .join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(quotation.quotationRef)} v${esc(quotation.versionNumber)}</title>
  <style>body{font-family:Inter,Arial,sans-serif;color:#16324F;padding:32px;max-width:820px;margin:0 auto}h1{margin:0 0 6px}table{width:100%;border-collapse:collapse;margin:18px 0}th,td{border:1px solid #DCE5EE;padding:8px 10px;font-size:13px}th{background:#F5F8FA;text-align:left}.meta{display:flex;justify-content:space-between;background:#F8FAFC;border:1px solid #E5EAF0;padding:14px;border-radius:10px;font-size:13px}.totals{width:320px;margin-left:auto}.note{font-size:12px;color:#475569;margin-top:14px;white-space:pre-line}</style></head>
  <body>
    <h1>FutureZar Commercial Quotation</h1>
    <div style="font-size:12px;color:#64748B;margin-bottom:16px">Managed by Kickstart Vision to Reality Private Limited • www.futurezar.ai</div>
    <div class="meta">
      <div><strong>Quotation Ref:</strong> ${esc(quotation.quotationRef)} (v${esc(quotation.versionNumber)})<br><strong>Status:</strong> ${esc(quotation.status)}<br><strong>Valid Until:</strong> ${esc(quotation.validUntil)}</div>
      <div><strong>Client:</strong> ${esc(quotation.organization)}<br><strong>Contact:</strong> ${esc(quotation.contactPerson)}<br><strong>Inquiry Ref:</strong> ${esc(quotation.inquiryRef || '—')}</div>
    </div>
    <h3>${esc(quotation.title)}</h3>
    <table><thead><tr><th>Item Description</th><th>Quantity</th><th style="text-align:right">Unit Price</th><th style="text-align:right">Total</th></tr></thead><tbody>${rowsHtml}</tbody></table>
    <table class="totals">
      <tr><td>Subtotal</td><td style="text-align:right">${money(quotation.subtotal)}</td></tr>
      ${quotation.discountAmount > 0 ? `<tr><td>Discount</td><td style="text-align:right">-${money(quotation.discountAmount)}</td></tr>` : ''}
      ${quotation.taxAmount > 0 ? `<tr><td>${esc(quotation.taxLabel || 'Configured Tax')} (${esc(quotation.taxRatePercent)}%)</td><td style="text-align:right">${money(quotation.taxAmount)}</td></tr>` : ''}
      <tr><th>Grand Total</th><th style="text-align:right">${money(quotation.grandTotal)}</th></tr>
    </table>
    ${quotation.estimatedDeliveryTimeline ? `<div class="note"><strong>Estimated Delivery Timeline:</strong> ${esc(quotation.estimatedDeliveryTimeline)}</div>` : ''}
    ${quotation.scopeAndAssumptions ? `<div class="note"><strong>Scope &amp; Assumptions:</strong>\n${esc(quotation.scopeAndAssumptions)}</div>` : ''}
    ${quotation.exclusions ? `<div class="note"><strong>Exclusions:</strong>\n${esc(quotation.exclusions)}</div>` : ''}
    ${quotation.paymentTermsInfo ? `<div class="note"><strong>Informational Payment Terms:</strong>\n${esc(quotation.paymentTermsInfo)}</div>` : ''}
    <div class="note" style="margin-top:20px;color:#64748B">Note: This document is a commercial quotation only. Acceptance records scope agreement and does not represent payment settlement or automatic dataset delivery.</div>
  </body></html>`;

  const w = window.open('', '_blank', 'noopener,noreferrer');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => {
    try {
      w.print();
    } catch {
      // User can print manually
    }
  }, 250);
}
