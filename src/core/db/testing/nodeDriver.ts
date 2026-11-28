/// <reference types="node" />
/**
 * TEST ONLY — node:sqlite driver for Jest. Excluded from app bundles by
 * metro.config.js blockList and ESLint (see docs/ARCHITECTURE.md §Test-only code).
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import path from 'node:path';

import type { DbLocation, SqlConnection, SqlDriver, SqlParams } from '../driver';

export const NODE_DRIVER_MARKER = 'AURUM_TEST_NODE_DRIVER_DO_NOT_SHIP';

/** Yield so async interleavings in tests resemble the real async driver. */
const tick = () => new Promise<void>((r) => setImmediate(r));

class NodeConnection implements SqlConnection {
  constructor(private readonly db: DatabaseSync) {}

  async exec(sql: string) {
    await tick();
    this.db.exec(sql);
  }
  async run(sql: string, params?: SqlParams) {
    await tick();
    const r = this.db.prepare(sql).run(...((params ?? []) as SQLInputValue[]));
    return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid) };
  }
  async get<T>(sql: string, params?: SqlParams) {
    await tick();
    const row = this.db.prepare(sql).get(...((params ?? []) as SQLInputValue[]));
    return (row ?? null) as T | null;
  }
  async all<T>(sql: string, params?: SqlParams) {
    await tick();
    return this.db.prepare(sql).all(...((params ?? []) as SQLInputValue[])) as T[];
  }
  async close() {
    await tick();
    this.db.close();
  }
}

export const nodeDriver: SqlDriver = {
  async open(location: DbLocation) {
    // node:sqlite has no connection cache, so every open() is a new connection.
    return new NodeConnection(new DatabaseSync(path.join(location.directory, location.name)));
  },
};
