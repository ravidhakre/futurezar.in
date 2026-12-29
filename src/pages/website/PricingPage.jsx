import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  FileSearch,
  FlaskConical,
  Layers,
  Lock,
  ShieldCheck,
  Sliders,
  Sparkles,
} from 'lucide-react';
import Button from '../../components/common/Button';
import SectionHeader from '../../components/common/SectionHeader';
import { useAuth } from '../../context/AuthContext';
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
    pricingModel: 'Custom Inquiry • Demo Access via Client Portal',
    intendedUse:
      'Designed for AI labs, robotics teams, and product evaluators who want to inspect real-world framing, camera stability, audio clarity, and schema alignment before commissioning collection.',
    typicalEngagement:
      'Register a verified Client account to explore approved sample previews and discuss category availability with our operations team.',
    datasetAvailability:
      'Category-wise sample previews are provisioned subject to review and availability. Full restricted datasets are never exposed on open public links.',
    customizationOptions: [
      'Inspect sample recording angles, lighting & resolution standards',
      'Review metadata structure, language tags & QC review criteria',
      'Submit targeted category & format inquiries directly to FutureZar',
      'Upgrade seamlessly into a Pilot Collection or Enterprise Program',
    ],
    ctaLabel: 'Request Sample Access',
    defaultHours: 'Sample Evaluation (Demo Clips)',
  },
  {
    id: 'pilot',
    badge: 'Most Popular Starting Point',
    name: 'Pilot Collections',
    icon: FlaskConical,
    accent: 'orange',
    featured: true,
    pricingModel: 'Inquiry-Based Scoping & Custom Quotation',
    intendedUse:
      'Built for teams validating a new task taxonomy, camera rig, multi-angle protocol, or edge-case activity before scaling to full production datasets.',
    typicalEngagement:
      'Targeted calibration batches (typically 50 – 250 recording hours) with human-in-the-loop manual QC and rapid SOP iteration.',
    datasetAvailability:
      'Collected freshly against your written SOP or configured on FutureZar’s managed contributor & partner network.',
    customizationOptions: [
      'Task-specific recording duration, resolution & orientation rules',
      'Multi-language Indian & international contributor instructions',
      'Manual human QC with structured revision & approval workflow',
      'Dedicated private delivery scoped strictly to your organization',
    ],
    ctaLabel: 'Scope a Pilot Collection',
    defaultHours: '50 – 250 Hours (Pilot Scope)',
  },
  {
    id: 'enterprise',
    badge: 'Dedicated Managed Scale',
    name: 'Enterprise Programs',
    icon: Building2,
    accent: 'navy',
    pricingModel: 'Custom Enterprise Agreement & Volume Quotation',
    intendedUse:
      'Engineered for embodied AI, computer vision, and foundation-model organizations commissioning large-volume, multi-region, or ongoing real-world human activity datasets.',
    typicalEngagement:
      'High-volume programs (such as 500 – 1,000+ recording hours) across diverse households, facilities, and geographies with milestone deliveries.',
    datasetAvailability:
      'Dedicated contributor cohorts, regional workforce partners, and custom annotation or recording hardware workflows configured per contract.',
    customizationOptions: [
      'Custom multi-task hierarchies, environments & recording hardware',
      'Dedicated QC reviewers, SLA tracking & governance audit trails',
      'Strict tenant isolation between Client Projects & FutureZar datasets',
      'Private encrypted storage with time-limited authorized delivery',
    ],
    ctaLabel: 'Start Enterprise Inquiry',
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
    desc: 'Datasets reside in private object storage with zero public links. Full dataset access is strictly scoped after formal quotation and approval.',
  },
  {
    icon: Sliders,
    title: 'Transparent Inquiry-Based Pricing',
    desc: 'Pricing depends on task complexity, recording duration, environment diversity, hardware requirements, and annotation depth — quoted transparently before work begins.',
  },
];

export default function PricingPage() {
  useDocumentTitle('Pricing & Data Programs — FutureZar');
  const { isAuthenticated, role } = useAuth();
  const [selectedCategory, setSelectedCategory] = useState(PRICING_DATASET_CATEGORIES[0]);
  const [selectedHours, setSelectedHours] = useState('500 – 1,000 Hours');

  const isApprovedClient = isAuthenticated && ['corporate', 'admin', 'super_admin'].includes(role || '');

  const buildTierDestination = useMemo(() => {
    return (tier) => {
      if (isApprovedClient) {
        return '/corporate/dashboard';
      }
      const params = new URLSearchParams({
        role: 'corporate',
        tier: tier.id,
        category: selectedCategory,
        hours: selectedHours || tier.defaultHours,
      });
      return `/register?${params.toString()}`;
    };
  }, [isApprovedClient, selectedCategory, selectedHours]);

  return (
    <div>
      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-[#E5EAF0] bg-gradient-to-br from-[#EAF7FF] via-white to-[#FFF7F0] py-16 sm:py-20">
        <div className="container-fz">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7] shadow-xs">
              <Sparkles className="h-3.5 w-3.5 text-[#FF8A35]" /> AI Training Data Programs &amp; Pricing
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Flexible Real-World Data Programs Built for Every AI Stage.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#64748B] sm:text-lg">
              From initial sample evaluation to calibrated pilot collections and 500–1,000+ hour enterprise programs, every FutureZar engagement is transparently scoped around your exact dataset specifications.
            </p>
            <div className="mt-6 inline-flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-[#16324F]">
              <span className="rounded-full border border-[#E5EAF0] bg-white px-3 py-1">
                Inquiry-Based Custom Quotations
              </span>
              <span className="rounded-full border border-[#E5EAF0] bg-white px-3 py-1">
                Verified Client Onboarding
              </span>
              <span className="rounded-full border border-[#E5EAF0] bg-white px-3 py-1">
                Private Restricted Dataset Delivery
              </span>
            </div>
          </div>

          {/* Interactive Scope Pre-Selector */}
          <div className="mx-auto mt-10 max-w-4xl rounded-3xl border border-[#159BD7]/20 bg-white/95 p-5 shadow-card backdrop-blur-md sm:p-6">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[#159BD7]" />
                <h2 className="font-display text-sm font-bold text-[#16324F] sm:text-base">
                  Configure Your Dataset Scope Before Enquiring
                </h2>
              </div>
              <span className="text-[11px] font-medium text-[#64748B]">
                Pre-fills your Client inquiry automatically
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="pricing-dataset-category"
                  className="mb-1.5 block text-xs font-semibold text-[#16324F]"
                >
                  Target Dataset Category
                </label>
                <select
                  id="pricing-dataset-category"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm font-medium text-[#16324F] focus:border-[#159BD7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                >
                  {PRICING_DATASET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="pricing-dataset-hours"
                  className="mb-1.5 block text-xs font-semibold text-[#16324F]"
                >
                  Approximate Recording Hours
                </label>
                <select
                  id="pricing-dataset-hours"
                  value={selectedHours}
                  onChange={(e) => setSelectedHours(e.target.value)}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm font-medium text-[#16324F] focus:border-[#159BD7] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                >
                  {PRICING_HOUR_BANDS.map((band) => (
                    <option key={band} value={band}>
                      {band}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3 Core Pricing Categories */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Engagement Models"
            title="Choose the Right Dataset Program"
            description="All engagements use transparent, specification-based quotations. Register as a verified Client to submit your inquiry and review approved sample details."
          />

          <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
            {PRICING_TIERS.map((tier) => {
              const Icon = tier.icon;
              const isFeatured = Boolean(tier.featured);
              return (
                <article
                  key={tier.id}
                  className={`relative flex flex-col justify-between rounded-3xl border p-6 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:shadow-card-hover sm:p-7 ${
                    isFeatured
                      ? 'border-[#FF8A35]/50 bg-gradient-to-b from-[#FFF9F4] to-white ring-1 ring-[#FF8A35]/20'
                      : 'border-[#E5EAF0] bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className={`flex h-11 w-11 items-center justify-center rounded-2xl ${
                          tier.accent === 'orange'
                            ? 'bg-[#FF8A35]/15 text-[#E67420]'
                            : tier.accent === 'navy'
                              ? 'bg-[#16324F]/10 text-[#16324F]'
                              : 'bg-[#EAF7FF] text-[#159BD7]'
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <span
                        className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                          isFeatured
                            ? 'bg-[#FF8A35]/15 text-[#D96814]'
                            : 'bg-[#F1F5F9] text-[#475569]'
                        }`}
                      >
                        {tier.badge}
                      </span>
                    </div>

                    <h2 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
                      {tier.name}
                    </h2>
                    <p className="mt-1.5 text-xs font-bold uppercase tracking-wide text-[#159BD7]">
                      {tier.pricingModel}
                    </p>

                    <div className="mt-5 space-y-3.5 text-xs leading-relaxed text-[#475569]">
                      <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                        <div className="font-bold text-[#16324F]">Intended Use</div>
                        <p className="mt-1">{tier.intendedUse}</p>
                      </div>

                      <div>
                        <div className="font-bold text-[#16324F]">Typical Engagement</div>
                        <p className="mt-0.5">{tier.typicalEngagement}</p>
                      </div>

                      <div>
                        <div className="font-bold text-[#16324F]">Dataset Availability</div>
                        <p className="mt-0.5">{tier.datasetAvailability}</p>
                      </div>
                    </div>

                    <div className="mt-5 border-t border-[#E5EAF0] pt-4">
                      <div className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                        Customization &amp; Governance
                      </div>
                      <ul className="mt-3 space-y-2.5 text-xs text-[#16324F]">
                        {tier.customizationOptions.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="mt-7 pt-2">
                    <Button
                      to={buildTierDestination(tier)}
                      variant={isFeatured ? 'cta' : tier.accent === 'navy' ? 'navy' : 'primary'}
                      size="lg"
                      className="w-full"
                    >
                      {isApprovedClient ? 'Open Client Portal' : tier.ctaLabel}{' '}
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                    {!isApprovedClient && (
                      <p className="mt-2.5 text-center text-[11px] text-[#64748B]">
                        Already have a Client account?{' '}
                        <Link to="/login" className="font-semibold text-[#159BD7] hover:underline">
                          Sign in
                        </Link>
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* How Client Access & Quotations Work */}
      <section className="section-padding border-t border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Secure Onboarding Flow"
            title="How Client Evaluation & Procurement Works"
            description="Registration unlocks guided Client onboarding and inquiry submission — restricted datasets remain protected until commercial approval and allocation."
          />

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                step: '01',
                title: 'Register & Verify Email',
                desc: 'Create your Client account with business contact details and verify your email address.',
              },
              {
                step: '02',
                title: 'Explore Approved Samples',
                desc: 'Access the Client workspace to review permitted sample categories and submit your dataset inquiry.',
              },
              {
                step: '03',
                title: 'Consultation & Quotation',
                desc: 'Align on hours (e.g., 500–1,000 hrs), resolution, annotations, and receive a formal custom quotation.',
              },
              {
                step: '04',
                title: 'Verified Delivery',
                desc: 'Approved datasets are delivered strictly to authorized accounts via private, time-limited access.',
              },
            ].map((item) => (
              <div
                key={item.step}
                className="rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-xs"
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

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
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

          <div className="mt-10 flex flex-col items-center justify-between gap-4 rounded-3xl bg-[#16324F] p-6 text-white sm:flex-row sm:p-8">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                <Layers className="h-3.5 w-3.5" /> Need a Custom Dataset Proposal?
              </div>
              <h2 className="mt-2 font-display text-xl font-bold sm:text-2xl">
                Speak directly with FutureZar’s Enterprise Data Team.
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
                Reach us anytime at{' '}
                <a
                  href={`mailto:${PUBLIC_CONTACT_EMAIL}`}
                  className="font-semibold text-[#38BDF8] underline hover:text-white"
                >
                  {PUBLIC_CONTACT_EMAIL}
                </a>{' '}
                or start your Client registration with your selected scope above.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button to={buildTierDestination(PRICING_TIERS[2])} variant="cta" size="lg">
                Start Client Inquiry <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/contact" variant="outline" size="lg" className="border-white/25 bg-white/5 text-white hover:bg-white/15">
                Contact Us
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
