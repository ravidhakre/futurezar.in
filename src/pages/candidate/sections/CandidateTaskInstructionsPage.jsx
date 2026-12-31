import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Film,
  Globe,
  Info,
  ListChecks,
  Loader2,
  Lock,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Video,
  XCircle,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormCheckbox } from '../../../components/common/FormControls';
import { db } from '../../../lib/firebase';
import { useDemoCandidate } from '../../../context/DemoCandidateContext';
import {
  DEFAULT_QUALITY_CHECKLIST,
  OWNERSHIP_TYPE_META,
  formatConfiguredDurationLabel,
  parseStepByStepInstructions,
  resolveEffectiveRestrictions,
  resolveProjectOwnershipType,
  resolveTaskRequiredDuration,
} from '../../../services/datasetProjectsService';
import {
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  LOCKED_ASSIGNMENT_STATUSES,
  RECORDABLE_ASSIGNMENT_STATUSES,
  formatFileSize,
  runDeviceCompatibilityCheck,
} from '../../../services/videoRecordingEngine';
import { createBackblazeB2StorageAdapter } from '../../../services/videoStorageAdapter';
import { getTaskVideoSubmission } from '../../../services/videoSubmissionService';
import {
  formatAppealRemainingLabel,
  resolveTaskAppealState,
  submitCandidateTaskAppeal,
} from '../../../services/videoQcService';
import { getDevDemoAssignmentById } from './CandidateRecordingTasksPage';
import { useCandidateLanguage } from '../../../context/CandidateLanguageContext';
import { fetchTaskTranslation } from '../../../services/taskTranslationService';
import {
  CAPACITY_MESSAGES,
  fetchAssignmentSharedCapacity,
  formatCapacityDuration,
} from '../../../services/recordingCapacityService';

export default function CandidateTaskInstructionsPage({ authUid }) {
  const { assignmentId } = useParams();
  const navigate = useNavigate();
  const { isDevDemoAllowed, isDemoActive } = useDemoCandidate();
  const { language, languageMeta, t } = useCandidateLanguage();

  const [translationState, setTranslationState] = useState({
    loading: false,
    status: 'ORIGINAL_ENGLISH',
    translatedFields: null,
    fallbackReason: '',
    provider: '',
    cached: false,
  });
  const [showOriginalEnglish, setShowOriginalEnglish] = useState(false);

  const devDemoTask = useMemo(() => {
    if (!import.meta.env.DEV || !isDevDemoAllowed || !isDemoActive || authUid) return null;
    return getDevDemoAssignmentById(assignmentId);
  }, [assignmentId, authUid, isDevDemoAllowed, isDemoActive]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [assignment, setAssignment] = useState(null);
  const [existingSubmission, setExistingSubmission] = useState(null);
  const [sharedCapacity, setSharedCapacity] = useState(null);

  const [acknowledged, setAcknowledged] = useState(false);
  const [checkingDevice, setCheckingDevice] = useState(false);
  const [deviceResult, setDeviceResult] = useState(null);
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState('');
  const [appealNowMs, setAppealNowMs] = useState(() => Date.now());
  const storageAdapter = useMemo(() => createBackblazeB2StorageAdapter(), []);
  const [activeUploadLimit, setActiveUploadLimit] = useState({
    loaded: false,
    failed: false,
    maxFileSizeBytes: DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
    errorMessage: '',
  });

  useEffect(() => {
    if (!assignment?.id || devDemoTask) return undefined;
    let active = true;
    fetchAssignmentSharedCapacity(assignment.id, assignment)
      .then((cap) => {
        if (active && cap) setSharedCapacity(cap);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [assignment?.id, devDemoTask]);

  useEffect(() => {
    if (!assignment) return undefined;
    let mounted = true;
    storageAdapter.checkStatus().then((res) => {
      if (!mounted) return;
      if (res?.uploadPolicyLoaded === false) {
        setActiveUploadLimit({
          loaded: true,
          failed: true,
          maxFileSizeBytes: 0,
          errorMessage: res?.message || 'Unable to load active video upload size policy.',
        });
      } else if (Number(res?.maxFileSizeBytes) > 0) {
        setActiveUploadLimit({
          loaded: true,
          failed: false,
          maxFileSizeBytes: Number(res.maxFileSizeBytes),
          errorMessage: '',
        });
      } else {
        setActiveUploadLimit({
          loaded: true,
          failed: false,
          maxFileSizeBytes: DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
          errorMessage: '',
        });
      }
    });
    return () => {
      mounted = false;
    };
  }, [assignment, storageAdapter]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      setAssignment(null);
      setExistingSubmission(null);
      setAcknowledged(false);
      setDeviceResult(null);

      if (devDemoTask) {
        if (!active) return;
        setAssignment(devDemoTask);
        setLoading(false);
        return;
      }

      if (!db || !authUid || !assignmentId) {
        if (!active) return;
        setError('Sign in with your verified candidate account to view assigned task instructions.');
        setLoading(false);
        return;
      }

      try {
        const snap = await getDoc(doc(db, 'dataset_task_assignments', assignmentId));
        if (!active) return;
        if (!snap.exists()) {
          setError('Task assignment not found or you do not have permission to view it.');
          setLoading(false);
          return;
        }
        const data = { id: snap.id, ...snap.data() };
        if (data.candidateUid !== authUid) {
          setError('Access denied: this recording task is not assigned to your account.');
          setLoading(false);
          return;
        }

        let sub = null;
        try {
          sub = await getTaskVideoSubmission(assignmentId, db);
        } catch {
          sub = null;
        }
        if (!active) return;
        setAssignment(data);
        setExistingSubmission(sub);
      } catch (err) {
        if (!active) return;
        setError(
          err?.code === 'permission-denied'
            ? 'Access denied: you do not have permission to open this task.'
            : err?.message || 'Unable to load task details.'
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [assignmentId, authUid, devDemoTask]);

  // Auto-load cached or Worker-generated translation when candidate selects a non-English language
  useEffect(() => {
    let active = true;
    setShowOriginalEnglish(false);
    if (!assignment || language === 'en') {
      setTranslationState({
        loading: false,
        status: 'ORIGINAL_ENGLISH',
        translatedFields: null,
        fallbackReason: '',
        provider: '',
        cached: false,
      });
      return undefined;
    }

    setTranslationState((prev) => ({ ...prev, loading: true, fallbackReason: '' }));
    fetchTaskTranslation({
      assignment,
      targetLanguage: language,
    }).then((res) => {
      if (!active) return;
      setTranslationState({
        loading: false,
        status: res?.status || 'FALLBACK_ENGLISH',
        translatedFields: res?.ok ? res.translatedFields : null,
        fallbackReason: res?.fallbackReason || '',
        provider: res?.provider || '',
        cached: Boolean(res?.cached),
      });
    });

    return () => {
      active = false;
    };
  }, [assignment, language]);

  const handleRunCompatibilityCheck = async () => {
    if (!assignment) return;
    setCheckingDevice(true);
    try {
      const effectiveRestrictions = resolveEffectiveRestrictions(assignment);
      const res = await runDeviceCompatibilityCheck({
        recordingRequirements: assignment.recordingRequirements || {},
        restrictionPolicy: effectiveRestrictions,
        facingMode: 'environment',
      });
      setDeviceResult(res);
    } finally {
      setCheckingDevice(false);
    }
  };

  const appealState = useMemo(
    () =>
      resolveTaskAppealState(
        {
          ...(existingSubmission || {}),
          ...(assignment || {}),
          status: assignment?.status,
          qcStatus: existingSubmission?.qcStatus || assignment?.qcStatus,
        },
        appealNowMs
      ),
    [assignment, existingSubmission, appealNowMs]
  );

  useEffect(() => {
    if (!appealState.isPendingApproval) return undefined;
    const id = window.setInterval(() => setAppealNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [appealState.isPendingApproval]);

  const handleSubmitAppeal = async () => {
    if (!assignment || appealBusy || !appealState.canAppeal) return;
    setAppealBusy(true);
    setAppealError('');
    try {
      const res = await submitCandidateTaskAppeal({ assignment });
      setAssignment((prev) =>
        prev
          ? {
              ...prev,
              appealStatus: res.appealStatus || 'PENDING_APPROVAL',
              appealCount: 1,
              appealRequestedAtIso: res.appealRequestedAtIso,
              appealExpiresAtIso: res.appealExpiresAtIso,
            }
          : prev
      );
      setAppealNowMs(Date.now());
    } catch (err) {
      setAppealError(err?.message || 'Unable to submit appeal request right now.');
    } finally {
      setAppealBusy(false);
    }
  };

  if (loading) {
    return (
      <Card className="py-14 text-center">
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#159BD7]" />
        <p className="mt-3 text-xs font-semibold text-[#64748B]">
          Loading project &amp; task recording instructions...
        </p>
      </Card>
    );
  }

  if (error || !assignment) {
    return (
      <Card className="mx-auto max-w-xl py-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <AlertCircle className="h-6 w-6" />
        </div>
        <h1 className="mt-4 font-display text-lg font-bold text-[#16324F]">Task Unavailable</h1>
        <p className="mt-1.5 text-xs text-[#64748B]">{error || 'Unable to locate this task.'}</p>
        <div className="mt-5 flex justify-center">
          <Button size="sm" variant="primary" onClick={() => navigate('/candidate/tasks')}>
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Assigned Projects
          </Button>
        </div>
      </Card>
    );
  }

  const ow = resolveProjectOwnershipType(assignment);
  const req = assignment.recordingRequirements || {};
  const effectiveRestrictions = resolveEffectiveRestrictions(assignment);
  const durationMeta = resolveTaskRequiredDuration(assignment);

  const activeTranslated =
    language !== 'en' && !showOriginalEnglish && translationState.status === 'READY'
      ? translationState.translatedFields
      : null;

  const displayProjectName = activeTranslated?.projectName || assignment.projectName;
  const displayProjectDescription = activeTranslated?.projectDescription || assignment.projectDescription;
  const displayProjectInstructions = activeTranslated?.projectInstructions || assignment.projectInstructions;
  const displayGeneralGuidelines = activeTranslated?.generalGuidelines || assignment.generalGuidelines;
  const displayTaskTitle = activeTranslated?.title || assignment.taskTitle;
  const displayTaskDescription = activeTranslated?.description || assignment.taskDescription;
  const displayTaskInstructions = activeTranslated?.instructions || assignment.taskInstructions;
  const displayStepsRaw = activeTranslated?.stepByStepInstructions || assignment.stepByStepInstructions;

  const steps = parseStepByStepInstructions(displayStepsRaw);
  const checklist =
    Array.isArray(activeTranslated?.checklistItems) && activeTranslated.checklistItems.length > 0
      ? activeTranslated.checklistItems
      : Array.isArray(assignment.qualityChecklist) && assignment.qualityChecklist.length > 0
        ? assignment.qualityChecklist
        : DEFAULT_QUALITY_CHECKLIST;

  const isCapacityFull = Boolean(sharedCapacity && !sharedCapacity.canRecord);
  const canMultiSessionRecord = Boolean(
    sharedCapacity &&
      sharedCapacity.canRecord &&
      (sharedCapacity.project?.hasCapacityLimit || sharedCapacity.task?.hasCapacityLimit)
  );
  const isRevisionRequested =
    assignment.status === 'Revision Requested' ||
    existingSubmission?.qcStatus === 'REVISION_REQUESTED';
  const isLockedSubmitted =
    !isRevisionRequested &&
    !canMultiSessionRecord &&
    (LOCKED_ASSIGNMENT_STATUSES.includes(assignment.status) ||
      Boolean(existingSubmission && existingSubmission.qcStatus !== 'REVISION_REQUESTED'));
  const isRejectedLocked = assignment.status === 'Rejected' && !isRevisionRequested;
  const isRecordableStatus =
    !isCapacityFull &&
    !isLockedSubmitted &&
    !isRejectedLocked &&
    (canMultiSessionRecord
      ? [...RECORDABLE_ASSIGNMENT_STATUSES, 'Submitted'].includes(assignment.status)
      : RECORDABLE_ASSIGNMENT_STATUSES.includes(assignment.status));

  const deviceGateSatisfied =
    Boolean(effectiveRestrictions.bypassDeviceCompatibilityGate) || Boolean(deviceResult?.passed);

  const canEnterStudio =
    isRecordableStatus &&
    durationMeta.isConfigured &&
    acknowledged &&
    deviceGateSatisfied;

  const backToProjectPath = assignment.projectId
    ? `/candidate/tasks/project/${encodeURIComponent(assignment.projectId)}`
    : '/candidate/tasks';

  return (
    <div className="space-y-5">
      {/* Shared Project & Task Recording Capacity Card + Capacity Completed Banners */}
      {sharedCapacity && (
        <Card
          className={
            isCapacityFull
              ? 'border-amber-300 bg-amber-50/75'
              : 'border-[#159BD7]/25 bg-white'
          }
        >
          {isCapacityFull ? (
            <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-100/70 p-3 text-xs text-amber-950">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="font-display text-sm font-extrabold">
                  {sharedCapacity.blockCode === 'TASK_CAPACITY_FULL'
                    ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE
                    : CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE}
                </div>
                <p className="mt-0.5 leading-relaxed">
                  {sharedCapacity.blockMessage ||
                    (sharedCapacity.blockCode === 'TASK_CAPACITY_FULL'
                      ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_BODY
                      : CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_BODY)}
                </p>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Project Capacity</div>
              <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                {sharedCapacity.project?.hasCapacityLimit
                  ? `${formatCapacityDuration(sharedCapacity.project.submittedDurationSec)} / ${formatCapacityDuration(sharedCapacity.project.totalCapacitySec)}`
                  : 'Unlimited'}
              </div>
              {sharedCapacity.project?.hasCapacityLimit && (
                <div className="text-[10px] text-[#0E76A8]">
                  Remaining: {formatCapacityDuration(sharedCapacity.project.remainingCapacitySec ?? 0)}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Task Capacity</div>
              <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                {sharedCapacity.task?.hasCapacityLimit
                  ? `${formatCapacityDuration(sharedCapacity.task.submittedDurationSec)} / ${formatCapacityDuration(sharedCapacity.task.totalCapacitySec)}`
                  : 'Unlimited'}
              </div>
              {sharedCapacity.task?.hasCapacityLimit && (
                <div className="text-[10px] text-[#0E76A8]">
                  Remaining: {formatCapacityDuration(sharedCapacity.task.remainingCapacitySec ?? 0)}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#0E76A8]">Next Clip Limit</div>
              <div className="mt-0.5 font-display text-sm font-bold text-[#0E76A8]">
                {sharedCapacity.nextAllowedDurationSec !== null
                  ? formatCapacityDuration(sharedCapacity.nextAllowedDurationSec)
                  : 'Unlimited'}
              </div>
              <div className="text-[10px] text-[#475569]">
                Min clip: {formatCapacityDuration(sharedCapacity.minClipDurationSec || 60)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5">
              <div className="text-[10px] font-bold uppercase text-emerald-700">Your Cumulative</div>
              <div className="mt-0.5 font-display text-sm font-bold text-emerald-800">
                {formatCapacityDuration(sharedCapacity.candidate?.taskSubmittedDurationSec || 0)}
              </div>
              <div className="text-[10px] text-emerald-700">
                {sharedCapacity.candidate?.sessionsCount || 0} session(s)
              </div>
            </div>
            <div className="col-span-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Your Submission History</div>
              {(sharedCapacity.candidate?.submissionHistory || []).length === 0 ? (
                <div className="mt-1 text-[11px] text-[#64748B]">No sessions submitted yet.</div>
              ) : (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {sharedCapacity.candidate.submissionHistory.slice(0, 6).map((h) => (
                    <span
                      key={h.submissionId}
                      className="rounded-lg border border-[#E5EAF0] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#16324F]"
                    >
                      S{h.sessionNumber}: {formatCapacityDuration(h.durationSec)} ({h.qcStatus})
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {/* Top Frosted Glass Header */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate(backToProjectPath)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF] transition hover:bg-white/20"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> {displayProjectName || t('backToProject')}
              </button>
              <Badge variant={ow === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                {OWNERSHIP_TYPE_META[ow]?.shortLabel || 'Recording Task'}
              </Badge>
              <Badge autoStatus>{assignment.status || 'Assigned'}</Badge>
            </div>
            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              {displayTaskTitle}
            </h1>
            <p className="mt-1 text-xs text-slate-200/90">
              {displayProjectName} • {assignment.language || 'English'}
              {assignment.deadline ? ` • Due ${assignment.deadline}` : ''}
            </p>
          </div>

          {/* Prominent Required Duration Pill */}
          <div className="shrink-0 rounded-2xl border border-white/20 bg-white/10 px-4 py-2.5 backdrop-blur-md">
            <div className="text-[10px] font-bold uppercase tracking-wider text-sky-200">
              {t('requiredDurationLabel')}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 font-display text-base font-bold text-white sm:text-lg">
              <Clock className="h-4 w-4 text-[#FF8A35]" />
              <span>
                {durationMeta.isConfigured
                  ? formatConfiguredDurationLabel(durationMeta.requiredDurationSeconds)
                  : 'Not Configured'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Task Translation Status & Original English Switcher (when preferred language != English) */}
      {language !== 'en' && (
        <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-4 py-3 text-xs text-[#16324F]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {translationState.loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
                  <span className="font-semibold">
                    {t('loadingTranslation', { language: languageMeta.nativeName })}
                  </span>
                </>
              ) : translationState.status === 'READY' ? (
                <>
                  <Globe className="h-4 w-4 text-[#159BD7]" />
                  <Badge variant={showOriginalEnglish ? 'neutral' : 'sky'}>
                    {showOriginalEnglish
                      ? t('viewingOriginalBadge')
                      : t('viewingTranslatedBadge', { language: languageMeta.nativeName })}
                  </Badge>
                  <span className="text-[11px] text-[#475569]">
                    {t('translationOriginalPreservedNote')}
                  </span>
                </>
              ) : (
                <div className="flex items-start gap-2 text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    {t('translationFallbackNotice', {
                      language: `${languageMeta.nativeName} (${languageMeta.name})`,
                      reason: translationState.fallbackReason || 'provider not configured',
                    })}
                  </span>
                </div>
              )}
            </div>

            {translationState.status === 'READY' && (
              <button
                type="button"
                onClick={() => setShowOriginalEnglish((prev) => !prev)}
                className="shrink-0 rounded-xl border border-[#159BD7]/40 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0E76A8] transition hover:bg-[#159BD7] hover:text-white"
              >
                {showOriginalEnglish
                  ? t('switchToTranslated', { language: languageMeta.nativeName })
                  : t('switchToOriginalEnglish')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Status Banners: Locked / Revision / Unconfigured Duration */}
      {isLockedSubmitted && (
        <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 text-xs text-emerald-950">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          <div className="min-w-0 flex-1">
            <div className="font-display text-sm font-bold">
              {assignment.status === 'Completed'
                ? 'Task Completed — Recording Locked'
                : 'Submitted — Awaiting QC'}
            </div>
            <p className="mt-1 leading-relaxed text-emerald-900">
              {assignment.status === 'Completed'
                ? 'Your video submission was approved by QC. This task is permanently completed and locked against new recordings.'
                : 'Your final video has been submitted and locked for Quality Control review. Recording will only re-open if a reviewer explicitly requests a revision.'}
            </p>
          </div>
        </div>
      )}

      {isRejectedLocked && (
        <div
          className={`flex items-start gap-3 rounded-2xl border p-4 text-xs ${
            appealState.isPendingApproval
              ? 'border-amber-200 bg-amber-50/90 text-amber-950'
              : 'border-rose-200 bg-rose-50/90 text-rose-950'
          }`}
        >
          {appealState.isPendingApproval ? (
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          ) : (
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="font-display text-sm font-bold">
                {appealState.isPendingApproval
                  ? 'Appeal Submitted — Pending Approval'
                  : appealState.isAppealExpired
                    ? 'Submission Rejected — Appeal Window Closed'
                    : 'Submission Rejected'}
              </div>
              <Badge variant={appealState.isPendingApproval ? 'warning' : 'danger'}>
                {appealState.effectiveStatus}
              </Badge>
            </div>
            <p className="mt-1 leading-relaxed">
              {assignment.qcNotes || 'This submission was rejected by QC.'}
            </p>
            {appealState.isPendingApproval && (
              <p className="mt-1.5 font-semibold text-amber-800">
                Your single appeal request is Pending Approval ({formatAppealRemainingLabel(appealState.remainingMs)} remaining).
              </p>
            )}
            {appealError && (
              <p className="mt-1.5 font-semibold text-rose-700">{appealError}</p>
            )}
            {appealState.canAppeal && (
              <div className="mt-3">
                <Button
                  size="sm"
                  variant="cta"
                  disabled={appealBusy}
                  onClick={handleSubmitAppeal}
                >
                  {appealBusy ? 'Submitting Appeal...' : 'Appeal (1 Request)'}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {isRevisionRequested && (
        <div className="flex items-start gap-3 rounded-2xl border border-orange-300 bg-orange-50/90 p-4 text-xs text-orange-950">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#FF8A35]" />
          <div>
            <div className="font-display text-sm font-bold">Revision Requested by QC — Recording Re-Enabled</div>
            <p className="mt-1 leading-relaxed">
              <strong>Reviewer Feedback:</strong>{' '}
              {assignment.qcNotes || existingSubmission?.qcReason || 'Please record a fresh clip addressing QC guidelines.'}
            </p>
            <p className="mt-1 text-[11px] text-orange-800">
              Your previous submission and QC history remain preserved. You have unlimited retakes before submitting the revised video.
            </p>
          </div>
        </div>
      )}

      {!durationMeta.isConfigured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold">Admin Duration Configuration Missing</div>
            <p className="mt-0.5">{durationMeta.warning}</p>
          </div>
        </div>
      )}

      {/* 5 Separated Instruction Sections (A - E) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          {/* A. Project Instructions */}
          <Card>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#159BD7]/12 text-xs font-bold text-[#0E76A8]">
                A
              </span>
              <h2 className="font-display text-sm font-bold text-[#16324F]">
                {t('projectGuidelinesTitle')}
              </h2>
            </div>
            {displayProjectDescription && (
              <p className="mt-2.5 text-xs leading-relaxed text-[#475569]">
                {displayProjectDescription}
              </p>
            )}
            <div className="mt-2.5 whitespace-pre-line rounded-xl border border-slate-200/75 bg-white/80 p-3 text-xs leading-relaxed text-[#16324F]">
              {displayProjectInstructions || 'Follow the task-specific instructions and FutureZar quality guidelines below.'}
            </div>
            {displayGeneralGuidelines && (
              <div className="mt-2.5 rounded-xl border border-[#159BD7]/20 bg-[#EAF7FF]/60 p-3 text-xs text-[#16324F]">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0E76A8]">
                  <BookOpen className="h-3.5 w-3.5" /> {t('projectGuidelinesTitle')}
                </div>
                <p className="whitespace-pre-line leading-relaxed">{displayGeneralGuidelines}</p>
              </div>
            )}
          </Card>

          {/* B. Task-Specific Instructions */}
          <Card>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FF8A35]/12 text-xs font-bold text-[#C85A0E]">
                B
              </span>
              <h2 className="font-display text-sm font-bold text-[#16324F]">
                {t('taskInstructionsTitle')}
              </h2>
            </div>
            {displayTaskDescription && (
              <p className="mt-2.5 text-xs font-medium text-[#475569]">{displayTaskDescription}</p>
            )}
            <div className="mt-2.5 whitespace-pre-line rounded-xl border border-slate-200/75 bg-white/80 p-3 text-xs leading-relaxed text-[#16324F]">
              {displayTaskInstructions}
            </div>
            {assignment.adminNotes && (
              <div className="mt-2.5 rounded-xl border border-[#159BD7]/20 bg-[#EAF7FF]/55 p-3 text-xs text-[#16324F]">
                <strong>Coordinator Note:</strong> {assignment.adminNotes}
              </div>
            )}
          </Card>

          {/* C. Step-by-Step Recording Instructions */}
          <Card>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/12 text-xs font-bold text-emerald-700">
                C
              </span>
              <h2 className="font-display text-sm font-bold text-[#16324F]">
                {t('stepByStepTitle')}
              </h2>
            </div>
            {steps.length > 0 ? (
              <ol className="mt-3 space-y-2">
                {steps.map((stepText, idx) => (
                  <li
                    key={`${idx}-${stepText.slice(0, 16)}`}
                    className="flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-white/75 p-2.5 text-xs text-[#16324F]"
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#159BD7] text-[10px] font-bold text-white">
                      {idx + 1}
                    </span>
                    <span className="leading-relaxed">{stepText}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <ol className="mt-3 space-y-2 text-xs text-[#475569]">
                <li className="flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-white/75 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#159BD7] text-[10px] font-bold text-white">1</span>
                  <span>Verify lighting, camera angle, and required orientation before pressing Start Recording.</span>
                </li>
                <li className="flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-white/75 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#159BD7] text-[10px] font-bold text-white">2</span>
                  <span>
                    Record continuously until active recording time reaches at least{' '}
                    <strong className="text-[#16324F]">
                      {durationMeta.isConfigured
                        ? formatConfiguredDurationLabel(durationMeta.requiredDurationSeconds)
                        : 'the configured target duration'}
                    </strong>{' '}
                    (Pause/Resume is supported; paused time does not count).
                  </span>
                </li>
                <li className="flex items-start gap-2.5 rounded-xl border border-slate-200/70 bg-white/75 p-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#159BD7] text-[10px] font-bold text-white">3</span>
                  <span>Review your complete recorded video and audio, retake as many times as needed, then confirm final submission.</span>
                </li>
              </ol>
            )}
          </Card>
        </div>

        {/* Right Column: D. Technical Specs, E. Quality Checklist, Device Compatibility & Start Gate */}
        <div className="space-y-4 lg:col-span-5">
          {/* D. Technical Recording Requirements */}
          <Card>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#16324F]/10 text-xs font-bold text-[#16324F]">
                D
              </span>
              <h2 className="font-display text-sm font-bold text-[#16324F]">
                Technical Recording Requirements
              </h2>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
              <div className="col-span-2 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF]/75 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#0E76A8]">
                  Required Video Duration
                </div>
                <div className="mt-0.5 font-display text-base font-bold text-[#16324F]">
                  {durationMeta.isConfigured
                    ? formatConfiguredDurationLabel(durationMeta.requiredDurationSeconds)
                    : 'Not Configured (Admin Action Needed)'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5">
                <div className="text-[10px] font-semibold text-[#64748B]">Resolution</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{req.resolution || '1080p Full HD'}</div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5">
                <div className="text-[10px] font-semibold text-[#64748B]">Orientation</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{req.orientation || 'Landscape (16:9)'}</div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5">
                <div className="text-[10px] font-semibold text-[#64748B]">Audio</div>
                <div className="mt-0.5 font-bold text-[#16324F]">
                  {!effectiveRestrictions.enforceAudioCheck
                    ? req.audioRequired === false
                      ? 'Optional'
                      : 'Optional (Admin Policy)'
                    : 'Required (Clear Voice)'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5">
                <div className="text-[10px] font-semibold text-[#64748B]">Language / Format</div>
                <div className="mt-0.5 font-bold text-[#16324F]">
                  {assignment.language || 'English'} • {req.videoFormat || 'MP4/WebM'}
                </div>
              </div>
              <div className="col-span-2 rounded-xl border border-slate-200/80 bg-white/80 p-2.5">
                <div className="text-[10px] font-semibold text-[#64748B]">Active Maximum Upload Size</div>
                <div className="mt-0.5 font-bold text-[#16324F]">
                  {activeUploadLimit.failed
                    ? 'Unavailable (Upload policy error — contact Admin)'
                    : `${formatFileSize(activeUploadLimit.maxFileSizeBytes)} per video (Multipart supported • Min duration: 1 minute)`}
                </div>
              </div>
            </div>
            {req.notes && (
              <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-slate-200/70 bg-slate-50/80 p-2.5 text-[11px] text-[#475569]">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
                <span>{req.notes}</span>
              </div>
            )}
          </Card>

          {/* E. Quality Checklist */}
          <Card>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/12 text-xs font-bold text-indigo-700">
                E
              </span>
              <h2 className="font-display text-sm font-bold text-[#16324F]">{t('qualityChecklistTitle')}</h2>
            </div>
            <ul className="mt-3 space-y-2 text-xs text-[#16324F]">
              {checklist.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <ClipboardCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className="leading-relaxed">{item}</span>
                </li>
              ))}
            </ul>
          </Card>

          {/* Device Compatibility Check & Start Recording Gate */}
          <Card className="border-[#159BD7]/30">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-[#159BD7]" />
                <h2 className="font-display text-sm font-bold text-[#16324F]">
                  {t('deviceCheckTitle')}
                </h2>
              </div>
              {deviceResult && (
                <Badge variant={deviceResult.passed ? 'success' : 'danger'}>
                  {deviceResult.passed ? 'Passed' : 'Action Needed'}
                </Badge>
              )}
            </div>
            <p className="mt-1 text-[11px] text-[#64748B]">
              Verifies your camera, microphone, browser MediaRecorder codecs, and task resolution directly—no OS version restrictions.
            </p>

            {(effectiveRestrictions.hasOverride ||
              !effectiveRestrictions.enforceResolutionCheck ||
              !effectiveRestrictions.enforceAudioCheck ||
              effectiveRestrictions.enforceOrientationCheck ||
              effectiveRestrictions.bypassDeviceCompatibilityGate) && (
              <div className="mt-2.5 rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/75 px-3 py-2 text-[11px] text-[#0E76A8]">
                <div className="font-bold">
                  Admin Recording Policy Active
                  {effectiveRestrictions.presetName ? `: ${effectiveRestrictions.presetName}` : ''}
                </div>
                <div className="mt-0.5 text-[10px] text-[#16324F]">
                  {!effectiveRestrictions.enforceResolutionCheck && '• Resolution check bypassed '}
                  {!effectiveRestrictions.enforceAudioCheck && '• Audio check optional '}
                  {effectiveRestrictions.enforceOrientationCheck && '• Orientation strictly enforced '}
                  {effectiveRestrictions.bypassDeviceCompatibilityGate && '• Pre-check gate bypassed '}
                </div>
              </div>
            )}

            <div className="mt-3">
              <Button
                type="button"
                size="sm"
                variant={deviceResult?.passed ? 'outline' : 'primary'}
                className="w-full"
                disabled={checkingDevice || !isRecordableStatus}
                onClick={handleRunCompatibilityCheck}
              >
                {checkingDevice ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('checkingDevice')}
                  </>
                ) : deviceResult ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" /> {t('reRunDeviceCheck')}
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" /> {t('runDeviceCheck')}
                  </>
                )}
              </Button>
            </div>

            {deviceResult && (
              <div className="mt-3 space-y-1.5">
                {deviceResult.checks.map((c) => (
                  <div
                    key={c.id}
                    className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 text-[11px] ${
                      c.passed
                        ? 'border-emerald-200/80 bg-emerald-50/60 text-emerald-950'
                        : 'border-rose-200 bg-rose-50/80 text-rose-900'
                    }`}
                  >
                    {c.passed ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold">{c.label}</div>
                      <div className="text-[10px] opacity-85">{c.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Mandatory Instruction Acknowledgement */}
            <div className="mt-4 border-t border-slate-200/75 pt-4">
              <FormCheckbox
                id="ack-instructions"
                checked={acknowledged}
                disabled={!isRecordableStatus}
                onChange={(e) => setAcknowledged(e.target.checked)}
                label={t('acknowledgeInstructionsLabel')}
              />

              <div className="mt-4">
                <Button
                  type="button"
                  size="lg"
                  variant="cta"
                  className="w-full"
                  disabled={!canEnterStudio}
                  onClick={() =>
                    navigate(`/candidate/tasks/${encodeURIComponent(assignment.id)}/record`, {
                      state: {
                        instructionsAcknowledged: true,
                        deviceCheckPassed: true,
                        deviceCheckSummary: deviceResult,
                      },
                    })
                  }
                >
                  {isLockedSubmitted ? (
                    <>
                      <Lock className="h-4 w-4" />{' '}
                      {assignment.status === 'Completed' ? t('completedTasks') : t('submittedTasks')}
                    </>
                  ) : (
                    <>
                      <Video className="h-4 w-4" /> {t('startRecordingCta')}
                    </>
                  )}
                </Button>

                {isRecordableStatus && !canEnterStudio && (
                  <p className="mt-2 text-center text-[11px] text-[#64748B]">
                    {!durationMeta.isConfigured
                      ? 'Waiting for Super Admin to configure task recording duration.'
                      : !deviceGateSatisfied
                        ? 'Run and pass the Device Compatibility Check above to unlock Start Recording.'
                        : 'Tick the instruction acknowledgement checkbox to unlock Start Recording.'}
                  </p>
                )}
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
