import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Info,
  PlayCircle,
  Smartphone,
  User,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import {
  SUPPORTED_LANGUAGES,
  getLanguageMeta,
  isValidLanguageCode,
} from '../../../data/indianLanguages';
import {
  DEFAULT_RECORDING_APP_CONFIG,
  getDeviceDownloadOptions,
  getSavedLocalLanguagePreference,
  resolveInstructionForLanguage,
  saveCandidateLanguagePreference,
} from '../../../services/recordingAppAndInstructionsService';

export default function CandidateRecordingAppPage({
  authUid,
  profile,
  appConfig = null,
  instructions = [],
  onNavigate,
}) {
  const initialLang = useMemo(() => {
    if (profile?.preferredLanguage && isValidLanguageCode(profile.preferredLanguage)) {
      return profile.preferredLanguage;
    }
    return getSavedLocalLanguagePreference();
  }, [profile?.preferredLanguage]);

  const [selectedLang, setSelectedLang] = useState(initialLang);
  const [savingLang, setSavingLang] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [showEnglishRefIds, setShowEnglishRefIds] = useState({});

  useEffect(() => {
    if (profile?.preferredLanguage && isValidLanguageCode(profile.preferredLanguage)) {
      setSelectedLang(profile.preferredLanguage);
    }
  }, [profile?.preferredLanguage]);

  const cfg = useMemo(
    () => ({ ...DEFAULT_RECORDING_APP_CONFIG, ...(appConfig || {}) }),
    [appConfig]
  );

  const deviceDownload = useMemo(
    () => getDeviceDownloadOptions(cfg, profile?.recordingDevice),
    [cfg, profile?.recordingDevice]
  );

  const langMeta = useMemo(() => getLanguageMeta(selectedLang), [selectedLang]);

  const publishedInstructions = useMemo(() => {
    return (instructions || [])
      .filter((inst) => String(inst.status || '').toUpperCase() === 'PUBLISHED')
      .sort((a, b) => Number(a.orderIndex || 999) - Number(b.orderIndex || 999));
  }, [instructions]);

  const categories = useMemo(
    () => Array.from(new Set(publishedInstructions.map((i) => i.category).filter(Boolean))),
    [publishedInstructions]
  );

  const filteredInstructions = useMemo(() => {
    if (selectedCategory === 'ALL') return publishedInstructions;
    return publishedInstructions.filter((i) => i.category === selectedCategory);
  }, [publishedInstructions, selectedCategory]);

  const handleLanguageChange = async (nextCode) => {
    setSelectedLang(nextCode);
    setSavingLang(true);
    try {
      await saveCandidateLanguagePreference(authUid, nextCode);
    } catch {
      // LocalStorage preference already persisted even if offline
    } finally {
      setSavingLang(false);
    }
  };

  const toggleEnglishRef = (id) => {
    setShowEnglishRefIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const registeredDeviceLabel = profile?.recordingDevice
    ? [
        profile.recordingDevice.deviceType || profile.recordingDevice.platform,
        profile.recordingDevice.brand,
        profile.recordingDevice.model || profile.recordingDevice.customModel,
      ]
        .filter(Boolean)
        .join(' • ')
    : 'Not set in profile';

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
              <Smartphone className="h-3.5 w-3.5 text-[#159BD7]" /> External Recording App &amp; Guides
            </span>
            <h1 className="mt-2 font-display text-2xl font-extrabold sm:text-3xl">
              Recording App &amp; Instructions
            </h1>
            <p className="mt-1 max-w-2xl text-xs text-slate-300">
              Videos are recorded using our separate external mobile recording app — not inside this web portal. Download the official app for your registered phone and read step-by-step instructions in your preferred Indian language.
            </p>
          </div>
          <div className="rounded-2xl border border-white/15 bg-white/10 px-4 py-3 text-xs">
            <div className="text-[11px] text-slate-300">Your Registered Device</div>
            <div className="mt-0.5 font-bold text-white">{registeredDeviceLabel}</div>
            <button
              type="button"
              onClick={() => onNavigate?.('/candidate/profile')}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#7DD3FC] hover:underline"
            >
              <User className="h-3 w-3" /> Update Device in My Profile
            </button>
          </div>
        </div>
      </div>

      {/* External Recording App Download Card (Device-Filtered) */}
      <Card>
        <div className="flex flex-col justify-between gap-4 border-b border-[#E5EAF0] pb-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-[#16324F]">{cfg.appName}</h2>
              <Badge
                variant={
                  cfg.availabilityStatus === 'AVAILABLE'
                    ? 'success'
                    : cfg.availabilityStatus === 'MAINTENANCE'
                      ? 'danger'
                      : 'warning'
                }
              >
                {cfg.availabilityStatus === 'AVAILABLE'
                  ? 'Available'
                  : cfg.availabilityStatus === 'MAINTENANCE'
                    ? 'Maintenance'
                    : 'Coming Soon'}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap gap-3 text-xs text-[#64748B]">
              <span>
                Latest Version: <strong className="text-[#16324F]">{cfg.appVersion || 'Not published yet'}</strong>
              </span>
              {cfg.minSupportedVersion && (
                <span>
                  Minimum Supported: <strong className="text-[#16324F]">{cfg.minSupportedVersion}</strong>
                </span>
              )}
              <span>
                Showing links for:{' '}
                <strong className="text-[#16324F]">
                  {deviceDownload.platform === 'ANDROID'
                    ? 'Android Device'
                    : deviceDownload.platform === 'IOS'
                      ? 'Apple iPhone (iOS)'
                      : 'Device not set'}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="mt-4">
          {deviceDownload.options.length > 0 ? (
            <div className="flex flex-wrap gap-3">
              {deviceDownload.options.map((opt) => (
                <a
                  key={opt.id}
                  href={opt.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-xs font-bold transition-all ${
                    opt.primary
                      ? 'bg-[#FF8A35] text-white shadow-sm hover:bg-[#e57623]'
                      : 'border border-[#159BD7] bg-[#EAF7FF] text-[#16324F] hover:bg-[#d8f1ff]'
                  }`}
                >
                  <Download className="h-4 w-4" />
                  {opt.label}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ))}
            </div>
          ) : (
            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 sm:flex-row sm:items-center">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-bold">{deviceDownload.message || 'Download link coming soon'}</div>
                  <p className="mt-0.5 text-[11px] text-amber-800">
                    Official download links appear here automatically in real time as soon as FutureZar publishes them for your device.
                  </p>
                </div>
              </div>
              {deviceDownload.needsDeviceProfile && (
                <Button size="sm" variant="primary" onClick={() => onNavigate?.('/candidate/profile')}>
                  Set Device Now
                </Button>
              )}
            </div>
          )}
        </div>

        {(cfg.downloadInstructions || cfg.releaseNotes) && (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {cfg.downloadInstructions && (
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-xs">
                <div className="font-bold text-[#16324F]">Download &amp; Installation Instructions</div>
                <p className="mt-1.5 whitespace-pre-line text-[#475569]">{cfg.downloadInstructions}</p>
              </div>
            )}
            {cfg.releaseNotes && (
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-xs">
                <div className="font-bold text-[#16324F]">Release Notes</div>
                <p className="mt-1.5 whitespace-pre-line text-[#475569]">{cfg.releaseNotes}</p>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* 22 Scheduled Languages Selector & Category Filter */}
      <Card>
        <div className="flex flex-col justify-between gap-4 border-b border-[#E5EAF0] pb-4 md:flex-row md:items-center">
          <div>
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#159BD7]" />
              <h2 className="font-display text-lg font-bold text-[#16324F]">
                Recording Instructions &amp; Tutorials
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Choose from English or all 22 Scheduled Languages of India. Your preference is saved automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="candidate-lang-select" className="text-xs font-semibold text-[#16324F]">
              Language:
            </label>
            <select
              id="candidate-lang-select"
              value={selectedLang}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.name} ({lang.nativeName}){lang.dir === 'rtl' ? ' — RTL' : ''}
                </option>
              ))}
            </select>
            {savingLang && <span className="text-[11px] text-[#159BD7]">Saving...</span>}
          </div>
        </div>

        {/* Category Filter Pills */}
        {categories.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                selectedCategory === 'ALL'
                  ? 'bg-[#159BD7] text-white'
                  : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F]'
              }`}
            >
              All Topics ({publishedInstructions.length})
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  selectedCategory === cat
                    ? 'bg-[#159BD7] text-white'
                    : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        {/* Instruction Cards */}
        <div className="mt-5 space-y-4">
          {filteredInstructions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-8 text-center text-xs text-[#64748B]">
              No recording instructions have been published yet. Guides published by FutureZar will appear here automatically without refreshing.
            </div>
          ) : (
            filteredInstructions.map((inst) => {
              const resolved = resolveInstructionForLanguage(inst, selectedLang);
              const showEnRef = Boolean(showEnglishRefIds[inst.id]);

              return (
                <div
                  key={inst.id}
                  className="rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
                    <div className="flex items-center gap-2">
                      <BookOpen className="h-4 w-4 text-[#159BD7]" />
                      <span className="text-xs font-bold text-[#159BD7]">{inst.category}</span>
                    </div>
                    <Badge variant={resolved.isAvailable ? 'success' : 'warning'}>
                      {resolved.isAvailable
                        ? `${langMeta.name} (${langMeta.nativeName})`
                        : `${langMeta.name} translation pending`}
                    </Badge>
                  </div>

                  {resolved.isAvailable ? (
                    <div
                      dir={resolved.dir}
                      className={`mt-4 ${resolved.dir === 'rtl' ? 'text-right' : 'text-left'}`}
                    >
                      <h3 className="font-display text-base font-bold text-[#16324F]">
                        {resolved.content.title}
                      </h3>
                      {resolved.content.summary && (
                        <p className="mt-1.5 text-xs text-[#475569]">{resolved.content.summary}</p>
                      )}
                      {resolved.content.steps.length > 0 && (
                        <ol className="mt-3.5 space-y-2 text-xs text-[#16324F]">
                          {resolved.content.steps.map((step, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-2.5 rounded-xl bg-[#F8FAFC] px-3.5 py-2.5"
                            >
                              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#159BD7]/15 text-[11px] font-bold text-[#159BD7]">
                                {idx + 1}
                              </span>
                              <span className="leading-relaxed">{step}</span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 space-y-3">
                      <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 sm:flex-row sm:items-center">
                        <div className="flex items-start gap-2">
                          <Info className="mt-0.5 h-4 w-4 shrink-0" />
                          <div>
                            <div className="font-bold">{resolved.unavailableMessage}</div>
                            <p className="mt-0.5 text-[11px] text-amber-800">
                              We do not display English as a translated {langMeta.name} guide. You may optionally view the original English reference below.
                            </p>
                          </div>
                        </div>
                        {resolved.englishReference && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => toggleEnglishRef(inst.id)}
                          >
                            {showEnRef ? 'Hide English Reference' : 'View English Reference'}
                          </Button>
                        )}
                      </div>

                      {showEnRef && resolved.englishReference && (
                        <div
                          dir="ltr"
                          className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-xs text-[#16324F]"
                        >
                          <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                            Original English Reference (Not a {langMeta.name} translation)
                          </div>
                          <h4 className="font-display text-sm font-bold">{resolved.englishReference.title}</h4>
                          {resolved.englishReference.summary && (
                            <p className="mt-1 text-[#475569]">{resolved.englishReference.summary}</p>
                          )}
                          {resolved.englishReference.steps.length > 0 && (
                            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[#334155]">
                              {resolved.englishReference.steps.map((step, i) => (
                                <li key={i}>{step}</li>
                              ))}
                            </ol>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Reference Images & Video Tutorials */}
                  {(inst.imageUrls?.length > 0 || inst.videoTutorialLinks?.length > 0) && (
                    <div className="mt-4 space-y-3 border-t border-[#E5EAF0] pt-4">
                      {inst.imageUrls?.length > 0 && (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {inst.imageUrls.map((url, idx) => (
                            <a
                              key={idx}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="overflow-hidden rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] block"
                            >
                              <img
                                src={url}
                                alt={`${inst.category} guide ${idx + 1}`}
                                className="h-44 w-full object-cover"
                                loading="lazy"
                              />
                            </a>
                          ))}
                        </div>
                      )}

                      {inst.videoTutorialLinks?.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {inst.videoTutorialLinks.map((vid, idx) => (
                            <a
                              key={idx}
                              href={vid.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] px-3.5 py-2 text-xs font-semibold text-[#16324F] hover:bg-[#d8f1ff]"
                            >
                              <PlayCircle className="h-4 w-4 text-[#159BD7]" />
                              {vid.title || 'Watch Video Tutorial'}
                              <ExternalLink className="h-3 w-3 text-[#64748B]" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Card>
    </div>
  );
}
