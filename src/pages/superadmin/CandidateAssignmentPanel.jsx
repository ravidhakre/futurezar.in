import React, { useMemo, useState } from 'react';
import { History, UserCheck } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import Modal from '../../components/common/Modal';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { assignCandidateToStaff } from '../../services/superAdminService';

export default function CandidateAssignmentPanel({
  candidates = [],
  staff = [],
  teams = [],
  candidateAssignments = [],
  onRefresh,
  onNotify,
}) {
  const [locationFilter, setLocationFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState(null);
  const [hrUid, setHrUid] = useState('');
  const [tlUid, setTlUid] = useState('');
  const [teamId, setTeamId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const hrStaff = useMemo(
    () => staff.filter((s) => s.status === 'ACTIVE' && ['hr', 'hr_executive', 'hr_manager'].includes(s.staffRole)),
    [staff]
  );
  const teamLeaders = useMemo(
    () => staff.filter((s) => s.status === 'ACTIVE' && ['team_leader', 'operations_executive', 'management'].includes(s.staffRole)),
    [staff]
  );

  const filteredCandidates = useMemo(() => {
    return candidates.filter((c) => {
      if (locationFilter.trim()) {
        const loc = `${c.city || ''} ${c.state || ''}`.toLowerCase();
        if (!loc.includes(locationFilter.trim().toLowerCase())) return false;
      }
      if (statusFilter && (c.lifecycleState || 'Registration Pending') !== statusFilter) {
        return false;
      }
      if (dateFilter && c.createdAtIso && !c.createdAtIso.startsWith(dateFilter)) {
        return false;
      }
      return true;
    });
  }, [candidates, locationFilter, statusFilter, dateFilter]);

  const openAssignModal = (c) => {
    setSelectedCandidate(c);
    setHrUid(c.assignedHrUid || '');
    setTlUid(c.assignedTeamLeaderUid || '');
    setTeamId(c.assignedTeamId || '');
    setNote('');
  };

  const handleAssign = async (e) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    setBusy(true);
    try {
      const hr = hrStaff.find((s) => (s.uid || s.id) === hrUid);
      const tl = teamLeaders.find((s) => (s.uid || s.id) === tlUid);
      await assignCandidateToStaff({
        candidateUid: selectedCandidate.uid || selectedCandidate.id,
        candidateName: selectedCandidate.fullName || selectedCandidate.email,
        assignedHrUid: hrUid,
        assignedHrName: hr?.fullName || hr?.email || '',
        assignedTeamLeaderUid: tlUid,
        assignedTeamLeaderName: tl?.fullName || tl?.email || '',
        assignedTeamId: teamId,
        note,
      });
      setSelectedCandidate(null);
      onNotify?.(`Updated staff assignment for ${selectedCandidate.fullName || selectedCandidate.email}.`);
      await onRefresh?.();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to assign candidate.');
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: 'fullName',
      label: 'Candidate',
      render: (r) => (
        <div>
          <div className="font-semibold text-[#16324F]">{r.fullName || 'Candidate'}</div>
          <div className="text-xs text-[#64748B]">{r.email}</div>
        </div>
      ),
    },
    {
      key: 'location',
      label: 'Location',
      render: (r) => [r.city, r.state].filter(Boolean).join(', ') || '—',
    },
    {
      key: 'lifecycleState',
      label: 'Onboarding Status',
      render: (r) => <Badge autoStatus>{r.lifecycleState || 'Registration Pending'}</Badge>,
    },
    {
      key: 'assignedHrName',
      label: 'Assigned HR',
      render: (r) => r.assignedHrName ? <Badge variant="sky">{r.assignedHrName}</Badge> : <Badge variant="neutral">Unassigned</Badge>,
    },
    {
      key: 'assignedTeamLeaderName',
      label: 'Team Leader',
      render: (r) => r.assignedTeamLeaderName || '—',
    },
    {
      key: 'onboardingStage',
      label: 'Screening Stage',
      render: (r) => r.onboardingStage || 'Pending HR Review',
    },
    {
      key: 'actions',
      label: 'Assignment',
      align: 'right',
      render: (r) => (
        <Button size="sm" variant="primary" onClick={() => openAssignModal(r)}>
          <UserCheck className="h-3.5 w-3.5" /> {r.assignedHrUid ? 'Reassign' : 'Assign'}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Candidate Management &amp; Assignment</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Filter registered candidates by location, onboarding status, or registration date and assign/reassign them to HR Executives and Team Leaders.
        </p>
      </div>

      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <FormInput
            label="Filter by City / State"
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            placeholder="e.g., Pune, Maharashtra"
          />
          <FormSelect
            label="Filter by Lifecycle Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              'Registration Pending',
              'HR Verification',
              'KYC Pending',
              'Agreement Pending',
              'Under Review',
              'Approved',
              'Training Active',
              'Training Completed',
              'Work Active',
              'Suspended',
              'Rejected',
            ]}
            placeholder="All statuses"
          />
          <FormInput
            label="Filter by Registration Date"
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          />
        </div>
      </Card>

      <DataTable
        columns={columns}
        data={filteredCandidates}
        searchableKeys={['fullName', 'email', 'city', 'state', 'assignedHrName']}
      />

      <Card>
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <History className="h-5 w-5 text-[#159BD7]" /> Candidate Assignment History
        </div>
        <div className="mt-4 space-y-2.5">
          {candidateAssignments.length === 0 ? (
            <p className="text-xs text-[#64748B]">No candidate assignments recorded yet.</p>
          ) : (
            candidateAssignments.slice(0, 20).map((a) => (
              <div key={a.id} className="flex flex-col justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs sm:flex-row sm:items-center">
                <div>
                  <span className="font-bold text-[#16324F]">{a.candidateName}</span> → HR:{' '}
                  <span className="font-semibold text-[#159BD7]">{a.assignedHrName || 'Unassigned'}</span> • TL:{' '}
                  <span className="font-semibold text-[#16324F]">{a.assignedTeamLeaderName || 'None'}</span>
                  <div className="mt-0.5 text-[#64748B]">{a.note}</div>
                </div>
                <span className="shrink-0 text-[#64748B]">
                  {a.createdAtIso ? new Date(a.createdAtIso).toLocaleString() : 'Recorded'}
                </span>
              </div>
            ))
          )}
        </div>
      </Card>

      <Modal
        isOpen={Boolean(selectedCandidate)}
        onClose={() => setSelectedCandidate(null)}
        title={selectedCandidate ? `Assign Candidate — ${selectedCandidate.fullName || selectedCandidate.email}` : ''}
        subtitle="HR Executives can access only candidates explicitly assigned to them."
      >
        <form onSubmit={handleAssign} className="space-y-4">
          <FormSelect
            label="Assign HR Executive / Manager"
            value={hrUid}
            onChange={(e) => setHrUid(e.target.value)}
            options={hrStaff.map((s) => ({ value: s.uid || s.id, label: `${s.fullName || s.email} (${s.designation})` }))}
            placeholder="Unassigned"
          />
          <FormSelect
            label="Assign Team Leader (Optional)"
            value={tlUid}
            onChange={(e) => setTlUid(e.target.value)}
            options={teamLeaders.map((s) => ({ value: s.uid || s.id, label: `${s.fullName || s.email} (${s.designation})` }))}
            placeholder="None"
          />
          <FormSelect
            label="Assign Operational Team (Optional)"
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            options={teams.map((t) => ({ value: t.id, label: `${t.name} (${t.department})` }))}
            placeholder="None"
          />
          <FormTextarea
            label="Assignment Note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional instructions for HR or Team Leader..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setSelectedCandidate(null)}>Cancel</Button>
            <Button type="submit" variant="cta" disabled={busy}>
              {busy ? 'Saving...' : 'Save Assignment'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
