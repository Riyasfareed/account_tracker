import { Router } from 'express';
import { z } from 'zod';
import { store } from '../db/store.js';
import {
  computeAccountBalance,
  computeProjectBudget,
  parseLkrToCents,
  validateAccountChronologicalBalance,
  validateTransactionDate,
} from '../services/accounting.js';
import {
  canAccessProject,
  canViewProjectFinances,
} from '../services/rbac.js';
import { generateId, generateReferenceNumber } from '../services/security.js';
import { writeAuditLog } from '../services/bootstrap.js';
import {
  requireAdminOrAbove,
  requireAuth,
  requireSuperAdmin,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import type { FinancialAccountRecord, ProjectRecord } from '../../shared/types.js';

export const projectsAndAccountsRouter = Router();

// ================= PROJECTS =================

projectsAndAccountsRouter.get('/projects', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const search = String(req.query.search || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const sortBy = String(req.query.sortBy || 'createdAt');
    const sortDir = String(req.query.sortDir || 'desc') === 'asc' ? 1 : -1;

    const [allProjects, memberships, accounts, ledgerEntries, transactions, itemDonations] =
      await Promise.all([
        store.findAll('projects'),
        store.findAll('project_memberships'),
        store.findAll('financial_accounts'),
        store.findAll('ledger_entries'),
        store.findAll('financial_transactions'),
        store.findAll('item_donations'),
      ]);

    const visibleProjects = allProjects.filter((p) => {
      if (!canAccessProject(authUser, p.id)) return false;
      if (status && p.status !== status) return false;
      if (search) {
        const hay = `${p.code} ${p.name} ${p.description} ${p.location || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const enriched = visibleProjects.map((project) => {
      const canSeeFinances = canViewProjectFinances(authUser, project.id);
      const memberCount = memberships.filter((m) => m.projectId === project.id).length;

      if (!canSeeFinances) {
        // Strict RBAC: Regular User never receives project-wide financial balances or totals
        const myTxCount = transactions.filter(
          (t) => t.projectId === project.id && t.createdBy === authUser.id,
        ).length;
        const myItemCount = itemDonations.filter(
          (i) => i.projectId === project.id && i.createdBy === authUser.id,
        ).length;
        return {
          ...project,
          plannedBudgetCents: 0, // Do not expose project budget to regular User
          memberCount,
          myTransactionCount: myTxCount + myItemCount,
          financesHidden: true,
        };
      }

      const projAccounts = accounts.filter((a) => a.projectId === project.id);
      const projLedger = ledgerEntries.filter((l) => l.projectId === project.id);
      const projTx = transactions.filter((t) => t.projectId === project.id);
      const projItems = itemDonations.filter(
        (i) => i.projectId === project.id && i.status === 'POSTED',
      );

      const balances = projAccounts.map((acc) => computeAccountBalance(acc, projLedger));
      const availableBalanceCents = balances.reduce((s, b) => s + b.availableBalanceCents, 0);
      const ordinaryIncomeCents = balances.reduce((s, b) => s + b.ordinaryIncomeCents, 0);
      const cashDonationsCents = balances.reduce((s, b) => s + b.cashDonationsCents, 0);
      const totalExpensesCents = balances.reduce((s, b) => s + b.expensesCents, 0);
      const itemDonationEstimatedCents = projItems.reduce(
        (s, i) => s + i.estimatedTotalValueCents,
        0,
      );
      const budget = computeProjectBudget(project.plannedBudgetCents, projTx);

      return {
        ...project,
        memberCount,
        accountCount: projAccounts.length,
        availableBalanceCents,
        ordinaryIncomeCents,
        cashDonationsCents,
        totalCashIncomeCents: ordinaryIncomeCents + cashDonationsCents,
        totalExpensesCents,
        itemDonationEstimatedCents,
        budget,
        financesHidden: false,
      };
    });

    enriched.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name) * sortDir;
      if (sortBy === 'code') return a.code.localeCompare(b.code) * sortDir;
      if (sortBy === 'startDate') return a.startDate.localeCompare(b.startDate) * sortDir;
      return a.createdAt.localeCompare(b.createdAt) * sortDir;
    });

    return res.json({ projects: enriched });
  } catch (err) {
    console.error('List projects error:', err);
    return res.status(500).json({ error: 'Failed to load projects.' });
  }
});

const createProjectSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).default(''),
  location: z.string().trim().max(200).optional(),
  startDate: z.string().trim(),
  endDate: z.string().trim().optional().nullable(),
  plannedBudget: z.union([z.string(), z.number()]).default('0'),
});

projectsAndAccountsRouter.post('/projects', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project data.' });
    }
    const startCheck = validateTransactionDate(parsed.data.startDate, { allowFuture: true });
    if (!startCheck.valid) {
      return res.status(400).json({ error: `Start date: ${startCheck.error}` });
    }
    if (parsed.data.endDate) {
      const endCheck = validateTransactionDate(parsed.data.endDate, { allowFuture: true });
      if (!endCheck.valid) {
        return res.status(400).json({ error: `End date: ${endCheck.error}` });
      }
      if (parsed.data.endDate < parsed.data.startDate) {
        return res.status(400).json({ error: 'End date cannot be earlier than start date.' });
      }
    }

    let plannedBudgetCents: number;
    try {
      plannedBudgetCents = parseLkrToCents(parsed.data.plannedBudget, { allowZero: true });
    } catch (e: unknown) {
      return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid budget amount.' });
    }

    const codeUpper = parsed.data.code.toUpperCase();
    const existingCode = await store.findOne(
      'projects',
      (p) => p.code.toUpperCase() === codeUpper,
    );
    if (existingCode) {
      return res.status(409).json({ error: `Project code "${codeUpper}" is already in use.` });
    }

    const now = new Date().toISOString();
    const project: ProjectRecord = {
      id: generateId('prj'),
      code: codeUpper,
      name: parsed.data.name,
      description: parsed.data.description,
      location: parsed.data.location || '',
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate || null,
      status: 'ACTIVE',
      plannedBudgetCents,
      createdBy: req.authUser!.id,
      createdAt: now,
      updatedAt: now,
    };

    await store.insertOne('projects', project);

    // Create a default active Cash Account (LKR 0.00 opening balance) so the project immediately has a selectable account
    const defaultCashAccount: FinancialAccountRecord = {
      id: generateId('acc'),
      projectId: project.id,
      name: 'Main Cash Account',
      type: 'CASH',
      openingBalanceCents: 0,
      openingDate: project.startDate,
      status: 'ACTIVE',
      createdBy: req.authUser!.id,
      createdAt: now,
      updatedAt: now,
    };
    await store.insertOne('financial_accounts', defaultCashAccount);

    await writeAuditLog({
      projectId: project.id,
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'PROJECT',
      entityId: project.id,
      action: 'CREATE_PROJECT',
      newValues: {
        code: project.code,
        name: project.name,
        plannedBudgetCents: project.plannedBudgetCents,
        status: project.status,
        defaultAccountId: defaultCashAccount.id,
      },
    });

    return res.status(201).json({ project, defaultAccount: defaultCashAccount });
  } catch (err) {
    console.error('Create project error:', err);
    return res.status(500).json({ error: 'Failed to create project.' });
  }
});

projectsAndAccountsRouter.get('/projects/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const project = await store.findById('projects', req.params.id);
    if (!project) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    if (!canAccessProject(authUser, project.id)) {
      return res.status(403).json({ error: 'You do not have access to this project.' });
    }

    const [memberships, users, accounts, ledgerEntries, transactions, itemDonations] =
      await Promise.all([
        store.findAll('project_memberships', (m) => m.projectId === project.id),
        store.findAll('users'),
        store.findAll('financial_accounts', (a) => a.projectId === project.id),
        store.findAll('ledger_entries', (l) => l.projectId === project.id),
        store.findAll('financial_transactions', (t) => t.projectId === project.id),
        store.findAll('item_donations', (i) => i.projectId === project.id),
      ]);

    const canSeeFinances = canViewProjectFinances(authUser, project.id);

    if (!canSeeFinances) {
      const myTx = transactions.filter((t) => t.createdBy === authUser.id && t.status === 'POSTED');
      const myItems = itemDonations.filter((i) => i.createdBy === authUser.id && i.status === 'POSTED');
      return res.json({
        project: {
          ...project,
          plannedBudgetCents: 0,
        },
        financesHidden: true,
        activeAccountsForPosting: accounts
          .filter((a) => a.status === 'ACTIVE')
          .map((a) => ({ id: a.id, name: a.name, type: a.type, status: a.status })),
        mySummary: {
          transactionCount: myTx.length,
          myIncomeCents: myTx.filter((t) => t.type === 'INCOME').reduce((s, t) => s + t.amountCents, 0),
          myExpenseCents: myTx.filter((t) => t.type === 'EXPENSE').reduce((s, t) => s + t.amountCents, 0),
          myCashDonationCents: myTx
            .filter((t) => t.type === 'CASH_DONATION')
            .reduce((s, t) => s + t.amountCents, 0),
          myItemDonationCount: myItems.length,
          myItemDonationEstimatedCents: myItems.reduce((s, i) => s + i.estimatedTotalValueCents, 0),
        },
      });
    }

    const accountBalances = accounts.map((acc) => computeAccountBalance(acc, ledgerEntries));
    const budget = computeProjectBudget(project.plannedBudgetCents, transactions);
    const totalAvailableBalanceCents = accountBalances.reduce(
      (s, a) => s + a.availableBalanceCents,
      0,
    );
    const totalOrdinaryIncomeCents = accountBalances.reduce((s, a) => s + a.ordinaryIncomeCents, 0);
    const totalCashDonationsCents = accountBalances.reduce((s, a) => s + a.cashDonationsCents, 0);
    const totalExpensesCents = accountBalances.reduce((s, a) => s + a.expensesCents, 0);
    const postedItems = itemDonations.filter((i) => i.status === 'POSTED');
    const totalItemDonationEstimatedCents = postedItems.reduce(
      (s, i) => s + i.estimatedTotalValueCents,
      0,
    );

    const userMap = new Map(users.map((u) => [u.id, u]));
    const teamMembers = memberships
      .map((m) => userMap.get(m.userId))
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        status: u.status,
      }));

    return res.json({
      project,
      financesHidden: false,
      accountBalances,
      budget,
      summary: {
        totalAvailableBalanceCents,
        totalOrdinaryIncomeCents,
        totalCashDonationsCents,
        totalCashIncomeCents: totalOrdinaryIncomeCents + totalCashDonationsCents,
        totalExpensesCents,
        itemDonationCount: postedItems.length,
        totalItemDonationEstimatedCents,
      },
      teamMembers,
    });
  } catch (err) {
    console.error('Get project error:', err);
    return res.status(500).json({ error: 'Failed to load project details.' });
  }
});

const updateProjectSchema = z.object({
  code: z.string().trim().min(2).max(32).optional(),
  name: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  location: z.string().trim().max(200).optional(),
  startDate: z.string().trim().optional(),
  endDate: z.string().trim().nullable().optional(),
  status: z.enum(['ACTIVE', 'COMPLETED', 'ARCHIVED']).optional(),
  plannedBudget: z.union([z.string(), z.number()]).optional(),
  reason: z.string().trim().max(500).optional(),
});

projectsAndAccountsRouter.patch('/projects/:id', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = updateProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project update.' });
    }
    const existing = await store.findById('projects', req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const patch: Partial<ProjectRecord> = { updatedAt: new Date().toISOString() };
    if (parsed.data.code) {
      const codeUpper = parsed.data.code.toUpperCase();
      const dup = await store.findOne(
        'projects',
        (p) => p.id !== existing.id && p.code.toUpperCase() === codeUpper,
      );
      if (dup) {
        return res.status(409).json({ error: `Project code "${codeUpper}" is already in use.` });
      }
      patch.code = codeUpper;
    }
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.description !== undefined) patch.description = parsed.data.description;
    if (parsed.data.location !== undefined) patch.location = parsed.data.location;
    if (parsed.data.startDate !== undefined) {
      const check = validateTransactionDate(parsed.data.startDate, { allowFuture: true });
      if (!check.valid) return res.status(400).json({ error: check.error });
      patch.startDate = parsed.data.startDate;
    }
    if (parsed.data.endDate !== undefined) {
      if (parsed.data.endDate) {
        const check = validateTransactionDate(parsed.data.endDate, { allowFuture: true });
        if (!check.valid) return res.status(400).json({ error: check.error });
      }
      patch.endDate = parsed.data.endDate;
    }
    const effectiveStart = patch.startDate ?? existing.startDate;
    const effectiveEnd = patch.endDate !== undefined ? patch.endDate : existing.endDate;
    if (effectiveEnd && effectiveEnd < effectiveStart) {
      return res.status(400).json({ error: 'End date cannot be earlier than start date.' });
    }
    if (parsed.data.status !== undefined) patch.status = parsed.data.status;
    if (parsed.data.plannedBudget !== undefined) {
      try {
        patch.plannedBudgetCents = parseLkrToCents(parsed.data.plannedBudget, { allowZero: true });
      } catch (e: unknown) {
        return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid budget.' });
      }
    }

    const updated = (await store.updateById('projects', existing.id, patch)) ?? existing;

    await writeAuditLog({
      projectId: existing.id,
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'PROJECT',
      entityId: existing.id,
      action:
        parsed.data.status && parsed.data.status !== existing.status
          ? `PROJECT_STATUS_${parsed.data.status}`
          : 'UPDATE_PROJECT',
      previousValues: {
        name: existing.name,
        status: existing.status,
        plannedBudgetCents: existing.plannedBudgetCents,
      },
      newValues: {
        name: updated.name,
        status: updated.status,
        plannedBudgetCents: updated.plannedBudgetCents,
      },
      reason: parsed.data.reason || null,
    });

    return res.json({ project: updated });
  } catch (err) {
    console.error('Update project error:', err);
    return res.status(500).json({ error: 'Failed to update project.' });
  }
});

// ================= FINANCIAL ACCOUNTS =================

projectsAndAccountsRouter.get('/projects/:projectId/accounts', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const { projectId } = req.params;
    const project = await store.findById('projects', projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    if (!canAccessProject(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }

    const accounts = await store.findAll('financial_accounts', (a) => a.projectId === projectId);
    const canSeeFinances = canViewProjectFinances(authUser, projectId);

    if (!canSeeFinances) {
      // Regular User only gets selectable active account labels without balances
      return res.json({
        accounts: accounts
          .filter((a) => a.status === 'ACTIVE')
          .map((a) => ({
            id: a.id,
            projectId: a.projectId,
            name: a.name,
            type: a.type,
            status: a.status,
          })),
        balancesHidden: true,
      });
    }

    const ledgerEntries = await store.findAll('ledger_entries', (l) => l.projectId === projectId);
    const enriched = accounts.map((acc) => ({
      ...acc,
      balance: computeAccountBalance(acc, ledgerEntries),
    }));

    return res.json({ accounts: enriched, balancesHidden: false });
  } catch (err) {
    console.error('List accounts error:', err);
    return res.status(500).json({ error: 'Failed to load financial accounts.' });
  }
});

const createAccountSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(['CASH', 'BANK']),
  bankName: z.string().trim().max(120).optional(),
  maskedAccountIdentifier: z.string().trim().max(40).optional(),
  openingBalance: z.union([z.string(), z.number()]).default('0'),
  openingDate: z.string().trim(),
});

projectsAndAccountsRouter.post(
  '/projects/:projectId/accounts',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { projectId } = req.params;
      const project = await store.findById('projects', projectId);
      if (!project) return res.status(404).json({ error: 'Project not found.' });

      const parsed = createAccountSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account data.' });
      }

      const dateCheck = validateTransactionDate(parsed.data.openingDate);
      if (!dateCheck.valid) {
        return res.status(400).json({ error: dateCheck.error });
      }

      let openingBalanceCents: number;
      try {
        openingBalanceCents = parseLkrToCents(parsed.data.openingBalance, { allowZero: true });
      } catch (e: unknown) {
        return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid opening balance.' });
      }

      const now = new Date().toISOString();
      const account: FinancialAccountRecord = {
        id: generateId('acc'),
        projectId,
        name: parsed.data.name,
        type: parsed.data.type,
        bankName: parsed.data.type === 'BANK' ? parsed.data.bankName || '' : undefined,
        maskedAccountIdentifier:
          parsed.data.type === 'BANK' ? parsed.data.maskedAccountIdentifier || '' : undefined,
        openingBalanceCents,
        openingDate: parsed.data.openingDate,
        status: 'ACTIVE',
        createdBy: req.authUser!.id,
        createdAt: now,
        updatedAt: now,
      };

      await store.insertOne('financial_accounts', account);

      if (openingBalanceCents > 0) {
        await store.insertOne('ledger_entries', {
          id: generateId('led'),
          projectId,
          accountId: account.id,
          movementType: 'OPENING_BALANCE',
          signedAmountCents: openingBalanceCents,
          effectiveDate: account.openingDate,
          description: `Opening balance for ${account.name}`,
          createdBy: req.authUser!.id,
          createdAt: now,
        });
      }

      await writeAuditLog({
        projectId,
        actorUserId: req.authUser!.id,
        actorName: req.authUser!.name,
        entityType: 'FINANCIAL_ACCOUNT',
        entityId: account.id,
        action: 'CREATE_ACCOUNT',
        newValues: {
          name: account.name,
          type: account.type,
          openingBalanceCents: account.openingBalanceCents,
          openingDate: account.openingDate,
        },
      });

      const ledgerEntries = await store.findAll('ledger_entries', (l) => l.accountId === account.id);
      return res.status(201).json({
        account: {
          ...account,
          balance: computeAccountBalance(account, ledgerEntries),
        },
      });
    } catch (err) {
      console.error('Create account error:', err);
      return res.status(500).json({ error: 'Failed to create financial account.' });
    }
  },
);

const updateAccountSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  bankName: z.string().trim().max(120).optional(),
  maskedAccountIdentifier: z.string().trim().max(40).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
});

projectsAndAccountsRouter.patch(
  '/projects/:projectId/accounts/:accountId',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { projectId, accountId } = req.params;
      const account = await store.findById('financial_accounts', accountId);
      if (!account || account.projectId !== projectId) {
        return res.status(404).json({ error: 'Financial account not found in this project.' });
      }

      const parsed = updateAccountSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account update.' });
      }

      // Opening balance is intentionally immutable here; use audited adjustments endpoint instead
      const updated =
        (await store.updateById('financial_accounts', accountId, {
          ...parsed.data,
          updatedAt: new Date().toISOString(),
        })) ?? account;

      await writeAuditLog({
        projectId,
        actorUserId: req.authUser!.id,
        actorName: req.authUser!.name,
        entityType: 'FINANCIAL_ACCOUNT',
        entityId: accountId,
        action: 'UPDATE_ACCOUNT',
        previousValues: { name: account.name, status: account.status },
        newValues: { name: updated.name, status: updated.status },
      });

      return res.json({ account: updated });
    } catch (err) {
      console.error('Update account error:', err);
      return res.status(500).json({ error: 'Failed to update account.' });
    }
  },
);

const adjustmentSchema = z.object({
  signedAmount: z.union([z.string(), z.number()]),
  effectiveDate: z.string().trim(),
  reason: z.string().trim().min(5).max(500),
});

projectsAndAccountsRouter.post(
  '/projects/:projectId/accounts/:accountId/adjustments',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const { projectId, accountId } = req.params;
      const project = await store.findById('projects', projectId);
      if (!project) return res.status(404).json({ error: 'Project not found.' });
      if (project.status !== 'ACTIVE') {
        return res.status(400).json({ error: 'Cannot post adjustments to a completed or archived project.' });
      }

      const parsed = adjustmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid adjustment data.' });
      }

      const dateCheck = validateTransactionDate(parsed.data.effectiveDate);
      if (!dateCheck.valid) return res.status(400).json({ error: dateCheck.error });

      let signedAmountCents: number;
      try {
        signedAmountCents = parseLkrToCents(parsed.data.signedAmount, { allowNegative: true });
      } catch (e: unknown) {
        return res.status(400).json({ error: e instanceof Error ? e.message : 'Invalid adjustment amount.' });
      }
      if (signedAmountCents === 0) {
        return res.status(400).json({ error: 'Adjustment amount cannot be zero.' });
      }

      const result = await store.withLock(`acc:${accountId}`, async () => {
        const account = await store.findById('financial_accounts', accountId);
        if (!account || account.projectId !== projectId) {
          return { error: 'Account not found.', status: 404 };
        }
        if (parsed.data.effectiveDate < account.openingDate) {
          return {
            error: `Effective date (${parsed.data.effectiveDate}) cannot be earlier than the account opening date (${account.openingDate}).`,
            status: 400,
          };
        }
        const entries = await store.findWhere(
          'ledger_entries',
          { accountId },
          (l) => l.accountId === accountId,
        );
        const now = new Date().toISOString();
        const ref = generateReferenceNumber('ADJ');
        const candidateEntry = {
          id: generateId('led'),
          projectId,
          accountId,
          movementType: 'ADJUSTMENT' as const,
          signedAmountCents,
          effectiveDate: parsed.data.effectiveDate,
          description: `${ref}: ${parsed.data.reason}`,
          createdBy: req.authUser!.id,
          createdAt: now,
        };
        const chrono = validateAccountChronologicalBalance(account, [...entries, candidateEntry]);
        if (!chrono.valid) {
          return {
            error: chrono.error || 'Adjustment would cause the account balance to become negative.',
            status: 400,
          };
        }

        await store.updateById('financial_accounts', accountId, { updatedAt: now });
        const entry = await store.insertOne('ledger_entries', candidateEntry);

        await writeAuditLog({
          projectId,
          actorUserId: req.authUser!.id,
          actorName: req.authUser!.name,
          entityType: 'ACCOUNT_ADJUSTMENT',
          entityId: entry.id,
          action: 'POST_BALANCE_ADJUSTMENT',
          newValues: {
            accountId,
            reference: ref,
            signedAmountCents,
            effectiveDate: parsed.data.effectiveDate,
          },
          reason: parsed.data.reason,
        });

        return { entry, status: 201 };
      });

      if ('error' in result) {
        return res.status(result.status).json({ error: result.error });
      }
      return res.status(201).json({ adjustment: result.entry });
    } catch (err) {
      console.error('Account adjustment error:', err);
      return res.status(500).json({ error: 'Failed to record balance adjustment.' });
    }
  },
);

// ================= CATEGORIES & SETTINGS =================

projectsAndAccountsRouter.get('/categories', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    if (projectId && !canAccessProject(authUser, projectId)) {
      return res.status(403).json({ error: 'Access denied to this project.' });
    }
    const type = req.query.type ? String(req.query.type) : null;
    const categories = await store.findAll('transaction_categories', (c) => {
      if (type && c.type !== type) return false;
      if (projectId) return c.projectId === null || c.projectId === projectId;
      if (authUser.role === 'SUPER_ADMIN') return true;
      return c.projectId === null || authUser.assignedProjectIds.includes(c.projectId);
    });
    return res.json({ categories });
  } catch (err) {
    console.error('List categories error:', err);
    return res.status(500).json({ error: 'Failed to load categories.' });
  }
});

const createCategorySchema = z.object({
  projectId: z.string().nullable().optional(),
  name: z.string().trim().min(2).max(80),
  type: z.enum(['INCOME', 'EXPENSE']),
});

projectsAndAccountsRouter.post('/categories', requireAuth, requireAdminOrAbove, async (req: AuthenticatedRequest, res) => {
  try {
    const parsed = createCategorySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category.' });
    }
    const authUser = req.authUser!;
    const targetProjectId = parsed.data.projectId ?? null;
    if (authUser.role !== 'SUPER_ADMIN') {
      if (!targetProjectId || !canAccessProject(authUser, targetProjectId)) {
        return res.status(403).json({
          error: 'Admins can only add categories for their assigned projects.',
        });
      }
    }

    const nameLower = parsed.data.name.toLowerCase();
    const existing = await store.findOne(
      'transaction_categories',
      (c) =>
        c.type === parsed.data.type &&
        c.name.trim().toLowerCase() === nameLower &&
        (c.projectId === null || c.projectId === targetProjectId),
    );
    if (existing) {
      return res.status(200).json({ category: existing, alreadyExists: true });
    }

    const category = await store.insertOne('transaction_categories', {
      id: generateId('cat'),
      projectId: targetProjectId,
      name: parsed.data.name,
      type: parsed.data.type,
      active: true,
      createdAt: new Date().toISOString(),
    });
    await writeAuditLog({
      projectId: category.projectId,
      actorUserId: authUser.id,
      actorName: authUser.name,
      entityType: 'CATEGORY',
      entityId: category.id,
      action: 'CREATE_CATEGORY',
      newValues: { name: category.name, type: category.type },
    });
    return res.status(201).json({ category });
  } catch (err) {
    console.error('Create category error:', err);
    return res.status(500).json({ error: 'Failed to create category.' });
  }
});

projectsAndAccountsRouter.patch('/categories/:id', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const existing = await store.findById('transaction_categories', req.params.id);
    if (!existing) return res.status(404).json({ error: 'Category not found.' });
    const schema = z.object({
      name: z.string().trim().min(2).max(80).optional(),
      active: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid category update.' });
    }
    const updated = await store.updateById('transaction_categories', existing.id, parsed.data);
    return res.json({ category: updated });
  } catch (err) {
    console.error('Update category error:', err);
    return res.status(500).json({ error: 'Failed to update category.' });
  }
});

projectsAndAccountsRouter.get('/settings', requireAuth, async (_req, res) => {
  try {
    const settings = await store.findById('app_settings', 'default');
    return res.json({ settings });
  } catch (err) {
    console.error('Get settings error:', err);
    return res.status(500).json({ error: 'Failed to load settings.' });
  }
});

projectsAndAccountsRouter.patch('/settings', requireAuth, requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const schema = z.object({
      organizationName: z.string().trim().min(2).max(140).optional(),
      organizationSubtitle: z.string().trim().max(200).optional(),
      defaultLanguage: z.enum(['en', 'si', 'ta']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid settings update.' });
    }
    const prev = await store.findById('app_settings', 'default');
    const updated = await store.updateById('app_settings', 'default', {
      ...parsed.data,
      updatedBy: req.authUser!.id,
      updatedAt: new Date().toISOString(),
    });
    await writeAuditLog({
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.name,
      entityType: 'APP_SETTINGS',
      entityId: 'default',
      action: 'UPDATE_SETTINGS',
      previousValues: prev ? { organizationName: prev.organizationName, defaultLanguage: prev.defaultLanguage } : null,
      newValues: updated ? { organizationName: updated.organizationName, defaultLanguage: updated.defaultLanguage } : null,
    });
    return res.json({ settings: updated });
  } catch (err) {
    console.error('Update settings error:', err);
    return res.status(500).json({ error: 'Failed to update settings.' });
  }
});
