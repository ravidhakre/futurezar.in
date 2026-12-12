import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  FileBarChart2,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  User,
  Wallet,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { getCandidatePermissions } from '../../data/candidateLifecycle';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import {
  computeCandidateDashboardMetrics,
  fetchCandidatePortalBundle,
} from '../../services/candidatePortalSparkService';

import CandidateSimplifiedOverview from './sections/CandidateSimplifiedOverview';
import CandidateReportsPage from './sections/CandidateReportsPage';
import CandidateWalletPage from './sections/CandidateWalletPage';
import CandidateSimplifiedProfile from './sections/CandidateSimplifiedProfile';

/**
 * Simplified Candidate Portal Navigation (4 Core Sections)
 * Legacy routes remain mapped cleanly so existing links/bookmarks never 404
 * while hiding Aadhaar, KYC, Training, and unused candidate-facing screens.
 */
export const CANDIDATE_PRIMARY_NAV = [
  { id: 'overview', path: '/candidate/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'reports', path: '/candidate/reports', label: 'Reports', icon: FileBarChart2 },
  { id: 'wallet', path: '/candidate/wallet', label: 'Wallet', icon: Wallet },
  { id: 'profile', path: '/candidate/profile', label: 'My Profile', icon: User },
];

export const CANDIDATE_ROUTE_MAP = {
  '/candidate/dashboard': 'overview',
  '/candidate/reports': 'reports',
  '/candidate/wallet': 'wallet',
  '/candidate/profile': 'profile',
  // Legacy path fallbacks -> mapped cleanly into the 4 core sections
  '/candidate/daily-reports': 'reports',
  '/candidate/weekly-reports': 'reports',
  '/candidate/earnings': 'wallet',
  '/candidate/withdrawals': 'wallet',
  '/candidate/bank': 'profile',
  '/candidate/kyc': 'overview',
  '/candidate/agreement': 'overview',
  '/candidate/training': 'overview',
  '/candidate/projects': 'overview',
  '/candidate/recording-app': 'overview',
  '/candidate/tutorials': 'overview',
  '/candidate/notifications': 'overview',
  '/candidate/support': 'overview',
  '/candidate/app-download': 'overview',
};

const TAB_TO_ROUTE = {
  overview: '/candidate/dashboard',
  reports: '/candidate/reports',
  wallet: '/candidate/wallet',
  profile: '/candidate/profile',
};

const CANDIDATE_PROFILE_MENU = [
  { label: 'My Profile', icon: User, tabId: 'profile' },
  { label: 'Wallet & Withdrawals', icon: Wallet, tabId: 'wallet' },
  { label: 'Work Reports', icon: FileBarChart2, tabId: 'reports' },
];

export default function CandidatePortal() {
  useDocumentTitle('Candidate Portal');
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();

  const [bundle, setBundle] = useState({
    profileExists: true,
    profile: null,
    payoutProfile: null,
    workReports: [],
    walletAccount: null,
    walletTransactions: [],
    withdrawalRequests: [],
    hasActiveWithdrawalLock: false,
  });
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  const loadBundle = useCallback(async () => {
    if (!isAuthenticated || !user?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const res = await fetchCandidatePortalBundle(user.uid);
      if (res.ok) {
        setBundle({
          profileExists: res.profileExists,
          profile: res.profile,
          payoutProfile: res.payoutProfile,
          workReports: res.workReports,
          walletAccount: res.walletAccount,
          walletTransactions: res.walletTransactions,
          withdrawalRequests: res.withdrawalRequests,
          hasActiveWithdrawalLock: res.hasActiveWithdrawalLock,
        });
      } else {
        setErrorMessage(res.errorMessage || 'Unable to load candidate portal records.');
      }
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to load candidate portal records.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, user?.uid]);

  useEffect(() => {
    loadBundle();
  }, [loadBundle]);

  const activeTab = CANDIDATE_ROUTE_MAP[location.pathname] || 'overview';

  const activeProfile = useMemo(() => {
    const raw = bundle.profile || {};
    const joinedRaw = raw.createdAt;
    const joinedDate = joinedRaw?.toDate
      ? joinedRaw.toDate().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
      : typeof joinedRaw === 'string'
        ? joinedRaw
        : '';

    return {
      candidateId: raw.candidateId || raw.candidateCode || (user?.uid ? `FZ-${user.uid.slice(0, 8).toUpperCase()}` : 'Candidate'),
      fullName: raw.fullName || user?.displayName || user?.email?.split('@')[0] || 'Candidate',
      email: user?.email || raw.email || '',
      mobile: raw.mobile || '',
      state: raw.state || '',
      city: raw.city || '',
      pinCode: raw.pinCode || '',
      education: raw.education || '',
      workPreference: raw.workPreference || '',
      preferredIndustry: raw.preferredIndustry || '',
      recordingDevice: raw.recordingDevice || null,
      lifecycleState: raw.lifecycleState || 'Active',
      accountStatus: raw.accountStatus || raw.lifecycleState || 'Active',
      joinedDate,
    };
  }, [bundle.profile, user]);

  const permissions = useMemo(
    () => getCandidatePermissions(activeProfile.lifecycleState),
    [activeProfile.lifecycleState]
  );

  const metrics = useMemo(
    () =>
      computeCandidateDashboardMetrics({
        workReports: bundle.workReports,
        walletAccount: bundle.walletAccount,
        withdrawalRequests: bundle.withdrawalRequests,
      }),
    [bundle.workReports, bundle.walletAccount, bundle.withdrawalRequests]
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
      notifications={[]}
    >
      {loading && (
        <div
          className="mb-5 flex items-center gap-2.5 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-4 py-3 text-xs font-semibold text-[#16324F]"
          aria-busy="true"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
          <span>Syncing your live work reports, wallet ledger, and profile from Cloud Firestore...</span>
        </div>
      )}

      {!loading && errorMessage && (
        <div
          role="alert"
          className="mb-5 flex flex-col justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-xs text-rose-800 sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={loadBundle}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      )}

      {activeTab === 'overview' && (
        <CandidateSimplifiedOverview
          profile={activeProfile}
          metrics={metrics}
          workReports={bundle.workReports}
          walletTransactions={bundle.walletTransactions}
          withdrawalRequests={bundle.withdrawalRequests}
          payoutProfile={bundle.payoutProfile}
          loading={loading}
          onRefresh={loadBundle}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'reports' && (
        <CandidateReportsPage
          workReports={bundle.workReports}
          loading={loading}
          onRefresh={loadBundle}
        />
      )}

      {activeTab === 'wallet' && (
        <CandidateWalletPage
          authUid={user?.uid || null}
          profile={activeProfile}
          metrics={metrics}
          payoutProfile={bundle.payoutProfile}
          walletTransactions={bundle.walletTransactions}
          withdrawalRequests={bundle.withdrawalRequests}
          hasActiveWithdrawalLock={bundle.hasActiveWithdrawalLock}
          loading={loading}
          onRefresh={loadBundle}
          onNavigate={navigate}
        />
      )}

      {activeTab === 'profile' && (
        <CandidateSimplifiedProfile
          profile={activeProfile}
          payoutProfile={bundle.payoutProfile}
          permissions={permissions}
          loading={loading}
          profileEmpty={!bundle.profileExists}
          authUid={user?.uid || null}
          onProfileSaved={(updated) => {
            setBundle((prev) => ({
              ...prev,
              profile: { ...(prev.profile || {}), ...updated },
            }));
          }}
          onPayoutUpdated={loadBundle}
        />
      )}
    </DashboardShell>
  );
}
