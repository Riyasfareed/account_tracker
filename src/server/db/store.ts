import { AsyncLocalStorage } from 'async_hooks';
import fs from 'fs';
import path from 'path';
import { MongoClient, type ClientSession, type Db, type Collection, type Document } from 'mongodb';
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
} from '../../shared/types.js';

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
  private sessionContext = new AsyncLocalStorage<ClientSession>();

  public isProductionRuntime(): boolean {
    return (
      process.env.NODE_ENV !== 'test' &&
      (Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production')
    );
  }

  public isMongoConfigured(): boolean {
    const uri = getNormalizedMongoUri();
    return Boolean(uri && (uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://')));
  }

  public getStorageDriver(): 'mongodb' | 'local-file' | 'memory' {
    if (this.isMongoConfigured()) return 'mongodb';
    if (process.env.NODE_ENV === 'test') return 'memory';
    return 'local-file';
  }

  private ensureStorageReady(): void {
    if (!this.isMongoConfigured() && this.isProductionRuntime()) {
      throw new DatabaseConnectionError(
        'MONGODB_URI is not configured or invalid in production. Set a valid mongodb+srv:// or mongodb:// URI in your Vercel Environment Variables and redeploy.',
      );
    }
  }

  private getActiveSession(): ClientSession | undefined {
    return this.sessionContext.getStore();
  }

  private async getMongoClient(): Promise<MongoClient> {
    const uri = getNormalizedMongoUri()!;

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
      return await global._cfmMongoClientPromise;
    } catch (err) {
      global._cfmMongoClientPromise = undefined;
      const classified = classifyMongoError(err);
      if (classified) throw classified;
      throw err;
    }
  }

  private async getMongoDb(): Promise<Db> {
    const dbName = process.env.MONGODB_DB_NAME?.trim() || 'community_finance_manager';
    const client = await this.getMongoClient();
    const db = client.db(dbName);

    if (!global._cfmIndexesEnsured) {
      global._cfmIndexesEnsured = true;
      await this.ensureMongoIndexes(db).catch((err) => {
        global._cfmIndexesEnsured = false;
        console.error('MongoDB index setup warning:', err);
      });
    }
    return db;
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
   * Serializes concurrent mutations on the same lock key (and runs inside a MongoDB
   * multi-document ACID transaction when connected to a MongoDB replica set / Atlas)
   * to prevent concurrent serverless overdrafts or partial-write ledger drift.
   */
  public async withLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    this.ensureStorageReady();
    const previous = this.locks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.locks.set(lockKey, chained);

    await previous;
    try {
      if (this.isMongoConfigured() && !this.getActiveSession()) {
        await this.getMongoDb(); // Ensure indexes exist outside transaction (DDL cannot run inside a Mongo transaction)
        const client = await this.getMongoClient();
        const session = client.startSession();
        try {
          let txResult!: T;
          await session.withTransaction(async () => {
            txResult = await this.sessionContext.run(session, fn);
          });
          return txResult;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const code = (err as { code?: number } | null)?.code;
          // Fallback for standalone local mongod instances without replica set transactions
          if (code === 20 || /Transaction numbers are only allowed on a replica set/i.test(msg)) {
            return await fn();
          }
          throw err;
        } finally {
          await session.endSession();
        }
      }
      return await fn();
    } finally {
      release();
      if (this.locks.get(lockKey) === chained) {
        this.locks.delete(lockKey);
      }
    }
  }

  public async findWhere<K extends CollectionName>(
    collection: K,
    mongoFilter: Document,
    predicate?: (item: CollectionMap[K]) => boolean,
    projection?: Document,
  ): Promise<CollectionMap[K][]> {
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      const docs = await db
        .collection(collection)
        .find(mongoFilter, { session, projection })
        .toArray();
      const items = docs.map((d) => this.stripMongoId<CollectionMap[K]>(d));
      return predicate ? items.filter(predicate) : items;
    }
    const state = this.loadLocalState();
    const list = state[collection].map((item) => {
      const cloned = structuredClone(item) as Record<string, unknown>;
      if (projection) {
        for (const [k, v] of Object.entries(projection)) {
          if (v === 0) delete cloned[k];
        }
      }
      return cloned as CollectionMap[K];
    });
    return predicate ? list.filter(predicate) : list;
  }

  public async findAll<K extends CollectionName>(
    collection: K,
    predicate?: (item: CollectionMap[K]) => boolean,
  ): Promise<CollectionMap[K][]> {
    return this.findWhere(collection, {}, predicate);
  }

  public async findOne<K extends CollectionName>(
    collection: K,
    predicate: (item: CollectionMap[K]) => boolean,
    mongoFilter: Document = {},
  ): Promise<CollectionMap[K] | null> {
    if (this.isMongoConfigured() && Object.keys(mongoFilter).length > 0) {
      this.ensureStorageReady();
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      const doc = await db.collection(collection).findOne(mongoFilter, { session });
      if (!doc) return null;
      const item = this.stripMongoId<CollectionMap[K]>(doc);
      return predicate(item) ? item : null;
    }
    const items = await this.findAll(collection, predicate);
    return items[0] ?? null;
  }

  public async findById<K extends CollectionName>(
    collection: K,
    id: string,
  ): Promise<CollectionMap[K] | null> {
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      const doc = await db.collection(collection).findOne({ id }, { session });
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
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      await (db.collection(collection) as Collection<Document>).insertOne(
        { ...(record as unknown as Document) },
        { session },
      );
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
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      await (db.collection(collection) as Collection<Document>).insertMany(
        records.map((r) => ({ ...(r as unknown as Document) })),
        { session },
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
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      const result = await db
        .collection(collection)
        .findOneAndUpdate(
          { id },
          { $set: patch as Document },
          { returnDocument: 'after', session },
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
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      await db
        .collection(collection)
        .replaceOne(
          { id: record.id },
          { ...(record as unknown as Document) },
          { upsert: true, session },
        );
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
    this.ensureStorageReady();
    if (this.isMongoConfigured()) {
      const db = await this.getMongoDb();
      const session = this.getActiveSession();
      if (mongoFilter) {
        const res = await db.collection(collection).deleteMany(mongoFilter, { session });
        return res.deletedCount;
      }
      const all = await this.findAll(collection, predicate);
      if (all.length === 0) return 0;
      const ids = all.map((r) => r.id);
      const res = await db.collection(collection).deleteMany({ id: { $in: ids } }, { session });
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
    this.ensureStorageReady();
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
