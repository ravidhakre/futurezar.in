import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, LayoutDashboard, UserCheck, Users } from 'lucide-react';
import Modal from '../common/Modal';

const OPTIONS = [
  {
    title: 'Join as a Candidate',
    desc: 'Register for project-based household, retail, warehouse, and field AI training opportunities.',
    icon: UserCheck,
    tone: 'bg-[#EAF7FF] text-[#159BD7]',
    to: '/register?role=candidate',
  },
  {
    title: 'Become a Vendor Partner',
    desc: 'Deploy and manage your regional workforce across structured corporate AI projects.',
    icon: Users,
    tone: 'bg-orange-50 text-[#FF8A35]',
    to: '/register?role=vendor',
  },
  {
    title: 'Corporate Client Account',
    desc: 'Submit real-world data collection requirements and monitor managed AI training operations.',
    icon: Building2,
    tone: 'bg-[#16324F]/10 text-[#16324F]',
    to: '/register?role=corporate',
  },
  {
    title: 'Preview Portal Dashboards (Demo)',
    desc: 'Explore interactive frontend previews of Candidate, Vendor, Corporate, and Management portals.',
    icon: LayoutDashboard,
    tone: 'bg-emerald-50 text-emerald-600',
    to: '/management/dashboard',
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
      subtitle="Choose how you would like to participate in the FutureZar AI workforce ecosystem."
      size="lg"
    >
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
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
                <div className={`inline-flex h-11 w-11 items-center justify-center rounded-xl ${opt.tone}`}>
                  <Icon className="h-5 w-5" />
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
