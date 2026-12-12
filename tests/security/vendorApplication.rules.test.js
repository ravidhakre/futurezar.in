import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, { role = undefined, email = `${uid}@vendor-test.in`, emailVerified = false } = {}) {
  const claims = {
    email,
    email_verified: emailVerified,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
}

function buildPendingApp(uid, email, ref = 'FZ-VND-20261212-AAA111') {
  return {
    applicantUid: uid,
    applicationRef: ref,
    businessName: 'ApexField Workforce Services',
    ownerName: 'Rajeshwar Nair',
    email,
    mobile: '9820012345',
    businessType: 'LLP',
    gstNumber: '',
    state: 'Karnataka',
    city: 'Bengaluru',
    teamSize: '26 – 75 Workers',
    industryExperience: 'Logistics & Warehousing',
    status: 'Pending',
    activationStatus: 'NOT_APPROVED',
    submittedAt: '2026-12-12',
    createdAt: '2026-12-12',
    updatedAt: '2026-12-12',
  };
}

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, 'utf8'),
      host: process.env.FIRESTORE_EMULATOR_HOST?.split(':')[0] || '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':')[1] || 8080),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

describe('FutureZar Vendor Application, Super Admin Approval & Verified Activation Security Rules', () => {
  it('enforces full end-to-end Vendor Application -> Super Admin Approval -> Verified Self-Linking -> Vendor Dashboard unlock', async () => {
    const applicantUnverified = authedDb('vend-app-1', {
      email: 'ops@apexfield.in',
      emailVerified: false,
    });
    const applicantVerified = authedDb('vend-app-1', {
      email: 'ops@apexfield.in',
      emailVerified: true,
    });
    const otherVendor = authedDb('vend-other', {
      email: 'other@deccan.in',
      emailVerified: true,
    });
    const regularAdmin = authedDb('admin-1', { role: 'admin', emailVerified: true });
    const superAdmin = authedDb('super-1', { role: 'super_admin', emailVerified: true });

    // 1. Applicant CANNOT submit with forged Approved status
    const forgedBatch = writeBatch(applicantUnverified);
    forgedBatch.set(doc(applicantUnverified, 'vendor_application_locks', 'vend-app-1'), {
      applicantUid: 'vend-app-1',
      applicationId: 'app-forged',
      applicationRef: 'FZ-VND-FORGED',
      createdAt: '2026-12-12',
    });
    forgedBatch.set(doc(applicantUnverified, 'vendor_applications', 'app-forged'), {
      ...buildPendingApp('vend-app-1', 'ops@apexfield.in', 'FZ-VND-FORGED'),
      status: 'Approved',
    });
    await assertFails(forgedBatch.commit());

    // 2. Applicant submits legitimate Pending application with atomic lock -> SUCCEEDS
    const validBatch = writeBatch(applicantUnverified);
    validBatch.set(doc(applicantUnverified, 'vendor_application_locks', 'vend-app-1'), {
      applicantUid: 'vend-app-1',
      applicationId: 'app-1',
      applicationRef: 'FZ-VND-20261212-AAA111',
      createdAt: '2026-12-12',
    });
    validBatch.set(
      doc(applicantUnverified, 'vendor_applications', 'app-1'),
      buildPendingApp('vend-app-1', 'ops@apexfield.in', 'FZ-VND-20261212-AAA111')
    );
    await assertSucceeds(validBatch.commit());

    // 3. Duplicate application while lock exists -> FAILS
    const dupBatch = writeBatch(applicantUnverified);
    dupBatch.set(doc(applicantUnverified, 'vendor_application_locks', 'vend-app-1'), {
      applicantUid: 'vend-app-1',
      applicationId: 'app-dup',
      applicationRef: 'FZ-VND-20261212-DUP999',
      createdAt: '2026-12-12',
    });
    dupBatch.set(
      doc(applicantUnverified, 'vendor_applications', 'app-dup'),
      buildPendingApp('vend-app-1', 'ops@apexfield.in', 'FZ-VND-20261212-DUP999')
    );
    await assertFails(dupBatch.commit());

    // 4. Pending applicant CANNOT self-approve, create approved_vendors, or access vendor collections
    await assertFails(updateDoc(doc(applicantVerified, 'vendor_applications', 'app-1'), { status: 'Approved' }));
    await assertFails(
      setDoc(doc(applicantVerified, 'approved_vendors', 'vend-app-1'), {
        vendorUid: 'vend-app-1',
        status: 'APPROVED',
        accountStatus: 'ACTIVE',
      })
    );
    await assertFails(
      setDoc(doc(applicantVerified, 'vendor_team_members', 'vtm-premature'), {
        vendorUid: 'vend-app-1',
        fullName: 'Premature',
        email: 'p@test.in',
        mobile: '9820011111',
        designation: 'Field Data Contributor',
        city: 'Pune',
        skills: '',
        notes: '',
        status: 'ACTIVE',
        inviteStatus: 'INVITED',
        inviteCode: 'FZ-VTM-111111',
        linkedUid: null,
        emailVerified: false,
        phoneVerified: false,
        createdAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );

    // 5. Cross-vendor & non-Super-Admin isolation
    await assertFails(getDoc(doc(otherVendor, 'vendor_applications', 'app-1')));
    await assertFails(updateDoc(doc(regularAdmin, 'vendor_applications', 'app-1'), { status: 'Approved' }));

    // 6. Super Admin moves to Additional Information Required -> Applicant responds -> Super Admin Approves
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'vendor_applications', 'app-1'), {
        status: 'Additional Information Required',
        additionalInfoRequest: 'Confirm operational hubs.',
      })
    );
    await assertSucceeds(
      updateDoc(doc(applicantVerified, 'vendor_applications', 'app-1'), {
        additionalInfoResponse: 'Active hubs in Bengaluru and Mysuru.',
        status: 'Pending',
        updatedAt: '2026-12-12',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'vendor_applications', 'app-1'), {
        status: 'Approved',
        activationStatus: 'AWAITING_VENDOR_LINK',
        approvedBy: 'super-1',
      })
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'approved_vendors', 'vend-app-1'), {
        vendorUid: 'vend-app-1',
        applicationId: 'app-1',
        applicationRef: 'FZ-VND-20261212-AAA111',
        businessName: 'ApexField Workforce Services',
        ownerName: 'Rajeshwar Nair',
        email: 'ops@apexfield.in',
        status: 'APPROVED',
        accountStatus: 'PENDING_ACTIVATION',
        approvedBy: 'super-1',
      })
    );

    // 7. Unverified email applicant CANNOT activate; other user CANNOT link someone else's approved app
    await assertFails(
      updateDoc(doc(applicantUnverified, 'approved_vendors', 'vend-app-1'), {
        accountStatus: 'ACTIVE',
        activatedAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );
    await assertFails(
      updateDoc(doc(otherVendor, 'approved_vendors', 'vend-app-1'), {
        accountStatus: 'ACTIVE',
        activatedAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );

    // 8. Verified owner completes self-activation -> unlocks Vendor operational collections!
    await assertSucceeds(
      updateDoc(doc(applicantVerified, 'approved_vendors', 'vend-app-1'), {
        accountStatus: 'ACTIVE',
        activatedAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );
    await assertSucceeds(
      updateDoc(doc(applicantVerified, 'vendor_applications', 'app-1'), {
        activationStatus: 'LINKED',
        linkedUid: 'vend-app-1',
        linkedAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );
    await assertSucceeds(
      setDoc(doc(applicantVerified, 'vendor_team_members', 'vtm-ok-1'), {
        vendorUid: 'vend-app-1',
        fullName: 'Active Field Worker',
        email: 'worker1@apexfield.in',
        mobile: '9820011223',
        designation: 'Field Data Contributor',
        city: 'Bengaluru',
        skills: 'Warehouse',
        notes: '',
        status: 'ACTIVE',
        inviteStatus: 'INVITED',
        inviteCode: 'FZ-VTM-222222',
        linkedUid: null,
        emailVerified: false,
        phoneVerified: false,
        createdAt: '2026-12-12',
        updatedAt: '2026-12-12',
      })
    );

    // Other vendor STILL denied access to this vendor's team data
    await assertFails(getDoc(doc(otherVendor, 'vendor_team_members', 'vtm-ok-1')));
  });

  it('blocks rejected applications from Vendor Dashboard access, preserves immutability, and permits controlled re-application', async () => {
    const applicantB = authedDb('vend-rej-1', { email: 'rej@agency.in', emailVerified: true });
    const superAdmin = authedDb('super-1', { role: 'super_admin', emailVerified: true });

    const b1 = writeBatch(applicantB);
    b1.set(doc(applicantB, 'vendor_application_locks', 'vend-rej-1'), {
      applicantUid: 'vend-rej-1',
      applicationId: 'app-rej-1',
      applicationRef: 'FZ-VND-20261212-REJ111',
      createdAt: '2026-12-12',
    });
    b1.set(
      doc(applicantB, 'vendor_applications', 'app-rej-1'),
      buildPendingApp('vend-rej-1', 'rej@agency.in', 'FZ-VND-20261212-REJ111')
    );
    await assertSucceeds(b1.commit());

    // Super Admin rejects application & releases lock
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'vendor_applications', 'app-rej-1'), {
        status: 'Rejected',
        rejectionReason: 'Insufficient regional workforce capacity.',
        rejectedBy: 'super-1',
      })
    );
    await assertSucceeds(deleteDoc(doc(superAdmin, 'vendor_application_locks', 'vend-rej-1')));

    // Rejected applicant CANNOT access vendor collections or delete application record
    await assertFails(deleteDoc(doc(applicantB, 'vendor_applications', 'app-rej-1')));
    await assertFails(deleteDoc(doc(superAdmin, 'vendor_applications', 'app-rej-1')));
    await assertFails(
      setDoc(doc(applicantB, 'vendors', 'vend-rej-1'), {
        ownerUid: 'vend-rej-1',
        businessName: 'Blocked',
      })
    );

    // Rejected applicant CAN submit a fresh revised Pending application now that lock is cleared
    const b2 = writeBatch(applicantB);
    b2.set(doc(applicantB, 'vendor_application_locks', 'vend-rej-1'), {
      applicantUid: 'vend-rej-1',
      applicationId: 'app-rej-2',
      applicationRef: 'FZ-VND-20261212-REJ222',
      createdAt: '2026-12-12',
    });
    b2.set(
      doc(applicantB, 'vendor_applications', 'app-rej-2'),
      buildPendingApp('vend-rej-1', 'rej@agency.in', 'FZ-VND-20261212-REJ222')
    );
    await assertSucceeds(b2.commit());
  });
});
