import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Loader2,
  MailCheck,
  ShieldCheck,
} from 'lucide-react';
import Button from '../common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../common/FormControls';
import InternationalPhoneInput from '../common/InternationalPhoneInput';
import SearchableSelect from '../common/SearchableSelect';
import {
  GuidedStepHeader,
  PasswordField,
  ReviewSectionCard,
} from '../auth/GuidedStepHeader';
import { INDUSTRIES } from '../../data/mock/websiteData';
import { COUNTRIES, DEFAULT_COUNTRY_ISO2, OTHER_COUNTRY_ISO2, getCountryByIso2 } from '../../data/countries';
import { OTHER_STATE_OPTION, getStatesForCountry } from '../../data/countryStates';
import {
  formatCandidatePhoneDisplay,
  validateInternationalMobile,
} from '../../utils/phoneValidation';
import {
  runValidators,
  validateConfirmPassword,
  validateEmail,
  validateRequired,
  validateStrongPassword,
} from '../../utils/validation';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { submitVendorApplication } from '../../services/vendorApplicationService';

const BUSINESS_TYPES = [
  'Proprietorship',
  'Partnership Firm',
  'LLP',
  'Private Limited Company',
];

const TEAM_SIZES = [
  '10 – 25 Workers',
  '26 – 75 Workers',
  '76 – 200 Workers',
  '200+ Workers',
];

const VENDOR_STEPS = [
  { id: 'contact', title: 'Account Info', shortTitle: 'Account' },
  { id: 'business', title: 'Business Info', shortTitle: 'Business' },
  { id: 'workforce', title: 'Workforce', shortTitle: 'Workforce' },
  { id: 'review', title: 'Review', shortTitle: 'Review' },
];

export default function VendorRegistrationForm() {
  const { t } = useCandidateLanguage();
  const [step, setStep] = useState(1);
  const [touched, setTouched] = useState({});
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState(null);

  const [vendor, setVendor] = useState({
    ownerName: '',
    email: '',
    countryCode: DEFAULT_COUNTRY_ISO2,
    locationCountryCode: DEFAULT_COUNTRY_ISO2,
    nationalMobile: '',
    password: '',
    confirmPassword: '',
    businessName: '',
    businessType: '',
    gstNumber: '',
    customCountry: '',
    state: '',
    customState: '',
    city: '',
    teamSize: '',
    industryExperience: '',
    terms: false,
  });
  const [locationCountryOverridden, setLocationCountryOverridden] = useState(false);

  const isOtherVendorCountry = vendor.locationCountryCode === OTHER_COUNTRY_ISO2;
  const selectedLocationCountry = useMemo(
    () =>
      isOtherVendorCountry
        ? { iso2: OTHER_COUNTRY_ISO2, name: vendor.customCountry.trim() || 'Other', flag: '🌐' }
        : getCountryByIso2(vendor.locationCountryCode || vendor.countryCode) || getCountryByIso2(DEFAULT_COUNTRY_ISO2),
    [isOtherVendorCountry, vendor.customCountry, vendor.locationCountryCode, vendor.countryCode]
  );
  const isIndiaVendor = !isOtherVendorCountry && selectedLocationCountry.iso2 === 'IN';
  const isOtherVendorState = vendor.state === OTHER_STATE_OPTION;
  const countrySelectOptions = useMemo(
    () => [
      ...COUNTRIES.map((c) => ({ value: c.iso2, label: `${c.flag} ${c.name}` })),
      { value: OTHER_COUNTRY_ISO2, label: '🌐 Other (Enter Manually)' },
    ],
    []
  );
  const availableLocationStates = useMemo(
    () => (isOtherVendorCountry ? [] : getStatesForCountry(selectedLocationCountry.iso2)),
    [isOtherVendorCountry, selectedLocationCountry.iso2]
  );

  const formattedReviewPhone = (() => {
    const check = validateInternationalMobile({
      countryCode: vendor.countryCode,
      nationalNumber: vendor.nationalMobile,
      t,
    });
    if (check.valid) {
      return formatCandidatePhoneDisplay({
        dialCode: check.dialCode,
        nationalMobile: check.nationalNumber,
        mobileE164: check.e164,
      });
    }
    const c = getCountryByIso2(vendor.countryCode);
    return `${c?.dialCode || '+91'} ${vendor.nationalMobile}`.trim();
  })();

  const updateField = (key, value) => {
    setVendor((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    if (key === 'password') {
      const pwErr = validateStrongPassword(value, t);
      setErrors((prev) => {
        const next = { ...prev };
        if (touched.password || value.length > 0) {
          if (pwErr) next.password = pwErr;
          else delete next.password;
        }
        if (vendor.confirmPassword) {
          const confirmErr = validateConfirmPassword(value, vendor.confirmPassword, t);
          if (confirmErr) next.confirmPassword = confirmErr;
          else delete next.confirmPassword;
        }
        return next;
      });
    } else if (key === 'confirmPassword') {
      const confirmErr = validateConfirmPassword(vendor.password, value, t);
      setErrors((prev) => {
        const next = { ...prev };
        if (touched.confirmPassword || value.length > 0) {
          if (confirmErr) next.confirmPassword = confirmErr;
          else delete next.confirmPassword;
        }
        return next;
      });
    }
  };

  const handleCountryChange = (iso2) => {
    setVendor((prev) => {
      const syncLocation = !locationCountryOverridden;
      const nextLocationCountry = syncLocation ? iso2 : prev.locationCountryCode;
      const locationChanged = prev.locationCountryCode !== nextLocationCountry;
      return {
        ...prev,
        countryCode: iso2,
        locationCountryCode: nextLocationCountry,
        state: locationChanged ? '' : prev.state,
      };
    });
    if (vendor.nationalMobile.trim()) {
      const check = validateInternationalMobile({
        countryCode: iso2,
        nationalNumber: vendor.nationalMobile,
        t,
      });
      setErrors((prev) => {
        const next = { ...prev };
        if (check.valid) delete next.mobile;
        else next.mobile = check.error;
        return next;
      });
    } else if (errors.mobile) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.mobile;
        return next;
      });
    }
  };

  const handleLocationCountryChange = (iso2) => {
    setLocationCountryOverridden(true);
    setVendor((prev) => ({
      ...prev,
      locationCountryCode: iso2,
      state: prev.locationCountryCode !== iso2 ? '' : prev.state,
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.locationCountryCode;
      delete next.state;
      return next;
    });
  };

  const handleNationalMobileChange = (val) => {
    setVendor((prev) => ({ ...prev, nationalMobile: val }));
    if (touched.mobile || errors.mobile) {
      const check = validateInternationalMobile({
        countryCode: vendor.countryCode,
        nationalNumber: val,
        t,
      });
      setErrors((prev) => {
        const next = { ...prev };
        if (check.valid) delete next.mobile;
        else next.mobile = check.error;
        return next;
      });
    }
  };

  const handleMobileBlur = () => {
    setTouched((prev) => ({ ...prev, mobile: true }));
    const check = validateInternationalMobile({
      countryCode: vendor.countryCode,
      nationalNumber: vendor.nationalMobile,
      t,
    });
    setErrors((prev) => {
      const next = { ...prev };
      if (check.valid) delete next.mobile;
      else next.mobile = check.error;
      return next;
    });
  };

  const validateStep = (targetStep) => {
    if (targetStep === 1) {
      const phoneCheck = validateInternationalMobile({
        countryCode: vendor.countryCode,
        nationalNumber: vendor.nationalMobile,
        t,
      });
      return runValidators({
        ownerName: validateRequired(vendor.ownerName, 'Contact Person / Owner Name'),
        email: validateEmail(vendor.email, t),
        mobile: phoneCheck.valid ? '' : phoneCheck.error,
        password: validateStrongPassword(vendor.password, t),
        confirmPassword: validateConfirmPassword(vendor.password, vendor.confirmPassword, t),
      });
    }
    if (targetStep === 2) {
      return runValidators({
        businessName: validateRequired(vendor.businessName, 'Business / Agency Name'),
        businessType: validateRequired(vendor.businessType, 'Business Type'),
        customCountry: isOtherVendorCountry ? validateRequired(vendor.customCountry, 'Country Name') : '',
        state: validateRequired(vendor.state, isIndiaVendor ? 'State' : 'State / Region'),
        customState: isOtherVendorState ? validateRequired(vendor.customState, 'State / Region Name') : '',
        city: validateRequired(vendor.city, 'City'),
      });
    }
    if (targetStep === 3) {
      return runValidators({
        teamSize: validateRequired(vendor.teamSize, 'Team Size'),
        industryExperience: validateRequired(vendor.industryExperience, 'Industry Experience'),
      });
    }
    return runValidators({
      terms: vendor.terms ? '' : 'Please accept the Terms & Conditions and Privacy Policy to submit.',
    });
  };

  const handleNext = (e) => {
    e?.preventDefault();
    setSubmitError('');
    const stepErrs = validateStep(step);
    setErrors(stepErrs);
    if (Object.keys(stepErrs).length > 0) return;
    setStep((prev) => Math.min(4, prev + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBack = () => {
    setSubmitError('');
    setErrors({});
    setStep((prev) => Math.max(1, prev - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const jumpToStep = (target) => {
    setSubmitError('');
    setErrors({});
    setStep(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');

    const allErrs = {
      ...validateStep(1),
      ...validateStep(2),
      ...validateStep(3),
      ...validateStep(4),
    };
    setErrors(allErrs);
    if (Object.keys(allErrs).length > 0) {
      if (allErrs.ownerName || allErrs.email || allErrs.mobile || allErrs.password || allErrs.confirmPassword) {
        setStep(1);
      } else if (allErrs.businessName || allErrs.businessType || allErrs.state || allErrs.city) {
        setStep(2);
      } else if (allErrs.teamSize || allErrs.industryExperience) {
        setStep(3);
      }
      return;
    }

    const phoneCheck = validateInternationalMobile({
      countryCode: vendor.countryCode,
      nationalNumber: vendor.nationalMobile,
      t,
    });

    setSubmitting(true);
    try {
      const result = await submitVendorApplication({
        ...vendor,
        country: isOtherVendorCountry
          ? vendor.customCountry.trim()
          : selectedLocationCountry?.name || 'India',
        state: isOtherVendorState ? vendor.customState.trim() : vendor.state.trim(),
        locationCountryCode: isOtherVendorCountry
          ? OTHER_COUNTRY_ISO2
          : selectedLocationCountry?.iso2 || DEFAULT_COUNTRY_ISO2,
        mobile: phoneCheck.e164 || vendor.nationalMobile.trim(),
      });
      setConfirmation({
        applicationRef: result.applicationRef,
        businessName: vendor.businessName.trim(),
        email: vendor.email.trim().toLowerCase(),
        verificationEmailSent: result.verificationEmailSent,
        emailResult: result.emailResult,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSubmitError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmation) {
    return (
      <div className="mx-auto max-w-xl rounded-3xl border border-[#E5EAF0] bg-white p-6 text-center shadow-card sm:p-10">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7] ring-8 ring-[#EAF7FF]/60">
          <MailCheck className="h-8 w-8" />
        </div>
        <span className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3.5 py-1 text-xs font-bold text-[#E67420]">
          Pending Admin Approval
        </span>
        <h2 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
          Vendor Application Submitted
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">
          Your Vendor Partner application for <strong className="text-[#16324F]">{confirmation.businessName}</strong> has been saved for Super Admin review. We will notify you at <strong className="text-[#16324F]">{confirmation.email}</strong> once reviewed.
        </p>

        <div className="mt-5 space-y-2 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 text-left text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#64748B]">Application Reference</span>
            <span className="font-mono font-extrabold text-[#16324F]">{confirmation.applicationRef}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#64748B]">Application Status</span>
            <span className="font-bold text-[#E67420]">Pending Admin Approval</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#64748B]">Email Verification</span>
            <span className="font-semibold text-[#16324F]">
              {confirmation.verificationEmailSent
                ? 'Verification link sent — check inbox & spam'
                : 'Sign in anytime to request verification link'}
            </span>
          </div>
          {confirmation.emailResult && (
            <div className="flex items-center justify-between gap-2 border-t border-[#E5EAF0] pt-2">
              <span className="text-[#64748B]">Official Confirmation Email</span>
              <span className="font-semibold text-[#16324F]">
                {confirmation.emailResult.delivered
                  ? 'Sent by FutureZar Operations'
                  : 'Queued (Pending email provider setup)'}
              </span>
            </div>
          )}
        </div>

        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Button to="/vendor/status" variant="primary" size="lg" className="w-full sm:w-auto">
            Track Application Status
          </Button>
          <Button to="/login" variant="cta" size="lg" className="w-full sm:w-auto">
            Sign In <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="mt-4">
          <Button to="/" variant="ghost" size="sm">
            <ArrowLeft className="h-4 w-4" /> Back to Website
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="fz-auth-glass-card mx-auto w-full max-w-3xl rounded-3xl">
      <GuidedStepHeader
        badge="Vendor / Partner Onboarding"
        title="Apply as a FutureZar Vendor Partner"
        subtitle="Deploy and manage your regional workforce across enterprise AI projects. Super Admin approval is required before activation."
        steps={VENDOR_STEPS}
        currentStep={step}
        onStepClick={jumpToStep}
      />

      <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-8">
        {submitError && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Contact &amp; Account</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Enter the primary agency representative&apos;s details and credentials.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                id="vend-ownerName"
                label="Contact Person / Owner Name"
                required
                value={vendor.ownerName}
                onChange={(e) => updateField('ownerName', e.target.value)}
                error={errors.ownerName}
                placeholder="Proprietor / Director name"
              />
              <InternationalPhoneInput
                id="vend-mobile"
                label="Mobile Number"
                required
                countryCode={vendor.countryCode}
                value={vendor.nationalMobile}
                onCountryChange={handleCountryChange}
                onNumberChange={handleNationalMobileChange}
                onBlur={handleMobileBlur}
                error={errors.mobile}
              />
              <FormInput
                id="vend-email"
                label="Business Email"
                type="email"
                required
                className="sm:col-span-2"
                value={vendor.email}
                onChange={(e) => updateField('email', e.target.value)}
                error={errors.email}
                placeholder="ops@agency.in"
              />
              <PasswordField
                id="vend-password"
                label="Password"
                value={vendor.password}
                onChange={(e) => updateField('password', e.target.value)}
                onBlur={() => {
                  setTouched((prev) => ({ ...prev, password: true }));
                  const pwErr = validateStrongPassword(vendor.password, t);
                  setErrors((prev) => {
                    const next = { ...prev };
                    if (pwErr) next.password = pwErr;
                    else delete next.password;
                    return next;
                  });
                }}
                error={errors.password}
                showChecklist
                t={t}
              />
              <PasswordField
                id="vend-confirm-password"
                label="Confirm Password"
                value={vendor.confirmPassword}
                onChange={(e) => updateField('confirmPassword', e.target.value)}
                onBlur={() => {
                  setTouched((prev) => ({ ...prev, confirmPassword: true }));
                  const confirmErr = validateConfirmPassword(vendor.password, vendor.confirmPassword, t);
                  setErrors((prev) => {
                    const next = { ...prev };
                    if (confirmErr) next.confirmPassword = confirmErr;
                    else delete next.confirmPassword;
                    return next;
                  });
                }}
                error={errors.confirmPassword}
                placeholder="Re-enter password"
                t={t}
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Business &amp; Location</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Provide your registered agency name, entity type, and operating headquarters.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                id="vend-businessName"
                label="Business / Agency Name"
                required
                className="sm:col-span-2"
                value={vendor.businessName}
                onChange={(e) => updateField('businessName', e.target.value)}
                error={errors.businessName}
                placeholder="e.g., ApexField Workforce Services"
              />
              <FormSelect
                id="vend-businessType"
                label="Business Type"
                required
                placeholder="Select entity type"
                options={BUSINESS_TYPES}
                value={vendor.businessType}
                onChange={(e) => updateField('businessType', e.target.value)}
                error={errors.businessType}
              />
              <FormInput
                id="vend-gst"
                label="GST Number (Optional)"
                value={vendor.gstNumber}
                onChange={(e) => updateField('gstNumber', e.target.value.toUpperCase())}
                placeholder="15-character GSTIN (optional)"
              />
              <SearchableSelect
                id="vend-location-country"
                label="Country"
                required
                options={countrySelectOptions}
                value={vendor.locationCountryCode}
                onChange={handleLocationCountryChange}
                placeholder="Select country"
                searchPlaceholder="Search any country (India, USA, UK, UAE...)"
                error={errors.locationCountryCode}
              />
              {isOtherVendorCountry && (
                <FormInput
                  id="vend-custom-country"
                  label="Enter Country Name"
                  required
                  value={vendor.customCountry}
                  onChange={(e) => updateField('customCountry', e.target.value)}
                  error={errors.customCountry}
                  placeholder="Type your country name"
                />
              )}
              {availableLocationStates.length > 0 ? (
                <SearchableSelect
                  id="vend-state"
                  label={isIndiaVendor ? 'State' : 'State / Region'}
                  required
                  options={availableLocationStates}
                  value={vendor.state}
                  onChange={(val) => {
                    updateField('state', val);
                    if (val !== OTHER_STATE_OPTION) updateField('customState', '');
                  }}
                  placeholder={`Select state / region (${selectedLocationCountry.name})`}
                  searchPlaceholder={`Search state in ${selectedLocationCountry.name}...`}
                  error={errors.state}
                />
              ) : (
                <FormInput
                  id="vend-state"
                  label="State / Region"
                  required
                  value={vendor.state}
                  onChange={(e) => updateField('state', e.target.value)}
                  error={errors.state}
                  placeholder="State, province, or region"
                />
              )}
              {isOtherVendorState && (
                <FormInput
                  id="vend-custom-state"
                  label="Enter State / Province / Region"
                  required
                  className="sm:col-span-2"
                  value={vendor.customState}
                  onChange={(e) => updateField('customState', e.target.value)}
                  error={errors.customState}
                  placeholder={`Enter your state, province, or union territory in ${selectedLocationCountry.name}`}
                />
              )}
              <FormInput
                id="vend-city"
                label="City"
                required
                className="sm:col-span-2"
                value={vendor.city}
                onChange={(e) => updateField('city', e.target.value)}
                error={errors.city}
                placeholder="Primary operations city"
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Workforce &amp; Domain</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Share your team capacity and primary industry experience for project matching.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormSelect
                id="vend-teamSize"
                label="Team Size"
                required
                placeholder="Select workforce capacity"
                options={TEAM_SIZES}
                value={vendor.teamSize}
                onChange={(e) => updateField('teamSize', e.target.value)}
                error={errors.teamSize}
              />
              <FormSelect
                id="vend-industry"
                label="Industry Experience"
                required
                placeholder="Select primary domain"
                options={INDUSTRIES.map((i) => i.fullTitle)}
                value={vendor.industryExperience}
                onChange={(e) => updateField('industryExperience', e.target.value)}
                error={errors.industryExperience}
              />
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Review &amp; Submit Application</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Confirm all business details before submitting to FutureZar Super Admin for review.
              </p>
            </div>

            <ReviewSectionCard
              title="Contact & Account"
              onEdit={() => jumpToStep(1)}
              items={[
                { label: 'Contact Person / Owner', value: vendor.ownerName },
                { label: 'Mobile Number', value: formattedReviewPhone },
                { label: 'Business Email', value: vendor.email, fullWidth: true },
              ]}
            />

            <ReviewSectionCard
              title="Business & Location"
              onEdit={() => jumpToStep(2)}
              items={[
                { label: 'Business / Agency Name', value: vendor.businessName },
                { label: 'Business Type', value: vendor.businessType },
                { label: 'GST Number', value: vendor.gstNumber || 'Not provided' },
                { label: 'Location', value: `${vendor.city}, ${vendor.state}, ${selectedLocationCountry?.name || 'India'}` },
              ]}
            />

            <ReviewSectionCard
              title="Workforce & Domain"
              onEdit={() => jumpToStep(3)}
              items={[
                { label: 'Team Size', value: vendor.teamSize },
                { label: 'Industry Experience', value: vendor.industryExperience },
              ]}
            />

            <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/50 px-4 py-3 text-xs text-[#16324F]">
              <strong>Approval Workflow:</strong> Your Vendor account starts in <strong>Pending Admin Approval</strong>. Vendor Dashboard access unlocks only after FutureZar Super Admin approval and email verification.
            </div>

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <FormCheckbox
                id="vend-terms"
                checked={vendor.terms}
                onChange={(e) => updateField('terms', e.target.checked)}
                error={errors.terms}
                label={
                  <span className="text-xs leading-relaxed text-[#64748B]">
                    I confirm the submitted agency details are accurate and agree to FutureZar&apos;s{' '}
                    <Link to="/terms-and-conditions" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                      Terms &amp; Conditions
                    </Link>{' '}
                    and{' '}
                    <Link to="/privacy-policy" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                      Privacy Policy
                    </Link>
                    .
                  </span>
                }
              />
            </div>
          </div>
        )}

        <div className="mt-7 flex flex-col-reverse items-center justify-between gap-3 border-t border-[#E5EAF0] pt-5 sm:flex-row">
          {step > 1 ? (
            <Button type="button" variant="outline" size="md" className="w-full sm:w-auto" onClick={handleBack} disabled={submitting}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
          ) : (
            <div className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <ShieldCheck className="h-4 w-4 text-[#159BD7]" />
              <span>Reviewed by FutureZar Super Admin</span>
            </div>
          )}

          {step < 4 ? (
            <Button key="vend-next" type="button" variant="primary" size="md" className="w-full sm:w-auto" onClick={handleNext}>
              Continue <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button key="vend-submit" type="submit" variant="cta" size="lg" className="w-full sm:w-auto" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Submitting Application...
                </>
              ) : (
                <>
                  Submit Vendor Application <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
