import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  FileSignature,
  History,
  Landmark,
  Loader2,
  Lock,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../../../components/common/FormControls';
import LockedFeatureBanner from './LockedFeatureBanner';
import {
  KYC_DOCUMENT_SLOTS,
  startOrGetKycDraft,
  submitKycPacket,
  uploadKycDocumentSecurely,
} from '../../../services/kycService';
import { callSubmitCandidateBankDetails } from '../../../services/bankService';
import {
  callInitiateAgreementAcceptanceOtp,
  callVerifyOtpAndAcceptAgreement,
} from '../../../services/agreementService';

export function CandidateKycSection({
  kyc,
  backendKycState = null,
  isDemoActive = false,
  permissions,
  kycDraftSubmitted,
  onSubmitKycDraft,
  onKycUpdated,
  onNavigate,
}) {
  const [idType, setIdType] = useState('Aadhaar (Masked / Offline XML)');
  const [lastFour, setLastFour] = useState('');
  const [docConfirmed, setDocConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [busySlot, setBusySlot] = useState('');
  const [submittingBackend, setSubmittingBackend] = useState(false);
  const [activeDraftId, setActiveDraftId] = useState('');

  if (!permissions.canViewKyc) {
    return (
      <LockedFeatureBanner
        title="KYC Verification Unavailable"
        reason="Your application status does not permit KYC submission. Contact Support for assistance."
        currentState={permissions.lifecycleState}
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel="Contact Support"
        onAction={() => onNavigate('/candidate/support')}
      />
    );
  }

  if (['Registration Pending', 'HR Verification'].includes(permissions.lifecycleState)) {
    return (
      <LockedFeatureBanner
        title="KYC Unlocks After HR Verification"
        reason="FutureZar requests identity verification only after initial HR screening is approved, minimizing unnecessary PII collection."
        currentState={permissions.lifecycleState}
        requiredStateLabel="KYC Pending"
        actionLabel="Review My Profile"
        onAction={() => onNavigate('/candidate/profile')}
      />
    );
  }

  const liveSummary = backendKycState?.summary || null;
  const liveSubmissions = backendKycState?.submissions || [];
  const liveDocuments = backendKycState?.documents || [];
  const liveHistory = backendKycState?.reviewHistory || [];
  const latestSubmission = liveSubmissions[0] || null;
  const effectiveKycStatus = !isDemoActive && liveSummary
    ? liveSummary.kycStatus
    : kycDraftSubmitted
      ? 'SUBMITTED'
      : permissions.meta.kycStatus;

  const canUploadLive =
    !isDemoActive &&
    Boolean(backendKycState) &&
    ['NOT_STARTED', 'DRAFT', 'RESUBMISSION_REQUIRED'].includes(String(effectiveKycStatus));

  const currentDraftSubmissionId =
    activeDraftId ||
    (latestSubmission?.submissionStatus === 'DRAFT' ? latestSubmission.id : '');

  const handleLiveUpload = async (docType, file) => {
    if (!file) return;
    setError('');
    setStatusMessage('');
    setBusySlot(docType);
    try {
      let submissionId = currentDraftSubmissionId;
      if (!submissionId) {
        const draft = await startOrGetKycDraft({ verificationMethod: 'MASKED_DOCUMENT_UPLOAD' });
        submissionId = draft.submissionId;
        setActiveDraftId(submissionId);
      }
      const uploaded = await uploadKycDocumentSecurely({
        submissionId,
        documentType: docType,
        file,
      });
      setStatusMessage(
        `${docType} verified (${uploaded.detectedMimeType}, ${Math.round(uploaded.fileSize / 1024)} KB) in private storage.`
      );
      if (onKycUpdated) onKycUpdated();
    } catch (err) {
      setError(err?.message || 'Document upload or binary MIME verification failed.');
    } finally {
      setBusySlot('');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMessage('');

    if (!/^\d{4}$/.test(lastFour)) {
      setError('Enter ONLY the last 4 digits (never enter a full 12-digit Aadhaar or PAN number).');
      return;
    }

    if (isDemoActive || !backendKycState) {
      if (!docConfirmed) {
        setError('Confirm that this is a simulated demo submission (no real identity files uploaded).');
        return;
      }
      onSubmitKycDraft();
      return;
    }

    if (!currentDraftSubmissionId) {
      setError('Upload required KYC documents first to initialize your draft submission.');
      return;
    }

    setSubmittingBackend(true);
    try {
      const maskedIdentifier = `XXXX-XXXX-${lastFour}`;
      await submitKycPacket({
        submissionId: currentDraftSubmissionId,
        maskedIdentifier,
      });
      setActiveDraftId('');
      setStatusMessage('KYC packet submitted and moved to UNDER_REVIEW for authorized Admin verification.');
      if (onKycUpdated) onKycUpdated();
    } catch (err) {
      setError(err?.message || 'Unable to submit KYC packet.');
    } finally {
      setSubmittingBackend(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">KYC Verification</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Identity documents upload strictly to private server-controlled storage with binary MIME verification. Never enter full Aadhaar numbers or OTPs.
            </p>
          </div>
          <Badge variant={effectiveKycStatus === 'APPROVED' ? 'success' : effectiveKycStatus === 'RESUBMISSION_REQUIRED' || effectiveKycStatus === 'REJECTED' ? 'orange' : permissions.meta.badgeVariant}>
            KYC: {effectiveKycStatus}
          </Badge>
        </div>

        {/* Review Reason Alert for Resubmission or Rejection */}
        {!isDemoActive &&
          latestSubmission?.reviewReason &&
          ['RESUBMISSION_REQUIRED', 'REJECTED'].includes(String(effectiveKycStatus)) && (
            <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <div className="font-bold">
                  {effectiveKycStatus === 'RESUBMISSION_REQUIRED'
                    ? 'Resubmission Requested by Admin'
                    : 'KYC Review Decision'}
                </div>
                <p className="mt-1">{latestSubmission.reviewReason}</p>
              </div>
            </div>
          )}

        {statusMessage && (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {(canUploadLive || (permissions.canSubmitKyc && !kycDraftSubmitted && isDemoActive)) ? (
          <form onSubmit={handleSubmit} className="mt-6 max-w-2xl space-y-4">
            {isDemoActive && (
              <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/55 p-4 text-xs text-[#16324F]">
                <strong>DEV Demo Notice:</strong> Simulated local preview mode. Live private Firebase Storage upload and backend magic-byte validation run in Emulator/Backend mode.
              </div>
            )}

            <FormSelect
              label="Identity Document Category"
              options={['Aadhaar (Masked / Offline XML)', 'PAN Card', 'Passport / Driving License']}
              value={idType}
              onChange={(e) => setIdType(e.target.value)}
            />

            <FormInput
              label="Masked Document Identifier (Last 4 Digits Only)"
              maxLength={4}
              value={lastFour}
              onChange={(e) => setLastFour(e.target.value.replace(/\D/g, ''))}
              placeholder="e.g., 4821 (stored as XXXX-XXXX-4821)"
            />

            {canUploadLive ? (
              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-[#16324F]">
                  Private KYC Document Uploads (JPEG, PNG, WebP, PDF • Max 5 MB)
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {KYC_DOCUMENT_SLOTS.map((slot) => {
                    const matchedDoc = liveDocuments.find(
                      (d) =>
                        d.documentType === slot.type &&
                        d.submissionId === currentDraftSubmissionId &&
                        d.uploadStatus === 'UPLOADED'
                    );
                    const isBusy = busySlot === slot.type;
                    return (
                      <label
                        key={slot.type}
                        className={`flex cursor-pointer flex-col justify-between rounded-2xl border-2 border-dashed p-4 transition-colors ${
                          matchedDoc
                            ? 'border-emerald-300 bg-emerald-50/60'
                            : 'border-[#E5EAF0] bg-[#F5F8FA] hover:border-[#159BD7]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-[#16324F]">
                              {slot.label} {slot.required && <span className="text-rose-500">*</span>}
                            </div>
                            <p className="mt-1 text-[11px] text-[#64748B]">
                              {matchedDoc
                                ? `${matchedDoc.originalFilename} (${matchedDoc.detectedMimeType})`
                                : 'Private server-issued path • no public URL'}
                            </p>
                          </div>
                          {isBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
                          ) : matchedDoc ? (
                            <FileCheck2 className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <UploadCloud className="h-4 w-4 text-[#159BD7]" />
                          )}
                        </div>
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,.pdf"
                          className="sr-only"
                          disabled={Boolean(busySlot)}
                          onChange={(e) => handleLiveUpload(slot.type, e.target.files?.[0])}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border-2 border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center">
                <UploadCloud className="mx-auto h-8 w-8 text-[#159BD7]" />
                <p className="mt-2 text-sm font-semibold text-[#16324F]">Private KYC Document Upload (Phase 2B-1 Ready)</p>
                <p className="mt-1 text-xs text-[#64748B]">Sign in via local Firebase Emulators to test live private Storage uploads &amp; magic-byte validation.</p>
              </div>
            )}

            {isDemoActive && (
              <FormCheckbox
                id="kyc-demo-confirm"
                checked={docConfirmed}
                onChange={(e) => setDocConfirmed(e.target.checked)}
                label="I acknowledge this submits a local DEV DEMO KYC preview only (no real verification occurs)."
              />
            )}

            <Button type="submit" variant="cta" disabled={submittingBackend || Boolean(busySlot)}>
              {submittingBackend
                ? 'Submitting for Review...'
                : canUploadLive
                  ? 'Submit KYC for Admin Review'
                  : 'Submit KYC Packet (Demo)'}
            </Button>
          </form>
        ) : (
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#16324F]">
                <ShieldCheck className="h-5 w-5 text-[#159BD7]" /> Verification Summary (Read-Only)
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#64748B]">Verification Status</dt>
                  <dd className="font-bold text-[#16324F]">{effectiveKycStatus}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#64748B]">ID Category</dt>
                  <dd className="font-semibold text-[#16324F]">
                    {liveSummary?.verificationMethod || kyc.idType}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#64748B]">Masked Reference</dt>
                  <dd className="font-mono font-bold text-[#16324F]">
                    {liveSummary?.maskedIdentifier || kyc.maskedIdNumber}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#64748B]">Submission Version</dt>
                  <dd className="font-semibold text-[#16324F]">
                    v{liveSummary?.kycReviewVersion || 1}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#16324F]">
                <Lock className="h-4 w-4 text-[#FF8A35]" /> Security &amp; Privacy Guarantees
              </div>
              <ul className="space-y-2 text-xs text-[#64748B]">
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> Full Aadhaar, OTPs, biometrics, and public download URLs are strictly prohibited.</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> KYC approval never bypasses overall candidate lifecycle or work authorization checks.</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> Every review decision is recorded in immutable server-only history and audit logs.</li>
              </ul>
            </div>
          </div>
        )}
      </Card>

      {liveHistory.length > 0 && (
        <Card>
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-[#16324F]">
            <History className="h-4 w-4 text-[#159BD7]" /> Immutable KYC Review History
          </div>
          <div className="space-y-2">
            {liveHistory.map((h) => (
              <div key={h.id} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#16324F]">
                  <span>
                    {h.previousStatus} → {h.newStatus} ({h.action})
                  </span>
                  <span className="font-normal text-[#64748B]">{h.createdAt || 'Recorded'}</span>
                </div>
                {h.reason && <p className="mt-1 text-[#64748B]">{h.reason}</p>}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export function CandidateBankSection({
  bankUpi,
  backendBankState = null,
  isDemoActive = false,
  permissions,
  bankDraftSaved,
  onSaveBankDraft,
  onBankUpdated,
  onNavigate,
}) {
  const liveSummary = !isDemoActive ? backendBankState?.summary || null : null;
  const liveHistory = !isDemoActive ? backendBankState?.reviewHistory || [] : [];

  const [holderName, setHolderName] = useState(liveSummary?.accountHolderName || bankUpi.accountHolderName || '');
  const [bankName, setBankName] = useState(liveSummary?.bankName || bankUpi.bankName || '');
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState(liveSummary?.ifscCode || bankUpi.ifscCode || '');
  const [accountType, setAccountType] = useState(liveSummary?.accountType || 'SAVINGS');
  const [upi, setUpi] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!permissions.canViewBankUpi) {
    return (
      <LockedFeatureBanner
        title="Bank / UPI Details Locked"
        reason="Payout account setup opens once your application reaches the KYC Pending stage."
        currentState={permissions.lifecycleState}
        requiredStateLabel="KYC Pending"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const effectiveStatus = liveSummary
    ? liveSummary.bankStatus
    : bankDraftSaved
      ? 'SUBMITTED (DEMO)'
      : bankUpi.verificationStatus;

  const canEditLive =
    !isDemoActive &&
    Boolean(backendBankState) &&
    ['NOT_SUBMITTED', 'RESUBMISSION_REQUIRED', 'REJECTED'].includes(String(effectiveStatus));

  const canEditForm = isDemoActive ? permissions.canEditBankUpi : canEditLive;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (isDemoActive || !backendBankState) {
      if (permissions.canEditBankUpi) {
        onSaveBankDraft();
        setSuccessMsg('Bank/UPI draft saved in local DEV DEMO preview only.');
      }
      return;
    }

    setBusy(true);
    try {
      const res = await callSubmitCandidateBankDetails({
        accountHolderName: holderName,
        bankName,
        accountNumber,
        ifscCode: ifsc.toUpperCase(),
        accountType,
        upiId: upi.trim() || null,
        idempotencyKey: `bank_${Date.now()}`,
      });
      setAccountNumber(''); // Never retain plaintext account number in browser state after submission
      setUpi('');
      setSuccessMsg(
        `Bank/UPI submission v${res.submissionVersion} (${res.maskedAccountNumber}) moved to UNDER_REVIEW for Admin verification.`
      );
      if (onBankUpdated) onBankUpdated();
    } catch (err) {
      setError(err?.message || 'Unable to submit bank/UPI details.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Bank / UPI Details</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Full bank account numbers are stored exclusively in server-only private vaults (`candidate_bank_private`) and masked in all UI views.
            </p>
          </div>
          <Badge variant={effectiveStatus === 'VERIFIED' ? 'success' : effectiveStatus === 'RESUBMISSION_REQUIRED' || effectiveStatus === 'REJECTED' ? 'orange' : 'sky'}>
            {effectiveStatus}
          </Badge>
        </div>

        {liveSummary?.reviewReason &&
          ['RESUBMISSION_REQUIRED', 'REJECTED'].includes(String(effectiveStatus)) && (
            <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <div className="font-bold">Admin Review Reason</div>
                <p className="mt-1">{liveSummary.reviewReason}</p>
              </div>
            </div>
          )}

        {successMsg && (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> <span>{successMsg}</span>
          </div>
        )}
        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" /> <span>{error}</span>
          </div>
        )}

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5 lg:col-span-6 space-y-3">
            <div className="flex items-center gap-2 font-display text-base font-bold text-[#16324F]">
              <Landmark className="h-5 w-5 text-[#159BD7]" /> Active Masked Payout Account
            </div>
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748B]">Account Holder</dt>
                <dd className="font-semibold text-[#16324F]">{liveSummary?.accountHolderName || bankUpi.accountHolderName}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748B]">Bank Name</dt>
                <dd className="font-semibold text-[#16324F]">{liveSummary?.bankName || bankName}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748B]">Account Number (Masked)</dt>
                <dd className="font-mono font-bold text-[#16324F]">{liveSummary?.maskedAccountNumber || bankUpi.maskedAccountNumber}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748B]">IFSC Code</dt>
                <dd className="font-mono font-semibold text-[#16324F]">{liveSummary?.ifscCode || ifsc}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748B]">Masked UPI ID</dt>
                <dd className="font-mono font-semibold text-[#159BD7]">{liveSummary?.maskedUpiId || bankUpi.maskedUpiId || 'Not Provided'}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-white p-5 lg:col-span-6">
            <h2 className="font-display text-base font-bold text-[#16324F]">
              {canEditForm ? 'Submit / Update Bank & UPI Details' : 'Payout Account Locked'}
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              {canEditForm
                ? 'Validated server-side via trusted Cloud Functions. Never auto-approves KYC or candidate lifecycle.'
                : 'Your bank submission is currently locked under review or verified.'}
            </p>
            <form className="mt-4 space-y-3" onSubmit={handleSubmit}>
              <FormInput label="Account Holder Name" value={holderName} disabled={!canEditForm} onChange={(e) => setHolderName(e.target.value)} />
              <FormInput label="Bank Name" value={bankName} disabled={!canEditForm} onChange={(e) => setBankName(e.target.value)} />
              {!isDemoActive && (
                <FormInput
                  label="Account Number (9–18 digits)"
                  type="password"
                  autoComplete="off"
                  value={accountNumber}
                  disabled={!canEditForm}
                  onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter account number (masked immediately on save)"
                />
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FormInput label="IFSC Code" value={ifsc} disabled={!canEditForm} onChange={(e) => setIfsc(e.target.value.toUpperCase())} placeholder="e.g., SBIN0001234" />
                <FormSelect label="Account Type" options={['SAVINGS', 'CURRENT']} value={accountType} disabled={!canEditForm} onChange={(e) => setAccountType(e.target.value)} />
              </div>
              <FormInput label="UPI ID (Optional)" value={upi} disabled={!canEditForm} onChange={(e) => setUpi(e.target.value)} placeholder="e.g., name@okaxis" />
              {canEditForm ? (
                <Button type="submit" variant="cta" size="sm" disabled={busy}>
                  {busy ? 'Submitting...' : isDemoActive ? 'Save Payout Details (Demo)' : 'Submit Bank/UPI for Review'}
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => onNavigate('/candidate/support')}>
                  Request Bank Change via Support
                </Button>
              )}
            </form>
          </div>
        </div>
      </Card>

      {liveHistory.length > 0 && (
        <Card>
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-[#16324F]">
            <History className="h-4 w-4 text-[#159BD7]" /> Bank Submission &amp; Review History
          </div>
          <div className="space-y-2">
            {liveHistory.map((h) => (
              <div key={h.id} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs">
                <div className="flex flex-wrap justify-between gap-2 font-bold text-[#16324F]">
                  <span>{h.previousStatus} → {h.newStatus} ({h.action})</span>
                  <span className="font-normal text-[#64748B]">{h.createdAt || 'Recorded'}</span>
                </div>
                {h.reason && <p className="mt-1 text-[#64748B]">{h.reason}</p>}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export function CandidateAgreementSection({
  agreement,
  backendAgreementState = null,
  isDemoActive = false,
  permissions,
  agreementSignedDemo,
  onAcceptAgreementDemo,
  onAgreementUpdated,
  onNavigate,
}) {
  const [checked, setChecked] = useState(false); // NEVER preselected
  const [otpStateByVersion, setOtpStateByVersion] = useState({});
  const [otpInputByVersion, setOtpInputByVersion] = useState({});
  const [busyVersionId, setBusyVersionId] = useState('');
  const [feedback, setFeedback] = useState(null);

  if (!permissions.canViewAgreement) {
    return (
      <LockedFeatureBanner
        title="Participant Agreement Locked"
        reason="Your FutureZar Participant Agreement unlocks once your KYC packet is submitted."
        currentState={permissions.lifecycleState}
        requiredStateLabel="Agreement Pending"
        isSuspendedOrRejected={permissions.isRestricted}
        actionLabel={permissions.meta.nextActionLabel}
        onAction={() => onNavigate(permissions.meta.nextActionRoute)}
      />
    );
  }

  const downloadAcceptedSnapshot = (acc) => {
    const snap = acc.agreementSnapshot || {};
    const lines = [
      `FUTUREZAR ACCEPTED AGREEMENT RECORD`,
      `Acceptance ID: ${acc.acceptanceId || acc.id}`,
      `Agreement: ${snap.title || ''} (v${acc.versionNumber})`,
      `Type: ${snap.agreementType || ''}`,
      `Effective Date: ${snap.effectiveDate || ''}`,
      `Accepted At: ${acc.acceptedAt || ''}`,
      `Integrity SHA-256: ${acc.contentHash || ''}`,
      `OTP Verification: ${acc.otpVerificationStatus || 'VERIFIED'}`,
      ``,
      snap.contentBody || '',
      ``,
      ...(snap.clauses || []).map((c, i) => `${i + 1}. ${c.heading}\n${c.body}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FutureZar_Agreement_v${acc.versionNumber}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // LIVE DYNAMIC BACKEND MODE (No hardcoded legal agreement content!)
  if (!isDemoActive && backendAgreementState) {
    const applicable = backendAgreementState.applicableAgreements || [];
    const acceptances = backendAgreementState.acceptances || [];

    const handleInitiateOtp = async (agr) => {
      setFeedback(null);
      setBusyVersionId(agr.versionId);
      try {
        const sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const res = await callInitiateAgreementAcceptanceOtp({
          agreementId: agr.agreementId,
          versionId: agr.versionId,
          sessionId,
        });
        setOtpStateByVersion((prev) => ({
          ...prev,
          [agr.versionId]: { challengeId: res.challengeId, sessionId, expiresAt: res.expiresAt },
        }));
        setFeedback({
          type: 'success',
          text: `OTP challenge dispatched for "${agr.title}" v${agr.versionNumber}. Enter the 6-digit email OTP to complete acceptance.`,
        });
      } catch (err) {
        setFeedback({ type: 'error', text: err?.message || 'Unable to initiate OTP challenge.' });
      } finally {
        setBusyVersionId('');
      }
    };

    const handleVerifyAndAccept = async (agr) => {
      const otpCtx = otpStateByVersion[agr.versionId];
      if (!otpCtx) return;
      setFeedback(null);
      setBusyVersionId(agr.versionId);
      try {
        await callVerifyOtpAndAcceptAgreement({
          challengeId: otpCtx.challengeId,
          agreementId: agr.agreementId,
          versionId: agr.versionId,
          sessionId: otpCtx.sessionId,
          otpCode: String(otpInputByVersion[agr.versionId] || '').trim(),
          explicitConsentAccepted: checked,
        });
        setChecked(false);
        setFeedback({
          type: 'success',
          text: `Agreement "${agr.title}" v${agr.versionNumber} accepted and recorded immutably.`,
        });
        if (onAgreementUpdated) onAgreementUpdated();
      } catch (err) {
        setFeedback({ type: 'error', text: err?.message || 'OTP verification or acceptance failed.' });
      } finally {
        setBusyVersionId('');
      }
    };

    return (
      <div className="space-y-6">
        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {applicable.length === 0 ? (
          <Card>
            <h1 className="font-display text-xl font-extrabold text-[#16324F]">Applicable Agreements</h1>
            <p className="mt-2 text-sm text-[#64748B]">
              No published agreements are currently assigned to your profile. Agreements appear automatically once published by FutureZar Administration.
            </p>
          </Card>
        ) : (
          applicable.map((agr) => {
            const otpCtx = otpStateByVersion[agr.versionId];
            return (
              <Card key={agr.versionId}>
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#159BD7]">
                      <FileSignature className="h-4 w-4" /> {agr.agreementType} • v{agr.versionNumber} • Effective {agr.effectiveDate}
                    </div>
                    <h1 className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">{agr.title}</h1>
                    <p className="mt-1 text-xs text-[#64748B]">{agr.description}</p>
                  </div>
                  <Badge variant={agr.acceptedExactVersion ? 'success' : 'orange'}>
                    {agr.acceptedExactVersion ? 'Accepted' : agr.applicability?.mandatory ? 'Mandatory — Pending' : 'Pending'}
                  </Badge>
                </div>

                <div className="mt-5 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5 space-y-3">
                  <p className="whitespace-pre-line text-sm leading-relaxed text-[#16324F]">{agr.contentBody}</p>
                  <ol className="list-decimal space-y-2.5 pl-5 text-sm text-[#16324F]">
                    {(agr.clauses || []).map((c, idx) => (
                      <li key={c.id || idx}>
                        <div className="font-bold">{c.heading}</div>
                        <p className="mt-0.5 whitespace-pre-line text-xs leading-relaxed text-[#64748B]">{c.body}</p>
                      </li>
                    ))}
                  </ol>
                </div>

                {agr.requiresAcceptance ? (
                  <div className="mt-5 space-y-4 rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF]/50 p-5">
                    <FormCheckbox
                      id={`accept-${agr.versionId}`}
                      checked={checked}
                      onChange={(e) => setChecked(e.target.checked)}
                      label={`I have read and explicitly accept "${agr.title}" (v${agr.versionNumber}). I understand email OTP verifies my authenticated consent.`}
                    />
                    {!otpCtx ? (
                      <Button
                        variant="cta"
                        size="sm"
                        disabled={!checked || busyVersionId === agr.versionId}
                        onClick={() => handleInitiateOtp(agr)}
                      >
                        {busyVersionId === agr.versionId ? 'Sending OTP...' : 'Request Email OTP to Accept'}
                      </Button>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                        <FormInput
                          label="Enter 6-Digit Email OTP"
                          maxLength={6}
                          value={otpInputByVersion[agr.versionId] || ''}
                          onChange={(e) =>
                            setOtpInputByVersion((prev) => ({
                              ...prev,
                              [agr.versionId]: e.target.value.replace(/\D/g, ''),
                            }))
                          }
                          placeholder="6-digit OTP"
                        />
                        <Button
                          variant="cta"
                          size="sm"
                          disabled={!checked || busyVersionId === agr.versionId}
                          onClick={() => handleVerifyAndAccept(agr)}
                        >
                          Verify OTP &amp; Accept Agreement
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-5 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>Accepted immutable version v{agr.versionNumber} (SHA-256: {String(agr.contentHash || '').slice(0, 12)}...)</span>
                  </div>
                )}
              </Card>
            );
          })
        )}

        {acceptances.length > 0 && (
          <Card>
            <div className="mb-3 text-sm font-bold text-[#16324F]">My Accepted Agreement Records</div>
            <div className="space-y-2">
              {acceptances.map((acc) => (
                <div key={acc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3 text-xs">
                  <div>
                    <span className="font-bold text-[#16324F]">{acc.agreementSnapshot?.title}</span>
                    <span className="ml-2 text-[#64748B]">v{acc.versionNumber} • Accepted {acc.acceptedAt}</span>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => downloadAcceptedSnapshot(acc)}>
                    Download Copy
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    );
  }

  // DEV DEMO FALLBACK VIEW
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#159BD7]">
            <FileSignature className="h-4 w-4" /> {agreement.documentId} • {agreement.version}
          </div>
          <h1 className="mt-1 font-display text-2xl font-extrabold text-[#16324F]">{agreement.title}</h1>
        </div>
        <Badge variant={permissions.meta.badgeVariant}>
          {agreementSignedDemo ? 'Signed (Demo)' : permissions.meta.agreementStatus}
        </Badge>
      </div>

      <div className="mt-6 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5 space-y-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider text-[#16324F]">Key Engagement Clauses (DEV Demo Preview)</h2>
        <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-[#64748B]">
          {agreement.clauses.map((clause) => (
            <li key={clause}>{clause}</li>
          ))}
        </ol>
      </div>

      {permissions.canSignAgreement && !agreementSignedDemo ? (
        <div className="mt-6 space-y-4 rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF]/50 p-5">
          <FormCheckbox
            id="accept-agreement"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            label="I have read and accept the FutureZar Independent AI Training Participant Agreement (DEV Demo preview)."
          />
          <Button variant="cta" disabled={!checked} onClick={onAcceptAgreementDemo}>
            Accept Agreement (Demo)
          </Button>
        </div>
      ) : (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm text-emerald-900">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <span>
              Agreement Status: {agreementSignedDemo ? 'Accepted in Demo Session' : `${agreement.status} on ${agreement.signedAt}`}
            </span>
          </div>
          <span className="text-xs font-medium text-emerald-800">Immutable record (Backend Audit Trail)</span>
        </div>
      )}
    </Card>
  );
}
