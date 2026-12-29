import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSearch,
  FileText,
  Globe2,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormCheckbox, FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  CONSULTATION_PURPOSE_OPTIONS,
  INQUIRY_TYPES,
  cancelClientMeeting,
  fetchClientDatasetDetail,
  fetchClientInquiries,
  fetchClientMarketplaceDatasets,
  fetchClientMarketplaceSamples,
  fetchClientMeetingConfig,
  fetchClientMeetings,
  fetchClientQuotationDetail,
  fetchClientQuotations,
  getClientSamplePreviewUrl,
  openPrintableQuotationPdf,
  respondToClientQuotation,
  submitClientInquiry,
} from '../../services/marketplaceService';
import { PUBLIC_CONTACT_EMAIL } from '../../config/publicSiteConfig';

function moneyLabel(currency, amount) {
  return `${String(currency || 'USD').toUpperCase()} ${Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatInTimezone(utcIso, tz) {
  if (!utcIso) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    }).format(new Date(utcIso));
  } catch {
    return new Date(utcIso).toLocaleString();
  }
}

// ============================================================================
// 1. CLIENT DATASET MARKETPLACE
// ============================================================================
export function ClientMarketplaceSection({ onRequestQuote, onViewSamples }) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [industry, setIndustry] = useState('All');
  const [dataType, setDataType] = useState('All');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [datasets, setDatasets] = useState([]);
  const [facets, setFacets] = useState({ categories: [], industries: [], dataTypes: [] });
  const [pagination, setPagination] = useState({ page: 1, pageSize: 12, total: 0, totalPages: 1 });

  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState(null);

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchClientMarketplaceDatasets({ search, category, industry, dataType, page, pageSize: 12 });
    if (res.ok) {
      setDatasets(Array.isArray(res.datasets) ? res.datasets : []);
      if (res.facets) setFacets(res.facets);
      if (res.pagination) setPagination(res.pagination);
    } else {
      setDatasets([]);
      setError(res.message || 'Unable to load published datasets right now.');
    }
    setLoading(false);
  }, [search, category, industry, dataType, page]);

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  const openDatasetDetail = async (slug) => {
    setDetailLoading(true);
    setDetailData({ loading: true });
    const res = await fetchClientDatasetDetail(slug);
    setDetailLoading(false);
    if (res.ok && res.dataset) {
      setDetailData({ dataset: res.dataset, samples: res.samples || [] });
    } else {
      setDetailData(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Dataset Marketplace</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Explore approved real-world AI dataset listings, inspect authorized samples, and request tailored quotations.
          </p>
        </div>
        <Button size="sm" variant="cta" onClick={() => onRequestQuote?.({ inquiryType: 'Custom Dataset' })}>
          Request Custom Dataset
        </Button>
      </div>

      {/* Filters */}
      <Card>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setSearch(searchInput.trim());
          }}
          className="grid grid-cols-1 gap-2.5 md:grid-cols-12"
        >
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search datasets, use cases, languages..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-9 pr-3 text-xs text-[#16324F]"
            />
          </div>
          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] md:col-span-3"
          >
            <option value="All">All Categories</option>
            {facets.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={industry}
            onChange={(e) => {
              setIndustry(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] md:col-span-2"
          >
            <option value="All">All Industries</option>
            {facets.industries.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
          <select
            value={dataType}
            onChange={(e) => {
              setDataType(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] md:col-span-2"
          >
            <option value="All">All Data Types</option>
            {facets.dataTypes.map((dt) => (
              <option key={dt} value={dt}>
                {dt}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="primary" className="md:col-span-1">
            Go
          </Button>
        </form>
      </Card>

      {/* Listings */}
      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-[#E5EAF0] bg-white py-14 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading published dataset listings...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-xs text-amber-900">
          <p className="font-semibold">{error}</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={loadDatasets}>
            Retry
          </Button>
        </div>
      ) : datasets.length === 0 ? (
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-12 text-center">
          <Database className="mx-auto h-8 w-8 text-[#159BD7]" />
          <h3 className="mt-3 font-display text-base font-bold text-[#16324F]">No Published Dataset Listings Yet</h3>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-[#64748B]">
            Approved marketplace catalogs appear here as soon as FutureZar publishes them. You can submit a custom dataset or pilot collection inquiry anytime.
          </p>
          <Button size="sm" variant="cta" className="mt-4" onClick={() => onRequestQuote?.({ inquiryType: 'Custom Dataset' })}>
            Submit Custom Inquiry
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {datasets.map((ds) => (
            <div
              key={ds.id}
              className="flex flex-col justify-between rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-card transition hover:border-[#159BD7]/45"
            >
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="sky">{ds.categoryName}</Badge>
                  {ds.subcategory && <Badge variant="neutral">{ds.subcategory}</Badge>}
                  {ds.sampleAvailable && <Badge variant="success">Sample Available</Badge>}
                </div>
                <h3 className="mt-2.5 font-display text-base font-bold text-[#16324F]">{ds.title}</h3>
                <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[#64748B]">{ds.shortDescription}</p>
                <div className="mt-3 space-y-1 text-[11px] text-[#475569]">
                  <div>
                    <strong>Type:</strong> {ds.dataType} {ds.datasetFormat ? `• ${ds.datasetFormat}` : ''}
                  </div>
                  {ds.geographicCoverage && (
                    <div>
                      <strong>Coverage:</strong> {ds.geographicCoverage}
                    </div>
                  )}
                  <div>
                    <strong>Pricing:</strong>{' '}
                    {ds.pricingMode === 'indicative' && ds.indicativePriceLabel
                      ? ds.indicativePriceLabel
                      : 'Price on Request (Custom Quotation)'}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-[#F1F5F9] pt-3.5">
                <Button size="sm" variant="outline" onClick={() => openDatasetDetail(ds.slug)}>
                  <Eye className="h-3.5 w-3.5" /> Details
                </Button>
                {ds.sampleAvailable && (
                  <Button size="sm" variant="soft" onClick={() => onViewSamples?.(ds.id)}>
                    <FileSearch className="h-3.5 w-3.5" /> View Sample
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="cta"
                  onClick={() =>
                    onRequestQuote?.({
                      inquiryType: 'Specific Dataset',
                      datasetId: ds.id,
                      datasetTitle: ds.title,
                      categoryName: ds.categoryName,
                    })
                  }
                >
                  Request Quote
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs">
          <span className="text-[#64748B]">
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} listings)
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={pagination.page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Dataset Detail Modal */}
      <Modal
        isOpen={Boolean(detailData)}
        onClose={() => setDetailData(null)}
        title={detailData?.dataset?.title || 'Dataset Details'}
        subtitle={detailData?.dataset ? `${detailData.dataset.categoryName} • ${detailData.dataset.dataType}` : ''}
        size="lg"
      >
        {detailLoading || detailData?.loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-[#159BD7]" />
          </div>
        ) : detailData?.dataset ? (
          <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-1 text-xs">
            <p className="whitespace-pre-line leading-relaxed text-[#334155]">
              {detailData.dataset.detailedDescription}
            </p>
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:grid-cols-2">
              <div><span className="text-[#64748B]">Industry</span><strong className="block text-[#16324F]">{detailData.dataset.industry || '—'}</strong></div>
              <div><span className="text-[#64748B]">Format</span><strong className="block text-[#16324F]">{detailData.dataset.datasetFormat || '—'}</strong></div>
              <div><span className="text-[#64748B]">Languages</span><strong className="block text-[#16324F]">{(detailData.dataset.languages || []).join(', ') || '—'}</strong></div>
              <div><span className="text-[#64748B]">Geography</span><strong className="block text-[#16324F]">{detailData.dataset.geographicCoverage || '—'}</strong></div>
              <div><span className="text-[#64748B]">Sample Size</span><strong className="block text-[#16324F]">{detailData.dataset.availableSampleSize || 'Upon inquiry'}</strong></div>
              <div><span className="text-[#64748B]">Customization</span><strong className="block text-[#16324F]">{detailData.dataset.customizationAvailable ? 'Available' : 'Standard Schema'}</strong></div>
            </div>
            {detailData.dataset.qualityInfo && (
              <div className="rounded-xl border border-[#E5EAF0] bg-white p-3.5">
                <strong className="text-[#16324F]">Quality &amp; Validation Info</strong>
                <p className="mt-1 text-[#475569]">{detailData.dataset.qualityInfo}</p>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {detailData.dataset.sampleAvailable && (
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    const id = detailData.dataset.id;
                    setDetailData(null);
                    onViewSamples?.(id);
                  }}
                >
                  Open Sample Library
                </Button>
              )}
              <Button
                size="sm"
                variant="cta"
                onClick={() => {
                  const ds = detailData.dataset;
                  setDetailData(null);
                  onRequestQuote?.({
                    inquiryType: 'Specific Dataset',
                    datasetId: ds.id,
                    datasetTitle: ds.title,
                    categoryName: ds.categoryName,
                  });
                }}
              >
                Request a Quote
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

// ============================================================================
// 2. CLIENT SAMPLE LIBRARY (AUTHORIZED SHORT-LIVED PRIVATE B2 PREVIEWS)
// ============================================================================
export function ClientSampleLibrarySection({ initialDatasetId = '', onRequestQuote }) {
  const [samples, setSamples] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [datasetFilter, setDatasetFilter] = useState(initialDatasetId);
  const [previewModal, setPreviewModal] = useState(null);
  const [previewLoadingId, setPreviewLoadingId] = useState('');

  const loadSamples = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchClientMarketplaceSamples({ datasetId: datasetFilter, page: 1, pageSize: 24 });
    if (res.ok) {
      setSamples(Array.isArray(res.samples) ? res.samples : []);
    } else {
      setSamples([]);
      setError(res.message || 'Unable to load sample library right now.');
    }
    setLoading(false);
  }, [datasetFilter]);

  useEffect(() => {
    setDatasetFilter(initialDatasetId);
  }, [initialDatasetId]);

  useEffect(() => {
    loadSamples();
  }, [loadSamples]);

  const handlePreviewSample = async (sample) => {
    setPreviewLoadingId(sample.id);
    const res = await getClientSamplePreviewUrl(sample.id);
    setPreviewLoadingId('');
    if (res.ok && res.url) {
      setPreviewModal({ sample, url: res.url, mediaType: res.mediaType, expiresInSeconds: res.expiresInSeconds });
    } else {
      setError(res.message || 'Unable to authorize sample preview.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Approved Sample Library</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Authorized preview clips and sample schemas served via short-lived (≤180s) private Backblaze B2 links. Full production datasets are never exposed here.
          </p>
        </div>
        {datasetFilter && (
          <Button size="sm" variant="outline" onClick={() => setDatasetFilter('')}>
            Show All Samples
          </Button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-[#E5EAF0] bg-white py-12 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading sample library...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">{error}</div>
      ) : samples.length === 0 ? (
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-10 text-center">
          <Lock className="mx-auto h-7 w-7 text-[#159BD7]" />
          <h3 className="mt-3 font-display text-base font-bold text-[#16324F]">Sample Preview Requires Inquiry</h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#64748B]">
            No published sample previews match this filter yet. Submit an inquiry to request curated evaluation clips for your target domain.
          </p>
          <Button size="sm" variant="cta" className="mt-4" onClick={() => onRequestQuote?.({ inquiryType: 'Specific Dataset' })}>
            Request Sample Access
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {samples.map((s) => (
            <Card key={s.id} className="flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="sky">{s.categoryName || 'Dataset Sample'}</Badge>
                  <Badge variant={s.previewAvailable ? 'success' : 'neutral'}>
                    {s.previewAvailable ? 'Preview Available' : 'Inquiry Required'}
                  </Badge>
                </div>
                <h3 className="mt-2.5 font-display text-sm font-bold text-[#16324F]">{s.title}</h3>
                {s.datasetTitle && <div className="text-[11px] font-medium text-[#159BD7]">{s.datasetTitle}</div>}
                <p className="mt-1.5 text-xs text-[#64748B]">{s.description || 'Approved evaluation sample.'}</p>
                <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-[#475569]">
                  {s.extension && <span className="uppercase">{s.extension}</span>}
                  {s.durationLabel && <span>• {s.durationLabel}</span>}
                  {s.resolutionLabel && <span>• {s.resolutionLabel}</span>}
                </div>
              </div>
              <div className="mt-4 pt-3 border-t border-[#F1F5F9]">
                {s.previewAvailable ? (
                  <Button
                    size="sm"
                    variant="primary"
                    className="w-full"
                    disabled={previewLoadingId === s.id}
                    onClick={() => handlePreviewSample(s)}
                  >
                    {previewLoadingId === s.id ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Authorizing Preview...
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" /> Open Authorized Preview
                      </>
                    )}
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" className="w-full" onClick={() => onRequestQuote?.({ datasetId: s.datasetId, datasetTitle: s.datasetTitle })}>
                    Request Sample via Inquiry
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        isOpen={Boolean(previewModal)}
        onClose={() => setPreviewModal(null)}
        title={previewModal?.sample?.title || 'Sample Preview'}
        subtitle={previewModal ? `Short-lived private preview link (expires in ${previewModal.expiresInSeconds}s)` : ''}
        size="lg"
      >
        {previewModal && (
          <div className="space-y-3">
            {String(previewModal.mediaType || '').startsWith('video/') ? (
              <video
                src={previewModal.url}
                controls
                controlsList="nodownload"
                className="max-h-[60vh] w-full rounded-xl bg-black"
              />
            ) : String(previewModal.mediaType || '').startsWith('image/') ? (
              <img src={previewModal.url} alt={previewModal.sample.title} className="max-h-[60vh] w-full rounded-xl object-contain" />
            ) : (
              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-6 text-center text-xs">
                <FileText className="mx-auto h-7 w-7 text-[#159BD7]" />
                <p className="mt-2 text-[#475569]">Authorized sample file ready for inspection.</p>
                <a
                  href={previewModal.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#159BD7] px-4 py-2 font-semibold text-white"
                >
                  Open Sample <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// 3. CLIENT INQUIRIES WORKFLOW
// ============================================================================
export function ClientInquiriesSection({ prefill = null, onClearPrefill, onBookConsultation }) {
  const [inquiries, setInquiries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(Boolean(prefill));
  const [submitting, setSubmitting] = useState(false);
  const [submitMsg, setSubmitMsg] = useState('');

  const [form, setForm] = useState({
    inquiryType: prefill?.inquiryType || 'Specific Dataset',
    datasetId: prefill?.datasetId || '',
    datasetTitle: prefill?.datasetTitle || '',
    categoryName: prefill?.categoryName || '',
    expectedDataVolume: prefill?.expectedDataVolume || '',
    recordingHoursOrQuantity: prefill?.recordingHoursOrQuantity || '',
    geographicRequirements: '',
    languageRequirements: '',
    intendedUse: '',
    customizationRequirements: '',
    requestedTimeline: '',
    additionalDetails: '',
  });
  const idempotencyRef = useRef(`inq_${Date.now().toString(36)}`);

  useEffect(() => {
    if (prefill) {
      setShowForm(true);
      setForm((prev) => ({
        ...prev,
        inquiryType: prefill.inquiryType || prev.inquiryType,
        datasetId: prefill.datasetId || '',
        datasetTitle: prefill.datasetTitle || '',
        categoryName: prefill.categoryName || prev.categoryName,
        recordingHoursOrQuantity: prefill.recordingHoursOrQuantity || prev.recordingHoursOrQuantity,
      }));
      idempotencyRef.current = `inq_${Date.now().toString(36)}`;
    }
  }, [prefill]);

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchClientInquiries({ page: 1, pageSize: 20 });
    if (res.ok) {
      setInquiries(Array.isArray(res.inquiries) ? res.inquiries : []);
    } else {
      setInquiries([]);
      setError(res.message || 'Unable to load inquiries right now.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadInquiries();
  }, [loadInquiries]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitMsg('');
    setError('');
    const res = await submitClientInquiry({
      ...form,
      idempotencyKey: idempotencyRef.current,
    });
    setSubmitting(false);
    if (res.ok) {
      setSubmitMsg(res.message || 'Inquiry submitted successfully.');
      setShowForm(false);
      onClearPrefill?.();
      idempotencyRef.current = `inq_${Date.now().toString(36)}`;
      loadInquiries();
    } else {
      setError(res.message || 'Could not submit inquiry.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#16324F]">My Dataset Inquiries</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Track dataset requirements, scoping status, and link directly to quotations or consultations.
          </p>
        </div>
        <Button
          size="sm"
          variant={showForm ? 'outline' : 'cta'}
          onClick={() => setShowForm((v) => !v)}
        >
          {showForm ? 'Close Form' : 'New Dataset Inquiry'}
        </Button>
      </div>

      {submitMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800">
          {submitMsg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {showForm && (
        <Card>
          <h3 className="font-display text-base font-bold text-[#16324F]">Submit Dataset / Program Inquiry</h3>
          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <FormSelect
                label="Inquiry Type"
                required
                value={form.inquiryType}
                onChange={(e) => setForm({ ...form, inquiryType: e.target.value })}
                options={INQUIRY_TYPES}
              />
              <FormInput
                label="Dataset / Category Reference"
                value={form.datasetTitle || form.categoryName}
                onChange={(e) => setForm({ ...form, categoryName: e.target.value, datasetTitle: e.target.value })}
                placeholder="e.g., Household Kitchen Activities / Manufacturing"
              />
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <FormInput
                label="Expected Volume / Hours"
                value={form.recordingHoursOrQuantity}
                onChange={(e) => setForm({ ...form, recordingHoursOrQuantity: e.target.value })}
                placeholder="e.g., 250 hours / 10,000 clips"
              />
              <FormInput
                label="Geographic Requirements"
                value={form.geographicRequirements}
                onChange={(e) => setForm({ ...form, geographicRequirements: e.target.value })}
                placeholder="e.g., Pan-India / North America"
              />
              <FormInput
                label="Language Requirements"
                value={form.languageRequirements}
                onChange={(e) => setForm({ ...form, languageRequirements: e.target.value })}
                placeholder="e.g., English, Hindi"
              />
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <FormInput
                label="Intended Use Case"
                required
                value={form.intendedUse}
                onChange={(e) => setForm({ ...form, intendedUse: e.target.value })}
                placeholder="e.g., Embodied manipulation model pre-training"
              />
              <FormInput
                label="Requested Timeline"
                value={form.requestedTimeline}
                onChange={(e) => setForm({ ...form, requestedTimeline: e.target.value })}
                placeholder="e.g., Q2 2026 / Within 6 weeks"
              />
            </div>
            <FormTextarea
              label="Customization & Additional Details"
              rows={3}
              value={form.additionalDetails}
              onChange={(e) => setForm({ ...form, additionalDetails: e.target.value })}
              placeholder="Camera framing, resolution, audio requirements, annotation format, or NDA notes..."
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={submitting}>
                <Send className="h-3.5 w-3.5" /> {submitting ? 'Submitting...' : 'Submit Inquiry'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <div className="flex justify-center rounded-2xl border border-[#E5EAF0] bg-white py-12 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading your inquiries...
        </div>
      ) : inquiries.length === 0 ? (
        <Card className="py-10 text-center">
          <p className="text-xs text-[#64748B]">You have not submitted any dataset inquiries yet.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {inquiries.map((inq) => (
            <Card key={inq.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#159BD7]">{inq.inquiryRef}</span>
                    <Badge variant="sky">{inq.inquiryType}</Badge>
                    <Badge autoStatus>{inq.status}</Badge>
                  </div>
                  <h3 className="mt-1.5 font-display text-sm font-bold text-[#16324F]">
                    {inq.datasetTitle || inq.categoryName}
                  </h3>
                  <p className="mt-1 text-xs text-[#64748B]">{inq.intendedUse || inq.additionalDetails}</p>
                </div>
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => onBookConsultation?.({ inquiryId: inq.id, purpose: 'dataset_requirements' })}
                >
                  <Calendar className="h-3.5 w-3.5" /> Schedule Consultation
                </Button>
              </div>
              {Array.isArray(inq.timeline) && inq.timeline.length > 0 && (
                <div className="mt-3 border-t border-[#F1F5F9] pt-2.5 text-[11px] text-[#64748B]">
                  Latest update: <strong className="text-[#16324F]">{inq.timeline[inq.timeline.length - 1].label}</strong> •{' '}
                  {new Date(inq.timeline[inq.timeline.length - 1].timestampIso).toLocaleString()}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. CLIENT QUOTATIONS VIEW (VERSIONED SNAPSHOTS & SERVER-RECORDED ACCEPTANCE)
// ============================================================================
export function ClientQuotationsSection({ onBookConsultation }) {
  const [quotations, setQuotations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [actionMode, setActionMode] = useState(''); // accept | reject | clarification
  const [confirmed, setConfirmed] = useState(false);
  const [comment, setComment] = useState('');
  const [responding, setResponding] = useState(false);
  const [feedback, setFeedback] = useState('');

  const loadQuotations = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchClientQuotations({ page: 1, pageSize: 20 });
    if (res.ok) {
      setQuotations(Array.isArray(res.quotations) ? res.quotations : []);
    } else {
      setQuotations([]);
      setError(res.message || 'Unable to load quotations right now.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadQuotations();
  }, [loadQuotations]);

  const openDetail = async (qId) => {
    setFeedback('');
    setActionMode('');
    setConfirmed(false);
    setComment('');
    const res = await fetchClientQuotationDetail(qId);
    if (res.ok && res.quotation) {
      setDetail({ quotation: res.quotation, versions: res.versions || [] });
    } else {
      setError(res.message || 'Unable to load quotation detail.');
    }
  };

  const handleRespond = async () => {
    if (!detail?.quotation || !actionMode) return;
    setResponding(true);
    setFeedback('');
    const res = await respondToClientQuotation(detail.quotation.id, {
      action: actionMode,
      confirmed,
      comment: comment.trim(),
      versionNumber: detail.quotation.versionNumber,
    });
    setResponding(false);
    if (res.ok && res.quotation) {
      setDetail((prev) => ({ ...prev, quotation: res.quotation }));
      setActionMode('');
      setConfirmed(false);
      setComment('');
      setFeedback(res.message || 'Response recorded.');
      loadQuotations();
    } else {
      setFeedback(res.message || 'Could not record response.');
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-bold text-[#16324F]">Quotations</h2>
        <p className="mt-0.5 text-xs text-[#64748B]">
          Review published commercial quotations, version snapshots, and record formal acceptance or clarification requests. Accepting a quotation records scope agreement only—payment &amp; dataset provisioning occur in the next stage.
        </p>
      </div>

      {error && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">{error}</div>}

      {loading ? (
        <div className="flex justify-center rounded-2xl border border-[#E5EAF0] bg-white py-12 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading quotations...
        </div>
      ) : quotations.length === 0 ? (
        <Card className="py-10 text-center">
          <FileCheck2 className="mx-auto h-7 w-7 text-[#159BD7]" />
          <p className="mt-2 text-xs text-[#64748B]">No quotations have been published for your organization yet.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {quotations.map((q) => (
            <Card key={q.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#159BD7]">
                      {q.quotationRef} (v{q.versionNumber})
                    </span>
                    <Badge autoStatus>{q.status}</Badge>
                    <span className="text-[11px] text-[#64748B]">Valid until {q.validUntil}</span>
                  </div>
                  <h3 className="mt-1 font-display text-sm font-bold text-[#16324F]">{q.title}</h3>
                  <div className="mt-1 text-xs font-bold text-[#16324F]">
                    Total: {moneyLabel(q.currency, q.grandTotal)}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => openPrintableQuotationPdf(q)}>
                    <Printer className="h-3.5 w-3.5" /> PDF / Print
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => openDetail(q.id)}>
                    <Eye className="h-3.5 w-3.5" /> Review &amp; Respond
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Quotation Detail & Explicit Acceptance Modal */}
      <Modal
        isOpen={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.quotation.quotationRef} (v${detail.quotation.versionNumber}) — ${detail.quotation.title}` : ''}
        subtitle={detail ? `Status: ${detail.quotation.status} • Valid Until: ${detail.quotation.validUntil}` : ''}
        size="lg"
      >
        {detail && (
          <div className="max-h-[76vh] space-y-4 overflow-y-auto pr-1 text-xs">
            <div className="overflow-x-auto rounded-xl border border-[#E5EAF0]">
              <table className="w-full text-left">
                <thead className="bg-[#F8FAFC] text-[11px] text-[#64748B]">
                  <tr>
                    <th className="p-2.5">Description</th>
                    <th className="p-2.5">Qty</th>
                    <th className="p-2.5 text-right">Unit Price</th>
                    <th className="p-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {(detail.quotation.lineItems || []).map((li) => (
                    <tr key={li.id}>
                      <td className="p-2.5 font-medium text-[#16324F]">{li.description}</td>
                      <td className="p-2.5">
                        {li.quantity} {li.unit}
                      </td>
                      <td className="p-2.5 text-right">{moneyLabel(detail.quotation.currency, li.unitPrice)}</td>
                      <td className="p-2.5 text-right font-bold">{moneyLabel(detail.quotation.currency, li.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ml-auto max-w-xs space-y-1 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
              <div className="flex justify-between"><span>Subtotal</span><strong>{moneyLabel(detail.quotation.currency, detail.quotation.subtotal)}</strong></div>
              {detail.quotation.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700"><span>Discount</span><strong>-{moneyLabel(detail.quotation.currency, detail.quotation.discountAmount)}</strong></div>
              )}
              {detail.quotation.taxAmount > 0 && (
                <div className="flex justify-between"><span>{detail.quotation.taxLabel} ({detail.quotation.taxRatePercent}%)</span><strong>{moneyLabel(detail.quotation.currency, detail.quotation.taxAmount)}</strong></div>
              )}
              <div className="flex justify-between border-t border-[#DCE5EE] pt-1.5 text-sm font-bold text-[#16324F]">
                <span>Grand Total</span>
                <span>{moneyLabel(detail.quotation.currency, detail.quotation.grandTotal)}</span>
              </div>
            </div>

            {detail.quotation.scopeAndAssumptions && (
              <div className="rounded-xl border border-[#E5EAF0] p-3">
                <strong className="text-[#16324F]">Scope &amp; Assumptions</strong>
                <p className="mt-1 whitespace-pre-line text-[#475569]">{detail.quotation.scopeAndAssumptions}</p>
              </div>
            )}
            {detail.quotation.exclusions && (
              <div className="rounded-xl border border-[#E5EAF0] p-3">
                <strong className="text-[#16324F]">Exclusions</strong>
                <p className="mt-1 whitespace-pre-line text-[#475569]">{detail.quotation.exclusions}</p>
              </div>
            )}
            {detail.quotation.paymentTermsInfo && (
              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                <strong className="text-[#16324F]">Payment Terms (Informational Only)</strong>
                <p className="mt-1 whitespace-pre-line text-[#475569]">{detail.quotation.paymentTermsInfo}</p>
              </div>
            )}

            {feedback && (
              <div className="rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] p-3 font-semibold text-[#16324F]">
                {feedback}
              </div>
            )}

            {['Sent', 'Clarification Requested'].includes(detail.quotation.status) && !detail.quotation.isExpired && (
              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant={actionMode === 'accept' ? 'primary' : 'outline'} onClick={() => { setActionMode('accept'); setConfirmed(false); }}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Accept Quotation
                  </Button>
                  <Button size="sm" variant={actionMode === 'clarification' ? 'primary' : 'outline'} onClick={() => setActionMode('clarification')}>
                    <MessageSquare className="h-3.5 w-3.5" /> Request Clarification
                  </Button>
                  <Button size="sm" variant={actionMode === 'reject' ? 'primary' : 'outline'} onClick={() => { setActionMode('reject'); setConfirmed(false); }}>
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </Button>
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={() => {
                      const q = detail.quotation;
                      setDetail(null);
                      onBookConsultation?.({ quotationId: q.id, inquiryId: q.inquiryId, purpose: 'quotation_clarification' });
                    }}
                  >
                    <Calendar className="h-3.5 w-3.5" /> Discuss via Meeting
                  </Button>
                </div>

                {actionMode && (
                  <div className="space-y-2.5 border-t border-[#E5EAF0] pt-3">
                    <FormTextarea
                      label={actionMode === 'clarification' ? 'Clarification Question (Required)' : 'Optional Note'}
                      rows={2}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                    {(actionMode === 'accept' || actionMode === 'reject') && (
                      <FormCheckbox
                        id="confirm-quote-decision"
                        label={
                          actionMode === 'accept'
                            ? `I confirm acceptance of Quotation ${detail.quotation.quotationRef} v${detail.quotation.versionNumber} (${moneyLabel(detail.quotation.currency, detail.quotation.grandTotal)}). I understand this records commercial scope acceptance only and does not charge payment automatically.`
                            : `I confirm rejection of Quotation ${detail.quotation.quotationRef} v${detail.quotation.versionNumber}.`
                        }
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                    )}
                    <div className="flex justify-end">
                      <Button size="sm" variant="cta" disabled={responding} onClick={handleRespond}>
                        {responding ? 'Recording...' : 'Confirm Decision'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {detail.versions?.length > 0 && (
              <div className="rounded-xl border border-[#E5EAF0] p-3">
                <strong className="text-[#16324F]">Immutable Sent Version Snapshots ({detail.versions.length})</strong>
                <div className="mt-2 space-y-1">
                  {detail.versions.map((v) => (
                    <div key={v.id} className="flex justify-between text-[11px] text-[#475569]">
                      <span>Version v{v.versionNumber} — {moneyLabel(v.currency, v.grandTotal)}</span>
                      <span>Sent {new Date(v.sentAtIso).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

// ============================================================================
// 5. CLIENT MEETINGS & LAZY-LOADED CALENDLY INTEGRATION
// ============================================================================
export function ClientMeetingsSection({ initialContext = null }) {
  const [purpose, setPurpose] = useState(initialContext?.purpose || 'general_consultation');
  const [config, setConfig] = useState(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [meetings, setMeetings] = useState([]);
  const [meetingsLoading, setMeetingsLoading] = useState(true);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const widgetRef = useRef(null);

  const clientTz =
    (typeof Intl !== 'undefined' && Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    const res = await fetchClientMeetingConfig({
      purpose,
      inquiryId: initialContext?.inquiryId || '',
      quotationId: initialContext?.quotationId || '',
    });
    setConfig(res);
    setConfigLoading(false);
  }, [purpose, initialContext?.inquiryId, initialContext?.quotationId]);

  const loadMeetings = useCallback(async () => {
    setMeetingsLoading(true);
    const res = await fetchClientMeetings({ page: 1, pageSize: 20 });
    setMeetings(res.ok && Array.isArray(res.meetings) ? res.meetings : []);
    setMeetingsLoading(false);
  }, []);

  useEffect(() => {
    loadConfig();
    loadMeetings();
  }, [loadConfig, loadMeetings]);

  // Lazy-load Calendly external widget script ONLY when client opens booking embed AND schedulingUrl is configured
  useEffect(() => {
    if (!embedOpen || !config?.configured || !config?.schedulingUrl || !widgetRef.current) return undefined;

    const mountWidget = () => {
      if (!widgetRef.current || !window.Calendly) return;
      widgetRef.current.innerHTML = '';
      window.Calendly.initInlineWidget({
        url: config.schedulingUrl,
        parentElement: widgetRef.current,
        prefill: {
          name: config.prefill?.name || '',
          email: config.prefill?.email || '',
        },
        utm: {
          utmSource: 'futurezar_client_portal',
          utmCampaign: config.inquiryRef || purpose,
          ...(config.trackingToken ? { utmContent: config.trackingToken } : {}),
        },
      });
    };

    const existingScript = document.getElementById('fz-calendly-widget-script');
    if (window.Calendly) {
      mountWidget();
    } else if (!existingScript) {
      const s = document.createElement('script');
      s.id = 'fz-calendly-widget-script';
      s.src = 'https://assets.calendly.com/assets/external/widget.js';
      s.async = true;
      s.onload = mountWidget;
      document.body.appendChild(s);
    } else {
      existingScript.addEventListener('load', mountWidget);
    }

    const onCalendlyMsg = (e) => {
      if (e.origin === 'https://calendly.com' && e.data?.event === 'calendly.event_scheduled') {
        setStatusNote('Booking detected! Syncing your verified Calendly confirmation...');
        setTimeout(() => loadMeetings(), 2500);
      }
    };
    window.addEventListener('message', onCalendlyMsg);
    return () => window.removeEventListener('message', onCalendlyMsg);
  }, [embedOpen, config, purpose, loadMeetings]);

  const handleCancel = async (meeting) => {
    const res = await cancelClientMeeting(meeting.id, 'Cancelled by client via FutureZar Portal');
    if (res.ok) {
      setStatusNote('Meeting cancelled.');
      loadMeetings();
    } else if (res.cancelUrl) {
      window.open(res.cancelUrl, '_blank', 'noopener,noreferrer');
    } else {
      setStatusNote(res.message || 'Use your Calendly confirmation email to cancel.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Consultations &amp; Meetings</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Book live consultations with FutureZar via Calendly. Detected timezone: <strong>{clientTz}</strong>.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={loadMeetings}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* Booking Card */}
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-7">
            <FormSelect
              label="Consultation Topic"
              value={purpose}
              onChange={(e) => {
                setPurpose(e.target.value);
                setEmbedOpen(false);
              }}
              options={CONSULTATION_PURPOSE_OPTIONS}
            />
          </div>
          <div className="sm:col-span-5">
            {configLoading ? (
              <Button size="sm" variant="outline" disabled className="w-full">
                Checking scheduling availability...
              </Button>
            ) : config?.configured ? (
              <Button size="sm" variant="cta" className="w-full" onClick={() => setEmbedOpen((v) => !v)}>
                <Calendar className="h-4 w-4" /> {embedOpen ? 'Hide Scheduler' : 'Open Calendly Scheduler'}
              </Button>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
                Calendly scheduling URL is pending activation. Email{' '}
                <a href={`mailto:${PUBLIC_CONTACT_EMAIL}`} className="font-bold underline">
                  {PUBLIC_CONTACT_EMAIL}
                </a>{' '}
                to schedule directly.
              </div>
            )}
          </div>
        </div>

        {statusNote && (
          <div className="mt-3 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] p-3 text-xs font-semibold text-[#16324F]">
            {statusNote}
          </div>
        )}

        {embedOpen && config?.configured && (
          <div className="mt-4 overflow-hidden rounded-xl border border-[#E5EAF0]">
            <div ref={widgetRef} style={{ minWidth: '280px', height: '650px' }} />
          </div>
        )}
      </Card>

      {/* Scheduled Meetings List */}
      <Card>
        <h3 className="font-display text-base font-bold text-[#16324F]">Your Scheduled Meetings</h3>
        {meetingsLoading ? (
          <div className="flex justify-center py-8 text-xs text-[#64748B]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading meetings...
          </div>
        ) : meetings.length === 0 ? (
          <p className="mt-3 text-xs text-[#64748B]">
            No meetings recorded yet. Bookings confirmed via Calendly appear here automatically once webhooks are active.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {meetings.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 text-xs">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[#16324F]">{m.eventTitle}</strong>
                    <Badge autoStatus>{m.status}</Badge>
                    {m.inquiryRef && <Badge variant="sky">{m.inquiryRef}</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-3 text-[#475569]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-[#159BD7]" /> {formatInTimezone(m.startTimeUtc, m.clientTimezone || clientTz)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Globe2 className="h-3.5 w-3.5 text-[#64748B]" /> {m.clientTimezone || 'UTC'}
                    </span>
                  </div>
                </div>
                {m.status === 'SCHEDULED' && (
                  <div className="flex flex-wrap gap-2">
                    {m.joinUrl && (
                      <a
                        href={m.joinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#159BD7] px-3 py-1.5 font-semibold text-white"
                      >
                        Join <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {m.rescheduleUrl && (
                      <a
                        href={m.rescheduleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] bg-white px-3 py-1.5 font-semibold text-[#16324F]"
                      >
                        Reschedule
                      </a>
                    )}
                    <Button size="sm" variant="outline" onClick={() => handleCancel(m)}>
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
