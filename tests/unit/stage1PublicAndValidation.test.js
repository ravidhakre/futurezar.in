import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluatePasswordStrength } from '../../src/lib/firebaseAuth';
import {
  validateConfirmPassword,
  validateLoginPassword,
  validatePin,
  validateStrongPassword,
} from '../../src/utils/validation';
import { validateInternationalMobile } from '../../src/utils/phoneValidation';
import {
  PUBLIC_CONTACT_EMAIL,
  PUBLIC_CONTACT_PHONE,
  PUBLIC_SITE_CONFIG,
  PUBLIC_SOCIAL_PLATFORMS,
  resolveConfiguredSocialUrl,
} from '../../src/config/publicSiteConfig';
import { COUNTRIES } from '../../src/data/countries';
import { getStatesForCountry } from '../../src/data/countryStates';
import {
  PRICING_DATASET_CATEGORIES,
  PRICING_HOUR_BANDS,
  PRICING_TIERS,
} from '../../src/pages/website/PricingPage';

const root = process.cwd();

function readSrc(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

describe('Stage 1 — Unified Five-Rule Password Policy & Existing-User Login Compatibility', () => {
  it('enforces identical five-rule strong password validation in both validation.js and firebaseAuth.evaluatePasswordStrength()', () => {
    const missingSpecial = 'FutureZar2026';
    const missingUpper = 'futurezar@2026';
    const missingLower = 'FUTUREZAR@2026';
    const missingNumber = 'FutureZar@AI';
    const tooShort = 'Fz@2026';
    const valid = 'FutureZar@2026';

    expect(validateStrongPassword(missingSpecial)).toContain('special character');
    expect(evaluatePasswordStrength(missingSpecial).isStrongEnough).toBe(false);

    expect(validateStrongPassword(missingUpper)).toContain('uppercase');
    expect(evaluatePasswordStrength(missingUpper).isStrongEnough).toBe(false);

    expect(validateStrongPassword(missingLower)).toContain('lowercase');
    expect(evaluatePasswordStrength(missingLower).isStrongEnough).toBe(false);

    expect(validateStrongPassword(missingNumber)).toContain('number');
    expect(evaluatePasswordStrength(missingNumber).isStrongEnough).toBe(false);

    expect(validateStrongPassword(tooShort)).toContain('at least 8');
    expect(evaluatePasswordStrength(tooShort).isStrongEnough).toBe(false);

    expect(validateStrongPassword(valid)).toBe('');
    expect(evaluatePasswordStrength(valid).isStrongEnough).toBe(true);
    expect(evaluatePasswordStrength(valid).score).toBe(5);
    expect(validateConfirmPassword(valid, valid)).toBe('');
    expect(validateConfirmPassword(valid, 'FutureZar@2027')).toBe('Passwords do not match.');
  });

  it('preserves existing-user login compatibility without imposing new five-rule checks on LoginPage', () => {
    expect(validateLoginPassword('legacy8char')).toBe('');
    expect(validateLoginPassword('oldpass')).toBe('');
    expect(validateLoginPassword('')).toContain('required');

    const loginSrc = readSrc('src/pages/auth/LoginPage.jsx');
    expect(loginSrc).toContain('validateLoginPassword');
    expect(loginSrc).not.toContain('validateStrongPassword');
  });

  it('wires five-rule live checklist and strong enforcement across Candidate, Vendor, Corporate, Reset Password, and Profile Change Password', () => {
    for (const file of [
      'src/components/forms/CandidateRegistrationForm.jsx',
      'src/components/forms/VendorRegistrationForm.jsx',
      'src/components/forms/CorporateRegistrationForm.jsx',
      'src/pages/auth/ResetPasswordPage.jsx',
      'src/pages/candidate/sections/CandidateSimplifiedProfile.jsx',
    ]) {
      const src = readSrc(file);
      expect(src).toContain('validateStrongPassword');
      expect(src).toContain('showChecklist');
    }
  });
});

describe('Stage 1 — International Phone Validation & International Candidate Profile Editing', () => {
  it('wires InternationalPhoneInput and E.164 normalization into Vendor and Corporate registration forms', () => {
    const vendorSrc = readSrc('src/components/forms/VendorRegistrationForm.jsx');
    const corpSrc = readSrc('src/components/forms/CorporateRegistrationForm.jsx');

    expect(vendorSrc).toContain('InternationalPhoneInput');
    expect(vendorSrc).toContain('validateInternationalMobile');
    expect(vendorSrc).toContain('phoneCheck.e164');
    expect(vendorSrc).not.toContain('validateMobile(');

    expect(corpSrc).toContain('InternationalPhoneInput');
    expect(corpSrc).toContain('validateInternationalMobile');
    expect(corpSrc).toContain('phoneCheck.e164');
    expect(corpSrc).not.toContain('validateMobile(');

    // Real international phone checks for Vendor & Corporate applicants
    expect(validateInternationalMobile({ countryCode: 'IN', nationalNumber: '9876543210' }).e164).toBe('+919876543210');
    expect(validateInternationalMobile({ countryCode: 'US', nationalNumber: '4155552671' }).e164).toBe('+14155552671');
    expect(validateInternationalMobile({ countryCode: 'GB', nationalNumber: '7400123456' }).e164).toBe('+447400123456');
    expect(validateInternationalMobile({ countryCode: 'AE', nationalNumber: '501234567' }).e164).toBe('+971501234567');
  });

  it('supports international State/Region and 3–12 alphanumeric postal code in CandidateSimplifiedProfile while preserving India 6-digit PIN', () => {
    const profileSrc = readSrc('src/pages/candidate/sections/CandidateSimplifiedProfile.jsx');
    expect(profileSrc).toContain('isIndiaProfile');
    expect(profileSrc).toContain('State / Region');
    expect(profileSrc).toContain('Postal / ZIP Code');
    expect(profileSrc).toContain('/^[A-Za-z0-9\\s-]{3,12}$/');
    expect(profileSrc).toContain('validatePin(trimmedPin, t)');

    expect(validatePin('302001')).toBe('');
    expect(validatePin('123')).toContain('6-digit');
  });
});

describe('Stage 1 — Public Website Enhancements (Pricing, Footer, Email Privacy, Vendor & How It Works)', () => {
  it('routes /pricing in AppRoutes and exposes Pricing in Header and Footer navigation', () => {
    const routesSrc = readSrc('src/routes/AppRoutes.jsx');
    const headerSrc = readSrc('src/components/layout/Header.jsx');
    const footerSrc = readSrc('src/components/layout/Footer.jsx');

    expect(routesSrc).toContain('path="/pricing"');
    expect(routesSrc).toContain('PricingPage');
    expect(headerSrc).toContain("{ label: 'Pricing', to: '/pricing' }");
    expect(footerSrc).toContain("{ label: 'Pricing', to: '/pricing' }");
  });

  it('defines Sample Data, Pilot Collections, and Enterprise Programs routing Enquire Now to Contact Us without invented fixed prices or checkout', () => {
    expect(PRICING_TIERS.map((t) => t.name)).toEqual([
      'Sample Data',
      'Pilot Collections',
      'Enterprise Programs',
    ]);
    expect(PRICING_HOUR_BANDS).toContain('500 – 1,000 Hours');
    expect(PRICING_DATASET_CATEGORIES.length).toBeGreaterThanOrEqual(6);

    const pricingSrc = readSrc('src/pages/website/PricingPage.jsx');
    expect(pricingSrc).toContain('/contact?');
    expect(pricingSrc).toContain('Enquire Now');
    expect(pricingSrc).not.toContain('Open Client Portal');
    expect(pricingSrc).not.toContain('Buy Now');
    expect(pricingSrc).not.toContain('Checkout');
    expect(pricingSrc).not.toContain('$99');

    // Regression check: InternationalPhoneInput accepts both value & nationalNumber,
    // and Candidate/Vendor/Corporate/Profile forms pass value cleanly so typing always works.
    const phoneInputSrc = readSrc('src/components/common/InternationalPhoneInput.jsx');
    expect(phoneInputSrc).toContain('resolvedValue');
    for (const formFile of [
      'src/components/forms/CandidateRegistrationForm.jsx',
      'src/components/forms/VendorRegistrationForm.jsx',
      'src/components/forms/CorporateRegistrationForm.jsx',
      'src/pages/candidate/sections/CandidateSimplifiedProfile.jsx',
    ]) {
      const src = readSrc(formFile);
      expect(src).toContain('<InternationalPhoneInput');
      expect(src).not.toContain('nationalNumber={');
    }
  });

  it('configures Footer with contact@futurezar.ai and all 5 social platforms safely disabled until genuine URLs exist', () => {
    expect(PUBLIC_CONTACT_EMAIL).toBe('contact@futurezar.ai');
    expect(PUBLIC_SITE_CONFIG.contactEmail).toBe('contact@futurezar.ai');
    expect(PUBLIC_SOCIAL_PLATFORMS.map((s) => s.label)).toEqual([
      'Instagram',
      'X',
      'YouTube',
      'Facebook',
      'LinkedIn',
    ]);
    // No invented URLs in default config
    for (const platform of PUBLIC_SOCIAL_PLATFORMS) {
      expect(platform.url).toBe('');
      expect(resolveConfiguredSocialUrl(platform.url)).toBe('');
    }
    expect(resolveConfiguredSocialUrl('https://linkedin.com/company/futurezar')).toBe(
      'https://linkedin.com/company/futurezar'
    );
    expect(resolveConfiguredSocialUrl('javascript:alert(1)')).toBe('');

    const footerSrc = readSrc('src/components/layout/Footer.jsx');
    const contactSrc = readSrc('src/pages/website/ContactPage.jsx');
    expect(PUBLIC_CONTACT_PHONE).toBe('18008901711');
    expect(PUBLIC_SITE_CONFIG.contactPhone).toBe('18008901711');
    expect(footerSrc).toContain('PUBLIC_SITE_CONFIG');
    expect(footerSrc).toContain('PUBLIC_SITE_CONFIG.contactPhone');
    expect(footerSrc).not.toContain('PUBLIC_SITE_CONFIG.websiteUrl');
    expect(contactSrc).toContain('PUBLIC_CONTACT_PHONE');
    expect(footerSrc).toContain('Instagram');
    expect(footerSrc).toContain('Facebook');
    expect(footerSrc).toContain('XBrandIcon');
    expect(footerSrc).toContain('aria-disabled="true"');
  });

  it('removes all internal admin email exposure from public-facing pages and components', () => {
    const publicDirs = ['src/pages/website', 'src/components/layout', 'src/components/website'];
    for (const dir of publicDirs) {
      const fullDir = path.join(root, dir);
      if (!fs.existsSync(fullDir)) continue;
      for (const file of fs.readdirSync(fullDir).filter((f) => f.endsWith('.jsx') || f.endsWith('.js'))) {
        const content = fs.readFileSync(path.join(fullDir, file), 'utf8');
        expect(content, `Internal admin email leaked in ${dir}/${file}`).not.toMatch(/admin@(the)?futurezar\.ai/i);
        expect(content, `Internal finance email leaked in ${dir}/${file}`).not.toMatch(/finance@(the)?futurezar\.ai/i);
        expect(content, `Legacy contact@futurezar.ai remained in ${dir}/${file}`).not.toContain('contact@futurezar.ai');
      }
    }
  });

  it('removes Preview Vendor Dashboard from BecomeVendorPage and replaces Manage Shifts & Attendance with Manage Your Team on HowItWorksPage', () => {
    const becomeVendorSrc = readSrc('src/pages/website/BecomeVendorPage.jsx');
    const howItWorksSrc = readSrc('src/pages/website/HowItWorksPage.jsx');

    expect(becomeVendorSrc).toContain('Register as Vendor');
    expect(becomeVendorSrc).not.toContain('Preview Vendor Dashboard');
    expect(becomeVendorSrc).not.toContain('/vendor/dashboard');

    expect(howItWorksSrc).toContain('Manage Your Team');
    expect(howItWorksSrc).not.toContain('Manage Shifts & Attendance');
    expect(howItWorksSrc).not.toContain('/vendor/dashboard');
  });

  it('provides full world countries, curated country-dependent state lists (including all 36 Indian states & UTs), and wires Country + State selection in Candidate & Vendor registration', () => {
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(200);
    const curatedCore = ['IN', 'US', 'GB', 'AE', 'CA', 'AU', 'DE', 'FR', 'JP', 'BR', 'SG', 'SA'];
    for (const iso2 of curatedCore) {
      const states = getStatesForCountry(iso2);
      expect(states.length, `Missing states list for ${iso2}`).toBeGreaterThanOrEqual(4);
    }
    expect(getStatesForCountry('IN').length).toBeGreaterThanOrEqual(36);
    expect(getStatesForCountry('IN')).toContain('Maharashtra');
    expect(getStatesForCountry('IN')).toContain('Ladakh (UT)');
    expect(getStatesForCountry('IN')).toContain('Puducherry (UT)');
    expect(getStatesForCountry('US')).toContain('California');
    expect(getStatesForCountry('AE')).toContain('Dubai');
    expect(getStatesForCountry('GB')).toContain('Scotland');
    expect(getStatesForCountry('CA')).toContain('Ontario');

    const candSrc = readSrc('src/components/forms/CandidateRegistrationForm.jsx');
    const vendSrc = readSrc('src/components/forms/VendorRegistrationForm.jsx');
    for (const src of [candSrc, vendSrc]) {
      expect(src).toContain('locationCountryCode');
      expect(src).toContain('locationCountryOverridden');
      expect(src).toContain('getStatesForCountry');
      expect(src).toContain('handleLocationCountryChange');
    }
  });
});
