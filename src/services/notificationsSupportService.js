import { httpsCallable } from 'firebase/functions';
import { functions } from '../lib/firebase';

export async function callGetUserNotifications() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'getUserNotifications')({})).data;
}

export async function callMarkNotificationsRead(notificationIds = []) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'markNotificationsRead')({ notificationIds })).data;
}

export async function callSendPlatformAnnouncement(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'sendPlatformAnnouncement')(payload)).data;
}

export async function callCreateSupportTicket(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'createSupportTicket')(payload)).data;
}

export async function callListSupportTickets() {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'listSupportTickets')({})).data;
}

export async function callReplyOrUpdateSupportTicket(payload) {
  if (!functions) throw new Error('Firebase Functions SDK is not initialized.');
  return (await httpsCallable(functions, 'replyOrUpdateSupportTicket')(payload)).data;
}
