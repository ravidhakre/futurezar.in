/**
 * FutureZar — Stage 7 Unified RBAC Permission Matrix (15 Operational Modules × 9 Platform Roles)
 *
 * Security Invariant:
 * - UI visibility derived from this matrix is strictly a convenience layer;
 *   every sensitive Firestore operation and Cloudflare Worker endpoint enforces
 *   authoritative RBAC server-side (`adminCommandCenterService.js` + `firestore.rules`).
 * - A `staff_profiles` record with `staffRole: 'admin'` is NEVER equated to a verified
 *   Firebase Auth custom claim `super_admin` and does NOT inherit sensitive KYC reveal
 *   or policy-mutation authority automatically.
 */

export const ADMIN_MODULES = [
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
];

const DENY_ALL = Object.freeze({
  view: false,
  create: false,
  edit: false,
  approve: false,
  delete: false,
  export: false,
  sensitiveData: false,
});

const FULL_ACCESS = Object.freeze({
  view: true,
  create: true,
  edit: true,
  approve: true,
  delete: true,
  export: true,
  sensitiveData: true,
});

const p = (overrides = {}) => Object.freeze({ ...DENY_ALL, ...overrides });

export const ROLE_PERMISSION_MATRIX = Object.freeze({
  super_admin: Object.freeze({
    overview: FULL_ACCESS,
    candidates: FULL_ACCESS,
    hr_staff: FULL_ACCESS,
    work_reports: FULL_ACCESS,
    dataset_tasks: FULL_ACCESS,
    careers: FULL_ACCESS,
    corporate_clients: FULL_ACCESS,
    marketplace_quotes: FULL_ACCESS,
    orders_payments: FULL_ACCESS,
    candidate_finance: FULL_ACCESS,
    kyc_verification: FULL_ACCESS,
    meetings_calendly: FULL_ACCESS,
    email_communications: FULL_ACCESS,
    platform_settings: FULL_ACCESS,
    legal_compliance: FULL_ACCESS,
    security_audit_logs: p({ view: true, export: true, sensitiveData: true }), // Immutable: never delete/edit
  }),

  // Dedicated Legal & Compliance Manager (scoped strictly to Legal Governance + immutable audit visibility)
  legal_compliance_manager: Object.freeze({
    overview: p({ view: true }),
    candidates: DENY_ALL,
    hr_staff: DENY_ALL,
    work_reports: DENY_ALL,
    dataset_tasks: DENY_ALL,
    careers: DENY_ALL,
    corporate_clients: DENY_ALL,
    marketplace_quotes: DENY_ALL,
    orders_payments: DENY_ALL,
    candidate_finance: DENY_ALL,
    kyc_verification: DENY_ALL,
    meetings_calendly: DENY_ALL,
    email_communications: DENY_ALL,
    platform_settings: DENY_ALL,
    legal_compliance: FULL_ACCESS,
    security_audit_logs: p({ view: true }),
  }),

  // Firebase `admin` / `management` claim (broad operations, NO automatic sensitive KYC reveal or policy delete)
  admin: Object.freeze({
    overview: p({ view: true }),
    candidates: p({ view: true, edit: true, approve: true, export: true }),
    hr_staff: p({ view: true }),
    work_reports: p({ view: true, create: true, edit: true, export: true }),
    dataset_tasks: p({ view: true, create: true, edit: true }),
    careers: p({ view: true, create: true, edit: true, approve: true, export: true }),
    corporate_clients: p({ view: true, approve: true }),
    marketplace_quotes: p({ view: true, create: true, edit: true, approve: true }),
    orders_payments: p({ view: true, edit: true, approve: true }),
    candidate_finance: p({ view: true }),
    kyc_verification: p({ view: true, approve: true, sensitiveData: false }), // Masked only
    meetings_calendly: p({ view: true, edit: true }),
    email_communications: p({ view: true }),
    platform_settings: p({ view: true }),
    legal_compliance: p({ view: true, create: true, edit: true, approve: true, export: true }),
    security_audit_logs: p({ view: true }),
  }),

  hr: Object.freeze({
    overview: p({ view: true }),
    candidates: p({ view: true, edit: true, approve: true }), // Assigned candidates only (enforced server-side)
    hr_staff: p({ view: true }),
    work_reports: p({ view: true }),
    dataset_tasks: DENY_ALL,
    careers: p({ view: true }),
    corporate_clients: DENY_ALL,
    marketplace_quotes: DENY_ALL,
    orders_payments: DENY_ALL,
    candidate_finance: DENY_ALL,
    kyc_verification: DENY_ALL,
    meetings_calendly: DENY_ALL,
    email_communications: DENY_ALL,
    platform_settings: DENY_ALL,
    legal_compliance: DENY_ALL,
    security_audit_logs: DENY_ALL,
  }),

  finance_executive: Object.freeze({
    overview: p({ view: true }),
    candidates: p({ view: true }),
    hr_staff: DENY_ALL,
    work_reports: p({ view: true, export: true }),
    dataset_tasks: DENY_ALL,
    careers: DENY_ALL,
    corporate_clients: DENY_ALL,
    marketplace_quotes: DENY_ALL,
    orders_payments: p({ view: true }),
    candidate_finance: p({ view: true, edit: true, approve: true, export: true, sensitiveData: true }),
    kyc_verification: p({ view: true, approve: true, sensitiveData: true }),
    meetings_calendly: DENY_ALL,
    email_communications: DENY_ALL,
    platform_settings: DENY_ALL,
    legal_compliance: DENY_ALL,
    security_audit_logs: p({ view: true }),
  }),

  support_executive: Object.freeze({
    overview: p({ view: true }),
    candidates: p({ view: true }),
    hr_staff: DENY_ALL,
    work_reports: p({ view: true }),
    dataset_tasks: DENY_ALL,
    careers: DENY_ALL,
    corporate_clients: DENY_ALL,
    marketplace_quotes: DENY_ALL,
    orders_payments: DENY_ALL,
    candidate_finance: DENY_ALL,
    kyc_verification: DENY_ALL,
    meetings_calendly: DENY_ALL,
    email_communications: DENY_ALL,
    platform_settings: DENY_ALL,
    legal_compliance: DENY_ALL,
    security_audit_logs: DENY_ALL,
  }),

  quality_analyst: Object.freeze({
    overview: p({ view: true }),
    candidates: DENY_ALL,
    hr_staff: DENY_ALL,
    work_reports: DENY_ALL,
    dataset_tasks: p({ view: true, approve: true }), // Assigned QC queue only
    careers: DENY_ALL,
    corporate_clients: DENY_ALL,
    marketplace_quotes: DENY_ALL,
    orders_payments: DENY_ALL,
    candidate_finance: DENY_ALL,
    kyc_verification: DENY_ALL,
    meetings_calendly: DENY_ALL,
    email_communications: DENY_ALL,
    platform_settings: DENY_ALL,
    legal_compliance: DENY_ALL,
    security_audit_logs: DENY_ALL,
  }),

  // Isolated non-admin portals — zero Admin Command Center module access
  candidate: Object.freeze({
    ...Object.fromEntries(ADMIN_MODULES.map((m) => [m, DENY_ALL])),
    legal_compliance: DENY_ALL,
  }),
  vendor: Object.freeze({
    ...Object.fromEntries(ADMIN_MODULES.map((m) => [m, DENY_ALL])),
    legal_compliance: DENY_ALL,
  }),
  corporate: Object.freeze({
    ...Object.fromEntries(ADMIN_MODULES.map((m) => [m, DENY_ALL])),
    legal_compliance: DENY_ALL,
  }),
});

export const TAB_TO_RBAC_MODULE = Object.freeze({
  overview: 'overview',
  'pending-approvals': 'overview',
  candidates: 'candidates',
  'candidates-pending': 'candidates',
  'candidates-suspended': 'candidates',
  staff: 'hr_staff',
  'staff-invite': 'hr_staff',
  roles: 'hr_staff',
  hr: 'hr_staff',
  teams: 'hr_staff',
  'report-upload': 'work_reports',
  'upload-history': 'work_reports',
  'unmatched-reports': 'work_reports',
  'candidate-reports': 'work_reports',
  'recording-app': 'work_reports',
  instructions: 'work_reports',
  'dataset-projects': 'dataset_tasks',
  'assignment-engine': 'dataset_tasks',
  'client-dataset-projects': 'dataset_tasks',
  'video-qc': 'dataset_tasks',
  'qc-team': 'dataset_tasks',
  'dataset-library': 'dataset_tasks',
  careers: 'careers',
  'careers-applications': 'careers',
  vendors: 'corporate_clients',
  'vendors-applications': 'corporate_clients',
  corporate: 'corporate_clients',
  'marketplace-ops': 'marketplace_quotes',
  'customer-enquiries': 'marketplace_quotes',
  meetings: 'meetings_calendly',
  'payments-access': 'orders_payments',
  'payments-refunds': 'orders_payments',
  'payments-gateway': 'orders_payments',
  finance: 'candidate_finance',
  'finance-ledger': 'candidate_finance',
  'finance-reconciliation': 'candidate_finance',
  kyc: 'kyc_verification',
  'kyc-bank': 'kyc_verification',
  'compliance-hub': 'legal_compliance',
  'email-comms': 'email_communications',
  settings: 'platform_settings',
  support: 'platform_settings',
  logs: 'security_audit_logs',
  reports: 'overview',
  'account-overview': 'overview',
  'account-profile': 'overview',
  'account-security': 'overview',
  'account-activity': 'overview',
  'account-management': 'overview',
});

export function resolveMatrixRoleKey(rawRole) {
  const norm = String(rawRole || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (norm === 'super_admin' || norm === 'superadmin') return 'super_admin';
  if (norm === 'legal_compliance_manager' || norm === 'legal_manager' || norm === 'compliance_manager') {
    return 'legal_compliance_manager';
  }
  if (norm === 'admin' || norm === 'management') return 'admin';
  if (norm === 'hr' || norm === 'hr_executive' || norm === 'hr_manager') return 'hr';
  if (norm === 'finance_executive') return 'finance_executive';
  if (norm === 'support_executive') return 'support_executive';
  if (norm === 'quality_analyst') return 'quality_analyst';
  if (norm === 'vendor' || norm === 'vendor_applicant') return 'vendor';
  if (norm === 'corporate' || norm === 'corporate_applicant' || norm === 'customer') return 'corporate';
  return 'candidate';
}

export function getRolePermissions(rawRole) {
  const key = resolveMatrixRoleKey(rawRole);
  return ROLE_PERMISSION_MATRIX[key] || ROLE_PERMISSION_MATRIX.candidate;
}

export function hasModulePermission(rawRole, moduleId, action = 'view') {
  const matrix = getRolePermissions(rawRole);
  const mod = matrix[moduleId];
  return Boolean(mod && mod[action]);
}

export function filterNavGroupsByRole(navGroups = [], rawRole) {
  return navGroups
    .map((group) => ({
      ...group,
      items: (group.items || []).filter((item) => {
        const mod = TAB_TO_RBAC_MODULE[item.id] || 'overview';
        return hasModulePermission(rawRole, mod, 'view');
      }),
    }))
    .filter((g) => g.items.length > 0);
}
