import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownToLine,
  Bell,
  BookOpen,
  Briefcase,
  CalendarCheck,
  ClipboardList,
  Download,
  FileSignature,
  FlaskConical,
  GraduationCap,
  HelpCircle,
  IndianRupee,
  Landmark,
  LayoutDashboard,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  User,
  Wallet,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import {
  CANDIDATE_LIFECYCLE_STATES,
  getCandidatePermissions,
} from '../../data/candidateLifecycle';
import {
  DEMO_CANDIDATE_DATA,
  fetchOwnCandidatePrivate,
  fetchOwnCandidateProfile,
  fetchOwnCandidateReportingSummary,
  fetchOwnCandidateStatus,
} from '../../services/candidateService';
import { fetchOwnKycState } from '../../services/kycService';
import { fetchOwnBankState } from '../../services/bankService';
import { fetchOwnApplicableAgreements } from '../../services/agreementService';
import { callGetCandidateTrainingAndProjects } from '../../services/trainingProjectsService';
import { callGetCandidateWalletOverview } from '../../services/walletService';
import {
  callGetUserNotifications,
  callListSupportTickets,
  callMarkNotificationsRead,
} from '../../services/notificationsSupportService';
import { useAuth } from '../../context/AuthContext';
import { useDemoCandidate } from '../../context/DemoCandidateContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

import CandidateOverviewSection from './sections/CandidateOverviewSection';
import CandidateProfileSection from './sections/CandidateProfileSection';
import {
  CandidateAgreementSection,
  CandidateBankSection,
  CandidateKycSection,
} from './sections/CandidateComplianceSection';
import {
  CandidateProjectsSection,
  CandidateRecordingAppSection,
  CandidateTrainingSection,
  CandidateTutorialsSection,
} from './sections/CandidateTrainingAndProjectsSection';
import {
  CandidateDailyReportsSection,
  CandidateWeeklyReportsSection,
} from './sections/CandidateWorkReportsSection';
import {
  CandidateEarningsSection,
  CandidateWalletSection,
  CandidateWithdrawalsSection,
} from './sections/CandidateFinanceSection';
import {
  CandidateAppDownloadSection,
  CandidateNotificationsSection,
  CandidateSupportSection,
} from './sections/CandidateSupportAndAppSection';

export const CANDIDATE_ROUTE_MAP = {
  '/candidate/dashboard': 'overview',
  '/candidate/profile': 'profile',
  '/candidate/kyc': 'kyc',
  '/candidate/bank': 'bank',
  '/candidate/agreement': 'agreement',
  '/candidate/training': 'training',
  '/candidate/projects': 'projects',
  '/candidate/recording-app': 'recording-app',
  '/candidate/tutorials': 'tutorials',
  '/candidate/daily-reports': 'daily-reports',
  '/candidate/weekly-reports': 'weekly-reports',
  '/candidate/earnings': 'earnings',
  '/candidate/wallet': 'wallet',
  '/candidate/withdrawals': 'withdrawals',
  '/candidate/notifications': 'notifications',
  '/candidate/support': 'support',
  '/candidate/app-download': 'app-download',
};

const TAB_TO_ROUTE = Object.fromEntries(
  Object.entries(CANDIDATE_ROUTE_MAP).map(([path, id]) => [id, path])
);

export default function CandidatePortal() {
  useDocumentTitle('Candidate Portal');
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, isUsingEmulators } = useAuth();
  const {
    isDevDemoAllowed,
    isDemoActive,
    lifecycleState,
    statusHistory: demoStatusHistory,
    setLifecycleState,
    profile: demoProfile,
    setProfile: setDemoProfile,
    dailyReports,
    addDailyReport,
    withdrawalRequests,
    addWithdrawalRequest,
    notifications,
    markAllNotificationsRead,
    supportTickets,
    addSupportTicket,
    kycDraftSubmitted,
    setKycDraftSubmitted,
    bankDraftSaved,
    setBankDraftSaved,
    agreementSignedDemo,
    setAgreementSignedDemo,
    exitDemoMode,
  } = useDemoCandidate();

  const [emulatorProfile, setEmulatorProfile] = useState(null);
  const [emulatorPrivate, setEmulatorPrivate] = useState(null);
  const [backendHistory, setBackendHistory] = useState([]);
  const [backendReporting, setBackendReporting] = useState(null);
  const [backendKycState, setBackendKycState] = useState(null);
  const [backendBankState, setBackendBankState] = useState(null);
  const [backendAgreementState, setBackendAgreementState] = useState(null);
  const [backendTrainingProjects, setBackendTrainingProjects] = useState(null);
  const [backendWalletState, setBackendWalletState] = useState(null);
  const [backendNotifications, setBackendNotifications] = useState([]);
  const [backendTickets, setBackendTickets] = useState([]);
  const [backendLoading, setBackendLoading] = useState(false);
  const [profileExists, setProfileExists] = useState(true);
  const [backendError, setBackendError] = useState(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let mounted = true;
    if (isDevDemoAllowed && isDemoActive) {
      setBackendLoading(false);
      setBackendError(null);
      setProfileExists(true);
      return undefined;
    }
    if (!isAuthenticated || !user) {
      setEmulatorProfile(null);
      setEmulatorPrivate(null);
      setBackendHistory([]);
      setBackendLoading(false);
      setBackendError(null);
      return undefined;
    }

    setBackendLoading(true);
    setBackendError(null);

    Promise.all([
      fetchOwnCandidateProfile(user.uid),
      fetchOwnCandidateStatus(user.uid),
      fetchOwnCandidatePrivate(user.uid).catch(() => null),
      fetchOwnCandidateReportingSummary(user.uid).catch(() => null),
      fetchOwnKycState(user.uid).catch(() => null),
      fetchOwnBankState(user.uid).catch(() => null),
      fetchOwnApplicableAgreements(user.uid).catch(() => null),
      callGetCandidateTrainingAndProjects().catch(() => null),
      callGetCandidateWalletOverview().catch(() => null),
      callGetUserNotifications().catch(() => null),
      callListSupportTickets().catch(() => null),
    ]).then(([pubRes, statusRes, privDoc, repRes, kycRes, bankRes, agrRes, tpRes, walRes, notifRes, tktRes]) => {
      if (!mounted) return;
      setEmulatorPrivate(privDoc);
      setBackendReporting(repRes && repRes.ok ? repRes : null);
      setBackendKycState(kycRes && kycRes.ok ? kycRes : null);
      setBackendBankState(bankRes && bankRes.ok ? bankRes : null);
      setBackendAgreementState(agrRes && agrRes.ok ? agrRes : null);
      setBackendTrainingProjects(tpRes && tpRes.ok ? tpRes : null);
      setBackendWalletState(walRes && walRes.ok ? walRes : null);
      setBackendNotifications(
        notifRes && notifRes.ok && Array.isArray(notifRes.notifications)
          ? notifRes.notifications.map((n) => ({
              id: n.id,
              category: n.category || 'General',
              title: n.title || 'Notification',
              detail: n.body || '',
              time: n.createdAt || 'Recent',
              unread: n.read !== true,
            }))
          : []
      );
      setBackendTickets(
        tktRes && tktRes.ok && Array.isArray(tktRes.tickets)
          ? tktRes.tickets.map((t) => ({
              id: t.ticketNumber || t.id,
              category: t.category || 'General',
              subject: t.subject || '',
              createdOn: t.createdAt || 'Recent',
              status: t.status || 'OPEN',
            }))
          : []
      );
      if (pubRes.ok) {
        setProfileExists(Boolean(pubRes.exists));
        setEmulatorProfile(pubRes.profile);
      } else {
        setEmulatorProfile(null);
        setBackendError({
          code: pubRes.errorCode || 'error',
          message: pubRes.errorMessage || 'Unable to load candidate profile from backend.',
        });
      }
      if (statusRes.ok) {
        setBackendHistory(statusRes.history || []);
      } else {
        setBackendHistory([]);
      }
      setBackendLoading(false);
    });

    return () => {
      mounted = false;
    };
  }, [isAuthenticated, user, isUsingEmulators, isDevDemoAllowed, isDemoActive, reloadNonce]);

  const isDemoMode = Boolean(isDevDemoAllowed && isDemoActive);
  const activeTab = CANDIDATE_ROUTE_MAP[location.pathname] || 'overview';
  const activeNotifications = isDemoMode ? notifications : backendNotifications;
  const activeSupportTickets = isDemoMode ? supportTickets : backendTickets;
  const unreadCount = activeNotifications.filter((n) => n.unread).length;

  const activeMetrics = useMemo(() => {
    if (isDemoMode) return DEMO_CANDIDATE_DATA.metrics;
    const w = backendWalletState?.wallet;
    const tr = backendTrainingProjects?.trainings?.[0];
    const prj = backendTrainingProjects?.projects?.[0];
    return {
      assignedProject: prj?.title || 'Not Assigned Yet',
      trainingHoursCompleted: Number(tr?.completedHours || 0),
      trainingTargetHours: Number(tr?.targetHours || 50),
      approvedWorkHours: Number(emulatorProfile?.approvedWorkHours || 0),
      pendingWorkHours: Number(emulatorProfile?.pendingWorkHours || 0),
      availableWalletBalance: w ? w.availableBalanceInr : 0,
      pendingEarnings: w ? w.pendingAmountInr : 0,
      lifetimeApprovedEarnings: w ? w.totalEarningsInr : 0,
      onHoldBalance: w ? w.onHoldBalanceInr : 0,
      paidAmount: w ? w.paidAmountInr : 0,
      hourlyRateLabel: emulatorProfile?.paymentRate
        ? `₹${emulatorProfile.paymentRate}/hr (Read-Only)`
        : 'Assigned on project allocation',
    };
  }, [isDemoMode, backendWalletState, backendTrainingProjects, emulatorProfile]);

  const activeWalletLedger = useMemo(() => {
    if (isDemoMode) return DEMO_CANDIDATE_DATA.walletLedger;
    return (backendWalletState?.transactions || []).map((tx) => ({
      id: tx.transactionId || tx.id,
      date: tx.createdAt || '—',
      type: Number(tx.amountInr || 0) >= 0 ? 'Credit' : 'Debit',
      description: tx.description || tx.type,
      amount: Number(tx.amountInr || 0),
      balanceAfter: Math.round(Number(tx.balanceAfterPaise || 0)) / 100,
      status: tx.status || 'POSTED',
    }));
  }, [isDemoMode, backendWalletState]);

  const activeProjects = useMemo(() => {
    if (isDemoMode) return DEMO_CANDIDATE_DATA.projects;
    return (backendTrainingProjects?.projects || []).map((p) => ({
      id: p.projectId || p.id,
      name: p.title || 'Assigned Project',
      industry: p.industry || 'AI Training',
      role: 'Contributor',
      workMode: p.workMode || 'Hybrid',
      location: p.location || 'Pan-India',
      supervisor: 'FutureZar Ops',
      completedHours: 0,
      targetHours: Number(p.assignment?.targetHours || 80),
      rateLabel: `₹${Number(p.hourlyRateInr || 0)}/hr`,
      assignedStatus: p.assignment?.status || p.status || 'ACTIVE',
      description: p.instructions || p.description || '',
    }));
  }, [isDemoMode, backendTrainingProjects]);

  const activeTraining = useMemo(() => {
    if (isDemoMode) return DEMO_CANDIDATE_DATA.training;
    const t = backendTrainingProjects?.trainings?.[0];
    if (!t) {
      return {
        completedHours: 0,
        targetHours: 50,
        assessmentScore: 'Pending',
        modules: [],
      };
    }
    return {
      completedHours: Number(t.completedHours || 0),
      targetHours: Number(t.targetHours || 50),
      assessmentScore: t.assessmentScore !== null && t.assessmentScore !== undefined ? `${t.assessmentScore}%` : t.status || 'Pending',
      modules: [
        {
          id: t.programId,
          title: t.programTitle || 'Assigned SOP Training Program',
          durationHours: Number(t.targetHours || 50),
          mandatory: true,
          status: t.status || 'IN_PROGRESS',
          progress: Math.min(100, Math.round((Number(t.completedHours || 0) / Math.max(1, Number(t.targetHours || 50))) * 100)),
        },
      ],
    };
  }, [isDemoMode, backendTrainingProjects]);

  const activeLifecycle =
    isDevDemoAllowed && isDemoActive
      ? lifecycleState
      : emulatorProfile?.lifecycleState || 'Registration Pending';

  const permissions = useMemo(
    () => getCandidatePermissions(activeLifecycle),
    [activeLifecycle]
  );

  const activeStatusHistory =
    isDevDemoAllowed && isDemoActive ? demoStatusHistory : backendHistory;

  const activeReconciliationSummary =
    isDevDemoAllowed && isDemoActive
      ? DEMO_CANDIDATE_DATA.reconciliationSummary
      : backendReporting?.summaries?.[0] || null;

  const activeDailyPaymentLedger =
    isDevDemoAllowed && isDemoActive
      ? DEMO_CANDIDATE_DATA.dailyPaymentLedger
      : backendReporting?.dailyPaymentLedger || [];

  const activeProfile = useMemo(() => {
    if (isAuthenticated && user && !(isDevDemoAllowed && isDemoActive)) {
      const joinedRaw = emulatorProfile?.createdAt;
      const joinedDate = joinedRaw?.toDate
        ? joinedRaw.toDate().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : typeof joinedRaw === 'string'
          ? joinedRaw
          : 'Active';
      return {
        candidateId: emulatorProfile?.candidateId || emulatorProfile?.candidateCode || user.uid.slice(0, 12),
        fullName: emulatorProfile?.fullName || user.displayName || user.email?.split('@')[0] || 'Candidate',
        email: user.email || '',
        mobile: emulatorProfile?.mobile || '',
        state: emulatorProfile?.state || '',
        city: emulatorProfile?.city || '',
        pinCode: emulatorProfile?.pinCode || '',
        education: emulatorProfile?.education || '',
        workPreference: emulatorProfile?.workPreference || '',
        preferredIndustry: emulatorProfile?.preferredIndustry || '',
        recordingDevice: emulatorProfile?.recordingDevice || null,
        joinedDate,
      };
    }
    return demoProfile;
  }, [isAuthenticated, user, emulatorProfile, demoProfile, isDevDemoAllowed, isDemoActive]);

  const activeKyc = useMemo(() => {
    if (isDemoMode) return DEMO_CANDIDATE_DATA.kyc;
    return {
      documentType: 'Masked Government ID',
      maskedIdNumber:
        backendKycState?.summary?.maskedIdentifier ||
        emulatorPrivate?.maskedIdNumber ||
        'Not submitted',
      submittedAt: backendKycState?.summary?.kycSubmittedAt || '—',
      verifiedBy: backendKycState?.summary?.kycReviewedAt ? 'Compliance Team' : 'Pending',
    };
  }, [isDemoMode, emulatorPrivate, backendKycState]);

  const activeBankUpi = useMemo(() => {
    if (isDemoMode) return DEMO_CANDIDATE_DATA.bankUpi;
    return {
      accountHolderName: backendBankState?.summary?.accountHolderName || activeProfile.fullName,
      bankName: backendBankState?.summary?.bankName || emulatorPrivate?.bankName || 'Not submitted',
      maskedAccountNumber:
        backendBankState?.summary?.maskedAccountNumber ||
        emulatorPrivate?.maskedAccountNumber ||
        'Not submitted',
      ifscCode: backendBankState?.summary?.ifscCode || emulatorPrivate?.ifscCode || '—',
      maskedUpiId: backendBankState?.summary?.maskedUpiId || emulatorPrivate?.maskedUpiId || '—',
    };
  }, [isDemoMode, emulatorPrivate, backendBankState, activeProfile.fullName]);

  const activeWithdrawalRequests = useMemo(() => {
    if (isDemoMode) return withdrawalRequests;
    return (backendWalletState?.withdrawals || []).map((wd) => ({
      id: wd.withdrawalId || wd.id,
      requestedOn: wd.requestedAt || '—',
      amount: Number(wd.amountInr || 0),
      destination: activeBankUpi.maskedAccountNumber || 'Verified Bank Vault',
      reference: wd.paymentReference || 'Pending',
      status: wd.status || 'REQUESTED',
    }));
  }, [isDemoMode, withdrawalRequests, backendWalletState, activeBankUpi]);

  const navGroups = useMemo(
    () => [
      {
        title: 'OVERVIEW',
        items: [
          { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
          { id: 'profile', label: 'My Profile', icon: User },
        ],
      },
      {
        title: 'ONBOARDING & COMPLIANCE',
        items: [
          { id: 'kyc', label: 'KYC Verification', icon: ShieldCheck },
          { id: 'bank', label: 'Bank / UPI Details', icon: Landmark },
          { id: 'agreement', label: 'My Agreement', icon: FileSignature },
        ],
      },
      {
        title: 'TRAINING & EXECUTION',
        items: [
          { id: 'training', label: 'Training Dashboard', icon: GraduationCap },
          { id: 'projects', label: 'My Projects', icon: Briefcase },
          { id: 'recording-app', label: 'Recording App Access', icon: Smartphone },
          { id: 'tutorials', label: 'Tutorials & Guides', icon: BookOpen },
        ],
      },
      {
        title: 'WORK REPORTS',
        items: [
          { id: 'daily-reports', label: 'Daily Work Reports', icon: ClipboardList },
          { id: 'weekly-reports', label: 'Weekly Work Reports', icon: CalendarCheck },
        ],
      },
      {
        title: 'FINANCE (READ-ONLY)',
        items: [
          { id: 'earnings', label: 'My Earnings', icon: IndianRupee },
          { id: 'wallet', label: 'Wallet', icon: Wallet },
          { id: 'withdrawals', label: 'Withdrawal Requests', icon: ArrowDownToLine },
        ],
      },
      {
        title: 'SUPPORT & APP',
        items: [
          {
            id: 'notifications',
            label: 'Notifications',
            icon: Bell,
            badge: unreadCount > 0 ? String(unreadCount) : undefined,
          },
          { id: 'support', label: 'Help & Support', icon: HelpCircle },
          { id: 'app-download', label: 'App Download', icon: Download },
        ],
      },
    ],
    [unreadCount]
  );

  const handleSelectTab = (tabId) => {
    const nextPath = TAB_TO_ROUTE[tabId] || '/candidate/dashboard';
    navigate(nextPath);
  };

  return (
    <DashboardShell
      roleId="candidate"
      roleLabel="Candidate Portal"
      userProfile={{
        name: activeProfile.fullName,
        subtitle: activeProfile.candidateId,
        email: activeProfile.email,
      }}
      navGroups={navGroups}
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      notifications={notifications}
    >
      {/* Development-Only Demo Lifecycle Switcher (compiled out in production builds) */}
      {isDevDemoAllowed && isDemoActive && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-[#FF8A35]/35 bg-orange-50/90 px-4 py-3 text-xs text-[#16324F] lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-2.5 sm:items-center">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FF8A35] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
              <FlaskConical className="h-3 w-3" /> DEV DEMO CANDIDATE
            </span>
            <span className="text-[#16324F]/90">
              Synthetic local dataset only (disabled in production builds). Test lifecycle gating below:
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="dev-lifecycle-select" className="font-semibold text-[#16324F]">
              Lifecycle State:
            </label>
            <select
              id="dev-lifecycle-select"
              value={lifecycleState}
              onChange={(e) => setLifecycleState(e.target.value)}
              className="rounded-lg border border-[#FF8A35]/40 bg-white px-2.5 py-1 text-xs font-semibold text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              {CANDIDATE_LIFECYCLE_STATES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                exitDemoMode();
                navigate('/login');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              <LogOut className="h-3.5 w-3.5" /> Exit Demo
            </button>
          </div>
        </div>
      )}

      {/* Live Backend Loading / Error / Permission-Denied / Empty States */}
      {!(isDevDemoAllowed && isDemoActive) && backendLoading && (
        <div
          className="mb-6 flex items-center gap-3 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-4 py-3 text-xs font-semibold text-[#16324F]"
          aria-busy="true"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
          <span>Loading your verified candidate profile and lifecycle history...</span>
        </div>
      )}

      {!(isDevDemoAllowed && isDemoActive) && !backendLoading && backendError && (
        <div
          className={`mb-6 flex flex-col gap-3 rounded-2xl border px-4 py-3.5 text-xs sm:flex-row sm:items-center sm:justify-between ${
            backendError.code === 'permission-denied'
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
          role="alert"
        >
          <div className="flex items-start gap-2.5">
            {backendError.code === 'permission-denied' ? (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <div>
              <div className="font-bold">
                {backendError.code === 'permission-denied'
                  ? 'Backend Access Restricted (Security Policy Active)'
                  : 'Unable to Load Candidate Profile'}
              </div>
              <p className="mt-0.5 opacity-90">{backendError.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-current/20 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      )}

      {!(isDevDemoAllowed && isDemoActive) && !backendLoading && !backendError && !profileExists && (
        <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF]/60 px-4 py-3.5 text-xs text-[#16324F] sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="font-bold">Candidate Profile Not Initialized Yet</div>
            <p className="mt-0.5 text-[#64748B]">
              Your account is authenticated, but your backend candidate profile document has not been provisioned yet.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/candidate/profile')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#159BD7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1286ba]"
          >
            View Profile
          </button>
        </div>
      )}

      {/* Render Active Candidate Portal Section (17 Total Sections) */}
      {activeTab === 'overview' && (
        <CandidateOverviewSection
          profile={activeProfile}
          metrics={activeMetrics}
          permissions={permissions}
          notifications={activeNotifications}
          statusHistory={activeStatusHistory}
          historyLoading={backendLoading}
          reconciliationSummary={activeReconciliationSummary}
          earningsChart={isDemoMode ? DEMO_CANDIDATE_DATA.earningsChart : []}
          isDemoActive={isDemoMode}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'profile' && (
        <CandidateProfileSection
          profile={activeProfile}
          permissions={permissions}
          statusHistory={activeStatusHistory}
          loading={backendLoading}
          profileEmpty={!(isDevDemoAllowed && isDemoActive) && !profileExists}
          authUid={user?.uid || null}
          isDemoActive={isDevDemoAllowed && isDemoActive}
          onProfileSaved={(updated) => {
            if (isDevDemoAllowed && isDemoActive) {
              setDemoProfile(updated);
            } else {
              setEmulatorProfile((prev) => ({ ...(prev || {}), ...updated }));
            }
          }}
        />
      )}

      {activeTab === 'kyc' && (
        <CandidateKycSection
          kyc={activeKyc}
          backendKycState={backendKycState}
          isDemoActive={isDevDemoAllowed && isDemoActive}
          permissions={permissions}
          kycDraftSubmitted={kycDraftSubmitted}
          onSubmitKycDraft={() => setKycDraftSubmitted(true)}
          onKycUpdated={() => setReloadNonce((n) => n + 1)}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'bank' && (
        <CandidateBankSection
          bankUpi={activeBankUpi}
          backendBankState={backendBankState}
          isDemoActive={isDevDemoAllowed && isDemoActive}
          permissions={permissions}
          bankDraftSaved={bankDraftSaved}
          onSaveBankDraft={() => setBankDraftSaved(true)}
          onBankUpdated={() => setReloadNonce((n) => n + 1)}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'agreement' && (
        <CandidateAgreementSection
          agreement={DEMO_CANDIDATE_DATA.agreement}
          backendAgreementState={backendAgreementState}
          isDemoActive={isDevDemoAllowed && isDemoActive}
          permissions={permissions}
          agreementSignedDemo={agreementSignedDemo}
          onAcceptAgreementDemo={() => setAgreementSignedDemo(true)}
          onAgreementUpdated={() => setReloadNonce((n) => n + 1)}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'training' && (
        <CandidateTrainingSection
          training={activeTraining}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'projects' && (
        <CandidateProjectsSection
          projects={activeProjects}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'recording-app' && (
        <CandidateRecordingAppSection
          recordingApp={DEMO_CANDIDATE_DATA.recordingApp}
          profile={activeProfile}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'tutorials' && (
        <CandidateTutorialsSection
          tutorials={DEMO_CANDIDATE_DATA.tutorials}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'daily-reports' && (
        <CandidateDailyReportsSection
          dailyReports={isDemoMode ? dailyReports : []}
          metrics={activeMetrics}
          permissions={permissions}
          onAddDailyReport={addDailyReport}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'weekly-reports' && (
        <CandidateWeeklyReportsSection
          weeklyReports={isDemoMode ? DEMO_CANDIDATE_DATA.weeklyReports : []}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'earnings' && (
        <CandidateEarningsSection
          metrics={activeMetrics}
          reconciliationSummary={activeReconciliationSummary}
          earningsChart={isDemoMode ? DEMO_CANDIDATE_DATA.earningsChart : []}
          weeklyReports={isDemoMode ? DEMO_CANDIDATE_DATA.weeklyReports : []}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'wallet' && (
        <CandidateWalletSection
          metrics={activeMetrics}
          reconciliationSummary={activeReconciliationSummary}
          dailyPaymentLedger={activeDailyPaymentLedger}
          walletLedger={activeWalletLedger}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'withdrawals' && (
        <CandidateWithdrawalsSection
          metrics={activeMetrics}
          bankUpi={activeBankUpi}
          withdrawalRequests={activeWithdrawalRequests}
          permissions={permissions}
          isDemoActive={isDemoMode}
          onAddWithdrawalRequest={(req) => {
            if (isDemoMode) {
              addWithdrawalRequest(req);
            } else {
              setReloadNonce((n) => n + 1);
            }
          }}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'notifications' && (
        <CandidateNotificationsSection
          notifications={activeNotifications}
          onMarkAllRead={async () => {
            if (isDemoMode) {
              markAllNotificationsRead();
            } else {
              await callMarkNotificationsRead().catch(() => {});
              setReloadNonce((n) => n + 1);
            }
          }}
        />
      )}

      {activeTab === 'support' && (
        <CandidateSupportSection
          supportTickets={activeSupportTickets}
          isDemoActive={isDemoMode}
          onAddSupportTicket={(tkt) => {
            if (isDemoMode) {
              addSupportTicket(tkt);
            } else {
              setReloadNonce((n) => n + 1);
            }
          }}
        />
      )}

      {activeTab === 'app-download' && (
        <CandidateAppDownloadSection
          appDownloads={DEMO_CANDIDATE_DATA.appDownloads}
          profile={activeProfile}
          permissions={permissions}
          onNavigate={navigate}
        />
      )}
    </DashboardShell>
  );
}
