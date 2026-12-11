import React, { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Lock,
  LogOut,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemoCandidate } from '../../context/DemoCandidateContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { normalizeRole, resolveDefaultPortalForRole } from '../../lib/roleRouting';
import Button from '../common/Button';
import Logo from '../common/Logo';

const ALLOWED_CANDIDATE_PORTAL_ROLES = [null, 'candidate'];

/**
 * Protects Candidate routes using Firebase Authentication state, email verification
 * policy, and server-issued Custom Claims.
 * - Unauthenticated users are redirected to /login?redirect=<currentPath>.
 * - Authenticated users with an incompatible Custom Claim role (e.g. vendor/corporate)
 *   are blocked from candidate-only routes.
 * - Authenticated candidates with unverified email are blocked from protected candidate
 *   dashboard features until email verification is completed.
 */
export default function ProtectedCandidateRoute({ children }) {
  const location = useLocation();
  const {
    user,
    role,
    emailVerified,
    loading,
    isAuthenticated,
    isFirebaseConfigured,
    resendVerification,
    refreshSession,
    logout,
  } = useAuth();
  const { isDevDemoAllowed, isDemoActive } = useDemoCandidate();

  // Strictly DEV-ONLY demo mode (statically false in production builds — zero prod bypass)
  if (import.meta.env.DEV && isDevDemoAllowed && isDemoActive && !isAuthenticated) {
    return children;
  }

  const [statusMessage, setStatusMessage] = useState('');
  const [statusError, setStatusError] = useState('');
  const [resending, setResending] = useState(false);
  const [checking, setChecking] = useState(false);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F8FA] p-4">
        <div className="rounded-2xl border border-[#E5EAF0] bg-white px-6 py-5 text-center shadow-card">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[#EAF7FF] border-t-[#159BD7]" />
          <p className="mt-3 text-sm font-semibold text-[#16324F]">Verifying authentication session...</p>
        </div>
      </div>
    );
  }

  if (isFirebaseConfigured && !isAuthenticated) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  const normalizedRole = normalizeRole(role);
  if (isFirebaseConfigured && isAuthenticated && !ALLOWED_CANDIDATE_PORTAL_ROLES.includes(normalizedRole)) {
    // Super Admin, Staff, Vendor, and Corporate accounts must NEVER view Candidate Profile/Portal — redirect to their authorized portal
    return <Navigate to={resolveDefaultPortalForRole(normalizedRole)} replace />;
  }

  const handleResend = async () => {
    setResending(true);
    setStatusMessage('');
    setStatusError('');
    try {
      await resendVerification();
      setStatusMessage('Verification email sent. Please check your inbox (and spam folder).');
    } catch (err) {
      setStatusError(mapAuthError(err));
    } finally {
      setResending(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setStatusMessage('');
    setStatusError('');
    try {
      const res = await refreshSession();
      if (res?.emailVerified) {
        setStatusMessage('Email verified! Opening your Candidate Dashboard...');
      } else {
        setStatusError('Your email is still unverified. Click the verification link sent to your email and try again.');
      }
    } catch (err) {
      setStatusError(mapAuthError(err));
    } finally {
      setChecking(false);
    }
  };

  // Enforce email verification policy before granting access to protected candidate features
  if (isFirebaseConfigured && isAuthenticated && user && !emailVerified) {
    return (
      <div className="flex min-h-screen flex-col bg-[#F5F8FA]">
        <header className="border-b border-[#E5EAF0] bg-white">
          <div className="container-fz flex h-16 items-center justify-between gap-4">
            <Logo size="sm" />
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Website
            </Link>
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-lg rounded-3xl border border-[#E5EAF0] bg-white p-6 text-center shadow-card sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <MailCheck className="h-7 w-7" />
            </div>
            <span className="mt-4 inline-flex rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
              Email Verification Required
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F]">
              Verify Your Email to Access the Candidate Portal
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">
              We sent a verification link to <strong className="text-[#16324F]">{user.email}</strong>. To protect candidate accounts, protected dashboard features remain locked until your email address is verified.
            </p>

            {statusMessage && (
              <div className="mt-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left text-xs font-medium text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>{statusMessage}</span>
              </div>
            )}

            {statusError && (
              <div className="mt-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-left text-xs font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{statusError}</span>
              </div>
            )}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
              <Button
                variant="cta"
                size="md"
                className="w-full sm:w-auto"
                disabled={checking || resending}
                onClick={handleCheckStatus}
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                {checking ? 'Checking Status...' : "I've Verified — Continue"}
              </Button>
              <Button
                variant="outline"
                size="md"
                className="w-full sm:w-auto"
                disabled={resending || checking}
                onClick={handleResend}
              >
                <MailCheck className="h-4 w-4" />
                {resending ? 'Sending Email...' : 'Resend Verification Email'}
              </Button>
            </div>

            <div className="mt-6 border-t border-[#E5EAF0] pt-4">
              <button
                type="button"
                onClick={() => logout()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:underline"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign out and switch account
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return children;
}
