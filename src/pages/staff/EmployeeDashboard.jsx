import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FileBarChart2,
  Loader2,
  PlayCircle,
  Send,
  User,
  UserCheck,
  Video,
} from 'lucide-react';
import { collection, limit, query, where } from 'firebase/firestore';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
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
import { callMarkNotificationsRead } from '../../services/notificationsSupportService';

const QcStaffWorkspacePanel = lazy(() => import('./QcStaffWorkspacePanel'));

const BASE_NAV_ITEMS = [
  { id: 'candidates', label: 'My Assigned Candidates', icon: UserCheck },
  { id: 'tasks', label: 'My Tasks', icon: ClipboardList },
  { id: 'reports', label: 'Reports & History', icon: FileBarChart2 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'profile', label: 'My Profile', icon: User },
];

const INITIAL_DATA = {
  assignedCandidates: [],
  ownTasks: [],
  teamTasks: [],
  history: [],
  notifications: [],
};

export default function EmployeeDashboard() {
  useDocumentTitle('Staff Portal');
  const { user, staffProfile } = useAuth();
  const hasQcReviewPerm =
    Array.isArray(staffProfile?.permissions) && staffProfile.permissions.includes('qc.review');
  const [activeTab, setActiveTab] = useState(hasQcReviewPerm ? 'qc-reviews' : 'candidates');

  const navGroups = useMemo(
    () => [
      {
        title: 'STAFF WORKSPACE',
        items: hasQcReviewPerm
          ? [{ id: 'qc-reviews', label: 'My QC Video Reviews', icon: Video }, ...BASE_NAV_ITEMS]
          : BASE_NAV_ITEMS,
      },
    ],
    [hasQcReviewPerm]
  );
  const [search, setSearch] = useState('');

  // Candidate detail & status modal
  const [selectedCandidate, setSelectedCandidate] = useState(null);
  const [candWorkStatus, setCandWorkStatus] = useState('Pending');
  const [candNotes, setCandNotes] = useState('');

  // Task update modal
  const [selectedTask, setSelectedTask] = useState(null);
  const [taskNextStatus, setTaskNextStatus] = useState('In Progress');
  const [workNotes, setWorkNotes] = useState('');
  const [workLink, setWorkLink] = useState('');

  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const { data, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      return {
        assignedCandidates: {
          type: 'collection',
          query: query(collection(db, 'candidates'), where('assignedStaffUid', '==', user.uid), limit(200)),
          sort: (items) => sortByIsoDesc(items, 'assignedAtIso'),
        },
        ownTasks: {
          type: 'collection',
          query: query(collection(db, 'tasks'), where('assigneeUid', '==', user.uid), limit(150)),
          sort: sortByIsoDesc,
        },
        ...(staffProfile?.teamId
          ? {
              teamTasks: {
                type: 'collection',
                query: query(collection(db, 'tasks'), where('teamId', '==', staffProfile.teamId), limit(100)),
                sort: sortByIsoDesc,
              },
            }
          : {}),
        history: {
          type: 'collection',
          query: query(collection(db, 'task_history'), where('assigneeUid', '==', user.uid), limit(150)),
          sort: sortByIsoDesc,
        },
        notifications: {
          type: 'collection',
          query: query(collection(db, 'notifications'), where('recipientUid', '==', user.uid), limit(50)),
          sort: sortByIsoDesc,
        },
      };
    },
    INITIAL_DATA,
    [user?.uid, staffProfile?.teamId]
  );

  const allTasks = useMemo(() => {
    const map = new Map();
    [...(data.ownTasks || []), ...(data.teamTasks || [])].forEach((t) => map.set(t.id, t));
    return sortByIsoDesc(Array.from(map.values()));
  }, [data.ownTasks, data.teamTasks]);

  const candidates = data.assignedCandidates || [];
  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => {
      const hay = `${c.fullName || ''} ${c.mobile || ''} ${c.city || ''} ${c.state || ''} ${c.workStatus || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [candidates, search]);

  const candStats = useMemo(() => {
    const pending = candidates.filter((c) => !c.workStatus || c.workStatus === 'Pending').length;
    const inProgress = candidates.filter((c) => c.workStatus === 'In Progress').length;
    const completed = candidates.filter((c) => c.workStatus === 'Completed').length;
    return { total: candidates.length, pending, inProgress, completed };
  }, [candidates]);

  const openCandidateModal = (c) => {
    setSelectedCandidate(c);
    setCandWorkStatus(c.workStatus || 'Pending');
    setCandNotes(c.screeningNotes || '');
  };

  const handleSaveCandidateStatus = async (e) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    setBusy(true);
    try {
      await updateAssignedCandidateWorkStatus({
        candidateUid: selectedCandidate.uid || selectedCandidate.id,
        workStatus: candWorkStatus,
        screeningNotes: candNotes,
      });
      setSelectedCandidate(null);
      setToast(`Updated ${selectedCandidate.fullName || 'candidate'} status to ${candWorkStatus}.`);
    } catch (err) {
      setToast(err?.message || 'Unable to update candidate status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitTask = async (e) => {
    e.preventDefault();
    if (!selectedTask) return;
    setBusy(true);
    try {
      await updateAssignedTaskProgress({
        taskId: selectedTask.id,
        taskTitle: selectedTask.title,
        previousStatus: selectedTask.status,
        nextStatus: taskNextStatus,
        workSubmissionNotes: workNotes,
        workSubmissionLink: workLink,
        assigneeUid: user?.uid,
        teamLeaderUid: selectedTask.teamLeaderUid || null,
      });
      setSelectedTask(null);
      setToast(`Task "${selectedTask.title}" updated to ${taskNextStatus}.`);
    } catch (err) {
      setToast(err?.message || 'Unable to update task.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardShell
      roleId="employee"
      roleLabel="Staff Portal"
      userProfile={{
        name: staffProfile?.fullName || user?.displayName || 'Staff Member',
        subtitle: `${staffProfile?.designation || 'Employee'} • ${staffProfile?.department || 'Operations'}`,
        email: user?.email || '',
      }}
      navGroups={navGroups}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      syncStatus={syncStatus}
      notifications={(data.notifications || []).map((n) => ({
        id: n.id,
        title: n.title || 'Notification',
        detail: n.body || '',
        unread: n.read !== true,
      }))}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-3 text-xs font-semibold text-[#16324F]">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="font-bold underline">Dismiss</button>
        </div>
      )}

      {/* 0. MY QC VIDEO REVIEWS (ONLY FOR STAFF WITH qc.review PERMISSION) */}
      {activeTab === 'qc-reviews' && hasQcReviewPerm && (
        <Suspense
          fallback={
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E5EAF0] bg-white p-10 text-xs font-semibold text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
              <span>Loading Your Assigned QC Queue...</span>
            </div>
          }
        >
          <QcStaffWorkspacePanel authUid={user?.uid || null} onNotify={setToast} />
        </Suspense>
      )}

      {/* 1. MY ASSIGNED CANDIDATES (PRIMARY SIMPLE STAFF VIEW) */}
      {activeTab === 'candidates' && (
        <div className="space-y-6">
          <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
              {staffProfile?.department || 'Operations'} • {staffProfile?.designation || 'Staff Member'}
            </span>
            <h1 className="mt-2.5 font-display text-2xl font-extrabold sm:text-3xl">
              My Assigned Candidates
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              Showing only candidates explicitly assigned to you. Status updates sync live with Super Admin immediately.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Total Candidates" value={String(candStats.total)} subtitle="Assigned to you" tone="navy" icon={UserCheck} />
            <KpiCard label="Pending" value={String(candStats.pending)} subtitle="Not started yet" tone="orange" icon={Clock} />
            <KpiCard label="In Progress" value={String(candStats.inProgress)} subtitle="Active follow-up" tone="sky" icon={PlayCircle} />
            <KpiCard label="Completed" value={String(candStats.completed)} subtitle="Completed work" tone="sky" icon={CheckCircle2} />
          </div>

          <Card className="overflow-hidden p-0">
            <div className="flex flex-col justify-between gap-3 border-b border-[#E5EAF0] px-5 py-4 sm:flex-row sm:items-center">
              <h2 className="font-display text-lg font-bold text-[#16324F]">Assigned Candidate Roster</h2>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, mobile, city, or status..."
                className="w-full rounded-xl border border-[#E5EAF0] px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none sm:w-64"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
                <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  <tr>
                    <th className="px-4 py-3">Candidate</th>
                    <th className="px-4 py-3">Mobile</th>
                    <th className="px-4 py-3">City / State</th>
                    <th className="px-4 py-3">Vendor / Project</th>
                    <th className="px-4 py-3">Work Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] bg-white">
                  {filteredCandidates.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                        No candidates are currently assigned to you. New assignments appear here automatically in real time.
                      </td>
                    </tr>
                  ) : (
                    filteredCandidates.map((c) => (
                      <tr key={c.id} className="hover:bg-[#EAF7FF]/25">
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#16324F]">{c.fullName || 'Candidate'}</div>
                          <div className="text-[11px] text-[#64748B]">{c.email}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">{c.mobile || '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                          {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                        </td>
                        <td className="px-4 py-3 text-[#64748B]">
                          {[c.assignedVendorName, c.assignedProjectName].filter(Boolean).join(' • ') || '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <Badge
                            variant={
                              c.workStatus === 'Completed'
                                ? 'success'
                                : c.workStatus === 'In Progress'
                                  ? 'sky'
                                  : 'warning'
                            }
                          >
                            {c.workStatus || 'Pending'}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <Button size="sm" variant="primary" onClick={() => openCandidateModal(c)}>
                            <Eye className="h-3.5 w-3.5" /> Details / Update
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 2. MY TASKS */}
      {activeTab === 'tasks' && (
        <Card className="overflow-hidden p-0">
          <div className="border-b border-[#E5EAF0] px-5 py-4">
            <h1 className="font-display text-xl font-bold text-[#16324F]">My Assigned Tasks ({allTasks.length})</h1>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                <tr>
                  <th className="px-4 py-3">Task</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Deadline</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] bg-white">
                {allTasks.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-[#64748B]">
                      No tasks assigned yet.
                    </td>
                  </tr>
                ) : (
                  allTasks.map((t) => (
                    <tr key={t.id} className="hover:bg-[#EAF7FF]/25">
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#16324F]">{t.title}</div>
                        <div className="text-[11px] text-[#64748B]">{t.description || ''}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3"><Badge variant="orange">{t.priority}</Badge></td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">{t.deadline || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3"><Badge autoStatus>{t.status}</Badge></td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={['Approved', 'Rejected'].includes(t.status)}
                          onClick={() => {
                            setSelectedTask(t);
                            setTaskNextStatus(t.status === 'Assigned' ? 'Accepted' : t.status === 'Accepted' ? 'In Progress' : 'Submitted');
                            setWorkNotes(t.workSubmissionNotes || '');
                            setWorkLink(t.workSubmissionLink || '');
                          }}
                        >
                          Update
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 3. REPORTS & HISTORY */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiCard label="Assigned Candidates Completed" value={`${candStats.completed} / ${candStats.total}`} subtitle="Live completion ratio" tone="sky" icon={CheckCircle2} />
            <KpiCard label="Tasks Approved" value={String(allTasks.filter((t) => t.status === 'Approved').length)} subtitle={`of ${allTasks.length} tasks`} tone="navy" icon={ClipboardList} />
            <KpiCard label="Activity Entries" value={String((data.history || []).length)} subtitle="Recorded task updates" tone="orange" icon={FileBarChart2} />
          </div>

          <Card>
            <h2 className="font-display text-lg font-bold text-[#16324F]">Work Activity History</h2>
            <div className="mt-4 space-y-2.5">
              {(data.history || []).length === 0 ? (
                <p className="text-xs text-[#64748B]">No task history recorded yet.</p>
              ) : (
                data.history.map((h) => (
                  <div key={h.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5 text-xs sm:flex-row sm:items-center">
                    <div>
                      <div className="font-bold text-[#16324F]">{h.taskTitle}</div>
                      <div className="text-[#64748B]">{h.previousStatus || 'Created'} → <strong>{h.newStatus}</strong> • {h.note}</div>
                    </div>
                    <span className="text-[#64748B]">{h.createdAtIso ? new Date(h.createdAtIso).toLocaleString('en-IN') : 'Live'}</span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* 4. NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <Card>
          <div className="flex items-center justify-between">
            <h1 className="font-display text-xl font-bold text-[#16324F]">Live Notifications</h1>
            {(data.notifications || []).some((n) => n.read !== true) && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const unreadIds = data.notifications.filter((n) => n.read !== true).map((n) => n.id);
                  await callMarkNotificationsRead(unreadIds);
                }}
              >
                Mark All Read
              </Button>
            )}
          </div>
          <div className="mt-4 space-y-2.5">
            {(data.notifications || []).length === 0 ? (
              <p className="text-sm text-[#64748B]">No notifications yet.</p>
            ) : (
              data.notifications.map((n) => (
                <div key={n.id} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5 text-xs">
                  <div className="font-bold text-[#16324F]">{n.title}</div>
                  <div className="mt-1 text-[#64748B]">{n.body}</div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* 5. MY STAFF PROFILE */}
      {activeTab === 'profile' && (
        <Card className="max-w-3xl">
          <h1 className="font-display text-xl font-bold text-[#16324F]">My Staff Profile</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Staff roles, departments, teams, and permissions are managed exclusively by Super Admin.
          </p>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormInput label="Full Name" value={staffProfile?.fullName || user?.displayName || '—'} disabled />
            <FormInput label="Work Email" value={user?.email || '—'} disabled />
            <FormInput label="Designation" value={staffProfile?.designation || '—'} disabled />
            <FormInput label="Department" value={staffProfile?.department || '—'} disabled />
            <FormInput label="Assigned Role" value={staffProfile?.staffRole || '—'} disabled />
            <FormInput label="Team" value={staffProfile?.teamName || 'Direct Assignment'} disabled />
            <FormInput label="Reporting Manager" value={staffProfile?.reportingManagerName || staffProfile?.teamLeaderName || 'Super Admin'} disabled />
            <FormInput label="Account Status" value={staffProfile?.status || 'ACTIVE'} disabled />
          </div>
        </Card>
      )}

      {/* CANDIDATE DETAILS & WORK STATUS MODAL */}
      <Modal
        isOpen={Boolean(selectedCandidate)}
        onClose={() => setSelectedCandidate(null)}
        title={selectedCandidate ? `Candidate Details — ${selectedCandidate.fullName || selectedCandidate.email}` : ''}
        subtitle={selectedCandidate ? `${selectedCandidate.mobile || ''} • ${[selectedCandidate.city, selectedCandidate.state].filter(Boolean).join(', ')}` : ''}
      >
        {selectedCandidate && (
          <form onSubmit={handleSaveCandidateStatus} className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
              <div><span className="text-[#64748B]">Email:</span> <strong className="block text-[#16324F]">{selectedCandidate.email}</strong></div>
              <div><span className="text-[#64748B]">Mobile:</span> <strong className="block text-[#16324F]">{selectedCandidate.mobile || '—'}</strong></div>
              <div><span className="text-[#64748B]">Preferred Industry:</span> <strong className="block text-[#16324F]">{selectedCandidate.preferredIndustry || '—'}</strong></div>
              <div><span className="text-[#64748B]">Work Preference:</span> <strong className="block text-[#16324F]">{selectedCandidate.workPreference || '—'}</strong></div>
              <div><span className="text-[#64748B]">Project / Vendor:</span> <strong className="block text-[#16324F]">{[selectedCandidate.assignedVendorName, selectedCandidate.assignedProjectName].filter(Boolean).join(' • ') || 'Direct'}</strong></div>
              <div><span className="text-[#64748B]">Recording Device:</span> <strong className="block text-[#16324F]">{selectedCandidate.recordingDevice?.brand ? `${selectedCandidate.recordingDevice.brand} ${selectedCandidate.recordingDevice.model || selectedCandidate.recordingDevice.customModel || ''}` : '—'}</strong></div>
            </div>

            <FormSelect
              label="Update Permitted Work Status"
              value={candWorkStatus}
              onChange={(e) => setCandWorkStatus(e.target.value)}
              options={CANDIDATE_WORK_STATUSES}
            />
            <FormTextarea
              label="Progress / Follow-Up Notes"
              rows={3}
              value={candNotes}
              onChange={(e) => setCandNotes(e.target.value)}
              placeholder="Document call outcome, onboarding progress, or work notes..."
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setSelectedCandidate(null)}>Cancel</Button>
              <Button type="submit" size="sm" variant="cta" disabled={busy}>
                <CheckCircle2 className="h-4 w-4" /> {busy ? 'Saving...' : 'Save Status'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* TASK UPDATE MODAL */}
      <Modal
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask ? `Update Task — ${selectedTask.title}` : ''}
        subtitle={selectedTask?.instructions || selectedTask?.description || ''}
      >
        {selectedTask && (
          <form onSubmit={handleSubmitTask} className="space-y-4">
            <FormSelect
              label="Status"
              value={taskNextStatus}
              onChange={(e) => setTaskNextStatus(e.target.value)}
              options={['Accepted', 'In Progress', 'Submitted']}
            />
            <FormTextarea
              label="Work Notes"
              rows={3}
              value={workNotes}
              onChange={(e) => setWorkNotes(e.target.value)}
              placeholder="Summarize completed work..."
            />
            <FormInput
              label="Reference Link (Optional)"
              value={workLink}
              onChange={(e) => setWorkLink(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setSelectedTask(null)}>Cancel</Button>
              <Button type="submit" size="sm" variant="cta" disabled={busy}>
                <Send className="h-4 w-4" /> {busy ? 'Saving...' : `Save as ${taskNextStatus}`}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </DashboardShell>
  );
}
