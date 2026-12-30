/**
 * FutureZar — Complete Global Country Registry (All 240+ ISO Countries & Territories)
 *
 * Uses `libphonenumber-js` for authoritative calling codes and ISO2 list, paired with
 * `Intl.DisplayNames` for official English names and Unicode regional flag emojis.
 * Priority countries (India + key global regions) retain curated language suggestions,
 * while every remaining world country is automatically included alphabetically.
 * Default country is India (IN, +91).
 */

import { getCountries, getCountryCallingCode } from 'libphonenumber-js';

export const DEFAULT_COUNTRY_ISO2 = 'IN';
export const OTHER_COUNTRY_ISO2 = 'OTHER';

function iso2ToFlag(iso2) {
  const code = String(iso2 || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '🌐';
  const base = 0x1f1e6;
  return String.fromCodePoint(base + (code.charCodeAt(0) - 65), base + (code.charCodeAt(1) - 65));
}

const PRIORITY_COUNTRIES = [
  {
    iso2: 'IN',
    name: 'India',
    dialCode: '+91',
    flag: '🇮🇳',
    languages: [
      'hi', 'en', 'bn', 'te', 'mr', 'ta', 'ur', 'gu', 'kn', 'or', 'ml', 'pa', 'as',
      'sa', 'ks', 'kok', 'mni', 'ne', 'sd', 'doi', 'brx', 'sat', 'mai',
    ],
  },
  { iso2: 'US', name: 'United States', dialCode: '+1', flag: '🇺🇸', languages: ['en', 'es'] },
  { iso2: 'GB', name: 'United Kingdom', dialCode: '+44', flag: '🇬🇧', languages: ['en'] },
  { iso2: 'AE', name: 'United Arab Emirates', dialCode: '+971', flag: '🇦🇪', languages: ['ar', 'en', 'hi', 'ur', 'ml', 'ta'] },
  { iso2: 'CA', name: 'Canada', dialCode: '+1', flag: '🇨🇦', languages: ['en', 'fr', 'pa', 'hi'] },
  { iso2: 'AU', name: 'Australia', dialCode: '+61', flag: '🇦🇺', languages: ['en', 'zh-CN', 'hi', 'pa'] },
  { iso2: 'SG', name: 'Singapore', dialCode: '+65', flag: '🇸🇬', languages: ['en', 'zh-CN', 'ta', 'id'] },
  { iso2: 'DE', name: 'Germany', dialCode: '+49', flag: '🇩🇪', languages: ['de', 'en', 'tr'] },
  { iso2: 'FR', name: 'France', dialCode: '+33', flag: '🇫🇷', languages: ['fr', 'en', 'ar'] },
  { iso2: 'ES', name: 'Spain', dialCode: '+34', flag: '🇪🇸', languages: ['es', 'en'] },
  { iso2: 'IT', name: 'Italy', dialCode: '+39', flag: '🇮🇹', languages: ['it', 'en'] },
  { iso2: 'NL', name: 'Netherlands', dialCode: '+31', flag: '🇳🇱', languages: ['nl', 'en'] },
  { iso2: 'PT', name: 'Portugal', dialCode: '+351', flag: '🇵🇹', languages: ['pt', 'en'] },
  { iso2: 'BR', name: 'Brazil', dialCode: '+55', flag: '🇧🇷', languages: ['pt', 'en'] },
  { iso2: 'MX', name: 'Mexico', dialCode: '+52', flag: '🇲🇽', languages: ['es', 'en'] },
  { iso2: 'SA', name: 'Saudi Arabia', dialCode: '+966', flag: '🇸🇦', languages: ['ar', 'en', 'ur', 'hi'] },
  { iso2: 'QA', name: 'Qatar', dialCode: '+974', flag: '🇶🇦', languages: ['ar', 'en', 'hi', 'ml'] },
  { iso2: 'KW', name: 'Kuwait', dialCode: '+965', flag: '🇰🇼', languages: ['ar', 'en', 'hi'] },
  { iso2: 'OM', name: 'Oman', dialCode: '+968', flag: '🇴🇲', languages: ['ar', 'en', 'hi', 'ml'] },
  { iso2: 'RU', name: 'Russia', dialCode: '+7', flag: '🇷🇺', languages: ['ru', 'en'] },
  { iso2: 'CN', name: 'China', dialCode: '+86', flag: '🇨🇳', languages: ['zh-CN', 'en'] },
  { iso2: 'TW', name: 'Taiwan', dialCode: '+886', flag: '🇹🇼', languages: ['zh-TW', 'en'] },
  { iso2: 'JP', name: 'Japan', dialCode: '+81', flag: '🇯🇵', languages: ['ja', 'en'] },
  { iso2: 'KR', name: 'South Korea', dialCode: '+82', flag: '🇰🇷', languages: ['ko', 'en'] },
  { iso2: 'TR', name: 'Turkey', dialCode: '+90', flag: '🇹🇷', languages: ['tr', 'en'] },
  { iso2: 'ID', name: 'Indonesia', dialCode: '+62', flag: '🇮🇩', languages: ['id', 'en'] },
  { iso2: 'TH', name: 'Thailand', dialCode: '+66', flag: '🇹🇭', languages: ['th', 'en'] },
  { iso2: 'VN', name: 'Vietnam', dialCode: '+84', flag: '🇻🇳', languages: ['vi', 'en'] },
  { iso2: 'MY', name: 'Malaysia', dialCode: '+60', flag: '🇲🇾', languages: ['en', 'id', 'ta', 'zh-CN'] },
  { iso2: 'PH', name: 'Philippines', dialCode: '+63', flag: '🇵🇭', languages: ['en'] },
  { iso2: 'BD', name: 'Bangladesh', dialCode: '+880', flag: '🇧🇩', languages: ['bn', 'en'] },
  { iso2: 'NP', name: 'Nepal', dialCode: '+977', flag: '🇳🇵', languages: ['ne', 'hi', 'en'] },
  { iso2: 'LK', name: 'Sri Lanka', dialCode: '+94', flag: '🇱🇰', languages: ['ta', 'en'] },
  { iso2: 'PK', name: 'Pakistan', dialCode: '+92', flag: '🇵🇰', languages: ['ur', 'pa', 'sd', 'en'] },
  { iso2: 'ZA', name: 'South Africa', dialCode: '+27', flag: '🇿🇦', languages: ['en'] },
  { iso2: 'NG', name: 'Nigeria', dialCode: '+234', flag: '🇳🇬', languages: ['en'] },
  { iso2: 'KE', name: 'Kenya', dialCode: '+254', flag: '🇰🇪', languages: ['en'] },
  { iso2: 'EG', name: 'Egypt', dialCode: '+20', flag: '🇪🇬', languages: ['ar', 'en'] },
  { iso2: 'IE', name: 'Ireland', dialCode: '+353', flag: '🇮🇪', languages: ['en'] },
  { iso2: 'NZ', name: 'New Zealand', dialCode: '+64', flag: '🇳🇿', languages: ['en'] },
  { iso2: 'CH', name: 'Switzerland', dialCode: '+41', flag: '🇨🇭', languages: ['de', 'fr', 'it', 'en'] },
  { iso2: 'SE', name: 'Sweden', dialCode: '+46', flag: '🇸🇪', languages: ['en'] },
  { iso2: 'PL', name: 'Poland', dialCode: '+48', flag: '🇵🇱', languages: ['en'] },
  { iso2: 'AR', name: 'Argentina', dialCode: '+54', flag: '🇦🇷', languages: ['es', 'en'] },
  { iso2: 'CO', name: 'Colombia', dialCode: '+57', flag: '🇨🇴', languages: ['es', 'en'] },
];

const priorityIso2Set = new Set(PRIORITY_COUNTRIES.map((c) => c.iso2));

const regionDisplayNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

const REMAINING_WORLD_COUNTRIES = getCountries()
  .filter((iso2) => !priorityIso2Set.has(iso2))
  .map((iso2) => {
    let name = iso2;
    try {
      const resolved = regionDisplayNames?.of(iso2);
      if (resolved && resolved !== iso2) name = resolved;
    } catch {
      name = iso2;
    }
    let dialCode = '';
    try {
      dialCode = `+${getCountryCallingCode(iso2)}`;
    } catch {
      dialCode = '';
    }
    return {
      iso2,
      name,
      dialCode,
      flag: iso2ToFlag(iso2),
      languages: ['en'],
    };
  })
  .filter((c) => Boolean(c.dialCode))
  .sort((a, b) => a.name.localeCompare(b.name));

export const COUNTRIES = [...PRIORITY_COUNTRIES, ...REMAINING_WORLD_COUNTRIES];

export const COUNTRY_BY_ISO2 = Object.fromEntries(
  COUNTRIES.map((c) => [c.iso2, c])
);

export function getCountryByIso2(iso2 = DEFAULT_COUNTRY_ISO2) {
  const code = String(iso2 || DEFAULT_COUNTRY_ISO2).trim().toUpperCase();
  return COUNTRY_BY_ISO2[code] || COUNTRY_BY_ISO2[DEFAULT_COUNTRY_ISO2];
}

export function isValidCountryIso2(iso2) {
  return Boolean(COUNTRY_BY_ISO2[String(iso2 || '').trim().toUpperCase()]);
}

export function searchCountries(query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return COUNTRIES;
  return COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.iso2.toLowerCase().includes(q) ||
      c.dialCode.includes(q) ||
      c.dialCode.replace('+', '').includes(q)
  );
}
