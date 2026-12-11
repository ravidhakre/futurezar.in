import React, { createContext, useContext, useMemo, useState } from 'react';
import { CANDIDATE_LIFECYCLE_STATES } from '../data/candidateLifecycle';
import { DEMO_CANDIDATE_DATA } from '../services/candidateService';

/**
 * STRICT PRODUCTION GUARD:
 * Vite statically replaces `import.meta.env.DEV` with `false` in production builds.
 * Demo mode is hard-disabled in production builds — zero client-side auth bypass possible.
 */
export const IS_DEV_DEMO_ALLOWED = import.meta.env.DEV === true;

const STORAGE_KEY = 'fz_dev_demo_candidate_active';

const DemoCandidateContext = createContext(null);

export function DemoCandidateProvider({ children }) {
  const [demoActive, setDemoActive] = useState(() => {
    if (!IS_DEV_DEMO_ALLOWED || typeof window === 'undefined') return false;
    return window.sessionStorage.getItem(STORAGE_KEY) === 'true';
  });

  const [lifecycleState, setLifecycleState] = useState(DEMO_CANDIDATE_DATA.defaultLifecycleState);
  const [statusHistory, setStatusHistory] = useState(DEMO_CANDIDATE_DATA.statusHistory || []);
  const [profile, setProfile] = useState(DEMO_CANDIDATE_DATA.profile);
  const [dailyReports, setDailyReports] = useState(DEMO_CANDIDATE_DATA.dailyReports);
  const [withdrawalRequests, setWithdrawalRequests] = useState(DEMO_CANDIDATE_DATA.withdrawalRequests);
  const [notifications, setNotifications] = useState(DEMO_CANDIDATE_DATA.notifications);
  const [supportTickets, setSupportTickets] = useState(DEMO_CANDIDATE_DATA.supportTickets);
  const [kycDraftSubmitted, setKycDraftSubmitted] = useState(false);
  const [bankDraftSaved, setBankDraftSaved] = useState(false);
  const [agreementSignedDemo, setAgreementSignedDemo] = useState(false);

  const activateDemoMode = (initialState = DEMO_CANDIDATE_DATA.defaultLifecycleState) => {
    if (!IS_DEV_DEMO_ALLOWED) return;
    if (CANDIDATE_LIFECYCLE_STATES.includes(initialState)) {
      setLifecycleState(initialState);
    }
    setDemoActive(true);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(STORAGE_KEY, 'true');
    }
  };

  const exitDemoMode = () => {
    setDemoActive(false);
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  };

  const value = useMemo(
    () => ({
      isDevDemoAllowed: IS_DEV_DEMO_ALLOWED,
      isDemoActive: IS_DEV_DEMO_ALLOWED && demoActive,
      lifecycleState,
      statusHistory,
      setLifecycleState: (next) => {
        if (IS_DEV_DEMO_ALLOWED && CANDIDATE_LIFECYCLE_STATES.includes(next)) {
          setLifecycleState((prev) => {
            if (prev !== next) {
              setStatusHistory((hist) => [
                {
                  id: `HIST-DEMO-${Date.now()}`,
                  candidateId: profile.candidateId,
                  previousStatus: prev,
                  newStatus: next,
                  actorRole: 'dev_demo_switcher',
                  reason: `Simulated DEV lifecycle preview transition from ${prev} to ${next}.`,
                  createdAt: new Date().toISOString(),
                },
                ...hist,
              ]);
            }
            return next;
          });
        }
      },
      profile,
      setProfile,
      dailyReports,
      addDailyReport: (entry) => setDailyReports((prev) => [entry, ...prev]),
      withdrawalRequests,
      addWithdrawalRequest: (req) => setWithdrawalRequests((prev) => [req, ...prev]),
      notifications,
      markAllNotificationsRead: () =>
        setNotifications((prev) => prev.map((n) => ({ ...n, unread: false }))),
      supportTickets,
      addSupportTicket: (tkt) => setSupportTickets((prev) => [tkt, ...prev]),
      kycDraftSubmitted,
      setKycDraftSubmitted,
      bankDraftSaved,
      setBankDraftSaved,
      agreementSignedDemo,
      setAgreementSignedDemo,
      activateDemoMode,
      exitDemoMode,
    }),
    [
      demoActive,
      lifecycleState,
      statusHistory,
      profile,
      dailyReports,
      withdrawalRequests,
      notifications,
      supportTickets,
      kycDraftSubmitted,
      bankDraftSaved,
      agreementSignedDemo,
    ]
  );

  return <DemoCandidateContext.Provider value={value}>{children}</DemoCandidateContext.Provider>;
}

export function useDemoCandidate() {
  const ctx = useContext(DemoCandidateContext);
  if (!ctx) {
    throw new Error('useDemoCandidate must be used inside DemoCandidateProvider');
  }
  return ctx;
}
