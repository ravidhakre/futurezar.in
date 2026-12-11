import { httpsCallable } from 'firebase/functions';
import { functions } from '../lib/firebase';

export async function callCreateTrainingProgram(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'createTrainingProgram')(payload)).data;
}

export async function callEnrollCandidateTraining(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'enrollCandidateTraining')(payload)).data;
}

export async function callLogTrainingAttendance(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'logTrainingAttendance')(payload)).data;
}

export async function callReviewCandidateTraining(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'reviewCandidateTraining')(payload)).data;
}

export async function callCreateOrUpdateProject(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'createOrUpdateProject')(payload)).data;
}

export async function callUpdateProjectStatus(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'updateProjectStatus')(payload)).data;
}

export async function callAssignCandidatesToProject(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'assignCandidatesToProject')(payload)).data;
}

export async function callGetCandidateTrainingAndProjects(candidateUid = undefined) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (
    await httpsCallable(functions, 'getCandidateTrainingAndProjects')(
      candidateUid ? { candidateUid } : {}
    )
  ).data;
}
