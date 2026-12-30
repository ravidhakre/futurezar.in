/**
 * FutureZar — Centralized Multilingual Language Registry & Lazy Pack Loader
 *
 * Open, scalable registry supporting:
 * - English + 22 Scheduled Indian Languages (23 Indian/English languages)
 * - 16 Major International Languages (39 total languages initially; easily extensible)
 * - Country-aware language suggestions (`getLanguageGroupsForCountry`)
 * - RTL support for Urdu (`ur`), Arabic (`ar`), Kashmiri (`ks`), and Sindhi (`sd`)
 * - Lazy-loaded locale packs via dynamic `import()` with in-memory caching & honest English fallback.
 */

import enMessages from './locales/en';
import { getCountryByIso2 } from '../data/countries';

export const DEFAULT_PORTAL_LANGUAGE = 'en';

export const CANDIDATE_PORTAL_LANGUAGES = [
  // Primary & Scheduled Indian Languages (23)
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'ur', name: 'Urdu', nativeName: 'اُردُو', dir: 'rtl', region: 'indian', hasUiPack: true },
  { code: 'sa', name: 'Sanskrit', nativeName: 'संस्कृतम्', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'ks', name: 'Kashmiri', nativeName: 'کٲشُر / कॉशुर', dir: 'rtl', region: 'indian', hasUiPack: true },
  { code: 'kok', name: 'Konkani', nativeName: 'कोंकणी', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'mni', name: 'Manipuri', nativeName: 'মৈতৈলোন্', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'sd', name: 'Sindhi', nativeName: 'سنڌي / सिन्धी', dir: 'rtl', region: 'indian', hasUiPack: true },
  { code: 'doi', name: 'Dogri', nativeName: 'डोगरी', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'brx', name: 'Bodo', nativeName: 'बरʼ', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'sat', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', dir: 'ltr', region: 'indian', hasUiPack: true },
  { code: 'mai', name: 'Maithili', nativeName: 'मैथिली', dir: 'ltr', region: 'indian', hasUiPack: true },

  // Major International Languages (16)
  { code: 'es', name: 'Spanish', nativeName: 'Español', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'fr', name: 'French', nativeName: 'Français', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'de', name: 'German', nativeName: 'Deutsch', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', dir: 'rtl', region: 'international', hasUiPack: true },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'zh-CN', name: 'Chinese (Simplified)', nativeName: '简体中文', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'zh-TW', name: 'Chinese (Traditional)', nativeName: '繁體中文', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'ko', name: 'Korean', nativeName: '한국어', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', dir: 'ltr', region: 'international', hasUiPack: true },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', dir: 'ltr', region: 'international', hasUiPack: true },
];

export const CORE_INDIAN_PORTAL_CODES = [
  'en', 'hi', 'bn', 'te', 'mr', 'ta', 'gu', 'kn', 'ml', 'pa', 'or', 'as', 'ur',
];

export const PORTAL_LANGUAGE_CODES = CANDIDATE_PORTAL_LANGUAGES.map((l) => l.code);

export const PORTAL_LANGUAGE_BY_CODE = Object.fromEntries(
  CANDIDATE_PORTAL_LANGUAGES.map((lang) => [lang.code.toLowerCase(), lang])
);

const LOCALE_LOADERS = {
  en: async () => enMessages,
  hi: () => import('./locales/hi').then((m) => m.default),
  bn: () => import('./locales/bn').then((m) => m.default),
  te: () => import('./locales/te').then((m) => m.default),
  mr: () => import('./locales/mr').then((m) => m.default),
  ta: () => import('./locales/ta').then((m) => m.default),
  gu: () => import('./locales/gu').then((m) => m.default),
  kn: () => import('./locales/kn').then((m) => m.default),
  ml: () => import('./locales/ml').then((m) => m.default),
  pa: () => import('./locales/pa').then((m) => m.default),
  or: () => import('./locales/or').then((m) => m.default),
  as: () => import('./locales/as').then((m) => m.default),
  ur: () => import('./locales/ur').then((m) => m.default),
  es: () => import('./locales/es').then((m) => m.default),
  fr: () => import('./locales/fr').then((m) => m.default),
  de: () => import('./locales/de').then((m) => m.default),
  ar: () => import('./locales/ar').then((m) => m.default),
  // Extended Indian Scheduled Languages (lazy chunk)
  sa: () => import('./locales/indianExtendedPacks').then((m) => m.default.sa),
  ks: () => import('./locales/indianExtendedPacks').then((m) => m.default.ks),
  kok: () => import('./locales/indianExtendedPacks').then((m) => m.default.kok),
  mni: () => import('./locales/indianExtendedPacks').then((m) => m.default.mni),
  ne: () => import('./locales/indianExtendedPacks').then((m) => m.default.ne),
  sd: () => import('./locales/indianExtendedPacks').then((m) => m.default.sd),
  doi: () => import('./locales/indianExtendedPacks').then((m) => m.default.doi),
  brx: () => import('./locales/indianExtendedPacks').then((m) => m.default.brx),
  sat: () => import('./locales/indianExtendedPacks').then((m) => m.default.sat),
  mai: () => import('./locales/indianExtendedPacks').then((m) => m.default.mai),
  // Extended World Languages (lazy chunk)
  pt: () => import('./locales/worldPacks').then((m) => m.default.pt),
  ru: () => import('./locales/worldPacks').then((m) => m.default.ru),
  'zh-cn': () => import('./locales/worldPacks').then((m) => m.default['zh-cn']),
  'zh-tw': () => import('./locales/worldPacks').then((m) => m.default['zh-tw']),
  ja: () => import('./locales/worldPacks').then((m) => m.default.ja),
  ko: () => import('./locales/worldPacks').then((m) => m.default.ko),
  it: () => import('./locales/worldPacks').then((m) => m.default.it),
  nl: () => import('./locales/worldPacks').then((m) => m.default.nl),
  tr: () => import('./locales/worldPacks').then((m) => m.default.tr),
  id: () => import('./locales/worldPacks').then((m) => m.default.id),
  th: () => import('./locales/worldPacks').then((m) => m.default.th),
  vi: () => import('./locales/worldPacks').then((m) => m.default.vi),
};

const localeCache = new Map([['en', enMessages]]);
const inFlightLoads = new Map();

export function isPortalLanguageSupported(code) {
  const clean = String(code || '').trim().toLowerCase();
  return Boolean(PORTAL_LANGUAGE_BY_CODE[clean]);
}

export function normalizePortalLanguageCode(code) {
  const clean = String(code || '').trim().toLowerCase();
  return PORTAL_LANGUAGE_BY_CODE[clean]?.code || DEFAULT_PORTAL_LANGUAGE;
}

export function getPortalLanguageMeta(code = DEFAULT_PORTAL_LANGUAGE) {
  const clean = String(code || DEFAULT_PORTAL_LANGUAGE).trim().toLowerCase();
  return PORTAL_LANGUAGE_BY_CODE[clean] || PORTAL_LANGUAGE_BY_CODE.en;
}

export function isPortalRtlLanguage(code = DEFAULT_PORTAL_LANGUAGE) {
  return getPortalLanguageMeta(code).dir === 'rtl';
}

export function formatLanguageOptionLabel(lang) {
  if (!lang) return 'English';
  return lang.code === 'en' ? 'English' : `${lang.nativeName} (${lang.name})`;
}

/**
 * Returns language groups ordered for the selected country (ISO2).
 * Suggested languages for that country appear at the top; all other languages remain selectable.
 */
export function getLanguageGroupsForCountry(countryIso2 = 'IN') {
  const country = getCountryByIso2(countryIso2);
  const suggestedCodes = Array.isArray(country?.languages) ? country.languages : ['en', 'hi'];
  const suggestedSet = new Set(suggestedCodes.map((c) => c.toLowerCase()));

  const suggested = suggestedCodes
    .map((c) => PORTAL_LANGUAGE_BY_CODE[c.toLowerCase()])
    .filter(Boolean);

  const others = CANDIDATE_PORTAL_LANGUAGES.filter(
    (l) => !suggestedSet.has(l.code.toLowerCase())
  );

  return {
    country,
    suggested,
    others,
    orderedAll: [...suggested, ...others],
  };
}

export function getEnglishMessages() {
  return enMessages;
}

export async function loadPortalLocale(code = DEFAULT_PORTAL_LANGUAGE) {
  const langCode = normalizePortalLanguageCode(code);
  const loaderKey = langCode.toLowerCase();
  if (localeCache.has(loaderKey)) {
    return localeCache.get(loaderKey);
  }
  if (inFlightLoads.has(loaderKey)) {
    return inFlightLoads.get(loaderKey);
  }

  const loader = LOCALE_LOADERS[loaderKey];
  if (!loader) {
    // Graceful English fallback for registered languages without a full UI pack yet
    return enMessages;
  }

  const promise = loader()
    .then((messages) => {
      const merged = { ...enMessages, ...(messages || {}) };
      localeCache.set(loaderKey, merged);
      return merged;
    })
    .catch(() => enMessages)
    .finally(() => {
      inFlightLoads.delete(loaderKey);
    });

  inFlightLoads.set(loaderKey, promise);
  return promise;
}

export function interpolateTranslation(template, vars = null) {
  const str = String(template ?? '');
  if (!vars || typeof vars !== 'object') return str;
  return str.replace(/\{\{(\w+)\}\}/g, (_, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : ''
  );
}

export function translateKey(messages, key, vars = null) {
  const dict = messages || enMessages;
  const raw = dict[key] !== undefined ? dict[key] : enMessages[key] !== undefined ? enMessages[key] : key;
  return interpolateTranslation(raw, vars);
}
