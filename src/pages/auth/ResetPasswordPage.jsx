import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { PasswordField } from '../../components/auth/GuidedStepHeader';
import {
  confirmPasswordResetWithCode,
  mapAuthError,
  verifyPasswordResetActionCode,
} from '../../lib/firebaseAuth';
import {
  validateConfirmPassword,
  validateStrongPassword,
} from '../../utils/validation';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function ResetPasswordPage() {
  useDocumentTitle('Set New Password — FutureZar');
  const navigate = useNavigate();
  const { dir, t } = useCandidateLanguage();
  const [searchParams] = useSearchParams();
  const oobCode = searchParams.get('oobCode');
  const mode = searchParams.get('mode');

  const [stage, setStage] = useState(oobCode ? 'verifying' : 'invalid'); // verifying | form | success | invalid
  const [targetEmail, setTargetEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!oobCode || (mode && mode !== 'resetPassword')) {
      setStage('invalid');
      setErrorMessage('This password reset link is missing a valid security code.');
      return undefined;
    }

    let cancelled = false;
    setStage('verifying');
    setErrorMessage('');

    verifyPasswordResetActionCode(oobCode)
      .then(({ email }) => {
        if (cancelled) return;
        setTargetEmail(email || '');
        setStage('form');
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(mapAuthError(err));
        setStage('invalid');
      });

    return () => {
      cancelled = true;
    };
  }, [oobCode, mode]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');

    const pwErr = validateStrongPassword(newPassword, t);
    const confirmErr = validateConfirmPassword(newPassword, confirmPassword, t);
    setFieldErrors({ newPassword: pwErr, confirmPassword: confirmErr });
    if (pwErr || confirmErr) {
      setErrorMessage(pwErr || confirmErr);
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordResetWithCode({ oobCode, newPassword });
      setNewPassword('');
      setConfirmPassword('');
      setFieldErrors({});
      setStage('success');
    } catch (err) {
      setErrorMessage(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div dir={dir} className="mx-auto max-w-md">
      <div className="fz-auth-glass-card rounded-3xl p-6 sm:p-8">
        {stage === 'verifying' && (
          <div className="py-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <Loader2 className="h-7 w-7 animate-spin" />
            </div>
            <h1 className="mt-4 font-display text-xl font-extrabold text-[#16324F]">
              Validating Reset Link
            </h1>
            <p className="mt-2 text-xs text-[#64748B]">
              Please wait while we verify your password reset code.
            </p>
          </div>
        )}

        {stage === 'invalid' && (
          <div className="py-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-8 ring-amber-50/60">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
              Reset Link Expired or Invalid
            </h1>
            <p className="mt-2 text-sm text-[#64748B]">
              {errorMessage || 'This password reset link is invalid, expired, or has already been used.'}
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <Button to="/forgot-password" variant="cta" size="lg" className="w-full">
                Request New Reset Link
              </Button>
              <Button to="/login" variant="outline" size="md" className="w-full">
                Back to Sign In
              </Button>
            </div>
          </div>
        )}

        {stage === 'success' && (
          <div className="py-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
              Password Updated Successfully
            </h1>
            <p className="mt-2 text-sm text-[#64748B]">
              Your FutureZar password has been reset. You can now sign in using your new password.
            </p>
            <Button
              variant="cta"
              size="lg"
              className="mt-6 w-full"
              onClick={() => navigate('/login', { replace: true })}
            >
              Go to Sign In <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        )}

        {stage === 'form' && (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-extrabold tracking-tight text-[#16324F]">
              Set a New Password
            </h1>
            {targetEmail && (
              <p className="mt-1 text-xs text-[#64748B]">
                Account: <strong className="text-[#16324F]">{targetEmail}</strong>
              </p>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs font-medium text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
              <PasswordField
                id="reset-new-pw"
                label="New Password"
                value={newPassword}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewPassword(val);
                  setFieldErrors((prev) => ({
                    ...prev,
                    newPassword: validateStrongPassword(val, t),
                    ...(confirmPassword ? { confirmPassword: validateConfirmPassword(val, confirmPassword, t) } : {}),
                  }));
                }}
                onBlur={() =>
                  setFieldErrors((prev) => ({
                    ...prev,
                    newPassword: validateStrongPassword(newPassword, t),
                  }))
                }
                error={fieldErrors.newPassword}
                showChecklist
                t={t}
              />
              <PasswordField
                id="reset-confirm-pw"
                label="Confirm New Password"
                value={confirmPassword}
                onChange={(e) => {
                  const val = e.target.value;
                  setConfirmPassword(val);
                  setFieldErrors((prev) => ({
                    ...prev,
                    confirmPassword: validateConfirmPassword(newPassword, val, t),
                  }));
                }}
                onBlur={() =>
                  setFieldErrors((prev) => ({
                    ...prev,
                    confirmPassword: validateConfirmPassword(newPassword, confirmPassword, t),
                  }))
                }
                error={fieldErrors.confirmPassword}
                placeholder="Re-enter new password"
                t={t}
              />
              <Button type="submit" variant="cta" size="lg" className="w-full" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Updating Password...
                  </>
                ) : (
                  'Update Password'
                )}
              </Button>
            </form>

            <div className="mt-6 border-t border-[#E5EAF0] pt-5 text-center">
              <Link to="/login" className="text-xs font-semibold text-[#159BD7] hover:underline">
                Back to Sign In
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
