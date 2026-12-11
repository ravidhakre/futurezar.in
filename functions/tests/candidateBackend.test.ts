import { describe, it, expect } from 'vitest';
import {
  CANDIDATE_LIFECYCLE_STATES,
  validateLifecycleTransition,
  deriveLinkedStatuses,
} from '../src/domain/lifecycle';
import {
  validateCandidateCreateInput,
  validateCandidateUpdateInput,
} from '../src/domain/validation';
import { formatCandidateId } from '../src/services/candidateIdGenerator';
import {
  handleCreateCandidateProfile,
  handleGetCandidateProfile,
  handleUpdateCandidateProfile,
  handleTransitionCandidateStatus,
} from '../src/handlers/candidateHandlers';
import type { Firestore } from 'firebase-admin/firestore';

const VALID_CREATE_PAYLOAD = {
  fullName: 'Aarav Sharma',
  mobile: '9876543210',
  state: 'Karnataka',
  city: 'Bengaluru',
  pinCode: '560001',
  education: 'Graduate',
  workPreference: 'Flexible / Part-Time',
  preferredIndustry: 'Household Activities',
  recordingDevice: {
    deviceType: 'Android',
    brand: 'OnePlus',
    model: 'OnePlus 13',
    customModel: '',
  },
  termsAccepted: true,
};

describe('FutureZar Cloud Functions — Candidate ID & Validation', () => {
  it('formats sequential Candidate IDs with zero-padded 6-digit sequence', () => {
    expect(formatCandidateId(1)).toBe('FZ-CAN-000001');
    expect(formatCandidateId(42)).toBe('FZ-CAN-000042');
    expect(formatCandidateId(123456)).toBe('FZ-CAN-123456');
  });

  it('accepts valid candidate profile creation payloads', () => {
    const res = validateCandidateCreateInput(VALID_CREATE_PAYLOAD);
    expect(res.ok).toBe(true);
    expect(res.data?.fullName).toBe('Aarav Sharma');
    expect(res.data?.recordingDevice.brand).toBe('OnePlus');
  });

  it('rejects server-controlled fields on create payload', () => {
    for (const forbidden of [
      { role: 'admin' },
      { candidateId: 'FZ-CAN-999999' },
      { lifecycleState: 'Work Active' },
      { kycStatus: 'approved' },
      { walletBalance: 50000 },
      { paymentRate: 999 },
    ]) {
      const res = validateCandidateCreateInput({ ...VALID_CREATE_PAYLOAD, ...forbidden });
      expect(res.ok).toBe(false);
    }
  });

  it('enforces customModel when unlisted device is chosen', () => {
    const missingCustom = validateCandidateCreateInput({
      ...VALID_CREATE_PAYLOAD,
      recordingDevice: {
        deviceType: 'Android',
        brand: 'Other Android Brand',
        model: 'Other Android Model',
        customModel: '',
      },
    });
    expect(missingCustom.ok).toBe(false);

    const withCustom = validateCandidateCreateInput({
      ...VALID_CREATE_PAYLOAD,
      recordingDevice: {
        deviceType: 'Android',
        brand: 'Other Android Brand',
        model: 'Other Android Model',
        customModel: 'Lava Agni 3',
      },
    });
    expect(withCustom.ok).toBe(true);
    expect(withCustom.data?.recordingDevice.customModel).toBe('Lava Agni 3');
  });

  it('allows updating only allowlisted editable candidate fields', () => {
    const res = validateCandidateUpdateInput({
      city: 'Pune',
      pinCode: '411001',
      preferredIndustry: 'Retail & Commerce',
    });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({
      city: 'Pune',
      pinCode: '411001',
      preferredIndustry: 'Retail & Commerce',
    });
  });

  it('rejects privileged and financial mutations in candidate profile update', () => {
    const forbiddenFields = [
      { role: 'super_admin' },
      { candidateId: 'FZ-CAN-000001' },
      { kycStatus: 'approved' },
      { approvalStatus: 'approved' },
      { lifecycleState: 'Approved' },
      { trainingStatus: 'completed' },
      { approvedWorkHours: 100 },
      { paymentRate: 500 },
      { walletBalance: 10000 },
      { assignedProjectId: 'PRJ-001' },
      { adminReviewNotes: 'Self approved' },
    ];
    for (const payload of forbiddenFields) {
      const res = validateCandidateUpdateInput(payload);
      expect(res.ok).toBe(false);
    }
  });
});

describe('FutureZar Cloud Functions — Candidate Lifecycle State Machine', () => {
  it('defines all 11 required lifecycle states', () => {
    expect(CANDIDATE_LIFECYCLE_STATES).toHaveLength(11);
    expect(CANDIDATE_LIFECYCLE_STATES).toContain('Registration Pending');
    expect(CANDIDATE_LIFECYCLE_STATES).toContain('Work Active');
    expect(CANDIDATE_LIFECYCLE_STATES).toContain('Suspended');
    expect(CANDIDATE_LIFECYCLE_STATES).toContain('Rejected');
  });

  it('blocks candidates from transitioning lifecycle state', () => {
    const res = validateLifecycleTransition({
      currentState: 'Registration Pending',
      nextState: 'HR Verification',
      actorRole: 'candidate',
      reason: 'Self approval attempt',
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('permission-denied');
  });

  it('blocks vendor, corporate, and management roles from transitioning candidate lifecycle', () => {
    for (const role of ['vendor', 'corporate', 'management'] as const) {
      const res = validateLifecycleTransition({
        currentState: 'Registration Pending',
        nextState: 'HR Verification',
        actorRole: role,
        reason: 'Unauthorized role attempt',
      });
      expect(res.allowed).toBe(false);
      expect(res.code).toBe('permission-denied');
    }
  });

  it('permits HR only on initial screening transitions and blocks HR from KYC/Work approval', () => {
    const hrOk1 = validateLifecycleTransition({
      currentState: 'Registration Pending',
      nextState: 'HR Verification',
      actorRole: 'hr',
      reason: 'Candidate registration picked up for screening.',
    });
    expect(hrOk1.allowed).toBe(true);

    const hrOk2 = validateLifecycleTransition({
      currentState: 'HR Verification',
      nextState: 'KYC Pending',
      actorRole: 'hr',
      reason: 'Initial HR screening passed; unlocking KYC step.',
    });
    expect(hrOk2.allowed).toBe(true);

    const hrDenied = validateLifecycleTransition({
      currentState: 'Under Review',
      nextState: 'Approved',
      actorRole: 'hr',
      reason: 'Attempting unauthorized final compliance approval.',
    });
    expect(hrDenied.allowed).toBe(false);
    expect(hrDenied.code).toBe('permission-denied');
  });

  it('rejects invalid state jumps even for Admin and Super Admin', () => {
    const invalidJump = validateLifecycleTransition({
      currentState: 'Registration Pending',
      nextState: 'Work Active',
      actorRole: 'super_admin',
      reason: 'Attempting to skip HR, KYC, Agreement, and Training.',
    });
    expect(invalidJump.allowed).toBe(false);
    expect(invalidJump.code).toBe('failed-precondition');
  });

  it('requires a meaningful transition reason (5-500 chars)', () => {
    const shortReason = validateLifecycleTransition({
      currentState: 'Under Review',
      nextState: 'Approved',
      actorRole: 'admin',
      reason: 'ok',
    });
    expect(shortReason.allowed).toBe(false);
    expect(shortReason.code).toBe('invalid-argument');
  });

  it('permits Admin to execute valid compliance and operational transitions', () => {
    const ok = validateLifecycleTransition({
      currentState: 'Under Review',
      nextState: 'Approved',
      actorRole: 'admin',
      reason: 'KYC and executed agreement verified by compliance team.',
    });
    expect(ok.allowed).toBe(true);
    expect(deriveLinkedStatuses('Approved')).toMatchObject({
      approvalStatus: 'approved',
      kycStatus: 'approved',
      agreementStatus: 'executed',
    });
  });
});

describe('FutureZar Cloud Functions — Handler Authorization Guards', () => {
  const dummyDb = {} as Firestore;

  it('rejects unauthenticated requests across all handlers', async () => {
    await expect(handleCreateCandidateProfile(dummyDb, null, VALID_CREATE_PAYLOAD)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handleGetCandidateProfile(dummyDb, null)).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(handleUpdateCandidateProfile(dummyDb, null, { city: 'Delhi' })).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    await expect(
      handleTransitionCandidateStatus(dummyDb, null, {
        candidateUid: 'cand-1',
        nextStatus: 'HR Verification',
        reason: 'Test unauth',
      })
    ).rejects.toMatchObject({
      code: 'unauthenticated',
    });
  });

  it('prevents a candidate from reading another candidate profile', async () => {
    await expect(
      handleGetCandidateProfile(
        dummyDb,
        { uid: 'cand-a', email: 'a@test.local', emailVerified: true, role: 'candidate' },
        'cand-b'
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('prevents self-transition even by HR or Admin accounts on their own UID', async () => {
    await expect(
      handleTransitionCandidateStatus(
        dummyDb,
        { uid: 'hr-1', email: 'hr@test.local', emailVerified: true, role: 'hr' },
        {
          candidateUid: 'hr-1',
          nextStatus: 'HR Verification',
          reason: 'Self transition attempt',
        }
      )
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });
});
