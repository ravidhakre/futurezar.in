/**
 * FutureZar — Official Transactional Email Template Builder
 *
 * Official Sender Identity:
 *   Sender Name:  FutureZar Operations
 *   Sender Email: admin@futurezar.ai
 *
 * Security Invariants:
 * - Never includes passwords or temporary credentials in any email.
 * - Never instructs vendors to manually email partners@futurezar.ai.
 * - HTML-escapes all dynamic fields to prevent injection.
 */

export const OFFICIAL_SENDER_NAME = 'FutureZar Operations';
export const OFFICIAL_SENDER_EMAIL = 'admin@futurezar.ai';
export const OFFICIAL_SENDER_HEADER = `${OFFICIAL_SENDER_NAME} <${OFFICIAL_SENDER_EMAIL}>`;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapEmailLayout({ heading, badgeText, badgeColor = '#159BD7', bodyHtml }) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#F5F8FA;font-family:Inter,Segoe UI,Arial,sans-serif;color:#16324F;">
  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #E5EAF0;border-radius:16px;overflow:hidden;">
    <div style="background:#16324F;padding:24px 28px;color:#FFFFFF;">
      <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;">Future<span style="color:#159BD7;">Zar</span></div>
      <div style="font-size:12px;color:#CBD5E1;margin-top:4px;">Training AI for the Real World</div>
    </div>
    <div style="padding:28px;">
      <span style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:11px;font-weight:700;background:#EAF7FF;color:${badgeColor};">${escapeHtml(badgeText)}</span>
      <h1 style="margin:14px 0 12px;font-size:22px;line-height:1.3;color:#16324F;">${escapeHtml(heading)}</h1>
      ${bodyHtml}
      <hr style="border:none;border-top:1px solid #E5EAF0;margin:24px 0;" />
      <p style="margin:0;font-size:12px;color:#64748B;line-height:1.6;">
        This is an official automated message from <strong>${OFFICIAL_SENDER_NAME}</strong> (${OFFICIAL_SENDER_EMAIL}).<br/>
        For security, FutureZar will never send your password by email.
      </p>
    </div>
  </div>
</body>
</html>`;
}

export function buildVendorEmailMessage(template, data = {}) {
  const origin = String(data.appOrigin || 'https://futurezarin.vercel.app').replace(/\/+$/, '');
  const ownerName = String(data.ownerName || data.vendorName || 'Vendor Partner').trim();
  const businessName = String(data.businessName || 'Your Organization').trim();
  const applicationRef = String(data.applicationRef || 'FZ-VND-PENDING').trim();
  const submittedDate = String(data.submittedDate || new Date().toLocaleDateString('en-IN')).trim();

  if (template === 'application_received') {
    const subject = 'FutureZar — Vendor Application Received';
    const text = [
      `Dear ${ownerName},`,
      '',
      `We have received your FutureZar Vendor Partner application for ${businessName}.`,
      '',
      `Application Reference: ${applicationRef}`,
      `Submission Date: ${submittedDate}`,
      `Current Status: Pending Admin Approval`,
      '',
      'Our operations team is reviewing your application. You will receive an official email notification from admin@futurezar.ai once a decision is recorded.',
      `You can sign in anytime to check your application status at: ${origin}/vendor/status`,
      '',
      `Regards,`,
      `${OFFICIAL_SENDER_NAME} (${OFFICIAL_SENDER_EMAIL})`,
    ].join('\n');

    const html = wrapEmailLayout({
      heading: 'Vendor Application Received',
      badgeText: 'Pending Admin Approval',
      badgeColor: '#E67420',
      bodyHtml: `
        <p style="font-size:14px;line-height:1.6;color:#334155;">Dear <strong>${escapeHtml(ownerName)}</strong>,</p>
        <p style="font-size:14px;line-height:1.6;color:#334155;">Thank you for applying to join the FutureZar Vendor Partner network on behalf of <strong>${escapeHtml(businessName)}</strong>. Your application is currently under review by our Super Admin operations team.</p>
        <div style="background:#F5F8FA;border:1px solid #E5EAF0;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.8;">
          <div><strong>Application Reference:</strong> ${escapeHtml(applicationRef)}</div>
          <div><strong>Business Name:</strong> ${escapeHtml(businessName)}</div>
          <div><strong>Submission Date:</strong> ${escapeHtml(submittedDate)}</div>
          <div><strong>Current Status:</strong> Pending Admin Approval</div>
        </div>
        <p style="font-size:13px;line-height:1.6;color:#475569;">We will notify you by email once your review is complete. You can also check your status anytime by signing in at <a href="${escapeHtml(origin)}/vendor/status" style="color:#159BD7;font-weight:600;">${escapeHtml(origin)}/vendor/status</a>.</p>
      `,
    });

    return { subject, text, html, from: OFFICIAL_SENDER_HEADER };
  }

  if (template === 'approved') {
    const loginUrl = `${origin}/login?redirect=%2Fvendor%2Fstatus`;
    const activationUrl = `${origin}/vendor/status`;
    const resetUrl = `${origin}/forgot-password`;
    const subject = 'Congratulations! Your FutureZar Vendor Account Is Approved';
    const text = [
      `Dear ${ownerName},`,
      '',
      `Congratulations! Your FutureZar Vendor Partner application for ${businessName} has been approved.`,
      '',
      `Application Reference: ${applicationRef}`,
      `Vendor Business Name: ${businessName}`,
      `Decision: Approved`,
      '',
      'Next Steps to Activate Your Vendor Portal:',
      `1. Sign in with your registered email address at: ${loginUrl}`,
      '2. Verify your email address if not already verified.',
      `3. Complete secure Vendor account activation at: ${activationUrl}`,
      `If you need to reset or set up your password securely, use: ${resetUrl}`,
      '',
      'For your security, FutureZar never sends passwords by email.',
      '',
      `Regards,`,
      `${OFFICIAL_SENDER_NAME} (${OFFICIAL_SENDER_EMAIL})`,
    ].join('\n');

    const html = wrapEmailLayout({
      heading: 'Your FutureZar Vendor Account Is Approved',
      badgeText: 'Application Approved',
      badgeColor: '#059669',
      bodyHtml: `
        <p style="font-size:14px;line-height:1.6;color:#334155;">Dear <strong>${escapeHtml(ownerName)}</strong>,</p>
        <p style="font-size:14px;line-height:1.6;color:#334155;">Congratulations! Your Vendor Partner application for <strong>${escapeHtml(businessName)}</strong> has been approved by FutureZar Operations.</p>
        <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.8;color:#065F46;">
          <div><strong>Business Name:</strong> ${escapeHtml(businessName)}</div>
          <div><strong>Application Reference:</strong> ${escapeHtml(applicationRef)}</div>
          <div><strong>Status:</strong> Approved — Ready for Verified Account Activation</div>
        </div>
        <p style="font-size:13px;line-height:1.6;color:#334155;">To activate your Vendor Dashboard, sign in with your verified email address and click <strong>Complete Verified Activation</strong>:</p>
        <p style="margin:20px 0;">
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:#FF8A35;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;">Sign In &amp; Activate Vendor Portal</a>
        </p>
        <p style="font-size:12px;line-height:1.6;color:#64748B;">
          Vendor Login URL: <a href="${escapeHtml(loginUrl)}" style="color:#159BD7;">${escapeHtml(loginUrl)}</a><br/>
          Need to set or reset your password? <a href="${escapeHtml(resetUrl)}" style="color:#159BD7;">${escapeHtml(resetUrl)}</a>
        </p>
      `,
    });

    return { subject, text, html, from: OFFICIAL_SENDER_HEADER };
  }

  if (template === 'rejected') {
    const reason = String(data.rejectionReason || '').trim();
    const subject = 'FutureZar — Vendor Application Update';
    const text = [
      `Dear ${ownerName},`,
      '',
      `Thank you for your interest in partnering with FutureZar on behalf of ${businessName}.`,
      '',
      `Application Reference: ${applicationRef}`,
      `Application Decision: Rejected`,
      ...(reason ? [`Reason: ${reason}`] : []),
      '',
      `If you wish to clarify details or submit a revised application after addressing the feedback, you may sign in at ${origin}/vendor/status or reach our support desk at ${OFFICIAL_SENDER_EMAIL}.`,
      '',
      `Regards,`,
      `${OFFICIAL_SENDER_NAME} (${OFFICIAL_SENDER_EMAIL})`,
    ].join('\n');

    const html = wrapEmailLayout({
      heading: 'Vendor Application Update',
      badgeText: 'Application Not Approved',
      badgeColor: '#DC2626',
      bodyHtml: `
        <p style="font-size:14px;line-height:1.6;color:#334155;">Dear <strong>${escapeHtml(ownerName)}</strong>,</p>
        <p style="font-size:14px;line-height:1.6;color:#334155;">We have completed our review of your Vendor Partner application for <strong>${escapeHtml(businessName)}</strong>. At this time, your application has not been approved.</p>
        <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.8;color:#991B1B;">
          <div><strong>Application Reference:</strong> ${escapeHtml(applicationRef)}</div>
          <div><strong>Decision:</strong> Rejected</div>
          ${reason ? `<div><strong>Reason:</strong> ${escapeHtml(reason)}</div>` : ''}
        </div>
        <p style="font-size:13px;line-height:1.6;color:#475569;">If you have questions or wish to submit an updated application once eligibility items are addressed, contact <a href="mailto:${OFFICIAL_SENDER_EMAIL}" style="color:#159BD7;font-weight:600;">${OFFICIAL_SENDER_EMAIL}</a> or check your account at <a href="${escapeHtml(origin)}/vendor/status" style="color:#159BD7;">${escapeHtml(origin)}/vendor/status</a>.</p>
      `,
    });

    return { subject, text, html, from: OFFICIAL_SENDER_HEADER };
  }

  if (template === 'additional_info') {
    const infoRequested = String(data.additionalInfoRequest || data.notes || 'Please provide additional verification details for your vendor application.').trim();
    const subject = 'FutureZar — Additional Information Required for Your Vendor Application';
    const text = [
      `Dear ${ownerName},`,
      '',
      `FutureZar Operations requires additional information to continue reviewing your Vendor Partner application for ${businessName}.`,
      '',
      `Application Reference: ${applicationRef}`,
      `Status: Additional Information Required`,
      `Details Requested: ${infoRequested}`,
      '',
      `Please sign in at ${origin}/vendor/status to submit the requested information.`,
      '',
      `Regards,`,
      `${OFFICIAL_SENDER_NAME} (${OFFICIAL_SENDER_EMAIL})`,
    ].join('\n');

    const html = wrapEmailLayout({
      heading: 'Additional Information Required',
      badgeText: 'Action Requested',
      badgeColor: '#D97706',
      bodyHtml: `
        <p style="font-size:14px;line-height:1.6;color:#334155;">Dear <strong>${escapeHtml(ownerName)}</strong>,</p>
        <p style="font-size:14px;line-height:1.6;color:#334155;">To continue reviewing your Vendor Partner application for <strong>${escapeHtml(businessName)}</strong>, our operations team needs additional details:</p>
        <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:16px;margin:18px 0;font-size:13px;line-height:1.8;color:#92400E;">
          <div><strong>Application Reference:</strong> ${escapeHtml(applicationRef)}</div>
          <div><strong>Requested Information:</strong> ${escapeHtml(infoRequested)}</div>
        </div>
        <p style="margin:20px 0;">
          <a href="${escapeHtml(origin)}/vendor/status" style="display:inline-block;background:#159BD7;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;">Submit Requested Information</a>
        </p>
      `,
    });

    return { subject, text, html, from: OFFICIAL_SENDER_HEADER };
  }

  throw new Error(`Unsupported email template: ${template}`);
}
