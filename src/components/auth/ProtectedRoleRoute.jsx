import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import Button from '../common/Button';

/**
 * Enforces Firebase Auth + server-issued Custom Claim role authorization on role-specific portals
 * (/hr/dashboard, /vendor/dashboard, /corporate/dashboard, /management/dashboard).
 *
 * Security Invariants:
 * - Production builds (`!import.meta.env.DEV`): strictly requires authenticated user AND matching Custom Claim role.
 * - Authenticated users with an incompatible Custom Claim role are ALWAYS blocked (even in DEV).
 * - Unauthenticated local preview is allowed ONLY in local DEV mode (`import.meta.env.DEV`) for UI review;
 *   compiled out in production builds.
 */
export default function ProtectedRoleRoute({ allowedRoles = [], portalLabel = 'Portal', children }) {
  const location = useLocation();
  const { role, loading, isAuthenticated, isFirebaseConfigured, logout } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F8FA] p-4">
        <div className="rounded-2xl border border-[#E5EAF0] bg-white px-6 py-5 text-center shadow-card">
          <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-[#EAF7FF] border-t-[#159BD7]" />
          <p className="mt-3 text-sm font-semibold text-[#16324F]">Verifying {portalLabel} permissions...</p>
        </div>
      </div>
    );
  }

  // Strictly block unauthenticated users in production builds
  if (!import.meta.env.DEV && isFirebaseConfigured && !isAuthenticated) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }

  // Whenever authenticated, ALWAYS enforce server-issued Custom Claim role match (DEV and PROD!)
  if (isFirebaseConfigured && isAuthenticated && !allowedRoles.includes(role)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F8FA] p-4">
        <div className="w-full max-w-md rounded-3xl border border-[#E5EAF0] bg-white p-8 text-center shadow-card">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-xl font-extrabold text-[#16324F]">
            {portalLabel} Access Restricted
          </h1>
          <p className="mt-2 text-sm text-[#64748B]">
            Your authenticated account carries the <strong>{role || 'unassigned'}</strong> Custom Claim role.
            Access to {portalLabel} requires: <strong>{allowedRoles.join(', ')}</strong>.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <Button to="/" variant="outline" size="sm">Return Home</Button>
            <Button variant="cta" size="sm" onClick={() => logout()}>Sign Out</Button>
          </div>
        </div>
      </div>
    );
  }

  return children;
}
