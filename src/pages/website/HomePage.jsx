import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardList,
  Cpu,
  Globe,
  Layers,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  Workflow,
} from 'lucide-react';
import { motion } from 'framer-motion';
import HeroSlider from '../../components/website/HeroSlider';
import FaqAccordion from '../../components/website/FaqAccordion';
import SectionHeader from '../../components/common/SectionHeader';
import Button from '../../components/common/Button';
import { images } from '../../assets/images';
import {
  FAQS,
  HOW_IT_WORKS_STEPS,
  INDUSTRIES,
  SOLUTIONS,
  WHY_CHOOSE_FEATURES,
} from '../../data/mock/websiteData';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const STEP_ICONS = { ClipboardList, Users, Cpu, ShieldCheck };
const FEATURE_ICONS = { Globe, Layers, Workflow, CheckCircle2, BarChart3, TrendingUp };

const CANDIDATE_BENEFITS = [
  'Flexible project opportunities aligned to your schedule and city.',
  'Household and field-based real-world training activities.',
  'Structured training instructions and clear SOP guidelines.',
  'Dedicated work submission dashboard with live review updates.',
  'Performance tracking and quality feedback on completed tasks.',
  'Transparent project-based earnings on approved deliverables.',
];

const VENDOR_BENEFITS = [
  'Manage multiple workers under one structured partner account.',
  'Access vetted multi-industry AI training project opportunities.',
  'Streamlined team allocation across shifts and facility zones.',
  'Real-time performance monitoring and QA pass-rate visibility.',
  'Structured daily attendance reporting and shift reconciliation.',
  'Clear project-level payment statements and milestone tracking.',
];

export default function HomePage() {
  useDocumentTitle('Training AI for the Real World');
  const homeIndustries = INDUSTRIES.slice(0, 8);

  return (
    <div className="bg-white">
      {/* SECTION 1: HERO SLIDER */}
      <HeroSlider />

      {/* SECTION 2: INTRODUCTION */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.45 }}
              className="lg:col-span-6"
            >
              <span className="inline-flex items-center rounded-full border border-[#159BD7]/20 bg-[#EAF7FF] px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
                About FutureZar
              </span>
              <h2 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
                Where Human Intelligence Meets Artificial Intelligence.
              </h2>
              <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
                Intelligent robots and physical-world AI systems cannot learn from text alone—they require structured, diverse demonstrations of real human actions across real environments.
              </p>
              <p className="mt-4 text-base leading-relaxed text-[#64748B]">
                FutureZar connects individual candidates, regional workforce vendor partners, and enterprise AI organizations into one disciplined execution network. From everyday domestic routines to industrial assembly and logistics workflows, we turn human expertise into verified training datasets.
              </p>

              <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-3">
                {[
                  { label: 'Multi-Role Ecosystem', value: 'Candidates, Vendors & Enterprises' },
                  { label: 'Industry Breadth', value: '9 Physical-World Sectors' },
                  { label: 'Quality Standard', value: 'SOP-Driven QA Workflows' },
                ].map((item) => (
                  <div key={item.label} className="rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#159BD7]">{item.label}</div>
                    <div className="mt-1 text-sm font-bold text-[#16324F]">{item.value}</div>
                  </div>
                ))}
              </div>

              <div className="mt-8 flex flex-wrap gap-3">
                <Button to="/about" variant="primary" size="lg">
                  Discover FutureZar
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button to="/how-it-works" variant="outline" size="lg">
                  See Our Process
                </Button>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.45, delay: 0.1 }}
              className="lg:col-span-6"
            >
              <div className="relative overflow-hidden rounded-3xl border border-[#E5EAF0] bg-[#F5F8FA] p-2.5 shadow-card-hover">
                <div className="overflow-hidden rounded-2xl aspect-[16/11]">
                  <img
                    src={images.introHumanAi}
                    alt="FutureZar operations specialists reviewing real-world AI training data and workflows"
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </div>
                <div className="mt-3 flex flex-col gap-2 rounded-2xl bg-[#16324F] px-5 py-4 text-white sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#159BD7]">Our Mission</div>
                    <div className="mt-0.5 text-sm font-semibold">
                      Connecting Human Activities with the Future of Intelligent Machines.
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-[#FF8A35] px-3 py-1 text-xs font-bold text-white">
                    Real-World AI
                  </span>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* SECTION 3: OUR SOLUTIONS */}
      <section className="section-padding border-y border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Our Solutions"
            title="Structured AI Training Services for Real-World Environments"
            description="Purpose-built data collection and physical workflow training programs designed for robotics developers, computer vision teams, and enterprise AI leaders."
          />

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {SOLUTIONS.map((sol) => (
              <div
                key={sol.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-card transition-all duration-200 hover:-translate-y-1 hover:border-[#159BD7]/40 hover:shadow-card-hover"
              >
                <div className="relative aspect-[16/10] overflow-hidden bg-[#EAF7FF]">
                  <img
                    src={sol.image}
                    alt={sol.title}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    loading="lazy"
                  />
                  <span className="absolute left-3.5 top-3.5 rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-[#16324F] shadow-sm backdrop-blur-sm">
                    {sol.category}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-6">
                  <h3 className="font-display text-lg font-bold text-[#16324F] group-hover:text-[#159BD7] transition-colors">
                    {sol.title}
                  </h3>
                  <p className="mt-2.5 flex-1 text-sm leading-relaxed text-[#64748B]">{sol.shortDesc}</p>
                  <div className="mt-5 flex items-center justify-between border-t border-[#E5EAF0] pt-4">
                    <span className="text-xs font-medium text-[#64748B]">{sol.workModes}</span>
                    <Link
                      to={`/solutions#${sol.id}`}
                      className="inline-flex items-center gap-1 text-sm font-semibold text-[#159BD7] hover:text-[#0F82B8]"
                    >
                      Learn More <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 4: INDUSTRIES WE SERVE */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <SectionHeader
              align="left"
              eyebrow="Industries We Serve"
              title="Real-World Coverage Across Core Physical Sectors"
              description="FutureZar deploys domain-ready contributors and structured SOP guidelines across homes, factories, warehouses, retail floors, and enterprise environments."
            />
            <Button to="/industries" variant="outline" className="shrink-0 self-start sm:self-end">
              Explore All 9 Industries <ArrowRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {homeIndustries.map((ind) => (
              <Link
                key={ind.id}
                to={`/industries#${ind.id}`}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-card transition-all duration-200 hover:-translate-y-1 hover:border-[#159BD7]/40 hover:shadow-card-hover"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-[#F5F8FA]">
                  <img
                    src={ind.image}
                    alt={ind.fullTitle}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    loading="lazy"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#16324F]/75 via-[#16324F]/15 to-transparent" />
                  <h3 className="absolute bottom-3.5 left-4 right-4 font-display text-lg font-bold text-white">
                    {ind.name}
                  </h3>
                </div>
                <div className="flex flex-1 flex-col justify-between p-4">
                  <p className="text-xs leading-relaxed text-[#64748B]">{ind.description}</p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#159BD7]">
                    View Industry Scope <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 5: HOW FUTUREZAR WORKS */}
      <section className="section-padding border-y border-[#E5EAF0] bg-[#EAF7FF]">
        <div className="container-fz">
          <SectionHeader
            eyebrow="How FutureZar Works"
            title="A Disciplined Four-Step AI Workforce Pipeline"
            description="From project definition to multi-tier quality verification, every FutureZar engagement follows transparent operational milestones."
          />

          <div className="relative mt-14 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            {/* Horizontal connecting line on desktop */}
            <div
              className="pointer-events-none hidden lg:block absolute left-[12%] right-[12%] top-12 h-0.5 bg-gradient-to-r from-[#159BD7]/30 via-[#159BD7] to-[#FF8A35]/70"
              aria-hidden="true"
            />

            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = STEP_ICONS[item.iconName] || ClipboardList;
              return (
                <div
                  key={item.step}
                  className="relative flex flex-col rounded-2xl border border-[#159BD7]/20 bg-white p-6 shadow-card"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#159BD7] text-white shadow-sm">
                      <Icon className="h-6 w-6" />
                    </div>
                    <span className="font-display text-2xl font-extrabold text-[#159BD7]/30">{item.step}</span>
                  </div>
                  <h3 className="mt-5 font-display text-lg font-bold text-[#16324F]">{item.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">{item.description}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-10 text-center">
            <Button to="/how-it-works" variant="navy" size="lg">
              Explore Complete Workflow Details <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </section>

      {/* SECTION 6: JOIN AS A CANDIDATE */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/20 bg-[#EAF7FF] px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
                <UserCheck className="h-3.5 w-3.5" /> For Individual Contributors
              </span>
              <h2 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
                Turn Your Everyday Skills into Opportunities.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[#64748B]">
                Participate in approved real-world AI training projects from your home or at partner field locations. Complete structured tasks, follow clear training guides, and track every submission through your candidate dashboard.
              </p>

              <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {CANDIDATE_BENEFITS.map((benefit) => (
                  <li key={benefit} className="flex items-start gap-2.5 text-sm text-[#16324F]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>

              <p className="mt-5 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-4 py-3 text-xs leading-relaxed text-[#64748B]">
                <strong className="text-[#16324F]">Note:</strong> FutureZar offers project-based participation subject to active project availability, eligibility criteria, and quality verification. Registration does not constitute guaranteed employment or fixed income.
              </p>

              <div className="mt-7 flex flex-wrap gap-3">
                <Button to="/register?role=candidate" variant="cta" size="lg">
                  Register as Candidate <ArrowRight className="h-4 w-4" />
                </Button>
                <Button to="/candidate/dashboard" variant="outline" size="lg">
                  Preview Candidate Portal
                </Button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-3xl border border-[#E5EAF0] bg-[#F5F8FA] p-6 sm:p-8 shadow-card">
                <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-4">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#159BD7]">Candidate Experience</div>
                    <h3 className="mt-1 font-display text-xl font-bold text-[#16324F]">Sample Project Tracks</h3>
                  </div>
                  <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#16324F] border border-[#E5EAF0]">
                    Home & Field
                  </span>
                </div>

                <div className="mt-5 space-y-3.5">
                  {[
                    {
                      title: 'Household Activity Capture',
                      mode: 'Work From Home',
                      detail: 'Kitchen organization, folding routines, and natural indoor task sequences.',
                    },
                    {
                      title: 'Logistics & Fulfillment Tasks',
                      mode: 'On-Site Shifts',
                      detail: 'Structured package alignment, scanning, and bin-sorting routines.',
                    },
                    {
                      title: 'Retail & Merchandising Audits',
                      mode: 'Field-Based',
                      detail: 'Shelf replenishment sequences and product placement verification.',
                    },
                  ].map((track) => (
                    <div key={track.title} className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-display text-sm font-bold text-[#16324F]">{track.title}</h4>
                        <span className="rounded-full bg-[#EAF7FF] px-2.5 py-0.5 text-xs font-semibold text-[#159BD7]">
                          {track.mode}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{track.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 7: BECOME A VENDOR PARTNER */}
      <section className="section-padding border-y border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <div className="order-2 lg:order-1 lg:col-span-6">
              <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
                <div className="flex items-center justify-between border-b border-[#E5EAF0] pb-4">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#FF8A35]">Vendor Operations Suite</div>
                    <h3 className="mt-1 font-display text-xl font-bold text-[#16324F]">Built for Workforce Agencies</h3>
                  </div>
                  <Users className="h-6 w-6 text-[#159BD7]" />
                </div>
                <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {[
                    { title: 'Team Roster Control', desc: 'Add, organize, and assign field associates across multiple active projects.' },
                    { title: 'Daily Attendance Logs', desc: 'Submit structured shift presence and track on-site compliance clearly.' },
                    { title: 'Quality Analytics', desc: 'Monitor QA pass rates across teams to maintain enterprise SLA benchmarks.' },
                    { title: 'Project Statements', desc: 'Review milestone-linked earnings and transparent vendor payout statements.' },
                  ].map((box) => (
                    <div key={box.title} className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                      <h4 className="font-display text-sm font-bold text-[#16324F]">{box.title}</h4>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{box.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="order-1 lg:order-2 lg:col-span-6">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#E67420]">
                <Users className="h-3.5 w-3.5" /> Vendor Partnerships
              </span>
              <h2 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
                Grow Your Workforce Network with FutureZar.
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[#64748B]">
                Partner with FutureZar to deploy trained regional teams on high-growth AI data collection and robotics workflow projects across India. Our vendor portal streamlines team allocation, daily reporting, and transparent billing.
              </p>

              <ul className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {VENDOR_BENEFITS.map((benefit) => (
                  <li key={benefit} className="flex items-start gap-2.5 text-sm text-[#16324F]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#FF8A35]" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-8 flex flex-wrap gap-3">
                <Button to="/register?role=vendor" variant="cta" size="lg">
                  Register as Vendor <ArrowRight className="h-4 w-4" />
                </Button>
                <Button to="/become-a-vendor" variant="outline" size="lg">
                  Vendor Program Details
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 8: CORPORATE SOLUTIONS */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <div className="overflow-hidden rounded-3xl border border-[#16324F]/10 bg-[#16324F] p-8 text-white shadow-card-hover sm:p-12 lg:p-14">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#EAF7FF]">
                  <Building2 className="h-3.5 w-3.5 text-[#159BD7]" /> Enterprise & AI Labs
                </span>
                <h2 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  Scale Your Real-World AI Training Operations.
                </h2>
                <p className="mt-4 text-base leading-relaxed text-slate-200">
                  Submit custom AI training and robotics data collection requirements to access FutureZar’s managed workforce infrastructure. We coordinate SOP design, regional workforce mobilization, daily quality assurance, and executive reporting.
                </p>

                <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {[
                    { title: 'Custom SOP Design', desc: 'Tailored capture protocols & edge-case coverage' },
                    { title: 'Managed Field Ops', desc: 'Dedicated supervisors & multi-city execution' },
                    { title: 'Audited QA Delivery', desc: 'Batch inspection reports & compliance logs' },
                  ].map((item) => (
                    <div key={item.title} className="rounded-2xl border border-white/15 bg-white/5 p-4">
                      <div className="font-display text-sm font-bold text-white">{item.title}</div>
                      <div className="mt-1 text-xs text-slate-300">{item.desc}</div>
                    </div>
                  ))}
                </div>

                <div className="mt-8 flex flex-wrap gap-3">
                  <Button to="/corporate" variant="cta" size="lg">
                    Submit Project Requirement <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Button to="/corporate/dashboard" variant="outlineLight" size="lg">
                    Preview Corporate Portal
                  </Button>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="rounded-2xl border border-white/15 bg-white/10 p-6 backdrop-blur-sm">
                  <h3 className="font-display text-lg font-bold text-white">Enterprise Project Engagement</h3>
                  <p className="mt-1 text-xs text-slate-300">Typical deployment milestones managed via your Corporate Dashboard:</p>
                  <ol className="mt-5 space-y-3.5 text-sm">
                    {[
                      'Define target industry, activity taxonomy & recording specs',
                      'Pilot calibration batch with QA review sign-off',
                      'Full-scale allocation across direct & vendor workforce',
                      'Weekly quality dashboards & structured dataset delivery',
                    ].map((step, idx) => (
                      <li key={step} className="flex items-start gap-3">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#159BD7] text-xs font-bold text-white">
                          {idx + 1}
                        </span>
                        <span className="text-slate-100">{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 9: WHY CHOOSE FUTUREZAR */}
      <section className="section-padding border-y border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Why Choose FutureZar"
            title="Built for Reliability, Quality, and Physical-World Scale"
            description="We combine modern workforce operations technology with disciplined field execution to deliver real-world training data enterprises can rely on."
          />

          <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {WHY_CHOOSE_FEATURES.map((feat) => {
              const Icon = FEATURE_ICONS[feat.iconName] || Globe;
              return (
                <div
                  key={feat.title}
                  className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-[#159BD7]/40 hover:shadow-card-hover"
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <Icon className="h-6 w-6" />
                  </div>
                  <h3 className="mt-5 font-display text-lg font-bold text-[#16324F]">{feat.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">{feat.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION 10: FREQUENTLY ASKED QUESTIONS */}
      <section id="faqs" className="section-padding bg-white">
        <div className="container-fz">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <SectionHeader
                align="left"
                eyebrow="FAQs"
                title="Frequently Asked Questions"
                description="Clear answers for individual candidates, workforce vendor partners, and corporate AI teams exploring FutureZar."
              />
              <div className="mt-6 rounded-2xl border border-[#E5EAF0] bg-[#EAF7FF]/60 p-5">
                <p className="text-sm font-bold text-[#16324F]">Need specific project guidance?</p>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
                  Our operations desk responds to candidate, vendor, and enterprise queries promptly.
                </p>
                <Button to="/contact" variant="primary" size="sm" className="mt-4">
                  Contact Support Team <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="lg:col-span-8">
              <FaqAccordion items={FAQS} />
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 11: FINAL CTA */}
      <section className="border-t border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center rounded-full border border-[#159BD7]/25 bg-white px-4 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              Get Started Today
            </span>
            <h2 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
              Be Part of the Future of AI.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Whether you are looking to participate in structured real-world AI projects, expand your vendor workforce operations, or commission enterprise robotics datasets, FutureZar is ready to collaborate.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
              <Button to="/register?role=candidate" variant="cta" size="lg">
                Join as Candidate
              </Button>
              <Button to="/register?role=vendor" variant="primary" size="lg">
                Become a Vendor
              </Button>
              <Button to="/contact" variant="navy" size="lg">
                Contact Our Team
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
