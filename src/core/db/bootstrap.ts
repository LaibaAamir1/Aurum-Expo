import { BackupService, type BackupEntry } from './backup/backupService';
import { Database } from './database';
import type { SqlDriver } from './driver';
import { BackupError, CorruptionError, DbError, MigrationError, mapSqliteError } from './errors';
import type { FileStore } from './files/fileStore';
import { ProfileDeletionService, type KeyEraser } from './deletion/profileDeletion';
import { MIGRATIONS } from './migrations';
import { runMigrations } from './migrations/runner';
import { readActivePointer } from './recovery/activePointer';
import { createQuarantineSnapshot, type QuarantineManifest } from './recovery/quarantine';
import type { StoragePaths } from './storagePaths';

export type BootstrapDeps = {
  driver: SqlDriver;
  fs: FileStore;
  paths: StoragePaths;
  now: () => number;
  /** Phase 4 provides the Keystore eraser. Without it, pending deletions stay pending (still hidden). */
  keyEraser: KeyEraser | null;
  onRuntimeCorruption?: (error: CorruptionError) => void;
};

export type BootResult =
  | { status: 'ready'; db: Database; activeName: string; migrated: number[]; resumedDeletions: string[] }
  | { status: 'recovery'; activeName: string; quarantine: { dir: string; manifest: QuarantineManifest } | null; reason: string }
  | { status: 'error'; error: DbError };

async function quickCheckOk(db: Database): Promise<boolean> {
  return db.withWriteConnection(async (conn) => {
    const rows = await conn.all<{ quick_check: string }>('PRAGMA quick_check');
    return rows.length === 1 && rows[0]?.quick_check === 'ok';
  });
}

async function fullCheckOk(db: Database): Promise<boolean> {
  return db.withWriteConnection(async (conn) => {
    const integrity = await conn.all<{ integrity_check: string }>('PRAGMA integrity_check');
    const fk = await conn.all('PRAGMA foreign_key_check');
    return integrity.length === 1 && integrity[0]?.integrity_check === 'ok' && fk.length === 0;
  });
}

/**
 * Startup sequence (plan rev. 3 §1.4). No screen can query the database before 'ready'.
 * Corruption at any step → quarantine snapshot → 'recovery'. The original is never repaired.
 */
export async function startDatabase(deps: BootstrapDeps): Promise<BootResult> {
  const { fs, paths, now } = deps;
  await fs.ensureDir(paths.dbDirectory);
  const pointer = await readActivePointer(fs, paths);
  const activeName = pointer.activeName;
  let db: Database | null = null;

  const enterRecovery = async (reason: string): Promise<BootResult> => {
    try {
      const quarantine = (await fs.exists(`${paths.dbDirectory}/${activeName}`))
        ? await createQuarantineSnapshot({ db, fs, paths, activeName, now })
        : null;
      return { status: 'recovery', activeName, quarantine, reason };
    } catch (e) {
      // Could not preserve (e.g. no space): stay frozen, change nothing, report.
      return { status: 'recovery', activeName, quarantine: null, reason: `${reason}; preservation failed: ${e instanceof Error ? e.message : 'error'}` };
    }
  };

  try {
    db = await Database.open({
      driver: deps.driver,
      location: { directory: paths.dbDirectory, name: activeName },
      onCorruption: deps.onRuntimeCorruption,
    });
    if (!(await quickCheckOk(db))) return enterRecovery('quick_check failed');

    const backups = new BackupService({ driver: deps.driver, fs, paths, now });
    let newestBackup: BackupEntry | null = null;
    const migration = await runMigrations(db, MIGRATIONS, {
      now,
      beforeMigrate: async (conn, fromVersion) => {
        newestBackup = await backups.createVerifiedBackup(conn, fromVersion, activeName);
      },
    });

    if (migration.applied.length > 0 || newestBackup) {
      if (!(await fullCheckOk(db))) return enterRecovery('post-migration integrity check failed');
      if (newestBackup) await backups.pruneAfterSuccessfulMigration(newestBackup);
    } else {
      const fk = await db.withWriteConnection((conn) => conn.all('PRAGMA foreign_key_check'));
      if (fk.length > 0) return enterRecovery('foreign_key_check failed');
    }

    await db.openReader();

    let resumedDeletions: string[] = [];
    if (deps.keyEraser) resumedDeletions = await new ProfileDeletionService(db, deps.keyEraser, now).resumePending();

    return { status: 'ready', db, activeName, migrated: migration.applied, resumedDeletions };
  } catch (e) {
    const err = mapSqliteError(e);
    if (err instanceof CorruptionError) return enterRecovery('database file is damaged');
    if (err instanceof MigrationError || err instanceof BackupError) return { status: 'error', error: err };
    return { status: 'error', error: err };
  }
}
