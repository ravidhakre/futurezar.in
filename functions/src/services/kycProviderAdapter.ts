/**
 * FutureZar — Phase 2B-1 External Identity Provider Adapter Interfaces (Aadhaar / PAN)
 *
 * Security Guarantees:
 * - Fail-closed by default: missing provider credentials NEVER produce a successful verification.
 * - Zero external network calls in Phase 2B-1 (local verification only).
 * - Strictly separates automated government/provider verification from manual Admin document review.
 * - Never accepts or stores Aadhaar OTP, Aadhaar biometrics, or raw unmasked IDs.
 */

export type KycIdentityProviderType = 'AADHAAR' | 'PAN';

export type ProviderVerificationOutcomeStatus =
  | 'NOT_INITIATED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PENDING_PROVIDER'
  | 'VERIFIED_BY_PROVIDER'
  | 'FAILED_PROVIDER';

export interface ProviderVerificationRequest {
  candidateUid: string;
  submissionId: string;
  maskedIdentifier: string;
  providerReferenceToken?: string;
}

export interface ProviderVerificationResult {
  ok: boolean;
  verified: boolean;
  providerId: string;
  providerStatus: ProviderVerificationOutcomeStatus;
  verificationReference: string | null;
  error?: string;
}

export interface KycIdentityProviderAdapter {
  readonly providerType: KycIdentityProviderType;
  readonly providerId: string;
  isConfigured(): boolean;
  initiateVerification(req: ProviderVerificationRequest): Promise<ProviderVerificationResult>;
  checkVerificationStatus(verificationReference: string): Promise<ProviderVerificationResult>;
}

/**
 * Fail-closed Aadhaar provider adapter.
 * Requires configured API credentials; returns PROVIDER_NOT_CONFIGURED (never verified) when absent.
 * Does NOT make external HTTP calls in Phase 2B-1.
 */
export class AadhaarKycProviderAdapter implements KycIdentityProviderAdapter {
  readonly providerType: KycIdentityProviderType = 'AADHAAR';
  readonly providerId: string;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId =
      env.KYC_AADHAAR_PROVIDER_NAME?.trim() || 'AADHAAR_PROVIDER_UNCONFIGURED';
  }

  isConfigured(): boolean {
    const endpoint = this.env.KYC_AADHAAR_PROVIDER_ENDPOINT?.trim();
    const apiKey = this.env.KYC_AADHAAR_PROVIDER_API_KEY?.trim();
    const enabled = this.env.KYC_EXTERNAL_PROVIDERS_ENABLED === 'true';
    return Boolean(enabled && endpoint && apiKey);
  }

  async initiateVerification(_req: ProviderVerificationRequest): Promise<ProviderVerificationResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        verified: false,
        providerId: this.providerId,
        providerStatus: 'PROVIDER_NOT_CONFIGURED',
        verificationReference: null,
        error:
          'Aadhaar verification provider is not configured (missing credentials or external providers disabled). Verification cannot succeed.',
      };
    }

    // External API integration intentionally disabled in Phase 2B-1 audit scope
    return {
      ok: false,
      verified: false,
      providerId: this.providerId,
      providerStatus: 'FAILED_PROVIDER',
      verificationReference: null,
      error: 'External Aadhaar provider transport is not enabled in Phase 2B-1.',
    };
  }

  async checkVerificationStatus(
    _verificationReference: string
  ): Promise<ProviderVerificationResult> {
    return {
      ok: false,
      verified: false,
      providerId: this.providerId,
      providerStatus: this.isConfigured() ? 'FAILED_PROVIDER' : 'PROVIDER_NOT_CONFIGURED',
      verificationReference: null,
      error: this.isConfigured()
        ? 'External Aadhaar provider polling is not enabled in Phase 2B-1.'
        : 'Aadhaar verification provider credentials are missing.',
    };
  }
}

/**
 * Fail-closed PAN provider adapter.
 * Requires configured API credentials; returns PROVIDER_NOT_CONFIGURED (never verified) when absent.
 * Does NOT make external HTTP calls in Phase 2B-1.
 */
export class PanKycProviderAdapter implements KycIdentityProviderAdapter {
  readonly providerType: KycIdentityProviderType = 'PAN';
  readonly providerId: string;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId = env.KYC_PAN_PROVIDER_NAME?.trim() || 'PAN_PROVIDER_UNCONFIGURED';
  }

  isConfigured(): boolean {
    const endpoint = this.env.KYC_PAN_PROVIDER_ENDPOINT?.trim();
    const apiKey = this.env.KYC_PAN_PROVIDER_API_KEY?.trim();
    const enabled = this.env.KYC_EXTERNAL_PROVIDERS_ENABLED === 'true';
    return Boolean(enabled && endpoint && apiKey);
  }

  async initiateVerification(_req: ProviderVerificationRequest): Promise<ProviderVerificationResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        verified: false,
        providerId: this.providerId,
        providerStatus: 'PROVIDER_NOT_CONFIGURED',
        verificationReference: null,
        error:
          'PAN verification provider is not configured (missing credentials or external providers disabled). Verification cannot succeed.',
      };
    }

    return {
      ok: false,
      verified: false,
      providerId: this.providerId,
      providerStatus: 'FAILED_PROVIDER',
      verificationReference: null,
      error: 'External PAN provider transport is not enabled in Phase 2B-1.',
    };
  }

  async checkVerificationStatus(
    _verificationReference: string
  ): Promise<ProviderVerificationResult> {
    return {
      ok: false,
      verified: false,
      providerId: this.providerId,
      providerStatus: this.isConfigured() ? 'FAILED_PROVIDER' : 'PROVIDER_NOT_CONFIGURED',
      verificationReference: null,
      error: this.isConfigured()
        ? 'External PAN provider polling is not enabled in Phase 2B-1.'
        : 'PAN verification provider credentials are missing.',
    };
  }
}

export function getKycIdentityProviderAdapter(
  providerType: KycIdentityProviderType,
  env: NodeJS.ProcessEnv = process.env
): KycIdentityProviderAdapter {
  if (providerType === 'AADHAAR') return new AadhaarKycProviderAdapter(env);
  return new PanKycProviderAdapter(env);
}
