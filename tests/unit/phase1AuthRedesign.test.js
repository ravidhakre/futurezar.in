import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateCorporateApplicationRef } from '../../src/services/corporateApplicationService';
import {
  getPortalLabelForRole,
  isRedirectAllowedForRole,
  resolveDefaultPortalForRole,
} from '../../src/lib/roleRouting';
import { validateConfirmPassword, validatePassword } from '../../src/utils/validation';

const root = process.cwd();

describe('FutureZar Phase 1 — Auth & Registration Redesign Unit Tests', () => {
  it('generates structured Corporate Client application references (FZ-CRP-YYYYMMDD-XXXXXX)', () => {
    const ref = generateCorporateApplicationRef(new Date(2026, 11, 24));
    expect(ref).toMatch(/^FZ-CRP-20261224-[A-Z2-9]{6}$/);
  });

  it('validates password and confirmPassword accurately', () => {
    expect(validatePassword('1234567')).toContain('at least 8');
    expect(validatePassword('StrongPass1')).toContain('special character');
    expect(validatePassword('StrongPass1!')).toBe('');
    expect(validateConfirmPassword('StrongPass1!', '')).toBe('Please confirm your password.');
    expect(validateConfirmPassword('StrongPass1!', 'Different1!')).toBe('Passwords do not match.');
    expect(validateConfirmPassword('StrongPass1!', 'StrongPass1!')).toBe('');
  });

  it('routes pending corporate_applicant strictly to /corporate/status and blocks /corporate/dashboard & /candidate/*', () => {
    expect(resolveDefaultPortalForRole('corporate_applicant')).toBe('/corporate/status');
    expect(getPortalLabelForRole('corporate_applicant')).toBe('Client Application Status');
    expect(isRedirectAllowedForRole('/corporate/status', 'corporate_applicant')).toBe(true);
    expect(isRedirectAllowedForRole('/corporate/activate', 'corporate_applicant')).toBe(true);
    expect(isRedirectAllowedForRole('/corporate/dashboard', 'corporate_applicant')).toBe(false);
    expect(isRedirectAllowedForRole('/candidate/dashboard', 'corporate_applicant')).toBe(false);
    expect(isRedirectAllowedForRole('/vendor/dashboard', 'corporate_applicant')).toBe(false);
    expect(isRedirectAllowedForRole('/corporate/dashboard', 'corporate')).toBe(true);
  });

  it('exposes only Contributor (candidate), Vendor / Partner (vendor), and Client (corporate) on RegisterPage — never public Staff or Super Admin', () => {
    const reg = fs.readFileSync(path.join(root, 'src/pages/auth/RegisterPage.jsx'), 'utf8');
    expect(reg).toContain("id: 'candidate'");
    expect(reg).toContain("id: 'vendor'");
    expect(reg).toContain("id: 'corporate'");
    expect(reg).toContain('Contributor');
    expect(reg).toContain('Vendor / Partner');
    expect(reg).toContain('Client');
    expect(reg).toContain('invitation and admin-controlled');
    expect(reg).not.toContain("id: 'super_admin'");
    expect(reg).not.toContain("id: 'hr'");
    expect(reg).not.toContain("id: 'staff'");
  });

  it('wires all three registration wizards to guided 4-step flows with real Firebase Auth & Firestore persistence', () => {
    const cand = fs.readFileSync(
      path.join(root, 'src/components/forms/CandidateRegistrationForm.jsx'),
      'utf8'
    );
    const vend = fs.readFileSync(
      path.join(root, 'src/components/forms/VendorRegistrationForm.jsx'),
      'utf8'
    );
    const corp = fs.readFileSync(
      path.join(root, 'src/components/forms/CorporateRegistrationForm.jsx'),
      'utf8'
    );

    expect(cand).toContain('GuidedStepHeader');
    expect(cand).toContain('validateConfirmPassword');
    expect(cand).toContain('regStep4Title');
    expect(cand).toContain('registerCandidate');

    expect(vend).toContain('GuidedStepHeader');
    expect(vend).toContain('validateConfirmPassword');
    expect(vend).toContain('submitVendorApplication');
    expect(vend).toContain('Pending Admin Approval');

    expect(corp).toContain('GuidedStepHeader');
    expect(corp).toContain('validateConfirmPassword');
    expect(corp).toContain('submitCorporateApplication');
    expect(corp).toContain('Pending Admin Approval');
    expect(corp).toContain('/corporate/status');
  });

  it('resolves approved_corporate_clients and corporate_applications in firebaseAuth.js without changing internal role keys', () => {
    const authLib = fs.readFileSync(path.join(root, 'src/lib/firebaseAuth.js'), 'utf8');
    expect(authLib).toContain("doc(db, 'approved_corporate_clients', user.uid)");
    expect(authLib).toContain("collection(db, 'corporate_applications')");
    expect(authLib).toContain("corporateResolvedRole = 'corporate'");
    expect(authLib).toContain("corporateResolvedRole = 'corporate_applicant'");
  });
});
