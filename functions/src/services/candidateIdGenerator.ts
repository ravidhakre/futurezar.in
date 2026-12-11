import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';

const COUNTER_COLLECTION = 'system_counters';
const CANDIDATE_COUNTER_DOC = 'candidate_id';

export function formatCandidateId(sequenceNumber: number): string {
  return `FZ-CAN-${String(sequenceNumber).padStart(6, '0')}`;
}

/**
 * Generates the next unique sequential Candidate ID (e.g., FZ-CAN-000001)
 * inside an active Firestore transaction.
 */
export async function nextCandidateIdInTransaction(
  db: Firestore,
  tx: Transaction
): Promise<string> {
  const counterRef = db.collection(COUNTER_COLLECTION).doc(CANDIDATE_COUNTER_DOC);
  const counterSnap = await tx.get(counterRef);
  const currentSeq = counterSnap.exists ? Number(counterSnap.data()?.seq || 0) : 0;
  const nextSeq = currentSeq + 1;

  tx.set(
    counterRef,
    {
      seq: nextSeq,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return formatCandidateId(nextSeq);
}
