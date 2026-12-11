import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, ShieldAlert, Smartphone } from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormInput, FormSelect } from '../../../components/common/FormControls';
import CandidateStatusHistoryCard from '../../../components/candidate/CandidateStatusHistoryCard';
import { INDIAN_STATES, INDUSTRIES } from '../../../data/mock/websiteData';
import { updateOwnCandidateProfile } from '../../../services/candidateService';

export default function CandidateProfileSection({
  profile,
  permissions,
  statusHistory = [],
  loading = false,
  profileEmpty = false,
  authUid,
  isDemoActive,
  onProfileSaved,
}) {
  const [form, setForm] = useState({
    fullName: profile.fullName || '',
    mobile: profile.mobile || '',
    state: profile.state || '',
    city: profile.city || '',
    pinCode: profile.pinCode || '',
    education: profile.education || '',
    workPreference: profile.workPreference || '',
    preferredIndustry: profile.preferredIndustry || '',
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setForm({
      fullName: profile.fullName || '',
      mobile: profile.mobile || '',
      state: profile.state || '',
      city: profile.city || '',
      pinCode: profile.pinCode || '',
      education: profile.education || '',
      workPreference: profile.workPreference || '',
      preferredIndustry: profile.preferredIndustry || '',
    });
  }, [
    profile.fullName,
    profile.mobile,
    profile.state,
    profile.city,
    profile.pinCode,
    profile.education,
    profile.workPreference,
    profile.preferredIndustry,
  ]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!permissions.canEditProfile) {
      setFeedback({
        type: 'denied',
        text: `Profile editing is locked while your lifecycle status is "${permissions.lifecycleState}".`,
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await updateOwnCandidateProfile(authUid, form, { isDemoMode: isDemoActive });
      if (res.ok) {
        onProfileSaved({ ...profile, ...res.data });
        setFeedback({ type: 'success', text: res.message });
      } else if (res.errorCode === 'permission-denied') {
        setFeedback({ type: 'denied', text: res.message });
      } else {
        setFeedback({ type: 'warning', text: res.message });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to save profile.' });
    } finally {
      setSaving(false);
    }
  };

  const device = profile.recordingDevice;
  const deviceLabel = device
    ? device.customModel
      ? `${device.brand} (${device.customModel})`
      : `${device.brand} ${device.model}`
    : 'Not specified';

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-[#16324F]">My Profile</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Manage your personal and work preference details. Governance statuses and roles are read-only and controlled by FutureZar backend systems.
            </p>
          </div>
          <Badge variant={permissions.meta.badgeVariant}>{permissions.lifecycleState}</Badge>
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : feedback.type === 'denied'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : feedback.type === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : feedback.type === 'denied' ? (
              <ShieldAlert className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {loading ? (
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="h-14 animate-pulse rounded-xl bg-[#F5F8FA] border border-[#E5EAF0]" />
            ))}
          </div>
        ) : profileEmpty ? (
          <div className="mt-6 rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center">
            <p className="text-sm font-bold text-[#16324F]">No Candidate Profile Record Found</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Complete candidate onboarding via FutureZar backend registration to initialize your Candidate ID and editable profile fields.
            </p>
          </div>
        ) : (
        <form onSubmit={handleSave} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormInput label="Candidate ID (Read-Only)" value={profile.candidateId} disabled />
            <FormInput label="Email Address (Read-Only)" value={profile.email} disabled />
            <FormInput
              label="Full Name"
              value={form.fullName}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            />
            <FormInput
              label="Mobile Number"
              value={form.mobile}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, mobile: e.target.value })}
            />
            <FormSelect
              label="State"
              options={INDIAN_STATES}
              value={form.state}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, state: e.target.value })}
            />
            <FormInput
              label="City"
              value={form.city}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            />
            <FormInput
              label="PIN Code"
              maxLength={6}
              value={form.pinCode}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, pinCode: e.target.value.replace(/\D/g, '') })}
            />
            <FormSelect
              label="Education"
              options={[
                '12th Pass / Higher Secondary',
                'ITI / Diploma',
                'Graduate (B.A / B.Sc / B.Com / B.Tech)',
                'Postgraduate & Above',
              ]}
              value={form.education}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, education: e.target.value })}
            />
            <FormSelect
              label="Work Preference"
              options={['Work From Home / Remote', 'On-Site Field Projects', 'Hybrid (Both Home & Field)']}
              value={form.workPreference}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, workPreference: e.target.value })}
            />
            <FormSelect
              label="Preferred Industry"
              options={INDUSTRIES.map((i) => i.fullTitle)}
              value={form.preferredIndustry}
              disabled={!permissions.canEditProfile}
              onChange={(e) => setForm({ ...form, preferredIndustry: e.target.value })}
            />
          </div>

          <div className="rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  Registered Recording Device
                </div>
                <div className="text-sm font-bold text-[#16324F]">{deviceLabel}</div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B]">
              <Lock className="h-3.5 w-3.5" /> Protected fields cannot be self-modified
            </span>
          </div>

          {permissions.canEditProfile && (
            <div className="flex justify-end">
              <Button type="submit" variant="cta" disabled={saving}>
                {saving ? 'Saving...' : 'Save Editable Profile Fields'}
              </Button>
            </div>
          )}
        </form>
        )}
      </Card>

      {/* Complete Lifecycle Status History Timeline */}
      <CandidateStatusHistoryCard history={statusHistory} loading={loading} />
    </div>
  );
}
