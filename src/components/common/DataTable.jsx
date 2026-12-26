import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';

function DataTable({
  columns,
  data = [],
  searchPlaceholder = 'Search records...',
  searchableKeys = [],
  filterKey,
  filterLabel = 'All Statuses',
  pageSize = 5,
  emptyMessage = 'No matching records found.',
  headerAction,
}) {
  const [query, setQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const filterOptions = useMemo(() => {
    if (!filterKey) return [];
    const unique = Array.from(new Set(data.map((row) => row[filterKey]).filter(Boolean)));
    return unique;
  }, [data, filterKey]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.filter((row) => {
      if (filterKey && selectedFilter !== 'ALL' && row[filterKey] !== selectedFilter) {
        return false;
      }
      if (!q) return true;
      const keys = searchableKeys.length > 0 ? searchableKeys : Object.keys(row);
      return keys.some((k) => String(row[k] ?? '').toLowerCase().includes(q));
    });
  }, [data, query, selectedFilter, filterKey, searchableKeys]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const paginated = filtered.slice(startIndex, startIndex + pageSize);

  const handleSearchChange = (e) => {
    setQuery(e.target.value);
    setPage(1);
  };

  const handleFilterChange = (e) => {
    setSelectedFilter(e.target.value);
    setPage(1);
  };

  return (
    <div className="rounded-2xl border border-[#E5EAF0] bg-white shadow-card overflow-hidden">
      {(searchableKeys.length > 0 || filterKey || headerAction) && (
        <div className="flex flex-col gap-3 border-b border-[#E5EAF0] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={query}
                onChange={handleSearchChange}
                placeholder={searchPlaceholder}
                className="w-full rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] py-2 pl-9 pr-3 text-sm text-[#16324F] placeholder-[#64748B] focus:border-[#159BD7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
              />
            </div>
            {filterKey && filterOptions.length > 0 && (
              <select
                value={selectedFilter}
                onChange={handleFilterChange}
                className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-sm font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
              >
                <option value="ALL">{filterLabel}</option>
                {filterOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            )}
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-[#E5EAF0] text-left">
          <thead className="bg-[#F5F8FA]">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`px-4 py-3 text-xs font-semibold uppercase tracking-wider text-[#64748B] whitespace-nowrap ${
                    col.align === 'right' ? 'text-right' : ''
                  }`}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5EAF0] bg-white">
            {paginated.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-10 text-center text-sm text-[#64748B]">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginated.map((row, idx) => (
                <tr key={row.id || idx} className="transition-colors hover:bg-[#F5F8FA]/70">
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3.5 text-sm text-[#16324F] whitespace-nowrap ${
                        col.align === 'right' ? 'text-right' : ''
                      }`}
                    >
                      {col.render ? col.render(row) : row[col.key]}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > pageSize && (
        <div className="flex flex-col gap-2 border-t border-[#E5EAF0] bg-[#F5F8FA]/50 px-4 py-3 text-xs text-[#64748B] sm:flex-row sm:items-center sm:justify-between">
          <span>
            Showing <strong className="text-[#16324F]">{startIndex + 1}</strong> to{' '}
            <strong className="text-[#16324F]">{Math.min(startIndex + pageSize, filtered.length)}</strong> of{' '}
            <strong className="text-[#16324F]">{filtered.length}</strong> entries
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 font-semibold text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <span className="px-2 font-semibold text-[#16324F]">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 font-semibold text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7] disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default React.memo(DataTable);
