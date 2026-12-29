import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { doc } from 'firebase/firestore';
import { Bell, CheckCircle2, Loader2, Lock, Mail, RefreshCw, Send, Settings } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { subscribeTrackedDoc } from '../../lib/realtimeFirestore';
import { callSendPlatformAnnouncement } from '../../services/notificationsSupportService';
import {
  fetchAdminEmailLogs,
  fetchAdminEmailStatus,
  saveAdminEmailSettings,
} from '../../services/emailGatewayService';
import { useAuth } from '../../context/AuthContext';

const EmailTemplateStudio = lazy(() => import('../superadmin/EmailTemplateStudio'));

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

  // Email Gateway Status, Non-Secret Settings & Delivery Logs (Stage 2 / Phase 6)
  const [emailStatus, setEmailStatus] = useState(null);
  const [emailLogs, setEmailLogs] = useState([]);
  const [emailLogStatusFilter, setEmailLogStatusFilter] = useState('');
  const [loadingEmailData, setLoadingEmailData] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [emailDefaultLang, setEmailDefaultLang] = useState('en');
  const [disabledTemplates, setDisabledTemplates] = useState([]);
  const [disabledSenders, setDisabledSenders] = useState([]);
  const [savedEmailBaseline, setSavedEmailBaseline] = useState({
    enabled: true,
    defaultLanguage: 'en',
    disabledTemplates: [],
    disabledSenders: [],
  });
  const [emailReason, setEmailReason] = useState('');
  const [savingEmailSettings, setSavingEmailSettings] = useState(false);

  const isEmailDirty = useMemo(() => {
    const sortStr = (arr) => [...(arr || [])].sort().join(',');
    return (
      emailEnabled !== savedEmailBaseline.enabled ||
      emailDefaultLang !== savedEmailBaseline.defaultLanguage ||
      sortStr(disabledTemplates) !== sortStr(savedEmailBaseline.disabledTemplates) ||
      sortStr(disabledSenders) !== sortStr(savedEmailBaseline.disabledSenders)
    );
  }, [emailEnabled, emailDefaultLang, disabledTemplates, disabledSenders, savedEmailBaseline]);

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
          const next = {
            enabled: st.settings.enabled !== false,
            defaultLanguage: st.settings.defaultLanguage || 'en',
            disabledTemplates: st.settings.disabledTemplates || [],
            disabledSenders: st.settings.disabledSenders || [],
          };
          setEmailEnabled(next.enabled);
          setEmailDefaultLang(next.defaultLanguage);
          setDisabledTemplates(next.disabledTemplates);
          setDisabledSenders(next.disabledSenders);
          setSavedEmailBaseline(next);
        }
      } finally {
        setLoadingEmailData(false);
      }
    },
    [isAdminOrAbove, emailLogStatusFilter]
  );

  useEffect(() => {
    if (!db || !isAdminOrAbove) return undefined;
    const unsubEmail = subscribeTrackedDoc(doc(db, 'system_config', 'email_settings'), {
      onData: (cfg) => {
        if (!cfg) return;
        const next = {
          enabled: cfg.enabled !== false,
          defaultLanguage: cfg.defaultLanguage === 'hi' ? 'hi' : 'en',
          disabledTemplates: Array.isArray(cfg.disabledTemplates) ? cfg.disabledTemplates : [],
          disabledSenders: Array.isArray(cfg.disabledSenders) ? cfg.disabledSenders : [],
        };
        setEmailEnabled(next.enabled);
        setEmailDefaultLang(next.defaultLanguage);
        setDisabledTemplates(next.disabledTemplates);
        setDisabledSenders(next.disabledSenders);
        setSavedEmailBaseline(next);
      },
    });
    return () => {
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
    if (!isEmailDirty) {
      onNotify?.('No email configuration changes to save.');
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
      onNotify?.('Email gateway settings saved securely with audit logging.');
      refreshEmailGateway();
    } catch (err) {
      onNotify?.(err?.message || 'Unable to save email settings.');
    } finally {
      setSavingEmailSettings(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Mail className="h-4.5 w-4.5" />
            </div>
            <h2 className="font-display text-base font-bold text-[#16324F] sm:text-lg">
              Email &amp; Communications
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={emailStatus?.configured ? 'success' : 'warning'}>
              {emailStatus?.configured
                ? `Active (${String(emailStatus.provider || '').toUpperCase()})`
                : 'Provider Pending'}
            </Badge>
            <Badge variant={isSuperAdmin ? 'success' : 'navy'}>
              <Lock className="mr-1 inline h-3 w-3" /> {isSuperAdmin ? 'Write Enabled' : 'Read-Only'}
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

        {/* Non-Secret Email Settings Form */}
        <form onSubmit={handleSaveEmailSettings} className="mt-4 space-y-4">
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

          {isSuperAdmin && isEmailDirty && (
            <div className="flex flex-col gap-3 rounded-xl border border-[#159BD7]/25 bg-[#F4FAFF] p-3.5 sm:flex-row sm:items-end">
              <div className="flex-1">
                <FormInput
                  label="Audit Change Reason (Mandatory)"
                  required
                  value={emailReason}
                  onChange={(e) => setEmailReason(e.target.value)}
                  placeholder="Enter reason for updating email gateway settings (min 5 characters)..."
                />
              </div>
              <Button type="submit" variant="primary" size="sm" disabled={savingEmailSettings}>
                <CheckCircle2 className="h-4 w-4" />{' '}
                {savingEmailSettings ? 'Saving...' : 'Save Email Settings'}
              </Button>
            </div>
          )}
        </form>

        {/* COMPLETE VISUAL EMAIL TEMPLATE DESIGN STUDIO (ALL 41 TEMPLATES) */}
        <div className="mt-6 border-t border-[#E5EAF0] pt-5">
          <Suspense
            fallback={
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#64748B]">
                <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" /> Loading Email Template Design Studio...
              </div>
            }
          >
            <EmailTemplateStudio
              disabledTemplates={disabledTemplates}
              onToggleTemplate={toggleDisabledTemplate}
              isSuperAdmin={isSuperAdmin}
              onNotify={onNotify}
            />
          </Suspense>
        </div>

        {/* Structured Delivery Logs */}
        <div className="mt-6 border-t border-[#E5EAF0] pt-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-[#16324F]">
              Recent Email Delivery Logs ({emailLogs.length})
            </h3>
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
