/**
 * FutureZar — Centralized Transactional Email Templates (Stage 2 / Phase 6)
 *
 * Pure template rendering module strictly separated from delivery transport logic.
 * - Supports FutureZar canonical sender identities on `thefuturezar.ai`:
 *     1. no-reply@thefuturezar.ai  (automated system, auth, onboarding & meeting emails)
 *     2. contact@thefuturezar.ai   (public contact inquiries & support correspondence)
 *     3. finance@thefuturezar.ai   (payouts, withdrawals, PAN/Bank & finance escalations)
 * - Generates mobile-friendly, responsive FutureZar-branded HTML + plain-text fallback.
 * - Strictly HTML-escapes all dynamic variables and validates HTTPS action URLs.
 * - Blocks sensitive tokens/OTPs/passwords/newlines from subject lines.
 * - Implements English (`en`) and Hindi (`hi`) templates with clean English fallback
 *   for other language codes until additional packs are authored and tested.
 */

export const EMAIL_DOMAIN = 'thefuturezar.ai';
export const PUBLIC_SUPPORT_EMAIL = 'contact@thefuturezar.ai';
export const PUBLIC_WEBSITE_DISPLAY = 'https://www.futurezar.ai';

export const SENDER_IDENTITIES = {
  'no-reply': {
    alias: 'no-reply',
    name: 'FutureZar',
    email: 'no-reply@thefuturezar.ai',
    replyTo: PUBLIC_SUPPORT_EMAIL,
    purpose: 'Automated system, verification, onboarding, password reset & meeting emails',
    mailboxNote: 'Sending identity (no-reply mailbox or verified domain sender in provider)',
  },
  contact: {
    alias: 'contact',
    name: 'FutureZar Support',
    email: 'contact@thefuturezar.ai',
    replyTo: PUBLIC_SUPPORT_EMAIL,
    purpose: 'Public inquiries, contact acknowledgements & customer support',
    mailboxNote: 'Active monitored inbox/alias required on domain mail host',
  },
  finance: {
    alias: 'finance',
    name: 'FutureZar Finance',
    email: 'finance@thefuturezar.ai',
    replyTo: 'finance@thefuturezar.ai',
    purpose: 'Withdrawal notifications, PAN/Bank verification alerts & finance escalations',
    mailboxNote: 'Active monitored finance inbox/alias required on domain mail host',
  },
};

export const SUPPORTED_TEMPLATE_LANGUAGES = ['en', 'hi'];

/**
 * Metadata registry of all supported transactional email templates.
 * Used by both Worker authorization and Admin monitoring UI.
 */
export const EMAIL_TEMPLATE_CATALOG = {
  email_verification: {
    key: 'email_verification',
    label: 'Email Verification',
    category: 'authentication',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['recipientName', 'verificationUrl'],
  },
  password_reset: {
    key: 'password_reset',
    label: 'Password Reset',
    category: 'authentication',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['recipientName', 'resetUrl'],
  },
  candidate_registration_confirmation: {
    key: 'candidate_registration_confirmation',
    label: 'Candidate Registration Confirmation',
    category: 'onboarding',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'self_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName'],
  },
  vendor_registration_confirmation: {
    key: 'vendor_registration_confirmation',
    label: 'Vendor Registration Confirmation',
    category: 'onboarding',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'self_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['ownerName', 'businessName', 'applicationRef'],
  },
  corporate_registration_confirmation: {
    key: 'corporate_registration_confirmation',
    label: 'Corporate / Client Registration Confirmation',
    category: 'onboarding',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'self_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'companyName', 'applicationRef'],
  },
  contact_inquiry_otp: {
    key: 'contact_inquiry_otp',
    label: 'Contact & Sales Enquiry Email OTP',
    category: 'public_inquiry',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'public_contact_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName', 'otpCode', 'expiresMinutes'],
  },
  staff_invitation: {
    key: 'staff_invitation',
    label: 'Staff Onboarding Invitation',
    category: 'staff_onboarding',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName', 'designation', 'department', 'inviteUrl', 'expiresAtLabel'],
  },
  staff_invitation_otp: {
    key: 'staff_invitation_otp',
    label: 'Staff Invitation Email Verification OTP',
    category: 'staff_onboarding',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName', 'otpCode', 'expiresMinutes'],
  },
  staff_invitation_accepted: {
    key: 'staff_invitation_accepted',
    label: 'Staff Account Activated Confirmation',
    category: 'staff_onboarding',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName', 'designation', 'department', 'portalUrl'],
  },
  contact_inquiry_acknowledgement: {
    key: 'contact_inquiry_acknowledgement',
    label: 'Contact Inquiry Acknowledgement',
    category: 'public_inquiry',
    defaultSenderAlias: 'contact',
    accessLevel: 'public_contact_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName', 'inquiryType', 'inquiryRef'],
  },
  admin_inquiry_notification: {
    key: 'admin_inquiry_notification',
    label: 'Admin Inquiry Notification',
    category: 'internal_alert',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'public_contact_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['fullName', 'inquirerEmail', 'inquiryType', 'inquiryRef', 'messageSummary'],
  },
  finance_notification: {
    key: 'finance_notification',
    label: 'Finance & Payout Notification',
    category: 'finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'finance_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['recipientName', 'eventTitle', 'summary'],
  },
  meeting_confirmation: {
    key: 'meeting_confirmation',
    label: 'Meeting Confirmation (Calendly Hook)',
    category: 'meetings',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['customerName', 'meetingTitle', 'scheduledTimeLabel', 'timezone'],
  },
  meeting_cancelled: {
    key: 'meeting_cancelled',
    label: 'Meeting Cancellation (Calendly Hook)',
    category: 'meetings',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['customerName', 'meetingTitle', 'scheduledTimeLabel'],
  },
  meeting_rescheduled: {
    key: 'meeting_rescheduled',
    label: 'Meeting Rescheduled (Calendly Hook)',
    category: 'meetings',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['customerName', 'meetingTitle', 'newTimeLabel', 'timezone'],
  },
  meeting_reminder: {
    key: 'meeting_reminder',
    label: 'Meeting Reminder (Calendly Hook)',
    category: 'meetings',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['customerName', 'meetingTitle', 'scheduledTimeLabel', 'timezone'],
  },
  career_application_otp: {
    key: 'career_application_otp',
    label: 'Careers Application Email OTP',
    category: 'careers',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['applicantName', 'jobTitle', 'otpCode', 'expiresMinutes'],
  },
  career_application_received: {
    key: 'career_application_received',
    label: 'Careers Application Received',
    category: 'careers',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['applicantName', 'jobTitle', 'applicationRef'],
  },
  career_admin_new_application: {
    key: 'career_admin_new_application',
    label: 'Careers New Application (Admin Alert)',
    category: 'careers',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['applicantName', 'applicantEmail', 'jobTitle', 'applicationRef'],
  },
  career_application_status_update: {
    key: 'career_application_status_update',
    label: 'Careers Application Status Update',
    category: 'careers',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['applicantName', 'jobTitle', 'applicationRef', 'newStatus'],
  },
  client_inquiry_received: {
    key: 'client_inquiry_received',
    label: 'Client Dataset Inquiry Received',
    category: 'marketplace',
    defaultSenderAlias: 'contact',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'organization', 'inquiryRef', 'inquiryCategory'],
  },
  admin_client_inquiry_notification: {
    key: 'admin_client_inquiry_notification',
    label: 'Admin Client Dataset Inquiry Alert',
    category: 'marketplace',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'organization', 'clientEmail', 'inquiryRef', 'inquiryCategory'],
  },
  client_quotation_sent: {
    key: 'client_quotation_sent',
    label: 'Client Quotation Published / Sent',
    category: 'marketplace',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'organization', 'quotationRef', 'versionNumber', 'totalLabel', 'validUntil'],
  },
  admin_quotation_response_notification: {
    key: 'admin_quotation_response_notification',
    label: 'Admin Quotation Response Alert',
    category: 'marketplace',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'organization', 'quotationRef', 'versionNumber', 'responseAction'],
  },
  client_quotation_response_confirmation: {
    key: 'client_quotation_response_confirmation',
    label: 'Client Quotation Response Confirmation',
    category: 'marketplace',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'quotationRef', 'versionNumber', 'responseAction'],
  },
  order_created: {
    key: 'order_created',
    label: 'Client Order Created',
    category: 'payments',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'quotationRef', 'totalLabel'],
  },
  payment_successful: {
    key: 'payment_successful',
    label: 'Client Payment Verified / Captured',
    category: 'payments',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'paymentRef', 'totalLabel'],
  },
  payment_failed: {
    key: 'payment_failed',
    label: 'Client Payment Failed',
    category: 'payments',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'totalLabel'],
  },
  payment_pending: {
    key: 'payment_pending',
    label: 'Client Payment Pending Verification',
    category: 'payments',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'totalLabel'],
  },
  refund_initiated: {
    key: 'refund_initiated',
    label: 'Client Refund Initiated',
    category: 'payments',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'refundRef', 'refundAmountLabel'],
  },
  refund_completed: {
    key: 'refund_completed',
    label: 'Client Refund Completed',
    category: 'payments',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'refundRef', 'refundAmountLabel'],
  },
  dataset_access_activated: {
    key: 'dataset_access_activated',
    label: 'Dataset Entitlement Activated',
    category: 'entitlements',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'orderRef', 'datasetTitle'],
  },
  dataset_access_expiring: {
    key: 'dataset_access_expiring',
    label: 'Dataset Access Expiring Soon',
    category: 'entitlements',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'datasetTitle', 'expiresAtLabel'],
  },
  dataset_access_revoked: {
    key: 'dataset_access_revoked',
    label: 'Dataset Access Revoked / Suspended',
    category: 'entitlements',
    defaultSenderAlias: 'no-reply',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['contactPerson', 'datasetTitle', 'reason'],
  },
  pan_verification_updated: {
    key: 'pan_verification_updated',
    label: 'Candidate PAN Verification Status Update',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'panMasked', 'kycStatus'],
  },
  bank_verification_updated: {
    key: 'bank_verification_updated',
    label: 'Candidate Bank Account Verification Status Update',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'maskedAccountNumber', 'kycStatus'],
  },
  withdrawal_requested: {
    key: 'withdrawal_requested',
    label: 'Candidate Withdrawal Request Received',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'withdrawalRef', 'amountLabel'],
  },
  withdrawal_approved: {
    key: 'withdrawal_approved',
    label: 'Candidate Withdrawal Approved',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'withdrawalRef', 'amountLabel'],
  },
  withdrawal_rejected: {
    key: 'withdrawal_rejected',
    label: 'Candidate Withdrawal Rejected',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'withdrawalRef', 'amountLabel', 'reason'],
  },
  payout_completed: {
    key: 'payout_completed',
    label: 'Candidate Payout Completed (Paid)',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'withdrawalRef', 'amountLabel', 'paymentReference'],
  },
  payout_failed: {
    key: 'payout_failed',
    label: 'Candidate Payout Failed',
    category: 'candidate_finance',
    defaultSenderAlias: 'finance',
    accessLevel: 'system_or_admin',
    languagesImplemented: ['en', 'hi'],
    requiredVars: ['candidateName', 'withdrawalRef', 'amountLabel', 'reason'],
  },
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHeaderText(value, maxLen = 160) {
  return String(value ?? '')
    .replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeField(value, maxLen = 400) {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function validateSafeHttpsUrl(rawUrl, { allowEmpty = true } = {}) {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) {
    return allowEmpty ? '' : null;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (parsed.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeTemplateLanguage(lang = 'en') {
  const base = String(lang || 'en').trim().toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_TEMPLATE_LANGUAGES.includes(base) ? base : 'en';
}

export function formatSenderHeader(senderAlias = 'no-reply') {
  const identity = SENDER_IDENTITIES[senderAlias] || SENDER_IDENTITIES['no-reply'];
  return `${identity.name} <${identity.email}>`;
}

function renderDetailRowsHtml(rows = []) {
  const visible = rows.filter((r) => r && r.value);
  if (visible.length === 0) return '';
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0;background:#F8FBFF;border:1px solid #DCE7F3;border-radius:14px;border-collapse:separate;overflow:hidden;">
    ${visible
      .map(
        (row, idx) => `<tr>
          <td style="padding:11px 16px;font-size:12px;font-weight:700;color:#475569;width:38%;vertical-align:top;${idx < visible.length - 1 ? 'border-bottom:1px solid #E5EEF7;' : ''}">${escapeHtml(row.label)}</td>
          <td style="padding:11px 16px;font-size:13px;font-weight:600;color:#0F243A;vertical-align:top;${idx < visible.length - 1 ? 'border-bottom:1px solid #E5EEF7;' : ''}word-break:break-word;">${escapeHtml(row.value)}</td>
        </tr>`
      )
      .join('')}
  </table>`;
}

function renderCtaButtonHtml(label, url, tone = '#FF8A35') {
  if (!label || !url) return '';
  const gradientBg =
    tone === '#159BD7'
      ? 'linear-gradient(135deg,#159BD7 0%,#0E76A8 100%)'
      : 'linear-gradient(135deg,#FF8A35 0%,#F97316 100%)';
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 18px;">
    <tr>
      <td align="center" bgcolor="${tone}" style="border-radius:12px;background:${tone};background-image:${gradientBg};">
        <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;border-radius:12px;color:#FFFFFF;font-size:14px;font-weight:800;letter-spacing:0.01em;text-decoration:none;font-family:Inter,'Segoe UI',Roboto,Arial,sans-serif;">${escapeHtml(label)} &rarr;</a>
      </td>
    </tr>
  </table>`;
}

function renderFallbackLinkBoxHtml(url, lang = 'en') {
  if (!url) return '';
  const isHi = lang === 'hi';
  const heading = isHi
    ? 'यदि ऊपर दिया गया बटन काम नहीं करता है, तो इस सुरक्षित लिंक को कॉपी करके ब्राउज़र में खोलें:'
    : 'If the button above does not open, copy and paste this secure link into your browser:';
  return `<div style="margin:14px 0 18px;padding:12px 14px;border-radius:12px;background:#F8FAFC;border:1px solid #E2E8F0;">
    <div style="font-size:11px;font-weight:600;color:#64748B;margin-bottom:6px;">${heading}</div>
    <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="font-size:11px;line-height:1.5;color:#0E76A8;word-break:break-all;text-decoration:underline;font-family:monospace;">${escapeHtml(url)}</a>
  </div>`;
}

function wrapBrandedLayout({ lang, badge, badgeBg = '#EAF7FF', badgeColor = '#0E76A8', heading, bodyHtml, senderIdentity }) {
  const isHi = lang === 'hi';
  const tagline = isHi
    ? 'वास्तविक दुनिया के AI के लिए ह्यूमन इंटेलिजेंस और डेटा प्लेटफ़ॉर्म'
    : 'AI Training Data & Human Intelligence Platform';
  const footerLine = isHi
    ? `यह <strong>${escapeHtml(senderIdentity.name)}</strong> (${escapeHtml(senderIdentity.email)}) से भेजा गया आधिकारिक संदेश है। सहायता के लिए संपर्क करें:`
    : `Official message from <strong>${escapeHtml(senderIdentity.name)}</strong> (${escapeHtml(senderIdentity.email)}). Need help? Contact`;
  const securityLine = isHi
    ? 'सुरक्षा सूचना: FutureZar कभी भी ईमेल या फ़ोन द्वारा आपका पासवर्ड या निजी OTP नहीं मांगता।'
    : 'Security Notice: FutureZar will never ask for your password or private OTP by email or phone.';
  const companyMeta = isHi
    ? 'Kickstart Vision to Reality Private Limited द्वारा संचालित • हापुड़, उत्तर प्रदेश, भारत'
    : 'Managed by Kickstart Vision to Reality Private Limited • Hapur, Uttar Pradesh, India';

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:20px 12px;background:#EEF4FA;font-family:Inter,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#16324F;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#FFFFFF;border:1px solid #D8E4F0;border-radius:20px;overflow:hidden;box-shadow:0 16px 40px -20px rgba(15,36,58,0.22);">
          <!-- AI Accent Energy Bar -->
          <tr>
            <td style="height:4px;line-height:4px;font-size:4px;background:#159BD7;background-image:linear-gradient(90deg,#159BD7 0%,#38BDF8 50%,#FF8A35 100%);">&nbsp;</td>
          </tr>

          <!-- Premium Dark-Navy AI Brand Header -->
          <tr>
            <td bgcolor="#0E243D" style="background:#0E243D;background-image:linear-gradient(135deg,#071324 0%,#102A47 55%,#0E436E 100%);padding:24px 28px;color:#FFFFFF;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0">
                      <tr>
                        <!-- Custom Email-Safe FutureZar AI Emblem -->
                        <td valign="middle" style="padding-right:12px;">
                          <table role="presentation" cellspacing="0" cellpadding="0" style="width:44px;height:44px;border-radius:12px;background:#163B61;border:1px solid #2A6394;">
                            <tr>
                              <td align="center" valign="middle" style="font-size:17px;font-weight:900;letter-spacing:-0.04em;color:#FFFFFF;font-family:Inter,'Segoe UI',Arial,sans-serif;">
                                FZ<span style="color:#FF8A35;font-size:18px;line-height:1;">&#8226;</span>
                              </td>
                            </tr>
                          </table>
                        </td>
                        <td valign="middle">
                          <div style="font-size:23px;font-weight:900;letter-spacing:-0.03em;line-height:1.1;color:#FFFFFF;">
                            Future<span style="color:#38BDF8;">Zar</span>
                          </div>
                          <div style="font-size:11px;font-weight:600;letter-spacing:0.04em;color:#93C5FD;margin-top:3px;">
                            ${tagline}
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle" style="padding-left:10px;">
                    <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:#14385C;border:1px solid #29699E;color:#7DD3FC;font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;white-space:nowrap;">
                      &#10022; AI PLATFORM
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content Body -->
          <tr>
            <td style="padding:30px 28px 24px;">
              <span style="display:inline-block;padding:5px 13px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:0.03em;background:${badgeBg};color:${badgeColor};border:1px solid #D8E8F5;">
                &#9679;&nbsp; ${escapeHtml(badge)}
              </span>
              <h1 style="margin:16px 0 14px;font-size:23px;font-weight:800;line-height:1.3;letter-spacing:-0.02em;color:#0F243A;">
                ${escapeHtml(heading)}
              </h1>
              <div style="font-size:14px;line-height:1.7;color:#334155;">
                ${bodyHtml}
              </div>
            </td>
          </tr>

          <!-- Corporate Identity & Security Footer -->
          <tr>
            <td style="background:#F4F8FC;border-top:1px solid #DCE7F3;padding:20px 28px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="padding-bottom:12px;">
                    <div style="font-size:13px;font-weight:800;color:#0F243A;">
                      Future<span style="color:#159BD7;">Zar</span> &mdash; <span style="font-weight:600;color:#475569;">Training AI for the Real World</span>
                    </div>
                    <div style="font-size:11px;color:#64748B;margin-top:3px;">
                      ${companyMeta}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding-bottom:10px;font-size:12px;line-height:1.6;color:#475569;">
                    ${footerLine}
                    <a href="mailto:${PUBLIC_SUPPORT_EMAIL}" style="color:#159BD7;font-weight:700;text-decoration:none;">${PUBLIC_SUPPORT_EMAIL}</a>
                    &nbsp;&bull;&nbsp;
                    <a href="${PUBLIC_WEBSITE_DISPLAY}" target="_blank" rel="noopener noreferrer" style="color:#159BD7;font-weight:700;text-decoration:none;">www.futurezar.ai</a>
                  </td>
                </tr>
                <tr>
                  <td style="padding:10px 12px;border-radius:10px;background:#FFFFFF;border:1px solid #E2ECF5;font-size:11px;line-height:1.5;color:#64748B;">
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
}

/**
 * Validates template variables and builds branded HTML + plain-text email payload.
 * Throws a structured error on invalid template name, missing required fields, or unsafe URLs.
 */
export function renderEmailTemplate({ templateKey, language = 'en', variables = {}, senderAlias = null }) {
  const meta = EMAIL_TEMPLATE_CATALOG[templateKey];
  if (!meta) {
    throw Object.assign(new Error(`Unsupported email template: "${templateKey}".`), {
      code: 'INVALID_TEMPLATE',
      httpStatus: 400,
    });
  }

  const vars = variables && typeof variables === 'object' ? variables : {};
  for (const reqKey of meta.requiredVars) {
    if (!String(vars[reqKey] ?? '').trim()) {
      throw Object.assign(new Error(`Missing required template variable: ${reqKey}.`), {
        code: 'INVALID_TEMPLATE_VARIABLES',
        httpStatus: 400,
      });
    }
  }

  const effectiveAlias = senderAlias || meta.defaultSenderAlias;
  const senderIdentity = SENDER_IDENTITIES[effectiveAlias];
  if (!senderIdentity) {
    throw Object.assign(new Error(`Unsupported sender identity alias: "${effectiveAlias}".`), {
      code: 'INVALID_SENDER',
      httpStatus: 400,
    });
  }

  const lang = normalizeTemplateLanguage(language);
  const isHi = lang === 'hi';

  const requireSafeUrl = (raw, fieldName, required = false) => {
    const safe = validateSafeHttpsUrl(raw, { allowEmpty: !required });
    if (safe === null) {
      throw Object.assign(new Error(`Invalid or unsafe URL in template variable "${fieldName}".`), {
        code: 'UNSAFE_URL',
        httpStatus: 400,
      });
    }
    return safe;
  };

  let subject = '';
  let badge = '';
  let badgeBg = '#EAF7FF';
  let badgeColor = '#0E76A8';
  let heading = '';
  let bodyHtml = '';
  let textLines = [];

  switch (templateKey) {
    case 'email_verification': {
      const name = sanitizeField(vars.recipientName, 120);
      const url = requireSafeUrl(vars.verificationUrl, 'verificationUrl', true);
      const expiresIn = sanitizeField(vars.expiresIn || (isHi ? '24 घंटे' : '24 hours'), 60);
      subject = isHi
        ? 'FutureZar AI — अपना ईमेल पता सत्यापित करें'
        : 'FutureZar AI — Verify Your Email to Activate Your Workspace';
      badge = isHi ? 'AI पोर्टल सत्यापन' : 'AI Workspace Verification';
      heading = isHi
        ? 'FutureZar AI में आपका स्वागत है — ईमेल सत्यापित करें'
        : 'Welcome to FutureZar AI — Verify Your Email';
      const nextStepsHtml = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0 14px;border-collapse:separate;border-spacing:8px 0;">
        <tr>
          <td width="33%" valign="top" style="padding:12px;border-radius:12px;background:#F4F9FF;border:1px solid #D9ECFA;">
            <div style="font-size:11px;font-weight:800;color:#159BD7;">01 &bull; ${isHi ? 'सत्यापन' : 'VERIFY'}</div>
            <div style="font-size:12px;font-weight:700;color:#0F243A;margin-top:4px;">${isHi ? 'ईमेल पुष्टि करें' : 'Confirm Email'}</div>
            <div style="font-size:11px;color:#64748B;margin-top:2px;">${isHi ? 'तुरंत खाता सक्रिय करें' : 'Activate secure access'}</div>
          </td>
          <td width="33%" valign="top" style="padding:12px;border-radius:12px;background:#FFF8F2;border:1px solid #FDE2C8;">
            <div style="font-size:11px;font-weight:800;color:#E67420;">02 &bull; ${isHi ? 'AI प्रोजेक्ट्स' : 'AI TASKS'}</div>
            <div style="font-size:12px;font-weight:700;color:#0F243A;margin-top:4px;">${isHi ? 'डेटासेट कार्य' : 'Real-World Data'}</div>
            <div style="font-size:11px;color:#64748B;margin-top:2px;">${isHi ? 'रोबोटिक्स व AI प्रशिक्षण' : 'Train smarter AI models'}</div>
          </td>
          <td width="33%" valign="top" style="padding:12px;border-radius:12px;background:#F0FDF6;border:1px solid #CCF0DC;">
            <div style="font-size:11px;font-weight:800;color:#059669;">03 &bull; ${isHi ? 'डैशबोर्ड' : 'PORTAL'}</div>
            <div style="font-size:12px;font-weight:700;color:#0F243A;margin-top:4px;">${isHi ? 'लाइव ट्रैकिंग' : 'Live Tracking'}</div>
            <div style="font-size:11px;color:#64748B;margin-top:2px;">${isHi ? 'पारदर्शी समीक्षा व अपडेट' : 'Transparent QC & updates'}</div>
          </td>
        </tr>
      </table>`;
      bodyHtml = isHi
        ? `<p style="margin:0 0 12px;">नमस्ते <strong>${escapeHtml(name)}</strong>,</p>
           <p style="margin:0 0 14px;"><strong>FutureZar</strong> — भारत के अग्रणी रियल-वर्ल्ड AI ट्रेनिंग डेटा प्लेटफ़ॉर्म से जुड़ने के लिए धन्यवाद। अपना खाता सक्रिय करने के लिए कृपया नीचे दिए गए बटन पर क्लिक करके अपना ईमेल पता सत्यापित करें।</p>
           ${renderCtaButtonHtml('ईमेल पता सत्यापित करें', url, '#FF8A35')}
           ${nextStepsHtml}
           ${renderFallbackLinkBoxHtml(url, 'hi')}
           <p style="margin:0;font-size:12px;color:#64748B;">यह सत्यापन लिंक <strong>${escapeHtml(expiresIn)}</strong> में समाप्त हो जाएगा। यदि आपने यह खाता नहीं बनाया है, तो आप इस ईमेल को सुरक्षित रूप से अनदेखा कर सकते हैं।</p>`
        : `<p style="margin:0 0 12px;">Hello <strong>${escapeHtml(name)}</strong>,</p>
           <p style="margin:0 0 14px;">Thank you for joining <strong>FutureZar</strong> — the real-world AI training data and human intelligence platform. Click the button below to verify your email address and activate your workspace.</p>
           ${renderCtaButtonHtml('Verify Email Address', url, '#FF8A35')}
           ${nextStepsHtml}
           ${renderFallbackLinkBoxHtml(url, 'en')}
           <p style="margin:0;font-size:12px;color:#64748B;">This verification link expires in <strong>${escapeHtml(expiresIn)}</strong>. If you did not create a FutureZar account, you can safely ignore this message.</p>`;
      textLines = isHi
        ? [`नमस्ते ${name},`, '', 'FutureZar AI में आपका स्वागत है। अपना ईमेल पता सत्यापित करने के लिए यह लिंक खोलें:', url, '', `यह लिंक ${expiresIn} में समाप्त हो जाएगा।`, '', 'FutureZar • Managed by Kickstart Vision to Reality Private Limited']
        : [`Hello ${name},`, '', 'Welcome to FutureZar AI. Open the link below to verify your email address:', url, '', `This verification link expires in ${expiresIn}.`, '', 'FutureZar • Managed by Kickstart Vision to Reality Private Limited'];
      break;
    }

    case 'password_reset': {
      const name = sanitizeField(vars.recipientName, 120);
      const url = requireSafeUrl(vars.resetUrl, 'resetUrl', true);
      const expiresIn = sanitizeField(vars.expiresIn || (isHi ? '1 घंटा' : '1 hour'), 60);
      subject = isHi ? 'FutureZar AI — पासवर्ड रीसेट अनुरोध' : 'FutureZar AI — Password Reset Request';
      badge = isHi ? 'खाता सुरक्षा' : 'Account Security';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = isHi ? 'अपना FutureZar पासवर्ड रीसेट करें' : 'Reset Your FutureZar Password';
      bodyHtml = isHi
        ? `<p style="margin:0 0 12px;">नमस्ते <strong>${escapeHtml(name)}</strong>,</p>
           <p style="margin:0 0 14px;">हमें आपके FutureZar खाते का पासवर्ड रीसेट करने का अनुरोध मिला है। नया सुरक्षित पासवर्ड सेट करने के लिए नीचे क्लिक करें।</p>
           ${renderCtaButtonHtml('नया पासवर्ड सेट करें', url, '#159BD7')}
           ${renderFallbackLinkBoxHtml(url, 'hi')}
           <p style="margin:0;font-size:12px;color:#64748B;">सुरक्षा के लिए यह लिंक <strong>${escapeHtml(expiresIn)}</strong> में समाप्त हो जाएगा। यदि आपने यह अनुरोध नहीं किया है, तो कृपया इस ईमेल को अनदेखा करें—आपका पासवर्ड नहीं बदलेगा।</p>`
        : `<p style="margin:0 0 12px;">Hello <strong>${escapeHtml(name)}</strong>,</p>
           <p style="margin:0 0 14px;">We received a request to reset the password for your FutureZar AI workspace account. Click below to choose a new password.</p>
           ${renderCtaButtonHtml('Reset Password', url, '#159BD7')}
           ${renderFallbackLinkBoxHtml(url, 'en')}
           <p style="margin:0;font-size:12px;color:#64748B;">For your security, this reset link expires in <strong>${escapeHtml(expiresIn)}</strong>. If you did not request a password reset, you can safely ignore this email—your password will remain unchanged.</p>`;
      textLines = isHi
        ? [`नमस्ते ${name},`, '', 'अपना FutureZar पासवर्ड रीसेट करने के लिए यह लिंक खोलें:', url, '', `यह लिंक ${expiresIn} में समाप्त हो जाएगा।`]
        : [`Hello ${name},`, '', 'Open the link below to reset your FutureZar password:', url, '', `This reset link expires in ${expiresIn}.`];
      break;
    }

    case 'candidate_registration_confirmation': {
      const fullName = sanitizeField(vars.fullName, 120);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/login`, 'portalUrl', false);
      subject = isHi ? 'FutureZar में आपका स्वागत है — योगदानकर्ता पंजीकरण पूर्ण' : 'Welcome to FutureZar — Contributor Registration Confirmed';
      badge = isHi ? 'योगदानकर्ता ऑनबोर्डिंग' : 'Contributor Onboarding';
      heading = isHi ? 'आपका योगदानकर्ता खाता बन गया है' : 'Your Contributor Account Is Ready';
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(fullName)}</strong>,</p>
           <p>FutureZar योगदानकर्ता नेटवर्क में पंजीकरण करने के लिए धन्यवाद। अपना ईमेल सत्यापित करने के बाद आप पोर्टल में लॉग इन कर सकते हैं और असाइन किए गए रिकॉर्डिंग कार्य देख सकते हैं।</p>
           ${renderCtaButtonHtml('पोर्टल पर साइन इन करें', portalUrl, '#159BD7')}`
        : `<p>Hello <strong>${escapeHtml(fullName)}</strong>,</p>
           <p>Thank you for registering as a FutureZar Contributor. Once your email address is verified, you can sign in to view your profile, recording instructions, and assigned dataset tasks.</p>
           ${renderCtaButtonHtml('Sign In to Candidate Portal', portalUrl, '#159BD7')}`;
      textLines = isHi
        ? [`नमस्ते ${fullName},`, '', 'FutureZar में योगदानकर्ता के रूप में पंजीकरण करने के लिए धन्यवाद।', `साइन इन करें: ${portalUrl}`]
        : [`Hello ${fullName},`, '', 'Thank you for registering as a FutureZar Contributor.', `Sign in here: ${portalUrl}`];
      break;
    }

    case 'vendor_registration_confirmation': {
      const ownerName = sanitizeField(vars.ownerName, 120);
      const businessName = sanitizeField(vars.businessName, 160);
      const applicationRef = sanitizeField(vars.applicationRef, 64);
      const statusUrl = requireSafeUrl(vars.statusUrl || `${PUBLIC_WEBSITE_DISPLAY}/vendor/status`, 'statusUrl', false);
      subject = isHi ? 'FutureZar — वेंडर पार्टनर आवेदन प्राप्त हुआ' : 'FutureZar — Vendor Partner Application Received';
      badge = isHi ? 'एडमिन स्वीकृति लंबित' : 'Pending Admin Approval';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = isHi ? 'वेंडर आवेदन सफलतापूर्वक प्राप्त हुआ' : 'Vendor Partner Application Received';
      const rows = [
        { label: isHi ? 'आवेदन संदर्भ' : 'Application Reference', value: applicationRef },
        { label: isHi ? 'संगठन / एजेंसी' : 'Business / Agency', value: businessName },
        { label: isHi ? 'स्थिति' : 'Current Status', value: isHi ? 'सुपर एडमिन समीक्षा के अधीन' : 'Pending Super Admin Review' },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(ownerName)}</strong>,</p>
           <p><strong>${escapeHtml(businessName)}</strong> की ओर से आपका FutureZar वेंडर पार्टनर आवेदन प्राप्त हो गया है। हमारी संचालन टीम इसकी समीक्षा कर रही है।</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('आवेदन स्थिति देखें', statusUrl, '#159BD7')}`
        : `<p>Dear <strong>${escapeHtml(ownerName)}</strong>,</p>
           <p>We have received your FutureZar Vendor Partner application on behalf of <strong>${escapeHtml(businessName)}</strong>. Our operations team will review your profile and notify you once a decision is made.</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('Track Application Status', statusUrl, '#159BD7')}`;
      textLines = isHi
        ? [`नमस्ते ${ownerName},`, '', `${businessName} के लिए आपका वेंडर आवेदन (${applicationRef}) प्राप्त हुआ।`, `स्थिति देखें: ${statusUrl}`]
        : [`Dear ${ownerName},`, '', `Your Vendor Partner application (${applicationRef}) for ${businessName} has been received and is pending review.`, `Track status: ${statusUrl}`];
      break;
    }

    case 'corporate_registration_confirmation': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const companyName = sanitizeField(vars.companyName, 160);
      const applicationRef = sanitizeField(vars.applicationRef, 64);
      const statusUrl = requireSafeUrl(vars.statusUrl || `${PUBLIC_WEBSITE_DISPLAY}/corporate/status`, 'statusUrl', false);
      subject = isHi ? 'FutureZar — क्लाइंट खाता आवेदन प्राप्त हुआ' : 'FutureZar — Client Account Application Received';
      badge = isHi ? 'क्लाइंट ऑनबोर्डिंग' : 'Client Onboarding';
      heading = isHi ? 'एंटरप्राइज क्लाइंट आवेदन प्राप्त हुआ' : 'Client Application Received';
      const rows = [
        { label: isHi ? 'आवेदन संदर्भ' : 'Application Reference', value: applicationRef },
        { label: isHi ? 'कंपनी का नाम' : 'Company Name', value: companyName },
        { label: isHi ? 'स्थिति' : 'Status', value: isHi ? 'समीक्षा के अधीन' : 'Under Review' },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p><strong>${escapeHtml(companyName)}</strong> के लिए FutureZar क्लाइंट खाते का आपका अनुरोध प्राप्त हो गया है। कृपया अपना बिजनेस ईमेल सत्यापित करें ताकि स्वीकृति के बाद आपका पोर्टल सक्रिय हो सके।</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('क्लाइंट स्थिति देखें', statusUrl, '#159BD7')}`
        : `<p>Dear <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>Thank you for registering <strong>${escapeHtml(companyName)}</strong> with FutureZar. Please verify your business email address while our team reviews your client onboarding details.</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('Track Client Status', statusUrl, '#159BD7')}`;
      textLines = isHi
        ? [`नमस्ते ${contactPerson},`, '', `${companyName} के लिए आपका क्लाइंट आवेदन (${applicationRef}) प्राप्त हुआ।`, `स्थिति देखें: ${statusUrl}`]
        : [`Dear ${contactPerson},`, '', `Your Client application (${applicationRef}) for ${companyName} has been received.`, `Track status: ${statusUrl}`];
      break;
    }

    case 'staff_invitation': {
      const fullName = sanitizeField(vars.fullName, 120);
      const designation = sanitizeField(vars.designation, 120);
      const department = sanitizeField(vars.department, 120);
      const invitedByName = sanitizeField(vars.invitedByName || 'FutureZar Administration', 120);
      const expiresAtLabel = sanitizeField(vars.expiresAtLabel, 80);
      const inviteUrl = requireSafeUrl(vars.inviteUrl, 'inviteUrl', true);
      subject = isHi
        ? 'FutureZar AI — स्टाफ ऑनबोर्डिंग आमंत्रण'
        : 'FutureZar AI — You Are Invited to Join the Staff Team';
      badge = isHi ? 'आधिकारिक स्टाफ आमंत्रण' : 'Official Staff Invitation';
      badgeBg = '#EAF7FF';
      badgeColor = '#0E76A8';
      heading = isHi
        ? 'FutureZar AI स्टाफ पोर्टल पर आपका स्वागत है'
        : 'You Have Been Invited to FutureZar Staff Portal';
      const rows = [
        { label: isHi ? 'पदनाम (Designation)' : 'Designation', value: designation },
        { label: isHi ? 'विभाग (Department)' : 'Department', value: department },
        { label: isHi ? 'आमंत्रितकर्ता' : 'Invited By', value: invitedByName },
        { label: isHi ? 'आमंत्रण समाप्ति' : 'Invitation Expires', value: expiresAtLabel },
      ];
      bodyHtml = isHi
        ? `<p style="margin:0 0 12px;">नमस्ते <strong>${escapeHtml(fullName)}</strong>,</p>
           <p style="margin:0 0 14px;">आपको <strong>FutureZar AI</strong> में <strong>${escapeHtml(designation)}</strong> (${escapeHtml(department)}) के रूप में शामिल होने के लिए आमंत्रित किया गया है। अपना पासवर्ड सेट करने और खाता सक्रिय करने के लिए नीचे क्लिक करें।</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('आमंत्रण स्वीकार करें', inviteUrl, '#FF8A35')}
           ${renderFallbackLinkBoxHtml(inviteUrl, 'hi')}
           <p style="margin:0;font-size:12px;color:#64748B;">यह एक-बार उपयोग आमंत्रण केवल आपके ईमेल पते के लिए मान्य है और हस्तांतरणीय नहीं है।</p>`
        : `<p style="margin:0 0 12px;">Hello <strong>${escapeHtml(fullName)}</strong>,</p>
           <p style="margin:0 0 14px;">You have been invited to join <strong>FutureZar AI</strong> as <strong>${escapeHtml(designation)}</strong> in the <strong>${escapeHtml(department)}</strong> department. Click below to verify your email, set your password, and activate your staff access.</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('Accept Staff Invitation', inviteUrl, '#FF8A35')}
           ${renderFallbackLinkBoxHtml(inviteUrl, 'en')}
           <p style="margin:0;font-size:12px;color:#64748B;">This single-use invitation is strictly bound to your email address and cannot be transferred to another email.</p>`;
      textLines = isHi
        ? [`नमस्ते ${fullName},`, '', `FutureZar AI में ${designation} (${department}) के रूप में शामिल होने के लिए लिंक खोलें:`, inviteUrl, '', `समाप्ति: ${expiresAtLabel}`]
        : [`Hello ${fullName},`, '', `You have been invited to join FutureZar AI as ${designation} (${department}). Open this link to accept:`, inviteUrl, '', `Expires: ${expiresAtLabel}`];
      break;
    }

    case 'staff_invitation_otp': {
      const fullName = sanitizeField(vars.fullName || 'Team Member', 120);
      const otpCode = String(vars.otpCode || '').replace(/[^0-9]/g, '').slice(0, 8);
      const expiresMinutes = sanitizeField(String(vars.expiresMinutes || '10'), 16);
      subject = isHi
        ? 'FutureZar AI — स्टाफ आमंत्रण ईमेल सत्यापन कोड'
        : 'FutureZar AI — Staff Invitation Email Verification Code';
      badge = isHi ? 'स्टाफ ईमेल सत्यापन' : 'Staff Email Verification';
      badgeBg = '#EAF7FF';
      badgeColor = '#0E76A8';
      heading = isHi ? 'अपना स्टाफ आमंत्रण ईमेल सत्यापित करें' : 'Verify Your Invited Email Address';
      bodyHtml = isHi
        ? `<p style="margin:0 0 12px;">नमस्ते <strong>${escapeHtml(fullName)}</strong>,</p>
           <p style="margin:0 0 14px;">अपना FutureZar स्टाफ खाता सक्रिय करने के लिए नीचे दिया गया 6-अंकीय सत्यापन कोड दर्ज करें:</p>
           <div style="margin:18px 0;padding:18px;border-radius:12px;background:#F5F8FA;border:2px dashed #159BD7;text-align:center;">
             <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#16324F;font-family:monospace;">${escapeHtml(otpCode)}</div>
           </div>
           <p style="margin:0;font-size:12px;color:#64748B;">यह कोड <strong>${escapeHtml(expiresMinutes)} मिनट</strong> में समाप्त हो जाएगा। कृपया इसे किसी के साथ साझा न करें।</p>`
        : `<p style="margin:0 0 12px;">Hello <strong>${escapeHtml(fullName)}</strong>,</p>
           <p style="margin:0 0 14px;">Enter the 6-digit verification code below to confirm your invited email address and complete your FutureZar staff onboarding:</p>
           <div style="margin:18px 0;padding:18px;border-radius:12px;background:#F5F8FA;border:2px dashed #159BD7;text-align:center;">
             <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#16324F;font-family:monospace;">${escapeHtml(otpCode)}</div>
           </div>
           <p style="margin:0;font-size:12px;color:#64748B;">This single-use code expires in <strong>${escapeHtml(expiresMinutes)} minutes</strong>. Never share this code with anyone.</p>`;
      textLines = [
        `Hello ${fullName},`,
        '',
        `Your FutureZar staff onboarding verification code: ${otpCode}`,
        `Expires in ${expiresMinutes} minutes.`,
      ];
      break;
    }

    case 'staff_invitation_accepted': {
      const fullName = sanitizeField(vars.fullName, 120);
      const designation = sanitizeField(vars.designation, 120);
      const department = sanitizeField(vars.department, 120);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/login`, 'portalUrl', false);
      subject = isHi
        ? 'FutureZar AI — आपका स्टाफ खाता सक्रिय हो गया है'
        : 'FutureZar AI — Your Staff Account Is Now Active';
      badge = isHi ? 'खाता सक्रिय' : 'Staff Account Active';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपका FutureZar स्टाफ खाता सक्रिय हो गया है' : 'Your FutureZar Staff Workspace Is Active';
      const rows = [
        { label: isHi ? 'पदनाम' : 'Designation', value: designation },
        { label: isHi ? 'विभाग' : 'Department', value: department },
      ];
      bodyHtml = isHi
        ? `<p style="margin:0 0 12px;">नमस्ते <strong>${escapeHtml(fullName)}</strong>,</p>
           <p style="margin:0 0 14px;">आपका आमंत्रण सफलतापूर्वक सत्यापित हो गया है और आपका FutureZar स्टाफ खाता अब सक्रिय है।</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('स्टाफ पोर्टल पर साइन इन करें', portalUrl, '#159BD7')}`
        : `<p style="margin:0 0 12px;">Hello <strong>${escapeHtml(fullName)}</strong>,</p>
           <p style="margin:0 0 14px;">Your staff invitation has been verified and your FutureZar AI workspace is now active. Sign in with your verified email and password to begin.</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('Sign In to Staff Portal', portalUrl, '#159BD7')}`;
      textLines = [
        `Hello ${fullName},`,
        '',
        `Your FutureZar staff account (${designation}, ${department}) is now active.`,
        `Sign in: ${portalUrl}`,
      ];
      break;
    }

    case 'contact_inquiry_otp': {
      const fullName = sanitizeField(vars.fullName || 'there', 120);
      const otpCode = String(vars.otpCode || '').replace(/[^0-9]/g, '').slice(0, 8);
      const expiresMinutes = sanitizeField(String(vars.expiresMinutes || '10'), 16);
      // Security: NEVER place OTP inside the email subject line
      subject = isHi
        ? 'FutureZar — पूछताछ के लिए ईमेल सत्यापन कोड'
        : 'FutureZar — Verify Your Email for Sales & Dataset Enquiry';
      badge = isHi ? 'ईमेल सत्यापन' : 'Email Verification';
      badgeBg = '#EAF7FF';
      badgeColor = '#0E76A8';
      heading = isHi ? 'अपना ईमेल पता सत्यापित करें' : 'Verify Your Email Address';
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(fullName)}</strong>,</p>
           <p>FutureZar बिक्री एवं डेटासेट पूछताछ फ़ॉर्म जमा करने से पहले कृपया नीचे दिया गया 6-अंकीय सत्यापन कोड दर्ज करें:</p>
           <div style="margin:20px 0;padding:18px;border-radius:12px;background:#F5F8FA;border:2px dashed #159BD7;text-align:center;">
             <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#16324F;font-family:monospace;">${escapeHtml(otpCode)}</div>
           </div>
           <p style="font-size:12px;color:#64748B;">यह एक-बार उपयोग कोड <strong>${escapeHtml(expiresMinutes)} मिनट</strong> में समाप्त हो जाएगा। यदि आपने यह अनुरोध नहीं किया है, तो कृपया इस ईमेल को अनदेखा करें।</p>`
        : `<p>Hello <strong>${escapeHtml(fullName)}</strong>,</p>
           <p>Please enter the 6-digit verification code below to verify your email address before submitting your enquiry to the FutureZar sales team:</p>
           <div style="margin:20px 0;padding:18px;border-radius:12px;background:#F5F8FA;border:2px dashed #159BD7;text-align:center;">
             <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#16324F;font-family:monospace;">${escapeHtml(otpCode)}</div>
           </div>
           <p style="font-size:12px;color:#64748B;">This single-use verification code expires in <strong>${escapeHtml(expiresMinutes)} minutes</strong>. Never share this code with anyone.</p>`;
      textLines = isHi
        ? [
            `नमस्ते ${fullName},`,
            '',
            `आपका FutureZar ईमेल सत्यापन कोड: ${otpCode}`,
            `यह कोड ${expiresMinutes} मिनट में समाप्त हो जाएगा।`,
          ]
        : [
            `Hello ${fullName},`,
            '',
            `Your FutureZar email verification code: ${otpCode}`,
            `This code expires in ${expiresMinutes} minutes. Never share it with anyone.`,
          ];
      break;
    }

    case 'contact_inquiry_acknowledgement': {
      const fullName = sanitizeField(vars.fullName, 120);
      const inquiryType = sanitizeField(vars.inquiryType, 120);
      const inquiryRef = sanitizeField(vars.inquiryRef, 64);
      const programTier = sanitizeField(vars.programTier || '', 120);
      const datasetCategory = sanitizeField(vars.datasetCategory || '', 140);
      const recordingHours = sanitizeField(vars.recordingHours || '', 100);
      subject = isHi ? 'FutureZar — आपकी पूछताछ प्राप्त हुई' : 'FutureZar — Thank You, Our Sales Team Will Contact You';
      badge = isHi ? 'पूछताछ पुष्टि' : 'Enquiry Received';
      heading = isHi ? 'FutureZar से संपर्क करने के लिए धन्यवाद' : 'Thank You for Reaching Out to FutureZar';
      const rows = [
        { label: isHi ? 'संदर्भ संख्या' : 'Reference ID', value: inquiryRef },
        { label: isHi ? 'श्रेणी' : 'Enquiry Category', value: inquiryType },
        programTier ? { label: isHi ? 'चुना गया प्रोग्राम' : 'Selected Program', value: programTier } : null,
        datasetCategory ? { label: isHi ? 'डेटासेट श्रेणी' : 'Dataset Category', value: datasetCategory } : null,
        recordingHours ? { label: isHi ? 'अनुमानित घंटे' : 'Estimated Volume', value: recordingHours } : null,
        { label: isHi ? 'संपर्क ईमेल' : 'Sales & Support Email', value: PUBLIC_SUPPORT_EMAIL },
      ].filter(Boolean);
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(fullName)}</strong>,</p>
           <p>आपकी आवश्यकता सफलतापूर्वक प्राप्त हो गई है। हमारी बिक्री (Sales) टीम इसकी समीक्षा करके जल्द ही आपसे संपर्क करेगी।</p>
           ${renderDetailRowsHtml(rows)}`
        : `<p>Hello <strong>${escapeHtml(fullName)}</strong>,</p>
           <p>Thank you for sharing your requirements with FutureZar. Our sales team has received your enquiry and will contact you shortly.</p>
           ${renderDetailRowsHtml(rows)}`;
      textLines = isHi
        ? [`नमस्ते ${fullName},`, '', `आपकी पूछताछ (${inquiryRef} — ${inquiryType}) प्राप्त हुई। हमारी बिक्री टीम जल्द ही आपसे संपर्क करेगी।`]
        : [`Hello ${fullName},`, '', `Thank you! We received your enquiry (${inquiryRef} — ${inquiryType}). Our sales team will contact you shortly.`];
      break;
    }

    case 'admin_inquiry_notification': {
      const fullName = sanitizeField(vars.fullName, 120);
      const inquirerEmail = sanitizeField(vars.inquirerEmail, 160);
      const mobile = sanitizeField(vars.mobile || 'Not provided', 32);
      const organization = sanitizeField(vars.organization || 'Not specified', 160);
      const inquiryType = sanitizeField(vars.inquiryType, 120);
      const inquiryRef = sanitizeField(vars.inquiryRef, 64);
      const programTier = sanitizeField(vars.programTier || '', 120);
      const datasetCategory = sanitizeField(vars.datasetCategory || '', 140);
      const recordingHours = sanitizeField(vars.recordingHours || '', 100);
      const emailVerifiedLabel = vars.emailVerified ? 'Verified via Email OTP' : 'Unverified';
      const messageSummary = sanitizeField(vars.messageSummary, 1000);
      subject = `FutureZar — New Website Inquiry (${sanitizeHeaderText(inquiryType, 60)})`;
      badge = 'Internal Inquiry Alert';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = 'New Public Contact Inquiry Received';
      const rows = [
        { label: 'Reference ID', value: inquiryRef },
        { label: 'Category', value: inquiryType },
        programTier ? { label: 'Selected Program', value: programTier } : null,
        datasetCategory ? { label: 'Dataset Category', value: datasetCategory } : null,
        recordingHours ? { label: 'Estimated Volume', value: recordingHours } : null,
        { label: 'Contact Name', value: fullName },
        { label: 'Email', value: `${inquirerEmail} (${emailVerifiedLabel})` },
        { label: 'Mobile', value: mobile },
        { label: 'Organization', value: organization },
      ].filter(Boolean);
      bodyHtml = `<p>A new inquiry was submitted via the FutureZar public contact form.</p>
        ${renderDetailRowsHtml(rows)}
        <div style="margin-top:14px;padding:14px;border-radius:10px;border:1px solid #E5EAF0;background:#FFFFFF;font-size:13px;white-space:pre-wrap;">${escapeHtml(messageSummary)}</div>`;
      textLines = [
        `New Website Inquiry (${inquiryRef})`,
        `Category: ${inquiryType}`,
        ...(programTier ? [`Program: ${programTier}`] : []),
        ...(datasetCategory ? [`Dataset Category: ${datasetCategory}`] : []),
        ...(recordingHours ? [`Estimated Volume: ${recordingHours}`] : []),
        `Name: ${fullName}`,
        `Email: ${inquirerEmail} (${emailVerifiedLabel})`,
        `Mobile: ${mobile}`,
        `Organization: ${organization}`,
        '',
        messageSummary,
      ];
      break;
    }

    case 'finance_notification': {
      const recipientName = sanitizeField(vars.recipientName, 120);
      const eventTitle = sanitizeField(vars.eventTitle, 140);
      const summary = sanitizeField(vars.summary, 800);
      const referenceId = sanitizeField(vars.referenceId || '', 64);
      const statusLabel = sanitizeField(vars.statusLabel || '', 64);
      subject = isHi ? 'FutureZar फाइनेंस — भुगतान / सत्यापन अपडेट' : 'FutureZar Finance — Account & Payout Update';
      badge = isHi ? 'फाइनेंस सूचना' : 'Finance Update';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = eventTitle;
      const rows = [
        referenceId ? { label: isHi ? 'संदर्भ आईडी' : 'Reference ID', value: referenceId } : null,
        statusLabel ? { label: isHi ? 'स्थिति' : 'Status', value: statusLabel } : null,
        { label: isHi ? 'फाइनेंस सहायता' : 'Finance Desk', value: 'finance@thefuturezar.ai' },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Hello'} <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p>${escapeHtml(summary)}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Hello'} ${recipientName},`,
        '',
        eventTitle,
        summary,
        referenceId ? `Reference: ${referenceId}` : '',
        statusLabel ? `Status: ${statusLabel}` : '',
        'Finance Desk: finance@thefuturezar.ai',
      ].filter(Boolean);
      break;
    }

    case 'meeting_confirmation': {
      const customerName = sanitizeField(vars.customerName, 120);
      const meetingTitle = sanitizeField(vars.meetingTitle, 140);
      const scheduledTimeLabel = sanitizeField(vars.scheduledTimeLabel, 120);
      const timezone = sanitizeField(vars.timezone, 64);
      const inquiryRef = sanitizeField(vars.inquiryRef || '', 64);
      const joinUrl = requireSafeUrl(vars.joinUrl || '', 'joinUrl', false);
      const rescheduleUrl = requireSafeUrl(vars.rescheduleUrl || '', 'rescheduleUrl', false);
      const cancelUrl = requireSafeUrl(vars.cancelUrl || '', 'cancelUrl', false);
      subject = isHi ? 'FutureZar — आपकी मीटिंग की पुष्टि हो गई है' : 'FutureZar — Sales Consultation Confirmed';
      badge = isHi ? 'मीटिंग पुष्ट' : 'Meeting Confirmed';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपकी मीटिंग बुक हो गई है' : 'Your Consultation Is Confirmed';
      const rows = [
        { label: isHi ? 'मीटिंग' : 'Session', value: meetingTitle },
        { label: isHi ? 'समय' : 'Scheduled Time', value: `${scheduledTimeLabel} (${timezone})` },
        inquiryRef ? { label: isHi ? 'पूछताछ संदर्भ' : 'Inquiry Reference', value: inquiryRef } : null,
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Hello'} <strong>${escapeHtml(customerName)}</strong>,</p>
        <p>${isHi ? 'FutureZar सेल्स टीम के साथ आपकी मीटिंग कन्फर्म हो गई है।' : 'Your consultation with the FutureZar team has been scheduled.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'मीटिंग में शामिल हों' : 'Join Meeting', joinUrl, '#159BD7')}
        ${rescheduleUrl || cancelUrl ? `<p style="font-size:12px;color:#64748B;">${rescheduleUrl ? `<a href="${escapeHtml(rescheduleUrl)}" style="color:#159BD7;">${isHi ? 'रीशेड्यूल करें' : 'Reschedule'}</a>` : ''}${rescheduleUrl && cancelUrl ? ' &bull; ' : ''}${cancelUrl ? `<a href="${escapeHtml(cancelUrl)}" style="color:#E11D48;">${isHi ? 'मीटिंग रद्द करें' : 'Cancel Meeting'}</a>` : ''}</p>` : ''}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Hello'} ${customerName},`,
        '',
        `${meetingTitle}: ${scheduledTimeLabel} (${timezone})`,
        inquiryRef ? `Inquiry Reference: ${inquiryRef}` : '',
        joinUrl ? `Join: ${joinUrl}` : '',
        rescheduleUrl ? `Reschedule: ${rescheduleUrl}` : '',
        cancelUrl ? `Cancel: ${cancelUrl}` : '',
      ].filter(Boolean);
      break;
    }

    case 'meeting_cancelled': {
      const customerName = sanitizeField(vars.customerName, 120);
      const meetingTitle = sanitizeField(vars.meetingTitle, 140);
      const scheduledTimeLabel = sanitizeField(vars.scheduledTimeLabel, 120);
      const reason = sanitizeField(vars.reason || '', 300);
      const rebookUrl = requireSafeUrl(vars.rebookUrl || '', 'rebookUrl', false);
      subject = isHi ? 'FutureZar — मीटिंग रद्द कर दी गई है' : 'FutureZar — Meeting Cancelled';
      badge = isHi ? 'मीटिंग रद्द' : 'Meeting Cancelled';
      badgeBg = '#FFF1F2';
      badgeColor = '#BE123C';
      heading = isHi ? 'आपकी मीटिंग रद्द हो गई है' : 'Your Scheduled Meeting Was Cancelled';
      const rows = [
        { label: isHi ? 'मीटिंग' : 'Session', value: meetingTitle },
        { label: isHi ? 'मूल समय' : 'Original Time', value: scheduledTimeLabel },
        reason ? { label: isHi ? 'कारण' : 'Reason', value: reason } : null,
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Hello'} <strong>${escapeHtml(customerName)}</strong>,</p>
        <p>${isHi ? 'नीचे दी गई मीटिंग रद्द कर दी गई है। आप अपने क्लाइंट डैशबोर्ड से कभी भी नया समय चुन सकते हैं।' : 'The meeting listed below has been cancelled. You may book a new slot anytime from your Client Dashboard.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'नई मीटिंग बुक करें' : 'Book a New Slot', rebookUrl, '#FF8A35')}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Hello'} ${customerName},`,
        '',
        `Cancelled: ${meetingTitle} (${scheduledTimeLabel})`,
        reason ? `Reason: ${reason}` : '',
        rebookUrl ? `Rebook: ${rebookUrl}` : '',
      ].filter(Boolean);
      break;
    }

    case 'meeting_rescheduled': {
      const customerName = sanitizeField(vars.customerName, 120);
      const meetingTitle = sanitizeField(vars.meetingTitle, 140);
      const previousTimeLabel = sanitizeField(vars.previousTimeLabel || '', 120);
      const newTimeLabel = sanitizeField(vars.newTimeLabel, 120);
      const timezone = sanitizeField(vars.timezone, 64);
      const joinUrl = requireSafeUrl(vars.joinUrl || '', 'joinUrl', false);
      subject = isHi ? 'FutureZar — मीटिंग का समय बदल गया है' : 'FutureZar — Meeting Rescheduled';
      badge = isHi ? 'मीटिंग रीशेड्यूल' : 'Meeting Rescheduled';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = isHi ? 'आपकी मीटिंग का नया समय' : 'Your Consultation Has Been Rescheduled';
      const rows = [
        { label: isHi ? 'मीटिंग' : 'Session', value: meetingTitle },
        previousTimeLabel ? { label: isHi ? 'पिछला समय' : 'Previous Time', value: previousTimeLabel } : null,
        { label: isHi ? 'नया समय' : 'New Time', value: `${newTimeLabel} (${timezone})` },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Hello'} <strong>${escapeHtml(customerName)}</strong>,</p>
        <p>${isHi ? 'आपकी मीटिंग नए समय पर रीशेड्यूल कर दी गई है।' : 'Your FutureZar meeting has been updated to the new time slot below.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'मीटिंग में शामिल हों' : 'Join Meeting', joinUrl, '#159BD7')}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Hello'} ${customerName},`,
        '',
        `Rescheduled: ${meetingTitle}`,
        previousTimeLabel ? `Previous: ${previousTimeLabel}` : '',
        `New Time: ${newTimeLabel} (${timezone})`,
        joinUrl ? `Join: ${joinUrl}` : '',
      ].filter(Boolean);
      break;
    }

    case 'meeting_reminder': {
      const customerName = sanitizeField(vars.customerName, 120);
      const meetingTitle = sanitizeField(vars.meetingTitle, 140);
      const scheduledTimeLabel = sanitizeField(vars.scheduledTimeLabel, 120);
      const timezone = sanitizeField(vars.timezone, 64);
      const reminderLeadLabel = sanitizeField(vars.reminderLeadLabel || (isHi ? 'जल्द शुरू होने वाली है' : 'Starting soon'), 80);
      const joinUrl = requireSafeUrl(vars.joinUrl || '', 'joinUrl', false);
      subject = isHi ? 'FutureZar — आगामी मीटिंग रिमाइंडर' : 'FutureZar — Upcoming Meeting Reminder';
      badge = reminderLeadLabel;
      heading = isHi ? 'आपकी मीटिंग जल्द शुरू होगी' : 'Reminder: Your Consultation Is Coming Up';
      const rows = [
        { label: isHi ? 'मीटिंग' : 'Session', value: meetingTitle },
        { label: isHi ? 'समय' : 'Scheduled Time', value: `${scheduledTimeLabel} (${timezone})` },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Hello'} <strong>${escapeHtml(customerName)}</strong>,</p>
        <p>${isHi ? 'यह आपकी आगामी FutureZar मीटिंग के लिए रिमाइंडर है।' : 'This is a friendly reminder for your upcoming consultation with FutureZar.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'मीटिंग में शामिल हों' : 'Join Meeting', joinUrl, '#159BD7')}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Hello'} ${customerName},`,
        '',
        `Reminder (${reminderLeadLabel}): ${meetingTitle}`,
        `Time: ${scheduledTimeLabel} (${timezone})`,
        joinUrl ? `Join: ${joinUrl}` : '',
      ].filter(Boolean);
      break;
    }

    case 'career_application_otp': {
      const applicantName = sanitizeField(vars.applicantName, 120);
      const jobTitle = sanitizeField(vars.jobTitle, 140);
      const otpCode = String(vars.otpCode || '').replace(/[^0-9]/g, '').slice(0, 8);
      const expiresMinutes = sanitizeField(String(vars.expiresMinutes || '10'), 16);
      // Security: NEVER place OTP inside the email subject line
      subject = isHi
        ? 'FutureZar करियर — आपका ईमेल सत्यापन कोड'
        : 'FutureZar Careers — Email Verification Code';
      badge = isHi ? 'आवेदन ईमेल सत्यापन' : 'Application Verification';
      badgeBg = '#EAF7FF';
      badgeColor = '#0E76A8';
      heading = isHi ? 'अपना करियर आवेदन ईमेल सत्यापित करें' : 'Verify Your Email for Your Application';
      const rows = [
        { label: isHi ? 'पद का नाम' : 'Position', value: jobTitle },
        { label: isHi ? 'वैधता' : 'Code Expires In', value: isHi ? `${expiresMinutes} मिनट` : `${expiresMinutes} minutes` },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(applicantName)}</strong>,</p>
           <p>FutureZar में <strong>${escapeHtml(jobTitle)}</strong> पद के लिए अपने आवेदन को सत्यापित करने हेतु नीचे दिया गया 6-अंकीय एक-बार उपयोग कोड दर्ज करें:</p>
           <div style="margin:20px 0;padding:18px;border-radius:12px;background:#F5F8FA;border:2px dashed #159BD7;text-align:center;">
             <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#16324F;font-family:monospace;">${escapeHtml(otpCode)}</div>
           </div>
           ${renderDetailRowsHtml(rows)}
           <p style="font-size:12px;color:#64748B;">यह कोड केवल इस आवेदन के लिए मान्य है और <strong>${escapeHtml(expiresMinutes)} मिनट</strong> में समाप्त हो जाएगा। कृपया इस कोड को किसी के साथ साझा न करें।</p>`
        : `<p>Hello <strong>${escapeHtml(applicantName)}</strong>,</p>
           <p>Enter the 6-digit verification code below to confirm your email address for your application to <strong>${escapeHtml(jobTitle)}</strong> at FutureZar:</p>
           <div style="margin:20px 0;padding:18px;border-radius:12px;background:#F5F8FA;border:2px dashed #159BD7;text-align:center;">
             <div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#16324F;font-family:monospace;">${escapeHtml(otpCode)}</div>
           </div>
           ${renderDetailRowsHtml(rows)}
           <p style="font-size:12px;color:#64748B;">This single-use code expires in <strong>${escapeHtml(expiresMinutes)} minutes</strong>. Never share this verification code with anyone.</p>`;
      textLines = isHi
        ? [
            `नमस्ते ${applicantName},`,
            '',
            `${jobTitle} के लिए आपका सत्यापन कोड: ${otpCode}`,
            `यह कोड ${expiresMinutes} मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।`,
          ]
        : [
            `Hello ${applicantName},`,
            '',
            `Your verification code for ${jobTitle}: ${otpCode}`,
            `This single-use code expires in ${expiresMinutes} minutes. Do not share it with anyone.`,
          ];
      break;
    }

    case 'career_application_received': {
      const applicantName = sanitizeField(vars.applicantName, 120);
      const jobTitle = sanitizeField(vars.jobTitle, 140);
      const applicationRef = sanitizeField(vars.applicationRef, 64);
      const department = sanitizeField(vars.department || '', 80);
      const location = sanitizeField(vars.location || '', 120);
      subject = isHi
        ? 'FutureZar करियर — आपका आवेदन प्राप्त हो गया है'
        : 'FutureZar Careers — Application Received';
      badge = isHi ? 'आवेदन प्राप्त हुआ' : 'Application Received';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आवेदन करने के लिए धन्यवाद' : 'Thank You for Applying to FutureZar';
      const rows = [
        { label: isHi ? 'आवेदन संदर्भ' : 'Application Reference', value: applicationRef },
        { label: isHi ? 'पद का नाम' : 'Role', value: jobTitle },
        department ? { label: isHi ? 'विभाग' : 'Department', value: department } : null,
        location ? { label: isHi ? 'स्थान' : 'Location', value: location } : null,
        { label: isHi ? 'स्थिति' : 'Status', value: isHi ? 'सबमिट किया गया' : 'Submitted' },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(applicantName)}</strong>,</p>
           <p>FutureZar में <strong>${escapeHtml(jobTitle)}</strong> पद के लिए आपका आवेदन सफलतापूर्वक प्राप्त हो गया है। हमारी भर्ती टीम आपके प्रोफ़ाइल की समीक्षा करेगी और यदि आपका अनुभव पद की आवश्यकताओं से मेल खाता है तो आपसे संपर्क करेगी।</p>
           ${renderDetailRowsHtml(rows)}`
        : `<p>Hello <strong>${escapeHtml(applicantName)}</strong>,</p>
           <p>We have received your application for <strong>${escapeHtml(jobTitle)}</strong> at FutureZar. Our recruitment team will review your submission and reach out if your profile matches the role requirements.</p>
           ${renderDetailRowsHtml(rows)}`;
      textLines = isHi
        ? [
            `नमस्ते ${applicantName},`,
            '',
            `${jobTitle} के लिए आपका आवेदन (${applicationRef}) प्राप्त हो गया है। हमारी भर्ती टीम जल्द समीक्षा करेगी।`,
          ]
        : [
            `Hello ${applicantName},`,
            '',
            `We received your application (${applicationRef}) for ${jobTitle}. Our recruitment team will review your submission.`,
          ];
      break;
    }

    case 'career_admin_new_application': {
      const applicantName = sanitizeField(vars.applicantName, 120);
      const applicantEmail = sanitizeField(vars.applicantEmail, 160);
      const applicantPhone = sanitizeField(vars.applicantPhone || 'Not provided', 40);
      const jobTitle = sanitizeField(vars.jobTitle, 140);
      const applicationRef = sanitizeField(vars.applicationRef, 64);
      const experience = sanitizeField(vars.experience || 'Not specified', 80);
      const location = sanitizeField(vars.location || 'Not specified', 120);
      const hasResume = vars.hasResume ? 'Attached (Private B2 — view via Admin Portal)' : 'Not attached';
      subject = `FutureZar Careers — New Application (${sanitizeHeaderText(jobTitle, 60)})`;
      badge = 'New Career Application';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = 'New Verified Job Application Received';
      const rows = [
        { label: 'Application Ref', value: applicationRef },
        { label: 'Job Title', value: jobTitle },
        { label: 'Applicant Name', value: applicantName },
        { label: 'Verified Email', value: applicantEmail },
        { label: 'Mobile', value: applicantPhone },
        { label: 'Location', value: location },
        { label: 'Experience', value: experience },
        { label: 'Resume', value: hasResume },
      ];
      bodyHtml = `<p>A new email-verified career application has been submitted. Review full details and securely download the resume inside the FutureZar Super Admin Command Center.</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [
        `New Verified Job Application (${applicationRef})`,
        `Role: ${jobTitle}`,
        `Applicant: ${applicantName} <${applicantEmail}>`,
        `Mobile: ${applicantPhone}`,
        `Location: ${location}`,
        `Experience: ${experience}`,
        `Resume: ${hasResume}`,
      ];
      break;
    }

    case 'career_application_status_update': {
      const applicantName = sanitizeField(vars.applicantName, 120);
      const jobTitle = sanitizeField(vars.jobTitle, 140);
      const applicationRef = sanitizeField(vars.applicationRef, 64);
      const newStatus = sanitizeField(vars.newStatus, 64);
      const applicantMessage = sanitizeField(vars.applicantMessage || '', 600);
      subject = isHi
        ? 'FutureZar करियर — आपके आवेदन की स्थिति अपडेट'
        : 'FutureZar Careers — Application Status Update';
      badge = isHi ? 'आवेदन अपडेट' : 'Application Update';
      badgeBg = '#EAF7FF';
      badgeColor = '#0E76A8';
      heading = isHi ? 'आपके आवेदन की स्थिति अपडेट हुई है' : 'Update on Your FutureZar Application';
      const rows = [
        { label: isHi ? 'आवेदन संदर्भ' : 'Application Reference', value: applicationRef },
        { label: isHi ? 'पद का नाम' : 'Role', value: jobTitle },
        { label: isHi ? 'नई स्थिति' : 'Current Status', value: newStatus },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(applicantName)}</strong>,</p>
           <p><strong>${escapeHtml(jobTitle)}</strong> के लिए आपके आवेदन की स्थिति अपडेट कर दी गई है।</p>
           ${renderDetailRowsHtml(rows)}
           ${applicantMessage ? `<p>${escapeHtml(applicantMessage)}</p>` : ''}`
        : `<p>Hello <strong>${escapeHtml(applicantName)}</strong>,</p>
           <p>There has been an update to your application for <strong>${escapeHtml(jobTitle)}</strong> at FutureZar.</p>
           ${renderDetailRowsHtml(rows)}
           ${applicantMessage ? `<p>${escapeHtml(applicantMessage)}</p>` : ''}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Hello'} ${applicantName},`,
        '',
        `Application (${applicationRef}) for ${jobTitle} — Status: ${newStatus}`,
        applicantMessage || '',
      ].filter(Boolean);
      break;
    }

    case 'client_inquiry_received': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const organization = sanitizeField(vars.organization, 160);
      const inquiryRef = sanitizeField(vars.inquiryRef, 64);
      const inquiryCategory = sanitizeField(vars.inquiryCategory, 120);
      const datasetTitle = sanitizeField(vars.datasetTitle || '', 140);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/corporate/dashboard`, 'portalUrl', false);
      subject = isHi
        ? `FutureZar — आपका डेटासेट अनुरोध प्राप्त हुआ (${sanitizeHeaderText(inquiryRef, 32)})`
        : `FutureZar — Dataset Inquiry Received (${sanitizeHeaderText(inquiryRef, 32)})`;
      badge = isHi ? 'डेटासेट पूछताछ प्राप्त' : 'Dataset Inquiry Received';
      heading = isHi ? 'हमें आपका डेटासेट अनुरोध मिल गया है' : 'We Received Your Dataset Inquiry';
      const rows = [
        { label: isHi ? 'संदर्भ आईडी' : 'Inquiry Reference', value: inquiryRef },
        { label: isHi ? 'संगठन' : 'Organization', value: organization },
        { label: isHi ? 'श्रेणी / प्रकार' : 'Category / Program', value: inquiryCategory },
        datasetTitle ? { label: isHi ? 'डेटासेट' : 'Dataset', value: datasetTitle } : null,
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>FutureZar के साथ अपनी डेटासेट आवश्यकता साझा करने के लिए धन्यवाद। हमारी समाधान टीम इसकी समीक्षा कर रही है और आपके क्लाइंट पोर्टल पर कोटेशन या परामर्श अपडेट साझा करेगी।</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('क्लाइंट पोर्टल खोलें', portalUrl, '#159BD7')}`
        : `<p>Dear <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>Thank you for submitting your dataset requirement to FutureZar. Our solutions team is reviewing your scope and will follow up inside your Client Portal with next steps or a formal quotation.</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('Open Client Portal', portalUrl, '#159BD7')}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`,
        '',
        `Inquiry Reference: ${inquiryRef}`,
        `Organization: ${organization}`,
        `Category: ${inquiryCategory}`,
        datasetTitle ? `Dataset: ${datasetTitle}` : '',
        portalUrl ? `Client Portal: ${portalUrl}` : '',
      ].filter(Boolean);
      break;
    }

    case 'admin_client_inquiry_notification': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const organization = sanitizeField(vars.organization, 160);
      const clientEmail = sanitizeField(vars.clientEmail, 160);
      const inquiryRef = sanitizeField(vars.inquiryRef, 64);
      const inquiryCategory = sanitizeField(vars.inquiryCategory, 120);
      const datasetTitle = sanitizeField(vars.datasetTitle || 'Custom / General', 140);
      const expectedVolume = sanitizeField(vars.expectedVolume || 'Not specified', 120);
      subject = `FutureZar Marketplace — New Client Inquiry (${sanitizeHeaderText(inquiryRef, 32)})`;
      badge = 'New Client Inquiry';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = 'New Approved Client Dataset Inquiry';
      const rows = [
        { label: 'Inquiry Reference', value: inquiryRef },
        { label: 'Organization', value: organization },
        { label: 'Contact Person', value: contactPerson },
        { label: 'Client Email', value: clientEmail },
        { label: 'Program / Category', value: inquiryCategory },
        { label: 'Dataset', value: datasetTitle },
        { label: 'Requested Volume', value: expectedVolume },
      ];
      bodyHtml = `<p>An approved client submitted a dataset inquiry from the FutureZar Client Marketplace. Review details and prepare a quotation inside the Super Admin Command Center.</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [
        `New Client Dataset Inquiry (${inquiryRef})`,
        `Organization: ${organization}`,
        `Contact: ${contactPerson} <${clientEmail}>`,
        `Program/Category: ${inquiryCategory}`,
        `Dataset: ${datasetTitle}`,
        `Volume: ${expectedVolume}`,
      ];
      break;
    }

    case 'client_quotation_sent': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const organization = sanitizeField(vars.organization, 160);
      const quotationRef = sanitizeField(vars.quotationRef, 64);
      const versionNumber = sanitizeField(String(vars.versionNumber || '1'), 16);
      const totalLabel = sanitizeField(vars.totalLabel, 64);
      const validUntil = sanitizeField(vars.validUntil, 40);
      const inquiryRef = sanitizeField(vars.inquiryRef || '', 64);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/corporate/dashboard`, 'portalUrl', false);
      subject = isHi
        ? `FutureZar — आपका कोटेशन तैयार है (${sanitizeHeaderText(quotationRef, 32)} v${sanitizeHeaderText(versionNumber, 8)})`
        : `FutureZar — Quotation Ready for Review (${sanitizeHeaderText(quotationRef, 32)} v${sanitizeHeaderText(versionNumber, 8)})`;
      badge = isHi ? 'कोटेशन उपलब्ध' : 'Quotation Available';
      badgeBg = '#EAF7FF';
      badgeColor = '#0E76A8';
      heading = isHi ? 'आपका डेटासेट कोटेशन समीक्षा के लिए तैयार है' : 'Your FutureZar Quotation Is Ready';
      const rows = [
        { label: isHi ? 'कोटेशन संदर्भ' : 'Quotation Reference', value: `${quotationRef} (v${versionNumber})` },
        inquiryRef ? { label: isHi ? 'पूछताछ संदर्भ' : 'Inquiry Reference', value: inquiryRef } : null,
        { label: isHi ? 'संगठन' : 'Organization', value: organization },
        { label: isHi ? 'कुल राशि' : 'Quoted Total', value: totalLabel },
        { label: isHi ? 'वैधता तिथि' : 'Valid Until', value: validUntil },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>आपकी पूछताछ के लिए FutureZar का कोटेशन (संस्करण v${escapeHtml(versionNumber)}) आपके क्लाइंट पोर्टल पर प्रकाशित कर दिया गया है। कृपया विवरण देखें और स्वीकार, अस्वीकार या स्पष्टीकरण का अनुरोध करें।</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('पोर्टल में कोटेशन देखें', portalUrl, '#FF8A35')}`
        : `<p>Dear <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>Quotation <strong>${escapeHtml(quotationRef)} (v${escapeHtml(versionNumber)})</strong> is now ready in your FutureZar Client Portal. Sign in to review line items, scope, milestones, and respond directly.</p>
           ${renderDetailRowsHtml(rows)}
           ${renderCtaButtonHtml('Review Quotation in Portal', portalUrl, '#FF8A35')}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`,
        '',
        `Quotation: ${quotationRef} (v${versionNumber})`,
        `Organization: ${organization}`,
        `Total: ${totalLabel}`,
        `Valid Until: ${validUntil}`,
        portalUrl ? `Review in Portal: ${portalUrl}` : '',
      ].filter(Boolean);
      break;
    }

    case 'admin_quotation_response_notification': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const organization = sanitizeField(vars.organization, 160);
      const quotationRef = sanitizeField(vars.quotationRef, 64);
      const versionNumber = sanitizeField(String(vars.versionNumber || '1'), 16);
      const responseAction = sanitizeField(vars.responseAction, 64);
      const clientComment = sanitizeField(vars.clientComment || '', 600);
      subject = `FutureZar Quotation Update — ${sanitizeHeaderText(quotationRef, 32)} (${sanitizeHeaderText(responseAction, 32)})`;
      badge = 'Client Quotation Response';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = `Client Responded to Quotation ${quotationRef}`;
      const rows = [
        { label: 'Quotation Reference', value: `${quotationRef} (v${versionNumber})` },
        { label: 'Organization', value: organization },
        { label: 'Contact Person', value: contactPerson },
        { label: 'Recorded Decision', value: responseAction },
      ];
      bodyHtml = `<p>A verified client recorded a response to their FutureZar quotation inside the Client Portal.</p>
        ${renderDetailRowsHtml(rows)}
        ${clientComment ? `<p><strong>Client Note:</strong> ${escapeHtml(clientComment)}</p>` : ''}`;
      textLines = [
        `Client Quotation Response: ${quotationRef} (v${versionNumber})`,
        `Organization: ${organization} (${contactPerson})`,
        `Decision: ${responseAction}`,
        clientComment ? `Client Note: ${clientComment}` : '',
      ].filter(Boolean);
      break;
    }

    case 'client_quotation_response_confirmation': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const quotationRef = sanitizeField(vars.quotationRef, 64);
      const versionNumber = sanitizeField(String(vars.versionNumber || '1'), 16);
      const responseAction = sanitizeField(vars.responseAction, 64);
      subject = isHi
        ? `FutureZar — कोटेशन प्रतिक्रिया दर्ज (${sanitizeHeaderText(quotationRef, 32)})`
        : `FutureZar — Quotation Response Recorded (${sanitizeHeaderText(quotationRef, 32)})`;
      badge = isHi ? 'कोटेशन अपडेट' : 'Quotation Recorded';
      heading = isHi ? 'आपकी कोटेशन प्रतिक्रिया दर्ज हो गई है' : 'Your Quotation Response Has Been Recorded';
      const rows = [
        { label: isHi ? 'कोटेशन संदर्भ' : 'Quotation Reference', value: `${quotationRef} (v${versionNumber})` },
        { label: isHi ? 'दर्ज स्थिति' : 'Recorded Status', value: responseAction },
      ];
      bodyHtml = isHi
        ? `<p>नमस्ते <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>कोटेशन <strong>${escapeHtml(quotationRef)} (v${escapeHtml(versionNumber)})</strong> पर आपकी प्रतिक्रिया (<strong>${escapeHtml(responseAction)}</strong>) सफलतापूर्वक दर्ज कर ली गई है। हमारी टीम अगले चरणों के लिए आपसे संपर्क करेगी।</p>
           ${renderDetailRowsHtml(rows)}`
        : `<p>Dear <strong>${escapeHtml(contactPerson)}</strong>,</p>
           <p>Your response (<strong>${escapeHtml(responseAction)}</strong>) on quotation <strong>${escapeHtml(quotationRef)} (v${escapeHtml(versionNumber)})</strong> has been recorded. Note that quotation acceptance records commercial scope agreement only and does not process payment automatically—our team will follow up with next steps.</p>
           ${renderDetailRowsHtml(rows)}`;
      textLines = [
        `${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`,
        '',
        `Quotation: ${quotationRef} (v${versionNumber})`,
        `Recorded Status: ${responseAction}`,
      ];
      break;
    }

    case 'order_created': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const quotationRef = sanitizeField(vars.quotationRef, 64);
      const totalLabel = sanitizeField(vars.totalLabel, 64);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/corporate/dashboard`, 'portalUrl', false);
      subject = isHi
        ? `FutureZar — ऑर्डर बनाया गया (${sanitizeHeaderText(orderRef, 32)})`
        : `FutureZar — Order Created (${sanitizeHeaderText(orderRef, 32)})`;
      badge = isHi ? 'ऑर्डर तैयार' : 'Order Created';
      heading = isHi ? 'आपका डेटासेट ऑर्डर बन गया है' : 'Your Dataset Order Has Been Created';
      const rows = [
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        { label: isHi ? 'स्वीकृत कोटेशन' : 'Accepted Quotation', value: quotationRef },
        { label: isHi ? 'देय राशि' : 'Payable Total', value: totalLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'आपके स्वीकृत कोटेशन के आधार पर ऑर्डर तैयार कर दिया गया है। भुगतान सत्यापित होने के बाद डेटासेट एक्सेस सक्रिय होगा।' : 'Your order has been created from your accepted quotation snapshot. Dataset access activates automatically only after server-verified payment capture.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'ऑर्डर देखें' : 'View Order in Portal', portalUrl, '#159BD7')}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Order: ${orderRef}`, `Quotation: ${quotationRef}`, `Total: ${totalLabel}`];
      break;
    }

    case 'payment_successful': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const paymentRef = sanitizeField(vars.paymentRef, 64);
      const totalLabel = sanitizeField(vars.totalLabel, 64);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/corporate/dashboard`, 'portalUrl', false);
      subject = isHi
        ? `FutureZar फाइनेंस — भुगतान सत्यापित (${sanitizeHeaderText(orderRef, 32)})`
        : `FutureZar Finance — Payment Verified (${sanitizeHeaderText(orderRef, 32)})`;
      badge = isHi ? 'भुगतान सफल' : 'Payment Verified';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपका भुगतान सफलतापूर्वक सत्यापित हो गया है' : 'Your Payment Has Been Verified';
      const rows = [
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        { label: isHi ? 'भुगतान संदर्भ' : 'Payment Reference', value: paymentRef },
        { label: isHi ? 'प्राप्त राशि' : 'Amount Verified', value: totalLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'हमने आपके भुगतान को सफलतापूर्वक सत्यापित कर लिया है। आपके ऑर्डर के लिए अधिकृत डेटासेट एक्सेस अब आपके क्लाइंट पोर्टल में उपलब्ध है।' : 'We have verified and captured your payment on our server. Your authorized dataset entitlements are now available in your Client Portal.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'डेटासेट एक्सेस खोलें' : 'Open Dataset Access', portalUrl, '#047857')}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Order: ${orderRef}`, `Payment Ref: ${paymentRef}`, `Amount Verified: ${totalLabel}`];
      break;
    }

    case 'payment_failed': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const totalLabel = sanitizeField(vars.totalLabel, 64);
      const failureReason = sanitizeField(vars.failureReason || (isHi ? 'भुगतान पूरा नहीं हो सका।' : 'Payment could not be completed.'), 240);
      subject = isHi
        ? `FutureZar फाइनेंस — भुगतान असफल (${sanitizeHeaderText(orderRef, 32)})`
        : `FutureZar Finance — Payment Failed (${sanitizeHeaderText(orderRef, 32)})`;
      badge = isHi ? 'भुगतान असफल' : 'Payment Failed';
      badgeBg = '#FFF1F2';
      badgeColor = '#BE123C';
      heading = isHi ? 'आपका भुगतान पूरा नहीं हो सका' : 'Payment Attempt Could Not Be Completed';
      const rows = [
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        { label: isHi ? 'राशि' : 'Amount', value: totalLabel },
        { label: isHi ? 'विवरण' : 'Details', value: failureReason },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'आपके ऑर्डर के लिए भुगतान सत्यापित नहीं हो सका। आप अपने क्लाइंट पोर्टल से पुनः प्रयास कर सकते हैं या सहायता के लिए finance@thefuturezar.ai पर संपर्क करें।' : 'Payment for your order did not succeed and no dataset access has been activated. You may retry payment from your Client Portal or contact finance@thefuturezar.ai.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Order: ${orderRef}`, `Amount: ${totalLabel}`, `Reason: ${failureReason}`];
      break;
    }

    case 'payment_pending': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const totalLabel = sanitizeField(vars.totalLabel, 64);
      subject = isHi
        ? `FutureZar फाइनेंस — भुगतान सत्यापन लंबित (${sanitizeHeaderText(orderRef, 32)})`
        : `FutureZar Finance — Payment Pending Verification (${sanitizeHeaderText(orderRef, 32)})`;
      badge = isHi ? 'सत्यापन लंबित' : 'Payment Pending';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = isHi ? 'आपका भुगतान पुष्टि की प्रतीक्षा में है' : 'Payment Is Pending Verification';
      const rows = [
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        { label: isHi ? 'राशि' : 'Amount', value: totalLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'भुगतान गेटवे से अंतिम पुष्टि प्राप्त होने तक आपका ऑर्डर लंबित है। पुष्टि होते ही डेटासेट एक्सेस सक्रिय कर दिया जाएगा।' : 'Your payment is awaiting final confirmation from the payment gateway. Dataset entitlements will activate automatically once payment capture is verified.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Order: ${orderRef} (${totalLabel}) — Pending verification.`];
      break;
    }

    case 'refund_initiated': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const refundRef = sanitizeField(vars.refundRef, 64);
      const refundAmountLabel = sanitizeField(vars.refundAmountLabel, 64);
      subject = isHi
        ? `FutureZar फाइनेंस — रिफंड शुरू किया गया (${sanitizeHeaderText(refundRef, 32)})`
        : `FutureZar Finance — Refund Initiated (${sanitizeHeaderText(refundRef, 32)})`;
      badge = isHi ? 'रिफंड शुरू' : 'Refund Initiated';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = isHi ? 'आपका रिफंड अनुरोध शुरू कर दिया गया है' : 'Your Refund Has Been Initiated';
      const rows = [
        { label: isHi ? 'रिफंड संदर्भ' : 'Refund Reference', value: refundRef },
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        { label: isHi ? 'रिफंड राशि' : 'Refund Amount', value: refundAmountLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'आपके ऑर्डर के लिए रिफंड प्रक्रिया शुरू कर दी गई है। संबंधित डेटासेट एक्सेस नीति के अनुसार अपडेट किया गया है।' : 'A refund has been initiated for your order. Associated dataset access has been updated accordingly.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Refund ${refundRef} initiated for order ${orderRef}: ${refundAmountLabel}`];
      break;
    }

    case 'refund_completed': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const refundRef = sanitizeField(vars.refundRef, 64);
      const refundAmountLabel = sanitizeField(vars.refundAmountLabel, 64);
      subject = isHi
        ? `FutureZar फाइनेंस — रिफंड पूर्ण हुआ (${sanitizeHeaderText(refundRef, 32)})`
        : `FutureZar Finance — Refund Completed (${sanitizeHeaderText(refundRef, 32)})`;
      badge = isHi ? 'रिफंड पूर्ण' : 'Refund Completed';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपका रिफंड पूरा हो गया है' : 'Your Refund Has Been Completed';
      const rows = [
        { label: isHi ? 'रिफंड संदर्भ' : 'Refund Reference', value: refundRef },
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        { label: isHi ? 'रिफंड राशि' : 'Refunded Amount', value: refundAmountLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'आपका रिफंड सफलतापूर्वक प्रोसेस कर दिया गया है। बैंक सेटलमेंट में कुछ कार्यदिवस लग सकते हैं।' : 'Your refund has been completed by the payment provider. Settlement to your original payment method follows standard banking timelines.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Refund ${refundRef} completed for order ${orderRef}: ${refundAmountLabel}`];
      break;
    }

    case 'dataset_access_activated': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const orderRef = sanitizeField(vars.orderRef, 64);
      const datasetTitle = sanitizeField(vars.datasetTitle, 160);
      const expiresAtLabel = sanitizeField(vars.expiresAtLabel || '', 64);
      const portalUrl = requireSafeUrl(vars.portalUrl || `${PUBLIC_WEBSITE_DISPLAY}/corporate/dashboard`, 'portalUrl', false);
      subject = isHi
        ? `FutureZar — डेटासेट एक्सेस सक्रिय हुआ (${sanitizeHeaderText(orderRef, 32)})`
        : `FutureZar — Dataset Access Activated (${sanitizeHeaderText(orderRef, 32)})`;
      badge = isHi ? 'डेटासेट एक्सेस सक्रिय' : 'Access Activated';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपका अधिकृत डेटासेट एक्सेस तैयार है' : 'Your Authorized Dataset Access Is Active';
      const rows = [
        { label: isHi ? 'डेटासेट / स्कोप' : 'Dataset / Scope', value: datasetTitle },
        { label: isHi ? 'ऑर्डर संदर्भ' : 'Order Reference', value: orderRef },
        expiresAtLabel ? { label: isHi ? 'एक्सेस वैधता' : 'Access Valid Until', value: expiresAtLabel } : null,
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'आपका भुगतान सत्यापित हो गया है और सुरक्षित डाउनलोड एक्सेस अब आपके क्लाइंट पोर्टल में उपलब्ध है।' : 'Your paid dataset entitlement is now active. Sign in to your Client Portal to generate short-lived authorized download links.'}</p>
        ${renderDetailRowsHtml(rows)}
        ${renderCtaButtonHtml(isHi ? 'डाउनलोड सेंटर खोलें' : 'Open Download Center', portalUrl, '#FF8A35')}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Dataset Access Activated: ${datasetTitle} (Order ${orderRef})`];
      break;
    }

    case 'dataset_access_expiring': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const datasetTitle = sanitizeField(vars.datasetTitle, 160);
      const expiresAtLabel = sanitizeField(vars.expiresAtLabel, 64);
      subject = isHi
        ? 'FutureZar — डेटासेट डाउनलोड एक्सेस जल्द समाप्त होने वाला है'
        : 'FutureZar — Dataset Access Expiring Soon';
      badge = isHi ? 'एक्सेस रिमाइंडर' : 'Access Expiring';
      badgeBg = '#FFF4EB';
      badgeColor = '#D96814';
      heading = isHi ? 'आपका डेटासेट एक्सेस जल्द समाप्त होगा' : 'Your Dataset Download Access Is Expiring Soon';
      const rows = [
        { label: isHi ? 'डेटासेट' : 'Dataset', value: datasetTitle },
        { label: isHi ? 'समाप्ति तिथि' : 'Expires On', value: expiresAtLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'कृपया समाप्ति तिथि से पहले अपने अधिकृत डेटासेट डाउनलोड पूरे कर लें या विस्तार के लिए संपर्क करें।' : 'Please complete your authorized dataset downloads before the access expiry date, or reach out to extend your license window.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Dataset Access Expiring: ${datasetTitle} on ${expiresAtLabel}`];
      break;
    }

    case 'dataset_access_revoked': {
      const contactPerson = sanitizeField(vars.contactPerson, 120);
      const datasetTitle = sanitizeField(vars.datasetTitle, 160);
      const reason = sanitizeField(vars.reason, 300);
      subject = isHi
        ? 'FutureZar — डेटासेट एक्सेस अपडेट (निलंबित / निरस्त)'
        : 'FutureZar — Dataset Access Revoked or Suspended';
      badge = isHi ? 'एक्सेस निरस्त' : 'Access Updated';
      badgeBg = '#FFF1F2';
      badgeColor = '#BE123C';
      heading = isHi ? 'डेटासेट डाउनलोड एक्सेस निष्क्रिय कर दिया गया है' : 'Dataset Access Has Been Revoked or Suspended';
      const rows = [
        { label: isHi ? 'डेटासेट' : 'Dataset', value: datasetTitle },
        { label: isHi ? 'कारण' : 'Reason', value: reason },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(contactPerson)}</strong>,</p>
        <p>${isHi ? 'नीचे दिए गए डेटासेट के लिए डाउनलोड एक्सेस निष्क्रिय कर दिया गया है। किसी भी प्रश्न के लिए contact@thefuturezar.ai पर संपर्क करें।' : 'Download access for the dataset below is no longer active. Please contact contact@thefuturezar.ai if you have questions.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${contactPerson},`, '', `Dataset Access Revoked: ${datasetTitle}. Reason: ${reason}`];
      break;
    }

    case 'pan_verification_updated': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const panMasked = sanitizeField(vars.panMasked, 20);
      const kycStatus = sanitizeField(vars.kycStatus, 40);
      const remarks = sanitizeField(vars.remarks || '', 260);
      const isVerified = kycStatus === 'Verified';
      subject = isHi
        ? `FutureZar फाइनेंस — PAN सत्यापन स्थिति: ${sanitizeHeaderText(kycStatus, 32)}`
        : `FutureZar Finance — PAN Verification Update (${sanitizeHeaderText(kycStatus, 32)})`;
      badge = isHi ? 'PAN सत्यापन' : 'PAN Verification';
      badgeBg = isVerified ? '#ECFDF5' : kycStatus === 'UnderReview' || kycStatus === 'Pending' ? '#FFF4EB' : '#FFF1F2';
      badgeColor = isVerified ? '#047857' : kycStatus === 'UnderReview' || kycStatus === 'Pending' ? '#D96814' : '#BE123C';
      heading = isHi ? `PAN सत्यापन स्थिति: ${kycStatus}` : `PAN Verification Status: ${kycStatus}`;
      const rows = [
        { label: isHi ? 'मास्क्ड PAN' : 'Masked PAN', value: panMasked },
        { label: isHi ? 'स्थिति' : 'Status', value: kycStatus },
      ];
      if (remarks) rows.push({ label: isHi ? 'विवरण / टिप्पणी' : 'Remarks', value: remarks });
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'आपके PAN सत्यापन रिकॉर्ड की स्थिति अपडेट की गई है। सहायता के लिए finance@thefuturezar.ai पर संपर्क करें।' : 'Your PAN verification record has been updated. For assistance, contact finance@thefuturezar.ai.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `PAN (${panMasked}) Status: ${kycStatus}`, remarks ? `Remarks: ${remarks}` : ''].filter(Boolean);
      break;
    }

    case 'bank_verification_updated': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const maskedAccountNumber = sanitizeField(vars.maskedAccountNumber, 32);
      const kycStatus = sanitizeField(vars.kycStatus, 40);
      const remarks = sanitizeField(vars.remarks || '', 260);
      const isVerified = kycStatus === 'Verified';
      subject = isHi
        ? `FutureZar फाइनेंस — बैंक खाता सत्यापन स्थिति: ${sanitizeHeaderText(kycStatus, 32)}`
        : `FutureZar Finance — Bank Account Verification Update (${sanitizeHeaderText(kycStatus, 32)})`;
      badge = isHi ? 'बैंक सत्यापन' : 'Bank Verification';
      badgeBg = isVerified ? '#ECFDF5' : kycStatus === 'UnderReview' || kycStatus === 'Pending' ? '#FFF4EB' : '#FFF1F2';
      badgeColor = isVerified ? '#047857' : kycStatus === 'UnderReview' || kycStatus === 'Pending' ? '#D96814' : '#BE123C';
      heading = isHi ? `बैंक खाता सत्यापन स्थिति: ${kycStatus}` : `Bank Verification Status: ${kycStatus}`;
      const rows = [
        { label: isHi ? 'मास्क्ड खाता संख्या' : 'Masked Account', value: maskedAccountNumber },
        { label: isHi ? 'स्थिति' : 'Status', value: kycStatus },
      ];
      if (remarks) rows.push({ label: isHi ? 'विवरण / टिप्पणी' : 'Remarks', value: remarks });
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'आपके बैंक खाते के सत्यापन की स्थिति अपडेट हो गई है। सहायता के लिए finance@thefuturezar.ai पर संपर्क करें।' : 'Your bank account verification record has been updated. For assistance, contact finance@thefuturezar.ai.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `Bank Account (${maskedAccountNumber}) Status: ${kycStatus}`, remarks ? `Remarks: ${remarks}` : ''].filter(Boolean);
      break;
    }

    case 'withdrawal_requested': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const withdrawalRef = sanitizeField(vars.withdrawalRef, 48);
      const amountLabel = sanitizeField(vars.amountLabel, 48);
      subject = isHi
        ? `FutureZar फाइनेंस — निकासी अनुरोध प्राप्त (${sanitizeHeaderText(withdrawalRef, 32)})`
        : `FutureZar Finance — Withdrawal Request Received (${sanitizeHeaderText(withdrawalRef, 32)})`;
      badge = isHi ? 'निकासी अनुरोध' : 'Withdrawal Requested';
      badgeBg = '#EAF7FF';
      badgeColor = '#159BD7';
      heading = isHi ? 'आपका निकासी अनुरोध प्राप्त हो गया है' : 'Your Withdrawal Request Has Been Received';
      const rows = [
        { label: isHi ? 'अनुरोध संदर्भ' : 'Request ID', value: withdrawalRef },
        { label: isHi ? 'राशि' : 'Amount', value: amountLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'आपका निकासी अनुरोध हमारी फाइनेंस टीम द्वारा समीक्षा के लिए दर्ज कर लिया गया है।' : 'Your withdrawal request has been queued for authorized Finance review and disbursement.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `Withdrawal Request: ${withdrawalRef} (${amountLabel}) received.`];
      break;
    }

    case 'withdrawal_approved': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const withdrawalRef = sanitizeField(vars.withdrawalRef, 48);
      const amountLabel = sanitizeField(vars.amountLabel, 48);
      subject = isHi
        ? `FutureZar फाइनेंस — निकासी अनुरोध स्वीकृत (${sanitizeHeaderText(withdrawalRef, 32)})`
        : `FutureZar Finance — Withdrawal Approved (${sanitizeHeaderText(withdrawalRef, 32)})`;
      badge = isHi ? 'निकासी स्वीकृत' : 'Withdrawal Approved';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपका निकासी अनुरोध स्वीकृत हो गया है' : 'Your Withdrawal Request Is Approved';
      const rows = [
        { label: isHi ? 'अनुरोध संदर्भ' : 'Request ID', value: withdrawalRef },
        { label: isHi ? 'स्वीकृत राशि' : 'Approved Amount', value: amountLabel },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'आपका निकासी अनुरोध स्वीकृत कर लिया गया है और राशि भुगतान प्रक्रिया के लिए आरक्षित है।' : 'Your withdrawal request has been approved and funds are reserved for bank disbursement. You will be notified once the transfer is confirmed.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `Withdrawal Approved: ${withdrawalRef} (${amountLabel}).`];
      break;
    }

    case 'withdrawal_rejected': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const withdrawalRef = sanitizeField(vars.withdrawalRef, 48);
      const amountLabel = sanitizeField(vars.amountLabel, 48);
      const reason = sanitizeField(vars.reason, 280);
      subject = isHi
        ? `FutureZar फाइनेंस — निकासी अनुरोध अस्वीकृत (${sanitizeHeaderText(withdrawalRef, 32)})`
        : `FutureZar Finance — Withdrawal Rejected (${sanitizeHeaderText(withdrawalRef, 32)})`;
      badge = isHi ? 'निकासी अस्वीकृत' : 'Withdrawal Rejected';
      badgeBg = '#FFF1F2';
      badgeColor = '#BE123C';
      heading = isHi ? 'आपका निकासी अनुरोध अस्वीकृत कर दिया गया है' : 'Your Withdrawal Request Was Rejected';
      const rows = [
        { label: isHi ? 'अनुरोध संदर्भ' : 'Request ID', value: withdrawalRef },
        { label: isHi ? 'राशि' : 'Amount', value: amountLabel },
        { label: isHi ? 'कारण' : 'Reason', value: reason },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'नीचे दिए गए कारण से आपका निकासी अनुरोध अस्वीकृत किया गया है। यदि कोई राशि होल्ड पर थी, तो उसे आपके वॉलेट में वापस जोड़ दिया गया है।' : 'Your withdrawal request was rejected for the reason below. Any reserved balance has been returned to your available wallet balance.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `Withdrawal Rejected: ${withdrawalRef} (${amountLabel}). Reason: ${reason}`];
      break;
    }

    case 'payout_completed': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const withdrawalRef = sanitizeField(vars.withdrawalRef, 48);
      const amountLabel = sanitizeField(vars.amountLabel, 48);
      const paymentReference = sanitizeField(vars.paymentReference, 80);
      subject = isHi
        ? `FutureZar फाइनेंस — भुगतान पूर्ण (${sanitizeHeaderText(withdrawalRef, 32)})`
        : `FutureZar Finance — Payout Completed (${sanitizeHeaderText(withdrawalRef, 32)})`;
      badge = isHi ? 'भुगतान पूर्ण' : 'Payout Completed';
      badgeBg = '#ECFDF5';
      badgeColor = '#047857';
      heading = isHi ? 'आपका बैंक भुगतान पूरा हो गया है' : 'Your Payout Has Been Completed';
      const rows = [
        { label: isHi ? 'अनुरोध संदर्भ' : 'Request ID', value: withdrawalRef },
        { label: isHi ? 'भुगतान राशि' : 'Amount Paid', value: amountLabel },
        { label: isHi ? 'UTR / भुगतान संदर्भ' : 'UTR / Reference', value: paymentReference },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'आपके सत्यापित बैंक खाते में भुगतान सफलतापूर्वक पूरा हो गया है।' : 'Your payout has been settled to your verified bank account.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `Payout Paid: ${withdrawalRef} (${amountLabel}), UTR: ${paymentReference}`];
      break;
    }

    case 'payout_failed': {
      const candidateName = sanitizeField(vars.candidateName, 120);
      const withdrawalRef = sanitizeField(vars.withdrawalRef, 48);
      const amountLabel = sanitizeField(vars.amountLabel, 48);
      const reason = sanitizeField(vars.reason, 280);
      subject = isHi
        ? `FutureZar फाइनेंस — भुगतान असफल (${sanitizeHeaderText(withdrawalRef, 32)})`
        : `FutureZar Finance — Payout Failed (${sanitizeHeaderText(withdrawalRef, 32)})`;
      badge = isHi ? 'भुगतान असफल' : 'Payout Failed';
      badgeBg = '#FFF1F2';
      badgeColor = '#BE123C';
      heading = isHi ? 'बैंक भुगतान पूरा नहीं हो सका' : 'Bank Payout Could Not Be Completed';
      const rows = [
        { label: isHi ? 'अनुरोध संदर्भ' : 'Request ID', value: withdrawalRef },
        { label: isHi ? 'राशि' : 'Amount', value: amountLabel },
        { label: isHi ? 'विवरण' : 'Failure Reason', value: reason },
      ];
      bodyHtml = `<p>${isHi ? 'नमस्ते' : 'Dear'} <strong>${escapeHtml(candidateName)}</strong>,</p>
        <p>${isHi ? 'आपका बैंक ट्रांसफर पूरा नहीं हो सका। हमारी फाइनेंस टीम स्थिति की जांच कर रही है या आप finance@thefuturezar.ai पर संपर्क कर सकते हैं।' : 'Your bank transfer could not be completed. Our Finance team is reviewing the failure and will reconcile or retry safely.'}</p>
        ${renderDetailRowsHtml(rows)}`;
      textLines = [`${isHi ? 'नमस्ते' : 'Dear'} ${candidateName},`, '', `Payout Failed: ${withdrawalRef} (${amountLabel}). Reason: ${reason}`];
      break;
    }

    default:
      throw Object.assign(new Error(`Unhandled template: ${templateKey}`), {
        code: 'INVALID_TEMPLATE',
        httpStatus: 400,
      });
  }

  const safeSubject = sanitizeHeaderText(subject, 160);
  const html = wrapBrandedLayout({
    lang,
    badge,
    badgeBg,
    badgeColor,
    heading,
    bodyHtml,
    senderIdentity,
  });
  const text = [
    ...textLines,
    '',
    '---',
    `${senderIdentity.name} (${senderIdentity.email})`,
    `Support: ${PUBLIC_SUPPORT_EMAIL} | ${PUBLIC_WEBSITE_DISPLAY}`,
  ].join('\n');

  return {
    templateKey,
    language: lang,
    senderAlias: senderIdentity.alias,
    from: formatSenderHeader(senderIdentity.alias),
    fromEmail: senderIdentity.email,
    replyTo: senderIdentity.replyTo,
    subject: safeSubject,
    html,
    text,
  };
}
