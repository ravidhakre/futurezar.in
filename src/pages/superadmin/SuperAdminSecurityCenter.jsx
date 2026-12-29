import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  LogOut,
  MailCheck,
  Monitor,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { mapAuthError } from '../../lib/firebaseAuth';
import {
  fetchAccountSecurityOverview,
  recordSecuritySignOut,
  registerCurrentSecuritySession,
  revokeAllOtherSecuritySessions,
  revokeSelectedSecuritySession,
} from '../../services/accountSecurityService';

const EVENT_TYPE_OPTIONS = [
  { value: 'ALL', label: 'All Events' },
  { value: 'SUCCESSFUL_LOGIN', label: 'Successful Login' },
  { value: 'LOGOUT', label: 'Logout' },
  { value: 'PASSWORD_CHANGE', label: 'Password Change' },
  { value: 'EMAIL_VERIFICATION', label: 'Email Verification' },
  { value: 'SESSION_REVOCATION', label: 'Session Revocation' },
];

const DATE_RANGE_OPTIONS = [
  { value: 'all', label: 'All Time' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '90d', label: 'Last 90 Days' },
];

function fmtDateTime(iso) {
  if (!iso) return 'Not available';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('en-IN');
}

function formatProviderName(ids = []) {
  if (!Array.isArray(ids) || ids.length === 0) return 'Email & Password';
  return ids
    .map((p) => {
      if (p === 'password') return 'Email & Password';
      if (p === 'google.com') return 'Google Sign-In';
      return p;
    })
    .join(', ');
}

function eventLabel(type = '') {
  const map = {
    SUCCESSFUL_LOGIN: 'Successful Login',
    LOGOUT: 'Logout',
    PASSWORD_CHANGE: 'Password Change',
    EMAIL_VERIFICATION: 'Email Verification',
    SESSION_REVOCATION: 'Session Revocation',
  };
  return map[type] || String(type || 'Security Event').replace(/_/g, ' ');
}

function eventBadgeVariant(type = '') {
  if (type === 'SUCCESSFUL_LOGIN' || type === 'EMAIL_VERIFICATION') return 'success';
  if (type === 'SESSION_REVOCATION') return 'warning';
  if (type === 'PASSWORD_CHANGE') return 'sky';
  return 'neutral';
}

function DeviceIcon({ deviceType }) {
  if (deviceType === 'Mobile') return <Smartphone className="h-4 w-4 text-[#159BD7]" />;
  if (deviceType === 'Tablet') return <Tablet className="h-4 w-4 text-[#159BD7]" />;
  return <Laptop className="h-4 w-4 text-[#159BD7]" />;
}

export default function SuperAdminSecurityCenter({
  profile,
  onSelectTab,
  onRefreshToken,
  refreshingToken = false,
  onSignOutComplete,
  onNotify,
}) {
  const [loading, setLoading] = useState(true);
  const [backendConfigured, setBackendConfigured] = useState(false);
  const [serverData, setServerData] = useState(null);
  const [feedback, setFeedback] = useState(null);

  // History filters & pagination
  const [eventType, setEventType] = useState('ALL');
  const [dateRange, setDateRange] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Detail & Confirmation Modals
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [confirmModal, setConfirmModal] = useState(null);
  // confirmModal: { kind: 'sign_out_current' | 'revoke_one' | 'revoke_others', session?: object }
  const [reauthPassword, setReauthPassword] = useState('');
  const [showReauthPw, setShowReauthPw] = useState(false);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadSecurityCenter = useCallback(
    async ({ heartbeat = false } = {}) => {
      setLoading(true);
      try {
        if (heartbeat) {
          await registerCurrentSecuritySession().catch(() => null);
        }
        const res = await fetchAccountSecurityOverview({
          eventType,
          range: dateRange,
          q: search,
          page,
          pageSize: 8,
        });
        if (res?.ok && res.backendConfigured) {
          setBackendConfigured(true);
          setServerData(res);
        } else {
          setBackendConfigured(false);
          setServerData(null);
        }
      } finally {
        setLoading(false);
      }
    },
    [eventType, dateRange, search, page]
  );

  // Initial mount registers current browser session + loads overview
  useEffect(() => {
    loadSecurityCenter({ heartbeat: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload paginated/filtered history when filters change
  useEffect(() => {
    if (!backendConfigured) return;
    const t = setTimeout(() => {
      loadSecurityCenter({ heartbeat: false });
    }, 180);
    return () => clearTimeout(t);
  }, [eventType, dateRange, search, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const overview = serverData?.overview || null;
  const sessions = serverData?.sessions || [];
  const activeSessions = sessions.filter((s) => s.status === 'ACTIVE');
  const otherActiveSessions = activeSessions.filter((s) => !s.isCurrent);
  const historyItems = serverData?.history?.items || [];
  const pagination = serverData?.history?.pagination || { page: 1, totalPages: 1, total: 0 };
  const alerts = serverData?.alerts || [];

  const openConfirm = (kind, session = null) => {
    setConfirmModal({ kind, session });
    setReauthPassword('');
    setShowReauthPw(false);
    setModalError('');
  };

  const handleConfirmAction = async (e) => {
    e.preventDefault();
    if (!confirmModal) return;
    setModalBusy(true);
    setModalError('');
    try {
      if (confirmModal.kind === 'sign_out_current') {
        await recordSecuritySignOut();
        setConfirmModal(null);
        await onSignOutComplete?.();
        return;
      }

      if (!reauthPassword.trim()) {
        setModalError('Current password verification is required for this security action.');
        setModalBusy(false);
        return;
      }

      if (confirmModal.kind === 'revoke_one' && confirmModal.session) {
        const res = await revokeSelectedSecuritySession({
          sessionId: confirmModal.session.id,
          currentPassword: reauthPassword,
        });
        setConfirmModal(null);
        setFeedback({ type: 'success', text: res.message || 'Selected session revoked.' });
        onNotify?.('Selected session revoked.');
        await loadSecurityCenter({ heartbeat: false });
        return;
      }

      if (confirmModal.kind === 'revoke_others') {
        const res = await revokeAllOtherSecuritySessions({
          currentPassword: reauthPassword,
          revokeFirebaseTokens: true,
        });
        setConfirmModal(null);
        setFeedback({
          type: res.refreshTokensRevoked ? 'success' : 'warning',
          text: res.message,
        });
        onNotify?.(res.message);
        await loadSecurityCenter({ heartbeat: false });
      }
    } catch (err) {
      setModalError(mapAuthError(err));
    } finally {
      setModalBusy(false);
    }
  };

  const effectiveLastLogin = overview?.lastLoginAtIso || profile?.lastSignInTime || null;
  const effectiveCreated = overview?.createdAtIso || profile?.creationTime || null;
  const effectiveEmail = overview?.email || profile?.email || '';
  const effectiveVerified =
    overview?.emailVerified !== undefined ? overview.emailVerified : Boolean(profile?.emailVerified);
  const effectiveProviders = overview?.providerIds?.length
    ? overview.providerIds
    : profile?.providerIds || ['password'];
  const effectiveStatus = overview?.accountStatus || profile?.accountStatus || 'ACTIVE';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-extrabold text-[#16324F] sm:text-2xl">
            Security &amp; Login Activity Center
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Authoritative account security overview, active session controls, and verified sign-in activity.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success">Session Active</Badge>
          <Button
            size="sm"
            variant="outline"
            disabled={loading || refreshingToken}
            onClick={async () => {
              await onRefreshToken?.();
              await loadSecurityCenter({ heartbeat: true });
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshingToken ? 'animate-spin' : ''}`} />
            Refresh Security State
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : feedback.type === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="flex-1">{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-[11px] underline">
            Dismiss
          </button>
        </div>
      )}

      {/* =================================================================== */}
      {/* 1. SECURITY OVERVIEW DASHBOARD                                      */}
      {/* =================================================================== */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#E5EAF0] pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4.5 w-4.5 text-[#159BD7]" />
            <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">
              1. Security Overview
            </h2>
          </div>
          <span className="text-[11px] font-semibold text-[#64748B]">{profile?.roleLabel || 'ROOT SUPER ADMIN'}</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Account Status</div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-extrabold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> {effectiveStatus}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">Root Safeguard Active</div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Current Session</div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-extrabold text-[#16324F]">
              <Monitor className="h-4 w-4 text-[#159BD7]" /> Active
            </div>
            <div className="mt-0.5 truncate text-[11px] text-[#64748B]">
              {overview?.currentDevice || 'Verified Current Browser'}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Last Successful Login</div>
            <div className="mt-1 text-xs font-bold text-[#16324F]">{fmtDateTime(effectiveLastLogin)}</div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">Authoritative Firebase Auth</div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Email Verification</div>
            <div className={`mt-1 flex items-center gap-1.5 text-sm font-extrabold ${effectiveVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
              <MailCheck className="h-4 w-4" /> {effectiveVerified ? 'Verified' : 'Pending'}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-[#64748B]" title={effectiveEmail}>
              {effectiveEmail}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Auth Provider</div>
            <div className="mt-1 text-xs font-bold text-[#16324F]">{formatProviderName(effectiveProviders)}</div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Account Created</div>
            <div className="mt-1 text-xs font-bold text-[#16324F]">{fmtDateTime(effectiveCreated)}</div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Active Tracked Sessions</div>
            <div className="mt-1 text-sm font-extrabold text-[#16324F]">
              {backendConfigured ? String(activeSessions.length) : 'Current Only'}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B]">
              {backendConfigured ? 'Server-verified registry' : 'Multi-device tracking pending deploy'}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Token Valid Since</div>
            <div className="mt-1 text-xs font-bold text-[#16324F]">
              {overview?.tokensValidAfterIso ? fmtDateTime(overview.tokensValidAfterIso) : 'Standard Session'}
            </div>
          </div>
        </div>
      </Card>

      {/* =================================================================== */}
      {/* 2. ACTIVE SESSIONS & DEVICES                                        */}
      {/* =================================================================== */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3">
          <div className="flex items-center gap-2">
            <Laptop className="h-4.5 w-4.5 text-[#159BD7]" />
            <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">
              2. Active Sessions &amp; Devices
            </h2>
            {!backendConfigured && <Badge variant="warning">Multi-Device Registry Not Configured</Badge>}
          </div>
          <div className="flex flex-wrap gap-2">
            {backendConfigured && (
              <Button
                size="sm"
                variant="outline"
                disabled={otherActiveSessions.length === 0 && !serverData?.capabilities?.refreshTokenRevocationSupported}
                onClick={() => openConfirm('revoke_others')}
              >
                <ShieldAlert className="h-3.5 w-3.5 text-[#FF8A35]" />
                Sign Out Other Devices ({otherActiveSessions.length})
              </Button>
            )}
            <Button size="sm" variant="cta" onClick={() => openConfirm('sign_out_current')}>
              <LogOut className="h-3.5 w-3.5" /> Sign Out This Device
            </Button>
          </div>
        </div>

        {loading && !serverData ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" /> Loading verified session registry...
          </div>
        ) : !backendConfigured ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-[#159BD7] shadow-xs">
                  <Monitor className="h-4.5 w-4.5" />
                </span>
                <div>
                  <div className="flex items-center gap-2 font-bold text-[#16324F]">
                    <span>Current Browser Session</span>
                    <Badge variant="success">Current Session</Badge>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#64748B]">
                    Last Sign-In: {fmtDateTime(effectiveLastLogin)} • Authenticated via Firebase Auth
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
              <strong>Multi-Device Session Tracking: Not Configured Yet.</strong> Server-side session tracking and remote refresh-token revocation will activate automatically once the updated backend API is deployed. No simulated devices are displayed.
            </div>
          </div>
        ) : sessions.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#64748B]">No verified sessions recorded yet.</p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {sessions.map((s) => (
              <div
                key={s.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                  s.isCurrent
                    ? 'border-[#159BD7]/35 bg-[#F4FAFF]'
                    : s.status === 'ACTIVE'
                      ? 'border-[#E5EAF0] bg-white'
                      : 'border-slate-200 bg-slate-50/75 opacity-80'
                }`}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white">
                    <DeviceIcon deviceType={s.deviceType} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-[#16324F]">
                      <span>{s.browser || 'Browser Session'}</span>
                      {s.os && <span className="font-medium text-[#64748B]">• {s.os}</span>}
                      {s.isCurrent && <Badge variant="sky">Current Session</Badge>}
                      <Badge
                        variant={
                          s.status === 'ACTIVE'
                            ? 'success'
                            : s.status === 'REVOKED'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {s.status}
                      </Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-[#64748B]">
                      <span>Login: {fmtDateTime(s.loginAtIso)}</span>
                      <span>Last Activity: {fmtDateTime(s.lastActivityAtIso)}</span>
                      {s.location && (
                        <span className="inline-flex items-center gap-1">
                          <Globe className="h-3 w-3 text-[#159BD7]" /> {s.location}
                        </span>
                      )}
                      {s.ipAddress && <span className="font-mono">IP: {s.ipAddress}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {s.isCurrent ? (
                    <Button size="sm" variant="outline" onClick={() => openConfirm('sign_out_current')}>
                      <LogOut className="h-3.5 w-3.5" /> Sign Out
                    </Button>
                  ) : s.status === 'ACTIVE' ? (
                    <Button size="sm" variant="outline" onClick={() => openConfirm('revoke_one', s)}>
                      Revoke Session
                    </Button>
                  ) : (
                    <span className="text-[11px] text-[#64748B]">
                      {s.revokedAtIso ? `Revoked ${fmtDateTime(s.revokedAtIso)}` : 'Ended'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* =================================================================== */}
      {/* 3. VERIFIED LOGIN & SECURITY HISTORY                                */}
      {/* =================================================================== */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4.5 w-4.5 text-[#159BD7]" />
            <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">
              3. Login &amp; Security History
            </h2>
          </div>
          {backendConfigured && (
            <span className="text-[11px] font-semibold text-[#64748B]">
              {pagination.total} verified event(s)
            </span>
          )}
        </div>

        {/* Filters Bar */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <div className="relative sm:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={search}
              disabled={!backendConfigured}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search events, browser, OS, or summary..."
              className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-8 pr-3 text-xs text-[#16324F] focus:border-[#159BD7] focus:outline-none disabled:bg-slate-50"
            />
          </div>
          <select
            value={eventType}
            disabled={!backendConfigured}
            onChange={(e) => {
              setEventType(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by event type"
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none disabled:bg-slate-50"
          >
            {EVENT_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            value={dateRange}
            disabled={!backendConfigured}
            onChange={(e) => {
              setDateRange(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by date range"
            className="rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs font-medium text-[#16324F] focus:border-[#159BD7] focus:outline-none disabled:bg-slate-50"
          >
            {DATE_RANGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* History Table */}
        <div className="mt-4 overflow-x-auto">
          {!backendConfigured ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-[#64748B]">
              Server-side Login History is <strong>Not Configured</strong> on the currently deployed backend. Deploy the updated Worker to capture verified Login, Logout, Password Change, Email Verification, and Session Revocation events.
            </div>
          ) : historyItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-[#64748B]">
              No verified security events match the selected filters.
            </div>
          ) : (
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5EAF0] text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                  <th className="py-2.5 pr-3">Event</th>
                  <th className="py-2.5 pr-3">Summary</th>
                  <th className="py-2.5 pr-3">Device / Network</th>
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {historyItems.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <Badge variant={eventBadgeVariant(ev.eventType)}>{eventLabel(ev.eventType)}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-[#16324F] font-medium">{ev.summary || '—'}</td>
                    <td className="py-2.5 pr-3 text-[11px] text-[#64748B]">
                      {[ev.browser && ev.os ? `${ev.browser} (${ev.os})` : ev.browser || ev.os, ev.location, ev.ipAddress]
                        .filter(Boolean)
                        .join(' • ') || 'Not captured'}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-[11px] text-[#64748B]">
                      {fmtDateTime(ev.createdAtIso)}
                    </td>
                    <td className="py-2.5 text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelectedEvent(ev)}>
                        <Eye className="h-3.5 w-3.5 text-[#159BD7]" /> Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {backendConfigured && pagination.totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-[#E5EAF0] pt-3 text-xs text-[#64748B]">
            <span>
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}

        <div className="mt-3 text-[11px] text-[#64748B]">
          Note: Failed sign-in attempt telemetry is Spark-Limited and requires Google Cloud Identity Platform Audit Logs.
        </div>
      </Card>

      {/* =================================================================== */}
      {/* 4. SECURITY CONTROLS & ANOMALY ALERTS                               */}
      {/* =================================================================== */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center gap-2 border-b border-[#E5EAF0] pb-2.5">
            <Lock className="h-4.5 w-4.5 text-[#159BD7]" />
            <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">
              4. Security Controls
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Button size="sm" variant="outline" onClick={() => onSelectTab?.('account-security')}>
              <KeyRound className="h-3.5 w-3.5 text-[#159BD7]" /> Change Password
            </Button>
            <Button size="sm" variant="outline" onClick={() => openConfirm('sign_out_current')}>
              <LogOut className="h-3.5 w-3.5 text-[#FF8A35]" /> Sign Out Current Session
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!backendConfigured}
              onClick={() => openConfirm('revoke_others')}
            >
              <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
              {backendConfigured ? 'Revoke All Other Sessions' : 'Revoke Others (Not Configured)'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => onSelectTab?.('account-management')}>
              <Shield className="h-3.5 w-3.5 text-[#16324F]" /> Root Safeguards &amp; Export
            </Button>
          </div>
        </Card>

        <Card>
          <div className="mb-3 flex items-center gap-2 border-b border-[#E5EAF0] pb-2.5">
            <AlertTriangle className="h-4.5 w-4.5 text-[#FF8A35]" />
            <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">
              Verified Security Alerts
            </h2>
          </div>
          {alerts.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>No suspicious login anomalies detected across verified sessions.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  className={`rounded-xl border p-3 text-xs ${
                    a.severity === 'warning'
                      ? 'border-amber-200 bg-amber-50 text-amber-950'
                      : 'border-sky-200 bg-sky-50 text-sky-950'
                  }`}
                >
                  <div className="font-bold">{a.title}</div>
                  <p className="mt-0.5 text-[11px]">{a.detail}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* EVENT DETAILS MODAL */}
      <Modal
        isOpen={Boolean(selectedEvent)}
        onClose={() => setSelectedEvent(null)}
        title={selectedEvent ? eventLabel(selectedEvent.eventType) : 'Event Details'}
        subtitle={selectedEvent ? fmtDateTime(selectedEvent.createdAtIso) : ''}
      >
        {selectedEvent && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 sm:grid-cols-2">
              <div>
                <span className="text-[#64748B]">Event Type</span>
                <strong className="mt-0.5 block text-[#16324F]">{eventLabel(selectedEvent.eventType)}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Status</span>
                <strong className="mt-0.5 block text-emerald-700">{selectedEvent.status}</strong>
              </div>
              <div>
                <span className="text-[#64748B]">Browser / OS</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {selectedEvent.browser || selectedEvent.os
                    ? `${selectedEvent.browser || 'Unknown'} / ${selectedEvent.os || 'Unknown'}`
                    : 'Not captured'}
                </strong>
              </div>
              <div>
                <span className="text-[#64748B]">IP / Location (Server-Captured)</span>
                <strong className="mt-0.5 block text-[#16324F]">
                  {[selectedEvent.ipAddress, selectedEvent.location].filter(Boolean).join(' • ') || 'Not captured'}
                </strong>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Summary</div>
              <p className="mt-1 text-[#16324F]">{selectedEvent.summary || '—'}</p>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => setSelectedEvent(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* SENSITIVE ACTION CONFIRMATION & REAUTHENTICATION MODAL */}
      <Modal
        isOpen={Boolean(confirmModal)}
        onClose={() => !modalBusy && setConfirmModal(null)}
        title={
          confirmModal?.kind === 'sign_out_current'
            ? 'Sign Out This Device'
            : confirmModal?.kind === 'revoke_one'
              ? 'Revoke Selected Session'
              : 'Sign Out & Revoke All Other Sessions'
        }
      >
        {confirmModal && (
          <form onSubmit={handleConfirmAction} className="space-y-4 text-xs">
            <p className="leading-relaxed text-[#475569]">
              {confirmModal.kind === 'sign_out_current'
                ? 'You will be signed out of this browser immediately and a verified logout event will be recorded.'
                : confirmModal.kind === 'revoke_one'
                  ? `This will immediately revoke the session (${confirmModal.session?.browser || 'Browser'} on ${confirmModal.session?.os || 'Device'}) and reject any subsequent API requests using that session.`
                  : 'This will revoke all other active sessions on your account and request server-side Firebase refresh-token revocation. Password verification is required.'}
            </p>

            {confirmModal.kind !== 'sign_out_current' && (
              <div>
                <label className="mb-1.5 block font-semibold text-[#16324F]">
                  Confirm Current Password <span className="text-[#FF8A35]">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showReauthPw ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={reauthPassword}
                    onChange={(e) => setReauthPassword(e.target.value)}
                    placeholder="Re-enter your current password"
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 pr-10 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowReauthPw((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B]"
                    aria-label={showReauthPw ? 'Hide password' : 'Show password'}
                  >
                    {showReauthPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" size="sm" variant="outline" disabled={modalBusy} onClick={() => setConfirmModal(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="cta" disabled={modalBusy}>
                {modalBusy ? 'Processing...' : 'Confirm Action'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
