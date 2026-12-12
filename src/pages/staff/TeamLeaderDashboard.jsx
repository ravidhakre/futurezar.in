import React, { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ClipboardList,
  FileBarChart2,
  UserCheck,
  Users,
} from 'lucide-react';
import { collection, limit, query, where } from 'firebase/firestore';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  CANDIDATE_WORK_STATUSES,
  updateAssignedCandidateWorkStatus,
  updateAssignedTaskProgress,
} from '../../services/superAdminService';

const NAV_GROUPS = [
  {
    title: 'TEAM LEADER WORKSPACE',
    items: [
      { id: 'candidates', label: 'Team Candidates', icon: UserCheck },
      { id: 'members', label: 'Assigned Team Members', icon: Users },
      { id: 'tasks', label: 'Team Tasks', icon: ClipboardList },
      { id: 'progress', label: 'Team Progress', icon: Activity },
      { id: 'reports', label: 'Reports & Pending Approvals', icon: FileBarChart2 },
    ],
  },
];

const INITIAL_DATA = {
  teams: [],
  members: [],
  tlTasks: [],
  ownTasks: [],
  tlCandidates: [],
  ownCandidates: [],
};

export default function TeamLeaderDashboard() {
  useDocumentTitle('Team Leader Portal');
  const { user, staffProfile } = useAuth();
  const [activeTab, setActiveTab] = useState('candidates');
  const [selectedTask, setSelectedTask] = useState(null);
  const [nextStatus, setNextStatus] = useState('In Progress');
  const [notes, setNotes] = useState('');
  const [refLink, setRefLink] = useState('');
  const [selectedCand, setSelectedCand] = useState(null);
  const [candStatus, setCandStatus] = useState('Pending');
  const [candNotes, setCandNotes] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const { data, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      return {
        teams: {
          type: 'collection',
          query: query(collection(db, 'teams'), where('teamLeaderUid', '==', user.uid), limit(50)),
          sort: sortByIsoDesc,
        },
        members: {
          type: 'collection',
          query: query(collection(db, 'staff_profiles'), where('teamLeaderUid', '==', user.uid), limit(100)),
          sort: sortByIsoDesc,
        },
        tlTasks: {
          type: 'collection',
          query: query(collection(db, 'tasks'), where('teamLeaderUid', '==', user.uid), limit(150)),
          sort: sortByIsoDesc,
        },
        ownTasks: {
          type: 'collection',
          query: query(collection(db, 'tasks'), where('assigneeUid', '==', user.uid), limit(100)),
          sort: sortByIsoDesc,
        },
        tlCandidates: {
          type: 'collection',
          query: query(collection(db, 'candidates'), where('assignedTeamLeaderUid', '==', user.uid), limit(150)),
          sort: sortByIsoDesc,
        },
        ownCandidates: {
          type: 'collection',
          query: query(collection(db, 'candidates'), where('assignedStaffUid', '==', user.uid), limit(150)),
          sort: sortByIsoDesc,
        },
      };
    },
    INITIAL_DATA,
    [user?.uid]
  );

  const tasks = useMemo(() => {
    const m = new Map();
    [...(data.tlTasks || []), ...(data.ownTasks || [])].forEach((t) => m.set(t.id, t));
    return sortByIsoDesc(Array.from(m.values()));
  }, [data.tlTasks, data.ownTasks]);

  const candidates = useMemo(() => {
    const m = new Map();
    [...(data.tlCandidates || []), ...(data.ownCandidates || [])].forEach((c) => m.set(c.id, c));
    return sortByIsoDesc(Array.from(m.values()), 'assignedAtIso');
  }, [data.tlCandidates, data.ownCandidates]);

  const handleUpdateTask = async (e) => {
    e.preventDefault();
    if (!selectedTask) return;
    setBusy(true);
    try {
      await updateAssignedTaskProgress({
        taskId: selectedTask.id,
        taskTitle: selectedTask.title,
        previousStatus: selectedTask.status,
        nextStatus,
        workSubmissionNotes: notes,
        workSubmissionLink: refLink,
        assigneeUid: selectedTask.assigneeUid,
        teamLeaderUid: user?.uid,
      });
      setSelectedTask(null);
      setToast(`Task "${selectedTask.title}" updated to ${nextStatus}.`);
    } catch (err) {
      setToast(err?.message || 'Unable to update team task.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateCandidate = async (e) => {
    e.preventDefault();
    if (!selectedCand) return;
    setBusy(true);
    try {
      await updateAssignedCandidateWorkStatus({
        candidateUid: selectedCand.uid || selectedCand.id,
        workStatus: candStatus,
        screeningNotes: candNotes,
      });
      setSelectedCand(null);
      setToast(`Updated ${selectedCand.fullName || 'candidate'} status to ${candStatus}.`);
    } catch (err) {
      setToast(err?.message || 'Unable to update candidate status.');
    } finally {
      setBusy(false);
    }
  };

  const approvedTasks = tasks.filter((t) => t.status === 'Approved').length;
  const pendingReviewTasks = tasks.filter((t) => ['Submitted', 'Under Review'].includes(t.status));

  return (
    <DashboardShell
      roleId="team_leader"
      roleLabel="Team Leader Portal"
      userProfile={{
        name: staffProfile?.fullName || user?.displayName || 'Team Leader',
        subtitle: `${staffProfile?.designation || 'Team Leader'} • ${staffProfile?.department || 'Operations'}`,
        email: user?.email || '',
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      syncStatus={syncStatus}
      notifications={[]}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-3 text-sm font-semibold text-[#16324F]">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="text-xs font-bold underline">Dismiss</button>
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Assigned Teams" value={String((data.teams || []).length)} subtitle="Authorized scope" tone="navy" icon={Users} />
        <KpiCard label="Team Members" value={String((data.members || []).length)} subtitle="Active staff under you" tone="sky" icon={Users} />
        <KpiCard label="Team Tasks" value={String(tasks.length)} subtitle={`${approvedTasks} approved`} tone="orange" icon={ClipboardList} />
        <KpiCard label="Team Candidates" value={String(candidates.length)} subtitle="Live synced allocation" tone="sky" icon={UserCheck} />
      </div>

      {activeTab === 'candidates' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Team Candidates</h1>
          <DataTable
            columns={[
              { key: 'fullName', label: 'Candidate', render: (r) => <span className="font-bold text-[#16324F]">{r.fullName || r.email}</span> },
              { key: 'assignedStaffName', label: 'Primary Staff', render: (r) => r.assignedStaffName || r.assignedHrName || '—' },
              { key: 'location', label: 'Location', render: (r) => [r.city, r.state].filter(Boolean).join(', ') || '—' },
              { key: 'workStatus', label: 'Work Status', render: (r) => <Badge autoStatus>{r.workStatus || 'Pending'}</Badge> },
              {
                key: 'action',
                label: 'Update',
                align: 'right',
                render: (r) => (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setSelectedCand(r);
                      setCandStatus(r.workStatus || 'Pending');
                      setCandNotes(r.screeningNotes || '');
                    }}
                  >
                    Update
                  </Button>
                ),
              },
            ]}
            data={candidates}
            searchableKeys={['fullName', 'city', 'state', 'assignedStaffName']}
          />
        </div>
      )}

      {activeTab === 'members' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Assigned Team Members</h1>
          <DataTable
            columns={[
              { key: 'fullName', label: 'Staff Member', render: (r) => <span className="font-bold text-[#16324F]">{r.fullName || r.email}</span> },
              { key: 'designation', label: 'Designation', render: (r) => <Badge variant="sky">{r.designation}</Badge> },
              { key: 'department', label: 'Department' },
              { key: 'teamName', label: 'Team' },
              { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'ACTIVE' ? 'success' : 'danger'}>{r.status}</Badge> },
            ]}
            data={data.members || []}
            searchableKeys={['fullName', 'email', 'designation']}
          />
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Team Tasks</h1>
          <DataTable
            columns={[
              { key: 'title', label: 'Task', render: (r) => <span className="font-bold text-[#16324F]">{r.title}</span> },
              { key: 'assigneeName', label: 'Assignee', render: (r) => r.assigneeName || r.teamName || 'Team' },
              { key: 'priority', label: 'Priority', render: (r) => <Badge variant="orange">{r.priority}</Badge> },
              { key: 'deadline', label: 'Deadline', render: (r) => r.deadline || '—' },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
              {
                key: 'action',
                label: 'Progress',
                align: 'right',
                render: (r) => (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={['Approved', 'Rejected'].includes(r.status)}
                    onClick={() => {
                      setSelectedTask(r);
                      setNextStatus(r.status === 'Assigned' ? 'Accepted' : r.status === 'Accepted' ? 'In Progress' : 'Submitted');
                      setNotes(r.workSubmissionNotes || '');
                      setRefLink(r.workSubmissionLink || '');
                    }}
                  >
                    Update
                  </Button>
                ),
              },
            ]}
            data={tasks}
            searchableKeys={['title', 'assigneeName', 'status']}
          />
        </div>
      )}

      {activeTab === 'progress' && (
        <Card>
          <h1 className="font-display text-xl font-bold text-[#16324F]">Team Progress Summary</h1>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {['Assigned', 'Accepted', 'In Progress', 'Submitted', 'Under Review', 'Approved', 'Rejected'].map((st) => (
              <div key={st} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-xs font-semibold text-[#64748B]">{st}</div>
                <div className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">
                  {tasks.filter((t) => t.status === st).length}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {activeTab === 'reports' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Reports &amp; Pending Super Admin Approvals</h1>
          <DataTable
            columns={[
              { key: 'title', label: 'Task', render: (r) => <span className="font-bold text-[#16324F]">{r.title}</span> },
              { key: 'assigneeName', label: 'Submitted By' },
              { key: 'workSubmissionNotes', label: 'Work Summary', render: (r) => r.workSubmissionNotes || '—' },
              { key: 'status', label: 'Approval Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={pendingReviewTasks}
            searchableKeys={['title', 'assigneeName']}
          />
        </div>
      )}

      <Modal
        isOpen={Boolean(selectedCand)}
        onClose={() => setSelectedCand(null)}
        title={selectedCand ? `Update Candidate Status — ${selectedCand.fullName || selectedCand.email}` : ''}
      >
        <form onSubmit={handleUpdateCandidate} className="space-y-4">
          <FormSelect label="Work Status" value={candStatus} onChange={(e) => setCandStatus(e.target.value)} options={CANDIDATE_WORK_STATUSES} />
          <FormTextarea label="Team Notes" rows={3} value={candNotes} onChange={(e) => setCandNotes(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSelectedCand(null)}>Cancel</Button>
            <Button type="submit" variant="cta" disabled={busy}>Save Status</Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask ? `Update Task — ${selectedTask.title}` : ''}
        subtitle={selectedTask?.instructions || selectedTask?.description || ''}
      >
        <form onSubmit={handleUpdateTask} className="space-y-4">
          <FormSelect label="Status" value={nextStatus} onChange={(e) => setNextStatus(e.target.value)} options={['Accepted', 'In Progress', 'Submitted']} />
          <FormTextarea label="Work Notes / Submission Details" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Summarize completed work..." />
          <FormInput label="Reference Link / Document ID (Optional)" value={refLink} onChange={(e) => setRefLink(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSelectedTask(null)}>Cancel</Button>
            <Button type="submit" variant="cta" disabled={busy}>
              <CheckCircle2 className="h-4 w-4" /> {busy ? 'Saving...' : 'Save Progress'}
            </Button>
          </div>
        </form>
      </Modal>
    </DashboardShell>
  );
}
