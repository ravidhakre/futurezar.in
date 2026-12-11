import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  History,
  LayoutDashboard,
  Lock,
  PhoneCall,
  UserCheck,
  UserX,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormSelect, FormTextarea } from '../../components/common/FormControls';
import { callGetHrCandidateQueue, callSaveHrCandidateReview } from '../../services/hrAndAdminService';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const NAV_GROUPS = [
  {
    title: 'HR OPERATIONS',
    items: [
      { id: 'overview', label: 'HR Overview', icon: LayoutDashboard },
      { id: 'queue', label: 'Registration Queue', icon: UserCheck },
      { id: 'history', label: 'Verification History', icon: History },
    ],
  },
];

const INITIAL_CANDIDATES = [
  {
    uid: 'demo-cand-hr-1',
    candidateId: 'FZ-CAN-000101',
    fullName: 'Rohan Deshmukh',
    city: 'Pune, Maharashtra',
    industry: 'Household Activities',
    device: 'Samsung Galaxy S24 (Android)',
    lifecycleState: 'Registration Pending',
    contactVerified: false,
    screeningNotes: 'Awaiting initial phone verification and device check.',
  },
  {
    uid: 'demo-cand-hr-2',
    candidateId: 'FZ-CAN-000102',
    fullName: 'Sneha Iyer',
    city: 'Bengaluru, Karnataka',
    industry: 'Retail & Commerce',
    device: 'iPhone 15 (iPhone)',
    lifecycleState: 'HR Verification',
    contactVerified: true,
    screeningNotes: 'Phone screening completed; eligible to advance to KYC Pending.',
  },
];

export default function HrDashboard() {
  useDocumentTitle('HR Screening Portal');
  const { user, role } = useAuth();
  const isHrLive = Boolean(user && ['hr', 'admin', 'super_admin'].includes(role || ''));

  const [activeTab, setActiveTab] = useState('overview');
  const [candidates, setCandidates] = useState(import.meta.env.DEV ? INITIAL_CANDIDATES : []);
  const [history, setHistory] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'HR-H-01',
            candidateId: 'FZ-CAN-000102',
            previousStatus: 'Registration Pending',
            newStatus: 'HR Verification',
            reason: 'Initial registration profile verified on screening call.',
            timestamp: 'Today',
          },
        ]
      : []
  );
  const [selected, setSelected] = useState(null);
  const [notes, setNotes] = useState('');
  const [contactVerified, setContactVerified] = useState(false);
  const [nextState, setNextState] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isHrLive) return;
    let active = true;
    callGetHrCandidateQueue()
      .then((res) => {
        if (!active || !res?.ok) return;
        if (Array.isArray(res.candidates)) {
          setCandidates(
            res.candidates.map((c) => ({
              ...c,
              city: `${c.city || ''}${c.state ? `, ${c.state}` : ''}`,
              industry: c.preferredIndustry || 'General',
              device: c.recordingDevice
                ? `${c.recordingDevice.brand || ''} ${c.recordingDevice.model || c.recordingDevice.customModel || ''}`.trim()
                : 'Not specified',
            }))
          );
        }
        if (Array.isArray(res.verificationHistory)) {
          setHistory(
            res.verificationHistory.map((h) => ({
              id: h.id,
              candidateId: h.candidateId || h.candidateUid,
              previousStatus: h.previousStatus || '—',
              newStatus: h.newStatus || '—',
              reason: h.reason || '—',
              timestamp: h.createdAt || '—',
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isHrLive]);

  const openReview = (row) => {
    setSelected(row);
    setNotes(row.screeningNotes || '');
    setContactVerified(Boolean(row.contactVerified));
    setNextState('');
  };

  const handleSaveReview = async (e) => {
    e.preventDefault();
    if (!selected || notes.trim().length < 5) return;
    setBusy(true);
    try {
      let saveRes = null;
      if (isHrLive || !import.meta.env.DEV) {
        saveRes = await callSaveHrCandidateReview({
          candidateUid: selected.uid,
          screeningNotes: notes.trim(),
          contactVerified,
          nextLifecycleState: nextState || undefined,
        });
      }
      const prevStatus = selected.lifecycleState;
      const appliedStatus = saveRes?.savedNotesOnly ? prevStatus : nextState || prevStatus;
      setCandidates((prev) =>
        prev.map((c) =>
          c.uid === selected.uid
            ? {
                ...c,
                screeningNotes: notes.trim(),
                contactVerified,
                onboardingStage: contactVerified ? 'Contact Verified' : 'Screening In Progress',
                lifecycleState: appliedStatus,
              }
            : c
        )
      );
      if (appliedStatus !== prevStatus) {
        setHistory((prev) => [
          {
            id: `HR-H-0${prev.length + 1}`,
            candidateId: selected.candidateId,
            previousStatus: prevStatus,
            newStatus: appliedStatus,
            reason: notes.trim(),
            timestamp: 'Just now',
          },
          ...prev,
        ]);
      }
      setToast(
        saveRes?.savedNotesOnly
          ? `HR screening notes saved to Cloud Firestore for ${selected.fullName}.`
          : `HR screening updated for ${selected.fullName} (${appliedStatus}).`
      );
      setSelected(null);
    } catch (err) {
      setToast(err?.message || 'Unable to save HR review.');
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'candidateId', label: 'Candidate ID' },
    { key: 'fullName', label: 'Name', render: (r) => <span className="font-semibold text-[#16324F]">{r.fullName}</span> },
    { key: 'city', label: 'Location' },
    { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
    { key: 'device', label: 'Recording Device' },
    {
      key: 'contactVerified',
      label: 'Contact',
      render: (r) => <Badge variant={r.contactVerified ? 'success' : 'neutral'}>{r.contactVerified ? 'Verified' : 'Pending'}</Badge>,
    },
    { key: 'lifecycleState', label: 'Lifecycle', render: (r) => <Badge autoStatus>{r.lifecycleState}</Badge> },
    {
      key: 'action',
      label: 'Review',
      align: 'right',
      render: (r) => (
        <Button size="sm" variant="primary" onClick={() => openReview(r)}>
          Review
        </Button>
      ),
    },
  ];

  return (
    <DashboardShell
      roleId="hr"
      roleLabel="HR Screening Portal"
      userProfile={{
        name: user?.displayName || 'HR Coordinator',
        subtitle: 'Talent Screening & Onboarding',
        email: user?.email || 'hr@futurezar.ai',
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      notifications={[]}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="text-xs font-bold underline">Dismiss</button>
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 px-4 py-3 text-xs text-[#16324F]">
        <div className="flex items-center gap-2 font-semibold">
          <Lock className="h-4 w-4 text-[#159BD7]" />
          <span>
            Least-Privilege HR Scope: HR manages registration screening, phone verification, and HR-permitted transitions only. Unmasked KYC documents, bank accounts, and financial ledgers are strictly restricted.
          </span>
        </div>
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Registration Pending" value={candidates.filter((c) => c.lifecycleState === 'Registration Pending').length} subtitle="New applicants" tone="orange" icon={Clock} />
            <KpiCard label="In HR Verification" value={candidates.filter((c) => c.lifecycleState === 'HR Verification').length} subtitle="Active phone checks" tone="sky" icon={PhoneCall} />
            <KpiCard label="Advanced to KYC" value={candidates.filter((c) => c.lifecycleState === 'KYC Pending').length} subtitle="Ready for compliance" tone="emerald" icon={CheckCircle2} />
            <KpiCard label="Rejected in Screening" value={candidates.filter((c) => c.lifecycleState === 'Rejected').length} subtitle="With mandatory reason" tone="navy" icon={UserX} />
          </div>

          <DataTable columns={columns} data={candidates} searchableKeys={['candidateId', 'fullName', 'city', 'industry']} filterKey="lifecycleState" />
        </div>
      )}

      {activeTab === 'queue' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Candidate Registration Queue</h1>
          <DataTable columns={columns} data={candidates} searchableKeys={['candidateId', 'fullName', 'city', 'industry']} filterKey="lifecycleState" />
        </div>
      )}

      {activeTab === 'history' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">HR Verification History</h1>
          <DataTable
            columns={[
              { key: 'id', label: 'Log ID' },
              { key: 'candidateId', label: 'Candidate ID' },
              { key: 'previousStatus', label: 'Previous Status' },
              { key: 'newStatus', label: 'New Status', render: (r) => <Badge autoStatus>{r.newStatus}</Badge> },
              { key: 'reason', label: 'Screening Reason' },
              { key: 'timestamp', label: 'Recorded' },
            ]}
            data={history}
            searchableKeys={['candidateId', 'reason', 'newStatus']}
          />
        </div>
      )}

      <Modal
        isOpen={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `HR Review — ${selected.fullName}` : ''}
        subtitle={selected ? `${selected.candidateId} • Current Lifecycle: ${selected.lifecycleState}` : ''}
      >
        {selected && (
          <form onSubmit={handleSaveReview} className="space-y-4">
            <label className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-sm font-medium text-[#16324F]">
              <input
                type="checkbox"
                checked={contactVerified}
                onChange={(e) => setContactVerified(e.target.checked)}
                className="h-4 w-4 rounded border-[#159BD7]"
              />
              <span>Candidate mobile contact &amp; recording device availability verified</span>
            </label>

            <FormSelect
              label="HR-Permitted Lifecycle Transition"
              value={nextState}
              onChange={(e) => setNextState(e.target.value)}
              options={[
                { value: '', label: 'Keep current state (save notes only)' },
                { value: 'HR Verification', label: 'Move to HR Verification' },
                { value: 'KYC Pending', label: 'Advance to KYC Pending' },
                { value: 'Rejected', label: 'Reject (Mandatory reason required)' },
              ]}
            />

            <FormTextarea
              label="HR Screening Notes / Reason (min 5 chars)"
              required
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Document call outcome, availability, or rejection reason..."
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSelected(null)}>Cancel</Button>
              <Button type="submit" variant="cta" disabled={busy}>
                <ClipboardCheck className="h-4 w-4" /> Save HR Review
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </DashboardShell>
  );
}
