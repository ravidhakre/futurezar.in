import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput } from '../../components/common/FormControls';
import { useAuth } from '../../context/AuthContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { validateEmail } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function ForgotPasswordPage() {
  useDocumentTitle('Forgot Password — FutureZar');
  const { isFirebaseConfigured, sendPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentMode, setSentMode] = useState(null); // 'firebase' | 'unconfigured'

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    const err = validateEmail(email);
    setError(err);
    if (err) return;

    if (!isFirebaseConfigured) {
      setSentMode('unconfigured');
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordReset(email);
      setSentMode('firebase');
    } catch (eObj) {
      setAuthError(mapAuthError(eObj));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-9 shadow-card">
        {sentMode ? (
          <div className="py-4 text-center">
            <div
              className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
                sentMode === 'firebase'
                  ? 'bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60'
                  : 'bg-amber-50 text-amber-600 ring-8 ring-amber-50/60'
              }`}
            >
              {sentMode === 'firebase' ? (
                <CheckCircle2 className="h-7 w-7" />
              ) : (
                <AlertCircle className="h-7 w-7" />
              )}
            </div>
            <h1 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
              {sentMode === 'firebase' ? 'Password Reset Email Sent' : 'Service Temporarily Unavailable'}
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">
              {sentMode === 'firebase' ? (
                <>
                  If an account exists for <strong className="text-[#16324F]">{email}</strong>, we have sent password reset instructions to your inbox. Please check your inbox and spam folder.
                </>
              ) : (
                <>Password reset is temporarily unavailable. Please try again shortly.</>
              )}
            </p>
            <Button to="/login" variant="primary" size="lg" className="mt-7 w-full">
              Return to Sign In
            </Button>
          </div>
        ) : (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-extrabold tracking-tight text-[#16324F]">
              Reset your password
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#64748B]">
              Enter your registered email address and we&apos;ll send you a secure password reset link.
            </p>

            {authError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs font-medium text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
              <FormInput
                id="forgot-email"
                label="Email Address"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError('');
                }}
                error={error}
                placeholder="name@company.com"
              />
              <Button type="submit" variant="cta" size="lg" className="w-full" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Sending Reset Link...
                  </>
                ) : (
                  'Send Password Reset Link'
                )}
              </Button>
            </form>

            <div className="mt-6 border-t border-[#E5EAF0] pt-5 text-center">
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#159BD7] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign In
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
