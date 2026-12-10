import React from 'react';
import { Link } from 'react-router-dom';

export default function Logo({ variant = 'default', size = 'md', to = '/', showTagline = false }) {
  const isLight = variant === 'light';
  const boxSize = size === 'sm' ? 'h-8 w-8 text-xs' : size === 'lg' ? 'h-11 w-11 text-base' : 'h-9 w-9 text-sm';
  const titleSize = size === 'sm' ? 'text-lg' : size === 'lg' ? 'text-2xl' : 'text-xl';

  const content = (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span
        className={`relative inline-flex ${boxSize} shrink-0 items-center justify-center rounded-xl font-display font-extrabold tracking-tight shadow-sm ${
          isLight
            ? 'bg-white text-[#16324F]'
            : 'bg-[#16324F] text-white'
        }`}
        aria-hidden="true"
      >
        <span>F</span>
        <span className="text-[#159BD7]">Z</span>
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#FF8A35] ring-2 ring-white" />
      </span>
      <span className="flex flex-col leading-none">
        <span className={`font-display font-extrabold tracking-tight ${titleSize} ${isLight ? 'text-white' : 'text-[#16324F]'}`}>
          Future<span className="text-[#159BD7]">Zar</span>
        </span>
        {showTagline && (
          <span className={`mt-0.5 text-[10px] font-medium tracking-wide ${isLight ? 'text-slate-300' : 'text-[#64748B]'}`}>
            Training AI for the Real World
          </span>
        )}
      </span>
    </span>
  );

  if (!to) return content;

  return (
    <Link to={to} className="inline-flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7] rounded-lg">
      {content}
    </Link>
  );
}
