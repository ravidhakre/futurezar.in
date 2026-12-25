import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, UserCheck, Users } from 'lucide-react';
import Modal from '../common/Modal';

const OPTIONS = [
  {
    title: 'Join as a Contributor',
    badge: 'Open Registration',
    desc: 'Register for flexible household, retail, warehouse, and field AI training opportunities.',
    icon: UserCheck,
    tone: 'bg-[#EAF7FF] text-[#159BD7]',
    to: '/register?role=candidate',
  },
  {
    title: 'Become a Vendor / Partner',
    badge: 'Admin Review',
    desc: 'Deploy and manage your regional workforce across structured enterprise AI projects.',
    icon: Users,
    tone: 'bg-orange-50 text-[#FF8A35]',
    to: '/register?role=vendor',
  },
  {
    title: 'Client Account',
    badge: 'Enterprise Review',
    desc: 'Commission real-world AI datasets and oversee managed workforce operations and QA.',
    icon: Building2,
    tone: 'bg-[#16324F]/10 text-[#16324F]',
    to: '/register?role=corporate',
  },
];

export default function JoinModal({ isOpen, onClose }) {
  const navigate = useNavigate();

  const handleSelect = (to) => {
    onClose();
    navigate(to);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Join FutureZar"
      subtitle="Select your account type to start guided onboarding. Staff & Admin accounts are invitation-controlled."
      size="lg"
    >
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        {OPTIONS.map((opt) => {
          const Icon = opt.icon;
          return (
            <button
              key={opt.title}
              type="button"
              onClick={() => handleSelect(opt.to)}
              className="group flex flex-col justify-between rounded-2xl border border-[#E5EAF0] bg-white p-5 text-left transition-all hover:-translate-y-0.5 hover:border-[#159BD7] hover:shadow-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-[#159BD7]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className={`inline-flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${opt.tone} group-hover:bg-[#159BD7] group-hover:text-white`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="rounded-full border border-[#E5EAF0] bg-[#F8FAFC] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#64748B]">
                    {opt.badge}
                  </span>
                </div>
                <h4 className="mt-4 font-display text-base font-bold text-[#16324F] group-hover:text-[#159BD7]">
                  {opt.title}
                </h4>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">{opt.desc}</p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#159BD7]">
                Continue <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
