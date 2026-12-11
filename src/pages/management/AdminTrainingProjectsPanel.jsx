import React, { useState } from 'react';
import { FolderKanban, GraduationCap, Plus, Users } from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import DataTable from '../../components/common/DataTable';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import {
  callCreateOrUpdateProject,
  callCreateTrainingProgram,
  callUpdateProjectStatus,
} from '../../services/trainingProjectsService';
import { useAuth } from '../../context/AuthContext';

export default function AdminTrainingProjectsPanel({ onNotify }) {
  const { user, role } = useAuth();
  const isAdminLive = Boolean(user && ['admin', 'super_admin'].includes(role || ''));

  const [subTab, setSubTab] = useState('projects');
  const [busy, setBusy] = useState(false);

  const [projects, setProjects] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'PRJ-FZ-401',
            title: 'Household Kitchen Activity Capture v2',
            industry: 'Household Activities',
            workMode: 'Remote / Home',
            location: 'Pan-India',
            hourlyRateInr: 150,
            requiredWorkers: 120,
            status: 'ACTIVE',
          },
          {
            id: 'PRJ-FZ-402',
            title: 'Warehouse Parcel Sorting Telemetry',
            industry: 'Logistics & Warehousing',
            workMode: 'On-Site',
            location: 'Pune & Bengaluru',
            hourlyRateInr: 180,
            requiredWorkers: 60,
            status: 'ACTIVE',
          },
        ]
      : []
  );

  const [programs, setPrograms] = useState(
    import.meta.env.DEV
      ? [
          {
            id: 'TRN-SOP-01',
            title: 'Real-World Capture & Privacy SOP',
            industry: 'Household Activities',
            durationDays: 7,
            minRequiredHours: 50,
            targetHours: 75,
            passingScore: 80,
            status: 'ACTIVE',
          },
        ]
      : []
  );

  const [newProj, setNewProj] = useState({
    title: '',
    industry: 'Household Activities',
    description: '',
    requirements: 'Approved KYC, signed Agreement, and completed 50h SOP training.',
    instructions: 'Follow camera framing, privacy redaction, and daily QA checklist.',
    workMode: 'Hybrid',
    location: 'Pan-India',
    requiredWorkers: '25',
    startDate: '2026-12-15',
    hourlyRateInr: '150',
    status: 'ACTIVE',
  });

  const [newProg, setNewProg] = useState({
    title: '',
    industry: 'Household Activities',
    description: 'Structured 7–10 day onboarding training (minimum 50 hours, configurable up to 100 hours). No guaranteed income claims.',
    durationDays: '7',
    minRequiredHours: '50',
    targetHours: '80',
    passingScore: '80',
  });

  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!newProj.title.trim() || !newProj.description.trim()) return;
    setBusy(true);
    try {
      let id = `PRJ-FZ-${403 + projects.length}`;
      if (isAdminLive) {
        const res = await callCreateOrUpdateProject({
          ...newProj,
          requiredWorkers: Number(newProj.requiredWorkers) || 25,
          hourlyRateInr: Number(newProj.hourlyRateInr) || 150,
        });
        id = res.projectId;
      }
      setProjects((prev) => [
        {
          id,
          title: newProj.title.trim(),
          industry: newProj.industry,
          workMode: newProj.workMode,
          location: newProj.location,
          hourlyRateInr: Number(newProj.hourlyRateInr) || 150,
          requiredWorkers: Number(newProj.requiredWorkers) || 25,
          status: newProj.status,
        },
        ...prev,
      ]);
      setNewProj((p) => ({ ...p, title: '', description: '' }));
      onNotify?.(`Project ${id} created with immutable rate snapshot.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to create project.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleProjectStatus = async (row, nextStatus) => {
    setBusy(true);
    try {
      if (isAdminLive) {
        await callUpdateProjectStatus({
          projectId: row.id,
          status: nextStatus,
          reason: `Admin changed project status to ${nextStatus}.`,
        });
      }
      setProjects((prev) => prev.map((p) => (p.id === row.id ? { ...p, status: nextStatus } : p)));
      onNotify?.(`Project ${row.id} status changed to ${nextStatus}.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to change project status.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProgram = async (e) => {
    e.preventDefault();
    if (!newProg.title.trim()) return;
    setBusy(true);
    try {
      let id = `TRN-SOP-0${programs.length + 1}`;
      if (isAdminLive) {
        const res = await callCreateTrainingProgram({
          ...newProg,
          durationDays: Number(newProg.durationDays) || 7,
          minRequiredHours: Number(newProg.minRequiredHours) || 50,
          targetHours: Number(newProg.targetHours) || 80,
          passingScore: Number(newProg.passingScore) || 80,
          materials: [
            { title: 'Core Capture & Privacy SOP', category: 'SOP', durationMinutes: 120, mandatory: true },
          ],
        });
        id = res.programId;
      }
      setPrograms((prev) => [
        {
          id,
          title: newProg.title.trim(),
          industry: newProg.industry,
          durationDays: Number(newProg.durationDays) || 7,
          minRequiredHours: Number(newProg.minRequiredHours) || 50,
          targetHours: Number(newProg.targetHours) || 80,
          passingScore: Number(newProg.passingScore) || 80,
          status: 'ACTIVE',
        },
        ...prev,
      ]);
      setNewProg((p) => ({ ...p, title: '' }));
      onNotify?.(`Training program ${id} created.`);
    } catch (err) {
      onNotify?.(err?.message || 'Unable to create training program.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
            Training &amp; Project Management
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Configure 7–10 day training tracks (50–100 hours), create projects with historical rate snapshots, and manage lifecycle status.
          </p>
        </div>
        <div className="flex rounded-xl border border-[#E5EAF0] bg-white p-1">
          {[
            { id: 'projects', label: 'Projects', icon: FolderKanban },
            { id: 'training', label: 'Training Programs', icon: GraduationCap },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                  subTab === t.id ? 'bg-[#16324F] text-white' : 'text-[#64748B] hover:text-[#16324F]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {subTab === 'projects' && (
        <>
          <Card>
            <h2 className="font-display text-lg font-bold text-[#16324F]">Create New AI Training Project</h2>
            <form onSubmit={handleCreateProject} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <FormInput label="Project Title" required value={newProj.title} onChange={(e) => setNewProj({ ...newProj, title: e.target.value })} placeholder="e.g., Retail Shelf Audit Capture v1" />
                <FormInput label="Industry" required value={newProj.industry} onChange={(e) => setNewProj({ ...newProj, industry: e.target.value })} />
                <FormSelect label="Work Mode" value={newProj.workMode} onChange={(e) => setNewProj({ ...newProj, workMode: e.target.value })} options={['Remote / Home', 'On-Site', 'Field-Based', 'Hybrid']} />
                <FormInput label="Location" value={newProj.location} onChange={(e) => setNewProj({ ...newProj, location: e.target.value })} />
                <FormInput label="Required Workers" type="number" min="1" value={newProj.requiredWorkers} onChange={(e) => setNewProj({ ...newProj, requiredWorkers: e.target.value })} />
                <FormInput label="Hourly Rate Snapshot (₹)" type="number" min="1" value={newProj.hourlyRateInr} onChange={(e) => setNewProj({ ...newProj, hourlyRateInr: e.target.value })} />
              </div>
              <FormTextarea label="Description" required rows={2} value={newProj.description} onChange={(e) => setNewProj({ ...newProj, description: e.target.value })} placeholder="Describe project workflow, deliverables, and QA scope..." />
              <div className="flex justify-end">
                <Button type="submit" variant="cta" size="sm" disabled={busy}>
                  <Plus className="h-4 w-4" /> Create Project &amp; Rate Snapshot
                </Button>
              </div>
            </form>
          </Card>

          <DataTable
            columns={[
              { key: 'id', label: 'Project ID' },
              { key: 'title', label: 'Title', render: (r) => <span className="font-semibold text-[#16324F]">{r.title}</span> },
              { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
              { key: 'workMode', label: 'Mode' },
              { key: 'hourlyRateInr', label: 'Rate', render: (r) => `₹${r.hourlyRateInr}/hr` },
              { key: 'requiredWorkers', label: 'Capacity', render: (r) => <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {r.requiredWorkers}</span> },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
              {
                key: 'action',
                label: 'Controls',
                align: 'right',
                render: (r) => (
                  <div className="inline-flex gap-1.5">
                    {r.status === 'ACTIVE' && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => handleToggleProjectStatus(r, 'PAUSED')}>
                        Pause
                      </Button>
                    )}
                    {r.status === 'PAUSED' && (
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => handleToggleProjectStatus(r, 'ACTIVE')}>
                        Resume
                      </Button>
                    )}
                    {r.status !== 'ARCHIVED' && (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleToggleProjectStatus(r, 'ARCHIVED')}>
                        Archive
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
            data={projects}
            searchableKeys={['id', 'title', 'industry', 'location']}
            filterKey="status"
          />
        </>
      )}

      {subTab === 'training' && (
        <>
          <Card>
            <h2 className="font-display text-lg font-bold text-[#16324F]">Create Configurable Training Program</h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Default 7–10 days, minimum 50 hours, configurable target up to 100 hours. Completion qualifies candidates for project evaluation without implying guaranteed income.
            </p>
            <form onSubmit={handleCreateProgram} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <FormInput label="Program Title" required value={newProg.title} onChange={(e) => setNewProg({ ...newProg, title: e.target.value })} placeholder="e.g., Industrial Robotics Safety & Capture SOP" />
                <FormInput label="Industry" value={newProg.industry} onChange={(e) => setNewProg({ ...newProg, industry: e.target.value })} />
                <FormInput label="Duration (Days)" type="number" min="1" max="60" value={newProg.durationDays} onChange={(e) => setNewProg({ ...newProg, durationDays: e.target.value })} />
                <FormInput label="Min Required Hours" type="number" min="1" max="100" value={newProg.minRequiredHours} onChange={(e) => setNewProg({ ...newProg, minRequiredHours: e.target.value })} />
                <FormInput label="Target Hours (<= 100)" type="number" min="1" max="100" value={newProg.targetHours} onChange={(e) => setNewProg({ ...newProg, targetHours: e.target.value })} />
                <FormInput label="Passing Score (%)" type="number" min="50" max="100" value={newProg.passingScore} onChange={(e) => setNewProg({ ...newProg, passingScore: e.target.value })} />
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="cta" size="sm" disabled={busy}>
                  <Plus className="h-4 w-4" /> Create Training Program
                </Button>
              </div>
            </form>
          </Card>

          <DataTable
            columns={[
              { key: 'id', label: 'Program ID' },
              { key: 'title', label: 'Title', render: (r) => <span className="font-semibold text-[#16324F]">{r.title}</span> },
              { key: 'industry', label: 'Industry', render: (r) => <Badge variant="sky">{r.industry}</Badge> },
              { key: 'durationDays', label: 'Duration', render: (r) => `${r.durationDays} days` },
              { key: 'minRequiredHours', label: 'Min / Target Hrs', render: (r) => `${r.minRequiredHours}h / ${r.targetHours}h` },
              { key: 'passingScore', label: 'Pass Score', render: (r) => `${r.passingScore}%` },
              { key: 'status', label: 'Status', render: (r) => <Badge autoStatus>{r.status}</Badge> },
            ]}
            data={programs}
            searchableKeys={['id', 'title', 'industry']}
          />
        </>
      )}
    </div>
  );
}
