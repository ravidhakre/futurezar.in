import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Filter, RefreshCw, ScrollText } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { fetchUnifiedAuditLogs } from '../../services/adminCommandCenterService';

const MODULE_OPTIONS = [
  { value: 'ALL', label: 'All Authorized Modules' },
  { value: 'platform', label: 'Platform Activity' },
  { value: 'security', label: 'Security Audit Logs' },
  { value: 'candidate_finance', label: 'Candidate Finance & KYC' },
  { value: 'client_payments', label: 'Client Orders & Payments' },
  { value: 'marketplace', label: 'Marketplace & Calendly' },
  { value: 'careers', label: 'Careers & Recruitment' },
];

export default function AdminUnifiedAuditPanel({ fallbackLogs = [] }) {
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  const [error, setError] = useState('');

  const loadLogs = useCallback(
    async (page = 1) => {
      setLoading(true);
      setError('');
      try {
        const res = await fetchUnifiedAuditLogs({
          module: moduleFilter,
          actor: actorFilter,
          action: actionFilter,
          search: searchFilter,
          from: fromDate,
          to: toDate,
          page,
          pageSize: 25,
        });
        setItems(res.items || []);
        setPagination(res.pagination || { page: 1, pageSize: 25, total: 0, totalPages: 1 });
        setUsingFallback(false);
      } catch (err) {
        // Fallback strictly to local already-authorized Firestore logs if Worker is unreachable
        if (err?.status === 403) {
          setError(err.message || 'Audit log access denied.');
          setItems([]);
          setUsingFallback(false);
        } else {
          const q = searchFilter.trim().toLowerCase();
          const a = actorFilter.trim().toLowerCase();
          const act = actionFilter.trim().toLowerCase();
          const local = (fallbackLogs || [])
            .map((l) => ({
              id: l.id,
              module: 'platform',
              action: l.action || 'EVENT',
              actorEmail: l.actorEmail || l.actorUid || 'system',
              targetRecord: l.targetCollection ? `${l.targetCollection}/${l.targetId || ''}` : l.targetId || '—',
              summary: l.summary || '',
              result: 'RECORDED',
              createdAtIso: l.createdAtIso || '',
            }))
            .filter((entry) => {
              if (a && !entry.actorEmail.toLowerCase().includes(a)) return false;
              if (act && !entry.action.toLowerCase().includes(act)) return false;
              const ymd = entry.createdAtIso ? entry.createdAtIso.slice(0, 10) : '';
              if (fromDate && (!ymd || ymd < fromDate)) return false;
              if (toDate && (!ymd || ymd > toDate)) return false;
              if (q && !`${entry.action} ${entry.actorEmail} ${entry.targetRecord} ${entry.summary}`.toLowerCase().includes(q)) {
                return false;
              }
              return true;
            });
          setItems(local.slice(0, 25));
          setPagination({ page: 1, pageSize: 25, total: local.length, totalPages: 1 });
          setUsingFallback(true);
        }
      } finally {
        setLoading(false);
      }
    },
    [moduleFilter, actorFilter, actionFilter, searchFilter, fromDate, toDate, fallbackLogs]
  );

  useEffect(() => {
    const timer = setTimeout(() => loadLogs(1), 220);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">
            Security &amp; Unified Audit Logs
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Read-only paginated view across immutable Platform, Security, Candidate Finance, Client Payments, Marketplace, and Careers audit collections.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => loadLogs(pagination.page)} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </div>

      <Card>
        <div className="mb-3 flex items-center gap-2 text-xs font-bold text-[#16324F]">
          <Filter className="h-4 w-4 text-[#159BD7]" /> Filter Immutable Audit Records
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          >
            {MODULE_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Search summary / target..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
          <input
            type="text"
            placeholder="Actor email / UID"
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
          <input
            type="text"
            placeholder="Action (e.g. PAN, PAYOUT)"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
        </div>
        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
          </div>
        )}
        {usingFallback && (
          <p className="mt-2 text-[11px] text-[#64748B]">
            Showing local Firestore platform activity logs (server aggregator unavailable in offline preview).
          </p>
        )}
      </Card>

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    <ScrollText className="mx-auto mb-2 h-5 w-5 text-[#94A3B8]" />
                    {loading ? 'Loading immutable audit logs...' : 'No audit records match the current filters.'}
                  </td>
                </tr>
              ) : (
                items.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#F5F8FA]/60">
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {entry.createdAtIso ? new Date(entry.createdAtIso).toLocaleString('en-IN') : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge variant="sky">{entry.module}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-bold text-[#16324F]">
                      {entry.action}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#16324F]">{entry.actorEmail}</td>
                    <td className="max-w-[160px] truncate px-4 py-3 font-mono text-[11px] text-[#64748B]" title={entry.targetRecord}>
                      {entry.targetRecord}
                    </td>
                    <td className="max-w-sm truncate px-4 py-3 text-[#64748B]" title={entry.summary}>
                      {entry.summary || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5EAF0] px-4 py-3 text-xs text-[#64748B]">
            <span>Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={pagination.page <= 1} onClick={() => loadLogs(pagination.page - 1)}>Prev</Button>
              <Button size="sm" variant="outline" disabled={pagination.page >= pagination.totalPages} onClick={() => loadLogs(pagination.page + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
