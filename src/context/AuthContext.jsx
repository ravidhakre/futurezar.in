import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  initOptionalAnalytics,
  isFirebaseConfigured,
  isUsingEmulators,
  missingFirebaseEnvVars,
} from '../lib/firebase';
import {
  loginWithEmail,
  logoutCurrentUser,
  refreshAuthSession,
  registerCandidateAccount,
  resendVerificationEmail,
  sendPasswordReset,
  subscribeToAuthState,
} from '../lib/firebaseAuth';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [claimRole, setClaimRole] = useState(null);
  const [staffProfile, setStaffProfile] = useState(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [loading, setLoading] = useState(isFirebaseConfigured);

  useEffect(() => {
    initOptionalAnalytics();

    if (!isFirebaseConfigured) {
      setLoading(false);
      return undefined;
    }

    const unsubscribe = subscribeToAuthState(
      ({
        user: authUser,
        role: effectiveRole,
        claimRole: tokenClaimRole,
        staffProfile: activeStaff,
        emailVerified: verified,
      }) => {
        setUser(authUser);
        setRole(effectiveRole);
        setClaimRole(tokenClaimRole || null);
        setStaffProfile(activeStaff || null);
        setEmailVerified(verified);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const handleRegisterCandidate = async (params) => {
    const result = await registerCandidateAccount(params);
    setUser(result.user);
    setRole(result.role);
    setClaimRole(result.role);
    setStaffProfile(null);
    setEmailVerified(result.emailVerified);
    return result;
  };

  const handleLogin = async (params) => {
    const result = await loginWithEmail(params);
    setUser(result.user);
    setRole(result.role);
    setClaimRole(result.claimRole || null);
    setStaffProfile(result.staffProfile || null);
    setEmailVerified(result.emailVerified);
    return result;
  };

  const handleLogout = async () => {
    await logoutCurrentUser();
    setUser(null);
    setRole(null);
    setClaimRole(null);
    setStaffProfile(null);
    setEmailVerified(false);
  };

  const handleRefreshSession = async () => {
    const refreshed = await refreshAuthSession();
    if (refreshed) {
      setUser(refreshed.user);
      setRole(refreshed.role);
      setClaimRole(refreshed.claimRole || null);
      setStaffProfile(refreshed.staffProfile || null);
      setEmailVerified(refreshed.emailVerified);
    }
    return refreshed;
  };

  const value = useMemo(
    () => ({
      user,
      role,
      claimRole,
      staffProfile,
      isSuperAdmin: claimRole === 'super_admin' || role === 'super_admin',
      emailVerified,
      loading,
      isAuthenticated: Boolean(user),
      isFirebaseConfigured,
      isUsingEmulators,
      missingFirebaseEnvVars,
      registerCandidate: handleRegisterCandidate,
      login: handleLogin,
      logout: handleLogout,
      sendPasswordReset,
      resendVerification: resendVerificationEmail,
      refreshSession: handleRefreshSession,
    }),
    [user, role, claimRole, staffProfile, emailVerified, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
