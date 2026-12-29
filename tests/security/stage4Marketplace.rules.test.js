import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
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

describe('Stage 4 Client Marketplace, Quotations & Calendly — Firestore Security Rules', () => {
  async function seedClients() {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'approved_corporate_clients', 'corp-a'), {
        status: 'APPROVED',
        accountStatus: 'ACTIVE',
        companyName: 'Kinetix AI',
      });
      await setDoc(doc(db, 'approved_corporate_clients', 'corp-b'), {
        status: 'APPROVED',
        accountStatus: 'ACTIVE',
        companyName: 'Other Labs',
      });
      await setDoc(doc(db, 'approved_corporate_clients', 'corp-pending'), {
        status: 'PENDING',
        accountStatus: 'INACTIVE',
        companyName: 'Pending Corp',
      });
    });
  }

  it('restricts marketplace_datasets & marketplace_samples reads to Approved Active Clients (Published only) and enforces private B2 prefix on samples', async () => {
    await seedClients();
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const corpA = authedDb('corp-a', { role: 'corporate' });
    const corpPending = authedDb('corp-pending', { role: 'corporate' });
    const cand = authedDb('cand-1', { role: 'candidate' });
    const anon = testEnv.unauthenticatedContext().firestore();

    // Super Admin creates Published & Draft dataset + valid Sample (and is blocked from registering datasets/ production key!)
    await assertSucceeds(
      setDoc(doc(superAdmin, 'marketplace_datasets', 'ds-pub'), {
        title: 'Kitchen POV Dataset',
        slug: 'kitchen-pov',
        status: 'Published',
        pricingMode: 'price_on_request',
        createdByUid: 'super-1',
        createdAt: '2026-12-29T10:00:00Z',
        updatedAt: '2026-12-29T10:00:00Z',
      })
    );
    await assertSucceeds(
      setDoc(doc(superAdmin, 'marketplace_datasets', 'ds-draft'), {
        title: 'Unpublished Draft Dataset',
        slug: 'draft-ds',
        status: 'Draft',
        pricingMode: 'price_on_request',
        createdByUid: 'super-1',
        createdAt: '2026-12-29T10:00:00Z',
        updatedAt: '2026-12-29T10:00:00Z',
      })
    );

    await assertSucceeds(
      setDoc(doc(superAdmin, 'marketplace_samples', 'smp-1'), {
        datasetId: 'ds-pub',
        title: 'Demo Clip 1',
        storageObjectKey: 'marketplace/samples/ds-pub/abc123.mp4',
        status: 'Published',
      })
    );
    // Production datasets/ key or traversal CANNOT be saved as a marketplace sample!
    await assertFails(
      setDoc(doc(superAdmin, 'marketplace_samples', 'smp-bad'), {
        datasetId: 'ds-pub',
        title: 'Bad Leak',
        storageObjectKey: 'datasets/CLIENT_PROJECT/p1/t1/c1/vid.mp4',
        status: 'Published',
      })
    );

    // Approved Active Corporate A can read Published dataset & sample, DENIED Draft dataset
    await assertSucceeds(getDoc(doc(corpA, 'marketplace_datasets', 'ds-pub')));
    await assertSucceeds(getDoc(doc(corpA, 'marketplace_samples', 'smp-1')));
    await assertFails(getDoc(doc(corpA, 'marketplace_datasets', 'ds-draft')));

    // Pending Corporate, Candidate, and Anonymous users are DENIED Published datasets & samples
    await assertFails(getDoc(doc(corpPending, 'marketplace_datasets', 'ds-pub')));
    await assertFails(getDoc(doc(cand, 'marketplace_datasets', 'ds-pub')));
    await assertFails(getDoc(doc(anon, 'marketplace_datasets', 'ds-pub')));
    await assertFails(getDoc(doc(corpPending, 'marketplace_samples', 'smp-1')));

    // Client CANNOT mutate datasets
    await assertFails(updateDoc(doc(corpA, 'marketplace_datasets', 'ds-pub'), { title: 'Hacked' }));
  });

  it('enforces strict anti-IDOR isolation on quotations/versions and blocks ALL direct client writes & webhook/audit tampering', async () => {
    await seedClients();
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const corpA = authedDb('corp-a', { role: 'corporate' });
    const corpB = authedDb('corp-b', { role: 'corporate' });

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'client_inquiries', 'inq-a'), {
        clientUid: 'corp-a',
        status: 'New',
        internalNotes: [{ text: 'Private margin note' }],
      });
      await setDoc(doc(db, 'client_quotations', 'q-sent-a'), {
        clientUid: 'corp-a',
        status: 'Sent',
        versionNumber: 1,
      });
      await setDoc(doc(db, 'client_quotations', 'q-draft-a'), {
        clientUid: 'corp-a',
        status: 'Draft',
        versionNumber: 1,
      });
      await setDoc(doc(db, 'client_quotation_versions', 'q-sent-a_v1'), {
        clientUid: 'corp-a',
        quotationId: 'q-sent-a',
        versionNumber: 1,
      });
      await setDoc(doc(db, 'client_meetings', 'cal_1'), {
        clientUid: 'corp-a',
        status: 'SCHEDULED',
        adminNotes: 'Private sales note',
      });
      await setDoc(doc(db, 'calendly_webhook_events', 'wh-1'), { eventType: 'invitee.created' });
      await setDoc(doc(db, 'marketplace_audit_logs', 'log-1'), { action: 'QUOTATION_SENT' });
    });

    // Client A reads own Sent quotation & immutable version snapshot, DENIED Draft quotation!
    await assertSucceeds(getDoc(doc(corpA, 'client_quotations', 'q-sent-a')));
    await assertSucceeds(getDoc(doc(corpA, 'client_quotation_versions', 'q-sent-a_v1')));
    await assertFails(getDoc(doc(corpA, 'client_quotations', 'q-draft-a')));

    // Client B DENIED Client A's quotations & versions (Anti-IDOR)
    await assertFails(getDoc(doc(corpB, 'client_quotations', 'q-sent-a')));
    await assertFails(getDoc(doc(corpB, 'client_quotation_versions', 'q-sent-a_v1')));

    // Defense-in-depth: client_inquiries & client_meetings direct SDK reads are Admin-only (so private internalNotes/adminNotes never leak!)
    await assertSucceeds(getDoc(doc(superAdmin, 'client_inquiries', 'inq-a')));
    await assertSucceeds(getDoc(doc(superAdmin, 'client_meetings', 'cal_1')));
    await assertFails(getDoc(doc(corpA, 'client_inquiries', 'inq-a')));
    await assertFails(getDoc(doc(corpA, 'client_meetings', 'cal_1')));

    // ALL direct client writes denied on server-only collections (even Super Admin must go through Worker API!)
    await assertFails(updateDoc(doc(corpA, 'client_quotations', 'q-sent-a'), { status: 'Accepted' }));
    await assertFails(setDoc(doc(corpA, 'client_inquiries', 'inq-forged'), { clientUid: 'corp-a', status: 'Accepted' }));
    await assertFails(setDoc(doc(corpA, 'client_meetings', 'cal_forged'), { clientUid: 'corp-a', status: 'SCHEDULED' }));
    await assertFails(getDoc(doc(superAdmin, 'calendly_webhook_events', 'wh-1')));
    await assertFails(setDoc(doc(superAdmin, 'calendly_webhook_events', 'wh-2'), { forged: true }));

    // Audit logs: Admin read-only, immutable
    await assertSucceeds(getDoc(doc(superAdmin, 'marketplace_audit_logs', 'log-1')));
    await assertFails(getDoc(doc(corpA, 'marketplace_audit_logs', 'log-1')));
    await assertFails(deleteDoc(doc(superAdmin, 'marketplace_audit_logs', 'log-1')));
  });
});
