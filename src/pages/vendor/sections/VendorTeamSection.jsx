import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  Lock,
  Power,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import Modal from '../../../components/common/Modal';
import { FormInput, FormSelect } from '../../../components/common/FormControls';
import { formatCurrency } from '../../../utils/formatters';
import {
  VENDOR_DESIGNATIONS,
  inviteVendorTeamMember,
  setVendorTeamMemberStatus,
  updateVendorTeamMember,
} from '../../../services/vendorPortalService';

const EMPTY_INVITE = {
  fullName: '',
  email: '',
  mobile: '',
  designation: VENDOR_DESIGNATIONS[0],
  city: '',
  skills: '',
  notes: '',
};

export default function VendorTeamSection({
  vendorUid,
  teamMembers = [],
  tasks = [],
  workReports = [],
  onRefresh,
  onNotify,
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [addOpen, setAddOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState(EMPTY_INVITE);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [createdInvite, setCreatedInvite] = useState(null);

  const [editMember, setEditMember] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [viewMember, setViewMember] = useState(null);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teamMembers.filter((m) => {
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (q) {
        const hay = `${m.fullName} ${m.email} ${m.mobile} ${m.designation} ${m.city} ${m.inviteCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [teamMembers, search, statusFilter]);

  const memberStatsMap = useMemo(() => {
    const map = new Map();
    for (const m of teamMembers) {
      const mTasks = tasks.filter((t) => t.memberId === m.id);
      const mReports = workReports.filter((r) => r.memberId === m.id || (m.linkedUid && r.memberUid === m.linkedUid));
      const approvedEarnings = mReports
        .filter((r) => String(r.approvalStatus || '').toLowerCase() === 'approved')
        .reduce((s, r) => s + Number(r.earningAmount || 0), 0);
      const totalHours = mReports.reduce((s, r) => s + Number(r.workHours || 0), 0);
      map.set(m.id, {
        assignedCount: mTasks.length,
        completedCount: mTasks.filter((t) => ['Completed', 'Reviewed'].includes(t.status)).length,
        approvedEarnings,
        totalHours,
        tasks: mTasks,
        reports: mReports,
      });
    }
    return map;
  }, [teamMembers, tasks, workReports]);

  const handleCreateInvite = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const res = await inviteVendorTeamMember(vendorUid, inviteForm);
      setCreatedInvite({
        fullName: inviteForm.fullName,
        email: inviteForm.email.trim().toLowerCase(),
        inviteCode: res.inviteCode,
      });
      setInviteForm(EMPTY_INVITE);
      if (onNotify) onNotify(`Invitation created for ${inviteForm.fullName} (${res.inviteCode}).`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setFormError(err?.message || 'Unable to invite team member.');
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (member) => {
    setEditMember(member);
    setEditForm({
      fullName: member.fullName || '',
      email: member.email || '',
      mobile: member.mobile || '',
      designation: member.designation || VENDOR_DESIGNATIONS[0],
      city: member.city || '',
      skills: member.skills || '',
      notes: member.notes || '',
    });
    setFormError('');
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editMember) return;
    setFormError('');
    setSaving(true);
    try {
      await updateVendorTeamMember(editMember, editForm);
      setEditMember(null);
      if (onNotify) onNotify(`Updated team member profile for ${editForm.fullName}.`);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setFormError(err?.message || 'Unable to update team member.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (member) => {
    const nextStatus = member.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
    try {
      await setVendorTeamMemberStatus(member, nextStatus);
      if (onNotify) {
        onNotify(
          nextStatus === 'DISABLED'
            ? `${member.fullName} disabled. Historical work and earnings are preserved; new work assignments are blocked.`
            : `${member.fullName} re-enabled for active work assignments.`
        );
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      if (onNotify) onNotify(err?.message || 'Unable to change team member status.');
    }
  };

  const copyInviteLink = (inviteCode) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      const url = `${window.location.origin}/register?role=candidate&vendorInvite=${encodeURIComponent(inviteCode)}`;
      navigator.clipboard.writeText(url).catch(() => {});
      if (onNotify) onNotify('Invitation registration link copied to clipboard.');
    }
  };

  const viewStats = viewMember ? memberStatsMap.get(viewMember.id) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">My Team</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Invite team members via Spark-compatible verified registration linking, edit permitted details, and enable or disable active status. Permanent deletion is disabled to protect work &amp; earnings history.
          </p>
        </div>
        <Button
          variant="cta"
          size="sm"
          onClick={() => {
            setCreatedInvite(null);
            setFormError('');
            setAddOpen(true);
          }}
        >
          <UserPlus className="h-4 w-4" /> Add Team Member
        </Button>
      </div>

      {/* Spark Workflow Banner */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-4 text-xs text-[#16324F]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
        <span>
          <strong>Verified Onboarding Policy (Spark-Compatible):</strong> Vendors create invitation entries only — never passwords or Firebase Auth accounts on a worker&apos;s behalf. Team members register and verify their own email/phone, then link to your team. Once verified, email and mobile become permanently read-only for Vendors.
        </span>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search team members by name, email, mobile, designation, or invite code..."
          className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none sm:max-w-md"
        />
        <div className="flex gap-1.5">
          {['ALL', 'ACTIVE', 'DISABLED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold ${
                statusFilter === st
                  ? 'bg-[#16324F] text-white'
                  : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
              }`}
            >
              {st === 'ALL' ? `All (${teamMembers.length})` : st}
            </button>
          ))}
        </div>
      </div>

      {/* Team Directory Table */}
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Team Member</th>
                <th className="px-4 py-3">Designation</th>
                <th className="px-4 py-3">Contact &amp; Verification</th>
                <th className="px-4 py-3">Linking Status</th>
                <th className="px-4 py-3">Work / Earnings</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {filteredMembers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    {teamMembers.length === 0
                      ? 'No team members added yet. Click "Add Team Member" to create your first onboarding invitation.'
                      : 'No team members match your filter.'}
                  </td>
                </tr>
              ) : (
                filteredMembers.map((m) => {
                  const stats = memberStatsMap.get(m.id) || { assignedCount: 0, completedCount: 0, approvedEarnings: 0 };
                  return (
                    <tr key={m.id} className="hover:bg-[#EAF7FF]/25">
                      <td className="px-4 py-3">
                        <div className="font-bold text-[#16324F]">{m.fullName}</div>
                        <div className="text-[11px] text-[#64748B]">{m.city || 'Location not set'} • {m.inviteCode}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge variant="sky">{m.designation}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 text-[#16324F]">
                          <span>{m.email}</span>
                          {m.emailVerified && (
                            <span title="Verified Email (Read-Only)" className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                              <Lock className="h-2.5 w-2.5" /> Verified
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[#64748B]">
                          <span>{m.mobile}</span>
                          {m.phoneVerified && (
                            <span title="Verified Phone (Read-Only)" className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                              <Lock className="h-2.5 w-2.5" /> Verified
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge variant={m.inviteStatus === 'LINKED' ? 'success' : 'warning'}>
                          {m.inviteStatus === 'LINKED' ? 'Verified & Linked' : 'Invited (Pending Link)'}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-semibold text-[#16324F]">
                          {stats.completedCount}/{stats.assignedCount} tasks done
                        </div>
                        <div className="text-[11px] font-bold text-emerald-700">
                          {formatCurrency(stats.approvedEarnings)} approved
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge variant={m.status === 'ACTIVE' ? 'success' : 'danger'}>
                          {m.status}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewMember(m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#EAF7FF]"
                            title="View Member Details, Work & Earnings"
                          >
                            <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2 py-1 text-[11px] font-semibold text-[#16324F] hover:bg-[#F5F8FA]"
                            title="Edit Permitted Profile Details"
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[#64748B]" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(m)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                              m.status === 'ACTIVE'
                                ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                                : 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                          >
                            <Power className="h-3 w-3" /> {m.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* ADD TEAM MEMBER MODAL (INVITATION FLOW) */}
      <Modal
        isOpen={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Team Member (Verified Invitation Flow)"
        subtitle="Create a team roster entry. The team member registers & verifies their own FutureZar account — never create passwords on their behalf."
      >
        {createdInvite ? (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <div className="font-bold">Team Member Invitation Created</div>
                <p className="mt-1">
                  Share the registration link below with <strong>{createdInvite.fullName}</strong> ({createdInvite.email}). Once they register and verify their email address, their account links securely to your vendor team.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div>
                <div className="text-[#64748B]">Invite Reference Code</div>
                <div className="font-mono text-sm font-bold text-[#16324F]">{createdInvite.inviteCode}</div>
              </div>
              <Button size="sm" variant="primary" onClick={() => copyInviteLink(createdInvite.inviteCode)}>
                <Copy className="h-3.5 w-3.5" /> Copy Invite Link
              </Button>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => setAddOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateInvite} className="space-y-4">
            {formError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" /> {formError}
              </div>
            )}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <FormInput
                label="Full Name"
                required
                value={inviteForm.fullName}
                onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
                placeholder="e.g., Arjun Deshpande"
              />
              <FormInput
                label="Email Address"
                type="email"
                required
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                placeholder="member@example.in"
              />
              <FormInput
                label="Mobile Number"
                type="tel"
                required
                value={inviteForm.mobile}
                onChange={(e) => setInviteForm({ ...inviteForm, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                placeholder="10-digit mobile number"
              />
              <FormSelect
                label="Assigned Role / Designation"
                required
                options={VENDOR_DESIGNATIONS}
                value={inviteForm.designation}
                onChange={(e) => setInviteForm({ ...inviteForm, designation: e.target.value })}
              />
              <FormInput
                label="City / Work Location"
                value={inviteForm.city}
                onChange={(e) => setInviteForm({ ...inviteForm, city: e.target.value })}
                placeholder="e.g., Bengaluru"
              />
              <FormInput
                label="Skills / Work Category"
                value={inviteForm.skills}
                onChange={(e) => setInviteForm({ ...inviteForm, skills: e.target.value })}
                placeholder="e.g., Warehouse POV, Retail Audit"
              />
            </div>
            <FormInput
              label="Operational Notes (Optional)"
              value={inviteForm.notes}
              onChange={(e) => setInviteForm({ ...inviteForm, notes: e.target.value })}
              placeholder="Shift availability or assignment notes"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={saving}>
                <UserPlus className="h-4 w-4" /> {saving ? 'Creating Invitation...' : 'Create Team Invitation'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* EDIT TEAM MEMBER MODAL (VERIFIED EMAIL/MOBILE READ-ONLY) */}
      <Modal
        isOpen={Boolean(editMember)}
        onClose={() => setEditMember(null)}
        title="Edit Team Member Profile"
        subtitle={editMember ? `${editMember.fullName} • ${editMember.inviteCode}` : ''}
      >
        {editMember && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {formError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0" /> {formError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <FormInput
                label="Full Name"
                required
                value={editForm.fullName || ''}
                onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
              />
              <FormSelect
                label="Designation"
                options={VENDOR_DESIGNATIONS}
                value={editForm.designation || VENDOR_DESIGNATIONS[0]}
                onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })}
              />
              <div>
                <FormInput
                  label={editMember.emailVerified ? 'Email Address (Verified — Read-Only)' : 'Email Address (Unverified)'}
                  type="email"
                  disabled={Boolean(editMember.emailVerified)}
                  value={editForm.email || ''}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                />
                {editMember.emailVerified && (
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    Locked after verification. Only the account owner can initiate a Firebase email change.
                  </p>
                )}
              </div>
              <div>
                <FormInput
                  label={editMember.phoneVerified ? 'Mobile Number (Verified — Read-Only)' : 'Mobile Number (Unverified)'}
                  disabled={Boolean(editMember.phoneVerified)}
                  value={editForm.mobile || ''}
                  onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                />
                {editMember.phoneVerified && (
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    Locked after phone verification. Future phone changes require a secure verification flow.
                  </p>
                )}
              </div>
              <FormInput
                label="City"
                value={editForm.city || ''}
                onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
              />
              <FormInput
                label="Skills"
                value={editForm.skills || ''}
                onChange={(e) => setEditForm({ ...editForm, skills: e.target.value })}
              />
            </div>

            <FormInput
              label="Operational Notes"
              value={editForm.notes || ''}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
            />

            <div className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-[11px] text-[#64748B]">
              Permanent deletion is disabled to protect historical work and earnings records. Use Enable / Disable from the team roster instead.
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditMember(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={saving}>
                {saving ? 'Saving...' : 'Save Permitted Changes'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* VIEW MEMBER DETAILS MODAL */}
      <Modal
        isOpen={Boolean(viewMember)}
        onClose={() => setViewMember(null)}
        title={viewMember ? viewMember.fullName : 'Team Member Details'}
        subtitle={viewMember ? `${viewMember.designation} • ${viewMember.status}` : ''}
      >
        {viewMember && viewStats && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
              <div>
                <div className="text-[#64748B]">Email</div>
                <div className="font-bold text-[#16324F]">{viewMember.email} {viewMember.emailVerified ? '(Verified)' : ''}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Mobile</div>
                <div className="font-bold text-[#16324F]">{viewMember.mobile} {viewMember.phoneVerified ? '(Verified)' : ''}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Assigned / Completed Tasks</div>
                <div className="font-bold text-[#16324F]">{viewStats.assignedCount} assigned • {viewStats.completedCount} done</div>
              </div>
              <div>
                <div className="text-[#64748B]">Individual Approved Earnings</div>
                <div className="font-display text-sm font-extrabold text-emerald-700">
                  {formatCurrency(viewStats.approvedEarnings)} ({viewStats.totalHours}h logged)
                </div>
              </div>
            </div>

            <div>
              <div className="mb-2 font-bold text-[#16324F]">Assigned &amp; Completed Work ({viewStats.tasks.length})</div>
              {viewStats.tasks.length === 0 ? (
                <p className="text-[#64748B]">No tasks assigned to this member yet.</p>
              ) : (
                <div className="max-h-40 space-y-2 overflow-y-auto">
                  {viewStats.tasks.map((t) => (
                    <div key={t.id} className="flex items-center justify-between rounded-xl border border-[#E5EAF0] p-2.5">
                      <div>
                        <div className="font-bold text-[#16324F]">{t.title}</div>
                        <div className="text-[11px] text-[#64748B]">{t.projectName} • Due: {t.deadline || 'None'}</div>
                      </div>
                      <Badge autoStatus>{t.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={() => setViewMember(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
