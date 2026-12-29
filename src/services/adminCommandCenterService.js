/**
 * FutureZar — Stage 7 Unified Admin Command Center Frontend Service
 * Calls Cloudflare Worker `/api/admin/command-center/*` with Firebase Auth ID token.
 */

import { auth } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

function getWorkerBaseUrl() {
  const base = resolveVideoApiBaseUrl();
  if (!base) {
    throw new Error('Cloudflare Worker API URL is not configured (VITE_VIDEO_API_BASE_URL).');
  }
  return base.replace(/\/+$/, '');
}

async function workerGet(path) {
  const user = auth?.currentUser;
  if (!user) throw new Error('Authentication required.');
  const token = await user.getIdToken();
  const res = await fetch(`${getWorkerBaseUrl()}${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = { ok: false, message: `Unexpected server response (${res.status}).` };
  }
  if (!res.ok || data.ok === false) {
    const err = new Error(data.message || `Request failed (${res.status}).`);
    err.status = res.status;
    err.code = data.status || 'REQUEST_FAILED';
    throw err;
  }
  return data;
}

export async function fetchCommandCenterPermissions() {
  return workerGet('/api/admin/command-center/permissions');
}

export async function fetchCommandCenterOverview({ range = 'all' } = {}) {
  const qs = new URLSearchParams({ range });
  return workerGet(`/api/admin/command-center/overview?${qs.toString()}`);
}

export async function fetchCommandCenterCandidates({
  view = 'ALL',
  assignmentFilter = 'ALL',
  search = '',
  page = 1,
  pageSize = 25,
} = {}) {
  const qs = new URLSearchParams({
    view,
    assignmentFilter,
    search,
    page: String(page),
    pageSize: String(pageSize),
  });
  return workerGet(`/api/admin/command-center/candidates?${qs.toString()}`);
}

export async function searchCommandCenter({ q = '' } = {}) {
  const qs = new URLSearchParams({ q });
  return workerGet(`/api/admin/command-center/search?${qs.toString()}`);
}

export async function fetchUnifiedAuditLogs({
  module = 'ALL',
  actor = '',
  action = '',
  search = '',
  from = '',
  to = '',
  page = 1,
  pageSize = 25,
} = {}) {
  const qs = new URLSearchParams({
    module,
    actor,
    action,
    search,
    from,
    to,
    page: String(page),
    pageSize: String(pageSize),
  });
  return workerGet(`/api/admin/command-center/audit-logs?${qs.toString()}`);
}
