import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Clock, Plus, RefreshCw, XCircle } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  TASK_PRIORITIES,
  createTask,
  reviewOrReassignTask,
} from '../../services/superAdminService';

function isOverdue(task) {
  if (!task?.deadline) return false;
  if (['Approved', 'Rejected'].includes(task.status)) return false;
  const due = new Date(`${task.deadline}T23:59:59`);
  return !Number.isNaN(due.getTime()) && due.getTime() < Date.now();
}

export default function TaskAssignmentPanel({
  tasks = [],
  taskHistory = [],
  staff = [],
  teams = [],
  onRefresh,
  onNotify,
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [reviewTask, setReviewTask] = useState(null);
  const [showOverdueOnly, setShowOverdueOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    title: '',
    description: '',
    instructions: '',
    assignmentType: 'individual',
    assigneeUid: '',
    teamId: '',
    teamLeaderUid: '',
    priority: 'Medium',
    deadline: '',
  });

  const [reviewAction, setReviewAction] = useState('Approved');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reassignUid, setReassignUid] = useState('');

  const activeStaff = useMemo(() => staff.filter((s) => s.status === 'ACTIVE'), [staff]);
  const teamLeaders = useMemo(
    () => activeStaff.filter((s) => ['team_leader', 'hr_manager', 'management', 'admin'].includes(s.staffRole)),
    [activeStaff]
  );

  const overdueTasks = useMemo(() => tasks.filter(isOverdue), [tasks]);
  const displayedTasks = showOverdueOnly ? overdueTasks : tasks;

  const handleCreate = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const emp = activeStaff.find((s) => (s.uid || s.id) === form.assigneeUid);
      const team = teams.find((t) => t.id === form.teamId);
      const tl = activeStaff.find((s) => (s.uid || s.id) === (form.teamLeaderUid || team?.teamLeaderUid));

      await createTask({
        ...form,
        assigneeName: emp?.fullName || emp?.email || '',
        teamName: team?.name || '',
        teamLeaderUid: tl?.uid || tl?.id || form.teamLeaderUid || '',
        teamLeaderName: tl?.fullName || tl?.email || team?.teamLeaderName || '',
      });
      setCreateOpen(false);
      setForm({
        title: '',
        description: '',
        instructions: '',
        assignmentType: 'individual',
        assigneeUid: '',
        teamId: '',
        teamLeaderUid: '',
        priority: 'Medium',
        deadline: '',
      });
      onNotify?.('Task created and assigned successfully.');
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to create task.');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    if (!reviewTask) return;
    setBusy(true);
    try {
      const nextAssignee = activeStaff.find((s) => (s.uid || s.id) === reassignUid);
      await reviewOrReassignTask({
        taskId: reviewTask.id,
        taskTitle: reviewTask.title,
        previousStatus: reviewTask.status,
        nextStatus: reviewAction,
        reviewNotes,
        ...(reviewAction === 'Reassigned'
          ? {
              newAssigneeUid: reassignUid,
              newAssigneeName: nextAssignee?.fullName || nextAssignee?.email || '',
            }
          : {}),
      });
      setReviewTask(null);
      setReviewNotes('');
      setReassignUid('');
      onNotify?.(`Task "${reviewTask.title}" updated to ${reviewAction}.`);
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to update task.');
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: 'title',
      label: 'Task',
      render: (r) => (
        <div>
          <div className="flex items-center gap-2 font-semibold text-[#16324F]">
            <span>{r.title}</span>
            {isOverdue(r) && <Badge variant="danger">Overdue</Badge>}
          </div>
          <div className="text-xs text-[#64748B] truncate max-w-xs">{r.description || '—'}</div>
        </div>
      ),
    },
    {
      key: 'assigneeName',
      label: 'Assigned To',
      render: (r) => r.assigneeName || r.teamName || r.teamLeaderName || 'Unassigned',
    },
    {
      key: 'priority',
      label: 'Priority',
      render: (r) => (
        <Badge variant={r.priority === 'Critical' || r.priority === 'High' ? 'danger' : r.priority === 'Medium' ? 'orange' : 'neutral'}>
          {r.priority}
        </Badge>
      ),
    },
    { key: 'deadline', label: 'Deadline', render: (r) => r.deadline || 'No deadline' },
    { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
    {
      key: 'actions',
      label: 'Review / Action',
      align: 'right',
      render: (r) => (
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            setReviewTask(r);
            setReviewAction(r.status === 'Submitted' ? 'Approved' : 'Under Review');
            setReviewNotes(r.reviewNotes || '');
            setReassignUid(r.assigneeUid || '');
          }}
        >
          Manage
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Task &amp; Work Assignment</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Assign tasks to individuals, teams, or Team Leaders. Track submissions, review completed work, approve/reject, or reassign.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={showOverdueOnly ? 'cta' : 'outline'}
            size="sm"
            onClick={() => setShowOverdueOnly((v) => !v)}
          >
            <AlertTriangle className="h-4 w-4" /> Overdue ({overdueTasks.length})
          </Button>
          <Button variant="cta" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> Create &amp; Assign Task
          </Button>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={displayedTasks}
        searchableKeys={['title', 'assigneeName', 'teamName', 'priority']}
        filterKey="status"
      />

      <Card>
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <Clock className="h-5 w-5 text-[#159BD7]" /> Task Audit &amp; Transition History
        </div>
        <div className="mt-4 space-y-2.5">
          {taskHistory.length === 0 ? (
            <p className="text-xs text-[#64748B]">No task history entries recorded yet.</p>
          ) : (
            taskHistory.slice(0, 20).map((h) => (
              <div key={h.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs sm:flex-row sm:items-center">
                <div>
                  <span className="font-bold text-[#16324F]">{h.taskTitle}</span> —{' '}
                  <span className="text-[#64748B]">{h.previousStatus || 'Created'} → </span>
                  <span className="font-semibold text-[#159BD7]">{h.newStatus}</span>
                  <div className="mt-0.5 text-[#64748B]">{h.note} • Actor: {h.actorEmail || h.actorUid}</div>
                </div>
                <span className="shrink-0 text-[#64748B]">{h.createdAtIso ? new Date(h.createdAtIso).toLocaleString() : 'Recorded'}</span>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Create Task Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create & Assign New Task"
        subtitle="Assign work to an individual employee, a team, or a Team Leader."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <FormInput label="Task Title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g., Verify 25 Pune Candidate Profiles" />
          <FormTextarea label="Description" required rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <FormTextarea label="Step-by-Step Instructions" rows={3} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormSelect
              label="Assignment Target"
              value={form.assignmentType}
              onChange={(e) => setForm({ ...form, assignmentType: e.target.value })}
              options={[
                { value: 'individual', label: 'Individual Employee' },
                { value: 'team', label: 'Team' },
                { value: 'team_leader', label: 'Team Leader' },
              ]}
            />
            <FormSelect label="Priority" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} options={TASK_PRIORITIES} />
            <FormInput label="Deadline" type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} />
          </div>

          {form.assignmentType === 'individual' && (
            <FormSelect
              label="Select Employee / Staff"
              required
              value={form.assigneeUid}
              onChange={(e) => setForm({ ...form, assigneeUid: e.target.value })}
              options={activeStaff.map((s) => ({ value: s.uid || s.id, label: `${s.fullName || s.email} (${s.designation})` }))}
              placeholder="Choose active staff member..."
            />
          )}
          {form.assignmentType === 'team' && (
            <FormSelect
              label="Select Team"
              required
              value={form.teamId}
              onChange={(e) => setForm({ ...form, teamId: e.target.value })}
              options={teams.map((t) => ({ value: t.id, label: `${t.name} (${t.department})` }))}
              placeholder="Choose team..."
            />
          )}
          {form.assignmentType === 'team_leader' && (
            <FormSelect
              label="Select Team Leader"
              required
              value={form.teamLeaderUid}
              onChange={(e) => setForm({ ...form, teamLeaderUid: e.target.value, assigneeUid: e.target.value })}
              options={teamLeaders.map((tl) => ({ value: tl.uid || tl.id, label: `${tl.fullName || tl.email} (${tl.designation})` }))}
              placeholder="Choose Team Leader..."
            />
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" disabled={busy}>
              <ClipboardList className="h-4 w-4" /> {busy ? 'Assigning...' : 'Assign Task'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Review / Approve / Reject / Reassign Modal */}
      <Modal
        isOpen={Boolean(reviewTask)}
        onClose={() => setReviewTask(null)}
        title={reviewTask ? `Manage Task — ${reviewTask.title}` : ''}
        subtitle={reviewTask ? `Current Status: ${reviewTask.status} • Assigned to: ${reviewTask.assigneeName || reviewTask.teamName || '—'}` : ''}
      >
        {reviewTask && (
          <form onSubmit={handleReviewSubmit} className="space-y-4">
            {reviewTask.workSubmissionNotes && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950">
                <div className="font-bold">Submitted Work Notes:</div>
                <p className="mt-1">{reviewTask.workSubmissionNotes}</p>
                {reviewTask.workSubmissionLink && (
                  <p className="mt-1 font-semibold">Reference: {reviewTask.workSubmissionLink}</p>
                )}
              </div>
            )}

            <FormSelect
              label="Next Status Action"
              value={reviewAction}
              onChange={(e) => setReviewAction(e.target.value)}
              options={['Under Review', 'Approved', 'Rejected', 'Reassigned']}
            />

            {reviewAction === 'Reassigned' && (
              <FormSelect
                label="Reassign To Staff Member"
                required
                value={reassignUid}
                onChange={(e) => setReassignUid(e.target.value)}
                options={activeStaff.map((s) => ({ value: s.uid || s.id, label: `${s.fullName || s.email} (${s.designation})` }))}
                placeholder="Select new assignee..."
              />
            )}

            <FormTextarea
              label="Review / Reassignment Notes"
              rows={3}
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              placeholder="Provide approval feedback, rejection reason, or reassignment instructions..."
            />

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReviewTask(null)}>Cancel</Button>
              <Button type="submit" variant="cta" disabled={busy}>
                {reviewAction === 'Approved' ? <CheckCircle2 className="h-4 w-4" /> : reviewAction === 'Rejected' ? <XCircle className="h-4 w-4" /> : <RefreshCw className="h-4 w-4" />}
                {busy ? 'Updating...' : `Confirm ${reviewAction}`}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
