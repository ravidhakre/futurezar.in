import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { FormInput, FormSelect } from '../../components/common/FormControls';
import {
  callApproveDailyReportBatch,
  callApproveFinalReportAndReconcile,
  callConfigureCompanyReportingPolicy,
  callImportWorkReportBatch,
  callRecordDailyPaymentDisbursement,
} from '../../services/reportingService';
import { useAuth } from '../../context/AuthContext';

const REQUIRED_COLUMNS = [
  'userId',
  'username',
  'email',
  'totalHours',
  'billableHours',
  'rejectedHours',
];

function parseDelimitedText(text) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return { headers: [], rows: [] };
  const sep = lines[0].includes('\t') ? '\t' : ',';
  const headers = lines[0].split(sep).map((h) => h.trim().replace(/^"|"$/g, ''));
  const rows = lines.slice(1).map((line, idx) => {
    const cells = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const obj = { _rowNum: idx + 2 };
    headers.forEach((h, i) => {
      obj[h] = cells[i] ?? '';
    });
    return obj;
  });
  return { headers, rows };
}

export default function AdminWorkOperationsPanel({ onNotify }) {
  const { user, role } = useAuth();
  const isAdminLive = Boolean(user && ['admin', 'super_admin'].includes(role || ''));

  const [sourceCompany, setSourceCompany] = useState('KVR');
  const [reportType, setReportType] = useState('daily_provisional');
  const [workDate, setWorkDate] = useState('2026-12-10');
  const [periodStart, setPeriodStart] = useState('2026-12-01');
  const [periodEnd, setPeriodEnd] = useState('2026-12-10');
  const [payableHourSource, setPayableHourSource] = useState('billableHours');
  const [hourlyRate, setHourlyRate] = useState('150');
  const [sourceFilename, setSourceFilename] = useState('KVR_Daily_2026-12-10.csv');
  const [rawCsv, setRawCsv] = useState(
    'userId,username,email,totalHours,billableHours,rejectedHours\nKVR-101,Aarav Sharma,aarav.demo@futurezar.in,8.5,8.0,0.5\nKVR-102,Meera Nair,meera.demo@futurezar.in,7.0,6.5,0.5'
  );
  const [columnMap, setColumnMap] = useState({
    userId: 'userId',
    username: 'username',
    email: 'email',
    totalHours: 'totalHours',
    billableHours: 'billableHours',
    rejectedHours: 'rejectedHours',
  });
  const [batches, setBatches] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'BATCH-DEMO-2401',
            sourceCompany: 'KVR',
            reportType: 'daily_provisional',
            period: '2026-12-01 to 2026-12-10',
            workDate: '2026-12-09',
            validRows: 42,
            invalidRows: 0,
            rejectedHours: 6.5,
            batchStatus: 'approved',
          },
          {
            id: 'BATCH-DEMO-2402',
            sourceCompany: 'KVR',
            reportType: 'weekly_final',
            period: '2026-12-01 to 2026-12-07',
            workDate: '—',
            validRows: 42,
            invalidRows: 1,
            rejectedHours: 14.0,
            batchStatus: 'ready_for_review',
          },
        ]
      : []
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const parsed = useMemo(() => parseDelimitedText(rawCsv), [rawCsv]);

  const mappedPreview = useMemo(() => {
    const seen = new Set();
    return parsed.rows.map((r) => {
      const userId = String(r[columnMap.userId] || '').trim();
      const username = String(r[columnMap.username] || '').trim();
      const email = String(r[columnMap.email] || '').trim();
      const totalHours = Number(r[columnMap.totalHours]);
      const billableHours = Number(r[columnMap.billableHours]);
      const rejectedHours = Number(r[columnMap.rejectedHours]);
      const errors = [];
      if (!userId || !email) errors.push('Missing userId or email');
      if (!Number.isFinite(totalHours) || totalHours < 0) errors.push('Invalid totalHours');
      if (!Number.isFinite(billableHours) || billableHours < 0) errors.push('Invalid billableHours');
      if (!Number.isFinite(rejectedHours) || rejectedHours < 0) errors.push('Invalid rejectedHours');
      const dupKey = `${userId.toLowerCase()}::${email.toLowerCase()}`;
      if (seen.has(dupKey)) errors.push('Duplicate user row');
      seen.add(dupKey);
      return {
        rowNum: r._rowNum,
        userId,
        username,
        email,
        totalHours: Number.isFinite(totalHours) ? totalHours : 0,
        billableHours: Number.isFinite(billableHours) ? billableHours : 0,
        rejectedHours: Number.isFinite(rejectedHours) ? rejectedHours : 0,
        valid: errors.length === 0,
        issue: errors.join('; ') || 'Valid',
      };
    });
  }, [parsed, columnMap]);

  const invalidCount = mappedPreview.filter((r) => !r.valid).length;
  const totalRejectedPreview = mappedPreview.reduce((acc, r) => acc + r.rejectedHours, 0);

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSourceFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      setRawCsv(txt);
      const { headers } = parseDelimitedText(txt);
      if (headers.length > 0) {
        const nextMap = { ...columnMap };
        REQUIRED_COLUMNS.forEach((col) => {
          const exact = headers.find((h) => h.toLowerCase() === col.toLowerCase());
          if (exact) nextMap[col] = exact;
        });
        setColumnMap(nextMap);
      }
    };
    reader.readAsText(file);
  };

  const handleImportBatch = async () => {
    setBusy(true);
    setFeedback('');
    try {
      const rowsPayload = mappedPreview.map((r) => ({
        userId: r.userId,
        username: r.username,
        email: r.email,
        totalHours: r.totalHours,
        billableHours: r.billableHours,
        rejectedHours: r.rejectedHours,
      }));
      if (isAdminLive) {
        await callConfigureCompanyReportingPolicy({
          sourceCompany,
          payableHourSource,
          defaultFinalRatePolicy: 'period_locked_rate',
          reason: `Confirmed ${payableHourSource} policy via Operations Console.`,
        });
        const res = await callImportWorkReportBatch({
          sourceFilename,
          sourceCompany,
          reportType,
          workDate: reportType === 'daily_provisional' ? workDate : null,
          snapshotDate: reportType === 'daily_snapshot' ? workDate : null,
          reportingPeriodStart: periodStart,
          reportingPeriodEnd: periodEnd,
          sourceFileHash: `csv_${sourceFilename}_${rowsPayload.length}_${Date.now()}`,
          rows: rowsPayload,
        });
        setBatches((prev) => [
          {
            id: res.batchId,
            sourceCompany,
            reportType,
            period: `${periodStart} to ${periodEnd}`,
            workDate: reportType === 'weekly_final' ? '—' : workDate,
            validRows: res.validationSummary?.validRows ?? rowsPayload.length,
            invalidRows: res.validationSummary?.invalidRows ?? invalidCount,
            rejectedHours: totalRejectedPreview,
            batchStatus: res.batchStatus,
          },
          ...prev,
        ]);
        setFeedback(`Imported batch ${res.batchId} (${res.batchStatus}).`);
        onNotify?.(`Report batch ${res.batchId} imported cleanly.`);
      } else {
        const demoId = `BATCH-LOCAL-${batches.length + 2403}`;
        setBatches((prev) => [
          {
            id: demoId,
            sourceCompany,
            reportType,
            period: `${periodStart} to ${periodEnd}`,
            workDate: reportType === 'weekly_final' ? '—' : workDate,
            validRows: mappedPreview.length - invalidCount,
            invalidRows: invalidCount,
            rejectedHours: totalRejectedPreview,
            batchStatus: invalidCount > 0 ? 'validation_failed' : 'ready_for_review',
          },
          ...prev,
        ]);
        setFeedback(`Preview batch ${demoId} staged locally (sign in as Admin for Cloud Functions persistence).`);
        onNotify?.(`Staged ${reportType} batch ${demoId} in preview mode.`);
      }
    } catch (err) {
      setFeedback(err?.message || 'Unable to import report batch.');
    } finally {
      setBusy(false);
    }
  };

  const handleBatchAction = async (row) => {
    setBusy(true);
    try {
      if (isAdminLive) {
        if (row.reportType === 'daily_provisional') {
          await callApproveDailyReportBatch({
            batchId: row.id,
            applicableHourlyRate: Number(hourlyRate) || 150,
            rateSnapshotId: `rate_${sourceCompany}_${Date.now()}`,
          });
        } else if (row.reportType === 'weekly_final') {
          await callApproveFinalReportAndReconcile({
            batchId: row.id,
            applicableHourlyRate: Number(hourlyRate) || 150,
            finalRatePolicy: 'period_locked_rate',
            reason: 'Approved authoritative weekly final report and reconciled against actual daily disbursements.',
          });
        }
      }
      setBatches((prev) =>
        prev.map((b) => (b.id === row.id ? { ...b, batchStatus: 'approved' } : b))
      );
      onNotify?.(`Batch ${row.id} (${row.reportType}) approved cleanly.`);
    } catch (err) {
      setFeedback(err?.message || 'Unable to approve batch.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportBatchesCsv = () => {
    const header = 'BatchID,Company,ReportType,Period,WorkDate,ValidRows,InvalidRows,RejectedHours,Status';
    const body = batches
      .map(
        (b) =>
          `${b.id},${b.sourceCompany},${b.reportType},"${b.period}",${b.workDate},${b.validRows},${b.invalidRows},${b.rejectedHours},${b.batchStatus}`
      )
      .join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `futurezar_work_report_batches_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            Work Operations &amp; External Report Import
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Strict separation of <code className="rounded bg-[#F5F8FA] px-1">daily_snapshot</code>,{' '}
            <code className="rounded bg-[#F5F8FA] px-1">daily_provisional</code>, and{' '}
            <code className="rounded bg-[#F5F8FA] px-1">weekly_final</code> batches. Original Excel columns are preserved verbatim.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={handleExportBatchesCsv}>
          <Download className="h-4 w-4" /> Export Batches CSV
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Imported Batches" value={batches.length} subtitle="Immutable audit trail" tone="sky" icon={FileSpreadsheet} />
        <KpiCard
          label="Pending Approval"
          value={batches.filter((b) => b.batchStatus === 'ready_for_review').length}
          subtitle="Awaiting Admin sign-off"
          tone="orange"
          icon={RefreshCw}
        />
        <KpiCard label="Preview Invalid Rows" value={invalidCount} subtitle="Blocked before commit" tone="navy" icon={AlertTriangle} />
        <KpiCard
          label="Preview Rejected Hours"
          value={`${totalRejectedPreview.toFixed(1)}h`}
          subtitle="Never auto-added to payable"
          tone="emerald"
          icon={CheckCircle2}
        />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#16324F]">
              Import External CSV / Spreadsheet Batch
            </h2>
            <p className="text-xs text-[#64748B]">
              Preserves exact source columns: userId, username, email, totalHours, billableHours, rejectedHours.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#159BD7] bg-[#EAF7FF] px-3.5 py-2 text-xs font-bold text-[#16324F] hover:bg-[#159BD7] hover:text-white transition-colors">
            <Upload className="h-4 w-4" /> Load CSV / TSV File
            <input type="file" accept=".csv,.tsv,.txt" className="hidden" onChange={handleFileUpload} />
          </label>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormInput label="Source Company" value={sourceCompany} onChange={(e) => setSourceCompany(e.target.value)} />
          <FormSelect
            label="Report Type (Strict Separation)"
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            options={[
              { value: 'daily_provisional', label: 'daily_provisional (Work-Date Advance)' },
              { value: 'daily_snapshot', label: 'daily_snapshot (Cumulative Snapshot Only)' },
              { value: 'weekly_final', label: 'weekly_final (Authoritative Final Reconciliation)' },
            ]}
          />
          <FormSelect
            label="Confirmed Payable Hour Mapping"
            value={payableHourSource}
            onChange={(e) => setPayableHourSource(e.target.value)}
            options={[
              { value: 'billableHours', label: 'billableHours (Explicitly Confirmed)' },
              { value: 'totalHours', label: 'totalHours' },
              { value: 'totalMinusRejected', label: 'totalHours − rejectedHours' },
            ]}
          />
          <FormInput label="Work / Snapshot Date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
          <FormInput label="Period Start" type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
          <FormInput label="Period End" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
          <FormInput label="Hourly Rate Snapshot (₹)" type="number" value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} />
          <FormInput label="Source Filename" value={sourceFilename} onChange={(e) => setSourceFilename(e.target.value)} />
        </div>

        {/* Column Mapping Row */}
        {parsed.headers.length > 0 && (
          <div className="mt-4 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
            <div className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
              Source Column Mapping (Preserves Original Fields)
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {REQUIRED_COLUMNS.map((col) => (
                <FormSelect
                  key={col}
                  label={col}
                  value={columnMap[col]}
                  onChange={(e) => setColumnMap((prev) => ({ ...prev, [col]: e.target.value }))}
                  options={parsed.headers}
                />
              ))}
            </div>
          </div>
        )}

        <div className="mt-4">
          <label className="mb-1.5 block text-xs font-bold text-[#16324F]">
            Paste CSV / TSV Data (or upload file above)
          </label>
          <textarea
            rows={4}
            value={rawCsv}
            onChange={(e) => setRawCsv(e.target.value)}
            className="w-full rounded-xl border border-[#E5EAF0] bg-white p-3 font-mono text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
        </div>

        <div className="mt-4">
          <div className="mb-2 text-xs font-bold text-[#16324F]">
            Pre-Import Validation Preview ({mappedPreview.length} rows • {invalidCount} invalid)
          </div>
          <DataTable
            columns={[
              { key: 'rowNum', label: 'Row' },
              { key: 'userId', label: 'userId' },
              { key: 'username', label: 'username' },
              { key: 'email', label: 'email' },
              { key: 'totalHours', label: 'totalHours' },
              { key: 'billableHours', label: 'billableHours' },
              { key: 'rejectedHours', label: 'rejectedHours' },
              {
                key: 'issue',
                label: 'Validation',
                render: (r) => <Badge variant={r.valid ? 'success' : 'danger'}>{r.issue}</Badge>,
              },
            ]}
            data={mappedPreview}
            pageSize={5}
          />
        </div>

        {feedback && (
          <div className="mt-4 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-2.5 text-xs font-semibold text-[#16324F]">
            {feedback}
          </div>
        )}

        <div className="mt-4 flex flex-wrap justify-end gap-3">
          <Button variant="cta" disabled={busy || mappedPreview.length === 0} onClick={handleImportBatch}>
            <Upload className="h-4 w-4" /> {busy ? 'Importing...' : 'Validate & Import Immutable Batch'}
          </Button>
        </div>
      </Card>

      <div className="space-y-3">
        <h2 className="font-display text-lg font-bold text-[#16324F]">
          Imported Batches &amp; Approval Queue
        </h2>
        <DataTable
          columns={[
            { key: 'id', label: 'Batch ID' },
            { key: 'sourceCompany', label: 'Company' },
            { key: 'reportType', label: 'Report Type', render: (r) => <Badge variant="sky">{r.reportType}</Badge> },
            { key: 'period', label: 'Period' },
            { key: 'validRows', label: 'Valid Rows' },
            { key: 'rejectedHours', label: 'Rejected Hrs', render: (r) => `${r.rejectedHours}h` },
            { key: 'batchStatus', label: 'Status', render: (r) => <Badge autoStatus>{r.batchStatus}</Badge> },
            {
              key: 'action',
              label: 'Action',
              align: 'right',
              render: (r) =>
                r.batchStatus === 'ready_for_review' && r.reportType !== 'daily_snapshot' ? (
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => handleBatchAction(r)}>
                    Approve &amp; Process
                  </Button>
                ) : (
                  <span className="text-xs text-[#64748B]">
                    {r.reportType === 'daily_snapshot' ? 'Snapshot Only' : 'Logged'}
                  </span>
                ),
            },
          ]}
          data={batches}
          searchableKeys={['id', 'sourceCompany', 'reportType', 'batchStatus']}
          filterKey="reportType"
        />
      </div>
    </div>
  );
}
