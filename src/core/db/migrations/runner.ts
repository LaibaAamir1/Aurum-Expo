import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { utf8Encode } from '@/core/encoding/utf8';

import type { Database } from '../database';
import type { SqlConnection } from '../driver';
import { DbError, MigrationError } from '../errors';
import type { Migration } from './types';

export function migrationChecksum(m: Migration): string {
  return bytesToHex(sha256(utf8Encode(m.sql)));
}

export function validateRegistry(migrations: readonly Migration[]): void {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new MigrationError(`Migration registry is not contiguous at index ${i}`, 'registryInvalid');
    }
  });
}

export type MigrationHooks = {
  /**
   * Called (holding the write lock, outside any transaction) before the first pending
   * migration when the database already holds profiles. Must create and verify a backup
   * or throw — migrations never run without one (R4).
   */
  beforeMigrate?: (conn: SqlConnection, fromVersion: number) => Promise<void>;
  now?: () => number;
};

export type MigrationResult = { from: number; to: number; applied: number[] };

async function userVersion(conn: SqlConnection): Promise<number> {
  return (await conn.get<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
}

export async function runMigrations(
  db: Database,
  migrations: readonly Migration[],
  hooks: MigrationHooks = {},
): Promise<MigrationResult> {
  validateRegistry(migrations);
  const now = hooks.now ?? Date.now;
  const latest = migrations.length;

  const result = await db.withWriteConnection(async (conn) => {
    const from = await userVersion(conn);
    if (from > latest) {
      throw new MigrationError(
        `This data was created by a newer version of Aurum (schema ${from} > ${latest})`,
        'newerDatabase',
      );
    }

    if (from >= 1) {
      const applied = await conn.all<{ version: number; checksum: string }>(
        'SELECT version, checksum FROM schema_migrations ORDER BY version',
      );
      const byVersion = new Map(applied.map((r) => [r.version, r.checksum]));
      for (const m of migrations.slice(0, from)) {
        if (byVersion.get(m.version) !== migrationChecksum(m)) {
          throw new MigrationError(`Applied migration ${m.version} does not match this build`, 'checksumMismatch');
        }
      }
    }

    const pending = migrations.slice(from);
    if (pending.length === 0) return { from, to: from, applied: [] as number[] };

    if (from >= 1 && hooks.beforeMigrate) {
      const profiles = await conn.get<{ n: number }>('SELECT count(*) AS n FROM profiles');
      if ((profiles?.n ?? 0) > 0) await hooks.beforeMigrate(conn, from);
    }

    const appliedNow: number[] = [];
    for (const m of pending) {
      if (m.foreignKeysOff) await conn.exec('PRAGMA foreign_keys = OFF');
      try {
        await conn.exec('BEGIN IMMEDIATE');
        try {
          await conn.exec(m.sql);
          const violations = await conn.all('PRAGMA foreign_key_check');
          if (violations.length > 0) {
            throw new MigrationError(`Migration ${m.version} left foreign key violations`, 'failed');
          }
          await conn.run('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)', [
            m.version,
            m.name,
            migrationChecksum(m),
            now(),
          ]);
          // Integer literal from code (not user input); PRAGMA does not accept bound parameters.
          await conn.exec(`PRAGMA user_version = ${Math.trunc(m.version)}`);
          await conn.exec('COMMIT');
        } catch (e) {
          await conn.exec('ROLLBACK').catch(() => undefined);
          throw e;
        }
      } catch (e) {
        if (e instanceof MigrationError) throw e;
        throw new MigrationError(
          `Migration ${m.version} (${m.name}) failed: ${e instanceof DbError ? e.code : 'error'}`,
          'failed',
        );
      } finally {
        if (m.foreignKeysOff) {
          await conn.exec('PRAGMA foreign_keys = ON');
          const fk = await conn.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
          if (fk?.foreign_keys !== 1) throw new MigrationError('foreign_keys could not be re-enabled', 'failed');
        }
      }
      appliedNow.push(m.version);
    }
    return { from, to: latest, applied: appliedNow };
  });

  if (result.applied.length > 0) db.emitSchemaChanged();
  return result;
}
