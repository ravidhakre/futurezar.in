import React from 'react';
import {
  Activity,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Clock,
  IndianRupee,
  RefreshCw,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { formatCurrency } from '../../../utils/formatters';

export default function VendorOverviewSection({
  profile,
  metrics,
  teamMembers = [],
  tasks = [],
  workReports = [],
  loading = false,
  onRefresh,
  onNavigateTab,
}) {
  const recentActivity = [
    ...tasks.slice(0, 5).map((t) => ({
      id: `task-${t.id}`,
      title: t.title,
      detail: `${t.assigneeName || 'Team Member'} • ${t.projectName || 'Project'} • Due: ${t.deadline || 'None'}`,
      status: t.status,
      sortKey: t.updatedAtIso || t.createdAtIso || '',
    })),
    ...workReports.slice(0, 5).map((r) => ({
      id: `rpt-${r.id}`,
      title: `${r.memberName} — ${r.project}`,
      detail: `${r.date || '—'} • ${r.workHours}h logged • ${r.approvedHours}h approved • ${formatCurrency(r.earningAmount)}`,
      status: r.approvalStatus,
      sortKey: r.createdAtIso || r.date || '',
    })),
  ]
    .sort((a, b) => String(b.sortKey || '').localeCompare(String(a.sortKey || '')))
    .slice(0, 8);

  return (
    <div className="space-y-6">
      {/* Banner */}
      <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
              Vendor Partner Portal • Tenant-Isolated Cloud Firestore
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold sm:text-3xl">
              {profile.businessName || profile.ownerName || 'Vendor Partner Workspace'}
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              {metrics.activeTeamMembers} active team members • {metrics.totalAssignedWork} team tasks • {formatCurrency(metrics.approvedEarnings)} approved team earnings.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button variant="cta" size="sm" onClick={() => onNavigateTab('team')}>
              <UserPlus className="h-4 w-4" /> Manage Team
            </Button>
            <Button variant="primary" size="sm" onClick={() => onNavigateTab('work')}>
              <Briefcase className="h-4 w-4" /> Work Management
            </Button>
            <Button variant="outlineLight" size="sm" onClick={onRefresh} disabled={loading}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>
        </div>
      </div>

      {/* Team & Work KPIs */}
      <div>
        <h2 className="mb-3 font-display text-base font-bold text-[#16324F]">Team &amp; Operations Overview</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard label="Total Team Members" value={String(metrics.totalTeamMembers)} subtitle="Registered & invited roster" tone="navy" icon={Users} />
          <KpiCard label="Active Team Members" value={String(metrics.activeTeamMembers)} subtitle="Eligible for work assignment" tone="sky" icon={UserCheck} />
          <KpiCard label="Disabled Team Members" value={String(metrics.disabledTeamMembers)} subtitle="History preserved; no new work" tone="orange" icon={UserX} />
          <KpiCard label="Total Assigned Work" value={String(metrics.totalAssignedWork)} subtitle="All team work tasks" tone="navy" icon={ClipboardList} />
          <KpiCard label="Work In Progress" value={String(metrics.workInProgress)} subtitle="Assigned / In Progress" tone="sky" icon={Activity} />
          <KpiCard label="Completed Work" value={String(metrics.completedWork)} subtitle="Reviewed & Completed" tone="sky" icon={CheckCircle2} />
          <KpiCard label="Pending Approvals" value={String(metrics.pendingApprovals)} subtitle="Submitted tasks & pending reports" tone="orange" icon={Clock} />
          <KpiCard label="Total Team Earnings" value={formatCurrency(metrics.totalTeamEarnings)} subtitle="Approved + Pending team total" tone="navy" icon={IndianRupee} />
        </div>
      </div>

      {/* Earnings Summary Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <KpiCard
          label="Approved Team Earnings"
          value={formatCurrency(metrics.approvedEarnings)}
          subtitle={`${metrics.totalApprovedHours} approved hrs across team`}
          tone="sky"
          icon={CheckCircle2}
        />
        <KpiCard
          label="Pending Team Earnings"
          value={formatCurrency(metrics.pendingEarnings)}
          subtitle="Awaiting Finance / Super Admin approval"
          tone="orange"
          icon={Clock}
        />
      </div>

      {/* Recent Team Activity & Roster Snapshot */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Team Activity</h2>
              <p className="text-xs text-[#64748B]">Latest task assignments and work report updates</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => onNavigateTab('work')}>
              View Work <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="mt-4 space-y-2.5">
            {recentActivity.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center text-xs text-[#64748B]">
                No team tasks or work reports recorded yet. Start by inviting team members under My Team.
              </div>
            ) : (
              recentActivity.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/80 p-3.5 text-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#16324F] truncate">{item.title}</div>
                    <div className="mt-0.5 text-[#64748B] truncate">{item.detail}</div>
                  </div>
                  <Badge autoStatus>{item.status}</Badge>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Team Roster Snapshot</h2>
              <p className="text-xs text-[#64748B]">Active &amp; disabled team members</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => onNavigateTab('team')}>
              All Members <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="mt-4 space-y-2.5">
            {teamMembers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center text-xs text-[#64748B]">
                No team members added yet.
              </div>
            ) : (
              teamMembers.slice(0, 6).map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] p-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#16324F] truncate">{m.fullName}</div>
                    <div className="text-[#64748B] truncate">{m.designation} • {m.inviteStatus}</div>
                  </div>
                  <Badge variant={m.status === 'ACTIVE' ? 'success' : 'danger'}>{m.status}</Badge>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
