import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Download,
  FileArchive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { Card, KpiCard } from '../../components/common/Card';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { FormCheckbox, FormInput, FormSelect } from '../../components/common/FormControls';
import { fetchAdminDatasets } from '../../services/marketplaceService';
import {
  fetchAdminDeliverables,
  fetchAdminDownloadLogs,
  fetchAdminEntitlements,
  fetchAdminOrders,
  fetchAdminPaymentAuditLogs,
  fetchAdminPaymentHealth,
  fetchAdminPaymentTransactions,
  fetchAdminRefunds,
  processAdminRefundRequest,
  registerAdminDeliverable,
  runAdminPaymentReconciliation,
  saveAdminPaymentNonSecretSettings,
  updateAdminEntitlement,
  uploadAdminDeliverableToPrivateB2,
} from '../../services/paymentsAndEntitlementsService';

export default function PaymentAndEntitlementsPanel({ onNotify, initialSubTab = 'orders' }) {
  const [subTab, setSubTab] = useState(initialSubTab || 'orders'); // orders | refunds | entitlements | downloads | reconcile | config
  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [loading, setLoading] = useState(false);

  const [health, setHealth] = useState(null);
  const [orders, setOrders] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [refunds, setRefunds] = useState([]);
  const [entitlements, setEntitlements] = useState([]);
  const [deliverables, setDeliverables] = useState([]);
  const [datasets, setDatasets] = useState([]);
  const [downloadLogs, setDownloadLogs] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);

  // Deliverable upload modal
  const [delModalOpen, setDelModalOpen] = useState(false);
  const [delUploading, setDelUploading] = useState(false);
  const [delForm, setDelForm] = useState({
    datasetId: '',
    fileName: '',
    partLabel: 'Part 1',
    checksumSha256: '',
    storageObjectKey: '',
    extension: '',
    contentType: '',
    fileSizeBytes: 0,
  });

  // Non-secret payment settings form
  const [settingsForm, setSettingsForm] = useState({
    enabled: true,
    activeProvider: 'razorpay',
    mode: 'sandbox',
    defaultAccessDurationDays: 30,
    defaultMaxDownloads: 5,
  });

  const loadHealth = useCallback(async () => {
    const res = await fetchAdminPaymentHealth();
    if (res.ok) {
      setHealth(res);
      if (res.settings) {
        setSettingsForm({
          enabled: res.settings.enabled !== false,
          activeProvider: res.settings.activeProvider || (res.activeProvider !== 'unconfigured' ? res.activeProvider : 'razorpay'),
          mode: res.settings.mode || 'sandbox',
          defaultAccessDurationDays: Number(res.settings.defaultAccessDurationDays || 30),
          defaultMaxDownloads: Number(res.settings.defaultMaxDownloads || 5),
        });
      }
    }
  }, []);

  const loadTab = useCallback(async () => {
    setLoading(true);
    await loadHealth();
    if (subTab === 'orders') {
      const [oRes, tRes] = await Promise.all([fetchAdminOrders({ page: 1, pageSize: 50 }), fetchAdminPaymentTransactions()]);
      if (oRes.ok) setOrders(oRes.orders || []);
      if (tRes.ok) setTransactions(tRes.payments || []);
    } else if (subTab === 'refunds') {
      const rRes = await fetchAdminRefunds();
      if (rRes.ok) setRefunds(rRes.refunds || []);
    } else if (subTab === 'entitlements') {
      const [eRes, dRes, dsRes] = await Promise.all([fetchAdminEntitlements(), fetchAdminDeliverables(), fetchAdminDatasets({ page: 1, pageSize: 50 })]);
      if (eRes.ok) setEntitlements(eRes.entitlements || []);
      if (dRes.ok) setDeliverables(dRes.deliverables || []);
      if (dsRes.ok) setDatasets(dsRes.datasets || []);
    } else if (subTab === 'downloads') {
      const dlRes = await fetchAdminDownloadLogs();
      if (dlRes.ok) setDownloadLogs(dlRes.logs || []);
    } else if (subTab === 'reconcile') {
      const aRes = await fetchAdminPaymentAuditLogs();
      if (aRes.ok) setAuditLogs(aRes.logs || []);
    }
    setLoading(false);
  }, [subTab, loadHealth]);

  useEffect(() => {
    loadTab();
  }, [loadTab]);

  const handleDeliverableUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !delForm.datasetId) {
      onNotify?.('Select target dataset first.');
      return;
    }
    setDelUploading(true);
    const up = await uploadAdminDeliverableToPrivateB2({ datasetId: delForm.datasetId, file });
    setDelUploading(false);
    if (up.ok) {
      setDelForm((p) => ({
        ...p,
        fileName: p.fileName || file.name,
        storageObjectKey: up.storageObjectKey,
        extension: up.extension,
        contentType: up.contentType,
        fileSizeBytes: up.fileSizeBytes,
      }));
      onNotify?.('Deliverable uploaded privately to Backblaze B2.');
    } else {
      onNotify?.(up.message || 'Upload failed.');
    }
  };

  const handleRegisterDeliverable = async (e) => {
    e.preventDefault();
    const res = await registerAdminDeliverable(delForm);
    if (res.ok) {
      setDelModalOpen(false);
      onNotify?.('Deliverable registered under marketplace/deliverables/.');
      loadTab();
    } else {
      onNotify?.(res.message || 'Deliverable registration failed.');
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      await saveAdminPaymentNonSecretSettings(settingsForm);
      onNotify?.('Non-secret payment settings saved to system_config/payment_settings.');
      loadHealth();
    } catch (err) {
      onNotify?.(err?.message || 'Could not save payment settings.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[#16324F] sm:text-xl">
            Client Payments, Entitlements &amp; Secure Dataset Delivery
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Super Admin financial controls for client dataset orders, verified webhooks, refunds, paid entitlements, private B2 deliverables, and reconciliation.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={loadTab}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <KpiCard label="Gateway Status" value={health?.configured ? health.activeProvider.toUpperCase() : 'UNCONFIGURED'} subtitle={health?.mode || 'sandbox'} tone="navy" icon={CreditCard} />
        <KpiCard label="Client Orders" value={String(orders.length)} subtitle="Loaded orders" tone="sky" icon={CheckCircle2} />
        <KpiCard label="Active Entitlements" value={String(entitlements.filter((e) => e.status === 'Active').length)} subtitle={`${entitlements.length} total`} tone="orange" icon={ShieldCheck} />
        <KpiCard label="Refund Requests" value={String(refunds.filter((r) => r.status === 'Requested').length)} subtitle="Pending review" tone="sky" icon={RotateCcw} />
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[#E5EAF0] pb-3">
        {[
          { id: 'orders', label: 'Orders & Payments', icon: CreditCard },
          { id: 'refunds', label: 'Refunds', icon: RotateCcw },
          { id: 'entitlements', label: 'Entitlements & Deliverables', icon: ShieldCheck },
          { id: 'downloads', label: 'Download Logs', icon: Download },
          { id: 'reconcile', label: 'Reconciliation & Audit', icon: ScrollText },
          { id: 'config', label: 'Gateway Settings', icon: Settings },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                subTab === t.id ? 'bg-[#16324F] text-white' : 'border border-[#E5EAF0] bg-white text-[#16324F]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {loading && (
        <div className="flex justify-center py-6 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#159BD7]" /> Loading...
        </div>
      )}

      {subTab === 'orders' && (
        <div className="space-y-4">
          <Card>
            <h2 className="font-display text-sm font-bold text-[#16324F]">Client Orders ({orders.length})</h2>
            <div className="mt-3 space-y-2 text-xs">
              {orders.length === 0 ? (
                <p className="text-[#64748B]">No client dataset orders created yet.</p>
              ) : (
                orders.map((o) => (
                  <div key={o.orderId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                    <div>
                      <strong className="font-mono text-[#159BD7]">{o.orderRef}</strong> • {o.organization} ({o.quotationRef} v{o.quotationVersionNumber})
                      <div className="text-[11px] text-[#64748B]">{o.currency} {Number(o.amountMajor || 0).toFixed(2)} • Provider: {o.provider || 'Pending'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge autoStatus>{o.paymentStatus}</Badge>
                      <Badge variant={o.entitlementStatus === 'Active' ? 'success' : 'neutral'}>Access: {o.entitlementStatus}</Badge>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card>
            <h2 className="font-display text-sm font-bold text-[#16324F]">Payment Transactions &amp; Failures ({transactions.length})</h2>
            <div className="mt-3 space-y-2 text-xs">
              {transactions.length === 0 ? (
                <p className="text-[#64748B]">No payment transactions recorded yet.</p>
              ) : (
                transactions.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                    <div>
                      <strong className="font-mono text-[#16324F]">{p.paymentRef}</strong> • {p.orderRef} ({p.provider})
                      {p.failureReason && <div className="text-rose-600">{p.failureReason}</div>}
                    </div>
                    <Badge autoStatus>{p.status}</Badge>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {subTab === 'refunds' && (
        <Card>
          <h2 className="font-display text-sm font-bold text-[#16324F]">Refund Requests ({refunds.length})</h2>
          <div className="mt-3 space-y-2.5 text-xs">
            {refunds.length === 0 ? (
              <p className="text-[#64748B]">No refund requests submitted.</p>
            ) : (
              refunds.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                  <div>
                    <strong className="font-mono text-[#16324F]">{r.refundRef}</strong> • Order {r.orderRef} ({r.organization})
                    <div className="text-[#64748B]">{r.reason}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge autoStatus>{r.status}</Badge>
                    {r.status === 'Requested' && (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={async () => {
                            const res = await processAdminRefundRequest(r.id, { action: 'approve' });
                            onNotify?.(res.ok ? `Refund ${r.refundRef} initiated.` : res.message);
                            loadTab();
                          }}
                        >
                          Approve &amp; Refund
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await processAdminRefundRequest(r.id, { action: 'reject', adminNote: 'Rejected after review.' });
                            onNotify?.('Refund request rejected.');
                            loadTab();
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {subTab === 'entitlements' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-bold text-[#16324F]">Private B2 Deliverables ({deliverables.length})</h2>
                <p className="text-[11px] text-[#64748B]">Stored strictly under `marketplace/deliverables/{'{datasetId}'}/...` (isolated from samples &amp; raw uploads).</p>
              </div>
              <Button size="sm" variant="cta" onClick={() => setDelModalOpen(true)}>
                <FileArchive className="h-3.5 w-3.5" /> Register Deliverable File
              </Button>
            </div>
            <div className="mt-3 space-y-2 text-xs">
              {deliverables.map((d) => (
                <div key={d.id} className="flex flex-wrap justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                  <div><strong>{d.fileName}</strong> ({d.partLabel || d.extension}) • Dataset {d.datasetId}</div>
                  <Badge autoStatus>{d.status}</Badge>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="font-display text-sm font-bold text-[#16324F]">Paid Dataset Entitlements ({entitlements.length})</h2>
            <div className="mt-3 space-y-2.5 text-xs">
              {entitlements.length === 0 ? (
                <p className="text-[#64748B]">No paid dataset entitlements granted yet.</p>
              ) : (
                entitlements.map((e) => (
                  <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-3">
                    <div>
                      <strong className="text-[#16324F]">{e.datasetTitle}</strong> ({e.organization} • {e.orderRef})
                      <div className="text-[11px] text-[#64748B]">
                        Downloads: {e.downloadsUsed}/{e.maxDownloads} • Expires: {e.expiresAtIso?.slice(0, 10) || '—'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge autoStatus>{e.status}</Badge>
                      {e.status === 'Active' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await updateAdminEntitlement(e.id, { status: 'Revoked', reason: 'Revoked by Super Admin.' });
                            onNotify?.('Entitlement revoked.');
                            loadTab();
                          }}
                        >
                          <ShieldAlert className="h-3 w-3" /> Revoke
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={async () => {
                            await updateAdminEntitlement(e.id, { status: 'Active' });
                            onNotify?.('Entitlement reactivated.');
                            loadTab();
                          }}
                        >
                          Reactivate
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {subTab === 'downloads' && (
        <Card>
          <h2 className="font-display text-sm font-bold text-[#16324F]">Download Authorization Audit Logs ({downloadLogs.length})</h2>
          <p className="text-[11px] text-[#64748B]">Distinguishes signed URL authorization issuance (`AUTHORIZATION_ISSUED`) from verified completion.</p>
          <div className="mt-3 space-y-2 text-xs">
            {downloadLogs.length === 0 ? (
              <p className="text-[#64748B]">No download authorizations issued yet.</p>
            ) : (
              downloadLogs.map((l) => (
                <div key={l.id} className="flex flex-wrap justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                  <div><strong>{l.fileName}</strong> • {l.actorEmail} • Order {l.orderRef}</div>
                  <div className="text-[#64748B]">{l.eventType} • {new Date(l.createdAtIso).toLocaleString()}</div>
                </div>
              ))
            )}
          </div>
        </Card>
      )}

      {subTab === 'reconcile' && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#16324F]">Payment Reconciliation &amp; Audit Trail</h2>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                const res = await runAdminPaymentReconciliation();
                onNotify?.(res.ok ? `Reconciliation scanned ${res.scanned} pending order(s): ${res.reconciled} captured, ${res.discrepancies} discrepancies.` : res.message);
                loadTab();
              }}
            >
              Run Provider Reconciliation
            </Button>
          </div>
          <div className="mt-3 space-y-2 text-xs">
            {auditLogs.map((a) => (
              <div key={a.id} className="flex flex-wrap justify-between gap-2 rounded-xl border border-[#E5EAF0] bg-[#F8FAFC] p-2.5">
                <div><strong>{a.action}</strong> — {a.summary}</div>
                <span className="text-[#64748B]">{new Date(a.createdAtIso).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {subTab === 'config' && (
        <Card>
          <h2 className="font-display text-sm font-bold text-[#16324F]">Payment Gateway Configuration (Non-Secret)</h2>
          <p className="mt-1 text-xs text-[#64748B]">
            API keys and webhook signing secrets are NEVER stored in Firestore or displayed here. Configure secrets strictly via Cloudflare Worker (`wrangler secret put`).
          </p>
          {health?.missingSecrets?.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <strong>Missing Worker Secrets:</strong> {health.missingSecrets.join(', ')}
            </div>
          )}
          <form onSubmit={handleSaveSettings} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormSelect
              label="Active Provider Adapter"
              value={settingsForm.activeProvider}
              onChange={(e) => setSettingsForm({ ...settingsForm, activeProvider: e.target.value })}
              options={[
                { value: 'razorpay', label: 'Razorpay (India)' },
                { value: 'cashfree', label: 'Cashfree Payments (India)' },
                { value: 'payu', label: 'PayU India' },
                { value: 'custom_http', label: 'Custom HTTPS Adapter' },
              ]}
            />
            <FormSelect
              label="Environment Mode"
              value={settingsForm.mode}
              onChange={(e) => setSettingsForm({ ...settingsForm, mode: e.target.value })}
              options={[
                { value: 'sandbox', label: 'Sandbox / Test Mode' },
                { value: 'live', label: 'Live Production' },
              ]}
            />
            <FormInput
              label="Default Entitlement Access Duration (Days)"
              type="number"
              min="1"
              max="3650"
              value={settingsForm.defaultAccessDurationDays}
              onChange={(e) => setSettingsForm({ ...settingsForm, defaultAccessDurationDays: Number(e.target.value || 30) })}
            />
            <FormInput
              label="Default Permitted Download Count"
              type="number"
              min="1"
              max="1000"
              value={settingsForm.defaultMaxDownloads}
              onChange={(e) => setSettingsForm({ ...settingsForm, defaultMaxDownloads: Number(e.target.value || 5) })}
            />
            <FormCheckbox
              id="pay-enabled"
              label="Enable Client Order Payment Initiation (when Worker secrets are configured)"
              checked={settingsForm.enabled}
              onChange={(e) => setSettingsForm({ ...settingsForm, enabled: e.target.checked })}
            />
            <div className="flex items-end justify-end">
              <Button type="submit" size="sm" variant="cta">Save Non-Secret Settings</Button>
            </div>
          </form>
        </Card>
      )}

      {/* Register Deliverable Modal */}
      <Modal isOpen={delModalOpen} onClose={() => setDelModalOpen(false)} title="Register Private B2 Dataset Deliverable">
        <form onSubmit={handleRegisterDeliverable} className="space-y-3">
          <FormSelect
            label="Target Dataset"
            required
            value={delForm.datasetId}
            onChange={(e) => setDelForm({ ...delForm, datasetId: e.target.value })}
            options={datasets.map((d) => ({ value: d.id, label: d.title }))}
            placeholder="Select dataset..."
          />
          <FormInput label="Display File Name" required value={delForm.fileName} onChange={(e) => setDelForm({ ...delForm, fileName: e.target.value })} placeholder="dataset_part1.zip" />
          <FormInput label="Part / Manifest Label" value={delForm.partLabel} onChange={(e) => setDelForm({ ...delForm, partLabel: e.target.value })} />
          <FormInput label="SHA-256 Checksum (Optional)" value={delForm.checksumSha256} onChange={(e) => setDelForm({ ...delForm, checksumSha256: e.target.value })} />
          <div className="rounded-xl border border-dashed border-[#159BD7]/50 bg-[#F5FAFF] p-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2 font-semibold text-[#16324F]">
              <Upload className="h-4 w-4 text-[#159BD7]" />
              {delUploading ? 'Uploading deliverable to private B2...' : delForm.storageObjectKey ? 'Uploaded to Private B2 (Replace)' : 'Upload Deliverable Archive / Manifest'}
              <input type="file" onChange={handleDeliverableUpload} className="hidden" />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setDelModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="cta" size="sm" disabled={delUploading || !delForm.storageObjectKey}>Save Deliverable</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
