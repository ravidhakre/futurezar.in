import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  CopyPlus,
  Eye,
  FileSignature,
  History,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import {
  FormCheckbox,
  FormInput,
  FormSelect,
  FormTextarea,
} from '../../components/common/FormControls';
import {
  AGREEMENT_TYPES,
  callArchiveAgreement,
  callCreateAgreementDraft,
  callCreateAgreementVersion,
  callDeleteAgreementDraft,
  callListAdminAgreements,
  callPublishAgreementVersion,
  callUpdateAgreementDraft,
} from '../../services/agreementService';
import { isUsingEmulators } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';

function createBlankDraft() {
  return {
    agreementId: null,
    versionId: null,
    versionNumber: '1.0',
    status: 'DRAFT',
    title: '',
    agreementType: AGREEMENT_TYPES[0],
    description: '',
    contentBody: '',
    effectiveDate: new Date().toISOString().slice(0, 10),
    expiryDate: '',
    language: 'en-IN',
    applicability: {
      roles: ['candidate'],
      projectIdsText: '',
      mandatory: true,
      requireReacceptanceOnNewVersion: true,
    },
    clauses: [
      { id: 'CL-1', heading: 'Scope of Participation', body: '' },
    ],
  };
}

export default function AdminAgreementManagement({ onNotify }) {
  const { isAuthenticated, role } = useAuth();
  const canUseBackend = isUsingEmulators && isAuthenticated && ['admin', 'super_admin'].includes(role);

  const [templates, setTemplates] = useState([]);
  const [versions, setVersions] = useState([]);
  const [acceptances, setAcceptances] = useState([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [mode, setMode] = useState('list'); // 'list' | 'editor' | 'detail'
  const [selectedAgreementId, setSelectedAgreementId] = useState(null);
  const [editor, setEditor] = useState(createBlankDraft);
  const [editorSubMode, setEditorSubMode] = useState('create'); // 'create' | 'edit_draft' | 'new_version'
  const [showPreview, setShowPreview] = useState(false);
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false);
  const [publishReason, setPublishReason] = useState('Approved legal template ready for candidate publication.');
  const [archiveReason, setArchiveReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const loadFromBackend = async () => {
    if (!canUseBackend) return;
    try {
      const data = await callListAdminAgreements();
      setTemplates(data.templates || []);
      setVersions(data.versions || []);
      setAcceptances(data.acceptances || []);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to fetch agreements from backend.');
    }
  };

  useEffect(() => {
    loadFromBackend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUseBackend]);

  const filteredTemplates = useMemo(() => {
    return templates.filter((t) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        String(t.title || '').toLowerCase().includes(q) ||
        String(t.agreementType || '').toLowerCase().includes(q) ||
        String(t.agreementId || t.id || '').toLowerCase().includes(q);
      const matchesType = typeFilter === 'ALL' || t.agreementType === typeFilter;
      const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;
      return matchesSearch && matchesType && matchesStatus;
    });
  }, [templates, search, typeFilter, statusFilter]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => (t.agreementId || t.id) === selectedAgreementId) || null,
    [templates, selectedAgreementId]
  );

  const selectedVersions = useMemo(
    () =>
      versions
        .filter((v) => v.agreementId === selectedAgreementId)
        .sort((a, b) => Number(b.versionSequence || 0) - Number(a.versionSequence || 0)),
    [versions, selectedAgreementId]
  );

  const selectedAcceptances = useMemo(
    () => acceptances.filter((a) => a.agreementId === selectedAgreementId),
    [acceptances, selectedAgreementId]
  );

  const addClause = () => {
    setEditor((prev) => ({
      ...prev,
      clauses: [
        ...prev.clauses,
        { id: `CL-${prev.clauses.length + 1}`, heading: '', body: '' },
      ],
    }));
  };

  const removeClause = (index) => {
    setEditor((prev) => ({
      ...prev,
      clauses: prev.clauses.filter((_, idx) => idx !== index),
    }));
  };

  const moveClause = (index, direction) => {
    setEditor((prev) => {
      const next = [...prev.clauses];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, clauses: next };
    });
  };

  const updateClause = (index, field, value) => {
    setEditor((prev) => ({
      ...prev,
      clauses: prev.clauses.map((c, idx) => (idx === index ? { ...c, [field]: value } : c)),
    }));
  };

  const buildPayloadFromEditor = (bump = 'minor') => {
    const projectIds = editor.applicability.projectIdsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      agreementId: editor.agreementId || undefined,
      versionId: editor.versionId || undefined,
      versionBump: bump,
      title: editor.title,
      agreementType: editor.agreementType,
      description: editor.description,
      contentBody: editor.contentBody,
      effectiveDate: editor.effectiveDate,
      expiryDate: editor.expiryDate || null,
      language: editor.language,
      applicability: {
        roles: editor.applicability.roles,
        projectIds,
        mandatory: editor.applicability.mandatory,
        requireReacceptanceOnNewVersion: editor.applicability.requireReacceptanceOnNewVersion,
      },
      clauses: editor.clauses.map((c, i) => ({
        id: c.id || `CL-${i + 1}`,
        heading: c.heading,
        body: c.body,
        order: i + 1,
      })),
    };
  };

  const handleSaveDraft = async (bump = 'minor') => {
    setErrorMsg('');
    if (!editor.title.trim() || !editor.contentBody.trim() || editor.clauses.length === 0) {
      setErrorMsg('Title, agreement body, and at least one structured clause are required.');
      return;
    }
    setBusy(true);
    try {
      const payload = buildPayloadFromEditor(bump);
      if (canUseBackend) {
        let res;
        if (editorSubMode === 'create') {
          res = await callCreateAgreementDraft(payload);
        } else if (editorSubMode === 'edit_draft') {
          res = await callUpdateAgreementDraft(payload);
        } else {
          res = await callCreateAgreementVersion(payload);
        }
        await loadFromBackend();
        setSelectedAgreementId(res.agreementId);
        setMode('detail');
        if (onNotify) onNotify(`Agreement draft v${res.versionNumber} saved to backend.`);
      } else {
        // Interactive Admin Preview State (local non-persistent preview when not signed into Emulator as Admin)
        const nowIso = new Date().toISOString();
        if (editorSubMode === 'create') {
          const id = `AGR-${Date.now().toString().slice(-5)}`;
          const verId = `${id}-v1_0`;
          const newVer = {
            ...payload,
            id: verId,
            versionId: verId,
            agreementId: id,
            versionNumber: '1.0',
            versionSequence: 1,
            status: 'DRAFT',
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          const newTmpl = {
            id,
            agreementId: id,
            title: payload.title,
            agreementType: payload.agreementType,
            description: payload.description,
            language: payload.language,
            applicability: payload.applicability,
            effectiveDate: payload.effectiveDate,
            expiryDate: payload.expiryDate,
            activeVersionId: null,
            activeVersionNumber: null,
            latestVersionId: verId,
            latestVersionNumber: '1.0',
            latestVersionSequence: 1,
            status: 'DRAFT',
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          setTemplates((prev) => [newTmpl, ...prev]);
          setVersions((prev) => [newVer, ...prev]);
          setSelectedAgreementId(id);
        } else if (editorSubMode === 'edit_draft') {
          setVersions((prev) =>
            prev.map((v) =>
              (v.versionId || v.id) === editor.versionId
                ? { ...v, ...payload, updatedAt: nowIso }
                : v
            )
          );
          setTemplates((prev) =>
            prev.map((t) =>
              (t.agreementId || t.id) === editor.agreementId && t.status === 'DRAFT'
                ? { ...t, title: payload.title, description: payload.description, agreementType: payload.agreementType, updatedAt: nowIso }
                : t
            )
          );
        } else {
          const parent = templates.find((t) => (t.agreementId || t.id) === editor.agreementId);
          const parts = String(parent?.latestVersionNumber || '1.0').split('.').map(Number);
          const nextNum = bump === 'major' ? `${parts[0] + 1}.0` : `${parts[0]}.${(parts[1] || 0) + 1}`;
          const nextSeq = Number(parent?.latestVersionSequence || 1) + 1;
          const verId = `${editor.agreementId}-v${nextNum.replace('.', '_')}`;
          setVersions((prev) => [
            {
              ...payload,
              id: verId,
              versionId: verId,
              agreementId: editor.agreementId,
              versionNumber: nextNum,
              versionSequence: nextSeq,
              status: 'DRAFT',
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            ...prev,
          ]);
          setTemplates((prev) =>
            prev.map((t) =>
              (t.agreementId || t.id) === editor.agreementId
                ? { ...t, latestVersionId: verId, latestVersionNumber: nextNum, latestVersionSequence: nextSeq, updatedAt: nowIso }
                : t
            )
          );
        }
        setMode('detail');
        if (onNotify) onNotify('Agreement draft saved in Admin UI preview.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to save agreement draft.');
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async (version) => {
    setErrorMsg('');
    setBusy(true);
    try {
      const verId = version.versionId || version.id;
      if (canUseBackend) {
        await callPublishAgreementVersion({ versionId: verId, reason: publishReason });
        await loadFromBackend();
      } else {
        const nowIso = new Date().toISOString();
        setVersions((prev) =>
          prev.map((v) => {
            if (v.agreementId === version.agreementId && v.status === 'PUBLISHED') {
              return { ...v, status: 'ARCHIVED', archivedAt: nowIso };
            }
            if ((v.versionId || v.id) === verId) {
              return { ...v, status: 'PUBLISHED', publishedAt: nowIso };
            }
            return v;
          })
        );
        setTemplates((prev) =>
          prev.map((t) =>
            (t.agreementId || t.id) === version.agreementId
              ? {
                  ...t,
                  title: version.title,
                  status: 'PUBLISHED',
                  activeVersionId: verId,
                  activeVersionNumber: version.versionNumber,
                  publishedAt: nowIso,
                }
              : t
          )
        );
      }
      setConfirmPublishOpen(false);
      if (onNotify) onNotify(`Agreement v${version.versionNumber} published (now immutable).`);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to publish agreement version.');
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (agreementId) => {
    if (archiveReason.trim().length < 5) {
      setErrorMsg('Enter an archive reason (minimum 5 characters).');
      return;
    }
    setErrorMsg('');
    setBusy(true);
    try {
      if (canUseBackend) {
        await callArchiveAgreement({ agreementId, reason: archiveReason.trim() });
        await loadFromBackend();
      } else {
        const nowIso = new Date().toISOString();
        setTemplates((prev) =>
          prev.map((t) =>
            (t.agreementId || t.id) === agreementId
              ? { ...t, status: 'ARCHIVED', activeVersionId: null, archivedAt: nowIso }
              : t
          )
        );
        setVersions((prev) =>
          prev.map((v) =>
            v.agreementId === agreementId && v.status === 'PUBLISHED'
              ? { ...v, status: 'ARCHIVED', archivedAt: nowIso }
              : v
          )
        );
      }
      setArchiveReason('');
      if (onNotify) onNotify('Agreement archived. All prior acceptance records remain preserved.');
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to archive agreement.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDraft = async (version) => {
    setErrorMsg('');
    setBusy(true);
    try {
      const verId = version.versionId || version.id;
      if (canUseBackend) {
        await callDeleteAgreementDraft({ versionId: verId });
        await loadFromBackend();
      } else {
        setVersions((prev) => prev.filter((v) => (v.versionId || v.id) !== verId));
        const remaining = versions.filter(
          (v) => v.agreementId === version.agreementId && (v.versionId || v.id) !== verId
        );
        if (remaining.length === 0) {
          setTemplates((prev) => prev.filter((t) => (t.agreementId || t.id) !== version.agreementId));
          setMode('list');
        }
      }
      if (onNotify) onNotify(`Unused draft v${version.versionNumber} deleted.`);
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to delete draft.');
    } finally {
      setBusy(false);
    }
  };

  const openEditDraft = (version) => {
    setEditorSubMode('edit_draft');
    setEditor({
      agreementId: version.agreementId,
      versionId: version.versionId || version.id,
      versionNumber: version.versionNumber,
      status: version.status,
      title: version.title || '',
      agreementType: version.agreementType || AGREEMENT_TYPES[0],
      description: version.description || '',
      contentBody: version.contentBody || '',
      effectiveDate: version.effectiveDate || new Date().toISOString().slice(0, 10),
      expiryDate: version.expiryDate || '',
      language: version.language || 'en-IN',
      applicability: {
        roles: version.applicability?.roles || ['candidate'],
        projectIdsText: (version.applicability?.projectIds || []).join(', '),
        mandatory: version.applicability?.mandatory !== false,
        requireReacceptanceOnNewVersion:
          version.applicability?.requireReacceptanceOnNewVersion !== false,
      },
      clauses: (version.clauses || []).map((c, i) => ({
        id: c.id || `CL-${i + 1}`,
        heading: c.heading || '',
        body: c.body || '',
      })),
    });
    setShowPreview(false);
    setMode('editor');
  };

  const openNewVersionFrom = (version) => {
    setEditorSubMode('new_version');
    setEditor({
      agreementId: version.agreementId,
      versionId: null,
      versionNumber: version.versionNumber,
      status: 'DRAFT',
      title: version.title || '',
      agreementType: version.agreementType || AGREEMENT_TYPES[0],
      description: version.description || '',
      contentBody: version.contentBody || '',
      effectiveDate: new Date().toISOString().slice(0, 10),
      expiryDate: version.expiryDate || '',
      language: version.language || 'en-IN',
      applicability: {
        roles: version.applicability?.roles || ['candidate'],
        projectIdsText: (version.applicability?.projectIds || []).join(', '),
        mandatory: version.applicability?.mandatory !== false,
        requireReacceptanceOnNewVersion:
          version.applicability?.requireReacceptanceOnNewVersion !== false,
      },
      clauses: (version.clauses || []).map((c, i) => ({
        id: c.id || `CL-${i + 1}`,
        heading: c.heading || '',
        body: c.body || '',
      })),
    });
    setShowPreview(false);
    setMode('editor');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            Dynamic Agreement Management
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Author, version, preview, publish, and archive FutureZar agreements dynamically. Published versions become strictly immutable.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {mode !== 'list' && (
            <Button variant="outline" size="sm" onClick={() => setMode('list')}>
              All Agreements
            </Button>
          )}
          <Button
            variant="cta"
            size="sm"
            onClick={() => {
              setEditorSubMode('create');
              setEditor(createBlankDraft());
              setShowPreview(false);
              setMode('editor');
            }}
          >
            <Plus className="h-4 w-4" /> New Agreement Draft
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* LIST VIEW */}
      {mode === 'list' && (
        <Card>
          <div className="grid grid-cols-1 gap-3 border-b border-[#E5EAF0] pb-4 md:grid-cols-12">
            <div className="relative md:col-span-5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, ID, or agreement type..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] py-2 pl-9 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="md:col-span-4">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="w-full rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-xs font-semibold text-[#16324F]"
              >
                <option value="ALL">All Agreement Types</option>
                {AGREEMENT_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-xs font-semibold text-[#16324F]"
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="PUBLISHED">Published</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
          </div>

          {filteredTemplates.length === 0 ? (
            <div className="py-12 text-center">
              <FileSignature className="mx-auto h-9 w-9 text-[#159BD7]/60" />
              <p className="mt-3 text-sm font-bold text-[#16324F]">No Agreements Configured Yet</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Agreements are managed dynamically — create your first agreement draft to configure clauses, applicability, and version history.
              </p>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-[#E5EAF0]">
              {filteredTemplates.map((t) => {
                const agrId = t.agreementId || t.id;
                const accCount = acceptances.filter((a) => a.agreementId === agrId).length;
                return (
                  <div
                    key={agrId}
                    className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-[#159BD7]">{agrId}</span>
                        <Badge variant={t.status === 'PUBLISHED' ? 'success' : t.status === 'DRAFT' ? 'sky' : 'navy'}>
                          {t.status}
                        </Badge>
                        <Badge variant="navy">
                          Active: {t.activeVersionNumber ? `v${t.activeVersionNumber}` : 'None'} • Latest: v{t.latestVersionNumber}
                        </Badge>
                      </div>
                      <h3 className="mt-1 font-display text-base font-bold text-[#16324F]">{t.title}</h3>
                      <p className="text-xs text-[#64748B]">
                        {t.agreementType} • Effective: {t.effectiveDate} • {accCount} Candidate Acceptance(s)
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSelectedAgreementId(agrId);
                        setMode('detail');
                      }}
                    >
                      Manage Versions &amp; Acceptances
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* STRUCTURED EDITOR + LIVE CANDIDATE PREVIEW */}
      {mode === 'editor' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">
                {editorSubMode === 'create'
                  ? 'Create New Agreement Draft (v1.0)'
                  : editorSubMode === 'edit_draft'
                    ? `Edit Draft v${editor.versionNumber}`
                    : `Create New Draft Version (from v${editor.versionNumber})`}
              </h2>
              <p className="text-xs text-[#64748B]">
                Structured safe text editor (HTML/script tags blocked server-side to prevent stored XSS).
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => setShowPreview((p) => !p)}>
              <Eye className="h-4 w-4" /> {showPreview ? 'Back to Editor' : 'Preview as Candidate'}
            </Button>
          </div>

          {showPreview ? (
            <div className="mt-5 space-y-4 rounded-2xl border border-[#159BD7]/30 bg-[#F5F8FA] p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
                <div>
                  <Badge variant="sky">{editor.agreementType}</Badge>
                  <h3 className="mt-1 font-display text-xl font-extrabold text-[#16324F]">
                    {editor.title || 'Untitled Agreement'}
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    Effective Date: {editor.effectiveDate}
                    {editor.expiryDate ? ` • Expires: ${editor.expiryDate}` : ''} • Language: {editor.language}
                  </p>
                </div>
                <Badge variant="navy">Candidate Preview</Badge>
              </div>
              <p className="whitespace-pre-line text-sm leading-relaxed text-[#16324F]">
                {editor.contentBody}
              </p>
              <ol className="list-decimal space-y-3 pl-5">
                {editor.clauses.map((c, idx) => (
                  <li key={c.id || idx} className="text-sm text-[#16324F]">
                    <div className="font-bold">{c.heading}</div>
                    <p className="mt-0.5 whitespace-pre-line text-xs leading-relaxed text-[#64748B]">
                      {c.body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormInput
                  label="Agreement Title"
                  required
                  value={editor.title}
                  onChange={(e) => setEditor({ ...editor, title: e.target.value })}
                  placeholder="e.g., FutureZar Independent Candidate Work Agreement"
                />
                <FormSelect
                  label="Agreement Type"
                  options={AGREEMENT_TYPES}
                  value={editor.agreementType}
                  onChange={(e) => setEditor({ ...editor, agreementType: e.target.value })}
                />
                <FormInput
                  label="Effective Date"
                  type="date"
                  required
                  value={editor.effectiveDate}
                  onChange={(e) => setEditor({ ...editor, effectiveDate: e.target.value })}
                />
                <FormInput
                  label="Expiry Date (Optional)"
                  type="date"
                  value={editor.expiryDate}
                  onChange={(e) => setEditor({ ...editor, expiryDate: e.target.value })}
                />
              </div>

              <FormInput
                label="Short Summary / Description"
                required
                value={editor.description}
                onChange={(e) => setEditor({ ...editor, description: e.target.value })}
                placeholder="Brief summary displayed to Admin and candidates..."
              />

              <FormTextarea
                label="Agreement Introduction / Terms Body"
                rows={4}
                required
                value={editor.contentBody}
                onChange={(e) => setEditor({ ...editor, contentBody: e.target.value })}
                placeholder="Enter structured plain-text agreement preamble and core terms..."
              />

              {/* Applicability Controls */}
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-[#16324F]">
                  Applicability Configuration
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <FormInput
                    label="Project IDs (Optional, comma-separated; empty = all projects)"
                    value={editor.applicability.projectIdsText}
                    onChange={(e) =>
                      setEditor({
                        ...editor,
                        applicability: { ...editor.applicability, projectIdsText: e.target.value },
                      })
                    }
                    placeholder="e.g., PRJ-FZ-401, PRJ-FZ-404"
                  />
                  <div className="flex flex-col justify-center gap-2 pt-2">
                    <FormCheckbox
                      id="agr-mandatory"
                      checked={editor.applicability.mandatory}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          applicability: { ...editor.applicability, mandatory: e.target.checked },
                        })
                      }
                      label="Mandatory acceptance required for applicable candidates"
                    />
                    <FormCheckbox
                      id="agr-reaccept"
                      checked={editor.applicability.requireReacceptanceOnNewVersion}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          applicability: {
                            ...editor.applicability,
                            requireReacceptanceOnNewVersion: e.target.checked,
                          },
                        })
                      }
                      label="Require re-acceptance when a newer version is published"
                    />
                  </div>
                </div>
              </div>

              {/* Structured Clauses Manager (Add / Remove / Reorder) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#16324F]">
                    Structured Clauses ({editor.clauses.length})
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={addClause}>
                    <Plus className="h-3.5 w-3.5" /> Add Clause
                  </Button>
                </div>
                {editor.clauses.map((clause, idx) => (
                  <div key={idx} className="rounded-2xl border border-[#E5EAF0] bg-white p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#159BD7]">Clause #{idx + 1}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveClause(idx, -1)}
                          disabled={idx === 0}
                          className="rounded-lg border border-[#E5EAF0] p-1 text-[#64748B] hover:text-[#16324F] disabled:opacity-30"
                          aria-label="Move clause up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveClause(idx, 1)}
                          disabled={idx === editor.clauses.length - 1}
                          className="rounded-lg border border-[#E5EAF0] p-1 text-[#64748B] hover:text-[#16324F] disabled:opacity-30"
                          aria-label="Move clause down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeClause(idx)}
                          disabled={editor.clauses.length <= 1}
                          className="rounded-lg border border-rose-200 p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                          aria-label="Remove clause"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <FormInput
                      label="Clause Heading"
                      value={clause.heading}
                      onChange={(e) => updateClause(idx, 'heading', e.target.value)}
                      placeholder="e.g., Confidentiality & Data Privacy"
                    />
                    <FormTextarea
                      label="Clause Text"
                      rows={2}
                      value={clause.body}
                      onChange={(e) => updateClause(idx, 'body', e.target.value)}
                      placeholder="Enter structured plain-text clause wording..."
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                {editorSubMode === 'new_version' ? (
                  <>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => handleSaveDraft('minor')}>
                      Save Minor Draft (e.g., v1.1)
                    </Button>
                    <Button variant="cta" size="sm" disabled={busy} onClick={() => handleSaveDraft('major')}>
                      Save Major Draft (e.g., v2.0)
                    </Button>
                  </>
                ) : (
                  <Button variant="cta" size="sm" disabled={busy} onClick={() => handleSaveDraft('minor')}>
                    {busy ? 'Saving...' : 'Save Agreement Draft'}
                  </Button>
                )}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* DETAIL VIEW: VERSIONS + PUBLISH + ARCHIVE + CANDIDATE ACCEPTANCES */}
      {mode === 'detail' && selectedTemplate && (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={selectedTemplate.status === 'PUBLISHED' ? 'success' : 'sky'}>
                    {selectedTemplate.status}
                  </Badge>
                  <span className="text-xs font-semibold text-[#64748B]">
                    {selectedTemplate.agreementType}
                  </span>
                </div>
                <h2 className="mt-1 font-display text-xl font-extrabold text-[#16324F]">
                  {selectedTemplate.title}
                </h2>
                <p className="mt-1 text-xs text-[#64748B]">{selectedTemplate.description}</p>
              </div>
              {selectedVersions[0] && (
                <Button variant="outline" size="sm" onClick={() => openNewVersionFrom(selectedVersions[0])}>
                  <CopyPlus className="h-4 w-4" /> Create New Version
                </Button>
              )}
            </div>

            {/* Version History */}
            <div className="mt-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#16324F]">
                <History className="h-4 w-4 text-[#159BD7]" /> Immutable Version History ({selectedVersions.length})
              </div>
              {selectedVersions.map((v) => {
                const verId = v.versionId || v.id;
                return (
                  <div
                    key={verId}
                    className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm font-extrabold text-[#16324F]">
                          v{v.versionNumber}
                        </span>
                        <Badge variant={v.status === 'PUBLISHED' ? 'success' : v.status === 'DRAFT' ? 'sky' : 'navy'}>
                          {v.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-[#64748B]">
                        Effective: {v.effectiveDate} • {(v.clauses || []).length} clauses
                        {v.contentHash ? ` • Hash: ${String(v.contentHash).slice(0, 12)}...` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {v.status === 'DRAFT' && (
                        <>
                          <Button variant="outline" size="sm" onClick={() => openEditDraft(v)}>
                            Edit Draft
                          </Button>
                          <Button variant="cta" size="sm" onClick={() => setConfirmPublishOpen(v)}>
                            <Send className="h-3.5 w-3.5" /> Publish
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => handleDeleteDraft(v)}>
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                          </Button>
                        </>
                      )}
                      {v.status === 'PUBLISHED' && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                          <ShieldCheck className="h-4 w-4" /> Published &amp; Immutable
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Publish Confirmation Inline Guard */}
            {confirmPublishOpen && (
              <div className="mt-5 rounded-2xl border border-[#159BD7]/40 bg-[#EAF7FF]/70 p-4 space-y-3">
                <div className="text-sm font-bold text-[#16324F]">
                  Confirm Publication of v{confirmPublishOpen.versionNumber}
                </div>
                <p className="text-xs text-[#64748B]">
                  Once published, v{confirmPublishOpen.versionNumber} becomes strictly immutable and cannot be edited or deleted. Prior accepted candidate snapshots remain preserved.
                </p>
                <FormInput
                  label="Publication Reason (Audit Log)"
                  value={publishReason}
                  onChange={(e) => setPublishReason(e.target.value)}
                />
                <div className="flex gap-2">
                  <Button variant="cta" size="sm" disabled={busy} onClick={() => handlePublish(confirmPublishOpen)}>
                    <CheckCircle2 className="h-4 w-4" /> Confirm &amp; Publish Immutable Version
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setConfirmPublishOpen(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {/* Archive Control */}
            {selectedTemplate.status !== 'ARCHIVED' && (
              <div className="mt-6 flex flex-col gap-3 border-t border-[#E5EAF0] pt-4 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <FormInput
                    label="Archive / Unpublish Agreement (Preserves All Acceptance History)"
                    value={archiveReason}
                    onChange={(e) => setArchiveReason(e.target.value)}
                    placeholder="Reason for archiving this agreement..."
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => handleArchive(selectedTemplate.agreementId || selectedTemplate.id)}
                >
                  <Archive className="h-4 w-4" /> Archive Agreement
                </Button>
              </div>
            )}
          </Card>

          {/* Candidate Acceptance Records */}
          <Card>
            <div className="flex items-center gap-2 text-sm font-bold text-[#16324F]">
              <Users className="h-4 w-4 text-[#159BD7]" /> Immutable Candidate Acceptance Records ({selectedAcceptances.length})
            </div>
            {selectedAcceptances.length === 0 ? (
              <p className="mt-3 text-xs text-[#64748B]">
                No candidates have accepted this agreement yet.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {selectedAcceptances.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs">
                    <div>
                      <span className="font-bold text-[#16324F]">{a.candidateId || a.candidateUid}</span>
                      <span className="ml-2 text-[#64748B]">Accepted v{a.versionNumber}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="success">OTP: {a.otpVerificationStatus}</Badge>
                      <span className="text-[#64748B]">{a.acceptedAt || 'Recorded'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
