import React, { useState } from 'react';
import { Building2, CheckCircle2, Clock, Globe, Loader2, Mail, MapPin, Send } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { runValidators, validateEmail, validateMobile, validateRequired } from '../../utils/validation';
import { PUBLIC_CONTACT_EMAIL } from '../../config/publicSiteConfig';
import { submitPublicContactInquiry } from '../../services/emailGatewayService';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const INQUIRY_TYPES = [
  'Corporate AI Project Requirement',
  'Vendor Partnership Inquiry',
  'Candidate Registration Support',
  'Media & General Business Enquiry',
];

export default function ContactPage() {
  useDocumentTitle('Contact Us');
  const { language } = useCandidateLanguage();
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    mobile: '',
    organization: '',
    inquiryType: '',
    message: '',
    website: '', // honeypot field
  });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitOutcome, setSubmitOutcome] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errs = runValidators({
      fullName: validateRequired(form.fullName, 'Full Name'),
      email: validateEmail(form.email),
      mobile: validateMobile(form.mobile),
      inquiryType: validateRequired(form.inquiryType, 'Inquiry Category'),
      message: validateRequired(form.message, 'Message'),
    });
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      const res = await submitPublicContactInquiry({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        mobile: form.mobile.trim(),
        organization: form.organization.trim(),
        inquiryType: form.inquiryType,
        message: form.message.trim(),
        language: language === 'hi' ? 'hi' : 'en',
        website: form.website,
      });
      setSubmitOutcome({
        delivered: Boolean(res?.delivered),
        inquiryRef: res?.inquiryRef || '',
        status: res?.status || 'UNAVAILABLE',
        message: res?.message || '',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              Contact FutureZar
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Let’s Discuss Your AI Workforce & Data Requirements.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Reach out to our enterprise solutions desk, vendor onboarding team, or candidate support coordinators.
            </p>
          </div>
        </div>
      </section>

      <section className="section-padding bg-white">
        <div className="container-fz grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* Contact Information */}
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-6">
              <h2 className="font-display text-xl font-bold text-[#16324F]">Communication Channels</h2>
              <div className="mt-5 space-y-4 text-sm">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <Mail className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-semibold text-[#16324F]">Official Contact Email</div>
                    <a
                      href={`mailto:${PUBLIC_CONTACT_EMAIL}`}
                      className="text-[#159BD7] hover:underline"
                    >
                      {PUBLIC_CONTACT_EMAIL}
                    </a>
                    <div className="mt-0.5 text-xs text-[#64748B]">
                      General, Enterprise, Partnership &amp; Support Enquiries
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <Globe className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-semibold text-[#16324F]">Official Website</div>
                    <a
                      href="https://www.futurezar.ai"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#159BD7] hover:underline"
                    >
                      https://www.futurezar.ai
                    </a>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-semibold text-[#16324F]">Support Hours</div>
                    <div className="text-[#64748B]">Monday – Saturday, 9:30 AM – 6:30 PM IST</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card">
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-[#159BD7]" />
                <h3 className="font-display text-lg font-bold text-[#16324F]">Registered Corporate Office</h3>
              </div>
              <p className="mt-2 text-xs font-semibold text-[#159BD7]">
                Managed by Kickstart Vision to Reality Private Limited
              </p>
              <div className="mt-4 space-y-3 text-sm text-[#64748B]">
                <div className="flex items-start gap-2.5 rounded-xl bg-[#F5F8FA] p-3.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#FF8A35]" />
                  <div>
                    <div className="font-semibold text-[#16324F]">Headquarters — Hapur, Uttar Pradesh</div>
                    <div className="mt-1 text-xs leading-relaxed text-[#64748B]">
                      ML 01, Sanjay Vihar, Awas Vikas, New Gujjar Building (Near State Bank of India), Meerut Road, Hapur, Uttar Pradesh – 245101, India
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 rounded-xl bg-[#F5F8FA] p-3.5">
                  <Globe className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                  <div>
                    <div className="font-semibold text-[#16324F]">Pan-India Workforce Operations</div>
                    <div className="text-xs text-[#64748B]">
                      Distributed contributor, vendor &amp; enterprise AI dataset operations across India.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Contact Form */}
          <div className="lg:col-span-7">
            <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
              {submitOutcome ? (
                <div className="py-10 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                    <CheckCircle2 className="h-7 w-7" />
                  </div>
                  <h3 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
                    {submitOutcome.delivered
                      ? 'Inquiry Submitted Successfully'
                      : 'Online Inquiry Dispatch Pending Activation'}
                  </h3>
                  {submitOutcome.inquiryRef && (
                    <div className="mt-2 inline-flex rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3 py-1 font-mono text-xs font-bold text-[#0E76A8]">
                      Ref: {submitOutcome.inquiryRef}
                    </div>
                  )}
                  <p className="mx-auto mt-3 max-w-md text-sm text-[#64748B]">
                    {submitOutcome.delivered ? (
                      <>
                        Thank you, <strong>{form.fullName}</strong>. Your inquiry under <strong>{form.inquiryType}</strong> has been sent to our team and a confirmation email has been dispatched to your inbox.
                      </>
                    ) : (
                      <>
                        Thank you, <strong>{form.fullName}</strong>. {submitOutcome.message || 'Automated email delivery is currently pending activation.'} Please email our team directly at{' '}
                        <a href={`mailto:${PUBLIC_CONTACT_EMAIL}`} className="font-semibold text-[#159BD7] underline">
                          {PUBLIC_CONTACT_EMAIL}
                        </a>{' '}
                        for an immediate response.
                      </>
                    )}
                  </p>
                  <Button
                    variant="primary"
                    className="mt-6"
                    onClick={() => {
                      setSubmitOutcome(null);
                      setForm({
                        fullName: '',
                        email: '',
                        mobile: '',
                        organization: '',
                        inquiryType: '',
                        message: '',
                        website: '',
                      });
                    }}
                  >
                    Return to Contact Form
                  </Button>
                </div>
              ) : (
                <>
                  <h2 className="font-display text-2xl font-bold text-[#16324F]">Send Us a Message</h2>
                  <p className="mt-1 text-sm text-[#64748B]">
                    Fill in the form below and our team will route your request to the appropriate department.
                  </p>

                  <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                    <input
                      type="text"
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                      aria-hidden="true"
                      value={form.website}
                      onChange={(e) => setForm({ ...form, website: e.target.value })}
                      className="hidden"
                    />
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <FormInput
                        label="Full Name"
                        required
                        value={form.fullName}
                        onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                        error={errors.fullName}
                        placeholder="Your full name"
                      />
                      <FormInput
                        label="Email Address"
                        type="email"
                        required
                        value={form.email}
                        onChange={(e) => setForm({ ...form, email: e.target.value })}
                        error={errors.email}
                        placeholder="you@company.com"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <FormInput
                        label="Mobile Number"
                        required
                        value={form.mobile}
                        onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                        error={errors.mobile}
                        placeholder="10-digit mobile number"
                      />
                      <FormInput
                        label="Company / Organization (Optional)"
                        value={form.organization}
                        onChange={(e) => setForm({ ...form, organization: e.target.value })}
                        placeholder="Organization name"
                      />
                    </div>

                    <FormSelect
                      label="Inquiry Category"
                      required
                      placeholder="Select category"
                      options={INQUIRY_TYPES}
                      value={form.inquiryType}
                      onChange={(e) => setForm({ ...form, inquiryType: e.target.value })}
                      error={errors.inquiryType}
                    />

                    <FormTextarea
                      label="Message"
                      required
                      rows={5}
                      value={form.message}
                      onChange={(e) => setForm({ ...form, message: e.target.value })}
                      error={errors.message}
                      placeholder="Tell us about your project scope, workforce question, or partnership interest..."
                    />

                    <div className="pt-2">
                      <Button type="submit" variant="cta" size="lg" className="w-full sm:w-auto" disabled={submitting}>
                        {submitting ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" /> Sending Inquiry...
                          </>
                        ) : (
                          <>
                            <Send className="h-4 w-4" /> Submit Inquiry
                          </>
                        )}
                      </Button>
                    </div>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
