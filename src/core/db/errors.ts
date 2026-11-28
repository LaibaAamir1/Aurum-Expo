/**
 * Typed database errors. Messages never contain SQL parameters or payload content.
 */

export type ConstraintKind = 'unique' | 'foreignKey' | 'check' | 'notNull' | 'primaryKey' | 'other';

export class DbError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly sqliteCode?: number,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class DbOpenError extends DbError {
  constructor(message: string, sqliteCode?: number) {
    super(message, 'DB_OPEN', sqliteCode);
  }
}
export class MigrationError extends DbError {
  constructor(
    message: string,
    readonly reason: 'failed' | 'newerDatabase' | 'checksumMismatch' | 'registryInvalid' | 'backupFailed',
  ) {
    super(message, 'MIGRATION');
  }
}
export class ConstraintError extends DbError {
  constructor(
    readonly kind: ConstraintKind,
    /** Constraint target as reported by SQLite, e.g. "profiles.display_name" (no values). */
    readonly target: string | null,
    sqliteCode?: number,
  ) {
    super(`Constraint failed: ${kind}${target ? ` (${target})` : ''}`, 'CONSTRAINT', sqliteCode);
  }
}
export class NotFoundError extends DbError {
  constructor(readonly table: string) {
    super(`Record not found in ${table}`, 'NOT_FOUND');
  }
}
export class SessionEndedError extends DbError {
  constructor() {
    super('The profile session has ended', 'SESSION_ENDED');
  }
}
export class StorageFullError extends DbError {
  constructor(sqliteCode?: number) {
    super('Device storage is full', 'STORAGE_FULL', sqliteCode);
  }
}
export class BusyError extends DbError {
  constructor(message = 'Database is busy', sqliteCode?: number) {
    super(message, 'BUSY', sqliteCode);
  }
}
export class CorruptionError extends DbError {
  constructor(message = 'The database file is damaged', sqliteCode?: number) {
    super(message, 'CORRUPTION', sqliteCode);
  }
}
export class PayloadError extends DbError {
  constructor(
    readonly table: string,
    readonly rowId: string,
    readonly reason: 'decode' | 'validation' | 'format',
  ) {
    super(`Payload could not be read (${reason}) in ${table}`, 'PAYLOAD');
  }
}
export class ValidationError extends DbError {
  constructor(
    readonly table: string,
    /** Zod issue paths and codes only — never the offending values. */
    readonly issues: { path: string; code: string }[],
  ) {
    super(`Invalid input for ${table}: ${issues.map((i) => `${i.path}:${i.code}`).join(', ')}`, 'VALIDATION');
  }
}
export class BackupError extends DbError {
  constructor(
    message: string,
    readonly reason: 'insufficientStorage' | 'verificationFailed' | 'io',
  ) {
    super(message, 'BACKUP');
  }
}
export class RecoveryError extends DbError {
  constructor(message: string) {
    super(message, 'RECOVERY');
  }
}
/** Thrown for any DB access while the database is halted for corruption recovery. */
export class DatabaseHaltedError extends DbError {
  constructor() {
    super('Database is halted for recovery', 'HALTED');
  }
}

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_CONSTRAINT = 19;
const SQLITE_NOTADB = 26;

function extractCode(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as { errcode?: unknown; message?: unknown };
  // node:sqlite exposes the (extended) result code as `errcode`.
  if (typeof e.errcode === 'number') return e.errcode;
  // expo-sqlite (Android) message format: "... Error code 19: FOREIGN KEY constraint failed"
  const msg = typeof e.message === 'string' ? e.message : String(err);
  const m = /Error code (\d+)/.exec(msg);
  return m ? Number(m[1]) : undefined;
}

function messageOf(err: unknown): string {
  if (typeof err === 'object' && err !== null && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
}

function constraintKind(msg: string): { kind: ConstraintKind; target: string | null } {
  const m = /(UNIQUE|FOREIGN KEY|CHECK|NOT NULL|PRIMARY KEY) constraint failed(?::\s*([^\n]+))?/i.exec(msg);
  if (!m) return { kind: 'other', target: null };
  const raw = (m[1] ?? '').toUpperCase();
  const kind: ConstraintKind =
    raw === 'UNIQUE'
      ? 'unique'
      : raw === 'FOREIGN KEY'
        ? 'foreignKey'
        : raw === 'CHECK'
          ? 'check'
          : raw === 'NOT NULL'
            ? 'notNull'
            : 'primaryKey';
  // For CHECK the "target" is the expression text from the schema (no user values).
  return { kind, target: m[2]?.trim() ?? null };
}

/** Map any driver error to a typed DbError. Already-typed errors pass through. */
export function mapSqliteError(err: unknown): DbError {
  if (err instanceof DbError) return err;
  const code = extractCode(err);
  const msg = messageOf(err);
  const primary = code === undefined ? undefined : code & 0xff;

  if (primary === SQLITE_CONSTRAINT || /constraint failed/i.test(msg)) {
    const { kind, target } = constraintKind(msg);
    return new ConstraintError(kind, target, code);
  }
  if (primary === SQLITE_CORRUPT || primary === SQLITE_NOTADB || /malformed|file is not a database/i.test(msg)) {
    return new CorruptionError(undefined, code);
  }
  if (primary === SQLITE_FULL || /database or disk is full/i.test(msg)) return new StorageFullError(code);
  if (primary === SQLITE_BUSY || primary === SQLITE_LOCKED) return new BusyError(undefined, code);
  return new DbError('Database operation failed', 'SQLITE', code);
}
