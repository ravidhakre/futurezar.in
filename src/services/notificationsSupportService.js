import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../lib/firebase';

export async function callGetUserNotifications() {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'getUserNotifications')({})).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return { ok: true, notifications: [] };
  const snap = await getDocs(
    query(collection(db, 'notifications'), where('recipientUid', '==', uid), limit(50))
  );
  return {
    ok: true,
    notifications: snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ...data,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || null,
      };
    }),
  };
}

export async function callMarkNotificationsRead(notificationIds = []) {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'markNotificationsRead')({ notificationIds })).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  if (!db || !Array.isArray(notificationIds) || notificationIds.length === 0) {
    return { ok: true, updated: 0 };
  }
  // Strictly enforced by firestore.rules: recipientUid == uid() && changedKeysOnly(['read', 'readAt'])
  await Promise.all(
    notificationIds.map((id) =>
      updateDoc(doc(db, 'notifications', id), { read: true, readAt: serverTimestamp() })
    )
  );
  return { ok: true, updated: notificationIds.length };
}

export async function callSendPlatformAnnouncement(payload) {
  if (!functions) {
    throw new Error('Platform announcements require deployed Cloud Functions v2 (Blaze plan).');
  }
  try {
    return (await httpsCallable(functions, 'sendPlatformAnnouncement')(payload)).data;
  } catch (err) {
    throw new Error(
      err?.message || 'Platform announcements require deployed Cloud Functions v2 (Blaze plan).'
    );
  }
}

export async function callCreateSupportTicket(payload) {
  if (!functions) {
    throw new Error('Support ticket submission requires deployed Cloud Functions v2 (Blaze plan).');
  }
  try {
    return (await httpsCallable(functions, 'createSupportTicket')(payload)).data;
  } catch (err) {
    throw new Error(
      err?.message || 'Support ticket submission requires deployed Cloud Functions v2 (Blaze plan).'
    );
  }
}

export async function callListSupportTickets() {
  if (functions) {
    try {
      return (await httpsCallable(functions, 'listSupportTickets')({})).data;
    } catch (err) {
      const code = String(err?.code || '');
      if (code.includes('permission-denied') || code.includes('unauthenticated')) {
        throw err;
      }
    }
  }
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return { ok: true, tickets: [] };
  const snap = await getDocs(
    query(collection(db, 'support_tickets'), where('requesterUid', '==', uid), limit(50))
  );
  return {
    ok: true,
    tickets: snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ...data,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || null,
      };
    }),
  };
}

export async function callReplyOrUpdateSupportTicket(payload) {
  if (!functions) {
    throw new Error('Support ticket replies require deployed Cloud Functions v2 (Blaze plan).');
  }
  return (await httpsCallable(functions, 'replyOrUpdateSupportTicket')(payload)).data;
}
