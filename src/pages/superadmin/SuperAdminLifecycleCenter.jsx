import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileJson,
  History,
  Info,
  Lock,
  MailCheck,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import { mapAuthError } from '../../lib/firebaseAuth';
import {
  cancelLifecycleRequest,
  decideLifecycleRequest,
  fetchAccountLifecycleOverview,
  generatePersonalDataExport,
  requestAccountDeactivation,
  requestPermanentAccountDeletion,
  requestRootOwnershipTransfer,
} from '../../services/accountLifecycleService';

const REQUEST_TYPE_LABELS = {
  OWNERSHIP_TRANSFER: 'Ownership Transfer',
  ACCOUNT_DEACTIVATION: 'Account Deactivation',
  PERMANENT_DELETION: 'Permanent Deletion',
};

const APPROVAL_BADGE_MAP = {
  PENDING_APPROVAL: { label: 'Pending', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  APPROVED: { label: 'Approved', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  REJECTED: { label: 'Rejected', cls: 'bg-rose-100 text-rose-700 border-rose-200' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

const EXECUTION_BADGE_MAP = {
  AWAITING_APPROVAL: { label: 'Awaiting Approval', cls: 'bg-sky-50 text-sky-800 border-sky-200' },
  PENDING_GOVERNANCE_EXECUTION: {
    label: 'Approved — Pending Controlled Execution',
    cls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  COMPLETED: { label: 'Completed', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  CANCELLED: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  BLOCKED: { label: 'Blocked', cls: 'bg-rose-100 text-rose-700 border-rose-200' },
};

function formatDate(iso) {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Unavailable' : d.toLocaleDateString();
}

function formatDateTime(iso) {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Unavailable' : d.toLocaleString();
}

function StatusPill({ map, value }) {
  const meta = map[value] || { label: value || 'Unknown', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

function ModalShell({ title, subtitle, tone = 'neutral', onClose, children }) {
  const headerTone =
    tone === 'danger'
      ? 'border-rose-200 bg-rose-50/70'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50/70'
        : 'border-[#E5EAF0] bg-[#F8FAFC]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2439]/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#E5EAF0] bg-white shadow-2xl">
        <div className={`flex items-start justify-between gap-3 border-b px-5 py-4 ${headerTone}`}>
          <div>
            <h3 className="font-display text-lg font-extrabold text-[#16324F]">{title}</h3>
            {subtitle && <p className="mt-1 text-xs text-[#475569]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-white hover:text-[#16324F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function PasswordField({ id, label, value, onChange, show, onToggle, placeholder = 'Enter your current password' }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-bold text-[#16324F]">
        {label} <span className="text-[#FF8A35]">*</span>
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          required
          autoComplete="current-password"
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 pr-10 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={show ? 'Hide password' : 'Show password'}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export default function SuperAdminLifecycleCenter({ profile, onNotify }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backendConfigured, setBackendConfigured] = useState(true);
  const [backendMessage, setBackendMessage] = useState('');
  const [overview, setOverview] = useState(null);
  const [banner, setBanner] = useState(null);

  // Export state
  const [exporting, setExporting] = useState(false);
  const [lastLocalExportAt, setLastLocalExportAt] = useState(null);

  // Active modal state: null | 'transfer' | 'deactivate' | 'delete' | 'decide' | 'cancel'
  const [activeModal, setActiveModal] = useState(null);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [decisionType, setDecisionType] = useState('APPROVE');

  // Shared modal form fields
  const [targetEmail, setTargetEmail] = useState('');
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [typedConfirm, setTypedConfirm] = useState('');
  const [ackIrreversible, setAckIrreversible] = useState(false);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await fetchAccountLifecycleOverview();
      if (!res.backendConfigured) {
        setBackendConfigured(false);
        setBackendMessage(
          res.message || 'Lifecycle governance service is not yet configured on this environment.'
        );
        setOverview(null);
      } else {
        setBackendConfigured(true);
        setBackendMessage('');
        setOverview(res);
      }
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to load account lifecycle status.' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const resetModalForm = () => {
    setTargetEmail('');
    setReason('');
    setPassword('');
    setShowPassword(false);
    setTypedConfirm('');
    setAckIrreversible(false);
    setDecisionNotes('');
    setModalError('');
    setSubmitting(false);
  };

  const openModal = (type, req = null, decision = 'APPROVE') => {
    resetModalForm();
    setSelectedRequest(req);
    setDecisionType(decision);
    if (type === 'transfer' && overview?.ownership?.secondaryRoots?.length === 1) {
      setTargetEmail(overview.ownership.secondaryRoots[0].email);
    }
    setActiveModal(type);
  };

  const closeModal = () => {
    if (submitting) return;
    setActiveModal(null);
    setSelectedRequest(null);
    resetModalForm();
  };

  const handleExportPersonalData = async () => {
    setExporting(true);
    setBanner(null);
    try {
      const res = await generatePersonalDataExport();
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `futurezar-personal-profile-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setLastLocalExportAt(res.exportRecord?.generatedAtIso || new Date().toISOString());
      setBanner({
        type: 'success',
        text: res.backendRecorded
          ? 'Your personal profile JSON file has been downloaded and recorded in your export history.'
          : 'Your personal profile JSON file has been downloaded.',
      });
      onNotify?.('Personal profile data exported.');
      if (res.backendRecorded) {
        await loadOverview({ silent: true });
      }
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Unable to generate personal data export.' });
    } finally {
      setExporting(false);
    }
  };

  const handleSubmitTransfer = async (e) => {
    e.preventDefault();
    setModalError('');
    setSubmitting(true);
    try {
      const res = await requestRootOwnershipTransfer({
        currentPassword: password,
        targetEmail,
        reason,
        typedConfirmation: typedConfirm,
      });
      closeModal();
      setBanner({ type: 'success', text: res.message || 'Ownership transfer request submitted.' });
      onNotify?.('Ownership transfer request submitted.');
      await loadOverview({ silent: true });
    } catch (err) {
      setModalError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDeactivation = async (e) => {
    e.preventDefault();
    setModalError('');
    setSubmitting(true);
    try {
      const res = await requestAccountDeactivation({
        currentPassword: password,
        reason,
        typedConfirmation: typedConfirm,
      });
      closeModal();
      setBanner({ type: 'success', text: res.message || 'Account deactivation request submitted.' });
      onNotify?.('Account deactivation request submitted.');
      await loadOverview({ silent: true });
    } catch (err) {
      setModalError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDeletion = async (e) => {
    e.preventDefault();
    setModalError('');
    setSubmitting(true);
    try {
      const res = await requestPermanentAccountDeletion({
        currentPassword: password,
        reason,
        typedConfirmation: typedConfirm,
        acknowledgedIrreversible: ackIrreversible,
      });
      closeModal();
      setBanner({ type: 'success', text: res.message || 'Permanent deletion request submitted.' });
      onNotify?.('Permanent account deletion request submitted.');
      await loadOverview({ silent: true });
    } catch (err) {
      setModalError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitDecision = async (e) => {
    e.preventDefault();
    if (!selectedRequest) return;
    setModalError('');
    setSubmitting(true);
    try {
      const res = await decideLifecycleRequest({
        requestId: selectedRequest.id,
        currentPassword: password,
        decision: decisionType,
        decisionNotes,
      });
      closeModal();
      setBanner({
        type: 'success',
        text:
          res.message ||
          (decisionType === 'APPROVE'
            ? 'Lifecycle request approved and logged.'
            : 'Lifecycle request rejected and logged.'),
      });
      onNotify?.(`Lifecycle request ${decisionType === 'APPROVE' ? 'approved' : 'rejected'}.`);
      await loadOverview({ silent: true });
    } catch (err) {
      setModalError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitCancel = async (e) => {
    e.preventDefault();
    if (!selectedRequest) return;
    setModalError('');
    setSubmitting(true);
    try {
      await cancelLifecycleRequest({
        requestId: selectedRequest.id,
        reason: reason || 'Cancelled prior to execution.',
      });
      closeModal();
      setBanner({ type: 'success', text: 'Pending request has been cancelled and logged.' });
      onNotify?.('Lifecycle request cancelled.');
      await loadOverview({ silent: true });
    } catch (err) {
      setModalError(err?.message || 'Unable to cancel request.');
    } finally {
      setSubmitting(false);
    }
  };

  const account = overview?.account || {
    accountStatus: profile?.accountStatus || 'ACTIVE',
    email: profile?.email || '',
    displayName: profile?.displayName || 'Root Administrator',
    roleLabel: profile?.isPrimaryRoot ? 'Primary Root Administrator' : 'Secondary Root Administrator',
    isPrimaryRoot: Boolean(profile?.isPrimaryRoot),
    isLastVerifiedRoot: true,
    emailVerified: Boolean(profile?.emailVerified),
    createdAtIso: profile?.creationTime || null,
    protectionLabel: profile?.isPrimaryRoot
      ? 'Protected — Primary Root Owner'
      : 'Protected Root Administrator',
  };

  const ownership = overview?.ownership || null;
  const secondaryRoots = ownership?.secondaryRoots || [];
  const deletionPreflight = overview?.deletionPreflight || null;
  const requests = overview?.requests || [];
  const exportsHistory = overview?.exportsHistory || [];
  const latestExportIso = exportsHistory[0]?.generatedAtIso || lastLocalExportAt;

  const expectedDeactivatePhrase = `DEACTIVATE ROOT ${String(account.email || '').toLowerCase()}`;
  const expectedDeletePhrase = `DELETE ROOT ACCOUNT ${String(account.email || '').toLowerCase()}`;
  const expectedTransferPhrase = targetEmail
    ? `TRANSFER ROOT OWNERSHIP TO ${targetEmail.toLowerCase()}`
    : 'TRANSFER ROOT OWNERSHIP TO <recipient-email>';

  const hasPendingDeactivation = requests.some(
    (r) => r.requestType === 'ACCOUNT_DEACTIVATION' && r.approvalStatus === 'PENDING_APPROVAL'
  );
  const hasPendingDeletion = requests.some(
    (r) => r.requestType === 'PERMANENT_DELETION' && r.approvalStatus === 'PENDING_APPROVAL'
  );
  const hasPendingTransfer = requests.some(
    (r) => r.requestType === 'OWNERSHIP_TRANSFER' && r.approvalStatus === 'PENDING_APPROVAL'
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-gradient-to-r from-[#16324F] via-[#1B3F66] to-[#154A75] p-6 text-white shadow-card">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100">
              <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" /> Governance &amp; Ownership Safeguards
            </span>
            {!backendConfigured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-1 text-[11px] font-bold text-amber-200">
                Governance Workflow: Not Configured
              </span>
            )}
          </div>
          <h1 className="mt-2 font-display text-2xl font-extrabold tracking-tight">
            Account Lifecycle &amp; Data Control
          </h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-200">
            Manage your personal data export, Root Administrator ownership continuity, controlled account deactivation, and permanent deletion requests with full approval tracking.
          </p>
        </div>
        <Button
          variant="outlineLight"
          size="sm"
          disabled={refreshing || loading}
          onClick={() => loadOverview({ silent: true })}
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing...' : 'Refresh Status'}
        </Button>
      </div>

      {banner && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-semibold ${
            banner.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {!loading && !backendConfigured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <div className="font-bold">Governance Service Status: Not Configured</div>
            <p className="mt-0.5 leading-relaxed text-amber-900">
              {backendMessage} Personal profile export remains available, while ownership transfer, deactivation, and permanent deletion approvals are locked until the governance service is active.
            </p>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SECTION 1: ACCOUNT OVERVIEW                                           */}
      {/* ===================================================================== */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">1. Account Overview</h2>
              <p className="text-xs text-[#64748B]">
                Verified status and protection level for your administrator account.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" /> {account.accountStatus}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Account Status</div>
            <div className="mt-1.5 font-display text-base font-extrabold text-emerald-700">
              {account.accountStatus === 'ACTIVE' ? 'Active' : account.accountStatus}
            </div>
            <div className="mt-1 text-xs text-[#64748B]">Sign-in and administrative access enabled</div>
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">Registered Email</div>
            <div className="mt-1.5 truncate font-display text-sm font-extrabold text-[#16324F]">
              {account.email || 'Unavailable'}
            </div>
            <div className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-700">
              <MailCheck className="h-3.5 w-3.5" />
              {account.emailVerified ? 'Email Verified' : 'Verification Pending'}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              Root Admin Designation
            </div>
            <div className="mt-1.5 font-display text-sm font-extrabold text-[#16324F]">
              {account.roleLabel}
            </div>
            <div className="mt-1 text-xs text-[#64748B]">
              {account.isPrimaryRoot ? 'Holds primary platform ownership' : 'Verified secondary owner'}
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              Email Verification Status
            </div>
            <div className="mt-1.5 font-display text-sm font-extrabold text-[#16324F]">
              {account.emailVerified ? 'Verified' : 'Not Verified'}
            </div>
            <div className="mt-1 text-xs text-[#64748B]">Required for ownership and lifecycle approvals</div>
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              Account Creation Date
            </div>
            <div className="mt-1.5 font-display text-sm font-extrabold text-[#16324F]">
              {formatDate(account.createdAtIso)}
            </div>
            <div className="mt-1 text-xs text-[#64748B]">Original account registration date</div>
          </div>

          <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-sky-800">
              Account Protection Status
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 font-display text-sm font-extrabold text-[#16324F]">
              <Lock className="h-4 w-4 shrink-0 text-[#159BD7]" />
              <span>{account.protectionLabel}</span>
            </div>
            <div className="mt-1 text-xs text-[#475569]">
              Protected against accidental self-deactivation or deletion
            </div>
          </div>
        </div>
      </Card>

      {/* ===================================================================== */}
      {/* SECTION 2: PERSONAL DATA EXPORT                                       */}
      {/* ===================================================================== */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-[#159BD7]">
              <FileJson className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">2. Personal Data Export</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Download a structured JSON copy of your own administrator profile details. This is a personal profile export — <strong>not</strong> a full platform or database backup.
              </p>
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={exporting}
            onClick={handleExportPersonalData}
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Generating Export...' : 'Export Personal Profile Data (JSON)'}
          </Button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-800">
              <CheckCircle2 className="h-4 w-4" /> Included in Your Download
            </div>
            <ul className="mt-2.5 space-y-1.5 text-xs text-[#334155]">
              <li>• Full name, administrative title, mobile number, and location</li>
              <li>• Registered email address and verification status</li>
              <li>• Root Administrator designation and account status</li>
              <li>• Account creation date, last sign-in date, and export timestamp</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-4">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#475569]">
              <Lock className="h-4 w-4 text-[#16324F]" /> Strictly Excluded for Security
            </div>
            <ul className="mt-2.5 space-y-1.5 text-xs text-[#475569]">
              <li>• Passwords, password hashes, and recovery codes</li>
              <li>• Sign-in tokens, active session secrets, and API keys</li>
              <li>• Private platform keys and third-party integration credentials</li>
              <li>• Candidate data, client records, financial ledgers, and other users</li>
            </ul>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-white px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-[#475569]">
            <Clock className="h-4 w-4 text-[#159BD7]" />
            <span>
              Last Export Generated:{' '}
              <strong className="text-[#16324F]">
                {latestExportIso ? formatDateTime(latestExportIso) : 'No exports generated yet'}
              </strong>
            </span>
          </div>
          <span className="rounded-full bg-[#F1F5F9] px-2.5 py-0.5 font-semibold text-[#475569]">
            Format: JSON
          </span>
        </div>

        {backendConfigured && exportsHistory.length > 0 && (
          <div className="mt-4">
            <div className="text-xs font-bold text-[#16324F]">Recent Export History</div>
            <div className="mt-2 divide-y divide-[#E5EAF0] rounded-xl border border-[#E5EAF0]">
              {exportsHistory.slice(0, 5).map((exp) => (
                <div key={exp.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-[#16324F]">Personal Profile Export ({exp.format})</span>
                  <span className="text-[#64748B]">{formatDateTime(exp.generatedAtIso)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* ===================================================================== */}
      {/* SECTION 3: ROOT ADMIN OWNERSHIP & PROTECTION                          */}
      {/* ===================================================================== */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#FF8A35]">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                3. Root Admin Ownership &amp; Protection
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                FutureZar always maintains at least one verified Root Administrator. Ownership can only be transferred to another active, verified Root Administrator who explicitly approves the handover.
              </p>
            </div>
          </div>

          <Button
            variant="cta"
            size="sm"
            disabled={
              !backendConfigured ||
              !account.isPrimaryRoot ||
              secondaryRoots.length === 0 ||
              hasPendingTransfer
            }
            onClick={() => openModal('transfer')}
          >
            <ArrowRightLeft className="h-4 w-4" />
            {hasPendingTransfer ? 'Transfer Pending Approval' : 'Request Ownership Transfer'}
          </Button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              Current Primary Root Administrator
            </div>
            <div className="mt-2 font-display text-base font-extrabold text-[#16324F]">
              {ownership?.primaryRoot?.displayName || account.displayName}
            </div>
            <div className="text-xs font-medium text-[#475569]">
              {ownership?.primaryRoot?.email || account.email}
            </div>
            {ownership?.ownershipUpdatedAtIso && (
              <div className="mt-2 text-[11px] text-[#64748B]">
                Last ownership update: {formatDateTime(ownership.ownershipUpdatedAtIso)}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                Verified Secondary Root Administrators
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-extrabold text-[#16324F] border border-[#E5EAF0]">
                <Users className="h-3.5 w-3.5 text-[#159BD7]" />
                {backendConfigured ? secondaryRoots.length : 'Not Configured'}
              </span>
            </div>

            {!backendConfigured ? (
              <p className="mt-2 text-xs text-[#64748B]">
                Secondary Root Administrator status will appear once the governance service is active.
              </p>
            ) : secondaryRoots.length === 0 ? (
              <p className="mt-2 text-xs leading-relaxed text-amber-800">
                No verified Secondary Root Administrator is currently configured. Add and verify a second Root Administrator before transferring ownership or requesting deactivation/deletion.
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {secondaryRoots.map((sr) => (
                  <li
                    key={sr.email}
                    className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-bold text-[#16324F]">{sr.displayName}</div>
                      <div className="text-[#64748B]">{sr.email}</div>
                    </div>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                      Verified
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Ownership Audit History */}
        <div className="mt-4 rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <div className="text-xs font-extrabold text-[#16324F]">Ownership Change Audit History</div>
          {!backendConfigured ? (
            <p className="mt-1.5 text-xs text-[#64748B]">Not Configured on this environment.</p>
          ) : (ownership?.auditHistory || []).length === 0 ? (
            <p className="mt-1.5 text-xs text-[#64748B]">
              No ownership transfer events have been recorded yet.
            </p>
          ) : (
            <div className="mt-2.5 divide-y divide-[#E5EAF0]">
              {ownership.auditHistory.slice(0, 6).map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#16324F]">{item.summary}</div>
                    <div className="text-[11px] text-[#64748B]">Actor: {item.actorEmail}</div>
                  </div>
                  <span className="text-[11px] text-[#64748B]">{formatDateTime(item.createdAtIso)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* ===================================================================== */}
      {/* SECTION 4 & 5: SEPARATE DEACTIVATION & PERMANENT DELETION CARDS       */}
      {/* ===================================================================== */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* SECTION 4: ACCOUNT DEACTIVATION */}
        <Card className="flex flex-col justify-between border-amber-200/80">
          <div>
            <div className="flex items-start gap-3 border-b border-[#E5EAF0] pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <UserMinus className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                  4. Account Deactivation
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Temporarily suspend your administrator access while keeping all records intact.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#475569]">
              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                <div className="font-bold text-[#16324F]">What Deactivation Means</div>
                <p className="mt-1">
                  Once approved and executed, your sign-in access to the Admin Command Center is paused. Your historical approvals, activity logs, and platform records remain untouched.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                <div className="font-bold text-[#16324F]">Approval &amp; Cancellation</div>
                <p className="mt-1">
                  Submitting a request does <strong>not</strong> deactivate your account immediately. Another verified Root Administrator must review and approve it, and you can cancel the request anytime before execution.
                </p>
              </div>

              <div className="rounded-xl border border-sky-200/80 bg-sky-50/50 p-3.5">
                <div className="font-bold text-[#16324F]">Recovery &amp; Reactivation Process</div>
                <p className="mt-1">
                  Deactivated accounts can be restored later by a verified Primary or Secondary Root Administrator after confirming your identity.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5 border-t border-[#E5EAF0] pt-4">
            {account.isLastVerifiedRoot && backendConfigured && (
              <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                Locked: The last verified Root Administrator account cannot be deactivated. Add and verify a Secondary Root Administrator first.
              </p>
            )}
            <Button
              variant="outline"
              size="md"
              className="w-full border-amber-300 text-amber-900 hover:bg-amber-50"
              disabled={!backendConfigured || account.isLastVerifiedRoot || hasPendingDeactivation}
              onClick={() => openModal('deactivate')}
            >
              <UserMinus className="h-4 w-4" />
              {!backendConfigured
                ? 'Deactivation Workflow Not Configured'
                : hasPendingDeactivation
                  ? 'Deactivation Request Pending Approval'
                  : 'Request Account Deactivation'}
            </Button>
          </div>
        </Card>

        {/* SECTION 5: PERMANENT ACCOUNT DELETION */}
        <Card className="flex flex-col justify-between border-rose-200/90">
          <div>
            <div className="flex items-start gap-3 border-b border-rose-100 pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                  5. Permanent Account Deletion
                </h2>
                <p className="mt-0.5 text-xs text-rose-700 font-medium">
                  Irreversible removal of administrator login access after strict verification and dual-admin approval.
                </p>
              </div>
            </div>

            {/* 5-Point Readiness Checklist */}
            <div className="mt-4">
              <div className="text-xs font-bold text-[#16324F]">Mandatory Pre-Deletion Safeguard Checks</div>
              {!backendConfigured || !deletionPreflight ? (
                <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  Pre-deletion readiness checks are currently <strong>Not Configured</strong> until the governance service is active.
                </div>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {deletionPreflight.checks.map((chk) => (
                    <li
                      key={chk.id}
                      className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                        chk.passed
                          ? 'border-emerald-200/80 bg-emerald-50/40 text-emerald-950'
                          : 'border-rose-200 bg-rose-50/60 text-rose-900'
                      }`}
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                      )}
                      <div>
                        <div className="font-bold">{chk.label}</div>
                        <div className="mt-0.5 text-[11px] opacity-90">{chk.detail}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-xs text-rose-950">
              <div className="flex items-center gap-1.5 font-extrabold">
                <ShieldAlert className="h-4 w-4 text-rose-600" /> Shared Business Records Are Always Preserved
              </div>
              <p className="mt-1 leading-relaxed">
                Deleting an administrator account never deletes candidate profiles, client records, financial ledgers, payout records, or immutable audit logs.
              </p>
            </div>
          </div>

          <div className="mt-5 border-t border-rose-100 pt-4">
            <Button
              variant="outline"
              size="md"
              className="w-full border-rose-300 bg-rose-50/40 text-rose-700 hover:bg-rose-100/70"
              disabled={
                !backendConfigured ||
                !deletionPreflight?.eligibleToRequest ||
                hasPendingDeletion
              }
              onClick={() => openModal('delete')}
            >
              <Trash2 className="h-4 w-4" />
              {!backendConfigured
                ? 'Deletion Workflow Not Configured'
                : hasPendingDeletion
                  ? 'Deletion Request Pending Approval'
                  : !deletionPreflight?.eligibleToRequest
                    ? 'Prerequisites Required Before Requesting Deletion'
                    : 'Request Permanent Account Deletion'}
            </Button>
          </div>
        </Card>
      </div>

      {/* ===================================================================== */}
      {/* SECTION 6: ACCOUNT LIFECYCLE HISTORY & REQUEST MANAGEMENT             */}
      {/* ===================================================================== */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-[#16324F]">
              <History className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                6. Account Lifecycle History
              </h2>
              <p className="text-xs text-[#64748B]">
                Live audit trail of ownership transfer, deactivation, and permanent deletion requests.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-[#F1F5F9] px-3 py-1 text-xs font-bold text-[#475569]">
            {backendConfigured ? `${requests.length} Recorded Request(s)` : 'Not Configured'}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center gap-2.5 py-8 text-xs font-medium text-[#64748B]">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#EAF7FF] border-t-[#159BD7]" />
            Loading lifecycle request history...
          </div>
        ) : !backendConfigured ? (
          <div className="py-8 text-center text-xs text-[#64748B]">
            Lifecycle request history is currently <strong>Not Configured</strong> on this environment.
          </div>
        ) : requests.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#64748B]">
            No ownership transfer, deactivation, or permanent deletion requests have been submitted yet.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E5EAF0] text-left text-xs">
              <thead>
                <tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  <th className="px-3 py-2.5">Request Type</th>
                  <th className="px-3 py-2.5">Requested By</th>
                  <th className="px-3 py-2.5">Request Date</th>
                  <th className="px-3 py-2.5">Approval Status</th>
                  <th className="px-3 py-2.5">Reviewed By</th>
                  <th className="px-3 py-2.5">Execution Status</th>
                  <th className="px-3 py-2.5">Reason &amp; Notes</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0]">
                {requests.map((req) => (
                  <tr key={req.id} className="hover:bg-[#F8FAFC]/70">
                    <td className="px-3 py-3 font-bold text-[#16324F]">
                      {REQUEST_TYPE_LABELS[req.requestType] || req.requestType}
                      {req.requestType === 'OWNERSHIP_TRANSFER' && req.targetEmail && (
                        <div className="mt-0.5 text-[11px] font-medium text-[#64748B]">
                          To: {req.targetEmail}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[#334155]">
                      <div className="font-semibold">{req.requestedByName || req.requestedByEmail}</div>
                      <div className="text-[11px] text-[#64748B]">{req.requestedByEmail}</div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-[#475569]">
                      {formatDateTime(req.createdAtIso)}
                    </td>
                    <td className="px-3 py-3">
                      <StatusPill map={APPROVAL_BADGE_MAP} value={req.approvalStatus} />
                    </td>
                    <td className="px-3 py-3 text-[#475569]">
                      {req.approvedOrRejectedByEmail ? (
                        <div>
                          <div className="font-semibold text-[#16324F]">{req.approvedOrRejectedByEmail}</div>
                          {req.decidedAtIso && (
                            <div className="text-[11px] text-[#64748B]">{formatDateTime(req.decidedAtIso)}</div>
                          )}
                        </div>
                      ) : req.cancelledByEmail ? (
                        <div>
                          <div className="font-semibold text-[#64748B]">Cancelled by {req.cancelledByEmail}</div>
                          {req.cancelledAtIso && (
                            <div className="text-[11px] text-[#64748B]">{formatDateTime(req.cancelledAtIso)}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#94A3B8]">Pending Review</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <StatusPill map={EXECUTION_BADGE_MAP} value={req.executionStatus} />
                    </td>
                    <td className="max-w-xs px-3 py-3 text-[#475569]">
                      <div>{req.reason}</div>
                      {req.decisionNotes && (
                        <div className="mt-1 text-[11px] font-medium text-[#16324F]">
                          Decision note: {req.decisionNotes}
                        </div>
                      )}
                      {req.cancellationReason && (
                        <div className="mt-1 text-[11px] italic text-[#64748B]">
                          Cancellation: {req.cancellationReason}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        {req.canCallerDecide && (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => openModal('decide', req, 'APPROVE')}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openModal('decide', req, 'REJECT')}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {req.canCallerCancel && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openModal('cancel', req)}
                          >
                            Cancel
                          </Button>
                        )}
                        {!req.canCallerDecide && !req.canCallerCancel && (
                          <span className="text-[11px] text-[#94A3B8]">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ===================================================================== */}
      {/* CONFIRMATION MODALS                                                   */}
      {/* ===================================================================== */}

      {/* Ownership Transfer Modal */}
      {activeModal === 'transfer' && (
        <ModalShell
          title="Request Primary Root Ownership Transfer"
          subtitle="Ownership will only transfer after the selected Secondary Root Administrator signs in and approves this request."
          tone="warning"
          onClose={closeModal}
        >
          <form onSubmit={handleSubmitTransfer} className="space-y-4">
            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div>
              <label htmlFor="lc-target-root" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Select Verified Secondary Root Administrator <span className="text-[#FF8A35]">*</span>
              </label>
              <select
                id="lc-target-root"
                required
                value={targetEmail}
                onChange={(e) => setTargetEmail(e.target.value)}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              >
                <option value="">Select verified recipient...</option>
                {secondaryRoots.map((sr) => (
                  <option key={sr.email} value={sr.email}>
                    {sr.displayName} ({sr.email})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="lc-transfer-reason" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Reason for Ownership Transfer <span className="text-[#FF8A35]">*</span>
              </label>
              <textarea
                id="lc-transfer-reason"
                rows={3}
                required
                minLength={10}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain why Primary Root ownership is being transferred..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <PasswordField
              id="lc-transfer-pw"
              label="Current Password (Identity Verification)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />

            <div>
              <label htmlFor="lc-transfer-confirm" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Type <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">{expectedTransferPhrase}</code> to confirm{' '}
                <span className="text-[#FF8A35]">*</span>
              </label>
              <input
                id="lc-transfer-confirm"
                type="text"
                required
                value={typedConfirm}
                onChange={(e) => setTypedConfirm(e.target.value)}
                placeholder={expectedTransferPhrase}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={closeModal} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={submitting}>
                {submitting ? 'Submitting Request...' : 'Submit Transfer Request'}
              </Button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Account Deactivation Modal */}
      {activeModal === 'deactivate' && (
        <ModalShell
          title="Request Account Deactivation"
          subtitle="Your account remains active until a Secondary Root Administrator reviews and approves this request."
          tone="warning"
          onClose={closeModal}
        >
          <form onSubmit={handleSubmitDeactivation} className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <strong>Consequence:</strong> Once approved and executed, you will be unable to sign in to the Admin Command Center until another Root Administrator reactivates your account.
            </div>

            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div>
              <label htmlFor="lc-deact-reason" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Reason for Deactivation <span className="text-[#FF8A35]">*</span>
              </label>
              <textarea
                id="lc-deact-reason"
                rows={3}
                required
                minLength={10}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Provide the operational reason for temporarily deactivating this account..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <PasswordField
              id="lc-deact-pw"
              label="Current Password (Identity Verification)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />

            <div>
              <label htmlFor="lc-deact-confirm" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Type <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">{expectedDeactivatePhrase}</code> to confirm{' '}
                <span className="text-[#FF8A35]">*</span>
              </label>
              <input
                id="lc-deact-confirm"
                type="text"
                required
                value={typedConfirm}
                onChange={(e) => setTypedConfirm(e.target.value)}
                placeholder={expectedDeactivatePhrase}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={closeModal} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={submitting}>
                {submitting ? 'Submitting Request...' : 'Submit Deactivation Request'}
              </Button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Permanent Account Deletion Modal */}
      {activeModal === 'delete' && (
        <ModalShell
          title="Request Permanent Account Deletion"
          subtitle="High-impact irreversible request requiring Secondary Root Administrator approval."
          tone="danger"
          onClose={closeModal}
        >
          <form onSubmit={handleSubmitDeletion} className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div>
                <strong>Irreversible Action:</strong> Once approved and executed, this administrator login cannot be restored. Shared business records, candidate data, financial ledgers, client records, and audit logs will remain preserved.
              </div>
            </div>

            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div>
              <label htmlFor="lc-del-reason" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Reason for Permanent Deletion <span className="text-[#FF8A35]">*</span>
              </label>
              <textarea
                id="lc-del-reason"
                rows={3}
                required
                minLength={10}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Document the compliance or offboarding reason for permanent account deletion..."
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <PasswordField
              id="lc-del-pw"
              label="Current Password (Identity Verification)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />

            <div>
              <label htmlFor="lc-del-confirm" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Type <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">{expectedDeletePhrase}</code> to confirm{' '}
                <span className="text-[#FF8A35]">*</span>
              </label>
              <input
                id="lc-del-confirm"
                type="text"
                required
                value={typedConfirm}
                onChange={(e) => setTypedConfirm(e.target.value)}
                placeholder={expectedDeletePhrase}
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-rose-200/80 bg-white p-3 text-xs text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={ackIrreversible}
                onChange={(e) => setAckIrreversible(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
              <span>
                I understand that permanent deletion is irreversible once approved and executed, and that shared platform records, candidate data, financial ledgers, and audit logs will remain permanently retained.
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={closeModal} disabled={submitting}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="cta"
                size="sm"
                disabled={submitting || !ackIrreversible}
              >
                {submitting ? 'Submitting Request...' : 'Submit Permanent Deletion Request'}
              </Button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Dual-Control Decision Modal (Approve / Reject) */}
      {activeModal === 'decide' && selectedRequest && (
        <ModalShell
          title={`${decisionType === 'APPROVE' ? 'Approve' : 'Reject'} ${REQUEST_TYPE_LABELS[selectedRequest.requestType] || 'Lifecycle'} Request`}
          subtitle={`Requested by ${selectedRequest.requestedByEmail} on ${formatDateTime(selectedRequest.createdAtIso)}`}
          tone={decisionType === 'APPROVE' ? 'warning' : 'neutral'}
          onClose={closeModal}
        >
          <form onSubmit={handleSubmitDecision} className="space-y-4">
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-xs text-[#334155]">
              <div>
                <strong>Request Reason:</strong> {selectedRequest.reason}
              </div>
              {selectedRequest.targetEmail && (
                <div className="mt-1">
                  <strong>Target Account:</strong> {selectedRequest.targetEmail}
                </div>
              )}
            </div>

            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div>
              <label htmlFor="lc-decision-notes" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Decision Notes {decisionType === 'REJECT' && <span className="text-[#FF8A35]">*</span>}
              </label>
              <textarea
                id="lc-decision-notes"
                rows={3}
                required={decisionType === 'REJECT'}
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder={
                  decisionType === 'APPROVE'
                    ? 'Optional approval note for the audit trail...'
                    : 'Explain why this request is being rejected...'
                }
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <PasswordField
              id="lc-decide-pw"
              label="Current Password (Dual-Control Verification)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              show={showPassword}
              onToggle={() => setShowPassword((s) => !s)}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={closeModal} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" variant={decisionType === 'APPROVE' ? 'cta' : 'primary'} size="sm" disabled={submitting}>
                {submitting
                  ? 'Recording Decision...'
                  : decisionType === 'APPROVE'
                    ? 'Confirm Approval'
                    : 'Confirm Rejection'}
              </Button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Cancel Request Modal */}
      {activeModal === 'cancel' && selectedRequest && (
        <ModalShell
          title="Cancel Pending Request"
          subtitle={`Cancel ${REQUEST_TYPE_LABELS[selectedRequest.requestType] || 'Lifecycle'} request before execution.`}
          onClose={closeModal}
        >
          <form onSubmit={handleSubmitCancel} className="space-y-4">
            {modalError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div>
              <label htmlFor="lc-cancel-reason" className="mb-1.5 block text-xs font-bold text-[#16324F]">
                Cancellation Reason (Optional)
              </label>
              <input
                id="lc-cancel-reason"
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., No longer required"
                className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={closeModal} disabled={submitting}>
                Keep Request
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={submitting}>
                {submitting ? 'Cancelling...' : 'Confirm Cancellation'}
              </Button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
}
