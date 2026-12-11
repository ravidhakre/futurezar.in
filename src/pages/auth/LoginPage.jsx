import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { FormCheckbox, FormInput } from '../../components/common/FormControls';
import { useAuth } from '../../context/AuthContext';
import { useDemoCandidate } from '../../context/DemoCandidateContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { runValidators, validateEmail, validatePassword } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const DEMO_ROLES = [
  {
    label: 'Candidate Dashboard',
    desc: 'Profile, open projects, tasks, attendance & earnings',
    icon: UserCheck,
    to: '/candidate/dashboard',
    tone: 'bg-[#EAF7FF] text-[#159BD7]',
  },
  {
    label: 'Vendor Dashboard',
    desc: 'Team roster, allocations, daily reports & statements',
    icon: Users,
    to: '/vendor/dashboard',
    tone: 'bg-orange-50 text-[#FF8A35]',
  },
  {
    label: 'Corporate Dashboard',
    desc: 'Submit projects, workforce charts & QA digests',
    icon: Building2,
    to: '/corporate/dashboard',
    tone: 'bg-[#16324F]/10 text-[#16324F]',
  },
  {
    label: 'Management / Admin Dashboard',
    desc: 'Enterprise KPIs, KYC queue, operations & finance',
    icon: ShieldCheck,
    to: '/management/dashboard',
    tone: 'bg-emerald-50 text-emerald-600',
  },
];

function resolveDefaultPortalForRole(roleClaim) {
  switch (roleClaim) {
    case 'super_admin':
    case 'admin':
    case 'management':
      return '/management/dashboard';
    case 'hr':
      return '/hr/dashboard';
    case 'vendor':
      return '/vendor/dashboard';
    case 'corporate':
      return '/corporate/dashboard';
    default:
      return '/candidate/dashboard';
  }
}

export default function LoginPage() {
  useDocumentTitle('Login');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const explicitRedirect = searchParams.get('redirect');

  const {
    user,
    role,
    emailVerified,
    loading,
    isAuthenticated,
    isFirebaseConfigured,
    isUsingEmulators,
    login,
    logout,
    resendVerification,
    refreshSession,
  } = useAuth();
  const { isDevDemoAllowed, activateDemoMode } = useDemoCandidate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [verificationFeedback, setVerificationFeedback] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setVerificationFeedback(null);

    const errs = runValidators({
      email: validateEmail(email),
      password: validatePassword(password),
    });
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    if (!isFirebaseConfigured) {
      setAuthError('Sign-in service is temporarily unavailable. Please try again shortly.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await login({ email, password, rememberMe: remember });
      if (!result.emailVerified) {
        // Keep unverified user on /login with clear verification instructions and resend option
        setVerificationFeedback({
          type: 'info',
          text: 'Please verify your email address before accessing your FutureZar portal.',
        });
        return;
      }
      const destination = explicitRedirect || resolveDefaultPortalForRole(result.role);
      navigate(destination, { replace: true });
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setResending(true);
    setVerificationFeedback(null);
    try {
      const res = await resendVerification();
      if (res?.alreadyVerified) {
        const refreshed = await refreshSession();
        if (refreshed?.emailVerified) {
          const destination = explicitRedirect || resolveDefaultPortalForRole(refreshed.role);
          navigate(destination, { replace: true });
          return;
        }
      }
      setVerificationFeedback({
        type: 'success',
        text: 'A new verification link has been sent. Please check your inbox and spam folder.',
      });
    } catch (err) {
      setVerificationFeedback({
        type: 'error',
        text: mapAuthError(err),
      });
    } finally {
      setResending(false);
    }
  };

  const handleCheckVerified = async () => {
    setCheckingVerification(true);
    setVerificationFeedback(null);
    try {
      const refreshed = await refreshSession();
      if (refreshed?.emailVerified) {
        const destination = explicitRedirect || resolveDefaultPortalForRole(refreshed.role);
        navigate(destination, { replace: true });
      } else {
        setVerificationFeedback({
          type: 'error',
          text: 'Your email address is still pending verification. Please open the link sent to your inbox and try again.',
        });
      }
    } catch (err) {
      setVerificationFeedback({
        type: 'error',
        text: mapAuthError(err),
      });
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleLogout = async () => {
    setAuthError('');
    setVerificationFeedback(null);
    try {
      await logout();
    } catch (err) {
      setAuthError(mapAuthError(err));
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Login Card */}
        <div className="lg:col-span-6">
          <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
            <span className="inline-flex rounded-full bg-[#EAF7FF] px-3 py-1 text-xs font-semibold text-[#159BD7]">
              {isUsingEmulators ? 'Local Dev Sign In' : 'FutureZar Portal Sign In'}
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
              Welcome Back to FutureZar
            </h1>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Sign in with your registered email address and password.
            </p>

            {loading ? (
              <div className="mt-6 flex items-center justify-center gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-6 text-sm font-medium text-[#64748B]">
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#EAF7FF] border-t-[#159BD7]" />
                <span>Checking your session...</span>
              </div>
            ) : isAuthenticated && user && !emailVerified ? (
              <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#FF8A35] shadow-sm">
                    <MailCheck className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="inline-flex rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#E67420]">
                      Email Verification Pending
                    </span>
                    <h2 className="mt-1.5 font-display text-base font-bold text-[#16324F]">
                      Verify Your Email Address to Continue
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#64748B] break-words">
                      Your account (<strong className="text-[#16324F]">{user.email}</strong>) has not been verified yet. Please check your inbox and spam folder for the verification link before accessing your portal.
                    </p>

                    {verificationFeedback && (
                      <div
                        role="status"
                        className={`mt-3 rounded-xl border px-3 py-2 text-xs font-semibold ${
                          verificationFeedback.type === 'error'
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : verificationFeedback.type === 'success'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-[#159BD7]/25 bg-[#EAF7FF] text-[#16324F]'
                        }`}
                      >
                        {verificationFeedback.text}
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="cta"
                        disabled={resending}
                        onClick={handleResendVerification}
                      >
                        {resending ? 'Sending...' : 'Resend Verification Email'}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={checkingVerification}
                        onClick={handleCheckVerified}
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${checkingVerification ? 'animate-spin' : ''}`} />
                        {checkingVerification ? 'Checking...' : "I've Verified — Continue"}
                      </Button>
                      <Button size="sm" variant="outline" onClick={handleLogout}>
                        <LogOut className="h-3.5 w-3.5" /> Sign Out
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : isAuthenticated && user && emailVerified ? (
              <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-base font-bold text-emerald-900">Signed In</h2>
                    <p className="mt-1 text-xs text-emerald-800 break-words">
                      Signed in as <strong>{user.email}</strong> (Email verified).
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          navigate(explicitRedirect || resolveDefaultPortalForRole(role))
                        }
                      >
                        Continue to Portal
                      </Button>
                      <Button size="sm" variant="outline" onClick={handleLogout}>
                        <LogOut className="h-3.5 w-3.5" /> Sign Out
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {authError && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs font-medium text-rose-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{authError}</span>
                  </div>
                )}

                <FormInput
                  label="Email Address"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={errors.email}
                  placeholder="name@example.in"
                />

                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                    Password <span className="text-[#FF8A35]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className={`w-full rounded-xl border bg-white px-3.5 py-2.5 pr-11 text-sm text-[#16324F] focus:outline-none focus:ring-2 ${
                        errors.password
                          ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                          : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {errors.password && <p className="mt-1 text-xs font-medium text-rose-600">{errors.password}</p>}
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <FormCheckbox
                    id="remember-me"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    label="Keep me signed in on this device"
                  />
                  <Link
                    to="/forgot-password"
                    className="shrink-0 text-xs font-semibold text-[#159BD7] hover:text-[#0F82B8]"
                  >
                    Forgot password?
                  </Link>
                </div>

                <Button type="submit" variant="cta" size="lg" className="w-full" disabled={submitting}>
                  {submitting ? 'Signing in...' : 'Sign In'} <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            )}

            <div className="mt-6 border-t border-[#E5EAF0] pt-5 text-center text-sm text-[#64748B]">
              New to FutureZar?{' '}
              <Link to="/register" className="font-semibold text-[#159BD7] hover:underline">
                Create an account
              </Link>
            </div>
          </div>
        </div>

        {/* Role Portal Access Panel */}
        <div className="lg:col-span-6">
          <div className="rounded-3xl border border-[#E5EAF0] bg-[#16324F] p-6 sm:p-8 text-white shadow-card">
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
              {import.meta.env.DEV ? 'Local Dev Quick Access' : 'Role-Protected Portals'}
            </span>
            <h2 className="mt-3 font-display text-2xl font-bold">
              {import.meta.env.DEV ? 'Role Dashboard Previews' : 'FutureZar Workforce Portals'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              {import.meta.env.DEV
                ? 'Local development shortcuts. All portals enforce verified account sign-in and role-based access control.'
                : 'Sign in with your verified FutureZar account to access your assigned portal. Every workspace is protected by verified role-based access controls.'}
            </p>

            <div className="mt-6 space-y-3">
              {import.meta.env.DEV && isDevDemoAllowed && (
                <button
                  type="button"
                  onClick={() => {
                    activateDemoMode('Work Active');
                    navigate('/candidate/dashboard');
                  }}
                  className="group flex w-full items-center justify-between gap-4 rounded-2xl border border-[#FF8A35]/50 bg-[#FF8A35]/15 p-4 text-left transition-all hover:border-[#FF8A35] hover:bg-[#FF8A35]/25"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF8A35] text-white">
                      <UserCheck className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-display text-sm font-bold text-white">
                        Launch DEV Demo Candidate Portal
                      </div>
                      <div className="text-xs text-orange-100 truncate">
                        Dev-only synthetic candidate (17 pages + 11 lifecycle states • disabled in prod)
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#FF8A35] transition-transform group-hover:translate-x-0.5" />
                </button>
              )}
              {DEMO_ROLES.map((role) => {
                const Icon = role.icon;
                return (
                  <Link
                    key={role.to}
                    to={role.to}
                    className="group flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-white/5 p-4 transition-all hover:border-[#159BD7] hover:bg-white/10"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${role.tone}`}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-white group-hover:text-[#EAF7FF]">
                          {role.label}
                        </div>
                        <div className="text-xs text-slate-300 truncate">{role.desc}</div>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-[#FF8A35]" />
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
