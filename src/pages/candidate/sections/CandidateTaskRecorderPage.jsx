import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  buildMediaConstraints,
  checkRecordingCapabilities,
  createActiveRecordingTimer,
  createRecordingAttemptTracker,
  formatFileSize,
  formatRecordingDuration,
  inspectRecordedVideoMetadata,
  listAvailableCameras,
  mapMediaError,
  parseVideoMimeDetails,
  selectBestRecordingMimeType,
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
  getTaskVideoSubmission,
  submitTaskVideoRecording,
} from '../../../services/videoSubmissionService';
import { QC_STATUS_META, fetchAuthorizedPlaybackUrl } from '../../../services/videoQcService';
import { getDevDemoAssignmentById } from './CandidateRecordingTasksPage';

const DEV_DEMO_ASSIGNMENT_ID = 'demo-recording-task';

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
  const [streamMeta, setStreamMeta] = useState({ width: 0, height: 0, hasAudio: false, label: '' });

  const [recordingState, setRecordingState] = useState('idle'); // idle | recording | paused | inspecting | recorded
  const [elapsedSec, setElapsedSec] = useState(0);
  const [pauseSec, setPauseSec] = useState(0);
  const [pauseError, setPauseError] = useState('');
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

  // Refs for hardware & recording lifecycle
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

  const req = assignment?.recordingRequirements || {};
  const effectiveRestrictions = useMemo(
    () => resolveEffectiveRestrictions(assignment || {}),
    [assignment]
  );
  const durationMeta = useMemo(() => resolveTaskRequiredDuration(assignment || {}), [assignment]);
  const minDurationSec = durationMeta.isConfigured ? durationMeta.requiredDurationSeconds : 0;
  const maxDurationSec =
    Number.isFinite(Number(req.maxDurationSec)) && Number(req.maxDurationSec) > 0
      ? Number(req.maxDurationSec)
      : 0;
  const audioRequired = effectiveRestrictions.enforceAudioCheck;
  const pauseResumeSupported = capabilities.supportsPauseResume !== false;

  // Check B2 storage backend status honestly ONLY once an authorized task assignment is loaded
  useEffect(() => {
    if (!assignment) return undefined;
    let mounted = true;
    storageAdapter.checkStatus().then((res) => {
      if (!mounted) return;
      setStorageStatus({
        checked: true,
        configured: Boolean(res?.configured),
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
          mediaRecorderRef.current.stop();
        }
      } catch {
        // Ignore stop errors during unmount
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      releaseCamera();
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
  }, [recordingState, attachStreamToPreview]);

  // Request camera + microphone permissions and start live preview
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
      const constraints = buildMediaConstraints({
        recordingRequirements: effectiveReq,
        facingMode: nextFacingMode,
        deviceId,
        fallbackSimple: false,
      });

      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (firstErr) {
        if (
          firstErr?.name === 'OverconstrainedError' ||
          firstErr?.name === 'ConstraintNotSatisfiedError'
        ) {
          try {
            const simpleConstraints = buildMediaConstraints({
              recordingRequirements: effectiveReq,
              facingMode: nextFacingMode,
              deviceId: '',
              fallbackSimple: true,
            });
            stream = await navigator.mediaDevices.getUserMedia(simpleConstraints);
          } catch (fallbackErr) {
            const mapped = mapMediaError(fallbackErr);
            setPermissionState(mapped.code === 'PERMISSION_DENIED' ? 'denied' : 'error');
            setMediaError(mapped);
            return;
          }
        } else {
          const mapped = mapMediaError(firstErr);
          setPermissionState(mapped.code === 'PERMISSION_DENIED' ? 'denied' : 'error');
          setMediaError(mapped);
          return;
        }
      }

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      const audioTracks = stream.getAudioTracks();
      const settings = typeof videoTrack?.getSettings === 'function' ? videoTrack.getSettings() : {};

      setStreamMeta({
        width: settings.width || 0,
        height: settings.height || 0,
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
    },
    [assignment?.recordingRequirements, attachStreamToPreview, audioRequired, capabilities, facingMode, releaseCamera]
  );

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
  const handleStopRecording = useCallback(() => {
    clearTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      activeTimerRef.current.stop();
      try {
        recorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
  }, [clearTimer]);

  // Start MediaRecorder with monotonic performance.now() timer & attempt audit tracking
  const handleStartRecording = async () => {
    if (!streamRef.current || recordingState !== 'idle') return;
    if (!durationMeta.isConfigured) {
      setMediaError({
        code: 'DURATION_UNCONFIGURED',
        title: 'Task Duration Not Configured',
        message: durationMeta.warning,
      });
      return;
    }
    setSubmitBanner(null);
    setPauseError('');

    const bestMime = selectBestRecordingMimeType(assignment?.recordingRequirements || {});
    const options = bestMime.mimeType ? { mimeType: bestMime.mimeType } : undefined;

    let recorder;
    try {
      recorder = options ? new MediaRecorder(streamRef.current, options) : new MediaRecorder(streamRef.current);
    } catch {
      try {
        recorder = new MediaRecorder(streamRef.current);
      } catch (err) {
        setMediaError({
          code: 'RECORDER_INIT_FAILED',
          title: 'Unable to Start Video Recorder',
          message: err?.message || 'Your browser could not initialize MediaRecorder for this camera stream.',
        });
        return;
      }
    }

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
      const actualMime = recorder.mimeType || bestMime.mimeType || 'video/webm';
      const blob = new Blob(chunksRef.current, { type: actualMime });
      const { codec } = parseVideoMimeDetails(actualMime);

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

      attemptTrackerRef.current.completeAttempt({
        activeDurationSec,
        pauseDurationSec,
        metadataDurationSec,
      });
      const auditSummary = attemptTrackerRef.current.getAuditSummary();

      const audioTracks = streamRef.current?.getAudioTracks?.() || [];
      const hasAudio = audioTracks.length > 0;
      const videoTrack = streamRef.current?.getVideoTracks?.()[0];
      const vSettings = typeof videoTrack?.getSettings === 'function' ? videoTrack.getSettings() : {};

      setElapsedSec(activeDurationSec);
      setPauseSec(pauseDurationSec);
      setAttemptMeta({
        attemptNumber: auditSummary.attemptNumber,
        retakeCount: auditSummary.retakeCount,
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
        width: inspected.videoWidth || vSettings.width || streamMeta.width || 0,
        height: inspected.videoHeight || vSettings.height || streamMeta.height || 0,
        hasAudio,
        cameraFacingMode: facingMode,
        recordedAtClientIso: new Date().toISOString(),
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

    // Mark real authenticated Pending/Assigned task as In Progress non-blockingly
    if (!isDevDemoTask && authUid && assignment && ['Pending', 'Assigned'].includes(assignment.status)) {
      markCandidateTaskInProgress(assignment.id, candidateNotes)
        .then(() => {
          setAssignment((prev) => (prev ? { ...prev, status: 'In Progress' } : prev));
        })
        .catch(() => {});
    }

    clearTimer();
    timerIntervalRef.current = setInterval(() => {
      const snap = activeTimerRef.current.getSnapshot(minDurationSec);
      setElapsedSec(snap.activeDurationSec);
      setPauseSec(snap.pauseDurationSec);

      if (maxDurationSec > 0 && snap.activeDurationSec >= maxDurationSec) {
        handleStopRecording();
      }
    }, 200);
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

  // Live validation of the recorded clip
  const validation = useMemo(() => {
    if (!recordedClip || !assignment) return null;
    return validateRecordedVideo({
      assignment,
      currentUserUid: effectiveUid,
      existingSubmission,
      recording: recordedClip,
      maxFileSizeBytes: DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES,
    });
  }, [recordedClip, assignment, effectiveUid, existingSubmission]);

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
    if (!recordedClip || !assignment || !validation?.valid) return;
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
        storageAdapter,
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
        setExistingSubmission({ id: result.submissionId, ...(result.metadata || { qcStatus: 'PENDING_QC' }) });
        setAssignment((prev) => (prev ? { ...prev, status: 'Submitted', qcStatus: 'PENDING_QC' } : prev));
        setSubmitBanner({
          type: 'success',
          title: 'Submitted — Awaiting QC',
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
                  ? 'Video Exceeds 5 GB Technical Upload Capacity'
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
            <ArrowLeft className="h-4 w-4" /> Back to My Recording Tasks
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
              : validation?.valid
                ? { label: 'Ready to Upload', variant: 'success' }
                : { label: 'Action Needed', variant: 'danger' };

  const progressDenominator = minDurationSec > 0 ? minDurationSec : maxDurationSec || 1;
  const timerPct = Math.min(100, Math.round((elapsedSec / Math.max(1, progressDenominator)) * 100));
  const remainingSec = minDurationSec > 0 ? Math.max(0, minDurationSec - elapsedSec) : 0;
  const minDurationReached = minDurationSec > 0 && elapsedSec >= minDurationSec;

  return (
    <div className="space-y-5">
      {/* Top Header Bar */}
      <div className="fz-glass-hero rounded-2xl p-4 text-white sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => requestDiscardAction('back')}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#EAF7FF] transition hover:bg-white/20"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> My Recording Tasks
              </button>
              <Badge variant={ownershipType === 'FUTUREZAR_OWNED_DATASET' ? 'sky' : 'orange'}>
                {OWNERSHIP_TYPE_META[ownershipType]?.shortLabel || 'Recording Task'}
              </Badge>
              <Badge autoStatus>{assignment.status}</Badge>
              {isDevDemoTask && <Badge variant="warning">DEV DEMO TASK</Badge>}
            </div>

            <h1 className="mt-2 font-display text-lg font-bold tracking-tight sm:text-xl">
              {assignment.taskTitle}
            </h1>
            <p className="mt-0.5 text-xs text-slate-200/90">
              {assignment.projectName} • {assignment.language || 'English'} • Required duration:{' '}
              <strong>
                {durationMeta.isConfigured
                  ? formatConfiguredDurationLabel(minDurationSec)
                  : 'Not Configured'}
              </strong>
              {maxDurationSec > 0 ? ` (max ${formatRecordingDuration(maxDurationSec)})` : ''}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                storageStatus.configured
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                  : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
              }`}
            >
              {storageStatus.configured ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" /> Backblaze B2 Ready
                </>
              ) : (
                <>
                  <CloudOff className="h-3.5 w-3.5" /> B2 Upload Pending Setup
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Browser Compatibility Error */}
      {!capabilities.supported && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <div className="font-bold">Browser Video Recording Unavailable</div>
            <p className="mt-1 leading-relaxed">{capabilities.reason}</p>
          </div>
        </div>
      )}

      {/* Honest Cloudflare Worker + Backblaze B2 Storage Readiness Notice */}
      {storageStatus.checked && !storageStatus.configured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="space-y-1">
            <div className="font-bold">
              Recording Engine Ready • Cloudflare Worker &amp; Backblaze B2 Pending Configuration
            </div>
            <p className="leading-relaxed text-amber-800">
              You can test camera permissions, record, pause/resume, preview playback, validate requirements, and download a local backup now. Permanent private upload to Backblaze B2 will activate once <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">workers/futurezar-api</code> is deployed and <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">VITE_VIDEO_API_BASE_URL</code> is configured.
            </p>
          </div>
        </div>
      )}

      {/* Browser Refresh / Interrupted Multipart Upload Recovery Banner */}
      {interruptedMultipart && !recordedClip && !alreadySubmitted && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-amber-950 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <div className="font-bold">Previous Multipart Upload Interrupted (Browser Refresh Detected)</div>
              <p className="mt-0.5 leading-relaxed text-amber-900">
                An unfinished upload ({interruptedMultipart.completedParts?.length || 0} of {interruptedMultipart.totalParts || 0} parts) was interrupted before completion. Because browser memory clears local video clips on page refresh, clean up the abandoned upload session and record again.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={abortingMultipart}
            onClick={() => handleAbortMultipartSession(interruptedMultipart.uploadSessionId)}
          >
            {abortingMultipart ? 'Cleaning Up...' : 'Abort Abandoned Upload'}
          </Button>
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

      {/* Duplicate Submission / Approved / Rejected / Pending QC Lockout State */}
      {alreadySubmitted ? (
        <Card className="border-emerald-200 bg-emerald-50/40 p-6 space-y-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#16324F]">
                    Submission Completed
                  </h2>
                  <Badge variant={submissionQcMeta.variant}>{submissionQcMeta.label}</Badge>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#475569]">
                  This task assignment is currently marked <strong>{assignment.status}</strong> ({submissionQcMeta.label}). Duplicate video submissions are locked automatically unless QC requests a revision.
                </p>
                {existingSubmission?.qcReason && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                    <strong>QC Reviewer Feedback:</strong> {existingSubmission.qcReason}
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
        /* Main Responsive Studio Grid: Recorder (7 cols) + Instructions & Specs (5 cols) */
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* LEFT: Camera Preview / Recorded Video Player & Controls */}
          <div className="space-y-4 lg:col-span-7">
            <Card className="overflow-hidden p-0">
              {/* Stage Viewport */}
              <div
                className={`relative w-full overflow-hidden rounded-2xl bg-[#0F2338] ${
                  permissionState === 'granted' || recordingState === 'recorded'
                    ? 'aspect-video'
                    : 'min-h-[270px] sm:aspect-video sm:flex sm:items-center sm:justify-center'
                }`}
              >
                {recordingState === 'recorded' && recordedClip ? (
                  <video
                    key={recordedClip.url}
                    src={recordedClip.url}
                    controls
                    playsInline
                    className="h-full w-full bg-black object-contain"
                  />
                ) : (
                  <>
                    <video
                      ref={liveVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className={`h-full w-full object-cover ${
                        permissionState === 'granted' ? 'block' : 'hidden'
                      }`}
                    />

                    {/* Overlay Badges when Camera Active */}
                    {permissionState === 'granted' && (
                      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {recordingState === 'recording' ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600/95 px-3 py-1 text-xs font-bold text-white shadow">
                              <span className="h-2 w-2 animate-pulse rounded-full bg-white" /> REC
                            </span>
                          ) : recordingState === 'paused' ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/95 px-3 py-1 text-xs font-bold text-white shadow">
                              <Pause className="h-3 w-3" /> PAUSED
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/75 px-3 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                              <Camera className="h-3.5 w-3.5 text-[#159BD7]" /> LIVE PREVIEW
                            </span>
                          )}

                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                            {streamMeta.hasAudio ? (
                              <>
                                <Mic className="h-3 w-3 text-emerald-400" /> Mic Ready
                              </>
                            ) : (
                              <>
                                <MicOff className="h-3 w-3 text-amber-300" /> No Mic
                              </>
                            )}
                          </span>
                        </div>

                        <div className="rounded-full bg-slate-900/80 px-3 py-1 font-mono text-sm font-bold text-white backdrop-blur-sm">
                          {formatRecordingDuration(elapsedSec)}{' '}
                          <span className="text-xs font-normal text-slate-300">
                            / {formatRecordingDuration(minDurationSec)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Initial / Permission Denied / Error Placeholder */}
                    {permissionState !== 'granted' && (
                      <div className="flex min-h-[270px] w-full flex-col items-center justify-center px-5 py-7 text-center text-white sm:h-full sm:min-h-0">
                        {permissionState === 'requesting' ? (
                          <>
                            <Loader2 className="h-10 w-10 animate-spin text-[#159BD7]" />
                            <h2 className="mt-3 font-display text-base font-bold">
                              Requesting Camera &amp; Microphone Access...
                            </h2>
                            <p className="mt-1 max-w-sm text-xs text-slate-300">
                              Click <strong>Allow</strong> in your browser permission prompt to start the live preview.
                            </p>
                          </>
                        ) : mediaError ? (
                          <>
                            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-300">
                              <AlertTriangle className="h-6 w-6" />
                            </div>
                            <h2 className="mt-3 font-display text-base font-bold">{mediaError.title}</h2>
                            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                              {mediaError.message}
                            </p>
                            <div className="mt-4">
                              <Button
                                size="sm"
                                variant="cta"
                                onClick={() => startCameraPreview({ nextFacingMode: facingMode })}
                                disabled={!capabilities.supported}
                              >
                                <RefreshCw className="h-4 w-4" /> Retry Camera &amp; Mic
                              </Button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#159BD7]/20 text-[#38BDF8]">
                              <Video className="h-7 w-7" />
                            </div>
                            <h2 className="mt-3 font-display text-base font-bold sm:text-lg">
                              Ready to Record Your Task
                            </h2>
                            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-300">
                              Enable your camera{audioRequired ? ' and microphone' : ''} to preview framing, lighting, and audio before recording begins.
                            </p>
                            <div className="mt-5">
                              <Button
                                size="md"
                                variant="cta"
                                onClick={() => startCameraPreview({ nextFacingMode: facingMode })}
                                disabled={!capabilities.supported}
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

              {/* Recording Timer Progress Bar */}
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
                    Required: <strong>{formatRecordingDuration(minDurationSec)}</strong> • Remaining:{' '}
                    <strong className={minDurationReached ? 'text-emerald-700' : 'text-[#FF8A35]'}>
                      {formatRecordingDuration(remainingSec)}
                    </strong>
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
                {pauseError && (
                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                    {pauseError}
                  </div>
                )}
                {recordingState === 'inspecting' && (
                  <div className="mt-2 flex items-center gap-2 text-[11px] font-semibold text-[#159BD7]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Inspecting recorded video metadata duration...</span>
                  </div>
                )}
              </div>

              {/* Control Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#E5EAF0] bg-white p-4">
                {recordingState === 'idle' && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      {permissionState === 'granted' ? (
                        <>
                          <Button variant="cta" size="sm" onClick={handleStartRecording}>
                            <Circle className="h-3.5 w-3.5 fill-current" /> Start Recording
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={handleSwitchCamera}
                            title="Switch between front and rear camera"
                          >
                            <SwitchCamera className="h-4 w-4" />
                            <span>
                              Switch Camera ({facingMode === 'user' ? 'Front' : 'Rear'})
                            </span>
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => startCameraPreview({ nextFacingMode: facingMode })}
                          disabled={!capabilities.supported || permissionState === 'requesting'}
                        >
                          <Camera className="h-4 w-4" />
                          {permissionState === 'requesting' ? 'Requesting...' : 'Enable Camera'}
                        </Button>
                      )}
                    </div>
                    {permissionState === 'granted' && streamMeta.width > 0 && (
                      <span className="text-[11px] font-medium text-[#64748B]">
                        {streamMeta.width}×{streamMeta.height}
                      </span>
                    )}
                  </>
                )}

                {(recordingState === 'recording' || recordingState === 'paused') && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      {recordingState === 'recording' ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!pauseResumeSupported}
                          onClick={handlePauseRecording}
                          title={
                            pauseResumeSupported
                              ? 'Pause recording (paused time does not count toward duration)'
                              : 'Pause is not supported by this browser codec'
                          }
                        >
                          <Pause className="h-4 w-4" /> Pause
                        </Button>
                      ) : (
                        <Button variant="primary" size="sm" onClick={handleResumeRecording}>
                          <Play className="h-4 w-4" /> Resume
                        </Button>
                      )}
                      <Button
                        size="sm"
                        className="bg-rose-600 text-white hover:bg-rose-700"
                        onClick={handleStopRecording}
                      >
                        <Square className="h-3.5 w-3.5 fill-current" /> Stop Recording
                      </Button>
                    </div>
                    <span className="text-[11px] font-semibold text-[#64748B]">
                      {minDurationReached
                        ? 'Minimum duration met — stop whenever ready'
                        : `Record at least ${formatRecordingDuration(minDurationSec - elapsedSec)} more`}
                    </span>
                  </>
                )}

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
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[#475569]">
                        Attempt #{attemptMeta.attemptNumber || 1} ({attemptMeta.retakeCount || 0} retake{attemptMeta.retakeCount === 1 ? '' : 's'})
                      </span>
                    </div>
                  </div>
                  <Badge variant={uploadStageBadge.variant}>
                    {uploadStageBadge.label}
                  </Badge>
                </div>

                {/* Validation Checklist */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {validation.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs ${
                        chk.passed
                          ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                          : 'border-rose-200 bg-rose-50/80 text-rose-900'
                      }`}
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      )}
                      <div className="min-w-0">
                        <div className="font-bold">{chk.label}</div>
                        <div className="text-[11px] opacity-90">{chk.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Advisory Warnings */}
                {validation.warnings.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
                    {validation.warnings.map((w, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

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
                    disabled={!validation.valid || submitting}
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
                      • <strong>Technical Upload Capacity:</strong> {formatFileSize(DEFAULT_MAX_VIDEO_FILE_SIZE_BYTES)} (Multipart Upload)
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
