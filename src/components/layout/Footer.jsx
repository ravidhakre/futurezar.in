import React from 'react';
import { Link } from 'react-router-dom';
import { Facebook, Globe, Instagram, Linkedin, Mail, MapPin, Phone, Youtube } from 'lucide-react';
import Logo from '../common/Logo';
import {
  PUBLIC_SITE_CONFIG,
  resolveConfiguredSocialUrl,
} from '../../config/publicSiteConfig';

function XBrandIcon({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

const SOCIAL_ICON_MAP = {
  instagram: Instagram,
  x: XBrandIcon,
  youtube: Youtube,
  facebook: Facebook,
  linkedin: Linkedin,
};

const COMPANY_LINKS = [
  { label: 'About Us', to: '/about' },
  { label: 'Our Solutions', to: '/solutions' },
  { label: 'Industries', to: '/industries' },
  { label: 'How It Works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
];

const OPPORTUNITY_LINKS = [
  { label: 'Candidate Registration', to: '/register?role=candidate' },
  { label: 'Training & Projects Guide', to: '/training-and-projects' },
  { label: 'Vendor Registration', to: '/become-a-vendor' },
  { label: 'Corporate Enquiry', to: '/corporate' },
  { label: 'Careers', to: '/careers' },
];

const RESOURCE_LINKS = [
  { label: 'FAQs', to: '/faqs' },
  { label: 'Data Protection & Security', to: '/data-protection' },
  { label: 'Contact', to: '/contact' },
  { label: 'Privacy Policy', to: '/privacy-policy' },
  { label: 'Terms & Conditions', to: '/terms-and-conditions' },
];

export default function Footer() {
  return (
    <footer className="border-t border-[#E5EAF0] bg-[#16324F] text-slate-200">
      <div className="container-fz py-14 lg:py-16">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-12">
          {/* Brand Column */}
          <div className="lg:col-span-4">
            <Logo variant="light" size="md" />
            <p className="mt-4 text-sm font-semibold text-white">
              FutureZar – Training AI for the Real World.
            </p>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-slate-300">
              Connecting people, workforce partners, and enterprise organizations to collect structured real-world human activity data for intelligent machines and robotics.
            </p>
            <div className="mt-5 space-y-2.5 text-xs text-slate-300">
              <div className="flex items-center gap-2">
                <Phone className="h-4 w-4 shrink-0 text-[#159BD7]" />
                <a
                  href={`tel:${PUBLIC_SITE_CONFIG.contactPhone}`}
                  className="font-semibold text-white transition-colors hover:text-[#159BD7]"
                >
                  {PUBLIC_SITE_CONFIG.contactPhone}
                </a>
                <span className="text-[11px] text-slate-400">(Toll-Free)</span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0 text-[#159BD7]" />
                <a
                  href={`mailto:${PUBLIC_SITE_CONFIG.contactEmail}`}
                  className="transition-colors hover:text-[#159BD7]"
                >
                  {PUBLIC_SITE_CONFIG.contactEmail}
                </a>
              </div>
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                <span className="leading-relaxed">
                  <strong className="font-semibold text-white">Managed by Kickstart Vision to Reality Private Limited</strong>
                  <br />
                  ML 01, Sanjay Vihar, Awas Vikas, New Gujjar Building (Near State Bank of India), Meerut Road, Hapur, Uttar Pradesh – 245101, India
                </span>
              </div>
            </div>
          </div>

          {/* Company */}
          <div className="lg:col-span-2">
            <h3 className="font-display text-sm font-bold uppercase tracking-wider text-white">Company</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {COMPANY_LINKS.map((link) => (
                <li key={link.label}>
                  <Link to={link.to} className="text-slate-300 transition-colors hover:text-[#159BD7]">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Opportunities */}
          <div className="lg:col-span-3">
            <h3 className="font-display text-sm font-bold uppercase tracking-wider text-white">Opportunities</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {OPPORTUNITY_LINKS.map((link) => (
                <li key={link.label}>
                  <Link to={link.to} className="text-slate-300 transition-colors hover:text-[#159BD7]">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Resources */}
          <div className="lg:col-span-3">
            <h3 className="font-display text-sm font-bold uppercase tracking-wider text-white">Resources</h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {RESOURCE_LINKS.map((link) => (
                <li key={link.label}>
                  <Link to={link.to} className="text-slate-300 transition-colors hover:text-[#159BD7]">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>

            <div className="mt-6">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Follow FutureZar</p>
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                {PUBLIC_SITE_CONFIG.socialPlatforms.map((social) => {
                  const Icon = SOCIAL_ICON_MAP[social.id] || Globe;
                  const safeUrl = resolveConfiguredSocialUrl(social.url);
                  if (safeUrl) {
                    return (
                      <a
                        key={social.id}
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={social.label}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-200 transition-colors hover:border-[#159BD7] hover:bg-[#159BD7] hover:text-white"
                      >
                        <Icon className="h-4 w-4" />
                      </a>
                    );
                  }
                  return (
                    <span
                      key={social.id}
                      role="img"
                      aria-label={`${social.label} (official link coming soon)`}
                      aria-disabled="true"
                      title={`${social.label} — official link coming soon`}
                      className="flex h-9 w-9 cursor-not-allowed items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-400/75"
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* DEV-ONLY Portal Preview Quick Strip (compiled out in production builds) */}
        {import.meta.env.DEV && (
          <div className="mt-12 flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/5 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-slate-300">
              <span className="font-semibold text-white">Local Dev Preview:</span> Explore role-based demo portals directly.
            </div>
            <div className="flex flex-wrap gap-2">
              {[
                { label: 'Candidate Portal', to: '/candidate/dashboard' },
                { label: 'HR Portal', to: '/hr/dashboard' },
                { label: 'Corporate Portal', to: '/corporate/dashboard' },
                { label: 'Management Portal', to: '/management/dashboard' },
              ].map((p) => (
                <Link
                  key={p.to}
                  to={p.to}
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:border-[#FF8A35] hover:bg-[#FF8A35]"
                >
                  {p.label}
                </Link>
              ))}
            </div>
          </div>
        )}

        <div className="mt-8 flex flex-col gap-3 border-t border-white/10 pt-6 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} FutureZar • Managed by Kickstart Vision to Reality Private Limited. All rights reserved.</p>
          <p>Connecting Human Activities with the Future of Intelligent Machines.</p>
        </div>
      </div>
    </footer>
  );
}
