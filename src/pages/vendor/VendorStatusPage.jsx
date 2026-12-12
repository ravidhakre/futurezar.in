import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { collection, doc, limit, query, where } from 'firebase/firestore';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  LogOut,
  MailCheck,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import LiveStatusBadge from '../../components/common/LiveStatusBadge';
import { FormInput, FormSelect } from '../../components/common/FormControls';
import Logo from '../../components/common/Logo';
import { INDIAN_STATES, INDUSTRIES } from '../../data/mock/websiteData';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { serializeSnapshotTimestamp, sortByIsoDesc, useRealtimeBundle } from '../../lib/realtimeFirestore';
import {
  activateApprovedVendorAccount,
  resubmitVendorApplicationAfterRejection,
  submitAdditionalInfoForVendorApp,
} from '../../services/vendorApplicationService';

const INITIAL_STATUS_DATA = {
  applicationsRaw: [],
  approvedVendor: null,
  vendorProfile: null,
  history: [],
  activeLock: null,
};

export default function VendorStatusPage() {
  useDocumentTitle('Vendor Application Status');
  const navigate = useNavigate();
  const { user, emailVerified, isAuthenticated, loading: authLoading, refreshSession, resendVerification, logout } = useAuth();

  const { data: raw, loading, syncStatus } = useRealtimeBundle(
    () => {
      if (!db || !user?.uid) return null;
      return {
        applicationsRaw: {
          type: 'collection',
          query: query(collection(db, 'vendor_applications'), where('applicantUid', '==', user.uid), limit(25)),
        },
        approvedVendor: { type: 'doc', ref: doc(db, 'approved_vendors', user.uid) },
        vendorProfile: { type: 'doc', ref: doc(db, 'vendors', user.uid) },
        history: {
          type: 'collection',
          query: query(collection(db, 'vendor_application_history'), where('applicantUid', '==', user.uid), limit(50)),
          sort: sortByIsoDesc,
        },
        activeLock: { type: 'doc', ref: doc(db, 'vendor_application_locks', user.uid) },
      };
    },
    INITIAL_STATUS_DATA,
    [user?.uid]
  );

  const state = useMemo(() => {
    const applications = (raw.applicationsRaw || [])
      .map((a) => ({
        ...a,
        submittedAtIso: serializeSnapshotTimestamp(a.submittedAt) || a.createdAtIso || '',
      }))
      .sort((a, b) => String(b.submittedAtIso || '').localeCompare(String(a.submittedAtIso || '')));
    return {
      applications,
      latestApplication: applications[0] || null,
      approvedVendor: raw.approvedVendor,
      vendorProfile: raw.vendorProfile,
      history: raw.history || [],
      hasActiveLock: Boolean(raw.activeLock),
    };
  }, [raw]);

  const [activating, setActivating] = useState(false);
  const [resending, setResending] = useState(false);
  const [infoResponse, setInfoResponse] = useState('');
  const [submittingInfo, setSubmittingInfo] = useState(false);
  const [reapplyOpen, setReapplyOpen] = useState(false);
  const [reapplyForm, setReapplyForm] = useState({
    businessName: '',
    ownerName: '',
    mobile: '',
    businessType: '',
    gstNumber: '',
    state: '',
    city: '',
    teamSize: '',
    industryExperience: '',
  });
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    const latest = state.latestApplication;
    if (latest) {
      setReapplyForm({
        businessName: latest.businessName || '',
        ownerName: latest.ownerName || '',
        mobile: latest.mobile || '',
        businessType: latest.businessType || '',
        gstNumber: latest.gstNumber || '',
        state: latest.state || '',
        city: latest.city || '',
        teamSize: latest.teamSize || '',
        industryExperience: latest.industryExperience || '',
      });
    }
    if (state.approvedVendor?.status === 'APPROVED' && state.approvedVendor?.accountStatus === 'ACTIVE' && emailVerified) {
      navigate('/vendor/dashboard', { replace: true });
    }
  }, [state.latestApplication, state.approvedVendor, emailVerified, navigate]);

  const loadState = () => Promise.resolve();

  const handleActivate = async () => {
    setFeedback(null);
    setActivating(true);
    try {
      await activateApprovedVendorAccount(state.latestApplication, state.approvedVendor);
      await refreshSession();
      navigate('/vendor/dashboard', { replace: true });
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to activate Vendor account.' });
    } finally {
      setActivating(false);
    }
  };

  const handleSubmitAdditionalInfo = async (e) => {
    e.preventDefault();
    setFeedback(null);
    setSubmittingInfo(true);
    try {
      await submitAdditionalInfoForVendorApp(state.latestApplication, infoResponse);
      setInfoResponse('');
      setFeedback({
        type: 'success',
        text: 'Additional information submitted. Your application status is now back to Pending Admin Approval.',
      });
      await loadState();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to submit response.' });
    } finally {
      setSubmittingInfo(false);
    }
  };

  const handleReapply = async (e) => {
    e.preventDefault();
    setFeedback(null);
    setSubmittingInfo(true);
    try {
      const res = await resubmitVendorApplicationAfterRejection(reapplyForm);
      setReapplyOpen(false);
      setFeedback({
        type: 'success',
        text: `New Vendor application (${res.applicationRef}) submitted with status Pending Admin Approval.`,
      });
      await loadState();
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to submit new application.' });
    } finally {
      setSubmittingInfo(false);
    }
  };

  const handleResendVerify = async () => {
    setResending(true);
    setFeedback(null);
    try {
      const res = await resendVerification();
      if (res?.alreadyVerified) {
        await refreshSession();
        await loadState();
      } else {
        setFeedback({ type: 'success', text: 'Verification link sent. Please check your inbox and spam folder.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err?.message || 'Unable to send verification link.' });
    } finally {
      setResending(false);
    }
  };

  const app = state.latestApplication;
  const approved = state.approvedVendor;
  const status = app?.status || (approved?.status === 'APPROVED' ? 'Approved' : null);

  return (
    <div className="min-h-screen bg-[#F5F8FA]">
      <header className="border-b border-[#E5EAF0] bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Logo size="sm" />
          <div className="flex items-center gap-3">
            {isAuthenticated && <LiveStatusBadge status={syncStatus} />}
            <Link to="/" className="text-xs font-semibold text-[#64748B] hover:text-[#159BD7]">
              Back to Website
            </Link>
            {isAuthenticated && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await logout().catch(() => {});
                  navigate('/login');
                }}
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {authLoading || loading ? (
          <Card className="py-12 text-center">
            <Loader2 className="mx-auto h-7 w-7 animate-spin text-[#159BD7]" />
            <p className="mt-3 text-sm font-semibold text-[#16324F]">Loading your Vendor application status...</p>
          </Card>
        ) : !isAuthenticated ? (
          <Card className="py-10 text-center">
            <Building2 className="mx-auto h-10 w-10 text-[#159BD7]" />
            <h1 className="mt-4 font-display text-2xl font-extrabold text-[#16324F]">
              Sign In to Check Vendor Application Status
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#64748B]">
              Sign in with the email address used during Vendor registration to view your review status or activate your approved Vendor Portal.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Button to="/login?redirect=%2Fvendor%2Fstatus" variant="cta">
                Sign In <ArrowRight className="h-4 w-4" />
              </Button>
              <Button to="/register?role=vendor" variant="outline">
                New Vendor Application
              </Button>
            </div>
          </Card>
        ) : !app && !approved ? (
          <Card className="py-10 text-center">
            <Building2 className="mx-auto h-10 w-10 text-[#64748B]" />
            <h1 className="mt-4 font-display text-xl font-bold text-[#16324F]">No Vendor Application Found</h1>
            <p className="mt-2 text-sm text-[#64748B]">
              We did not find a Vendor application linked to <strong>{user?.email}</strong>.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Button to="/register?role=vendor" variant="cta">
                Submit Vendor Application
              </Button>
              <Button to="/" variant="outline">
                Back to Website
              </Button>
            </div>
          </Card>
        ) : (
          <div className="space-y-6">
            {feedback && (
              <div
                role="status"
                className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3.5 text-xs font-semibold ${
                  feedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-rose-700'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {/* Main Status Card */}
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#159BD7]">
                      {app?.applicationRef || approved?.applicationRef || 'VENDOR-APP'}
                    </span>
                    <Badge
                      variant={
                        status === 'Approved'
                          ? 'success'
                          : status === 'Rejected'
                            ? 'danger'
                            : status === 'Additional Information Required'
                              ? 'warning'
                              : 'sky'
                      }
                    >
                      {status === 'Pending' ? 'Pending Admin Approval' : status}
                    </Badge>
                  </div>
                  <h1 className="mt-2 font-display text-2xl font-extrabold text-[#16324F]">
                    {app?.businessName || approved?.businessName || 'Vendor Application'}
                  </h1>
                  <p className="mt-1 text-xs text-[#64748B]">
                    Applicant: {app?.ownerName || approved?.ownerName} • {user?.email}
                  </p>
                </div>
                <LiveStatusBadge status={syncStatus} />
              </div>

              {/* Email Verification Banner if not verified */}
              {!emailVerified && (
                <div className="mt-5 flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 sm:flex-row sm:items-center">
                  <div className="flex items-start gap-2.5">
                    <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <div className="font-bold">Email Verification Pending</div>
                      <p className="mt-0.5">
                        Please verify <strong>{user?.email}</strong> using the link sent to your inbox. Email verification is required before activating an approved Vendor account.
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant="cta" disabled={resending} onClick={handleResendVerify}>
                    {resending ? 'Sending...' : 'Resend Verification'}
                  </Button>
                </div>
              )}

              {/* Status-Specific Experience */}
              <div className="mt-5">
                {status === 'Pending' && (
                  <div className="rounded-2xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-5 text-sm text-[#16324F]">
                    <div className="flex items-center gap-2 font-bold">
                      <Clock className="h-5 w-5 text-[#159BD7]" /> Application Pending Admin Approval
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                      Your Vendor application is securely recorded in FutureZar and queued for Super Admin review. FutureZar will notify you by email from <strong>admin@futurezar.ai</strong> once reviewed. Access to the Vendor Dashboard unlocks only after approval and verified account activation.
                    </p>
                  </div>
                )}

                {status === 'Under Review' && (
                  <div className="rounded-2xl border border-[#159BD7]/30 bg-[#EAF7FF]/70 p-5 text-sm text-[#16324F]">
                    <div className="flex items-center gap-2 font-bold">
                      <Info className="h-5 w-5 text-[#159BD7]" /> Application Under Review
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                      Our operations team is currently reviewing your business profile and workforce capacity. You will receive an email notification once a decision is finalized.
                    </p>
                  </div>
                )}

                {status === 'Additional Information Required' && (
                  <div className="space-y-4 rounded-2xl border border-amber-200 bg-amber-50/70 p-5 text-xs text-amber-950">
                    <div className="font-bold text-sm">Additional Information Requested by FutureZar</div>
                    <p className="rounded-xl border border-amber-200 bg-white p-3.5 text-[#16324F]">
                      {app?.additionalInfoRequest || 'Please provide clarifying business or operational details below.'}
                    </p>
                    <form onSubmit={handleSubmitAdditionalInfo} className="space-y-3">
                      <FormInput
                        label="Your Response / Clarifying Details"
                        required
                        value={infoResponse}
                        onChange={(e) => setInfoResponse(e.target.value)}
                        placeholder="Provide requested GST, operational city, or workforce details..."
                      />
                      <Button type="submit" variant="cta" size="sm" disabled={submittingInfo}>
                        {submittingInfo ? 'Submitting...' : 'Submit Requested Information'}
                      </Button>
                    </form>
                  </div>
                )}

                {status === 'Approved' && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-xs text-emerald-950">
                    <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                      <ShieldCheck className="h-5 w-5 text-emerald-600" />
                      {approved?.accountStatus === 'SUSPENDED'
                        ? 'Vendor Account Suspended'
                        : 'Application Approved — Complete Verified Account Activation'}
                    </div>
                    {approved?.accountStatus === 'SUSPENDED' ? (
                      <p className="mt-2 text-rose-800">
                        Your approved Vendor account is currently suspended by FutureZar Super Admin. Contact admin@futurezar.ai for assistance.
                      </p>
                    ) : (
                      <>
                        <p className="mt-1.5 leading-relaxed text-emerald-800">
                          Your Vendor Partner application has been approved by FutureZar Super Admin. Complete verified account linking below to activate your Vendor Dashboard (`/vendor/dashboard`).
                        </p>
                        <div className="mt-4 flex flex-wrap gap-2.5">
                          <Button
                            variant="cta"
                            disabled={!emailVerified || activating}
                            onClick={handleActivate}
                          >
                            {activating ? 'Activating Vendor Portal...' : 'Complete Verified Vendor Activation'}
                            <ArrowRight className="h-4 w-4" />
                          </Button>
                          {!emailVerified && (
                            <Button
                              variant="outline"
                              onClick={async () => {
                                await refreshSession();
                                await loadState();
                              }}
                            >
                              I&apos;ve Verified Email — Refresh
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {status === 'Rejected' && (
                  <div className="space-y-4 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-950">
                    <div className="flex items-center gap-2 text-sm font-bold text-rose-800">
                      <XCircle className="h-5 w-5 text-rose-600" /> Application Not Approved (Rejected)
                    </div>
                    <p className="rounded-xl border border-rose-200 bg-white p-3.5 text-[#16324F]">
                      <strong>Decision Reason:</strong> {app?.rejectionReason || 'Not specified.'}
                    </p>
                    <p className="text-rose-800">
                      Rejected applications cannot access the Vendor Dashboard. Once you have addressed the feedback above, you may submit a new application.
                    </p>
                    {!state.hasActiveLock && !reapplyOpen && (
                      <Button size="sm" variant="primary" onClick={() => setReapplyOpen(true)}>
                        Submit New Application
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Controlled Re-Application Form after Rejection */}
              {reapplyOpen && !state.hasActiveLock && (
                <form onSubmit={handleReapply} className="mt-6 space-y-4 border-t border-[#E5EAF0] pt-5">
                  <h2 className="font-display text-base font-bold text-[#16324F]">Submit Revised Vendor Application</h2>
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <FormInput label="Business Name" required value={reapplyForm.businessName} onChange={(e) => setReapplyForm({ ...reapplyForm, businessName: e.target.value })} />
                    <FormInput label="Owner Name" required value={reapplyForm.ownerName} onChange={(e) => setReapplyForm({ ...reapplyForm, ownerName: e.target.value })} />
                    <FormInput label="Mobile Number" required value={reapplyForm.mobile} onChange={(e) => setReapplyForm({ ...reapplyForm, mobile: e.target.value })} />
                    <FormSelect label="Business Type" required options={['Proprietorship', 'Partnership Firm', 'LLP', 'Private Limited Company']} value={reapplyForm.businessType} onChange={(e) => setReapplyForm({ ...reapplyForm, businessType: e.target.value })} />
                    <FormInput label="GST Number (Optional)" value={reapplyForm.gstNumber} onChange={(e) => setReapplyForm({ ...reapplyForm, gstNumber: e.target.value })} />
                    <FormSelect label="State" required options={INDIAN_STATES} value={reapplyForm.state} onChange={(e) => setReapplyForm({ ...reapplyForm, state: e.target.value })} />
                    <FormInput label="City" required value={reapplyForm.city} onChange={(e) => setReapplyForm({ ...reapplyForm, city: e.target.value })} />
                    <FormSelect label="Team Size" required options={['10 – 25 Workers', '26 – 75 Workers', '76 – 200 Workers', '200+ Workers']} value={reapplyForm.teamSize} onChange={(e) => setReapplyForm({ ...reapplyForm, teamSize: e.target.value })} />
                    <FormSelect label="Industry Experience" required className="sm:col-span-2" options={INDUSTRIES.map((i) => i.fullTitle)} value={reapplyForm.industryExperience} onChange={(e) => setReapplyForm({ ...reapplyForm, industryExperience: e.target.value })} />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setReapplyOpen(false)}>Cancel</Button>
                    <Button type="submit" variant="cta" size="sm" disabled={submittingInfo}>
                      {submittingInfo ? 'Submitting...' : 'Submit Revised Application'}
                    </Button>
                  </div>
                </form>
              )}

              {/* Application Summary Grid */}
              {app && (
                <div className="mt-6 grid grid-cols-2 gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs sm:grid-cols-3">
                  <div>
                    <div className="text-[#64748B]">Business Type</div>
                    <div className="mt-0.5 font-bold text-[#16324F]">{app.businessType || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Location</div>
                    <div className="mt-0.5 font-bold text-[#16324F]">{[app.city, app.state].filter(Boolean).join(', ') || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Team Size</div>
                    <div className="mt-0.5 font-bold text-[#16324F]">{app.teamSize || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Mobile</div>
                    <div className="mt-0.5 font-bold text-[#16324F]">{app.mobile || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Industry</div>
                    <div className="mt-0.5 font-bold text-[#16324F]">{app.industryExperience || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Submitted On</div>
                    <div className="mt-0.5 font-bold text-[#16324F]">
                      {app.submittedAtIso ? new Date(app.submittedAtIso).toLocaleDateString('en-IN') : '—'}
                    </div>
                  </div>
                </div>
              )}
            </Card>

            {/* Immutable Application History */}
            <Card>
              <h2 className="font-display text-base font-bold text-[#16324F]">Application Status History</h2>
              <div className="mt-3 space-y-2">
                {state.history.length === 0 ? (
                  <p className="text-xs text-[#64748B]">No status updates logged yet.</p>
                ) : (
                  state.history.map((h) => (
                    <div key={h.id} className="flex flex-col justify-between gap-1 rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5 text-xs sm:flex-row sm:items-center">
                      <div>
                        <span className="font-bold text-[#16324F]">{h.newStatus || h.action}</span>
                        <span className="ml-2 text-[#64748B]">{h.note}</span>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#64748B]">
                        {h.createdAtIso ? new Date(h.createdAtIso).toLocaleString('en-IN') : 'Recorded'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}
