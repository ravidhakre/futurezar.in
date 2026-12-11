import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, role = undefined, extraClaims = {}) {
  const claims = {
    email: `${uid}@example.in`,
    email_verified: false,
    ...extraClaims,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
}

function unauthedDb() {
  return testEnv.unauthenticatedContext().firestore();
}

async function seedFixtureData() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();

    await setDoc(doc(adminDb, 'users', 'cand-1'), {
      uid: 'cand-1',
      displayName: 'Aarav Kulkarni',
      email: 'aarav@example.in',
      mobile: '9820451290',
      emailVerified: true,
    });

    await setDoc(doc(adminDb, 'users', 'super-1'), {
      uid: 'super-1',
      displayName: 'Root Governance',
      email: 'root@futurezar.ai',
      isSuperAdmin: true,
    });

    await setDoc(doc(adminDb, 'candidates', 'cand-1'), {
      uid: 'cand-1',
      candidateId: 'FZ-CAN-000001',
      fullName: 'Aarav Kulkarni',
      email: 'aarav@example.in',
      mobile: '9820451290',
      state: 'Maharashtra',
      city: 'Pune',
      pinCode: '411045',
      education: 'Graduate',
      workPreference: 'Hybrid',
      preferredIndustry: 'Household Activities',
      recordingDevice: {
        deviceType: 'Android',
        brand: 'OnePlus',
        model: 'OnePlus 13',
        customModel: '',
      },
      termsAccepted: true,
      lifecycleState: 'Registration Pending',
      approvalStatus: 'pending',
      kycStatus: 'not_submitted',
      verificationStatus: 'unverified',
      approvedWorkHours: 0,
      paymentRate: 300,
      walletBalance: 0,
    });

    await setDoc(doc(adminDb, 'candidates', 'cand-suspended'), {
      uid: 'cand-suspended',
      candidateId: 'FZ-CAN-000099',
      fullName: 'Suspended Candidate',
      email: 'cand-suspended@example.in',
      city: 'Mumbai',
      lifecycleState: 'Suspended',
      approvalStatus: 'suspended',
    });

    await setDoc(doc(adminDb, 'candidate_status_history', 'hist-1'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-CAN-000001',
      previousStatus: null,
      newStatus: 'Registration Pending',
      actorUid: 'cand-1',
      actorRole: 'candidate',
      reason: 'Initial candidate profile created.',
    });

    await setDoc(doc(adminDb, 'candidate_status_history', 'hist-2'), {
      candidateUid: 'cand-2',
      candidateId: 'FZ-CAN-000002',
      previousStatus: null,
      newStatus: 'Registration Pending',
      actorUid: 'cand-2',
      actorRole: 'candidate',
      reason: 'Initial candidate profile created.',
    });

    await setDoc(doc(adminDb, 'system_counters', 'candidate_id'), {
      seq: 2,
    });

    await setDoc(doc(adminDb, 'work_report_batches', 'batch-1'), {
      sourceCompany: 'KVR',
      reportType: 'daily_provisional',
      batchStatus: 'approved',
    });

    await setDoc(doc(adminDb, 'daily_payment_ledger', 'ldg-1'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-CAN-000001',
      sourceBatchId: 'batch-1',
      workDate: '2026-12-09',
      provisionalHours: 8,
      applicableHourlyRate: 300,
      provisionalPayableAmount: 2400,
      paymentType: 'provisional_advance',
      paymentStatus: 'paid',
    });

    await setDoc(doc(adminDb, 'daily_payment_ledger', 'ldg-2'), {
      candidateUid: 'cand-2',
      candidateId: 'FZ-CAN-000002',
      sourceBatchId: 'batch-1',
      workDate: '2026-12-09',
      provisionalHours: 6,
      applicableHourlyRate: 300,
      provisionalPayableAmount: 1800,
      paymentType: 'provisional_advance',
      paymentStatus: 'paid',
    });

    await setDoc(doc(adminDb, 'period_reconciliations', 'rec-1'), {
      candidateUid: 'cand-1',
      finalApprovedEarnings: 3000,
      dailyPaymentsMade: 2400,
      reconciliationDifference: 600,
      additionalPayable: 600,
      adjustmentUnderReview: 0,
      autoDeduct: false,
    });

    await setDoc(doc(adminDb, 'candidate_reporting_summaries', 'sum-1'), {
      candidateUid: 'cand-1',
      dailyProvisionalHours: 8,
      finalApprovedHours: 10,
    });

    await setDoc(doc(adminDb, 'hour_adjustments', 'adj-1'), {
      candidateUid: 'cand-1',
      amount: 900,
      status: 'under_review',
      autoDeduct: false,
    });

    await setDoc(doc(adminDb, 'company_reporting_configs', 'kvr'), {
      sourceCompany: 'KVR',
      payableHourSource: 'billableHours',
    });

    await setDoc(doc(adminDb, 'snapshot_comparisons', 'comp-1'), {
      sourceCompany: 'KVR',
      deltaComputed: false,
      deltaStatus: 'blocked_unconfirmed_semantics',
    });

    await setDoc(doc(adminDb, 'kyc_submissions', 'sub-1'), {
      candidateUid: 'cand-1',
      candidateId: 'FZ-CAN-000001',
      submissionVersion: 1,
      submissionStatus: 'UNDER_REVIEW',
    });

    await setDoc(doc(adminDb, 'kyc_submissions', 'sub-2'), {
      candidateUid: 'cand-2',
      candidateId: 'FZ-CAN-000002',
      submissionVersion: 1,
      submissionStatus: 'UNDER_REVIEW',
    });

    await setDoc(doc(adminDb, 'kyc_document_metadata', 'kdoc-1'), {
      candidateUid: 'cand-1',
      submissionId: 'sub-1',
      documentType: 'IDENTITY_FRONT',
      uploadStatus: 'UPLOADED',
    });

    await setDoc(doc(adminDb, 'kyc_review_history', 'khist-1'), {
      candidateUid: 'cand-1',
      submissionId: 'sub-1',
      previousStatus: 'DRAFT',
      newStatus: 'UNDER_REVIEW',
      action: 'SUBMITTED',
    });

    await setDoc(doc(adminDb, 'candidate_bank_private', 'cand-1'), {
      uid: 'cand-1',
      accountNumberVault: '123456789012',
      ifscCode: 'SBIN0001234',
    });

    await setDoc(doc(adminDb, 'candidate_bank_submissions', 'bsub-1'), {
      candidateUid: 'cand-1',
      maskedAccountNumber: 'XXXXXXXX9012',
      submissionStatus: 'UNDER_REVIEW',
    });

    await setDoc(doc(adminDb, 'candidate_bank_submissions', 'bsub-2'), {
      candidateUid: 'cand-2',
      maskedAccountNumber: 'XXXXXXXX4455',
      submissionStatus: 'UNDER_REVIEW',
    });

    await setDoc(doc(adminDb, 'candidate_bank_review_history', 'bhist-1'), {
      candidateUid: 'cand-1',
      submissionId: 'bsub-1',
      action: 'SUBMITTED',
    });

    await setDoc(doc(adminDb, 'agreement_templates', 'agr-pub-1'), {
      agreementId: 'agr-pub-1',
      title: 'Published Work Agreement',
      status: 'PUBLISHED',
    });

    await setDoc(doc(adminDb, 'agreement_templates', 'agr-draft-1'), {
      agreementId: 'agr-draft-1',
      title: 'Draft Confidentiality',
      status: 'DRAFT',
    });

    await setDoc(doc(adminDb, 'agreement_versions', 'ver-pub-1'), {
      versionId: 'ver-pub-1',
      agreementId: 'agr-pub-1',
      versionNumber: '1.0',
      status: 'PUBLISHED',
    });

    await setDoc(doc(adminDb, 'agreement_versions', 'ver-draft-1'), {
      versionId: 'ver-draft-1',
      agreementId: 'agr-draft-1',
      versionNumber: '1.0',
      status: 'DRAFT',
    });

    await setDoc(doc(adminDb, 'candidate_agreement_acceptances', 'cand-1_ver-pub-1'), {
      candidateUid: 'cand-1',
      agreementId: 'agr-pub-1',
      versionId: 'ver-pub-1',
      acceptanceStatus: 'ACCEPTED',
    });

    await setDoc(doc(adminDb, 'candidate_agreement_acceptances', 'cand-2_ver-pub-1'), {
      candidateUid: 'cand-2',
      agreementId: 'agr-pub-1',
      versionId: 'ver-pub-1',
      acceptanceStatus: 'ACCEPTED',
    });

    await setDoc(doc(adminDb, 'agreement_acceptance_challenges', 'chal-1'), {
      candidateUid: 'cand-1',
      otpHash: 'hashed-value',
      status: 'PENDING',
    });

    await setDoc(doc(adminDb, 'agreement_admin_history', 'ahist-1'), {
      agreementId: 'agr-pub-1',
      action: 'AGREEMENT_PUBLISHED',
    });

    await setDoc(doc(adminDb, 'candidates', 'cand-2'), {
      uid: 'cand-2',
      fullName: 'Priya Menon',
      email: 'priya@example.in',
      mobile: '9845177210',
      state: 'Karnataka',
      city: 'Bengaluru',
      pinCode: '560001',
      approvalStatus: 'pending',
    });

    await setDoc(doc(adminDb, 'candidate_private', 'cand-1'), {
      uid: 'cand-1',
      kycDocumentRef: 'vault://kyc/cand-1',
      payoutAccountMasked: 'XXXX-4821',
    });

    await setDoc(doc(adminDb, 'candidate_private', 'cand-2'), {
      uid: 'cand-2',
      kycDocumentRef: 'vault://kyc/cand-2',
      payoutAccountMasked: 'XXXX-9910',
    });

    await setDoc(doc(adminDb, 'vendors', 'vendor-1'), {
      ownerUid: 'vendor-1',
      businessName: 'ApexField Workforce Services',
      ownerName: 'Rajeshwar Nair',
      city: 'Bengaluru',
      approvalStatus: 'pending',
    });

    await setDoc(doc(adminDb, 'vendors', 'vendor-2'), {
      ownerUid: 'vendor-2',
      businessName: 'Deccan Ops LLP',
      ownerName: 'Meenakshi Iyer',
      city: 'Hyderabad',
      approvalStatus: 'approved',
    });

    await setDoc(doc(adminDb, 'corporate_clients', 'corp-1'), {
      ownerUid: 'corp-1',
      companyName: 'Kinetix Robotics Labs',
      contactPerson: 'Ananya Chatterjee',
      industry: 'Robotics',
      approvalStatus: 'approved',
    });

    await setDoc(doc(adminDb, 'corporate_clients', 'corp-2'), {
      ownerUid: 'corp-2',
      companyName: 'MechaCore India',
      contactPerson: 'Vikramjit Oberoi',
      industry: 'Manufacturing',
      approvalStatus: 'approved',
    });

    await setDoc(doc(adminDb, 'system_config', 'platform_policy'), {
      maintenanceMode: false,
      allowNewRegistrations: true,
    });

    await setDoc(doc(adminDb, 'audit_logs', 'log-001'), {
      action: 'ROLE_CLAIM_GRANTED',
      actorUid: 'system',
      targetUid: 'admin-1',
    });

    await setDoc(doc(adminDb, 'projects', 'prj-locked-01'), {
      title: 'Server-Only Project Record',
    });

    await setDoc(doc(adminDb, 'wallet_accounts', 'cand-1'), {
      candidateUid: 'cand-1',
      availableBalancePaise: 150000,
      onHoldBalancePaise: 0,
    });
    await setDoc(doc(adminDb, 'wallet_accounts', 'cand-2'), {
      candidateUid: 'cand-2',
      availableBalancePaise: 80000,
      onHoldBalancePaise: 0,
    });
    await setDoc(doc(adminDb, 'withdrawal_requests', 'wd-1'), {
      candidateUid: 'cand-1',
      amountPaise: 50000,
      status: 'REQUESTED',
    });
    await setDoc(doc(adminDb, 'company_receivables', 'rcv-1'), {
      sourceCompany: 'KVR',
      receivableAmountPaise: 200000,
    });
    await setDoc(doc(adminDb, 'project_assignments', 'assign-1'), {
      projectId: 'prj-1',
      candidateUid: 'cand-1',
      vendorUid: 'vendor-1',
      corporateClientUid: 'corp-1',
      status: 'ACTIVE',
    });
    await setDoc(doc(adminDb, 'notifications', 'notif-1'), {
      recipientUid: 'cand-1',
      title: 'Training Ready',
      read: false,
      readAt: null,
    });
    await setDoc(doc(adminDb, 'support_tickets', 'tkt-1'), {
      requesterUid: 'cand-1',
      subject: 'App pairing help',
      status: 'OPEN',
    });
  });
}

describe('FutureZar Firestore Security Rules — Phase 1A', () => {
  beforeAll(async () => {
    const rules = fs.readFileSync(RULES_PATH, 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules,
        host: process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] || '127.0.0.1',
        port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || 8080),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await seedFixtureData();
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  describe('1. Unauthenticated access denied', () => {
    it('denies all reads and writes for unauthenticated callers', async () => {
      const db = unauthedDb();
      await assertFails(getDoc(doc(db, 'users', 'cand-1')));
      await assertFails(getDoc(doc(db, 'candidates', 'cand-1')));
      await assertFails(getDoc(doc(db, 'candidate_private', 'cand-1')));
      await assertFails(getDoc(doc(db, 'vendors', 'vendor-1')));
      await assertFails(getDoc(doc(db, 'corporate_clients', 'corp-1')));
      await assertFails(getDoc(doc(db, 'system_config', 'platform_policy')));
      await assertFails(getDoc(doc(db, 'audit_logs', 'log-001')));
      await assertFails(
        setDoc(doc(db, 'candidates', 'anon-1'), { uid: 'anon-1', fullName: 'Anonymous' })
      );
    });
  });

  describe('2. Candidate isolation & private data protection', () => {
    it('allows candidate to read own profile and own private record, but denies other candidates', async () => {
      const db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(db, 'candidates', 'cand-1')));
      await assertSucceeds(getDoc(doc(db, 'candidate_private', 'cand-1')));

      // Cannot read or modify another candidate's records
      await assertFails(getDoc(doc(db, 'candidates', 'cand-2')));
      await assertFails(getDoc(doc(db, 'candidate_private', 'cand-2')));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-2'), { city: 'Mumbai' }));

      // Cannot directly write to own candidate_private (server-only)
      await assertFails(
        updateDoc(doc(db, 'candidate_private', 'cand-1'), { payoutAccountMasked: 'XXXX-0000' })
      );
    });
  });

  describe('3. Candidate cannot assign an admin or privileged role', () => {
    it('blocks role escalation during profile creation and updates', async () => {
      const newCandDb = authedDb('cand-new');
      await assertFails(
        setDoc(doc(newCandDb, 'users', 'cand-new'), {
          uid: 'cand-new',
          displayName: 'Escalator',
          email: 'esc@example.in',
          role: 'admin',
        })
      );

      await assertFails(
        setDoc(doc(newCandDb, 'candidates', 'cand-new'), {
          uid: 'cand-new',
          fullName: 'Escalator',
          role: 'super_admin',
        })
      );

      const cand1Db = authedDb('cand-1', 'candidate');
      await assertFails(updateDoc(doc(cand1Db, 'users', 'cand-1'), { role: 'admin' }));
      await assertFails(updateDoc(doc(cand1Db, 'candidates', 'cand-1'), { role: 'super_admin' }));

      // Also block emailVerified spoofing on account creation
      await assertFails(
        setDoc(doc(newCandDb, 'users', 'cand-new'), {
          uid: 'cand-new',
          displayName: 'Spoofer',
          email: 'cand-new@example.in',
          mobile: '9820000001',
          emailVerified: true,
        })
      );
    });
  });

  describe('4. Candidate cannot modify approval status, KYC, verification, or financial fields', () => {
    it('allows editing safe profile fields but rejects protected governance & financial mutations', async () => {
      const db = authedDb('cand-1', 'candidate');

      // Permitted editable profile fields
      await assertSucceeds(
        updateDoc(doc(db, 'candidates', 'cand-1'), {
          city: 'Mumbai',
          recordingDevice: {
            deviceType: 'iPhone',
            brand: 'Apple',
            model: 'iPhone 16 Pro',
            customModel: '',
          },
        })
      );

      // Forbidden protected fields
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { approvalStatus: 'approved' }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { kycStatus: 'verified' }));
      await assertFails(
        updateDoc(doc(db, 'candidates', 'cand-1'), { verificationStatus: 'verified' })
      );
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { walletBalance: 50000 }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { candidateId: 'FZ-CAN-999999' }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { lifecycleState: 'Work Active' }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { approvedWorkHours: 200 }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { paymentRate: 999 }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { assignedProjectId: 'PRJ-X' }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { adminReviewNotes: 'Forged' }));
      await assertFails(deleteDoc(doc(db, 'candidates', 'cand-1')));

      // Suspended candidate cannot edit otherwise-permitted fields
      const suspendedDb = authedDb('cand-suspended', 'candidate');
      await assertFails(updateDoc(doc(suspendedDb, 'candidates', 'cand-suspended'), { city: 'Delhi' }));
    });
  });

  describe('5. Vendor isolation', () => {
    it('restricts vendors strictly to their own vendor record', async () => {
      const db = authedDb('vendor-1', 'vendor');
      await assertSucceeds(getDoc(doc(db, 'vendors', 'vendor-1')));
      await assertSucceeds(updateDoc(doc(db, 'vendors', 'vendor-1'), { teamSize: 60 }));

      // Denied unrelated vendor & approval status mutation
      await assertFails(getDoc(doc(db, 'vendors', 'vendor-2')));
      await assertFails(updateDoc(doc(db, 'vendors', 'vendor-2'), { city: 'Delhi' }));
      await assertFails(updateDoc(doc(db, 'vendors', 'vendor-1'), { approvalStatus: 'approved' }));
      await assertFails(getDoc(doc(db, 'candidates', 'cand-1')));
      await assertFails(getDoc(doc(db, 'candidate_private', 'cand-1')));
    });
  });

  describe('6. Corporate client isolation', () => {
    it('restricts corporate users strictly to their own corporate_clients record', async () => {
      const db = authedDb('corp-1', 'corporate');
      await assertSucceeds(getDoc(doc(db, 'corporate_clients', 'corp-1')));
      await assertSucceeds(
        updateDoc(doc(db, 'corporate_clients', 'corp-1'), { companySize: '500+' })
      );

      // Denied other corporate clients, vendors, and candidate data
      await assertFails(getDoc(doc(db, 'corporate_clients', 'corp-2')));
      await assertFails(
        updateDoc(doc(db, 'corporate_clients', 'corp-2'), { location: 'Unauthorized' })
      );
      await assertFails(getDoc(doc(db, 'vendors', 'vendor-1')));
      await assertFails(getDoc(doc(db, 'candidates', 'cand-1')));
    });
  });

  describe('7. Management permissions restricted to approved operational matrix', () => {
    it('allows operational reads/notes for management but blocks KYC, private PII, admin config, and audit logs', async () => {
      const db = authedDb('mgmt-1', 'management');

      // Permitted operational visibility & ops notes
      await assertSucceeds(getDoc(doc(db, 'candidates', 'cand-1')));
      await assertSucceeds(getDoc(doc(db, 'vendors', 'vendor-1')));
      await assertSucceeds(getDoc(doc(db, 'corporate_clients', 'corp-1')));
      await assertSucceeds(
        updateDoc(doc(db, 'candidates', 'cand-1'), {
          opsNotes: 'Ready for Pune warehouse cohort',
          allocationStatus: 'shortlisted',
        })
      );

      // Denied privileged actions
      await assertFails(getDoc(doc(db, 'candidate_private', 'cand-1')));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { approvalStatus: 'approved' }));
      await assertFails(updateDoc(doc(db, 'candidates', 'cand-1'), { role: 'admin' }));
      await assertFails(getDoc(doc(db, 'system_config', 'platform_policy')));
      await assertFails(
        updateDoc(doc(db, 'system_config', 'platform_policy'), { maintenanceMode: true })
      );
      await assertFails(getDoc(doc(db, 'audit_logs', 'log-001')));
    });
  });

  describe('8. Admin and Super Admin permissions are distinct', () => {
    it('prevents Admin from modifying system_config, reading audit_logs, or editing super_admin accounts', async () => {
      const adminDb = authedDb('admin-1', 'admin');

      // Permitted for Admin
      await assertSucceeds(getDoc(doc(adminDb, 'candidate_private', 'cand-1')));
      await assertSucceeds(getDoc(doc(adminDb, 'system_config', 'platform_policy')));
      await assertSucceeds(
        updateDoc(doc(adminDb, 'candidates', 'cand-1'), { approvalStatus: 'approved' })
      );

      // Denied for Admin (reserved for Super Admin or Backend Admin SDK)
      await assertFails(
        updateDoc(doc(adminDb, 'system_config', 'platform_policy'), { maintenanceMode: true })
      );
      await assertFails(getDoc(doc(adminDb, 'audit_logs', 'log-001')));
      await assertFails(
        updateDoc(doc(adminDb, 'users', 'super-1'), { displayName: 'Tampered by Admin' })
      );
      await assertFails(updateDoc(doc(adminDb, 'candidates', 'cand-1'), { role: 'admin' }));
      await assertFails(updateDoc(doc(adminDb, 'candidates', 'cand-1'), { walletBalance: 99999 }));
      await assertFails(updateDoc(doc(adminDb, 'candidates', 'cand-1'), { kycStatus: 'verified' }));
      await assertFails(updateDoc(doc(adminDb, 'candidates', 'cand-1'), { bankDetails: { ifsc: 'FAKE' } }));
    });

    it('grants Super Admin governance access while preserving server-only audit log immutability', async () => {
      const superDb = authedDb('super-1', 'super_admin');

      await assertSucceeds(getDoc(doc(superDb, 'system_config', 'platform_policy')));
      await assertSucceeds(
        updateDoc(doc(superDb, 'system_config', 'platform_policy'), { maintenanceMode: true })
      );
      await assertSucceeds(getDoc(doc(superDb, 'audit_logs', 'log-001')));

      // Audit logs remain strictly server-side append-only even for Super Admin
      await assertFails(
        setDoc(doc(superDb, 'audit_logs', 'log-forged'), { action: 'FORGED' })
      );
      await assertFails(deleteDoc(doc(superDb, 'audit_logs', 'log-001')));
    });
  });

  describe('9. HR permissions & default-deny on unapproved future-phase collections', () => {
    it('restricts HR strictly to screening notes and denies KYC/private PII, vendors, and approvalStatus', async () => {
      const hrDb = authedDb('hr-1', 'hr');
      await assertSucceeds(getDoc(doc(hrDb, 'candidates', 'cand-1')));
      await assertSucceeds(
        updateDoc(doc(hrDb, 'candidates', 'cand-1'), {
          screeningNotes: 'Voice clarity & device check passed',
          onboardingStage: 'screened',
        })
      );

      await assertFails(getDoc(doc(hrDb, 'candidate_private', 'cand-1')));
      await assertFails(getDoc(doc(hrDb, 'vendors', 'vendor-1')));
      await assertFails(updateDoc(doc(hrDb, 'candidates', 'cand-1'), { approvalStatus: 'approved' }));
      await assertFails(updateDoc(doc(hrDb, 'candidates', 'cand-1'), { role: 'admin' }));
    });

    it('denies access to unapproved collections (e.g., projects, payments) for all client roles', async () => {
      await assertFails(getDoc(doc(authedDb('cand-1', 'candidate'), 'projects', 'prj-locked-01')));
      await assertFails(
        getDoc(doc(authedDb('super-1', 'super_admin'), 'projects', 'prj-locked-01'))
      );
      await assertFails(
        setDoc(doc(authedDb('super-1', 'super_admin'), 'payments', 'pay-1'), { amount: 1000 })
      );
    });
  });

  describe('10. Phase 2A Status History immutability & System Counters protection', () => {
    it('allows candidate to read own status history, isolates other candidates, and denies all client writes', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'candidate_status_history', 'hist-1')));
      await assertFails(getDoc(doc(cand1Db, 'candidate_status_history', 'hist-2')));

      // Candidate cannot forge, edit, or delete status history
      await assertFails(
        setDoc(doc(cand1Db, 'candidate_status_history', 'hist-forged'), {
          candidateUid: 'cand-1',
          previousStatus: 'Registration Pending',
          newStatus: 'Work Active',
        })
      );
      await assertFails(
        updateDoc(doc(cand1Db, 'candidate_status_history', 'hist-1'), { newStatus: 'Approved' })
      );
      await assertFails(deleteDoc(doc(cand1Db, 'candidate_status_history', 'hist-1')));

      // HR and Admin can read history, but even Super Admin cannot write directly from client
      await assertSucceeds(getDoc(doc(authedDb('hr-1', 'hr'), 'candidate_status_history', 'hist-1')));
      await assertFails(
        setDoc(doc(authedDb('super-1', 'super_admin'), 'candidate_status_history', 'hist-client'), {
          candidateUid: 'cand-1',
          newStatus: 'Approved',
        })
      );
    });

    it('denies all client roles read and write access to system_counters', async () => {
      await assertFails(getDoc(doc(authedDb('cand-1', 'candidate'), 'system_counters', 'candidate_id')));
      await assertFails(getDoc(doc(authedDb('super-1', 'super_admin'), 'system_counters', 'candidate_id')));
      await assertFails(
        setDoc(doc(authedDb('super-1', 'super_admin'), 'system_counters', 'candidate_id'), { seq: 999 })
      );
    });
  });

  describe('11. Daily Payment Ledger & Reconciliation Server-Write-Only Controls', () => {
    it('allows candidate to read own ledger/reconciliation/adjustments, isolates others, and blocks all client writes', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'daily_payment_ledger', 'ldg-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'period_reconciliations', 'rec-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'candidate_reporting_summaries', 'sum-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'hour_adjustments', 'adj-1')));

      // Isolated from other candidates, admin batch metadata, company configs, and snapshot comparisons
      await assertFails(getDoc(doc(cand1Db, 'daily_payment_ledger', 'ldg-2')));
      await assertFails(getDoc(doc(cand1Db, 'work_report_batches', 'batch-1')));
      await assertFails(getDoc(doc(cand1Db, 'company_reporting_configs', 'kvr')));
      await assertFails(getDoc(doc(cand1Db, 'snapshot_comparisons', 'comp-1')));

      // Candidate cannot tamper with financial ledgers or reconciliations
      await assertFails(
        updateDoc(doc(cand1Db, 'daily_payment_ledger', 'ldg-1'), { provisionalPayableAmount: 99999 })
      );
      await assertFails(
        updateDoc(doc(cand1Db, 'period_reconciliations', 'rec-1'), { additionalPayable: 99999 })
      );
      await assertFails(
        updateDoc(doc(cand1Db, 'hour_adjustments', 'adj-1'), { status: 'waived' })
      );

      // Even Super Admin cannot mutate financial ledgers, configs, or snapshot comparisons directly from client SDK
      const superDb = authedDb('super-1', 'super_admin');
      await assertSucceeds(getDoc(doc(superDb, 'daily_payment_ledger', 'ldg-1')));
      await assertSucceeds(getDoc(doc(superDb, 'company_reporting_configs', 'kvr')));
      await assertSucceeds(getDoc(doc(superDb, 'snapshot_comparisons', 'comp-1')));
      await assertFails(
        updateDoc(doc(superDb, 'daily_payment_ledger', 'ldg-1'), { paymentStatus: 'reversed' })
      );
      await assertFails(
        setDoc(doc(superDb, 'period_reconciliations', 'rec-forged'), { candidateUid: 'cand-1' })
      );
      await assertFails(
        updateDoc(doc(superDb, 'company_reporting_configs', 'kvr'), { payableHourSource: 'totalHours' })
      );
      await assertFails(
        setDoc(doc(superDb, 'snapshot_comparisons', 'comp-forged'), { deltaComputed: true })
      );
    });
  });

  describe('12. Phase 2B-1 Secure KYC Collections & Summary Field Locks', () => {
    it('isolates KYC submissions/metadata/history per candidate, denies HR, and blocks all client writes', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'kyc_submissions', 'sub-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'kyc_document_metadata', 'kdoc-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'kyc_review_history', 'khist-1')));

      // Isolated from other candidate KYC records
      await assertFails(getDoc(doc(cand1Db, 'kyc_submissions', 'sub-2')));

      // Candidate cannot self-approve KYC summary fields or write KYC collections directly
      await assertFails(
        updateDoc(doc(cand1Db, 'candidates', 'cand-1'), { kycApprovedAt: '2026-12-11' })
      );
      await assertFails(
        updateDoc(doc(cand1Db, 'candidates', 'cand-1'), { kycResubmissionRequired: false })
      );
      await assertFails(
        updateDoc(doc(cand1Db, 'kyc_submissions', 'sub-1'), { submissionStatus: 'APPROVED' })
      );
      await assertFails(
        updateDoc(doc(cand1Db, 'kyc_document_metadata', 'kdoc-1'), { documentStatus: 'APPROVED' })
      );
      await assertFails(
        deleteDoc(doc(cand1Db, 'kyc_review_history', 'khist-1'))
      );

      // HR is denied sensitive KYC collections
      const hrDb = authedDb('hr-1', 'hr');
      await assertFails(getDoc(doc(hrDb, 'kyc_submissions', 'sub-1')));
      await assertFails(getDoc(doc(hrDb, 'kyc_document_metadata', 'kdoc-1')));
      await assertFails(getDoc(doc(hrDb, 'kyc_review_history', 'khist-1')));

      // Admin / Super Admin may read KYC records, but ALL writes remain server Cloud Functions only
      const superDb = authedDb('super-1', 'super_admin');
      await assertSucceeds(getDoc(doc(superDb, 'kyc_submissions', 'sub-1')));
      await assertSucceeds(getDoc(doc(superDb, 'kyc_document_metadata', 'kdoc-1')));
      await assertSucceeds(getDoc(doc(superDb, 'kyc_review_history', 'khist-1')));
      await assertFails(
        updateDoc(doc(superDb, 'kyc_submissions', 'sub-1'), { submissionStatus: 'APPROVED' })
      );
      await assertFails(
        updateDoc(doc(superDb, 'candidates', 'cand-1'), { kycApprovedAt: '2026-12-11' })
      );
    });
  });

  describe('13. Phase 2B-2 Module A — Secure Bank / UPI Collections & Role Isolation', () => {
    it('isolates bank records, denies candidate_bank_private to ALL clients, denies HR/Management/Vendor/Corporate, and blocks all client writes', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'candidate_bank_submissions', 'bsub-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'candidate_bank_review_history', 'bhist-1')));

      // Strictly server-only vault denied even to owner and super_admin
      await assertFails(getDoc(doc(cand1Db, 'candidate_bank_private', 'cand-1')));
      await assertFails(getDoc(doc(authedDb('super-1', 'super_admin'), 'candidate_bank_private', 'cand-1')));

      // Cross-candidate, HR, Management, Vendor, Corporate all denied
      await assertFails(getDoc(doc(cand1Db, 'candidate_bank_submissions', 'bsub-2')));
      await assertFails(getDoc(doc(authedDb('hr-1', 'hr'), 'candidate_bank_submissions', 'bsub-1')));
      await assertFails(getDoc(doc(authedDb('mgmt-1', 'management'), 'candidate_bank_submissions', 'bsub-1')));
      await assertFails(getDoc(doc(authedDb('vendor-1', 'vendor'), 'candidate_bank_submissions', 'bsub-1')));
      await assertFails(getDoc(doc(authedDb('corp-1', 'corporate'), 'candidate_bank_submissions', 'bsub-1')));

      // Admin can read masked submissions, but ALL client writes denied (even super_admin)
      const superDb = authedDb('super-1', 'super_admin');
      await assertSucceeds(getDoc(doc(superDb, 'candidate_bank_submissions', 'bsub-1')));
      await assertFails(updateDoc(doc(cand1Db, 'candidates', 'cand-1'), { bankStatus: 'VERIFIED' }));
      await assertFails(updateDoc(doc(superDb, 'candidate_bank_submissions', 'bsub-1'), { submissionStatus: 'VERIFIED' }));
      await assertFails(deleteDoc(doc(superDb, 'candidate_bank_review_history', 'bhist-1')));
    });
  });

  describe('14. Phase 2B-2 Module B — Dynamic Agreements, Immutable Acceptances & OTP Challenges', () => {
    it('allows candidates to read only PUBLISHED agreements and own acceptances, hides OTP challenges from all clients, and blocks all client writes', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'agreement_templates', 'agr-pub-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'agreement_versions', 'ver-pub-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'candidate_agreement_acceptances', 'cand-1_ver-pub-1')));

      // Candidate denied DRAFT agreements, other candidate acceptances, admin history, and OTP challenges
      await assertFails(getDoc(doc(cand1Db, 'agreement_templates', 'agr-draft-1')));
      await assertFails(getDoc(doc(cand1Db, 'agreement_versions', 'ver-draft-1')));
      await assertFails(getDoc(doc(cand1Db, 'candidate_agreement_acceptances', 'cand-2_ver-pub-1')));
      await assertFails(getDoc(doc(cand1Db, 'agreement_admin_history', 'ahist-1')));
      await assertFails(getDoc(doc(cand1Db, 'agreement_acceptance_challenges', 'chal-1')));

      // Even Super Admin cannot read OTP challenges directly or bypass Cloud Functions writes
      const superDb = authedDb('super-1', 'super_admin');
      await assertSucceeds(getDoc(doc(superDb, 'agreement_versions', 'ver-draft-1')));
      await assertSucceeds(getDoc(doc(superDb, 'agreement_admin_history', 'ahist-1')));
      await assertFails(getDoc(doc(superDb, 'agreement_acceptance_challenges', 'chal-1')));
      await assertFails(updateDoc(doc(superDb, 'agreement_versions', 'ver-pub-1'), { title: 'Tampered' }));
      await assertFails(deleteDoc(doc(superDb, 'candidate_agreement_acceptances', 'cand-1_ver-pub-1')));
    });
  });

  describe('15. Phase 2C/2E — Wallet, Withdrawals, Receivables & Project Assignments Isolation', () => {
    it('isolates wallets/withdrawals per candidate, denies HR/Management/Vendor/Corporate, and blocks all client financial writes', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'wallet_accounts', 'cand-1')));
      await assertSucceeds(getDoc(doc(cand1Db, 'withdrawal_requests', 'wd-1')));
      await assertFails(getDoc(doc(cand1Db, 'wallet_accounts', 'cand-2')));
      await assertFails(getDoc(doc(cand1Db, 'company_receivables', 'rcv-1')));

      // Candidate, HR, Management, Vendor, Corporate cannot mutate wallet or read other financial ledgers
      await assertFails(updateDoc(doc(cand1Db, 'wallet_accounts', 'cand-1'), { availableBalancePaise: 99999999 }));
      await assertFails(getDoc(doc(authedDb('hr-1', 'hr'), 'wallet_accounts', 'cand-1')));
      await assertFails(getDoc(doc(authedDb('mgmt-1', 'management'), 'wallet_accounts', 'cand-1')));
      await assertFails(getDoc(doc(authedDb('vendor-1', 'vendor'), 'wallet_accounts', 'cand-1')));
      await assertFails(getDoc(doc(authedDb('corp-1', 'corporate'), 'company_receivables', 'rcv-1')));

      // Tenant-scoped project assignments: vendor-1 & corp-1 read own, vendor-2 & corp-2 denied
      await assertSucceeds(getDoc(doc(authedDb('vendor-1', 'vendor'), 'project_assignments', 'assign-1')));
      await assertFails(getDoc(doc(authedDb('vendor-2', 'vendor'), 'project_assignments', 'assign-1')));
      await assertSucceeds(getDoc(doc(authedDb('corp-1', 'corporate'), 'project_assignments', 'assign-1')));
      await assertFails(getDoc(doc(authedDb('corp-2', 'corporate'), 'project_assignments', 'assign-1')));
    });
  });

  describe('16. Notifications & Support Tickets Ownership Controls', () => {
    it('restricts notification edits strictly to read/readAt for owner and keeps support tickets server-written', async () => {
      const cand1Db = authedDb('cand-1', 'candidate');
      await assertSucceeds(getDoc(doc(cand1Db, 'notifications', 'notif-1')));
      await assertSucceeds(updateDoc(doc(cand1Db, 'notifications', 'notif-1'), { read: true, readAt: '2026-12-11' }));
      await assertFails(updateDoc(doc(cand1Db, 'notifications', 'notif-1'), { title: 'Tampered' }));
      await assertFails(getDoc(doc(authedDb('cand-2', 'candidate'), 'notifications', 'notif-1')));

      // Support tickets: owner and HR/Admin read, other candidates denied, direct client writes denied
      await assertSucceeds(getDoc(doc(cand1Db, 'support_tickets', 'tkt-1')));
      await assertSucceeds(getDoc(doc(authedDb('hr-1', 'hr'), 'support_tickets', 'tkt-1')));
      await assertFails(getDoc(doc(authedDb('cand-2', 'candidate'), 'support_tickets', 'tkt-1')));
      await assertFails(updateDoc(doc(cand1Db, 'support_tickets', 'tkt-1'), { status: 'RESOLVED' }));
    });
  });
});
