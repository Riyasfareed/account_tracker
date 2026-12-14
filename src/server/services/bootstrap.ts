import { store } from '../db/store.js';
import { generateId, hashPassword } from './security.js';
import { getSriLankaToday } from './accounting.js';
import type {
  AppSettingsRecord,
  AuditLogRecord,
  TransactionCategoryRecord,
  UserRecord,
} from '../../shared/types.js';

const DEFAULT_INCOME_CATEGORIES = [
  'Fundraising',
  'Sponsorship',
  'Membership Contribution',
  'Other Income',
];

const DEFAULT_EXPENSE_CATEGORIES = [
  'Photocopy Expense',
  'Whiteboard Accessory',
  'Admin Accessory',
  'Refreshments',
  'Materials',
  'Transport',
  'Food & Refreshments',
  'Equipment',
  'Event Expenses',
  'Services',
  'Administrative Expenses',
  'Other Expenses',
];

let initialized = false;
let initPromise: Promise<void> | null = null;

export async function ensureDefaults(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const settings = await store.findById('app_settings', 'default');
      if (!settings) {
        const now = new Date().toISOString();
        const defaultSettings: AppSettingsRecord = {
          id: 'default',
          organizationName: process.env.ORGANIZATION_NAME?.trim() || 'Lanka Community Trust',
          organizationSubtitle: 'Community Project Financial Management',
          defaultCurrency: 'LKR',
          defaultLanguage: 'en',
          timezone: 'Asia/Colombo',
          receiptMaxSizeMb: 4,
          updatedBy: null,
          updatedAt: now,
        };
        await store.upsertById('app_settings', defaultSettings);
      }

      const existingCategories = await store.findAll('transaction_categories');
      const existingGlobalKeys = new Set(
        existingCategories
          .filter((c) => c.projectId === null)
          .map((c) => `${c.type}:${c.name.trim().toLowerCase()}`),
      );
      const now = new Date().toISOString();
      const missingDefaults: TransactionCategoryRecord[] = [];
      for (const name of DEFAULT_INCOME_CATEGORIES) {
        if (!existingGlobalKeys.has(`INCOME:${name.toLowerCase()}`)) {
          missingDefaults.push({
            id: generateId('cat'),
            projectId: null,
            name,
            type: 'INCOME',
            active: true,
            createdAt: now,
          });
        }
      }
      for (const name of DEFAULT_EXPENSE_CATEGORIES) {
        if (!existingGlobalKeys.has(`EXPENSE:${name.toLowerCase()}`)) {
          missingDefaults.push({
            id: generateId('cat'),
            projectId: null,
            name,
            type: 'EXPENSE',
            active: true,
            createdAt: now,
          });
        }
      }
      if (missingDefaults.length > 0) {
        await store.insertMany('transaction_categories', missingDefaults);
      }

      // Optional environment-configured Super Admin bootstrap (never hardcoded passwords)
      const envEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
      const envPass = process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim();
      if (envEmail && envPass && envPass.length >= 8) {
        await store.withLock('bootstrap_super_admin', async () => {
          const existingUsers = await store.findAll('users');
          if (existingUsers.length === 0) {
            const bootNow = new Date().toISOString();
            const adminUser: UserRecord = {
              id: generateId('usr'),
              name: process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Super Administrator',
              email: envEmail,
              role: 'SUPER_ADMIN',
              status: 'ACTIVE',
              preferredLanguage: 'en',
              passwordHash: hashPassword(envPass),
              createdAt: bootNow,
              updatedAt: bootNow,
              lastLoginAt: null,
            };
            await store.insertOne('users', adminUser);
            await writeAuditLog({
              actorUserId: adminUser.id,
              actorName: adminUser.name,
              entityType: 'USER',
              entityId: adminUser.id,
              action: 'BOOTSTRAP_SUPER_ADMIN',
              newValues: { email: adminUser.email, role: adminUser.role },
            });
          }
        });
      }

      initialized = true;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export function resetDefaultsFlag(): void {
  initialized = false;
  initPromise = null;
}

export function sanitizeAuditPayload(
  obj?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!obj) return null;
  const blocked = new Set([
    'password',
    'passwordHash',
    'token',
    'tokenHash',
    'secret',
    'authorization',
    'dataBase64',
  ]);
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (blocked.has(key)) continue;
    clean[key] = val;
  }
  return clean;
}

export async function writeAuditLog(params: {
  projectId?: string | null;
  actorUserId: string;
  actorName?: string;
  entityType: string;
  entityId: string;
  action: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  reason?: string | null;
}): Promise<AuditLogRecord> {
  const entry: AuditLogRecord = {
    id: generateId('aud'),
    projectId: params.projectId ?? null,
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    entityType: params.entityType,
    entityId: params.entityId,
    action: params.action,
    previousValues: sanitizeAuditPayload(params.previousValues),
    newValues: sanitizeAuditPayload(params.newValues),
    reason: params.reason ?? null,
    createdAt: new Date().toISOString(),
  };
  await store.insertOne('audit_logs', entry);
  return entry;
}

/**
 * Optionally populates a realistic Sri Lankan community organization starter dataset
 * when explicitly requested by the Super Admin during first-run setup.
 * Uses exact ledger posting so every balance and report reconciles to the cent.
 */
export async function seedStarterCommunityData(superAdmin: UserRecord): Promise<void> {
  const existingProjects = await store.findAll('projects');
  if (existingProjects.length > 0) return;

  const now = new Date().toISOString();
  const today = getSriLankaToday();
  const yearMonth = today.slice(0, 7);
  const categories = await store.findAll('transaction_categories');
  const findCat = (name: string, type: 'INCOME' | 'EXPENSE') =>
    categories.find((c) => c.name === name && c.type === type)?.id ?? null;

  const p1Id = generateId('prj');
  const p2Id = generateId('prj');

  await store.insertMany('projects', [
    {
      id: p1Id,
      code: 'KND-EDU-26',
      name: 'Kandy Rural School Supplies Drive',
      description: 'Providing exercise books, school bags, and classroom benches for rural schools in Kandy District.',
      location: 'Kandy District, Central Province',
      startDate: `${yearMonth}-01`,
      endDate: null,
      status: 'ACTIVE',
      plannedBudgetCents: 35000000, // LKR 350,000.00
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: p2Id,
      code: 'GAL-REL-26',
      name: 'Galle Community Health & Relief Fund',
      description: 'Emergency dry-ration packs, clean water filters, and mobile clinic support for coastal families.',
      location: 'Galle District, Southern Province',
      startDate: `${yearMonth}-01`,
      endDate: null,
      status: 'ACTIVE',
      plannedBudgetCents: 25000000, // LKR 250,000.00
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  const accP1Cash = generateId('acc');
  const accP1Bank = generateId('acc');
  const accP2Cash = generateId('acc');

  await store.insertMany('financial_accounts', [
    {
      id: accP1Cash,
      projectId: p1Id,
      name: 'Main Cash Account',
      type: 'CASH',
      openingBalanceCents: 7500000, // LKR 75,000.00
      openingDate: `${yearMonth}-01`,
      status: 'ACTIVE',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: accP1Bank,
      projectId: p1Id,
      name: 'Project Bank Account (BOC)',
      type: 'BANK',
      bankName: 'Bank of Ceylon',
      maskedAccountIdentifier: '****4821',
      openingBalanceCents: 18000000, // LKR 180,000.00
      openingDate: `${yearMonth}-01`,
      status: 'ACTIVE',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: accP2Cash,
      projectId: p2Id,
      name: 'Community Relief Cashbook',
      type: 'CASH',
      openingBalanceCents: 9000000, // LKR 90,000.00
      openingDate: `${yearMonth}-01`,
      status: 'ACTIVE',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  // Opening balance ledger entries (never counted as income)
  await store.insertMany('ledger_entries', [
    {
      id: generateId('led'),
      projectId: p1Id,
      accountId: accP1Cash,
      movementType: 'OPENING_BALANCE',
      signedAmountCents: 7500000,
      effectiveDate: `${yearMonth}-01`,
      description: 'Account opening balance: Main Cash Account',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      projectId: p1Id,
      accountId: accP1Bank,
      movementType: 'OPENING_BALANCE',
      signedAmountCents: 18000000,
      effectiveDate: `${yearMonth}-01`,
      description: 'Account opening balance: Project Bank Account (BOC)',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      projectId: p2Id,
      accountId: accP2Cash,
      movementType: 'OPENING_BALANCE',
      signedAmountCents: 9000000,
      effectiveDate: `${yearMonth}-01`,
      description: 'Account opening balance: Community Relief Cashbook',
      createdBy: superAdmin.id,
      createdAt: now,
    },
  ]);

  const donor1Id = generateId('don');
  const donor2Id = generateId('don');
  await store.insertMany('donors', [
    {
      id: donor1Id,
      projectId: p1Id,
      name: 'Ceylon Heritage Foundation',
      type: 'ORGANIZATION',
      email: 'grants@ceylonheritage.example.lk',
      phone: '+94 81 222 4510',
      address: 'Peradeniya Road, Kandy',
      notes: 'Annual education partner',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: donor2Id,
      projectId: p1Id,
      name: 'Kumari Wickramasinghe',
      type: 'INDIVIDUAL',
      email: 'kumari.w@example.lk',
      phone: '+94 77 412 8890',
      address: 'Katugastota, Kandy',
      notes: 'Community patron',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  const txIncId = generateId('tx');
  const txCdnId = generateId('tx');
  const txExp1Id = generateId('tx');
  const txExp2Id = generateId('tx');
  const trfId = generateId('trf');

  const d02 = `${yearMonth}-02` <= today ? `${yearMonth}-02` : today;
  const d05 = `${yearMonth}-05` <= today ? `${yearMonth}-05` : today;
  const d08 = `${yearMonth}-08` <= today ? `${yearMonth}-08` : today;
  const d10 = `${yearMonth}-10` <= today ? `${yearMonth}-10` : today;

  await store.insertMany('financial_transactions', [
    {
      id: txIncId,
      projectId: p1Id,
      type: 'INCOME',
      categoryId: findCat('Fundraising', 'INCOME'),
      amountCents: 6500000, // LKR 65,000.00
      transactionDate: d02,
      description: 'Community charity fair ticket proceeds',
      status: 'POSTED',
      accountId: accP1Cash,
      referenceNumber: 'INC-2026-0001',
      payerOrPayee: 'Kandy Youth Committee',
      paymentReference: 'RCPT-401',
      revisionCount: 0,
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: txCdnId,
      projectId: p1Id,
      type: 'CASH_DONATION',
      categoryId: null,
      amountCents: 12000000, // LKR 120,000.00
      transactionDate: d05,
      description: 'Cash donation for rural school bags & stationery',
      status: 'POSTED',
      accountId: accP1Bank,
      referenceNumber: 'CDN-2026-0001',
      donorId: donor1Id,
      isAnonymous: false,
      purpose: 'Student stationery kits',
      paymentReference: 'BOC-TR-88921',
      revisionCount: 0,
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: txExp1Id,
      projectId: p1Id,
      type: 'EXPENSE',
      categoryId: findCat('Materials', 'EXPENSE'),
      amountCents: 14500000, // LKR 145,000.00
      transactionDate: d08,
      description: 'Bulk purchase of 300 exercise book packs and geometry sets',
      status: 'POSTED',
      accountId: accP1Bank,
      referenceNumber: 'EXP-2026-0001',
      payerOrPayee: 'Sarasavi Bookshop Kandy',
      paymentReference: 'INV-99104',
      revisionCount: 0,
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: txExp2Id,
      projectId: p1Id,
      type: 'EXPENSE',
      categoryId: findCat('Transport', 'EXPENSE'),
      amountCents: 2850000, // LKR 28,500.00
      transactionDate: d10,
      description: 'Delivery van hire to 4 rural schools in Ududumbara',
      status: 'POSTED',
      accountId: accP1Cash,
      referenceNumber: 'EXP-2026-0002',
      payerOrPayee: 'Hill Country Logistics',
      paymentReference: 'VCH-224',
      revisionCount: 0,
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  await store.insertOne('cash_donations', {
    id: generateId('cd'),
    projectId: p1Id,
    transactionId: txCdnId,
    donorId: donor1Id,
    isAnonymous: false,
    amountCents: 12000000,
    donationDate: d05,
    purpose: 'Student stationery kits',
    notes: 'Transferred via bank deposit',
    createdBy: superAdmin.id,
    createdAt: now,
  });

  await store.insertOne('transfers', {
    id: trfId,
    projectId: p1Id,
    sourceAccountId: accP1Cash,
    destinationAccountId: accP1Bank,
    amountCents: 4000000, // LKR 40,000.00
    transferDate: d08,
    referenceNumber: 'TRF-2026-0001',
    supportingReference: 'BOC-DEP-772',
    description: 'Cash deposit from charity fair into project bank account',
    status: 'POSTED',
    createdBy: superAdmin.id,
    createdAt: now,
    updatedAt: now,
  });

  await store.insertMany('ledger_entries', [
    {
      id: generateId('led'),
      transactionId: txIncId,
      projectId: p1Id,
      accountId: accP1Cash,
      movementType: 'INCOME',
      signedAmountCents: 6500000,
      effectiveDate: d02,
      description: 'Community charity fair ticket proceeds',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      transactionId: txCdnId,
      projectId: p1Id,
      accountId: accP1Bank,
      movementType: 'CASH_DONATION',
      signedAmountCents: 12000000,
      effectiveDate: d05,
      description: 'Cash donation: Ceylon Heritage Foundation',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      transactionId: txExp1Id,
      projectId: p1Id,
      accountId: accP1Bank,
      movementType: 'EXPENSE',
      signedAmountCents: -14500000,
      effectiveDate: d08,
      description: 'Bulk purchase of 300 exercise book packs',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      transactionId: txExp2Id,
      projectId: p1Id,
      accountId: accP1Cash,
      movementType: 'EXPENSE',
      signedAmountCents: -2850000,
      effectiveDate: d10,
      description: 'Delivery van hire to rural schools',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      transferId: trfId,
      projectId: p1Id,
      accountId: accP1Cash,
      movementType: 'TRANSFER_OUT',
      signedAmountCents: -4000000,
      effectiveDate: d08,
      description: 'Transfer to Project Bank Account (BOC)',
      createdBy: superAdmin.id,
      createdAt: now,
    },
    {
      id: generateId('led'),
      transferId: trfId,
      projectId: p1Id,
      accountId: accP1Bank,
      movementType: 'TRANSFER_IN',
      signedAmountCents: 4000000,
      effectiveDate: d08,
      description: 'Transfer from Main Cash Account',
      createdBy: superAdmin.id,
      createdAt: now,
    },
  ]);

  // Non-cash item donations (never alter cash balances!)
  await store.insertMany('item_donations', [
    {
      id: generateId('idn'),
      projectId: p1Id,
      referenceNumber: 'IDN-2026-0001',
      donorId: donor2Id,
      isAnonymous: false,
      donationDate: d05,
      itemName: 'Canvas School Bags',
      description: 'Durable waterproof backpacks for Grade 5-9 students',
      quantity: 30,
      unit: 'bags',
      estimatedUnitValueCents: 280000, // LKR 2,800.00
      estimatedTotalValueCents: 8400000, // LKR 84,000.00
      notes: 'Delivered directly to project storage',
      status: 'POSTED',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: generateId('idn'),
      projectId: p2Id,
      referenceNumber: 'IDN-2026-0002',
      donorId: null,
      isAnonymous: true,
      donationDate: d08,
      itemName: 'Samba Rice',
      description: 'Dry ration rice sacks for family relief parcels',
      quantity: 150,
      unit: 'kg',
      estimatedUnitValueCents: 24000, // LKR 240.00
      estimatedTotalValueCents: 3600000, // LKR 36,000.00
      notes: 'Anonymous community donation',
      status: 'POSTED',
      createdBy: superAdmin.id,
      createdAt: now,
      updatedAt: now,
    },
  ]);

  await writeAuditLog({
    actorUserId: superAdmin.id,
    actorName: superAdmin.name,
    entityType: 'SYSTEM',
    entityId: 'starter_seed',
    action: 'SEED_STARTER_PROJECTS',
    newValues: { projectIds: [p1Id, p2Id] },
  });
}
