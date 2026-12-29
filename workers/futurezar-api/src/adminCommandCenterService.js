/**
 * FutureZar — Stage 7 Unified Admin Command Center Worker Service
 *
 * Provides:
 *   GET /api/admin/command-center/permissions   — Authoritative RBAC capability matrix for caller
 *   GET /api/admin/command-center/overview      — Server-authoritative KPI aggregation + date-range filter
 *   GET /api/admin/command-center/candidates    — Server-paginated candidate directory (zero raw PAN/bank)
 *   GET /api/admin/command-center/search        — Permission-aware operational search (never exposes unauthorized modules)
 *   GET /api/admin/command-center/audit-logs    — Unified read-only paginated aggregator over existing immutable audit logs
 *
 * Security Invariants:
 * 1. NEVER trusts frontend role claims. Strictly distinguishes verified Firebase custom claims
 *    (`super_admin`, `admin`) from Super-Admin-authored `staff_profiles` records.
 * 2. Ordinary staff (`hr_executive`, `support_executive`, `quality_analyst`, etc.), Candidates,
 *    Vendors, and Corporate Clients NEVER receive unauthorized KPIs, sensitive KYC, or financial records.
 * 3. Every search result and candidate directory item strips sensitive PAN & bank account numbers.
 * 4. Preserves all underlying immutable audit collections as strictly read-only.
 */

const VERIFIED_STATES = new Set(['Approved', 'Training Active', 'Training Completed', 'Work Active', 'Active']);
const REJECTED_STATES = new Set(['Rejected', 'Suspended']);

function isVerifiedCandidate(c = {}) {
  return VERIFIED_STATES.has(String(c.lifecycleState || '').trim());
}

function isRejectedOrSuspendedCandidate(c = {}) {
  return REJECTED_STATES.has(String(c.lifecycleState || '').trim());
}

function isPendingCandidate(c = {}) {
  return !isVerifiedCandidate(c) && !isRejectedOrSuspendedCandidate(c);
}

function isAssignedCandidate(c = {}) {
  return Boolean(c.assignedStaffUid || c.assignedHrUid);
}

function extractIso(doc = {}) {
  return String(
    doc.createdAtIso ||
      doc.updatedAtIso ||
      doc.submittedAtIso ||
      doc.requestedAtIso ||
      doc.startTimeUtc ||
      doc.createdAt ||
      ''
  );
}

function isWithinDateRange(doc, cutoffIso) {
  if (!cutoffIso) return true;
  const iso = extractIso(doc);
  if (!iso) return false;
  return iso >= cutoffIso;
}

function computeRangeCutoffIso(rangeParam, now = new Date()) {
  const r = String(rangeParam || 'all').trim().toLowerCase();
  const days = r === '7d' ? 7 : r === '30d' ? 30 : r === '90d' ? 90 : 0;
  if (!days) return '';
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

function paginate(items, pageRaw, pageSizeRaw, maxSize = 100) {
  const page = Math.max(1, Math.floor(Number(pageRaw || 1)) || 1);
  const pageSize = Math.max(1, Math.min(maxSize, Math.floor(Number(pageSizeRaw || 25)) || 25));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: { page: safePage, pageSize, total, totalPages },
  };
}

/**
 * Authoritative server-side RBAC resolver.
 * Strictly separates verified Firebase Auth custom claims from `staff_profiles` records.
 */
export async function resolveCommandCenterActor(caller, firestore) {
  const claimRole = String(caller?.role || '').trim().toLowerCase();
  if (claimRole === 'super_admin') {
    return {
      authorized: true,
      roleKey: 'super_admin',
      authoritySource: 'firebase_custom_claim',
      isSuperAdmin: true,
      isClaimAdmin: true,
      allowedModules: [
        'overview',
        'candidates',
        'hr_staff',
        'work_reports',
        'dataset_tasks',
        'careers',
        'corporate_clients',
        'marketplace_quotes',
        'orders_payments',
        'candidate_finance',
        'kyc_verification',
        'meetings_calendly',
        'email_communications',
        'platform_settings',
        'security_audit_logs',
      ],
      canViewSensitiveKyc: true,
      canViewClientPayments: true,
      canViewCandidateFinance: true,
      canViewAuditLogs: true,
    };
  }

  if (claimRole === 'admin' || claimRole === 'management') {
    return {
      authorized: true,
      roleKey: 'admin',
      authoritySource: 'firebase_custom_claim',
      isSuperAdmin: false,
      isClaimAdmin: true,
      allowedModules: [
        'overview',
        'candidates',
        'hr_staff',
        'work_reports',
        'dataset_tasks',
        'careers',
        'corporate_clients',
        'marketplace_quotes',
        'orders_payments',
        'candidate_finance',
        'kyc_verification',
        'meetings_calendly',
        'email_communications',
        'platform_settings',
        'security_audit_logs',
      ],
      canViewSensitiveKyc: false, // Masked KYC only; full PAN/Bank strictly restricted
      canViewClientPayments: true,
      canViewCandidateFinance: true,
      canViewAuditLogs: true,
    };
  }

  // Staff profile lookup — NEVER elevated to Firebase custom-claim super_admin!
  const staff = await firestore.getDoc('staff_profiles', caller.uid).catch(() => null);
  if (!staff || String(staff.status || '').toUpperCase() !== 'ACTIVE') {
    return {
      authorized: false,
      roleKey: claimRole || 'candidate',
      authoritySource: 'none',
      isSuperAdmin: false,
      isClaimAdmin: false,
      allowedModules: [],
      canViewSensitiveKyc: false,
      canViewClientPayments: false,
      canViewCandidateFinance: false,
      canViewAuditLogs: false,
    };
  }

  const staffRole = String(staff.staffRole || staff.role || '').trim().toLowerCase();
  const perms = Array.isArray(staff.permissions) ? staff.permissions : [];

  if (staffRole === 'finance_executive') {
    return {
      authorized: true,
      roleKey: 'finance_executive',
      authoritySource: 'staff_profile',
      isSuperAdmin: false,
      isClaimAdmin: false,
      allowedModules: ['overview', 'candidates', 'work_reports', 'orders_payments', 'candidate_finance', 'kyc_verification', 'security_audit_logs'],
      canViewSensitiveKyc: perms.length === 0 || perms.includes('finance:kyc_sensitive_read'),
      canViewClientPayments: true,
      canViewCandidateFinance: true,
      canViewAuditLogs: true,
    };
  }

  if (['hr', 'hr_executive', 'hr_manager'].includes(staffRole)) {
    return {
      authorized: true,
      roleKey: 'hr',
      authoritySource: 'staff_profile',
      isSuperAdmin: false,
      isClaimAdmin: false,
      allowedModules: ['overview', 'candidates', 'hr_staff', 'work_reports', 'careers'],
      canViewSensitiveKyc: false,
      canViewClientPayments: false,
      canViewCandidateFinance: false,
      canViewAuditLogs: false,
    };
  }

  if (staffRole === 'quality_analyst') {
    return {
      authorized: true,
      roleKey: 'quality_analyst',
      authoritySource: 'staff_profile',
      isSuperAdmin: false,
      isClaimAdmin: false,
      allowedModules: ['overview', 'dataset_tasks'],
      canViewSensitiveKyc: false,
      canViewClientPayments: false,
      canViewCandidateFinance: false,
      canViewAuditLogs: false,
    };
  }

  if (staffRole === 'support_executive') {
    return {
      authorized: true,
      roleKey: 'support_executive',
      authoritySource: 'staff_profile',
      isSuperAdmin: false,
      isClaimAdmin: false,
      allowedModules: ['overview', 'candidates', 'work_reports'],
      canViewSensitiveKyc: false,
      canViewClientPayments: false,
      canViewCandidateFinance: false,
      canViewAuditLogs: false,
    };
  }

  // Note: A `staff_profiles` entry labeled `admin` without a verified Firebase `admin` custom claim
  // stays scoped to operational viewing only and NEVER gains super_admin or sensitive KYC rights.
  if (staffRole === 'admin' || staffRole === 'management') {
    return {
      authorized: true,
      roleKey: 'staff_admin_scoped',
      authoritySource: 'staff_profile',
      isSuperAdmin: false,
      isClaimAdmin: false,
      allowedModules: ['overview', 'candidates', 'hr_staff', 'work_reports', 'dataset_tasks', 'careers'],
      canViewSensitiveKyc: false,
      canViewClientPayments: false,
      canViewCandidateFinance: false,
      canViewAuditLogs: false,
    };
  }

  return {
    authorized: false,
    roleKey: staffRole || 'employee',
    authoritySource: 'staff_profile',
    isSuperAdmin: false,
    isClaimAdmin: false,
    allowedModules: [],
    canViewSensitiveKyc: false,
    canViewClientPayments: false,
    canViewCandidateFinance: false,
    canViewAuditLogs: false,
  };
}

function stripSensitiveCandidateFields(c = {}) {
  return {
    id: c.id || c.uid || '',
    uid: c.uid || c.id || '',
    candidateId: c.candidateId || '',
    fullName: c.fullName || '',
    email: c.email || '',
    mobile: c.mobileE164 || c.mobile || '',
    city: c.city || '',
    state: c.state || '',
    country: c.country || '',
    lifecycleState: c.lifecycleState || 'Registration Pending',
    assignedStaffUid: c.assignedStaffUid || c.assignedHrUid || '',
    assignedStaffName: c.assignedStaffName || c.assignedHrName || '',
    assignedProjectName: c.assignedProjectName || '',
    createdAtIso: c.createdAtIso || '',
    updatedAtIso: c.updatedAtIso || '',
  };
}

export async function handleStage7AdminCommandCenterRoutes({
  method,
  pathname,
  url,
  request,
  env,
  caller,
  firestore,
  now = new Date(),
  jsonResponse,
}) {
  if (!firestore?.configured) {
    return jsonResponse(
      { ok: false, status: 'FIRESTORE_NOT_CONFIGURED', message: 'Firestore backend is not configured.' },
      503,
      request,
      env
    );
  }

  const actor = await resolveCommandCenterActor(caller, firestore);
  if (!actor.authorized) {
    return jsonResponse(
      {
        ok: false,
        status: 'FORBIDDEN',
        message: 'Admin or authorized operational staff role is required.',
      },
      403,
      request,
      env
    );
  }

  const hasModule = (mod) => actor.allowedModules.includes(mod);

  // -------------------------------------------------------------------------
  // 1. GET /api/admin/command-center/permissions
  // -------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/command-center/permissions') {
    return jsonResponse(
      {
        ok: true,
        actor: {
          uid: caller.uid,
          email: caller.email || '',
          roleKey: actor.roleKey,
          authoritySource: actor.authoritySource,
          isSuperAdmin: actor.isSuperAdmin,
          isClaimAdmin: actor.isClaimAdmin,
          allowedModules: actor.allowedModules,
          canViewSensitiveKyc: actor.canViewSensitiveKyc,
          canViewClientPayments: actor.canViewClientPayments,
          canViewCandidateFinance: actor.canViewCandidateFinance,
          canViewAuditLogs: actor.canViewAuditLogs,
        },
      },
      200,
      request,
      env
    );
  }

  // -------------------------------------------------------------------------
  // 2. GET /api/admin/command-center/overview?range=all|7d|30d|90d
  // -------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/command-center/overview') {
    const range = String(url.searchParams.get('range') || 'all').toLowerCase();
    const cutoffIso = computeRangeCutoffIso(range, now);
    const nowIso = now.toISOString();

    const truncatedCollections = [];
    const capsApplied = {};

    /**
     * Loads documents with explicit truncation detection so KPIs NEVER silently
     * present a capped slice as a complete total. Uses `listAllDocs` (multi-page
     * nextPageToken pagination) when available on live Firestore REST, or probes
     * `limit + 1` on queryCollection mocks.
     */
    const safeLoadAll = async (col, maxDocs = 2000) => {
      capsApplied[col] = maxDocs;
      if (typeof firestore.listAllDocs === 'function') {
        try {
          const maxPages = Math.max(1, Math.ceil(maxDocs / 500));
          const res = await firestore.listAllDocs(col, { pageSize: Math.min(500, maxDocs), maxPages });
          if (res.truncated || res.docs.length > maxDocs) {
            truncatedCollections.push(col);
          }
          return res.docs.slice(0, maxDocs);
        } catch {
          return [];
        }
      }
      try {
        const rows = await firestore.queryCollection(col, { limit: maxDocs + 1 });
        if (rows.length > maxDocs) {
          truncatedCollections.push(col);
          return rows.slice(0, maxDocs);
        }
        return rows;
      } catch {
        return [];
      }
    };

    // Fetch ONLY collections the caller's role is permitted to see
    const [
      candidates,
      vendors,
      approvedVendors,
      corporateClients,
      corporateApps,
      datasetTasks,
      workReports,
      withdrawals,
      panVerifs,
      bankVerifs,
      inquiries,
      quotations,
      marketplaceDatasets,
      clientOrders,
      entitlements,
      meetings,
      careerApps,
    ] = await Promise.all([
      hasModule('candidates') ? safeLoadAll('candidates', 2500) : Promise.resolve([]),
      hasModule('corporate_clients') ? safeLoadAll('vendors', 1000) : Promise.resolve([]),
      hasModule('corporate_clients') ? safeLoadAll('approved_vendors', 1000) : Promise.resolve([]),
      hasModule('corporate_clients') ? safeLoadAll('corporate_clients', 1000) : Promise.resolve([]),
      hasModule('corporate_clients') ? safeLoadAll('corporate_applications', 1000) : Promise.resolve([]),
      hasModule('dataset_tasks') ? safeLoadAll('dataset_tasks', 1000) : Promise.resolve([]),
      hasModule('work_reports') ? safeLoadAll('work_reports', 2000) : Promise.resolve([]),
      actor.canViewCandidateFinance ? safeLoadAll('withdrawal_requests', 1500) : Promise.resolve([]),
      hasModule('kyc_verification') ? safeLoadAll('candidate_pan_verifications', 1500) : Promise.resolve([]),
      hasModule('kyc_verification') ? safeLoadAll('candidate_bank_verifications', 1500) : Promise.resolve([]),
      hasModule('marketplace_quotes') ? safeLoadAll('client_inquiries', 1000) : Promise.resolve([]),
      hasModule('marketplace_quotes') ? safeLoadAll('client_quotations', 1000) : Promise.resolve([]),
      hasModule('marketplace_quotes') ? safeLoadAll('marketplace_datasets', 1000) : Promise.resolve([]),
      actor.canViewClientPayments ? safeLoadAll('client_orders', 1500) : Promise.resolve([]),
      actor.canViewClientPayments ? safeLoadAll('dataset_entitlements', 1500) : Promise.resolve([]),
      hasModule('meetings_calendly') ? safeLoadAll('client_meetings', 1000) : Promise.resolve([]),
      hasModule('careers') ? safeLoadAll('career_applications', 1500) : Promise.resolve([]),
    ]);

    // When `candidates` exceeded the scan cap and `countCollection` is available (non-HR, range=all),
    // fetch exact server-side COUNT via Firestore Aggregation Query so totalCandidates is NEVER undercounted!
    let exactCandidateCountOverride = null;
    if (
      truncatedCollections.includes('candidates') &&
      actor.roleKey !== 'hr' &&
      range === 'all' &&
      typeof firestore.countCollection === 'function'
    ) {
      exactCandidateCountOverride = await firestore.countCollection('candidates').catch(() => null);
    }

    // Filter HR role strictly to their own assigned candidates
    const scopedCandidates =
      actor.roleKey === 'hr'
        ? candidates.filter((c) => c.assignedStaffUid === caller.uid || c.assignedHrUid === caller.uid)
        : candidates;
    const rangedCandidates = scopedCandidates.filter((c) => isWithinDateRange(c, cutoffIso));

    // Deduplicate vendors across `vendors` + `approved_vendors`
    const vendorIds = new Set();
    for (const v of [...vendors, ...approvedVendors]) {
      vendorIds.add(v.vendorUid || v.ownerUid || v.id);
    }

    const rangedReports = workReports.filter((r) => isWithinDateRange(r, cutoffIso));
    const pendingReports = rangedReports.filter((r) => {
      const st = String(r.approvalStatus || r.status || 'Pending').toLowerCase();
      return st !== 'approved' && st !== 'rejected';
    });
    const approvedWorkHours =
      Math.round(
        rangedReports
          .filter((r) => String(r.approvalStatus || r.status || '').toLowerCase() === 'approved')
          .reduce((sum, r) => sum + (Number(r.approvedHours ?? r.billableHours ?? 0) || 0), 0) * 100
      ) / 100;

    const kpis = {
      // Candidate metrics (exact parity with candidateDirectoryHelper.js)
      totalCandidates: exactCandidateCountOverride !== null ? exactCandidateCountOverride : rangedCandidates.length,
      pendingVerificationCandidates: rangedCandidates.filter(isPendingCandidate).length,
      verifiedCandidates: rangedCandidates.filter(isVerifiedCandidate).length,
      activeCandidates: rangedCandidates.filter(isVerifiedCandidate).length,
      rejectedSuspendedCandidates: rangedCandidates.filter(isRejectedOrSuspendedCandidate).length,
      assignedCandidates: rangedCandidates.filter(isAssignedCandidate).length,
      unassignedCandidates: rangedCandidates.filter((c) => !isAssignedCandidate(c)).length,

      // Partners & Corporate (null if role lacks module permission — never fabricated!)
      totalVendors: hasModule('corporate_clients') ? vendorIds.size : null,
      totalCorporateClients: hasModule('corporate_clients') ? corporateClients.length : null,
      pendingCorporateApprovals: hasModule('corporate_clients')
        ? corporateApps.filter((a) => ['PENDING', 'UNDER_REVIEW', 'SUBMITTED'].includes(String(a.status || '').toUpperCase())).length
        : null,

      // Dataset Tasks & Work Reports
      activeDatasetTasks: hasModule('dataset_tasks')
        ? datasetTasks.filter((t) => String(t.status || '').toUpperCase() === 'ACTIVE').length
        : null,
      workReportsAwaitingApproval: hasModule('work_reports') ? pendingReports.length : null,
      approvedWorkHours: hasModule('work_reports') ? approvedWorkHours : null,

      // Stage 6 Candidate Finance & KYC (null if unauthorized)
      pendingCandidateWithdrawals: actor.canViewCandidateFinance
        ? withdrawals.filter((w) => ['Requested', 'Under Review'].includes(String(w.status || ''))).length
        : null,
      failedCandidatePayouts: actor.canViewCandidateFinance
        ? withdrawals.filter((w) => String(w.status || '') === 'Failed').length
        : null,
      pendingPanVerifications: hasModule('kyc_verification')
        ? panVerifs.filter((p) => ['Pending', 'UnderReview', 'VerificationFailed'].includes(String(p.status || ''))).length
        : null,
      pendingBankVerifications: hasModule('kyc_verification')
        ? bankVerifs.filter((b) => ['Pending', 'UnderReview', 'VerificationFailed'].includes(String(b.status || ''))).length
        : null,

      // Stage 4 Marketplace & Calendly (null if unauthorized)
      openClientInquiries: hasModule('marketplace_quotes')
        ? inquiries.filter((i) => !['Closed', 'Converted', 'Rejected'].includes(String(i.status || ''))).length
        : null,
      quotationsAwaitingAction: hasModule('marketplace_quotes')
        ? quotations.filter((q) => ['Sent', 'UnderReview', 'ClarificationRequested'].includes(String(q.status || ''))).length
        : null,
      activeMarketplaceDatasets: hasModule('marketplace_quotes')
        ? marketplaceDatasets.filter((d) => String(d.status || '') === 'Published').length
        : null,
      upcomingMeetings: hasModule('meetings_calendly')
        ? meetings.filter((m) => String(m.status || '').toUpperCase() === 'SCHEDULED' && String(m.startTimeUtc || '') >= nowIso).length
        : null,

      // Stage 5 Client Payments & Entitlements (null if unauthorized)
      pendingClientPayments: actor.canViewClientPayments
        ? clientOrders.filter((o) => ['Created', 'Pending', 'Authorized'].includes(String(o.paymentStatus || ''))).length
        : null,
      activeDatasetEntitlements: actor.canViewClientPayments
        ? entitlements.filter((e) => String(e.status || '') === 'Active').length
        : null,

      // Stage 3 Careers
      careersApplicationsAwaitingReview: hasModule('careers')
        ? careerApps.filter((a) => ['New', 'Applied', 'Under Review', 'Screening'].includes(String(a.status || ''))).length
        : null,
    };

    return jsonResponse(
      {
        ok: true,
        range,
        cutoffIso,
        roleKey: actor.roleKey,
        generatedAtIso: nowIso,
        completeness: {
          complete: truncatedCollections.length === 0,
          truncatedCollections,
          exactCandidateCountViaAggregation: exactCandidateCountOverride !== null,
          capsApplied,
        },
        kpis,
      },
      200,
      request,
      env
    );
  }

  // -------------------------------------------------------------------------
  // 3. GET /api/admin/command-center/candidates (Server-Side Paginated Directory)
  // -------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/command-center/candidates') {
    if (!hasModule('candidates')) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Candidates module access denied.' }, 403, request, env);
    }

    const view = String(url.searchParams.get('view') || 'ALL').toUpperCase();
    const assignmentFilter = String(url.searchParams.get('assignmentFilter') || 'ALL').toUpperCase();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();

    const CANDIDATE_SCAN_CAP = 2500;
    let raw = [];
    let truncated = false;
    if (typeof firestore.listAllDocs === 'function') {
      const res = await firestore.listAllDocs('candidates', { pageSize: 500, maxPages: 5 }).catch(() => ({ docs: [], truncated: false }));
      raw = res.docs || [];
      truncated = Boolean(res.truncated);
    } else {
      const probe = await firestore.queryCollection('candidates', { limit: CANDIDATE_SCAN_CAP + 1 }).catch(() => []);
      truncated = probe.length > CANDIDATE_SCAN_CAP;
      raw = probe.slice(0, CANDIDATE_SCAN_CAP);
    }
    const scoped =
      actor.roleKey === 'hr'
        ? raw.filter((c) => c.assignedStaffUid === caller.uid || c.assignedHrUid === caller.uid)
        : raw;

    const filtered = scoped
      .filter((c) => {
        if (view === 'PENDING_VERIFICATION' && !isPendingCandidate(c)) return false;
        if (view === 'VERIFIED' && !isVerifiedCandidate(c)) return false;
        if (view === 'REJECTED_SUSPENDED' && !isRejectedOrSuspendedCandidate(c)) return false;
        const assigned = isAssignedCandidate(c);
        if (assignmentFilter === 'ASSIGNED' && !assigned) return false;
        if (assignmentFilter === 'UNASSIGNED' && assigned) return false;
        if (search) {
          const hay = `${c.fullName || ''} ${c.email || ''} ${c.mobile || ''} ${c.city || ''} ${c.state || ''} ${c.candidateId || ''} ${c.uid || c.id || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aIso = a.createdAtIso || a.updatedAtIso || '';
        const bIso = b.createdAtIso || b.updatedAtIso || '';
        if (!aIso && bIso) return -1;
        if (aIso && !bIso) return 1;
        return String(bIso).localeCompare(String(aIso));
      })
      .map(stripSensitiveCandidateFields);

    const paged = paginate(filtered, url.searchParams.get('page'), url.searchParams.get('pageSize'));
    return jsonResponse(
      {
        ok: true,
        completeness: {
          complete: !truncated,
          truncated,
          scanCap: CANDIDATE_SCAN_CAP,
        },
        counts: {
          all: scoped.length,
          pendingVerification: scoped.filter(isPendingCandidate).length,
          verified: scoped.filter(isVerifiedCandidate).length,
          rejectedSuspended: scoped.filter(isRejectedOrSuspendedCandidate).length,
          assigned: scoped.filter(isAssignedCandidate).length,
          unassigned: scoped.filter((c) => !isAssignedCandidate(c)).length,
        },
        ...paged,
      },
      200,
      request,
      env
    );
  }

  // -------------------------------------------------------------------------
  // 4. GET /api/admin/command-center/search?q=... (Permission-Aware Search)
  // -------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/command-center/search') {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    if (q.length < 2) {
      return jsonResponse({ ok: true, query: q, results: [] }, 200, request, env);
    }

    const results = [];
    const pushLimited = (arr, limitPerGroup = 6) => {
      for (const item of arr.slice(0, limitPerGroup)) results.push(item);
    };

    if (hasModule('candidates')) {
      const cands = await firestore.queryCollection('candidates', { limit: 400 }).catch(() => []);
      const scoped =
        actor.roleKey === 'hr'
          ? cands.filter((c) => c.assignedStaffUid === caller.uid || c.assignedHrUid === caller.uid)
          : cands;
      pushLimited(
        scoped
          .filter((c) => `${c.fullName || ''} ${c.email || ''} ${c.candidateId || ''} ${c.city || ''}`.toLowerCase().includes(q))
          .map((c) => ({
            module: 'candidates',
            targetTab: 'candidates',
            id: c.uid || c.id,
            title: c.fullName || c.email || c.id,
            subtitle: `${c.email || ''} • ${c.lifecycleState || 'Registration Pending'}`,
          }))
      );
    }

    if (hasModule('hr_staff')) {
      const staff = await firestore.queryCollection('staff_profiles', { limit: 200 }).catch(() => []);
      pushLimited(
        staff
          .filter((s) => `${s.fullName || ''} ${s.email || ''} ${s.designation || ''} ${s.staffRole || ''}`.toLowerCase().includes(q))
          .map((s) => ({
            module: 'hr_staff',
            targetTab: 'staff',
            id: s.uid || s.id,
            title: s.fullName || s.email || s.id,
            subtitle: `${s.designation || s.staffRole} • ${s.status || 'ACTIVE'}`,
          }))
      );
    }

    if (hasModule('marketplace_quotes')) {
      const inqs = await firestore.queryCollection('client_inquiries', { limit: 200 }).catch(() => []);
      pushLimited(
        inqs
          .filter((i) => `${i.inquiryRef || ''} ${i.organization || ''} ${i.contactPerson || ''} ${i.categoryName || ''}`.toLowerCase().includes(q))
          .map((i) => ({
            module: 'marketplace_quotes',
            targetTab: 'marketplace-ops',
            targetSubTab: 'inquiries',
            id: i.id,
            title: `${i.inquiryRef || i.id} — ${i.organization || ''}`,
            subtitle: `${i.categoryName || ''} • ${i.status || 'New'}`,
          }))
      );
    }

    if (actor.canViewCandidateFinance) {
      const wds = await firestore.queryCollection('withdrawal_requests', { limit: 200 }).catch(() => []);
      pushLimited(
        wds
          .filter((w) => `${w.id || ''} ${w.candidateName || ''} ${w.status || ''} ${w.paymentReference || ''}`.toLowerCase().includes(q))
          .map((w) => ({
            module: 'candidate_finance',
            targetTab: 'finance',
            targetSubTab: 'withdrawals',
            id: w.id,
            title: `Withdrawal ${String(w.id).slice(0, 12)} — ${w.candidateName || w.candidateUid}`,
            subtitle: `INR ${w.amountInr || 0} • ${w.status || 'Requested'}`,
          }))
      );
    }

    if (actor.canViewClientPayments) {
      const orders = await firestore.queryCollection('client_orders', { limit: 200 }).catch(() => []);
      pushLimited(
        orders
          .filter((o) => `${o.orderRef || ''} ${o.id || ''} ${o.organization || ''} ${o.paymentStatus || ''}`.toLowerCase().includes(q))
          .map((o) => ({
            module: 'orders_payments',
            targetTab: 'payments-access',
            targetSubTab: 'orders',
            id: o.id,
            title: `${o.orderRef || o.id} — ${o.organization || ''}`,
            subtitle: `${o.currency || 'INR'} • ${o.paymentStatus || 'Created'}`,
          }))
      );
    }

    if (hasModule('careers')) {
      const apps = await firestore.queryCollection('career_applications', { limit: 200 }).catch(() => []);
      pushLimited(
        apps
          .filter((a) => `${a.applicationRef || ''} ${a.fullName || ''} ${a.email || ''} ${a.jobTitle || ''}`.toLowerCase().includes(q))
          .map((a) => ({
            module: 'careers',
            targetTab: 'careers',
            targetSubTab: 'applications',
            id: a.id,
            title: `${a.fullName || a.applicationRef} — ${a.jobTitle || ''}`,
            subtitle: `${a.status || 'New'}`,
          }))
      );
    }

    return jsonResponse(
      { ok: true, query: q, roleKey: actor.roleKey, results },
      200,
      request,
      env
    );
  }

  // -------------------------------------------------------------------------
  // 5. GET /api/admin/command-center/audit-logs (Read-Only Unified Aggregator)
  // -------------------------------------------------------------------------
  if (method === 'GET' && pathname === '/api/admin/command-center/audit-logs') {
    if (!actor.canViewAuditLogs) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Audit log access denied for your role.' }, 403, request, env);
    }

    const moduleFilter = String(url.searchParams.get('module') || 'ALL').toLowerCase();
    const actorFilter = String(url.searchParams.get('actor') || '').trim().toLowerCase();
    const actionFilter = String(url.searchParams.get('action') || '').trim().toLowerCase();
    const searchFilter = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const fromDate = String(url.searchParams.get('from') || '').trim();
    const toDate = String(url.searchParams.get('to') || '').trim();

    const sources = [
      { key: 'platform', col: 'platform_activity_logs', allowed: actor.isSuperAdmin || actor.isClaimAdmin },
      { key: 'security', col: 'audit_logs', allowed: actor.isSuperAdmin || actor.isClaimAdmin },
      { key: 'candidate_finance', col: 'candidate_finance_audit_logs', allowed: actor.canViewCandidateFinance },
      { key: 'client_payments', col: 'payment_audit_logs', allowed: actor.canViewClientPayments },
      { key: 'marketplace', col: 'marketplace_audit_logs', allowed: hasModule('marketplace_quotes') },
      { key: 'careers', col: 'career_application_audit_logs', allowed: hasModule('careers') },
    ].filter((s) => s.allowed && (moduleFilter === 'all' || moduleFilter === s.key));

    const batches = await Promise.all(
      sources.map(async (s) => {
        const docs = await firestore.queryCollection(s.col, { limit: 120 }).catch(() => []);
        return docs.map((d) => ({
          id: `${s.key}:${d.id || d.logId || ''}`,
          module: s.key,
          sourceCollection: s.col,
          action: String(d.action || d.eventType || 'EVENT'),
          actorUid: String(d.actorUid || ''),
          actorEmail: String(d.actorEmail || d.actorUid || 'system'),
          actorRole: String(d.actorRole || ''),
          targetRecord: d.targetCollection
            ? `${d.targetCollection}/${d.targetId || ''}`
            : String(d.targetId || d.withdrawalId || d.orderId || d.jobId || '—'),
          summary: String(d.summary || d.details || d.message || ''),
          result: String(d.result || d.status || 'RECORDED'),
          createdAtIso: extractIso(d),
        }));
      })
    );

    const merged = batches
      .flat()
      .filter((entry) => {
        if (actorFilter && !`${entry.actorEmail} ${entry.actorUid}`.toLowerCase().includes(actorFilter)) return false;
        if (actionFilter && !entry.action.toLowerCase().includes(actionFilter)) return false;
        const ymd = entry.createdAtIso ? entry.createdAtIso.slice(0, 10) : '';
        if (fromDate && (!ymd || ymd < fromDate)) return false;
        if (toDate && (!ymd || ymd > toDate)) return false;
        if (searchFilter) {
          const hay = `${entry.module} ${entry.action} ${entry.actorEmail} ${entry.targetRecord} ${entry.summary} ${entry.result}`.toLowerCase();
          if (!hay.includes(searchFilter)) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.createdAtIso).localeCompare(String(a.createdAtIso)));

    const paged = paginate(merged, url.searchParams.get('page'), url.searchParams.get('pageSize'));
    return jsonResponse({ ok: true, ...paged }, 200, request, env);
  }

  return null;
}
