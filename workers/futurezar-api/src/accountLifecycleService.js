/**
 * FutureZar — Server-Authoritative Account Lifecycle & Data Control Engine
 *
 * Security & Governance Invariants:
 * 1. Strictly restricted to verified `super_admin` callers (`401` / `403` otherwise; zero public routes).
 * 2. Never allows the last verified Root Super Admin to be deactivated or deleted.
 * 3. Enforces recent reauthentication (`auth_time` <= 10 minutes) on all sensitive lifecycle requests and decisions.
 * 4. Enforces dual-control separation of duties: a requester can NEVER approve their own lifecycle request.
 * 5. Never deactivates or deletes an account immediately on request submission.
 * 6. Never deletes shared business records, candidate data, financial ledgers, client records, or audit logs.
 * 7. Personal data export strictly allowlists personal profile fields — zero passwords, tokens, keys, or secrets.
 * 8. Never fabricates secondary Root Admins, export history, or lifecycle request history.
 */

import { lookupFirebaseUserByUid } from './firestoreRest.js';

export const DEFAULT_PRIMARY_ROOT_EMAIL = 'srynmanagement@gmail.com';
const RECENT_AUTH_WINDOW_SECONDS = 600; // 10 minutes
const ROOT_GOVERNANCE_DOC_ID = 'root_ownership_governance';

const VALID_REQUEST_TYPES = new Set([
  'OWNERSHIP_TRANSFER',
  'ACCOUNT_DEACTIVATION',
  'PERMANENT_DELETION',
]);

function getCallerAuthTimeSec(caller) {
  const raw = caller?.rawClaims?.auth_time ?? caller?.iat ?? 0;
  return Number.isFinite(Number(raw)) ? Number(raw) : 0;
}

function normalizeEmail(raw = '') {
  return String(raw || '').trim().toLowerCase();
}

function sanitizeText(raw = '', maxLen = 500) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Resolves authoritative Root Ownership governance state and verified secondary Root Super Admins.
 * Never fabricates secondary Root Admins.
 */
async function loadRootGovernanceState({ firestore, caller, env, deps = {} }) {
  const govDoc = await firestore.getDoc('system_config', ROOT_GOVERNANCE_DOC_ID).catch(() => null);
  const primaryRootEmail = normalizeEmail(govDoc?.primaryRootEmail || DEFAULT_PRIMARY_ROOT_EMAIL);

  const [staffSuperAdmins, userSuperAdmins] = await Promise.all([
    firestore
      .queryCollection('staff_members', {
        filters: [{ field: 'role', op: 'EQUAL', value: 'super_admin' }],
        limit: 50,
      })
      .catch(() => []),
    firestore
      .queryCollection('users', {
        filters: [{ field: 'role', op: 'EQUAL', value: 'super_admin' }],
        limit: 50,
      })
      .catch(() => []),
  ]);

  const byEmail = new Map();

  for (const row of [...(userSuperAdmins || []), ...(staffSuperAdmins || [])]) {
    const email = normalizeEmail(row.email);
    if (!email) continue;
    const status = String(row.status || row.accountStatus || 'ACTIVE').toUpperCase();
    if (status === 'SUSPENDED' || status === 'DEACTIVATED' || status === 'DELETED' || status === 'DISABLED') {
      continue;
    }
    const existing = byEmail.get(email) || {};
    byEmail.set(email, {
      uid: row.uid || row.id || existing.uid || '',
      email,
      displayName: row.displayName || row.fullName || row.name || existing.displayName || email,
      emailVerified: Boolean(row.emailVerified ?? existing.emailVerified ?? false),
      status: 'ACTIVE',
    });
  }

  // Always include the verified authenticated caller (proven via verified Firebase custom claim `super_admin`)
  const callerEmail = normalizeEmail(caller.email);
  if (callerEmail) {
    const prev = byEmail.get(callerEmail) || {};
    byEmail.set(callerEmail, {
      uid: caller.uid || prev.uid || '',
      email: callerEmail,
      displayName: prev.displayName || caller.displayName || callerEmail,
      emailVerified: Boolean(caller.emailVerified || prev.emailVerified),
      status: 'ACTIVE',
    });
  }

  // Optional authoritative Auth lookup for any candidate secondary root if uid is present
  const lookupUid = deps.lookupFirebaseUserByUid || lookupFirebaseUserByUid;
  const verifiedRoots = [];
  for (const entry of byEmail.values()) {
    let verified = entry.emailVerified;
    let disabled = false;
    if (entry.uid && entry.uid !== caller.uid && deps.verifySecondaryRootsWithAuth !== false) {
      try {
        const looked = await lookupUid({ env, uid: entry.uid, fetchImpl: deps.fetchImpl || fetch });
        if (looked?.exists) {
          verified = Boolean(looked.emailVerified);
          disabled = Boolean(looked.disabled);
        }
      } catch {
        // Keep Firestore state if Auth lookup is unavailable in this environment
      }
    }
    if (!disabled && verified) {
      verifiedRoots.push({
        uid: entry.uid,
        email: entry.email,
        displayName: entry.displayName,
        emailVerified: true,
        isPrimaryRoot: entry.email === primaryRootEmail,
      });
    }
  }

  const primaryRoot =
    verifiedRoots.find((r) => r.email === primaryRootEmail) || {
      uid: govDoc?.primaryRootUid || (callerEmail === primaryRootEmail ? caller.uid : ''),
      email: primaryRootEmail,
      displayName: govDoc?.primaryRootName || 'Primary Root Administrator',
      emailVerified: callerEmail === primaryRootEmail ? Boolean(caller.emailVerified) : true,
      isPrimaryRoot: true,
    };

  const secondaryRoots = verifiedRoots.filter((r) => r.email !== primaryRootEmail);
  const otherVerifiedRootsForCaller = verifiedRoots.filter((r) => r.email !== callerEmail);

  return {
    primaryRoot,
    secondaryRoots,
    allVerifiedRoots: verifiedRoots,
    otherVerifiedRootsForCaller,
    isCallerPrimaryRoot: callerEmail === primaryRootEmail,
    ownershipUpdatedAtIso: govDoc?.ownershipUpdatedAtIso || null,
    ownershipUpdatedByEmail: govDoc?.ownershipUpdatedByEmail || null,
  };
}

/**
 * Evaluates real backend preflight checks required before Permanent Account Deletion.
 */
async function evaluateDeletionPreflight({ firestore, governance, caller }) {
  const [activeInhouseProjects, activeClientProjects, pendingWithdrawals, pendingCorporates, pendingRequests] =
    await Promise.all([
      firestore
        .queryCollection('dataset_projects', {
          filters: [{ field: 'status', op: 'EQUAL', value: 'ACTIVE' }],
          limit: 50,
        })
        .catch(() => []),
      firestore
        .queryCollection('client_dataset_projects', {
          filters: [{ field: 'status', op: 'EQUAL', value: 'ACTIVE' }],
          limit: 50,
        })
        .catch(() => []),
      firestore
        .queryCollection('withdrawal_requests', {
          filters: [{ field: 'status', op: 'EQUAL', value: 'PENDING' }],
          limit: 50,
        })
        .catch(() => []),
      firestore
        .queryCollection('corporate_profiles', {
          filters: [{ field: 'status', op: 'EQUAL', value: 'PENDING' }],
          limit: 50,
        })
        .catch(() => []),
      firestore
        .queryCollection('account_lifecycle_requests', {
          filters: [{ field: 'approvalStatus', op: 'EQUAL', value: 'PENDING_APPROVAL' }],
          limit: 50,
        })
        .catch(() => []),
    ]);

  const activeOperationsCount = (activeInhouseProjects?.length || 0) + (activeClientProjects?.length || 0);
  const pendingApprovalsCount =
    (pendingWithdrawals?.length || 0) +
    (pendingCorporates?.length || 0) +
    (pendingRequests?.length || 0);

  const anotherVerifiedRootExists = governance.otherVerifiedRootsForCaller.length > 0;
  const ownershipTransferred = !governance.isCallerPrimaryRoot;
  const noActiveCriticalOperations = !governance.isCallerPrimaryRoot || activeOperationsCount === 0;
  const noPendingApprovals = pendingApprovalsCount === 0;

  const checks = [
    {
      id: 'another_verified_root',
      label: 'Another verified Root Administrator exists',
      passed: anotherVerifiedRootExists,
      detail: anotherVerifiedRootExists
        ? `${governance.otherVerifiedRootsForCaller.length} other verified Root Administrator account(s) confirmed.`
        : 'No other verified Root Administrator exists. Platform ownership continuity requires at least one other verified Root Administrator.',
    },
    {
      id: 'ownership_transferred',
      label: 'Primary Root ownership has been transferred',
      passed: ownershipTransferred,
      detail: ownershipTransferred
        ? `Primary Root ownership is held by ${governance.primaryRoot.email}.`
        : 'This account is still the Primary Root Administrator. Transfer ownership before requesting permanent deletion.',
    },
    {
      id: 'active_critical_operations',
      label: 'No active critical operations depend exclusively on this account',
      passed: noActiveCriticalOperations,
      detail: noActiveCriticalOperations
        ? 'No active operations depend solely on this account.'
        : `${activeOperationsCount} active project operation(s) are currently running under Primary Root governance.`,
    },
    {
      id: 'legal_retention_policy',
      label: 'Legal retention & shared business record preservation acknowledged',
      passed: true,
      detail:
        'Shared business records, candidate data, financial ledgers, client records, and immutable audit logs are permanently retained and will NOT be deleted.',
    },
    {
      id: 'pending_approvals',
      label: 'No pending administrative approvals or open governance requests remain',
      passed: noPendingApprovals,
      detail: noPendingApprovals
        ? 'No pending withdrawal, client onboarding, or lifecycle approvals are blocking this account.'
        : `${pendingApprovalsCount} pending approval item(s) require review or handoff before deletion can proceed.`,
    },
  ];

  const blockingReasons = checks.filter((c) => !c.passed).map((c) => c.detail);

  return {
    eligibleToRequest: anotherVerifiedRootExists && ownershipTransferred && noPendingApprovals,
    checks,
    blockingReasons,
    counts: {
      activeOperationsCount,
      pendingApprovalsCount,
      otherVerifiedRootsCount: governance.otherVerifiedRootsForCaller.length,
    },
  };
}

/**
 * Handles all `/api/admin/lifecycle/*` governance routes.
 */
export async function handleAccountLifecycleRoutes({
  method,
  pathname,
  request,
  env,
  deps = {},
  caller,
  firestore,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/admin/lifecycle')) return null;

  // Strictly restricted to verified Super Admin custom claim
  if (caller?.role !== 'super_admin') {
    return jsonResponse(
      {
        ok: false,
        status: 'FORBIDDEN',
        message: 'Verified Root Administrator authorization is required for Account Lifecycle & Data Control.',
      },
      403,
      request,
      env
    );
  }

  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const nowIso = now.toISOString();
  const lookupUid = deps.lookupFirebaseUserByUid || lookupFirebaseUserByUid;

  const ensureRecentAuth = () => {
    const authAgeSec = nowSec - getCallerAuthTimeSec(caller);
    if (authAgeSec > RECENT_AUTH_WINDOW_SECONDS) {
      return jsonResponse(
        {
          ok: false,
          status: 'REAUTHENTICATION_REQUIRED',
          message: 'Please re-enter your current password to verify your identity before continuing.',
        },
        403,
        request,
        env
      );
    }
    return null;
  };

  // --------------------------------------------------------------------------
  // 1. GET /api/admin/lifecycle/overview
  // --------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/lifecycle/overview') {
    let authAccount = null;
    try {
      const looked = await lookupUid({ env, uid: caller.uid, fetchImpl: deps.fetchImpl || fetch });
      if (looked?.exists) authAccount = looked;
    } catch {
      authAccount = null;
    }

    const [governance, rawRequests, rawExports, rawAuditLogs] = await Promise.all([
      loadRootGovernanceState({ firestore, caller, env, deps }),
      firestore.queryCollection('account_lifecycle_requests', { limit: 100 }).catch(() => []),
      firestore
        .queryCollection('account_data_exports', {
          filters: [{ field: 'uid', op: 'EQUAL', value: caller.uid }],
          limit: 25,
        })
        .catch(() => []),
      firestore.queryCollection('platform_activity_logs', { limit: 120 }).catch(() => []),
    ]);

    const deletionPreflight = await evaluateDeletionPreflight({ firestore, governance, caller });

    const requests = (rawRequests || [])
      .map((r) => ({
        id: r.id,
        requestType: r.requestType || 'UNKNOWN',
        requestedByUid: r.requestedByUid || '',
        requestedByEmail: r.requestedByEmail || '',
        requestedByName: r.requestedByName || '',
        targetUid: r.targetUid || '',
        targetEmail: r.targetEmail || '',
        targetName: r.targetName || '',
        reason: r.reason || '',
        approvalStatus: r.approvalStatus || 'PENDING_APPROVAL',
        executionStatus: r.executionStatus || 'AWAITING_APPROVAL',
        approvedOrRejectedByEmail: r.approvedOrRejectedByEmail || null,
        decisionNotes: r.decisionNotes || null,
        decidedAtIso: r.decidedAtIso || null,
        cancelledAtIso: r.cancelledAtIso || null,
        cancelledByEmail: r.cancelledByEmail || null,
        cancellationReason: r.cancellationReason || null,
        createdAtIso: r.createdAtIso || '',
        updatedAtIso: r.updatedAtIso || '',
        canCallerDecide:
          r.approvalStatus === 'PENDING_APPROVAL' &&
          r.requestedByUid !== caller.uid &&
          (r.requestType !== 'OWNERSHIP_TRANSFER' ||
            normalizeEmail(r.targetEmail) === normalizeEmail(caller.email) ||
            governance.isCallerPrimaryRoot),
        canCallerCancel:
          r.approvalStatus === 'PENDING_APPROVAL' &&
          (r.requestedByUid === caller.uid || governance.isCallerPrimaryRoot),
      }))
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

    const exportsHistory = (rawExports || [])
      .map((e) => ({
        id: e.id,
        generatedAtIso: e.generatedAtIso || '',
        format: e.format || 'JSON',
        includedSections: Array.isArray(e.includedSections) ? e.includedSections : [],
        excludedSections: Array.isArray(e.excludedSections) ? e.excludedSections : [],
      }))
      .sort((a, b) => String(b.generatedAtIso || '').localeCompare(String(a.generatedAtIso || '')));

    const ownershipAuditHistory = (rawAuditLogs || [])
      .filter((l) =>
        [
          'ROOT_OWNERSHIP_TRANSFER_REQUESTED',
          'ROOT_OWNERSHIP_TRANSFER_APPROVED',
          'ROOT_OWNERSHIP_TRANSFER_REJECTED',
          'ROOT_OWNERSHIP_TRANSFER_CANCELLED',
        ].includes(String(l.action || ''))
      )
      .map((l) => ({
        id: l.id,
        action: l.action,
        actorEmail: l.actorEmail || '',
        summary: l.summary || '',
        createdAtIso: l.createdAtIso || '',
      }))
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

    const isLastVerifiedRoot = governance.otherVerifiedRootsForCaller.length === 0;
    const protectionStatus = isLastVerifiedRoot
      ? 'PROTECTED_LAST_ROOT'
      : governance.isCallerPrimaryRoot
        ? 'PROTECTED_PRIMARY_ROOT'
        : 'VERIFIED_SECONDARY_ROOT';

    return jsonResponse(
      {
        ok: true,
        capabilities: {
          personalExportSupported: true,
          exportHistorySupported: true,
          ownershipTransferSupported: true,
          deactivationWorkflowSupported: true,
          deletionWorkflowSupported: true,
          automatedIrreversibleDeletionEnabled: false,
        },
        account: {
          accountStatus: authAccount?.disabled ? 'DISABLED' : 'ACTIVE',
          email: authAccount?.email || caller.email,
          displayName: authAccount?.displayName || caller.displayName || 'Root Administrator',
          roleLabel: governance.isCallerPrimaryRoot
            ? 'Primary Root Administrator'
            : 'Secondary Root Administrator',
          isPrimaryRoot: governance.isCallerPrimaryRoot,
          isLastVerifiedRoot,
          emailVerified: authAccount ? authAccount.emailVerified : Boolean(caller.emailVerified),
          createdAtIso: authAccount?.createdAtMs ? new Date(authAccount.createdAtMs).toISOString() : null,
          protectionStatus,
          protectionLabel: isLastVerifiedRoot
            ? 'Protected — Only Verified Root Administrator'
            : governance.isCallerPrimaryRoot
              ? 'Protected — Primary Root Owner'
              : 'Verified Secondary Root Administrator',
        },
        ownership: {
          primaryRoot: governance.primaryRoot,
          secondaryRoots: governance.secondaryRoots,
          verifiedSecondaryCount: governance.secondaryRoots.length,
          ownershipUpdatedAtIso: governance.ownershipUpdatedAtIso,
          ownershipUpdatedByEmail: governance.ownershipUpdatedByEmail,
          auditHistory: ownershipAuditHistory,
        },
        deletionPreflight,
        requests,
        exportsHistory,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 2. POST /api/admin/lifecycle/export
  //    Generates permitted personal profile JSON & records export history.
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/lifecycle/export') {
    const [userDoc, authAccount, governance] = await Promise.all([
      firestore.getDoc('users', caller.uid).catch(() => null),
      lookupUid({ env, uid: caller.uid, fetchImpl: deps.fetchImpl || fetch }).catch(() => null),
      loadRootGovernanceState({ firestore, caller, env, deps }),
    ]);

    const includedSections = [
      'Account Name & Administrative Title',
      'Registered Email Address & Verification Status',
      'Mobile Number & Location',
      'Root Administrator Designation & Account Status',
      'Account Creation & Last Sign-In Dates',
    ];
    const excludedSections = [
      'Passwords, Password Hashes & Recovery Credentials',
      'Authentication Tokens, Session Cookies & Refresh Tokens',
      'API Keys, Payment Credentials & Platform Secrets',
      'Other Users, Candidate Records, Client Records & Financial Ledgers',
    ];

    const exportId = `exp_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      exportId,
      exportedAt: nowIso,
      platform: 'FutureZar',
      exportScope:
        'Personal administrator profile record only. This file is NOT a full platform or database backup.',
      includedSections,
      excludedSections,
      account: {
        fullName: userDoc?.displayName || authAccount?.displayName || 'FutureZar Administrator',
        email: authAccount?.email || caller.email,
        mobile: userDoc?.mobile || '',
        title: userDoc?.title || 'Platform Root Administrator',
        location: userDoc?.location || '',
        designation: governance.isCallerPrimaryRoot
          ? 'Primary Root Administrator'
          : 'Secondary Root Administrator',
        emailVerified: authAccount ? Boolean(authAccount.emailVerified) : Boolean(caller.emailVerified),
        accountStatus: authAccount?.disabled ? 'DISABLED' : 'ACTIVE',
        createdAt: authAccount?.createdAtMs ? new Date(authAccount.createdAtMs).toISOString() : null,
        lastSignInAt: authAccount?.lastLoginAtMs ? new Date(authAccount.lastLoginAtMs).toISOString() : null,
      },
    };

    await firestore.setDoc('account_data_exports', exportId, {
      uid: caller.uid,
      email: caller.email,
      generatedAtIso: nowIso,
      format: 'JSON',
      includedSections,
      excludedSections,
    });

    await firestore
      .setDoc('platform_activity_logs', `life_exp_${now.getTime()}`, {
        action: 'SUPER_ADMIN_PROFILE_DATA_EXPORTED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetCollection: 'users',
        targetId: caller.uid,
        summary: 'Generated personal administrator profile data export (JSON).',
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        exportRecord: {
          id: exportId,
          generatedAtIso: nowIso,
          format: 'JSON',
          includedSections,
          excludedSections,
        },
        data: payload,
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 3. POST /api/admin/lifecycle/ownership-transfer/request
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/lifecycle/ownership-transfer/request') {
    const reauthErr = ensureRecentAuth();
    if (reauthErr) return reauthErr;

    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const targetEmail = normalizeEmail(body.targetEmail);
    const reason = sanitizeText(body.reason, 600);
    const typedConfirmation = String(body.typedConfirmation || '').trim();

    const governance = await loadRootGovernanceState({ firestore, caller, env, deps });
    if (!governance.isCallerPrimaryRoot) {
      return jsonResponse(
        {
          ok: false,
          status: 'PRIMARY_ROOT_REQUIRED',
          message: 'Only the current Primary Root Administrator can initiate an ownership transfer.',
        },
        403,
        request,
        env
      );
    }

    const targetRoot = governance.secondaryRoots.find((r) => r.email === targetEmail);
    if (!targetRoot) {
      return jsonResponse(
        {
          ok: false,
          status: 'VERIFIED_SECONDARY_ROOT_REQUIRED',
          message:
            'Ownership can only be transferred to an active, email-verified Secondary Root Administrator.',
        },
        400,
        request,
        env
      );
    }

    if (reason.length < 10) {
      return jsonResponse(
        {
          ok: false,
          status: 'REASON_REQUIRED',
          message: 'Please provide a clear reason (at least 10 characters) for transferring Root ownership.',
        },
        400,
        request,
        env
      );
    }

    const expectedPhrase = `TRANSFER ROOT OWNERSHIP TO ${targetRoot.email}`;
    if (typedConfirmation !== expectedPhrase) {
      return jsonResponse(
        {
          ok: false,
          status: 'CONFIRMATION_MISMATCH',
          message: `Confirmation text must exactly match: ${expectedPhrase}`,
        },
        400,
        request,
        env
      );
    }

    const existingPending = await firestore
      .queryCollection('account_lifecycle_requests', {
        filters: [
          { field: 'requestType', op: 'EQUAL', value: 'OWNERSHIP_TRANSFER' },
          { field: 'approvalStatus', op: 'EQUAL', value: 'PENDING_APPROVAL' },
        ],
        limit: 10,
      })
      .catch(() => []);
    if ((existingPending || []).length > 0) {
      return jsonResponse(
        {
          ok: false,
          status: 'DUPLICATE_PENDING_REQUEST',
          message: 'An ownership transfer request is already pending approval. Cancel or resolve it first.',
        },
        409,
        request,
        env
      );
    }

    const reqId = `lcr_own_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      requestType: 'OWNERSHIP_TRANSFER',
      requestedByUid: caller.uid,
      requestedByEmail: caller.email,
      requestedByName: governance.primaryRoot.displayName || caller.email,
      targetUid: targetRoot.uid,
      targetEmail: targetRoot.email,
      targetName: targetRoot.displayName,
      reason,
      approvalStatus: 'PENDING_APPROVAL',
      executionStatus: 'AWAITING_APPROVAL',
      approvedOrRejectedByUid: null,
      approvedOrRejectedByEmail: null,
      decisionNotes: null,
      decidedAtIso: null,
      cancelledAtIso: null,
      cancelledByEmail: null,
      cancellationReason: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('account_lifecycle_requests', reqId, record);
    await firestore
      .setDoc('platform_activity_logs', `own_req_${now.getTime()}`, {
        action: 'ROOT_OWNERSHIP_TRANSFER_REQUESTED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetId: reqId,
        summary: `Requested Primary Root ownership transfer from ${caller.email} to ${targetRoot.email}.`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'PENDING_APPROVAL',
        request: { id: reqId, ...record },
        message: `Ownership transfer request submitted. ${targetRoot.email} must sign in and approve it before ownership changes.`,
      },
      201,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 4. POST /api/admin/lifecycle/deactivation/request
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/lifecycle/deactivation/request') {
    const reauthErr = ensureRecentAuth();
    if (reauthErr) return reauthErr;

    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const reason = sanitizeText(body.reason, 600);
    const typedConfirmation = String(body.typedConfirmation || '').trim();

    if (reason.length < 10) {
      return jsonResponse(
        {
          ok: false,
          status: 'REASON_REQUIRED',
          message: 'Please provide a clear reason (at least 10 characters) for requesting deactivation.',
        },
        400,
        request,
        env
      );
    }

    const expectedPhrase = `DEACTIVATE ROOT ${normalizeEmail(caller.email)}`;
    if (typedConfirmation !== expectedPhrase) {
      return jsonResponse(
        {
          ok: false,
          status: 'CONFIRMATION_MISMATCH',
          message: `Confirmation text must exactly match: ${expectedPhrase}`,
        },
        400,
        request,
        env
      );
    }

    const governance = await loadRootGovernanceState({ firestore, caller, env, deps });
    if (governance.otherVerifiedRootsForCaller.length === 0) {
      await firestore
        .setDoc('platform_activity_logs', `deact_blk_${now.getTime()}`, {
          action: 'ROOT_DEACTIVATION_BLOCKED_LAST_ROOT',
          actorUid: caller.uid,
          actorEmail: caller.email,
          summary: `Blocked deactivation request for ${caller.email}: no other verified Root Administrator exists.`,
          createdAtIso: nowIso,
        })
        .catch(() => {});

      return jsonResponse(
        {
          ok: false,
          status: 'LAST_ROOT_PROTECTED',
          message:
            'Cannot request deactivation because this is the only verified Root Administrator account. Add and verify a Secondary Root Administrator first.',
        },
        409,
        request,
        env
      );
    }

    const existingPending = await firestore
      .queryCollection('account_lifecycle_requests', {
        filters: [
          { field: 'requestedByUid', op: 'EQUAL', value: caller.uid },
          { field: 'requestType', op: 'EQUAL', value: 'ACCOUNT_DEACTIVATION' },
          { field: 'approvalStatus', op: 'EQUAL', value: 'PENDING_APPROVAL' },
        ],
        limit: 5,
      })
      .catch(() => []);

    if ((existingPending || []).length > 0) {
      return jsonResponse(
        {
          ok: false,
          status: 'DUPLICATE_PENDING_REQUEST',
          message: 'You already have a pending account deactivation request.',
        },
        409,
        request,
        env
      );
    }

    const reqId = `lcr_deact_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      requestType: 'ACCOUNT_DEACTIVATION',
      requestedByUid: caller.uid,
      requestedByEmail: caller.email,
      requestedByName: caller.displayName || caller.email,
      targetUid: caller.uid,
      targetEmail: caller.email,
      targetName: caller.displayName || caller.email,
      reason,
      approvalStatus: 'PENDING_APPROVAL',
      executionStatus: 'AWAITING_APPROVAL',
      approvedOrRejectedByUid: null,
      approvedOrRejectedByEmail: null,
      decisionNotes: null,
      decidedAtIso: null,
      cancelledAtIso: null,
      cancelledByEmail: null,
      cancellationReason: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('account_lifecycle_requests', reqId, record);
    await firestore
      .setDoc('platform_activity_logs', `deact_req_${now.getTime()}`, {
        action: 'ROOT_DEACTIVATION_REQUESTED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetId: reqId,
        summary: `Submitted account deactivation request for ${caller.email} (awaiting Secondary Root approval).`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'PENDING_APPROVAL',
        request: { id: reqId, ...record },
        message:
          'Deactivation request submitted. Your account remains active until a Secondary Root Administrator reviews and approves the request. You may cancel it at any time before execution.',
      },
      201,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 5. POST /api/admin/lifecycle/deletion/request
  // --------------------------------------------------------------------------
  if (method === 'POST' && pathname === '/api/admin/lifecycle/deletion/request') {
    const reauthErr = ensureRecentAuth();
    if (reauthErr) return reauthErr;

    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const reason = sanitizeText(body.reason, 600);
    const typedConfirmation = String(body.typedConfirmation || '').trim();
    const acknowledgedIrreversible = body.acknowledgedIrreversible === true;

    if (!acknowledgedIrreversible) {
      return jsonResponse(
        {
          ok: false,
          status: 'ACKNOWLEDGEMENT_REQUIRED',
          message: 'You must acknowledge the permanent deletion consequences and record retention policy.',
        },
        400,
        request,
        env
      );
    }

    if (reason.length < 10) {
      return jsonResponse(
        {
          ok: false,
          status: 'REASON_REQUIRED',
          message: 'Please provide a clear reason (at least 10 characters) for requesting permanent deletion.',
        },
        400,
        request,
        env
      );
    }

    const expectedPhrase = `DELETE ROOT ACCOUNT ${normalizeEmail(caller.email)}`;
    if (typedConfirmation !== expectedPhrase) {
      return jsonResponse(
        {
          ok: false,
          status: 'CONFIRMATION_MISMATCH',
          message: `Confirmation text must exactly match: ${expectedPhrase}`,
        },
        400,
        request,
        env
      );
    }

    const governance = await loadRootGovernanceState({ firestore, caller, env, deps });
    const preflight = await evaluateDeletionPreflight({ firestore, governance, caller });

    if (!preflight.eligibleToRequest) {
      await firestore
        .setDoc('platform_activity_logs', `del_blk_${now.getTime()}`, {
          action: 'ROOT_DELETION_BLOCKED_PREFLIGHT',
          actorUid: caller.uid,
          actorEmail: caller.email,
          summary: `Blocked permanent deletion request for ${caller.email}: ${preflight.blockingReasons.join(' | ')}`,
          createdAtIso: nowIso,
        })
        .catch(() => {});

      return jsonResponse(
        {
          ok: false,
          status: 'PREFLIGHT_BLOCKED',
          blockingReasons: preflight.blockingReasons,
          message: preflight.blockingReasons[0] || 'Account deletion prerequisites are not yet satisfied.',
        },
        409,
        request,
        env
      );
    }

    const existingPending = await firestore
      .queryCollection('account_lifecycle_requests', {
        filters: [
          { field: 'requestedByUid', op: 'EQUAL', value: caller.uid },
          { field: 'requestType', op: 'EQUAL', value: 'PERMANENT_DELETION' },
          { field: 'approvalStatus', op: 'EQUAL', value: 'PENDING_APPROVAL' },
        ],
        limit: 5,
      })
      .catch(() => []);

    if ((existingPending || []).length > 0) {
      return jsonResponse(
        {
          ok: false,
          status: 'DUPLICATE_PENDING_REQUEST',
          message: 'A permanent deletion request is already pending approval for this account.',
        },
        409,
        request,
        env
      );
    }

    const reqId = `lcr_del_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      requestType: 'PERMANENT_DELETION',
      requestedByUid: caller.uid,
      requestedByEmail: caller.email,
      requestedByName: caller.displayName || caller.email,
      targetUid: caller.uid,
      targetEmail: caller.email,
      targetName: caller.displayName || caller.email,
      reason,
      approvalStatus: 'PENDING_APPROVAL',
      executionStatus: 'AWAITING_APPROVAL',
      preflightSnapshot: preflight.counts,
      approvedOrRejectedByUid: null,
      approvedOrRejectedByEmail: null,
      decisionNotes: null,
      decidedAtIso: null,
      cancelledAtIso: null,
      cancelledByEmail: null,
      cancellationReason: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('account_lifecycle_requests', reqId, record);
    await firestore
      .setDoc('platform_activity_logs', `del_req_${now.getTime()}`, {
        action: 'ROOT_DELETION_REQUESTED',
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetId: reqId,
        summary: `Submitted permanent account deletion request for ${caller.email} (awaiting Secondary Root approval; shared platform records retained).`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'PENDING_APPROVAL',
        request: { id: reqId, ...record },
        message:
          'Permanent deletion request recorded for Secondary Root Administrator approval. Your account has NOT been deleted, and shared business records and audit logs will always be preserved.',
      },
      201,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 6. POST /api/admin/lifecycle/requests/:requestId/decide
  //    Dual-control approval/rejection by another verified Root Administrator.
  // --------------------------------------------------------------------------
  const decideMatch = pathname.match(/^\/api\/admin\/lifecycle\/requests\/([a-zA-Z0-9_-]{8,80})\/decide$/);
  if (method === 'POST' && decideMatch) {
    const reauthErr = ensureRecentAuth();
    if (reauthErr) return reauthErr;

    const requestId = decideMatch[1];
    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const decision = String(body.decision || '').trim().toUpperCase();
    const decisionNotes = sanitizeText(body.decisionNotes, 500);

    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      return jsonResponse(
        { ok: false, status: 'INVALID_DECISION', message: 'Decision must be APPROVE or REJECT.' },
        400,
        request,
        env
      );
    }
    if (decision === 'REJECT' && decisionNotes.length < 5) {
      return jsonResponse(
        { ok: false, status: 'NOTES_REQUIRED', message: 'Please provide a brief reason when rejecting a request.' },
        400,
        request,
        env
      );
    }

    const existing = await firestore.getDoc('account_lifecycle_requests', requestId).catch(() => null);
    if (!existing || !VALID_REQUEST_TYPES.has(existing.requestType)) {
      return jsonResponse(
        { ok: false, status: 'REQUEST_NOT_FOUND', message: 'Lifecycle request not found.' },
        404,
        request,
        env
      );
    }

    if (existing.approvalStatus !== 'PENDING_APPROVAL') {
      return jsonResponse(
        { ok: false, status: 'REQUEST_ALREADY_CLOSED', message: 'This request has already been decided or cancelled.' },
        409,
        request,
        env
      );
    }

    // Strict dual-control enforcement: requester can NEVER approve or reject their own request
    if (existing.requestedByUid === caller.uid) {
      return jsonResponse(
        {
          ok: false,
          status: 'SELF_APPROVAL_FORBIDDEN',
          message: 'Dual-control protection: a second verified Root Administrator must review and decide this request.',
        },
        403,
        request,
        env
      );
    }

    const governance = await loadRootGovernanceState({ firestore, caller, env, deps });

    if (decision === 'REJECT') {
      const updated = {
        ...existing,
        approvalStatus: 'REJECTED',
        executionStatus: 'CANCELLED',
        approvedOrRejectedByUid: caller.uid,
        approvedOrRejectedByEmail: caller.email,
        decisionNotes,
        decidedAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await firestore.setDoc('account_lifecycle_requests', requestId, updated);
      await firestore
        .setDoc('platform_activity_logs', `lcr_rej_${now.getTime()}`, {
          action:
            existing.requestType === 'OWNERSHIP_TRANSFER'
              ? 'ROOT_OWNERSHIP_TRANSFER_REJECTED'
              : `ROOT_${existing.requestType}_REJECTED`,
          actorUid: caller.uid,
          actorEmail: caller.email,
          targetId: requestId,
          summary: `Rejected ${existing.requestType} request from ${existing.requestedByEmail}: ${decisionNotes}`,
          createdAtIso: nowIso,
        })
        .catch(() => {});

      return jsonResponse(
        { ok: true, status: 'REJECTED', request: { id: requestId, ...updated } },
        200,
        request,
        env
      );
    }

    // APPROVE flow
    if (existing.requestType === 'OWNERSHIP_TRANSFER') {
      if (normalizeEmail(existing.targetEmail) !== normalizeEmail(caller.email)) {
        return jsonResponse(
          {
            ok: false,
            status: 'DESIGNATED_RECIPIENT_REQUIRED',
            message: `Only the designated recipient (${existing.targetEmail}) can accept and complete this ownership transfer.`,
          },
          403,
          request,
          env
        );
      }

      await firestore.setDoc('system_config', ROOT_GOVERNANCE_DOC_ID, {
        primaryRootUid: caller.uid,
        primaryRootEmail: normalizeEmail(caller.email),
        primaryRootName: existing.targetName || caller.email,
        previousPrimaryRootEmail: existing.requestedByEmail,
        ownershipUpdatedAtIso: nowIso,
        ownershipUpdatedByUid: caller.uid,
        ownershipUpdatedByEmail: caller.email,
      });

      const updated = {
        ...existing,
        approvalStatus: 'APPROVED',
        executionStatus: 'COMPLETED',
        approvedOrRejectedByUid: caller.uid,
        approvedOrRejectedByEmail: caller.email,
        decisionNotes: decisionNotes || 'Accepted Primary Root ownership.',
        decidedAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await firestore.setDoc('account_lifecycle_requests', requestId, updated);
      await firestore
        .setDoc('platform_activity_logs', `own_app_${now.getTime()}`, {
          action: 'ROOT_OWNERSHIP_TRANSFER_APPROVED',
          actorUid: caller.uid,
          actorEmail: caller.email,
          targetId: requestId,
          summary: `Approved and completed Primary Root ownership transfer from ${existing.requestedByEmail} to ${caller.email}.`,
          createdAtIso: nowIso,
        })
        .catch(() => {});

      return jsonResponse(
        {
          ok: true,
          status: 'COMPLETED',
          request: { id: requestId, ...updated },
          message: `Primary Root ownership has been transferred to ${caller.email}.`,
        },
        200,
        request,
        env
      );
    }

    // For Deactivation or Deletion approvals: verify at least 1 other verified Root Admin remains
    const remainingRoots = governance.allVerifiedRoots.filter(
      (r) => normalizeEmail(r.email) !== normalizeEmail(existing.targetEmail)
    );
    if (remainingRoots.length === 0) {
      return jsonResponse(
        {
          ok: false,
          status: 'LAST_ROOT_PROTECTED',
          message: 'Approval blocked: executing this request would leave the platform without a verified Root Administrator.',
        },
        409,
        request,
        env
      );
    }

    const updated = {
      ...existing,
      approvalStatus: 'APPROVED',
      executionStatus: 'PENDING_GOVERNANCE_EXECUTION',
      approvedOrRejectedByUid: caller.uid,
      approvedOrRejectedByEmail: caller.email,
      decisionNotes:
        decisionNotes ||
        'Approved under dual-control review. Queued for controlled governance execution with full shared-record retention.',
      decidedAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    await firestore.setDoc('account_lifecycle_requests', requestId, updated);
    await firestore
      .setDoc('platform_activity_logs', `lcr_app_${now.getTime()}`, {
        action: `ROOT_${existing.requestType}_APPROVED`,
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetId: requestId,
        summary: `Approved ${existing.requestType} request for ${existing.targetEmail} (queued for controlled governance execution; shared records preserved).`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      {
        ok: true,
        status: 'APPROVED',
        request: { id: requestId, ...updated },
        message: 'Request approved and queued for controlled server-side governance execution.',
      },
      200,
      request,
      env
    );
  }

  // --------------------------------------------------------------------------
  // 7. POST /api/admin/lifecycle/requests/:requestId/cancel
  // --------------------------------------------------------------------------
  const cancelMatch = pathname.match(/^\/api\/admin\/lifecycle\/requests\/([a-zA-Z0-9_-]{8,80})\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    const requestId = cancelMatch[1];
    const body = (await parseBoundedJsonBody(request, 8192)) || {};
    const cancellationReason = sanitizeText(body.reason || 'Cancelled by administrator prior to execution.', 300);

    const existing = await firestore.getDoc('account_lifecycle_requests', requestId).catch(() => null);
    if (!existing) {
      return jsonResponse(
        { ok: false, status: 'REQUEST_NOT_FOUND', message: 'Lifecycle request not found.' },
        404,
        request,
        env
      );
    }

    if (existing.approvalStatus !== 'PENDING_APPROVAL') {
      return jsonResponse(
        {
          ok: false,
          status: 'CANNOT_CANCEL',
          message: 'Only pending requests awaiting approval can be cancelled.',
        },
        409,
        request,
        env
      );
    }

    const governance = await loadRootGovernanceState({ firestore, caller, env, deps });
    if (existing.requestedByUid !== caller.uid && !governance.isCallerPrimaryRoot) {
      return jsonResponse(
        {
          ok: false,
          status: 'FORBIDDEN',
          message: 'Only the requester or the Primary Root Administrator can cancel this request.',
        },
        403,
        request,
        env
      );
    }

    const updated = {
      ...existing,
      approvalStatus: 'CANCELLED',
      executionStatus: 'CANCELLED',
      cancelledAtIso: nowIso,
      cancelledByEmail: caller.email,
      cancellationReason,
      updatedAtIso: nowIso,
    };
    await firestore.setDoc('account_lifecycle_requests', requestId, updated);
    await firestore
      .setDoc('platform_activity_logs', `lcr_can_${now.getTime()}`, {
        action:
          existing.requestType === 'OWNERSHIP_TRANSFER'
            ? 'ROOT_OWNERSHIP_TRANSFER_CANCELLED'
            : `ROOT_${existing.requestType}_CANCELLED`,
        actorUid: caller.uid,
        actorEmail: caller.email,
        targetId: requestId,
        summary: `Cancelled pending ${existing.requestType} request (${cancellationReason}).`,
        createdAtIso: nowIso,
      })
      .catch(() => {});

    return jsonResponse(
      { ok: true, status: 'CANCELLED', request: { id: requestId, ...updated } },
      200,
      request,
      env
    );
  }

  return null;
}
