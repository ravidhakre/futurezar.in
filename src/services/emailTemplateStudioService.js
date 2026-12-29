/**
 * FutureZar — Email Template Design Studio Service (Frontend Adapter)
 *
 * - Reuses the real shared `emailTemplateStudioEngine.js` & `emailTemplates.js` (all 41 templates).
 * - Persists Drafts, Published Versions, Archived Versions & Audit History via Cloudflare Worker
 *   (`/api/email/templates*`) with clean Firestore `system_config/email_tpl_<key>` fallback so
 *   Super Admin editing works seamlessly even before a Worker redeploy.
 * - Test Emails ALWAYS go through the Worker (`POST /api/email/templates/:key/test-send`) using
 *   strictly safe sample placeholder data — NEVER fakes delivery or triggers live workflows.
 */

import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { getEmailApiBaseUrl } from './emailGatewayService';
import {
  EMAIL_TEMPLATE_CATALOG,
  SENDER_IDENTITIES,
} from '../../workers/futurezar-api/src/emailTemplates.js';
import {
  DEFAULT_EMAIL_DESIGN_THEME,
  FONT_FAMILY_OPTIONS,
  generateSampleVariablesForTemplate,
  getTemplateAvailableVariables,
  renderEmailTemplateWithDesign,
  sanitizeEmailDesignOverride,
  validateTemplateOverrideSafety,
} from '../../workers/futurezar-api/src/emailTemplateStudioEngine.js';

export {
  DEFAULT_EMAIL_DESIGN_THEME,
  EMAIL_TEMPLATE_CATALOG,
  FONT_FAMILY_OPTIONS,
  SENDER_IDENTITIES,
  generateSampleVariablesForTemplate,
  getTemplateAvailableVariables,
  renderEmailTemplateWithDesign,
  sanitizeEmailDesignOverride,
  validateTemplateOverrideSafety,
};

async function authHeaders(authInstance = auth) {
  const user = authInstance?.currentUser;
  if (!user || typeof user.getIdToken !== 'function') {
    throw new Error('Authentication required.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' };
}

function emptyStudioRecord(templateKey) {
  return {
    templateId: templateKey,
    currentPublishedVersion: 0,
    previousVersion: 0,
    draft: null,
    currentPublished: null,
    archivedVersions: [],
    changeHistory: [],
  };
}

export function getAllCatalogTemplates() {
  return Object.values(EMAIL_TEMPLATE_CATALOG);
}

/**
 * Loads summary metadata (draft/published versions) for all 41 templates.
 */
export async function fetchAllTemplateDesignSummaries({ fetchImpl = fetch } = {}) {
  const base = getEmailApiBaseUrl();
  if (base && auth?.currentUser) {
    try {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}/api/email/templates`, { method: 'GET', headers });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        if (data?.ok && Array.isArray(data.templates)) {
          return { ok: true, source: 'worker', templates: data.templates };
        }
      }
    } catch {
      // Fall back cleanly
    }
  }
  return {
    ok: true,
    source: 'catalog',
    templates: Object.values(EMAIL_TEMPLATE_CATALOG).map((meta) => ({
      ...meta,
      availableVariables: getTemplateAvailableVariables(meta.key),
      hasDraft: false,
      hasPublished: false,
      currentPublishedVersion: 0,
      archivedVersionCount: 0,
      updatedAtIso: '',
      publishedAtIso: '',
    })),
  };
}

/**
 * Loads the full versioned record (Draft, Published, Archived Versions, History) for one template.
 */
export async function fetchTemplateDesignRecord(templateKey, { fetchImpl = fetch } = {}) {
  const base = getEmailApiBaseUrl();
  if (base && auth?.currentUser) {
    try {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}/api/email/templates/${encodeURIComponent(templateKey)}`, {
        method: 'GET',
        headers,
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        if (data?.ok && data.record) {
          return { ok: true, source: 'worker', record: data.record };
        }
      }
    } catch {
      // Fall through to Firestore system_config fallback
    }
  }

  if (db) {
    try {
      const snap = await getDoc(doc(db, 'system_config', `email_tpl_${templateKey}`));
      if (snap.exists()) {
        return { ok: true, source: 'firestore', record: snap.data() };
      }
    } catch {
      // ignore
    }
  }
  return { ok: true, source: 'default', record: emptyStudioRecord(templateKey) };
}

/**
 * Saves a DRAFT only (NEVER activates live transactional emails).
 */
export async function saveTemplateDesignDraft(templateKey, { design, language = 'en', note = '' }, { fetchImpl = fetch } = {}) {
  const safety = validateTemplateOverrideSafety({ templateKey, designOverride: design });
  if (!safety.valid) {
    throw new Error(safety.errors[0] || 'Template draft failed safety checks.');
  }
  const cleanDesign = sanitizeEmailDesignOverride(design);
  const base = getEmailApiBaseUrl();

  if (base && auth?.currentUser) {
    try {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}/api/email/templates/${encodeURIComponent(templateKey)}/draft`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ design: cleanDesign, language, note }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.ok) {
        return { ok: true, source: 'worker', record: data.record, safety };
      }
      if (resp.status !== 404) {
        throw new Error(data?.message || `Unable to save draft (HTTP ${resp.status}).`);
      }
    } catch (err) {
      if (!String(err?.message || '').includes('404') && !String(err?.message || '').toLowerCase().includes('fetch')) {
        throw err;
      }
    }
  }

  if (!db) throw new Error('Firestore is unavailable to persist template draft.');
  const actor = auth?.currentUser;
  const nowIso = new Date().toISOString();
  const ref = doc(db, 'system_config', `email_tpl_${templateKey}`);
  const snap = await getDoc(ref).catch(() => null);
  const existing = snap?.exists() ? snap.data() : emptyStudioRecord(templateKey);
  const nextDoc = {
    ...existing,
    templateId: templateKey,
    createdByUid: existing.createdByUid || actor?.uid || '',
    createdByEmail: existing.createdByEmail || actor?.email || '',
    createdAtIso: existing.createdAtIso || nowIso,
    updatedByUid: actor?.uid || '',
    updatedByEmail: actor?.email || '',
    updatedAtIso: nowIso,
    draft: {
      design: cleanDesign,
      languageEdited: language,
      note: String(note || 'Draft saved').slice(0, 200),
      updatedByUid: actor?.uid || '',
      updatedByEmail: actor?.email || '',
      updatedAtIso: nowIso,
    },
    changeHistory: [
      {
        action: 'DRAFT_SAVED',
        versionNumber: Number(existing.currentPublishedVersion || 0),
        language,
        actorUid: actor?.uid || '',
        actorEmail: actor?.email || '',
        note: String(note || 'Draft saved').slice(0, 200),
        timestampIso: nowIso,
      },
      ...(Array.isArray(existing.changeHistory) ? existing.changeHistory : []),
    ].slice(0, 30),
  };
  await setDoc(ref, { ...nextDoc, updatedAt: serverTimestamp() });
  return { ok: true, source: 'firestore', record: nextDoc, safety };
}

/**
 * Publishes a validated template design as the new active version, archiving the previous one.
 */
export async function publishTemplateDesign(templateKey, { design, language = 'en+hi', note = '' }, { fetchImpl = fetch } = {}) {
  const safety = validateTemplateOverrideSafety({ templateKey, designOverride: design });
  if (!safety.valid) {
    throw new Error(safety.errors[0] || 'Template failed safety validation before publish.');
  }
  const cleanDesign = sanitizeEmailDesignOverride(design);
  const base = getEmailApiBaseUrl();

  if (base && auth?.currentUser) {
    try {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}/api/email/templates/${encodeURIComponent(templateKey)}/publish`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ design: cleanDesign, language, note }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.ok) {
        return { ok: true, source: 'worker', versionNumber: data.versionNumber, record: data.record, safety };
      }
      if (resp.status !== 404) {
        throw new Error(data?.message || `Unable to publish template (HTTP ${resp.status}).`);
      }
    } catch (err) {
      if (!String(err?.message || '').includes('404') && !String(err?.message || '').toLowerCase().includes('fetch')) {
        throw err;
      }
    }
  }

  if (!db) throw new Error('Firestore is unavailable to publish template.');
  const actor = auth?.currentUser;
  const nowIso = new Date().toISOString();
  const ref = doc(db, 'system_config', `email_tpl_${templateKey}`);
  const snap = await getDoc(ref).catch(() => null);
  const existing = snap?.exists() ? snap.data() : emptyStudioRecord(templateKey);
  const prevVer = Number(existing.currentPublishedVersion || 0);
  const nextVer = prevVer + 1;
  const archived = Array.isArray(existing.archivedVersions) ? [...existing.archivedVersions] : [];
  if (existing.currentPublished) {
    archived.unshift({ ...existing.currentPublished, archivedAtIso: nowIso });
  }
  const snapshot = {
    versionNumber: nextVer,
    language,
    design: cleanDesign,
    publishedByUid: actor?.uid || '',
    publishedByEmail: actor?.email || '',
    publishedAtIso: nowIso,
    note: String(note || `Published v${nextVer}`).slice(0, 200),
  };
  const nextDoc = {
    ...existing,
    templateId: templateKey,
    createdByUid: existing.createdByUid || actor?.uid || '',
    createdByEmail: existing.createdByEmail || actor?.email || '',
    createdAtIso: existing.createdAtIso || nowIso,
    updatedByUid: actor?.uid || '',
    updatedByEmail: actor?.email || '',
    updatedAtIso: nowIso,
    publishedAtIso: nowIso,
    currentPublishedVersion: nextVer,
    previousVersion: prevVer,
    currentPublished: snapshot,
    archivedVersions: archived.slice(0, 15),
    draft: null,
    changeHistory: [
      {
        action: 'PUBLISHED',
        versionNumber: nextVer,
        previousVersion: prevVer,
        language,
        actorUid: actor?.uid || '',
        actorEmail: actor?.email || '',
        note: snapshot.note,
        timestampIso: nowIso,
      },
      ...(Array.isArray(existing.changeHistory) ? existing.changeHistory : []),
    ].slice(0, 30),
  };
  await setDoc(ref, { ...nextDoc, updatedAt: serverTimestamp() });
  return { ok: true, source: 'firestore', versionNumber: nextVer, record: nextDoc, safety };
}

/**
 * Restores a previously archived published version as the new active version.
 */
export async function restoreTemplateDesignVersion(templateKey, { versionNumber, note = '' }, { fetchImpl = fetch } = {}) {
  const base = getEmailApiBaseUrl();
  if (base && auth?.currentUser) {
    try {
      const headers = await authHeaders();
      const resp = await fetchImpl(`${base}/api/email/templates/${encodeURIComponent(templateKey)}/restore`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ versionNumber, note }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data?.ok) {
        return { ok: true, source: 'worker', versionNumber: data.versionNumber, record: data.record };
      }
      if (resp.status !== 404) {
        throw new Error(data?.message || `Unable to restore version v${versionNumber}.`);
      }
    } catch (err) {
      if (!String(err?.message || '').includes('404') && !String(err?.message || '').toLowerCase().includes('fetch')) {
        throw err;
      }
    }
  }

  if (!db) throw new Error('Firestore is unavailable to restore template version.');
  const actor = auth?.currentUser;
  const nowIso = new Date().toISOString();
  const ref = doc(db, 'system_config', `email_tpl_${templateKey}`);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('No version history exists for this template yet.');
  const existing = snap.data();
  const archived = Array.isArray(existing.archivedVersions) ? [...existing.archivedVersions] : [];
  const found = archived.find((v) => Number(v.versionNumber) === Number(versionNumber));
  if (!found?.design) throw new Error(`Archived version v${versionNumber} not found.`);
  const prevVer = Number(existing.currentPublishedVersion || 0);
  const nextVer = prevVer + 1;
  if (existing.currentPublished) {
    archived.unshift({ ...existing.currentPublished, archivedAtIso: nowIso });
  }
  const restored = {
    versionNumber: nextVer,
    restoredFromVersion: Number(versionNumber),
    language: found.language || 'en+hi',
    design: sanitizeEmailDesignOverride(found.design),
    publishedByUid: actor?.uid || '',
    publishedByEmail: actor?.email || '',
    publishedAtIso: nowIso,
    note: String(note || `Restored from v${versionNumber}`).slice(0, 200),
  };
  const nextDoc = {
    ...existing,
    updatedByUid: actor?.uid || '',
    updatedByEmail: actor?.email || '',
    updatedAtIso: nowIso,
    publishedAtIso: nowIso,
    currentPublishedVersion: nextVer,
    previousVersion: prevVer,
    currentPublished: restored,
    archivedVersions: archived.slice(0, 15),
    changeHistory: [
      {
        action: 'RESTORED',
        versionNumber: nextVer,
        restoredFromVersion: Number(versionNumber),
        previousVersion: prevVer,
        language: restored.language,
        actorUid: actor?.uid || '',
        actorEmail: actor?.email || '',
        note: restored.note,
        timestampIso: nowIso,
      },
      ...(Array.isArray(existing.changeHistory) ? existing.changeHistory : []),
    ].slice(0, 30),
  };
  await setDoc(ref, { ...nextDoc, updatedAt: serverTimestamp() });
  return { ok: true, source: 'firestore', versionNumber: nextVer, record: nextDoc };
}

/**
 * Dispatches a safe [TEST PREVIEW] email via the centralized Cloudflare Worker email gateway.
 */
export async function sendTemplateTestEmail(
  templateKey,
  { to, language = 'en', source = 'draft', designOverride = null },
  { fetchImpl = fetch } = {}
) {
  const base = getEmailApiBaseUrl();
  if (!base) {
    return {
      ok: false,
      delivered: false,
      status: 'WORKER_NOT_CONFIGURED',
      message: 'Cloudflare Worker API URL is not configured in this build.',
    };
  }
  try {
    const headers = await authHeaders();
    const resp = await fetchImpl(`${base}/api/email/templates/${encodeURIComponent(templateKey)}/test-send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ to, language, source, designOverride }),
    });
    const data = await resp.json().catch(() => ({}));
    return { ...data, httpStatus: resp.status };
  } catch (err) {
    return {
      ok: false,
      delivered: false,
      status: 'NETWORK_ERROR',
      message: err?.message || 'Unable to reach Cloudflare Worker email gateway.',
    };
  }
}
