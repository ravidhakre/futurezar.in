import crypto from 'node:crypto';
import { isLocalEmulatorRuntime } from '../domain/kycDomain';

export const BANK_ENVELOPE_VERSION = 'aes-256-gcm-kms-v1' as const;
const BANK_ENVELOPE_AAD = Buffer.from('futurezar:bank-vault:v1', 'utf8');
const DEK_LENGTH_BYTES = 32; // AES-256
const GCM_IV_LENGTH_BYTES = 12; // 96-bit standard GCM IV
const MIN_EMULATOR_KEK_LENGTH = 32;

export interface EncryptedBankFieldEnvelope {
  version: typeof BANK_ENVELOPE_VERSION;
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  wrappedDekB64: string;
  kmsKeyVersion: string;
  encryptedAtIso: string;
}

export interface KmsKeyWrapper {
  readonly providerId: string;
  readonly keyVersion: string;
  isConfigured(): boolean;
  wrapDek(dek: Buffer): Promise<{ wrappedDekB64: string; kmsKeyVersion: string }>;
  unwrapDek(wrappedDekB64: string, kmsKeyVersion: string): Promise<Buffer>;
}

/**
 * Production Fail-Closed Google Cloud KMS Envelope Wrapper.
 *
 * Configuration (environment variable names only — NEVER hardcode credentials):
 * - BANK_KMS_ENABLED=true
 * - BANK_KMS_KEY_RESOURCE_NAME=projects/<id>/locations/<loc>/keyRings/<ring>/cryptoKeys/<key>
 * - BANK_KMS_KEY_VERSION=projects/<id>/locations/<loc>/keyRings/<ring>/cryptoKeys/<key>/cryptoKeyVersions/<v>
 *
 * IAM Requirement:
 * - Only the trusted Cloud Functions runtime service account may hold
 *   roles/cloudkms.cryptoKeyEncrypterDecrypter on the target CryptoKey.
 *
 * Production Safety:
 * - Missing configuration ALWAYS fails closed (`KMS_NOT_CONFIGURED`).
 * - Never falls back to plaintext or a static key in production.
 * - Live Google Cloud KMS network calls require an authorized GCP runtime with ADC/Workload Identity
 *   and are intentionally blocked during local development/testing without live GCP credentials.
 */
export class GoogleCloudKmsWrapper implements KmsKeyWrapper {
  readonly providerId = 'GOOGLE_CLOUD_KMS';
  readonly keyVersion: string;
  private readonly enabled: boolean;
  private readonly keyResourceName: string;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.enabled = env.BANK_KMS_ENABLED === 'true';
    this.keyResourceName = (env.BANK_KMS_KEY_RESOURCE_NAME || '').trim();
    this.keyVersion = (env.BANK_KMS_KEY_VERSION || this.keyResourceName).trim();
  }

  isConfigured(): boolean {
    return Boolean(
      this.enabled &&
        /^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+/.test(
          this.keyResourceName
        )
    );
  }

  async wrapDek(_dek: Buffer): Promise<{ wrappedDekB64: string; kmsKeyVersion: string }> {
    if (!this.isConfigured()) {
      throw new Error(
        'KMS_NOT_CONFIGURED: Production Google Cloud KMS is not configured. Bank vault encryption failed closed.'
      );
    }
    throw new Error(
      'KMS_TRANSPORT_NOT_ENABLED: Live Google Cloud KMS API transport is disabled until authorized GCP production deployment with Workload Identity/ADC.'
    );
  }

  async unwrapDek(_wrappedDekB64: string, _kmsKeyVersion: string): Promise<Buffer> {
    if (!this.isConfigured()) {
      throw new Error(
        'KMS_NOT_CONFIGURED: Production Google Cloud KMS is not configured. Bank vault decryption failed closed.'
      );
    }
    throw new Error(
      'KMS_TRANSPORT_NOT_ENABLED: Live Google Cloud KMS API transport is disabled until authorized GCP production deployment with Workload Identity/ADC.'
    );
  }
}

/**
 * STRICTLY EMULATOR-ONLY Envelope Key Wrapper for local automated tests.
 * - Refuses to activate outside local Firebase Emulator runtime.
 * - Requires runtime-supplied BANK_KMS_EMULATOR_KEK (>= 32 chars, never hardcoded/committed).
 * - Uses genuine AES-256-GCM wrapping of per-record random DEKs to exercise full envelope encryption,
 *   decryption, tamper detection, and key-rotation flows locally with synthetic data only.
 */
export class EmulatorOnlyKmsWrapper implements KmsKeyWrapper {
  readonly providerId = 'EMULATOR_ONLY_KMS_WRAPPER';
  readonly keyVersion: string;
  private readonly kekMaterial: string;
  private readonly previousKekMaterial: string | null;
  private readonly emulatorAllowed: boolean;

  constructor(
    env: NodeJS.ProcessEnv = process.env,
    overrides?: { keyVersion?: string; kekMaterial?: string; previousKekMaterial?: string | null }
  ) {
    this.emulatorAllowed =
      isLocalEmulatorRuntime(env) && env.BANK_KMS_EMULATOR_TEST_MODE === 'true';
    this.kekMaterial = (overrides?.kekMaterial ?? env.BANK_KMS_EMULATOR_KEK ?? '').trim();
    const prev = (
      overrides?.previousKekMaterial ??
      env.BANK_KMS_EMULATOR_KEK_PREVIOUS ??
      ''
    ).trim();
    this.previousKekMaterial = prev.length >= MIN_EMULATOR_KEK_LENGTH ? prev : null;
    this.keyVersion =
      (overrides?.keyVersion ?? env.BANK_KMS_EMULATOR_KEY_VERSION ?? 'emulator/bank-kek/v1').trim();
  }

  isConfigured(): boolean {
    return this.emulatorAllowed && this.kekMaterial.length >= MIN_EMULATOR_KEK_LENGTH;
  }

  private deriveWrapKey(material: string): Buffer {
    return crypto
      .createHash('sha256')
      .update(`futurezar:emulator-kms-kek:${material}`)
      .digest();
  }

  async wrapDek(dek: Buffer): Promise<{ wrappedDekB64: string; kmsKeyVersion: string }> {
    if (!this.isConfigured()) {
      throw new Error(
        'EMULATOR_KMS_DISABLED: Emulator KMS wrapper is disabled outside local Emulator test mode or missing BANK_KMS_EMULATOR_KEK.'
      );
    }
    const kek = this.deriveWrapKey(this.kekMaterial);
    const iv = crypto.randomBytes(GCM_IV_LENGTH_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
    cipher.setAAD(Buffer.from(this.keyVersion, 'utf8'));
    const enc = Buffer.concat([cipher.update(dek), cipher.final()]);
    const tag = cipher.getAuthTag();
    // Format: iv(12) || tag(16) || ciphertext
    const packed = Buffer.concat([iv, tag, enc]);
    kek.fill(0);
    return { wrappedDekB64: packed.toString('base64'), kmsKeyVersion: this.keyVersion };
  }

  private tryUnwrapWith(material: string, packed: Buffer, aadVersion: string): Buffer {
    const kek = this.deriveWrapKey(material);
    try {
      const iv = packed.subarray(0, GCM_IV_LENGTH_BYTES);
      const tag = packed.subarray(GCM_IV_LENGTH_BYTES, GCM_IV_LENGTH_BYTES + 16);
      const enc = packed.subarray(GCM_IV_LENGTH_BYTES + 16);
      const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
      decipher.setAAD(Buffer.from(aadVersion, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]);
    } finally {
      kek.fill(0);
    }
  }

  async unwrapDek(wrappedDekB64: string, kmsKeyVersion: string): Promise<Buffer> {
    if (!this.isConfigured()) {
      throw new Error(
        'EMULATOR_KMS_DISABLED: Emulator KMS wrapper is disabled outside local Emulator test mode.'
      );
    }
    const packed = Buffer.from(wrappedDekB64, 'base64');
    if (packed.length <= GCM_IV_LENGTH_BYTES + 16) {
      throw new Error('Malformed wrapped DEK payload.');
    }
    try {
      return this.tryUnwrapWith(this.kekMaterial, packed, kmsKeyVersion);
    } catch (primaryErr) {
      if (this.previousKekMaterial) {
        return this.tryUnwrapWith(this.previousKekMaterial, packed, kmsKeyVersion);
      }
      throw primaryErr;
    }
  }
}

export function resolveBankKmsWrapper(env: NodeJS.ProcessEnv = process.env): KmsKeyWrapper {
  if (isLocalEmulatorRuntime(env) && env.BANK_KMS_EMULATOR_TEST_MODE === 'true') {
    return new EmulatorOnlyKmsWrapper(env);
  }
  return new GoogleCloudKmsWrapper(env);
}

/**
 * Encrypts a sensitive bank field using AES-256-GCM envelope encryption with a fresh random DEK.
 * Zeroes the plaintext DEK buffer immediately after wrapping.
 */
export async function encryptBankFieldEnvelope(
  plaintext: string,
  wrapper: KmsKeyWrapper
): Promise<EncryptedBankFieldEnvelope> {
  if (!wrapper.isConfigured()) {
    throw new Error(
      `KMS_NOT_CONFIGURED: Active wrapper (${wrapper.providerId}) is not configured. Refusing to store plaintext bank data.`
    );
  }
  const dek = crypto.randomBytes(DEK_LENGTH_BYTES);
  const iv = crypto.randomBytes(GCM_IV_LENGTH_BYTES);
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
    cipher.setAAD(BANK_ENVELOPE_AAD);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const { wrappedDekB64, kmsKeyVersion } = await wrapper.wrapDek(dek);

    return {
      version: BANK_ENVELOPE_VERSION,
      ciphertextB64: ciphertext.toString('base64'),
      ivB64: iv.toString('base64'),
      authTagB64: authTag.toString('base64'),
      wrappedDekB64,
      kmsKeyVersion,
      encryptedAtIso: new Date().toISOString(),
    };
  } finally {
    dek.fill(0);
  }
}

/**
 * Decrypts an AES-256-GCM bank envelope strictly in trusted backend memory.
 * Zeroes the unwrapped DEK buffer immediately after decryption.
 */
export async function decryptBankFieldEnvelope(
  envelope: EncryptedBankFieldEnvelope,
  wrapper: KmsKeyWrapper
): Promise<string> {
  if (!wrapper.isConfigured()) {
    throw new Error(
      `KMS_NOT_CONFIGURED: Active wrapper (${wrapper.providerId}) is not configured. Cannot decrypt bank vault.`
    );
  }
  if (!envelope || envelope.version !== BANK_ENVELOPE_VERSION) {
    throw new Error('Unsupported or malformed bank encryption envelope.');
  }

  const dek = await wrapper.unwrapDek(envelope.wrappedDekB64, envelope.kmsKeyVersion);
  try {
    const iv = Buffer.from(envelope.ivB64, 'base64');
    const authTag = Buffer.from(envelope.authTagB64, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertextB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAAD(BANK_ENVELOPE_AAD);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return plaintext;
  } finally {
    dek.fill(0);
  }
}

/**
 * Key rotation & re-encryption helper: unwraps DEK under old/current wrapper, decrypts,
 * and re-encrypts with a fresh random DEK under the target KMS key version.
 */
export async function reencryptBankFieldEnvelope(
  envelope: EncryptedBankFieldEnvelope,
  sourceWrapper: KmsKeyWrapper,
  targetWrapper: KmsKeyWrapper
): Promise<EncryptedBankFieldEnvelope> {
  const plaintext = await decryptBankFieldEnvelope(envelope, sourceWrapper);
  return encryptBankFieldEnvelope(plaintext, targetWrapper);
}

export function isEncryptedBankEnvelope(val: unknown): val is EncryptedBankFieldEnvelope {
  if (!val || typeof val !== 'object') return false;
  const o = val as Record<string, unknown>;
  return (
    o.version === BANK_ENVELOPE_VERSION &&
    typeof o.ciphertextB64 === 'string' &&
    typeof o.ivB64 === 'string' &&
    typeof o.authTagB64 === 'string' &&
    typeof o.wrappedDekB64 === 'string' &&
    typeof o.kmsKeyVersion === 'string'
  );
}
