import React from 'react';
import { ArrowRight, BarChart3, CheckCircle2, ClipboardCheck, FileSpreadsheet, ShieldCheck, Users } from 'lucide-react';
import Button from '../../components/common/Button';
import SectionHeader from '../../components/common/SectionHeader';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const CAPABILITIES = [
  { icon: Users, title: 'Multi-Worker Roster Control', desc: 'Add, categorize, and deploy workers across locations and industries from one vendor account.' },
  { icon: ClipboardCheck, title: 'Structured Attendance Logs', desc: 'Track daily check-ins, shift compliance, and supervisor approvals with audit-ready transparency.' },
  { icon: BarChart3, title: 'Performance & QA Visibility', desc: 'Review batch accuracy scores and task completion rates across every assigned project.' },
  { icon: FileSpreadsheet, title: 'Project Payment Statements', desc: 'Access clear, milestone-linked payout statements organized per project and billing period.' },
];

export default function BecomeVendorPage() {
  useDocumentTitle('Become a Vendor Partner');

  return (
    <div>
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#E67420]">
              <Users className="h-3.5 w-3.5" /> Vendor Partnership Program
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Grow Your Workforce Network with FutureZar.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Partner with FutureZar as an approved regional workforce vendor. Mobilize field associates for logistics, retail, manufacturing, hospitality, and enterprise AI training programs backed by our structured vendor management portal.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button to="/register?role=vendor" variant="cta" size="lg">
                Register as Vendor <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/vendor/dashboard" variant="navy" size="lg">
                Preview Vendor Dashboard
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="section-padding bg-white">
        <div className="container-fz">
          <SectionHeader
            eyebrow="Portal Capabilities"
            title="Purpose-Built Tools for Workforce Partners"
            description="Operate with clarity across staffing allocation, daily reporting, quality performance, and settlements."
          />

          <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {CAPABILITIES.map((c) => {
              const Icon = c.icon;
              return (
                <div key={c.title} className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-6">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-[#159BD7] shadow-sm">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-bold text-[#16324F]">{c.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{c.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section className="section-padding border-t border-[#E5EAF0] bg-[#F5F8FA]">
        <div className="container-fz grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="lg:col-span-6 rounded-3xl border border-[#E5EAF0] bg-white p-8 shadow-card">
            <h2 className="font-display text-2xl font-bold text-[#16324F]">Who Should Apply</h2>
            <p className="mt-2 text-sm text-[#64748B]">
              We collaborate with dependable operational agencies and regional staffing partners across India:
            </p>
            <ul className="mt-5 space-y-3 text-sm text-[#16324F]">
              {[
                'Registered staffing & field operations agencies (Proprietorship, LLP, or Pvt. Ltd.).',
                'Regional teams capable of managing 10 to 250+ vetted associates.',
                'Partners experienced in logistics, retail merchandising, manufacturing, or hospitality.',
                'Organizations committed to documented SOP compliance and shift attendance accuracy.',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-6 rounded-3xl border border-[#E5EAF0] bg-[#16324F] p-8 text-white shadow-card">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              <ShieldCheck className="h-4 w-4" /> Onboarding Roadmap
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold">Four Steps to Partner Activation</h2>
            <ol className="mt-6 space-y-4 text-sm">
              {[
                'Submit your agency profile, city presence, and team capacity on our Vendor Registration page.',
                'Complete compliance review and operations briefing with FutureZar’s partner onboarding team.',
                'Receive access to matched regional project scopes and add your team roster to the Vendor Portal.',
                'Execute shifts under documented SOPs and track verified statements per project milestone.',
              ].map((step, i) => (
                <li key={step} className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF8A35] text-xs font-bold text-white">
                    {i + 1}
                  </span>
                  <span className="text-slate-200">{step}</span>
                </li>
              ))}
            </ol>
            <div className="mt-7">
              <Button to="/register?role=vendor" variant="cta">
                Start Vendor Registration <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
