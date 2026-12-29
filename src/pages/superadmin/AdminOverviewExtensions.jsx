import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  Calendar,
  Clock,
  CreditCard,
  Database,
  FileBarChart2,
  FileText,
  IndianRupee,
  Landmark,
  Loader2,
  MessageSquare,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { KpiCard } from '../../components/common/Card';
import {
  fetchCommandCenterOverview,
  searchCommandCenter,
} from '../../services/adminCommandCenterService';

const RANGE_OPTIONS = [
  { id: 'all', label: 'All Time' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: '90d', label: 'Last 90 Days' },
];

export function AdminPermissionAwareSearchBar({ onNavigateTarget }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setOpen(false);
      return undefined;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await searchCommandCenter({ q: trimmed });
        setResults(res.results || []);
        setOpen(true);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="relative w-full max-w-md">
      <div className="flex items-center gap-2 rounded-xl border border-white/25 bg-white/15 px-3 py-1.5 backdrop-blur-md">
        <Search className="h-3.5 w-3.5 shrink-0 text-[#EAF7FF]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search candidates, staff, inquiries, orders, withdrawals..."
          aria-label="Permission-aware Command Center search"
          className="w-full bg-transparent text-xs text-white placeholder-slate-200/75 focus:outline-none"
        />
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-[#EAF7FF]" />}
        {query && !loading && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setResults([]);
              setOpen(false);
            }}
            className="text-slate-200 hover:text-white"
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-10 z-40 max-h-72 overflow-y-auto rounded-2xl border border-[#E5EAF0] bg-white p-2 text-xs text-[#16324F] shadow-xl">
          {results.length === 0 ? (
            <div className="p-3 text-center text-[#64748B]">No authorized records matched "{query}".</div>
          ) : (
            results.map((r) => (
              <button
                key={`${r.module}:${r.id}`}
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery('');
                  onNavigateTarget?.({
                    tab: r.targetTab,
                    subTab: r.targetSubTab || '',
                  });
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left hover:bg-[#EAF7FF]/70"
              >
                <div className="min-w-0">
                  <div className="truncate font-bold text-[#16324F]">{r.title}</div>
                  <div className="truncate text-[11px] text-[#64748B]">{r.subtitle}</div>
                </div>
                <span className="shrink-0 rounded-md bg-[#F5F8FA] px-2 py-0.5 text-[10px] font-bold uppercase text-[#159BD7]">
                  {r.module.replace('_', ' ')}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function AdminServerOperationalKpis({ onDrillDown }) {
  const [range, setRange] = useState('all');
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchCommandCenterOverview({ range })
      .then((res) => {
        if (active) setOverview(res);
      })
      .catch(() => {
        // Worker optional in offline preview
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range]);

  const k = overview?.kpis;
  if (!k && !loading) return null;

  const cards = k
    ? [
        k.pendingCorporateApprovals !== null && {
          label: 'Pending Corporate Approvals',
          value: String(k.pendingCorporateApprovals),
          subtitle: `${k.totalCorporateClients ?? 0} approved clients`,
          tone: 'orange',
          icon: Building2,
          target: { tab: 'corporate' },
        },
        k.activeDatasetTasks !== null && {
          label: 'Active Dataset Tasks',
          value: String(k.activeDatasetTasks),
          subtitle: 'FutureZar recording tasks',
          tone: 'sky',
          icon: Database,
          target: { tab: 'dataset-projects' },
        },
        k.workReportsAwaitingApproval !== null && {
          label: 'Work Reports Awaiting Approval',
          value: String(k.workReportsAwaitingApproval),
          subtitle: `${k.approvedWorkHours ?? 0} approved hrs`,
          tone: 'orange',
          icon: FileBarChart2,
          target: { tab: 'candidate-reports' },
        },
        k.pendingCandidateWithdrawals !== null && {
          label: 'Pending Withdrawals',
          value: String(k.pendingCandidateWithdrawals),
          subtitle: k.failedCandidatePayouts ? `${k.failedCandidatePayouts} failed payouts` : 'Candidate payout queue',
          tone: 'navy',
          icon: IndianRupee,
          target: { tab: 'finance', subTab: 'withdrawals', status: 'Requested' },
        },
        k.pendingPanVerifications !== null && {
          label: 'Pending PAN Verification',
          value: String(k.pendingPanVerifications),
          subtitle: 'Awaiting Finance KYC review',
          tone: 'orange',
          icon: FileText,
          target: { tab: 'finance', subTab: 'pan_kyc', status: 'UnderReview' },
        },
        k.pendingBankVerifications !== null && {
          label: 'Pending Bank Verification',
          value: String(k.pendingBankVerifications),
          subtitle: 'Awaiting bank account review',
          tone: 'sky',
          icon: Landmark,
          target: { tab: 'finance', subTab: 'bank_kyc', status: 'UnderReview' },
        },
        k.openClientInquiries !== null && {
          label: 'Open Client Inquiries',
          value: String(k.openClientInquiries),
          subtitle: `${k.quotationsAwaitingAction ?? 0} quotes awaiting action`,
          tone: 'sky',
          icon: MessageSquare,
          target: { tab: 'marketplace-ops', subTab: 'inquiries' },
        },
        k.activeMarketplaceDatasets !== null && {
          label: 'Published Marketplace Datasets',
          value: String(k.activeMarketplaceDatasets),
          subtitle: 'Live in client sample library',
          tone: 'navy',
          icon: Database,
          target: { tab: 'marketplace-ops', subTab: 'datasets' },
        },
        k.pendingClientPayments !== null && {
          label: 'Pending Client Payments',
          value: String(k.pendingClientPayments),
          subtitle: `${k.activeDatasetEntitlements ?? 0} active entitlements`,
          tone: 'orange',
          icon: CreditCard,
          target: { tab: 'payments-access', subTab: 'orders' },
        },
        k.upcomingMeetings !== null && {
          label: 'Upcoming Calendly Meetings',
          value: String(k.upcomingMeetings),
          subtitle: 'Scheduled client consultations',
          tone: 'sky',
          icon: Calendar,
          target: { tab: 'meetings', subTab: 'meetings' },
        },
        k.careersApplicationsAwaitingReview !== null && {
          label: 'Careers Apps Awaiting Review',
          value: String(k.careersApplicationsAwaitingReview),
          subtitle: 'Recruitment pipeline',
          tone: 'navy',
          icon: Briefcase,
          target: { tab: 'careers', subTab: 'applications' },
        },
        k.rejectedSuspendedCandidates !== null && {
          label: 'Rejected / Suspended Candidates',
          value: String(k.rejectedSuspendedCandidates),
          subtitle: `${k.verifiedCandidates ?? 0} verified • ${k.pendingVerificationCandidates ?? 0} pending`,
          tone: 'navy',
          icon: ShieldCheck,
          target: { tab: 'candidates', view: 'REJECTED_SUSPENDED' },
        },
      ].filter(Boolean)
    : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#159BD7]" />
          <h2 className="font-display text-sm font-bold text-[#16324F]">
            Cross-Module Operational Telemetry (Server-Authoritative)
          </h2>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setRange(opt.id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                range === opt.id
                  ? 'bg-[#16324F] text-white'
                  : 'border border-[#E5EAF0] bg-white text-[#64748B] hover:border-[#159BD7] hover:text-[#16324F]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {overview?.completeness && !overview.completeness.complete && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
          Notice: Collection scan limit reached for{' '}
          <strong>{(overview.completeness.truncatedCollections || []).join(', ')}</strong>. Metrics reflect the scanned window rather than an unbounded collection total.
        </div>
      )}

      {loading && !k ? (
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4 text-xs text-[#64748B]">
          Loading server-authoritative operational metrics...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map((card) => (
            <KpiCard
              key={card.label}
              label={card.label}
              value={card.value}
              subtitle={card.subtitle}
              tone={card.tone}
              icon={card.icon}
              onClick={() => onDrillDown?.(card.target)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
