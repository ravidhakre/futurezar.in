import React from 'react';
import { ArrowRight, CheckCircle2, Layers } from 'lucide-react';
import Button from '../../components/common/Button';
import { SOLUTIONS } from '../../data/mock/websiteData';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function SolutionsPage() {
  useDocumentTitle('Our Solutions');

  return (
    <div>
      {/* Header */}
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              <Layers className="h-3.5 w-3.5" /> FutureZar Solutions
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              End-to-End Real-World AI Training & Activity Data Solutions.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              From household domestic manipulation datasets to industrial shop-floor workflows, FutureZar manages participant mobilization, structured SOP execution, and multi-tier quality verification.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button to="/corporate" variant="cta" size="lg">
                Request Custom Scope <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/how-it-works" variant="outline" size="lg">
                How Delivery Works
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Alternating Detailed Solution Blocks */}
      <section className="section-padding bg-white">
        <div className="container-fz space-y-16">
          {SOLUTIONS.map((sol, idx) => {
            const isEven = idx % 2 === 1;
            return (
              <div
                id={sol.id}
                key={sol.id}
                className="scroll-mt-24 grid grid-cols-1 items-center gap-8 rounded-3xl border border-[#E5EAF0] bg-[#F5F8FA]/60 p-6 sm:p-8 lg:grid-cols-12 lg:gap-12"
              >
                <div className={`lg:col-span-5 ${isEven ? 'lg:order-2' : ''}`}>
                  <div className="overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-card">
                    <img
                      src={sol.image}
                      alt={sol.title}
                      className="aspect-[16/11] w-full object-cover"
                      loading="lazy"
                    />
                  </div>
                </div>

                <div className={`lg:col-span-7 ${isEven ? 'lg:order-1' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#EAF7FF] px-3 py-1 text-xs font-semibold text-[#159BD7]">
                      {sol.category}
                    </span>
                    <span className="rounded-full border border-[#E5EAF0] bg-white px-3 py-1 text-xs font-semibold text-[#64748B]">
                      Mode: {sol.workModes}
                    </span>
                  </div>
                  <h2 className="mt-4 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
                    {sol.title}
                  </h2>
                  <p className="mt-3 text-base leading-relaxed text-[#64748B]">{sol.shortDesc}</p>

                  <div className="mt-5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#16324F]">Key Deliverables</p>
                    <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {sol.deliverables.map((d) => (
                        <li key={d} className="flex items-center gap-2 text-sm text-[#16324F]">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#159BD7]" />
                          <span>{d}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-6 flex flex-wrap gap-3">
                    <Button to="/corporate" variant="primary" size="sm">
                      Submit Project Brief <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                    <Button to="/register?role=candidate" variant="outline" size="sm">
                      Apply as Contributor
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
