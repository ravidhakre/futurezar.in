import React from 'react';
import { ArrowRight, Clock, History, ShieldCheck } from 'lucide-react';
import { Card } from '../common/Card';
import Badge from '../common/Badge';

function formatHistoryDate(value) {
  if (!value) return 'Pending timestamp';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function roleLabel(role) {
  const map = {
    candidate: 'Candidate',
    hr: 'HR Team',
    admin: 'Admin',
    super_admin: 'Super Admin',
    system: 'System',
    dev_demo_switcher: 'DEV Demo Switcher',
  };
  return map[role] || role || 'System';
}

export default function CandidateStatusHistoryCard({
  history = [],
  loading = false,
  compact = false,
}) {
  const items = compact ? history.slice(0, 5) : history;

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
            <History className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[#16324F] sm:text-lg">
              Lifecycle Status History
            </h2>
            <p className="text-xs text-[#64748B]">
              Immutable server-recorded audit trail of every onboarding and approval stage.
            </p>
          </div>
        </div>
        <Badge variant="navy">
          <ShieldCheck className="mr-1 h-3 w-3" /> Immutable Log
        </Badge>
      </div>

      {loading ? (
        <div className="space-y-3 py-2" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-16 animate-pulse rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA]"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center">
          <Clock className="mx-auto h-7 w-7 text-[#64748B]/60" />
          <p className="mt-2 text-sm font-semibold text-[#16324F]">
            No Status Transitions Recorded Yet
          </p>
          <p className="mt-1 text-xs text-[#64748B]">
            Every verified lifecycle change by HR or Admin appears here automatically.
          </p>
        </div>
      ) : (
        <ol className="relative space-y-3 border-l-2 border-[#E5EAF0] pl-5 ml-2">
          {items.map((entry, idx) => (
            <li
              key={entry.id || `${entry.newStatus}-${idx}`}
              className="relative rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA]/70 p-3.5"
            >
              <span
                className={`absolute -left-[27px] top-4 h-3 w-3 rounded-full border-2 border-white ${
                  idx === 0 ? 'bg-[#159BD7]' : 'bg-slate-300'
                }`}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-[#16324F]">
                  {entry.previousStatus ? (
                    <>
                      <span className="rounded-md bg-white px-2 py-0.5 text-[#64748B] border border-[#E5EAF0]">
                        {entry.previousStatus}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-[#159BD7]" />
                    </>
                  ) : (
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                      Initialized:
                    </span>
                  )}
                  <span className="rounded-md bg-[#EAF7FF] px-2 py-0.5 text-[#159BD7]">
                    {entry.newStatus}
                  </span>
                </div>
                <span className="text-[11px] font-medium text-[#64748B]">
                  {formatHistoryDate(entry.createdAt)}
                </span>
              </div>

              {entry.reason && (
                <p className="mt-1.5 text-xs leading-relaxed text-[#16324F]/85">{entry.reason}</p>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#64748B]">
                <span className="font-semibold text-[#16324F]/75">
                  Actor: {roleLabel(entry.actorRole)}
                </span>
                {entry.candidateId && (
                  <span className="font-mono text-[10px] text-[#64748B]">
                    • {entry.candidateId}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
