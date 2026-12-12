import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_SENDER_EMAIL,
  OFFICIAL_SENDER_HEADER,
  OFFICIAL_SENDER_NAME,
  buildVendorEmailMessage,
} from '../../src/services/vendorEmailTemplates';
import { generateVendorApplicationRef } from '../../src/services/vendorApplicationService';
import {
  getPortalLabelForRole,
  isRedirectAllowedForRole,
  resolveDefaultPortalForRole,
} from '../../src/lib/roleRouting';
import emailApiHandler from '../../api/vendor-email';

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('FutureZar Vendor Application, Role Routing & Official Email — Unit Tests', () => {
  it('generates structured unique application reference numbers', () => {
    const ref = generateVendorApplicationRef(new Date(2026, 11, 12));
    expect(ref).toMatch(/^FZ-VND-20261212-[A-Z2-9]{6}$/);
  });

  it('builds all 4 official emails from FutureZar Operations <admin@futurezar.ai> without partners@futurezar.ai or passwords', () => {
    expect(OFFICIAL_SENDER_NAME).toBe('FutureZar Operations');
    expect(OFFICIAL_SENDER_EMAIL).toBe('admin@futurezar.ai');

    const received = buildVendorEmailMessage('application_received', {
      ownerName: 'Rajeshwar Nair',
      businessName: 'ApexField <Ops>',
      applicationRef: 'FZ-VND-20261212-ABC123',
      submittedDate: '12 Dec 2026',
    });
    expect(received.from).toBe(OFFICIAL_SENDER_HEADER);
    expect(received.subject).toBe('FutureZar — Vendor Application Received');
    expect(received.text).toContain('Pending Admin Approval');
    expect(received.text).toContain('FZ-VND-20261212-ABC123');
    expect(received.html).toContain('ApexField &lt;Ops&gt;'); // HTML escaped
    expect(received.html).not.toContain('partners@futurezar.ai');

    const approved = buildVendorEmailMessage('approved', {
      ownerName: 'Rajeshwar Nair',
      businessName: 'ApexField Ops',
      applicationRef: 'FZ-VND-20261212-ABC123',
      appOrigin: 'https://futurezarin.vercel.app',
    });
    expect(approved.from).toBe(OFFICIAL_SENDER_HEADER);
    expect(approved.subject).toBe('Congratulations! Your FutureZar Vendor Account Is Approved');
    expect(approved.text).toContain('https://futurezarin.vercel.app/login');
    expect(approved.text).toContain('https://futurezarin.vercel.app/forgot-password');
    expect(approved.text).not.toMatch(/temporary password/i);
    expect(approved.html).not.toContain('partners@futurezar.ai');

    const rejected = buildVendorEmailMessage('rejected', {
      ownerName: 'Rajeshwar Nair',
      businessName: 'ApexField Ops',
      applicationRef: 'FZ-VND-20261212-ABC123',
      rejectionReason: 'Incomplete GST registration documentation.',
    });
    expect(rejected.from).toBe(OFFICIAL_SENDER_HEADER);
    expect(rejected.subject).toBe('FutureZar — Vendor Application Update');
    expect(rejected.text).toContain('Incomplete GST registration documentation.');
    expect(rejected.html).not.toContain('partners@futurezar.ai');

    const info = buildVendorEmailMessage('additional_info', {
      ownerName: 'Rajeshwar Nair',
      businessName: 'ApexField Ops',
      applicationRef: 'FZ-VND-20261212-ABC123',
      additionalInfoRequest: 'Confirm active cities and supervisor headcount.',
    });
    expect(info.from).toBe(OFFICIAL_SENDER_HEADER);
    expect(info.subject).toContain('Additional Information Required');
    expect(info.text).toContain('Confirm active cities and supervisor headcount.');
  });

  it('routes unapproved vendor_applicant to /vendor/status and blocks /vendor/dashboard redirect', () => {
    expect(resolveDefaultPortalForRole('vendor_applicant')).toBe('/vendor/status');
    expect(getPortalLabelForRole('vendor_applicant')).toBe('Vendor Application Status');
    expect(isRedirectAllowedForRole('/vendor/status', 'vendor_applicant')).toBe(true);
    expect(isRedirectAllowedForRole('/vendor/dashboard', 'vendor_applicant')).toBe(false);
    expect(isRedirectAllowedForRole('/vendor/dashboard', 'vendor')).toBe(true);
  });

  it('enforces authentication and truthful fail-closed status on /api/vendor-email', async () => {
    const getRes = createMockRes();
    await emailApiHandler({ method: 'GET', headers: {} }, getRes);
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body.senderEmail).toBe('admin@futurezar.ai');
    expect(getRes.body.configured).toBe(false);

    const noAuthRes = createMockRes();
    await emailApiHandler(
      { method: 'POST', headers: {}, body: { template: 'approved', to: 'vendor@example.in' } },
      noAuthRes
    );
    expect(noAuthRes.statusCode).toBe(401);
    expect(noAuthRes.body.delivered).toBe(false);

    const badTokenRes = createMockRes();
    await emailApiHandler(
      {
        method: 'POST',
        headers: { authorization: 'Bearer forged.invalid.token' },
        body: { template: 'approved', to: 'vendor@example.in' },
      },
      badTokenRes
    );
    expect(badTokenRes.statusCode).toBe(401);
    expect(badTokenRes.body.delivered).toBe(false);
  });
});
