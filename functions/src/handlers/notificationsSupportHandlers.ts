import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import { sanitizeStructuredText } from '../domain/agreementDomain';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);
const SUPPORT_STAFF_ROLES = new Set<RoleClaim>(['hr', 'admin', 'super_admin']);
const TICKET_STATUSES = new Set(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);
const TICKET_PRIORITIES = new Set(['LOW', 'MEDIUM', 'HIGH']);

function serializeTs(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function serializeDoc(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  for (const k of ['createdAt', 'updatedAt', 'readAt', 'resolvedAt']) {
    if (k in out) out[k] = serializeTs(out[k]);
  }
  return out;
}

// ============================================================================
// IN-APP NOTIFICATIONS & ANNOUNCEMENTS
// ============================================================================

export async function handleGetUserNotifications(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  const auth = requireAuthContext(caller);
  const snap = await db
    .collection('notifications')
    .where('recipientUid', '==', auth.uid)
    .limit(100)
    .get();
  const notifications = snap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) }));
  const unreadCount = notifications.filter((n) => (n as Record<string, unknown>).read !== true).length;
  return { ok: true, unreadCount, notifications };
}

export async function handleMarkNotificationsRead(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload?: unknown
) {
  const auth = requireAuthContext(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const notificationIds = Array.isArray(input.notificationIds)
    ? input.notificationIds.map((id) => String(id).trim()).filter(Boolean)
    : [];

  const batch = db.batch();
  let updatedCount = 0;

  if (notificationIds.length > 0) {
    for (const id of notificationIds.slice(0, 50)) {
      const ref = db.collection('notifications').doc(id);
      const snap = await ref.get();
      if (snap.exists && snap.data()?.recipientUid === auth.uid) {
        batch.update(ref, { read: true, readAt: FieldValue.serverTimestamp() });
        updatedCount += 1;
      }
    }
  } else {
    const snap = await db
      .collection('notifications')
      .where('recipientUid', '==', auth.uid)
      .where('read', '==', false)
      .limit(100)
      .get();
    for (const d of snap.docs) {
      batch.update(d.ref, { read: true, readAt: FieldValue.serverTimestamp() });
      updatedCount += 1;
    }
  }

  if (updatedCount > 0) {
    await batch.commit();
  }
  return { ok: true, updatedCount };
}

export async function handleSendPlatformAnnouncement(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only Admin or Super Admin may send platform or project announcements.'
    );
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const titleRes = sanitizeStructuredText(input.title, 'title', 3, 140);
  const bodyRes = sanitizeStructuredText(input.body, 'body', 5, 1500);
  const category = typeof input.category === 'string' && input.category.trim() ? input.category.trim().slice(0, 40) : 'Announcement';
  const recipientUids = Array.isArray(input.recipientUids)
    ? Array.from(new Set(input.recipientUids.map((u) => String(u).trim()).filter(Boolean)))
    : [];
  const projectId =
    typeof input.projectId === 'string' && input.projectId.trim() ? input.projectId.trim() : null;

  if (!titleRes.ok || !titleRes.value || !bodyRes.ok || !bodyRes.value) {
    throw new HttpsError('invalid-argument', titleRes.error || bodyRes.error || 'Invalid announcement.');
  }

  const targets = new Set<string>(recipientUids);
  if (projectId) {
    const assignSnap = await db
      .collection('project_assignments')
      .where('projectId', '==', projectId)
      .get();
    for (const d of assignSnap.docs) {
      const uid = String(d.data().candidateUid || '');
      if (uid) targets.add(uid);
    }
  }
  if (targets.size === 0 || targets.size > 200) {
    throw new HttpsError(
      'invalid-argument',
      'Provide 1–200 recipientUids or a valid projectId with assigned candidates.'
    );
  }

  const batch = db.batch();
  for (const recipientUid of targets) {
    const ref = db.collection('notifications').doc();
    batch.set(ref, {
      notificationId: ref.id,
      recipientUid,
      category,
      title: titleRes.value,
      body: bodyRes.value,
      projectId,
      actionRoute: typeof input.actionRoute === 'string' ? input.actionRoute.trim().slice(0, 120) : null,
      read: false,
      readAt: null,
      sentBy: auth.uid,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  batch.set(db.collection('audit_logs').doc(), {
    action: 'PLATFORM_ANNOUNCEMENT_SENT',
    actorUid: auth.uid,
    actorRole: auth.role,
    targetUid: null,
    targetCollection: 'notifications',
    targetId: projectId || 'direct',
    metadata: { recipientCount: targets.size, category, title: titleRes.value },
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { ok: true, sentCount: targets.size };
}

// ============================================================================
// SUPPORT TICKET SYSTEM
// ============================================================================

export async function handleCreateSupportTicket(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  const categoryRes = sanitizeStructuredText(input.category || 'General', 'category', 2, 60);
  const subjectRes = sanitizeStructuredText(input.subject, 'subject', 5, 160);
  const descRes = sanitizeStructuredText(input.description, 'description', 10, 3000);
  const priorityRaw = String(input.priority || 'MEDIUM').trim().toUpperCase();
  const priority = TICKET_PRIORITIES.has(priorityRaw) ? priorityRaw : 'MEDIUM';

  if (!categoryRes.ok || !subjectRes.ok || !descRes.ok) {
    throw new HttpsError(
      'invalid-argument',
      categoryRes.error || subjectRes.error || descRes.error || 'Invalid support ticket input.'
    );
  }

  const attachmentPath =
    typeof input.attachmentStoragePath === 'string' && input.attachmentStoragePath.trim()
      ? input.attachmentStoragePath.trim()
      : null;
  if (attachmentPath && !attachmentPath.startsWith(`support_private/${auth.uid}/`)) {
    throw new HttpsError(
      'permission-denied',
      'Support attachment path must belong strictly to the authenticated requester private storage prefix.'
    );
  }

  const ticketRef = db.collection('support_tickets').doc();
  const ticketNumber = `FZ-TKT-${crypto.randomInt(100000, 999999)}`;
  const msgRef = db.collection('support_ticket_messages').doc();

  const batch = db.batch();
  batch.set(ticketRef, {
    ticketId: ticketRef.id,
    ticketNumber,
    requesterUid: auth.uid,
    requesterRole: auth.role || 'candidate',
    requesterEmail: auth.email || '',
    category: categoryRes.value,
    subject: subjectRes.value,
    description: descRes.value,
    priority,
    status: 'OPEN',
    assignedToUid: null,
    resolutionNote: null,
    attachmentStoragePath: attachmentPath,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.set(msgRef, {
    messageId: msgRef.id,
    ticketId: ticketRef.id,
    requesterUid: auth.uid,
    senderUid: auth.uid,
    senderRole: auth.role || 'candidate',
    body: descRes.value,
    createdAt: FieldValue.serverTimestamp(),
  });

  batch.set(db.collection('audit_logs').doc(), {
    action: 'SUPPORT_TICKET_CREATED',
    actorUid: auth.uid,
    actorRole: auth.role || 'candidate',
    targetUid: auth.uid,
    targetCollection: 'support_tickets',
    targetId: ticketRef.id,
    metadata: { ticketNumber, category: categoryRes.value, priority },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return { ok: true, ticketId: ticketRef.id, ticketNumber, status: 'OPEN', priority };
}

export async function handleListSupportTickets(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  const auth = requireAuthContext(caller);
  const isStaff = Boolean(auth.role && SUPPORT_STAFF_ROLES.has(auth.role));

  const snap = isStaff
    ? await db.collection('support_tickets').limit(200).get()
    : await db
        .collection('support_tickets')
        .where('requesterUid', '==', auth.uid)
        .limit(100)
        .get();

  return {
    ok: true,
    tickets: snap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
  };
}

export async function handleReplyOrUpdateSupportTicket(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const ticketId = typeof input.ticketId === 'string' ? input.ticketId.trim() : '';
  if (!ticketId) throw new HttpsError('invalid-argument', 'ticketId is required.');

  const ticketRef = db.collection('support_tickets').doc(ticketId);
  const ticketSnap = await ticketRef.get();
  if (!ticketSnap.exists) throw new HttpsError('not-found', 'Support ticket not found.');
  const ticket = ticketSnap.data() || {};

  const isOwner = ticket.requesterUid === auth.uid;
  const isStaff = Boolean(auth.role && SUPPORT_STAFF_ROLES.has(auth.role));
  if (!isOwner && !isStaff) {
    throw new HttpsError('permission-denied', 'You are not authorized to access or reply to this ticket.');
  }

  const replyText =
    typeof input.message === 'string' && input.message.trim()
      ? sanitizeStructuredText(input.message, 'message', 2, 2000)
      : null;
  if (replyText && !replyText.ok) {
    throw new HttpsError('invalid-argument', replyText.error || 'Invalid message text.');
  }

  const nextStatus =
    typeof input.status === 'string' && input.status.trim()
      ? input.status.trim().toUpperCase()
      : null;
  const assignedToUid =
    typeof input.assignedToUid === 'string' && input.assignedToUid.trim()
      ? input.assignedToUid.trim()
      : null;

  if ((nextStatus || assignedToUid) && !isStaff) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized HR or Admin support staff may assign tickets or change ticket status.'
    );
  }
  if (nextStatus && !TICKET_STATUSES.has(nextStatus)) {
    throw new HttpsError('invalid-argument', 'Invalid ticket status.');
  }

  const batch = db.batch();
  const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (nextStatus) {
    updates.status = nextStatus;
    if (nextStatus === 'RESOLVED' || nextStatus === 'CLOSED') {
      updates.resolvedAt = FieldValue.serverTimestamp();
      updates.resolutionNote = replyText?.value || 'Ticket resolved by support team.';
    }
  }
  if (assignedToUid) {
    updates.assignedToUid = assignedToUid;
  }
  batch.update(ticketRef, updates);

  if (replyText?.value) {
    const msgRef = db.collection('support_ticket_messages').doc();
    batch.set(msgRef, {
      messageId: msgRef.id,
      ticketId,
      requesterUid: String(ticket.requesterUid),
      senderUid: auth.uid,
      senderRole: auth.role || 'candidate',
      body: replyText.value,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  if (isStaff && ticket.requesterUid !== auth.uid) {
    batch.set(db.collection('notifications').doc(), {
      recipientUid: String(ticket.requesterUid),
      category: 'Support',
      title: `Support Ticket ${ticket.ticketNumber} Updated`,
      body: nextStatus
        ? `Your ticket status is now ${nextStatus}.`
        : 'Support team posted a new reply on your ticket.',
      actionRoute: '/candidate/support',
      read: false,
      readAt: null,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  batch.set(db.collection('audit_logs').doc(), {
    action: nextStatus ? `SUPPORT_TICKET_${nextStatus}` : 'SUPPORT_TICKET_REPLIED',
    actorUid: auth.uid,
    actorRole: auth.role || 'candidate',
    targetUid: String(ticket.requesterUid),
    targetCollection: 'support_tickets',
    targetId: ticketId,
    metadata: { nextStatus, assignedToUid, hasMessage: Boolean(replyText?.value) },
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  return { ok: true, ticketId, status: nextStatus || String(ticket.status) };
}
