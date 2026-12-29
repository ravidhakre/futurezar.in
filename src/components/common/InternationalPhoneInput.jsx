import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { COUNTRIES, DEFAULT_COUNTRY_ISO2, getCountryByIso2 } from '../../data/countries';

/**
 * Mobile-friendly International Phone Input with searchable Country Flag + Dial Code selector.
 * Defaults to India (+91). Works smoothly on small screens and supports keyboard navigation.
 */
export default function InternationalPhoneInput({
  id = 'intl-phone',
  label = 'Mobile Number',
  required = true,
  countryCode = DEFAULT_COUNTRY_ISO2,
  value,
  nationalNumber,
  onCountryChange,
  onNumberChange,
  onBlur,
  error = '',
  placeholder = 'Enter mobile number',
  searchPlaceholder = 'Search country or code (+91, US, UK)...',
  className = '',
  disabled = false,
}) {
  const resolvedValue = value !== undefined ? value : nationalNumber ?? '';
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef(null);
  const searchRef = useRef(null);

  const selectedCountry = useMemo(() => getCountryByIso2(countryCode), [countryCode]);

  const filteredCountries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.dialCode.toLowerCase().includes(q) ||
        c.iso2.toLowerCase().includes(q)
    );
  }, [query]);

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

  const handleSelectCountry = (country) => {
    setOpen(false);
    setQuery('');
    onCountryChange?.(country.iso2, country);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}

      <div
        className={`flex w-full items-stretch rounded-xl border bg-white transition-colors focus-within:ring-2 ${
          error
            ? 'border-rose-400 focus-within:border-rose-500 focus-within:ring-rose-200'
            : 'border-[#E5EAF0] focus-within:border-[#159BD7] focus-within:ring-[#159BD7]/20'
        } ${disabled ? 'opacity-65' : ''}`}
      >
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Country code ${selectedCountry.name} ${selectedCountry.dialCode}`}
          onClick={() => setOpen((v) => !v)}
          className="flex shrink-0 items-center gap-1.5 rounded-l-xl border-r border-[#E5EAF0] bg-[#F8FAFC] px-2.5 py-2.5 text-sm font-semibold text-[#16324F] transition hover:bg-[#EAF7FF]/70 focus:outline-none sm:px-3"
        >
          <span className="text-base leading-none" aria-hidden="true">
            {selectedCountry.flag}
          </span>
          <span className="font-mono text-xs font-bold text-[#16324F]">
            {selectedCountry.dialCode}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-[#64748B] transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>

        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          disabled={disabled}
          value={resolvedValue}
          onChange={(e) => onNumberChange?.(e.target.value.replace(/[^\d\s\-()]/g, ''))}
          onBlur={onBlur}
          placeholder={placeholder}
          className="min-w-0 flex-1 rounded-r-xl bg-transparent px-3 py-2.5 text-sm text-[#16324F] placeholder-[#64748B]/70 focus:outline-none"
        />
      </div>

      {open && (
        <div
          role="listbox"
          aria-label="Select country dialing code"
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
                  if (e.key === 'Enter' && filteredCountries.length > 0) {
                    e.preventDefault();
                    handleSelectCountry(filteredCountries[0]);
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-1.5 pl-8 pr-2.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto py-1">
            {filteredCountries.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#64748B]">
                No matching country found.
              </div>
            ) : (
              filteredCountries.map((country) => {
                const isSelected = country.iso2 === selectedCountry.iso2;
                return (
                  <button
                    key={country.iso2}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleSelectCountry(country)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                      isSelected
                        ? 'bg-[#EAF7FF] font-bold text-[#0E76A8]'
                        : 'text-[#16324F] hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="text-base leading-none" aria-hidden="true">
                        {country.flag}
                      </span>
                      <span className="truncate">{country.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-bold text-[#64748B]">
                      {country.dialCode}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}
