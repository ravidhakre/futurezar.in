import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  CANDIDATE_LIFECYCLE_STATES,
  getCandidatePermissions,
} from '../../src/data/candidateLifecycle';
import {
  FORBIDDEN_CLIENT_KEYS,
  sanitizeProfileUpdates,
  submitWithdrawalRequestIntent,
} from '../../src/services/candidateService';
import { CANDIDATE_ROUTE_MAP } from '../../src/pages/candidate/CandidatePortal';

describe('FutureZar Candidate Portal — Lifecycle, Routes & Security Unit Tests', () => {
  it('defines all 11 required Candidate Lifecycle states', () => {
    expect(CANDIDATE_LIFECYCLE_STATES).toEqual([
      'Registration Pending',
      'HR Verification',
      'KYC Pending',
      'Agreement Pending',
      'Under Review',
      'Approved',
      'Training Active',
      'Training Completed',
      'Work Active',
      'Suspended',
      'Rejected',
    ]);
  });

  it('enforces strict lifecycle action gating across onboarding, active work, and restricted states', () => {
    const reg = getCandidatePermissions('Registration Pending');
    expect(reg.canEditProfile).toBe(true);
    expect(reg.canSubmitKyc).toBe(false);
    expect(reg.canSignAgreement).toBe(false);
    expect(reg.canAccessTraining).toBe(false);
    expect(reg.canSubmitDailyReport).toBe(false);
    expect(reg.canRequestWithdrawal).toBe(false);

    const kyc = getCandidatePermissions('KYC Pending');
    expect(kyc.canSubmitKyc).toBe(true);
    expect(kyc.canEditBankUpi).toBe(true);
    expect(kyc.canSignAgreement).toBe(false);
    expect(kyc.canAccessTraining).toBe(false);

    const agr = getCandidatePermissions('Agreement Pending');
    expect(agr.canSubmitKyc).toBe(false);
    expect(agr.canSignAgreement).toBe(true);
    expect(agr.canAccessTraining).toBe(false);

    const approved = getCandidatePermissions('Approved');
    expect(approved.canAccessTraining).toBe(true);
    expect(approved.canAccessRecordingApp).toBe(true);
    expect(approved.canDownloadApp).toBe(true);
    expect(approved.canSubmitDailyReport).toBe(false);

    const active = getCandidatePermissions('Work Active');
    expect(active.canViewProjects).toBe(true);
    expect(active.canSubmitDailyReport).toBe(true);
    expect(active.canViewFinances).toBe(true);
    expect(active.canRequestWithdrawal).toBe(true);

    const suspended = getCandidatePermissions('Suspended');
    expect(suspended.canEditProfile).toBe(false);
    expect(suspended.canSubmitKyc).toBe(false);
    expect(suspended.canSubmitDailyReport).toBe(false);
    expect(suspended.canRequestWithdrawal).toBe(false);
    expect(suspended.canAccessSupport).toBe(true);

    const rejected = getCandidatePermissions('Rejected');
    expect(rejected.canEditProfile).toBe(false);
    expect(rejected.canViewKyc).toBe(false);
    expect(rejected.canViewProjects).toBe(false);
    expect(rejected.canAccessSupport).toBe(true);
  });

  it('registers all 17 dedicated Candidate Portal routes', () => {
    const paths = Object.keys(CANDIDATE_ROUTE_MAP);
    expect(paths).toHaveLength(17);
    expect(paths).toContain('/candidate/dashboard');
    expect(paths).toContain('/candidate/profile');
    expect(paths).toContain('/candidate/kyc');
    expect(paths).toContain('/candidate/bank');
    expect(paths).toContain('/candidate/agreement');
    expect(paths).toContain('/candidate/training');
    expect(paths).toContain('/candidate/projects');
    expect(paths).toContain('/candidate/recording-app');
    expect(paths).toContain('/candidate/tutorials');
    expect(paths).toContain('/candidate/daily-reports');
    expect(paths).toContain('/candidate/weekly-reports');
    expect(paths).toContain('/candidate/earnings');
    expect(paths).toContain('/candidate/wallet');
    expect(paths).toContain('/candidate/withdrawals');
    expect(paths).toContain('/candidate/notifications');
    expect(paths).toContain('/candidate/support');
    expect(paths).toContain('/candidate/app-download');
  });

  it('strips all forbidden governance and financial keys during profile update sanitization', () => {
    const malicious = {
      fullName: 'Safe Name',
      city: 'Pune',
      role: 'super_admin',
      kycStatus: 'approved',
      approvalStatus: 'approved',
      approvedWorkHours: 999,
      paymentRate: 5000,
      walletBalance: 999999,
    };
    const sanitized = sanitizeProfileUpdates(malicious);
    expect(sanitized).toEqual({ fullName: 'Safe Name', city: 'Pune' });
    for (const forbidden of FORBIDDEN_CLIENT_KEYS) {
      expect(sanitized).not.toHaveProperty(forbidden);
    }
  });

  it('enforces withdrawal guards (min ₹500, balance ceiling, KYC approval, backend-only in prod)', async () => {
    await expect(
      submitWithdrawalRequestIntent({ amount: 200, availableBalance: 5000, kycApproved: true, isDemoMode: true })
    ).rejects.toThrow(/Minimum withdrawal/i);

    await expect(
      submitWithdrawalRequestIntent({ amount: 6000, availableBalance: 5000, kycApproved: true, isDemoMode: true })
    ).rejects.toThrow(/exceeds/i);

    await expect(
      submitWithdrawalRequestIntent({ amount: 1000, availableBalance: 5000, kycApproved: false, isDemoMode: true })
    ).rejects.toThrow(/KYC/i);

    await expect(
      submitWithdrawalRequestIntent({ amount: 1000, availableBalance: 5000, kycApproved: true, isDemoMode: false })
    ).rejects.toThrow(/backend/i);

    const demoRes = await submitWithdrawalRequestIntent({
      amount: 1500,
      availableBalance: 5000,
      kycApproved: true,
      isDemoMode: true,
    });
    expect(demoRes.ok).toBe(true);
    expect(demoRes.request.amount).toBe(1500);
  });

  it('aborts seed-demo-candidate.mjs safely when Emulator environment variables are missing', () => {
    const scriptPath = path.resolve(process.cwd(), 'scripts/seed-demo-candidate.mjs');
    const cleanEnv = { ...process.env };
    delete cleanEnv.FIREBASE_AUTH_EMULATOR_HOST;
    delete cleanEnv.FIRESTORE_EMULATOR_HOST;

    let failed = false;
    try {
      execFileSync(process.execPath, [scriptPath], { env: cleanEnv, stdio: 'pipe' });
    } catch (err) {
      failed = err.status === 1;
    }
    expect(failed).toBe(true);
  });
});
