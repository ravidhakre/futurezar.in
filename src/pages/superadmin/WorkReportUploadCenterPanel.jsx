import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  History,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import AsyncPersonSearchPicker from '../../components/common/AsyncPersonSearchPicker';
import { formatCurrency } from '../../utils/formatters';
import {
  FIRESTORE_SAFE_BATCH_SIZE,
  MAX_IMPORT_ROWS,
  SYSTEM_REPORT_FIELDS,
  analyzeImportRows,
  commitWorkReportImport,
  correctWorkReportWithAudit,
  creditApprovedReportToWallet,
  dismissUnmatchedReportRecord,
  downloadSampleReportTemplate,
  parseUploadedSpreadsheetFile,
  resolveUnmatchedReportRecord,
} from '../../services/workReportImportService';

function fmtHrs(v) {
  const n = Number(v || 0);
  return `${n % 1 === 0 ? n.toFixed(0) : n.toFixed(2)}h`;
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-IN');
}

// ============================================================================
// C. WORK REPORT UPLOAD CENTER (Excel / CSV -> Column Map -> Preview -> Import)
// ============================================================================
export function WorkReportUploadCenterPanel({
  candidates = [],
  existingReports = [],
  onNotify,
  onOpenHistory,
  onOpenUnmatched,
}) {
  const fileInputRef = useRef(null);
  const [parsed, setParsed] = useState(null);
  const [mapping, setMapping] = useState({});
  const [defaults, setDefaults] = useState({
    reportDate: new Date().toISOString().slice(0, 10),
    project: 'External Recording Project',
    industry: 'AI Training',
    workStatus: 'Submitted',
    approvalStatus: 'Pending',
    ratePerHour: '',
  });
  const [previewFilter, setPreviewFilter] = useState('ALL');
  const [saveUnmatchedToQueue, setSaveUnmatchedToQueue] = useState(true);
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(null);
  const [importResult, setImportResult] = useState(null);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setImportResult(null);
    setProgress(null);
    try {
      const result = await parseUploadedSpreadsheetFile(file);
      setParsed(result);
      setMapping(result.suggestedMapping);
      setPreviewFilter('ALL');
    } catch (err) {
      setParsed(null);
      setParseError(err?.message || 'Unable to parse spreadsheet file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const analysis = useMemo(() => {
    if (!parsed) return null;
    return analyzeImportRows({
      rows: parsed.rows,
      mapping,
      candidates,
      existingReports,
      defaults,
    });
  }, [parsed, mapping, candidates, existingReports, defaults]);

  const filteredPreviewRows = useMemo(() => {
    if (!analysis) return [];
    if (previewFilter === 'ALL') return analysis.rows.slice(0, 150);
    return analysis.rows.filter((r) => r.classification === previewFilter).slice(0, 150);
  }, [analysis, previewFilter]);

  const handleConfirmImport = async () => {
    if (!parsed || !analysis) return;
    if (parsed.exceedsLimit) {
      setParseError(`File has ${parsed.totalRows} rows. Maximum supported per Spark upload is ${MAX_IMPORT_ROWS} rows.`);
      return;
    }
    setImporting(true);
    setParseError('');
    try {
      const res = await commitWorkReportImport({
        fileName: parsed.fileName,
        mapping,
        defaults,
        analysis,
        saveUnmatchedToQueue,
        onProgress: setProgress,
      });
      setImportResult(res);
      onNotify?.(
        `Import ${res.uploadId} finished (${res.batchStatus}): ${res.importedCount} reports distributed, ${res.queuedCount} sent to review queue.`
      );
    } catch (err) {
      setParseError(err?.message || 'Work report import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleRetryFailed = async () => {
    if (!importResult?.failedRows?.length || !parsed) return;
    const retryRows = importResult.failedRows.map((f) => f.row).filter(Boolean);
    if (retryRows.length === 0) return;
    setImporting(true);
    setParseError('');
    try {
      const retryAnalysis = {
        rows: retryRows,
        counts: {
          total: retryRows.length,
          validMatched: retryRows.filter((r) => r.classification === 'VALID').length,
          unmatched: retryRows.filter((r) => r.classification === 'UNMATCHED').length,
          conflict: retryRows.filter((r) => r.classification === 'CONFLICT').length,
          duplicate: 0,
          invalid: 0,
        },
      };
      const res = await commitWorkReportImport({
        fileName: `${parsed.fileName} (Retry)`,
        mapping,
        defaults,
        analysis: retryAnalysis,
        saveUnmatchedToQueue,
        onProgress: setProgress,
      });
      setImportResult(res);
      onNotify?.(`Retry completed: ${res.importedCount} imported, ${res.failedCount} remaining failed.`);
    } catch (err) {
      setParseError(err?.message || 'Retry failed.');
    } finally {
      setImporting(false);
    }
  };

  const resetUpload = () => {
    setParsed(null);
    setMapping({});
    setImportResult(null);
    setProgress(null);
    setParseError('');
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-3xl bg-[#16324F] p-6 text-white shadow-card sm:flex-row sm:items-center">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#159BD7]" /> Automatic Report Distribution • Firebase Spark
          </span>
          <h1 className="mt-2 font-display text-2xl font-extrabold">Work Report Upload Center</h1>
          <p className="mt-1 max-w-2xl text-xs text-slate-300">
            Upload external recording app Excel (.xlsx, .xls) or CSV reports once. FutureZar automatically matches each row to the verified candidate by Candidate ID / Mobile Number, prevents duplicates, and updates candidate dashboards live — without auto-crediting wallets.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outlineLight" size="sm" onClick={downloadSampleReportTemplate}>
            <Download className="h-4 w-4" /> Sample Excel Template
          </Button>
          {onOpenHistory && (
            <Button variant="primary" size="sm" onClick={onOpenHistory}>
              <History className="h-4 w-4" /> Upload History
            </Button>
          )}
        </div>
      </div>

      {/* Spark Architecture & Safeguard Note */}
      <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 p-4 text-xs text-[#16324F]">
        <div className="font-bold">Automatic Matching & Financial Safeguards Active</div>
        <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[#334155]">
          <li>
            <strong>Matching Priority:</strong> (1) Exact Candidate UID / Candidate ID / Linked External User ID → (2) Normalized Registered Mobile Number. Conflicting ID &amp; Mobile rows go to Manual Review; name-only matching is never used.
          </li>
          <li>
            <strong>Wallet &amp; Duplicate Protection:</strong> Report upload NEVER silently credits candidate wallets or overwrites previously approved reports. Up to <strong>{MAX_IMPORT_ROWS.toLocaleString()} rows</strong> per upload split into safe <strong>{FIRESTORE_SAFE_BATCH_SIZE}-op Firestore batches</strong> locally in the browser.
          </li>
        </ul>
      </div>

      {parseError && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {/* Step 1: File Drop / Selector */}
      <Card>
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-lg font-bold text-[#16324F]">1. Upload Excel or CSV Report</h2>
            <p className="text-xs text-[#64748B]">
              Supports both FutureZar template columns and external company dumps (e.g., <code>userId</code>, <code>username</code>, <code>email</code>, <code>totalHours</code>, <code>billableHours</code>, <code>rejectedHours</code>).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="hidden"
              id="work-report-file-input"
            />
            <Button
              variant="cta"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
            >
              <UploadCloud className="h-4 w-4" /> {parsed ? 'Choose Another File' : 'Select Excel / CSV File'}
            </Button>
            {parsed && (
              <Button variant="outline" size="sm" onClick={resetUpload} disabled={importing}>
                Clear
              </Button>
            )}
          </div>
        </div>

        {parsed && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-4 py-3 text-xs">
            <span className="font-bold text-[#16324F]">{parsed.fileName}</span>
            <Badge variant="info">Sheet: {parsed.sheetName}</Badge>
            <Badge variant={parsed.exceedsLimit ? 'danger' : 'success'}>
              {parsed.totalRows} Data Rows
            </Badge>
            <span className="text-[#64748B]">Detected Columns: {parsed.headers.join(', ')}</span>
          </div>
        )}
      </Card>

      {/* Step 2: Column Mapping & Batch Defaults */}
      {parsed && analysis && (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <h2 className="font-display text-base font-bold text-[#16324F]">2. Column Mapping</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Auto-detected from your spreadsheet headers. Adjust any field if your external company uses different column names.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {SYSTEM_REPORT_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                      {field.label}
                    </label>
                    <select
                      value={mapping[field.key] || ''}
                      onChange={(e) =>
                        setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                      }
                      className="w-full rounded-xl border border-[#E5EAF0] bg-white px-2.5 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                    >
                      <option value="">— Not Mapped —</option>
                      {parsed.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </Card>

            <Card>
              <h2 className="font-display text-base font-bold text-[#16324F]">3. Fallback Defaults (Optional Missing Columns)</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Used only when the uploaded file does not include that column (for example, external dumps without a date or project column).
              </p>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                    Default Report Date
                  </label>
                  <input
                    type="date"
                    value={defaults.reportDate}
                    onChange={(e) => setDefaults((d) => ({ ...d, reportDate: e.target.value }))}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                    Default Project Name
                  </label>
                  <input
                    type="text"
                    value={defaults.project}
                    onChange={(e) => setDefaults((d) => ({ ...d, project: e.target.value }))}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                    Default Industry
                  </label>
                  <input
                    type="text"
                    value={defaults.industry}
                    onChange={(e) => setDefaults((d) => ({ ...d, industry: e.target.value }))}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                    Default Rate Per Hour (₹, optional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0 (set later or use Excel column)"
                    value={defaults.ratePerHour}
                    onChange={(e) => setDefaults((d) => ({ ...d, ratePerHour: e.target.value }))}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                    Default Work Status
                  </label>
                  <select
                    value={defaults.workStatus}
                    onChange={(e) => setDefaults((d) => ({ ...d, workStatus: e.target.value }))}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  >
                    <option value="Submitted">Submitted</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                    <option value="Reviewed">Reviewed</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#475569]">
                    Default Approval Status
                  </label>
                  <select
                    value={defaults.approvalStatus}
                    onChange={(e) => setDefaults((d) => ({ ...d, approvalStatus: e.target.value }))}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Under Review">Under Review</option>
                    <option value="Approved">Approved</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>
              </div>

              <label className="mt-4 flex items-center gap-2 text-xs font-medium text-[#16324F]">
                <input
                  type="checkbox"
                  checked={saveUnmatchedToQueue}
                  onChange={(e) => setSaveUnmatchedToQueue(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CBD5E1] text-[#159BD7]"
                />
                Save Unmatched &amp; Conflicting rows into the Unmatched Report Records queue for manual review
              </label>
            </Card>
          </div>

          {/* Step 4: Live Validation Summary */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <KpiCard label="Total Rows" value={String(analysis.counts.total)} tone="navy" icon={FileSpreadsheet} />
            <KpiCard label="Valid & Matched" value={String(analysis.counts.validMatched)} tone="sky" icon={CheckCircle2} />
            <KpiCard label="Unmatched" value={String(analysis.counts.unmatched)} tone="orange" icon={AlertTriangle} />
            <KpiCard label="ID/Mobile Conflicts" value={String(analysis.counts.conflict)} tone="orange" icon={ShieldAlert} />
            <KpiCard label="Duplicates Skipped" value={String(analysis.counts.duplicate)} tone="navy" icon={History} />
            <KpiCard label="Invalid Rows" value={String(analysis.counts.invalid)} tone="orange" icon={XCircle} />
          </div>

          {/* Step 5: Preview Table + Import Confirmation */}
          <Card>
            <div className="flex flex-col justify-between gap-3 border-b border-[#E5EAF0] pb-4 sm:flex-row sm:items-center">
              <div>
                <h2 className="font-display text-lg font-bold text-[#16324F]">4. Pre-Import Verification Preview</h2>
                <p className="text-xs text-[#64748B]">
                  Review matched candidates, duplicates, conflicts, and errors before committing to Cloud Firestore.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'ALL', label: `All (${analysis.counts.total})` },
                  { id: 'VALID', label: `Valid (${analysis.counts.validMatched})` },
                  { id: 'UNMATCHED', label: `Unmatched (${analysis.counts.unmatched})` },
                  { id: 'CONFLICT', label: `Conflicts (${analysis.counts.conflict})` },
                  { id: 'DUPLICATE', label: `Duplicates (${analysis.counts.duplicate})` },
                  { id: 'INVALID', label: `Invalid (${analysis.counts.invalid})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      previewFilter === tab.id
                        ? 'bg-[#16324F] text-white'
                        : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F] hover:border-[#159BD7]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAF0] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2.5 pr-3">Row</th>
                    <th className="py-2.5 pr-3">Result</th>
                    <th className="py-2.5 pr-3">Excel Identifiers</th>
                    <th className="py-2.5 pr-3">Matched Candidate</th>
                    <th className="py-2.5 pr-3">Date &amp; Project</th>
                    <th className="py-2.5 pr-3">Hours (Rec / App / Rej / Pend)</th>
                    <th className="py-2.5 pr-3">Status &amp; Amount</th>
                    <th className="py-2.5">Details / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0]">
                  {filteredPreviewRows.map((row) => (
                    <tr key={`${row.rowNumber}-${row.classification}`} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 pr-3 font-mono text-[#64748B]">#{row.rowNumber}</td>
                      <td className="py-2.5 pr-3">
                        <Badge
                          variant={
                            row.classification === 'VALID'
                              ? 'success'
                              : row.classification === 'DUPLICATE'
                                ? 'info'
                                : row.classification === 'INVALID'
                                  ? 'danger'
                                  : 'warning'
                          }
                        >
                          {row.classification}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono text-[11px] text-[#16324F]">
                          {row.rawIdentifiers.candidateIdRaw || '—'}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {row.rawIdentifiers.mobileRaw || row.rawIdentifiers.externalEmail || 'No mobile'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {row.candidate ? (
                          <div>
                            <div className="font-semibold text-[#16324F]">{row.candidate.fullName}</div>
                            <div className="text-[11px] text-[#64748B]">
                              {row.candidate.candidateId} • via {row.matchMethod.replace(/_/g, ' ')}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#94A3B8]">Not matched</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[#16324F]">{row.normalized.reportDate || '—'}</div>
                        <div className="text-[11px] text-[#64748B]">{row.normalized.projectName}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">
                        {fmtHrs(row.normalized.recordingHours)} /{' '}
                        <span className="text-emerald-700 font-semibold">{fmtHrs(row.normalized.approvedHours)}</span> /{' '}
                        <span className="text-rose-700">{fmtHrs(row.normalized.rejectedHours)}</span> /{' '}
                        <span className="text-amber-700">{fmtHrs(row.normalized.pendingHours)}</span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[#16324F]">{row.normalized.approvalStatus}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {row.normalized.ratePerHour > 0
                            ? `₹${row.normalized.ratePerHour}/hr → ${formatCurrency(row.normalized.approvedAmount)}`
                            : 'Rate not set'}
                        </div>
                      </td>
                      <td className="py-2.5 text-[11px] text-[#475569] max-w-xs">
                        {row.reason || 'Ready to import'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {analysis.rows.length > 150 && (
              <p className="mt-3 text-xs text-[#64748B]">
                Showing first 150 rows in preview; all {analysis.counts.total} rows are validated and included in the import summary.
              </p>
            )}

            {/* Progress Bar & Action Footer */}
            {progress && importing && (
              <div className="mt-4 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] p-3 text-xs text-[#16324F]">
                Writing Firestore batch {progress.completedChunks} of {progress.totalChunks}... (Imported: {progress.importedCount}, Queued: {progress.queuedCount}, Failed: {progress.failedCount})
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF0] pt-4">
              <div className="text-xs text-[#64748B]">
                Ready to import <strong>{analysis.counts.validMatched}</strong> matched report(s)
                {saveUnmatchedToQueue
                  ? ` and queue ${analysis.counts.unmatched + analysis.counts.conflict} unmatched/conflict row(s)`
                  : ''}
                . Duplicates ({analysis.counts.duplicate}) and invalid rows ({analysis.counts.invalid}) are skipped automatically.
              </div>
              <Button
                variant="cta"
                onClick={handleConfirmImport}
                disabled={
                  importing ||
                  parsed.exceedsLimit ||
                  (analysis.counts.validMatched === 0 &&
                    (!saveUnmatchedToQueue || analysis.counts.unmatched + analysis.counts.conflict === 0))
                }
              >
                {importing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Importing Batches...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" /> Confirm &amp; Import Valid Rows
                  </>
                )}
              </Button>
            </div>
          </Card>
        </>
      )}

      {/* Import Result Banner + Failed-Row Recovery */}
      {importResult && (
        <Card className="border-emerald-200 bg-emerald-50/60">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <h3 className="font-display text-base font-bold text-[#16324F]">
                  Import Summary — {importResult.uploadId} ({importResult.batchStatus})
                </h3>
              </div>
              <p className="mt-1 text-xs text-[#334155]">
                Imported to Candidates: <strong>{importResult.importedCount}</strong> • Sent to Unmatched/Conflict Queue:{' '}
                <strong>{importResult.queuedCount}</strong> • Duplicates Skipped: <strong>{importResult.duplicateCount}</strong> • Invalid Skipped:{' '}
                <strong>{importResult.invalidCount}</strong> • Failed Writes: <strong>{importResult.failedCount}</strong>
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {importResult.failedRows?.length > 0 && (
                <Button variant="cta" size="sm" onClick={handleRetryFailed} disabled={importing}>
                  <RefreshCw className="h-3.5 w-3.5" /> Retry Failed Rows ({importResult.failedRows.length})
                </Button>
              )}
              {importResult.queuedCount > 0 && onOpenUnmatched && (
                <Button variant="outline" size="sm" onClick={onOpenUnmatched}>
                  Review Unmatched ({importResult.queuedCount})
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

// ============================================================================
// D. UPLOAD HISTORY PANEL
// ============================================================================
export function UploadHistoryPanel({ batches = [] }) {
  const [selectedBatch, setSelectedBatch] = useState(null);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return batches;
    return batches.filter((b) =>
      `${b.uploadId || b.id} ${b.fileName || ''} ${b.uploadedByEmail || ''} ${b.batchStatus || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [batches, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Upload History</h1>
          <p className="text-xs text-[#64748B]">
            Real-time audit log of all Excel/CSV work report imports, row counts, and batch statuses.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search upload ID, filename, uploader..."
            className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
          />
        </div>
      </div>

      <Card>
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-8 text-center text-xs text-[#64748B]">
            No Excel or CSV report uploads recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5EAF0] text-[11px] uppercase tracking-wider text-[#64748B]">
                  <th className="py-2.5 pr-3">Upload ID &amp; File</th>
                  <th className="py-2.5 pr-3">Uploaded By</th>
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 pr-3">Total / Imported</th>
                  <th className="py-2.5 pr-3">Unmatched / Conflict</th>
                  <th className="py-2.5 pr-3">Dup / Invalid / Failed</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {filtered.map((b) => (
                  <tr key={b.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 pr-3">
                      <div className="font-mono font-semibold text-[#16324F]">{b.uploadId || b.id}</div>
                      <div className="text-[11px] text-[#64748B]">{b.fileName || '—'}</div>
                    </td>
                    <td className="py-3 pr-3 text-[#334155]">{b.uploadedByEmail || b.uploadedByUid || '—'}</td>
                    <td className="py-3 pr-3 text-[#64748B]">{fmtDateTime(b.createdAtIso || b.uploadedAtIso)}</td>
                    <td className="py-3 pr-3 font-semibold text-[#16324F]">
                      {b.totalRows ?? 0} / <span className="text-emerald-700">{b.importedCount ?? 0}</span>
                    </td>
                    <td className="py-3 pr-3 text-amber-700">
                      {b.unmatchedCount ?? 0} / {b.conflictCount ?? 0}
                    </td>
                    <td className="py-3 pr-3 text-[#64748B]">
                      {b.duplicateCount ?? 0} / {b.invalidCount ?? 0} /{' '}
                      <span className={b.failedCount > 0 ? 'font-bold text-rose-700' : ''}>{b.failedCount ?? 0}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <Badge
                        variant={
                          b.batchStatus === 'COMPLETED'
                            ? 'success'
                            : b.batchStatus === 'PARTIAL'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {b.batchStatus || 'RECORDED'}
                      </Badge>
                    </td>
                    <td className="py-3">
                      <Button size="sm" variant="outline" onClick={() => setSelectedBatch(b)}>
                        <Eye className="h-3.5 w-3.5" /> Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        isOpen={Boolean(selectedBatch)}
        onClose={() => setSelectedBatch(null)}
        title={`Upload Batch Details — ${selectedBatch?.uploadId || selectedBatch?.id || ''}`}
      >
        {selectedBatch && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5">
              <div><span className="text-[#64748B]">File Name:</span> <strong className="text-[#16324F]">{selectedBatch.fileName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Status:</span> <strong className="text-[#16324F]">{selectedBatch.batchStatus || '—'}</strong></div>
              <div><span className="text-[#64748B]">Uploaded By:</span> <strong className="text-[#16324F]">{selectedBatch.uploadedByEmail || '—'}</strong></div>
              <div><span className="text-[#64748B]">Chunks Written:</span> <strong className="text-[#16324F]">{selectedBatch.chunkCount ?? 0}</strong></div>
              <div><span className="text-[#64748B]">Imported Valid:</span> <strong className="text-emerald-700">{selectedBatch.importedCount ?? 0}</strong></div>
              <div><span className="text-[#64748B]">Queued Review:</span> <strong className="text-amber-700">{selectedBatch.queuedForReviewCount ?? 0}</strong></div>
            </div>
            {Array.isArray(selectedBatch.errorsSummary) && selectedBatch.errorsSummary.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
                <div className="font-bold">Failure Summary</div>
                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                  {selectedBatch.errorsSummary.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// E. UNMATCHED & CONFLICT REPORT RECORDS QUEUE
// ============================================================================
export function UnmatchedReportsPanel({ unmatchedRecords = [], candidates = [], onNotify }) {
  const [statusFilter, setStatusFilter] = useState('OPEN');
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [candidateUid, setCandidateUid] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState(null);
  const [linkExternalId, setLinkExternalId] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    return unmatchedRecords.filter((r) => {
      if (statusFilter === 'ALL') return true;
      if (statusFilter === 'CONFLICT') return r.reviewStatus === 'OPEN' && r.issueType === 'CONFLICT';
      if (statusFilter === 'UNMATCHED') return r.reviewStatus === 'OPEN' && r.issueType === 'UNMATCHED';
      return r.reviewStatus === statusFilter;
    });
  }, [unmatchedRecords, statusFilter]);

  const openResolve = (rec) => {
    setSelectedRecord(rec);
    setCandidateUid('');
    setSelectedCandidate(null);
    setLinkExternalId(Boolean(rec.rawCandidateId));
    setNote('');
    setError('');
  };

  const handleResolve = async () => {
    const cand =
      (selectedCandidate && (selectedCandidate.uid || selectedCandidate.id) === candidateUid
        ? selectedCandidate
        : null) || candidates.find((c) => (c.uid || c.id) === candidateUid);
    if (!cand) {
      setError('Select the verified candidate for this report row.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await resolveUnmatchedReportRecord({
        unmatchedRecord: selectedRecord,
        candidate: {
          uid: cand.uid || cand.id,
          candidateId: cand.candidateId || `FZ-${(cand.uid || cand.id).slice(0, 8).toUpperCase()}`,
          fullName: cand.fullName || cand.displayName || 'Candidate',
          mobile: cand.mobile || '',
        },
        linkExternalUserId: linkExternalId,
        resolutionNote: note,
      });
      onNotify?.(`Matched row #${selectedRecord.rowNumber} to ${cand.fullName} and distributed report live.`);
      setSelectedRecord(null);
    } catch (err) {
      setError(err?.message || 'Unable to resolve record.');
    } finally {
      setBusy(false);
    }
  };

  const handleDismiss = async () => {
    if (!note.trim()) {
      setError('Enter a reason before dismissing this unmatched row.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await dismissUnmatchedReportRecord({ unmatchedId: selectedRecord.id, reason: note });
      onNotify?.(`Dismissed unmatched row #${selectedRecord.rowNumber}.`);
      setSelectedRecord(null);
    } catch (err) {
      setError(err?.message || 'Unable to dismiss record.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Unmatched &amp; Conflict Report Records</h1>
          <p className="text-xs text-[#64748B]">
            Rows that could not be matched automatically or had conflicting Candidate ID &amp; Mobile Number identifiers. Link once to auto-match future uploads.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'OPEN', label: `Open (${unmatchedRecords.filter((r) => r.reviewStatus === 'OPEN').length})` },
            { id: 'CONFLICT', label: 'Conflicts' },
            { id: 'UNMATCHED', label: 'Unmatched' },
            { id: 'RESOLVED', label: 'Resolved' },
            { id: 'DISMISSED', label: 'Dismissed' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStatusFilter(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                statusFilter === t.id
                  ? 'bg-[#16324F] text-white'
                  : 'border border-[#E5EAF0] bg-white text-[#16324F]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <Card>
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-8 text-center text-xs text-[#64748B]">
            No records in this queue.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5EAF0] text-[11px] uppercase tracking-wider text-[#64748B]">
                  <th className="py-2.5 pr-3">Issue</th>
                  <th className="py-2.5 pr-3">Source File / Row</th>
                  <th className="py-2.5 pr-3">Raw Excel Identifiers</th>
                  <th className="py-2.5 pr-3">Date &amp; Hours</th>
                  <th className="py-2.5 pr-3">Reason</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {filtered.map((rec) => (
                  <tr key={rec.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 pr-3">
                      <Badge variant={rec.issueType === 'CONFLICT' ? 'danger' : 'warning'}>
                        {rec.issueType}
                      </Badge>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[#16324F]">{rec.sourceFileName || rec.uploadId}</div>
                      <div className="text-[11px] text-[#64748B]">Row #{rec.rowNumber}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="font-mono text-[11px] text-[#16324F]">ID: {rec.rawCandidateId || '—'}</div>
                      <div className="text-[11px] text-[#64748B]">
                        Mobile: {rec.rawMobile || '—'}
                        {rec.rawExternalEmail ? ` • ${rec.rawExternalEmail}` : ''}
                      </div>
                    </td>
                    <td className="py-3 pr-3">
                      <div>{rec.reportData?.reportDate || '—'}</div>
                      <div className="text-[11px] text-[#64748B]">
                        Rec: {fmtHrs(rec.reportData?.recordingHours)} • App: {fmtHrs(rec.reportData?.approvedHours)}
                      </div>
                    </td>
                    <td className="py-3 pr-3 max-w-xs text-[11px] text-[#475569]">{rec.reason}</td>
                    <td className="py-3 pr-3">
                      <Badge
                        variant={
                          rec.reviewStatus === 'RESOLVED'
                            ? 'success'
                            : rec.reviewStatus === 'DISMISSED'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {rec.reviewStatus}
                      </Badge>
                    </td>
                    <td className="py-3">
                      {rec.reviewStatus === 'OPEN' ? (
                        <Button size="sm" variant="primary" onClick={() => openResolve(rec)}>
                          <Link2 className="h-3.5 w-3.5" /> Match / Resolve
                        </Button>
                      ) : (
                        <span className="text-[11px] text-[#64748B]">
                          {rec.resolvedCandidateName || rec.resolutionNote || 'Closed'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        isOpen={Boolean(selectedRecord)}
        onClose={() => !busy && setSelectedRecord(null)}
        title={`Resolve ${selectedRecord?.issueType || ''} Row #${selectedRecord?.rowNumber || ''}`}
      >
        {selectedRecord && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <div className="font-bold">Why it was held for manual review</div>
              <p className="mt-1">{selectedRecord.reason}</p>
              <div className="mt-2 font-mono text-[11px]">
                External ID: {selectedRecord.rawCandidateId || '—'} | Mobile: {selectedRecord.rawMobile || '—'} | Email: {selectedRecord.rawExternalEmail || '—'}
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-medium text-rose-800">
                {error}
              </div>
            )}

            <AsyncPersonSearchPicker
              id="unmatched-resolve-candidate-picker"
              label="Search Verified FutureZar Candidate"
              required
              type="candidates"
              value={candidateUid}
              selectedDisplay={selectedCandidate}
              localItems={candidates}
              onSelect={(picked) => {
                setSelectedCandidate(picked || null);
                setCandidateUid(picked?.uid || '');
              }}
              placeholder="Search by candidate name, Candidate ID, mobile, email, or UID..."
              helperText="Indexed server search — handles lakhs of registered candidates smoothly."
            />

            {selectedRecord.rawCandidateId && (
              <label className="flex items-start gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
                <input
                  type="checkbox"
                  checked={linkExternalId}
                  onChange={(e) => setLinkExternalId(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#159BD7]"
                />
                <span>
                  <strong className="text-[#16324F]">Link External User ID ({selectedRecord.rawCandidateId})</strong> to this candidate&apos;s profile so future Excel uploads match automatically.
                </span>
              </label>
            )}

            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Resolution / Dismissal Note</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Verified with coordinator / duplicate test user..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={handleDismiss} disabled={busy}>
                Dismiss Row
              </Button>
              <Button variant="cta" size="sm" onClick={handleResolve} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Match &amp; Import Report
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// F. CANDIDATE REPORT OVERVIEW (Search, Audit Correction & Wallet Credit)
// ============================================================================
export function CandidateReportOverviewPanel({
  workReports = [],
  revisions = [],
  isSuperAdmin = false,
  onNotify,
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [creditFilter, setCreditFilter] = useState('ALL');
  const [editReport, setEditReport] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [editReason, setEditReason] = useState('');
  const [historyReport, setHistoryReport] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workReports.filter((r) => {
      if (statusFilter !== 'ALL' && String(r.approvalStatus || '').toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
      if (creditFilter === 'CREDITED' && !r.walletCredited) return false;
      if (creditFilter === 'UNCREDITED' && r.walletCredited) return false;
      if (q) {
        const hay = `${r.id} ${r.candidateName || ''} ${r.candidateId || ''} ${r.candidateMobile || ''} ${r.projectName || ''} ${r.reportDate || ''} ${r.uploadId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workReports, search, statusFilter, creditFilter]);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, r) => ({
        recording: acc.recording + Number(r.recordingHours ?? r.workingHours ?? 0),
        approved: acc.approved + Number(r.approvedHours || 0),
        rejected: acc.rejected + Number(r.rejectedHours || 0),
        approvedAmount: acc.approvedAmount + (String(r.approvalStatus || '').toLowerCase() === 'approved' ? Number(r.approvedAmount ?? r.calculatedAmount ?? 0) : 0),
      }),
      { recording: 0, approved: 0, rejected: 0, approvedAmount: 0 }
    );
  }, [filtered]);

  const openCorrection = (r) => {
    setEditReport(r);
    setEditForm({
      approvedHours: r.approvedHours ?? 0,
      rejectedHours: r.rejectedHours ?? 0,
      pendingHours: r.pendingHours ?? 0,
      ratePerHour: r.ratePerHour ?? 0,
      workStatus: r.workStatus || 'Submitted',
      approvalStatus: r.approvalStatus || 'Pending',
      remarks: r.remarks || '',
    });
    setEditReason('');
    setError('');
  };

  const handleSaveCorrection = async () => {
    setBusyId(editReport.id);
    setError('');
    try {
      await correctWorkReportWithAudit({
        report: editReport,
        updates: editForm,
        reason: editReason,
      });
      onNotify?.(`Saved audited correction for ${editReport.candidateName || editReport.id}.`);
      setEditReport(null);
    } catch (err) {
      setError(err?.message || 'Unable to save correction.');
    } finally {
      setBusyId('');
    }
  };

  const handleCreditWallet = async (r) => {
    setBusyId(r.id);
    try {
      const res = await creditApprovedReportToWallet({ reportId: r.id });
      onNotify?.(`Credited ${formatCurrency(res.amountInr)} to ${r.candidateName || r.candidateId}'s wallet (${res.transactionId}).`);
    } catch (err) {
      onNotify?.(`Wallet credit blocked: ${err?.message || 'Unable to credit report.'}`);
    } finally {
      setBusyId('');
    }
  };

  const selectedRevisions = useMemo(() => {
    if (!historyReport) return [];
    return revisions.filter((rev) => rev.reportId === historyReport.id);
  }, [historyReport, revisions]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Candidate Report Overview</h1>
          <p className="text-xs text-[#64748B]">
            Real-time view of all distributed candidate work reports. Corrections require an audit reason; approved earnings are credited to wallets only via explicit Super Admin confirmation.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="Filtered Reports" value={String(filtered.length)} tone="navy" icon={FileSpreadsheet} />
        <KpiCard label="Total Recording Hrs" value={fmtHrs(totals.recording)} tone="sky" icon={CheckCircle2} />
        <KpiCard label="Approved / Rejected Hrs" value={`${fmtHrs(totals.approved)} / ${fmtHrs(totals.rejected)}`} tone="orange" icon={ShieldCheck} />
        <KpiCard label="Approved Earnings" value={formatCurrency(totals.approvedAmount)} tone="navy" icon={Coins} />
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search candidate, ID, mobile, project, date, upload ID..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Approval Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Under Review">Under Review</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
          </select>
          <select
            value={creditFilter}
            onChange={(e) => setCreditFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
          >
            <option value="ALL">All Wallet Credit States</option>
            <option value="UNCREDITED">Not Credited Yet</option>
            <option value="CREDITED">Wallet Credited</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-8 text-center text-xs text-[#64748B]">
            No candidate work reports match the current filters.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5EAF0] text-[11px] uppercase tracking-wider text-[#64748B]">
                  <th className="py-2.5 pr-3">Date &amp; Project</th>
                  <th className="py-2.5 pr-3">Candidate</th>
                  <th className="py-2.5 pr-3">Hours (Rec / App / Rej / Pend)</th>
                  <th className="py-2.5 pr-3">Rate &amp; Approved Amt</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3">Wallet Ledger</th>
                  <th className="py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {filtered.slice(0, 150).map((r) => {
                  const isApproved = String(r.approvalStatus || '').toLowerCase() === 'approved';
                  const canCredit =
                    isSuperAdmin &&
                    isApproved &&
                    !r.walletCredited &&
                    Number(r.approvedHours || 0) * Number(r.ratePerHour || 0) > 0;

                  return (
                    <tr key={r.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-[#16324F]">{r.reportDate || r.workDate || '—'}</div>
                        <div className="text-[11px] text-[#64748B]">{r.projectName || 'General Work'}</div>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-[#16324F]">{r.candidateName || r.candidateUid}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {r.candidateId || '—'} {r.candidateMobile ? `• ${r.candidateMobile}` : ''}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono text-[11px]">
                        {fmtHrs(r.recordingHours ?? r.workingHours)} /{' '}
                        <span className="font-semibold text-emerald-700">{fmtHrs(r.approvedHours)}</span> /{' '}
                        <span className="text-rose-700">{fmtHrs(r.rejectedHours)}</span> /{' '}
                        <span className="text-amber-700">{fmtHrs(r.pendingHours)}</span>
                      </td>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-[#16324F]">
                          {formatCurrency(isApproved ? r.approvedAmount ?? r.calculatedAmount ?? 0 : 0)}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Rate: ₹{Number(r.ratePerHour || 0)}/hr • Rev {r.revision || 1}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        <Badge autoStatus>{r.approvalStatus || 'Pending'}</Badge>
                        <div className="mt-0.5 text-[10px] text-[#64748B]">{r.workStatus || 'Submitted'}</div>
                      </td>
                      <td className="py-3 pr-3">
                        {r.walletCredited ? (
                          <Badge variant="success">Credited</Badge>
                        ) : isApproved ? (
                          <Badge variant="warning">Ready to Credit</Badge>
                        ) : (
                          <span className="text-[11px] text-[#94A3B8]">Awaiting approval</span>
                        )}
                      </td>
                      <td className="py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openCorrection(r)}
                            disabled={r.walletCredited}
                            title={r.walletCredited ? 'Locked after wallet credit' : 'Edit with audit trail'}
                          >
                            <Edit3 className="h-3.5 w-3.5" /> Correct
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setHistoryReport(r)}>
                            <History className="h-3.5 w-3.5" />
                          </Button>
                          {canCredit && (
                            <Button
                              size="sm"
                              variant="cta"
                              onClick={() => handleCreditWallet(r)}
                              disabled={busyId === r.id}
                            >
                              {busyId === r.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Coins className="h-3.5 w-3.5" />
                              )}{' '}
                              Credit Wallet
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Audit-Trailed Correction Modal */}
      <Modal
        isOpen={Boolean(editReport)}
        onClose={() => !busyId && setEditReport(null)}
        title={`Audited Report Correction — ${editReport?.candidateName || ''}`}
      >
        {editReport && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-[#475569]">
              Every modification creates an immutable revision record in <code>work_report_revisions</code> and an activity log entry. Credited reports are permanently locked.
            </div>
            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-medium text-rose-800">
                {error}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Approved Hours</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editForm.approvedHours}
                  onChange={(e) => setEditForm((f) => ({ ...f, approvedHours: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Rejected Hours</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editForm.rejectedHours}
                  onChange={(e) => setEditForm((f) => ({ ...f, rejectedHours: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Pending Hours</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editForm.pendingHours}
                  onChange={(e) => setEditForm((f) => ({ ...f, pendingHours: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Rate Per Hour (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editForm.ratePerHour}
                  onChange={(e) => setEditForm((f) => ({ ...f, ratePerHour: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Work Status</label>
                <select
                  value={editForm.workStatus}
                  onChange={(e) => setEditForm((f) => ({ ...f, workStatus: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
                >
                  <option value="Submitted">Submitted</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Completed">Completed</option>
                  <option value="Reviewed">Reviewed</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#16324F]">Approval Status</label>
                <select
                  value={editForm.approvalStatus}
                  onChange={(e) => setEditForm((f) => ({ ...f, approvalStatus: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2"
                >
                  <option value="Pending">Pending</option>
                  <option value="Under Review">Under Review</option>
                  <option value="Approved">Approved</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Remarks</label>
              <input
                type="text"
                value={editForm.remarks}
                onChange={(e) => setEditForm((f) => ({ ...f, remarks: e.target.value }))}
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#16324F]">Mandatory Correction Audit Reason *</label>
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="e.g., QA re-verified clip timestamps and approved rate ₹250/hr"
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setEditReport(null)} disabled={Boolean(busyId)}>
                Cancel
              </Button>
              <Button variant="cta" size="sm" onClick={handleSaveCorrection} disabled={Boolean(busyId)}>
                {busyId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Save Audited Correction
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Revision History Modal */}
      <Modal
        isOpen={Boolean(historyReport)}
        onClose={() => setHistoryReport(null)}
        title={`Audit Revision History — ${historyReport?.id || ''}`}
      >
        {historyReport && (
          <div className="space-y-3 text-xs">
            {selectedRevisions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center text-[#64748B]">
                No manual corrections have been made to this report (original import Revision 1).
              </div>
            ) : (
              selectedRevisions.map((rev) => (
                <div key={rev.id} className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#16324F]">
                      Rev {rev.previousValues?.revision || 1} → Rev {rev.newValues?.revision || 2}
                    </span>
                    <span className="text-[11px] text-[#64748B]">{fmtDateTime(rev.createdAtIso)}</span>
                  </div>
                  <div className="mt-1 text-[#334155]">
                    <strong>Reason:</strong> {rev.reason}
                  </div>
                  <div className="mt-1 text-[11px] text-[#64748B]">
                    By {rev.actorEmail || rev.actorUid} • Approved: {rev.previousValues?.approvedHours}h →{' '}
                    {rev.newValues?.approvedHours}h • Rate: ₹{rev.previousValues?.ratePerHour} → ₹
                    {rev.newValues?.ratePerHour} • Status: {rev.previousValues?.approvalStatus} →{' '}
                    {rev.newValues?.approvalStatus}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
