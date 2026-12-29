/**
 * FutureZar — Safe Staff Invitation & Registration Service (Cloudflare Worker)
 *
 * Security & Architecture Invariants:
 * 1. NO public self-registration for Staff — every staff onboarding flows from an
 *    authorized Super Admin or explicitly authorized HR invitation.
 * 2. All RBAC, role caps, department caps, and permission ceilings are enforced
 *    authoritatively on the Worker backend (never trusting browser-supplied roles).
 * 3. Invitation tokens are 256-bit CSPRNG secrets stored ONLY as salted SHA-256 hashes.
 *    Raw tokens are never persisted in Firestore or audit logs and never returned by list APIs.
 * 4. Invitations are strictly bound to the invited email, expire automatically, are
 *    single-use (atomically consumed via Firestore `_updateTime` precondition), and
 *    cannot be reused once Accepted or Revoked.
 * 5. Existing registered FutureZar users keep their exact Firebase Auth UID (zero duplicate
 *    accounts or user identities).
 * 6. Sending an invitation NEVER activates staff access — `staff_profiles/{uid}` is written
 *    ONLY upon verified server-side acceptance.
 * 7. All collections (`staff_invitations`, `staff_invitation_audit_logs`) are Worker-only
 *    and strictly denied from direct client Firestore access via default-deny rules.
 */

import {
  createFirebaseAuthUser,
  lookupFirebaseUserByEmail,
} from './firestoreRest.js';
import {
  checkEmailRateLimit,
  dispatchTransactionalEmail,
  getEmailProviderConfig,
  validateRecipientEmail,
} from './emailService.js';
import {
  PUBLIC_WEBSITE_DISPLAY,
  sanitizeField,
} from './emailTemplates.js';
import {
  generateSecureOtpCode,
  hashCareerOtp,
} from './careersService.js';

export const INVITATION_STATUSES = ['Pending', 'Accepted', 'Expired', 'Revoked'];
export const DEFAULT_STAFF_INVITE_TTL_HOURS = 72;
export const DEFAULT_STAFF_OTP_TTL_SECONDS = 600;
export const DEFAULT_STAFF_OTP_MAX_ATTEMPTS = 5;

export const ALLOWED_DEPARTMENTS = [
  'Human Resources',
  'Operations',
  'Field Operations',
  'Quality Assurance',
  'Support & Helpdesk',
  'Finance & Settlements',
  'Enterprise & Vendors',
  'Management',
];

export const HR_PERMITTED_DEPARTMENTS = new Set([
  'Human Resources',
  'Operations',
  'Field Operations',
  'Quality Assurance',
  'Support & Helpdesk',
]);

export const SUPER_ADMIN_ASSIGNABLE_STAFF_ROLES = new Set([
  'hr_executive',
  'hr_manager',
  'team_leader',
  'employee',
  'field_executive',
  'operations_executive',
  'quality_analyst',
  'support_executive',
  'finance_executive',
  'management',
  'admin',
  'custom_staff',
]);

// HR can NEVER assign super_admin, admin, management, finance_executive, or hr_manager
export const HR_ASSIGNABLE_STAFF_ROLES = new Set([
  'hr_executive',
  'team_leader',
  'employee',
  'field_executive',
  'operations_executive',
  'quality_analyst',
  'support_executive',
  'custom_staff',
]);

export const ALL_STAFF_PERMISSION_KEYS = new Set([
  'candidates.view_assigned',
  'candidates.screen',
  'candidates.assign',
  'tasks.view_own',
  'tasks.submit',
  'tasks.assign',
  'teams.view_own',
  'teams.manage',
  'staff.invite',
  'staff.manage',
  'roles.manage',
  'reports.upload',
  'reports.view',
  'reports.correct',
  'instructions.manage',
  'settings.manage',
]);

// Permissions strictly reserved for Super Admin — HR can NEVER grant these
export const SUPER_ADMIN_ONLY_PERMISSIONS = new Set([
  'candidates.assign',
  'tasks.assign',
  'teams.manage',
  'staff.invite',
  'staff.manage',
  'roles.manage',
  'settings.manage',
]);

export const HR_PERMITTED_PERMISSIONS = new Set(
  Array.from(ALL_STAFF_PERMISSION_KEYS).filter((k) => !SUPER_ADMIN_ONLY_PERMISSIONS.has(k))
);

function randomHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text || '')));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function isProductionEnv(env = {}) {
  return String(env.ENVIRONMENT || '').trim().toLowerCase() === 'production';
}

function getInvitePepper(env = {}) {
  const configured = String(env.STAFF_INVITE_TOKEN_PEPPER || env.CAREERS_OTP_PEPPER || '').trim();
  if (configured.length >= 16) return configured;
  if (isProductionEnv(env)) {
    throw Object.assign(
      new Error('STAFF_INVITE_TOKEN_PEPPER (32+ char secret) must be configured in production.'),
      { code: 'INVITE_PEPPER_NOT_CONFIGURED', httpStatus: 503 }
    );
  }
  return String(env.FIREBASE_PROJECT_ID || 'futurezar-staff-invite-dev-v1').trim();
}

function canActorManageInvitation(actor, inv, callerUid) {
  if (!actor || !inv) return false;
  if (actor.isSuperAdmin) return true;
  if (!actor.isAuthorizedHr) return false;
  const invRole = normalizeStaffRole(inv.staffRole || '');
  const invDept = String(inv.department || '').trim();
  const invPerms = Array.isArray(inv.permissions) ? inv.permissions : [];
  // HR can NEVER view, resend, or revoke privileged invitations outside HR's own role/dept/permission ceiling
  if (!actor.allowedRoles.has(invRole)) return false;
  if (!actor.allowedDepartments.has(invDept)) return false;
  if (invPerms.some((p) => !actor.allowedPermissions.has(p))) return false;
  return inv.invitedByUid === callerUid || actor.effectiveRole === 'hr_manager';
}

function canExposeManualInviteLink(actor, env, emailRes) {
  if (!actor?.isSuperAdmin) return false;
  if (emailRes?.delivered) return false;
  if (emailRes?.status !== 'EMAIL_PROVIDER_NOT_CONFIGURED') return false;
  if (!isProductionEnv(env)) return true;
  return String(env.ALLOW_MANUAL_STAFF_INVITE_LINK || '').trim().toLowerCase() === 'true';
}

export async function hashInvitationToken(rawToken, env = {}) {
  return sha256Hex(`staff_invite_v1|${String(rawToken || '').trim()}|${getInvitePepper(env)}`);
}

function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function normalizeStaffRole(raw = '') {
  const cleaned = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (cleaned === 'superadmin') return 'super_admin';
  return cleaned;
}

export function validateStrongStaffPassword(password = '') {
  const pw = String(password || '');
  if (pw.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Z]/.test(pw)) return 'Password must include at least one uppercase letter (A-Z).';
  if (!/[a-z]/.test(pw)) return 'Password must include at least one lowercase letter (a-z).';
  if (!/[0-9]/.test(pw)) return 'Password must include at least one number (0-9).';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must include at least one special character.';
  return '';
}

function resolvePortalPathForStaffRole(staffRole = '') {
  const r = normalizeStaffRole(staffRole);
  if (r === 'admin' || r === 'management') return '/management/dashboard';
  if (['hr', 'hr_executive', 'hr_manager'].includes(r)) return '/hr/dashboard';
  if (r === 'team_leader') return '/team-leader/dashboard';
  return '/employee/dashboard';
}

function resolveInviteBaseUrl(request, env = {}) {
  const reqOrigin = String(request.headers.get('Origin') || '').trim();
  const allowedRaw = String(env.ALLOWED_ORIGINS || '').trim();
  const allowedList = allowedRaw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (reqOrigin && (allowedList.includes(reqOrigin.replace(/\/+$/, '')) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqOrigin))) {
    return reqOrigin.replace(/\/+$/, '');
  }
  if (allowedList[0]) return allowedList[0];
  return PUBLIC_WEBSITE_DISPLAY.replace(/\/+$/, '');
}

/**
 * Resolves authoritative staff-invitation permissions from verified Firebase JWT + Firestore `staff_profiles`.
 * Never trusts roles or permissions sent from the browser.
 */
export async function resolveStaffInviteActor(caller, firestore) {
  const tokenRole = normalizeStaffRole(caller?.role || '');
  if (tokenRole === 'super_admin') {
    return {
      canInvite: true,
      isSuperAdmin: true,
      isAuthorizedHr: false,
      effectiveRole: 'super_admin',
      allowedRoles: SUPER_ADMIN_ASSIGNABLE_STAFF_ROLES,
      allowedDepartments: new Set(ALLOWED_DEPARTMENTS),
      allowedPermissions: ALL_STAFF_PERMISSION_KEYS,
    };
  }

  const staffProfile = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
  const status = String(staffProfile?.status || '').toUpperCase();
  const staffRole = normalizeStaffRole(staffProfile?.staffRole || '');
  const perms = Array.isArray(staffProfile?.permissions) ? staffProfile.permissions : [];

  const isActiveHrManager = status === 'ACTIVE' && staffRole === 'hr_manager';
  const isActiveHrWithInvitePerm =
    status === 'ACTIVE' &&
    ['hr', 'hr_executive', 'hr_manager'].includes(staffRole) &&
    perms.includes('staff.invite');

  if (isActiveHrManager || isActiveHrWithInvitePerm) {
    return {
      canInvite: true,
      isSuperAdmin: false,
      isAuthorizedHr: true,
      effectiveRole: staffRole,
      allowedRoles: HR_ASSIGNABLE_STAFF_ROLES,
      allowedDepartments: HR_PERMITTED_DEPARTMENTS,
      allowedPermissions: HR_PERMITTED_PERMISSIONS,
    };
  }

  return {
    canInvite: false,
    isSuperAdmin: false,
    isAuthorizedHr: false,
    effectiveRole: staffProfile ? staffRole || 'staff' : tokenRole || 'user',
    allowedRoles: new Set(),
    allowedDepartments: new Set(),
    allowedPermissions: new Set(),
  };
}

function sanitizeInvitationForAdmin(docData, now = new Date()) {
  if (!docData) return null;
  let status = INVITATION_STATUSES.includes(docData.status) ? docData.status : 'Pending';
  if (status === 'Pending' && docData.expiresAtIso && Date.parse(docData.expiresAtIso) <= now.getTime()) {
    status = 'Expired';
  }
  return {
    inviteId: docData.inviteId || docData.id,
    fullName: docData.fullName || '',
    email: docData.email || '',
    mobile: docData.mobile || '',
    department: docData.department || '',
    designation: docData.designation || '',
    staffRole: docData.staffRole || '',
    teamId: docData.teamId || '',
    teamName: docData.teamName || '',
    teamLeaderUid: docData.teamLeaderUid || '',
    teamLeaderName: docData.teamLeaderName || '',
    reportingManagerUid: docData.reportingManagerUid || '',
    reportingManagerName: docData.reportingManagerName || '',
    customRoleId: docData.customRoleId || '',
    permissions: Array.isArray(docData.permissions) ? docData.permissions : [],
    status,
    isExistingUser: Boolean(docData.isExistingUser),
    existingUserUid: docData.existingUserUid || '',
    invitedByUid: docData.invitedByUid || '',
    invitedByEmail: docData.invitedByEmail || '',
    invitedByRole: docData.invitedByRole || '',
    emailDelivered: Boolean(docData.emailDelivered),
    resendCount: Number(docData.resendCount || 0),
    createdAtIso: docData.createdAtIso || '',
    expiresAtIso: docData.expiresAtIso || '',
    acceptedAtIso: docData.acceptedAtIso || '',
    acceptedUid: docData.acceptedUid || '',
    revokedAtIso: docData.revokedAtIso || '',
    revokedByEmail: docData.revokedByEmail || '',
    updatedAtIso: docData.updatedAtIso || '',
  };
}

function sanitizeInvitationForPublicPreview(docData) {
  return {
    inviteId: docData.inviteId || docData.id,
    fullName: docData.fullName || '',
    email: docData.email || '',
    department: docData.department || '',
    designation: docData.designation || '',
    staffRole: docData.staffRole || '',
    teamName: docData.teamName || '',
    reportingManagerName: docData.reportingManagerName || 'Super Admin',
    expiresAtIso: docData.expiresAtIso || '',
    isExistingUser: Boolean(docData.isExistingUser),
  };
}

async function writeStaffInviteAuditLog(firestore, {
  action,
  actorUid,
  actorRole,
  actorEmail = '',
  inviteId = '',
  targetEmail = '',
  targetUid = '',
  summary = '',
  metadata = {},
  now = new Date(),
}) {
  const safeMeta = {};
  for (const [k, v] of Object.entries(metadata || {})) {
    if (/(token|hash|secret|password|otp|key)/i.test(k)) continue;
    safeMeta[k] = typeof v === 'string' ? v.slice(0, 200) : v;
  }
  const logId = `stfinv_log_${now.getTime().toString(36)}_${randomHex(4)}`;
  const record = {
    logId,
    action: sanitizeField(action, 80),
    actorUid: sanitizeField(actorUid, 128),
    actorRole: sanitizeField(actorRole, 48),
    actorEmail: sanitizeField(actorEmail, 160),
    inviteId: sanitizeField(inviteId, 80),
    targetEmail: sanitizeField(targetEmail, 160),
    targetUid: sanitizeField(targetUid, 128),
    summary: sanitizeField(summary, 360),
    metadata: safeMeta,
    createdAtIso: now.toISOString(),
  };
  await firestore.setDoc('staff_invitation_audit_logs', logId, record).catch(() => {});
  await firestore
    .setDoc('platform_activity_logs', logId, {
      action: record.action,
      actorUid: record.actorUid,
      actorEmail: record.actorEmail,
      targetCollection: 'staff_invitations',
      targetId: record.inviteId || record.targetUid,
      summary: record.summary,
      metadata: safeMeta,
      createdAtIso: now.toISOString(),
    })
    .catch(() => {});
  return logId;
}

// ============================================================================
// PUBLIC ROUTES (Token-Bound, Rate-Limited — NEVER Public Self-Registration)
// ============================================================================
export async function handleStaffInvitationPublicRoutes({
  method,
  pathname,
  request,
  env,
  deps,
  firestore,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (
    pathname !== '/api/staff-invitations/validate' &&
    pathname !== '/api/staff-invitations/otp/request' &&
    pathname !== '/api/staff-invitations/accept'
  ) {
    return null;
  }

  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowIso = now.toISOString();

  if (!firestore.configured && !deps.firestore) {
    return jsonResponse(
      { ok: false, status: 'SERVICE_NOT_CONFIGURED', message: 'Staff invitation service is not configured.' },
      503,
      request,
      env
    );
  }

  let body;
  try {
    body = await parseBoundedJsonBody(request);
  } catch (err) {
    return jsonResponse(
      { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
      err?.httpStatus || 400,
      request,
      env
    );
  }

  const clientIp = getClientIp(request);
  const ipLimit = await checkEmailRateLimit({
    firestore,
    scopeKey: `staff_invite_pub_ip:${clientIp}`,
    maxRequests: 25,
    windowSeconds: 900,
    now,
  });
  if (!ipLimit.allowed) {
    return jsonResponse(
      {
        ok: false,
        status: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        message: 'Too many requests. Please wait a few minutes and try again.',
      },
      429,
      request,
      env
    );
  }

  const rawToken = String(body?.token || '').trim();
  if (!rawToken || rawToken.length < 32 || rawToken.length > 256) {
    return jsonResponse(
      { ok: false, valid: false, status: 'INVITATION_INVALID', message: 'Invalid or missing staff invitation token.' },
      400,
      request,
      env
    );
  }

  let tokenHash;
  try {
    tokenHash = await hashInvitationToken(rawToken, env);
  } catch (err) {
    return jsonResponse(
      { ok: false, valid: false, status: err?.code || 'SERVICE_NOT_CONFIGURED', message: err?.message },
      err?.httpStatus || 503,
      request,
      env
    );
  }
  const matches = await firestore
    .queryCollection('staff_invitations', {
      filters: [{ field: 'tokenHash', op: 'EQUAL', value: tokenHash }],
      limit: 2,
    })
    .catch(() => []);
  const invite = matches[0] || null;

  if (!invite) {
    return jsonResponse(
      {
        ok: false,
        valid: false,
        status: 'INVITATION_INVALID',
        message: 'This staff invitation link is invalid, has already been used, or was superseded by a newer link.',
      },
      404,
      request,
      env
    );
  }

  if (invite.status === 'Revoked') {
    return jsonResponse(
      { ok: false, valid: false, status: 'INVITATION_REVOKED', message: 'This staff invitation has been revoked by administration.' },
      410,
      request,
      env
    );
  }

  if (invite.status === 'Accepted') {
    return jsonResponse(
      { ok: false, valid: false, status: 'INVITATION_ALREADY_USED', message: 'This staff invitation has already been accepted and cannot be reused.' },
      409,
      request,
      env
    );
  }

  if (invite.status === 'Expired' || (invite.expiresAtIso && Date.parse(invite.expiresAtIso) <= now.getTime())) {
    if (invite.status !== 'Expired') {
      await firestore
        .patchDoc('staff_invitations', invite.inviteId || invite.id, {
          status: 'Expired',
          updatedAtIso: nowIso,
        })
        .catch(() => {});
    }
    return jsonResponse(
      { ok: false, valid: false, status: 'INVITATION_EXPIRED', message: 'This staff invitation has expired. Please ask HR or Super Admin to resend a new invitation.' },
      410,
      request,
      env
    );
  }

  // Explicit single-use concurrency guard (blocks concurrent 'Accepting' state)
  if (invite.status !== 'Pending') {
    return jsonResponse(
      { ok: false, valid: false, status: 'INVITATION_IN_PROGRESS_OR_USED', message: 'This staff invitation is already being processed or has been used.' },
      409,
      request,
      env
    );
  }

  const emailProviderCfg = getEmailProviderConfig(env);
  const allowStagingNoEmail =
    !isProductionEnv(env) ||
    String(env.ALLOW_MANUAL_STAFF_INVITE_LINK || '').trim().toLowerCase() === 'true';

  // --------------------------------------------------------------------------
  // 1. POST /api/staff-invitations/validate — Inspect Invitation Metadata Safely
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/staff-invitations/validate') {
    return jsonResponse(
      {
        ok: true,
        valid: true,
        otpRequired: Boolean(emailProviderCfg.configured),
        invitation: sanitizeInvitationForPublicPreview(invite),
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 2. POST /api/staff-invitations/otp/request — Send 6-Digit Email Verification OTP
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/staff-invitations/otp/request') {
    const submittedEmail = String(body?.email || invite.email || '').trim().toLowerCase();
    if (submittedEmail !== String(invite.email || '').toLowerCase()) {
      return jsonResponse(
        {
          ok: false,
          status: 'INVITATION_EMAIL_MISMATCH',
          message: 'This invitation is strictly bound to the invited email address and cannot be transferred.',
        },
        403,
        request,
        env
      );
    }

    if (invite.otpLastSentAtIso) {
      const elapsed = Math.floor((now.getTime() - Date.parse(invite.otpLastSentAtIso)) / 1000);
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 60) {
        return jsonResponse(
          {
            ok: false,
            status: 'OTP_COOLDOWN_ACTIVE',
            retryAfterSeconds: 60 - elapsed,
            message: `Please wait ${60 - elapsed} seconds before requesting another verification code.`,
          },
          429,
          request,
          env
        );
      }
    }

    const otpCode = typeof deps.generateOtp === 'function' ? deps.generateOtp() : generateSecureOtpCode();
    const otpSalt = randomHex(16);
    const otpHash = await hashCareerOtp({
      otpCode,
      salt: otpSalt,
      email: invite.email,
      jobId: invite.inviteId || invite.id,
      purpose: 'staff_invitation',
      pepper: getInvitePepper(env),
    });
    const otpExpiresAtIso = new Date(now.getTime() + DEFAULT_STAFF_OTP_TTL_SECONDS * 1000).toISOString();

    const emailRes = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'staff_invitation_otp',
      to: invite.email,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        fullName: invite.fullName || 'Team Member',
        otpCode,
        expiresMinutes: String(Math.round(DEFAULT_STAFF_OTP_TTL_SECONDS / 60)),
      },
      idempotencyKey: `stfinv_otp:${invite.inviteId || invite.id}:${now.getTime()}`,
      workflowRef: invite.inviteId || invite.id,
      actorUid: 'staff_invite_public',
      actorRole: 'public',
    });

    if (!emailRes.delivered) {
      return jsonResponse(
        {
          ok: false,
          delivered: false,
          status: emailRes.status || 'EMAIL_DELIVERY_FAILED',
          message:
            emailRes.status === 'EMAIL_PROVIDER_NOT_CONFIGURED'
              ? 'Email OTP gateway is awaiting server activation.'
              : emailRes.message || 'Unable to send verification code.',
        },
        emailRes.httpStatus || 503,
        request,
        env
      );
    }

    await firestore.patchDoc('staff_invitations', invite.inviteId || invite.id, {
      otpHash,
      otpSalt,
      otpAttempts: 0,
      otpExpiresAtIso,
      otpLastSentAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    return jsonResponse(
      {
        ok: true,
        delivered: true,
        cooldownSeconds: 60,
        expiresInSeconds: DEFAULT_STAFF_OTP_TTL_SECONDS,
        message: 'A 6-digit verification code has been sent to your invited email address.',
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 3. POST /api/staff-invitations/accept — Verify Email, Set Password & Activate Staff
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/staff-invitations/accept') {
    const inviteId = invite.inviteId || invite.id;
    const invitedEmail = String(invite.email || '').trim().toLowerCase();
    const submittedEmail = String(body?.email || '').trim().toLowerCase();

    // Strict email binding — cannot transfer invitation to another email
    if (!submittedEmail || submittedEmail !== invitedEmail) {
      return jsonResponse(
        {
          ok: false,
          status: 'INVITATION_EMAIL_MISMATCH',
          message: 'This invitation can only be accepted using the exact invited email address.',
        },
        403,
        request,
        env
      );
    }

    if (!body?.acceptTerms) {
      return jsonResponse(
        {
          ok: false,
          status: 'TERMS_REQUIRED',
          message: 'You must accept FutureZar Staff Terms, Privacy Policy & Confidentiality Guidelines to activate your account.',
        },
        400,
        request,
        env
      );
    }

    // Fail closed in production if email OTP provider is not configured (never silently bypass OTP!)
    if (!emailProviderCfg.configured && !allowStagingNoEmail) {
      return jsonResponse(
        {
          ok: false,
          status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message: 'Email verification service must be configured before accepting staff invitations in production.',
        },
        503,
        request,
        env
      );
    }

    // Verify invited email via OTP whenever email provider is configured or an OTP was issued
    let emailOtpVerified = false;
    const mustVerifyOtp = Boolean(emailProviderCfg.configured) || Boolean(invite.otpHash);
    if (mustVerifyOtp) {
      const otpCode = String(body?.otpCode || '').trim();
      if (!/^\d{6}$/.test(otpCode)) {
        return jsonResponse(
          {
            ok: false,
            status: 'OTP_VERIFICATION_REQUIRED',
            message: 'Please enter the 6-digit verification code sent to your invited email address.',
          },
          400,
          request,
          env
        );
      }
      if (!invite.otpHash || !invite.otpSalt) {
        return jsonResponse(
          { ok: false, status: 'OTP_NOT_REQUESTED', message: 'Please request an email verification code first.' },
          400,
          request,
          env
        );
      }
      if (invite.otpExpiresAtIso && Date.parse(invite.otpExpiresAtIso) <= now.getTime()) {
        return jsonResponse(
          { ok: false, status: 'OTP_EXPIRED', message: 'Verification code expired. Please request a new code.' },
          410,
          request,
          env
        );
      }
      const attempts = Number(invite.otpAttempts || 0);
      if (attempts >= DEFAULT_STAFF_OTP_MAX_ATTEMPTS) {
        return jsonResponse(
          { ok: false, status: 'OTP_MAX_ATTEMPTS', message: 'Maximum OTP attempts reached. Request a new code.' },
          429,
          request,
          env
        );
      }
      const expectedOtpHash = await hashCareerOtp({
        otpCode,
        salt: invite.otpSalt,
        email: invitedEmail,
        jobId: inviteId,
        purpose: 'staff_invitation',
        pepper: getInvitePepper(env),
      });
      if (!constantTimeEqual(expectedOtpHash, invite.otpHash)) {
        await firestore
          .patchDoc('staff_invitations', inviteId, {
            otpAttempts: attempts + 1,
            updatedAtIso: nowIso,
          })
          .catch(() => {});
        return jsonResponse(
          {
            ok: false,
            status: 'OTP_INVALID',
            remainingAttempts: Math.max(0, DEFAULT_STAFF_OTP_MAX_ATTEMPTS - (attempts + 1)),
            message: 'Incorrect email verification code. Please check your inbox and try again.',
          },
          400,
          request,
          env
        );
      }
      emailOtpVerified = true;
    }

    // Look up whether this invited email ALREADY has a Firebase Auth UID (never create duplicates!)
    const lookupFn = deps.lookupFirebaseUserByEmail || lookupFirebaseUserByEmail;
    const createUserFn = deps.createFirebaseAuthUser || createFirebaseAuthUser;

    let existingAuthUser = { exists: false };
    try {
      existingAuthUser = await lookupFn({ env, email: invitedEmail, fetchImpl: deps.fetchImpl || fetch });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          status: err?.code || 'AUTH_LOOKUP_FAILED',
          message: err?.message || 'Unable to verify existing account status.',
        },
        err?.httpStatus || 502,
        request,
        env
      );
    }

    let finalUid = '';
    let existingAccountReused = false;

    if (existingAuthUser.exists && existingAuthUser.uid) {
      // Reuse existing Firebase UID — do NOT create duplicate Firebase Auth account!
      finalUid = existingAuthUser.uid;
      existingAccountReused = true;
    } else {
      // Brand new staff account — strictly validate strong 5-rule password
      const password = String(body?.password || '');
      const confirmPassword = String(body?.confirmPassword || '');
      const pwErr = validateStrongStaffPassword(password);
      if (pwErr) {
        return jsonResponse({ ok: false, status: 'WEAK_PASSWORD', message: pwErr }, 400, request, env);
      }
      if (confirmPassword && password !== confirmPassword) {
        return jsonResponse(
          { ok: false, status: 'PASSWORD_MISMATCH', message: 'Passwords do not match.' },
          400,
          request,
          env
        );
      }

      // Atomically claim the invitation BEFORE creating the Auth user so concurrent double-clicks fail cleanly
      try {
        await firestore.patchDoc(
          'staff_invitations',
          inviteId,
          {
            status: 'Accepting',
            updatedAtIso: nowIso,
          },
          invite._updateTime ? { updateTime: invite._updateTime } : undefined
        );
      } catch (err) {
        if (err?.status === 409) {
          return jsonResponse(
            { ok: false, status: 'INVITATION_ALREADY_USED', message: 'This invitation is already being processed or has been accepted.' },
            409,
            request,
            env
          );
        }
        throw err;
      }

      try {
        const created = await createUserFn({
          env,
          email: invitedEmail,
          password,
          displayName: invite.fullName || '',
          emailVerified: emailOtpVerified,
          fetchImpl: deps.fetchImpl || fetch,
        });
        finalUid = created.uid;
      } catch (err) {
        // Roll back claim if Auth user creation failed
        await firestore
          .patchDoc('staff_invitations', inviteId, { status: 'Pending', updatedAtIso: nowIso })
          .catch(() => {});
        return jsonResponse(
          {
            ok: false,
            status: err?.code || 'AUTH_CREATE_FAILED',
            message: err?.message || 'Unable to create staff authentication account.',
          },
          err?.httpStatus || 502,
          request,
          env
        );
      }
    }

    // For existing-user path, atomically claim/mark accepted using `_updateTime` precondition
    if (existingAccountReused) {
      try {
        await firestore.patchDoc(
          'staff_invitations',
          inviteId,
          {
            status: 'Accepted',
            tokenHash: '',
            otpHash: '',
            otpSalt: '',
            acceptedAtIso: nowIso,
            acceptedUid: finalUid,
            existingAccountReused: true,
            termsAcceptedAtIso: nowIso,
            updatedAtIso: nowIso,
          },
          invite._updateTime ? { updateTime: invite._updateTime } : undefined
        );
      } catch (err) {
        if (err?.status === 409) {
          return jsonResponse(
            { ok: false, status: 'INVITATION_ALREADY_USED', message: 'This invitation has already been accepted.' },
            409,
            request,
            env
          );
        }
        throw err;
      }
    } else {
      await firestore.patchDoc('staff_invitations', inviteId, {
        status: 'Accepted',
        tokenHash: '',
        otpHash: '',
        otpSalt: '',
        acceptedAtIso: nowIso,
        acceptedUid: finalUid,
        existingAccountReused: false,
        termsAcceptedAtIso: nowIso,
        updatedAtIso: nowIso,
      });
    }

    // Authoritatively provision `staff_profiles/{finalUid}` using ONLY server-stored invitation fields
    // (NEVER trusting any role or permission from the client request!)
    const serverRole = normalizeStaffRole(invite.staffRole || 'employee');
    const safeRole = SUPER_ADMIN_ASSIGNABLE_STAFF_ROLES.has(serverRole) ? serverRole : 'employee';
    const safePermissions = Array.isArray(invite.permissions)
      ? invite.permissions.filter((p) => ALL_STAFF_PERMISSION_KEYS.has(p))
      : [];

    await firestore.setDoc('staff_profiles', finalUid, {
      uid: finalUid,
      email: invitedEmail,
      fullName: invite.fullName || '',
      mobile: invite.mobile || '',
      staffRole: safeRole,
      designation: invite.designation || 'Operations Executive',
      department: invite.department || 'Operations',
      teamId: invite.teamId || null,
      teamName: invite.teamName || null,
      teamLeaderUid: invite.teamLeaderUid || null,
      teamLeaderName: invite.teamLeaderName || null,
      reportingManagerUid: invite.reportingManagerUid || null,
      reportingManagerName: invite.reportingManagerName || null,
      customRoleId: invite.customRoleId || null,
      permissions: safePermissions,
      status: 'ACTIVE',
      inviteId,
      invitedByUid: invite.invitedByUid || '',
      invitedByEmail: invite.invitedByEmail || '',
      termsAcceptedAtIso: nowIso,
      acceptedAtIso: nowIso,
      createdBy: invite.invitedByUid || '',
      updatedBy: invite.invitedByUid || '',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    // Preserve existing `users/{finalUid}` record if present; create/merge cleanly without overwriting sensitive flags
    const existingUserDoc = await firestore.getDoc('users', finalUid).catch(() => null);
    await firestore.patchDoc('users', finalUid, {
      uid: finalUid,
      email: invitedEmail,
      displayName: existingUserDoc?.displayName || invite.fullName || '',
      mobile: existingUserDoc?.mobile || invite.mobile || '',
      status: 'ACTIVE',
      staffInviteId: inviteId,
      staffActivatedAtIso: nowIso,
      updatedAtIso: nowIso,
      ...(existingUserDoc ? {} : { createdAtIso: nowIso }),
    });

    await writeStaffInviteAuditLog(firestore, {
      action: 'STAFF_INVITATION_ACCEPTED',
      actorUid: finalUid,
      actorRole: safeRole,
      actorEmail: invitedEmail,
      inviteId,
      targetEmail: invitedEmail,
      targetUid: finalUid,
      summary: `Staff invitation ${inviteId} accepted by ${invitedEmail} (role=${safeRole}, existingUidReused=${existingAccountReused}).`,
      metadata: {
        staffRole: safeRole,
        department: invite.department || '',
        existingAccountReused,
        emailOtpVerified,
      },
      now,
    });

    const portalBase = resolveInviteBaseUrl(request, env);
    await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'staff_invitation_accepted',
      to: invitedEmail,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        fullName: invite.fullName || 'Team Member',
        designation: invite.designation || safeRole,
        department: invite.department || 'Operations',
        portalUrl: `${portalBase}/login`,
      },
      idempotencyKey: `stfinv_acc:${inviteId}`,
      workflowRef: inviteId,
      actorUid: finalUid,
      actorRole: safeRole,
    }).catch(() => {});

    return jsonResponse(
      {
        ok: true,
        uid: finalUid,
        email: invitedEmail,
        staffRole: safeRole,
        designation: invite.designation || '',
        department: invite.department || '',
        portalPath: resolvePortalPathForStaffRole(safeRole),
        existingAccountReused,
        emailVerified: emailOtpVerified,
        message: existingAccountReused
          ? 'Your existing FutureZar account has been activated with your new staff access. Please sign in to continue.'
          : 'Your staff account has been created and activated! Sign in with your email and new password to access your workspace.',
      },
      200,
      request,
      env
    );
  }

  return null;
}

// ============================================================================
// AUTHENTICATED ADMIN & AUTHORIZED HR ROUTES (`/api/staff-invitations*`)
// ============================================================================
export async function handleStaffInvitationAdminRoutes({
  method,
  pathname,
  request,
  env,
  deps,
  caller,
  firestore,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/staff-invitations')) {
    return null;
  }

  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowIso = now.toISOString();
  const actor = await resolveStaffInviteActor(caller, firestore);

  if (!actor.canInvite) {
    return jsonResponse(
      {
        ok: false,
        status: 'FORBIDDEN',
        message: 'Only Super Admin or authorized HR staff can manage staff invitations.',
      },
      403,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 1. GET /api/staff-invitations — List Invitations + Actor Capabilities
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/staff-invitations') {
    const docs = await firestore
      .queryCollection('staff_invitations', { limit: 300 })
      .catch(() => []);

    const scoped = actor.isSuperAdmin
      ? docs
      : docs.filter((d) => canActorManageInvitation(actor, d, caller.uid));

    // Lazily persist Expired status on stale Pending records
    const items = [];
    for (const d of scoped) {
      const sanitized = sanitizeInvitationForAdmin(d, now);
      if (d.status === 'Pending' && sanitized.status === 'Expired') {
        await firestore
          .patchDoc('staff_invitations', d.inviteId || d.id, {
            status: 'Expired',
            updatedAtIso: nowIso,
          })
          .catch(() => {});
      }
      items.push(sanitized);
    }

    items.sort((a, b) => String(b.createdAtIso).localeCompare(String(a.createdAtIso)));

    return jsonResponse(
      {
        ok: true,
        actorCapabilities: {
          isSuperAdmin: actor.isSuperAdmin,
          isAuthorizedHr: actor.isAuthorizedHr,
          effectiveRole: actor.effectiveRole,
          allowedRoles: Array.from(actor.allowedRoles),
          allowedDepartments: Array.from(actor.allowedDepartments),
          allowedPermissions: Array.from(actor.allowedPermissions),
        },
        invitations: items,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 2. POST /api/staff-invitations — Create & Send New Staff Invitation
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/staff-invitations') {
    let body;
    try {
      body = await parseBoundedJsonBody(request);
    } catch (err) {
      return jsonResponse(
        { ok: false, status: err?.code || 'INVALID_REQUEST', message: err?.message },
        err?.httpStatus || 400,
        request,
        env
      );
    }

    const fullName = sanitizeField(body.fullName, 120);
    const emailCheck = validateRecipientEmail(body.email);
    const mobile = sanitizeField(body.mobile || '', 32);
    const department = sanitizeField(body.department, 80);
    const designation = sanitizeField(body.designation, 80);
    const staffRole = normalizeStaffRole(body.staffRole || '');
    const teamId = sanitizeField(body.teamId || '', 80);
    const teamName = sanitizeField(body.teamName || '', 120);
    const teamLeaderUid = sanitizeField(body.teamLeaderUid || '', 128);
    const teamLeaderName = sanitizeField(body.teamLeaderName || '', 120);
    const reportingManagerUid = sanitizeField(body.reportingManagerUid || teamLeaderUid || '', 128);
    const reportingManagerName = sanitizeField(body.reportingManagerName || teamLeaderName || '', 120);
    const customRoleId = sanitizeField(body.customRoleId || '', 80);
    const requestedPerms = Array.isArray(body.permissions)
      ? Array.from(new Set(body.permissions.map((p) => String(p || '').trim()).filter(Boolean)))
      : [];

    if (!fullName || fullName.length < 2) {
      return jsonResponse({ ok: false, status: 'VALIDATION_ERROR', message: 'Full Name is required.' }, 400, request, env);
    }
    if (!emailCheck.valid) {
      return jsonResponse({ ok: false, status: 'INVALID_EMAIL', message: emailCheck.error || 'Enter a valid email address.' }, 400, request, env);
    }
    if (!mobile || mobile.replace(/\D/g, '').length < 7) {
      return jsonResponse({ ok: false, status: 'VALIDATION_ERROR', message: 'A valid mobile number is required.' }, 400, request, env);
    }
    if (!department || !ALLOWED_DEPARTMENTS.includes(department)) {
      return jsonResponse({ ok: false, status: 'VALIDATION_ERROR', message: 'Select a valid department.' }, 400, request, env);
    }
    if (!designation) {
      return jsonResponse({ ok: false, status: 'VALIDATION_ERROR', message: 'Designation is required.' }, 400, request, env);
    }

    // Strict Privilege Escalation Enforcement (NEVER trust browser-supplied roles/permissions)
    if (staffRole === 'super_admin') {
      return jsonResponse(
        {
          ok: false,
          status: 'PRIVILEGE_ESCALATION_BLOCKED',
          message: 'Super Admin access cannot be granted through staff invitations.',
        },
        403,
        request,
        env
      );
    }

    if (!actor.allowedRoles.has(staffRole)) {
      return jsonResponse(
        {
          ok: false,
          status: 'PRIVILEGE_ESCALATION_BLOCKED',
          message: actor.isAuthorizedHr
            ? `HR cannot invite or assign the "${staffRole}" role.`
            : `Invalid staff role "${staffRole}".`,
        },
        403,
        request,
        env
      );
    }

    if (!actor.allowedDepartments.has(department)) {
      return jsonResponse(
        {
          ok: false,
          status: 'DEPARTMENT_NOT_PERMITTED',
          message: `You are not authorized to invite staff into the "${department}" department.`,
        },
        403,
        request,
        env
      );
    }

    const forbiddenPerms = requestedPerms.filter((p) => !actor.allowedPermissions.has(p));
    if (forbiddenPerms.length > 0) {
      return jsonResponse(
        {
          ok: false,
          status: 'PRIVILEGE_ESCALATION_BLOCKED',
          forbiddenPermissions: forbiddenPerms,
          message: `You are not authorized to grant restricted permission(s): ${forbiddenPerms.join(', ')}.`,
        },
        403,
        request,
        env
      );
    }

    // Duplicate Check 1: Active staff profile with this email already exists?
    const existingStaffDocs = await firestore
      .queryCollection('staff_profiles', {
        filters: [{ field: 'email', op: 'EQUAL', value: emailCheck.email }],
        limit: 2,
      })
      .catch(() => []);
    if (existingStaffDocs.some((s) => s.status === 'ACTIVE')) {
      return jsonResponse(
        {
          ok: false,
          status: 'STAFF_ALREADY_ACTIVE',
          message: `${emailCheck.email} already has an active staff account. Edit their access from Active Staff instead.`,
        },
        409,
        request,
        env
      );
    }

    // Duplicate Check 2: Pending non-expired invitation for this email already exists?
    const existingInvites = await firestore
      .queryCollection('staff_invitations', {
        filters: [{ field: 'email', op: 'EQUAL', value: emailCheck.email }],
        limit: 10,
      })
      .catch(() => []);
    const activePending = existingInvites.find(
      (i) => i.status === 'Pending' && (!i.expiresAtIso || Date.parse(i.expiresAtIso) > now.getTime())
    );
    if (activePending) {
      return jsonResponse(
        {
          ok: false,
          status: 'DUPLICATE_PENDING_INVITATION',
          existingInviteId: activePending.inviteId || activePending.id,
          message: `A pending invitation already exists for ${emailCheck.email}. Use Resend or Revoke on the existing invitation.`,
        },
        409,
        request,
        env
      );
    }

    // Check if this email already has an existing registered FutureZar user account (reuse UID on accept!)
    const existingUsers = await firestore
      .queryCollection('users', {
        filters: [{ field: 'email', op: 'EQUAL', value: emailCheck.email }],
        limit: 1,
      })
      .catch(() => []);
    let existingUserUid = existingUsers[0]?.uid || existingUsers[0]?.id || '';
    if (!existingUserUid && (deps.lookupFirebaseUserByEmail || getFirebaseLookupAvailable(env))) {
      const lookupFn = deps.lookupFirebaseUserByEmail || lookupFirebaseUserByEmail;
      const authLookup = await lookupFn({ env, email: emailCheck.email, fetchImpl: deps.fetchImpl || fetch }).catch(() => ({ exists: false }));
      if (authLookup?.exists && authLookup.uid) {
        existingUserUid = authLookup.uid;
      }
    }

    const ttlHours = Math.max(
      1,
      Math.min(
        168,
        Math.round(Number(body.expiresInHours || env.STAFF_INVITE_TTL_HOURS || DEFAULT_STAFF_INVITE_TTL_HOURS)) ||
          DEFAULT_STAFF_INVITE_TTL_HOURS
      )
    );
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);
    const expiresAtIso = expiresAt.toISOString();
    const expiresAtLabel = `${expiresAt.toUTCString()} (${ttlHours}h validity)`;

    // Fail closed in production when pepper or email gateway is missing (unless explicit staging flag is enabled)
    let pepperCheckOk = true;
    try {
      getInvitePepper(env);
    } catch (err) {
      pepperCheckOk = false;
      return jsonResponse(
        { ok: false, status: err?.code || 'INVITE_PEPPER_NOT_CONFIGURED', message: err?.message },
        err?.httpStatus || 503,
        request,
        env
      );
    }
    if (!pepperCheckOk) return null;

    const emailProviderCheck = getEmailProviderConfig(env);
    const allowManualStaging =
      !isProductionEnv(env) ||
      String(env.ALLOW_MANUAL_STAFF_INVITE_LINK || '').trim().toLowerCase() === 'true';
    if (!emailProviderCheck.configured && !allowManualStaging) {
      return jsonResponse(
        {
          ok: false,
          status: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message: 'Configure EMAIL_PROVIDER and EMAIL_API_KEY on Cloudflare Worker before sending staff invitations in production.',
        },
        503,
        request,
        env
      );
    }

    const inviteId = `stfinv_${now.getTime().toString(36)}_${randomHex(5)}`;
    const rawToken = randomHex(32); // 256-bit cryptographically secure single-use token
    const tokenHash = await hashInvitationToken(rawToken, env);
    const baseUrl = resolveInviteBaseUrl(request, env);
    const inviteUrl = `${baseUrl}/staff-invite?token=${encodeURIComponent(rawToken)}`;

    // Dispatch branded AI HTML invitation email strictly to the invited email
    const emailRes = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'staff_invitation',
      to: emailCheck.email,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        fullName,
        designation,
        department,
        invitedByName: caller.name || caller.email || 'FutureZar Administration',
        inviteUrl,
        expiresAtLabel,
      },
      idempotencyKey: `stfinv_send:${inviteId}:0`,
      workflowRef: inviteId,
      actorUid: caller.uid,
      actorRole: actor.effectiveRole,
    });

    const record = {
      inviteId,
      fullName,
      email: emailCheck.email,
      mobile,
      department,
      designation,
      staffRole,
      teamId,
      teamName,
      teamLeaderUid,
      teamLeaderName,
      reportingManagerUid,
      reportingManagerName,
      customRoleId,
      permissions: requestedPerms,
      status: 'Pending',
      tokenHash,
      isExistingUser: Boolean(existingUserUid),
      existingUserUid,
      invitedByUid: caller.uid,
      invitedByEmail: caller.email || '',
      invitedByRole: actor.effectiveRole,
      emailDelivered: Boolean(emailRes.delivered),
      resendCount: 0,
      createdAtIso: nowIso,
      expiresAtIso,
      acceptedAtIso: '',
      acceptedUid: '',
      revokedAtIso: '',
      revokedByUid: '',
      revokedByEmail: '',
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('staff_invitations', inviteId, record, { exists: false });

    await writeStaffInviteAuditLog(firestore, {
      action: 'STAFF_INVITATION_CREATED',
      actorUid: caller.uid,
      actorRole: actor.effectiveRole,
      actorEmail: caller.email || '',
      inviteId,
      targetEmail: emailCheck.email,
      summary: `${actor.effectiveRole} invited ${fullName} (${emailCheck.email}) as ${designation} (${staffRole}, ${department}).`,
      metadata: {
        staffRole,
        department,
        designation,
        permissionsCount: requestedPerms.length,
        emailDelivered: Boolean(emailRes.delivered),
        isExistingUser: Boolean(existingUserUid),
      },
      now,
    });

    const exposeManual = canExposeManualInviteLink(actor, env, emailRes);
    return jsonResponse(
      {
        ok: true,
        inviteId,
        emailDelivered: Boolean(emailRes.delivered),
        emailStatus: emailRes.status || (emailRes.delivered ? 'SENT' : 'PENDING_EMAIL_CONFIG'),
        invitation: sanitizeInvitationForAdmin(record, now),
        ...(exposeManual ? { manualInviteUrl: inviteUrl } : {}),
        message: emailRes.delivered
          ? `Staff invitation sent to ${emailCheck.email}.`
          : exposeManual
            ? `Invitation created (Pending). Staging email gateway awaiting activation — share the one-time link securely with ${emailCheck.email}.`
            : `Invitation created (Pending), but email delivery failed (${emailRes.status || 'PROVIDER_ERROR'}). Please check Email Gateway status and retry.`,
      },
      201,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 3. POST /api/staff-invitations/:inviteId/resend — Rotate Token & Resend
  // --------------------------------------------------------------------------
  const resendMatch = pathname.match(/^\/api\/staff-invitations\/([^/]+)\/resend$/);
  if (method === 'POST' && resendMatch) {
    const inviteId = decodeURIComponent(resendMatch[1]);
    const existing = await firestore.getDoc('staff_invitations', inviteId).catch(() => null);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Invitation not found.' }, 404, request, env);
    }
    if (!canActorManageInvitation(actor, existing, caller.uid)) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Not authorized to resend this invitation.' },
        403,
        request,
        env
      );
    }
    if (existing.status === 'Accepted' || existing.status === 'Revoked') {
      return jsonResponse(
        { ok: false, status: 'INVALID_STATUS', message: `Cannot resend an invitation with status "${existing.status}".` },
        409,
        request,
        env
      );
    }

    const ttlHours = Math.max(
      1,
      Math.min(168, Math.round(Number(env.STAFF_INVITE_TTL_HOURS || DEFAULT_STAFF_INVITE_TTL_HOURS)) || DEFAULT_STAFF_INVITE_TTL_HOURS)
    );
    const nextExpires = new Date(now.getTime() + ttlHours * 3600 * 1000);
    const nextExpiresIso = nextExpires.toISOString();
    const nextResendCount = Number(existing.resendCount || 0) + 1;
    const rawToken = randomHex(32);
    const nextTokenHash = await hashInvitationToken(rawToken, env);
    const baseUrl = resolveInviteBaseUrl(request, env);
    const inviteUrl = `${baseUrl}/staff-invite?token=${encodeURIComponent(rawToken)}`;

    const emailRes = await dispatchTransactionalEmail({
      env,
      firestore,
      fetchImpl: deps.fetchImpl || fetch,
      sleepImpl: deps.sleepImpl,
      now,
      templateKey: 'staff_invitation',
      to: existing.email,
      language: 'en',
      senderAlias: 'no-reply',
      variables: {
        fullName: existing.fullName || 'Team Member',
        designation: existing.designation || existing.staffRole,
        department: existing.department || 'Operations',
        invitedByName: caller.name || caller.email || 'FutureZar Administration',
        inviteUrl,
        expiresAtLabel: `${nextExpires.toUTCString()} (${ttlHours}h validity)`,
      },
      idempotencyKey: `stfinv_send:${inviteId}:${nextResendCount}`,
      workflowRef: inviteId,
      actorUid: caller.uid,
      actorRole: actor.effectiveRole,
    });

    const updated = {
      ...existing,
      status: 'Pending',
      tokenHash: nextTokenHash,
      otpHash: '',
      otpSalt: '',
      expiresAtIso: nextExpiresIso,
      resendCount: nextResendCount,
      emailDelivered: Boolean(emailRes.delivered),
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('staff_invitations', inviteId, updated);

    await writeStaffInviteAuditLog(firestore, {
      action: 'STAFF_INVITATION_RESENT',
      actorUid: caller.uid,
      actorRole: actor.effectiveRole,
      actorEmail: caller.email || '',
      inviteId,
      targetEmail: existing.email,
      summary: `${actor.effectiveRole} rotated token and resent invitation ${inviteId} to ${existing.email} (resend #${nextResendCount}).`,
      metadata: { resendCount: nextResendCount, emailDelivered: Boolean(emailRes.delivered) },
      now,
    });

    const exposeManualResend = canExposeManualInviteLink(actor, env, emailRes);
    return jsonResponse(
      {
        ok: true,
        inviteId,
        emailDelivered: Boolean(emailRes.delivered),
        invitation: sanitizeInvitationForAdmin(updated, now),
        ...(exposeManualResend ? { manualInviteUrl: inviteUrl } : {}),
        message: emailRes.delivered
          ? `A fresh invitation link has been sent to ${existing.email} (previous link invalidated).`
          : exposeManualResend
            ? `Invitation token rotated & extended (previous link invalidated). Automated email is awaiting activation.`
            : `Invitation token rotated, but email delivery failed (${emailRes.status || 'PROVIDER_ERROR'}).`,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 4. POST /api/staff-invitations/:inviteId/revoke — Permanently Revoke Token
  // --------------------------------------------------------------------------
  const revokeMatch = pathname.match(/^\/api\/staff-invitations\/([^/]+)\/revoke$/);
  if (method === 'POST' && revokeMatch) {
    const inviteId = decodeURIComponent(revokeMatch[1]);
    const existing = await firestore.getDoc('staff_invitations', inviteId).catch(() => null);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Invitation not found.' }, 404, request, env);
    }
    if (!canActorManageInvitation(actor, existing, caller.uid)) {
      return jsonResponse(
        { ok: false, status: 'FORBIDDEN', message: 'Not authorized to revoke this invitation.' },
        403,
        request,
        env
      );
    }
    if (existing.status === 'Accepted') {
      return jsonResponse(
        { ok: false, status: 'ALREADY_ACCEPTED', message: 'Cannot revoke an invitation that has already been accepted.' },
        409,
        request,
        env
      );
    }
    if (existing.status === 'Revoked') {
      return jsonResponse(
        { ok: true, inviteId, invitation: sanitizeInvitationForAdmin(existing, now), message: 'Invitation is already revoked.' },
        200,
        request,
        env
      );
    }

    const updated = {
      ...existing,
      status: 'Revoked',
      otpHash: '',
      otpSalt: '',
      revokedAtIso: nowIso,
      revokedByUid: caller.uid,
      revokedByEmail: caller.email || '',
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('staff_invitations', inviteId, updated);

    await writeStaffInviteAuditLog(firestore, {
      action: 'STAFF_INVITATION_REVOKED',
      actorUid: caller.uid,
      actorRole: actor.effectiveRole,
      actorEmail: caller.email || '',
      inviteId,
      targetEmail: existing.email,
      summary: `${actor.effectiveRole} revoked staff invitation ${inviteId} for ${existing.email}.`,
      now,
    });

    return jsonResponse(
      {
        ok: true,
        inviteId,
        invitation: sanitizeInvitationForAdmin(updated, now),
        message: `Invitation for ${existing.email} has been revoked and can no longer be accepted.`,
      },
      200,
      request,
      env
    );
  }

  return null;
}

function getFirebaseLookupAvailable(env = {}) {
  return Boolean(
    String(env.FIREBASE_SERVICE_ACCOUNT || '').trim() ||
      (String(env.FIREBASE_CLIENT_EMAIL || '').trim() && String(env.FIREBASE_PRIVATE_KEY || '').trim())
  );
}
