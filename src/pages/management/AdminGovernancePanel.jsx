import React, { useCallback, useEffect, useState } from 'react';
import { doc } from 'firebase/firestore';
import { Bell, CheckCircle2, Lock, Mail, RefreshCw, Send, Settings, ShieldAlert } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { subscribeTrackedDoc } from '../../lib/realtimeFirestore';
import { callSendPlatformAnnouncement } from '../../services/notificationsSupportService';
import { callUpdateSystemConfig } from '../../services/hrAndAdminService';
import {
  fetchAdminEmailLogs,
  fetchAdminEmailStatus,
  saveAdminEmailSettings,
} from '../../services/emailGatewayService';
import { useAuth } from '../../context/AuthContext';

export function AdminNotificationsBroadcastPanel({ onNotify }) {
  const { user, role } = useAuth();
  const isAdminLive = Boolean(user && ['admin', 'super_admin'].includes(role || ''));
  const [category, setCategory] = useState('Announcement');
  const [projectId, setProjectId] = useState('');
  const [recipientUids, setRecipientUids] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sentLog, setSentLog] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'ANN-01',
            category: 'Training',
            title: 'Weekly SOP Calibration Reminder',
            scope: 'Project PRJ-FZ-401',
            sentAt: 'Today',
          },
        ]
      : []
  );

  const handleSend = async (e) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    try {
      if (isAdminLive || !import.meta.env.DEV) {
        await callSendPlatformAnnouncement({
          category,
          projectId: projectId.trim() || null,
          recipientUids: recipientUids
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          title: title.trim(),
          body: body.trim(),
        });
      }
      setSentLog((prev) => [
        {
          id: `ANN-0${prev.length + 1}`,
          category,
          title: title.trim(),
          scope: projectId.trim() ? `Project ${projectId.trim()}` : 'Targeted Recipients',
          sentAt: 'Just now',
        },
        ...prev,
      ]);
      setTitle('');
      setBody('');
      onNotify?.('In-app announcement sent via backend service.');
    } catch (err) {
      onNotify?.(err?.message || 'Unable to send announcement (requires Cloud Functions v2 on Blaze).');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
          In-App Notifications &amp; Announcements
        </h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Broadcast project updates, training reminders, and compliance notices to authenticated portal users.
        </p>
      </div>

      <Card className="max-w-3xl">
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <Bell className="h-5 w-5 text-[#159BD7]" /> Compose Announcement
        </div>
        <form onSubmit={handleSend} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormSelect
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              options={['Announcement', 'Training', 'Projects', 'KYC & Compliance', 'Withdrawals']}
            />
            <FormInput
              label="Project ID (Optional)"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              placeholder="e.g., PRJ-FZ-401"
            />
          </div>
          <FormInput
            label="Direct Recipient UIDs (Comma-separated, optional if Project ID set)"
            value={recipientUids}
            onChange={(e) => setRecipientUids(e.target.value)}
            placeholder="uid-1, uid-2"
          />
          <FormInput
            label="Title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Clear headline for recipients"
          />
          <FormTextarea
            label="Message"
            required
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write concise operational instructions..."
          />
          <Button type="submit" variant="cta" size="sm">
            <Send className="h-4 w-4" /> Send In-App Announcement
          </Button>
        </form>
      </Card>

      <DataTable
        columns={[
          { key: 'id', label: 'ID' },
          { key: 'category', label: 'Category', render: (r) => <Badge variant="sky">{r.category}</Badge> },
          { key: 'title', label: 'Title' },
          { key: 'scope', label: 'Target Scope' },
          { key: 'sentAt', label: 'Sent' },
        ]}
        data={sentLog}
      />
    </div>
  );
}

export function AdminSystemConfigPanel({ onNotify }) {
  const { user, role } = useAuth();
  const isSuperAdmin = Boolean(user && role === 'super_admin');
  const isAdminOrAbove = Boolean(user && ['admin', 'super_admin'].includes(role || ''));
  const [minWithdrawalInr, setMinWithdrawalInr] = useState('1000');
  const [defaultTrainingDays, setDefaultTrainingDays] = useState('7');
  const [defaultMinHours, setDefaultMinHours] = useState('50');
  const [reason, setReason] = useState('');

  // Email Gateway Status, Non-Secret Settings & Delivery Logs (Stage 2 / Phase 6)
  const [emailStatus, setEmailStatus] = useState(null);
  const [emailLogs, setEmailLogs] = useState([]);
  const [emailLogStatusFilter, setEmailLogStatusFilter] = useState('');
  const [loadingEmailData, setLoadingEmailData] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [emailDefaultLang, setEmailDefaultLang] = useState('en');
  const [disabledTemplates, setDisabledTemplates] = useState([]);
  const [disabledSenders, setDisabledSenders] = useState([]);
  const [emailReason, setEmailReason] = useState('');
  const [savingEmailSettings, setSavingEmailSettings] = useState(false);

  const refreshEmailGateway = useCallback(
    async (statusFilterOverride = emailLogStatusFilter) => {
      if (!isAdminOrAbove) return;
      setLoadingEmailData(true);
      try {
        const [st, lg] = await Promise.all([
          fetchAdminEmailStatus(),
          fetchAdminEmailLogs({ status: statusFilterOverride, limit: 40 }),
        ]);
        setEmailStatus(st);
        setEmailLogs(lg?.logs || []);
        if (st?.settings) {
          setEmailEnabled(st.settings.enabled !== false);
          setEmailDefaultLang(st.settings.defaultLanguage || 'en');
          setDisabledTemplates(st.settings.disabledTemplates || []);
          setDisabledSenders(st.settings.disabledSenders || []);
        }
      } finally {
        setLoadingEmailData(false);
      }
    },
    [isAdminOrAbove, emailLogStatusFilter]
  );

  useEffect(() => {
    if (!db || !isAdminOrAbove) return undefined;
    const unsubPolicy = subscribeTrackedDoc(doc(db, 'system_config', 'platform_policy'), {
      onData: (cfg) => {
        if (!cfg) return;
        if (cfg.minWithdrawalInr !== undefined) setMinWithdrawalInr(String(cfg.minWithdrawalInr));
        if (cfg.defaultTrainingDays !== undefined) setDefaultTrainingDays(String(cfg.defaultTrainingDays));
        if (cfg.defaultMinHours !== undefined) setDefaultMinHours(String(cfg.defaultMinHours));
      },
    });
    const unsubEmail = subscribeTrackedDoc(doc(db, 'system_config', 'email_settings'), {
      onData: (cfg) => {
        if (!cfg) return;
        setEmailEnabled(cfg.enabled !== false);
        setEmailDefaultLang(cfg.defaultLanguage === 'hi' ? 'hi' : 'en');
        setDisabledTemplates(Array.isArray(cfg.disabledTemplates) ? cfg.disabledTemplates : []);
        setDisabledSenders(Array.isArray(cfg.disabledSenders) ? cfg.disabledSenders : []);
      },
    });
    return () => {
      unsubPolicy();
      unsubEmail();
    };
  }, [isAdminOrAbove]);

  useEffect(() => {
    if (isAdminOrAbove) {
      refreshEmailGateway('');
    }
  }, [isAdminOrAbove, refreshEmailGateway]);

  const toggleDisabledTemplate = (key) => {
    setDisabledTemplates((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const toggleDisabledSender = (alias) => {
    setDisabledSenders((prev) =>
      prev.includes(alias) ? prev.filter((item) => item !== alias) : [...prev, alias]
    );
  };

  const handleSaveEmailSettings = async (e) => {
    e.preventDefault();
    if (!isSuperAdmin) {
      onNotify?.('Permission denied: Only Super Admin can update email configuration.');
      return;
    }
    if (emailReason.trim().length < 5) {
      onNotify?.('Audit reason (min 5 characters) is required to update email configuration.');
      return;
    }
    setSavingEmailSettings(true);
    try {
      await saveAdminEmailSettings({
        enabled: emailEnabled,
        defaultLanguage: emailDefaultLang,
        disabledTemplates,
        disabledSenders,
        reason: emailReason.trim(),
      });
      setEmailReason('');
      onNotify?.('Non-secret email gateway settings saved securely to system_config/email_settings.');
      refreshEmailGateway();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save email settings.');
    } finally {
      setSavingEmailSettings(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (reason.trim().length < 5) {
      onNotify?.('Mandatory audit reason (min 5 chars) is required to update system_config.');
      return;
    }
    if (!isSuperAdmin) {
      onNotify?.('Permission denied: Only an authenticated Super Admin Custom Claim can write system_config.');
      return;
    }
    try {
      const res = await callUpdateSystemConfig({
        configId: 'platform_policy',
        reason: reason.trim(),
        settings: {
          minWithdrawalInr: Number(minWithdrawalInr) || 500,
          defaultTrainingDays: Number(defaultTrainingDays) || 7,
          defaultMinHours: Number(defaultMinHours) || 50,
          appCheckEnforcedInProd: true,
        },
      });
      setReason('');
      onNotify?.(
        res?.mode === 'firestore_spark'
          ? 'System configuration persisted securely to Cloud Firestore (Super Admin verified).'
          : 'System configuration updated and logged to immutable audit_logs.'
      );
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save system config.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            System Configuration &amp; Security Monitoring
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Strict separation: <code className="rounded bg-[#F5F8FA] px-1">admin</code> has read-only visibility;{' '}
            <code className="rounded bg-[#F5F8FA] px-1">super_admin</code> holds audited write control over{' '}
            <code className="rounded bg-[#F5F8FA] px-1">system_config</code> and reads <code className="rounded bg-[#F5F8FA] px-1">audit_logs</code>.
          </p>
        </div>
        <Badge variant={isSuperAdmin ? 'success' : 'navy'}>
          <Lock className="mr-1 inline h-3 w-3" /> {isSuperAdmin ? 'Super Admin Write Enabled' : 'Super Admin Required for Writes'}
        </Badge>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          { label: 'Bank Vault KMS Envelope', status: 'Fail-Closed Adapter Ready', note: 'Requires GCP KMS Key Resource in Prod' },
          { label: 'OTP HMAC Secret Pepper', status: 'Secret Manager Backed', note: 'AGREEMENT_OTP_HMAC_PEPPER (>=32 chars)' },
          { label: 'KYC Malware Approval Gate', status: 'Fail-Closed in Prod', note: 'Requires verified CLEAN scanner verdict' },
        ].map((item) => (
          <Card key={item.label} padding="p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-[#159BD7]">
              <ShieldAlert className="h-4 w-4" /> {item.label}
            </div>
            <div className="mt-1.5 font-display text-sm font-bold text-[#16324F]">{item.status}</div>
            <div className="mt-1 text-xs text-[#64748B]">{item.note}</div>
          </Card>
        ))}
      </div>

      <Card className="max-w-2xl">
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <Settings className="h-5 w-5 text-[#159BD7]" /> Platform Policy Controls (Non-Secret)
        </div>
        <form onSubmit={handleSave} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormInput label="Min Withdrawal (₹)" type="number" min="500" value={minWithdrawalInr} onChange={(e) => setMinWithdrawalInr(e.target.value)} />
            <FormInput label="Default Training Days" type="number" min="1" max="60" value={defaultTrainingDays} onChange={(e) => setDefaultTrainingDays(e.target.value)} />
            <FormInput label="Min Training Hours" type="number" min="1" max="100" value={defaultMinHours} onChange={(e) => setDefaultMinHours(e.target.value)} />
          </div>
          <FormInput
            label="Audit Change Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for platform policy update..."
          />
          <Button type="submit" variant="primary" size="sm" disabled={!isSuperAdmin}>
            <CheckCircle2 className="h-4 w-4" />{' '}
            {isSuperAdmin ? 'Save Policy (Super Admin Audited)' : 'Locked — Super Admin Only'}
          </Button>
        </form>
      </Card>

      {/* EMAIL INFRASTRUCTURE, TEMPLATES & DELIVERY MONITORING (STAGE 2 / PHASE 6) */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">
                Email Infrastructure &amp; Delivery Monitoring
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Centralized Cloudflare Worker email gateway. Provider API secrets live exclusively in Cloudflare Worker Secrets (never stored in Firestore or exposed here).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={emailStatus?.configured ? 'success' : 'warning'}>
              {emailStatus?.configured
                ? `Provider Ready: ${String(emailStatus.provider || '').toUpperCase()}`
                : 'Provider Secrets Pending'}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              disabled={loadingEmailData}
              onClick={() => refreshEmailGateway()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingEmailData ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>
        </div>

        {/* Provider & DNS Readiness Summary */}
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-bold text-[#16324F]">Recommended Provider</div>
            <div className="mt-1 text-sm font-extrabold text-[#159BD7]">
              {emailStatus?.configured
                ? String(emailStatus.provider || 'resend').toUpperCase()
                : 'Resend (Worker Fetch REST)'}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              {emailStatus?.configured
                ? `Timeout: ${emailStatus.timeoutMs || 8000}ms • Max Retries: ${emailStatus.maxRetries ?? 2}`
                : `Missing Worker Secrets: ${(emailStatus?.missingSecrets || ['EMAIL_PROVIDER', 'EMAIL_API_KEY']).join(', ')}`}
            </div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-bold text-[#16324F]">Sender Domain &amp; DNS Auth</div>
            <div className="mt-1 font-mono text-xs font-bold text-[#16324F]">thefuturezar.ai</div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              Requires provider-verified SPF, DKIM, DMARC &amp; Return-Path records before live delivery.
            </div>
          </div>

          <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5 text-xs">
            <div className="font-bold text-[#16324F]">Template Languages</div>
            <div className="mt-1 text-sm font-bold text-[#16324F]">English (en) • Hindi (hi)</div>
            <div className="mt-1 text-[11px] text-[#64748B]">
              12 transactional templates (including Calendly hooks) with HTML + plain-text fallback.
            </div>
          </div>
        </div>

        {/* Non-Secret Email Settings Form */}
        <form onSubmit={handleSaveEmailSettings} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormSelect
              label="Gateway Dispatch Status"
              value={emailEnabled ? 'enabled' : 'paused'}
              disabled={!isSuperAdmin}
              onChange={(e) => setEmailEnabled(e.target.value === 'enabled')}
              options={[
                { value: 'enabled', label: 'Active (Dispatch Allowed)' },
                { value: 'paused', label: 'Paused (Block Outbound Sends)' },
              ]}
            />
            <FormSelect
              label="Default Email Template Language"
              value={emailDefaultLang}
              disabled={!isSuperAdmin}
              onChange={(e) => setEmailDefaultLang(e.target.value)}
              options={[
                { value: 'en', label: 'English (en)' },
                { value: 'hi', label: 'Hindi — हिन्दी (hi)' },
              ]}
            />
          </div>

          {/* Sender Identities */}
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#64748B]">
              Canonical Sender Identities
            </div>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
              {(emailStatus?.senders?.length
                ? emailStatus.senders
                : [
                    { alias: 'no-reply', email: 'no-reply@thefuturezar.ai', purpose: 'Automated system & auth emails' },
                    { alias: 'contact', email: 'contact@thefuturezar.ai', purpose: 'Public inquiries & support' },
                    { alias: 'finance', email: 'finance@thefuturezar.ai', purpose: 'Payouts, PAN/Bank & escalations' },
                  ]
              ).map((sender) => {
                const isDisabled = disabledSenders.includes(sender.alias);
                return (
                  <label
                    key={sender.alias}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs ${
                      isDisabled ? 'border-rose-200 bg-rose-50/50' : 'border-[#E5EAF0] bg-white'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={!isDisabled}
                      disabled={!isSuperAdmin}
                      onChange={() => toggleDisabledSender(sender.alias)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#159BD7]"
                    />
                    <div className="min-w-0">
                      <div className="truncate font-mono font-bold text-[#16324F]">{sender.email}</div>
                      <div className="mt-0.5 text-[11px] text-[#64748B]">{sender.purpose}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Template Activation Toggles */}
          {emailStatus?.templates?.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-[#64748B]">
                Email Template Activation ({emailStatus.templates.length} Templates)
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {emailStatus.templates.map((tpl) => {
                  const isDisabled = disabledTemplates.includes(tpl.key);
                  return (
                    <label
                      key={tpl.key}
                      className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isDisabled ? 'border-amber-200 bg-amber-50/50' : 'border-[#E5EAF0] bg-[#F8FAFC]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={!isDisabled}
                        disabled={!isSuperAdmin}
                        onChange={() => toggleDisabledTemplate(tpl.key)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#159BD7]"
                      />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#16324F]">{tpl.label}</div>
                        <div className="text-[10px] text-[#64748B]">
                          {tpl.defaultSenderAlias}@ • {(tpl.languagesImplemented || ['en', 'hi']).join(', ')}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <FormInput
                label="Audit Change Reason"
                value={emailReason}
                disabled={!isSuperAdmin}
                onChange={(e) => setEmailReason(e.target.value)}
                placeholder="Reason for updating email gateway toggles..."
              />
            </div>
            <Button type="submit" variant="primary" size="sm" disabled={!isSuperAdmin || savingEmailSettings}>
              <CheckCircle2 className="h-4 w-4" />{' '}
              {savingEmailSettings ? 'Saving...' : isSuperAdmin ? 'Save Email Settings' : 'Read-Only'}
            </Button>
          </div>
        </form>

        {/* Structured Delivery Logs */}
        <div className="mt-6 border-t border-[#E5EAF0] pt-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#16324F]">
                Recent Email Delivery Logs ({emailLogs.length})
              </h3>
              <p className="text-[11px] text-[#64748B]">
                Structured Worker audit logs — OTPs, reset links, passwords, and API secrets are strictly redacted.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { value: '', label: 'All' },
                { value: 'SENT', label: 'Sent' },
                { value: 'FAILED', label: 'Failed' },
                { value: 'EMAIL_PROVIDER_NOT_CONFIGURED', label: 'Unconfigured' },
              ].map((opt) => (
                <button
                  key={opt.value || 'all'}
                  type="button"
                  onClick={() => {
                    setEmailLogStatusFilter(opt.value);
                    refreshEmailGateway(opt.value);
                  }}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    emailLogStatusFilter === opt.value
                      ? 'bg-[#16324F] text-white'
                      : 'border border-[#E5EAF0] bg-white text-[#475569] hover:border-[#159BD7]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <DataTable
            columns={[
              {
                key: 'createdAtIso',
                label: 'Timestamp',
                render: (r) => (r.createdAtIso ? new Date(r.createdAtIso).toLocaleString('en-IN') : '—'),
              },
              { key: 'templateKey', label: 'Template' },
              { key: 'senderEmail', label: 'Sender' },
              { key: 'recipientMasked', label: 'Recipient' },
              { key: 'workflowRef', label: 'Ref ID', render: (r) => r.workflowRef || '—' },
              {
                key: 'status',
                label: 'Status',
                render: (r) => (
                  <Badge
                    variant={
                      r.status === 'SENT'
                        ? 'success'
                        : r.status === 'FAILED'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {r.status}
                  </Badge>
                ),
              },
              { key: 'attemptCount', label: 'Attempts' },
              { key: 'failureReason', label: 'Failure Detail', render: (r) => r.failureReason || '—' },
            ]}
            data={emailLogs}
            emptyMessage="No email dispatch logs recorded yet."
          />
        </div>
      </Card>
    </div>
  );
}
