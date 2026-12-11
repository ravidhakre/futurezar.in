import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { AuthContextInfo, RoleClaim } from '../types/candidate';
import type { WithdrawalStatus } from '../types/wallet';
import {
  canTransitionWithdrawalStatus,
  paiseToRupees,
  rupeesToPaise,
  validateWithdrawalRequestAmount,
} from '../domain/walletDomain';
import { requireAuthContext } from './candidateHandlers';

const ADMIN_ROLES = new Set<RoleClaim>(['admin', 'super_admin']);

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
  for (const k of ['createdAt', 'updatedAt', 'requestedAt', 'reviewedAt', 'paidAt']) {
    if (k in out) out[k] = serializeTs(out[k]);
  }
  return out;
}

function requireAdminCaller(caller: AuthContextInfo | null): AuthContextInfo {
  const auth = requireAuthContext(caller);
  if (!auth.role || !ADMIN_ROLES.has(auth.role)) {
    throw new HttpsError(
      'permission-denied',
      'Only authorized Admin or Super Admin finance officers may approve financial ledger operations.'
    );
  }
  return auth;
}

/**
 * 1. Admin credits a candidate's server-only wallet from an approved positive reconciliation
 *    (strictly idempotent by reconciliationId; NEVER auto-deducts negative balances; maintains
 *     separate company receivable vs candidate payable ledgers).
 */
export async function handleCreditWalletFromReconciliation(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const reconciliationId =
    typeof input.reconciliationId === 'string' ? input.reconciliationId.trim() : '';
  const companyReceivableAmountInr =
    input.companyReceivableAmountInr !== undefined
      ? Number(input.companyReceivableAmountInr)
      : null;

  if (!reconciliationId) {
    throw new HttpsError('invalid-argument', 'reconciliationId is required.');
  }

  const recRef = db.collection('period_reconciliations').doc(reconciliationId);
  const txId = `rec_credit_${reconciliationId}`;
  const txRef = db.collection('wallet_transactions').doc(txId);

  return db.runTransaction(async (tx) => {
    const recSnap = await tx.get(recRef);
    if (!recSnap.exists) {
      throw new HttpsError('not-found', 'Period reconciliation record not found.');
    }
    const existingTx = await tx.get(txRef);
    if (existingTx.exists) {
      return {
        ok: true,
        idempotentReplay: true,
        transactionId: txId,
        creditedPaise: Number(existingTx.data()?.amountPaise || 0),
      };
    }

    const rec = recSnap.data() || {};
    const candidateUid = String(rec.candidateUid || '');
    const additionalPayableInr = Number(rec.additionalPayable || 0);
    const dailyPaymentsMadeInr = Number(rec.dailyPaymentsMade || 0);
    const finalApprovedEarningsInr = Number(rec.finalApprovedEarnings || 0);

    if (additionalPayableInr <= 0) {
      throw new HttpsError(
        'failed-precondition',
        'Reconciliation has no positive additionalPayable to credit (negative differences require manual review and are never auto-deducted).'
      );
    }

    const creditPaise = rupeesToPaise(additionalPayableInr);
    const dailyPaidPaise = rupeesToPaise(dailyPaymentsMadeInr);
    const finalEarningsPaise = rupeesToPaise(finalApprovedEarningsInr);

    const walletRef = db.collection('wallet_accounts').doc(candidateUid);
    const walletSnap = await tx.get(walletRef);
    const prev = walletSnap.exists ? walletSnap.data() || {} : {};

    const prevAvail = Number(prev.availableBalancePaise || 0);
    const prevTotalEarnings = Number(prev.totalEarningsPaise || 0);
    const prevPaid = Number(prev.paidAmountPaise || 0);
    const prevOnHold = Number(prev.onHoldBalancePaise || 0);

    const nextAvail = prevAvail + creditPaise;
    const nextTotalEarnings = prevTotalEarnings + finalEarningsPaise;
    const nextPaid = prevPaid + dailyPaidPaise;

    tx.set(
      walletRef,
      {
        candidateUid,
        candidateId: String(rec.candidateId || ''),
        currency: 'INR',
        totalEarningsPaise: nextTotalEarnings,
        paidAmountPaise: nextPaid,
        pendingAmountPaise: Number(prev.pendingAmountPaise || 0),
        availableBalancePaise: nextAvail,
        onHoldBalancePaise: prevOnHold,
        totalEarningsInr: paiseToRupees(nextTotalEarnings),
        paidAmountInr: paiseToRupees(nextPaid),
        availableBalanceInr: paiseToRupees(nextAvail),
        onHoldBalanceInr: paiseToRupees(prevOnHold),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(txRef, {
      transactionId: txId,
      idempotencyKey: txId,
      candidateUid,
      candidateId: String(rec.candidateId || ''),
      type: 'RECONCILIATION_CREDIT',
      amountPaise: creditPaise,
      amountInr: paiseToRupees(creditPaise),
      balanceBeforePaise: prevAvail,
      balanceAfterPaise: nextAvail,
      referenceType: 'period_reconciliation',
      referenceId: reconciliationId,
      description: `Net reconciliation credit for ${rec.reportingPeriodStart} to ${rec.reportingPeriodEnd} (Final ₹${finalApprovedEarningsInr} minus Daily Advances Paid ₹${dailyPaymentsMadeInr}).`,
      status: 'POSTED',
      createdBy: auth.uid,
      createdAt: FieldValue.serverTimestamp(),
    });

    // Separate Company Receivable Ledger (never mixed with candidate payable balance!)
    const receivablePaise =
      companyReceivableAmountInr !== null && Number.isFinite(companyReceivableAmountInr) && companyReceivableAmountInr > 0
        ? rupeesToPaise(companyReceivableAmountInr)
        : finalEarningsPaise;

    tx.set(db.collection('company_receivables').doc(`rcv_${reconciliationId}`), {
      receivableId: `rcv_${reconciliationId}`,
      sourceCompany: String(rec.sourceCompany || ''),
      reconciliationId,
      candidateUid,
      reportingPeriodStart: String(rec.reportingPeriodStart || ''),
      reportingPeriodEnd: String(rec.reportingPeriodEnd || ''),
      receivableAmountPaise: receivablePaise,
      receivableAmountInr: paiseToRupees(receivablePaise),
      candidatePayableAmountPaise: finalEarningsPaise,
      status: 'INVOICED_PENDING',
      createdBy: auth.uid,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.update(db.collection('candidates').doc(candidateUid), {
      walletBalance: paiseToRupees(nextAvail),
      totalEarnings: paiseToRupees(nextTotalEarnings),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: 'WALLET_RECONCILIATION_CREDITED',
      actorUid: auth.uid,
      actorRole: auth.role,
      targetUid: candidateUid,
      targetCollection: 'wallet_accounts',
      targetId: candidateUid,
      metadata: {
        reconciliationId,
        creditPaise,
        balanceBeforePaise: prevAvail,
        balanceAfterPaise: nextAvail,
      },
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      ok: true,
      transactionId: txId,
      candidateUid,
      creditedPaise: creditPaise,
      availableBalancePaise: nextAvail,
      availableBalanceInr: paiseToRupees(nextAvail),
    };
  });
}

/**
 * 2. Candidate submits a Withdrawal Request (min ₹500 = 50000 paise).
 *    - Enforces candidate ownership, Work Active lifecycle, KYC APPROVED, Bank VERIFIED.
 *    - Atomic transaction: verifies availableBalancePaise >= amountPaise, moves funds to onHoldBalancePaise,
 *      enforces idempotencyKey & blocks duplicate active pending withdrawals, writes immutable ledger & audit log.
 *    - Zero real money movement in development.
 */
export async function handleRequestCandidateWithdrawal(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAuthContext(caller);
  if (auth.role && auth.role !== 'candidate') {
    throw new HttpsError('permission-denied', 'Only candidate owners may submit withdrawal requests.');
  }
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const amountCheck = validateWithdrawalRequestAmount(input.amountInr);
  if (!amountCheck.ok || !amountCheck.amountPaise) {
    throw new HttpsError('invalid-argument', amountCheck.error || 'Invalid withdrawal amount.');
  }
  const amountPaise = amountCheck.amountPaise;

  const idempotencyKey =
    typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (idempotencyKey.length < 8 || idempotencyKey.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(idempotencyKey)) {
    throw new HttpsError('invalid-argument', 'Valid idempotencyKey (8–128 safe chars) is required.');
  }

  // Deterministic withdrawal doc ID per (uid, idempotencyKey) guarantees strict atomic idempotency!
  const withdrawalId = `wd_${auth.uid}_${idempotencyKey}`;
  const wdRef = db.collection('withdrawal_requests').doc(withdrawalId);
  const candRef = db.collection('candidates').doc(auth.uid);
  const walletRef = db.collection('wallet_accounts').doc(auth.uid);

  // Check for existing active withdrawal outside transaction for clean user feedback
  const activeSnap = await db
    .collection('withdrawal_requests')
    .where('candidateUid', '==', auth.uid)
    .get();
  const hasOtherActive = activeSnap.docs.some((d) => {
    const st = String(d.data().status || '');
    return d.id !== withdrawalId && ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING'].includes(st);
  });
  if (hasOtherActive) {
    throw new HttpsError(
      'failed-precondition',
      'An active withdrawal request is already in progress. Duplicate concurrent withdrawals are blocked.'
    );
  }

  return db.runTransaction(async (tx) => {
    const existingWd = await tx.get(wdRef);
    if (existingWd.exists) {
      const row = existingWd.data() || {};
      return {
        ok: true,
        idempotentReplay: true,
        withdrawalId,
        amountPaise: Number(row.amountPaise || amountPaise),
        amountInr: paiseToRupees(Number(row.amountPaise || amountPaise)),
        status: String(row.status || 'REQUESTED'),
      };
    }

    const [candSnap, walletSnap] = await Promise.all([tx.get(candRef), tx.get(walletRef)]);
    if (!candSnap.exists) throw new HttpsError('not-found', 'Candidate profile not found.');
    const cand = candSnap.data() || {};

    if (cand.lifecycleState !== 'Work Active') {
      throw new HttpsError(
        'failed-precondition',
        `Withdrawals require Work Active status (current: ${cand.lifecycleState || 'Unknown'}).`
      );
    }
    if (String(cand.kycStatus || '').toUpperCase() !== 'APPROVED') {
      throw new HttpsError('failed-precondition', 'Approved KYC is mandatory before requesting withdrawal.');
    }
    if (String(cand.bankStatus || '').toUpperCase() !== 'VERIFIED') {
      throw new HttpsError('failed-precondition', 'Verified Bank/UPI details are mandatory before requesting withdrawal.');
    }

    const wallet = walletSnap.exists ? walletSnap.data() || {} : {};
    const availPaise = Number(wallet.availableBalancePaise || 0);
    const onHoldPaise = Number(wallet.onHoldBalancePaise || 0);
    if (availPaise < amountPaise) {
      throw new HttpsError(
        'failed-precondition',
        `Insufficient available wallet balance (available ₹${paiseToRupees(availPaise)}, requested ₹${paiseToRupees(amountPaise)}).`
      );
    }

    const nextAvail = availPaise - amountPaise;
    const nextHold = onHoldPaise + amountPaise;
    const txDocRef = db.collection('wallet_transactions').doc(`hold_${withdrawalId}`);

    tx.set(
      walletRef,
      {
        availableBalancePaise: nextAvail,
        onHoldBalancePaise: nextHold,
        availableBalanceInr: paiseToRupees(nextAvail),
        onHoldBalanceInr: paiseToRupees(nextHold),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(wdRef, {
      withdrawalId,
      idempotencyKey,
      candidateUid: auth.uid,
      candidateId: String(cand.candidateId || ''),
      amountPaise,
      amountInr: paiseToRupees(amountPaise),
      currency: 'INR',
      status: 'REQUESTED' as WithdrawalStatus,
      reviewedBy: null,
      reviewReason: null,
      paymentReference: null,
      requestedAt: FieldValue.serverTimestamp(),
      reviewedAt: null,
      paidAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(txDocRef, {
      transactionId: txDocRef.id,
      idempotencyKey: `hold_${withdrawalId}`,
      candidateUid: auth.uid,
      candidateId: String(cand.candidateId || ''),
      type: 'WITHDRAWAL_HOLD',
      amountPaise: -amountPaise,
      amountInr: -paiseToRupees(amountPaise),
      balanceBeforePaise: availPaise,
      balanceAfterPaise: nextAvail,
      referenceType: 'withdrawal_request',
      referenceId: withdrawalId,
      description: `Funds placed on hold for withdrawal request ${withdrawalId}.`,
      status: 'POSTED',
      createdBy: auth.uid,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.update(candRef, {
      walletBalance: paiseToRupees(nextAvail),
      pendingPayout: paiseToRupees(nextHold),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('notifications').doc(), {
      recipientUid: auth.uid,
      category: 'Withdrawals',
      title: 'Withdrawal Request Received',
      body: `Your withdrawal request for ₹${paiseToRupees(amountPaise)} is queued for finance review.`,
      actionRoute: '/candidate/withdrawals',
      read: false,
      readAt: null,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: 'WITHDRAWAL_REQUESTED',
      actorUid: auth.uid,
      actorRole: auth.role || 'candidate',
      targetUid: auth.uid,
      targetCollection: 'withdrawal_requests',
      targetId: withdrawalId,
      metadata: { amountPaise, balanceBeforePaise: availPaise, balanceAfterPaise: nextAvail },
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      ok: true,
      withdrawalId,
      amountPaise,
      amountInr: paiseToRupees(amountPaise),
      status: 'REQUESTED',
      availableBalancePaise: nextAvail,
      onHoldBalancePaise: nextHold,
    };
  });
}

/**
 * 3. Admin / Super Admin transitions a withdrawal request (`UNDER_REVIEW`, `APPROVED`, `PROCESSING`, `PAID`, `REJECTED`).
 *    - Strictly denies candidate, HR, management, vendor, corporate, and self-approval.
 *    - Atomic balance settlement on `PAID` (clears hold, adds to `paidAmountPaise`) or `REJECTED` (refunds hold to `availableBalancePaise`).
 *    - Records ledger reference only; NEVER initiates real money movement in development.
 */
export async function handleReviewCandidateWithdrawal(
  db: Firestore,
  caller: AuthContextInfo | null,
  rawPayload: unknown
) {
  const auth = requireAdminCaller(caller);
  const input = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<
    string,
    unknown
  >;
  const withdrawalId = typeof input.withdrawalId === 'string' ? input.withdrawalId.trim() : '';
  const nextStatus = String(input.nextStatus || '').trim().toUpperCase() as WithdrawalStatus;
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const paymentReference =
    typeof input.paymentReference === 'string' ? input.paymentReference.trim() : null;

  if (!withdrawalId) throw new HttpsError('invalid-argument', 'withdrawalId is required.');
  if (reason.length < 5 || reason.length > 500) {
    throw new HttpsError('invalid-argument', 'A clear review reason (5–500 chars) is required.');
  }
  if (nextStatus === 'PAID' && (!paymentReference || paymentReference.length < 4)) {
    throw new HttpsError('invalid-argument', 'paymentReference is required when marking a withdrawal PAID.');
  }

  const wdRef = db.collection('withdrawal_requests').doc(withdrawalId);

  return db.runTransaction(async (tx) => {
    const wdSnap = await tx.get(wdRef);
    if (!wdSnap.exists) throw new HttpsError('not-found', 'Withdrawal request not found.');
    const wd = wdSnap.data() || {};
    const targetUid = String(wd.candidateUid || '');
    if (targetUid === auth.uid) {
      throw new HttpsError('permission-denied', 'Admins cannot approve their own withdrawal requests.');
    }

    const prevStatus = String(wd.status || 'REQUESTED') as WithdrawalStatus;
    if (!canTransitionWithdrawalStatus(prevStatus, nextStatus)) {
      throw new HttpsError(
        'failed-precondition',
        `Invalid withdrawal transition from ${prevStatus} to ${nextStatus}.`
      );
    }

    const amountPaise = Number(wd.amountPaise || 0);
    const walletRef = db.collection('wallet_accounts').doc(targetUid);
    const walletSnap = await tx.get(walletRef);
    const w = walletSnap.exists ? walletSnap.data() || {} : {};
    const availPaise = Number(w.availableBalancePaise || 0);
    const onHoldPaise = Number(w.onHoldBalancePaise || 0);
    const paidPaise = Number(w.paidAmountPaise || 0);

    let nextAvail = availPaise;
    let nextHold = onHoldPaise;
    let nextPaid = paidPaise;

    if (nextStatus === 'PAID') {
      if (onHoldPaise < amountPaise) {
        throw new HttpsError('failed-precondition', 'Wallet on-hold balance is lower than withdrawal amount.');
      }
      nextHold = onHoldPaise - amountPaise;
      nextPaid = paidPaise + amountPaise;
      tx.set(db.collection('wallet_transactions').doc(`paid_${withdrawalId}`), {
        transactionId: `paid_${withdrawalId}`,
        idempotencyKey: `paid_${withdrawalId}`,
        candidateUid: targetUid,
        candidateId: String(wd.candidateId || ''),
        type: 'WITHDRAWAL_PAID',
        amountPaise: -amountPaise,
        amountInr: -paiseToRupees(amountPaise),
        balanceBeforePaise: availPaise,
        balanceAfterPaise: availPaise,
        referenceType: 'withdrawal_request',
        referenceId: withdrawalId,
        paymentReference,
        description: `Withdrawal settled (${paymentReference}).`,
        status: 'POSTED',
        createdBy: auth.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    } else if (nextStatus === 'REJECTED') {
      nextHold = Math.max(0, onHoldPaise - amountPaise);
      nextAvail = availPaise + amountPaise;
      tx.set(db.collection('wallet_transactions').doc(`rel_${withdrawalId}`), {
        transactionId: `rel_${withdrawalId}`,
        idempotencyKey: `rel_${withdrawalId}`,
        candidateUid: targetUid,
        candidateId: String(wd.candidateId || ''),
        type: 'WITHDRAWAL_RELEASE',
        amountPaise,
        amountInr: paiseToRupees(amountPaise),
        balanceBeforePaise: availPaise,
        balanceAfterPaise: nextAvail,
        referenceType: 'withdrawal_request',
        referenceId: withdrawalId,
        description: `Withdrawal rejected and funds returned to available balance: ${reason}`,
        status: 'POSTED',
        createdBy: auth.uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    tx.update(wdRef, {
      status: nextStatus,
      reviewedBy: auth.uid,
      reviewReason: reason,
      paymentReference: nextStatus === 'PAID' ? paymentReference : wd.paymentReference ?? null,
      reviewedAt: FieldValue.serverTimestamp(),
      paidAt: nextStatus === 'PAID' ? FieldValue.serverTimestamp() : wd.paidAt ?? null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (nextStatus === 'PAID' || nextStatus === 'REJECTED') {
      tx.set(
        walletRef,
        {
          availableBalancePaise: nextAvail,
          onHoldBalancePaise: nextHold,
          paidAmountPaise: nextPaid,
          availableBalanceInr: paiseToRupees(nextAvail),
          onHoldBalanceInr: paiseToRupees(nextHold),
          paidAmountInr: paiseToRupees(nextPaid),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      tx.update(db.collection('candidates').doc(targetUid), {
        walletBalance: paiseToRupees(nextAvail),
        pendingPayout: paiseToRupees(nextHold),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(db.collection('notifications').doc(), {
      recipientUid: targetUid,
      category: 'Withdrawals',
      title: `Withdrawal ${nextStatus}`,
      body: reason,
      actionRoute: '/candidate/withdrawals',
      read: false,
      readAt: null,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('audit_logs').doc(), {
      action: `WITHDRAWAL_${nextStatus}`,
      actorUid: auth.uid,
      actorRole: auth.role,
      targetUid,
      targetCollection: 'withdrawal_requests',
      targetId: withdrawalId,
      metadata: {
        previousStatus: prevStatus,
        nextStatus,
        amountPaise,
        paymentReference: nextStatus === 'PAID' ? paymentReference : null,
        reason,
      },
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      ok: true,
      withdrawalId,
      previousStatus: prevStatus,
      nextStatus,
      availableBalancePaise: nextAvail,
      onHoldBalancePaise: nextHold,
      paidAmountPaise: nextPaid,
    };
  });
}

/**
 * 4. Read-only Candidate Wallet Overview (self or Admin/Super Admin).
 */
export async function handleGetCandidateWalletOverview(
  db: Firestore,
  caller: AuthContextInfo | null,
  requestedUid?: unknown
) {
  const auth = requireAuthContext(caller);
  const targetUid =
    typeof requestedUid === 'string' && requestedUid.trim() ? requestedUid.trim() : auth.uid;
  if (targetUid !== auth.uid && (!auth.role || !ADMIN_ROLES.has(auth.role))) {
    throw new HttpsError('permission-denied', 'Cannot view another candidate wallet.');
  }

  const [walletSnap, txSnap, wdSnap, recSnap, dailySnap] = await Promise.all([
    db.collection('wallet_accounts').doc(targetUid).get(),
    db.collection('wallet_transactions').where('candidateUid', '==', targetUid).get(),
    db.collection('withdrawal_requests').where('candidateUid', '==', targetUid).get(),
    db.collection('period_reconciliations').where('candidateUid', '==', targetUid).get(),
    db.collection('daily_payment_ledger').where('candidateUid', '==', targetUid).get(),
  ]);

  const w = walletSnap.exists ? walletSnap.data() || {} : {};
  return {
    ok: true,
    candidateUid: targetUid,
    wallet: {
      currency: 'INR',
      totalEarningsPaise: Number(w.totalEarningsPaise || 0),
      paidAmountPaise: Number(w.paidAmountPaise || 0),
      pendingAmountPaise: Number(w.pendingAmountPaise || 0),
      availableBalancePaise: Number(w.availableBalancePaise || 0),
      onHoldBalancePaise: Number(w.onHoldBalancePaise || 0),
      totalEarningsInr: paiseToRupees(Number(w.totalEarningsPaise || 0)),
      paidAmountInr: paiseToRupees(Number(w.paidAmountPaise || 0)),
      pendingAmountInr: paiseToRupees(Number(w.pendingAmountPaise || 0)),
      availableBalanceInr: paiseToRupees(Number(w.availableBalancePaise || 0)),
      onHoldBalanceInr: paiseToRupees(Number(w.onHoldBalancePaise || 0)),
    },
    transactions: txSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
    withdrawals: wdSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
    reconciliations: recSnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
    dailyPayments: dailySnap.docs.map((d) => ({ id: d.id, ...serializeDoc(d.data()) })),
  };
}

/**
 * 5. Admin Finance Dashboard Summary (Admin / Super Admin ONLY — HR/Management denied!).
 */
export async function handleGetAdminFinanceSummary(
  db: Firestore,
  caller: AuthContextInfo | null
) {
  requireAdminCaller(caller);

  const [walletsSnap, wdSnap, rcvSnap, recSnap] = await Promise.all([
    db.collection('wallet_accounts').limit(500).get(),
    db.collection('withdrawal_requests').limit(300).get(),
    db.collection('company_receivables').limit(300).get(),
    db.collection('period_reconciliations').limit(300).get(),
  ]);

  let totalCandidatePayablePaise = 0;
  let totalCandidatePaidPaise = 0;
  let totalOnHoldPaise = 0;
  for (const d of walletsSnap.docs) {
    const w = d.data();
    totalCandidatePayablePaise += Number(w.availableBalancePaise || 0);
    totalCandidatePaidPaise += Number(w.paidAmountPaise || 0);
    totalOnHoldPaise += Number(w.onHoldBalancePaise || 0);
  }

  let totalCompanyReceivablesPaise = 0;
  const companyReceivables = rcvSnap.docs.map((d) => {
    const r = d.data();
    totalCompanyReceivablesPaise += Number(r.receivableAmountPaise || 0);
    return { id: d.id, ...serializeDoc(r) };
  });

  const withdrawals: Array<Record<string, unknown>> = wdSnap.docs.map((d) => ({
    id: d.id,
    ...serializeDoc(d.data()),
  }));
  const reconciliations: Array<Record<string, unknown>> = recSnap.docs.map((d) => ({
    id: d.id,
    ...serializeDoc(d.data()),
  }));

  return {
    ok: true,
    summary: {
      totalCandidatePayableInr: paiseToRupees(totalCandidatePayablePaise),
      totalCandidatePaidInr: paiseToRupees(totalCandidatePaidPaise),
      totalOnHoldInr: paiseToRupees(totalOnHoldPaise),
      totalCompanyReceivablesInr: paiseToRupees(totalCompanyReceivablesPaise),
      pendingWithdrawalsCount: withdrawals.filter((w) => w.status === 'REQUESTED' || w.status === 'UNDER_REVIEW').length,
      approvedWithdrawalsCount: withdrawals.filter((w) => w.status === 'APPROVED' || w.status === 'PROCESSING').length,
      paidWithdrawalsCount: withdrawals.filter((w) => w.status === 'PAID').length,
    },
    withdrawals,
    companyReceivables,
    reconciliations,
  };
}
