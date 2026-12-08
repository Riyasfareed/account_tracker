import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Paperclip, Download } from 'lucide-react';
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
  TransactionCategoryRecord,
  TransactionRevisionRecord,
  TransactionType,
} from '../shared/types';

interface EnrichedTransaction extends FinancialTransactionRecord {
  projectName: string;
  projectCode: string;
  projectStatus: string;
  accountName: string;
  categoryName: string;
  donorName: string | null;
  createdByName: string;
  attachmentCount: number;
}

interface SelectableAccount {
  id: string;
  name: string;
  type: 'CASH' | 'BANK';
  status: string;
  balance?: { availableBalanceCents: number };
}

// ===================== TRANSACTIONS LIST (REUSABLE FOR INCOME, EXPENSE, CASH DONATION) =====================

export function TransactionsListPage({ txType }: { txType: TransactionType }) {
  const { user, projects } = useAuth();
  const { t } = useI18n();
  const [searchParams] = useSearchParams();

  const [projectId, setProjectId] = useState(searchParams.get('projectId') || '');
  const [status, setStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [rows, setRows] = useState<EnrichedTransaction[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Detail modal
  const [detailTarget, setDetailTarget] = useState<{
    tx: EnrichedTransaction;
    revisions: TransactionRevisionRecord[];
    attachments: AttachmentMeta[];
  } | null>(null);

  // Edit modal
  const [editTarget, setEditTarget] = useState<EnrichedTransaction | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPayer, setEditPayer] = useState('');
  const [editReason, setEditReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Void modal
  const [voidTarget, setVoidTarget] = useState<EnrichedTransaction | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ type: txType, page: String(page), pageSize: '20' });
      if (projectId) qs.set('projectId', projectId);
      if (status) qs.set('status', status);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (search) qs.set('search', search);
      const res = await apiRequest<{
        transactions: EnrichedTransaction[];
        pagination: { total: number; totalPages: number };
      }>(`/transactions?${qs.toString()}`);
      setRows(res.transactions);
      setTotal(res.pagination.total);
      setTotalPages(res.pagination.totalPages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load transactions.');
    } finally {
      setLoading(false);
    }
  }, [txType, page, projectId, status, dateFrom, dateTo, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (tx: EnrichedTransaction) => {
    try {
      const res = await apiRequest<{
        revisions: TransactionRevisionRecord[];
        attachments: AttachmentMeta[];
      }>(`/transactions/${tx.id}`);
      setDetailTarget({ tx, revisions: res.revisions, attachments: res.attachments });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load details.');
    }
  };

  const openEdit = (tx: EnrichedTransaction) => {
    setEditTarget(tx);
    setEditAmount((tx.amountCents / 100).toFixed(2));
    setEditDate(tx.transactionDate);
    setEditDesc(tx.description);
    setEditPayer(tx.payerOrPayee || '');
    setEditReason('');
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/transactions/${editTarget.id}`, {
        method: 'PATCH',
        body: {
          amount: editAmount,
          transactionDate: editDate,
          description: editDesc,
          payerOrPayee: editPayer,
          editReason,
        },
      });
      setEditTarget(null);
      setNotice('Transaction updated with atomic ledger reversal/replacement and audit entry.');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/transactions/${voidTarget.id}/void`, {
        method: 'POST',
        body: { reason: voidReason },
      });
      setVoidTarget(null);
      setVoidReason('');
      setNotice('Transaction voided and reversed in the ledger.');
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to void transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  const titleKey =
    txType === 'INCOME'
      ? 'nav.income'
      : txType === 'EXPENSE'
        ? 'nav.expenses'
        : 'nav.cashDonations';
  const createPath =
    txType === 'INCOME'
      ? '/income/new'
      : txType === 'EXPENSE'
        ? '/expenses/new'
        : '/cash-donations/new';
  const createLabelKey =
    txType === 'INCOME'
      ? 'tx.addIncome'
      : txType === 'EXPENSE'
        ? 'tx.addExpense'
        : 'tx.addCashDonation';

  return (
    <div className="space-y-5">
      <PageHeader
        title={t(titleKey)}
        subtitle={
          user?.role === 'USER'
            ? 'Showing only transactions you personally recorded in your assigned projects.'
            : `${total} records across authorized projects.`
        }
        actions={
          <Link
            to={`${createPath}${projectId ? `?projectId=${projectId}` : ''}`}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t(createLabelKey)}</span>
          </Link>
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {notice && <AlertNotice type="success" message={notice} onDismiss={() => setNotice(null)} />}

      {/* Filter toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <input
          type="search"
          aria-label="Search transactions"
          placeholder={t('common.search')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md"
        />
        <select
          aria-label="Filter by project"
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">{t('common.allStatuses')}</option>
          <option value="POSTED">{t('common.posted')}</option>
          <option value="VOIDED">{t('common.voided')}</option>
        </select>
        <input
          type="date"
          aria-label="Date from"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md"
        />
        <input
          type="date"
          aria-label="Date to"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setPage(1);
          }}
          className="h-9 px-3 text-sm border border-slate-300 rounded-md"
        />
      </div>

      {loading ? (
        <LoadingPanel />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('common.noData')}
          description="No matching financial entries found for the selected filters."
          action={
            <Link
              to={createPath}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md"
            >
              {t(createLabelKey)}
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
                  <th className="text-left font-medium px-4 py-3">{t('common.description')}</th>
                  <th className="text-left font-medium px-4 py-3">
                    {txType === 'CASH_DONATION' ? 'Donor' : t('common.category')}
                  </th>
                  <th className="text-left font-medium px-4 py-3">{t('common.account')}</th>
                  <th className="text-right font-medium px-4 py-3">{t('common.amount')}</th>
                  <th className="text-left font-medium px-4 py-3">{t('common.status')}</th>
                  <th className="text-right font-medium px-4 py-3">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((tx) => {
                  const canModify =
                    tx.status === 'POSTED' &&
                    tx.projectStatus === 'ACTIVE' &&
                    (user?.role !== 'USER' || tx.createdBy === user?.id);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap text-slate-600">
                        {tx.transactionDate}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {tx.referenceNumber}
                        {tx.attachmentCount > 0 && (
                          <Paperclip className="inline w-3.5 h-3.5 ml-1 text-slate-400" aria-label="Has receipt" />
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 max-w-xs truncate">{tx.description}</div>
                        <div className="text-xs text-slate-500">
                          {tx.projectCode}
                          {tx.payerOrPayee ? ` · ${tx.payerOrPayee}` : ''} · {tx.createdByName}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                        {txType === 'CASH_DONATION' ? tx.donorName || t('common.anonymous') : tx.categoryName}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{tx.accountName}</td>
                      <td
                        className={`px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${
                          tx.status === 'VOIDED'
                            ? 'text-slate-400 line-through'
                            : txType === 'EXPENSE'
                              ? 'text-red-700'
                              : 'text-emerald-700'
                        }`}
                      >
                        {formatLkr(tx.amountCents)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusText status={tx.status} />
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-2.5">
                        <button
                          type="button"
                          onClick={() => void openDetail(tx)}
                          className="text-xs font-medium text-teal-700 hover:underline"
                        >
                          {t('common.view')}
                        </button>
                        {canModify && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(tx)}
                              className="text-xs font-medium text-slate-700 hover:underline"
                            >
                              {t('common.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVoidTarget(tx);
                                setVoidReason('');
                              }}
                              className="text-xs font-medium text-red-700 hover:underline"
                            >
                              {t('common.void')}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <span>
                Page {page} of {totalPages} ({total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 border border-slate-300 rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Detail Modal */}
      <ModalDialog
        open={Boolean(detailTarget)}
        title={`Transaction ${detailTarget?.tx.referenceNumber || ''}`}
        onClose={() => setDetailTarget(null)}
        maxWidth="max-w-xl"
      >
        {detailTarget && (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-md border border-slate-200">
              <div>
                <dt className="text-xs text-slate-500">Project</dt>
                <dd className="font-medium text-slate-900">{detailTarget.tx.projectName}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">{t('common.amount')}</dt>
                <dd className="font-semibold tabular-nums text-slate-900">
                  {formatLkr(detailTarget.tx.amountCents)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">{t('common.date')}</dt>
                <dd className="tabular-nums">{detailTarget.tx.transactionDate}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">{t('common.account')}</dt>
                <dd>{detailTarget.tx.accountName}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">{t('common.status')}</dt>
                <dd>
                  <StatusText status={detailTarget.tx.status} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">{t('common.recordedBy')}</dt>
                <dd>{detailTarget.tx.createdByName}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-500">{t('common.description')}</dt>
                <dd>{detailTarget.tx.description}</dd>
              </div>
              {detailTarget.tx.voidReason && (
                <div className="col-span-2 text-red-700">
                  <dt className="text-xs font-medium">Void Reason</dt>
                  <dd>{detailTarget.tx.voidReason}</dd>
                </div>
              )}
            </dl>

            {detailTarget.attachments.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-slate-700 mb-2">Receipts & Attachments</h3>
                <ul className="space-y-1.5">
                  {detailTarget.attachments.map((att) => (
                    <li
                      key={att.id}
                      className="flex items-center justify-between px-3 py-2 border border-slate-200 rounded-md"
                    >
                      <span className="text-xs text-slate-800 truncate">{att.originalFilename}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void downloadAuthenticatedFile(`/attachments/${att.id}`, att.originalFilename)
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detailTarget.revisions.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-slate-700 mb-2">Revision History</h3>
                <ul className="space-y-2">
                  {detailTarget.revisions.map((rev) => (
                    <li key={rev.id} className="p-3 bg-slate-50 border border-slate-200 rounded text-xs">
                      <div className="font-medium text-slate-800">
                        Revision #{rev.revisionNumber} · {rev.createdAt.slice(0, 19).replace('T', ' ')} UTC
                      </div>
                      <div className="text-slate-600 mt-0.5">Reason: {rev.reason}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </ModalDialog>

      {/* Edit Modal */}
      <ModalDialog
        open={Boolean(editTarget)}
        title={`Edit ${editTarget?.referenceNumber || ''}`}
        onClose={() => setEditTarget(null)}
      >
        <form onSubmit={handleEditSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-amt" className="block text-sm font-medium text-slate-700 mb-1">
                {t('common.amount')} *
              </label>
              <input
                id="edit-amt"
                type="text"
                inputMode="decimal"
                required
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="edit-date" className="block text-sm font-medium text-slate-700 mb-1">
                {t('common.date')} *
              </label>
              <input
                id="edit-date"
                type="date"
                required
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label htmlFor="edit-desc" className="block text-sm font-medium text-slate-700 mb-1">
              {t('common.description')} *
            </label>
            <input
              id="edit-desc"
              type="text"
              required
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          {txType !== 'CASH_DONATION' && (
            <div>
              <label htmlFor="edit-payer" className="block text-sm font-medium text-slate-700 mb-1">
                {txType === 'EXPENSE' ? 'Payee / Vendor' : 'Payer / Source'}
              </label>
              <input
                id="edit-payer"
                type="text"
                value={editPayer}
                onChange={(e) => setEditPayer(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          )}
          <div>
            <label htmlFor="edit-reason" className="block text-sm font-medium text-slate-700 mb-1">
              Reason for Correction (Required for Audit) *
            </label>
            <input
              id="edit-reason"
              type="text"
              required
              minLength={3}
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder="e.g. Corrected receipt total"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-md hover:bg-teal-800 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Void Modal */}
      <ModalDialog
        open={Boolean(voidTarget)}
        title={`Void Transaction ${voidTarget?.referenceNumber || ''}`}
        onClose={() => setVoidTarget(null)}
      >
        <form onSubmit={handleVoidSubmit} className="space-y-4">
          <p className="text-sm text-slate-600">
            Voiding creates an immutable reversal entry in the ledger and excludes this transaction from effective balances and totals while preserving its audit trail.
          </p>
          <div>
            <label htmlFor="void-reason" className="block text-sm font-medium text-slate-700 mb-1">
              Void Reason (Required) *
            </label>
            <textarea
              id="void-reason"
              required
              minLength={3}
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Explain why this entry is being voided"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVoidTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-md">
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-50"
            >
              {submitting ? 'Voiding...' : 'Confirm Void'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

// ===================== CREATE TRANSACTION FORM (INCOME, EXPENSE, CASH DONATION) =====================

export function TransactionFormPage({ txType }: { txType: TransactionType }) {
  const { user, projects, activeProjectId } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const activeProjects = projects.filter((p) => p.status === 'ACTIVE');
  const initialProject = searchParams.get('projectId') || activeProjectId || activeProjects[0]?.id || '';

  const [projectId, setProjectId] = useState(initialProject);
  const [accounts, setAccounts] = useState<SelectableAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [categories, setCategories] = useState<TransactionCategoryRecord[]>([]);
  const [donors, setDonors] = useState<DonorRecord[]>([]);

  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [transactionDate, setTransactionDate] = useState(getSriLankaTodayClient());
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [payerOrPayee, setPayerOrPayee] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [notes, setNotes] = useState('');

  // Quick Add Account (Super Admin) when project has no active accounts yet
  const [quickAccOpen, setQuickAccOpen] = useState(false);
  const [quickAccName, setQuickAccName] = useState('Main Cash Account');
  const [quickAccType, setQuickAccType] = useState<'CASH' | 'BANK'>('CASH');
  const [quickAccOpening, setQuickAccOpening] = useState('0');
  const [quickAccSaving, setQuickAccSaving] = useState(false);

  // Quick Add Category (Super Admin / Admin)
  const [quickCatOpen, setQuickCatOpen] = useState(false);
  const [quickCatName, setQuickCatName] = useState('');
  const [quickCatSaving, setQuickCatSaving] = useState(false);

  // Cash donation donor state
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [donorId, setDonorId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [quickDonorOpen, setQuickDonorOpen] = useState(false);
  const [quickDonorName, setQuickDonorName] = useState('');
  const [quickDonorType, setQuickDonorType] = useState<'INDIVIDUAL' | 'ORGANIZATION'>('INDIVIDUAL');
  const [quickDonorPhone, setQuickDonorPhone] = useState('');

  const [receipt, setReceipt] = useState<PendingReceiptFile | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budgetWarning, setBudgetWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId && activeProjects.length > 0) {
      setProjectId(searchParams.get('projectId') || activeProjectId || activeProjects[0].id);
    }
  }, [activeProjects, activeProjectId, projectId, searchParams]);

  useEffect(() => {
    if (txType !== 'CASH_DONATION') {
      const qs = projectId ? `?projectId=${projectId}&type=${txType}` : `?type=${txType}`;
      apiRequest<{ categories: TransactionCategoryRecord[] }>(`/categories${qs}`)
        .then((res) => {
          const active = res.categories.filter((c) => c.active);
          setCategories(active);
          setCategoryId((prev) => (active.some((c) => c.id === prev) ? prev : active[0]?.id || ''));
        })
        .catch(() => setCategories([]));
    }
  }, [projectId, txType]);

  useEffect(() => {
    if (!projectId) {
      setAccounts([]);
      setAccountId('');
      setDonors([]);
      return;
    }
    setLoadingAccounts(true);
    apiRequest<{ accounts: SelectableAccount[] }>(`/projects/${projectId}/accounts`)
      .then((res) => {
        const active = res.accounts.filter((a) => a.status === 'ACTIVE');
        setAccounts(active);
        setAccountId((prev) => (active.some((a) => a.id === prev) ? prev : active[0]?.id || ''));
      })
      .catch(() => {
        setAccounts([]);
        setAccountId('');
      })
      .finally(() => setLoadingAccounts(false));

    if (txType === 'CASH_DONATION') {
      apiRequest<{ donors: DonorRecord[] }>(`/donors?projectId=${projectId}`)
        .then((res) => setDonors(res.donors))
        .catch(() => setDonors([]));
    }
  }, [projectId, txType]);

  const handleQuickAddAccount = async () => {
    if (!quickAccName.trim() || !projectId) return;
    setQuickAccSaving(true);
    setError(null);
    try {
      await apiRequest(`/projects/${projectId}/accounts`, {
        method: 'POST',
        body: {
          name: quickAccName.trim(),
          type: quickAccType,
          openingBalance: quickAccOpening.trim() || '0',
          openingDate: getSriLankaTodayClient(),
        },
      });
      const res = await apiRequest<{ accounts: SelectableAccount[] }>(`/projects/${projectId}/accounts`);
      const active = res.accounts.filter((a) => a.status === 'ACTIVE');
      setAccounts(active);
      const newest = active[active.length - 1];
      if (newest) setAccountId(newest.id);
      setQuickAccOpen(false);
      setQuickAccName('Main Cash Account');
      setQuickAccOpening('0');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create financial account.');
    } finally {
      setQuickAccSaving(false);
    }
  };

  const handleQuickAddCategory = async () => {
    if (!quickCatName.trim() || txType === 'CASH_DONATION') return;
    setQuickCatSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ category: TransactionCategoryRecord }>('/categories', {
        method: 'POST',
        body: {
          projectId: user?.role === 'SUPER_ADMIN' ? null : projectId || null,
          name: quickCatName.trim(),
          type: txType,
        },
      });
      setCategories((prev) =>
        prev.some((c) => c.id === res.category.id) ? prev : [...prev, res.category],
      );
      setCategoryId(res.category.id);
      setQuickCatName('');
      setQuickCatOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    } finally {
      setQuickCatSaving(false);
    }
  };

  const handleQuickAddDonor = async () => {
    if (!quickDonorName.trim() || !projectId) return;
    try {
      const res = await apiRequest<{ donor: DonorRecord }>('/donors', {
        method: 'POST',
        body: {
          projectId,
          name: quickDonorName,
          type: quickDonorType,
          phone: quickDonorPhone,
        },
      });
      setDonors((prev) => [res.donor, ...prev]);
      setDonorId(res.donor.id);
      setIsAnonymous(false);
      setQuickDonorOpen(false);
      setQuickDonorName('');
      setQuickDonorPhone('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create donor.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setBudgetWarning(null);
    try {
      const res = await apiRequest<{
        transaction: FinancialTransactionRecord;
        budgetWarning?: string | null;
      }>('/transactions', {
        method: 'POST',
        idempotencyKey: createIdempotencyKey(),
        body: {
          projectId,
          type: txType,
          accountId,
          categoryId: txType === 'CASH_DONATION' ? null : categoryId || null,
          amount,
          transactionDate,
          description,
          payerOrPayee,
          paymentReference,
          notes,
          donorId: txType === 'CASH_DONATION' && !isAnonymous ? donorId || null : null,
          isAnonymous: txType === 'CASH_DONATION' ? isAnonymous || !donorId : false,
          purpose: txType === 'CASH_DONATION' ? purpose : undefined,
        },
      });

      if (receipt) {
        await apiRequest('/attachments', {
          method: 'POST',
          body: {
            projectId,
            entityType: 'TRANSACTION',
            entityId: res.transaction.id,
            originalFilename: receipt.originalFilename,
            contentType: receipt.contentType,
            dataBase64: receipt.dataBase64,
          },
        });
      }

      if (res.budgetWarning) {
        setBudgetWarning(res.budgetWarning);
        // Reset fields so user sees the budget warning clearly and can either continue or return to list
        setAmount('');
        setDescription('');
        setReceipt(null);
        return;
      }

      const backPath =
        txType === 'INCOME' ? '/income' : txType === 'EXPENSE' ? '/expenses' : '/cash-donations';
      navigate(backPath);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to record transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  const titleKey =
    txType === 'INCOME'
      ? 'tx.addIncome'
      : txType === 'EXPENSE'
        ? 'tx.addExpense'
        : 'tx.addCashDonation';
  const backPath =
    txType === 'INCOME' ? '/income' : txType === 'EXPENSE' ? '/expenses' : '/cash-donations';

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title={t(titleKey)}
        subtitle={
          txType === 'CASH_DONATION'
            ? 'Cash donations increase the destination account balance and are counted strictly once in total cash income.'
            : txType === 'EXPENSE'
              ? 'Expenses deduct from the source account immediately and cannot overdraw an account below zero.'
              : 'Ordinary project income increases the destination financial account balance.'
        }
      />

      {error && <AlertNotice type="error" message={error} onDismiss={() => setError(null)} />}
      {budgetWarning && (
        <AlertNotice
          type="warning"
          message={`${budgetWarning} Expense was posted because the account had sufficient cash funds.`}
          onDismiss={() => navigate('/expenses')}
        />
      )}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tx-project" className="block text-sm font-medium text-slate-700 mb-1">
              Active Project *
            </label>
            <select
              id="tx-project"
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">
                {activeProjects.length === 0 ? 'No active projects available' : 'Select active project...'}
              </option>
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
            {activeProjects.length === 0 && (
              <p className="mt-1.5 text-xs text-amber-800">
                {user?.role === 'SUPER_ADMIN' ? (
                  <>
                    Create an active project first in{' '}
                    <Link to="/projects/new" className="font-semibold underline text-teal-800">
                      New Project
                    </Link>
                    .
                  </>
                ) : (
                  'You are not assigned to any active project yet. Ask a Super Admin to assign you.'
                )}
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="tx-account" className="block text-sm font-medium text-slate-700">
                {txType === 'EXPENSE' ? 'Source Account *' : 'Destination Account *'}
              </label>
              {user?.role === 'SUPER_ADMIN' && projectId && (
                <button
                  type="button"
                  onClick={() => setQuickAccOpen((v) => !v)}
                  className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
                >
                  + Add Account
                </button>
              )}
            </div>
            <select
              id="tx-account"
              required
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">
                {!projectId
                  ? 'Select a project first...'
                  : loadingAccounts
                    ? 'Loading accounts...'
                    : accounts.length === 0
                      ? 'No active accounts in this project'
                      : 'Select account...'}
              </option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.balance ? ` (${formatLkr(a.balance.availableBalanceCents)})` : ''}
                </option>
              ))}
            </select>
            {projectId && !loadingAccounts && accounts.length === 0 && (
              <p className="mt-1.5 text-xs text-amber-800">
                {user?.role === 'SUPER_ADMIN' ? (
                  <>
                    This project has no active Cash or Bank account yet. Click{' '}
                    <button
                      type="button"
                      onClick={() => setQuickAccOpen(true)}
                      className="font-semibold underline text-teal-800"
                    >
                      + Add Account
                    </button>{' '}
                    or open{' '}
                    <Link to={`/accounts?projectId=${projectId}`} className="font-semibold underline">
                      Financial Accounts
                    </Link>
                    .
                  </>
                ) : (
                  'This project has no active financial account yet. Ask a Super Admin to create a Cash or Bank account first.'
                )}
              </p>
            )}
          </div>
        </div>

        {quickAccOpen && user?.role === 'SUPER_ADMIN' && projectId && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                Quick Add Financial Account to Selected Project
              </h3>
              <button
                type="button"
                onClick={() => setQuickAccOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-700"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="qa-name" className="block text-xs font-medium text-slate-600 mb-1">
                  Account Name *
                </label>
                <input
                  id="qa-name"
                  type="text"
                  value={quickAccName}
                  onChange={(e) => setQuickAccName(e.target.value)}
                  placeholder="e.g. Main Cash Account"
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded bg-white"
                />
              </div>
              <div>
                <label htmlFor="qa-type" className="block text-xs font-medium text-slate-600 mb-1">
                  Account Type
                </label>
                <select
                  id="qa-type"
                  value={quickAccType}
                  onChange={(e) => setQuickAccType(e.target.value as 'CASH' | 'BANK')}
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded bg-white"
                >
                  <option value="CASH">Cash Account</option>
                  <option value="BANK">Bank Account</option>
                </select>
              </div>
              <div>
                <label htmlFor="qa-open" className="block text-xs font-medium text-slate-600 mb-1">
                  Opening Balance (LKR)
                </label>
                <input
                  id="qa-open"
                  type="text"
                  inputMode="decimal"
                  value={quickAccOpening}
                  onChange={(e) => setQuickAccOpening(e.target.value)}
                  placeholder="e.g. 50000.00"
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded bg-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">
                {txType === 'EXPENSE'
                  ? 'Tip: Enter an opening balance (or record income first) so the account has funds for expenses.'
                  : 'Opening balances are posted separately and never counted as income.'}
              </p>
              <button
                type="button"
                disabled={quickAccSaving || !quickAccName.trim()}
                onClick={() => void handleQuickAddAccount()}
                className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded whitespace-nowrap disabled:opacity-50"
              >
                {quickAccSaving ? 'Saving...' : 'Create & Select'}
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tx-date" className="block text-sm font-medium text-slate-700 mb-1">
              {t('common.date')} (Sri Lanka Local Date) *
            </label>
            <input
              id="tx-date"
              type="date"
              required
              max={getSriLankaTodayClient()}
              value={transactionDate}
              onChange={(e) => setTransactionDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label htmlFor="tx-amount" className="block text-sm font-medium text-slate-700 mb-1">
              {t('common.amount')} *
            </label>
            <input
              id="tx-amount"
              type="text"
              inputMode="decimal"
              required
              placeholder="e.g. 15000.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
        </div>

        {txType !== 'CASH_DONATION' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="tx-category" className="block text-sm font-medium text-slate-700">
                  {t('common.category')} *
                </label>
                {(user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN') && (
                  <button
                    type="button"
                    onClick={() => setQuickCatOpen((v) => !v)}
                    className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
                  >
                    + Add Category
                  </button>
                )}
              </div>
              <select
                id="tx-category"
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select category...</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {quickCatOpen && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    placeholder="New category name..."
                    value={quickCatName}
                    onChange={(e) => setQuickCatName(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  />
                  <button
                    type="button"
                    disabled={quickCatSaving || quickCatName.trim().length < 2}
                    onClick={() => void handleQuickAddCategory()}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded whitespace-nowrap disabled:opacity-50"
                  >
                    {quickCatSaving ? 'Adding...' : 'Save'}
                  </button>
                </div>
              )}
            </div>
            <div>
              <label htmlFor="tx-payer" className="block text-sm font-medium text-slate-700 mb-1">
                {txType === 'EXPENSE' ? 'Payee / Vendor Name *' : 'Source / Payer (Optional)'}
              </label>
              <input
                id="tx-payer"
                type="text"
                required={txType === 'EXPENSE'}
                value={payerOrPayee}
                onChange={(e) => setPayerOrPayee(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3 p-4 bg-slate-50 border border-slate-200 rounded-md">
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
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="tx-donor" className="text-sm font-medium text-slate-700">
                    Select Donor
                  </label>
                  <button
                    type="button"
                    onClick={() => setQuickDonorOpen((v) => !v)}
                    className="text-xs font-medium text-teal-700 hover:underline"
                  >
                    + Quick Add Donor
                  </button>
                </div>
                <select
                  id="tx-donor"
                  value={donorId}
                  onChange={(e) => setDonorId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select donor (or check Anonymous)...</option>
                  {donors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.type})
                    </option>
                  ))}
                </select>

                {quickDonorOpen && (
                  <div className="p-3 bg-white border border-slate-200 rounded-md space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="Donor full name *"
                        value={quickDonorName}
                        onChange={(e) => setQuickDonorName(e.target.value)}
                        className="px-2.5 py-1.5 text-sm border border-slate-300 rounded"
                      />
                      <select
                        value={quickDonorType}
                        onChange={(e) => setQuickDonorType(e.target.value as 'INDIVIDUAL' | 'ORGANIZATION')}
                        className="px-2.5 py-1.5 text-sm border border-slate-300 rounded bg-white"
                      >
                        <option value="INDIVIDUAL">{t('common.individual')}</option>
                        <option value="ORGANIZATION">{t('common.organization')}</option>
                      </select>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Phone (optional)"
                        value={quickDonorPhone}
                        onChange={(e) => setQuickDonorPhone(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 text-sm border border-slate-300 rounded"
                      />
                      <button
                        type="button"
                        onClick={() => void handleQuickAddDonor()}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-teal-700 rounded hover:bg-teal-800"
                      >
                        Save Donor
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="tx-purpose" className="block text-sm font-medium text-slate-700 mb-1">
                Donation Purpose (Optional)
              </label>
              <input
                id="tx-purpose"
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. Student stationery kits"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              />
            </div>
          </div>
        )}

        <div>
          <label htmlFor="tx-desc" className="block text-sm font-medium text-slate-700 mb-1">
            {t('common.description')} *
          </label>
          <input
            id="tx-desc"
            type="text"
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Clear description of this transaction"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tx-ref" className="block text-sm font-medium text-slate-700 mb-1">
              Payment / Bank Reference (Optional)
            </label>
            <input
              id="tx-ref"
              type="text"
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder="Receipt #, Cheque #, or Slip #"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label htmlFor="tx-notes" className="block text-sm font-medium text-slate-700 mb-1">
              {t('common.notes')}
            </label>
            <input
              id="tx-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <ReceiptUploadField value={receipt} onChange={setReceipt} />

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
          <Link
            to={backPath}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            {t('common.cancel')}
          </Link>
          <button
            type="submit"
            disabled={submitting || !projectId || !accountId}
            className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-md disabled:opacity-50"
          >
            {submitting ? 'Posting...' : t(titleKey)}
          </button>
        </div>
      </form>
    </div>
  );
}
