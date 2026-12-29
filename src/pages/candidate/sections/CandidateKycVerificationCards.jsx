import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  Landmark,
  Loader2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../../../components/common/FormControls';
import {
  submitCandidateBankVerification,
  submitCandidatePanVerification,
} from '../../../services/candidateFinanceService';

function kycBadgeVariant(status) {
  if (status === 'Verified') return 'success';
  if (status === 'UnderReview' || status === 'Pending') return 'warning';
  if (status === 'Rejected' || status === 'ResubmissionRequired' || status === 'VerificationFailed') return 'danger';
  return 'neutral';
}

export function WithdrawalEligibilityBanner({ eligibility, loading }) {
  if (loading && !eligibility) {
    return (
      <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4 text-xs text-[#64748B]">
        Checking server-authoritative withdrawal eligibility...
      </div>
    );
  }
  if (!eligibility) return null;

  const checks = eligibility.checks || {};
  return (
    <Card className={eligibility.eligible ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/40'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          {eligibility.eligible ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          )}
          <div>
            <h2 className="font-display text-sm font-extrabold text-[#16324F]">
              {eligibility.eligible ? 'Eligible for Withdrawal' : 'Withdrawal Eligibility Requirements'}
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Verified on FutureZar server: active account, verified PAN (per policy), verified bank account, ₹{(checks.minimumWithdrawalInr || 1000).toLocaleString('en-IN')} minimum balance, and no active lock.
            </p>
          </div>
        </div>
        <Badge variant={eligibility.eligible ? 'success' : 'warning'}>
          {eligibility.eligible ? 'Ready to Withdraw' : 'Action Required'}
        </Badge>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-white px-3 py-2">
          {checks.panVerified || !checks.panRequired ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          ) : (
            <Clock className="h-4 w-4 text-amber-600 shrink-0" />
          )}
          <span className="truncate font-semibold text-[#16324F]">
            PAN: {checks.panStatus || 'NotSubmitted'}
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-white px-3 py-2">
          {checks.bankVerified ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          ) : (
            <Clock className="h-4 w-4 text-amber-600 shrink-0" />
          )}
          <span className="truncate font-semibold text-[#16324F]">
            Bank: {checks.bankStatus || 'NotSubmitted'}
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-white px-3 py-2">
          {checks.balanceMeetsMinimum ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 text-rose-500 shrink-0" />
          )}
          <span className="truncate font-semibold text-[#16324F]">
            Min ₹{(checks.minimumWithdrawalInr || 1000).toLocaleString('en-IN')} Balance
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-[#E5EAF0] bg-white px-3 py-2">
          {checks.noActiveLock ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          ) : (
            <Clock className="h-4 w-4 text-amber-600 shrink-0" />
          )}
          <span className="truncate font-semibold text-[#16324F]">
            {checks.noActiveLock ? 'No Active Lock' : 'Lock Active'}
          </span>
        </div>
      </div>

      {!eligibility.eligible && Array.isArray(eligibility.reasons) && eligibility.reasons.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs font-medium text-amber-900">
          {eligibility.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function CandidateKycVerificationCards({
  profile,
  panSummary,
  bankSummary,
  providerModes,
  policy,
  onUpdated,
}) {
  const tdsRatePercent = Number(policy?.tdsRatePercent ?? 2);
  const requirePanNameMatch = policy?.requirePanNameMatchForBank !== false;
  const verifiedPanName = panSummary?.registeredNameAtProvider || panSummary?.holderName || '';
  const [showPanForm, setShowPanForm] = useState(false);
  const [panHolderName, setPanHolderName] = useState(panSummary?.holderName || profile?.fullName || '');
  const [panNumber, setPanNumber] = useState('');
  const [panConsent, setPanConsent] = useState(false);
  const [panBusy, setPanBusy] = useState(false);
  const [panFeedback, setPanFeedback] = useState(null);

  const [showBankForm, setShowBankForm] = useState(false);
  const [bankForm, setBankForm] = useState({
    accountHolderName: bankSummary?.accountHolderName || verifiedPanName || profile?.fullName || '',
    bankName: bankSummary?.bankName || '',
    branchName: bankSummary?.branchName || '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: bankSummary?.ifscCode || '',
    accountType: bankSummary?.accountType || 'Savings',
    consentAccepted: false,
  });
  const [bankBusy, setBankBusy] = useState(false);
  const [bankFeedback, setBankFeedback] = useState(null);

  const panStatus = panSummary?.status || 'NotSubmitted';
  const bankStatus = bankSummary?.status || 'NotSubmitted';
  const bankApiRequiresPanFirst =
    providerModes?.bankVerificationMode === 'PROVIDER_API' &&
    requirePanNameMatch &&
    panStatus !== 'Verified';

  const handlePanSubmit = async (e) => {
    e.preventDefault();
    setPanFeedback(null);
    setPanBusy(true);
    try {
      const res = await submitCandidatePanVerification({
        panNumber,
        holderName: panHolderName,
        consentAccepted: panConsent,
      });
      setPanNumber('');
      setPanConsent(false);
      setShowPanForm(false);
      setPanFeedback({ type: 'success', text: res.message || 'PAN submitted.' });
      if (onUpdated) onUpdated();
    } catch (err) {
      setPanFeedback({ type: 'error', text: err?.message || 'Unable to submit PAN.' });
    } finally {
      setPanBusy(false);
    }
  };

  const handleBankSubmit = async (e) => {
    e.preventDefault();
    setBankFeedback(null);
    setBankBusy(true);
    try {
      const res = await submitCandidateBankVerification(bankForm);
      setBankForm((prev) => ({
        ...prev,
        accountNumber: '',
        confirmAccountNumber: '',
        consentAccepted: false,
      }));
      setShowBankForm(false);
      setBankFeedback({ type: 'success', text: res.message || 'Bank account submitted.' });
      if (onUpdated) onUpdated();
    } catch (err) {
      setBankFeedback({ type: 'error', text: err?.message || 'Unable to submit bank details.' });
    } finally {
      setBankBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* PAN Verification Card */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E5EAF0] pb-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#FF8A35]">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-display text-base font-bold text-[#16324F]">PAN Verification</h3>
                <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-[#D96814] border border-orange-200">
                  Mandatory • {tdsRatePercent}% TDS
                </span>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Mode: {providerModes?.panVerificationMode === 'PROVIDER_API' ? 'Automated Verification API' : 'Authorized Finance Review (API Ready)'}
              </p>
            </div>
          </div>
          <Badge variant={kycBadgeVariant(panStatus)}>{panStatus}</Badge>
        </div>

        {panFeedback && (
          <div
            className={`mt-3 rounded-xl border p-2.5 text-xs font-semibold ${
              panFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {panFeedback.text}
          </div>
        )}

        <div className="mt-3 space-y-2 text-xs text-[#64748B]">
          {panSummary?.panMasked ? (
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-bold text-[#16324F]">{panSummary.panMasked}</span>
                {panSummary.submittedAtIso && (
                  <span className="text-[11px]">
                    Submitted {new Date(panSummary.submittedAtIso).toLocaleDateString('en-IN')}
                  </span>
                )}
              </div>
              {panSummary.holderName && <div className="mt-1">Holder: {panSummary.holderName}</div>}
              {panSummary.registeredNameAtProvider && (
                <div className="mt-0.5 font-semibold text-emerald-700">
                  Verified PAN Name: {panSummary.registeredNameAtProvider}
                </div>
              )}
              {panSummary.rejectionReason && (
                <div className="mt-1.5 font-semibold text-rose-700">Reason: {panSummary.rejectionReason}</div>
              )}
            </div>
          ) : (
            <p>
              <strong>Mandatory for withdrawals:</strong> Submit your 10-character PAN for statutory <strong>{tdsRatePercent}% TDS deduction</strong> and identity verification. Your bank account name will be verified against your PAN holder name.
            </p>
          )}
        </div>

        {panSummary?.canResubmit !== false && !showPanForm && (
          <div className="mt-3">
            <Button size="sm" variant="primary" onClick={() => setShowPanForm(true)}>
              <ShieldCheck className="h-4 w-4" />
              {panStatus === 'NotSubmitted' ? 'Submit PAN for Verification' : 'Resubmit PAN'}
            </Button>
          </div>
        )}

        {showPanForm && (
          <form onSubmit={handlePanSubmit} className="mt-4 space-y-3 border-t border-[#E5EAF0] pt-4">
            <FormInput
              label="PAN Holder Full Name"
              required
              value={panHolderName}
              onChange={(e) => setPanHolderName(e.target.value)}
              placeholder="Exact name printed on PAN card"
            />
            <FormInput
              label="PAN Number (10 Characters)"
              required
              maxLength={10}
              value={panNumber}
              onChange={(e) => setPanNumber(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
              placeholder="ABCDE1234F"
            />
            <FormCheckbox
              id="stage6-pan-consent"
              checked={panConsent}
              onChange={(e) => setPanConsent(e.target.checked)}
              label="I authorize FutureZar Finance to verify my PAN for statutory TDS and payout compliance."
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowPanForm(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="cta" disabled={panBusy}>
                {panBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Submit PAN
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* Bank Verification Card */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E5EAF0] pb-3">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Landmark className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-display text-base font-bold text-[#16324F]">Bank Account Verification</h3>
                <span className="rounded-full bg-[#EAF7FF] px-2 py-0.5 text-[10px] font-bold text-[#0E76A8] border border-[#159BD7]/25">
                  Matched with PAN Name
                </span>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Mode: {providerModes?.bankVerificationMode === 'PROVIDER_API' ? 'Automated Bank Verification API' : 'Authorized Finance Review (API Ready)'}
              </p>
            </div>
          </div>
          <Badge variant={kycBadgeVariant(bankStatus)}>{bankStatus}</Badge>
        </div>

        {bankFeedback && (
          <div
            className={`mt-3 rounded-xl border p-2.5 text-xs font-semibold ${
              bankFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {bankFeedback.text}
          </div>
        )}

        <div className="mt-3 space-y-2 text-xs text-[#64748B]">
          {bankSummary?.maskedAccountNumber ? (
            <div className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#16324F]">{bankSummary.bankName || 'Bank Account'}</span>
                {bankSummary.submittedAtIso && (
                  <span className="text-[11px]">
                    Submitted {new Date(bankSummary.submittedAtIso).toLocaleDateString('en-IN')}
                  </span>
                )}
              </div>
              <div className="mt-1 font-mono font-semibold text-[#16324F]">
                {bankSummary.maskedAccountNumber} • IFSC: {bankSummary.ifscCode}
              </div>
              <div className="mt-0.5">
                Holder: {bankSummary.accountHolderName}
                {bankSummary.branchName ? ` • Branch: ${bankSummary.branchName}` : ''}
              </div>
              {bankSummary.linkedPanMasked && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span>Linked PAN: <strong className="font-mono text-[#16324F]">{bankSummary.linkedPanMasked}</strong></span>
                  {bankSummary.panNameMatched === true && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700 border border-emerald-200">
                      PAN Name Matched
                    </span>
                  )}
                  {bankSummary.panNameMatched === false && (
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 font-bold text-rose-700 border border-rose-200">
                      PAN Name Mismatch
                    </span>
                  )}
                </div>
              )}
              {bankSummary.rejectionReason && (
                <div className="mt-1.5 font-semibold text-rose-700">Reason: {bankSummary.rejectionReason}</div>
              )}
            </div>
          ) : (
            <p>
              <strong>Mandatory for withdrawals:</strong> Link your personal bank account. Account holder name is verified against your <strong>PAN number &amp; PAN holder name</strong>.
            </p>
          )}
        </div>

        {bankApiRequiresPanFirst && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs font-semibold text-amber-900">
            Complete PAN Verification first — automated bank verification checks your account against your verified PAN name.
          </div>
        )}

        {bankSummary?.canResubmit !== false && !showBankForm && (
          <div className="mt-3">
            <Button
              size="sm"
              variant="primary"
              disabled={bankApiRequiresPanFirst}
              onClick={() => {
                if (verifiedPanName && !bankForm.accountHolderName) {
                  setBankForm((prev) => ({ ...prev, accountHolderName: verifiedPanName }));
                }
                setShowBankForm(true);
              }}
            >
              <Landmark className="h-4 w-4" />
              {bankStatus === 'NotSubmitted' ? 'Submit Bank Account' : 'Resubmit Bank Account'}
            </Button>
          </div>
        )}

        {showBankForm && (
          <form onSubmit={handleBankSubmit} className="mt-4 space-y-3 border-t border-[#E5EAF0] pt-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormInput
                label="Account Holder Name"
                required
                value={bankForm.accountHolderName}
                onChange={(e) => setBankForm({ ...bankForm, accountHolderName: e.target.value })}
              />
              <FormInput
                label="Bank Name"
                required
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
              />
              <FormInput
                label="Branch Name (Optional)"
                value={bankForm.branchName}
                onChange={(e) => setBankForm({ ...bankForm, branchName: e.target.value })}
              />
              <FormInput
                label="IFSC Code"
                required
                maxLength={11}
                value={bankForm.ifscCode}
                onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })}
                placeholder="SBIN0001234"
              />
              <FormInput
                label="Account Number"
                type="password"
                required
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value.replace(/\D/g, '').slice(0, 18) })}
              />
              <FormInput
                label="Confirm Account Number"
                required
                value={bankForm.confirmAccountNumber}
                onChange={(e) => setBankForm({ ...bankForm, confirmAccountNumber: e.target.value.replace(/\D/g, '').slice(0, 18) })}
              />
            </div>
            <FormSelect
              label="Account Type"
              options={['Savings', 'Current']}
              value={bankForm.accountType}
              onChange={(e) => setBankForm({ ...bankForm, accountType: e.target.value })}
            />
            <FormCheckbox
              id="stage6-bank-consent"
              checked={bankForm.consentAccepted}
              onChange={(e) => setBankForm({ ...bankForm, consentAccepted: e.target.checked })}
              label="I confirm this bank account belongs to me and authorize verification for payout transfers."
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowBankForm(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="cta" disabled={bankBusy}>
                {bankBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Submit Bank Account
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
