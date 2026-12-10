import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput } from '../../components/common/FormControls';
import { validateRequired } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function ForgotPasswordPage() {
  useDocumentTitle('Forgot Password');
  const [identifier, setIdentifier] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    const err = validateRequired(identifier, 'Email or Mobile Number');
    setError(err);
    if (!err) setSent(true);
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
        {sent ? (
          <div className="py-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h1 className="mt-4 font-display text-2xl font-bold text-[#16324F]">Demo Reset Requested</h1>
            <p className="mt-2 text-sm text-[#64748B]">
              In a live environment, recovery instructions would be sent to <strong>{identifier}</strong>. No real email or SMS is dispatched in Phase 1.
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
              Enter your registered email address or mobile number to preview the password recovery flow.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <FormInput
                label="Email or Mobile Number"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                error={error}
                placeholder="name@example.in or 98XXXXXXXX"
              />
              <Button type="submit" variant="cta" size="lg" className="w-full">
                Send Demo Recovery Link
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
