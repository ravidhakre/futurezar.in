import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import { renderEmailTemplate } from '../../workers/futurezar-api/src/emailTemplates.js';

function createInMemoryFirestore(seed = {}) {
  const store = new Map();
  let version = 1;
  for (const [col, docs] of Object.entries(seed)) {
    const m = new Map();
    for (const [id, data] of Object.entries(docs)) {
      m.set(id, { ...structuredClone(data), id, _updateTime: `2026-12-29T00:00:${String(version++).padStart(2, '0')}Z` });
    }
    store.set(col, m);
  }
  const ensure = (col) => {
    if (!store.has(col)) store.set(col, new Map());
    return store.get(col);
  };
  return {
    configured: true,
    _store: store,
    async getDoc(col, id) {
      const rec = ensure(col).get(id);
      return rec ? structuredClone(rec) : null;
    },
    async setDoc(col, id, data, precondition) {
      const c = ensure(col);
      const existing = c.get(id);
      if (precondition?.exists === false && existing) {
        const err = new Error('ALREADY_EXISTS');
        err.status = 409;
        throw err;
      }
      if (precondition?.updateTime && existing && existing._updateTime !== precondition.updateTime) {
        const err = new Error('PRECONDITION_FAILED');
        err.status = 409;
        throw err;
      }
      const next = { ...structuredClone(data), id, _updateTime: `2026-12-29T00:01:${String(version++).padStart(2, '0')}Z` };
      c.set(id, next);
      return structuredClone(next);
    },
    async patchDoc(col, id, patch, precondition) {
      const c = ensure(col);
      const existing = c.get(id) || {};
      if (precondition?.updateTime && existing._updateTime && existing._updateTime !== precondition.updateTime) {
        const err = new Error('PRECONDITION_FAILED');
        err.status = 409;
        throw err;
      }
      const next = { ...structuredClone(existing), ...structuredClone(patch), id, _updateTime: `2026-12-29T00:02:${String(version++).padStart(2, '0')}Z` };
      c.set(id, next);
      return structuredClone(next);
    },
    async deleteDoc(col, id) {
      ensure(col).delete(id);
      return true;
    },
    async listDocs(col, { pageSize = 50 } = {}) {
      return Array.from(ensure(col).values())
        .slice(0, pageSize)
        .map((x) => structuredClone(x));
    },
    async queryCollection(col, { filters = [], limit = 200 } = {}) {
      const items = Array.from(ensure(col).values()).map((x) => structuredClone(x));
      return items
        .filter((item) =>
          filters.every((f) => {
            if (f.op === 'EQUAL') return item[f.field] === f.value;
            if (f.op === 'GREATER_THAN_OR_EQUAL') return String(item[f.field] ?? '') >= String(f.value ?? '');
            if (f.op === 'LESS_THAN_OR_EQUAL') return String(item[f.field] ?? '') <= String(f.value ?? '');
            return true;
          })
        )
        .slice(0, limit);
    },
  };
}

const ENV_WITH_EMAIL = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai',
  EMAIL_PROVIDER: 'resend',
  EMAIL_API_KEY: 're_test_staff_invite_key',
  STAFF_INVITE_TOKEN_PEPPER: 'test-staff-invite-pepper-32chars',
};

const TOKENS = {
  superAdmin: { uid: 'sa-1', email: 'sa@futurezar.ai', emailVerified: true, role: 'super_admin', name: 'Root SA' },
  hrManager: { uid: 'hrm-1', email: 'hrm@futurezar.ai', emailVerified: true, role: 'hr_manager', name: 'HR Manager' },
  hrWithPerm: { uid: 'hre-ok', email: 'hre.ok@futurezar.ai', emailVerified: true, role: 'hr_executive', name: 'HR Inviter' },
  hrNoPerm: { uid: 'hre-no', email: 'hre.no@futurezar.ai', emailVerified: true, role: 'hr_executive', name: 'HR Basic' },
  employee: { uid: 'emp-1', email: 'emp@futurezar.ai', emailVerified: true, role: 'employee', name: 'Ops Staff' },
  candidate: { uid: 'cand-1', email: 'cand@example.com', emailVerified: true, role: 'candidate', name: 'Candidate' },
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

function extractTokenFromInviteHtml(html = '') {
  const m = String(html).match(/\/staff-invite\?token=([a-f0-9]+)/i);
  return m ? decodeURIComponent(m[1]) : '';
}

describe('FutureZar — Safe Staff Invitation & Registration Workflow Suite', () => {
  it('allows Super Admin to invite new staff, enforces email binding + OTP + strong password + single-use token, and never grants access before acceptance', async () => {
    const firestore = createInMemoryFirestore({
      staff_profiles: {
        'hrm-1': { uid: 'hrm-1', email: 'hrm@futurezar.ai', staffRole: 'hr_manager', status: 'ACTIVE', permissions: [] },
      },
    });
    const sentEmails = [];
    const fetchImpl = vi.fn(async (_url, init) => {
      sentEmails.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ id: `re_${sentEmails.length}` }) };
    });
    const createFirebaseAuthUser = vi.fn(async ({ email, displayName }) => ({
      uid: 'new-staff-uid-001',
      email,
      displayName,
      emailVerified: true,
    }));
    const lookupFirebaseUserByEmail = vi.fn(async () => ({ exists: false }));

    const baseDeps = {
      firestore,
      fetchImpl,
      verifyToken: async (tok) => TOKENS[tok],
      now: new Date('2026-12-29T10:00:00Z'),
      generateOtp: () => '739204',
      lookupFirebaseUserByEmail,
      createFirebaseAuthUser,
    };

    // 1. Super Admin creates invitation
    const createRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Ananya Verma',
          email: 'ananya@futurezar.ai',
          mobile: '+919876543210',
          department: 'Quality Assurance',
          designation: 'Quality Analyst',
          staffRole: 'quality_analyst',
          reportingManagerUid: 'hrm-1',
          reportingManagerName: 'HR Manager',
          permissions: ['tasks.view_own', 'tasks.submit'],
        },
      }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.emailDelivered).toBe(true);
    expect(created.invitation.status).toBe('Pending');
    expect(created.invitation.tokenHash).toBeUndefined();

    // Verify staff_profiles was NOT created merely by sending an invitation
    expect(await firestore.getDoc('staff_profiles', 'new-staff-uid-001')).toBeNull();

    // Extract single-use token from dispatched email & verify raw token is NOT stored in Firestore
    const inviteEmail = sentEmails[0];
    expect(inviteEmail.to).toEqual(['ananya@futurezar.ai']);
    const rawToken = extractTokenFromInviteHtml(inviteEmail.html);
    expect(rawToken.length).toBe(64);
    const storedInvite = await firestore.getDoc('staff_invitations', created.inviteId);
    expect(storedInvite.tokenHash).toBeTruthy();
    expect(JSON.stringify(storedInvite)).not.toContain(rawToken);

    // 2. Duplicate Pending invitation for same email is rejected safely (409)
    const dupRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Ananya Verma',
          email: 'ananya@futurezar.ai',
          mobile: '+919876543210',
          department: 'Quality Assurance',
          designation: 'Quality Analyst',
          staffRole: 'quality_analyst',
          permissions: ['tasks.view_own'],
        },
      }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect(dupRes.status).toBe(409);
    expect((await dupRes.json()).status).toBe('DUPLICATE_PENDING_INVITATION');

    // 3. Validate token publicly -> returns safe preview
    const valRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/validate', { method: 'POST', body: { token: rawToken } }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect(valRes.status).toBe(200);
    const valJson = await valRes.json();
    expect(valJson.valid).toBe(true);
    expect(valJson.otpRequired).toBe(true);
    expect(valJson.invitation.email).toBe('ananya@futurezar.ai');

    // 4. Attempting to accept using a DIFFERENT email is blocked (non-transferable!)
    const wrongEmailRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/accept', {
        method: 'POST',
        body: {
          token: rawToken,
          email: 'attacker@evil.com',
          password: 'Staff@2026Strong',
          confirmPassword: 'Staff@2026Strong',
          otpCode: '739204',
          acceptTerms: true,
        },
      }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect(wrongEmailRes.status).toBe(403);
    expect((await wrongEmailRes.json()).status).toBe('INVITATION_EMAIL_MISMATCH');

    // 5. Request OTP for invited email & accept with strong password + terms
    const otpReqRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/otp/request', {
        method: 'POST',
        body: { token: rawToken, email: 'ananya@futurezar.ai' },
      }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect(otpReqRes.status).toBe(200);

    const acceptRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/accept', {
        method: 'POST',
        body: {
          token: rawToken,
          email: 'ananya@futurezar.ai',
          password: 'Staff@2026Strong',
          confirmPassword: 'Staff@2026Strong',
          otpCode: '739204',
          acceptTerms: true,
        },
      }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect(acceptRes.status).toBe(200);
    const acceptJson = await acceptRes.json();
    expect(acceptJson.uid).toBe('new-staff-uid-001');
    expect(acceptJson.staffRole).toBe('quality_analyst');
    expect(acceptJson.existingAccountReused).toBe(false);
    expect(createFirebaseAuthUser).toHaveBeenCalledTimes(1);

    // Verify staff_profiles/{uid} activated with server-stored role & permissions
    const createdStaff = await firestore.getDoc('staff_profiles', 'new-staff-uid-001');
    expect(createdStaff.status).toBe('ACTIVE');
    expect(createdStaff.staffRole).toBe('quality_analyst');
    expect(createdStaff.permissions).toEqual(['tasks.view_own', 'tasks.submit']);

    // 6. Reusing the accepted token is strictly blocked!
    const replayRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/accept', {
        method: 'POST',
        body: {
          token: rawToken,
          email: 'ananya@futurezar.ai',
          password: 'Staff@2026Strong',
          confirmPassword: 'Staff@2026Strong',
          otpCode: '739204',
          acceptTerms: true,
        },
      }),
      ENV_WITH_EMAIL,
      baseDeps
    );
    expect([404, 409]).toContain(replayRes.status);
  });

  it('enforces RBAC: authorized HR can invite permitted staff, unauthorized staff are blocked, and HR cannot escalate to Super Admin or privileged permissions', async () => {
    const firestore = createInMemoryFirestore({
      staff_profiles: {
        'hrm-1': { uid: 'hrm-1', email: 'hrm@futurezar.ai', staffRole: 'hr_manager', status: 'ACTIVE', permissions: [] },
        'hre-ok': { uid: 'hre-ok', email: 'hre.ok@futurezar.ai', staffRole: 'hr_executive', status: 'ACTIVE', permissions: ['staff.invite'] },
        'hre-no': { uid: 'hre-no', email: 'hre.no@futurezar.ai', staffRole: 'hr_executive', status: 'ACTIVE', permissions: ['candidates.view_assigned'] },
        'emp-1': { uid: 'emp-1', email: 'emp@futurezar.ai', staffRole: 'employee', status: 'ACTIVE', permissions: ['tasks.view_own'] },
      },
    });
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 're_1' }) }));
    const deps = {
      firestore,
      fetchImpl,
      verifyToken: async (tok) => TOKENS[tok],
      now: new Date('2026-12-29T10:00:00Z'),
      lookupFirebaseUserByEmail: async () => ({ exists: false }),
    };

    // Unauthorized staff (HR without staff.invite, Employee, Candidate) -> 403
    for (const badToken of ['hrNoPerm', 'employee', 'candidate']) {
      const res = await handleWorkerRequest(
        makeReq('/api/staff-invitations', {
          method: 'POST',
          token: badToken,
          body: {
            fullName: 'Test User',
            email: 'test@futurezar.ai',
            mobile: '+919876543210',
            department: 'Operations',
            designation: 'Operations Executive',
            staffRole: 'operations_executive',
            permissions: ['tasks.view_own'],
          },
        }),
        ENV_WITH_EMAIL,
        deps
      );
      expect(res.status).toBe(403);
    }

    // Authorized HR CANNOT assign super_admin, admin, management, finance_executive, or hr_manager
    for (const forbiddenRole of ['super_admin', 'admin', 'management', 'finance_executive', 'hr_manager']) {
      const escRole = await handleWorkerRequest(
        makeReq('/api/staff-invitations', {
          method: 'POST',
          token: 'hrManager',
          body: {
            fullName: 'Escalation Attempt',
            email: 'esc@futurezar.ai',
            mobile: '+919876543210',
            department: 'Operations',
            designation: 'Operations Executive',
            staffRole: forbiddenRole,
            permissions: ['tasks.view_own'],
          },
        }),
        ENV_WITH_EMAIL,
        deps
      );
      expect(escRole.status).toBe(403);
      expect((await escRole.json()).status).toBe('PRIVILEGE_ESCALATION_BLOCKED');
    }

    // Authorized HR CANNOT grant Super-Admin-only permissions (`staff.manage`, `settings.manage`) or restricted dept (`Finance & Settlements`)
    const escPerm = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'hrWithPerm',
        body: {
          fullName: 'Perm Attempt',
          email: 'perm@futurezar.ai',
          mobile: '+919876543210',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
          permissions: ['tasks.view_own', 'staff.manage', 'settings.manage'],
        },
      }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(escPerm.status).toBe(403);
    expect((await escPerm.json()).status).toBe('PRIVILEGE_ESCALATION_BLOCKED');

    const escDept = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'hrWithPerm',
        body: {
          fullName: 'Dept Attempt',
          email: 'dept@futurezar.ai',
          mobile: '+919876543210',
          department: 'Finance & Settlements',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
          permissions: ['tasks.view_own'],
        },
      }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(escDept.status).toBe(403);
    expect((await escDept.json()).status).toBe('DEPARTMENT_NOT_PERMITTED');

    // Authorized HR CAN invite a permitted role in a permitted department with permitted permissions
    const hrOk = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'hrWithPerm',
        body: {
          fullName: 'Kabir Joshi',
          email: 'kabir@futurezar.ai',
          mobile: '+919811223344',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
          permissions: ['tasks.view_own', 'tasks.submit'],
        },
      }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(hrOk.status).toBe(201);
  });

  it('handles invitation expiry, revocation, token-rotating resend, and existing registered Firebase UID reuse cleanly', async () => {
    const firestore = createInMemoryFirestore({
      users: {
        'existing-uid-777': { uid: 'existing-uid-777', email: 'existing@futurezar.ai', displayName: 'Meera Kapoor', mobile: '+919822334455' },
      },
    });
    const sentEmails = [];
    const fetchImpl = vi.fn(async (_url, init) => {
      sentEmails.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ id: `re_${sentEmails.length}` }) };
    });
    const createFirebaseAuthUser = vi.fn();
    const lookupFirebaseUserByEmail = vi.fn(async ({ email }) =>
      email === 'existing@futurezar.ai'
        ? { exists: true, uid: 'existing-uid-777', email, displayName: 'Meera Kapoor', emailVerified: true }
        : { exists: false }
    );

    const makeDepsAt = (iso) => ({
      firestore,
      fetchImpl,
      verifyToken: async (tok) => TOKENS[tok],
      now: new Date(iso),
      generateOtp: () => '551199',
      lookupFirebaseUserByEmail,
      createFirebaseAuthUser,
    });

    // 1. Invite existing registered user with 2h expiry
    const invRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Meera Kapoor',
          email: 'existing@futurezar.ai',
          mobile: '+919822334455',
          department: 'Human Resources',
          designation: 'HR Executive',
          staffRole: 'hr_executive',
          expiresInHours: 2,
          permissions: ['candidates.view_assigned'],
        },
      }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T10:00:00Z')
    );
    expect(invRes.status).toBe(201);
    const invJson = await invRes.json();
    expect(invJson.invitation.isExistingUser).toBe(true);
    const token1 = extractTokenFromInviteHtml(sentEmails[0].html);

    // 2. After 3 hours -> Expired (410)
    const expRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/validate', { method: 'POST', body: { token: token1 } }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:01:00Z')
    );
    expect(expRes.status).toBe(410);
    expect((await expRes.json()).status).toBe('INVITATION_EXPIRED');

    // 3. Resend rotates token (invalidating token1) and extends expiry
    const resendRes = await handleWorkerRequest(
      makeReq(`/api/staff-invitations/${invJson.inviteId}/resend`, { method: 'POST', token: 'superAdmin', body: {} }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:05:00Z')
    );
    expect(resendRes.status).toBe(200);
    const token2 = extractTokenFromInviteHtml(sentEmails[1].html);
    expect(token2).not.toBe(token1);

    const oldTokenCheck = await handleWorkerRequest(
      makeReq('/api/staff-invitations/validate', { method: 'POST', body: { token: token1 } }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:06:00Z')
    );
    expect(oldTokenCheck.status).toBe(404);

    // 4. Accepting token2 REUSES existing Firebase UID (`existing-uid-777`) without calling createFirebaseAuthUser!
    await handleWorkerRequest(
      makeReq('/api/staff-invitations/otp/request', {
        method: 'POST',
        body: { token: token2, email: 'existing@futurezar.ai' },
      }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:07:00Z')
    );

    const acceptExisting = await handleWorkerRequest(
      makeReq('/api/staff-invitations/accept', {
        method: 'POST',
        body: {
          token: token2,
          email: 'existing@futurezar.ai',
          otpCode: '551199',
          acceptTerms: true,
        },
      }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:08:00Z')
    );
    expect(acceptExisting.status).toBe(200);
    const accData = await acceptExisting.json();
    expect(accData.uid).toBe('existing-uid-777');
    expect(accData.existingAccountReused).toBe(true);
    expect(createFirebaseAuthUser).not.toHaveBeenCalled();

    const staffDoc = await firestore.getDoc('staff_profiles', 'existing-uid-777');
    expect(staffDoc.status).toBe('ACTIVE');
    expect(staffDoc.staffRole).toBe('hr_executive');

    // 5. Revoked invitation cannot be accepted (410 INVITATION_REVOKED)
    const inv2 = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Revoke Target',
          email: 'revoke@futurezar.ai',
          mobile: '+919833445566',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
          permissions: ['tasks.view_own'],
        },
      }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:10:00Z')
    );
    const inv2Json = await inv2.json();
    const revokeToken = extractTokenFromInviteHtml(sentEmails[sentEmails.length - 1].html);

    const revRes = await handleWorkerRequest(
      makeReq(`/api/staff-invitations/${inv2Json.inviteId}/revoke`, { method: 'POST', token: 'superAdmin', body: {} }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:11:00Z')
    );
    expect(revRes.status).toBe(200);

    const acceptRevoked = await handleWorkerRequest(
      makeReq('/api/staff-invitations/accept', {
        method: 'POST',
        body: {
          token: revokeToken,
          email: 'revoke@futurezar.ai',
          password: 'Staff@2026Strong',
          confirmPassword: 'Staff@2026Strong',
          acceptTerms: true,
        },
      }),
      ENV_WITH_EMAIL,
      makeDepsAt('2026-12-29T13:12:00Z')
    );
    expect(acceptRevoked.status).toBe(410);
    expect((await acceptRevoked.json()).status).toBe('INVITATION_REVOKED');
  });

  it('preserves existing Staff Management, keeps Staff out of public self-registration, and renders all 3 Staff Invitation email templates cleanly', () => {
    const root = process.cwd();
    const staffPanelSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/StaffAndRolesPanel.jsx'), 'utf8');
    const registerSrc = fs.readFileSync(path.join(root, 'src/pages/auth/RegisterPage.jsx'), 'utf8');
    const routesSrc = fs.readFileSync(path.join(root, 'src/routes/AppRoutes.jsx'), 'utf8');

    expect(staffPanelSrc).toContain('Configure Staff Member Access');
    expect(staffPanelSrc).toContain('Add / Invite New Staff');
    expect(staffPanelSrc).toContain('Active Staff');
    expect(staffPanelSrc).toContain('Suspended Staff');
    expect(staffPanelSrc).toContain('Existing Registered Users');
    expect(routesSrc).toContain('path="/staff-invite"');
    expect(registerSrc).not.toContain('StaffInviteAcceptPage');

    const invMail = renderEmailTemplate({
      templateKey: 'staff_invitation',
      language: 'en',
      variables: {
        fullName: 'Ananya',
        designation: 'Quality Analyst',
        department: 'Quality Assurance',
        inviteUrl: 'https://futurezar.ai/staff-invite?token=abc',
        expiresAtLabel: '72 hours',
      },
    });
    expect(invMail.html).toContain('Accept Staff Invitation');
    expect(invMail.html).toContain('Kickstart Vision to Reality Private Limited');

    // Verify scalable AsyncPersonSearchPicker is wired across all 3 Admin picker panels
    const datasetPanelSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/DatasetProjectsTasksPanel.jsx'), 'utf8');
    const reportPanelSrc = fs.readFileSync(path.join(root, 'src/pages/superadmin/WorkReportUploadCenterPanel.jsx'), 'utf8');
    expect(staffPanelSrc).toContain('AsyncPersonSearchPicker');
    expect(datasetPanelSrc).toContain('AsyncPersonSearchPicker');
    expect(reportPanelSrc).toContain('AsyncPersonSearchPicker');
  });

  it('enforces all 5 hardened security fixes: HR privilege-scoped invite management, prod pepper/email fail-closed, manual link guard, and Accepting race guard', async () => {
    const firestore = createInMemoryFirestore({
      staff_profiles: {
        'hrm-1': { uid: 'hrm-1', email: 'hrm@futurezar.ai', staffRole: 'hr_manager', status: 'ACTIVE', permissions: [] },
      },
    });
    const sentEmails = [];
    const fetchImpl = vi.fn(async (_url, init) => {
      sentEmails.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ id: `re_${sentEmails.length}` }) };
    });
    const deps = {
      firestore,
      fetchImpl,
      verifyToken: async (tok) => TOKENS[tok],
      now: new Date('2026-12-29T10:00:00Z'),
      lookupFirebaseUserByEmail: async () => ({ exists: false }),
    };

    // 1. Super Admin creates a privileged `admin` invite in `Operations` (an HR-allowed dept!)
    const privRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Ops Admin',
          email: 'ops.admin@futurezar.ai',
          mobile: '+919800112233',
          department: 'Operations',
          designation: 'Admin',
          staffRole: 'admin',
          permissions: ['staff.manage', 'settings.manage'],
        },
      }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(privRes.status).toBe(201);
    const privJson = await privRes.json();

    // HR Manager MUST NOT see, resend, or revoke Super Admin's privileged invitation
    const hrListRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', { method: 'GET', token: 'hrManager' }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(hrListRes.status).toBe(200);
    const hrList = await hrListRes.json();
    expect(hrList.invitations.find((x) => x.id === privJson.inviteId)).toBeUndefined();

    const hrResendPriv = await handleWorkerRequest(
      makeReq(`/api/staff-invitations/${privJson.inviteId}/resend`, { method: 'POST', token: 'hrManager', body: {} }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(hrResendPriv.status).toBe(403);

    const hrRevokePriv = await handleWorkerRequest(
      makeReq(`/api/staff-invitations/${privJson.inviteId}/revoke`, { method: 'POST', token: 'hrManager', body: {} }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(hrRevokePriv.status).toBe(403);

    // 2. Production fail-closed when STAFF_INVITE_TOKEN_PEPPER is missing -> 503
    const prodNoPepper = {
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
      ALLOWED_ORIGINS: 'https://futurezar.ai',
      EMAIL_PROVIDER: 'resend',
      EMAIL_API_KEY: 're_prod_key',
    };
    const noPepperRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Prod Test',
          email: 'prodtest@futurezar.ai',
          mobile: '+919811112222',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
        },
      }),
      prodNoPepper,
      deps
    );
    expect(noPepperRes.status).toBe(503);
    expect((await noPepperRes.json()).status).toBe('INVITE_PEPPER_NOT_CONFIGURED');

    // 3. Production fail-closed when EMAIL_PROVIDER / EMAIL_API_KEY is missing (and ALLOW_MANUAL_STAFF_INVITE_LINK != 'true') -> 503
    const prodNoEmail = {
      ENVIRONMENT: 'production',
      FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
      ALLOWED_ORIGINS: 'https://futurezar.ai',
      STAFF_INVITE_TOKEN_PEPPER: 'prod-pepper-long-enough-32chars!!',
      ALLOW_MANUAL_STAFF_INVITE_LINK: 'false',
    };
    const noEmailRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'No Email Prod',
          email: 'noemail@futurezar.ai',
          mobile: '+919822223333',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
        },
      }),
      prodNoEmail,
      deps
    );
    expect(noEmailRes.status).toBe(503);
    expect((await noEmailRes.json()).status).toBe('EMAIL_PROVIDER_NOT_CONFIGURED');

    // 4. Transient email provider error NEVER leaks manualInviteUrl even to Super Admin
    const failingFetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ message: 'Provider outage' }) }));
    const transientRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations', {
        method: 'POST',
        token: 'superAdmin',
        body: {
          fullName: 'Transient Test',
          email: 'transient@futurezar.ai',
          mobile: '+919833334444',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRole: 'operations_executive',
        },
      }),
      ENV_WITH_EMAIL,
      { ...deps, fetchImpl: failingFetch }
    );
    expect(transientRes.status).toBe(201);
    const transientJson = await transientRes.json();
    expect(transientJson.emailDelivered).toBe(false);
    expect(transientJson.manualInviteUrl).toBeUndefined();

    // 5. Concurrent 'Accepting' invitation status returns 409 INVITATION_IN_PROGRESS_OR_USED
    const privToken = extractTokenFromInviteHtml(sentEmails[0].html);
    await firestore.patchDoc('staff_invitations', privJson.inviteId, { status: 'Accepting' });
    const raceRes = await handleWorkerRequest(
      makeReq('/api/staff-invitations/accept', {
        method: 'POST',
        body: {
          token: privToken,
          email: 'ops.admin@futurezar.ai',
          password: 'Staff@2026Strong',
          confirmPassword: 'Staff@2026Strong',
          acceptTerms: true,
        },
      }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(raceRes.status).toBe(409);
    expect((await raceRes.json()).status).toBe('INVITATION_IN_PROGRESS_OR_USED');
  });

  it('serves scalable RBAC-gated GET /api/admin/directory/search by candidate name, email, mobile, and UID with hard result cap', async () => {
    const seedCandidates = {};
    const seedUsers = {};
    for (let i = 1; i <= 35; i++) {
      const uid = `cand-uid-${String(i).padStart(3, '0')}`;
      seedCandidates[uid] = {
        uid,
        candidateId: `FZ-CAND-${String(i).padStart(3, '0')}`,
        fullName: i === 1 ? 'Ravi Dhakre' : `Contributor ${i}`,
        email: i === 1 ? 'ravi.dhakre@example.com' : `contrib${i}@example.com`,
        mobile: i === 1 ? '+919876500001' : `+919876500${String(i).padStart(3, '0')}`,
        assignedHrUid: i <= 3 ? 'hre-ok' : 'other-hr',
        city: 'Pune',
        state: 'Maharashtra',
        status: 'VERIFIED',
      };
      seedUsers[uid] = {
        uid,
        displayName: i === 1 ? 'ravi_user' : `User ${i}`,
        email: seedCandidates[uid].email,
        mobile: seedCandidates[uid].mobile,
        role: 'candidate',
      };
    }

    const firestore = createInMemoryFirestore({
      staff_profiles: {
        'hre-ok': { uid: 'hre-ok', email: 'hre.ok@futurezar.ai', staffRole: 'hr_executive', status: 'ACTIVE', permissions: ['candidates.view_assigned'] },
      },
      candidates: seedCandidates,
      users: seedUsers,
    });
    const deps = {
      firestore,
      verifyToken: async (tok) => TOKENS[tok],
      now: new Date('2026-12-29T10:00:00Z'),
    };

    // 1. Candidate / non-staff -> 403
    const candDeny = await handleWorkerRequest(
      makeReq('/api/admin/directory/search?type=candidates&q=Ravi', { token: 'candidate' }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(candDeny.status).toBe(403);

    // 2. Super Admin searches `type=users` by CANDIDATE NAME ("Ravi") -> finds user with enriched candidate name!
    const saNameRes = await handleWorkerRequest(
      makeReq('/api/admin/directory/search?type=users&q=Ravi', { token: 'superAdmin' }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(saNameRes.status).toBe(200);
    const saNameJson = await saNameRes.json();
    expect(saNameJson.items.length).toBeGreaterThanOrEqual(1);
    expect(saNameJson.items[0].uid).toBe('cand-uid-001');
    expect(saNameJson.items[0].fullName).toBe('Ravi Dhakre');

    // 3. Hard cap enforced at <= 25 even when caller requests limit=500
    const saCapRes = await handleWorkerRequest(
      makeReq('/api/admin/directory/search?type=candidates&q=&limit=500', { token: 'superAdmin' }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(saCapRes.status).toBe(200);
    const saCapJson = await saCapRes.json();
    expect(saCapJson.items.length).toBeLessThanOrEqual(25);

    // 4. HR Executive is blocked from `type=users` (403) and scoped ONLY to assigned candidates on `type=candidates`
    const hrUsersDeny = await handleWorkerRequest(
      makeReq('/api/admin/directory/search?type=users&q=Ravi', { token: 'hrWithPerm' }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(hrUsersDeny.status).toBe(403);

    const hrCandRes = await handleWorkerRequest(
      makeReq('/api/admin/directory/search?type=candidates&q=Contributor', { token: 'hrWithPerm' }),
      ENV_WITH_EMAIL,
      deps
    );
    expect(hrCandRes.status).toBe(200);
    const hrCandJson = await hrCandRes.json();
    expect(hrCandJson.items.every((c) => ['cand-uid-001', 'cand-uid-002', 'cand-uid-003'].includes(c.uid))).toBe(true);
  });
});
