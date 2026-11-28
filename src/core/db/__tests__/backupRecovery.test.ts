/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { BackupService } from '../backup/backupService';
import { startDatabase } from '../bootstrap';
import { Database } from '../database';
import { BackupError, RecoveryError } from '../errors';
import { MIGRATIONS } from '../migrations';
import { runMigrations } from '../migrations/runner';
import type { Migration } from '../migrations/types';
import { readActivePointer } from '../recovery/activePointer';
import { createQuarantineSnapshot, verifyQuarantineMaster } from '../recovery/quarantine';
import { RecoveryService } from '../recovery/recoveryService';
import { storagePaths } from '../storagePaths';
import { nodeDriver } from '../testing/nodeDriver';
import { createNodeFileStore } from '../testing/nodeFileStore';
import { createTestProfile, makeTempDir, openTestDb, type TestEnv } from '../testing/harness';

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const V2: Migration = { version: 2, name: 'add_t2', sql: 'CREATE TABLE t2 (x INTEGER) STRICT;' };

let env: TestEnv;
beforeEach(async () => {
  env = await openTestDb();
});
afterEach(() => env.cleanup());

const deps = (fsOverride?: ReturnType<typeof createNodeFileStore>) => ({
  driver: nodeDriver,
  fs: fsOverride ?? env.fs,
  paths: env.paths,
  now: env.clock.now,
});

describe('verified backups before migration (D8, R3, R4)', () => {
  it('creates a VACUUM INTO backup, verifies it on a working copy and records sha256 + counts', async () => {
    await createTestProfile(env, 'Alice');
    const svc = new BackupService(deps());
    const entry = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    const file = path.join(env.paths.backupsDir, entry.file);
    expect(existsSync(file)).toBe(true);
    expect(entry.sha256).toBe(sha(file));
    expect(entry.rowCounts.profiles).toBe(1);
    expect(await svc.listVerified()).toEqual([entry]);
    expect(await svc.checksumMatches(entry)).toBe(true);
    // verification working copies are cleaned up
    expect((await env.fs.list(env.paths.workDir)).filter((n) => n.endsWith('.db'))).toEqual([]);
  });

  it('R4: blocks with insufficientStorage when there is not enough space — nothing written', async () => {
    await createTestProfile(env, 'Alice');
    const tight = createNodeFileStore({ availableBytes: () => 1000 });
    const svc = new BackupService(deps(tight));
    await expect(env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'))).rejects.toMatchObject({
      reason: 'insufficientStorage',
    });
    expect(await svc.listVerified()).toEqual([]);
  });

  it('R4: a migration never runs without a verified backup', async () => {
    await createTestProfile(env, 'Alice');
    const tight = createNodeFileStore({ availableBytes: () => 1000 });
    const svc = new BackupService(deps(tight));
    await expect(
      runMigrations(env.db, [...MIGRATIONS, V2], { beforeMigrate: (c, from) => svc.createVerifiedBackup(c, from, 'aurum-data.db').then(() => undefined) }),
    ).rejects.toBeInstanceOf(BackupError);
    expect(await env.db.withWriteConnection((c) => c.get<{ user_version: number }>('PRAGMA user_version'))).toEqual({ user_version: 1 });
  });

  it('verification failure removes the unverified file and blocks', async () => {
    await createTestProfile(env, 'Alice');
    const svc = new BackupService(deps());
    // Sabotage the copy step: the "backup" gets corrupted before verification reads it.
    const fs = env.fs;
    const sabotaged = { ...fs, copy: async (from: string, to: string) => (await fs.copy(from, to), writeFileSync(to, Buffer.alloc(4096, 1))) };
    const bad = new BackupService({ ...deps(), fs: sabotaged });
    await expect(env.db.withWriteConnection((c) => bad.createVerifiedBackup(c, 1, 'aurum-data.db'))).rejects.toMatchObject({
      reason: 'verificationFailed',
    });
    expect((await fs.list(env.paths.backupsDir)).filter((n) => n.endsWith('.db'))).toEqual([]);
    expect(await svc.listVerified()).toEqual([]);
  });

  it('R3: older backups are pruned only after a newer verified backup + successful migration; latest kept', async () => {
    await createTestProfile(env, 'Alice');
    const svc = new BackupService(deps());
    const first = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    env.clock.advance(1000);
    const second = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    expect((await svc.listVerified()).map((b) => b.file)).toEqual([first.file, second.file]);
    const removed = await svc.pruneAfterSuccessfulMigration(second);
    expect(removed).toEqual([first.file]);
    expect((await svc.listVerified()).map((b) => b.file)).toEqual([second.file]);
    expect(existsSync(path.join(env.paths.backupsDir, second.file))).toBe(true);
  });

  it('R3: if the newest backup no longer matches its checksum, nothing is pruned', async () => {
    await createTestProfile(env, 'Alice');
    const svc = new BackupService(deps());
    const first = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    env.clock.advance(1000);
    const second = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    appendFileSync(path.join(env.paths.backupsDir, second.file), 'x');
    expect(await svc.pruneAfterSuccessfulMigration(second)).toEqual([]);
    expect(existsSync(path.join(env.paths.backupsDir, first.file))).toBe(true);
  });
});

describe('quarantine snapshot (plan rev. 3 §9.3)', () => {
  async function dbWithWal() {
    await env.db.withWriteConnection((c) => c.exec('PRAGMA wal_autocheckpoint = 0'));
    await createTestProfile(env, 'Alice');
    expect(existsSync(path.join(env.dir, 'aurum-data.db-wal'))).toBe(true);
  }

  it('copies db + wal + shm with a before/after/copy checksum proof, freezes the db, never touches the original', async () => {
    await dbWithWal();
    const main = path.join(env.dir, 'aurum-data.db');
    const wal = `${main}-wal`;
    const before = { main: sha(main), wal: sha(wal) };
    const { dir, manifest } = await createQuarantineSnapshot({ db: env.db, fs: env.fs, paths: env.paths, activeName: 'aurum-data.db', now: env.clock.now });
    expect(manifest.consistent).toBe(true);
    expect(manifest.files.map((f) => f.name).sort()).toEqual(['aurum-data.db', 'aurum-data.db-shm', 'aurum-data.db-wal']);
    expect(manifest.files.find((f) => f.name === 'aurum-data.db')?.sha256).toBe(before.main);
    expect(await verifyQuarantineMaster(env.fs, dir, manifest)).toBe(true);
    expect(env.db.isHalted).toBe(true);
    expect({ main: sha(main), wal: sha(wal) }).toEqual(before); // original byte-identical
    await expect(env.db.write(async () => undefined)).rejects.toMatchObject({ code: 'HALTED' });
  });

  it('detects a file changing during the copy, discards that attempt and retries; fails safely after max attempts', async () => {
    await dbWithWal();
    const shm = path.join(env.dir, 'aurum-data.db-shm');
    let attempts = 0;
    const result = await createQuarantineSnapshot({
      db: env.db,
      fs: env.fs,
      paths: env.paths,
      activeName: 'aurum-data.db',
      now: env.clock.now,
      afterCopyHook: async (attempt) => {
        attempts = attempt;
        if (attempt === 1) appendFileSync(shm, Buffer.from([1])); // simulate a concurrent change
      },
    });
    expect(attempts).toBe(2);
    expect(result.manifest.attempts).toBe(2);

    await expect(
      createQuarantineSnapshot({
        db: env.db,
        fs: env.fs,
        paths: env.paths,
        activeName: 'aurum-data.db',
        now: () => env.clock.now() + 1,
        maxAttempts: 2,
        afterCopyHook: async () => appendFileSync(shm, Buffer.from([2])),
      }),
    ).rejects.toBeInstanceOf(RecoveryError);
    expect(await env.fs.exists(path.join(env.paths.quarantineDir, String(env.clock.now() + 1)))).toBe(false);
  });

  it('stays frozen and changes nothing when there is not enough space', async () => {
    await dbWithWal();
    const main = path.join(env.dir, 'aurum-data.db');
    const before = sha(main);
    await expect(
      createQuarantineSnapshot({ db: env.db, fs: createNodeFileStore({ availableBytes: () => 10 }), paths: env.paths, activeName: 'aurum-data.db', now: env.clock.now }),
    ).rejects.toBeInstanceOf(RecoveryError);
    expect(env.db.isHalted).toBe(true);
    expect(sha(main)).toBe(before);
    expect(await env.fs.list(env.paths.quarantineDir)).toEqual([]);
  });
});

describe('validated recovery (plan rev. 3 §9.5)', () => {
  it('Retry: a healthy original is confirmed via a working copy of the master (master untouched)', async () => {
    await env.db.withWriteConnection((c) => c.exec('PRAGMA wal_autocheckpoint = 0'));
    await createTestProfile(env, 'Alice');
    const snap = await createQuarantineSnapshot({ db: env.db, fs: env.fs, paths: env.paths, activeName: 'aurum-data.db', now: env.clock.now });
    const masterHashes = snap.manifest.files.map((f) => sha(path.join(snap.dir, f.name)));
    const check = await new RecoveryService(deps()).checkOriginalViaQuarantine(snap.dir, snap.manifest);
    expect(check.ok).toBe(true);
    expect(check.rowCounts.profiles).toBe(1); // WAL content was included
    expect(snap.manifest.files.map((f) => sha(path.join(snap.dir, f.name)))).toEqual(masterHashes);
  });

  it('Restore: validates the backup, requires confirmation, writes a NEW file and switches at next start', async () => {
    await createTestProfile(env, 'Alice');
    const svc = new BackupService(deps());
    const entry = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    const recovery = new RecoveryService(deps());
    const plan = await recovery.prepareRestore(entry);
    expect(plan.check.ok).toBe(true);
    expect(plan.summary.profiles).toBe(1);
    await expect(recovery.confirmRestore(plan, false)).rejects.toBeInstanceOf(RecoveryError);
    const originalHash = sha(path.join(env.dir, 'aurum-data.db'));
    const name = await recovery.confirmRestore(plan, true);
    expect(name).toMatch(/^aurum-data\.restored-\d+\.db$/);
    expect((await readActivePointer(env.fs, env.paths)).activeName).toBe(name);
    expect(sha(path.join(env.dir, 'aurum-data.db'))).toBe(originalHash); // original untouched
  });

  it('Restore refuses a backup whose checksum changed', async () => {
    await createTestProfile(env, 'Alice');
    const svc = new BackupService(deps());
    const entry = await env.db.withWriteConnection((c) => svc.createVerifiedBackup(c, 1, 'aurum-data.db'));
    appendFileSync(path.join(env.paths.backupsDir, entry.file), 'tamper');
    const plan = await new RecoveryService(deps()).prepareRestore(entry);
    expect(plan.check).toMatchObject({ ok: false, problems: ['backup_checksum'] });
    await expect(new RecoveryService(deps()).confirmRestore(plan, true)).rejects.toBeInstanceOf(RecoveryError);
  });

  it('Reset (R5): requires typing RESET and a final confirmation; original kept', async () => {
    const recovery = new RecoveryService(deps());
    await expect(recovery.confirmReset('reset', true)).rejects.toBeInstanceOf(RecoveryError);
    await expect(recovery.confirmReset('RESET', false)).rejects.toBeInstanceOf(RecoveryError);
    const name = await recovery.confirmReset('RESET', true);
    expect((await readActivePointer(env.fs, env.paths)).activeName).toBe(name);
    expect(existsSync(path.join(env.dir, 'aurum-data.db'))).toBe(true);
  });
});

describe('startup (bootstrap)', () => {
  it('fresh install → ready, migrated, reader open', async () => {
    const dir = makeTempDir();
    const r = await startDatabase({ driver: nodeDriver, fs: createNodeFileStore(), paths: storagePaths(dir), now: Date.now, keyEraser: null });
    expect(r.status).toBe('ready');
    if (r.status === 'ready') {
      expect(r.migrated).toEqual([1]);
      expect(r.db.isReady).toBe(true);
      await r.db.close();
    }
  });

  it('garbage database file → recovery with a consistent quarantine copy; original untouched', async () => {
    const dir = makeTempDir();
    const main = path.join(dir, 'aurum-data.db');
    writeFileSync(main, Buffer.alloc(8192, 0x41));
    const before = sha(main);
    const r = await startDatabase({ driver: nodeDriver, fs: createNodeFileStore(), paths: storagePaths(dir), now: Date.now, keyEraser: null });
    expect(r.status).toBe('recovery');
    if (r.status === 'recovery') {
      expect(r.quarantine?.manifest.consistent).toBe(true);
      expect(r.quarantine?.manifest.files[0]?.sha256).toBe(before);
    }
    expect(sha(main)).toBe(before);
  });

  it('opens the database named by db-active.json (restored file) at next start', async () => {
    await createTestProfile(env, 'Alice');
    const entry = await env.db.withWriteConnection((c) => new BackupService(deps()).createVerifiedBackup(c, 1, 'aurum-data.db'));
    const recovery = new RecoveryService(deps());
    const name = await recovery.confirmRestore(await recovery.prepareRestore(entry), true);
    const r = await startDatabase({ driver: nodeDriver, fs: env.fs, paths: env.paths, now: Date.now, keyEraser: null });
    expect(r.status).toBe('ready');
    if (r.status === 'ready') {
      expect(r.activeName).toBe(name);
      expect(await r.db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM profiles'))).toEqual({ n: 1 });
      await r.db.close();
    }
  });

  it('refuses a newer database (error status, nothing changed)', async () => {
    await env.db.withWriteConnection((c) => c.exec('PRAGMA user_version = 42'));
    await env.db.close();
    const r = await startDatabase({ driver: nodeDriver, fs: env.fs, paths: env.paths, now: Date.now, keyEraser: null });
    expect(r).toMatchObject({ status: 'error', error: { reason: 'newerDatabase' } });
    env.db = await Database.open({ driver: nodeDriver, location: env.db.location });
  });
});
