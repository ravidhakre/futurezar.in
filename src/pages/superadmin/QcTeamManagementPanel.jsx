import React, { useMemo, useState } from 'react';
import { collection, limit, query } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Settings,
  ShieldCheck,
  Users,
  Video,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import { FormCheckbox, FormInput } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  computeQcTeamMetrics,
  computeSuperAdminQcQueueSummary,
  updateQcStaffConfiguration,
} from '../../services/qcAssignmentService';

const INITIAL_TEAM_DATA = {
  staffRaw: [],
  submissionsRaw: [],
};

export default function QcTeamManagementPanel({ onNotify, onOpenQcQueue }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL'); // ALL | ACTIVE | INACTIVE
  const [editingMember, setEditingMember] = useState(null);
  const [maxWorkloadInput, setMaxWorkloadInput] = useState('15');
  const [skillsInput, setSkillsInput] = useState('');
  const [availableInput, setAvailableInput] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const { data, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db) return null;
      return {
        staffRaw: {
          type: 'collection',
          query: query(collection(db, 'staff_profiles'), limit(200)),
        },
        submissionsRaw: {
          type: 'collection',
          query: query(collection(db, 'dataset_video_submissions'), limit(500)),
        },
      };
    },
    INITIAL_TEAM_DATA,
    []
  );

  const normalizedSubs = useMemo(
    () =>
      (data.submissionsRaw || []).map((s) => ({
        ...s,
        submittedAtIso: serializeSnapshotTimestamp(s.submittedAt) || s.createdAtIso || '',
        reviewedAtIso: serializeSnapshotTimestamp(s.reviewedAt) || '',
      })),
    [data.submissionsRaw]
  );

  const teamRows = useMemo(
    () =>
      computeQcTeamMetrics({
        staffList: data.staffRaw || [],
        submissions: normalizedSubs,
      }),
    [data.staffRaw, normalizedSubs]
  );

  const queueSummary = useMemo(
    () =>
      computeSuperAdminQcQueueSummary({
        submissions: normalizedSubs,
        staffList: data.staffRaw || [],
      }),
    [normalizedSubs, data.staffRaw]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teamRows.filter((row) => {
      if (statusFilter === 'ACTIVE' && row.status !== 'ACTIVE') return false;
      if (statusFilter === 'INACTIVE' && row.status === 'ACTIVE') return false;
      if (q) {
        const hay = `${row.fullName} ${row.email} ${row.designation} ${row.qcSkills.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [teamRows, search, statusFilter]);

  const openConfigModal = (member) => {
    setEditingMember(member);
    setMaxWorkloadInput(String(member.maxActiveWorkload));
    setSkillsInput((member.qcSkills || []).join(', '));
    setAvailableInput(member.qcAvailable !== false);
    setSaveError('');
  };

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    if (!editingMember) return;
    setSaving(true);
    setSaveError('');
    try {
      await updateQcStaffConfiguration({
        staffUid: editingMember.uid,
        qcMaxActiveWorkload: Number(maxWorkloadInput),
        qcSkills: skillsInput,
        qcAvailable: availableInput,
      });
      onNotify?.(`Updated QC workload settings for ${editingMember.fullName}.`);
      setEditingMember(null);
    } catch (err) {
      setSaveError(err?.message || 'Unable to update QC staff configuration.');
    } finally {
      setSaving(false);
    }
  };

  const totalCapacity = teamRows.reduce(
    (sum, r) => (r.status === 'ACTIVE' && r.hasQcPermission && r.qcAvailable ? sum + r.maxActiveWorkload : sum),
    0
  );
  const totalActiveLoad = teamRows.reduce((sum, r) => sum + r.currentWorkload, 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
                <Users className="h-3.5 w-3.5 text-[#38BDF8]" /> QC Team Management &amp; Auto-Assignment
              </span>
              <LiveStatusBadge status={syncStatus} />
            </div>
            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              QC Reviewer Roster &amp; Workload Balancing
            </h1>
            <p className="mt-0.5 max-w-2xl text-xs text-slate-200/90">
              Reuses existing staff accounts with <code className="rounded bg-white/15 px-1 py-0.5 text-[11px]">qc.review</code> permission. Configure max active workloads, availability, and task/language expertise for automatic round-robin assignment.
            </p>
          </div>
          {onOpenQcQueue && (
            <Button size="sm" variant="primary" onClick={onOpenQcQueue}>
              <Video className="h-3.5 w-3.5" /> Open Video QC Queue
            </Button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <KpiCard label="Active QC Staff" value={String(queueSummary.activeQcStaff)} subtitle={`of ${teamRows.length} QC accounts`} tone="sky" icon={ShieldCheck} />
        <KpiCard label="Pending QC" value={String(queueSummary.totalPendingQc)} subtitle={`${queueSummary.unassignedVideos} unassigned`} tone="orange" icon={Clock} />
        <KpiCard label="Assigned / In Review" value={`${queueSummary.assignedVideos} / ${queueSummary.inReview}`} subtitle="Active reviewer queue" tone="navy" icon={Video} />
        <KpiCard label="Overdue Reviews" value={String(queueSummary.overdueReviews)} subtitle="Past deadline / 48h" tone="orange" icon={AlertTriangle} />
        <KpiCard label="Completed Today" value={String(queueSummary.completedToday)} subtitle="Reviewed today" tone="sky" icon={CheckCircle2} />
        <KpiCard label="Team Capacity" value={`${totalActiveLoad} / ${totalCapacity}`} subtitle="Active load vs max" tone="navy" icon={Users} />
      </div>

      {/* Team Table */}
      <Card className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-base font-bold text-[#16324F]">
              QC Staff Accounts ({filteredRows.length})
            </h2>
            <p className="text-xs text-[#64748B]">
              Grant <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px]">qc.review</code> permission in Staff Management to add more reviewers — no duplicate accounts needed.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F]"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">Active Only</option>
              <option value="INACTIVE">Inactive Only</option>
            </select>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search reviewer name, email, skill..."
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] sm:w-56"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
            <span>Loading QC team workload telemetry...</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-3.5 py-3">QC Staff Member</th>
                  <th className="px-3.5 py-3">Status &amp; Auto-Assign</th>
                  <th className="px-3.5 py-3">Workload</th>
                  <th className="px-3.5 py-3">Pending / In Review</th>
                  <th className="px-3.5 py-3">Completed / Overdue</th>
                  <th className="px-3.5 py-3">Avg Review Time</th>
                  <th className="px-3.5 py-3">Skills / Expertise</th>
                  <th className="px-3.5 py-3 text-right">Configure</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-sm text-[#64748B]">
                      No QC Staff accounts found. Provision a Quality Analyst or grant <code className="rounded bg-slate-100 px-1 py-0.5">qc.review</code> in Staff Management.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((member) => {
                    const loadPct = Math.min(
                      100,
                      Math.round((member.currentWorkload / Math.max(1, member.maxActiveWorkload)) * 100)
                    );
                    return (
                      <tr key={member.uid} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">{member.fullName}</div>
                          <div className="text-[11px] text-[#64748B]">{member.email} • {member.designation}</div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={member.status === 'ACTIVE' ? 'success' : 'danger'}>
                              {member.status}
                            </Badge>
                            {member.eligibleForAutoAssign ? (
                              <Badge variant="sky">Auto-Assign Ready</Badge>
                            ) : (
                              <Badge variant="warning">
                                {!member.hasQcPermission
                                  ? 'No qc.review'
                                  : !member.qcAvailable
                                    ? 'Paused'
                                    : member.currentWorkload >= member.maxActiveWorkload
                                      ? 'At Capacity'
                                      : 'Inactive'}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="font-bold text-[#16324F]">
                            {member.currentWorkload} / {member.maxActiveWorkload}
                          </div>
                          <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-200">
                            <div
                              className={`h-full ${
                                loadPct >= 95 ? 'bg-rose-500' : loadPct >= 75 ? 'bg-amber-500' : 'bg-[#159BD7]'
                              }`}
                              style={{ width: `${loadPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[#475569]">
                          <strong>{member.pendingReviews}</strong> pending • <strong>{member.inReview}</strong> in review
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <span className="font-semibold text-emerald-700">{member.completedReviews} done</span>
                          {member.overdueReviews > 0 && (
                            <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                              {member.overdueReviews} overdue
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[#475569]">
                          {member.avgReviewMinutes !== null ? `${member.avgReviewMinutes} min` : '—'}
                        </td>
                        <td className="px-3.5 py-3">
                          {member.qcSkills.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {member.qcSkills.map((sk) => (
                                <span
                                  key={sk}
                                  className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#334155]"
                                >
                                  {sk}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#94A3B8]">Generalist (All)</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <Button size="sm" variant="outline" onClick={() => openConfigModal(member)}>
                            <Settings className="h-3.5 w-3.5" /> Configure
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Configure QC Staff Modal */}
      <Modal
        isOpen={Boolean(editingMember)}
        onClose={() => !saving && setEditingMember(null)}
        title={editingMember ? `Configure QC Staff — ${editingMember.fullName}` : ''}
        subtitle={editingMember?.email || ''}
        size="sm"
      >
        {editingMember && (
          <form onSubmit={handleSaveConfig} className="space-y-4 text-xs">
            <FormInput
              label="Maximum Active Workload (1–500 videos)"
              type="number"
              min={1}
              max={500}
              value={maxWorkloadInput}
              onChange={(e) => setMaxWorkloadInput(e.target.value)}
              required
            />
            <FormInput
              label="Task Category / Language Skills (Comma-Separated, Optional)"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              placeholder="e.g. Household Activities, Hindi, Kitchen"
            />
            <FormCheckbox
              id="qc-staff-available"
              checked={availableInput}
              onChange={(e) => setAvailableInput(e.target.checked)}
              label="Available for Automatic QC Assignment"
            />
            {saveError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-rose-800">
                {saveError}
              </div>
            )}
            <div className="flex justify-end gap-2 border-t border-[#E5EAF0] pt-3">
              <Button type="button" size="sm" variant="outline" onClick={() => setEditingMember(null)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="cta" disabled={saving}>
                {saving ? 'Saving...' : 'Save Configuration'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
