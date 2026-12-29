import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluatePasswordStrength } from '../../src/lib/firebaseAuth';
import { isRedirectAllowedForRole } from '../../src/lib/roleRouting';

const root = process.cwd();

describe('FutureZar Super Admin Account & Security Management Checks', () => {
  it('enforces strong password evaluation rules accurately', () => {
    expect(evaluatePasswordStrength('short1A').isStrongEnough).toBe(false);
    expect(evaluatePasswordStrength('alllowercase1').isStrongEnough).toBe(false);
    expect(evaluatePasswordStrength('ALLUPPERCASE1').isStrongEnough).toBe(false);
    expect(evaluatePasswordStrength('NoNumbersHere').isStrongEnough).toBe(false);
    const strong = evaluatePasswordStrength('FutureZar#2026');
    expect(strong.isStrongEnough).toBe(true);
    expect(strong.score).toBe(5);
    expect(strong.label).toBe('Strong');
  });

  it('blocks Candidates, Employees, HR, Team Leaders, and Admins from /super-admin/account routes', () => {
    expect(isRedirectAllowedForRole('/super-admin/account', 'super_admin')).toBe(true);
    expect(isRedirectAllowedForRole('/super-admin/account', 'candidate')).toBe(false);
    expect(isRedirectAllowedForRole('/super-admin/account', 'employee')).toBe(false);
    expect(isRedirectAllowedForRole('/super-admin/account', 'hr_executive')).toBe(false);
    expect(isRedirectAllowedForRole('/super-admin/account', 'team_leader')).toBe(false);
    expect(isRedirectAllowedForRole('/super-admin/account', 'admin')).toBe(false);
  });

  it('wires all 5 sidebar account sections, profile dropdown options, and /reset-password route', () => {
    const dash = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminDashboard.jsx'),
      'utf8'
    );
    const navConfig = fs.readFileSync(
      path.join(root, 'src/lib/adminNavigationConfig.js'),
      'utf8'
    );
    const routes = fs.readFileSync(path.join(root, 'src/routes/AppRoutes.jsx'), 'utf8');
    const panel = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminAccountPanel.jsx'),
      'utf8'
    );
    const secCenter = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminSecurityCenter.jsx'),
      'utf8'
    );
    const lifeCenter = fs.readFileSync(
      path.join(root, 'src/pages/superadmin/SuperAdminLifecycleCenter.jsx'),
      'utf8'
    );
    const svc = fs.readFileSync(
      path.join(root, 'src/services/superAdminAccountService.js'),
      'utf8'
    );

    expect(navConfig).toContain('My Account');
    expect(navConfig).toContain('Personal Information');
    expect(navConfig).toContain('Password & Security');
    expect(navConfig).toContain('Login Activity');
    expect(navConfig).toContain('Account Lifecycle & Data Control');
    expect(navConfig).toContain('Account Management');
    expect(dash).toContain('View Profile');
    expect(dash).toContain('Edit Profile');
    expect(dash).toContain('Change Password');
    expect(dash).toContain('Security Settings');

    expect(routes).toContain('path="/reset-password"');
    expect(routes).toContain('path="/super-admin/account/*"');

    expect(svc).toContain('ROOT SUPER ADMIN');
    expect(panel).toContain('profile.roleLabel');
    expect(panel).toContain('Firebase UID (Read-Only)');
    expect(panel).toContain('SuperAdminSecurityCenter');
    expect(panel).toContain('SuperAdminLifecycleCenter');
    expect(lifeCenter).toContain('Account Lifecycle &amp; Data Control');
    expect(lifeCenter).toContain('Export Personal Profile Data (JSON)');
    expect(lifeCenter).not.toContain('Firebase Admin SDK');
    expect(lifeCenter).not.toContain('deleteUser(');
    expect(secCenter).toContain('Spark-Limited');
    expect(svc).toContain('PRIMARY_ROOT_SUPER_ADMIN_EMAIL');
    expect(svc).toContain('ROOT_SAFEGUARD_BLOCKED');
    expect(svc).toContain('reauthenticateCurrentUser');
    expect(svc).not.toContain('deleteUser(');
  });
});
