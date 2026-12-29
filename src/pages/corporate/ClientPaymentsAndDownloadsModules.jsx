import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileArchive,
  History,
  Loader2,
  Lock,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { Card } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormTextarea } from '../../components/common/FormControls';
import { fetchClientQuotations } from '../../services/marketplaceService';
import {
  createOrderFromAcceptedQuotation,
  fetchClientDownloadHistory,
  fetchClientEntitlements,
  fetchClientOrders,
  fetchClientPaymentHistory,
  fetchClientRefunds,
  initiateClientOrderPayment,
  requestAuthorizedDatasetDownloadUrl,
  submitClientRefundRequest,
  verifyClientOrderPayment,
} from '../../services/paymentsAndEntitlementsService';

function money(currency, amountMajor) {
  return `${String(currency || 'USD').toUpperCase()} ${Number(amountMajor || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSize(bytes) {
  const n = Number(bytes || 0);
  if (n <= 0) return '—';
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / 1024).toFixed(1)} KB`;
}

// ============================================================================
// 1. CLIENT ORDERS, PAYMENT HISTORY & REFUND REQUESTS
// ============================================================================
export function ClientOrdersAndPaymentsSection({ onOpenDownloads }) {
  const [view, setView] = useState('orders'); // orders | history | refunds
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState([]);
  const [acceptedQuotes, setAcceptedQuotes] = useState([]);
  const [payments, setPayments] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [gatewayConfigured, setGatewayConfigured] = useState(false);
  const [banner, setBanner] = useState('');
  const [busyId, setBusyId] = useState('');

  // Order detail & refund modals
  const [detailOrder, setDetailOrder] = useState(null);
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundReason, setRefundReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [oRes, qRes, pRes, rRes] = await Promise.all([
      fetchClientOrders({ page: 1, pageSize: 25 }),
      fetchClientQuotations({ page: 1, pageSize: 25 }),
      fetchClientPaymentHistory({ page: 1, pageSize: 25 }),
      fetchClientRefunds(),
    ]);
    const loadedOrders = oRes.ok ? oRes.orders || [] : [];
    setOrders(loadedOrders);
    setGatewayConfigured(Boolean(oRes.gatewayConfigured));
    const orderedQuoteKeys = new Set(loadedOrders.map((o) => `${o.quotationId}_v${o.quotationVersionNumber}`));
    setAcceptedQuotes(
      (qRes.ok ? qRes.quotations || [] : []).filter(
        (q) => q.status === 'Accepted' && !orderedQuoteKeys.has(`${q.id}_v${q.versionNumber}`)
      )
    );
    setPayments(pRes.ok ? pRes.payments || [] : []);
    setRefunds(rRes.ok ? rRes.refunds || [] : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateOrder = async (quotationId) => {
    setBusyId(quotationId);
    setBanner('');
    const res = await createOrderFromAcceptedQuotation(quotationId);
    setBusyId('');
    setBanner(res.ok ? `Order ${res.order?.orderRef} created from your accepted quotation snapshot.` : res.message || 'Could not create order.');
    if (res.ok) loadAll();
  };

  const handlePayNow = async (order) => {
    setBusyId(order.orderId);
    setBanner('');
    const res = await initiateClientOrderPayment(order.orderId);
    setBusyId('');
    if (res.ok) {
      setBanner(
        `Provider order ${res.checkout?.providerOrderId || ''} initialized (${res.checkout?.provider}). Complete payment via provider checkout—access activates only after server verification.`
      );
      loadAll();
    } else {
      setBanner(res.message || 'Payment initiation unavailable.');
    }
  };

  const handleVerifyStatus = async (order) => {
    setBusyId(`ver_${order.orderId}`);
    setBanner('');
    const res = await verifyClientOrderPayment(order.orderId);
    setBusyId('');
    setBanner(res.message || (res.verified ? 'Payment verified and dataset access activated!' : `Current status: ${res.status}`));
    loadAll();
  };

  const handleRefundSubmit = async (e) => {
    e.preventDefault();
    if (!refundTarget) return;
    setBusyId(`ref_${refundTarget.orderId}`);
    const res = await submitClientRefundRequest(refundTarget.orderId, refundReason.trim());
    setBusyId('');
    if (res.ok) {
      setRefundTarget(null);
      setRefundReason('');
      setBanner(`Refund request ${res.refundRequest?.refundRef} submitted for Super Admin review.`);
      loadAll();
    } else {
      setBanner(res.message || 'Could not submit refund request.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#16324F]">My Orders &amp; Payments</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Create orders from accepted quotations, track verified payment status, and manage refund requests. Dataset access unlocks only after server-verified payment capture.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={loadAll}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {!gatewayConfigured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          <strong>Payment Gateway Pending Activation:</strong> Online payment processing requires provider credentials to be activated by FutureZar Administration. You can still review accepted quotations and create orders safely.
        </div>
      )}

      {banner && (
        <div className="rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] p-3.5 text-xs font-semibold text-[#16324F]">
          {banner}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF0] pb-2.5">
        {[
          { id: 'orders', label: `My Orders (${orders.length})`, icon: Receipt },
          { id: 'history', label: `Payment History (${payments.length})`, icon: CreditCard },
          { id: 'refunds', label: `Refund Requests (${refunds.length})`, icon: RotateCcw },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setView(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                view === t.id ? 'bg-[#16324F] text-white' : 'border border-[#E5EAF0] bg-white text-[#16324F]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex justify-center py-10 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading orders &amp; payments...
        </div>
      ) : (
        <>
          {view === 'orders' && (
            <div className="space-y-4">
              {acceptedQuotes.length > 0 && (
                <Card className="border-[#159BD7]/30 bg-[#F5FAFF]">
                  <h3 className="font-display text-sm font-bold text-[#16324F]">
                    Accepted Quotations Ready for Order Creation
                  </h3>
                  <div className="mt-3 space-y-2.5">
                    {acceptedQuotes.map((q) => (
                      <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE8F2] bg-white p-3 text-xs">
                        <div>
                          <strong className="text-[#16324F]">{q.quotationRef} (v{q.versionNumber}) — {q.title}</strong>
                          <div className="text-[#64748B]">Accepted Total: {money(q.currency, q.grandTotal)}</div>
                        </div>
                        <Button size="sm" variant="cta" disabled={busyId === q.id} onClick={() => handleCreateOrder(q.id)}>
                          {busyId === q.id ? 'Creating...' : 'Create Order'}
                        </Button>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {orders.length === 0 ? (
                <Card className="py-10 text-center text-xs text-[#64748B]">
                  No orders yet. Accept a published quotation first to create an order.
                </Card>
              ) : (
                <div className="space-y-3">
                  {orders.map((o) => (
                    <Card key={o.orderId}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#159BD7]">{o.orderRef}</span>
                            <Badge autoStatus>{o.paymentStatus}</Badge>
                            <Badge variant={o.entitlementStatus === 'Active' ? 'success' : 'neutral'}>
                              Access: {o.entitlementStatus}
                            </Badge>
                          </div>
                          <h3 className="mt-1 font-display text-sm font-bold text-[#16324F]">{o.title}</h3>
                          <div className="mt-0.5 text-xs text-[#475569]">
                            Total: <strong>{money(o.currency, o.amountMajor)}</strong> • From {o.quotationRef} v{o.quotationVersionNumber}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" onClick={() => setDetailOrder(o)}>
                            Details
                          </Button>
                          {['Created', 'Failed'].includes(o.paymentStatus) && (
                            <Button size="sm" variant="cta" disabled={busyId === o.orderId} onClick={() => handlePayNow(o)}>
                              {busyId === o.orderId ? 'Initializing...' : 'Proceed to Payment'}
                            </Button>
                          )}
                          {['Pending', 'Authorized'].includes(o.paymentStatus) && (
                            <Button size="sm" variant="primary" disabled={busyId === `ver_${o.orderId}`} onClick={() => handleVerifyStatus(o)}>
                              {busyId === `ver_${o.orderId}` ? 'Verifying...' : 'Verify Status'}
                            </Button>
                          )}
                          {o.paymentStatus === 'Captured' && (
                            <>
                              <Button size="sm" variant="primary" onClick={() => onOpenDownloads?.()}>
                                <Download className="h-3.5 w-3.5" /> Open Downloads
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setRefundTarget(o)}>
                                Request Refund
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

          {view === 'history' && (
            <Card>
              {payments.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#64748B]">No payment attempts recorded yet.</p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {payments.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                      <div>
                        <strong className="font-mono text-[#16324F]">{p.paymentRef}</strong> • Order {p.orderRef} ({p.provider})
                        {p.failureReason && <div className="text-rose-600">{p.failureReason}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        <strong>{money(p.currency, p.amountMajor)}</strong>
                        <Badge autoStatus>{p.status}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {view === 'refunds' && (
            <Card>
              {refunds.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#64748B]">No refund requests submitted.</p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {refunds.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                      <div>
                        <strong className="font-mono text-[#16324F]">{r.refundRef}</strong> • Order {r.orderRef}
                        <p className="mt-0.5 text-[#64748B]">{r.reason}</p>
                      </div>
                      <Badge autoStatus>{r.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </>
      )}

      {/* Order Detail Modal */}
      <Modal isOpen={Boolean(detailOrder)} onClose={() => setDetailOrder(null)} title={detailOrder ? `Order ${detailOrder.orderRef}` : ''}>
        {detailOrder && (
          <div className="space-y-2.5 text-xs">
            <div className="rounded-xl bg-[#F8FAFC] p-3.5 space-y-1">
              <div><strong>Title:</strong> {detailOrder.title}</div>
              <div><strong>Accepted Quotation:</strong> {detailOrder.quotationRef} (v{detailOrder.quotationVersionNumber})</div>
              <div><strong>Payment Status:</strong> {detailOrder.paymentStatus}</div>
              <div><strong>Entitlement Status:</strong> {detailOrder.entitlementStatus}</div>
              <div><strong>Subtotal:</strong> {money(detailOrder.currency, detailOrder.subtotal)}</div>
              {detailOrder.discountAmount > 0 && <div><strong>Discount:</strong> -{money(detailOrder.currency, detailOrder.discountAmount)}</div>}
              {detailOrder.taxAmount > 0 && <div><strong>{detailOrder.taxLabel || 'Tax'} ({detailOrder.taxRatePercent}%):</strong> {money(detailOrder.currency, detailOrder.taxAmount)}</div>}
              <div className="pt-1 font-bold text-[#16324F]">Total Payable: {money(detailOrder.currency, detailOrder.amountMajor)}</div>
            </div>
          </div>
        )}
      </Modal>

      {/* Refund Request Modal */}
      <Modal isOpen={Boolean(refundTarget)} onClose={() => setRefundTarget(null)} title={refundTarget ? `Request Refund — ${refundTarget.orderRef}` : ''}>
        <form onSubmit={handleRefundSubmit} className="space-y-3">
          <FormTextarea
            label="Reason for Refund / Support Request"
            required
            rows={3}
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            placeholder="Describe why you are requesting a refund (Super Admin reviews and processes authorized refunds)..."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setRefundTarget(null)}>Cancel</Button>
            <Button type="submit" variant="cta" size="sm">Submit Request</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// ============================================================================
// 2. CLIENT DATASET ACCESS, AUTHORIZED DOWNLOADS & DOWNLOAD HISTORY
// ============================================================================
export function ClientDatasetDownloadsSection() {
  const [tab, setTab] = useState('entitlements'); // entitlements | history
  const [loading, setLoading] = useState(true);
  const [entitlements, setEntitlements] = useState([]);
  const [history, setHistory] = useState([]);
  const [busyFileKey, setBusyFileKey] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    const [eRes, hRes] = await Promise.all([fetchClientEntitlements(), fetchClientDownloadHistory()]);
    setEntitlements(eRes.ok ? eRes.entitlements || [] : []);
    setHistory(hRes.ok ? hRes.logs || [] : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleDownload = async (ent, file) => {
    const key = `${ent.entitlementId}:${file.fileId}`;
    setBusyFileKey(key);
    setNotice('');
    const res = await requestAuthorizedDatasetDownloadUrl(ent.entitlementId, file.fileId);
    setBusyFileKey('');
    if (res.ok && res.url) {
      window.open(res.url, '_blank', 'noopener,noreferrer');
      setNotice(
        `Authorized short-lived download link issued for ${res.fileName} (expires in ${res.expiresInSeconds}s; supports resumable HTTP Range downloads). Note: Authorization issuance is logged—verify your browser download completes cleanly.`
      );
      loadData();
    } else {
      setNotice(res.message || 'Download authorization denied.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#16324F]">Dataset Access &amp; Secure Downloads</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Licensed deliverables served directly from private Backblaze B2 via short-lived (≤180s) authorized links supporting resumable Range downloads.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={loadData}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {notice && (
        <div className="rounded-xl border border-[#159BD7]/30 bg-[#EAF7FF] p-3.5 text-xs font-semibold text-[#16324F]">
          {notice}
        </div>
      )}

      <div className="flex gap-2 border-b border-[#E5EAF0] pb-2.5">
        <button
          type="button"
          onClick={() => setTab('entitlements')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
            tab === 'entitlements' ? 'bg-[#16324F] text-white' : 'border border-[#E5EAF0] bg-white text-[#16324F]'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" /> Licensed Datasets ({entitlements.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
            tab === 'history' ? 'bg-[#16324F] text-white' : 'border border-[#E5EAF0] bg-white text-[#16324F]'
          }`}
        >
          <History className="h-3.5 w-3.5" /> Download Authorization Log ({history.length})
        </button>
      </div>

      {loading ? (
        <div className="flex justify-center py-10 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading entitlements...
        </div>
      ) : tab === 'entitlements' ? (
        entitlements.length === 0 ? (
          <Card className="py-10 text-center">
            <Lock className="mx-auto h-7 w-7 text-[#159BD7]" />
            <p className="mt-2 text-xs text-[#64748B]">
              No active paid dataset entitlements yet. Complete verified payment on an order to unlock authorized downloads.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {entitlements.map((ent) => (
              <Card key={ent.entitlementId}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={ent.status === 'Active' ? 'success' : 'danger'}>{ent.status}</Badge>
                      <span className="font-mono text-xs text-[#64748B]">Order {ent.orderRef}</span>
                    </div>
                    <h3 className="mt-1.5 font-display text-base font-bold text-[#16324F]">{ent.datasetTitle}</h3>
                    <div className="mt-1 flex flex-wrap gap-3 text-xs text-[#64748B]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-[#159BD7]" /> Expires: {ent.expiresAtIso ? ent.expiresAtIso.slice(0, 10) : '—'}
                      </span>
                      <span>
                        Authorizations: <strong>{ent.downloadsUsed} / {ent.maxDownloads}</strong> ({ent.downloadsRemaining} remaining)
                      </span>
                    </div>
                    {ent.revocationReason && (
                      <p className="mt-1 text-xs font-medium text-rose-600">Notice: {ent.revocationReason}</p>
                    )}
                  </div>
                </div>

                {ent.status === 'Active' && (
                  <div className="mt-4 space-y-2 border-t border-[#F1F5F9] pt-3">
                    {ent.deliverableFiles.length === 0 ? (
                      <p className="flex items-center gap-1.5 text-xs text-amber-700">
                        <AlertCircle className="h-4 w-4" /> Entitlement is Active. Deliverable package files are being prepared by FutureZar Operations.
                      </p>
                    ) : (
                      ent.deliverableFiles.map((f) => {
                        const key = `${ent.entitlementId}:${f.fileId}`;
                        return (
                          <div key={f.fileId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3 text-xs">
                            <div className="flex items-center gap-2">
                              <FileArchive className="h-4 w-4 text-[#159BD7]" />
                              <div>
                                <div className="font-bold text-[#16324F]">{f.fileName}</div>
                                <div className="text-[11px] text-[#64748B]">
                                  {f.partLabel ? `${f.partLabel} • ` : ''}{fmtSize(f.fileSizeBytes)}
                                  {f.checksumSha256 ? ` • SHA-256: ${f.checksumSha256.slice(0, 12)}…` : ''}
                                </div>
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant="cta"
                              disabled={busyFileKey === key || ent.downloadsRemaining <= 0}
                              onClick={() => handleDownload(ent, f)}
                            >
                              <Download className="h-3.5 w-3.5" /> {busyFileKey === key ? 'Signing...' : 'Authorize & Download'}
                            </Button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </Card>
            ))}
          </div>
        )
      ) : (
        <Card>
          {history.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#64748B]">No download authorizations recorded yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {history.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <div>
                    <strong className="text-[#16324F]">{h.fileName}</strong> ({h.datasetTitle})
                    <div className="text-[11px] text-[#64748B]">Order {h.orderRef} • {new Date(h.issuedAtIso).toLocaleString()}</div>
                  </div>
                  <Badge variant="sky">
                    <CheckCircle2 className="mr-1 h-3 w-3 inline" /> {h.eventType}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
