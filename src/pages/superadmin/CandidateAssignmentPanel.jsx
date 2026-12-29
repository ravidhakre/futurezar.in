import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  History,
  Landmark,
  Loader2,
  Mail,
  Phone,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormInput } from '../../components/common/FormControls';
import {
  assignCandidateToStaff,
  removeCandidateAssignment,
} from '../../services/superAdminService';
import { viewCandidatePayoutDetailsAudited } from '../../services/superAdminFinanceService';
import {
  CANDIDATE_ASSIGNMENT_FILTERS,
  CANDIDATE_DIRECTORY_VIEWS,
  computeCandidateDirectoryCounts,
  filterCandidatesByDirectoryView,
} from '../../services/candidateDirectoryHelper';
import { formatCandidatePhoneDisplay } from '../../utils/phoneValidation';
import {
  formatCandidateDeviceSummary,
  formatCandidateIndustryDisplay,
} from '../../data/deviceModels';
import { formatLanguageOptionLabel, getPortalLanguageMeta } from '../../i18n/portalLanguages';

function getPrimaryStaffUid(c) {
  return c.assignedStaffUid || c.assignedHrUid || null;
}

function getPrimaryStaffName(c) {
  return c.assignedStaffName || c.assignedHrName || null;
}

export default function CandidateAssignmentPanel({
  candidates = [],
  staff = [],
  vendors = [],
  candidateAssignments = [],
  initialView = 'ALL',
  initialAssignFilter = 'ALL',
  filterNonce = 0,
  onNotify,
}) {
  const [directoryView, setDirectoryView] = useState(initialView);
  const [assignmentFilter, setAssignmentFilter] = useState(initialAssignFilter);
  const [search, setSearch] = useState('');
  const [unassignedPage, setUnassignedPage] = useState(1);
  const [assignedPage, setAssignedPage] = useState(1);
  const PAGE_SIZE = 25;
  const [selectedCandidate, setSelectedCandidate] = useState(null);
  const [detailCandidate, setDetailCandidate] = useState(null);
  const [payoutDetails, setPayoutDetails] = useState(null);
  const [loadingPayout, setLoadingPayout] = useState(false);
  const [staffUid, setStaffUid] = useState('');
  const [tlUid, setTlUid] = useState('');
  const [vendorUid, setVendorUid] = useState('');
  const [projectName, setProjectName] = useState('');
  const [showOptional, setShowOptional] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDirectoryView(initialView || 'ALL');
    setAssignmentFilter(initialAssignFilter || 'ALL');
    setUnassignedPage(1);
    setAssignedPage(1);
  }, [initialView, initialAssignFilter, filterNonce]);

  useEffect(() => {
    setUnassignedPage(1);
    setAssignedPage(1);
  }, [directoryView, assignmentFilter, search]);

  const activeStaff = useMemo(
    () => staff.filter((s) => s.status === 'ACTIVE'),
    [staff]
  );

  const teamLeaders = useMemo(
    () =>
      activeStaff.filter((s) =>
        ['team_leader', 'hr_manager', 'operations_executive', 'management'].includes(s.staffRole)
      ),
    [activeStaff]
  );

  const directoryCounts = useMemo(
    () => computeCandidateDirectoryCounts(candidates),
    [candidates]
  );

  const filteredCandidates = useMemo(
    () =>
      filterCandidatesByDirectoryView(candidates, {
        view: directoryView,
        assignmentFilter,
        search,
      }),
    [candidates, directoryView, assignmentFilter, search]
  );

  const unassignedCandidates = useMemo(
    () => filteredCandidates.filter((c) => !getPrimaryStaffUid(c)),
    [filteredCandidates]
  );

  const assignedCandidates = useMemo(
    () => filteredCandidates.filter((c) => Boolean(getPrimaryStaffUid(c))),
    [filteredCandidates]
  );

  const totalUnassignedPages = Math.max(1, Math.ceil(unassignedCandidates.length / PAGE_SIZE));
  const pagedUnassigned = unassignedCandidates.slice(
    (unassignedPage - 1) * PAGE_SIZE,
    unassignedPage * PAGE_SIZE
  );
  const totalAssignedPages = Math.max(1, Math.ceil(assignedCandidates.length / PAGE_SIZE));
  const pagedAssigned = assignedCandidates.slice(
    (assignedPage - 1) * PAGE_SIZE,
    assignedPage * PAGE_SIZE
  );

  const openDetailModal = (cand) => {
    setDetailCandidate(cand);
    setPayoutDetails(null);
  };

  const handleLoadAuditedPayout = async () => {
    if (!detailCandidate) return;
    setLoadingPayout(true);
    try {
      const res = await viewCandidatePayoutDetailsAudited(
        detailCandidate.uid || detailCandidate.id,
        'Super Admin candidate full profile review'
      );
      setPayoutDetails(res);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to load payout profile.');
    } finally {
      setLoadingPayout(false);
    }
  };

  const openAssignModal = (cand) => {
    setSelectedCandidate(cand);
    setStaffUid(getPrimaryStaffUid(cand) || '');
    setTlUid(cand.assignedTeamLeaderUid || '');
    setVendorUid(cand.assignedVendorUid || '');
    setProjectName(cand.assignedProjectName || '');
    setShowOptional(Boolean(cand.assignedTeamLeaderUid || cand.assignedVendorUid || cand.assignedProjectName));
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    if (!selectedCandidate) return;
    if (!staffUid) {
      onNotify?.('Please select one primary responsible staff member.');
      return;
    }

    setBusy(true);
    try {
      const chosenStaff = activeStaff.find((s) => (s.uid || s.id) === staffUid);
      const chosenTl = teamLeaders.find((s) => (s.uid || s.id) === tlUid);
      const chosenVendor = vendors.find((v) => (v.vendorUid || v.ownerUid || v.id) === vendorUid);

      await assignCandidateToStaff({
        candidateUid: selectedCandidate.uid || selectedCandidate.id,
        candidateName: selectedCandidate.fullName || selectedCandidate.email,
        assignedStaffUid: staffUid,
        assignedStaffName: chosenStaff?.fullName || chosenStaff?.email || 'Staff Member',
        assignedStaffRole: chosenStaff?.staffRole || 'employee',
        assignedTeamLeaderUid: tlUid || '',
        assignedTeamLeaderName: chosenTl?.fullName || chosenTl?.email || '',
        assignedVendorUid: vendorUid || '',
        assignedVendorName: chosenVendor?.businessName || '',
        assignedProjectName: projectName.trim(),
        previousAssignedUid: getPrimaryStaffUid(selectedCandidate),
        previousAssignedName: getPrimaryStaffName(selectedCandidate),
        workStatus: selectedCandidate.workStatus || 'Pending',
      });

      setSelectedCandidate(null);
      onNotify?.(
        `Assigned ${selectedCandidate.fullName || selectedCandidate.email} to ${chosenStaff?.fullName || chosenStaff?.email}. All dashboards updated live.`
      );
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save candidate assignment.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAssignment = async () => {
    if (!selectedCandidate) return;
    setBusy(true);
    try {
      await removeCandidateAssignment({
        candidateUid: selectedCandidate.uid || selectedCandidate.id,
        candidateName: selectedCandidate.fullName || selectedCandidate.email,
        previousAssignedUid: getPrimaryStaffUid(selectedCandidate),
        previousAssignedName: getPrimaryStaffName(selectedCandidate),
      });
      setSelectedCandidate(null);
      onNotify?.(`Removed assignment for ${selectedCandidate.fullName || selectedCandidate.email}.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to remove assignment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Candidate Management &amp; Assignment</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            View every registered candidate in real time across verification stages, and assign a responsible staff member in one step.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, mobile, city, staff..."
            className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-9 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
          />
        </div>
      </div>

      {/* Live Candidate Directory KPIs (Clickable to Switch View Immediately) */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiCard
          label="All Candidates"
          value={String(directoryCounts.all)}
          subtitle={`${directoryCounts.assigned} assigned • ${directoryCounts.unassigned} unassigned`}
          tone="sky"
          icon={Users}
          onClick={() => {
            setDirectoryView('ALL');
            setAssignmentFilter('ALL');
          }}
        />
        <KpiCard
          label="Pending Verification"
          value={String(directoryCounts.pendingVerification)}
          subtitle="Registration & HR queue"
          tone="orange"
          icon={Clock}
          onClick={() => {
            setDirectoryView('PENDING_VERIFICATION');
            setAssignmentFilter('ALL');
          }}
        />
        <KpiCard
          label="Verified Candidates"
          value={String(directoryCounts.verified)}
          subtitle="Approved & active"
          tone="emerald"
          icon={UserCheck}
          onClick={() => {
            setDirectoryView('VERIFIED');
            setAssignmentFilter('ALL');
          }}
        />
        <KpiCard
          label="Rejected / Suspended"
          value={String(directoryCounts.rejectedSuspended)}
          subtitle="Restricted accounts"
          tone="navy"
          icon={ShieldAlert}
          onClick={() => {
            setDirectoryView('REJECTED_SUSPENDED');
            setAssignmentFilter('ALL');
          }}
        />
      </div>

      {/* 4 Verification View Tabs + Assignment Split Filter */}
      <Card className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Candidate verification views">
          {CANDIDATE_DIRECTORY_VIEWS.map((tab) => {
            const count =
              tab.id === 'ALL'
                ? directoryCounts.all
                : tab.id === 'PENDING_VERIFICATION'
                  ? directoryCounts.pendingVerification
                  : tab.id === 'VERIFIED'
                    ? directoryCounts.verified
                    : directoryCounts.rejectedSuspended;
            const active = directoryView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDirectoryView(tab.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#159BD7] text-white shadow-xs'
                    : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7]/50 hover:text-[#16324F]'
                }`}
              >
                {tab.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {CANDIDATE_ASSIGNMENT_FILTERS.map((af) => {
            const active = assignmentFilter === af.id;
            const cnt =
              af.id === 'ALL'
                ? directoryCounts.all
                : af.id === 'UNASSIGNED'
                  ? directoryCounts.unassigned
                  : directoryCounts.assigned;
            return (
              <button
                key={af.id}
                type="button"
                onClick={() => setAssignmentFilter(af.id)}
                className={`rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  active
                    ? 'bg-[#16324F] text-white'
                    : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#475569] hover:border-[#159BD7]/50'
                }`}
              >
                {af.label} ({cnt})
              </button>
            );
          })}
        </div>
      </Card>

      {/* SECTION A: UNASSIGNED CANDIDATES */}
      {assignmentFilter !== 'ASSIGNED' && (
      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-[#E5EAF0] px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#16324F]">
              Unassigned Candidates ({unassignedCandidates.length})
            </h2>
            <p className="text-xs text-[#64748B]">Candidates awaiting a primary responsible staff member.</p>
          </div>
          <Badge variant="warning">Action Needed</Badge>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Candidate Name</th>
                <th className="px-4 py-3">Email &amp; Mobile</th>
                <th className="px-4 py-3">City</th>
                <th className="px-4 py-3">Registration Date</th>
                <th className="px-4 py-3">Current Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {pagedUnassigned.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#64748B]">
                    All candidates are currently assigned.
                  </td>
                </tr>
              ) : (
                pagedUnassigned.map((c) => (
                  <tr key={c.id} className="hover:bg-[#EAF7FF]/25">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#16324F]">{c.fullName || 'Candidate'}</div>
                      <div className="text-[11px] text-[#64748B]">{c.candidateId || (c.uid || c.id || '').slice(0, 12)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 font-medium text-[#16324F]">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
                        <span>{c.email || '—'}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[#64748B]">
                        <Phone className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
                        <span>{formatCandidatePhoneDisplay(c)}</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {c.createdAtIso ? new Date(c.createdAtIso).toLocaleDateString('en-IN') : '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge autoStatus>{c.workStatus || c.lifecycleState || 'Pending'}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => openDetailModal(c)}>
                          <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
                        </Button>
                        <Button size="sm" variant="cta" onClick={() => openAssignModal(c)}>
                          <UserPlus className="h-3.5 w-3.5" /> Assign
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {totalUnassignedPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5EAF0] px-4 py-3 text-xs text-[#64748B]">
            <span>Page {unassignedPage} of {totalUnassignedPages} ({unassignedCandidates.length} unassigned)</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={unassignedPage <= 1} onClick={() => setUnassignedPage((p) => p - 1)}>Prev</Button>
              <Button size="sm" variant="outline" disabled={unassignedPage >= totalUnassignedPages} onClick={() => setUnassignedPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
      )}

      {/* SECTION B: ASSIGNED CANDIDATES */}
      {assignmentFilter !== 'UNASSIGNED' && (
      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-[#E5EAF0] px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#16324F]">
              Assigned Candidates ({assignedCandidates.length})
            </h2>
            <p className="text-xs text-[#64748B]">Each candidate has one primary responsible staff member.</p>
          </div>
          <Badge variant="sky">Live Synced</Badge>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
            <thead className="bg-[#F5F8FA] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              <tr>
                <th className="px-4 py-3">Candidate Name</th>
                <th className="px-4 py-3">Email &amp; Mobile</th>
                <th className="px-4 py-3">Assigned Staff Member</th>
                <th className="px-4 py-3">Team Leader</th>
                <th className="px-4 py-3">Vendor / Project</th>
                <th className="px-4 py-3">Assignment Date</th>
                <th className="px-4 py-3">Work Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF0] bg-white">
              {pagedAssigned.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-[#64748B]">
                    No assigned candidates yet. Click Assign on any unassigned candidate above.
                  </td>
                </tr>
              ) : (
                pagedAssigned.map((c) => (
                  <tr key={c.id} className="hover:bg-[#EAF7FF]/25">
                    <td className="px-4 py-3">
                      <div className="font-bold text-[#16324F]">{c.fullName || 'Candidate'}</div>
                      <div className="text-[11px] text-[#64748B]">{[c.city, c.state].filter(Boolean).join(', ') || '—'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 font-medium text-[#16324F]">
                        <Mail className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
                        <span>{c.email || '—'}</span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[#64748B]">
                        <Phone className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
                        <span>{formatCandidatePhoneDisplay(c)}</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge variant="sky">{getPrimaryStaffName(c)}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {c.assignedTeamLeaderName || '—'}
                    </td>
                    <td className="px-4 py-3 text-[#64748B]">
                      {[c.assignedVendorName, c.assignedProjectName].filter(Boolean).join(' • ') || '—'}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[#64748B]">
                      {c.assignedAtIso ? new Date(c.assignedAtIso).toLocaleDateString('en-IN') : '—'}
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
                      <div className="inline-flex items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => openDetailModal(c)}>
                          <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Details
                        </Button>
                        <Button size="sm" variant="primary" onClick={() => openAssignModal(c)}>
                          Change
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {totalAssignedPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5EAF0] px-4 py-3 text-xs text-[#64748B]">
            <span>Page {assignedPage} of {totalAssignedPages} ({assignedCandidates.length} assigned)</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={assignedPage <= 1} onClick={() => setAssignedPage((p) => p - 1)}>Prev</Button>
              <Button size="sm" variant="outline" disabled={assignedPage >= totalAssignedPages} onClick={() => setAssignedPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
      )}

      {/* IMMUTABLE ASSIGNMENT HISTORY */}
      <Card>
        <div className="flex items-center gap-2 font-display text-base font-bold text-[#16324F]">
          <History className="h-4 w-4 text-[#159BD7]" /> Recent Assignment History
        </div>
        <div className="mt-3 space-y-2">
          {candidateAssignments.length === 0 ? (
            <p className="text-xs text-[#64748B]">No assignment activity recorded yet.</p>
          ) : (
            candidateAssignments.slice(0, 15).map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between gap-1 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5 text-xs sm:flex-row sm:items-center"
              >
                <div>
                  <span className="font-bold text-[#16324F]">{a.candidateName}</span>{' '}
                  <span className="text-[#64748B]">
                    {a.previousAssignedName ? `(was ${a.previousAssignedName}) → ` : '→ '}
                  </span>
                  <span className="font-semibold text-[#159BD7]">
                    {a.assignedToName || a.assignedHrName || 'Unassigned'}
                  </span>
                  <span className="ml-2 text-[#64748B]">by {a.assignedByEmail || 'Super Admin'}</span>
                </div>
                <span className="shrink-0 text-[11px] text-[#64748B]">
                  {a.createdAtIso ? new Date(a.createdAtIso).toLocaleString('en-IN') : 'Just now'}
                </span>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* FULL CANDIDATE DETAILS MODAL (SUPER ADMIN) */}
      <Modal
        isOpen={Boolean(detailCandidate)}
        onClose={() => {
          setDetailCandidate(null);
          setPayoutDetails(null);
        }}
        title={detailCandidate ? `Full Candidate Details — ${detailCandidate.fullName || detailCandidate.email}` : ''}
        subtitle={detailCandidate ? `ID: ${detailCandidate.candidateId || detailCandidate.uid || detailCandidate.id}` : ''}
      >
        {detailCandidate && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div>
                <span className="text-[#64748B]">Full Name</span>
                <strong className="mt-0.5 block text-[#16324F]">{detailCandidate.fullName || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Email Address</span>
                <strong className="mt-0.5 block text-[#16324F] break-all">{detailCandidate.email || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Mobile Number</span>
                <strong className="mt-0.5 block text-[#16324F]">{formatCandidatePhoneDisplay(detailCandidate)}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Location (City / State / PIN)</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {[detailCandidate.city, detailCandidate.state, detailCandidate.country, detailCandidate.pinCode]
                    .filter(Boolean)
                    .join(', ') || '—'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Preferred Portal Language</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {detailCandidate.preferredLanguage
                    ? formatLanguageOptionLabel(getPortalLanguageMeta(detailCandidate.preferredLanguage))
                    : 'English'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Education</span>
                <strong className="mt-0.5 block text-[#16324F]">{detailCandidate.education || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Work Preference</span>
                <strong className="mt-0.5 block text-[#16324F]">{detailCandidate.workPreference || '—'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Preferred Industry</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {formatCandidateIndustryDisplay(detailCandidate)}
                </strong>
              </div>
              <div className="sm:col-span-2">
                <span className="text-[#64748B]">Registered Recording Device</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {formatCandidateDeviceSummary(detailCandidate.recordingDevice) || '—'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Work Status / Lifecycle</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {detailCandidate.workStatus || 'Pending'} ({detailCandidate.lifecycleState || 'Registration Pending'})
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Registration Date</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {detailCandidate.createdAtIso ? new Date(detailCandidate.createdAtIso).toLocaleString('en-IN') : '—'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">Assigned Staff Member</span>
                <strong className="mt-0.5 block text-[#159BD7]">{getPrimaryStaffName(detailCandidate) || 'Unassigned'}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Team Leader / Vendor / Project</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {[detailCandidate.assignedTeamLeaderName, detailCandidate.assignedVendorName, detailCandidate.assignedProjectName]
                    .filter(Boolean)
                    .join(' • ') || '—'}
                </strong>
              </div>
            </div>

            {detailCandidate.screeningNotes && (
              <div className="rounded-xl border border-[#E5EAF0] p-3.5">
                <div className="font-bold text-[#16324F]">Staff / Screening Notes</div>
                <p className="mt-1 text-[#64748B]">{detailCandidate.screeningNotes}</p>
              </div>
            )}

            {/* Audited PAN & Bank Transfer Section */}
            <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-[#16324F]">
                  <Landmark className="h-4 w-4 text-[#159BD7]" /> PAN (TDS) &amp; Bank Transfer Details (Audited)
                </span>
                {!payoutDetails && (
                  <Button size="sm" variant="outline" disabled={loadingPayout} onClick={handleLoadAuditedPayout}>
                    {loadingPayout ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                    Log Audit &amp; View
                  </Button>
                )}
              </div>
              {payoutDetails && (
                payoutDetails.exists ? (
                  <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-[#E5EAF0] bg-white p-3 sm:grid-cols-2">
                    <div><span className="text-[#64748B]">Account Holder:</span> <strong>{payoutDetails.data.accountHolderName || '—'}</strong></div>
                    <div><span className="text-[#64748B]">Bank Name:</span> <strong>{payoutDetails.data.bankName || '—'}</strong></div>
                    <div><span className="text-[#64748B]">Account Number:</span> <strong className="font-mono">{payoutDetails.data.accountNumber || '—'}</strong></div>
                    <div><span className="text-[#64748B]">IFSC / Type:</span> <strong className="font-mono">{payoutDetails.data.ifscCode || '—'} ({payoutDetails.data.accountType || '—'})</strong></div>
                    <div className="sm:col-span-2"><span className="text-[#64748B]">PAN (TDS Only):</span> <strong className="font-mono">{payoutDetails.data.panNumber || 'Not Provided'}</strong></div>
                  </div>
                ) : (
                  <p className="mt-2 text-[#64748B]">Candidate has not saved PAN or Bank details yet.</p>
                )
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                size="sm"
                variant="cta"
                onClick={() => {
                  const target = detailCandidate;
                  setDetailCandidate(null);
                  setPayoutDetails(null);
                  openAssignModal(target);
                }}
              >
                <UserPlus className="h-3.5 w-3.5" /> {getPrimaryStaffUid(detailCandidate) ? 'Change Assignment' : 'Assign Staff'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => { setDetailCandidate(null); setPayoutDetails(null); }}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* SIMPLE ONE-STEP ASSIGNMENT MODAL */}
      <Modal
        isOpen={Boolean(selectedCandidate)}
        onClose={() => setSelectedCandidate(null)}
        title={
          selectedCandidate
            ? getPrimaryStaffUid(selectedCandidate)
              ? `Change Assignment — ${selectedCandidate.fullName || selectedCandidate.email}`
              : `Assign Candidate — ${selectedCandidate.fullName || selectedCandidate.email}`
            : ''
        }
        subtitle={
          selectedCandidate
            ? `${formatCandidatePhoneDisplay(selectedCandidate)} • ${[selectedCandidate.city, selectedCandidate.state].filter(Boolean).join(', ')}`
            : ''
        }
      >
        {selectedCandidate && (
          <form onSubmit={handleAssignSubmit} className="space-y-4">
            <div>
              <label htmlFor="assign-staff-select" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                Responsible Staff Member <span className="text-[#FF8A35]">*</span>
              </label>
              <select
                id="assign-staff-select"
                required
                value={staffUid}
                onChange={(e) => setStaffUid(e.target.value)}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              >
                <option value="">Select staff member...</option>
                {activeStaff.map((s) => (
                  <option key={s.uid || s.id} value={s.uid || s.id}>
                    {s.fullName || s.email} — {s.designation || s.staffRole}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowOptional((v) => !v)}
              className="text-xs font-semibold text-[#159BD7] hover:underline"
            >
              {showOptional ? '− Hide optional Team Leader / Vendor / Project' : '+ Add optional Team Leader, Vendor, or Project'}
            </button>

            {showOptional && (
              <div className="space-y-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div>
                  <label htmlFor="assign-tl-select" className="mb-1 block text-xs font-semibold text-[#16324F]">
                    Team Leader (Optional)
                  </label>
                  <select
                    id="assign-tl-select"
                    value={tlUid}
                    onChange={(e) => setTlUid(e.target.value)}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                  >
                    <option value="">None</option>
                    {teamLeaders.map((s) => (
                      <option key={s.uid || s.id} value={s.uid || s.id}>
                        {s.fullName || s.email} ({s.designation})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="assign-vendor-select" className="mb-1 block text-xs font-semibold text-[#16324F]">
                    Vendor Partner (Optional)
                  </label>
                  <select
                    id="assign-vendor-select"
                    value={vendorUid}
                    onChange={(e) => setVendorUid(e.target.value)}
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                  >
                    <option value="">None</option>
                    {vendors.map((v) => (
                      <option key={v.vendorUid || v.ownerUid || v.id} value={v.vendorUid || v.ownerUid || v.id}>
                        {v.businessName || v.ownerName || v.id}
                      </option>
                    ))}
                  </select>
                </div>

                <FormInput
                  label="Project Name (Optional)"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g., Retail Shelf Audit Batch 4"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5EAF0] pt-3">
              {getPrimaryStaffUid(selectedCandidate) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-rose-200 text-rose-700 hover:bg-rose-50"
                  disabled={busy}
                  onClick={handleRemoveAssignment}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove Assignment
                </Button>
              ) : (
                <span />
              )}

              <div className="flex gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setSelectedCandidate(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" variant="cta" disabled={busy}>
                  <CheckCircle2 className="h-4 w-4" /> {busy ? 'Saving...' : 'Assign'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
