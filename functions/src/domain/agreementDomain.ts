import crypto from 'node:crypto';
import type {
  AgreementApplicability,
  AgreementClause,
  AgreementType,
  SanitizedAgreementContent,
} from '../types/agreement';

export const ALLOWED_AGREEMENT_TYPES: readonly AgreementType[] = [
  'Candidate Work Agreement',
  'Confidentiality Agreement',
  'Data Protection Agreement',
  'Training Agreement',
  'Project-Specific Agreement',
  'Additional Terms Agreement',
] as const;

const ALLOWED_APPLICABLE_ROLES = new Set<string>(['candidate', 'vendor', 'corporate']);
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// Reject dangerous XSS payloads rather than rendering untrusted HTML
const DANGEROUS_HTML_REGEX =
  /<\s*\/?\s*(script|iframe|object|embed|svg|style|link|meta|form|img|a)\b|javascript:|vbscript:|on[a-z]+\s*=/i;

export function sanitizeStructuredText(
  raw: unknown,
  fieldName: string,
  minLen: number,
  maxLen: number
): { ok: boolean; value?: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: `${fieldName} must be a string.` };
  }
  const trimmed = raw.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    return {
      ok: false,
      error: `${fieldName} must be between ${minLen} and ${maxLen} characters.`,
    };
  }
  if (DANGEROUS_HTML_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: `${fieldName} contains disallowed HTML/script markup (stored XSS protection). Use plain structured text.`,
    };
  }
  // Strip any stray angle-bracket tags safely
  const safe = trimmed.replace(/[<>]/g, '');
  if (safe.length < minLen) {
    return { ok: false, error: `${fieldName} is too short after sanitization.` };
  }
  return { ok: true, value: safe };
}

export function isValidAgreementType(val: unknown): val is AgreementType {
  return (
    typeof val === 'string' &&
    (ALLOWED_AGREEMENT_TYPES as readonly string[]).includes(val)
  );
}

export function validateAgreementContentInput(raw: unknown): {
  ok: boolean;
  data?: SanitizedAgreementContent;
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid agreement payload.' };
  }
  const input = raw as Record<string, unknown>;

  const titleRes = sanitizeStructuredText(input.title, 'title', 3, 160);
  if (!titleRes.ok || !titleRes.value) return { ok: false, error: titleRes.error };

  if (!isValidAgreementType(input.agreementType)) {
    return { ok: false, error: 'Invalid agreementType selected.' };
  }

  const descRes = sanitizeStructuredText(input.description, 'description', 5, 500);
  if (!descRes.ok || !descRes.value) return { ok: false, error: descRes.error };

  const bodyRes = sanitizeStructuredText(input.contentBody, 'contentBody', 20, 20000);
  if (!bodyRes.ok || !bodyRes.value) return { ok: false, error: bodyRes.error };

  if (!Array.isArray(input.clauses) || input.clauses.length === 0 || input.clauses.length > 50) {
    return { ok: false, error: 'Agreement must include between 1 and 50 structured clauses.' };
  }

  const clauses: AgreementClause[] = [];
  for (let i = 0; i < input.clauses.length; i += 1) {
    const c = (input.clauses[i] || {}) as Record<string, unknown>;
    const headRes = sanitizeStructuredText(c.heading, `clause[${i}].heading`, 2, 160);
    if (!headRes.ok || !headRes.value) return { ok: false, error: headRes.error };
    const clauseBodyRes = sanitizeStructuredText(c.body, `clause[${i}].body`, 5, 4000);
    if (!clauseBodyRes.ok || !clauseBodyRes.value) {
      return { ok: false, error: clauseBodyRes.error };
    }
    const rawId = typeof c.id === 'string' && /^[A-Za-z0-9_-]{2,40}$/.test(c.id) ? c.id : `CL-${i + 1}`;
    clauses.push({
      id: rawId,
      heading: headRes.value,
      body: clauseBodyRes.value,
      order: i + 1,
    });
  }

  const effectiveDate = typeof input.effectiveDate === 'string' ? input.effectiveDate.trim() : '';
  if (!ISO_DATE_REGEX.test(effectiveDate)) {
    return { ok: false, error: 'effectiveDate must be a valid ISO date (YYYY-MM-DD).' };
  }

  let expiryDate: string | null = null;
  if (input.expiryDate !== undefined && input.expiryDate !== null && String(input.expiryDate).trim() !== '') {
    const exp = String(input.expiryDate).trim();
    if (!ISO_DATE_REGEX.test(exp)) {
      return { ok: false, error: 'expiryDate must be a valid ISO date (YYYY-MM-DD) when provided.' };
    }
    if (exp < effectiveDate) {
      return { ok: false, error: 'expiryDate cannot be earlier than effectiveDate.' };
    }
    expiryDate = exp;
  }

  const language =
    typeof input.language === 'string' && /^[a-zA-Z-]{2,15}$/.test(input.language.trim())
      ? input.language.trim()
      : 'en-IN';

  const rawApp = (input.applicability && typeof input.applicability === 'object'
    ? input.applicability
    : {}) as Record<string, unknown>;

  const rawRoles = Array.isArray(rawApp.roles) ? rawApp.roles : ['candidate'];
  const roles = Array.from(
    new Set(
      rawRoles
        .map((r) => String(r).trim().toLowerCase())
        .filter((r) => ALLOWED_APPLICABLE_ROLES.has(r))
    )
  );
  if (roles.length === 0) {
    return { ok: false, error: 'At least one valid applicability role (e.g., candidate) is required.' };
  }

  const projectIds = Array.isArray(rawApp.projectIds)
    ? Array.from(
        new Set(
          rawApp.projectIds
            .map((p) => String(p).trim())
            .filter((p) => /^[A-Za-z0-9_-]{2,64}$/.test(p))
        )
      )
    : [];

  const applicability: AgreementApplicability = {
    roles,
    projectIds,
    mandatory: rawApp.mandatory !== false,
    requireReacceptanceOnNewVersion: rawApp.requireReacceptanceOnNewVersion !== false,
  };

  return {
    ok: true,
    data: {
      title: titleRes.value,
      agreementType: input.agreementType,
      description: descRes.value,
      contentBody: bodyRes.value,
      clauses,
      effectiveDate,
      expiryDate,
      language,
      applicability,
    },
  };
}

export function nextSemanticVersion(
  currentVersion: string | null | undefined,
  bump: 'minor' | 'major' = 'minor'
): string {
  if (!currentVersion) return '1.0';
  const parts = currentVersion.split('.').map((n) => Number(n));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 0;
  return bump === 'major' ? `${major + 1}.0` : `${major}.${minor + 1}`;
}

/**
 * Deterministic SHA-256 content integrity hash over canonical immutable agreement version payload.
 */
export function computeAgreementContentHash(payload: {
  agreementId: string;
  versionNumber: string;
  title: string;
  agreementType: string;
  description: string;
  contentBody: string;
  clauses: AgreementClause[];
  effectiveDate: string;
  expiryDate: string | null;
  language: string;
}): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/**
 * Server-side applicability check (never trusts client-supplied version claims).
 */
export function isAgreementApplicableToCandidate(params: {
  version: {
    status: string;
    effectiveDate: string;
    expiryDate: string | null;
    applicability: AgreementApplicability;
  };
  candidateRole: string;
  assignedProjectId: string | null;
  todayIsoDate: string;
}): boolean {
  const { version, candidateRole, assignedProjectId, todayIsoDate } = params;
  if (version.status !== 'PUBLISHED') return false;
  if (version.effectiveDate > todayIsoDate) return false;
  if (version.expiryDate && version.expiryDate < todayIsoDate) return false;

  const roles = version.applicability?.roles || [];
  if (!roles.includes(candidateRole.toLowerCase())) return false;

  const projectIds = version.applicability?.projectIds || [];
  if (projectIds.length > 0) {
    if (!assignedProjectId || !projectIds.includes(assignedProjectId)) {
      return false;
    }
  }
  return true;
}

/**
 * Cryptographic 6-digit OTP generation + peppered, salted HMAC-SHA256 hashing + timing-safe comparison.
 * - Server-side pepper (`AGREEMENT_OTP_HMAC_PEPPER`) is stored ONLY in Firebase Secret Manager (never in Firestore or source control).
 * - Per-challenge random 16-byte salt is stored in `agreement_acceptance_challenges`.
 * - Two-step key derivation (`HMAC(pepper, domain || salt)`) defends the 6-digit OTP space (10^6) against offline brute-force even if Firestore challenge data is exposed.
 * - Plaintext OTP and server pepper are NEVER stored in Firestore or audit logs.
 */
export const MIN_OTP_HMAC_PEPPER_LENGTH = 32;

export interface OtpHmacPepperConfig {
  ok: boolean;
  activePepper?: string;
  previousPepper?: string | null;
  error?: string;
}

export function resolveOtpHmacPepperConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides?: { activePepper?: string | null; previousPepper?: string | null }
): OtpHmacPepperConfig {
  const rawActive =
    overrides?.activePepper !== undefined
      ? overrides.activePepper
      : env.AGREEMENT_OTP_HMAC_PEPPER;
  const activePepper = typeof rawActive === 'string' ? rawActive.trim() : '';

  if (activePepper.length < MIN_OTP_HMAC_PEPPER_LENGTH) {
    return {
      ok: false,
      error:
        'Server OTP HMAC pepper (AGREEMENT_OTP_HMAC_PEPPER) is missing or shorter than 32 characters. Failing closed.',
    };
  }

  const rawPrev =
    overrides?.previousPepper !== undefined
      ? overrides.previousPepper
      : env.AGREEMENT_OTP_HMAC_PEPPER_PREVIOUS;
  const trimmedPrev = typeof rawPrev === 'string' ? rawPrev.trim() : '';
  let previousPepper: string | null = null;
  if (trimmedPrev.length > 0) {
    if (trimmedPrev.length < MIN_OTP_HMAC_PEPPER_LENGTH) {
      return {
        ok: false,
        error:
          'Optional previous OTP HMAC pepper (AGREEMENT_OTP_HMAC_PEPPER_PREVIOUS) must be at least 32 characters when provided.',
      };
    }
    previousPepper = trimmedPrev;
  }

  return { ok: true, activePepper, previousPepper };
}

export function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateOtpSalt(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function hashOtpChallenge(params: {
  otpCode: string;
  salt: string;
  pepper: string;
  candidateUid: string;
  agreementId: string;
  versionId: string;
  sessionId: string;
}): string {
  const { otpCode, salt, pepper, candidateUid, agreementId, versionId, sessionId } = params;
  if (typeof pepper !== 'string' || pepper.trim().length < MIN_OTP_HMAC_PEPPER_LENGTH) {
    throw new Error('OTP HMAC hashing requires a server-side pepper of at least 32 characters.');
  }
  if (typeof salt !== 'string' || salt.trim().length < 16) {
    throw new Error('OTP HMAC hashing requires a per-challenge random salt.');
  }

  // Derive challenge-specific 256-bit key from server-side Secret Manager pepper + per-challenge salt
  const derivedKey = crypto
    .createHmac('sha256', pepper.trim())
    .update(`futurezar:agreement-otp-key:v1:${salt.trim()}`)
    .digest();

  return crypto
    .createHmac('sha256', derivedKey)
    .update(`${candidateUid}::${agreementId}::${versionId}::${sessionId}::${otpCode.trim()}`)
    .digest('hex');
}

export function verifyOtpHashTimingSafe(expectedHashHex: string, candidateHashHex: string): boolean {
  if (!/^[a-f0-9]+$/i.test(expectedHashHex) || !/^[a-f0-9]+$/i.test(candidateHashHex)) {
    return false;
  }
  const a = Buffer.from(expectedHashHex, 'hex');
  const b = Buffer.from(candidateHashHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Constant-time OTP verification supporting optional zero-downtime secret rotation
 * across the 5-minute challenge TTL via `previousPepper`.
 */
export function verifyOtpChallengeWithPeppers(params: {
  expectedHashHex: string;
  otpCode: string;
  salt: string;
  candidateUid: string;
  agreementId: string;
  versionId: string;
  sessionId: string;
  activePepper: string;
  previousPepper?: string | null;
}): { matched: boolean; usedPreviousPepper: boolean } {
  const activeHash = hashOtpChallenge({
    otpCode: params.otpCode,
    salt: params.salt,
    pepper: params.activePepper,
    candidateUid: params.candidateUid,
    agreementId: params.agreementId,
    versionId: params.versionId,
    sessionId: params.sessionId,
  });
  if (verifyOtpHashTimingSafe(params.expectedHashHex, activeHash)) {
    return { matched: true, usedPreviousPepper: false };
  }

  if (
    params.previousPepper &&
    params.previousPepper.trim().length >= MIN_OTP_HMAC_PEPPER_LENGTH
  ) {
    const prevHash = hashOtpChallenge({
      otpCode: params.otpCode,
      salt: params.salt,
      pepper: params.previousPepper,
      candidateUid: params.candidateUid,
      agreementId: params.agreementId,
      versionId: params.versionId,
      sessionId: params.sessionId,
    });
    if (verifyOtpHashTimingSafe(params.expectedHashHex, prevHash)) {
      return { matched: true, usedPreviousPepper: true };
    }
  }

  return { matched: false, usedPreviousPepper: false };
}
