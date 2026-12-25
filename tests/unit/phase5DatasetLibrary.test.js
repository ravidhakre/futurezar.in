import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  buildDatasetMetadataCsv,
  buildDatasetMetadataXlsx,
  computeDatasetLibrarySummary,
  filterDatasetLibraryRecords,
  logDatasetLibraryAudit,
  normalizeLibrarySubmission,
  sanitizeDatasetAuditMetadata,
} from '../../src/services/datasetLibraryService';

const WORKER_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai',
  PRESIGN_GET_TTL_SECONDS: '300',
  PRESIGN_DOWNLOAD_TTL_SECONDS: '180',
  B2_S3_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
  B2_REGION: 'us-west-004',
  B2_BUCKET_NAME: 'futurezar-private-datasets',
  B2_KEY_ID: '004testkeyid',
  B2_APPLICATION_KEY: 'K004mocksecretvalue',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    project_id: 'futurezar-b9ba2',
    client_email: 'worker@futurezar-b9ba2.iam.gserviceaccount.com',
    private_key: 'MOCK_KEY',
  }),
};

function createMockStore(initial = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, structuredClone(data));
    }
    store.set(col, map);
  }
  return {
    configured: true,
    store,
    async getDoc(col, id) {
      const m = store.get(col);
      if (!m || !m.has(id)) return null;
      return { id, ...structuredClone(m.get(id)) };
    },
    async setDoc(col, id, data) {
      if (!store.has(col)) store.set(col, new Map());
      store.get(col).set(id, structuredClone(data));
      return true;
    },
    async commitWrites() {
      return true;
    },
  };
}

const TOKEN_USERS = {
  'tok-super': { uid: 'super-1', email: 'admin@futurezar.ai', emailVerified: true, role: 'super_admin' },
  'tok-cand': { uid: 'cand-1', email: 'cand@futurezar.ai', emailVerified: true, role: 'candidate' },
  'tok-vendor': { uid: 'vend-1', email: 'vend@futurezar.ai', emailVerified: true, role: 'vendor' },
  'tok-corp': { uid: 'corp-1', email: 'corp@client.com', emailVerified: true, role: 'corporate' },
  'tok-hr': { uid: 'hr-1', email: 'hr@futurezar.ai', emailVerified: true, role: 'hr' },
};

const verifyMock = async (token) => {
  if (!TOKEN_USERS[token]) {
    throw Object.assign(new Error('Invalid token'), { code: 'INVALID_TOKEN', httpStatus: 401 });
  }
  return TOKEN_USERS[token];
};

function makeReq(urlPath, { method = 'GET', token = '', body } = {}) {
  const headers = new Headers({ Origin: 'https://futurezar.ai' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return new Request(`https://api.futurezar.ai${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('FutureZar Phase 5 — Dataset Library, Ownership Separation, Secure Download & Export Tests', () => {
  const sampleRecords = [
    normalizeLibrarySubmission('sub-fz-1', {
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      projectId: 'proj-fz',
      projectName: 'FutureZar Household POV',
      taskId: 'task-1',
      taskTitle: 'Kitchen Prep',
      candidateUid: 'cand-1',
      candidateId: 'FZ-001',
      candidateName: 'Aarav Kulkarni',
      language: 'Hindi',
      durationSec: 120,
      fileSizeBytes: 8 * 1024 * 1024,
      qcStatus: 'APPROVED',
      reviewedByEmail: 'admin@futurezar.ai',
      reviewedAt: '2026-12-20T10:00:00.000Z',
      submittedAt: '2026-12-19T09:00:00.000Z',
      storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz/task-1/cand-1/sub-fz-1.mp4',
    }),
    normalizeLibrarySubmission('sub-cli-legacy', {
      // Missing ownershipType -> MUST default to CLIENT_PROJECT!
      projectId: 'proj-cli',
      projectName: 'Retail Shelf Audit',
      taskId: 'task-2',
      taskTitle: 'Aisle Scan',
      candidateUid: 'cand-2',
      candidateId: 'FZ-002',
      candidateName: 'Meera Nair',
      language: 'Tamil',
      durationSec: 45,
      fileSizeBytes: 0, // Missing/unreliable storage size
      qcStatus: 'APPROVED',
      reviewedByEmail: 'admin@futurezar.ai',
      reviewedAt: '2026-12-22T12:00:00.000Z',
      submittedAt: '2026-12-21T08:00:00.000Z',
      storageObjectKey: 'datasets/CLIENT_PROJECT/proj-cli/task-2/cand-2/sub-cli-legacy.webm',
    }),
    normalizeLibrarySubmission('sub-pending', {
      ownershipType: 'FUTUREZAR_OWNED_DATASET',
      projectId: 'proj-fz',
      projectName: 'FutureZar Household POV',
      taskId: 'task-1',
      taskTitle: 'Kitchen Prep',
      candidateUid: 'cand-3',
      candidateName: 'Rohan',
      language: 'Hindi',
      durationSec: 90,
      fileSizeBytes: 5 * 1024 * 1024,
      qcStatus: 'PENDING_QC',
      storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz/task-1/cand-3/sub-pending.mp4',
    }),
    normalizeLibrarySubmission('sub-rejected', {
      ownershipType: 'CLIENT_PROJECT',
      projectId: 'proj-cli',
      projectName: 'Retail Shelf Audit',
      taskId: 'task-2',
      taskTitle: 'Aisle Scan',
      candidateUid: 'cand-4',
      candidateName: 'Dia',
      language: 'English',
      durationSec: 75,
      fileSizeBytes: 4 * 1024 * 1024,
      qcStatus: 'REJECTED',
      storageObjectKey: 'datasets/CLIENT_PROJECT/proj-cli/task-2/cand-4/sub-rejected.mp4',
    }),
  ];

  it('filters strictly to APPROVED by default, separates CLIENT_PROJECT vs FUTUREZAR_OWNED_DATASET, and defaults legacy records to CLIENT_PROJECT', () => {
    // Default returns ONLY APPROVED
    const defaultFiltered = filterDatasetLibraryRecords(sampleRecords);
    expect(defaultFiltered.map((r) => r.id)).toEqual(['sub-fz-1', 'sub-cli-legacy']);

    // CLIENT_PROJECT returns legacy missing-ownershipType record and NEVER FutureZar-owned
    const clientOnly = filterDatasetLibraryRecords(sampleRecords, { ownershipType: 'CLIENT_PROJECT' });
    expect(clientOnly.map((r) => r.id)).toEqual(['sub-cli-legacy']);
    expect(clientOnly[0].ownershipType).toBe('CLIENT_PROJECT');

    // FUTUREZAR_OWNED_DATASET returns ONLY FutureZar-owned approved records (never legacy or pending)
    const fzOnly = filterDatasetLibraryRecords(sampleRecords, { ownershipType: 'FUTUREZAR_OWNED_DATASET' });
    expect(fzOnly.map((r) => r.id)).toEqual(['sub-fz-1']);

    // Approval date range, duration bucket, and candidate search never bypass ownership/approval filters
    expect(
      filterDatasetLibraryRecords(sampleRecords, {
        ownershipType: 'FUTUREZAR_OWNED_DATASET',
        candidate: 'Meera',
      })
    ).toEqual([]);
    expect(
      filterDatasetLibraryRecords(sampleRecords, {
        approvalDateFrom: '2026-12-21',
        approvalDateTo: '2026-12-23',
        durationBucket: 'UNDER_60',
      }).map((r) => r.id)
    ).toEqual(['sub-cli-legacy']);

    // Summary metrics compute honest storage only from reliable non-zero values
    const summary = computeDatasetLibrarySummary(sampleRecords);
    expect(summary.totalApprovedVideos).toBe(2);
    expect(summary.clientProjectVideos).toBe(1);
    expect(summary.futurezarOwnedVideos).toBe(1);
    expect(summary.totalApprovedDurationSec).toBe(165);
    expect(summary.hasReliableStorage).toBe(true);
    expect(summary.reliableStorageCount).toBe(1);

    const noSizeSummary = computeDatasetLibrarySummary([sampleRecords[1]]);
    expect(noSizeSummary.hasReliableStorage).toBe(false);
    expect(noSizeSummary.totalStorageBytes).toBeNull();
  });

  it('generates sanitized CSV and real Excel XLSX metadata exports, blocks mixed ownership/unapproved records & excludes secrets/signed URLs', () => {
    const fzApproved = [sampleRecords[0]];
    const cliApproved = [sampleRecords[1]];

    // CSV export
    const csv = buildDatasetMetadataCsv(fzApproved, { expectedOwnershipType: 'FUTUREZAR_OWNED_DATASET' });
    expect(csv).toContain('Submission ID,Ownership Type,Project Name');
    expect(csv).toContain('sub-fz-1,FUTUREZAR_OWNED_DATASET,FutureZar Household POV');
    expect(csv).toContain('datasets/FUTUREZAR_OWNED_DATASET/proj-fz/task-1/cand-1/sub-fz-1.mp4');
    expect(csv).not.toMatch(/X-Amz-Signature|https?:\/\/|B2_APPLICATION_KEY|BEGIN PRIVATE KEY/i);

    // Real XLSX workbook generation & parse-back verification
    const xlsxRes = buildDatasetMetadataXlsx(cliApproved, { expectedOwnershipType: 'CLIENT_PROJECT' });
    expect(xlsxRes.rowCount).toBe(1);
    expect(xlsxRes.sheetName).toBe('Client_Project_Dataset');
    const parsedWb = XLSX.read(xlsxRes.buffer, { type: 'array' });
    const rows = XLSX.utils.sheet_to_json(parsedWb.Sheets[parsedWb.SheetNames[0]]);
    expect(rows).toHaveLength(1);
    expect(rows[0]['Submission ID']).toBe('sub-cli-legacy');
    expect(rows[0]['Ownership Type']).toBe('CLIENT_PROJECT');

    // Mixed ownership export STRICTLY blocked
    expect(() =>
      buildDatasetMetadataCsv([sampleRecords[0], sampleRecords[1]], {
        expectedOwnershipType: 'FUTUREZAR_OWNED_DATASET',
      })
    ).toThrow(/Ownership mismatch/i);

    // Pending / Rejected export STRICTLY blocked
    expect(() =>
      buildDatasetMetadataCsv([sampleRecords[2]], { expectedOwnershipType: 'FUTUREZAR_OWNED_DATASET' })
    ).toThrow(/not QC Approved/i);
    expect(() =>
      buildDatasetMetadataCsv([sampleRecords[3]], { expectedOwnershipType: 'CLIENT_PROJECT' })
    ).toThrow(/not QC Approved/i);

    // Audit metadata sanitizer strips signed URLs, keys, and tokens
    const sanitized = sanitizeDatasetAuditMetadata({
      ownershipType: 'CLIENT_PROJECT',
      downloadUrl: 'https://s3.us-west-004.backblazeb2.com/signed?X-Amz-Signature=secret',
      secretKey: 'nope',
      selectedCount: 2,
    });
    expect(sanitized).toEqual({ ownershipType: 'CLIENT_PROJECT', selectedCount: 2 });
  });

  it('enforces Super Admin-only authorization, QC approval check, ownership check, object-key check, and audit logging on /api/b2-download and /api/b2-export-links', async () => {
    const firestore = createMockStore({
      dataset_video_submissions: {
        'sub-fz-approved': {
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          projectId: 'proj-fz',
          projectName: 'FutureZar Household POV',
          taskId: 'task-1',
          taskTitle: 'Kitchen Prep',
          candidateUid: 'cand-1',
          qcStatus: 'APPROVED',
          fileExtension: 'mp4',
          fileSizeBytes: 5000000,
          storageBucket: 'futurezar-private-datasets',
          storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz/task-1/cand-1/sub-fz-approved.mp4',
        },
        'sub-cli-approved': {
          // Legacy missing ownershipType -> CLIENT_PROJECT
          projectId: 'proj-cli',
          projectName: 'Retail Audit',
          taskId: 'task-2',
          taskTitle: 'Shelf Scan',
          candidateUid: 'cand-2',
          qcStatus: 'APPROVED',
          fileExtension: 'webm',
          fileSizeBytes: 3000000,
          storageBucket: 'futurezar-private-datasets',
          storageObjectKey: 'datasets/CLIENT_PROJECT/proj-cli/task-2/cand-2/sub-cli-approved.webm',
        },
        'sub-pending': {
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          qcStatus: 'PENDING_QC',
          storageObjectKey: 'datasets/FUTUREZAR_OWNED_DATASET/proj-fz/task-1/cand-3/sub-pending.mp4',
        },
        'sub-bad-key': {
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          qcStatus: 'APPROVED',
          storageObjectKey: 'https://public-bucket.evil/video.mp4',
        },
      },
    });
    const deps = { firestore, verifyToken: verifyMock, now: new Date('2026-12-24T18:00:00.000Z') };

    // 1. Candidate, Vendor, Corporate, and HR staff CANNOT download or bulk export (403 — prevents enumeration)
    for (const tok of ['tok-cand', 'tok-vendor', 'tok-corp', 'tok-hr']) {
      expect((await handleWorkerRequest(makeReq('/api/b2-download/sub-fz-approved', { token: tok }), WORKER_ENV, deps)).status).toBe(403);
      expect(
        (
          await handleWorkerRequest(
            makeReq('/api/b2-export-links', {
              method: 'POST',
              token: tok,
              body: { ownershipType: 'FUTUREZAR_OWNED_DATASET', submissionIds: ['sub-fz-approved'] },
            }),
            WORKER_ENV,
            deps
          )
        ).status
      ).toBe(403);
    }

    // 2. Super Admin CAN download APPROVED submission -> signed attachment URL + non-secret audit log
    const dlResp = await handleWorkerRequest(
      makeReq('/api/b2-download/sub-fz-approved?ownershipType=FUTUREZAR_OWNED_DATASET', { token: 'tok-super' }),
      WORKER_ENV,
      deps
    );
    const dlJson = await dlResp.json();
    expect(dlResp.status).toBe(200);
    expect(dlJson.ok).toBe(true);
    expect(dlJson.downloadUrl).toContain('X-Amz-Signature=');
    expect(dlJson.downloadUrl).toContain('response-content-disposition=');
    expect(dlJson.expiresInSeconds).toBe(180);

    // 3. Pending / ownership-mismatched / invalid-key downloads strictly rejected
    expect((await handleWorkerRequest(makeReq('/api/b2-download/sub-pending', { token: 'tok-super' }), WORKER_ENV, deps)).status).toBe(409);
    expect(
      (await handleWorkerRequest(makeReq('/api/b2-download/sub-fz-approved?ownershipType=CLIENT_PROJECT', { token: 'tok-super' }), WORKER_ENV, deps)).status
    ).toBe(409);
    expect((await handleWorkerRequest(makeReq('/api/b2-download/sub-bad-key', { token: 'tok-super' }), WORKER_ENV, deps)).status).toBe(400);

    // 4. Bulk export links strictly separate ownership & report failures accurately without leaking signed URLs to audit logs
    const bulkResp = await handleWorkerRequest(
      makeReq('/api/b2-export-links', {
        method: 'POST',
        token: 'tok-super',
        body: {
          ownershipType: 'FUTUREZAR_OWNED_DATASET',
          submissionIds: ['sub-fz-approved', 'sub-cli-approved', 'sub-pending', 'sub-bad-key', 'sub-missing'],
        },
      }),
      WORKER_ENV,
      deps
    );
    const bulkJson = await bulkResp.json();
    expect(bulkResp.status).toBe(200);
    expect(bulkJson.succeededCount).toBe(1);
    expect(bulkJson.failedCount).toBe(4);
    expect(bulkJson.items[0].submissionId).toBe('sub-fz-approved');
    expect(bulkJson.failed.map((f) => f.status)).toEqual([
      'OWNERSHIP_MISMATCH',
      'SUBMISSION_NOT_APPROVED',
      'INVALID_STORAGE_KEY',
      'SUBMISSION_NOT_FOUND',
    ]);

    // Verify audit logs were written and contain ZERO signed URLs or secrets
    const auditLogs = Array.from(firestore.store.get('platform_activity_logs')?.values() || []);
    expect(auditLogs.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(auditLogs)).not.toContain('X-Amz-Signature');
    expect(JSON.stringify(auditLogs)).not.toContain(WORKER_ENV.B2_APPLICATION_KEY);
  });

  it('verifies audit helper, lazy-loaded DatasetLibraryPanel, and cursor pagination wiring', async () => {
    const spy = vi.fn(async () => {});
    const res = await logDatasetLibraryAudit({
      action: 'DATASET_METADATA_EXPORT_CSV',
      ownershipType: 'CLIENT_PROJECT',
      selectedSubmissionIds: ['sub-1', 'sub-2'],
      status: 'SUCCESS',
      extra: { downloadUrl: 'https://secret-signed-url', rowCount: 2 },
      logFn: spy,
    });
    expect(res.ok).toBe(true);
    expect(res.metadata).not.toHaveProperty('downloadUrl');
    expect(spy).toHaveBeenCalledTimes(1);

    const superAdminSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/superadmin/SuperAdminDashboard.jsx'),
      'utf8'
    );
    const libSvcSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/services/datasetLibraryService.js'),
      'utf8'
    );
    expect(superAdminSrc).toContain("lazy(() => import('./DatasetLibraryPanel'))");
    expect(libSvcSrc).toContain('startAfter(');
    expect(libSvcSrc).toContain('limit(safePageSize + 1)');
  });
});
