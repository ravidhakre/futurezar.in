import React, { useState } from 'react';
import { CalendarCheck, CheckCircle2, ClipboardList, Lock } from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import DataTable from '../../../components/common/DataTable';
import { BrandBarChart } from '../../../components/charts/DashboardCharts';
import { FormInput, FormTextarea } from '../../../components/common/FormControls';
import LockedFeatureBanner from './LockedFeatureBanner';
import { formatCurrency } from '../../../utils/formatters';

export function CandidateDailyReportsSection({
  dailyReports,
  metrics,
  permissions,
  onAddDailyReport,
  onNavigate,
}) {
  const [date, setDate] = useState('2026-12-11');
  const [hours, setHours] = useState('');
  const [clipsCount, setClipsCount] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState('');

  if (!permissions.canViewWorkReports) {
    return (
      <LockedFeatureBanner
        title="Daily Work Reports Locked"
        reason="Daily work logging opens once your SOP training is completed and your account enters Work Active."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Work Active"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setSubmittedNotice('');
    const h = Number(hours);
    const c = Number(clipsCount);
    if (!Number.isFinite(h) || h <= 0 || h > 12) {
      setError('Enter valid submitted hours between 0.5 and 12.');
      return;
    }
    if (!Number.isFinite(c) || c < 1) {
      setError('Enter at least 1 recorded batch/clip.');
      return;
    }
    if (!notes.trim()) {
      setError('Provide a short summary of completed tasks.');
      return;
    }

    onAddDailyReport({
      id: `DWR-DEMO-${109 + dailyReports.length}`,
      date,
      project: metrics.assignedProjectId,
      submittedHours: h,
      approvedHours: 0, // Always 0 until verified by backend QA
      clipsCount: c,
      qaScore: 'Pending',
      status: 'Pending Review',
      notes: notes.trim(),
    });
    setHours('');
    setClipsCount('');
    setNotes('');
    setSubmittedNotice('Daily Work Report queued in local DEV DEMO state with 0 approved hours pending QA verification.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Daily Work Reports</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Log daily completed sessions. Approved work hours are read-only and assigned strictly after FutureZar QA verification.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#64748B]">
          <Lock className="h-3.5 w-3.5 text-[#159BD7]" /> Approved hours cannot be edited by candidate
        </span>
      </div>

      {permissions.canSubmitDailyReport && (
        <Card>
          <h2 className="font-display text-lg font-bold text-[#16324F]">Submit Daily Work Report (Demo)</h2>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormInput label="Work Date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
              <FormInput
                label="Submitted Hours"
                type="number"
                step="0.5"
                min="0.5"
                max="12"
                required
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                placeholder="e.g., 3.5"
              />
              <FormInput
                label="Synced Clips / Batches"
                type="number"
                min="1"
                required
                value={clipsCount}
                onChange={(e) => setClipsCount(e.target.value)}
                placeholder="e.g., 12"
              />
            </div>
            <FormTextarea
              label="Activity Summary"
              rows={2}
              required
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize recorded task batches and any lighting/environment notes..."
            />
            {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}
            {submittedNotice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" /> {submittedNotice}
              </div>
            )}
            <Button type="submit" variant="cta" size="sm">
              <ClipboardList className="h-4 w-4" /> Submit Daily Report
            </Button>
          </form>
        </Card>
      )}

      <DataTable
        columns={[
          { key: 'id', label: 'Report ID' },
          { key: 'date', label: 'Date' },
          { key: 'project', label: 'Project' },
          { key: 'submittedHours', label: 'Submitted Hrs', render: (r) => `${r.submittedHours}h` },
          {
            key: 'approvedHours',
            label: 'Approved Hrs (Read-Only)',
            render: (r) => <span className="font-bold text-[#159BD7]">{r.approvedHours}h</span>,
          },
          { key: 'qaScore', label: 'QA Score' },
          { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
        ]}
        data={dailyReports}
        searchableKeys={['id', 'date', 'project', 'notes']}
        filterKey="status"
        pageSize={6}
      />
    </div>
  );
}

export function CandidateWeeklyReportsSection({ weeklyReports, permissions, onNavigate }) {
  if (!permissions.canViewWorkReports) {
    return (
      <LockedFeatureBanner
        title="Weekly Work Reports Locked"
        reason="Weekly QA rollups and approved hour summaries unlock once your account is active on assigned work."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Work Active"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Weekly Work Reports</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Consolidated weekly submitted vs. QA-approved hours and verified earnings rollups.
        </p>
      </div>

      <Card>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[#16324F]">Weekly Approved vs. Pending Hours</h2>
            <p className="text-xs text-[#64748B]">Read-only QA reconciled totals</p>
          </div>
          <CalendarCheck className="h-5 w-5 text-[#159BD7]" />
        </div>
        <BrandBarChart
          data={weeklyReports}
          xKey="week"
          height={250}
          series={[
            { key: 'approvedHours', label: 'Approved Hours', color: '#159BD7' },
            { key: 'pendingHours', label: 'Pending Review Hours', color: '#FF8A35' },
          ]}
        />
      </Card>

      <DataTable
        columns={[
          { key: 'week', label: 'Week Period', render: (r) => <span className="font-semibold text-[#16324F]">{r.week}</span> },
          { key: 'submittedHours', label: 'Submitted', render: (r) => `${r.submittedHours}h` },
          { key: 'approvedHours', label: 'Approved', render: (r) => <span className="font-bold text-[#159BD7]">{r.approvedHours}h</span> },
          { key: 'pendingHours', label: 'Pending', render: (r) => `${r.pendingHours}h` },
          { key: 'qaAvg', label: 'Avg. QA' },
          { key: 'earned', label: 'Approved Value', render: (r) => <span className="font-bold">{formatCurrency(r.earned)}</span> },
          { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
        ]}
        data={weeklyReports}
        searchableKeys={['week', 'status']}
      />
    </div>
  );
}
