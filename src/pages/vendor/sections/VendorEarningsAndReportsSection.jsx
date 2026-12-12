import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Filter,
  IndianRupee,
  RotateCcw,
  Search,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { formatCurrency } from '../../../utils/formatters';
import {
  DATE_FILTER_PRESETS,
  triggerCsvDownload,
} from '../../../services/candidatePortalSparkService';
import {
  buildVendorEarningsBreakdowns,
  buildVendorReportsCsv,
  filterVendorReports,
} from '../../../services/vendorPortalService';

const INITIAL_FILTERS = {
  datePreset: 'all',
  customStart: '',
  customEnd: '',
  memberId: 'ALL',
  project: 'ALL',
  workStatus: 'ALL',
  approvalStatus: 'ALL',
  search: '',
};

export default function VendorEarningsAndReportsSection({
  mode = 'earnings', // 'earnings' | 'reports'
  teamMembers = [],
  workReports = [],
}) {
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [breakdownTab, setBreakdownTab] = useState('member'); // member | project | date

  const uniqueProjects = useMemo(
    () => Array.from(new Set(workReports.map((r) => r.project).filter(Boolean))).sort(),
    [workReports]
  );

  const filteredReports = useMemo(
    () => filterVendorReports(workReports, filters),
    [workReports, filters]
  );

  const totals = useMemo(() => {
    let approvedEarnings = 0;
    let pendingEarnings = 0;
    let workHours = 0;
    let approvedHours = 0;

    for (const r of filteredReports) {
      workHours += Number(r.workHours || 0);
      approvedHours += Number(r.approvedHours || 0);
      const st = String(r.approvalStatus || '').toLowerCase();
      if (st === 'approved') {
        approvedEarnings += Number(r.earningAmount || 0);
      } else if (st !== 'rejected') {
        pendingEarnings +=
          Number(r.earningAmount || 0) > 0
            ? Number(r.earningAmount)
            : Number(r.workHours || 0) * Number(r.ratePerHour || 0);
      }
    }

    return {
      totalEarnings: approvedEarnings + pendingEarnings,
      approvedEarnings,
      pendingEarnings,
      workHours,
      approvedHours,
    };
  }, [filteredReports]);

  const breakdowns = useMemo(
    () => buildVendorEarningsBreakdowns(filteredReports),
    [filteredReports]
  );

  const handleExportCsv = () => {
    if (filteredReports.length === 0) return;
    const csv = buildVendorReportsCsv(filteredReports);
    const today = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `futurezar-vendor-${mode}-${today}.csv`);
  };

  const activeBreakdownRows =
    breakdownTab === 'member'
      ? breakdowns.byMember
      : breakdownTab === 'project'
        ? breakdowns.byProject
        : breakdowns.byDate;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            {mode === 'earnings' ? 'Team Earnings' : 'Vendor Team Reports'}
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {mode === 'earnings'
              ? 'Real Firestore earnings summaries broken down by team member, project, and work date. Scoped strictly to your authorized team.'
              : 'Filter, inspect, and export work hours, approved hours, and earnings reports for your vendor team.'}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleExportCsv}
          disabled={filteredReports.length === 0}
        >
          <Download className="h-4 w-4" /> Export CSV
        </Button>
      </div>

      {/* Filters Card (All 11 Required Filters) */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
          <div className="inline-flex items-center gap-2 text-sm font-bold text-[#16324F]">
            <Filter className="h-4 w-4 text-[#159BD7]" /> Filters
          </div>
          <button
            type="button"
            onClick={() => setFilters(INITIAL_FILTERS)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#159BD7] hover:underline"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Filters
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {DATE_FILTER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setFilters((prev) => ({ ...prev, datePreset: preset.id }))}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                filters.datePreset === preset.id
                  ? 'bg-[#159BD7] text-white'
                  : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F] hover:border-[#159BD7]/50'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {filters.datePreset === 'custom' && (
            <>
              <div>
                <label htmlFor="vr-start" className="mb-1 block text-xs font-semibold text-[#64748B]">From Date</label>
                <input
                  id="vr-start"
                  type="date"
                  value={filters.customStart}
                  onChange={(e) => setFilters({ ...filters, customStart: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="vr-end" className="mb-1 block text-xs font-semibold text-[#64748B]">To Date</label>
                <input
                  id="vr-end"
                  type="date"
                  value={filters.customEnd}
                  onChange={(e) => setFilters({ ...filters, customEnd: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                />
              </div>
            </>
          )}

          <div>
            <label htmlFor="vr-member" className="mb-1 block text-xs font-semibold text-[#64748B]">Team Member</label>
            <select
              id="vr-member"
              value={filters.memberId}
              onChange={(e) => setFilters({ ...filters, memberId: e.target.value })}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Team Members</option>
              {teamMembers.map((m) => (
                <option key={m.id} value={m.id}>{m.fullName} ({m.status})</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="vr-project" className="mb-1 block text-xs font-semibold text-[#64748B]">Project</label>
            <select
              id="vr-project"
              value={filters.project}
              onChange={(e) => setFilters({ ...filters, project: e.target.value })}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Projects</option>
              {uniqueProjects.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="vr-work" className="mb-1 block text-xs font-semibold text-[#64748B]">Work Status</label>
            <select
              id="vr-work"
              value={filters.workStatus}
              onChange={(e) => setFilters({ ...filters, workStatus: e.target.value })}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Work Statuses</option>
              {['Submitted', 'In Progress', 'Completed', 'Reviewed', 'Approved', 'Pending'].map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="vr-approval" className="mb-1 block text-xs font-semibold text-[#64748B]">Approval Status</label>
            <select
              id="vr-approval"
              value={filters.approvalStatus}
              onChange={(e) => setFilters({ ...filters, approvalStatus: e.target.value })}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="ALL">All Approval Statuses</option>
              {['Pending', 'Approved', 'Rejected', 'Under Review'].map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="vr-search" className="mb-1 block text-xs font-semibold text-[#64748B]">Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                id="vr-search"
                type="text"
                placeholder="Search member, project, date, or remarks..."
                value={filters.search}
                onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </Card>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Total Team Earnings" value={formatCurrency(totals.totalEarnings)} subtitle="Filtered period total" tone="navy" icon={IndianRupee} />
        <KpiCard label="Approved Earnings" value={formatCurrency(totals.approvedEarnings)} subtitle={`${totals.approvedHours.toFixed(1)} approved hrs`} tone="sky" icon={CheckCircle2} />
        <KpiCard label="Pending Earnings" value={formatCurrency(totals.pendingEarnings)} subtitle="Awaiting Finance approval" tone="orange" icon={Clock} />
        <KpiCard label="Total Work Hours" value={`${totals.workHours.toFixed(1)} hrs`} subtitle={`${filteredReports.length} report record(s)`} tone="navy" icon={Clock} />
      </div>

      {/* Member-wise / Project-wise / Date-wise Breakdown (Team Earnings mode) */}
      {mode === 'earnings' && (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF0] px-5 py-4">
            <h2 className="font-display text-lg font-bold text-[#16324F]">Earnings Breakdown</h2>
            <div className="flex gap-1.5">
              {[
                { id: 'member', label: 'Member-Wise' },
                { id: 'project', label: 'Project-Wise' },
                { id: 'date', label: 'Date-Wise' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBreakdownTab(t.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                    breakdownTab === t.id
                      ? 'bg-[#16324F] text-white'
                      : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">
                    {breakdownTab === 'member' ? 'Team Member' : breakdownTab === 'project' ? 'Project' : 'Work Date'}
                  </th>
                  <th className="px-4 py-3">Reports</th>
                  <th className="px-4 py-3">Work Hours</th>
                  <th className="px-4 py-3">Approved Hours</th>
                  <th className="px-4 py-3">Pending Earnings</th>
                  <th className="px-4 py-3">Approved Earnings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {activeBreakdownRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#64748B]">
                      No team earnings records found in Firestore for the selected filters.
                    </td>
                  </tr>
                ) : (
                  activeBreakdownRows.map((row) => (
                    <tr key={row.key} className="hover:bg-[#EAF7FF]/25">
                      <td className="px-4 py-3 font-bold text-[#16324F]">{row.label}</td>
                      <td className="px-4 py-3 text-[#64748B]">{row.reportsCount}</td>
                      <td className="px-4 py-3 font-semibold text-[#16324F]">{row.workHours.toFixed(1)}h</td>
                      <td className="px-4 py-3 font-semibold text-[#159BD7]">{row.approvedHours.toFixed(1)}h</td>
                      <td className="px-4 py-3 font-semibold text-amber-700">{formatCurrency(row.pendingEarnings)}</td>
                      <td className="px-4 py-3 font-display font-extrabold text-emerald-700">
                        {formatCurrency(row.approvedEarnings)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Detailed Reports Table */}
      <Card className="overflow-hidden p-0">
        <div className="border-b border-[#E5EAF0] px-5 py-4">
          <h2 className="font-display text-lg font-bold text-[#16324F]">
            {mode === 'earnings' ? 'Underlying Work & Earnings Entries' : 'Team Work & Earnings Reports'}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Team Member</th>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Work Hrs</th>
                <th className="px-4 py-3">Approved Hrs</th>
                <th className="px-4 py-3">Earnings</th>
                <th className="px-4 py-3">Work Status</th>
                <th className="px-4 py-3">Approval</th>
                <th className="px-4 py-3">Remarks</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {filteredReports.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    No vendor team work reports found for the selected filters.
                  </td>
                </tr>
              ) : (
                filteredReports.map((r) => (
                  <tr key={r.id} className="hover:bg-[#EAF7FF]/25">
                    <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#16324F]">{r.date || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-bold text-[#16324F]">{r.memberName}</td>
                    <td className="px-4 py-3 text-[#64748B]">{r.project}</td>
                    <td className="whitespace-nowrap px-4 py-3">{r.workHours}h</td>
                    <td className="whitespace-nowrap px-4 py-3 font-bold text-[#159BD7]">{r.approvedHours}h</td>
                    <td className="whitespace-nowrap px-4 py-3 font-bold text-emerald-700">{formatCurrency(r.earningAmount)}</td>
                    <td className="whitespace-nowrap px-4 py-3"><Badge autoStatus>{r.workStatus}</Badge></td>
                    <td className="whitespace-nowrap px-4 py-3"><Badge autoStatus>{r.approvalStatus}</Badge></td>
                    <td className="max-w-[180px] truncate px-4 py-3 text-[#64748B]">{r.remarks || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
