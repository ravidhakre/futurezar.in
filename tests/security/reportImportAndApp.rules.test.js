import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, role = undefined, extraClaims = {}) {
  const claims = {
    email: `${uid}@example.in`,
    email_verified: true,
    ...extraClaims,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
}

async function seedFixtures() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'candidates', 'cand-a'), {
      uid: 'cand-a',
      candidateId: 'FZ-CAN-000001',
      fullName: 'Aarav',
      email: 'cand-a@example.in',
      mobile: '9820451290',
      lifecycleState: 'Work Active',
    });
    await setDoc(doc(db, 'candidates', 'cand-b'), {
      uid: 'cand-b',
      candidateId: 'FZ-CAN-000002',
      fullName: 'Meera',
      email: 'cand-b@example.in',
      mobile: '9876543210',
      lifecycleState: 'Work Active',
    });
    await setDoc(doc(db, 'staff_profiles', 'staff-uploader'), {
      uid: 'staff-uploader',
      fullName: 'Authorized Uploader',
      status: 'ACTIVE',
      staffRole: 'operations_executive',
      permissions: ['reports.upload', 'reports.view'],
    });
    await setDoc(doc(db, 'staff_profiles', 'staff-basic'), {
      uid: 'staff-basic',
      fullName: 'Basic HR Staff',
      status: 'ACTIVE',
      staffRole: 'hr_executive',
      permissions: ['candidates.view_assigned'],
    });
    await setDoc(doc(db, 'work_reports', 'rpt-cand-b-1'), {
      reportId: 'rpt-cand-b-1',
      candidateUid: 'cand-b',
      approvedHours: 5,
      approvalStatus: 'Approved',
      walletCredited: false,
    });
    await setDoc(doc(db, 'recording_instructions', 'inst-draft-1'), {
      category: 'Video Recording Guidelines',
      status: 'DRAFT',
      translations: { en: { title: 'Internal Draft', steps: ['Step 1'] } },
    });
  });
}

describe('External Recording App, Work Report Import & Real-Time Firestore Security Rules', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await seedFixtures();
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('enforces candidate-wise report isolation and blocks candidate/vendor/unauthorized uploads', async () => {
    const candADb = authedDb('cand-a', 'candidate');
    const vendorDb = authedDb('vendor-1', 'vendor');
    const basicStaffDb = authedDb('staff-basic', 'employee');

    // Cross-candidate report access denied
    await assertFails(getDoc(doc(candADb, 'work_reports', 'rpt-cand-b-1')));

    // Candidate & vendor CANNOT upload reports or batches
    await assertFails(
      setDoc(doc(candADb, 'work_reports', 'rpt-forged'), {
        candidateUid: 'cand-a',
        approvedHours: 99,
        approvalStatus: 'Approved',
        walletCredited: false,
      })
    );
    await assertFails(
      setDoc(doc(vendorDb, 'work_reports', 'rpt-vendor-forged'), {
        candidateUid: 'cand-a',
        approvedHours: 10,
        walletCredited: false,
      })
    );
    await assertFails(
      setDoc(doc(basicStaffDb, 'work_reports', 'rpt-staff-forged'), {
        candidateUid: 'cand-a',
        approvedHours: 10,
        walletCredited: false,
      })
    );
    await assertFails(
      setDoc(doc(candADb, 'work_report_batches', 'batch-forged'), { fileName: 'fake.xlsx' })
    );
  });

  it('allows Super Admin & explicitly permissioned uploader to import uncredited reports, blocks pre-credited imports & locks credited reports', async () => {
    const superDb = authedDb('super-1', 'super_admin');
    const uploaderDb = authedDb('staff-uploader', 'employee');

    // Pre-credited report creation MUST FAIL even for Super Admin
    await assertFails(
      setDoc(doc(superDb, 'work_reports', 'rpt-precredited'), {
        candidateUid: 'cand-a',
        approvedHours: 4,
        approvalStatus: 'Approved',
        walletCredited: true,
      })
    );

    // Authorized uploader imports uncredited report & batch successfully
    await assertSucceeds(
      setDoc(doc(uploaderDb, 'work_reports', 'rpt-cand-a-1'), {
        reportId: 'rpt-cand-a-1',
        candidateUid: 'cand-a',
        reportDate: '2026-12-12',
        approvedHours: 4,
        ratePerHour: 250,
        approvedAmount: 1000,
        approvalStatus: 'Approved',
        walletCredited: false,
      })
    );
    await assertSucceeds(
      setDoc(doc(uploaderDb, 'work_report_batches', 'batch-ok-1'), {
        uploadId: 'UPL-1',
        fileName: 'daily.xlsx',
        importedCount: 1,
      })
    );

    // Candidate A reads own newly imported report immediately
    const candADb = authedDb('cand-a', 'candidate');
    await assertSucceeds(getDoc(doc(candADb, 'work_reports', 'rpt-cand-a-1')));

    // Super Admin credits wallet with deterministic TX ID & marks report credited
    await assertSucceeds(
      setDoc(doc(superDb, 'wallet_transactions', 'credit_report_rpt-cand-a-1'), {
        candidateUid: 'cand-a',
        amountInr: 1000,
        amountPaise: 100000,
        type: 'Approved Work Earning',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superDb, 'work_reports', 'rpt-cand-a-1'), {
        walletCredited: true,
        walletCreditTxId: 'credit_report_rpt-cand-a-1',
      })
    );

    // Duplicate wallet credit overwrite MUST FAIL (wallet_transactions update: false)
    await assertFails(
      updateDoc(doc(superDb, 'wallet_transactions', 'credit_report_rpt-cand-a-1'), {
        amountInr: 2000,
      })
    );
    // Credited report is permanently locked against further edits
    await assertFails(
      updateDoc(doc(superDb, 'work_reports', 'rpt-cand-a-1'), {
        approvedHours: 10,
      })
    );
  });

  it('allows candidates to save preferredLanguage, blocks DRAFT instructions, and delivers real-time onSnapshot updates across sessions', async () => {
    const superDb = authedDb('super-1', 'super_admin');
    const candADb = authedDb('cand-a', 'candidate');

    // Candidate saves Urdu language preference on own profile
    await assertSucceeds(updateDoc(doc(candADb, 'candidates', 'cand-a'), { preferredLanguage: 'ur' }));
    // Candidate cannot read DRAFT instruction or modify recording_app_config
    await assertFails(getDoc(doc(candADb, 'recording_instructions', 'inst-draft-1')));
    await assertFails(
      setDoc(doc(candADb, 'recording_app_config', 'current'), { androidDownloadUrl: 'https://evil.test/a.apk' })
    );

    // Multi-session real-time onSnapshot verification:
    // Session 1 (Candidate) listens to recording_app_config/current
    const observedVersions = [];
    const unsubscribe = await new Promise((resolve, reject) => {
      const unsub = onSnapshot(
        doc(candADb, 'recording_app_config', 'current'),
        (snap) => {
          if (snap.exists()) {
            observedVersions.push(snap.data().appVersion);
            if (snap.data().appVersion === '3.1.0') {
              resolve(unsub);
            }
          }
        },
        reject
      );

      // Session 2 (Super Admin) publishes updated app version
      setDoc(doc(superDb, 'recording_app_config', 'current'), {
        appVersion: '3.1.0',
        availabilityStatus: 'AVAILABLE',
        androidDownloadUrl: 'https://downloads.futurezar.ai/app-3.1.0.apk',
      }).catch(reject);
    });
    unsubscribe();
    expect(observedVersions).toContain('3.1.0');

    // Super Admin publishes DRAFT instruction -> Candidate can now read it immediately
    await assertSucceeds(
      updateDoc(doc(superDb, 'recording_instructions', 'inst-draft-1'), { status: 'PUBLISHED' })
    );
    await assertSucceeds(getDoc(doc(candADb, 'recording_instructions', 'inst-draft-1')));
  });
});
