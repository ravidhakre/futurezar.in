import React from 'react';
import { FileText } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const TERMS = [
  {
    title: '1. Acceptance of Terms',
    body: 'By accessing or using https://www.futurezar.ai and its workforce web portals (operated by Kickstart Vision to Reality Private Limited), you agree to comply with these Terms & Conditions and any project-specific Standard Operating Procedures (SOPs) issued for assigned tasks.',
  },
  {
    title: '2. Project-Based Participation (No Guaranteed Employment)',
    body: 'Registration on FutureZar as an individual candidate or workforce vendor partner creates eligibility to view and apply for open project opportunities. FutureZar does not guarantee continuous project allocation, fixed employment, or guaranteed minimum earnings. All payouts are strictly tied to approved deliverables that pass project quality assurance.',
  },
  {
    title: '3. Quality Assurance & Deliverable Standards',
    body: 'Submitted activity data, workflow logs, and shift reports undergo multi-stage quality review. Submissions that fail documented guidelines, safety standards, or framing criteria may be flagged for rework or declined per project terms.',
  },
  {
    title: '4. Vendor Partner Obligations',
    body: 'Approved vendor partners are responsible for ensuring accurate worker onboarding, truthful attendance reporting, adherence to client site safety rules, and lawful engagement of their deployed personnel.',
  },
  {
    title: '5. Corporate Client Responsibilities',
    body: 'Corporate clients submitting AI training project scopes agree to provide lawful, safe, non-clinical project specifications and honor milestone payment schedules outlined in commercial statements of work.',
  },
  {
    title: '6. Account Verification & Compliance',
    body: 'All candidate, vendor, and corporate portal accounts are subject to email verification, identity and compliance checks, and explicit administrative approval prior to paid project allocation or payout disbursement.',
  },
];

export default function TermsPage() {
  useDocumentTitle('Terms & Conditions');

  return (
    <div className="bg-white">
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-14">
        <div className="container-fz max-w-4xl">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-[#159BD7] border border-[#159BD7]/20">
            <FileText className="h-3.5 w-3.5" /> Terms of Use
          </div>
          <h1 className="mt-4 font-display text-3xl font-extrabold text-[#16324F] sm:text-4xl">Terms & Conditions</h1>
          <p className="mt-2 text-sm text-[#64748B]">Last updated: December 2026 • FutureZar (Managed by Kickstart Vision to Reality Private Limited)</p>
        </div>
      </section>

      <section className="py-14">
        <div className="container-fz max-w-4xl space-y-6">
          {TERMS.map((t) => (
            <div key={t.title} className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card">
              <h2 className="font-display text-lg font-bold text-[#16324F]">{t.title}</h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">{t.body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
