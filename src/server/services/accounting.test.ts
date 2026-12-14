import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectSummaryReport,
  calculateItemTotalCents,
  computeAccountBalance,
  computeProjectBudget,
  formatLkr,
  parseLkrToCents,
  validateAccountChronologicalBalance,
  validateTransactionDate,
} from './accounting.js';
import type {
  DonorRecord,
  FinancialAccountRecord,
  FinancialTransactionRecord,
  ItemDonationRecord,
  LedgerEntryRecord,
  ProjectRecord,
  TransactionCategoryRecord,
  UserRecord,
} from '../../shared/types.js';

test('parseLkrToCents parses exact decimal values without float precision drift', () => {
  assert.equal(parseLkrToCents('12500.50'), 1250050);
  assert.equal(parseLkrToCents('0.10'), 10);
  assert.equal(parseLkrToCents('1,000,000.99'), 100000099);
  assert.equal(parseLkrToCents(19.99), 1999);
  assert.throws(() => parseLkrToCents('12.345'));
  assert.throws(() => parseLkrToCents('0'));
  assert.throws(() => parseLkrToCents('-10'));
  assert.equal(parseLkrToCents('0', { allowZero: true }), 0);
  assert.equal(parseLkrToCents('-250.25', { allowNegative: true }), -25025);
});

test('formatLkr formats Sri Lankan Rupees with two decimal places consistently', () => {
  assert.equal(formatLkr(1250050), 'LKR 12,500.50');
  assert.equal(formatLkr(0), 'LKR 0.00');
  assert.equal(formatLkr(-450000), '-LKR 4,500.00');
});

test('validateTransactionDate rejects invalid and future Sri Lanka dates', () => {
  assert.equal(validateTransactionDate('2026-11-22', { todayOverride: '2026-11-22' }).valid, true);
  assert.equal(validateTransactionDate('2026-11-23', { todayOverride: '2026-11-22' }).valid, false);
  assert.equal(validateTransactionDate('2026-02-30', { todayOverride: '2026-11-22' }).valid, false);
});

test('calculateItemTotalCents multiplies quantity by estimated unit value accurately', () => {
  assert.equal(calculateItemTotalCents(20, 250000), 5000000); // 20 school bags @ LKR 2,500.00
  assert.equal(calculateItemTotalCents(100, 22000), 2200000); // 100 kg rice @ LKR 220.00
});

test('account balance, cash donation non-double-counting, transfers, void reversals, and historical report accuracy', () => {
  const project: ProjectRecord = {
    id: 'prj_1',
    code: 'SCH-2026',
    name: 'School Supplies Drive',
    description: 'Annual community school supplies support',
    location: 'Kandy',
    startDate: '2026-01-01',
    status: 'ACTIVE',
    plannedBudgetCents: 10000000, // LKR 100,000.00
    createdBy: 'usr_super',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const cashAcc: FinancialAccountRecord = {
    id: 'acc_cash',
    projectId: 'prj_1',
    name: 'Main Cash Account',
    type: 'CASH',
    openingBalanceCents: 5000000, // LKR 50,000.00
    openingDate: '2026-01-01',
    status: 'ACTIVE',
    createdBy: 'usr_super',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const bankAcc: FinancialAccountRecord = {
    id: 'acc_bank',
    projectId: 'prj_1',
    name: 'Bank Account 01',
    type: 'BANK',
    bankName: 'Bank of Ceylon',
    maskedAccountIdentifier: '****4321',
    openingBalanceCents: 2000000, // LKR 20,000.00
    openingDate: '2026-01-01',
    status: 'ACTIVE',
    createdBy: 'usr_super',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const categories: TransactionCategoryRecord[] = [
    { id: 'cat_inc', projectId: null, name: 'Fundraising', type: 'INCOME', active: true, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'cat_exp', projectId: null, name: 'Materials', type: 'EXPENSE', active: true, createdAt: '2026-01-01T00:00:00Z' },
  ];

  const donors: DonorRecord[] = [
    {
      id: 'don_1',
      projectId: 'prj_1',
      name: 'Nimal Perera',
      type: 'INDIVIDUAL',
      email: 'nimal@private.lk',
      phone: '0771234567',
      createdBy: 'usr_user',
      createdAt: '2026-01-10T00:00:00Z',
      updatedAt: '2026-01-10T00:00:00Z',
    },
  ];

  const users: UserRecord[] = [
    {
      id: 'usr_super',
      name: 'Super Admin',
      email: 'super@org.lk',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
      preferredLanguage: 'en',
      passwordHash: 'x',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'usr_user',
      name: 'Volunteer',
      email: 'vol@org.lk',
      role: 'USER',
      status: 'ACTIVE',
      preferredLanguage: 'en',
      passwordHash: 'x',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];

  // Jan events: Opening balances (50k cash + 20k bank = 70k), Jan 15 income (+10k cash)
  // Feb events: Feb 05 cash donation (+15k bank), Feb 10 expense (-30k cash),
  //             Feb 12 voided expense (-5k cash reversed +5k), Feb 15 transfer (10k cash -> bank)
  // Mar events: Mar 01 expense (-80k bank -> triggers lifetime budget overrun of 10k over 100k budget)
  const transactions: FinancialTransactionRecord[] = [
    {
      id: 'tx_1',
      projectId: 'prj_1',
      type: 'INCOME',
      categoryId: 'cat_inc',
      amountCents: 1000000,
      transactionDate: '2026-01-15',
      description: 'January fundraiser',
      status: 'POSTED',
      accountId: 'acc_cash',
      referenceNumber: 'INC-1',
      revisionCount: 0,
      createdBy: 'usr_user',
      createdAt: '2026-01-15T10:00:00Z',
      updatedAt: '2026-01-15T10:00:00Z',
    },
    {
      id: 'tx_2',
      projectId: 'prj_1',
      type: 'CASH_DONATION',
      amountCents: 1500000,
      transactionDate: '2026-02-05',
      description: 'Donor cash gift',
      status: 'POSTED',
      accountId: 'acc_bank',
      referenceNumber: 'CDN-1',
      donorId: 'don_1',
      isAnonymous: false,
      revisionCount: 0,
      createdBy: 'usr_user',
      createdAt: '2026-02-05T10:00:00Z',
      updatedAt: '2026-02-05T10:00:00Z',
    },
    {
      id: 'tx_3',
      projectId: 'prj_1',
      type: 'EXPENSE',
      categoryId: 'cat_exp',
      amountCents: 3000000,
      transactionDate: '2026-02-10',
      description: 'Exercise books',
      status: 'POSTED',
      accountId: 'acc_cash',
      referenceNumber: 'EXP-1',
      revisionCount: 0,
      createdBy: 'usr_user',
      createdAt: '2026-02-10T10:00:00Z',
      updatedAt: '2026-02-10T10:00:00Z',
    },
    {
      id: 'tx_4',
      projectId: 'prj_1',
      type: 'EXPENSE',
      categoryId: 'cat_exp',
      amountCents: 500000,
      transactionDate: '2026-02-12',
      description: 'Duplicate entry voided',
      status: 'VOIDED',
      accountId: 'acc_cash',
      referenceNumber: 'EXP-2',
      revisionCount: 0,
      createdBy: 'usr_user',
      createdAt: '2026-02-12T10:00:00Z',
      updatedAt: '2026-02-12T11:00:00Z',
      voidedBy: 'usr_user',
      voidedAt: '2026-02-12T11:00:00Z',
      voidReason: 'Entered twice',
    },
    {
      id: 'tx_5',
      projectId: 'prj_1',
      type: 'EXPENSE',
      categoryId: 'cat_exp',
      amountCents: 8000000,
      transactionDate: '2026-03-01',
      description: 'March computer lab desks',
      status: 'POSTED',
      accountId: 'acc_bank',
      referenceNumber: 'EXP-3',
      revisionCount: 0,
      createdBy: 'usr_super',
      createdAt: '2026-03-01T10:00:00Z',
      updatedAt: '2026-03-01T10:00:00Z',
    },
  ];

  const ledgerEntries: LedgerEntryRecord[] = [
    { id: 'le_1', projectId: 'prj_1', accountId: 'acc_cash', movementType: 'OPENING_BALANCE', signedAmountCents: 5000000, effectiveDate: '2026-01-01', description: 'Opening', createdBy: 'usr_super', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'le_2', projectId: 'prj_1', accountId: 'acc_bank', movementType: 'OPENING_BALANCE', signedAmountCents: 2000000, effectiveDate: '2026-01-01', description: 'Opening', createdBy: 'usr_super', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'le_3', transactionId: 'tx_1', projectId: 'prj_1', accountId: 'acc_cash', movementType: 'INCOME', signedAmountCents: 1000000, effectiveDate: '2026-01-15', description: 'Income', createdBy: 'usr_user', createdAt: '2026-01-15T10:00:00Z' },
    { id: 'le_4', transactionId: 'tx_2', projectId: 'prj_1', accountId: 'acc_bank', movementType: 'CASH_DONATION', signedAmountCents: 1500000, effectiveDate: '2026-02-05', description: 'Cash donation', createdBy: 'usr_user', createdAt: '2026-02-05T10:00:00Z' },
    { id: 'le_5', transactionId: 'tx_3', projectId: 'prj_1', accountId: 'acc_cash', movementType: 'EXPENSE', signedAmountCents: -3000000, effectiveDate: '2026-02-10', description: 'Expense', createdBy: 'usr_user', createdAt: '2026-02-10T10:00:00Z' },
    { id: 'le_6', transactionId: 'tx_4', projectId: 'prj_1', accountId: 'acc_cash', movementType: 'EXPENSE', signedAmountCents: -500000, effectiveDate: '2026-02-12', description: 'Voided expense', createdBy: 'usr_user', createdAt: '2026-02-12T10:00:00Z' },
    { id: 'le_7', transactionId: 'tx_4', projectId: 'prj_1', accountId: 'acc_cash', movementType: 'REVERSAL', signedAmountCents: 500000, effectiveDate: '2026-02-12', description: 'Reversal', createdBy: 'usr_user', createdAt: '2026-02-12T11:00:00Z', reversalOfEntryId: 'le_6' },
    { id: 'le_8', transferId: 'trf_1', projectId: 'prj_1', accountId: 'acc_cash', movementType: 'TRANSFER_OUT', signedAmountCents: -1000000, effectiveDate: '2026-02-15', description: 'Transfer to bank', createdBy: 'usr_super', createdAt: '2026-02-15T10:00:00Z' },
    { id: 'le_9', transferId: 'trf_1', projectId: 'prj_1', accountId: 'acc_bank', movementType: 'TRANSFER_IN', signedAmountCents: 1000000, effectiveDate: '2026-02-15', description: 'Transfer from cash', createdBy: 'usr_super', createdAt: '2026-02-15T10:00:00Z' },
    { id: 'le_10', transactionId: 'tx_5', projectId: 'prj_1', accountId: 'acc_bank', movementType: 'EXPENSE', signedAmountCents: -8000000, effectiveDate: '2026-03-01', description: 'March expense', createdBy: 'usr_super', createdAt: '2026-03-01T10:00:00Z' },
  ];

  // Item donation: 20 school bags @ LKR 2,500 = LKR 50,000 non-cash
  const itemDonations: ItemDonationRecord[] = [
    {
      id: 'item_1',
      projectId: 'prj_1',
      referenceNumber: 'IDN-1',
      donorId: 'don_1',
      isAnonymous: false,
      donationDate: '2026-02-20',
      itemName: 'School Bags',
      description: 'Canvas backpacks',
      quantity: 20,
      unit: 'bags',
      estimatedUnitValueCents: 250000,
      estimatedTotalValueCents: 5000000,
      status: 'POSTED',
      createdBy: 'usr_user',
      createdAt: '2026-02-20T10:00:00Z',
      updatedAt: '2026-02-20T10:00:00Z',
    },
  ];

  // Check current balances as of end of February (before March expense!)
  const cashBalFeb = computeAccountBalance(cashAcc, ledgerEntries, '2026-02-28');
  const bankBalFeb = computeAccountBalance(bankAcc, ledgerEntries, '2026-02-28');
  // Cash: 50k opening + 10k income - 30k expense - 10k transfer out = 20k
  assert.equal(cashBalFeb.availableBalanceCents, 2000000);
  // Bank: 20k opening + 15k cash donation + 10k transfer in = 45k
  assert.equal(bankBalFeb.availableBalanceCents, 4500000);
  // Voided expense excluded from effective expenses
  assert.equal(cashBalFeb.expensesCents, 3000000);

  // Build historical report specifically for February 2026
  const febReport = buildProjectSummaryReport({
    organizationName: 'Lanka Community Trust',
    project,
    accounts: [cashAcc, bankAcc],
    ledgerEntries,
    transactions,
    itemDonations,
    categories,
    donors,
    users,
    periodStart: '2026-02-01',
    periodEnd: '2026-02-28',
    periodLabel: 'February 2026',
  });

  // Opening as of Feb 1 = 50k + 20k + 10k (Jan income) = 80k
  assert.equal(febReport.financialOverview.openingBalanceAtPeriodStartCents, 8000000);
  // Feb ordinary income = 0, Feb cash donations = 15k -> total cash income = 15k (NOT 30k!)
  assert.equal(febReport.financialOverview.ordinaryIncomeCents, 0);
  assert.equal(febReport.financialOverview.cashDonationsCents, 1500000);
  assert.equal(febReport.financialOverview.totalCashIncomeCents, 1500000);
  // Feb expenses = 30k (voided 5k excluded, March 80k excluded, transfer 10k excluded)
  assert.equal(febReport.financialOverview.totalExpensesCents, 3000000);
  // Closing as of Feb 28 = 80k + 15k - 30k = 65k (20k cash + 45k bank; unaffected by March 80k expense or 50k item donation!)
  assert.equal(febReport.financialOverview.closingBalanceAtPeriodEndCents, 6500000);
  assert.equal(febReport.totalCashAccountsClosingCents, 2000000);
  assert.equal(febReport.totalBankAccountsClosingCents, 4500000);
  // Non-cash item donations tracked separately
  assert.equal(febReport.donations.totalItemDonationEstimatedCents, 5000000);
  assert.equal(febReport.donations.itemDonationCount, 1);

  // Project-lifetime budget includes Feb 30k + Mar 80k = 110k against 100k planned -> 10k overrun, 110% utilization
  const budget = computeProjectBudget(project.plannedBudgetCents, transactions);
  assert.equal(budget.actualExpensesCents, 11000000);
  assert.equal(budget.remainingBudgetCents, -1000000);
  assert.equal(budget.overrunCents, 1000000);
  assert.equal(budget.isOverrun, true);
  assert.equal(budget.utilizationPercent, 110);
});

test('validateAccountChronologicalBalance rejects backdated outflows that create negative intermediate balances', () => {
  const acc = { id: 'acc_1', name: 'Main Cash Account' };
  const validHistory = [
    { accountId: 'acc_1', effectiveDate: '2026-02-01', signedAmountCents: 100000 },
    { accountId: 'acc_1', effectiveDate: '2026-02-01', signedAmountCents: -80000 }, // same day inflow + outflow OK
  ];
  assert.equal(validateAccountChronologicalBalance(acc, validHistory).valid, true);

  const backdatedNegative = [
    { accountId: 'acc_1', effectiveDate: '2026-02-02', signedAmountCents: -50000 },
    { accountId: 'acc_1', effectiveDate: '2026-02-10', signedAmountCents: 100000 },
  ];
  const check = validateAccountChronologicalBalance(acc, backdatedNegative);
  assert.equal(check.valid, false);
  assert.equal(check.failedDate, '2026-02-02');
});
