export type TrainingCompletionStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'EXTENDED_RETRAINING'
  | 'COMPLETED_PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED';

export type ProjectStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'CLOSED' | 'ARCHIVED';

export interface TrainingMaterial {
  id: string;
  title: string;
  category: string;
  durationMinutes: number;
  resourceUrl: string;
  mandatory: boolean;
}

export interface TrainingProgramInput {
  programCode?: string;
  title: string;
  industry: string;
  description: string;
  durationDays?: number; // default 7-10
  minRequiredHours?: number; // default 50
  targetHours?: number; // configurable up to 100
  passingScore?: number; // default 80
  materials: Array<{
    id?: string;
    title: string;
    category?: string;
    durationMinutes?: number;
    resourceUrl?: string;
    mandatory?: boolean;
  }>;
}

export interface ProjectResource {
  id: string;
  title: string;
  type: 'SOP' | 'TUTORIAL' | 'CHECKLIST' | 'ANNOUNCEMENT';
  summary: string;
  url: string | null;
}

export interface ProjectInput {
  projectId?: string;
  title: string;
  industry: string;
  description: string;
  requirements: string;
  instructions: string;
  workMode: 'Remote / Home' | 'On-Site' | 'Field-Based' | 'Hybrid';
  location: string;
  requiredWorkers: number;
  startDate: string;
  endDate: string | null;
  hourlyRateInr: number;
  trainingProgramId: string | null;
  corporateClientUid: string | null;
  assignedVendorUids?: string[];
  resources?: Array<{
    id?: string;
    title: string;
    type?: 'SOP' | 'TUTORIAL' | 'CHECKLIST' | 'ANNOUNCEMENT';
    summary?: string;
    url?: string | null;
  }>;
  status?: ProjectStatus;
}
