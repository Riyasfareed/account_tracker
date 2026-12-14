import type {
  AccountBalanceSummary,
  BudgetSummary,
  DonorRecord,
  FinancialAccountRecord,
  FinancialTransactionRecord,
  ItemDonationRecord,
  LedgerEntryRecord,
  ProjectRecord,
  ProjectSummaryReport,
  TransactionCategoryRecord,
  UserRecord,
} from '../../shared/types.js';

/**
 * Pure, exact-integer-cent accounting engine.
 * Every monetary calculation uses integer cents (1 LKR = 100 cents)
 * to completely eliminate IEEE 754 floating-point inaccuracies.
 */

const MAX_SAFE_LKR_CENTS = 9_000_000_000_000_00; // 90 trillion LKR in cents
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns today's calendar date in Sri Lanka (Asia/Colombo, UTC+05:30) as YYYY-MM-DD.
 */
export function getSriLankaToday(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

/**
 * Validates that a YYYY-MM-DD calendar date is syntactically valid and not in the future (Sri Lanka local date).
 */
export function validateTransactionDate(
  dateStr: string,
  options: { allowFuture?: boolean; todayOverride?: string } = {},
): { valid: boolean; error?: string } {
  if (!DATE_REGEX.test(dateStr)) {
    return { valid: false, error: 'Date must be in YYYY-MM-DD format.' };
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    return { valid: false, error: 'Invalid calendar date.' };
  }
  if (!options.allowFuture) {
    const today = options.todayOverride ?? getSriLankaToday();
    if (dateStr > today) {
      return {
        valid: false,
        error: `Transaction date (${dateStr}) cannot be in the future (Sri Lanka today: ${today}).`,
      };
    }
  }
  return { valid: true };
}

/**
 * Parses a decimal LKR amount (string or number) into exact integer cents.
 * Rejects more than 2 decimal places, NaN, Infinity, or out-of-range values.
 */
export function parseLkrToCents(
  input: string | number,
  options: { allowZero?: boolean; allowNegative?: boolean } = {},
): number {
  const raw = typeof input === 'number' ? input.toFixed(2) : String(input).trim().replace(/,/g, '');
  if (!raw) {
    throw new Error('Amount is required.');
  }
  const pattern = options.allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/;
  if (!pattern.test(raw)) {
    throw new Error('Amount must be a valid LKR value with up to two decimal places.');
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = (fracPart + '00').slice(0, 2);
  const cents = Number(wholePart) * 100 + Number(paddedFrac);
  if (!Number.isSafeInteger(cents) || cents > MAX_SAFE_LKR_CENTS) {
    throw new Error('Amount exceeds maximum supported limit.');
  }
  const signedCents = negative ? -cents : cents;
  if (!options.allowZero && !options.allowNegative && signedCents <= 0) {
    throw new Error('Amount must be greater than zero.');
  }
  if (!options.allowNegative && signedCents < 0) {
    throw new Error('Amount cannot be negative.');
  }
  return signedCents;
}

/**
 * Formats integer cents as Sri Lankan Rupees with exactly two decimal places (e.g., "LKR 12,500.50").
 */
export function formatLkr(cents: number, includeCurrency = true): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const formattedWhole = whole.toLocaleString('en-US');
  const prefix = includeCurrency ? 'LKR ' : '';
  return `${negative ? '-' : ''}${prefix}${formattedWhole}.${frac}`;
}

export function centsToNumber(cents: number): number {
  return Math.trunc(cents) / 100;
}

/**
 * Calculates item donation estimated total in integer cents from quantity and unit value cents.
 */
export function calculateItemTotalCents(quantity: number, estimatedUnitValueCents: number): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (!Number.isInteger(estimatedUnitValueCents) || estimatedUnitValueCents < 0) {
    throw new Error('Estimated unit value must be zero or positive.');
  }
  return Math.round(quantity * estimatedUnitValueCents);
}

/**
 * Computes an account's exact balance breakdown strictly from append-only ledger entries.
 * Reversal entries negate their original movement type automatically.
 */
export function computeAccountBalance(
  account: FinancialAccountRecord,
  allLedgerEntries: LedgerEntryRecord[],
  asOfDate?: string,
): AccountBalanceSummary {
  const entryById = new Map<string, LedgerEntryRecord>();
  for (const e of allLedgerEntries) {
    if (e.accountId === account.id) {
      entryById.set(e.id, e);
    }
  }

  let openingBalanceCents = 0;
  let ordinaryIncomeCents = 0;
  let cashDonationsCents = 0;
  let expensesCents = 0;
  let transfersInCents = 0;
  let transfersOutCents = 0;
  let adjustmentsCents = 0;
  let availableBalanceCents = 0;

  for (const entry of allLedgerEntries) {
    if (entry.accountId !== account.id) continue;
    if (asOfDate && entry.effectiveDate > asOfDate) continue;

    availableBalanceCents += entry.signedAmountCents;

    // Resolve effective movement category for reversal entries
    let effectiveType = entry.movementType;
    if (entry.movementType === 'REVERSAL' && entry.reversalOfEntryId) {
      const original = entryById.get(entry.reversalOfEntryId);
      if (original) {
        effectiveType = original.movementType;
      }
    }

    switch (effectiveType) {
      case 'OPENING_BALANCE':
        openingBalanceCents += entry.signedAmountCents;
        break;
      case 'INCOME':
        ordinaryIncomeCents += entry.signedAmountCents;
        break;
      case 'CASH_DONATION':
        cashDonationsCents += entry.signedAmountCents;
        break;
      case 'EXPENSE':
        // Expenses are negative in signedAmountCents; report positive magnitude
        expensesCents += -entry.signedAmountCents;
        break;
      case 'TRANSFER_IN':
        transfersInCents += entry.signedAmountCents;
        break;
      case 'TRANSFER_OUT':
        transfersOutCents += -entry.signedAmountCents;
        break;
      case 'ADJUSTMENT':
        adjustmentsCents += entry.signedAmountCents;
        break;
      default:
        break;
    }
  }

  return {
    accountId: account.id,
    accountName: account.name,
    accountType: account.type,
    bankName: account.bankName,
    maskedAccountIdentifier: account.maskedAccountIdentifier,
    status: account.status,
    openingBalanceCents,
    openingDate: account.openingDate,
    ordinaryIncomeCents,
    cashDonationsCents,
    expensesCents,
    transfersInCents,
    transfersOutCents,
    adjustmentsCents,
    availableBalanceCents,
  };
}

/**
 * Verifies that an account's daily running balance never becomes negative at any calendar date
 * across its entire ledger history (preventing backdated expenses/voids from creating negative historical periods).
 */
export function validateAccountChronologicalBalance(
  account: Pick<FinancialAccountRecord, 'id' | 'name'>,
  ledgerEntries: Pick<LedgerEntryRecord, 'accountId' | 'effectiveDate' | 'signedAmountCents'>[],
): { valid: boolean; failedDate?: string; failedBalanceCents?: number; error?: string } {
  const dailyNet = new Map<string, number>();
  for (const entry of ledgerEntries) {
    if (entry.accountId !== account.id) continue;
    dailyNet.set(entry.effectiveDate, (dailyNet.get(entry.effectiveDate) ?? 0) + entry.signedAmountCents);
  }
  const sortedDates = Array.from(dailyNet.keys()).sort((a, b) => a.localeCompare(b));
  let running = 0;
  for (const date of sortedDates) {
    running += dailyNet.get(date) ?? 0;
    if (running < 0) {
      return {
        valid: false,
        failedDate: date,
        failedBalanceCents: running,
        error: `Insufficient funds in ${account.name} on ${date} (projected balance: ${formatLkr(running)}).`,
      };
    }
  }
  return { valid: true };
}

/**
 * Computes project-lifetime budget performance from effective (POSTED) project expenses.
 */
export function computeProjectBudget(
  plannedBudgetCents: number,
  projectTransactions: FinancialTransactionRecord[],
): BudgetSummary {
  const actualExpensesCents = projectTransactions
    .filter((t) => t.status === 'POSTED' && t.type === 'EXPENSE')
    .reduce((sum, t) => sum + t.amountCents, 0);

  const remainingBudgetCents = plannedBudgetCents - actualExpensesCents;
  const overrunCents = remainingBudgetCents < 0 ? Math.abs(remainingBudgetCents) : 0;
  const isOverrun = overrunCents > 0;
  const utilizationPercent =
    plannedBudgetCents > 0
      ? Math.round((actualExpensesCents / plannedBudgetCents) * 10000) / 100
      : null;

  return {
    plannedBudgetCents,
    actualExpensesCents,
    remainingBudgetCents,
    utilizationPercent,
    overrunCents,
    isOverrun,
  };
}

/**
 * Generates a complete, auditable Project Summary Report for any date range (or all-time).
 * - Opening balance is calculated strictly as of the start of the period.
 * - Closing balance is calculated strictly as of the end of the period.
 * - Cash donations are counted strictly once in totalCashIncomeCents.
 * - Transfers never inflate income or expenses.
 * - Item donations never affect cash balances.
 * - Budget utilization is always project-lifetime.
 */
export function buildProjectSummaryReport(params: {
  organizationName: string;
  project: ProjectRecord;
  accounts: FinancialAccountRecord[];
  ledgerEntries: LedgerEntryRecord[];
  transactions: FinancialTransactionRecord[];
  itemDonations: ItemDonationRecord[];
  categories: TransactionCategoryRecord[];
  donors: DonorRecord[];
  users: UserRecord[];
  periodStart: string | null;
  periodEnd: string | null;
  periodLabel: string;
}): ProjectSummaryReport {
  const {
    organizationName,
    project,
    accounts,
    ledgerEntries,
    transactions,
    itemDonations,
    categories,
    donors,
    users,
    periodStart,
    periodEnd,
    periodLabel,
  } = params;

  const projectAccounts = accounts.filter((a) => a.projectId === project.id);
  const projectLedger = ledgerEntries.filter((l) => l.projectId === project.id);
  const projectTxAll = transactions.filter((t) => t.projectId === project.id);
  const projectItemsAll = itemDonations.filter((i) => i.projectId === project.id);

  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));
  const accountMap = new Map(projectAccounts.map((a) => [a.id, a]));
  const donorMap = new Map(donors.map((d) => [d.id, d]));
  const userMap = new Map(users.map((u) => [u.id, u.name]));
  const ledgerById = new Map(projectLedger.map((e) => [e.id, e]));

  const inPeriod = (dateStr: string): boolean => {
    if (periodStart && dateStr < periodStart) return false;
    if (periodEnd && dateStr > periodEnd) return false;
    return true;
  };

  // Account-by-account historical opening, period movement, and closing calculations
  const accountBalances = projectAccounts.map((acc) => {
    const entries = projectLedger.filter((e) => e.accountId === acc.id);

    let openingAtStart = 0;
    let newOpeningInPeriod = 0;
    let incomeCents = 0;
    let cashDonationsCents = 0;
    let expensesCents = 0;
    let transfersInCents = 0;
    let transfersOutCents = 0;
    let adjustmentsCents = 0;
    let closingAtEnd = 0;

    for (const entry of entries) {
      if (periodEnd && entry.effectiveDate > periodEnd) continue;

      closingAtEnd += entry.signedAmountCents;

      let effectiveType = entry.movementType;
      if (entry.movementType === 'REVERSAL' && entry.reversalOfEntryId) {
        const orig = ledgerById.get(entry.reversalOfEntryId);
        if (orig) effectiveType = orig.movementType;
      }

      // Opening balances on or before periodStart belong to period opening balance.
      // Operational movements strictly before periodStart belong to period opening balance.
      const isBeforeStart = periodStart
        ? effectiveType === 'OPENING_BALANCE'
          ? entry.effectiveDate <= periodStart
          : entry.effectiveDate < periodStart
        : effectiveType === 'OPENING_BALANCE';

      if (isBeforeStart) {
        openingAtStart += entry.signedAmountCents;
        continue;
      }

      // Inside the reporting period
      switch (effectiveType) {
        case 'OPENING_BALANCE':
          newOpeningInPeriod += entry.signedAmountCents;
          break;
        case 'INCOME':
          incomeCents += entry.signedAmountCents;
          break;
        case 'CASH_DONATION':
          cashDonationsCents += entry.signedAmountCents;
          break;
        case 'EXPENSE':
          expensesCents += -entry.signedAmountCents;
          break;
        case 'TRANSFER_IN':
          transfersInCents += entry.signedAmountCents;
          break;
        case 'TRANSFER_OUT':
          transfersOutCents += -entry.signedAmountCents;
          break;
        case 'ADJUSTMENT':
          adjustmentsCents += entry.signedAmountCents;
          break;
        default:
          break;
      }
    }

    return {
      accountId: acc.id,
      accountName: acc.name,
      accountType: acc.type,
      maskedAccountIdentifier: acc.maskedAccountIdentifier,
      status: acc.status,
      openingBalanceAtPeriodStartCents: openingAtStart,
      newOpeningInPeriodCents: newOpeningInPeriod,
      incomeCents,
      cashDonationsCents,
      expensesCents,
      transfersInCents,
      transfersOutCents,
      adjustmentsCents,
      closingBalanceAtPeriodEndCents: closingAtEnd,
    };
  });

  const openingBalanceAtPeriodStartCents = accountBalances.reduce(
    (s, a) => s + a.openingBalanceAtPeriodStartCents,
    0,
  );
  const newAccountOpeningsInPeriodCents = accountBalances.reduce(
    (s, a) => s + a.newOpeningInPeriodCents,
    0,
  );
  const ordinaryIncomeCents = accountBalances.reduce((s, a) => s + a.incomeCents, 0);
  const cashDonationsCents = accountBalances.reduce((s, a) => s + a.cashDonationsCents, 0);
  const totalCashIncomeCents = ordinaryIncomeCents + cashDonationsCents;
  const totalExpensesCents = accountBalances.reduce((s, a) => s + a.expensesCents, 0);
  const adjustmentsInPeriodCents = accountBalances.reduce((s, a) => s + a.adjustmentsCents, 0);
  const netExternalCashMovementCents = totalCashIncomeCents - totalExpensesCents;
  const closingBalanceAtPeriodEndCents = accountBalances.reduce(
    (s, a) => s + a.closingBalanceAtPeriodEndCents,
    0,
  );

  const totalCashAccountsClosingCents = accountBalances
    .filter((a) => a.accountType === 'CASH')
    .reduce((s, a) => s + a.closingBalanceAtPeriodEndCents, 0);
  const totalBankAccountsClosingCents = accountBalances
    .filter((a) => a.accountType === 'BANK')
    .reduce((s, a) => s + a.closingBalanceAtPeriodEndCents, 0);

  const lifetimeBudget = computeProjectBudget(project.plannedBudgetCents, projectTxAll);

  // Filter period transactions for breakdowns and detailed table
  const periodTxAll = projectTxAll
    .filter((t) => inPeriod(t.transactionDate))
    .sort((a, b) => (a.transactionDate < b.transactionDate ? 1 : a.transactionDate > b.transactionDate ? -1 : b.createdAt.localeCompare(a.createdAt)));
  const periodTxPosted = periodTxAll.filter((t) => t.status === 'POSTED');

  // Income by category (ordinary categories + distinct Cash Donations row)
  const incomeCatMap = new Map<string, { amountCents: number; count: number; isCashDonation?: boolean }>();
  for (const tx of periodTxPosted) {
    if (tx.type === 'INCOME') {
      const name = (tx.categoryId && categoryMap.get(tx.categoryId)) || 'Other Income';
      const prev = incomeCatMap.get(name) ?? { amountCents: 0, count: 0 };
      prev.amountCents += tx.amountCents;
      prev.count += 1;
      incomeCatMap.set(name, prev);
    } else if (tx.type === 'CASH_DONATION') {
      const key = 'Cash Donations';
      const prev = incomeCatMap.get(key) ?? { amountCents: 0, count: 0, isCashDonation: true };
      prev.amountCents += tx.amountCents;
      prev.count += 1;
      incomeCatMap.set(key, prev);
    }
  }
  const incomeByCategory = Array.from(incomeCatMap.entries())
    .map(([categoryName, data]) => ({ categoryName, ...data }))
    .sort((a, b) => b.amountCents - a.amountCents);

  const incomeByAccount = accountBalances
    .map((a) => ({
      accountId: a.accountId,
      accountName: a.accountName,
      amountCents: a.incomeCents + a.cashDonationsCents,
    }))
    .filter((a) => a.amountCents > 0);

  // Expense by category
  const expenseCatMap = new Map<string, { amountCents: number; count: number }>();
  for (const tx of periodTxPosted) {
    if (tx.type !== 'EXPENSE') continue;
    const name = (tx.categoryId && categoryMap.get(tx.categoryId)) || 'Other Expenses';
    const prev = expenseCatMap.get(name) ?? { amountCents: 0, count: 0 };
    prev.amountCents += tx.amountCents;
    prev.count += 1;
    expenseCatMap.set(name, prev);
  }
  const expenseByCategory = Array.from(expenseCatMap.entries())
    .map(([categoryName, data]) => ({
      categoryName,
      amountCents: data.amountCents,
      count: data.count,
      sharePercent:
        totalExpensesCents > 0
          ? Math.round((data.amountCents / totalExpensesCents) * 10000) / 100
          : 0,
    }))
    .sort((a, b) => b.amountCents - a.amountCents);

  // Monthly trend
  const monthMap = new Map<
    string,
    { ordinaryIncomeCents: number; cashDonationsCents: number; expensesCents: number }
  >();
  for (const tx of periodTxPosted) {
    const month = tx.transactionDate.slice(0, 7);
    const bucket = monthMap.get(month) ?? {
      ordinaryIncomeCents: 0,
      cashDonationsCents: 0,
      expensesCents: 0,
    };
    if (tx.type === 'INCOME') bucket.ordinaryIncomeCents += tx.amountCents;
    if (tx.type === 'CASH_DONATION') bucket.cashDonationsCents += tx.amountCents;
    if (tx.type === 'EXPENSE') bucket.expensesCents += tx.amountCents;
    monthMap.set(month, bucket);
  }
  const monthlyTrend = Array.from(monthMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, d]) => ({
      month,
      ordinaryIncomeCents: d.ordinaryIncomeCents,
      cashDonationsCents: d.cashDonationsCents,
      totalIncomeCents: d.ordinaryIncomeCents + d.cashDonationsCents,
      expensesCents: d.expensesCents,
      netCents: d.ordinaryIncomeCents + d.cashDonationsCents - d.expensesCents,
    }));

  // Donation analysis (Cash + Non-Cash Item donations, without exposing donor private emails/phones)
  const periodCashDonations = periodTxPosted.filter((t) => t.type === 'CASH_DONATION');
  const periodItems = projectItemsAll.filter(
    (i) => i.status === 'POSTED' && inPeriod(i.donationDate),
  );

  const itemsBreakdownMap = new Map<
    string,
    { itemName: string; unit: string; totalQuantity: number; estimatedTotalCents: number; count: number }
  >();
  for (const item of periodItems) {
    const key = `${item.itemName.trim().toLowerCase()}__${item.unit.trim().toLowerCase()}`;
    const prev = itemsBreakdownMap.get(key) ?? {
      itemName: item.itemName,
      unit: item.unit,
      totalQuantity: 0,
      estimatedTotalCents: 0,
      count: 0,
    };
    prev.totalQuantity += item.quantity;
    prev.estimatedTotalCents += item.estimatedTotalValueCents;
    prev.count += 1;
    itemsBreakdownMap.set(key, prev);
  }

  const donorContribMap = new Map<
    string,
    { donorName: string; donorType: string; cashTotalCents: number; itemEstimatedTotalCents: number; donationCount: number }
  >();

  for (const cd of periodCashDonations) {
    const key = cd.isAnonymous || !cd.donorId ? '__anonymous__' : cd.donorId;
    const donor = cd.donorId ? donorMap.get(cd.donorId) : undefined;
    const prev = donorContribMap.get(key) ?? {
      donorName: key === '__anonymous__' ? 'Anonymous Donor' : donor?.name ?? 'Unknown Donor',
      donorType: key === '__anonymous__' ? 'ANONYMOUS' : donor?.type ?? 'INDIVIDUAL',
      cashTotalCents: 0,
      itemEstimatedTotalCents: 0,
      donationCount: 0,
    };
    prev.cashTotalCents += cd.amountCents;
    prev.donationCount += 1;
    donorContribMap.set(key, prev);
  }

  for (const item of periodItems) {
    const key = item.isAnonymous || !item.donorId ? '__anonymous__' : item.donorId;
    const donor = item.donorId ? donorMap.get(item.donorId) : undefined;
    const prev = donorContribMap.get(key) ?? {
      donorName: key === '__anonymous__' ? 'Anonymous Donor' : donor?.name ?? 'Unknown Donor',
      donorType: key === '__anonymous__' ? 'ANONYMOUS' : donor?.type ?? 'INDIVIDUAL',
      cashTotalCents: 0,
      itemEstimatedTotalCents: 0,
      donationCount: 0,
    };
    prev.itemEstimatedTotalCents += item.estimatedTotalValueCents;
    prev.donationCount += 1;
    donorContribMap.set(key, prev);
  }

  const totalItemDonationEstimatedCents = periodItems.reduce(
    (sum, i) => sum + i.estimatedTotalValueCents,
    0,
  );

  return {
    organizationName,
    generatedAt: new Date().toISOString(),
    periodStart,
    periodEnd,
    periodLabel,
    project: {
      id: project.id,
      code: project.code,
      name: project.name,
      description: project.description,
      location: project.location,
      status: project.status,
      startDate: project.startDate,
      endDate: project.endDate,
    },
    financialOverview: {
      openingBalanceAtPeriodStartCents,
      newAccountOpeningsInPeriodCents,
      ordinaryIncomeCents,
      cashDonationsCents,
      totalCashIncomeCents,
      totalExpensesCents,
      netExternalCashMovementCents,
      adjustmentsInPeriodCents,
      closingBalanceAtPeriodEndCents,
      lifetimeBudget,
    },
    accountBalances,
    totalCashAccountsClosingCents,
    totalBankAccountsClosingCents,
    incomeByCategory,
    incomeByAccount,
    expenseByCategory,
    monthlyTrend,
    donations: {
      totalCashDonationCents: cashDonationsCents,
      cashDonationCount: periodCashDonations.length,
      itemDonationCount: periodItems.length,
      totalItemDonationEstimatedCents,
      itemsBreakdown: Array.from(itemsBreakdownMap.values()).sort(
        (a, b) => b.estimatedTotalCents - a.estimatedTotalCents,
      ),
      donorContributions: Array.from(donorContribMap.values()).sort(
        (a, b) =>
          b.cashTotalCents + b.itemEstimatedTotalCents - (a.cashTotalCents + a.itemEstimatedTotalCents),
      ),
    },
    transactions: periodTxAll.map((tx) => ({
      id: tx.id,
      date: tx.transactionDate,
      referenceNumber: tx.referenceNumber,
      type: tx.type,
      categoryName:
        tx.type === 'CASH_DONATION'
          ? 'Cash Donation'
          : (tx.categoryId && categoryMap.get(tx.categoryId)) || 'General',
      description: tx.description,
      accountName: accountMap.get(tx.accountId)?.name ?? 'Unknown Account',
      amountCents: tx.amountCents,
      status: tx.status,
      createdByName: userMap.get(tx.createdBy) ?? 'Unknown',
    })),
  };
}
