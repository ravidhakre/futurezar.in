import type {
  ProjectInput,
  ProjectResource,
  ProjectStatus,
  TrainingMaterial,
  TrainingProgramInput,
} from '../types/trainingProjects';
import { sanitizeStructuredText } from './agreementDomain';

export const ALLOWED_PROJECT_STATUSES = new Set<ProjectStatus>([
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'CLOSED',
  'ARCHIVED',
]);

export const TRAINING_ELIGIBLE_LIFECYCLE_STATES = new Set<string>([
  'Approved',
  'Training Active',
  'Training Completed',
  'Work Active',
]);

export const PROJECT_VISIBLE_LIFECYCLE_STATES = new Set<string>([
  'Training Active',
  'Training Completed',
  'Work Active',
]);

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_URL_REGEX = /^https:\/\/[^\s<>"']{5,300}$/i;

export function validateTrainingProgramInput(raw: unknown): {
  ok: boolean;
  data?: {
    title: string;
    industry: string;
    description: string;
    durationDays: number;
    minRequiredHours: number;
    targetHours: number;
    passingScore: number;
    materials: TrainingMaterial[];
  };
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid training program payload.' };
  }
  const input = raw as Partial<TrainingProgramInput>;

  const title = sanitizeStructuredText(input.title, 'title', 3, 140);
  if (!title.ok || !title.value) return { ok: false, error: title.error };

  const industry = sanitizeStructuredText(input.industry, 'industry', 2, 80);
  if (!industry.ok || !industry.value) return { ok: false, error: industry.error };

  const desc = sanitizeStructuredText(input.description, 'description', 10, 2000);
  if (!desc.ok || !desc.value) return { ok: false, error: desc.error };

  const durationDays = Number(input.durationDays ?? 7);
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 60) {
    return { ok: false, error: 'durationDays must be an integer between 1 and 60 (default 7–10 days).' };
  }

  const minRequiredHours = Number(input.minRequiredHours ?? 50);
  if (!Number.isFinite(minRequiredHours) || minRequiredHours < 1 || minRequiredHours > 100) {
    return { ok: false, error: 'minRequiredHours must be between 1 and 100 (default 50).' };
  }

  const targetHours = Number(input.targetHours ?? Math.max(50, minRequiredHours));
  if (!Number.isFinite(targetHours) || targetHours < minRequiredHours || targetHours > 100) {
    return {
      ok: false,
      error: 'targetHours must be >= minRequiredHours and configurable up to 100 hours.',
    };
  }

  const passingScore = Number(input.passingScore ?? 80);
  if (!Number.isFinite(passingScore) || passingScore < 50 || passingScore > 100) {
    return { ok: false, error: 'passingScore must be between 50 and 100.' };
  }

  const rawMaterials = Array.isArray(input.materials) ? input.materials : [];
  if (rawMaterials.length === 0 || rawMaterials.length > 30) {
    return { ok: false, error: 'Training program must define between 1 and 30 materials/modules.' };
  }

  const materials: TrainingMaterial[] = [];
  for (let i = 0; i < rawMaterials.length; i += 1) {
    const m = rawMaterials[i] || {};
    const mTitle = sanitizeStructuredText(m.title, `materials[${i}].title`, 3, 140);
    if (!mTitle.ok || !mTitle.value) return { ok: false, error: mTitle.error };
    const cat = sanitizeStructuredText(m.category || 'SOP Module', `materials[${i}].category`, 2, 60);
    const dur = Number(m.durationMinutes ?? 60);
    if (!Number.isFinite(dur) || dur < 5 || dur > 1200) {
      return { ok: false, error: `materials[${i}].durationMinutes must be between 5 and 1200.` };
    }
    const urlStr = typeof m.resourceUrl === 'string' ? m.resourceUrl.trim() : '';
    if (urlStr && !SAFE_URL_REGEX.test(urlStr)) {
      return { ok: false, error: `materials[${i}].resourceUrl must be a safe https:// URL.` };
    }
    materials.push({
      id: typeof m.id === 'string' && /^[A-Za-z0-9_-]{2,40}$/.test(m.id) ? m.id : `MOD-${i + 1}`,
      title: mTitle.value,
      category: cat.value || 'SOP Module',
      durationMinutes: dur,
      resourceUrl: urlStr,
      mandatory: m.mandatory !== false,
    });
  }

  return {
    ok: true,
    data: {
      title: title.value,
      industry: industry.value,
      description: desc.value,
      durationDays,
      minRequiredHours,
      targetHours,
      passingScore,
      materials,
    },
  };
}

export function validateProjectInput(raw: unknown): {
  ok: boolean;
  data?: {
    title: string;
    industry: string;
    description: string;
    requirements: string;
    instructions: string;
    workMode: ProjectInput['workMode'];
    location: string;
    requiredWorkers: number;
    startDate: string;
    endDate: string | null;
    hourlyRateInr: number;
    trainingProgramId: string | null;
    corporateClientUid: string | null;
    assignedVendorUids: string[];
    resources: ProjectResource[];
    status: ProjectStatus;
  };
  error?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid project payload.' };
  }
  const input = raw as Partial<ProjectInput>;

  const title = sanitizeStructuredText(input.title, 'title', 3, 160);
  if (!title.ok || !title.value) return { ok: false, error: title.error };

  const industry = sanitizeStructuredText(input.industry, 'industry', 2, 80);
  if (!industry.ok || !industry.value) return { ok: false, error: industry.error };

  const description = sanitizeStructuredText(input.description, 'description', 10, 3000);
  if (!description.ok || !description.value) return { ok: false, error: description.error };

  const requirements = sanitizeStructuredText(
    input.requirements || 'Completed KYC, Agreement, and approved Training.',
    'requirements',
    5,
    2000
  );
  if (!requirements.ok || !requirements.value) return { ok: false, error: requirements.error };

  const instructions = sanitizeStructuredText(
    input.instructions || 'Follow project capture guidelines and submit daily QA logs.',
    'instructions',
    5,
    4000
  );
  if (!instructions.ok || !instructions.value) return { ok: false, error: instructions.error };

  const allowedModes = new Set(['Remote / Home', 'On-Site', 'Field-Based', 'Hybrid']);
  const workMode = (input.workMode || 'Hybrid') as ProjectInput['workMode'];
  if (!allowedModes.has(workMode)) {
    return { ok: false, error: 'Invalid workMode selected.' };
  }

  const location = sanitizeStructuredText(input.location || 'Pan-India', 'location', 2, 120);
  if (!location.ok || !location.value) return { ok: false, error: location.error };

  const requiredWorkers = Number(input.requiredWorkers ?? 10);
  if (!Number.isInteger(requiredWorkers) || requiredWorkers < 1 || requiredWorkers > 10000) {
    return { ok: false, error: 'requiredWorkers must be an integer between 1 and 10000.' };
  }

  const startDate = typeof input.startDate === 'string' ? input.startDate.trim() : '';
  if (!ISO_DATE_REGEX.test(startDate)) {
    return { ok: false, error: 'startDate must be a valid ISO date (YYYY-MM-DD).' };
  }

  let endDate: string | null = null;
  if (input.endDate !== undefined && input.endDate !== null && String(input.endDate).trim() !== '') {
    const e = String(input.endDate).trim();
    if (!ISO_DATE_REGEX.test(e) || e < startDate) {
      return { ok: false, error: 'endDate must be a valid YYYY-MM-DD date on or after startDate.' };
    }
    endDate = e;
  }

  const hourlyRateInr = Number(input.hourlyRateInr);
  if (!Number.isFinite(hourlyRateInr) || hourlyRateInr <= 0 || hourlyRateInr > 50000) {
    return { ok: false, error: 'hourlyRateInr must be a positive number up to 50000.' };
  }

  const status = (input.status || 'DRAFT') as ProjectStatus;
  if (!ALLOWED_PROJECT_STATUSES.has(status)) {
    return { ok: false, error: 'Invalid project status.' };
  }

  const assignedVendorUids = Array.isArray(input.assignedVendorUids)
    ? Array.from(new Set(input.assignedVendorUids.map((v) => String(v).trim()).filter(Boolean)))
    : [];

  const resources: ProjectResource[] = [];
  if (Array.isArray(input.resources)) {
    for (let i = 0; i < Math.min(input.resources.length, 30); i += 1) {
      const r = input.resources[i] || {};
      const rTitle = sanitizeStructuredText(r.title, `resources[${i}].title`, 2, 120);
      if (!rTitle.ok || !rTitle.value) return { ok: false, error: rTitle.error };
      const rSummary = sanitizeStructuredText(r.summary || rTitle.value, `resources[${i}].summary`, 2, 500);
      const rType = (r.type && ['SOP', 'TUTORIAL', 'CHECKLIST', 'ANNOUNCEMENT'].includes(r.type)
        ? r.type
        : 'SOP') as ProjectResource['type'];
      const rUrl = typeof r.url === 'string' && SAFE_URL_REGEX.test(r.url.trim()) ? r.url.trim() : null;
      resources.push({
        id: typeof r.id === 'string' && /^[A-Za-z0-9_-]{2,40}$/.test(r.id) ? r.id : `RES-${i + 1}`,
        title: rTitle.value,
        type: rType,
        summary: rSummary.value || rTitle.value,
        url: rUrl,
      });
    }
  }

  return {
    ok: true,
    data: {
      title: title.value,
      industry: industry.value,
      description: description.value,
      requirements: requirements.value,
      instructions: instructions.value,
      workMode,
      location: location.value,
      requiredWorkers,
      startDate,
      endDate,
      hourlyRateInr: Math.round(hourlyRateInr * 100) / 100,
      trainingProgramId:
        typeof input.trainingProgramId === 'string' && input.trainingProgramId.trim()
          ? input.trainingProgramId.trim()
          : null,
      corporateClientUid:
        typeof input.corporateClientUid === 'string' && input.corporateClientUid.trim()
          ? input.corporateClientUid.trim()
          : null,
      assignedVendorUids,
      resources,
      status,
    },
  };
}
