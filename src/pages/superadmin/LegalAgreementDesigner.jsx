import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  FileSignature,
  Image as ImageIcon,
  Lock,
  Plus,
  Save,
  Send,
  Table2,
  Trash2,
  Variable,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import {
  AGREEMENT_CATEGORIES,
  AGREEMENT_DYNAMIC_VARIABLES,
  formatSectionPrefix,
  interpolateVariables,
  openPrintableAgreementPdf,
} from '../../services/legalGovernanceService';

export function createBlankAgreementModel(defaultCategory = AGREEMENT_CATEGORIES[0]) {
  return {
    agreementId: null,
    versionId: null,
    versionNumber: '1.0',
    status: 'DRAFT',
    title: '',
    category: defaultCategory,
    description: '',
    preamble: '',
    effectiveDate: '',
    expiryDate: '',
    clauses: [
      {
        id: 'CL-1',
        sectionNumber: '1',
        heading: '',
        body: '',
        table: null,
      },
    ],
    design: {
      companyLogoUrl: '',
      headerText: 'CONFIDENTIAL — FUTUREZAR LEGAL GOVERNANCE',
      footerText: 'Kickstart Vision to Reality Pvt. Ltd. (FutureZar) • Controlled Legal Document',
      numberingStyle: 'numeric',
      signatureBlocks: [
        {
          id: 'sig-1',
          partyLabel: 'For FutureZar (Company)',
          signatoryName: '{{authorized_signatory}}',
          title: 'Authorized Signatory',
          requireDate: true,
        },
        {
          id: 'sig-2',
          partyLabel: 'Counterparty',
          signatoryName: '{{client_name}}',
          title: 'Authorized Representative',
          requireDate: true,
        },
      ],
    },
    partyDetails: {
      applicableRole: '',
      defaultJurisdiction: '',
      governingLaw: '',
      projectScope: '',
    },
  };
}

export default function LegalAgreementDesigner({
  initialModel,
  mode = 'create', // 'create' | 'edit_draft' | 'new_version' | 'readonly'
  canPublish = false,
  busy = false,
  onSaveDraft,
  onSubmitForApproval,
  onPublish,
  onCreateNewVersionFromReadonly,
  onCancel,
}) {
  const [doc, setDoc] = useState(() => initialModel || createBlankAgreementModel());
  const [versionBump, setVersionBump] = useState('minor');
  const [previewMode, setPreviewMode] = useState(false);
  const [useSampleVars, setUseSampleVars] = useState(true);
  const [activeClauseIdx, setActiveClauseIdx] = useState(0);
  const [logoError, setLogoError] = useState('');

  const isReadOnly = mode === 'readonly' || doc.status === 'PUBLISHED' || doc.status === 'ARCHIVED';

  const sampleVarMap = useMemo(() => {
    const out = {};
    for (const v of AGREEMENT_DYNAMIC_VARIABLES) out[v.key] = v.sample;
    return out;
  }, []);

  const previewVariables = useSampleVars ? sampleVarMap : {};

  const insertVariable = (varKey) => {
    if (isReadOnly) return;
    const token = `{{${varKey}}}`;
    setDoc((prev) => {
      if (activeClauseIdx === -1) {
        return { ...prev, preamble: `${prev.preamble}${prev.preamble ? ' ' : ''}${token}` };
      }
      const nextClauses = prev.clauses.map((c, idx) =>
        idx === activeClauseIdx ? { ...c, body: `${c.body}${c.body ? ' ' : ''}${token}` } : c
      );
      return { ...prev, clauses: nextClauses };
    });
  };

  const handleLogoUpload = (e) => {
    setLogoError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Please upload a PNG, JPG, or WebP logo image.');
      return;
    }
    if (file.size > 150 * 1024) {
      setLogoError('Logo image must be 150 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setDoc((prev) => ({
        ...prev,
        design: { ...prev.design, companyLogoUrl: String(reader.result || '') },
      }));
    };
    reader.readAsDataURL(file);
  };

  const addClause = () => {
    if (isReadOnly) return;
    setDoc((prev) => ({
      ...prev,
      clauses: [
        ...prev.clauses,
        { id: `CL-${prev.clauses.length + 1}`, sectionNumber: String(prev.clauses.length + 1), heading: '', body: '', table: null },
      ],
    }));
    setActiveClauseIdx(doc.clauses.length);
  };

  const updateClause = (idx, field, val) => {
    setDoc((prev) => ({
      ...prev,
      clauses: prev.clauses.map((c, i) => (i === idx ? { ...c, [field]: val } : c)),
    }));
  };

  const moveClause = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= doc.clauses.length) return;
    setDoc((prev) => {
      const copy = [...prev.clauses];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return { ...prev, clauses: copy };
    });
  };

  const removeClause = (idx) => {
    if (doc.clauses.length <= 1) return;
    setDoc((prev) => ({ ...prev, clauses: prev.clauses.filter((_, i) => i !== idx) }));
  };

  const toggleClauseTable = (idx) => {
    setDoc((prev) => ({
      ...prev,
      clauses: prev.clauses.map((c, i) => {
        if (i !== idx) return c;
        if (c.table) return { ...c, table: null };
        return {
          ...c,
          table: {
            headers: ['Deliverable / Item', 'Specification', 'Timeline / Terms'],
            rows: [['', '', '']],
          },
        };
      }),
    }));
  };

  const addTableRow = (clauseIdx) => {
    setDoc((prev) => ({
      ...prev,
      clauses: prev.clauses.map((c, i) => {
        if (i !== clauseIdx || !c.table) return c;
        const colCount = Math.max(1, c.table.headers.length);
        return { ...c, table: { ...c.table, rows: [...c.table.rows, Array(colCount).fill('')] } };
      }),
    }));
  };

  const updateTableHeader = (clauseIdx, colIdx, val) => {
    setDoc((prev) => ({
      ...prev,
      clauses: prev.clauses.map((c, i) => {
        if (i !== clauseIdx || !c.table) return c;
        const headers = c.table.headers.map((h, ci) => (ci === colIdx ? val : h));
        return { ...c, table: { ...c.table, headers } };
      }),
    }));
  };

  const updateTableCell = (clauseIdx, rowIdx, colIdx, val) => {
    setDoc((prev) => ({
      ...prev,
      clauses: prev.clauses.map((c, i) => {
        if (i !== clauseIdx || !c.table) return c;
        const rows = c.table.rows.map((r, ri) =>
          ri === rowIdx ? r.map((cell, ci) => (ci === colIdx ? val : cell)) : r
        );
        return { ...c, table: { ...c.table, rows } };
      }),
    }));
  };

  const addSignatureBlock = () => {
    setDoc((prev) => ({
      ...prev,
      design: {
        ...prev.design,
        signatureBlocks: [
          ...(prev.design.signatureBlocks || []),
          { id: `sig-${Date.now()}`, partyLabel: 'Additional Signatory', signatoryName: '', title: '', requireDate: true },
        ],
      },
    }));
  };

  const updateSignatureBlock = (idx, field, val) => {
    setDoc((prev) => ({
      ...prev,
      design: {
        ...prev.design,
        signatureBlocks: prev.design.signatureBlocks.map((b, i) => (i === idx ? { ...b, [field]: val } : b)),
      },
    }));
  };

  const removeSignatureBlock = (idx) => {
    setDoc((prev) => ({
      ...prev,
      design: {
        ...prev.design,
        signatureBlocks: prev.design.signatureBlocks.filter((_, i) => i !== idx),
      },
    }));
  };

  const handleSave = () => {
    onSaveDraft?.({ ...doc, versionBump });
  };

  return (
    <div className="space-y-5">
      {/* Designer Header Bar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-[#159BD7]">
                <FileSignature className="h-3.5 w-3.5" /> Visual Agreement Designer
              </span>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-[#16324F]">
                v{doc.versionNumber || '1.0'} • {doc.status || 'DRAFT'}
              </span>
              {isReadOnly && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  <Lock className="h-3 w-3" /> Immutable Published/Archived Version
                </span>
              )}
            </div>
            <h2 className="mt-1 font-display text-lg font-extrabold text-[#16324F]">
              {mode === 'create'
                ? 'Create New Agreement Template'
                : mode === 'new_version'
                  ? `Author New Version (from v${doc.versionNumber})`
                  : isReadOnly
                    ? `Viewing Immutable Version v${doc.versionNumber}`
                    : `Editing Draft v${doc.versionNumber}`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPreviewMode((p) => !p)}>
              <Eye className="h-4 w-4" /> {previewMode ? 'Back to Designer' : 'Final PDF Preview'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openPrintableAgreementPdf(doc, previewVariables)}
            >
              <Download className="h-4 w-4" /> Download / Print PDF
            </Button>
            {isReadOnly && onCreateNewVersionFromReadonly && (
              <Button variant="cta" size="sm" onClick={() => onCreateNewVersionFromReadonly(doc)}>
                <Plus className="h-4 w-4" /> Create New Editable Version
              </Button>
            )}
            {!isReadOnly && (
              <>
                <Button variant="primary" size="sm" disabled={busy} onClick={handleSave}>
                  <Save className="h-4 w-4" /> {busy ? 'Saving...' : 'Save Draft'}
                </Button>
                {doc.versionId && onSubmitForApproval && doc.status === 'DRAFT' && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => onSubmitForApproval(doc)}
                  >
                    <Send className="h-4 w-4" /> Submit for Approval
                  </Button>
                )}
                {doc.versionId && canPublish && onPublish && (
                  <Button variant="cta" size="sm" disabled={busy} onClick={() => onPublish(doc)}>
                    <CheckCircle2 className="h-4 w-4" /> Publish Template
                  </Button>
                )}
              </>
            )}
            {onCancel && (
              <Button variant="outline" size="sm" onClick={onCancel} disabled={busy}>
                Close
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* FINAL PDF PREVIEW MODE */}
      {previewMode ? (
        <Card className="bg-slate-100/70 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-[#16324F] cursor-pointer">
              <input
                type="checkbox"
                checked={useSampleVars}
                onChange={(e) => setUseSampleVars(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#159BD7]"
              />
              Preview with sample dynamic party values
            </label>
            <Button
              variant="primary"
              size="sm"
              onClick={() => openPrintableAgreementPdf(doc, previewVariables)}
            >
              <Download className="h-4 w-4" /> Print / Save as PDF
            </Button>
          </div>

          <div className="mx-auto max-w-4xl rounded-xl border border-slate-300 bg-white p-8 shadow-md">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-[#16324F] pb-4">
              <div>
                {doc.design?.companyLogoUrl && (
                  <img
                    src={doc.design.companyLogoUrl}
                    alt="Company Logo"
                    className="mb-2 max-h-12 object-contain"
                  />
                )}
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#159BD7]">
                  {doc.category}
                </div>
                <h1 className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
                  {interpolateVariables(doc.title || 'Untitled Agreement', previewVariables)}
                </h1>
                {doc.design?.headerText && (
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    {interpolateVariables(doc.design.headerText, previewVariables)}
                  </div>
                )}
              </div>
              <div className="text-right text-xs text-[#475569]">
                <div><strong>Version:</strong> v{doc.versionNumber || '1.0'}</div>
                {doc.effectiveDate && <div><strong>Effective:</strong> {doc.effectiveDate}</div>}
                {doc.expiryDate && <div><strong>Expires:</strong> {doc.expiryDate}</div>}
              </div>
            </div>

            {doc.preamble && (
              <p className="mt-5 whitespace-pre-line text-sm leading-relaxed text-[#1E293B]">
                {interpolateVariables(doc.preamble, previewVariables)}
              </p>
            )}

            <div className="mt-6 space-y-5">
              {(doc.clauses || []).map((c, idx) => (
                <div key={c.id || idx}>
                  <h3 className="text-sm font-extrabold text-[#16324F]">
                    {formatSectionPrefix(doc.design?.numberingStyle || 'numeric', idx)}{' '}
                    {interpolateVariables(c.heading || 'Untitled Section', previewVariables)}
                  </h3>
                  <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-[#334155]">
                    {interpolateVariables(c.body || '', previewVariables)}
                  </p>
                  {c.table && (
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr>
                            {c.table.headers.map((h, hi) => (
                              <th key={hi} className="border border-slate-300 bg-slate-100 px-3 py-1.5 font-bold">
                                {interpolateVariables(h, previewVariables)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {c.table.rows.map((r, ri) => (
                            <tr key={ri}>
                              {r.map((cell, ci) => (
                                <td key={ci} className="border border-slate-300 px-3 py-1.5">
                                  {interpolateVariables(cell, previewVariables)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Signature Blocks */}
            {(doc.design?.signatureBlocks || []).length > 0 && (
              <div className="mt-8 border-t border-slate-200 pt-6">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                  Execution &amp; Signatories
                </div>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {doc.design.signatureBlocks.map((b) => (
                    <div key={b.id} className="rounded-lg border border-slate-300 p-4">
                      <div className="text-[11px] font-bold uppercase text-[#64748B]">
                        {interpolateVariables(b.partyLabel, previewVariables)}
                      </div>
                      <div className="mt-10 border-t border-slate-500 pt-2 text-xs font-bold text-[#16324F]">
                        {interpolateVariables(b.signatoryName, previewVariables)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {interpolateVariables(b.title, previewVariables)}
                      </div>
                      {b.requireDate !== false && (
                        <div className="mt-2 text-[11px] text-[#94A3B8]">Date: ___________________</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {doc.design?.footerText && (
              <div className="mt-8 border-t border-slate-200 pt-3 text-center text-[11px] text-[#64748B]">
                {interpolateVariables(doc.design.footerText, previewVariables)}
              </div>
            )}
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* LEFT: Document Metadata, Sections, Clauses & Tables */}
          <div className="space-y-5 xl:col-span-8">
            <Card className="space-y-4">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                Agreement Identity &amp; Party Configuration
              </div>
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Agreement Title *</label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={doc.title}
                    onChange={(e) => setDoc({ ...doc, title: e.target.value })}
                    placeholder="e.g., Master Data Licensing Agreement"
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Agreement Category *</label>
                  <select
                    disabled={isReadOnly}
                    value={doc.category}
                    onChange={(e) => setDoc({ ...doc, category: e.target.value })}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F]"
                  >
                    {AGREEMENT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Effective Date</label>
                  <input
                    type="date"
                    disabled={isReadOnly}
                    value={doc.effectiveDate || ''}
                    onChange={(e) => setDoc({ ...doc, effectiveDate: e.target.value })}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Expiry / Renewal Date</label>
                  <input
                    type="date"
                    disabled={isReadOnly}
                    value={doc.expiryDate || ''}
                    onChange={(e) => setDoc({ ...doc, expiryDate: e.target.value })}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Governing Law / Jurisdiction</label>
                  <input
                    type="text"
                    disabled={isReadOnly}
                    value={doc.partyDetails?.governingLaw || ''}
                    onChange={(e) =>
                      setDoc({ ...doc, partyDetails: { ...doc.partyDetails, governingLaw: e.target.value } })
                    }
                    placeholder="e.g., Laws of India (Courts of Bengaluru)"
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#16324F]">Section Numbering Style</label>
                  <select
                    disabled={isReadOnly}
                    value={doc.design?.numberingStyle || 'numeric'}
                    onChange={(e) =>
                      setDoc({ ...doc, design: { ...doc.design, numberingStyle: e.target.value } })
                    }
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-semibold text-[#16324F]"
                  >
                    <option value="numeric">Numeric (1., 2., 3.)</option>
                    <option value="section">Sectional (Section A., Section B.)</option>
                    <option value="article">Articles (Article I., Article II.)</option>
                  </select>
                </div>
              </div>

              {mode === 'new_version' && (
                <div className="flex items-center gap-4 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs">
                  <span className="font-bold text-[#16324F]">Version Increment:</span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={versionBump === 'minor'}
                      onChange={() => setVersionBump('minor')}
                    />
                    Minor (e.g., 1.0 → 1.1)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={versionBump === 'major'}
                      onChange={() => setVersionBump('major')}
                    />
                    Major (e.g., 1.0 → 2.0)
                  </label>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-[#16324F]">
                  Introduction / Recitals (Admin-Authored)
                </label>
                <textarea
                  rows={3}
                  disabled={isReadOnly}
                  onFocus={() => setActiveClauseIdx(-1)}
                  value={doc.preamble}
                  onChange={(e) => setDoc({ ...doc, preamble: e.target.value })}
                  placeholder="Enter legally reviewed preamble and party definitions. Use dynamic variables from the right panel..."
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                />
              </div>
            </Card>

            {/* Clauses & Embedded Tables */}
            <Card className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                    Agreement Sections &amp; Clauses ({doc.clauses.length})
                  </h3>
                  <p className="text-[11px] text-[#64748B]">
                    All clauses are authored and approved by authorized Administrators — zero auto-invented legal text.
                  </p>
                </div>
                {!isReadOnly && (
                  <Button variant="outline" size="sm" onClick={addClause}>
                    <Plus className="h-3.5 w-3.5" /> Add Clause
                  </Button>
                )}
              </div>

              <div className="space-y-3.5">
                {doc.clauses.map((clause, idx) => (
                  <div
                    key={clause.id || idx}
                    onClick={() => setActiveClauseIdx(idx)}
                    className={`rounded-2xl border p-4 transition ${
                      activeClauseIdx === idx
                        ? 'border-[#159BD7] bg-sky-50/20'
                        : 'border-[#E5EAF0] bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#159BD7]">
                        {formatSectionPrefix(doc.design?.numberingStyle || 'numeric', idx)} Clause #{idx + 1}
                      </span>
                      {!isReadOnly && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => toggleClauseTable(idx)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-slate-50"
                          >
                            <Table2 className="h-3 w-3" /> {clause.table ? 'Remove Table' : 'Add Table'}
                          </button>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveClause(idx, -1)}
                            className="rounded-lg border border-[#E5EAF0] p-1 text-[#64748B] disabled:opacity-30"
                            aria-label="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === doc.clauses.length - 1}
                            onClick={() => moveClause(idx, 1)}
                            className="rounded-lg border border-[#E5EAF0] p-1 text-[#64748B] disabled:opacity-30"
                            aria-label="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={doc.clauses.length <= 1}
                            onClick={() => removeClause(idx)}
                            className="rounded-lg border border-rose-200 p-1 text-rose-600 disabled:opacity-30"
                            aria-label="Delete clause"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="mt-2.5 space-y-2.5">
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={clause.heading}
                        onChange={(e) => updateClause(idx, 'heading', e.target.value)}
                        placeholder="Clause Heading (e.g., Confidentiality & Data Security)"
                        className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-bold text-[#16324F]"
                      />
                      <textarea
                        rows={3}
                        disabled={isReadOnly}
                        onFocus={() => setActiveClauseIdx(idx)}
                        value={clause.body}
                        onChange={(e) => updateClause(idx, 'body', e.target.value)}
                        placeholder="Enter clause wording... Click any dynamic variable on the right to insert."
                        className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#334155]"
                      />
                    </div>

                    {/* Optional Structured Table inside Clause */}
                    {clause.table && (
                      <div className="mt-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[11px] font-bold text-[#16324F]">Embedded Schedule Table</span>
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => addTableRow(idx)}
                              className="text-[11px] font-bold text-[#159BD7] hover:underline"
                            >
                              + Add Row
                            </button>
                          )}
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full border-collapse text-xs">
                            <thead>
                              <tr>
                                {clause.table.headers.map((h, ci) => (
                                  <th key={ci} className="p-1">
                                    <input
                                      type="text"
                                      disabled={isReadOnly}
                                      value={h}
                                      onChange={(e) => updateTableHeader(idx, ci, e.target.value)}
                                      className="w-full rounded border border-[#CBD5E1] bg-white px-2 py-1 text-[11px] font-bold"
                                    />
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {clause.table.rows.map((r, ri) => (
                                <tr key={ri}>
                                  {r.map((cell, ci) => (
                                    <td key={ci} className="p-1">
                                      <input
                                        type="text"
                                        disabled={isReadOnly}
                                        value={cell}
                                        onChange={(e) => updateTableCell(idx, ri, ci, e.target.value)}
                                        className="w-full rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px]"
                                      />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* RIGHT: Dynamic Variables, Branding Header/Footer, Signature Blocks */}
          <div className="space-y-5 xl:col-span-4">
            <Card className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                <Variable className="h-4 w-4 text-[#159BD7]" /> Insert Dynamic Variables
              </div>
              <p className="text-[11px] text-[#64748B]">
                Click a variable to insert it into the active {activeClauseIdx === -1 ? 'Introduction' : `Clause #${activeClauseIdx + 1}`}.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {AGREEMENT_DYNAMIC_VARIABLES.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => insertVariable(v.key)}
                    className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-[#16324F] hover:bg-sky-100 disabled:opacity-50"
                  >
                    + {v.label}
                  </button>
                ))}
              </div>
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                <ImageIcon className="h-4 w-4 text-[#FF8A35]" /> Branding, Header &amp; Footer
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[#475569]">Company Logo (PNG/JPG/WebP, max 150 KB)</label>
                <input
                  type="file"
                  disabled={isReadOnly}
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="w-full text-xs text-[#475569]"
                />
                {logoError && <p className="mt-1 text-[11px] font-semibold text-rose-600">{logoError}</p>}
                {doc.design?.companyLogoUrl && (
                  <div className="mt-2 flex items-center justify-between rounded-lg border border-[#E5EAF0] p-2">
                    <img src={doc.design.companyLogoUrl} alt="Logo preview" className="max-h-10 object-contain" />
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => setDoc({ ...doc, design: { ...doc.design, companyLogoUrl: '' } })}
                        className="text-[11px] font-bold text-rose-600"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[#475569]">Document Header Text</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={doc.design?.headerText || ''}
                  onChange={(e) => setDoc({ ...doc, design: { ...doc.design, headerText: e.target.value } })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold text-[#475569]">Document Footer Text</label>
                <input
                  type="text"
                  disabled={isReadOnly}
                  value={doc.design?.footerText || ''}
                  onChange={(e) => setDoc({ ...doc, design: { ...doc.design, footerText: e.target.value } })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs"
                />
              </div>
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#16324F]">
                  Signature Blocks
                </span>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={addSignatureBlock}
                    className="text-[11px] font-bold text-[#159BD7] hover:underline"
                  >
                    + Add Signatory
                  </button>
                )}
              </div>
              <div className="space-y-2.5">
                {(doc.design?.signatureBlocks || []).map((b, idx) => (
                  <div key={b.id || idx} className="space-y-1.5 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-[#64748B]">Signatory #{idx + 1}</span>
                      {!isReadOnly && doc.design.signatureBlocks.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSignatureBlock(idx)}
                          className="text-[11px] font-bold text-rose-600"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={b.partyLabel}
                      onChange={(e) => updateSignatureBlock(idx, 'partyLabel', e.target.value)}
                      placeholder="Party Label"
                      className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={b.signatoryName}
                      onChange={(e) => updateSignatureBlock(idx, 'signatoryName', e.target.value)}
                      placeholder="Signatory Name or {{variable}}"
                      className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={b.title}
                      onChange={(e) => updateSignatureBlock(idx, 'title', e.target.value)}
                      placeholder="Designation / Title"
                      className="w-full rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
