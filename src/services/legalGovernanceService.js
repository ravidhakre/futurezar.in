/**
 * FutureZar — Legal, Agreements & Compliance Frontend Service
 *
 * Connects the Legal Governance Center to `/api/admin/legal/*` on the
 * Cloudflare Worker backend. Honestly reports `backendConfigured: false`
 * if routes are not yet deployed — never fabricates compliance metrics or records.
 */

import { auth } from '../lib/firebase';
import { getOrCreateBrowserSessionId } from './accountSecurityService';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

export const AGREEMENT_CATEGORIES = [
  'Client Agreements',
  'Vendor Agreements',
  'Partner Agreements',
  'Customer Agreements',
  'Staff / Employee Agreements',
  'Candidate Agreements',
  'NDA & Confidentiality Agreements',
  'Data Processing Agreements (DPA)',
  'Custom Agreements',
];

export const AGREEMENT_DYNAMIC_VARIABLES = [
  { key: 'company_name', label: 'Company Name', sample: 'Kickstart Vision to Reality Pvt. Ltd. (FutureZar)' },
  { key: 'client_name', label: 'Client Name', sample: 'Acme Robotics Pvt. Ltd.' },
  { key: 'vendor_name', label: 'Vendor Name', sample: 'Apex Data Partners LLP' },
  { key: 'candidate_name', label: 'Candidate Name', sample: 'Aarav Sharma' },
  { key: 'registered_address', label: 'Registered Address', sample: 'Bengaluru, Karnataka, India' },
  { key: 'agreement_date', label: 'Agreement Date', sample: new Date().toISOString().slice(0, 10) },
  { key: 'effective_date', label: 'Effective Date', sample: new Date().toISOString().slice(0, 10) },
  { key: 'payment_terms', label: 'Payment Terms', sample: 'Net 15 days from verified invoice' },
  { key: 'project_name', label: 'Project Name', sample: 'Multimodal AI Data Collection' },
  { key: 'authorized_signatory', label: 'Authorized Signatory', sample: 'Authorized Director — FutureZar' },
];

export const LEGAL_POLICY_TYPES = [
  'Privacy Policy',
  'Terms & Conditions',
  'Website Terms of Use',
  'Cookie Policy',
  'Refund & Cancellation Policy',
  'Data Retention Policy',
  'Information Security Policy',
  'Acceptable Use Policy',
  'Vendor Policy',
  'Client Policy',
  'Candidate Policy',
  'Staff Policy',
];

export const POLICY_TARGET_PORTALS = [
  'Public Website',
  'Candidate Portal',
  'Client Portal',
  'Vendor Portal',
  'Staff Portal',
];

export const GRIEVANCE_CATEGORIES = [
  'Customer Grievances',
  'Candidate Grievances',
  'Vendor Grievances',
  'Staff Grievances',
  'Privacy / Data Protection Complaints',
  'Legal Notices',
  'Dispute Records',
];

function getBaseUrl() {
  return String(resolveVideoApiBaseUrl() || '')
    .trim()
    .replace(/\/+$/, '');
}

async function legalApi(path, { method = 'GET', body } = {}) {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      backendConfigured: false,
      status: 'NOT_CONFIGURED',
      message: 'Legal governance backend service is not configured in this environment.',
    };
  }
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error('Authenticated Legal or Super Admin session is required.');
  }
  const idToken = await currentUser.getIdToken();
  const sessionId = getOrCreateBrowserSessionId();

  const headers = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };
  if (sessionId) headers['X-Session-Id'] = sessionId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let resp;
  try {
    resp = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    return {
      ok: false,
      backendConfigured: false,
      status: 'BACKEND_UNREACHABLE',
      message: 'Legal governance backend service is temporarily unreachable.',
    };
  }

  const data = await resp.json().catch(() => ({}));
  if (resp.status === 404 && String(data?.message || '').toLowerCase().includes('unsupported route')) {
    return {
      ok: false,
      backendConfigured: false,
      status: 'ROUTE_NOT_DEPLOYED',
      message: 'Legal governance API endpoints are not yet deployed on this environment.',
    };
  }
  if (!resp.ok) {
    const err = new Error(data?.message || `Legal governance request failed (${resp.status}).`);
    err.code = data?.status || `HTTP_${resp.status}`;
    err.httpStatus = resp.status;
    throw err;
  }
  return { backendConfigured: true, ...data };
}

export function interpolateVariables(text = '', variables = {}) {
  return String(text || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    const val = variables?.[key];
    return val !== undefined && val !== null && String(val).trim() !== '' ? String(val) : match;
  });
}

export function escapeHtml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatSectionPrefix(style, index) {
  if (style === 'section') return `Section ${String.fromCharCode(65 + (index % 26))}.`;
  if (style === 'article') {
    const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV'];
    return `Article ${romans[index] || index + 1}.`;
  }
  return `${index + 1}.`;
}

/**
 * Opens a clean, printable A4 legal document window so Admins can save/download as PDF
 * directly via browser print-to-PDF without exposing private documents externally.
 */
export function openPrintableAgreementPdf(docModel, variables = {}) {
  if (typeof window === 'undefined') return;
  const resolve = (txt) => escapeHtml(interpolateVariables(txt, variables));
  const style = docModel?.design?.numberingStyle || 'numeric';
  const clausesHtml = (docModel?.clauses || [])
    .map((c, idx) => {
      const tableHtml =
        c?.table && (c.table.headers?.length || c.table.rows?.length)
          ? `<table style="width:100%;border-collapse:collapse;margin:10px 0 14px;font-size:12px;">
              ${
                c.table.headers?.length
                  ? `<thead><tr>${c.table.headers
                      .map(
                        (h) =>
                          `<th style="border:1px solid #cbd5e1;background:#f1f5f9;padding:6px 8px;text-align:left;">${resolve(h)}</th>`
                      )
                      .join('')}</tr></thead>`
                  : ''
              }
              <tbody>${(c.table.rows || [])
                .map(
                  (r) =>
                    `<tr>${(r || [])
                      .map((cell) => `<td style="border:1px solid #cbd5e1;padding:6px 8px;">${resolve(cell)}</td>`)
                      .join('')}</tr>`
                )
                .join('')}</tbody>
            </table>`
          : '';
      return `
        <section style="margin-bottom:16px;page-break-inside:avoid;">
          <h3 style="font-size:14px;font-weight:700;color:#0f172a;margin:0 0 6px;">
            ${escapeHtml(formatSectionPrefix(style, idx))} ${resolve(c.heading || 'Untitled Clause')}
          </h3>
          <p style="font-size:12.5px;line-height:1.65;color:#1e293b;white-space:pre-line;margin:0;">${resolve(c.body || '')}</p>
          ${tableHtml}
        </section>
      `;
    })
    .join('');

  const sigBlocksHtml = (docModel?.design?.signatureBlocks || [])
    .map(
      (b) => `
      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:14px;min-height:110px;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#475569;">${resolve(b.partyLabel)}</div>
        <div style="margin-top:34px;border-top:1px solid #334155;padding-top:6px;font-size:12.5px;font-weight:700;color:#0f172a;">${resolve(b.signatoryName)}</div>
        <div style="font-size:11.5px;color:#475569;">${resolve(b.title)}</div>
        ${b.requireDate !== false ? '<div style="margin-top:8px;font-size:11px;color:#64748b;">Date: ______________________</div>' : ''}
      </div>`
    )
    .join('');

  const logoHtml = docModel?.design?.companyLogoUrl
    ? `<img src="${escapeHtml(docModel.design.companyLogoUrl)}" alt="Company Logo" style="max-height:48px;object-fit:contain;margin-bottom:8px;" />`
    : '';

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docModel?.title || 'FutureZar Agreement')}</title>
  <style>
    @page { size: A4; margin: 18mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; padding: 24px; }
  </style>
</head>
<body>
  <header style="border-bottom:2px solid #16324F;padding-bottom:12px;margin-bottom:18px;display:flex;justify-content:space-between;align-items:flex-end;">
    <div>
      ${logoHtml}
      <div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#159BD7;">${escapeHtml(docModel?.category || 'Legal Agreement')}</div>
      <h1 style="font-size:20px;margin:4px 0 0;color:#16324F;">${resolve(docModel?.title || 'Agreement Document')}</h1>
      ${docModel?.design?.headerText ? `<div style="font-size:11px;color:#475569;margin-top:4px;">${resolve(docModel.design.headerText)}</div>` : ''}
    </div>
    <div style="text-align:right;font-size:11px;color:#475569;">
      <div><strong>Version:</strong> v${escapeHtml(docModel?.versionNumber || '1.0')}</div>
      ${docModel?.effectiveDate ? `<div><strong>Effective:</strong> ${escapeHtml(docModel.effectiveDate)}</div>` : ''}
      ${docModel?.expiryDate ? `<div><strong>Expires:</strong> ${escapeHtml(docModel.expiryDate)}</div>` : ''}
    </div>
  </header>
  ${docModel?.preamble ? `<p style="font-size:12.5px;line-height:1.65;color:#1e293b;white-space:pre-line;margin-bottom:18px;">${resolve(docModel.preamble)}</p>` : ''}
  ${clausesHtml}
  ${
    sigBlocksHtml
      ? `<div style="margin-top:28px;page-break-inside:avoid;">
          <h3 style="font-size:13px;font-weight:700;text-transform:uppercase;color:#16324F;margin-bottom:10px;">Execution &amp; Signatories</h3>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;">${sigBlocksHtml}</div>
        </div>`
      : ''
  }
  ${docModel?.design?.footerText ? `<footer style="margin-top:28px;border-top:1px solid #e2e8f0;padding-top:10px;font-size:10.5px;color:#64748b;text-align:center;">${resolve(docModel.design.footerText)}</footer>` : ''}
</body>
</html>`;

  const w = window.open('', '_blank', 'noopener,noreferrer,width=920,height=780');
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 250);
}

// --- Overview & Monitoring ---
export const fetchLegalOverview = () => legalApi('/api/admin/legal/overview');

// --- Agreements & Templates ---
export const fetchLegalAgreements = () => legalApi('/api/admin/legal/agreements');
export const createAgreementTemplate = (payload) =>
  legalApi('/api/admin/legal/agreements', { method: 'POST', body: payload });
export const updateAgreementDraftVersion = (agreementId, versionId, payload) =>
  legalApi(`/api/admin/legal/agreements/${encodeURIComponent(agreementId)}/versions/${encodeURIComponent(versionId)}`, {
    method: 'PUT',
    body: payload,
  });
export const createAgreementNewVersion = (agreementId, payload) =>
  legalApi(`/api/admin/legal/agreements/${encodeURIComponent(agreementId)}/versions`, {
    method: 'POST',
    body: payload,
  });
export const duplicateAgreementTemplate = (agreementId) =>
  legalApi(`/api/admin/legal/agreements/${encodeURIComponent(agreementId)}/duplicate`, { method: 'POST' });
export const transitionAgreementVersionStatus = (agreementId, versionId, { status, notes }) =>
  legalApi(
    `/api/admin/legal/agreements/${encodeURIComponent(agreementId)}/versions/${encodeURIComponent(versionId)}/status`,
    { method: 'POST', body: { status, notes } }
  );

// --- Agreement Executions ---
export const fetchAgreementExecutions = () => legalApi('/api/admin/legal/executions');
export const sendAgreementForExecution = (payload) =>
  legalApi('/api/admin/legal/executions', { method: 'POST', body: payload });
export const updateAgreementExecutionStatus = (executionId, payload) =>
  legalApi(`/api/admin/legal/executions/${encodeURIComponent(executionId)}/status`, {
    method: 'POST',
    body: payload,
  });

// --- Legal Policies ---
export const fetchLegalPolicies = () => legalApi('/api/admin/legal/policies');
export const createLegalPolicy = (payload) =>
  legalApi('/api/admin/legal/policies', { method: 'POST', body: payload });
export const createLegalPolicyVersion = (policyId, payload) =>
  legalApi(`/api/admin/legal/policies/${encodeURIComponent(policyId)}/versions`, {
    method: 'POST',
    body: payload,
  });
export const transitionLegalPolicyVersionStatus = (policyId, versionId, status) =>
  legalApi(
    `/api/admin/legal/policies/${encodeURIComponent(policyId)}/versions/${encodeURIComponent(versionId)}/status`,
    { method: 'POST', body: { status } }
  );
export const recordLegalPolicyAcceptance = (policyId, payload) =>
  legalApi(`/api/admin/legal/policies/${encodeURIComponent(policyId)}/acceptances`, {
    method: 'POST',
    body: payload,
  });

// --- DPDP & Data Protection ---
export const fetchDpdpWorkspace = () => legalApi('/api/admin/legal/dpdp');
export const createDpdpRecord = (section, payload) =>
  legalApi(`/api/admin/legal/dpdp/${encodeURIComponent(section)}`, { method: 'POST', body: payload });
export const updateDpdpRecord = (section, recordId, payload) =>
  legalApi(`/api/admin/legal/dpdp/${encodeURIComponent(section)}/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    body: payload,
  });

// --- Grievances & Legal Notices ---
export const fetchLegalGrievances = () => legalApi('/api/admin/legal/grievances');
export const createLegalGrievance = (payload) =>
  legalApi('/api/admin/legal/grievances', { method: 'POST', body: payload });
export const updateLegalGrievance = (id, payload) =>
  legalApi(`/api/admin/legal/grievances/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload });
