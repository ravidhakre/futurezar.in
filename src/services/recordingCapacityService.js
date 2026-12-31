/**
 * FutureZar — Shared Project & Task Recording Capacity Frontend Service
 *
 * Authoritative path: Cloudflare Worker `/api/recording-capacity/*` & `/api/admin/recording-capacity/*`.
 * Fallback path: Read-only Firestore computation when Worker is unavailable in local dev
 * (reservations & authoritative capacity consumption ALWAYS happen server-side when Worker is configured).
 */

import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';
import {
  CAPACITY_MESSAGES,
  CAPACITY_STATUSES,
  DEFAULT_MIN_CLIP_DURATION_SEC,
  RESERVATION_STATUSES,
  buildAdminProjectCapacityReport,
  computeSharedCapacitySnapshot,
  formatCapacityDuration,
  resolveProjectCapacityConfig,
  resolveTaskCapacityConfig,
} from '../../workers/futurezar-api/src/recordingCapacityEngine';

export {
  CAPACITY_MESSAGES,
  CAPACITY_STATUSES,
  DEFAULT_MIN_CLIP_DURATION_SEC,
  RESERVATION_STATUSES,
  buildAdminProjectCapacityReport,
  computeSharedCapacitySnapshot,
  formatCapacityDuration,
  resolveProjectCapacityConfig,
  resolveTaskCapacityConfig,
};

async function callCapacityApi(path, { method = 'GET', body = null, keepalive = false } = {}) {
  const baseUrl = resolveVideoApiBaseUrl();
  if (!baseUrl) return { fallback: true };
  const actor = auth?.currentUser;
  if (!actor || typeof actor.getIdToken !== 'function') {
    throw new Error('Verified authentication is required for recording capacity operations.');
  }
  const idToken = await actor.getIdToken();

  try {
    const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
      ...(keepalive ? { keepalive: true } : {}),
    });

    if (resp.status === 404) {
      return { fallback: true };
    }
    const text = await resp.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      return { fallback: true };
    }
    if (!resp.ok || !data?.ok) {
      const err = new Error(data?.message || `Recording capacity API failed (HTTP ${resp.status}).`);
      err.code = data?.status || 'CAPACITY_API_ERROR';
      err.title = data?.title || '';
      err.httpStatus = resp.status;
      err.remainingCapacitySec = data?.remainingCapacitySec;
      err.capacity = data?.capacity || null;
      throw err;
    }
    return { fallback: false, data };
  } catch (err) {
    if (err?.httpStatus && err.httpStatus !== 404) throw err;
    if (err?.code && err.code !== 'CAPACITY_API_ERROR') throw err;
    return { fallback: true };
  }
}

export function generateBrowserSessionKey(assignmentId = '') {
  const rand = Math.random().toString(36).slice(2, 10);
  return `rec_${String(assignmentId || 'task').slice(0, 24)}_${Date.now().toString(36)}_${rand}`;
}

export async function fetchAssignmentSharedCapacity(assignmentId, fallbackAssignment = null) {
  if (!assignmentId) return null;
  const api = await callCapacityApi(`/api/recording-capacity/assignment/${encodeURIComponent(assignmentId)}`);
  if (!api.fallback) return api.data?.capacity || null;

  // Read-only Firestore fallback if Worker route is not deployed yet
  if (!db) {
    if (!fallbackAssignment) return null;
    return computeSharedCapacitySnapshot({
      project: {
        id: fallbackAssignment.projectId,
        name: fallbackAssignment.projectName,
        status: fallbackAssignment.projectStatus || 'ACTIVE',
        recordingRequirements: fallbackAssignment.recordingRequirements || {},
      },
      task: {
        id: fallbackAssignment.taskId,
        projectId: fallbackAssignment.projectId,
        title: fallbackAssignment.taskTitle,
        requiredDurationSeconds: fallbackAssignment.requiredDurationSeconds,
        requiredDurationMinutes: fallbackAssignment.requiredDurationMinutes,
        recordingRequirements: fallbackAssignment.recordingRequirements || {},
      },
      submissions: [],
      reservations: [],
      candidateUid: fallbackAssignment.candidateUid || '',
    });
  }

  let assignment = fallbackAssignment;
  if (!assignment) {
    const snap = await getDoc(doc(db, 'dataset_task_assignments', assignmentId)).catch(() => null);
    if (snap?.exists()) assignment = { id: snap.id, ...snap.data() };
  }
  if (!assignment) return null;

  const uid = auth?.currentUser?.uid || assignment.candidateUid || '';
  const subSnap = uid
    ? await getDocs(
        query(
          collection(db, 'dataset_video_submissions'),
          where('candidateUid', '==', uid),
          limit(150)
        )
      ).catch(() => ({ docs: [] }))
    : { docs: [] };
  const mySubs = subSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return computeSharedCapacitySnapshot({
    project: {
      id: assignment.projectId,
      name: assignment.projectName,
      status: assignment.projectStatus || 'ACTIVE',
      capacityStatus: assignment.projectCapacityStatus || 'ACTIVE',
      recordingRequirements: assignment.recordingRequirements || {},
    },
    task: {
      id: assignment.taskId,
      projectId: assignment.projectId,
      title: assignment.taskTitle,
      capacityStatus: assignment.taskCapacityStatus || 'ACTIVE',
      requiredDurationSeconds: assignment.requiredDurationSeconds,
      requiredDurationMinutes: assignment.requiredDurationMinutes,
      recordingRequirements: assignment.recordingRequirements || {},
    },
    submissions: mySubs,
    reservations: [],
    candidateUid: uid,
  });
}

export async function reserveRecordingCapacity({
  assignmentId,
  sessionKey,
  requestedDurationSec = 0,
}) {
  const api = await callCapacityApi('/api/recording-capacity/reserve', {
    method: 'POST',
    body: {
      assignmentId,
      sessionKey,
      ...(requestedDurationSec > 0 ? { requestedDurationSec } : {}),
    },
  });
  if (!api.fallback) {
    return {
      ok: true,
      serverReserved: true,
      reservation: api.data.reservation,
      capacity: api.data.capacity,
    };
  }
  // If Worker route isn't deployed yet, return fallback indicator honestly
  return {
    ok: true,
    serverReserved: false,
    reservation: null,
    capacity: null,
  };
}

export async function updateCapacityReservationState(
  reservationId,
  action,
  { keepalive = false } = {}
) {
  if (!reservationId) return { ok: true };
  try {
    const api = await callCapacityApi(
      `/api/recording-capacity/reservations/${encodeURIComponent(reservationId)}/state`,
      {
        method: 'POST',
        body: { action },
        keepalive,
      }
    );
    if (!api.fallback) return api.data;
  } catch {
    // Release/heartbeat failures are non-fatal; server TTL auto-expires abandoned reservations
  }
  return { ok: true };
}

export async function fetchAdminSharedCapacityOverview() {
  const api = await callCapacityApi('/api/admin/recording-capacity/overview');
  if (!api.fallback) return api.data?.projects || [];

  if (!db) return [];
  const fetchCol = async (name, max = 500) => {
    try {
      const snap = await getDocs(query(collection(db, name), limit(max)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {
      return [];
    }
  };
  const [projects, tasks, submissions, reservations] = await Promise.all([
    fetchCol('dataset_projects', 200),
    fetchCol('dataset_tasks', 500),
    fetchCol('dataset_video_submissions', 1500),
    fetchCol('recording_capacity_reservations', 1000),
  ]);
  return projects.map((project) =>
    buildAdminProjectCapacityReport({ project, tasks, submissions, reservations })
  );
}

export async function fetchAdminProjectSharedCapacity(projectId) {
  if (!projectId) return null;
  const api = await callCapacityApi(
    `/api/admin/recording-capacity/project/${encodeURIComponent(projectId)}`
  );
  if (!api.fallback) return api.data?.report || null;

  const list = await fetchAdminSharedCapacityOverview();
  return list.find((r) => r.project?.projectId === projectId) || null;
}
