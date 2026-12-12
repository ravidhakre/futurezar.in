import React, { useMemo, useState } from 'react';
import { AlertCircle, Briefcase, CheckCircle2, Clock, Plus, ShieldCheck } from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import Modal from '../../../components/common/Modal';
import { FormInput, FormSelect } from '../../../components/common/FormControls';
import { INDUSTRIES } from '../../../data/mock/websiteData';
import {
  VENDOR_TASK_STATUSES,
  assignVendorTask,
  updateVendorTaskStatus,
} from '../../../services/vendorPortalService';

const EMPTY_TASK = {
  memberId: '',
  projectName: '',
  industry: INDUSTRIES[0]?.fullTitle || 'Household Activities',
  title: '',
  description: '',
  deadline: '',
  priority: 'Medium',
};

export default function VendorWorkSection({
  vendorUid,
  teamMembers = [],
  tasks = [],
  projectAssignments = [],
  onRefresh,
  onNotify,
}) {
  const activeMembers = useMemo(
    () => teamMembers.filter((m) => m.status === 'ACTIVE'),
    [teamMembers]
  );

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [taskForm, setTaskForm] = useState(EMPTY_TASK);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [reviewTask, setReviewTask] = useState(null);
  const [reviewStatus, setReviewStatus] = useState('Reviewed');
  const [reviewRemarks, setReviewRemarks] = useState('');

  const filteredTasks = useMemo(() => {
    if (statusFilter === 'ALL') return tasks;
    return tasks.filter((t) => t.status === statusFilter);
  }, [tasks, statusFilter]);

  const handleAssignTask = async (e) => {
    e.preventDefault();
    setFormError('');
    const member = activeMembers.find((m) => m.id === taskForm.memberId);
    if (!member) {
      setFormError('Select an active team member. Disabled team members cannot receive assignments.');
      return;
    }
    setSaving(true);
    try {
      await assignVendorTask(vendorUid, member, taskForm);
      setTaskForm(EMPTY_TASK);
      setCreateOpen(false);
      if (onNotify) onNotify(`Assigned "${taskForm.title}" to ${member.fullName}.`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setFormError(err?.message || 'Unable to assign task.');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewSubmit = async (e) => {
    e.preventDefault();
    if (!reviewTask) return;
    setSaving(true);
    try {
      await updateVendorTaskStatus(reviewTask.id, {
        status: reviewStatus,
        reviewRemarks,
      });
      setReviewTask(null);
      setReviewRemarks('');
      if (onNotify) onNotify(`Updated task "${reviewTask.title}" status to ${reviewStatus}.`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setFormError(err?.message || 'Unable to update task status.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Work Management</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Assign permitted tasks strictly to active team members, monitor deadlines, and review submitted operational work.
          </p>
        </div>
        <Button
          variant="cta"
          size="sm"
          disabled={activeMembers.length === 0}
          onClick={() => {
            setFormError('');
            setTaskForm({ ...EMPTY_TASK, memberId: activeMembers[0]?.id || '' });
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" /> Assign Work to Active Member
        </Button>
      </div>

      {/* Governance notice */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-4 text-xs text-[#16324F]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
        <span>
          <strong>Tenant &amp; Finance Controls:</strong> Disabled team members are automatically blocked from receiving new assignments or submitting work. Operational task review here does not approve financial earnings — earnings approval remains strictly restricted to authorized FutureZar Finance / Super Admin governance.
        </span>
      </div>

      {/* Assigned Projects from FutureZar (Read-Only Scope) */}
      {projectAssignments.length > 0 && (
        <Card>
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-[#159BD7]" />
            <h2 className="font-display text-base font-bold text-[#16324F]">
              FutureZar Project Allocations ({projectAssignments.length})
            </h2>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {projectAssignments.map((a) => (
              <div key={a.id} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3.5 text-xs">
                <div className="font-bold text-[#16324F]">{a.projectTitle || a.projectId || 'Assigned Project'}</div>
                <div className="mt-1 text-[#64748B]">Contributor: {a.candidateName || a.candidateId || 'Team Pool'}</div>
                <div className="mt-2"><Badge autoStatus>{a.status || 'ACTIVE'}</Badge></div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Status Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {['ALL', ...VENDOR_TASK_STATUSES].map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-bold ${
              statusFilter === st
                ? 'bg-[#159BD7] text-white'
                : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
            }`}
          >
            {st === 'ALL' ? `All Tasks (${tasks.length})` : st}
          </button>
        ))}
      </div>

      {/* Tasks Table */}
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Task &amp; Project</th>
                <th className="px-4 py-3">Assigned Member</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Deadline</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Review / Submission</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    {activeMembers.length === 0
                      ? 'Add at least one active team member under My Team before assigning work.'
                      : 'No tasks match the selected status filter.'}
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t) => (
                  <tr key={t.id} className="hover:bg-[#EAF7FF]/25">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#16324F]">{t.title}</div>
                      <div className="text-[11px] text-[#64748B]">{t.projectName} • {t.industry}</div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold text-[#16324F]">
                      {t.assigneeName || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge variant={t.priority === 'Critical' || t.priority === 'High' ? 'warning' : 'neutral'}>
                        {t.priority || 'Medium'}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" /> {t.deadline || 'No deadline'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge autoStatus>{t.status}</Badge>
                    </td>
                    <td className="max-w-[200px] truncate px-4 py-3 text-[#64748B]">
                      {t.reviewRemarks || t.submissionNotes || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setReviewTask(t);
                          setReviewStatus(t.status === 'Submitted' ? 'Reviewed' : t.status);
                          setReviewRemarks(t.reviewRemarks || '');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2.5 py-1 text-[11px] font-semibold text-[#159BD7] hover:bg-[#EAF7FF]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Update / Review
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ASSIGN WORK MODAL */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Assign Permitted Work"
        subtitle="Only ACTIVE team members in your vendor roster are eligible."
      >
        <form onSubmit={handleAssignTask} className="space-y-4">
          {formError && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" /> {formError}
            </div>
          )}
          <div>
            <label htmlFor="vtask-member" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
              Active Team Member <span className="text-[#FF8A35]">*</span>
            </label>
            <select
              id="vtask-member"
              required
              value={taskForm.memberId}
              onChange={(e) => setTaskForm({ ...taskForm, memberId: e.target.value })}
              className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
            >
              <option value="">Select active team member...</option>
              {activeMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName} — {m.designation} ({m.inviteStatus})
                </option>
              ))}
            </select>
          </div>
          <FormInput
            label="Task Title"
            required
            value={taskForm.title}
            onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
            placeholder="e.g., Retail Shelf Audit Batch #12"
          />
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <FormInput
              label="Project Name"
              required
              value={taskForm.projectName}
              onChange={(e) => setTaskForm({ ...taskForm, projectName: e.target.value })}
              placeholder="e.g., Retail Checkout Dataset"
            />
            <FormSelect
              label="Industry"
              options={INDUSTRIES.map((i) => i.fullTitle)}
              value={taskForm.industry}
              onChange={(e) => setTaskForm({ ...taskForm, industry: e.target.value })}
            />
            <FormSelect
              label="Priority"
              options={['Low', 'Medium', 'High', 'Critical']}
              value={taskForm.priority}
              onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}
            />
            <FormInput
              label="Deadline"
              type="date"
              value={taskForm.deadline}
              onChange={(e) => setTaskForm({ ...taskForm, deadline: e.target.value })}
            />
          </div>
          <FormInput
            label="Instructions / Description"
            value={taskForm.description}
            onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
            placeholder="Operational steps and quality expectations"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" size="sm" disabled={saving}>
              {saving ? 'Assigning...' : 'Assign Work'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* REVIEW / STATUS MODAL */}
      <Modal
        isOpen={Boolean(reviewTask)}
        onClose={() => setReviewTask(null)}
        title="Review Operational Task Status"
        subtitle={reviewTask ? `${reviewTask.title} • ${reviewTask.assigneeName}` : ''}
      >
        {reviewTask && (
          <form onSubmit={handleReviewSubmit} className="space-y-4">
            <FormSelect
              label="Operational Task Status"
              options={VENDOR_TASK_STATUSES}
              value={reviewStatus}
              onChange={(e) => setReviewStatus(e.target.value)}
            />
            <FormInput
              label="Operational Review Remarks"
              value={reviewRemarks}
              onChange={(e) => setReviewRemarks(e.target.value)}
              placeholder="Notes on completion quality or follow-up"
            />
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-[11px] text-[#64748B]">
              Marking a task Reviewed or Completed updates operational progress only; financial earnings require authorized Finance / Super Admin approval.
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setReviewTask(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={saving}>
                {saving ? 'Saving...' : 'Save Status'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
