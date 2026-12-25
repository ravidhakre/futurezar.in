import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  resetJwksCacheForTests,
  verifyFirebaseIdToken,
} from '../../workers/futurezar-api/src/firebaseAuth.js';
import {
  buildSafeB2ObjectKey,
  generateB2PresignedUrl,
} from '../../workers/futurezar-api/src/b2Signer.js';
import {
  computeQcSummaryMetrics,
  filterQcSubmissions,
} from '../../src/services/videoQcService';
import { createBackblazeB2StorageAdapter } from '../../src/services/videoStorageAdapter';

const TEST_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,http://localhost:5173',
  PRESIGN_PUT_TTL_SECONDS: '900',
  PRESIGN_GET_TTL_SECONDS: '300',
  MAX_VIDEO_FILE_SIZE_BYTES: String(500 * 1024 * 1024),
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_BUCKET_NAME: 'futurezar-private-datasets',
  B2_KEY_ID: '004testkeyid123456',
  B2_APPLICATION_KEY: 'K004supersecretmockkeyvalue999',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    project_id: 'futurezar-b9ba2',
    client_email: 'worker@futurezar-b9ba2.iam.gserviceaccount.com',
    private_key: 'MOCK_PRIVATE_KEY',
  }),
};

function createMockFirestore(initialCollections = {}) {
  const store = new Map();
  for (const [colName, docs] of Object.entries(initialCollections)) {
    const colMap = new Map();
    for (const [docId, data] of Object.entries(docs)) {
      colMap.set(docId, structuredClone(data));
    }
    store.set(colName, colMap);
  }

  return {
    configured: true,
    store,
    async getDoc(colName, docId) {
      const col = store.get(colName);
      if (!col || !col.has(docId)) return null;
      return { id: docId, ...structuredClone(col.get(docId)) };
    },
    async setDoc(colName, docId, data) {
      if (!store.has(colName)) store.set(colName, new Map());
      store.get(colName).set(docId, structuredClone(data));
      return true;
    },
    async commitWrites(operations) {
      for (const op of operations) {
        if (!store.has(op.collection)) store.set(op.collection, new Map());
        const col = store.get(op.collection);
        if (op.type === 'patch') {
          const prev = col.get(op.docId) || {};
          col.set(op.docId, { ...prev, ...structuredClone(op.data) });
        } else {
          col.set(op.docId, structuredClone(op.data));
        }
      }
      return true;
    },
  };
}

function makeSeededStore(overrides = {}) {
  return createMockFirestore({
    dataset_projects: {
      'proj-fz-1': {
        name: 'FutureZar Household POV',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        status: 'ACTIVE',
      },
    },
    dataset_tasks: {
      'task-1': {
        projectId: 'proj-fz-1',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        title: 'Kitchen Prep Clip',
        status: 'ACTIVE',
      },
      'task-closed': {
        projectId: 'proj-fz-1',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        title: 'Closed Task',
        status: 'CLOSED',
      },
    },
    dataset_task_assignments: {
      'task-1_cand-a': {
        projectId: 'proj-fz-1',
        projectName: 'FutureZar Household POV',
        taskId: 'task-1',
        taskTitle: 'Kitchen Prep Clip',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        language: 'Hindi',
        candidateUid: 'cand-a',
        candidateId: 'FZ-CAN-001',
        candidateName: 'Aarav Kulkarni',
        candidateEmail: 'aarav@futurezar-test.in',
        status: 'In Progress',
      },
      'task-closed_cand-a': {
        projectId: 'proj-fz-1',
        projectName: 'FutureZar Household POV',
        taskId: 'task-closed',
        taskTitle: 'Closed Task',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        candidateUid: 'cand-a',
        status: 'Assigned',
      },
    },
    staff_profiles: {
      'qc-staff-1': {
        status: 'ACTIVE',
        staffRole: 'quality_analyst',
        permissions: ['qc.review'],
      },
      'hr-staff-1': {
        status: 'ACTIVE',
        staffRole: 'hr_executive',
        permissions: ['candidates.view'],
      },
    },
    ...overrides,
  });
}

function makeReq(pathName, { method = 'GET', token = '', body = undefined, headers = {} } = {}) {
  const hdrs = new Headers({
    Origin: 'https://futurezar.ai',
    ...headers,
  });
  if (token) hdrs.set('Authorization', `Bearer ${token}`);
  if (body !== undefined && !hdrs.has('Content-Type')) {
    hdrs.set('Content-Type', 'application/json');
  }
  return new Request(`https://api.futurezar.ai${pathName}`, {
    method,
    headers: hdrs,
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
}

function mockVerifier(tokenMap) {
  return async (token) => {
    if (!tokenMap[token]) {
      throw Object.assign(new Error('Invalid Firebase token'), { code: 'INVALID_TOKEN', httpStatus: 401 });
    }
    const entry = tokenMap[token];
    if (entry.expired) {
      throw Object.assign(new Error('Token expired'), { code: 'TOKEN_EXPIRED', httpStatus: 401 });
    }
    return entry;
  };
}

const TOKENS = {
  'tok-cand-a': { uid: 'cand-a', email: 'aarav@futurezar-test.in', emailVerified: true, role: 'candidate' },
  'tok-cand-b': { uid: 'cand-b', email: 'other@futurezar-test.in', emailVerified: true, role: 'candidate' },
  'tok-vendor': { uid: 'vend-1', email: 'vendor@futurezar-test.in', emailVerified: true, role: 'vendor' },
  'tok-super': { uid: 'super-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'super_admin' },
  'tok-qc-staff': { uid: 'qc-staff-1', email: 'qc@futurezar.ai', emailVerified: true, role: 'employee' },
  'tok-hr-staff': { uid: 'hr-staff-1', email: 'hr@futurezar.ai', emailVerified: true, role: 'hr' },
  'tok-expired': { expired: true },
};

describe('FutureZar Phase 4 — Cloudflare Worker API, Web Crypto Auth/B2 Signer & Manual QC Tests', () => {
  it('cryptographically verifies valid RS256 Firebase ID tokens and rejects expired or tampered tokens', async () => {
    resetJwksCacheForTests();
    const keyPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify']
    );
    const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    pubJwk.kid = 'test-kid-1';

    const b64u = (obj) => {
      const bytes = new TextEncoder().encode(JSON.stringify(obj));
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    };
    const signJwt = async (payload) => {
      const header = { alg: 'RS256', kid: 'test-kid-1' };
      const input = `${b64u(header)}.${b64u(payload)}`;
      const sig = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        keyPair.privateKey,
        new TextEncoder().encode(input)
      );
      let s = '';
      for (const b of new Uint8Array(sig)) s += String.fromCharCode(b);
      return `${input}.${btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')}`;
    };

    const nowSec = 1800000000;
    const validJwt = await signJwt({
      aud: 'futurezar-b9ba2',
      iss: 'https://securetoken.google.com/futurezar-b9ba2',
      sub: 'cand-crypto-1',
      email: 'cand@futurezar.ai',
      email_verified: true,
      role: 'candidate',
      iat: nowSec - 60,
      exp: nowSec + 3600,
    });

    const verified = await verifyFirebaseIdToken(validJwt, {
      projectId: 'futurezar-b9ba2',
      jwksOverride: [pubJwk],
      nowSec,
    });
    expect(verified.uid).toBe('cand-crypto-1');
    expect(verified.role).toBe('candidate');

    // Expired token rejected
    const expiredJwt = await signJwt({
      aud: 'futurezar-b9ba2',
      iss: 'https://securetoken.google.com/futurezar-b9ba2',
      sub: 'cand-crypto-1',
      iat: nowSec - 7200,
      exp: nowSec - 10,
    });
    await expect(
      verifyFirebaseIdToken(expiredJwt, { projectId: 'futurezar-b9ba2', jwksOverride: [pubJwk], nowSec })
    ).rejects.toThrow(/expired/i);

    // Tampered token rejected
    const tampered = `${validJwt.slice(0, -4)}XXXX`;
    await expect(
      verifyFirebaseIdToken(tampered, { projectId: 'futurezar-b9ba2', jwksOverride: [pubJwk], nowSec })
    ).rejects.toThrow(/signature/i);
  });

  it('returns safe non-secret /api/health readiness diagnostics (unconfigured and configured)', async () => {
    const unconfResp = await handleWorkerRequest(makeReq('/api/health'), { ENVIRONMENT: 'production' });
    const unconfJson = await unconfResp.json();
    expect(unconfResp.status).toBe(200);
    expect(unconfJson.b2Configured).toBe(false);
    expect(unconfJson.firebaseConfigured).toBe(false);
    expect(unconfJson.configured).toBe(false);
    expect(JSON.stringify(unconfJson)).not.toContain('K004supersecret');

    const confResp = await handleWorkerRequest(makeReq('/api/health'), TEST_ENV);
    const confJson = await confResp.json();
    expect(confResp.status).toBe(200);
    expect(confJson.configured).toBe(true);
    expect(confJson.b2Configured).toBe(true);
    expect(confJson.firebaseConfigured).toBe(true);
    expect(JSON.stringify(confJson)).not.toContain(TEST_ENV.B2_APPLICATION_KEY);
    expect(JSON.stringify(confJson)).not.toContain(TEST_ENV.B2_KEY_ID);
  });

  it('enforces auth, role, ownership, task, MIME, size, ownershipType, and B2-configured guards on /api/b2-presign', async () => {
    const firestore = makeSeededStore();
    const deps = { firestore, verifyToken: mockVerifier(TOKENS) };

    const validBody = {
      assignmentId: 'task-1_cand-a',
      projectId: 'proj-fz-1',
      taskId: 'task-1',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      contentType: 'video/mp4',
      fileSizeBytes: 5 * 1024 * 1024,
      durationSec: 65,
    };

    // Missing / invalid / expired tokens -> 401
    expect((await handleWorkerRequest(makeReq('/api/b2-presign', { method: 'POST', body: validBody }), TEST_ENV, deps)).status).toBe(401);
    expect((await handleWorkerRequest(makeReq('/api/b2-presign', { method: 'POST', token: 'bad', body: validBody }), TEST_ENV, deps)).status).toBe(401);
    expect((await handleWorkerRequest(makeReq('/api/b2-presign', { method: 'POST', token: 'tok-expired', body: validBody }), TEST_ENV, deps)).status).toBe(401);

    // Unauthorized role (vendor) -> 403
    expect((await handleWorkerRequest(makeReq('/api/b2-presign', { method: 'POST', token: 'tok-vendor', body: validBody }), TEST_ENV, deps)).status).toBe(403);

    // B2 not configured -> 503
    const noB2 = await handleWorkerRequest(
      makeReq('/api/b2-presign', { method: 'POST', token: 'tok-cand-a', body: validBody }),
      { FIREBASE_PROJECT_ID: 'futurezar-b9ba2' },
      deps
    );
    expect(noB2.status).toBe(503);
    expect((await noB2.json()).status).toBe('STORAGE_NOT_CONFIGURED');

    // Assignment ownership failure (cand-b tries cand-a's assignment) -> 403
    expect(
      (await handleWorkerRequest(makeReq('/api/b2-presign', { method: 'POST', token: 'tok-cand-b', body: validBody }), TEST_ENV, deps)).status
    ).toBe(403);

    // Closed task -> 409
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/b2-presign', {
            method: 'POST',
            token: 'tok-cand-a',
            body: { ...validBody, assignmentId: 'task-closed_cand-a', taskId: 'task-closed' },
          }),
          TEST_ENV,
          deps
        )
      ).status
    ).toBe(409);

    // Invalid MIME type -> 400
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/b2-presign', { method: 'POST', token: 'tok-cand-a', body: { ...validBody, contentType: 'image/png' } }),
          TEST_ENV,
          deps
        )
      ).status
    ).toBe(400);

    // File size over 500 MB -> 400
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/b2-presign', {
            method: 'POST',
            token: 'tok-cand-a',
            body: { ...validBody, fileSizeBytes: 600 * 1024 * 1024 },
          }),
          TEST_ENV,
          deps
        )
      ).status
    ).toBe(400);

    // Invalid ownership type -> 400
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/b2-presign', {
            method: 'POST',
            token: 'tok-cand-a',
            body: { ...validBody, ownershipType: 'UNKNOWN_TYPE' },
          }),
          TEST_ENV,
          deps
        )
      ).status
    ).toBe(400);

    // Oversized body (binary streaming attempt through Worker) -> 413
    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/b2-presign', {
            method: 'POST',
            token: 'tok-cand-a',
            headers: { 'content-length': String(100 * 1024) },
            body: 'x'.repeat(20 * 1024),
          }),
          TEST_ENV,
          deps
        )
      ).status
    ).toBe(413);
  });

  it('generates real Web Crypto SigV4 presigned PUT URL, verifies B2 HEAD on /api/b2-complete, blocks missing/tampered objects & duplicates', async () => {
    const firestore = makeSeededStore();
    let headMockResult = { exists: false, status: 404, sizeBytes: 0, contentType: '', etag: '' };
    const deps = {
      firestore,
      verifyToken: mockVerifier(TOKENS),
      verifyB2ObjectExists: vi.fn(async () => headMockResult),
      now: new Date('2026-12-24T16:00:00.000Z'),
    };

    // 1. Valid presign generates real S3 SigV4 URL and ignores any arbitrary frontend objectKey
    const presignResp = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          objectKey: 'evil/arbitrary/path.mp4',
          contentType: 'video/mp4',
          fileSizeBytes: 5242880,
          durationSec: 65,
        },
      }),
      TEST_ENV,
      deps
    );
    const presignJson = await presignResp.json();
    expect(presignResp.status).toBe(200);
    expect(presignJson.ok).toBe(true);
    expect(presignJson.objectKey).toMatch(
      /^datasets\/FUTUREZAR_OWNED_DATASET\/proj-fz-1\/task-1\/cand-a\/task-1_cand-a_rev1_[a-z0-9]+\.mp4$/
    );
    expect(presignJson.uploadUrl).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(presignJson.uploadUrl).toContain('X-Amz-Signature=');
    expect(presignJson.uploadUrl).toContain('X-Amz-Expires=900');

    // 2. Invalid object key mismatch in /api/b2-complete -> 400
    const badKeyResp = await handleWorkerRequest(
      makeReq('/api/b2-complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: presignJson.uploadSessionId,
          assignmentId: 'task-1_cand-a',
          objectKey: 'datasets/tampered/other.mp4',
        },
      }),
      TEST_ENV,
      deps
    );
    expect(badKeyResp.status).toBe(400);
    expect((await badKeyResp.json()).status).toBe('INVALID_OBJECT_KEY');

    // 3. Missing B2 object (HEAD 404) -> 404, ZERO Firestore submission created!
    const missingResp = await handleWorkerRequest(
      makeReq('/api/b2-complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: presignJson.uploadSessionId,
          assignmentId: 'task-1_cand-a',
          objectKey: presignJson.objectKey,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(missingResp.status).toBe(404);
    expect((await missingResp.json()).status).toBe('B2_OBJECT_NOT_FOUND');
    expect(await firestore.getDoc('dataset_video_submissions', 'task-1_cand-a')).toBeNull();

    // 4. Confirmed B2 HEAD 200 -> atomic submission creation + assignment -> Submitted + QC history
    headMockResult = {
      exists: true,
      status: 200,
      sizeBytes: 5242880,
      contentType: 'video/mp4',
      etag: 'etag-real-123',
    };
    const completeResp = await handleWorkerRequest(
      makeReq('/api/b2-complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: presignJson.uploadSessionId,
          assignmentId: 'task-1_cand-a',
          objectKey: presignJson.objectKey,
          durationSec: 65,
          width: 1920,
          height: 1080,
          hasAudio: true,
          candidateNotes: 'Good lighting',
        },
      }),
      TEST_ENV,
      deps
    );
    const completeJson = await completeResp.json();
    expect(completeResp.status).toBe(200);
    expect(completeJson.submitted).toBe(true);
    expect(completeJson.verified).toBe(true);
    expect(completeJson.qcStatus).toBe('PENDING_QC');

    const savedSub = await firestore.getDoc('dataset_video_submissions', 'task-1_cand-a');
    const savedAssign = await firestore.getDoc('dataset_task_assignments', 'task-1_cand-a');
    expect(savedSub.qcStatus).toBe('PENDING_QC');
    expect(savedSub.storageEtag).toBe('etag-real-123');
    expect(savedAssign.status).toBe('Submitted');

    // 5. Duplicate submission attempt blocked with 409
    const dupPresign = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 5242880,
          durationSec: 65,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(dupPresign.status).toBe(409);
    expect((await dupPresign.json()).status).toBe('DUPLICATE_SUBMISSION');
  });

  it('enforces playback authorization and Super Admin / QC staff manual QC decisions (including mandatory reject/revision reasons)', async () => {
    const firestore = makeSeededStore({
      dataset_video_submissions: {
        'task-1_cand-a': {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          candidateUid: 'cand-a',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          storageBucket: 'futurezar-private-datasets',
          storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/task-1_cand-a.mp4',
          mimeType: 'video/mp4',
          qcStatus: 'PENDING_QC',
          approvalStatus: 'Pending',
          revisionNumber: 1,
        },
      },
    });
    const deps = {
      firestore,
      verifyToken: mockVerifier(TOKENS),
      now: new Date('2026-12-24T17:00:00.000Z'),
    };

    // Playback auth: owner candidate, Super Admin, and active qc.review staff ALLOWED; unrelated candidate & HR staff DENIED
    expect((await handleWorkerRequest(makeReq('/api/b2-playback/task-1_cand-a', { token: 'tok-cand-a' }), TEST_ENV, deps)).status).toBe(200);
    const superPlay = await handleWorkerRequest(makeReq('/api/b2-playback/task-1_cand-a', { token: 'tok-super' }), TEST_ENV, deps);
    const superPlayJson = await superPlay.json();
    expect(superPlay.status).toBe(200);
    expect(superPlayJson.playbackUrl).toContain('X-Amz-Signature=');
    expect(superPlayJson.expiresInSeconds).toBe(300);
    expect((await handleWorkerRequest(makeReq('/api/b2-playback/task-1_cand-a', { token: 'tok-qc-staff' }), TEST_ENV, deps)).status).toBe(200);
    expect((await handleWorkerRequest(makeReq('/api/b2-playback/task-1_cand-a', { token: 'tok-cand-b' }), TEST_ENV, deps)).status).toBe(403);
    expect((await handleWorkerRequest(makeReq('/api/b2-playback/task-1_cand-a', { token: 'tok-hr-staff' }), TEST_ENV, deps)).status).toBe(403);

    // QC auth: candidate and unauthorized HR staff DENIED -> 403
    expect(
      (await handleWorkerRequest(makeReq('/api/qc/task-1_cand-a/approve', { method: 'POST', token: 'tok-cand-a', body: {} }), TEST_ENV, deps)).status
    ).toBe(403);
    expect(
      (await handleWorkerRequest(makeReq('/api/qc/task-1_cand-a/approve', { method: 'POST', token: 'tok-hr-staff', body: {} }), TEST_ENV, deps)).status
    ).toBe(403);

    // Reject & Request Revision without reason -> 400
    const noReasonReject = await handleWorkerRequest(
      makeReq('/api/qc/task-1_cand-a/reject', { method: 'POST', token: 'tok-super', body: { reason: '' } }),
      TEST_ENV,
      deps
    );
    expect(noReasonReject.status).toBe(400);
    expect((await noReasonReject.json()).status).toBe('QC_REASON_REQUIRED');

    const noReasonRev = await handleWorkerRequest(
      makeReq('/api/qc/task-1_cand-a/request-revision', { method: 'POST', token: 'tok-super', body: { reason: 'ok' } }),
      TEST_ENV,
      deps
    );
    expect(noReasonRev.status).toBe(400);

    // Super Admin Request Revision -> unlocks versioned re-recording with a NEW object key
    const revResp = await handleWorkerRequest(
      makeReq('/api/qc/task-1_cand-a/request-revision', {
        method: 'POST',
        token: 'tok-super',
        body: { reason: 'Audio volume is too low in second half.', qcNotes: 'Ask for quiet room.' },
      }),
      TEST_ENV,
      deps
    );
    expect(revResp.status).toBe(200);
    expect((await firestore.getDoc('dataset_task_assignments', 'task-1_cand-a')).status).toBe('Revision Requested');

    const revPresign = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 5242880,
          durationSec: 70,
        },
      }),
      TEST_ENV,
      deps
    );
    const revPresignJson = await revPresign.json();
    expect(revPresign.status).toBe(200);
    expect(revPresignJson.revisionNumber).toBe(2);
    expect(revPresignJson.objectKey).toContain('_rev2_');

    // Super Admin Approve -> updates submission APPROVED, assignment Completed, and writes immutable history
    const approveResp = await handleWorkerRequest(
      makeReq('/api/qc/task-1_cand-a/approve', {
        method: 'POST',
        token: 'tok-super',
        body: { qcNotes: 'Crisp audio and framing.' },
      }),
      TEST_ENV,
      deps
    );
    expect(approveResp.status).toBe(200);
    expect((await firestore.getDoc('dataset_video_submissions', 'task-1_cand-a')).qcStatus).toBe('APPROVED');
    expect((await firestore.getDoc('dataset_task_assignments', 'task-1_cand-a')).status).toBe('Completed');
    expect(firestore.store.get('dataset_qc_history').size).toBeGreaterThanOrEqual(2);
  });

  it('verifies frontend QC metrics/filters, Cloudflare adapter two-step flow, GoDaddy .htaccess, lazy panels, and Spark CorporateDashboard', async () => {
    const subs = [
      { id: 's1', projectId: 'p1', taskId: 't1', ownershipType: 'FUTUREZAR_OWNED_DATASET', language: 'Hindi', qcStatus: 'PENDING_QC', candidateName: 'Aarav', submittedAtIso: '2026-12-24T10:00:00Z' },
      { id: 's2', projectId: 'p1', taskId: 't2', ownershipType: 'CLIENT_PROJECT', language: 'Tamil', qcStatus: 'APPROVED', candidateName: 'Meera', submittedAtIso: '2026-12-23T10:00:00Z' },
      { id: 's3', projectId: 'p2', taskId: 't3', ownershipType: 'FUTUREZAR_OWNED_DATASET', language: 'Hindi', qcStatus: 'REJECTED', candidateName: 'Rohan', submittedAtIso: '2026-12-24T11:00:00Z' },
      { id: 's4', projectId: 'p2', taskId: 't3', ownershipType: 'FUTUREZAR_OWNED_DATASET', language: 'English', qcStatus: 'REVISION_REQUESTED', candidateName: 'Dia', submittedAtIso: '2026-12-24T12:00:00Z' },
    ];
    const m = computeQcSummaryMetrics(subs, new Date('2026-12-24T15:00:00Z'));
    expect(m).toEqual({ total: 4, pendingQc: 1, approved: 1, rejected: 1, revisionRequested: 1, submittedToday: 3 });

    expect(filterQcSubmissions(subs, { projectId: 'p1', language: 'Tamil' }).map((s) => s.id)).toEqual(['s2']);
    expect(filterQcSubmissions(subs, { qcStatus: 'REVISION_REQUESTED', submissionDate: '2026-12-24' }).map((s) => s.id)).toEqual(['s4']);

    // Verify full frontend adapter presign -> direct PUT -> complete stages
    const stages = [];
    const fetchMock = vi.fn(async (url) => {
      if (String(url).endsWith('/api/b2-presign')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            ok: true,
            uploadSessionId: 'upl_1',
            submissionId: 'task-1_cand-a',
            bucket: 'futurezar-private-datasets',
            objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-1/task-1/cand-a/task-1_cand-a.mp4',
            contentType: 'video/mp4',
            uploadUrl: 'https://s3.us-west-004.backblazeb2.com/signed-put',
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          ok: true,
          verified: true,
          submitted: true,
          submissionId: 'task-1_cand-a',
          qcStatus: 'PENDING_QC',
        }),
      };
    });
    const adapter = createBackblazeB2StorageAdapter({
      apiBaseUrl: 'https://api.futurezar.ai',
      fetchImpl: fetchMock,
      directUploadImpl: async ({ onProgress }) => {
        onProgress?.({ percent: 100, loadedBytes: 2048, totalBytes: 2048 });
        return { status: 200, etag: 'etag-1' };
      },
    });
    const upRes = await adapter.uploadVideo({
      blob: new Blob([new Uint8Array(2048)], { type: 'video/mp4' }),
      metadata: {
        assignmentId: 'task-1_cand-a',
        projectId: 'proj-1',
        taskId: 'task-1',
        candidateUid: 'cand-a',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        mimeType: 'video/mp4',
        durationSec: 45,
      },
      idToken: 'tok',
      onStageChange: (st) => stages.push(st),
    });
    expect(upRes.ok).toBe(true);
    expect(upRes.serverVerified).toBe(true);
    expect(stages).toEqual(['preparing', 'uploading', 'verifying', 'completed']);

    // Architecture & hosting static checks
    const superAdminSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/superadmin/SuperAdminDashboard.jsx'), 'utf8');
    const corpDashSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/corporate/CorporateDashboard.jsx'), 'utf8');
    const htaccess = fs.readFileSync(path.resolve(process.cwd(), 'public/.htaccess'), 'utf8');

    expect(superAdminSrc).toContain("lazy(() => import('./VideoQcReviewPanel'))");
    expect(superAdminSrc).toContain("lazy(() => import('./CorporateApplicationReviewPanel'))");
    expect(corpDashSrc).not.toContain('callGetCorporatePortalData');
    expect(corpDashSrc).not.toContain('callSubmitCorporateProjectBrief');
    expect(htaccess).toContain('RewriteRule ^ index.html [L]');
    expect(htaccess).toContain('camera=(self), microphone=(self)');

    // Direct SigV4 helper sanity
    const directSigned = await generateB2PresignedUrl({
      method: 'GET',
      endpoint: TEST_ENV.B2_S3_ENDPOINT,
      region: TEST_ENV.B2_REGION,
      bucket: TEST_ENV.B2_BUCKET_NAME,
      keyId: TEST_ENV.B2_KEY_ID,
      applicationKey: TEST_ENV.B2_APPLICATION_KEY,
      objectKey: buildSafeB2ObjectKey({
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        projectId: 'p1',
        taskId: 't1',
        candidateUid: 'c1',
        submissionFileId: 't1_c1',
        contentType: 'video/webm',
      }),
      expiresInSeconds: 300,
    });
    expect(directSigned.url).toContain('X-Amz-Signature=');
  });

  it('Phase 4.5 Audit: blocks expired/completed upload session replay, unverified emails, paused projects, cross-user session hijack & stale Vercel b2-presign', async () => {
    const firestore = makeSeededStore({
      dataset_projects: {
        'proj-fz-1': { name: 'Active', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'ACTIVE' },
        'proj-paused': { name: 'Paused', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'PAUSED' },
      },
      dataset_tasks: {
        'task-1': { projectId: 'proj-fz-1', ownershipType: 'FUTUREZAR_OWNED_DATASET', title: 'Clip', status: 'ACTIVE' },
        'task-paused': { projectId: 'proj-paused', ownershipType: 'FUTUREZAR_OWNED_DATASET', title: 'Paused Clip', status: 'ACTIVE' },
      },
      dataset_task_assignments: {
        'task-1_cand-a': {
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          candidateUid: 'cand-a',
          status: 'In Progress',
        },
        'task-paused_cand-a': {
          projectId: 'proj-paused',
          taskId: 'task-paused',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          candidateUid: 'cand-a',
          status: 'Assigned',
        },
      },
      dataset_upload_sessions: {
        'upl-expired': {
          uploadSessionId: 'upl-expired',
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          candidateUid: 'cand-a',
          bucket: 'futurezar-private-datasets',
          objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/task-1_cand-a.mp4',
          expectedContentType: 'video/mp4',
          status: 'PENDING',
          expiresAtIso: '2026-12-24T15:00:00.000Z',
        },
        'upl-done': {
          uploadSessionId: 'upl-done',
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          candidateUid: 'cand-a',
          bucket: 'futurezar-private-datasets',
          objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/task-1_cand-a.mp4',
          expectedContentType: 'video/mp4',
          status: 'COMPLETED',
          expiresAtIso: '2026-12-24T17:00:00.000Z',
        },
      },
    });

    const auditTokens = {
      ...TOKENS,
      'tok-unverified': { uid: 'cand-a', email: 'aarav@futurezar-test.in', emailVerified: false, role: 'candidate' },
    };

    const deps = {
      firestore,
      verifyToken: mockVerifier(auditTokens),
      verifyB2ObjectExists: vi.fn(async () => ({
        exists: true,
        status: 200,
        sizeBytes: 2048,
        contentType: 'video/mp4',
        etag: 'e1',
      })),
      now: new Date('2026-12-24T16:00:00.000Z'),
    };

    // 1. Unverified email blocked (403 EMAIL_NOT_VERIFIED)
    const unv = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-unverified',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 2048,
          durationSec: 45,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(unv.status).toBe(403);
    expect((await unv.json()).status).toBe('EMAIL_NOT_VERIFIED');

    // 2. Paused parent project blocked (409 PROJECT_NOT_ACTIVE)
    const paused = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-paused_cand-a',
          projectId: 'proj-paused',
          taskId: 'task-paused',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 2048,
          durationSec: 45,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(paused.status).toBe(409);
    expect((await paused.json()).status).toBe('PROJECT_NOT_ACTIVE');

    // 3. Expired upload session replay blocked (410 UPLOAD_SESSION_EXPIRED)
    const expResp = await handleWorkerRequest(
      makeReq('/api/b2-complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { uploadSessionId: 'upl-expired', assignmentId: 'task-1_cand-a' },
      }),
      TEST_ENV,
      deps
    );
    expect(expResp.status).toBe(410);
    expect((await expResp.json()).status).toBe('UPLOAD_SESSION_EXPIRED');

    // 4. Completed upload session replay blocked (409 DUPLICATE_COMPLETION)
    const doneResp = await handleWorkerRequest(
      makeReq('/api/b2-complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { uploadSessionId: 'upl-done', assignmentId: 'task-1_cand-a' },
      }),
      TEST_ENV,
      deps
    );
    expect(doneResp.status).toBe(409);
    expect((await doneResp.json()).status).toBe('DUPLICATE_COMPLETION');

    // 5. Cross-user upload session hijack blocked (403 FORBIDDEN_UPLOAD_SESSION)
    const hijackResp = await handleWorkerRequest(
      makeReq('/api/b2-complete', {
        method: 'POST',
        token: 'tok-cand-b',
        body: { uploadSessionId: 'upl-expired', assignmentId: 'task-1_cand-a' },
      }),
      TEST_ENV,
      deps
    );
    expect(hijackResp.status).toBe(403);
    expect((await hijackResp.json()).status).toBe('FORBIDDEN_UPLOAD_SESSION');

    // 6. Stale Vercel api/b2-presign.js removed and wrangler.toml entry matches real Worker file
    expect(fs.existsSync(path.resolve(process.cwd(), 'api/b2-presign.js'))).toBe(false);
    const wranglerToml = fs.readFileSync(
      path.resolve(process.cwd(), 'workers/futurezar-api/wrangler.toml'),
      'utf8'
    );
    const mainMatch = wranglerToml.match(/main\s*=\s*"([^"]+)"/);
    expect(mainMatch).toBeTruthy();
    expect(fs.existsSync(path.resolve(process.cwd(), 'workers/futurezar-api', mainMatch[1]))).toBe(true);
  });
});
