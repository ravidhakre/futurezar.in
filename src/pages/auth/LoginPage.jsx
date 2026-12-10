import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, CheckCircle2, Eye, EyeOff, ShieldCheck, UserCheck, Users } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormCheckbox, FormInput } from '../../components/common/FormControls';
import { runValidators, validatePassword, validateRequired } from '../../utils/validation';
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
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [demoNotice, setDemoNotice] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = runValidators({
      identifier: validateRequired(identifier, 'Email or Mobile Number'),
      password: validatePassword(password),
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      setDemoNotice(true);
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Login Card */}
        <div className="lg:col-span-6">
          <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
            <span className="inline-flex rounded-full bg-[#EAF7FF] px-3 py-1 text-xs font-semibold text-[#159BD7]">
              Portal Sign In (Demo UI)
            </span>
            <h1 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
              Welcome Back to FutureZar
            </h1>
            <p className="mt-1.5 text-sm text-[#64748B]">
              Sign in with your registered email address or mobile number to preview the portal interface.
            </p>

            {demoNotice ? (
              <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <div>
                    <h2 className="font-display text-base font-bold text-emerald-900">Frontend Validation Passed (Demo Mode)</h2>
                    <p className="mt-1 text-xs leading-relaxed text-emerald-800">
                      This Phase 1 build does not connect to an authentication server. Choose any role dashboard below or on the right to continue reviewing the interface.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" variant="primary" onClick={() => navigate('/candidate/dashboard')}>
                        Open Candidate Demo
                      </Button>
                      <Button size="sm" variant="navy" onClick={() => navigate('/management/dashboard')}>
                        Open Admin Demo
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <FormInput
                  label="Email or Mobile Number"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  error={errors.identifier}
                  placeholder="name@example.in or 98XXXXXXXX"
                />

                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                    Password <span className="text-[#FF8A35]">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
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
                    label="Remember me on this device"
                  />
                  <Link
                    to="/forgot-password"
                    className="shrink-0 text-xs font-semibold text-[#159BD7] hover:text-[#0F82B8]"
                  >
                    Forgot password?
                  </Link>
                </div>

                <Button type="submit" variant="cta" size="lg" className="w-full">
                  Login (Demo Preview) <ArrowRight className="h-4 w-4" />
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

        {/* Sample Role Preview Panel */}
        <div className="lg:col-span-6">
          <div className="rounded-3xl border border-[#E5EAF0] bg-[#16324F] p-6 sm:p-8 text-white shadow-card">
            <span className="inline-flex rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#EAF7FF]">
              Reviewer Quick Access
            </span>
            <h2 className="mt-3 font-display text-2xl font-bold">Sample Role Dashboard Previews</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Preview any of the four role-specific portals directly with realistic mock data. No live sign-in or credentials required in Phase 1.
            </p>

            <div className="mt-6 space-y-3">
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
