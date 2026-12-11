import { httpsCallable } from 'firebase/functions';
import { functions } from '../lib/firebase';

export async function callCreditWalletFromReconciliation(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'creditWalletFromReconciliation')(payload)).data;
}

export async function callRequestCandidateWithdrawal(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'requestCandidateWithdrawal')(payload)).data;
}

export async function callReviewCandidateWithdrawal(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'reviewCandidateWithdrawal')(payload)).data;
}

export async function callGetCandidateWalletOverview(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (
    await httpsCallable(functions, 'getCandidateWalletOverview')(
      candidateUid ? { candidateUid } : {}
    )
  ).data;
}

export async function callGetAdminFinanceSummary() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'getAdminFinanceSummary')({})).data;
}
