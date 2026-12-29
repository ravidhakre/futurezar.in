import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileBarChart2,
  LayoutDashboard,
  Lock,
  MailPlus,
  PlayCircle,
  UserCheck,
} from 'lucide-react';
import { collection, limit, query, where } from 'firebase/firestore';
import DashboardShell from '../../components/layout/DashboardShell';
import { KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormSelect, FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { normalizeRole } from '../../lib/roleRouting';
import { sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  CANDIDATE_WORK_STATUSES,
  updateAssignedCandidateWorkStatus,
  updateAssignedTaskProgress,
} from '../../services/superAdminService';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const StaffInvitationsWorkspace = lazy(() =>
  import('../superadmin/StaffAndRolesPanel').then((m) => ({ default: m.StaffInvitationsWorkspace }))
);

const BASE_NAV_ITEMS = [
  { id: 'overview', label: 'My Assigned Candidates', icon: LayoutDashboard },
  { id: 'tasks', label: 'Assigned Tasks', icon: ClipboardList },
  { id: 'history', label: 'Assignment History', icon: FileBarChart2 },
];

const INITIAL_DATA = {
  hrCandidates: [],
  staffCandidates: [],
  tasks: [],
  history: [],
};

export default function HrDashboard() {
  useDocumentTitle('HR Executive Portal');
  const { user, role, staffProfile } = useAuth();
  const normalizedRole = normalizeRole(role) || '';
  const isAllHr = ['super_admin', 'admin', 'hr', 'hr_manager'].includes(normalizedRole);
  const canInviteStaff =
    normalizedRole === 'super_admin' ||
    (staffProfile?.status === 'ACTIVE' &&
      (normalizeRole(staffProfile?.staffRole || '') === 'hr_manager' ||
        (Array.isArray(staffProfile?.permissions) && staffProfile.permissions.includes('staff.invite'))));

  const navGroups = useMemo(
    () => [
      {
        title: 'HR WORKSPACE',
        items: [
          ...BASE_NAV_ITEMS,
          ...(canInviteStaff ? [{ id: 'staff_invitations', label: 'Staff Invitations', icon: MailPlus }] : []),
        ],
      },
    ],
    [canInviteStaff]
  );

  const [activeTab, setActiveTab] = useState('overview');
  const [selected, setSelected] = useState(null);
  const [workStatus, setWorkStatus] = useState('Pending');
  const [notes, setNotes] = useState('');
  const [contactVerified, setContactVerified] = useState(false);

  const [selectedTask, setSelectedTask] = useState(null);
  const [taskNextStatus, setTaskNextStatus] = useState('In Progress');
  const [taskNotes, setTaskNotes] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const { data, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      return {
        hrCandidates: {
          type: 'collection',
          query: isAllHr
            ? query(collection(db, 'candidates'), limit(200))
            : query(collection(db, 'candidates'), where('assignedHrUid', '==', user.uid), limit(200)),
          sort: sortByIsoDesc,
        },
        ...(!isAllHr
          ? {
              staffCandidates: {
                type: 'collection',
                query: query(collection(db, 'candidates'), where('assignedStaffUid', '==', user.uid), limit(200)),
                sort: sortByIsoDesc,
              },
            }
          : {}),
        tasks: {
          type: 'collection',
          query: query(collection(db, 'tasks'), where('assigneeUid', '==', user.uid), limit(100)),
          sort: sortByIsoDesc,
        },
        history: {
          type: 'collection',
          query: query(collection(db, 'candidate_assignments'), where('assignedHrUid', '==', user.uid), limit(100)),
          sort: sortByIsoDesc,
        },
      };
    },
    INITIAL_DATA,
    [user?.uid, isAllHr]
  );

  const candidates = useMemo(() => {
    const map = new Map();
    [...(data.hrCandidates || []), ...(data.staffCandidates || [])].forEach((c) => {
      map.set(c.id, {
        ...c,
        uid: c.uid || c.id,
        candidateId: c.candidateId || (c.uid || c.id || '').slice(0, 12),
        location: [c.city, c.state].filter(Boolean).join(', ') || '—',
        industry: c.preferredIndustry || 'General',
        workStatus: c.workStatus || 'Pending',
        contactVerified: c.onboardingStage === 'Contact Verified' || Boolean(c.contactVerified),
      });
    });
    return sortByIsoDesc(Array.from(map.values()), 'assignedAtIso');
  }, [data.hrCandidates, data.staffCandidates]);

  const openReview = (row) => {
    setSelected(row);
    setWorkStatus(row.workStatus || 'Pending');
    setNotes(row.screeningNotes || '');
    setContactVerified(Boolean(row.contactVerified));
  };

  const handleSaveReview = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      await updateAssignedCandidateWorkStatus({
        candidateUid: selected.uid,
        workStatus,
        screeningNotes: notes.trim(),
        onboardingStage: contactVerified ? 'Contact Verified' : 'Screening In Progress',
      });
      setToast(`Updated ${selected.fullName || 'candidate'} (${workStatus}). Synced live to Super Admin.`);
      setSelected(null);
    } catch (err) {
      setToast(err?.message || 'Unable to save HR review.');
    } finally {
      setBusy(false);
    }
  };

  const handleTaskUpdate = async (e) => {
    e.preventDefault();
    if (!selectedTask) return;
    setBusy(true);
    try {
      await updateAssignedTaskProgress({
        taskId: selectedTask.id,
        taskTitle: selectedTask.title,
        previousStatus: selectedTask.status,
        nextStatus: taskNextStatus,
        workSubmissionNotes: taskNotes,
        assigneeUid: user?.uid,
        teamLeaderUid: selectedTask.teamLeaderUid || null,
      });
      setToast(`Task "${selectedTask.title}" marked ${taskNextStatus}.`);
      setSelectedTask(null);
    } catch (err) {
      setToast(err?.message || 'Unable to update task.');
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    { key: 'fullName', label: 'Candidate', render: (r) => <span className="font-semibold text-[#16324F]">{r.fullName || r.email}</span> },
    { key: 'mobile', label: 'Mobile', render: (r) => r.mobile || '—' },
    { key: 'location', label: 'City / State' },
    { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
    {
      key: 'contactVerified',
      label: 'Contact',
      render: (r) => <Badge variant={r.contactVerified ? 'success' : 'neutral'}>{r.contactVerified ? 'Verified' : 'Pending'}</Badge>,
    },
    { key: 'workStatus', label: 'Work Status', render: (r) => <Badge autoStatus>{r.workStatus}</Badge> },
    {
      key: 'action',
      label: 'Review',
      align: 'right',
      render: (r) => (
        <Button size="sm" variant="primary" onClick={() => openReview(r)}>
          Details / Update
        </Button>
      ),
    },
  ];

  return (
    <DashboardShell
      roleId="hr"
      roleLabel="HR Portal"
      userProfile={{
        name: staffProfile?.fullName || user?.displayName || 'HR Executive',
        subtitle: `${staffProfile?.designation || 'HR Executive'} • ${staffProfile?.department || 'Human Resources'}`,
        email: user?.email || '',
      }}
      navGroups={navGroups}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      syncStatus={syncStatus}
      notifications={[]}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="font-bold underline">Dismiss</button>
        </div>
      )}

      <div className="mb-6 flex items-center gap-2 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 px-4 py-3 text-xs font-semibold text-[#16324F]">
        <Lock className="h-4 w-4 shrink-0 text-[#159BD7]" />
        <span>
          Scoped HR Access: You see only candidates assigned to you (or HR scope). Full PAN, bank accounts, and wallet ledgers remain restricted to Finance / Super Admin.
        </span>
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Total Candidates" value={String(candidates.length)} subtitle="Live assigned roster" tone="navy" icon={UserCheck} />
            <KpiCard label="Pending" value={String(candidates.filter((c) => c.workStatus === 'Pending').length)} subtitle="Awaiting follow-up" tone="orange" icon={Clock} />
            <KpiCard label="In Progress" value={String(candidates.filter((c) => c.workStatus === 'In Progress').length)} subtitle="Active screening" tone="sky" icon={PlayCircle} />
            <KpiCard label="Completed" value={String(candidates.filter((c) => c.workStatus === 'Completed').length)} subtitle="Screening completed" tone="sky" icon={CheckCircle2} />
          </div>

          <DataTable columns={columns} data={candidates} searchableKeys={['fullName', 'mobile', 'location', 'industry']} filterKey="workStatus" />
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">My Assigned HR Tasks</h1>
          <DataTable
            columns={[
              { key: 'title', label: 'Task', render: (r) => <span className="font-bold text-[#16324F]">{r.title}</span> },
              { key: 'priority', label: 'Priority', render: (r) => <Badge variant="orange">{r.priority}</Badge> },
              { key: 'deadline', label: 'Deadline', render: (r) => r.deadline || '—' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
              {
                key: 'action',
                label: 'Action',
                align: 'right',
                render: (r) => (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={['Approved', 'Rejected'].includes(r.status)}
                    onClick={() => {
                      setSelectedTask(r);
                      setTaskNextStatus(r.status === 'Assigned' ? 'Accepted' : r.status === 'Accepted' ? 'In Progress' : 'Submitted');
                      setTaskNotes(r.workSubmissionNotes || '');
                    }}
                  >
                    Update
                  </Button>
                ),
              },
            ]}
            data={data.tasks || []}
            searchableKeys={['title', 'priority', 'status']}
          />

          <Modal
            isOpen={Boolean(selectedTask)}
            onClose={() => setSelectedTask(null)}
            title={selectedTask ? `Update Task — ${selectedTask.title}` : ''}
          >
            <form onSubmit={handleTaskUpdate} className="space-y-4">
              <FormSelect label="Status" value={taskNextStatus} onChange={(e) => setTaskNextStatus(e.target.value)} options={['Accepted', 'In Progress', 'Submitted']} />
              <FormTextarea label="Work Notes" rows={3} value={taskNotes} onChange={(e) => setTaskNotes(e.target.value)} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setSelectedTask(null)}>Cancel</Button>
                <Button type="submit" variant="cta" disabled={busy}>Save Progress</Button>
              </div>
            </form>
          </Modal>
        </div>
      )}

      {activeTab === 'history' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Assignment History</h1>
          <DataTable
            columns={[
              { key: 'candidateName', label: 'Candidate' },
              { key: 'action', label: 'Action', render: (r) => <Badge variant="sky">{r.action || 'ASSIGNED'}</Badge> },
              { key: 'note', label: 'Details' },
              { key: 'createdAtIso', label: 'Date', render: (r) => (r.createdAtIso ? new Date(r.createdAtIso).toLocaleString('en-IN') : '—') },
            ]}
            data={data.history || []}
            searchableKeys={['candidateName', 'note']}
          />
        </div>
      )}

      {activeTab === 'staff_invitations' && canInviteStaff && (
        <Suspense fallback={<div className="p-6 text-xs text-[#64748B]">Loading Staff Invitations...</div>}>
          <StaffInvitationsWorkspace onNotify={(msg) => setToast(msg)} />
        </Suspense>
      )}

      <Modal
        isOpen={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `HR Review — ${selected.fullName || selected.email}` : ''}
        subtitle={selected ? `${selected.mobile || ''} • ${selected.location}` : ''}
      >
        {selected && (
          <form onSubmit={handleSaveReview} className="space-y-4">
            <label className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs font-medium text-[#16324F]">
              <input
                type="checkbox"
                checked={contactVerified}
                onChange={(e) => setContactVerified(e.target.checked)}
                className="h-4 w-4 rounded border-[#159BD7]"
              />
              <span>Candidate mobile contact verified</span>
            </label>
            <FormSelect label="Work Status" value={workStatus} onChange={(e) => setWorkStatus(e.target.value)} options={CANDIDATE_WORK_STATUSES} />
            <FormTextarea label="Screening / Progress Notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSelected(null)}>Cancel</Button>
              <Button type="submit" variant="cta" disabled={busy}>
                <ClipboardCheck className="h-4 w-4" /> Save Update
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </DashboardShell>
  );
}
