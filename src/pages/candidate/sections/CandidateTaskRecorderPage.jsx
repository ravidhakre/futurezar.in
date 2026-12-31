import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  CloudOff,
  CloudUpload,
  Download,
  FileVideo,
  Film,
  Globe,
  Info,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  SwitchCamera,
  Video,
  XCircle,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import Modal from '../../../components/common/Modal';
import { FormTextarea } from '../../../components/common/FormControls';
import { auth, db } from '../../../lib/firebase';
import { useDemoCandidate } from '../../../context/DemoCandidateContext';
import {
  OWNERSHIP_TYPE_META,
  formatConfiguredDurationLabel,
  markCandidateTaskInProgress,
  resolveEffectiveRestrictions,
  resolveProjectOwnershipType,
  resolveTaskRequiredDuration,
} from '../../../services/datasetProjectsService';
import {
  DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
  LOCKED_ASSIGNMENT_STATUSES,
  RECORDABLE_ASSIGNMENT_STATUSES,
  acquireBestCameraStream,
  buildMediaRecorderOptions,
  checkRecordingCapabilities,
  createActiveRecordingTimer,
  createRecordingAttemptTracker,
  enterFullscreenAndLandscape,
  exitFullscreenAndRestoreOrientation,
  formatFileSize,
  formatRecordingDuration,
  inspectRecordedVideoMetadata,
  listAvailableCameras,
  mapMediaError,
  parseVideoMimeDetails,
  stopMediaStream,
  supportsMediaRecorderPauseResume,
  validateRecordedVideo,
} from '../../../services/videoRecordingEngine';
import {
  clearMultipartSessionState,
  createBackblazeB2StorageAdapter,
  loadMultipartSessionState,
} from '../../../services/videoStorageAdapter';
import {
  buildPostRecordingQualityReport,
  createLiveQualityMonitor,
  resolveTaskQualityProfile,
} from '../../../services/videoQualityAnalyzer';
import {
  getTaskVideoSubmission,
  submitTaskVideoRecording,
} from '../../../services/videoSubmissionService';
import {
  QC_STATUS_META,
  fetchAuthorizedPlaybackUrl,
  formatAppealRemainingLabel,
  resolveTaskAppealState,
  submitCandidateTaskAppeal,
} from '../../../services/videoQcService';
import {
  CAPACITY_MESSAGES,
  DEFAULT_MIN_CLIP_DURATION_SEC,
  fetchAssignmentSharedCapacity,
  formatCapacityDuration,
  generateBrowserSessionKey,
  reserveRecordingCapacity,
  updateCapacityReservationState,
} from '../../../services/recordingCapacityService';
import { getDevDemoAssignmentById } from './CandidateRecordingTasksPage';

const DEV_DEMO_ASSIGNMENT_ID = 'demo-recording-task';

/**
 * Isolated memoized timer overlay for active recording.
 * Owns its own 250ms tick interval and only updates when the integer second changes,
 * eliminating ~5 parent re-renders/sec on the 2,100-line CandidateTaskRecorderPage during MediaRecorder encoding.
 */
const ActiveRecordingTimerOverlay = React.memo(function ActiveRecordingTimerOverlay({
  recordingState,
  activeTimerRef,
  minDurationSec,
  maxDurationSec,
  onMaxDurationReached,
}) {
  const [displaySec, setDisplaySec] = useState(
    () => activeTimerRef.current?.getSnapshot(minDurationSec)?.activeDurationSec || 0
  );
  const autoStoppedRef = useRef(false);

  useEffect(() => {
    autoStoppedRef.current = false;
    const syncOnce = () => {
      const snap = activeTimerRef.current?.getSnapshot(minDurationSec);
      if (!snap) return;
      setDisplaySec((prev) => (prev === snap.activeDurationSec ? prev : snap.activeDurationSec));
      if (
        !autoStoppedRef.current &&
        recordingState === 'recording' &&
        maxDurationSec > 0 &&
        snap.activeDurationSec >= maxDurationSec
      ) {
        autoStoppedRef.current = true;
        onMaxDurationReached?.();
      }
    };
    syncOnce();
    if (recordingState !== 'recording') return undefined;
    const id = setInterval(syncOnce, 250);
    return () => clearInterval(id);
  }, [recordingState, activeTimerRef, minDurationSec, maxDurationSec, onMaxDurationReached]);

  const minReached = minDurationSec > 0 && displaySec >= minDurationSec;

  return (
    <div
      data-testid="active-recording-timer"
      className="pointer-events-none fixed left-4 top-4 z-20 flex items-center gap-2.5 rounded-full bg-black/65 px-3.5 py-2 backdrop-blur-md"
      style={{
        top: 'max(1rem, env(safe-area-inset-top))',
        left: 'max(1rem, env(safe-area-inset-left))',
      }}
    >
      {recordingState === 'recording' ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-white">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
          REC
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wide text-amber-300">
          <Pause className="h-3.5 w-3.5" />
          PAUSED
        </span>
      )}
      <span className="h-3.5 w-px bg-white/25" />
      <span className="font-mono text-base font-bold tracking-tight text-white">
        {formatRecordingDuration(displaySec)}
      </span>
      {maxDurationSec > 0 ? (
        <span
          className={`font-mono text-xs font-semibold ${
            maxDurationSec - displaySec <= 15
              ? 'text-amber-300'
              : minReached
                ? 'text-emerald-400'
                : 'text-white/75'
          }`}
        >
          / Max {formatRecordingDuration(maxDurationSec)} (Left {formatRecordingDuration(Math.max(0, maxDurationSec - displaySec))})
        </span>
      ) : minDurationSec > 0 ? (
        <span
          className={`font-mono text-xs font-semibold ${
            minReached ? 'text-emerald-400' : 'text-white/70'
          }`}
        >
          / Min {formatRecordingDuration(minDurationSec)}
        </span>
      ) : null}
    </div>
  );
});

function buildDevDemoAssignment() {
  return {
    id: DEV_DEMO_ASSIGNMENT_ID,
    projectId: 'demo-proj-kitchen-01',
    projectName: 'FutureZar Household POV Dataset (DEV Demo)',
    projectCategory: 'Household Activities',
    ownershipType: 'FUTUREZAR_OWNED_DATASET',
    taskId: 'demo-task-01',
    taskTitle: 'Tabletop Object Arrangement Clip (DEV Demo)',
    taskInstructions:
      '1. Position your camera steadily with clear indoor lighting.\n2. Record a continuous video arranging everyday desk or kitchen items.\n3. Speak a short description of each action so microphone audio is captured clearly.\n4. Avoid personal documents, faces of bystanders, or copyrighted media in frame.',
    language: 'English / Hindi',
    expectedDurationMinutes: 2,
    recordingRequirements: {
      resolution: '1080p Full HD',
      orientation: 'Landscape (16:9)',
      videoFormat: 'MP4 (H.264)',
      fps: '30 fps',
      audioRequired: true,
      minDurationSec: 5,
      maxDurationSec: 120,
      notes: 'DEV Demo Mode uses a 5s minimum clip length so you can verify recording, pause/resume, preview, validation, and retake quickly.',
    },
    deadline: '2027-03-31',
    candidateUid: 'dev-demo-candidate',
    candidateId: 'FZ-DEMO-001',
    candidateName: 'DEV Demo Contributor',
    candidateEmail: 'demo@futurezar.ai',
    status: 'Assigned',
    qcStatus: 'NOT_SUBMITTED',
    approvalStatus: 'Pending',
    adminNotes: 'DEV Demo preview task — no live Firestore writes occur in demo mode.',
    candidateNotes: '',
    isDevDemo: true,
  };
}

export default function CandidateTaskRecorderPage({ authUid }) {
  const { assignmentId } = useParams();
  const navigate = useNavigate();
  const { isDevDemoAllowed, isDemoActive } = useDemoCandidate();

  const devDemoTask = useMemo(() => {
    if (!import.meta.env.DEV || !isDevDemoAllowed || !isDemoActive || authUid) return null;
    return getDevDemoAssignmentById(assignmentId);
  }, [assignmentId, authUid, isDevDemoAllowed, isDemoActive]);

  const isDevDemoTask = Boolean(devDemoTask);

  const effectiveUid = authUid || (isDevDemoTask ? 'dev-demo-candidate' : null);

  // Assignment & existing submission state
  const [loadingTask, setLoadingTask] = useState(true);
  const [taskError, setTaskError] = useState('');
  const [assignment, setAssignment] = useState(null);
  const [existingSubmission, setExistingSubmission] = useState(null);

  // Capabilities & storage status
  const capabilities = useMemo(() => checkRecordingCapabilities(), []);
  const storageAdapter = useMemo(() => createBackblazeB2StorageAdapter(), []);
  const [storageStatus, setStorageStatus] = useState({
    checked: false,
    configured: false,
    uploadPolicyLoaded: true,
    maxFileSizeBytes: DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
    status: 'CHECKING',
    message: 'Checking Backblaze B2 upload service...',
    missingInfrastructure: [],
  });

  // Camera & MediaRecorder state
  const [permissionState, setPermissionState] = useState('idle'); // idle | requesting | granted | denied | error
  const [mediaError, setMediaError] = useState(null);
  const [facingMode, setFacingMode] = useState('environment');
  const [cameras, setCameras] = useState([]);
  const [activeDeviceIndex, setActiveDeviceIndex] = useState(0);
  const [streamMeta, setStreamMeta] = useState({ width: 0, height: 0, frameRate: 0, hasAudio: false, label: '' });

  const [recordingState, setRecordingState] = useState('idle'); // idle | recording | paused | inspecting | recorded
  const [startingRecording, setStartingRecording] = useState(false);
  const [liveQualityHint, setLiveQualityHint] = useState(null); // { code, severity, text } | null
  const [elapsedSec, setElapsedSec] = useState(0);
  const [pauseSec, setPauseSec] = useState(0);
  const [pauseError, setPauseError] = useState('');
  const [appealBusy, setAppealBusy] = useState(false);
  const [appealError, setAppealError] = useState('');
  const [appealNowMs, setAppealNowMs] = useState(() => Date.now());
  const [attemptMeta, setAttemptMeta] = useState({ attemptNumber: 0, retakeCount: 0 });
  const [recordedClip, setRecordedClip] = useState(null); // { blob, url, mimeType, codec, sizeBytes, durationSec, metadataDurationSec, width, height, hasAudio, cameraFacingMode, recordedAtClientIso, attemptSummary }

  // UI & submission state
  const [instructionsOpenMobile, setInstructionsOpenMobile] = useState(false);
  const [candidateNotes, setCandidateNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState('ready'); // ready | preparing | uploading | verifying | failed | completed
  const [uploadProgress, setUploadProgress] = useState(0);
  const [multipartStatus, setMultipartStatus] = useState(null); // { uploadMode, completedPartsCount, totalParts, loadedBytes, totalBytes, uploadSessionId, retryingPartNumber }
  const [interruptedMultipart, setInterruptedMultipart] = useState(null); // Session persisted before a browser refresh
  const [abortingMultipart, setAbortingMultipart] = useState(false);
  const [submitBanner, setSubmitBanner] = useState(null);
  const [confirmDiscardModal, setConfirmDiscardModal] = useState({ open: false, action: null });
  const [submittedPlayback, setSubmittedPlayback] = useState({ loading: false, url: '', expiresAtIso: '', error: '' });

  // Shared Project & Task Recording Capacity + Reservation state
  const [sharedCapacity, setSharedCapacity] = useState(null);
  const [activeReservation, setActiveReservation] = useState(null);
  const [autoStoppedByCapacity, setAutoStoppedByCapacity] = useState(false);
  const [capacityError, setCapacityError] = useState('');
  const browserSessionKeyRef = useRef(generateBrowserSessionKey(assignmentId));
  const activeReservationRef = useRef(null);
  activeReservationRef.current = activeReservation;

  // Refs for hardware & recording lifecycle
  const fullScreenStageRef = useRef(null);
  const liveVideoRef = useRef(null);
  const streamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerIntervalRef = useRef(null);
  const activeTimerRef = useRef(createActiveRecordingTimer());
  const attemptTrackerRef = useRef(createRecordingAttemptTracker());
  const attemptTokenRef = useRef(0);
  const submittingRef = useRef(false);
  const recordedUrlRef = useRef('');
  const abortControllerRef = useRef(null);
  const autoCameraStartedRef = useRef(false);
  const qualityMonitorRef = useRef(null);

  const req = assignment?.recordingRequirements || {};
  const taskQualityProfile = useMemo(
    () => resolveTaskQualityProfile(assignment || {}),
    [assignment]
  );
  const preferLandscape = !String(req.orientation || '').toLowerCase().includes('portrait');
  const effectiveRestrictions = useMemo(
    () => resolveEffectiveRestrictions(assignment || {}),
    [assignment]
  );
  const durationMeta = useMemo(() => resolveTaskRequiredDuration(assignment || {}), [assignment]);
  // Individual clip minimum floor (>= 60s) — NEVER force full shared task cumulative capacity in one clip!
  const minDurationSec = useMemo(() => {
    if (sharedCapacity?.minClipDurationSec > 0) return sharedCapacity.minClipDurationSec;
    const configuredMin = Number(req.minDurationSec);
    if (isDevDemoTask && Number.isFinite(configuredMin) && configuredMin > 0) return configuredMin;
    return Number.isFinite(configuredMin) && configuredMin >= DEFAULT_MIN_CLIP_DURATION_SEC
      ? Math.round(configuredMin)
      : DEFAULT_MIN_CLIP_DURATION_SEC;
  }, [sharedCapacity?.minClipDurationSec, req.minDurationSec, isDevDemoTask]);

  // Effective maximum recording duration for THIS session = active server reservation OR MIN(Project Remaining, Task Remaining)
  const maxDurationSec = useMemo(() => {
    if (activeReservation?.reservedDurationSec > 0) {
      return Math.round(Number(activeReservation.reservedDurationSec));
    }
    if (
      sharedCapacity &&
      sharedCapacity.nextAllowedDurationSec !== null &&
      sharedCapacity.nextAllowedDurationSec !== undefined
    ) {
      return Math.max(0, Math.round(Number(sharedCapacity.nextAllowedDurationSec)));
    }
    const taskCap = durationMeta.isConfigured ? durationMeta.requiredDurationSeconds : 0;
    const projCap =
      Number.isFinite(Number(req.maxDurationSec)) && Number(req.maxDurationSec) > 0
        ? Math.round(Number(req.maxDurationSec))
        : 0;
    if (taskCap > 0 && projCap > 0) return Math.min(taskCap, projCap);
    return taskCap || projCap || 0;
  }, [activeReservation, sharedCapacity, durationMeta, req.maxDurationSec]);

  const audioRequired = effectiveRestrictions.enforceAudioCheck;
  const pauseResumeSupported = capabilities.supportsPauseResume !== false;

  // Fetch authoritative live shared capacity for this assignment (Project + Task + Candidate cumulative progress)
  const refreshSharedCapacity = useCallback(async (targetAssignment = assignment) => {
    if (!targetAssignment?.id || isDevDemoTask) return null;
    try {
      const cap = await fetchAssignmentSharedCapacity(targetAssignment.id, targetAssignment);
      if (cap) setSharedCapacity(cap);
      return cap;
    } catch {
      return null;
    }
  }, [assignment, isDevDemoTask]);

  useEffect(() => {
    if (!assignment?.id || isDevDemoTask) return;
    refreshSharedCapacity(assignment);
  }, [assignment?.id, isDevDemoTask, refreshSharedCapacity]);

  // Release any unsubmitted active reservation on unmount / browser tab close
  const releaseActiveReservation = useCallback(
    async (action = 'release', { keepalive = false } = {}) => {
      const resId = activeReservationRef.current?.reservationId;
      if (!resId) return;
      activeReservationRef.current = null;
      setActiveReservation(null);
      await updateCapacityReservationState(resId, action, { keepalive });
    },
    []
  );

  // Heartbeat while actively recording so long recordings never expire prematurely
  useEffect(() => {
    const resId = activeReservation?.reservationId;
    if (!resId || (recordingState !== 'recording' && recordingState !== 'paused')) return undefined;
    const id = window.setInterval(() => {
      updateCapacityReservationState(resId, 'heartbeat').catch(() => {});
    }, 60_000);
    return () => window.clearInterval(id);
  }, [activeReservation?.reservationId, recordingState]);

  // Check B2 storage backend status honestly ONLY once an authorized task assignment is loaded
  useEffect(() => {
    if (!assignment) return undefined;
    let mounted = true;
    storageAdapter.checkStatus().then((res) => {
      if (!mounted) return;
      setStorageStatus({
        checked: true,
        configured: Boolean(res?.configured),
        uploadPolicyLoaded: res?.uploadPolicyLoaded !== false,
        maxFileSizeBytes:
          res?.uploadPolicyLoaded === false
            ? 0
            : Number(res?.maxFileSizeBytes) > 0
              ? Number(res.maxFileSizeBytes)
              : DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
        status: res?.status || 'STORAGE_NOT_CONFIGURED',
        message: res?.message || 'Backblaze B2 upload backend is not configured yet.',
        missingInfrastructure: res?.missingInfrastructure || [],
      });
    });
    return () => {
      mounted = false;
    };
  }, [storageAdapter, assignment]);

  // Verify assignment & existing submission
  useEffect(() => {
    let active = true;
    async function loadAssignment() {
      setLoadingTask(true);
      setTaskError('');
      setAssignment(null);
      setExistingSubmission(null);

      if (devDemoTask) {
        if (!active) return;
        setAssignment(devDemoTask);
        setCandidateNotes('');
        setLoadingTask(false);
        return;
      }

      if (!db || !authUid || !assignmentId) {
        if (!active) return;
        setTaskError('Sign in with your verified candidate account to access your assigned recording task.');
        setLoadingTask(false);
        return;
      }

      try {
        const assignSnap = await getDoc(doc(db, 'dataset_task_assignments', assignmentId));
        if (!active) return;

        if (!assignSnap.exists()) {
          setTaskError('Recording task assignment not found or you do not have permission to view it.');
          setLoadingTask(false);
          return;
        }

        const data = { id: assignSnap.id, ...assignSnap.data() };
        if (data.candidateUid !== authUid) {
          setTaskError('Access denied: this recording task is not assigned to your account.');
          setLoadingTask(false);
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
        setCandidateNotes(data.candidateNotes || '');
        setExistingSubmission(sub);
        const savedSession = loadMultipartSessionState(assignmentId);
        if (savedSession && !sub) {
          setInterruptedMultipart(savedSession);
        } else {
          setInterruptedMultipart(null);
        }
      } catch (err) {
        if (!active) return;
        setTaskError(
          err?.code === 'permission-denied'
            ? 'Access denied: you do not have permission to record this task assignment.'
            : err?.message || 'Unable to load task assignment.'
        );
      } finally {
        if (active) setLoadingTask(false);
      }
    }

    loadAssignment();
    return () => {
      active = false;
    };
  }, [assignmentId, authUid, isDevDemoTask]);

  // Clean up timer, camera tracks, and Blob URLs on unmount
  const clearTimer = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const releaseCamera = useCallback(() => {
    if (streamRef.current) {
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    }
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearTimer();
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.onstop = null;
          mediaRecorderRef.current.stop();
        }
      } catch {
        // Ignore stop errors during unmount
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (activeReservationRef.current?.reservationId) {
        updateCapacityReservationState(activeReservationRef.current.reservationId, 'release', {
          keepalive: true,
        }).catch(() => {});
      }
      releaseCamera();
      qualityMonitorRef.current?.stop?.();
      exitFullscreenAndRestoreOrientation().catch(() => {});
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = '';
      }
    };
  }, [clearTimer, releaseCamera]);

  // Prevent accidental browser tab close when an unsubmitted recording exists
  useEffect(() => {
    const hasUnsavedWork = recordingState === 'recording' || recordingState === 'paused' || Boolean(recordedClip);
    if (!hasUnsavedWork) return undefined;

    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [recordingState, recordedClip]);

  // Attach live stream to <video> element whenever camera is active & not in playback mode
  const attachStreamToPreview = useCallback((stream) => {
    if (liveVideoRef.current && stream) {
      liveVideoRef.current.srcObject = stream;
      liveVideoRef.current.muted = true;
      liveVideoRef.current.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (recordingState !== 'recorded' && streamRef.current) {
      attachStreamToPreview(streamRef.current);
    }
  }, [recordingState, permissionState, attachStreamToPreview]);

  // Request camera + microphone permissions at best practical native resolution (preferring 1080p, never upscaling)
  const startCameraPreview = useCallback(
    async ({ nextFacingMode = facingMode, deviceId = '' } = {}) => {
      if (!capabilities.supported) {
        setPermissionState('error');
        setMediaError({
          code: 'UNSUPPORTED_BROWSER',
          title: 'Browser Recording Unsupported',
          message: capabilities.reason,
        });
        return;
      }

      setPermissionState('requesting');
      setMediaError(null);
      releaseCamera();

      const effectiveReq = {
        ...(assignment?.recordingRequirements || {}),
        audioRequired,
      };

      let stream = null;
      try {
        stream = await acquireBestCameraStream({
          recordingRequirements: effectiveReq,
          facingMode: nextFacingMode,
          deviceId,
        });
      } catch (err) {
        const mapped = mapMediaError(err);
        setPermissionState(mapped.code === 'PERMISSION_DENIED' ? 'denied' : 'error');
        setMediaError(mapped);
        return;
      }

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      const audioTracks = stream.getAudioTracks();
      const settings = typeof videoTrack?.getSettings === 'function' ? videoTrack.getSettings() : {};

      setStreamMeta({
        width: settings.width || 0,
        height: settings.height || 0,
        frameRate: Math.round(Number(settings.frameRate || 0)),
        hasAudio: audioTracks.length > 0 && audioTracks.some((t) => t.readyState === 'live'),
        label: videoTrack?.label || '',
      });
      setFacingMode(settings.facingMode || nextFacingMode);
      setPermissionState('granted');
      attachStreamToPreview(stream);

      const detectedCameras = await listAvailableCameras();
      setCameras(detectedCameras);
      if (settings.deviceId && detectedCameras.length > 0) {
        const idx = detectedCameras.findIndex((c) => c.deviceId === settings.deviceId);
        if (idx >= 0) setActiveDeviceIndex(idx);
      }
      return stream;
    },
    [assignment?.recordingRequirements, attachStreamToPreview, audioRequired, capabilities, facingMode, releaseCamera]
  );

  // Derived fullscreen-camera visibility flag (kept above early returns for hook ordering)
  const isCapacityExhausted = Boolean(
    !isDevDemoTask && sharedCapacity && !sharedCapacity.canRecord && !activeReservation
  );
  const canMultiSessionContinue = Boolean(
    !isDevDemoTask &&
      sharedCapacity &&
      sharedCapacity.canRecord &&
      (sharedCapacity.project?.hasCapacityLimit || sharedCapacity.task?.hasCapacityLimit)
  );
  const isRevisionRequestedEarly =
    assignment?.status === 'Revision Requested' ||
    existingSubmission?.qcStatus === 'REVISION_REQUESTED';
  const alreadySubmittedEarly = Boolean(
    assignment &&
      !isRevisionRequestedEarly &&
      !canMultiSessionContinue &&
      (Boolean(existingSubmission) || !RECORDABLE_ASSIGNMENT_STATUSES.includes(assignment.status))
  );
  const showFullScreenCamera = Boolean(
    !loadingTask &&
      !taskError &&
      assignment &&
      !isCapacityExhausted &&
      !alreadySubmittedEarly &&
      recordingState !== 'recorded'
  );

  // Automatically open camera preview once recordable task loads in full-screen studio
  useEffect(() => {
    if (!showFullScreenCamera || !capabilities.supported) return;
    if (autoCameraStartedRef.current) return;
    if (permissionState === 'idle' && recordingState === 'idle') {
      autoCameraStartedRef.current = true;
      startCameraPreview({ nextFacingMode: 'environment' });
    }
  }, [showFullScreenCamera, capabilities.supported, permissionState, recordingState, startCameraPreview]);

  // Lock page background scroll while dedicated full-screen camera interface is mounted
  useEffect(() => {
    if (!showFullScreenCamera || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showFullScreenCamera]);

  // Lightweight controlled-interval (2.5s, 96x54 canvas) pre-recording & live quality monitor
  // Never blocks Start Recording, never auto-stops recording, and releases immediately on pause/stop/unmount.
  useEffect(() => {
    if (!showFullScreenCamera || permissionState !== 'granted' || !liveVideoRef.current) {
      qualityMonitorRef.current?.stop?.();
      setLiveQualityHint(null);
      return undefined;
    }

    if (recordingState === 'paused' || recordingState === 'inspecting') {
      qualityMonitorRef.current?.pause?.();
      return undefined;
    }

    if (recordingState === 'idle') {
      const idleMonitor = createLiveQualityMonitor({
        profile: taskQualityProfile,
        intervalMs: 2500,
        onWarningChange: (hint) => setLiveQualityHint(hint || null),
      });
      qualityMonitorRef.current = idleMonitor;
      idleMonitor.start(liveVideoRef.current);
      return () => {
        idleMonitor.stop();
      };
    }

    if (recordingState === 'recording') {
      if (!qualityMonitorRef.current) {
        qualityMonitorRef.current = createLiveQualityMonitor({
          profile: taskQualityProfile,
          intervalMs: 2500,
          onWarningChange: (hint) => setLiveQualityHint(hint || null),
        });
      }
      qualityMonitorRef.current.start(liveVideoRef.current);
      return () => {
        qualityMonitorRef.current?.pause?.();
      };
    }

    return undefined;
  }, [showFullScreenCamera, permissionState, recordingState, taskQualityProfile]);

  // While IDLE (never during active recording!), re-acquire camera stream if device rotates
  // into landscape while the active video track is still stuck in portrait dimensions.
  useEffect(() => {
    if (
      !showFullScreenCamera ||
      recordingState !== 'idle' ||
      permissionState !== 'granted' ||
      startingRecording ||
      typeof window === 'undefined'
    ) {
      return undefined;
    }

    let debounceTimer = null;
    const handleIdleOrientationChange = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        const vTrack = streamRef.current?.getVideoTracks?.()[0];
        const vSet = typeof vTrack?.getSettings === 'function' ? vTrack.getSettings() : {};
        const trackW = Number(vSet.width || 0);
        const trackH = Number(vSet.height || 0);
        const screenIsLandscape = window.innerWidth > window.innerHeight;
        const mismatch =
          trackW > 0 &&
          trackH > 0 &&
          ((screenIsLandscape && trackH > trackW) || (!screenIsLandscape && preferLandscape === false && trackW > trackH));
        if (mismatch) {
          startCameraPreview({ nextFacingMode: facingMode });
        }
      }, 300);
    };

    window.addEventListener('orientationchange', handleIdleOrientationChange);
    window.screen?.orientation?.addEventListener?.('change', handleIdleOrientationChange);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('orientationchange', handleIdleOrientationChange);
      window.screen?.orientation?.removeEventListener?.('change', handleIdleOrientationChange);
    };
  }, [showFullScreenCamera, recordingState, permissionState, startingRecording, preferLandscape, facingMode, startCameraPreview]);

  // Switch between front and rear cameras (or cycle video inputs)
  const handleSwitchCamera = async () => {
    if (recordingState === 'recording' || recordingState === 'paused') return;
    if (cameras.length > 1) {
      const nextIdx = (activeDeviceIndex + 1) % cameras.length;
      setActiveDeviceIndex(nextIdx);
      const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
      await startCameraPreview({ nextFacingMode: nextFacing, deviceId: cameras[nextIdx].deviceId });
    } else {
      const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
      await startCameraPreview({ nextFacingMode: nextFacing });
    }
  };

  // Stop MediaRecorder cleanly
  const handleStopRecording = useCallback(
    (reason = 'manual') => {
      clearTimer();
      if (reason === 'capacity_limit') {
        setAutoStoppedByCapacity(true);
      }
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        activeTimerRef.current.stop();
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors
        }
      }
    },
    [clearTimer]
  );

  const handleCapacityAutoStop = useCallback(() => {
    handleStopRecording('capacity_limit');
  }, [handleStopRecording]);

  // Start MediaRecorder AFTER server-side capacity reservation AND fullscreen/landscape orientation settle
  const handleStartRecording = async () => {
    if (!streamRef.current || recordingState !== 'idle' || startingRecording) return;
    if (!durationMeta.isConfigured) {
      setMediaError({
        code: 'DURATION_UNCONFIGURED',
        title: 'Task Duration Not Configured',
        message: durationMeta.warning,
      });
      return;
    }
    setStartingRecording(true);
    setSubmitBanner(null);
    setPauseError('');
    setCapacityError('');
    setAutoStoppedByCapacity(false);

    // 0. Server-authoritative shared capacity reservation BEFORE starting MediaRecorder
    let reservedThisSession = null;
    if (!isDevDemoTask && assignment?.id) {
      try {
        browserSessionKeyRef.current = generateBrowserSessionKey(assignment.id);
        const reserveRes = await reserveRecordingCapacity({
          assignmentId: assignment.id,
          sessionKey: browserSessionKeyRef.current,
        });
        if (reserveRes.capacity) {
          setSharedCapacity(reserveRes.capacity);
        }
        if (reserveRes.reservation) {
          reservedThisSession = reserveRes.reservation;
          setActiveReservation(reserveRes.reservation);
          activeReservationRef.current = reserveRes.reservation;
        }
      } catch (err) {
        if (err?.capacity) {
          setSharedCapacity(err.capacity);
        } else {
          refreshSharedCapacity(assignment);
        }
        setCapacityError(
          err?.message || 'Unable to reserve shared recording capacity right now.'
        );
        setMediaError({
          code: err?.code || 'CAPACITY_UNAVAILABLE',
          title: err?.title || 'Recording Capacity Unavailable',
          message:
            err?.message ||
            'Shared recording capacity is currently unavailable or exhausted for this project/task.',
        });
        setStartingRecording(false);
        return;
      }
    }

    try {
      // 1. AWAIT Fullscreen API + Landscape orientation lock BEFORE initializing MediaRecorder
      const fsResult = await enterFullscreenAndLandscape({
        element: fullScreenStageRef.current,
        preferLandscape,
      });

      // 2. If screen rotated to landscape while the open camera track is still portrait,
      //    re-acquire a native landscape camera stream so the recorded file is truly landscape
      //    and MediaRecorder never encodes across a mid-stream dimension swap.
      const preTrack = streamRef.current?.getVideoTracks?.()[0];
      const preSet = typeof preTrack?.getSettings === 'function' ? preTrack.getSettings() : {};
      const preW = Number(preSet.width || 0);
      const preH = Number(preSet.height || 0);
      const screenNowLandscape =
        typeof window !== 'undefined' && window.innerWidth > window.innerHeight;
      if (preferLandscape && (fsResult.orientationLocked || screenNowLandscape) && preH > preW && preW > 0) {
        const reacquired = await startCameraPreview({ nextFacingMode: facingMode });
        if (!reacquired) {
          exitFullscreenAndRestoreOrientation().catch(() => {});
          return;
        }
        // Allow hardware camera surface ~150ms to deliver clean landscape frames before encoder init
        await new Promise((resolve) => setTimeout(resolve, 150));
      } else if (fsResult.orientationChanged) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }

      // Wait two animation frames so preview surface & track settings are completely settled
      if (typeof requestAnimationFrame === 'function') {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }

      if (!streamRef.current) return;

      const {
        options: qualityOptions,
        bestMime,
        videoBitsPerSecond: requestedBitrateBps,
        actualFrameRate: capturedFps,
      } = buildMediaRecorderOptions({
        recordingRequirements: assignment?.recordingRequirements || {},
        stream: streamRef.current,
      });

      let recorder;
      try {
        recorder = new MediaRecorder(streamRef.current, qualityOptions);
      } catch {
        try {
          recorder = bestMime.mimeType
            ? new MediaRecorder(streamRef.current, { mimeType: bestMime.mimeType })
            : new MediaRecorder(streamRef.current);
        } catch {
          try {
            recorder = new MediaRecorder(streamRef.current);
          } catch (err) {
            exitFullscreenAndRestoreOrientation().catch(() => {});
            setMediaError({
              code: 'RECORDER_INIT_FAILED',
              title: 'Unable to Start Video Recorder',
              message: err?.message || 'Your browser could not initialize MediaRecorder for this camera stream.',
            });
            return;
          }
        }
      }

      // Reset rolling live quality monitor specifically for this new recording attempt
      qualityMonitorRef.current?.stop?.();
      qualityMonitorRef.current = createLiveQualityMonitor({
        profile: taskQualityProfile,
        intervalMs: 2500,
        onWarningChange: (hint) => setLiveQualityHint(hint || null),
      });
      setLiveQualityHint(null);

      chunksRef.current = [];
      attemptTokenRef.current += 1;
      const thisAttemptToken = attemptTokenRef.current;
      activeTimerRef.current.start();
      const startedAttempt = attemptTrackerRef.current.startAttempt();
      setAttemptMeta({
        attemptNumber: startedAttempt.attemptNumber,
        retakeCount: attemptTrackerRef.current.getAuditSummary().retakeCount,
      });
      setElapsedSec(0);
      setPauseSec(0);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = (event) => {
        clearTimer();
        activeTimerRef.current.stop();
        exitFullscreenAndRestoreOrientation().catch(() => {});
        setRecordingState('idle');
        setMediaError({
          code: 'RECORDER_ERROR',
          title: 'Recording Interrupted',
          message: event?.error?.message || 'An unexpected error interrupted video recording.',
        });
      };

      recorder.onstop = async () => {
        clearTimer();
        const timerSnap = activeTimerRef.current.stop();
        const activeDurationSec = Math.max(1, timerSnap.activeDurationSec);
        const pauseDurationSec = timerSnap.pauseDurationSec;
        const actualMime =
          recorder.mimeType || chunksRef.current[0]?.type || bestMime.mimeType || 'video/webm';
        const blob = new Blob(chunksRef.current, { type: actualMime });
        const { codec } = parseVideoMimeDetails(actualMime);

        // Capture live monitor summary & track metadata BEFORE releasing hardware camera/mic tracks
        const monitorSummary = qualityMonitorRef.current?.getSummary?.() || null;
        qualityMonitorRef.current?.stop?.();
        setLiveQualityHint(null);
        const audioTracks = streamRef.current?.getAudioTracks?.() || [];
        const hasAudio = audioTracks.length > 0;
        const videoTrack = streamRef.current?.getVideoTracks?.()[0];
        const vSettings = typeof videoTrack?.getSettings === 'function' ? videoTrack.getSettings() : {};

        // Stop camera tracks immediately so camera/mic never remain active during review,
        // and restore fullscreen / orientation cleanly
        releaseCamera();
        setPermissionState('idle');
        exitFullscreenAndRestoreOrientation().catch(() => {});

        if (recordedUrlRef.current) {
          URL.revokeObjectURL(recordedUrlRef.current);
        }
        const objectUrl = URL.createObjectURL(blob);
        recordedUrlRef.current = objectUrl;

        setRecordingState('inspecting');
        const inspected = await inspectRecordedVideoMetadata(blob);
        // Guard against stale async completion if candidate already retaken or exited studio
        if (attemptTokenRef.current !== thisAttemptToken) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        const metadataDurationSec = inspected.ok ? inspected.metadataDurationSec : null;
        const verifiedDurationSec = metadataDurationSec || activeDurationSec;
        const actualBitrateBps =
          verifiedDurationSec > 0 ? Math.round((blob.size * 8) / verifiedDurationSec) : 0;

        attemptTrackerRef.current.completeAttempt({
          activeDurationSec,
          pauseDurationSec,
          metadataDurationSec,
        });
        const auditSummary = attemptTrackerRef.current.getAuditSummary();

        setElapsedSec(activeDurationSec);
        setPauseSec(pauseDurationSec);
        setAttemptMeta({
          attemptNumber: auditSummary.attemptNumber,
          retakeCount: auditSummary.retakeCount,
        });
        const finalWidth = inspected.videoWidth || vSettings.width || streamMeta.width || 0;
        const finalHeight = inspected.videoHeight || vSettings.height || streamMeta.height || 0;
        const finalFrameRate = Math.round(Number(vSettings.frameRate || capturedFps || streamMeta.frameRate || 0));
        const qualityReport = buildPostRecordingQualityReport({
          taskOrAssignment: assignment,
          recording: {
            width: finalWidth,
            height: finalHeight,
            frameRate: finalFrameRate,
            actualBitrateBps,
            mimeType: actualMime,
            codec,
            hasAudio,
          },
          monitorSummary,
          audioRequired,
        });

        setRecordedClip({
          blob,
          url: objectUrl,
          mimeType: actualMime,
          codec,
          sizeBytes: blob.size,
          durationSec: Math.round(verifiedDurationSec),
          activeDurationSec,
          pauseDurationSec,
          metadataDurationSec,
          metadataInspectError: inspected.ok ? '' : inspected.error,
          width: finalWidth,
          height: finalHeight,
          frameRate: finalFrameRate,
          requestedBitrateBps,
          actualBitrateBps,
          hasAudio,
          cameraFacingMode: facingMode,
          recordedAtClientIso: new Date().toISOString(),
          qualityReport,
          attemptSummary: {
            attemptNumber: auditSummary.attemptNumber,
            retakeCount: auditSummary.retakeCount,
            startedAtIso: auditSummary.startedAtIso,
            endedAtIso: auditSummary.endedAtIso,
            activeDurationSec,
            pauseDurationSec,
            metadataDurationSec,
          },
        });
        setRecordingState('recorded');
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000); // Emit chunks every 1 second for resilient memory assembly
      setRecordingState('recording');

      if (reservedThisSession?.reservationId) {
        updateCapacityReservationState(reservedThisSession.reservationId, 'start_recording').catch(() => {});
      }

      // Mark real authenticated Pending/Assigned task as In Progress non-blockingly
      if (!isDevDemoTask && authUid && assignment && ['Pending', 'Assigned'].includes(assignment.status)) {
        markCandidateTaskInProgress(assignment.id, candidateNotes)
          .then(() => {
            setAssignment((prev) => (prev ? { ...prev, status: 'In Progress' } : prev));
          })
          .catch(() => {});
      }

      // Parent does NOT run a 200ms setInterval during recording — ActiveRecordingTimerOverlay
      // owns the display timer and maxDuration auto-stop locally to keep CPU free for MediaRecorder encoding.
      clearTimer();
    } finally {
      setStartingRecording(false);
    }
  };

  // Pause MediaRecorder (honest support verification — never silently pretends pause succeeded!)
  const handlePauseRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;
    if (!supportsMediaRecorderPauseResume(recorder)) {
      setPauseError(
        'Your current browser/codec does not support pausing MediaRecorder mid-clip. Record continuously or switch to Chrome/Edge/Firefox.'
      );
      return;
    }

    try {
      recorder.pause();
      const snap = activeTimerRef.current.pause();
      setElapsedSec(snap.activeDurationSec);
      setPauseSec(snap.pauseDurationSec);
      setPauseError('');
      setRecordingState('paused');
    } catch (err) {
      setPauseError(
        err?.message ||
          'Browser rejected MediaRecorder.pause() for this codec. Continuing active recording without resetting your timer.'
      );
    }
  };

  // Resume MediaRecorder from exact previous active elapsed time (paused time never counts!)
  const handleResumeRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;
    if (!supportsMediaRecorderPauseResume(recorder)) {
      setPauseError('Browser does not support MediaRecorder.resume().');
      return;
    }

    try {
      recorder.resume();
      const snap = activeTimerRef.current.resume();
      setElapsedSec(snap.activeDurationSec);
      setPauseSec(snap.pauseDurationSec);
      setPauseError('');
      setRecordingState('recording');
    } catch (err) {
      setPauseError(err?.message || 'Unable to resume recording cleanly.');
    }
  };

  // Safe discard / retake — NEVER silently discards an existing recording!
  const requestDiscardAction = (action) => {
    if (recordedClip || recordingState === 'recording' || recordingState === 'paused') {
      setConfirmDiscardModal({ open: true, action });
    } else if (action === 'back') {
      releaseCamera();
      qualityMonitorRef.current?.stop?.();
      exitFullscreenAndRestoreOrientation().catch(() => {});
      navigate(
        assignment?.id
          ? `/candidate/tasks/${encodeURIComponent(assignment.id)}`
          : '/candidate/tasks'
      );
    }
  };

  const handleAbortMultipartSession = useCallback(
    async (sessionIdToAbort) => {
      const targetId =
        sessionIdToAbort ||
        multipartStatus?.uploadSessionId ||
        interruptedMultipart?.uploadSessionId ||
        '';
      if (!assignment?.id) return;
      if (!targetId) {
        clearMultipartSessionState(assignment.id);
        setInterruptedMultipart(null);
        setMultipartStatus(null);
        return;
      }
      setAbortingMultipart(true);
      try {
        const idToken =
          typeof auth?.currentUser?.getIdToken === 'function'
            ? await auth.currentUser.getIdToken()
            : '';
        if (idToken) {
          await storageAdapter.abortMultipartUpload({
            uploadSessionId: targetId,
            assignmentId: assignment.id,
            idToken,
          });
        } else {
          clearMultipartSessionState(assignment.id);
        }
      } finally {
        setAbortingMultipart(false);
        setInterruptedMultipart(null);
        setMultipartStatus(null);
      }
    },
    [assignment?.id, interruptedMultipart?.uploadSessionId, multipartStatus?.uploadSessionId, storageAdapter]
  );

  const confirmDiscard = () => {
    const action = confirmDiscardModal.action;
    setConfirmDiscardModal({ open: false, action: null });
    clearTimer();
    attemptTokenRef.current += 1;
    chunksRef.current = [];

    if (multipartStatus?.uploadSessionId) {
      handleAbortMultipartSession(multipartStatus.uploadSessionId).catch(() => {});
    }
    if (activeReservationRef.current?.reservationId) {
      releaseActiveReservation(action === 'back' ? 'cancel' : 'release').catch(() => {});
    }

    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
    } catch {
      // Ignore
    }

    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = '';
    }

    if (action === 'retake' || action === 'back') {
      const nextAudit = attemptTrackerRef.current.discardCurrentAndPrepareRetake();
      setAttemptMeta({
        attemptNumber: nextAudit.attemptNumber,
        retakeCount: nextAudit.retakeCount,
      });
    }

    activeTimerRef.current.reset();
    setRecordedClip(null);
    setElapsedSec(0);
    setPauseSec(0);
    setPauseError('');
    setSubmitBanner(null);
    setUploadStage('ready');
    setUploadProgress(0);
    setMultipartStatus(null);
    setRecordingState('idle');

    if (action === 'back') {
      releaseCamera();
      qualityMonitorRef.current?.stop?.();
      exitFullscreenAndRestoreOrientation().catch(() => {});
      navigate(
        assignment?.id
          ? `/candidate/tasks/${encodeURIComponent(assignment.id)}`
          : '/candidate/tasks'
      );
    } else if (streamRef.current) {
      attachStreamToPreview(streamRef.current);
    } else {
      startCameraPreview({ nextFacingMode: facingMode });
    }
  };

  // Optional local backup download so candidate never loses a recorded clip
  const handleDownloadLocalBackup = () => {
    if (!recordedClip?.url) return;
    const { extension } = parseVideoMimeDetails(recordedClip.mimeType);
    const a = document.createElement('a');
    a.href = recordedClip.url;
    a.download = `futurezar-${assignment?.taskId || 'recording'}.${extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  // Active authoritative file-size limit (from Worker/Firestore policy; fail-closed if policy failed to load)
  const activeMaxFileSizeBytes =
    storageStatus.checked && storageStatus.uploadPolicyLoaded === false
      ? 0
      : Number(storageStatus.maxFileSizeBytes) > 0
        ? Number(storageStatus.maxFileSizeBytes)
        : DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES;

  // Live validation of the recorded clip (enforces >= 60s floor and <= reserved shared capacity)
  const validation = useMemo(() => {
    if (!recordedClip || !assignment) return null;
    return validateRecordedVideo({
      assignment,
      currentUserUid: effectiveUid,
      existingSubmission,
      recording: recordedClip,
      maxFileSizeBytes: activeMaxFileSizeBytes,
      allowedRecordingDurationSec: maxDurationSec,
      allowMultiSession: Boolean(activeReservation?.reservationId || canMultiSessionContinue),
    });
  }, [
    recordedClip,
    assignment,
    effectiveUid,
    existingSubmission,
    activeMaxFileSizeBytes,
    maxDurationSec,
    activeReservation?.reservationId,
    canMultiSessionContinue,
  ]);

  const canSubmitRecording = useMemo(() => {
    if (!recordedClip || !assignment || !validation) return false;
    const hardCheckIds = new Set([
      'ownership',
      'duplicate',
      'taskStatus',
      'format',
      'fileSize',
      'minDuration',
      'maxDuration',
    ]);
    const hardBlockers = (validation.checks || []).filter(
      (c) => !c.passed && hardCheckIds.has(c.id)
    );
    return hardBlockers.length === 0;
  }, [recordedClip, assignment, validation]);

  const assignmentAppealState = useMemo(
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
    if (!assignmentAppealState.isPendingApproval) return undefined;
    const id = window.setInterval(() => setAppealNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [assignmentAppealState.isPendingApproval]);

  const handleCandidateAppeal = async () => {
    if (!assignment || appealBusy || !assignmentAppealState.canAppeal) return;
    setAppealBusy(true);
    setAppealError('');
    try {
      const res = await submitCandidateTaskAppeal({
        assignment,
        storageAdapter,
      });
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

  // Cancel an in-flight upload cleanly without discarding the recorded clip
  const handleCancelUpload = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  // Load short-lived signed B2 playback URL for an already-submitted recording
  const handleLoadSubmittedPlayback = async () => {
    if (!existingSubmission?.id) return;
    setSubmittedPlayback({ loading: true, url: '', expiresAtIso: '', error: '' });
    const res = await fetchAuthorizedPlaybackUrl(existingSubmission.id, { storageAdapter });
    if (res?.ok && res.playbackUrl) {
      setSubmittedPlayback({
        loading: false,
        url: res.playbackUrl,
        expiresAtIso: res.expiresAtIso || '',
        error: '',
      });
    } else {
      setSubmittedPlayback({
        loading: false,
        url: '',
        expiresAtIso: '',
        error: res?.message || 'Unable to generate short-lived playback URL.',
      });
    }
  };

  // Submit recording ONLY after candidate explicitly clicks "Confirm & Submit Video"
  // Ref-guarded against duplicate clicks or accidental double submission.
  const handleSubmitRecording = async () => {
    if (submittingRef.current || submitting) return;
    if (!recordedClip || !assignment || !canSubmitRecording) return;
    if (LOCKED_ASSIGNMENT_STATUSES.includes(assignment.status)) return;

    if (isDevDemoTask) {
      setUploadStage('failed');
      setSubmitBanner({
        type: 'warning',
        title: 'DEV Demo Mode — Upload Disabled',
        text: 'All local recording, metadata duration inspection, and validation checks passed! Sign in with a real candidate account and configure Cloudflare Worker (VITE_VIDEO_API_BASE_URL) + Backblaze B2 secrets to upload permanently.',
        missingInfrastructure: storageStatus.missingInfrastructure,
      });
      return;
    }

    let finalAttemptSummary = recordedClip.attemptSummary;
    try {
      const selectedAudit = attemptTrackerRef.current.markSelectedForSubmission();
      finalAttemptSummary = {
        attemptNumber: selectedAudit.attemptNumber,
        retakeCount: selectedAudit.retakeCount,
        startedAtIso: selectedAudit.startedAtIso,
        endedAtIso: selectedAudit.endedAtIso,
        activeDurationSec: selectedAudit.activeDurationSec,
        pauseDurationSec: selectedAudit.pauseDurationSec,
        metadataDurationSec: selectedAudit.metadataDurationSec,
        selectedAttemptNumber: selectedAudit.selectedAttemptNumber,
      };
    } catch (err) {
      setSubmitBanner({
        type: 'error',
        title: 'Attempt Selection Error',
        text: err?.message || 'Unable to confirm this recording attempt. Please record a fresh video.',
      });
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setUploadStage('preparing');
    setUploadProgress(0);
    setSubmitBanner(null);
    abortControllerRef.current = new AbortController();

    try {
      const result = await submitTaskVideoRecording({
        assignment,
        recording: { ...recordedClip, attemptSummary: finalAttemptSummary },
        candidateNotes,
        reservationId: activeReservationRef.current?.reservationId || '',
        allowedRecordingDurationSec: maxDurationSec,
        allowMultiSession: Boolean(activeReservationRef.current?.reservationId || canMultiSessionContinue),
        storageAdapter,
        maxFileSizeBytes: activeMaxFileSizeBytes,
        allowQcReviewOnSoftChecks: true,
        onUploadProgress: (prog) => {
          setUploadProgress(prog?.percent ?? 0);
          if (prog?.uploadMode === 'MULTIPART') {
            setMultipartStatus(prog);
          }
        },
        onStageChange: (stage) => setUploadStage(stage),
        signal: abortControllerRef.current.signal,
      });

      if (result.ok && result.submitted) {
        setUploadStage('completed');
        setMultipartStatus(null);
        setInterruptedMultipart(null);
        activeReservationRef.current = null;
        setActiveReservation(null);
        setAutoStoppedByCapacity(false);
        if (result.capacity) {
          setSharedCapacity(result.capacity);
        } else {
          refreshSharedCapacity(assignment);
        }
        setExistingSubmission({ id: result.submissionId, ...(result.metadata || { qcStatus: 'PENDING_QC' }) });
        const nextSt = result.canContinueRecording ? 'In Progress' : 'Submitted';
        setAssignment((prev) =>
          prev
            ? {
                ...prev,
                status: nextSt,
                qcStatus: 'PENDING_QC',
                cumulativeSubmittedDurationSec:
                  result.capacity?.candidate?.taskSubmittedDurationSec ??
                  prev.cumulativeSubmittedDurationSec,
                sessionsCount:
                  result.capacity?.candidate?.sessionsCount ?? prev.sessionsCount,
              }
            : prev
        );
        if (result.canContinueRecording) {
          // Clear local clip so candidate sees submission confirmation + "Continue Recording" for next session
          if (recordedUrlRef.current) {
            URL.revokeObjectURL(recordedUrlRef.current);
            recordedUrlRef.current = '';
          }
          setRecordedClip(null);
          setRecordingState('idle');
        }
        setSubmitBanner({
          type: 'success',
          title: result.canContinueRecording
            ? 'Session Submitted — Continue Recording Available'
            : 'Submitted — Awaiting QC',
          text: result.message,
        });
      } else {
        setUploadStage('failed');
        const partialUpload = result.uploadResult;
        if (partialUpload?.uploadMode === 'MULTIPART' && partialUpload?.uploadSessionId) {
          setMultipartStatus({
            uploadMode: 'MULTIPART',
            uploadSessionId: partialUpload.uploadSessionId,
            completedPartsCount: partialUpload.completedPartsCount || 0,
            totalParts: partialUpload.totalParts || 0,
            recoverable: Boolean(partialUpload.recoverable),
          });
        }
        setSubmitBanner({
          type: result.status === 'STORAGE_NOT_CONFIGURED' ? 'warning' : 'error',
          title:
            result.status === 'STORAGE_NOT_CONFIGURED'
              ? 'Cloudflare Worker / Backblaze B2 Not Configured Yet'
              : result.status === 'UPLOAD_ABORTED'
                ? 'Upload Paused / Cancelled'
                : result.status === 'FILE_TOO_LARGE'
                  ? `Video Exceeds Active Upload Size Limit (${formatFileSize(activeMaxFileSizeBytes)})`
                  : result.status === 'UPLOAD_POLICY_UNAVAILABLE' || result.status === 'UPLOAD_POLICY_INVALID'
                    ? 'Upload Configuration Unavailable (Fail-Closed)'
                    : 'Upload Failed',
          text: result.message,
          missingInfrastructure: result.missingInfrastructure || [],
        });
      }
    } catch (err) {
      setUploadStage('failed');
      setSubmitBanner({
        type: 'error',
        title: 'Upload Failed',
        text: err?.message || 'Unexpected error while submitting your recording. Your recorded video has been preserved.',
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      abortControllerRef.current = null;
    }
  };

  // Loading state
  if (loadingTask) {
    return (
      <Card className="py-14 text-center">
        <Loader2 className="mx-auto h-7 w-7 animate-spin text-[#159BD7]" />
        <p className="mt-3 text-sm font-semibold text-[#16324F]">Verifying task assignment and recording requirements...</p>
      </Card>
    );
  }

  // Auth / ownership / not found error
  if (taskError || !assignment) {
    return (
      <Card className="mx-auto max-w-xl py-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <XCircle className="h-6 w-6" />
        </div>
        <h1 className="mt-4 font-display text-xl font-extrabold text-[#16324F]">
          Recording Studio Unavailable
        </h1>
        <p className="mt-2 text-sm text-[#64748B]">{taskError || 'Task assignment could not be loaded.'}</p>
        <div className="mt-6 flex justify-center">
          <Button variant="primary" size="sm" onClick={() => navigate('/candidate/tasks')}>
            <ArrowLeft className="h-4 w-4" /> Back to My Projects
          </Button>
        </div>
      </Card>
    );
  }

  const ownershipType = resolveProjectOwnershipType(assignment);
  const isRevisionRequested =
    assignment.status === 'Revision Requested' ||
    existingSubmission?.qcStatus === 'REVISION_REQUESTED';
  const alreadySubmitted =
    !isRevisionRequested &&
    !canMultiSessionContinue &&
    (Boolean(existingSubmission) || !RECORDABLE_ASSIGNMENT_STATUSES.includes(assignment.status));

  const submissionQcMeta =
    QC_STATUS_META[existingSubmission?.qcStatus || assignment.qcStatus || 'PENDING_QC'] ||
    QC_STATUS_META.PENDING_QC;

  const uploadStageBadge =
    uploadStage === 'preparing'
      ? { label: 'Preparing Upload', variant: 'sky' }
      : uploadStage === 'uploading'
        ? { label: `Uploading (${uploadProgress}%)`, variant: 'sky' }
        : uploadStage === 'verifying'
          ? { label: 'Verifying Upload', variant: 'warning' }
          : uploadStage === 'completed'
            ? { label: 'Submission Completed • Pending QC', variant: 'success' }
            : uploadStage === 'failed'
              ? { label: 'Upload Failed', variant: 'danger' }
              : canSubmitRecording
                ? { label: 'Ready to Upload', variant: 'success' }
                : { label: 'Action Needed', variant: 'danger' };

  const progressDenominator = minDurationSec > 0 ? minDurationSec : maxDurationSec || 1;
  const timerPct = Math.min(100, Math.round((elapsedSec / Math.max(1, progressDenominator)) * 100));
  const remainingSec = minDurationSec > 0 ? Math.max(0, minDurationSec - elapsedSec) : 0;
  const minDurationReached = minDurationSec > 0 && elapsedSec >= minDurationSec;
  const isActivelyRecording = recordingState === 'recording' || recordingState === 'paused';

  // Dedicated Full-Screen Camera Interface (active for pre-recording viewfinder, active recording, and metadata handoff)
  if (showFullScreenCamera) {
    const fullScreenCameraContent = (
      <div
        ref={fullScreenStageRef}
        data-testid="fullscreen-camera-studio"
        className="fixed inset-0 z-[9999] flex flex-col overflow-hidden bg-black text-white select-none"
        style={{ height: '100dvh', width: '100dvw' }}
      >
        {/* Full-bleed live camera preview (object-contain preserves exact native frame without stretching/distortion) */}
        <video
          ref={liveVideoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full bg-black object-contain ${
            permissionState === 'granted' && recordingState !== 'inspecting' ? 'block' : 'hidden'
          }`}
        />

        {/* ACTIVE RECORDING OVERLAY: ONLY Timer/Status + Pause/Resume + Stop */}
        {isActivelyRecording && (
          <>
            <ActiveRecordingTimerOverlay
              recordingState={recordingState}
              activeTimerRef={activeTimerRef}
              minDurationSec={minDurationSec}
              maxDurationSec={maxDurationSec}
              onMaxDurationReached={handleCapacityAutoStop}
            />

            {liveQualityHint && !pauseError && (
              <div
                role="status"
                data-testid="live-quality-warning"
                className="pointer-events-none fixed left-1/2 top-4 z-20 max-w-xs -translate-x-1/2 rounded-full border border-amber-400/40 bg-black/70 px-3.5 py-1.5 text-center text-[11px] font-semibold text-amber-200 backdrop-blur-md"
                style={{ top: 'max(1rem, env(safe-area-inset-top))' }}
              >
                {liveQualityHint.text}
              </div>
            )}

            {pauseError && (
              <div
                role="status"
                className="fixed left-1/2 top-16 z-20 max-w-xs -translate-x-1/2 rounded-xl border border-amber-400/40 bg-black/80 px-3 py-2 text-center text-[11px] font-medium text-amber-200 backdrop-blur-md"
              >
                {pauseError}
              </div>
            )}

            {/* Minimal Non-Obstructive Mobile Camera Controls: Pause/Resume + Stop */}
            <div
              data-testid="active-recording-controls"
              className="fixed z-20 flex items-center justify-center gap-6 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-6 py-5 portrait:inset-x-0 portrait:bottom-0 portrait:flex-row landscape:inset-y-0 landscape:right-0 landscape:w-28 landscape:flex-col landscape:bg-gradient-to-l landscape:px-3 landscape:py-6"
              style={{
                paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
                paddingRight: 'max(1.25rem, env(safe-area-inset-right))',
              }}
            >
              {recordingState === 'recording' ? (
                <button
                  type="button"
                  disabled={!pauseResumeSupported}
                  onClick={handlePauseRecording}
                  aria-label="Pause Recording"
                  title={
                    pauseResumeSupported
                      ? 'Pause recording (paused time does not count toward duration)'
                      : 'Pause is not supported by this browser codec'
                  }
                  className="flex flex-col items-center gap-1.5 disabled:opacity-40"
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-white/80 bg-black/55 text-white shadow-lg backdrop-blur-md transition active:scale-95 sm:h-16 sm:w-16">
                    <Pause className="h-6 w-6" />
                  </span>
                  <span className="text-[11px] font-bold tracking-wide text-white/95 drop-shadow">
                    Pause
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleResumeRecording}
                  aria-label="Resume Recording"
                  className="flex flex-col items-center gap-1.5"
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-emerald-400 bg-emerald-500/90 text-white shadow-lg transition active:scale-95 sm:h-16 sm:w-16">
                    <Play className="h-6 w-6 fill-current" />
                  </span>
                  <span className="text-[11px] font-bold tracking-wide text-emerald-300 drop-shadow">
                    Resume
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleStopRecording}
                aria-label="Stop Recording"
                className="flex flex-col items-center gap-1.5"
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-white/90 bg-rose-600 text-white shadow-xl transition active:scale-95 sm:h-[72px] sm:w-[72px]">
                  <Square className="h-6 w-6 fill-current" />
                </span>
                <span className="text-[11px] font-bold tracking-wide text-white drop-shadow">
                  Stop
                </span>
              </button>
            </div>
          </>
        )}

        {/* INSPECTING METADATA TRANSITION */}
        {recordingState === 'inspecting' && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-black px-6 text-center">
            <Loader2 className="h-9 w-9 animate-spin text-[#159BD7]" />
            <p className="text-sm font-semibold text-white">Preparing video review...</p>
          </div>
        )}

        {/* IDLE FULL-SCREEN CAMERA VIEWFINDER (No Task Header — Camera Ready / Permission Setup) */}
        {recordingState === 'idle' && (
          <>
            {/* Minimal top-left Exit button + subtle camera telemetry when granted */}
            <div
              className="fixed left-4 top-4 z-20 flex items-center gap-2"
              style={{
                top: 'max(1rem, env(safe-area-inset-top))',
                left: 'max(1rem, env(safe-area-inset-left))',
              }}
            >
              <button
                type="button"
                onClick={() => requestDiscardAction('back')}
                aria-label="Exit Camera"
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-black/60 px-3.5 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-black/80 active:scale-95"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Exit</span>
              </button>

              {permissionState === 'granted' && (
                <div className="inline-flex items-center gap-2 rounded-full bg-black/55 px-3 py-2 text-[11px] font-semibold text-white/90 backdrop-blur-md">
                  {streamMeta.width > 0 && (
                    <span className="font-mono">
                      {streamMeta.width}×{streamMeta.height}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    {streamMeta.hasAudio ? (
                      <Mic className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <MicOff className="h-3.5 w-3.5 text-amber-300" />
                    )}
                  </span>
                </div>
              )}

              {permissionState === 'granted' && liveQualityHint && (
                <div
                  data-testid="pre-recording-quality-hint"
                  className="inline-flex max-w-[60vw] items-center gap-1.5 rounded-full border border-amber-400/40 bg-black/70 px-3 py-1.5 text-[11px] font-semibold text-amber-200 backdrop-blur-md"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span className="truncate">{liveQualityHint.text}</span>
                </div>
              )}
            </div>

            {/* Compact Fail-Closed / Interrupted Multipart Notices (Idle Only) */}
            {(storageStatus.checked && storageStatus.uploadPolicyLoaded === false) ||
            !durationMeta.isConfigured ||
            (interruptedMultipart && !recordedClip) ? (
              <div
                className="fixed left-1/2 top-16 z-20 w-[92vw] max-w-md -translate-x-1/2 space-y-2"
              >
                {storageStatus.checked && storageStatus.uploadPolicyLoaded === false && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-400/50 bg-rose-950/90 px-3.5 py-2.5 text-xs text-rose-100 backdrop-blur-md"
                  >
                    <strong>Upload Policy Unavailable:</strong> {storageStatus.message}
                  </div>
                )}
                {!durationMeta.isConfigured && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-400/50 bg-amber-950/90 px-3.5 py-2.5 text-xs text-amber-100 backdrop-blur-md"
                  >
                    <strong>Duration Not Configured:</strong> {durationMeta.warning}
                  </div>
                )}
                {interruptedMultipart && !recordedClip && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-amber-950/90 px-3.5 py-2.5 text-xs text-amber-100 backdrop-blur-md">
                    <span>
                      Previous upload interrupted ({interruptedMultipart.completedParts?.length || 0}/
                      {interruptedMultipart.totalParts || 0} parts).
                    </span>
                    <button
                      type="button"
                      disabled={abortingMultipart}
                      onClick={() => handleAbortMultipartSession(interruptedMultipart.uploadSessionId)}
                      className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950"
                    >
                      {abortingMultipart ? 'Cleaning...' : 'Clean Up'}
                    </button>
                  </div>
                )}
              </div>
            ) : null}

            {/* Camera Granted -> Edge/Bottom Shutter & Switch Camera Controls */}
            {permissionState === 'granted' ? (
              <div
                className="fixed z-20 flex items-center justify-center gap-7 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-6 py-5 portrait:inset-x-0 portrait:bottom-0 portrait:flex-row landscape:inset-y-0 landscape:right-0 landscape:w-28 landscape:flex-col landscape:bg-gradient-to-l landscape:px-3 landscape:py-6"
                style={{
                  paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
                  paddingRight: 'max(1.25rem, env(safe-area-inset-right))',
                }}
              >
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  aria-label="Switch Camera"
                  title="Switch between front and rear camera"
                  className="flex flex-col items-center gap-1.5"
                >
                  <span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/40 bg-black/55 text-white backdrop-blur-md transition active:scale-95">
                    <SwitchCamera className="h-5 w-5" />
                  </span>
                  <span className="text-[11px] font-semibold text-white/90">
                    {facingMode === 'user' ? 'Front' : 'Rear'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!durationMeta.isConfigured || startingRecording}
                  onClick={handleStartRecording}
                  aria-label="Start Recording"
                  className="flex flex-col items-center gap-1.5 disabled:opacity-40"
                >
                  <span className="flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 border-white bg-black/30 p-1.5 shadow-xl transition active:scale-95">
                    {startingRecording ? (
                      <Loader2 className="h-7 w-7 animate-spin text-white" />
                    ) : (
                      <span className="h-full w-full rounded-full bg-rose-600" />
                    )}
                  </span>
                  <span className="text-[11px] font-bold tracking-wide text-white drop-shadow">
                    {startingRecording ? 'Starting...' : 'Start Recording'}
                  </span>
                </button>
              </div>
            ) : (
              /* Camera Requesting / Denied / Error / Unsupported State inside Full-Screen Dark Stage */
              <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
                {!capabilities.supported ? (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-300">
                      <AlertCircle className="h-7 w-7" />
                    </div>
                    <h2 className="mt-4 font-display text-lg font-bold">
                      Browser Video Recording Unavailable
                    </h2>
                    <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-300">
                      {capabilities.reason}
                    </p>
                  </>
                ) : permissionState === 'requesting' ? (
                  <>
                    <Loader2 className="h-10 w-10 animate-spin text-[#159BD7]" />
                    <h2 className="mt-4 font-display text-base font-bold">
                      Opening Camera{audioRequired ? ' & Microphone' : ''}...
                    </h2>
                    <p className="mt-1.5 max-w-sm text-xs text-slate-300">
                      Allow camera{audioRequired ? ' and microphone' : ''} access in your browser prompt.
                    </p>
                  </>
                ) : mediaError ? (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-300">
                      <AlertTriangle className="h-7 w-7" />
                    </div>
                    <h2 className="mt-4 font-display text-base font-bold">{mediaError.title}</h2>
                    <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-300">
                      {mediaError.message}
                    </p>
                    <div className="mt-5">
                      <Button
                        size="md"
                        variant="cta"
                        onClick={() => startCameraPreview({ nextFacingMode: facingMode })}
                      >
                        <RefreshCw className="h-4 w-4" /> Retry Camera{audioRequired ? ' & Mic' : ''}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#159BD7]/20 text-[#38BDF8]">
                      <Video className="h-7 w-7" />
                    </div>
                    <h2 className="mt-4 font-display text-base font-bold">
                      Camera Ready to Open
                    </h2>
                    <p className="mt-1.5 max-w-sm text-xs text-slate-300">
                      Enable your camera{audioRequired ? ' and microphone' : ''} to start full-screen recording.
                    </p>
                    <div className="mt-5">
                      <Button
                        size="md"
                        variant="cta"
                        onClick={() => startCameraPreview({ nextFacingMode: facingMode })}
                      >
                        <Camera className="h-4 w-4" /> Enable Camera{audioRequired ? ' & Microphone' : ''}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );

    return typeof document !== 'undefined'
      ? createPortal(fullScreenCameraContent, document.body)
      : fullScreenCameraContent;
  }

  return (
    <div className="space-y-5">
      {/* Compact Review / Submitted Header (shown ONLY on Video Review & Already-Submitted screens — never during recording) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5EAF0] bg-white px-4 py-3.5 shadow-sm sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => requestDiscardAction('back')}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E5EAF0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#16324F] transition hover:bg-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Task Instructions
            </button>
            <Badge autoStatus>{assignment.status}</Badge>
            {isDevDemoTask && <Badge variant="warning">DEV DEMO TASK</Badge>}
          </div>
          <h1 className="mt-1.5 font-display text-base font-bold tracking-tight text-[#16324F] sm:text-lg">
            {assignment.taskTitle}
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            {assignment.projectName} • Required duration:{' '}
            <strong className="text-[#16324F]">
              {durationMeta.isConfigured
                ? formatConfiguredDurationLabel(minDurationSec)
                : 'Not Configured'}
            </strong>
            {maxDurationSec > 0 ? ` (max ${formatRecordingDuration(maxDurationSec)})` : ''}
          </p>
        </div>
      </div>

      {/* Fail-Closed Upload Policy Warning */}
      {storageStatus.checked && storageStatus.uploadPolicyLoaded === false && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div>
            <div className="font-bold">Video Upload Configuration Unavailable (Fail-Closed)</div>
            <p className="mt-0.5 leading-relaxed">{storageStatus.message}</p>
          </div>
        </div>
      )}

      {/* Honest Cloudflare Worker + Backblaze B2 Storage Readiness Notice */}
      {storageStatus.checked && storageStatus.uploadPolicyLoaded !== false && !storageStatus.configured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <div className="font-bold">
              Recording Engine Ready • Cloudflare Worker &amp; Backblaze B2 Pending Configuration
            </div>
            <p className="leading-relaxed text-amber-800">
              You can review playback, validate requirements, and download a local backup now. Permanent private upload to Backblaze B2 requires <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">workers/futurezar-api</code> and <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">VITE_VIDEO_API_BASE_URL</code>.
            </p>
          </div>
        </div>
      )}

      {/* Revision Requested Guidance Banner */}
      {isRevisionRequested && (
        <div className="flex items-start gap-3 rounded-2xl border border-orange-200 bg-orange-50/80 p-4 text-xs text-orange-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E67420]" />
          <div className="space-y-1">
            <div className="font-bold">Revision Requested by FutureZar QC</div>
            <p className="leading-relaxed">
              {existingSubmission?.qcReason ||
                assignment.qcNotes ||
                'Your previous recording requires a revision. Review the instructions below and submit a fresh recording.'}
            </p>
          </div>
        </div>
      )}

      {/* Shared Capacity Completed Banner (Project or Task Capacity Full) */}
      {isCapacityExhausted && (
        <Card className="border-amber-300 bg-amber-50/70 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <Badge variant="warning">
                {sharedCapacity?.blockCode === 'TASK_CAPACITY_FULL'
                  ? CAPACITY_MESSAGES.TASK_CAPACITY_FULL_TITLE
                  : CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE}
              </Badge>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                {sharedCapacity?.blockTitle || CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_TITLE}
              </h2>
              <p className="text-xs leading-relaxed text-amber-950">
                {sharedCapacity?.blockMessage || CAPACITY_MESSAGES.PROJECT_CAPACITY_FULL_BODY}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            {sharedCapacity?.project?.hasCapacityLimit && (
              <div className="rounded-xl border border-amber-200 bg-white p-3">
                <div className="text-[10px] font-bold uppercase text-[#64748B]">Project Submitted / Max</div>
                <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                  {formatCapacityDuration(sharedCapacity.project.submittedDurationSec)} / {formatCapacityDuration(sharedCapacity.project.totalCapacitySec)}
                </div>
              </div>
            )}
            {sharedCapacity?.task?.hasCapacityLimit && (
              <div className="rounded-xl border border-amber-200 bg-white p-3">
                <div className="text-[10px] font-bold uppercase text-[#64748B]">Task Submitted / Max</div>
                <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                  {formatCapacityDuration(sharedCapacity.task.submittedDurationSec)} / {formatCapacityDuration(sharedCapacity.task.totalCapacitySec)}
                </div>
              </div>
            )}
            <div className="rounded-xl border border-amber-200 bg-white p-3">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Your Submitted Duration</div>
              <div className="mt-0.5 font-display text-sm font-bold text-emerald-700">
                {formatCapacityDuration(sharedCapacity?.candidate?.taskSubmittedDurationSec || 0)}
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-white p-3">
              <div className="text-[10px] font-bold uppercase text-[#64748B]">Your Sessions</div>
              <div className="mt-0.5 font-display text-sm font-bold text-[#16324F]">
                {sharedCapacity?.candidate?.sessionsCount || 0}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => navigate('/candidate/tasks')}>
              <ArrowLeft className="h-3.5 w-3.5" /> Back to My Projects
            </Button>
          </div>
        </Card>
      )}

      {/* Auto-Stopped at Remaining Capacity Notice on Mandatory Video Review Screen */}
      {autoStoppedByCapacity && recordedClip && (
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-xs text-sky-950">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
          <div>
            <div className="font-bold">Recording Automatically Stopped at Remaining Shared Capacity</div>
            <p className="mt-0.5 leading-relaxed">
              Your recording reached the maximum authorized duration ({formatRecordingDuration(maxDurationSec)}) for the remaining shared capacity. Please review your video below and click Confirm &amp; Submit.
            </p>
          </div>
        </div>
      )}

      {capacityError && !isCapacityExhausted && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div className="font-semibold">{capacityError}</div>
        </div>
      )}

      {/* Duplicate Submission / Approved / Rejected / Pending QC Lockout State */}
      {!isCapacityExhausted && alreadySubmitted ? (
        <Card
          className={`p-6 space-y-4 ${
            assignmentAppealState.isPendingApproval
              ? 'border-amber-200 bg-amber-50/40'
              : assignmentAppealState.isRejected
                ? 'border-rose-200 bg-rose-50/40'
                : 'border-emerald-200 bg-emerald-50/40'
          }`}
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                  assignmentAppealState.isPendingApproval
                    ? 'bg-amber-100 text-amber-700'
                    : assignmentAppealState.isRejected
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-emerald-100 text-emerald-700'
                }`}
              >
                {assignmentAppealState.isPendingApproval ? (
                  <Clock className="h-6 w-6" />
                ) : assignmentAppealState.isRejected ? (
                  <XCircle className="h-6 w-6" />
                ) : (
                  <CheckCircle2 className="h-6 w-6" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#16324F]">
                    {assignmentAppealState.isPendingApproval
                      ? 'Pending Approval'
                      : assignmentAppealState.isRejected
                        ? 'Submission Rejected'
                        : 'Submission Completed'}
                  </h2>
                  <Badge
                    variant={
                      assignmentAppealState.isPendingApproval
                        ? 'warning'
                        : assignmentAppealState.isRejected
                          ? 'danger'
                          : submissionQcMeta.variant
                    }
                  >
                    {assignmentAppealState.isPendingApproval
                      ? 'Pending Approval'
                      : assignmentAppealState.isRejected
                        ? 'Rejected'
                        : submissionQcMeta.label}
                  </Badge>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                  {assignmentAppealState.isPendingApproval ? (
                    <>
                      Your appeal request has been submitted and is currently <strong>Pending Approval</strong> (
                      {formatAppealRemainingLabel(assignmentAppealState.remainingMs)} remaining).
                    </>
                  ) : assignmentAppealState.isRejected ? (
                    assignmentAppealState.isAppealExpired ? (
                      <>Your appeal window has closed and this task remains <strong>Rejected</strong>.</>
                    ) : (
                      <>
                        This task was rejected by QC. You may submit <strong>1 appeal request</strong> below.
                      </>
                    )
                  ) : (
                    <>
                      This task assignment is currently marked <strong>{assignment.status}</strong> ({submissionQcMeta.label}). Duplicate video submissions are locked automatically unless QC requests a revision.
                    </>
                  )}
                </p>
                {existingSubmission?.qcReason && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                    <strong>QC Reviewer Feedback:</strong> {existingSubmission.qcReason}
                  </div>
                )}
                {appealError && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-medium text-rose-800">
                    {appealError}
                  </div>
                )}
                {assignmentAppealState.canAppeal && (
                  <div className="mt-3">
                    <Button
                      size="sm"
                      variant="cta"
                      disabled={appealBusy}
                      onClick={handleCandidateAppeal}
                    >
                      {appealBusy ? 'Submitting Appeal...' : 'Appeal (1 Request)'}
                    </Button>
                  </div>
                )}
                {existingSubmission && (
                  <dl className="mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-emerald-200/80 bg-white p-4 text-xs sm:grid-cols-4">
                    <div>
                      <dt className="text-[#64748B]">QC Status</dt>
                      <dd className="mt-0.5 font-bold text-[#16324F]">{submissionQcMeta.label}</dd>
                    </div>
                    <div>
                      <dt className="text-[#64748B]">Duration</dt>
                      <dd className="mt-0.5 font-bold text-[#16324F]">
                        {formatRecordingDuration(existingSubmission.durationSec || 0)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#64748B]">File Size</dt>
                      <dd className="mt-0.5 font-bold text-[#16324F]">
                        {formatFileSize(existingSubmission.fileSizeBytes || 0)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#64748B]">Storage</dt>
                      <dd className="mt-0.5 font-bold text-[#16324F]">
                        {existingSubmission.storageStatus || 'UPLOADED'} (Private B2)
                      </dd>
                    </div>
                  </dl>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {existingSubmission?.id && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={submittedPlayback.loading}
                  onClick={handleLoadSubmittedPlayback}
                >
                  <Play className="h-4 w-4" />
                  {submittedPlayback.loading ? 'Signing Link...' : 'Play Submitted Video'}
                </Button>
              )}
              <Button size="sm" variant="primary" onClick={() => navigate('/candidate/tasks')}>
                <ArrowLeft className="h-4 w-4" /> Back to Tasks
              </Button>
            </div>
          </div>

          {submittedPlayback.error && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {submittedPlayback.error}
            </div>
          )}

          {submittedPlayback.url && (
            <div className="overflow-hidden rounded-2xl border border-[#E5EAF0] bg-black">
              <video
                src={submittedPlayback.url}
                controls
                playsInline
                onError={() =>
                  setSubmittedPlayback({
                    loading: false,
                    url: '',
                    expiresAtIso: '',
                    error:
                      'Your short-lived playback link expired or could not stream. Click Play Submitted Video to request a fresh signed link.',
                  })
                }
                className="aspect-video w-full"
              />
            </div>
          )}
        </Card>
      ) : (
        /* Existing Video Review & Submission Grid: Playback + Validation (7 cols) + Instructions & Specs (5 cols) */
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* LEFT: Recorded Video Player & Controls */}
          <div className="space-y-4 lg:col-span-7">
            <Card className="overflow-hidden p-0">
              {/* Review Video Viewport */}
              <div className="relative aspect-video w-full overflow-hidden rounded-t-2xl bg-black">
                {recordedClip && (
                  <video
                    key={recordedClip.url}
                    src={recordedClip.url}
                    controls
                    playsInline
                    className="h-full w-full bg-black object-contain"
                  />
                )}
              </div>

              {/* Recorded Duration Summary Bar */}
              <div className="border-t border-[#E5EAF0] bg-[#F8FAFC] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#475569]">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-[#159BD7]" />
                    Active: <strong className="font-mono text-[#16324F]">{formatRecordingDuration(elapsedSec)}</strong>
                    {pauseSec > 0 && (
                      <span className="text-amber-700">
                        (Paused: <strong className="font-mono">{formatRecordingDuration(pauseSec)}</strong> — excluded)
                      </span>
                    )}
                  </span>
                  <span>
                    Required: <strong>{formatRecordingDuration(minDurationSec)}</strong>
                    {attemptMeta.attemptNumber > 0 && (
                      <span className="ml-2 text-[#64748B]">
                        • Attempt #{attemptMeta.attemptNumber}
                      </span>
                    )}
                  </span>
                </div>
                <div className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                  <div
                    className={`h-full transition-all duration-200 ${
                      minDurationReached ? 'bg-emerald-500' : 'bg-[#159BD7]'
                    }`}
                    style={{ width: `${timerPct}%` }}
                  />
                </div>
              </div>

              {/* Review Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#E5EAF0] bg-white p-4">
                {recordingState === 'recorded' && recordedClip && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={submitting}
                        onClick={() => requestDiscardAction('retake')}
                      >
                        <RotateCcw className="h-4 w-4" /> Retake Recording
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={submitting}
                        onClick={handleDownloadLocalBackup}
                      >
                        <Download className="h-4 w-4" /> Save Local Copy
                      </Button>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#16324F]">
                      <FileVideo className="h-3.5 w-3.5 text-[#159BD7]" />
                      {formatFileSize(recordedClip.sizeBytes)} •{' '}
                      {parseVideoMimeDetails(recordedClip.mimeType).extension.toUpperCase()}
                    </span>
                  </>
                )}
              </div>
            </Card>

            {/* Recorded Clip Validation & Submission Card */}
            {recordingState === 'recorded' && recordedClip && validation && (
              <Card className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#16324F]">
                      Mandatory Video Review &amp; Final Confirmation
                    </h2>
                    <p className="text-xs text-[#64748B]">
                      Play, pause, and seek through your full video above to check picture and audio. Nothing is uploaded to Backblaze B2 until you click <strong>Confirm &amp; Submit Video</strong>.
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] font-semibold text-[#16324F]">
                      <span className="rounded-lg bg-[#EAF7FF] px-2 py-0.5 text-[#0E76A8]">
                        Actual Video Duration: {formatRecordingDuration(Math.round(recordedClip.metadataDurationSec || recordedClip.durationSec))}
                      </span>
                      {recordedClip.width > 0 && recordedClip.height > 0 && (
                        <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[#334155]">
                          {recordedClip.width}×{recordedClip.height}{' '}
                          ({recordedClip.width >= recordedClip.height ? 'Landscape' : 'Portrait'})
                          {recordedClip.frameRate > 0 ? ` • ${recordedClip.frameRate} fps` : ''}
                        </span>
                      )}
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[#334155]">
                        {parseVideoMimeDetails(recordedClip.mimeType).extension.toUpperCase()}
                        {recordedClip.codec ? ` (${recordedClip.codec})` : ''}
                        {recordedClip.actualBitrateBps > 0
                          ? ` • ~${(recordedClip.actualBitrateBps / 1_000_000).toFixed(1)} Mbps`
                          : ''}
                      </span>
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[#475569]">
                        Attempt #{attemptMeta.attemptNumber || 1} ({attemptMeta.retakeCount || 0} retake{attemptMeta.retakeCount === 1 ? '' : 's'})
                      </span>
                    </div>
                  </div>
                  <Badge variant={uploadStageBadge.variant}>
                    {uploadStageBadge.label}
                  </Badge>
                </div>

                {/* Quality analysis is computed silently and sent exclusively to the QC team (never displayed to candidates). */}

                {/* Candidate Notes */}
                <FormTextarea
                  label="Recording Notes for QC Reviewer (Optional)"
                  rows={2}
                  value={candidateNotes}
                  onChange={(e) => setCandidateNotes(e.target.value)}
                  placeholder="Optional lighting, environment, or language notes..."
                  disabled={submitting}
                />

                {/* Upload Progress & Verification Stage Indicator */}
                {submitting && (
                  <div className="space-y-2 rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF]/60 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#16324F]">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#159BD7]" />
                        {uploadStage === 'preparing'
                          ? 'Preparing Upload — initiating secure Backblaze B2 upload session...'
                          : uploadStage === 'verifying'
                            ? 'Verifying Upload — assembling & confirming object integrity in Backblaze B2...'
                            : multipartStatus?.uploadMode === 'MULTIPART'
                              ? `Uploading part ${Math.min(
                                  multipartStatus.totalParts || 1,
                                  (multipartStatus.completedPartsCount || 0) + 1
                                )} of ${multipartStatus.totalParts || 1} (${uploadProgress}%${
                                  multipartStatus.totalBytes
                                    ? ` • ${formatFileSize(multipartStatus.loadedBytes || 0)} / ${formatFileSize(
                                        multipartStatus.totalBytes
                                      )}`
                                    : ''
                                })${
                                  multipartStatus.retryingPartNumber
                                    ? ` — retrying part #${multipartStatus.retryingPartNumber}...`
                                    : ''
                                }`
                              : `Uploading directly to private Backblaze B2 storage (${uploadProgress}%)...`}
                      </span>
                      <Button size="sm" variant="outline" onClick={handleCancelUpload}>
                        Cancel Upload
                      </Button>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white">
                      <div
                        className="h-full bg-[#159BD7] transition-all"
                        style={{
                          width: `${
                            uploadStage === 'verifying'
                              ? 100
                              : uploadStage === 'preparing'
                                ? 8
                                : uploadProgress
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* Submission Result Banner */}
                {submitBanner && (
                  <div
                    role="status"
                    className={`rounded-2xl border p-4 text-xs ${
                      submitBanner.type === 'success'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : submitBanner.type === 'warning'
                          ? 'border-amber-200 bg-amber-50 text-amber-950'
                          : 'border-rose-200 bg-rose-50 text-rose-900'
                    }`}
                  >
                    <div className="font-bold">{submitBanner.title}</div>
                    <p className="mt-1 leading-relaxed">{submitBanner.text}</p>
                    {multipartStatus?.uploadMode === 'MULTIPART' &&
                      multipartStatus?.uploadSessionId &&
                      uploadStage === 'failed' && (
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200/80 bg-white/80 px-3 py-2 text-[11px] text-[#16324F]">
                          <span>
                            <strong>{multipartStatus.completedPartsCount || 0} / {multipartStatus.totalParts || 0}</strong> parts already uploaded — clicking <strong>Resume / Retry Upload</strong> will upload only remaining parts.
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={abortingMultipart || submitting}
                            onClick={() => handleAbortMultipartSession(multipartStatus.uploadSessionId)}
                          >
                            {abortingMultipart ? 'Aborting...' : 'Abort Incomplete Upload'}
                          </Button>
                        </div>
                      )}
                    {submitBanner.missingInfrastructure?.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] opacity-90">
                        {submitBanner.missingInfrastructure.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Submit Action Row */}
                <div className="flex flex-col-reverse gap-2.5 border-t border-[#E5EAF0] pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => requestDiscardAction('retake')}
                  >
                    <RotateCcw className="h-4 w-4" /> Retake Video
                  </Button>
                  <Button
                    variant="cta"
                    size="md"
                    disabled={!canSubmitRecording || submitting}
                    onClick={handleSubmitRecording}
                  >
                    <CloudUpload className="h-4 w-4" />
                    {submitting
                      ? uploadStage === 'preparing'
                        ? 'Preparing Upload...'
                        : uploadStage === 'verifying'
                          ? 'Verifying Upload...'
                          : `Uploading ${uploadProgress}%...`
                      : uploadStage === 'failed'
                        ? multipartStatus?.completedPartsCount > 0
                          ? 'Resume / Retry Upload'
                          : 'Retry Upload & Submit'
                        : 'Confirm & Submit Video'}
                  </Button>
                </div>
              </Card>
            )}
          </div>

          {/* RIGHT: Task Instructions & Recording Requirements */}
          <div className="space-y-4 lg:col-span-5">
            <Card className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#16324F]">
                  Instructions &amp; Recording Specs
                </h2>
                <button
                  type="button"
                  onClick={() => setInstructionsOpenMobile((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF0] px-2.5 py-1 text-xs font-semibold text-[#16324F] lg:hidden"
                >
                  {instructionsOpenMobile ? (
                    <>
                      Hide <ChevronUp className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      View Full <ChevronDown className="h-3.5 w-3.5" />
                    </>
                  )}
                </button>
              </div>

              {/* Compact Always-Visible Specs Grid */}
              <dl className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <dt className="flex items-center gap-1 text-[11px] text-[#64748B]">
                    <Globe className="h-3 w-3 text-[#159BD7]" /> Language
                  </dt>
                  <dd className="mt-1 font-bold text-[#16324F]">{assignment.language || 'English'}</dd>
                </div>
                <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <dt className="flex items-center gap-1 text-[11px] text-[#64748B]">
                    <Clock className="h-3 w-3 text-[#159BD7]" /> Required Duration
                  </dt>
                  <dd className="mt-1 font-bold text-[#16324F]">
                    {durationMeta.isConfigured
                      ? formatConfiguredDurationLabel(minDurationSec)
                      : 'Not Configured'}
                    {maxDurationSec > 0 ? ` (max ${formatRecordingDuration(maxDurationSec)})` : ''}
                  </dd>
                </div>
                <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <dt className="flex items-center gap-1 text-[11px] text-[#64748B]">
                    <Film className="h-3 w-3 text-[#159BD7]" /> Resolution
                  </dt>
                  <dd className="mt-1 font-bold text-[#16324F]">{req.resolution || '1080p Full HD'}</dd>
                </div>
                <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <dt className="flex items-center gap-1 text-[11px] text-[#64748B]">
                    <Mic className="h-3 w-3 text-[#159BD7]" /> Audio
                  </dt>
                  <dd className="mt-1 font-bold text-[#16324F]">
                    {audioRequired ? 'Clear Audio Required' : 'Optional'}
                  </dd>
                </div>
              </dl>

              {/* Full Instructions (Always shown on desktop, toggleable on mobile) */}
              <div className={`space-y-3 ${instructionsOpenMobile ? 'block' : 'hidden lg:block'}`}>
                <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-xs">
                  <div className="font-bold text-[#16324F]">Task Recording Instructions</div>
                  <p className="mt-1.5 whitespace-pre-line leading-relaxed text-[#334155]">
                    {assignment.taskInstructions || 'Follow standard FutureZar dataset recording guidelines.'}
                  </p>
                </div>

                <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4 text-xs">
                  <div className="font-bold text-[#16324F]">Technical Requirements</div>
                  <ul className="mt-2 space-y-1.5 text-[#475569]">
                    <li>
                      • <strong>Orientation:</strong> {req.orientation || 'Landscape (16:9)'}
                    </li>
                    <li>
                      • <strong>Preferred Format / FPS:</strong> {req.videoFormat || 'MP4 (H.264)'} • {req.fps || '30 fps'}
                    </li>
                    <li>
                      • <strong>Active Maximum File Size:</strong>{' '}
                      {activeMaxFileSizeBytes > 0
                        ? `${formatFileSize(activeMaxFileSizeBytes)} (Multipart Upload • Min duration: 1 minute)`
                        : 'Unavailable (Upload Policy Error)'}
                    </li>
                    {assignment.deadline && (
                      <li>
                        • <strong>Deadline:</strong> {assignment.deadline}
                      </li>
                    )}
                    {req.notes && (
                      <li>
                        • <strong>Additional Notes:</strong> {req.notes}
                      </li>
                    )}
                  </ul>
                </div>

                {assignment.adminNotes && (
                  <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-3.5 text-xs text-[#16324F]">
                    <div className="font-bold">Coordinator Note</div>
                    <p className="mt-1">{assignment.adminNotes}</p>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Confirmation Modal — Prevents Silently Discarding an Existing Recording */}
      <Modal
        isOpen={confirmDiscardModal.open}
        onClose={() => setConfirmDiscardModal({ open: false, action: null })}
        title="Discard Current Recording?"
        subtitle="Your recorded video has not been uploaded yet."
        size="sm"
      >
        <div className="space-y-4 text-xs text-[#475569]">
          <p className="leading-relaxed">
            {confirmDiscardModal.action === 'back'
              ? 'Leaving the Recording Studio now will discard your unsubmitted recording. You can cancel and save a local copy first.'
              : 'Starting a retake will permanently discard your current recorded preview clip. Continue?'}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmDiscardModal({ open: false, action: null })}
            >
              Keep Recording
            </Button>
            <Button
              size="sm"
              className="bg-rose-600 text-white hover:bg-rose-700"
              onClick={confirmDiscard}
            >
              {confirmDiscardModal.action === 'back' ? 'Discard & Leave' : 'Discard & Retake'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
