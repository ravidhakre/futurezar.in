/**
 * FutureZar — Server-Authoritative Legal, Agreements & Compliance Governance Engine
 *
 * Covers:
 * - Agreement Templates, Visual Designer Payloads, Versioning & Immutability
 * - Agreement Execution, Snapshots, Acceptance Records, Renewals & Amendments
 * - Legal Policies & Multi-Portal Version Management
 * - DPDP Act & Data Protection Registers (Requests, Consents, Processing, Retention, Breaches, Notices, Evidence)
 * - Centralized Grievance & Legal Notice Management (with read-only references to existing `support_tickets`)
 * - Compliance Monitoring & Calendar computed strictly from real stored dates
 *
 * Security & Compliance Invariants:
 * 1. Reuses existing Firestore collections (`agreement_templates`, `agreement_versions`,
 *    `candidate_agreement_acceptances`, `agreement_admin_history`, `support_tickets`, `platform_activity_logs`).
 * 2. Strict RBAC enforced server-side: sensitive legal documents are NOT visible to all staff by default.
 * 3. Published agreement versions and accepted/signed executions are strictly IMMUTABLE (`409`).
 * 4. Editing a published agreement or policy ALWAYS creates a new Draft version — never auto-publishes.
 * 5. Never fabricates legal compliance certifications, deadlines, metrics, or legally binding e-signatures.
 * 6. Every create/update/publish/approve/send/accept/resolve action appends an immutable audit log.
 */

export const AGREEMENT_CATEGORIES = [
  'Client Agreements',
  'Vendor Agreements',
  'Partner Agreements',
  'Customer Agreements',
  'Staff / Employee Agreements',
  'Candidate Agreements',
  'NDA & Confidentiality Agreements',
  'Data Processing Agreements (DPA)',
  'Custom Agreements',
];

export const AGREEMENT_DYNAMIC_VARIABLES = [
  { key: 'company_name', label: 'Company Name', sample: 'Kickstart Vision to Reality Pvt. Ltd. (FutureZar)' },
  { key: 'client_name', label: 'Client Name', sample: 'Acme Robotics Pvt. Ltd.' },
  { key: 'vendor_name', label: 'Vendor Name', sample: 'Apex Data Partners LLP' },
  { key: 'candidate_name', label: 'Candidate Name', sample: 'Aarav Sharma' },
  { key: 'registered_address', label: 'Registered Address', sample: 'Bengaluru, Karnataka, India' },
  { key: 'agreement_date', label: 'Agreement Date', sample: '2026-12-29' },
  { key: 'effective_date', label: 'Effective Date', sample: '2027-01-01' },
  { key: 'payment_terms', label: 'Payment Terms', sample: 'Net 15 days from verified invoice' },
  { key: 'project_name', label: 'Project Name', sample: 'Multimodal Household AI Dataset' },
  { key: 'authorized_signatory', label: 'Authorized Signatory', sample: 'Director — FutureZar Operations' },
];

export const LEGAL_POLICY_TYPES = [
  'Privacy Policy',
  'Terms & Conditions',
  'Website Terms of Use',
  'Cookie Policy',
  'Refund & Cancellation Policy',
  'Data Retention Policy',
  'Information Security Policy',
  'Acceptable Use Policy',
  'Vendor Policy',
  'Client Policy',
  'Candidate Policy',
  'Staff Policy',
];

export const POLICY_TARGET_PORTALS = [
  'Public Website',
  'Candidate Portal',
  'Client Portal',
  'Vendor Portal',
  'Staff Portal',
];

export const DPDP_SECTIONS = Object.freeze({
  requests: 'dpdp_data_requests',
  consents: 'dpdp_consent_records',
  processing: 'dpdp_processing_register',
  retention: 'dpdp_retention_register',
  breaches: 'dpdp_breach_register',
  notices: 'dpdp_privacy_notices',
  evidence: 'dpdp_compliance_evidence',
});

export const GRIEVANCE_CATEGORIES = [
  'Customer Grievances',
  'Candidate Grievances',
  'Vendor Grievances',
  'Staff Grievances',
  'Privacy / Data Protection Complaints',
  'Legal Notices',
  'Dispute Records',
];

const IMMUTABLE_VERSION_STATUSES = new Set(['PUBLISHED', 'ARCHIVED']);
const IMMUTABLE_EXECUTION_STATUSES = new Set(['ACCEPTED', 'SIGNED']);

function cleanStr(val, max = 500) {
  return String(val ?? '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/javascript:/gi, '')
    .trim()
    .slice(0, max);
}

function cleanLongText(val, max = 25000) {
  return String(val ?? '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/javascript:/gi, '')
    .trim()
    .slice(0, max);
}

function cleanDate(val) {
  const s = String(val || '').trim();
  if (!s) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function sanitizeLogoUrl(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.startsWith('data:image/png;base64,') || s.startsWith('data:image/jpeg;base64,') || s.startsWith('data:image/webp;base64,')) {
    return s.length <= 210_000 ? s : '';
  }
  if (/^https:\/\//i.test(s) && s.length <= 1024) return s;
  return '';
}

function sanitizeTable(rawTable) {
  if (!rawTable || typeof rawTable !== 'object') return null;
  const headers = Array.isArray(rawTable.headers)
    ? rawTable.headers.slice(0, 8).map((h) => cleanStr(h, 120))
    : [];
  const rows = Array.isArray(rawTable.rows)
    ? rawTable.rows.slice(0, 30).map((row) =>
        Array.isArray(row) ? row.slice(0, 8).map((cell) => cleanStr(cell, 300)) : []
      )
    : [];
  if (headers.length === 0 && rows.length === 0) return null;
  return { headers, rows };
}

function sanitizeClauses(rawClauses = []) {
  if (!Array.isArray(rawClauses)) return [];
  return rawClauses.slice(0, 60).map((c, idx) => ({
    id: cleanStr(c?.id || `CL-${idx + 1}`, 40),
    sectionNumber: cleanStr(c?.sectionNumber || String(idx + 1), 24),
    heading: cleanStr(c?.heading || '', 200),
    body: cleanLongText(c?.body || '', 8000),
    table: sanitizeTable(c?.table),
    order: idx + 1,
  }));
}

function sanitizeSignatureBlocks(rawBlocks = []) {
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) {
    return [
      { id: 'sig-1', partyLabel: 'For FutureZar (Company)', signatoryName: '{{authorized_signatory}}', title: 'Authorized Signatory', requireDate: true },
      { id: 'sig-2', partyLabel: 'Counterparty', signatoryName: '{{client_name}}', title: 'Authorized Representative', requireDate: true },
    ];
  }
  return rawBlocks.slice(0, 6).map((b, idx) => ({
    id: cleanStr(b?.id || `sig-${idx + 1}`, 30),
    partyLabel: cleanStr(b?.partyLabel || `Party ${idx + 1}`, 120),
    signatoryName: cleanStr(b?.signatoryName || '', 160),
    title: cleanStr(b?.title || '', 120),
    requireDate: b?.requireDate !== false,
  }));
}

export function renderAgreementVariables(text = '', variables = {}) {
  const map = variables && typeof variables === 'object' ? variables : {};
  return String(text || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    const val = map[key];
    return val !== undefined && val !== null && String(val).trim() !== '' ? String(val) : match;
  });
}

function bumpVersionNumber(current = '1.0', mode = 'minor') {
  const [majRaw, minRaw] = String(current || '1.0').split('.');
  const maj = Number.isFinite(Number(majRaw)) ? Number(majRaw) : 1;
  const min = Number.isFinite(Number(minRaw)) ? Number(minRaw) : 0;
  return mode === 'major' ? `${maj + 1}.0` : `${maj}.${min + 1}`;
}

/**
 * Authoritative RBAC resolution for Legal, Agreements & Compliance Center.
 * Sensitive legal documents are NEVER exposed to ordinary staff roles by default.
 */
export async function resolveLegalCallerAccess({ caller, firestore }) {
  const role = String(caller?.role || '').trim().toLowerCase();
  if (role === 'super_admin') {
    return {
      allowed: true,
      canApprove: true,
      canPublish: true,
      canEdit: true,
      canManageGrievances: true,
      canManageDpdp: true,
      effectiveRole: 'super_admin',
    };
  }
  if (role === 'legal_compliance_manager') {
    return {
      allowed: true,
      canApprove: true,
      canPublish: true,
      canEdit: true,
      canManageGrievances: true,
      canManageDpdp: true,
      effectiveRole: 'legal_compliance_manager',
    };
  }
  if (role === 'admin' || role === 'management') {
    return {
      allowed: true,
      canApprove: true,
      canPublish: false, // Super Admin or Legal Manager required for final legal publication unless explicitly granted
      canEdit: true,
      canManageGrievances: true,
      canManageDpdp: true,
      effectiveRole: 'admin',
    };
  }

  // Check explicit scoped permissions on `staff_members/{uid}` (never granted by default!)
  if (caller?.uid && firestore) {
    const staffDoc = await firestore.getDoc('staff_members', caller.uid).catch(() => null);
    if (staffDoc && String(staffDoc.status || '').toUpperCase() === 'ACTIVE') {
      const perms = Array.isArray(staffDoc.permissions) ? staffDoc.permissions : [];
      const staffRole = String(staffDoc.staffRole || staffDoc.role || '').toLowerCase();
      if (staffRole === 'legal_compliance_manager') {
        return {
          allowed: true,
          canApprove: true,
          canPublish: true,
          canEdit: true,
          canManageGrievances: true,
          canManageDpdp: true,
          effectiveRole: 'legal_compliance_manager',
        };
      }
      const hasLegalView = perms.includes('legal.view') || perms.includes('legal.manage');
      if (hasLegalView) {
        return {
          allowed: true,
          canApprove: perms.includes('legal.approve'),
          canPublish: perms.includes('legal.publish'),
          canEdit: perms.includes('legal.manage') || perms.includes('legal.edit'),
          canManageGrievances: perms.includes('legal.grievances') || perms.includes('legal.manage'),
          canManageDpdp: perms.includes('legal.dpdp') || perms.includes('legal.manage'),
          effectiveRole: staffRole || role,
        };
      }
    }
  }

  return {
    allowed: false,
    canApprove: false,
    canPublish: false,
    canEdit: false,
    canManageGrievances: false,
    canManageDpdp: false,
    effectiveRole: role || 'unauthorized',
  };
}

async function appendLegalAudit({
  firestore,
  caller,
  action,
  targetCollection,
  targetId,
  summary,
  metadata = {},
  now,
  alsoWriteAgreementHistory = false,
}) {
  const nowIso = now.toISOString();
  const id = `leg_aud_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry = {
    action: String(action),
    module: 'legal_compliance',
    actorUid: caller.uid,
    actorEmail: caller.email,
    targetCollection: String(targetCollection || 'legal_governance'),
    targetId: String(targetId || ''),
    summary: cleanStr(summary, 400),
    metadata,
    createdAtIso: nowIso,
  };
  await firestore.setDoc('platform_activity_logs', id, entry).catch(() => {});
  if (alsoWriteAgreementHistory) {
    await firestore.setDoc('agreement_admin_history', id, entry).catch(() => {});
  }
  return { id, ...entry };
}

function daysBetween(fromDate, isoDateStr) {
  if (!isoDateStr) return null;
  const targetMs = Date.parse(isoDateStr);
  if (!Number.isFinite(targetMs)) return null;
  return Math.ceil((targetMs - fromDate.getTime()) / 86400_000);
}

/**
 * Handles all `/api/admin/legal/*` routes.
 */
export async function handleLegalGovernanceRoutes({
  method,
  pathname,
  url,
  request,
  env,
  deps = {},
  caller,
  firestore,
  jsonResponse,
  parseBoundedJsonBody,
}) {
  if (!pathname.startsWith('/api/admin/legal')) return null;

  const access = await resolveLegalCallerAccess({ caller, firestore });
  if (!access.allowed) {
    return jsonResponse(
      {
        ok: false,
        status: 'FORBIDDEN',
        message: 'Authorized Legal, Compliance, or Super Admin permissions are required to access Legal Governance.',
      },
      403,
      request,
      env
    );
  }

  const now = deps.now instanceof Date ? deps.now : new Date();
  const nowIso = now.toISOString();

  // ==========================================================================
  // 1. GET /api/admin/legal/overview
  //    Aggregates ONLY actual stored records & real calendar deadlines.
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/legal/overview') {
    const [
      templates,
      versions,
      executions,
      legacyCandidateAcceptances,
      policies,
      policyVersions,
      dpdpRequests,
      dpdpConsents,
      dpdpBreaches,
      dpdpEvidence,
      grievances,
      auditLogs,
    ] = await Promise.all([
      firestore.queryCollection('agreement_templates', { limit: 150 }).catch(() => []),
      firestore.queryCollection('agreement_versions', { limit: 250 }).catch(() => []),
      firestore.queryCollection('agreement_executions', { limit: 250 }).catch(() => []),
      firestore.queryCollection('candidate_agreement_acceptances', { limit: 250 }).catch(() => []),
      firestore.queryCollection('legal_policies', { limit: 100 }).catch(() => []),
      firestore.queryCollection('legal_policy_versions', { limit: 200 }).catch(() => []),
      firestore.queryCollection('dpdp_data_requests', { limit: 150 }).catch(() => []),
      firestore.queryCollection('dpdp_consent_records', { limit: 150 }).catch(() => []),
      firestore.queryCollection('dpdp_breach_register', { limit: 100 }).catch(() => []),
      firestore.queryCollection('dpdp_compliance_evidence', { limit: 150 }).catch(() => []),
      firestore.queryCollection('legal_grievances', { limit: 150 }).catch(() => []),
      firestore.queryCollection('platform_activity_logs', { limit: 200 }).catch(() => []),
    ]);

    const calendarItems = [];

    // Real agreement expiry alerts (within 45 days or already expired)
    for (const ex of executions || []) {
      if (ex.expiryDate && !['ARCHIVED', 'REJECTED'].includes(ex.status)) {
        const days = daysBetween(now, ex.expiryDate);
        if (days !== null && days <= 45) {
          calendarItems.push({
            id: `cal_agr_${ex.id}`,
            type: 'AGREEMENT_EXPIRY',
            title: `${ex.agreementTitle || 'Agreement'} — ${ex.partyName || ex.partyEmail || 'Counterparty'}`,
            dueDate: ex.expiryDate,
            daysRemaining: days,
            severity: days < 0 ? 'overdue' : days <= 14 ? 'urgent' : 'upcoming',
            status: ex.status,
            targetId: ex.id,
          });
        }
      }
    }

    // Real policy review reminders (nextReviewDate within 45 days)
    for (const pol of policies || []) {
      if (pol.nextReviewDate && pol.status !== 'ARCHIVED') {
        const days = daysBetween(now, pol.nextReviewDate);
        if (days !== null && days <= 45) {
          calendarItems.push({
            id: `cal_pol_${pol.id}`,
            type: 'POLICY_REVIEW',
            title: `Policy Review: ${pol.title || pol.policyType}`,
            dueDate: pol.nextReviewDate,
            daysRemaining: days,
            severity: days < 0 ? 'overdue' : days <= 14 ? 'urgent' : 'upcoming',
            status: pol.status,
            targetId: pol.id,
          });
        }
      }
    }

    // Real DPDP Data Request deadlines
    for (const req of dpdpRequests || []) {
      if (req.deadlineDate && !['RESOLVED', 'CLOSED', 'REJECTED'].includes(req.status)) {
        const days = daysBetween(now, req.deadlineDate);
        calendarItems.push({
          id: `cal_dpdp_${req.id}`,
          type: 'DPDP_DEADLINE',
          title: `DPDP ${req.requestType || 'Request'}: ${req.requesterName || req.requesterEmail || req.id}`,
          dueDate: req.deadlineDate,
          daysRemaining: days,
          severity: days !== null && days < 0 ? 'overdue' : days !== null && days <= 7 ? 'urgent' : 'upcoming',
          status: req.status,
          targetId: req.id,
        });
      }
    }

    // Real Grievance & Legal Notice deadlines
    for (const grv of grievances || []) {
      if (grv.dueDate && !['RESOLVED', 'CLOSED'].includes(grv.status)) {
        const days = daysBetween(now, grv.dueDate);
        calendarItems.push({
          id: `cal_grv_${grv.id}`,
          type: 'GRIEVANCE_DEADLINE',
          title: `${grv.category || 'Grievance'}: ${grv.subject || grv.id}`,
          dueDate: grv.dueDate,
          daysRemaining: days,
          severity: days !== null && days < 0 ? 'overdue' : days !== null && days <= 7 ? 'urgent' : 'upcoming',
          status: grv.status,
          targetId: grv.id,
        });
      }
    }

    calendarItems.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));

    const legalAuditTrail = (auditLogs || [])
      .filter((l) => l.module === 'legal_compliance' || String(l.action || '').startsWith('LEGAL_') || String(l.action || '').startsWith('AGREEMENT_') || String(l.action || '').startsWith('DPDP_') || String(l.action || '').startsWith('GRIEVANCE_') || String(l.action || '').startsWith('POLICY_'))
      .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')))
      .slice(0, 80);

    const openGrievances = (grievances || []).filter((g) => !['RESOLVED', 'CLOSED'].includes(g.status)).length;
    const openDpdpRequests = (dpdpRequests || []).filter((r) => !['RESOLVED', 'CLOSED', 'REJECTED'].includes(r.status)).length;
    const awaitingSignatures = (executions || []).filter((e) => ['SENT', 'AWAITING_ACCEPTANCE'].includes(e.status)).length;
    const acceptedTotal =
      (executions || []).filter((e) => ['ACCEPTED', 'SIGNED'].includes(e.status)).length +
      (legacyCandidateAcceptances || []).length;

    return jsonResponse(
      {
        ok: true,
        permissions: access,
        capabilities: {
          agreementBuilder: true,
          policyManagement: true,
          dpdpRegisters: true,
          grievanceManagement: true,
          verifiedExternalESignProviderConfigured: false,
          externalESignNote:
            'Built-in acceptance captures electronic acknowledgment records only. Legally valid cryptographic e-signatures require configuring a verified signing provider (e.g., Aadhaar eSign / DocuSign / Zoho Sign).',
        },
        summary: {
          agreementTemplatesCount: (templates || []).length,
          publishedTemplatesCount: (templates || []).filter((t) => t.status === 'PUBLISHED').length,
          agreementVersionsCount: (versions || []).length,
          awaitingSignaturesCount: awaitingSignatures,
          acceptedAgreementsCount: acceptedTotal,
          policiesCount: (policies || []).length,
          publishedPoliciesCount: (policies || []).filter((p) => p.status === 'PUBLISHED').length,
          policyVersionsCount: (policyVersions || []).length,
          openDpdpRequestsCount: openDpdpRequests,
          consentRecordsCount: (dpdpConsents || []).length,
          breachRecordsCount: (dpdpBreaches || []).length,
          complianceEvidenceCount: (dpdpEvidence || []).length,
          openGrievancesCount: openGrievances,
          totalGrievancesCount: (grievances || []).length,
        },
        calendar: calendarItems,
        evidenceRepository: (dpdpEvidence || []).sort((a, b) =>
          String(b.updatedAtIso || b.createdAtIso || '').localeCompare(String(a.updatedAtIso || a.createdAtIso || ''))
        ),
        auditTrail: legalAuditTrail,
      },
      200,
      request,
      env
    );
  }

  // ==========================================================================
  // 2. AGREEMENT TEMPLATES & VERSIONING (`/api/admin/legal/agreements*`)
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/legal/agreements') {
    const [templates, versions, history] = await Promise.all([
      firestore.queryCollection('agreement_templates', { limit: 200 }).catch(() => []),
      firestore.queryCollection('agreement_versions', { limit: 400 }).catch(() => []),
      firestore.queryCollection('agreement_admin_history', { limit: 150 }).catch(() => []),
    ]);
    return jsonResponse(
      {
        ok: true,
        categories: AGREEMENT_CATEGORIES,
        dynamicVariables: AGREEMENT_DYNAMIC_VARIABLES,
        templates: (templates || []).sort((a, b) => String(b.updatedAtIso || b.updatedAt || '').localeCompare(String(a.updatedAtIso || a.updatedAt || ''))),
        versions: (versions || []).sort((a, b) => Number(b.versionSequence || 0) - Number(a.versionSequence || 0)),
        history: (history || []).sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))),
      },
      200,
      request,
      env
    );
  }

  // Create new Agreement Template + Draft v1.0
  if (method === 'POST' && pathname === '/api/admin/legal/agreements') {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 260_000)) || {};
    const title = cleanStr(body.title, 200);
    const category = AGREEMENT_CATEGORIES.includes(body.category) ? body.category : 'Custom Agreements';
    const preamble = cleanLongText(body.preamble || body.contentBody || '', 15000);
    const clauses = sanitizeClauses(body.clauses);

    if (title.length < 3) {
      return jsonResponse({ ok: false, status: 'INVALID_TITLE', message: 'Agreement title must be at least 3 characters.' }, 400, request, env);
    }
    if (clauses.length === 0 && !preamble) {
      return jsonResponse({ ok: false, status: 'CONTENT_REQUIRED', message: 'Add at least one clause or introduction section before saving.' }, 400, request, env);
    }

    const agreementId = `AGR-${now.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const versionId = `${agreementId}_v1_0`;

    const designConfig = {
      companyLogoUrl: sanitizeLogoUrl(body.design?.companyLogoUrl),
      headerText: cleanStr(body.design?.headerText || '', 240),
      footerText: cleanStr(body.design?.footerText || '', 240),
      numberingStyle: ['numeric', 'section', 'article'].includes(body.design?.numberingStyle)
        ? body.design.numberingStyle
        : 'numeric',
      signatureBlocks: sanitizeSignatureBlocks(body.design?.signatureBlocks),
    };

    const partyDetails = {
      applicableRole: cleanStr(body.partyDetails?.applicableRole || '', 60),
      defaultJurisdiction: cleanStr(body.partyDetails?.defaultJurisdiction || '', 160),
      governingLaw: cleanStr(body.partyDetails?.governingLaw || '', 160),
      projectScope: cleanStr(body.partyDetails?.projectScope || '', 160),
    };

    const versionDoc = {
      agreementId,
      versionId,
      versionNumber: '1.0',
      versionSequence: 1,
      status: 'DRAFT',
      title,
      category,
      description: cleanStr(body.description || '', 500),
      preamble,
      clauses,
      design: designConfig,
      partyDetails,
      effectiveDate: cleanDate(body.effectiveDate),
      expiryDate: cleanDate(body.expiryDate),
      createdByUid: caller.uid,
      createdByEmail: caller.email,
      approvedByEmail: null,
      publishedByEmail: null,
      publishedAtIso: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    const templateDoc = {
      agreementId,
      title,
      category,
      description: versionDoc.description,
      status: 'DRAFT',
      activeVersionId: null,
      activeVersionNumber: null,
      latestVersionId: versionId,
      latestVersionNumber: '1.0',
      latestVersionSequence: 1,
      effectiveDate: versionDoc.effectiveDate,
      expiryDate: versionDoc.expiryDate,
      createdByUid: caller.uid,
      createdByEmail: caller.email,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('agreement_templates', agreementId, templateDoc),
      firestore.setDoc('agreement_versions', versionId, versionDoc),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: 'AGREEMENT_DRAFT_CREATED',
      targetCollection: 'agreement_templates',
      targetId: agreementId,
      summary: `Created agreement template "${title}" (${category}) Draft v1.0.`,
      metadata: { versionId, versionNumber: '1.0', category },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse(
      { ok: true, template: { id: agreementId, ...templateDoc }, version: { id: versionId, ...versionDoc } },
      201,
      request,
      env
    );
  }

  // Edit an existing DRAFT agreement version (STRICTLY BLOCKS PUBLISHED / ARCHIVED!)
  const editVerMatch = pathname.match(/^\/api\/admin\/legal\/agreements\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)$/);
  if (method === 'PUT' && editVerMatch) {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const [, agreementId, versionId] = editVerMatch;
    const existingVer = await firestore.getDoc('agreement_versions', versionId).catch(() => null);
    if (!existingVer || existingVer.agreementId !== agreementId) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Agreement version not found.' }, 404, request, env);
    }
    if (IMMUTABLE_VERSION_STATUSES.has(existingVer.status)) {
      return jsonResponse(
        {
          ok: false,
          status: 'IMMUTABLE_VERSION',
          message: 'Published or archived agreement versions cannot be edited. Create a new version instead.',
        },
        409,
        request,
        env
      );
    }

    const body = (await parseBoundedJsonBody(request, 260_000)) || {};
    const title = cleanStr(body.title ?? existingVer.title, 200);
    const category = AGREEMENT_CATEGORIES.includes(body.category) ? body.category : existingVer.category;
    const updatedVer = {
      ...existingVer,
      title,
      category,
      description: cleanStr(body.description ?? existingVer.description, 500),
      preamble: cleanLongText(body.preamble ?? existingVer.preamble, 15000),
      clauses: body.clauses !== undefined ? sanitizeClauses(body.clauses) : existingVer.clauses,
      design: body.design
        ? {
            companyLogoUrl: sanitizeLogoUrl(body.design.companyLogoUrl),
            headerText: cleanStr(body.design.headerText || '', 240),
            footerText: cleanStr(body.design.footerText || '', 240),
            numberingStyle: ['numeric', 'section', 'article'].includes(body.design.numberingStyle)
              ? body.design.numberingStyle
              : 'numeric',
            signatureBlocks: sanitizeSignatureBlocks(body.design.signatureBlocks),
          }
        : existingVer.design,
      partyDetails: body.partyDetails
        ? {
            applicableRole: cleanStr(body.partyDetails.applicableRole || '', 60),
            defaultJurisdiction: cleanStr(body.partyDetails.defaultJurisdiction || '', 160),
            governingLaw: cleanStr(body.partyDetails.governingLaw || '', 160),
            projectScope: cleanStr(body.partyDetails.projectScope || '', 160),
          }
        : existingVer.partyDetails,
      effectiveDate: body.effectiveDate !== undefined ? cleanDate(body.effectiveDate) : existingVer.effectiveDate,
      expiryDate: body.expiryDate !== undefined ? cleanDate(body.expiryDate) : existingVer.expiryDate,
      status: 'DRAFT', // Returning to DRAFT if edited while PENDING_APPROVAL
      updatedAtIso: nowIso,
      updatedByEmail: caller.email,
    };

    await firestore.setDoc('agreement_versions', versionId, updatedVer);
    const parent = await firestore.getDoc('agreement_templates', agreementId).catch(() => null);
    if (parent && parent.status === 'DRAFT') {
      await firestore.setDoc('agreement_templates', agreementId, {
        ...parent,
        title,
        category,
        description: updatedVer.description,
        effectiveDate: updatedVer.effectiveDate,
        expiryDate: updatedVer.expiryDate,
        updatedAtIso: nowIso,
      });
    }

    await appendLegalAudit({
      firestore,
      caller,
      action: 'AGREEMENT_DRAFT_UPDATED',
      targetCollection: 'agreement_versions',
      targetId: versionId,
      summary: `Updated agreement draft "${title}" v${existingVer.versionNumber}.`,
      metadata: { agreementId, versionNumber: existingVer.versionNumber },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse({ ok: true, version: { id: versionId, ...updatedVer } }, 200, request, env);
  }

  // Create a new Draft version from an existing Agreement Template (preserves immutable published versions)
  const newVerMatch = pathname.match(/^\/api\/admin\/legal\/agreements\/([A-Za-z0-9_-]+)\/versions$/);
  if (method === 'POST' && newVerMatch) {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const agreementId = newVerMatch[1];
    const parent = await firestore.getDoc('agreement_templates', agreementId).catch(() => null);
    if (!parent) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Agreement template not found.' }, 404, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 260_000)) || {};
    const baseVer = await firestore.getDoc('agreement_versions', parent.latestVersionId).catch(() => null);
    const nextVersionNumber = bumpVersionNumber(parent.latestVersionNumber || '1.0', body.versionBump === 'major' ? 'major' : 'minor');
    const nextSeq = Number(parent.latestVersionSequence || 1) + 1;
    const versionId = `${agreementId}_v${nextVersionNumber.replace('.', '_')}`;

    const newVerDoc = {
      agreementId,
      versionId,
      versionNumber: nextVersionNumber,
      versionSequence: nextSeq,
      status: 'DRAFT',
      title: cleanStr(body.title ?? baseVer?.title ?? parent.title, 200),
      category: AGREEMENT_CATEGORIES.includes(body.category) ? body.category : baseVer?.category || parent.category,
      description: cleanStr(body.description ?? baseVer?.description ?? parent.description, 500),
      preamble: cleanLongText(body.preamble ?? baseVer?.preamble ?? '', 15000),
      clauses: body.clauses !== undefined ? sanitizeClauses(body.clauses) : baseVer?.clauses || [],
      design: body.design
        ? {
            companyLogoUrl: sanitizeLogoUrl(body.design.companyLogoUrl),
            headerText: cleanStr(body.design.headerText || '', 240),
            footerText: cleanStr(body.design.footerText || '', 240),
            numberingStyle: ['numeric', 'section', 'article'].includes(body.design.numberingStyle)
              ? body.design.numberingStyle
              : 'numeric',
            signatureBlocks: sanitizeSignatureBlocks(body.design.signatureBlocks),
          }
        : baseVer?.design || {},
      partyDetails: body.partyDetails || baseVer?.partyDetails || {},
      effectiveDate: body.effectiveDate !== undefined ? cleanDate(body.effectiveDate) : baseVer?.effectiveDate || null,
      expiryDate: body.expiryDate !== undefined ? cleanDate(body.expiryDate) : baseVer?.expiryDate || null,
      createdByUid: caller.uid,
      createdByEmail: caller.email,
      approvedByEmail: null,
      publishedByEmail: null,
      publishedAtIso: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('agreement_versions', versionId, newVerDoc),
      firestore.setDoc('agreement_templates', agreementId, {
        ...parent,
        latestVersionId: versionId,
        latestVersionNumber: nextVersionNumber,
        latestVersionSequence: nextSeq,
        updatedAtIso: nowIso,
      }),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: 'AGREEMENT_VERSION_CREATED',
      targetCollection: 'agreement_versions',
      targetId: versionId,
      summary: `Created new Draft v${nextVersionNumber} for agreement "${newVerDoc.title}".`,
      metadata: { agreementId, versionNumber: nextVersionNumber },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse({ ok: true, version: { id: versionId, ...newVerDoc } }, 201, request, env);
  }

  // Duplicate an existing Agreement Template into a fresh Draft v1.0
  const dupMatch = pathname.match(/^\/api\/admin\/legal\/agreements\/([A-Za-z0-9_-]+)\/duplicate$/);
  if (method === 'POST' && dupMatch) {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const sourceId = dupMatch[1];
    const source = await firestore.getDoc('agreement_templates', sourceId).catch(() => null);
    if (!source) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Source template not found.' }, 404, request, env);
    }
    const sourceVer = await firestore.getDoc('agreement_versions', source.latestVersionId || source.activeVersionId).catch(() => null);
    const newId = `AGR-${now.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const newVerId = `${newId}_v1_0`;
    const newTitle = cleanStr(`${source.title} (Copy)`, 200);

    const newVer = {
      ...(sourceVer || {}),
      agreementId: newId,
      versionId: newVerId,
      versionNumber: '1.0',
      versionSequence: 1,
      status: 'DRAFT',
      title: newTitle,
      createdByUid: caller.uid,
      createdByEmail: caller.email,
      approvedByEmail: null,
      publishedByEmail: null,
      publishedAtIso: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };
    const newTmpl = {
      agreementId: newId,
      title: newTitle,
      category: source.category,
      description: source.description || '',
      status: 'DRAFT',
      activeVersionId: null,
      activeVersionNumber: null,
      latestVersionId: newVerId,
      latestVersionNumber: '1.0',
      latestVersionSequence: 1,
      effectiveDate: source.effectiveDate || null,
      expiryDate: source.expiryDate || null,
      createdByUid: caller.uid,
      createdByEmail: caller.email,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('agreement_templates', newId, newTmpl),
      firestore.setDoc('agreement_versions', newVerId, newVer),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: 'AGREEMENT_DUPLICATED',
      targetCollection: 'agreement_templates',
      targetId: newId,
      summary: `Duplicated template "${source.title}" into "${newTitle}" (Draft v1.0).`,
      metadata: { sourceAgreementId: sourceId },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse({ ok: true, template: { id: newId, ...newTmpl }, version: { id: newVerId, ...newVer } }, 201, request, env);
  }

  // Status Transition: Submit for Approval, Publish, Archive
  const statusVerMatch = pathname.match(/^\/api\/admin\/legal\/agreements\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)\/status$/);
  if (method === 'POST' && statusVerMatch) {
    const [, agreementId, versionId] = statusVerMatch;
    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const targetStatus = String(body.status || '').trim().toUpperCase();
    const notes = cleanStr(body.notes || '', 400);

    if (!['PENDING_APPROVAL', 'PUBLISHED', 'ARCHIVED', 'DRAFT'].includes(targetStatus)) {
      return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: 'Invalid template status transition.' }, 400, request, env);
    }
    if (targetStatus === 'PUBLISHED' && !access.canPublish) {
      return jsonResponse(
        { ok: false, status: 'PUBLISH_PERMISSION_REQUIRED', message: 'Super Admin or Legal / Compliance Manager approval is required to publish agreement templates.' },
        403,
        request,
        env
      );
    }

    const [parent, ver] = await Promise.all([
      firestore.getDoc('agreement_templates', agreementId).catch(() => null),
      firestore.getDoc('agreement_versions', versionId).catch(() => null),
    ]);
    if (!parent || !ver || ver.agreementId !== agreementId) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Agreement version not found.' }, 404, request, env);
    }
    if (ver.status === 'ARCHIVED' && targetStatus !== 'ARCHIVED') {
      return jsonResponse({ ok: false, status: 'IMMUTABLE_ARCHIVED', message: 'Archived versions cannot be reopened; create a new version instead.' }, 409, request, env);
    }

    // Archive previously published version if publishing a newer one
    if (targetStatus === 'PUBLISHED' && parent.activeVersionId && parent.activeVersionId !== versionId) {
      const prevActive = await firestore.getDoc('agreement_versions', parent.activeVersionId).catch(() => null);
      if (prevActive) {
        await firestore.setDoc('agreement_versions', parent.activeVersionId, {
          ...prevActive,
          status: 'ARCHIVED',
          archivedAtIso: nowIso,
          updatedAtIso: nowIso,
        });
      }
    }

    const nextVer = {
      ...ver,
      status: targetStatus,
      ...(targetStatus === 'PUBLISHED'
        ? { approvedByEmail: caller.email, publishedByEmail: caller.email, publishedAtIso: nowIso }
        : {}),
      ...(targetStatus === 'ARCHIVED' ? { archivedAtIso: nowIso, archivedByEmail: caller.email } : {}),
      statusNotes: notes || ver.statusNotes || '',
      updatedAtIso: nowIso,
    };

    const nextParent = {
      ...parent,
      status: targetStatus === 'PUBLISHED' ? 'PUBLISHED' : targetStatus === 'ARCHIVED' && parent.activeVersionId === versionId ? 'ARCHIVED' : parent.status,
      ...(targetStatus === 'PUBLISHED'
        ? {
            title: ver.title,
            category: ver.category,
            activeVersionId: versionId,
            activeVersionNumber: ver.versionNumber,
            publishedAtIso: nowIso,
          }
        : {}),
      ...(targetStatus === 'ARCHIVED' && parent.activeVersionId === versionId
        ? { activeVersionId: null, archivedAtIso: nowIso }
        : {}),
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('agreement_versions', versionId, nextVer),
      firestore.setDoc('agreement_templates', agreementId, nextParent),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: targetStatus === 'PUBLISHED' ? 'AGREEMENT_VERSION_PUBLISHED' : `AGREEMENT_STATUS_${targetStatus}`,
      targetCollection: 'agreement_versions',
      targetId: versionId,
      summary: `Changed "${ver.title}" v${ver.versionNumber} to ${targetStatus}.${notes ? ` Note: ${notes}` : ''}`,
      metadata: { agreementId, versionNumber: ver.versionNumber, targetStatus },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse({ ok: true, template: { id: agreementId, ...nextParent }, version: { id: versionId, ...nextVer } }, 200, request, env);
  }

  // ==========================================================================
  // 3. AGREEMENT EXECUTIONS & SIGNED RECORDS (`/api/admin/legal/executions*`)
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/legal/executions') {
    const [executions, legacyCandidateAcceptances] = await Promise.all([
      firestore.queryCollection('agreement_executions', { limit: 300 }).catch(() => []),
      firestore.queryCollection('candidate_agreement_acceptances', { limit: 200 }).catch(() => []),
    ]);

    const normalizedLegacy = (legacyCandidateAcceptances || []).map((a) => ({
      id: `legacy_${a.id}`,
      agreementId: a.agreementId || '',
      versionId: a.versionId || '',
      versionNumber: a.versionNumber || '1.0',
      agreementTitle: a.agreementTitle || a.title || 'Candidate Agreement',
      category: 'Candidate Agreements',
      partyName: a.candidateName || a.candidateEmail || 'Candidate',
      partyEmail: a.candidateEmail || '',
      partyType: 'Candidate',
      projectName: a.projectName || '',
      status: 'ACCEPTED',
      signatureMode: 'ELECTRONIC_OTP_ACCEPTANCE',
      sentAtIso: a.acceptedAtIso || a.createdAt || '',
      acceptedAtIso: a.acceptedAtIso || a.acceptedAt || '',
      createdAtIso: a.acceptedAtIso || a.createdAt || '',
      expiryDate: null,
      legacyRecord: true,
    }));

    const combined = [...(executions || []), ...normalizedLegacy].sort((a, b) =>
      String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))
    );

    return jsonResponse({ ok: true, executions: combined }, 200, request, env);
  }

  // Send a Published Agreement Version for Acceptance / Signature (Freezes immutable document snapshot)
  if (method === 'POST' && pathname === '/api/admin/legal/executions') {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 65536)) || {};
    const agreementId = cleanStr(body.agreementId, 80);
    const versionId = cleanStr(body.versionId, 100);
    const partyName = cleanStr(body.partyName, 160);
    const partyEmail = cleanStr(body.partyEmail, 160).toLowerCase();

    if (!agreementId || !versionId || !partyName || !partyEmail) {
      return jsonResponse(
        { ok: false, status: 'MISSING_FIELDS', message: 'Published agreement version, party name, and party email are required.' },
        400,
        request,
        env
      );
    }

    const ver = await firestore.getDoc('agreement_versions', versionId).catch(() => null);
    if (!ver || ver.agreementId !== agreementId) {
      return jsonResponse({ ok: false, status: 'VERSION_NOT_FOUND', message: 'Agreement version not found.' }, 404, request, env);
    }
    if (ver.status !== 'PUBLISHED') {
      return jsonResponse(
        { ok: false, status: 'VERSION_NOT_PUBLISHED', message: 'Only PUBLISHED agreement versions can be sent for acceptance or signature.' },
        409,
        request,
        env
      );
    }

    const variables = body.variables && typeof body.variables === 'object' ? body.variables : {};
    const frozenSnapshot = {
      title: ver.title,
      category: ver.category,
      versionNumber: ver.versionNumber,
      preamble: renderAgreementVariables(ver.preamble, variables),
      clauses: (ver.clauses || []).map((c) => ({
        ...c,
        heading: renderAgreementVariables(c.heading, variables),
        body: renderAgreementVariables(c.body, variables),
      })),
      design: ver.design || {},
      variables,
    };

    const execId = `EXE-${now.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const record = {
      agreementId,
      versionId,
      versionNumber: ver.versionNumber,
      agreementTitle: ver.title,
      category: ver.category,
      partyName,
      partyEmail,
      partyType: cleanStr(body.partyType || 'Client', 60),
      projectName: cleanStr(body.projectName || variables.project_name || '', 160),
      status: 'AWAITING_ACCEPTANCE',
      recordType: ['RENEWAL', 'AMENDMENT'].includes(String(body.recordType || '').toUpperCase())
        ? String(body.recordType).toUpperCase()
        : 'STANDARD',
      parentExecutionId: cleanStr(body.parentExecutionId || '', 80) || null,
      signatureMode: 'ELECTRONIC_ACCEPTANCE_RECORD',
      signatureDisclaimer:
        'Captures timestamped electronic acceptance record. Legally binding digital signatures require a configured external eSign provider.',
      effectiveDate: cleanDate(body.effectiveDate) || ver.effectiveDate || null,
      expiryDate: cleanDate(body.expiryDate) || ver.expiryDate || null,
      sentByUid: caller.uid,
      sentByEmail: caller.email,
      sentAtIso: nowIso,
      acceptedAtIso: null,
      acceptedByName: null,
      acceptanceEvidence: null,
      frozenSnapshot,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('agreement_executions', execId, record);
    await appendLegalAudit({
      firestore,
      caller,
      action: 'AGREEMENT_SENT_FOR_ACCEPTANCE',
      targetCollection: 'agreement_executions',
      targetId: execId,
      summary: `Sent "${ver.title}" v${ver.versionNumber} to ${partyName} (${partyEmail}).`,
      metadata: { agreementId, versionId, recordType: record.recordType },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse({ ok: true, execution: { id: execId, ...record } }, 201, request, env);
  }

  // Update Agreement Execution Status (Strictly immutable once ACCEPTED / SIGNED!)
  const execStatusMatch = pathname.match(/^\/api\/admin\/legal\/executions\/([A-Za-z0-9_-]+)\/status$/);
  if (method === 'POST' && execStatusMatch) {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const execId = execStatusMatch[1];
    const existing = await firestore.getDoc('agreement_executions', execId).catch(() => null);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Agreement execution record not found.' }, 404, request, env);
    }

    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const nextStatus = String(body.status || '').trim().toUpperCase();
    const notes = cleanStr(body.notes || '', 400);

    // NEVER allow modifying content or reverting an already Accepted/Signed agreement
    if (IMMUTABLE_EXECUTION_STATUSES.has(existing.status) && nextStatus !== 'EXPIRED' && nextStatus !== 'ARCHIVED') {
      return jsonResponse(
        {
          ok: false,
          status: 'IMMUTABLE_ACCEPTED_AGREEMENT',
          message: 'Accepted or signed agreements are strictly immutable. Issue a Renewal or Amendment linked to a new version instead.',
        },
        409,
        request,
        env
      );
    }

    if (!['SENT', 'AWAITING_ACCEPTANCE', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'ARCHIVED'].includes(nextStatus)) {
      return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: 'Invalid execution status.' }, 400, request, env);
    }

    const updated = {
      ...existing,
      status: nextStatus,
      ...(nextStatus === 'ACCEPTED'
        ? {
            acceptedAtIso: nowIso,
            acceptedByName: cleanStr(body.acceptedByName || existing.partyName, 160),
            acceptanceEvidence: {
              method: 'ELECTRONIC_ACCEPTANCE_RECORD',
              recordedByEmail: caller.email,
              referenceNote: notes || 'Recorded verified electronic acknowledgment (not a cryptographic digital signature).',
              recordedAtIso: nowIso,
            },
          }
        : {}),
      ...(nextStatus === 'REJECTED' ? { rejectedAtIso: nowIso, rejectionReason: notes } : {}),
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('agreement_executions', execId, updated);
    await appendLegalAudit({
      firestore,
      caller,
      action: nextStatus === 'ACCEPTED' ? 'AGREEMENT_ACCEPTED' : `AGREEMENT_EXECUTION_${nextStatus}`,
      targetCollection: 'agreement_executions',
      targetId: execId,
      summary: `Updated execution ${execId} (${existing.agreementTitle} v${existing.versionNumber} — ${existing.partyName}) to ${nextStatus}.`,
      metadata: { nextStatus, notes },
      now,
      alsoWriteAgreementHistory: true,
    });

    return jsonResponse({ ok: true, execution: { id: execId, ...updated } }, 200, request, env);
  }

  // ==========================================================================
  // 4. LEGAL POLICIES & DOCUMENT MANAGEMENT (`/api/admin/legal/policies*`)
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/legal/policies') {
    const [policies, versions, acceptances] = await Promise.all([
      firestore.queryCollection('legal_policies', { limit: 150 }).catch(() => []),
      firestore.queryCollection('legal_policy_versions', { limit: 300 }).catch(() => []),
      firestore.queryCollection('legal_policy_acceptances', { limit: 300 }).catch(() => []),
    ]);
    return jsonResponse(
      {
        ok: true,
        policyTypes: LEGAL_POLICY_TYPES,
        targetPortals: POLICY_TARGET_PORTALS,
        policies: (policies || []).sort((a, b) => String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || ''))),
        versions: (versions || []).sort((a, b) => Number(b.versionSequence || 0) - Number(a.versionSequence || 0)),
        acceptances: (acceptances || []).sort((a, b) => String(b.acceptedAtIso || '').localeCompare(String(a.acceptedAtIso || ''))),
      },
      200,
      request,
      env
    );
  }

  // Create new Legal Policy + Draft v1.0 (NEVER auto-publishes!)
  if (method === 'POST' && pathname === '/api/admin/legal/policies') {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 120_000)) || {};
    const title = cleanStr(body.title, 200);
    const policyType = LEGAL_POLICY_TYPES.includes(body.policyType) ? body.policyType : 'Privacy Policy';
    const content = cleanLongText(body.content || '', 25000);
    const targetPortals = Array.isArray(body.targetPortals)
      ? body.targetPortals.filter((p) => POLICY_TARGET_PORTALS.includes(p))
      : ['Public Website'];

    if (title.length < 3 || content.length < 10) {
      return jsonResponse({ ok: false, status: 'INVALID_INPUT', message: 'Policy title and content are required.' }, 400, request, env);
    }

    const policyId = `POL-${now.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const versionId = `${policyId}_v1_0`;

    const verDoc = {
      policyId,
      versionId,
      versionNumber: '1.0',
      versionSequence: 1,
      status: 'DRAFT', // Never auto-publish on create/edit
      title,
      policyType,
      summary: cleanStr(body.summary || '', 400),
      content,
      targetPortals: targetPortals.length > 0 ? targetPortals : ['Public Website'],
      requireAcceptance: Boolean(body.requireAcceptance),
      effectiveDate: cleanDate(body.effectiveDate),
      lastReviewDate: cleanDate(body.lastReviewDate) || nowIso.slice(0, 10),
      nextReviewDate: cleanDate(body.nextReviewDate),
      createdByEmail: caller.email,
      publishedByEmail: null,
      publishedAtIso: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    const polDoc = {
      policyId,
      title,
      policyType,
      summary: verDoc.summary,
      status: 'DRAFT',
      targetPortals: verDoc.targetPortals,
      requireAcceptance: verDoc.requireAcceptance,
      activeVersionId: null,
      activeVersionNumber: null,
      latestVersionId: versionId,
      latestVersionNumber: '1.0',
      latestVersionSequence: 1,
      effectiveDate: verDoc.effectiveDate,
      lastReviewDate: verDoc.lastReviewDate,
      nextReviewDate: verDoc.nextReviewDate,
      createdByEmail: caller.email,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('legal_policies', policyId, polDoc),
      firestore.setDoc('legal_policy_versions', versionId, verDoc),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: 'POLICY_DRAFT_CREATED',
      targetCollection: 'legal_policies',
      targetId: policyId,
      summary: `Created ${policyType} policy "${title}" Draft v1.0 for ${verDoc.targetPortals.join(', ')}.`,
      now,
    });

    return jsonResponse({ ok: true, policy: { id: policyId, ...polDoc }, version: { id: versionId, ...verDoc } }, 201, request, env);
  }

  // Create new Draft version of a Legal Policy (never auto-publishes!)
  const newPolVerMatch = pathname.match(/^\/api\/admin\/legal\/policies\/([A-Za-z0-9_-]+)\/versions$/);
  if (method === 'POST' && newPolVerMatch) {
    if (!access.canEdit) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Edit permission required.' }, 403, request, env);
    }
    const policyId = newPolVerMatch[1];
    const parent = await firestore.getDoc('legal_policies', policyId).catch(() => null);
    if (!parent) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Policy not found.' }, 404, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 120_000)) || {};
    const prevVer = await firestore.getDoc('legal_policy_versions', parent.latestVersionId).catch(() => null);
    const nextNum = bumpVersionNumber(parent.latestVersionNumber || '1.0', body.versionBump === 'major' ? 'major' : 'minor');
    const nextSeq = Number(parent.latestVersionSequence || 1) + 1;
    const versionId = `${policyId}_v${nextNum.replace('.', '_')}`;

    const targetPortals = Array.isArray(body.targetPortals)
      ? body.targetPortals.filter((p) => POLICY_TARGET_PORTALS.includes(p))
      : parent.targetPortals || ['Public Website'];

    const verDoc = {
      policyId,
      versionId,
      versionNumber: nextNum,
      versionSequence: nextSeq,
      status: 'DRAFT', // Strictly DRAFT — requires explicit Publish
      title: cleanStr(body.title ?? prevVer?.title ?? parent.title, 200),
      policyType: parent.policyType,
      summary: cleanStr(body.summary ?? prevVer?.summary ?? '', 400),
      content: cleanLongText(body.content ?? prevVer?.content ?? '', 25000),
      targetPortals: targetPortals.length > 0 ? targetPortals : ['Public Website'],
      requireAcceptance: body.requireAcceptance !== undefined ? Boolean(body.requireAcceptance) : Boolean(parent.requireAcceptance),
      effectiveDate: body.effectiveDate !== undefined ? cleanDate(body.effectiveDate) : parent.effectiveDate,
      lastReviewDate: cleanDate(body.lastReviewDate) || nowIso.slice(0, 10),
      nextReviewDate: body.nextReviewDate !== undefined ? cleanDate(body.nextReviewDate) : parent.nextReviewDate,
      createdByEmail: caller.email,
      publishedByEmail: null,
      publishedAtIso: null,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('legal_policy_versions', versionId, verDoc),
      firestore.setDoc('legal_policies', policyId, {
        ...parent,
        latestVersionId: versionId,
        latestVersionNumber: nextNum,
        latestVersionSequence: nextSeq,
        updatedAtIso: nowIso,
      }),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: 'POLICY_VERSION_CREATED',
      targetCollection: 'legal_policy_versions',
      targetId: versionId,
      summary: `Created Draft v${nextNum} for policy "${verDoc.title}" (not auto-published).`,
      now,
    });

    return jsonResponse({ ok: true, version: { id: versionId, ...verDoc } }, 201, request, env);
  }

  // Publish or Archive a Policy Version
  const polStatusMatch = pathname.match(/^\/api\/admin\/legal\/policies\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)\/status$/);
  if (method === 'POST' && polStatusMatch) {
    const [, policyId, versionId] = polStatusMatch;
    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const targetStatus = String(body.status || '').trim().toUpperCase();
    if (!['PUBLISHED', 'ARCHIVED'].includes(targetStatus)) {
      return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: 'Status must be PUBLISHED or ARCHIVED.' }, 400, request, env);
    }
    if (targetStatus === 'PUBLISHED' && !access.canPublish) {
      return jsonResponse({ ok: false, status: 'PUBLISH_PERMISSION_REQUIRED', message: 'Super Admin or Legal Manager authorization is required to publish policies.' }, 403, request, env);
    }

    const [parent, ver] = await Promise.all([
      firestore.getDoc('legal_policies', policyId).catch(() => null),
      firestore.getDoc('legal_policy_versions', versionId).catch(() => null),
    ]);
    if (!parent || !ver || ver.policyId !== policyId) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Policy version not found.' }, 404, request, env);
    }

    if (targetStatus === 'PUBLISHED' && parent.activeVersionId && parent.activeVersionId !== versionId) {
      const prevActive = await firestore.getDoc('legal_policy_versions', parent.activeVersionId).catch(() => null);
      if (prevActive) {
        await firestore.setDoc('legal_policy_versions', parent.activeVersionId, {
          ...prevActive,
          status: 'ARCHIVED',
          archivedAtIso: nowIso,
          updatedAtIso: nowIso,
        });
      }
    }

    const nextVer = {
      ...ver,
      status: targetStatus,
      ...(targetStatus === 'PUBLISHED' ? { publishedByEmail: caller.email, publishedAtIso: nowIso } : { archivedAtIso: nowIso }),
      updatedAtIso: nowIso,
    };
    const nextParent = {
      ...parent,
      status: targetStatus === 'PUBLISHED' ? 'PUBLISHED' : parent.activeVersionId === versionId ? 'ARCHIVED' : parent.status,
      ...(targetStatus === 'PUBLISHED'
        ? {
            title: ver.title,
            targetPortals: ver.targetPortals,
            requireAcceptance: ver.requireAcceptance,
            effectiveDate: ver.effectiveDate,
            lastReviewDate: ver.lastReviewDate,
            nextReviewDate: ver.nextReviewDate,
            activeVersionId: versionId,
            activeVersionNumber: ver.versionNumber,
            publishedAtIso: nowIso,
          }
        : parent.activeVersionId === versionId
          ? { activeVersionId: null }
          : {}),
      updatedAtIso: nowIso,
    };

    await Promise.all([
      firestore.setDoc('legal_policy_versions', versionId, nextVer),
      firestore.setDoc('legal_policies', policyId, nextParent),
    ]);

    await appendLegalAudit({
      firestore,
      caller,
      action: targetStatus === 'PUBLISHED' ? 'POLICY_PUBLISHED' : 'POLICY_ARCHIVED',
      targetCollection: 'legal_policy_versions',
      targetId: versionId,
      summary: `${targetStatus === 'PUBLISHED' ? 'Published' : 'Archived'} policy "${ver.title}" v${ver.versionNumber}.`,
      now,
    });

    return jsonResponse({ ok: true, policy: { id: policyId, ...nextParent }, version: { id: versionId, ...nextVer } }, 200, request, env);
  }

  // Record Policy Acceptance
  const polAccMatch = pathname.match(/^\/api\/admin\/legal\/policies\/([A-Za-z0-9_-]+)\/acceptances$/);
  if (method === 'POST' && polAccMatch) {
    const policyId = polAccMatch[1];
    const body = (await parseBoundedJsonBody(request, 8192)) || {};
    const parent = await firestore.getDoc('legal_policies', policyId).catch(() => null);
    if (!parent || !parent.activeVersionId) {
      return jsonResponse({ ok: false, status: 'POLICY_NOT_PUBLISHED', message: 'Only published policies can record user acceptances.' }, 409, request, env);
    }
    const accId = `pacc_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      policyId,
      policyTitle: parent.title,
      versionId: parent.activeVersionId,
      versionNumber: parent.activeVersionNumber,
      userGroup: cleanStr(body.userGroup || 'Candidate Portal', 80),
      userName: cleanStr(body.userName || '', 140),
      userEmail: cleanStr(body.userEmail || '', 160).toLowerCase(),
      recordedByEmail: caller.email,
      acceptedAtIso: nowIso,
    };
    await firestore.setDoc('legal_policy_acceptances', accId, record);
    await appendLegalAudit({
      firestore,
      caller,
      action: 'POLICY_ACCEPTANCE_RECORDED',
      targetCollection: 'legal_policy_acceptances',
      targetId: accId,
      summary: `Recorded acceptance of "${parent.title}" v${parent.activeVersionNumber} by ${record.userEmail || record.userName}.`,
      now,
    });
    return jsonResponse({ ok: true, acceptance: { id: accId, ...record } }, 201, request, env);
  }

  // ==========================================================================
  // 5. DPDP ACT & DATA PROTECTION MANAGEMENT (`/api/admin/legal/dpdp*`)
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/legal/dpdp') {
    const [requests, consents, processing, retention, breaches, notices, evidence, templates] = await Promise.all([
      firestore.queryCollection(DPDP_SECTIONS.requests, { limit: 200 }).catch(() => []),
      firestore.queryCollection(DPDP_SECTIONS.consents, { limit: 200 }).catch(() => []),
      firestore.queryCollection(DPDP_SECTIONS.processing, { limit: 150 }).catch(() => []),
      firestore.queryCollection(DPDP_SECTIONS.retention, { limit: 150 }).catch(() => []),
      firestore.queryCollection(DPDP_SECTIONS.breaches, { limit: 100 }).catch(() => []),
      firestore.queryCollection(DPDP_SECTIONS.notices, { limit: 100 }).catch(() => []),
      firestore.queryCollection(DPDP_SECTIONS.evidence, { limit: 150 }).catch(() => []),
      firestore.queryCollection('agreement_templates', { limit: 150 }).catch(() => []),
    ]);

    const processorAgreements = (templates || []).filter(
      (t) => t.category === 'Data Processing Agreements (DPA)' || t.category === 'Vendor Agreements'
    );

    return jsonResponse(
      {
        ok: true,
        requests: (requests || []).sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))),
        consents: (consents || []).sort((a, b) => String(b.updatedAtIso || b.createdAtIso || '').localeCompare(String(a.updatedAtIso || a.createdAtIso || ''))),
        processing: (processing || []).sort((a, b) => String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || ''))),
        retention: (retention || []).sort((a, b) => String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || ''))),
        breaches: (breaches || []).sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))),
        notices: (notices || []).sort((a, b) => String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || ''))),
        evidence: (evidence || []).sort((a, b) => String(b.updatedAtIso || '').localeCompare(String(a.updatedAtIso || ''))),
        processorAgreements,
      },
      200,
      request,
      env
    );
  }

  const dpdpCreateMatch = pathname.match(/^\/api\/admin\/legal\/dpdp\/(requests|consents|processing|retention|breaches|notices|evidence)$/);
  if (method === 'POST' && dpdpCreateMatch) {
    if (!access.canManageDpdp) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'DPDP management permission required.' }, 403, request, env);
    }
    const section = dpdpCreateMatch[1];
    const col = DPDP_SECTIONS[section];
    const body = (await parseBoundedJsonBody(request, 32768)) || {};
    const id = `DPDP-${section.slice(0, 3).toUpperCase()}-${now.getTime().toString(36).toUpperCase()}`;

    const record = {
      section,
      title: cleanStr(body.title || body.requestType || body.purpose || body.dataCategory || 'DPDP Record', 200),
      requestType: cleanStr(body.requestType || '', 80),
      requesterName: cleanStr(body.requesterName || '', 160),
      requesterEmail: cleanStr(body.requesterEmail || '', 160).toLowerCase(),
      responsibleOfficer: cleanStr(body.responsibleOfficer || caller.email, 160),
      receivedDate: cleanDate(body.receivedDate) || nowIso.slice(0, 10),
      deadlineDate: cleanDate(body.deadlineDate),
      applicableRule: cleanStr(body.applicableRule || '', 200),
      exemptionNotes: cleanStr(body.exemptionNotes || '', 400),
      status: cleanStr(body.status || (section === 'consents' ? 'GRANTED' : 'OPEN'), 40).toUpperCase(),
      purpose: cleanStr(body.purpose || '', 400),
      dataCategory: cleanStr(body.dataCategory || '', 200),
      retentionPeriod: cleanStr(body.retentionPeriod || '', 120),
      severity: cleanStr(body.severity || 'MEDIUM', 30).toUpperCase(),
      resolutionNotes: cleanStr(body.resolutionNotes || '', 1000),
      evidenceReference: cleanStr(body.evidenceReference || '', 400),
      createdByEmail: caller.email,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc(col, id, record);
    await appendLegalAudit({
      firestore,
      caller,
      action: `DPDP_${section.toUpperCase()}_CREATED`,
      targetCollection: col,
      targetId: id,
      summary: `Logged DPDP ${section} record "${record.title}" (${record.status}).`,
      now,
    });

    return jsonResponse({ ok: true, record: { id, ...record } }, 201, request, env);
  }

  const dpdpPatchMatch = pathname.match(/^\/api\/admin\/legal\/dpdp\/(requests|consents|processing|retention|breaches|notices|evidence)\/([A-Za-z0-9_-]+)$/);
  if (method === 'PATCH' && dpdpPatchMatch) {
    if (!access.canManageDpdp) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'DPDP management permission required.' }, 403, request, env);
    }
    const [, section, id] = dpdpPatchMatch;
    const col = DPDP_SECTIONS[section];
    const existing = await firestore.getDoc(col, id).catch(() => null);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'DPDP record not found.' }, 404, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 16384)) || {};
    const updated = {
      ...existing,
      ...(body.status !== undefined ? { status: cleanStr(body.status, 40).toUpperCase() } : {}),
      ...(body.responsibleOfficer !== undefined ? { responsibleOfficer: cleanStr(body.responsibleOfficer, 160) } : {}),
      ...(body.deadlineDate !== undefined ? { deadlineDate: cleanDate(body.deadlineDate) } : {}),
      ...(body.resolutionNotes !== undefined ? { resolutionNotes: cleanStr(body.resolutionNotes, 1000) } : {}),
      ...(body.evidenceReference !== undefined ? { evidenceReference: cleanStr(body.evidenceReference, 400) } : {}),
      ...(body.status === 'WITHDRAWN' ? { withdrawnAtIso: nowIso } : {}),
      ...(body.status === 'RESOLVED' ? { resolvedAtIso: nowIso } : {}),
      updatedByEmail: caller.email,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc(col, id, updated);
    await appendLegalAudit({
      firestore,
      caller,
      action: `DPDP_${section.toUpperCase()}_UPDATED`,
      targetCollection: col,
      targetId: id,
      summary: `Updated DPDP ${section} record ${id} to status ${updated.status}.`,
      now,
    });

    return jsonResponse({ ok: true, record: { id, ...updated } }, 200, request, env);
  }

  // ==========================================================================
  // 6. GRIEVANCE & LEGAL NOTICE MANAGEMENT (`/api/admin/legal/grievances*`)
  //    Integrates read-only references to existing `support_tickets`.
  // ==========================================================================
  if (method === 'GET' && pathname === '/api/admin/legal/grievances') {
    const [grievances, supportTickets] = await Promise.all([
      firestore.queryCollection('legal_grievances', { limit: 200 }).catch(() => []),
      firestore.queryCollection('support_tickets', { limit: 100 }).catch(() => []),
    ]);

    return jsonResponse(
      {
        ok: true,
        categories: GRIEVANCE_CATEGORIES,
        grievances: (grievances || []).sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || ''))),
        supportTicketReferences: (supportTickets || []).map((t) => ({
          id: t.id,
          subject: t.subject || t.title || 'Support Ticket',
          requesterEmail: t.requesterEmail || t.email || '',
          status: t.status || 'OPEN',
        })),
      },
      200,
      request,
      env
    );
  }

  if (method === 'POST' && pathname === '/api/admin/legal/grievances') {
    if (!access.canManageGrievances) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Grievance management permission required.' }, 403, request, env);
    }
    const body = (await parseBoundedJsonBody(request, 32768)) || {};
    const subject = cleanStr(body.subject, 200);
    const description = cleanLongText(body.description || '', 8000);
    if (subject.length < 3 || description.length < 5) {
      return jsonResponse({ ok: false, status: 'INVALID_INPUT', message: 'Subject and description are required.' }, 400, request, env);
    }

    const id = `GRV-${now.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
    const category = GRIEVANCE_CATEGORIES.includes(body.category) ? body.category : 'Customer Grievances';
    const record = {
      category,
      subject,
      description,
      complainantName: cleanStr(body.complainantName || '', 160),
      complainantEmail: cleanStr(body.complainantEmail || '', 160).toLowerCase(),
      assignedOfficer: cleanStr(body.assignedOfficer || caller.email, 160),
      priority: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(String(body.priority || '').toUpperCase())
        ? String(body.priority).toUpperCase()
        : 'MEDIUM',
      dueDate: cleanDate(body.dueDate),
      linkedSupportTicketId: cleanStr(body.linkedSupportTicketId || '', 80) || null,
      status: 'OPEN',
      internalNotes: [],
      supportingDocs: Array.isArray(body.supportingDocs)
        ? body.supportingDocs.slice(0, 10).map((d) => ({ name: cleanStr(d?.name || '', 160), ref: cleanStr(d?.ref || '', 300), addedAtIso: nowIso }))
        : [],
      formalResponse: '',
      history: [
        {
          action: 'CREATED',
          actorEmail: caller.email,
          note: `Logged ${category} (Priority: ${String(body.priority || 'MEDIUM').toUpperCase()}).`,
          atIso: nowIso,
        },
      ],
      createdByEmail: caller.email,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('legal_grievances', id, record);
    await appendLegalAudit({
      firestore,
      caller,
      action: 'GRIEVANCE_CREATED',
      targetCollection: 'legal_grievances',
      targetId: id,
      summary: `Logged ${category}: "${subject}" (Assigned: ${record.assignedOfficer}).`,
      now,
    });

    return jsonResponse({ ok: true, grievance: { id, ...record } }, 201, request, env);
  }

  const grvPatchMatch = pathname.match(/^\/api\/admin\/legal\/grievances\/([A-Za-z0-9_-]+)$/);
  if (method === 'PATCH' && grvPatchMatch) {
    if (!access.canManageGrievances) {
      return jsonResponse({ ok: false, status: 'FORBIDDEN', message: 'Grievance management permission required.' }, 403, request, env);
    }
    const id = grvPatchMatch[1];
    const existing = await firestore.getDoc('legal_grievances', id).catch(() => null);
    if (!existing) {
      return jsonResponse({ ok: false, status: 'NOT_FOUND', message: 'Grievance record not found.' }, 404, request, env);
    }

    const body = (await parseBoundedJsonBody(request, 32768)) || {};
    const nextStatus = body.status ? String(body.status).trim().toUpperCase() : existing.status;
    if (!['OPEN', 'IN_REVIEW', 'ESCALATED', 'RESOLVED', 'CLOSED', 'REOPENED'].includes(nextStatus)) {
      return jsonResponse({ ok: false, status: 'INVALID_STATUS', message: 'Invalid grievance status.' }, 400, request, env);
    }

    const nextNotes = Array.isArray(existing.internalNotes) ? [...existing.internalNotes] : [];
    if (body.addInternalNote && cleanStr(body.addInternalNote, 1000)) {
      nextNotes.push({
        id: `n_${now.getTime()}`,
        text: cleanStr(body.addInternalNote, 1000),
        authorEmail: caller.email,
        createdAtIso: nowIso,
      });
    }

    const nextDocs = Array.isArray(existing.supportingDocs) ? [...existing.supportingDocs] : [];
    if (body.addSupportingDoc?.name) {
      nextDocs.push({
        name: cleanStr(body.addSupportingDoc.name, 160),
        ref: cleanStr(body.addSupportingDoc.ref || '', 300),
        addedByEmail: caller.email,
        addedAtIso: nowIso,
      });
    }

    const nextHistory = Array.isArray(existing.history) ? [...existing.history] : [];
    nextHistory.push({
      action: body.status && body.status !== existing.status ? `STATUS_${nextStatus}` : 'UPDATED',
      actorEmail: caller.email,
      note: cleanStr(
        body.auditNote || body.formalResponse || body.addInternalNote || `Updated grievance (${nextStatus}).`,
        400
      ),
      atIso: nowIso,
    });

    const updated = {
      ...existing,
      status: nextStatus,
      assignedOfficer: body.assignedOfficer !== undefined ? cleanStr(body.assignedOfficer, 160) : existing.assignedOfficer,
      priority: body.priority && ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(String(body.priority).toUpperCase())
        ? String(body.priority).toUpperCase()
        : existing.priority,
      dueDate: body.dueDate !== undefined ? cleanDate(body.dueDate) : existing.dueDate,
      formalResponse: body.formalResponse !== undefined ? cleanLongText(body.formalResponse, 6000) : existing.formalResponse,
      internalNotes: nextNotes,
      supportingDocs: nextDocs,
      history: nextHistory,
      ...(nextStatus === 'RESOLVED' ? { resolvedAtIso: nowIso, resolvedByEmail: caller.email } : {}),
      ...(nextStatus === 'CLOSED' ? { closedAtIso: nowIso, closedByEmail: caller.email } : {}),
      updatedAtIso: nowIso,
    };

    await firestore.setDoc('legal_grievances', id, updated);
    await appendLegalAudit({
      firestore,
      caller,
      action: nextStatus === 'RESOLVED' ? 'GRIEVANCE_RESOLVED' : `GRIEVANCE_${nextStatus}`,
      targetCollection: 'legal_grievances',
      targetId: id,
      summary: `Updated grievance ${id} ("${existing.subject}") -> ${nextStatus}.`,
      now,
    });

    return jsonResponse({ ok: true, grievance: { id, ...updated } }, 200, request, env);
  }

  return null;
}
