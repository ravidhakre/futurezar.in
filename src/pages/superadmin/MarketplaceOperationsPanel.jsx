import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Database,
  Edit3,
  FileCheck2,
  FileSearch,
  Globe,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Upload,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormCheckbox, FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { DATASET_CATEGORIES } from '../../services/datasetProjectsService';
import {
  INQUIRY_STATUSES,
  QUOTATION_STATUSES,
  createAdminCategory,
  createAdminDataset,
  createAdminQuotation,
  createAdminSample,
  fetchAdminCategories,
  fetchAdminDatasets,
  fetchAdminInquiries,
  fetchAdminMeetings,
  fetchAdminMeetingsHealth,
  fetchAdminQuotations,
  fetchAdminSamples,
  reviseAdminQuotation,
  saveAdminCalendlyNonSecretSettings,
  sendAdminQuotation,
  updateAdminDataset,
  updateAdminInquiry,
  updateAdminMeeting,
  updateAdminSample,
  uploadAdminSampleFileToPrivateB2,
  withdrawAdminQuotation,
} from '../../services/marketplaceService';

const EMPTY_DATASET = {
  title: '',
  slug: '',
  categoryId: '',
  categoryName: 'Household',
  subcategory: '',
  shortDescription: '',
  detailedDescription: '',
  intendedUseCasesText: '',
  industry: '',
  dataType: 'POV Video + Audio',
  languagesText: 'English, Hindi',
  geographicCoverage: '',
  availableSampleSize: '',
  datasetFormat: 'MP4 / JSON Metadata',
  qualityInfo: '',
  customizationAvailable: true,
  typicalEngagement: '',
  pricingMode: 'price_on_request',
  indicativePriceLabel: '',
  sampleAvailable: false,
  inquiryRequirements: '',
  status: 'Draft',
};

export default function MarketplaceOperationsPanel({ onNotify, initialSubTab = 'datasets' }) {
  const [subTab, setSubTab] = useState(initialSubTab || 'datasets'); // datasets | samples | inquiries | quotations | meetings
  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Categories & Datasets
  const [categories, setCategories] = useState([]);
  const [datasets, setDatasets] = useState([]);
  const [datasetCounts, setDatasetCounts] = useState({ total: 0, published: 0, draft: 0, archived: 0 });
  const [loading, setLoading] = useState(false);

  // Category modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', description: '', subcategoriesText: '', displayOrder: 10, status: 'Active' });

  // Dataset modal
  const [dsModalOpen, setDsModalOpen] = useState(false);
  const [editingDsId, setEditingDsId] = useState(null);
  const [dsForm, setDsForm] = useState(EMPTY_DATASET);

  // Samples
  const [samples, setSamples] = useState([]);
  const [sampleModalOpen, setSampleModalOpen] = useState(false);
  const [sampleForm, setSampleForm] = useState({
    datasetId: '',
    title: '',
    description: '',
    durationLabel: '',
    resolutionLabel: '',
    language: 'English',
    status: 'Published',
    storageObjectKey: '',
    extension: '',
    mediaType: '',
    fileSizeBytes: 0,
  });
  const [sampleUploading, setSampleUploading] = useState(false);

  // Inquiries
  const [inquiries, setInquiries] = useState([]);
  const [inqStatusFilter, setInqStatusFilter] = useState('All');
  const [selectedInq, setSelectedInq] = useState(null);
  const [inqNextStatus, setInqNextStatus] = useState('Under Review');
  const [inqInternalNote, setInqInternalNote] = useState('');
  const [inqPublicNote, setInqPublicNote] = useState('');

  // Quotations
  const [quotations, setQuotations] = useState([]);
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [revisingQuoteId, setRevisingQuoteId] = useState(null);
  const [quoteForm, setQuoteForm] = useState({
    inquiryId: '',
    title: '',
    currency: 'USD',
    validUntil: '',
    discountType: 'none',
    discountValue: 0,
    taxLabel: '',
    taxRatePercent: 0,
    estimatedDeliveryTimeline: '',
    milestonesText: '',
    scopeAndAssumptions: '',
    exclusions: '',
    paymentTermsInfo: '',
    revisionNote: '',
    lineItems: [{ description: '', quantity: 100, unit: 'Hours', unitPrice: 0 }],
  });

  // Meetings & Calendly
  const [meetings, setMeetings] = useState([]);
  const [calendlyHealth, setCalendlyHealth] = useState(null);
  const [calSettingsForm, setCalSettingsForm] = useState({
    enabled: false,
    schedulingUrl: '',
    salesEventTypeName: 'FutureZar AI Dataset Consultation',
    durationMinutes: 30,
    useBrandedReminders: false,
  });

  const loadDatasetsAndCategories = useCallback(async () => {
    setLoading(true);
    const [catRes, dsRes] = await Promise.all([fetchAdminCategories(), fetchAdminDatasets({ page: 1, pageSize: 50 })]);
    if (catRes.ok) setCategories(catRes.categories || []);
    if (dsRes.ok) {
      setDatasets(dsRes.datasets || []);
      if (dsRes.counts) setDatasetCounts(dsRes.counts);
    }
    setLoading(false);
  }, []);

  const loadSamples = useCallback(async () => {
    setLoading(true);
    const res = await fetchAdminSamples();
    if (res.ok) setSamples(res.samples || []);
    setLoading(false);
  }, []);

  const loadInquiries = useCallback(async () => {
    setLoading(true);
    const res = await fetchAdminInquiries({ status: inqStatusFilter, page: 1, pageSize: 50 });
    if (res.ok) setInquiries(res.inquiries || []);
    setLoading(false);
  }, [inqStatusFilter]);

  const loadQuotations = useCallback(async () => {
    setLoading(true);
    const res = await fetchAdminQuotations({ page: 1, pageSize: 50 });
    if (res.ok) setQuotations(res.quotations || []);
    setLoading(false);
  }, []);

  const loadMeetingsAndHealth = useCallback(async () => {
    setLoading(true);
    const [mRes, hRes] = await Promise.all([fetchAdminMeetings({ page: 1, pageSize: 50 }), fetchAdminMeetingsHealth()]);
    if (mRes.ok) setMeetings(mRes.meetings || []);
    if (hRes.ok) {
      setCalendlyHealth(hRes);
      if (hRes.settings) {
        setCalSettingsForm({
          enabled: Boolean(hRes.settings.enabled),
          schedulingUrl: hRes.settings.schedulingUrl || '',
          salesEventTypeName: hRes.settings.salesEventTypeName || 'FutureZar AI Dataset Consultation',
          durationMinutes: Number(hRes.settings.durationMinutes || 30),
          useBrandedReminders: Boolean(hRes.settings.useBrandedReminders),
        });
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (subTab === 'datasets') loadDatasetsAndCategories();
    if (subTab === 'samples') {
      loadDatasetsAndCategories();
      loadSamples();
    }
    if (subTab === 'inquiries') loadInquiries();
    if (subTab === 'quotations') loadQuotations();
    if (subTab === 'meetings') loadMeetingsAndHealth();
  }, [subTab, loadDatasetsAndCategories, loadSamples, loadInquiries, loadQuotations, loadMeetingsAndHealth]);

  const handleCreateCategory = async (e) => {
    e.preventDefault();
    const res = await createAdminCategory({
      name: catForm.name.trim(),
      description: catForm.description.trim(),
      subcategories: catForm.subcategoriesText.split(',').map((s) => s.trim()).filter(Boolean),
      displayOrder: Number(catForm.displayOrder || 10),
      status: catForm.status,
    });
    if (res.ok) {
      setCatModalOpen(false);
      onNotify?.('Marketplace category created.');
      loadDatasetsAndCategories();
    } else {
      onNotify?.(res.message || 'Category creation failed.');
    }
  };

  const handleSaveDataset = async (e) => {
    e.preventDefault();
    const isPreset = String(dsForm.categoryId || '').startsWith('preset:');
    const presetName = isPreset ? String(dsForm.categoryId).slice('preset:'.length) : '';
    const cat = !isPreset ? categories.find((c) => c.id === dsForm.categoryId) : null;
    const payload = {
      ...dsForm,
      categoryId: cat ? cat.id : '',
      categoryName: cat?.name || presetName || dsForm.categoryName || DATASET_CATEGORIES[0],
      intendedUseCases: dsForm.intendedUseCasesText.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean),
      languages: dsForm.languagesText.split(',').map((s) => s.trim()).filter(Boolean),
    };
    const res = editingDsId ? await updateAdminDataset(editingDsId, payload) : await createAdminDataset(payload);
    if (res.ok) {
      setDsModalOpen(false);
      onNotify?.(editingDsId ? 'Dataset listing updated.' : 'Dataset listing created.');
      loadDatasetsAndCategories();
    } else {
      onNotify?.(res.message || 'Dataset save failed.');
    }
  };

  const handleSampleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !sampleForm.datasetId) {
      onNotify?.('Select a target dataset before uploading a sample file.');
      return;
    }
    setSampleUploading(true);
    const up = await uploadAdminSampleFileToPrivateB2({ datasetId: sampleForm.datasetId, file });
    setSampleUploading(false);
    if (up.ok) {
      setSampleForm((prev) => ({
        ...prev,
        storageObjectKey: up.storageObjectKey,
        extension: up.extension,
        mediaType: up.mediaType,
        fileSizeBytes: up.fileSizeBytes,
      }));
      onNotify?.('Sample uploaded privately to Backblaze B2.');
    } else {
      onNotify?.(up.message || 'Sample upload failed.');
    }
  };

  const handleCreateSample = async (e) => {
    e.preventDefault();
    const res = await createAdminSample(sampleForm);
    if (res.ok) {
      setSampleModalOpen(false);
      onNotify?.('Sample entry saved.');
      loadSamples();
    } else {
      onNotify?.(res.message || 'Sample save failed.');
    }
  };

  const handleUpdateInquiry = async () => {
    if (!selectedInq) return;
    const res = await updateAdminInquiry(selectedInq.id, {
      status: inqNextStatus,
      internalNote: inqInternalNote.trim(),
      publicStatusNote: inqPublicNote.trim(),
    });
    if (res.ok) {
      setSelectedInq(res.inquiry);
      setInqInternalNote('');
      setInqPublicNote('');
      onNotify?.('Inquiry updated.');
      loadInquiries();
    } else {
      onNotify?.(res.message || 'Inquiry update failed.');
    }
  };

  const openCreateQuoteFromInquiry = (inq) => {
    setRevisingQuoteId(null);
    setQuoteForm({
      inquiryId: inq.id,
      title: `Quotation — ${inq.datasetTitle || inq.categoryName || 'Dataset Scope'}`,
      currency: 'USD',
      validUntil: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      discountType: 'none',
      discountValue: 0,
      taxLabel: '',
      taxRatePercent: 0,
      estimatedDeliveryTimeline: '4–6 weeks',
      milestonesText: 'Milestone 1: Calibration Batch\nMilestone 2: Final QC Delivery',
      scopeAndAssumptions: '',
      exclusions: '',
      paymentTermsInfo: 'Informational quotation terms only (settlement arranged post-acceptance).',
      revisionNote: '',
      lineItems: [{ description: inq.datasetTitle || 'Dataset Collection Scope', quantity: 100, unit: 'Hours', unitPrice: 25 }],
    });
    setQuoteModalOpen(true);
  };

  const openReviseQuote = (q) => {
    setRevisingQuoteId(q.id);
    setQuoteForm({
      inquiryId: q.inquiryId,
      title: q.title,
      currency: q.currency || 'USD',
      validUntil: q.validUntil || '',
      discountType: q.discountType || 'none',
      discountValue: q.discountValue || 0,
      taxLabel: q.taxLabel || '',
      taxRatePercent: q.taxRatePercent || 0,
      estimatedDeliveryTimeline: q.estimatedDeliveryTimeline || '',
      milestonesText: (q.deliveryMilestones || []).join('\n'),
      scopeAndAssumptions: q.scopeAndAssumptions || '',
      exclusions: q.exclusions || '',
      paymentTermsInfo: q.paymentTermsInfo || '',
      revisionNote: `Revision v${Number(q.versionNumber || 1) + 1}`,
      lineItems: Array.isArray(q.lineItems) && q.lineItems.length ? q.lineItems : [{ description: '', quantity: 1, unit: 'Hours', unitPrice: 0 }],
    });
    setQuoteModalOpen(true);
  };

  const handleSaveQuotation = async (e) => {
    e.preventDefault();
    const payload = {
      inquiryId: quoteForm.inquiryId,
      title: quoteForm.title.trim(),
      currency: quoteForm.currency,
      validUntil: quoteForm.validUntil,
      discountType: quoteForm.discountType,
      discountValue: Number(quoteForm.discountValue || 0),
      taxLabel: quoteForm.taxLabel.trim(),
      taxRatePercent: Number(quoteForm.taxRatePercent || 0),
      estimatedDeliveryTimeline: quoteForm.estimatedDeliveryTimeline.trim(),
      deliveryMilestones: quoteForm.milestonesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      scopeAndAssumptions: quoteForm.scopeAndAssumptions.trim(),
      exclusions: quoteForm.exclusions.trim(),
      paymentTermsInfo: quoteForm.paymentTermsInfo.trim(),
      revisionNote: quoteForm.revisionNote.trim(),
      lineItems: quoteForm.lineItems.map((li) => ({
        description: String(li.description || '').trim(),
        quantity: Number(li.quantity || 0),
        unit: String(li.unit || 'Hours').trim(),
        unitPrice: Number(li.unitPrice || 0),
      })),
    };
    const res = revisingQuoteId
      ? await reviseAdminQuotation(revisingQuoteId, payload)
      : await createAdminQuotation(payload);
    if (res.ok) {
      setQuoteModalOpen(false);
      onNotify?.(revisingQuoteId ? 'Created new quotation revision draft.' : 'Created draft quotation.');
      setSubTab('quotations');
      loadQuotations();
    } else {
      onNotify?.(res.message || 'Could not save quotation.');
    }
  };

  const handleSaveCalendlySettings = async (e) => {
    e.preventDefault();
    try {
      await saveAdminCalendlyNonSecretSettings(calSettingsForm);
      onNotify?.('Non-secret Calendly settings saved to Firestore system_config/calendly_settings.');
      loadMeetingsAndHealth();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save Calendly settings.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">
            Client Marketplace, Quotations &amp; Meetings
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Manage dynamic dataset categories, listings, private Backblaze B2 sample previews, client inquiries, versioned quotations, and Calendly consultations.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => {
          if (subTab === 'datasets') loadDatasetsAndCategories();
          if (subTab === 'samples') loadSamples();
          if (subTab === 'inquiries') loadInquiries();
          if (subTab === 'quotations') loadQuotations();
          if (subTab === 'meetings') loadMeetingsAndHealth();
        }}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiCard label="Published Datasets" value={String(datasetCounts.published)} subtitle={`${datasetCounts.total} total`} tone="sky" icon={Database} />
        <KpiCard label="Categories" value={String(categories.length)} subtitle="Dynamic catalog" tone="navy" icon={Globe} />
        <KpiCard label="Client Inquiries" value={String(inquiries.length)} subtitle="Loaded queue" tone="orange" icon={MessageSquare} />
        <KpiCard label="Meetings Synced" value={String(meetings.length)} subtitle="Calendly webhook" tone="sky" icon={Calendar} />
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF0] pb-3">
        {[
          { id: 'datasets', label: 'Categories & Datasets', icon: Database },
          { id: 'samples', label: 'Sample Library (B2)', icon: FileSearch },
          { id: 'inquiries', label: 'Client Inquiries', icon: MessageSquare },
          { id: 'quotations', label: 'Quotations', icon: FileCheck2 },
          { id: 'meetings', label: 'Meetings & Calendly', icon: Calendar },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                subTab === t.id
                  ? 'bg-[#16324F] text-white'
                  : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {loading && (
        <div className="flex items-center justify-center py-6 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Syncing live data...
        </div>
      )}

      {/* TAB 1: CATEGORIES & DATASETS */}
      {subTab === 'datasets' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-[#16324F]">Dynamic Categories ({categories.length})</h2>
              <Button size="sm" variant="soft" onClick={() => setCatModalOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> Add Category
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {categories.length === 0 ? (
                <span className="text-xs text-[#64748B]">No dynamic categories created yet (e.g., Household, Manufacturing, Logistics).</span>
              ) : (
                categories.map((c) => (
                  <span key={c.id} className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#16324F]">
                    {c.name} <Badge variant={c.status === 'Active' ? 'success' : 'neutral'}>{c.status}</Badge>
                  </span>
                ))
              )}
            </div>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-[#16324F]">Marketplace Dataset Listings</h2>
              <Button
                size="sm"
                variant="cta"
                onClick={() => {
                  setEditingDsId(null);
                  setDsForm({ ...EMPTY_DATASET, categoryId: categories[0]?.id || '', categoryName: categories[0]?.name || 'Household' });
                  setDsModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> Create Dataset Listing
              </Button>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAF0] text-[11px] uppercase text-[#64748B]">
                    <th className="py-2 pr-3">Title &amp; Slug</th>
                    <th className="py-2 px-3">Category / Type</th>
                    <th className="py-2 px-3">Pricing Mode</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F6]">
                  {datasets.map((ds) => (
                    <tr key={ds.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-bold text-[#16324F]">{ds.title}</div>
                        <div className="font-mono text-[10px] text-[#64748B]">{ds.slug}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div>{ds.categoryName}</div>
                        <div className="text-[11px] text-[#64748B]">{ds.dataType}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        {ds.pricingMode === 'indicative' ? ds.indicativePriceLabel : 'Price on Request'}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge autoStatus>{ds.status}</Badge>
                      </td>
                      <td className="py-2.5 pl-3 text-right space-x-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingDsId(ds.id);
                            setDsForm({
                              ...EMPTY_DATASET,
                              ...ds,
                              intendedUseCasesText: (ds.intendedUseCases || []).join('\n'),
                              languagesText: (ds.languages || []).join(', '),
                            });
                            setDsModalOpen(true);
                          }}
                        >
                          <Edit3 className="h-3 w-3" /> Edit
                        </Button>
                        {ds.status !== 'Published' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={async () => {
                              await updateAdminDataset(ds.id, { status: 'Published' });
                              onNotify?.('Dataset published.');
                              loadDatasetsAndCategories();
                            }}
                          >
                            Publish
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="soft"
                            onClick={async () => {
                              await updateAdminDataset(ds.id, { status: 'Draft' });
                              onNotify?.('Dataset unpublished to Draft.');
                              loadDatasetsAndCategories();
                            }}
                          >
                            Unpublish
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: SAMPLE LIBRARY */}
      {subTab === 'samples' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-[#16324F]">Private Backblaze B2 Sample Library</h2>
              <p className="text-[11px] text-[#64748B]">Samples upload strictly under `marketplace/samples/{'{datasetId}'}/...` (isolated from production datasets).</p>
            </div>
            <Button size="sm" variant="cta" onClick={() => setSampleModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add Sample Entry
            </Button>
          </div>
          <div className="mt-4 space-y-2.5 text-xs">
            {samples.length === 0 ? (
              <p className="text-[#64748B]">No sample entries registered yet.</p>
            ) : (
              samples.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <div>
                    <div className="font-bold text-[#16324F]">{s.title}</div>
                    <div className="text-[11px] text-[#64748B]">{s.datasetTitle} • {s.extension?.toUpperCase() || 'Metadata Only'} • {s.storageObjectKey ? 'Private B2 Attached' : 'No file'}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge autoStatus>{s.status}</Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await updateAdminSample(s.id, { status: s.status === 'Published' ? 'Archived' : 'Published' });
                        loadSamples();
                      }}
                    >
                      {s.status === 'Published' ? 'Archive' : 'Publish'}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* TAB 3: CLIENT INQUIRIES */}
      {subTab === 'inquiries' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#16324F]">Client Inquiries ({inquiries.length})</h2>
            <select
              value={inqStatusFilter}
              onChange={(e) => setInqStatusFilter(e.target.value)}
              className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs"
            >
              <option value="All">All Statuses</option>
              {INQUIRY_STATUSES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
          <div className="mt-4 space-y-2.5 text-xs">
            {inquiries.length === 0 ? (
              <p className="text-[#64748B]">No client inquiries found.</p>
            ) : (
              inquiries.map((inq) => (
                <div key={inq.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#159BD7]">{inq.inquiryRef}</span>
                      <Badge autoStatus>{inq.status}</Badge>
                      <Badge variant="sky">{inq.inquiryType}</Badge>
                    </div>
                    <div className="mt-1 font-bold text-[#16324F]">{inq.organization} ({inq.contactPerson})</div>
                    <div className="text-[11px] text-[#64748B]">{inq.datasetTitle || inq.categoryName} • {inq.recordingHoursOrQuantity || 'Volume TBD'}</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedInq(inq);
                        setInqNextStatus(inq.status);
                      }}
                    >
                      Manage
                    </Button>
                    <Button size="sm" variant="cta" onClick={() => openCreateQuoteFromInquiry(inq)}>
                      Create Quotation
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* TAB 4: QUOTATIONS */}
      {subTab === 'quotations' && (
        <Card>
          <h2 className="font-display text-sm font-bold text-[#16324F]">Client Quotations ({quotations.length})</h2>
          <div className="mt-4 space-y-2.5 text-xs">
            {quotations.length === 0 ? (
              <p className="text-[#64748B]">No quotations created yet. Open any Client Inquiry and click <strong>Create Quotation</strong>.</p>
            ) : (
              quotations.map((q) => (
                <div key={q.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#159BD7]">{q.quotationRef} (v{q.versionNumber})</span>
                      <Badge autoStatus>{q.status}</Badge>
                    </div>
                    <div className="mt-1 font-bold text-[#16324F]">{q.title} — {q.organization}</div>
                    <div className="text-[11px] text-[#64748B]">Total: {q.currency} {Number(q.grandTotal || 0).toFixed(2)} • Valid until {q.validUntil}</div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {q.status === 'Draft' && (
                      <Button
                        size="sm"
                        variant="cta"
                        onClick={async () => {
                          const res = await sendAdminQuotation(q.id);
                          onNotify?.(res.ok ? `Quotation ${q.quotationRef} v${q.versionNumber} sent!` : res.message);
                          loadQuotations();
                        }}
                      >
                        <Send className="h-3 w-3" /> Send to Client
                      </Button>
                    )}
                    {q.status !== 'Draft' && q.status !== 'Accepted' && (
                      <Button size="sm" variant="primary" onClick={() => openReviseQuote(q)}>
                        Create Revision (v{Number(q.versionNumber || 1) + 1})
                      </Button>
                    )}
                    {q.status !== 'Accepted' && q.status !== 'Withdrawn' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await withdrawAdminQuotation(q.id);
                          onNotify?.('Quotation withdrawn.');
                          loadQuotations();
                        }}
                      >
                        Withdraw
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* TAB 5: MEETINGS & CALENDLY */}
      {subTab === 'meetings' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-[#159BD7]" />
                <h2 className="font-display text-sm font-bold text-[#16324F]">Calendly Integration Status &amp; Non-Secret Settings</h2>
              </div>
              {calendlyHealth && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <Badge variant={calendlyHealth.webhookKeyConfigured ? 'success' : 'neutral'}>
                    Webhook Key: {calendlyHealth.webhookKeyConfigured ? 'Configured' : 'Pending'}
                  </Badge>
                  <Badge variant={calendlyHealth.apiConfigured ? 'success' : 'neutral'}>
                    API Token: {calendlyHealth.apiConfigured ? calendlyHealth.authMode.toUpperCase() : 'Pending'}
                  </Badge>
                  <Badge variant={calendlyHealth.cronRemindersActive ? 'success' : 'neutral'}>
                    Cron Reminders: {calendlyHealth.cronRemindersActive ? 'Active' : 'Inactive (Docs Only)'}
                  </Badge>
                </div>
              )}
            </div>

            <form onSubmit={handleSaveCalendlySettings} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormInput
                label="Calendly Scheduling URL (Non-Secret)"
                value={calSettingsForm.schedulingUrl}
                onChange={(e) => setCalSettingsForm({ ...calSettingsForm, schedulingUrl: e.target.value })}
                placeholder="https://calendly.com/your-org/sales-consultation"
              />
              <FormInput
                label="Consultation Event Title"
                value={calSettingsForm.salesEventTypeName}
                onChange={(e) => setCalSettingsForm({ ...calSettingsForm, salesEventTypeName: e.target.value })}
              />
              <div className="flex items-center gap-4">
                <FormCheckbox
                  id="cal-enabled"
                  label="Enable Client Calendly Booking"
                  checked={calSettingsForm.enabled}
                  onChange={(e) => setCalSettingsForm({ ...calSettingsForm, enabled: e.target.checked })}
                />
                <FormCheckbox
                  id="cal-reminders"
                  label="Enable Branded Reminders (requires Worker Cron)"
                  checked={calSettingsForm.useBrandedReminders}
                  onChange={(e) => setCalSettingsForm({ ...calSettingsForm, useBrandedReminders: e.target.checked })}
                />
              </div>
              <div className="flex justify-end items-end">
                <Button type="submit" size="sm" variant="primary">
                  Save Non-Secret Settings
                </Button>
              </div>
            </form>
          </Card>

          <Card>
            <h2 className="font-display text-sm font-bold text-[#16324F]">Synced Client Meetings ({meetings.length})</h2>
            <div className="mt-3 space-y-2.5 text-xs">
              {meetings.length === 0 ? (
                <p className="text-[#64748B]">No Calendly meetings recorded yet.</p>
              ) : (
                meetings.map((m) => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-[#16324F]">{m.inviteeName} ({m.companyName || m.inviteeEmail})</strong>
                        <Badge autoStatus>{m.status}</Badge>
                        {m.associationStatus === 'UNMATCHED' && <Badge variant="danger">Unmatched</Badge>}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#64748B]">
                        {m.eventTitle} • UTC: {m.startTimeUtc} • Client TZ: {m.clientTimezone}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      {m.status === 'SCHEDULED' && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await updateAdminMeeting(m.id, { status: 'COMPLETED' });
                              loadMeetingsAndHealth();
                            }}
                          >
                            <CheckCircle2 className="h-3 w-3" /> Completed
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await updateAdminMeeting(m.id, { status: 'NO_SHOW' });
                              loadMeetingsAndHealth();
                            }}
                          >
                            No-Show
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* MODAL: CREATE CATEGORY */}
      <Modal isOpen={catModalOpen} onClose={() => setCatModalOpen(false)} title="Create Marketplace Category">
        <form onSubmit={handleCreateCategory} className="space-y-3">
          <FormInput label="Category Name" required value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="e.g., Household, Manufacturing, Logistics" />
          <FormInput label="Subcategories (comma-separated)" value={catForm.subcategoriesText} onChange={(e) => setCatForm({ ...catForm, subcategoriesText: e.target.value })} placeholder="Kitchen Prep, Cleaning, Organizing" />
          <FormTextarea label="Description" rows={2} value={catForm.description} onChange={(e) => setCatForm({ ...catForm, description: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCatModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" size="sm">Create Category</Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: CREATE / EDIT DATASET */}
      <Modal isOpen={dsModalOpen} onClose={() => setDsModalOpen(false)} title={editingDsId ? 'Edit Dataset Listing' : 'Create Dataset Listing'} size="lg">
        <form onSubmit={handleSaveDataset} className="max-h-[75vh] space-y-3 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormInput label="Dataset Title" required value={dsForm.title} onChange={(e) => setDsForm({ ...dsForm, title: e.target.value })} />
            <FormSelect
              label="Category"
              value={dsForm.categoryId || (dsForm.categoryName ? `preset:${dsForm.categoryName}` : '')}
              onChange={(e) => {
                const val = e.target.value;
                if (val.startsWith('preset:')) {
                  setDsForm({ ...dsForm, categoryId: val, categoryName: val.slice('preset:'.length) });
                } else {
                  const found = categories.find((c) => c.id === val);
                  setDsForm({ ...dsForm, categoryId: val, categoryName: found?.name || dsForm.categoryName });
                }
              }}
              options={[
                ...categories.map((c) => ({ value: c.id, label: c.name })),
                ...DATASET_CATEGORIES.filter(
                  (name) => !categories.some((c) => String(c.name || '').toLowerCase() === name.toLowerCase())
                ).map((name) => ({ value: `preset:${name}`, label: name })),
              ]}
              placeholder="Select dataset category..."
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormInput label="Industry" value={dsForm.industry} onChange={(e) => setDsForm({ ...dsForm, industry: e.target.value })} />
            <FormInput label="Data Type" required value={dsForm.dataType} onChange={(e) => setDsForm({ ...dsForm, dataType: e.target.value })} />
            <FormSelect label="Status" value={dsForm.status} onChange={(e) => setDsForm({ ...dsForm, status: e.target.value })} options={['Draft', 'Published', 'Archived']} />
          </div>
          <FormTextarea label="Short Description" required rows={2} value={dsForm.shortDescription} onChange={(e) => setDsForm({ ...dsForm, shortDescription: e.target.value })} />
          <FormTextarea label="Detailed Description" rows={3} value={dsForm.detailedDescription} onChange={(e) => setDsForm({ ...dsForm, detailedDescription: e.target.value })} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormSelect
              label="Pricing Display Mode"
              value={dsForm.pricingMode}
              onChange={(e) => setDsForm({ ...dsForm, pricingMode: e.target.value })}
              options={[
                { value: 'price_on_request', label: 'Price on Request (Custom Quotation)' },
                { value: 'indicative', label: 'Indicative Price Range' },
              ]}
            />
            {dsForm.pricingMode === 'indicative' && (
              <FormInput label="Indicative Price Label" value={dsForm.indicativePriceLabel} onChange={(e) => setDsForm({ ...dsForm, indicativePriceLabel: e.target.value })} placeholder="e.g., From $18/hr (custom scoped)" />
            )}
          </div>
          <FormCheckbox id="ds-sample-avail" label="Sample preview available for approved clients" checked={dsForm.sampleAvailable} onChange={(e) => setDsForm({ ...dsForm, sampleAvailable: e.target.checked })} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDsModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" size="sm">Save Listing</Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: ADD SAMPLE */}
      <Modal isOpen={sampleModalOpen} onClose={() => setSampleModalOpen(false)} title="Add Private B2 Sample Entry">
        <form onSubmit={handleCreateSample} className="space-y-3">
          {datasets.length === 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <div className="font-bold">No Marketplace Dataset Listing created yet</div>
              <p className="mt-1 text-[11px] leading-relaxed">
                Create at least one dataset listing first, then attach private B2 sample clips/files to it.
              </p>
              <div className="mt-2.5">
                <Button
                  type="button"
                  size="sm"
                  variant="cta"
                  onClick={() => {
                    setSampleModalOpen(false);
                    setSubTab('datasets');
                    setEditingDsId(null);
                    setDsForm(EMPTY_DATASET);
                    setDsModalOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" /> Create Dataset Listing First
                </Button>
              </div>
            </div>
          ) : (
            <FormSelect
              label="Target Dataset"
              required
              value={sampleForm.datasetId}
              onChange={(e) => setSampleForm({ ...sampleForm, datasetId: e.target.value })}
              options={datasets.map((d) => ({ value: d.id, label: d.title }))}
              placeholder="Select dataset..."
            />
          )}
          <FormInput label="Sample Title" required value={sampleForm.title} onChange={(e) => setSampleForm({ ...sampleForm, title: e.target.value })} />
          <FormTextarea label="Sample Description" rows={2} value={sampleForm.description} onChange={(e) => setSampleForm({ ...sampleForm, description: e.target.value })} />
          <div className="rounded-xl border border-dashed border-[#159BD7]/50 bg-[#F5FAFF] p-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2 font-semibold text-[#16324F]">
              <Upload className="h-4 w-4 text-[#159BD7]" />
              {sampleUploading ? 'Uploading to private B2...' : sampleForm.storageObjectKey ? 'Private B2 Sample Uploaded (Replace)' : 'Upload Sample Clip / File (MP4/WebM/JPG/PNG/PDF/JSON/CSV)'}
              <input type="file" onChange={handleSampleFileUpload} className="hidden" />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setSampleModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" size="sm" disabled={sampleUploading}>Save Sample</Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: MANAGE INQUIRY */}
      <Modal isOpen={Boolean(selectedInq)} onClose={() => setSelectedInq(null)} title={selectedInq ? `Inquiry ${selectedInq.inquiryRef}` : ''}>
        {selectedInq && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl bg-[#F8FAFC] p-3">
              <strong>{selectedInq.organization}</strong> • {selectedInq.contactPerson} ({selectedInq.contactEmail})
              <p className="mt-1 text-[#475569]">{selectedInq.intendedUse || selectedInq.additionalDetails}</p>
            </div>
            <FormSelect label="Workflow Status" value={inqNextStatus} onChange={(e) => setInqNextStatus(e.target.value)} options={INQUIRY_STATUSES} />
            <FormInput label="Client-Visible Status Note (Optional)" value={inqPublicNote} onChange={(e) => setInqPublicNote(e.target.value)} />
            <FormTextarea label="Private Internal Note (Admin-Only)" rows={2} value={inqInternalNote} onChange={(e) => setInqInternalNote(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setSelectedInq(null)}>Close</Button>
              <Button variant="cta" size="sm" onClick={handleUpdateInquiry}>Save Update</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL: CREATE / REVISE QUOTATION */}
      <Modal isOpen={quoteModalOpen} onClose={() => setQuoteModalOpen(false)} title={revisingQuoteId ? 'Create Quotation Revision' : 'Create Draft Quotation'} size="lg">
        <form onSubmit={handleSaveQuotation} className="max-h-[75vh] space-y-3 overflow-y-auto pr-1 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormInput label="Quotation Title" required value={quoteForm.title} onChange={(e) => setQuoteForm({ ...quoteForm, title: e.target.value })} className="sm:col-span-2" />
            <FormInput label="Currency" value={quoteForm.currency} onChange={(e) => setQuoteForm({ ...quoteForm, currency: e.target.value.toUpperCase() })} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormInput label="Valid Until" type="date" required value={quoteForm.validUntil} onChange={(e) => setQuoteForm({ ...quoteForm, validUntil: e.target.value })} />
            <FormInput label="Tax Label (Optional — only if configured)" value={quoteForm.taxLabel} onChange={(e) => setQuoteForm({ ...quoteForm, taxLabel: e.target.value })} placeholder="e.g., GST" />
            <FormInput label="Tax Rate % (0 if none)" type="number" min="0" max="100" step="0.01" value={quoteForm.taxRatePercent} onChange={(e) => setQuoteForm({ ...quoteForm, taxRatePercent: e.target.value })} />
          </div>

          <div className="space-y-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
            <div className="flex items-center justify-between font-bold text-[#16324F]">
              <span>Line Items</span>
              <Button
                type="button"
                size="sm"
                variant="soft"
                onClick={() => setQuoteForm((p) => ({ ...p, lineItems: [...p.lineItems, { description: '', quantity: 1, unit: 'Hours', unitPrice: 0 }] }))}
              >
                + Line Item
              </Button>
            </div>
            {quoteForm.lineItems.map((li, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  placeholder="Description"
                  value={li.description}
                  onChange={(e) => setQuoteForm((p) => ({ ...p, lineItems: p.lineItems.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)) }))}
                  className="col-span-5 rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5"
                />
                <input
                  type="number"
                  placeholder="Qty"
                  value={li.quantity}
                  onChange={(e) => setQuoteForm((p) => ({ ...p, lineItems: p.lineItems.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)) }))}
                  className="col-span-2 rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Unit"
                  value={li.unit}
                  onChange={(e) => setQuoteForm((p) => ({ ...p, lineItems: p.lineItems.map((x, i) => (i === idx ? { ...x, unit: e.target.value } : x)) }))}
                  className="col-span-2 rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Unit Price"
                  value={li.unitPrice}
                  onChange={(e) => setQuoteForm((p) => ({ ...p, lineItems: p.lineItems.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x)) }))}
                  className="col-span-3 rounded-lg border border-[#E5EAF0] bg-white px-2 py-1.5"
                />
              </div>
            ))}
          </div>

          <FormTextarea label="Scope & Assumptions" rows={2} value={quoteForm.scopeAndAssumptions} onChange={(e) => setQuoteForm({ ...quoteForm, scopeAndAssumptions: e.target.value })} />
          <FormTextarea label="Exclusions" rows={2} value={quoteForm.exclusions} onChange={(e) => setQuoteForm({ ...quoteForm, exclusions: e.target.value })} />
          <FormTextarea label="Payment Terms (Informational Only)" rows={2} value={quoteForm.paymentTermsInfo} onChange={(e) => setQuoteForm({ ...quoteForm, paymentTermsInfo: e.target.value })} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setQuoteModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" size="sm">{revisingQuoteId ? 'Create Revision Draft' : 'Save Draft Quotation'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
