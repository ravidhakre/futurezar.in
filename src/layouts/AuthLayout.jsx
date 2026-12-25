import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeft, Info } from 'lucide-react';
import Logo from '../components/common/Logo';

export default function AuthLayout() {
  const { pathname } = useLocation();
  const isLoginRoute = pathname === '/login';
  const isRegisterRoute = pathname === '/register';

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[#E5EAF0] bg-white/95 backdrop-blur-sm">
        <div className="container-fz flex h-16 items-center justify-between gap-4">
          <Logo size="sm" />

          <div className="flex items-center gap-2.5 sm:gap-3">
            {import.meta.env.DEV && (
              <span className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3 py-1 text-xs font-semibold text-[#E67420]">
                <Info className="h-3.5 w-3.5" /> Local Dev
              </span>
            )}

            {isLoginRoute && (
              <Link
                to="/register"
                className="inline-flex shrink-0 whitespace-nowrap items-center rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] px-3 py-1.5 text-xs font-semibold text-[#159BD7] transition-colors hover:bg-[#159BD7] hover:text-white"
              >
                Create Account
              </Link>
            )}

            {isRegisterRoute && (
              <Link
                to="/login"
                className="inline-flex shrink-0 whitespace-nowrap items-center rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F] transition-colors hover:border-[#159BD7] hover:text-[#159BD7]"
              >
                Sign In
              </Link>
            )}

            <Link
              to="/"
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#64748B] transition-colors hover:border-[#159BD7] hover:text-[#159BD7]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Back to Website</span>
              <span className="sm:hidden">Home</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col justify-center py-8 sm:py-12 lg:py-14">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
          <Outlet />
        </div>
      </main>

      <footer className="border-t border-[#E5EAF0] bg-white py-5 text-center text-xs text-[#64748B]">
        © {new Date().getFullYear()} FutureZar Technologies • futurezar.ai • Secure AI Workforce &amp; Operations Portal
      </footer>
    </div>
  );
}
