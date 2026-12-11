import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  assertNoForbiddenSensitiveKycData,
  buildSafeKycStoragePath,
  detectMimeTypeFromMagicBytes,
  isLocalEmulatorRuntime,
  isMalwareCleanVerdictRequiredForApproval,
  sanitizeOriginalFilename,
  validateKycAdminReviewAction,
  validateMaskedIdentifier,
} from '../src/domain/kycDomain';
import {
  handleFinalizeKycDocumentUpload,
  handleGetAdminKycDocumentPreview,
  handleGetCandidateKycState,
  handleInitiateProviderKycVerification,
  handlePrepareKycDocumentUpload,
  handleReviewKycSubmission,
  handleStartOrGetKycDraft,
  handleSubmitKycSubmission,
} from '../src/handlers/kycHandlers';
import {
  AadhaarKycProviderAdapter,
  PanKycProviderAdapter,
  getKycIdentityProviderAdapter,
} from '../src/services/kycProviderAdapter';

describe('FutureZar Phase 2B-1 — KYC Domain Security & Content Validation', () => {
  it('detects actual MIME types from binary magic bytes and rejects spoofed files', () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const htmlSpoof = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    const exeSpoof = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

    expect(detectMimeTypeFromMagicBytes(jpegBytes)).toBe('image/jpeg');
    expect(detectMimeTypeFromMagicBytes(pngBytes)).toBe('image/png');
    expect(detectMimeTypeFromMagicBytes(pdfBytes)).toBe('application/pdf');
    expect(detectMimeTypeFromMagicBytes(webpBytes)).toBe('image/webp');
    expect(detectMimeTypeFromMagicBytes(htmlSpoof)).toBeNull();
    expect(detectMimeTypeFromMagicBytes(exeSpoof)).toBeNull();
  });

  it('prevents path traversal and constructs safe server-controlled Storage paths', () => {
    expect(sanitizeOriginalFilename('../secret.pdf').ok).toBe(false);
    expect(sanitizeOriginalFilename('a/b/doc.png').ok).toBe(false);
    expect(sanitizeOriginalFilename('a\\b\\doc.png').ok).toBe(false);
    expect(sanitizeOriginalFilename('aadhaar_masked.pdf')).toEqual({
      ok: true,
      filename: 'aadhaar_masked.pdf',
    });

    const okPath = buildSafeKycStoragePath({
      candidateUid: 'candUid12345',
      submissionId: 'subId123456',
      documentId: 'docId123456',
      declaredMimeType: 'application/pdf',
    });
    expect(okPath).toEqual({
      ok: true,
      storageObjectPath: 'kyc_private/candUid12345/subId123456/docId123456.pdf',
    });

    // Traversal or disallowed MIME rejected
    expect(
      buildSafeKycStoragePath({
        candidateUid: '../admin',
        submissionId: 'subId123456',
        documentId: 'docId123456',
        declaredMimeType: 'application/pdf',
      }).ok
    ).toBe(false);

    expect(
      buildSafeKycStoragePath({
        candidateUid: 'candUid12345',
        submissionId: 'subId123456',
        documentId: 'docId123456',
        declaredMimeType: 'text/html',
      }).ok
    ).toBe(false);
  });

  it('strictly blocks raw Aadhaar, PAN, OTP, biometric data, and public URLs while accepting masked IDs', () => {
    expect(assertNoForbiddenSensitiveKycData({ aadhaarOtp: '123456' }).ok).toBe(false);
    expect(assertNoForbiddenSensitiveKycData({ biometricData: 'abc' }).ok).toBe(false);
    expect(assertNoForbiddenSensitiveKycData({ aadhaarAuthSecret: 'sec' }).ok).toBe(false);
    expect(assertNoForbiddenSensitiveKycData({ publicDownloadUrl: 'https://x' }).ok).toBe(false);
    expect(assertNoForbiddenSensitiveKycData({ note: '1234 5678 9012' }).ok).toBe(false);
    expect(assertNoForbiddenSensitiveKycData({ note: 'ABCDE1234F' }).ok).toBe(false);

    expect(validateMaskedIdentifier('1234-5678-9012').ok).toBe(false);
    expect(validateMaskedIdentifier('ABCDE1234F').ok).toBe(false);
    expect(validateMaskedIdentifier('XXXX-XXXX-4821')).toEqual({
      ok: true,
      value: 'XXXX-XXXX-4821',
    });
  });

  it('enforces controlled Admin KYC review transitions and mandatory reasons', () => {
    expect(
      validateKycAdminReviewAction({
        currentStatus: 'UNDER_REVIEW',
        action: 'APPROVE',
        reason: 'Masked identity document and selfie match candidate profile.',
      })
    ).toEqual({ ok: true, nextStatus: 'APPROVED', normalizedAction: 'APPROVE' });

    expect(
      validateKycAdminReviewAction({
        currentStatus: 'UNDER_REVIEW',
        action: 'REQUEST_RESUBMISSION',
        reason: 'Front ID image is blurry; upload clearer masked document.',
      })
    ).toEqual({
      ok: true,
      nextStatus: 'RESUBMISSION_REQUIRED',
      normalizedAction: 'REQUEST_RESUBMISSION',
    });

    // Short reason blocked
    expect(
      validateKycAdminReviewAction({
        currentStatus: 'UNDER_REVIEW',
        action: 'REJECT',
        reason: 'bad',
      }).ok
    ).toBe(false);

    // Already approved cannot be re-reviewed
    expect(
      validateKycAdminReviewAction({
        currentStatus: 'APPROVED',
        action: 'REJECT',
        reason: 'Attempting to change finalized approval.',
      }).ok
    ).toBe(false);
  });
});

describe('FutureZar Phase 2B-1 — KYC Handler Authorization Guards', () => {
  const dummyDb = {} as Firestore;
  const candCaller = {
    uid: 'cand-1',
    email: 'cand1@test.local',
    emailVerified: true,
    role: 'candidate' as const,
  };
  const hrCaller = {
    uid: 'hr-1',
    email: 'hr1@test.local',
    emailVerified: true,
    role: 'hr' as const,
  };

  it('rejects unauthenticated requests across all KYC handlers', async () => {
    await expect(handleStartOrGetKycDraft(dummyDb, null)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handlePrepareKycDocumentUpload(dummyDb, null, {})).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handleFinalizeKycDocumentUpload(dummyDb, null, {})).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handleSubmitKycSubmission(dummyDb, null, {})).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handleReviewKycSubmission(dummyDb, null, {})).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handleGetCandidateKycState(dummyDb, null)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });

  it('blocks candidates and HR from reviewing KYC submissions or reading other candidates KYC', async () => {
    await expect(
      handleReviewKycSubmission(dummyDb, candCaller, {
        submissionId: 'sub-1',
        action: 'APPROVE',
        reason: 'Self approval attempt',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });

    await expect(
      handleReviewKycSubmission(dummyDb, hrCaller, {
        submissionId: 'sub-1',
        action: 'APPROVE',
        reason: 'HR cannot approve KYC',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });

    await expect(handleGetCandidateKycState(dummyDb, candCaller, 'cand-2')).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(handleGetCandidateKycState(dummyDb, hrCaller, 'cand-1')).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await expect(
      handleGetAdminKycDocumentPreview(dummyDb, candCaller, {
        documentId: 'doc-1',
        reason: 'Candidate attempting admin preview',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(
      handleGetAdminKycDocumentPreview(dummyDb, hrCaller, {
        documentId: 'doc-1',
        reason: 'HR attempting admin preview',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(
      handleInitiateProviderKycVerification(dummyDb, candCaller, {
        submissionId: 'sub-1',
        providerType: 'AADHAAR',
      })
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('FutureZar Phase 2B-1 — Fail-Closed Aadhaar & PAN Provider Adapters', () => {
  it('fails closed and never returns verified=true when provider credentials are missing', async () => {
    const emptyEnv: NodeJS.ProcessEnv = {};
    const aadhaar = new AadhaarKycProviderAdapter(emptyEnv);
    const pan = new PanKycProviderAdapter(emptyEnv);

    expect(aadhaar.isConfigured()).toBe(false);
    expect(pan.isConfigured()).toBe(false);

    const aadhaarRes = await aadhaar.initiateVerification({
      candidateUid: 'cand-1',
      submissionId: 'sub-1',
      maskedIdentifier: 'XXXX-XXXX-4821',
    });
    expect(aadhaarRes).toMatchObject({
      ok: false,
      verified: false,
      providerStatus: 'PROVIDER_NOT_CONFIGURED',
      verificationReference: null,
    });

    const panRes = await pan.initiateVerification({
      candidateUid: 'cand-1',
      submissionId: 'sub-1',
      maskedIdentifier: 'XXXXXX123F',
    });
    expect(panRes).toMatchObject({
      ok: false,
      verified: false,
      providerStatus: 'PROVIDER_NOT_CONFIGURED',
      verificationReference: null,
    });

    const checkRes = await getKycIdentityProviderAdapter('AADHAAR', emptyEnv).checkVerificationStatus(
      'ref-123'
    );
    expect(checkRes.ok).toBe(false);
    expect(checkRes.verified).toBe(false);
  });
});

describe('FutureZar Phase 2B-1 Final Approval Gate — Production Fail-Closed Malware & Audited Admin Preview', () => {
  it('enforces fail-closed malware requirement in production even when env var is missing or false', () => {
    expect(isLocalEmulatorRuntime({})).toBe(false);
    expect(isMalwareCleanVerdictRequiredForApproval({})).toBe(true);
    expect(
      isMalwareCleanVerdictRequiredForApproval({ KYC_REQUIRE_MALWARE_SCAN_CLEAN: 'false' })
    ).toBe(true);

    // Local emulator runtime is explicitly separated
    expect(isLocalEmulatorRuntime({ FUNCTIONS_EMULATOR: 'true' })).toBe(true);
    expect(isMalwareCleanVerdictRequiredForApproval({ FUNCTIONS_EMULATOR: 'true' })).toBe(false);
    expect(
      isMalwareCleanVerdictRequiredForApproval({
        FUNCTIONS_EMULATOR: 'true',
        KYC_REQUIRE_MALWARE_SCAN_CLEAN: 'true',
      })
    ).toBe(true);
  });

  function makeMockReviewDb(malwareScanStatus: unknown) {
    const batchOps: unknown[] = [];
    const mockBatch = {
      update: (...args: unknown[]) => batchOps.push(['update', ...args]),
      set: (...args: unknown[]) => batchOps.push(['set', ...args]),
      commit: async () => {},
    };
    const mockDb = {
      batch: () => mockBatch,
      collection: (name: string) => {
        if (name === 'kyc_submissions') {
          return {
            doc: (id: string) => ({
              id,
              get: async () => ({
                exists: true,
                data: () => ({
                  candidateUid: 'cand-1',
                  submissionStatus: 'UNDER_REVIEW',
                  submissionVersion: 1,
                }),
              }),
            }),
          };
        }
        if (name === 'kyc_document_metadata') {
          return {
            where: () => ({
              get: async () => ({
                docs: [
                  {
                    id: 'doc-1',
                    ref: { id: 'doc-1' },
                    data: () => ({
                      uploadStatus: 'UPLOADED',
                      malwareScanStatus,
                    }),
                  },
                ],
              }),
            }),
          };
        }
        return {
          doc: (id?: string) => ({ id: id || 'auto-id' }),
        };
      },
    } as unknown as Firestore;
    return { mockDb, batchOps };
  }

  it('blocks production KYC approval for SCANNER_NOT_CONFIGURED, PENDING_SCAN, QUARANTINED, and missing verdicts, allowing only CLEAN', async () => {
    const adminCaller = {
      uid: 'admin-1',
      email: 'admin@futurezar.ai',
      emailVerified: true,
      role: 'admin' as const,
    };
    const prodEnv: NodeJS.ProcessEnv = {}; // Missing KYC_REQUIRE_MALWARE_SCAN_CLEAN

    for (const badVerdict of ['SCANNER_NOT_CONFIGURED', 'PENDING_SCAN', 'QUARANTINED', undefined]) {
      const { mockDb } = makeMockReviewDb(badVerdict);
      await expect(
        handleReviewKycSubmission(
          mockDb,
          adminCaller,
          {
            submissionId: 'sub-1',
            action: 'APPROVE',
            reason: 'Attempting production approval without CLEAN verdict.',
          },
          prodEnv
        )
      ).rejects.toMatchObject({ code: 'failed-precondition' });
    }

    const { mockDb: cleanDb } = makeMockReviewDb('CLEAN');
    const okRes = await handleReviewKycSubmission(
      cleanDb,
      adminCaller,
      {
        submissionId: 'sub-1',
        action: 'APPROVE',
        reason: 'All documents verified CLEAN by scanner and reviewed by Admin.',
      },
      prodEnv
    );
    expect(okRes.ok).toBe(true);
    expect(okRes.newStatus).toBe('APPROVED');
  });

  it('blocks all non-admin roles (candidate, hr, management, vendor, corporate) from Admin preview', async () => {
    const dummyDb = {} as Firestore;
    for (const role of ['candidate', 'hr', 'management', 'vendor', 'corporate'] as const) {
      await expect(
        handleGetAdminKycDocumentPreview(
          dummyDb,
          { uid: `${role}-1`, email: `${role}@test.local`, emailVerified: true, role },
          { documentId: 'doc-1', reason: 'Unauthorized preview attempt' }
        )
      ).rejects.toMatchObject({ code: 'permission-denied' });
    }
  });

  it('fails closed without issuing signed URL if audit_logs write fails, and enforces <= 120s signed URL never persisted', async () => {
    const adminCaller = {
      uid: 'admin-1',
      email: 'admin@futurezar.ai',
      emailVerified: true,
      role: 'admin' as const,
    };

    let signedUrlCalled = false;
    let signedUrlExpiryMs = 0;
    const mockBucket = {
      file: () => ({
        exists: async () => [true],
        getSignedUrl: async (opts: { expires: number }) => {
          signedUrlCalled = true;
          signedUrlExpiryMs = opts.expires;
          return ['https://storage.googleapis.com/signed-ephemeral-preview?X-Goog-Expires=120'];
        },
        download: async () => [Buffer.from('ok')],
      }),
    } as unknown as Parameters<typeof handleGetAdminKycDocumentPreview>[3];

    // 1. Audit write failure MUST abort BEFORE getSignedUrl is ever called
    const failingAuditDb = {
      collection: (name: string) => {
        if (name === 'kyc_document_metadata') {
          return {
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => ({
                  candidateUid: 'cand-1',
                  submissionId: 'sub-1',
                  documentType: 'IDENTITY_FRONT',
                  storageObjectPath: 'kyc_private/cand-1/sub-1/doc-1.png',
                  uploadStatus: 'UPLOADED',
                  detectedMimeType: 'image/png',
                  malwareScanStatus: 'CLEAN',
                }),
              }),
            }),
          };
        }
        return {
          doc: () => ({
            id: 'audit-fail-1',
            set: async () => {
              throw new Error('Simulated audit log write failure');
            },
          }),
        };
      },
    } as unknown as Firestore;

    await expect(
      handleGetAdminKycDocumentPreview(
        failingAuditDb,
        adminCaller,
        { documentId: 'doc-1', reason: 'Reviewing candidate ID front during KYC check.' },
        mockBucket,
        {}
      )
    ).rejects.toThrow(/Simulated audit log write failure/);
    expect(signedUrlCalled).toBe(false);

    // 2. Successful audit persistence issues <= 120s signed URL and NEVER persists signedUrl in audit_logs
    let persistedAuditPayload: Record<string, unknown> | null = null;
    const okAuditDb = {
      collection: (name: string) => {
        if (name === 'kyc_document_metadata') {
          return {
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => ({
                  candidateUid: 'cand-1',
                  submissionId: 'sub-1',
                  documentType: 'IDENTITY_FRONT',
                  storageObjectPath: 'kyc_private/cand-1/sub-1/doc-1.png',
                  uploadStatus: 'UPLOADED',
                  detectedMimeType: 'image/png',
                  malwareScanStatus: 'CLEAN',
                }),
              }),
            }),
          };
        }
        return {
          doc: () => ({
            id: 'audit-ok-1',
            set: async (payload: Record<string, unknown>) => {
              persistedAuditPayload = payload;
            },
          }),
        };
      },
    } as unknown as Firestore;

    const beforeMs = Date.now();
    const res = await handleGetAdminKycDocumentPreview(
      okAuditDb,
      adminCaller,
      { documentId: 'doc-1', reason: 'Reviewing candidate ID front during KYC check.' },
      mockBucket,
      {}
    );
    const afterMs = Date.now();

    expect(signedUrlCalled).toBe(true);
    expect(res.previewMode).toBe('short_lived_signed_url');
    expect(res.expiresInSeconds).toBeLessThanOrEqual(120);
    expect(signedUrlExpiryMs).toBeGreaterThanOrEqual(beforeMs + 119_000);
    expect(signedUrlExpiryMs).toBeLessThanOrEqual(afterMs + 121_000);
    expect(persistedAuditPayload).toBeTruthy();
    expect(persistedAuditPayload!['action']).toBe('KYC_DOCUMENT_PREVIEW_AUTHORIZED');
    expect(JSON.stringify(persistedAuditPayload)).not.toContain('signed-ephemeral-preview');
  });
});
