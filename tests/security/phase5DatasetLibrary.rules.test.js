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
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'futurezar-b9ba2';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

let testEnv;

function authedDb(uid, { role = undefined, email = `${uid}@futurezar-test.in`, emailVerified = true } = {}) {
  const claims = {
    email,
    email_verified: emailVerified,
    ...(role ? { role } : {}),
  };
  return testEnv.authenticatedContext(uid, claims).firestore();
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

describe('FutureZar Phase 5 — Dataset Library & Audit Log Firestore Security Rules', () => {
  it('restricts Dataset Library queries and DATASET_* audit logs strictly to authorized Super Admin / Admins and keeps logs immutable', async () => {
    const superAdmin = authedDb('super-1', { role: 'super_admin' });
    const candA = authedDb('cand-a', { role: 'candidate' });
    const vendor = authedDb('vend-1', { role: 'vendor' });
    const corporate = authedDb('corp-1', { role: 'corporate' });

    // Seed an approved dataset submission using admin bypass context for test setup
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'dataset_video_submissions', 'task-1_cand-b'), {
        assignmentId: 'task-1_cand-b',
        projectId: 'proj-fz-1',
        taskId: 'task-1',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        candidateUid: 'cand-b',
        qcStatus: 'APPROVED',
        approvalStatus: 'Approved',
        storageProvider: 'backblaze_b2',
        storageBucket: 'futurezar-private-datasets',
        storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-b/task-1_cand-b.mp4',
        fileSizeBytes: 5000000,
        durationSec: 60,
        createdAt: '2026-12-24',
      });
    });

    // 1. Super Admin CAN query approved dataset_video_submissions (Dataset Library)
    await assertSucceeds(
      getDocs(
        query(
          collection(superAdmin, 'dataset_video_submissions'),
          where('qcStatus', '==', 'APPROVED'),
          limit(10)
        )
      )
    );

    // 2. Candidate, Vendor, and Corporate clients CANNOT query Dataset Library or read another candidate's video
    await assertFails(
      getDocs(
        query(
          collection(candA, 'dataset_video_submissions'),
          where('qcStatus', '==', 'APPROVED'),
          limit(10)
        )
      )
    );
    await assertFails(getDoc(doc(vendor, 'dataset_video_submissions', 'task-1_cand-b')));
    await assertFails(getDoc(doc(corporate, 'dataset_video_submissions', 'task-1_cand-b')));

    // 3. Super Admin CAN write DATASET_* audit logs; Candidate, Vendor, Corporate CANNOT forge or read them
    await assertSucceeds(
      setDoc(doc(superAdmin, 'platform_activity_logs', 'audit-export-1'), {
        action: 'DATASET_METADATA_EXPORT_CSV',
        actorUid: 'super-1',
        actorEmail: 'super-1@futurezar-test.in',
        targetCollection: 'dataset_video_submissions',
        targetId: 'FUTUREZAR_OWNED_DATASET:1',
        summary: 'Exported 1 approved record.',
        metadata: { ownershipType: 'FUTUREZAR_OWNED_DATASET', selectedCount: 1, status: 'SUCCESS' },
        createdAt: '2026-12-24',
      })
    );

    await assertFails(
      setDoc(doc(vendor, 'platform_activity_logs', 'audit-vendor-forge'), {
        action: 'DATASET_VIDEO_DOWNLOAD',
        actorUid: 'vend-1',
        summary: 'Vendor attempting to forge dataset audit log',
        createdAt: '2026-12-24',
      })
    );
    await assertFails(
      setDoc(doc(candA, 'platform_activity_logs', 'audit-cand-forge'), {
        action: 'DATASET_LIBRARY_ACCESS',
        actorUid: 'cand-a',
        summary: 'Candidate forging log',
        createdAt: '2026-12-24',
      })
    );
    await assertFails(
      setDoc(doc(corporate, 'platform_activity_logs', 'audit-corp-forge'), {
        action: 'DATASET_METADATA_EXPORT_CSV',
        actorUid: 'corp-1',
        summary: 'Corporate forging log',
        createdAt: '2026-12-24',
      })
    );

    // 4. Audit logs are strictly immutable (NO updates or deletes — even by Super Admin!)
    await assertFails(getDoc(doc(candA, 'platform_activity_logs', 'audit-export-1')));
    await assertFails(getDoc(doc(vendor, 'platform_activity_logs', 'audit-export-1')));
    await assertFails(getDoc(doc(corporate, 'platform_activity_logs', 'audit-export-1')));
    await assertFails(updateDoc(doc(superAdmin, 'platform_activity_logs', 'audit-export-1'), { summary: 'Tampered' }));
    await assertFails(deleteDoc(doc(superAdmin, 'platform_activity_logs', 'audit-export-1')));
  });
});
