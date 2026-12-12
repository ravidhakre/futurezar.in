import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { doc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { subscribeTrackedDoc } from '../../lib/realtimeFirestore';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  UserCog,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { FormInput } from '../../components/common/FormControls';
import { useAuth } from '../../context/AuthContext';
import { evaluatePasswordStrength, mapAuthError } from '../../lib/firebaseAuth';
import {
  buildSuperAdminPersonalExport,
  evaluateRootAccountDeletionSafeguard,
  executeSuperAdminEmailChange,
  executeSuperAdminPasswordChange,
  executeSuperAdminPasswordResetEmail,
  fetchSuperAdminAccountProfile,
  updateSuperAdminPersonalProfile,
} from '../../services/superAdminAccountService';

function PasswordInput({ id, label, value, onChange, show, onToggleShow, placeholder, autoComplete }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-[#16324F]">
        {label} <span className="text-[#FF8A35]">*</span>
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          required
          autoComplete={autoComplete}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 pr-11 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none focus:ring-2 focus:ring-[#159BD7]/20"
        />
        <button
          type="button"
          onClick={onToggleShow}
          aria-label={show ? 'Hide password' : 'Show password'}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export default function SuperAdminAccountPanel({
  activeTab,
  onSelectTab,
  onProfileUpdated,
  onNotify,
}) {
  const navigate = useNavigate();
  const { user, logout, refreshSession } = useAuth();

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  // Personal Information Edit Form
  const [editMode, setEditMode] = useState(false);
  const [profileForm, setProfileForm] = useState({
    displayName: '',
    mobile: '',
    title: '',
    location: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState(null);

  // Verified Email Change Form
  const [emailChangeForm, setEmailChangeForm] = useState({
    newEmail: '',
    currentPassword: '',
  });
  const [showEmailPw, setShowEmailPw] = useState(false);
  const [sendingEmailChange, setSendingEmailChange] = useState(false);
  const [emailChangeFeedback, setEmailChangeFeedback] = useState(null);

  // Password Change Form
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [showPw, setShowPw] = useState({ current: false, next: false, confirm: false });
  const [changingPw, setChangingPw] = useState(false);
  const [pwFeedback, setPwFeedback] = useState(null);

  // Password Reset Email
  const [sendingReset, setSendingReset] = useState(false);
  const [resetFeedback, setResetFeedback] = useState(null);

  // Session refresh
  const [refreshingToken, setRefreshingToken] = useState(false);
  const [sessionFeedback, setSessionFeedback] = useState(null);

  // Account Management (Export + Root Deactivation/Deletion Safeguards)
  const [exporting, setExporting] = useState(false);
  const [safeguardAction, setSafeguardAction] = useState('delete');
  const [safeguardPassword, setSafeguardPassword] = useState('');
  const [showSafeguardPw, setShowSafeguardPw] = useState(false);
  const [typedConfirm, setTypedConfirm] = useState('');
  const [submittingSafeguard, setSubmittingSafeguard] = useState(false);
  const [safeguardResult, setSafeguardResult] = useState(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchSuperAdminAccountProfile();
      setProfile(data);
      setProfileForm({
        displayName: data.displayName || '',
        mobile: data.mobile || '',
        title: data.title || '',
        location: data.location || '',
      });
    } catch (err) {
      setProfileFeedback({ type: 'error', text: err?.message || 'Unable to load account profile.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
    if (!db || !user?.uid) return undefined;
    const unsub = subscribeTrackedDoc(doc(db, 'users', user.uid), {
      onData: (docData) => {
        if (!docData) return;
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                displayName: docData.displayName || prev.displayName,
                mobile: docData.mobile || prev.mobile,
                title: docData.title || prev.title,
                location: docData.location || prev.location,
              }
            : prev
        );
      },
    });
    return () => unsub();
  }, [loadProfile, user?.uid]);

  const strength = evaluatePasswordStrength(pwForm.newPassword);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileFeedback(null);
    try {
      const updated = await updateSuperAdminPersonalProfile(profileForm);
      setProfile(updated);
      setEditMode(false);
      await refreshSession().catch(() => null);
      onProfileUpdated?.(updated);
      setProfileFeedback({
        type: 'success',
        text: 'Personal information updated and persisted securely.',
      });
      onNotify?.('Super Admin personal profile saved.');
    } catch (err) {
      setProfileFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCancelProfileEdit = () => {
    if (profile) {
      setProfileForm({
        displayName: profile.displayName || '',
        mobile: profile.mobile || '',
        title: profile.title || '',
        location: profile.location || '',
      });
    }
    setEditMode(false);
    setProfileFeedback(null);
  };

  const handleEmailChangeSubmit = async (e) => {
    e.preventDefault();
    setSendingEmailChange(true);
    setEmailChangeFeedback(null);
    try {
      const res = await executeSuperAdminEmailChange({
        currentPassword: emailChangeForm.currentPassword,
        newEmail: emailChangeForm.newEmail,
      });
      setEmailChangeForm({ newEmail: '', currentPassword: '' });
      setEmailChangeFeedback({
        type: 'success',
        text: `A verification link has been sent to ${res.pendingEmail}. Your sign-in email will only update after you confirm that link.`,
      });
    } catch (err) {
      setEmailChangeFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setSendingEmailChange(false);
    }
  };

  const handlePasswordChangeSubmit = async (e) => {
    e.preventDefault();
    setPwFeedback(null);
    if (!strength.isStrongEnough) {
      setPwFeedback({
        type: 'error',
        text: 'New password must be at least 8 characters and include uppercase, lowercase, and a number.',
      });
      return;
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setPwFeedback({
        type: 'error',
        text: 'New password and confirm password do not match.',
      });
      return;
    }
    setChangingPw(true);
    try {
      await executeSuperAdminPasswordChange({
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPwFeedback({
        type: 'success',
        text: 'Your password has been changed successfully.',
      });
      onNotify?.('Super Admin password updated.');
    } catch (err) {
      setPwFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setChangingPw(false);
    }
  };

  const handleSendPasswordReset = async () => {
    setSendingReset(true);
    setResetFeedback(null);
    try {
      const res = await executeSuperAdminPasswordResetEmail();
      setResetFeedback({
        type: 'success',
        text: `Password reset email requested for ${res.email}. Please check your inbox and spam folder.`,
      });
    } catch (err) {
      setResetFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setSendingReset(false);
    }
  };

  const handleRefreshToken = async () => {
    setRefreshingToken(true);
    setSessionFeedback(null);
    try {
      const refreshed = await refreshSession();
      await loadProfile();
      setSessionFeedback({
        type: 'success',
        text: `Session verified and ID token refreshed (Role Claim: ${refreshed?.claimRole || 'super_admin'}).`,
      });
    } catch (err) {
      setSessionFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setRefreshingToken(false);
    }
  };

  const handleSignOutCurrent = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleExportProfile = async () => {
    setExporting(true);
    try {
      const data = await buildSuperAdminPersonalExport();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `futurezar-super-admin-profile-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify?.('Permitted personal profile JSON exported.');
    } catch (err) {
      onNotify?.(err?.message || 'Unable to export personal data.');
    } finally {
      setExporting(false);
    }
  };

  const handleSafeguardSubmit = async (e) => {
    e.preventDefault();
    setSubmittingSafeguard(true);
    setSafeguardResult(null);
    try {
      const res = await evaluateRootAccountDeletionSafeguard({
        actionType: safeguardAction,
        currentPassword: safeguardPassword,
        typedConfirmation: typedConfirm,
      });
      setSafeguardPassword('');
      setTypedConfirm('');
      setSafeguardResult({ type: 'blocked', text: res.message });
    } catch (err) {
      setSafeguardResult({ type: 'error', text: mapAuthError(err) });
    } finally {
      setSubmittingSafeguard(false);
    }
  };

  if (loading || !profile) {
    return (
      <Card>
        <div className="flex items-center gap-3 py-8 text-sm font-medium text-[#64748B]">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#EAF7FF] border-t-[#159BD7]" />
          <span>Loading Super Admin account profile...</span>
        </div>
      </Card>
    );
  }

  const initials = (profile.displayName || 'SA')
    .split(' ')
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const expectedSafeguardPhrase =
    safeguardAction === 'deactivate'
      ? `DEACTIVATE ROOT ${profile.email}`
      : `DELETE ROOT ACCOUNT ${profile.email}`;

  return (
    <div className="space-y-6">
      {/* 1. MY ACCOUNT OVERVIEW */}
      {activeTab === 'account-overview' && (
        <div className="space-y-6">
          <div className="flex flex-col justify-between gap-5 rounded-3xl bg-[#16324F] p-6 text-white shadow-card md:flex-row md:items-center">
            <div className="flex items-center gap-4">
              {profile.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  className="h-16 w-16 rounded-2xl border-2 border-white/20 object-cover"
                />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[#159BD7] font-display text-xl font-extrabold text-white">
                  {initials}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FF8A35] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                    <ShieldCheck className="h-3 w-3" /> {profile.roleLabel}
                  </span>
                  <span className="inline-flex rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold text-emerald-200">
                    {profile.accountStatus}
                  </span>
                </div>
                <h1 className="mt-1.5 font-display text-2xl font-extrabold truncate">
                  {profile.displayName}
                </h1>
                <p className="text-xs text-slate-300 truncate">{profile.email}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="cta" size="sm" onClick={() => onSelectTab('account-profile')}>
                Edit Profile
              </Button>
              <Button variant="outlineLight" size="sm" onClick={() => onSelectTab('account-security')}>
                Password &amp; Security
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card>
              <div className="text-xs font-semibold text-[#64748B]">Account Role</div>
              <div className="mt-1 font-display text-base font-extrabold text-[#16324F]">
                {profile.roleLabel}
              </div>
              <div className="mt-1 text-[11px] text-[#159BD7]">Verified Custom Claim</div>
            </Card>
            <Card>
              <div className="text-xs font-semibold text-[#64748B]">Email Verification</div>
              <div className="mt-1 flex items-center gap-1.5 font-display text-base font-extrabold text-emerald-700">
                <MailCheck className="h-4 w-4" />
                {profile.emailVerified ? 'Verified' : 'Pending'}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B] truncate">{profile.email}</div>
            </Card>
            <Card>
              <div className="text-xs font-semibold text-[#64748B]">Account Created</div>
              <div className="mt-1 font-display text-sm font-bold text-[#16324F]">
                {profile.creationTime ? new Date(profile.creationTime).toLocaleDateString() : 'Unavailable'}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">Firebase Auth Metadata</div>
            </Card>
            <Card>
              <div className="text-xs font-semibold text-[#64748B]">Last Sign-In</div>
              <div className="mt-1 font-display text-sm font-bold text-[#16324F]">
                {profile.lastSignInTime ? new Date(profile.lastSignInTime).toLocaleString() : 'Unavailable'}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">Authoritative Session Time</div>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <h2 className="font-display text-base font-bold text-[#16324F]">Quick Account Actions</h2>
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <Button variant="outline" size="sm" onClick={() => onSelectTab('account-profile')}>
                  <User className="h-4 w-4" /> Personal Information
                </Button>
                <Button variant="outline" size="sm" onClick={() => onSelectTab('account-security')}>
                  <KeyRound className="h-4 w-4" /> Change Password
                </Button>
                <Button variant="outline" size="sm" onClick={() => onSelectTab('account-activity')}>
                  <Clock className="h-4 w-4" /> Login Activity
                </Button>
                <Button variant="outline" size="sm" onClick={() => onSelectTab('account-management')}>
                  <UserCog className="h-4 w-4" /> Account Management
                </Button>
              </div>
            </Card>

            <Card>
              <h2 className="font-display text-base font-bold text-[#16324F]">Root Security Safeguards</h2>
              <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                This account is protected by server-verified Firebase Auth Custom Claims (`super_admin`) and deny-by-default Cloud Firestore rules. Privileged claims and root deletion are strictly protected against client-side tampering.
              </p>
            </Card>
          </div>
        </div>
      )}

      {/* 2. PERSONAL INFORMATION */}
      {activeTab === 'account-profile' && (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
              <div className="flex items-center gap-4">
                {profile.photoURL ? (
                  <img
                    src={profile.photoURL}
                    alt={profile.displayName}
                    className="h-14 w-14 rounded-2xl border border-[#E5EAF0] object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#16324F] font-display text-lg font-extrabold text-white">
                    {initials}
                  </div>
                )}
                <div>
                  <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
                    Personal Information
                  </h1>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    Manage your personal details. Identity UID, Root Super Admin role, and security claims are read-only.
                  </p>
                </div>
              </div>
              {!editMode && (
                <Button variant="primary" size="sm" onClick={() => setEditMode(true)}>
                  Edit Profile
                </Button>
              )}
            </div>

            <div className="mt-4 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-4 py-3 text-xs text-[#64748B]">
              <strong className="text-[#16324F]">Profile Photo Upload:</strong> Secure cloud photo upload requires Firebase Storage initialization (not active on the free Spark configuration). Your account initials avatar is displayed automatically.
            </div>

            {profileFeedback && (
              <div
                role="status"
                className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                  profileFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {profileFeedback.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{profileFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="mt-5 space-y-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormInput
                  label="Full Name"
                  required
                  value={profileForm.displayName}
                  disabled={!editMode}
                  onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })}
                />
                <FormInput
                  label="Mobile Number"
                  value={profileForm.mobile}
                  disabled={!editMode}
                  placeholder="10-digit mobile number"
                  onChange={(e) => setProfileForm({ ...profileForm, mobile: e.target.value })}
                />
                <FormInput
                  label="Administrative Title"
                  value={profileForm.title}
                  disabled={!editMode}
                  placeholder="e.g., Founder & Root Administrator"
                  onChange={(e) => setProfileForm({ ...profileForm, title: e.target.value })}
                />
                <FormInput
                  label="Location"
                  value={profileForm.location}
                  disabled={!editMode}
                  placeholder="e.g., Bengaluru, India"
                  onChange={(e) => setProfileForm({ ...profileForm, location: e.target.value })}
                />
                <FormInput label="Registered Email (Read-Only)" value={profile.email} disabled />
                <FormInput label="Account Role (Read-Only)" value={profile.roleLabel} disabled />
                <FormInput label="Firebase UID (Read-Only)" value={profile.uid} disabled />
                <FormInput
                  label="Email Verification Status (Read-Only)"
                  value={profile.emailVerified ? 'Verified' : 'Verification Pending'}
                  disabled
                />
                <FormInput
                  label="Account Creation Date (Read-Only)"
                  value={profile.creationTime ? new Date(profile.creationTime).toLocaleString() : 'Unavailable'}
                  disabled
                />
                <FormInput label="Account Status (Read-Only)" value={profile.accountStatus} disabled />
              </div>

              {editMode && (
                <div className="flex flex-wrap justify-end gap-2.5 border-t border-[#E5EAF0] pt-4">
                  <Button type="button" variant="outline" onClick={handleCancelProfileEdit} disabled={savingProfile}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="cta" disabled={savingProfile}>
                    {savingProfile ? 'Saving Changes...' : 'Save Changes'}
                  </Button>
                </div>
              )}
            </form>
          </Card>

          {/* Verified Email Change Section */}
          <Card>
            <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
              <Mail className="h-5 w-5 text-[#159BD7]" /> Change Sign-In Email Address
            </div>
            <p className="mt-1 text-xs text-[#64748B]">
              Requires password reauthentication and verification of the new email address via Firebase Auth before any change takes effect. Firestore records are never altered directly without verified authentication.
            </p>

            {emailChangeFeedback && (
              <div
                role="status"
                className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                  emailChangeFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {emailChangeFeedback.type === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{emailChangeFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleEmailChangeSubmit} className="mt-4 grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                label="New Email Address"
                type="email"
                required
                value={emailChangeForm.newEmail}
                onChange={(e) => setEmailChangeForm({ ...emailChangeForm, newEmail: e.target.value })}
                placeholder="new-admin@futurezar.ai"
              />
              <PasswordInput
                id="sa-email-current-pw"
                label="Current Password"
                autoComplete="current-password"
                value={emailChangeForm.currentPassword}
                onChange={(e) => setEmailChangeForm({ ...emailChangeForm, currentPassword: e.target.value })}
                show={showEmailPw}
                onToggleShow={() => setShowEmailPw((s) => !s)}
                placeholder="Re-enter current password"
              />
              <div className="sm:col-span-2">
                <Button type="submit" variant="primary" size="sm" disabled={sendingEmailChange}>
                  {sendingEmailChange ? 'Verifying & Sending Link...' : 'Send Email Change Verification'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* 3. PASSWORD & SECURITY */}
      {activeTab === 'account-security' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <div className="flex items-center gap-2 font-display text-xl font-extrabold text-[#16324F]">
              <KeyRound className="h-5 w-5 text-[#159BD7]" /> Change Password
            </div>
            <p className="mt-1 text-xs text-[#64748B]">
              Reauthenticates your current session and updates your password securely through Firebase Authentication. Passwords are never stored or logged.
            </p>

            {pwFeedback && (
              <div
                role="status"
                className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                  pwFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {pwFeedback.type === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{pwFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handlePasswordChangeSubmit} className="mt-5 space-y-4">
              <PasswordInput
                id="sa-current-pw"
                label="Current Password"
                autoComplete="current-password"
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                show={showPw.current}
                onToggleShow={() => setShowPw((s) => ({ ...s, current: !s.current }))}
                placeholder="Enter current password"
              />

              <div>
                <PasswordInput
                  id="sa-new-pw"
                  label="New Password"
                  autoComplete="new-password"
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                  show={showPw.next}
                  onToggleShow={() => setShowPw((s) => ({ ...s, next: !s.next }))}
                  placeholder="At least 8 chars, upper, lower, number"
                />
                {pwForm.newPassword && (
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#64748B]">Password Strength</span>
                      <span
                        className={`font-bold ${
                          strength.score >= 4
                            ? 'text-emerald-600'
                            : strength.score === 3
                              ? 'text-amber-600'
                              : 'text-rose-600'
                        }`}
                      >
                        {strength.label} ({strength.score}/5)
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <div
                          key={n}
                          className={`h-1.5 rounded-full ${
                            n <= strength.score
                              ? strength.score >= 4
                                ? 'bg-emerald-500'
                                : strength.score === 3
                                  ? 'bg-amber-500'
                                  : 'bg-rose-500'
                              : 'bg-[#E5EAF0]'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <PasswordInput
                id="sa-confirm-pw"
                label="Confirm New Password"
                autoComplete="new-password"
                value={pwForm.confirmPassword}
                onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                show={showPw.confirm}
                onToggleShow={() => setShowPw((s) => ({ ...s, confirm: !s.confirm }))}
                placeholder="Re-enter new password"
              />

              <Button type="submit" variant="cta" size="lg" disabled={changingPw}>
                {changingPw ? 'Reauthenticating & Updating...' : 'Update Password'}
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
                <Mail className="h-5 w-5 text-[#FF8A35]" /> Forgot / Reset Password Link
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                Prefer resetting via email? Request a one-time Firebase password reset link sent directly to{' '}
                <strong className="text-[#16324F]">{profile.email}</strong>.
              </p>

              {resetFeedback && (
                <div
                  role="status"
                  className={`mt-4 rounded-xl border px-4 py-3 text-xs font-semibold ${
                    resetFeedback.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  {resetFeedback.text}
                </div>
              )}

              <Button
                variant="outline"
                size="md"
                className="mt-5 w-full"
                disabled={sendingReset}
                onClick={handleSendPasswordReset}
              >
                {sendingReset ? 'Sending Reset Email...' : 'Send Password Reset Email'}
              </Button>
            </div>

            <div className="mt-6 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs text-[#64748B]">
              <div className="font-bold text-[#16324F]">Security Policy</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                <li>Passwords require uppercase, lowercase, and numeric characters (8+ chars).</li>
                <li>Reauthentication is mandatory prior to any password or email change.</li>
                <li>Zero plaintext passwords are ever logged or saved to Firestore.</li>
              </ul>
            </div>
          </Card>
        </div>
      )}

      {/* 4. LOGIN ACTIVITY & SESSION SECURITY */}
      {activeTab === 'account-activity' && (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF0] pb-4">
              <div>
                <h1 className="font-display text-2xl font-extrabold text-[#16324F]">
                  Login Activity &amp; Session Security
                </h1>
                <p className="mt-1 text-xs text-[#64748B]">
                  Authoritative session metadata provided directly by Firebase Authentication. No IP addresses, locations, or device records are fabricated.
                </p>
              </div>
              <Badge variant="success">Session Active</Badge>
            </div>

            {sessionFeedback && (
              <div
                role="status"
                className={`mt-4 rounded-xl border px-4 py-3 text-xs font-semibold ${
                  sessionFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {sessionFeedback.text}
              </div>
            )}

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Last Sign-In Time
                </div>
                <div className="mt-1 text-sm font-bold text-[#16324F]">
                  {profile.lastSignInTime ? new Date(profile.lastSignInTime).toLocaleString() : 'Not available'}
                </div>
              </div>
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Registered Email
                </div>
                <div className="mt-1 text-sm font-bold text-[#16324F] break-all">{profile.email}</div>
              </div>
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Account Status &amp; Verification
                </div>
                <div className="mt-1 text-sm font-bold text-emerald-700">
                  {profile.accountStatus} • {profile.emailVerified ? 'Email Verified' : 'Unverified'}
                </div>
              </div>
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Authentication Provider
                </div>
                <div className="mt-1 text-sm font-bold text-[#16324F]">
                  {profile.providerIds.join(', ') || 'password'}
                </div>
              </div>
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Account Created
                </div>
                <div className="mt-1 text-sm font-bold text-[#16324F]">
                  {profile.creationTime ? new Date(profile.creationTime).toLocaleString() : 'Not available'}
                </div>
              </div>
              <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Session Controls
                </div>
                <div className="mt-1 text-sm font-bold text-[#16324F]">Current Browser Session</div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <Button variant="primary" size="sm" disabled={refreshingToken} onClick={handleRefreshToken}>
                <RefreshCw className={`h-4 w-4 ${refreshingToken ? 'animate-spin' : ''}`} />
                {refreshingToken ? 'Refreshing Token...' : 'Refresh & Verify Session Token'}
              </Button>
              <Button variant="cta" size="sm" onClick={handleSignOutCurrent}>
                <LogOut className="h-4 w-4" /> Sign Out Current Session
              </Button>
            </div>
          </Card>

          <Card>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-[#16324F]">
                  Global Multi-Device Session Revocation &amp; IP Audit Logs (Spark-Limited)
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
                  Force-revoking refresh tokens across all other browsers/devices (`admin.auth().revokeRefreshTokens`) and recording verified server-side IP/User-Agent login history require Firebase Admin SDK / Cloud Functions v2 (Blaze plan). To immediately invalidate compromised credentials on Spark, change your password under <strong>Password &amp; Security</strong> and sign out.
                </p>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* 5. ACCOUNT MANAGEMENT & ROOT SAFEGUARDS */}
      {activeTab === 'account-management' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
                <Shield className="h-5 w-5 text-[#159BD7]" /> Account Status &amp; Data Export
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                Current status: <strong className="text-emerald-700">{profile.accountStatus}</strong> ({profile.roleLabel}). Download a JSON copy of your permitted personal profile metadata (excludes tokens, keys, and internal secrets).
              </p>
              <Button
                variant="primary"
                size="sm"
                className="mt-4"
                disabled={exporting}
                onClick={handleExportProfile}
              >
                <Download className="h-4 w-4" />
                {exporting ? 'Preparing Export...' : 'Export Personal Profile Data (JSON)'}
              </Button>
            </Card>

            <Card>
              <div className="flex items-center gap-2 font-display text-lg font-bold text-[#16324F]">
                <Lock className="h-5 w-5 text-[#FF8A35]" /> Primary Root Super Admin Safeguard
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                <strong>{profile.email}</strong> is designated as the platform&apos;s Root Super Admin. FutureZar strictly blocks accidental self-deletion or self-deactivation when no verified secondary Root Super Admin exists and preserves all immutable audit records.
              </p>
            </Card>
          </div>

          <Card>
            <div className="flex items-start gap-3 border-b border-[#E5EAF0] pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                  Request Root Account Deactivation or Deletion
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#64748B]">
                  Protected by mandatory password reauthentication, exact typed confirmation, secondary Root Super Admin verification, and server-side Admin SDK governance. Super Admin Custom Claims are never removed from the client browser.
                </p>
              </div>
            </div>

            {safeguardResult && (
              <div
                role="alert"
                className={`mt-4 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold ${
                  safeguardResult.type === 'blocked'
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{safeguardResult.text}</span>
              </div>
            )}

            <form onSubmit={handleSafeguardSubmit} className="mt-5 max-w-2xl space-y-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={safeguardAction === 'deactivate' ? 'cta' : 'outline'}
                  onClick={() => {
                    setSafeguardAction('deactivate');
                    setTypedConfirm('');
                    setSafeguardResult(null);
                  }}
                >
                  Request Deactivation
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={safeguardAction === 'delete' ? 'cta' : 'outline'}
                  onClick={() => {
                    setSafeguardAction('delete');
                    setTypedConfirm('');
                    setSafeguardResult(null);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Request Deletion
                </Button>
              </div>

              <PasswordInput
                id="sa-safeguard-pw"
                label="Re-enter Current Password (Recent Authentication Required)"
                autoComplete="current-password"
                value={safeguardPassword}
                onChange={(e) => setSafeguardPassword(e.target.value)}
                show={showSafeguardPw}
                onToggleShow={() => setShowSafeguardPw((s) => !s)}
                placeholder="Enter current password"
              />

              <FormInput
                label={`Type "${expectedSafeguardPhrase}" to Confirm`}
                required
                value={typedConfirm}
                onChange={(e) => setTypedConfirm(e.target.value)}
                placeholder={expectedSafeguardPhrase}
              />

              <Button type="submit" variant="outline" size="md" disabled={submittingSafeguard}>
                {submittingSafeguard
                  ? 'Evaluating Root Safeguards...'
                  : safeguardAction === 'deactivate'
                    ? 'Evaluate Deactivation Safeguard'
                    : 'Evaluate Deletion Safeguard'}
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
