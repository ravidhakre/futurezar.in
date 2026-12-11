import { httpsCallable } from 'firebase/functions';
import { functions } from '../lib/firebase';

export async function callGetVendorPortalData(vendorUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'getVendorPortalData')(vendorUid ? { vendorUid } : {})).data;
}

export async function callGetCorporatePortalData(corporateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (
    await httpsCallable(functions, 'getCorporatePortalData')(
      corporateUid ? { corporateUid } : {}
    )
  ).data;
}

export async function callSubmitCorporateProjectBrief(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'submitCorporateProjectBrief')(payload)).data;
}
