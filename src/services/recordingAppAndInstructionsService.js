/**
 * FutureZar — External Recording App Access & 22-Language Instructions Service
 * (100% Firebase Spark-Compatible — Firestore Only, Zero APK Uploads, Zero Fabricated URLs)
 *
 * Security & Product Invariants:
 * 1. Never invent or hardcode fake download URLs. If an official URL is not configured
 *    by Super Admin, candidates see "Download link coming soon".
 * 2. Only show download options matching the candidate's registered device (Android vs iPhone/iOS).
 * 3. Never upload APK binaries to Firestore; store validated HTTPS download URLs only.
 * 4. Support English + all 22 Scheduled Languages of India with RTL rendering for Urdu (`ur`).
 * 5. Never present English content as if it were a completed translation — missing translations
 *    explicitly report `isAvailable: false`.
 */

import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  SUPPORTED_LANGUAGES,
  getLanguageMeta,
  isValidLanguageCode,
} from '../data/indianLanguages';
import { logPlatformActivity } from './superAdminService';

export const RECORDING_APP_STATUSES = [
  { value: 'AVAILABLE', label: 'Available for Download' },
  { value: 'COMING_SOON', label: 'Coming Soon (Links Hidden)' },
  { value: 'MAINTENANCE', label: 'Temporarily Under Maintenance' },
];

export const INSTRUCTION_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];

export const DEFAULT_RECORDING_APP_CONFIG = {
  appName: 'FutureZar External Recording App',
  androidDownloadUrl: '',
  googlePlayUrl: '',
  appleAppStoreUrl: '',
  appVersion: '',
  minSupportedVersion: '',
  releaseNotes: '',
  downloadInstructions: '',
  availabilityStatus: 'COMING_SOON',
};

// ---------------------------------------------------------------------------
// URL Validation & Device-Specific Download Resolution (Pure Helpers)
// ---------------------------------------------------------------------------
export function validateHttpsUrl(rawUrl, { allowEmpty = true } = {}) {
  const clean = String(rawUrl || '').trim();
  if (!clean) {
    return allowEmpty
      ? { valid: true, value: '', error: '' }
      : { valid: false, value: '', error: 'URL is required.' };
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:') {
      return { valid: false, value: clean, error: 'Only secure HTTPS URLs (https://...) are allowed.' };
    }
    return { valid: true, value: parsed.toString(), error: '' };
  } catch {
    return { valid: false, value: clean, error: 'Enter a valid HTTPS URL (e.g., https://example.com/...).' };
  }
}

export function detectCandidateDevicePlatform(recordingDevice) {
  if (!recordingDevice) return 'UNKNOWN';
  const rawType = String(
    recordingDevice.deviceType || recordingDevice.platform || recordingDevice.os || recordingDevice.brand || ''
  )
    .trim()
    .toLowerCase();

  if (rawType.includes('iphone') || rawType.includes('ios') || rawType.includes('apple')) {
    return 'IOS';
  }
  if (rawType.includes('android') || rawType.includes('samsung') || rawType.includes('pixel') || rawType.includes('oneplus') || rawType.includes('xiaomi') || rawType.includes('redmi') || rawType.includes('vivo') || rawType.includes('oppo') || rawType.includes('realme') || rawType.includes('motorola') || rawType.includes('poco') || rawType.includes('nothing')) {
    return 'ANDROID';
  }
  return 'UNKNOWN';
}

/**
 * Returns strictly the download options applicable to the candidate's registered device.
 * - Never invents URLs.
 * - Android candidates NEVER see Apple App Store links.
 * - iPhone/iOS candidates NEVER see Android APK / Play Store links.
 * - If no official URL is configured or app status is not AVAILABLE, returns comingSoon: true.
 */
export function getDeviceDownloadOptions(appConfig, recordingDevice) {
  const cfg = { ...DEFAULT_RECORDING_APP_CONFIG, ...(appConfig || {}) };
  const platform = detectCandidateDevicePlatform(recordingDevice);
  const status = String(cfg.availabilityStatus || 'COMING_SOON').toUpperCase();

  if (status === 'MAINTENANCE') {
    return {
      platform,
      status,
      comingSoon: false,
      maintenance: true,
      message: 'The external recording app download is temporarily under maintenance. Please check back shortly.',
      options: [],
    };
  }

  if (status !== 'AVAILABLE') {
    return {
      platform,
      status,
      comingSoon: true,
      maintenance: false,
      message: 'Download link coming soon',
      options: [],
    };
  }

  const options = [];
  if (platform === 'ANDROID') {
    if (cfg.androidDownloadUrl) {
      options.push({
        id: 'android_apk',
        platform: 'ANDROID',
        label: 'Download Android App (APK)',
        url: cfg.androidDownloadUrl,
        primary: true,
      });
    }
    if (cfg.googlePlayUrl) {
      options.push({
        id: 'google_play',
        platform: 'ANDROID',
        label: 'Get it on Google Play Store',
        url: cfg.googlePlayUrl,
        primary: !cfg.androidDownloadUrl,
      });
    }
  } else if (platform === 'IOS') {
    if (cfg.appleAppStoreUrl) {
      options.push({
        id: 'apple_app_store',
        platform: 'IOS',
        label: 'Download on Apple App Store',
        url: cfg.appleAppStoreUrl,
        primary: true,
      });
    }
  } else {
    return {
      platform: 'UNKNOWN',
      status,
      comingSoon: false,
      maintenance: false,
      needsDeviceProfile: true,
      message: 'Select your Android or iPhone recording device in My Profile to see the official download link for your device.',
      options: [],
    };
  }

  if (options.length === 0) {
    return {
      platform,
      status,
      comingSoon: true,
      maintenance: false,
      message: 'Download link coming soon',
      options: [],
    };
  }

  return {
    platform,
    status,
    comingSoon: false,
    maintenance: false,
    message: '',
    options,
  };
}

// ---------------------------------------------------------------------------
// 22-Language Instruction Resolution (Truthful Missing-Translation Handling)
// ---------------------------------------------------------------------------
export function hasCompletedTranslation(translationObj) {
  if (!translationObj || typeof translationObj !== 'object') return false;
  const title = String(translationObj.title || '').trim();
  const steps = Array.isArray(translationObj.steps)
    ? translationObj.steps.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const summary = String(translationObj.summary || '').trim();
  return Boolean(title && (steps.length > 0 || summary));
}

export function getAvailableLanguagesForInstruction(instruction) {
  const translations = instruction?.translations || {};
  return SUPPORTED_LANGUAGES.filter((lang) => hasCompletedTranslation(translations[lang.code])).map(
    (lang) => lang.code
  );
}

/**
 * Resolves an instruction for the candidate's selected language.
 * NEVER passes English off as if it were the selected language.
 */
export function resolveInstructionForLanguage(instruction, languageCode = 'en') {
  const langMeta = getLanguageMeta(languageCode);
  const translations = instruction?.translations || {};
  const target = translations[langMeta.code];
  const english = translations.en;

  if (hasCompletedTranslation(target)) {
    return {
      language: langMeta,
      dir: langMeta.dir,
      isAvailable: true,
      content: {
        title: String(target.title || '').trim(),
        summary: String(target.summary || '').trim(),
        steps: Array.isArray(target.steps)
          ? target.steps.map((s) => String(s || '').trim()).filter(Boolean)
          : [],
      },
      englishReference: hasCompletedTranslation(english)
        ? {
            title: String(english.title || '').trim(),
            summary: String(english.summary || '').trim(),
            steps: Array.isArray(english.steps)
              ? english.steps.map((s) => String(s || '').trim()).filter(Boolean)
              : [],
          }
        : null,
    };
  }

  return {
    language: langMeta,
    dir: langMeta.dir,
    isAvailable: false,
    unavailableMessage: `Translation in ${langMeta.name} (${langMeta.nativeName}) is not yet available for this guide.`,
    content: null,
    englishReference: hasCompletedTranslation(english)
      ? {
          title: String(english.title || '').trim(),
          summary: String(english.summary || '').trim(),
          steps: Array.isArray(english.steps)
            ? english.steps.map((s) => String(s || '').trim()).filter(Boolean)
            : [],
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Firestore Persistence — Super Admin Recording App Settings
// ---------------------------------------------------------------------------
export async function saveRecordingAppSettings(form) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Super Admin authentication required.');

  const androidCheck = validateHttpsUrl(form.androidDownloadUrl);
  const playCheck = validateHttpsUrl(form.googlePlayUrl);
  const iosCheck = validateHttpsUrl(form.appleAppStoreUrl);

  if (!androidCheck.valid) throw new Error(`Android APK URL: ${androidCheck.error}`);
  if (!playCheck.valid) throw new Error(`Google Play URL: ${playCheck.error}`);
  if (!iosCheck.valid) throw new Error(`Apple App Store URL: ${iosCheck.error}`);

  const availabilityStatus = ['AVAILABLE', 'COMING_SOON', 'MAINTENANCE'].includes(form.availabilityStatus)
    ? form.availabilityStatus
    : 'COMING_SOON';

  const payload = {
    appName: String(form.appName || DEFAULT_RECORDING_APP_CONFIG.appName).trim(),
    androidDownloadUrl: androidCheck.value,
    googlePlayUrl: playCheck.value,
    appleAppStoreUrl: iosCheck.value,
    appVersion: String(form.appVersion || '').trim(),
    minSupportedVersion: String(form.minSupportedVersion || '').trim(),
    releaseNotes: String(form.releaseNotes || '').trim(),
    downloadInstructions: String(form.downloadInstructions || '').trim(),
    availabilityStatus,
    updatedByUid: actor.uid,
    updatedByEmail: actor.email || '',
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, 'recording_app_config', 'current'), payload, { merge: true });

  await logPlatformActivity({
    action: 'RECORDING_APP_SETTINGS_UPDATED',
    targetCollection: 'recording_app_config',
    targetId: 'current',
    summary: `Updated external recording app settings (status: ${availabilityStatus}, version: ${payload.appVersion || 'unset'}).`,
    metadata: {
      availabilityStatus,
      appVersion: payload.appVersion,
      hasAndroidUrl: Boolean(payload.androidDownloadUrl),
      hasPlayStoreUrl: Boolean(payload.googlePlayUrl),
      hasIosUrl: Boolean(payload.appleAppStoreUrl),
    },
  });

  return payload;
}

// ---------------------------------------------------------------------------
// Firestore Persistence — Instruction & Tutorial Management
// ---------------------------------------------------------------------------
export async function saveRecordingInstruction({
  id = null,
  category,
  orderIndex = 1,
  status = 'DRAFT',
  imageUrls = [],
  videoTutorialLinks = [],
  translations = {},
}) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');

  const cleanCategory = String(category || '').trim();
  if (!cleanCategory) throw new Error('Instruction category is required.');

  const cleanStatus = INSTRUCTION_STATUSES.includes(status) ? status : 'DRAFT';

  // Validate image and video links (HTTPS URLs only — no Firebase Storage uploads)
  const cleanImages = [];
  for (const img of imageUrls) {
    const trimmed = String(img || '').trim();
    if (!trimmed) continue;
    const check = validateHttpsUrl(trimmed, { allowEmpty: false });
    if (!check.valid) throw new Error(`Image URL "${trimmed}": ${check.error}`);
    cleanImages.push(check.value);
  }

  const cleanVideos = [];
  for (const vid of videoTutorialLinks) {
    const urlStr = String(vid?.url || '').trim();
    if (!urlStr) continue;
    const check = validateHttpsUrl(urlStr, { allowEmpty: false });
    if (!check.valid) throw new Error(`Video URL "${urlStr}": ${check.error}`);
    cleanVideos.push({
      title: String(vid?.title || 'Tutorial Video').trim(),
      url: check.value,
    });
  }

  // Clean translation entries keyed by supported language codes
  const cleanTranslations = {};
  let completedCount = 0;
  for (const lang of SUPPORTED_LANGUAGES) {
    const entry = translations[lang.code];
    if (!entry) continue;
    const title = String(entry.title || '').trim();
    const summary = String(entry.summary || '').trim();
    const steps = Array.isArray(entry.steps)
      ? entry.steps.map((s) => String(s || '').trim()).filter(Boolean)
      : String(entry.stepsText || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);

    if (title || summary || steps.length > 0) {
      cleanTranslations[lang.code] = { title, summary, steps };
      if (hasCompletedTranslation(cleanTranslations[lang.code])) {
        completedCount += 1;
      }
    }
  }

  if (completedCount === 0) {
    throw new Error('Add a title and at least one step or summary in at least one language (e.g., English or Hindi).');
  }

  const basePayload = {
    category: cleanCategory,
    orderIndex: Math.max(1, Number(orderIndex) || 1),
    status: cleanStatus,
    imageUrls: cleanImages,
    videoTutorialLinks: cleanVideos,
    translations: cleanTranslations,
    availableLanguages: Object.keys(cleanTranslations).filter((code) =>
      hasCompletedTranslation(cleanTranslations[code])
    ),
    updatedByUid: actor.uid,
    updatedByEmail: actor.email || '',
    updatedAt: serverTimestamp(),
  };

  if (cleanStatus === 'PUBLISHED') {
    basePayload.publishedAt = serverTimestamp();
  }

  if (id) {
    await updateDoc(doc(db, 'recording_instructions', id), basePayload);
    await logPlatformActivity({
      action: 'RECORDING_INSTRUCTION_UPDATED',
      targetCollection: 'recording_instructions',
      targetId: id,
      summary: `Updated instruction "${cleanTranslations.en?.title || cleanTranslations.hi?.title || cleanCategory}" (${cleanStatus}, ${completedCount} language(s)).`,
    });
    return { id };
  }

  const ref = await addDoc(collection(db, 'recording_instructions'), {
    ...basePayload,
    createdByUid: actor.uid,
    createdByEmail: actor.email || '',
    createdAt: serverTimestamp(),
  });

  await logPlatformActivity({
    action: 'RECORDING_INSTRUCTION_CREATED',
    targetCollection: 'recording_instructions',
    targetId: ref.id,
    summary: `Created instruction "${cleanTranslations.en?.title || cleanTranslations.hi?.title || cleanCategory}" (${cleanStatus}, ${completedCount} language(s)).`,
  });

  return { id: ref.id };
}

export async function setRecordingInstructionStatus(id, nextStatus) {
  if (!db) throw new Error('Cloud Firestore is not initialized.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  if (!INSTRUCTION_STATUSES.includes(nextStatus)) {
    throw new Error('Invalid instruction status.');
  }

  const payload = {
    status: nextStatus,
    updatedByUid: actor.uid,
    updatedByEmail: actor.email || '',
    updatedAt: serverTimestamp(),
  };
  if (nextStatus === 'PUBLISHED') {
    payload.publishedAt = serverTimestamp();
  }

  await updateDoc(doc(db, 'recording_instructions', id), payload);

  await logPlatformActivity({
    action: `RECORDING_INSTRUCTION_${nextStatus}`,
    targetCollection: 'recording_instructions',
    targetId: id,
    summary: `Set recording instruction ${id} status to ${nextStatus}.`,
  });
}

// ---------------------------------------------------------------------------
// Candidate Language Preference Persistence
// ---------------------------------------------------------------------------
export async function saveCandidateLanguagePreference(uid, languageCode) {
  const safeCode = isValidLanguageCode(languageCode) ? String(languageCode).toLowerCase() : 'en';
  try {
    localStorage.setItem('futurezar_candidate_lang', safeCode);
  } catch {
    // Ignore storage quota / SSR errors
  }

  if (!db || !uid) return safeCode;
  await updateDoc(doc(db, 'candidates', uid), {
    preferredLanguage: safeCode,
    updatedAt: serverTimestamp(),
  });
  return safeCode;
}

export function getSavedLocalLanguagePreference() {
  try {
    const val = localStorage.getItem('futurezar_candidate_lang');
    if (val && isValidLanguageCode(val)) return val;
  } catch {
    // Ignore
  }
  return 'en';
}

export const STARTER_BILINGUAL_GUIDES = [
  {
    category: 'App Download & Installation',
    orderIndex: 1,
    status: 'PUBLISHED',
    translations: {
      en: {
        title: 'How to Install & Sign In to the External Recording App',
        summary: 'Follow these steps to download the official recording app for your registered phone and sign in safely.',
        steps: [
          'Check that your registered device (Android or iPhone) is accurate in My Profile.',
          'Use only the official download link shown in the Recording App & Instructions page of your FutureZar portal.',
          'Install the app and allow camera and microphone permissions when prompted.',
          'Sign in using the credentials or user ID provided by your FutureZar coordinator.',
        ],
      },
      hi: {
        title: 'बाहरी रिकॉर्डिंग ऐप कैसे डाउनलोड और लॉगिन करें',
        summary: 'अपने पंजीकृत फ़ोन के लिए आधिकारिक रिकॉर्डिंग ऐप डाउनलोड करने और सुरक्षित रूप से लॉगिन करने के लिए इन चरणों का पालन करें।',
        steps: [
          'जाँचें कि My Profile में आपका पंजीकृत डिवाइस (Android या iPhone) सही है।',
          'केवल FutureZar पोर्टल के Recording App & Instructions पेज पर दिए गए आधिकारिक डाउनलोड लिंक का उपयोग करें।',
          'ऐप इंस्टॉल करें और पूछे जाने पर कैमरा और माइक्रोफ़ोन की अनुमति दें।',
          'अपने FutureZar कोऑर्डिनेटर द्वारा दिए गए क्रेडेंशियल या यूज़र आईडी से लॉगिन करें।',
        ],
      },
    },
  },
  {
    category: 'Video Recording Guidelines',
    orderIndex: 2,
    status: 'PUBLISHED',
    translations: {
      en: {
        title: 'Recording Quality & Rejection Prevention Checklist',
        summary: 'Ensure every clip meets lighting, framing, and stability standards so your hours are approved without rejection.',
        steps: [
          'Record in a well-lit area with the activity clearly visible inside the camera frame.',
          'Hold the camera steady or use a stable mount; avoid sudden shakes or blurred footage.',
          'Do not record private personal information, sensitive documents, or bystanders without consent.',
          'Upload clips on a stable internet connection and verify that your session shows as uploaded in the app.',
        ],
      },
      hi: {
        title: 'वीडियो रिकॉर्डिंग गुणवत्ता और रिजेक्शन से बचने की जाँच सूची',
        summary: 'सुनिश्चित करें कि हर वीडियो रोशनी, फ्रेमिंग और स्थिरता के मानकों को पूरा करे ताकि आपके घंटे बिना रिजेक्शन के स्वीकृत हों।',
        steps: [
          'अच्छी रोशनी वाले स्थान पर रिकॉर्ड करें ताकि पूरी गतिविधि कैमरे के फ्रेम में साफ़ दिखाई दे।',
          'कैमरा स्थिर रखें या स्टैंड का उपयोग करें; अचानक हिलने या धुंधले वीडियो से बचें।',
          'निजी जानकारी, संवेदनशील दस्तावेज़ या बिना अनुमति किसी अन्य व्यक्ति को रिकॉर्ड न करें।',
          'स्थिर इंटरनेट कनेक्शन पर वीडियो अपलोड करें और ऐप में अपलोड पूरा होने की पुष्टि करें।',
        ],
      },
    },
  },
];
