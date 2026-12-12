import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, UserCheck, Users } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput, FormSelect } from '../../components/common/FormControls';
import CandidateRegistrationForm from '../../components/forms/CandidateRegistrationForm';
import { INDIAN_STATES, INDUSTRIES } from '../../data/mock/websiteData';
import {
  runValidators,
  validateEmail,
  validateMobile,
  validatePassword,
  validateRequired,
} from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const PUBLIC_ROLES = ['candidate', 'vendor', 'corporate'];

const ROLE_CARDS = [
  {
    id: 'candidate',
    title: 'Candidate',
    subtitle: 'Individual AI training contributors',
    icon: UserCheck,
    badge: 'Open Registration',
  },
  {
    id: 'vendor',
    title: 'Vendor',
    subtitle: 'Workforce agencies & staffing partners',
    icon: Users,
    badge: 'Partner Onboarding',
  },
  {
    id: 'corporate',
    title: 'Corporate Client',
    subtitle: 'AI labs & enterprise organizations',
    icon: Building2,
    badge: 'Enterprise Account',
  },
];

export default function RegisterPage() {
  useDocumentTitle('Register — Join FutureZar');
  const [searchParams, setSearchParams] = useSearchParams();
  const paramRole = searchParams.get('role');
  const initialRole = PUBLIC_ROLES.includes(paramRole) ? paramRole : null;

  const [role, setRole] = useState(initialRole);
  const [errors, setErrors] = useState({});
  const [submittedRole, setSubmittedRole] = useState(null);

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
    const nextParam = searchParams.get('role');
    if (nextParam && PUBLIC_ROLES.includes(nextParam)) {
      setRole(nextParam);
      setErrors({});
      setSubmittedRole(null);
    } else if (!nextParam) {
      setRole(null);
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

  const handleResetRole = () => {
    setRole(null);
    setSearchParams({});
    setErrors({});
    setSubmittedRole(null);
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
    <div className="mx-auto max-w-[1100px]">
      {/* Role Selector — Shown ONLY when no role has been selected yet */}
      {!role ? (
        <>
          <div className="text-center">
            <span className="inline-flex rounded-full border border-[#159BD7]/25 bg-[#EAF7FF] px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              FutureZar Account Onboarding
            </span>
            <h1 className="mt-3 font-display text-3xl font-extrabold text-[#16324F] sm:text-4xl">
              Select Your Role to Register
            </h1>
            <p className="mx-auto mt-2 max-w-2xl text-sm text-[#64748B]">
              Choose the account category that matches how you plan to participate in FutureZar. Staff &amp; Admin accounts sign in directly from the Login page.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {ROLE_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => handleSelectRole(card.id)}
                  className="group flex flex-col justify-between rounded-2xl border border-[#E5EAF0] bg-white p-6 text-left transition-all hover:-translate-y-0.5 hover:border-[#159BD7] hover:shadow-card"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7] group-hover:bg-[#159BD7] group-hover:text-white transition-colors">
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="rounded-full bg-[#F5F8FA] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#64748B]">
                        {card.badge}
                      </span>
                    </div>
                    <h2 className="mt-4 font-display text-lg font-bold text-[#16324F] group-hover:text-[#159BD7]">
                      {card.title}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#64748B]">{card.subtitle}</p>
                  </div>
                  <span className="mt-5 inline-flex items-center gap-1 text-xs font-semibold text-[#159BD7]">
                    Continue <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <div className="mb-4 flex items-center justify-between">
            <button
              type="button"
              onClick={handleResetRole}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B] hover:text-[#159BD7] transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Change Account Type
            </button>
            <span className="text-xs text-[#64748B]">
              Already registered?{' '}
              <Link to="/login" className="font-semibold text-[#159BD7] hover:underline">
                Sign In
              </Link>
            </span>
          </div>

          {/* Selected Role Registration Form */}
          {role === 'candidate' ? (
            <CandidateRegistrationForm />
          ) : (
            <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-8 shadow-card">
              {submittedRole ? (
                <div className="py-10 text-center">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                    <CheckCircle2 className="h-7 w-7" />
                  </div>
                  <h2 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
                    {activeMeta?.title} Onboarding Request Validated
                  </h2>
                  <p className="mx-auto mt-2 max-w-lg text-sm text-[#64748B]">
                    Your details passed form validation. Partner &amp; enterprise account provisioning is completed by FutureZar Operations—please email{' '}
                    <a href="mailto:partners@futurezar.ai" className="font-semibold text-[#159BD7] underline">
                      partners@futurezar.ai
                    </a>{' '}
                    to finalize onboarding and receive portal credentials.
                  </p>
                  <div className="mt-6 flex flex-wrap justify-center gap-3">
                    <Button to="/login" variant="cta" size="lg">
                      Sign In to Existing Account <ArrowRight className="h-4 w-4" />
                    </Button>
                    <Button variant="outline" size="lg" onClick={() => setSubmittedRole(null)}>
                      Edit Form Again
                    </Button>
                  </div>
                </div>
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
              <span className="text-xs text-[#64748B]">Our partner onboarding team reviews every vendor application.</span>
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
              <span className="text-xs text-[#64748B]">Our enterprise team reviews every corporate client request.</span>
              <Button type="submit" variant="cta" size="lg">
                Submit Corporate Account Request <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </form>
        )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
