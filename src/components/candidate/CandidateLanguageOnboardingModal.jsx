import React, { useState } from 'react';
import { Check, Globe, Languages, Loader2 } from 'lucide-react';
import Modal from '../common/Modal';
import Button from '../common/Button';
import {
  CANDIDATE_PORTAL_LANGUAGES,
  getPortalLanguageMeta,
} from '../../i18n/portalLanguages';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';

/**
 * First-login language onboarding prompt for existing candidates whose profile
 * does not yet specify a `preferredLanguage`.
 * - Mobile-friendly native-script selection tiles.
 * - Never blocks portal access permanently (can skip and continue in English).
 */
export default function CandidateLanguageOnboardingModal() {
  const {
    language,
    needsFirstLoginSelection,
    savingLanguage,
    t,
    setLanguage,
    skipFirstLoginSelection,
  } = useCandidateLanguage();

  const [pickedCode, setPickedCode] = useState(language || 'en');

  if (!needsFirstLoginSelection) return null;

  const handleConfirm = async () => {
    await setLanguage(pickedCode);
  };

  return (
    <Modal
      isOpen={needsFirstLoginSelection}
      onClose={skipFirstLoginSelection}
      title={t('langModalTitle')}
      subtitle={t('langModalSubtitle')}
      size="lg"
    >
      <div className="space-y-4">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3 py-1 text-[11px] font-bold text-[#0E76A8]">
          <Languages className="h-3.5 w-3.5" />
          <span>{t('langModalBadge')}</span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {CANDIDATE_PORTAL_LANGUAGES.map((lang) => {
            const selected = pickedCode === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                dir={lang.dir}
                onClick={() => setPickedCode(lang.code)}
                className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                  selected
                    ? 'border-[#159BD7] bg-[#EAF7FF] text-[#16324F] ring-2 ring-[#159BD7]/30'
                    : 'border-[#E5EAF0] bg-white text-[#334155] hover:border-[#159BD7]/50 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-[#16324F]">{lang.nativeName}</div>
                  <div className="truncate text-[11px] text-[#64748B]">{lang.name}</div>
                </div>
                {selected && (
                  <span className="ml-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#159BD7] text-white">
                    <Check className="h-3 w-3" />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <p className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
          <Globe className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
          <span>{t('langModalHint')}</span>
        </p>

        <div className="flex flex-col-reverse gap-2 border-t border-[#E5EAF0] pt-3 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={savingLanguage}
            onClick={skipFirstLoginSelection}
          >
            {t('langModalSkip')}
          </Button>
          <Button
            type="button"
            variant="cta"
            size="md"
            disabled={savingLanguage}
            onClick={handleConfirm}
          >
            {savingLanguage ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> {t('btnSaving')}
              </>
            ) : (
              <>
                {t('langModalSave')} ({getPortalLanguageMeta(pickedCode).nativeName})
              </>
            )}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
