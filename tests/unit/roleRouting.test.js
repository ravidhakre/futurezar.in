import { describe, expect, it } from 'vitest';
import {
  getPortalLabelForRole,
  isRedirectAllowedForRole,
  normalizeRole,
  resolveDefaultPortalForRole,
} from '../../src/lib/roleRouting';

describe('FutureZar Super Admin & Staff Role Routing', () => {
  it('normalizes role claims accurately and routes super_admin strictly to /super-admin/dashboard', () => {
    expect(normalizeRole('super_admin')).toBe('super_admin');
    expect(normalizeRole(' SUPER_ADMIN ')).toBe('super_admin');
    expect(normalizeRole('superadmin')).toBe('super_admin');
    expect(resolveDefaultPortalForRole('super_admin')).toBe('/super-admin/dashboard');
    expect(getPortalLabelForRole('super_admin')).toBe('Super Admin Portal');
  });

  it('routes HR, Team Leader, Employee, Management, Vendor, Corporate, and Candidate to separate portals', () => {
    expect(resolveDefaultPortalForRole('hr_executive')).toBe('/hr/dashboard');
    expect(resolveDefaultPortalForRole('hr_manager')).toBe('/hr/dashboard');
    expect(resolveDefaultPortalForRole('team_leader')).toBe('/team-leader/dashboard');
    expect(resolveDefaultPortalForRole('employee')).toBe('/employee/dashboard');
    expect(resolveDefaultPortalForRole('operations_executive')).toBe('/employee/dashboard');
    expect(resolveDefaultPortalForRole('admin')).toBe('/management/dashboard');
    expect(resolveDefaultPortalForRole('vendor')).toBe('/vendor/dashboard');
    expect(resolveDefaultPortalForRole('corporate')).toBe('/corporate/dashboard');
    expect(resolveDefaultPortalForRole('candidate')).toBe('/candidate/dashboard');
    expect(resolveDefaultPortalForRole(null)).toBe('/candidate/dashboard');
  });

  it('blocks stale /candidate/profile redirects for Super Admin and all Staff roles', () => {
    expect(isRedirectAllowedForRole('/candidate/profile', 'super_admin')).toBe(false);
    expect(isRedirectAllowedForRole('/candidate/dashboard', 'super_admin')).toBe(false);
    expect(isRedirectAllowedForRole('/candidate/profile', 'hr_executive')).toBe(false);
    expect(isRedirectAllowedForRole('/candidate/profile', 'team_leader')).toBe(false);
    expect(isRedirectAllowedForRole('/candidate/profile', 'employee')).toBe(false);
    expect(isRedirectAllowedForRole('/super-admin/dashboard', 'super_admin')).toBe(true);
    expect(isRedirectAllowedForRole('/super-admin/dashboard', 'candidate')).toBe(false);
    expect(isRedirectAllowedForRole('/super-admin/dashboard', 'admin')).toBe(false);
    expect(isRedirectAllowedForRole('/candidate/profile', 'candidate')).toBe(true);
    expect(isRedirectAllowedForRole('/candidate/profile', null)).toBe(true);
  });
});
