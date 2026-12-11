import path from 'node:path';
import type {
  KycDocumentType,
  KycReviewAction,
  KycStatus,
  KycVerificationMethod,
} from '../types/kyc';

export const KYC_STATUSES: readonly KycStatus[] = [
  'NOT_STARTED',
  'DRAFT',
  'SUBMITTED',
  'UNDER_REVIEW',
  'RESUBMISSION_REQUIRED',
  'APPROVED',
  'REJECTED',
] as const;

export const ALLOWED_KYC_DOCUMENT_TYPES: readonly KycDocumentType[] = [
  'IDENTITY_FRONT',
  'IDENTITY_BACK',
  'ADDRESS_PROOF',
  'SELFIE_VERIFICATION',
] as const;

export const REQUIRED_KYC_DOCUMENT_TYPES: readonly KycDocumentType[] = [
  'IDENTITY_FRONT',
  'SELFIE_VERIFICATION',
] as const;

export const ALLOWED_KYC_VERIFICATION_METHODS: readonly KycVerificationMethod[] = [
  'MASKED_DOCUMENT_UPLOAD',
  'DIGILOCKER_OFFLINE_REFERENCE',
  'PROVIDER_SDK_REFERENCE',
] as const;

export const ALLOWED_KYC_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * Configurable max upload size (defaults to 5 MB).
 */
export function getKycMaxFileSizeBytes(): number {
  const fromEnv = Number(process.env.KYC_MAX_FILE_SIZE_BYTES);
  if (Number.isFinite(fromEnv) && fromEnv >= 100_000 && fromEnv <= 15 * 1024 * 1024) {
    return Math.floor(fromEnv);
  }
  return 5 * 1024 * 1024;
}

/**
 * Configurable private upload slot TTL in seconds (defaults to 900s = 15 minutes).
 */
export function getKycUploadSlotTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const fromEnv = Number(env.KYC_UPLOAD_SLOT_TTL_SECONDS);
  if (Number.isFinite(fromEnv) && fromEnv >= 60 && fromEnv <= 3600) {
    return Math.floor(fromEnv);
  }
  return 900;
}

/**
 * Explicitly distinguishes local Firebase Emulator runtime from production runtime.
 */
export function isLocalEmulatorRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.FUNCTIONS_EMULATOR === 'true' ||
    Boolean(env.FIREBASE_STORAGE_EMULATOR_HOST) ||
    Boolean(env.FIRESTORE_EMULATOR_HOST)
  );
}

/**
 * Production fail-closed malware approval requirement:
 * - In production (non-emulator): ALWAYS returns `true`. Missing or false environment
 *   variables can NEVER silently disable the malware scan approval requirement.
 * - In local Emulator runtime ONLY: defaults to `false` unless `KYC_REQUIRE_MALWARE_SCAN_CLEAN=true`.
 */
export function isMalwareCleanVerdictRequiredForApproval(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!isLocalEmulatorRuntime(env)) {
    return true;
  }
  return env.KYC_REQUIRE_MALWARE_SCAN_CLEAN === 'true';
}

/**
 * Controlled KYC submission state transitions.
 */
export const ALLOWED_KYC_TRANSITIONS: Record<KycStatus, readonly KycStatus[]> = {
  NOT_STARTED: ['DRAFT'],
  DRAFT: ['SUBMITTED', 'UNDER_REVIEW'],
  SUBMITTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'RESUBMISSION_REQUIRED'],
  RESUBMISSION_REQUIRED: ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW'],
  APPROVED: [],
  REJECTED: [],
};

/**
 * Candidate lifecycle states where KYC draft/submission is allowed.
 */
export const LIFECYCLE_STATES_ALLOWING_KYC_SUBMIT = new Set<string>([
  'KYC Pending',
  'Under Review',
]);

/**
 * Forbidden sensitive field keys that must NEVER be accepted or stored in Firestore.
 */
export const FORBIDDEN_SENSITIVE_KYC_KEYS = new Set<string>([
  'aadhaarNumber',
  'fullAadhaar',
  'aadhaarOtp',
  'otp',
  'biometric',
  'biometricData',
  'fingerprint',
  'irisData',
  'aadhaarAuthSecret',
  'authSecret',
  'rawPanNumber',
  'fullPan',
  'bankAccountNumber',
  'publicDownloadUrl',
  'downloadUrl',
]);

// Regex detecting unmasked 12-digit Aadhaar numbers (continuous or 4-4-4 grouped)
const RAW_AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
// Regex detecting unmasked Indian PAN numbers (ABCDE1234F)
const RAW_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;
// Masked identifier pattern: e.g., XXXX-XXXX-4821 or XXXXXX123F (at least 4 X/* mask chars + last 4)
const MASKED_IDENTIFIER_REGEX = /^[X*]{4,12}[- ]?[X*]{0,4}[- ]?[A-Z0-9]{4}$/i;

export function isValidKycDocumentType(val: unknown): val is KycDocumentType {
  return (
    typeof val === 'string' &&
    (ALLOWED_KYC_DOCUMENT_TYPES as readonly string[]).includes(val)
  );
}

export function isValidVerificationMethod(val: unknown): val is KycVerificationMethod {
  return (
    typeof val === 'string' &&
    (ALLOWED_KYC_VERIFICATION_METHODS as readonly string[]).includes(val)
  );
}

/**
 * Rejects any payload containing forbidden Aadhaar OTP, biometrics, secrets, or raw unmasked IDs.
 */
export function assertNoForbiddenSensitiveKycData(
  payload: Record<string, unknown>
): { ok: boolean; error?: string } {
  for (const key of Object.keys(payload)) {
    if (FORBIDDEN_SENSITIVE_KYC_KEYS.has(key)) {
      return {
        ok: false,
        error: `Field "${key}" is prohibited by FutureZar KYC privacy policy and cannot be stored.`,
      };
    }
    const val = payload[key];
    if (typeof val === 'string') {
      if (RAW_AADHAAR_REGEX.test(val)) {
        return {
          ok: false,
          error: 'Full 12-digit Aadhaar numbers are prohibited. Provide only a masked identifier (e.g., XXXX-XXXX-4821).',
        };
      }
      if (RAW_PAN_REGEX.test(val)) {
        return {
          ok: false,
          error: 'Full unmasked PAN numbers are prohibited here. Provide only a masked identifier.',
        };
      }
    }
  }
  return { ok: true };
}

export function validateMaskedIdentifier(raw: unknown): {
  ok: boolean;
  value?: string;
  error?: string;
} {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'maskedIdentifier must be a masked string (e.g., XXXX-XXXX-4821).' };
  }
  const trimmed = raw.trim().toUpperCase();
  if (RAW_AADHAAR_REGEX.test(trimmed) || RAW_PAN_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Unmasked Aadhaar or PAN detected. Supply masked identifier only (e.g., XXXX-XXXX-4821).',
    };
  }
  if (!MASKED_IDENTIFIER_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'maskedIdentifier must be masked with leading X characters and last 4 alphanumeric characters (e.g., XXXX-XXXX-4821).',
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * Sanitizes original filename strictly for display metadata (never used in storage object path!).
 */
export function sanitizeOriginalFilename(raw: unknown): {
  ok: boolean;
  filename?: string;
  error?: string;
} {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'originalFilename is required.' };
  }
  const trimmed = raw.trim();
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    return { ok: false, error: 'Invalid filename: path traversal characters are not permitted.' };
  }
  const base = path.posix.basename(trimmed).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);
  if (!base || base.startsWith('.')) {
    return { ok: false, error: 'Filename is invalid after sanitization.' };
  }
  return { ok: true, filename: base };
}

/**
 * Generates a unique, server-controlled, non-traversable Firebase Storage object path.
 * Format: kyc_private/{candidateUid}/{submissionId}/{documentId}.{ext}
 */
export function buildSafeKycStoragePath(params: {
  candidateUid: string;
  submissionId: string;
  documentId: string;
  declaredMimeType: string;
}): { ok: boolean; storageObjectPath?: string; error?: string } {
  const { candidateUid, submissionId, documentId, declaredMimeType } = params;
  const safeIdRegex = /^[A-Za-z0-9_-]{6,128}$/;

  if (
    !safeIdRegex.test(candidateUid) ||
    !safeIdRegex.test(submissionId) ||
    !safeIdRegex.test(documentId)
  ) {
    return { ok: false, error: 'Invalid identifier segment for KYC storage path.' };
  }

  const ext = MIME_TO_EXT[declaredMimeType];
  if (!ext || !ALLOWED_KYC_MIME_TYPES.has(declaredMimeType)) {
    return {
      ok: false,
      error: `Unsupported document MIME type "${declaredMimeType}". Allowed: JPEG, PNG, WebP, PDF.`,
    };
  }

  return {
    ok: true,
    storageObjectPath: `kyc_private/${candidateUid}/${submissionId}/${documentId}.${ext}`,
  };
}

/**
 * Inspects actual binary magic bytes to detect true file MIME type —
 * NEVER trusts filename extensions or client-declared Content-Type alone.
 */
export function detectMimeTypeFromMagicBytes(bytes: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;

  // PDF: %PDF- (25 50 44 46 2D)
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateKycAdminReviewAction(params: {
  currentStatus: KycStatus;
  action: unknown;
  reason: unknown;
}): {
  ok: boolean;
  nextStatus?: KycStatus;
  normalizedAction?: Extract<KycReviewAction, 'APPROVE' | 'REJECT' | 'REQUEST_RESUBMISSION'>;
  error?: string;
} {
  const { currentStatus, action, reason } = params;

  if (currentStatus !== 'UNDER_REVIEW' && currentStatus !== 'SUBMITTED') {
    return {
      ok: false,
      error: `KYC submission cannot be reviewed while in status "${currentStatus}".`,
    };
  }

  if (action !== 'APPROVE' && action !== 'REJECT' && action !== 'REQUEST_RESUBMISSION') {
    return {
      ok: false,
      error: 'Review action must be APPROVE, REJECT, or REQUEST_RESUBMISSION.',
    };
  }

  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500) {
    return {
      ok: false,
      error: 'A clear review reason (5–500 characters) is required for every KYC decision.',
    };
  }

  const nextStatus: KycStatus =
    action === 'APPROVE'
      ? 'APPROVED'
      : action === 'REJECT'
        ? 'REJECTED'
        : 'RESUBMISSION_REQUIRED';

  const allowed = ALLOWED_KYC_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    return {
      ok: false,
      error: `Transition from "${currentStatus}" to "${nextStatus}" is not permitted.`,
    };
  }

  return { ok: true, nextStatus, normalizedAction: action };
}
