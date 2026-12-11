import { isLocalEmulatorRuntime } from '../domain/kycDomain';

/**
 * Shared resilience helper: bounded timeout + retry with exponential backoff.
 * Never retries non-retryable configuration or security failures.
 */
export async function withTimeoutAndRetry<T>(
  operation: () => Promise<T>,
  options: { timeoutMs?: number; maxRetries?: number; retryDelayMs?: number } = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxRetries = options.maxRetries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 150;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const result = await Promise.race<T>([
        operation(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`PROVIDER_TIMEOUT: Operation exceeded ${timeoutMs}ms`)), timeoutMs)
        ),
      ]);
      return result;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('PROVIDER_NOT_CONFIGURED') || msg.includes('FAIL_CLOSED')) {
        throw err;
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

// ============================================================================
// 1. EXTERNAL BANK VERIFICATION (PENNY DROP / NPCI) PROVIDER
// ============================================================================

export interface BankVerificationRequest {
  idempotencyKey: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
}

export interface BankVerificationResponse {
  ok: boolean;
  providerId: string;
  status: 'VERIFIED_BY_PROVIDER' | 'FAILED_PROVIDER' | 'PROVIDER_NOT_CONFIGURED';
  providerReference: string | null;
  accountHolderNameMatchScore: number | null;
  error?: string;
}

export interface BankVerificationProvider {
  readonly providerId: string;
  isConfigured(): boolean;
  verifyBankAccount(req: BankVerificationRequest): Promise<BankVerificationResponse>;
}

export class FailClosedBankVerificationAdapter implements BankVerificationProvider {
  readonly providerId: string;
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId = env.BANK_VERIFY_PROVIDER_NAME?.trim() || 'BANK_VERIFY_UNCONFIGURED';
  }
  isConfigured(): boolean {
    return Boolean(
      this.env.BANK_VERIFY_ENABLED === 'true' &&
        this.env.BANK_VERIFY_API_KEY?.trim() &&
        this.env.BANK_VERIFY_BASE_URL?.trim()
    );
  }
  async verifyBankAccount(_req: BankVerificationRequest): Promise<BankVerificationResponse> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        status: 'PROVIDER_NOT_CONFIGURED',
        providerReference: null,
        accountHolderNameMatchScore: null,
        error: 'External Penny-Drop/NPCI provider is not configured. Failed closed.',
      };
    }
    return {
      ok: false,
      providerId: this.providerId,
      status: 'FAILED_PROVIDER',
      providerReference: null,
      accountHolderNameMatchScore: null,
      error: 'Live external bank verification transport is intentionally disabled in local development.',
    };
  }
}

export class EmulatorBankVerificationMockAdapter implements BankVerificationProvider {
  readonly providerId = 'EMULATOR_BANK_VERIFY_MOCK';
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}
  isConfigured(): boolean {
    return isLocalEmulatorRuntime(this.env) && this.env.BANK_VERIFY_EMULATOR_MOCK === 'true';
  }
  async verifyBankAccount(req: BankVerificationRequest): Promise<BankVerificationResponse> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        status: 'PROVIDER_NOT_CONFIGURED',
        providerReference: null,
        accountHolderNameMatchScore: null,
        error: 'Emulator bank verification mock is disabled outside local emulator test mode.',
      };
    }
    return {
      ok: true,
      providerId: this.providerId,
      status: 'VERIFIED_BY_PROVIDER',
      providerReference: `EMU-PENNY-${req.idempotencyKey.slice(0, 12)}`,
      accountHolderNameMatchScore: 98,
    };
  }
}

// ============================================================================
// 2. MALWARE SCANNING ENGINE PROVIDER (FAIL-CLOSED IN PRODUCTION)
// ============================================================================

export interface MalwareScanRequest {
  storageObjectPath: string;
  sha256Hex: string;
  mimeType: string;
}

export interface MalwareScanResponse {
  ok: boolean;
  providerId: string;
  verdict: 'CLEAN' | 'INFECTED' | 'SCANNER_NOT_CONFIGURED' | 'SCAN_ERROR';
  scanReference: string | null;
  error?: string;
}

export interface MalwareScannerProvider {
  readonly providerId: string;
  isConfigured(): boolean;
  scanObject(req: MalwareScanRequest): Promise<MalwareScanResponse>;
}

export class FailClosedMalwareScannerAdapter implements MalwareScannerProvider {
  readonly providerId: string;
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId = env.MALWARE_SCANNER_PROVIDER_NAME?.trim() || 'MALWARE_SCANNER_UNCONFIGURED';
  }
  isConfigured(): boolean {
    return Boolean(
      this.env.MALWARE_SCANNER_ENABLED === 'true' &&
        this.env.MALWARE_SCANNER_ENDPOINT?.trim() &&
        this.env.MALWARE_SCANNER_API_KEY?.trim()
    );
  }
  async scanObject(_req: MalwareScanRequest): Promise<MalwareScanResponse> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        verdict: 'SCANNER_NOT_CONFIGURED',
        scanReference: null,
        error: 'Malware scanner is not configured. Production KYC approval fails closed.',
      };
    }
    return {
      ok: false,
      providerId: this.providerId,
      verdict: 'SCAN_ERROR',
      scanReference: null,
      error: 'Live malware scanner transport is disabled in local development.',
    };
  }
}

export class EmulatorMalwareScannerMockAdapter implements MalwareScannerProvider {
  readonly providerId = 'EMULATOR_MALWARE_SCANNER_MOCK';
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}
  isConfigured(): boolean {
    return isLocalEmulatorRuntime(this.env) && this.env.MALWARE_SCANNER_EMULATOR_MOCK === 'true';
  }
  async scanObject(req: MalwareScanRequest): Promise<MalwareScanResponse> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        verdict: 'SCANNER_NOT_CONFIGURED',
        scanReference: null,
        error: 'Emulator malware scanner mock is disabled outside emulator test mode.',
      };
    }
    const infected = req.storageObjectPath.toLowerCase().includes('eicar');
    return {
      ok: !infected,
      providerId: this.providerId,
      verdict: infected ? 'INFECTED' : 'CLEAN',
      scanReference: `EMU-SCAN-${req.sha256Hex.slice(0, 10)}`,
    };
  }
}

// ============================================================================
// 3. PAYOUT DISBURSEMENT PROVIDER (NEVER SIMULATES LIVE TRANSFERS)
// ============================================================================

export interface PayoutTransferRequest {
  idempotencyKey: string;
  withdrawalId: string;
  amountPaise: number;
  currency: 'INR';
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
}

export interface PayoutTransferResponse {
  ok: boolean;
  providerId: string;
  status: 'PROVIDER_NOT_CONFIGURED' | 'INITIATED' | 'FAILED';
  payoutReference: string | null;
  error?: string;
}

export interface PayoutDisbursementProvider {
  readonly providerId: string;
  isConfigured(): boolean;
  initiatePayout(req: PayoutTransferRequest): Promise<PayoutTransferResponse>;
}

export class FailClosedPayoutDisbursementAdapter implements PayoutDisbursementProvider {
  readonly providerId: string;
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId = env.PAYOUT_PROVIDER_NAME?.trim() || 'PAYOUT_PROVIDER_UNCONFIGURED';
  }
  isConfigured(): boolean {
    return Boolean(
      this.env.PAYOUT_PROVIDER_ENABLED === 'true' &&
        this.env.PAYOUT_PROVIDER_API_KEY?.trim() &&
        this.env.PAYOUT_PROVIDER_WEBHOOK_SECRET?.trim()
    );
  }
  async initiatePayout(_req: PayoutTransferRequest): Promise<PayoutTransferResponse> {
    return {
      ok: false,
      providerId: this.providerId,
      status: this.isConfigured() ? 'FAILED' : 'PROVIDER_NOT_CONFIGURED',
      payoutReference: null,
      error:
        'Automated payout disbursement is intentionally disabled; never simulates live money transfers.',
    };
  }
}

// ============================================================================
// 4. WHATSAPP / SMS NOTIFICATION PROVIDER (OPTIONAL, FAIL-CLOSED)
// ============================================================================

export interface MessagingDispatchRequest {
  channel: 'SMS' | 'WHATSAPP';
  recipientMobile: string;
  templateId: string;
  variables: Record<string, string>;
}

export interface MessagingDispatchResponse {
  ok: boolean;
  providerId: string;
  status: 'DISPATCHED_EMULATOR_MOCK' | 'PROVIDER_NOT_CONFIGURED' | 'DISPATCH_FAILED';
  error?: string;
}

export interface MessagingNotificationProvider {
  readonly providerId: string;
  isConfigured(): boolean;
  sendMessage(req: MessagingDispatchRequest): Promise<MessagingDispatchResponse>;
}

export class FailClosedMessagingAdapter implements MessagingNotificationProvider {
  readonly providerId: string;
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.providerId = env.MESSAGING_PROVIDER_NAME?.trim() || 'MESSAGING_UNCONFIGURED';
  }
  isConfigured(): boolean {
    return Boolean(
      this.env.MESSAGING_PROVIDER_ENABLED === 'true' &&
        this.env.MESSAGING_PROVIDER_API_KEY?.trim()
    );
  }
  async sendMessage(_req: MessagingDispatchRequest): Promise<MessagingDispatchResponse> {
    return {
      ok: false,
      providerId: this.providerId,
      status: this.isConfigured() ? 'DISPATCH_FAILED' : 'PROVIDER_NOT_CONFIGURED',
      error: 'External SMS/WhatsApp transport is disabled; no real messages are sent.',
    };
  }
}

export class EmulatorMessagingMockAdapter implements MessagingNotificationProvider {
  readonly providerId = 'EMULATOR_MESSAGING_MOCK';
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}
  isConfigured(): boolean {
    return isLocalEmulatorRuntime(this.env) && this.env.MESSAGING_EMULATOR_MOCK === 'true';
  }
  async sendMessage(_req: MessagingDispatchRequest): Promise<MessagingDispatchResponse> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        providerId: this.providerId,
        status: 'PROVIDER_NOT_CONFIGURED',
        error: 'Emulator messaging mock is disabled outside emulator test mode.',
      };
    }
    return {
      ok: true,
      providerId: this.providerId,
      status: 'DISPATCHED_EMULATOR_MOCK',
    };
  }
}
