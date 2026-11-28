import { LATEST_SCHEMA_VERSION } from '../migrations';
import type { SqlConnection, SqlDriver } from '../driver';
import { BackupError, mapSqliteError } from '../errors';
import { pathJoin, readJsonFile, sqliteFileSet, writeTextAtomic, type FileStore } from '../files/fileStore';
import type { StoragePaths } from '../storagePaths';

export type BackupEntry = {
  file: string;
  fromVersion: number;
  createdAt: number;
  sha256: string;
  sizeBytes: number;
  rowCounts: Record<string, number>;
};

type Manifest = { version: 1; backups: BackupEntry[] };

const MARGIN_BYTES = 1024 * 1024;

/** SQL string literal for a path produced by this code (never user input). */
function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function tableCounts(conn: Pick<SqlConnection, 'all' | 'get'>): Promise<Record<string, number>> {
  const tables = await conn.all<{ name: string }>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    // Identifier from sqlite_schema of our own database, quoted.
    const r = await conn.get<{ n: number }>(`SELECT count(*) AS n FROM "${name.replace(/"/g, '""')}"`);
    counts[name] = r?.n ?? 0;
  }
  return counts;
}

/** Full verification of a database file through a separate connection to a WORKING COPY. */
export async function verifyDatabaseCopy(args: {
  driver: SqlDriver;
  fs: FileStore;
  paths: StoragePaths;
  sourcePath: string;
  /** Extra sibling files to copy with the main file (e.g. a -wal), as [sourcePath, suffix]. */
  siblings?: [string, string][];
  label: string;
  now: () => number;
}): Promise<{ ok: boolean; problems: string[]; userVersion: number; rowCounts: Record<string, number> }> {
  const { driver, fs, paths } = args;
  await fs.ensureDir(paths.workDir);
  const workName = `verify-${args.label}-${args.now()}.db`;
  const workPath = pathJoin(paths.workDir, workName);
  const set = sqliteFileSet(workPath);
  const problems: string[] = [];
  let userVersion = -1;
  let rowCounts: Record<string, number> = {};
  try {
    await fs.copy(args.sourcePath, workPath);
    for (const [src, suffix] of args.siblings ?? []) await fs.copy(src, `${workPath}${suffix}`);
    const conn = await driver.open({ directory: paths.workDir, name: workName }, { newConnection: true });
    try {
      const integrity = await conn.all<{ integrity_check: string }>('PRAGMA integrity_check');
      if (!(integrity.length === 1 && integrity[0]?.integrity_check === 'ok')) problems.push('integrity_check');
      const fk = await conn.all('PRAGMA foreign_key_check');
      if (fk.length > 0) problems.push('foreign_key_check');
      userVersion = (await conn.get<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? -1;
      if (userVersion > LATEST_SCHEMA_VERSION) problems.push('newer_schema');
      rowCounts = await tableCounts(conn);
    } finally {
      await conn.close().catch(() => undefined);
    }
  } catch (e) {
    problems.push(`open_failed:${mapSqliteError(e).code}`);
  } finally {
    for (const p of [set.main, set.wal, set.shm, set.journal]) await fs.remove(p).catch(() => undefined);
  }
  return { ok: problems.length === 0, problems, userVersion, rowCounts };
}

/**
 * Verified backups before migrations (D8, R3, R4).
 * - Blocks (BackupError 'insufficientStorage') if space for backup + verification copy is missing. No bypass.
 * - Backup = VACUUM INTO (consistent snapshot of committed data; NOT a repair tool).
 * - Verified on a separate working copy: integrity_check, foreign_key_check, user_version, per-table row counts.
 * - SHA-256 + size + counts recorded in backups/manifest.json (atomic write).
 * - Retention: the newest verified backup is kept indefinitely; older ones are removed only by
 *   pruneAfterSuccessfulMigration(), which the caller invokes only after the migration succeeded
 *   AND the migrated database passed integrity_check and foreign_key_check.
 */
export class BackupService {
  constructor(
    private readonly deps: { driver: SqlDriver; fs: FileStore; paths: StoragePaths; now: () => number },
  ) {}

  private get manifestPath() {
    return pathJoin(this.deps.paths.backupsDir, 'manifest.json');
  }

  async listVerified(): Promise<BackupEntry[]> {
    const m = await readJsonFile<Manifest>(this.deps.fs, this.manifestPath);
    return m?.backups ?? [];
  }

  private async writeManifest(backups: BackupEntry[]): Promise<void> {
    await writeTextAtomic(this.deps.fs, this.manifestPath, JSON.stringify({ version: 1, backups } satisfies Manifest));
  }

  /** Bytes needed: backup + verification working copy + margin. */
  async requiredBytes(activeName: string): Promise<number> {
    const { fs, paths } = this.deps;
    const set = sqliteFileSet(pathJoin(paths.dbDirectory, activeName));
    let total = await fs.size(set.main);
    if (await fs.exists(set.wal)) total += await fs.size(set.wal);
    return total * 2 + MARGIN_BYTES;
  }

  /** Must be called holding the write lock, outside any transaction (migration hook). */
  async createVerifiedBackup(conn: SqlConnection, fromVersion: number, activeName: string): Promise<BackupEntry> {
    const { fs, paths, now } = this.deps;
    await fs.ensureDir(paths.backupsDir);
    const needed = await this.requiredBytes(activeName);
    const available = await fs.availableBytes();
    if (available < needed) {
      throw new BackupError(
        `Not enough free storage to create and verify a backup (need ${Math.ceil(needed / 1048576)} MB)`,
        'insufficientStorage',
      );
    }

    const expectedCounts = await tableCounts(conn);
    const createdAt = now();
    const file = `aurum-data.v${fromVersion}.${createdAt}.db`;
    const backupPath = pathJoin(paths.backupsDir, file);
    if (await fs.exists(backupPath)) throw new BackupError('Backup file already exists', 'io');

    try {
      await conn.exec(`VACUUM INTO ${sqlLiteral(backupPath)}`);
    } catch (e) {
      await fs.remove(backupPath).catch(() => undefined);
      const mapped = mapSqliteError(e);
      throw new BackupError(`Backup could not be written (${mapped.code})`, mapped.code === 'STORAGE_FULL' ? 'insufficientStorage' : 'io');
    }

    const result = await verifyDatabaseCopy({ ...this.deps, sourcePath: backupPath, label: 'backup', now });
    const countsMatch =
      Object.keys(expectedCounts).length === Object.keys(result.rowCounts).length &&
      Object.entries(expectedCounts).every(([t, n]) => result.rowCounts[t] === n);
    if (!result.ok || result.userVersion !== fromVersion || !countsMatch) {
      // Our own unverified artifact; it is not a backup and is removed.
      await fs.remove(backupPath).catch(() => undefined);
      throw new BackupError(
        `Backup verification failed (${[...result.problems, ...(countsMatch ? [] : ['row_counts']), ...(result.userVersion === fromVersion ? [] : ['user_version'])].join(', ')})`,
        'verificationFailed',
      );
    }

    const entry: BackupEntry = {
      file,
      fromVersion,
      createdAt,
      sha256: await fs.sha256(backupPath),
      sizeBytes: await fs.size(backupPath),
      rowCounts: expectedCounts,
    };
    await this.writeManifest([...(await this.listVerified()), entry]);
    return entry;
  }

  /** Re-check a backup file against its manifest checksum before it is used. */
  async checksumMatches(entry: BackupEntry): Promise<boolean> {
    const p = pathJoin(this.deps.paths.backupsDir, entry.file);
    return (await this.deps.fs.exists(p)) && (await this.deps.fs.sha256(p)) === entry.sha256;
  }

  backupPath(entry: BackupEntry): string {
    return pathJoin(this.deps.paths.backupsDir, entry.file);
  }

  /**
   * R3 retention. Caller guarantees: `newest` was just verified, the migration succeeded and the
   * migrated DB passed integrity_check + foreign_key_check. Only then are OLDER verified backups removed.
   */
  async pruneAfterSuccessfulMigration(newest: BackupEntry): Promise<string[]> {
    const all = await this.listVerified();
    if (!all.some((b) => b.file === newest.file)) return [];
    if (!(await this.checksumMatches(newest))) return [];
    const older = all.filter((b) => b.file !== newest.file && b.createdAt <= newest.createdAt);
    await this.writeManifest(all.filter((b) => !older.includes(b)));
    for (const b of older) await this.deps.fs.remove(pathJoin(this.deps.paths.backupsDir, b.file));
    return older.map((b) => b.file);
  }
}
