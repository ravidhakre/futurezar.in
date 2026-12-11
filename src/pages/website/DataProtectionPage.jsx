import React from 'react';
import { Link } from 'react-router-dom';
import { FileSignature, Lock, ShieldCheck } from 'lucide-react';
import SectionHeader from '../../components/common/SectionHeader';
import { Card } from '../../components/common/Card';
import Button from '../../components/common/Button';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function DataProtectionPage() {
  useDocumentTitle('Data Protection, Document Handling & Agreements');

  return (
    <div className="bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <SectionHeader
          eyebrow="Trust & Security"
          title="Data Protection, Document Handling & Candidate Agreements"
          description="How FutureZar safeguards candidate identity documents, banking details, and versioned legal agreements."
        />

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          <Card>
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <h2 className="mt-4 font-display text-lg font-bold text-[#16324F]">Private KYC Document Handling</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
              Identity documents are never stored in public buckets and never receive permanent public URLs.
              Server-authorized upload slots, MIME/magic-byte verification, malware-scan fail-closed gates, and
              audited time-limited admin previews protect every file.
            </p>
          </Card>

          <Card>
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FF8A35]/15 text-[#FF8A35]">
              <Lock className="h-5 w-5" />
            </div>
            <h2 className="mt-4 font-display text-lg font-bold text-[#16324F]">Isolated Bank &amp; Financial Security</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
              Bank account numbers and UPI IDs are stored strictly in server-only private vaults separated from
              ordinary candidate profiles, masked across all standard UI screens, and designed for AES-256-GCM
              Google Cloud KMS envelope encryption with pre-audited access.
            </p>
          </Card>

          <Card>
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <FileSignature className="h-5 w-5" />
            </div>
            <h2 className="mt-4 font-display text-lg font-bold text-[#16324F]">Versioned Dynamic Agreements</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#64748B]">
              Applicable candidate, confidentiality, data-protection, and project-specific agreements are
              published as immutable versions with SHA-256 content hashes. Candidates verify consent via
              short-lived, single-use Email OTP and retain immutable snapshots of the exact version accepted.
            </p>
          </Card>
        </div>

        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link to="/privacy-policy">
            <Button variant="primary">Read Privacy Policy</Button>
          </Link>
          <Link to="/terms-and-conditions">
            <Button variant="outline">Terms &amp; Conditions</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
