import { httpsCallable } from 'firebase/functions';
import { functions } from '../lib/firebase';

export async function callGetHrCandidateQueue() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'getHrCandidateQueue')({})).data;
}

export async function callSaveHrCandidateReview(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'saveHrCandidateReview')(payload)).data;
}

export async function callGetGovernanceDashboardData() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'getGovernanceDashboardData')({})).data;
}

export async function callUpdateSystemConfig(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'updateSystemConfig')(payload)).data;
}
