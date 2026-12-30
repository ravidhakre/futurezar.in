import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COUNTRIES,
  DEFAULT_COUNTRY_ISO2,
  getCountryByIso2,
  searchCountries,
} from '../../src/data/countries';
import {
  formatCandidatePhoneDisplay,
  validateInternationalMobile,
} from '../../src/utils/phoneValidation';
import {
  evaluatePasswordRules,
  validateConfirmPassword,
  validateLoginPassword,
  validateStrongPassword,
} from '../../src/utils/validation';
import {
  CANDIDATE_PORTAL_LANGUAGES,
  getLanguageGroupsForCountry,
  isPortalRtlLanguage,
  loadPortalLocale,
  translateKey,
} from '../../src/i18n/portalLanguages';
import {
  INDUSTRY_OTHER_VALUE,
  OTHER_DEVICE_OPTION_ID,
  OTHER_RECORDING_EQUIPMENT_OPTIONS,
  formatCandidateDeviceSummary,
  formatCandidateIndustryDisplay,
} from '../../src/data/deviceModels';

const root = process.cwd();

describe('Contributor Registration Enhancements — International Mobile Validation', () => {
  it('defaults to India (+91) and supports searching major countries by name, ISO2, or dial code', () => {
    expect(DEFAULT_COUNTRY_ISO2).toBe('IN');
    expect(getCountryByIso2('IN')?.dialCode).toBe('+91');
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(40);

    expect(searchCountries('971').some((c) => c.iso2 === 'AE')).toBe(true);
    expect(searchCountries('United Kingdom').some((c) => c.iso2 === 'GB')).toBe(true);
    expect(searchCountries('US').some((c) => c.iso2 === 'US')).toBe(true);
  });

  it('validates Indian, US, UK, UAE, and Australian mobile numbers according to country rules and rejects invalid/short/long inputs', () => {
    // Valid India (+91)
    const validIn = validateInternationalMobile({ countryCode: 'IN', nationalNumber: '9876543210' });
    expect(validIn.valid).toBe(true);
    expect(validIn.e164).toBe('+919876543210');
    expect(validIn.dialCode).toBe('+91');
    expect(validIn.nationalNumber).toBe('9876543210');

    // Invalid Indian mobile (starts with 1234567890)
    const invalidIn = validateInternationalMobile({ countryCode: 'IN', nationalNumber: '1234567890' });
    expect(invalidIn.valid).toBe(false);
    expect(invalidIn.error).toContain('India (+91)');

    // Too short for India
    const shortIn = validateInternationalMobile({ countryCode: 'IN', nationalNumber: '98765' });
    expect(shortIn.valid).toBe(false);
    expect(shortIn.error.toLowerCase()).toContain('too short');

    // Too long for India
    const longIn = validateInternationalMobile({ countryCode: 'IN', nationalNumber: '9876543210123' });
    expect(longIn.valid).toBe(false);
    expect(longIn.error.toLowerCase()).toContain('too long');

    // Valid US (+1)
    const validUs = validateInternationalMobile({ countryCode: 'US', nationalNumber: '4155552671' });
    expect(validUs.valid).toBe(true);
    expect(validUs.e164).toBe('+14155552671');

    // Invalid US (+1) — 000 area code
    const invalidUs = validateInternationalMobile({ countryCode: 'US', nationalNumber: '0005551212' });
    expect(invalidUs.valid).toBe(false);

    // Valid UK (+44) & UAE (+971) & Australia (+61)
    expect(validateInternationalMobile({ countryCode: 'GB', nationalNumber: '7911123456' }).valid).toBe(true);
    expect(validateInternationalMobile({ countryCode: 'AE', nationalNumber: '501234567' }).valid).toBe(true);
    expect(validateInternationalMobile({ countryCode: 'AU', nationalNumber: '412345678' }).valid).toBe(true);

    // Empty number & invalid country
    expect(validateInternationalMobile({ countryCode: 'IN', nationalNumber: '' }).error).toContain('enter your mobile');
    expect(validateInternationalMobile({ countryCode: 'ZZ', nationalNumber: '9876543210' }).error).toContain('valid country code');
  });

  it('formats complete international phone numbers and preserves backward compatibility for legacy 10-digit Indian records', () => {
    expect(
      formatCandidatePhoneDisplay({
        dialCode: '+1',
        nationalMobile: '4155552671',
        mobileE164: '+14155552671',
      })
    ).toBe('+1 4155552671');

    expect(formatCandidatePhoneDisplay({ mobile: '+971501234567' })).toBe('+971501234567');
    expect(formatCandidatePhoneDisplay({ mobile: '9876543210' })).toBe('+91 9876543210');
    expect(formatCandidatePhoneDisplay({})).toBe('—');
  });
});

describe('Contributor Registration Enhancements — Strong Password Rules & Checklist', () => {
  it('enforces all 5 strong password rules and updates each checklist item accurately', () => {
    expect(validateStrongPassword('')).toContain('required');
    expect(validateStrongPassword('Ab1!')).toContain('at least 8');
    expect(validateStrongPassword('lowercase1!')).toContain('uppercase');
    expect(validateStrongPassword('UPPERCASE1!')).toContain('lowercase');
    expect(validateStrongPassword('NoNumbers!')).toContain('number');
    expect(validateStrongPassword('NoSpecial123')).toContain('special character');
    expect(validateStrongPassword('FutureZar@2026')).toBe('');

    const partial = evaluatePasswordRules('abc12345');
    expect(partial.minLength).toBe(true);
    expect(partial.hasUppercase).toBe(false);
    expect(partial.hasLowercase).toBe(true);
    expect(partial.hasNumber).toBe(true);
    expect(partial.hasSpecial).toBe(false);
    expect(partial.valid).toBe(false);

    const strong = evaluatePasswordRules('FutureZar#99');
    expect(strong.valid).toBe(true);

    // Confirm password mismatch & match
    expect(validateConfirmPassword('FutureZar#99', 'FutureZar#98')).toBe('Passwords do not match.');
    expect(validateConfirmPassword('FutureZar#99', 'FutureZar#99')).toBe('');

    // Existing LoginPage password check stays backward-compatible for legacy accounts
    expect(validateLoginPassword('legacy123')).toBe('');
    expect(validateLoginPassword('')).toContain('required');
  });
});

describe('Contributor Registration Enhancements — Complete Multilingual & Country Suggestions', () => {
  it('supports 39 Indian + international languages with country-based suggestions and RTL detection', async () => {
    expect(CANDIDATE_PORTAL_LANGUAGES.length).toBe(39);

    const inGroups = getLanguageGroupsForCountry('IN');
    expect(inGroups.suggested.map((l) => l.code)).toContain('en');
    expect(inGroups.suggested.map((l) => l.code)).toContain('hi');
    expect(inGroups.suggested.map((l) => l.code)).toContain('ta');
    expect(inGroups.suggested.map((l) => l.code)).toContain('bn');

    const usGroups = getLanguageGroupsForCountry('US');
    expect(usGroups.suggested.map((l) => l.code)).toEqual(['en', 'es']);

    const aeGroups = getLanguageGroupsForCountry('AE');
    expect(aeGroups.suggested.map((l) => l.code)).toContain('ar');
    expect(aeGroups.suggested.map((l) => l.code)).toContain('en');

    // International & Indian packs load cleanly with localized validation/registration strings
    for (const code of ['hi', 'bn', 'ta', 'mr', 'ur', 'es', 'fr', 'de', 'ar']) {
      const pack = await loadPortalLocale(code);
      expect(pack.loginHeading).not.toBe('Sign in to FutureZar');
      expect(pack.pwRuleMinLength).not.toBe('Minimum 8 characters');
      expect(translateKey(pack, 'valPhoneTooShort', { country: 'India', dialCode: '+91' })).toContain('+91');
    }

    expect(isPortalRtlLanguage('ar')).toBe(true);
    expect(isPortalRtlLanguage('ur')).toBe(true);
    expect(isPortalRtlLanguage('es')).toBe(false);
  });
});

describe('Contributor Registration Enhancements — Recording Device & Preferred Industry', () => {
  it('contains all 9 exact Other recording equipment options including conditional Other Device', () => {
    expect(OTHER_RECORDING_EQUIPMENT_OPTIONS.map((o) => o.label)).toEqual([
      'GoPro Action Camera',
      'Smart Glasses',
      'MacBook',
      'High-Quality Microphone',
      'DSLR or Mirrorless Camera',
      'High-Quality Webcam',
      'Tablet',
      'Windows Laptop with Built-in Camera',
      'Other Device',
    ]);
    expect(OTHER_DEVICE_OPTION_ID).toBe('other_device');
  });

  it('formats both legacy Smartphone records and new Other multi-select equipment cleanly', () => {
    // Legacy record without deviceCategory
    expect(
      formatCandidateDeviceSummary({
        deviceType: 'Android',
        brand: 'OnePlus',
        model: 'OnePlus 13',
        customModel: '',
      })
    ).toBe('Android — OnePlus — OnePlus 13');

    // New Smartphone -> iPhone
    expect(
      formatCandidateDeviceSummary({
        deviceCategory: 'Smartphone',
        deviceType: 'iPhone',
        brand: 'Apple',
        model: 'iPhone 16 Pro',
        customModel: '',
      })
    ).toBe('iPhone — Apple — iPhone 16 Pro');

    // New Other -> multiple equipment + custom device name
    expect(
      formatCandidateDeviceSummary({
        deviceCategory: 'Other',
        deviceType: 'Other',
        otherEquipment: ['gopro_action_camera', 'dslr_mirrorless_camera', 'other_device'],
        customDeviceName: 'Insta360 X4',
      })
    ).toBe('Other Equipment: GoPro Action Camera, DSLR or Mirrorless Camera, Other Device (Insta360 X4)');
  });

  it('formats Preferred Industry including Other + customIndustry cleanly', () => {
    expect(INDUSTRY_OTHER_VALUE).toBe('Other');
    expect(
      formatCandidateIndustryDisplay({
        preferredIndustry: 'Household Activities',
      })
    ).toBe('Household Activities');
    expect(
      formatCandidateIndustryDisplay({
        preferredIndustry: 'Other',
        customIndustry: 'Drone Aerial Mapping',
      })
    ).toBe('Other — Drone Aerial Mapping');
  });

  it('wires global language context in App.jsx, top form language converter, and multi-select known languages in CandidateRegistrationForm.jsx', async () => {
    const appSrc = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8');
    const regPageSrc = fs.readFileSync(path.join(root, 'src/pages/auth/RegisterPage.jsx'), 'utf8');
    const formSrc = fs.readFileSync(
      path.join(root, 'src/components/forms/CandidateRegistrationForm.jsx'),
      'utf8'
    );
    const selectSrc = fs.readFileSync(
      path.join(root, 'src/components/common/SearchableLanguageSelect.jsx'),
      'utf8'
    );
    expect(appSrc).toContain('<CandidateLanguageProvider>');
    expect(regPageSrc).toContain('register-form-website-language');
    expect(formSrc).toContain('InternationalPhoneInput');
    expect(formSrc).toContain('SearchableLanguageSelect');
    expect(formSrc).toContain('cand-known-languages');
    expect(formSrc).toContain('knownLanguages');
    expect(formSrc).not.toContain('fz-auth-glass-card mx-auto w-full max-w-3xl overflow-hidden rounded-3xl');
    expect(selectSrc).toContain('aria-multiselectable');
    expect(selectSrc).toContain('max-h-[280px]');
    expect(selectSrc).toContain('Major Indian Languages');
    expect(selectSrc).toContain('Major World Languages');
    expect(formSrc).toContain('OTHER_RECORDING_EQUIPMENT_OPTIONS');
    expect(formSrc).toContain('INDUSTRY_OTHER_VALUE');
    expect(formSrc).toContain('showChecklist');
    expect(formSrc).not.toContain('console.log(form.password');

    // Verify all 39 major Indian + World languages have UI packs and load cleanly
    const { CANDIDATE_PORTAL_LANGUAGES, loadPortalLocale } = await import('../../src/i18n/portalLanguages');
    expect(CANDIDATE_PORTAL_LANGUAGES.length).toBeGreaterThanOrEqual(39);
    for (const lang of CANDIDATE_PORTAL_LANGUAGES) {
      expect(lang.hasUiPack).toBe(true);
    }
    const jaPack = await loadPortalLocale('ja');
    expect(jaPack.regFullNameLabel).toBe('氏名');
    const ptPack = await loadPortalLocale('pt');
    expect(ptPack.regFullNameLabel).toBe('Nome Completo');
    const nePack = await loadPortalLocale('ne');
    expect(nePack.regFullNameLabel).toBe('पूरा नाम');

    // Verify all 240+ world countries, all 28 Indian States + 8 UTs (36), and Other (Enter Manually) option
    const { COUNTRIES } = await import('../../src/data/countries');
    const { INDIAN_STATES } = await import('../../src/data/mock/websiteData');
    const { OTHER_STATE_OPTION, getStatesForCountry } = await import('../../src/data/countryStates');
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(200);
    expect(INDIAN_STATES).toHaveLength(36); // 28 States + 8 Union Territories
    expect(INDIAN_STATES).toContain('Uttar Pradesh');
    expect(INDIAN_STATES).toContain('Jammu and Kashmir (UT)');
    expect(INDIAN_STATES).toContain('Ladakh (UT)');
    expect(INDIAN_STATES).toContain('Chandigarh (UT)');
    expect(INDIAN_STATES).toContain('Andaman and Nicobar Islands (UT)');
    expect(getStatesForCountry('IN')).toContain(OTHER_STATE_OPTION);
    expect(getStatesForCountry('US')).toContain(OTHER_STATE_OPTION);
    expect(formSrc).toContain('OTHER_COUNTRY_ISO2');
    expect(formSrc).toContain('OTHER_STATE_OPTION');
  });
});
