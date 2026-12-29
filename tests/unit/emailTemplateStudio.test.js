import { describe, expect, it, vi } from 'vitest';
import { EMAIL_TEMPLATE_CATALOG } from '../../workers/futurezar-api/src/emailTemplates.js';
import {
  generateSampleVariablesForTemplate,
  getTemplateAvailableVariables,
  renderEmailTemplateWithDesign,
  sanitizeEmailDesignOverride,
  validateTemplateOverrideSafety,
} from '../../workers/futurezar-api/src/emailTemplateStudioEngine.js';
import { dispatchTransactionalEmail } from '../../workers/futurezar-api/src/emailService.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

function createInMemoryFirestore(seed = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    const m = new Map();
    for (const [id, data] of Object.entries(docs)) {
      m.set(id, { ...structuredClone(data), id });
    }
    store.set(col, m);
  }
  const ensure = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  return {
    configured: true,
    async getDoc(col, id) {
      const rec = ensure(col).get(id);
      return rec ? structuredClone(rec) : null;
    },
    async setDoc(col, id, data) {
      const next = { ...structuredClone(data), id };
      ensure(col).set(id, next);
      return structuredClone(next);
    },
    async listDocs(col, { pageSize = 100 } = {}) {
      return Array.from(ensure(col).values())
        .slice(0, pageSize)
        .map((x) => structuredClone(x));
    },
    async queryCollection(col, { limit = 100 } = {}) {
      return Array.from(ensure(col).values())
        .slice(0, limit)
        .map((x) => structuredClone(x));
    },
  };
}

const ENV_WITH_RESEND = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_test_studio_key',
};

const TOKENS = {
  superAdmin: { uid: 'sa-1', email: 'sa@futurezar.ai', emailVerified: true, role: 'super_admin' },
  admin: { uid: 'adm-1', email: 'adm@futurezar.ai', emailVerified: true, role: 'admin' },
  candidate: { uid: 'cand-1', email: 'cand@example.com', emailVerified: true, role: 'candidate' },
};

function makeReq(urlPath, { method = 'GET', token = null, body } = {}) {
  return new Request(`https://worker.test${urlPath}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('FutureZar — Complete Email Template Design Studio Suite (41 Templates)', () => {
  it('renders full-fidelity HTML & plain-text previews for ALL 41 templates in both English and Hindi using safe sample data', () => {
    const keys = Object.keys(EMAIL_TEMPLATE_CATALOG);
    expect(keys).toHaveLength(41);

    for (const key of keys) {
      const sampleVars = generateSampleVariablesForTemplate(key);
      const varsMeta = getTemplateAvailableVariables(key);
      expect(varsMeta.length).toBeGreaterThan(0);

      for (const lang of ['en', 'hi']) {
        const rendered = renderEmailTemplateWithDesign({
          templateKey: key,
          language: lang,
          variables: sampleVars,
        });
        expect(rendered.html).toContain('<!doctype html>');
        expect(rendered.html).toContain('Future');
        expect(rendered.html).toContain('contact@thefuturezar.ai');
        expect(rendered.subject.length).toBeGreaterThan(3);
        expect(rendered.text.length).toBeGreaterThan(10);
      }
    }
  });

  it('enforces mandatory HTML/XSS sanitization, variable validation, and OTP/verification link protection', () => {
    // 1. Rejects <script> / javascript: injection
    const xssCheck = validateTemplateOverrideSafety({
      templateKey: 'candidate_registration_confirmation',
      designOverride: {
        variants: {
          en: {
            enabled: true,
            introParagraph: 'Hello <script>alert(1)</script>',
          },
        },
      },
    });
    expect(xssCheck.valid).toBe(false);
    expect(xssCheck.errors.some((e) => e.includes('Unsafe script'))).toBe(true);

    // 2. Rejects unknown variables & forbids sensitive OTP variable inside subject line
    const badVarCheck = validateTemplateOverrideSafety({
      templateKey: 'contact_inquiry_otp',
      designOverride: {
        variants: {
          en: {
            enabled: true,
            subject: 'Your OTP is {{otpCode}}',
            introParagraph: 'Hi {{unknownField}}',
          },
        },
      },
    });
    expect(badVarCheck.valid).toBe(false);
    expect(badVarCheck.unknownVars.some((u) => u.variable === 'unknownField')).toBe(true);
    expect(badVarCheck.errors.some((e) => e.includes('subject line'))).toBe(true);

    // 3. Protects mandatory OTP/verification blocks even if custom-blocks-only omits them
    const renderedProtected = renderEmailTemplateWithDesign({
      templateKey: 'contact_inquiry_otp',
      language: 'en',
      variables: { fullName: 'Aarav', otpCode: '482910', expiresMinutes: '10' },
      designOverride: {
        theme: { accentColor: '#159BD7', headerBgFrom: '#0A192F', headerBgTo: '#16324F' },
        variants: {
          en: {
            enabled: true,
            useCustomBlocksOnly: true,
            heading: 'Custom OTP Heading',
            blocks: [{ id: 'b1', type: 'paragraph', text: 'Hello {{fullName}}, verify below.' }],
          },
        },
      },
    });
    expect(renderedProtected.html).toContain('482910');
    expect(renderedProtected.html).toContain('SECURITY VERIFICATION CODE');

    // 4. Sanitizes unsafe URLs & invalid hex colors cleanly
    const clean = sanitizeEmailDesignOverride({
      theme: {
        logoUrl: 'javascript:alert(1)',
        accentColor: 'not-a-color',
        socialLinks: [
          { label: 'Evil', url: 'javascript:void(0)' },
          { label: 'LinkedIn', url: 'https://www.linkedin.com/company/futurezar' },
        ],
      },
    });
    expect(clean.theme.logoUrl).toBe('');
    expect(clean.theme.accentColor).toBe('#159BD7');
    expect(clean.theme.socialLinks).toHaveLength(1);
    expect(clean.theme.socialLinks[0].label).toBe('LinkedIn');
  });

  it('supports Draft -> Test Send -> Publish v1/v2 -> Live Override -> Rollback v1 with strict Super Admin RBAC', async () => {
    const firestore = createInMemoryFirestore();
    const sentPayloads = [];
    const fetchImpl = vi.fn(async (_url, init) => {
      sentPayloads.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ id: `re_msg_${sentPayloads.length}` }) };
    });
    const deps = {
      firestore,
      fetchImpl,
      verifyToken: async (tok) => TOKENS[tok],
      now: new Date('2026-12-29T16:00:00Z'),
    };

    // 1. Candidate is denied (403); Admin can list all 41 templates
    expect((await handleWorkerRequest(makeReq('/api/email/templates', { token: 'candidate' }), ENV_WITH_RESEND, deps)).status).toBe(403);
    const listRes = await handleWorkerRequest(makeReq('/api/email/templates', { token: 'admin' }), ENV_WITH_RESEND, deps);
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.count).toBe(41);

    // 2. Non-Super-Admin (`admin`) CANNOT save drafts or publish (403)
    const adminDraftDeny = await handleWorkerRequest(
      makeReq('/api/email/templates/candidate_registration_confirmation/draft', {
        method: 'PUT',
        token: 'admin',
        body: { design: { theme: { brandName: 'Should Fail' } } },
      }),
      ENV_WITH_RESEND,
      deps
    );
    expect(adminDraftDeny.status).toBe(403);

    // 3. Super Admin saves Draft -> live transactional send MUST NOT use draft yet!
    const draftRes = await handleWorkerRequest(
      makeReq('/api/email/templates/candidate_registration_confirmation/draft', {
        method: 'PUT',
        token: 'superAdmin',
        body: {
          language: 'en',
          note: 'Draft banner test',
          design: {
            theme: { brandName: 'FutureZar Studio Draft' },
            variants: {
              en: { enabled: true, heading: 'DRAFT HEADING ONLY', introParagraph: 'Welcome {{fullName}}' },
            },
          },
        },
      }),
      ENV_WITH_RESEND,
      deps
    );
    expect(draftRes.status).toBe(200);

    await dispatchTransactionalEmail({
      env: ENV_WITH_RESEND,
      firestore,
      fetchImpl,
      templateKey: 'candidate_registration_confirmation',
      to: 'real.candidate@example.com',
      language: 'en',
      variables: { fullName: 'Real User' },
    });
    expect(sentPayloads[sentPayloads.length - 1].html).not.toContain('DRAFT HEADING ONLY');

    // 4. Safe Test Email sends [TEST PREVIEW] with sample data & draft preview
    const testRes = await handleWorkerRequest(
      makeReq('/api/email/templates/candidate_registration_confirmation/test-send', {
        method: 'POST',
        token: 'superAdmin',
        body: { to: 'qa.preview@futurezar.ai', language: 'en', source: 'draft' },
      }),
      ENV_WITH_RESEND,
      deps
    );
    expect(testRes.status).toBe(200);
    const testJson = await testRes.json();
    expect(testJson.delivered).toBe(true);
    expect(testJson.isTestEmail).toBe(true);
    expect(sentPayloads[sentPayloads.length - 1].subject).toContain('[TEST PREVIEW]');
    expect(sentPayloads[sentPayloads.length - 1].html).toContain('DRAFT HEADING ONLY');

    // 5. Publish v1, then publish v2 -> v1 is archived and live email uses v2!
    const pub1 = await handleWorkerRequest(
      makeReq('/api/email/templates/candidate_registration_confirmation/publish', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          note: 'Release v1',
          design: {
            theme: { brandName: 'FutureZar V1 Brand' },
            variants: { en: { enabled: true, heading: 'LIVE V1 HEADING' } },
          },
        },
      }),
      ENV_WITH_RESEND,
      deps
    );
    expect(pub1.status).toBe(200);
    expect((await pub1.json()).versionNumber).toBe(1);

    const pub2 = await handleWorkerRequest(
      makeReq('/api/email/templates/candidate_registration_confirmation/publish', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          note: 'Release v2',
          design: {
            theme: { brandName: 'FutureZar V2 Brand' },
            variants: { en: { enabled: true, heading: 'LIVE V2 HEADING' } },
          },
        },
      }),
      ENV_WITH_RESEND,
      deps
    );
    expect(pub2.status).toBe(200);
    const pub2Json = await pub2.json();
    expect(pub2Json.versionNumber).toBe(2);
    expect(pub2Json.record.archivedVersions).toHaveLength(1);
    expect(pub2Json.record.archivedVersions[0].versionNumber).toBe(1);

    await dispatchTransactionalEmail({
      env: ENV_WITH_RESEND,
      firestore,
      fetchImpl,
      templateKey: 'candidate_registration_confirmation',
      to: 'live.v2@example.com',
      language: 'en',
      variables: { fullName: 'Live User' },
    });
    expect(sentPayloads[sentPayloads.length - 1].html).toContain('LIVE V2 HEADING');

    // 6. Rollback / Restore v1 -> becomes active v3 and live email reverts cleanly to V1!
    const restoreRes = await handleWorkerRequest(
      makeReq('/api/email/templates/candidate_registration_confirmation/restore', {
        method: 'POST',
        token: 'superAdmin',
        body: { versionNumber: 1, note: 'Rollback to v1' },
      }),
      ENV_WITH_RESEND,
      deps
    );
    expect(restoreRes.status).toBe(200);
    expect((await restoreRes.json()).versionNumber).toBe(3);

    await dispatchTransactionalEmail({
      env: ENV_WITH_RESEND,
      firestore,
      fetchImpl,
      templateKey: 'candidate_registration_confirmation',
      to: 'live.v3@example.com',
      language: 'en',
      variables: { fullName: 'Rollback User' },
    });
    expect(sentPayloads[sentPayloads.length - 1].html).toContain('LIVE V1 HEADING');
  });
});
