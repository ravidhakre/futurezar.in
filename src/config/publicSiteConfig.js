/**
 * FutureZar — Public Website Non-Secret Site Configuration
 *
 * Centralizes public contact email, website URL, and social platform definitions.
 * - Uses `contact@futurezar.ai` for all public-facing inquiries (never internal admin emails).
 * - Social URLs remain empty (`''`) until genuine official FutureZar social links are provided
 *   or managed from the Admin Panel in a later phase — never invent placeholder URLs.
 */

export const PUBLIC_CONTACT_EMAIL = 'contact@futurezar.ai';
export const PUBLIC_CONTACT_PHONE = '18008901711';
export const PUBLIC_WEBSITE_URL = 'https://www.futurezar.ai';

export const PUBLIC_SOCIAL_PLATFORMS = [
  {
    id: 'instagram',
    label: 'Instagram',
    url: '',
  },
  {
    id: 'x',
    label: 'X',
    url: '',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    url: '',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    url: '',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    url: '',
  },
];

export const PUBLIC_SITE_CONFIG = {
  contactEmail: PUBLIC_CONTACT_EMAIL,
  contactPhone: PUBLIC_CONTACT_PHONE,
  websiteUrl: PUBLIC_WEBSITE_URL,
  socialPlatforms: PUBLIC_SOCIAL_PLATFORMS,
};

/**
 * Returns a sanitized external HTTPS URL if genuinely configured, otherwise empty string.
 */
export function resolveConfiguredSocialUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}
