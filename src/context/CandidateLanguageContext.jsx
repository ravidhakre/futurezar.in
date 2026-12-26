import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_PORTAL_LANGUAGE,
  getEnglishMessages,
  getPortalLanguageMeta,
  isPortalLanguageSupported,
  loadPortalLocale,
  normalizePortalLanguageCode,
  translateKey,
} from '../i18n/portalLanguages';
import {
  getSavedLocalLanguagePreference,
  saveCandidateLanguagePreference,
} from '../services/recordingAppAndInstructionsService';

const FIRST_LOGIN_SKIP_PREFIX = 'fz_candidate_lang_prompt_skipped_';

const CandidateLanguageContext = createContext({
  language: DEFAULT_PORTAL_LANGUAGE,
  languageMeta: getPortalLanguageMeta(DEFAULT_PORTAL_LANGUAGE),
  dir: 'ltr',
  isLoadingPack: false,
  needsFirstLoginSelection: false,
  savingLanguage: false,
  t: (key, vars) => translateKey(getEnglishMessages(), key, vars),
  setLanguage: async () => ({ ok: true }),
  skipFirstLoginSelection: () => {},
});

export function CandidateLanguageProvider({
  authUid = null,
  profilePreferredLanguage = '',
  profileLoaded = false,
  children,
}) {
  const initialLang = useMemo(() => {
    if (profilePreferredLanguage && isPortalLanguageSupported(profilePreferredLanguage)) {
      return normalizePortalLanguageCode(profilePreferredLanguage);
    }
    const local = getSavedLocalLanguagePreference();
    return normalizePortalLanguageCode(local);
  }, [profilePreferredLanguage]);

  const [language, setLanguageState] = useState(initialLang);
  const [messages, setMessages] = useState(() => getEnglishMessages());
  const [isLoadingPack, setIsLoadingPack] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [skippedPrompt, setSkippedPrompt] = useState(() => {
    try {
      if (typeof window === 'undefined' || !authUid) return false;
      return window.sessionStorage.getItem(`${FIRST_LOGIN_SKIP_PREFIX}${authUid}`) === '1';
    } catch {
      return false;
    }
  });

  // Sync from live Firestore candidate profile whenever profilePreferredLanguage updates
  useEffect(() => {
    if (profilePreferredLanguage && isPortalLanguageSupported(profilePreferredLanguage)) {
      setLanguageState(normalizePortalLanguageCode(profilePreferredLanguage));
    }
  }, [profilePreferredLanguage]);

  // Lazy-load ONLY the currently selected language pack (never blocks rendering)
  useEffect(() => {
    let active = true;
    const code = normalizePortalLanguageCode(language);
    if (code === 'en') {
      setMessages(getEnglishMessages());
      setIsLoadingPack(false);
      return undefined;
    }

    setIsLoadingPack(true);
    loadPortalLocale(code)
      .then((pack) => {
        if (!active) return;
        setMessages(pack || getEnglishMessages());
      })
      .finally(() => {
        if (active) setIsLoadingPack(false);
      });

    return () => {
      active = false;
    };
  }, [language]);

  const setLanguage = useCallback(
    async (nextCode) => {
      const normalized = normalizePortalLanguageCode(nextCode);
      setLanguageState(normalized);
      setSavingLanguage(true);
      try {
        const res = await saveCandidateLanguagePreference(authUid, normalized);
        return { ok: true, language: normalized, persistedToProfile: Boolean(res?.persistedToProfile) };
      } catch (err) {
        return { ok: false, language: normalized, message: err?.message || 'Unable to persist language preference.' };
      } finally {
        setSavingLanguage(false);
      }
    },
    [authUid]
  );

  const skipFirstLoginSelection = useCallback(() => {
    setSkippedPrompt(true);
    try {
      if (typeof window !== 'undefined' && authUid) {
        window.sessionStorage.setItem(`${FIRST_LOGIN_SKIP_PREFIX}${authUid}`, '1');
      }
    } catch {
      // Ignore storage restrictions
    }
  }, [authUid]);

  // Show first-login language selection modal ONLY for signed-in existing candidates
  // whose Firestore profile does not yet have a valid preferredLanguage
  const needsFirstLoginSelection = Boolean(
    authUid &&
      profileLoaded &&
      !skippedPrompt &&
      (!profilePreferredLanguage || !isPortalLanguageSupported(profilePreferredLanguage))
  );

  const languageMeta = useMemo(() => getPortalLanguageMeta(language), [language]);

  const t = useCallback((key, vars) => translateKey(messages, key, vars), [messages]);

  const value = useMemo(
    () => ({
      language,
      languageMeta,
      dir: languageMeta.dir || 'ltr',
      isLoadingPack,
      needsFirstLoginSelection,
      savingLanguage,
      t,
      setLanguage,
      skipFirstLoginSelection,
    }),
    [
      language,
      languageMeta,
      isLoadingPack,
      needsFirstLoginSelection,
      savingLanguage,
      t,
      setLanguage,
      skipFirstLoginSelection,
    ]
  );

  return (
    <CandidateLanguageContext.Provider value={value}>
      {children}
    </CandidateLanguageContext.Provider>
  );
}

export function useCandidateLanguage() {
  return useContext(CandidateLanguageContext);
}
