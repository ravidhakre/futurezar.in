import {
  CandidateProfileCreateInput,
  CandidateProfileUpdateInput,
  RecordingDevice,
} from '../types/candidate';

export const ALLOWED_CANDIDATE_EDITABLE_KEYS = new Set<string>([
  'fullName',
  'mobile',
  'state',
  'city',
  'pinCode',
  'education',
  'workPreference',
  'preferredIndustry',
  'recordingDevice',
]);

export const FORBIDDEN_CANDIDATE_MUTATION_KEYS = new Set<string>([
  'uid',
  'candidateId',
  'email',
  'emailVerified',
  'role',
  'roles',
  'customClaims',
  'permissions',
  'lifecycleState',
  'approvalStatus',
  'kycStatus',
  'verificationStatus',
  'agreementStatus',
  'trainingStatus',
  'approvedWorkHours',
  'pendingWorkHours',
  'paymentRate',
  'walletBalance',
  'totalEarnings',
  'pendingPayout',
  'assignedProjectId',
  'adminReviewNotes',
  'opsNotes',
  'screeningNotes',
]);

const MOBILE_REGEX = /^[6-9]\d{9}$/;
const PIN_REGEX = /^\d{6}$/;

export interface ValidationOutcome<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

function cleanString(val: unknown, maxLen = 120): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

function validateRecordingDevice(raw: unknown): ValidationOutcome<RecordingDevice> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'recordingDevice must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const deviceType = obj.deviceType;
  if (deviceType !== 'Android' && deviceType !== 'iPhone') {
    return { ok: false, error: 'recordingDevice.deviceType must be "Android" or "iPhone".' };
  }
  const brand = cleanString(obj.brand, 60);
  if (!brand) return { ok: false, error: 'recordingDevice.brand is required.' };
  if (deviceType === 'iPhone' && brand !== 'Apple') {
    return { ok: false, error: 'recordingDevice.brand must be "Apple" for iPhone.' };
  }
  const model = cleanString(obj.model, 80);
  if (!model) return { ok: false, error: 'recordingDevice.model is required.' };

  const customModel = typeof obj.customModel === 'string' ? obj.customModel.trim().slice(0, 80) : '';
  const needsCustom =
    brand === 'Other Android Brand' || model.toLowerCase().startsWith('other');
  if (needsCustom && !customModel) {
    return { ok: false, error: 'recordingDevice.customModel is required for unlisted devices.' };
  }

  return {
    ok: true,
    data: {
      deviceType,
      brand,
      model,
      customModel: needsCustom ? customModel : '',
    },
  };
}

export function validateCandidateCreateInput(
  raw: unknown
): ValidationOutcome<CandidateProfileCreateInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid candidate payload.' };
  }
  const input = raw as Record<string, unknown>;

  for (const key of Object.keys(input)) {
    if (FORBIDDEN_CANDIDATE_MUTATION_KEYS.has(key)) {
      return { ok: false, error: `Field "${key}" is server-controlled and cannot be supplied by clients.` };
    }
    if (!ALLOWED_CANDIDATE_EDITABLE_KEYS.has(key) && key !== 'termsAccepted') {
      return { ok: false, error: `Unknown field "${key}" is not allowed.` };
    }
  }

  const fullName = cleanString(input.fullName, 100);
  if (!fullName || fullName.length < 2) return { ok: false, error: 'Valid fullName is required.' };

  const mobile = typeof input.mobile === 'string' ? input.mobile.replace(/[\s\-+]/g, '').replace(/^91/, '') : '';
  if (!MOBILE_REGEX.test(mobile)) return { ok: false, error: 'Valid 10-digit Indian mobile number is required.' };

  const state = cleanString(input.state, 60);
  const city = cleanString(input.city, 60);
  const pinCode = typeof input.pinCode === 'string' ? input.pinCode.trim() : '';
  if (!state || !city) return { ok: false, error: 'State and city are required.' };
  if (!PIN_REGEX.test(pinCode)) return { ok: false, error: 'Valid 6-digit PIN code is required.' };

  const education = cleanString(input.education, 80);
  const workPreference = cleanString(input.workPreference, 80);
  const preferredIndustry = cleanString(input.preferredIndustry, 80);
  if (!education || !workPreference || !preferredIndustry) {
    return { ok: false, error: 'Education, workPreference, and preferredIndustry are required.' };
  }

  if (input.termsAccepted !== true) {
    return { ok: false, error: 'termsAccepted must be true.' };
  }

  const deviceRes = validateRecordingDevice(input.recordingDevice);
  if (!deviceRes.ok || !deviceRes.data) {
    return { ok: false, error: deviceRes.error };
  }

  return {
    ok: true,
    data: {
      fullName,
      mobile,
      state,
      city,
      pinCode,
      education,
      workPreference,
      preferredIndustry,
      recordingDevice: deviceRes.data,
      termsAccepted: true,
    },
  };
}

export function validateCandidateUpdateInput(
  raw: unknown
): ValidationOutcome<CandidateProfileUpdateInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid profile update payload.' };
  }
  const input = raw as Record<string, unknown>;
  const keys = Object.keys(input);
  if (keys.length === 0) {
    return { ok: false, error: 'At least one editable profile field must be provided.' };
  }

  for (const key of keys) {
    if (FORBIDDEN_CANDIDATE_MUTATION_KEYS.has(key)) {
      return {
        ok: false,
        error: `Field "${key}" is restricted and cannot be modified by candidates.`,
      };
    }
    if (!ALLOWED_CANDIDATE_EDITABLE_KEYS.has(key)) {
      return { ok: false, error: `Field "${key}" is not in the candidate editable allowlist.` };
    }
  }

  const patch: CandidateProfileUpdateInput = {};

  if ('fullName' in input) {
    const v = cleanString(input.fullName, 100);
    if (!v || v.length < 2) return { ok: false, error: 'Valid fullName is required.' };
    patch.fullName = v;
  }

  if ('mobile' in input) {
    const mobile = typeof input.mobile === 'string' ? input.mobile.replace(/[\s\-+]/g, '').replace(/^91/, '') : '';
    if (!MOBILE_REGEX.test(mobile)) return { ok: false, error: 'Valid 10-digit Indian mobile number is required.' };
    patch.mobile = mobile;
  }

  if ('state' in input) {
    const v = cleanString(input.state, 60);
    if (!v) return { ok: false, error: 'Valid state is required.' };
    patch.state = v;
  }

  if ('city' in input) {
    const v = cleanString(input.city, 60);
    if (!v) return { ok: false, error: 'Valid city is required.' };
    patch.city = v;
  }

  if ('pinCode' in input) {
    const pin = typeof input.pinCode === 'string' ? input.pinCode.trim() : '';
    if (!PIN_REGEX.test(pin)) return { ok: false, error: 'Valid 6-digit PIN code is required.' };
    patch.pinCode = pin;
  }

  if ('education' in input) {
    const v = cleanString(input.education, 80);
    if (!v) return { ok: false, error: 'Valid education is required.' };
    patch.education = v;
  }

  if ('workPreference' in input) {
    const v = cleanString(input.workPreference, 80);
    if (!v) return { ok: false, error: 'Valid workPreference is required.' };
    patch.workPreference = v;
  }

  if ('preferredIndustry' in input) {
    const v = cleanString(input.preferredIndustry, 80);
    if (!v) return { ok: false, error: 'Valid preferredIndustry is required.' };
    patch.preferredIndustry = v;
  }

  if ('recordingDevice' in input) {
    const dev = validateRecordingDevice(input.recordingDevice);
    if (!dev.ok || !dev.data) return { ok: false, error: dev.error };
    patch.recordingDevice = dev.data;
  }

  return { ok: true, data: patch };
}
