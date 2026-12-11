export type KycStatus =
  | 'NOT_STARTED'
  | 'DRAFT'
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'RESUBMISSION_REQUIRED'
  | 'APPROVED'
  | 'REJECTED';

export type KycDocumentType =
  | 'IDENTITY_FRONT'
  | 'IDENTITY_BACK'
  | 'ADDRESS_PROOF'
  | 'SELFIE_VERIFICATION';

export type KycVerificationMethod =
  | 'MASKED_DOCUMENT_UPLOAD'
  | 'DIGILOCKER_OFFLINE_REFERENCE'
  | 'PROVIDER_SDK_REFERENCE';

export type KycDocumentUploadStatus =
  | 'PENDING_UPLOAD'
  | 'UPLOADED'
  | 'VALIDATION_FAILED'
  | 'EXPIRED'
  | 'SUPERSEDED';

export type KycMalwareScanStatus =
  | 'PENDING_SCAN'
  | 'SCANNER_NOT_CONFIGURED'
  | 'CLEAN'
  | 'QUARANTINED';

export type KycDocumentReviewStatus =
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'RESUBMISSION_REQUIRED';

export type KycReviewAction =
  | 'DRAFT_CREATED'
  | 'DOCUMENT_UPLOADED'
  | 'SUBMITTED'
  | 'MOVED_TO_UNDER_REVIEW'
  | 'APPROVE'
  | 'REJECT'
  | 'REQUEST_RESUBMISSION';

export interface KycSubmissionDoc {
  submissionId: string;
  candidateUid: string;
  candidateId: string;
  submissionVersion: number;
  documentTypes: KycDocumentType[];
  verificationMethod: KycVerificationMethod;
  verificationProvider: string;
  verificationReference: string | null;
  maskedIdentifier: string | null;
  storageObjectPaths: string[];
  submissionStatus: KycStatus;
  submittedAt: unknown;
  reviewedAt: unknown;
  reviewedBy: string | null;
  reviewReason: string | null;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface KycDocumentMetadataDoc {
  documentId: string;
  candidateUid: string;
  submissionId: string;
  documentType: KycDocumentType;
  storageObjectPath: string;
  originalFilename: string;
  detectedMimeType: string | null;
  fileSize: number;
  uploadStatus: KycDocumentUploadStatus;
  malwareScanStatus: KycMalwareScanStatus;
  documentStatus: KycDocumentReviewStatus;
  uploadedAt: unknown;
  reviewedAt: unknown;
}
