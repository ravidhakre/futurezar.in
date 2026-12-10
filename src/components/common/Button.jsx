import React from 'react';
import { Link } from 'react-router-dom';

const VARIANTS = {
  primary: 'bg-[#159BD7] text-white hover:bg-[#0F82B8] shadow-sm focus-visible:ring-[#159BD7]',
  cta: 'bg-[#FF8A35] text-white hover:bg-[#E67420] shadow-sm focus-visible:ring-[#FF8A35]',
  navy: 'bg-[#16324F] text-white hover:bg-[#0E2238] shadow-sm focus-visible:ring-[#16324F]',
  outline:
    'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7] hover:bg-[#EAF7FF]/40 focus-visible:ring-[#159BD7]',
  outlineLight:
    'border border-white/40 bg-white/10 text-white backdrop-blur-sm hover:bg-white/20 focus-visible:ring-white',
  soft: 'bg-[#EAF7FF] text-[#159BD7] hover:bg-[#d8f0ff] focus-visible:ring-[#159BD7]',
  ghost: 'text-[#16324F] hover:bg-[#F5F8FA] hover:text-[#159BD7] focus-visible:ring-[#159BD7]',
};

const SIZES = {
  sm: 'px-3.5 py-2 text-xs font-semibold rounded-lg gap-1.5',
  md: 'px-5 py-2.5 text-sm font-semibold rounded-xl gap-2',
  lg: 'px-6 py-3.5 text-sm sm:text-base font-semibold rounded-xl gap-2',
};

export default function Button({
  children,
  variant = 'primary',
  size = 'md',
  to,
  href,
  className = '',
  type = 'button',
  ...props
}) {
  const classes = `inline-flex items-center justify-center whitespace-nowrap transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none ${
    VARIANTS[variant] || VARIANTS.primary
  } ${SIZES[size] || SIZES.md} ${className}`;

  if (to) {
    return (
      <Link to={to} className={classes} {...props}>
        {children}
      </Link>
    );
  }

  if (href) {
    return (
      <a href={href} className={classes} {...props}>
        {children}
      </a>
    );
  }

  return (
    <button type={type} className={classes} {...props}>
      {children}
    </button>
  );
}
