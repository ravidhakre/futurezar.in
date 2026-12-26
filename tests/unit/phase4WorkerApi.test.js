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
  calculateB2MultipartPlan,
  generateB2MultipartPartPresignedUrl,
  generateB2PresignedUrl,
  verifyB2ObjectExists,
} from '../../workers/futurezar-api/src/b2Signer.js';
import {
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  validateVideoUploadConfigInput,
} from '../../src/services/datasetProjectsService';
import { validateRecordedVideo } from '../../src/services/videoRecordingEngine';
import {
  computeQcSummaryMetrics,
  filterQcSubmissions,
} from '../../src/services/videoQcService';
import {
  clearMultipartSessionState,
  createBackblazeB2StorageAdapter,
  loadMultipartSessionState,
  saveMultipartSessionState,
} from '../../src/services/videoStorageAdapter';
import { createFirestoreRestClient } from '../../workers/futurezar-api/src/firestoreRest.js';

const TEST_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,http://localhost:5173',
  PRESIGN_PUT_TTL_SECONDS: '900',
  PRESIGN_GET_TTL_SECONDS: '300',
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES: String(10 * 1024 * 1024 * 1024),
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

    const confResp = await handleWorkerRequest(makeReq('/api/health'), TEST_ENV, {
      firestore: makeSeededStore(),
    });
    const confJson = await confResp.json();
    expect(confResp.status).toBe(200);
    expect(confJson.configured).toBe(true);
    expect(confJson.b2Configured).toBe(true);
    expect(confJson.firebaseConfigured).toBe(true);
    expect(confJson.uploadPolicyLoaded).toBe(true);
    expect(confJson.maxFileSizeBytes).toBe(10 * 1024 * 1024 * 1024);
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

    // File size over 10 GB default -> 400 FILE_TOO_LARGE (while 10 GB exact & 1.5 GB are allowed)
    const over10GbResp = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { ...validBody, fileSizeBytes: 10 * 1024 * 1024 * 1024 + 1 },
      }),
      TEST_ENV,
      deps
    );
    expect(over10GbResp.status).toBe(400);
    expect((await over10GbResp.json()).status).toBe('FILE_TOO_LARGE');

    expect(
      (
        await handleWorkerRequest(
          makeReq('/api/b2-presign', {
            method: 'POST',
            token: 'tok-cand-a',
            body: { ...validBody, fileSizeBytes: 10 * 1024 * 1024 * 1024 },
          }),
          TEST_ENV,
          deps
        )
      ).status
    ).toBe(200);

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
          assignedQcUid: 'qc-staff-1',
          qcAssignmentStatus: 'ASSIGNED',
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

  it('supports Backblaze B2 S3 Multipart Upload up to 10 GB+ (init, sign-part, complete, abort, per-part retry, auth isolation, and > limit rejection)', async () => {
    const TEN_GB = 10 * 1024 * 1024 * 1024;
    const TEN_TB = 10 * 1024 * 1024 * 1024 * 1024;
    const plan10Gb = calculateB2MultipartPlan(TEN_GB);
    expect(plan10Gb.partSizeBytes).toBe(10 * 1024 * 1024);
    expect(plan10Gb.totalParts).toBe(1024);
    const plan10Tb = calculateB2MultipartPlan(TEN_TB);
    expect(plan10Tb.totalParts).toBeLessThanOrEqual(10000);
    expect(plan10Tb.partSizeBytes).toBeGreaterThanOrEqual(5 * 1024 * 1024);

    // Real Web Crypto SigV4 part presigned URL sanity check
    const signedPart = await generateB2MultipartPartPresignedUrl({
      endpoint: TEST_ENV.B2_S3_ENDPOINT,
      region: TEST_ENV.B2_REGION,
      bucket: TEST_ENV.B2_BUCKET_NAME,
      keyId: TEST_ENV.B2_KEY_ID,
      applicationKey: TEST_ENV.B2_APPLICATION_KEY,
      objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/clip.mp4',
      uploadId: '4_z12345_upload_id',
      partNumber: 2,
      expiresInSeconds: 900,
      now: new Date('2026-12-26T12:00:00.000Z'),
    });
    expect(signedPart.partNumber).toBe(2);
    expect(signedPart.url).toContain('partNumber=2');
    expect(signedPart.url).toContain('uploadId=4_z12345_upload_id');
    expect(signedPart.url).toContain('X-Amz-Signature=');

    const firestore = makeSeededStore();
    await firestore.setDoc('dataset_tasks', 'task-1', {
      projectId: 'proj-fz-1',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      title: 'Kitchen Prep Clip',
      status: 'ACTIVE',
      requiredDurationMinutes: 5,
      requiredDurationSeconds: 300,
    });

    const b2InitSpy = vi.fn(async () => ({ uploadId: 'b2-mpu-id-999' }));
    const b2CompleteSpy = vi.fn(async () => ({ ok: true, etag: 'etag-multipart-final-3' }));
    const b2AbortSpy = vi.fn(async () => ({ ok: true, aborted: true, status: 204 }));
    const fileSize25Mb = 25 * 1024 * 1024;
    const b2HeadSpy = vi.fn(async () => ({
      exists: true,
      status: 200,
      sizeBytes: fileSize25Mb,
      contentType: 'video/mp4',
      etag: 'etag-multipart-final-3',
    }));

    const deps = {
      firestore,
      verifyToken: mockVerifier(TOKENS),
      initiateB2MultipartUpload: b2InitSpy,
      completeB2MultipartUpload: b2CompleteSpy,
      abortB2MultipartUpload: b2AbortSpy,
      verifyB2ObjectExists: b2HeadSpy,
      now: new Date('2026-12-26T12:00:00.000Z'),
    };

    // 1. > 10 GB rejected consistently with FILE_TOO_LARGE
    const overLimit = await handleWorkerRequest(
      makeReq('/api/b2-multipart/init', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: TEN_GB + 1,
          durationSec: 305,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(overLimit.status).toBe(400);
    expect((await overLimit.json()).status).toBe('FILE_TOO_LARGE');

    // 2. Short duration (< 300s) STILL rejected even on multipart upload
    const shortDur = await handleWorkerRequest(
      makeReq('/api/b2-multipart/init', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: fileSize25Mb,
          durationSec: 120,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(shortDur.status).toBe(400);
    expect((await shortDur.json()).status).toBe('DURATION_TOO_SHORT');

    // 3. Valid 25 MB multipart init (3 parts of 10 MB)
    const initResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/init', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: fileSize25Mb,
          durationSec: 305,
        },
      }),
      TEST_ENV,
      deps
    );
    const initJson = await initResp.json();
    expect(initResp.status).toBe(200);
    expect(initJson.uploadMode).toBe('MULTIPART');
    expect(initJson.totalParts).toBe(3);
    expect(initJson.partSizeBytes).toBe(10 * 1024 * 1024);
    expect(b2InitSpy).toHaveBeenCalledTimes(1);

    // 4. Another candidate CANNOT sign parts or abort cand-a's multipart session
    const hijackSign = await handleWorkerRequest(
      makeReq('/api/b2-multipart/sign-part', {
        method: 'POST',
        token: 'tok-cand-b',
        body: { uploadSessionId: initJson.uploadSessionId, partNumbers: [1, 2, 3] },
      }),
      TEST_ENV,
      deps
    );
    expect(hijackSign.status).toBe(403);

    const hijackAbort = await handleWorkerRequest(
      makeReq('/api/b2-multipart/abort', {
        method: 'POST',
        token: 'tok-cand-b',
        body: { uploadSessionId: initJson.uploadSessionId },
      }),
      TEST_ENV,
      deps
    );
    expect(hijackAbort.status).toBe(403);

    // 5. Sign parts 1..3 cleanly; out-of-range part #4 rejected
    const badPartSign = await handleWorkerRequest(
      makeReq('/api/b2-multipart/sign-part', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { uploadSessionId: initJson.uploadSessionId, partNumbers: [4] },
      }),
      TEST_ENV,
      deps
    );
    expect(badPartSign.status).toBe(400);

    const signResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/sign-part', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { uploadSessionId: initJson.uploadSessionId, partNumbers: [1, 2, 3] },
      }),
      TEST_ENV,
      deps
    );
    const signJson = await signResp.json();
    expect(signResp.status).toBe(200);
    expect(signJson.parts).toHaveLength(3);
    expect(signJson.parts[0].uploadUrl).toContain('partNumber=1');

    // 6. Incomplete parts rejected (2 of 3)
    const incompleteResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: initJson.uploadSessionId,
          assignmentId: 'task-1_cand-a',
          objectKey: initJson.objectKey,
          parts: [
            { partNumber: 1, etag: 'etag-1' },
            { partNumber: 2, etag: 'etag-2' },
          ],
          durationSec: 305,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(incompleteResp.status).toBe(400);
    expect((await incompleteResp.json()).status).toBe('INCOMPLETE_MULTIPART_PARTS');

    // 7. Complete with all 3 parts -> B2 complete + B2 HEAD + atomic Firestore commit
    const completeResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: initJson.uploadSessionId,
          assignmentId: 'task-1_cand-a',
          objectKey: initJson.objectKey,
          parts: [
            { partNumber: 3, etag: '"etag-3"' },
            { partNumber: 1, etag: '"etag-1"' },
            { partNumber: 2, etag: '"etag-2"' },
          ],
          durationSec: 305,
          candidateNotes: 'Uploaded via multipart.',
        },
      }),
      TEST_ENV,
      deps
    );
    const completeJson = await completeResp.json();
    expect(completeResp.status).toBe(200);
    expect(completeJson.submitted).toBe(true);
    expect(completeJson.uploadMode).toBe('MULTIPART');
    expect(b2CompleteSpy).toHaveBeenCalledTimes(1);
    expect(b2HeadSpy).toHaveBeenCalledTimes(1);
    expect((await firestore.getDoc('dataset_task_assignments', 'task-1_cand-a')).status).toBe('Submitted');
    expect((await firestore.getDoc('dataset_video_submissions', 'task-1_cand-a')).uploadMode).toBe('MULTIPART');

    // 8. Duplicate completion blocked (409) & aborting completed upload blocked (409)
    const dupComplete = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: initJson.uploadSessionId,
          assignmentId: 'task-1_cand-a',
          objectKey: initJson.objectKey,
          parts: [
            { partNumber: 1, etag: 'etag-1' },
            { partNumber: 2, etag: 'etag-2' },
            { partNumber: 3, etag: 'etag-3' },
          ],
          durationSec: 305,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(dupComplete.status).toBe(409);

    const abortCompleted = await handleWorkerRequest(
      makeReq('/api/b2-multipart/abort', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { uploadSessionId: initJson.uploadSessionId },
      }),
      TEST_ENV,
      deps
    );
    expect(abortCompleted.status).toBe(409);

    // 9. Abort flow on a fresh pending multipart session succeeds and prevents subsequent completion
    await firestore.setDoc('dataset_task_assignments', 'task-abort_cand-a', {
      projectId: 'proj-fz-1',
      taskId: 'task-abort',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      candidateUid: 'cand-a',
      status: 'In Progress',
    });
    await firestore.setDoc('dataset_tasks', 'task-abort', {
      projectId: 'proj-fz-1',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      title: 'Abortable Task',
      status: 'ACTIVE',
    });
    const initAbortJson = await (
      await handleWorkerRequest(
        makeReq('/api/b2-multipart/init', {
          method: 'POST',
          token: 'tok-cand-a',
          body: {
            assignmentId: 'task-abort_cand-a',
            projectId: 'proj-fz-1',
            taskId: 'task-abort',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            contentType: 'video/mp4',
            fileSizeBytes: fileSize25Mb,
            durationSec: 60,
          },
        }),
        TEST_ENV,
        deps
      )
    ).json();

    const abortResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/abort', {
        method: 'POST',
        token: 'tok-cand-a',
        body: { uploadSessionId: initAbortJson.uploadSessionId },
      }),
      TEST_ENV,
      deps
    );
    expect(abortResp.status).toBe(200);
    expect(b2AbortSpy).toHaveBeenCalledTimes(1);

    const completeAfterAbort = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: initAbortJson.uploadSessionId,
          assignmentId: 'task-abort_cand-a',
          objectKey: initAbortJson.objectKey,
          parts: [
            { partNumber: 1, etag: 'e1' },
            { partNumber: 2, etag: 'e2' },
            { partNumber: 3, etag: 'e3' },
          ],
          durationSec: 60,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(completeAfterAbort.status).toBe(409);
    expect((await completeAfterAbort.json()).status).toBe('UPLOAD_SESSION_ABORTED');

    // 10. Frontend storage adapter multipart retry: retries ONLY failed part #2 without re-uploading part #1
    const partUploadAttempts = { 1: 0, 2: 0, 3: 0 };
    const fetchMultipartMock = vi.fn(async (url, init) => {
      const u = String(url);
      if (u.endsWith('/api/b2-multipart/init')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            ok: true,
            uploadSessionId: 'mpu_fe_1',
            submissionId: 'task-1_cand-a',
            bucket: 'futurezar-private-datasets',
            objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/fe.mp4',
            contentType: 'video/mp4',
            partSizeBytes: 1024,
            totalParts: 3,
            expiresAtIso: new Date(Date.now() + 3600_000).toISOString(),
          }),
        };
      }
      if (u.endsWith('/api/b2-multipart/sign-part')) {
        const parsed = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            ok: true,
            uploadSessionId: parsed.uploadSessionId,
            parts: parsed.partNumbers.map((pn) => ({
              partNumber: pn,
              uploadUrl: `https://b2.mock/part?partNumber=${pn}`,
              expiresInSeconds: 900,
            })),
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
          uploadMode: 'MULTIPART',
          submissionId: 'task-1_cand-a',
          qcStatus: 'PENDING_QC',
        }),
      };
    });

    const adapter = createBackblazeB2StorageAdapter({
      apiBaseUrl: 'https://api.futurezar.ai',
      fetchImpl: fetchMultipartMock,
      multipartThresholdBytes: 500, // Force multipart for tiny 2500-byte test blob
      multipartConcurrency: 1,
      partMaxRetries: 2,
      retryBaseDelayMs: 0,
      directUploadImpl: async ({ uploadUrl, blob, onProgress }) => {
        const pn = Number(new URL(uploadUrl).searchParams.get('partNumber'));
        partUploadAttempts[pn] += 1;
        if (pn === 2 && partUploadAttempts[pn] === 1) {
          throw Object.assign(new Error('Transient mobile drop on part 2'), { code: 'NETWORK_ERROR' });
        }
        onProgress?.({ loadedBytes: blob.size, totalBytes: blob.size, percent: 100 });
        return { status: 200, etag: `etag-part-${pn}` };
      },
    });

    const progressLog = [];
    const feRes = await adapter.uploadVideo({
      blob: new Blob([new Uint8Array(2500)], { type: 'video/mp4' }),
      metadata: {
        assignmentId: 'task-1_cand-a',
        projectId: 'proj-fz-1',
        taskId: 'task-1',
        candidateUid: 'cand-a',
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        mimeType: 'video/mp4',
        durationSec: 305,
      },
      idToken: 'tok-cand-a',
      onProgress: (p) => progressLog.push(p),
    });

    expect(feRes.ok).toBe(true);
    expect(feRes.uploadMode).toBe('MULTIPART');
    // Part 1 uploaded ONCE, Part 2 failed once and retried ONCE (total 2), Part 3 uploaded ONCE!
    expect(partUploadAttempts).toEqual({ 1: 1, 2: 2, 3: 1 });
    expect(progressLog.some((p) => p.retryingPartNumber === 2)).toBe(true);
    expect(progressLog[progressLog.length - 1].percent).toBe(100);
  });

  it('Audit Fixes 1, 2 & 5: refreshes Firebase ID tokens during long uploads, proactively re-signs expiring cached part URLs, aborts replaced sessions, marks expired/aborted non-recoverable, and preserves single PUT compatibility', async () => {
    // Provide an in-memory sessionStorage shim for Node Vitest environment
    const memStorage = new Map();
    const prevWindow = globalThis.window;
    globalThis.window = {
      ...(prevWindow || {}),
      sessionStorage: {
        getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
        setItem: (k, v) => memStorage.set(k, String(v)),
        removeItem: (k) => memStorage.delete(k),
      },
    };

    try {
      let virtualNowMs = Date.parse('2026-12-26T12:00:00.000Z');
      let tokenCounter = 0;
      const seenAuthHeaders = [];
      const signedBatchCalls = [];
      const abortCalls = [];
      const putUrlsUsed = [];
      const uploadedPartsCount = { 1: 0, 2: 0 };

      // Pre-populate an older saved incomplete session (different size) to verify Fix 5 best-effort abort!
      saveMultipartSessionState('task-1_cand-a', {
        uploadSessionId: 'mpu_old_incomplete',
        assignmentId: 'task-1_cand-a',
        objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/old.mp4',
        bucket: 'futurezar-private-datasets',
        fileSizeBytes: 9999,
        contentType: 'video/mp4',
        partSizeBytes: 1024,
        totalParts: 10,
        completedParts: [{ partNumber: 1, etag: 'old-etag-1' }],
        expiresAtIso: new Date(virtualNowMs + 3600_000).toISOString(),
      });

      const fetchMock = vi.fn(async (url, init = {}) => {
        const u = String(url);
        seenAuthHeaders.push({ url: u, auth: init?.headers?.Authorization || '' });

        if (u.endsWith('/api/b2-multipart/abort')) {
          const body = JSON.parse(init.body);
          abortCalls.push(body.uploadSessionId);
          // Even if abort fails with 500, it MUST NOT block the new upload!
          return {
            ok: false,
            status: 500,
            headers: { get: () => 'application/json' },
            json: async () => ({ ok: false, status: 'B2_MULTIPART_ABORT_FAILED' }),
          };
        }
        if (u.endsWith('/api/b2-multipart/init')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({
              ok: true,
              uploadSessionId: 'mpu_new_2',
              submissionId: 'task-1_cand-a',
              bucket: 'futurezar-private-datasets',
              objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/new.mp4',
              contentType: 'video/mp4',
              partSizeBytes: 1024,
              totalParts: 2,
              expiresAtIso: new Date(virtualNowMs + 4 * 3600_000).toISOString(),
            }),
          };
        }
        if (u.endsWith('/api/b2-multipart/sign-part')) {
          const body = JSON.parse(init.body);
          signedBatchCalls.push([...body.partNumbers]);
          const gen = signedBatchCalls.length;
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({
              ok: true,
              uploadSessionId: body.uploadSessionId,
              parts: body.partNumbers.map((pn) => ({
                partNumber: pn,
                uploadUrl: `https://b2.mock/part?partNumber=${pn}&gen=${gen}`,
                expiresInSeconds: 900,
                expiresAtIso: new Date(virtualNowMs + 900_000).toISOString(),
              })),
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
            uploadMode: 'MULTIPART',
            submissionId: 'task-1_cand-a',
            qcStatus: 'PENDING_QC',
          }),
        };
      });

      const adapter = createBackblazeB2StorageAdapter({
        apiBaseUrl: 'https://api.futurezar.ai',
        fetchImpl: fetchMock,
        multipartThresholdBytes: 500,
        multipartConcurrency: 1,
        partMaxRetries: 1,
        retryBaseDelayMs: 0,
        nowMs: () => virtualNowMs,
        directUploadImpl: async ({ uploadUrl, blob }) => {
          const parsed = new URL(uploadUrl);
          const pn = Number(parsed.searchParams.get('partNumber'));
          putUrlsUsed.push(uploadUrl);
          uploadedPartsCount[pn] += 1;
          // Simulate a slow 14m30s upload for Part 1 -> Part 2's pre-fetched URL now has only 30s left (< 60s buffer!)
          if (pn === 1) {
            virtualNowMs += 870_000;
          }
          return { status: 200, etag: `etag-fresh-${pn}` };
        },
      });

      const res = await adapter.uploadVideo({
        blob: new Blob([new Uint8Array(1800)], { type: 'video/mp4' }),
        metadata: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          candidateUid: 'cand-a',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          mimeType: 'video/mp4',
          durationSec: 305,
        },
        getIdToken: async () => `fresh-token-${++tokenCounter}`,
      });

      expect(res.ok).toBe(true);
      // Fix 5: Old incomplete saved session was aborted best-effort, and abort 500 did NOT block the new upload
      expect(abortCalls).toEqual(['mpu_old_incomplete']);
      // Fix 2: Part 2's cached URL (gen=1) was within 60s of expiry -> proactively re-signed BEFORE PUT (gen=2), Part 1 NOT re-uploaded!
      expect(signedBatchCalls).toEqual([[1, 2], [2]]);
      expect(putUrlsUsed).toEqual([
        'https://b2.mock/part?partNumber=1&gen=1',
        'https://b2.mock/part?partNumber=2&gen=2',
      ]);
      expect(uploadedPartsCount).toEqual({ 1: 1, 2: 1 });
      // Fix 1: Fresh Firebase ID tokens were fetched for init, each sign-part call, and complete (all distinct!)
      const signAndCompleteAuths = seenAuthHeaders
        .filter((x) => x.url.includes('/sign-part') || x.url.includes('/complete'))
        .map((x) => x.auth);
      expect(new Set(signAndCompleteAuths).size).toBe(signAndCompleteAuths.length);
      expect(signAndCompleteAuths.length).toBe(3);

      // Fix 1b: Token refresh failure returns clean TOKEN_REFRESH_FAILED without leaking secrets
      const failTokRes = await adapter.uploadVideo({
        blob: new Blob([new Uint8Array(1800)], { type: 'video/mp4' }),
        metadata: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          candidateUid: 'cand-a',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          mimeType: 'video/mp4',
          durationSec: 305,
        },
        getIdToken: async () => {
          throw new Error('auth/network-request-failed');
        },
      });
      expect(failTokRes.ok).toBe(false);
      expect(failTokRes.status).toBe('TOKEN_REFRESH_FAILED');

      // Fix 5b: Expired / aborted session on completion clears sessionStorage & returns recoverable: false
      const expiredCompleteAdapter = createBackblazeB2StorageAdapter({
        apiBaseUrl: 'https://api.futurezar.ai',
        multipartThresholdBytes: 500,
        retryBaseDelayMs: 0,
        nowMs: () => virtualNowMs,
        fetchImpl: async (url) => {
          const u = String(url);
          if (u.endsWith('/init')) {
            return {
              ok: true,
              status: 200,
              headers: { get: () => 'application/json' },
              json: async () => ({
                ok: true,
                uploadSessionId: 'mpu_exp_1',
                bucket: 'b',
                objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/p/t/c/f.mp4',
                contentType: 'video/mp4',
                partSizeBytes: 1024,
                totalParts: 1,
                expiresAtIso: new Date(virtualNowMs + 3600_000).toISOString(),
              }),
            };
          }
          if (u.endsWith('/sign-part')) {
            return {
              ok: true,
              status: 200,
              headers: { get: () => 'application/json' },
              json: async () => ({
                ok: true,
                uploadSessionId: 'mpu_exp_1',
                parts: [{ partNumber: 1, uploadUrl: 'https://b2.mock/p1', expiresInSeconds: 900 }],
              }),
            };
          }
          return {
            ok: false,
            status: 410,
            headers: { get: () => 'application/json' },
            json: async () => ({ ok: false, status: 'UPLOAD_SESSION_EXPIRED', message: 'Expired' }),
          };
        },
        directUploadImpl: async () => ({ status: 200, etag: 'e1' }),
      });

      const expCompleteRes = await expiredCompleteAdapter.uploadVideo({
        blob: new Blob([new Uint8Array(900)], { type: 'video/mp4' }),
        metadata: {
          assignmentId: 'task-exp_cand-a',
          projectId: 'p',
          taskId: 't',
          candidateUid: 'cand-a',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          mimeType: 'video/mp4',
          durationSec: 60,
        },
        idToken: 'tok',
      });
      expect(expCompleteRes.ok).toBe(false);
      expect(expCompleteRes.status).toBe('UPLOAD_SESSION_EXPIRED');
      expect(expCompleteRes.recoverable).toBe(false);
      expect(loadMultipartSessionState('task-exp_cand-a')).toBeNull();

      // Fix 8: Existing small-file single PUT compatibility (<= 5 MB threshold) with fresh getIdToken
      const singleEndpointsHit = [];
      let singleTokCount = 0;
      const singleAdapter = createBackblazeB2StorageAdapter({
        apiBaseUrl: 'https://api.futurezar.ai',
        multipartThresholdBytes: 5 * 1024 * 1024,
        fetchImpl: async (url) => {
          const u = String(url);
          singleEndpointsHit.push(u);
          if (u.endsWith('/api/b2-presign')) {
            return {
              ok: true,
              status: 200,
              headers: { get: () => 'application/json' },
              json: async () => ({
                ok: true,
                uploadSessionId: 'upl_small_1',
                submissionId: 'task-small_cand-a',
                bucket: 'b',
                objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/p/t/c/small.mp4',
                contentType: 'video/mp4',
                uploadUrl: 'https://b2.mock/small-put',
              }),
            };
          }
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({ ok: true, verified: true, submitted: true, submissionId: 'task-small_cand-a' }),
          };
        },
        directUploadImpl: async () => ({ status: 200, etag: 'etag-small' }),
      });
      const singleRes = await singleAdapter.uploadVideo({
        blob: new Blob([new Uint8Array(2048)], { type: 'video/mp4' }),
        metadata: {
          assignmentId: 'task-small_cand-a',
          projectId: 'p',
          taskId: 't',
          candidateUid: 'cand-a',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          mimeType: 'video/mp4',
          durationSec: 60,
        },
        getIdToken: async () => `single-tok-${++singleTokCount}`,
      });
      expect(singleRes.ok).toBe(true);
      expect(singleEndpointsHit).toEqual([
        'https://api.futurezar.ai/api/b2-presign',
        'https://api.futurezar.ai/api/b2-complete',
      ]);
      expect(singleTokCount).toBe(2);
      clearMultipartSessionState('task-1_cand-a');
    } finally {
      globalThis.window = prevWindow;
    }
  });

  it('Audit Fixes 3 & 4: enforces Firestore CAS concurrency (concurrent completion, first-submit create conflict, revision updateTime conflict) and strict multipart MIME equality', async () => {
    // Build a CAS-enforcing Firestore mock mirroring real Firestore REST `_updateTime`, `exists: false`, and `updateTime` preconditions
    function createCasFirestore(initialCollections = {}) {
      let versionSeq = 1;
      const nextTs = () => `2026-12-26T12:00:${String(versionSeq++).padStart(2, '0')}.000000Z`;
      const store = new Map();
      for (const [colName, docs] of Object.entries(initialCollections)) {
        const colMap = new Map();
        for (const [docId, data] of Object.entries(docs)) {
          colMap.set(docId, { ...structuredClone(data), _updateTime: nextTs() });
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
          store.get(colName).set(docId, { ...structuredClone(data), _updateTime: nextTs() });
          return true;
        },
        async commitWrites(operations) {
          // Validate ALL preconditions atomically before mutating any document
          for (const op of operations) {
            const col = store.get(op.collection);
            const current = col?.get(op.docId);
            if (op.updateTime) {
              if (!current || current._updateTime !== op.updateTime) {
                throw Object.assign(new Error('FAILED_PRECONDITION: updateTime mismatch'), {
                  code: 'FIRESTORE_PRECONDITION_CONFLICT',
                  httpStatus: 409,
                });
              }
            } else if (op.type === 'create') {
              if (current) {
                throw Object.assign(new Error('ALREADY_EXISTS: document already exists'), {
                  code: 'FIRESTORE_PRECONDITION_CONFLICT',
                  httpStatus: 409,
                });
              }
            } else if (op.type === 'patch') {
              if (!current) {
                throw Object.assign(new Error('NOT_FOUND: patch target missing'), {
                  code: 'FIRESTORE_PRECONDITION_CONFLICT',
                  httpStatus: 409,
                });
              }
            }
          }

          for (const op of operations) {
            if (!store.has(op.collection)) store.set(op.collection, new Map());
            const col = store.get(op.collection);
            const ts = nextTs();
            if (op.type === 'patch') {
              col.set(op.docId, { ...(col.get(op.docId) || {}), ...structuredClone(op.data), _updateTime: ts });
            } else {
              col.set(op.docId, { ...structuredClone(op.data), _updateTime: ts });
            }
          }
          return true;
        },
      };
    }

    const size20Mb = 20 * 1024 * 1024;
    const baseStore = () =>
      createCasFirestore({
        dataset_projects: {
          'proj-fz-1': { name: 'Kitchen', ownershipType: 'FUTUREZAR_OWNED_DATASET', status: 'ACTIVE' },
        },
        dataset_tasks: {
          'task-1': {
            projectId: 'proj-fz-1',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            title: 'Clip',
            status: 'ACTIVE',
            requiredDurationSeconds: 60,
          },
        },
        dataset_task_assignments: {
          'task-1_cand-a': {
            projectId: 'proj-fz-1',
            projectName: 'Kitchen',
            taskId: 'task-1',
            taskTitle: 'Clip',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            candidateUid: 'cand-a',
            status: 'In Progress',
          },
        },
        dataset_upload_sessions: {
          'mpu-race-1': {
            uploadSessionId: 'mpu-race-1',
            uploadMode: 'MULTIPART',
            b2UploadId: 'b2-up-1',
            assignmentId: 'task-1_cand-a',
            projectId: 'proj-fz-1',
            taskId: 'task-1',
            ownershipType: 'FUTUREZAR_OWNED_DATASET',
            candidateUid: 'cand-a',
            bucket: 'futurezar-private-datasets',
            objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/task-1_cand-a_rev1_a1.mp4',
            expectedContentType: 'video/mp4',
            expectedFileSizeBytes: size20Mb,
            partSizeBytes: 10 * 1024 * 1024,
            totalParts: 2,
            durationSec: 65,
            revisionNumber: 1,
            status: 'PENDING',
            expiresAtIso: '2026-12-26T16:00:00.000Z',
          },
        },
      });

    // 1. Fix 4: Multipart MIME mismatch rejected (video/webm when session expected video/mp4)
    const mimeFs = baseStore();
    const mimeMismatch = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          uploadSessionId: 'mpu-race-1',
          assignmentId: 'task-1_cand-a',
          parts: [
            { partNumber: 1, etag: 'e1' },
            { partNumber: 2, etag: 'e2' },
          ],
          durationSec: 65,
        },
      }),
      TEST_ENV,
      {
        firestore: mimeFs,
        verifyToken: mockVerifier(TOKENS),
        completeB2MultipartUpload: async () => ({ ok: true, etag: 'final' }),
        verifyB2ObjectExists: async () => ({
          exists: true,
          status: 200,
          sizeBytes: size20Mb,
          contentType: 'video/webm; codecs=vp9',
          etag: 'final',
        }),
        now: new Date('2026-12-26T12:30:00.000Z'),
      }
    );
    expect(mimeMismatch.status).toBe(400);
    expect((await mimeMismatch.json()).status).toBe('B2_CONTENT_TYPE_MISMATCH');

    // 2. Fix 4b: Case & codec parameter normalization on matching MIME (VIDEO/MP4; codecs="avc1") succeeds,
    //    AND Fix 3a: Concurrent completion race -> EXACTLY ONE 200 and ONE 409, ONLY ONE QC history record!
    const raceFs = baseStore();
    const raceDeps = {
      firestore: raceFs,
      verifyToken: mockVerifier(TOKENS),
      completeB2MultipartUpload: async () => {
        // Yield microtask so both concurrent handlers read PENDING session before either commits!
        await new Promise((r) => setTimeout(r, 15));
        return { ok: true, etag: 'final-etag' };
      },
      verifyB2ObjectExists: async () => ({
        exists: true,
        status: 200,
        sizeBytes: size20Mb,
        contentType: 'VIDEO/MP4; codecs="avc1.42E01E"',
        etag: 'final-etag',
      }),
      now: new Date('2026-12-26T12:30:00.000Z'),
    };

    const completeBody = {
      uploadSessionId: 'mpu-race-1',
      assignmentId: 'task-1_cand-a',
      parts: [
        { partNumber: 1, etag: 'e1' },
        { partNumber: 2, etag: 'e2' },
      ],
      durationSec: 65,
    };
    const [r1, r2] = await Promise.all([
      handleWorkerRequest(makeReq('/api/b2-multipart/complete', { method: 'POST', token: 'tok-cand-a', body: completeBody }), TEST_ENV, raceDeps),
      handleWorkerRequest(makeReq('/api/b2-multipart/complete', { method: 'POST', token: 'tok-cand-a', body: completeBody }), TEST_ENV, raceDeps),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflictJson = r1.status === 409 ? await r1.json() : await r2.json();
    expect(conflictJson.status).toBe('CONCURRENT_COMPLETION_CONFLICT');
    expect(raceFs.store.get('dataset_qc_history').size).toBe(1);

    // 3. Fix 3b: First-submission create conflict (`exists: false`) when another submission lands mid-flight
    const createConflictFs = baseStore();
    const createConflictResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', { method: 'POST', token: 'tok-cand-a', body: completeBody }),
      TEST_ENV,
      {
        firestore: createConflictFs,
        verifyToken: mockVerifier(TOKENS),
        completeB2MultipartUpload: async () => {
          // Simulate another session inserting dataset_video_submissions/{id} right before commit!
          await createConflictFs.setDoc('dataset_video_submissions', 'task-1_cand-a', {
            assignmentId: 'task-1_cand-a',
            qcStatus: 'PENDING_QC',
            storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/other.mp4',
          });
          return { ok: true, etag: 'late' };
        },
        verifyB2ObjectExists: async () => ({
          exists: true,
          status: 200,
          sizeBytes: size20Mb,
          contentType: 'video/mp4',
          etag: 'late',
        }),
        now: new Date('2026-12-26T12:30:00.000Z'),
      }
    );
    expect(createConflictResp.status).toBe(409);
    expect((await createConflictResp.json()).status).toBe('CONCURRENT_COMPLETION_CONFLICT');
    expect(createConflictFs.store.get('dataset_qc_history')?.size || 0).toBe(0);

    // 4. Fix 3c: Revision updateTime conflict preserves prior revision snapshot cleanly
    const revFs = baseStore();
    await revFs.setDoc('dataset_task_assignments', 'task-1_cand-a', {
      projectId: 'proj-fz-1',
      projectName: 'Kitchen',
      taskId: 'task-1',
      taskTitle: 'Clip',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      candidateUid: 'cand-a',
      status: 'Revision Requested',
    });
    await revFs.setDoc('dataset_video_submissions', 'task-1_cand-a', {
      assignmentId: 'task-1_cand-a',
      qcStatus: 'REVISION_REQUESTED',
      revisionNumber: 1,
      storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/rev1.mp4',
      previousObjectKeys: [],
      previousSubmissions: [],
    });
    const revConflictResp = await handleWorkerRequest(
      makeReq('/api/b2-multipart/complete', { method: 'POST', token: 'tok-cand-a', body: completeBody }),
      TEST_ENV,
      {
        firestore: revFs,
        verifyToken: mockVerifier(TOKENS),
        completeB2MultipartUpload: async () => {
          // Mutate existingSubmission concurrently so its _updateTime changes before commit!
          await revFs.setDoc('dataset_video_submissions', 'task-1_cand-a', {
            assignmentId: 'task-1_cand-a',
            qcStatus: 'PENDING_QC',
            revisionNumber: 2,
            storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/rev2_winner.mp4',
          });
          return { ok: true, etag: 'loser' };
        },
        verifyB2ObjectExists: async () => ({
          exists: true,
          status: 200,
          sizeBytes: size20Mb,
          contentType: 'video/mp4',
          etag: 'loser',
        }),
        now: new Date('2026-12-26T12:30:00.000Z'),
      }
    );
    expect(revConflictResp.status).toBe(409);
    expect((await revConflictResp.json()).status).toBe('CONCURRENT_COMPLETION_CONFLICT');
    // Winner's revision was NOT overwritten!
    expect((await revFs.getDoc('dataset_video_submissions', 'task-1_cand-a')).storageObjectKey).toContain('rev2_winner.mp4');

    // 5. Verify real firestoreRest.js preserves `_updateTime` and maps HTTP 400 FAILED_PRECONDITION -> 409 FIRESTORE_PRECONDITION_CONFLICT
    const restCalls = [];
    const restKeyPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );
    const pkcs8Buf = await crypto.subtle.exportKey('pkcs8', restKeyPair.privateKey);
    let b64 = '';
    for (const b of new Uint8Array(pkcs8Buf)) b64 += String.fromCharCode(b);
    const mockPem = `-----BEGIN PRIVATE KEY-----\n${btoa(b64)}\n-----END PRIVATE KEY-----`;
    const restClient = createFirestoreRestClient({
      env: {
        FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
        FIREBASE_CLIENT_EMAIL: 'worker@futurezar-b9ba2.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: mockPem,
      },
      fetchImpl: async (url, init = {}) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
          return { ok: true, status: 200, json: async () => ({ access_token: 'mock-access', expires_in: 3600 }) };
        }
        if (init.method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              updateTime: '2026-12-26T12:00:00.123456Z',
              fields: { status: { stringValue: 'PENDING' } },
            }),
          };
        }
        restCalls.push(JSON.parse(init.body));
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { code: 400, status: 'FAILED_PRECONDITION', message: 'updateTime mismatch' } }),
        };
      },
    });
    const fetched = await restClient.getDoc('dataset_upload_sessions', 's1');
    expect(fetched._updateTime).toBe('2026-12-26T12:00:00.123456Z');
    await expect(
      restClient.commitWrites([
        {
          type: 'patch',
          collection: 'dataset_upload_sessions',
          docId: 's1',
          data: { status: 'COMPLETED', _updateTime: 'should-be-stripped' },
          updateTime: fetched._updateTime,
        },
      ])
    ).rejects.toMatchObject({ code: 'FIRESTORE_PRECONDITION_CONFLICT', httpStatus: 409 });
    expect(restCalls[0].writes[0].currentDocument).toEqual({ updateTime: '2026-12-26T12:00:00.123456Z' });
    expect(restCalls[0].writes[0].update.fields._updateTime).toBeUndefined();
  });

  it('Central 10 GB Upload Policy & B2 HEAD 403 Fix: enforces dynamic Firestore limit without redeploy, rejects < 1 min duration & 0 B, accepts < 1 MB & 10 GB, fails closed on corrupt config, and handles Presigned HEAD + 403 XML diagnostics', async () => {
    const TEN_GB = 10 * 1024 * 1024 * 1024;
    expect(DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES).toBe(TEN_GB);

    // 1. Admin validation bounds: rejects <= 0 & > 10 TB, accepts positive values up to 10 TB
    expect(validateVideoUploadConfigInput(0).valid).toBe(false);
    expect(validateVideoUploadConfigInput(-5).valid).toBe(false);
    expect(validateVideoUploadConfigInput(10241).valid).toBe(false);
    expect(validateVideoUploadConfigInput(10).maxFileSizeBytes).toBe(TEN_GB);
    expect(validateVideoUploadConfigInput(25).maxFileSizeBytes).toBe(25 * 1024 * 1024 * 1024);

    // 2. Frontend validator: non-empty < 1 MB (500 bytes) & 10 GB accepted, 0 B rejected, < 60s rejected, 60s accepted
    const baseAssign = {
      id: 'task-1m_cand-a',
      candidateUid: 'cand-a',
      status: 'In Progress',
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      requiredDurationSeconds: 60,
      recordingRequirements: { audioRequired: true, maxDurationSec: 0 },
    };
    expect(
      validateRecordedVideo({
        assignment: baseAssign,
        currentUserUid: 'cand-a',
        recording: { mimeType: 'video/mp4', sizeBytes: 500, durationSec: 60, metadataDurationSec: 60, hasAudio: true },
      }).valid
    ).toBe(true);
    expect(
      validateRecordedVideo({
        assignment: baseAssign,
        currentUserUid: 'cand-a',
        recording: { mimeType: 'video/mp4', sizeBytes: 0, durationSec: 60, metadataDurationSec: 60, hasAudio: true },
      }).valid
    ).toBe(false);
    expect(
      validateRecordedVideo({
        assignment: baseAssign,
        currentUserUid: 'cand-a',
        recording: { mimeType: 'video/mp4', sizeBytes: 250_000, durationSec: 59, metadataDurationSec: 59, hasAudio: true },
      }).valid
    ).toBe(false);
    expect(
      validateRecordedVideo({
        assignment: baseAssign,
        currentUserUid: 'cand-a',
        recording: { mimeType: 'video/mp4', sizeBytes: TEN_GB, durationSec: 60, metadataDurationSec: 60, hasAudio: true },
      }).valid
    ).toBe(true);
    expect(
      validateRecordedVideo({
        assignment: baseAssign,
        currentUserUid: 'cand-a',
        recording: { mimeType: 'video/mp4', sizeBytes: TEN_GB + 1, durationSec: 60, metadataDurationSec: 60, hasAudio: true },
      }).valid
    ).toBe(false);

    // 3. Dynamic Firestore policy in Worker: Admin updates system_config/video_upload_settings from 10 GB -> 2 GB -> 20 GB
    //    without Worker redeployment, and Worker ignores browser attempts to pass a larger limit!
    const firestore = makeSeededStore();
    const deps = {
      firestore,
      verifyToken: mockVerifier(TOKENS),
      initiateB2MultipartUpload: async () => ({ uploadId: 'b2-dyn-1' }),
    };

    // Initial default (no doc yet) -> 10 GB active; < 60s video (45s) rejected by 1-minute floor!
    const short45s = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 500_000,
          durationSec: 45,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(short45s.status).toBe(400);
    expect((await short45s.json()).status).toBe('DURATION_TOO_SHORT');

    // Super Admin lowers limit in Firestore to 2 GB -> 3 GB rejected even if browser tries to pass maxFileSizeBytes: 50 GB!
    const TWO_GB = 2 * 1024 * 1024 * 1024;
    await firestore.setDoc('system_config', 'video_upload_settings', {
      maxVideoFileSizeGb: 2,
      maxFileSizeBytes: TWO_GB,
      updatedAtIso: '2026-12-26T15:00:00.000Z',
    });

    const health2Gb = await (await handleWorkerRequest(makeReq('/api/health'), TEST_ENV, deps)).json();
    expect(health2Gb.maxFileSizeBytes).toBe(TWO_GB);
    expect(health2Gb.uploadPolicySource).toBe('firestore_system_config');

    const bypassAttempt = await handleWorkerRequest(
      makeReq('/api/b2-multipart/init', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 3 * 1024 * 1024 * 1024,
          maxFileSizeBytes: 50 * 1024 * 1024 * 1024, // Malicious browser override MUST be ignored
          durationSec: 65,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(bypassAttempt.status).toBe(400);
    expect((await bypassAttempt.json()).status).toBe('FILE_TOO_LARGE');

    // Super Admin raises limit to 20 GB -> 15 GB multipart upload succeeds immediately with zero redeploy!
    const TWENTY_GB = 20 * 1024 * 1024 * 1024;
    await firestore.setDoc('system_config', 'video_upload_settings', {
      maxVideoFileSizeGb: 20,
      maxFileSizeBytes: TWENTY_GB,
      updatedAtIso: '2026-12-26T15:05:00.000Z',
    });
    const fifteenGbOk = await handleWorkerRequest(
      makeReq('/api/b2-multipart/init', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 15 * 1024 * 1024 * 1024,
          durationSec: 65,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(fifteenGbOk.status).toBe(200);
    expect((await fifteenGbOk.json()).totalParts).toBe(1536);

    // Corrupted Firestore policy -> Worker FAILS CLOSED (503 UPLOAD_POLICY_INVALID)
    await firestore.setDoc('system_config', 'video_upload_settings', {
      maxVideoFileSizeGb: -10,
      maxFileSizeBytes: -10,
    });
    const failClosedResp = await handleWorkerRequest(
      makeReq('/api/b2-presign', {
        method: 'POST',
        token: 'tok-cand-a',
        body: {
          assignmentId: 'task-1_cand-a',
          projectId: 'proj-fz-1',
          taskId: 'task-1',
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          contentType: 'video/mp4',
          fileSizeBytes: 500_000,
          durationSec: 65,
        },
      }),
      TEST_ENV,
      deps
    );
    expect(failClosedResp.status).toBe(503);
    expect((await failClosedResp.json()).status).toBe('UPLOAD_POLICY_INVALID');

    // 4. B2 HEAD verification fix: Presigned HEAD + cf cache bypass succeeds (200),
    //    403 + NoSuchKey maps cleanly to exists: false (404), and 403 + AccessDenied throws sanitized B2_ACCESS_DENIED (never exposes secrets!)
    const seenHeadCalls = [];
    const headOkRes = await verifyB2ObjectExists({
      endpoint: TEST_ENV.B2_S3_ENDPOINT,
      region: TEST_ENV.B2_REGION,
      bucket: TEST_ENV.B2_BUCKET_NAME,
      keyId: TEST_ENV.B2_KEY_ID,
      applicationKey: TEST_ENV.B2_APPLICATION_KEY,
      objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/clip.mp4',
      fetchImpl: async (url, init) => {
        seenHeadCalls.push({ url: String(url), init });
        return {
          ok: true,
          status: 200,
          headers: new Headers({
            'content-length': '123456',
            'content-type': 'video/mp4',
            etag: '"abc123"',
          }),
        };
      },
    });
    expect(headOkRes).toMatchObject({ exists: true, status: 200, sizeBytes: 123456, contentType: 'video/mp4', etag: 'abc123' });
    expect(seenHeadCalls[0].url).toContain('X-Amz-Signature=');
    expect(seenHeadCalls[0].url).toContain('X-Amz-SignedHeaders=host');
    expect(seenHeadCalls[0].init.method).toBe('HEAD');
    expect(seenHeadCalls[0].init.cf).toEqual({ cacheTtl: 0, cacheEverything: false });

    // 403 on HEAD -> diagnostic Range GET reveals AccessDenied -> throws B2_ACCESS_DENIED without exposing secret key
    await expect(
      verifyB2ObjectExists({
        endpoint: TEST_ENV.B2_S3_ENDPOINT,
        region: TEST_ENV.B2_REGION,
        bucket: TEST_ENV.B2_BUCKET_NAME,
        keyId: TEST_ENV.B2_KEY_ID,
        applicationKey: TEST_ENV.B2_APPLICATION_KEY,
        objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/clip.mp4',
        fetchImpl: async (_url, init) => {
          if (init.method === 'HEAD') {
            return { ok: false, status: 403, headers: new Headers() };
          }
          return {
            ok: false,
            status: 403,
            headers: new Headers(),
            text: async () =>
              '<Error><Code>AccessDenied</Code><Message>Key lacks readFiles capability</Message></Error>',
          };
        },
      })
    ).rejects.toMatchObject({ code: 'B2_ACCESS_DENIED', b2ErrorCode: 'AccessDenied' });

    // 403 on HEAD when key lacks listFiles & object missing -> diagnostic GET returns 404 NoSuchKey -> exists: false
    const noSuchKeyRes = await verifyB2ObjectExists({
      endpoint: TEST_ENV.B2_S3_ENDPOINT,
      region: TEST_ENV.B2_REGION,
      bucket: TEST_ENV.B2_BUCKET_NAME,
      keyId: TEST_ENV.B2_KEY_ID,
      applicationKey: TEST_ENV.B2_APPLICATION_KEY,
      objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/missing.mp4',
      fetchImpl: async (_url, init) => {
        if (init.method === 'HEAD') {
          return { ok: false, status: 403, headers: new Headers() };
        }
        return {
          ok: false,
          status: 404,
          headers: new Headers(),
          text: async () => '<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>',
        };
      },
    });
    expect(noSuchKeyRes.exists).toBe(false);
    expect(noSuchKeyRes.status).toBe(404);

    // Cloudflare Workers HEAD->GET conversion returns 403 on HEAD -> 1-byte Range GET returns 206 Partial Content
    // with authoritative Content-Range total size, Content-Type, and ETag
    let canceledBody = false;
    const rangeFallbackRes = await verifyB2ObjectExists({
      endpoint: TEST_ENV.B2_S3_ENDPOINT,
      region: TEST_ENV.B2_REGION,
      bucket: TEST_ENV.B2_BUCKET_NAME,
      keyId: TEST_ENV.B2_KEY_ID,
      applicationKey: TEST_ENV.B2_APPLICATION_KEY,
      objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/live.mp4',
      fetchImpl: async (_url, init) => {
        if (init.method === 'HEAD') {
          return { ok: false, status: 403, headers: new Headers() };
        }
        expect(init.method).toBe('GET');
        expect(init.headers?.Range).toBe('bytes=0-0');
        return {
          ok: true,
          status: 206,
          headers: new Headers({
            'content-range': 'bytes 0-0/18452992',
            'content-length': '1',
            'content-type': 'video/mp4',
            etag: '"etag-range-206"',
          }),
          body: {
            cancel: async () => {
              canceledBody = true;
            },
          },
        };
      },
    });
    expect(rangeFallbackRes).toMatchObject({
      exists: true,
      status: 200,
      sizeBytes: 18452992,
      contentType: 'video/mp4',
      etag: 'etag-range-206',
      verifiedVia: 'range_get_fallback',
    });
    expect(canceledBody).toBe(true);

    // 416 Range Not Satisfiable (0-byte empty object in B2) returns sizeBytes: 0 so caller rejects empty file
    const emptyRangeRes = await verifyB2ObjectExists({
      endpoint: TEST_ENV.B2_S3_ENDPOINT,
      region: TEST_ENV.B2_REGION,
      bucket: TEST_ENV.B2_BUCKET_NAME,
      keyId: TEST_ENV.B2_KEY_ID,
      applicationKey: TEST_ENV.B2_APPLICATION_KEY,
      objectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz-1/task-1/cand-a/empty.mp4',
      fetchImpl: async (_url, init) => {
        if (init.method === 'HEAD') {
          return { ok: false, status: 403, headers: new Headers() };
        }
        return {
          ok: false,
          status: 416,
          headers: new Headers({ 'content-range': 'bytes */0', 'content-type': 'video/mp4' }),
        };
      },
    });
    expect(emptyRangeRes).toMatchObject({ exists: true, status: 200, sizeBytes: 0 });
  });
});
