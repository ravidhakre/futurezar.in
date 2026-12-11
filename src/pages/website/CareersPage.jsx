import React, { useState } from 'react';
import { Briefcase, CheckCircle2, Clock, MapPin, Send } from 'lucide-react';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormInput, FormTextarea } from '../../components/common/FormControls';
import { CAREER_OPENINGS } from '../../data/mock/websiteData';
import { runValidators, validateEmail, validateMobile, validateRequired } from '../../utils/validation';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

export default function CareersPage() {
  useDocumentTitle('Careers at FutureZar');
  const [department, setDepartment] = useState('All');
  const [selectedJob, setSelectedJob] = useState(null);
  const [form, setForm] = useState({ fullName: '', email: '', mobile: '', portfolio: '', note: '' });
  const [errors, setErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const departments = ['All', ...Array.from(new Set(CAREER_OPENINGS.map((j) => j.department)))];
  const filteredJobs =
    department === 'All' ? CAREER_OPENINGS : CAREER_OPENINGS.filter((j) => j.department === department);

  const openApplyModal = (job) => {
    setSelectedJob(job);
    setSubmitted(false);
    setErrors({});
    setForm({ fullName: '', email: '', mobile: '', portfolio: '', note: '' });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = runValidators({
      fullName: validateRequired(form.fullName, 'Full Name'),
      email: validateEmail(form.email),
      mobile: validateMobile(form.mobile),
      note: validateRequired(form.note, 'Brief background note'),
    });
    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      setSubmitted(true);
    }
  };

  return (
    <div>
      <section className="border-b border-[#E5EAF0] bg-[#EAF7FF] py-16 sm:py-20">
        <div className="container-fz">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#159BD7]/25 bg-white px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#159BD7]">
              <Briefcase className="h-3.5 w-3.5" /> Careers at FutureZar
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-[#16324F] sm:text-5xl">
              Build the Operational Backbone for Real-World AI.
            </h1>
            <p className="mt-5 text-base leading-relaxed text-[#64748B] sm:text-lg">
              Join our internal operations, quality assurance, vendor growth, and software engineering teams shaping the next generation of physical AI workforce systems.
            </p>
            <div className="mt-6 rounded-2xl border border-[#159BD7]/20 bg-white px-5 py-4 text-sm text-[#16324F]">
              Looking for flexible, project-based AI activity training tasks instead of a corporate staff role?{' '}
              <Button to="/register?role=candidate" variant="soft" size="sm" className="ml-0 mt-2 sm:ml-2 sm:mt-0">
                Register as a Candidate
              </Button>
            </div>
          </div>
        </div>
      </section>

      <section className="section-padding bg-white">
        <div className="container-fz">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-2xl font-extrabold text-[#16324F]">Open Internal Roles (Sample)</h2>
            <div className="flex flex-wrap gap-2">
              {departments.map((dept) => (
                <button
                  key={dept}
                  type="button"
                  onClick={() => setDepartment(dept)}
                  className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-all ${
                    department === dept
                      ? 'bg-[#16324F] text-white'
                      : 'border border-[#E5EAF0] bg-[#F5F8FA] text-[#16324F] hover:border-[#159BD7]'
                  }`}
                >
                  {dept}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-8 space-y-4">
            {filteredJobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-col justify-between gap-5 rounded-2xl border border-[#E5EAF0] bg-white p-6 shadow-card transition-all hover:border-[#159BD7]/40 md:flex-row md:items-center"
              >
                <div className="max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#EAF7FF] px-3 py-0.5 text-xs font-semibold text-[#159BD7]">
                      {job.department}
                    </span>
                    <span className="text-xs font-medium text-[#64748B]">{job.id}</span>
                  </div>
                  <h3 className="mt-2 font-display text-xl font-bold text-[#16324F]">{job.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64748B]">{job.summary}</p>
                  <div className="mt-3 flex flex-wrap gap-4 text-xs font-medium text-[#64748B]">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-[#159BD7]" /> {job.location}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-[#FF8A35]" /> {job.type} • {job.experience}
                    </span>
                  </div>
                </div>
                <Button variant="cta" onClick={() => openApplyModal(job)} className="shrink-0">
                  Apply Now
                </Button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Modal
        isOpen={Boolean(selectedJob)}
        onClose={() => setSelectedJob(null)}
        title={selectedJob ? `Apply — ${selectedJob.title}` : ''}
        subtitle={selectedJob ? `${selectedJob.department} • ${selectedJob.location}` : ''}
      >
        {submitted ? (
          <div className="py-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h4 className="mt-4 font-display text-lg font-bold text-[#16324F]">
              Direct Email Application Required
            </h4>
            <p className="mt-2 text-sm text-[#64748B]">
              Thank you, {form.fullName}. Your application details for <strong>{selectedJob?.title}</strong> passed validation. Automated careers portal dispatch is currently pending activation—please send your resume directly to{' '}
              <a href="mailto:careers@futurezar.ai" className="font-semibold text-[#159BD7] underline">
                careers@futurezar.ai
              </a>
              .
            </p>
            <Button variant="primary" className="mt-6" onClick={() => setSelectedJob(null)}>
              Close Window
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <FormInput
              label="Full Name"
              required
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              error={errors.fullName}
              placeholder="e.g., Priya Nair"
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                label="Email Address"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                error={errors.email}
                placeholder="name@example.com"
              />
              <FormInput
                label="Mobile Number"
                required
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                error={errors.mobile}
                placeholder="10-digit mobile"
              />
            </div>
            <FormInput
              label="LinkedIn / Portfolio URL (Optional)"
              value={form.portfolio}
              onChange={(e) => setForm({ ...form, portfolio: e.target.value })}
              placeholder="https://linkedin.com/in/..."
            />
            <FormTextarea
              label="Relevant Experience"
              required
              rows={3}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              error={errors.note}
              placeholder="Share a brief summary of your operations, QA, or engineering background..."
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSelectedJob(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta">
                <Send className="h-4 w-4" /> Submit Demo Application
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
