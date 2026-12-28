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
  syncCandidateProfileLanguage: () => {},
  skipFirstLoginSelection: () => {},
});

/**
 * App-wide Candidate & Auth Language Provider.
 * - Persists language preference in localStorage immediately (survives logout/revisit).
 * - Syncs bidirectionally with `candidates/{uid}.preferredLanguage` when a candidate is signed in.
 * - Lazy-loads ONLY the active language pack (never blocks initial render or bloats admin bundles).
 */
export function CandidateLanguageProvider({
  authUid: propAuthUid = null,
  profilePreferredLanguage: propProfileLang = '',
  profileLoaded: propProfileLoaded = false,
  children,
}) {
  const [syncedProfile, setSyncedProfile] = useState({
    authUid: propAuthUid,
    preferredLanguage: propProfileLang,
    profileLoaded: propProfileLoaded,
  });

  useEffect(() => {
    if (propAuthUid || propProfileLang || propProfileLoaded) {
      setSyncedProfile({
        authUid: propAuthUid,
        preferredLanguage: propProfileLang,
        profileLoaded: propProfileLoaded,
      });
    }
  }, [propAuthUid, propProfileLang, propProfileLoaded]);

  const effectiveAuthUid = syncedProfile.authUid || propAuthUid || null;
  const effectiveProfileLang = syncedProfile.preferredLanguage || propProfileLang || '';
  const effectiveProfileLoaded = Boolean(syncedProfile.profileLoaded || propProfileLoaded);

  const [language, setLanguageState] = useState(() => {
    if (effectiveProfileLang && isPortalLanguageSupported(effectiveProfileLang)) {
      return normalizePortalLanguageCode(effectiveProfileLang);
    }
    return normalizePortalLanguageCode(getSavedLocalLanguagePreference());
  });
  const [messages, setMessages] = useState(() => getEnglishMessages());
  const [isLoadingPack, setIsLoadingPack] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [skippedPrompt, setSkippedPrompt] = useState(false);

  useEffect(() => {
    if (!effectiveAuthUid) {
      setSkippedPrompt(false);
      return;
    }
    try {
      setSkippedPrompt(
        typeof window !== 'undefined' &&
          window.sessionStorage.getItem(`${FIRST_LOGIN_SKIP_PREFIX}${effectiveAuthUid}`) === '1'
      );
    } catch {
      setSkippedPrompt(false);
    }
  }, [effectiveAuthUid]);

  // Sync from live Firestore candidate profile whenever profile preferredLanguage arrives
  useEffect(() => {
    if (effectiveProfileLang && isPortalLanguageSupported(effectiveProfileLang)) {
      const normalized = normalizePortalLanguageCode(effectiveProfileLang);
      setLanguageState(normalized);
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem('futurezar_preferred_language', normalized);
        }
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [effectiveProfileLang]);

  // Lazy-load ONLY the selected language pack without blocking UI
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
    async (nextCode, overrideUid = undefined) => {
      const normalized = normalizePortalLanguageCode(nextCode);
      setLanguageState(normalized);
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem('futurezar_preferred_language', normalized);
        }
      } catch {
        // Ignore storage errors
      }

      const uidToSave = overrideUid !== undefined ? overrideUid : effectiveAuthUid;
      setSavingLanguage(true);
      try {
        const res = await saveCandidateLanguagePreference(uidToSave, normalized);
        return { ok: true, language: normalized, persistedToProfile: Boolean(res?.persistedToProfile) };
      } catch (err) {
        return { ok: false, language: normalized, message: err?.message || 'Unable to persist language preference.' };
      } finally {
        setSavingLanguage(false);
      }
    },
    [effectiveAuthUid]
  );

  const syncCandidateProfileLanguage = useCallback(({ authUid, preferredLanguage, profileLoaded }) => {
    setSyncedProfile((prev) => {
      if (
        prev.authUid === authUid &&
        prev.preferredLanguage === preferredLanguage &&
        prev.profileLoaded === profileLoaded
      ) {
        return prev;
      }
      return { authUid, preferredLanguage, profileLoaded };
    });
  }, []);

  const skipFirstLoginSelection = useCallback(() => {
    setSkippedPrompt(true);
    try {
      if (typeof window !== 'undefined' && effectiveAuthUid) {
        window.sessionStorage.setItem(`${FIRST_LOGIN_SKIP_PREFIX}${effectiveAuthUid}`, '1');
      }
    } catch {
      // Ignore storage restrictions
    }
  }, [effectiveAuthUid]);

  const needsFirstLoginSelection = Boolean(
    effectiveAuthUid &&
      effectiveProfileLoaded &&
      !skippedPrompt &&
      (!effectiveProfileLang || !isPortalLanguageSupported(effectiveProfileLang))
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
      syncCandidateProfileLanguage,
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
      syncCandidateProfileLanguage,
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
