import { describe, expect, it } from 'vitest';
import {
  ADMIN_MODULES,
  filterNavGroupsByRole,
  getRolePermissions,
  hasModulePermission,
} from '../../src/lib/adminRbacMatrix.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';

function createInMemoryFirestore(seed = {}) {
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
    async queryCollection(col, { filters = [], limit = 500 } = {}) {
      const items = Array.from(ensureCol(col).values()).map((x) => structuredClone(x));
      return items
        .filter((item) =>
          filters.every((f) => (f.op === 'EQUAL' ? item[f.field] === f.value : true))
        )
        .slice(0, limit);
    },
  };
}

const ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai',
};

const TOKENS = {
  sa: { uid: 'sa-1', email: 'sa@futurezar.ai', emailVerified: true, role: 'super_admin' },
  claimAdmin: { uid: 'adm-1', email: 'adm@futurezar.ai', emailVerified: true, role: 'admin' },
  staffAdmin: { uid: 'sadm-1', email: 'sadm@futurezar.ai', emailVerified: true, role: 'employee' },
  hr: { uid: 'hr-1', email: 'hr@futurezar.ai', emailVerified: true, role: 'hr_executive' },
  fin: { uid: 'fin-1', email: 'fin@futurezar.ai', emailVerified: true, role: 'employee' },
  cand: { uid: 'cand-1', email: 'cand@example.com', emailVerified: true, role: 'candidate' },
  corp: { uid: 'corp-1', email: 'corp@example.com', emailVerified: true, role: 'corporate' },
};

function makeReq(path, token) {
  return new Request(`https://worker.test${path}`, {
    method: 'GET',
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

describe('FutureZar Stage 7 — Unified Admin Command Center, RBAC, KPIs, Pagination, Search & Audit Suite', () => {
  it('enforces 15-module × 9-role RBAC permission matrix and role-aware navigation filtering', () => {
    expect(ADMIN_MODULES).toHaveLength(15);

    // Super Admin has full operational access; audit logs remain immutable (no delete/edit)
    expect(hasModulePermission('super_admin', 'candidate_finance', 'sensitiveData')).toBe(true);
    expect(hasModulePermission('super_admin', 'security_audit_logs', 'view')).toBe(true);
    expect(hasModulePermission('super_admin', 'security_audit_logs', 'delete')).toBe(false);

    // General Admin gets masked KYC only (sensitiveData: false)
    expect(hasModulePermission('admin', 'kyc_verification', 'view')).toBe(true);
    expect(hasModulePermission('admin', 'kyc_verification', 'sensitiveData')).toBe(false);

    // Ordinary staff (HR, Support, Quality Analyst) get zero finance/KYC/payments permissions
    for (const r of ['hr_executive', 'support_executive', 'quality_analyst']) {
      expect(hasModulePermission(r, 'candidate_finance', 'view')).toBe(false);
      expect(hasModulePermission(r, 'kyc_verification', 'view')).toBe(false);
      expect(hasModulePermission(r, 'orders_payments', 'view')).toBe(false);
    }

    // Finance Executive gets finance & KYC, not dataset tasks or platform settings
    expect(hasModulePermission('finance_executive', 'candidate_finance', 'approve')).toBe(true);
    expect(hasModulePermission('finance_executive', 'kyc_verification', 'sensitiveData')).toBe(true);
    expect(hasModulePermission('finance_executive', 'dataset_tasks', 'view')).toBe(false);

    // Candidate, Vendor, Corporate get zero Admin Command Center modules
    for (const r of ['candidate', 'vendor', 'corporate']) {
      const perms = getRolePermissions(r);
      for (const mod of ADMIN_MODULES) {
        expect(perms[mod].view).toBe(false);
      }
    }

    const filteredForHr = filterNavGroupsByRole(
      [
        {
          title: 'G1',
          items: [
            { id: 'candidates', label: 'Candidates' },
            { id: 'finance', label: 'Candidate Finance' },
            { id: 'payments-access', label: 'Orders & Payments' },
          ],
        },
      ],
      'hr_executive'
    );
    expect(filteredForHr[0].items.map((i) => i.id)).toEqual(['candidates']);
  });

  it('computes server-authoritative KPIs with deduplication, date ranges, HR assignedStaffUid scoping & strict RBAC isolation', async () => {
    const firestore = createInMemoryFirestore({
      staff_profiles: {
        'sadm-1': { uid: 'sadm-1', staffRole: 'admin', status: 'ACTIVE' },
        'hr-1': { uid: 'hr-1', staffRole: 'hr_executive', status: 'ACTIVE', fullName: 'Priya HR' },
        'fin-1': { uid: 'fin-1', staffRole: 'finance_executive', status: 'ACTIVE' },
      },
      candidates: {
        'c-1': {
          uid: 'c-1',
          fullName: 'Aarav Recent',
          email: 'aarav@test.com',
          lifecycleState: 'Registration Pending',
          assignedStaffUid: 'hr-1',
          panNumber: 'ABCDE1234F',
          accountNumber: '123456789012',
          createdAtIso: '2026-12-28T10:00:00Z',
        },
        'c-2': {
          uid: 'c-2',
          fullName: 'Meera Verified',
          email: 'meera@test.com',
          lifecycleState: 'Active',
          assignedHrUid: 'hr-1',
          createdAtIso: '2026-12-27T10:00:00Z',
        },
        'c-3': {
          uid: 'c-3',
          fullName: 'Old Suspended',
          email: 'old@test.com',
          lifecycleState: 'Suspended',
          createdAtIso: '2026-08-01T10:00:00Z',
        },
      },
      vendors: { 'v-1': { vendorUid: 'v-1' } },
      approved_vendors: { 'v-1': { vendorUid: 'v-1' }, 'v-2': { vendorUid: 'v-2' } }, // v-1 overlaps -> must deduplicate to 2!
      corporate_clients: { 'cc-1': { id: 'cc-1' } },
      corporate_applications: { 'ca-1': { status: 'PENDING' }, 'ca-2': { status: 'APPROVED' } },
      dataset_tasks: { 'dt-1': { status: 'ACTIVE' }, 'dt-2': { status: 'CLOSED' } },
      work_reports: {
        'wr-1': { approvalStatus: 'Approved', approvedHours: 12.5, createdAtIso: '2026-12-28T09:00:00Z' },
        'wr-2': { approvalStatus: 'Pending', approvedHours: 0, createdAtIso: '2026-12-28T09:00:00Z' },
      },
      withdrawal_requests: {
        'wd-1': { candidateName: 'Aarav Recent', amountInr: 1500, status: 'Requested' },
        'wd-2': { candidateName: 'Meera Verified', amountInr: 1200, status: 'Failed' },
      },
      candidate_pan_verifications: { 'c-1': { status: 'UnderReview' }, 'c-2': { status: 'Verified' } },
      candidate_bank_verifications: { 'c-1': { status: 'UnderReview' } },
      client_inquiries: { 'inq-1': { inquiryRef: 'FZ-INQ-1', organization: 'RoboCorp', status: 'New' } },
      client_quotations: { 'q-1': { status: 'Sent' }, 'q-2': { status: 'Accepted' } },
      marketplace_datasets: { 'ds-1': { status: 'Published' }, 'ds-2': { status: 'Draft' } },
      client_orders: { 'ord-1': { orderRef: 'FZ-ORD-1', organization: 'RoboCorp', paymentStatus: 'Pending' } },
      dataset_entitlements: { 'ent-1': { status: 'Active' } },
      client_meetings: {
        'm-1': { status: 'SCHEDULED', startTimeUtc: '2027-01-05T10:00:00Z' },
        'm-2': { status: 'SCHEDULED', startTimeUtc: '2026-01-01T10:00:00Z' }, // past
      },
      career_applications: { 'app-1': { fullName: 'Dev Applicant', jobTitle: 'ML Engineer', status: 'New' } },
      platform_activity_logs: { 'pl-1': { action: 'STAFF_CREATED', actorEmail: 'sa@futurezar.ai', summary: 'Created HR', createdAtIso: '2026-12-28T11:00:00Z' } },
      candidate_finance_audit_logs: { 'cf-1': { action: 'CANDIDATE_PAN_SUBMITTED', actorEmail: 'aarav@test.com', summary: 'PAN submitted', createdAtIso: '2026-12-28T12:00:00Z' } },
      payment_audit_logs: { 'pa-1': { action: 'ORDER_CREATED', actorEmail: 'corp@example.com', summary: 'Order created', createdAtIso: '2026-12-28T13:00:00Z' } },
    });

    const deps = {
      firestore,
      verifyToken: async (t) => {
        if (!TOKENS[t]) throw new Error('Invalid token');
        return TOKENS[t];
      },
      now: new Date('2026-12-29T06:00:00Z'),
    };

    // 1. Unauthenticated / Candidate / Corporate rejected
    expect((await handleWorkerRequest(makeReq('/api/admin/command-center/overview'), ENV, deps)).status).toBe(401);
    expect((await handleWorkerRequest(makeReq('/api/admin/command-center/overview', 'cand'), ENV, deps)).status).toBe(403);
    expect((await handleWorkerRequest(makeReq('/api/admin/command-center/overview', 'corp'), ENV, deps)).status).toBe(403);

    // 2. Staff profile labeled 'admin' WITHOUT Firebase admin custom claim does NOT inherit super_admin or sensitive KYC/payment rights!
    const staffAdminPerm = await (await handleWorkerRequest(makeReq('/api/admin/command-center/permissions', 'staffAdmin'), ENV, deps)).json();
    expect(staffAdminPerm.actor.roleKey).toBe('staff_admin_scoped');
    expect(staffAdminPerm.actor.isSuperAdmin).toBe(false);
    expect(staffAdminPerm.actor.canViewSensitiveKyc).toBe(false);
    expect(staffAdminPerm.actor.canViewClientPayments).toBe(false);

    // 3. Super Admin overview computes exact non-double-counted KPIs (all-time & 7d range)
    const saAll = await (await handleWorkerRequest(makeReq('/api/admin/command-center/overview?range=all', 'sa'), ENV, deps)).json();
    expect(saAll.kpis.totalCandidates).toBe(3);
    expect(saAll.kpis.pendingVerificationCandidates).toBe(1);
    expect(saAll.kpis.verifiedCandidates).toBe(1);
    expect(saAll.kpis.rejectedSuspendedCandidates).toBe(1);
    expect(saAll.kpis.totalVendors).toBe(2); // deduplicated across vendors + approved_vendors
    expect(saAll.kpis.pendingCorporateApprovals).toBe(1);
    expect(saAll.kpis.activeDatasetTasks).toBe(1);
    expect(saAll.kpis.workReportsAwaitingApproval).toBe(1);
    expect(saAll.kpis.approvedWorkHours).toBe(12.5);
    expect(saAll.kpis.pendingCandidateWithdrawals).toBe(1);
    expect(saAll.kpis.failedCandidatePayouts).toBe(1);
    expect(saAll.kpis.pendingPanVerifications).toBe(1);
    expect(saAll.kpis.pendingBankVerifications).toBe(1);
    expect(saAll.kpis.openClientInquiries).toBe(1);
    expect(saAll.kpis.quotationsAwaitingAction).toBe(1);
    expect(saAll.kpis.activeMarketplaceDatasets).toBe(1);
    expect(saAll.kpis.pendingClientPayments).toBe(1);
    expect(saAll.kpis.activeDatasetEntitlements).toBe(1);
    expect(saAll.kpis.upcomingMeetings).toBe(1);
    expect(saAll.kpis.careersApplicationsAwaitingReview).toBe(1);

    const sa7d = await (await handleWorkerRequest(makeReq('/api/admin/command-center/overview?range=7d', 'sa'), ENV, deps)).json();
    expect(sa7d.kpis.totalCandidates).toBe(2); // Excludes August suspended candidate

    // 4. HR sees ONLY assigned candidates (both assignedStaffUid and assignedHrUid) and null for unauthorized finance/payments KPIs
    const hrOv = await (await handleWorkerRequest(makeReq('/api/admin/command-center/overview', 'hr'), ENV, deps)).json();
    expect(hrOv.kpis.totalCandidates).toBe(2);
    expect(hrOv.kpis.pendingCandidateWithdrawals).toBeNull();
    expect(hrOv.kpis.pendingClientPayments).toBeNull();
    expect(hrOv.kpis.pendingPanVerifications).toBeNull();

    // 5. Server-paginated candidate directory strips PAN/account numbers and preserves newest-first sorting
    const page1 = await (await handleWorkerRequest(makeReq('/api/admin/command-center/candidates?page=1&pageSize=2', 'sa'), ENV, deps)).json();
    expect(page1.items).toHaveLength(2);
    expect(page1.items[0].id).toBe('c-1');
    expect(page1.pagination.totalPages).toBe(2);
    expect(JSON.stringify(page1)).not.toContain('ABCDE1234F');
    expect(JSON.stringify(page1)).not.toContain('123456789012');

    // 6. Permission-aware search blocks unauthorized modules for HR while returning authorized records for Super Admin
    const hrSearch = await (await handleWorkerRequest(makeReq('/api/admin/command-center/search?q=RoboCorp', 'hr'), ENV, deps)).json();
    expect(hrSearch.results).toHaveLength(0);
    const saSearch = await (await handleWorkerRequest(makeReq('/api/admin/command-center/search?q=RoboCorp', 'sa'), ENV, deps)).json();
    expect(saSearch.results.length).toBeGreaterThanOrEqual(2);

    // 7. Unified read-only audit logs: HR denied (403); Finance Exec sees finance/payment logs only; Super Admin sees all & can filter by module
    expect((await handleWorkerRequest(makeReq('/api/admin/command-center/audit-logs', 'hr'), ENV, deps)).status).toBe(403);
    const finAudit = await (await handleWorkerRequest(makeReq('/api/admin/command-center/audit-logs', 'fin'), ENV, deps)).json();
    expect(finAudit.items.map((i) => i.module).sort()).toEqual(['candidate_finance', 'client_payments']);

    const saAuditAll = await (await handleWorkerRequest(makeReq('/api/admin/command-center/audit-logs?module=ALL', 'sa'), ENV, deps)).json();
    expect(saAuditAll.items).toHaveLength(3);
    const saAuditFiltered = await (await handleWorkerRequest(makeReq('/api/admin/command-center/audit-logs?module=candidate_finance', 'sa'), ENV, deps)).json();
    expect(saAuditFiltered.items).toHaveLength(1);
    expect(saAuditFiltered.items[0].action).toBe('CANDIDATE_PAN_SUBMITTED');
  });
});
