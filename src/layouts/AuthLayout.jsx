import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { ArrowLeft, Info } from 'lucide-react';
import Logo from '../components/common/Logo';

export default function AuthLayout() {
  return (
    <div className="min-h-screen bg-[#F5F8FA] flex flex-col">
      <header className="border-b border-[#E5EAF0] bg-white">
        <div className="container-fz flex h-16 items-center justify-between gap-4">
          <Logo size="sm" />
          <div className="flex items-center gap-3">
            {import.meta.env.DEV && (
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3 py-1 text-xs font-semibold text-[#E67420]">
                <Info className="h-3.5 w-3.5" /> Local Dev Environment
              </span>
            )}
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF0] bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F] hover:border-[#159BD7] hover:text-[#159BD7]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Website
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 py-6 sm:py-10 lg:py-12">
        <div className="mx-auto w-full max-w-7xl px-3 sm:px-6 lg:px-8">
          <Outlet />
        </div>
      </main>

      <footer className="border-t border-[#E5EAF0] bg-white py-5 text-center text-xs text-[#64748B]">
        © {new Date().getFullYear()} FutureZar Technologies • Secure AI Workforce &amp; Operations Portal
      </footer>
    </div>
  );
}
