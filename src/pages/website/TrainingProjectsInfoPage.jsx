import React from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Briefcase, CheckCircle2, Info, ShieldCheck } from 'lucide-react';
import SectionHeader from '../../components/common/SectionHeader';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function TrainingProjectsInfoPage() {
  useDocumentTitle('Training & Project Work Guide');

  return (
    <div className="bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <SectionHeader
          eyebrow="Candidate Journey"
          title="Structured Training & Real-World AI Projects"
          description="Understand the clear distinction between mandatory SOP training and verified, project-based AI data collection work."
        />

        <div className="mt-8 rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/55 p-5 text-sm text-[#16324F]">
          <div className="flex items-start gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#159BD7]" />
            <div>
              <strong>Transparency Notice:</strong> FutureZar provides project-based participation opportunities.
              Completing registration or training prepares candidates for quality evaluation and project allocation,
              but does <strong>not</strong> constitute guaranteed employment or guaranteed fixed income.
            </div>
          </div>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7]">
              <BookOpen className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
              Stage 1: Structured SOP Training
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
              Before recording real-world project data, approved candidates complete structured training tailored to
              their assigned industry track.
            </p>
            <ul className="mt-4 space-y-2.5 text-sm text-[#16324F]">
              {[
                'Configurable duration: 7–10 days by default depending on project complexity.',
                'Minimum 50 hours of verified SOP practice, configurable up to 100 hours.',
                'Camera framing, lighting, consent hygiene, and zero-PII redaction guidelines.',
                'Trainer review, assessment score verification, and optional re-training support.',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FF8A35]/15 text-[#FF8A35]">
              <Briefcase className="h-6 w-6" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
              Stage 2: Assigned AI Training Projects
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
              Candidates who pass KYC, dynamic Agreement acceptance, and Training evaluation unlock assigned project workflows.
            </p>
            <ul className="mt-4 space-y-2.5 text-sm text-[#16324F]">
              {[
                'Access to project-specific instructions, SOP tutorials, and device-bound Capture App.',
                'Transparent project hourly rate snapshots locked before work begins.',
                'Daily provisional reporting separate from authoritative weekly final approvals.',
                'Verified wallet ledger with withdrawal requests starting at ₹1,000.',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link to="/register">
            <Button variant="cta" size="lg">Register as a Candidate</Button>
          </Link>
          <Link to="/data-protection">
            <Button variant="outline" size="lg">Data Protection &amp; Agreements</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
