import { Router } from 'express';
import * as XLSX from 'xlsx';
import { store } from '../db/store.js';
import {
  buildProjectSummaryReport,
  centsToNumber,
  computeAccountBalance,
  computeProjectBudget,
  getSriLankaToday,
} from '../services/accounting.js';
import {
  canAccessProject,
  canGenerateOrganizationReports,
  canViewAuditLogs,
  canViewProjectFinances,
} from '../services/rbac.js';
import { requireAuth, requireSuperAdmin, type AuthenticatedRequest } from '../middleware/auth.js';

export const reportsAndDashboardRouter = Router();

function resolveDateRange(query: Record<string, unknown>): {
  periodStart: string | null;
  periodEnd: string | null;
  periodLabel: string;
  validationError?: string;
} {
  const preset = String(query.preset || 'current_month');
  const today = getSriLankaToday();
  const [y, m] = today.split('-').map(Number);
  const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

  switch (preset) {
    case 'today':
      return { periodStart: today, periodEnd: today, periodLabel: `Today (${today})` };
    case 'custom_day': {
      const day = String(query.date || today);
      if (!isoDateRegex.test(day)) {
        return { periodStart: null, periodEnd: null, periodLabel: '', validationError: 'Invalid date format (expected YYYY-MM-DD).' };
      }
      return { periodStart: day, periodEnd: day, periodLabel: day };
    }
    case 'current_month': {
      const start = `${y}-${String(m).padStart(2, '0')}-01`;
      return { periodStart: start, periodEnd: today, periodLabel: `${y}-${String(m).padStart(2, '0')} (Current Month)` };
    }
    case 'previous_month': {
      const prevMonthDate = new Date(Date.UTC(y, m - 2, 1));
      const py = prevMonthDate.getUTCFullYear();
      const pm = prevMonthDate.getUTCMonth() + 1;
      const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      const start = `${py}-${String(pm).padStart(2, '0')}-01`;
      const end = `${py}-${String(pm).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      return { periodStart: start, periodEnd: end, periodLabel: `${py}-${String(pm).padStart(2, '0')} (Previous Month)` };
    }
    case 'current_year': {
      return { periodStart: `${y}-01-01`, periodEnd: today, periodLabel: `${y} (Current Year)` };
    }
    case 'custom_range': {
      const start = query.startDate ? String(query.startDate) : null;
      const end = query.endDate ? String(query.endDate) : today;
      if ((start && !isoDateRegex.test(start)) || !isoDateRegex.test(end)) {
        return { periodStart: null, periodEnd: null, periodLabel: '', validationError: 'Invalid date range format (expected YYYY-MM-DD).' };
      }
      if (start && start > end) {
        return { periodStart: null, periodEnd: null, periodLabel: '', validationError: 'Report start date cannot be after end date.' };
      }
      return {
        periodStart: start,
        periodEnd: end,
        periodLabel: `${start || 'Start'} to ${end}`,
      };
    }
    case 'all_time':
    default:
      return { periodStart: null, periodEnd: today, periodLabel: `All-Time (up to ${today})` };
  }
}

// ================= ROLE-BASED DASHBOARD =================

reportsAndDashboardRouter.get('/dashboard', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const selectedProjectId = req.query.projectId ? String(req.query.projectId) : null;

    const [projects, accounts, ledgerEntries, transactions, itemDonations, categories, users] =
      await Promise.all([
        store.findAll('projects'),
        store.findAll('financial_accounts'),
        store.findAll('ledger_entries'),
        store.findAll('financial_transactions'),
        store.findAll('item_donations'),
        store.findAll('transaction_categories'),
        store.findAll('users'),
      ]);

    const visibleProjects = projects.filter((p) => canAccessProject(authUser, p.id));
    const categoryMap = new Map(categories.map((c) => [c.id, c.name]));
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const accountMap = new Map(accounts.map((a) => [a.id, a]));
    const userMap = new Map(users.map((u) => [u.id, u.name]));

    // ROLE 1: USER DASHBOARD (strictly personal transactions, zero project-wide financial leaks)
    if (authUser.role === 'USER') {
      const myTxAll = transactions.filter(
        (t) => canAccessProject(authUser, t.projectId) && t.createdBy === authUser.id,
      );
      const myTxPosted = myTxAll.filter((t) => t.status === 'POSTED');
      const myItemsPosted = itemDonations.filter(
        (i) =>
          canAccessProject(authUser, i.projectId) &&
          i.createdBy === authUser.id &&
          i.status === 'POSTED',
      );

      const recentActivity = myTxAll
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 10)
        .map((tx) => ({
          id: tx.id,
          referenceNumber: tx.referenceNumber,
          date: tx.transactionDate,
          type: tx.type,
          description: tx.description,
          projectName: projectMap.get(tx.projectId)?.name ?? '',
          amountCents: tx.amountCents,
          status: tx.status,
        }));

      return res.json({
        role: 'USER',
        assignedProjects: visibleProjects.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          status: p.status,
          location: p.location,
        })),
        personalTotals: {
          transactionCount: myTxPosted.length,
          myIncomeCents: myTxPosted
            .filter((t) => t.type === 'INCOME')
            .reduce((s, t) => s + t.amountCents, 0),
          myExpensesCents: myTxPosted
            .filter((t) => t.type === 'EXPENSE')
            .reduce((s, t) => s + t.amountCents, 0),
          myCashDonationsCents: myTxPosted
            .filter((t) => t.type === 'CASH_DONATION')
            .reduce((s, t) => s + t.amountCents, 0),
          myItemDonationCount: myItemsPosted.length,
          myItemDonationEstimatedCents: myItemsPosted.reduce(
            (s, i) => s + i.estimatedTotalValueCents,
            0,
          ),
        },
        recentActivity,
      });
    }

    // ROLE 2: ADMIN DASHBOARD (assigned projects only)
    if (authUser.role === 'ADMIN') {
      if (selectedProjectId && !canAccessProject(authUser, selectedProjectId)) {
        return res.status(403).json({ error: 'Access denied to this project.' });
      }
      const targetProjects = selectedProjectId
        ? visibleProjects.filter((p) => p.id === selectedProjectId)
        : visibleProjects;
      const targetProjectIds = new Set(targetProjects.map((p) => p.id));

      const scopedAccounts = accounts.filter((a) => targetProjectIds.has(a.projectId));
      const scopedLedger = ledgerEntries.filter((l) => targetProjectIds.has(l.projectId));
      const scopedTx = transactions.filter((t) => targetProjectIds.has(t.projectId));
      const scopedPostedTx = scopedTx.filter((t) => t.status === 'POSTED');
      const scopedPostedItems = itemDonations.filter(
        (i) => targetProjectIds.has(i.projectId) && i.status === 'POSTED',
      );

      const accountBalances = scopedAccounts.map((a) => ({
        ...computeAccountBalance(a, scopedLedger),
        projectId: a.projectId,
        projectName: projectMap.get(a.projectId)?.name ?? '',
      }));

      const ordinaryIncomeCents = accountBalances.reduce((s, a) => s + a.ordinaryIncomeCents, 0);
      const cashDonationsCents = accountBalances.reduce((s, a) => s + a.cashDonationsCents, 0);
      const totalExpensesCents = accountBalances.reduce((s, a) => s + a.expensesCents, 0);
      const availableBalanceCents = accountBalances.reduce((s, a) => s + a.availableBalanceCents, 0);
      const itemDonationsEstimatedCents = scopedPostedItems.reduce(
        (s, i) => s + i.estimatedTotalValueCents,
        0,
      );
      const plannedBudgetCents = targetProjects.reduce((s, p) => s + p.plannedBudgetCents, 0);
      const budget = computeProjectBudget(plannedBudgetCents, scopedTx);

      const monthlyMap = new Map<string, { incomeCents: number; expensesCents: number }>();
      const expCatMap = new Map<string, number>();
      for (const tx of scopedPostedTx) {
        const month = tx.transactionDate.slice(0, 7);
        const m = monthlyMap.get(month) ?? { incomeCents: 0, expensesCents: 0 };
        if (tx.type === 'INCOME' || tx.type === 'CASH_DONATION') m.incomeCents += tx.amountCents;
        if (tx.type === 'EXPENSE') {
          m.expensesCents += tx.amountCents;
          const cat = (tx.categoryId && categoryMap.get(tx.categoryId)) || 'Other Expenses';
          expCatMap.set(cat, (expCatMap.get(cat) ?? 0) + tx.amountCents);
        }
        monthlyMap.set(month, m);
      }

      return res.json({
        role: 'ADMIN',
        assignedProjects: visibleProjects.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          status: p.status,
        })),
        selectedProjectId,
        totals: {
          availableBalanceCents,
          ordinaryIncomeCents,
          cashDonationsCents,
          totalCashIncomeCents: ordinaryIncomeCents + cashDonationsCents,
          totalExpensesCents,
          itemDonationCount: scopedPostedItems.length,
          itemDonationsEstimatedCents,
          budget,
        },
        accountBalances,
        monthlyTrend: Array.from(monthlyMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, d]) => ({ month, ...d })),
        expenseByCategory: Array.from(expCatMap.entries())
          .map(([categoryName, amountCents]) => ({ categoryName, amountCents }))
          .sort((a, b) => b.amountCents - a.amountCents),
        recentTransactions: scopedTx
          .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate) || b.createdAt.localeCompare(a.createdAt))
          .slice(0, 12)
          .map((tx) => ({
            id: tx.id,
            referenceNumber: tx.referenceNumber,
            date: tx.transactionDate,
            type: tx.type,
            description: tx.description,
            projectName: projectMap.get(tx.projectId)?.name ?? '',
            accountName: accountMap.get(tx.accountId)?.name ?? '',
            amountCents: tx.amountCents,
            status: tx.status,
            createdByName: userMap.get(tx.createdBy) ?? '',
          })),
      });
    }

    // ROLE 3: SUPER ADMIN DASHBOARD (organization-wide consolidated)
    const projectSummaries = projects.map((project) => {
      const pAccounts = accounts.filter((a) => a.projectId === project.id);
      const pLedger = ledgerEntries.filter((l) => l.projectId === project.id);
      const pTx = transactions.filter((t) => t.projectId === project.id);
      const pItems = itemDonations.filter((i) => i.projectId === project.id && i.status === 'POSTED');
      const bals = pAccounts.map((a) => computeAccountBalance(a, pLedger));
      const ordinaryIncomeCents = bals.reduce((s, b) => s + b.ordinaryIncomeCents, 0);
      const cashDonationsCents = bals.reduce((s, b) => s + b.cashDonationsCents, 0);
      const totalExpensesCents = bals.reduce((s, b) => s + b.expensesCents, 0);
      const availableBalanceCents = bals.reduce((s, b) => s + b.availableBalanceCents, 0);
      const itemDonationEstimatedCents = pItems.reduce((s, i) => s + i.estimatedTotalValueCents, 0);
      const budget = computeProjectBudget(project.plannedBudgetCents, pTx);

      return {
        projectId: project.id,
        code: project.code,
        name: project.name,
        status: project.status,
        availableBalanceCents,
        ordinaryIncomeCents,
        cashDonationsCents,
        totalCashIncomeCents: ordinaryIncomeCents + cashDonationsCents,
        totalExpensesCents,
        itemDonationEstimatedCents,
        budget,
      };
    });

    const totalOrdinaryIncomeCents = projectSummaries.reduce((s, p) => s + p.ordinaryIncomeCents, 0);
    const totalCashDonationsCents = projectSummaries.reduce((s, p) => s + p.cashDonationsCents, 0);
    const totalExpensesCents = projectSummaries.reduce((s, p) => s + p.totalExpensesCents, 0);
    const totalAvailableBalanceCents = projectSummaries.reduce(
      (s, p) => s + p.availableBalanceCents,
      0,
    );
    const totalItemDonationEstimatedCents = projectSummaries.reduce(
      (s, p) => s + p.itemDonationEstimatedCents,
      0,
    );
    const totalPlannedBudgetCents = projects.reduce((s, p) => s + p.plannedBudgetCents, 0);
    const overallBudget = computeProjectBudget(totalPlannedBudgetCents, transactions);

    const monthlyMap = new Map<string, { incomeCents: number; expensesCents: number }>();
    const expCatMap = new Map<string, number>();
    for (const tx of transactions.filter((t) => t.status === 'POSTED')) {
      const month = tx.transactionDate.slice(0, 7);
      const m = monthlyMap.get(month) ?? { incomeCents: 0, expensesCents: 0 };
      if (tx.type === 'INCOME' || tx.type === 'CASH_DONATION') m.incomeCents += tx.amountCents;
      if (tx.type === 'EXPENSE') {
        m.expensesCents += tx.amountCents;
        const cat = (tx.categoryId && categoryMap.get(tx.categoryId)) || 'Other Expenses';
        expCatMap.set(cat, (expCatMap.get(cat) ?? 0) + tx.amountCents);
      }
      monthlyMap.set(month, m);
    }

    return res.json({
      role: 'SUPER_ADMIN',
      projectCounts: {
        total: projects.length,
        active: projects.filter((p) => p.status === 'ACTIVE').length,
        completed: projects.filter((p) => p.status === 'COMPLETED').length,
        archived: projects.filter((p) => p.status === 'ARCHIVED').length,
      },
      userCounts: {
        total: users.length,
        active: users.filter((u) => u.status === 'ACTIVE').length,
        superAdmins: users.filter((u) => u.role === 'SUPER_ADMIN').length,
        admins: users.filter((u) => u.role === 'ADMIN').length,
        volunteers: users.filter((u) => u.role === 'USER').length,
      },
      totals: {
        availableBalanceCents: totalAvailableBalanceCents,
        ordinaryIncomeCents: totalOrdinaryIncomeCents,
        cashDonationsCents: totalCashDonationsCents,
        totalCashIncomeCents: totalOrdinaryIncomeCents + totalCashDonationsCents,
        totalExpensesCents,
        itemDonationCount: itemDonations.filter((i) => i.status === 'POSTED').length,
        itemDonationsEstimatedCents: totalItemDonationEstimatedCents,
        overallBudget,
      },
      budgetOverrunProjects: projectSummaries.filter((p) => p.budget.isOverrun),
      projectComparisons: projectSummaries,
      monthlyTrend: Array.from(monthlyMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, d]) => ({ month, ...d })),
      expenseByCategory: Array.from(expCatMap.entries())
        .map(([categoryName, amountCents]) => ({ categoryName, amountCents }))
        .sort((a, b) => b.amountCents - a.amountCents),
      recentTransactions: transactions
        .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate) || b.createdAt.localeCompare(a.createdAt))
        .slice(0, 12)
        .map((tx) => ({
          id: tx.id,
          referenceNumber: tx.referenceNumber,
          date: tx.transactionDate,
          type: tx.type,
          description: tx.description,
          projectName: projectMap.get(tx.projectId)?.name ?? '',
          accountName: accountMap.get(tx.accountId)?.name ?? '',
          amountCents: tx.amountCents,
          status: tx.status,
          createdByName: userMap.get(tx.createdBy) ?? '',
        })),
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    return res.status(500).json({ error: 'Failed to load dashboard data.' });
  }
});

// ================= PROJECT SUMMARY REPORT (JSON + EXCEL) =================

async function generateAuthorizedProjectReport(
  req: AuthenticatedRequest,
): Promise<{ status: number; error?: string; report?: ReturnType<typeof buildProjectSummaryReport> }> {
  const authUser = req.authUser!;
  const projectId = String(req.query.projectId || '');
  if (!projectId) {
    return { status: 400, error: 'projectId query parameter is required.' };
  }
  if (!canViewProjectFinances(authUser, projectId)) {
    return {
      status: 403,
      error: 'Only assigned Admins and Super Admins may generate complete project financial reports.',
    };
  }
  const project = await store.findById('projects', projectId);
  if (!project) return { status: 404, error: 'Project not found.' };

  const [settings, accounts, ledgerEntries, transactions, itemDonations, categories, donors, users] =
    await Promise.all([
      store.findById('app_settings', 'default'),
      store.findAll('financial_accounts', (a) => a.projectId === projectId),
      store.findAll('ledger_entries', (l) => l.projectId === projectId),
      store.findAll('financial_transactions', (t) => t.projectId === projectId),
      store.findAll('item_donations', (i) => i.projectId === projectId),
      store.findAll('transaction_categories'),
      store.findAll('donors', (d) => d.projectId === projectId),
      store.findAll('users'),
    ]);

  const range = resolveDateRange(req.query as Record<string, unknown>);
  if (range.validationError) {
    return { status: 400, error: range.validationError };
  }
  const report = buildProjectSummaryReport({
    organizationName: settings?.organizationName || 'Lanka Community Trust',
    project,
    accounts,
    ledgerEntries,
    transactions,
    itemDonations,
    categories,
    donors,
    users,
    periodStart: range.periodStart,
    periodEnd: range.periodEnd,
    periodLabel: range.periodLabel,
  });

  return { status: 200, report };
}

reportsAndDashboardRouter.get('/reports/project-summary', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await generateAuthorizedProjectReport(req);
    if (result.error || !result.report) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ report: result.report });
  } catch (err) {
    console.error('Project summary report error:', err);
    return res.status(500).json({ error: 'Failed to generate project summary report.' });
  }
});

reportsAndDashboardRouter.get('/reports/project-summary/excel', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await generateAuthorizedProjectReport(req);
    if (result.error || !result.report) {
      return res.status(result.status).json({ error: result.error });
    }
    const r = result.report;
    const wb = XLSX.utils.book_new();

    // Sheet 1: Financial Summary
    const summaryRows = [
      ['Organization', r.organizationName],
      ['Project', `${r.project.code} — ${r.project.name}`],
      ['Status', r.project.status],
      ['Report Period', r.periodLabel],
      ['Generated At (UTC)', r.generatedAt],
      [],
      ['Metric', 'Amount (LKR)'],
      ['Opening Balance (Start of Period)', centsToNumber(r.financialOverview.openingBalanceAtPeriodStartCents)],
      ['New Account Opening Balances in Period', centsToNumber(r.financialOverview.newAccountOpeningsInPeriodCents)],
      ['Ordinary Income', centsToNumber(r.financialOverview.ordinaryIncomeCents)],
      ['Cash Donations', centsToNumber(r.financialOverview.cashDonationsCents)],
      ['Total Cash Income (Incl. Cash Donations)', centsToNumber(r.financialOverview.totalCashIncomeCents)],
      ['Total Expenses', centsToNumber(r.financialOverview.totalExpensesCents)],
      ['Net Cash Movement (Income - Expenses)', centsToNumber(r.financialOverview.netExternalCashMovementCents)],
      ['Authorized Adjustments', centsToNumber(r.financialOverview.adjustmentsInPeriodCents)],
      ['Closing Available Balance (End of Period)', centsToNumber(r.financialOverview.closingBalanceAtPeriodEndCents)],
      [],
      ['Project Lifetime Planned Budget', centsToNumber(r.financialOverview.lifetimeBudget.plannedBudgetCents)],
      ['Project Lifetime Actual Expenses', centsToNumber(r.financialOverview.lifetimeBudget.actualExpensesCents)],
      ['Remaining Project Budget', centsToNumber(r.financialOverview.lifetimeBudget.remainingBudgetCents)],
      ['Non-Cash Item Donations (Estimated Value)', centsToNumber(r.donations.totalItemDonationEstimatedCents)],
    ];
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 44 }, { wch: 24 }];
    for (let row = 8; row <= 21; row++) {
      const cell = wsSummary[`B${row}`];
      if (cell && typeof cell.v === 'number') cell.z = '"LKR "#,##0.00';
    }
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

    // Sheet 2: Account Balances
    const accRows = [
      ['Account Name', 'Type', 'Opening (LKR)', 'Income (LKR)', 'Cash Donations (LKR)', 'Expenses (LKR)', 'Transfers In (LKR)', 'Transfers Out (LKR)', 'Adjustments (LKR)', 'Closing (LKR)'],
      ...r.accountBalances.map((a) => [
        a.accountName,
        a.accountType,
        centsToNumber(a.openingBalanceAtPeriodStartCents + a.newOpeningInPeriodCents),
        centsToNumber(a.incomeCents),
        centsToNumber(a.cashDonationsCents),
        centsToNumber(a.expensesCents),
        centsToNumber(a.transfersInCents),
        centsToNumber(a.transfersOutCents),
        centsToNumber(a.adjustmentsCents),
        centsToNumber(a.closingBalanceAtPeriodEndCents),
      ]),
    ];
    const wsAcc = XLSX.utils.aoa_to_sheet(accRows);
    wsAcc['!cols'] = [{ wch: 28 }, { wch: 10 }, ...Array(8).fill({ wch: 18 })];
    XLSX.utils.book_append_sheet(wb, wsAcc, 'Account Balances');

    // Sheet 3: Categories & Donations
    const catRows = [
      ['Income Category', 'Count', 'Amount (LKR)'],
      ...r.incomeByCategory.map((c) => [c.categoryName, c.count, centsToNumber(c.amountCents)]),
      [],
      ['Expense Category', 'Count', 'Amount (LKR)', 'Share %'],
      ...r.expenseByCategory.map((c) => [c.categoryName, c.count, centsToNumber(c.amountCents), c.sharePercent]),
      [],
      ['Item Donations (Non-Cash)', 'Quantity', 'Unit', 'Estimated Value (LKR)'],
      ...r.donations.itemsBreakdown.map((i) => [i.itemName, i.totalQuantity, i.unit, centsToNumber(i.estimatedTotalCents)]),
    ];
    const wsCat = XLSX.utils.aoa_to_sheet(catRows);
    wsCat['!cols'] = [{ wch: 32 }, { wch: 14 }, { wch: 20 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsCat, 'Categories & Donations');

    // Sheet 4: Detailed Transactions
    const txRows = [
      ['Date', 'Reference', 'Type', 'Category', 'Description', 'Account', 'Amount (LKR)', 'Status', 'Recorded By'],
      ...r.transactions.map((t) => [
        t.date,
        t.referenceNumber,
        t.type,
        t.categoryName,
        t.description,
        t.accountName,
        centsToNumber(t.amountCents),
        t.status,
        t.createdByName,
      ]),
    ];
    const wsTx = XLSX.utils.aoa_to_sheet(txRows);
    wsTx['!cols'] = [
      { wch: 13 },
      { wch: 20 },
      { wch: 16 },
      { wch: 22 },
      { wch: 38 },
      { wch: 24 },
      { wch: 18 },
      { wch: 12 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, wsTx, 'Transactions');

    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const filename = `${r.project.code}-summary-report.xlsx`.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  } catch (err) {
    console.error('Excel export error:', err);
    return res.status(500).json({ error: 'Failed to export Excel workbook.' });
  }
});

// ================= ORGANIZATION-WIDE REPORTS (SUPER ADMIN ONLY) =================

async function buildOrganizationReport(query: Record<string, unknown>) {
  const range = resolveDateRange(query);
  const filterProjectId = query.projectId ? String(query.projectId) : null;
  const filterStatus = query.status ? String(query.status) : null;

  const [settings, allProjects, accounts, ledgerEntries, transactions, itemDonations, categories, donors, users] =
    await Promise.all([
      store.findById('app_settings', 'default'),
      store.findAll('projects'),
      store.findAll('financial_accounts'),
      store.findAll('ledger_entries'),
      store.findAll('financial_transactions'),
      store.findAll('item_donations'),
      store.findAll('transaction_categories'),
      store.findAll('donors'),
      store.findAll('users'),
    ]);

  const projects = allProjects.filter((p) => {
    if (filterProjectId && p.id !== filterProjectId) return false;
    if (filterStatus && p.status !== filterStatus) return false;
    return true;
  });

  const perProject = projects.map((project) =>
    buildProjectSummaryReport({
      organizationName: settings?.organizationName || 'Lanka Community Trust',
      project,
      accounts,
      ledgerEntries,
      transactions,
      itemDonations,
      categories,
      donors,
      users,
      periodStart: range.periodStart,
      periodEnd: range.periodEnd,
      periodLabel: range.periodLabel,
    }),
  );

  const totals = {
    openingBalanceCents: perProject.reduce(
      (s, r) => s + r.financialOverview.openingBalanceAtPeriodStartCents,
      0,
    ),
    newAccountOpeningsCents: perProject.reduce(
      (s, r) => s + r.financialOverview.newAccountOpeningsInPeriodCents,
      0,
    ),
    ordinaryIncomeCents: perProject.reduce((s, r) => s + r.financialOverview.ordinaryIncomeCents, 0),
    cashDonationsCents: perProject.reduce((s, r) => s + r.financialOverview.cashDonationsCents, 0),
    totalCashIncomeCents: perProject.reduce((s, r) => s + r.financialOverview.totalCashIncomeCents, 0),
    totalExpensesCents: perProject.reduce((s, r) => s + r.financialOverview.totalExpensesCents, 0),
    adjustmentsCents: perProject.reduce((s, r) => s + r.financialOverview.adjustmentsInPeriodCents, 0),
    closingBalanceCents: perProject.reduce(
      (s, r) => s + r.financialOverview.closingBalanceAtPeriodEndCents,
      0,
    ),
    totalCashAccountsCents: perProject.reduce((s, r) => s + r.totalCashAccountsClosingCents, 0),
    totalBankAccountsCents: perProject.reduce((s, r) => s + r.totalBankAccountsClosingCents, 0),
    totalItemDonationEstimatedCents: perProject.reduce(
      (s, r) => s + r.donations.totalItemDonationEstimatedCents,
      0,
    ),
    totalItemDonationCount: perProject.reduce((s, r) => s + r.donations.itemDonationCount, 0),
    totalPlannedBudgetCents: perProject.reduce(
      (s, r) => s + r.financialOverview.lifetimeBudget.plannedBudgetCents,
      0,
    ),
    totalLifetimeExpensesCents: perProject.reduce(
      (s, r) => s + r.financialOverview.lifetimeBudget.actualExpensesCents,
      0,
    ),
  };

  return {
    organizationName: settings?.organizationName || 'Lanka Community Trust',
    generatedAt: new Date().toISOString(),
    periodStart: range.periodStart,
    periodEnd: range.periodEnd,
    periodLabel: range.periodLabel,
    totals,
    projects: perProject.map((r) => ({
      projectId: r.project.id,
      code: r.project.code,
      name: r.project.name,
      status: r.project.status,
      openingBalanceCents: r.financialOverview.openingBalanceAtPeriodStartCents,
      newAccountOpeningsCents: r.financialOverview.newAccountOpeningsInPeriodCents,
      ordinaryIncomeCents: r.financialOverview.ordinaryIncomeCents,
      cashDonationsCents: r.financialOverview.cashDonationsCents,
      totalCashIncomeCents: r.financialOverview.totalCashIncomeCents,
      totalExpensesCents: r.financialOverview.totalExpensesCents,
      adjustmentsCents: r.financialOverview.adjustmentsInPeriodCents,
      closingBalanceCents: r.financialOverview.closingBalanceAtPeriodEndCents,
      itemDonationEstimatedCents: r.donations.totalItemDonationEstimatedCents,
      lifetimeBudget: r.financialOverview.lifetimeBudget,
    })),
    accounts: perProject.flatMap((r) =>
      r.accountBalances.map((a) => ({
        projectCode: r.project.code,
        projectName: r.project.name,
        ...a,
      })),
    ),
    transactions: perProject
      .flatMap((r) =>
        r.transactions.map((t) => ({
          projectCode: r.project.code,
          projectName: r.project.name,
          ...t,
        })),
      )
      .sort((a, b) => b.date.localeCompare(a.date)),
  };
}

reportsAndDashboardRouter.get(
  '/reports/organization',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!canGenerateOrganizationReports(req.authUser!)) {
        return res.status(403).json({ error: 'Super Admin access required.' });
      }
      const report = await buildOrganizationReport(req.query as Record<string, unknown>);
      return res.json({ report });
    } catch (err) {
      console.error('Org report error:', err);
      return res.status(500).json({ error: 'Failed to generate organization report.' });
    }
  },
);

reportsAndDashboardRouter.get(
  '/reports/organization/excel',
  requireAuth,
  requireSuperAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const report = await buildOrganizationReport(req.query as Record<string, unknown>);
      const wb = XLSX.utils.book_new();

      const orgRows = [
        ['Organization', report.organizationName],
        ['Report Period', report.periodLabel],
        ['Generated At (UTC)', report.generatedAt],
        [],
        ['Project Code', 'Project Name', 'Status', 'Opening (LKR)', 'Ordinary Income (LKR)', 'Cash Donations (LKR)', 'Total Cash Income (LKR)', 'Expenses (LKR)', 'Closing Balance (LKR)', 'Item Donations Est. (LKR)', 'Planned Budget (LKR)', 'Budget Utilization %'],
        ...report.projects.map((p) => [
          p.code,
          p.name,
          p.status,
          centsToNumber(p.openingBalanceCents),
          centsToNumber(p.ordinaryIncomeCents),
          centsToNumber(p.cashDonationsCents),
          centsToNumber(p.totalCashIncomeCents),
          centsToNumber(p.totalExpensesCents),
          centsToNumber(p.closingBalanceCents),
          centsToNumber(p.itemDonationEstimatedCents),
          centsToNumber(p.lifetimeBudget.plannedBudgetCents),
          p.lifetimeBudget.utilizationPercent ?? 0,
        ]),
        [
          'GRAND TOTAL',
          '',
          '',
          centsToNumber(report.totals.openingBalanceCents),
          centsToNumber(report.totals.ordinaryIncomeCents),
          centsToNumber(report.totals.cashDonationsCents),
          centsToNumber(report.totals.totalCashIncomeCents),
          centsToNumber(report.totals.totalExpensesCents),
          centsToNumber(report.totals.closingBalanceCents),
          centsToNumber(report.totals.totalItemDonationEstimatedCents),
          centsToNumber(report.totals.totalPlannedBudgetCents),
          report.totals.totalPlannedBudgetCents > 0
            ? Math.round((report.totals.totalLifetimeExpensesCents / report.totals.totalPlannedBudgetCents) * 10000) / 100
            : 0,
        ],
      ];
      const wsOrg = XLSX.utils.aoa_to_sheet(orgRows);
      wsOrg['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 12 }, ...Array(9).fill({ wch: 18 })];
      XLSX.utils.book_append_sheet(wb, wsOrg, 'Organization Summary');

      const accRows = [
        ['Project', 'Account', 'Type', 'Opening (LKR)', 'Closing (LKR)'],
        ...report.accounts.map((a) => [
          `${a.projectCode} ${a.projectName}`,
          a.accountName,
          a.accountType,
          centsToNumber(a.openingBalanceAtPeriodStartCents + a.newOpeningInPeriodCents),
          centsToNumber(a.closingBalanceAtPeriodEndCents),
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(accRows), 'Account Balances');

      const txRows = [
        ['Date', 'Project', 'Reference', 'Type', 'Category', 'Description', 'Account', 'Amount (LKR)', 'Status'],
        ...report.transactions.map((t) => [
          t.date,
          t.projectCode,
          t.referenceNumber,
          t.type,
          t.categoryName,
          t.description,
          t.accountName,
          centsToNumber(t.amountCents),
          t.status,
        ]),
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(txRows), 'All Transactions');

      const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="organization-financial-report.xlsx"');
      return res.send(buffer);
    } catch (err) {
      console.error('Org Excel export error:', err);
      return res.status(500).json({ error: 'Failed to export organization report.' });
    }
  },
);

// ================= AUDIT LOGS =================

reportsAndDashboardRouter.get('/audit-logs', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const authUser = req.authUser!;
    const projectId = req.query.projectId ? String(req.query.projectId) : null;
    const entityType = req.query.entityType ? String(req.query.entityType) : null;
    const search = String(req.query.search || '').trim().toLowerCase();

    if (!canViewAuditLogs(authUser, projectId)) {
      return res.status(403).json({ error: 'You do not have permission to view audit logs.' });
    }

    const [logs, projects] = await Promise.all([
      store.findAll('audit_logs'),
      store.findAll('projects'),
    ]);
    const projectMap = new Map(projects.map((p) => [p.id, p]));

    const filtered = logs
      .filter((log) => {
        if (authUser.role === 'ADMIN') {
          if (!log.projectId || !authUser.assignedProjectIds.includes(log.projectId)) {
            return false;
          }
        }
        if (projectId && log.projectId !== projectId) return false;
        if (entityType && log.entityType !== entityType) return false;
        if (search) {
          const hay = `${log.action} ${log.entityType} ${log.actorName || ''} ${log.reason || ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 200)
      .map((log) => ({
        ...log,
        projectName: log.projectId ? projectMap.get(log.projectId)?.name ?? null : null,
      }));

    return res.json({ auditLogs: filtered });
  } catch (err) {
    console.error('Audit logs error:', err);
    return res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});
