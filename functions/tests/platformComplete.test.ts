import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  BANK_ENVELOPE_VERSION,
  EmulatorOnlyKmsWrapper,
  GoogleCloudKmsWrapper,
  decryptBankFieldEnvelope,
  encryptBankFieldEnvelope,
  reencryptBankFieldEnvelope,
} from '../src/services/kmsEnvelopeService';
import {
  handleGetAdminCandidateBankVerificationDetail,
  handleSubmitCandidateBankDetails,
} from '../src/handlers/bankHandlers';
import {
  validateProjectInput,
  validateTrainingProgramInput,
} from '../src/domain/trainingProjectsDomain';
import {
  canTransitionWithdrawalStatus,
  computeNetReconciliationPaise,
  paiseToRupees,
  rupeesToPaise,
  validateWithdrawalRequestAmount,
} from '../src/domain/walletDomain';
import {
  handleGetGovernanceDashboardData,
  handleSaveHrCandidateReview,
  handleUpdateSystemConfig,
} from '../src/handlers/hrAndAdminHandlers';
import {
  handleGetCorporatePortalData,
  handleGetVendorPortalData,
} from '../src/handlers/partnerPortalHandlers';
import {
  EmulatorBankVerificationMockAdapter,
  EmulatorMalwareScannerMockAdapter,
  EmulatorMessagingMockAdapter,
  FailClosedBankVerificationAdapter,
  FailClosedMalwareScannerAdapter,
  FailClosedMessagingAdapter,
  FailClosedPayoutDisbursementAdapter,
  withTimeoutAndRetry,
} from '../src/services/providerAdapters';
import { buildSecureCallableOptions } from '../src/services/appCheckPolicy';

describe('Phase 2B-2 Hardening — Bank KMS Envelope Encryption & Audited Detail Access', () => {
  it('encrypts/decrypts with AES-256-GCM envelope, detects tampering, rotates keys, and fails closed in production', async () => {
    // 1. Production KMS wrapper fails closed when unconfigured
    const prodKms = new GoogleCloudKmsWrapper({});
    expect(prodKms.isConfigured()).toBe(false);
    await expect(encryptBankFieldEnvelope('50100234567842', prodKms)).rejects.toThrow(
      /KMS_NOT_CONFIGURED/
    );

    // 2. Emulator wrapper refuses to activate outside emulator runtime
    const kek1 = crypto.randomBytes(32).toString('hex');
    const kek2 = crypto.randomBytes(32).toString('hex');
    const outsideEmu = new EmulatorOnlyKmsWrapper({
      BANK_KMS_EMULATOR_TEST_MODE: 'true',
      BANK_KMS_EMULATOR_KEK: kek1,
    });
    expect(outsideEmu.isConfigured()).toBe(false);

    // 3. Inside emulator runtime, AES-256-GCM envelope encryption + decryption + rotation work cleanly
    const emuEnvV1: NodeJS.ProcessEnv = {
      FUNCTIONS_EMULATOR: 'true',
      BANK_KMS_EMULATOR_TEST_MODE: 'true',
      BANK_KMS_EMULATOR_KEK: kek1,
      BANK_KMS_EMULATOR_KEY_VERSION: 'emulator/bank-kek/v1',
    };
    const emuWrapperV1 = new EmulatorOnlyKmsWrapper(emuEnvV1);
    expect(emuWrapperV1.isConfigured()).toBe(true);

    const envelope = await encryptBankFieldEnvelope('50100234567842', emuWrapperV1);
    expect(envelope.version).toBe(BANK_ENVELOPE_VERSION);
    expect(envelope.kmsKeyVersion).toBe('emulator/bank-kek/v1');
    expect(JSON.stringify(envelope)).not.toContain('50100234567842');

    const decrypted = await decryptBankFieldEnvelope(envelope, emuWrapperV1);
    expect(decrypted).toBe('50100234567842');

    // Tampered ciphertext MUST fail GCM authentication tag verification
    const tampered = {
      ...envelope,
      ciphertextB64: Buffer.from('tampered-bytes').toString('base64'),
    };
    await expect(decryptBankFieldEnvelope(tampered, emuWrapperV1)).rejects.toThrow();

    // Key rotation re-encrypts with a fresh DEK under v2 key
    const emuWrapperV2 = new EmulatorOnlyKmsWrapper({
      FUNCTIONS_EMULATOR: 'true',
      BANK_KMS_EMULATOR_TEST_MODE: 'true',
      BANK_KMS_EMULATOR_KEK: kek2,
      BANK_KMS_EMULATOR_KEY_VERSION: 'emulator/bank-kek/v2',
    });
    const rotated = await reencryptBankFieldEnvelope(envelope, emuWrapperV1, emuWrapperV2);
    expect(rotated.kmsKeyVersion).toBe('emulator/bank-kek/v2');
    expect(rotated.wrappedDekB64).not.toBe(envelope.wrappedDekB64);
    expect(await decryptBankFieldEnvelope(rotated, emuWrapperV2)).toBe('50100234567842');
  });

  it('blocks unauthorized roles, self-access, missing reason, and audit-write failures in getAdminCandidateBankVerificationDetail', async () => {
    const dummyDb = {} as Firestore;
    for (const role of ['candidate', 'hr', 'management', 'vendor', 'corporate'] as const) {
      await expect(
        handleGetAdminCandidateBankVerificationDetail(
          dummyDb,
          { uid: `${role}-1`, email: `${role}@test.local`, emailVerified: true, role },
          { submissionId: 'sub-1', reason: 'Manual verification of candidate bank account.' }
        )
      ).rejects.toMatchObject({ code: 'permission-denied' });
    }

    // Short / missing reason rejected
    await expect(
      handleGetAdminCandidateBankVerificationDetail(
        dummyDb,
        { uid: 'admin-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'admin' },
        { submissionId: 'sub-1', reason: 'short' }
      )
    ).rejects.toMatchObject({ code: 'invalid-argument' });

    // Audit failure MUST block reading `candidate_bank_private`!
    let privateReadAttempted = false;
    const kek = crypto.randomBytes(32).toString('hex');
    const emuWrapper = new EmulatorOnlyKmsWrapper({
      FUNCTIONS_EMULATOR: 'true',
      BANK_KMS_EMULATOR_TEST_MODE: 'true',
      BANK_KMS_EMULATOR_KEK: kek,
    });
    const auditFailDb = {
      collection: (name: string) => {
        if (name === 'candidate_bank_submissions') {
          return {
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => ({
                  candidateUid: 'cand-1',
                  submissionStatus: 'UNDER_REVIEW',
                  maskedAccountNumber: 'XXXXXXXX7842',
                }),
              }),
            }),
          };
        }
        if (name === 'audit_logs') {
          return {
            doc: () => ({
              id: 'audit-fail',
              set: async () => {
                throw new Error('Simulated audit store outage');
              },
            }),
          };
        }
        if (name === 'candidate_bank_private') {
          return {
            doc: () => ({
              get: async () => {
                privateReadAttempted = true;
                return { exists: true, data: () => ({}) };
              },
            }),
          };
        }
        return { doc: () => ({}) };
      },
    } as unknown as Firestore;

    await expect(
      handleGetAdminCandidateBankVerificationDetail(
        auditFailDb,
        { uid: 'admin-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'admin' },
        { submissionId: 'sub-1', reason: 'Verifying candidate bank account details against onboarding.' },
        emuWrapper
      )
    ).rejects.toThrow(/Simulated audit store outage/);
    expect(privateReadAttempted).toBe(false);

    // Self-access blocked even for Admin
    const selfDb = {
      collection: () => ({
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({ candidateUid: 'admin-1', submissionStatus: 'UNDER_REVIEW' }),
          }),
        }),
      }),
    } as unknown as Firestore;
    await expect(
      handleGetAdminCandidateBankVerificationDetail(
        selfDb,
        { uid: 'admin-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'admin' },
        { submissionId: 'sub-self', reason: 'Attempt to inspect own bank details.' },
        emuWrapper
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });

    // Submit bank details fails closed when KMS is unconfigured
    await expect(
      handleSubmitCandidateBankDetails(
        dummyDb,
        { uid: 'cand-1', email: 'c@test.local', emailVerified: true, role: 'candidate' },
        {
          accountHolderName: 'Vikram Joshi',
          bankName: 'HDFC Bank',
          accountNumber: '50100234567842',
          ifscCode: 'HDFC0001042',
          accountType: 'SAVINGS',
        },
        new GoogleCloudKmsWrapper({})
      )
    ).rejects.toMatchObject({ code: 'failed-precondition' });
  });
});

describe('Phase 2C / 2E / 2F / HR / Governance / Providers — Domain & Authorization Tests', () => {
  it('validates Training (7–10d, 50–100h) and Project inputs while blocking XSS', () => {
    expect(
      validateTrainingProgramInput({
        title: 'Household Capture SOP',
        industry: 'Household Activities',
        description: 'Structured 7-day SOP training without guaranteed income claims.',
        durationDays: 7,
        minRequiredHours: 50,
        targetHours: 80,
        materials: [{ title: 'Privacy Redaction Guide', durationMinutes: 90 }],
      }).ok
    ).toBe(true);

    expect(
      validateTrainingProgramInput({
        title: 'Bad Hours',
        industry: 'Retail',
        description: 'Exceeds max target hours above 100.',
        minRequiredHours: 50,
        targetHours: 140,
        materials: [{ title: 'Mod 1' }],
      }).ok
    ).toBe(false);

    expect(
      validateProjectInput({
        title: 'Warehouse Sorting AI <script>alert(1)</script>',
        industry: 'Logistics',
        description: 'Invalid XSS attempt in project title.',
        startDate: '2026-12-15',
        hourlyRateInr: 150,
      }).ok
    ).toBe(false);
  });

  it('enforces exact integer-paise math, ₹500 minimum withdrawal, and non-auto-deduction of negative balances', () => {
    expect(rupeesToPaise(500)).toBe(50000);
    expect(paiseToRupees(50025)).toBe(500.25);

    expect(validateWithdrawalRequestAmount(499.99).ok).toBe(false);
    expect(validateWithdrawalRequestAmount(500).amountPaise).toBe(50000);

    const pos = computeNetReconciliationPaise({
      finalApprovedHours: 10,
      hourlyRateInr: 150.5,
      dailyPaymentsMadeInr: 1000,
    });
    expect(pos.finalEarningsPaise).toBe(150500);
    expect(pos.additionalPayablePaise).toBe(50500);
    expect(pos.negativeAdjustmentUnderReviewPaise).toBe(0);
    expect(pos.autoDeduct).toBe(false);

    const neg = computeNetReconciliationPaise({
      finalApprovedHours: 5,
      hourlyRateInr: 150,
      dailyPaymentsMadeInr: 1000,
    });
    expect(neg.additionalPayablePaise).toBe(0);
    expect(neg.negativeAdjustmentUnderReviewPaise).toBe(25000);
    expect(neg.autoDeduct).toBe(false);

    expect(canTransitionWithdrawalStatus('REQUESTED', 'APPROVED')).toBe(true);
    expect(canTransitionWithdrawalStatus('PAID', 'REJECTED')).toBe(false);
  });

  it('enforces strict role isolation for Vendor, Corporate, HR, Admin vs Super Admin', async () => {
    const dummyDb = {} as Firestore;

    // Vendor cannot read another vendor
    await expect(
      handleGetVendorPortalData(
        dummyDb,
        { uid: 'vendor-1', email: 'v1@test.local', emailVerified: true, role: 'vendor' },
        'vendor-2'
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });

    // Corporate cannot read another company
    await expect(
      handleGetCorporatePortalData(
        dummyDb,
        { uid: 'corp-1', email: 'c1@test.local', emailVerified: true, role: 'corporate' },
        'corp-2'
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });

    // HR cannot elevate a candidate directly to Work Active or Approved
    await expect(
      handleSaveHrCandidateReview(
        dummyDb,
        { uid: 'hr-1', email: 'hr@futurezar.ai', emailVerified: true, role: 'hr' },
        {
          candidateUid: 'cand-1',
          screeningNotes: 'Attempt to jump straight to Work Active.',
          nextLifecycleState: 'Work Active',
        }
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });

    // Admin CANNOT modify system_config (Super Admin only!)
    await expect(
      handleUpdateSystemConfig(
        dummyDb,
        { uid: 'admin-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'admin' },
        { configId: 'platform_policy', reason: 'Attempt by admin', settings: { minWithdrawalInr: 500 } }
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });

    // Super Admin cannot store secrets inside system_config
    await expect(
      handleUpdateSystemConfig(
        dummyDb,
        { uid: 'super-1', email: 'super@futurezar.ai', emailVerified: true, role: 'super_admin' },
        { configId: 'platform_policy', reason: 'Bad secret key test', settings: { apiKey: 'forbidden' } }
      )
    ).rejects.toMatchObject({ code: 'invalid-argument' });

    // HR denied governance dashboard
    await expect(
      handleGetGovernanceDashboardData(dummyDb, {
        uid: 'hr-1',
        email: 'hr@futurezar.ai',
        emailVerified: true,
        role: 'hr',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('enforces fail-closed External Provider Adapters, timeout/retry, and App Check policy', async () => {
    const bankProd = new FailClosedBankVerificationAdapter({});
    expect((await bankProd.verifyBankAccount({ idempotencyKey: 'k1', accountHolderName: 'A', accountNumber: '1234567890', ifscCode: 'SBIN0001234' })).status).toBe('PROVIDER_NOT_CONFIGURED');

    const malwareProd = new FailClosedMalwareScannerAdapter({});
    expect((await malwareProd.scanObject({ storageObjectPath: 'a/b', sha256Hex: 'abcd', mimeType: 'application/pdf' })).verdict).toBe('SCANNER_NOT_CONFIGURED');

    const payoutProd = new FailClosedPayoutDisbursementAdapter({});
    expect((await payoutProd.initiatePayout({ idempotencyKey: 'p1', withdrawalId: 'w1', amountPaise: 50000, currency: 'INR', accountHolderName: 'A', accountNumber: '1234567890', ifscCode: 'SBIN0001234' })).ok).toBe(false);

    const msgProd = new FailClosedMessagingAdapter({});
    expect((await msgProd.sendMessage({ channel: 'SMS', recipientMobile: '9820000000', templateId: 't1', variables: {} })).ok).toBe(false);

    // Emulator mocks work strictly inside emulator test mode
    const emuEnv = {
      FUNCTIONS_EMULATOR: 'true',
      BANK_VERIFY_EMULATOR_MOCK: 'true',
      MALWARE_SCANNER_EMULATOR_MOCK: 'true',
      MESSAGING_EMULATOR_MOCK: 'true',
    };
    expect((await new EmulatorBankVerificationMockAdapter(emuEnv).verifyBankAccount({ idempotencyKey: 'idem12345678', accountHolderName: 'Test', accountNumber: '1234567890', ifscCode: 'SBIN0001234' })).status).toBe('VERIFIED_BY_PROVIDER');
    expect((await new EmulatorMalwareScannerMockAdapter(emuEnv).scanObject({ storageObjectPath: 'kyc/clean.pdf', sha256Hex: 'abcdef123456', mimeType: 'application/pdf' })).verdict).toBe('CLEAN');
    expect((await new EmulatorMalwareScannerMockAdapter(emuEnv).scanObject({ storageObjectPath: 'kyc/eicar-test.pdf', sha256Hex: 'abcdef123456', mimeType: 'application/pdf' })).verdict).toBe('INFECTED');
    expect((await new EmulatorMessagingMockAdapter(emuEnv).sendMessage({ channel: 'WHATSAPP', recipientMobile: '9820000000', templateId: 't1', variables: {} })).ok).toBe(true);

    // Timeout/retry succeeds on transient retry
    let attempts = 0;
    const retryRes = await withTimeoutAndRetry(
      async () => {
        attempts += 1;
        if (attempts < 2) throw new Error('Transient network glitch');
        return 'RECOVERED';
      },
      { maxRetries: 2, retryDelayMs: 5 }
    );
    expect(retryRes).toBe('RECOVERED');
    expect(attempts).toBe(2);

    // App Check policy enforces in production when enabled, bypasses in Emulator
    expect(buildSecureCallableOptions({}, { FIREBASE_ENFORCE_APP_CHECK: 'true' }).enforceAppCheck).toBe(true);
    expect(
      buildSecureCallableOptions({}, { FUNCTIONS_EMULATOR: 'true', FIREBASE_ENFORCE_APP_CHECK: 'true' })
        .enforceAppCheck
    ).toBe(false);
  });
});
