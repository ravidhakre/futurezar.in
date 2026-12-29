import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  KeyRound,
  Loader2,
  Mail,
  MailPlus,
  Phone,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import AsyncPersonSearchPicker from '../../components/common/AsyncPersonSearchPicker';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import InternationalPhoneInput from '../../components/common/InternationalPhoneInput';
import { DEFAULT_COUNTRY_ISO2 } from '../../data/countries';
import { validateInternationalMobile } from '../../utils/phoneValidation';
import { STAFF_DESIGNATIONS, STAFF_ROLE_OPTIONS } from '../../lib/roleRouting';
import {
  DEFAULT_PERMISSION_CATALOG,
  deleteCustomRole,
  saveCustomRole,
  saveStaffProfile,
  saveTeam,
  toggleStaffStatus,
} from '../../services/superAdminService';
import {
  createStaffInvitation,
  fetchStaffInvitations,
  resendStaffInvitation,
  revokeStaffInvitation,
} from '../../services/staffInvitationService';

const DEPARTMENTS = [
  'Human Resources',
  'Operations',
  'Field Operations',
  'Quality Assurance',
  'Support & Helpdesk',
  'Finance & Settlements',
  'Enterprise & Vendors',
  'Management',
];

const INVITE_STATUS_VARIANT = {
  Pending: 'warning',
  Accepted: 'success',
  Expired: 'neutral',
  Revoked: 'danger',
};

/**
 * Reusable Staff Invitations Manager (Super Admin & Authorized HR).
 * Enforces actor-scoped role, department, and permission options on UI while
 * the Cloudflare Worker enforces the exact same constraints authoritatively server-side.
 */
export function StaffInvitationsWorkspace({
  staff = [],
  teams = [],
  customRoles = [],
  onNotify,
  compactHeader = false,
}) {
  const [invitations, setInvitations] = useState([]);
  const [capabilities, setCapabilities] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [actionBusyId, setActionBusyId] = useState('');
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [submittingInvite, setSubmittingInvite] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [manualLinkBanner, setManualLinkBanner] = useState(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [inviteForm, setInviteForm] = useState({
    fullName: '',
    email: '',
    countryCode: DEFAULT_COUNTRY_ISO2,
    nationalMobile: '',
    department: 'Human Resources',
    designation: 'HR Executive',
    staffRole: 'hr_executive',
    teamId: '',
    reportingManagerUid: '',
    customRoleId: '',
    permissions: ['candidates.view_assigned', 'candidates.screen', 'tasks.view_own', 'tasks.submit'],
  });

  const loadInvitations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchStaffInvitations();
      setInvitations(res.invitations || []);
      setCapabilities(res.actorCapabilities || null);
    } catch (err) {
      setError(err?.message || 'Unable to load staff invitations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInvitations();
  }, [loadInvitations]);

  const allowedRoleSet = useMemo(
    () => (capabilities?.allowedRoles ? new Set(capabilities.allowedRoles) : null),
    [capabilities]
  );
  const allowedDeptSet = useMemo(
    () => (capabilities?.allowedDepartments ? new Set(capabilities.allowedDepartments) : null),
    [capabilities]
  );
  const allowedPermSet = useMemo(
    () => (capabilities?.allowedPermissions ? new Set(capabilities.allowedPermissions) : null),
    [capabilities]
  );

  const roleOptions = useMemo(
    () => STAFF_ROLE_OPTIONS.filter((r) => !allowedRoleSet || allowedRoleSet.has(r.value)),
    [allowedRoleSet]
  );
  const deptOptions = useMemo(
    () => DEPARTMENTS.filter((d) => !allowedDeptSet || allowedDeptSet.has(d)),
    [allowedDeptSet]
  );
  const permOptions = useMemo(
    () => DEFAULT_PERMISSION_CATALOG.filter((p) => !allowedPermSet || allowedPermSet.has(p.key)),
    [allowedPermSet]
  );

  const activeManagers = useMemo(
    () =>
      staff.filter(
        (s) =>
          s.status === 'ACTIVE' &&
          ['team_leader', 'hr_manager', 'management', 'admin'].includes(s.staffRole)
      ),
    [staff]
  );

  const openInviteModal = () => {
    const defaultRole = roleOptions[0]?.value || 'hr_executive';
    const defaultDept = deptOptions[0] || 'Human Resources';
    setInviteForm({
      fullName: '',
      email: '',
      countryCode: DEFAULT_COUNTRY_ISO2,
      nationalMobile: '',
      department: defaultDept,
      designation: STAFF_DESIGNATIONS[0] || 'HR Executive',
      staffRole: defaultRole,
      teamId: '',
      reportingManagerUid: '',
      customRoleId: '',
      permissions: ['candidates.view_assigned', 'tasks.view_own', 'tasks.submit'].filter(
        (k) => !allowedPermSet || allowedPermSet.has(k)
      ),
    });
    setInviteError('');
    setInviteModalOpen(true);
  };

  const toggleInvitePerm = (key) => {
    setInviteForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(key)
        ? prev.permissions.filter((p) => p !== key)
        : [...prev.permissions, key],
    }));
  };

  const handleSendInvite = async (e) => {
    e.preventDefault();
    setInviteError('');
    const phoneCheck = validateInternationalMobile({
      countryCode: inviteForm.countryCode,
      nationalNumber: inviteForm.nationalMobile,
    });
    if (!phoneCheck.valid) {
      setInviteError(phoneCheck.error || 'Enter a valid mobile number.');
      return;
    }

    setSubmittingInvite(true);
    try {
      const teamObj = teams.find((t) => t.id === inviteForm.teamId);
      const mgrObj = activeManagers.find((m) => (m.uid || m.id) === inviteForm.reportingManagerUid);
      const res = await createStaffInvitation({
        fullName: inviteForm.fullName.trim(),
        email: inviteForm.email.trim(),
        mobile: phoneCheck.e164 || inviteForm.nationalMobile.trim(),
        department: inviteForm.department,
        designation: inviteForm.designation,
        staffRole: inviteForm.staffRole,
        teamId: inviteForm.teamId || '',
        teamName: teamObj?.name || '',
        teamLeaderUid: inviteForm.reportingManagerUid || '',
        teamLeaderName: mgrObj?.fullName || mgrObj?.email || '',
        reportingManagerUid: inviteForm.reportingManagerUid || '',
        reportingManagerName: mgrObj?.fullName || mgrObj?.email || 'Super Admin',
        customRoleId: inviteForm.customRoleId || '',
        permissions: inviteForm.permissions,
      });
      setInviteModalOpen(false);
      if (res.manualInviteUrl) {
        setManualLinkBanner({
          email: res.invitation?.email || inviteForm.email.trim(),
          url: res.manualInviteUrl,
        });
        setCopiedLink(false);
      }
      onNotify?.(res.message || `Staff invitation created for ${inviteForm.email}.`);
      await loadInvitations();
    } catch (err) {
      setInviteError(err?.message || 'Unable to send staff invitation.');
    } finally {
      setSubmittingInvite(false);
    }
  };

  const handleResend = async (inv) => {
    setActionBusyId(`resend_${inv.inviteId}`);
    try {
      const res = await resendStaffInvitation(inv.inviteId);
      if (res.manualInviteUrl) {
        setManualLinkBanner({ email: inv.email, url: res.manualInviteUrl });
        setCopiedLink(false);
      }
      onNotify?.(res.message || `Invitation resent to ${inv.email}.`);
      await loadInvitations();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to resend invitation.');
    } finally {
      setActionBusyId('');
    }
  };

  const handleRevoke = async (inv) => {
    setActionBusyId(`revoke_${inv.inviteId}`);
    try {
      const res = await revokeStaffInvitation(inv.inviteId);
      onNotify?.(res.message || `Invitation revoked for ${inv.email}.`);
      await loadInvitations();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to revoke invitation.');
    } finally {
      setActionBusyId('');
    }
  };

  const filteredInvitations = useMemo(() => {
    if (statusFilter === 'ALL') return invitations;
    return invitations.filter((i) => i.status === statusFilter);
  }, [invitations, statusFilter]);

  const counts = useMemo(
    () => ({
      Pending: invitations.filter((i) => i.status === 'Pending').length,
      Accepted: invitations.filter((i) => i.status === 'Accepted').length,
      Expired: invitations.filter((i) => i.status === 'Expired').length,
      Revoked: invitations.filter((i) => i.status === 'Revoked').length,
    }),
    [invitations]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {compactHeader ? (
            <h2 className="font-display text-lg font-bold text-[#16324F]">Staff Invitations</h2>
          ) : (
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Staff Invitations</h1>
          )}
          <p className="mt-0.5 text-xs text-[#64748B]">
            Invite new staff members via single-use email-bound tokens. Staff access activates only after email verification and acceptance.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={loadInvitations} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button size="sm" variant="cta" onClick={openInviteModal}>
            <MailPlus className="h-4 w-4" /> Add / Invite New Staff
          </Button>
        </div>
      </div>

      {manualLinkBanner && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold">
              One-Time Invite Link Ready for {manualLinkBanner.email} (Email Gateway Pending Activation)
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  navigator.clipboard?.writeText(manualLinkBanner.url);
                  setCopiedLink(true);
                }}
              >
                <Copy className="h-3.5 w-3.5" /> {copiedLink ? 'Copied!' : 'Copy Invite Link'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setManualLinkBanner(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          <p className="mt-2 break-all rounded-xl border border-amber-200/80 bg-white px-3 py-2 font-mono text-[11px] text-[#16324F]">
            {manualLinkBanner.url}
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'ALL', label: `All (${invitations.length})` },
          { key: 'Pending', label: `Pending (${counts.Pending})` },
          { key: 'Accepted', label: `Accepted (${counts.Accepted})` },
          { key: 'Expired', label: `Expired (${counts.Expired})` },
          { key: 'Revoked', label: `Revoked (${counts.Revoked})` },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
              statusFilter === tab.key
                ? 'bg-[#16324F] text-white'
                : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7] hover:text-[#159BD7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Invitee</th>
                <th className="px-4 py-3">Role &amp; Dept</th>
                <th className="px-4 py-3">Manager / Team</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Dates (Created / Expiry / Accepted)</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {filteredInvitations.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    {loading ? 'Loading invitations...' : 'No staff invitations match this filter.'}
                  </td>
                </tr>
              ) : (
                filteredInvitations.map((inv) => (
                  <tr key={inv.inviteId} className="hover:bg-[#F5F8FA]/60">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#16324F]">{inv.fullName}</div>
                      <div className="text-[11px] text-[#64748B]">{inv.email}</div>
                      <div className="text-[11px] text-[#64748B]">{inv.mobile || '—'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="sky">{inv.designation || inv.staffRole}</Badge>
                      <div className="mt-1 text-[11px] text-[#64748B]">
                        {inv.department} • {inv.staffRole}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#475569]">
                      <div>{inv.reportingManagerName || 'Super Admin'}</div>
                      <div className="text-[11px] text-[#64748B]">{inv.teamName || 'No team'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={INVITE_STATUS_VARIANT[inv.status] || 'neutral'}>{inv.status}</Badge>
                      {inv.isExistingUser && (
                        <div className="mt-1 text-[10px] font-semibold text-[#0E76A8]">Reuses existing UID</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-[#64748B] space-y-0.5">
                      <div>Created: {inv.createdAtIso ? new Date(inv.createdAtIso).toLocaleDateString('en-IN') : '—'}</div>
                      <div>Expires: {inv.expiresAtIso ? new Date(inv.expiresAtIso).toLocaleDateString('en-IN') : '—'}</div>
                      {inv.acceptedAtIso && (
                        <div className="font-semibold text-emerald-700">
                          Accepted: {new Date(inv.acceptedAtIso).toLocaleDateString('en-IN')}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {(inv.status === 'Pending' || inv.status === 'Expired') && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actionBusyId === `resend_${inv.inviteId}`}
                            onClick={() => handleResend(inv)}
                          >
                            <Send className="h-3.5 w-3.5 text-[#159BD7]" />
                            {actionBusyId === `resend_${inv.inviteId}` ? 'Sending...' : 'Resend'}
                          </Button>
                        )}
                        {inv.status === 'Pending' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={actionBusyId === `revoke_${inv.inviteId}`}
                            onClick={() => handleRevoke(inv)}
                          >
                            <Ban className="h-3.5 w-3.5 text-rose-600" />
                            {actionBusyId === `revoke_${inv.inviteId}` ? 'Revoking...' : 'Revoke'}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Invite New Staff Modal */}
      <Modal
        isOpen={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        title="Add / Invite New Staff Member"
        subtitle="Sends a secure single-use invitation bound to this email address. Access activates only after verification and acceptance."
      >
        <form onSubmit={handleSendInvite} className="space-y-4">
          {capabilities?.isAuthorizedHr && (
            <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-3.5 py-2.5 text-xs text-[#16324F]">
              <strong>HR Invitation Scope:</strong> You can invite operational &amp; HR team roles within permitted departments. Privileged admin/super-admin roles and permissions remain locked to Super Admin.
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormInput
              label="Full Name"
              required
              value={inviteForm.fullName}
              onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
              placeholder="e.g., Priya Verma"
            />
            <FormInput
              label="Email Address"
              type="email"
              required
              value={inviteForm.email}
              onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
              placeholder="staff@futurezar.ai"
            />
            <div className="sm:col-span-2">
              <InternationalPhoneInput
                id="staff-invite-mobile"
                label="Mobile Number"
                required
                countryCode={inviteForm.countryCode}
                value={inviteForm.nationalMobile}
                onCountryChange={(iso2) => setInviteForm((prev) => ({ ...prev, countryCode: iso2 }))}
                onNumberChange={(val) => setInviteForm((prev) => ({ ...prev, nationalMobile: val }))}
                placeholder="Enter mobile number"
              />
            </div>
            <FormSelect
              label="Department"
              required
              value={inviteForm.department}
              onChange={(e) => setInviteForm({ ...inviteForm, department: e.target.value })}
              options={deptOptions}
            />
            <FormSelect
              label="Designation"
              required
              value={inviteForm.designation}
              onChange={(e) => setInviteForm({ ...inviteForm, designation: e.target.value })}
              options={STAFF_DESIGNATIONS}
            />
            <FormSelect
              label="Assigned Staff Role"
              required
              value={inviteForm.staffRole}
              onChange={(e) => setInviteForm({ ...inviteForm, staffRole: e.target.value })}
              options={roleOptions}
            />
            <FormSelect
              label="Reporting Manager"
              value={inviteForm.reportingManagerUid}
              onChange={(e) => setInviteForm({ ...inviteForm, reportingManagerUid: e.target.value })}
              options={activeManagers.map((m) => ({
                value: m.uid || m.id,
                label: `${m.fullName || m.email} (${m.designation || m.staffRole})`,
              }))}
              placeholder="Reports to Super Admin"
            />
            <FormSelect
              label="Assigned Team (Optional)"
              className="sm:col-span-2"
              value={inviteForm.teamId}
              onChange={(e) => setInviteForm({ ...inviteForm, teamId: e.target.value })}
              options={teams.map((t) => ({ value: t.id, label: `${t.name} (${t.department})` }))}
              placeholder="No team assigned"
            />
          </div>

          {customRoles.length > 0 && !capabilities?.isAuthorizedHr && (
            <FormSelect
              label="Apply Custom Role Template (Optional)"
              value={inviteForm.customRoleId}
              onChange={(e) => {
                const chosen = customRoles.find((cr) => cr.id === e.target.value || cr.roleId === e.target.value);
                setInviteForm((prev) => ({
                  ...prev,
                  customRoleId: e.target.value,
                  permissions: chosen ? chosen.permissions || [] : prev.permissions,
                }));
              }}
              options={customRoles.map((cr) => ({ value: cr.roleId || cr.id, label: cr.name }))}
              placeholder="None"
            />
          )}

          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#64748B]">
              Permitted Granular Permissions
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {permOptions.map((p) => (
                <label
                  key={p.key}
                  className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-xs font-medium text-[#16324F]"
                >
                  <input
                    type="checkbox"
                    checked={inviteForm.permissions.includes(p.key)}
                    onChange={() => toggleInvitePerm(p.key)}
                  />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>
          </div>

          {inviteError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{inviteError}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setInviteModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="cta" disabled={submittingInvite}>
              {submittingInvite ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Sending Invitation...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" /> Send Staff Invitation
                </>
              )}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function StaffManagementPanel({
  users = [],
  candidates = [],
  staff = [],
  teams = [],
  tasks = [],
  customRoles = [],
  initialSectionTab = 'active',
  onRefresh,
  onNotify,
}) {
  const [sectionTab, setSectionTab] = useState(initialSectionTab || 'active');
  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState('');
  const [showAdvancedRecovery, setShowAdvancedRecovery] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (initialSectionTab) setSectionTab(initialSectionTab);
  }, [initialSectionTab]);

  // Merge loaded candidates + users for instant (<5ms) progressive Quick Fill matches
  const quickFillPool = useMemo(() => {
    const byUid = new Map();
    for (const c of candidates || []) {
      const uid = c.uid || c.id;
      if (uid) byUid.set(uid, { ...c, uid });
    }
    for (const u of users || []) {
      const uid = u.uid || u.id;
      if (!uid) continue;
      const existing = byUid.get(uid);
      byUid.set(uid, existing ? { ...u, ...existing, uid } : { ...u, uid });
    }
    return Array.from(byUid.values());
  }, [candidates, users]);
  const [form, setForm] = useState({
    uid: '',
    email: '',
    fullName: '',
    mobile: '',
    staffRole: 'hr_executive',
    designation: 'HR Executive',
    department: 'Human Resources',
    teamId: '',
    teamLeaderUid: '',
    reportingManagerUid: '',
    customRoleId: '',
    status: 'ACTIVE',
    permissions: ['candidates.view_assigned', 'candidates.screen', 'tasks.view_own', 'tasks.submit'],
  });

  const staffByUid = useMemo(() => new Map(staff.map((s) => [s.uid || s.id, s])), [staff]);
  const teamLeaders = useMemo(
    () => staff.filter((s) => s.status === 'ACTIVE' && ['team_leader', 'hr_manager', 'management', 'admin'].includes(s.staffRole)),
    [staff]
  );

  const staffMetrics = useMemo(() => {
    const map = new Map();
    for (const s of staff) {
      const uid = s.uid || s.id;
      const ownTasks = tasks.filter((t) => t.assigneeUid === uid || t.teamLeaderUid === uid);
      const approved = ownTasks.filter((t) => t.status === 'Approved').length;
      const pending = ownTasks.filter((t) => !['Approved', 'Rejected'].includes(t.status)).length;
      map.set(uid, {
        totalTasks: ownTasks.length,
        approvedTasks: approved,
        pendingTasks: pending,
        completionRate: ownTasks.length > 0 ? `${Math.round((approved / ownTasks.length) * 100)}%` : '—',
      });
    }
    return map;
  }, [staff, tasks]);

  const openCreateModal = () => {
    setModalError('');
    setShowAdvancedRecovery(false);
    setForm({
      uid: '',
      email: '',
      fullName: '',
      mobile: '',
      staffRole: 'hr_executive',
      designation: 'HR Executive',
      department: 'Human Resources',
      teamId: '',
      teamLeaderUid: '',
      reportingManagerUid: '',
      customRoleId: '',
      status: 'ACTIVE',
      permissions: ['candidates.view_assigned', 'candidates.screen', 'tasks.view_own', 'tasks.submit'],
    });
    setModalOpen(true);
  };

  const openEditModal = (row) => {
    setModalError('');
    setShowAdvancedRecovery(false);
    setForm({
      uid: row.uid || row.id,
      email: row.email || '',
      fullName: row.fullName || '',
      mobile: row.mobile || '',
      staffRole: row.staffRole || 'employee',
      designation: row.designation || 'Operations Executive',
      department: row.department || 'Operations',
      teamId: row.teamId || '',
      teamLeaderUid: row.teamLeaderUid || '',
      reportingManagerUid: row.reportingManagerUid || '',
      customRoleId: row.customRoleId || '',
      status: row.status || 'ACTIVE',
      permissions: Array.isArray(row.permissions) ? row.permissions : [],
    });
    setModalOpen(true);
  };

  const handleSelectRegisteredUser = (picked) => {
    setModalError('');
    if (!picked) {
      setForm((prev) => ({ ...prev, uid: '' }));
      return;
    }
    if (typeof picked === 'string') {
      const u = quickFillPool.find((x) => (x.uid || x.id) === picked);
      if (!u) {
        setForm((prev) => ({ ...prev, uid: picked }));
        return;
      }
      setForm((prev) => ({
        ...prev,
        uid: u.uid || u.id,
        email: u.email || prev.email,
        fullName: u.fullName || u.displayName || prev.fullName,
        mobile: u.mobile || prev.mobile,
      }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      uid: picked.uid || picked.id || '',
      email: picked.email || prev.email,
      fullName: picked.fullName || picked.displayName || prev.fullName,
      mobile: picked.mobile || prev.mobile,
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!String(form.uid || '').trim()) {
      setModalError('Please search and select an existing registered FutureZar user above before saving.');
      return;
    }
    setModalError('');
    setBusy(true);
    try {
      const teamObj = teams.find((t) => t.id === form.teamId);
      const tlObj = staffByUid.get(form.teamLeaderUid);
      const mgrObj = staffByUid.get(form.reportingManagerUid);
      await saveStaffProfile({
        ...form,
        teamName: teamObj?.name || '',
        teamLeaderName: tlObj?.fullName || tlObj?.email || '',
        reportingManagerName: mgrObj?.fullName || mgrObj?.email || '',
      });
      setModalOpen(false);
      onNotify?.(`Saved staff access for ${form.fullName || form.email}.`);
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save staff profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (row) => {
    const nextStatus = row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await toggleStaffStatus(row.uid || row.id, nextStatus, row.fullName || row.email);
      onNotify?.(`${row.fullName || row.email} marked ${nextStatus}.`);
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to update staff status.');
    }
  };

  const togglePerm = (key) => {
    setForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(key)
        ? prev.permissions.filter((p) => p !== key)
        : [...prev.permissions, key],
    }));
  };

  const columns = [
    {
      key: 'fullName',
      label: 'Staff Member',
      render: (r) => (
        <div>
          <div className="font-semibold text-[#16324F]">{r.fullName || 'Unnamed Staff'}</div>
          <div className="text-[11px] text-[#64748B]">{r.staffRole || 'staff'}</div>
        </div>
      ),
    },
    {
      key: 'contact',
      label: 'Email & Mobile',
      render: (r) => (
        <div className="text-xs">
          <div className="flex items-center gap-1.5 font-medium text-[#16324F]">
            <Mail className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
            <span>{r.email || '—'}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[#64748B]">
            <Phone className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
            <span>{r.mobile || '—'}</span>
          </div>
        </div>
      ),
    },
    { key: 'designation', label: 'Designation', render: (r) => <Badge variant="sky">{r.designation || r.staffRole}</Badge> },
    { key: 'department', label: 'Department' },
    { key: 'teamName', label: 'Team / Leader', render: (r) => r.teamName || r.teamLeaderName || '—' },
    {
      key: 'perf',
      label: 'Task Performance',
      render: (r) => {
        const m = staffMetrics.get(r.uid || r.id) || { totalTasks: 0, approvedTasks: 0, completionRate: '—' };
        return (
          <span className="text-xs font-semibold text-[#16324F]">
            {m.approvedTasks}/{m.totalTasks} ({m.completionRate})
          </span>
        );
      },
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <Badge variant={r.status === 'ACTIVE' ? 'success' : 'danger'}>{r.status || 'INACTIVE'}</Badge>,
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex flex-wrap justify-end gap-1.5">
          <Button size="sm" variant="outline" onClick={() => setSelectedProfile(r)}>
            <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
          </Button>
          <Button size="sm" variant="outline" onClick={() => openEditModal(r)}>Edit</Button>
          <Button size="sm" variant={r.status === 'ACTIVE' ? 'outline' : 'primary'} onClick={() => handleToggle(r)}>
            {r.status === 'ACTIVE' ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
            {r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
          </Button>
        </div>
      ),
    },
  ];

  const activeStaffList = useMemo(() => staff.filter((s) => s.status === 'ACTIVE'), [staff]);
  const suspendedStaffList = useMemo(() => staff.filter((s) => s.status !== 'ACTIVE'), [staff]);
  const nonStaffUsers = useMemo(() => {
    const activeUids = new Set(activeStaffList.map((s) => s.uid || s.id));
    return users.filter((u) => !activeUids.has(u.uid || u.id));
  }, [users, activeStaffList]);

  const openActivateExistingUserModal = (userRow) => {
    setModalError('');
    setShowAdvancedRecovery(false);
    setForm({
      uid: userRow.uid || userRow.id,
      email: userRow.email || '',
      fullName: userRow.fullName || userRow.displayName || '',
      mobile: userRow.mobile || '',
      staffRole: 'hr_executive',
      designation: 'HR Executive',
      department: 'Human Resources',
      teamId: '',
      teamLeaderUid: '',
      reportingManagerUid: '',
      customRoleId: '',
      status: 'ACTIVE',
      permissions: ['candidates.view_assigned', 'candidates.screen', 'tasks.view_own', 'tasks.submit'],
    });
    setModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Staff Management</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Invite new staff via secure single-use links or activate existing registered FutureZar users into staff roles with granular permissions.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="sm" onClick={() => setSectionTab('invitations')}>
            <MailPlus className="h-4 w-4" /> Add / Invite New Staff
          </Button>
          <Button variant="cta" size="sm" onClick={openCreateModal}>
            <Plus className="h-4 w-4" /> Activate Existing User
          </Button>
        </div>
      </div>

      {/* Staff Management Sub-Sections */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5EAF0] pb-3">
        {[
          { id: 'active', label: `Active Staff (${activeStaffList.length})` },
          { id: 'suspended', label: `Suspended Staff (${suspendedStaffList.length})` },
          { id: 'invitations', label: 'Pending Invitations & Invite New Staff' },
          { id: 'registered_users', label: `Existing Registered Users (${nonStaffUsers.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSectionTab(tab.id)}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              sectionTab === tab.id
                ? 'bg-[#16324F] text-white shadow-xs'
                : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7] hover:text-[#159BD7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {sectionTab === 'active' && (
        <DataTable
          columns={columns}
          data={activeStaffList}
          searchableKeys={['fullName', 'email', 'mobile', 'designation', 'department', 'teamName']}
        />
      )}

      {sectionTab === 'suspended' && (
        <DataTable
          columns={columns}
          data={suspendedStaffList}
          searchableKeys={['fullName', 'email', 'mobile', 'designation', 'department', 'teamName']}
        />
      )}

      {sectionTab === 'invitations' && (
        <StaffInvitationsWorkspace
          staff={staff}
          teams={teams}
          customRoles={customRoles}
          onNotify={onNotify}
          compactHeader
        />
      )}

      {sectionTab === 'registered_users' && (
        <DataTable
          columns={[
            {
              key: 'displayName',
              label: 'Registered User',
              render: (u) => (
                <div>
                  <div className="font-semibold text-[#16324F]">{u.fullName || u.displayName || 'Registered User'}</div>
                  <div className="text-[11px] capitalize text-[#64748B]">
                    {[u.role || 'registered account', u.city].filter(Boolean).join(' • ')}
                  </div>
                </div>
              ),
            },
            { key: 'email', label: 'Email' },
            { key: 'mobile', label: 'Mobile', render: (u) => u.mobile || '—' },
            {
              key: 'actions',
              label: 'Action',
              align: 'right',
              render: (u) => (
                <Button size="sm" variant="primary" onClick={() => openActivateExistingUserModal(u)}>
                  <UserPlus className="h-3.5 w-3.5" /> Activate as Staff
                </Button>
              ),
            },
          ]}
          data={nonStaffUsers}
          searchableKeys={['fullName', 'displayName', 'email', 'mobile']}
        />
      )}

      <Modal
        isOpen={Boolean(selectedProfile)}
        onClose={() => setSelectedProfile(null)}
        title={selectedProfile ? `Full Staff Details — ${selectedProfile.fullName || selectedProfile.email}` : ''}
        subtitle={
          selectedProfile
            ? `${selectedProfile.designation || selectedProfile.staffRole || 'Staff'} • ${selectedProfile.department || 'Operations'}`
            : ''
        }
      >
        {selectedProfile && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div><span className="text-[#64748B]">Full Name</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.fullName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Email Address</span><strong className="mt-0.5 block text-[#16324F] break-all">{selectedProfile.email || '—'}</strong></div>
              <div><span className="text-[#64748B]">Mobile Number</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.mobile || '—'}</strong></div>
              <div><span className="text-[#64748B]">Account Status</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.status || 'INACTIVE'}</strong></div>
              <div><span className="text-[#64748B]">Designation</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.designation || '—'}</strong></div>
              <div><span className="text-[#64748B]">Role / Department</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.staffRole} • {selectedProfile.department || '—'}</strong></div>
              <div><span className="text-[#64748B]">Team / Team Leader</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.teamName || 'Unassigned'} • {selectedProfile.teamLeaderName || '—'}</strong></div>
              <div><span className="text-[#64748B]">Reporting Manager</span><strong className="mt-0.5 block text-[#16324F]">{selectedProfile.reportingManagerName || 'Super Admin'}</strong></div>
            </div>

            <div>
              <div className="mb-1.5 font-bold text-[#16324F]">
                Assigned Permissions ({(selectedProfile.permissions || []).length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(selectedProfile.permissions || []).length === 0 ? (
                  <span className="text-[#64748B]">Default role permissions</span>
                ) : (
                  selectedProfile.permissions.map((p) => (
                    <Badge key={p} variant="sky">{p}</Badge>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="mb-2 font-bold text-[#16324F]">Assigned Tasks &amp; Work History</div>
              <div className="max-h-40 space-y-2 overflow-y-auto">
                {tasks.filter((t) => t.assigneeUid === (selectedProfile.uid || selectedProfile.id)).length === 0 ? (
                  <p className="text-[#64748B]">No tasks assigned to this staff member yet.</p>
                ) : (
                  tasks
                    .filter((t) => t.assigneeUid === (selectedProfile.uid || selectedProfile.id))
                    .map((t) => (
                      <div key={t.id} className="flex items-center justify-between rounded-xl border border-[#E5EAF0] p-2.5">
                        <div>
                          <div className="font-bold text-[#16324F]">{t.title}</div>
                          <div className="text-[11px] text-[#64748B]">Deadline: {t.deadline || 'None'} • Priority: {t.priority}</div>
                        </div>
                        <Badge autoStatus>{t.status}</Badge>
                      </div>
                    ))
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  const target = selectedProfile;
                  setSelectedProfile(null);
                  openEditModal(target);
                }}
              >
                Edit Staff Profile
              </Button>
              <Button size="sm" variant="outline" onClick={() => setSelectedProfile(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Configure Staff Member Access"
        subtitle="Search and select an existing registered FutureZar user to link staff access cleanly without creating duplicate accounts. Staff can never edit their own role."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {modalError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{modalError}</span>
            </div>
          )}

          <AsyncPersonSearchPicker
            id="staff-pick-existing-user"
            label="Search Existing Registered User or Candidate (Quick Fill)"
            required
            type="users"
            value={form.uid}
            selectedDisplay={
              form.uid
                ? {
                    uid: form.uid,
                    fullName: form.fullName || form.email || 'Selected Registered Account',
                    email: form.email || '',
                    mobile: form.mobile || '',
                  }
                : null
            }
            localItems={quickFillPool}
            onSelect={handleSelectRegisteredUser}
            placeholder="Type candidate name, email, phone number, or Candidate ID..."
            helperText="Instant indexed search — selects and links the registered account internally without manual ID entry."
          />

          {form.uid && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/75 px-3 py-2 text-xs text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>Registered account linked internally.</strong> Saving updates staff access on this existing account and prevents duplicate accounts.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormInput
              label="Full Name"
              required
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
            <FormInput
              label="Email Address"
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="staff@futurezar.ai"
            />
            <FormInput
              label="Mobile Number"
              value={form.mobile}
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            />
            <FormSelect
              label="Status"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              options={['ACTIVE', 'INACTIVE']}
            />
            <FormSelect
              label="Portal Role"
              required
              value={form.staffRole}
              onChange={(e) => setForm({ ...form, staffRole: e.target.value })}
              options={STAFF_ROLE_OPTIONS}
            />
            <FormSelect
              label="Designation"
              required
              value={form.designation}
              onChange={(e) => setForm({ ...form, designation: e.target.value })}
              options={STAFF_DESIGNATIONS}
            />
            <FormSelect
              label="Department"
              required
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              options={DEPARTMENTS}
            />
            <FormSelect
              label="Assigned Team (Optional)"
              value={form.teamId}
              onChange={(e) => setForm({ ...form, teamId: e.target.value })}
              options={teams.map((t) => ({ value: t.id, label: `${t.name} (${t.department})` }))}
              placeholder="No team"
            />
            <FormSelect
              label="Team Leader / Reporting Manager"
              value={form.teamLeaderUid}
              onChange={(e) => setForm({ ...form, teamLeaderUid: e.target.value, reportingManagerUid: e.target.value })}
              options={teamLeaders.map((tl) => ({ value: tl.uid || tl.id, label: `${tl.fullName} (${tl.designation})` }))}
              placeholder="Reports to Super Admin"
            />
          </div>

          {customRoles.length > 0 && (
            <FormSelect
              label="Apply Custom Role Template (Optional)"
              value={form.customRoleId}
              onChange={(e) => {
                const chosen = customRoles.find((cr) => cr.id === e.target.value || cr.roleId === e.target.value);
                setForm((prev) => ({
                  ...prev,
                  customRoleId: e.target.value,
                  permissions: chosen ? chosen.permissions || [] : prev.permissions,
                }));
              }}
              options={customRoles.map((cr) => ({ value: cr.roleId || cr.id, label: cr.name }))}
              placeholder="None"
            />
          )}

          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#64748B]">Granular Permissions</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DEFAULT_PERMISSION_CATALOG.map((p) => (
                <label
                  key={p.key}
                  className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-xs font-medium text-[#16324F]"
                >
                  <input
                    type="checkbox"
                    checked={form.permissions.includes(p.key)}
                    onChange={() => togglePerm(p.key)}
                  />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Restricted Advanced Recovery — hidden from normal Add Staff workflow */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2">
            <button
              type="button"
              onClick={() => setShowAdvancedRecovery((v) => !v)}
              className="flex w-full items-center justify-between text-left text-[11px] font-semibold text-[#64748B] hover:text-[#16324F]"
            >
              <span>Advanced Account Recovery (Restricted)</span>
              <span>{showAdvancedRecovery ? 'Hide' : 'Show'}</span>
            </button>
            {showAdvancedRecovery && (
              <div className="mt-2.5 border-t border-slate-200/80 pt-2.5">
                <FormInput
                  label="Manual Internal Account Identifier (Recovery Only)"
                  value={form.uid}
                  onChange={(e) => setForm({ ...form, uid: e.target.value })}
                  placeholder="Only use when directed for emergency account recovery"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" disabled={busy}>
              {busy ? 'Saving...' : 'Save Staff Profile'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function RolePermissionPanel({ customRoles = [], onRefresh, onNotify }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [baseRole, setBaseRole] = useState('custom_staff');
  const [permissions, setPermissions] = useState(['tasks.view_own', 'tasks.submit']);
  const [busy, setBusy] = useState(false);

  const togglePerm = (key) => {
    setPermissions((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveCustomRole({ name, description, baseRole, permissions });
      setName('');
      setDescription('');
      onNotify?.(`Custom role "${name}" saved to Cloud Firestore.`);
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save custom role.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Role &amp; Permission Management</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Define custom staff roles and permission bundles. Super Admin privileges remain exclusively locked to server-issued Firebase Auth Custom Claims.
        </p>
      </div>

      <Card>
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <KeyRound className="h-5 w-5 text-[#159BD7]" /> Create Custom Staff Role
        </div>
        <form onSubmit={handleCreate} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormInput label="Role Name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Regional QA Coordinator" />
            <FormSelect label="Base Portal Dashboard" value={baseRole} onChange={(e) => setBaseRole(e.target.value)} options={STAFF_ROLE_OPTIONS} />
          </div>
          <FormTextarea label="Role Scope & Description" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe responsibilities and operational boundaries..." />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {DEFAULT_PERMISSION_CATALOG.map((p) => (
              <label key={p.key} className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-xs font-medium text-[#16324F]">
                <input type="checkbox" checked={permissions.includes(p.key)} onChange={() => togglePerm(p.key)} />
                <span>{p.label}</span>
              </label>
            ))}
          </div>
          <Button type="submit" variant="cta" size="sm" disabled={busy}>
            <Shield className="h-4 w-4" /> {busy ? 'Saving...' : 'Save Custom Role'}
          </Button>
        </form>
      </Card>

      <DataTable
        columns={[
          { key: 'name', label: 'Role Name', render: (r) => <span className="font-bold text-[#16324F]">{r.name}</span> },
          { key: 'baseRole', label: 'Portal Scope', render: (r) => <Badge variant="sky">{r.baseRole}</Badge> },
          { key: 'description', label: 'Description' },
          { key: 'permissions', label: 'Permissions', render: (r) => `${(r.permissions || []).length} enabled` },
          {
            key: 'actions',
            label: 'Action',
            align: 'right',
            render: (r) => (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await deleteCustomRole(r.roleId || r.id);
                  onNotify?.(`Deleted custom role ${r.name}.`);
                  await onRefresh?.();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            ),
          },
        ]}
        data={customRoles}
        searchableKeys={['name', 'baseRole', 'description']}
      />
    </div>
  );
}

export function TeamManagementPanel({ teams = [], staff = [], onRefresh, onNotify }) {
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('Operations');
  const [teamLeaderUid, setTeamLeaderUid] = useState('');
  const [memberUids, setMemberUids] = useState([]);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const activeStaff = useMemo(() => staff.filter((s) => s.status === 'ACTIVE'), [staff]);

  const toggleMember = (uid) => {
    setMemberUids((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const handleSaveTeam = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const tl = activeStaff.find((s) => (s.uid || s.id) === teamLeaderUid);
      await saveTeam({
        name,
        department,
        teamLeaderUid,
        teamLeaderName: tl?.fullName || tl?.email || '',
        memberUids,
        description,
      });
      setName('');
      setTeamLeaderUid('');
      setMemberUids([]);
      setDescription('');
      onNotify?.(`Team "${name}" saved and synced with member profiles.`);
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save team.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Team Management</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Create operational teams, assign Team Leaders, and allocate staff members. Team Leaders see only their authorized team records.
        </p>
      </div>

      <Card>
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <Users className="h-5 w-5 text-[#159BD7]" /> Create / Configure Team
        </div>
        <form onSubmit={handleSaveTeam} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormInput label="Team Name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., West Zone HR & Onboarding" />
            <FormSelect label="Department" value={department} onChange={(e) => setDepartment(e.target.value)} options={DEPARTMENTS} />
            <FormSelect
              label="Assign Team Leader"
              value={teamLeaderUid}
              onChange={(e) => setTeamLeaderUid(e.target.value)}
              options={activeStaff.map((s) => ({ value: s.uid || s.id, label: `${s.fullName || s.email} (${s.designation})` }))}
              placeholder="Select Team Leader..."
            />
          </div>
          <FormInput label="Team Description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Scope, city cluster, or project focus" />
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#64748B]">Assign Team Members ({memberUids.length} selected)</div>
            {activeStaff.length === 0 ? (
              <p className="text-xs text-[#64748B]">Activate staff members in Staff Management first to add them to a team.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {activeStaff.map((s) => {
                  const uid = s.uid || s.id;
                  return (
                    <label key={uid} className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3 py-2 text-xs font-medium text-[#16324F]">
                      <input type="checkbox" checked={memberUids.includes(uid)} onChange={() => toggleMember(uid)} />
                      <span className="truncate">{s.fullName || s.email} ({s.designation})</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          <Button type="submit" variant="cta" size="sm" disabled={busy}>
            <UserCog className="h-4 w-4" /> {busy ? 'Saving...' : 'Create Team'}
          </Button>
        </form>
      </Card>

      <DataTable
        columns={[
          { key: 'name', label: 'Team Name', render: (r) => <span className="font-bold text-[#16324F]">{r.name}</span> },
          { key: 'department', label: 'Department', render: (r) => <Badge variant="sky">{r.department}</Badge> },
          { key: 'teamLeaderName', label: 'Team Leader', render: (r) => r.teamLeaderName || 'Unassigned' },
          { key: 'members', label: 'Members', render: (r) => `${(r.memberUids || []).length} staff` },
          { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'ACTIVE' ? 'success' : 'neutral'}>{r.status || 'ACTIVE'}</Badge> },
        ]}
        data={teams}
        searchableKeys={['name', 'department', 'teamLeaderName']}
      />
    </div>
  );
}
