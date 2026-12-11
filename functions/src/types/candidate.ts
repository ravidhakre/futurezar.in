export type RoleClaim =
  | 'candidate'
  | 'vendor'
  | 'corporate'
  | 'hr'
  | 'management'
  | 'admin'
  | 'super_admin';

export type CandidateLifecycleState =
  | 'Registration Pending'
  | 'HR Verification'
  | 'KYC Pending'
  | 'Agreement Pending'
  | 'Under Review'
  | 'Approved'
  | 'Training Active'
  | 'Training Completed'
  | 'Work Active'
  | 'Suspended'
  | 'Rejected';

export interface RecordingDevice {
  deviceType: 'Android' | 'iPhone';
  brand: string;
  model: string;
  customModel: string;
}

export interface CandidateProfileCreateInput {
  fullName: string;
  mobile: string;
  state: string;
  city: string;
  pinCode: string;
  education: string;
  workPreference: string;
  preferredIndustry: string;
  recordingDevice: RecordingDevice;
  termsAccepted: boolean;
}

export interface CandidateProfileUpdateInput {
  fullName?: string;
  mobile?: string;
  state?: string;
  city?: string;
  pinCode?: string;
  education?: string;
  workPreference?: string;
  preferredIndustry?: string;
  recordingDevice?: RecordingDevice;
}

export interface CandidateStatusHistoryRecord {
  id?: string;
  candidateUid: string;
  candidateId: string;
  previousStatus: CandidateLifecycleState | null;
  newStatus: CandidateLifecycleState;
  actorUid: string;
  actorRole: RoleClaim | 'system';
  reason: string;
  createdAt: unknown;
}

export interface AuthContextInfo {
  uid: string;
  email?: string;
  emailVerified: boolean;
  role: RoleClaim | null;
}
