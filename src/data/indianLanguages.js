/**
 * FutureZar — Language Registry (English + All 22 Scheduled Languages of India)
 *
 * Requirements:
 * - English and Hindi are the initial supported languages.
 * - Translation fields are available for all 22 Scheduled Languages of India.
 * - Urdu renders right-to-left (`dir: 'rtl'`).
 * - Missing translations MUST be shown explicitly as unavailable — never disguised as English.
 */

export const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr', isScheduled: false, initialSupported: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr', isScheduled: true, initialSupported: true },
  { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'brx', name: 'Bodo', nativeName: 'बरʼ', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'doi', name: 'Dogri', nativeName: 'डोगरी', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'ks', name: 'Kashmiri', nativeName: 'کٲشُر / कॉशुर', dir: 'rtl', isScheduled: true, initialSupported: false },
  { code: 'kok', name: 'Konkani', nativeName: 'कोंकणी', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'mai', name: 'Maithili', nativeName: 'मैथिली', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'mni', name: 'Manipuri (Meitei)', nativeName: 'মৈতৈলোন্', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'sa', name: 'Sanskrit', nativeName: 'संस्कृतम्', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'sat', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'sd', name: 'Sindhi', nativeName: 'سنڌي / सिन्धी', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', dir: 'ltr', isScheduled: true, initialSupported: false },
  { code: 'ur', name: 'Urdu', nativeName: 'اُردُو', dir: 'rtl', isScheduled: true, initialSupported: false },
];

export const SCHEDULED_INDIAN_LANGUAGES = SUPPORTED_LANGUAGES.filter((l) => l.isScheduled);

export const LANGUAGE_BY_CODE = Object.fromEntries(
  SUPPORTED_LANGUAGES.map((lang) => [lang.code, lang])
);

export const INSTRUCTION_CATEGORIES = [
  'App Download & Installation',
  'Account Login & Setup',
  'Video Recording Guidelines',
  'Lighting, Framing & Audio Quality',
  'Task Submission & Upload Rules',
  'Rejection Reasons & Quality Tips',
  'Payments & Report Tracking',
];

export function getLanguageMeta(code = 'en') {
  return LANGUAGE_BY_CODE[String(code || 'en').toLowerCase()] || LANGUAGE_BY_CODE.en;
}

export function isRtlLanguage(code = 'en') {
  return getLanguageMeta(code).dir === 'rtl';
}

export function isValidLanguageCode(code = '') {
  return Boolean(LANGUAGE_BY_CODE[String(code || '').toLowerCase()]);
}
