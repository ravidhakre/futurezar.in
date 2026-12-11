import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const ALLOWED_PRIVILEGED_ROLES = new Set(['vendor', 'corporate', 'hr', 'management', 'admin']);

/**
 * Assigns the baseline `candidate` Custom Claim to an authenticated user
 * ONLY if their live Auth record does not already carry a different role claim.
 */
export const assignDefaultCandidateRole = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  const { uid } = request.auth;
  const userRecord = await admin.auth().getUser(uid);
  const existingClaims = (userRecord.customClaims || {}) as Record<string, unknown>;
  const existingRole = typeof existingClaims.role === 'string' ? existingClaims.role : null;

  if (existingRole && existingRole !== 'candidate') {
    throw new HttpsError(
      'permission-denied',
      'Existing role claim cannot be overwritten by self-service.'
    );
  }

  if (existingRole === 'candidate') {
    return { ok: true, role: 'candidate', unchanged: true };
  }

  await admin.auth().setCustomUserClaims(uid, {
    ...existingClaims,
    role: 'candidate',
  });

  await admin.firestore().collection('audit_logs').add({
    action: 'CANDIDATE_ROLE_ASSIGNED',
    actorUid: uid,
    actorRole: 'candidate',
    targetUid: uid,
    targetCollection: 'users',
    targetId: uid,
    metadata: { previousRole: existingRole, roleAssigned: 'candidate' },
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, role: 'candidate' };
});

/**
 * Super-Admin-only trusted backend endpoint for assigning operational roles.
 */
export const assignPrivilegedRole = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  if (request.auth.token.role !== 'super_admin' || request.auth.token.email_verified !== true) {
    throw new HttpsError(
      'permission-denied',
      'Only verified super_admin accounts may assign privileged roles.'
    );
  }

  const callerRecord = await admin.auth().getUser(request.auth.uid);
  if (callerRecord.customClaims?.role !== 'super_admin') {
    throw new HttpsError('permission-denied', 'Caller does not hold an active super_admin claim.');
  }

  const { targetUid, role } = (request.data || {}) as { targetUid?: unknown; role?: unknown };
  if (
    typeof targetUid !== 'string' ||
    !targetUid.trim() ||
    typeof role !== 'string' ||
    !ALLOWED_PRIVILEGED_ROLES.has(role)
  ) {
    throw new HttpsError('invalid-argument', 'Provide a valid targetUid and permitted role.');
  }

  if (targetUid === request.auth.uid) {
    throw new HttpsError(
      'failed-precondition',
      'Super Admin cannot modify their own role via this endpoint.'
    );
  }

  let targetRecord: admin.auth.UserRecord;
  try {
    targetRecord = await admin.auth().getUser(targetUid);
  } catch {
    throw new HttpsError('not-found', 'Target user does not exist.');
  }

  const targetClaims = (targetRecord.customClaims || {}) as Record<string, unknown>;
  if (targetClaims.role === 'super_admin') {
    throw new HttpsError('permission-denied', 'Existing super_admin roles cannot be modified here.');
  }

  await admin.auth().setCustomUserClaims(targetUid, {
    ...targetClaims,
    role,
  });

  await admin.auth().revokeRefreshTokens(targetUid);

  await admin.firestore().collection('audit_logs').add({
    action: 'PRIVILEGED_ROLE_ASSIGNED',
    actorUid: request.auth.uid,
    actorRole: 'super_admin',
    targetUid,
    targetCollection: 'users',
    targetId: targetUid,
    metadata: { previousRole: targetClaims.role || null, roleAssigned: role },
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, targetUid, role };
});
