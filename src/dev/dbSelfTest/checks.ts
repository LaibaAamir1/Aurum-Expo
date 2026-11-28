/**
 * DEVELOPMENT ONLY — on-device verification (Phase 3 plan rev. 3 §10.3) under Hermes in the
 * Android development build. Uses only throwaway files in the app cache directory; never opens
 * aurum-data.db and never uses the test codec. Excluded from release bundles (see verify:bundle).
 */
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { verifyDatabaseCopy } from '@/core/db/backup/backupService';
import { Database } from '@/core/db/database';
import { expoDriver } from '@/core/db/expoDriver';
import { ConstraintError, CorruptionError, mapSqliteError } from '@/core/db/errors';
import { expoFileStore as fs } from '@/core/db/files/expoFileStore';
import { pathJoin } from '@/core/db/files/fileStore';
import { MIGRATIONS } from '@/core/db/migrations';
import { runMigrations } from '@/core/db/migrations/runner';
import { createQuarantineSnapshot, verifyQuarantineMaster } from '@/core/db/recovery/quarantine';
import { RecoveryService } from '@/core/db/recovery/recoveryService';
import { displayNameKey } from '@/core/db/repositories/profilesRepository';
import { moodPayloadV1, weatherSnapshotV1 } from '@/core/db/schemas/payloads';
import { storagePaths } from '@/core/db/storagePaths';
import { utf8Decode, utf8Encode } from '@/core/encoding/utf8';
import { deviceTimeZone, offsetMinutesAt, wallClockToInstant } from '@/core/time/zonedTime';

export const SELF_TEST_MARKER = 'AURUM_DEV_SELF_TEST_DO_NOT_SHIP';

export type CheckResult = { id: number; name: string; ok: boolean; details: Record<string, unknown> };

export type SelfTestReport = {
  marker: typeof SELF_TEST_MARKER;
  startedAt: string;
  durationMs: number;
  device: Record<string, unknown>;
  passed: number;
  failed: number;
  results: CheckResult[];
};

const SHA256_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function cacheRoot(): string {
  return Paths.cache.uri.replace(/^file:\/\//, '').replace(/\/+$/, '');
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

async function freshDb(root: string, name: string) {
  const paths = storagePaths(root);
  const db = await Database.open({ driver: expoDriver, location: { directory: root, name } });
  await runMigrations(db, MIGRATIONS);
  await db.openReader();
  return { db, paths };
}

const PROFILE_SQL = `INSERT INTO profiles (id, display_name, display_name_key, pin_kdf_salt, pin_kdf_params,
  recovery_enabled, biometric_enabled, key_version, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', 0, 0, 1, 1, 1)`;
const PID = '00000000-0000-4000-8000-000000000001';

export async function runSelfTest(onProgress?: (r: CheckResult) => void): Promise<SelfTestReport> {
  const started = Date.now();
  const root = pathJoin(cacheRoot(), `aurum-selftest-${started}`);
  await fs.ensureDir(root);
  const results: CheckResult[] = [];

  const check = async (id: number, name: string, fn: () => Promise<Record<string, unknown>>) => {
    let r: CheckResult;
    try {
      r = { id, name, ok: true, details: await fn() };
    } catch (e) {
      r = { id, name, ok: false, details: { error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) } };
    }
    results.push(r);
    onProgress?.(r);
  };

  const hermes = typeof (globalThis as { HermesInternal?: unknown }).HermesInternal === 'object';
  const constants = (Platform.constants ?? {}) as Record<string, unknown>;
  const device = {
    os: Platform.OS,
    apiLevel: Platform.Version,
    release: constants.Release,
    manufacturer: constants.Manufacturer,
    model: constants.Model,
    hermes,
    dev: __DEV__,
  };

  // 1. Hermes
  await check(1, 'Hermes engine', async () => {
    assert(hermes, 'global.HermesInternal is missing: not running on Hermes');
    return { hermes, os: Platform.OS, apiLevel: Platform.Version };
  });

  // 2. Zod 4 jitless
  await check(2, 'Zod 4 (jitless) schemas', async () => {
    const ok = moodPayloadV1.safeParse({ moodId: 'good', tagIds: ['sleep'], recordedTzName: 'Asia/Karachi' });
    const bad = moodPayloadV1.safeParse({ moodId: '', tagIds: 'x' });
    const extra = moodPayloadV1.safeParse({ moodId: 'good', tagIds: [], recordedTzName: 'UTC', injected: 1 });
    const weather = weatherSnapshotV1.safeParse({
      provider: 'open-meteo',
      location: { latitude: 24.86, longitude: 67.0 },
      current: { temperatureC: 30, apparentTemperatureC: 33, weatherCode: 1, humidityPct: 60, windSpeedKmh: 12 },
      hourly: [],
      daily: [{ date: '2026-11-27', minC: 20, maxC: 31, weatherCode: 2 }],
    });
    assert(ok.success && !bad.success && !extra.success && weather.success, 'unexpected validation result');
    return { validAccepted: ok.success, invalidRejected: !bad.success, unknownKeyRejected: !extra.success };
  });

  // 3. expo-file-system operations
  await check(3, 'expo-file-system operations', async () => {
    const a = pathJoin(root, 'fs-a.txt');
    const b = pathJoin(root, 'fs-b.txt');
    const c = pathJoin(root, 'fs-c.txt');
    await fs.writeText(a, 'hello aurum');
    assert((await fs.readText(a)) === 'hello aurum', 'write/read mismatch');
    await fs.copy(a, b);
    let copyRefused = false;
    try {
      await fs.copy(a, b);
    } catch {
      copyRefused = true;
    }
    await fs.writeText(c, 'old');
    await fs.move(b, c); // overwrite
    assert((await fs.readText(c)) === 'hello aurum' && !(await fs.exists(b)), 'move/overwrite failed');
    const names = await fs.list(root);
    const handle = new File(`file://${a}`).open();
    const chunk1 = await handle.readBytes(5);
    const chunk2 = await handle.readBytes(100);
    handle.close();
    const chunked = utf8Decode(chunk1) + utf8Decode(chunk2);
    await fs.remove(a);
    const free = await fs.availableBytes();
    assert(chunked === 'hello aurum', 'chunked read mismatch');
    assert(!(await fs.exists(a)), 'delete failed');
    assert(free > 0, 'availableDiskSpace not positive');
    return { copyRefusedWhenExists: copyRefused, listed: names.length, chunkedRead: true, availableMB: Math.round(free / 1048576) };
  });

  // 4. SHA-256 (native digest)
  await check(4, 'SHA-256 file digests', async () => {
    const p = pathJoin(root, 'abc.bin');
    await new File(`file://${p}`).write(utf8Encode('abc'));
    const h = await fs.sha256(p);
    assert(h === SHA256_ABC, `test vector mismatch: ${h}`);
    const big = pathJoin(root, 'big.bin');
    const bytes = new Uint8Array(10 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i & 0xff;
    await new File(`file://${big}`).write(bytes);
    const t0 = Date.now();
    const h1 = await fs.sha256(big);
    const ms = Date.now() - t0;
    const big2 = pathJoin(root, 'big2.bin');
    await fs.copy(big, big2);
    const h2 = await fs.sha256(big2);
    bytes[123] = (bytes[123] ?? 0) ^ 1;
    await new File(`file://${big2}`).write(bytes);
    const h3 = await fs.sha256(big2);
    assert(h1 === h2, 'copy hash differs');
    assert(h3 !== h1, 'one-byte change not detected');
    return { vector: 'abc ok', tenMbMs: ms, mbPerSec: Math.round((10 / Math.max(ms, 1)) * 1000) };
  });

  // 5. expo-sqlite behaviour + schema v1 on the device SQLite
  await check(5, 'expo-sqlite connections, WAL, FK, STRICT, VACUUM INTO', async () => {
    const { db, paths } = await freshDb(root, 'st5.db');
    const details: Record<string, unknown> = {};
    await db.withWriteConnection(async (w) => {
      const v = await w.get<{ v: string }>('SELECT sqlite_version() AS v');
      details.sqliteVersion = v?.v;
      // FK pragma is a no-op inside a transaction
      await w.exec('BEGIN');
      await w.exec('PRAGMA foreign_keys = OFF');
      const inside = await w.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
      await w.exec('ROLLBACK');
      details.fkUnchangedInsideTx = inside?.foreign_keys === 1;
      assert(inside?.foreign_keys === 1, 'foreign_keys changed inside a transaction');
      // connection isolation (temp tables are per-connection)
      await w.exec('CREATE TEMP TABLE conn_probe (x INTEGER)');
      // reader must not see uncommitted writes
      await w.exec('BEGIN IMMEDIATE');
      await w.run(PROFILE_SQL, [PID, 'Probe', 'probe', new Uint8Array(16)]);
    });
    const seen = await db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM profiles'));
    const tempVisible = await db
      .read((q) => q.get('SELECT * FROM temp.conn_probe'))
      .then(() => true)
      .catch(() => false);
    await db.withWriteConnection((w) => w.exec('ROLLBACK'));
    details.readerSeesUncommitted = seen?.n !== 0;
    details.separateConnections = !tempVisible;
    assert(seen?.n === 0, 'reader saw uncommitted data');
    assert(!tempVisible, 'useNewConnection did not create a separate connection');
    // STRICT + json_valid
    const strict = await db
      .write((tx) => tx.run('INSERT INTO challenge_level (id, level_number, title, description) VALUES (?, ?, ?, ?)', ['x', 'abc', 't', 'd']))
      .then(() => false)
      .catch(() => true);
    const json = await db.read((q) => q.get<{ j: number }>(`SELECT json_valid('{"a":1}') AS j`));
    details.strictRejectsText = strict;
    details.jsonValid = json?.j === 1;
    assert(strict && json?.j === 1, 'STRICT/json_valid failed');
    // VACUUM INTO + verification on a working copy
    const backupPath = pathJoin(root, 'st5-backup.db');
    await db.withWriteConnection((w) => w.exec(`VACUUM INTO '${backupPath}'`));
    const verified = await verifyDatabaseCopy({ driver: expoDriver, fs, paths, sourcePath: backupPath, label: 'st', now: Date.now });
    details.vacuumIntoVerified = verified.ok;
    assert(verified.ok && verified.userVersion === MIGRATIONS.length, `backup verification: ${verified.problems.join(',')}`);
    await db.close();
    return details;
  });

  // 6. SQLite error format on Android
  await check(6, 'SQLite error mapping (Android format)', async () => {
    const { db } = await freshDb(root, 'st6.db');
    const capture = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return { mapped: 'none', raw: '' };
      } catch (e) {
        const m = mapSqliteError(e);
        const raw = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').slice(0, 160);
        return { mapped: m instanceof ConstraintError ? m.kind : m.code, raw };
      }
    };
    const fk = await capture(() =>
      db.write((tx) =>
        tx.run('INSERT INTO challenge_completion (id, profile_id, challenge_id, completed_at, created_at) VALUES (?, ?, ?, 1, 1)', [
          '00000000-0000-4000-8000-00000000000a',
          'missing-profile-missing-profile-0000',
          'missing',
        ]),
      ),
    );
    const chk = await capture(() => db.write((tx) => tx.run(PROFILE_SQL, [PID, ' bad ', 'bad', new Uint8Array(16)])));
    await db.write((tx) => tx.run(PROFILE_SQL, [PID, 'Émile', displayNameKey('Émile'), new Uint8Array(16)]));
    const uniq = await capture(() =>
      db.write((tx) => tx.run(PROFILE_SQL, ['00000000-0000-4000-8000-000000000002', 'émile', displayNameKey('émile'), new Uint8Array(16)])),
    );
    await db.close();
    // corruption
    const garbage = pathJoin(root, 'garbage.db');
    const junk = new Uint8Array(8192);
    for (let i = 0; i < junk.length; i++) junk[i] = (i * 31 + 7) & 0xff;
    await new File(`file://${garbage}`).write(junk);
    let corruption = 'not detected';
    try {
      const g = await Database.open({ driver: expoDriver, location: { directory: root, name: 'garbage.db' } });
      await g.withWriteConnection((w) => w.all('PRAGMA quick_check'));
    } catch (e) {
      corruption = e instanceof CorruptionError ? 'CorruptionError' : mapSqliteError(e).code;
    }
    assert(fk.mapped === 'foreignKey', `FK mapped to ${fk.mapped}`);
    assert(chk.mapped === 'check', `CHECK mapped to ${chk.mapped}`);
    assert(uniq.mapped === 'unique', `UNIQUE (non-ASCII case) mapped to ${uniq.mapped}`);
    assert(corruption === 'CorruptionError', `corruption mapped to ${corruption}`);
    return { foreignKey: fk, check: chk, unique: uniq, corruption };
  });

  // 7. Quarantine procedure with data still in the WAL
  await check(7, 'Quarantine snapshot consistency proof', async () => {
    const qroot = pathJoin(root, 'q');
    await fs.ensureDir(qroot);
    const { db, paths } = await freshDb(qroot, 'aurum-data.db');
    await db.withWriteConnection((w) => w.exec('PRAGMA wal_autocheckpoint = 0'));
    await db.write((tx) => tx.run(PROFILE_SQL, [PID, 'WalProbe', 'walprobe', new Uint8Array(16)]));
    const walExists = await fs.exists(pathJoin(qroot, 'aurum-data.db-wal'));
    const walSize = walExists ? await fs.size(pathJoin(qroot, 'aurum-data.db-wal')) : 0;
    const snap = await createQuarantineSnapshot({ db, fs, paths, activeName: 'aurum-data.db', now: Date.now });
    const masterOk = await verifyQuarantineMaster(fs, snap.dir, snap.manifest);
    const recheck = await new RecoveryService({ driver: expoDriver, fs, paths, now: Date.now }).checkOriginalViaQuarantine(
      snap.dir,
      snap.manifest,
    );
    assert(snap.manifest.consistent && masterOk, 'snapshot not consistent');
    assert(recheck.ok && (recheck.rowCounts.profiles ?? 0) === 1, `working copy check: ${recheck.problems.join(',')}`);
    // Writes are refused after the freeze.
    const refused = await db
      .write(async () => undefined)
      .then(() => false)
      .catch(() => true);
    assert(refused, 'database accepted a write after freeze');
    return { walBytesAtSnapshot: walSize, files: snap.manifest.files.map((f) => f.name), attempts: snap.manifest.attempts, recheckRows: recheck.rowCounts.profiles };
  });

  // 8. Does closing a connection change the main file? (informational: confirms §9.4 limitation)
  await check(8, 'Close/checkpoint behaviour (informational)', async () => {
    const conn = await expoDriver.open({ directory: root, name: 'st8.db' }, { newConnection: true });
    await conn.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (x INTEGER); ');
    for (let i = 0; i < 50; i++) await conn.run('INSERT INTO t VALUES (?)', [i]);
    const main = pathJoin(root, 'st8.db');
    const before = await fs.sha256(main);
    const walBefore = await fs.exists(`${main}-wal`);
    await conn.close();
    const after = await fs.sha256(main);
    const walAfter = await fs.exists(`${main}-wal`);
    return { mainFileChangedByClose: before !== after, walExistedBefore: walBefore, walExistsAfterClose: walAfter };
  });

  // 9. Intl time zones (Hermes)
  await check(9, 'Intl IANA time-zone conversion', async () => {
    const jan = Date.UTC(2026, 0, 15, 12, 0);
    const jul = Date.UTC(2026, 6, 15, 12, 0);
    const got = {
      karachi: offsetMinutesAt(jan, 'Asia/Karachi'),
      berlinJan: offsetMinutesAt(jan, 'Europe/Berlin'),
      berlinJul: offsetMinutesAt(jul, 'Europe/Berlin'),
      nyJan: offsetMinutesAt(jan, 'America/New_York'),
      nyJul: offsetMinutesAt(jul, 'America/New_York'),
    };
    const gap = wallClockToInstant({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Berlin');
    const overlap = wallClockToInstant({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, 'Europe/Berlin');
    const normalized = displayNameKey('ÉMILE') === displayNameKey('émile');
    const roundTrip = utf8Decode(utf8Encode('Émile 😀')) === 'Émile 😀';
    assert(got.karachi === 300 && got.berlinJan === 60 && got.berlinJul === 120 && got.nyJan === -300 && got.nyJul === -240, 'offsets wrong');
    assert(!gap.ok && gap.reason === 'nonexistent', 'DST gap not rejected');
    assert(overlap.ok && overlap.ambiguous && overlap.offsetMin === 120 && overlap.instant === Date.UTC(2026, 9, 25, 0, 30), 'DST overlap wrong');
    assert(normalized && roundTrip, 'normalize/utf8 failed');
    return {
      ...got,
      gapRejected: true,
      overlapEarlier: true,
      deviceTimeZone: deviceTimeZone(),
      textEncoder: typeof TextEncoder !== 'undefined',
      textDecoder: typeof TextDecoder !== 'undefined',
      nfkcCaseFold: normalized,
    };
  });

  // 10. Nonce registry + rollback in expo-sqlite
  await check(10, 'Nonce registry duplicate rolls back the payload write', async () => {
    const { db } = await freshDb(root, 'st10.db');
    await db.write((tx) => tx.run(PROFILE_SQL, [PID, 'Nonce', 'nonce', new Uint8Array(16)]));
    const nonce = new Uint8Array(12).fill(7);
    await db.write((tx) => tx.run('INSERT INTO nonce_registry (profile_id, key_version, nonce) VALUES (?, 1, ?)', [PID, nonce]));
    const env = new Uint8Array(29);
    env.set(nonce, 1);
    let mapped = 'none';
    try {
      await db.write(async (tx) => {
        await tx.run(
          `INSERT INTO win (id, profile_id, occurred_at, payload, payload_version, created_at, updated_at) VALUES (?, ?, 1, ?, 1, 1, 1)`,
          ['00000000-0000-4000-8000-0000000000aa', PID, env],
        );
        await tx.run('INSERT INTO nonce_registry (profile_id, key_version, nonce) VALUES (?, 1, ?)', [PID, nonce]);
      });
    } catch (e) {
      mapped = (mapSqliteError(e) as ConstraintError).kind ?? 'other';
    }
    const wins = await db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM win'));
    const nonces = await db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM nonce_registry'));
    await db.close();
    assert(mapped !== 'none', 'duplicate nonce accepted');
    assert(wins?.n === 0 && nonces?.n === 1, 'transaction not rolled back');
    return { duplicateMappedTo: mapped, winRowsAfter: wins?.n, nonceRowsAfter: nonces?.n };
  });

  await fs.removeDir(root).catch(() => undefined);
  const passed = results.filter((r) => r.ok).length;
  const report: SelfTestReport = {
    marker: SELF_TEST_MARKER,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    device,
    passed,
    failed: results.length - passed,
    results,
  };
  console.log(`[AURUM_SELFTEST] ${JSON.stringify(report)}`);
  return report;
}
