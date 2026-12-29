import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mail, MapPin, Phone, Search, User, X } from 'lucide-react';
import {
  filterDirectoryPeopleLocal,
  searchDirectoryPeople,
} from '../../services/directorySearchService';

/**
 * Highlights case-insensitive typed search tokens inside result text for fast scanning.
 */
function HighlightedText({ text = '', query = '' }) {
  const str = String(text || '');
  const tokens = String(query || '')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (!str || tokens.length === 0) return <>{str}</>;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = str.split(regex);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            key={i}
            className="rounded bg-[#EAF7FF] px-0.5 font-extrabold text-[#0B74A6]"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

/**
 * High-Speed Progressive Async Searchable Picker for Registered Users & Candidates.
 *
 * - Instant (<5ms) progressive local filtering on keystroke while debounced (180ms)
 *   cached/indexed server search refines results across 100,000+ accounts.
 * - Monotonic request sequence + AbortController guarantees stale responses NEVER
 *   overwrite newer results.
 * - Never exposes raw Firebase Auth UIDs in normal Admin UI; resolves & passes `uid`
 *   internally via `onSelect(item)`.
 */
export default function AsyncPersonSearchPicker({
  id = 'async-person-picker',
  label = 'Search User / Candidate',
  required = false,
  type = 'candidates', // 'candidates' | 'users'
  value = '', // internal selected UID
  selectedDisplay = null, // optional { fullName, email, mobile, candidateId, uid }
  localItems = [],
  onSelect,
  placeholder = 'Search by name, email, mobile number, or Candidate ID...',
  helperText = 'Fast indexed search across registered accounts',
  error = '',
  disabled = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [resultLimit, setResultLimit] = useState(15);
  const [chosenItem, setChosenItem] = useState(selectedDisplay);
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const requestSeqRef = useRef(0);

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
        fullName: localHit.fullName || localHit.displayName || 'Selected Account',
        email: localHit.email || '',
        mobile: localHit.mobile || '',
        candidateId: localHit.candidateId || '',
        city: localHit.city || '',
        state: localHit.state || '',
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

  // Progressive instant local results + 180ms debounced remote indexed refinement
  useEffect(() => {
    if (!open) return undefined;

    // 1. Synchronous progressive local preview (<5ms perceived response)
    const instantLocal = filterDirectoryPeopleLocal(localItems, query, resultLimit);
    setResults(instantLocal);
    setActiveIdx(0);

    // 2. Debounced cached/indexed remote refinement with stale-response sequence guard
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    const delayMs = query.trim() ? 180 : 30;

    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchDirectoryPeople({
          type,
          query,
          limit: resultLimit,
          localItems,
          signal: controller.signal,
        });
        if (seq !== requestSeqRef.current || controller.signal.aborted) return;
        setResults(res.items || []);
        setActiveIdx(0);
      } catch (err) {
        if (err?.name !== 'AbortError' && seq === requestSeqRef.current) {
          setResults(instantLocal);
        }
      } finally {
        if (seq === requestSeqRef.current && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, delayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, type, localItems, resultLimit]);

  const handlePick = (item) => {
    setChosenItem(item);
    setOpen(false);
    setQuery('');
    setResultLimit(15);
    onSelect?.(item);
  };

  const handleClear = () => {
    setChosenItem(null);
    setQuery('');
    setResultLimit(15);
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
              <div className="flex flex-wrap items-center gap-1.5 font-bold text-[#16324F]">
                <span className="truncate">{chosenItem.fullName || chosenItem.displayName}</span>
                {chosenItem.candidateId ? (
                  <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0E76A8] border border-[#159BD7]/20">
                    {chosenItem.candidateId}
                  </span>
                ) : null}
              </div>
              <div className="truncate text-[11px] text-[#64748B]">
                {[chosenItem.email, chosenItem.mobile, [chosenItem.city, chosenItem.state].filter(Boolean).join(', ')]
                  .filter(Boolean)
                  .join(' • ') || 'Registered FutureZar Account'}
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
              setResultLimit(15);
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
                ? `${results.length} matching ${type === 'users' ? 'accounts' : 'candidates'}`
                : `Recent ${type === 'users' ? 'registered accounts' : 'candidates'} — type to search`}
            </span>
            {loading && (
              <span className="inline-flex items-center gap-1 font-semibold text-[#159BD7]">
                <Loader2 className="h-3 w-3 animate-spin" /> Refining...
              </span>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-[#F1F5F9]">
            {!loading && results.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#64748B]">
                No matching {type === 'users' ? 'registered account' : 'candidate'} found for &ldquo;{query}&rdquo;. Try typing a name, email address, phone number, or Candidate ID.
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
                          <span className="truncate">
                            <HighlightedText text={item.fullName} query={query} />
                          </span>
                          {item.candidateId && (
                            <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                              <HighlightedText text={item.candidateId} query={query} />
                            </span>
                          )}
                          {(item.city || item.state) && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#64748B]">
                              <MapPin className="h-2.5 w-2.5" />
                              {[item.city, item.state].filter(Boolean).join(', ')}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#64748B]">
                          {item.email && (
                            <span className="inline-flex items-center gap-1 truncate">
                              <Mail className="h-3 w-3 text-[#159BD7]" />
                              <HighlightedText text={item.email} query={query} />
                            </span>
                          )}
                          {item.mobile && (
                            <span className="inline-flex items-center gap-1">
                              <Phone className="h-3 w-3" />
                              <HighlightedText text={item.mobile} query={query} />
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

          {results.length >= resultLimit && resultLimit < 25 && (
            <div className="border-t border-[#E5EAF0] bg-[#F8FAFC] px-3 py-1.5 text-center">
              <button
                type="button"
                onClick={() => setResultLimit(25)}
                className="text-[11px] font-semibold text-[#0E76A8] hover:underline"
              >
                Show more matches (up to 25)
              </button>
            </div>
          )}
        </div>
      )}

      {helperText && !error && (
        <p className="mt-1 text-[11px] text-[#64748B]">{helperText}</p>
      )}
      {error && <p className="mt-1 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  );
}
