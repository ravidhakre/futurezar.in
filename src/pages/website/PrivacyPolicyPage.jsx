import React from 'react';
import { Shield } from 'lucide-react';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const SECTIONS = [
  {
    title: '1. Overview & Scope',
    body: 'FutureZar, managed by Kickstart Vision to Reality Private Limited ("we", "our", "us"), respects the privacy of individual candidates, workforce vendor partners, corporate client contacts, and visitors using https://www.futurezar.ai and its associated workforce portals. This Privacy Policy describes how personal information and project-related activity submissions are handled when FutureZar services are operational.',
  },
  {
    title: '2. Platform Security & Controlled Feature Activation',
    body: 'FutureZar enforces strict authentication, role-based access control, and server-side validation across all workforce portals. Sensitive modules such as KYC verification, Bank/UPI payout vaults, and digital agreement signing activate only after all required cloud security and compliance controls are verified.',
  },
  {
    title: '3. Categories of Information Collected in Production',
    body: 'When live backend services are enabled, FutureZar collects only information reasonably required to operate workforce projects: contact details (name, email, phone), geographic details (state, city, PIN code), education and industry preferences, vendor business registration details, attendance records, and approved project task deliverables.',
  },
  {
    title: '4. Real-World AI Activity Data Governance',
    body: 'Participants in real-world AI and robotics data collection projects receive explicit project-level SOPs and consent notices prior to task commencement. Recording protocols strictly prohibit capturing sensitive personal identifiers, banking screens, unconsented bystanders, or clinical medical records.',
  },
  {
    title: '5. Data Security & Access Controls',
    body: 'FutureZar implements role-based access segregation across Candidate, Vendor, Corporate, and Internal Management portals so stakeholders view only records relevant to their authorized operational scope.',
  },
  {
    title: '6. Contacting Our Privacy Team',
    body: 'Questions or data-related requests may be addressed to privacy@futurezar.ai, through our Contact page, or by mail to Kickstart Vision to Reality Private Limited, ML 01, Sanjay Vihar, Awas Vikas, New Gujjar Building (Near State Bank of India), Meerut Road, Hapur, Uttar Pradesh – 245101, India.',
  },
];

export default function PrivacyPolicyPage() {
  useDocumentTitle('Privacy Policy');

  return (
    <div className="bg-white">
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-14">
        <div className="container-fz max-w-4xl">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-[#159BD7] border border-[#159BD7]/20">
            <Shield className="h-3.5 w-3.5" /> Legal & Governance
          </div>
          <h1 className="mt-4 font-display text-3xl font-extrabold text-[#16324F] sm:text-4xl">Privacy Policy</h1>
          <p className="mt-2 text-sm text-[#64748B]">Last updated: December 2026 • Applicable to www.futurezar.ai • Managed by Kickstart Vision to Reality Private Limited</p>
        </div>
      </section>

      <section className="py-14">
        <div className="container-fz max-w-4xl space-y-6">
          {SECTIONS.map((s) => (
            <div key={s.title} className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card">
              <h2 className="font-display text-lg font-bold text-[#16324F]">{s.title}</h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">{s.body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
