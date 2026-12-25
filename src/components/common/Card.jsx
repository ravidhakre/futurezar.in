import React from 'react';

export function Card({ children, className = '', hover = false, padding = 'p-4 sm:p-5' }) {
  return (
    <div
      className={`fz-glass-surface rounded-2xl ${
        hover
          ? 'transition-all duration-200 hover:-translate-y-0.5 hover:border-[#159BD7]/35 hover:shadow-card-hover'
          : ''
      } ${padding} ${className}`}
    >
      {children}
    </div>
  );
}

const TONE_MAP = {
  sky: 'bg-[#159BD7]/12 text-[#159BD7] ring-1 ring-[#159BD7]/20',
  orange: 'bg-[#FF8A35]/14 text-[#E67420] ring-1 ring-[#FF8A35]/25',
  navy: 'bg-[#16324F]/10 text-[#16324F] ring-1 ring-[#16324F]/15',
  emerald: 'bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20',
  amber: 'bg-amber-500/14 text-amber-700 ring-1 ring-amber-500/20',
};

export function KpiCard({ label, value, subtitle, delta, icon: Icon, tone = 'sky' }) {
  return (
    <div className="fz-glass-surface rounded-2xl p-4 transition-all duration-200 hover:border-[#159BD7]/35">
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B] leading-snug">
            {label}
          </p>
          <p className="mt-1.5 font-display text-lg font-extrabold tracking-tight text-[#16324F] sm:text-xl">
            {value}
          </p>
        </div>
        {Icon && (
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl backdrop-blur-md ${
              TONE_MAP[tone] || TONE_MAP.sky
            }`}
          >
            <Icon className="h-4 w-4" />
          </div>
        )}
      </div>
      {(subtitle || delta) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          {delta && (
            <span className="inline-flex items-center rounded-md bg-[#159BD7]/12 px-1.5 py-0.5 font-semibold text-[#159BD7]">
              {delta}
            </span>
          )}
          {subtitle && <span className="text-[#64748B] leading-tight">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}
