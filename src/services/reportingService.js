import { httpsCallable } from 'firebase/functions';
import { functions } from '../lib/firebase';

export async function callConfigureCompanyReportingPolicy(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'configureCompanyReportingPolicy')(payload)).data;
}

export async function callImportWorkReportBatch(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'importWorkReportBatch')(payload)).data;
}

export async function callCompareDailySnapshotBatch(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'compareDailySnapshotBatch')(payload)).data;
}

export async function callApproveDailyReportBatch(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'approveDailyReportBatch')(payload)).data;
}

export async function callRecordDailyPaymentDisbursement(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'recordDailyPaymentDisbursement')(payload)).data;
}

export async function callApproveFinalReportAndReconcile(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'approveFinalReportAndReconcile')(payload)).data;
}

export async function callGetWorkOperationsOverview() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'getWorkOperationsOverview')({})).data;
}
