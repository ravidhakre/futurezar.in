import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search } from 'lucide-react';
import {
  formatLanguageOptionLabel,
  getLanguageGroupsForCountry,
  getPortalLanguageMeta,
} from '../../i18n/portalLanguages';

/**
 * Searchable, mobile-friendly Preferred Portal Language selector with country-aware suggestions.
 * Displays country-associated languages prominently at the top while keeping all 39+ languages searchable.
 */
export default function SearchableLanguageSelect({
  id = 'portal-language-select',
  label = 'Preferred Portal Language',
  helper = '',
  value = 'en',
  countryIso2 = 'IN',
  onChange,
  searchPlaceholder = 'Search language (Hindi, Tamil, Spanish, Arabic)...',
  suggestedHeading = '',
  allHeading = 'Other Supported Languages',
  className = '',
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef(null);
  const searchRef = useRef(null);

  const selectedMeta = useMemo(() => getPortalLanguageMeta(value), [value]);
  const groups = useMemo(() => getLanguageGroupsForCountry(countryIso2), [countryIso2]);

  const filterList = (list) => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.nativeName.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q)
    );
  };

  const suggestedFiltered = useMemo(() => filterList(groups.suggested), [groups.suggested, query]);
  const othersFiltered = useMemo(() => filterList(groups.others), [groups.others, query]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    setTimeout(() => searchRef.current?.focus(), 20);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open]);

  const handleSelect = (lang) => {
    setOpen(false);
    setQuery('');
    onChange?.(lang.code, lang);
  };

  const firstMatch = suggestedFiltered[0] || othersFiltered[0] || null;
  const resolvedSuggestedHeading =
    suggestedHeading || `Suggested for ${groups.country.flag} ${groups.country.name}`;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label}
        </label>
      )}

      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-left text-sm text-[#16324F] transition-colors hover:border-[#159BD7]/60 focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20 disabled:opacity-65"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Globe className="h-4 w-4 shrink-0 text-[#159BD7]" />
          <span className="truncate font-semibold" dir={selectedMeta.dir}>
            {formatLanguageOptionLabel(selectedMeta)}
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#64748B] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {helper && <p className="mt-1 text-xs text-[#64748B]">{helper}</p>}

      {open && (
        <div
          role="listbox"
          aria-label={label}
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-[#DCE5EE] bg-white shadow-xl"
        >
          <div className="border-b border-[#E5EAF0] bg-[#F8FAFC] p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setOpen(false);
                  if (e.key === 'Enter' && firstMatch) {
                    e.preventDefault();
                    handleSelect(firstMatch);
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-2.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto py-1">
            {suggestedFiltered.length === 0 && othersFiltered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#64748B]">
                No matching language found.
              </div>
            ) : (
              <>
                {suggestedFiltered.length > 0 && (
                  <div>
                    <div className="bg-[#F8FAFC] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#0E76A8]">
                      {resolvedSuggestedHeading}
                    </div>
                    {suggestedFiltered.map((lang) => {
                      const active = lang.code === selectedMeta.code;
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => handleSelect(lang)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                            active
                              ? 'bg-[#EAF7FF] font-bold text-[#0E76A8]'
                              : 'text-[#16324F] hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate" dir={lang.dir}>
                            {formatLanguageOptionLabel(lang)}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {lang.dir === 'rtl' && (
                              <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-600">
                                RTL
                              </span>
                            )}
                            {active && <Check className="h-3.5 w-3.5 text-[#159BD7]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {othersFiltered.length > 0 && (
                  <div>
                    <div className="border-t border-[#E5EAF0] bg-[#F8FAFC] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                      {allHeading}
                    </div>
                    {othersFiltered.map((lang) => {
                      const active = lang.code === selectedMeta.code;
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => handleSelect(lang)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                            active
                              ? 'bg-[#EAF7FF] font-bold text-[#0E76A8]'
                              : 'text-[#16324F] hover:bg-slate-50'
                          }`}
                        >
                          <span className="truncate" dir={lang.dir}>
                            {formatLanguageOptionLabel(lang)}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {lang.dir === 'rtl' && (
                              <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-600">
                                RTL
                              </span>
                            )}
                            {active && <Check className="h-3.5 w-3.5 text-[#159BD7]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
