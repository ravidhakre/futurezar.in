import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { useAuth } from '../../context/AuthContext';
import { mapAuthError, verifyEmailActionCode } from '../../lib/firebaseAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function VerifyEmailPage() {
  useDocumentTitle('Email Verification');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const mode = searchParams.get('mode');
  const oobCode = searchParams.get('oobCode');

  const { user, emailVerified, loading, resendVerification, refreshSession } = useAuth();

  // status: 'verifying' | 'verified' | 'pending' | 'expired' | 'idle'
  const [status, setStatus] = useState(oobCode ? 'verifying' : 'checking');
  const [errorMessage, setErrorMessage] = useState('');
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState('');
  const [checking, setChecking] = useState(false);
  const refreshSessionRef = useRef(refreshSession);
  refreshSessionRef.current = refreshSession;
  const userRef = useRef(user);
  userRef.current = user;

  // Effect 1: Handle Firebase verification links (?mode=verifyEmail|verifyAndChangeEmail&oobCode=...) cleanly without auth-loading cancellation
  useEffect(() => {
    if (!oobCode || (mode && mode !== 'verifyEmail' && mode !== 'verifyAndChangeEmail')) return undefined;
    let cancelled = false;

    setStatus('verifying');
    setErrorMessage('');

    verifyEmailActionCode(oobCode)
      .then(async () => {
        if (userRef.current) {
          await refreshSessionRef.current().catch(() => null);
        }
        if (!cancelled) setStatus('verified');
      })
      .catch(async (err) => {
        if (userRef.current) {
          const refreshed = await refreshSessionRef.current().catch(() => null);
          if (!cancelled && refreshed?.emailVerified) {
            setStatus('verified');
            return;
          }
        }
        if (!cancelled) {
          setErrorMessage(mapAuthError(err));
          setStatus('expired');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [oobCode, mode]);

  // Effect 2: Direct visit or refresh without oobCode — never trust client-only flags; query Auth session
  useEffect(() => {
    if (oobCode && (!mode || mode === 'verifyEmail' || mode === 'verifyAndChangeEmail')) return undefined;
    if (loading) return undefined;
    let active = true;

    async function checkSignedInStatus() {
      if (user) {
        const refreshed = await refreshSession().catch(() => null);
        if (!active) return;
        if (refreshed?.emailVerified || emailVerified) {
          setStatus('verified');
        } else {
          setStatus('pending');
        }
      } else {
        setStatus('idle');
      }
    }

    checkSignedInStatus();
    return () => {
      active = false;
    };
  }, [oobCode, mode, loading, user, emailVerified, refreshSession]);

  const handleResend = async () => {
    setResending(true);
    setResendFeedback('');
    setErrorMessage('');
    try {
      const res = await resendVerification();
      if (res?.alreadyVerified) {
        await refreshSession().catch(() => null);
        setStatus('verified');
      } else {
        setResendFeedback('A new verification link has been sent. Please check your inbox and spam folder.');
      }
    } catch (err) {
      setErrorMessage(mapAuthError(err));
    } finally {
      setResending(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setErrorMessage('');
    setResendFeedback('');
    try {
      const refreshed = await refreshSession();
      if (refreshed?.emailVerified) {
        setStatus('verified');
      } else {
        setErrorMessage('Your email address is still pending verification. Please open the link sent to your inbox.');
      }
    } catch (err) {
      setErrorMessage(mapAuthError(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl">
      <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 text-center shadow-card sm:p-10">
        {(status === 'verifying' || status === 'checking') && (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
              Verifying Your Email Address
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">
              Please wait while we confirm your email verification link.
            </p>
          </>
        )}

        {status === 'verified' && (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <span className="mt-5 inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-xs font-semibold text-emerald-700">
              Account Activated
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
              Email Verified Successfully
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              Your email address has been verified successfully. You can now sign in to your FutureZar account.
            </p>
            <div className="mt-7 flex justify-center">
              <Button
                variant="cta"
                size="lg"
                onClick={() => navigate('/login', { replace: true })}
              >
                Go to Login <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </>
        )}

        {status === 'pending' && (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7] ring-8 ring-[#EAF7FF]/60">
              <MailCheck className="h-8 w-8" />
            </div>
            <span className="mt-5 inline-flex rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3.5 py-1 text-xs font-semibold text-[#E67420]">
              Email Verification Pending
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
              Verify Your Email Address
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              Your FutureZar account has been created successfully. We&apos;ve sent a verification link to your registered email address. Please verify your email to activate your account and continue.
            </p>
            <p className="mt-2.5 text-xs leading-relaxed text-[#64748B]">
              Please check your inbox and spam folder. Once you verify your email address, you can sign in to your FutureZar account.
            </p>

            {resendFeedback && (
              <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
                {resendFeedback}
              </div>
            )}
            {errorMessage && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
                {errorMessage}
              </div>
            )}

            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Button variant="cta" size="lg" disabled={resending} onClick={handleResend}>
                {resending ? 'Sending...' : 'Resend Verification Email'}
              </Button>
              <Button variant="outline" size="lg" disabled={checking} onClick={handleCheckStatus}>
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                {checking ? 'Checking...' : 'Check Status'}
              </Button>
            </div>
            <div className="mt-4">
              <Button to="/" variant="ghost" size="sm">
                Back to Website
              </Button>
            </div>
          </>
        )}

        {status === 'expired' && (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-8 ring-amber-50/60">
              <AlertCircle className="h-8 w-8" />
            </div>
            <span className="mt-5 inline-flex rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1 text-xs font-semibold text-amber-800">
              Verification Link Unavailable
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
              Verification Link Expired or Invalid
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              {errorMessage || 'This verification link is invalid, expired, or has already been used.'}
            </p>

            {resendFeedback && (
              <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
                {resendFeedback}
              </div>
            )}

            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              {user && (
                <Button variant="cta" size="lg" disabled={resending} onClick={handleResend}>
                  {resending ? 'Sending...' : 'Resend Verification Email'}
                </Button>
              )}
              <Button variant={user ? 'outline' : 'cta'} size="lg" onClick={() => navigate('/login')}>
                Go to Login <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </>
        )}

        {status === 'idle' && (
          <>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7] ring-8 ring-[#EAF7FF]/60">
              <MailCheck className="h-8 w-8" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
              Email Verification
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              Please open the verification link sent to your registered email address, or sign in to check your verification status and request a new verification email.
            </p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Button variant="cta" size="lg" onClick={() => navigate('/login')}>
                Go to Login <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/" variant="outline" size="lg">
                Back to Website
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
