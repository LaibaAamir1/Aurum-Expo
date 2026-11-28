import { BackupService, verifyDatabaseCopy, type BackupEntry } from '../backup/backupService';
import type { SqlDriver } from '../driver';
import { RecoveryError } from '../errors';
import { pathJoin, readJsonFile, type FileStore } from '../files/fileStore';
import { migrationChecksum } from '../migrations/runner';
import { MIGRATIONS } from '../migrations';
import type { StoragePaths } from '../storagePaths';
import { switchActiveDatabase } from './activePointer';
import { verifyQuarantineMaster, type QuarantineManifest } from './quarantine';

export type CandidateCheck = { ok: boolean; problems: string[]; userVersion: number; rowCounts: Record<string, number> };

export type RestorePlan = {
  backup: BackupEntry;
  check: CandidateCheck;
  /** Shown to the user before confirmation. */
  summary: { createdAt: number; profiles: number; rows: number };
};

/**
 * Validated recovery (plan rev. 3 §9.5). Every check runs on a fresh WORKING COPY; the
 * quarantine master, backups and the original database are never modified. Switching the
 * active database takes effect at the next cold start. Encryption keys are never deleted here.
 */
export class RecoveryService {
  private readonly backups: BackupService;

  constructor(private readonly deps: { driver: SqlDriver; fs: FileStore; paths: StoragePaths; now: () => number }) {
    this.backups = new BackupService(deps);
  }

  async listQuarantines(): Promise<{ dir: string; manifest: QuarantineManifest }[]> {
    const { fs, paths } = this.deps;
    const out: { dir: string; manifest: QuarantineManifest }[] = [];
    for (const name of await fs.list(paths.quarantineDir)) {
      const dir = pathJoin(paths.quarantineDir, name);
      const manifest = await readJsonFile<QuarantineManifest>(fs, pathJoin(dir, 'manifest.json'));
      if (manifest?.consistent) out.push({ dir, manifest });
    }
    return out.sort((a, b) => b.manifest.createdAt - a.manifest.createdAt);
  }

  /** Any quarantine present → orphan-key sweeps must stay disabled (Phase 4). */
  async hasQuarantine(): Promise<boolean> {
    return (await this.listQuarantines()).length > 0;
  }

  private async checkSchemaChecksums(check: CandidateCheck, sourcePath: string, siblings: [string, string][]) {
    // Re-open a working copy to compare applied migration checksums with this build.
    const { driver, fs, paths, now } = this.deps;
    await fs.ensureDir(paths.workDir);
    const name = `checksums-${now()}.db`;
    const p = pathJoin(paths.workDir, name);
    try {
      await fs.copy(sourcePath, p);
      for (const [src, suffix] of siblings) await fs.copy(src, `${p}${suffix}`);
      const conn = await driver.open({ directory: paths.workDir, name }, { newConnection: true });
      try {
        if (check.userVersion >= 1) {
          const rows = await conn.all<{ version: number; checksum: string }>('SELECT version, checksum FROM schema_migrations');
          for (const m of MIGRATIONS.slice(0, check.userVersion)) {
            if (rows.find((r) => r.version === m.version)?.checksum !== migrationChecksum(m)) {
              check.problems.push('migration_checksum');
              check.ok = false;
              break;
            }
          }
        }
      } finally {
        await conn.close().catch(() => undefined);
      }
    } catch {
      check.problems.push('checksum_read_failed');
      check.ok = false;
    } finally {
      for (const s of ['', '-wal', '-shm', '-journal']) await fs.remove(`${p}${s}`).catch(() => undefined);
    }
    return check;
  }

  /** "Retry": is the frozen original actually healthy? Checked on a working copy of the quarantine master. */
  async checkOriginalViaQuarantine(dir: string, manifest: QuarantineManifest): Promise<CandidateCheck> {
    const { fs } = this.deps;
    if (!(await verifyQuarantineMaster(fs, dir, manifest))) {
      throw new RecoveryError('The preserved copy no longer matches its checksums');
    }
    const main = manifest.files.find((f) => f.name === manifest.sourceName);
    if (!main) throw new RecoveryError('Preserved copy is incomplete');
    const wal = manifest.files.find((f) => f.name === `${manifest.sourceName}-wal`);
    // -shm is deliberately not copied: SQLite rebuilds the WAL index from the WAL.
    const siblings: [string, string][] = wal ? [[pathJoin(dir, wal.name), '-wal']] : [];
    const check = await verifyDatabaseCopy({
      ...this.deps,
      sourcePath: pathJoin(dir, main.name),
      siblings,
      label: 'original',
    });
    return this.checkSchemaChecksums(check, pathJoin(dir, main.name), siblings);
  }

  /** Validate a backup (checksum vs manifest, then full checks on a working copy). */
  async prepareRestore(entry: BackupEntry): Promise<RestorePlan> {
    if (!(await this.backups.checksumMatches(entry))) {
      return {
        backup: entry,
        check: { ok: false, problems: ['backup_checksum'], userVersion: -1, rowCounts: {} },
        summary: { createdAt: entry.createdAt, profiles: 0, rows: 0 },
      };
    }
    const path = this.backups.backupPath(entry);
    let check = await verifyDatabaseCopy({ ...this.deps, sourcePath: path, label: 'restore' });
    check = await this.checkSchemaChecksums(check, path, []);
    const rows = Object.entries(check.rowCounts)
      .filter(([t]) => t !== 'schema_migrations')
      .reduce((a, [, n]) => a + n, 0);
    return { backup: entry, check, summary: { createdAt: entry.createdAt, profiles: check.rowCounts.profiles ?? 0, rows } };
  }

  /** After explicit confirmation: copy the validated backup into a NEW active file (next cold start). */
  async confirmRestore(plan: RestorePlan, confirmed: boolean): Promise<string> {
    if (!confirmed) throw new RecoveryError('Restore requires explicit confirmation');
    if (!plan.check.ok) throw new RecoveryError('This backup did not pass validation');
    const { fs, paths, now } = this.deps;
    if (!(await this.backups.checksumMatches(plan.backup))) throw new RecoveryError('Backup changed since it was validated');
    const ts = now();
    const name = `aurum-data.restored-${ts}.db`;
    const target = pathJoin(paths.dbDirectory, name);
    await fs.copy(this.backups.backupPath(plan.backup), target);
    if ((await fs.sha256(target)) !== plan.backup.sha256) {
      await fs.remove(target);
      throw new RecoveryError('Restored copy failed its checksum');
    }
    await switchActiveDatabase(fs, paths, name, 'restore', ts);
    return name;
  }

  /** R5: typed "RESET" AND a final confirmation. A new empty database becomes active at next start. */
  async confirmReset(typed: string, finalConfirmed: boolean): Promise<string> {
    if (typed !== 'RESET' || !finalConfirmed) throw new RecoveryError('Reset requires typing RESET and a final confirmation');
    const ts = this.deps.now();
    const name = `aurum-data.reset-${ts}.db`;
    await switchActiveDatabase(this.deps.fs, this.deps.paths, name, 'reset', ts);
    return name;
  }
}
