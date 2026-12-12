/**
 * FutureZar — Super Admin Finance & Withdrawals Service (Spark-Compatible)
 *
 * Security Invariants:
 * 1. Writes to `wallet_accounts`, `wallet_transactions`, `withdrawal_requests`, and
 *    `withdrawal_locks` deletion are strictly restricted to `super_admin` Custom Claim
 *    in `firestore.rules`.
 * 2. Approval NEVER automatically marks a request as `Paid`. Marking `Paid` is a separate
 *    explicit confirmation step requiring a real bank payment reference.
 * 3. Every transition uses atomic Firestore `runTransaction` to prevent negative balances
 *    and double-spending, writes append-only `wallet_transactions`, and logs an immutable
 *    entry in `platform_activity_logs`.
 * 4. Viewing full candidate PAN/bank details logs an audit record BEFORE returning data
 *    and NEVER writes raw PAN or bank account numbers into audit logs.
 */

import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { logPlatformActivity } from './superAdminService';
import { serializeTimestamp } from './candidatePortalSparkService';

function paiseToInr(paise) {
  return Math.round(Number(paise || 0)) / 100;
}

export async function fetchFinanceControlBundle() {
  if (!db) throw new Error('Cloud Firestore is not initialized.');

  const safeGet = (colName, max = 250) =>
    getDocs(query(collection(db, colName), limit(max)))
      .then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })))
      .catch(() => []);

  const [walletsRaw, withdrawalsRaw, transactionsRaw, logsRaw] = await Promise.all([
    safeGet('wallet_accounts', 250),
    safeGet('withdrawal_requests', 250),
    safeGet('wallet_transactions', 300),
    safeGet('platform_activity_logs', 150),
  ]);

  const wallets = walletsRaw.map((w) => ({
    id: w.id,
    candidateUid: w.candidateUid || w.id,
    candidateId: w.candidateId || w.id.slice(0, 12),
    candidateName: w.candidateName || '',
    availableBalanceInr:
      w.availableBalanceInr !== undefined ? Number(w.availableBalanceInr) : paiseToInr(w.availableBalancePaise),
    availableBalancePaise:
      w.availableBalancePaise !== undefined
        ? Number(w.availableBalancePaise)
        : Math.round(Number(w.availableBalanceInr || 0) * 100),
    onHoldBalanceInr:
      w.onHoldBalanceInr !== undefined ? Number(w.onHoldBalanceInr) : paiseToInr(w.onHoldBalancePaise),
    pendingAmountInr:
      w.pendingAmountInr !== undefined ? Number(w.pendingAmountInr) : paiseToInr(w.pendingAmountPaise),
    totalEarningsInr:
      w.totalEarningsInr !== undefined ? Number(w.totalEarningsInr) : paiseToInr(w.totalEarningsPaise),
    paidAmountInr:
      w.paidAmountInr !== undefined ? Number(w.paidAmountInr) : paiseToInr(w.paidAmountPaise),
    updatedAtIso: serializeTimestamp(w.updatedAt),
  }));

  const withdrawals = withdrawalsRaw
    .map((wd) => {
      const amountInr =
        wd.amountInr !== undefined ? Number(wd.amountInr) : paiseToInr(wd.amountPaise);
      return {
        id: wd.id,
        candidateUid: wd.candidateUid || '',
        candidateId: wd.candidateId || wd.candidateUid?.slice(0, 12) || '',
        candidateName: wd.candidateName || '',
        amountInr,
        amountPaise: Number(wd.amountPaise || Math.round(amountInr * 100)),
        bankName: wd.bankName || '',
        maskedAccountNumber: wd.maskedAccountNumber || '',
        ifscCode: wd.ifscCode || '',
        status: wd.status || 'Requested',
        remarks: wd.remarks || '',
        rejectionReason: wd.rejectionReason || '',
        paymentReference: wd.paymentReference || '',
        requestedAtIso: serializeTimestamp(wd.requestedAt) || serializeTimestamp(wd.createdAt) || '',
        reviewedAtIso: serializeTimestamp(wd.reviewedAt) || '',
        paidAtIso: serializeTimestamp(wd.paidAt) || '',
      };
    })
    .sort((a, b) => String(b.requestedAtIso || '').localeCompare(String(a.requestedAtIso || '')));

  const transactions = transactionsRaw
    .map((tx) => ({
      id: tx.transactionId || tx.id,
      docId: tx.id,
      candidateUid: tx.candidateUid || '',
      candidateName: tx.candidateName || '',
      type: tx.type || 'Transaction',
      amountInr: tx.amountInr !== undefined ? Number(tx.amountInr) : paiseToInr(tx.amountPaise),
      status: tx.status || 'POSTED',
      reference: tx.reference || tx.paymentReference || tx.remarks || tx.description || '—',
      createdAtIso: serializeTimestamp(tx.createdAt) || '',
    }))
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  const financeLogs = logsRaw
    .filter((l) => String(l.action || '').includes('WITHDRAWAL') || String(l.action || '').includes('PAYOUT') || String(l.action || '').includes('FINANCE'))
    .map((l) => ({
      id: l.id,
      action: l.action,
      actorEmail: l.actorEmail || l.actorUid || '',
      summary: l.summary || '',
      createdAtIso: serializeTimestamp(l.createdAt) || '',
    }))
    .sort((a, b) => String(b.createdAtIso || '').localeCompare(String(a.createdAtIso || '')));

  return { wallets, withdrawals, transactions, financeLogs };
}

/**
 * Audited Finance / Super Admin read of candidate full PAN (TDS) & Bank transfer details.
 * Writes an immutable audit log BEFORE returning sensitive values (never logs raw PAN/account!).
 */
export async function viewCandidatePayoutDetailsAudited(candidateUid, reason = 'Manual payout processing review') {
  if (!db || !candidateUid) throw new Error('Candidate UID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw new Error('Provide an audit reason (at least 5 characters) before viewing sensitive payout details.');
  }

  // Audit BEFORE returning sensitive payout data (fail closed if audit log fails)
  await addDoc(collection(db, 'platform_activity_logs'), {
    action: 'FINANCE_SENSITIVE_PAYOUT_DETAILS_VIEWED',
    actorUid: actor.uid,
    actorEmail: actor.email || '',
    targetCollection: 'candidate_payout_profiles',
    targetId: candidateUid,
    summary: `Authorized Finance/Super Admin viewed full PAN/Bank payout profile for ${candidateUid}. Reason: ${cleanReason}`,
    metadata: { reason: cleanReason },
    createdAt: serverTimestamp(),
  });

  const snap = await getDoc(doc(db, 'candidate_payout_profiles', candidateUid));
  if (!snap.exists()) {
    return { exists: false, data: null };
  }
  const d = snap.data();
  return {
    exists: true,
    data: {
      candidateUid,
      panNumber: d.panNumber || '',
      panMasked: d.panMasked || '',
      panConsentAccepted: Boolean(d.panConsentAccepted),
      accountHolderName: d.accountHolderName || '',
      bankName: d.bankName || '',
      accountNumber: d.accountNumber || '',
      maskedAccountNumber: d.maskedAccountNumber || '',
      ifscCode: d.ifscCode || '',
      accountType: d.accountType || '',
      bankConsentAccepted: Boolean(d.bankConsentAccepted),
    },
  };
}

/**
 * Atomic Super Admin withdrawal lifecycle transitions:
 * - 'Under Review': marks request under review
 * - 'Approved': reserves funds from availableBalance -> onHoldBalance (DOES NOT mark Paid!)
 * - 'Processing': marks approved withdrawal as processing bank transfer
 * - 'Paid': SEPARATE explicit confirmation step with manual bank reference/UTR; deducts onHold, increments paidAmount, releases withdrawal lock
 * - 'Rejected': mandatory rejection reason; refunds reserved hold if previously approved; releases withdrawal lock
 */
export async function transitionWithdrawalRequest({
  withdrawalId,
  nextStatus,
  rejectionReason = '',
  paymentReference = '',
  manualTransferConfirmed = false,
}) {
  if (!db || !withdrawalId) throw new Error('Withdrawal ID is required.');
  const actor = auth?.currentUser;
  if (!actor) throw new Error('Authentication required.');

  if (nextStatus === 'Rejected' && String(rejectionReason || '').trim().length < 5) {
    throw new Error('A mandatory rejection reason (at least 5 characters) is required.');
  }
  if (nextStatus === 'Paid') {
    if (!manualTransferConfirmed) {
      throw new Error('Confirm that the actual bank transfer has been completed before marking Paid.');
    }
    if (String(paymentReference || '').trim().length < 4) {
      throw new Error('Enter the actual bank payment reference / UTR number before marking Paid.');
    }
  }

  const wdRef = doc(db, 'withdrawal_requests', withdrawalId);
  let candidateUidForLog = '';
  let amountInrForLog = 0;

  await runTransaction(db, async (tx) => {
    const wdSnap = await tx.get(wdRef);
    if (!wdSnap.exists()) throw new Error('Withdrawal request not found.');
    const wd = wdSnap.data();
    const currentStatus = String(wd.status || 'Requested');
    const candidateUid = wd.candidateUid;
    const amountPaise = Number(wd.amountPaise || Math.round(Number(wd.amountInr || 0) * 100));
    const amountInr = Number(wd.amountInr || paiseToInr(amountPaise));
    candidateUidForLog = candidateUid;
    amountInrForLog = amountInr;

    if (['Paid', 'Rejected'].includes(currentStatus)) {
      throw new Error(`Withdrawal request is already finalized (${currentStatus}) and cannot be modified.`);
    }

    const walletRef = doc(db, 'wallet_accounts', candidateUid);
    const walletSnap = await tx.get(walletRef);
    const wallet = walletSnap.exists()
      ? walletSnap.data()
      : {
          candidateUid,
          availableBalancePaise: 0,
          onHoldBalancePaise: 0,
          paidAmountPaise: 0,
          totalEarningsPaise: 0,
          pendingAmountPaise: 0,
        };

    const avail = Number(wallet.availableBalancePaise || 0);
    const onHold = Number(wallet.onHoldBalancePaise || 0);
    const paid = Number(wallet.paidAmountPaise || 0);

    const lockRef = doc(db, 'withdrawal_locks', candidateUid);
    const txLogRef = doc(collection(db, 'wallet_transactions'));

    if (nextStatus === 'Under Review') {
      if (currentStatus !== 'Requested') {
        throw new Error('Only Requested withdrawals can be moved to Under Review.');
      }
      tx.update(wdRef, {
        status: 'Under Review',
        reviewedBy: actor.uid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    if (nextStatus === 'Approved') {
      if (!['Requested', 'Under Review'].includes(currentStatus)) {
        throw new Error('Only Requested or Under Review withdrawals can be Approved.');
      }
      if (avail < amountPaise) {
        throw new Error('Insufficient available wallet balance to approve this withdrawal without going negative.');
      }
      const nextAvail = avail - amountPaise;
      const nextHold = onHold + amountPaise;

      tx.set(
        walletRef,
        {
          candidateUid,
          availableBalancePaise: nextAvail,
          availableBalanceInr: paiseToInr(nextAvail),
          onHoldBalancePaise: nextHold,
          onHoldBalanceInr: paiseToInr(nextHold),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      tx.update(wdRef, {
        status: 'Approved',
        reviewedBy: actor.uid,
        reviewedAt: serverTimestamp(),
        approvedBy: actor.uid,
        approvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.set(txLogRef, {
        transactionId: `TX-${txLogRef.id.slice(0, 10).toUpperCase()}`,
        candidateUid,
        candidateName: wd.candidateName || '',
        withdrawalId,
        type: 'Withdrawal Approved (Reserved)',
        amountPaise: -amountPaise,
        amountInr: -amountInr,
        balanceAfterPaise: nextAvail,
        status: 'Approved',
        reference: `WD-${withdrawalId.slice(0, 10)}`,
        remarks: 'Funds reserved on hold awaiting manual bank transfer confirmation.',
        actorUid: actor.uid,
        createdAt: serverTimestamp(),
      });
      return;
    }

    if (nextStatus === 'Processing') {
      if (currentStatus !== 'Approved') {
        throw new Error('Only Approved withdrawals can be moved to Processing.');
      }
      tx.update(wdRef, {
        status: 'Processing',
        updatedAt: serverTimestamp(),
      });
      return;
    }

    if (nextStatus === 'Paid') {
      if (!['Approved', 'Processing'].includes(currentStatus)) {
        throw new Error('Withdrawal must be Approved or Processing before marking as Paid.');
      }
      const nextHold = Math.max(0, onHold - amountPaise);
      const nextPaid = paid + amountPaise;
      const cleanRef = String(paymentReference).trim();

      tx.set(
        walletRef,
        {
          candidateUid,
          onHoldBalancePaise: nextHold,
          onHoldBalanceInr: paiseToInr(nextHold),
          paidAmountPaise: nextPaid,
          paidAmountInr: paiseToInr(nextPaid),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      tx.update(wdRef, {
        status: 'Paid',
        paymentReference: cleanRef,
        paidBy: actor.uid,
        paidAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.delete(lockRef);
      tx.set(txLogRef, {
        transactionId: `TX-${txLogRef.id.slice(0, 10).toUpperCase()}`,
        candidateUid,
        candidateName: wd.candidateName || '',
        withdrawalId,
        type: 'Withdrawal Paid',
        amountPaise: -amountPaise,
        amountInr: -amountInr,
        balanceAfterPaise: avail,
        status: 'Paid',
        reference: cleanRef,
        remarks: `Manual bank transfer confirmed (Ref: ${cleanRef}).`,
        actorUid: actor.uid,
        createdAt: serverTimestamp(),
      });
      return;
    }

    if (nextStatus === 'Rejected') {
      const cleanReason = String(rejectionReason).trim();
      const wasReserved = ['Approved', 'Processing'].includes(currentStatus);
      const nextAvail = wasReserved ? avail + amountPaise : avail;
      const nextHold = wasReserved ? Math.max(0, onHold - amountPaise) : onHold;

      if (wasReserved) {
        tx.set(
          walletRef,
          {
            candidateUid,
            availableBalancePaise: nextAvail,
            availableBalanceInr: paiseToInr(nextAvail),
            onHoldBalancePaise: nextHold,
            onHoldBalanceInr: paiseToInr(nextHold),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      tx.update(wdRef, {
        status: 'Rejected',
        rejectionReason: cleanReason,
        reviewedBy: actor.uid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.delete(lockRef);
      tx.set(txLogRef, {
        transactionId: `TX-${txLogRef.id.slice(0, 10).toUpperCase()}`,
        candidateUid,
        candidateName: wd.candidateName || '',
        withdrawalId,
        type: wasReserved ? 'Withdrawal Rejected (Hold Released)' : 'Withdrawal Rejected',
        amountPaise: wasReserved ? amountPaise : 0,
        amountInr: wasReserved ? amountInr : 0,
        balanceAfterPaise: nextAvail,
        status: 'Rejected',
        reference: `WD-${withdrawalId.slice(0, 10)}`,
        remarks: cleanReason,
        actorUid: actor.uid,
        createdAt: serverTimestamp(),
      });
      return;
    }

    throw new Error(`Unsupported withdrawal transition: ${nextStatus}`);
  });

  await logPlatformActivity({
    action: `WITHDRAWAL_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
    targetCollection: 'withdrawal_requests',
    targetId: withdrawalId,
    summary: `Withdrawal ${withdrawalId} for ${candidateUidForLog} (₹${amountInrForLog}) moved to ${nextStatus}.${
      nextStatus === 'Paid' ? ` Payment Ref: ${paymentReference}` : nextStatus === 'Rejected' ? ` Reason: ${rejectionReason}` : ''
    }`,
  });

  return { ok: true };
}
