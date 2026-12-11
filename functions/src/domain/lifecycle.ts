import { CandidateLifecycleState, RoleClaim } from '../types/candidate';

export const CANDIDATE_LIFECYCLE_STATES: readonly CandidateLifecycleState[] = [
  'Registration Pending',
  'HR Verification',
  'KYC Pending',
  'Agreement Pending',
  'Under Review',
  'Approved',
  'Training Active',
  'Training Completed',
  'Work Active',
  'Suspended',
  'Rejected',
] as const;

/**
 * Strict directed state machine defining all permitted candidate lifecycle transitions.
 */
export const ALLOWED_TRANSITIONS: Record<
  CandidateLifecycleState,
  readonly CandidateLifecycleState[]
> = {
  'Registration Pending': ['HR Verification', 'Rejected'],
  'HR Verification': ['KYC Pending', 'Rejected'],
  'KYC Pending': ['Agreement Pending', 'Under Review', 'Rejected'],
  'Agreement Pending': ['Under Review', 'Rejected'],
  'Under Review': ['Approved', 'KYC Pending', 'Rejected'],
  Approved: ['Training Active', 'Suspended'],
  'Training Active': ['Training Completed', 'Suspended'],
  'Training Completed': ['Work Active', 'Suspended'],
  'Work Active': ['Suspended'],
  Suspended: ['Approved', 'Training Active', 'Work Active', 'Rejected'],
  Rejected: ['HR Verification'], // Admin / Super Admin appeal re-open only
};

/**
 * Transitions permitted for HR staff.
 * HR handles initial screening ONLY — cannot approve KYC, activate work, or unsuspend.
 */
const HR_ALLOWED_EDGES = new Set<string>([
  'Registration Pending->HR Verification',
  'HR Verification->KYC Pending',
  'HR Verification->Rejected',
]);

/**
 * Transitions permitted for Admin & Super Admin.
 */
const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

export function isValidLifecycleState(value: unknown): value is CandidateLifecycleState {
  return (
    typeof value === 'string' &&
    (CANDIDATE_LIFECYCLE_STATES as readonly string[]).includes(value)
  );
}

export interface TransitionValidationResult {
  allowed: boolean;
  code?: 'invalid-argument' | 'permission-denied' | 'failed-precondition';
  message?: string;
}

/**
 * Authoritatively validates a candidate lifecycle state transition on the server.
 * Candidates can NEVER approve themselves or invoke privileged transitions.
 */
export function validateLifecycleTransition(params: {
  currentState: CandidateLifecycleState;
  nextState: unknown;
  actorRole: RoleClaim | null;
  reason: unknown;
}): TransitionValidationResult {
  const { currentState, nextState, actorRole, reason } = params;

  if (!isValidLifecycleState(nextState)) {
    return {
      allowed: false,
      code: 'invalid-argument',
      message: 'Target lifecycle state is invalid.',
    };
  }

  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 500) {
    return {
      allowed: false,
      code: 'invalid-argument',
      message: 'A clear transition reason (5–500 characters) is required.',
    };
  }

  if (!actorRole || !['hr', 'admin', 'super_admin'].includes(actorRole)) {
    return {
      allowed: false,
      code: 'permission-denied',
      message: 'Only authorized HR, Admin, or Super Admin staff may transition candidate lifecycle status.',
    };
  }

  if (currentState === nextState) {
    return {
      allowed: false,
      code: 'failed-precondition',
      message: `Candidate is already in status "${currentState}".`,
    };
  }

  const allowedTargets = ALLOWED_TRANSITIONS[currentState] || [];
  if (!allowedTargets.includes(nextState)) {
    return {
      allowed: false,
      code: 'failed-precondition',
      message: `Invalid lifecycle transition from "${currentState}" to "${nextState}".`,
    };
  }

  if (actorRole === 'hr') {
    const edge = `${currentState}->${nextState}`;
    if (!HR_ALLOWED_EDGES.has(edge)) {
      return {
        allowed: false,
        code: 'permission-denied',
        message: `HR role is not authorized to perform transition "${currentState}" -> "${nextState}".`,
      };
    }
  } else if (!ADMIN_ROLES.has(actorRole)) {
    return {
      allowed: false,
      code: 'permission-denied',
      message: 'Insufficient privileges for lifecycle transition.',
    };
  }

  return { allowed: true };
}

/**
 * Derives synchronized compliance/operational status labels for a lifecycle state.
 */
export function deriveLinkedStatuses(state: CandidateLifecycleState): {
  approvalStatus: string;
  kycStatus?: string;
  agreementStatus?: string;
  trainingStatus?: string;
} {
  switch (state) {
    case 'Registration Pending':
      return { approvalStatus: 'pending', kycStatus: 'locked', agreementStatus: 'locked', trainingStatus: 'not_started' };
    case 'HR Verification':
      return { approvalStatus: 'hr_verification', kycStatus: 'pending_hr', agreementStatus: 'locked', trainingStatus: 'not_started' };
    case 'KYC Pending':
      return { approvalStatus: 'kyc_pending', kycStatus: 'pending', agreementStatus: 'locked', trainingStatus: 'not_started' };
    case 'Agreement Pending':
      return { approvalStatus: 'agreement_pending', kycStatus: 'submitted', agreementStatus: 'pending', trainingStatus: 'not_started' };
    case 'Under Review':
      return { approvalStatus: 'under_review', kycStatus: 'under_review', agreementStatus: 'signed', trainingStatus: 'queued' };
    case 'Approved':
      return { approvalStatus: 'approved', kycStatus: 'approved', agreementStatus: 'executed', trainingStatus: 'ready' };
    case 'Training Active':
      return { approvalStatus: 'approved', trainingStatus: 'in_progress' };
    case 'Training Completed':
      return { approvalStatus: 'approved', trainingStatus: 'completed' };
    case 'Work Active':
      return { approvalStatus: 'approved', trainingStatus: 'completed' };
    case 'Suspended':
      return { approvalStatus: 'suspended' };
    case 'Rejected':
      return { approvalStatus: 'rejected' };
  }
}
