/**
 * Centralized Role Normalization & Portal Routing for FutureZar.
 *
 * Security Invariant:
 * - `super_admin` is resolved strictly from verified Firebase Auth Custom Claims.
 * - Staff roles (`hr_executive`, `hr_manager`, `team_leader`, `employee`, etc.) are resolved
 *   from Firebase Auth Custom Claims or Super-Admin-authored `staff_profiles/{uid}` records
 *   (strictly write-locked to `super_admin` in `firestore.rules`).
 * - No hardcoded email bypasses exist anywhere in this module.
 */

export const STAFF_DESIGNATIONS = [
  'HR Executive',
  'HR Manager',
  'Team Leader',
  'Field Executive',
  'Operations Executive',
  'Quality Analyst',
  'Support Executive',
  'Finance Executive',
  'Custom Staff Role',
];

export const STAFF_ROLE_OPTIONS = [
  { value: 'hr_executive', label: 'HR Executive' },
  { value: 'hr_manager', label: 'HR Manager' },
  { value: 'team_leader', label: 'Team Leader' },
  { value: 'employee', label: 'Employee / Executive' },
  { value: 'operations_executive', label: 'Operations Executive' },
  { value: 'quality_analyst', label: 'Quality Analyst' },
  { value: 'support_executive', label: 'Support Executive' },
  { value: 'finance_executive', label: 'Finance Executive' },
  { value: 'management', label: 'Management' },
  { value: 'admin', label: 'Admin' },
  { value: 'custom_staff', label: 'Custom Staff Role' },
];

export const HR_ROLES = new Set(['hr', 'hr_executive', 'hr_manager']);
export const TEAM_LEADER_ROLES = new Set(['team_leader']);
export const EMPLOYEE_ROLES = new Set([
  'employee',
  'field_executive',
  'operations_executive',
  'quality_analyst',
  'support_executive',
  'finance_executive',
  'custom_staff',
]);
export const MANAGEMENT_ROLES = new Set(['admin', 'management']);

export function normalizeRole(rawRole) {
  if (typeof rawRole !== 'string') return null;
  const cleaned = rawRole.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!cleaned) return null;
  if (cleaned === 'superadmin' || cleaned === 'super_admin') return 'super_admin';
  return cleaned;
}

export function isSuperAdminRole(role) {
  return normalizeRole(role) === 'super_admin';
}

export function isStaffRole(role) {
  const norm = normalizeRole(role);
  if (!norm) return false;
  return (
    norm === 'super_admin' ||
    MANAGEMENT_ROLES.has(norm) ||
    HR_ROLES.has(norm) ||
    TEAM_LEADER_ROLES.has(norm) ||
    EMPLOYEE_ROLES.has(norm)
  );
}

export function resolveDefaultPortalForRole(role) {
  const norm = normalizeRole(role);
  if (norm === 'super_admin') return '/super-admin/dashboard';
  if (MANAGEMENT_ROLES.has(norm)) return '/management/dashboard';
  if (HR_ROLES.has(norm)) return '/hr/dashboard';
  if (TEAM_LEADER_ROLES.has(norm)) return '/team-leader/dashboard';
  if (EMPLOYEE_ROLES.has(norm)) return '/employee/dashboard';
  if (norm === 'vendor') return '/vendor/dashboard';
  if (norm === 'vendor_applicant') return '/vendor/status';
  if (norm === 'corporate') return '/corporate/dashboard';
  if (norm === 'corporate_applicant') return '/corporate/status';
  return '/candidate/dashboard';
}

export function getPortalLabelForRole(role) {
  const norm = normalizeRole(role);
  if (norm === 'super_admin') return 'Super Admin Portal';
  if (MANAGEMENT_ROLES.has(norm)) return 'Management Portal';
  if (HR_ROLES.has(norm)) return 'HR Portal';
  if (TEAM_LEADER_ROLES.has(norm)) return 'Team Leader Portal';
  if (EMPLOYEE_ROLES.has(norm)) return 'Employee Portal';
  if (norm === 'vendor') return 'Vendor Portal';
  if (norm === 'vendor_applicant') return 'Vendor Application Status';
  if (norm === 'corporate') return 'Corporate Portal';
  if (norm === 'corporate_applicant') return 'Client Application Status';
  return 'Candidate Portal';
}

/**
 * Checks whether a requested `?redirect=` path is permitted for the resolved role.
 * Prevents stale redirects (e.g., `/candidate/profile`) from hijacking Super Admin or staff logins.
 */
export function isRedirectAllowedForRole(redirectPath, role) {
  if (!redirectPath || typeof redirectPath !== 'string' || !redirectPath.startsWith('/')) {
    return false;
  }
  const norm = normalizeRole(role);
  if (redirectPath.startsWith('/super-admin')) {
    return norm === 'super_admin';
  }
  if (redirectPath.startsWith('/management')) {
    return norm === 'super_admin' || MANAGEMENT_ROLES.has(norm);
  }
  if (redirectPath.startsWith('/hr')) {
    return norm === 'super_admin' || norm === 'admin' || HR_ROLES.has(norm);
  }
  if (redirectPath.startsWith('/team-leader')) {
    return norm === 'super_admin' || norm === 'admin' || TEAM_LEADER_ROLES.has(norm);
  }
  if (redirectPath.startsWith('/employee')) {
    return norm === 'super_admin' || norm === 'admin' || EMPLOYEE_ROLES.has(norm) || HR_ROLES.has(norm) || TEAM_LEADER_ROLES.has(norm);
  }
  if (redirectPath.startsWith('/vendor/status') || redirectPath.startsWith('/vendor/activate')) {
    return norm === 'super_admin' || norm === 'admin' || norm === 'vendor' || norm === 'vendor_applicant';
  }
  if (redirectPath.startsWith('/vendor')) {
    return norm === 'super_admin' || norm === 'admin' || norm === 'vendor';
  }
  if (redirectPath.startsWith('/corporate/status') || redirectPath.startsWith('/corporate/activate')) {
    return norm === 'super_admin' || norm === 'admin' || norm === 'corporate' || norm === 'corporate_applicant';
  }
  if (redirectPath.startsWith('/corporate')) {
    return norm === 'super_admin' || norm === 'admin' || norm === 'corporate';
  }
  if (redirectPath.startsWith('/candidate')) {
    // Staff and Super Admin must NEVER be redirected into Candidate Portal
    return norm === null || norm === 'candidate';
  }
  return true;
}
