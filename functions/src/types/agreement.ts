export type AgreementType =
  | 'Candidate Work Agreement'
  | 'Confidentiality Agreement'
  | 'Data Protection Agreement'
  | 'Training Agreement'
  | 'Project-Specific Agreement'
  | 'Additional Terms Agreement';

export type AgreementStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export interface AgreementClause {
  id: string;
  heading: string;
  body: string;
  order: number;
}

export interface AgreementApplicability {
  roles: string[];
  projectIds: string[];
  mandatory: boolean;
  requireReacceptanceOnNewVersion: boolean;
}

export interface AgreementDraftInput {
  title: string;
  agreementType: AgreementType;
  description: string;
  contentBody: string;
  clauses: Array<{ id?: string; heading: string; body: string; order?: number }>;
  effectiveDate: string;
  expiryDate?: string | null;
  language?: string;
  applicability?: Partial<AgreementApplicability>;
  versionBump?: 'minor' | 'major';
}

export interface SanitizedAgreementContent {
  title: string;
  agreementType: AgreementType;
  description: string;
  contentBody: string;
  clauses: AgreementClause[];
  effectiveDate: string;
  expiryDate: string | null;
  language: string;
  applicability: AgreementApplicability;
}

export type OtpChallengeStatus = 'PENDING' | 'VERIFIED' | 'EXPIRED' | 'LOCKED' | 'CONSUMED';
