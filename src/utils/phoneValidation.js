/**
 * FutureZar — International Mobile Number Validation & Formatting (libphonenumber-js)
 *
 * - Validates national numbers strictly against the selected country's real numbering plan.
 * - Produces structured countryCode, dialCode, nationalNumber, and E.164 international format.
 * - Backward-compatible display helper for legacy 10-digit Indian candidate records.
 */

import {
  parsePhoneNumberFromString,
  validatePhoneNumberLength,
} from 'libphonenumber-js/max';
import {
  DEFAULT_COUNTRY_ISO2,
  getCountryByIso2,
  isValidCountryIso2,
} from '../data/countries';

/**
 * Validates a national mobile number for the selected country (ISO2 code).
 * Optional `t` translator localizes every error message seamlessly.
 */
export function validateInternationalMobile({
  countryCode = DEFAULT_COUNTRY_ISO2,
  nationalNumber = '',
  t = null,
} = {}) {
  const iso2 = String(countryCode || '').trim().toUpperCase();
  if (!iso2 || !isValidCountryIso2(iso2)) {
    return {
      valid: false,
      errorCode: 'INVALID_COUNTRY',
      error:
        typeof t === 'function'
          ? t('valPhoneSelectCountry')
          : 'Please select a valid country code.',
      countryCode: iso2,
      dialCode: '',
      nationalNumber: '',
      e164: '',
      formattedDisplay: '',
    };
  }

  const country = getCountryByIso2(iso2);
  const rawInput = String(nationalNumber || '').trim();
  // Strip visual separators while keeping digits only (do not silently strip country code unless user pasted with +)
  const cleanDigits = rawInput.startsWith('+')
    ? rawInput.replace(/[^\d+]/g, '')
    : rawInput.replace(/[^\d]/g, '');

  if (!cleanDigits || cleanDigits === '+') {
    return {
      valid: false,
      errorCode: 'REQUIRED',
      error:
        typeof t === 'function'
          ? t('valPhoneRequired')
          : 'Please enter your mobile number.',
      countryCode: country.iso2,
      dialCode: country.dialCode,
      nationalNumber: '',
      e164: '',
      formattedDisplay: '',
    };
  }

  const lengthCheck = validatePhoneNumberLength(cleanDigits, country.iso2);
  if (lengthCheck === 'TOO_SHORT') {
    return {
      valid: false,
      errorCode: 'TOO_SHORT',
      error:
        typeof t === 'function'
          ? t('valPhoneTooShort', { country: country.name, dialCode: country.dialCode })
          : `Mobile number is too short for ${country.name} (${country.dialCode}).`,
      countryCode: country.iso2,
      dialCode: country.dialCode,
      nationalNumber: cleanDigits,
      e164: '',
      formattedDisplay: '',
    };
  }
  if (lengthCheck === 'TOO_LONG') {
    return {
      valid: false,
      errorCode: 'TOO_LONG',
      error:
        typeof t === 'function'
          ? t('valPhoneTooLong', { country: country.name, dialCode: country.dialCode })
          : `Mobile number is too long for ${country.name} (${country.dialCode}).`,
      countryCode: country.iso2,
      dialCode: country.dialCode,
      nationalNumber: cleanDigits,
      e164: '',
      formattedDisplay: '',
    };
  }
  if (lengthCheck === 'NOT_A_NUMBER' || lengthCheck === 'INVALID_LENGTH') {
    // Some countries (e.g., India with 10-digit mobiles and 13-digit M2M numbers) report INVALID_LENGTH
    // when a mobile number has extra trailing digits. Detect that cleanly using country metadata.
    const digitsOnly = cleanDigits.replace(/\D/g, '');
    let isExtraDigitsTooLong = false;
    if (lengthCheck === 'INVALID_LENGTH' && digitsOnly.length > 7) {
      for (let len = digitsOnly.length - 1; len >= 7; len -= 1) {
        const candidate = parsePhoneNumberFromString(digitsOnly.slice(0, len), country.iso2);
        const candidateType = candidate && typeof candidate.getType === 'function' ? candidate.getType() : undefined;
        if (
          candidate &&
          candidate.isValid() &&
          (!candidateType || candidateType === 'MOBILE' || candidateType === 'FIXED_LINE_OR_MOBILE')
        ) {
          isExtraDigitsTooLong = true;
          break;
        }
      }
    }
    if (isExtraDigitsTooLong) {
      return {
        valid: false,
        errorCode: 'TOO_LONG',
        error:
          typeof t === 'function'
            ? t('valPhoneTooLong', { country: country.name, dialCode: country.dialCode })
            : `Mobile number is too long for ${country.name} (${country.dialCode}).`,
        countryCode: country.iso2,
        dialCode: country.dialCode,
        nationalNumber: cleanDigits,
        e164: '',
        formattedDisplay: '',
      };
    }

    return {
      valid: false,
      errorCode: 'INVALID_FORMAT',
      error:
        typeof t === 'function'
          ? t('valPhoneInvalidForCountry', { country: country.name, dialCode: country.dialCode })
          : `Please enter a valid mobile number for ${country.name} (${country.dialCode}).`,
      countryCode: country.iso2,
      dialCode: country.dialCode,
      nationalNumber: cleanDigits,
      e164: '',
      formattedDisplay: '',
    };
  }

  const parsed = parsePhoneNumberFromString(cleanDigits, country.iso2);
  const parsedType = parsed && typeof parsed.getType === 'function' ? parsed.getType() : undefined;
  const isMobileCapable =
    parsed &&
    parsed.isValid() &&
    (!parsedType || parsedType === 'MOBILE' || parsedType === 'FIXED_LINE_OR_MOBILE');

  if (!isMobileCapable) {
    // Also detect over-long numbers where the full string parsed as a non-mobile M2M/special range
    // (e.g. 13-digit India number whose first 10 digits are a valid mobile number).
    const digitsOnly = cleanDigits.replace(/\D/g, '');
    if (digitsOnly.length > 7) {
      for (let len = digitsOnly.length - 1; len >= 7; len -= 1) {
        const shorter = parsePhoneNumberFromString(digitsOnly.slice(0, len), country.iso2);
        const shorterType = shorter && typeof shorter.getType === 'function' ? shorter.getType() : undefined;
        if (
          shorter &&
          shorter.isValid() &&
          (!shorterType || shorterType === 'MOBILE' || shorterType === 'FIXED_LINE_OR_MOBILE')
        ) {
          return {
            valid: false,
            errorCode: 'TOO_LONG',
            error:
              typeof t === 'function'
                ? t('valPhoneTooLong', { country: country.name, dialCode: country.dialCode })
                : `Mobile number is too long for ${country.name} (${country.dialCode}).`,
            countryCode: country.iso2,
            dialCode: country.dialCode,
            nationalNumber: cleanDigits,
            e164: '',
            formattedDisplay: '',
          };
        }
      }
    }

    return {
      valid: false,
      errorCode: parsed && parsed.isValid() ? 'NOT_A_MOBILE_NUMBER' : 'INVALID_NUMBER',
      error:
        typeof t === 'function'
          ? t('valPhoneInvalidForCountry', { country: country.name, dialCode: country.dialCode })
          : `Please enter a valid mobile number for ${country.name} (${country.dialCode}).`,
      countryCode: country.iso2,
      dialCode: country.dialCode,
      nationalNumber: cleanDigits,
      e164: '',
      formattedDisplay: '',
    };
  }

  // Ensure calling code matches selected country (allows shared dialing zones like +1 US/CA or +44 GB/GG/JE)
  if (`+${parsed.countryCallingCode}` !== country.dialCode && !rawInput.startsWith('+')) {
    return {
      valid: false,
      errorCode: 'COUNTRY_MISMATCH',
      error:
        typeof t === 'function'
          ? t('valPhoneInvalidForCountry', { country: country.name, dialCode: country.dialCode })
          : `Please enter a valid mobile number for ${country.name} (${country.dialCode}).`,
      countryCode: country.iso2,
      dialCode: country.dialCode,
      nationalNumber: cleanDigits,
      e164: '',
      formattedDisplay: '',
    };
  }

  const dialCode = `+${parsed.countryCallingCode}`;
  const national = String(parsed.nationalNumber || '').trim();
  const e164 = parsed.number;

  return {
    valid: true,
    errorCode: '',
    error: '',
    countryCode: parsed.country || country.iso2,
    dialCode,
    nationalNumber: national,
    e164,
    formattedDisplay: `${dialCode} ${national}`,
  };
}

/**
 * Backward-compatible phone display helper for Admin Panel and Candidate Profile.
 * Displays complete international number with country code for both new E.164 and legacy 10-digit Indian records.
 */
export function formatCandidatePhoneDisplay(record = {}) {
  if (!record || typeof record !== 'object') return '—';
  const dialCode = String(record.dialCode || '').trim();
  const national = String(record.nationalMobile || '').trim();
  const e164 = String(record.mobileE164 || '').trim();
  const legacyMobile = String(record.mobile || '').trim();

  if (dialCode && national) {
    return `${dialCode} ${national}`;
  }
  if (e164) {
    const parsed = parsePhoneNumberFromString(e164);
    if (parsed) return `+${parsed.countryCallingCode} ${parsed.nationalNumber}`;
    return e164;
  }
  if (legacyMobile) {
    if (legacyMobile.startsWith('+')) return legacyMobile;
    if (/^[6-9]\d{9}$/.test(legacyMobile)) return `+91 ${legacyMobile}`;
    return legacyMobile;
  }
  return '—';
}
