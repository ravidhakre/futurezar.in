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

function authedDb(uid, { role = undefined, email = `${uid}@client-test.com`, emailVerified = false } = {}) {
  const claims = {
    email,
    email_verified: emailVerified,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
}

function buildPendingCorporateApp(uid, email, ref = 'FZ-CRP-20261224-AAA111') {
  return {
    applicantUid: uid,
    applicationRef: ref,
    companyName: 'Kinetix Robotics Labs',
    contactPerson: 'Ananya Deshmukh',
    businessEmail: email,
    mobile: '9820054321',
    industry: 'Robotics & Embodied AI',
    companySize: '51 – 250 Employees',
    location: 'Bengaluru, Karnataka',
    projectSummary: 'Household dexterity video datasets.',
    status: 'Pending',
    activationStatus: 'NOT_APPROVED',
    submittedAt: '2026-12-24',
    createdAt: '2026-12-24',
    updatedAt: '2026-12-24',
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

describe('FutureZar Corporate / Client Application, Super Admin Approval & Verified Activation Rules', () => {
  it('enforces Pending submission, duplicate lock, Super Admin approval, verified activation & corporate portal unlock', async () => {
    const clientUnverified = authedDb('corp-app-1', {
      email: 'ananya@kinetix.ai',
      emailVerified: false,
    });
    const clientVerified = authedDb('corp-app-1', {
      email: 'ananya@kinetix.ai',
      emailVerified: true,
    });
    const otherClient = authedDb('corp-other', {
      email: 'other@rival.ai',
      emailVerified: true,
    });
    const regularAdmin = authedDb('admin-1', { role: 'admin', emailVerified: true });
    const superAdmin = authedDb('super-1', { role: 'super_admin', emailVerified: true });

    // 1. Forged Approved status on create MUST fail
    const forgedBatch = writeBatch(clientUnverified);
    forgedBatch.set(doc(clientUnverified, 'corporate_application_locks', 'corp-app-1'), {
      applicantUid: 'corp-app-1',
      applicationId: 'capp-forged',
      applicationRef: 'FZ-CRP-FORGED',
      createdAt: '2026-12-24',
    });
    forgedBatch.set(doc(clientUnverified, 'corporate_applications', 'capp-forged'), {
      ...buildPendingCorporateApp('corp-app-1', 'ananya@kinetix.ai', 'FZ-CRP-FORGED'),
      status: 'Approved',
    });
    await assertFails(forgedBatch.commit());

    // 2. Legitimate Pending application with atomic lock MUST succeed
    const validBatch = writeBatch(clientUnverified);
    validBatch.set(doc(clientUnverified, 'corporate_application_locks', 'corp-app-1'), {
      applicantUid: 'corp-app-1',
      applicationId: 'capp-1',
      applicationRef: 'FZ-CRP-20261224-AAA111',
      createdAt: '2026-12-24',
    });
    validBatch.set(
      doc(clientUnverified, 'corporate_applications', 'capp-1'),
      buildPendingCorporateApp('corp-app-1', 'ananya@kinetix.ai', 'FZ-CRP-20261224-AAA111')
    );
    await assertSucceeds(validBatch.commit());

    // 3. Duplicate application while lock exists MUST fail
    const dupBatch = writeBatch(clientUnverified);
    dupBatch.set(doc(clientUnverified, 'corporate_application_locks', 'corp-app-1'), {
      applicantUid: 'corp-app-1',
      applicationId: 'capp-dup',
      applicationRef: 'FZ-CRP-20261224-DUP999',
      createdAt: '2026-12-24',
    });
    dupBatch.set(
      doc(clientUnverified, 'corporate_applications', 'capp-dup'),
      buildPendingCorporateApp('corp-app-1', 'ananya@kinetix.ai', 'FZ-CRP-20261224-DUP999')
    );
    await assertFails(dupBatch.commit());

    // 4. Pending applicant CANNOT self-approve, write approved_corporate_clients, or create corporate_clients
    await assertFails(updateDoc(doc(clientVerified, 'corporate_applications', 'capp-1'), { status: 'Approved' }));
    await assertFails(
      setDoc(doc(clientVerified, 'approved_corporate_clients', 'corp-app-1'), {
        clientUid: 'corp-app-1',
        status: 'APPROVED',
        accountStatus: 'ACTIVE',
      })
    );
    await assertFails(
      setDoc(doc(clientVerified, 'corporate_clients', 'corp-app-1'), {
        ownerUid: 'corp-app-1',
        companyName: 'Premature',
        contactPerson: 'Ananya',
        businessEmail: 'ananya@kinetix.ai',
        mobile: '9820054321',
        industry: 'Robotics',
        companySize: '51 – 250 Employees',
        location: 'Bengaluru',
        createdAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );

    // 5. Cross-client isolation & non-Super-Admin approval blocked
    await assertFails(getDoc(doc(otherClient, 'corporate_applications', 'capp-1')));
    await assertFails(updateDoc(doc(regularAdmin, 'corporate_applications', 'capp-1'), { status: 'Approved' }));

    // 6. Super Admin requests info -> Applicant responds -> Super Admin approves
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'corporate_applications', 'capp-1'), {
        status: 'Additional Information Required',
        additionalInfoRequest: 'Share target timeline.',
      })
    );
    await assertSucceeds(
      updateDoc(doc(clientVerified, 'corporate_applications', 'capp-1'), {
        additionalInfoResponse: 'Q1 2027 pilot kickoff.',
        status: 'Pending',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(
      updateDoc(doc(superAdmin, 'corporate_applications', 'capp-1'), {
        status: 'Approved',
        activationStatus: 'AWAITING_CLIENT_LINK',
        approvedBy: 'super-1',
      })
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'approved_corporate_clients', 'corp-app-1'), {
        clientUid: 'corp-app-1',
        applicationId: 'capp-1',
        applicationRef: 'FZ-CRP-20261224-AAA111',
        companyName: 'Kinetix Robotics Labs',
        contactPerson: 'Ananya Deshmukh',
        businessEmail: 'ananya@kinetix.ai',
        status: 'APPROVED',
        accountStatus: 'PENDING_ACTIVATION',
        approvedBy: 'super-1',
      })
    );

    // 7. Unverified email applicant CANNOT activate; other user CANNOT activate someone else's approval
    await assertFails(
      updateDoc(doc(clientUnverified, 'approved_corporate_clients', 'corp-app-1'), {
        accountStatus: 'ACTIVE',
        activatedAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );
    await assertFails(
      updateDoc(doc(otherClient, 'approved_corporate_clients', 'corp-app-1'), {
        accountStatus: 'ACTIVE',
        activatedAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );

    // 8. Verified owner activates -> unlocks corporate_clients/{uid} creation & read
    await assertSucceeds(
      updateDoc(doc(clientVerified, 'approved_corporate_clients', 'corp-app-1'), {
        accountStatus: 'ACTIVE',
        activatedAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(
      updateDoc(doc(clientVerified, 'corporate_applications', 'capp-1'), {
        activationStatus: 'LINKED',
        linkedUid: 'corp-app-1',
        linkedAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(
      setDoc(doc(clientVerified, 'corporate_clients', 'corp-app-1'), {
        ownerUid: 'corp-app-1',
        companyName: 'Kinetix Robotics Labs',
        contactPerson: 'Ananya Deshmukh',
        businessEmail: 'ananya@kinetix.ai',
        mobile: '9820054321',
        industry: 'Robotics & Embodied AI',
        companySize: '51 – 250 Employees',
        location: 'Bengaluru, Karnataka',
        createdAt: '2026-12-24',
        updatedAt: '2026-12-24',
      })
    );
    await assertSucceeds(getDoc(doc(clientVerified, 'corporate_clients', 'corp-app-1')));
    await assertFails(getDoc(doc(otherClient, 'corporate_clients', 'corp-app-1')));
  });

  it('blocks rejected client applications from corporate_clients, blocks deletion, and permits controlled re-application after lock removal', async () => {
    const clientB = authedDb('corp-rej-1', { email: 'rej@labs.ai', emailVerified: true });
    const superAdmin = authedDb('super-1', { role: 'super_admin', emailVerified: true });

    const b1 = writeBatch(clientB);
    b1.set(doc(clientB, 'corporate_application_locks', 'corp-rej-1'), {
      applicantUid: 'corp-rej-1',
      applicationId: 'capp-rej-1',
      applicationRef: 'FZ-CRP-20261224-REJ111',
      createdAt: '2026-12-24',
    });
    b1.set(
      doc(clientB, 'corporate_applications', 'capp-rej-1'),
      buildPendingCorporateApp('corp-rej-1', 'rej@labs.ai', 'FZ-CRP-20261224-REJ111')
    );
    await assertSucceeds(b1.commit());

    await assertSucceeds(
      updateDoc(doc(superAdmin, 'corporate_applications', 'capp-rej-1'), {
        status: 'Rejected',
        rejectionReason: 'Unable to verify enterprise entity.',
        rejectedBy: 'super-1',
      })
    );
    await assertSucceeds(deleteDoc(doc(superAdmin, 'corporate_application_locks', 'corp-rej-1')));

    await assertFails(deleteDoc(doc(clientB, 'corporate_applications', 'capp-rej-1')));
    await assertFails(deleteDoc(doc(superAdmin, 'corporate_applications', 'capp-rej-1')));
    await assertFails(
      setDoc(doc(clientB, 'corporate_clients', 'corp-rej-1'), {
        ownerUid: 'corp-rej-1',
        companyName: 'Blocked',
      })
    );

    const b2 = writeBatch(clientB);
    b2.set(doc(clientB, 'corporate_application_locks', 'corp-rej-1'), {
      applicantUid: 'corp-rej-1',
      applicationId: 'capp-rej-2',
      applicationRef: 'FZ-CRP-20261224-REJ222',
      createdAt: '2026-12-24',
    });
    b2.set(
      doc(clientB, 'corporate_applications', 'capp-rej-2'),
      buildPendingCorporateApp('corp-rej-1', 'rej@labs.ai', 'FZ-CRP-20261224-REJ222')
    );
    await assertSucceeds(b2.commit());
  });
});
