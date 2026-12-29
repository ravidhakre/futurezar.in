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
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, { role = undefined, email = `${uid}@futurezar-test.in`, emailVerified = true } = {}) {
  return testEnv
    .authenticatedContext(uid, {
      email,
      email_verified: emailVerified,
      ...(role ? { role } : {}),
    })
    .firestore();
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

describe('Stage 5 Payments, Paid Entitlements & Private Deliverables — Firestore Security Rules', () => {
  it('enforces marketplace_deliverables prefix isolation and locks all financial/entitlement writes strictly to Worker Service Account', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const corpA = authedDb('corp-a', { role: 'corporate' });
    const cand = authedDb('cand-1', { role: 'candidate' });
    const staff = authedDb('hr-1', { role: 'hr_executive' });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'approved_corporate_clients', 'corp-a'), { status: 'APPROVED', accountStatus: 'ACTIVE' });
      await setDoc(doc(db, 'client_orders', 'ord-1'), { clientUid: 'corp-a', paymentStatus: 'Captured' });
      await setDoc(doc(db, 'client_payments', 'pmt-1'), { clientUid: 'corp-a', status: 'Captured' });
      await setDoc(doc(db, 'payment_webhook_events', 'pwh-1'), { provider: 'razorpay' });
      await setDoc(doc(db, 'dataset_entitlements', 'ent-1'), { clientUid: 'corp-a', status: 'Active' });
      await setDoc(doc(db, 'dataset_download_logs', 'ddl-1'), { clientUid: 'corp-a', eventType: 'AUTHORIZATION_ISSUED' });
      await setDoc(doc(db, 'refund_requests', 'ref-1'), { clientUid: 'corp-a', status: 'Requested' });
      await setDoc(doc(db, 'payment_reconciliation_records', 'rec-1'), { orderId: 'ord-1', status: 'MATCHED_CAPTURED' });
      await setDoc(doc(db, 'payment_audit_logs', 'pal-1'), { action: 'ADMIN_REFUND_PROCESSED' });
    });

    // Admin can create deliverable strictly under marketplace/deliverables/... and is DENIED datasets/ or traversal!
    await assertSucceeds(
      setDoc(doc(superAdmin, 'marketplace_deliverables', 'del-ok'), {
        datasetId: 'ds_1',
        fileName: 'bundle.zip',
        storageObjectKey: 'marketplace/deliverables/ds_1/abcdef123456.zip',
        status: 'Active',
      })
    );
    await assertFails(
      setDoc(doc(superAdmin, 'marketplace_deliverables', 'del-leak'), {
        datasetId: 'ds_1',
        fileName: 'leak.mp4',
        storageObjectKey: 'datasets/CLIENT_PROJECT/vid.mp4',
        status: 'Active',
      })
    );
    await assertFails(
      setDoc(doc(superAdmin, 'marketplace_deliverables', 'del-trav'), {
        datasetId: 'ds_1',
        fileName: 'trav.zip',
        storageObjectKey: 'marketplace/deliverables/ds_1/../../secret.zip',
        status: 'Active',
      })
    );
    // Clients/candidates/staff CANNOT read deliverables directly (protects private B2 keys)
    await assertFails(getDoc(doc(corpA, 'marketplace_deliverables', 'del-ok')));
    await assertFails(getDoc(doc(cand, 'marketplace_deliverables', 'del-ok')));

    // Direct reads on financial & entitlement collections strictly Admin/Super Admin only
    const adminReadOnlyCols = [
      ['client_orders', 'ord-1'],
      ['client_payments', 'pmt-1'],
      ['dataset_entitlements', 'ent-1'],
      ['dataset_download_logs', 'ddl-1'],
      ['refund_requests', 'ref-1'],
      ['payment_reconciliation_records', 'rec-1'],
      ['payment_audit_logs', 'pal-1'],
    ];
    for (const [colName, docId] of adminReadOnlyCols) {
      await assertSucceeds(getDoc(doc(superAdmin, colName, docId)));
      await assertFails(getDoc(doc(corpA, colName, docId)));
      await assertFails(getDoc(doc(staff, colName, docId)));
      await assertFails(getDoc(doc(cand, colName, docId)));
      // ALL client writes denied (even Super Admin must go through audited Worker API!)
      await assertFails(updateDoc(doc(superAdmin, colName, docId), { tampered: true }));
      await assertFails(deleteDoc(doc(superAdmin, colName, docId)));
      await assertFails(setDoc(doc(corpA, colName, 'forged'), { forged: true }));
    }

    // Webhook dedup collection: zero client read/write even for Super Admin
    await assertFails(getDoc(doc(superAdmin, 'payment_webhook_events', 'pwh-1')));
    await assertFails(setDoc(doc(superAdmin, 'payment_webhook_events', 'pwh-2'), { forged: true }));
  });
});
