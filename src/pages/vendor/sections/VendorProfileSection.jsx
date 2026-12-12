import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  MailCheck,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormInput, FormSelect } from '../../../components/common/FormControls';
import { INDIAN_STATES, INDUSTRIES } from '../../../data/mock/websiteData';
import { saveOwnVendorProfile } from '../../../services/partnerPortalService';
import {
  changeCurrentUserPassword,
  evaluatePasswordStrength,
  mapAuthError,
  sendPasswordReset,
} from '../../../lib/firebaseAuth';
import { useAuth } from '../../../context/AuthContext';

export default function VendorProfileSection({ vendorUid, profile, onSaved }) {
  const navigate = useNavigate();
  const { user, emailVerified, logout } = useAuth();

  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    businessName: profile.businessName || '',
    ownerName: profile.ownerName || '',
    mobile: profile.mobile || '',
    state: profile.state || '',
    city: profile.city || '',
    teamSize: profile.teamSize || '',
    industryExperience: profile.industryExperience || '',
    businessType: profile.businessType || 'Workforce Agency',
    gstNumber: profile.gstNumber || '',
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [showPw, setShowPw] = useState({ current: false, next: false, confirm: false });
  const [changingPw, setChangingPw] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [secFeedback, setSecFeedback] = useState(null);

  useEffect(() => {
    setForm({
      businessName: profile.businessName || '',
      ownerName: profile.ownerName || '',
      mobile: profile.mobile || '',
      state: profile.state || '',
      city: profile.city || '',
      teamSize: profile.teamSize || '',
      industryExperience: profile.industryExperience || '',
      businessType: profile.businessType || 'Workforce Agency',
      gstNumber: profile.gstNumber || '',
    });
  }, [profile]);

  const pwStrength = evaluatePasswordStrength(pwForm.newPassword);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await saveOwnVendorProfile(vendorUid, {
        ...form,
        email: user?.email || profile.email || '',
      });
      setEditing(false);
      setFeedback({ type: 'success', text: 'Vendor profile saved securely to Cloud Firestore.' });
      if (onSaved) onSaved();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save vendor profile.' });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePw = async (e) => {
    e.preventDefault();
    setSecFeedback(null);
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setSecFeedback({ type: 'error', text: 'New password and confirm password do not match.' });
      return;
    }
    setChangingPw(true);
    try {
      await changeCurrentUserPassword({
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setSecFeedback({ type: 'success', text: 'Password updated securely via Firebase Authentication.' });
    } catch (err) {
      setSecFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setChangingPw(false);
    }
  };

  const handleResetPw = async () => {
    const email = user?.email || profile.email;
    if (!email) return;
    setSendingReset(true);
    setSecFeedback(null);
    try {
      await sendPasswordReset(email);
      setSecFeedback({ type: 'success', text: `Password reset email requested for ${email}.` });
    } catch (err) {
      setSecFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setSendingReset(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await logout();
    } catch {
      // ignore
    }
    navigate('/login');
  };

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-extrabold text-[#16324F]">Vendor Profile</h1>
              <p className="mt-0.5 text-sm text-[#64748B]">
                Manage your registered vendor agency details. Role, permissions, and approval status remain server-protected.
              </p>
            </div>
          </div>
          {!editing && (
            <Button size="sm" variant="primary" onClick={() => setEditing(true)}>
              Edit Vendor Profile
            </Button>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {feedback.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>{feedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormInput label="Registered Email (Read-Only)" value={user?.email || profile.email || ''} disabled />
            <FormInput
              label="Business / Agency Name"
              value={form.businessName}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, businessName: e.target.value })}
            />
            <FormInput
              label="Owner / Coordinator Name"
              value={form.ownerName}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
            />
            <FormInput
              label="Mobile Number"
              value={form.mobile}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            />
            <FormSelect
              label="State"
              options={INDIAN_STATES}
              value={form.state}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, state: e.target.value })}
            />
            <FormInput
              label="City"
              value={form.city}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
            <FormInput
              label="Estimated Team Size"
              value={form.teamSize}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, teamSize: e.target.value })}
            />
            <FormSelect
              label="Primary Industry"
              options={INDUSTRIES.map((i) => i.fullTitle)}
              value={form.industryExperience}
              disabled={!editing}
              onChange={(e) => setForm({ ...form, industryExperience: e.target.value })}
            />
            <FormInput label="GST Number (Read-Only After Onboarding)" value={form.gstNumber || '—'} disabled />
          </div>

          {editing && (
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={saving}>
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          )}
        </form>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="flex items-start gap-3 border-b border-[#E5EAF0] pb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Password &amp; Security</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">Update your vendor account password securely via Firebase Authentication.</p>
            </div>
          </div>

          {secFeedback && (
            <div
              role="status"
              className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                secFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {secFeedback.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
              <span>{secFeedback.text}</span>
            </div>
          )}

          <form onSubmit={handleChangePw} className="mt-4 space-y-4">
            {[
              { id: 'v-cur-pw', key: 'currentPassword', toggleKey: 'current', label: 'Current Password' },
              { id: 'v-new-pw', key: 'newPassword', toggleKey: 'next', label: 'New Password' },
              { id: 'v-cnf-pw', key: 'confirmPassword', toggleKey: 'confirm', label: 'Confirm New Password' },
            ].map((f) => (
              <div key={f.id}>
                <label htmlFor={f.id} className="mb-1 block text-xs font-semibold text-[#16324F]">{f.label}</label>
                <div className="relative">
                  <input
                    id={f.id}
                    type={showPw[f.toggleKey] ? 'text' : 'password'}
                    value={pwForm[f.key]}
                    onChange={(e) => setPwForm({ ...pwForm, [f.key]: e.target.value })}
                    className="w-full rounded-xl border border-[#E5EAF0] px-3.5 py-2.5 pr-10 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((p) => ({ ...p, [f.toggleKey]: !p[f.toggleKey] }))}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B]"
                  >
                    {showPw[f.toggleKey] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            ))}
            {pwForm.newPassword && (
              <div className="text-xs font-semibold text-[#16324F]">Strength: {pwStrength.label}</div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleResetPw}
                disabled={sendingReset}
                className="text-xs font-semibold text-[#159BD7] hover:underline"
              >
                {sendingReset ? 'Sending reset link...' : 'Forgot Password? Send Reset Email'}
              </button>
              <Button type="submit" variant="cta" size="sm" disabled={changingPw}>
                {changingPw ? 'Updating...' : 'Update Password'}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="lg:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-start gap-3 border-b border-[#E5EAF0] pb-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[#16324F]">Account Status</h2>
                <p className="mt-0.5 text-xs text-[#64748B]">Session &amp; verification summary</p>
              </div>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#64748B]">
                  <MailCheck className="h-4 w-4 text-[#159BD7]" /> Email Status
                </span>
                <Badge variant={emailVerified ? 'success' : 'warning'}>
                  {emailVerified ? 'Verified' : 'Pending'}
                </Badge>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5">
                <span className="font-semibold text-[#64748B]">Last Sign-In</span>
                <span className="font-semibold text-[#16324F]">
                  {user?.metadata?.lastSignInTime
                    ? new Date(user.metadata.lastSignInTime).toLocaleString('en-IN')
                    : 'Active Session'}
                </span>
              </div>
            </div>
          </div>
          <div className="mt-6 border-t border-[#E5EAF0] pt-4">
            <Button
              type="button"
              variant="outline"
              className="w-full border-rose-200 text-rose-600 hover:bg-rose-50"
              onClick={handleSignOut}
            >
              <LogOut className="h-4 w-4" /> Sign Out
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
