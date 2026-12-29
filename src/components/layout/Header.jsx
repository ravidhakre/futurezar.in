import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, LayoutDashboard, LogOut, Menu, X } from 'lucide-react';
import Logo from '../common/Logo';
import Button from '../common/Button';
import JoinModal from '../website/JoinModal';
import { useAuth } from '../../context/AuthContext';
import { getPortalLabelForRole, resolveDefaultPortalForRole } from '../../lib/roleRouting';

const SOLUTIONS_DROPDOWN = [
  { label: 'All AI Training Solutions', desc: 'Household, industrial, retail & custom data workflows', to: '/solutions' },
  { label: 'Corporate Solutions', desc: 'Managed real-world AI workforce for enterprise labs', to: '/corporate' },
  { label: 'Become a Vendor Partner', desc: 'Scale regional teams on structured AI programs', to: '/become-a-vendor' },
  ...(import.meta.env.DEV
    ? [{ label: 'Interactive Portal Previews', desc: 'Explore Candidate, Vendor, Corporate & Admin demos', to: '/management/dashboard' }]
    : []),
];

const NAV_ITEMS = [
  { label: 'Home', to: '/' },
  { label: 'About Us', to: '/about' },
  { label: 'Solutions', to: '/solutions', hasDropdown: true },
  { label: 'Industries', to: '/industries' },
  { label: 'How It Works', to: '/how-it-works' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'Careers', to: '/careers' },
  { label: 'Contact', to: '/contact' },
];

export default function Header() {
  const { isAuthenticated, role, logout } = useAuth();
  const portalPath = resolveDefaultPortalForRole(role);
  const portalLabel = getPortalLabelForRole(role);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [mobileSolutionsOpen, setMobileSolutionsOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const dropdownRef = useRef(null);
  const { pathname } = useLocation();

  useEffect(() => {
    setMobileOpen(false);
    setDropdownOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const isSolutionsActive = ['/solutions', '/corporate', '/become-a-vendor'].includes(pathname);

  return (
    <>
      <header
        className={`sticky top-0 z-40 w-full transition-all duration-200 ${
          scrolled
            ? 'border-b border-[#E5EAF0] bg-white/95 shadow-sm backdrop-blur-md'
            : 'border-b border-[#E5EAF0]/80 bg-white'
        }`}
      >
        <div className="container-fz flex h-[74px] items-center justify-between gap-4">
          <Logo />

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center gap-1" aria-label="Primary Navigation">
            {NAV_ITEMS.map((item) =>
              item.hasDropdown ? (
                <div key={item.label} className="relative" ref={dropdownRef}>
                  <button
                    type="button"
                    onClick={() => setDropdownOpen((o) => !o)}
                    aria-expanded={dropdownOpen}
                    className={`inline-flex items-center gap-1 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                      isSolutionsActive
                        ? 'bg-[#EAF7FF] text-[#159BD7]'
                        : 'text-[#16324F] hover:bg-[#F5F8FA] hover:text-[#159BD7]'
                    }`}
                  >
                    {item.label}
                    <ChevronDown
                      className={`h-4 w-4 transition-transform duration-150 ${dropdownOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {dropdownOpen && (
                    <div className="absolute left-0 top-full mt-2 w-80 rounded-2xl border border-[#E5EAF0] bg-white p-2 shadow-card-hover">
                      {SOLUTIONS_DROPDOWN.map((sub) => (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          className="block rounded-xl px-3.5 py-2.5 transition-colors hover:bg-[#EAF7FF]/70"
                        >
                          <div className="text-sm font-semibold text-[#16324F]">{sub.label}</div>
                          <div className="mt-0.5 text-xs text-[#64748B]">{sub.desc}</div>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                      isActive
                        ? 'bg-[#EAF7FF] text-[#159BD7]'
                        : 'text-[#16324F] hover:bg-[#F5F8FA] hover:text-[#159BD7]'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              )
            )}
          </nav>

          {/* Right Actions */}
          <div className="hidden lg:flex items-center gap-2.5">
            {isAuthenticated ? (
              <>
                <Button to={portalPath} variant="soft" size="sm" className="text-sm px-4 py-2">
                  <LayoutDashboard className="h-4 w-4" /> {portalLabel}
                </Button>
                <Button variant="outline" size="sm" onClick={() => logout()} className="text-sm px-3.5 py-2">
                  <LogOut className="h-4 w-4" /> Logout
                </Button>
              </>
            ) : (
              <>
                <Button to="/login" variant="ghost" size="sm" className="text-sm px-4 py-2">
                  Login
                </Button>
                <Button variant="cta" size="sm" onClick={() => setJoinOpen(true)} className="text-sm px-4 py-2.5">
                  Join FutureZar
                </Button>
              </>
            )}
          </div>

          {/* Mobile Hamburger Button */}
          <div className="flex items-center gap-2 lg:hidden">
            <Button variant="cta" size="sm" onClick={() => setJoinOpen(true)} className="hidden sm:inline-flex">
              Join FutureZar
            </Button>
            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5EAF0] text-[#16324F] hover:bg-[#F5F8FA]"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="border-t border-[#E5EAF0] bg-white lg:hidden">
            <div className="container-fz max-h-[calc(100vh-74px)] overflow-y-auto py-4">
              <div className="flex flex-col space-y-1">
                {NAV_ITEMS.map((item) =>
                  item.hasDropdown ? (
                    <div key={item.label} className="rounded-xl">
                      <button
                        type="button"
                        onClick={() => setMobileSolutionsOpen((s) => !s)}
                        className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold ${
                          isSolutionsActive ? 'bg-[#EAF7FF] text-[#159BD7]' : 'text-[#16324F]'
                        }`}
                      >
                        <span>{item.label}</span>
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${mobileSolutionsOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {mobileSolutionsOpen && (
                        <div className="mt-1 ml-3 flex flex-col space-y-1 border-l-2 border-[#EAF7FF] pl-3">
                          {SOLUTIONS_DROPDOWN.map((sub) => (
                            <Link
                              key={sub.to}
                              to={sub.to}
                              className="rounded-lg px-3 py-2 text-sm font-medium text-[#64748B] hover:bg-[#F5F8FA] hover:text-[#159BD7]"
                            >
                              {sub.label}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) =>
                        `rounded-xl px-3.5 py-2.5 text-sm font-semibold ${
                          isActive ? 'bg-[#EAF7FF] text-[#159BD7]' : 'text-[#16324F] hover:bg-[#F5F8FA]'
                        }`
                      }
                    >
                      {item.label}
                    </NavLink>
                  )
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[#E5EAF0] pt-4 sm:grid-cols-2">
                {isAuthenticated ? (
                  <>
                    <Button to={portalPath} variant="primary" className="w-full">
                      <LayoutDashboard className="h-4 w-4" /> {portalLabel}
                    </Button>
                    <Button variant="outline" className="w-full" onClick={() => { setMobileOpen(false); logout(); }}>
                      <LogOut className="h-4 w-4" /> Logout
                    </Button>
                  </>
                ) : (
                  <>
                    <Button to="/login" variant="outline" className="w-full">
                      Login
                    </Button>
                    <Button variant="cta" className="w-full" onClick={() => { setMobileOpen(false); setJoinOpen(true); }}>
                      Join FutureZar
                    </Button>
                    {import.meta.env.DEV && (
                      <Button to="/candidate/dashboard" variant="soft" className="w-full sm:col-span-2">
                        <LayoutDashboard className="h-4 w-4" /> Explore Demo Portals
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      <JoinModal isOpen={joinOpen} onClose={() => setJoinOpen(false)} />
    </>
  );
}
