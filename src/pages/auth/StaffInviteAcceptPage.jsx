import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { FormCheckbox, FormInput } from '../../components/common/FormControls';
import { PasswordField } from '../../components/auth/GuidedStepHeader';
import { validateConfirmPassword, validateStrongPassword } from '../../utils/validation';
import {
  acceptStaffInvitation,
  requestStaffInvitationOtp,
  validateStaffInvitationToken,
} from '../../services/staffInvitationService';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

/**
 * Invite-Token-Only Staff Onboarding Page (`/staff-invite?token=...`).
 *
 * Security Invariants:
 * - NOT a public self-registration route: refuses access without a valid server-verified token.
 * - Invited email is locked (read-only) and strictly enforced on the Worker backend.
 * - Existing FutureZar users keep their exact Firebase UID; brand-new staff set a strong password.
 */
export default function StaffInviteAcceptPage() {
  useDocumentTitle('Staff Invitation Onboarding — FutureZar');
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = String(searchParams.get('token') || '').trim();

  const [validating, setValidating] = useState(true);
  const [validationError, setValidationError] = useState('');
  const [invitation, setInvitation] = useState(null);
  const [otpRequired, setOtpRequired] = useState(false);

  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpFeedback, setOtpFeedback] = useState(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [acceptedResult, setAcceptedResult] = useState(null);

  useEffect(() => {
    let active = true;
    async function runValidate() {
      if (!token) {
        setValidating(false);
        setValidationError('This page requires a valid FutureZar staff invitation link. Public staff self-registration is disabled.');
        return;
      }
      setValidating(true);
      setValidationError('');
      try {
        const res = await validateStaffInvitationToken(token);
        if (!active) return;
        setInvitation(res.invitation || null);
        setOtpRequired(Boolean(res.otpRequired));
      } catch (err) {
        if (!active) return;
        setValidationError(err?.message || 'This staff invitation link is invalid or has expired.');
      } finally {
        if (active) setValidating(false);
      }
    }
    runValidate();
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (otpCooldown <= 0) return undefined;
    const t = setInterval(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  const handleSendOtp = async () => {
    if (!invitation?.email) return;
    setSendingOtp(true);
    setOtpFeedback(null);
    try {
      const res = await requestStaffInvitationOtp({ token, email: invitation.email });
      setOtpSent(true);
      setOtpCooldown(Number(res.cooldownSeconds || 60));
      setOtpFeedback({
        type: 'success',
        text: res.message || `A 6-digit verification code has been sent to ${invitation.email}.`,
      });
    } catch (err) {
      setOtpFeedback({
        type: 'error',
        text: err?.message || 'Unable to send verification code.',
      });
    } finally {
      setSendingOtp(false);
    }
  };

  const handleAccept = async (e) => {
    e.preventDefault();
    setSubmitError('');
    const errs = {};

    if (otpRequired && !/^\d{6}$/.test(otpCode.trim())) {
      errs.otpCode = 'Please enter the 6-digit email verification code sent to your invited email.';
    }
    if (!invitation?.isExistingUser) {
      const pwErr = validateStrongPassword(password);
      if (pwErr) errs.password = pwErr;
      const confirmErr = validateConfirmPassword(password, confirmPassword);
      if (confirmErr) errs.confirmPassword = confirmErr;
    }
    if (!acceptTerms) {
      errs.acceptTerms = 'Please accept the Terms, Privacy Policy & Staff Confidentiality Guidelines.';
    }

    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      const res = await acceptStaffInvitation({
        token,
        email: invitation.email,
        password: invitation.isExistingUser ? '' : password,
        confirmPassword: invitation.isExistingUser ? '' : confirmPassword,
        otpCode: otpCode.trim(),
        acceptTerms: true,
      });
      setAcceptedResult(res);
    } catch (err) {
      setSubmitError(err?.message || 'Unable to complete staff onboarding.');
    } finally {
      setSubmitting(false);
    }
  };

  if (validating) {
    return (
      <div className="mx-auto max-w-lg rounded-3xl border border-[#DCE5EE] bg-white/95 p-8 text-center shadow-card backdrop-blur-md">
        <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#159BD7]" />
        <h1 className="mt-4 font-display text-xl font-bold text-[#16324F]">
          Validating Your Staff Invitation...
        </h1>
        <p className="mt-1.5 text-xs text-[#64748B]">
          Verifying single-use invitation token and role assignment securely on FutureZar server.
        </p>
      </div>
    );
  }

  if (validationError || !invitation) {
    return (
      <div className="mx-auto max-w-lg rounded-3xl border border-rose-200 bg-white/95 p-8 text-center shadow-card backdrop-blur-md">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
          <AlertCircle className="h-7 w-7" />
        </div>
        <h1 className="mt-4 font-display text-2xl font-extrabold text-[#16324F]">
          Staff Invitation Unavailable
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{validationError}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button to="/login" variant="primary">
            Sign In to Existing Account
          </Button>
          <Button to="/" variant="outline">
            Back to Website
          </Button>
        </div>
      </div>
    );
  }

  if (acceptedResult) {
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-emerald-200 bg-white/95 p-8 text-center shadow-card backdrop-blur-md">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-4 ring-emerald-50/70">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
          Staff Access Activated
        </span>
        <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F]">
          Welcome to FutureZar, {invitation.fullName}!
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">
          {acceptedResult.message}
        </p>

        <div className="mt-5 grid grid-cols-1 gap-2.5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-left text-xs sm:grid-cols-2">
          <div>
            <span className="text-[#64748B]">Email</span>
            <strong className="mt-0.5 block text-[#16324F]">{acceptedResult.email}</strong>
          </div>
          <div>
            <span className="text-[#64748B]">Assigned Role &amp; Dept</span>
            <strong className="mt-0.5 block text-[#16324F]">
              {acceptedResult.designation || acceptedResult.staffRole} • {acceptedResult.department}
            </strong>
          </div>
        </div>

        <div className="mt-6 flex justify-center">
          <Button
            variant="cta"
            size="lg"
            onClick={() => navigate(`/login?redirect=${encodeURIComponent(acceptedResult.portalPath || '/employee/dashboard')}`)}
          >
            Sign In to Your Staff Workspace <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl rounded-3xl border border-[#DCE5EE] bg-white/95 p-6 shadow-card backdrop-blur-md sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-5">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#0E76A8]">
            <ShieldCheck className="h-3.5 w-3.5" /> Verified Staff Invitation
          </span>
          <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F]">
            Complete Your Staff Onboarding
          </h1>
          <p className="mt-1 text-xs text-[#64748B]">
            This single-use invitation is bound strictly to your invited email address and cannot be transferred.
          </p>
        </div>
        {invitation.expiresAtIso && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[11px] font-semibold text-amber-800">
            <Clock className="h-3.5 w-3.5" /> Expires {new Date(invitation.expiresAtIso).toLocaleDateString('en-IN')}
          </span>
        )}
      </div>

      {/* Read-Only Invitation Assignment Summary */}
      <div className="mt-5 grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-xs sm:grid-cols-2">
        <div className="flex items-start gap-2">
          <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
          <div>
            <span className="text-[#64748B]">Staff Name</span>
            <strong className="mt-0.5 block text-[#16324F]">{invitation.fullName}</strong>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
          <div>
            <span className="text-[#64748B]">Invited Email (Locked)</span>
            <strong className="mt-0.5 block break-all text-[#16324F]">{invitation.email}</strong>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#FF8A35]" />
          <div>
            <span className="text-[#64748B]">Department &amp; Designation</span>
            <strong className="mt-0.5 block text-[#16324F]">
              {invitation.designation} • {invitation.department}
            </strong>
          </div>
        </div>
        <div>
          <span className="text-[#64748B]">Reporting Manager / Team</span>
          <strong className="mt-0.5 block text-[#16324F]">
            {invitation.reportingManagerName || 'Super Admin'}
            {invitation.teamName ? ` • ${invitation.teamName}` : ''}
          </strong>
        </div>
      </div>

      {invitation.isExistingUser && (
        <div className="mt-4 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 p-3.5 text-xs text-[#16324F]">
          <strong>Existing FutureZar Account Detected:</strong> Accepting this invitation will reuse your existing FutureZar account and Firebase UID (no duplicate account will be created). You will continue signing in with your existing password.
        </div>
      )}

      <form onSubmit={handleAccept} className="mt-5 space-y-4">
        {/* Email Verification via 6-Digit OTP */}
        {otpRequired && (
          <div className="rounded-2xl border border-[#DCE8F2] bg-[#F8FBFF] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#16324F]">
                <KeyRound className="h-4 w-4 text-[#159BD7]" /> Step 1: Verify Invited Email ({invitation.email})
              </div>
              <Button
                type="button"
                size="sm"
                variant="primary"
                disabled={sendingOtp || otpCooldown > 0}
                onClick={handleSendOtp}
              >
                {sendingOtp ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending...
                  </>
                ) : otpCooldown > 0 ? (
                  `Resend OTP (${otpCooldown}s)`
                ) : otpSent ? (
                  'Resend Code'
                ) : (
                  'Send Verification Code'
                )}
              </Button>
            </div>

            <FormInput
              id="staff-invite-otp"
              label="6-Digit Email Verification Code"
              required
              inputMode="numeric"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              error={formErrors.otpCode}
              placeholder="Enter 6-digit code sent to your email"
            />

            {otpFeedback && (
              <p
                className={`text-xs font-semibold ${
                  otpFeedback.type === 'success' ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {otpFeedback.text}
              </p>
            )}
          </div>
        )}

        {/* Password Creation for New Staff Accounts */}
        {!invitation.isExistingUser && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <PasswordField
              id="staff-invite-password"
              label="Create Your Password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (formErrors.password) setFormErrors((p) => ({ ...p, password: '' }));
              }}
              error={formErrors.password}
              placeholder="Create a strong password"
              showChecklist
            />
            <PasswordField
              id="staff-invite-confirm-password"
              label="Confirm Password"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (formErrors.confirmPassword) setFormErrors((p) => ({ ...p, confirmPassword: '' }));
              }}
              error={formErrors.confirmPassword}
              placeholder="Re-enter your password"
            />
          </div>
        )}

        {/* Terms & Staff Policies Acceptance */}
        <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
          <FormCheckbox
            id="staff-invite-terms"
            checked={acceptTerms}
            onChange={(e) => {
              setAcceptTerms(e.target.checked);
              if (formErrors.acceptTerms) setFormErrors((p) => ({ ...p, acceptTerms: '' }));
            }}
            error={formErrors.acceptTerms}
            label={
              <span>
                I accept FutureZar’s{' '}
                <Link to="/terms-and-conditions" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                  Terms &amp; Conditions
                </Link>
                ,{' '}
                <Link to="/privacy-policy" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                  Privacy Policy
                </Link>
                , and internal Staff Confidentiality &amp; Data Protection policies.
              </span>
            }
          />
        </div>

        {submitError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Link to="/login" className="text-xs font-semibold text-[#64748B] hover:text-[#159BD7]">
            Already activated? Sign In
          </Link>
          <Button type="submit" variant="cta" size="lg" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Activating Staff Account...
              </>
            ) : (
              <>
                Accept Invitation &amp; Activate Account <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
