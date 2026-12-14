export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'USER';
export type UserStatus = 'ACTIVE' | 'INACTIVE';
export type Language = 'en' | 'si' | 'ta';

export type ProjectStatus = 'ACTIVE' | 'COMPLETED' | 'ARCHIVED';
export type AccountType = 'CASH' | 'BANK';
export type AccountStatus = 'ACTIVE' | 'INACTIVE';

export type CategoryType = 'INCOME' | 'EXPENSE';
export type TransactionType = 'INCOME' | 'EXPENSE' | 'CASH_DONATION';
export type TransactionStatus = 'POSTED' | 'VOIDED';

export type LedgerMovementType =
  | 'OPENING_BALANCE'
  | 'INCOME'
  | 'CASH_DONATION'
  | 'EXPENSE'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'ADJUSTMENT'
  | 'REVERSAL';

export type DonorType = 'INDIVIDUAL' | 'ORGANIZATION';

export interface UserRecord {
  id: string;
  firebaseUid?: string | null;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  status: UserStatus;
  preferredLanguage: Language;
  passwordHash: string;
  passwordChangedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string | null;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  status: UserStatus;
  preferredLanguage: Language;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string | null;
  assignedProjectIds?: string[];
}

export interface ProjectRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  location?: string;
  startDate: string; // YYYY-MM-DD (Sri Lanka calendar date)
  endDate?: string | null;
  status: ProjectStatus;
  plannedBudgetCents: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMembershipRecord {
  id: string;
  projectId: string;
  userId: string;
  createdAt: string;
}

export interface FinancialAccountRecord {
  id: string;
  projectId: string;
  name: string;
  type: AccountType;
  bankName?: string;
  maskedAccountIdentifier?: string;
  openingBalanceCents: number;
  openingDate: string; // YYYY-MM-DD
  status: AccountStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionCategoryRecord {
  id: string;
  projectId: string | null; // null = organization-wide default category
  name: string;
  type: CategoryType;
  active: boolean;
  createdAt: string;
}

export interface FinancialTransactionRecord {
  id: string;
  projectId: string;
  type: TransactionType;
  categoryId?: string | null;
  amountCents: number;
  transactionDate: string; // YYYY-MM-DD (Sri Lanka local date)
  description: string;
  status: TransactionStatus;
  accountId: string;
  referenceNumber: string;
  payerOrPayee?: string;
  paymentReference?: string;
  notes?: string;
  donorId?: string | null;
  isAnonymous?: boolean;
  purpose?: string;
  revisionCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  voidedBy?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
}

export interface TransactionRevisionRecord {
  id: string;
  transactionId: string;
  projectId: string;
  revisionNumber: number;
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  reason: string;
  editedBy: string;
  createdAt: string;
}

export interface LedgerEntryRecord {
  id: string;
  transactionId?: string | null;
  transferId?: string | null;
  projectId: string;
  accountId: string;
  movementType: LedgerMovementType;
  signedAmountCents: number; // Positive for inflows, negative for outflows
  effectiveDate: string; // YYYY-MM-DD
  description: string;
  createdBy: string;
  createdAt: string;
  reversalOfEntryId?: string | null;
}

export interface TransferRecord {
  id: string;
  projectId: string;
  sourceAccountId: string;
  destinationAccountId: string;
  amountCents: number;
  transferDate: string; // YYYY-MM-DD
  referenceNumber: string;
  supportingReference?: string;
  description: string;
  status: TransactionStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  voidedBy?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
}

export interface DonorRecord {
  id: string;
  projectId: string;
  name: string;
  type: DonorType;
  email?: string;
  phone?: string;
  address?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CashDonationRecord {
  id: string;
  projectId: string;
  transactionId: string;
  donorId?: string | null;
  isAnonymous: boolean;
  amountCents: number;
  donationDate: string; // YYYY-MM-DD
  purpose?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface ItemDonationRecord {
  id: string;
  projectId: string;
  referenceNumber: string;
  donorId?: string | null;
  isAnonymous: boolean;
  donationDate: string; // YYYY-MM-DD
  itemName: string;
  description: string;
  quantity: number;
  unit: string;
  estimatedUnitValueCents: number;
  estimatedTotalValueCents: number;
  notes?: string;
  status: TransactionStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  voidedBy?: string | null;
  voidedAt?: string | null;
  voidReason?: string | null;
}

export interface AttachmentRecord {
  id: string;
  projectId: string;
  entityType: 'TRANSACTION' | 'ITEM_DONATION' | 'TRANSFER';
  entityId: string;
  originalFilename: string;
  contentType: string;
  fileSize: number;
  dataBase64: string;
  uploadedBy: string;
  createdAt: string;
}

export type AttachmentMeta = Omit<AttachmentRecord, 'dataBase64'>;

export interface AuditLogRecord {
  id: string;
  projectId?: string | null;
  actorUserId: string;
  actorName?: string;
  entityType: string;
  entityId: string;
  action: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  reason?: string | null;
  createdAt: string;
}

export interface AppSettingsRecord {
  id: 'default';
  organizationName: string;
  organizationSubtitle: string;
  defaultCurrency: 'LKR';
  defaultLanguage: Language;
  timezone: 'Asia/Colombo';
  receiptMaxSizeMb: number;
  updatedBy?: string | null;
  updatedAt: string;
}

export interface IdempotencyRecord {
  id: string;
  userId: string;
  endpoint: string;
  key: string;
  statusCode: number;
  responseBody: unknown;
  createdAt: string;
}

export interface PasswordResetTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt?: string | null;
  createdAt: string;
}

export interface AccountBalanceSummary {
  accountId: string;
  accountName: string;
  accountType: AccountType;
  bankName?: string;
  maskedAccountIdentifier?: string;
  status: AccountStatus;
  openingBalanceCents: number;
  openingDate: string;
  ordinaryIncomeCents: number;
  cashDonationsCents: number;
  expensesCents: number;
  transfersInCents: number;
  transfersOutCents: number;
  adjustmentsCents: number;
  availableBalanceCents: number;
}

export interface BudgetSummary {
  plannedBudgetCents: number;
  actualExpensesCents: number;
  remainingBudgetCents: number;
  utilizationPercent: number | null; // null when plannedBudgetCents === 0
  overrunCents: number;
  isOverrun: boolean;
}

export interface ProjectSummaryReport {
  organizationName: string;
  generatedAt: string;
  periodStart: string | null;
  periodEnd: string | null;
  periodLabel: string;
  project: {
    id: string;
    code: string;
    name: string;
    description: string;
    location?: string;
    status: ProjectStatus;
    startDate: string;
    endDate?: string | null;
  };
  financialOverview: {
    openingBalanceAtPeriodStartCents: number;
    newAccountOpeningsInPeriodCents: number;
    ordinaryIncomeCents: number;
    cashDonationsCents: number;
    totalCashIncomeCents: number; // ordinaryIncome + cashDonations (never double-counted)
    totalExpensesCents: number;
    netExternalCashMovementCents: number; // totalCashIncome - totalExpenses
    adjustmentsInPeriodCents: number;
    closingBalanceAtPeriodEndCents: number;
    lifetimeBudget: BudgetSummary;
  };
  accountBalances: Array<{
    accountId: string;
    accountName: string;
    accountType: AccountType;
    maskedAccountIdentifier?: string;
    status: AccountStatus;
    openingBalanceAtPeriodStartCents: number;
    newOpeningInPeriodCents: number;
    incomeCents: number;
    cashDonationsCents: number;
    expensesCents: number;
    transfersInCents: number;
    transfersOutCents: number;
    adjustmentsCents: number;
    closingBalanceAtPeriodEndCents: number;
  }>;
  totalCashAccountsClosingCents: number;
  totalBankAccountsClosingCents: number;
  incomeByCategory: Array<{ categoryName: string; amountCents: number; count: number; isCashDonation?: boolean }>;
  incomeByAccount: Array<{ accountId: string; accountName: string; amountCents: number }>;
  expenseByCategory: Array<{ categoryName: string; amountCents: number; count: number; sharePercent: number }>;
  monthlyTrend: Array<{
    month: string;
    ordinaryIncomeCents: number;
    cashDonationsCents: number;
    totalIncomeCents: number;
    expensesCents: number;
    netCents: number;
  }>;
  donations: {
    totalCashDonationCents: number;
    cashDonationCount: number;
    itemDonationCount: number;
    totalItemDonationEstimatedCents: number;
    itemsBreakdown: Array<{
      itemName: string;
      unit: string;
      totalQuantity: number;
      estimatedTotalCents: number;
      count: number;
    }>;
    donorContributions: Array<{
      donorName: string;
      donorType: string;
      cashTotalCents: number;
      itemEstimatedTotalCents: number;
      donationCount: number;
    }>;
  };
  transactions: Array<{
    id: string;
    date: string;
    referenceNumber: string;
    type: TransactionType;
    categoryName: string;
    description: string;
    accountName: string;
    amountCents: number;
    status: TransactionStatus;
    createdByName: string;
  }>;
}
