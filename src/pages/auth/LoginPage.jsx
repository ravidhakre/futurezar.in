import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { FormCheckbox } from '../../components/common/FormControls';
import SearchableLanguageSelect from '../../components/common/SearchableLanguageSelect';
import { useAuth } from '../../context/AuthContext';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { useDemoCandidate } from '../../context/DemoCandidateContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import {
  getPortalLabelForRole,
  isRedirectAllowedForRole,
  resolveDefaultPortalForRole,
} from '../../lib/roleRouting';
import { runValidators, validateEmail, validateLoginPassword } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const DEMO_ROLES = [
  {
    label: 'Contributor Dashboard',
    desc: 'Profile, recording guides, reports & wallet',
    icon: UserCheck,
    to: '/candidate/dashboard',
    tone: 'bg-[#EAF7FF] text-[#159BD7]',
  },
  {
    label: 'Vendor Dashboard',
    desc: 'Team roster, work management & statements',
    icon: Users,
    to: '/vendor/dashboard',
    tone: 'bg-orange-50 text-[#FF8A35]',
  },
  {
    label: 'Client Portal',
    desc: 'Submit projects, workforce charts & QA digests',
    icon: Building2,
    to: '/corporate/dashboard',
    tone: 'bg-[#16324F]/10 text-[#16324F]',
  },
  {
    label: 'Management / Admin Dashboard',
    desc: 'Enterprise KPIs, governance & operations',
    icon: ShieldCheck,
    to: '/management/dashboard',
    tone: 'bg-emerald-50 text-emerald-600',
  },
];

function resolveLoginDestination(explicitRedirect, roleClaim) {
  if (explicitRedirect && isRedirectAllowedForRole(explicitRedirect, roleClaim)) {
    return explicitRedirect;
  }
  return resolveDefaultPortalForRole(roleClaim);
}

export default function LoginPage() {
  useDocumentTitle('Sign In — FutureZar');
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
  const { language, dir, t, setLanguage } = useCandidateLanguage();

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
      email: validateEmail(email, t),
      password: validateLoginPassword(password, t),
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
        setVerificationFeedback({
          type: 'info',
          text: 'Please verify your email address before accessing your FutureZar portal.',
        });
        return;
      }
      const destination = resolveLoginDestination(explicitRedirect, result.role);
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
          const destination = resolveLoginDestination(explicitRedirect, refreshed.role);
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
        const destination = resolveLoginDestination(explicitRedirect, refreshed.role);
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
    <div dir={dir} className="mx-auto max-w-5xl space-y-6">
      <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
        {/* Left AI Platform Showcase Glass Panel */}
        <div className="fz-auth-ai-panel relative hidden flex-col justify-between overflow-hidden rounded-3xl p-7 text-white lg:col-span-5 lg:flex">
          {/* Decorative AI Orbital Rings */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-14 h-52 w-52 rounded-full border border-sky-300/20"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-6 -top-6 h-36 w-36 rounded-full border border-white/15"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-16 -left-12 h-48 w-48 rounded-full border border-orange-300/15"
          />

          <div className="relative z-10">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-sky-100 backdrop-blur-md">
              <Sparkles className="h-3 w-3 text-[#38BDF8]" /> Embodied AI Data Platform
            </span>

            <h2 className="mt-5 font-display text-2xl font-bold leading-snug tracking-tight text-white">
              Human intelligence powering real-world AI.
            </h2>
            <p className="mt-2.5 text-xs leading-relaxed text-sky-100/80">
              One unified, zero-trust workspace for real-world dataset contributors, agency partners, enterprise AI clients, and quality operations.
            </p>

            {/* 3 Frosted AI Pillar Cards */}
            <div className="mt-6 space-y-2.5">
              <div className="flex items-start gap-3 rounded-2xl border border-white/12 bg-white/[0.07] p-3 backdrop-blur-md">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#38BDF8]/20 text-[#38BDF8]">
                  <Video className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">Guided Recording Studio</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-sky-100/75">
                    22+ Indian languages, structured video tasks &amp; private Backblaze B2 upload.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-2xl border border-white/12 bg-white/[0.07] p-3 backdrop-blur-md">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF8A35]/20 text-[#FF9F5A]">
                  <Cpu className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">Verified Manual QC &amp; Datasets</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-sky-100/75">
                    Human-reviewed clips with strict Client vs FutureZar dataset separation.
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-2xl border border-white/12 bg-white/[0.07] p-3 backdrop-blur-md">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-400/20 text-emerald-300">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">Role-Based Access Control</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-sky-100/75">
                    Verified email authentication with automatic workspace routing.
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="relative z-10 mt-6 flex items-center justify-between gap-2 border-t border-white/15 pt-4 text-[11px] text-sky-100/75">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Globe className="h-3.5 w-3.5 text-[#38BDF8]" /> Pan-India Workforce
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-white">
              Encrypted Access
            </span>
          </div>
        </div>

        {/* Right Luminous Frosted Glass Sign-In Card */}
        <div className="lg:col-span-7">
          <div className="fz-auth-glass-card flex h-full flex-col justify-between rounded-3xl p-6 sm:p-8 lg:p-9">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-[#EAF7FF]/90 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#0E76A8]">
                  <Lock className="h-3 w-3 text-[#159BD7]" />
                  {isUsingEmulators ? 'Local Dev Sign In' : t('loginBadge')}
                </span>
                <div className="w-44 sm:w-48">
                  <SearchableLanguageSelect
                    id="login-portal-language"
                    value={language}
                    onChange={(code) => setLanguage(code, null)}
                    compact
                  />
                </div>
              </div>

              <h1 className="mt-4 font-display text-xl font-bold tracking-tight text-[#16324F] sm:text-2xl">
                {t('loginHeading')}
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#64748B] sm:text-[13px]">
                {t('loginSubtitle')}
              </p>

              {loading ? (
                <div className="mt-6 flex items-center justify-center gap-3 rounded-2xl border border-slate-200/70 bg-white/70 p-6 text-xs font-medium text-[#64748B]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" />
                  <span>Checking your session...</span>
                </div>
              ) : isAuthenticated && user && !emailVerified ? (
                <div className="mt-6 rounded-2xl border border-amber-200/90 bg-amber-50/85 p-5 backdrop-blur-md">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#FF8A35] shadow-sm">
                      <MailCheck className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="inline-flex rounded-full bg-orange-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#E67420]">
                        Email Verification Pending
                      </span>
                      <h2 className="mt-1.5 font-display text-sm font-bold text-[#16324F]">
                        Verify Your Email Address to Continue
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-[#64748B] break-words">
                        Your account (<strong className="text-[#16324F]">{user.email}</strong>) has not been verified yet. Please open the verification link sent to your inbox or spam folder.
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
                <div className="mt-6 rounded-2xl border border-emerald-200/90 bg-emerald-50/85 p-5 backdrop-blur-md">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-sm font-bold text-emerald-950">Signed In</h2>
                      <p className="mt-1 text-xs text-emerald-800 break-words">
                        Authenticated as <strong>{user.email}</strong>.
                      </p>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => navigate(resolveLoginDestination(explicitRedirect, role))}
                        >
                          Open {getPortalLabelForRole(role)} <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="sm" variant="outline" onClick={handleLogout}>
                          <LogOut className="h-3.5 w-3.5" /> Sign Out
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
                  {authError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{authError}</span>
                    </div>
                  )}

                  <div>
                    <label htmlFor="login-email" className="mb-1.5 block text-xs font-semibold text-[#16324F]">
                      {t('loginEmailLabel')} <span className="text-[#FF8A35]">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                      <input
                        id="login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                        }}
                        placeholder="name@company.com"
                        className={`w-full rounded-xl border bg-white/90 py-2.5 pl-10 pr-3.5 text-sm text-[#16324F] placeholder-[#94A3B8] shadow-xs transition-all focus:bg-white focus:outline-none focus:ring-2 ${
                          errors.email
                            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                            : 'border-slate-200/90 focus:border-[#159BD7] focus:ring-[#159BD7]/20'
                        }`}
                      />
                    </div>
                    {errors.email && (
                      <p className="mt-1 text-xs font-medium text-rose-600">{errors.email}</p>
                    )}
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label htmlFor="login-password" className="block text-xs font-semibold text-[#16324F]">
                        {t('loginPasswordLabel')} <span className="text-[#FF8A35]">*</span>
                      </label>
                      <Link
                        to="/forgot-password"
                        className="text-xs font-semibold text-[#159BD7] hover:text-[#0F82B8] hover:underline"
                      >
                        {t('loginForgotPassword')}
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                        }}
                        placeholder="Enter your password"
                        className={`w-full rounded-xl border bg-white/90 py-2.5 pl-10 pr-11 text-sm text-[#16324F] placeholder-[#94A3B8] shadow-xs transition-all focus:bg-white focus:outline-none focus:ring-2 ${
                          errors.password
                            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                            : 'border-slate-200/90 focus:border-[#159BD7] focus:ring-[#159BD7]/20'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#16324F]"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {errors.password && (
                      <p className="mt-1 text-xs font-medium text-rose-600">{errors.password}</p>
                    )}
                  </div>

                  <div className="pt-0.5">
                    <FormCheckbox
                      id="remember-me"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      label={t('loginRememberMe')}
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="cta"
                    size="lg"
                    className="w-full shadow-[0_10px_24px_-8px_rgba(255,138,53,0.55)]"
                    disabled={submitting}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> {t('loginSigningIn')}
                      </>
                    ) : (
                      <>
                        {t('loginSubmitCta')} <ArrowRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                </form>
              )}
            </div>

            <div className="mt-6 space-y-2.5 border-t border-slate-200/70 pt-5 text-center">
              <p className="text-xs text-[#64748B] sm:text-[13px]">
                {t('loginNewToFutureZar')}{' '}
                <Link to="/register" className="whitespace-nowrap font-bold text-[#159BD7] hover:underline">
                  {t('loginCreateAccount')}
                </Link>
              </p>
              <p className="text-[11px] text-[#64748B]">
                {t('loginRoleNotice')}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Local DEV Portal Shortcuts — Stripped Automatically in Production */}
      {import.meta.env.DEV && (
        <div className="fz-auth-glass-card rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="inline-flex rounded-full border border-[#FF8A35]/30 bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#D96814]">
                Local Dev Quick Access
              </span>
              <h2 className="mt-1.5 font-display text-sm font-bold text-[#16324F] sm:text-base">
                Role Portal Previews (Dev Only — Hidden in Production)
              </h2>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {isDevDemoAllowed && (
              <button
                type="button"
                onClick={() => {
                  activateDemoMode('Work Active');
                  navigate('/candidate/dashboard');
                }}
                className="group flex items-center gap-2.5 rounded-2xl border border-[#FF8A35]/35 bg-[#FFF4EB]/90 p-3 text-left transition-all hover:border-[#FF8A35] hover:bg-[#FFF0E2]"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FF8A35] text-white">
                  <UserCheck className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="truncate font-display text-xs font-bold text-[#16324F]">
                    Launch DEV Demo Contributor Portal
                  </div>
                  <div className="truncate text-[10px] text-[#C85A0E]">Synthetic dev mode</div>
                </div>
              </button>
            )}

            {DEMO_ROLES.map((r) => {
              const Icon = r.icon;
              return (
                <Link
                  key={r.to}
                  to={r.to}
                  className="group flex items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-white/85 p-3 transition-all hover:border-[#159BD7]/50 hover:bg-white"
                >
                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${r.tone}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-display text-xs font-bold text-[#16324F] group-hover:text-[#159BD7]">
                      {r.label}
                    </div>
                    <div className="truncate text-[10px] text-[#64748B]">{r.desc}</div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
