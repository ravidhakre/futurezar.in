import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput } from '../../components/common/FormControls';
import { useAuth } from '../../context/AuthContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { validateEmail } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function ForgotPasswordPage() {
  useDocumentTitle('Forgot Password');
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
      <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
        {sentMode ? (
          <div className="py-6 text-center">
            <div
              className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${
                sentMode === 'firebase' ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'
              }`}
            >
              {sentMode === 'firebase' ? <CheckCircle2 className="h-6 w-6" /> : <AlertCircle className="h-6 w-6" />}
            </div>
            <h1 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
              {sentMode === 'firebase' ? 'Password Reset Email Sent' : 'Firebase Config Pending'}
            </h1>
            <p className="mt-2 text-sm text-[#64748B]">
              {sentMode === 'firebase' ? (
                <>
                  If an account exists for <strong>{email}</strong>, Firebase Authentication has dispatched password recovery instructions.
                </>
              ) : (
                <>
                  Validation succeeded for <strong>{email}</strong>, but no reset email was dispatched because Firebase Web App credentials are not configured in `.env.local` yet.
                </>
              )}
            </p>
            <Button to="/login" variant="primary" className="mt-6 w-full">
              Return to Login
            </Button>
          </div>
        ) : (
          <>
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-extrabold text-[#16324F]">Reset Your Password</h1>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Enter your registered email address to receive a Firebase password reset link.
            </p>

            {authError && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <FormInput
                label="Email Address"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                error={error}
                placeholder="name@example.in"
              />
              <Button type="submit" variant="cta" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Sending Reset Link...' : 'Send Password Reset Link'}
              </Button>
            </form>

            <div className="mt-6 text-center">
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#159BD7] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Login
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
