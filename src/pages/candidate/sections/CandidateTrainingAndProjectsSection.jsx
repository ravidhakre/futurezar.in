import React, { useState } from 'react';
import {
  BookOpen,
  Briefcase,
  CheckCircle2,
  KeyRound,
  MapPin,
  PlayCircle,
  Search,
  Smartphone,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import DataTable from '../../../components/common/DataTable';
import Modal from '../../../components/common/Modal';
import LockedFeatureBanner from './LockedFeatureBanner';

export function CandidateTrainingSection({ training, permissions, onNavigate }) {
  if (!permissions.canAccessTraining) {
    return (
      <LockedFeatureBanner
        title="Training Dashboard Unlocks Upon Approval"
        reason="Once your KYC verification and Participant Agreement are approved, your mandatory SOP training modules and hour targets will appear here."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Approved"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const pct = Math.min(100, Math.round((training.completedHours / Math.max(1, training.targetHours)) * 100));

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Training Dashboard</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Complete all mandatory SOP modules and meet your training hour target to qualify for active project work.
            </p>
          </div>
          <Badge variant="success">Assessment: {training.assessmentScore}</Badge>
        </div>

        <div className="mt-6 rounded-2xl border border-[#159BD7]/20 bg-[#EAF7FF]/55 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-[#16324F]">
            <span>Training Hours Progress</span>
            <span className="text-[#159BD7]">
              {training.completedHours} / {training.targetHours} hrs ({pct}%)
            </span>
          </div>
          <div className="mt-2.5 h-3 w-full overflow-hidden rounded-full bg-white">
            <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {training.modules.map((mod) => (
          <Card key={mod.id}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-[#159BD7]">{mod.id}</span>
                  <span className="text-xs text-[#64748B]">• {mod.durationHours} hrs</span>
                  {mod.mandatory && <Badge variant="orange">Mandatory</Badge>}
                </div>
                <h2 className="mt-1.5 font-display text-base font-bold text-[#16324F]">{mod.title}</h2>
              </div>
              <Badge autoStatus>{mod.status}</Badge>
            </div>
            <div className="mt-4 h-2 w-full rounded-full bg-[#EAF7FF]">
              <div className="h-full rounded-full bg-[#159BD7]" style={{ width: `${mod.progress}%` }} />
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-[#64748B]">
              <span>Progress</span>
              <span className="font-bold text-[#16324F]">{mod.progress}%</span>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function CandidateProjectsSection({ projects, permissions, onNavigate }) {
  const [selected, setSelected] = useState(null);

  if (!permissions.canViewProjects) {
    return (
      <LockedFeatureBanner
        title="Projects Unlock During Training"
        reason="Your assigned AI training project details become visible once your account is approved and enters Training Active."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Training Active"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-[#16324F]">My Projects</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          View assigned project scopes, SOP targets, and read-only approved payout rates.
        </p>
      </div>

      <DataTable
        columns={[
          {
            key: 'name',
            label: 'Project',
            render: (r) => (
              <div>
                <div className="font-bold text-[#16324F]">{r.name}</div>
                <div className="text-xs text-[#64748B]">{r.id} • {r.role}</div>
              </div>
            ),
          },
          { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
          { key: 'workMode', label: 'Work Mode' },
          { key: 'rateLabel', label: 'Rate (Read-Only)' },
          { key: 'assignedStatus', label: 'Status', render: (r) => <Badge autoStatus>{r.assignedStatus}</Badge> },
          {
            key: 'action',
            label: 'Action',
            align: 'right',
            render: (r) => (
              <Button size="sm" variant="outline" onClick={() => setSelected(r)}>
                Details
              </Button>
            ),
          },
        ]}
        data={projects}
        searchableKeys={['name', 'industry', 'location', 'role']}
      />

      <Modal
        isOpen={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.name}
        subtitle={selected ? `${selected.id} • ${selected.industry} • ${selected.workMode}` : ''}
      >
        {selected && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-1 gap-3 rounded-2xl bg-[#F5F8FA] p-4 sm:grid-cols-2">
              <div>
                <div className="text-xs text-[#64748B]">Location</div>
                <div className="mt-0.5 flex items-center gap-1 font-semibold text-[#16324F]">
                  <MapPin className="h-3.5 w-3.5 text-[#159BD7]" /> {selected.location}
                </div>
              </div>
              <div>
                <div className="text-xs text-[#64748B]">Supervisor</div>
                <div className="mt-0.5 font-semibold text-[#16324F]">{selected.supervisor}</div>
              </div>
              <div>
                <div className="text-xs text-[#64748B]">Approved Hours / Target</div>
                <div className="mt-0.5 font-bold text-[#159BD7]">
                  {selected.completedHours} / {selected.targetHours} hrs
                </div>
              </div>
              <div>
                <div className="text-xs text-[#64748B]">Read-Only Rate</div>
                <div className="mt-0.5 font-bold text-[#16324F]">{selected.rateLabel}</div>
              </div>
            </div>
            <p className="text-sm leading-relaxed text-[#64748B]">{selected.description}</p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSelected(null)}>Close</Button>
              {permissions.canSubmitDailyReport && (
                <Button variant="cta" onClick={() => { setSelected(null); onNavigate('/candidate/daily-reports'); }}>
                  Open Daily Work Reports
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function CandidateRecordingAppSection({ recordingApp, profile, permissions, onNavigate }) {
  if (!permissions.canAccessRecordingApp) {
    return (
      <LockedFeatureBanner
        title="Recording App Access Locked"
        reason="Recording App credentials and device pairing activate once your account is Approved."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Approved"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const device = profile.recordingDevice;
  const boundDevice = device
    ? device.customModel
      ? `${device.brand} (${device.customModel})`
      : `${device.brand} ${device.model} (${device.deviceType})`
    : recordingApp.deviceBound;

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Recording App Access</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Device-bound access status for FutureZar Capture. App provisioning tokens are issued strictly by backend services.
            </p>
          </div>
          <Badge variant="success">{recordingApp.accessStatus}</Badge>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#64748B]">
              <Smartphone className="h-4 w-4 text-[#159BD7]" /> Bound Smartphone
            </div>
            <div className="mt-1.5 font-display text-sm font-bold text-[#16324F]">{boundDevice}</div>
          </div>
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#64748B]">
              <KeyRound className="h-4 w-4 text-[#FF8A35]" /> Masked Pairing ID
            </div>
            <div className="mt-1.5 font-mono text-sm font-bold text-[#16324F]">{recordingApp.accessCodeMasked}</div>
          </div>
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#64748B]">
              <Briefcase className="h-4 w-4 text-[#159BD7]" /> Last Sync
            </div>
            <div className="mt-1.5 font-display text-sm font-bold text-[#16324F]">{recordingApp.lastSync}</div>
          </div>
        </div>

        <div className="mt-6">
          <h2 className="font-display text-base font-bold text-[#16324F]">Device Readiness Checklist</h2>
          <div className="mt-3 space-y-2.5">
            {recordingApp.checklist.map((item) => (
              <div key={item.label} className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF0] p-3 text-sm text-[#16324F]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button variant="cta" size="sm" onClick={() => onNavigate('/candidate/app-download')}>
            Go to App Download
          </Button>
          <Button variant="outline" size="sm" onClick={() => onNavigate('/candidate/tutorials')}>
            View Setup Tutorials
          </Button>
        </div>
      </Card>
    </div>
  );
}

export function CandidateTutorialsSection({ tutorials, permissions, onNavigate }) {
  const [query, setQuery] = useState('');

  if (!permissions.canAccessTutorials) {
    return (
      <LockedFeatureBanner
        title="Tutorials & SOP Library Locked"
        reason="SOP guides open as soon as your registration enters HR Verification."
        currentState={permissions.lifecycleState}
        requiredStateLabel="HR Verification"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const filtered = tutorials.filter(
    (t) =>
      t.title.toLowerCase().includes(query.toLowerCase()) ||
      t.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Tutorials &amp; Instructions</h1>
          <p className="mt-1 text-sm text-[#64748B]">Step-by-step capture standards, privacy checklists, and reporting workflows.</p>
        </div>
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tutorials..."
            className="w-full rounded-xl border border-[#E5EAF0] bg-white py-2 pl-9 pr-3 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
          />
        </div>
      </div>

      <div className="space-y-4">
        {filtered.map((tut) => (
          <Card key={tut.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="sky">{tut.category}</Badge>
                <Badge variant="neutral">{tut.level}</Badge>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#64748B]">
                <PlayCircle className="h-3.5 w-3.5 text-[#159BD7]" /> {tut.duration}
              </span>
            </div>
            <h2 className="mt-3 font-display text-lg font-bold text-[#16324F]">{tut.title}</h2>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-[#64748B]">
              {tut.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </Card>
        ))}
        {filtered.length === 0 && (
          <Card className="py-10 text-center text-sm text-[#64748B]">
            <BookOpen className="mx-auto h-7 w-7 text-[#64748B]/50" />
            <p className="mt-2">No tutorials match &ldquo;{query}&rdquo;.</p>
          </Card>
        )}
      </div>
    </div>
  );
}
