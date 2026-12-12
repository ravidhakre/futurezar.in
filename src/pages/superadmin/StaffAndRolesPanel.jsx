import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  KeyRound,
  Mail,
  Phone,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  UserCog,
  UserX,
  Users,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { STAFF_DESIGNATIONS, STAFF_ROLE_OPTIONS } from '../../lib/roleRouting';
import {
  DEFAULT_PERMISSION_CATALOG,
  deleteCustomRole,
  saveCustomRole,
  saveStaffProfile,
  saveTeam,
  toggleStaffStatus,
} from '../../services/superAdminService';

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

export function StaffManagementPanel({ users = [], staff = [], teams = [], tasks = [], customRoles = [], onRefresh, onNotify }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState(null);
  const [busy, setBusy] = useState(false);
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

  const handleSelectRegisteredUser = (selectedUid) => {
    const u = users.find((x) => (x.uid || x.id) === selectedUid);
    if (!u) {
      setForm((prev) => ({ ...prev, uid: selectedUid }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      uid: u.uid || u.id,
      email: u.email || prev.email,
      fullName: u.displayName || prev.fullName,
      mobile: u.mobile || prev.mobile,
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Staff Management</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Activate verified user accounts into staff roles, assign departments, reporting managers, teams, and granular permissions.
          </p>
        </div>
        <Button variant="cta" size="sm" onClick={openCreateModal}>
          <Plus className="h-4 w-4" /> Activate / Add Staff Member
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={staff}
        searchableKeys={['fullName', 'email', 'mobile', 'designation', 'department', 'teamName']}
        filterKey="status"
      />

      <Modal
        isOpen={Boolean(selectedProfile)}
        onClose={() => setSelectedProfile(null)}
        title={selectedProfile ? `Full Staff Details — ${selectedProfile.fullName || selectedProfile.email}` : ''}
        subtitle={selectedProfile ? `UID: ${selectedProfile.uid || selectedProfile.id}` : ''}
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
        subtitle="Select an existing registered FutureZar user or enter their verified Firebase Auth UID. Staff can never edit their own role."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {users.length > 0 && (
            <FormSelect
              label="Pick Existing Registered User (Quick Fill)"
              value={form.uid}
              onChange={(e) => handleSelectRegisteredUser(e.target.value)}
              options={users.map((u) => ({
                value: u.uid || u.id,
                label: `${u.displayName || 'User'} (${u.email || u.id})`,
              }))}
              placeholder="Select registered user..."
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormInput
              label="Firebase Auth UID"
              required
              value={form.uid}
              onChange={(e) => setForm({ ...form, uid: e.target.value })}
              placeholder="Exact user UID"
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
              label="Full Name"
              required
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
            <FormInput
              label="Mobile Number"
              value={form.mobile}
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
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
              label="Status"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              options={['ACTIVE', 'INACTIVE']}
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
