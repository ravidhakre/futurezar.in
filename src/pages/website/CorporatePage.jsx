import React, { useState } from 'react';
import { ArrowRight, Building2, CheckCircle2, ClipboardCheck, ShieldCheck, Users } from 'lucide-react';
import Button from '../../components/common/Button';
import { FormInput, FormSelect, FormTextarea } from '../../components/common/FormControls';
import { INDUSTRIES } from '../../data/mock/websiteData';
import { runValidators, validateEmail, validateMobile, validateRequired } from '../../utils/validation';
import { PUBLIC_CONTACT_EMAIL } from '../../config/publicSiteConfig';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function CorporatePage() {
  useDocumentTitle('Corporate Solutions');
  const [form, setForm] = useState({
    companyName: '',
    contactPerson: '',
    businessEmail: '',
    mobile: '',
    industry: '',
    workMode: '',
    requiredWorkers: '',
    timeline: '',
    projectBrief: '',
  });
  const [errors, setErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = runValidators({
      companyName: validateRequired(form.companyName, 'Company Name'),
      contactPerson: validateRequired(form.contactPerson, 'Contact Person'),
      businessEmail: validateEmail(form.businessEmail),
      mobile: validateMobile(form.mobile),
      industry: validateRequired(form.industry, 'Target Industry'),
      workMode: validateRequired(form.workMode, 'Work Mode'),
      projectBrief: validateRequired(form.projectBrief, 'Project Requirement Details'),
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      setSubmitted(true);
    }
  };

  return (
    <div>
      {/* Hero */}
      <section className="border-b border-[#E5EAF0] bg-[#16324F] py-16 text-white sm:py-20">
        <div className="container-fz grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#EAF7FF]">
              <Building2 className="h-3.5 w-3.5 text-[#159BD7]" /> Corporate AI Operations
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight sm:text-5xl">
              Scale Your Real-World AI Training Operations with Managed Precision.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-slate-200 sm:text-lg">
              Commission structured human activity capture, on-site workflow demonstrations, and robotics training datasets managed end-to-end by FutureZar’s operations and QA teams.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Button href="#project-enquiry" variant="cta" size="lg">
                Submit Project Requirement <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/corporate/dashboard" variant="outlineLight" size="lg">
                Preview Corporate Portal
              </Button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-white/15 bg-white/10 p-6 backdrop-blur-sm space-y-4">
              {[
                { icon: ClipboardCheck, title: 'Custom SOP & Calibration', desc: 'Define camera framing, task edge-cases, and acceptance rubrics prior to scale.' },
                { icon: Users, title: 'Hybrid Workforce Mobilization', desc: 'Combine home-based contributors and regional vendor teams across target Indian cities.' },
                { icon: ShieldCheck, title: 'Multi-Tier Quality Assurance', desc: 'Audit pass rates, shift attendance, and batch progress inside your Corporate Dashboard.' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/5 p-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#159BD7] text-white">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="font-display text-sm font-bold text-white">{item.title}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">{item.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Enquiry Form */}
      <section id="project-enquiry" className="section-padding bg-[#F5F8FA]">
        <div className="container-fz max-w-4xl">
          <div className="rounded-3xl border border-[#E5EAF0] bg-white p-6 sm:p-10 shadow-card">
            {submitted ? (
              <div className="py-10 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-7 w-7" />
                </div>
                <h2 className="mt-4 font-display text-2xl font-bold text-[#16324F]">
                  Corporate Project Enquiry Logged (Demo)
                </h2>
                <p className="mx-auto mt-2 max-w-lg text-sm text-[#64748B]">
                  Thank you, <strong>{form.contactPerson}</strong> from <strong>{form.companyName}</strong>. Your{' '}
                  <strong>{form.industry}</strong> scoping brief has been validated in this frontend preview.
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  <Button to="/corporate/dashboard" variant="primary">
                    Explore Corporate Dashboard
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSubmitted(false);
                      setForm({
                        companyName: '',
                        contactPerson: '',
                        businessEmail: '',
                        mobile: '',
                        industry: '',
                        workMode: '',
                        requiredWorkers: '',
                        timeline: '',
                        projectBrief: '',
                      });
                    }}
                  >
                    Submit Another Brief
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <span className="inline-flex rounded-full bg-[#EAF7FF] px-3 py-1 text-xs font-semibold text-[#159BD7]">
                  Enterprise Project Scoping
                </span>
                <h2 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
                  Submit a Corporate Project Requirement
                </h2>
                <p className="mt-2 text-sm text-[#64748B]">
                  Provide an outline of your target environment, workforce needs, and desired milestones.
                </p>

                <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormInput
                      label="Company Name"
                      required
                      value={form.companyName}
                      onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                      error={errors.companyName}
                      placeholder="e.g., Kinetix Robotics Pvt. Ltd."
                    />
                    <FormInput
                      label="Contact Person"
                      required
                      value={form.contactPerson}
                      onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                      error={errors.contactPerson}
                      placeholder="Full name & title"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormInput
                      label="Business Email"
                      type="email"
                      required
                      value={form.businessEmail}
                      onChange={(e) => setForm({ ...form, businessEmail: e.target.value })}
                      error={errors.businessEmail}
                      placeholder="name@company.com"
                    />
                    <FormInput
                      label="Mobile Number"
                      required
                      value={form.mobile}
                      onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                      error={errors.mobile}
                      placeholder="10-digit mobile number"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormSelect
                      label="Target Industry"
                      required
                      placeholder="Select industry"
                      options={INDUSTRIES.map((i) => i.fullTitle)}
                      value={form.industry}
                      onChange={(e) => setForm({ ...form, industry: e.target.value })}
                      error={errors.industry}
                    />
                    <FormSelect
                      label="Preferred Work Mode"
                      required
                      placeholder="Select work mode"
                      options={['Work From Home / Remote', 'On-Site Partner Facility', 'Field-Based Multi-Site', 'Hybrid']}
                      value={form.workMode}
                      onChange={(e) => setForm({ ...form, workMode: e.target.value })}
                      error={errors.workMode}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormInput
                      label="Estimated Workforce Needed"
                      value={form.requiredWorkers}
                      onChange={(e) => setForm({ ...form, requiredWorkers: e.target.value })}
                      placeholder="e.g., 25–100 contributors"
                    />
                    <FormInput
                      label="Target Timeline"
                      value={form.timeline}
                      onChange={(e) => setForm({ ...form, timeline: e.target.value })}
                      placeholder="e.g., Q1 2027 (6 Weeks)"
                    />
                  </div>

                  <FormTextarea
                    label="Project Requirement Details"
                    required
                    rows={5}
                    value={form.projectBrief}
                    onChange={(e) => setForm({ ...form, projectBrief: e.target.value })}
                    error={errors.projectBrief}
                    placeholder="Describe activity types, data format, city preferences, QA expectations, and special requirements..."
                  />

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                    <span className="text-xs text-[#64748B]">
                      Enterprise inquiries are also welcomed directly at{' '}
                      <a href={`mailto:${PUBLIC_CONTACT_EMAIL}`} className="font-semibold text-[#159BD7] hover:underline">
                        {PUBLIC_CONTACT_EMAIL}
                      </a>
                      .
                    </span>
                    <Button type="submit" variant="cta" size="lg">
                      Submit Project Requirement <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
