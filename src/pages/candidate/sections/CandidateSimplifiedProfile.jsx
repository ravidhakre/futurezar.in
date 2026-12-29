import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Globe,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  MailCheck,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import { Card } from '../../../components/common/Card';
import Badge from '../../../components/common/Badge';
import Button from '../../../components/common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../../../components/common/FormControls';
import { PasswordField } from '../../../components/auth/GuidedStepHeader';
import SearchableLanguageSelect from '../../../components/common/SearchableLanguageSelect';
import InternationalPhoneInput from '../../../components/common/InternationalPhoneInput';
import { INDIAN_STATES, INDUSTRIES } from '../../../data/mock/websiteData';
import { DEFAULT_COUNTRY_ISO2, getCountryByIso2 } from '../../../data/countries';
import {
  INDUSTRY_OTHER_VALUE,
  formatCandidateDeviceSummary,
  formatCandidateIndustryDisplay,
} from '../../../data/deviceModels';
import {
  formatCandidatePhoneDisplay,
  validateInternationalMobile,
} from '../../../utils/phoneValidation';
import { updateOwnCandidateProfile } from '../../../services/candidateService';
import {
  ACCOUNT_TYPES,
  saveCandidateBankTransferDetails,
  saveCandidatePanForTds,
  validateBankTransferForm,
  validatePanNumber,
} from '../../../services/candidatePortalSparkService';
import {
  changeCurrentUserPassword,
  mapAuthError,
  sendPasswordReset,
} from '../../../lib/firebaseAuth';
import {
  validateConfirmPassword,
  validatePin,
  validateStrongPassword,
} from '../../../utils/validation';
import { useAuth } from '../../../context/AuthContext';
import { useCandidateLanguage } from '../../../context/CandidateLanguageContext';
import {
  formatLanguageOptionLabel,
  getPortalLanguageMeta,
} from '../../../i18n/portalLanguages';

export default function CandidateSimplifiedProfile({
  profile,
  payoutProfile,
  permissions,
  loading = false,
  profileEmpty = false,
  authUid,
  onProfileSaved,
  onPayoutUpdated,
}) {
  const navigate = useNavigate();
  const { user, emailVerified, logout } = useAuth();
  const { language, savingLanguage, t, setLanguage } = useCandidateLanguage();
  const [selectedLangDraft, setSelectedLangDraft] = useState(language);
  const [langFeedback, setLangFeedback] = useState(null);

  useEffect(() => {
    setSelectedLangDraft(language);
  }, [language]);

  const handleSavePortalLanguage = async (e) => {
    e.preventDefault();
    setLangFeedback(null);
    const res = await setLanguage(selectedLangDraft);
    const meta = getPortalLanguageMeta(selectedLangDraft);
    if (res?.ok) {
      setLangFeedback({
        type: 'success',
        text: t('langSavedSuccess', { language: formatLanguageOptionLabel(meta) }),
      });
    } else {
      setLangFeedback({
        type: 'error',
        text: res?.message || 'Unable to save preferred language.',
      });
    }
  };

  // 1. Personal Information Form State
  const initialPersonal = {
    fullName: profile.fullName || '',
    countryCode: profile.countryCode || DEFAULT_COUNTRY_ISO2,
    nationalMobile:
      profile.nationalMobile ||
      String(profile.mobile || '').replace(/^\+\d{1,3}/, '').replace(/\D/g, ''),
    state: profile.state || '',
    city: profile.city || '',
    pinCode: profile.pinCode || '',
    education: profile.education || '',
    workPreference: profile.workPreference || '',
    preferredIndustry: profile.preferredIndustry || '',
    customIndustry: profile.customIndustry || '',
  };
  const [editingPersonal, setEditingPersonal] = useState(false);
  const [personalForm, setPersonalForm] = useState(initialPersonal);
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [personalFeedback, setPersonalFeedback] = useState(null);

  useEffect(() => {
    setPersonalForm({
      fullName: profile.fullName || '',
      countryCode: profile.countryCode || DEFAULT_COUNTRY_ISO2,
      nationalMobile:
        profile.nationalMobile ||
        String(profile.mobile || '').replace(/^\+\d{1,3}/, '').replace(/\D/g, ''),
      state: profile.state || '',
      city: profile.city || '',
      pinCode: profile.pinCode || '',
      education: profile.education || '',
      workPreference: profile.workPreference || '',
      preferredIndustry: profile.preferredIndustry || '',
      customIndustry: profile.customIndustry || '',
    });
  }, [
    profile.fullName,
    profile.mobile,
    profile.countryCode,
    profile.nationalMobile,
    profile.state,
    profile.city,
    profile.pinCode,
    profile.education,
    profile.workPreference,
    profile.preferredIndustry,
    profile.customIndustry,
  ]);

  // 2. PAN Details (TDS Purpose Only — NO Verification)
  const [editingPan, setEditingPan] = useState(false);
  const [panInput, setPanInput] = useState('');
  const [panConsent, setPanConsent] = useState(false);
  const [savingPan, setSavingPan] = useState(false);
  const [panFeedback, setPanFeedback] = useState(null);

  // 3. Bank Details (Payment Transfer — Masked Display, Confirm Account Match)
  const [editingBank, setEditingBank] = useState(false);
  const [bankForm, setBankForm] = useState({
    accountHolderName: payoutProfile?.accountHolderName || profile.fullName || '',
    bankName: payoutProfile?.bankName || '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: payoutProfile?.ifscCode || '',
    accountType: payoutProfile?.accountType || 'Savings',
    bankConsentAccepted: false,
  });
  const [bankErrors, setBankErrors] = useState({});
  const [savingBank, setSavingBank] = useState(false);
  const [bankFeedback, setBankFeedback] = useState(null);

  useEffect(() => {
    if (!editingBank) {
      setBankForm((prev) => ({
        ...prev,
        accountHolderName: payoutProfile?.accountHolderName || profile.fullName || '',
        bankName: payoutProfile?.bankName || '',
        ifscCode: payoutProfile?.ifscCode || '',
        accountType: payoutProfile?.accountType || 'Savings',
        accountNumber: '',
        confirmAccountNumber: '',
        bankConsentAccepted: false,
      }));
    }
  }, [payoutProfile, profile.fullName, editingBank]);

  // 4. Password Change & Reset
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [pwFieldErrors, setPwFieldErrors] = useState({});
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [changingPw, setChangingPw] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [securityFeedback, setSecurityFeedback] = useState(null);

  const isIndiaProfile = (personalForm.countryCode || DEFAULT_COUNTRY_ISO2) === 'IN';

  const handleSavePersonal = async (e) => {
    e.preventDefault();
    if (!permissions.canEditProfile) {
      setPersonalFeedback({
        type: 'error',
        text: `Profile editing is locked while your account status is "${permissions.lifecycleState}".`,
      });
      return;
    }
    const phoneCheck = validateInternationalMobile({
      countryCode: personalForm.countryCode,
      nationalNumber: personalForm.nationalMobile,
      t,
    });
    if (!phoneCheck.valid) {
      setPersonalFeedback({ type: 'error', text: phoneCheck.error });
      return;
    }
    const trimmedState = String(personalForm.state || '').trim();
    const trimmedPin = String(personalForm.pinCode || '').trim();
    if (!trimmedState) {
      setPersonalFeedback({
        type: 'error',
        text: isIndiaProfile ? 'Please select your state.' : 'Please enter your state or region.',
      });
      return;
    }
    if (isIndiaProfile) {
      const pinErr = validatePin(trimmedPin, t);
      if (pinErr) {
        setPersonalFeedback({ type: 'error', text: pinErr });
        return;
      }
    } else if (!trimmedPin || !/^[A-Za-z0-9\s-]{3,12}$/.test(trimmedPin)) {
      setPersonalFeedback({
        type: 'error',
        text: 'Please enter a valid postal code (3–12 letters or digits).',
      });
      return;
    }
    if (
      personalForm.preferredIndustry === INDUSTRY_OTHER_VALUE &&
      !String(personalForm.customIndustry || '').trim()
    ) {
      setPersonalFeedback({ type: 'error', text: t('valCustomIndustryRequired') });
      return;
    }

    const countryMeta = getCountryByIso2(personalForm.countryCode) || getCountryByIso2(DEFAULT_COUNTRY_ISO2);
    const updatePayload = {
      fullName: personalForm.fullName.trim(),
      country: countryMeta?.name || 'India',
      countryCode: countryMeta?.iso2 || DEFAULT_COUNTRY_ISO2,
      dialCode: phoneCheck.dialCode,
      nationalMobile: phoneCheck.nationalNumber,
      mobileE164: phoneCheck.e164,
      mobile: phoneCheck.e164,
      state: trimmedState,
      city: String(personalForm.city || '').trim(),
      pinCode: trimmedPin,
      education: personalForm.education,
      workPreference: personalForm.workPreference,
      preferredIndustry: personalForm.preferredIndustry,
      customIndustry:
        personalForm.preferredIndustry === INDUSTRY_OTHER_VALUE
          ? personalForm.customIndustry.trim()
          : '',
    };

    setSavingPersonal(true);
    setPersonalFeedback(null);
    try {
      const res = await updateOwnCandidateProfile(authUid, updatePayload, { isDemoMode: false });
      if (res.ok) {
        onProfileSaved({ ...profile, ...res.data });
        setEditingPersonal(false);
        setPersonalFeedback({ type: 'success', text: 'Personal information updated successfully.' });
      } else {
        setPersonalFeedback({ type: 'error', text: res.message || 'Unable to save changes.' });
      }
    } catch (err) {
      setPersonalFeedback({ type: 'error', text: err?.message || 'Unable to save profile.' });
    } finally {
      setSavingPersonal(false);
    }
  };

  const handleCancelPersonal = () => {
    setPersonalForm(initialPersonal);
    setEditingPersonal(false);
    setPersonalFeedback(null);
  };

  const handleSavePan = async (e) => {
    e.preventDefault();
    setPanFeedback(null);
    const check = validatePanNumber(panInput);
    if (!check.valid) {
      setPanFeedback({ type: 'error', text: check.error });
      return;
    }
    if (check.normalized && !panConsent) {
      setPanFeedback({ type: 'error', text: 'Please confirm the TDS consent notice before saving PAN.' });
      return;
    }
    setSavingPan(true);
    try {
      await saveCandidatePanForTds(authUid, {
        panNumber: check.normalized,
        panConsentAccepted: panConsent,
      });
      setPanInput('');
      setPanConsent(false);
      setEditingPan(false);
      setPanFeedback({
        type: 'success',
        text: check.normalized
          ? 'PAN details saved securely for TDS records (stored without external verification).'
          : 'PAN details cleared from your TDS record.',
      });
      if (onPayoutUpdated) onPayoutUpdated();
    } catch (err) {
      setPanFeedback({ type: 'error', text: err?.message || 'Unable to save PAN details.' });
    } finally {
      setSavingPan(false);
    }
  };

  const handleSaveBank = async (e) => {
    e.preventDefault();
    setBankFeedback(null);
    const check = validateBankTransferForm(bankForm);
    setBankErrors(check.errors);
    if (!check.valid) return;

    setSavingBank(true);
    try {
      await saveCandidateBankTransferDetails(authUid, bankForm);
      setEditingBank(false);
      setBankForm((prev) => ({
        ...prev,
        accountNumber: '',
        confirmAccountNumber: '',
        bankConsentAccepted: false,
      }));
      setBankFeedback({
        type: 'success',
        text: 'Bank transfer details saved securely. Only the last four digits are shown in normal views.',
      });
      if (onPayoutUpdated) onPayoutUpdated();
    } catch (err) {
      setBankFeedback({ type: 'error', text: err?.message || 'Unable to save bank details.' });
    } finally {
      setSavingBank(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setSecurityFeedback(null);
    if (!pwForm.currentPassword) {
      setSecurityFeedback({ type: 'error', text: 'Enter your current password.' });
      return;
    }
    const newPwErr = validateStrongPassword(pwForm.newPassword, t);
    const confirmPwErr = validateConfirmPassword(pwForm.newPassword, pwForm.confirmPassword, t);
    setPwFieldErrors({ newPassword: newPwErr, confirmPassword: confirmPwErr });
    if (newPwErr || confirmPwErr) {
      setSecurityFeedback({ type: 'error', text: newPwErr || confirmPwErr });
      return;
    }
    setChangingPw(true);
    try {
      await changeCurrentUserPassword({
        currentPassword: pwForm.currentPassword,
        newPassword: pwForm.newPassword,
      });
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPwFieldErrors({});
      setSecurityFeedback({
        type: 'success',
        text: 'Your password has been updated securely via Firebase Authentication.',
      });
    } catch (err) {
      setSecurityFeedback({ type: 'error', text: mapAuthError(err) });
    } finally {
      setChangingPw(false);
    }
  };

  const handleSendPasswordReset = async () => {
    const email = user?.email || profile?.email;
    if (!email) return;
    setSendingReset(true);
    setSecurityFeedback(null);
    try {
      await sendPasswordReset(email);
      setSecurityFeedback({
        type: 'success',
        text: `Password reset instructions have been requested for ${email}. Please check your inbox and spam folder.`,
      });
    } catch (err) {
      setSecurityFeedback({ type: 'error', text: mapAuthError(err) });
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

  const deviceLabel = formatCandidateDeviceSummary(profile.recordingDevice) || 'Not specified';
  const industryOptions = [...INDUSTRIES.map((i) => i.fullTitle), INDUSTRY_OTHER_VALUE];

  return (
    <div className="space-y-6">
      {/* 0. PORTAL LANGUAGE SETTINGS */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-[#16324F]">
                {t('profileLanguageSectionTitle')}
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                {t('profileLanguageSectionDesc')}
              </p>
            </div>
          </div>
        </div>

        {langFeedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              langFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {langFeedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{langFeedback.text}</span>
          </div>
        )}

        <form onSubmit={handleSavePortalLanguage} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 max-w-md">
            <SearchableLanguageSelect
              id="profile-preferred-language"
              label={t('portalLanguage')}
              countryIso2={profile.countryCode || DEFAULT_COUNTRY_ISO2}
              value={selectedLangDraft}
              onChange={(code) => setSelectedLangDraft(code)}
            />
          </div>
          <Button type="submit" size="md" variant="primary" disabled={savingLanguage}>
            {savingLanguage ? t('btnSaving') : t('btnSaveLanguage')}
          </Button>
        </form>
      </Card>

      {/* 1. PERSONAL INFORMATION */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <User className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-extrabold text-[#16324F]">{t('profileHeading')}</h1>
              <p className="mt-0.5 text-sm text-[#64748B]">
                {t('profileSubtitle')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {permissions.canEditProfile && !editingPersonal && !profileEmpty && (
              <Button size="sm" variant="primary" onClick={() => setEditingPersonal(true)}>
                {t('btnEdit')}
              </Button>
            )}
          </div>
        </div>

        {personalFeedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              personalFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {personalFeedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{personalFeedback.text}</span>
          </div>
        )}

        {loading ? (
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="h-14 animate-pulse rounded-xl border border-[#E5EAF0] bg-[#F5F8FA]" />
            ))}
          </div>
        ) : profileEmpty ? (
          <div className="mt-6 rounded-2xl border border-dashed border-[#E5EAF0] bg-[#F5F8FA] p-6 text-center text-xs text-[#64748B]">
            Your candidate profile record has not been provisioned yet.
          </div>
        ) : (
          <form onSubmit={handleSavePersonal} className="mt-6 space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <FormInput label="Candidate ID (Read-Only)" value={profile.candidateId || '—'} disabled />
              <FormInput label="Email Address (Read-Only)" value={profile.email || user?.email || ''} disabled />
              <FormInput
                label="Full Name"
                value={personalForm.fullName}
                disabled={!editingPersonal}
                onChange={(e) => setPersonalForm({ ...personalForm, fullName: e.target.value })}
              />
              {editingPersonal ? (
                <div className="md:col-span-2 lg:col-span-1">
                  <InternationalPhoneInput
                    id="profile-mobile"
                    label={t('regMobileLabel')}
                    required
                    countryCode={personalForm.countryCode}
                    nationalNumber={personalForm.nationalMobile}
                    onCountryChange={(iso2) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        countryCode: iso2,
                        state: prev.countryCode !== iso2 ? '' : prev.state,
                      }))
                    }
                    onNumberChange={(val) =>
                      setPersonalForm((prev) => ({ ...prev, nationalMobile: val }))
                    }
                  />
                </div>
              ) : (
                <FormInput
                  label={t('regMobileLabel')}
                  value={formatCandidatePhoneDisplay(profile)}
                  disabled
                />
              )}
              {isIndiaProfile ? (
                <FormSelect
                  label="State"
                  options={INDIAN_STATES}
                  value={personalForm.state}
                  disabled={!editingPersonal}
                  onChange={(e) => setPersonalForm({ ...personalForm, state: e.target.value })}
                />
              ) : (
                <FormInput
                  label="State / Region"
                  value={personalForm.state}
                  disabled={!editingPersonal}
                  placeholder="Enter state, province, or region"
                  onChange={(e) => setPersonalForm({ ...personalForm, state: e.target.value })}
                />
              )}
              <FormInput
                label="City"
                value={personalForm.city}
                disabled={!editingPersonal}
                onChange={(e) => setPersonalForm({ ...personalForm, city: e.target.value })}
              />
              <FormInput
                label={isIndiaProfile ? 'PIN Code' : 'Postal / ZIP Code'}
                inputMode={isIndiaProfile ? 'numeric' : 'text'}
                maxLength={isIndiaProfile ? 6 : 12}
                value={personalForm.pinCode}
                disabled={!editingPersonal}
                placeholder={isIndiaProfile ? '6-digit PIN code' : '3–12 character postal code'}
                onChange={(e) =>
                  setPersonalForm({
                    ...personalForm,
                    pinCode: isIndiaProfile
                      ? e.target.value.replace(/\D/g, '').slice(0, 6)
                      : e.target.value.slice(0, 12),
                  })
                }
              />
              <FormSelect
                label="Education"
                options={[
                  '12th Pass / Higher Secondary',
                  'ITI / Diploma',
                  'Graduate (B.A / B.Sc / B.Com / B.Tech)',
                  'Postgraduate & Above',
                ]}
                value={personalForm.education}
                disabled={!editingPersonal}
                onChange={(e) => setPersonalForm({ ...personalForm, education: e.target.value })}
              />
              <FormSelect
                label="Work Preference"
                options={[
                  'Work From Home / Remote',
                  'On-Site Field Projects',
                  'Hybrid (Both Home & Field)',
                ]}
                value={personalForm.workPreference}
                disabled={!editingPersonal}
                onChange={(e) => setPersonalForm({ ...personalForm, workPreference: e.target.value })}
              />
              {editingPersonal ? (
                <>
                  <FormSelect
                    label={t('regIndustryLabel')}
                    options={industryOptions}
                    value={personalForm.preferredIndustry}
                    onChange={(e) =>
                      setPersonalForm({
                        ...personalForm,
                        preferredIndustry: e.target.value,
                        customIndustry:
                          e.target.value === INDUSTRY_OTHER_VALUE ? personalForm.customIndustry : '',
                      })
                    }
                  />
                  {personalForm.preferredIndustry === INDUSTRY_OTHER_VALUE && (
                    <FormInput
                      label={t('regCustomIndustryLabel')}
                      required
                      value={personalForm.customIndustry}
                      onChange={(e) =>
                        setPersonalForm({ ...personalForm, customIndustry: e.target.value })
                      }
                      placeholder={t('regCustomIndustryPlaceholder')}
                    />
                  )}
                </>
              ) : (
                <FormInput
                  label={t('regIndustryLabel')}
                  value={formatCandidateIndustryDisplay(profile)}
                  disabled
                />
              )}
            </div>

            {/* Registered Device (Read-Only) */}
            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 sm:flex-row sm:items-center">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                    Registered Device (Read-Only)
                  </div>
                  <div className="text-sm font-bold text-[#16324F]">{deviceLabel}</div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B]">
                <Lock className="h-3.5 w-3.5" /> Role, UID, status &amp; wallet balance are protected
              </span>
            </div>

            {editingPersonal && (
              <div className="flex flex-wrap justify-end gap-2.5">
                <Button type="button" variant="outline" onClick={handleCancelPersonal} disabled={savingPersonal}>
                  Cancel Changes
                </Button>
                <Button type="submit" variant="cta" disabled={savingPersonal}>
                  {savingPersonal ? 'Saving Changes...' : 'Save Changes'}
                </Button>
              </div>
            )}
          </form>
        )}
      </Card>

      {/* 2. PAN DETAILS FOR TDS RECORDS (OPTIONAL, NO VERIFICATION CLAIM) */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-[#FF8A35]">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-[#16324F]">
                  PAN Details for TDS Records
                </h2>
                <Badge variant="neutral">Optional • Self-Declared</Badge>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Collected solely for statutory TDS / tax record keeping when applicable. No PAN verification is performed here.
              </p>
            </div>
          </div>
          {!editingPan && (
            <Button size="sm" variant="outline" onClick={() => setEditingPan(true)}>
              {payoutProfile?.hasPan ? 'Update PAN' : 'Add PAN (Optional)'}
            </Button>
          )}
        </div>

        {panFeedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              panFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {panFeedback.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>{panFeedback.text}</span>
          </div>
        )}

        {!editingPan ? (
          <div className="mt-4 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs">
            {payoutProfile?.hasPan ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[#64748B]">Saved PAN (Masked)</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-[#16324F]">
                    {payoutProfile.panMasked}
                  </div>
                </div>
                <span className="rounded-full border border-[#E5EAF0] bg-white px-3 py-1 text-[11px] font-semibold text-[#64748B]">
                  Recorded for TDS Only (Unverified)
                </span>
              </div>
            ) : (
              <p className="text-[#64748B]">
                No PAN number added yet. PAN is optional until required for applicable tax / TDS processing.
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={handleSavePan} className="mt-4 space-y-4">
            <FormInput
              id="cand-pan-tds"
              label="PAN Number (10 Characters — Optional)"
              maxLength={10}
              value={panInput}
              onChange={(e) => setPanInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
              placeholder="e.g., ABCDE1234F (leave blank to clear)"
            />
            <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-3.5 text-xs text-[#16324F]">
              <p className="font-semibold">TDS Privacy &amp; Access Notice</p>
              <p className="mt-1 text-[#64748B] leading-relaxed">
                Your PAN is collected strictly for statutory TDS / tax reporting records. Access is restricted by Firestore Security Rules to your account and authorized Finance / Super Admin personnel only — never visible to HR, Team Leaders, other candidates, or general employees.
              </p>
              <div className="mt-3">
                <FormCheckbox
                  id="cand-pan-consent"
                  checked={panConsent}
                  onChange={(e) => setPanConsent(e.target.checked)}
                  label="I voluntarily provide my PAN strictly for FutureZar TDS and tax compliance records."
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingPan(false);
                  setPanInput('');
                  setPanConsent(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={savingPan}>
                {savingPan ? 'Saving...' : 'Save PAN Details'}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* 3. BANK DETAILS FOR PAYMENT TRANSFER */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5EAF0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-[#16324F]">
                  Bank Details for Payment Transfer
                </h2>
                <Badge variant={payoutProfile?.bankReady ? 'sky' : 'neutral'}>
                  {payoutProfile?.bankReady ? 'Saved (Self-Declared)' : 'Not Added'}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Required to submit wallet withdrawal requests. Only the last four digits are displayed after saving.
              </p>
            </div>
          </div>
          {!editingBank && (
            <Button size="sm" variant="primary" onClick={() => setEditingBank(true)}>
              {payoutProfile?.bankReady ? 'Update Bank Details' : 'Add Bank Details'}
            </Button>
          )}
        </div>

        {bankFeedback && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              bankFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {bankFeedback.type === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>{bankFeedback.text}</span>
          </div>
        )}

        {!editingBank ? (
          <div className="mt-4 rounded-2xl border border-[#E5EAF0] bg-[#F5F8FA] p-4 text-xs">
            {payoutProfile?.bankReady ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <div className="text-[#64748B]">Account Holder</div>
                  <div className="mt-0.5 font-bold text-[#16324F]">{payoutProfile.accountHolderName}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Bank Name</div>
                  <div className="mt-0.5 font-bold text-[#16324F]">{payoutProfile.bankName}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Account Number (Masked)</div>
                  <div className="mt-0.5 font-mono font-bold text-[#16324F]">
                    {payoutProfile.maskedAccountNumber}
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">IFSC / Type</div>
                  <div className="mt-0.5 font-bold text-[#16324F]">
                    {payoutProfile.ifscCode} • {payoutProfile.accountType}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-[#64748B]">
                No bank details saved yet. Add your bank account to request withdrawals from your wallet.
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={handleSaveBank} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormInput
                id="bank-holder"
                label="Account Holder Name"
                required
                value={bankForm.accountHolderName}
                onChange={(e) => setBankForm({ ...bankForm, accountHolderName: e.target.value })}
                error={bankErrors.accountHolderName}
                placeholder="Full name as per bank passbook"
              />
              <FormInput
                id="bank-name"
                label="Bank Name"
                required
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                error={bankErrors.bankName}
                placeholder="e.g., State Bank of India, HDFC Bank"
              />
              <FormInput
                id="bank-account"
                label="Account Number"
                type="password"
                inputMode="numeric"
                required
                value={bankForm.accountNumber}
                onChange={(e) =>
                  setBankForm({ ...bankForm, accountNumber: e.target.value.replace(/\D/g, '').slice(0, 18) })
                }
                error={bankErrors.accountNumber}
                placeholder="Enter 9–18 digit account number"
              />
              <FormInput
                id="bank-confirm-account"
                label="Confirm Account Number"
                inputMode="numeric"
                required
                value={bankForm.confirmAccountNumber}
                onChange={(e) =>
                  setBankForm({
                    ...bankForm,
                    confirmAccountNumber: e.target.value.replace(/\D/g, '').slice(0, 18),
                  })
                }
                error={bankErrors.confirmAccountNumber}
                placeholder="Re-enter account number to confirm"
              />
              <FormInput
                id="bank-ifsc"
                label="IFSC Code"
                required
                maxLength={11}
                value={bankForm.ifscCode}
                onChange={(e) =>
                  setBankForm({
                    ...bankForm,
                    ifscCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11),
                  })
                }
                error={bankErrors.ifscCode}
                placeholder="e.g., SBIN0001234"
              />
              <FormSelect
                id="bank-type"
                label="Account Type"
                required
                options={ACCOUNT_TYPES}
                value={bankForm.accountType}
                onChange={(e) => setBankForm({ ...bankForm, accountType: e.target.value })}
                error={bankErrors.accountType}
              />
            </div>

            <div className="rounded-xl border border-[#159BD7]/25 bg-[#EAF7FF]/60 p-3.5 text-xs text-[#16324F]">
              <p className="font-semibold">Payment Transfer Consent &amp; Security Notice</p>
              <p className="mt-1 text-[#64748B] leading-relaxed">
                Full account details are restricted strictly to authorized Finance / Super Admin roles for payment processing. Automated bank verification (penny-drop) is not active on this plan; please verify your account number and IFSC carefully.
              </p>
              <div className="mt-3">
                <FormCheckbox
                  id="bank-consent"
                  checked={bankForm.bankConsentAccepted}
                  onChange={(e) => setBankForm({ ...bankForm, bankConsentAccepted: e.target.checked })}
                  label="I authorize FutureZar to use these bank account details to transfer my approved payout withdrawals."
                  error={bankErrors.bankConsentAccepted}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingBank(false);
                  setBankErrors({});
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="cta" size="sm" disabled={savingBank}>
                {savingBank ? 'Saving...' : 'Save Bank Details'}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* 4. PASSWORD, EMAIL VERIFICATION & ACCOUNT SECURITY */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="flex items-start gap-3 border-b border-[#E5EAF0] pb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF7FF] text-[#159BD7]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">Change Password</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Re-authenticates your current session and updates your password directly through Firebase Authentication.
              </p>
            </div>
          </div>

          {securityFeedback && (
            <div
              role="status"
              className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
                securityFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {securityFeedback.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldAlert className="h-4 w-4 shrink-0" />
              )}
              <span>{securityFeedback.text}</span>
            </div>
          )}

          <form onSubmit={handleChangePassword} noValidate className="mt-4 space-y-4">
            <div>
              <label htmlFor="cand-cur-pw" className="mb-1 block text-xs font-semibold text-[#16324F]">
                Current Password
              </label>
              <div className="relative">
                <input
                  id="cand-cur-pw"
                  type={showCurrentPw ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={pwForm.currentPassword}
                  onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                  className="w-full rounded-xl border border-[#E5EAF0] bg-white px-3.5 py-2.5 pr-10 text-sm text-[#16324F] focus:border-[#159BD7] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw((prev) => !prev)}
                  aria-label={showCurrentPw ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#16324F]"
                >
                  {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <PasswordField
              id="cand-new-pw"
              label="New Password"
              value={pwForm.newPassword}
              onChange={(e) => {
                const val = e.target.value;
                setPwForm((prev) => ({ ...prev, newPassword: val }));
                setPwFieldErrors((prev) => ({
                  ...prev,
                  newPassword: validateStrongPassword(val, t),
                  ...(pwForm.confirmPassword
                    ? { confirmPassword: validateConfirmPassword(val, pwForm.confirmPassword, t) }
                    : {}),
                }));
              }}
              onBlur={() =>
                setPwFieldErrors((prev) => ({
                  ...prev,
                  newPassword: validateStrongPassword(pwForm.newPassword, t),
                }))
              }
              error={pwFieldErrors.newPassword}
              showChecklist
              t={t}
            />

            <PasswordField
              id="cand-cnf-pw"
              label="Confirm New Password"
              value={pwForm.confirmPassword}
              onChange={(e) => {
                const val = e.target.value;
                setPwForm((prev) => ({ ...prev, confirmPassword: val }));
                setPwFieldErrors((prev) => ({
                  ...prev,
                  confirmPassword: validateConfirmPassword(pwForm.newPassword, val, t),
                }));
              }}
              onBlur={() =>
                setPwFieldErrors((prev) => ({
                  ...prev,
                  confirmPassword: validateConfirmPassword(pwForm.newPassword, pwForm.confirmPassword, t),
                }))
              }
              error={pwFieldErrors.confirmPassword}
              placeholder="Re-enter new password"
              t={t}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={handleSendPasswordReset}
                disabled={sendingReset}
                className="text-xs font-semibold text-[#159BD7] hover:underline disabled:opacity-50"
              >
                {sendingReset ? 'Sending reset link...' : 'Forgot Password? Send Reset Email'}
              </button>
              <Button type="submit" variant="cta" size="sm" disabled={changingPw}>
                {changingPw ? 'Updating Password...' : 'Update Password'}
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
                <h2 className="font-display text-lg font-bold text-[#16324F]">Account Security</h2>
                <p className="mt-0.5 text-xs text-[#64748B]">Verification &amp; session information</p>
              </div>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#64748B]">
                  <MailCheck className="h-4 w-4 text-[#159BD7]" /> Email Verification
                </span>
                <Badge variant={emailVerified ? 'success' : 'warning'}>
                  {emailVerified ? 'Verified' : 'Pending'}
                </Badge>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5">
                <span className="font-semibold text-[#64748B]">Registered Email</span>
                <span className="font-bold text-[#16324F] truncate max-w-[180px]">{user?.email || profile.email}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5">
                <span className="font-semibold text-[#64748B]">Last Sign-In</span>
                <span className="font-semibold text-[#16324F]">
                  {user?.metadata?.lastSignInTime
                    ? new Date(user.metadata.lastSignInTime).toLocaleString('en-IN')
                    : 'Active Session'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-[#E5EAF0] bg-[#F5F8FA] px-3.5 py-2.5">
                <span className="font-semibold text-[#64748B]">Account Created</span>
                <span className="font-semibold text-[#16324F]">
                  {user?.metadata?.creationTime
                    ? new Date(user.metadata.creationTime).toLocaleDateString('en-IN')
                    : profile.joinedDate || '—'}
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
              <LogOut className="h-4 w-4" /> Sign Out of FutureZar
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
