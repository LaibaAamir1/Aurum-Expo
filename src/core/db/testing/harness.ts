/// <reference types="node" />
/** TEST ONLY — helpers to spin up a real, migrated SQLite database in a temp directory. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createRepositories } from '../createRepositories';
import { Database } from '../database';
import type { FileStore } from '../files/fileStore';
import { MIGRATIONS } from '../migrations';
import { runMigrations } from '../migrations/runner';
import { ProfilesRepository } from '../repositories/profilesRepository';
import { createProfileScope } from '../scopeFactory';
import { storagePaths, type StoragePaths } from '../storagePaths';
import { nodeDriver } from './nodeDriver';
import { createNodeFileStore } from './nodeFileStore';
import { createPlaintextTestCodec } from './plaintextTestCodec';

export const TEST_FS_MARKER = 'AURUM_TEST_FS_DO_NOT_SHIP';

export type TestEnv = {
  dir: string;
  paths: StoragePaths;
  fs: FileStore;
  db: Database;
  clock: { now: () => number; set: (ms: number) => void; advance: (ms: number) => void };
  newId: () => string;
  profiles: ProfilesRepository;
  cleanup: () => Promise<void>;
};

export function makeClock(start = Date.UTC(2026, 10, 27, 9, 0)) {
  let t = start;
  return { now: () => t, set: (ms: number) => (t = ms), advance: (ms: number) => (t += ms) };
}

export function makeTempDir(prefix = 'aurum-test-'): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

export async function openTestDb(options: { dir?: string; name?: string; migrate?: boolean; lockTimeoutMs?: number } = {}): Promise<TestEnv> {
  const dir = options.dir ?? makeTempDir();
  const paths = storagePaths(dir);
  const fs = createNodeFileStore();
  const clock = makeClock();
  const db = await Database.open({
    driver: nodeDriver,
    location: { directory: dir, name: options.name ?? 'aurum-data.db' },
    lockTimeoutMs: options.lockTimeoutMs ?? 2000,
  });
  if (options.migrate !== false) {
    await runMigrations(db, MIGRATIONS, { now: clock.now });
    await db.openReader();
  }
  const newId = () => randomUUID();
  return {
    dir,
    paths,
    fs,
    db,
    clock,
    newId,
    profiles: new ProfilesRepository(db, { now: clock.now, newId }),
    cleanup: async () => {
      if (!db.isHalted) await db.close().catch(() => undefined);
      // A frozen database intentionally keeps its connections open (never closed during
      // recovery), so on Windows its temp files can't be removed until the process exits.
      if (!options.dir) {
        try {
          rmSync(dir, { recursive: true, force: true });
        } catch {
          // leave the temp directory behind
        }
      }
    },
  };
}

export async function createTestProfile(env: TestEnv, displayName: string) {
  return env.profiles.create({
    displayName,
    pinKdfSalt: new Uint8Array(16).fill(1),
    pinKdfParams: JSON.stringify({ kdf: 'scrypt', N: 32768, r: 8, p: 1, dkLen: 16 }),
    recoverySalt: null,
  });
}

/** Unlocked-session stand-in: scope + repositories for one profile, using the test codec. */
export function sessionFor(env: TestEnv, profileId: string, codec = createPlaintextTestCodec()) {
  const scope = createProfileScope({ profileId, keyVersion: 1, codec });
  return { scope, codec, repos: createRepositories(env.db, scope, { now: env.clock.now, newId: env.newId }) };
}

export const KARACHI = 'Asia/Karachi';
