import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export default function SearchableSelect({
  id,
  label,
  required = false,
  options = [],
  value = '',
  onChange,
  placeholder = 'Search or select an option...',
  searchPlaceholder = 'Type to search...',
  error = '',
  disabled = false,
  emptyHint = 'No matching options found.',
  className = '',
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const containerRef = useRef(null);
  const searchInputRef = useRef(null);
  const listRef = useRef(null);

  const normalizedOptions = useMemo(
    () =>
      options.map((opt) =>
        typeof opt === 'string' ? { value: opt, label: opt } : { value: opt.value, label: opt.label }
      ),
    [options]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return normalizedOptions;
    const tokens = q.split(/\s+/).filter(Boolean);
    return normalizedOptions.filter((item) => {
      const target = item.label.toLowerCase();
      return tokens.every((t) => target.includes(t));
    });
  }, [normalizedOptions, query]);

  const selectedOption = useMemo(
    () => normalizedOptions.find((item) => item.value === value),
    [normalizedOptions, value]
  );

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIdx(0);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  }, [isOpen]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const selectOption = (opt) => {
    onChange(opt.value);
    setIsOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e) => {
    if (!isOpen) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (!disabled) setIsOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((prev) => Math.min(prev + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      selectOption(filtered[activeIdx]);
    }
  };

  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const activeEl = listRef.current.children[activeIdx];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIdx, isOpen]);

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}

      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl border bg-white px-3.5 py-2.5 text-left text-sm transition-all focus:outline-none focus:ring-2 ${
          disabled
            ? 'cursor-not-allowed border-[#E5EAF0] bg-[#F5F8FA] text-[#64748B]'
            : error
              ? 'border-rose-400 text-[#16324F] focus:border-rose-500 focus:ring-rose-200'
              : isOpen
                ? 'border-[#159BD7] ring-2 ring-[#159BD7]/20 text-[#16324F]'
                : 'border-[#E5EAF0] text-[#16324F] hover:border-[#159BD7]/60 focus:border-[#159BD7] focus:ring-[#159BD7]/20'
        }`}
      >
        <span className={`truncate ${selectedOption ? 'font-medium text-[#16324F]' : 'text-[#64748B]/80'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#64748B] transition-transform duration-150 ${isOpen ? 'rotate-180 text-[#159BD7]' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          className="absolute left-0 right-0 top-full z-[60] mt-1.5 overflow-hidden rounded-2xl border border-[#159BD7]/30 bg-white shadow-2xl"
          role="dialog"
          aria-label={label || 'Search options'}
        >
          {/* Search Bar */}
          <div className="border-b border-[#E5EAF0] bg-[#F5F8FA] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-9 pr-8 text-sm text-[#16324F] placeholder-[#64748B]/75 focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#64748B] hover:text-[#16324F]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-[#64748B]">
              <span>
                {filtered.length} {filtered.length === 1 ? 'option' : 'options'} available
              </span>
              {query && <span>Filtered by &ldquo;{query}&rdquo;</span>}
            </div>
          </div>

          {/* Options List */}
          <ul
            ref={listRef}
            role="listbox"
            className="max-h-[260px] overflow-y-auto p-1.5"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-5 text-center text-xs text-[#64748B]">{emptyHint}</li>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIdx;
                return (
                  <li
                    key={opt.value}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => selectOption(opt)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                      isSelected
                        ? 'bg-[#EAF7FF] font-semibold text-[#159BD7]'
                        : isHighlighted
                          ? 'bg-[#F5F8FA] text-[#16324F]'
                          : 'text-[#16324F] hover:bg-[#F5F8FA]'
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-[#159BD7]" />}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {error && <p className="mt-1.5 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}
