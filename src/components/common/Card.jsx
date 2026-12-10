import React from 'react';

export function Card({ children, className = '', hover = false, padding = 'p-6' }) {
  return (
    <div
      className={`rounded-2xl border border-[#E5EAF0] bg-white shadow-card ${
        hover ? 'transition-all duration-200 hover:-translate-y-0.5 hover:border-[#159BD7]/35 hover:shadow-card-hover' : ''
      } ${padding} ${className}`}
    >
      {children}
    </div>
  );
}

const TONE_MAP = {
  sky: 'bg-[#EAF7FF] text-[#159BD7]',
  orange: 'bg-orange-50 text-[#FF8A35]',
  navy: 'bg-[#16324F]/10 text-[#16324F]',
  emerald: 'bg-emerald-50 text-emerald-600',
  amber: 'bg-amber-50 text-amber-600',
};

export function KpiCard({ label, value, subtitle, delta, icon: Icon, tone = 'sky' }) {
  return (
    <div className="rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-card transition-all hover:border-[#159BD7]/30">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">{label}</p>
          <p className="mt-2 font-display text-2xl font-extrabold text-[#16324F]">{value}</p>
        </div>
        {Icon && (
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${TONE_MAP[tone] || TONE_MAP.sky}`}>
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>
      {(subtitle || delta) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          {delta && (
            <span className="inline-flex items-center rounded-md bg-[#EAF7FF] px-2 py-0.5 font-semibold text-[#159BD7]">
              {delta}
            </span>
          )}
          {subtitle && <span className="text-[#64748B]">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}
