import React from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle } from 'lucide-react';
import SectionHeader from '../../components/common/SectionHeader';
import FaqAccordion from '../../components/website/FaqAccordion';
import Button from '../../components/common/Button';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const PLATFORM_FAQS = [
  {
    question: 'How does FutureZar distinguish between Training and Paid Project Work?',
    answer: 'All eligible candidates first complete a structured onboarding and SOP training phase (typically 7–10 days, minimum 50 hours, configurable up to 100 hours depending on the project). Training qualifies candidates for project evaluation and does not guarantee employment or fixed income. Paid project earnings accrue only on verified, QA-approved work hours after training approval and project assignment.',
  },
  {
    question: 'Does FutureZar guarantee fixed monthly salary or permanent employment?',
    answer: 'No. FutureZar connects independent contributors and workforce partners to real-world AI training projects on a project basis. Project availability, duration, and hourly rates depend on active client engagements and verified quality compliance.',
  },
  {
    question: 'What smartphones are supported for recording activities?',
    answer: 'Modern Android smartphones (Samsung, Google Pixel, OnePlus, Xiaomi, Redmi, POCO, OPPO, Vivo, Realme, Motorola, Nothing, and compatible models) as well as Apple iPhones (iPhone 6 through current officially released models) are supported via our searchable device catalog during registration.',
  },
  {
    question: 'How are KYC identity documents and Bank/UPI details protected?',
    answer: 'KYC documents are uploaded exclusively to private, non-public storage slots with strict file validation and fail-closed security gates. Bank account and UPI details are isolated in server-only vaults with AES-256-GCM KMS envelope encryption architecture and masked in all ordinary UI responses.',
  },
  {
    question: 'How do daily provisional payments and weekly final reconciliations work?',
    answer: 'Where a project offers next-day daily provisional advances, those disbursements are recorded as advances against your final approved earnings. When the authoritative weekly final report is approved, your net payable is calculated as Final Approved Earnings minus Actual Daily Payments Already Disbursed — ensuring zero double-counting and transparent reconciliation.',
  },
  {
    question: 'What is the minimum withdrawal amount?',
    answer: 'Once your KYC and Bank/UPI verification are approved and you have verified available wallet balance, you can submit withdrawal requests starting from ₹1,000.',
  },
];

export default function FaqPage() {
  useDocumentTitle('Frequently Asked Questions');

  return (
    <div className="bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        <div className="mb-10 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF7FF] px-3.5 py-1 text-xs font-bold text-[#159BD7]">
            <HelpCircle className="h-3.5 w-3.5" /> Help Center &amp; Transparency
          </span>
          <SectionHeader
            align="center"
            title="Frequently Asked Questions"
            description="Clear answers about candidate onboarding, SOP training, project assignments, data privacy, and transparent reconciliation."
          />
        </div>

        <FaqAccordion items={PLATFORM_FAQS} />

        <div className="mt-12 rounded-3xl border border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center sm:p-8">
          <h2 className="font-display text-xl font-bold text-[#16324F]">Still have questions?</h2>
          <p className="mt-2 text-sm text-[#64748B]">
            Reach out to our onboarding or corporate solutions team for project-specific guidance.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link to="/contact">
              <Button variant="cta">Contact FutureZar</Button>
            </Link>
            <Link to="/training-and-projects">
              <Button variant="outline">Training &amp; Projects Guide</Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
