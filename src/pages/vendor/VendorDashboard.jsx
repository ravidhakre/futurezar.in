import React, { useCallback, useMemo, useState } from 'react';
import { collection, doc, limit, query, where } from 'firebase/firestore';
import {
  Briefcase,
  FileBarChart2,
  IndianRupee,
  LayoutDashboard,
  Loader2,
  User,
  Users,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { db } from '../../lib/firebase';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useAuth } from '../../context/AuthContext';
import { sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  computeVendorOverviewMetrics,
  normalizeVendorReport,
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

const INITIAL_VENDOR_DATA = {
  profile: null,
  teamMembersRaw: [],
  tasksRaw: [],
  projectAssignments: [],
  workReports: [],
};

export default function VendorDashboard() {
  useDocumentTitle('Vendor Partner Portal');
  const { user, isAuthenticated } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [toast, setToast] = useState('');

  const notify = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 5000);
  }, []);

  const { data: raw, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !isAuthenticated || !user?.uid) return null;
      const uid = user.uid;
      return {
        profile: { type: 'doc', ref: doc(db, 'vendors', uid) },
        teamMembersRaw: {
          type: 'collection',
          query: query(collection(db, 'vendor_team_members'), where('vendorUid', '==', uid), limit(200)),
          sort: sortByIsoDesc,
        },
        tasksRaw: {
          type: 'collection',
          query: query(collection(db, 'vendor_tasks'), where('vendorUid', '==', uid), limit(250)),
          sort: sortByIsoDesc,
        },
        projectAssignments: {
          type: 'collection',
          query: query(collection(db, 'project_assignments'), where('vendorUid', '==', uid), limit(150)),
        },
        workReports: {
          type: 'collection',
          query: query(collection(db, 'vendor_work_reports'), where('vendorUid', '==', uid), limit(300)),
          map: normalizeVendorReport,
          sort: (items) => [...items].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))),
        },
      };
    },
    INITIAL_VENDOR_DATA,
    [isAuthenticated, user?.uid]
  );

  const teamMembers = useMemo(
    () =>
      (raw.teamMembersRaw || []).map((m) => ({
        ...m,
        emailVerified: Boolean(m.emailVerified),
        phoneVerified: Boolean(m.phoneVerified),
        status: m.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE',
        inviteStatus: m.inviteStatus || 'INVITED',
      })),
    [raw.teamMembersRaw]
  );

  const tasks = useMemo(
    () => (raw.tasksRaw || []).map((t) => ({ ...t, status: t.status || 'Assigned' })),
    [raw.tasksRaw]
  );

  const activeProfile = useMemo(() => {
    const p = raw.profile || {};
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
      teamSize: p.teamSize || String(teamMembers.length),
      industryExperience: p.industryExperience || '',
    };
  }, [raw.profile, teamMembers.length, user]);

  const metrics = useMemo(
    () =>
      computeVendorOverviewMetrics({
        teamMembers,
        tasks,
        workReports: raw.workReports || [],
      }),
    [teamMembers, tasks, raw.workReports]
  );

  const navGroups = useMemo(
    () => [
      {
        title: 'VENDOR PORTAL',
        items: VENDOR_NAV_ITEMS.map((item) => ({
          ...item,
          badge: item.id === 'team' && teamMembers.length > 0 ? String(teamMembers.length) : undefined,
        })),
      },
    ],
    [teamMembers.length]
  );

  const noopRefresh = () => {};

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
      syncStatus={syncStatus}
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
          <span>Connecting live stream for your vendor team, tasks, and earnings...</span>
        </div>
      )}

      {activeTab === 'dashboard' && (
        <VendorOverviewSection
          profile={activeProfile}
          metrics={metrics}
          teamMembers={teamMembers}
          tasks={tasks}
          workReports={raw.workReports || []}
          loading={loading}
          onRefresh={noopRefresh}
          onNavigateTab={setActiveTab}
        />
      )}

      {activeTab === 'team' && (
        <VendorTeamSection
          vendorUid={user?.uid || null}
          teamMembers={teamMembers}
          tasks={tasks}
          workReports={raw.workReports || []}
          onRefresh={noopRefresh}
          onNotify={notify}
        />
      )}

      {activeTab === 'work' && (
        <VendorWorkSection
          vendorUid={user?.uid || null}
          teamMembers={teamMembers}
          tasks={tasks}
          projectAssignments={raw.projectAssignments || []}
          onRefresh={noopRefresh}
          onNotify={notify}
        />
      )}

      {activeTab === 'earnings' && (
        <VendorEarningsAndReportsSection
          mode="earnings"
          teamMembers={teamMembers}
          workReports={raw.workReports || []}
        />
      )}

      {activeTab === 'reports' && (
        <VendorEarningsAndReportsSection
          mode="reports"
          teamMembers={teamMembers}
          workReports={raw.workReports || []}
        />
      )}

      {activeTab === 'profile' && (
        <VendorProfileSection
          vendorUid={user?.uid || null}
          profile={activeProfile}
          onSaved={noopRefresh}
        />
      )}
    </DashboardShell>
  );
}
