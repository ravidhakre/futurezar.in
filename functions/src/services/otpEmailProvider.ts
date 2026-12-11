import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isLocalEmulatorRuntime } from '../domain/kycDomain';

export interface OtpDispatchRequest {
  challengeId: string;
  recipientEmail: string;
  agreementTitle: string;
  versionNumber: string;
  otpCode: string;
  expiresMinutes: number;
}

export interface OtpDispatchResult {
  ok: boolean;
  providerId: string;
  status: 'DISPATCHED' | 'DISPATCHED_EMULATOR_TEST' | 'PROVIDER_NOT_CONFIGURED' | 'DISPATCH_FAILED';
  error?: string;
}

export interface AgreementOtpEmailProvider {
  readonly providerId: string;
  isConfigured(): boolean;
  sendOtpEmail(req: OtpDispatchRequest): Promise<OtpDispatchResult>;
}

/**
 * Production Fail-Closed Email OTP Provider.
 * Missing credentials NEVER invent a fake OTP or simulate success.
 * Does NOT send real emails in Phase 2B-2.
 */
export class FailClosedOtpEmailProvider implements AgreementOtpEmailProvider {
  readonly providerId: string;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId = env.AGREEMENT_EMAIL_PROVIDER_NAME?.trim() || 'EMAIL_PROVIDER_UNCONFIGURED';
  }

  isConfigured(): boolean {
    const enabled = this.env.AGREEMENT_EMAIL_PROVIDER_ENABLED === 'true';
    const apiKey = this.env.AGREEMENT_EMAIL_API_KEY?.trim();
    const fromAddr = this.env.AGREEMENT_EMAIL_FROM?.trim();
    return Boolean(enabled && apiKey && fromAddr);
  }

  async sendOtpEmail(_req: OtpDispatchRequest): Promise<OtpDispatchResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        status: 'PROVIDER_NOT_CONFIGURED',
        error:
          'Production email OTP provider is not configured. Missing credentials fail closed; cannot send OTP.',
      };
    }

    // Real outbound email dispatch intentionally disabled during Phase 2B-2 local verification
    return {
      ok: false,
      providerId: this.providerId,
      status: 'DISPATCH_FAILED',
      error: 'External email provider transport is intentionally disabled in Phase 2B-2.',
    };
  }
}

/**
 * STRICTLY EMULATOR-ONLY Test Adapter.
 * - Refuses to activate outside local Firebase Emulator runtime.
 * - Never prints OTP to console logs or audit logs.
 * - Holds the last dispatched OTP in ephemeral process memory for automated Emulator test harnesses ONLY
 *   when `AGREEMENT_OTP_EMULATOR_TEST_MODE=true`.
 */
function emulatorOtpTempFile(challengeId: string): string {
  const safeId = challengeId.replace(/[^A-Za-z0-9_-]/g, '');
  return path.join(os.tmpdir(), `futurezar_emu_otp_${safeId}.tmp`);
}

export function peekEmulatorTestOtpForChallenge(
  challengeId: string,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  if (!isLocalEmulatorRuntime(env) || env.AGREEMENT_OTP_EMULATOR_TEST_MODE !== 'true') {
    return null;
  }
  const filePath = emulatorOtpTempFile(challengeId);
  if (!fs.existsSync(filePath)) return null;
  const otp = fs.readFileSync(filePath, 'utf8').trim();
  try {
    fs.unlinkSync(filePath);
  } catch {
    // ignore temp cleanup errors
  }
  return otp || null;
}

export class EmulatorOnlyOtpTestAdapter implements AgreementOtpEmailProvider {
  readonly providerId = 'EMULATOR_IN_MEMORY_OTP_ADAPTER';

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  isConfigured(): boolean {
    return isLocalEmulatorRuntime(this.env) && this.env.AGREEMENT_OTP_EMULATOR_TEST_MODE === 'true';
  }

  async sendOtpEmail(req: OtpDispatchRequest): Promise<OtpDispatchResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        status: 'PROVIDER_NOT_CONFIGURED',
        error: 'Emulator OTP test adapter is disabled outside local Emulator test mode.',
      };
    }
    // Ephemeral local tmp file strictly for Emulator test workers — NEVER Firestore, NEVER audit_logs, NEVER console.log!
    fs.writeFileSync(emulatorOtpTempFile(req.challengeId), req.otpCode, { encoding: 'utf8', mode: 0o600 });
    return {
      ok: true,
      providerId: this.providerId,
      status: 'DISPATCHED_EMULATOR_TEST',
    };
  }
}

export function resolveAgreementOtpEmailProvider(
  env: NodeJS.ProcessEnv = process.env
): AgreementOtpEmailProvider {
  if (isLocalEmulatorRuntime(env) && env.AGREEMENT_OTP_EMULATOR_TEST_MODE === 'true') {
    return new EmulatorOnlyOtpTestAdapter(env);
  }
  return new FailClosedOtpEmailProvider(env);
}
