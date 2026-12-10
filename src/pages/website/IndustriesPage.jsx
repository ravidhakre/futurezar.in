import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Globe2 } from 'lucide-react';
import Button from '../../components/common/Button';
import { INDUSTRIES } from '../../data/mock/websiteData';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const GROUPS = [
  { id: 'all', label: 'All 9 Industries' },
  { id: 'industrial', label: 'Industrial & Supply Chain', ids: ['manufacturing', 'logistics', 'automotive'] },
  { id: 'consumer', label: 'Consumer & Daily Life', ids: ['household', 'retail', 'hospitality'] },
  { id: 'specialized', label: 'Agri, Healthcare Support & Enterprise', ids: ['agriculture', 'healthcare-non-clinical', 'corporate'] },
];

export default function IndustriesPage() {
  useDocumentTitle('Industries We Serve');
  const [activeGroup, setActiveGroup] = useState('all');

  const visibleIndustries =
    activeGroup === 'all'
      ? INDUSTRIES
      : INDUSTRIES.filter((ind) => GROUPS.find((g) => g.id === activeGroup)?.ids.includes(ind.id));

  return (
    <div>
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              <Globe2 className="h-3.5 w-3.5" /> Industry Coverage
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Nine Real-World Industries Powered by Structured Human Data.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Every industry presents unique lighting, ergonomics, tools, and operational routines. FutureZar structures project guidelines and workforce selection specifically around each physical domain.
            </p>
          </div>

          <div className="mt-8 flex flex-wrap gap-2">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setActiveGroup(g.id)}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition-all ${
                  activeGroup === g.id
                    ? 'bg-[#16324F] text-white shadow-sm'
                    : 'border border-[#E5EAF0] bg-white text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7]'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="section-padding bg-white">
        <div className="container-fz grid grid-cols-1 gap-7 md:grid-cols-2 lg:grid-cols-3">
          {visibleIndustries.map((ind) => (
            <div
              id={ind.id}
              key={ind.id}
              className="scroll-mt-24 flex flex-col overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-card transition-all hover:border-[#159BD7]/40 hover:shadow-card-hover"
            >
              <div className="relative aspect-[16/10] overflow-hidden bg-[#F5F8FA]">
                <img src={ind.image} alt={ind.fullTitle} className="h-full w-full object-cover" loading="lazy" />
              </div>
              <div className="flex flex-1 flex-col p-6">
                <h2 className="font-display text-xl font-bold text-[#16324F]">{ind.fullTitle}</h2>
                <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">{ind.description}</p>
                <div className="mt-5 border-t border-[#E5EAF0] pt-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#159BD7]">Sample Training Tasks</p>
                  <ul className="mt-2.5 space-y-1.5">
                    {ind.sampleTasks.map((t) => (
                      <li key={t} className="flex items-center gap-2 text-xs font-medium text-[#16324F]">
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#FF8A35]" />
                        <span>{t}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="mt-6 pt-2">
                  <Button to="/corporate" variant="outline" size="sm" className="w-full">
                    Enquire for {ind.name} <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
