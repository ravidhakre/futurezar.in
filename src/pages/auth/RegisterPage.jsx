import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import CandidateRegistrationForm from '../../components/forms/CandidateRegistrationForm';
import VendorRegistrationForm from '../../components/forms/VendorRegistrationForm';
import CorporateRegistrationForm from '../../components/forms/CorporateRegistrationForm';
import SearchableLanguageSelect from '../../components/common/SearchableLanguageSelect';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const ROLE_ALIAS_MAP = {
  candidate: 'candidate',
  contributor: 'candidate',
  vendor: 'vendor',
  partner: 'vendor',
  corporate: 'corporate',
  client: 'corporate',
};

const REGISTRATION_JOURNEYS = [
  {
    id: 'candidate',
    title: 'Contributor',
    subtitle: 'Individual AI training contributors',
    description:
      'Participate in flexible household, retail, warehouse, and field AI data programs with transparent reporting.',
    highlights: [
      '4-step guided profile setup',
      'No registration fee',
      'Instant email verification',
    ],
    badge: 'Open Registration',
    cta: 'Continue as Contributor',
    icon: UserCheck,
    topBar: 'from-[#159BD7] via-[#38BDF8] to-sky-300',
    cardHover: 'hover:border-[#159BD7]/55',
    iconBox: 'bg-[#159BD7]/12 text-[#0E76A8] border-[#159BD7]/25 group-hover:bg-[#159BD7] group-hover:text-white',
    badgeClass: 'border-[#159BD7]/25 bg-[#EAF7FF]/90 text-[#0E76A8]',
    subtitleClass: 'text-[#0E76A8]',
    checkClass: 'text-[#159BD7]',
    ctaClass:
      'border-[#159BD7]/25 bg-[#EAF7FF]/80 text-[#0E76A8] group-hover:border-[#159BD7] group-hover:bg-[#159BD7] group-hover:text-white',
  },
  {
    id: 'vendor',
    title: 'Vendor / Partner',
    subtitle: 'Workforce agencies & regional staffing partners',
    description:
      'Mobilize and oversee multi-worker teams across FutureZar enterprise AI programs with dedicated partner tools.',
    highlights: [
      'Team roster & assignment tools',
      'Super Admin approval workflow',
      'Verified partner activation',
    ],
    badge: 'Partner Review',
    cta: 'Apply as Vendor / Partner',
    icon: Users,
    topBar: 'from-[#FF8A35] via-amber-400 to-orange-300',
    cardHover: 'hover:border-[#FF8A35]/55',
    iconBox: 'bg-[#FF8A35]/12 text-[#C85A0E] border-[#FF8A35]/25 group-hover:bg-[#FF8A35] group-hover:text-white',
    badgeClass: 'border-[#FF8A35]/25 bg-[#FFF3E8]/90 text-[#C85A0E]',
    subtitleClass: 'text-[#C85A0E]',
    checkClass: 'text-[#FF8A35]',
    ctaClass:
      'border-[#FF8A35]/25 bg-[#FFF3E8]/80 text-[#C85A0E] group-hover:border-[#FF8A35] group-hover:bg-[#FF8A35] group-hover:text-white',
  },
  {
    id: 'corporate',
    title: 'Client',
    subtitle: 'AI labs, robotics teams & enterprise organizations',
    description:
      'Commission managed real-world AI training datasets, track workforce mobilization, and review quality benchmarks.',
    highlights: [
      'Tenant-isolated client portal',
      'Super Admin enterprise review',
      'Dedicated QA visibility',
    ],
    badge: 'Enterprise Review',
    cta: 'Apply as Client',
    icon: Building2,
    topBar: 'from-[#16324F] via-[#1E4B7A] to-[#159BD7]',
    cardHover: 'hover:border-[#16324F]/45',
    iconBox: 'bg-[#16324F]/10 text-[#16324F] border-[#16324F]/20 group-hover:bg-[#16324F] group-hover:text-white',
    badgeClass: 'border-[#16324F]/15 bg-slate-100/90 text-[#16324F]',
    subtitleClass: 'text-[#16324F]',
    checkClass: 'text-[#16324F]',
    ctaClass:
      'border-[#16324F]/20 bg-slate-100/80 text-[#16324F] group-hover:border-[#16324F] group-hover:bg-[#16324F] group-hover:text-white',
  },
];

function resolveInitialRole(paramRole) {
  if (!paramRole) return null;
  const cleaned = String(paramRole).trim().toLowerCase();
  return ROLE_ALIAS_MAP[cleaned] || null;
}

export default function RegisterPage() {
  useDocumentTitle('Create Account — FutureZar');
  const [searchParams, setSearchParams] = useSearchParams();
  const [role, setRole] = useState(() => resolveInitialRole(searchParams.get('role')));
  const { language, dir, t, setLanguage } = useCandidateLanguage();

  useEffect(() => {
    setRole(resolveInitialRole(searchParams.get('role')));
  }, [searchParams]);

  const handleSelectRole = (nextRole) => {
    setRole(nextRole);
    setSearchParams({ role: nextRole });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleResetRole = () => {
    setRole(null);
    setSearchParams({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!role) {
    return (
      <div dir={dir} className="mx-auto max-w-5xl">
        <div className="mb-4 flex justify-end">
          <div className="w-full sm:w-64">
            <SearchableLanguageSelect
              id="register-role-language"
              label=""
              value={language}
              onChange={(code) => setLanguage(code, null)}
            />
          </div>
        </div>
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white/80 px-3.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#0E76A8] shadow-xs backdrop-blur-md">
            <Sparkles className="h-3.5 w-3.5 text-[#159BD7]" /> {t('regHeroBadge')}
          </span>
          <h1 className="mt-3.5 font-display text-2xl font-bold tracking-tight text-[#16324F] sm:text-3xl">
            {t('regHeroTitle')}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#64748B] sm:text-sm">
            {t('regHeroSubtitle')}
          </p>
        </div>

        <div className="mt-7 grid grid-cols-1 gap-5 md:grid-cols-3">
          {REGISTRATION_JOURNEYS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => handleSelectRole(card.id)}
                className={`fz-auth-glass-card group relative flex flex-col justify-between overflow-hidden rounded-3xl p-5 text-left transition-all duration-200 hover:-translate-y-1 hover:shadow-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7] sm:p-6 ${card.cardHover}`}
              >
                {/* Luminous Top Accent Bar */}
                <div
                  aria-hidden="true"
                  className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${card.topBar}`}
                />

                <div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div
                      className={`flex h-10 w-10 items-center justify-center rounded-2xl border transition-all ${card.iconBox}`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${card.badgeClass}`}
                    >
                      {card.badge}
                    </span>
                  </div>

                  <h2 className="mt-4 font-display text-lg font-bold text-[#16324F] transition-colors">
                    {card.title}
                  </h2>
                  <p className={`mt-0.5 text-xs font-semibold ${card.subtitleClass}`}>
                    {card.subtitle}
                  </p>
                  <p className="mt-2.5 text-xs leading-relaxed text-[#64748B]">
                    {card.description}
                  </p>

                  <ul className="mt-4 space-y-2 border-t border-slate-200/70 pt-3.5 text-xs text-[#16324F]">
                    {card.highlights.map((item) => (
                      <li key={item} className="flex items-center gap-2">
                        <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${card.checkClass}`} />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div
                  className={`mt-5 flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-xs font-bold transition-all ${card.ctaClass}`}
                >
                  <span>{card.cta}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Invitation-Only Notice for Staff & Super Admin */}
        <div className="fz-auth-glass-card mx-auto mt-7 flex max-w-3xl flex-col items-center justify-between gap-3 rounded-2xl px-5 py-3.5 text-center sm:flex-row sm:text-left">
          <div className="flex items-center gap-2.5 text-xs text-[#64748B]">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#159BD7]/12 text-[#159BD7]">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span>
              <strong className="text-[#16324F]">FutureZar Staff &amp; Administrators:</strong> Internal accounts are strictly invitation and admin-controlled.
            </span>
          </div>
          <Link
            to="/login"
            className="shrink-0 whitespace-nowrap rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/80 px-3 py-1.5 text-xs font-bold text-[#0E76A8] transition-colors hover:bg-[#159BD7] hover:text-white"
          >
            Sign in with credentials →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div dir={dir} className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 px-1">
        <button
          type="button"
          onClick={handleResetRole}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/90 bg-white/75 px-3 py-1.5 text-xs font-semibold text-[#475569] shadow-xs backdrop-blur-md transition-colors hover:border-[#159BD7]/40 hover:bg-white hover:text-[#159BD7]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> {t('regChangeRole')}
        </button>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="hidden text-xs font-semibold text-[#475569] sm:inline">
              {t('regWebsiteLanguageLabel')}:
            </span>
            <div className="w-52 sm:w-60">
              <SearchableLanguageSelect
                id="register-form-website-language"
                label=""
                compact
                value={language}
                onChange={(code) => setLanguage(code, null)}
              />
            </div>
          </div>

          <span className="text-xs text-[#64748B]">
            {t('regAlreadyRegistered')}{' '}
            <Link to="/login" className="font-bold text-[#159BD7] hover:underline">
              {t('loginSubmitCta')}
            </Link>
          </span>
        </div>
      </div>

      {role === 'candidate' && <CandidateRegistrationForm />}
      {role === 'vendor' && <VendorRegistrationForm />}
      {role === 'corporate' && <CorporateRegistrationForm />}
    </div>
  );
}
