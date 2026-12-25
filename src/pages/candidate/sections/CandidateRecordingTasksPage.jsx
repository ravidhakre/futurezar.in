import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, limit, query, where } from 'firebase/firestore';
import {
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  Film,
  Globe,
  Info,
  Loader2,
  PlayCircle,
  Search,
  Sparkles,
  Video,
} from 'lucide-react';
import { Card, KpiCard } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import Modal from '../../../components/common/Modal';
import LiveStatusBadge from '../../../components/common/LiveStatusBadge';
import { FormTextarea } from '../../../components/common/FormControls';
import { db } from '../../../lib/firebase';
import { useDemoCandidate } from '../../../context/DemoCandidateContext';
import { sortByIsoDesc, useRealtimeBundle } from '../../../lib/realtimeFirestore';
import {
  DATASET_ASSIGNMENT_STATUSES,
  OWNERSHIP_TYPE_META,
  filterCandidateAssignments,
  markCandidateTaskInProgress,
  resolveProjectOwnershipType,
} from '../../../services/datasetProjectsService';

const INITIAL_TASKS_STATE = {
  assignments: [],
};

export default function CandidateRecordingTasksPage({ authUid }) {
  const navigate = useNavigate();
  const { isDevDemoAllowed, isDemoActive } = useDemoCandidate();
  const showDevDemoRecorderLink = Boolean(import.meta.env.DEV && isDevDemoAllowed && isDemoActive && !authUid);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selectedTask, setSelectedTask] = useState(null);
  const [candidateNote, setCandidateNote] = useState('');
  const [starting, setStarting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Lazy Firestore subscription — ONLY mounted when Candidate opens My Recording Tasks!
  const { data, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !authUid) return null;
      return {
        assignments: {
          type: 'collection',
          query: query(
            collection(db, 'dataset_task_assignments'),
            where('candidateUid', '==', authUid),
            limit(150)
          ),
          sort: (items) => sortByIsoDesc(items, 'assignedAtIso'),
        },
      };
    },
    INITIAL_TASKS_STATE,
    [authUid]
  );

  const assignments = data.assignments || [];

  const filtered = useMemo(
    () => filterCandidateAssignments(assignments, { status: statusFilter, search }),
    [assignments, statusFilter, search]
  );

  const counts = useMemo(() => {
    const pendingOrAssigned = assignments.filter((a) => ['Pending', 'Assigned'].includes(a.status)).length;
    const inProgress = assignments.filter((a) => a.status === 'In Progress').length;
    const submitted = assignments.filter((a) => a.status === 'Submitted').length;
    const completed = assignments.filter((a) => a.status === 'Completed').length;
    return { total: assignments.length, pendingOrAssigned, inProgress, submitted, completed };
  }, [assignments]);

  const openDetails = (assignment) => {
    setSelectedTask(assignment);
    setCandidateNote(assignment.candidateNotes || '');
    setFeedback(null);
  };

  const handleStartTask = async (e) => {
    e.preventDefault();
    if (!selectedTask) return;
    setStarting(true);
    setFeedback(null);
    try {
      await markCandidateTaskInProgress(selectedTask.id, candidateNote);
      setSelectedTask((prev) => (prev ? { ...prev, status: 'In Progress', candidateNotes: candidateNote } : null));
      setFeedback({
        type: 'success',
        text: 'Task marked In Progress. Follow the recording requirements carefully.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Unable to update task status.',
      });
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF]">
                <ClipboardList className="h-3.5 w-3.5 text-[#38BDF8]" /> My Recording Tasks
              </span>
              <LiveStatusBadge status={syncStatus} />
            </div>
            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              Assigned Recording Tasks
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200/90">
              View tasks specifically assigned to you, read recording instructions and technical specifications, and track your task status in real time.
            </p>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard label="Total Assigned" value={String(counts.total)} subtitle="All recording tasks" tone="navy" icon={ClipboardList} />
        <KpiCard label="Pending / Assigned" value={String(counts.pendingOrAssigned)} subtitle="Ready to begin" tone="orange" icon={Clock} />
        <KpiCard label="In Progress / Submitted" value={`${counts.inProgress} / ${counts.submitted}`} subtitle="Active & awaiting review" tone="sky" icon={PlayCircle} />
        <KpiCard label="Completed" value={String(counts.completed)} subtitle="Approved tasks" tone="sky" icon={CheckCircle2} />
      </div>

      {/* Filters & Search */}
      <Card>
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-wrap gap-1.5">
            {['ALL', ...DATASET_ASSIGNMENT_STATUSES].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === st
                    ? 'bg-[#159BD7] text-white'
                    : 'border border-[#E5EAF0] bg-[#F8FAFC] text-[#16324F] hover:border-[#159BD7]'
                }`}
              >
                {st === 'ALL' ? `All (${assignments.length})` : st}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search task, project, language..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F]"
            />
          </div>
        </div>
      </Card>

      {/* Task Cards Grid */}
      {loading ? (
        <Card className="py-12 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#159BD7]" />
          <p className="mt-2 text-xs font-semibold text-[#64748B]">Loading your assigned recording tasks...</p>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
            <Sparkles className="h-6 w-6" />
          </div>
          <h2 className="mt-4 font-display text-lg font-bold text-[#16324F]">
            {assignments.length === 0 ? 'No Recording Tasks Assigned Yet' : 'No Matching Tasks'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs text-[#64748B]">
            {assignments.length === 0
              ? 'When FutureZar assigns a dataset recording task to your account, it will appear here automatically in real time.'
              : 'Try switching your status filter or clearing the search term.'}
          </p>
          {showDevDemoRecorderLink && (
            <div className="mt-5 flex justify-center">
              <Button
                size="sm"
                variant="cta"
                onClick={() => navigate('/candidate/tasks/demo-recording-task/record')}
              >
                <Video className="h-4 w-4" /> Open DEV Demo Recording Studio
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((item) => {
            const ow = resolveProjectOwnershipType(item);
            const req = item.recordingRequirements || {};
            return (
              <Card key={item.id} className="flex flex-col justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                        {OWNERSHIP_TYPE_META[ow]?.shortLabel || 'Recording Task'}
                      </Badge>
                      {item.projectCategory && <Badge variant="neutral">{item.projectCategory}</Badge>}
                    </div>
                    <Badge autoStatus>{item.status || 'Assigned'}</Badge>
                  </div>

                  <h3 className="mt-3 font-display text-base font-bold text-[#16324F]">
                    {item.taskTitle}
                  </h3>
                  <p className="mt-0.5 text-xs font-medium text-[#159BD7]">{item.projectName}</p>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#64748B]">
                    {item.taskInstructions}
                  </p>

                  {(item.status === 'Revision Requested' || item.status === 'Rejected') && item.qcNotes && (
                    <div
                      className={`mt-2.5 rounded-xl border px-3 py-2 text-[11px] ${
                        item.status === 'Revision Requested'
                          ? 'border-orange-200 bg-orange-50 text-orange-950'
                          : 'border-rose-200 bg-rose-50 text-rose-900'
                      }`}
                    >
                      <strong>QC Feedback:</strong> {item.qcNotes}
                    </div>
                  )}

                  <div className="mt-3.5 flex flex-wrap gap-2 text-[11px] text-[#475569]">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F8FAFC] border border-[#E5EAF0] px-2.5 py-1">
                      <Globe className="h-3 w-3 text-[#159BD7]" /> {item.language || 'English'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-[#F8FAFC] border border-[#E5EAF0] px-2.5 py-1">
                      <Clock className="h-3 w-3 text-[#159BD7]" /> {item.expectedDurationMinutes || 15} min target
                    </span>
                    {req.resolution && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#F8FAFC] border border-[#E5EAF0] px-2.5 py-1">
                        <Film className="h-3 w-3 text-[#159BD7]" /> {req.resolution}
                      </span>
                    )}
                    {item.deadline && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-orange-50 border border-[#FF8A35]/25 px-2.5 py-1 text-[#E67420] font-semibold">
                        <Calendar className="h-3 w-3" /> Due {item.deadline}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5EAF0] pt-3">
                  <span className="text-[11px] text-[#64748B]">
                    {req.orientation || 'Standard framing'} • {req.audioRequired ? 'Audio required' : 'Video only'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => openDetails(item)}>
                      <Eye className="h-3.5 w-3.5" /> Specs
                    </Button>
                    {['Pending', 'Assigned', 'In Progress', 'Revision Requested'].includes(item.status) ? (
                      <Button
                        size="sm"
                        variant="cta"
                        onClick={() => navigate(`/candidate/tasks/${encodeURIComponent(item.id)}/record`)}
                      >
                        <Video className="h-3.5 w-3.5" />{' '}
                        {item.status === 'Revision Requested' ? 'Re-Record Revision' : 'Record Video'}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => navigate(`/candidate/tasks/${encodeURIComponent(item.id)}/record`)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> View Submission
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* TASK INSTRUCTIONS & REQUIREMENTS MODAL */}
      <Modal
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask ? selectedTask.taskTitle : ''}
        subtitle={selectedTask ? `${selectedTask.projectName} • Status: ${selectedTask.status}` : ''}
        size="lg"
      >
        {selectedTask && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge autoStatus>{selectedTask.status}</Badge>
              <Badge variant="sky">{selectedTask.language || 'English'}</Badge>
              <Badge variant="neutral">{selectedTask.expectedDurationMinutes || 15} min expected</Badge>
              {selectedTask.deadline && <Badge variant="warning">Deadline: {selectedTask.deadline}</Badge>}
            </div>

            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
              <div className="font-bold text-[#16324F]">Task Instructions</div>
              <p className="mt-1.5 whitespace-pre-line leading-relaxed text-[#334155]">
                {selectedTask.taskInstructions || 'Follow standard FutureZar recording guidelines.'}
              </p>
            </div>

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <div className="font-bold text-[#16324F]">Recording Requirements</div>
              <dl className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-[#64748B]">Resolution</dt>
                  <dd className="mt-0.5 font-semibold text-[#16324F]">
                    {selectedTask.recordingRequirements?.resolution || '1080p Full HD'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Orientation</dt>
                  <dd className="mt-0.5 font-semibold text-[#16324F]">
                    {selectedTask.recordingRequirements?.orientation || 'Landscape (16:9)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Format / Audio</dt>
                  <dd className="mt-0.5 font-semibold text-[#16324F]">
                    {selectedTask.recordingRequirements?.videoFormat || 'MP4'} •{' '}
                    {selectedTask.recordingRequirements?.audioRequired ? 'Audio On' : 'Video Only'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B]">Clip Length</dt>
                  <dd className="mt-0.5 font-semibold text-[#16324F]">
                    {selectedTask.recordingRequirements?.minDurationSec ?? 60}s –{' '}
                    {selectedTask.recordingRequirements?.maxDurationSec ?? 600}s
                  </dd>
                </div>
                {selectedTask.recordingRequirements?.notes && (
                  <div className="col-span-2 sm:col-span-3">
                    <dt className="text-[#64748B]">Additional Notes</dt>
                    <dd className="mt-0.5 font-medium text-[#16324F]">
                      {selectedTask.recordingRequirements.notes}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {selectedTask.adminNotes && (
              <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-3.5 text-[#16324F]">
                <div className="font-bold">Coordinator Note</div>
                <p className="mt-1">{selectedTask.adminNotes}</p>
              </div>
            )}

            {selectedTask.qcNotes && (
              <div
                className={`rounded-xl border p-3.5 ${
                  selectedTask.status === 'Revision Requested'
                    ? 'border-orange-200 bg-orange-50 text-orange-950'
                    : selectedTask.status === 'Rejected'
                      ? 'border-rose-200 bg-rose-50 text-rose-900'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                <div className="font-bold">QC Reviewer Feedback</div>
                <p className="mt-1">{selectedTask.qcNotes}</p>
              </div>
            )}

            <div className="flex items-start gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-[11px] text-[#64748B]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
              <span>
                Use the built-in <strong>Video Recording Studio</strong> for FutureZar-owned dataset tasks. For external Client projects, continue using the external Recording App under <strong>Recording App &amp; Instructions</strong>.
              </span>
            </div>

            {feedback && (
              <div
                role="status"
                className={`rounded-xl border px-3.5 py-2.5 font-semibold ${
                  feedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {['Pending', 'Assigned', 'In Progress'].includes(selectedTask.status) && (
              <form onSubmit={handleStartTask} className="space-y-3 border-t border-[#E5EAF0] pt-3">
                <FormTextarea
                  label="Your Progress Note (Optional)"
                  rows={2}
                  value={candidateNote}
                  onChange={(e) => setCandidateNote(e.target.value)}
                  placeholder="Optional status note for your coordinator..."
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setSelectedTask(null)}>
                    Close
                  </Button>
                  <Button type="submit" variant="primary" size="sm" disabled={starting}>
                    <PlayCircle className="h-4 w-4" />
                    {starting
                      ? 'Saving...'
                      : selectedTask.status === 'In Progress'
                        ? 'Save Progress Note'
                        : 'Mark In Progress'}
                  </Button>
                  <Button
                    type="button"
                    variant="cta"
                    size="sm"
                    onClick={() => {
                      const targetId = selectedTask.id;
                      setSelectedTask(null);
                      navigate(`/candidate/tasks/${encodeURIComponent(targetId)}/record`);
                    }}
                  >
                    <Video className="h-4 w-4" /> Open Recording Studio
                  </Button>
                </div>
              </form>
            )}

            {!['Pending', 'Assigned', 'In Progress'].includes(selectedTask.status) && (
              <div className="flex justify-end">
                <Button type="button" variant="primary" size="sm" onClick={() => setSelectedTask(null)}>
                  Close
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
