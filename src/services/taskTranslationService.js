/**
 * FutureZar — Candidate Task Translation Client (Firestore Cache + Cloudflare Worker)
 *
 * Architecture & Performance Invariants:
 * 1. NEVER holds any translation provider API key in frontend code.
 * 2. English (`en`) returns immediately with zero network or Firestore calls.
 * 3. Caches resolved translations in memory (`sessionCache`) + deduplicates in-flight requests.
 * 4. Checks authorized Firestore `task_translations/{taskId}_{taskVersion}_{languageCode}` cache first;
 *    on cache miss, calls Cloudflare Worker `POST /api/tasks/translate` with Firebase ID token.
 * 5. Never silently masks a failed or unconfigured translation as successful — explicitly returns
 *    `status: 'FALLBACK_ENGLISH'` so UI shows Original English + clear fallback banner.
 */

import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';
import { normalizePortalLanguageCode } from '../i18n/portalLanguages';

function computeDeterministicContentHash(parts = []) {
  const joined = parts.map((p) => String(p || '').trim()).join('||');
  let hash = 2166136261;
  for (let i = 0; i < joined.length; i += 1) {
    hash ^= joined.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function resolveAuthoritativeTaskVersion(task = {}, assignment = null) {
  const explicitVer = Number(task?.taskVersion ?? assignment?.taskVersion);
  if (Number.isFinite(explicitVer) && explicitVer >= 1) {
    return `v${Math.floor(explicitVer)}`;
  }
  const hash = computeDeterministicContentHash([
    task?.title || assignment?.taskTitle,
    task?.description || assignment?.taskDescription,
    task?.instructions || assignment?.taskInstructions,
    task?.stepByStepInstructions || assignment?.stepByStepInstructions,
    task?.recordingRequirements?.notes || assignment?.recordingRequirements?.notes,
  ]);
  return `v1_${hash}`;
}

export function buildTaskTranslationDocId(taskId, taskVersion, languageCode) {
  const cleanTask = String(taskId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanVer = String(taskVersion || 'v1')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanLang = String(languageCode || 'en')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return `${cleanTask}_${cleanVer}_${cleanLang}`;
}

const sessionTranslationCache = new Map(); // docId -> result
const inFlightRequests = new Map(); // docId -> Promise

export function clearTaskTranslationMemoryCache() {
  sessionTranslationCache.clear();
  inFlightRequests.clear();
}

/**
 * Fetches or generates a cached translation for an assigned English task in `targetLanguage`.
 */
export async function fetchTaskTranslation({
  task,
  assignment,
  targetLanguage,
  apiBaseUrl,
  firestoreDb = db,
  authInstance = auth,
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
} = {}) {
  const lang = normalizePortalLanguageCode(targetLanguage);
  const taskId = String(task?.id || assignment?.taskId || '').trim();
  const assignmentId = String(assignment?.id || '').trim();
  const taskVersion = resolveAuthoritativeTaskVersion(task || {}, assignment || null);

  if (!taskId || lang === 'en') {
    return {
      ok: true,
      status: 'ORIGINAL_ENGLISH',
      language: 'en',
      taskId,
      taskVersion,
      cached: true,
      translatedFields: null,
      fallbackReason: '',
    };
  }

  const docId = buildTaskTranslationDocId(taskId, taskVersion, lang);

  if (sessionTranslationCache.has(docId)) {
    return sessionTranslationCache.get(docId);
  }
  if (inFlightRequests.has(docId)) {
    return inFlightRequests.get(docId);
  }

  const promise = (async () => {
    // 1. Fast path: check Firestore cache directly (zero Worker/provider calls on cache hit)
    if (firestoreDb) {
      try {
        const snap = await getDoc(doc(firestoreDb, 'task_translations', docId));
        if (snap.exists()) {
          const data = snap.data();
          if (
            data?.translationStatus === 'READY' &&
            data?.taskVersion === taskVersion &&
            data?.targetLanguage === lang &&
            data?.translatedFields
          ) {
            const hit = {
              ok: true,
              status: 'READY',
              language: lang,
              taskId,
              taskVersion,
              docId,
              cached: true,
              provider: data.translationProvider || 'cached',
              translatedFields: data.translatedFields,
              fallbackReason: '',
            };
            sessionTranslationCache.set(docId, hit);
            return hit;
          }
        }
      } catch {
        // Permission-denied on non-existent doc or offline -> proceed to authorized Worker endpoint
      }
    }

    // 2. Authorized Cloudflare Worker endpoint (`POST /api/tasks/translate`)
    const baseUrl = resolveVideoApiBaseUrl(apiBaseUrl);
    if (!baseUrl || !fetchImpl) {
      return {
        ok: false,
        status: 'FALLBACK_ENGLISH',
        language: lang,
        taskId,
        taskVersion,
        docId,
        cached: false,
        translatedFields: null,
        fallbackReason: 'Translation service endpoint is not configured',
      };
    }

    const user = authInstance?.currentUser;
    if (!user || typeof user.getIdToken !== 'function') {
      return {
        ok: false,
        status: 'FALLBACK_ENGLISH',
        language: lang,
        taskId,
        taskVersion,
        docId,
        cached: false,
        translatedFields: null,
        fallbackReason: 'Sign-in required to load task translation',
      };
    }

    try {
      const idToken = await user.getIdToken();
      const resp = await fetchImpl(`${baseUrl}/api/tasks/translate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          taskId,
          assignmentId,
          targetLanguage: lang,
        }),
      });

      let data = null;
      try {
        data = await resp.json();
      } catch {
        data = null;
      }

      if (resp.ok && data?.ok && data?.translationStatus === 'READY' && data?.translatedFields) {
        const result = {
          ok: true,
          status: 'READY',
          language: lang,
          taskId,
          taskVersion: data.taskVersion || taskVersion,
          docId: data.translationDocId || docId,
          cached: Boolean(data.cached),
          provider: data.translationProvider || 'worker',
          translatedFields: data.translatedFields,
          fallbackReason: '',
        };
        sessionTranslationCache.set(docId, result);
        return result;
      }

      return {
        ok: false,
        status: 'FALLBACK_ENGLISH',
        code: data?.status || 'TRANSLATION_UNAVAILABLE',
        language: lang,
        taskId,
        taskVersion,
        docId,
        cached: false,
        translatedFields: null,
        fallbackReason:
          data?.message ||
          (data?.status === 'TRANSLATION_PROVIDER_NOT_CONFIGURED'
            ? 'Automatic translation provider is not configured yet'
            : 'Translation temporarily unavailable'),
      };
    } catch {
      return {
        ok: false,
        status: 'FALLBACK_ENGLISH',
        code: 'NETWORK_ERROR',
        language: lang,
        taskId,
        taskVersion,
        docId,
        cached: false,
        translatedFields: null,
        fallbackReason: 'Unable to reach translation service',
      };
    }
  })().finally(() => {
    inFlightRequests.delete(docId);
  });

  inFlightRequests.set(docId, promise);
  return promise;
}
