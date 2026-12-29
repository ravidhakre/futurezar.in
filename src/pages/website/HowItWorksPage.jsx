import React, { useState } from 'react';
import { ArrowRight, Building2, CheckCircle2, ClipboardList, Cpu, ShieldCheck, UserCheck, Users } from 'lucide-react';
import Button from '../../components/common/Button';
import SectionHeader from '../../components/common/SectionHeader';
import { HOW_IT_WORKS_STEPS } from '../../data/mock/websiteData';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const STEP_ICONS = { ClipboardList, Users, Cpu, ShieldCheck };

const ROLE_JOURNEYS = {
  candidate: {
    label: 'For Candidates',
    icon: UserCheck,
    ctaLabel: 'Register as Candidate',
    ctaTo: '/register?role=candidate',
    previewTo: '/candidate/dashboard',
    steps: [
      { title: 'Create Your Profile', desc: 'Sign up with your location, education, work mode preference, and preferred industry.' },
      { title: 'Complete SOP Orientation', desc: 'Review structured recording guidelines, safety briefs, and sample quality benchmarks.' },
      { title: 'Apply & Execute Tasks', desc: 'Select open remote or field-based projects and complete assigned tasks on schedule.' },
      { title: 'QA Review & Project Payout', desc: 'Track review approval status and transparent project-based earnings inside your dashboard.' },
    ],
  },
  vendor: {
    label: 'For Vendor Partners',
    icon: Users,
    ctaLabel: 'Register as Vendor',
    ctaTo: '/register?role=vendor',
    steps: [
      { title: 'Partner Onboarding', desc: 'Submit agency profile, regional coverage, industry expertise, and team capacity.' },
      { title: 'Receive Project Allocations', desc: 'Access multi-worker project scopes aligned to your regional operational hubs.' },
      { title: 'Manage Your Team', desc: 'Assign team members, coordinate daily workflows, and monitor QA metrics.' },
      { title: 'Milestone Settlement', desc: 'Review project-level delivery summaries and transparent vendor payment statements.' },
    ],
  },
  corporate: {
    label: 'For Corporate Clients',
    icon: Building2,
    ctaLabel: 'Submit Project Requirement',
    ctaTo: '/corporate',
    previewTo: '/corporate/dashboard',
    steps: [
      { title: 'Define Training Scope', desc: 'Share target environments, activity taxonomy, worker count, timelines, and quality criteria.' },
      { title: 'Pilot Calibration', desc: 'FutureZar conducts an initial calibration batch to lock visual framing and SOP compliance.' },
      { title: 'Managed Workforce Scale-Up', desc: 'Deploy vetted individual candidates and vendor teams across selected cities and facilities.' },
      { title: 'Audited Delivery & Reporting', desc: 'Monitor progress, QA pass rates, and batch deliverables through the Corporate Portal.' },
    ],
  },
};

export default function HowItWorksPage() {
  useDocumentTitle('How It Works');
  const [roleTab, setRoleTab] = useState('candidate');
  const activeJourney = ROLE_JOURNEYS[roleTab];

  return (
    <div>
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              Platform Workflow
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              How FutureZar Turns Real-World Activities into Verified AI Data.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Every project follows a four-stage operational framework built for clarity, repeatability, and transparent accountability across all participants.
            </p>
          </div>
        </div>
      </section>

      {/* 4-Step Pipeline */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Core Lifecycle"
            title="Four Stages from Requirement to Verified Delivery"
          />
          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = STEP_ICONS[item.iconName] || ClipboardList;
              return (
                <div key={item.step} className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-6">
                  <div className="flex items-center justify-between">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#159BD7] text-white">
                      <Icon className="h-6 w-6" />
                    </div>
                    <span className="font-display text-2xl font-extrabold text-[#159BD7]/35">{item.step}</span>
                  </div>
                  <h3 className="mt-5 font-display text-lg font-bold text-[#16324F]">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{item.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Role-Specific Journeys */}
      <section className="section-padding border-t border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Role Journeys"
            title="Tailored Experience for Every Stakeholder"
            description="Switch tabs below to inspect how candidates, workforce vendor partners, and corporate teams operate on FutureZar."
          />

          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {Object.entries(ROLE_JOURNEYS).map(([key, item]) => {
              const Icon = item.icon;
              const isSelected = roleTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRoleTab(key)}
                  className={`inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition-all ${
                    isSelected
                      ? 'bg-[#16324F] text-white shadow-sm'
                      : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="mt-10 rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-10 shadow-card">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              {activeJourney.steps.map((s, idx) => (
                <div key={s.title} className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#EAF7FF] font-display text-sm font-extrabold text-[#159BD7]">
                    {idx + 1}
                  </div>
                  <h4 className="mt-4 font-display text-base font-bold text-[#16324F]">{s.title}</h4>
                  <p className="mt-2 text-xs leading-relaxed text-[#64748B]">{s.desc}</p>
                </div>
              ))}
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-[#E5EAF0] pt-6">
              <div className="flex items-center gap-2 text-sm font-medium text-[#16324F]">
                <CheckCircle2 className="h-4 w-4 text-[#159BD7]" />
                <span>Supported by dedicated dashboard analytics and operational support.</span>
              </div>
              <div className="flex flex-wrap gap-3">
                {activeJourney.previewTo && (
                  <Button to={activeJourney.previewTo} variant="outline" size="sm">
                    Preview Dashboard
                  </Button>
                )}
                <Button to={activeJourney.ctaTo} variant="cta" size="sm">
                  {activeJourney.ctaLabel} <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
