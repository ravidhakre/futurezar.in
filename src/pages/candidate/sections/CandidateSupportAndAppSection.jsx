import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Download,
  HelpCircle,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import DataTable from '../../../components/common/DataTable';
import { FormInput, FormSelect, FormTextarea } from '../../../components/common/FormControls';
import { callCreateSupportTicket } from '../../../services/notificationsSupportService';
import LockedFeatureBanner from './LockedFeatureBanner';

export function CandidateNotificationsSection({ notifications, onMarkAllRead }) {
  const [category, setCategory] = useState('All');
  const categories = ['All', ...Array.from(new Set(notifications.map((n) => n.category)))];
  const visible = category === 'All' ? notifications : notifications.filter((n) => n.category === category);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Notifications</h1>
          <p className="mt-1 text-sm text-[#64748B]">Compliance milestones, QA approvals, training alerts, and payout notices.</p>
        </div>
        <Button variant="outline" size="sm" onClick={onMarkAllRead}>
          <CheckCircle2 className="h-4 w-4" /> Mark All Read
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
              category === cat
                ? 'bg-[#16324F] text-white'
                : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {visible.length === 0 ? (
          <Card className="py-10 text-center text-sm text-[#64748B]">
            <Bell className="mx-auto h-7 w-7 text-[#64748B]/50" />
            <p className="mt-2">No notifications in this category.</p>
          </Card>
        ) : (
          visible.map((n) => (
            <Card
              key={n.id}
              padding="p-4 sm:p-5"
              className={n.unread ? 'border-[#159BD7]/35 bg-[#EAF7FF]/45' : ''}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="sky">{n.category}</Badge>
                  {n.unread && <Badge variant="orange">Unread</Badge>}
                </div>
                <span className="text-xs text-[#64748B]">{n.time}</span>
              </div>
              <h2 className="mt-2 font-display text-base font-bold text-[#16324F]">{n.title}</h2>
              <p className="mt-1 text-sm text-[#64748B]">{n.detail}</p>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}

export function CandidateSupportSection({ supportTickets, isDemoActive = false, onAddSupportTicket }) {
  const [category, setCategory] = useState('Recording App');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [createdNotice, setCreatedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!subject.trim() || !message.trim()) return;
    setErrorMsg('');
    setCreatedNotice('');
    setBusy(true);
    try {
      if (isDemoActive) {
        const tkt = {
          id: `TKT-DEMO-${420 + supportTickets.length}`,
          category,
          subject: subject.trim(),
          createdOn: 'Today (DEMO)',
          status: 'Open',
        };
        onAddSupportTicket(tkt);
        setSubject('');
        setMessage('');
        setCreatedNotice(`Demo ticket ${tkt.id} created locally in DEV Demo mode.`);
      } else {
        const res = await callCreateSupportTicket({
          category,
          subject: subject.trim(),
          description: message.trim(),
          priority: 'MEDIUM',
        });
        onAddSupportTicket(res);
        setSubject('');
        setMessage('');
        setCreatedNotice(`Support ticket ${res.ticketNumber} created and queued for support review.`);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to submit support ticket.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Help &amp; Support</h1>
        <p className="mt-1 text-sm text-[#64748B]">Raise questions regarding onboarding, KYC, training SOPs, work reports, or payout statements.</p>
      </div>

      <Card className="max-w-2xl">
        <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
          <HelpCircle className="h-5 w-5 text-[#159BD7]" /> Create Support Ticket
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <FormSelect
            label="Category"
            options={['Recording App', 'KYC & Compliance', 'Training SOP', 'Work Reports & QA', 'Wallet & Payouts', 'Account Access']}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
          <FormInput
            label="Subject"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Short summary of your question"
          />
          <FormTextarea
            label="Details"
            required
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Include project ID, report ID, or device model..."
          />
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {errorMsg}
            </div>
          )}
          {createdNotice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" /> {createdNotice}
            </div>
          )}
          <Button type="submit" variant="cta" size="sm" disabled={busy}>
            <Send className="h-4 w-4" /> {busy ? 'Submitting...' : 'Submit Ticket'}
          </Button>
        </form>
      </Card>

      <DataTable
        columns={[
          { key: 'id', label: 'Ticket ID' },
          { key: 'category', label: 'Category', render: (r) => <Badge variant="sky">{r.category}</Badge> },
          { key: 'subject', label: 'Subject' },
          { key: 'createdOn', label: 'Created' },
          { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
        ]}
        data={supportTickets}
        searchableKeys={['id', 'category', 'subject', 'status']}
      />
    </div>
  );
}

export function CandidateAppDownloadSection({ appDownloads, profile, permissions, onNavigate }) {
  const [downloadNotice, setDownloadNotice] = useState('');

  if (!permissions.canDownloadApp) {
    return (
      <LockedFeatureBanner
        title="App Download Unlocks Upon Approval"
        reason="Official FutureZar Capture app builds become available once your compliance review is approved."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Approved"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const registeredType = profile.recordingDevice?.deviceType || 'Android';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">App Download — FutureZar Capture</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Install the verified FutureZar Capture application matched to your registered smartphone ({registeredType}).
        </p>
      </div>

      {downloadNotice && (
        <div className="flex items-center gap-2 rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF] px-4 py-3 text-xs font-semibold text-[#16324F]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#159BD7]" />
          <span>{downloadNotice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {[
          { key: 'Android', title: 'FutureZar Capture for Android', info: appDownloads.android },
          { key: 'iPhone', title: 'FutureZar Capture for iOS (iPhone)', info: appDownloads.ios },
        ].map((pkg) => {
          const isMatch = registeredType === pkg.key;
          return (
            <Card key={pkg.key} className={isMatch ? 'border-[#159BD7] ring-2 ring-[#159BD7]/15' : ''}>
              <div className="flex items-start justify-between gap-2">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                  <Smartphone className="h-6 w-6" />
                </div>
                {isMatch && <Badge variant="sky">Matched to Your Device</Badge>}
              </div>
              <h2 className="mt-4 font-display text-lg font-bold text-[#16324F]">{pkg.title}</h2>
              <dl className="mt-3 space-y-1.5 text-xs text-[#64748B]">
                <div className="flex justify-between"><span>Version</span><span className="font-semibold text-[#16324F]">{pkg.info.version}</span></div>
                <div className="flex justify-between"><span>Minimum OS</span><span className="font-semibold text-[#16324F]">{pkg.info.minOs}</span></div>
                <div className="flex justify-between"><span>Package Size</span><span className="font-semibold text-[#16324F]">{pkg.info.size}</span></div>
                <div className="flex justify-between"><span>Distribution</span><span className="font-semibold text-[#16324F]">{pkg.info.channel}</span></div>
              </dl>
              <div className="mt-5">
                <Button
                  variant={isMatch ? 'cta' : 'outline'}
                  className="w-full"
                  onClick={() =>
                    setDownloadNotice(
                      `${pkg.title} (${pkg.info.version}) signed binary distribution link will be enabled when Phase 2 backend release storage goes live.`
                    )
                  }
                >
                  <Download className="h-4 w-4" /> Download {pkg.key} Package
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
