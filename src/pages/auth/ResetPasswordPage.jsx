import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
} from 'lucide-react';
import Button from '../../components/common/Button';
import {
  confirmPasswordResetWithCode,
  evaluatePasswordStrength,
  mapAuthError,
  verifyPasswordResetActionCode,
} from '../../lib/firebaseAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function ResetPasswordPage() {
  useDocumentTitle('Reset Password');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const oobCode = searchParams.get('oobCode');
  const mode = searchParams.get('mode');

  const [stage, setStage] = useState(oobCode ? 'verifying' : 'invalid'); // verifying | form | success | invalid
  const [targetEmail, setTargetEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const strength = evaluatePasswordStrength(newPassword);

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

    if (!strength.isStrongEnough) {
      setErrorMessage(
        'Password must be at least 8 characters and include an uppercase letter, a lowercase letter, and a number.'
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await confirmPasswordResetWithCode({ oobCode, newPassword });
      setNewPassword('');
      setConfirmPassword('');
      setStage('success');
    } catch (err) {
      setErrorMessage(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 shadow-card sm:p-8">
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
          <div className="py-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-extrabold text-[#16324F]">
              Reset Link Expired or Invalid
            </h1>
            <p className="mt-2 text-sm text-[#64748B]">
              {errorMessage || 'This password reset link is invalid, expired, or has already been used.'}
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <Button to="/forgot-password" variant="cta" className="w-full">
                Request New Reset Link
              </Button>
              <Button to="/login" variant="outline" className="w-full">
                Back to Login
              </Button>
            </div>
          </div>
        )}

        {stage === 'success' && (
          <div className="py-6 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-extrabold text-[#16324F]">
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
              Go to Login <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        )}

        {stage === 'form' && (
          <>
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-extrabold text-[#16324F]">
              Set a New Password
            </h1>
            {targetEmail && (
              <p className="mt-1 text-xs text-[#64748B]">
                Account: <strong className="text-[#16324F]">{targetEmail}</strong>
              </p>
            )}

            {errorMessage && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="reset-new-pw" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                  New Password <span className="text-[#FF8A35]">*</span>
                </label>
                <div className="relative">
                  <input
                    id="reset-new-pw"
                    type={showNew ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 pr-11 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((s) => !s)}
                    aria-label={showNew ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
                  >
                    {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {newPassword && (
                  <div className="mt-2 flex items-center justify-between text-xs">
                    <span className="text-[#64748B]">Strength:</span>
                    <span
                      className={`font-bold ${
                        strength.score >= 4
                          ? 'text-emerald-600'
                          : strength.score === 3
                            ? 'text-amber-600'
                            : 'text-rose-600'
                      }`}
                    >
                      {strength.label}
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="reset-confirm-pw" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                  Confirm New Password <span className="text-[#FF8A35]">*</span>
                </label>
                <div className="relative">
                  <input
                    id="reset-confirm-pw"
                    type={showConfirm ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 pr-11 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((s) => !s)}
                    aria-label={showConfirm ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
                  >
                    {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <Button type="submit" variant="cta" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Updating Password...' : 'Update Password'}
              </Button>
            </form>

            <div className="mt-5 text-center">
              <Link to="/login" className="text-xs font-semibold text-[#159BD7] hover:underline">
                Back to Login
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
