import React, { useState } from 'react';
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
import { FormCheckbox, FormInput, FormSelect, FormTextarea } from '../common/FormControls';
import {
  GuidedStepHeader,
  PasswordField,
  ReviewSectionCard,
} from '../auth/GuidedStepHeader';
import { INDUSTRIES } from '../../data/mock/websiteData';
import {
  runValidators,
  validateConfirmPassword,
  validateEmail,
  validateMobile,
  validatePassword,
  validateRequired,
} from '../../utils/validation';
import { mapAuthError } from '../../lib/firebaseAuth';
import { submitCorporateApplication } from '../../services/corporateApplicationService';

const COMPANY_SIZES = [
  '1 – 50 Employees',
  '51 – 250 Employees',
  '251 – 1,000 Employees',
  '1,000+ Enterprise',
];

const CLIENT_STEPS = [
  { id: 'contact', title: 'Account Info', shortTitle: 'Account' },
  { id: 'company', title: 'Organization', shortTitle: 'Organization' },
  { id: 'scope', title: 'Location & Scope', shortTitle: 'Scope' },
  { id: 'review', title: 'Review', shortTitle: 'Review' },
];

export default function CorporateRegistrationForm() {
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState(null);

  const [client, setClient] = useState({
    contactPerson: '',
    businessEmail: '',
    mobile: '',
    password: '',
    confirmPassword: '',
    companyName: '',
    industry: '',
    companySize: '',
    location: '',
    projectSummary: '',
    terms: false,
  });

  const updateField = (key, value) => {
    setClient((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const validateStep = (targetStep) => {
    if (targetStep === 1) {
      return runValidators({
        contactPerson: validateRequired(client.contactPerson, 'Contact Person Name'),
        businessEmail: validateEmail(client.businessEmail),
        mobile: validateMobile(client.mobile),
        password: validatePassword(client.password),
        confirmPassword: validateConfirmPassword(client.password, client.confirmPassword),
      });
    }
    if (targetStep === 2) {
      return runValidators({
        companyName: validateRequired(client.companyName, 'Company / Organization Name'),
        industry: validateRequired(client.industry, 'Industry'),
        companySize: validateRequired(client.companySize, 'Company Size'),
      });
    }
    if (targetStep === 3) {
      return runValidators({
        location: validateRequired(client.location, 'Primary Location'),
      });
    }
    return runValidators({
      terms: client.terms ? '' : 'Please accept the Terms & Conditions and Privacy Policy to submit.',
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
      if (
        allErrs.contactPerson ||
        allErrs.businessEmail ||
        allErrs.mobile ||
        allErrs.password ||
        allErrs.confirmPassword
      ) {
        setStep(1);
      } else if (allErrs.companyName || allErrs.industry || allErrs.companySize) {
        setStep(2);
      } else if (allErrs.location) {
        setStep(3);
      }
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitCorporateApplication(client);
      setConfirmation({
        applicationRef: result.applicationRef,
        companyName: client.companyName.trim(),
        businessEmail: client.businessEmail.trim().toLowerCase(),
        verificationEmailSent: result.verificationEmailSent,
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
          Client Application Submitted
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-[#64748B]">
          Your enterprise Client application for <strong className="text-[#16324F]">{confirmation.companyName}</strong> has been created and saved for FutureZar Super Admin review. Please verify your business email (<strong className="text-[#16324F]">{confirmation.businessEmail}</strong>) to prepare your account for activation.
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
        </div>

        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Button to="/corporate/status" variant="primary" size="lg" className="w-full sm:w-auto">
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
    <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-3xl border border-[#E5EAF0] bg-white shadow-card">
      <GuidedStepHeader
        badge="Client Onboarding"
        title="Create Your Enterprise Client Account"
        subtitle="Commission managed real-world AI datasets and monitor workforce delivery. Every client account is reviewed by FutureZar Super Admin."
        steps={CLIENT_STEPS}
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
                Enter your primary business contact and login credentials.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                id="corp-contactPerson"
                label="Contact Person Name"
                required
                value={client.contactPerson}
                onChange={(e) => updateField('contactPerson', e.target.value)}
                error={errors.contactPerson}
                placeholder="Full name"
              />
              <FormInput
                id="corp-mobile"
                label="Mobile Number"
                type="tel"
                inputMode="numeric"
                required
                value={client.mobile}
                onChange={(e) => updateField('mobile', e.target.value)}
                error={errors.mobile}
                placeholder="10-digit mobile number"
              />
              <FormInput
                id="corp-email"
                label="Business Email"
                type="email"
                required
                className="sm:col-span-2"
                value={client.businessEmail}
                onChange={(e) => updateField('businessEmail', e.target.value)}
                error={errors.businessEmail}
                placeholder="name@company.com"
              />
              <PasswordField
                id="corp-password"
                label="Password"
                value={client.password}
                onChange={(e) => updateField('password', e.target.value)}
                error={errors.password}
                showStrength
              />
              <PasswordField
                id="corp-confirm-password"
                label="Confirm Password"
                value={client.confirmPassword}
                onChange={(e) => updateField('confirmPassword', e.target.value)}
                error={errors.confirmPassword}
                placeholder="Re-enter password"
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Organization Details</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Tell us about your company and AI domain.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                id="corp-companyName"
                label="Company / Organization Name"
                required
                className="sm:col-span-2"
                value={client.companyName}
                onChange={(e) => updateField('companyName', e.target.value)}
                error={errors.companyName}
                placeholder="e.g., Kinetix Robotics Labs"
              />
              <FormSelect
                id="corp-industry"
                label="Industry"
                required
                placeholder="Select industry"
                options={['Robotics & Embodied AI', ...INDUSTRIES.map((i) => i.fullTitle)]}
                value={client.industry}
                onChange={(e) => updateField('industry', e.target.value)}
                error={errors.industry}
              />
              <FormSelect
                id="corp-companySize"
                label="Company Size"
                required
                placeholder="Select organization size"
                options={COMPANY_SIZES}
                value={client.companySize}
                onChange={(e) => updateField('companySize', e.target.value)}
                error={errors.companySize}
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Location &amp; Project Scope</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Share your headquarters location and an optional summary of your data or workforce requirements.
              </p>
            </div>
            <div className="space-y-4">
              <FormInput
                id="corp-location"
                label="Headquarters / Primary Location"
                required
                value={client.location}
                onChange={(e) => updateField('location', e.target.value)}
                error={errors.location}
                placeholder="e.g., Bengaluru, Karnataka / San Francisco, USA"
              />
              <FormTextarea
                id="corp-projectSummary"
                label="Initial Dataset or Workforce Scope (Optional)"
                rows={3}
                value={client.projectSummary}
                onChange={(e) => updateField('projectSummary', e.target.value)}
                placeholder="Briefly describe the AI training scenarios, target regions, or data modalities you plan to explore..."
              />
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Review &amp; Submit Application</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Confirm your organization details before submitting for FutureZar enterprise review.
              </p>
            </div>

            <ReviewSectionCard
              title="Contact & Account"
              onEdit={() => jumpToStep(1)}
              items={[
                { label: 'Contact Person', value: client.contactPerson },
                { label: 'Mobile Number', value: client.mobile },
                { label: 'Business Email', value: client.businessEmail, fullWidth: true },
              ]}
            />

            <ReviewSectionCard
              title="Organization"
              onEdit={() => jumpToStep(2)}
              items={[
                { label: 'Company Name', value: client.companyName },
                { label: 'Industry', value: client.industry },
                { label: 'Company Size', value: client.companySize },
              ]}
            />

            <ReviewSectionCard
              title="Location & Scope"
              onEdit={() => jumpToStep(3)}
              items={[
                { label: 'Primary Location', value: client.location },
                { label: 'Project Scope', value: client.projectSummary || 'Not specified', fullWidth: true },
              ]}
            />

            <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/50 px-4 py-3 text-xs text-[#16324F]">
              <strong>Approval Workflow:</strong> Your Client account remains in <strong>Pending Admin Approval</strong> until reviewed by FutureZar Super Admin and verified via your business email.
            </div>

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <FormCheckbox
                id="corp-terms"
                checked={client.terms}
                onChange={(e) => updateField('terms', e.target.checked)}
                error={errors.terms}
                label={
                  <span className="text-xs leading-relaxed text-[#64748B]">
                    I confirm I am authorized to apply on behalf of my organization and agree to FutureZar&apos;s{' '}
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
              <span>Enterprise review by FutureZar Super Admin</span>
            </div>
          )}

          {step < 4 ? (
            <Button key="corp-next" type="button" variant="primary" size="md" className="w-full sm:w-auto" onClick={handleNext}>
              Continue <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button key="corp-submit" type="submit" variant="cta" size="lg" className="w-full sm:w-auto" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Submitting Application...
                </>
              ) : (
                <>
                  Submit Client Application <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
