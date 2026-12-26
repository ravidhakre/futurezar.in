/**
 * FutureZar — Centralized Candidate Portal Language Registry & Lazy Pack Loader
 *
 * Scalable configuration supporting English + 12 Indian languages initially (13 total).
 * Add future Indian languages by registering an entry here and adding a lazy loader.
 *
 * Performance & Architecture Invariants:
 * - Lazy-loads ONLY the active candidate's selected language pack via dynamic import().
 * - Caches loaded locale packs in memory so language switches are instant after first load.
 * - Never loaded on Super Admin, QC, Staff, Vendor, or Corporate portals.
 * - Never translates internal IDs, Firestore field keys, permissions, or system enums.
 */

import enMessages from './locales/en';

export const DEFAULT_PORTAL_LANGUAGE = 'en';

export const CANDIDATE_PORTAL_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', dir: 'ltr' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', dir: 'ltr' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', dir: 'ltr' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', dir: 'ltr' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', dir: 'ltr' },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', dir: 'ltr' },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', dir: 'ltr' },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', dir: 'ltr' },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', dir: 'ltr' },
  { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', dir: 'ltr' },
  { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', dir: 'ltr' },
  { code: 'ur', name: 'Urdu', nativeName: 'اُردُو', dir: 'rtl' },
];

export const PORTAL_LANGUAGE_CODES = CANDIDATE_PORTAL_LANGUAGES.map((l) => l.code);

export const PORTAL_LANGUAGE_BY_CODE = Object.fromEntries(
  CANDIDATE_PORTAL_LANGUAGES.map((lang) => [lang.code, lang])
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
};

const localeCache = new Map([['en', enMessages]]);
const inFlightLoads = new Map();

export function isPortalLanguageSupported(code) {
  const clean = String(code || '').trim().toLowerCase();
  return Boolean(PORTAL_LANGUAGE_BY_CODE[clean]);
}

export function normalizePortalLanguageCode(code) {
  const clean = String(code || '').trim().toLowerCase();
  return PORTAL_LANGUAGE_BY_CODE[clean] ? clean : DEFAULT_PORTAL_LANGUAGE;
}

export function getPortalLanguageMeta(code = DEFAULT_PORTAL_LANGUAGE) {
  return PORTAL_LANGUAGE_BY_CODE[normalizePortalLanguageCode(code)] || PORTAL_LANGUAGE_BY_CODE.en;
}

export function isPortalRtlLanguage(code = DEFAULT_PORTAL_LANGUAGE) {
  return getPortalLanguageMeta(code).dir === 'rtl';
}

export function formatLanguageOptionLabel(lang) {
  if (!lang) return 'English';
  return lang.code === 'en' ? 'English' : `${lang.nativeName} (${lang.name})`;
}

export function getEnglishMessages() {
  return enMessages;
}

export async function loadPortalLocale(code = DEFAULT_PORTAL_LANGUAGE) {
  const langCode = normalizePortalLanguageCode(code);
  if (localeCache.has(langCode)) {
    return localeCache.get(langCode);
  }
  if (inFlightLoads.has(langCode)) {
    return inFlightLoads.get(langCode);
  }

  const loader = LOCALE_LOADERS[langCode];
  if (!loader) return enMessages;

  const promise = loader()
    .then((messages) => {
      const merged = { ...enMessages, ...(messages || {}) };
      localeCache.set(langCode, merged);
      return merged;
    })
    .catch(() => enMessages)
    .finally(() => {
      inFlightLoads.delete(langCode);
    });

  inFlightLoads.set(langCode, promise);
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
