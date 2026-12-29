import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Eye,
  Globe,
  GripVertical,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mail,
  Monitor,
  Palette,
  Paintbrush,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Shield,
  Smartphone,
  Sparkles,
  Trash2,
  Type,
  UploadCloud,
  X,
} from 'lucide-react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import {
  DEFAULT_EMAIL_DESIGN_THEME,
  FONT_FAMILY_OPTIONS,
  fetchAllTemplateDesignSummaries,
  fetchTemplateDesignRecord,
  generateSampleVariablesForTemplate,
  getAllCatalogTemplates,
  getTemplateAvailableVariables,
  publishTemplateDesign,
  renderEmailTemplateWithDesign,
  restoreTemplateDesignVersion,
  saveTemplateDesignDraft,
  sendTemplateTestEmail,
  validateTemplateOverrideSafety,
} from '../../services/emailTemplateStudioService';

const BLOCK_TYPES = [
  { type: 'heading', label: 'Heading' },
  { type: 'paragraph', label: 'Paragraph' },
  { type: 'callout', label: 'Callout Box' },
  { type: 'button', label: 'CTA Button' },
  { type: 'image', label: 'Image Banner' },
  { type: 'security_notice', label: 'Security Note' },
  { type: 'divider', label: 'Divider' },
];

function createEmptyVariant() {
  return {
    enabled: false,
    subject: '',
    badge: '',
    heading: '',
    introParagraph: '',
    ctaLabel: '',
    ctaUrl: '',
    footerNote: '',
    useCustomBlocksOnly: false,
    blocks: [],
  };
}

function createInitialDesignState(existingDesign = null) {
  const theme = {
    ...DEFAULT_EMAIL_DESIGN_THEME,
    ...(existingDesign?.theme || {}),
    socialLinks: Array.isArray(existingDesign?.theme?.socialLinks)
      ? existingDesign.theme.socialLinks.map((s) => ({ ...s }))
      : [],
  };
  const en = { ...createEmptyVariant(), ...(existingDesign?.variants?.en || {}) };
  const hi = { ...createEmptyVariant(), ...(existingDesign?.variants?.hi || {}) };
  return { theme, variants: { en, hi } };
}

function ColorPickerField({ label, value, onChange, disabled }) {
  return (
    <label className="flex flex-col gap-1 text-[11px]">
      <span className="font-semibold text-[#475569]">{label}</span>
      <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1">
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value || '') ? value : '#159BD7'}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
        />
        <input
          type="text"
          value={value || ''}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="w-full min-w-0 font-mono text-[11px] text-[#16324F] focus:outline-none"
          maxLength={7}
        />
      </div>
    </label>
  );
}

/**
 * Full-Design Sandboxed Email Preview Modal + Visual Design Studio
 * Works seamlessly across all 41 FutureZar email templates.
 */
export default function EmailTemplateStudio({
  disabledTemplates = [],
  onToggleTemplate,
  isSuperAdmin = false,
  onNotify,
}) {
  const catalogList = useMemo(() => getAllCatalogTemplates(), []);
  const [summaries, setSummaries] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  // Active modal state: null | { mode: 'preview' | 'edit', templateKey }
  const [activeStudio, setActiveStudio] = useState(null);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [studioRecord, setStudioRecord] = useState(null);

  // Preview & Editor controls
  const [previewLang, setPreviewLang] = useState('en');
  const [previewViewport, setPreviewViewport] = useState('desktop'); // desktop | mobile
  const [previewFormat, setPreviewFormat] = useState('html'); // html | text
  const [previewSource, setPreviewSource] = useState('draft'); // draft | published | default

  // Visual Editor state
  const [editorTab, setEditorTab] = useState('content'); // content | design | versions | test
  const [draftDesign, setDraftDesign] = useState(() => createInitialDesignState());
  const [editorDirty, setEditorDirty] = useState(false);
  const [focusedField, setFocusedField] = useState({ kind: 'introParagraph', blockId: '' });
  const [dragBlockIdx, setDragBlockIdx] = useState(null);

  // Action states
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState(null);

  // Test email state
  const [testToEmail, setTestToEmail] = useState('');
  const [testSending, setTestSending] = useState(false);
  const [testFeedback, setTestFeedback] = useState(null);

  // Archived preview override inside versions tab
  const [archivedPreviewSnapshot, setArchivedPreviewSnapshot] = useState(null);

  const iframeRef = useRef(null);

  const loadSummaries = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await fetchAllTemplateDesignSummaries();
      if (res?.ok && Array.isArray(res.templates)) {
        setSummaries(res.templates);
      }
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadSummaries();
  }, [loadSummaries]);

  const mergedTemplates = useMemo(() => {
    const map = new Map(summaries.map((s) => [s.key, s]));
    return catalogList.map((meta) => ({
      ...meta,
      ...(map.get(meta.key) || {}),
    }));
  }, [catalogList, summaries]);

  const categories = useMemo(() => {
    const set = new Set(mergedTemplates.map((t) => t.category || 'general'));
    return ['ALL', ...Array.from(set).sort()];
  }, [mergedTemplates]);

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedTemplates.filter((t) => {
      if (categoryFilter !== 'ALL' && t.category !== categoryFilter) return false;
      if (!q) return true;
      return `${t.label} ${t.key} ${t.category} ${t.defaultSenderAlias}`.toLowerCase().includes(q);
    });
  }, [mergedTemplates, search, categoryFilter]);

  const openStudioModal = async (templateKey, mode = 'preview') => {
    setActiveStudio({ templateKey, mode });
    setLoadingRecord(true);
    setPreviewLang('en');
    setPreviewViewport('desktop');
    setPreviewFormat('html');
    setEditorTab('content');
    setPublishOpen(false);
    setPublishNote('');
    setTestFeedback(null);
    setArchivedPreviewSnapshot(null);
    setEditorDirty(false);
    try {
      const res = await fetchTemplateDesignRecord(templateKey);
      const rec = res?.record || null;
      setStudioRecord(rec);
      const initialOverride = rec?.draft?.design || rec?.currentPublished?.design || null;
      setDraftDesign(createInitialDesignState(initialOverride));
      setPreviewSource(rec?.draft?.design ? 'draft' : rec?.currentPublished?.design ? 'published' : 'default');
    } finally {
      setLoadingRecord(false);
    }
  };

  const closeStudioModal = () => {
    setActiveStudio(null);
    setStudioRecord(null);
    setArchivedPreviewSnapshot(null);
    setPublishOpen(false);
    setTestFeedback(null);
  };

  const activeMeta = useMemo(
    () => (activeStudio ? mergedTemplates.find((t) => t.key === activeStudio.templateKey) || null : null),
    [activeStudio, mergedTemplates]
  );

  const availableVars = useMemo(
    () => (activeStudio ? getTemplateAvailableVariables(activeStudio.templateKey) : []),
    [activeStudio]
  );

  const sampleVars = useMemo(
    () => (activeStudio ? generateSampleVariablesForTemplate(activeStudio.templateKey) : {}),
    [activeStudio]
  );

  // Determine which design override to render in the live preview iframe
  const effectivePreviewOverride = useMemo(() => {
    if (!activeStudio) return null;
    if (archivedPreviewSnapshot?.design) return archivedPreviewSnapshot.design;
    if (activeStudio.mode === 'edit') return draftDesign;
    if (previewSource === 'draft' && studioRecord?.draft?.design) return studioRecord.draft.design;
    if (previewSource === 'published' && studioRecord?.currentPublished?.design) {
      return studioRecord.currentPublished.design;
    }
    return null;
  }, [activeStudio, archivedPreviewSnapshot, draftDesign, previewSource, studioRecord]);

  const liveSafety = useMemo(() => {
    if (!activeStudio) return { valid: true, errors: [], warnings: [], missingTranslations: [] };
    return validateTemplateOverrideSafety({
      templateKey: activeStudio.templateKey,
      designOverride: activeStudio.mode === 'edit' ? draftDesign : effectivePreviewOverride,
    });
  }, [activeStudio, draftDesign, effectivePreviewOverride]);

  const renderedPreview = useMemo(() => {
    if (!activeStudio) return null;
    try {
      return renderEmailTemplateWithDesign({
        templateKey: activeStudio.templateKey,
        language: previewLang,
        variables: sampleVars,
        designOverride: effectivePreviewOverride,
        isTestPreview: false,
      });
    } catch (err) {
      return {
        subject: 'Preview Error',
        from: 'FutureZar',
        replyTo: 'contact@thefuturezar.ai',
        html: `<div style="padding:24px;font-family:sans-serif;color:#b91c1c;">${err?.message || 'Unable to render preview.'}</div>`,
        text: err?.message || 'Unable to render preview.',
      };
    }
  }, [activeStudio, previewLang, sampleVars, effectivePreviewOverride]);

  // Helpers to mutate draftDesign cleanly
  const updateTheme = (patch) => {
    setDraftDesign((prev) => ({ ...prev, theme: { ...prev.theme, ...patch } }));
    setEditorDirty(true);
  };

  const updateVariant = (lang, patch) => {
    setDraftDesign((prev) => ({
      ...prev,
      variants: {
        ...prev.variants,
        [lang]: { ...(prev.variants[lang] || createEmptyVariant()), ...patch },
      },
    }));
    setEditorDirty(true);
  };

  const currentVariant = draftDesign.variants?.[previewLang] || createEmptyVariant();

  const addContentBlock = (type) => {
    const defaults = {
      heading: { text: previewLang === 'hi' ? 'मुख्य शीर्षक' : 'Section Heading', align: 'left' },
      paragraph: {
        text: previewLang === 'hi' ? 'अपना संदेश यहाँ लिखें...' : 'Write your message here...',
        align: 'left',
      },
      callout: {
        text: previewLang === 'hi' ? 'महत्वपूर्ण सूचना या हाइलाइट' : 'Important highlight or instruction',
        tone: 'info',
        align: 'left',
      },
      button: {
        label: previewLang === 'hi' ? 'डैशबोर्ड खोलें' : 'Open Dashboard',
        url: 'https://www.futurezar.ai',
        align: 'left',
      },
      image: {
        imageUrl: '',
        altText: 'FutureZar Banner',
        url: '',
        align: 'center',
      },
      security_notice: {
        text:
          previewLang === 'hi'
            ? 'सुरक्षा सूचना: अपना पासवर्ड या OTP किसी के साथ साझा न करें।'
            : 'Security reminder: Never share your password or OTP with anyone.',
        align: 'left',
      },
      divider: { text: '', align: 'left' },
    };
    const nextBlock = {
      id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      ...(defaults[type] || {}),
    };
    updateVariant(previewLang, {
      enabled: true,
      blocks: [...(currentVariant.blocks || []), nextBlock],
    });
  };

  const updateBlock = (blockId, patch) => {
    const next = (currentVariant.blocks || []).map((b) => (b.id === blockId ? { ...b, ...patch } : b));
    updateVariant(previewLang, { enabled: true, blocks: next });
  };

  const removeBlock = (blockId) => {
    const next = (currentVariant.blocks || []).filter((b) => b.id !== blockId);
    updateVariant(previewLang, { blocks: next });
  };

  const moveBlock = (fromIdx, toIdx) => {
    const list = [...(currentVariant.blocks || [])];
    if (toIdx < 0 || toIdx >= list.length || fromIdx === toIdx) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    updateVariant(previewLang, { blocks: list });
  };

  const insertVariableToken = (token) => {
    const target = focusedField;
    if (target.kind === 'block' && target.blockId) {
      const blk = (currentVariant.blocks || []).find((b) => b.id === target.blockId);
      if (blk) {
        updateBlock(blk.id, { text: `${blk.text || ''}${blk.text ? ' ' : ''}${token}` });
        return;
      }
    }
    const fieldKey = ['subject', 'badge', 'heading', 'introParagraph', 'ctaLabel', 'footerNote'].includes(target.kind)
      ? target.kind
      : 'introParagraph';
    const curVal = currentVariant[fieldKey] || '';
    updateVariant(previewLang, {
      enabled: true,
      [fieldKey]: `${curVal}${curVal ? ' ' : ''}${token}`,
    });
  };

  const handleSaveDraft = async () => {
    if (!activeStudio || !isSuperAdmin) return;
    setSavingDraft(true);
    try {
      const res = await saveTemplateDesignDraft(activeStudio.templateKey, {
        design: draftDesign,
        language: previewLang,
        note: `Updated ${previewLang.toUpperCase()} draft in Email Design Studio`,
      });
      setStudioRecord(res.record);
      setEditorDirty(false);
      onNotify?.(`Draft saved for "${activeMeta?.label || activeStudio.templateKey}". Live emails remain unchanged until published.`);
      loadSummaries();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handlePublish = async (e) => {
    e?.preventDefault?.();
    if (!activeStudio || !isSuperAdmin) return;
    if (!liveSafety.valid) {
      onNotify?.(liveSafety.errors[0] || 'Fix safety validation errors before publishing.');
      return;
    }
    setPublishing(true);
    try {
      const res = await publishTemplateDesign(activeStudio.templateKey, {
        design: draftDesign,
        language: 'en+hi',
        note: publishNote.trim() || `Published updated design for ${activeMeta?.label || activeStudio.templateKey}`,
      });
      setStudioRecord(res.record);
      setEditorDirty(false);
      setPublishOpen(false);
      setPublishNote('');
      onNotify?.(`Published "${activeMeta?.label}" as Version v${res.versionNumber}.`);
      loadSummaries();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to publish template.');
    } finally {
      setPublishing(false);
    }
  };

  const handleRestoreVersion = async (versionNumber) => {
    if (!activeStudio || !isSuperAdmin) return;
    setRestoringVersion(versionNumber);
    try {
      const res = await restoreTemplateDesignVersion(activeStudio.templateKey, {
        versionNumber,
        note: `Restored previous published version v${versionNumber}`,
      });
      setStudioRecord(res.record);
      setArchivedPreviewSnapshot(null);
      if (res.record?.currentPublished?.design) {
        setDraftDesign(createInitialDesignState(res.record.currentPublished.design));
      }
      setEditorDirty(false);
      onNotify?.(`Restored v${versionNumber} as active published Version v${res.versionNumber}.`);
      loadSummaries();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to restore version.');
    } finally {
      setRestoringVersion(null);
    }
  };

  const handleSendTestEmail = async (e) => {
    e.preventDefault();
    if (!activeStudio || !testToEmail.trim()) return;
    setTestSending(true);
    setTestFeedback(null);
    try {
      const res = await sendTemplateTestEmail(activeStudio.templateKey, {
        to: testToEmail.trim(),
        language: previewLang,
        source: activeStudio.mode === 'edit' ? 'draft' : previewSource,
        designOverride: effectivePreviewOverride,
      });
      setTestFeedback({
        ok: Boolean(res.ok && res.delivered),
        status: res.status || '',
        message: res.message || (res.delivered ? 'Safe test email sent.' : 'Test email could not be delivered.'),
      });
    } catch (err) {
      setTestFeedback({
        ok: false,
        status: 'ERROR',
        message: err?.message || 'Unable to send test email.',
      });
    } finally {
      setTestSending(false);
    }
  };

  return (
    <div className="mt-5 space-y-4">
      {/* Studio Section Header & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#159BD7]" />
          <h3 className="font-display text-sm font-bold text-[#16324F]">
            Email Templates ({mergedTemplates.length})
          </h3>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search 41 templates..."
            className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold capitalize transition ${
              categoryFilter === cat
                ? 'bg-[#16324F] text-white'
                : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7]'
            }`}
          >
            {cat === 'ALL' ? `All (${mergedTemplates.length})` : cat.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      {/* All 41 Templates Grid with Activation Checkbox + Preview + Edit Design */}
      {loadingList && mergedTemplates.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#64748B]">
          <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" /> Loading templates...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {filteredTemplates.map((tpl) => {
            const isDisabled = disabledTemplates.includes(tpl.key);
            return (
              <div
                key={tpl.key}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-3 text-xs transition ${
                  isDisabled
                    ? 'border-amber-200 bg-amber-50/45'
                    : 'border-[#E5EAF0] bg-[#FAFBFD] hover:border-[#159BD7]/45 hover:bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <label className="flex min-w-0 cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      checked={!isDisabled}
                      disabled={!isSuperAdmin}
                      onChange={() => onToggleTemplate?.(tpl.key)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-[#159BD7]"
                      title={isDisabled ? 'Enable template dispatch' : 'Pause template dispatch'}
                    />
                    <div className="min-w-0">
                      <div className="truncate font-bold text-[#16324F]" title={tpl.label}>
                        {tpl.label}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#64748B]">
                        <span className="font-mono">{tpl.defaultSenderAlias}@</span>
                        <span>•</span>
                        <span className="uppercase">{(tpl.languagesImplemented || ['en', 'hi']).join(' / ')}</span>
                        <span>•</span>
                        <span className="capitalize">{String(tpl.category || '').replace(/_/g, ' ')}</span>
                      </div>
                    </div>
                  </label>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {tpl.currentPublishedVersion > 0 ? (
                      <Badge variant="success">v{tpl.currentPublishedVersion}</Badge>
                    ) : (
                      <Badge variant="neutral">Default</Badge>
                    )}
                    {tpl.hasDraft && <Badge variant="warning">Draft</Badge>}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <span className="truncate font-mono text-[10px] text-[#94A3B8]">{tpl.key}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openStudioModal(tpl.key, 'preview')}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#16324F] transition hover:border-[#159BD7] hover:text-[#0E76A8]"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => openStudioModal(tpl.key, 'edit')}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#16324F] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#159BD7]"
                    >
                      <Paintbrush className="h-3 w-3" /> Edit Design
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ===================================================================== */}
      {/* FULL-SCREEN STUDIO & PREVIEW MODAL                                    */}
      {/* ===================================================================== */}
      {activeStudio && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F243A]/60 p-2 backdrop-blur-sm sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Email Template Studio — ${activeMeta?.label || activeStudio.templateKey}`}
        >
          <div className="flex h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            {/* Modal Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-[#F8FAFC] px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#16324F] text-white">
                  <Mail className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate font-display text-sm font-extrabold text-[#16324F] sm:text-base">
                      {activeMeta?.label || activeStudio.templateKey}
                    </h2>
                    <Badge variant={activeStudio.mode === 'edit' ? 'sky' : 'navy'}>
                      {activeStudio.mode === 'edit' ? 'Visual Design Studio' : 'Full HTML Preview'}
                    </Badge>
                    {studioRecord?.currentPublishedVersion > 0 && (
                      <Badge variant="success">Published v{studioRecord.currentPublishedVersion}</Badge>
                    )}
                    {(editorDirty || studioRecord?.draft?.design) && (
                      <Badge variant="warning">Draft Pending Publish</Badge>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-[#64748B]">
                    Template ID: <code className="font-mono text-[#16324F]">{activeStudio.templateKey}</code> • Sender:{' '}
                    <span className="font-mono">{renderedPreview?.fromEmail || `${activeMeta?.defaultSenderAlias}@thefuturezar.ai`}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeStudio.mode === 'preview' ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setActiveStudio({ ...activeStudio, mode: 'edit' })}
                  >
                    <Paintbrush className="h-3.5 w-3.5" /> Edit Design
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDraftDesign(createInitialDesignState(null));
                        setEditorDirty(true);
                      }}
                      disabled={!isSuperAdmin}
                      title="Reset draft styling to FutureZar defaults"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Reset Default
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!isSuperAdmin || savingDraft || !liveSafety.valid}
                      onClick={handleSaveDraft}
                    >
                      {savingDraft ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      Save Draft
                    </Button>
                    <Button
                      size="sm"
                      variant="cta"
                      disabled={!isSuperAdmin || publishing || !liveSafety.valid}
                      onClick={() => setPublishOpen((v) => !v)}
                    >
                      <UploadCloud className="h-3.5 w-3.5" /> Publish Live
                    </Button>
                  </>
                )}
                <button
                  type="button"
                  onClick={closeStudioModal}
                  aria-label="Close Email Studio"
                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-[#64748B] hover:bg-slate-100 hover:text-[#16324F]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Publish Confirmation Strip */}
            {publishOpen && activeStudio.mode === 'edit' && (
              <form
                onSubmit={handlePublish}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/85 px-4 py-2.5 text-xs"
              >
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <strong className="text-amber-900">Publish New Active Version:</strong>
                  <input
                    type="text"
                    value={publishNote}
                    onChange={(e) => setPublishNote(e.target.value)}
                    placeholder="Change summary / audit note (e.g. Updated header branding & Hindi copy)..."
                    className="min-w-[240px] flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setPublishOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" variant="cta" disabled={publishing || !liveSafety.valid}>
                    {publishing ? 'Publishing...' : 'Confirm & Publish'}
                  </Button>
                </div>
              </form>
            )}

            {/* Main Modal Body */}
            {loadingRecord ? (
              <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[#64748B]">
                <Loader2 className="h-5 w-5 animate-spin text-[#159BD7]" /> Loading template design &amp; versions...
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                {/* LEFT EDITOR PANE (Only in Edit Mode) */}
                {activeStudio.mode === 'edit' && (
                  <div className="flex w-full flex-col border-b border-slate-200 bg-white lg:w-[480px] lg:shrink-0 lg:border-b-0 lg:border-r">
                    {/* Editor Sub-Tabs */}
                    <div className="grid grid-cols-4 gap-1 border-b border-slate-200 bg-[#F8FAFC] p-2 text-[11px] font-bold">
                      {[
                        { id: 'content', label: 'Content', icon: Type },
                        { id: 'design', label: 'Design', icon: Palette },
                        { id: 'versions', label: 'Versions', icon: History },
                        { id: 'test', label: 'Test Send', icon: Send },
                      ].map((t) => {
                        const Icon = t.icon;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              setEditorTab(t.id);
                              if (t.id !== 'versions') setArchivedPreviewSnapshot(null);
                            }}
                            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                              editorTab === t.id
                                ? 'bg-[#16324F] text-white shadow-xs'
                                : 'text-[#475569] hover:bg-white hover:text-[#16324F]'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" /> {t.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Scrollable Editor Controls */}
                    <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
                      {!isSuperAdmin && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                          Read-only mode: Only Super Admin can save drafts, publish, or restore template versions.
                        </div>
                      )}

                      {/* TAB 1: CONTENT, LANGUAGES & DRAG-AND-DROP BLOCKS */}
                      {editorTab === 'content' && (
                        <div className="space-y-4">
                          {/* Language Switcher */}
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/75 p-2.5">
                            <span className="flex items-center gap-1.5 font-bold text-[#16324F]">
                              <Globe className="h-3.5 w-3.5 text-[#159BD7]" /> Editing Language
                            </span>
                            <div className="flex gap-1">
                              {[
                                { id: 'en', label: 'English (EN)' },
                                { id: 'hi', label: 'हिन्दी (HI)' },
                              ].map((l) => (
                                <button
                                  key={l.id}
                                  type="button"
                                  onClick={() => setPreviewLang(l.id)}
                                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                    previewLang === l.id
                                      ? 'bg-[#159BD7] text-white'
                                      : 'border border-slate-200 bg-white text-[#475569]'
                                  }`}
                                >
                                  {l.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Enable Custom Copy Toggle */}
                          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#159BD7]/25 bg-[#F4FAFF] px-3 py-2.5">
                            <div>
                              <div className="font-bold text-[#16324F]">
                                Customize {previewLang === 'hi' ? 'Hindi (HI)' : 'English (EN)'} Copy &amp; Blocks
                              </div>
                              <div className="text-[10px] text-[#64748B]">
                                Leave off to keep the verified default FutureZar text while still applying your visual theme.
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={Boolean(currentVariant.enabled)}
                              disabled={!isSuperAdmin}
                              onChange={(e) => updateVariant(previewLang, { enabled: e.target.checked })}
                              className="h-4 w-4 rounded border-slate-300 text-[#159BD7]"
                            />
                          </label>

                          {/* Dynamic Variable Inserter Chips */}
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className="text-[11px] font-bold text-[#16324F]">
                                Available Variables (Click to Insert)
                              </span>
                              <span className="text-[10px] text-[#64748B]">{availableVars.length} vars</span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {availableVars.map((v) => (
                                <button
                                  key={v.key}
                                  type="button"
                                  disabled={!isSuperAdmin}
                                  onClick={() => insertVariableToken(v.token)}
                                  title={`${v.description} (Sample: ${v.sampleValue})`}
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                                    v.securityProtected
                                      ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                      : 'border-[#159BD7]/30 bg-white text-[#0E76A8] hover:bg-[#EAF7FF]'
                                  }`}
                                >
                                  {v.securityProtected && <Shield className="h-2.5 w-2.5 text-amber-600" />}
                                  {v.token}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Core Copy Inputs */}
                          <div className="space-y-3">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Subject Line</label>
                              <input
                                type="text"
                                disabled={!isSuperAdmin}
                                value={currentVariant.subject}
                                onFocus={() => setFocusedField({ kind: 'subject', blockId: '' })}
                                onChange={(e) => updateVariant(previewLang, { enabled: true, subject: e.target.value })}
                                placeholder={renderedPreview?.subject || 'Leave blank for default subject...'}
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Top Badge</label>
                                <input
                                  type="text"
                                  disabled={!isSuperAdmin}
                                  value={currentVariant.badge}
                                  onFocus={() => setFocusedField({ kind: 'badge', blockId: '' })}
                                  onChange={(e) => updateVariant(previewLang, { enabled: true, badge: e.target.value })}
                                  placeholder="Default badge"
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Main Heading</label>
                                <input
                                  type="text"
                                  disabled={!isSuperAdmin}
                                  value={currentVariant.heading}
                                  onFocus={() => setFocusedField({ kind: 'heading', blockId: '' })}
                                  onChange={(e) => updateVariant(previewLang, { enabled: true, heading: e.target.value })}
                                  placeholder="Default heading"
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Intro Paragraph</label>
                              <textarea
                                rows={2}
                                disabled={!isSuperAdmin}
                                value={currentVariant.introParagraph}
                                onFocus={() => setFocusedField({ kind: 'introParagraph', blockId: '' })}
                                onChange={(e) =>
                                  updateVariant(previewLang, { enabled: true, introParagraph: e.target.value })
                                }
                                placeholder="Optional opening paragraph (supports {{variable}} tokens)..."
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Extra CTA Label</label>
                                <input
                                  type="text"
                                  disabled={!isSuperAdmin}
                                  value={currentVariant.ctaLabel}
                                  onFocus={() => setFocusedField({ kind: 'ctaLabel', blockId: '' })}
                                  onChange={(e) => updateVariant(previewLang, { enabled: true, ctaLabel: e.target.value })}
                                  placeholder="e.g., Visit Portal"
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Extra CTA HTTPS URL</label>
                                <input
                                  type="url"
                                  disabled={!isSuperAdmin}
                                  value={currentVariant.ctaUrl}
                                  onChange={(e) => updateVariant(previewLang, { enabled: true, ctaUrl: e.target.value })}
                                  placeholder="https://www.futurezar.ai"
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                                />
                              </div>
                            </div>
                            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#475569]">
                              <input
                                type="checkbox"
                                checked={Boolean(currentVariant.useCustomBlocksOnly)}
                                disabled={!isSuperAdmin}
                                onChange={(e) =>
                                  updateVariant(previewLang, { enabled: true, useCustomBlocksOnly: e.target.checked })
                                }
                                className="h-3.5 w-3.5 rounded border-slate-300 text-[#159BD7]"
                              />
                              <span>Replace default body with custom blocks below (mandatory OTP/security links remain auto-protected)</span>
                            </label>
                          </div>

                          {/* Drag-and-Drop Content Blocks */}
                          <div className="space-y-2 border-t border-slate-200 pt-3">
                            <div className="flex items-center justify-between">
                              <span className="flex items-center gap-1.5 font-bold text-[#16324F]">
                                <Layers className="h-3.5 w-3.5 text-[#159BD7]" /> Content Blocks (Drag to Reorder)
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {BLOCK_TYPES.map((bt) => (
                                <button
                                  key={bt.type}
                                  type="button"
                                  disabled={!isSuperAdmin}
                                  onClick={() => addContentBlock(bt.type)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-[#16324F] hover:border-[#159BD7] hover:bg-[#EAF7FF]"
                                >
                                  <Plus className="h-3 w-3 text-[#159BD7]" /> {bt.label}
                                </button>
                              ))}
                            </div>

                            <div className="space-y-2">
                              {(currentVariant.blocks || []).map((blk, idx) => (
                                <div
                                  key={blk.id}
                                  draggable={isSuperAdmin}
                                  onDragStart={() => setDragBlockIdx(idx)}
                                  onDragOver={(e) => e.preventDefault()}
                                  onDrop={() => {
                                    if (dragBlockIdx !== null) moveBlock(dragBlockIdx, idx);
                                    setDragBlockIdx(null);
                                  }}
                                  className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-2.5 space-y-2"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5">
                                      <GripVertical className="h-3.5 w-3.5 cursor-grab text-[#94A3B8]" />
                                      <span className="rounded bg-[#EAF7FF] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#0E76A8]">
                                        {blk.type.replace('_', ' ')}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <select
                                        value={blk.align || 'left'}
                                        disabled={!isSuperAdmin}
                                        onChange={(e) => updateBlock(blk.id, { align: e.target.value })}
                                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px]"
                                      >
                                        <option value="left">Left</option>
                                        <option value="center">Center</option>
                                        <option value="right">Right</option>
                                      </select>
                                      <button
                                        type="button"
                                        disabled={!isSuperAdmin || idx === 0}
                                        onClick={() => moveBlock(idx, idx - 1)}
                                        className="rounded p-1 text-[#64748B] hover:bg-white disabled:opacity-30"
                                        aria-label="Move block up"
                                      >
                                        <ArrowUp className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!isSuperAdmin || idx === (currentVariant.blocks || []).length - 1}
                                        onClick={() => moveBlock(idx, idx + 1)}
                                        className="rounded p-1 text-[#64748B] hover:bg-white disabled:opacity-30"
                                        aria-label="Move block down"
                                      >
                                        <ArrowDown className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!isSuperAdmin}
                                        onClick={() => removeBlock(blk.id)}
                                        className="rounded p-1 text-rose-500 hover:bg-rose-50"
                                        aria-label="Remove block"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </div>

                                  {['heading', 'paragraph', 'callout', 'security_notice'].includes(blk.type) && (
                                    <textarea
                                      rows={blk.type === 'heading' ? 1 : 2}
                                      disabled={!isSuperAdmin}
                                      value={blk.text || ''}
                                      onFocus={() => setFocusedField({ kind: 'block', blockId: blk.id })}
                                      onChange={(e) => updateBlock(blk.id, { text: e.target.value })}
                                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                                    />
                                  )}

                                  {blk.type === 'callout' && (
                                    <div className="flex gap-1.5">
                                      {['info', 'success', 'warning', 'neutral'].map((tone) => (
                                        <button
                                          key={tone}
                                          type="button"
                                          disabled={!isSuperAdmin}
                                          onClick={() => updateBlock(blk.id, { tone })}
                                          className={`rounded px-2 py-0.5 text-[10px] font-bold capitalize ${
                                            blk.tone === tone ? 'bg-[#16324F] text-white' : 'border border-slate-200 bg-white text-[#475569]'
                                          }`}
                                        >
                                          {tone}
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {blk.type === 'button' && (
                                    <div className="grid grid-cols-2 gap-2">
                                      <input
                                        type="text"
                                        disabled={!isSuperAdmin}
                                        value={blk.label || ''}
                                        onChange={(e) => updateBlock(blk.id, { label: e.target.value })}
                                        placeholder="Button Text"
                                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                                      />
                                      <input
                                        type="url"
                                        disabled={!isSuperAdmin}
                                        value={blk.url || ''}
                                        onChange={(e) => updateBlock(blk.id, { url: e.target.value })}
                                        placeholder="https://www.futurezar.ai"
                                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                                      />
                                    </div>
                                  )}

                                  {blk.type === 'image' && (
                                    <div className="space-y-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <ImageIcon className="h-3.5 w-3.5 text-[#159BD7]" />
                                        <input
                                          type="url"
                                          disabled={!isSuperAdmin}
                                          value={blk.imageUrl || ''}
                                          onChange={(e) => updateBlock(blk.id, { imageUrl: e.target.value })}
                                          placeholder="HTTPS Image URL (https://...)"
                                          className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                                        />
                                      </div>
                                      <input
                                        type="text"
                                        disabled={!isSuperAdmin}
                                        value={blk.altText || ''}
                                        onChange={(e) => updateBlock(blk.id, { altText: e.target.value })}
                                        placeholder="Image alt description"
                                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                                      />
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>

                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Closing / Footer Note</label>
                            <input
                              type="text"
                              disabled={!isSuperAdmin}
                              value={currentVariant.footerNote}
                              onFocus={() => setFocusedField({ kind: 'footerNote', blockId: '' })}
                              onChange={(e) => updateVariant(previewLang, { enabled: true, footerNote: e.target.value })}
                              placeholder="Optional closing note above the corporate footer..."
                              className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                            />
                          </div>
                        </div>
                      )}

                      {/* TAB 2: BRANDING, COLORS, TYPOGRAPHY, SPACING & FOOTER */}
                      {editorTab === 'design' && (
                        <div className="space-y-4">
                          <div className="space-y-2.5">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                              Brand &amp; Header
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Brand Name</label>
                                <input
                                  type="text"
                                  disabled={!isSuperAdmin}
                                  value={draftDesign.theme.brandName}
                                  onChange={(e) => updateTheme({ brandName: e.target.value })}
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Header Pill Badge</label>
                                <input
                                  type="text"
                                  disabled={!isSuperAdmin}
                                  value={draftDesign.theme.headerBadgeText}
                                  onChange={(e) => updateTheme({ headerBadgeText: e.target.value })}
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                                Custom Logo HTTPS URL (optional — defaults to FZ AI Emblem)
                              </label>
                              <input
                                type="url"
                                disabled={!isSuperAdmin}
                                value={draftDesign.theme.logoUrl}
                                onChange={(e) => updateTheme({ logoUrl: e.target.value })}
                                placeholder="https://www.futurezar.ai/logo.png"
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Tagline (English)</label>
                              <input
                                type="text"
                                disabled={!isSuperAdmin}
                                value={draftDesign.theme.headerTaglineEn}
                                onChange={(e) => updateTheme({ headerTaglineEn: e.target.value })}
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Tagline (Hindi)</label>
                              <input
                                type="text"
                                disabled={!isSuperAdmin}
                                value={draftDesign.theme.headerTaglineHi}
                                onChange={(e) => updateTheme({ headerTaglineHi: e.target.value })}
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                              />
                            </div>
                          </div>

                          <div className="space-y-2.5 border-t border-slate-200 pt-3">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                              Color Palette
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              <ColorPickerField label="Header Start" value={draftDesign.theme.headerBgFrom} onChange={(v) => updateTheme({ headerBgFrom: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Header End" value={draftDesign.theme.headerBgTo} onChange={(v) => updateTheme({ headerBgTo: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Primary Accent" value={draftDesign.theme.accentColor} onChange={(v) => updateTheme({ accentColor: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Secondary Accent" value={draftDesign.theme.accentSecondary} onChange={(v) => updateTheme({ accentSecondary: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="CTA Button BG" value={draftDesign.theme.ctaBgColor} onChange={(v) => updateTheme({ ctaBgColor: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="CTA Button Text" value={draftDesign.theme.ctaTextColor} onChange={(v) => updateTheme({ ctaTextColor: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Outer Canvas BG" value={draftDesign.theme.outerBgColor} onChange={(v) => updateTheme({ outerBgColor: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Card Surface BG" value={draftDesign.theme.cardBgColor} onChange={(v) => updateTheme({ cardBgColor: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Heading Color" value={draftDesign.theme.headingColor} onChange={(v) => updateTheme({ headingColor: v })} disabled={!isSuperAdmin} />
                              <ColorPickerField label="Body Text Color" value={draftDesign.theme.textColor} onChange={(v) => updateTheme({ textColor: v })} disabled={!isSuperAdmin} />
                            </div>
                          </div>

                          <div className="space-y-2.5 border-t border-slate-200 pt-3">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                              Typography &amp; Layout
                            </div>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Font Family</label>
                                <select
                                  value={draftDesign.theme.fontFamily}
                                  disabled={!isSuperAdmin}
                                  onChange={(e) => updateTheme({ fontFamily: e.target.value })}
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                                >
                                  {FONT_FAMILY_OPTIONS.map((f) => (
                                    <option key={f.id} value={f.id}>
                                      {f.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Spacing Density</label>
                                <select
                                  value={draftDesign.theme.contentPadding}
                                  disabled={!isSuperAdmin}
                                  onChange={(e) => updateTheme({ contentPadding: e.target.value })}
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                                >
                                  <option value="compact">Compact</option>
                                  <option value="comfortable">Comfortable</option>
                                  <option value="spacious">Spacious</option>
                                </select>
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                                  Heading Size ({draftDesign.theme.headingFontSize}px)
                                </label>
                                <input
                                  type="range"
                                  min={18}
                                  max={30}
                                  disabled={!isSuperAdmin}
                                  value={draftDesign.theme.headingFontSize}
                                  onChange={(e) => updateTheme({ headingFontSize: Number(e.target.value) })}
                                  className="w-full"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                                  Body Size ({draftDesign.theme.bodyFontSize}px)
                                </label>
                                <input
                                  type="range"
                                  min={12}
                                  max={18}
                                  disabled={!isSuperAdmin}
                                  value={draftDesign.theme.bodyFontSize}
                                  onChange={(e) => updateTheme({ bodyFontSize: Number(e.target.value) })}
                                  className="w-full"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="space-y-2.5 border-t border-slate-200 pt-3">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                              Footer Contact &amp; Social Links
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Company Line (English)</label>
                              <input
                                type="text"
                                disabled={!isSuperAdmin}
                                value={draftDesign.theme.footerCompanyEn}
                                onChange={(e) => updateTheme({ footerCompanyEn: e.target.value })}
                                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Support Email</label>
                                <input
                                  type="email"
                                  disabled={!isSuperAdmin}
                                  value={draftDesign.theme.footerSupportEmail}
                                  onChange={(e) => updateTheme({ footerSupportEmail: e.target.value })}
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-semibold text-[#475569]">Website Label</label>
                                <input
                                  type="text"
                                  disabled={!isSuperAdmin}
                                  value={draftDesign.theme.footerWebsiteLabel}
                                  onChange={(e) => updateTheme({ footerWebsiteLabel: e.target.value })}
                                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            </div>
                            <div>
                              <div className="mb-1.5 flex items-center justify-between">
                                <span className="text-[11px] font-semibold text-[#475569]">Social Links (HTTPS)</span>
                                <button
                                  type="button"
                                  disabled={!isSuperAdmin || (draftDesign.theme.socialLinks || []).length >= 5}
                                  onClick={() =>
                                    updateTheme({
                                      socialLinks: [
                                        ...(draftDesign.theme.socialLinks || []),
                                        { label: 'LinkedIn', url: 'https://www.linkedin.com' },
                                      ],
                                    })
                                  }
                                  className="text-[11px] font-bold text-[#159BD7] hover:underline disabled:opacity-40"
                                >
                                  + Add Link
                                </button>
                              </div>
                              <div className="space-y-1.5">
                                {(draftDesign.theme.socialLinks || []).map((s, idx) => (
                                  <div key={idx} className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      disabled={!isSuperAdmin}
                                      value={s.label}
                                      onChange={(e) => {
                                        const next = [...draftDesign.theme.socialLinks];
                                        next[idx] = { ...next[idx], label: e.target.value };
                                        updateTheme({ socialLinks: next });
                                      }}
                                      placeholder="Label"
                                      className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                                    />
                                    <input
                                      type="url"
                                      disabled={!isSuperAdmin}
                                      value={s.url}
                                      onChange={(e) => {
                                        const next = [...draftDesign.theme.socialLinks];
                                        next[idx] = { ...next[idx], url: e.target.value };
                                        updateTheme({ socialLinks: next });
                                      }}
                                      placeholder="https://..."
                                      className="flex-1 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                                    />
                                    <button
                                      type="button"
                                      disabled={!isSuperAdmin}
                                      onClick={() => {
                                        const next = draftDesign.theme.socialLinks.filter((_, i) => i !== idx);
                                        updateTheme({ socialLinks: next });
                                      }}
                                      className="rounded p-1 text-rose-500 hover:bg-rose-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* TAB 3: VERSIONING, ARCHIVED VERSIONS & AUDIT HISTORY */}
                      {editorTab === 'versions' && (
                        <div className="space-y-4">
                          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-[#16324F]">Current Live Version</span>
                              <Badge variant={studioRecord?.currentPublishedVersion ? 'success' : 'neutral'}>
                                {studioRecord?.currentPublishedVersion
                                  ? `Published v${studioRecord.currentPublishedVersion}`
                                  : 'Built-in Default (v0)'}
                              </Badge>
                            </div>
                            <div className="text-[11px] text-[#64748B]">
                              Previous Version: <strong>v{studioRecord?.previousVersion || 0}</strong> • Updated by:{' '}
                              <strong>{studioRecord?.updatedByEmail || 'System'}</strong>
                            </div>
                            {studioRecord?.publishedAtIso && (
                              <div className="text-[11px] text-[#64748B]">
                                Published At: {new Date(studioRecord.publishedAtIso).toLocaleString('en-IN')}
                              </div>
                            )}
                          </div>

                          <div>
                            <div className="mb-2 font-bold text-[#16324F]">
                              Archived Published Versions ({(studioRecord?.archivedVersions || []).length})
                            </div>
                            {(studioRecord?.archivedVersions || []).length === 0 ? (
                              <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-[11px] text-[#64748B]">
                                Previous published versions appear here automatically after you publish updates, allowing 1-click rollback.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {studioRecord.archivedVersions.map((ver) => (
                                  <div
                                    key={`arch-${ver.versionNumber}-${ver.publishedAtIso}`}
                                    className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-bold text-[#16324F]">Version v{ver.versionNumber}</span>
                                      <span className="text-[10px] text-[#64748B]">
                                        {ver.publishedAtIso ? new Date(ver.publishedAtIso).toLocaleString('en-IN') : ''}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-[#475569]">{ver.note || 'Published version'}</div>
                                    <div className="text-[10px] text-[#64748B]">By: {ver.publishedByEmail || 'Super Admin'}</div>
                                    <div className="flex gap-2 pt-1">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setArchivedPreviewSnapshot(ver)}
                                      >
                                        <Eye className="h-3 w-3" /> Preview v{ver.versionNumber}
                                      </Button>
                                      {isSuperAdmin && (
                                        <Button
                                          size="sm"
                                          variant="primary"
                                          disabled={restoringVersion === ver.versionNumber}
                                          onClick={() => handleRestoreVersion(ver.versionNumber)}
                                        >
                                          <RotateCcw className="h-3 w-3" />
                                          {restoringVersion === ver.versionNumber ? 'Restoring...' : 'Restore'}
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="border-t border-slate-200 pt-3">
                            <div className="mb-2 font-bold text-[#16324F]">Change History</div>
                            {(studioRecord?.changeHistory || []).length === 0 ? (
                              <p className="text-[11px] text-[#64748B]">No edits recorded yet.</p>
                            ) : (
                              <div className="space-y-1.5">
                                {studioRecord.changeHistory.slice(0, 12).map((h, i) => (
                                  <div key={i} className="rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-2 text-[11px]">
                                    <div className="flex items-center justify-between">
                                      <span className="font-bold text-[#16324F]">
                                        {h.action} {h.versionNumber ? `(v${h.versionNumber})` : ''}
                                      </span>
                                      <span className="text-[10px] text-[#64748B]">
                                        {h.timestampIso ? new Date(h.timestampIso).toLocaleString('en-IN') : ''}
                                      </span>
                                    </div>
                                    <div className="text-[#475569]">{h.note}</div>
                                    <div className="text-[10px] text-[#64748B]">Actor: {h.actorEmail || 'Super Admin'}</div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* TAB 4: SEND SAFE TEST EMAIL */}
                      {editorTab === 'test' && (
                        <form onSubmit={handleSendTestEmail} className="space-y-3.5">
                          <div className="rounded-xl border border-[#159BD7]/25 bg-[#F4FAFF] p-3 text-[11px] text-[#16324F]">
                            <strong>Safe Test Send Guarantee:</strong> Sends a <code>[TEST PREVIEW]</code> email using strictly sample placeholder values. Never generates real OTPs, password reset links, invitations, payments, or account activations.
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                              Test Recipient Email Address
                            </label>
                            <input
                              type="email"
                              required
                              value={testToEmail}
                              onChange={(e) => setTestToEmail(e.target.value)}
                              placeholder="admin@futurezar.ai"
                              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                            />
                          </div>
                          <Button type="submit" size="sm" variant="cta" disabled={testSending} className="w-full">
                            {testSending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                            {testSending ? 'Sending Test Email...' : `Send Safe ${previewLang.toUpperCase()} Test Email`}
                          </Button>
                          {testFeedback && (
                            <div
                              className={`rounded-xl border p-3 text-xs font-medium ${
                                testFeedback.ok
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-amber-200 bg-amber-50 text-amber-900'
                              }`}
                            >
                              {testFeedback.message}
                            </div>
                          )}
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                            <div className="mb-1.5 text-[11px] font-bold text-[#16324F]">Sample Values Used</div>
                            <div className="space-y-1 text-[10px] text-[#475569]">
                              {Object.entries(sampleVars).map(([k, v]) => (
                                <div key={k} className="flex justify-between gap-2">
                                  <code className="font-mono text-[#0E76A8]">{`{{${k}}}`}</code>
                                  <span className="truncate font-medium">{String(v)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                )}

                {/* RIGHT LIVE PREVIEW CANVAS */}
                <div className="flex min-h-0 flex-1 flex-col bg-[#E8EFF6]">
                  {/* Preview Controls Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Desktop / Mobile */}
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('desktop')}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold ${
                            previewViewport === 'desktop' ? 'bg-[#16324F] text-white' : 'text-[#475569]'
                          }`}
                        >
                          <Monitor className="h-3.5 w-3.5" /> Desktop
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewViewport('mobile')}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold ${
                            previewViewport === 'mobile' ? 'bg-[#16324F] text-white' : 'text-[#475569]'
                          }`}
                        >
                          <Smartphone className="h-3.5 w-3.5" /> Mobile
                        </button>
                      </div>

                      {/* English / Hindi */}
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewLang('en')}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                            previewLang === 'en' ? 'bg-[#159BD7] text-white' : 'text-[#475569]'
                          }`}
                        >
                          English
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewLang('hi')}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                            previewLang === 'hi' ? 'bg-[#159BD7] text-white' : 'text-[#475569]'
                          }`}
                        >
                          हिन्दी (Hindi)
                        </button>
                      </div>

                      {/* HTML / Plain Text */}
                      <button
                        type="button"
                        onClick={() => setPreviewFormat((f) => (f === 'html' ? 'text' : 'html'))}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-[#159BD7]"
                      >
                        <Code2 className="h-3.5 w-3.5" /> {previewFormat === 'html' ? 'Plain Text' : 'HTML View'}
                      </button>

                      {/* Preview Source Switcher (in Preview Mode) */}
                      {activeStudio.mode === 'preview' && (studioRecord?.draft?.design || studioRecord?.currentPublished?.design) && (
                        <select
                          value={previewSource}
                          onChange={(e) => setPreviewSource(e.target.value)}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#16324F]"
                        >
                          {studioRecord?.draft?.design && <option value="draft">Draft Preview</option>}
                          {studioRecord?.currentPublished?.design && (
                            <option value="published">Published (v{studioRecord.currentPublishedVersion})</option>
                          )}
                          <option value="default">Built-in Default</option>
                        </select>
                      )}
                    </div>

                    {/* Quick Test Send inline bar in Preview Mode */}
                    {activeStudio.mode === 'preview' && (
                      <form onSubmit={handleSendTestEmail} className="flex items-center gap-1.5">
                        <input
                          type="email"
                          required
                          value={testToEmail}
                          onChange={(e) => setTestToEmail(e.target.value)}
                          placeholder="Test email address..."
                          className="w-44 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] focus:border-[#159BD7] focus:outline-none"
                        />
                        <Button type="submit" size="sm" variant="primary" disabled={testSending}>
                          <Send className="h-3 w-3" /> {testSending ? 'Sending...' : 'Send Test'}
                        </Button>
                      </form>
                    )}
                  </div>

                  {/* Validation / Translation / Test Alerts */}
                  {(liveSafety.errors.length > 0 ||
                    liveSafety.warnings.length > 0 ||
                    liveSafety.missingTranslations.length > 0 ||
                    archivedPreviewSnapshot ||
                    (activeStudio.mode === 'preview' && testFeedback)) && (
                    <div className="space-y-1.5 border-b border-slate-200 bg-white px-4 py-2 text-[11px]">
                      {archivedPreviewSnapshot && (
                        <div className="flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-indigo-900">
                          <span>Viewing Archived Snapshot <strong>v{archivedPreviewSnapshot.versionNumber}</strong></span>
                          <button type="button" onClick={() => setArchivedPreviewSnapshot(null)} className="font-bold underline">
                            Return to Live Draft
                          </button>
                        </div>
                      )}
                      {liveSafety.errors.map((err, i) => (
                        <div key={`e-${i}`} className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-800">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {err}
                        </div>
                      ))}
                      {liveSafety.warnings.map((w, i) => (
                        <div key={`w-${i}`} className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-amber-900">
                          <Shield className="h-3.5 w-3.5 shrink-0" /> {w}
                        </div>
                      ))}
                      {liveSafety.missingTranslations.map((m, i) => (
                        <div key={`m-${i}`} className="flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-sky-900">
                          <Globe className="h-3.5 w-3.5 shrink-0" /> {m}
                        </div>
                      ))}
                      {activeStudio.mode === 'preview' && testFeedback && (
                        <div
                          className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-semibold ${
                            testFeedback.ok
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-amber-200 bg-amber-50 text-amber-900'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {testFeedback.message}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Email Envelope Header Preview */}
                  <div className="border-b border-slate-200 bg-[#F8FAFC] px-4 py-2 text-[11px] text-[#475569]">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                      <span><strong>Subject:</strong> <span className="text-[#16324F]">{renderedPreview?.subject}</span></span>
                      <span><strong>From:</strong> {renderedPreview?.from}</span>
                      <span><strong>Reply-To:</strong> {renderedPreview?.replyTo}</span>
                    </div>
                  </div>

                  {/* Sandboxed Real HTML / Plain Text Canvas */}
                  <div className="flex flex-1 justify-center overflow-y-auto p-4">
                    {previewFormat === 'text' ? (
                      <pre className="w-full max-w-2xl whitespace-pre-wrap rounded-2xl border border-slate-200 bg-white p-5 font-mono text-xs leading-relaxed text-[#16324F] shadow-sm">
                        {renderedPreview?.text || ''}
                      </pre>
                    ) : (
                      <div
                        className={`overflow-hidden rounded-2xl border border-slate-300/80 bg-white shadow-lg transition-all duration-200 ${
                          previewViewport === 'mobile' ? 'w-[375px] max-w-full' : 'w-full max-w-[700px]'
                        }`}
                      >
                        <iframe
                          ref={iframeRef}
                          title={`Email preview — ${activeStudio.templateKey} (${previewLang})`}
                          sandbox=""
                          srcDoc={renderedPreview?.html || ''}
                          className="h-full min-h-[600px] w-full border-0 bg-[#EEF4FA]"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
