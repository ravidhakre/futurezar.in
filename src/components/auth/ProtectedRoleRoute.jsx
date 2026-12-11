import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { normalizeRole, resolveDefaultPortalForRole } from '../../lib/roleRouting';
import Button from '../common/Button';

/**
 * Enforces Firebase Auth + Verified Email + Authorized Role access on role-specific portals
 * (/super-admin/dashboard, /management/dashboard, /hr/dashboard, /team-leader/dashboard,
 *  /employee/dashboard, /vendor/dashboard, /corporate/dashboard).
 *
 * Security Invariants:
 * - Production builds (`!import.meta.env.DEV`): strictly requires authenticated, email-verified user AND authorized role.
 * - When `requireSuperAdminClaim` is true, strictly requires verified Firebase Auth Custom Claim `role === 'super_admin'`.
 * - Authenticated users with an incompatible role are ALWAYS blocked (even in DEV).
 */
export default function ProtectedRoleRoute({
  allowedRoles = [],
  requireSuperAdminClaim = false,
  portalLabel = 'Portal',
  children,
}) {
  const location = useLocation();
  const {
    role,
    claimRole,
    emailVerified,
    loading,
    isAuthenticated,
    isFirebaseConfigured,
    logout,
  } = useAuth();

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

  // Enforce email verification for authenticated portal access
  if (isFirebaseConfigured && isAuthenticated && !emailVerified) {
    return <Navigate to="/login" replace />;
  }

  const normalizedRole = normalizeRole(role);
  const normalizedAllowed = allowedRoles.map((r) => normalizeRole(r));
  const authorized = requireSuperAdminClaim
    ? normalizeRole(claimRole) === 'super_admin'
    : normalizedAllowed.includes(normalizedRole);

  // Whenever authenticated, ALWAYS enforce authoritative role match (DEV and PROD)
  if (isFirebaseConfigured && isAuthenticated && !authorized) {
    const ownPortal = resolveDefaultPortalForRole(normalizedRole);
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
            Your account does not have permission to access {portalLabel}.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <Button to={ownPortal} variant="primary" size="sm">Open My Portal</Button>
            <Button to="/" variant="outline" size="sm">Return Home</Button>
            <Button variant="cta" size="sm" onClick={() => logout()}>Sign Out</Button>
          </div>
        </div>
      </div>
    );
  }

  return children;
}
