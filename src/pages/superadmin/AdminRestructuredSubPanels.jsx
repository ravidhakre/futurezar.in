import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  HelpCircle,
  Landmark,
  LifeBuoy,
  MessageSquare,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Video,
  Wallet,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { hasModulePermission } from '../../lib/adminRbacMatrix';

// ============================================================================
// 1. PENDING APPROVALS & ALERTS HUB (Category 1 — Overview & Dashboard)
//    Strictly RBAC-filtered; every card routes directly to its real module.
// ============================================================================
export function AdminPendingApprovalsPanel({
  role = 'super_admin',
  metrics = {},
  unmatchedCount = 0,
  onNavigate,
  onOpenCandidates,
}) {
  const approvalQueues = useMemo(() => {
    const items = [
      {
        id: 'cand-verify',
        module: 'candidates',
        title: 'Candidate Verification & Profile Review',
        description: 'Newly registered contributors awaiting HR / Admin verification and onboarding.',
        count: Number(metrics.pendingVerification || 0),
        tone: 'orange',
        icon: UserCheck,
        cta: 'Review Candidates',
        action: () => onOpenCandidates?.('PENDING_VERIFICATION', 'ALL'),
      },
      {
        id: 'kyc-queue',
        module: 'kyc_verification',
        title: 'Candidate KYC & PAN/Bank Reviews',
        description: 'Submitted KYC, PAN (TDS) & bank holder verification records pending sign-off.',
        count: Number(metrics.pendingKyc || 0),
        tone: 'amber',
        icon: ShieldAlert,
        cta: 'Open KYC Queue',
        action: () => onNavigate?.('kyc'),
      },
      {
        id: 'vendor-apps',
        module: 'corporate_clients',
        title: 'Vendor Partner Applications',
        description: 'Regional staffing & data collection vendor agencies registered in Firestore.',
        count: Number(metrics.totalVendors || 0),
        countLabel: 'Vendors tracked',
        tone: 'sky',
        icon: Building2,
        cta: 'Open Vendor Applications',
        action: () => onNavigate?.('vendors-applications'),
      },
      {
        id: 'corp-apps',
        module: 'corporate_clients',
        title: 'Corporate Client Approvals',
        description: 'Enterprise AI & robotics organizations applying for Client Portal access.',
        count: Number(metrics.totalCorporateClients || 0),
        countLabel: 'Corporate accounts',
        tone: 'indigo',
        icon: ShieldCheck,
        cta: 'Review Corporate Clients',
        action: () => onNavigate?.('corporate'),
      },
      {
        id: 'unmatched-xls',
        module: 'work_reports',
        title: 'Unmatched & Conflict Excel Rows',
        description: 'Client work-report rows held for manual candidate linking before wallet credit.',
        count: Number(unmatchedCount || 0),
        tone: 'orange',
        icon: FileSpreadsheet,
        cta: 'Resolve Unmatched Rows',
        action: () => onNavigate?.('unmatched-reports'),
      },
      {
        id: 'video-qc',
        module: 'dataset_tasks',
        title: 'Video QC Review Queue',
        description: 'Submitted candidate dataset recordings awaiting manual QC approval or revision.',
        count: null,
        countLabel: 'Live B2 QC Queue',
        tone: 'sky',
        icon: Video,
        cta: 'Open Video QC',
        action: () => onNavigate?.('video-qc'),
      },
      {
        id: 'withdrawals',
        module: 'candidate_finance',
        title: 'Candidate Withdrawals & Payouts',
        description: 'Pending wallet payout approvals (2% statutory TDS + verified bank details).',
        count: null,
        countLabel: 'Finance Queue',
        tone: 'navy',
        icon: Wallet,
        cta: 'Open Candidate Finance',
        action: () => onNavigate?.('finance'),
      },
      {
        id: 'support-open',
        module: 'platform_settings',
        title: 'Open Support Tickets',
        description: 'Active candidate, client, vendor, and technical support requests.',
        count: Number(metrics.pendingSupport || 0),
        tone: 'teal',
        icon: LifeBuoy,
        cta: 'Open Support Desk',
        action: () => onNavigate?.('support'),
      },
    ];
    return items.filter((item) => hasModulePermission(role, item.module, 'view'));
  }, [role, metrics, unmatchedCount, onNavigate, onOpenCandidates]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF7FF] px-2.5 py-0.5 text-[11px] font-bold text-[#0E76A8]">
            <ClipboardCheck className="h-3.5 w-3.5" /> Operational Action Center
          </span>
          <h1 className="mt-1.5 font-display text-lg font-bold text-[#16324F] sm:text-xl">
            Pending Approvals &amp; Action Queues
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Centralized jump-point across every live approval queue permitted for your role.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onNavigate?.('overview')}>
          Back to Admin Dashboard
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {approvalQueues.map((q) => {
          const Icon = q.icon;
          const hasPending = typeof q.count === 'number' && q.count > 0;
          return (
            <Card key={q.id} className="flex flex-col justify-between gap-4 p-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#0E76A8]">
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  {typeof q.count === 'number' ? (
                    <Badge variant={hasPending ? 'warning' : 'success'}>
                      {q.countLabel ? `${q.count} ${q.countLabel}` : `${q.count} pending`}
                    </Badge>
                  ) : (
                    <Badge variant="sky">{q.countLabel || 'Active'}</Badge>
                  )}
                </div>
                <h2 className="mt-3 font-display text-sm font-bold text-[#16324F]">{q.title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{q.description}</p>
              </div>
              <Button size="sm" variant={hasPending ? 'cta' : 'outline'} onClick={q.action} className="w-full justify-between">
                <span>{q.cta}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// ============================================================================
// 2. SUPPORT & HELP DESK PANEL (Category 6 — Support & Help Desk)
//    Preserves live `support_tickets` Firestore data while adding structured
//    category filters, 6-stage workflow filters, KPIs, and Enquiry bridge.
// ============================================================================
const WORKFLOW_STAGES = [
  { id: 'ALL', label: 'All Stages' },
  { id: 'NEW', label: 'New / Open' },
  { id: 'ASSIGNED', label: 'Assigned' },
  { id: 'IN_PROGRESS', label: 'In Progress' },
  { id: 'WAITING', label: 'Waiting for Response' },
  { id: 'RESOLVED', label: 'Resolved' },
  { id: 'CLOSED', label: 'Closed' },
];

const TICKET_CATEGORIES = [
  { id: 'ALL', label: 'All Queries' },
  { id: 'candidate', label: 'Candidate Queries' },
  { id: 'client', label: 'Client Queries' },
  { id: 'vendor', label: 'Vendor Queries' },
  { id: 'staff', label: 'Staff Queries' },
  { id: 'payment', label: 'Payment Queries' },
  { id: 'technical', label: 'Technical / Login' },
];

function normalizeTicketStage(rawStatus = '') {
  const s = String(rawStatus || 'OPEN').trim().toUpperCase();
  if (s === 'NEW' || s === 'OPEN') return 'NEW';
  if (s === 'ASSIGNED') return 'ASSIGNED';
  if (s === 'IN_PROGRESS' || s === 'IN PROGRESS') return 'IN_PROGRESS';
  if (s.includes('WAITING')) return 'WAITING';
  if (s === 'RESOLVED') return 'RESOLVED';
  if (s === 'CLOSED') return 'CLOSED';
  return 'NEW';
}

function classifyTicketCategory(ticket = {}) {
  const blob = `${ticket.category || ''} ${ticket.requesterRole || ''} ${ticket.subject || ''} ${ticket.message || ''}`.toLowerCase();
  if (blob.includes('payment') || blob.includes('withdraw') || blob.includes('wallet') || blob.includes('tds') || blob.includes('payout')) {
    return 'payment';
  }
  if (blob.includes('login') || blob.includes('password') || blob.includes('camera') || blob.includes('upload') || blob.includes('technical') || blob.includes('bug')) {
    return 'technical';
  }
  if (blob.includes('vendor')) return 'vendor';
  if (blob.includes('client') || blob.includes('corporate') || blob.includes('quote')) return 'client';
  if (blob.includes('staff') || blob.includes('hr') || blob.includes('employee')) return 'staff';
  return 'candidate';
}

export function AdminSupportHelpDeskPanel({
  supportTickets = [],
  role = 'super_admin',
  onNavigate,
}) {
  const [stageFilter, setStageFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selectedTicket, setSelectedTicket] = useState(null);

  const enriched = useMemo(
    () =>
      (supportTickets || []).map((t) => ({
        ...t,
        _stage: normalizeTicketStage(t.status),
        _category: classifyTicketCategory(t),
      })),
    [supportTickets]
  );

  const stats = useMemo(() => {
    const openCount = enriched.filter((t) => !['RESOLVED', 'CLOSED'].includes(t._stage)).length;
    const inProgressCount = enriched.filter((t) => t._stage === 'IN_PROGRESS' || t._stage === 'ASSIGNED').length;
    const resolvedCount = enriched.filter((t) => ['RESOLVED', 'CLOSED'].includes(t._stage)).length;
    return { total: enriched.length, openCount, inProgressCount, resolvedCount };
  }, [enriched]);

  const filtered = useMemo(
    () =>
      enriched.filter((t) => {
        if (stageFilter !== 'ALL' && t._stage !== stageFilter) return false;
        if (categoryFilter !== 'ALL' && t._category !== categoryFilter) return false;
        return true;
      }),
    [enriched, stageFilter, categoryFilter]
  );

  const canOpenEnquiries = hasModulePermission(role, 'marketplace_quotes', 'view');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-bold text-teal-700">
            <LifeBuoy className="h-3.5 w-3.5" /> Support &amp; Help Desk
          </span>
          <h1 className="mt-1.5 font-display text-lg font-bold text-[#16324F] sm:text-xl">
            Support Dashboard, Tickets &amp; Enquiries
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Live Firestore <code>support_tickets</code> view across workflow stages: New → Assigned → In Progress → Waiting → Resolved → Closed.
          </p>
        </div>
        {canOpenEnquiries && (
          <Button size="sm" variant="primary" onClick={() => onNavigate?.('customer-enquiries')}>
            <MessageSquare className="h-3.5 w-3.5" /> Open Customer Enquiries
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Total Support Tickets" value={String(stats.total)} subtitle="Live Firestore records" tone="navy" icon={HelpCircle} />
        <KpiCard label="Open / Action Needed" value={String(stats.openCount)} subtitle="New, Assigned or Waiting" tone="orange" icon={AlertTriangle} />
        <KpiCard label="In Progress / Assigned" value={String(stats.inProgressCount)} subtitle="Active investigation" tone="sky" icon={Clock} />
        <KpiCard label="Resolved / Closed" value={String(stats.resolvedCount)} subtitle="Completed tickets" tone="sky" icon={CheckCircle2} />
      </div>

      {/* Category & Workflow Stage Filters */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Queue:</span>
          {TICKET_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryFilter(c.id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                categoryFilter === c.id
                  ? 'bg-[#16324F] text-white'
                  : 'border border-slate-200 bg-white text-[#475569] hover:border-[#159BD7] hover:text-[#16324F]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Workflow:</span>
          {WORKFLOW_STAGES.map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStageFilter(st.id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                stageFilter === st.id
                  ? 'bg-[#159BD7] text-white'
                  : 'bg-slate-100/80 text-[#475569] hover:bg-slate-200/70 hover:text-[#16324F]'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </Card>

      <DataTable
        columns={[
          { key: 'id', label: 'Ticket ID', render: (r) => <span className="font-mono text-xs font-semibold text-[#16324F]">{r.id}</span> },
          {
            key: 'requesterEmail',
            label: 'Requester',
            render: (r) => (
              <div>
                <div className="font-semibold text-[#16324F]">{r.requesterEmail || r.requesterUid || '—'}</div>
                <div className="text-[11px] capitalize text-[#64748B]">{r._category} query</div>
              </div>
            ),
          },
          { key: 'subject', label: 'Subject', render: (r) => <span className="font-medium text-[#16324F]">{r.subject || 'Untitled Ticket'}</span> },
          { key: 'status', label: 'Workflow Status', render: (r) => <Badge autoStatus>{r.status || 'OPEN'}</Badge> },
          {
            key: 'actions',
            label: 'Inspect',
            align: 'right',
            render: (r) => (
              <Button size="sm" variant="outline" onClick={() => setSelectedTicket(r)}>
                <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
              </Button>
            ),
          },
        ]}
        data={filtered}
        searchableKeys={['id', 'requesterEmail', 'requesterUid', 'subject', 'status', 'category']}
      />

      <Modal
        isOpen={Boolean(selectedTicket)}
        onClose={() => setSelectedTicket(null)}
        title={selectedTicket ? `Support Ticket — ${selectedTicket.id}` : ''}
        subtitle={selectedTicket?.subject || ''}
      >
        {selectedTicket && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 sm:grid-cols-2">
              <div>
                <span className="text-[#64748B]">Requester</span>
                <strong className="mt-0.5 block text-[#16324F]">{selectedTicket.requesterEmail || selectedTicket.requesterUid || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Status</span>
                <div className="mt-0.5"><Badge autoStatus>{selectedTicket.status || 'OPEN'}</Badge></div>
              </div>
              <div>
                <span className="text-[#64748B]">Category</span>
                <strong className="mt-0.5 block capitalize text-[#16324F]">{selectedTicket.category || selectedTicket._category}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Priority</span>
                <strong className="mt-0.5 block text-[#16324F]">{selectedTicket.priority || 'Normal'}</strong>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Message / Details</div>
              <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[#16324F]">
                {selectedTicket.message || selectedTicket.description || 'No message body stored on this ticket.'}
              </p>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => setSelectedTicket(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// 3. PARTNERS, AGREEMENTS & COMPLIANCE HUB (Category 7 — Partners & Compliance)
//    Unifies Partner & Compliance visibility without duplicating data modules.
// ============================================================================
export function AdminCompliancePartnersHubPanel({
  role = 'super_admin',
  metrics = {},
  kycSubmissions = [],
  onNavigate,
}) {
  const complianceModules = [
    {
      id: 'pan',
      module: 'kyc_verification',
      title: 'Candidate PAN KYC (2% TDS)',
      desc: 'Review submitted PAN cards, verify via configured KYC API, and enforce statutory TDS compliance.',
      icon: ShieldAlert,
      cta: 'Open PAN KYC Queue',
      tab: 'kyc',
    },
    {
      id: 'bank',
      module: 'kyc_verification',
      title: 'Candidate Bank Account Verification',
      desc: 'Verify beneficiary bank account & IFSC details matched against verified PAN holder name.',
      icon: Landmark,
      cta: 'Open Bank Verification',
      tab: 'kyc-bank',
    },
    {
      id: 'vendors',
      module: 'corporate_clients',
      title: 'Vendor Partner Verification & Agreements',
      desc: 'Approve vendor agency applications, manage partner status, and review vendor onboarding history.',
      icon: Building2,
      cta: 'Open Vendor Management',
      tab: 'vendors',
    },
    {
      id: 'corporate',
      module: 'corporate_clients',
      title: 'Corporate Client Onboarding & Governance',
      desc: 'Review corporate client applications, activate client accounts, and manage enterprise access.',
      icon: ShieldCheck,
      cta: 'Open Corporate Clients',
      tab: 'corporate',
    },
    {
      id: 'tax-policy',
      module: 'candidate_finance',
      title: 'KYC API Keys & Payout Compliance Policy',
      desc: 'Configure encrypted PAN/Bank verification provider keys and reconciliation rules.',
      icon: CreditCard,
      cta: 'Open Compliance Policy',
      tab: 'finance-reconciliation',
    },
    {
      id: 'audit',
      module: 'security_audit_logs',
      title: 'Immutable Verification & Security Audit Trail',
      desc: 'Inspect read-only server-signed logs across KYC, Finance, Payments, Staff, and Platform actions.',
      icon: ScrollText,
      cta: 'Open Security Audit Logs',
      tab: 'logs',
    },
  ].filter((m) => hasModulePermission(role, m.module, 'view'));

  return (
    <div className="space-y-5">
      <div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
          <FileCheck2 className="h-3.5 w-3.5" /> Partners &amp; Compliance
        </span>
        <h1 className="mt-1.5 font-display text-lg font-bold text-[#16324F] sm:text-xl">
          Partners, KYC &amp; Compliance Governance
        </h1>
        <p className="mt-0.5 text-xs text-[#64748B]">
          Centralized compliance overview connecting Candidate KYC, Vendor &amp; Corporate partner verification, statutory TDS, and audit trails.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Pending KYC Submissions" value={String(metrics.pendingKyc || 0)} subtitle="Live Firestore queue" tone="orange" icon={ShieldAlert} onClick={() => onNavigate?.('kyc')} />
        <KpiCard label="Total KYC Records" value={String(kycSubmissions.length)} subtitle="Tracked verification records" tone="navy" icon={FileCheck2} onClick={() => onNavigate?.('kyc')} />
        <KpiCard label="Registered Vendors" value={String(metrics.totalVendors || 0)} subtitle="Partner organizations" tone="sky" icon={Building2} onClick={() => onNavigate?.('vendors')} />
        <KpiCard label="Corporate Clients" value={String(metrics.totalCorporateClients || 0)} subtitle="Enterprise accounts" tone="sky" icon={ShieldCheck} onClick={() => onNavigate?.('corporate')} />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {complianceModules.map((mod) => {
          const Icon = mod.icon;
          return (
            <Card key={mod.id} className="flex flex-col justify-between gap-4 p-4">
              <div>
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <Icon className="h-4.5 w-4.5" />
                </div>
                <h2 className="mt-3 font-display text-sm font-bold text-[#16324F]">{mod.title}</h2>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{mod.desc}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => onNavigate?.(mod.tab)} className="w-full justify-between">
                <span>{mod.cta}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
