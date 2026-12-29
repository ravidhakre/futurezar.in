import { describe, expect, it } from 'vitest';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  createFirestoreRestClient,
  resetAccessTokenCacheForTests,
} from '../../workers/futurezar-api/src/firestoreRest.js';
import {
  filterNavGroupsByRole,
  hasModulePermission,
} from '../../src/lib/adminRbacMatrix.js';
import {
  isRedirectAllowedForRole,
  resolveDefaultPortalForRole,
} from '../../src/lib/roleRouting.js';

function createMockFirestore(seed = {}, { simulateTruncatedCandidates = false, exactCandidateCount = null } = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, { ...structuredClone(data), id });
    }
    store.set(col, colMap);
  }
  const ensureCol = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  return {
    configured: true,
    async getDoc(col, id) {
      const rec = ensureCol(col).get(id);
      return rec ? structuredClone(rec) : null;
    },
    async setDoc(col, id, data) {
      ensureCol(col).set(id, { ...structuredClone(data), id });
      return true;
    },
    async patchDoc(col, id, patch) {
      const prev = ensureCol(col).get(id) || {};
      ensureCol(col).set(id, { ...structuredClone(prev), ...structuredClone(patch), id });
      return true;
    },
    async deleteDoc(col, id) {
      ensureCol(col).delete(id);
      return true;
    },
    async listDocs(col, { pageSize = 200 } = {}) {
      return Array.from(ensureCol(col).values())
        .map((x) => structuredClone(x))
        .slice(0, pageSize);
    },
    async listAllDocs(col, { pageSize = 500, maxPages = 10 } = {}) {
      const docs = Array.from(ensureCol(col).values()).map((x) => structuredClone(x));
      if (col === 'candidates' && simulateTruncatedCandidates) {
        return { docs, truncated: true, pagesRead: maxPages };
      }
      return { docs: docs.slice(0, pageSize * maxPages), truncated: false, pagesRead: 1 };
    },
    async queryCollection(col, { filters = [], limit = 500 } = {}) {
      const items = Array.from(ensureCol(col).values()).map((x) => structuredClone(x));
      return items
        .filter((item) => filters.every((f) => (f.op === 'EQUAL' ? item[f.field] === f.value : true)))
        .slice(0, limit);
    },
    async countCollection(col) {
      if (col === 'candidates' && exactCandidateCount !== null) return exactCandidateCount;
      return ensureCol(col).size;
    },
  };
}

const ENV = {
  ENVIRONMENT: 'production',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://www.futurezar.ai,https://futurezarin.vercel.app',
  KYC_HASH_PEPPER: 'test-pepper-stage8-32chars-minimum',
};

const ALL_10_ROLE_TOKENS = {
  super_admin: { uid: 'sa-1', email: 'sa@futurezar.ai', emailVerified: true, role: 'super_admin' },
  admin: { uid: 'adm-1', email: 'adm@futurezar.ai', emailVerified: true, role: 'admin' },
  staff_admin_scoped: { uid: 'sadm-1', email: 'sadm@futurezar.ai', emailVerified: true, role: 'employee' },
  finance_executive: { uid: 'fin-1', email: 'fin@futurezar.ai', emailVerified: true, role: 'employee' },
  hr: { uid: 'hr-1', email: 'hr@futurezar.ai', emailVerified: true, role: 'hr_executive' },
  support_executive: { uid: 'sup-1', email: 'sup@futurezar.ai', emailVerified: true, role: 'employee' },
  quality_analyst: { uid: 'qc-1', email: 'qc@futurezar.ai', emailVerified: true, role: 'employee' },
  candidate: { uid: 'cand-1', email: 'cand1@example.com', emailVerified: true, role: 'candidate' },
  vendor: { uid: 'vend-1', email: 'vend1@example.com', emailVerified: true, role: 'vendor' },
  corporate: { uid: 'corp-1', email: 'corp1@example.com', emailVerified: true, role: 'corporate' },
};

function makeReq(path, { method = 'GET', token, body, origin = 'https://www.futurezar.ai' } = {}) {
  return new Request(`https://worker.test${path}`, {
    method,
    headers: {
      Origin: origin,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe('FutureZar Stage 8 — 10-Role Authenticated RBAC E2E, KPI Completeness & Live Firestore REST Tests', () => {
  it('enforces full 10-role authenticated RBAC across portals, navigation, Command Center, Sensitive KYC, Audit Logs & Client Payments', async () => {
    const firestore = createMockFirestore({
      staff_profiles: {
        'sadm-1': { uid: 'sadm-1', staffRole: 'admin', status: 'ACTIVE' },
        'fin-1': { uid: 'fin-1', staffRole: 'finance_executive', status: 'ACTIVE', permissions: ['finance:kyc_sensitive_read'] },
        'hr-1': { uid: 'hr-1', staffRole: 'hr_executive', status: 'ACTIVE' },
        'sup-1': { uid: 'sup-1', staffRole: 'support_executive', status: 'ACTIVE' },
        'qc-1': { uid: 'qc-1', staffRole: 'quality_analyst', status: 'ACTIVE' },
      },
      approved_corporate_clients: {
        'corp-1': { uid: 'corp-1', status: 'APPROVED', accountStatus: 'ACTIVE', organization: 'BuyerCo' },
      },
      candidates: {
        'cand-1': { uid: 'cand-1', fullName: 'Cand One', email: 'cand1@example.com', assignedStaffUid: 'hr-1', lifecycleState: 'Active' },
        'cand-2': { uid: 'cand-2', fullName: 'Cand Two', email: 'cand2@example.com', assignedStaffUid: 'other-hr', lifecycleState: 'Registration Pending' },
      },
      candidate_payout_profiles: {
        'cand-1': { candidateUid: 'cand-1', panNumber: 'ABCDE1234F', accountNumber: '123456789012', ifscCode: 'SBIN0001234' },
      },
      client_orders: {
        'ord-1': { id: 'ord-1', clientUid: 'corp-1', organization: 'BuyerCo', paymentStatus: 'Pending', amountMinor: 500000, currency: 'INR' },
        'ord-2': { id: 'ord-2', clientUid: 'corp-other', organization: 'OtherCo', paymentStatus: 'Captured', amountMinor: 900000, currency: 'INR' },
      },
      platform_activity_logs: {
        'pl-1': { action: 'LOGIN', actorEmail: 'sa@futurezar.ai', createdAtIso: '2026-12-28T10:00:00Z' },
      },
      candidate_finance_audit_logs: {
        'cf-1': { action: 'PAN_SUBMITTED', actorEmail: 'cand1@example.com', createdAtIso: '2026-12-28T11:00:00Z' },
      },
    });

    const deps = {
      firestore,
      verifyToken: async (tok) => {
        if (!ALL_10_ROLE_TOKENS[tok]) throw new Error('Invalid token');
        return ALL_10_ROLE_TOKENS[tok];
      },
      now: new Date('2026-12-29T06:00:00Z'),
    };

    // 1. Canonical www.futurezar.ai CORS header accepted on preflight & live responses
    const corsCheck = await handleWorkerRequest(
      makeReq('/api/admin/command-center/permissions', { token: 'super_admin', origin: 'https://www.futurezar.ai' }),
      ENV,
      deps
    );
    expect(corsCheck.status).toBe(200);
    expect(corsCheck.headers.get('Access-Control-Allow-Origin')).toBe('https://www.futurezar.ai');

    // 2. Frontend route redirect & default portal guard checks across all roles
    expect(resolveDefaultPortalForRole('super_admin')).toBe('/super-admin/dashboard');
    expect(resolveDefaultPortalForRole('admin')).toBe('/management/dashboard');
    expect(resolveDefaultPortalForRole('hr_executive')).toBe('/hr/dashboard');
    expect(resolveDefaultPortalForRole('finance_executive')).toBe('/employee/dashboard');
    expect(resolveDefaultPortalForRole('candidate')).toBe('/candidate/dashboard');
    expect(resolveDefaultPortalForRole('vendor')).toBe('/vendor/dashboard');
    expect(resolveDefaultPortalForRole('corporate')).toBe('/corporate/dashboard');

    for (const nonSa of ['admin', 'hr_executive', 'finance_executive', 'support_executive', 'quality_analyst', 'candidate', 'vendor', 'corporate']) {
      expect(isRedirectAllowedForRole('/super-admin/dashboard', nonSa)).toBe(false);
    }
    expect(isRedirectAllowedForRole('/super-admin/dashboard', 'super_admin')).toBe(true);

    // 3. Matrix verification across every role against sensitive endpoints
    const expectedCommandCenterStatus = {
      super_admin: 200,
      admin: 200,
      staff_admin_scoped: 200,
      finance_executive: 200,
      hr: 200,
      support_executive: 200,
      quality_analyst: 200,
      candidate: 403,
      vendor: 403,
      corporate: 403,
    };
    const expectedSensitiveKycStatus = {
      super_admin: 200,
      finance_executive: 200,
      admin: 403,
      staff_admin_scoped: 403,
      hr: 403,
      support_executive: 403,
      quality_analyst: 403,
      candidate: 403,
      vendor: 403,
      corporate: 403,
    };
    const expectedAuditLogsStatus = {
      super_admin: 200,
      admin: 200,
      finance_executive: 200,
      staff_admin_scoped: 403,
      hr: 403,
      support_executive: 403,
      quality_analyst: 403,
      candidate: 403,
      vendor: 403,
      corporate: 403,
    };
    const expectedAdminClientPaymentsStatus = {
      super_admin: 200,
      admin: 200,
      staff_admin_scoped: 403,
      finance_executive: 403, // Client payments admin management is strictly Admin / Super Admin
      hr: 403,
      support_executive: 403,
      quality_analyst: 403,
      candidate: 403,
      vendor: 403,
      corporate: 403,
    };

    for (const roleKey of Object.keys(ALL_10_ROLE_TOKENS)) {
      const ccRes = await handleWorkerRequest(makeReq('/api/admin/command-center/overview', { token: roleKey }), ENV, deps);
      expect(ccRes.status, `Command Center overview for ${roleKey}`).toBe(expectedCommandCenterStatus[roleKey]);

      const kycRes = await handleWorkerRequest(
        makeReq('/api/admin/candidate-finance/kyc-reveal/cand-1', {
          method: 'POST',
          token: roleKey,
          body: { reason: 'RBAC E2E authorization check' },
        }),
        ENV,
        deps
      );
      expect(kycRes.status, `Sensitive KYC reveal for ${roleKey}`).toBe(expectedSensitiveKycStatus[roleKey]);

      const auditRes = await handleWorkerRequest(makeReq('/api/admin/command-center/audit-logs', { token: roleKey }), ENV, deps);
      expect(auditRes.status, `Unified Audit Logs for ${roleKey}`).toBe(expectedAuditLogsStatus[roleKey]);

      const payRes = await handleWorkerRequest(makeReq('/api/admin/payments/orders', { token: roleKey }), ENV, deps);
      expect(payRes.status, `Admin Client Payments for ${roleKey}`).toBe(expectedAdminClientPaymentsStatus[roleKey]);
    }

    // 4. Cross-client IDOR check: corporate client corp-1 CANNOT read corp-other's order ord-2 (403 or non-enumerating 404)
    const crossClientOrder = await handleWorkerRequest(
      makeReq('/api/payments/orders/ord-2', { token: 'corporate' }),
      ENV,
      deps
    );
    expect([403, 404]).toContain(crossClientOrder.status);
    expect(await crossClientOrder.text()).not.toContain('OtherCo');

    // 5. Navigation visibility parity check
    const sampleGroups = [
      {
        title: 'OPS',
        items: [
          { id: 'overview', label: 'Overview' },
          { id: 'candidates', label: 'Candidates' },
          { id: 'finance', label: 'Candidate Finance' },
          { id: 'payments-access', label: 'Orders & Payments' },
          { id: 'logs', label: 'Audit Logs' },
        ],
      },
    ];
    expect(filterNavGroupsByRole(sampleGroups, 'candidate')).toEqual([]);
    expect(filterNavGroupsByRole(sampleGroups, 'vendor')).toEqual([]);
    expect(filterNavGroupsByRole(sampleGroups, 'corporate')).toEqual([]);
    expect(filterNavGroupsByRole(sampleGroups, 'support_executive')[0].items.map((i) => i.id)).toEqual([
      'overview',
      'candidates',
    ]);
    expect(hasModulePermission('quality_analyst', 'dataset_tasks', 'view')).toBe(true);
    expect(hasModulePermission('quality_analyst', 'candidates', 'view')).toBe(false);
  });

  it('never silently presents capped KPI results as complete totals and uses exact Firestore COUNT aggregation when available', async () => {
    const firestore = createMockFirestore(
      {
        candidates: {
          'c-1': { uid: 'c-1', lifecycleState: 'Active', assignedStaffUid: 'hr-1', createdAtIso: '2026-12-28T10:00:00Z' },
          'c-2': { uid: 'c-2', lifecycleState: 'Registration Pending', assignedStaffUid: 'other', createdAtIso: '2026-12-28T10:00:00Z' },
        },
        staff_profiles: {
          'hr-1': { uid: 'hr-1', staffRole: 'hr_executive', status: 'ACTIVE' },
        },
      },
      { simulateTruncatedCandidates: true, exactCandidateCount: 12450 }
    );

    const deps = {
      firestore,
      verifyToken: async (tok) => ALL_10_ROLE_TOKENS[tok],
      now: new Date('2026-12-29T06:00:00Z'),
    };

    const saRes = await (await handleWorkerRequest(makeReq('/api/admin/command-center/overview?range=all', { token: 'super_admin' }), ENV, deps)).json();
    expect(saRes.completeness.complete).toBe(false);
    expect(saRes.completeness.truncatedCollections).toContain('candidates');
    expect(saRes.completeness.exactCandidateCountViaAggregation).toBe(true);
    expect(saRes.kpis.totalCandidates).toBe(12450);

    // HR preserves assignment scoping (NEVER receives global 12,450 total!)
    const hrRes = await (await handleWorkerRequest(makeReq('/api/admin/command-center/overview?range=all', { token: 'hr' }), ENV, deps)).json();
    expect(hrRes.kpis.totalCandidates).toBe(1);
    expect(hrRes.completeness.exactCandidateCountViaAggregation).toBe(false);
  });

  it('verifies live createFirestoreRestClient supports setDoc preconditions, patchDoc masks, queryCollection, multi-page listAllDocs & countCollection', async () => {
    resetAccessTokenCacheForTests();
    const keyPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );
    const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(pkcs8)));
    const pem = `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;

    const calls = [];
    const mockFetch = async (url, opts = {}) => {
      const u = String(url);
      calls.push({ url: u, method: opts.method, body: opts.body });
      if (u.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'tok_live_test', expires_in: 3600 }) };
      }
      if (u.includes('currentDocument.exists=false')) {
        return { ok: false, status: 409, json: async () => ({ error: { status: 'ALREADY_EXISTS' } }) };
      }
      if (u.includes('updateMask.fieldPaths=status')) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if (u.endsWith(':runQuery')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { document: { name: 'projects/futurezar-b9ba2/databases/(default)/documents/withdrawal_requests/wd-1', fields: { status: { stringValue: 'Requested' } } } },
          ],
        };
      }
      if (u.endsWith(':runAggregationQuery')) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ result: { aggregateFields: { totalCount: { integerValue: '4200' } } } }],
        };
      }
      if (u.includes('candidates?pageSize=2') && !u.includes('pageToken=')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            documents: [{ name: '.../candidates/c1', fields: {} }, { name: '.../candidates/c2', fields: {} }],
            nextPageToken: 'page2',
          }),
        };
      }
      if (u.includes('pageToken=page2')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            documents: [{ name: '.../candidates/c3', fields: {} }],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const client = createFirestoreRestClient({
      env: {
        FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
        FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'sa@futurezar-b9ba2.iam.gserviceaccount.com', private_key: pem }),
      },
      fetchImpl: mockFetch,
    });

    // 1. setDoc with { exists: false } propagates 409 conflict cleanly
    await expect(client.setDoc('withdrawal_locks', 'u1', { candidateUid: 'u1' }, { exists: false })).rejects.toMatchObject({ status: 409 });

    // 2. patchDoc sends updateMask.fieldPaths
    expect(await client.patchDoc('withdrawal_requests', 'wd-1', { status: 'Approved' }, { updateTime: '2026-12-29T00:00:00Z' })).toBe(true);

    // 3. queryCollection executes structured :runQuery
    const queried = await client.queryCollection('withdrawal_requests', {
      filters: [{ field: 'status', op: 'EQUAL', value: 'Requested' }],
      limit: 50,
    });
    expect(queried).toHaveLength(1);
    expect(queried[0].id).toBe('wd-1');

    // 4. listAllDocs follows nextPageToken across multiple pages
    const paged = await client.listAllDocs('candidates', { pageSize: 2, maxPages: 5 });
    expect(paged.docs.map((d) => d.id)).toEqual(['c1', 'c2', 'c3']);
    expect(paged.truncated).toBe(false);
    expect(paged.pagesRead).toBe(2);

    // 5. countCollection uses :runAggregationQuery
    const exactCount = await client.countCollection('candidates');
    expect(exactCount).toBe(4200);
  });
});
