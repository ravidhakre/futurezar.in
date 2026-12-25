export const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const mobileRegex = /^[6-9]\d{9}$/;
export const pinRegex = /^\d{6}$/;

export function validateRequired(value, label) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return `${label} is required.`;
  }
  return '';
}

export function validateEmail(value) {
  if (!value || !String(value).trim()) return 'Email address is required.';
  if (!emailRegex.test(String(value).trim())) return 'Enter a valid email address.';
  return '';
}

export function validateMobile(value) {
  const cleaned = String(value || '').replace(/[\s\-+]/g, '').replace(/^91/, '');
  if (!cleaned) return 'Mobile number is required.';
  if (!mobileRegex.test(cleaned)) return 'Enter a valid 10-digit Indian mobile number.';
  return '';
}

export function validatePin(value) {
  if (!value || !String(value).trim()) return 'PIN Code is required.';
  if (!pinRegex.test(String(value).trim())) return 'Enter a valid 6-digit PIN Code.';
  return '';
}

export function validatePassword(value) {
  if (!value) return 'Password is required.';
  if (String(value).length < 8) return 'Password must be at least 8 characters.';
  return '';
}

export function validateConfirmPassword(password, confirmPassword) {
  if (!confirmPassword) return 'Please confirm your password.';
  if (password !== confirmPassword) return 'Passwords do not match.';
  return '';
}

export function runValidators(fields) {
  const errors = {};
  Object.entries(fields).forEach(([key, errorMsg]) => {
    if (errorMsg) errors[key] = errorMsg;
  });
  return errors;
}
