import React from 'react';

export default function SectionHeader({ eyebrow, title, description, align = 'center', className = '' }) {
  const alignClasses = align === 'left' ? 'text-left' : 'text-center mx-auto';
  return (
    <div className={`max-w-3xl ${alignClasses} ${className}`}>
      {eyebrow && (
        <span className="inline-flex items-center rounded-full border border-[#159BD7]/20 bg-[#EAF7FF] px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
          {eyebrow}
        </span>
      )}
      <h2 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
        {title}
      </h2>
      {description && (
        <p className="mt-4 text-base leading-relaxed text-[#64748B] sm:text-lg">{description}</p>
      )}
    </div>
  );
}
