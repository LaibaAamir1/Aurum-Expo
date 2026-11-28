import type { Database } from '../database';
import { RecoveryError } from '../errors';
import { pathJoin, sqliteFileSet, writeTextAtomic, type FileStore } from '../files/fileStore';
import type { StoragePaths } from '../storagePaths';

export type QuarantineFile = { name: string; sizeBytes: number; sha256: string };

export type QuarantineManifest = {
  version: 1;
  createdAt: number;
  /** Name of the original database the snapshot was taken from. */
  sourceName: string;
  files: QuarantineFile[];
  /** true only when before == after == copy hashes for every file (consistency proof). */
  consistent: true;
  attempts: number;
};

const MARGIN_BYTES = 1024 * 1024;

/**
 * Corruption quarantine (plan rev. 3 §9.3).
 *
 * 1. Freeze: refuse new writes/reads, wait for the in-flight transaction (write lock) and
 *    reads to finish. Connections stay OPEN (closing may checkpoint the WAL into the original).
 * 2. Space check (no space → stay frozen, touch nothing).
 * 3–5. Hash every existing file (main, -wal, -shm, -journal), copy byte-for-byte, hash the
 *    copies and hash the originals AGAIN.
 * 6. Consistency proof: before == after == copy for every file. Otherwise discard that
 *    attempt's copies only and retry (max 3), then fail safely.
 * 7. Manifest. 8. The quarantine master is never opened by SQLite.
 *
 * The original files are never written, checkpointed, vacuumed, renamed or deleted here.
 */
export async function createQuarantineSnapshot(args: {
  db: Database | null;
  fs: FileStore;
  paths: StoragePaths;
  activeName: string;
  now: () => number;
  maxAttempts?: number;
  /** Test hook: runs between copying and the "after" hashes. */
  afterCopyHook?: (attempt: number) => Promise<void>;
}): Promise<{ dir: string; manifest: QuarantineManifest }> {
  const { fs, paths, activeName, now } = args;
  if (args.db && !args.db.isHalted) await args.db.freeze();

  const set = sqliteFileSet(activeName);
  const names: string[] = [];
  for (const n of [set.main, set.wal, set.shm, set.journal]) {
    if (await fs.exists(pathJoin(paths.dbDirectory, n))) names.push(n);
  }
  if (!names.includes(set.main)) throw new RecoveryError('The database file to preserve does not exist');

  let total = 0;
  for (const n of names) total += await fs.size(pathJoin(paths.dbDirectory, n));
  if ((await fs.availableBytes()) < total + MARGIN_BYTES) {
    throw new RecoveryError(`Not enough free storage to preserve the damaged database (need ${Math.ceil((total + MARGIN_BYTES) / 1048576)} MB)`);
  }

  await fs.ensureDir(paths.quarantineDir);
  const createdAt = now();
  const dir = pathJoin(paths.quarantineDir, String(createdAt));
  const maxAttempts = args.maxAttempts ?? 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await fs.removeDir(dir);
    await fs.ensureDir(dir);
    const before: Record<string, string> = {};
    for (const n of names) before[n] = await fs.sha256(pathJoin(paths.dbDirectory, n));
    for (const n of names) await fs.copy(pathJoin(paths.dbDirectory, n), pathJoin(dir, n));
    if (args.afterCopyHook) await args.afterCopyHook(attempt);
    const copies: Record<string, string> = {};
    const after: Record<string, string> = {};
    for (const n of names) copies[n] = await fs.sha256(pathJoin(dir, n));
    for (const n of names) after[n] = await fs.sha256(pathJoin(paths.dbDirectory, n));

    const consistent = names.every((n) => before[n] === after[n] && before[n] === copies[n]);
    if (consistent) {
      const files: QuarantineFile[] = [];
      for (const n of names) files.push({ name: n, sizeBytes: await fs.size(pathJoin(dir, n)), sha256: copies[n] as string });
      const manifest: QuarantineManifest = { version: 1, createdAt, sourceName: activeName, files, consistent: true, attempts: attempt };
      await writeTextAtomic(fs, pathJoin(dir, 'manifest.json'), JSON.stringify(manifest));
      return { dir, manifest };
    }
  }
  await fs.removeDir(dir);
  throw new RecoveryError('A consistent copy of the damaged database could not be made; nothing was changed');
}

export async function verifyQuarantineMaster(fs: FileStore, dir: string, manifest: QuarantineManifest): Promise<boolean> {
  for (const f of manifest.files) {
    const p = pathJoin(dir, f.name);
    if (!(await fs.exists(p)) || (await fs.sha256(p)) !== f.sha256) return false;
  }
  return true;
}
