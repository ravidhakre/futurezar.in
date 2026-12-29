/**
 * FutureZar — Email Template Design Studio Engine (Pure ESM — Shared by Worker & Frontend)
 *
 * Single Source of Truth for:
 * 1. Full-fidelity HTML preview and live transactional rendering with optional design overrides.
 * 2. Safe sample placeholder variables for all 41 templates (NEVER real tokens/OTPs/secrets).
 * 3. Strict XSS / HTML / URL / CSS sanitization (blocks <script>, javascript:, event handlers).
 * 4. Mandatory security protection for OTP, password reset, email verification & staff invite templates.
 * 5. Variable extraction, validation, and missing-translation detection across English & Hindi.
 */

import {
  EMAIL_TEMPLATE_CATALOG,
  PUBLIC_SUPPORT_EMAIL,
  PUBLIC_WEBSITE_DISPLAY,
  SENDER_IDENTITIES,
  escapeHtml,
  normalizeTemplateLanguage,
  renderEmailTemplate,
  sanitizeField,
  sanitizeHeaderText,
  validateSafeHttpsUrl,
} from './emailTemplates.js';

export const SECURITY_PROTECTED_VARS = Object.freeze([
  'otpCode',
  'verificationUrl',
  'resetUrl',
  'inviteUrl',
]);

export const FONT_FAMILY_OPTIONS = Object.freeze([
  { id: 'inter', label: 'Inter / Modern Sans', css: "Inter,'Segoe UI',Roboto,Helvetica,Arial,sans-serif" },
  { id: 'system', label: 'System UI Clean', css: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif" },
  { id: 'georgia', label: 'Editorial Serif (Georgia)', css: "Georgia,'Times New Roman',Times,serif" },
  { id: 'trebuchet', label: 'Humanist Sans (Trebuchet)', css: "'Trebuchet MS','Segoe UI',Helvetica,Arial,sans-serif" },
]);

export const DEFAULT_EMAIL_DESIGN_THEME = Object.freeze({
  brandName: 'FutureZar',
  logoUrl: '',
  headerTaglineEn: 'AI Training Data & Human Intelligence Platform',
  headerTaglineHi: 'वास्तविक दुनिया के AI के लिए ह्यूमन इंटेलिजेंस और डेटा प्लेटफ़ॉर्म',
  headerBadgeText: 'AI PLATFORM',
  headerBgFrom: '#071324',
  headerBgTo: '#0E436E',
  accentColor: '#159BD7',
  accentSecondary: '#FF8A35',
  outerBgColor: '#EEF4FA',
  cardBgColor: '#FFFFFF',
  textColor: '#334155',
  headingColor: '#0F243A',
  mutedTextColor: '#64748B',
  ctaBgColor: '#FF8A35',
  ctaTextColor: '#FFFFFF',
  footerBgColor: '#F4F8FC',
  fontFamily: 'inter',
  headingFontSize: 23,
  bodyFontSize: 14,
  contentPadding: 'comfortable', // compact | comfortable | spacious
  textAlign: 'left', // left | center
  footerCompanyEn: 'Managed by Kickstart Vision to Reality Private Limited • Hapur, Uttar Pradesh, India',
  footerCompanyHi: 'Kickstart Vision to Reality Private Limited द्वारा संचालित • हापुड़, उत्तर प्रदेश, भारत',
  footerSupportEmail: PUBLIC_SUPPORT_EMAIL,
  footerWebsiteUrl: PUBLIC_WEBSITE_DISPLAY,
  footerWebsiteLabel: 'www.futurezar.ai',
  socialLinks: [],
});

const SAMPLE_VAR_VALUES = Object.freeze({
  recipientName: 'Aarav Kulkarni',
  fullName: 'Aarav Kulkarni',
  ownerName: 'Vikram Sharma',
  businessName: 'Apex Data Ops LLP',
  contactPerson: 'Priya Nair',
  companyName: 'Nova Robotics Labs',
  organization: 'Nova Robotics Labs',
  customerName: 'Priya Nair',
  applicantName: 'Rohan Mehta',
  candidateName: 'Aarav Kulkarni',
  verificationUrl: 'https://www.futurezar.ai/preview/sample-verify-email',
  resetUrl: 'https://www.futurezar.ai/preview/sample-reset-password',
  inviteUrl: 'https://www.futurezar.ai/preview/sample-staff-invite',
  portalUrl: 'https://www.futurezar.ai/login',
  applicationRef: 'FZ-APP-2026-0108',
  inquiryRef: 'FZ-INQ-2026-0412',
  quotationRef: 'FZ-QT-2026-0091',
  orderRef: 'FZ-ORD-2026-0215',
  paymentRef: 'PAY-SAMPLE-904812',
  refundRef: 'RFD-SAMPLE-33102',
  withdrawalRef: 'WD-2026-0741',
  paymentReference: 'UTR-SAMPLE-88291044',
  otpCode: '000000',
  expiresMinutes: '10',
  expiresAtLabel: '72 hours (Sample Preview)',
  designation: 'Quality Analyst',
  department: 'Quality Assurance',
  inquiryType: 'Enterprise Dataset Inquiry',
  inquiryCategory: 'Household & Kitchen POV Video',
  inquirerEmail: 'sample.client@example.com',
  clientEmail: 'sample.client@example.com',
  applicantEmail: 'sample.applicant@example.com',
  messageSummary: 'Interested in licensing 250 hours of multi-angle annotated household activity datasets.',
  eventTitle: 'Monthly Payout Settlement Notice',
  summary: 'Sample summary showing how FutureZar Finance notifications appear to recipients.',
  meetingTitle: 'FutureZar Enterprise Dataset Consultation',
  scheduledTimeLabel: 'Thursday, 15 Jan 2027 at 4:00 PM IST',
  newTimeLabel: 'Friday, 16 Jan 2027 at 5:30 PM IST',
  timezone: 'Asia/Kolkata (IST)',
  jobTitle: 'Senior Computer Vision QA Reviewer',
  newStatus: 'Shortlisted for Technical Round',
  versionNumber: '2',
  totalLabel: '₹2,45,000 (Sample)',
  refundAmountLabel: '₹15,000 (Sample)',
  amountLabel: '₹4,500 (Sample)',
  validUntil: '30 Jan 2027',
  responseAction: 'Accepted',
  datasetTitle: 'Indian Kitchen POV Activity Dataset v2',
  panMasked: 'ABCDE****F',
  maskedAccountNumber: 'XXXXXXXX4821',
  kycStatus: 'Verified',
  reason: 'Sample administrative review note shown for preview purposes only.',
});

const VAR_DESCRIPTIONS = Object.freeze({
  recipientName: 'Recipient full name',
  fullName: 'User or contributor full name',
  ownerName: 'Vendor agency owner name',
  businessName: 'Vendor organization name',
  contactPerson: 'Corporate contact person name',
  companyName: 'Corporate organization name',
  organization: 'Client organization name',
  customerName: 'Meeting attendee name',
  applicantName: 'Job applicant full name',
  candidateName: 'Candidate full name',
  verificationUrl: 'Protected email verification link (required)',
  resetUrl: 'Protected password reset link (required)',
  inviteUrl: 'Protected single-use staff invitation link (required)',
  portalUrl: 'FutureZar portal sign-in link',
  otpCode: 'Protected one-time verification code (required)',
  expiresMinutes: 'OTP expiration window in minutes',
  expiresAtLabel: 'Expiration timestamp / duration label',
  designation: 'Assigned staff designation',
  department: 'Assigned staff department',
  applicationRef: 'Application reference number',
  inquiryRef: 'Inquiry reference number',
  quotationRef: 'Quotation reference number',
  orderRef: 'Order reference number',
  paymentRef: 'Payment transaction reference',
  refundRef: 'Refund reference number',
  withdrawalRef: 'Withdrawal request reference',
  paymentReference: 'Bank UTR / settlement reference',
  totalLabel: 'Formatted order/quotation total',
  amountLabel: 'Formatted payout/withdrawal amount',
  refundAmountLabel: 'Formatted refund amount',
  datasetTitle: 'Dataset product title',
  panMasked: 'Masked PAN number (never raw PAN)',
  maskedAccountNumber: 'Masked bank account number',
  kycStatus: 'KYC verification decision status',
  reason: 'Review / rejection / revocation reason',
});

export function sanitizeHexColor(val, fallback = '#16324F') {
  const s = String(val || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : fallback;
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function getTemplateAvailableVariables(templateKey) {
  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) return [];
  const seen = new Set();
  const list = [];
  for (const key of meta.requiredVars || []) {
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      key,
      token: `{{${key}}}`,
      required: true,
      securityProtected: SECURITY_PROTECTED_VARS.includes(key),
      description: VAR_DESCRIPTIONS[key] || `Dynamic ${key} value`,
      sampleValue: SAMPLE_VAR_VALUES[key] || `Sample ${key}`,
    });
  }
  return list;
}

export function generateSampleVariablesForTemplate(templateKey) {
  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) return {};
  const vars = {};
  for (const key of meta.requiredVars || []) {
    vars[key] = SAMPLE_VAR_VALUES[key] || `Sample ${key}`;
  }
  return vars;
}

export function extractTemplateVariablesFromText(text = '') {
  const found = new Set();
  const matches = String(text || '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g);
  for (const m of matches) {
    if (m[1]) found.add(m[1]);
  }
  return Array.from(found);
}

function interpolateEscapedText(templateText = '', vars = {}) {
  const raw = String(templateText || '');
  return escapeHtml(raw).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const val = vars[key];
    return val !== undefined && val !== null ? escapeHtml(String(val)) : '';
  });
}

function interpolatePlainText(templateText = '', vars = {}) {
  const raw = String(templateText || '');
  return raw.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    const val = vars[key];
    return val !== undefined && val !== null ? String(val) : '';
  });
}

function sanitizeBlock(rawBlock, idx = 0) {
  if (!rawBlock || typeof rawBlock !== 'object') return null;
  const allowedTypes = ['heading', 'paragraph', 'callout', 'button', 'image', 'divider', 'security_notice'];
  const type = allowedTypes.includes(rawBlock.type) ? rawBlock.type : 'paragraph';
  const id = sanitizeField(rawBlock.id || `blk_${idx}_${type}`, 48).replace(/[^a-zA-Z0-9_-]/g, '') || `blk_${idx}`;
  const align = ['left', 'center', 'right'].includes(rawBlock.align) ? rawBlock.align : 'left';
  const safeUrl = rawBlock.url ? validateSafeHttpsUrl(rawBlock.url, { allowEmpty: true }) || '' : '';
  const safeImageUrl = rawBlock.imageUrl ? validateSafeHttpsUrl(rawBlock.imageUrl, { allowEmpty: true }) || '' : '';
  return {
    id,
    type,
    text: sanitizeField(rawBlock.text || '', 1200),
    label: sanitizeField(rawBlock.label || '', 120),
    url: safeUrl,
    imageUrl: safeImageUrl,
    altText: sanitizeField(rawBlock.altText || '', 160),
    align,
    tone: ['info', 'warning', 'success', 'neutral'].includes(rawBlock.tone) ? rawBlock.tone : 'info',
    bgColor: rawBlock.bgColor ? sanitizeHexColor(rawBlock.bgColor, '#F8FBFF') : '',
    textColor: rawBlock.textColor ? sanitizeHexColor(rawBlock.textColor, '#16324F') : '',
  };
}

function sanitizeVariant(rawVariant) {
  if (!rawVariant || typeof rawVariant !== 'object') return null;
  const blocks = Array.isArray(rawVariant.blocks)
    ? rawVariant.blocks.slice(0, 16).map((b, i) => sanitizeBlock(b, i)).filter(Boolean)
    : [];
  return {
    enabled: Boolean(rawVariant.enabled),
    subject: sanitizeHeaderText(rawVariant.subject || '', 160),
    badge: sanitizeField(rawVariant.badge || '', 64),
    heading: sanitizeField(rawVariant.heading || '', 160),
    introParagraph: sanitizeField(rawVariant.introParagraph || '', 1200),
    ctaLabel: sanitizeField(rawVariant.ctaLabel || '', 64),
    ctaUrl: rawVariant.ctaUrl ? validateSafeHttpsUrl(rawVariant.ctaUrl, { allowEmpty: true }) || '' : '',
    footerNote: sanitizeField(rawVariant.footerNote || '', 400),
    useCustomBlocksOnly: Boolean(rawVariant.useCustomBlocksOnly),
    blocks,
  };
}

/**
 * Strips arbitrary HTML/JS, validates hex colors & HTTPS URLs, and normalizes design overrides.
 */
export function sanitizeEmailDesignOverride(raw = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const rawTheme = raw.theme && typeof raw.theme === 'object' ? raw.theme : {};
  const validFonts = FONT_FAMILY_OPTIONS.map((f) => f.id);
  const socialLinks = Array.isArray(rawTheme.socialLinks)
    ? rawTheme.socialLinks
        .slice(0, 5)
        .map((s) => ({
          label: sanitizeField(s?.label || '', 32),
          url: validateSafeHttpsUrl(s?.url || '', { allowEmpty: true }) || '',
        }))
        .filter((s) => s.label && s.url)
    : [];

  const theme = {
    brandName: sanitizeField(rawTheme.brandName || DEFAULT_EMAIL_DESIGN_THEME.brandName, 48),
    logoUrl: rawTheme.logoUrl ? validateSafeHttpsUrl(rawTheme.logoUrl, { allowEmpty: true }) || '' : '',
    headerTaglineEn: sanitizeField(rawTheme.headerTaglineEn || DEFAULT_EMAIL_DESIGN_THEME.headerTaglineEn, 120),
    headerTaglineHi: sanitizeField(rawTheme.headerTaglineHi || DEFAULT_EMAIL_DESIGN_THEME.headerTaglineHi, 140),
    headerBadgeText: sanitizeField(rawTheme.headerBadgeText || DEFAULT_EMAIL_DESIGN_THEME.headerBadgeText, 32),
    headerBgFrom: sanitizeHexColor(rawTheme.headerBgFrom, DEFAULT_EMAIL_DESIGN_THEME.headerBgFrom),
    headerBgTo: sanitizeHexColor(rawTheme.headerBgTo, DEFAULT_EMAIL_DESIGN_THEME.headerBgTo),
    accentColor: sanitizeHexColor(rawTheme.accentColor, DEFAULT_EMAIL_DESIGN_THEME.accentColor),
    accentSecondary: sanitizeHexColor(rawTheme.accentSecondary, DEFAULT_EMAIL_DESIGN_THEME.accentSecondary),
    outerBgColor: sanitizeHexColor(rawTheme.outerBgColor, DEFAULT_EMAIL_DESIGN_THEME.outerBgColor),
    cardBgColor: sanitizeHexColor(rawTheme.cardBgColor, DEFAULT_EMAIL_DESIGN_THEME.cardBgColor),
    textColor: sanitizeHexColor(rawTheme.textColor, DEFAULT_EMAIL_DESIGN_THEME.textColor),
    headingColor: sanitizeHexColor(rawTheme.headingColor, DEFAULT_EMAIL_DESIGN_THEME.headingColor),
    mutedTextColor: sanitizeHexColor(rawTheme.mutedTextColor, DEFAULT_EMAIL_DESIGN_THEME.mutedTextColor),
    ctaBgColor: sanitizeHexColor(rawTheme.ctaBgColor, DEFAULT_EMAIL_DESIGN_THEME.ctaBgColor),
    ctaTextColor: sanitizeHexColor(rawTheme.ctaTextColor, DEFAULT_EMAIL_DESIGN_THEME.ctaTextColor),
    footerBgColor: sanitizeHexColor(rawTheme.footerBgColor, DEFAULT_EMAIL_DESIGN_THEME.footerBgColor),
    fontFamily: validFonts.includes(rawTheme.fontFamily) ? rawTheme.fontFamily : 'inter',
    headingFontSize: clampInt(rawTheme.headingFontSize, 18, 30, 23),
    bodyFontSize: clampInt(rawTheme.bodyFontSize, 12, 18, 14),
    contentPadding: ['compact', 'comfortable', 'spacious'].includes(rawTheme.contentPadding)
      ? rawTheme.contentPadding
      : 'comfortable',
    textAlign: ['left', 'center'].includes(rawTheme.textAlign) ? rawTheme.textAlign : 'left',
    footerCompanyEn: sanitizeField(rawTheme.footerCompanyEn || DEFAULT_EMAIL_DESIGN_THEME.footerCompanyEn, 160),
    footerCompanyHi: sanitizeField(rawTheme.footerCompanyHi || DEFAULT_EMAIL_DESIGN_THEME.footerCompanyHi, 180),
    footerSupportEmail: sanitizeField(rawTheme.footerSupportEmail || PUBLIC_SUPPORT_EMAIL, 100),
    footerWebsiteUrl:
      validateSafeHttpsUrl(rawTheme.footerWebsiteUrl || PUBLIC_WEBSITE_DISPLAY, { allowEmpty: false }) ||
      PUBLIC_WEBSITE_DISPLAY,
    footerWebsiteLabel: sanitizeField(rawTheme.footerWebsiteLabel || 'www.futurezar.ai', 60),
    socialLinks,
  };

  const variants = {};
  if (raw.variants && typeof raw.variants === 'object') {
    for (const lang of ['en', 'hi']) {
      if (raw.variants[lang]) {
        variants[lang] = sanitizeVariant(raw.variants[lang]);
      }
    }
  }

  return {
    theme,
    variants,
  };
}

/**
 * Validates safety, variable contracts, and bilingual translation parity before saving or publishing.
 */
export function validateTemplateOverrideSafety({ templateKey, designOverride }) {
  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) {
    return { valid: false, errors: [`Unknown template: ${templateKey}`], warnings: [], unknownVars: [], missingSecurityVars: [], missingTranslations: [] };
  }
  const clean = sanitizeEmailDesignOverride(designOverride);
  const allowedVars = new Set(meta.requiredVars || []);
  const requiredSecurityVars = (meta.requiredVars || []).filter((v) => SECURITY_PROTECTED_VARS.includes(v));
  const errors = [];
  const warnings = [];
  const unknownVars = [];
  const missingSecurityVars = [];
  const missingTranslations = [];

  if (!clean) {
    return { valid: true, errors, warnings, unknownVars, missingSecurityVars, missingTranslations };
  }

  const enActive = Boolean(clean.variants?.en?.enabled);
  const hiActive = Boolean(clean.variants?.hi?.enabled);
  if (enActive && !hiActive) {
    missingTranslations.push('Hindi (hi) custom variant is not authored yet — Hindi emails will inherit default Hindi copy with your custom visual theme.');
  } else if (hiActive && !enActive) {
    missingTranslations.push('English (en) custom variant is not authored yet — English emails will inherit default English copy with your custom visual theme.');
  }

  // Block raw script/event-handler attempts explicitly
  const serialized = JSON.stringify(designOverride || '');
  if (/<script\b|javascript:|onerror\s*=|onload\s*=/i.test(serialized)) {
    errors.push('Unsafe script tags, javascript: URLs, or inline event handlers are strictly prohibited in email templates.');
  }

  for (const lang of ['en', 'hi']) {
    const v = clean.variants?.[lang];
    if (!v || !v.enabled) continue;

    const allText = [
      v.subject,
      v.badge,
      v.heading,
      v.introParagraph,
      v.ctaLabel,
      v.footerNote,
      ...(v.blocks || []).map((b) => `${b.text || ''} ${b.label || ''}`),
    ].join(' ');

    const usedVars = extractTemplateVariablesFromText(allText);
    for (const u of usedVars) {
      if (!allowedVars.has(u)) {
        unknownVars.push({ lang, variable: u });
        errors.push(`Invalid variable "{{${u}}}" in ${lang.toUpperCase()} variant. Allowed variables: ${(meta.requiredVars || []).map((x) => `{{${x}}}`).join(', ')}`);
      }
    }

    // Never allow sensitive OTP/token variables inside subject lines
    const subjVars = extractTemplateVariablesFromText(v.subject || '');
    for (const sv of subjVars) {
      if (SECURITY_PROTECTED_VARS.includes(sv)) {
        errors.push(`Security variable "{{${sv}}}" cannot be placed in the email subject line (${lang.toUpperCase()}).`);
      }
    }

    // On security-critical templates, if admin replaces the full body, warn/protect required security vars
    if (v.useCustomBlocksOnly && requiredSecurityVars.length > 0) {
      for (const secVar of requiredSecurityVars) {
        const presentInUrl = String(v.ctaUrl || '').includes(`{{${secVar}}}`);
        if (!usedVars.includes(secVar) && !presentInUrl) {
          missingSecurityVars.push({ lang, variable: secVar });
          warnings.push(
            `Protected security variable "{{${secVar}}}" was omitted in ${lang.toUpperCase()} custom blocks — FutureZar will automatically preserve the mandatory security verification block so authentication cannot break.`
          );
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    unknownVars,
    missingSecurityVars,
    missingTranslations,
  };
}

function renderCustomBlockHtml(block, vars, theme) {
  const align = block.align || theme.textAlign || 'left';
  const safeText = interpolateEscapedText(block.text || '', vars);
  const safeLabel = interpolateEscapedText(block.label || '', vars);

  if (block.type === 'heading') {
    return `<h2 style="margin:18px 0 8px;font-size:${Math.max(16, theme.headingFontSize - 4)}px;font-weight:800;color:${block.textColor || theme.headingColor};text-align:${align};line-height:1.35;">${safeText}</h2>`;
  }
  if (block.type === 'paragraph') {
    return `<p style="margin:0 0 12px;font-size:${theme.bodyFontSize}px;line-height:1.7;color:${block.textColor || theme.textColor};text-align:${align};">${safeText.replace(/\n/g, '<br />')}</p>`;
  }
  if (block.type === 'callout') {
    const toneMap = {
      info: { bg: '#EAF7FF', border: '#BAE6FD', color: '#0C4A6E' },
      warning: { bg: '#FFF7ED', border: '#FED7AA', color: '#9A3412' },
      success: { bg: '#ECFDF5', border: '#A7F3D0', color: '#065F46' },
      neutral: { bg: '#F8FAFC', border: '#E2E8F0', color: '#334155' },
    };
    const t = toneMap[block.tone] || toneMap.info;
    return `<div style="margin:14px 0;padding:13px 16px;border-radius:12px;background:${block.bgColor || t.bg};border:1px solid ${t.border};color:${block.textColor || t.color};font-size:${Math.max(12, theme.bodyFontSize - 1)}px;line-height:1.6;text-align:${align};">${safeText.replace(/\n/g, '<br />')}</div>`;
  }
  if (block.type === 'button') {
    const url = block.url ? validateSafeHttpsUrl(interpolatePlainText(block.url, vars), { allowEmpty: true }) : '';
    if (!safeLabel || !url) return '';
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;">
      <tr>
        <td align="${align}">
          <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;border-radius:12px;background:${block.bgColor || theme.ctaBgColor};color:${block.textColor || theme.ctaTextColor};font-size:14px;font-weight:800;text-decoration:none;">${safeLabel} &rarr;</a>
        </td>
      </tr>
    </table>`;
  }
  if (block.type === 'image') {
    const imgUrl = block.imageUrl ? validateSafeHttpsUrl(block.imageUrl, { allowEmpty: true }) : '';
    if (!imgUrl) return '';
    const imgTag = `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(block.altText || 'FutureZar Email Image')}" style="display:block;max-width:100%;height:auto;border-radius:12px;border:1px solid #E2E8F0;margin:${align === 'center' ? '0 auto' : '0'};" />`;
    const wrapped = block.url
      ? `<a href="${escapeHtml(block.url)}" target="_blank" rel="noopener noreferrer">${imgTag}</a>`
      : imgTag;
    return `<div style="margin:16px 0;text-align:${align};">${wrapped}</div>`;
  }
  if (block.type === 'divider') {
    return `<hr style="margin:18px 0;border:0;border-top:1px solid #E2E8F0;" />`;
  }
  if (block.type === 'security_notice') {
    return `<div style="margin:14px 0;padding:11px 14px;border-radius:10px;background:#FFF7ED;border:1px solid #FDBA74;color:#9A3412;font-size:12px;line-height:1.55;text-align:${align};">&#128274;&nbsp; ${safeText}</div>`;
  }
  return '';
}

function buildProtectedSecurityFallbackHtml(templateKey, vars, lang, theme) {
  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) return '';
  const isHi = lang === 'hi';
  const parts = [];

  if ((meta.requiredVars || []).includes('otpCode') && vars.otpCode) {
    parts.push(`<div style="margin:18px 0;padding:18px;border-radius:14px;background:#F0F9FF;border:1px solid #7DD3FC;text-align:center;">
      <div style="font-size:11px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:#0E76A8;">${isHi ? 'सुरक्षा सत्यापन कोड (OTP)' : 'SECURITY VERIFICATION CODE (OTP)'}</div>
      <div style="margin-top:8px;font-size:30px;font-weight:900;letter-spacing:0.24em;color:#0F243A;font-family:monospace;">${escapeHtml(vars.otpCode)}</div>
      ${vars.expiresMinutes ? `<div style="margin-top:6px;font-size:11px;color:#475569;">${isHi ? `यह कोड ${escapeHtml(vars.expiresMinutes)} मिनट में समाप्त हो जाएगा।` : `Expires in ${escapeHtml(vars.expiresMinutes)} minutes. Never share this OTP.`}</div>` : ''}
    </div>`);
  }

  const linkMap = [
    { key: 'verificationUrl', labelEn: 'Verify Email Address', labelHi: 'ईमेल सत्यापित करें' },
    { key: 'resetUrl', labelEn: 'Reset Password', labelHi: 'पासवर्ड रीसेट करें' },
    { key: 'inviteUrl', labelEn: 'Accept Staff Invitation', labelHi: 'स्टाफ़ आमंत्रण स्वीकार करें' },
  ];
  for (const item of linkMap) {
    if ((meta.requiredVars || []).includes(item.key) && vars[item.key]) {
      const safeUrl = validateSafeHttpsUrl(vars[item.key], { allowEmpty: true });
      if (safeUrl) {
        parts.push(`<table role="presentation" cellspacing="0" cellpadding="0" style="margin:20px 0 12px;">
          <tr>
            <td align="center" bgcolor="${theme.ctaBgColor}" style="border-radius:12px;background:${theme.ctaBgColor};">
              <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;border-radius:12px;color:${theme.ctaTextColor};font-size:14px;font-weight:800;text-decoration:none;">${isHi ? item.labelHi : item.labelEn} &rarr;</a>
            </td>
          </tr>
        </table>
        <div style="margin:8px 0 14px;padding:10px 12px;border-radius:10px;background:#F8FAFC;border:1px solid #E2E8F0;font-size:11px;color:#475569;word-break:break-all;">
          <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0E76A8;font-family:monospace;">${escapeHtml(safeUrl)}</a>
        </div>`);
      }
    }
  }
  return parts.join('\n');
}

function extractBodyInnerPartsFromBaseHtml(baseHtml = '') {
  // Extracts the badge, heading, and bodyHtml cleanly from the real renderEmailTemplate() HTML
  const badgeMatch = baseHtml.match(/&#9679;&nbsp;\s*([^<]+)<\/span>/);
  const headingMatch = baseHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  const bodyMatch = baseHtml.match(/<div style="font-size:14px;line-height:1\.7;color:#334155;">([\s\S]*?)<\/div>\s*<\/td>\s*<\/tr>\s*<!-- Corporate Identity/);
  return {
    badge: badgeMatch ? badgeMatch[1].trim() : '',
    heading: headingMatch ? headingMatch[1].trim() : '',
    bodyHtml: bodyMatch ? bodyMatch[1].trim() : '',
  };
}

/**
 * Renders any of the 41 templates using the REAL `renderEmailTemplate()` engine,
 * layering optional sanitized visual theme & bilingual content overrides cleanly.
 */
export function renderEmailTemplateWithDesign({
  templateKey,
  language = 'en',
  variables = {},
  senderAlias = null,
  designOverride = null,
  isTestPreview = false,
}) {
  const base = renderEmailTemplate({ templateKey, language, variables, senderAlias });
  const lang = normalizeTemplateLanguage(language);
  const isHi = lang === 'hi';

  // Fast path: untouched default template (with optional Test Preview banner)
  if (!designOverride && !isTestPreview) {
    return base;
  }

  const cleanOverride = designOverride ? sanitizeEmailDesignOverride(designOverride) : null;
  const theme = { ...DEFAULT_EMAIL_DESIGN_THEME, ...(cleanOverride?.theme || {}) };
  const variant = cleanOverride?.variants?.[lang]?.enabled ? cleanOverride.variants[lang] : null;
  const senderIdentity = SENDER_IDENTITIES[base.senderAlias] || SENDER_IDENTITIES['no-reply'];

  const extracted = extractBodyInnerPartsFromBaseHtml(base.html);
  const effectiveBadge = variant?.badge ? interpolatePlainText(variant.badge, variables) : extracted.badge || templateKey;
  const effectiveHeading = variant?.heading ? interpolatePlainText(variant.heading, variables) : extracted.heading || base.subject;
  let effectiveSubject = variant?.subject
    ? sanitizeHeaderText(interpolatePlainText(variant.subject, variables), 160)
    : base.subject;

  if (isTestPreview && !effectiveSubject.startsWith('[TEST PREVIEW]')) {
    effectiveSubject = sanitizeHeaderText(`[TEST PREVIEW] ${effectiveSubject}`, 160);
  }

  // Build customized body HTML while preserving base operational tables & mandatory security blocks
  let bodyContentHtml = extracted.bodyHtml;
  if (variant) {
    const customBlocksHtml = (variant.blocks || [])
      .map((blk) => renderCustomBlockHtml(blk, variables, theme))
      .filter(Boolean)
      .join('\n');
    const introHtml = variant.introParagraph
      ? `<p style="margin:0 0 14px;font-size:${theme.bodyFontSize}px;line-height:1.7;color:${theme.textColor};text-align:${theme.textAlign};">${interpolateEscapedText(variant.introParagraph, variables).replace(/\n/g, '<br />')}</p>`
      : '';
    const customCtaHtml =
      variant.ctaLabel && variant.ctaUrl
        ? renderCustomBlockHtml(
            { type: 'button', label: variant.ctaLabel, url: variant.ctaUrl, align: theme.textAlign },
            variables,
            theme
          )
        : '';
    const footerNoteHtml = variant.footerNote
      ? `<p style="margin:16px 0 0;font-size:${Math.max(12, theme.bodyFontSize - 1)}px;color:${theme.mutedTextColor};text-align:${theme.textAlign};">${interpolateEscapedText(variant.footerNote, variables)}</p>`
      : '';

    if (variant.useCustomBlocksOnly) {
      // Enforce mandatory security content protection if omitted
      const safetyCheck = validateTemplateOverrideSafety({ templateKey, designOverride: cleanOverride });
      const missingForLang = safetyCheck.missingSecurityVars.filter((m) => m.lang === lang);
      const protectedHtml =
        missingForLang.length > 0
          ? buildProtectedSecurityFallbackHtml(templateKey, variables, lang, theme)
          : '';
      bodyContentHtml = [introHtml, customBlocksHtml, customCtaHtml, protectedHtml, footerNoteHtml]
        .filter(Boolean)
        .join('\n');
    } else {
      bodyContentHtml = [introHtml, extracted.bodyHtml, customBlocksHtml, customCtaHtml, footerNoteHtml]
        .filter(Boolean)
        .join('\n');
    }
  }

  const fontCss =
    FONT_FAMILY_OPTIONS.find((f) => f.id === theme.fontFamily)?.css || FONT_FAMILY_OPTIONS[0].css;
  const padMap = {
    compact: '22px 22px 18px',
    comfortable: '30px 28px 24px',
    spacious: '38px 34px 30px',
  };
  const bodyPad = padMap[theme.contentPadding] || padMap.comfortable;

  const tagline = isHi ? theme.headerTaglineHi : theme.headerTaglineEn;
  const companyMeta = isHi ? theme.footerCompanyHi : theme.footerCompanyEn;
  const securityLine = isHi
    ? 'सुरक्षा सूचना: FutureZar कभी भी ईमेल या फ़ोन द्वारा आपका पासवर्ड या निजी OTP नहीं मांगता।'
    : 'Security Notice: FutureZar will never ask for your password or private OTP by email or phone.';
  const footerLine = isHi
    ? `यह <strong>${escapeHtml(senderIdentity.name)}</strong> (${escapeHtml(senderIdentity.email)}) से भेजा गया आधिकारिक संदेश है। सहायता के लिए संपर्क करें:`
    : `Official message from <strong>${escapeHtml(senderIdentity.name)}</strong> (${escapeHtml(senderIdentity.email)}). Need help? Contact`;

  const logoBlockHtml = theme.logoUrl
    ? `<img src="${escapeHtml(theme.logoUrl)}" alt="${escapeHtml(theme.brandName)}" style="display:block;height:40px;max-width:140px;object-fit:contain;border-radius:8px;" />`
    : `<table role="presentation" cellspacing="0" cellpadding="0" style="width:44px;height:44px;border-radius:12px;background:#163B61;border:1px solid #2A6394;">
        <tr>
          <td align="center" valign="middle" style="font-size:17px;font-weight:900;letter-spacing:-0.04em;color:#FFFFFF;font-family:${fontCss};">
            FZ<span style="color:${theme.accentSecondary};font-size:18px;line-height:1;">&#8226;</span>
          </td>
        </tr>
      </table>`;

  const socialHtml =
    Array.isArray(theme.socialLinks) && theme.socialLinks.length > 0
      ? `<tr><td style="padding-bottom:10px;font-size:11px;color:${theme.mutedTextColor};">
          ${theme.socialLinks
            .map(
              (s) =>
                `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer" style="color:${theme.accentColor};font-weight:700;text-decoration:none;margin-right:12px;">${escapeHtml(s.label)}</a>`
            )
            .join('')}
        </td></tr>`
      : '';

  const testBannerHtml = isTestPreview
    ? `<tr>
        <td style="background:#FFF7ED;border-bottom:1px solid #FDBA74;padding:10px 24px;font-size:11px;font-weight:700;color:#9A3412;text-align:center;">
          &#9888;&nbsp; TEST EMAIL PREVIEW &mdash; Sample placeholder data only. No real OTP, reset, invitation, or payment workflow was triggered.
        </td>
      </tr>`
    : '';

  const html = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(effectiveHeading)}</title>
</head>
<body style="margin:0;padding:20px 12px;background:${theme.outerBgColor};font-family:${fontCss};color:${theme.headingColor};-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:${theme.cardBgColor};border:1px solid #D8E4F0;border-radius:20px;overflow:hidden;box-shadow:0 16px 40px -20px rgba(15,36,58,0.22);">
          ${testBannerHtml}
          <tr>
            <td style="height:4px;line-height:4px;font-size:4px;background:${theme.accentColor};background-image:linear-gradient(90deg,${theme.accentColor} 0%,#38BDF8 50%,${theme.accentSecondary} 100%);">&nbsp;</td>
          </tr>
          <tr>
            <td bgcolor="${theme.headerBgFrom}" style="background:${theme.headerBgFrom};background-image:linear-gradient(135deg,${theme.headerBgFrom} 0%,${theme.headerBgTo} 100%);padding:24px 28px;color:#FFFFFF;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0">
                      <tr>
                        <td valign="middle" style="padding-right:12px;">${logoBlockHtml}</td>
                        <td valign="middle">
                          <div style="font-size:23px;font-weight:900;letter-spacing:-0.03em;line-height:1.1;color:#FFFFFF;">
                            ${escapeHtml(theme.brandName)}
                          </div>
                          <div style="font-size:11px;font-weight:600;letter-spacing:0.04em;color:#93C5FD;margin-top:3px;">
                            ${escapeHtml(tagline)}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  ${
                    theme.headerBadgeText
                      ? `<td align="right" valign="middle" style="padding-left:10px;">
                          <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:#14385C;border:1px solid #29699E;color:#7DD3FC;font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;white-space:nowrap;">
                            &#10022; ${escapeHtml(theme.headerBadgeText)}
                          </span>
                        </td>`
                      : ''
                  }
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:${bodyPad};text-align:${theme.textAlign};">
              <span style="display:inline-block;padding:5px 13px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:0.03em;background:#EAF7FF;color:${theme.accentColor};border:1px solid #D8E8F5;">
                &#9679;&nbsp; ${escapeHtml(effectiveBadge)}
              </span>
              <h1 style="margin:16px 0 14px;font-size:${theme.headingFontSize}px;font-weight:800;line-height:1.3;letter-spacing:-0.02em;color:${theme.headingColor};">
                ${escapeHtml(effectiveHeading)}
              </h1>
              <div style="font-size:${theme.bodyFontSize}px;line-height:1.7;color:${theme.textColor};">
                ${bodyContentHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:${theme.footerBgColor};border-top:1px solid #DCE7F3;padding:20px 28px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="padding-bottom:12px;">
                    <div style="font-size:13px;font-weight:800;color:${theme.headingColor};">
                      ${escapeHtml(theme.brandName)} &mdash; <span style="font-weight:600;color:#475569;">Training AI for the Real World</span>
                    </div>
                    <div style="font-size:11px;color:${theme.mutedTextColor};margin-top:3px;">
                      ${escapeHtml(companyMeta)}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding-bottom:10px;font-size:12px;line-height:1.6;color:#475569;">
                    ${footerLine}
                    <a href="mailto:${escapeHtml(theme.footerSupportEmail)}" style="color:${theme.accentColor};font-weight:700;text-decoration:none;">${escapeHtml(theme.footerSupportEmail)}</a>
                    &nbsp;&bull;&nbsp;
                    <a href="${escapeHtml(theme.footerWebsiteUrl)}" target="_blank" rel="noopener noreferrer" style="color:${theme.accentColor};font-weight:700;text-decoration:none;">${escapeHtml(theme.footerWebsiteLabel)}</a>
                  </td>
                </tr>
                ${socialHtml}
                <tr>
                  <td style="padding:10px 12px;border-radius:10px;background:#FFFFFF;border:1px solid #E2ECF5;font-size:11px;line-height:1.5;color:${theme.mutedTextColor};">
                    &#128274;&nbsp; ${securityLine}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textPrefix = isTestPreview
    ? '[TEST EMAIL PREVIEW — Sample placeholder data only. No real workflow triggered.]\n\n'
    : '';
  const customPlainBlocks = variant
    ? [
        variant.heading ? interpolatePlainText(variant.heading, variables) : '',
        variant.introParagraph ? interpolatePlainText(variant.introParagraph, variables) : '',
        ...(variant.blocks || []).map((b) => interpolatePlainText(b.text || b.label || '', variables)),
        variant.footerNote ? interpolatePlainText(variant.footerNote, variables) : '',
      ]
        .filter(Boolean)
        .join('\n\n')
    : '';
  const text = `${textPrefix}${customPlainBlocks ? `${customPlainBlocks}\n\n` : ''}${base.text}`;

  return {
    ...base,
    subject: effectiveSubject,
    html,
    text,
    usedDesignOverride: Boolean(cleanOverride),
    isTestPreview: Boolean(isTestPreview),
  };
}
