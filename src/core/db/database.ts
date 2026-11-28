import { ChangeBus, ChangeCollector, type ChangeOp } from './changeBus';
import type { DbLocation, RunResult, SqlConnection, SqlDriver, SqlParams } from './driver';
import { BusyError, CorruptionError, DatabaseHaltedError, DbError, DbOpenError, mapSqliteError } from './errors';
import type { TableName } from './tables';

/** Read-only query surface (read connection, or inside a write transaction). */
export interface Queryable {
  get<T>(sql: string, params?: SqlParams): Promise<T | null>;
  all<T>(sql: string, params?: SqlParams): Promise<T[]>;
}

/** Handle for one write transaction. Invalid after the transaction ends. */
export interface WriteTx extends Queryable {
  run(sql: string, params?: SqlParams): Promise<RunResult>;
  /** Record a change; emitted as part of the single post-commit event. */
  touch(table: TableName, op: ChangeOp, profileId: string | null): void;
}

export type DatabaseOptions = {
  driver: SqlDriver;
  location: DbLocation;
  /** Max wait for the write lock (also surfaces accidental nested writes). Default 10 s. */
  lockTimeoutMs?: number;
  /** Called once when corruption is detected during normal operation. */
  onCorruption?: (error: CorruptionError) => void;
};

/** Connection settings applied to every connection (docs: Phase 3 plan §1.3). */
export async function configureConnection(conn: SqlConnection): Promise<void> {
  await conn.exec(
    [
      'PRAGMA foreign_keys = ON',
      'PRAGMA journal_mode = WAL',
      'PRAGMA synchronous = FULL',
      'PRAGMA secure_delete = ON',
      'PRAGMA busy_timeout = 5000',
      'PRAGMA trusted_schema = OFF',
    ].join(';\n'),
  );
  const fk = await conn.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
  const jm = await conn.get<{ journal_mode: string }>('PRAGMA journal_mode');
  const sync = await conn.get<{ synchronous: number }>('PRAGMA synchronous');
  const sd = await conn.get<{ secure_delete: number }>('PRAGMA secure_delete');
  if (fk?.foreign_keys !== 1) throw new DbOpenError('foreign_keys could not be enabled');
  if (jm?.journal_mode?.toLowerCase() !== 'wal') throw new DbOpenError('WAL journal mode could not be enabled');
  if (sync?.synchronous !== 2) throw new DbOpenError('synchronous=FULL could not be set');
  if (sd?.secure_delete !== 1) throw new DbOpenError('secure_delete could not be enabled');
}

class WriteLock {
  private tail: Promise<void> = Promise.resolve();

  acquire(timeoutMs: number): Promise<() => void> {
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const previous = this.tail;
    this.tail = previous.then(() => mine);
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        // Give our slot back so the queue doesn't stall forever behind us.
        previous.then(() => release());
        reject(new BusyError('Timed out waiting for the write lock (nested db.write?)'));
      }, timeoutMs);
      previous.then(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(release);
      });
    });
  }
}

function mapped<T>(p: Promise<T>): Promise<T> {
  return p.catch((e: unknown) => {
    throw mapSqliteError(e);
  });
}

export class Database {
  readonly bus = new ChangeBus();
  readonly location: DbLocation;
  private readonly lock = new WriteLock();
  private readonly lockTimeoutMs: number;
  private reader: SqlConnection | null = null;
  private halted = false;
  private activeReads = 0;
  private readDrain: (() => void)[] = [];
  private txCounter = 0;
  private corruptionReported = false;

  private constructor(
    private readonly options: DatabaseOptions,
    private readonly writer: SqlConnection,
  ) {
    this.location = options.location;
    this.lockTimeoutMs = options.lockTimeoutMs ?? 10_000;
  }

  /** Opens and configures the write connection only. Call openReader() once migrations are done. */
  static async open(options: DatabaseOptions): Promise<Database> {
    let writer: SqlConnection;
    try {
      writer = await options.driver.open(options.location, { newConnection: true });
    } catch (e) {
      const err = mapSqliteError(e);
      if (err instanceof CorruptionError) throw err;
      throw new DbOpenError('Database could not be opened', err.sqliteCode);
    }
    try {
      await configureConnection(writer);
    } catch (e) {
      const err = mapSqliteError(e);
      if (err instanceof CorruptionError) throw err;
      throw err instanceof DbOpenError ? err : new DbOpenError('Database could not be configured', err.sqliteCode);
    }
    return new Database(options, writer);
  }

  async openReader(): Promise<void> {
    if (this.reader) return;
    const reader = await this.options.driver.open(this.location, { newConnection: true });
    await configureConnection(reader);
    this.reader = reader;
  }

  get isHalted(): boolean {
    return this.halted;
  }

  get isReady(): boolean {
    return this.reader !== null && !this.halted;
  }

  /** Committed-snapshot reads on the read connection. */
  async read<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    if (this.halted) throw new DatabaseHaltedError();
    const reader = this.reader;
    if (!reader) throw new DbError('Database is not ready', 'NOT_READY');
    this.activeReads++;
    try {
      return await fn({
        get: (sql, params) => this.guard(mapped(reader.get(sql, params))),
        all: (sql, params) => this.guard(mapped(reader.all(sql, params))),
      });
    } finally {
      this.activeReads--;
      if (this.activeReads === 0) {
        const waiters = this.readDrain;
        this.readDrain = [];
        waiters.forEach((w) => w());
      }
    }
  }

  /**
   * One atomic write transaction (BEGIN IMMEDIATE … COMMIT). Writes are serialized.
   * Emits exactly one change event after a successful COMMIT; nothing on rollback.
   */
  async write<T>(fn: (tx: WriteTx) => Promise<T>): Promise<T> {
    if (this.halted) throw new DatabaseHaltedError();
    const release = await this.lock.acquire(this.lockTimeoutMs);
    if (this.halted) {
      release();
      throw new DatabaseHaltedError();
    }
    const collector = new ChangeCollector();
    let open = true;
    const assertOpen = () => {
      if (!open) throw new DbError('Transaction handle used after the transaction ended', 'TX_CLOSED');
    };
    const tx: WriteTx = {
      run: async (sql, params) => {
        assertOpen();
        return this.guard(mapped(this.writer.run(sql, params)));
      },
      get: async <R>(sql: string, params?: SqlParams) => {
        assertOpen();
        return this.guard(mapped(this.writer.get<R>(sql, params)));
      },
      all: async <R>(sql: string, params?: SqlParams) => {
        assertOpen();
        return this.guard(mapped(this.writer.all<R>(sql, params)));
      },
      touch: (table, op, profileId) => {
        assertOpen();
        collector.touch(table, op, profileId);
      },
    };
    const txId = ++this.txCounter;
    try {
      await this.guard(mapped(this.writer.exec('BEGIN IMMEDIATE')));
      let result: T;
      try {
        result = await fn(tx);
        await this.guard(mapped(this.writer.exec('COMMIT')));
      } catch (e) {
        open = false;
        await this.writer.exec('ROLLBACK').catch(() => undefined);
        throw e;
      }
      open = false;
      if (!collector.isEmpty) this.bus.emit({ kind: 'commit', txId, changes: collector.toChanges() });
      return result;
    } finally {
      open = false;
      release();
    }
  }

  /**
   * Exclusive access to the raw write connection without an implicit transaction.
   * Used by the migration runner and backup service (they manage their own BEGIN/COMMIT).
   */
  async withWriteConnection<T>(fn: (conn: SqlConnection) => Promise<T>): Promise<T> {
    if (this.halted) throw new DatabaseHaltedError();
    const release = await this.lock.acquire(this.lockTimeoutMs);
    try {
      return await fn(this.writer);
    } finally {
      release();
    }
  }

  emitSchemaChanged(): void {
    this.bus.emit({ kind: 'schema' });
  }

  /**
   * Corruption recovery step 1: refuse all new reads/writes, wait for the in-flight
   * transaction (via the write lock, held forever) and in-flight reads to finish.
   * Connections are deliberately NOT closed (closing can checkpoint the WAL into the
   * original file — Phase 3 plan §9.4).
   */
  async freeze(): Promise<void> {
    this.halted = true;
    await this.lock.acquire(2 ** 31 - 1); // never released: the database stays frozen
    if (this.activeReads > 0) await new Promise<void>((r) => this.readDrain.push(r));
  }

  /** Normal shutdown (tests, healthy app). Never called on a frozen database. */
  async close(): Promise<void> {
    if (this.halted) throw new DatabaseHaltedError();
    if (this.reader) await this.reader.close();
    this.reader = null;
    await this.writer.close();
  }

  private async guard<T>(p: Promise<T>): Promise<T> {
    try {
      return await p;
    } catch (e) {
      if (e instanceof CorruptionError && !this.corruptionReported) {
        this.corruptionReported = true;
        this.options.onCorruption?.(e);
      }
      throw e;
    }
  }
}
