import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Glasses,
  Laptop,
  Loader2,
  MailCheck,
  Mic,
  PlusCircle,
  ShieldCheck,
  Smartphone,
  Tablet,
  Video,
  Webcam,
} from 'lucide-react';
import Button from '../common/Button';
import { FormCheckbox, FormInput, FormSelect } from '../common/FormControls';
import SearchableSelect from '../common/SearchableSelect';
import InternationalPhoneInput from '../common/InternationalPhoneInput';
import SearchableLanguageSelect from '../common/SearchableLanguageSelect';
import {
  GuidedStepHeader,
  PasswordField,
  ReviewSectionCard,
} from '../auth/GuidedStepHeader';
import { useAuth } from '../../context/AuthContext';
import { useCandidateLanguage } from '../../context/CandidateLanguageContext';
import { mapAuthError } from '../../lib/firebaseAuth';
import { INDIAN_STATES, INDUSTRIES } from '../../data/mock/websiteData';
import { COUNTRIES, DEFAULT_COUNTRY_ISO2, OTHER_COUNTRY_ISO2, getCountryByIso2 } from '../../data/countries';
import { OTHER_STATE_OPTION, getStatesForCountry } from '../../data/countryStates';
import {
  DEFAULT_PORTAL_LANGUAGE,
  formatLanguageOptionLabel,
  getPortalLanguageMeta,
  normalizePortalLanguageCode,
} from '../../i18n/portalLanguages';
import {
  ANDROID_BRANDS,
  INDUSTRY_OTHER_VALUE,
  IPHONE_MODELS,
  OTHER_ANDROID_BRAND,
  OTHER_DEVICE_OPTION_ID,
  OTHER_RECORDING_EQUIPMENT_OPTIONS,
  formatCandidateDeviceSummary,
  formatCandidateIndustryDisplay,
  getModelsForBrand,
  isOtherModelOption,
} from '../../data/deviceModels';
import {
  formatCandidatePhoneDisplay,
  validateInternationalMobile,
} from '../../utils/phoneValidation';
import {
  runValidators,
  validateConfirmPassword,
  validateEmail,
  validatePin,
  validateRequired,
  validateStrongPassword,
} from '../../utils/validation';

const EDUCATION_OPTIONS = [
  '12th Pass / Higher Secondary',
  'ITI / Diploma',
  'Graduate (B.A / B.Sc / B.Com / B.Tech)',
  'Postgraduate & Above',
];

const WORK_PREFERENCE_OPTIONS = [
  'Work From Home / Remote',
  'On-Site Field Projects',
  'Hybrid (Both Home & Field)',
];

const INDUSTRY_OPTIONS = [...INDUSTRIES.map((i) => i.fullTitle), INDUSTRY_OTHER_VALUE];

const EQUIPMENT_ICON_MAP = {
  video: Video,
  glasses: Glasses,
  smartphone: Smartphone,
  mic: Mic,
  camera: Camera,
  webcam: Webcam,
  tablet: Tablet,
  laptop: Laptop,
  plus: PlusCircle,
};

function AndroidMark({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M17.523 15.341a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-11.046 0a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM17.916 10.67l1.644-2.848a.45.45 0 1 0-.78-.45l-1.669 2.89A10.17 10.17 0 0 0 12 9.25c-1.88 0-3.63.483-5.111 1.012L5.22 7.372a.45.45 0 1 0-.78.45l1.644 2.848C3.52 12.064 1.8 14.66 1.5 17.75h21c-.3-3.09-2.02-5.686-4.584-7.08Z" />
    </svg>
  );
}

function AppleMark({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.465 2.21-1.225 3.01-.815.86-2.02 1.52-3.175 1.43-.14-1.1.415-2.26 1.19-3.06.8-.85 2.13-1.48 3.21-1.38Zm3.925 14.37c-.35.81-.765 1.55-1.245 2.23-.65.92-1.185 1.56-1.595 1.91-.635.58-1.315.88-2.045.9-.525 0-1.16-.15-1.9-.46-.74-.3-1.42-.45-2.04-.45-.65 0-1.35.15-2.1.45-.75.31-1.355.47-1.82.48-.705.03-1.405-.28-2.105-.93-.45-.39-1.01-1.06-1.675-2.01-.715-1.01-1.305-2.18-1.765-3.51-.495-1.43-.745-2.82-.745-4.16 0-1.54.385-2.87 1.155-3.99.605-.89 1.41-1.59 2.415-2.1.995-.51 2.07-.77 3.225-.79.635 0 1.465.2 2.495.59 1.025.39 1.685.59 1.98.59.22 0 .955-.23 2.205-.69 1.18-.43 2.175-.61 2.985-.54 2.205.18 3.86 1.05 4.965 2.61-1.97 1.19-2.945 2.86-2.925 5.01.02 1.67.625 3.06 1.815 4.16.54.51 1.17.9 1.89 1.18-.15.45-.315.88-.495 1.3Z" />
    </svg>
  );
}

const INITIAL_CANDIDATE = {
  fullName: '',
  email: '',
  countryCode: DEFAULT_COUNTRY_ISO2,
  locationCountryCode: DEFAULT_COUNTRY_ISO2,
  customCountry: '',
  nationalMobile: '',
  password: '',
  confirmPassword: '',
  state: '',
  customState: '',
  city: '',
  pinCode: '',
  education: '',
  workPreference: '',
  preferredIndustry: '',
  customIndustry: '',
  preferredLanguage: DEFAULT_PORTAL_LANGUAGE,
  knownLanguages: [DEFAULT_PORTAL_LANGUAGE],
  terms: false,
  recordingDevice: {
    deviceCategory: '',
    deviceType: '',
    brand: '',
    model: '',
    customModel: '',
    otherEquipment: [],
    customDeviceName: '',
  },
};

export default function CandidateRegistrationForm() {
  const { isFirebaseConfigured, registerCandidate, resendVerification } = useAuth();
  const { language, dir, t, setLanguage } = useCandidateLanguage();

  const [step, setStep] = useState(1);
  const [form, setForm] = useState(() => {
    const initLang = normalizePortalLanguageCode(language || DEFAULT_PORTAL_LANGUAGE);
    return {
      ...INITIAL_CANDIDATE,
      preferredLanguage: initLang,
      knownLanguages: [initLang],
    };
  });
  const [locationCountryOverridden, setLocationCountryOverridden] = useState(false);
  const [touched, setTouched] = useState({});
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [resendFeedback, setResendFeedback] = useState(null);
  const [submittedPayload, setSubmittedPayload] = useState(null);
  const [authOutcome, setAuthOutcome] = useState(null);

  // Sync preferred language if user changes global language switcher on RegisterPage
  useEffect(() => {
    const normalized = normalizePortalLanguageCode(language);
    setForm((prev) =>
      prev.preferredLanguage === normalized ? prev : { ...prev, preferredLanguage: normalized }
    );
  }, [language]);

  const wizardSteps = useMemo(
    () => [
      { id: 'basic', title: t('regStepBasic'), shortTitle: t('regStepBasic') },
      { id: 'location', title: t('regStepLocation'), shortTitle: t('regStepLocation') },
      { id: 'profile', title: t('regStepDeviceWork'), shortTitle: t('regStepDeviceWork') },
      { id: 'review', title: t('regStepReview'), shortTitle: t('regStepReview') },
    ],
    [t]
  );

  const selectedCountry = useMemo(
    () => getCountryByIso2(form.countryCode) || getCountryByIso2(DEFAULT_COUNTRY_ISO2),
    [form.countryCode]
  );
  const isOtherLocationCountry = form.locationCountryCode === OTHER_COUNTRY_ISO2;
  const selectedLocationCountry = useMemo(
    () =>
      isOtherLocationCountry
        ? { iso2: OTHER_COUNTRY_ISO2, name: form.customCountry.trim() || 'Other', flag: '🌐' }
        : getCountryByIso2(form.locationCountryCode || form.countryCode) || getCountryByIso2(DEFAULT_COUNTRY_ISO2),
    [isOtherLocationCountry, form.customCountry, form.locationCountryCode, form.countryCode]
  );
  const isIndiaLocation = !isOtherLocationCountry && selectedLocationCountry.iso2 === 'IN';
  const isOtherStateSelected = form.state === OTHER_STATE_OPTION;
  const countrySelectOptions = useMemo(
    () => [
      ...COUNTRIES.map((c) => ({ value: c.iso2, label: `${c.flag} ${c.name}` })),
      { value: OTHER_COUNTRY_ISO2, label: '🌐 Other (Enter Manually)' },
    ],
    []
  );
  const availableLocationStates = useMemo(
    () => (isOtherLocationCountry ? [] : getStatesForCountry(selectedLocationCountry.iso2)),
    [isOtherLocationCountry, selectedLocationCountry.iso2]
  );

  const { recordingDevice } = form;
  const isSmartphoneCategory = recordingDevice.deviceCategory === 'Smartphone';
  const isOtherCategory = recordingDevice.deviceCategory === 'Other';
  const isAndroid = isSmartphoneCategory && recordingDevice.deviceType === 'Android';
  const isIphone = isSmartphoneCategory && recordingDevice.deviceType === 'iPhone';
  const isOtherAndroidBrand = isAndroid && recordingDevice.brand === OTHER_ANDROID_BRAND;
  const isOtherModel = isOtherModelOption(recordingDevice.model);
  const needsCustomModel = isSmartphoneCategory && (isOtherAndroidBrand || isOtherModel);
  const hasOtherCustomDeviceSelected =
    isOtherCategory &&
    Array.isArray(recordingDevice.otherEquipment) &&
    recordingDevice.otherEquipment.includes(OTHER_DEVICE_OPTION_ID);
  const isCustomIndustrySelected = form.preferredIndustry === INDUSTRY_OTHER_VALUE;

  const availableModels = useMemo(() => {
    if (isIphone) return IPHONE_MODELS;
    if (isAndroid && recordingDevice.brand && !isOtherAndroidBrand) {
      return getModelsForBrand(recordingDevice.brand);
    }
    return [];
  }, [isAndroid, isIphone, isOtherAndroidBrand, recordingDevice.brand]);

  const selectedDeviceSummary = useMemo(
    () => formatCandidateDeviceSummary(recordingDevice),
    [recordingDevice]
  );

  const formattedReviewPhone = useMemo(() => {
    const check = validateInternationalMobile({
      countryCode: form.countryCode,
      nationalNumber: form.nationalMobile,
      t,
    });
    if (check.valid) {
      return formatCandidatePhoneDisplay({
        dialCode: check.dialCode,
        nationalMobile: check.nationalNumber,
        mobileE164: check.e164,
      });
    }
    return `${selectedCountry?.dialCode || '+91'} ${form.nationalMobile}`.trim();
  }, [form.countryCode, form.nationalMobile, selectedCountry, t]);

  const clearError = (key) => {
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleFieldChange = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'preferredIndustry' && value !== INDUSTRY_OTHER_VALUE) {
        next.customIndustry = '';
      }
      return next;
    });
    clearError(field);
    if (field === 'preferredIndustry' && value !== INDUSTRY_OTHER_VALUE) {
      clearError('customIndustry');
    }

    // Live validation for password & confirmPassword
    if (field === 'password') {
      const pwErr = validateStrongPassword(value, t);
      setErrors((prev) => {
        const next = { ...prev };
        if (touched.password || value.length > 0) {
          if (pwErr) next.password = pwErr;
          else delete next.password;
        }
        if (form.confirmPassword) {
          const confirmErr = validateConfirmPassword(value, form.confirmPassword, t);
          if (confirmErr) next.confirmPassword = confirmErr;
          else delete next.confirmPassword;
        }
        return next;
      });
    } else if (field === 'confirmPassword') {
      const confirmErr = validateConfirmPassword(form.password, value, t);
      setErrors((prev) => {
        const next = { ...prev };
        if (touched.confirmPassword || value.length > 0) {
          if (confirmErr) next.confirmPassword = confirmErr;
          else delete next.confirmPassword;
        }
        return next;
      });
    }
  };

  const handleCountryChange = (iso2) => {
    setForm((prev) => {
      const syncLocation = !locationCountryOverridden;
      const nextLocationCountry = syncLocation ? iso2 : prev.locationCountryCode;
      const locationChanged = prev.locationCountryCode !== nextLocationCountry;
      return {
        ...prev,
        countryCode: iso2,
        locationCountryCode: nextLocationCountry,
        state: locationChanged ? '' : prev.state,
        pinCode: locationChanged ? '' : prev.pinCode,
      };
    });
    if (form.nationalMobile.trim()) {
      const check = validateInternationalMobile({
        countryCode: iso2,
        nationalNumber: form.nationalMobile,
        t,
      });
      setErrors((prev) => {
        const next = { ...prev };
        if (check.valid) delete next.mobile;
        else next.mobile = check.error;
        return next;
      });
    } else {
      clearError('mobile');
    }
  };

  const handleLocationCountryChange = (iso2) => {
    setLocationCountryOverridden(true);
    setForm((prev) => {
      const changed = prev.locationCountryCode !== iso2;
      return {
        ...prev,
        locationCountryCode: iso2,
        customCountry: iso2 === OTHER_COUNTRY_ISO2 ? prev.customCountry : '',
        state: changed ? '' : prev.state,
        customState: changed ? '' : prev.customState,
        pinCode: changed ? '' : prev.pinCode,
      };
    });
    clearError('locationCountryCode');
    clearError('customCountry');
    clearError('state');
    clearError('customState');
    clearError('pinCode');
  };

  const handleNationalMobileChange = (val) => {
    setForm((prev) => ({ ...prev, nationalMobile: val }));
    if (touched.mobile || errors.mobile) {
      const check = validateInternationalMobile({
        countryCode: form.countryCode,
        nationalNumber: val,
        t,
      });
      setErrors((prev) => {
        const next = { ...prev };
        if (check.valid) delete next.mobile;
        else next.mobile = check.error;
        return next;
      });
    }
  };

  const handleMobileBlur = () => {
    setTouched((prev) => ({ ...prev, mobile: true }));
    const check = validateInternationalMobile({
      countryCode: form.countryCode,
      nationalNumber: form.nationalMobile,
      t,
    });
    setErrors((prev) => {
      const next = { ...prev };
      if (check.valid) delete next.mobile;
      else next.mobile = check.error;
      return next;
    });
  };

  const handlePasswordBlur = () => {
    setTouched((prev) => ({ ...prev, password: true }));
    const pwErr = validateStrongPassword(form.password, t);
    setErrors((prev) => {
      const next = { ...prev };
      if (pwErr) next.password = pwErr;
      else delete next.password;
      return next;
    });
  };

  const handleConfirmPasswordBlur = () => {
    setTouched((prev) => ({ ...prev, confirmPassword: true }));
    const confirmErr = validateConfirmPassword(form.password, form.confirmPassword, t);
    setErrors((prev) => {
      const next = { ...prev };
      if (confirmErr) next.confirmPassword = confirmErr;
      else delete next.confirmPassword;
      return next;
    });
  };

  const handleKnownLanguagesChange = (codes) => {
    const clean = Array.isArray(codes)
      ? Array.from(new Set(codes.map((c) => normalizePortalLanguageCode(c)))).slice(0, 30)
      : [];
    setForm((prev) => ({ ...prev, knownLanguages: clean }));
    clearError('knownLanguages');
  };

  // Primary Device Category: mutually exclusive 'Smartphone' vs 'Other'
  const handleDeviceCategorySelect = (category) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice:
        category === 'Smartphone'
          ? {
              deviceCategory: 'Smartphone',
              deviceType: prev.recordingDevice.deviceCategory === 'Smartphone' ? prev.recordingDevice.deviceType : '',
              brand: prev.recordingDevice.deviceCategory === 'Smartphone' ? prev.recordingDevice.brand : '',
              model: prev.recordingDevice.deviceCategory === 'Smartphone' ? prev.recordingDevice.model : '',
              customModel: prev.recordingDevice.deviceCategory === 'Smartphone' ? prev.recordingDevice.customModel : '',
              otherEquipment: [],
              customDeviceName: '',
            }
          : {
              deviceCategory: 'Other',
              deviceType: 'Other',
              brand: '',
              model: '',
              customModel: '',
              otherEquipment:
                prev.recordingDevice.deviceCategory === 'Other'
                  ? prev.recordingDevice.otherEquipment || []
                  : [],
              customDeviceName:
                prev.recordingDevice.deviceCategory === 'Other'
                  ? prev.recordingDevice.customDeviceName || ''
                  : '',
            },
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.deviceCategory;
      delete next.deviceType;
      delete next.brand;
      delete next.model;
      delete next.customModel;
      delete next.otherEquipment;
      delete next.customDeviceName;
      return next;
    });
  };

  const handleDeviceTypeSelect = (deviceType) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        deviceCategory: 'Smartphone',
        deviceType,
        brand: deviceType === 'iPhone' ? 'Apple' : '',
        model: '',
        customModel: '',
        otherEquipment: [],
        customDeviceName: '',
      },
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.deviceCategory;
      delete next.deviceType;
      delete next.brand;
      delete next.model;
      delete next.customModel;
      return next;
    });
  };

  const handleBrandChange = (brand) => {
    const isOtherBrand = brand === OTHER_ANDROID_BRAND;
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        brand,
        model: isOtherBrand ? 'Other' : '',
        customModel: '',
      },
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.brand;
      delete next.model;
      delete next.customModel;
      return next;
    });
  };

  const handleModelChange = (model) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        model,
        customModel: isOtherModelOption(model) ? prev.recordingDevice.customModel : '',
      },
    }));
    clearError('model');
    clearError('customModel');
  };

  const handleCustomModelChange = (customModel) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        customModel,
      },
    }));
    clearError('customModel');
  };

  const handleToggleOtherEquipment = (optionId) => {
    setForm((prev) => {
      const current = Array.isArray(prev.recordingDevice.otherEquipment)
        ? prev.recordingDevice.otherEquipment
        : [];
      const exists = current.includes(optionId);
      const nextEquipment = exists
        ? current.filter((id) => id !== optionId)
        : [...current, optionId];
      const stillHasOther = nextEquipment.includes(OTHER_DEVICE_OPTION_ID);
      return {
        ...prev,
        recordingDevice: {
          ...prev.recordingDevice,
          deviceCategory: 'Other',
          deviceType: 'Other',
          otherEquipment: nextEquipment,
          customDeviceName: stillHasOther ? prev.recordingDevice.customDeviceName : '',
        },
      };
    });
    clearError('otherEquipment');
    if (optionId === OTHER_DEVICE_OPTION_ID) {
      clearError('customDeviceName');
    }
  };

  const handleCustomDeviceNameChange = (customDeviceName) => {
    setForm((prev) => ({
      ...prev,
      recordingDevice: {
        ...prev.recordingDevice,
        customDeviceName,
      },
    }));
    clearError('customDeviceName');
  };

  const validateStep = (targetStep) => {
    if (targetStep === 1) {
      const phoneCheck = validateInternationalMobile({
        countryCode: form.countryCode,
        nationalNumber: form.nationalMobile,
        t,
      });
      return runValidators({
        fullName: validateRequired(form.fullName, t('regFullNameLabel'), t),
        mobile: phoneCheck.valid ? '' : phoneCheck.error,
        email: validateEmail(form.email, t),
        password: validateStrongPassword(form.password, t),
        confirmPassword: validateConfirmPassword(form.password, form.confirmPassword, t),
        knownLanguages:
          Array.isArray(form.knownLanguages) && form.knownLanguages.length > 0
            ? ''
            : t('regKnownLanguagesError'),
      });
    }
    if (targetStep === 2) {
      const postalValidation = isIndiaLocation
        ? validatePin(form.pinCode, t)
        : !form.pinCode.trim()
          ? t('valPinRequired')
          : /^[A-Za-z0-9\s-]{3,12}$/.test(form.pinCode.trim())
            ? ''
            : 'Enter a valid postal code.';
      return runValidators({
        locationCountryCode: validateRequired(form.locationCountryCode, 'Country', t),
        customCountry: isOtherLocationCountry
          ? validateRequired(form.customCountry, 'Country Name', t)
          : '',
        state: validateRequired(form.state, t('regStateLabel'), t),
        customState: isOtherStateSelected
          ? validateRequired(form.customState, 'State / Region Name', t)
          : '',
        city: validateRequired(form.city, t('regCityLabel'), t),
        pinCode: postalValidation,
      });
    }
    if (targetStep === 3) {
      const deviceErrors = {};
      if (!recordingDevice.deviceCategory) {
        deviceErrors.deviceCategory = t('valDeviceCategoryRequired');
      } else if (recordingDevice.deviceCategory === 'Smartphone') {
        deviceErrors.deviceType = validateRequired(
          recordingDevice.deviceType,
          t('regSmartphoneOsLabel'),
          t
        );
        if (isAndroid) {
          deviceErrors.brand = validateRequired(recordingDevice.brand, 'Android Brand', t);
        }
        if (recordingDevice.deviceType && !isOtherAndroidBrand) {
          deviceErrors.model = validateRequired(
            recordingDevice.model,
            isIphone ? 'iPhone Model' : 'Device Model',
            t
          );
        }
        if (needsCustomModel) {
          deviceErrors.customModel = validateRequired(
            recordingDevice.customModel,
            'Your Device Model',
            t
          );
        }
      } else if (recordingDevice.deviceCategory === 'Other') {
        if (!Array.isArray(recordingDevice.otherEquipment) || recordingDevice.otherEquipment.length === 0) {
          deviceErrors.otherEquipment = t('valOtherEquipmentRequired');
        }
        if (hasOtherCustomDeviceSelected && !recordingDevice.customDeviceName.trim()) {
          deviceErrors.customDeviceName = t('valOtherCustomDeviceRequired');
        }
      }

      return runValidators({
        ...deviceErrors,
        education: validateRequired(form.education, t('regEducationLabel'), t),
        workPreference: validateRequired(form.workPreference, t('regWorkPrefLabel'), t),
        preferredIndustry: validateRequired(form.preferredIndustry, t('regIndustryLabel'), t),
        customIndustry: isCustomIndustrySelected
          ? form.customIndustry.trim()
            ? ''
            : t('valCustomIndustryRequired')
          : '',
      });
    }
    return runValidators({
      terms: form.terms ? '' : t('valTermsRequired'),
    });
  };

  const handleNext = (e) => {
    e?.preventDefault();
    setAuthError('');
    if (step === 1) {
      setTouched((prev) => ({ ...prev, mobile: true, password: true, confirmPassword: true }));
    }
    const stepErrs = validateStep(step);
    setErrors(stepErrs);
    if (Object.keys(stepErrs).length > 0) return;
    setStep((prev) => Math.min(4, prev + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBack = () => {
    setAuthError('');
    setErrors({});
    setStep((prev) => Math.max(1, prev - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const jumpToStep = (target) => {
    setAuthError('');
    setErrors({});
    setStep(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const allErrors = {
      ...validateStep(1),
      ...validateStep(2),
      ...validateStep(3),
      ...validateStep(4),
    };
    setErrors(allErrors);
    if (Object.keys(allErrors).length > 0) {
      if (allErrors.fullName || allErrors.mobile || allErrors.email || allErrors.password || allErrors.confirmPassword) {
        setStep(1);
      } else if (allErrors.state || allErrors.city || allErrors.pinCode) {
        setStep(2);
      } else if (
        allErrors.deviceCategory ||
        allErrors.deviceType ||
        allErrors.brand ||
        allErrors.model ||
        allErrors.customModel ||
        allErrors.otherEquipment ||
        allErrors.customDeviceName ||
        allErrors.education ||
        allErrors.workPreference ||
        allErrors.preferredIndustry ||
        allErrors.customIndustry
      ) {
        setStep(3);
      }
      return;
    }

    const phoneCheck = validateInternationalMobile({
      countryCode: form.countryCode,
      nationalNumber: form.nationalMobile,
      t,
    });
    const countryMeta = getCountryByIso2(form.countryCode) || getCountryByIso2(DEFAULT_COUNTRY_ISO2);
    const locationCountryMeta =
      getCountryByIso2(form.locationCountryCode || form.countryCode) || getCountryByIso2(DEFAULT_COUNTRY_ISO2);

    const normalizedDevice =
      recordingDevice.deviceCategory === 'Smartphone'
        ? {
            deviceCategory: 'Smartphone',
            deviceType: recordingDevice.deviceType,
            brand: isIphone ? 'Apple' : recordingDevice.brand,
            model: isOtherAndroidBrand ? 'Other' : recordingDevice.model,
            customModel: needsCustomModel ? recordingDevice.customModel.trim() : '',
            otherEquipment: [],
            customDeviceName: '',
          }
        : {
            deviceCategory: 'Other',
            deviceType: 'Other',
            brand: '',
            model: '',
            customModel: '',
            otherEquipment: Array.isArray(recordingDevice.otherEquipment)
              ? [...recordingDevice.otherEquipment]
              : [],
            customDeviceName: hasOtherCustomDeviceSelected
              ? recordingDevice.customDeviceName.trim()
              : '',
          };

    const payload = {
      fullName: form.fullName.trim(),
      email: form.email.trim(),
      // Store country, dialCode, nationalMobile & normalized E.164 separately,
      // plus mobile set to E.164 for full international display & backward compatibility.
      country: isOtherLocationCountry
        ? form.customCountry.trim()
        : locationCountryMeta?.name || 'India',
      locationCountryCode: isOtherLocationCountry
        ? OTHER_COUNTRY_ISO2
        : locationCountryMeta?.iso2 || DEFAULT_COUNTRY_ISO2,
      countryCode: countryMeta?.iso2 || DEFAULT_COUNTRY_ISO2,
      dialCode: phoneCheck.dialCode || countryMeta?.dialCode || '+91',
      nationalMobile: phoneCheck.nationalNumber || form.nationalMobile.trim(),
      mobileE164: phoneCheck.e164 || `${countryMeta?.dialCode || '+91'}${form.nationalMobile.replace(/\D/g, '')}`,
      mobile: phoneCheck.e164 || form.nationalMobile.trim(),
      state: isOtherStateSelected ? form.customState.trim() : form.state.trim(),
      city: form.city.trim(),
      pinCode: form.pinCode.trim(),
      education: form.education,
      workPreference: form.workPreference,
      preferredIndustry: form.preferredIndustry,
      customIndustry: isCustomIndustrySelected ? form.customIndustry.trim() : '',
      preferredLanguage: normalizePortalLanguageCode(form.preferredLanguage),
      knownLanguages:
        Array.isArray(form.knownLanguages) && form.knownLanguages.length > 0
          ? form.knownLanguages.map((c) => normalizePortalLanguageCode(c))
          : [normalizePortalLanguageCode(form.preferredLanguage)],
      termsAccepted: form.terms,
      recordingDevice: normalizedDevice,
    };

    if (!isFirebaseConfigured) {
      setAuthError('Account registration is temporarily unavailable. Please try again shortly.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await registerCandidate({
        email: payload.email,
        password: form.password,
        fullName: payload.fullName,
        profilePayload: payload,
      });
      setAuthOutcome({
        authCreated: true,
        verificationSent: Boolean(result.verificationSent),
        profilePersisted: Boolean(result.profilePersisted),
        profilePersistenceNote: result.profilePersistenceNote || '',
      });
      setSubmittedPayload(payload);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setAuthError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedPayload && authOutcome?.authCreated) {
    return (
      <div dir={dir} className="mx-auto max-w-xl rounded-3xl border border-[#E5EAF0] bg-white p-6 shadow-card sm:p-10">
        <div className="text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EAF7FF] text-[#159BD7] ring-8 ring-[#EAF7FF]/60">
            <MailCheck className="h-8 w-8" />
          </div>

          <span className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-[#FF8A35]/30 bg-orange-50 px-3.5 py-1 text-xs font-semibold text-[#E67420]">
            {t('regVerifyPendingBadge')}
          </span>

          <h2 className="mt-3 font-display text-2xl font-extrabold text-[#16324F] sm:text-3xl">
            {t('regVerifyTitle')}
          </h2>

          <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
            {t('regVerifyDesc')}
          </p>

          <div className="mt-5 rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] px-5 py-4 text-xs leading-relaxed text-[#64748B]">
            Please check your inbox and spam folder. Once you verify your email address, you can sign in to your FutureZar account.
          </div>

          {authOutcome?.profilePersisted === false && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-xs text-amber-900"
            >
              <strong>Profile Sync Pending:</strong> Your login account was created, and your profile record will finish syncing automatically when you sign in.
              {authOutcome.profilePersistenceNote ? ` (${authOutcome.profilePersistenceNote})` : ''}
            </div>
          )}

          {resendFeedback && (
            <div
              role="status"
              className={`mt-4 rounded-xl border px-4 py-3 text-xs font-semibold ${
                resendFeedback.type === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {resendFeedback.text}
            </div>
          )}

          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <Button
              variant="cta"
              size="lg"
              disabled={resendingEmail}
              className="w-full sm:w-auto"
              onClick={async () => {
                setResendingEmail(true);
                setResendFeedback(null);
                try {
                  const res = await resendVerification();
                  if (res?.alreadyVerified) {
                    setResendFeedback({
                      type: 'success',
                      text: 'Your email address is already verified. You can now sign in to your FutureZar account.',
                    });
                  } else {
                    setResendFeedback({
                      type: 'success',
                      text: 'A new verification link has been sent. Please check your inbox and spam folder.',
                    });
                  }
                } catch (err) {
                  setResendFeedback({
                    type: 'error',
                    text: mapAuthError(err),
                  });
                } finally {
                  setResendingEmail(false);
                }
              }}
            >
              {resendingEmail ? 'Sending Verification Email...' : t('regResendLink')}
            </Button>

            <Button to="/login" variant="primary" size="lg" className="w-full sm:w-auto">
              {t('regGoToLogin')} <ArrowRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="mt-4">
            <Button to="/" variant="ghost" size="sm">
              <ArrowLeft className="h-4 w-4" /> Back to Website
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div dir={dir} className="fz-auth-glass-card mx-auto w-full max-w-3xl rounded-3xl">
      <GuidedStepHeader
        badge={t('regWizardBadge')}
        title={t('regWizardTitle')}
        subtitle={t('regWizardSubtitle')}
        steps={wizardSteps}
        currentStep={step}
        onStepClick={jumpToStep}
      />

      <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-8">
        {authError && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{authError}</span>
          </div>
        )}

        {/* STEP 1: BASIC INFORMATION */}
        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">{t('regStep1Title')}</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">{t('regStep1Subtitle')}</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormInput
                id="cand-fullName"
                label={t('regFullNameLabel')}
                required
                autoComplete="name"
                value={form.fullName}
                onChange={(e) => handleFieldChange('fullName', e.target.value)}
                error={errors.fullName}
                placeholder={t('regFullNamePlaceholder')}
              />

              <InternationalPhoneInput
                id="cand-mobile"
                label={t('regMobileLabel')}
                required
                countryCode={form.countryCode}
                value={form.nationalMobile}
                onCountryChange={handleCountryChange}
                onNumberChange={handleNationalMobileChange}
                onBlur={handleMobileBlur}
                placeholder={t('regMobilePlaceholder')}
                error={errors.mobile}
              />

              <FormInput
                id="cand-email"
                label={t('regEmailLabel')}
                type="email"
                required
                autoComplete="email"
                className="sm:col-span-2"
                value={form.email}
                onChange={(e) => handleFieldChange('email', e.target.value)}
                error={errors.email}
                placeholder={t('regEmailPlaceholder')}
              />

              <PasswordField
                id="cand-password"
                label={t('regPasswordLabel')}
                value={form.password}
                onChange={(e) => handleFieldChange('password', e.target.value)}
                onBlur={handlePasswordBlur}
                error={errors.password}
                placeholder={t('regPasswordPlaceholder')}
                showChecklist
                t={t}
              />

              <PasswordField
                id="cand-confirm-password"
                label={t('regConfirmPasswordLabel')}
                value={form.confirmPassword}
                onChange={(e) => handleFieldChange('confirmPassword', e.target.value)}
                onBlur={handleConfirmPasswordBlur}
                error={errors.confirmPassword}
                placeholder={t('regConfirmPasswordPlaceholder')}
                t={t}
              />

              <SearchableLanguageSelect
                id="cand-known-languages"
                multiple
                required
                label={t('regKnownLanguagesLabel')}
                helper={t('regKnownLanguagesHelper')}
                placeholder={t('regKnownLanguagesPlaceholder')}
                className="sm:col-span-2"
                countryIso2={form.countryCode}
                values={form.knownLanguages}
                onChange={handleKnownLanguagesChange}
                error={errors.knownLanguages}
              />
            </div>
          </div>
        )}

        {/* STEP 2: LOCATION */}
        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">{t('regStep2Title')}</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">{t('regStep2Subtitle')}</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SearchableSelect
                id="cand-location-country"
                label="Country"
                required
                options={countrySelectOptions}
                value={form.locationCountryCode}
                onChange={handleLocationCountryChange}
                placeholder="Select country"
                searchPlaceholder="Search any country (India, USA, UK, UAE...)"
                error={errors.locationCountryCode}
              />

              {isOtherLocationCountry && (
                <FormInput
                  id="cand-custom-country"
                  label="Enter Country Name"
                  required
                  value={form.customCountry}
                  onChange={(e) => handleFieldChange('customCountry', e.target.value)}
                  error={errors.customCountry}
                  placeholder="Type your country name"
                />
              )}

              {availableLocationStates.length > 0 ? (
                <SearchableSelect
                  id="cand-state"
                  label={t('regStateLabel')}
                  required
                  options={availableLocationStates}
                  value={form.state}
                  onChange={(val) => {
                    handleFieldChange('state', val);
                    if (val !== OTHER_STATE_OPTION) {
                      handleFieldChange('customState', '');
                    }
                  }}
                  placeholder={`Select state / region (${selectedLocationCountry.name})`}
                  searchPlaceholder={`Search state in ${selectedLocationCountry.name}...`}
                  error={errors.state}
                />
              ) : (
                <FormInput
                  id="cand-state"
                  label={t('regStateLabel')}
                  required
                  autoComplete="address-level1"
                  value={form.state}
                  onChange={(e) => handleFieldChange('state', e.target.value)}
                  error={errors.state}
                  placeholder={`State / Province (${selectedLocationCountry?.name || 'International'})`}
                />
              )}

              {isOtherStateSelected && (
                <FormInput
                  id="cand-custom-state"
                  label="Enter State / Province / Region"
                  required
                  className="sm:col-span-2"
                  value={form.customState}
                  onChange={(e) => handleFieldChange('customState', e.target.value)}
                  error={errors.customState}
                  placeholder={`Enter your state, province, or union territory in ${selectedLocationCountry.name}`}
                />
              )}

              <FormInput
                id="cand-city"
                label={t('regCityLabel')}
                required
                autoComplete="address-level2"
                value={form.city}
                onChange={(e) => handleFieldChange('city', e.target.value)}
                error={errors.city}
                placeholder={isIndiaLocation ? t('regCityPlaceholder') : 'Enter city'}
              />

              <FormInput
                id="cand-pin"
                label={t('regPinLabel')}
                inputMode={isIndiaLocation ? 'numeric' : 'text'}
                required
                maxLength={isIndiaLocation ? 6 : 12}
                autoComplete="postal-code"
                value={form.pinCode}
                onChange={(e) =>
                  handleFieldChange(
                    'pinCode',
                    isIndiaLocation
                      ? e.target.value.replace(/\D/g, '').slice(0, 6)
                      : e.target.value.slice(0, 12)
                  )
                }
                error={errors.pinCode}
                placeholder={isIndiaLocation ? t('regPinPlaceholder') : 'Postal / ZIP code'}
              />
            </div>
          </div>
        )}

        {/* STEP 3: RECORDING DEVICE & WORK PREFERENCES */}
        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">{t('regStep3Title')}</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">{t('regStep3Subtitle')}</p>
            </div>

            {/* Recording Device Selector — Primary Choice: Smartphone vs Other */}
            <div className="rounded-2xl border border-[#E5EAF0] bg-[#F8FAFC] p-4 sm:p-5">
              <p className="mb-2.5 text-sm font-semibold text-[#16324F]">
                {t('regDevicePrimaryLabel')} <span className="text-[#FF8A35]">*</span>
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  {
                    id: 'Smartphone',
                    title: t('regDeviceSmartphoneTitle'),
                    subtitle: t('regDeviceSmartphoneSubtitle'),
                    Icon: Smartphone,
                  },
                  {
                    id: 'Other',
                    title: t('regDeviceOtherTitle'),
                    subtitle: t('regDeviceOtherSubtitle'),
                    Icon: Camera,
                  },
                ].map((opt) => {
                  const selected = recordingDevice.deviceCategory === opt.id;
                  const IconComp = opt.Icon;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleDeviceCategorySelect(opt.id)}
                      className={`relative flex items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition-all ${
                        selected
                          ? 'border-[#159BD7] bg-[#EAF7FF]'
                          : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/50'
                      }`}
                    >
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                          selected ? 'bg-[#159BD7] text-white' : 'bg-[#F5F8FA] text-[#16324F]'
                        }`}
                      >
                        <IconComp className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 pr-5">
                        <div className="font-display text-sm font-bold text-[#16324F]">
                          {opt.title}
                        </div>
                        <div className="text-[11px] leading-snug text-[#64748B]">
                          {opt.subtitle}
                        </div>
                      </div>
                      {selected && (
                        <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#159BD7] text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {errors.deviceCategory && (
                <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.deviceCategory}</p>
              )}

              {/* BRANCH A: SMARTPHONE -> ANDROID / IPHONE */}
              {isSmartphoneCategory && (
                <div className="mt-5 border-t border-[#E5EAF0] pt-4">
                  <p className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                    {t('regSmartphoneOsLabel')} <span className="text-[#FF8A35]">*</span>
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      {
                        id: 'Android',
                        title: t('regAndroidTitle'),
                        subtitle: t('regAndroidSubtitle'),
                        Icon: AndroidMark,
                      },
                      {
                        id: 'iPhone',
                        title: t('regIphoneTitle'),
                        subtitle: t('regIphoneSubtitle'),
                        Icon: AppleMark,
                      },
                    ].map((opt) => {
                      const selected = recordingDevice.deviceType === opt.id;
                      const IconComp = opt.Icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => handleDeviceTypeSelect(opt.id)}
                          className={`relative flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition-all ${
                            selected
                              ? 'border-[#159BD7] bg-[#EAF7FF]'
                              : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/50'
                          }`}
                        >
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                              selected ? 'bg-[#159BD7] text-white' : 'bg-[#F5F8FA] text-[#16324F]'
                            }`}
                          >
                            <IconComp className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 pr-5">
                            <div className="font-display text-sm font-bold text-[#16324F]">
                              {opt.title}
                            </div>
                            <div className="truncate text-[11px] text-[#64748B]">
                              {opt.subtitle}
                            </div>
                          </div>
                          {selected && (
                            <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#159BD7] text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {errors.deviceType && (
                    <p className="mt-1.5 text-xs font-medium text-rose-600">{errors.deviceType}</p>
                  )}

                  {recordingDevice.deviceType && (
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {isAndroid && (
                        <SearchableSelect
                          id="cand-android-brand"
                          label="Android Brand"
                          required
                          options={ANDROID_BRANDS}
                          value={recordingDevice.brand}
                          onChange={handleBrandChange}
                          placeholder="Select brand"
                          searchPlaceholder="Search brand (Samsung, OnePlus, Redmi)..."
                          error={errors.brand}
                          emptyHint="No matching brand. Select 'Other Android Brand'."
                        />
                      )}

                      {isIphone && (
                        <div>
                          <label className="mb-1.5 block text-sm font-semibold text-[#16324F]">
                            Device Brand
                          </label>
                          <div className="flex min-h-[44px] items-center justify-between rounded-xl border border-[#159BD7]/30 bg-white px-3.5 py-2 text-sm font-semibold text-[#16324F]">
                            <span className="inline-flex items-center gap-2">
                              <AppleMark className="h-4 w-4" /> Apple
                            </span>
                            <span className="text-[11px] font-semibold text-[#159BD7]">Auto</span>
                          </div>
                        </div>
                      )}

                      {isAndroid && recordingDevice.brand && !isOtherAndroidBrand && (
                        <SearchableSelect
                          id="cand-device-model"
                          label={`${recordingDevice.brand} Model`}
                          required
                          options={availableModels}
                          value={recordingDevice.model}
                          onChange={handleModelChange}
                          placeholder={`Search ${recordingDevice.brand} model`}
                          searchPlaceholder={`Type ${recordingDevice.brand} model...`}
                          error={errors.model}
                          emptyHint={`Not listed? Choose "Other ${recordingDevice.brand} Model".`}
                        />
                      )}

                      {isIphone && (
                        <SearchableSelect
                          id="cand-iphone-model"
                          label="iPhone Model"
                          required
                          options={IPHONE_MODELS}
                          value={recordingDevice.model}
                          onChange={handleModelChange}
                          placeholder="Search or select iPhone model"
                          searchPlaceholder="Type iPhone model (e.g., 16 Pro, 15)..."
                          error={errors.model}
                          emptyHint='Not listed? Choose "Other iPhone Model".'
                        />
                      )}

                      {needsCustomModel && (
                        <FormInput
                          id="cand-custom-model"
                          label="Enter Your Device Model"
                          required
                          className={isOtherAndroidBrand ? '' : 'sm:col-span-2'}
                          value={recordingDevice.customModel}
                          onChange={(e) => handleCustomModelChange(e.target.value)}
                          error={errors.customModel}
                          placeholder="Enter exact smartphone model name"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* BRANCH B: OTHER -> MULTI-SELECT RECORDING EQUIPMENT CHECKBOX CARDS */}
              {isOtherCategory && (
                <div className="mt-5 border-t border-[#E5EAF0] pt-4">
                  <div className="mb-3">
                    <p className="text-sm font-semibold text-[#16324F]">
                      {t('regOtherEquipmentLabel')} <span className="text-[#FF8A35]">*</span>
                    </p>
                    <p className="mt-0.5 text-xs text-[#64748B]">{t('regOtherEquipmentHelper')}</p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {OTHER_RECORDING_EQUIPMENT_OPTIONS.map((item) => {
                      const checked =
                        Array.isArray(recordingDevice.otherEquipment) &&
                        recordingDevice.otherEquipment.includes(item.id);
                      const ItemIcon = EQUIPMENT_ICON_MAP[item.iconKey] || Camera;
                      return (
                        <label
                          key={item.id}
                          htmlFor={`equip-${item.id}`}
                          className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 transition-all ${
                            checked
                              ? 'border-[#159BD7] bg-[#EAF7FF]/80 shadow-xs'
                              : 'border-[#E5EAF0] bg-white hover:border-[#159BD7]/45'
                          }`}
                        >
                          <input
                            id={`equip-${item.id}`}
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleOtherEquipment(item.id)}
                            className="sr-only"
                          />
                          <span
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                              checked
                                ? 'border-[#159BD7] bg-[#159BD7] text-white'
                                : 'border-slate-300 bg-white text-transparent'
                            }`}
                            aria-hidden="true"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </span>
                          <span
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                              checked
                                ? 'bg-white text-[#159BD7]'
                                : 'bg-[#F5F8FA] text-[#64748B]'
                            }`}
                          >
                            <ItemIcon className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold leading-snug text-[#16324F]">
                              {item.label}
                            </span>
                            {item.description && (
                              <span className="mt-0.5 block text-[11px] leading-snug text-[#64748B]">
                                {item.description}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  {errors.otherEquipment && (
                    <p className="mt-2 text-xs font-medium text-rose-600">{errors.otherEquipment}</p>
                  )}

                  {hasOtherCustomDeviceSelected && (
                    <div className="mt-4">
                      <FormInput
                        id="cand-other-device-name"
                        label={t('regOtherCustomDeviceLabel')}
                        required
                        value={recordingDevice.customDeviceName}
                        onChange={(e) => handleCustomDeviceNameChange(e.target.value)}
                        error={errors.customDeviceName}
                        placeholder={t('regOtherCustomDevicePlaceholder')}
                      />
                    </div>
                  )}
                </div>
              )}

              {selectedDeviceSummary && (
                <div className="mt-4 inline-flex max-w-full items-center gap-2 rounded-xl border border-[#159BD7]/25 bg-white px-3 py-1.5 text-xs font-semibold text-[#16324F]">
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#159BD7]" />
                  <span className="truncate">{selectedDeviceSummary}</span>
                </div>
              )}
            </div>

            {/* Education & Work Preferences */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormSelect
                id="cand-education"
                label={t('regEducationLabel')}
                required
                placeholder={t('regEducationPlaceholder')}
                options={EDUCATION_OPTIONS}
                value={form.education}
                onChange={(e) => handleFieldChange('education', e.target.value)}
                error={errors.education}
              />
              <FormSelect
                id="cand-work-pref"
                label={t('regWorkPrefLabel')}
                required
                placeholder={t('regWorkPrefPlaceholder')}
                options={WORK_PREFERENCE_OPTIONS}
                value={form.workPreference}
                onChange={(e) => handleFieldChange('workPreference', e.target.value)}
                error={errors.workPreference}
              />
              <FormSelect
                id="cand-industry"
                label={t('regIndustryLabel')}
                required
                placeholder={t('regIndustryPlaceholder')}
                className="sm:col-span-2"
                options={INDUSTRY_OPTIONS}
                value={form.preferredIndustry}
                onChange={(e) => handleFieldChange('preferredIndustry', e.target.value)}
                error={errors.preferredIndustry}
              />

              {isCustomIndustrySelected && (
                <FormInput
                  id="cand-custom-industry"
                  label={t('regCustomIndustryLabel')}
                  required
                  className="sm:col-span-2"
                  value={form.customIndustry}
                  onChange={(e) => handleFieldChange('customIndustry', e.target.value)}
                  error={errors.customIndustry}
                  placeholder={t('regCustomIndustryPlaceholder')}
                />
              )}
            </div>
          </div>
        )}

        {/* STEP 4: REVIEW & SUBMIT */}
        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#16324F]">{t('regStep4Title')}</h2>
              <p className="mt-0.5 text-xs text-[#64748B]">{t('regStep4Subtitle')}</p>
            </div>

            <ReviewSectionCard
              title={t('regStep1Title')}
              onEdit={() => jumpToStep(1)}
              items={[
                { label: t('regFullNameLabel'), value: form.fullName },
                { label: t('regMobileLabel'), value: formattedReviewPhone },
                {
                  label: t('regWebsiteLanguageLabel'),
                  value: formatLanguageOptionLabel(getPortalLanguageMeta(form.preferredLanguage)),
                },
                {
                  label: t('regKnownLanguagesLabel'),
                  value: (form.knownLanguages || [])
                    .map((code) => formatLanguageOptionLabel(getPortalLanguageMeta(code)))
                    .join(', '),
                  fullWidth: true,
                },
                { label: t('regEmailLabel'), value: form.email, fullWidth: true },
              ]}
            />

            <ReviewSectionCard
              title={t('regStep2Title')}
              onEdit={() => jumpToStep(2)}
              items={[
                {
                  label: 'Country',
                  value: isOtherLocationCountry
                    ? form.customCountry.trim()
                    : `${selectedLocationCountry?.flag || ''} ${selectedLocationCountry?.name || 'India'}`,
                },
                {
                  label: t('regStateLabel'),
                  value: isOtherStateSelected ? form.customState.trim() : form.state,
                },
                { label: t('regCityLabel'), value: form.city },
                { label: t('regPinLabel'), value: form.pinCode },
              ]}
            />

            <ReviewSectionCard
              title={t('regStep3Title')}
              onEdit={() => jumpToStep(3)}
              items={[
                {
                  label: t('regDevicePrimaryLabel'),
                  value: selectedDeviceSummary || recordingDevice.deviceCategory || recordingDevice.deviceType,
                  fullWidth: true,
                },
                { label: t('regEducationLabel'), value: form.education },
                { label: t('regWorkPrefLabel'), value: form.workPreference },
                {
                  label: t('regIndustryLabel'),
                  value: formatCandidateIndustryDisplay({
                    preferredIndustry: form.preferredIndustry,
                    customIndustry: form.customIndustry,
                  }),
                  fullWidth: true,
                },
              ]}
            />

            <div className="rounded-2xl border border-[#E5EAF0] bg-white p-4">
              <FormCheckbox
                id="cand-terms"
                checked={form.terms}
                onChange={(e) => handleFieldChange('terms', e.target.checked)}
                error={errors.terms}
                label={
                  <span className="text-xs leading-relaxed text-[#64748B]">
                    I agree to FutureZar&apos;s{' '}
                    <Link to="/terms-and-conditions" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                      Terms &amp; Conditions
                    </Link>{' '}
                    and{' '}
                    <Link to="/privacy-policy" target="_blank" className="font-semibold text-[#159BD7] hover:underline">
                      Privacy Policy
                    </Link>
                    , and understand that participation is project-based with no registration fee.
                  </span>
                }
              />
            </div>
          </div>
        )}

        {/* Wizard Footer Navigation */}
        <div className="mt-7 flex flex-col-reverse items-center justify-between gap-3 border-t border-[#E5EAF0] pt-5 sm:flex-row">
          {step > 1 ? (
            <Button type="button" variant="outline" size="md" className="w-full sm:w-auto" onClick={handleBack} disabled={submitting}>
              <ArrowLeft className="h-4 w-4" /> {t('regBtnBack')}
            </Button>
          ) : (
            <div className="inline-flex items-center gap-1.5 text-xs text-[#64748B]">
              <ShieldCheck className="h-4 w-4 text-[#159BD7]" />
              <span>No registration fee • Email verification required</span>
            </div>
          )}

          {step < 4 ? (
            <Button key="cand-next" type="button" variant="primary" size="md" className="w-full sm:w-auto" onClick={handleNext}>
              {t('regBtnContinue')} <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button key="cand-submit" type="submit" variant="cta" size="lg" className="w-full sm:w-auto" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> {t('regBtnCreating')}
                </>
              ) : (
                <>
                  {t('regBtnCreateAccount')} <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
