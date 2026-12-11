import React from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Clock,
  FileSignature,
  GraduationCap,
  IndianRupee,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { BrandAreaChart } from '../../../components/charts/DashboardCharts';
import CandidateStatusHistoryCard from '../../../components/candidate/CandidateStatusHistoryCard';
import CandidateReconciliationSummaryCard from '../../../components/candidate/CandidateReconciliationSummaryCard';
import { LIFECYCLE_PROGRESSION_ORDER } from '../../../data/candidateLifecycle';
import { formatCurrency } from '../../../utils/formatters';

export default function CandidateOverviewSection({
  profile,
  metrics,
  permissions,
  notifications,
  statusHistory = [],
  historyLoading = false,
  reconciliationSummary = null,
  earningsChart,
  isDemoActive,
  onNavigate,
}) {
  const { meta, lifecycleState, isRestricted } = permissions;
  const trainingPct = Math.min(
    100,
    Math.round(((metrics.trainingHoursCompleted || 0) / Math.max(1, metrics.trainingTargetHours || 12)) * 100)
  );

  const showLiveMetrics = !isRestricted && meta.stepIndex >= 5;
  const showWorkMetrics = !isRestricted && meta.stepIndex >= 7;

  return (
    <div className="space-y-6">
      {/* Top Identity & Application Lifecycle Banner */}
      <div className="rounded-3xl bg-[#16324F] p-5 text-white shadow-card sm:p-7">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                Candidate ID: {profile.candidateId}
              </span>
              <Badge variant={meta.badgeVariant}>{lifecycleState}</Badge>
              {isDemoActive && (
                <span className="inline-flex rounded-full bg-[#FF8A35] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                  DEV DEMO DATA
                </span>
              )}
            </div>
            <h1 className="mt-3 font-display text-2xl font-extrabold sm:text-3xl break-words">
              Welcome back, {profile.fullName}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-300">{meta.summary}</p>
          </div>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            <Button variant="cta" size="sm" onClick={() => onNavigate(meta.nextActionRoute)}>
              {meta.nextActionLabel} <ArrowRight className="h-4 w-4" />
            </Button>
            {permissions.canViewNotifications && (
              <Button variant="outlineLight" size="sm" onClick={() => onNavigate('/candidate/notifications')}>
                <Bell className="h-4 w-4" /> Notifications
              </Button>
            )}
          </div>
        </div>

        {/* 4 Core Onboarding & Compliance Status Pills */}
        <div className="mt-6 grid grid-cols-2 gap-3 border-t border-white/15 pt-5 lg:grid-cols-4">
          {[
            { label: 'Application Status', value: lifecycleState, icon: ShieldCheck },
            { label: 'KYC Status', value: meta.kycStatus, icon: CheckCircle2 },
            { label: 'Agreement Status', value: meta.agreementStatus, icon: FileSignature },
            { label: 'Training Status', value: meta.trainingStatus, icon: GraduationCap },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="rounded-2xl bg-white/10 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                  <Icon className="h-3.5 w-3.5 text-[#159BD7]" /> {item.label}
                </div>
                <div className="mt-1.5 font-display text-sm font-bold text-white">{item.value}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Candidate Lifecycle Progression Track */}
      {!isRestricted && (
        <Card padding="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#16324F]">Candidate Lifecycle Progress</h2>
              <p className="text-xs text-[#64748B]">
                Sections and actions unlock automatically as FutureZar verifies each milestone.
              </p>
            </div>
            <span className="text-xs font-bold text-[#159BD7]">
              Stage {Math.max(1, meta.stepIndex + 1)} of {LIFECYCLE_PROGRESSION_ORDER.length}
            </span>
          </div>
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
            {LIFECYCLE_PROGRESSION_ORDER.map((step, idx) => {
              const done = idx < meta.stepIndex;
              const current = idx === meta.stepIndex;
              return (
                <div
                  key={step}
                  className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : current
                        ? 'border-[#159BD7] bg-[#EAF7FF] text-[#159BD7]'
                        : 'border-[#E5EAF0] bg-[#F5F8FA] text-[#64748B]'
                  }`}
                >
                  <span className="font-mono text-[10px]">{idx + 1}.</span>
                  <span>{step}</span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Required Overview KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Training Hours"
          value={showLiveMetrics ? `${metrics.trainingHoursCompleted} / ${metrics.trainingTargetHours} hrs` : `0 / ${metrics.trainingTargetHours} hrs`}
          subtitle={showLiveMetrics ? `${trainingPct}% of target completed` : 'Unlocks upon Approval'}
          tone="sky"
          icon={BookOpen}
        />
        <KpiCard
          label="Approved Work Hours"
          value={showWorkMetrics ? `${metrics.approvedWorkHours} hrs` : '0 hrs'}
          subtitle={showWorkMetrics ? `Pending review: ${metrics.pendingWorkHours} hrs` : 'Available once Work Active'}
          tone="emerald"
          icon={Clock}
        />
        <KpiCard
          label="Available Wallet Balance"
          value={showWorkMetrics ? formatCurrency(metrics.availableWalletBalance) : '₹0'}
          subtitle="Read-only verified ledger"
          tone="navy"
          icon={Wallet}
        />
        <KpiCard
          label="Pending Earnings"
          value={showWorkMetrics ? formatCurrency(metrics.pendingEarnings) : '₹0'}
          subtitle={showWorkMetrics ? `Pending work: ${metrics.pendingWorkHours} hrs` : 'Accrues after QA approval'}
          tone="orange"
          icon={IndianRupee}
        />
      </div>

      {/* Provisional Daily Advances & Final Reconciliation (8 Separate Metrics) */}
      <CandidateReconciliationSummaryCard
        summary={reconciliationSummary}
        showLiveData={showWorkMetrics}
      />

      {/* Assigned Project + Training Target + Earnings Trend */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-[#16324F]">Assigned Project</h2>
              <Briefcase className="h-5 w-5 text-[#159BD7]" />
            </div>

            {permissions.canViewProjects ? (
              <div className="mt-4 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/55 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#159BD7]">{metrics.assignedProjectId}</span>
                  <Badge variant="success">{lifecycleState === 'Work Active' ? 'Active' : 'Queued'}</Badge>
                </div>
                <h3 className="mt-1.5 font-display text-base font-bold text-[#16324F]">{metrics.assignedProject}</h3>
                <p className="mt-1 text-xs text-[#64748B]">Rate: {metrics.hourlyRateLabel}</p>
                <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-white p-2.5 border border-[#E5EAF0]">
                    <div className="text-[#64748B]">Approved Hours</div>
                    <div className="mt-0.5 font-display text-base font-extrabold text-[#16324F]">
                      {showWorkMetrics ? `${metrics.approvedWorkHours}h` : '0h'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white p-2.5 border border-[#E5EAF0]">
                    <div className="text-[#64748B]">Pending Hours</div>
                    <div className="mt-0.5 font-display text-base font-extrabold text-[#FF8A35]">
                      {showWorkMetrics ? `${metrics.pendingWorkHours}h` : '0h'}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-5 text-center">
                <p className="text-sm font-semibold text-[#16324F]">No Active Project Assigned Yet</p>
                <p className="mt-1 text-xs text-[#64748B]">
                  Projects are allocated once your onboarding compliance and SOP training milestones are completed.
                </p>
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={() => onNavigate('/candidate/projects')}>
              Open My Projects
            </Button>
            <Button variant="outline" size="sm" onClick={() => onNavigate('/candidate/training')}>
              Training Progress ({showLiveMetrics ? `${trainingPct}%` : '0%'})
            </Button>
          </div>
        </Card>

        <Card className="lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Weekly Earnings Snapshot</h2>
              <p className="text-xs text-[#64748B]">Read-only approved vs. pending earnings (₹)</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/candidate/earnings')}>
              Full Earnings
            </Button>
          </div>
          {showWorkMetrics ? (
            <BrandAreaChart
              data={earningsChart}
              xKey="week"
              height={220}
              series={[
                { key: 'approved', label: 'Approved (₹)', color: '#159BD7' },
                { key: 'pending', label: 'Pending QA (₹)', color: '#FF8A35' },
              ]}
            />
          ) : (
            <div className="flex h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center">
              <IndianRupee className="h-8 w-8 text-[#64748B]/50" />
              <p className="mt-2 text-sm font-semibold text-[#16324F]">No Earnings Recorded Yet</p>
              <p className="mt-1 max-w-sm text-xs text-[#64748B]">
                Earnings charts populate automatically once your work reports are approved during Work Active status.
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* Immutable Candidate Status History */}
      <CandidateStatusHistoryCard history={statusHistory} loading={historyLoading} compact />

      {/* Recent Notifications */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Notifications</h2>
            <p className="text-xs text-[#64748B]">Status updates across QA reviews, training, compliance, and payouts.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onNavigate('/candidate/notifications')}>
            View All
          </Button>
        </div>
        {notifications.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#64748B]">No notifications right now.</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {notifications.slice(0, 4).map((n) => (
              <div
                key={n.id}
                className={`rounded-2xl border p-4 ${
                  n.unread ? 'border-[#159BD7]/30 bg-[#EAF7FF]/50' : 'border-[#E5EAF0] bg-[#F5F8FA]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="sky">{n.category}</Badge>
                  <span className="text-[11px] font-medium text-[#64748B]">{n.time}</span>
                </div>
                <div className="mt-2 text-sm font-bold text-[#16324F]">{n.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{n.detail}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
