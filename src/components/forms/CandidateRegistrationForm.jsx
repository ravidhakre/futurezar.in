import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  MailCheck,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import Button from '../common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../common/FormControls';
import SearchableSelect from '../common/SearchableSelect';
import {
  GuidedStepHeader,
  PasswordField,
  ReviewSectionCard,
} from '../auth/GuidedStepHeader';
import { useAuth } from '../../context/AuthContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { INDIAN_STATES, INDUSTRIES } from '../../data/mock/websiteData';
import {
  CANDIDATE_PORTAL_LANGUAGES,
  DEFAULT_PORTAL_LANGUAGE,
  formatLanguageOptionLabel,
  getPortalLanguageMeta,
  normalizePortalLanguageCode,
} from '../../i18n/portalLanguages';
import {
  ANDROID_BRANDS,
  IPHONE_MODELS,
  OTHER_ANDROID_BRAND,
  getModelsForBrand,
  isOtherModelOption,
} from '../../data/deviceModels';
import {
  runValidators,
  validateConfirmPassword,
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

const WIZARD_STEPS = [
  { id: 'basic', title: 'Basic Info', shortTitle: 'Basic Info' },
  { id: 'location', title: 'Location', shortTitle: 'Location' },
  { id: 'profile', title: 'Device & Work', shortTitle: 'Device & Work' },
  { id: 'review', title: 'Review', shortTitle: 'Review' },
];

function AndroidMark({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M17.523 15.341a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-11.046 0a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM17.916 10.67l1.644-2.848a.45.45 0 1 0-.78-.45l-1.669 2.89A10.17 10.17 0 0 0 12 9.25c-1.88 0-3.63.483-5.111 1.012L5.22 7.372a.45.45 0 1 0-.78.45l1.644 2.848C3.52 12.064 1.8 14.66 1.5 17.75h21c-.3-3.09-2.02-5.686-4.584-7.08Z" />
    </svg>
  );
}

function AppleMark({ className = 'h-5 w-5' }) {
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
  confirmPassword: '',
  state: '',
  city: '',
  pinCode: '',
  education: '',
  workPreference: '',
  preferredIndustry: '',
  preferredLanguage: DEFAULT_PORTAL_LANGUAGE,
  terms: false,
  recordingDevice: {
    deviceType: '',
    brand: '',
    model: '',
    customModel: '',
  },
};

export default function CandidateRegistrationForm() {
  const { isFirebaseConfigured, registerCandidate, resendVerification } = useAuth();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(INITIAL_CANDIDATE);
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [resendFeedback, setResendFeedback] = useState(null);
  const [submittedPayload, setSubmittedPayload] = useState(null);
  const [authOutcome, setAuthOutcome] = useState(null);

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

  const selectedDeviceSummary = useMemo(() => {
    if (!recordingDevice.deviceType) return '';
    if (needsCustomModel && recordingDevice.customModel.trim()) {
      return `${recordingDevice.brand} — ${recordingDevice.customModel.trim()}`;
    }
    if (recordingDevice.model && !isOtherModel && !isOtherAndroidBrand) {
      return isIphone
        ? `Apple — ${recordingDevice.model}`
        : `${recordingDevice.brand} — ${recordingDevice.model}`;
    }
    return '';
  }, [recordingDevice, needsCustomModel, isOtherModel, isOtherAndroidBrand, isIphone]);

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

  const validateStep = (targetStep) => {
    if (targetStep === 1) {
      return runValidators({
        fullName: validateRequired(form.fullName, 'Full Name'),
        mobile: validateMobile(form.mobile),
        email: validateEmail(form.email),
        password: validatePassword(form.password),
        confirmPassword: validateConfirmPassword(form.password, form.confirmPassword),
      });
    }
    if (targetStep === 2) {
      return runValidators({
        state: validateRequired(form.state, 'State'),
        city: validateRequired(form.city, 'City'),
        pinCode: validatePin(form.pinCode),
      });
    }
    if (targetStep === 3) {
      return runValidators({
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
      });
    }
    return runValidators({
      terms: form.terms ? '' : 'Please accept the Terms & Conditions and Privacy Policy to continue.',
    });
  };

  const handleNext = (e) => {
    e?.preventDefault();
    setAuthError('');
    const stepErrs = validateStep(step);
    setErrors(stepErrs);
    if (Object.keys(stepErrs).length > 0) return;
    setStep((prev) => Math.min(4, prev + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBack = () => {
    setAuthError('');
    setErrors({});
    setStep((prev) => Math.max(1, prev - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const jumpToStep = (target) => {
    setAuthError('');
    setErrors({});
    setStep(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const allErrors = {
      ...validateStep(1),
      ...validateStep(2),
      ...validateStep(3),
      ...validateStep(4),
    };
    setErrors(allErrors);
    if (Object.keys(allErrors).length > 0) {
      if (allErrors.fullName || allErrors.mobile || allErrors.email || allErrors.password || allErrors.confirmPassword) {
        setStep(1);
      } else if (allErrors.state || allErrors.city || allErrors.pinCode) {
        setStep(2);
      } else if (
        allErrors.deviceType ||
        allErrors.brand ||
        allErrors.model ||
        allErrors.customModel ||
        allErrors.education ||
        allErrors.workPreference ||
        allErrors.preferredIndustry
      ) {
        setStep(3);
      }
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
      preferredLanguage: normalizePortalLanguageCode(form.preferredLanguage),
      termsAccepted: form.terms,
      recordingDevice: {
        deviceType: recordingDevice.deviceType,
        brand: isIphone ? 'Apple' : recordingDevice.brand,
        model: isOtherAndroidBrand ? 'Other' : recordingDevice.model,
        customModel: needsCustomModel ? recordingDevice.customModel.trim() : '',
      },
    };

    if (!isFirebaseConfigured) {
      setAuthError('Account registration is temporarily unavailable. Please try again shortly.');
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
        authCreated: true,
        verificationSent: Boolean(result.verificationSent),
        profilePersisted: Boolean(result.profilePersisted),
        profilePersistenceNote: result.profilePersistenceNote || '',
      });
      setSubmittedPayload(payload);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedPayload && authOutcome?.authCreated) {
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-[#E5EAF0] bg-white p-6 shadow-card sm:p-10">
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7] ring-8 ring-[#EAF7FF]/60">
            <MailCheck className="h-8 w-8" />
          </div>

          <span className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3.5 py-1 text-xs font-semibold text-[#E67420]">
            Email Verification Pending
          </span>

          <h2 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
            Verify Your Email Address
          </h2>

          <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
            Your FutureZar account has been created successfully. We&apos;ve sent a verification link to your registered email address. Please verify your email to activate your account and continue.
          </p>

          <div className="mt-5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] px-5 py-4 text-xs leading-relaxed text-[#64748B]">
            Please check your inbox and spam folder. Once you verify your email address, you can sign in to your FutureZar account.
          </div>

          {authOutcome?.profilePersisted === false && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-xs text-amber-900"
            >
              <strong>Profile Sync Pending:</strong> Your login account was created, and your profile record will finish syncing automatically when you sign in.
              {authOutcome.profilePersistenceNote ? ` (${authOutcome.profilePersistenceNote})` : ''}
            </div>
          )}

          {resendFeedback && (
            <div
              role="status"
              className={`mt-4 rounded-xl border px-4 py-3 text-xs font-semibold ${
                resendFeedback.type === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {resendFeedback.text}
            </div>
          )}

          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <Button
              variant="cta"
              size="lg"
              disabled={resendingEmail}
              className="w-full sm:w-auto"
              onClick={async () => {
                setResendingEmail(true);
                setResendFeedback(null);
                try {
                  const res = await resendVerification();
                  if (res?.alreadyVerified) {
                    setResendFeedback({
                      type: 'success',
                      text: 'Your email address is already verified. You can now sign in to your FutureZar account.',
                    });
                  } else {
                    setResendFeedback({
                      type: 'success',
                      text: 'A new verification link has been sent. Please check your inbox and spam folder.',
                    });
                  }
                } catch (err) {
                  setResendFeedback({
                    type: 'error',
                    text: mapAuthError(err),
                  });
                } finally {
                  setResendingEmail(false);
                }
              }}
            >
              {resendingEmail ? 'Sending Verification Email...' : 'Resend Verification Email'}
            </Button>

            <Button to="/login" variant="primary" size="lg" className="w-full sm:w-auto">
              Go to Sign In <ArrowRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="mt-4">
            <Button to="/" variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4" /> Back to Website
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fz-auth-glass-card mx-auto w-full max-w-3xl overflow-hidden rounded-3xl">
      <GuidedStepHeader
        badge="Contributor Onboarding"
        title="Create Your Contributor Account"
        subtitle="Complete four quick steps to join FutureZar AI training opportunities."
        steps={WIZARD_STEPS}
        currentStep={step}
        onStepClick={jumpToStep}
      />

      <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-8">
        {authError && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{authError}</span>
          </div>
        )}

        {/* STEP 1: BASIC INFORMATION */}
        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Basic Information</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Enter your contact details and set a strong password for your FutureZar account.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                id="cand-mobile"
                label="Mobile Number"
                type="tel"
                inputMode="numeric"
                required
                autoComplete="tel"
                value={form.mobile}
                onChange={(e) => handleFieldChange('mobile', e.target.value)}
                error={errors.mobile}
                placeholder="10-digit Indian mobile"
              />
              <FormInput
                id="cand-email"
                label="Email Address"
                type="email"
                required
                autoComplete="email"
                className="sm:col-span-2"
                value={form.email}
                onChange={(e) => handleFieldChange('email', e.target.value)}
                error={errors.email}
                placeholder="name@example.in"
              />
              <PasswordField
                id="cand-password"
                label="Password"
                value={form.password}
                onChange={(e) => handleFieldChange('password', e.target.value)}
                error={errors.password}
                showStrength
              />
              <PasswordField
                id="cand-confirm-password"
                label="Confirm Password"
                value={form.confirmPassword}
                onChange={(e) => handleFieldChange('confirmPassword', e.target.value)}
                error={errors.confirmPassword}
                placeholder="Re-enter password"
              />
              <FormSelect
                id="cand-preferred-language"
                label="Preferred Portal Language"
                helper="Portal menus and English task instructions will appear in your selected language."
                className="sm:col-span-2"
                options={CANDIDATE_PORTAL_LANGUAGES.map((lang) => ({
                  value: lang.code,
                  label: formatLanguageOptionLabel(lang),
                }))}
                value={form.preferredLanguage}
                onChange={(e) => handleFieldChange('preferredLanguage', e.target.value)}
              />
            </div>
          </div>
        )}

        {/* STEP 2: LOCATION */}
        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Your Location</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Used to match you with regional, remote, and field AI training programs.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                className="sm:col-span-2 sm:max-w-xs"
                value={form.pinCode}
                onChange={(e) =>
                  handleFieldChange('pinCode', e.target.value.replace(/\D/g, '').slice(0, 6))
                }
                error={errors.pinCode}
                placeholder="6-digit PIN code"
              />
            </div>
          </div>
        )}

        {/* STEP 3: RECORDING DEVICE & WORK PREFERENCES */}
        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">
                Device &amp; Work Preferences
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Select the smartphone you will use for recordings and tell us your work preferences.
              </p>
            </div>

            {/* Recording Device Selector */}
            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:p-5">
              <p className="mb-2.5 text-sm font-semibold text-[#16324F]">
                Recording Smartphone <span className="text-[#FF8A35]">*</span>
              </p>
              <div className="grid grid-cols-1 gap-3 xs:grid-cols-2 sm:grid-cols-2">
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
                    subtitle: 'Apple iPhone models',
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
                      className={`relative flex items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition-all ${
                        selected
                          ? 'border-[#159BD7] bg-[#EAF7FF]'
                          : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/50'
                      }`}
                    >
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                          selected
                            ? 'bg-[#159BD7] text-white'
                            : 'bg-[#F5F8FA] text-[#16324F]'
                        }`}
                      >
                        <IconComp className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-display text-sm font-bold text-[#16324F]">
                          {opt.title}
                        </div>
                        <div className="hidden text-[11px] text-[#64748B] sm:block truncate">
                          {opt.subtitle}
                        </div>
                      </div>
                      {selected && (
                        <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#159BD7] text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {errors.deviceType && (
                <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.deviceType}</p>
              )}

              {recordingDevice.deviceType && (
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {isAndroid && (
                    <SearchableSelect
                      id="cand-android-brand"
                      label="Android Brand"
                      required
                      options={ANDROID_BRANDS}
                      value={recordingDevice.brand}
                      onChange={handleBrandChange}
                      placeholder="Select brand"
                      searchPlaceholder="Search brand (Samsung, OnePlus, Redmi)..."
                      error={errors.brand}
                      emptyHint="No matching brand. Select 'Other Android Brand'."
                    />
                  )}

                  {isIphone && (
                    <div>
                      <label className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                        Device Brand
                      </label>
                      <div className="flex min-h-[44px] items-center justify-between rounded-xl border border-[#159BD7]/30 bg-white px-3.5 py-2 text-sm font-semibold text-[#16324F]">
                        <span className="inline-flex items-center gap-2">
                          <AppleMark className="h-4 w-4" /> Apple
                        </span>
                        <span className="text-[11px] font-semibold text-[#159BD7]">Auto</span>
                      </div>
                    </div>
                  )}

                  {isAndroid && recordingDevice.brand && !isOtherAndroidBrand && (
                    <SearchableSelect
                      id="cand-device-model"
                      label={`${recordingDevice.brand} Model`}
                      required
                      options={availableModels}
                      value={recordingDevice.model}
                      onChange={handleModelChange}
                      placeholder={`Search ${recordingDevice.brand} model`}
                      searchPlaceholder={`Type ${recordingDevice.brand} model...`}
                      error={errors.model}
                      emptyHint={`Not listed? Choose "Other ${recordingDevice.brand} Model".`}
                    />
                  )}

                  {isIphone && (
                    <SearchableSelect
                      id="cand-iphone-model"
                      label="iPhone Model"
                      required
                      options={IPHONE_MODELS}
                      value={recordingDevice.model}
                      onChange={handleModelChange}
                      placeholder="Search or select iPhone model"
                      searchPlaceholder="Type iPhone model (e.g., 16 Pro, 15)..."
                      error={errors.model}
                      emptyHint='Not listed? Choose "Other iPhone Model".'
                    />
                  )}

                  {needsCustomModel && (
                    <FormInput
                      id="cand-custom-model"
                      label="Enter Your Device Model"
                      required
                      className={isOtherAndroidBrand ? '' : 'sm:col-span-2'}
                      value={recordingDevice.customModel}
                      onChange={(e) => handleCustomModelChange(e.target.value)}
                      error={errors.customModel}
                      placeholder="Enter exact smartphone model name"
                    />
                  )}
                </div>
              )}

              {selectedDeviceSummary && (
                <div className="mt-3 inline-flex max-w-full items-center gap-2 rounded-xl border border-[#159BD7]/25 bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F]">
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
                  <span className="truncate">{selectedDeviceSummary}</span>
                </div>
              )}
            </div>

            {/* Education & Work Preferences */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormSelect
                id="cand-education"
                label="Education"
                required
                placeholder="Select education level"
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
                placeholder="Select primary industry"
                className="sm:col-span-2"
                options={INDUSTRIES.map((i) => i.fullTitle)}
                value={form.preferredIndustry}
                onChange={(e) => handleFieldChange('preferredIndustry', e.target.value)}
                error={errors.preferredIndustry}
              />
            </div>
          </div>
        )}

        {/* STEP 4: REVIEW & SUBMIT */}
        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Review &amp; Submit</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Verify your details below before creating your Contributor account.
              </p>
            </div>

            <ReviewSectionCard
              title="Basic Information"
              onEdit={() => jumpToStep(1)}
              items={[
                { label: 'Full Name', value: form.fullName },
                { label: 'Mobile Number', value: form.mobile },
                {
                  label: 'Preferred Language',
                  value: formatLanguageOptionLabel(getPortalLanguageMeta(form.preferredLanguage)),
                },
                { label: 'Email Address', value: form.email, fullWidth: true },
              ]}
            />

            <ReviewSectionCard
              title="Location"
              onEdit={() => jumpToStep(2)}
              items={[
                { label: 'State', value: form.state },
                { label: 'City', value: form.city },
                { label: 'PIN Code', value: form.pinCode },
              ]}
            />

            <ReviewSectionCard
              title="Device & Work Preferences"
              onEdit={() => jumpToStep(3)}
              items={[
                { label: 'Recording Device', value: selectedDeviceSummary || recordingDevice.deviceType },
                { label: 'Education', value: form.education },
                { label: 'Work Preference', value: form.workPreference },
                { label: 'Preferred Industry', value: form.preferredIndustry },
              ]}
            />

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <FormCheckbox
                id="cand-terms"
                checked={form.terms}
                onChange={(e) => handleFieldChange('terms', e.target.checked)}
                error={errors.terms}
                label={
                  <span className="text-xs leading-relaxed text-[#64748B]">
                    I agree to FutureZar&apos;s{' '}
                    <Link to="/terms-and-conditions" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                      Terms &amp; Conditions
                    </Link>{' '}
                    and{' '}
                    <Link to="/privacy-policy" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                      Privacy Policy
                    </Link>
                    , and understand that participation is project-based with no registration fee.
                  </span>
                }
              />
            </div>
          </div>
        )}

        {/* Wizard Footer Navigation */}
        <div className="mt-7 flex flex-col-reverse items-center justify-between gap-3 border-t border-[#E5EAF0] pt-5 sm:flex-row">
          {step > 1 ? (
            <Button type="button" variant="outline" size="md" className="w-full sm:w-auto" onClick={handleBack} disabled={submitting}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
          ) : (
            <div className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <ShieldCheck className="h-4 w-4 text-[#159BD7]" />
              <span>No registration fee • Email verification required</span>
            </div>
          )}

          {step < 4 ? (
            <Button key="cand-next" type="button" variant="primary" size="md" className="w-full sm:w-auto" onClick={handleNext}>
              Continue <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button key="cand-submit" type="submit" variant="cta" size="lg" className="w-full sm:w-auto" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Creating Account...
                </>
              ) : (
                <>
                  Create Contributor Account <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
