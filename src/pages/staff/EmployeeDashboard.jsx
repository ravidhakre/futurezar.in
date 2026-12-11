import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  History,
  LayoutDashboard,
  Send,
  User,
} from 'lucide-react';
import DashboardShell from '../../components/layout/DashboardShell';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import {
  fetchScopedEmployeeData,
  updateAssignedTaskProgress,
} from '../../services/superAdminService';
import { callMarkNotificationsRead } from '../../services/notificationsSupportService';

const NAV_GROUPS = [
  {
    title: 'EMPLOYEE WORKSPACE',
    items: [
      { id: 'dashboard', label: 'My Dashboard', icon: LayoutDashboard },
      { id: 'tasks', label: 'My Assigned Tasks', icon: ClipboardList },
      { id: 'instructions', label: 'Task Instructions', icon: BookOpen },
      { id: 'submit', label: 'Submit Work', icon: Send },
      { id: 'history', label: 'My Work History', icon: History },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'profile', label: 'My Profile', icon: User },
    ],
  },
];

export default function EmployeeDashboard() {
  useDocumentTitle('Employee Portal');
  const { user, staffProfile } = useAuth();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [data, setData] = useState({ tasks: [], history: [], notifications: [] });
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [nextStatus, setNextStatus] = useState('Submitted');
  const [workNotes, setWorkNotes] = useState('');
  const [workLink, setWorkLink] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!user?.uid) return;
    const res = await fetchScopedEmployeeData(user.uid, staffProfile?.teamId || null);
    setData(res);
  }, [user?.uid, staffProfile?.teamId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeTasks = data.tasks.filter((t) => !['Approved', 'Rejected'].includes(t.status));
  const approvedTasks = data.tasks.filter((t) => t.status === 'Approved');

  const handleSubmitWork = async (e) => {
    e.preventDefault();
    const task = data.tasks.find((t) => t.id === selectedTaskId);
    if (!task) {
      setToast('Please select an assigned task first.');
      return;
    }
    setBusy(true);
    try {
      await updateAssignedTaskProgress({
        taskId: task.id,
        taskTitle: task.title,
        previousStatus: task.status,
        nextStatus,
        workSubmissionNotes: workNotes,
        workSubmissionLink: workLink,
        assigneeUid: user?.uid,
        teamLeaderUid: task.teamLeaderUid || null,
      });
      setWorkNotes('');
      setWorkLink('');
      setToast(`Task "${task.title}" updated to ${nextStatus}.`);
      await loadData();
    } catch (err) {
      setToast(err?.message || 'Unable to submit task update.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <DashboardShell
      roleId="employee"
      roleLabel="Employee Portal"
      userProfile={{
        name: staffProfile?.fullName || user?.displayName || 'Staff Member',
        subtitle: `${staffProfile?.designation || 'Employee'} • ${staffProfile?.department || 'Operations'}`,
        email: user?.email || '',
      }}
      navGroups={NAV_GROUPS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      notifications={data.notifications.map((n) => ({
        id: n.id,
        title: n.title || 'Notification',
        detail: n.body || '',
        unread: n.read !== true,
      }))}
    >
      {toast && (
        <div className="mb-5 flex items-center justify-between rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-3 text-sm font-semibold text-[#16324F]">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="text-xs font-bold underline">Dismiss</button>
        </div>
      )}

      {/* 1. MY DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div className="space-y-6">
          <div className="rounded-3xl bg-[#16324F] p-6 text-white shadow-card">
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
              {staffProfile?.department || 'Operations'} • {staffProfile?.designation || 'Employee'}
            </span>
            <h1 className="mt-2.5 font-display text-2xl font-extrabold sm:text-3xl">
              Welcome, {staffProfile?.fullName || user?.displayName || 'Team Member'}
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              Reporting Manager: {staffProfile?.reportingManagerName || staffProfile?.teamLeaderName || 'Super Admin'} • Team: {staffProfile?.teamName || 'Direct Assignment'}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <KpiCard label="Total Assigned Tasks" value={String(data.tasks.length)} subtitle="Active & completed" tone="sky" icon={ClipboardList} />
            <KpiCard label="Open Tasks" value={String(activeTasks.length)} subtitle="Action required" tone="orange" icon={Send} />
            <KpiCard label="Approved Tasks" value={String(approvedTasks.length)} subtitle="Verified completions" tone="navy" icon={CheckCircle2} />
          </div>
        </div>
      )}

      {/* 2. MY ASSIGNED TASKS */}
      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">My Assigned Tasks</h1>
          <DataTable
            columns={[
              { key: 'title', label: 'Task', render: (r) => <span className="font-bold text-[#16324F]">{r.title}</span> },
              { key: 'priority', label: 'Priority', render: (r) => <Badge variant="orange">{r.priority}</Badge> },
              { key: 'deadline', label: 'Deadline', render: (r) => r.deadline || 'No deadline' },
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
                      setSelectedTaskId(r.id);
                      setNextStatus(r.status === 'Assigned' ? 'Accepted' : r.status === 'Accepted' ? 'In Progress' : 'Submitted');
                      setWorkNotes(r.workSubmissionNotes || '');
                      setWorkLink(r.workSubmissionLink || '');
                      setActiveTab('submit');
                    }}
                  >
                    Open
                  </Button>
                ),
              },
            ]}
            data={data.tasks}
            searchableKeys={['title', 'priority', 'status']}
          />
        </div>
      )}

      {/* 3. TASK INSTRUCTIONS */}
      {activeTab === 'instructions' && (
        <div className="space-y-4">
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Task Instructions</h1>
          {data.tasks.length === 0 ? (
            <Card><p className="text-sm text-[#64748B]">No tasks assigned to you yet.</p></Card>
          ) : (
            data.tasks.map((t) => (
              <Card key={t.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-[#16324F]">{t.title}</h2>
                  <Badge autoStatus>{t.status}</Badge>
                </div>
                <p className="mt-2 text-sm text-[#64748B]">{t.description || 'No description provided.'}</p>
                {t.instructions && (
                  <div className="mt-3 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs leading-relaxed text-[#16324F]">
                    <strong>Instructions:</strong> {t.instructions}
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* 4. SUBMIT WORK */}
      {activeTab === 'submit' && (
        <Card className="max-w-2xl">
          <h1 className="font-display text-xl font-bold text-[#16324F]">Update Status &amp; Submit Work</h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Accept assigned tasks, mark them In Progress, or submit completed deliverables for Super Admin review.
          </p>
          <form onSubmit={handleSubmitWork} className="mt-5 space-y-4">
            <FormSelect
              label="Select Assigned Task"
              required
              value={selectedTaskId}
              onChange={(e) => setSelectedTaskId(e.target.value)}
              options={activeTasks.map((t) => ({ value: t.id, label: `${t.title} (${t.status})` }))}
              placeholder="Choose task..."
            />
            <FormSelect
              label="New Status"
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value)}
              options={['Accepted', 'In Progress', 'Submitted']}
            />
            <FormTextarea
              label="Work Completion Notes"
              rows={4}
              value={workNotes}
              onChange={(e) => setWorkNotes(e.target.value)}
              placeholder="Describe the work completed, verified counts, or any blockers..."
            />
            <FormInput
              label="Deliverable Reference / Report Link (Optional)"
              value={workLink}
              onChange={(e) => setWorkLink(e.target.value)}
              placeholder="Reference ID or link"
            />
            <Button type="submit" variant="cta" disabled={busy}>
              <Send className="h-4 w-4" /> {busy ? 'Submitting...' : `Save as ${nextStatus}`}
            </Button>
          </form>
        </Card>
      )}

      {/* 5. MY WORK HISTORY */}
      {activeTab === 'history' && (
        <Card>
          <h1 className="font-display text-xl font-bold text-[#16324F]">My Work History</h1>
          <div className="mt-4 space-y-2.5">
            {data.history.length === 0 ? (
              <p className="text-sm text-[#64748B]">No task activity recorded yet.</p>
            ) : (
              data.history.map((h) => (
                <div key={h.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5 text-xs sm:flex-row sm:items-center">
                  <div>
                    <div className="font-bold text-[#16324F]">{h.taskTitle}</div>
                    <div className="text-[#64748B]">{h.previousStatus || 'Created'} → <strong>{h.newStatus}</strong> • {h.note}</div>
                  </div>
                  <span className="text-[#64748B]">{h.createdAtIso ? new Date(h.createdAtIso).toLocaleString() : 'Recorded'}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {/* 6. NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <Card>
          <div className="flex items-center justify-between">
            <h1 className="font-display text-xl font-bold text-[#16324F]">Notifications</h1>
            {data.notifications.some((n) => n.read !== true) && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const unreadIds = data.notifications.filter((n) => n.read !== true).map((n) => n.id);
                  await callMarkNotificationsRead(unreadIds);
                  await loadData();
                }}
              >
                Mark All Read
              </Button>
            )}
          </div>
          <div className="mt-4 space-y-2.5">
            {data.notifications.length === 0 ? (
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

      {/* 7. MY EMPLOYEE PROFILE (Strictly Staff Profile — NEVER Candidate Profile fields!) */}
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
            <FormInput label="Team" value={staffProfile?.teamName || 'Unassigned'} disabled />
            <FormInput label="Reporting Manager" value={staffProfile?.reportingManagerName || staffProfile?.teamLeaderName || 'Super Admin'} disabled />
            <FormInput label="Account Status" value={staffProfile?.status || 'ACTIVE'} disabled />
          </div>
        </Card>
      )}
    </DashboardShell>
  );
}
