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

export default function LoginPage() {
  useDocumentTitle('Login');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = searchParams.get('redirect') || '/candidate/dashboard';

  const {
    user,
    emailVerified,
    loading,
    isAuthenticated,
    isFirebaseConfigured,
    isUsingEmulators,
    login,
    logout,
  } = useAuth();
  const { isDevDemoAllowed, activateDemoMode } = useDemoCandidate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoNotice, setDemoNotice] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const errs = runValidators({
      email: validateEmail(email),
      password: validatePassword(password),
    });
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    if (!isFirebaseConfigured) {
      setDemoNotice(true);
      return;
    }

    setSubmitting(true);
    try {
      await login({ email, password, rememberMe: remember });
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setAuthError('');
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
              {isFirebaseConfigured
                ? isUsingEmulators
                  ? 'Firebase Auth (Local Emulator)'
                  : 'Firebase Authentication'
                : 'Portal Sign In (Config Pending)'}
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
                <span>Restoring authentication session...</span>
              </div>
            ) : isAuthenticated && user ? (
              <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-display text-base font-bold text-emerald-900">Signed In</h2>
                    <p className="mt-1 text-xs text-emerald-800 break-words">
                      Authenticated as <strong>{user.email}</strong> ({emailVerified ? 'Email verified' : 'Email verification pending'}).
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" variant="primary" onClick={() => navigate('/candidate/dashboard')}>
                        Go to Candidate Portal
                      </Button>
                      <Button size="sm" variant="outline" onClick={handleLogout}>
                        <LogOut className="h-3.5 w-3.5" /> Logout
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : demoNotice ? (
              <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5">
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <div>
                    <h2 className="font-display text-base font-bold text-amber-950">
                      Firebase Web App Configuration Pending
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-amber-900">
                      Frontend validation succeeded, but no real authentication took place because `.env.local` Firebase Web App credentials are not configured yet (and local Firebase Emulators are disabled).
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" variant="primary" onClick={() => navigate('/candidate/dashboard')}>
                        Preview Candidate UI
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setDemoNotice(false)}>
                        Back to Login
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
                ? 'Local development shortcuts. Candidate and role portals enforce Firebase Authentication and server-assigned Custom Claims.'
                : 'Sign in with your verified FutureZar account to access your assigned portal. All dashboards enforce Firebase Authentication and server-verified role claims.'}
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
