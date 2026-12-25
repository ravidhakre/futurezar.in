import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import CandidateRegistrationForm from '../../components/forms/CandidateRegistrationForm';
import VendorRegistrationForm from '../../components/forms/VendorRegistrationForm';
import CorporateRegistrationForm from '../../components/forms/CorporateRegistrationForm';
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
    accentBg: 'bg-[#EAF7FF] text-[#159BD7]',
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
    accentBg: 'bg-orange-50 text-[#FF8A35]',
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
    accentBg: 'bg-[#16324F]/10 text-[#16324F]',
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
      <div className="mx-auto max-w-5xl">
        <div className="mx-auto max-w-2xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#159BD7]">
            Get Started with FutureZar
          </span>
          <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
            How would you like to join?
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[#64748B] sm:text-base">
            Choose your account type to begin a guided onboarding flow tailored to your role.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
          {REGISTRATION_JOURNEYS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => handleSelectRole(card.id)}
                className="group flex flex-col justify-between rounded-3xl border border-[#E5EAF0] bg-white p-6 text-left shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-[#159BD7] hover:shadow-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-2xl transition-colors ${card.accentBg} group-hover:bg-[#159BD7] group-hover:text-white`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="rounded-full border border-[#E5EAF0] bg-[#F8FAFC] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-[#64748B]">
                      {card.badge}
                    </span>
                  </div>

                  <h2 className="mt-5 font-display text-xl font-extrabold text-[#16324F] group-hover:text-[#159BD7] transition-colors">
                    {card.title}
                  </h2>
                  <p className="mt-1 text-xs font-semibold text-[#159BD7]">{card.subtitle}</p>
                  <p className="mt-2.5 text-xs leading-relaxed text-[#64748B]">
                    {card.description}
                  </p>

                  <ul className="mt-4 space-y-2 border-t border-[#E5EAF0] pt-4 text-xs text-[#16324F]">
                    {card.highlights.map((item) => (
                      <li key={item} className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-4 py-2.5 text-xs font-bold text-[#16324F] transition-colors group-hover:border-[#159BD7] group-hover:bg-[#159BD7] group-hover:text-white">
                  <span>{card.cta}</span>
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Invitation-Only Notice for Staff & Super Admin */}
        <div className="mx-auto mt-8 flex max-w-3xl flex-col items-center justify-between gap-3 rounded-2xl border border-[#E5EAF0] bg-white px-5 py-4 text-center sm:flex-row sm:text-left">
          <div className="flex items-center gap-2.5 text-xs text-[#64748B]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#159BD7]" />
            <span>
              <strong className="text-[#16324F]">FutureZar Staff &amp; Administrators:</strong> Internal accounts are strictly invitation and admin-controlled.
            </span>
          </div>
          <Link
            to="/login"
            className="shrink-0 text-xs font-semibold text-[#159BD7] hover:text-[#0F82B8] hover:underline"
          >
            Sign in with credentials →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={handleResetRole}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B] transition-colors hover:text-[#159BD7]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Change Account Type
        </button>
        <span className="text-xs text-[#64748B]">
          Already registered?{' '}
          <Link to="/login" className="font-semibold text-[#159BD7] hover:underline">
            Sign In
          </Link>
        </span>
      </div>

      {role === 'candidate' && <CandidateRegistrationForm />}
      {role === 'vendor' && <VendorRegistrationForm />}
      {role === 'corporate' && <CorporateRegistrationForm />}
    </div>
  );
}
