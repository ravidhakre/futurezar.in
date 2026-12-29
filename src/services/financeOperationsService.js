/**
 * FutureZar — Finance Operations, Tax & Reconciliation Frontend Service
 *
 * Connects to `/api/admin/finance-ops/*` on the Cloudflare Worker backend,
 * reusing existing finance collections and honestly reporting `backendConfigured: false`
 * if the new routes are not yet deployed.
 */

import { auth } from '../lib/firebase';
import { getOrCreateBrowserSessionId } from './accountSecurityService';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

function getBaseUrl() {
  return String(resolveVideoApiBaseUrl() || '')
    .trim()
    .replace(/\/+$/, '');
}

async function finOpsApi(path, { method = 'GET', body } = {}) {
  const baseUrl = getBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      backendConfigured: false,
      status: 'NOT_CONFIGURED',
      message: 'Finance Operations backend service is not configured in this environment.',
    };
  }
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error('Authorized Finance Executive or Super Admin session is required.');
  }
  const idToken = await currentUser.getIdToken();
  const sessionId = getOrCreateBrowserSessionId();

  const headers = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };
  if (sessionId) headers['X-Session-Id'] = sessionId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let resp;
  try {
    resp = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    return {
      ok: false,
      backendConfigured: false,
      status: 'BACKEND_UNREACHABLE',
      message: 'Finance Operations backend service is currently unreachable.',
    };
  }

  const data = await resp.json().catch(() => ({}));
  if (resp.status === 404 && String(data?.message || '').toLowerCase().includes('unsupported route')) {
    return {
      ok: false,
      backendConfigured: false,
      status: 'ROUTE_NOT_DEPLOYED',
      message: 'Finance Operations API endpoints are not yet deployed on this environment.',
    };
  }
  if (!resp.ok) {
    const err = new Error(data?.message || `Finance Operations request failed (${resp.status}).`);
    err.code = data?.status || `HTTP_${resp.status}`;
    throw err;
  }
  return { backendConfigured: true, ...data };
}

export const fetchFinanceOperationsOverview = () => finOpsApi('/api/admin/finance-ops/overview');

export const recordFinanceAdjustment = (payload) =>
  finOpsApi('/api/admin/finance-ops/adjustments', { method: 'POST', body: payload });

export function exportFinanceRowsToCsv(filename, columns = [], rows = []) {
  if (typeof window === 'undefined') return;
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map((c) => esc(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => esc(r[c.key])).join(',')).join('\n');
  const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
