import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  FileBarChart2,
  Globe,
  Hourglass,
  IndianRupee,
  PlayCircle,
  Smartphone,
  Timer,
  User,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { formatCurrency } from '../../../utils/formatters';
import {
  SUPPORTED_LANGUAGES,
  isValidLanguageCode,
} from '../../../data/indianLanguages';
import {
  DEFAULT_RECORDING_APP_CONFIG,
  getDeviceDownloadOptions,
  getSavedLocalLanguagePreference,
  resolveInstructionForLanguage,
  saveCandidateLanguagePreference,
} from '../../../services/recordingAppAndInstructionsService';
import { useCandidateLanguage } from '../../../context/CandidateLanguageContext';

function formatHours(val) {
  const n = Number(val || 0);
  return `${n % 1 === 0 ? n.toFixed(0) : n.toFixed(2)} hrs`;
}

function formatAccountStatus(rawStatus) {
  const s = String(rawStatus || '').trim();
  if (!s || s === 'KYC Pending') return 'Active Candidate';
  return s;
}

export default function CandidateSimplifiedOverview({
  authUid = null,
  profile,
  metrics,
  workReports = [],
  walletTransactions = [],
  withdrawalRequests = [],
  payoutProfile = null,
  appConfig = null,
  instructions = [],
  loading = false,
  onNavigate,
}) {
  const { language: portalLanguage, t, setLanguage: setPortalLanguage } = useCandidateLanguage();
  const accountStatus = formatAccountStatus(profile?.accountStatus || profile?.lifecycleState);
  const initialLang =
    profile?.preferredLanguage && isValidLanguageCode(profile.preferredLanguage)
      ? profile.preferredLanguage
      : portalLanguage || getSavedLocalLanguagePreference();
  const [selectedLang, setSelectedLang] = useState(initialLang);

  useEffect(() => {
    if (portalLanguage && isValidLanguageCode(portalLanguage)) {
      setSelectedLang(portalLanguage);
    } else if (profile?.preferredLanguage && isValidLanguageCode(profile.preferredLanguage)) {
      setSelectedLang(profile.preferredLanguage);
    }
  }, [portalLanguage, profile?.preferredLanguage]);

  const cfg = useMemo(
    () => ({ ...DEFAULT_RECORDING_APP_CONFIG, ...(appConfig || {}) }),
    [appConfig]
  );
  const deviceDownload = useMemo(
    () => getDeviceDownloadOptions(cfg, profile?.recordingDevice),
    [cfg, profile?.recordingDevice]
  );
  const publishedGuides = useMemo(
    () =>
      (instructions || [])
        .filter((i) => String(i.status || '').toUpperCase() === 'PUBLISHED')
        .sort((a, b) => Number(a.orderIndex || 999) - Number(b.orderIndex || 999)),
    [instructions]
  );

  const handleLangChange = async (code) => {
    setSelectedLang(code);
    try {
      await setPortalLanguage(code);
    } catch {
      await saveCandidateLanguagePreference(authUid, code).catch(() => {});
    }
  };
  const recentWork = workReports.slice(0, 6);
  const recentPayments = [
    ...walletTransactions.map((tx) => ({
      id: tx.id,
      title: tx.type || 'Wallet Transaction',
      detail: tx.reference || tx.remarks || 'Recorded in ledger',
      date: tx.dateTime ? new Date(tx.dateTime).toLocaleString('en-IN') : '—',
      amount: tx.amountInr,
      status: tx.status,
      sortKey: tx.dateTime || '',
    })),
    ...withdrawalRequests.map((wd) => ({
      id: wd.id,
      title: `Withdrawal Request (${wd.maskedAccountNumber || 'Bank Transfer'})`,
      detail: wd.paymentReference || wd.rejectionReason || wd.remarks || 'Payout request',
      date: wd.requestedAt ? new Date(wd.requestedAt).toLocaleString('en-IN') : '—',
      amount: -Math.abs(Number(wd.amountInr || 0)),
      status: wd.status,
      sortKey: wd.requestedAt || '',
    })),
  ]
    .sort((a, b) => String(b.sortKey || '').localeCompare(String(a.sortKey || '')))
    .slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                {profile.candidateId || 'Candidate'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#159BD7]/25 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#159BD7]" /> {accountStatus}
              </span>
            </div>
            <h1 className="mt-3 font-display text-2xl font-extrabold sm:text-3xl">
              {t('welcomeUser', { name: profile.fullName || 'Candidate' })}
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              {t('overviewSubtitle')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button variant="cta" size="sm" onClick={() => onNavigate('/candidate/tasks')}>
              <PlayCircle className="h-4 w-4" /> {t('btnOpenRecordingTasks')}
            </Button>
            <Button variant="primary" size="sm" onClick={() => onNavigate('/candidate/reports')}>
              <FileBarChart2 className="h-4 w-4" /> {t('btnViewReports')}
            </Button>
            <Button variant="outlineLight" size="sm" onClick={() => onNavigate('/candidate/wallet')}>
              <Wallet className="h-4 w-4" /> {t('btnOpenWallet')}
            </Button>
          </div>
        </div>
      </div>

      {/* Recording App Download + Tutorials, Notes & Guides (Direct on Dashboard) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#159BD7]" />
                <h2 className="font-display text-lg font-bold text-[#16324F]">{cfg.appName}</h2>
                <Badge
                  variant={
                    cfg.availabilityStatus === 'AVAILABLE'
                      ? 'success'
                      : cfg.availabilityStatus === 'MAINTENANCE'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  {cfg.availabilityStatus === 'AVAILABLE'
                    ? 'Available'
                    : cfg.availabilityStatus === 'MAINTENANCE'
                      ? 'Maintenance'
                      : 'Coming Soon'}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-[#64748B]">
                Download the external recording app for your registered{' '}
                <strong className="text-[#16324F]">
                  {deviceDownload.platform === 'ANDROID'
                    ? 'Android phone'
                    : deviceDownload.platform === 'IOS'
                      ? 'iPhone (iOS)'
                      : 'phone'}
                </strong>
                .
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('/candidate/recording-app')}>
              Open Full Page <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="mt-4">
            {deviceDownload.options.length > 0 ? (
              <div className="flex flex-wrap gap-2.5">
                {deviceDownload.options.map((opt) => (
                  <a
                    key={opt.id}
                    href={opt.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-all ${
                      opt.primary
                        ? 'bg-[#FF8A35] text-white shadow-sm hover:bg-[#e57623]'
                        : 'border border-[#159BD7] bg-[#EAF7FF] text-[#16324F] hover:bg-[#d8f1ff]'
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    {opt.label}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-bold">{deviceDownload.message || 'Download link coming soon'}</div>
                  {deviceDownload.needsDeviceProfile && (
                    <button
                      type="button"
                      onClick={() => onNavigate('/candidate/profile')}
                      className="mt-1 font-semibold text-[#159BD7] underline"
                    >
                      Set your Android / iPhone in My Profile
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {cfg.downloadInstructions && (
            <div className="mt-4 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 text-xs">
              <div className="font-bold text-[#16324F]">Notes &amp; Instructions</div>
              <p className="mt-1 whitespace-pre-line text-[#475569]">{cfg.downloadInstructions}</p>
            </div>
          )}
        </Card>

        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[#159BD7]" />
                <h2 className="font-display text-lg font-bold text-[#16324F]">Tutorials &amp; Guides</h2>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Step-by-step recording instructions &amp; video tutorials
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-[#159BD7]" />
              <select
                aria-label="Guide language"
                value={selectedLang}
                onChange={(e) => handleLangChange(e.target.value)}
                className="rounded-lg border border-[#E5EAF0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#16324F]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 space-y-2.5">
            {publishedGuides.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-5 text-center text-xs text-[#64748B]">
                No tutorials published yet. Guides published by FutureZar will appear here automatically.
              </div>
            ) : (
              publishedGuides.slice(0, 3).map((guide) => {
                const resolved = resolveInstructionForLanguage(guide, selectedLang);
                return (
                  <div
                    key={guide.id}
                    className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 text-xs"
                    dir={resolved.isAvailable ? resolved.dir : 'ltr'}
                  >
                    <div className="flex items-center justify-between gap-2" dir="ltr">
                      <span className="text-[11px] font-bold text-[#159BD7]">{guide.category}</span>
                      {!resolved.isAvailable && (
                        <Badge variant="warning">Translation pending</Badge>
                      )}
                    </div>
                    {resolved.isAvailable ? (
                      <>
                        <div className="mt-1 font-bold text-[#16324F]">{resolved.content.title}</div>
                        {resolved.content.steps.length > 0 && (
                          <ul className="mt-1.5 list-disc space-y-0.5 ps-4 text-[#475569]">
                            {resolved.content.steps.slice(0, 2).map((s, i) => (
                              <li key={i}>{s}</li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : (
                      <p className="mt-1 text-amber-800">{resolved.unavailableMessage}</p>
                    )}
                    {guide.videoTutorialLinks?.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5" dir="ltr">
                        {guide.videoTutorialLinks.slice(0, 2).map((vid, idx) => (
                          <a
                            key={idx}
                            href={vid.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-[#EAF7FF] px-2.5 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#d8f1ff]"
                          >
                            <PlayCircle className="h-3.5 w-3.5 text-[#159BD7]" />
                            {vid.title || 'Watch Tutorial'}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-3 flex justify-end">
            <Button size="sm" variant="outline" onClick={() => onNavigate('/candidate/recording-app')}>
              View All Tutorials &amp; Guides <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </Card>
      </div>

      {/* Bank Setup Reminder (non-blocking — Aadhaar/KYC not required) */}
      {!loading && !payoutProfile?.bankReady && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF]/70 px-4 py-3.5 text-xs text-[#16324F] sm:flex-row sm:items-center">
          <div>
            <div className="font-bold">Add Bank Details for Payment Transfers</div>
            <p className="mt-0.5 text-[#64748B]">
              Save your bank account details in My Profile to enable withdrawal requests once your balance reaches ₹1,000. Optional PAN details can also be added for TDS records.
            </p>
          </div>
          <Button size="sm" variant="primary" onClick={() => onNavigate('/candidate/profile')}>
            <User className="h-3.5 w-3.5" /> Update Profile
          </Button>
        </div>
      )}

      {/* Working Hours KPIs */}
      <div>
        <h2 className="mb-3 font-display text-base font-bold text-[#16324F]">Working Hours Summary</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <KpiCard
            label="Total Working Hours"
            value={formatHours(metrics.totalWorkingHours)}
            subtitle="All recorded work reports"
            tone="navy"
            icon={Clock}
          />
          <KpiCard
            label="Today's Working Hours"
            value={formatHours(metrics.todayWorkingHours)}
            subtitle="Logged for today"
            tone="sky"
            icon={Timer}
          />
          <KpiCard
            label="This Week's Working Hours"
            value={formatHours(metrics.thisWeekWorkingHours)}
            subtitle="Monday through today"
            tone="sky"
            icon={Calendar}
          />
          <KpiCard
            label="This Month's Working Hours"
            value={formatHours(metrics.thisMonthWorkingHours)}
            subtitle="Current calendar month"
            tone="navy"
            icon={Calendar}
          />
          <KpiCard
            label="Total Approved Hours"
            value={formatHours(metrics.totalApprovedHours)}
            subtitle="Confirmed approved hours"
            tone="sky"
            icon={CheckCircle2}
          />
          <KpiCard
            label="Pending Approval Hours"
            value={formatHours(metrics.pendingApprovalHours)}
            subtitle="Awaiting review"
            tone="orange"
            icon={Hourglass}
          />
          <KpiCard
            label="Rejected Hours"
            value={formatHours(metrics.totalRejectedHours)}
            subtitle="Did not pass quality check"
            tone="orange"
            icon={XCircle}
          />
        </div>
      </div>

      {/* Earnings & Wallet KPIs */}
      <div>
        <h2 className="mb-3 font-display text-base font-bold text-[#16324F]">Earnings &amp; Wallet Overview</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Total Approved Earnings"
            value={formatCurrency(metrics.totalApprovedEarnings)}
            subtitle="From approved records"
            tone="navy"
            icon={IndianRupee}
          />
          <KpiCard
            label="Pending Earnings"
            value={formatCurrency(metrics.pendingEarnings)}
            subtitle="Pending final approval"
            tone="orange"
            icon={Hourglass}
          />
          <KpiCard
            label="Available Wallet Balance"
            value={formatCurrency(metrics.availableWalletBalance)}
            subtitle="Min. ₹1,000 to withdraw"
            tone="sky"
            icon={Wallet}
          />
          <KpiCard
            label="Total Amount Withdrawn"
            value={formatCurrency(metrics.totalAmountWithdrawn)}
            subtitle="Confirmed Paid payouts"
            tone="navy"
            icon={CreditCard}
          />
        </div>
      </div>

      {/* Recent Work Activity & Recent Payment Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Work Activity</h2>
              <p className="text-xs text-[#64748B]">Latest work reports synced from Cloud Firestore</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('/candidate/reports')}>
              All Reports <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="mt-4 space-y-2.5">
            {recentWork.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center text-xs text-[#64748B]">
                No work reports have been recorded for your account yet. Your work entries will appear here automatically once logged.
              </div>
            ) : (
              recentWork.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/80 p-3.5 text-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#16324F] truncate">{r.project}</div>
                    <div className="mt-0.5 text-[#64748B]">
                      {r.date || '—'} • Worked: {r.workingHours}h • Approved: {r.approvedHours}h
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-display font-bold text-[#16324F]">
                      {formatCurrency(r.calculatedAmount)}
                    </span>
                    <Badge autoStatus>{r.approvalStatus}</Badge>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Recent Payment Activity</h2>
              <p className="text-xs text-[#64748B]">Wallet ledger credits and withdrawal requests</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('/candidate/wallet')}>
              Open Wallet <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="mt-4 space-y-2.5">
            {recentPayments.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center text-xs text-[#64748B]">
                No wallet transactions or withdrawal requests recorded yet.
              </div>
            ) : (
              recentPayments.map((p) => (
                <div
                  key={`${p.id}-${p.sortKey}`}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]/80 p-3.5 text-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#16324F] truncate">{p.title}</div>
                    <div className="mt-0.5 text-[#64748B] truncate">
                      {p.date} • {p.detail}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`font-display font-extrabold ${
                        Number(p.amount) >= 0 ? 'text-emerald-700' : 'text-[#16324F]'
                      }`}
                    >
                      {Number(p.amount) >= 0 ? '+' : '-'}
                      {formatCurrency(Math.abs(Number(p.amount || 0)))}
                    </span>
                    <Badge autoStatus>{p.status}</Badge>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
