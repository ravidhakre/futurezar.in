import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mail, Phone, Search, User, X } from 'lucide-react';
import { searchDirectoryPeople } from '../../services/directorySearchService';

/**
 * Scalable Async Searchable Picker for Users & Candidates (Designed for 100,000+ Records).
 *
 * - Never renders huge <select> lists in the DOM (strictly caps visible matches at 15–20).
 * - Debounces typing (260ms) and runs server-side O(1)/O(log N) Firestore indexed search
 *   across Candidate Name, Display Name, Email, Mobile, Candidate ID, and Firebase UID.
 * - Seamless fallback to direct Firestore indexed queries + local cache when offline.
 */
export default function AsyncPersonSearchPicker({
  id = 'async-person-picker',
  label = 'Search User / Candidate',
  required = false,
  type = 'candidates', // 'candidates' | 'users'
  value = '', // selected UID
  selectedDisplay = null, // optional { fullName, email, mobile, uid }
  localItems = [],
  onSelect,
  placeholder = 'Search by name, email, mobile, or ID...',
  helperText = 'Server-indexed search (scales to lakhs of records without slow dropdowns)',
  error = '',
  disabled = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [chosenItem, setChosenItem] = useState(selectedDisplay);
  const containerRef = useRef(null);
  const inputRef = useRef(null);

  // Sync externally controlled selection (e.g. when opening Edit modal or clearing form)
  useEffect(() => {
    if (!value) {
      setChosenItem(null);
      return;
    }
    if (selectedDisplay && selectedDisplay.uid === value) {
      setChosenItem(selectedDisplay);
      return;
    }
    const localHit = (localItems || []).find((x) => (x.uid || x.id) === value);
    if (localHit) {
      setChosenItem({
        uid: localHit.uid || localHit.id,
        fullName: localHit.fullName || localHit.displayName || 'Selected User',
        email: localHit.email || '',
        mobile: localHit.mobile || '',
        candidateId: localHit.candidateId || '',
      });
    }
  }, [value, selectedDisplay, localItems]);

  // Close on outside click
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Debounced server-backed indexed search
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await searchDirectoryPeople({
          type,
          query,
          limit: 15,
          localItems,
          signal: controller.signal,
        });
        setResults(res.items || []);
        setActiveIdx(0);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, query.trim() ? 240 : 40);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, type, localItems]);

  const handlePick = (item) => {
    setChosenItem(item);
    setOpen(false);
    setQuery('');
    onSelect?.(item);
  };

  const handleClear = () => {
    setChosenItem(null);
    setQuery('');
    onSelect?.(null);
    setTimeout(() => {
      setOpen(true);
      inputRef.current?.focus();
    }, 20);
  };

  const handleKeyDown = (e) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && results[activeIdx]) {
      e.preventDefault();
      handlePick(results[activeIdx]);
    }
  };

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
          {label} {required && <span className="text-[#FF8A35]">*</span>}
        </label>
      )}

      {chosenItem && !open ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#159BD7]/40 bg-[#F4FAFF] px-3.5 py-2.5 text-xs">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#16324F] font-display text-xs font-bold text-white">
              {(chosenItem.fullName || chosenItem.displayName || 'U').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="truncate font-bold text-[#16324F]">
                {chosenItem.fullName || chosenItem.displayName}
                {chosenItem.candidateId ? (
                  <span className="ml-1.5 font-mono text-[10px] font-semibold text-[#0E76A8]">
                    ({chosenItem.candidateId})
                  </span>
                ) : null}
              </div>
              <div className="truncate text-[11px] text-[#64748B]">
                {[chosenItem.email, chosenItem.mobile].filter(Boolean).join(' • ') || chosenItem.uid}
              </div>
            </div>
          </div>
          {!disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#DCE5EE] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:border-rose-300 hover:text-rose-600"
            >
              <X className="h-3.5 w-3.5" /> Change
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            ref={inputRef}
            id={id}
            type="text"
            disabled={disabled}
            autoComplete="off"
            value={query}
            onFocus={() => !disabled && setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!open) setOpen(true);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className={`w-full rounded-xl border bg-white py-2.5 pl-10 pr-9 text-sm text-[#16324F] placeholder-[#64748B]/75 transition focus:outline-none focus:ring-2 ${
              error
                ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
            }`}
          />
          {loading ? (
            <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#159BD7]" />
          ) : query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      )}

      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-[#159BD7]/30 bg-white shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-[#E5EAF0] bg-[#F8FAFC] px-3 py-1.5 text-[11px] text-[#64748B]">
            <span>
              {query.trim()
                ? `Matching ${type === 'users' ? 'registered users / candidates' : 'candidates'} (max 15)`
                : `Recent ${type === 'users' ? 'registered users' : 'candidates'} — type to search all`}
            </span>
            {loading && <span className="font-semibold text-[#159BD7]">Searching...</span>}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-[#F1F5F9]">
            {!loading && results.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#64748B]">
                No matching {type === 'users' ? 'user or candidate' : 'candidate'} found for &ldquo;{query}&rdquo;. Try full name, email, mobile number, or exact UID.
              </div>
            ) : (
              results.map((item, idx) => {
                const isSelected = item.uid === value;
                const isActive = idx === activeIdx;
                return (
                  <button
                    key={item.uid}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => handlePick(item)}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition ${
                      isActive ? 'bg-[#EAF7FF]/75' : 'bg-white hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EAF7FF] text-[#0E76A8]">
                        <User className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-bold text-[#16324F]">
                          <span className="truncate">{item.fullName}</span>
                          {item.candidateId && (
                            <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                              {item.candidateId}
                            </span>
                          )}
                          {(item.city || item.state) && (
                            <span className="text-[10px] font-medium text-[#64748B]">
                              • {[item.city, item.state].filter(Boolean).join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#64748B]">
                          {item.email && (
                            <span className="inline-flex items-center gap-1 truncate">
                              <Mail className="h-3 w-3 text-[#159BD7]" /> {item.email}
                            </span>
                          )}
                          {item.mobile && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="h-3 w-3" /> {item.mobile}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-emerald-600" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {helperText && !error && (
        <p className="mt-1 text-[11px] text-[#64748B]">{helperText}</p>
      )}
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}
