import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGREEMENT_CATEGORIES,
  LEGAL_POLICY_TYPES,
  handleLegalGovernanceRoutes,
} from '../../workers/futurezar-api/src/legalGovernanceService.js';
import { hasModulePermission } from '../../src/lib/adminRbacMatrix';

function createMemoryFirestore(seed = {}) {
  const db = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) colMap.set(id, { ...data });
    db.set(col, colMap);
  }
  return {
    _db: db,
    async getDoc(col, id) {
      const v = db.get(col)?.get(id);
      return v ? { id, ...v } : null;
    },
    async setDoc(col, id, data) {
      if (!db.has(col)) db.set(col, new Map());
      db.get(col).set(id, { ...data });
      return { id, ...data };
    },
    async queryCollection(col, { filters = [], limit = 200 } = {}) {
      const m = db.get(col);
      if (!m) return [];
      const out = [];
      for (const [id, d] of m.entries()) {
        if (filters.every((f) => f.op !== 'EQUAL' || d[f.field] === f.value)) out.push({ id, ...d });
      }
      return out.slice(0, limit);
    },
  };
}

function makeHelpers() {
  const jsonResponse = (payload, status = 200) =>
    new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  const parseBoundedJsonBody = async (req) => {
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  };
  return { jsonResponse, parseBoundedJsonBody };
}

describe('FutureZar — Legal, Agreements & Compliance Governance Center Suite', () => {
  it('enforces RBAC isolation, removes duplicate operational shortcuts from compliance-hub, and preserves all categories/policies', () => {
    expect(AGREEMENT_CATEGORIES).toHaveLength(9);
    expect(LEGAL_POLICY_TYPES).toHaveLength(12);

    // RBAC: sensitive legal documents NOT visible to ordinary staff roles by default
    expect(hasModulePermission('super_admin', 'legal_compliance', 'approve')).toBe(true);
    expect(hasModulePermission('legal_compliance_manager', 'legal_compliance', 'approve')).toBe(true);
    expect(hasModulePermission('legal_compliance_manager', 'candidate_finance', 'view')).toBe(false);
    expect(hasModulePermission('admin', 'legal_compliance', 'view')).toBe(true);
    for (const r of ['hr_executive', 'finance_executive', 'support_executive', 'quality_analyst', 'candidate', 'vendor', 'corporate']) {
      expect(hasModulePermission(r, 'legal_compliance', 'view')).toBe(false);
    }

    // Verify duplicate shortcut cards are gone from SuperAdminDashboard compliance-hub and LegalGovernanceCenter
    const root = process.cwd();
    const dashSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'), 'utf8');
    const centerSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/LegalGovernanceCenter.jsx'), 'utf8');

    expect(dashSrc).toContain('LegalGovernanceCenter');
    expect(dashSrc).not.toContain('<AdminCompliancePartnersHubPanel');
    expect(centerSrc).not.toContain('Open PAN KYC Queue');
    expect(centerSrc).not.toContain('Open Bank Verification');
    expect(centerSrc).not.toContain('Open Vendor Management');
    expect(centerSrc).not.toContain('Open Corporate Clients');
    expect(centerSrc).not.toContain('Open Compliance Policy');
    expect(centerSrc).not.toContain('Open Security Audit Logs');
  });

  it('enforces agreement immutability, versioning, policy non-auto-publish, DPDP registers, grievance linking, and calendar monitoring', async () => {
    const now = new Date('2026-12-29T18:00:00.000Z');
    const firestore = createMemoryFirestore({
      support_tickets: {
        TKT_101: { subject: 'Billing dispute escalated', requesterEmail: 'client@acme.ai', status: 'OPEN' },
      },
      candidate_agreement_acceptances: {
        legacy_acc_1: {
          agreementId: 'AGR-LEGACY',
          versionId: 'AGR-LEGACY-v1',
          versionNumber: '1.0',
          agreementTitle: 'Legacy Candidate Work Agreement',
          candidateName: 'Priya Singh',
          candidateEmail: 'priya@example.com',
          acceptedAtIso: '2026-11-01T10:00:00.000Z',
        },
      },
    });
    const { jsonResponse, parseBoundedJsonBody } = makeHelpers();
    const superAdmin = { uid: 'uid_sa', email: 'srynmanagement@gmail.com', role: 'super_admin' };
    const hrCaller = { uid: 'uid_hr', email: 'hr@futurezar.ai', role: 'hr_executive' };

    // 1. Unauthorized HR blocked (403)
    const hrDenied = await handleLegalGovernanceRoutes({
      method: 'GET',
      pathname: '/api/admin/legal/overview',
      url: new URL('https://worker.test/api/admin/legal/overview'),
      request: new Request('https://worker.test/api/admin/legal/overview'),
      env: {},
      deps: { now },
      caller: hrCaller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(hrDenied.status).toBe(403);

    // 2. Create Draft Agreement v1.0 with table + variables
    const createAgr = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: '/api/admin/legal/agreements',
      url: new URL('https://worker.test/api/admin/legal/agreements'),
      request: new Request('https://worker.test/api/admin/legal/agreements', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Enterprise AI Data Licensing Agreement',
          category: 'Client Agreements',
          preamble: 'Between {{company_name}} and {{client_name}} effective {{effective_date}}.',
          effectiveDate: '2027-01-01',
          expiryDate: '2027-01-10',
          clauses: [
            {
              heading: 'License & Payment Terms',
              body: 'Payment follows {{payment_terms}} for {{project_name}}.',
              table: { headers: ['Milestone', 'Fee'], rows: [['Delivery', 'Net 15']] },
            },
          ],
        }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(createAgr.status).toBe(201);
    const { template, version } = await createAgr.json();

    // 3. Publish v1.0
    const pubRes = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: `/api/admin/legal/agreements/${template.id}/versions/${version.id}/status`,
      url: new URL(`https://worker.test/api/admin/legal/agreements/${template.id}/versions/${version.id}/status`),
      request: new Request('https://worker.test/status', {
        method: 'POST',
        body: JSON.stringify({ status: 'PUBLISHED', notes: 'Approved by Root Admin' }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(pubRes.status).toBe(200);

    // 4. Attempting to edit PUBLISHED version MUST fail with 409 IMMUTABLE_VERSION
    const editPublished = await handleLegalGovernanceRoutes({
      method: 'PUT',
      pathname: `/api/admin/legal/agreements/${template.id}/versions/${version.id}`,
      url: new URL(`https://worker.test/api/admin/legal/agreements/${template.id}/versions/${version.id}`),
      request: new Request('https://worker.test/edit', {
        method: 'PUT',
        body: JSON.stringify({ title: 'Tampered Published Agreement' }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(editPublished.status).toBe(409);
    expect((await editPublished.json()).status).toBe('IMMUTABLE_VERSION');

    // 5. Send Published v1.0 -> Record Acceptance -> Verify accepted execution is IMMUTABLE (409)
    const sendRes = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: '/api/admin/legal/executions',
      url: new URL('https://worker.test/api/admin/legal/executions'),
      request: new Request('https://worker.test/exec', {
        method: 'POST',
        body: JSON.stringify({
          agreementId: template.id,
          versionId: version.id,
          partyName: 'Acme Robotics Pvt. Ltd.',
          partyEmail: 'legal@acme.ai',
          expiryDate: '2027-01-08',
          variables: { company_name: 'FutureZar', client_name: 'Acme Robotics Pvt. Ltd.' },
        }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(sendRes.status).toBe(201);
    const { execution } = await sendRes.json();
    expect(execution.frozenSnapshot.preamble).toContain('Acme Robotics Pvt. Ltd.');

    const accRes = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: `/api/admin/legal/executions/${execution.id}/status`,
      url: new URL(`https://worker.test/api/admin/legal/executions/${execution.id}/status`),
      request: new Request('https://worker.test/exec-status', {
        method: 'POST',
        body: JSON.stringify({ status: 'ACCEPTED', acceptedByName: 'Acme Legal Director' }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(accRes.status).toBe(200);

    const mutateAccepted = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: `/api/admin/legal/executions/${execution.id}/status`,
      url: new URL(`https://worker.test/api/admin/legal/executions/${execution.id}/status`),
      request: new Request('https://worker.test/exec-status', {
        method: 'POST',
        body: JSON.stringify({ status: 'REJECTED' }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(mutateAccepted.status).toBe(409);
    expect((await mutateAccepted.json()).status).toBe('IMMUTABLE_ACCEPTED_AGREEMENT');

    // 6. Create Legal Policy (must remain DRAFT, never auto-published)
    const polRes = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: '/api/admin/legal/policies',
      url: new URL('https://worker.test/api/admin/legal/policies'),
      request: new Request('https://worker.test/pol', {
        method: 'POST',
        body: JSON.stringify({
          title: 'FutureZar Privacy Policy',
          policyType: 'Privacy Policy',
          content: 'Full DPDP privacy policy wording reviewed by counsel.',
          targetPortals: ['Public Website', 'Candidate Portal'],
          nextReviewDate: '2027-01-05',
        }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(polRes.status).toBe(201);
    expect((await polRes.json()).version.status).toBe('DRAFT');

    // 7. Log DPDP Data Request + Grievance linked to existing Support Ticket TKT_101
    const dpdpRes = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: '/api/admin/legal/dpdp/requests',
      url: new URL('https://worker.test/api/admin/legal/dpdp/requests'),
      request: new Request('https://worker.test/dpdp', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Candidate Erasure Request',
          requestType: 'Erasure Request',
          requesterName: 'Rohan Mehta',
          requesterEmail: 'rohan@example.com',
          deadlineDate: '2027-01-04',
        }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(dpdpRes.status).toBe(201);

    const grvRes = await handleLegalGovernanceRoutes({
      method: 'POST',
      pathname: '/api/admin/legal/grievances',
      url: new URL('https://worker.test/api/admin/legal/grievances'),
      request: new Request('https://worker.test/grv', {
        method: 'POST',
        body: JSON.stringify({
          category: 'Legal Notices',
          subject: 'Formal Notice — Invoice Clarification',
          description: 'Escalated from existing support ticket for legal review.',
          priority: 'HIGH',
          dueDate: '2027-01-03',
          linkedSupportTicketId: 'TKT_101',
        }),
      }),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(grvRes.status).toBe(201);
    expect((await grvRes.json()).grievance.linkedSupportTicketId).toBe('TKT_101');

    // 8. Overview aggregates REAL records + preserves legacy candidate acceptance + populates real Compliance Calendar
    const ovRes = await handleLegalGovernanceRoutes({
      method: 'GET',
      pathname: '/api/admin/legal/overview',
      url: new URL('https://worker.test/api/admin/legal/overview'),
      request: new Request('https://worker.test/api/admin/legal/overview'),
      env: {},
      deps: { now },
      caller: superAdmin,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const ovData = await ovRes.json();
    expect(ovRes.status).toBe(200);
    expect(ovData.summary.acceptedAgreementsCount).toBe(2); // 1 new + 1 preserved legacy acceptance
    expect(ovData.summary.openDpdpRequestsCount).toBe(1);
    expect(ovData.summary.openGrievancesCount).toBe(1);
    expect(ovData.calendar.length).toBeGreaterThanOrEqual(4); // expiry + policy review + DPDP + grievance
    expect(ovData.capabilities.verifiedExternalESignProviderConfigured).toBe(false);
    expect(ovData.auditTrail.length).toBeGreaterThanOrEqual(5);
  });
});
