import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  maskBankAccountNumber,
  maskUpiId,
  validateBankAdminReviewAction,
  validateBankSubmissionInput,
} from '../src/domain/bankDomain';
import {
  computeAgreementContentHash,
  generateOtpSalt,
  generateSixDigitOtp,
  hashOtpChallenge,
  isAgreementApplicableToCandidate,
  nextSemanticVersion,
  resolveOtpHmacPepperConfig,
  validateAgreementContentInput,
  verifyOtpChallengeWithPeppers,
  verifyOtpHashTimingSafe,
} from '../src/domain/agreementDomain';
import {
  EmulatorOnlyOtpTestAdapter,
  FailClosedOtpEmailProvider,
  resolveAgreementOtpEmailProvider,
} from '../src/services/otpEmailProvider';
import {
  handleGetAdminBankReviewQueue,
  handleGetCandidateBankState,
  handleReviewCandidateBankSubmission,
  handleSubmitCandidateBankDetails,
} from '../src/handlers/bankHandlers';
import {
  handleArchiveAgreement,
  handleCreateAgreementDraft,
  handleDeleteAgreementDraft,
  handleInitiateAgreementAcceptanceOtp,
  handlePublishAgreementVersion,
  handleReadEmulatorTestOtp,
  handleUpdateAgreementDraft,
  handleVerifyOtpAndAcceptAgreement,
} from '../src/handlers/agreementHandlers';

describe('Phase 2B-2 Module A — Bank / UPI Domain Validation & Authorization', () => {
  it('validates valid Indian bank/UPI details and masks sensitive identifiers', () => {
    const res = validateBankSubmissionInput({
      accountHolderName: 'Aarav Kulkarni',
      bankName: 'State Bank of India',
      accountNumber: '123456789012',
      ifscCode: 'sbin0001234',
      accountType: 'SAVINGS',
      upiId: 'aarav.k@oksbi',
      idempotencyKey: 'bank-idem-001',
    });

    expect(res.ok).toBe(true);
    expect(res.data?.ifscCode).toBe('SBIN0001234');
    expect(res.data?.maskedAccountNumber).toBe('XXXXXXXX9012');
    expect(res.data?.maskedUpiId).toBe('aa***@oksbi');
    expect(maskBankAccountNumber('9876543210')).toBe('XXXXXX3210');
    expect(maskUpiId('priya@okicici')).toBe('pr***@okicici');
  });

  it('rejects invalid IFSC, invalid account number, invalid UPI, and forbidden client fields', () => {
    expect(
      validateBankSubmissionInput({
        accountHolderName: 'Aarav',
        bankName: 'SBI',
        accountNumber: '12345', // too short
        ifscCode: 'SBIN0001234',
      }).ok
    ).toBe(false);

    expect(
      validateBankSubmissionInput({
        accountHolderName: 'Aarav',
        bankName: 'SBI',
        accountNumber: '123456789012',
        ifscCode: 'INVALID1234', // invalid IFSC
      }).ok
    ).toBe(false);

    expect(
      validateBankSubmissionInput({
        accountHolderName: 'Aarav',
        bankName: 'SBI',
        accountNumber: '123456789012',
        ifscCode: 'SBIN0001234',
        upiId: 'not-a-valid-upi',
      }).ok
    ).toBe(false);

    for (const bad of [{ bankStatus: 'VERIFIED' }, { role: 'admin' }, { withdrawalEligible: true }]) {
      expect(
        validateBankSubmissionInput({
          accountHolderName: 'Aarav',
          bankName: 'SBI',
          accountNumber: '123456789012',
          ifscCode: 'SBIN0001234',
          ...bad,
        }).ok
      ).toBe(false);
    }
  });

  it('enforces Bank admin review validation and blocks unauthorized roles & audit failures', async () => {
    expect(
      validateBankAdminReviewAction({
        currentStatus: 'UNDER_REVIEW',
        action: 'VERIFY',
        reason: 'Account holder name and IFSC verified against onboarding packet.',
      }).nextStatus
    ).toBe('VERIFIED');
    expect(
      validateBankAdminReviewAction({
        currentStatus: 'UNDER_REVIEW',
        action: 'REJECT',
        reason: 'no',
      }).ok
    ).toBe(false);

    const dummyDb = {} as Firestore;
    for (const role of ['candidate', 'hr', 'management', 'vendor', 'corporate'] as const) {
      const caller = { uid: `${role}-1`, email: `${role}@test.local`, emailVerified: true, role };
      await expect(handleGetAdminBankReviewQueue(dummyDb, caller)).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(
        handleReviewCandidateBankSubmission(dummyDb, caller, {
          submissionId: 'sub-1',
          action: 'VERIFY',
          reason: 'Unauthorized review attempt',
        })
      ).rejects.toMatchObject({ code: 'permission-denied' });
    }

    await expect(
      handleGetCandidateBankState(
        dummyDb,
        { uid: 'cand-1', email: 'c1@test.local', emailVerified: true, role: 'candidate' },
        'cand-2'
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });

    await expect(handleSubmitCandidateBankDetails(dummyDb, null, {})).rejects.toMatchObject({
      code: 'unauthenticated',
    });

    // Audit failure MUST block sensitive bank review queue access
    const failingAuditDb = {
      collection: () => ({
        doc: () => ({
          id: 'audit-fail',
          set: async () => {
            throw new Error('Audit log write failed');
          },
        }),
      }),
    } as unknown as Firestore;

    await expect(
      handleGetAdminBankReviewQueue(failingAuditDb, {
        uid: 'admin-1',
        email: 'admin@futurezar.ai',
        emailVerified: true,
        role: 'admin',
      })
    ).rejects.toThrow(/Audit log write failed/);

    // Defense-in-depth: Admin review queue MUST strip raw vaulted fields and NEVER leak full account numbers
    const mockQueueDb = {
      collection: (colName: string) => {
        if (colName === 'audit_logs') {
          return { doc: () => ({ id: 'audit-ok-1', set: async () => undefined }) };
        }
        return {
          limit: () => ({
            get: async () => ({
              docs: [
                {
                  id: 'sub-99',
                  data: () => ({
                    candidateUid: 'cand-1',
                    maskedAccountNumber: 'XXXXXXXX7842',
                    accountNumberVault: '50100234567842',
                    upiIdVault: 'secret.upi@okhdfcbank',
                    accountNumber: '50100234567842',
                    submissionStatus: 'UNDER_REVIEW',
                  }),
                },
              ],
            }),
          }),
        };
      },
    } as unknown as Firestore;

    const queueRes = await handleGetAdminBankReviewQueue(mockQueueDb, {
      uid: 'admin-1',
      email: 'admin@futurezar.ai',
      emailVerified: true,
      role: 'admin',
    });
    expect(queueRes.ok).toBe(true);
    expect(queueRes.auditLogId).toBe('audit-ok-1');
    const serialized = JSON.stringify(queueRes.submissions);
    expect(serialized).not.toContain('50100234567842');
    expect(serialized).not.toContain('secret.upi@okhdfcbank');
    expect(serialized).not.toContain('accountNumberVault');
    expect(serialized).toContain('XXXXXXXX7842');
  });
});

describe('Phase 2B-2 Module B — Dynamic Agreement Validation, Applicability & OTP Security', () => {
  const VALID_AGR = {
    title: 'FutureZar Independent Candidate Work Agreement',
    agreementType: 'Candidate Work Agreement',
    description: 'Core project participation terms and data privacy obligations.',
    contentBody:
      'This Agreement governs independent participation in FutureZar AI training workflows across approved projects.',
    effectiveDate: '2026-12-01',
    expiryDate: null,
    language: 'en-IN',
    applicability: {
      roles: ['candidate'],
      projectIds: [],
      mandatory: true,
      requireReacceptanceOnNewVersion: true,
    },
    clauses: [
      {
        heading: 'Independent Participation',
        body: 'Participation is strictly project-based and does not imply guaranteed employment.',
      },
    ],
  };

  it('rejects XSS payloads and computes deterministic SHA-256 content hashes & semantic versions', () => {
    const ok = validateAgreementContentInput(VALID_AGR);
    expect(ok.ok).toBe(true);

    expect(
      validateAgreementContentInput({
        ...VALID_AGR,
        contentBody: 'Welcome <script>alert(1)</script> to FutureZar terms.',
      }).ok
    ).toBe(false);

    expect(
      validateAgreementContentInput({
        ...VALID_AGR,
        clauses: [{ heading: 'Bad', body: 'Click javascript:alert(1) here now.' }],
      }).ok
    ).toBe(false);

    expect(nextSemanticVersion(null)).toBe('1.0');
    expect(nextSemanticVersion('1.0', 'minor')).toBe('1.1');
    expect(nextSemanticVersion('1.1', 'major')).toBe('2.0');

    const h1 = computeAgreementContentHash({
      agreementId: 'agr-1',
      versionNumber: '1.0',
      ...ok.data!,
    });
    const h2 = computeAgreementContentHash({
      agreementId: 'agr-1',
      versionNumber: '1.0',
      ...ok.data!,
    });
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
  });

  it('enforces server-side applicability filtering by status, dates, role, and project', () => {
    const baseApp = {
      roles: ['candidate'],
      projectIds: [],
      mandatory: true,
      requireReacceptanceOnNewVersion: true,
    };

    expect(
      isAgreementApplicableToCandidate({
        version: { status: 'PUBLISHED', effectiveDate: '2026-12-01', expiryDate: null, applicability: baseApp },
        candidateRole: 'candidate',
        assignedProjectId: null,
        todayIsoDate: '2026-12-11',
      })
    ).toBe(true);

    // DRAFT not applicable
    expect(
      isAgreementApplicableToCandidate({
        version: { status: 'DRAFT', effectiveDate: '2026-12-01', expiryDate: null, applicability: baseApp },
        candidateRole: 'candidate',
        assignedProjectId: null,
        todayIsoDate: '2026-12-11',
      })
    ).toBe(false);

    // Project-specific agreement excluded unless assigned
    expect(
      isAgreementApplicableToCandidate({
        version: {
          status: 'PUBLISHED',
          effectiveDate: '2026-12-01',
          expiryDate: null,
          applicability: { ...baseApp, projectIds: ['PRJ-99'] },
        },
        candidateRole: 'candidate',
        assignedProjectId: 'PRJ-01',
        todayIsoDate: '2026-12-11',
      })
    ).toBe(false);
  });

  it('hashes OTP with server-side Secret Manager pepper + salt, supports rotation, and fails closed when unconfigured', async () => {
    const otp = generateSixDigitOtp();
    expect(otp).toMatch(/^\d{6}$/);
    const salt = generateOtpSalt();
    // Ephemeral runtime-generated test peppers (never hardcoded secrets)
    const activePepper = crypto.randomBytes(32).toString('hex');
    const previousPepper = crypto.randomBytes(32).toString('hex');
    const attackerPepper = crypto.randomBytes(32).toString('hex');

    // Missing or weak pepper MUST fail closed
    expect(resolveOtpHmacPepperConfig({}).ok).toBe(false);
    expect(resolveOtpHmacPepperConfig({ AGREEMENT_OTP_HMAC_PEPPER: 'too-short' }).ok).toBe(false);
    expect(resolveOtpHmacPepperConfig({ AGREEMENT_OTP_HMAC_PEPPER: activePepper }).ok).toBe(true);
    expect(
      resolveOtpHmacPepperConfig({
        AGREEMENT_OTP_HMAC_PEPPER: activePepper,
        AGREEMENT_OTP_HMAC_PEPPER_PREVIOUS: 'weak',
      }).ok
    ).toBe(false);

    expect(() =>
      hashOtpChallenge({
        otpCode: otp,
        salt,
        pepper: 'short',
        candidateUid: 'cand-1',
        agreementId: 'agr-1',
        versionId: 'ver-1',
        sessionId: 'sess-abc12345',
      })
    ).toThrow(/at least 32 characters/);

    const expected = hashOtpChallenge({
      otpCode: otp,
      salt,
      pepper: activePepper,
      candidateUid: 'cand-1',
      agreementId: 'agr-1',
      versionId: 'ver-1',
      sessionId: 'sess-abc12345',
    });

    // Offline brute-force resistance: without the server pepper, knowing salt + OTP produces a completely different hash
    const withoutKnowledge = hashOtpChallenge({
      otpCode: otp,
      salt,
      pepper: attackerPepper,
      candidateUid: 'cand-1',
      agreementId: 'agr-1',
      versionId: 'ver-1',
      sessionId: 'sess-abc12345',
    });
    expect(withoutKnowledge).not.toBe(expected);
    expect(verifyOtpHashTimingSafe(expected, withoutKnowledge)).toBe(false);

    // Exact binding matches in constant time
    expect(
      verifyOtpChallengeWithPeppers({
        expectedHashHex: expected,
        otpCode: otp,
        salt,
        candidateUid: 'cand-1',
        agreementId: 'agr-1',
        versionId: 'ver-1',
        sessionId: 'sess-abc12345',
        activePepper,
      })
    ).toEqual({ matched: true, usedPreviousPepper: false });

    // Different agreementId, versionId, or sessionId MUST fail
    expect(
      verifyOtpChallengeWithPeppers({
        expectedHashHex: expected,
        otpCode: otp,
        salt,
        candidateUid: 'cand-1',
        agreementId: 'agr-2',
        versionId: 'ver-1',
        sessionId: 'sess-abc12345',
        activePepper,
      }).matched
    ).toBe(false);

    expect(
      verifyOtpChallengeWithPeppers({
        expectedHashHex: expected,
        otpCode: otp,
        salt,
        candidateUid: 'cand-1',
        agreementId: 'agr-1',
        versionId: 'ver-2',
        sessionId: 'sess-abc12345',
        activePepper,
      }).matched
    ).toBe(false);

    // Zero-downtime rotation: challenge signed under previousPepper still verifies during 5-minute rotation window
    const signedByPrev = hashOtpChallenge({
      otpCode: otp,
      salt,
      pepper: previousPepper,
      candidateUid: 'cand-1',
      agreementId: 'agr-1',
      versionId: 'ver-1',
      sessionId: 'sess-abc12345',
    });
    expect(
      verifyOtpChallengeWithPeppers({
        expectedHashHex: signedByPrev,
        otpCode: otp,
        salt,
        candidateUid: 'cand-1',
        agreementId: 'agr-1',
        versionId: 'ver-1',
        sessionId: 'sess-abc12345',
        activePepper,
        previousPepper,
      })
    ).toEqual({ matched: true, usedPreviousPepper: true });

    // After rotation window ends (previousPepper removed), old challenge fails safely
    expect(
      verifyOtpChallengeWithPeppers({
        expectedHashHex: signedByPrev,
        otpCode: otp,
        salt,
        candidateUid: 'cand-1',
        agreementId: 'agr-1',
        versionId: 'ver-1',
        sessionId: 'sess-abc12345',
        activePepper,
        previousPepper: null,
      }).matched
    ).toBe(false);

    // Missing production email credentials MUST fail closed
    const prodProvider = resolveAgreementOtpEmailProvider({});
    expect(prodProvider).toBeInstanceOf(FailClosedOtpEmailProvider);
    expect(prodProvider.isConfigured()).toBe(false);
    const dispatchRes = await prodProvider.sendOtpEmail({
      challengeId: 'ch-1',
      recipientEmail: 'cand@example.in',
      agreementTitle: 'Test',
      versionNumber: '1.0',
      otpCode: otp,
      expiresMinutes: 5,
    });
    expect(dispatchRes.ok).toBe(false);
    expect(dispatchRes.status).toBe('PROVIDER_NOT_CONFIGURED');

    // Emulator adapter refuses to activate outside emulator runtime
    const emuOutside = new EmulatorOnlyOtpTestAdapter({
      AGREEMENT_OTP_EMULATOR_TEST_MODE: 'true',
    });
    expect(emuOutside.isConfigured()).toBe(false);

    await expect(
      handleReadEmulatorTestOtp(
        { uid: 'cand-1', email: 'c@test.local', emailVerified: true, role: 'candidate' },
        { challengeId: 'ch-1' },
        {}
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('blocks unauthorized non-admin callers from all Agreement CRUD endpoints and fails closed on unconfigured OTP provider', async () => {
    const dummyDb = {} as Firestore;
    for (const role of ['candidate', 'hr', 'management', 'vendor', 'corporate'] as const) {
      const caller = { uid: `${role}-1`, email: `${role}@test.local`, emailVerified: true, role };
      await expect(handleCreateAgreementDraft(dummyDb, caller, VALID_AGR)).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(handleUpdateAgreementDraft(dummyDb, caller, { versionId: 'v1' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(handlePublishAgreementVersion(dummyDb, caller, { versionId: 'v1' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(handleArchiveAgreement(dummyDb, caller, { agreementId: 'a1', reason: 'test reason' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await expect(handleDeleteAgreementDraft(dummyDb, caller, { versionId: 'v1' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
    }

    // Production unconfigured OTP provider fails closed inside initiateAgreementAcceptanceOtp
    const mockDb = {
      collection: (name: string) => {
        if (name === 'candidates') {
          return {
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => ({ email: 'cand@example.in', assignedProjectId: null }),
              }),
            }),
          };
        }
        if (name === 'agreement_versions') {
          return {
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => ({
                  agreementId: 'agr-1',
                  status: 'PUBLISHED',
                  title: 'Test Agreement',
                  versionNumber: '1.0',
                  effectiveDate: '2026-01-01',
                  expiryDate: null,
                  applicability: { roles: ['candidate'], projectIds: [], mandatory: true, requireReacceptanceOnNewVersion: true },
                }),
              }),
            }),
          };
        }
        if (name === 'candidate_agreement_acceptances') {
          return { doc: () => ({ get: async () => ({ exists: false }) }) };
        }
        if (name === 'agreement_acceptance_challenges') {
          return {
            where: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }),
          };
        }
        return { doc: () => ({ id: 'auto' }) };
      },
    } as unknown as Firestore;

    const ephemeralPepper = crypto.randomBytes(32).toString('hex');

    // 1. Missing server OTP HMAC pepper fails closed BEFORE email dispatch even if provider is configured
    await expect(
      handleInitiateAgreementAcceptanceOtp(
        mockDb,
        { uid: 'cand-1', email: 'cand@example.in', emailVerified: true, role: 'candidate' },
        { agreementId: 'agr-1', versionId: 'ver-1', sessionId: 'session-12345678' },
        {
          providerId: 'MOCK_CONFIGURED_PROVIDER',
          isConfigured: () => true,
          sendOtpEmail: async () => ({ ok: true, providerId: 'MOCK', status: 'DISPATCHED' }),
        },
        {} // missing AGREEMENT_OTP_HMAC_PEPPER
      )
    ).rejects.toMatchObject({ code: 'failed-precondition' });

    // 2. Missing production email provider still fails closed even when pepper IS present
    await expect(
      handleInitiateAgreementAcceptanceOtp(
        mockDb,
        { uid: 'cand-1', email: 'cand@example.in', emailVerified: true, role: 'candidate' },
        { agreementId: 'agr-1', versionId: 'ver-1', sessionId: 'session-12345678' },
        undefined,
        { AGREEMENT_OTP_HMAC_PEPPER: ephemeralPepper } // no email provider credentials
      )
    ).rejects.toMatchObject({ code: 'failed-precondition' });

    // 3. Verification fails closed if AGREEMENT_OTP_HMAC_PEPPER is missing at verification time
    const verifyMockDb = {
      collection: (name: string) => {
        if (name === 'candidate_agreement_acceptances') {
          return { doc: () => ({ get: async () => ({ exists: false }) }) };
        }
        if (name === 'agreement_acceptance_challenges') {
          return {
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => ({
                  candidateUid: 'cand-1',
                  agreementId: 'agr-1',
                  versionId: 'ver-1',
                  sessionId: 'session-12345678',
                  consumed: false,
                  status: 'PENDING',
                  attemptCount: 0,
                  maxAttempts: 5,
                  salt: generateOtpSalt(),
                  otpHash: 'a'.repeat(64),
                  expiresAt: { toDate: () => new Date(Date.now() + 60_000) },
                }),
              }),
            }),
          };
        }
        return {
          doc: () => ({
            get: async () => ({ exists: true, data: () => ({}) }),
          }),
        };
      },
    } as unknown as Firestore;

    await expect(
      handleVerifyOtpAndAcceptAgreement(
        verifyMockDb,
        { uid: 'cand-1', email: 'cand@example.in', emailVerified: true, role: 'candidate' },
        {
          challengeId: 'ch-1',
          agreementId: 'agr-1',
          versionId: 'ver-1',
          sessionId: 'session-12345678',
          otpCode: '123456',
          explicitConsentAccepted: true,
        },
        {} // missing AGREEMENT_OTP_HMAC_PEPPER
      )
    ).rejects.toMatchObject({ code: 'failed-precondition' });
  });
});
