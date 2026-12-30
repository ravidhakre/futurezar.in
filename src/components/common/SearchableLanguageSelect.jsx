import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search, X } from 'lucide-react';
import {
  CANDIDATE_PORTAL_LANGUAGES,
  formatLanguageOptionLabel,
  getLanguageGroupsForCountry,
  getPortalLanguageMeta,
  normalizePortalLanguageCode,
} from '../../i18n/portalLanguages';

/**
 * Searchable, mobile-friendly Language Selector supporting:
 * 1. Single-select mode (Website / Portal Language Converter) with India & World language groups.
 * 2. Multi-select checkbox mode (`multiple={true}`) so candidates can select all languages they know
 *    with search, removable chips, checkboxes inside a spacious scrollable list (5-6+ visible rows).
 */
export default function SearchableLanguageSelect({
  id = 'portal-language-select',
  label = 'Preferred Portal Language',
  helper = '',
  required = false,
  multiple = false,
  value = 'en',
  values = [],
  countryIso2 = 'IN',
  onChange,
  placeholder = 'Select languages...',
  searchPlaceholder = 'Search language (Hindi, Tamil, Marathi, Spanish, Arabic)...',
  suggestedHeading = '',
  compact = false,
  error = '',
  className = '',
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef(null);
  const searchRef = useRef(null);

  const selectedMeta = useMemo(() => getPortalLanguageMeta(value), [value]);

  const normalizedValues = useMemo(() => {
    if (!multiple) return [];
    const seen = new Set();
    const out = [];
    for (const code of Array.isArray(values) ? values : []) {
      const norm = normalizePortalLanguageCode(code);
      if (!seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
    return out;
  }, [multiple, values]);

  const selectedSet = useMemo(() => new Set(normalizedValues), [normalizedValues]);

  const groups = useMemo(() => {
    const base = getLanguageGroupsForCountry(countryIso2);
    const suggestedCodes = new Set(base.suggested.map((l) => l.code));
    const indianOthers = CANDIDATE_PORTAL_LANGUAGES.filter(
      (l) => l.region === 'indian' && !suggestedCodes.has(l.code)
    );
    const worldOthers = CANDIDATE_PORTAL_LANGUAGES.filter(
      (l) => l.region === 'international' && !suggestedCodes.has(l.code)
    );
    return {
      country: base.country,
      suggested: base.suggested,
      indianOthers,
      worldOthers,
    };
  }, [countryIso2]);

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
  const indianFiltered = useMemo(() => filterList(groups.indianOthers), [groups.indianOthers, query]);
  const worldFiltered = useMemo(() => filterList(groups.worldOthers), [groups.worldOthers, query]);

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

  const handleSelectSingle = (lang) => {
    setOpen(false);
    setQuery('');
    onChange?.(lang.code, lang);
  };

  const handleToggleMulti = (lang) => {
    const next = selectedSet.has(lang.code)
      ? normalizedValues.filter((c) => c !== lang.code)
      : [...normalizedValues, lang.code];
    onChange?.(next);
  };

  const handleRemoveChip = (e, code) => {
    e.stopPropagation();
    const next = normalizedValues.filter((c) => c !== code);
    onChange?.(next);
  };

  const firstMatch = suggestedFiltered[0] || indianFiltered[0] || worldFiltered[0] || null;
  const resolvedSuggestedHeading =
    suggestedHeading || `Suggested for ${groups.country.flag} ${groups.country.name}`;

  const renderSection = (heading, list, topBorder = false) => {
    if (list.length === 0) return null;
    return (
      <div>
        <div
          className={`${
            topBorder ? 'border-t border-[#E5EAF0]' : ''
          } sticky top-0 z-10 bg-[#F8FAFC] px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#0E76A8]`}
        >
          {heading}
        </div>
        {list.map((lang) => {
          const active = multiple ? selectedSet.has(lang.code) : lang.code === selectedMeta.code;
          return (
            <button
              key={lang.code}
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => (multiple ? handleToggleMulti(lang) : handleSelectSingle(lang))}
              className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left text-sm transition ${
                active
                  ? 'bg-[#EAF7FF] font-semibold text-[#0E76A8]'
                  : 'text-[#16324F] hover:bg-slate-50'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {multiple && (
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                      active
                        ? 'border-[#159BD7] bg-[#159BD7] text-white'
                        : 'border-[#CBD5E1] bg-white'
                    }`}
                  >
                    {active && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                )}
                <span className="truncate" dir={lang.dir}>
                  {formatLanguageOptionLabel(lang)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {lang.dir === 'rtl' && (
                  <span className="rounded bg-slate-100 px-1 py-0.5 text-[9px] font-bold text-slate-600">
                    RTL
                  </span>
                )}
                {!multiple && active && <Check className="h-4 w-4 text-[#159BD7]" />}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}

      <div
        id={id}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border bg-white text-left transition-colors focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20 ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2.5 text-sm'
        } ${
          error
            ? 'border-rose-400 hover:border-rose-500'
            : open
              ? 'border-[#159BD7] ring-2 ring-[#159BD7]/15'
              : 'border-[#E5EAF0] hover:border-[#159BD7]/60'
        } ${disabled ? 'cursor-not-allowed opacity-65' : ''}`}
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <Globe className={`${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 text-[#159BD7]`} />
          {!multiple ? (
            <span className="truncate font-semibold text-[#16324F]" dir={selectedMeta.dir}>
              {formatLanguageOptionLabel(selectedMeta)}
            </span>
          ) : normalizedValues.length === 0 ? (
            <span className="truncate text-[#94A3B8]">{placeholder}</span>
          ) : (
            normalizedValues.map((code) => {
              const meta = getPortalLanguageMeta(code);
              return (
                <span
                  key={code}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#159BD7]/30 bg-[#EAF7FF] px-2 py-0.5 text-xs font-semibold text-[#0E76A8]"
                >
                  <span dir={meta.dir}>{formatLanguageOptionLabel(meta)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${meta.name}`}
                    onClick={(e) => handleRemoveChip(e, code)}
                    className="rounded p-0.5 hover:bg-[#159BD7]/20"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#64748B] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </div>

      {helper && !error && <p className="mt-1 text-xs text-[#64748B]">{helper}</p>}
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}

      {open && (
        <div
          role="listbox"
          aria-multiselectable={multiple || undefined}
          aria-label={label || 'Language Selector'}
          className={
            multiple
              ? 'relative z-20 mt-2 overflow-hidden rounded-2xl border border-[#DCE5EE] bg-white shadow-lg'
              : 'absolute left-0 right-0 z-[80] mt-1.5 overflow-hidden rounded-2xl border border-[#DCE5EE] bg-white shadow-2xl'
          }
        >
          {/* Search Input */}
          <div className="border-b border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setOpen(false);
                  if (e.key === 'Enter' && firstMatch) {
                    e.preventDefault();
                    if (multiple) handleToggleMulti(firstMatch);
                    else handleSelectSingle(firstMatch);
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-xl border border-[#CBD5E1] bg-white py-2 pl-9 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/15"
              />
            </div>
          </div>

          {/* Spacious Scrollable List — cleanly displays at least 5-6 languages simultaneously */}
          <div className="max-h-[280px] min-h-[220px] overflow-y-auto py-1">
            {suggestedFiltered.length === 0 &&
            indianFiltered.length === 0 &&
            worldFiltered.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-[#64748B]">
                No matching language found.
              </div>
            ) : (
              <>
                {renderSection(resolvedSuggestedHeading, suggestedFiltered, false)}
                {renderSection('Major Indian Languages', indianFiltered, suggestedFiltered.length > 0)}
                {renderSection(
                  'Major World Languages',
                  worldFiltered,
                  suggestedFiltered.length > 0 || indianFiltered.length > 0
                )}
              </>
            )}
          </div>

          {/* Multi-Select Summary & Done Footer */}
          {multiple && (
            <div className="flex items-center justify-between gap-2 border-t border-[#E5EAF0] bg-[#F8FAFC] px-3.5 py-2 text-xs">
              <span className="font-semibold text-[#475569]">
                {normalizedValues.length} language{normalizedValues.length === 1 ? '' : 's'} selected
              </span>
              <div className="flex items-center gap-2">
                {normalizedValues.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChange?.([])}
                    className="font-semibold text-rose-600 hover:underline"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg bg-[#159BD7] px-3 py-1 font-bold text-white hover:bg-[#0E76A8]"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
