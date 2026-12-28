export const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const mobileRegex = /^[6-9]\d{9}$/;
export const pinRegex = /^\d{6}$/;

export function validateRequired(value, label, t = null) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (typeof t === 'function') {
      return t('valFieldRequired', { field: label });
    }
    return `${label} is required.`;
  }
  return '';
}

export function validateEmail(value, t = null) {
  if (!value || !String(value).trim()) {
    return typeof t === 'function' ? t('valEmailRequired') : 'Email address is required.';
  }
  if (!emailRegex.test(String(value).trim())) {
    return typeof t === 'function' ? t('valEmailInvalid') : 'Enter a valid email address.';
  }
  return '';
}

export function validateMobile(value) {
  const cleaned = String(value || '').replace(/[\s\-+]/g, '').replace(/^91/, '');
  if (!cleaned) return 'Mobile number is required.';
  if (!mobileRegex.test(cleaned)) return 'Enter a valid 10-digit Indian mobile number.';
  return '';
}

export function validatePin(value, t = null) {
  if (!value || !String(value).trim()) {
    return typeof t === 'function' ? t('valPinRequired') : 'PIN Code is required.';
  }
  if (!pinRegex.test(String(value).trim())) {
    return typeof t === 'function' ? t('valPinInvalid') : 'Enter a valid 6-digit PIN Code.';
  }
  return '';
}

/**
 * Evaluates all 5 mandatory strong password requirements individually.
 * Returns structured rule statuses for live checklist rendering & strict validation.
 */
export function evaluatePasswordRules(password = '') {
  const raw = String(password || '');
  const minLength = raw.length >= 8;
  const hasUppercase = /[A-Z]/.test(raw);
  const hasLowercase = /[a-z]/.test(raw);
  const hasNumber = /[0-9]/.test(raw);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(raw);

  const rules = [
    { id: 'minLength', key: 'pwRuleMinLength', defaultLabel: 'Minimum 8 characters', met: minLength },
    { id: 'uppercase', key: 'pwRuleUppercase', defaultLabel: 'One uppercase letter (A-Z)', met: hasUppercase },
    { id: 'lowercase', key: 'pwRuleLowercase', defaultLabel: 'One lowercase letter (a-z)', met: hasLowercase },
    { id: 'number', key: 'pwRuleNumber', defaultLabel: 'One number (0-9)', met: hasNumber },
    { id: 'special', key: 'pwRuleSpecial', defaultLabel: 'One special character (@, #, $, %, !)', met: hasSpecial },
  ];

  const metCount = rules.filter((r) => r.met).length;

  return {
    valid: metCount === rules.length,
    metCount,
    totalCount: rules.length,
    minLength,
    hasUppercase,
    hasLowercase,
    hasNumber,
    hasSpecial,
    rules,
  };
}

/**
 * Strict strong-password validator for new registrations & password changes.
 * Returns specific unmet rule guidance.
 */
export function validateStrongPassword(value, t = null) {
  const raw = String(value || '');
  if (!raw) {
    return typeof t === 'function' ? t('valPasswordRequired') : 'Password is required.';
  }
  const check = evaluatePasswordRules(raw);
  if (!check.minLength) {
    return typeof t === 'function'
      ? t('valPasswordMinLength')
      : 'Password must be at least 8 characters.';
  }
  if (!check.hasUppercase) {
    return typeof t === 'function'
      ? t('valPasswordUppercase')
      : 'Password must include at least one uppercase letter (A-Z).';
  }
  if (!check.hasLowercase) {
    return typeof t === 'function'
      ? t('valPasswordLowercase')
      : 'Password must include at least one lowercase letter (a-z).';
  }
  if (!check.hasNumber) {
    return typeof t === 'function'
      ? t('valPasswordNumber')
      : 'Password must include at least one number (0-9).';
  }
  if (!check.hasSpecial) {
    return typeof t === 'function'
      ? t('valPasswordSpecial')
      : 'Password must include at least one special character (e.g. @, #, $, %, !).';
  }
  return '';
}

/**
 * Backward-compatible alias: keeps existing registration/test imports strict while
 * LoginPage uses `validateLoginPassword` so existing accounts with older passwords are never locked out.
 */
export function validatePassword(value, t = null) {
  return validateStrongPassword(value, t);
}

export function validateLoginPassword(value, t = null) {
  if (!value) {
    return typeof t === 'function' ? t('valPasswordRequired') : 'Password is required.';
  }
  if (String(value).length < 6) {
    return typeof t === 'function' ? t('valPasswordRequired') : 'Please enter your password.';
  }
  return '';
}

export function validateConfirmPassword(password, confirmPassword, t = null) {
  if (!confirmPassword) {
    return typeof t === 'function' ? t('valConfirmPasswordRequired') : 'Please confirm your password.';
  }
  if (password !== confirmPassword) {
    return typeof t === 'function' ? t('valPasswordsMismatch') : 'Passwords do not match.';
  }
  return '';
}

export function runValidators(fields) {
  const errors = {};
  Object.entries(fields).forEach(([key, errorMsg]) => {
    if (errorMsg) errors[key] = errorMsg;
  });
  return errors;
}
