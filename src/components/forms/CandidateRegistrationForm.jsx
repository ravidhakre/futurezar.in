import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import Button from '../common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../common/FormControls';
import SearchableSelect from '../common/SearchableSelect';
import { useAuth } from '../../context/AuthContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { INDIAN_STATES, INDUSTRIES } from '../../data/mock/websiteData';
import {
  ANDROID_BRANDS,
  IPHONE_MODELS,
  OTHER_ANDROID_BRAND,
  getModelsForBrand,
  isOtherModelOption,
} from '../../data/deviceModels';
import {
  runValidators,
  validateEmail,
  validateMobile,
  validatePassword,
  validatePin,
  validateRequired,
} from '../../utils/validation';

const EDUCATION_OPTIONS = [
  '12th Pass / Higher Secondary',
  'ITI / Diploma',
  'Graduate (B.A / B.Sc / B.Com / B.Tech)',
  'Postgraduate & Above',
];

const WORK_PREFERENCE_OPTIONS = [
  'Work From Home / Remote',
  'On-Site Field Projects',
  'Hybrid (Both Home & Field)',
];

function AndroidMark({ className = 'h-6 w-6' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M17.523 15.341a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-11.046 0a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM17.916 10.67l1.644-2.848a.45.45 0 1 0-.78-.45l-1.669 2.89A10.17 10.17 0 0 0 12 9.25c-1.88 0-3.63.483-5.111 1.012L5.22 7.372a.45.45 0 1 0-.78.45l1.644 2.848C3.52 12.064 1.8 14.66 1.5 17.75h21c-.3-3.09-2.02-5.686-4.584-7.08Z" />
    </svg>
  );
}

function AppleMark({ className = 'h-6 w-6' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.465 2.21-1.225 3.01-.815.86-2.02 1.52-3.175 1.43-.14-1.1.415-2.26 1.19-3.06.8-.85 2.13-1.48 3.21-1.38Zm3.925 14.37c-.35.81-.765 1.55-1.245 2.23-.65.92-1.185 1.56-1.595 1.91-.635.58-1.315.88-2.045.9-.525 0-1.16-.15-1.9-.46-.74-.3-1.42-.45-2.04-.45-.65 0-1.35.15-2.1.45-.75.31-1.355.47-1.82.48-.705.03-1.405-.28-2.105-.93-.45-.39-1.01-1.06-1.675-2.01-.715-1.01-1.305-2.18-1.765-3.51-.495-1.43-.745-2.82-.745-4.16 0-1.54.385-2.87 1.155-3.99.605-.89 1.41-1.59 2.415-2.1.995-.51 2.07-.77 3.225-.79.635 0 1.465.2 2.495.59 1.025.39 1.685.59 1.98.59.22 0 .955-.23 2.205-.69 1.18-.43 2.175-.61 2.985-.54 2.205.18 3.86 1.05 4.965 2.61-1.97 1.19-2.945 2.86-2.925 5.01.02 1.67.625 3.06 1.815 4.16.54.51 1.17.9 1.89 1.18-.15.45-.315.88-.495 1.3Z" />
    </svg>
  );
}

const INITIAL_CANDIDATE = {
  fullName: '',
  email: '',
  mobile: '',
  password: '',
  state: '',
  city: '',
  pinCode: '',
  education: '',
  workPreference: '',
  preferredIndustry: '',
  terms: false,
  recordingDevice: {
    deviceType: '',
    brand: '',
    model: '',
    customModel: '',
  },
};

export default function CandidateRegistrationForm() {
  const { isFirebaseConfigured, isUsingEmulators, registerCandidate, resendVerification } = useAuth();
  const [form, setForm] = useState(INITIAL_CANDIDATE);
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [resendFeedback, setResendFeedback] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submittedPayload, setSubmittedPayload] = useState(null);
  const [authOutcome, setAuthOutcome] = useState(null);
  const [showPayloadJson, setShowPayloadJson] = useState(false);

  const { recordingDevice } = form;
  const isAndroid = recordingDevice.deviceType === 'Android';
  const isIphone = recordingDevice.deviceType === 'iPhone';
  const isOtherAndroidBrand = isAndroid && recordingDevice.brand === OTHER_ANDROID_BRAND;
  const isOtherModel = isOtherModelOption(recordingDevice.model);
  const needsCustomModel = isOtherAndroidBrand || isOtherModel;

  const availableModels = useMemo(() => {
    if (isIphone) return IPHONE_MODELS;
    if (isAndroid && recordingDevice.brand && !isOtherAndroidBrand) {
      return getModelsForBrand(recordingDevice.brand);
    }
    return [];
  }, [isAndroid, isIphone, isOtherAndroidBrand, recordingDevice.brand]);

  // Live section completion calculation for the 3-step progress indicator
  const step1Complete = Boolean(
    form.fullName.trim() &&
      form.email.trim() &&
      form.mobile.trim() &&
      form.password.length >= 8 &&
      form.state &&
      form.city.trim() &&
      /^\d{6}$/.test(form.pinCode.trim())
  );

  const step2Complete = Boolean(
    recordingDevice.deviceType &&
      recordingDevice.brand &&
      (needsCustomModel
        ? recordingDevice.customModel.trim()
        : recordingDevice.model)
  );

  const step3Complete = Boolean(
    form.education && form.workPreference && form.preferredIndustry && form.terms
  );

  const activeStep = !step1Complete ? 1 : !step2Complete ? 2 : 3;

  const clearError = (key) => {
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleFieldChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearError(field);
  };

  // Dependent Dropdown Reset Logic — Device Type Change
  const handleDeviceTypeSelect = (deviceType) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        deviceType,
        brand: deviceType === 'iPhone' ? 'Apple' : '',
        model: '',
        customModel: '',
      },
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.deviceType;
      delete next.brand;
      delete next.model;
      delete next.customModel;
      return next;
    });
  };

  // Dependent Dropdown Reset Logic — Brand Change
  const handleBrandChange = (brand) => {
    const isOtherBrand = brand === OTHER_ANDROID_BRAND;
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        brand,
        model: isOtherBrand ? 'Other' : '',
        customModel: '',
      },
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.brand;
      delete next.model;
      delete next.customModel;
      return next;
    });
  };

  const handleModelChange = (model) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        model,
        customModel: isOtherModelOption(model) ? prev.recordingDevice.customModel : '',
      },
    }));
    clearError('model');
    clearError('customModel');
  };

  const handleCustomModelChange = (customModel) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        customModel,
      },
    }));
    clearError('customModel');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const validationRules = {
      fullName: validateRequired(form.fullName, 'Full Name'),
      email: validateEmail(form.email),
      mobile: validateMobile(form.mobile),
      password: validatePassword(form.password),
      state: validateRequired(form.state, 'State'),
      city: validateRequired(form.city, 'City'),
      pinCode: validatePin(form.pinCode),
      deviceType: validateRequired(recordingDevice.deviceType, 'Recording Device Type'),
      brand: isAndroid ? validateRequired(recordingDevice.brand, 'Android Brand') : '',
      model:
        recordingDevice.deviceType && !isOtherAndroidBrand
          ? validateRequired(recordingDevice.model, isIphone ? 'iPhone Model' : 'Device Model')
          : '',
      customModel: needsCustomModel
        ? validateRequired(recordingDevice.customModel, 'Your Device Model')
        : '',
      education: validateRequired(form.education, 'Education'),
      workPreference: validateRequired(form.workPreference, 'Work Preference'),
      preferredIndustry: validateRequired(form.preferredIndustry, 'Preferred Industry'),
      terms: form.terms ? '' : 'Please accept the Terms & Conditions and Privacy Policy to continue.',
    };

    const errs = runValidators(validationRules);
    setErrors(errs);

    if (Object.keys(errs).length > 0) {
      const firstKey = Object.keys(errs)[0];
      const targetSection = ['deviceType', 'brand', 'model', 'customModel'].includes(firstKey)
        ? 'candidate-section-device'
        : ['education', 'workPreference', 'preferredIndustry', 'terms'].includes(firstKey)
          ? 'candidate-section-work'
          : 'candidate-section-personal';
      document.getElementById(targetSection)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const payload = {
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      mobile: form.mobile.trim(),
      state: form.state,
      city: form.city.trim(),
      pinCode: form.pinCode.trim(),
      education: form.education,
      workPreference: form.workPreference,
      preferredIndustry: form.preferredIndustry,
      termsAccepted: form.terms,
      recordingDevice: {
        deviceType: recordingDevice.deviceType,
        brand: isIphone ? 'Apple' : recordingDevice.brand,
        model: isOtherAndroidBrand ? 'Other' : recordingDevice.model,
        customModel: needsCustomModel ? recordingDevice.customModel.trim() : '',
      },
    };

    if (!isFirebaseConfigured) {
      setAuthOutcome({
        mode: 'unconfigured',
        authCreated: false,
        verificationSent: false,
        profilePersisted: false,
        note: 'Firebase Web App configuration (.env.local) is not populated yet. Frontend validation succeeded; no account or Firestore record was written.',
      });
      setSubmittedPayload(payload);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSubmitting(true);
    try {
      const result = await registerCandidate({
        email: payload.email,
        password: form.password,
        fullName: payload.fullName,
        profilePayload: payload,
      });
      setAuthOutcome({
        mode: isUsingEmulators ? 'emulator' : 'firebase',
        authCreated: true,
        uid: result.user.uid,
        verificationSent: result.verificationSent,
        profilePersisted: result.profilePersisted,
        note: result.profilePersistenceNote,
      });
      setSubmittedPayload(payload);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setAuthError(mapAuthError(err));
      document.getElementById('candidate-section-personal')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } finally {
      setSubmitting(false);
    }
  };

  const scrollToSection = (sectionId) => {
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const selectedDeviceSummary = useMemo(() => {
    if (!recordingDevice.deviceType) return '';
    if (needsCustomModel && recordingDevice.customModel.trim()) {
      return `${recordingDevice.brand} — ${recordingDevice.customModel.trim()}`;
    }
    if (recordingDevice.model && !isOtherModel && !isOtherAndroidBrand) {
      return isIphone ? `Apple — ${recordingDevice.model}` : `${recordingDevice.brand} — ${recordingDevice.model}`;
    }
    return '';
  }, [recordingDevice, needsCustomModel, isOtherModel, isOtherAndroidBrand, isIphone]);

  if (submittedPayload) {
    const dev = submittedPayload.recordingDevice;
    const displayDevice = dev.customModel
      ? `${dev.brand} (${dev.customModel})`
      : `${dev.brand} • ${dev.model}`;

    return (
      <div className="mx-auto max-w-[1100px] rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-10 shadow-card">
        <div className="mx-auto max-w-2xl text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-8 ring-emerald-50/60">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <span className="mt-5 inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1 text-xs font-semibold text-emerald-700">
            {authOutcome?.authCreated
              ? authOutcome.mode === 'emulator'
                ? 'Firebase Auth Emulator — Account Created'
                : 'Firebase Auth — Account Created'
              : 'Firebase Configuration Pending'}
          </span>
          <h2 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
            {authOutcome?.authCreated ? 'Candidate Account Created' : 'Candidate Profile Validated (Config Pending)'}
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">
            {authOutcome?.authCreated ? (
              <>
                Welcome, <strong className="text-[#16324F]">{submittedPayload.fullName}</strong>. Your Firebase Authentication account is active
                {authOutcome.verificationSent ? ' and an email verification link has been sent.' : '.'}
              </>
            ) : (
              <>
                Thank you, <strong className="text-[#16324F]">{submittedPayload.fullName}</strong>. All fields—including your recording smartphone selection—passed validation.
              </>
            )}
          </p>
          {authOutcome?.note && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-left text-xs text-amber-950">
              <strong>Persistence Status:</strong> {authOutcome.note}
            </div>
          )}

          {/* Summary Card */}
          <div className="mt-6 grid grid-cols-1 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-left sm:grid-cols-2 sm:p-5">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">Location</div>
              <div className="mt-0.5 text-sm font-bold text-[#16324F]">
                {submittedPayload.city}, {submittedPayload.state} ({submittedPayload.pinCode})
              </div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">Recording Device</div>
              <div className="mt-0.5 text-sm font-bold text-[#159BD7]">{displayDevice}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">Work Preference</div>
              <div className="mt-0.5 text-sm font-semibold text-[#16324F]">{submittedPayload.workPreference}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">Preferred Industry</div>
              <div className="mt-0.5 text-sm font-semibold text-[#16324F]">{submittedPayload.preferredIndustry}</div>
            </div>
          </div>

          {/* Optional Reviewer Payload Inspector */}
          <div className="mt-4 text-left">
            <button
              type="button"
              onClick={() => setShowPayloadJson((s) => !s)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#159BD7] hover:underline"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showPayloadJson ? 'rotate-180' : ''}`} />
              {showPayloadJson ? 'Hide' : 'Inspect'} API-Ready Recording Device Payload
            </button>
            {showPayloadJson && (
              <pre className="mt-2 overflow-x-auto rounded-xl border border-[#E5EAF0] bg-[#16324F] p-4 text-xs text-[#EAF7FF]">
                {JSON.stringify({ recordingDevice: submittedPayload.recordingDevice }, null, 2)}
              </pre>
            )}
          </div>

          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <Button to="/candidate/dashboard" variant="cta" size="lg" className="w-full sm:w-auto">
              {authOutcome?.authCreated ? 'Continue to Candidate Portal' : 'Preview Candidate Dashboard'}{' '}
              <ArrowRight className="h-4 w-4" />
            </Button>
            {authOutcome?.authCreated ? (
              <Button
                variant="outline"
                size="lg"
                disabled={resendingEmail}
                className="w-full sm:w-auto"
                onClick={async () => {
                  setResendingEmail(true);
                  setResendFeedback('');
                  try {
                    await resendVerification();
                    setResendFeedback('Verification email re-sent. Check your inbox.');
                  } catch (err) {
                    setResendFeedback(mapAuthError(err));
                  } finally {
                    setResendingEmail(false);
                  }
                }}
              >
                {resendingEmail ? 'Resending...' : 'Resend Verification Email'}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="lg"
                className="w-full sm:w-auto"
                onClick={() => setSubmittedPayload(null)}
              >
                Edit Profile Details
              </Button>
            )}
          </div>
          {resendFeedback && (
            <p className="mt-3 text-xs font-semibold text-[#159BD7]">{resendFeedback}</p>
          )}
        </div>
      </div>
    );
  }

  const steps = [
    { num: 1, title: 'Personal Information', done: step1Complete, sectionId: 'candidate-section-personal' },
    { num: 2, title: 'Device Details', done: step2Complete, sectionId: 'candidate-section-device' },
    { num: 3, title: 'Work Preferences', done: step3Complete, sectionId: 'candidate-section-work' },
  ];

  return (
    <div className="mx-auto w-full max-w-[1100px] overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-card sm:rounded-3xl">
      {/* Premium Corporate SaaS Header */}
      <div className="border-b border-[#E5EAF0] bg-gradient-to-br from-[#EAF7FF]/80 via-white to-[#F5F8FA] px-4 py-6 sm:px-8 sm:py-8 lg:px-10">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#159BD7] shadow-xs">
              <UserCheck className="h-3.5 w-3.5" /> Candidate Onboarding
            </span>
            <h2 className="mt-3 font-display text-2xl font-extrabold tracking-tight text-[#16324F] sm:text-3xl">
              Create Your Candidate Profile
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#64748B]">
              Complete your profile to discover flexible AI training opportunities with FutureZar.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2 text-xs font-medium text-[#64748B] lg:self-auto">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#159BD7]" />
            <span>Project-based participation • No registration fee</span>
          </div>
        </div>

        {/* Live 3-Step Visual Progress Indicator */}
        <div className="mt-6 grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3" role="navigation" aria-label="Form sections progress">
          {steps.map((step) => {
            const isCurrent = activeStep === step.num && !step.done;
            return (
              <button
                key={step.num}
                type="button"
                onClick={() => scrollToSection(step.sectionId)}
                className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                  step.done
                    ? 'border-emerald-200 bg-emerald-50/70'
                    : isCurrent
                      ? 'border-[#159BD7] bg-[#EAF7FF]/80 shadow-xs'
                      : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/40'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold transition-colors ${
                    step.done
                      ? 'bg-emerald-600 text-white'
                      : isCurrent
                        ? 'bg-[#159BD7] text-white'
                        : 'bg-[#F5F8FA] text-[#64748B] border border-[#E5EAF0]'
                  }`}
                >
                  {step.done ? <Check className="h-4 w-4" /> : step.num}
                </span>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">
                    Step 0{step.num} {step.done ? '• Complete' : isCurrent ? '• Current' : ''}
                  </div>
                  <div className="truncate font-display text-xs font-bold text-[#16324F] sm:text-sm">
                    {step.title}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Form Body */}
      <form onSubmit={handleSubmit} noValidate className="divide-y divide-[#E5EAF0]">
        {/* SECTION 01 – PERSONAL INFORMATION */}
        <section id="candidate-section-personal" className="scroll-mt-24 px-4 py-6 sm:px-8 sm:py-8 lg:px-10">
          <div className="flex items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] font-display text-xs font-extrabold text-[#159BD7]">
              01
            </span>
            <div>
              <h3 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">Personal Information</h3>
              <p className="mt-0.5 text-xs text-[#64748B] sm:text-sm">
                Basic identity and city details used to match you with local and remote projects.
              </p>
            </div>
          </div>

          {authError && (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5">
            <FormInput
              id="cand-fullName"
              label="Full Name"
              required
              autoComplete="name"
              value={form.fullName}
              onChange={(e) => handleFieldChange('fullName', e.target.value)}
              error={errors.fullName}
              placeholder="e.g., Aarav Kulkarni"
            />

            <FormInput
              id="cand-email"
              label="Email Address"
              type="email"
              required
              autoComplete="email"
              value={form.email}
              onChange={(e) => handleFieldChange('email', e.target.value)}
              error={errors.email}
              placeholder="aarav@example.in"
            />

            <FormInput
              id="cand-mobile"
              label="Mobile Number"
              type="tel"
              inputMode="numeric"
              required
              autoComplete="tel"
              value={form.mobile}
              onChange={(e) => handleFieldChange('mobile', e.target.value)}
              error={errors.mobile}
              placeholder="10-digit mobile number"
            />

            {/* Password with visibility toggle */}
            <div>
              <label htmlFor="cand-password" className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                Password <span className="text-[#FF8A35]">*</span>
              </label>
              <div className="relative">
                <input
                  id="cand-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => handleFieldChange('password', e.target.value)}
                  placeholder="Minimum 8 characters"
                  className={`w-full rounded-xl border bg-white px-3.5 py-2.5 pr-11 text-sm text-[#16324F] placeholder-[#64748B]/70 transition-colors focus:outline-none focus:ring-2 ${
                    errors.password
                      ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200'
                      : 'border-[#E5EAF0] focus:border-[#159BD7] focus:ring-[#159BD7]/20'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#64748B] transition-colors hover:bg-[#F5F8FA] hover:text-[#16324F]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && <p className="mt-1 text-xs font-medium text-rose-600">{errors.password}</p>}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 md:gap-5">
            <FormSelect
              id="cand-state"
              label="State"
              required
              placeholder="Select state"
              options={INDIAN_STATES}
              value={form.state}
              onChange={(e) => handleFieldChange('state', e.target.value)}
              error={errors.state}
            />

            <FormInput
              id="cand-city"
              label="City"
              required
              autoComplete="address-level2"
              value={form.city}
              onChange={(e) => handleFieldChange('city', e.target.value)}
              error={errors.city}
              placeholder="e.g., Pune"
            />

            <FormInput
              id="cand-pin"
              label="PIN Code"
              inputMode="numeric"
              required
              maxLength={6}
              autoComplete="postal-code"
              className="md:col-span-2 lg:col-span-1"
              value={form.pinCode}
              onChange={(e) => handleFieldChange('pinCode', e.target.value.replace(/\D/g, '').slice(0, 6))}
              error={errors.pinCode}
              placeholder="6-digit PIN"
            />
          </div>
        </section>

        {/* SECTION 02 – RECORDING DEVICE */}
        <section id="candidate-section-device" className="scroll-mt-24 bg-[#F5F8FA]/55 px-4 py-6 sm:px-8 sm:py-8 lg:px-10">
          <div className="flex items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] font-display text-xs font-extrabold text-[#159BD7]">
              02
            </span>
            <div>
              <h3 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">Your Recording Device</h3>
              <p className="mt-0.5 text-xs text-[#64748B] sm:text-sm">
                Select the smartphone you will use for project recording activities.
              </p>
            </div>
          </div>

          {/* Step 1: Visual Android / iPhone Cards */}
          <div className="mt-5">
            <p className="mb-2.5 text-sm font-semibold text-[#16324F]">
              Smartphone Platform <span className="text-[#FF8A35]">*</span>
            </p>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 max-w-2xl">
              {[
                {
                  id: 'Android',
                  title: 'Android',
                  subtitle: 'Samsung, Pixel, OnePlus, Redmi & more',
                  Icon: AndroidMark,
                },
                {
                  id: 'iPhone',
                  title: 'iPhone',
                  subtitle: 'Apple iPhone 6 through latest models',
                  Icon: AppleMark,
                },
              ].map((opt) => {
                const selected = recordingDevice.deviceType === opt.id;
                const IconComp = opt.Icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleDeviceTypeSelect(opt.id)}
                    className={`group relative flex flex-col items-start rounded-2xl border-2 p-3.5 text-left transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7] sm:flex-row sm:items-center sm:gap-4 sm:p-5 ${
                      selected
                        ? 'border-[#159BD7] bg-[#EAF7FF] shadow-soft'
                        : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/50 hover:bg-[#EAF7FF]/25'
                    }`}
                  >
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors sm:h-12 sm:w-12 ${
                        selected
                          ? 'bg-[#159BD7] text-white shadow-sm'
                          : 'bg-[#F5F8FA] text-[#16324F] group-hover:bg-[#EAF7FF] group-hover:text-[#159BD7]'
                      }`}
                    >
                      <IconComp className="h-6 w-6" />
                    </div>
                    <div className="mt-2.5 min-w-0 sm:mt-0">
                      <div className="font-display text-sm font-extrabold text-[#16324F] sm:text-base">
                        {opt.title}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-snug text-[#64748B] sm:text-xs">
                        {opt.subtitle}
                      </div>
                    </div>

                    {selected && (
                      <span
                        className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#159BD7] text-white sm:right-3.5 sm:top-3.5"
                        aria-hidden="true"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {errors.deviceType && <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.deviceType}</p>}
          </div>

          {/* Dependent Dropdown Area */}
          {recordingDevice.deviceType && (
            <div className="mt-5 rounded-2xl border border-[#E5EAF0] bg-white p-4 sm:p-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5">
                {/* Android Brand Dropdown */}
                {isAndroid && (
                  <SearchableSelect
                    id="cand-android-brand"
                    label="Android Brand"
                    required
                    options={ANDROID_BRANDS}
                    value={recordingDevice.brand}
                    onChange={handleBrandChange}
                    placeholder="Select your smartphone brand"
                    searchPlaceholder="Search brand (e.g., Samsung, OnePlus, Redmi)..."
                    error={errors.brand}
                    emptyHint="No matching brand. Select 'Other Android Brand'."
                  />
                )}

                {/* iPhone Auto-selected Brand Readout + Model Selector */}
                {isIphone && (
                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                      Device Brand
                    </label>
                    <div className="flex min-h-[46px] items-center justify-between rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF]/50 px-3.5 py-2.5 text-sm font-semibold text-[#16324F]">
                      <span className="inline-flex items-center gap-2">
                        <AppleMark className="h-4 w-4 text-[#16324F]" />
                        Apple
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#159BD7]">
                        Auto-selected
                      </span>
                    </div>
                  </div>
                )}

                {/* Android Model Dropdown (only when a named brand is selected) */}
                {isAndroid && recordingDevice.brand && !isOtherAndroidBrand && (
                  <SearchableSelect
                    id="cand-device-model"
                    label={`${recordingDevice.brand} Device Model`}
                    required
                    options={availableModels}
                    value={recordingDevice.model}
                    onChange={handleModelChange}
                    placeholder={`Search or select ${recordingDevice.brand} model`}
                    searchPlaceholder={`Type ${recordingDevice.brand} model name...`}
                    error={errors.model}
                    emptyHint={`Model not listed? Clear search and choose "Other ${recordingDevice.brand} Model".`}
                  />
                )}

                {/* iPhone Model Dropdown */}
                {isIphone && (
                  <SearchableSelect
                    id="cand-iphone-model"
                    label="iPhone Model"
                    required
                    options={IPHONE_MODELS}
                    value={recordingDevice.model}
                    onChange={handleModelChange}
                    placeholder="Search or select your iPhone model"
                    searchPlaceholder="Type iPhone model (e.g., 16 Pro, 15, 13 mini)..."
                    error={errors.model}
                    emptyHint='Model not listed? Clear search and choose "Other iPhone Model".'
                  />
                )}

                {/* Custom Device Model Input for Other Brand or Other Model */}
                {needsCustomModel && (
                  <FormInput
                    id="cand-custom-model"
                    label="Enter Your Device Model"
                    required
                    className={isOtherAndroidBrand ? '' : 'md:col-span-2'}
                    value={recordingDevice.customModel}
                    onChange={(e) => handleCustomModelChange(e.target.value)}
                    error={errors.customModel}
                    placeholder={
                      isOtherAndroidBrand
                        ? 'e.g., iQOO Neo 9 Pro, Tecno Camon 30, Lava Agni 3'
                        : `Enter exact ${isIphone ? 'iPhone' : recordingDevice.brand} model name`
                    }
                  />
                )}
              </div>

              {/* Helpful Reassurance Pill */}
              {selectedDeviceSummary && (
                <div className="mt-4 inline-flex max-w-full items-center gap-2 rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/70 px-3.5 py-2 text-xs font-semibold text-[#16324F]">
                  <Smartphone className="h-4 w-4 shrink-0 text-[#159BD7]" />
                  <span className="truncate">Selected recording device: {selectedDeviceSummary}</span>
                </div>
              )}
            </div>
          )}
        </section>

        {/* SECTION 03 – WORK PREFERENCES */}
        <section id="candidate-section-work" className="scroll-mt-24 px-4 py-6 sm:px-8 sm:py-8 lg:px-10">
          <div className="flex items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#EAF7FF] font-display text-xs font-extrabold text-[#159BD7]">
              03
            </span>
            <div>
              <h3 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">Work Preferences</h3>
              <p className="mt-0.5 text-xs text-[#64748B] sm:text-sm">
                Tell us your background and preferred project environment so we can recommend suitable opportunities.
              </p>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 md:gap-5">
            <FormSelect
              id="cand-education"
              label="Education"
              required
              placeholder="Select qualification"
              options={EDUCATION_OPTIONS}
              value={form.education}
              onChange={(e) => handleFieldChange('education', e.target.value)}
              error={errors.education}
            />

            <FormSelect
              id="cand-work-pref"
              label="Work Preference"
              required
              placeholder="Select work mode"
              options={WORK_PREFERENCE_OPTIONS}
              value={form.workPreference}
              onChange={(e) => handleFieldChange('workPreference', e.target.value)}
              error={errors.workPreference}
            />

            <FormSelect
              id="cand-industry"
              label="Preferred Industry"
              required
              className="md:col-span-2 lg:col-span-1"
              placeholder="Select preferred industry"
              options={INDUSTRIES.map((i) => i.fullTitle)}
              value={form.preferredIndustry}
              onChange={(e) => handleFieldChange('preferredIndustry', e.target.value)}
              error={errors.preferredIndustry}
            />
          </div>

          {/* Terms Acceptance */}
          <div className="mt-6 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
            <FormCheckbox
              id="candidate-terms"
              checked={form.terms}
              onChange={(e) => handleFieldChange('terms', e.target.checked)}
              error={errors.terms}
              label={
                <span className="block break-words text-xs leading-relaxed text-[#64748B] sm:text-sm">
                  I agree to the{' '}
                  <Link to="/terms-and-conditions" className="font-semibold text-[#159BD7] hover:underline">
                    Terms &amp; Conditions
                  </Link>{' '}
                  and{' '}
                  <Link to="/privacy-policy" className="font-semibold text-[#159BD7] hover:underline">
                    Privacy Policy
                  </Link>
                  , and understand that AI training opportunities on FutureZar are project-based and subject to quality review.
                </span>
              }
            />
          </div>

          {/* Footer Action Row */}
          <div className="mt-6 flex flex-col-reverse items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-center text-sm text-[#64748B] sm:text-left">
              Already registered?{' '}
              <Link to="/login" className="font-semibold text-[#159BD7] hover:underline">
                Login here
              </Link>
            </p>

            <Button
              type="submit"
              variant="cta"
              size="lg"
              disabled={submitting}
              className="w-full py-3.5 text-base shadow-md hover:-translate-y-0.5 hover:shadow-lg sm:w-auto sm:px-8"
            >
              <Briefcase className="h-4 w-4" />
              {submitting ? 'Creating Account...' : 'Create Candidate Profile'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </section>
      </form>
    </div>
  );
}
