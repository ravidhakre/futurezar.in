import React, { useEffect, useState } from 'react';
import { doc } from 'firebase/firestore';
import { Bell, CheckCircle2, Lock, Send, Settings, ShieldAlert } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { db } from '../../lib/firebase';
import { subscribeTrackedDoc } from '../../lib/realtimeFirestore';
import { callSendPlatformAnnouncement } from '../../services/notificationsSupportService';
import { callUpdateSystemConfig } from '../../services/hrAndAdminService';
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
  const [minWithdrawalInr, setMinWithdrawalInr] = useState('500');
  const [defaultTrainingDays, setDefaultTrainingDays] = useState('7');
  const [defaultMinHours, setDefaultMinHours] = useState('50');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!db || !user || !['admin', 'super_admin'].includes(role || '')) return undefined;
    const unsub = subscribeTrackedDoc(doc(db, 'system_config', 'platform_policy'), {
      onData: (cfg) => {
        if (!cfg) return;
        if (cfg.minWithdrawalInr !== undefined) setMinWithdrawalInr(String(cfg.minWithdrawalInr));
        if (cfg.defaultTrainingDays !== undefined) setDefaultTrainingDays(String(cfg.defaultTrainingDays));
        if (cfg.defaultMinHours !== undefined) setDefaultMinHours(String(cfg.defaultMinHours));
      },
    });
    return () => unsub();
  }, [user, role]);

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
    </div>
  );
}
