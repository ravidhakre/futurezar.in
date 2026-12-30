import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeft, Info, Sparkles } from 'lucide-react';
import Logo from '../components/common/Logo';

export default function AuthLayout() {
  const { pathname } = useLocation();
  const isLoginRoute = pathname === '/login';
  const isRegisterRoute = pathname === '/register';

  return (
    <div className="fz-auth-canvas relative flex min-h-screen flex-col overflow-x-hidden">
      {/* Subtle Ambient Light Orbs for Authentic Glass Refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -left-24 top-20 h-72 w-72 rounded-full bg-[#159BD7]/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -right-20 top-28 h-72 w-72 rounded-full bg-[#FF8A35]/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed bottom-10 left-1/3 h-64 w-64 rounded-full bg-sky-300/15 blur-3xl"
      />

      {/* Frosted Glass Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/75 bg-white/68 backdrop-blur-2xl shadow-[0_4px_24px_-12px_rgba(15,36,58,0.12)]">
        <div className="container-fz flex h-15 items-center justify-between gap-4 py-2.5">
          <div className="flex items-center gap-3">
            <Logo size="sm" />
            <span className="hidden lg:inline-flex items-center gap-1 rounded-full border border-[#159BD7]/20 bg-[#EAF7FF]/80 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#0F82B8]">
              <Sparkles className="h-3 w-3 text-[#159BD7]" /> AI Data Platform
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            {import.meta.env.DEV && (
              <span className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50/90 px-3 py-1 text-xs font-semibold text-[#D96814]">
                <Info className="h-3.5 w-3.5" /> Local Dev
              </span>
            )}

            {isLoginRoute && (
              <Link
                to="/register"
                className="inline-flex shrink-0 whitespace-nowrap items-center rounded-xl border border-[#159BD7]/30 bg-[#159BD7]/10 px-3.5 py-1.5 text-xs font-semibold text-[#0E76A8] backdrop-blur-md transition-all hover:bg-[#159BD7] hover:text-white hover:shadow-sm"
              >
                Create Account
              </Link>
            )}

            {isRegisterRoute && (
              <Link
                to="/login"
                className="inline-flex shrink-0 whitespace-nowrap items-center rounded-xl border border-white/90 bg-white/80 px-3.5 py-1.5 text-xs font-semibold text-[#16324F] shadow-sm backdrop-blur-md transition-all hover:border-[#159BD7]/40 hover:bg-white hover:text-[#159BD7]"
              >
                Sign In
              </Link>
            )}

            <Link
              to="/"
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-white/90 bg-white/75 px-3 py-1.5 text-xs font-semibold text-[#475569] shadow-sm backdrop-blur-md transition-all hover:border-[#159BD7]/40 hover:bg-white hover:text-[#16324F]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Back to Website</span>
              <span className="sm:hidden">Home</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="relative z-20 flex flex-1 flex-col justify-center py-7 pb-14 sm:py-10 sm:pb-16 lg:py-12 lg:pb-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
          <Outlet />
        </div>
      </main>

      <footer className="relative z-0 border-t border-white/70 bg-white/55 py-4 text-center text-[11px] font-medium text-[#64748B] backdrop-blur-md">
        © {new Date().getFullYear()} FutureZar • Managed by Kickstart Vision to Reality Private Limited • Toll-Free: 18008901711
      </footer>
    </div>
  );
}
