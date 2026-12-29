import React from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  FileSearch,
  FlaskConical,
  Layers,
  Lock,
  ShieldCheck,
  Sliders,
  Sparkles,
  Users,
} from 'lucide-react';
import Button from '../../components/common/Button';
import SectionHeader from '../../components/common/SectionHeader';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { PUBLIC_CONTACT_EMAIL } from '../../config/publicSiteConfig';

export const PRICING_DATASET_CATEGORIES = [
  'Vegetable Cutting & Kitchen Prep',
  'Food Preparation & Cooking',
  'Household Activities',
  'Pet Activities',
  'Manufacturing & Assembly',
  'Logistics & Warehouse Operations',
  'Retail & Merchandising',
  'Custom Real-World AI Category',
];

export const PRICING_HOUR_BANDS = [
  'Sample Evaluation (Demo Clips)',
  '50 – 250 Hours (Pilot Scope)',
  '250 – 500 Hours',
  '500 – 1,000 Hours',
  '1,000+ Hours (Enterprise Scale)',
];

export const PRICING_TIERS = [
  {
    id: 'sample',
    badge: 'Evaluate Quality First',
    name: 'Sample Data',
    icon: FileSearch,
    accent: 'sky',
    tagline: 'Validate framing, lighting, audio clarity & metadata schema before scaling.',
    pricingModel: 'Custom Inquiry • Curated Sample Walkthrough',
    volumeLabel: 'Demo Clips & Sample Batches',
    intendedUse:
      'Ideal for AI labs, robotics teams, and product evaluators inspecting real-world camera standards and QC quality prior to commissioning collection.',
    typicalEngagement:
      'Submit your requirement and our sales team will coordinate category-wise sample reviews tailored to your use case.',
    customizationOptions: [
      'Inspect real-world camera angles, lighting & resolution standards',
      'Review metadata structure, language tags & QC acceptance criteria',
      'Direct sales consultation on category availability & formats',
      'Seamless upgrade path into Pilot Collections or Enterprise scale',
    ],
    ctaLabel: 'Enquire Now',
    defaultHours: 'Sample Evaluation (Demo Clips)',
  },
  {
    id: 'pilot',
    badge: 'Most Popular',
    name: 'Pilot Collections',
    icon: FlaskConical,
    accent: 'orange',
    featured: true,
    tagline: 'Calibrate custom SOPs, multi-angle rigs & edge-case tasks with rapid human QC.',
    pricingModel: 'Inquiry-Based Scoping & Custom Quotation',
    volumeLabel: '50 – 250 Recording Hours',
    intendedUse:
      'Built for teams validating a new task taxonomy, camera rig, multi-angle protocol, or edge-case activity before scaling to full production datasets.',
    typicalEngagement:
      'Targeted calibration batches collected freshly on FutureZar’s managed contributor & partner network with manual human QC.',
    customizationOptions: [
      'Task-specific recording duration, resolution & orientation rules',
      'Multi-language Indian & international contributor instructions',
      'Manual human QC with structured revision & approval workflow',
      'Dedicated private delivery scoped strictly to your organization',
    ],
    ctaLabel: 'Enquire Now',
    defaultHours: '50 – 250 Hours (Pilot Scope)',
  },
  {
    id: 'enterprise',
    badge: 'Dedicated Scale',
    name: 'Enterprise Programs',
    icon: Building2,
    accent: 'navy',
    tagline: 'High-volume, multi-region real-world human activity datasets with dedicated SLAs.',
    pricingModel: 'Custom Enterprise Agreement & Volume Quote',
    volumeLabel: '500 – 1,000+ Recording Hours',
    intendedUse:
      'Engineered for embodied AI, computer vision, and foundation-model organizations commissioning large-volume or ongoing real-world data operations.',
    typicalEngagement:
      'Dedicated contributor cohorts, regional workforce partners, and custom annotation or recording hardware workflows configured per contract.',
    customizationOptions: [
      'Custom multi-task hierarchies, environments & recording hardware',
      'Dedicated QC reviewers, SLA tracking & governance audit trails',
      'Strict tenant isolation between Client Projects & FutureZar datasets',
      'Private encrypted storage with time-limited authorized delivery',
    ],
    ctaLabel: 'Enquire Now',
    defaultHours: '500 – 1,000 Hours',
  },
];

const DELIVERY_GUARANTEES = [
  {
    icon: ShieldCheck,
    title: 'Manual Human QC Gate',
    desc: 'Every approved recording passes structured human quality inspection for framing, lighting, duration, and SOP adherence.',
  },
  {
    icon: Lock,
    title: 'Private Storage & Access Control',
    desc: 'Datasets reside in private object storage with zero public links. Access is strictly scoped after formal quotation and approval.',
  },
  {
    icon: Sliders,
    title: 'Transparent Custom Quotations',
    desc: 'Pricing reflects exact task complexity, recording duration, environment diversity, hardware requirements, and annotation depth.',
  },
];

function buildEnquiryUrl(tier) {
  const params = new URLSearchParams({
    tier: tier.id,
    program: tier.name,
    hours: tier.defaultHours,
  });
  return `/contact?${params.toString()}#enquiry-form`;
}

export default function PricingPage() {
  useDocumentTitle('Pricing & Data Programs — FutureZar');

  return (
    <div className="bg-[#F8FAFC]">
      {/* Modern Deep-Navy Hero (Compact bottom overlap eliminates whitespace gap) */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0B1E33] via-[#16324F] to-[#113B5E] pb-24 pt-14 text-white sm:pb-28 sm:pt-18">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 top-0 h-72 w-72 rounded-full bg-[#159BD7]/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 bottom-0 h-72 w-72 rounded-full bg-[#FF8A35]/15 blur-3xl"
        />

        <div className="container-fz relative">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#EAF7FF] backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5 text-[#FF8A35]" /> AI Training Data Programs &amp; Pricing
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
              Real-World AI Data Programs Built for Every Stage.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-200 sm:text-lg">
              From curated sample evaluations to calibrated pilot batches and 500–1,000+ hour enterprise collections — every FutureZar engagement is custom-scoped by our sales &amp; data operations team.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 text-xs font-semibold text-slate-100">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 backdrop-blur-sm">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#38BDF8]" /> Inquiry-Based Custom Quotations
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 backdrop-blur-sm">
                <ShieldCheck className="h-3.5 w-3.5 text-[#FF8A35]" /> Human-in-the-Loop Manual QC
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 backdrop-blur-sm">
                <Lock className="h-3.5 w-3.5 text-emerald-300" /> Private Restricted Delivery
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* 3 Elevated Pricing Program Cards (Seamlessly overlaps hero edge) */}
      <section className="relative z-10 -mt-14 pb-16 sm:pb-20">
        <div className="container-fz">
          <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
            {PRICING_TIERS.map((tier) => {
              const Icon = tier.icon;
              const isFeatured = Boolean(tier.featured);
              const isNavy = tier.accent === 'navy';

              return (
                <article
                  key={tier.id}
                  className={`relative flex flex-col justify-between overflow-hidden rounded-3xl border bg-white transition-all duration-200 hover:-translate-y-1 ${
                    isFeatured
                      ? 'border-[#FF8A35]/60 shadow-[0_20px_50px_-15px_rgba(255,138,53,0.28)] ring-2 ring-[#FF8A35]/20 lg:-translate-y-2'
                      : 'border-[#DCE5EE] shadow-[0_14px_36px_-18px_rgba(22,50,79,0.22)] hover:shadow-[0_20px_44px_-16px_rgba(22,50,79,0.28)]'
                  }`}
                >
                  {/* Top Accent Strip */}
                  <div
                    className={`h-1.5 w-full ${
                      isFeatured
                        ? 'bg-gradient-to-r from-[#FF8A35] via-[#FF6B1A] to-[#FFA75E]'
                        : isNavy
                          ? 'bg-gradient-to-r from-[#0F243A] via-[#16324F] to-[#159BD7]'
                          : 'bg-gradient-to-r from-[#159BD7] to-[#38BDF8]'
                    }`}
                  />

                  <div className="flex flex-1 flex-col justify-between p-6 sm:p-7">
                    <div>
                      {/* Card Header */}
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`flex h-12 w-12 items-center justify-center rounded-2xl shadow-xs ${
                            isFeatured
                              ? 'bg-gradient-to-br from-[#FF8A35] to-[#E67420] text-white'
                              : isNavy
                                ? 'bg-[#16324F] text-white'
                                : 'bg-[#EAF7FF] text-[#159BD7]'
                          }`}
                        >
                          <Icon className="h-6 w-6" />
                        </div>
                        <span
                          className={`rounded-full px-3 py-1 text-[11px] font-bold tracking-wide ${
                            isFeatured
                              ? 'bg-[#FF8A35] text-white shadow-xs'
                              : isNavy
                                ? 'bg-[#16324F]/10 text-[#16324F]'
                                : 'bg-[#EAF7FF] text-[#0E76A8]'
                          }`}
                        >
                          {tier.badge}
                        </span>
                      </div>

                      <h2 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
                        {tier.name}
                      </h2>
                      <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
                        {tier.tagline}
                      </p>

                      {/* Scope & Model Pill Box */}
                      <div
                        className={`mt-5 rounded-2xl border p-4 ${
                          isFeatured
                            ? 'border-[#FF8A35]/25 bg-[#FFF9F4]'
                            : isNavy
                              ? 'border-[#16324F]/15 bg-[#F4F7FA]'
                              : 'border-[#159BD7]/20 bg-[#F5FBFF]'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#159BD7]">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          <span>{tier.volumeLabel}</span>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-[#16324F]">
                          {tier.pricingModel}
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                          {tier.intendedUse}
                        </p>
                      </div>

                      {/* Highlights */}
                      <div className="mt-5 border-t border-[#E5EAF0] pt-5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                          What’s Included
                        </div>
                        <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#16324F]">
                          {tier.customizationOptions.map((item) => (
                            <li key={item} className="flex items-start gap-2.5">
                              <CheckCircle2
                                className={`mt-0.5 h-4 w-4 shrink-0 ${
                                  isFeatured ? 'text-[#FF8A35]' : 'text-[#159BD7]'
                                }`}
                              />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Enquire Now CTA */}
                    <div className="mt-7 pt-2">
                      <Button
                        to={buildEnquiryUrl(tier)}
                        variant={isFeatured ? 'cta' : isNavy ? 'navy' : 'primary'}
                        size="lg"
                        className="w-full"
                      >
                        {tier.ctaLabel} <ArrowRight className="h-4 w-4" />
                      </Button>
                      <p className="mt-2.5 text-center text-[11px] text-[#64748B]">
                        Verify email via OTP &amp; our sales team will contact you shortly
                      </p>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* How Enquiry & Delivery Works */}
      <section className="border-t border-[#E5EAF0] bg-white py-14 sm:py-18">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Fast Sales & Scoping Process"
            title="From Requirement Enquiry to Verified Dataset Delivery"
            description="No complicated self-checkout guesswork — connect directly with our enterprise sales specialists for custom scoping, sample reviews, and transparent quotations."
          />

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                step: '01',
                title: 'Choose Plan & Enquire',
                desc: 'Select Sample Data, Pilot Collections, or Enterprise Programs and share your target category and hours.',
              },
              {
                step: '02',
                title: 'Quick Email OTP Verification',
                desc: 'Verify your business email with an instant 6-digit OTP so your requirement is priority-routed to sales.',
              },
              {
                step: '03',
                title: 'Sales Consultation & Quote',
                desc: 'Our sales team contacts you to align on SOPs, duration, resolution, and share a formal custom quotation.',
              },
              {
                step: '04',
                title: 'QC & Private Delivery',
                desc: 'Human-verified recordings are delivered securely through private, time-limited authorized access.',
              },
            ].map((item) => (
              <div
                key={item.step}
                className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-5 transition hover:border-[#159BD7]/35 hover:bg-white hover:shadow-xs"
              >
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#EAF7FF] font-display text-xs font-extrabold text-[#159BD7]">
                  {item.step}
                </span>
                <h3 className="mt-3 font-display text-base font-bold text-[#16324F]">
                  {item.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{item.desc}</p>
              </div>
            ))}
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
            {DELIVERY_GUARANTEES.map((g) => {
              const Icon = g.icon;
              return (
                <div
                  key={g.title}
                  className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-xs"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 font-display text-base font-bold text-[#16324F]">{g.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{g.desc}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-10 flex flex-col items-center justify-between gap-5 rounded-3xl bg-gradient-to-r from-[#0F243A] via-[#16324F] to-[#133A5C] p-6 text-white shadow-card sm:flex-row sm:p-8">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                <Layers className="h-3.5 w-3.5" /> Need a Custom Dataset Proposal?
              </div>
              <h2 className="mt-2 font-display text-xl font-bold sm:text-2xl">
                Speak Directly with FutureZar’s Sales &amp; Data Team.
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
                Share your requirements using our OTP-verified enquiry form or email us at{' '}
                <a
                  href={`mailto:${PUBLIC_CONTACT_EMAIL}`}
                  className="font-semibold text-[#38BDF8] underline hover:text-white"
                >
                  {PUBLIC_CONTACT_EMAIL}
                </a>
                .
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-3">
              <Button to={buildEnquiryUrl(PRICING_TIERS[2])} variant="cta" size="lg">
                <Users className="h-4 w-4" /> Enquire Now <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
