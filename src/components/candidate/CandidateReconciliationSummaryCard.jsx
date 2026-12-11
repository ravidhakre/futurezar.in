import React from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  CheckCircle2,
  Clock,
  IndianRupee,
  Lock,
  PlusCircle,
  ShieldCheck,
} from 'lucide-react';
import { Card } from '../common/Card';
import Badge from '../common/Badge';
import { formatCurrency } from '../../utils/formatters';

function formatHours(val) {
  if (val === null || val === undefined) return 'Pending Final';
  return `${Number(val)} hrs`;
}

function formatAmount(val, fallback = 'Pending Final') {
  if (val === null || val === undefined) return fallback;
  return formatCurrency(Number(val));
}

export default function CandidateReconciliationSummaryCard({ summary, showLiveData = true }) {
  const s = summary || {
    reportingPeriodStart: '—',
    reportingPeriodEnd: '—',
    applicableHourlyRate: 0,
    rateSnapshotId: 'N/A',
    periodStatus: 'provisional',
    dailyProvisionalHours: 0,
    dailyProvisionalEarnings: 0,
    dailyPaymentsMade: 0,
    finalApprovedHours: null,
    finalApprovedEarnings: null,
    reconciliationDifference: null,
    additionalPayable: 0,
    adjustmentUnderReview: 0,
  };

  const tiles = [
    {
      label: 'Daily Provisional Hours',
      value: showLiveData ? formatHours(s.dailyProvisionalHours) : '0 hrs',
      hint: 'Provisional daily reports (never added to Final)',
      icon: Clock,
      accent: 'text-[#159BD7] bg-[#EAF7FF]',
    },
    {
      label: 'Daily Provisional Earnings',
      value: showLiveData ? formatAmount(s.dailyProvisionalEarnings, '₹0') : '₹0',
      hint: 'Calculated at historical rate snapshot',
      icon: IndianRupee,
      accent: 'text-[#159BD7] bg-[#EAF7FF]',
    },
    {
      label: 'Daily Payments Made',
      value: showLiveData ? formatAmount(s.dailyPaymentsMade, '₹0') : '₹0',
      hint: 'Advances paid against Final Approved Earnings',
      icon: Banknote,
      accent: 'text-[#16324F] bg-slate-100',
    },
    {
      label: 'Final Approved Hours',
      value: showLiveData ? formatHours(s.finalApprovedHours) : '0 hrs',
      hint: 'Authoritative final approved hours report',
      icon: CheckCircle2,
      accent: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Final Approved Earnings',
      value: showLiveData ? formatAmount(s.finalApprovedEarnings) : '₹0',
      hint: 'Final Approved Hours × Applicable Rate',
      icon: ShieldCheck,
      accent: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Reconciliation Difference',
      value:
        showLiveData && s.reconciliationDifference !== null && s.reconciliationDifference !== undefined
          ? `${s.reconciliationDifference > 0 ? '+' : ''}${formatCurrency(s.reconciliationDifference)}`
          : showLiveData
            ? 'Pending Final'
            : '₹0',
      hint: 'Final Approved Earnings − Daily Payments Made',
      icon: ArrowRightLeft,
      accent: 'text-[#16324F] bg-slate-100',
    },
    {
      label: 'Additional Payable',
      value: showLiveData ? formatAmount(s.additionalPayable, '₹0') : '₹0',
      hint: 'Positive reconciliation balance payable',
      icon: PlusCircle,
      accent: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Adjustment Under Review',
      value: showLiveData ? formatAmount(s.adjustmentUnderReview, '₹0') : '₹0',
      hint: 'Manual review only — never auto-deducted',
      icon: AlertTriangle,
      accent:
        showLiveData && Number(s.adjustmentUnderReview || 0) > 0
          ? 'text-amber-700 bg-amber-50'
          : 'text-[#64748B] bg-slate-100',
    },
  ];

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg font-bold text-[#16324F]">
              Provisional Advances &amp; Final Reconciliation
            </h2>
            <Badge variant={s.periodStatus === 'finalized' ? 'success' : 'sky'}>
              {s.periodStatus === 'finalized' ? 'Finalized' : 'Provisional'}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-[#64748B]">
            Daily provisional payments are treated strictly as advances against Final Approved Earnings — daily and final hours are never added together.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {s.reportingPeriodStart && s.reportingPeriodStart !== '—' && (
            <span className="rounded-lg border border-[#E5EAF0] bg-[#F5F8FA] px-2.5 py-1 font-semibold text-[#16324F]">
              Period: {s.reportingPeriodStart} to {s.reportingPeriodEnd}
            </span>
          )}
          {s.applicableHourlyRate > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#159BD7]/25 bg-[#EAF7FF] px-2.5 py-1 font-semibold text-[#159BD7]">
              <Lock className="h-3 w-3" /> Rate Snapshot: ₹{s.applicableHourlyRate}/hr ({s.rateSnapshotId})
            </span>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => {
          const Icon = t.icon;
          return (
            <div
              key={t.label}
              className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA]/65 p-3.5 transition-colors hover:border-[#159BD7]/35"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  {t.label}
                </span>
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${t.accent}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 font-display text-lg font-extrabold text-[#16324F]">{t.value}</div>
              <p className="mt-1 text-[11px] leading-snug text-[#64748B]">{t.hint}</p>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
