import fs from 'fs';
import path from 'path';
import { MongoClient, type Db, type Collection, type Document } from 'mongodb';
import type {
  AppSettingsRecord,
  AttachmentRecord,
  AuditLogRecord,
  CashDonationRecord,
  DonorRecord,
  FinancialAccountRecord,
  FinancialTransactionRecord,
  IdempotencyRecord,
  ItemDonationRecord,
  LedgerEntryRecord,
  PasswordResetTokenRecord,
  ProjectMembershipRecord,
  ProjectRecord,
  TransactionCategoryRecord,
  TransactionRevisionRecord,
  TransferRecord,
  UserRecord,
} from '../../shared/types.ts';

export type CollectionMap = {
  users: UserRecord;
  projects: ProjectRecord;
  project_memberships: ProjectMembershipRecord;
  financial_accounts: FinancialAccountRecord;
  transaction_categories: TransactionCategoryRecord;
  financial_transactions: FinancialTransactionRecord;
  transaction_revisions: TransactionRevisionRecord;
  ledger_entries: LedgerEntryRecord;
  transfers: TransferRecord;
  donors: DonorRecord;
  cash_donations: CashDonationRecord;
  item_donations: ItemDonationRecord;
  attachments: AttachmentRecord;
  audit_logs: AuditLogRecord;
  app_settings: AppSettingsRecord;
  idempotency_keys: IdempotencyRecord;
  password_reset_tokens: PasswordResetTokenRecord;
};

export type CollectionName = keyof CollectionMap;

const ALL_COLLECTIONS: CollectionName[] = [
  'users',
  'projects',
  'project_memberships',
  'financial_accounts',
  'transaction_categories',
  'financial_transactions',
  'transaction_revisions',
  'ledger_entries',
  'transfers',
  'donors',
  'cash_donations',
  'item_donations',
  'attachments',
  'audit_logs',
  'app_settings',
  'idempotency_keys',
  'password_reset_tokens',
];

type MemoryDbState = { [K in CollectionName]: CollectionMap[K][] };

function createEmptyMemoryState(): MemoryDbState {
  return {
    users: [],
    projects: [],
    project_memberships: [],
    financial_accounts: [],
    transaction_categories: [],
    financial_transactions: [],
    transaction_revisions: [],
    ledger_entries: [],
    transfers: [],
    donors: [],
    cash_donations: [],
    item_donations: [],
    attachments: [],
    audit_logs: [],
    app_settings: [],
    idempotency_keys: [],
    password_reset_tokens: [],
  };
}

// Global caching for Vercel serverless warm invocations
declare global {
  var _cfmMongoClientPromise: Promise<MongoClient> | undefined;
  var _cfmIndexesEnsured: boolean | undefined;
}

const LOCAL_STORE_PATH = path.resolve(process.cwd(), '.data', 'cfm-store.json');

export class DatabaseConnectionError extends Error {
  public readonly statusCode = 503;
  public readonly userMessage: string;

  constructor(userMessage: string, cause?: unknown) {
    super(userMessage);
    this.name = 'DatabaseConnectionError';
    this.userMessage = userMessage;
    if (cause instanceof Error) {
      this.cause = cause;
    }
  }
}

export function classifyMongoError(err: unknown): DatabaseConnectionError | null {
  if (err instanceof DatabaseConnectionError) return err;
  const e = err as { name?: string; code?: number | string; message?: string } | null;
  const name = String(e?.name || '');
  const msg = String(e?.message || '');
  const combined = `${name} ${msg}`;

  if (/tlsv1 alert internal error|SSL alert number 80|IP address|whitelist/i.test(combined)) {
    return new DatabaseConnectionError(
      'MongoDB Atlas rejected the connection (TLS alert 80). Open MongoDB Atlas -> Network Access -> IP Access List, allow 0.0.0.0/0 (required for cloud previews and Vercel serverless functions), and confirm your cluster is not paused.',
      err,
    );
  }
  if (/authentication failed|bad auth|auth failed/i.test(combined) || e?.code === 8000) {
    return new DatabaseConnectionError(
      'MongoDB authentication failed. Verify the database username and password in MONGODB_URI (and URL-encode special characters like @, #, or % in the password).',
      err,
    );
  }
  if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(combined)) {
    return new DatabaseConnectionError(
      'Unable to resolve the MongoDB cluster hostname. Please verify your MONGODB_URI connection string.',
      err,
    );
  }
  if (/MongoServerSelectionError|MongoNetworkError|MongoParseError|ETIMEDOUT|ECONNREFUSED/i.test(combined)) {
    return new DatabaseConnectionError(
      'Unable to connect to MongoDB. Verify MONGODB_URI, ensure your Atlas cluster is active, and allow 0.0.0.0/0 in Atlas Network Access.',
      err,
    );
  }
  return null;
}

function getNormalizedMongoUri(): string | undefined {
  const raw = process.env.MONGODB_URI?.trim();
  if (!raw) return undefined;
  return raw.replace(/^["']|["']$/g, '').trim();
}

class DataStore {
  private memoryState: MemoryDbState | null = null;
  private locks = new Map<string, Promise<void>>();

  public isMongoConfigured(): boolean {
    const uri = getNormalizedMongoUri();
    return Boolean(uri && (uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://')));
  }

  public getStorageDriver(): 'mongodb' | 'local-file' | 'memory' {
    if (this.isMongoConfigured()) return 'mongodb';
    if (process.env.NODE_ENV === 'test') return 'memory';
    return 'local-file';
  }

  private async getMongoDb(): Promise<Db> {
    const uri = getNormalizedMongoUri()!;
    const dbName = process.env.MONGODB_DB_NAME?.trim() || 'community_finance_manager';

    if (!global._cfmMongoClientPromise) {
      const client = new MongoClient(uri, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
        socketTimeoutMS: 20000,
      });
      global._cfmMongoClientPromise = client.connect().catch((err) => {
        global._cfmMongoClientPromise = undefined;
        global._cfmIndexesEnsured = false;
        throw err;
      });
    }

    try {
      const client = await global._cfmMongoClientPromise;
      const db = client.db(dbName);

      if (!global._cfmIndexesEnsured) {
        global._cfmIndexesEnsured = true;
        await this.ensureMongoIndexes(db).catch((err) => {
          global._cfmIndexesEnsured = false;
          console.error('MongoDB index setup warning:', err);
        });
      }
      return db;
    } catch (err) {
      global._cfmMongoClientPromise = undefined;
      const classified = classifyMongoError(err);
      if (classified) throw classified;
      throw err;
    }
  }

  private async ensureMongoIndexes(db: Db): Promise<void> {
    await Promise.all([
      db.collection('users').createIndex({ id: 1 }, { unique: true }),
      db.collection('users').createIndex({ email: 1 }, { unique: true }),
      db.collection('projects').createIndex({ id: 1 }, { unique: true }),
      db.collection('projects').createIndex({ code: 1 }, { unique: true }),
      db.collection('project_memberships').createIndex({ projectId: 1, userId: 1 }, { unique: true }),
      db.collection('financial_accounts').createIndex({ id: 1 }, { unique: true }),
      db.collection('financial_accounts').createIndex({ projectId: 1 }),
      db.collection('transaction_categories').createIndex({ id: 1 }, { unique: true }),
      db.collection('financial_transactions').createIndex({ id: 1 }, { unique: true }),
      db.collection('financial_transactions').createIndex({ projectId: 1, transactionDate: -1 }),
      db.collection('financial_transactions').createIndex({ referenceNumber: 1 }, { unique: true }),
      db.collection('ledger_entries').createIndex({ id: 1 }, { unique: true }),
      db.collection('ledger_entries').createIndex({ projectId: 1, accountId: 1, effectiveDate: 1 }),
      db.collection('transfers').createIndex({ id: 1 }, { unique: true }),
      db.collection('transfers').createIndex({ projectId: 1, transferDate: -1 }),
      db.collection('donors').createIndex({ id: 1 }, { unique: true }),
      db.collection('donors').createIndex({ projectId: 1 }),
      db.collection('cash_donations').createIndex({ id: 1 }, { unique: true }),
      db.collection('cash_donations').createIndex({ transactionId: 1 }, { unique: true }),
      db.collection('item_donations').createIndex({ id: 1 }, { unique: true }),
      db.collection('item_donations').createIndex({ projectId: 1, donationDate: -1 }),
      db.collection('attachments').createIndex({ id: 1 }, { unique: true }),
      db.collection('attachments').createIndex({ entityType: 1, entityId: 1 }),
      db.collection('audit_logs').createIndex({ id: 1 }, { unique: true }),
      db.collection('audit_logs').createIndex({ projectId: 1, createdAt: -1 }),
      db.collection('idempotency_keys').createIndex({ userId: 1, endpoint: 1, key: 1 }, { unique: true }),
      db.collection('password_reset_tokens').createIndex({ tokenHash: 1 }, { unique: true }),
    ]);
  }

  private loadLocalState(): MemoryDbState {
    if (this.memoryState) return this.memoryState;
    if (process.env.NODE_ENV === 'test') {
      this.memoryState = createEmptyMemoryState();
      return this.memoryState;
    }
    try {
      if (fs.existsSync(LOCAL_STORE_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_STORE_PATH, 'utf8')) as Partial<MemoryDbState>;
        const fresh = createEmptyMemoryState();
        for (const name of ALL_COLLECTIONS) {
          if (Array.isArray(parsed[name])) {
            (fresh as Record<string, unknown[]>)[name] = parsed[name] as unknown[];
          }
        }
        this.memoryState = fresh;
        return this.memoryState;
      }
    } catch (err) {
      console.error('Failed to read local fallback store; initializing fresh store:', err);
    }
    this.memoryState = createEmptyMemoryState();
    return this.memoryState;
  }

  private persistLocalState(): void {
    if (process.env.NODE_ENV === 'test' || !this.memoryState) return;
    try {
      const dir = path.dirname(LOCAL_STORE_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tempPath = `${LOCAL_STORE_PATH}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(this.memoryState, null, 2), 'utf8');
      fs.renameSync(tempPath, LOCAL_STORE_PATH);
    } catch (err) {
      console.error('Failed to persist local fallback store:', err);
    }
  }

  private stripMongoId<T>(doc: Document): T {
    const copy = { ...doc };
    delete copy._id;
    return copy as T;
  }

  /**
   * Serializes concurrent mutations on the same lock key (e.g. accountId or projectId)
   * to prevent concurrent overdrafts or duplicate financial postings.
   */
  public async withLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.locks.set(lockKey, chained);

    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(lockKey) === chained) {
        this.locks.delete(lockKey);
      }
    }
  }

  public async findAll<K extends CollectionName>(
    collection: K,
    predicate?: (item: CollectionMap[K]) => boolean,
  ): Promise<CollectionMap[K][]> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const docs = await db.collection(collection).find({}).toArray();
      const items = docs.map((d) => this.stripMongoId<CollectionMap[K]>(d));
      return predicate ? items.filter(predicate) : items;
    }
    const state = this.loadLocalState();
    const list = state[collection].map((item) => structuredClone(item));
    return predicate ? list.filter(predicate) : list;
  }

  public async findOne<K extends CollectionName>(
    collection: K,
    predicate: (item: CollectionMap[K]) => boolean,
  ): Promise<CollectionMap[K] | null> {
    const items = await this.findAll(collection, predicate);
    return items[0] ?? null;
  }

  public async findById<K extends CollectionName>(
    collection: K,
    id: string,
  ): Promise<CollectionMap[K] | null> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const doc = await db.collection(collection).findOne({ id });
      return doc ? this.stripMongoId<CollectionMap[K]>(doc) : null;
    }
    const state = this.loadLocalState();
    const found = state[collection].find((item) => item.id === id);
    return found ? structuredClone(found) : null;
  }

  public async insertOne<K extends CollectionName>(
    collection: K,
    record: CollectionMap[K],
  ): Promise<CollectionMap[K]> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      await (db.collection(collection) as Collection<Document>).insertOne({
        ...(record as unknown as Document),
      });
      return structuredClone(record);
    }
    const state = this.loadLocalState();
    state[collection].push(structuredClone(record));
    this.persistLocalState();
    return structuredClone(record);
  }

  public async insertMany<K extends CollectionName>(
    collection: K,
    records: CollectionMap[K][],
  ): Promise<void> {
    if (records.length === 0) return;
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      await (db.collection(collection) as Collection<Document>).insertMany(
        records.map((r) => ({ ...(r as unknown as Document) })),
      );
      return;
    }
    const state = this.loadLocalState();
    for (const r of records) {
      state[collection].push(structuredClone(r));
    }
    this.persistLocalState();
  }

  public async updateById<K extends CollectionName>(
    collection: K,
    id: string,
    patch: Partial<CollectionMap[K]>,
  ): Promise<CollectionMap[K] | null> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const result = await db
        .collection(collection)
        .findOneAndUpdate(
          { id },
          { $set: patch as Document },
          { returnDocument: 'after' },
        );
      return result ? this.stripMongoId<CollectionMap[K]>(result) : null;
    }
    const state = this.loadLocalState();
    const idx = state[collection].findIndex((item) => item.id === id);
    if (idx === -1) return null;
    state[collection][idx] = {
      ...state[collection][idx],
      ...structuredClone(patch),
    };
    this.persistLocalState();
    return structuredClone(state[collection][idx]);
  }

  public async upsertById<K extends CollectionName>(
    collection: K,
    record: CollectionMap[K],
  ): Promise<CollectionMap[K]> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      await db
        .collection(collection)
        .replaceOne({ id: record.id }, { ...(record as unknown as Document) }, { upsert: true });
      return structuredClone(record);
    }
    const state = this.loadLocalState();
    const idx = state[collection].findIndex((item) => item.id === record.id);
    if (idx === -1) {
      state[collection].push(structuredClone(record));
    } else {
      state[collection][idx] = structuredClone(record);
    }
    this.persistLocalState();
    return structuredClone(record);
  }

  public async deleteWhere<K extends CollectionName>(
    collection: K,
    predicate: (item: CollectionMap[K]) => boolean,
    mongoFilter?: Document,
  ): Promise<number> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      if (mongoFilter) {
        const res = await db.collection(collection).deleteMany(mongoFilter);
        return res.deletedCount;
      }
      const all = await this.findAll(collection, predicate);
      if (all.length === 0) return 0;
      const ids = all.map((r) => r.id);
      const res = await db.collection(collection).deleteMany({ id: { $in: ids } });
      return res.deletedCount;
    }
    const state = this.loadLocalState();
    const before = state[collection].length;
    (state as Record<string, unknown[]>)[collection] = state[collection].filter(
      (item) => !predicate(item),
    );
    const removed = before - state[collection].length;
    if (removed > 0) this.persistLocalState();
    return removed;
  }

  public async ping(): Promise<{ ok: boolean; driver: string }> {
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      await db.command({ ping: 1 });
      return { ok: true, driver: 'mongodb' };
    }
    return { ok: true, driver: this.getStorageDriver() };
  }

  public resetForTests(): void {
    this.memoryState = createEmptyMemoryState();
  }
}

export const store = new DataStore();
