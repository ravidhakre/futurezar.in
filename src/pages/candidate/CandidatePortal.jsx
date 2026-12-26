import React, { Suspense, lazy, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { collection, doc, limit, query, where } from 'firebase/firestore';
import {
  ClipboardList,
  FileBarChart2,
  LayoutDashboard,
  Loader2,
  Smartphone,
  User,
  Wallet,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { getCandidatePermissions } from '../../data/candidateLifecycle';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { serializeSnapshotTimestamp, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  computeCandidateDashboardMetrics,
  maskBankAccountNumber,
  maskPanNumber,
  normalizeWorkReport,
} from '../../services/candidatePortalSparkService';

import CandidateSimplifiedOverview from './sections/CandidateSimplifiedOverview';

// Lazy-loaded Candidate sections — only mount JS chunks when opened
const CandidateRecordingAppPage = lazy(() => import('./sections/CandidateRecordingAppPage'));
const CandidateReportsPage = lazy(() => import('./sections/CandidateReportsPage'));
const CandidateWalletPage = lazy(() => import('./sections/CandidateWalletPage'));
const CandidateSimplifiedProfile = lazy(() => import('./sections/CandidateSimplifiedProfile'));

// Lazy-loaded Phase 2, Phase 3 & Phase 7 modules — mount dataset listeners & MediaRecorder ONLY when opened
const CandidateRecordingTasksPage = lazy(() => import('./sections/CandidateRecordingTasksPage'));
const CandidateTaskInstructionsPage = lazy(() => import('./sections/CandidateTaskInstructionsPage'));
const CandidateTaskRecorderPage = lazy(() => import('./sections/CandidateTaskRecorderPage'));

/**
 * Candidate Portal Navigation (Core Sections + Lazy My Recording Tasks)
 * Live Firestore `onSnapshot()` powered — zero manual refresh required.
 */
export const CANDIDATE_PRIMARY_NAV = [
  { id: 'overview', path: '/candidate/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'recording-app', path: '/candidate/recording-app', label: 'Recording App & Instructions', icon: Smartphone },
  { id: 'recording-tasks', path: '/candidate/tasks', label: 'My Recording Tasks', icon: ClipboardList },
  { id: 'reports', path: '/candidate/reports', label: 'Reports', icon: FileBarChart2 },
  { id: 'wallet', path: '/candidate/wallet', label: 'Wallet', icon: Wallet },
  { id: 'profile', path: '/candidate/profile', label: 'My Profile', icon: User },
];

export const CANDIDATE_ROUTE_MAP = {
  '/candidate/dashboard': 'overview',
  '/candidate/recording-app': 'recording-app',
  '/candidate/tutorials': 'recording-app',
  '/candidate/app-download': 'recording-app',
  '/candidate/tasks': 'recording-tasks',
  '/candidate/recording-tasks': 'recording-tasks',
  '/candidate/reports': 'reports',
  '/candidate/wallet': 'wallet',
  '/candidate/profile': 'profile',
  '/candidate/daily-reports': 'reports',
  '/candidate/weekly-reports': 'reports',
  '/candidate/earnings': 'wallet',
  '/candidate/withdrawals': 'wallet',
  '/candidate/bank': 'profile',
  '/candidate/kyc': 'overview',
  '/candidate/agreement': 'overview',
  '/candidate/training': 'overview',
  '/candidate/projects': 'overview',
  '/candidate/notifications': 'overview',
  '/candidate/support': 'overview',
};

const TAB_TO_ROUTE = {
  overview: '/candidate/dashboard',
  'recording-app': '/candidate/recording-app',
  'recording-tasks': '/candidate/tasks',
  reports: '/candidate/reports',
  wallet: '/candidate/wallet',
  profile: '/candidate/profile',
};

const CANDIDATE_PROFILE_MENU = [
  { label: 'My Profile', icon: User, tabId: 'profile' },
  { label: 'My Recording Tasks', icon: ClipboardList, tabId: 'recording-tasks' },
  { label: 'Recording App & Guides', icon: Smartphone, tabId: 'recording-app' },
  { label: 'Wallet & Withdrawals', icon: Wallet, tabId: 'wallet' },
  { label: 'Work Reports', icon: FileBarChart2, tabId: 'reports' },
];

const INITIAL_CANDIDATE_DATA = {
  profile: null,
  payoutRaw: null,
  workReports: [],
  walletAccount: null,
  walletTransactionsRaw: [],
  withdrawalRequestsRaw: [],
  withdrawalLock: null,
  recordingAppConfig: null,
  publishedInstructions: [],
};

export default function CandidatePortal() {
  useDocumentTitle('Candidate Portal');
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();

  const isTaskRecorderRoute = /^\/candidate\/tasks\/[^/]+\/record\/?$/.test(location.pathname);
  const isProjectTasksRoute = /^\/candidate\/tasks\/project\/[^/]+\/?$/.test(location.pathname);
  const isTaskInstructionsRoute =
    !isTaskRecorderRoute &&
    !isProjectTasksRoute &&
    /^\/candidate\/tasks\/[^/]+\/?$/.test(location.pathname);
  const activeTab =
    isTaskRecorderRoute || isProjectTasksRoute || isTaskInstructionsRoute
      ? 'recording-tasks'
      : CANDIDATE_ROUTE_MAP[location.pathname] || 'overview';

  // Pause non-essential dashboard/wallet/reports listeners during active full-screen video recording
  // so mobile MediaRecorder encoding has zero background Firestore snapshot interference.
  const { data: raw, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !isAuthenticated || !user?.uid) return null;
      const uid = user.uid;
      if (isTaskRecorderRoute) {
        return {
          profile: { type: 'doc', ref: doc(db, 'candidates', uid) },
        };
      }
      return {
        profile: { type: 'doc', ref: doc(db, 'candidates', uid) },
        payoutRaw: { type: 'doc', ref: doc(db, 'candidate_payout_profiles', uid) },
        workReports: {
          type: 'collection',
          query: query(collection(db, 'work_reports'), where('candidateUid', '==', uid), limit(300)),
          map: normalizeWorkReport,
          sort: (items) => [...items].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
        },
        walletAccount: { type: 'doc', ref: doc(db, 'wallet_accounts', uid) },
        walletTransactionsRaw: {
          type: 'collection',
          query: query(collection(db, 'wallet_transactions'), where('candidateUid', '==', uid), limit(250)),
        },
        withdrawalRequestsRaw: {
          type: 'collection',
          query: query(collection(db, 'withdrawal_requests'), where('candidateUid', '==', uid), limit(150)),
        },
        withdrawalLock: { type: 'doc', ref: doc(db, 'withdrawal_locks', uid) },
        recordingAppConfig: { type: 'doc', ref: doc(db, 'recording_app_config', 'current') },
        publishedInstructions: {
          type: 'collection',
          query: query(collection(db, 'recording_instructions'), where('status', '==', 'PUBLISHED'), limit(100)),
          sort: (items) => [...items].sort((a, b) => Number(a.orderIndex || 999) - Number(b.orderIndex || 999)),
        },
      };
    },
    INITIAL_CANDIDATE_DATA,
    [isAuthenticated, user?.uid, isTaskRecorderRoute]
  );

  const payoutProfile = useMemo(() => {
    const p = raw.payoutRaw;
    if (!p) return null;
    return {
      hasPan: Boolean(p.panNumber || p.panMasked),
      panMasked: p.panMasked || maskPanNumber(p.panNumber || ''),
      panConsentAccepted: Boolean(p.panConsentAccepted),
      panUpdatedAt: serializeSnapshotTimestamp(p.panUpdatedAt),
      bankReady: Boolean(p.bankReady && p.maskedAccountNumber && p.ifscCode),
      accountHolderName: p.accountHolderName || '',
      bankName: p.bankName || '',
      maskedAccountNumber: p.maskedAccountNumber || maskBankAccountNumber(p.accountNumber || ''),
      ifscCode: p.ifscCode || '',
      accountType: p.accountType || 'Savings',
      bankConsentAccepted: Boolean(p.bankConsentAccepted),
      bankUpdatedAt: serializeSnapshotTimestamp(p.bankUpdatedAt),
    };
  }, [raw.payoutRaw]);

  const walletTransactions = useMemo(() => {
    return (raw.walletTransactionsRaw || [])
      .map((tx) => {
        const amountInr =
          tx.amountInr !== undefined && tx.amountInr !== null
            ? Number(tx.amountInr) || 0
            : Math.round(Number(tx.amountPaise || 0)) / 100;
        return {
          id: tx.transactionId || tx.id,
          docId: tx.id,
          dateTime: tx.createdAtIso || tx.dateTime || '',
          amountInr,
          type: tx.type || 'Transaction',
          status: tx.status || 'POSTED',
          reference: tx.reference || tx.paymentReference || tx.description || tx.remarks || '—',
          remarks: tx.remarks || tx.description || '',
        };
      })
      .sort((a, b) => String(b.dateTime || '').localeCompare(String(a.dateTime || '')));
  }, [raw.walletTransactionsRaw]);

  const withdrawalRequests = useMemo(() => {
    return (raw.withdrawalRequestsRaw || [])
      .map((wd) => {
        const amountInr =
          wd.amountInr !== undefined && wd.amountInr !== null
            ? Number(wd.amountInr) || 0
            : Math.round(Number(wd.amountPaise || 0)) / 100;
        return {
          id: wd.id,
          candidateUid: wd.candidateUid || user?.uid || '',
          candidateId: wd.candidateId || '',
          candidateName: wd.candidateName || '',
          amountInr,
          amountPaise: Number(wd.amountPaise || Math.round(amountInr * 100)),
          bankName: wd.bankName || '',
          maskedAccountNumber: wd.maskedAccountNumber || '',
          ifscCode: wd.ifscCode || '',
          status: wd.status || 'Requested',
          remarks: wd.remarks || '',
          rejectionReason: wd.rejectionReason || '',
          paymentReference: wd.paymentReference || '',
          requestedAt: serializeSnapshotTimestamp(wd.requestedAt) || wd.createdAtIso || '',
          paidAt: serializeSnapshotTimestamp(wd.paidAt) || '',
        };
      })
      .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
  }, [raw.withdrawalRequestsRaw, user?.uid]);

  const activeProfile = useMemo(() => {
    const p = raw.profile || {};
    const joinedDate = p.createdAtIso
      ? new Date(p.createdAtIso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
      : '';

    return {
      candidateId: p.candidateId || p.candidateCode || (user?.uid ? `FZ-${user.uid.slice(0, 8).toUpperCase()}` : 'Candidate'),
      fullName: p.fullName || user?.displayName || user?.email?.split('@')[0] || 'Candidate',
      email: user?.email || p.email || '',
      mobile: p.mobile || '',
      state: p.state || '',
      city: p.city || '',
      pinCode: p.pinCode || '',
      education: p.education || '',
      workPreference: p.workPreference || '',
      preferredIndustry: p.preferredIndustry || '',
      preferredLanguage: p.preferredLanguage || '',
      recordingDevice: p.recordingDevice || null,
      lifecycleState: p.lifecycleState || 'Active',
      accountStatus: p.workStatus || p.accountStatus || p.lifecycleState || 'Active',
      joinedDate,
    };
  }, [raw.profile, user]);

  const permissions = useMemo(
    () => getCandidatePermissions(activeProfile.lifecycleState),
    [activeProfile.lifecycleState]
  );

  const metrics = useMemo(
    () =>
      computeCandidateDashboardMetrics({
        workReports: raw.workReports || [],
        walletAccount: raw.walletAccount,
        withdrawalRequests,
      }),
    [raw.workReports, raw.walletAccount, withdrawalRequests]
  );

  const navGroups = useMemo(
    () => [
      {
        title: 'CANDIDATE PORTAL',
        items: CANDIDATE_PRIMARY_NAV.map((item) => ({
          id: item.id,
          label: item.label,
          icon: item.icon,
        })),
      },
    ],
    []
  );

  const handleSelectTab = (tabId) => {
    const nextPath = TAB_TO_ROUTE[tabId] || '/candidate/dashboard';
    navigate(nextPath);
  };

  const noopRefresh = () => {};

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
      profileMenuItems={CANDIDATE_PROFILE_MENU}
      syncStatus={syncStatus}
      notifications={[]}
    >
      {loading && (
        <div
          className="mb-5 flex items-center gap-2.5 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-4 py-3 text-xs font-semibold text-[#16324F]"
          aria-busy="true"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
          <span>Connecting live stream for your work reports, wallet ledger, and profile...</span>
        </div>
      )}

      {activeTab === 'overview' && (
        <CandidateSimplifiedOverview
          authUid={user?.uid || null}
          profile={activeProfile}
          metrics={metrics}
          workReports={raw.workReports || []}
          walletTransactions={walletTransactions}
          withdrawalRequests={withdrawalRequests}
          payoutProfile={payoutProfile}
          appConfig={raw.recordingAppConfig}
          instructions={raw.publishedInstructions || []}
          loading={loading}
          onRefresh={noopRefresh}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'recording-app' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Recording App &amp; Guides...</span>
            </div>
          }
        >
          <CandidateRecordingAppPage
            authUid={user?.uid || null}
            profile={activeProfile}
            appConfig={raw.recordingAppConfig}
            instructions={raw.publishedInstructions || []}
            onNavigate={navigate}
          />
        </Suspense>
      )}

      {activeTab === 'recording-tasks' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>
                {isTaskRecorderRoute
                  ? 'Loading Video Recording Studio...'
                  : isTaskInstructionsRoute
                    ? 'Loading Task Instructions...'
                    : 'Loading My Recording Tasks...'}
              </span>
            </div>
          }
        >
          {isTaskRecorderRoute ? (
            <CandidateTaskRecorderPage authUid={user?.uid || null} />
          ) : isTaskInstructionsRoute ? (
            <CandidateTaskInstructionsPage authUid={user?.uid || null} />
          ) : (
            <CandidateRecordingTasksPage authUid={user?.uid || null} />
          )}
        </Suspense>
      )}

      {activeTab === 'reports' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Work Reports...</span>
            </div>
          }
        >
          <CandidateReportsPage
            workReports={raw.workReports || []}
            loading={loading}
            onRefresh={noopRefresh}
          />
        </Suspense>
      )}

      {activeTab === 'wallet' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Wallet &amp; Withdrawals...</span>
            </div>
          }
        >
          <CandidateWalletPage
            authUid={user?.uid || null}
            profile={activeProfile}
            metrics={metrics}
            payoutProfile={payoutProfile}
            walletTransactions={walletTransactions}
            withdrawalRequests={withdrawalRequests}
            hasActiveWithdrawalLock={Boolean(raw.withdrawalLock)}
            loading={loading}
            onRefresh={noopRefresh}
            onNavigate={navigate}
          />
        </Suspense>
      )}

      {activeTab === 'profile' && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Profile &amp; Payout Settings...</span>
            </div>
          }
        >
          <CandidateSimplifiedProfile
            profile={activeProfile}
            payoutProfile={payoutProfile}
            permissions={permissions}
            loading={loading}
            profileEmpty={!loading && !raw.profile}
            authUid={user?.uid || null}
            onProfileSaved={noopRefresh}
            onPayoutUpdated={noopRefresh}
          />
        </Suspense>
      )}
    </DashboardShell>
  );
}
