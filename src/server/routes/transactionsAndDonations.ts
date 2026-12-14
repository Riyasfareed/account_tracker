import { Router } from 'express';
import { z } from 'zod';
import { store } from '../db/store.js';
import {
  calculateItemTotalCents,
  computeAccountBalance,
  computeProjectBudget,
  formatLkr,
  parseLkrToCents,
  validateAccountChronologicalBalance,
  validateTransactionDate,
} from '../services/accounting.js';
import {
  canAccessProject,
  canEditOrVoidTransaction,
  canInitiateTransfer,
  canManageDonor,
  canViewDonor,
  canViewItemDonation,
  canViewTransaction,
} from '../services/rbac.js';
import {
  generateId,
  generateReferenceNumber,
  validateAttachmentUpload,
} from '../services/security.js';
import { writeAuditLog } from '../services/bootstrap.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import type {
  FinancialTransactionRecord,
  ItemDonationRecord,
  LedgerEntryRecord,
  TransferRecord,
} from '../../shared/types.js';

export const transactionsAndDonationsRouter = Router();

// Helper for Idempotency-Key deduplication on money-moving operations
async function checkIdempotency(userId: string, endpoint: string, key?: string) {
  if (!key) return null;
  const trimmed = key.trim().slice(0, 128);
  if (!trimmed) return null;
  return store.findOne(
    'idempotency_keys',
    (r) => r.userId === userId && r.endpoint === endpoint && r.key === trimmed,
  );
}

async function saveIdempotency(
  userId: string,
  endpoint: string,
  key: string | undefined,
  statusCode: number,
  responseBody: unknown,
) {
  if (!key?.trim()) return;
  await store.insertOne('idempotency_keys', {
    id: generateId('idem'),
    userId,
    endpoint,
    key: key.trim().slice(0, 128),
    statusCode,
    responseBody,
    createdAt: new Date().toISOString(),
  });
}

// ================= FINANCIAL TRANSACTIONS (INCOME, EXPENSE, CASH DONATION) =================

transactionsAndDonationsRouter.get('/transactions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const type = req.query.type ? String(req.query.type) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const accountId = req.query.accountId ? String(req.query.accountId) : null;
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : null;
    const dateFrom = req.query.dateFrom ? String(req.query.dateFrom) : null;
    const dateTo = req.query.dateTo ? String(req.query.dateTo) : null;
    const search = String(req.query.search || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25)));

    if (projectId && !canAccessProject(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }

    const [allTx, projects, accounts, categories, donors, users, attachments] = await Promise.all([
      projectId
        ? store.findWhere('financial_transactions', { projectId }, (t) => t.projectId === projectId)
        : store.findAll('financial_transactions'),
      store.findAll('projects'),
      store.findAll('financial_accounts'),
      store.findAll('transaction_categories'),
      store.findAll('donors'),
      store.findAll('users'),
      store.findWhere(
        'attachments',
        { entityType: 'TRANSACTION' },
        (a) => a.entityType === 'TRANSACTION',
        { dataBase64: 0 },
      ),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const accountMap = new Map(accounts.map((a) => [a.id, a]));
    const categoryMap = new Map(categories.map((c) => [c.id, c]));
    const donorMap = new Map(donors.map((d) => [d.id, d]));
    const userMap = new Map(users.map((u) => [u.id, u]));

    const attachmentCountByEntity = new Map<string, number>();
    for (const att of attachments) {
      if (att.entityType === 'TRANSACTION') {
        attachmentCountByEntity.set(
          att.entityId,
          (attachmentCountByEntity.get(att.entityId) ?? 0) + 1,
        );
      }
    }

    const filtered = allTx
      .filter((tx) => {
        if (!canViewTransaction(authUser, tx)) return false;
        if (projectId && tx.projectId !== projectId) return false;
        if (type && tx.type !== type) return false;
        if (status && tx.status !== status) return false;
        if (accountId && tx.accountId !== accountId) return false;
        if (categoryId && tx.categoryId !== categoryId) return false;
        if (dateFrom && tx.transactionDate < dateFrom) return false;
        if (dateTo && tx.transactionDate > dateTo) return false;
        if (search) {
          const donorName = tx.donorId ? donorMap.get(tx.donorId)?.name || '' : '';
          const catName = tx.categoryId ? categoryMap.get(tx.categoryId)?.name || '' : '';
          const hay =
            `${tx.referenceNumber} ${tx.description} ${tx.payerOrPayee || ''} ${tx.paymentReference || ''} ${donorName} ${catName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.transactionDate !== b.transactionDate) {
          return b.transactionDate.localeCompare(a.transactionDate);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });

    const total = filtered.length;
    let postedIncomeCents = 0;
    let postedExpenseCents = 0;
    for (const tx of filtered) {
      if (tx.status !== 'POSTED') continue;
      if (tx.type === 'EXPENSE') {
        postedExpenseCents += tx.amountCents;
      } else {
        postedIncomeCents += tx.amountCents;
      }
    }

    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize).map((tx) => ({
      ...tx,
      projectName: projectMap.get(tx.projectId)?.name ?? 'Unknown Project',
      projectCode: projectMap.get(tx.projectId)?.code ?? '',
      projectStatus: projectMap.get(tx.projectId)?.status ?? 'ACTIVE',
      accountName: accountMap.get(tx.accountId)?.name ?? 'Unknown Account',
      categoryName:
        tx.type === 'CASH_DONATION'
          ? 'Cash Donation'
          : (tx.categoryId && categoryMap.get(tx.categoryId)?.name) || 'Uncategorized',
      donorName: tx.isAnonymous
        ? 'Anonymous'
        : tx.donorId
          ? donorMap.get(tx.donorId)?.name ?? null
          : null,
      createdByName: userMap.get(tx.createdBy)?.name ?? 'Unknown',
      attachmentCount: attachmentCountByEntity.get(tx.id) ?? 0,
    }));

    return res.json({
      transactions: paged,
      summary: {
        postedIncomeCents,
        postedExpenseCents,
      },
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    });
  } catch (err) {
    console.error('List transactions error:', err);
    return res.status(500).json({ error: 'Failed to load transactions.' });
  }
});

const createTransactionSchema = z.object({
  projectId: z.string().min(1),
  type: z.enum(['INCOME', 'EXPENSE', 'CASH_DONATION']),
  accountId: z.string().min(1),
  categoryId: z.string().nullable().optional(),
  amount: z.union([z.string(), z.number()]),
  transactionDate: z.string().trim(),
  description: z.string().trim().min(2).max(500),
  payerOrPayee: z.string().trim().max(160).optional(),
  paymentReference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  donorId: z.string().nullable().optional(),
  isAnonymous: z.boolean().optional(),
  purpose: z.string().trim().max(240).optional(),
});

transactionsAndDonationsRouter.post('/transactions', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const idempotencyKey = req.header('Idempotency-Key') || undefined;
    const cached = await checkIdempotency(authUser.id, 'POST:/api/transactions', idempotencyKey);
    if (cached) {
      return res.status(cached.statusCode).json(cached.responseBody);
    }

    const parsed = createTransactionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transaction data.' });
    }

    const data = parsed.data;
    if (!canAccessProject(authUser, data.projectId)) {
      return res.status(403).json({ error: 'You are not assigned to this project.' });
    }

    const dateCheck = validateTransactionDate(data.transactionDate);
    if (!dateCheck.valid) {
      return res.status(400).json({ error: dateCheck.error });
    }

    let amountCents: number;
    try {
      amountCents = parseLkrToCents(data.amount);
    } catch (e: unknown) {
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid amount.' });
    }

    if (data.type === 'EXPENSE' && !data.payerOrPayee?.trim()) {
      return res.status(400).json({ error: 'Payee or vendor name is required for expenses.' });
    }

    const outcome = await store.withLock(`acc:${data.accountId}`, async () => {
      const [project, account] = await Promise.all([
        store.findById('projects', data.projectId),
        store.findById('financial_accounts', data.accountId),
      ]);
      if (!project) return { status: 404, body: { error: 'Project not found.' } };
      if (project.status !== 'ACTIVE') {
        return {
          status: 400,
          body: { error: `Cannot record transactions on a ${project.status.toLowerCase()} project.` },
        };
      }
      if (!account || account.projectId !== project.id) {
        return { status: 400, body: { error: 'Selected account does not belong to this project.' } };
      }
      if (account.status !== 'ACTIVE') {
        return { status: 400, body: { error: 'Selected financial account is inactive.' } };
      }
      if (data.transactionDate < account.openingDate) {
        return {
          status: 400,
          body: {
            error: `Transaction date (${data.transactionDate}) cannot be earlier than ${account.name} opening date (${account.openingDate}).`,
          },
        };
      }

      // Validate category for ordinary INCOME / EXPENSE
      if (data.type !== 'CASH_DONATION' && data.categoryId) {
        const cat = await store.findById('transaction_categories', data.categoryId);
        if (
          !cat ||
          !cat.active ||
          cat.type !== data.type ||
          (cat.projectId !== null && cat.projectId !== project.id)
        ) {
          return { status: 400, body: { error: 'Selected category is invalid for this transaction type or project.' } };
        }
      }

      // Validate donor if Cash Donation & not anonymous
      if (data.type === 'CASH_DONATION' && !data.isAnonymous && data.donorId) {
        const donor = await store.findById('donors', data.donorId);
        if (!donor || donor.projectId !== project.id || !canViewDonor(authUser, donor)) {
          return { status: 400, body: { error: 'Selected donor is invalid for this project.' } };
        }
      }

      const now = new Date().toISOString();
      const prefix =
        data.type === 'INCOME' ? 'INC' : data.type === 'EXPENSE' ? 'EXP' : 'CDN';
      const referenceNumber = generateReferenceNumber(prefix);

      const tx: FinancialTransactionRecord = {
        id: generateId('tx'),
        projectId: project.id,
        type: data.type,
        categoryId: data.type === 'CASH_DONATION' ? null : data.categoryId ?? null,
        amountCents,
        transactionDate: data.transactionDate,
        description: data.description,
        status: 'POSTED',
        accountId: account.id,
        referenceNumber,
        payerOrPayee: data.payerOrPayee || '',
        paymentReference: data.paymentReference || '',
        notes: data.notes || '',
        donorId: data.type === 'CASH_DONATION' && !data.isAnonymous ? data.donorId ?? null : null,
        isAnonymous: data.type === 'CASH_DONATION' ? Boolean(data.isAnonymous || !data.donorId) : false,
        purpose: data.type === 'CASH_DONATION' ? data.purpose || '' : undefined,
        revisionCount: 0,
        createdBy: authUser.id,
        createdAt: now,
        updatedAt: now,
      };

      const signedAmountCents = data.type === 'EXPENSE' ? -amountCents : amountCents;
      const ledgerEntry: LedgerEntryRecord = {
        id: generateId('led'),
        transactionId: tx.id,
        projectId: project.id,
        accountId: account.id,
        movementType: data.type,
        signedAmountCents,
        effectiveDate: tx.transactionDate,
        description: `${tx.referenceNumber}: ${tx.description}`,
        createdBy: authUser.id,
        createdAt: now,
      };

      // Enforce chronological non-negative account balance for EXPENSE
      if (data.type === 'EXPENSE') {
        const accountLedger = await store.findWhere(
          'ledger_entries',
          { accountId: account.id },
          (l) => l.accountId === account.id,
        );
        const bal = computeAccountBalance(account, accountLedger);
        if (bal.availableBalanceCents < amountCents) {
          return {
            status: 400,
            body: {
              error: `Insufficient funds in ${account.name}. Available balance is ${formatLkr(bal.availableBalanceCents)}.`,
            },
          };
        }
        const chrono = validateAccountChronologicalBalance(account, [...accountLedger, ledgerEntry]);
        if (!chrono.valid) {
          return { status: 400, body: { error: chrono.error! } };
        }
      }

      // Touch account document inside transaction to trigger MongoDB snapshot write-conflict detection on concurrent debits
      await store.updateById('financial_accounts', account.id, { updatedAt: now });
      await store.insertOne('financial_transactions', tx);
      await store.insertOne('ledger_entries', ledgerEntry);

      if (data.type === 'CASH_DONATION') {
        await store.insertOne('cash_donations', {
          id: generateId('cd'),
          projectId: project.id,
          transactionId: tx.id,
          donorId: tx.donorId ?? null,
          isAnonymous: Boolean(tx.isAnonymous),
          amountCents: tx.amountCents,
          donationDate: tx.transactionDate,
          purpose: tx.purpose || '',
          notes: tx.notes || '',
          createdBy: authUser.id,
          createdAt: now,
        });
      }

      await writeAuditLog({
        projectId: project.id,
        actorUserId: authUser.id,
        actorName: authUser.name,
        entityType: 'TRANSACTION',
        entityId: tx.id,
        action: `CREATE_${tx.type}`,
        newValues: {
          referenceNumber: tx.referenceNumber,
          type: tx.type,
          amountCents: tx.amountCents,
          accountId: tx.accountId,
          transactionDate: tx.transactionDate,
        },
      });

      // Check budget overrun warning for EXPENSE (visible warning without blocking when cash is available)
      let budgetWarning: string | null = null;
      if (data.type === 'EXPENSE' && project.plannedBudgetCents > 0) {
        const projTx = await store.findAll('financial_transactions', (t) => t.projectId === project.id);
        const budget = computeProjectBudget(project.plannedBudgetCents, projTx);
        if (budget.isOverrun) {
          budgetWarning = `Budget warning: Project expenses now exceed the planned budget by ${formatLkr(budget.overrunCents)}.`;
        }
      }

      const body = { transaction: tx, budgetWarning };
      await saveIdempotency(authUser.id, 'POST:/api/transactions', idempotencyKey, 201, body);
      return { status: 201, body };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('Create transaction error:', err);
    return res.status(500).json({ error: 'Failed to post transaction.' });
  }
});

transactionsAndDonationsRouter.get('/transactions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const tx = await store.findById('financial_transactions', req.params.id);
    if (!tx) return res.status(404).json({ error: 'Transaction not found.' });
    if (!canViewTransaction(authUser, tx)) {
      return res.status(403).json({ error: 'You do not have permission to view this transaction.' });
    }

    const [revisions, attachments, ledger] = await Promise.all([
      store.findAll('transaction_revisions', (r) => r.transactionId === tx.id),
      store.findAll('attachments', (a) => a.entityType === 'TRANSACTION' && a.entityId === tx.id),
      store.findAll('ledger_entries', (l) => l.transactionId === tx.id),
    ]);

    return res.json({
      transaction: tx,
      revisions: revisions.sort((a, b) => b.revisionNumber - a.revisionNumber),
      attachments: attachments.map(({ dataBase64: _removed, ...meta }) => meta),
      ledgerEntries: authUser.role === 'USER' ? [] : ledger,
    });
  } catch (err) {
    console.error('Get transaction error:', err);
    return res.status(500).json({ error: 'Failed to load transaction details.' });
  }
});

const editTransactionSchema = z.object({
  accountId: z.string().min(1).optional(),
  categoryId: z.string().nullable().optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  transactionDate: z.string().trim().optional(),
  description: z.string().trim().min(2).max(500).optional(),
  payerOrPayee: z.string().trim().max(160).optional(),
  paymentReference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  donorId: z.string().nullable().optional(),
  isAnonymous: z.boolean().optional(),
  purpose: z.string().trim().max(240).optional(),
  editReason: z.string().trim().min(3).max(400),
});

transactionsAndDonationsRouter.patch('/transactions/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = editTransactionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid edit fields.' });
    }

    const existing = await store.findById('financial_transactions', req.params.id);
    if (!existing) return res.status(404).json({ error: 'Transaction not found.' });

    const project = await store.findById('projects', existing.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });

    const perm = canEditOrVoidTransaction(authUser, existing, project);
    if (!perm.allowed) {
      return res.status(403).json({ error: perm.reason });
    }

    const data = parsed.data;
    const nextDate = data.transactionDate ?? existing.transactionDate;
    const dateCheck = validateTransactionDate(nextDate);
    if (!dateCheck.valid) return res.status(400).json({ error: dateCheck.error });

    let nextAmountCents = existing.amountCents;
    if (data.amount !== undefined) {
      try {
        nextAmountCents = parseLkrToCents(data.amount);
      } catch (e: unknown) {
        return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid amount.' });
      }
    }

    if (existing.type === 'EXPENSE' && data.payerOrPayee !== undefined && !data.payerOrPayee.trim()) {
      return res.status(400).json({ error: 'Payee or vendor name is required for expenses.' });
    }

    const nextAccountId = data.accountId ?? existing.accountId;

    const outcome = await store.withLock(`prj:${existing.projectId}`, async () => {
      const nextAccount = await store.findById('financial_accounts', nextAccountId);
      if (!nextAccount || nextAccount.projectId !== existing.projectId || nextAccount.status !== 'ACTIVE') {
        return { status: 400, body: { error: 'Target account is invalid or inactive.' } };
      }
      if (nextDate < nextAccount.openingDate) {
        return {
          status: 400,
          body: {
            error: `Transaction date (${nextDate}) cannot be earlier than ${nextAccount.name} opening date (${nextAccount.openingDate}).`,
          },
        };
      }

      if (existing.type !== 'CASH_DONATION' && data.categoryId) {
        const cat = await store.findById('transaction_categories', data.categoryId);
        if (
          !cat ||
          !cat.active ||
          cat.type !== existing.type ||
          (cat.projectId !== null && cat.projectId !== existing.projectId)
        ) {
          return { status: 400, body: { error: 'Selected category is invalid for this transaction.' } };
        }
      }

      const nextIsAnonymous =
        existing.type === 'CASH_DONATION'
          ? (data.isAnonymous ?? existing.isAnonymous ?? false)
          : false;
      const nextDonorId =
        existing.type === 'CASH_DONATION' && !nextIsAnonymous
          ? (data.donorId !== undefined ? data.donorId : existing.donorId)
          : null;

      if (existing.type === 'CASH_DONATION' && !nextIsAnonymous && nextDonorId) {
        const donor = await store.findById('donors', nextDonorId);
        if (!donor || donor.projectId !== existing.projectId || !canViewDonor(authUser, donor)) {
          return { status: 400, body: { error: 'Selected donor is invalid for this project.' } };
        }
      }

      const oldAccount = await store.findById('financial_accounts', existing.accountId);
      if (!oldAccount) return { status: 400, body: { error: 'Original account not found.' } };

      const projectLedger = await store.findWhere(
        'ledger_entries',
        { projectId: existing.projectId },
        (l) => l.projectId === existing.projectId,
      );
      // Find currently active (unreversed) ledger entry for this transaction
      const reversedIds = new Set(
        projectLedger.filter((e) => e.reversalOfEntryId).map((e) => e.reversalOfEntryId!),
      );
      const activeLedger = projectLedger.find(
        (e) =>
          e.transactionId === existing.id &&
          e.movementType !== 'REVERSAL' &&
          !reversedIds.has(e.id),
      );

      const amountOrAccountOrDateChanged =
        nextAmountCents !== existing.amountCents ||
        nextAccountId !== existing.accountId ||
        nextDate !== existing.transactionDate;

      const now = new Date().toISOString();

      if (amountOrAccountOrDateChanged && activeLedger) {
        const newSigned = existing.type === 'EXPENSE' ? -nextAmountCents : nextAmountCents;

        // Append immutable reversal + replacement entries and verify chronological balances
        const reversalEntry: LedgerEntryRecord = {
          id: generateId('led'),
          transactionId: existing.id,
          projectId: existing.projectId,
          accountId: activeLedger.accountId,
          movementType: 'REVERSAL',
          signedAmountCents: -activeLedger.signedAmountCents,
          effectiveDate: activeLedger.effectiveDate,
          description: `Revision reversal for ${existing.referenceNumber}: ${data.editReason}`,
          createdBy: authUser.id,
          createdAt: now,
          reversalOfEntryId: activeLedger.id,
        };
        const replacementEntry: LedgerEntryRecord = {
          id: generateId('led'),
          transactionId: existing.id,
          projectId: existing.projectId,
          accountId: nextAccountId,
          movementType: existing.type,
          signedAmountCents: newSigned,
          effectiveDate: nextDate,
          description: `${existing.referenceNumber} (Rev ${existing.revisionCount + 1}): ${data.description ?? existing.description}`,
          createdBy: authUser.id,
          createdAt: now,
        };

        const simulatedLedger = [...projectLedger, reversalEntry, replacementEntry];
        const oldCheck = validateAccountChronologicalBalance(oldAccount, simulatedLedger);
        if (!oldCheck.valid) {
          return {
            status: 400,
            body: { error: `Edit rejected: ${oldCheck.error}` },
          };
        }
        if (nextAccountId !== existing.accountId) {
          const nextCheck = validateAccountChronologicalBalance(nextAccount, simulatedLedger);
          if (!nextCheck.valid) {
            return {
              status: 400,
              body: { error: `Edit rejected: ${nextCheck.error}` },
            };
          }
          await store.updateById('financial_accounts', nextAccount.id, { updatedAt: now });
        }
        await store.updateById('financial_accounts', oldAccount.id, { updatedAt: now });
        await store.insertMany('ledger_entries', [reversalEntry, replacementEntry]);
      }

      const nextRev = existing.revisionCount + 1;
      const patch: Partial<FinancialTransactionRecord> = {
        accountId: nextAccountId,
        categoryId: data.categoryId !== undefined ? data.categoryId : existing.categoryId,
        amountCents: nextAmountCents,
        transactionDate: nextDate,
        description: data.description ?? existing.description,
        payerOrPayee: data.payerOrPayee ?? existing.payerOrPayee,
        paymentReference: data.paymentReference ?? existing.paymentReference,
        notes: data.notes ?? existing.notes,
        donorId:
          existing.type === 'CASH_DONATION'
            ? data.isAnonymous
              ? null
              : data.donorId !== undefined
                ? data.donorId
                : existing.donorId
            : null,
        isAnonymous:
          existing.type === 'CASH_DONATION'
            ? data.isAnonymous ?? existing.isAnonymous
            : false,
        purpose: existing.type === 'CASH_DONATION' ? data.purpose ?? existing.purpose : undefined,
        revisionCount: nextRev,
        updatedAt: now,
      };

      const updated = (await store.updateById('financial_transactions', existing.id, patch)) ?? existing;

      if (existing.type === 'CASH_DONATION') {
        const cd = await store.findOne('cash_donations', (c) => c.transactionId === existing.id);
        if (cd) {
          await store.updateById('cash_donations', cd.id, {
            donorId: updated.donorId ?? null,
            isAnonymous: Boolean(updated.isAnonymous),
            amountCents: updated.amountCents,
            donationDate: updated.transactionDate,
            purpose: updated.purpose || '',
            notes: updated.notes || '',
          });
        }
      }

      await store.insertOne('transaction_revisions', {
        id: generateId('rev'),
        transactionId: existing.id,
        projectId: existing.projectId,
        revisionNumber: nextRev,
        previousValues: {
          amountCents: existing.amountCents,
          accountId: existing.accountId,
          transactionDate: existing.transactionDate,
          description: existing.description,
          categoryId: existing.categoryId,
        },
        newValues: {
          amountCents: updated.amountCents,
          accountId: updated.accountId,
          transactionDate: updated.transactionDate,
          description: updated.description,
          categoryId: updated.categoryId,
        },
        reason: data.editReason,
        editedBy: authUser.id,
        createdAt: now,
      });

      await writeAuditLog({
        projectId: existing.projectId,
        actorUserId: authUser.id,
        actorName: authUser.name,
        entityType: 'TRANSACTION',
        entityId: existing.id,
        action: `EDIT_${existing.type}`,
        previousValues: {
          amountCents: existing.amountCents,
          accountId: existing.accountId,
          description: existing.description,
        },
        newValues: {
          amountCents: updated.amountCents,
          accountId: updated.accountId,
          description: updated.description,
        },
        reason: data.editReason,
      });

      return { status: 200, body: { transaction: updated } };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('Edit transaction error:', err);
    return res.status(500).json({ error: 'Failed to edit transaction.' });
  }
});

const voidSchema = z.object({
  reason: z.string().trim().min(3, 'A clear reason (at least 3 characters) is required to void.').max(500),
});

transactionsAndDonationsRouter.post('/transactions/:id/void', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = voidSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Void reason is required.' });
    }

    const existing = await store.findById('financial_transactions', req.params.id);
    if (!existing) return res.status(404).json({ error: 'Transaction not found.' });

    const project = await store.findById('projects', existing.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });

    const perm = canEditOrVoidTransaction(authUser, existing, project);
    if (!perm.allowed) {
      return res.status(403).json({ error: perm.reason });
    }

    const outcome = await store.withLock(`acc:${existing.accountId}`, async () => {
      const account = await store.findById('financial_accounts', existing.accountId);
      if (!account) return { status: 400, body: { error: 'Account not found.' } };

      const accountLedger = await store.findAll('ledger_entries', (l) => l.accountId === account.id);
      const reversedIds = new Set(
        accountLedger.filter((e) => e.reversalOfEntryId).map((e) => e.reversalOfEntryId!),
      );
      const activeLedger = accountLedger.find(
        (e) =>
          e.transactionId === existing.id &&
          e.movementType !== 'REVERSAL' &&
          !reversedIds.has(e.id),
      );

      if (activeLedger) {
        const nowVoid = new Date().toISOString();
        const reversalEntry: LedgerEntryRecord = {
          id: generateId('led'),
          transactionId: existing.id,
          projectId: existing.projectId,
          accountId: activeLedger.accountId,
          movementType: 'REVERSAL',
          signedAmountCents: -activeLedger.signedAmountCents,
          effectiveDate: activeLedger.effectiveDate,
          description: `VOID ${existing.referenceNumber}: ${parsed.data.reason}`,
          createdBy: authUser.id,
          createdAt: nowVoid,
          reversalOfEntryId: activeLedger.id,
        };
        const chrono = validateAccountChronologicalBalance(account, [...accountLedger, reversalEntry]);
        if (!chrono.valid) {
          return {
            status: 400,
            body: {
              error: `Cannot void this ${existing.type.toLowerCase()}: ${chrono.error}`,
            },
          };
        }

        await store.updateById('financial_accounts', account.id, { updatedAt: nowVoid });
        await store.insertOne('ledger_entries', reversalEntry);
      }

      const now = new Date().toISOString();
      const updated = await store.updateById('financial_transactions', existing.id, {
        status: 'VOIDED',
        voidedBy: authUser.id,
        voidedAt: now,
        voidReason: parsed.data.reason,
        updatedAt: now,
      });

      await writeAuditLog({
        projectId: existing.projectId,
        actorUserId: authUser.id,
        actorName: authUser.name,
        entityType: 'TRANSACTION',
        entityId: existing.id,
        action: `VOID_${existing.type}`,
        previousValues: { status: 'POSTED', amountCents: existing.amountCents },
        newValues: { status: 'VOIDED' },
        reason: parsed.data.reason,
      });

      return { status: 200, body: { transaction: updated } };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('Void transaction error:', err);
    return res.status(500).json({ error: 'Failed to void transaction.' });
  }
});

// ================= ITEM DONATIONS (STRICTLY NON-CASH) =================

transactionsAndDonationsRouter.get('/item-donations', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const search = String(req.query.search || '').trim().toLowerCase();

    if (projectId && !canAccessProject(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }

    const [items, projects, donors, users, attachments] = await Promise.all([
      store.findAll('item_donations'),
      store.findAll('projects'),
      store.findAll('donors'),
      store.findAll('users'),
      store.findWhere(
        'attachments',
        { entityType: 'ITEM_DONATION' },
        (a) => a.entityType === 'ITEM_DONATION',
        { dataBase64: 0 },
      ),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const donorMap = new Map(donors.map((d) => [d.id, d]));
    const userMap = new Map(users.map((u) => [u.id, u]));
    const attachmentsByItem = new Map<string, Omit<typeof attachments[number], 'dataBase64'>[]>();
    for (const att of attachments) {
      const { dataBase64: _removed, ...meta } = att;
      const list = attachmentsByItem.get(att.entityId) ?? [];
      list.push(meta);
      attachmentsByItem.set(att.entityId, list);
    }

    const filtered = items
      .filter((item) => {
        if (!canViewItemDonation(authUser, item)) return false;
        if (projectId && item.projectId !== projectId) return false;
        if (status && item.status !== status) return false;
        if (search) {
          const donorName = item.donorId ? donorMap.get(item.donorId)?.name || '' : '';
          const hay = `${item.referenceNumber} ${item.itemName} ${item.description} ${donorName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => b.donationDate.localeCompare(a.donationDate) || b.createdAt.localeCompare(a.createdAt))
      .map((item) => ({
        ...item,
        projectName: projectMap.get(item.projectId)?.name ?? 'Unknown',
        projectCode: projectMap.get(item.projectId)?.code ?? '',
        donorName: item.isAnonymous
          ? 'Anonymous'
          : item.donorId
            ? donorMap.get(item.donorId)?.name ?? 'Unknown'
            : 'Anonymous',
        createdByName: userMap.get(item.createdBy)?.name ?? 'Unknown',
        attachments: attachmentsByItem.get(item.id) ?? [],
      }));

    return res.json({ itemDonations: filtered });
  } catch (err) {
    console.error('List item donations error:', err);
    return res.status(500).json({ error: 'Failed to load item donations.' });
  }
});

const createItemDonationSchema = z.object({
  projectId: z.string().min(1),
  donorId: z.string().nullable().optional(),
  isAnonymous: z.boolean().default(false),
  donationDate: z.string().trim(),
  itemName: z.string().trim().min(2).max(160),
  description: z.string().trim().max(500).default(''),
  quantity: z.coerce.number().positive(),
  unit: z.string().trim().min(1).max(40),
  estimatedUnitValue: z.union([z.string(), z.number()]).default('0'),
  estimatedTotalValue: z.union([z.string(), z.number()]).optional(),
  notes: z.string().trim().max(1000).optional(),
});

transactionsAndDonationsRouter.post('/item-donations', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const idempotencyKey = req.header('Idempotency-Key') || undefined;
    const cached = await checkIdempotency(authUser.id, 'POST:/api/item-donations', idempotencyKey);
    if (cached) return res.status(cached.statusCode).json(cached.responseBody);

    const parsed = createItemDonationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid item donation data.' });
    }
    const data = parsed.data;
    if (!canAccessProject(authUser, data.projectId)) {
      return res.status(403).json({ error: 'You are not assigned to this project.' });
    }
    const project = await store.findById('projects', data.projectId);
    if (!project || project.status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Project must be active to record item donations.' });
    }

    if (!data.isAnonymous && data.donorId) {
      const donor = await store.findById('donors', data.donorId);
      if (!donor || donor.projectId !== project.id || !canViewDonor(authUser, donor)) {
        return res.status(400).json({ error: 'Selected donor is invalid for this project.' });
      }
    }

    const dateCheck = validateTransactionDate(data.donationDate);
    if (!dateCheck.valid) return res.status(400).json({ error: dateCheck.error });

    let unitCents: number;
    let totalCents: number;
    try {
      unitCents = parseLkrToCents(data.estimatedUnitValue, { allowZero: true });
      totalCents =
        data.estimatedTotalValue !== undefined && String(data.estimatedTotalValue).trim() !== ''
          ? parseLkrToCents(data.estimatedTotalValue, { allowZero: true })
          : calculateItemTotalCents(data.quantity, unitCents);
    } catch (e: unknown) {
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid valuation.' });
    }

    const now = new Date().toISOString();
    const record: ItemDonationRecord = {
      id: generateId('idn'),
      projectId: project.id,
      referenceNumber: generateReferenceNumber('IDN'),
      donorId: data.isAnonymous ? null : data.donorId ?? null,
      isAnonymous: Boolean(data.isAnonymous || !data.donorId),
      donationDate: data.donationDate,
      itemName: data.itemName,
      description: data.description,
      quantity: data.quantity,
      unit: data.unit,
      estimatedUnitValueCents: unitCents,
      estimatedTotalValueCents: totalCents,
      notes: data.notes || '',
      status: 'POSTED',
      createdBy: authUser.id,
      createdAt: now,
      updatedAt: now,
    };

    // IMPORTANT: Never writes to ledger_entries — strictly non-cash!
    await store.insertOne('item_donations', record);

    await writeAuditLog({
      projectId: project.id,
      actorUserId: authUser.id,
      actorName: authUser.name,
      entityType: 'ITEM_DONATION',
      entityId: record.id,
      action: 'CREATE_ITEM_DONATION',
      newValues: {
        referenceNumber: record.referenceNumber,
        itemName: record.itemName,
        quantity: record.quantity,
        unit: record.unit,
        estimatedTotalValueCents: record.estimatedTotalValueCents,
      },
    });

    const body = { itemDonation: record };
    await saveIdempotency(authUser.id, 'POST:/api/item-donations', idempotencyKey, 201, body);
    return res.status(201).json(body);
  } catch (err) {
    console.error('Create item donation error:', err);
    return res.status(500).json({ error: 'Failed to record item donation.' });
  }
});

transactionsAndDonationsRouter.post('/item-donations/:id/void', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = voidSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Void reason required.' });
    }
    const existing = await store.findById('item_donations', req.params.id);
    if (!existing) return res.status(404).json({ error: 'Item donation not found.' });
    const project = await store.findById('projects', existing.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });

    const perm = canEditOrVoidTransaction(authUser, existing, project);
    if (!perm.allowed) return res.status(403).json({ error: perm.reason });

    const now = new Date().toISOString();
    const updated = await store.updateById('item_donations', existing.id, {
      status: 'VOIDED',
      voidedBy: authUser.id,
      voidedAt: now,
      voidReason: parsed.data.reason,
      updatedAt: now,
    });

    await writeAuditLog({
      projectId: existing.projectId,
      actorUserId: authUser.id,
      actorName: authUser.name,
      entityType: 'ITEM_DONATION',
      entityId: existing.id,
      action: 'VOID_ITEM_DONATION',
      previousValues: { status: 'POSTED' },
      newValues: { status: 'VOIDED' },
      reason: parsed.data.reason,
    });

    return res.json({ itemDonation: updated });
  } catch (err) {
    console.error('Void item donation error:', err);
    return res.status(500).json({ error: 'Failed to void item donation.' });
  }
});

// ================= DONORS =================

transactionsAndDonationsRouter.get('/donors', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const search = String(req.query.search || '').trim().toLowerCase();

    if (projectId && !canAccessProject(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }

    const [donors, projects, transactions, itemDonations] = await Promise.all([
      store.findAll('donors'),
      store.findAll('projects'),
      store.findAll('financial_transactions'),
      store.findAll('item_donations'),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));

    const visible = donors
      .filter((d) => {
        if (!canViewDonor(authUser, d)) return false;
        if (projectId && d.projectId !== projectId) return false;
        if (search) {
          const hay = `${d.name} ${d.email || ''} ${d.phone || ''} ${d.type}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((donor) => {
        const cashTx = transactions.filter(
          (t) =>
            t.type === 'CASH_DONATION' &&
            t.status === 'POSTED' &&
            t.donorId === donor.id &&
            canViewTransaction(authUser, t),
        );
        const items = itemDonations.filter(
          (i) =>
            i.status === 'POSTED' &&
            i.donorId === donor.id &&
            canViewItemDonation(authUser, i),
        );
        return {
          ...donor,
          projectName: projectMap.get(donor.projectId)?.name ?? 'Unknown',
          totalCashCents: cashTx.reduce((s, t) => s + t.amountCents, 0),
          cashDonationCount: cashTx.length,
          totalItemEstimatedCents: items.reduce((s, i) => s + i.estimatedTotalValueCents, 0),
          itemDonationCount: items.length,
        };
      })
      .sort((a, b) => b.totalCashCents + b.totalItemEstimatedCents - (a.totalCashCents + a.totalItemEstimatedCents));

    return res.json({ donors: visible });
  } catch (err) {
    console.error('List donors error:', err);
    return res.status(500).json({ error: 'Failed to load donors.' });
  }
});

const donorSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(2).max(160),
  type: z.enum(['INDIVIDUAL', 'ORGANIZATION']),
  email: z.string().trim().email().or(z.literal('')).optional(),
  phone: z.string().trim().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(1000).optional(),
});

transactionsAndDonationsRouter.post('/donors', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = donorSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid donor data.' });
    }
    if (!canAccessProject(authUser, parsed.data.projectId)) {
      return res.status(403).json({ error: 'You are not assigned to this project.' });
    }
    const now = new Date().toISOString();
    const donor = await store.insertOne('donors', {
      id: generateId('don'),
      projectId: parsed.data.projectId,
      name: parsed.data.name,
      type: parsed.data.type,
      email: parsed.data.email || '',
      phone: parsed.data.phone || '',
      address: parsed.data.address || '',
      notes: parsed.data.notes || '',
      createdBy: authUser.id,
      createdAt: now,
      updatedAt: now,
    });

    await writeAuditLog({
      projectId: donor.projectId,
      actorUserId: authUser.id,
      actorName: authUser.name,
      entityType: 'DONOR',
      entityId: donor.id,
      action: 'CREATE_DONOR',
      newValues: { name: donor.name, type: donor.type },
    });

    return res.status(201).json({ donor });
  } catch (err) {
    console.error('Create donor error:', err);
    return res.status(500).json({ error: 'Failed to create donor.' });
  }
});

transactionsAndDonationsRouter.get('/donors/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const donor = await store.findById('donors', req.params.id);
    if (!donor) return res.status(404).json({ error: 'Donor not found.' });
    if (!canViewDonor(authUser, donor)) {
      return res.status(403).json({ error: 'Access denied to this donor record.' });
    }

    const [project, transactions, itemDonations] = await Promise.all([
      store.findById('projects', donor.projectId),
      store.findAll(
        'financial_transactions',
        (t) =>
          t.type === 'CASH_DONATION' &&
          t.donorId === donor.id &&
          canViewTransaction(authUser, t),
      ),
      store.findAll(
        'item_donations',
        (i) => i.donorId === donor.id && canViewItemDonation(authUser, i),
      ),
    ]);

    const totalCashCents = transactions
      .filter((t) => t.status === 'POSTED')
      .reduce((s, t) => s + t.amountCents, 0);
    const totalItemEstimatedCents = itemDonations
      .filter((i) => i.status === 'POSTED')
      .reduce((s, i) => s + i.estimatedTotalValueCents, 0);

    return res.json({
      donor,
      projectName: project?.name ?? 'Unknown',
      summary: {
        totalCashCents,
        totalItemEstimatedCents,
        cashCount: transactions.filter((t) => t.status === 'POSTED').length,
        itemCount: itemDonations.filter((i) => i.status === 'POSTED').length,
      },
      cashDonations: transactions.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate)),
      itemDonations: itemDonations.sort((a, b) => b.donationDate.localeCompare(a.donationDate)),
    });
  } catch (err) {
    console.error('Get donor error:', err);
    return res.status(500).json({ error: 'Failed to load donor details.' });
  }
});

transactionsAndDonationsRouter.patch('/donors/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const existing = await store.findById('donors', req.params.id);
    if (!existing) return res.status(404).json({ error: 'Donor not found.' });
    if (!canManageDonor(authUser, existing)) {
      return res.status(403).json({ error: 'You cannot modify this donor.' });
    }
    const patchSchema = donorSchema.omit({ projectId: true }).partial();
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid donor update.' });
    }
    const updated = await store.updateById('donors', existing.id, {
      ...parsed.data,
      updatedAt: new Date().toISOString(),
    });
    return res.json({ donor: updated });
  } catch (err) {
    console.error('Update donor error:', err);
    return res.status(500).json({ error: 'Failed to update donor.' });
  }
});

// ================= ACCOUNT-TO-ACCOUNT TRANSFERS (SAME PROJECT ONLY) =================

transactionsAndDonationsRouter.get('/transfers', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    if (authUser.role === 'USER') {
      return res.status(403).json({ error: 'Regular Users cannot access account transfers.' });
    }
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    if (projectId && !canInitiateTransfer(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }

    const [transfers, projects, accounts, users] = await Promise.all([
      store.findAll('transfers'),
      store.findAll('projects'),
      store.findAll('financial_accounts'),
      store.findAll('users'),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const accountMap = new Map(accounts.map((a) => [a.id, a]));
    const userMap = new Map(users.map((u) => [u.id, u]));

    const visible = transfers
      .filter((t) => {
        if (!canInitiateTransfer(authUser, t.projectId)) return false;
        if (projectId && t.projectId !== projectId) return false;
        return true;
      })
      .sort((a, b) => b.transferDate.localeCompare(a.transferDate) || b.createdAt.localeCompare(a.createdAt))
      .map((t) => ({
        ...t,
        projectName: projectMap.get(t.projectId)?.name ?? 'Unknown',
        sourceAccountName: accountMap.get(t.sourceAccountId)?.name ?? 'Unknown',
        destinationAccountName: accountMap.get(t.destinationAccountId)?.name ?? 'Unknown',
        createdByName: userMap.get(t.createdBy)?.name ?? 'Unknown',
      }));

    return res.json({ transfers: visible });
  } catch (err) {
    console.error('List transfers error:', err);
    return res.status(500).json({ error: 'Failed to load transfers.' });
  }
});

const createTransferSchema = z.object({
  projectId: z.string().min(1),
  sourceAccountId: z.string().min(1),
  destinationAccountId: z.string().min(1),
  amount: z.union([z.string(), z.number()]),
  transferDate: z.string().trim(),
  description: z.string().trim().min(2).max(500),
  supportingReference: z.string().trim().max(120).optional(),
});

transactionsAndDonationsRouter.post('/transfers', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const idempotencyKey = req.header('Idempotency-Key') || undefined;
    const cached = await checkIdempotency(authUser.id, 'POST:/api/transfers', idempotencyKey);
    if (cached) return res.status(cached.statusCode).json(cached.responseBody);

    const parsed = createTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transfer details.' });
    }
    const data = parsed.data;
    if (!canInitiateTransfer(authUser, data.projectId)) {
      return res.status(403).json({ error: 'Only assigned Admins and Super Admins may transfer funds.' });
    }
    if (data.sourceAccountId === data.destinationAccountId) {
      return res.status(400).json({ error: 'Source and destination accounts must be different.' });
    }
    const dateCheck = validateTransactionDate(data.transferDate);
    if (!dateCheck.valid) return res.status(400).json({ error: dateCheck.error });

    let amountCents: number;
    try {
      amountCents = parseLkrToCents(data.amount);
    } catch (e: unknown) {
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid transfer amount.' });
    }

    const outcome = await store.withLock(`prj:${data.projectId}`, async () => {
      const [project, source, dest] = await Promise.all([
        store.findById('projects', data.projectId),
        store.findById('financial_accounts', data.sourceAccountId),
        store.findById('financial_accounts', data.destinationAccountId),
      ]);
      if (!project || project.status !== 'ACTIVE') {
        return { status: 400, body: { error: 'Project must be active to transfer funds.' } };
      }
      if (!source || !dest) {
        return { status: 404, body: { error: 'Source or destination account not found.' } };
      }
      if (source.projectId !== project.id || dest.projectId !== project.id) {
        return {
          status: 400,
          body: { error: 'Cross-project transfers are not permitted. Both accounts must belong to the same project.' },
        };
      }
      if (source.status !== 'ACTIVE' || dest.status !== 'ACTIVE') {
        return { status: 400, body: { error: 'Both accounts must be active.' } };
      }
      if (data.transferDate < source.openingDate || data.transferDate < dest.openingDate) {
        return {
          status: 400,
          body: { error: 'Transfer date cannot be earlier than the source or destination account opening date.' },
        };
      }

      const sourceLedger = await store.findWhere(
        'ledger_entries',
        { accountId: source.id },
        (l) => l.accountId === source.id,
      );
      const sourceBal = computeAccountBalance(source, sourceLedger);
      if (sourceBal.availableBalanceCents < amountCents) {
        return {
          status: 400,
          body: {
            error: `Insufficient funds in ${source.name}. Available balance is ${formatLkr(sourceBal.availableBalanceCents)}.`,
          },
        };
      }

      const now = new Date().toISOString();
      const ref = generateReferenceNumber('TRF');
      const transfer: TransferRecord = {
        id: generateId('trf'),
        projectId: project.id,
        sourceAccountId: source.id,
        destinationAccountId: dest.id,
        amountCents,
        transferDate: data.transferDate,
        referenceNumber: ref,
        supportingReference: data.supportingReference || '',
        description: data.description,
        status: 'POSTED',
        createdBy: authUser.id,
        createdAt: now,
        updatedAt: now,
      };

      const outEntry: LedgerEntryRecord = {
        id: generateId('led'),
        transferId: transfer.id,
        projectId: project.id,
        accountId: source.id,
        movementType: 'TRANSFER_OUT',
        signedAmountCents: -amountCents,
        effectiveDate: transfer.transferDate,
        description: `${ref}: Transfer to ${dest.name}`,
        createdBy: authUser.id,
        createdAt: now,
      };
      const inEntry: LedgerEntryRecord = {
        id: generateId('led'),
        transferId: transfer.id,
        projectId: project.id,
        accountId: dest.id,
        movementType: 'TRANSFER_IN',
        signedAmountCents: amountCents,
        effectiveDate: transfer.transferDate,
        description: `${ref}: Transfer from ${source.name}`,
        createdBy: authUser.id,
        createdAt: now,
      };

      const chrono = validateAccountChronologicalBalance(source, [...sourceLedger, outEntry]);
      if (!chrono.valid) {
        return { status: 400, body: { error: chrono.error! } };
      }

      await store.updateById('financial_accounts', source.id, { updatedAt: now });
      await store.updateById('financial_accounts', dest.id, { updatedAt: now });
      await store.insertOne('transfers', transfer);
      await store.insertMany('ledger_entries', [outEntry, inEntry]);

      await writeAuditLog({
        projectId: project.id,
        actorUserId: authUser.id,
        actorName: authUser.name,
        entityType: 'TRANSFER',
        entityId: transfer.id,
        action: 'CREATE_TRANSFER',
        newValues: {
          referenceNumber: transfer.referenceNumber,
          sourceAccountId: source.id,
          destinationAccountId: dest.id,
          amountCents,
          transferDate: transfer.transferDate,
        },
      });

      const body = { transfer };
      await saveIdempotency(authUser.id, 'POST:/api/transfers', idempotencyKey, 201, body);
      return { status: 201, body };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('Create transfer error:', err);
    return res.status(500).json({ error: 'Failed to execute transfer.' });
  }
});

transactionsAndDonationsRouter.post('/transfers/:id/void', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = voidSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Void reason is required.' });
    }
    const transfer = await store.findById('transfers', req.params.id);
    if (!transfer) return res.status(404).json({ error: 'Transfer not found.' });
    if (!canInitiateTransfer(authUser, transfer.projectId)) {
      return res.status(403).json({ error: 'Not authorized to void transfers in this project.' });
    }
    if (transfer.status === 'VOIDED') {
      return res.status(400).json({ error: 'Transfer is already voided.' });
    }

    const project = await store.findById('projects', transfer.projectId);
    if (!project || project.status !== 'ACTIVE') {
      return res.status(400).json({ error: 'Cannot void a transfer on an inactive project.' });
    }

    const outcome = await store.withLock(`prj:${transfer.projectId}`, async () => {
      const destAcc = await store.findById('financial_accounts', transfer.destinationAccountId);
      if (!destAcc) return { status: 400, body: { error: 'Destination account not found.' } };

      const projLedger = await store.findWhere(
        'ledger_entries',
        { projectId: transfer.projectId },
        (l) => l.projectId === transfer.projectId,
      );
      const legs = projLedger.filter((l) => l.transferId === transfer.id && l.movementType !== 'REVERSAL');
      const now = new Date().toISOString();
      const reversals: LedgerEntryRecord[] = legs.map((leg) => ({
        id: generateId('led'),
        transferId: transfer.id,
        projectId: transfer.projectId,
        accountId: leg.accountId,
        movementType: 'REVERSAL',
        signedAmountCents: -leg.signedAmountCents,
        effectiveDate: leg.effectiveDate,
        description: `VOID ${transfer.referenceNumber}: ${parsed.data.reason}`,
        createdBy: authUser.id,
        createdAt: now,
        reversalOfEntryId: leg.id,
      }));

      const chrono = validateAccountChronologicalBalance(destAcc, [...projLedger, ...reversals]);
      if (!chrono.valid) {
        return {
          status: 400,
          body: {
            error: `Cannot reverse transfer: ${chrono.error}`,
          },
        };
      }

      await store.updateById('financial_accounts', transfer.sourceAccountId, { updatedAt: now });
      await store.updateById('financial_accounts', destAcc.id, { updatedAt: now });
      await store.insertMany('ledger_entries', reversals);
      const updated = await store.updateById('transfers', transfer.id, {
        status: 'VOIDED',
        voidedBy: authUser.id,
        voidedAt: now,
        voidReason: parsed.data.reason,
        updatedAt: now,
      });

      await writeAuditLog({
        projectId: transfer.projectId,
        actorUserId: authUser.id,
        actorName: authUser.name,
        entityType: 'TRANSFER',
        entityId: transfer.id,
        action: 'VOID_TRANSFER',
        previousValues: { status: 'POSTED', amountCents: transfer.amountCents },
        newValues: { status: 'VOIDED' },
        reason: parsed.data.reason,
      });

      return { status: 200, body: { transfer: updated } };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('Void transfer error:', err);
    return res.status(500).json({ error: 'Failed to void transfer.' });
  }
});

// ================= RECEIPT ATTACHMENTS (PRIVATE, MAGIC-BYTE VALIDATED) =================

const uploadAttachmentSchema = z.object({
  projectId: z.string().min(1),
  entityType: z.enum(['TRANSACTION', 'ITEM_DONATION', 'TRANSFER']),
  entityId: z.string().min(1),
  originalFilename: z.string().trim().min(1).max(200),
  contentType: z.string().trim().min(1).max(100),
  dataBase64: z.string().min(1),
});

transactionsAndDonationsRouter.post('/attachments', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const parsed = uploadAttachmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid attachment payload.' });
    }
    const { projectId, entityType, entityId, originalFilename, contentType, dataBase64 } = parsed.data;
    if (!canAccessProject(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }

    // Verify ownership/access to parent record
    if (entityType === 'TRANSACTION') {
      const tx = await store.findById('financial_transactions', entityId);
      if (!tx || tx.projectId !== projectId || !canViewTransaction(authUser, tx)) {
        return res.status(403).json({ error: 'Cannot attach receipt to this transaction.' });
      }
    } else if (entityType === 'ITEM_DONATION') {
      const item = await store.findById('item_donations', entityId);
      if (!item || item.projectId !== projectId || !canViewItemDonation(authUser, item)) {
        return res.status(403).json({ error: 'Cannot attach document to this item donation.' });
      }
    } else {
      const trf = await store.findById('transfers', entityId);
      if (!trf || trf.projectId !== projectId || !canInitiateTransfer(authUser, projectId)) {
        return res.status(403).json({ error: 'Cannot attach document to this transfer.' });
      }
    }

    const settings = await store.findById('app_settings', 'default');
    const maxBytes = (settings?.receiptMaxSizeMb ?? 4) * 1024 * 1024;
    const validated = validateAttachmentUpload({
      originalFilename,
      contentType,
      dataBase64,
      maxBytes,
    });
    if (!validated.valid || !validated.buffer) {
      return res.status(400).json({ error: validated.error });
    }

    const record = await store.insertOne('attachments', {
      id: generateId('att'),
      projectId,
      entityType,
      entityId,
      originalFilename: validated.sanitizedFilename!,
      contentType,
      fileSize: validated.buffer.length,
      dataBase64: validated.buffer.toString('base64'),
      uploadedBy: authUser.id,
      createdAt: new Date().toISOString(),
    });

    const { dataBase64: _stripped, ...meta } = record;
    return res.status(201).json({ attachment: meta });
  } catch (err) {
    console.error('Upload attachment error:', err);
    return res.status(500).json({ error: 'Failed to upload receipt.' });
  }
});

transactionsAndDonationsRouter.get('/attachments/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const att = await store.findById('attachments', req.params.id);
    if (!att) return res.status(404).json({ error: 'Attachment not found.' });
    if (!canAccessProject(authUser, att.projectId)) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (att.entityType === 'TRANSACTION') {
      const tx = await store.findById('financial_transactions', att.entityId);
      if (!tx || !canViewTransaction(authUser, tx)) {
        return res.status(403).json({ error: 'Access denied to this attachment.' });
      }
    } else if (att.entityType === 'ITEM_DONATION') {
      const item = await store.findById('item_donations', att.entityId);
      if (!item || !canViewItemDonation(authUser, item)) {
        return res.status(403).json({ error: 'Access denied to this attachment.' });
      }
    } else if (!canInitiateTransfer(authUser, att.projectId)) {
      return res.status(403).json({ error: 'Access denied to this attachment.' });
    }

    const buffer = Buffer.from(att.dataBase64, 'base64');
    res.setHeader('Content-Type', att.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${att.originalFilename}"`);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(buffer);
  } catch (err) {
    console.error('Download attachment error:', err);
    return res.status(500).json({ error: 'Failed to download attachment.' });
  }
});
