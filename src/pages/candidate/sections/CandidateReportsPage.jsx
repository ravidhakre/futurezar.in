import React, { useMemo, useState } from 'react';
import { Download, Eye, Filter, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import Modal from '../../../components/common/Modal';
import { formatCurrency } from '../../../utils/formatters';
import {
  DATE_FILTER_PRESETS,
  buildCandidateReportsCsv,
  filterWorkReports,
  triggerCsvDownload,
} from '../../../services/candidatePortalSparkService';
import { useCandidateLanguage } from '../../../context/CandidateLanguageContext';

const INITIAL_FILTERS = {
  datePreset: 'all',
  customStart: '',
  customEnd: '',
  workStatus: 'ALL',
  project: 'ALL',
  industry: 'ALL',
  approvalStatus: 'ALL',
  search: '',
};

export default function CandidateReportsPage({
  workReports = [],
  loading = false,
  onRefresh,
}) {
  const { t } = useCandidateLanguage();
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [selectedReport, setSelectedReport] = useState(null);

  const uniqueProjects = useMemo(
    () => Array.from(new Set(workReports.map((r) => r.project).filter(Boolean))).sort(),
    [workReports]
  );
  const uniqueIndustries = useMemo(
    () => Array.from(new Set(workReports.map((r) => r.industry).filter(Boolean))).sort(),
    [workReports]
  );
  const uniqueWorkStatuses = useMemo(
    () =>
      Array.from(
        new Set(['Submitted', 'In Progress', 'Completed', 'Approved', 'Pending', 'Rejected', ...workReports.map((r) => r.workStatus).filter(Boolean)])
      ),
    [workReports]
  );
  const uniqueApprovalStatuses = useMemo(
    () =>
      Array.from(
        new Set(['Pending', 'Approved', 'Rejected', 'Under Review', ...workReports.map((r) => r.approvalStatus).filter(Boolean)])
      ),
    [workReports]
  );

  const filteredReports = useMemo(
    () => filterWorkReports(workReports, filters),
    [workReports, filters]
  );

  const summary = useMemo(() => {
    return filteredReports.reduce(
      (acc, r) => ({
        workingHours: acc.workingHours + Number(r.workingHours || 0),
        submittedHours: acc.submittedHours + Number(r.submittedHours || 0),
        approvedHours: acc.approvedHours + Number(r.approvedHours || 0),
        rejectedHours: acc.rejectedHours + Number(r.rejectedHours || 0),
        amount: acc.amount + Number(r.calculatedAmount || 0),
      }),
      { workingHours: 0, submittedHours: 0, approvedHours: 0, rejectedHours: 0, amount: 0 }
    );
  }, [filteredReports]);

  const handleExportCsv = () => {
    if (filteredReports.length === 0) return;
    const csv = buildCandidateReportsCsv(filteredReports);
    const today = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `futurezar-work-reports-${today}.csv`);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">{t('reportsHeading')}</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {t('reportsSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={filteredReports.length === 0}
          >
            <Download className="h-4 w-4" /> Export CSV
          </Button>
          <Button variant="primary" size="sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
      </div>

      {/* Filters Card */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
          <div className="inline-flex items-center gap-2 text-sm font-bold text-[#16324F]">
            <Filter className="h-4 w-4 text-[#159BD7]" /> Report Filters
          </div>
          <button
            type="button"
            onClick={() => setFilters(INITIAL_FILTERS)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#159BD7] hover:underline"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset All Filters
          </button>
        </div>

        {/* Quick Date Presets */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {DATE_FILTER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, datePreset: preset.id }))}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                filters.datePreset === preset.id
                  ? 'bg-[#159BD7] text-white shadow-xs'
                  : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F] hover:border-[#159BD7]/50'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Custom Date Range + Attribute Dropdowns */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {filters.datePreset === 'custom' && (
            <>
              <div>
                <label htmlFor="rpt-start" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  From Date
                </label>
                <input
                  id="rpt-start"
                  type="date"
                  value={filters.customStart}
                  onChange={(e) => setFilters((prev) => ({ ...prev, customStart: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="rpt-end" className="mb-1 block text-xs font-semibold text-[#64748B]">
                  To Date
                </label>
                <input
                  id="rpt-end"
                  type="date"
                  value={filters.customEnd}
                  onChange={(e) => setFilters((prev) => ({ ...prev, customEnd: e.target.value }))}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="rpt-project" className="mb-1 block text-xs font-semibold text-[#64748B]">
              Project
            </label>
            <select
              id="rpt-project"
              value={filters.project}
              onChange={(e) => setFilters((prev) => ({ ...prev, project: e.target.value }))}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Projects</option>
              {uniqueProjects.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rpt-industry" className="mb-1 block text-xs font-semibold text-[#64748B]">
              Industry
            </label>
            <select
              id="rpt-industry"
              value={filters.industry}
              onChange={(e) => setFilters((prev) => ({ ...prev, industry: e.target.value }))}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Industries</option>
              {uniqueIndustries.map((ind) => (
                <option key={ind} value={ind}>{ind}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rpt-work-status" className="mb-1 block text-xs font-semibold text-[#64748B]">
              Work Status
            </label>
            <select
              id="rpt-work-status"
              value={filters.workStatus}
              onChange={(e) => setFilters((prev) => ({ ...prev, workStatus: e.target.value }))}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Work Statuses</option>
              {uniqueWorkStatuses.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rpt-approval-status" className="mb-1 block text-xs font-semibold text-[#64748B]">
              Approval Status
            </label>
            <select
              id="rpt-approval-status"
              value={filters.approvalStatus}
              onChange={(e) => setFilters((prev) => ({ ...prev, approvalStatus: e.target.value }))}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Approval Statuses</option>
              {uniqueApprovalStatuses.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="rpt-search" className="mb-1 block text-xs font-semibold text-[#64748B]">
              Search Reports
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                id="rpt-search"
                type="text"
                placeholder="Search by project, date, remarks, or report ID..."
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </Card>

      {/* Filtered Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <div className="text-xs font-semibold text-[#64748B]">Filtered Reports</div>
          <div className="mt-1 font-display text-xl font-extrabold text-[#16324F]">{filteredReports.length}</div>
        </div>
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <div className="text-xs font-semibold text-[#64748B]">Working / Submitted</div>
          <div className="mt-1 font-display text-xl font-extrabold text-[#16324F]">
            {summary.workingHours.toFixed(1)}h / {summary.submittedHours.toFixed(1)}h
          </div>
        </div>
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <div className="text-xs font-semibold text-[#64748B]">Approved Hours</div>
          <div className="mt-1 font-display text-xl font-extrabold text-[#159BD7]">
            {summary.approvedHours.toFixed(1)} hrs
          </div>
        </div>
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <div className="text-xs font-semibold text-[#64748B]">Rejected Hours</div>
          <div className="mt-1 font-display text-xl font-extrabold text-rose-600">
            {summary.rejectedHours.toFixed(1)} hrs
          </div>
        </div>
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <div className="text-xs font-semibold text-[#64748B]">Approved Earnings</div>
          <div className="mt-1 font-display text-xl font-extrabold text-emerald-700">
            {formatCurrency(summary.amount)}
          </div>
        </div>
      </div>

      {/* Reports Table */}
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Project / Work</th>
                <th className="px-4 py-3">Working Hrs</th>
                <th className="px-4 py-3">Approved / Rej</th>
                <th className="px-4 py-3">Rate / Hr</th>
                <th className="px-4 py-3">Calculated Amt</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Remarks</th>
                <th className="px-4 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {filteredReports.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    {workReports.length === 0
                      ? 'No work reports found in Firestore for your account yet.'
                      : 'No reports match your selected filter criteria.'}
                  </td>
                </tr>
              ) : (
                filteredReports.map((r) => (
                  <tr key={r.id} className="hover:bg-[#EAF7FF]/35 transition-colors">
                    <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#16324F]">{r.date || '—'}</td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#16324F]">{r.project}</div>
                      <div className="text-[11px] text-[#64748B]">{r.industry}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium text-[#16324F]">{r.workingHours}h</td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="font-bold text-[#159BD7]">{r.approvedHours}h</span>
                      <span className="text-[#94A3B8]"> / </span>
                      <span className="font-semibold text-rose-600">{r.rejectedHours || 0}h</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {r.ratePerHour > 0 ? `${formatCurrency(r.ratePerHour)}/hr` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-bold text-[#16324F]">
                      {formatCurrency(r.calculatedAmount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge autoStatus>{r.approvalStatus}</Badge>
                    </td>
                    <td className="max-w-[200px] truncate px-4 py-3 text-[#64748B]" title={r.remarks || ''}>
                      {r.remarks || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedReport(r)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2.5 py-1 text-xs font-semibold text-[#159BD7] hover:bg-[#EAF7FF]"
                      >
                        <Eye className="h-3.5 w-3.5" /> View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Individual Report Detail Modal */}
      <Modal
        isOpen={Boolean(selectedReport)}
        onClose={() => setSelectedReport(null)}
        title="Work Report Details"
        subtitle={selectedReport ? `Report ID: ${selectedReport.id}` : ''}
      >
        {selectedReport && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
              <div>
                <div className="text-[#64748B]">Work Date</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selectedReport.date || '—'}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Approval Status</div>
                <div className="mt-1"><Badge autoStatus>{selectedReport.approvalStatus}</Badge></div>
              </div>
              <div>
                <div className="text-[#64748B]">Project / Work</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selectedReport.project}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Industry</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selectedReport.industry}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Working / Submitted Hours</div>
                <div className="mt-0.5 font-bold text-[#16324F]">
                  {selectedReport.workingHours} hrs / {selectedReport.submittedHours} hrs
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Approved / Rejected / Pending</div>
                <div className="mt-0.5 font-bold text-[#159BD7]">
                  {selectedReport.approvedHours}h / <span className="text-rose-600">{selectedReport.rejectedHours || 0}h</span> / <span className="text-amber-600">{selectedReport.pendingHours || 0}h</span>
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Applicable Hourly Rate</div>
                <div className="mt-0.5 font-bold text-[#16324F]">
                  {selectedReport.ratePerHour > 0 ? `${formatCurrency(selectedReport.ratePerHour)}/hr` : 'Not assigned'}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Calculated Amount</div>
                <div className="mt-0.5 font-display text-sm font-extrabold text-emerald-700">
                  {formatCurrency(selectedReport.calculatedAmount)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#E5EAF0] p-3.5">
              <div className="font-semibold text-[#16324F]">Remarks / Review Notes</div>
              <p className="mt-1 text-[#64748B] leading-relaxed">
                {selectedReport.remarks || 'No additional remarks provided for this report.'}
              </p>
            </div>

            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={() => setSelectedReport(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
