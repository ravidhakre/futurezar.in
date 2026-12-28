import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_QC_PLAYBACK_SPEED,
  QC_PLAYBACK_SPEEDS,
  applyPlaybackRateToVideo,
  formatPlaybackSpeedLabel,
  getNextPlaybackSpeed,
  getPrevPlaybackSpeed,
  normalizePlaybackSpeed,
} from '../../src/components/video/QcVideoPlayer';
import {
  CANDIDATE_PORTAL_LANGUAGES,
  CORE_INDIAN_PORTAL_CODES,
  DEFAULT_PORTAL_LANGUAGE,
  PORTAL_LANGUAGE_CODES,
  getPortalLanguageMeta,
  isPortalLanguageSupported,
  isPortalRtlLanguage,
  loadPortalLocale,
  normalizePortalLanguageCode,
  translateKey,
} from '../../src/i18n/portalLanguages';
import {
  SUPPORTED_TRANSLATION_LANGUAGES,
  TRANSLATION_STATUSES,
  buildTaskTranslationDocId,
  extractTranslatableTaskFields,
  protectTechnicalTokens,
  resolveAuthoritativeTaskVersion,
  resolveTranslationProviderConfig,
  restoreTechnicalTokens,
  validateTranslatedFields,
} from '../../workers/futurezar-api/src/translationService.js';
import { handleWorkerRequest } from '../../workers/futurezar-api/src/index.js';
import {
  clearTaskTranslationMemoryCache,
  fetchTaskTranslation,
} from '../../src/services/taskTranslationService';

const TEST_ENV = {
  ENVIRONMENT: 'test',
  FIREBASE_PROJECT_ID: 'futurezar-b9ba2',
  ALLOWED_ORIGINS: 'https://futurezar.ai,https://futurezarin.vercel.app',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
    project_id: 'futurezar-b9ba2',
    client_email: 'worker@futurezar-b9ba2.iam.gserviceaccount.com',
    private_key: 'MOCK_PRIVATE_KEY',
  }),
};

function createTranslationMockFirestore(initial = {}) {
  const store = new Map();
  let ver = 1;
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, { ...structuredClone(data), _updateTime: `2026-12-26T10:00:${String(ver++).padStart(2, '0')}Z` });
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
      store.get(col).set(id, { ...structuredClone(data), _updateTime: `2026-12-26T10:01:${String(ver++).padStart(2, '0')}Z` });
      return true;
    },
    async commitWrites(ops) {
      for (const op of ops) {
        const existing = store.get(op.collection)?.get(op.docId);
        if (op.type === 'create' && existing) {
          throw Object.assign(new Error('Already exists'), { code: 'FIRESTORE_PRECONDITION_FAILED', httpStatus: 409 });
        }
        if (op.updateTime && existing?._updateTime && existing._updateTime !== op.updateTime) {
          throw Object.assign(new Error('Precondition mismatch'), { code: 'FIRESTORE_PRECONDITION_FAILED', httpStatus: 409 });
        }
      }
      for (const op of ops) {
        if (!store.has(op.collection)) store.set(op.collection, new Map());
        const m = store.get(op.collection);
        const nextTs = `2026-12-26T10:02:${String(ver++).padStart(2, '0')}Z`;
        if (op.type === 'patch') {
          m.set(op.docId, { ...(m.get(op.docId) || {}), ...structuredClone(op.data), _updateTime: nextTs });
        } else {
          m.set(op.docId, { ...structuredClone(op.data), _updateTime: nextTs });
        }
      }
      return true;
    },
  };
}

function makeReq(pathname, { method = 'POST', body = null, token = 'tok' } = {}) {
  return new Request(`https://api.futurezar.ai${pathname}`, {
    method,
    headers: {
      Origin: 'https://futurezar.ai',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
  });
}

function makeVerifier(users) {
  return async (token) => {
    const u = users[token];
    if (!u) throw Object.assign(new Error('Invalid token'), { code: 'UNAUTHENTICATED', httpStatus: 401 });
    return { emailVerified: true, ...u };
  };
}

// ============================================================================
// MODULE A — QC Video Playback Speed Controls
// ============================================================================
describe('Module A — QC Video Playback Speed Controls', () => {
  it('supports all 8 required playback speeds with default 1x and clean step-up/step-down navigation', () => {
    expect(QC_PLAYBACK_SPEEDS).toEqual([0.5, 0.75, 1, 1.05, 1.25, 1.5, 2, 3]);
    expect(DEFAULT_QC_PLAYBACK_SPEED).toBe(1);
    expect(QC_PLAYBACK_SPEEDS.map(formatPlaybackSpeedLabel)).toEqual([
      '0.5x',
      '0.75x',
      '1x',
      '1.05x',
      '1.25x',
      '1.5x',
      '2x',
      '3x',
    ]);

    expect(getPrevPlaybackSpeed(0.5)).toBe(0.5);
    expect(getNextPlaybackSpeed(0.5)).toBe(0.75);
    expect(getNextPlaybackSpeed(1)).toBe(1.05);
    expect(getNextPlaybackSpeed(1.05)).toBe(1.25);
    expect(getNextPlaybackSpeed(2)).toBe(3);
    expect(getNextPlaybackSpeed(3)).toBe(3);
    expect(getPrevPlaybackSpeed(3)).toBe(2);
    expect(normalizePlaybackSpeed('invalid')).toBe(1);
    expect(normalizePlaybackSpeed(1.05)).toBe(1.05);
  });

  it('applies playbackRate natively without reloading src, altering currentTime, or mutating video duration', () => {
    const mockVideoEl = {
      src: 'https://s3.us-west-004.backblazeb2.com/signed-clip.webm',
      currentTime: 42.5,
      duration: 95,
      paused: false,
      playbackRate: 1,
      defaultPlaybackRate: 1,
      load: vi.fn(),
    };

    for (const rate of QC_PLAYBACK_SPEEDS) {
      const applied = applyPlaybackRateToVideo(mockVideoEl, rate);
      expect(applied).toBe(rate);
      expect(mockVideoEl.playbackRate).toBe(rate);
      expect(mockVideoEl.defaultPlaybackRate).toBe(rate);
      expect(mockVideoEl.currentTime).toBe(42.5);
      expect(mockVideoEl.duration).toBe(95);
    }

    // Speed change while paused and after seeking preserves position and never reloads
    mockVideoEl.paused = true;
    mockVideoEl.currentTime = 71.2;
    applyPlaybackRateToVideo(mockVideoEl, 2);
    expect(mockVideoEl.playbackRate).toBe(2);
    expect(mockVideoEl.currentTime).toBe(71.2);
    expect(mockVideoEl.load).not.toHaveBeenCalled();

    // Resetting to 1x when switching submissions works cleanly
    applyPlaybackRateToVideo(mockVideoEl, DEFAULT_QC_PLAYBACK_SPEED);
    expect(mockVideoEl.playbackRate).toBe(1);
  });

  it('integrates QcVideoPlayer in Super Admin QC, QC Staff Workspace, and Dataset Library without coupling to candidate recording engine', () => {
    const root = process.cwd();
    const superQc = fs.readFileSync(path.join(root, 'src/pages/superadmin/VideoQcReviewPanel.jsx'), 'utf8');
    const staffQc = fs.readFileSync(path.join(root, 'src/pages/staff/QcStaffWorkspacePanel.jsx'), 'utf8');
    const datasetLib = fs.readFileSync(path.join(root, 'src/pages/superadmin/DatasetLibraryPanel.jsx'), 'utf8');
    const recorderEngine = fs.readFileSync(path.join(root, 'src/services/videoRecordingEngine.js'), 'utf8');

    expect(superQc).toContain('<QcVideoPlayer');
    expect(superQc).toContain('submissionKey={selectedSub.id}');
    expect(staffQc).toContain('<QcVideoPlayer');
    expect(staffQc).toContain('submissionKey={selectedSub.id}');
    expect(datasetLib).toContain('<QcVideoPlayer');
    expect(datasetLib).toContain('submissionKey={previewSub.id}');
    expect(recorderEngine).not.toContain('playbackRate');
  });
});

// ============================================================================
// MODULE B — 13-Language Localization Registry & Lazy Locale Packs
// ============================================================================
describe('Module B — Multilingual Candidate Portal Localization (13 Indian Languages)', () => {
  it('registers all 13 core Indian languages plus expanded Indian & international languages with RTL support', () => {
    const expectedCoreCodes = ['en', 'hi', 'bn', 'te', 'mr', 'ta', 'gu', 'kn', 'ml', 'pa', 'or', 'as', 'ur'];
    expect(CORE_INDIAN_PORTAL_CODES).toEqual(expectedCoreCodes);
    expect(SUPPORTED_TRANSLATION_LANGUAGES).toEqual(expectedCoreCodes);
    expect(CANDIDATE_PORTAL_LANGUAGES.length).toBeGreaterThanOrEqual(39);
    expect(DEFAULT_PORTAL_LANGUAGE).toBe('en');

    for (const code of expectedCoreCodes) {
      expect(PORTAL_LANGUAGE_CODES).toContain(code);
      expect(isPortalLanguageSupported(code)).toBe(true);
      const meta = getPortalLanguageMeta(code);
      expect(meta.nativeName.length).toBeGreaterThan(0);
    }

    expect(isPortalRtlLanguage('ur')).toBe(true);
    expect(isPortalRtlLanguage('ar')).toBe(true);
    expect(isPortalRtlLanguage('hi')).toBe(false);
    expect(normalizePortalLanguageCode('unknown')).toBe('en');
  });

  it('lazy-loads every core Indian language pack and interpolates variables cleanly with English fallback', async () => {
    for (const code of CORE_INDIAN_PORTAL_CODES) {
      const pack = await loadPortalLocale(code);
      expect(pack).toBeTruthy();
      expect(typeof pack.navDashboard).toBe('string');
      expect(pack.navDashboard.trim().length).toBeGreaterThan(0);
      expect(pack.startRecordingCta.trim().length).toBeGreaterThan(0);
      expect(pack.switchToOriginalEnglish.trim().length).toBeGreaterThan(0);

      const greeting = translateKey(pack, 'welcomeUser', { name: 'Asha' });
      expect(greeting).toContain('Asha');

      if (code !== 'en') {
        expect(pack.navDashboard).not.toBe('Dashboard');
      }
    }
  });
});

// ============================================================================
// MODULE B — Task Translation Quality Protection, Versioning, Caching & Worker Security
// ============================================================================
describe('Module B — Provider-Independent Task Translation, Caching, Versioning & Worker Auth', () => {
  it('protects technical values, resolutions, durations, formats, and brand/device names during translation', () => {
    const src =
      'Record 15 minutes at 1080p 30 fps in 16:9 MP4 (H.264) under 10 GB using Android or iPhone for FutureZar Backblaze B2 QC.';
    const { masked, tokens } = protectTechnicalTokens(src);
    expect(tokens.length).toBeGreaterThanOrEqual(8);
    expect(masked).toContain('__FZTOK0__');

    // Simulate external provider translating surrounding words while keeping placeholders
    const simulated = `[HI] ${masked}`;
    const restored = restoreTechnicalTokens(simulated, tokens);
    expect(restored).toContain('15 minutes');
    expect(restored).toContain('1080p');
    expect(restored).toContain('30 fps');
    expect(restored).toContain('16:9');
    expect(restored).toContain('MP4');
    expect(restored).toContain('H.264');
    expect(restored).toContain('10 GB');
    expect(restored).toContain('Android');
    expect(restored).toContain('iPhone');
    expect(restored).toContain('FutureZar');
    expect(restored).toContain('Backblaze B2');
  });

  it('enforces Worker auth, task ownership, honest unconfigured fallback, Firestore cache reuse, and version invalidation', async () => {
    const now = new Date('2026-12-26T12:00:00Z');
    const tokens = makeVerifier({
      candA: { uid: 'cand-a', email: 'a@test.in', role: 'candidate' },
      candB: { uid: 'cand-b', email: 'b@test.in', role: 'candidate' },
      admin: { uid: 'super-1', email: 'super@futurezar.ai', role: 'super_admin' },
    });

    const firestore = createTranslationMockFirestore({
      dataset_projects: {
        'proj-1': {
          name: 'Kitchen POV Dataset',
          description: 'Household food preparation tasks.',
          instructions: 'Record in bright daylight.',
          generalGuidelines: 'Keep phone stable.',
        },
      },
      dataset_tasks: {
        'task-veg-1': {
          projectId: 'proj-1',
          title: 'Vegetable Cutting',
          description: 'Cut fresh vegetables evenly.',
          instructions: 'Wash the vegetables properly and cut them into equal-sized pieces for 15 minutes at 1080p.',
          stepByStepInstructions: '1. Wash vegetables.\n2. Cut into equal pieces.',
          taskVersion: 1,
        },
      },
      dataset_task_assignments: {
        'task-veg-1_cand-a': {
          projectId: 'proj-1',
          taskId: 'task-veg-1',
          candidateUid: 'cand-a',
          taskTitle: 'Vegetable Cutting',
          taskVersion: 1,
        },
      },
    });

    // 1. Public /api/translation-status reports unconfigured honestly without secrets
    const statusResp = await handleWorkerRequest(
      makeReq('/api/translation-status', { method: 'GET', token: null }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now }
    );
    const statusJson = await statusResp.json();
    expect(statusResp.status).toBe(200);
    expect(statusJson.configured).toBe(false);
    expect(statusJson.provider).toBe('unconfigured');
    expect(statusJson.supportedLanguages.length).toBe(13);

    // 2. Unauthenticated request -> 401
    const unauthResp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: null, body: { taskId: 'task-veg-1', targetLanguage: 'hi' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now }
    );
    expect(unauthResp.status).toBe(401);

    // 3. Unrelated Candidate B is DENIED -> 403
    const forbiddenResp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: 'candB', body: { taskId: 'task-veg-1', targetLanguage: 'hi' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now }
    );
    expect(forbiddenResp.status).toBe(403);
    expect((await forbiddenResp.json()).status).toBe('FORBIDDEN_TASK_TRANSLATION');

    // 4. Assigned Candidate A when NO translation provider is configured -> honest 503 fallback
    const unconfiguredResp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: 'candA', body: { taskId: 'task-veg-1', targetLanguage: 'hi' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now }
    );
    const unconfiguredJson = await unconfiguredResp.json();
    expect(unconfiguredResp.status).toBe(503);
    expect(unconfiguredJson.status).toBe('TRANSLATION_PROVIDER_NOT_CONFIGURED');
    expect(unconfiguredJson.fallbackToEnglish).toBe(true);

    // 5. With a configured provider adapter -> translates once, caches in task_translations/{taskId}_v1_hi,
    //    preserves technical tokens, and NEVER alters original English task!
    const mockProvider = vi.fn(async ({ texts, targetLanguage }) =>
      texts.map((text) => `[${targetLanguage.toUpperCase()}] ${text}`)
    );

    const firstResp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: 'candA', body: { taskId: 'task-veg-1', targetLanguage: 'hi' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now, customTranslateBatch: mockProvider }
    );
    const firstJson = await firstResp.json();
    expect(firstResp.status).toBe(200);
    expect(firstJson.ok).toBe(true);
    expect(firstJson.cached).toBe(false);
    expect(firstJson.translationDocId).toBe('task-veg-1_v1_hi');
    expect(firstJson.translatedFields.title).toBe('[HI] Vegetable Cutting');
    expect(firstJson.translatedFields.instructions).toContain('15 minutes');
    expect(firstJson.translatedFields.instructions).toContain('1080p');
    expect(mockProvider).toHaveBeenCalledTimes(1);

    // Original English task MUST remain completely unchanged
    const originalTask = await firestore.getDoc('dataset_tasks', 'task-veg-1');
    expect(originalTask.title).toBe('Vegetable Cutting');

    // 6. Second request for same taskVersion reuses Firestore cache (ZERO additional provider calls!)
    const secondResp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: 'candA', body: { taskId: 'task-veg-1', targetLanguage: 'hi' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now, customTranslateBatch: mockProvider }
    );
    const secondJson = await secondResp.json();
    expect(secondResp.status).toBe(200);
    expect(secondJson.cached).toBe(true);
    expect(secondJson.translationDocId).toBe('task-veg-1_v1_hi');
    expect(mockProvider).toHaveBeenCalledTimes(1);

    // 7. Admin publishes taskVersion = 2 -> outdated v1 cache is bypassed & v2 translation generated!
    await firestore.setDoc('dataset_tasks', 'task-veg-1', {
      ...originalTask,
      title: 'Vegetable Cutting Updated',
      taskVersion: 2,
    });
    const v2Resp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: 'candA', body: { taskId: 'task-veg-1', targetLanguage: 'hi' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now, customTranslateBatch: mockProvider }
    );
    const v2Json = await v2Resp.json();
    expect(v2Resp.status).toBe(200);
    expect(v2Json.cached).toBe(false);
    expect(v2Json.translationDocId).toBe('task-veg-1_v2_hi');
    expect(v2Json.translatedFields.title).toBe('[HI] Vegetable Cutting Updated');
    expect(mockProvider).toHaveBeenCalledTimes(2);

    // 8. Incomplete/failed translation is NEVER silently saved as READY -> returns 502 fallback
    const failingProvider = vi.fn(async () => ['']);
    const failResp = await handleWorkerRequest(
      makeReq('/api/tasks/translate', { token: 'candA', body: { taskId: 'task-veg-1', targetLanguage: 'ta' } }),
      TEST_ENV,
      { firestore, verifyToken: tokens, now, customTranslateBatch: failingProvider }
    );
    const failJson = await failResp.json();
    expect(failResp.status).toBe(502);
    expect(failJson.fallbackToEnglish).toBe(true);
    const failedDoc = await firestore.getDoc('task_translations', 'task-veg-1_v2_ta');
    expect(failedDoc.translationStatus).toBe(TRANSLATION_STATUSES.FAILED);
  });

  it('handles frontend taskTranslationService short-circuit for English, memory caching, and honest fallback', async () => {
    clearTaskTranslationMemoryCache();

    // English short-circuit: zero fetch calls
    const mockFetch = vi.fn();
    const enRes = await fetchTaskTranslation({
      assignment: { id: 't1_u1', taskId: 't1', taskVersion: 1 },
      targetLanguage: 'en',
      firestoreDb: null,
      fetchImpl: mockFetch,
    });
    expect(enRes.ok).toBe(true);
    expect(enRes.status).toBe('ORIGINAL_ENGLISH');
    expect(mockFetch).not.toHaveBeenCalled();

    // Unconfigured provider returns honest FALLBACK_ENGLISH
    const fallbackFetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({
        ok: false,
        status: 'TRANSLATION_PROVIDER_NOT_CONFIGURED',
        message: 'Automatic task translation provider is not configured on Cloudflare Worker yet.',
      }),
    }));
    const fbRes = await fetchTaskTranslation({
      assignment: { id: 't1_u1', taskId: 't1', taskVersion: 1 },
      targetLanguage: 'te',
      apiBaseUrl: 'https://api.futurezar.ai',
      firestoreDb: null,
      authInstance: { currentUser: { getIdToken: async () => 'tok' } },
      fetchImpl: fallbackFetch,
    });
    expect(fbRes.ok).toBe(false);
    expect(fbRes.status).toBe('FALLBACK_ENGLISH');
    expect(fbRes.fallbackReason).toContain('not configured');

    // Pure helpers sanity checks
    expect(resolveTranslationProviderConfig({}).configured).toBe(false);
    expect(resolveAuthoritativeTaskVersion({ taskVersion: 3 })).toBe('v3');
    expect(buildTaskTranslationDocId('task-1', 'v3', 'ur')).toBe('task-1_v3_ur');
    const extracted = extractTranslatableTaskFields({ task: { title: 'Onion Peeling' } });
    expect(extracted).toEqual({ title: 'Onion Peeling' });
    expect(validateTranslatedFields(extracted, { title: 'प्याज छीलना' }).valid).toBe(true);
    expect(validateTranslatedFields(extracted, { title: '' }).valid).toBe(false);
  });
});
