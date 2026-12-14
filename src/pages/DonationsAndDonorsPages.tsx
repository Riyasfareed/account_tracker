import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, ArrowLeftRight, Paperclip, Edit2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/translations';
import {
  apiRequest,
  createIdempotencyKey,
  downloadAuthenticatedFile,
  formatLkr,
  getSriLankaTodayClient,
} from '../lib/api';
import {
  AlertNotice,
  EmptyState,
  LoadingPanel,
  MetricStrip,
  ModalDialog,
  PageHeader,
  ReceiptUploadField,
  StatusText,
  type PendingReceiptFile,
} from '../components/ui/Primitives';
import type {
  AttachmentMeta,
  DonorRecord,
  FinancialTransactionRecord,
  ItemDonationRecord,
  TransferRecord,
} from '../shared/types';

// ===================== ITEM DONATIONS LIST =====================

interface EnrichedItemDonation extends ItemDonationRecord {
  projectName: string;
  projectCode: string;
  donorName: string;
  createdByName: string;
  attachments?: AttachmentMeta[];
}

export function ItemDonationsListPage() {
  const { user, projects } = useAuth();
  const { t } = useI18n();
  const [projectId, setProjectId] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<EnrichedItemDonation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<EnrichedItemDonation | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (projectId) qs.set('projectId', projectId);
      if (search) qs.set('search', search);
      const res = await apiRequest<{ itemDonations: EnrichedItemDonation[] }>(
        `/item-donations?${qs.toString()}`,
      );
      setItems(res.itemDonations);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load item donations.');
    } finally {
      setLoading(false);
    }
  }, [projectId, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    try {
      await apiRequest(`/item-donations/${voidTarget.id}/void`, {
        method: 'POST',
        body: { reason: voidReason },
      });
      setVoidTarget(null);
      setVoidReason('');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to void item donation.');
    }
  };

  const totalEstimated = items
    .filter((i) => i.status === 'POSTED')
    .reduce((s, i) => s + i.estimatedTotalValueCents, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.itemDonations')}
        subtitle={t('tx.nonCashNotice')}
        actions={
          <Link
            to="/item-donations/new"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t('tx.addItemDonation')}</span>
          </Link>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search item donations"
          placeholder={t('common.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 flex-1 min-w-[200px] px-3 text-sm border border-slate-300 rounded-md"
        />
        <select
          aria-label="Filter item donations by project"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <div className="text-xs font-medium text-slate-700 ml-auto">
          Total Estimated Non-Cash Value:{' '}
          <span className="font-semibold tabular-nums text-slate-900">{formatLkr(totalEstimated)}</span>
        </div>
      </div>

      {loading ? (
        <LoadingPanel />
      ) : items.length === 0 ? (
        <EmptyState
          title="No item donations recorded"
          description="Record non-cash donations such as school bags, books, rice, or chairs separately from cash accounts."
          action={
            <Link
              to="/item-donations/new"
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-md"
            >
              {t('tx.addItemDonation')}
            </Link>
          }
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-3">{t('common.date')}</th>
                  <th className="text-left font-medium px-4 py-3">{t('common.reference')}</th>
                  <th className="text-left font-medium px-4 py-3">Item & Description</th>
                  <th className="text-left font-medium px-4 py-3">Donor</th>
                  <th className="text-right font-medium px-4 py-3">Quantity</th>
                  <th className="text-right font-medium px-4 py-3">Est. Total (Non-Cash)</th>
                  <th className="text-left font-medium px-4 py-3">{t('common.status')}</th>
                  <th className="text-right font-medium px-4 py-3">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => {
                  const canVoid =
                    item.status === 'POSTED' &&
                    (user?.role !== 'USER' || item.createdBy === user?.id);
                  return (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap text-slate-600">{item.donationDate}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {item.referenceNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{item.itemName}</div>
                        <div className="text-xs text-slate-500">
                          {item.projectCode}
                          {item.description ? ` · ${item.description}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{item.donorName}</td>
                      <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                        {item.quantity} {item.unit}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap">
                        {formatLkr(item.estimatedTotalValueCents)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusText status={item.status} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2.5">
                        {item.attachments && item.attachments.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadAuthenticatedFile(
                                `/attachments/${item.attachments![0].id}`,
                                item.attachments![0].originalFilename,
                              )
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>Receipt</span>
                          </button>
                        )}
                        {canVoid && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget(item);
                              setVoidReason('');
                            }}
                            className="text-xs font-medium text-red-700 hover:underline"
                          >
                            {t('common.void')}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ModalDialog
        open={Boolean(voidTarget)}
        title={`Void Item Donation ${voidTarget?.referenceNumber || ''}`}
        onClose={() => setVoidTarget(null)}
      >
        <form onSubmit={handleVoid} className="space-y-4">
          <div>
            <label htmlFor="void-item-reason" className="block text-sm font-medium text-slate-700 mb-1">
              Void Reason *
            </label>
            <textarea
              id="void-item-reason"
              required
              minLength={3}
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVoidTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-red-700 rounded-md">
              Confirm Void
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

// ===================== RECORD ITEM DONATION FORM =====================

export function ItemDonationFormPage() {
  const { projects, activeProjectId } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const activeProjects = projects.filter((p) => p.status === 'ACTIVE');
  const [projectId, setProjectId] = useState(
    searchParams.get('projectId') || activeProjectId || activeProjects[0]?.id || '',
  );
  const [donors, setDonors] = useState<DonorRecord[]>([]);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [donorId, setDonorId] = useState('');
  const [donationDate, setDonationDate] = useState(getSriLankaTodayClient());
  const [itemName, setItemName] = useState('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('units');
  const [estimatedUnitValue, setEstimatedUnitValue] = useState('0.00');
  const [manualTotal, setManualTotal] = useState('');
  const [notes, setNotes] = useState('');
  const [receipt, setReceipt] = useState<PendingReceiptFile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    apiRequest<{ donors: DonorRecord[] }>(`/donors?projectId=${projectId}`)
      .then((res) => setDonors(res.donors))
      .catch(() => setDonors([]));
  }, [projectId]);

  const computedTotal = (() => {
    const q = Number(quantity);
    const u = Number(estimatedUnitValue);
    if (!Number.isFinite(q) || !Number.isFinite(u) || q <= 0 || u < 0) return 0;
    return Math.round(q * u * 100);
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ itemDonation: ItemDonationRecord }>('/item-donations', {
        method: 'POST',
        idempotencyKey: createIdempotencyKey(),
        body: {
          projectId,
          donorId: isAnonymous ? null : donorId || null,
          isAnonymous: isAnonymous || !donorId,
          donationDate,
          itemName,
          description,
          quantity: Number(quantity),
          unit,
          estimatedUnitValue,
          estimatedTotalValue: manualTotal.trim() ? manualTotal : undefined,
          notes,
        },
      });
      if (receipt) {
        await apiRequest('/attachments', {
          method: 'POST',
          body: {
            projectId,
            entityType: 'ITEM_DONATION',
            entityId: res.itemDonation.id,
            originalFilename: receipt.originalFilename,
            contentType: receipt.contentType,
            dataBase64: receipt.dataBase64,
          },
        });
      }
      navigate('/item-donations');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to record item donation.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader title={t('tx.addItemDonation')} subtitle={t('tx.nonCashNotice')} />
      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="idn-project" className="block text-sm font-medium text-slate-700 mb-1">
              Active Project *
            </label>
            <select
              id="idn-project"
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select active project...</option>
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="idn-date" className="block text-sm font-medium text-slate-700 mb-1">
              Donation Date *
            </label>
            <input
              id="idn-date"
              type="date"
              required
              max={getSriLankaTodayClient()}
              value={donationDate}
              onChange={(e) => setDonationDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={isAnonymous}
              onChange={(e) => setIsAnonymous(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>{t('common.anonymous')}</span>
          </label>
          {!isAnonymous && (
            <select
              aria-label="Select donor"
              value={donorId}
              onChange={(e) => setDonorId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select donor...</option>
              {donors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.type})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="idn-name" className="block text-sm font-medium text-slate-700 mb-1">
              Item Name *
            </label>
            <input
              id="idn-name"
              type="text"
              required
              placeholder="e.g. School Bags, Samba Rice, Chairs"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="idn-desc" className="block text-sm font-medium text-slate-700 mb-1">
              {t('common.description')}
            </label>
            <input
              id="idn-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="idn-qty" className="block text-sm font-medium text-slate-700 mb-1">
              Quantity *
            </label>
            <input
              id="idn-qty"
              type="number"
              step="any"
              min="0.01"
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="idn-unit" className="block text-sm font-medium text-slate-700 mb-1">
              Unit of Measure *
            </label>
            <input
              id="idn-unit"
              type="text"
              required
              placeholder="bags, kg, books, chairs"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="idn-unit-val" className="block text-sm font-medium text-slate-700 mb-1">
              Est. Unit Value (LKR)
            </label>
            <input
              id="idn-unit-val"
              type="text"
              inputMode="decimal"
              value={estimatedUnitValue}
              onChange={(e) => setEstimatedUnitValue(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <label htmlFor="idn-total-override" className="block text-sm font-medium text-slate-700 mb-1">
              Override Estimated Total (LKR, Optional)
            </label>
            <input
              id="idn-total-override"
              type="text"
              inputMode="decimal"
              placeholder={`Auto: ${(computedTotal / 100).toFixed(2)}`}
              value={manualTotal}
              onChange={(e) => setManualTotal(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-sm">
            <div className="text-xs text-slate-500">Calculated Non-Cash Value</div>
            <div className="font-semibold tabular-nums text-slate-900">
              {manualTotal.trim() ? `LKR ${manualTotal}` : formatLkr(computedTotal)}
            </div>
          </div>
        </div>

        <div>
          <label htmlFor="idn-notes" className="block text-sm font-medium text-slate-700 mb-1">
            {t('common.notes')}
          </label>
          <input
            id="idn-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <ReceiptUploadField value={receipt} onChange={setReceipt} />

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
          <Link to="/item-donations" className="px-4 py-2 text-sm border border-slate-300 rounded-md">
            {t('common.cancel')}
          </Link>
          <button
            type="submit"
            disabled={submitting || !projectId}
            className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
          >
            {submitting ? 'Saving...' : t('tx.addItemDonation')}
          </button>
        </div>
      </form>
    </div>
  );
}

// ===================== DONOR DIRECTORY & DONOR DETAILS =====================

interface EnrichedDonor extends DonorRecord {
  projectName: string;
  totalCashCents: number;
  cashDonationCount: number;
  totalItemEstimatedCents: number;
  itemDonationCount: number;
}

export function DonorsDirectoryPage() {
  const { user, projects, activeProjectId } = useAuth();
  const { t } = useI18n();
  const [projectId, setProjectId] = useState('');
  const [search, setSearch] = useState('');
  const [donors, setDonors] = useState<EnrichedDonor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editDonorTarget, setEditDonorTarget] = useState<EnrichedDonor | null>(null);
  const [newProjId, setNewProjId] = useState(activeProjectId || projects[0]?.id || '');
  const [name, setName] = useState('');
  const [type, setType] = useState<'INDIVIDUAL' | 'ORGANIZATION'>('INDIVIDUAL');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (projectId) qs.set('projectId', projectId);
      if (search) qs.set('search', search);
      const res = await apiRequest<{ donors: EnrichedDonor[] }>(`/donors?${qs.toString()}`);
      setDonors(res.donors);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load donors.');
    } finally {
      setLoading(false);
    }
  }, [projectId, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editDonorTarget) {
        await apiRequest(`/donors/${editDonorTarget.id}`, {
          method: 'PATCH',
          body: { name, type, email, phone, address, notes },
        });
      } else {
        await apiRequest('/donors', {
          method: 'POST',
          body: { projectId: newProjId || projects[0]?.id, name, type, email, phone, address, notes },
        });
      }
      setModalOpen(false);
      setEditDonorTarget(null);
      setName('');
      setEmail('');
      setPhone('');
      setAddress('');
      setNotes('');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save donor.');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('nav.donors')}
        subtitle={
          user?.role === 'USER'
            ? 'Donors you personally entered for your donations. Other users’ confidential donor details are protected.'
            : 'Project-scoped donor directory with cash and non-cash contribution totals.'
        }
        actions={
          <button
            type="button"
            onClick={() => {
              setEditDonorTarget(null);
              setNewProjId(projectId || activeProjectId || projects[0]?.id || '');
              setName('');
              setType('INDIVIDUAL');
              setEmail('');
              setPhone('');
              setAddress('');
              setNotes('');
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Donor</span>
          </button>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap gap-3">
        <input
          type="search"
          aria-label="Search donors"
          placeholder={t('common.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 flex-1 min-w-[200px] px-3 text-sm border border-slate-300 rounded-md"
        />
        <select
          aria-label="Filter donors by project"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingPanel />
      ) : donors.length === 0 ? (
        <EmptyState title="No donors found" description="Add a donor record to track cash and item donation history." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-3">Donor Name</th>
                  <th className="text-left font-medium px-4 py-3">Project</th>
                  <th className="text-left font-medium px-4 py-3">Contact</th>
                  <th className="text-right font-medium px-4 py-3">Cash Contributions</th>
                  <th className="text-right font-medium px-4 py-3">Item Est. Value</th>
                  <th className="text-right font-medium px-4 py-3">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {donors.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link to={`/donors/${d.id}`} className="font-semibold text-teal-800 hover:underline">
                        {d.name}
                      </Link>
                      <div className="text-xs text-slate-500">{d.type}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{d.projectName}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {[d.phone, d.email].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-medium text-emerald-700 whitespace-nowrap">
                      {formatLkr(d.totalCashCents)} ({d.cashDonationCount})
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                      {formatLkr(d.totalItemEstimatedCents)} ({d.itemDonationCount})
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                      <button
                        type="button"
                        onClick={() => {
                          setEditDonorTarget(d);
                          setNewProjId(d.projectId);
                          setName(d.name);
                          setType(d.type);
                          setEmail(d.email || '');
                          setPhone(d.phone || '');
                          setAddress(d.address || '');
                          setNotes(d.notes || '');
                          setModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-teal-700 hover:underline"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>{t('common.edit')}</span>
                      </button>
                      <Link to={`/donors/${d.id}`} className="text-xs font-medium text-teal-700 hover:underline">
                        History
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ModalDialog
        open={modalOpen}
        title={editDonorTarget ? `Edit Donor — ${editDonorTarget.name}` : 'Create Donor Record'}
        onClose={() => {
          setModalOpen(false);
          setEditDonorTarget(null);
        }}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="don-proj" className="block text-sm font-medium text-slate-700 mb-1">
                Project *
              </label>
              <select
                id="don-proj"
                required
                disabled={Boolean(editDonorTarget)}
                value={newProjId}
                onChange={(e) => setNewProjId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="don-type" className="block text-sm font-medium text-slate-700 mb-1">
                Type *
              </label>
              <select
                id="don-type"
                value={type}
                onChange={(e) => setType(e.target.value as 'INDIVIDUAL' | 'ORGANIZATION')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="INDIVIDUAL">{t('common.individual')}</option>
                <option value="ORGANIZATION">{t('common.organization')}</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="don-name" className="block text-sm font-medium text-slate-700 mb-1">
              Donor Name *
            </label>
            <input
              id="don-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="don-email" className="block text-sm font-medium text-slate-700 mb-1">
                Email (Private)
              </label>
              <input
                id="don-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="don-phone" className="block text-sm font-medium text-slate-700 mb-1">
                Phone (Private)
              </label>
              <input
                id="don-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label htmlFor="don-addr" className="block text-sm font-medium text-slate-700 mb-1">
              Address
            </label>
            <input
              id="don-addr"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-md">
              Save Donor
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function DonorDetailPage() {
  const { id } = useParams();
  const [data, setData] = useState<{
    donor: DonorRecord;
    projectName: string;
    summary: { totalCashCents: number; totalItemEstimatedCents: number; cashCount: number; itemCount: number };
    cashDonations: FinancialTransactionRecord[];
    itemDonations: ItemDonationRecord[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    apiRequest<NonNullable<typeof data>>(`/donors/${id}`)
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed to load donor.'))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <LoadingPanel />;
  if (error) return <AlertNotice type="error" message={error} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={data.donor.name}
        subtitle={`${data.donor.type} · ${data.projectName}${data.donor.phone ? ` · ${data.donor.phone}` : ''}${data.donor.email ? ` · ${data.donor.email}` : ''}`}
        actions={
          <Link to="/donors" className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-md bg-white">
            Back to Donors
          </Link>
        }
      />

      <MetricStrip
        items={[
          { label: 'Total Cash Donations', value: formatLkr(data.summary.totalCashCents), tone: 'positive' },
          { label: 'Cash Donation Records', value: String(data.summary.cashCount) },
          { label: 'Est. Item Donations (Non-Cash)', value: formatLkr(data.summary.totalItemEstimatedCents) },
          { label: 'Item Donation Records', value: String(data.summary.itemCount) },
        ]}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-semibold text-sm">Cash Donation History</div>
          <ul className="divide-y divide-slate-100">
            {data.cashDonations.length === 0 ? (
              <li className="px-5 py-6 text-sm text-slate-500">No cash donations yet.</li>
            ) : (
              data.cashDonations.map((cd) => (
                <li key={cd.id} className="px-5 py-3 flex items-center justify-between gap-2 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">{cd.description}</div>
                    <div className="text-xs text-slate-500">
                      {cd.transactionDate} · {cd.referenceNumber} · <StatusText status={cd.status} />
                    </div>
                  </div>
                  <div className="font-semibold tabular-nums text-emerald-700">{formatLkr(cd.amountCents)}</div>
                </li>
              ))
            )}
          </ul>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-semibold text-sm">Item Donation History (Non-Cash)</div>
          <ul className="divide-y divide-slate-100">
            {data.itemDonations.length === 0 ? (
              <li className="px-5 py-6 text-sm text-slate-500">No item donations yet.</li>
            ) : (
              data.itemDonations.map((it) => (
                <li key={it.id} className="px-5 py-3 flex items-center justify-between gap-2 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">
                      {it.quantity} {it.unit} — {it.itemName}
                    </div>
                    <div className="text-xs text-slate-500">
                      {it.donationDate} · {it.referenceNumber} · <StatusText status={it.status} />
                    </div>
                  </div>
                  <div className="font-semibold tabular-nums text-slate-800">
                    {formatLkr(it.estimatedTotalValueCents)}
                  </div>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}

// ===================== ACCOUNT-TO-ACCOUNT TRANSFERS (SAME PROJECT ONLY) =====================

interface EnrichedTransfer extends TransferRecord {
  projectName: string;
  sourceAccountName: string;
  destinationAccountName: string;
  createdByName: string;
}

export function AccountTransfersPage() {
  const { projects, activeProjectId, setActiveProjectId } = useAuth();
  const { t } = useI18n();
  const activeProjects = projects.filter((p) => p.status === 'ACTIVE');
  const [selectedProjectId, setSelectedProjectId] = useState(activeProjectId || activeProjects[0]?.id || '');
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string; status: string; balance?: { availableBalanceCents: number } }>>([]);
  const [transfers, setTransfers] = useState<EnrichedTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [sourceAccountId, setSourceAccountId] = useState('');
  const [destinationAccountId, setDestinationAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [transferDate, setTransferDate] = useState(getSriLankaTodayClient());
  const [description, setDescription] = useState('');
  const [supportingReference, setSupportingReference] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [voidTarget, setVoidTarget] = useState<EnrichedTransfer | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = selectedProjectId ? `?projectId=${selectedProjectId}` : '';
      const [trfRes, accRes] = await Promise.all([
        apiRequest<{ transfers: EnrichedTransfer[] }>(`/transfers${qs}`),
        selectedProjectId
          ? apiRequest<{ accounts: typeof accounts }>(`/projects/${selectedProjectId}/accounts`)
          : Promise.resolve({ accounts: [] }),
      ]);
      setTransfers(trfRes.transfers);
      const activeAccs = accRes.accounts.filter((a) => a.status === 'ACTIVE');
      setAccounts(activeAccs);
      if (activeAccs.length >= 2) {
        setSourceAccountId((prev) => (activeAccs.some((a) => a.id === prev) ? prev : activeAccs[0].id));
        setDestinationAccountId((prev) =>
          activeAccs.some((a) => a.id === prev) && prev !== activeAccs[0].id ? prev : activeAccs[1].id,
        );
      } else {
        setSourceAccountId(activeAccs[0]?.id || '');
        setDestinationAccountId('');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load transfers.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/transfers', {
        method: 'POST',
        idempotencyKey: createIdempotencyKey(),
        body: {
          projectId: selectedProjectId,
          sourceAccountId,
          destinationAccountId,
          amount,
          transferDate,
          description,
          supportingReference,
        },
      });
      setAmount('');
      setDescription('');
      setSupportingReference('');
      setNotice('Funds transferred atomically between project accounts. Total project cash balance remains unchanged.');
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    try {
      await apiRequest(`/transfers/${voidTarget.id}/void`, {
        method: 'POST',
        body: { reason: voidReason },
      });
      setVoidTarget(null);
      setVoidReason('');
      setNotice('Transfer reversed atomically on both accounts.');
      await loadData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to void transfer.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.transfers')}
        subtitle="Move funds between Cash and Bank accounts within the same project. Transfers never inflate income, expenses, or budget spending."
        actions={
          <select
            aria-label="Select project for transfer"
            value={selectedProjectId}
            onChange={(e) => {
              setSelectedProjectId(e.target.value);
              setActiveProjectId(e.target.value);
            }}
            className="h-9 px-3 text-xs font-medium bg-white border border-slate-300 rounded-md"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-4">
            <ArrowLeftRight className="w-4 h-4 text-teal-700" />
            <span>Initiate Same-Project Transfer</span>
          </h2>
          {accounts.length < 2 ? (
            <p className="text-sm text-slate-500">
              This project requires at least two active financial accounts to transfer funds.
            </p>
          ) : (
            <form onSubmit={handleTransfer} className="space-y-3.5">
              <div>
                <label htmlFor="trf-src" className="block text-xs font-medium text-slate-700 mb-1">
                  Source Account *
                </label>
                <select
                  id="trf-src"
                  required
                  value={sourceAccountId}
                  onChange={(e) => setSourceAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatLkr(a.balance?.availableBalanceCents)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="trf-dst" className="block text-xs font-medium text-slate-700 mb-1">
                  Destination Account *
                </label>
                <select
                  id="trf-dst"
                  required
                  value={destinationAccountId}
                  onChange={(e) => setDestinationAccountId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatLkr(a.balance?.availableBalanceCents)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="trf-amt" className="block text-xs font-medium text-slate-700 mb-1">
                    Amount (LKR) *
                  </label>
                  <input
                    id="trf-amt"
                    type="text"
                    inputMode="decimal"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="trf-date" className="block text-xs font-medium text-slate-700 mb-1">
                    Transfer Date *
                  </label>
                  <input
                    id="trf-date"
                    type="date"
                    required
                    max={getSriLankaTodayClient()}
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="trf-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Description *
                </label>
                <input
                  id="trf-desc"
                  type="text"
                  required
                  placeholder="e.g. Cash deposit to project bank account"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="trf-ref" className="block text-xs font-medium text-slate-700 mb-1">
                  Supporting Reference
                </label>
                <input
                  id="trf-ref"
                  type="text"
                  placeholder="Deposit slip #"
                  value={supportingReference}
                  onChange={(e) => setSupportingReference(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
              >
                {submitting ? 'Transferring...' : 'Execute Transfer'}
              </button>
            </form>
          )}
        </section>

        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-semibold text-sm">Transfer History</div>
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">{t('common.loading')}</div>
          ) : transfers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No transfers recorded for this project yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.date')}</th>
                    <th className="text-left font-medium px-4 py-2.5">Movement</th>
                    <th className="text-right font-medium px-4 py-2.5">{t('common.amount')}</th>
                    <th className="text-left font-medium px-4 py-2.5">{t('common.status')}</th>
                    <th className="text-right font-medium px-4 py-2.5">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transfers.map((trf) => (
                    <tr key={trf.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap text-slate-600">
                        <div>{trf.transferDate}</div>
                        <div className="font-mono text-[11px] text-slate-400">{trf.referenceNumber}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {trf.sourceAccountName} → {trf.destinationAccountName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {trf.description} · {trf.createdByName}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap">
                        {formatLkr(trf.amountCents)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusText status={trf.status} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {trf.status === 'POSTED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget(trf);
                              setVoidReason('');
                            }}
                            className="text-xs font-medium text-red-700 hover:underline"
                          >
                            Reverse / Void
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <ModalDialog
        open={Boolean(voidTarget)}
        title={`Reverse Transfer ${voidTarget?.referenceNumber || ''}`}
        onClose={() => setVoidTarget(null)}
      >
        <form onSubmit={handleVoid} className="space-y-4">
          <p className="text-sm text-slate-600">
            Reversing this transfer atomically restores the source account and deducts the destination account.
          </p>
          <div>
            <label htmlFor="void-trf-reason" className="block text-sm font-medium text-slate-700 mb-1">
              Reversal Reason *
            </label>
            <textarea
              id="void-trf-reason"
              required
              minLength={3}
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVoidTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-red-700 rounded-md">
              Confirm Reversal
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
