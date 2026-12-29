import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRIMARY_ROOT_EMAIL,
  handleAccountLifecycleRoutes,
} from '../../workers/futurezar-api/src/accountLifecycleService.js';

function createMemoryFirestore(seed = {}) {
  const db = new Map();
  for (const [col, docs] of Object.entries(seed)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, { ...data });
    }
    db.set(col, colMap);
  }

  return {
    _db: db,
    async getDoc(col, id) {
      const val = db.get(col)?.get(id);
      return val ? { id, ...val } : null;
    },
    async setDoc(col, id, data) {
      if (!db.has(col)) db.set(col, new Map());
      db.get(col).set(id, { ...data });
      return { id, ...data };
    },
    async queryCollection(col, { filters = [], limit = 100 } = {}) {
      const colMap = db.get(col);
      if (!colMap) return [];
      const rows = [];
      for (const [id, data] of colMap.entries()) {
        let match = true;
        for (const f of filters) {
          if (f.op === 'EQUAL' && data[f.field] !== f.value) {
            match = false;
            break;
          }
        }
        if (match) rows.push({ id, ...data });
      }
      return rows.slice(0, limit);
    },
  };
}

function makeHelpers() {
  const jsonResponse = (payload, status = 200) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const parseBoundedJsonBody = async (req) => {
    const text = await req.text();
    return text ? JSON.parse(text) : {};
  };
  return { jsonResponse, parseBoundedJsonBody };
}

describe('FutureZar — Account Lifecycle & Data Control Governance Suite', () => {
  it('blocks non-super-admin roles, protects the last verified Root Admin, and generates sanitized personal exports', async () => {
    const now = new Date('2026-12-29T18:00:00.000Z');
    const nowSec = Math.floor(now.getTime() / 1000);
    const firestore = createMemoryFirestore({
      users: {
        uid_root1: {
          uid: 'uid_root1',
          email: DEFAULT_PRIMARY_ROOT_EMAIL,
          displayName: 'Ravi Dhakre',
          mobile: '+919999999999',
          title: 'Founder',
          location: 'India',
          role: 'super_admin',
          emailVerified: true,
          status: 'ACTIVE',
        },
      },
    });
    const { jsonResponse, parseBoundedJsonBody } = makeHelpers();
    const fakeLookup = async ({ uid }) => ({
      exists: true,
      uid,
      email: DEFAULT_PRIMARY_ROOT_EMAIL,
      displayName: 'Ravi Dhakre',
      emailVerified: true,
      disabled: false,
      createdAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
      lastLoginAtMs: now.getTime(),
    });

    // 1. Non-super_admin strictly rejected (403)
    const hrRes = await handleAccountLifecycleRoutes({
      method: 'GET',
      pathname: '/api/admin/lifecycle/overview',
      request: new Request('https://worker.test/api/admin/lifecycle/overview'),
      env: {},
      deps: { now, lookupFirebaseUserByUid: fakeLookup },
      caller: { uid: 'uid_hr', email: 'hr@futurezar.ai', role: 'hr_executive' },
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(hrRes.status).toBe(403);

    const rootCaller = {
      uid: 'uid_root1',
      email: DEFAULT_PRIMARY_ROOT_EMAIL,
      displayName: 'Ravi Dhakre',
      role: 'super_admin',
      emailVerified: true,
      rawClaims: { auth_time: nowSec - 30 },
    };

    // 2. Overview reports 0 secondary roots (no fabrication) and blocks deletion
    const ovRes = await handleAccountLifecycleRoutes({
      method: 'GET',
      pathname: '/api/admin/lifecycle/overview',
      request: new Request('https://worker.test/api/admin/lifecycle/overview'),
      env: {},
      deps: { now, lookupFirebaseUserByUid: fakeLookup },
      caller: rootCaller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const ovData = await ovRes.json();
    expect(ovRes.status).toBe(200);
    expect(ovData.account.isPrimaryRoot).toBe(true);
    expect(ovData.account.isLastVerifiedRoot).toBe(true);
    expect(ovData.ownership.verifiedSecondaryCount).toBe(0);
    expect(ovData.deletionPreflight.eligibleToRequest).toBe(false);
    expect(ovData.requests).toHaveLength(0);

    // 3. Personal Data Export excludes secrets/tokens and records export history
    const expRes = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/export',
      request: new Request('https://worker.test/api/admin/lifecycle/export', { method: 'POST' }),
      env: {},
      deps: { now, lookupFirebaseUserByUid: fakeLookup },
      caller: rootCaller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const expData = await expRes.json();
    expect(expRes.status).toBe(200);
    expect(expData.data.exportScope).toContain('NOT a full platform or database backup');
    expect(expData.data.account.email).toBe(DEFAULT_PRIMARY_ROOT_EMAIL);
    expect(JSON.stringify(expData.data)).not.toMatch(/idToken|refreshToken|privateKey|passwordHash/i);
    expect(firestore._db.get('account_data_exports').size).toBe(1);

    // 4. Last verified Root Admin cannot request deactivation (409 LAST_ROOT_PROTECTED)
    const deactRes = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/deactivation/request',
      request: new Request('https://worker.test/api/admin/lifecycle/deactivation/request', {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Temporarily stepping away from operations.',
          typedConfirmation: `DEACTIVATE ROOT ${DEFAULT_PRIMARY_ROOT_EMAIL}`,
        }),
      }),
      env: {},
      deps: { now, lookupFirebaseUserByUid: fakeLookup },
      caller: rootCaller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(deactRes.status).toBe(409);
    expect((await deactRes.json()).status).toBe('LAST_ROOT_PROTECTED');

    // 5. Last verified Root Admin cannot request permanent deletion (409 PREFLIGHT_BLOCKED)
    const delRes = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/deletion/request',
      request: new Request('https://worker.test/api/admin/lifecycle/deletion/request', {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Offboarding this administrator account permanently.',
          typedConfirmation: `DELETE ROOT ACCOUNT ${DEFAULT_PRIMARY_ROOT_EMAIL}`,
          acknowledgedIrreversible: true,
        }),
      }),
      env: {},
      deps: { now, lookupFirebaseUserByUid: fakeLookup },
      caller: rootCaller,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(delRes.status).toBe(409);
    expect((await delRes.json()).status).toBe('PREFLIGHT_BLOCKED');
  });

  it('enforces dual-control ownership transfer, deactivation cancellation, and preflight-checked deletion approval', async () => {
    const now = new Date('2026-12-29T18:30:00.000Z');
    const nowSec = Math.floor(now.getTime() / 1000);
    const firestore = createMemoryFirestore({
      users: {
        uid_root1: {
          uid: 'uid_root1',
          email: DEFAULT_PRIMARY_ROOT_EMAIL,
          displayName: 'Primary Root',
          role: 'super_admin',
          emailVerified: true,
          status: 'ACTIVE',
        },
        uid_root2: {
          uid: 'uid_root2',
          email: 'co-owner@futurezar.ai',
          displayName: 'Secondary Root',
          role: 'super_admin',
          emailVerified: true,
          status: 'ACTIVE',
        },
      },
      withdrawal_requests: {
        wd_1: { status: 'PENDING' },
      },
    });
    const { jsonResponse, parseBoundedJsonBody } = makeHelpers();
    const deps = {
      now,
      verifySecondaryRootsWithAuth: false,
      lookupFirebaseUserByUid: async ({ uid }) => ({
        exists: true,
        uid,
        email: uid === 'uid_root1' ? DEFAULT_PRIMARY_ROOT_EMAIL : 'co-owner@futurezar.ai',
        displayName: uid === 'uid_root1' ? 'Primary Root' : 'Secondary Root',
        emailVerified: true,
        disabled: false,
      }),
    };

    const root1 = {
      uid: 'uid_root1',
      email: DEFAULT_PRIMARY_ROOT_EMAIL,
      displayName: 'Primary Root',
      role: 'super_admin',
      emailVerified: true,
      rawClaims: { auth_time: nowSec - 20 },
    };
    const root2 = {
      uid: 'uid_root2',
      email: 'co-owner@futurezar.ai',
      displayName: 'Secondary Root',
      role: 'super_admin',
      emailVerified: true,
      rawClaims: { auth_time: nowSec - 15 },
    };

    // 1. Stale auth_time rejected on ownership transfer
    const staleTransfer = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/ownership-transfer/request',
      request: new Request('https://worker.test/api/admin/lifecycle/ownership-transfer/request', {
        method: 'POST',
        body: JSON.stringify({
          targetEmail: 'co-owner@futurezar.ai',
          reason: 'Scheduled executive handover of primary ownership.',
          typedConfirmation: 'TRANSFER ROOT OWNERSHIP TO co-owner@futurezar.ai',
        }),
      }),
      env: {},
      deps,
      caller: { ...root1, rawClaims: { auth_time: nowSec - 900 } },
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(staleTransfer.status).toBe(403);
    expect((await staleTransfer.json()).status).toBe('REAUTHENTICATION_REQUIRED');

    // 2. Valid ownership transfer request succeeds (PENDING_APPROVAL)
    const reqTransfer = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/ownership-transfer/request',
      request: new Request('https://worker.test/api/admin/lifecycle/ownership-transfer/request', {
        method: 'POST',
        body: JSON.stringify({
          targetEmail: 'co-owner@futurezar.ai',
          reason: 'Scheduled executive handover of primary ownership.',
          typedConfirmation: 'TRANSFER ROOT OWNERSHIP TO co-owner@futurezar.ai',
        }),
      }),
      env: {},
      deps,
      caller: root1,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const reqTransferData = await reqTransfer.json();
    expect(reqTransfer.status).toBe(201);
    const transferId = reqTransferData.request.id;

    // 3. Self-approval strictly blocked (403 SELF_APPROVAL_FORBIDDEN)
    const selfApprove = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: `/api/admin/lifecycle/requests/${transferId}/decide`,
      request: new Request(`https://worker.test/api/admin/lifecycle/requests/${transferId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'APPROVE', decisionNotes: 'Self approving' }),
      }),
      env: {},
      deps,
      caller: root1,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(selfApprove.status).toBe(403);
    expect((await selfApprove.json()).status).toBe('SELF_APPROVAL_FORBIDDEN');

    // 4. Designated Secondary Root approves ownership transfer -> COMPLETED
    const approveTransfer = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: `/api/admin/lifecycle/requests/${transferId}/decide`,
      request: new Request(`https://worker.test/api/admin/lifecycle/requests/${transferId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'APPROVE', decisionNotes: 'Accepting Primary Root ownership.' }),
      }),
      env: {},
      deps,
      caller: root2,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(approveTransfer.status).toBe(200);
    expect((await firestore.getDoc('system_config', 'root_ownership_governance')).primaryRootEmail).toBe(
      'co-owner@futurezar.ai'
    );

    // 5. Former Primary Root submits deactivation -> PENDING_APPROVAL, then cancels before execution
    const deactReq = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/deactivation/request',
      request: new Request('https://worker.test/api/admin/lifecycle/deactivation/request', {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Taking temporary sabbatical leave.',
          typedConfirmation: `DEACTIVATE ROOT ${DEFAULT_PRIMARY_ROOT_EMAIL}`,
        }),
      }),
      env: {},
      deps,
      caller: root1,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const deactReqData = await deactReq.json();
    expect(deactReq.status).toBe(201);
    expect(deactReqData.request.approvalStatus).toBe('PENDING_APPROVAL');
    expect(deactReqData.request.executionStatus).toBe('AWAITING_APPROVAL');

    const cancelDeact = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: `/api/admin/lifecycle/requests/${deactReqData.request.id}/cancel`,
      request: new Request(`https://worker.test/api/admin/lifecycle/requests/${deactReqData.request.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Sabbatical postponed.' }),
      }),
      env: {},
      deps,
      caller: root1,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(cancelDeact.status).toBe(200);
    expect((await cancelDeact.json()).status).toBe('CANCELLED');

    // 6. Permanent deletion blocked while pending withdrawal approval exists
    const delBlocked = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/deletion/request',
      request: new Request('https://worker.test/api/admin/lifecycle/deletion/request', {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Permanent offboarding after ownership handover.',
          typedConfirmation: `DELETE ROOT ACCOUNT ${DEFAULT_PRIMARY_ROOT_EMAIL}`,
          acknowledgedIrreversible: true,
        }),
      }),
      env: {},
      deps,
      caller: root1,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    expect(delBlocked.status).toBe(409);

    // Clear pending withdrawal -> deletion request now accepted into dual-control approval queue
    await firestore.setDoc('withdrawal_requests', 'wd_1', { status: 'COMPLETED' });

    const delOk = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: '/api/admin/lifecycle/deletion/request',
      request: new Request('https://worker.test/api/admin/lifecycle/deletion/request', {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Permanent offboarding after ownership handover.',
          typedConfirmation: `DELETE ROOT ACCOUNT ${DEFAULT_PRIMARY_ROOT_EMAIL}`,
          acknowledgedIrreversible: true,
        }),
      }),
      env: {},
      deps,
      caller: root1,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const delOkData = await delOk.json();
    expect(delOk.status).toBe(201);
    expect(delOkData.request.approvalStatus).toBe('PENDING_APPROVAL');

    // New Primary Root approves -> queued for controlled execution (never deletes shared business records)
    const delApprove = await handleAccountLifecycleRoutes({
      method: 'POST',
      pathname: `/api/admin/lifecycle/requests/${delOkData.request.id}/decide`,
      request: new Request(`https://worker.test/api/admin/lifecycle/requests/${delOkData.request.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision: 'APPROVE', decisionNotes: 'Verified offboarding and handover.' }),
      }),
      env: {},
      deps,
      caller: root2,
      firestore,
      jsonResponse,
      parseBoundedJsonBody,
    });
    const delApproveData = await delApprove.json();
    expect(delApprove.status).toBe(200);
    expect(delApproveData.request.approvalStatus).toBe('APPROVED');
    expect(delApproveData.request.executionStatus).toBe('PENDING_GOVERNANCE_EXECUTION');
    // Shared withdrawal record and immutable audit logs remain completely preserved
    expect(await firestore.getDoc('withdrawal_requests', 'wd_1')).toBeTruthy();
    expect(firestore._db.get('platform_activity_logs').size).toBeGreaterThanOrEqual(5);
  });
});
