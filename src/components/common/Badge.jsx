import React from 'react';
import { getStatusVariant } from '../../utils/formatters';

const STYLES = {
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-700 border-amber-200',
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  info: 'bg-[#EAF7FF] text-[#159BD7] border-[#159BD7]/20',
  sky: 'bg-[#EAF7FF] text-[#159BD7] border-[#159BD7]/20',
  orange: 'bg-orange-50 text-[#E67420] border-[#FF8A35]/30',
  navy: 'bg-[#16324F] text-white border-[#16324F]',
  neutral: 'bg-[#F5F8FA] text-[#64748B] border-[#E5EAF0]',
};

export default function Badge({ children, variant, autoStatus = false, className = '' }) {
  const resolved = autoStatus && typeof children === 'string' ? getStatusVariant(children) : variant || 'info';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5 whitespace-nowrap ${
        STYLES[resolved] || STYLES.info
      } ${className}`}
    >
      {children}
    </span>
  );
}
