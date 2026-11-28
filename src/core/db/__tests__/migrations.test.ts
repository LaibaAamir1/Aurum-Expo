/**
 * @jest-environment node
 */
import { Database } from '../database';
import { MigrationError } from '../errors';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../migrations';
import { migrationChecksum, runMigrations } from '../migrations/runner';
import type { Migration } from '../migrations/types';
import { nodeDriver } from '../testing/nodeDriver';
import { createTestProfile, openTestDb, type TestEnv } from '../testing/harness';

let env: TestEnv;
beforeEach(async () => {
  env = await openTestDb({ migrate: false });
});
afterEach(() => env.cleanup());

const userVersion = () => env.db.withWriteConnection((c) => c.get<{ user_version: number }>('PRAGMA user_version')).then((r) => r?.user_version);
const schemaSql = () =>
  env.db.withWriteConnection((c) => c.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_schema ORDER BY name"));

describe('migration runner', () => {
  it('migrates an empty database to the latest version and records checksums', async () => {
    const r = await runMigrations(env.db, MIGRATIONS, { now: env.clock.now });
    expect(r).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION, applied: [1] });
    expect(await userVersion()).toBe(LATEST_SCHEMA_VERSION);
    const rows = await env.db.withWriteConnection((c) => c.all<{ version: number; checksum: string }>('SELECT * FROM schema_migrations'));
    expect(rows).toEqual([expect.objectContaining({ version: 1, checksum: migrationChecksum(MIGRATIONS[0]!) })]);
  });

  it('creates every planned table as STRICT with foreign keys to profiles', async () => {
    await runMigrations(env.db, MIGRATIONS);
    const tables = (await schemaSql()).filter((t) => t.sql?.startsWith('CREATE TABLE'));
    expect(tables.map((t) => t.name).sort()).toEqual(
      [
        'challenge',
        'challenge_completion',
        'challenge_level',
        'journal_entry',
        'mood_entry',
        'nonce_registry',
        'profile_key_wrap',
        'profiles',
        'schema_migrations',
        'time_capsule',
        'trusted_contact',
        'weather_cache',
        'win',
      ].sort(),
    );
    for (const t of tables) expect(t.sql).toMatch(/\)\s*STRICT/);
    const owned = ['mood_entry', 'journal_entry', 'time_capsule', 'trusted_contact', 'win', 'weather_cache', 'challenge_completion', 'profile_key_wrap', 'nonce_registry'];
    for (const name of owned) {
      const fks = await env.db.withWriteConnection((c) =>
        c.all<{ table: string; from: string; on_delete: string }>(`SELECT * FROM pragma_foreign_key_list('${name}')`),
      );
      expect(fks).toEqual(expect.arrayContaining([expect.objectContaining({ table: 'profiles', from: 'profile_id', on_delete: 'CASCADE' })]));
    }
  });

  it('is idempotent: a second run applies nothing', async () => {
    await runMigrations(env.db, MIGRATIONS);
    expect(await runMigrations(env.db, MIGRATIONS)).toEqual({ from: 1, to: 1, applied: [] });
  });

  it('emits a schema event only when something was applied', async () => {
    const events: string[] = [];
    env.db.bus.subscribe((e) => events.push(e.kind));
    await runMigrations(env.db, MIGRATIONS);
    await runMigrations(env.db, MIGRATIONS);
    expect(events).toEqual(['schema']);
  });

  it('refuses a database created by a newer version', async () => {
    await runMigrations(env.db, MIGRATIONS);
    await env.db.withWriteConnection((c) => c.exec('PRAGMA user_version = 99'));
    await expect(runMigrations(env.db, MIGRATIONS)).rejects.toMatchObject({ reason: 'newerDatabase' });
  });

  it('refuses when an applied migration was edited (checksum mismatch)', async () => {
    await runMigrations(env.db, MIGRATIONS);
    const edited: Migration[] = [{ ...MIGRATIONS[0]!, sql: `${MIGRATIONS[0]!.sql}\n-- edited` }];
    await expect(runMigrations(env.db, edited)).rejects.toMatchObject({ reason: 'checksumMismatch' });
  });

  it('rejects a non-contiguous registry', async () => {
    await expect(runMigrations(env.db, [{ version: 2, name: 'x', sql: 'SELECT 1' }])).rejects.toMatchObject({ reason: 'registryInvalid' });
  });

  it('a failing migration rolls back completely: version and schema unchanged', async () => {
    await runMigrations(env.db, MIGRATIONS);
    const before = await schemaSql();
    const bad: Migration = { version: 2, name: 'bad', sql: 'CREATE TABLE half_done (x INTEGER) STRICT; INSERT INTO no_such_table VALUES (1);' };
    await expect(runMigrations(env.db, [...MIGRATIONS, bad])).rejects.toBeInstanceOf(MigrationError);
    expect(await userVersion()).toBe(1);
    expect(await schemaSql()).toEqual(before);
  });

  it('a migration that leaves foreign-key violations is rolled back', async () => {
    await runMigrations(env.db, MIGRATIONS);
    const fkOff: Migration = {
      version: 2,
      name: 'orphan',
      foreignKeysOff: true,
      sql: `INSERT INTO challenge_completion VALUES ('00000000-0000-4000-8000-000000000099', '00000000-0000-4000-8000-000000000098', 'nope', 1, 1);`,
    };
    await expect(runMigrations(env.db, [...MIGRATIONS, fkOff])).rejects.toMatchObject({ reason: 'failed' });
    expect(await userVersion()).toBe(1);
    // foreign keys are back ON after a foreignKeysOff migration
    expect(await env.db.withWriteConnection((c) => c.get<{ foreign_keys: number }>('PRAGMA foreign_keys'))).toEqual({ foreign_keys: 1 });
  });

  it('a foreignKeysOff table rebuild (12-step) succeeds and keeps data', async () => {
    await runMigrations(env.db, MIGRATIONS);
    await env.db.openReader();
    await createTestProfile(env, 'Rebuild');
    const rebuild: Migration = {
      version: 2,
      name: 'rebuild_win',
      foreignKeysOff: true,
      sql: `
        CREATE TABLE win_new (
          id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
          profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          occurred_at INTEGER NOT NULL CHECK (occurred_at > 0),
          payload BLOB NOT NULL CHECK (length(payload) >= 29),
          payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
          created_at INTEGER NOT NULL CHECK (created_at > 0),
          updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
          UNIQUE (profile_id, id)
        ) STRICT;
        INSERT INTO win_new SELECT * FROM win;
        DROP TABLE win;
        ALTER TABLE win_new RENAME TO win;
        CREATE INDEX idx_win_profile_occurred ON win (profile_id, occurred_at DESC);`,
    };
    const backups: number[] = [];
    await runMigrations(env.db, [...MIGRATIONS, rebuild], { beforeMigrate: async (_c, from) => void backups.push(from) });
    expect(await userVersion()).toBe(2);
    expect(backups).toEqual([1]); // a backup is requested because profiles exist
  });

  it('does not request a backup for a database without profiles', async () => {
    await runMigrations(env.db, MIGRATIONS);
    const called: number[] = [];
    await runMigrations(env.db, [...MIGRATIONS, { version: 2, name: 'noop', sql: 'SELECT 1;' }], {
      beforeMigrate: async (_c, from) => void called.push(from),
    });
    expect(called).toEqual([]);
  });

  it('aborts all migrations when the backup hook throws (R4: no bypass)', async () => {
    await runMigrations(env.db, MIGRATIONS);
    await env.db.openReader();
    await createTestProfile(env, 'NoSpace');
    await expect(
      runMigrations(env.db, [...MIGRATIONS, { version: 2, name: 'x', sql: 'CREATE TABLE t2 (x INTEGER) STRICT;' }], {
        beforeMigrate: async () => {
          throw new MigrationError('no space', 'backupFailed');
        },
      }),
    ).rejects.toMatchObject({ reason: 'backupFailed' });
    expect(await userVersion()).toBe(1);
  });

  it('works through a fresh connection after reopen', async () => {
    await runMigrations(env.db, MIGRATIONS);
    await env.db.close();
    const db = await Database.open({ driver: nodeDriver, location: env.db.location });
    expect(await runMigrations(db, MIGRATIONS)).toMatchObject({ applied: [] });
    env.db = db;
  });
});
