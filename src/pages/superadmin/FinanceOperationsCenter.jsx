import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  CreditCard,
  IndianRupee,
  Info,
  Landmark,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Settings2,
  Wallet,
  X,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import { formatCurrency } from '../../utils/formatters';
import { fetchFinanceOperationsOverview } from '../../services/financeOperationsService';
import {
  FinanceClientBillingPanel,
  FinanceGatewayConfigPanel,
  FinanceReconciliationPanel,
  FinanceReportsAndAuditPanel,
  FinanceTaxTdsPanel,
} from './FinanceOperationsSubPanels';

const FINOPS_TABS = [
  { id: 'payouts', label: 'Candidate Finance & Payouts', icon: Wallet },
  { id: 'tax', label: 'Tax & TDS Management', icon: Receipt },
  { id: 'reconciliation', label: 'Financial Reconciliation', icon: Scale },
  { id: 'billing', label: 'Client Billing & Revenue', icon: CreditCard },
  { id: 'gateway', label: 'Payment Gateway & Config', icon: Settings2 },
  { id: 'reports', label: 'Finance Reports & Audit', icon: BarChart3 },
];

const PAYOUT_SUBVIEWS = [
  { id: 'pending', label: 'Pending Withdrawals' },
  { id: 'approved', label: 'Approved' },
  { id: 'paid', label: 'Paid Withdrawals' },
  { id: 'failed', label: 'Failed Payouts' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'wallets', label: 'Candidate Wallets' },
  { id: 'ledger', label: 'Transaction Ledger' },
];

function StatusPill({ status }) {
  const s = String(status || '').toUpperCase();
  const cls =
    s === 'PAID' || s === 'POSTED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : s === 'FAILED' || s === 'REJECTED'
        ? 'bg-rose-100 text-rose-700 border-rose-200'
        : 'bg-amber-100 text-amber-800 border-amber-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>
      {status}
    </span>
  );
}

export default function FinanceOperationsCenter({ onNavigate, onNotify }) {
  const [activeTab, setActiveTab] = useState('payouts');
  const [payoutSubView, setPayoutSubView] = useState('pending');
  const [payoutSearch, setPayoutSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backendConfigured, setBackendConfigured] = useState(true);
  const [backendMsg, setBackendMsg] = useState('');
  const [overview, setOverview] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchFinanceOperationsOverview();
      if (!res.backendConfigured) {
        setBackendConfigured(false);
        setBackendMsg(res.message || 'Finance Operations backend endpoints are not yet deployed on this environment.');
        setOverview(null);
      } else {
        setBackendConfigured(true);
        setBackendMsg('');
        setOverview(res);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load Finance Operations Center.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const kpis = overview?.kpis || {};
  const withdrawals = overview?.withdrawals || [];
  const wallets = overview?.wallets || [];
  const walletTransactions = overview?.walletTransactions || [];

  const filteredPayoutRows = useMemo(() => {
    const q = payoutSearch.trim().toLowerCase();
    return withdrawals.filter((w) => {
      if (payoutSubView === 'pending' && !['Requested', 'Under Review', 'Processing'].includes(w.status)) return false;
      if (payoutSubView === 'approved' && w.status !== 'Approved') return false;
      if (payoutSubView === 'paid' && w.status !== 'Paid') return false;
      if (payoutSubView === 'failed' && w.status !== 'Failed') return false;
      if (payoutSubView === 'rejected' && w.status !== 'Rejected') return false;
      if (q && !`${w.id} ${w.candidateName} ${w.paymentReference} ${w.panMasked}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [withdrawals, payoutSubView, payoutSearch]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-[#16324F] via-[#1C3C64] to-[#1E3A5F] p-6 text-white shadow-card">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100">
              <IndianRupee className="h-3.5 w-3.5 text-[#38BDF8]" /> Finance Operations
            </span>
            {!backendConfigured && (
              <span className="rounded-full bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-200">
                Finance Ops API: Not Configured
              </span>
            )}
          </div>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight">
            Finance Operations, Tax &amp; Reconciliation Center
          </h1>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-200">
            Centralized workspace for Candidate Payouts, Configurable Tax &amp; TDS Management, Financial Reconciliation, Client Revenue, Payment Gateway Controls, and Audited Financial Reports.
          </p>
        </div>

        <Button
          variant="outlineLight"
          size="sm"
          disabled={refreshing || loading}
          onClick={() => loadOverview({ silent: true })}
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing...' : 'Refresh Data'}
        </Button>
      </div>

      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4" /> {errorMsg}
          </span>
          <button type="button" onClick={() => setErrorMsg('')}><X className="h-4 w-4" /></button>
        </div>
      )}

      {!loading && !backendConfigured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold">Finance Operations Backend Status: Not Configured</div>
            <p className="mt-0.5 leading-relaxed text-amber-900">
              {backendMsg} Deploy the updated backend worker to activate consolidated Tax/TDS registers, multi-source reconciliation, and audited financial adjustments.
            </p>
          </div>
        </div>
      )}

      {/* Clean Overview KPIs (Zero Fake Values) */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-6">
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Wallets Available</div>
          <div className="mt-1 font-display text-lg font-extrabold text-[#16324F]">
            {backendConfigured ? formatCurrency(kpis.totalWalletAvailableInr || 0) : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">
            On Hold: {backendConfigured ? formatCurrency(kpis.totalWalletOnHoldInr || 0) : '—'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Pending Payouts</div>
          <div className="mt-1 font-display text-lg font-extrabold text-amber-700">
            {backendConfigured ? kpis.pendingWithdrawalsCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">
            Failed: {backendConfigured ? kpis.failedWithdrawalsCount || 0 : '—'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Paid Withdrawals</div>
          <div className="mt-1 font-display text-lg font-extrabold text-emerald-700">
            {backendConfigured ? formatCurrency(kpis.paidWithdrawalsTotalInr || 0) : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">Confirmed bank UTR</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">TDS Deducted (Paid)</div>
          <div className="mt-1 font-display text-lg font-extrabold text-[#16324F]">
            {backendConfigured ? formatCurrency(kpis.totalTdsDeductedInr || 0) : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">
            Rule: {overview?.policy?.tdsRatePercent ?? 2}% configurable
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Unmatched Items</div>
          <div className="mt-1 font-display text-lg font-extrabold text-rose-700">
            {backendConfigured ? kpis.unmatchedReconciliationsCount || 0 : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">Requires manual review</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-bold uppercase text-[#64748B]">Client Revenue</div>
          <div className="mt-1 font-display text-lg font-extrabold text-[#159BD7]">
            {backendConfigured ? formatCurrency(kpis.clientRevenueReceivedInr || 0) : '—'}
          </div>
          <div className="text-[11px] text-[#64748B]">
            Due: {backendConfigured ? formatCurrency(kpis.clientOutstandingInr || 0) : '—'}
          </div>
        </Card>
      </div>

      {/* Main 6 Section Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF0] pb-3">
        {FINOPS_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                active
                  ? 'bg-[#16324F] text-white shadow-sm'
                  : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7] hover:text-[#16324F]'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* SECTION 1: CANDIDATE FINANCE & PAYOUTS */}
      {activeTab === 'payouts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">Candidate Finance &amp; Payouts</h2>
              <p className="text-xs text-[#64748B]">
                Withdrawals are never marked Paid without verified bank transfer confirmation and UTR/transaction reference.
              </p>
            </div>
            {onNavigate && (
              <Button size="sm" variant="primary" onClick={() => onNavigate('finance')}>
                Open Withdrawal Approval &amp; Manual Payout Queue <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PAYOUT_SUBVIEWS.map((sv) => (
              <button
                key={sv.id}
                type="button"
                onClick={() => setPayoutSubView(sv.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
                  payoutSubView === sv.id
                    ? 'border-[#16324F] bg-[#16324F] text-white'
                    : 'border-[#E5EAF0] bg-white text-[#475569]'
                }`}
              >
                {sv.label}
              </button>
            ))}
          </div>

          {payoutSubView === 'wallets' ? (
            <Card>
              {wallets.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#64748B]">No candidate wallets recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                        <th className="px-3 py-2">Candidate</th>
                        <th className="px-3 py-2">Available</th>
                        <th className="px-3 py-2">On Hold</th>
                        <th className="px-3 py-2">Total Earnings</th>
                        <th className="px-3 py-2">Paid Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAF0]">
                      {wallets.map((w) => (
                        <tr key={w.id}>
                          <td className="px-3 py-2.5 font-bold text-[#16324F]">{w.candidateName}</td>
                          <td className="px-3 py-2.5 font-bold text-emerald-700">{formatCurrency(w.availableBalanceInr)}</td>
                          <td className="px-3 py-2.5 font-semibold text-amber-700">{formatCurrency(w.onHoldBalanceInr)}</td>
                          <td className="px-3 py-2.5">{formatCurrency(w.totalEarningsInr)}</td>
                          <td className="px-3 py-2.5">{formatCurrency(w.paidAmountInr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          ) : payoutSubView === 'ledger' ? (
            <Card>
              {walletTransactions.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#64748B]">No wallet ledger transactions recorded yet.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                        <th className="px-3 py-2">Tx ID</th>
                        <th className="px-3 py-2">Candidate</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Amount</th>
                        <th className="px-3 py-2">Ref &amp; Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAF0]">
                      {walletTransactions.slice(0, 50).map((t) => (
                        <tr key={t.id}>
                          <td className="px-3 py-2 font-mono font-bold text-[#16324F]">{t.id}</td>
                          <td className="px-3 py-2 font-semibold">{t.candidateName || t.candidateUid}</td>
                          <td className="px-3 py-2 text-[#64748B]">{t.type}</td>
                          <td className="px-3 py-2 font-bold">{formatCurrency(t.amountInr)}</td>
                          <td className="px-3 py-2">
                            <StatusPill status={t.status} />{' '}
                            <span className="ml-1 font-mono text-[10px] text-[#64748B]">{t.reference}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          ) : (
            <Card className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={payoutSearch}
                  onChange={(e) => setPayoutSearch(e.target.value)}
                  placeholder="Search withdrawal ID, candidate, masked PAN, or UTR..."
                  className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] py-2 pl-9 pr-3 text-xs"
                />
              </div>
              {filteredPayoutRows.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#64748B]">No withdrawals in this queue.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase text-[#64748B]">
                        <th className="px-3 py-2">Candidate &amp; Bank</th>
                        <th className="px-3 py-2">Gross / TDS / Net</th>
                        <th className="px-3 py-2">Payment Ref (UTR)</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5EAF0]">
                      {filteredPayoutRows.map((w) => (
                        <tr key={w.id}>
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-[#16324F]">{w.candidateName}</div>
                            <div className="text-[11px] text-[#64748B]">
                              {w.bankName || 'Bank'} {w.maskedAccountNumber} • PAN: {w.panMasked}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-[#16324F]">{formatCurrency(w.grossAmountInr)}</div>
                            <div className="text-[11px] text-[#64748B]">
                              TDS ({w.tdsRatePercent}%): {formatCurrency(w.tdsAmountInr)} • Net: <strong className="text-emerald-700">{formatCurrency(w.netPayableInr)}</strong>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-[#475569]">
                            {w.paymentReference || 'Awaiting Bank Transfer'}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusPill status={w.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* SECTION 2: TAX & TDS MANAGEMENT */}
      {activeTab === 'tax' && (
        <FinanceTaxTdsPanel
          tax={overview?.tax}
          policy={overview?.policy}
          adjustments={overview?.adjustments || []}
          canEditTaxPolicy={Boolean(overview?.permissions?.canEditTaxPolicy)}
          canRecordAdjustment={Boolean(overview?.permissions?.canRecordAdjustment)}
          backendConfigured={backendConfigured}
          onRefresh={() => loadOverview({ silent: true })}
          onNotify={onNotify}
        />
      )}

      {/* SECTION 3: FINANCIAL RECONCILIATION */}
      {activeTab === 'reconciliation' && (
        <FinanceReconciliationPanel
          reconciliations={overview?.reconciliations || []}
          adjustments={overview?.adjustments || []}
          canRecordAdjustment={Boolean(overview?.permissions?.canRecordAdjustment)}
          backendConfigured={backendConfigured}
          onRefresh={() => loadOverview({ silent: true })}
          onNotify={onNotify}
        />
      )}

      {/* SECTION 4: CLIENT BILLING & REVENUE */}
      {activeTab === 'billing' && (
        <FinanceClientBillingPanel
          clientBilling={overview?.clientBilling}
          onOpenClientOrders={onNavigate ? () => onNavigate('payments-access') : undefined}
        />
      )}

      {/* SECTION 5: PAYMENT GATEWAY & CONFIGURATION */}
      {activeTab === 'gateway' && (
        <FinanceGatewayConfigPanel
          gatewayStatus={overview?.gatewayStatus}
          gatewayTransactions={overview?.clientBilling?.gatewayTransactions || []}
          canEditConfig={Boolean(overview?.permissions?.canEditTaxPolicy)}
          onRefresh={() => loadOverview({ silent: true })}
          onNotify={onNotify}
        />
      )}

      {/* SECTION 6: FINANCE REPORTS & AUDIT */}
      {activeTab === 'reports' && (
        <FinanceReportsAndAuditPanel
          reports={overview?.reports}
          walletTransactions={walletTransactions}
          adjustments={overview?.adjustments || []}
          auditLogs={overview?.auditLogs || []}
        />
      )}
    </div>
  );
}
