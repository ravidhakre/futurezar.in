import React from 'react';
import { ArrowRight, Award, Compass, Eye, HeartHandshake, Shield, Target } from 'lucide-react';
import Button from '../../components/common/Button';
import SectionHeader from '../../components/common/SectionHeader';
import { images } from '../../assets/images';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const PILLARS = [
  {
    icon: Target,
    title: 'Real-World Authenticity',
    desc: 'We capture natural human workflows across real physical spaces rather than sterile lab approximations, helping AI generalize reliably.',
  },
  {
    icon: Shield,
    title: 'Structured Governance & Privacy',
    desc: 'Every recording protocol and field operation follows strict consent, non-clinical safety boundaries, and verifiable QA sign-off.',
  },
  {
    icon: HeartHandshake,
    title: 'Inclusive Workforce Architecture',
    desc: 'We design clear instructions and transparent dashboards so individual contributors and regional vendor teams succeed side-by-side.',
  },
  {
    icon: Award,
    title: 'Enterprise-Grade Execution',
    desc: 'Standardized SOPs, attendance auditing, and milestone reporting bring industrial discipline to AI data operations.',
  },
];

export default function AboutPage() {
  useDocumentTitle('About Us');

  return (
    <div>
      {/* Page Hero */}
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              About FutureZar
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Connecting Human Activities with the Future of Intelligent Machines.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              FutureZar — managed by <strong className="font-semibold text-[#16324F]">Kickstart Vision to Reality Private Limited</strong> — is building the real-world workforce and operational backbone required to train embodied AI, physical robotics, and industrial intelligence across India and global technology ecosystems.
            </p>
          </div>
        </div>
      </section>

      {/* Story & Image */}
      <section className="section-padding bg-white">
        <div className="container-fz grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <h2 className="font-display text-3xl font-extrabold text-[#16324F]">Why Real-World Human Activity Matters</h2>
            <p className="mt-4 text-base leading-relaxed text-[#64748B]">
              As artificial intelligence moves from chat screens into homes, factories, fulfillment centers, and retail aisles, the hardest bottleneck is no longer raw compute—it is structured, high-integrity physical-world human activity data.
            </p>
            <p className="mt-4 text-base leading-relaxed text-[#64748B]">
              Robots learn to fold garments, sort irregular parcels, inspect assemblies, and navigate hospitality environments by studying thousands of carefully guided human demonstrations. FutureZar bridges this gap by uniting four vital groups—individual candidates, regional workforce vendors, corporate AI teams, and internal quality leaders—on one transparent operational platform.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button to="/solutions" variant="primary">
                Explore Solutions <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/contact" variant="outline">
                Speak with Our Team
              </Button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-3xl border border-[#E5EAF0] shadow-card">
              <img
                src={images.introHumanAi}
                alt="FutureZar operations and robotics data quality specialists"
                className="h-full w-full object-cover aspect-[16/10]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Mission & Vision */}
      <section className="section-padding border-y border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-3xl border border-[#E5EAF0] bg-white p-8 shadow-card">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <Compass className="h-6 w-6" />
            </div>
            <h3 className="mt-5 font-display text-2xl font-bold text-[#16324F]">Our Mission</h3>
            <p className="mt-3 text-base leading-relaxed text-[#64748B]">
              To organize ethical, structured, and accessible real-world AI training opportunities while enabling robotics and AI enterprises to capture high-reliability human activity datasets at scale.
            </p>
          </div>

          <div className="rounded-3xl border border-[#E5EAF0] bg-white p-8 shadow-card">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-50 text-[#FF8A35]">
              <Eye className="h-6 w-6" />
            </div>
            <h3 className="mt-5 font-display text-2xl font-bold text-[#16324F]">Our Vision</h3>
            <p className="mt-3 text-base leading-relaxed text-[#64748B]">
              To become the most trusted global bridge between everyday human capability and intelligent machine learning—grounded in operational discipline, fair participation, and measurable data quality.
            </p>
          </div>
        </div>
      </section>

      {/* Operating Pillars */}
      <section className="section-padding bg-white">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Operating Principles"
            title="How We Build Trust Across Every Role"
            description="Every workflow at FutureZar is engineered to balance enterprise quality expectations with clear, respectful participant experiences."
          />
          <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {PILLARS.map((p) => {
              const Icon = p.icon;
              return (
                <div key={p.title} className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-6">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-[#159BD7] shadow-sm">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-bold text-[#16324F]">{p.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{p.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="border-t border-[#E5EAF0] bg-[#16324F] py-16 text-white">
        <div className="container-fz flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
          <div>
            <h2 className="font-display text-2xl font-extrabold sm:text-3xl">Ready to collaborate with FutureZar?</h2>
            <p className="mt-2 text-sm text-slate-300 sm:text-base">
              Explore our interactive role portals or connect directly with our enterprise and vendor onboarding teams.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button to="/corporate" variant="cta">
              Corporate Solutions
            </Button>
            <Button to="/register" variant="outlineLight">
              Join FutureZar
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
