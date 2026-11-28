/**
 * @jest-environment node
 */
import { writeFileSync } from 'node:fs';

import type { ChangeEvent } from '../changeBus';
import { Database } from '../database';
import { BusyError, ConstraintError, DbOpenError } from '../errors';
import { nodeDriver } from '../testing/nodeDriver';
import { createTestProfile, openTestDb, type TestEnv } from '../testing/harness';

let env: TestEnv;
beforeEach(async () => {
  env = await openTestDb();
});
afterEach(() => env.cleanup());

const count = (table: string) => env.db.read((q) => q.get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).then((r) => r?.n);

describe('connection settings', () => {
  it('applies FK, WAL, synchronous=FULL and secure_delete on BOTH connections', async () => {
    const pragmas = async (q: { get: Database['read'] extends never ? never : any }) => ({
      fk: (await q.get('PRAGMA foreign_keys')).foreign_keys,
      jm: (await q.get('PRAGMA journal_mode')).journal_mode,
      sync: (await q.get('PRAGMA synchronous')).synchronous,
      sd: (await q.get('PRAGMA secure_delete')).secure_delete,
    });
    const expected = { fk: 1, jm: 'wal', sync: 2, sd: 1 };
    expect(await env.db.read(pragmas)).toEqual(expected);
    expect(await env.db.withWriteConnection(pragmas)).toEqual(expected);
  });

  it('PRAGMA foreign_keys cannot be changed inside a transaction (why exclusive-transaction helpers are not used)', async () => {
    const value = await env.db.withWriteConnection(async (c) => {
      await c.exec('BEGIN');
      await c.exec('PRAGMA foreign_keys = OFF');
      const v = await c.get<{ foreign_keys: number }>('PRAGMA foreign_keys');
      await c.exec('ROLLBACK');
      return v?.foreign_keys;
    });
    expect(value).toBe(1);
  });

  it('rejects a database that is not a database (garbage file)', async () => {
    writeFileSync(`${env.dir}/garbage.db`, Buffer.alloc(4096, 0x5a));
    await expect(Database.open({ driver: nodeDriver, location: { directory: env.dir, name: 'garbage.db' } })).rejects.toMatchObject({
      code: 'CORRUPTION',
    });
  });

  it('data persists after closing and reopening', async () => {
    await createTestProfile(env, 'Persist');
    await env.db.close();
    const reopened = await Database.open({ driver: nodeDriver, location: env.db.location });
    await reopened.openReader();
    expect(await reopened.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM profiles'))).toEqual({ n: 1 });
    await reopened.close();
    env.db = await Database.open({ driver: nodeDriver, location: env.db.location }); // for cleanup
    await env.db.openReader();
  });
});

describe('transactions', () => {
  it('commits several statements atomically', async () => {
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      await tx.run(`INSERT INTO challenge_level VALUES ('l2', 2, 'L2', '')`);
    });
    expect(await count('challenge_level')).toBe(2);
  });

  it('a throw mid-transaction rolls everything back', async () => {
    await expect(
      env.db.write(async (tx) => {
        await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await count('challenge_level')).toBe(0);
  });

  it('a constraint failure mid-transaction rolls everything back and is typed', async () => {
    await expect(
      env.db.write(async (tx) => {
        await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
        await tx.run(`INSERT INTO challenge_level VALUES ('l2', 1, 'dup number', '')`);
      }),
    ).rejects.toBeInstanceOf(ConstraintError);
    expect(await count('challenge_level')).toBe(0);
  });

  it('the read connection never sees uncommitted writes', async () => {
    let seenDuring: number | undefined;
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      seenDuring = await count('challenge_level');
    });
    expect(seenDuring).toBe(0);
    expect(await count('challenge_level')).toBe(1);
  });

  it('serializes concurrent writes in order', async () => {
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3].map((n) =>
        env.db.write(async (tx) => {
          await tx.run('INSERT INTO challenge_level VALUES (?, ?, ?, ?)', [`l${n}`, n, `L${n}`, '']);
          order.push(n);
        }),
      ),
    );
    expect(order).toEqual([1, 2, 3]);
  });

  it('a nested db.write inside a write fails with BusyError instead of deadlocking', async () => {
    const db = (await openTestDb({ dir: env.dir, name: 'nested.db', lockTimeoutMs: 150 })).db;
    await expect(db.write(async () => db.write(async () => undefined))).rejects.toBeInstanceOf(BusyError);
    // lock is usable afterwards
    await expect(db.write(async () => 'ok')).resolves.toBe('ok');
    await db.close();
  });

  it('transaction handles are unusable after the transaction ends', async () => {
    let leaked: Parameters<Parameters<Database['write']>[0]>[0] | undefined;
    await env.db.write(async (tx) => {
      leaked = tx;
    });
    await expect(leaked!.run('SELECT 1')).rejects.toMatchObject({ code: 'TX_CLOSED' });
  });
});

describe('change events', () => {
  let events: ChangeEvent[];
  beforeEach(() => {
    events = [];
    env.db.bus.subscribe((e) => events.push(e));
  });

  it('emits exactly one combined event after COMMIT', async () => {
    const p = await createTestProfile(env, 'Ev');
    events.length = 0;
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      tx.touch('challenge_level', 'insert', null);
      await tx.run(`UPDATE profiles SET updated_at = updated_at WHERE id = ?`, [p.id]);
      tx.touch('profiles', 'update', p.id);
      tx.touch('profiles', 'update', p.id);
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'commit',
      changes: [
        { table: 'challenge_level', ops: ['insert'], profileIds: [null] },
        { table: 'profiles', ops: ['update'], profileIds: [p.id] },
      ],
    });
  });

  it('emits NOTHING when the transaction rolls back', async () => {
    await env.db
      .write(async (tx) => {
        await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
        tx.touch('challenge_level', 'insert', null);
        throw new Error('rollback');
      })
      .catch(() => undefined);
    expect(events).toHaveLength(0);
  });

  it('emits nothing for reads or for transactions that touched nothing', async () => {
    await env.db.read((q) => q.all('SELECT * FROM profiles'));
    await env.db.write(async () => undefined);
    expect(events).toHaveLength(0);
  });

  it('the event is delivered only after the data is visible to readers', async () => {
    let visibleAtEvent: number | undefined;
    const unsub = env.db.bus.subscribe(() => {
      void count('challenge_level').then((n) => (visibleAtEvent = n));
    });
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      tx.touch('challenge_level', 'insert', null);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(visibleAtEvent).toBe(1);
    unsub();
  });

  it('a throwing listener is isolated: others still receive the event and the write succeeds', async () => {
    const received: string[] = [];
    env.db.bus.subscribe(() => {
      throw new Error('bad listener');
    });
    env.db.bus.subscribe(() => received.push('second'));
    await expect(
      env.db.write(async (tx) => {
        tx.touch('profiles', 'update', null);
      }),
    ).resolves.toBeUndefined();
    expect(received).toEqual(['second']);
    expect(env.db.bus.listenerFailures).toBe(1);
  });

  it('unsubscribe removes the listener (no leaks)', () => {
    const before = env.db.bus.listenerCount;
    const unsub = env.db.bus.subscribe(() => undefined);
    expect(env.db.bus.listenerCount).toBe(before + 1);
    unsub();
    expect(env.db.bus.listenerCount).toBe(before);
  });
});

describe('freeze (recovery)', () => {
  it('refuses new reads and writes after freeze and waits for the in-flight transaction', async () => {
    let finished = false;
    const inflight = env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      await new Promise((r) => setTimeout(r, 30));
      finished = true;
    });
    await new Promise((r) => setTimeout(r, 5));
    await env.db.freeze();
    expect(finished).toBe(true);
    await inflight;
    await expect(env.db.write(async () => undefined)).rejects.toMatchObject({ code: 'HALTED' });
    await expect(env.db.read(async () => undefined)).rejects.toMatchObject({ code: 'HALTED' });
  });

  it('opening fails cleanly for an unconfigurable path', async () => {
    await expect(
      Database.open({ driver: nodeDriver, location: { directory: `${env.dir}/does/not/exist`, name: 'x.db' } }),
    ).rejects.toBeInstanceOf(DbOpenError);
  });
});
