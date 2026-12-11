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
  const [emailVerified, setEmailVerified] = useState(false);
  const [loading, setLoading] = useState(isFirebaseConfigured);

  useEffect(() => {
    initOptionalAnalytics();

    if (!isFirebaseConfigured) {
      setLoading(false);
      return undefined;
    }

    const unsubscribe = subscribeToAuthState(({ user: authUser, role: tokenRole, emailVerified: verified }) => {
      setUser(authUser);
      setRole(tokenRole);
      setEmailVerified(verified);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleRegisterCandidate = async (params) => {
    const result = await registerCandidateAccount(params);
    setUser(result.user);
    setRole(result.role);
    setEmailVerified(result.emailVerified);
    return result;
  };

  const handleLogin = async (params) => {
    const result = await loginWithEmail(params);
    setUser(result.user);
    setRole(result.role);
    setEmailVerified(result.emailVerified);
    return result;
  };

  const handleLogout = async () => {
    await logoutCurrentUser();
    setUser(null);
    setRole(null);
    setEmailVerified(false);
  };

  const handleRefreshSession = async () => {
    const refreshed = await refreshAuthSession();
    if (refreshed) {
      setUser(refreshed.user);
      setRole(refreshed.role);
      setEmailVerified(refreshed.emailVerified);
    }
    return refreshed;
  };

  const value = useMemo(
    () => ({
      user,
      role,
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
    [user, role, emailVerified, loading]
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
