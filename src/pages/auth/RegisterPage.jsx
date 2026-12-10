import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Building2, CheckCircle2, Lock, ShieldCheck, UserCheck, Users } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../../components/common/FormControls';
import { INDIAN_STATES, INDUSTRIES } from '../../data/mock/websiteData';
import {
  runValidators,
  validateEmail,
  validateMobile,
  validatePassword,
  validatePin,
  validateRequired,
} from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const ROLE_CARDS = [
  {
    id: 'candidate',
    title: 'Candidate',
    subtitle: 'Individual AI training contributors',
    icon: UserCheck,
    badge: 'Open Registration',
    dashboardTo: '/candidate/dashboard',
  },
  {
    id: 'vendor',
    title: 'Vendor',
    subtitle: 'Workforce agencies & staffing partners',
    icon: Users,
    badge: 'Partner Onboarding',
    dashboardTo: '/vendor/dashboard',
  },
  {
    id: 'corporate',
    title: 'Corporate Client',
    subtitle: 'AI labs & enterprise organizations',
    icon: Building2,
    badge: 'Enterprise Account',
    dashboardTo: '/corporate/dashboard',
  },
  {
    id: 'management',
    title: 'Management',
    subtitle: 'Internal operations demo preview only',
    icon: ShieldCheck,
    badge: 'Demo Preview Only',
    dashboardTo: '/management/dashboard',
  },
];

export default function RegisterPage() {
  useDocumentTitle('Register — Join FutureZar');
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRole = ['candidate', 'vendor', 'corporate', 'management'].includes(searchParams.get('role'))
    ? searchParams.get('role')
    : 'candidate';

  const [role, setRole] = useState(initialRole);
  const [errors, setErrors] = useState({});
  const [submittedRole, setSubmittedRole] = useState(null);

  // Candidate Form State
  const [candidate, setCandidate] = useState({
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
  });

  // Vendor Form State
  const [vendor, setVendor] = useState({
    businessName: '',
    ownerName: '',
    email: '',
    mobile: '',
    businessType: '',
    gstNumber: '',
    state: '',
    city: '',
    teamSize: '',
    industryExperience: '',
    password: '',
  });

  // Corporate Form State
  const [corporate, setCorporate] = useState({
    companyName: '',
    contactPerson: '',
    businessEmail: '',
    mobile: '',
    industry: '',
    companySize: '',
    location: '',
    password: '',
  });

  useEffect(() => {
    const paramRole = searchParams.get('role');
    if (paramRole && ['candidate', 'vendor', 'corporate', 'management'].includes(paramRole)) {
      setRole(paramRole);
      setErrors({});
      setSubmittedRole(null);
    }
  }, [searchParams]);

  const handleSelectRole = (nextRole) => {
    setRole(nextRole);
    setSearchParams({ role: nextRole });
    setErrors({});
    setSubmittedRole(null);
  };

  const submitCandidate = (e) => {
    e.preventDefault();
    const errs = runValidators({
      fullName: validateRequired(candidate.fullName, 'Full Name'),
      email: validateEmail(candidate.email),
      mobile: validateMobile(candidate.mobile),
      password: validatePassword(candidate.password),
      state: validateRequired(candidate.state, 'State'),
      city: validateRequired(candidate.city, 'City'),
      pinCode: validatePin(candidate.pinCode),
      education: validateRequired(candidate.education, 'Education'),
      workPreference: validateRequired(candidate.workPreference, 'Work Preference'),
      preferredIndustry: validateRequired(candidate.preferredIndustry, 'Preferred Industry'),
      terms: candidate.terms ? '' : 'Please accept the Terms & Conditions to continue.',
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) setSubmittedRole('candidate');
  };

  const submitVendor = (e) => {
    e.preventDefault();
    const errs = runValidators({
      businessName: validateRequired(vendor.businessName, 'Business / Company Name'),
      ownerName: validateRequired(vendor.ownerName, 'Owner Name'),
      email: validateEmail(vendor.email),
      mobile: validateMobile(vendor.mobile),
      businessType: validateRequired(vendor.businessType, 'Business Type'),
      state: validateRequired(vendor.state, 'State'),
      city: validateRequired(vendor.city, 'City'),
      teamSize: validateRequired(vendor.teamSize, 'Team Size'),
      industryExperience: validateRequired(vendor.industryExperience, 'Industry Experience'),
      password: validatePassword(vendor.password),
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) setSubmittedRole('vendor');
  };

  const submitCorporate = (e) => {
    e.preventDefault();
    const errs = runValidators({
      companyName: validateRequired(corporate.companyName, 'Company Name'),
      contactPerson: validateRequired(corporate.contactPerson, 'Contact Person'),
      businessEmail: validateEmail(corporate.businessEmail),
      mobile: validateMobile(corporate.mobile),
      industry: validateRequired(corporate.industry, 'Industry'),
      companySize: validateRequired(corporate.companySize, 'Company Size'),
      location: validateRequired(corporate.location, 'Location'),
      password: validatePassword(corporate.password),
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) setSubmittedRole('corporate');
  };

  const activeMeta = ROLE_CARDS.find((r) => r.id === role);

  return (
    <div className="mx-auto max-w-5xl">
      <div className="text-center">
        <span className="inline-flex rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
          FutureZar Account Onboarding (Frontend Demo)
        </span>
        <h1 className="mt-3 font-display text-3xl font-extrabold text-[#16324F] sm:text-4xl">
          Select Your Role to Register
        </h1>
        <p className="mx-auto mt-2 max-w-2xl text-sm text-[#64748B]">
          Choose the account category that matches how you plan to participate in FutureZar. No live OTP, KYC, or server storage is executed in Phase 1.
        </p>
      </div>

      {/* Four Role Selection Cards */}
      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {ROLE_CARDS.map((card) => {
          const Icon = card.icon;
          const isSelected = role === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => handleSelectRole(card.id)}
              className={`flex flex-col justify-between rounded-2xl border p-5 text-left transition-all ${
                isSelected
                  ? 'border-[#159BD7] bg-[#EAF7FF]/60 ring-2 ring-[#159BD7]/25 shadow-card'
                  : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/50 hover:shadow-card'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                      isSelected ? 'bg-[#159BD7] text-white' : 'bg-[#F5F8FA] text-[#16324F]'
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                      card.id === 'management'
                        ? 'bg-amber-50 text-amber-700'
                        : isSelected
                          ? 'bg-[#159BD7] text-white'
                          : 'bg-[#F5F8FA] text-[#64748B]'
                    }`}
                  >
                    {card.badge}
                  </span>
                </div>
                <h2 className="mt-4 font-display text-base font-bold text-[#16324F]">{card.title}</h2>
                <p className="mt-1 text-xs text-[#64748B]">{card.subtitle}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Form Panel */}
      <div className="mt-8 rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
        {submittedRole ? (
          <div className="py-10 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
              Demo {activeMeta?.title} Registration Submitted
            </h2>
            <p className="mx-auto mt-2 max-w-lg text-sm text-[#64748B]">
              All required form fields passed frontend validation. Because this is Phase 1 (frontend-only), no user account has been created on a backend server. You can preview the corresponding role dashboard now.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Button to={activeMeta?.dashboardTo || '/'} variant="cta" size="lg">
                Preview {activeMeta?.title} Dashboard <ArrowRight className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="lg" onClick={() => setSubmittedRole(null)}>
                Edit Form Again
              </Button>
            </div>
          </div>
        ) : role === 'management' ? (
          <div className="mx-auto max-w-2xl py-8 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#16324F] text-white">
              <Lock className="h-7 w-7" />
            </div>
            <h2 className="mt-5 font-display text-2xl font-extrabold text-[#16324F]">
              Management / Internal Admin Access
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
              Public self-registration is strictly disabled for FutureZar Management accounts. Internal operations, QA leads, and finance administrators are provisioned by enterprise IT administrators in production.
            </p>
            <div className="mt-6 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-5 text-left text-xs text-[#64748B]">
              <strong className="text-[#16324F]">Phase 1 Reviewer Preview:</strong> You can inspect the complete Management / Admin command center with mock data, interactive tables, KPIs, and analytics charts using the demo button below.
            </div>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <Button to="/management/dashboard" variant="cta" size="lg">
                Launch Management Dashboard Preview <ArrowRight className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="lg" onClick={() => handleSelectRole('candidate')}>
                Switch to Candidate Signup
              </Button>
            </div>
          </div>
        ) : role === 'candidate' ? (
          <form onSubmit={submitCandidate} className="space-y-5">
            <div className="border-b border-[#E5EAF0] pb-4">
              <h2 className="font-display text-xl font-bold text-[#16324F]">Candidate Registration Form</h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Register to discover flexible home-based and field AI training projects. Participation is project-based and subject to eligibility and quality review.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                label="Full Name"
                required
                value={candidate.fullName}
                onChange={(e) => setCandidate({ ...candidate, fullName: e.target.value })}
                error={errors.fullName}
                placeholder="e.g., Aarav Kulkarni"
              />
              <FormInput
                label="Email Address"
                type="email"
                required
                value={candidate.email}
                onChange={(e) => setCandidate({ ...candidate, email: e.target.value })}
                error={errors.email}
                placeholder="aarav@example.in"
              />
              <FormInput
                label="Mobile Number"
                required
                value={candidate.mobile}
                onChange={(e) => setCandidate({ ...candidate, mobile: e.target.value })}
                error={errors.mobile}
                placeholder="10-digit mobile number"
              />
              <FormInput
                label="Password"
                type="password"
                required
                value={candidate.password}
                onChange={(e) => setCandidate({ ...candidate, password: e.target.value })}
                error={errors.password}
                placeholder="Minimum 8 characters"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormSelect
                label="State"
                required
                placeholder="Select state"
                options={INDIAN_STATES}
                value={candidate.state}
                onChange={(e) => setCandidate({ ...candidate, state: e.target.value })}
                error={errors.state}
              />
              <FormInput
                label="City"
                required
                value={candidate.city}
                onChange={(e) => setCandidate({ ...candidate, city: e.target.value })}
                error={errors.city}
                placeholder="e.g., Pune"
              />
              <FormInput
                label="PIN Code"
                required
                maxLength={6}
                value={candidate.pinCode}
                onChange={(e) => setCandidate({ ...candidate, pinCode: e.target.value })}
                error={errors.pinCode}
                placeholder="6-digit PIN"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <FormSelect
                label="Education"
                required
                placeholder="Select qualification"
                options={['12th Pass / Higher Secondary', 'ITI / Diploma', 'Graduate (B.A / B.Sc / B.Com / B.Tech)', 'Postgraduate & Above']}
                value={candidate.education}
                onChange={(e) => setCandidate({ ...candidate, education: e.target.value })}
                error={errors.education}
              />
              <FormSelect
                label="Work Preference"
                required
                placeholder="Select mode"
                options={['Work From Home / Remote', 'On-Site Field Projects', 'Hybrid (Both Home & Field)']}
                value={candidate.workPreference}
                onChange={(e) => setCandidate({ ...candidate, workPreference: e.target.value })}
                error={errors.workPreference}
              />
              <FormSelect
                label="Preferred Industry"
                required
                placeholder="Select industry"
                options={INDUSTRIES.map((i) => i.fullTitle)}
                value={candidate.preferredIndustry}
                onChange={(e) => setCandidate({ ...candidate, preferredIndustry: e.target.value })}
                error={errors.preferredIndustry}
              />
            </div>

            <FormCheckbox
              id="candidate-terms"
              checked={candidate.terms}
              onChange={(e) => setCandidate({ ...candidate, terms: e.target.checked })}
              error={errors.terms}
              label={
                <>
                  I agree to the{' '}
                  <Link to="/terms-and-conditions" className="font-semibold text-[#159BD7] hover:underline">
                    Terms & Conditions
                  </Link>{' '}
                  and{' '}
                  <Link to="/privacy-policy" className="font-semibold text-[#159BD7] hover:underline">
                    Privacy Policy
                  </Link>
                  , and understand opportunities are project-based.
                </>
              }
            />

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <span className="text-xs text-[#64748B]">
                Already registered?{' '}
                <Link to="/login" className="font-semibold text-[#159BD7] hover:underline">
                  Login here
                </Link>
              </span>
              <Button type="submit" variant="cta" size="lg">
                Submit Demo Registration <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </form>
        ) : role === 'vendor' ? (
          <form onSubmit={submitVendor} className="space-y-5">
            <div className="border-b border-[#E5EAF0] pb-4">
              <h2 className="font-display text-xl font-bold text-[#16324F]">Vendor Partner Registration Form</h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Apply to manage multi-worker teams across FutureZar’s industrial, logistics, retail, and enterprise AI projects.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                label="Business / Company Name"
                required
                value={vendor.businessName}
                onChange={(e) => setVendor({ ...vendor, businessName: e.target.value })}
                error={errors.businessName}
                placeholder="e.g., ApexField Workforce Services"
              />
              <FormInput
                label="Owner Name"
                required
                value={vendor.ownerName}
                onChange={(e) => setVendor({ ...vendor, ownerName: e.target.value })}
                error={errors.ownerName}
                placeholder="Proprietor / Director name"
              />
              <FormInput
                label="Business Email"
                type="email"
                required
                value={vendor.email}
                onChange={(e) => setVendor({ ...vendor, email: e.target.value })}
                error={errors.email}
                placeholder="ops@agency.in"
              />
              <FormInput
                label="Mobile Number"
                required
                value={vendor.mobile}
                onChange={(e) => setVendor({ ...vendor, mobile: e.target.value })}
                error={errors.mobile}
                placeholder="10-digit mobile number"
              />
              <FormSelect
                label="Business Type"
                required
                placeholder="Select entity type"
                options={['Proprietorship', 'Partnership Firm', 'LLP', 'Private Limited Company']}
                value={vendor.businessType}
                onChange={(e) => setVendor({ ...vendor, businessType: e.target.value })}
                error={errors.businessType}
              />
              <FormInput
                label="GST Number (Optional)"
                value={vendor.gstNumber}
                onChange={(e) => setVendor({ ...vendor, gstNumber: e.target.value })}
                placeholder="15-character GSTIN (optional)"
              />
              <FormSelect
                label="State"
                required
                placeholder="Select state"
                options={INDIAN_STATES}
                value={vendor.state}
                onChange={(e) => setVendor({ ...vendor, state: e.target.value })}
                error={errors.state}
              />
              <FormInput
                label="City"
                required
                value={vendor.city}
                onChange={(e) => setVendor({ ...vendor, city: e.target.value })}
                error={errors.city}
                placeholder="Primary operations city"
              />
              <FormSelect
                label="Team Size"
                required
                placeholder="Select workforce capacity"
                options={['10 – 25 Workers', '26 – 75 Workers', '76 – 200 Workers', '200+ Workers']}
                value={vendor.teamSize}
                onChange={(e) => setVendor({ ...vendor, teamSize: e.target.value })}
                error={errors.teamSize}
              />
              <FormSelect
                label="Industry Experience"
                required
                placeholder="Select primary domain"
                options={INDUSTRIES.map((i) => i.fullTitle)}
                value={vendor.industryExperience}
                onChange={(e) => setVendor({ ...vendor, industryExperience: e.target.value })}
                error={errors.industryExperience}
              />
              <FormInput
                label="Password"
                type="password"
                required
                className="sm:col-span-2"
                value={vendor.password}
                onChange={(e) => setVendor({ ...vendor, password: e.target.value })}
                error={errors.password}
                placeholder="Minimum 8 characters"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <span className="text-xs text-[#64748B]">Frontend demo submission — no live KYC check.</span>
              <Button type="submit" variant="cta" size="lg">
                Submit Vendor Application <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={submitCorporate} className="space-y-5">
            <div className="border-b border-[#E5EAF0] pb-4">
              <h2 className="font-display text-xl font-bold text-[#16324F]">Corporate Client Registration Form</h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Create a corporate account to submit AI training projects and oversee workforce allocation and QA reports.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                label="Company Name"
                required
                value={corporate.companyName}
                onChange={(e) => setCorporate({ ...corporate, companyName: e.target.value })}
                error={errors.companyName}
                placeholder="e.g., Kinetix Robotics Labs"
              />
              <FormInput
                label="Contact Person"
                required
                value={corporate.contactPerson}
                onChange={(e) => setCorporate({ ...corporate, contactPerson: e.target.value })}
                error={errors.contactPerson}
                placeholder="Full name"
              />
              <FormInput
                label="Business Email"
                type="email"
                required
                value={corporate.businessEmail}
                onChange={(e) => setCorporate({ ...corporate, businessEmail: e.target.value })}
                error={errors.businessEmail}
                placeholder="name@company.com"
              />
              <FormInput
                label="Mobile Number"
                required
                value={corporate.mobile}
                onChange={(e) => setCorporate({ ...corporate, mobile: e.target.value })}
                error={errors.mobile}
                placeholder="10-digit mobile number"
              />
              <FormSelect
                label="Industry"
                required
                placeholder="Select industry"
                options={['Robotics & Embodied AI', ...INDUSTRIES.map((i) => i.fullTitle)]}
                value={corporate.industry}
                onChange={(e) => setCorporate({ ...corporate, industry: e.target.value })}
                error={errors.industry}
              />
              <FormSelect
                label="Company Size"
                required
                placeholder="Select size"
                options={['1 – 50 Employees', '51 – 250 Employees', '251 – 1,000 Employees', '1,000+ Enterprise']}
                value={corporate.companySize}
                onChange={(e) => setCorporate({ ...corporate, companySize: e.target.value })}
                error={errors.companySize}
              />
              <FormInput
                label="Location"
                required
                value={corporate.location}
                onChange={(e) => setCorporate({ ...corporate, location: e.target.value })}
                error={errors.location}
                placeholder="City, State / Country"
              />
              <FormInput
                label="Password"
                type="password"
                required
                value={corporate.password}
                onChange={(e) => setCorporate({ ...corporate, password: e.target.value })}
                error={errors.password}
                placeholder="Minimum 8 characters"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
              <span className="text-xs text-[#64748B]">Frontend demo validation only.</span>
              <Button type="submit" variant="cta" size="lg">
                Create Corporate Demo Account <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
