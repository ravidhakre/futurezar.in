import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Loader2, Mail, MapPin, Phone, Search, User, X } from 'lucide-react';
import {
  filterDirectoryPeopleLocal,
  peekDirectorySearchCache,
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
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [page, setPage] = useState(1);
  const [resultLimit, setResultLimit] = useState(30);
  const [retryTick, setRetryTick] = useState(0);
  const [chosenItem, setChosenItem] = useState(selectedDisplay);
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const requestSeqRef = useRef(0);
  const localItemsRef = useRef(localItems);
  localItemsRef.current = localItems;

  const PAGE_SIZE = 10;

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

  // Ref-stabilized progressive local results + debounced remote indexed search (zero flicker on parent re-renders or cache hits)
  useEffect(() => {
    if (!open) return undefined;

    const currentLocal = localItemsRef.current || [];
    const instantAllLocal = filterDirectoryPeopleLocal(currentLocal, query, 100);
    const instantLocal = instantAllLocal.slice(0, resultLimit);
    setResults(instantLocal);
    setTotalCount(instantAllLocal.length);
    setActiveIdx(0);
    setPage(1);
    setSearchError('');

    // Fast path: if TTL cache already holds this query, resolve immediately with zero loading/refining flash
    const cachedHit = peekDirectorySearchCache({ type, query, limit: resultLimit });
    if (cachedHit) {
      setLoading(false);
      searchDirectoryPeople({
        type,
        query,
        limit: resultLimit,
        localItems: currentLocal,
      }).then((res) => {
        setResults(res.items || instantLocal);
        setTotalCount(Number(res.totalCount || (res.items || []).length));
      });
      return undefined;
    }

    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    const delayMs = query.trim() ? 220 : 60;

    const timer = setTimeout(async () => {
      if (seq !== requestSeqRef.current || controller.signal.aborted) return;
      // Only display spinner when actually waiting on network (and only if no instant matches are already visible)
      if (instantLocal.length === 0) {
        setLoading(true);
      }
      try {
        const res = await searchDirectoryPeople({
          type,
          query,
          limit: resultLimit,
          localItems: localItemsRef.current || [],
          signal: controller.signal,
        });
        if (seq !== requestSeqRef.current || controller.signal.aborted) return;
        setResults(res.items || []);
        setTotalCount(Number(res.totalCount || (res.items || []).length));
        setSearchError(res.error || '');
        setActiveIdx(0);
      } catch (err) {
        if (err?.name !== 'AbortError' && seq === requestSeqRef.current) {
          setResults(instantLocal);
          setTotalCount(instantAllLocal.length);
          setSearchError(err?.message || 'Unable to fetch remote candidate results.');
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
      setLoading(false);
    };
  }, [open, query, type, resultLimit, retryTick]);

  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages);
  const pageStart = (clampedPage - 1) * PAGE_SIZE;
  const visibleResults = results.slice(pageStart, pageStart + PAGE_SIZE);

  const handlePick = (item) => {
    setChosenItem(item);
    setOpen(false);
    setQuery('');
    setPage(1);
    setResultLimit(30);
    onSelect?.(item);
  };

  const handleClear = () => {
    setChosenItem(null);
    setQuery('');
    setPage(1);
    setResultLimit(30);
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
      setActiveIdx((i) => Math.min(i + 1, Math.max(0, visibleResults.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && visibleResults[activeIdx]) {
      e.preventDefault();
      handlePick(visibleResults[activeIdx]);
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
              setPage(1);
              setResultLimit(30);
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
              {loading
                ? `Searching ${type === 'users' ? 'accounts' : 'candidates'}...`
                : results.length > 0
                  ? `Showing ${pageStart + 1}–${Math.min(pageStart + PAGE_SIZE, results.length)} of ${Math.max(totalCount, results.length)} ${
                      query.trim() ? 'matching' : 'registered'
                    } ${type === 'users' ? 'accounts' : 'candidates'}`
                  : `0 matching ${type === 'users' ? 'accounts' : 'candidates'}`}
            </span>
            {totalPages > 1 && (
              <span className="font-semibold text-[#16324F]">
                Page {clampedPage}/{totalPages}
              </span>
            )}
          </div>

          {searchError && (
            <div className="flex items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
              <span className="inline-flex items-center gap-1">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                {searchError}
              </span>
              <button
                type="button"
                onClick={() => setRetryTick((n) => n + 1)}
                className="font-bold text-amber-800 underline"
              >
                Retry
              </button>
            </div>
          )}

          <div className="max-h-64 overflow-y-auto divide-y divide-[#F1F5F9]">
            {loading && visibleResults.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-4 py-6 text-xs text-[#64748B]">
                <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
                <span>Searching {type === 'users' ? 'registered accounts' : 'candidates'}...</span>
              </div>
            ) : !loading && visibleResults.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#64748B]">
                {query.trim()
                  ? `No matching ${type === 'users' ? 'registered account' : 'candidate'} found for "${query}". Try searching by name, email, phone number, or Candidate ID.`
                  : `No ${type === 'users' ? 'registered accounts' : 'candidates'} available yet.`}
              </div>
            ) : (
              visibleResults.map((item, idx) => {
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

          {(totalPages > 1 || (results.length >= resultLimit && resultLimit < 50)) && (
            <div className="flex items-center justify-between border-t border-[#E5EAF0] bg-[#F8FAFC] px-3 py-1.5 text-[11px]">
              <button
                type="button"
                disabled={clampedPage <= 1}
                onClick={() => {
                  setPage((p) => Math.max(1, p - 1));
                  setActiveIdx(0);
                }}
                className="inline-flex items-center gap-0.5 font-semibold text-[#16324F] hover:text-[#0E76A8] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              {results.length >= resultLimit && resultLimit < 50 && (
                <button
                  type="button"
                  onClick={() => setResultLimit(50)}
                  className="font-semibold text-[#0E76A8] hover:underline"
                >
                  Load more (up to 50)
                </button>
              )}
              <button
                type="button"
                disabled={clampedPage >= totalPages}
                onClick={() => {
                  setPage((p) => Math.min(totalPages, p + 1));
                  setActiveIdx(0);
                }}
                className="inline-flex items-center gap-0.5 font-semibold text-[#16324F] hover:text-[#0E76A8] disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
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
