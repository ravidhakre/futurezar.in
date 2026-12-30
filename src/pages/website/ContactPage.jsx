import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Clock,
  Database,
  Globe,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import InternationalPhoneInput from '../../components/common/InternationalPhoneInput';
import { DEFAULT_COUNTRY_ISO2 } from '../../data/countries';
import { validateInternationalMobile } from '../../utils/phoneValidation';
import { runValidators, validateEmail, validateRequired } from '../../utils/validation';
import { PUBLIC_CONTACT_EMAIL, PUBLIC_CONTACT_PHONE } from '../../config/publicSiteConfig';
import {
  requestContactEmailOtp,
  submitPublicContactInquiry,
  verifyContactEmailOtp,
} from '../../services/emailGatewayService';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { PRICING_DATASET_CATEGORIES, PRICING_HOUR_BANDS } from './PricingPage';

const INQUIRY_TYPES = [
  'AI Dataset & Pricing Enquiry',
  'Corporate AI Project Requirement',
  'Vendor Partnership Inquiry',
  'Candidate Registration Support',
  'Media & General Business Enquiry',
];

const PROGRAM_OPTIONS = [
  'Sample Data',
  'Pilot Collections',
  'Enterprise Programs',
  'Custom Dataset / General Enquiry',
];

const TIER_TO_PROGRAM = {
  sample: 'Sample Data',
  pilot: 'Pilot Collections',
  enterprise: 'Enterprise Programs',
};

export default function ContactPage() {
  useDocumentTitle('Contact Us & Sales Enquiry — FutureZar');
  const { language } = useCandidateLanguage();
  const [searchParams] = useSearchParams();

  const initialTierKey = String(searchParams.get('tier') || '').trim().toLowerCase();
  const initialProgram =
    String(searchParams.get('program') || '').trim() ||
    TIER_TO_PROGRAM[initialTierKey] ||
    '';
  const initialCategory = String(searchParams.get('category') || '').trim();
  const initialHours = String(searchParams.get('hours') || '').trim();
  const isFromPricing = Boolean(initialProgram || initialCategory || initialHours);

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    countryCode: DEFAULT_COUNTRY_ISO2,
    nationalMobile: '',
    organization: '',
    inquiryType: isFromPricing ? 'AI Dataset & Pricing Enquiry' : '',
    programTier: initialProgram,
    datasetCategory: initialCategory,
    recordingHours: initialHours,
    message: '',
    website: '', // honeypot field
  });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitOutcome, setSubmitOutcome] = useState(null);

  // Email OTP Verification State
  const [otpState, setOtpState] = useState({
    sending: false,
    verifying: false,
    otpSent: false,
    otpSessionId: '',
    otpInput: '',
    verified: false,
    verifiedEmail: '',
    verificationToken: '',
    cooldownSeconds: 0,
    error: '',
    info: '',
  });

  // Sync URL pre-fills if user arrives from Pricing page CTA
  useEffect(() => {
    if (isFromPricing) {
      setForm((prev) => ({
        ...prev,
        inquiryType: prev.inquiryType || 'AI Dataset & Pricing Enquiry',
        programTier: initialProgram || prev.programTier,
        datasetCategory: initialCategory || prev.datasetCategory,
        recordingHours: initialHours || prev.recordingHours,
      }));
      const el = document.getElementById('enquiry-form');
      if (el) {
        setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
      }
    }
  }, [isFromPricing, initialProgram, initialCategory, initialHours]);

  // Resend cooldown timer
  useEffect(() => {
    if (otpState.cooldownSeconds <= 0) return undefined;
    const timer = setInterval(() => {
      setOtpState((prev) => ({
        ...prev,
        cooldownSeconds: Math.max(0, prev.cooldownSeconds - 1),
      }));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpState.cooldownSeconds]);

  const handleEmailChange = (nextEmail) => {
    setForm((prev) => ({ ...prev, email: nextEmail }));
    if (errors.email) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.email;
        return next;
      });
    }
    const normalized = nextEmail.trim().toLowerCase();
    if (otpState.verified && normalized !== otpState.verifiedEmail) {
      setOtpState({
        sending: false,
        verifying: false,
        otpSent: false,
        otpSessionId: '',
        otpInput: '',
        verified: false,
        verifiedEmail: '',
        verificationToken: '',
        cooldownSeconds: 0,
        error: '',
        info: '',
      });
    }
  };

  const handleSendOtp = async () => {
    const emailErr = validateEmail(form.email);
    if (emailErr) {
      setErrors((prev) => ({ ...prev, email: emailErr }));
      return;
    }

    setOtpState((prev) => ({ ...prev, sending: true, error: '', info: '' }));
    const res = await requestContactEmailOtp({
      email: form.email.trim(),
      fullName: form.fullName.trim() || 'Valued Client',
      language: language === 'hi' ? 'hi' : 'en',
    });

    if (res?.ok && res?.delivered && res?.otpSessionId) {
      setOtpState((prev) => ({
        ...prev,
        sending: false,
        otpSent: true,
        otpSessionId: res.otpSessionId,
        otpInput: '',
        verified: false,
        verifiedEmail: '',
        verificationToken: '',
        cooldownSeconds: Number(res.cooldownSeconds || 60),
        error: '',
        info: res.message || 'A 6-digit OTP has been sent to your email address.',
      }));
    } else {
      setOtpState((prev) => ({
        ...prev,
        sending: false,
        cooldownSeconds: Number(res?.retryAfterSeconds || 0),
        error:
          res?.message ||
          `Unable to send OTP right now. Please email ${PUBLIC_CONTACT_EMAIL} directly.`,
        info: '',
      }));
    }
  };

  const handleVerifyOtp = async () => {
    const code = otpState.otpInput.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      setOtpState((prev) => ({
        ...prev,
        error: 'Please enter the 6-digit verification code sent to your email.',
      }));
      return;
    }

    setOtpState((prev) => ({ ...prev, verifying: true, error: '', info: '' }));
    const res = await verifyContactEmailOtp({
      otpSessionId: otpState.otpSessionId,
      email: form.email.trim(),
      otpCode: code,
    });

    if (res?.ok && res?.verified && res?.verificationToken) {
      setOtpState((prev) => ({
        ...prev,
        verifying: false,
        verified: true,
        verifiedEmail: (res.verifiedEmail || form.email.trim()).toLowerCase(),
        verificationToken: res.verificationToken,
        error: '',
        info: 'Email verified successfully! You can now submit your enquiry.',
      }));
      setErrors((prev) => {
        const next = { ...prev };
        delete next.otp;
        return next;
      });
    } else {
      setOtpState((prev) => ({
        ...prev,
        verifying: false,
        error: res?.message || 'Invalid verification code. Please try again.',
      }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const phoneCheck = validateInternationalMobile({
      countryCode: form.countryCode,
      nationalNumber: form.nationalMobile,
    });

    const errs = runValidators({
      fullName: validateRequired(form.fullName, 'Full Name'),
      email: validateEmail(form.email),
      mobile: phoneCheck.valid ? '' : phoneCheck.error,
      inquiryType: validateRequired(form.inquiryType, 'Inquiry Category'),
      message:
        form.message.trim().length >= 10
          ? ''
          : 'Please describe your requirement (at least 10 characters).',
    });

    if (!otpState.verified || otpState.verifiedEmail !== form.email.trim().toLowerCase()) {
      errs.otp = 'Please verify your email address via OTP before submitting your enquiry.';
    }

    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      const res = await submitPublicContactInquiry({
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        mobile: phoneCheck.e164 || form.nationalMobile.trim(),
        organization: form.organization.trim(),
        inquiryType: form.inquiryType,
        programTier: form.programTier,
        datasetCategory: form.datasetCategory,
        recordingHours: form.recordingHours,
        message: form.message.trim(),
        language: language === 'hi' ? 'hi' : 'en',
        website: form.website,
        otpSessionId: otpState.otpSessionId,
        verificationToken: otpState.verificationToken,
        requireOtp: true,
      });

      if (res?.ok && res?.delivered) {
        setSubmitOutcome({
          delivered: true,
          inquiryRef: res?.inquiryRef || '',
          status: res?.status || 'SENT',
          message:
            res?.message ||
            'Thank you! Your requirement has been received. Our sales team will contact you shortly.',
          summary: {
            fullName: form.fullName.trim(),
            email: form.email.trim(),
            inquiryType: form.inquiryType,
            programTier: form.programTier,
            datasetCategory: form.datasetCategory,
            recordingHours: form.recordingHours,
            message: form.message.trim(),
          },
        });
      } else {
        setErrors((prev) => ({
          ...prev,
          submit:
            res?.message ||
            `Unable to submit enquiry right now. Please email ${PUBLIC_CONTACT_EMAIL} directly.`,
        }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setSubmitOutcome(null);
    setErrors({});
    setForm({
      fullName: '',
      email: '',
      countryCode: DEFAULT_COUNTRY_ISO2,
      nationalMobile: '',
      organization: '',
      inquiryType: '',
      programTier: '',
      datasetCategory: '',
      recordingHours: '',
      message: '',
      website: '',
    });
    setOtpState({
      sending: false,
      verifying: false,
      otpSent: false,
      otpSessionId: '',
      otpInput: '',
      verified: false,
      verifiedEmail: '',
      verificationToken: '',
      cooldownSeconds: 0,
      error: '',
      info: '',
    });
  };

  const showRequirementFields =
    isFromPricing ||
    form.inquiryType === 'AI Dataset & Pricing Enquiry' ||
    form.inquiryType === 'Corporate AI Project Requirement' ||
    Boolean(form.programTier);

  return (
    <div>
      <section className="relative overflow-hidden border-b border-[#E5EAF0] bg-gradient-to-br from-[#0F243A] via-[#16324F] to-[#123B5D] py-14 text-white sm:py-18">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#159BD7]/20 blur-3xl"
        />
        <div className="container-fz relative">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#EAF7FF]">
              <Sparkles className="h-3.5 w-3.5 text-[#FF8A35]" /> Contact FutureZar Sales &amp; Support
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
              Share Your AI Dataset &amp; Workforce Requirements.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-200 sm:text-lg">
              Verify your email via instant 6-digit OTP, share your project requirements, and our sales team will contact you with a tailored proposal and sample walkthrough.
            </p>
          </div>
        </div>
      </section>

      <section id="enquiry-form" className="section-padding bg-[#F8FAFC]">
        <div className="container-fz grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Contact Information */}
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card">
              <h2 className="font-display text-xl font-bold text-[#16324F]">Communication Channels</h2>
              <div className="mt-5 space-y-4 text-sm">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                    <Phone className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="font-semibold text-[#16324F]">Contact Number (Toll-Free)</div>
                    <a
                      href={`tel:${PUBLIC_CONTACT_PHONE}`}
                      className="font-semibold text-[#159BD7] hover:underline"
                    >
                      {PUBLIC_CONTACT_PHONE}
                    </a>
                    <div className="mt-0.5 text-xs text-[#64748B]">
                      Direct Helpline for Sales, Candidate &amp; Partner Support
                    </div>
                  </div>
                </div>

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
                      Sales, Dataset Proposals, Partnerships &amp; Support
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
                    <div className="font-semibold text-[#16324F]">Sales &amp; Support Hours</div>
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
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#159BD7]" />
                  <div>
                    <div className="font-semibold text-[#16324F]">Verified Sales Response</div>
                    <div className="text-xs text-[#64748B]">
                      Email OTP verification ensures genuine priority routing directly to our enterprise sales &amp; dataset scoping team.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Contact & Sales Enquiry Form */}
          <div className="lg:col-span-7">
            <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 shadow-card sm:p-8">
              {submitOutcome ? (
                <div className="py-6 text-center">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-4 ring-emerald-50/70">
                    <CheckCircle2 className="h-9 w-9" />
                  </div>
                  <h2 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
                    Thank You! Your Enquiry Has Been Submitted
                  </h2>
                  {submitOutcome.inquiryRef && (
                    <div className="mt-2.5 inline-flex rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3.5 py-1 font-mono text-xs font-bold text-[#0E76A8]">
                      Enquiry Ref: {submitOutcome.inquiryRef}
                    </div>
                  )}
                  <p className="mx-auto mt-4 max-w-lg text-sm leading-relaxed text-[#475569]">
                    Thank you, <strong className="text-[#16324F]">{submitOutcome.summary.fullName}</strong>. Your email has been verified and your requirement has been shared with our team.{' '}
                    <strong className="text-[#16324F]">Our sales team will contact you shortly</strong> to discuss scope, samples, and custom pricing.
                  </p>

                  <div className="mx-auto mt-6 max-w-lg rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-left text-xs">
                    <div className="font-bold uppercase tracking-wider text-[#64748B]">
                      Submitted Requirement Summary
                    </div>
                    <dl className="mt-3 space-y-2 text-[#16324F]">
                      <div className="flex justify-between gap-4">
                        <dt className="text-[#64748B]">Category</dt>
                        <dd className="font-semibold text-right">{submitOutcome.summary.inquiryType}</dd>
                      </div>
                      {submitOutcome.summary.programTier && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#64748B]">Selected Program</dt>
                          <dd className="font-semibold text-right">{submitOutcome.summary.programTier}</dd>
                        </div>
                      )}
                      {submitOutcome.summary.datasetCategory && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#64748B]">Dataset Category</dt>
                          <dd className="font-semibold text-right">{submitOutcome.summary.datasetCategory}</dd>
                        </div>
                      )}
                      {submitOutcome.summary.recordingHours && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-[#64748B]">Estimated Volume</dt>
                          <dd className="font-semibold text-right">{submitOutcome.summary.recordingHours}</dd>
                        </div>
                      )}
                      <div className="border-t border-[#E5EAF0] pt-2">
                        <dt className="text-[#64748B]">Your Requirement</dt>
                        <dd className="mt-1 whitespace-pre-wrap text-[#16324F]">
                          {submitOutcome.summary.message}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <p className="mt-4 text-xs text-[#64748B]">
                    A confirmation email has also been sent to <strong>{submitOutcome.summary.email}</strong>.
                  </p>

                  <Button variant="primary" className="mt-6" onClick={resetForm}>
                    Submit Another Enquiry
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-display text-2xl font-bold text-[#16324F]">
                        {form.programTier ? `Enquire Now — ${form.programTier}` : 'Enquire Now / Send a Message'}
                      </h2>
                      <p className="mt-1 text-sm text-[#64748B]">
                        Share your requirements and verify your email via OTP — our sales team will get in touch shortly.
                      </p>
                    </div>
                    {form.programTier && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/35 bg-[#FFF7F0] px-3 py-1 text-xs font-bold text-[#D96814]">
                        <Database className="h-3.5 w-3.5" /> {form.programTier}
                      </span>
                    )}
                  </div>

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
                        onChange={(e) => {
                          setForm({ ...form, fullName: e.target.value });
                          if (errors.fullName) setErrors((p) => ({ ...p, fullName: '' }));
                        }}
                        error={errors.fullName}
                        placeholder="Your full name"
                      />
                      <FormInput
                        label="Company / Organization"
                        value={form.organization}
                        onChange={(e) => setForm({ ...form, organization: e.target.value })}
                        placeholder="Company or AI lab name"
                      />
                    </div>

                    {/* Email + OTP Verification Block */}
                    <div className="rounded-2xl border border-[#DCE8F2] bg-[#F8FBFF] p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                        <div className="flex-1">
                          <FormInput
                            label="Business / Contact Email"
                            type="email"
                            required
                            value={form.email}
                            onChange={(e) => handleEmailChange(e.target.value)}
                            error={errors.email}
                            placeholder="you@company.com"
                          />
                        </div>
                        <div className="shrink-0 sm:pb-0.5">
                          {otpState.verified ? (
                            <span className="inline-flex h-[42px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-700">
                              <CheckCircle2 className="h-4 w-4" /> Email Verified
                            </span>
                          ) : (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              className="h-[42px] w-full sm:w-auto"
                              disabled={otpState.sending || otpState.cooldownSeconds > 0}
                              onClick={handleSendOtp}
                            >
                              {otpState.sending ? (
                                <>
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending OTP...
                                </>
                              ) : otpState.cooldownSeconds > 0 ? (
                                <>Resend OTP ({otpState.cooldownSeconds}s)</>
                              ) : otpState.otpSent ? (
                                <>Resend OTP</>
                              ) : (
                                <>
                                  <KeyRound className="h-3.5 w-3.5" /> Verify Email (Send OTP)
                                </>
                              )}
                            </Button>
                          )}
                        </div>
                      </div>

                      {otpState.otpSent && !otpState.verified && (
                        <div className="mt-3 flex flex-col gap-2.5 border-t border-[#DCE8F2] pt-3 sm:flex-row sm:items-center">
                          <div className="flex-1">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={otpState.otpInput}
                              onChange={(e) =>
                                setOtpState((prev) => ({
                                  ...prev,
                                  otpInput: e.target.value.replace(/\D/g, '').slice(0, 6),
                                  error: '',
                                }))
                              }
                              placeholder="Enter 6-digit OTP from your email"
                              className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-mono tracking-[0.25em] text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                            />
                          </div>
                          <Button
                            type="button"
                            variant="cta"
                            size="sm"
                            className="h-[38px] shrink-0"
                            disabled={otpState.verifying || otpState.otpInput.length !== 6}
                            onClick={handleVerifyOtp}
                          >
                            {otpState.verifying ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Verifying...
                              </>
                            ) : (
                              'Confirm OTP'
                            )}
                          </Button>
                        </div>
                      )}

                      {otpState.info && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {otpState.info}
                        </p>
                      )}
                      {(otpState.error || errors.otp) && (
                        <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-rose-600">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{otpState.error || errors.otp}</span>
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <InternationalPhoneInput
                        id="contact-mobile"
                        label="Mobile Number"
                        required
                        countryCode={form.countryCode}
                        value={form.nationalMobile}
                        onCountryChange={(iso2) => setForm((prev) => ({ ...prev, countryCode: iso2 }))}
                        onNumberChange={(val) => {
                          setForm((prev) => ({ ...prev, nationalMobile: val }));
                          if (errors.mobile) setErrors((p) => ({ ...p, mobile: '' }));
                        }}
                        error={errors.mobile}
                        placeholder="Enter mobile number"
                      />
                      <FormSelect
                        label="Enquiry Category"
                        required
                        placeholder="Select category"
                        options={INQUIRY_TYPES}
                        value={form.inquiryType}
                        onChange={(e) => {
                          setForm({ ...form, inquiryType: e.target.value });
                          if (errors.inquiryType) setErrors((p) => ({ ...p, inquiryType: '' }));
                        }}
                        error={errors.inquiryType}
                      />
                    </div>

                    {showRequirementFields && (
                      <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 space-y-3.5">
                        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#16324F]">
                          <Database className="h-3.5 w-3.5 text-[#159BD7]" /> Dataset &amp; Program Requirement Details
                        </div>
                        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                          <FormSelect
                            label="Program / Plan"
                            placeholder="Select program"
                            options={PROGRAM_OPTIONS}
                            value={form.programTier}
                            onChange={(e) => setForm({ ...form, programTier: e.target.value })}
                          />
                          <FormSelect
                            label="Dataset Category"
                            placeholder="Select category"
                            options={PRICING_DATASET_CATEGORIES}
                            value={form.datasetCategory}
                            onChange={(e) => setForm({ ...form, datasetCategory: e.target.value })}
                          />
                          <FormSelect
                            label="Estimated Hours"
                            placeholder="Select volume"
                            options={PRICING_HOUR_BANDS}
                            value={form.recordingHours}
                            onChange={(e) => setForm({ ...form, recordingHours: e.target.value })}
                          />
                        </div>
                      </div>
                    )}

                    <FormTextarea
                      label="Your Requirement / Project Details"
                      required
                      rows={5}
                      value={form.message}
                      onChange={(e) => {
                        setForm({ ...form, message: e.target.value });
                        if (errors.message) setErrors((p) => ({ ...p, message: '' }));
                      }}
                      error={errors.message}
                      placeholder="Describe your dataset requirement, target activities, language/region needs, expected timeline, or any specific questions for our sales team..."
                    />

                    {errors.submit && (
                      <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{errors.submit}</span>
                      </div>
                    )}

                    <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
                      <Button
                        type="submit"
                        variant="cta"
                        size="lg"
                        className="w-full sm:w-auto"
                        disabled={submitting || !otpState.verified}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" /> Submitting Enquiry...
                          </>
                        ) : (
                          <>
                            <Send className="h-4 w-4" /> Submit Enquiry
                          </>
                        )}
                      </Button>
                      {!otpState.verified && (
                        <span className="text-xs text-[#64748B]">
                          Verify your email via OTP above to enable submission.
                        </span>
                      )}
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
