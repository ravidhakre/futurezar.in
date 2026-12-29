import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Lock,
  MailCheck,
  MapPin,
  Send,
  ShieldCheck,
  Upload,
  Users,
} from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import InternationalPhoneInput from '../../components/common/InternationalPhoneInput';
import { DEFAULT_COUNTRY_ISO2 } from '../../data/countries';
import { validateInternationalMobile } from '../../utils/phoneValidation';
import { validateEmail } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import {
  DEFAULT_MAX_RESUME_BYTES,
  buildJobPostingJsonLd,
  fetchPublicCareerJobBySlug,
  requestCareerEmailOtp,
  submitCareerApplication,
  uploadCareerResumeToPrivateB2,
  validateResumeFileClient,
  verifyCareerEmailOtp,
} from '../../services/careersService';

const EMPLOYMENT_STATUS_OPTIONS = [
  { value: 'Employed', label: 'Currently Employed' },
  { value: 'Notice Period', label: 'Serving Notice Period' },
  { value: 'Immediately Available', label: 'Immediately Available' },
  { value: 'Student / Fresher', label: 'Student / Fresher' },
  { value: 'Freelancer / Consultant', label: 'Freelancer / Consultant' },
];

export default function CareerJobDetailPage() {
  const { slug } = useParams();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [job, setJob] = useState(null);
  const [maxResumeBytes, setMaxResumeBytes] = useState(DEFAULT_MAX_RESUME_BYTES);

  // Application form state
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phoneCountryIso: DEFAULT_COUNTRY_ISO2,
    phoneNational: '',
    currentLocation: '',
    totalExperience: '',
    highestQualification: '',
    employmentStatus: '',
    skillsText: '',
    linkedinUrl: '',
    portfolioUrl: '',
    coverLetter: '',
    customAnswers: {},
  });
  const [errors, setErrors] = useState({});

  // Server-side Email OTP verification state
  const [otpState, setOtpState] = useState({
    status: 'idle', // idle | sending | sent | verifying | verified
    otpSessionId: '',
    verificationToken: '',
    verifiedEmail: '',
    otpInput: '',
    cooldownSec: 0,
    message: '',
    error: '',
  });

  // Private B2 Resume upload state
  const [resumeState, setResumeState] = useState({
    status: 'idle', // idle | uploading | uploaded | error
    uploadSessionId: '',
    fileName: '',
    fileSizeBytes: 0,
    error: '',
  });

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submissionResult, setSubmissionResult] = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError('');
      const res = await fetchPublicCareerJobBySlug(slug);
      if (!active) return;
      if (res.ok && res.job) {
        setJob(res.job);
        if (res.maxResumeBytes) setMaxResumeBytes(res.maxResumeBytes);
      } else {
        setJob(null);
        setLoadError(res.message || 'This job opening was not found or is no longer published.');
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [slug]);

  // Countdown timer for OTP resend cooldown
  useEffect(() => {
    if (otpState.cooldownSec <= 0) return undefined;
    const timer = setInterval(() => {
      setOtpState((prev) => ({
        ...prev,
        cooldownSec: Math.max(0, prev.cooldownSec - 1),
      }));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpState.cooldownSec]);

  const canonicalPath = job?.slug ? `/careers/${job.slug}` : `/careers/${slug || ''}`;
  const jobJsonLd = useMemo(
    () => (job ? buildJobPostingJsonLd(job, `https://www.futurezar.ai${canonicalPath}`) : null),
    [job, canonicalPath]
  );

  useDocumentTitle(job ? `${job.title} — Careers` : 'Job Details — Careers', {
    description: job
      ? `${job.title} (${job.department}, ${job.location}, ${job.workMode}) at FutureZar. ${String(job.description || '').slice(0, 140)}`
      : 'Explore open positions and apply securely at FutureZar.',
    canonicalPath,
    jsonLdKey: 'job-posting',
    jsonLd: jobJsonLd,
  });

  const fieldCfg = job?.applicantFieldConfig || {};
  const isFieldVisible = (key) => fieldCfg[key] !== 'hidden';
  const isFieldRequired = (key, fallback = false) =>
    fieldCfg[key] ? fieldCfg[key] === 'required' : fallback;

  const isEmailVerifiedForCurrentInput =
    otpState.status === 'verified' &&
    otpState.verificationToken &&
    otpState.verifiedEmail === form.email.trim().toLowerCase();

  const handleEmailChange = (val) => {
    setForm((prev) => ({ ...prev, email: val }));
    if (otpState.verifiedEmail && val.trim().toLowerCase() !== otpState.verifiedEmail) {
      // Email changed — invalidate client OTP & resume session references
      setOtpState({
        status: 'idle',
        otpSessionId: '',
        verificationToken: '',
        verifiedEmail: '',
        otpInput: '',
        cooldownSec: 0,
        message: '',
        error: '',
      });
      setResumeState({ status: 'idle', uploadSessionId: '', fileName: '', fileSizeBytes: 0, error: '' });
    }
  };

  const handleRequestOtp = async () => {
    const emailErr = validateEmail(form.email);
    if (emailErr) {
      setErrors((prev) => ({ ...prev, email: emailErr }));
      return;
    }
    setErrors((prev) => ({ ...prev, email: '' }));
    setOtpState((prev) => ({ ...prev, status: 'sending', error: '', message: '' }));

    const res = await requestCareerEmailOtp({
      jobId: job.id,
      email: form.email.trim().toLowerCase(),
      fullName: form.fullName.trim() || 'Applicant',
      language: 'en',
    });

    if (res.ok && res.otpSessionId) {
      setOtpState((prev) => ({
        ...prev,
        status: 'sent',
        otpSessionId: res.otpSessionId,
        verificationToken: '',
        verifiedEmail: '',
        otpInput: '',
        cooldownSec: Number(res.cooldownSeconds || 60),
        message: res.message || 'Verification code sent to your email.',
        error: '',
      }));
    } else {
      setOtpState((prev) => ({
        ...prev,
        status: prev.otpSessionId ? 'sent' : 'idle',
        cooldownSec: res.retryAfterSeconds ? Number(res.retryAfterSeconds) : prev.cooldownSec,
        error: res.message || 'Unable to send verification code. Please try again.',
      }));
    }
  };

  const handleVerifyOtp = async () => {
    const code = otpState.otpInput.replace(/\D/g, '').slice(0, 6);
    if (code.length !== 6) {
      setOtpState((prev) => ({ ...prev, error: 'Please enter the 6-digit verification code from your email.' }));
      return;
    }
    setOtpState((prev) => ({ ...prev, status: 'verifying', error: '' }));
    const normalizedEmail = form.email.trim().toLowerCase();

    const res = await verifyCareerEmailOtp({
      otpSessionId: otpState.otpSessionId,
      jobId: job.id,
      email: normalizedEmail,
      otpCode: code,
    });

    if (res.ok && res.verified && res.verificationToken) {
      setOtpState((prev) => ({
        ...prev,
        status: 'verified',
        verificationToken: res.verificationToken,
        verifiedEmail: normalizedEmail,
        error: '',
        message: res.message || 'Email verified successfully.',
      }));
    } else {
      setOtpState((prev) => ({
        ...prev,
        status: 'sent',
        error: res.message || 'Invalid or expired verification code.',
      }));
    }
  };

  const handleResumeFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (!isEmailVerifiedForCurrentInput) {
      setResumeState({
        status: 'error',
        uploadSessionId: '',
        fileName: '',
        fileSizeBytes: 0,
        error: 'Please verify your email address via OTP before uploading your resume.',
      });
      return;
    }

    const preCheck = await validateResumeFileClient(file, { maxResumeBytes });
    if (!preCheck.valid) {
      setResumeState({
        status: 'error',
        uploadSessionId: '',
        fileName: '',
        fileSizeBytes: 0,
        error: preCheck.error,
      });
      return;
    }

    setResumeState({
      status: 'uploading',
      uploadSessionId: '',
      fileName: file.name,
      fileSizeBytes: file.size,
      error: '',
    });

    const uploadRes = await uploadCareerResumeToPrivateB2({
      jobId: job.id,
      email: otpState.verifiedEmail,
      otpSessionId: otpState.otpSessionId,
      verificationToken: otpState.verificationToken,
      file,
      maxResumeBytes,
    });

    if (uploadRes.ok && uploadRes.uploadSessionId) {
      setResumeState({
        status: 'uploaded',
        uploadSessionId: uploadRes.uploadSessionId,
        fileName: uploadRes.fileName,
        fileSizeBytes: uploadRes.fileSizeBytes,
        error: '',
      });
      setErrors((prev) => ({ ...prev, resume: '' }));
    } else {
      setResumeState({
        status: 'error',
        uploadSessionId: '',
        fileName: '',
        fileSizeBytes: 0,
        error: uploadRes.message || 'Resume upload failed. Please retry.',
      });
    }
  };

  const handleSubmitApplication = async (e) => {
    e.preventDefault();
    setSubmitError('');

    const nextErrors = {};
    if (!form.fullName.trim() || form.fullName.trim().length < 2) {
      nextErrors.fullName = 'Please enter your full name.';
    }
    const emailErr = validateEmail(form.email);
    if (emailErr) nextErrors.email = emailErr;

    const phoneResult = validateInternationalMobile({
      countryCode: form.phoneCountryIso,
      nationalNumber: form.phoneNational,
    });
    if (!phoneResult.valid) {
      nextErrors.phone = phoneResult.error;
    }

    if (!isEmailVerifiedForCurrentInput) {
      nextErrors.otp = 'Please complete email OTP verification before submitting.';
    }

    if (isFieldVisible('currentLocation') && isFieldRequired('currentLocation', true) && !form.currentLocation.trim()) {
      nextErrors.currentLocation = 'Current location is required.';
    }
    if (isFieldVisible('totalExperience') && isFieldRequired('totalExperience', true) && !form.totalExperience.trim()) {
      nextErrors.totalExperience = 'Total experience is required.';
    }
    if (isFieldVisible('highestQualification') && isFieldRequired('highestQualification', true) && !form.highestQualification.trim()) {
      nextErrors.highestQualification = 'Highest qualification is required.';
    }
    if (isFieldVisible('employmentStatus') && isFieldRequired('employmentStatus', false) && !form.employmentStatus.trim()) {
      nextErrors.employmentStatus = 'Current employment status is required.';
    }
    if (isFieldVisible('skills') && isFieldRequired('skills', false) && !form.skillsText.trim()) {
      nextErrors.skillsText = 'Please list your relevant skills.';
    }
    if (isFieldVisible('coverLetter') && isFieldRequired('coverLetter', false) && form.coverLetter.trim().length < 20) {
      nextErrors.coverLetter = 'Please provide a short introduction (at least 20 characters).';
    }
    if (job.resumeRequired !== false && !resumeState.uploadSessionId) {
      nextErrors.resume = 'Please upload your resume (PDF, DOC, or DOCX) before submitting.';
    }

    for (const q of job.customQuestions || []) {
      const ans = String(form.customAnswers[q.id] || '').trim();
      if (q.required && !ans) {
        nextErrors[`custom_${q.id}`] = 'This question is required.';
      }
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    const res = await submitCareerApplication({
      jobId: job.id,
      otpSessionId: otpState.otpSessionId,
      verificationToken: otpState.verificationToken,
      resumeUploadSessionId: resumeState.uploadSessionId || '',
      fullName: form.fullName.trim(),
      email: otpState.verifiedEmail,
      phoneE164: phoneResult.e164,
      phoneCountryIso: phoneResult.countryCode,
      phoneDialCode: phoneResult.dialCode,
      phoneNational: phoneResult.nationalNumber,
      currentLocation: form.currentLocation.trim(),
      totalExperience: form.totalExperience.trim(),
      highestQualification: form.highestQualification.trim(),
      employmentStatus: form.employmentStatus.trim(),
      skills: form.skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      linkedinUrl: form.linkedinUrl.trim(),
      portfolioUrl: form.portfolioUrl.trim(),
      coverLetter: form.coverLetter.trim(),
      customAnswers: form.customAnswers,
      language: 'en',
    });
    setSubmitting(false);

    if (res.ok && res.applicationSaved) {
      setSubmissionResult(res);
    } else {
      setSubmitError(res.message || 'Could not submit application. Please review your details and try again.');
    }
  };

  if (loading) {
    return (
      <div className="container-fz flex min-h-[60vh] flex-col items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-[#159BD7]" />
        <p className="mt-3 text-sm font-medium text-[#64748B]">Loading role details...</p>
      </div>
    );
  }

  if (!job) {
    return (
      <div className="container-fz py-20">
        <div className="mx-auto max-w-xl rounded-2xl border border-[#E5EAF0] bg-white p-8 text-center shadow-card">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-[#16324F]">Position Unavailable</h1>
          <p className="mt-2 text-sm text-[#64748B]">{loadError}</p>
          <Button to="/careers" variant="primary" className="mt-6">
            <ArrowLeft className="h-4 w-4" /> Back to Open Positions
          </Button>
        </div>
      </div>
    );
  }

  const maxMbLabel = Math.round((maxResumeBytes / (1024 * 1024)) * 10) / 10;

  return (
    <div className="bg-[#F8FAFC] pb-20">
      {/* Header Banner */}
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-12 sm:py-16">
        <div className="container-fz">
          <Link
            to="/careers"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#159BD7] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to All Open Positions
          </Link>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#159BD7] shadow-sm">
              {job.department}
            </span>
            <span className="rounded-full bg-[#16324F] px-3 py-1 text-xs font-semibold text-white">
              {job.workMode}
            </span>
            <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#16324F]">
              {job.employmentType}
            </span>
            {!job.acceptingApplications && (
              <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-700">
                Applications Closed
              </span>
            )}
          </div>

          <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-4xl">
            {job.title}
          </h1>

          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-[#475569]">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-[#159BD7]" /> {job.location}
            </span>
            {job.experienceRequirement && (
              <span className="inline-flex items-center gap-1.5">
                <Briefcase className="h-4 w-4 text-[#FF8A35]" /> {job.experienceRequirement}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-4 w-4 text-[#159BD7]" /> {job.vacancies || 1} opening{(job.vacancies || 1) === 1 ? '' : 's'}
            </span>
            {job.deadline && (
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-[#64748B]" /> Application deadline: {job.deadline}
              </span>
            )}
            {job.salaryRange && (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#16324F]">
                <Clock className="h-4 w-4 text-emerald-600" /> {job.salaryRange}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Main Content + Application Form */}
      <div className="container-fz mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Full Job Description */}
        <div className="space-y-6 lg:col-span-7">
          <div className="rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card sm:p-8">
            <h2 className="font-display text-xl font-bold text-[#16324F]">About the Role</h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#475569]">
              {job.description}
            </p>

            {Array.isArray(job.responsibilities) && job.responsibilities.length > 0 && (
              <div className="mt-7">
                <h3 className="font-display text-base font-bold text-[#16324F]">Key Responsibilities</h3>
                <ul className="mt-3 space-y-2 text-sm text-[#475569]">
                  {job.responsibilities.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#159BD7]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {Array.isArray(job.qualifications) && job.qualifications.length > 0 && (
              <div className="mt-7">
                <h3 className="font-display text-base font-bold text-[#16324F]">Qualifications</h3>
                <ul className="mt-3 space-y-2 text-sm text-[#475569]">
                  {job.qualifications.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#FF8A35]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {Array.isArray(job.skills) && job.skills.length > 0 && (
              <div className="mt-7">
                <h3 className="font-display text-base font-bold text-[#16324F]">Required Skills</h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  {job.skills.map((skill) => (
                    <span
                      key={skill}
                      className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF] px-3 py-1 text-xs font-semibold text-[#16324F]"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Verified Application Form */}
        <div className="lg:col-span-5">
          <div className="sticky top-24 rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card">
            {!job.acceptingApplications ? (
              <div className="py-8 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                  <Lock className="h-6 w-6" />
                </div>
                <h2 className="mt-4 font-display text-lg font-bold text-[#16324F]">
                  Applications Are Closed
                </h2>
                <p className="mt-2 text-sm text-[#64748B]">
                  {job.closedReason === 'DEADLINE_PASSED'
                    ? 'The application deadline for this role has passed.'
                    : 'This position is no longer accepting new applications.'}
                </p>
                <Button to="/careers" variant="soft" className="mt-5">
                  Browse Other Openings
                </Button>
              </div>
            ) : submissionResult ? (
              <div className="py-6 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h2 className="mt-4 font-display text-xl font-bold text-[#16324F]">
                  Application Submitted!
                </h2>
                <p className="mt-2 text-sm text-[#64748B]">{submissionResult.message}</p>
                <div className="mt-4 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-left text-xs">
                  <div className="flex justify-between py-1">
                    <span className="text-[#64748B]">Reference ID</span>
                    <strong className="font-mono text-[#16324F]">{submissionResult.applicationRef}</strong>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-[#64748B]">Position</span>
                    <strong className="text-[#16324F]">{job.title}</strong>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-[#64748B]">Confirmation Email</span>
                    <strong className={submissionResult.notificationStatus?.applicantAckSent ? 'text-emerald-700' : 'text-amber-700'}>
                      {submissionResult.notificationStatus?.applicantAckSent ? 'Sent' : 'Pending / Save Reference ID'}
                    </strong>
                  </div>
                </div>
                <Button to="/careers" variant="primary" className="mt-6 w-full">
                  Explore More Positions
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmitApplication} className="space-y-4">
                <div className="border-b border-[#E5EAF0] pb-3.5">
                  <h2 className="font-display text-lg font-bold text-[#16324F]">Apply for this Role</h2>
                  <p className="mt-1 text-xs text-[#64748B]">
                    Verify your email with a 6-digit OTP, attach your resume privately, and submit your application.
                  </p>
                </div>

                {/* Basic Identity */}
                <FormInput
                  label="Full Name"
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  error={errors.fullName}
                  placeholder="e.g., Priya Nair"
                />

                {/* Email + Server-Side OTP Verification Box */}
                <div className="rounded-xl border border-[#DCE8F2] bg-[#F5FAFF] p-3.5">
                  <FormInput
                    label="Email Address"
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => handleEmailChange(e.target.value)}
                    error={errors.email}
                    placeholder="you@example.com"
                  />

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    {isEmailVerifiedForCurrentInput ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                        <MailCheck className="h-3.5 w-3.5" /> Email Verified via OTP
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={otpState.status === 'sending' || otpState.cooldownSec > 0}
                        onClick={handleRequestOtp}
                      >
                        {otpState.status === 'sending' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Sending Code...
                          </>
                        ) : otpState.cooldownSec > 0 ? (
                          `Resend Code in ${otpState.cooldownSec}s`
                        ) : otpState.otpSessionId ? (
                          'Resend Verification Code'
                        ) : (
                          'Send 6-Digit Email OTP'
                        )}
                      </Button>
                    )}
                    <span className="text-[11px] text-[#64748B]">Required before upload &amp; submit</span>
                  </div>

                  {otpState.otpSessionId && !isEmailVerifiedForCurrentInput && (
                    <div className="mt-3 flex items-end gap-2">
                      <div className="flex-1">
                        <label htmlFor="career-otp-input" className="mb-1 block text-xs font-semibold text-[#16324F]">
                          Enter 6-Digit Code
                        </label>
                        <input
                          id="career-otp-input"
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
                          placeholder="000000"
                          className="w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-sm tracking-widest text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="cta"
                        disabled={otpState.status === 'verifying' || otpState.otpInput.length !== 6}
                        onClick={handleVerifyOtp}
                      >
                        {otpState.status === 'verifying' ? 'Verifying...' : 'Verify OTP'}
                      </Button>
                    </div>
                  )}

                  {otpState.message && !otpState.error && (
                    <p className="mt-2 text-xs font-medium text-emerald-700">{otpState.message}</p>
                  )}
                  {(otpState.error || errors.otp) && (
                    <p className="mt-2 text-xs font-medium text-rose-600">{otpState.error || errors.otp}</p>
                  )}
                </div>

                {/* International Mobile Number (Reuses Stage 1 InternationalPhoneInput) */}
                <InternationalPhoneInput
                  id="career-mobile"
                  label="Mobile Number"
                  required
                  countryCode={form.phoneCountryIso}
                  value={form.phoneNational}
                  onCountryChange={(iso2) => setForm((prev) => ({ ...prev, phoneCountryIso: iso2 }))}
                  onNumberChange={(val) => setForm((prev) => ({ ...prev, phoneNational: val }))}
                  error={errors.phone}
                />

                {/* Configurable Applicant Profile Fields */}
                {isFieldVisible('currentLocation') && (
                  <FormInput
                    label="Current Location"
                    required={isFieldRequired('currentLocation', true)}
                    value={form.currentLocation}
                    onChange={(e) => setForm({ ...form, currentLocation: e.target.value })}
                    error={errors.currentLocation}
                    placeholder="City, State / Country"
                  />
                )}

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {isFieldVisible('totalExperience') && (
                    <FormInput
                      label="Total Experience"
                      required={isFieldRequired('totalExperience', true)}
                      value={form.totalExperience}
                      onChange={(e) => setForm({ ...form, totalExperience: e.target.value })}
                      error={errors.totalExperience}
                      placeholder="e.g., 3 years"
                    />
                  )}
                  {isFieldVisible('highestQualification') && (
                    <FormInput
                      label="Highest Qualification"
                      required={isFieldRequired('highestQualification', true)}
                      value={form.highestQualification}
                      onChange={(e) => setForm({ ...form, highestQualification: e.target.value })}
                      error={errors.highestQualification}
                      placeholder="e.g., B.Tech / MBA"
                    />
                  )}
                </div>

                {isFieldVisible('employmentStatus') && (
                  <FormSelect
                    label="Current Employment Status"
                    required={isFieldRequired('employmentStatus', false)}
                    value={form.employmentStatus}
                    onChange={(e) => setForm({ ...form, employmentStatus: e.target.value })}
                    options={EMPLOYMENT_STATUS_OPTIONS}
                    placeholder="Select current status..."
                    error={errors.employmentStatus}
                  />
                )}

                {isFieldVisible('skills') && (
                  <FormInput
                    label="Relevant Skills (comma-separated)"
                    required={isFieldRequired('skills', false)}
                    value={form.skillsText}
                    onChange={(e) => setForm({ ...form, skillsText: e.target.value })}
                    error={errors.skillsText}
                    placeholder="e.g., Operations, QA Auditing, React, Excel"
                  />
                )}

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  {isFieldVisible('linkedinUrl') && (
                    <FormInput
                      label="LinkedIn URL"
                      required={isFieldRequired('linkedinUrl', false)}
                      value={form.linkedinUrl}
                      onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
                      placeholder="https://linkedin.com/in/..."
                    />
                  )}
                  {isFieldVisible('portfolioUrl') && (
                    <FormInput
                      label="Portfolio / Website"
                      required={isFieldRequired('portfolioUrl', false)}
                      value={form.portfolioUrl}
                      onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })}
                      placeholder="https://..."
                    />
                  )}
                </div>

                {isFieldVisible('coverLetter') && (
                  <FormTextarea
                    label="Cover Letter / Short Introduction"
                    required={isFieldRequired('coverLetter', false)}
                    rows={3}
                    value={form.coverLetter}
                    onChange={(e) => setForm({ ...form, coverLetter: e.target.value })}
                    error={errors.coverLetter}
                    placeholder="Tell us why you are a great fit for this role..."
                  />
                )}

                {/* Job-Specific Custom Questions */}
                {Array.isArray(job.customQuestions) && job.customQuestions.length > 0 && (
                  <div className="space-y-3 border-t border-[#E5EAF0] pt-3.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                      Role-Specific Questions
                    </h3>
                    {job.customQuestions.map((q) => {
                      const qVal = form.customAnswers[q.id] || '';
                      const setQVal = (v) =>
                        setForm((prev) => ({
                          ...prev,
                          customAnswers: { ...prev.customAnswers, [q.id]: v },
                        }));

                      if (q.type === 'textarea') {
                        return (
                          <FormTextarea
                            key={q.id}
                            label={q.label}
                            required={q.required}
                            rows={2}
                            value={qVal}
                            onChange={(e) => setQVal(e.target.value)}
                            placeholder={q.placeholder || ''}
                            error={errors[`custom_${q.id}`]}
                          />
                        );
                      }
                      if (q.type === 'select' || q.type === 'yes_no') {
                        const opts = q.type === 'yes_no' ? ['Yes', 'No'] : q.options || [];
                        return (
                          <FormSelect
                            key={q.id}
                            label={q.label}
                            required={q.required}
                            value={qVal}
                            onChange={(e) => setQVal(e.target.value)}
                            options={opts}
                            placeholder="Select an option..."
                            error={errors[`custom_${q.id}`]}
                          />
                        );
                      }
                      return (
                        <FormInput
                          key={q.id}
                          label={q.label}
                          type={q.type === 'url' ? 'url' : 'text'}
                          required={q.required}
                          value={qVal}
                          onChange={(e) => setQVal(e.target.value)}
                          placeholder={q.placeholder || (q.type === 'url' ? 'https://...' : '')}
                          error={errors[`custom_${q.id}`]}
                        />
                      );
                    })}
                  </div>
                )}

                {/* Private Backblaze B2 Resume Upload */}
                <div className="rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#16324F]">
                      Resume Upload {job.resumeRequired !== false && <span className="text-[#FF8A35]">*</span>}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748B]">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#159BD7]" /> Private Storage
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#64748B]">
                    Accepted formats: PDF, DOC, DOCX • Max size: {maxMbLabel} MB
                  </p>

                  <div className="mt-3">
                    <label
                      className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-3 text-xs font-semibold transition ${
                        !isEmailVerifiedForCurrentInput
                          ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                          : 'border-[#159BD7]/50 bg-white text-[#16324F] hover:border-[#159BD7] hover:bg-[#EAF7FF]/40'
                      }`}
                    >
                      {resumeState.status === 'uploading' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin text-[#159BD7]" /> Uploading to private storage...
                        </>
                      ) : resumeState.status === 'uploaded' ? (
                        <>
                          <FileText className="h-4 w-4 text-emerald-600" /> {resumeState.fileName} (Replace)
                        </>
                      ) : (
                        <>
                          <Upload className="h-4 w-4 text-[#159BD7]" />{' '}
                          {isEmailVerifiedForCurrentInput
                            ? 'Choose Resume File (PDF / DOC / DOCX)'
                            : 'Verify Email OTP First to Unlock Upload'}
                        </>
                      )}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        disabled={!isEmailVerifiedForCurrentInput || resumeState.status === 'uploading'}
                        onChange={handleResumeFileSelect}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {resumeState.status === 'uploaded' && (
                    <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Uploaded securely (
                      {(resumeState.fileSizeBytes / 1024).toFixed(1)} KB)
                    </p>
                  )}
                  {(resumeState.error || errors.resume) && (
                    <p className="mt-2 text-xs font-medium text-rose-600">{resumeState.error || errors.resume}</p>
                  )}
                </div>

                {submitError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                    {submitError}
                  </div>
                )}

                <Button
                  type="submit"
                  variant="cta"
                  className="w-full"
                  disabled={submitting || resumeState.status === 'uploading'}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Submitting Verified Application...
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" /> Submit Application
                    </>
                  )}
                </Button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
