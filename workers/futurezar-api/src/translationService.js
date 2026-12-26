/**
 * FutureZar — Provider-Independent Task Translation Engine (Cloudflare Worker)
 *
 * Security & Quality Invariants:
 * 1. Translation provider credentials live EXCLUSIVELY in Cloudflare Worker secrets — NEVER in frontend code.
 * 2. Never fabricates translations or claims a provider is active when no secret is configured.
 * 3. Protects technical tokens (numbers, measurements, resolutions, durations, file formats, product/device names)
 *    during translation so safety instructions and recording specifications remain accurate.
 * 4. Deterministic versioned Firestore cache key: `task_translations/{taskId}_{taskVersion}_{languageCode}`.
 * 5. Never modifies or overwrites the original English task document.
 */

export const SUPPORTED_TRANSLATION_LANGUAGES = [
  'en',
  'hi',
  'bn',
  'te',
  'mr',
  'ta',
  'gu',
  'kn',
  'ml',
  'pa',
  'or',
  'as',
  'ur',
];

export const TRANSLATION_STATUSES = {
  READY: 'READY',
  IN_PROGRESS: 'IN_PROGRESS',
  FAILED: 'FAILED',
};

export function isSupportedTranslationLanguage(code) {
  return SUPPORTED_TRANSLATION_LANGUAGES.includes(String(code || '').trim().toLowerCase());
}

/**
 * Deterministic short FNV-1a content hash so legacy tasks without explicit `taskVersion`
 * still cache safely and invalidate automatically if English content changes.
 */
export function computeDeterministicContentHash(parts = []) {
  const joined = parts.map((p) => String(p || '').trim()).join('||');
  let hash = 2166136261;
  for (let i = 0; i < joined.length; i += 1) {
    hash ^= joined.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Resolves authoritative taskVersion string for cache keying.
 * - Admin-managed tasks with integer `taskVersion` (1, 2, 3...) use `v{n}` (combined with short content hash
 *   if legacy fallback is needed).
 */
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

/**
 * Protects technical values, units, formats, and product/device terms before sending text
 * to an external translation provider, then restores them verbatim afterwards.
 */
const TECHNICAL_TOKEN_REGEX =
  /(https?:\/\/[^\s]+|\b\d+(?:\.\d+)?\s?(?:p|fps|MP|MB|GB|TB|KB|min|mins|minutes|sec|secs|seconds|hr|hrs|hours|cm|mm|m|kg|g|%|x)\b|\b\d{3,4}[x×]\d{3,4}\b|\b16:9\b|\b9:16\b|\b4:3\b|\b(?:MP4|WebM|MOV|H\.264|H\.265|VP9|AAC|OPUS|FutureZar|Backblaze B2|Android|iPhone|iOS|QC|API|HDR|Full HD|4K|1080p|720p)\b)/gi;

export function protectTechnicalTokens(text) {
  const input = String(text || '');
  const tokens = [];
  const masked = input.replace(TECHNICAL_TOKEN_REGEX, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `__FZTOK${idx}__`;
  });
  return { masked, tokens };
}

export function restoreTechnicalTokens(translatedText, tokens = []) {
  let output = String(translatedText || '');
  for (let i = 0; i < tokens.length; i += 1) {
    const placeholderRegex = new RegExp(`__\\s*FZTOK\\s*${i}\\s*__`, 'gi');
    output = output.replace(placeholderRegex, tokens[i]);
  }
  return output;
}

/**
 * Extracts ONLY genuinely present English source fields from a task/assignment/project.
 * Never invents missing instructions.
 */
export function extractTranslatableTaskFields({ task = {}, assignment = {}, project = {} } = {}) {
  const fields = {};
  const addText = (key, raw) => {
    const clean = String(raw || '').trim();
    if (clean) fields[key] = clean.slice(0, 6000);
  };

  addText('title', task.title || assignment.taskTitle);
  addText('description', task.description || assignment.taskDescription);
  addText('instructions', task.instructions || assignment.taskInstructions);
  addText('stepByStepInstructions', task.stepByStepInstructions || assignment.stepByStepInstructions);
  addText('projectName', project.name || assignment.projectName || task.projectName);
  addText('projectDescription', project.description || assignment.projectDescription);
  addText('projectInstructions', project.instructions || assignment.projectInstructions);
  addText('generalGuidelines', project.generalGuidelines || assignment.generalGuidelines);
  addText(
    'recordingRequirementsNotes',
    task.recordingRequirements?.notes || assignment.recordingRequirements?.notes
  );
  addText('safetyInstructions', task.safetyInstructions || assignment.safetyInstructions);

  const rawChecklist =
    Array.isArray(task.checklistItems) && task.checklistItems.length > 0
      ? task.checklistItems
      : Array.isArray(assignment.checklistItems) && assignment.checklistItems.length > 0
        ? assignment.checklistItems
        : null;
  if (rawChecklist) {
    const cleanItems = rawChecklist.map((i) => String(i || '').trim()).filter(Boolean).slice(0, 20);
    if (cleanItems.length > 0) {
      fields.checklistItems = cleanItems;
    }
  }

  return fields;
}

/**
 * Validates that every non-empty source field produced a non-empty translated value.
 */
export function validateTranslatedFields(sourceFields = {}, translatedFields = {}) {
  if (!translatedFields || typeof translatedFields !== 'object') {
    return { valid: false, missingKeys: Object.keys(sourceFields) };
  }
  const missingKeys = [];
  for (const [key, srcVal] of Object.entries(sourceFields)) {
    const outVal = translatedFields[key];
    if (Array.isArray(srcVal)) {
      if (!Array.isArray(outVal) || outVal.length !== srcVal.length || outVal.some((v) => !String(v || '').trim())) {
        missingKeys.push(key);
      }
    } else if (typeof srcVal === 'string' && srcVal.trim()) {
      if (typeof outVal !== 'string' || !outVal.trim()) {
        missingKeys.push(key);
      }
    }
  }
  return { valid: missingKeys.length === 0, missingKeys };
}

/**
 * Inspects Cloudflare Worker environment secrets to resolve the configured translation provider.
 * NEVER exposes secret values in return payloads.
 */
export function resolveTranslationProviderConfig(env = {}) {
  const explicitProvider = String(env.TRANSLATION_PROVIDER || '').trim().toLowerCase();
  const googleKey = String(env.GOOGLE_TRANSLATE_API_KEY || '').trim();
  const azureKey = String(env.AZURE_TRANSLATOR_KEY || '').trim();
  const azureRegion = String(env.AZURE_TRANSLATOR_REGION || '').trim();
  const customEndpoint = String(env.TRANSLATION_API_ENDPOINT || '').trim();
  const customKey = String(env.TRANSLATION_API_KEY || '').trim();

  if (explicitProvider === 'google' || (!explicitProvider && googleKey)) {
    const key = googleKey || customKey;
    return key
      ? { configured: true, provider: 'google_cloud_translate', apiKey: key }
      : {
          configured: false,
          provider: 'google_cloud_translate',
          missingSecrets: ['GOOGLE_TRANSLATE_API_KEY'],
        };
  }

  if (explicitProvider === 'azure' || (!explicitProvider && azureKey)) {
    const key = azureKey || customKey;
    return key
      ? {
          configured: true,
          provider: 'azure_translator',
          apiKey: key,
          region: azureRegion || 'global',
        }
      : {
          configured: false,
          provider: 'azure_translator',
          missingSecrets: ['AZURE_TRANSLATOR_KEY', 'AZURE_TRANSLATOR_REGION'],
        };
  }

  if (explicitProvider === 'custom_http' || (!explicitProvider && customEndpoint && customKey)) {
    return customEndpoint && customKey
      ? {
          configured: true,
          provider: 'custom_http',
          endpoint: customEndpoint,
          apiKey: customKey,
        }
      : {
          configured: false,
          provider: 'custom_http',
          missingSecrets: ['TRANSLATION_API_ENDPOINT', 'TRANSLATION_API_KEY'],
        };
  }

  return {
    configured: false,
    provider: 'unconfigured',
    missingSecrets: [
      'TRANSLATION_PROVIDER (google | azure | custom_http)',
      'GOOGLE_TRANSLATE_API_KEY or AZURE_TRANSLATOR_KEY or TRANSLATION_API_KEY',
    ],
  };
}

/**
 * Translates an array of masked strings through the configured Worker provider adapter.
 */
async function translateBatchViaProvider({ texts, sourceLanguage, targetLanguage, config, fetchImpl }) {
  if (config.provider === 'google_cloud_translate') {
    const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(config.apiKey)}`;
    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: texts,
        source: sourceLanguage,
        target: targetLanguage,
        format: 'text',
      }),
    });
    if (!resp.ok) {
      throw Object.assign(new Error(`Google Translate API responded with HTTP ${resp.status}.`), {
        code: 'TRANSLATION_PROVIDER_ERROR',
      });
    }
    const json = await resp.json();
    const list = json?.data?.translations;
    if (!Array.isArray(list) || list.length !== texts.length) {
      throw Object.assign(new Error('Incomplete translation array returned by Google Translate.'), {
        code: 'TRANSLATION_INCOMPLETE',
      });
    }
    return list.map((item) => String(item?.translatedText || ''));
  }

  if (config.provider === 'azure_translator') {
    const url = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=${encodeURIComponent(sourceLanguage)}&to=${encodeURIComponent(targetLanguage)}`;
    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Ocp-Apim-Subscription-Key': config.apiKey,
        ...(config.region ? { 'Ocp-Apim-Subscription-Region': config.region } : {}),
      },
      body: JSON.stringify(texts.map((text) => ({ Text: text }))),
    });
    if (!resp.ok) {
      throw Object.assign(new Error(`Azure Translator responded with HTTP ${resp.status}.`), {
        code: 'TRANSLATION_PROVIDER_ERROR',
      });
    }
    const json = await resp.json();
    if (!Array.isArray(json) || json.length !== texts.length) {
      throw Object.assign(new Error('Incomplete translation array returned by Azure Translator.'), {
        code: 'TRANSLATION_INCOMPLETE',
      });
    }
    return json.map((item) => String(item?.translations?.[0]?.text || ''));
  }

  if (config.provider === 'custom_http') {
    const resp = await fetchImpl(config.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        texts,
        sourceLanguage,
        targetLanguage,
      }),
    });
    if (!resp.ok) {
      throw Object.assign(new Error(`Custom translation provider responded with HTTP ${resp.status}.`), {
        code: 'TRANSLATION_PROVIDER_ERROR',
      });
    }
    const json = await resp.json();
    const list = json?.translations;
    if (!Array.isArray(list) || list.length !== texts.length) {
      throw Object.assign(new Error('Incomplete translation array returned by custom provider.'), {
        code: 'TRANSLATION_INCOMPLETE',
      });
    }
    return list.map((item) => String(item || ''));
  }

  throw Object.assign(new Error('No translation provider is configured.'), {
    code: 'TRANSLATION_PROVIDER_NOT_CONFIGURED',
  });
}

/**
 * Translates structured English task fields to `targetLanguage` with technical-token protection
 * and strict completeness verification. Supports custom `translateFn` injection for unit testing.
 */
export async function translateTaskFieldsWithProvider({
  sourceFields = {},
  sourceLanguage = 'en',
  targetLanguage,
  env = {},
  fetchImpl = fetch,
  customTranslateBatch = null,
}) {
  const cleanTarget = String(targetLanguage || '').trim().toLowerCase();
  if (!isSupportedTranslationLanguage(cleanTarget) || cleanTarget === 'en') {
    return {
      ok: true,
      provider: 'identity',
      translatedFields: structuredClone(sourceFields),
    };
  }

  const config = customTranslateBatch
    ? { configured: true, provider: 'custom_injected_provider' }
    : resolveTranslationProviderConfig(env);

  if (!config.configured) {
    return {
      ok: false,
      configured: false,
      code: 'TRANSLATION_PROVIDER_NOT_CONFIGURED',
      provider: config.provider,
      missingSecrets: config.missingSecrets || [],
      message:
        'Automatic task translation provider is not configured on Cloudflare Worker yet. Showing original English task instructions.',
    };
  }

  // Flatten all strings with token protection
  const entries = [];
  for (const [key, value] of Object.entries(sourceFields)) {
    if (Array.isArray(value)) {
      value.forEach((item, idx) => {
        const protectedItem = protectTechnicalTokens(item);
        entries.push({ key, arrayIndex: idx, ...protectedItem });
      });
    } else if (typeof value === 'string' && value.trim()) {
      const protectedVal = protectTechnicalTokens(value);
      entries.push({ key, arrayIndex: null, ...protectedVal });
    }
  }

  if (entries.length === 0) {
    return {
      ok: true,
      provider: config.provider,
      translatedFields: {},
    };
  }

  const maskedTexts = entries.map((e) => e.masked);
  const translatedRaw = customTranslateBatch
    ? await customTranslateBatch({
        texts: maskedTexts,
        sourceLanguage,
        targetLanguage: cleanTarget,
      })
    : await translateBatchViaProvider({
        texts: maskedTexts,
        sourceLanguage,
        targetLanguage: cleanTarget,
        config,
        fetchImpl,
      });

  if (!Array.isArray(translatedRaw) || translatedRaw.length !== entries.length) {
    return {
      ok: false,
      configured: true,
      code: 'TRANSLATION_INCOMPLETE',
      provider: config.provider,
      message: 'Translation provider returned an incomplete response. Falling back to original English.',
    };
  }

  const translatedFields = {};
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const restored = restoreTechnicalTokens(translatedRaw[i], entry.tokens).trim();
    if (entry.arrayIndex !== null) {
      if (!Array.isArray(translatedFields[entry.key])) translatedFields[entry.key] = [];
      translatedFields[entry.key][entry.arrayIndex] = restored;
    } else {
      translatedFields[entry.key] = restored;
    }
  }

  const validation = validateTranslatedFields(sourceFields, translatedFields);
  if (!validation.valid) {
    return {
      ok: false,
      configured: true,
      code: 'TRANSLATION_VALIDATION_FAILED',
      provider: config.provider,
      missingKeys: validation.missingKeys,
      message: 'Translation failed completeness validation. Falling back to original English.',
    };
  }

  return {
    ok: true,
    configured: true,
    provider: config.provider,
    translatedFields,
  };
}
