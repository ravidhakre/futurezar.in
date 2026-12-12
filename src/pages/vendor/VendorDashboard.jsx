import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  FileBarChart2,
  IndianRupee,
  LayoutDashboard,
  Loader2,
  RefreshCw,
  User,
  Users,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuth } from '../../context/AuthContext';
import {
  computeVendorOverviewMetrics,
  fetchVendorPortalBundle,
} from '../../services/vendorPortalService';

import VendorOverviewSection from './sections/VendorOverviewSection';
import VendorTeamSection from './sections/VendorTeamSection';
import VendorWorkSection from './sections/VendorWorkSection';
import VendorEarningsAndReportsSection from './sections/VendorEarningsAndReportsSection';
import VendorProfileSection from './sections/VendorProfileSection';

export const VENDOR_NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'team', label: 'My Team', icon: Users },
  { id: 'work', label: 'Work Management', icon: Briefcase },
  { id: 'earnings', label: 'Team Earnings', icon: IndianRupee },
  { id: 'reports', label: 'Reports', icon: FileBarChart2 },
  { id: 'profile', label: 'My Profile', icon: User },
];

const VENDOR_PROFILE_MENU = [
  { label: 'My Profile', icon: User, tabId: 'profile' },
  { label: 'My Team', icon: Users, tabId: 'team' },
  { label: 'Team Earnings', icon: IndianRupee, tabId: 'earnings' },
];

export default function VendorDashboard() {
  useDocumentTitle('Vendor Partner Portal');
  const { user, isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [toast, setToast] = useState('');

  const [bundle, setBundle] = useState({
    profile: null,
    teamMembers: [],
    tasks: [],
    projectAssignments: [],
    workReports: [],
  });

  const notify = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 5000);
  }, []);

  const loadBundle = useCallback(async () => {
    if (!isAuthenticated || !user?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMessage('');
    try {
      const res = await fetchVendorPortalBundle(user.uid);
      if (res.ok) {
        setBundle({
          profile: res.profile,
          teamMembers: res.teamMembers,
          tasks: res.tasks,
          projectAssignments: res.projectAssignments,
          workReports: res.workReports,
        });
      } else {
        setErrorMessage(res.errorMessage || 'Unable to load Vendor Portal records.');
      }
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to load Vendor Portal records.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, user?.uid]);

  useEffect(() => {
    loadBundle();
  }, [loadBundle]);

  const activeProfile = useMemo(() => {
    const p = bundle.profile || {};
    return {
      id: p.id || user?.uid?.slice(0, 10) || 'VENDOR',
      businessName: p.businessName || user?.displayName || 'Vendor Partner',
      ownerName: p.ownerName || user?.displayName || 'Vendor Coordinator',
      email: user?.email || p.email || '',
      mobile: p.mobile || '',
      state: p.state || '',
      city: p.city || '',
      businessType: p.businessType || 'Workforce Agency',
      gstNumber: p.gstNumber || '',
      teamSize: p.teamSize || String(bundle.teamMembers.length),
      industryExperience: p.industryExperience || '',
    };
  }, [bundle.profile, bundle.teamMembers.length, user]);

  const metrics = useMemo(
    () =>
      computeVendorOverviewMetrics({
        teamMembers: bundle.teamMembers,
        tasks: bundle.tasks,
        workReports: bundle.workReports,
      }),
    [bundle.teamMembers, bundle.tasks, bundle.workReports]
  );

  const navGroups = useMemo(
    () => [
      {
        title: 'VENDOR PORTAL',
        items: VENDOR_NAV_ITEMS.map((item) => ({
          ...item,
          badge: item.id === 'team' && bundle.teamMembers.length > 0 ? String(bundle.teamMembers.length) : undefined,
        })),
      },
    ],
    [bundle.teamMembers.length]
  );

  return (
    <DashboardShell
      roleId="vendor"
      roleLabel="Vendor Partner Portal"
      userProfile={{
        name: activeProfile.ownerName,
        subtitle: activeProfile.businessName,
        email: activeProfile.email,
      }}
      navGroups={navGroups}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      profileMenuItems={VENDOR_PROFILE_MENU}
      notifications={[]}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-3 text-xs font-semibold text-[#16324F]">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="font-bold underline">
            Dismiss
          </button>
        </div>
      )}

      {loading && (
        <div
          className="mb-5 flex items-center gap-2.5 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-4 py-3 text-xs font-semibold text-[#16324F]"
          aria-busy="true"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
          <span>Syncing your tenant-isolated vendor team, work tasks, and earnings from Cloud Firestore...</span>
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

      {activeTab === 'dashboard' && (
        <VendorOverviewSection
          profile={activeProfile}
          metrics={metrics}
          teamMembers={bundle.teamMembers}
          tasks={bundle.tasks}
          workReports={bundle.workReports}
          loading={loading}
          onRefresh={loadBundle}
          onNavigateTab={setActiveTab}
        />
      )}

      {activeTab === 'team' && (
        <VendorTeamSection
          vendorUid={user?.uid || null}
          teamMembers={bundle.teamMembers}
          tasks={bundle.tasks}
          workReports={bundle.workReports}
          onRefresh={loadBundle}
          onNotify={notify}
        />
      )}

      {activeTab === 'work' && (
        <VendorWorkSection
          vendorUid={user?.uid || null}
          teamMembers={bundle.teamMembers}
          tasks={bundle.tasks}
          projectAssignments={bundle.projectAssignments}
          onRefresh={loadBundle}
          onNotify={notify}
        />
      )}

      {activeTab === 'earnings' && (
        <VendorEarningsAndReportsSection
          mode="earnings"
          teamMembers={bundle.teamMembers}
          workReports={bundle.workReports}
        />
      )}

      {activeTab === 'reports' && (
        <VendorEarningsAndReportsSection
          mode="reports"
          teamMembers={bundle.teamMembers}
          workReports={bundle.workReports}
        />
      )}

      {activeTab === 'profile' && (
        <VendorProfileSection
          vendorUid={user?.uid || null}
          profile={activeProfile}
          onSaved={loadBundle}
        />
      )}
    </DashboardShell>
  );
}
