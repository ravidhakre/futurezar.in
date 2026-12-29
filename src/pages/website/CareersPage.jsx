import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Briefcase,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  Globe2,
  Loader2,
  MapPin,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { fetchPublicCareerJobs } from '../../services/careersService';
import { PUBLIC_CONTACT_EMAIL } from '../../config/publicSiteConfig';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const PAGE_SIZE = 10;

export default function CareersPage() {
  useDocumentTitle('Careers at FutureZar', {
    description:
      'Explore open internal operations, quality assurance, software engineering, and enterprise AI roles at FutureZar. Apply online with verified email OTP and secure resume upload.',
    canonicalPath: '/careers',
  });

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('All');
  const [location, setLocation] = useState('All');
  const [employmentType, setEmploymentType] = useState('All');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [jobs, setJobs] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 });
  const [facets, setFacets] = useState({ departments: [], locations: [], employmentTypes: [] });

  const loadJobs = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchPublicCareerJobs({
      search,
      department,
      location,
      employmentType,
      page,
      pageSize: PAGE_SIZE,
    });
    if (res.ok) {
      setJobs(Array.isArray(res.jobs) ? res.jobs : []);
      setPagination(res.pagination || { page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 });
      if (res.facets) setFacets(res.facets);
    } else {
      setJobs([]);
      setError(res.message || 'Unable to load open career positions right now.');
    }
    setLoading(false);
  }, [search, department, location, employmentType, page]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setDepartment('All');
    setLocation('All');
    setEmploymentType('All');
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(search) || department !== 'All' || location !== 'All' || employmentType !== 'All';

  return (
    <div>
      {/* Hero Banner */}
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              <Briefcase className="h-3.5 w-3.5" /> Careers at FutureZar
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Build the Operational Backbone for Real-World AI.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Join our internal operations, dataset quality assurance, vendor growth, and software engineering teams shaping high-trust physical AI data programs.
            </p>
            <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-[#159BD7]/20 bg-white px-5 py-4 text-sm text-[#16324F] sm:flex-row sm:items-center sm:justify-between">
              <span>
                Looking for flexible, project-based AI dataset contributor tasks instead of an internal staff position?
              </span>
              <Button to="/register?role=candidate" variant="soft" size="sm" className="shrink-0">
                Register as a Contributor
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Search, Filters & Open Positions */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:p-5">
            <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="relative md:col-span-5">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search by job title, department, or skill..."
                  aria-label="Search open positions"
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2.5 pl-10 pr-3.5 text-sm text-[#16324F] placeholder-[#64748B]/70 focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                />
              </div>

              <div className="md:col-span-2">
                <select
                  aria-label="Filter by department"
                  value={department}
                  onChange={(e) => {
                    setDepartment(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                >
                  <option value="All">All Departments</option>
                  {facets.departments.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <select
                  aria-label="Filter by location"
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                >
                  <option value="All">All Locations</option>
                  {facets.locations.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <select
                  aria-label="Filter by employment type"
                  value={employmentType}
                  onChange={(e) => {
                    setEmploymentType(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                >
                  <option value="All">All Types</option>
                  {facets.employmentTypes.map((et) => (
                    <option key={et} value={et}>
                      {et}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex gap-2 md:col-span-1">
                <Button type="submit" variant="primary" className="w-full">
                  Go
                </Button>
              </div>
            </form>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Filter className="h-3.5 w-3.5 text-[#159BD7]" />
                {loading
                  ? 'Loading published roles...'
                  : `Showing ${jobs.length} of ${pagination.total} published position${pagination.total === 1 ? '' : 's'}`}
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="font-semibold text-[#159BD7] hover:underline"
                >
                  Clear all filters
                </button>
              )}
            </div>
          </div>

          {/* Results */}
          <div className="mt-8">
            {loading ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] px-6 py-16 text-center">
                <Loader2 className="h-7 w-7 animate-spin text-[#159BD7]" />
                <p className="mt-3 text-sm font-medium text-[#64748B]">Fetching live career openings...</p>
              </div>
            ) : error ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6 text-center">
                <p className="text-sm font-semibold text-[#16324F]">{error}</p>
                <p className="mt-1.5 text-xs text-[#64748B]">
                  For general recruitment inquiries, you can also reach us at{' '}
                  <a href={`mailto:${PUBLIC_CONTACT_EMAIL}`} className="font-semibold text-[#159BD7] underline">
                    {PUBLIC_CONTACT_EMAIL}
                  </a>
                  .
                </p>
                <Button variant="outline" size="sm" className="mt-4" onClick={loadJobs}>
                  Retry
                </Button>
              </div>
            ) : jobs.length === 0 ? (
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] px-6 py-16 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h2 className="mt-4 font-display text-xl font-bold text-[#16324F]">
                  {hasActiveFilters ? 'No Matching Openings Found' : 'No Open Positions Right Now'}
                </h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-[#64748B]">
                  {hasActiveFilters
                    ? 'Try adjusting your search keywords or clearing department, location, and employment filters.'
                    : 'All internal openings published by the FutureZar team appear here automatically. Check back soon or reach out for future roles.'}
                </p>
                {hasActiveFilters && (
                  <Button variant="soft" size="sm" className="mt-5" onClick={resetFilters}>
                    Reset Filters
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {jobs.map((job) => (
                  <article
                    key={job.id}
                    className="flex flex-col justify-between gap-5 rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card transition-all hover:border-[#159BD7]/45 md:flex-row md:items-center"
                  >
                    <div className="min-w-0 max-w-2xl flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[#EAF7FF] px-3 py-0.5 text-xs font-semibold text-[#159BD7]">
                          {job.department}
                        </span>
                        <span className="rounded-full bg-[#F5F8FA] px-2.5 py-0.5 text-xs font-medium text-[#16324F]">
                          {job.workMode}
                        </span>
                        {!job.acceptingApplications && (
                          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                            Applications Closed
                          </span>
                        )}
                      </div>

                      <h2 className="mt-2.5 font-display text-xl font-bold text-[#16324F]">
                        <Link to={`/careers/${job.slug}`} className="hover:text-[#159BD7] transition-colors">
                          {job.title}
                        </Link>
                      </h2>

                      <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-[#64748B]">
                        {job.description}
                      </p>

                      <div className="mt-3.5 flex flex-wrap gap-x-4 gap-y-2 text-xs font-medium text-[#64748B]">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-[#159BD7]" /> {job.location}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-[#FF8A35]" /> {job.employmentType}
                          {job.experienceRequirement ? ` • ${job.experienceRequirement}` : ''}
                        </span>
                        {job.vacancies > 1 && (
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5 text-[#159BD7]" /> {job.vacancies} openings
                          </span>
                        )}
                        {job.deadline && (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="h-3.5 w-3.5 text-[#64748B]" /> Apply by {job.deadline}
                          </span>
                        )}
                        {job.salaryRange && (
                          <span className="inline-flex items-center gap-1 text-[#16324F]">
                            <Globe2 className="h-3.5 w-3.5 text-emerald-600" /> {job.salaryRange}
                          </span>
                        )}
                      </div>

                      {Array.isArray(job.skills) && job.skills.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {job.skills.slice(0, 6).map((sk) => (
                            <span
                              key={sk}
                              className="rounded-lg border border-[#E5EAF0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#475569]"
                            >
                              {sk}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        to={`/careers/${job.slug}`}
                        variant={job.acceptingApplications ? 'cta' : 'outline'}
                      >
                        {job.acceptingApplications ? 'View & Apply' : 'View Details'}{' '}
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {/* Pagination */}
            {!loading && pagination.totalPages > 1 && (
              <div className="mt-8 flex items-center justify-between border-t border-[#E5EAF0] pt-5">
                <p className="text-xs font-medium text-[#64748B]">
                  Page {pagination.page} of {pagination.totalPages}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pagination.page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" /> Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  >
                    Next <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
