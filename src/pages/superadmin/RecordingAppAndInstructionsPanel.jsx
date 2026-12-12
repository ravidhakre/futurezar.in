import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Eye,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Loader2,
  Plus,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import {
  INSTRUCTION_CATEGORIES,
  SUPPORTED_LANGUAGES,
  getLanguageMeta,
} from '../../data/indianLanguages';
import {
  DEFAULT_RECORDING_APP_CONFIG,
  RECORDING_APP_STATUSES,
  STARTER_BILINGUAL_GUIDES,
  getAvailableLanguagesForInstruction,
  getDeviceDownloadOptions,
  hasCompletedTranslation,
  resolveInstructionForLanguage,
  saveRecordingAppSettings,
  saveRecordingInstruction,
  setRecordingInstructionStatus,
} from '../../services/recordingAppAndInstructionsService';

// ============================================================================
// A. SUPER ADMIN — EXTERNAL RECORDING APP SETTINGS
// ============================================================================
export function RecordingAppSettingsPanel({ appConfig = null, onNotify }) {
  const [form, setForm] = useState({ ...DEFAULT_RECORDING_APP_CONFIG, ...(appConfig || {}) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (appConfig) {
      setForm({ ...DEFAULT_RECORDING_APP_CONFIG, ...appConfig });
    }
  }, [appConfig]);

  const androidPreview = useMemo(
    () => getDeviceDownloadOptions(form, { deviceType: 'Android' }),
    [form]
  );
  const iosPreview = useMemo(
    () => getDeviceDownloadOptions(form, { deviceType: 'iPhone' }),
    [form]
  );

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await saveRecordingAppSettings(form);
      onNotify?.('External Recording App settings saved and synced live to all candidate portals.');
    } catch (err) {
      setError(err?.message || 'Unable to save recording app settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
          <Smartphone className="h-3.5 w-3.5 text-[#159BD7]" /> External Recording App Distribution
        </span>
        <h1 className="mt-2 font-display text-2xl font-extrabold">Recording App Settings</h1>
        <p className="mt-1 max-w-2xl text-xs text-slate-300">
          Configure official HTTPS download links, app version, minimum supported version, and release notes. Candidates only see links matching their registered device (Android vs iPhone). Never upload APK files to Firestore.
        </p>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <form onSubmit={handleSave} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">App Display Name</label>
                <input
                  type="text"
                  value={form.appName}
                  onChange={(e) => setForm((f) => ({ ...f, appName: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2.5 text-xs text-[#16324F]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Availability Status</label>
                <select
                  value={form.availabilityStatus}
                  onChange={(e) => setForm((f) => ({ ...f, availabilityStatus: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2.5 text-xs text-[#16324F]"
                >
                  {RECORDING_APP_STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Current App Version</label>
                <input
                  type="text"
                  placeholder="e.g., 2.4.1"
                  value={form.appVersion}
                  onChange={(e) => setForm((f) => ({ ...f, appVersion: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2.5 text-xs text-[#16324F]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Minimum Supported Version</label>
                <input
                  type="text"
                  placeholder="e.g., 2.2.0"
                  value={form.minSupportedVersion}
                  onChange={(e) => setForm((f) => ({ ...f, minSupportedVersion: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2.5 text-xs text-[#16324F]"
                />
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div className="font-bold text-[#16324F]">Official HTTPS Download Links (Leave Blank If Not Live Yet)</div>
              <div>
                <label className="mb-1 block font-semibold text-[#475569]">Android Download URL / Official APK Link (HTTPS)</label>
                <input
                  type="url"
                  placeholder="https://..."
                  value={form.androidDownloadUrl}
                  onChange={(e) => setForm((f) => ({ ...f, androidDownloadUrl: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#475569]">Google Play Store URL (Optional, HTTPS)</label>
                <input
                  type="url"
                  placeholder="https://play.google.com/store/apps/details?id=..."
                  value={form.googlePlayUrl}
                  onChange={(e) => setForm((f) => ({ ...f, googlePlayUrl: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#475569]">Apple App Store URL (iPhone / iOS, HTTPS)</label>
                <input
                  type="url"
                  placeholder="https://apps.apple.com/..."
                  value={form.appleAppStoreUrl}
                  onChange={(e) => setForm((f) => ({ ...f, appleAppStoreUrl: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Download &amp; Installation Instructions</label>
              <textarea
                rows={3}
                value={form.downloadInstructions}
                onChange={(e) => setForm((f) => ({ ...f, downloadInstructions: e.target.value }))}
                placeholder="Provide official installation instructions shown alongside the download button..."
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F]"
              />
            </div>

            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Release Notes</label>
              <textarea
                rows={3}
                value={form.releaseNotes}
                onChange={(e) => setForm((f) => ({ ...f, releaseNotes: e.target.value }))}
                placeholder="What changed in this version..."
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F]"
              />
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="cta" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Save &amp; Sync Recording App Settings
              </Button>
            </div>
          </form>
        </Card>

        {/* Live Device-Aware Candidate Preview */}
        <Card className="space-y-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#16324F]">Candidate Device Preview</h2>
            <p className="text-xs text-[#64748B]">
              Exactly what candidates see based on their registered phone.
            </p>
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#16324F]">Android Candidate View</span>
              <Badge variant={androidPreview.options.length > 0 ? 'success' : 'warning'}>
                {androidPreview.options.length > 0 ? `${androidPreview.options.length} Link(s)` : 'Coming Soon'}
              </Badge>
            </div>
            {androidPreview.options.length > 0 ? (
              <div className="mt-2.5 space-y-1.5">
                {androidPreview.options.map((opt) => (
                  <div key={opt.id} className="flex items-center justify-between rounded-lg bg-white px-2.5 py-2 border border-[#E5EAF0]">
                    <span className="font-semibold text-[#16324F]">{opt.label}</span>
                    <ExternalLink className="h-3.5 w-3.5 text-[#159BD7]" />
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[#64748B]">{androidPreview.message}</p>
            )}
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#16324F]">iPhone (iOS) Candidate View</span>
              <Badge variant={iosPreview.options.length > 0 ? 'success' : 'warning'}>
                {iosPreview.options.length > 0 ? `${iosPreview.options.length} Link(s)` : 'Coming Soon'}
              </Badge>
            </div>
            {iosPreview.options.length > 0 ? (
              <div className="mt-2.5 space-y-1.5">
                {iosPreview.options.map((opt) => (
                  <div key={opt.id} className="flex items-center justify-between rounded-lg bg-white px-2.5 py-2 border border-[#E5EAF0]">
                    <span className="font-semibold text-[#16324F]">{opt.label}</span>
                    <ExternalLink className="h-3.5 w-3.5 text-[#159BD7]" />
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[#64748B]">{iosPreview.message}</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

// ============================================================================
// B. SUPER ADMIN — INSTRUCTION & TUTORIAL MANAGEMENT (22 INDIAN LANGUAGES + EN)
// ============================================================================
function createEmptyEditorState() {
  return {
    id: null,
    category: INSTRUCTION_CATEGORIES[0],
    orderIndex: 1,
    status: 'DRAFT',
    imageUrlsText: '',
    videoLinks: [{ title: '', url: '' }],
    translations: {
      en: { title: '', summary: '', stepsText: '' },
      hi: { title: '', summary: '', stepsText: '' },
    },
  };
}

export function InstructionManagementPanel({ instructions = [], onNotify }) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editor, setEditor] = useState(createEmptyEditorState);
  const [activeLang, setActiveLang] = useState('en');
  const [previewInstruction, setPreviewInstruction] = useState(null);
  const [previewLang, setPreviewLang] = useState('en');
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState('');

  const openNew = () => {
    setEditor(createEmptyEditorState());
    setActiveLang('en');
    setError('');
    setEditorOpen(true);
  };

  const openEdit = (inst) => {
    const translations = {};
    for (const lang of SUPPORTED_LANGUAGES) {
      const existing = inst.translations?.[lang.code];
      if (existing) {
        translations[lang.code] = {
          title: existing.title || '',
          summary: existing.summary || '',
          stepsText: Array.isArray(existing.steps) ? existing.steps.join('\n') : '',
        };
      }
    }
    setEditor({
      id: inst.id,
      category: inst.category || INSTRUCTION_CATEGORIES[0],
      orderIndex: inst.orderIndex || 1,
      status: inst.status || 'DRAFT',
      imageUrlsText: Array.isArray(inst.imageUrls) ? inst.imageUrls.join('\n') : '',
      videoLinks:
        Array.isArray(inst.videoTutorialLinks) && inst.videoTutorialLinks.length > 0
          ? inst.videoTutorialLinks.map((v) => ({ title: v.title || '', url: v.url || '' }))
          : [{ title: '', url: '' }],
      translations,
    });
    setActiveLang('en');
    setError('');
    setEditorOpen(true);
  };

  const activeTranslation = editor.translations[activeLang] || { title: '', summary: '', stepsText: '' };
  const activeLangMeta = getLanguageMeta(activeLang);

  const updateTranslationField = (field, value) => {
    setEditor((prev) => ({
      ...prev,
      translations: {
        ...prev.translations,
        [activeLang]: {
          ...(prev.translations[activeLang] || { title: '', summary: '', stepsText: '' }),
          [field]: value,
        },
      },
    }));
  };

  const handleSave = async (overrideStatus = null) => {
    setSaving(true);
    setError('');
    try {
      const imageUrls = String(editor.imageUrlsText || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      await saveRecordingInstruction({
        id: editor.id,
        category: editor.category,
        orderIndex: editor.orderIndex,
        status: overrideStatus || editor.status,
        imageUrls,
        videoTutorialLinks: editor.videoLinks.filter((v) => v.url.trim()),
        translations: editor.translations,
      });
      onNotify?.(
        overrideStatus === 'PUBLISHED'
          ? 'Instruction published live to Candidate Portal!'
          : 'Instruction saved.'
      );
      setEditorOpen(false);
    } catch (err) {
      setError(err?.message || 'Unable to save instruction.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (inst, nextStatus) => {
    try {
      await setRecordingInstructionStatus(inst.id, nextStatus);
      onNotify?.(`Instruction status changed to ${nextStatus}.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to change status.');
    }
  };

  const handleSeedStarterGuides = async () => {
    setSeeding(true);
    try {
      for (const guide of STARTER_BILINGUAL_GUIDES) {
        await saveRecordingInstruction(guide);
      }
      onNotify?.('Published 2 bilingual (English + Hindi) starter recording guides to Firestore.');
    } catch (err) {
      onNotify?.(err?.message || 'Unable to create starter guides.');
    } finally {
      setSeeding(false);
    }
  };

  const resolvedPreview = useMemo(() => {
    if (!previewInstruction) return null;
    return resolveInstructionForLanguage(previewInstruction, previewLang);
  }, [previewInstruction, previewLang]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-3xl bg-[#16324F] p-6 text-white shadow-card sm:flex-row sm:items-center">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
            <Globe className="h-3.5 w-3.5 text-[#159BD7]" /> English + All 22 Scheduled Languages of India (Urdu RTL Ready)
          </span>
          <h1 className="mt-2 font-display text-2xl font-extrabold">Instruction &amp; Tutorial Management</h1>
          <p className="mt-1 max-w-2xl text-xs text-slate-300">
            Create step-by-step recording guides, attach tutorial images and video links, translate across all 22 Indian languages, preview RTL/LTR layouts, and publish live to every candidate.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {instructions.length === 0 && (
            <Button variant="outlineLight" size="sm" onClick={handleSeedStarterGuides} disabled={seeding}>
              {seeding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Create Starter Guides (EN + HI)
            </Button>
          )}
          <Button variant="cta" size="sm" onClick={openNew}>
            <Plus className="h-4 w-4" /> New Instruction Guide
          </Button>
        </div>
      </div>

      {/* Instructions List */}
      <Card>
        {instructions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-8 text-center text-xs text-[#64748B]">
            No recording instructions published yet. Click <strong>New Instruction Guide</strong> or <strong>Create Starter Guides (EN + HI)</strong> to publish guides live to candidates.
          </div>
        ) : (
          <div className="space-y-3">
            {instructions.map((inst) => {
              const langs = getAvailableLanguagesForInstruction(inst);
              const title =
                inst.translations?.en?.title ||
                inst.translations?.hi?.title ||
                Object.values(inst.translations || {})[0]?.title ||
                inst.category;
              return (
                <div
                  key={inst.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="info">{inst.category}</Badge>
                      <Badge
                        variant={
                          inst.status === 'PUBLISHED'
                            ? 'success'
                            : inst.status === 'ARCHIVED'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {inst.status}
                      </Badge>
                      <span className="text-[11px] text-[#64748B]">Order #{inst.orderIndex || 1}</span>
                    </div>
                    <h3 className="mt-1.5 font-display text-sm font-bold text-[#16324F]">{title}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                      <span>
                        Translations ({langs.length}/{SUPPORTED_LANGUAGES.length}):{' '}
                        <strong className="text-[#16324F]">
                          {langs.map((c) => getLanguageMeta(c).name).join(', ') || 'None'}
                        </strong>
                      </span>
                      {inst.imageUrls?.length > 0 && <span>• {inst.imageUrls.length} image(s)</span>}
                      {inst.videoTutorialLinks?.length > 0 && <span>• {inst.videoTutorialLinks.length} video(s)</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setPreviewInstruction(inst);
                        setPreviewLang('en');
                      }}
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </Button>
                    <Button size="sm" variant="primary" onClick={() => openEdit(inst)}>
                      Edit
                    </Button>
                    {inst.status !== 'PUBLISHED' && (
                      <Button size="sm" variant="cta" onClick={() => handleStatusChange(inst, 'PUBLISHED')}>
                        <Send className="h-3.5 w-3.5" /> Publish
                      </Button>
                    )}
                    {inst.status !== 'ARCHIVED' && (
                      <Button size="sm" variant="ghost" onClick={() => handleStatusChange(inst, 'ARCHIVED')}>
                        <Archive className="h-3.5 w-3.5" /> Archive
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Instruction Editor Modal */}
      <Modal
        isOpen={editorOpen}
        onClose={() => !saving && setEditorOpen(false)}
        title={editor.id ? 'Edit Recording Instruction' : 'Create Recording Instruction'}
        size="xl"
      >
        <div className="space-y-4 text-xs">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-medium text-rose-800">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Category</label>
              <select
                value={editor.category}
                onChange={(e) => setEditor((p) => ({ ...p, category: e.target.value }))}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
              >
                {INSTRUCTION_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Display Order</label>
              <input
                type="number"
                min="1"
                value={editor.orderIndex}
                onChange={(e) => setEditor((p) => ({ ...p, orderIndex: e.target.value }))}
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Status</label>
              <select
                value={editor.status}
                onChange={(e) => setEditor((p) => ({ ...p, status: e.target.value }))}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="PUBLISHED">PUBLISHED</option>
                <option value="ARCHIVED">ARCHIVED</option>
              </select>
            </div>
          </div>

          {/* Language Selector Grid (English + 22 Scheduled Languages) */}
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-bold text-[#16324F]">
                Select Language to Edit (English + 22 Scheduled Languages of India)
              </span>
              <Badge variant={activeLangMeta.dir === 'rtl' ? 'warning' : 'info'}>
                {activeLangMeta.name} ({activeLangMeta.nativeName}) • {activeLangMeta.dir.toUpperCase()}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1">
              {SUPPORTED_LANGUAGES.map((lang) => {
                const entry = editor.translations[lang.code];
                const filled = hasCompletedTranslation(
                  entry
                    ? {
                        title: entry.title,
                        summary: entry.summary,
                        steps: String(entry.stepsText || '').split('\n').filter(Boolean),
                      }
                    : null
                );
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => setActiveLang(lang.code)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      activeLang === lang.code
                        ? 'bg-[#16324F] text-white'
                        : filled
                          ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7]'
                    }`}
                  >
                    {lang.name} {filled ? '✓' : ''}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 space-y-2.5" dir={activeLangMeta.dir}>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]" dir="ltr">
                  Title ({activeLangMeta.name} — {activeLangMeta.nativeName})
                </label>
                <input
                  type="text"
                  value={activeTranslation.title}
                  onChange={(e) => updateTranslationField('title', e.target.value)}
                  placeholder={`Enter guide title in ${activeLangMeta.name}...`}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]" dir="ltr">
                  Short Summary ({activeLangMeta.name})
                </label>
                <input
                  type="text"
                  value={activeTranslation.summary}
                  onChange={(e) => updateTranslationField('summary', e.target.value)}
                  placeholder={`Short overview in ${activeLangMeta.name}...`}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]" dir="ltr">
                  Step-by-Step Instructions — One step per line ({activeLangMeta.name})
                </label>
                <textarea
                  rows={5}
                  value={activeTranslation.stepsText}
                  onChange={(e) => updateTranslationField('stepsText', e.target.value)}
                  placeholder={'Step 1...\nStep 2...\nStep 3...'}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
                />
              </div>
            </div>
          </div>

          {/* Media URLs (HTTPS Only — Zero Firebase Storage Uploads) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 flex items-center gap-1.5 font-semibold text-[#16324F]">
                <ImageIcon className="h-3.5 w-3.5 text-[#159BD7]" /> Reference Image URLs (Optional, 1 HTTPS URL per line)
              </label>
              <textarea
                rows={3}
                value={editor.imageUrlsText}
                onChange={(e) => setEditor((p) => ({ ...p, imageUrlsText: e.target.value }))}
                placeholder="https://..."
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="flex items-center gap-1.5 font-semibold text-[#16324F]">
                  <Video className="h-3.5 w-3.5 text-[#159BD7]" /> Video Tutorial Links (Optional, HTTPS)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setEditor((p) => ({ ...p, videoLinks: [...p.videoLinks, { title: '', url: '' }] }))
                  }
                  className="text-[11px] font-semibold text-[#159BD7] hover:underline"
                >
                  + Add Video
                </button>
              </div>
              <div className="space-y-2">
                {editor.videoLinks.map((vid, idx) => (
                  <div key={idx} className="flex gap-1.5">
                    <input
                      type="text"
                      placeholder="Video title"
                      value={vid.title}
                      onChange={(e) =>
                        setEditor((p) => ({
                          ...p,
                          videoLinks: p.videoLinks.map((v, i) => (i === idx ? { ...v, title: e.target.value } : v)),
                        }))
                      }
                      className="w-1/3 rounded-xl border border-[#E5EAF0] px-2.5 py-1.5"
                    />
                    <input
                      type="url"
                      placeholder="https://youtube.com/..."
                      value={vid.url}
                      onChange={(e) =>
                        setEditor((p) => ({
                          ...p,
                          videoLinks: p.videoLinks.map((v, i) => (i === idx ? { ...v, url: e.target.value } : v)),
                        }))
                      }
                      className="flex-1 rounded-xl border border-[#E5EAF0] px-2.5 py-1.5"
                    />
                    {editor.videoLinks.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditor((p) => ({
                            ...p,
                            videoLinks: p.videoLinks.filter((_, i) => i !== idx),
                          }))
                        }
                        className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-[#E5EAF0] pt-3">
            <Button variant="outline" size="sm" onClick={() => setEditorOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={() => handleSave()} disabled={saving}>
              Save as {editor.status}
            </Button>
            <Button variant="cta" size="sm" onClick={() => handleSave('PUBLISHED')} disabled={saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Save &amp; Publish Live
            </Button>
          </div>
        </div>
      </Modal>

      {/* Live Multi-Language / Urdu RTL Preview Modal */}
      <Modal
        isOpen={Boolean(previewInstruction)}
        onClose={() => setPreviewInstruction(null)}
        title="Candidate Instruction Preview"
        size="lg"
      >
        {previewInstruction && resolvedPreview && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <span className="font-semibold text-[#16324F]">Test Language &amp; Script Direction:</span>
              <select
                value={previewLang}
                onChange={(e) => setPreviewLang(e.target.value)}
                className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName}) {l.dir === 'rtl' ? '— RTL' : ''}
                  </option>
                ))}
              </select>
            </div>

            {resolvedPreview.isAvailable ? (
              <div
                dir={resolvedPreview.dir}
                className={`rounded-2xl border border-[#E5EAF0] bg-white p-5 ${
                  resolvedPreview.dir === 'rtl' ? 'text-right' : 'text-left'
                }`}
              >
                <div className="mb-2 flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#159BD7]" />
                  <span className="font-semibold text-[#159BD7]">{previewInstruction.category}</span>
                </div>
                <h3 className="font-display text-lg font-bold text-[#16324F]">{resolvedPreview.content.title}</h3>
                {resolvedPreview.content.summary && (
                  <p className="mt-1.5 text-[#475569]">{resolvedPreview.content.summary}</p>
                )}
                <ol className="mt-4 list-decimal space-y-2 ps-5 text-[#16324F]">
                  {resolvedPreview.content.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                <div className="font-bold">{resolvedPreview.unavailableMessage}</div>
                <p className="mt-1 text-[11px]">
                  Candidates will explicitly see this unavailable notice — English is never falsely shown as a {resolvedPreview.language.name} translation.
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
