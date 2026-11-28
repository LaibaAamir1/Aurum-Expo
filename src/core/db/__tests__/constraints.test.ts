/**
 * @jest-environment node
 */
import { ConstraintError } from '../errors';
import { displayNameKey } from '../repositories/profilesRepository';
import { createTestProfile, openTestDb, type TestEnv } from '../testing/harness';

let env: TestEnv;
let pid: string;
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P29 = new Uint8Array(29);

beforeEach(async () => {
  env = await openTestDb();
  pid = (await createTestProfile(env, 'Owner')).id;
});
afterEach(() => env.cleanup());

async function expectConstraint(sql: string, params: (string | number | null | Uint8Array)[], kind: ConstraintError['kind']) {
  const err = await env.db.write((tx) => tx.run(sql, params)).catch((e) => e);
  expect(err).toBeInstanceOf(ConstraintError);
  expect((err as ConstraintError).kind).toBe(kind);
}

const PROFILE = `INSERT INTO profiles (id, display_name, display_name_key, pin_kdf_salt, pin_kdf_params, recovery_salt, recovery_enabled, biometric_enabled, key_version, created_at, updated_at, last_unlock_at, deletion_pending_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const profileRow = (o: Partial<Record<string, unknown>> = {}) => {
  const v = {
    id: ID(100),
    name: 'Alpha',
    key: 'alpha',
    salt: new Uint8Array(16),
    params: '{}',
    rsalt: null as Uint8Array | null,
    renabled: 0,
    bio: 0,
    kv: 1,
    created: 10,
    updated: 10,
    unlock: null as number | null,
    pending: null as number | null,
    ...o,
  };
  return [v.id, v.name, v.key, v.salt, v.params, v.rsalt, v.renabled, v.bio, v.kv, v.created, v.updated, v.unlock, v.pending] as (
    | string
    | number
    | null
    | Uint8Array
  )[];
};

describe('profiles constraints', () => {
  it.each([
    ['id length', { id: 'short' }],
    ['untrimmed name', { name: ' Alpha', key: 'x1' }],
    ['empty name', { name: '', key: 'x2' }],
    ['41-character name', { name: 'a'.repeat(41), key: 'x3' }],
    ['salt length', { salt: new Uint8Array(8), key: 'x4' }],
    ['invalid kdf params JSON', { params: 'not json', key: 'x5' }],
    ['recovery enabled without salt', { renabled: 1, key: 'x6' }],
    ['recovery salt length', { rsalt: new Uint8Array(4), key: 'x7' }],
    ['boolean range', { bio: 2, key: 'x8' }],
    ['key_version >= 1', { kv: 0, key: 'x9' }],
    ['updated before created', { updated: 5, key: 'x10' }],
    ['last_unlock before created', { unlock: 5, key: 'x11' }],
    ['deletion_pending before created', { pending: 5, key: 'x12' }],
  ])('CHECK: %s', async (_label, override) => {
    await expectConstraint(PROFILE, profileRow(override), 'check');
  });

  it('accepts exactly 40 characters (code points, including emoji)', async () => {
    const name = '\u{1F600}'.repeat(40); // 40 emoji = 40 code points (80 UTF-16 units)
    await env.db.write((tx) => tx.run(PROFILE, profileRow({ name, key: displayNameKey(name) })));
  });

  it('UNIQUE ignoring case, also for non-ASCII names', async () => {
    const upper = 'Émile'; // Émile
    const lower = 'émile'; // émile
    await env.db.write((tx) => tx.run(PROFILE, profileRow({ id: ID(201), name: upper, key: displayNameKey(upper) })));
    await expectConstraint(PROFILE, profileRow({ id: ID(202), name: lower, key: displayNameKey(lower) }), 'unique');
    await expectConstraint(PROFILE, profileRow({ id: ID(203), name: 'OWNER', key: displayNameKey('OWNER') }), 'unique');
  });

  it('NOT NULL', async () => {
    await expectConstraint(PROFILE, profileRow({ params: null }), 'notNull');
  });
});

describe('profile-owned tables', () => {
  const MOOD = `INSERT INTO mood_entry (id, profile_id, recorded_at, recorded_tz_offset_min, source, payload, payload_version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const mood = (o: Partial<Record<string, unknown>> = {}) => {
    const v = { id: ID(1), pid, at: 100, off: 300, src: 'manual', payload: P29, pv: 1, c: 100, u: 100, ...o };
    return [v.id, v.pid, v.at, v.off, v.src, v.payload, v.pv, v.c, v.u] as (string | number | null | Uint8Array)[];
  };

  it('mood_entry CHECKs', async () => {
    await expectConstraint(MOOD, mood({ off: 900 }), 'check');
    await expectConstraint(MOOD, mood({ src: 'ai' }), 'check');
    await expectConstraint(MOOD, mood({ payload: new Uint8Array(28) }), 'check');
    await expectConstraint(MOOD, mood({ pv: 0 }), 'check');
    await expectConstraint(MOOD, mood({ at: 0 }), 'check');
    await expectConstraint(MOOD, mood({ u: 50 }), 'check');
  });

  it('mood_entry requires an existing profile (FK)', async () => {
    await expectConstraint(MOOD, mood({ pid: ID(999) }), 'foreignKey');
  });

  it('time_capsule: unlock after creation, opened not before unlock', async () => {
    const TC = `INSERT INTO time_capsule (id, profile_id, unlock_at, opened_at, payload, payload_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 100, 100)`;
    await expectConstraint(TC, [ID(2), pid, 100, null, P29], 'check');
    await expectConstraint(TC, [ID(3), pid, 200, 150, P29], 'check');
    await env.db.write((tx) => tx.run(TC, [ID(4), pid, 200, null, P29]));
  });

  it('trusted_contact sort_order >= 0; win occurred_at > 0', async () => {
    await expectConstraint(
      `INSERT INTO trusted_contact (id, profile_id, sort_order, payload, payload_version, created_at, updated_at) VALUES (?, ?, -1, ?, 1, 1, 1)`,
      [ID(5), pid, P29],
      'check',
    );
    await expectConstraint(
      `INSERT INTO win (id, profile_id, occurred_at, payload, payload_version, created_at, updated_at) VALUES (?, ?, 0, ?, 1, 1, 1)`,
      [ID(6), pid, P29],
      'check',
    );
  });

  it('weather_cache: one row per profile (PK) and FK', async () => {
    const W = `INSERT INTO weather_cache (profile_id, fetched_at, payload, payload_version, updated_at) VALUES (?, 1, ?, 1, 1)`;
    await env.db.write((tx) => tx.run(W, [pid, P29]));
    await expectConstraint(W, [pid, P29], 'unique'); // SQLite reports TEXT/composite PK duplicates as UNIQUE
    await expectConstraint(W, [ID(998), P29], 'foreignKey');
  });

  it('profile_key_wrap: kind enum, min blob length, one per kind', async () => {
    const K = `INSERT INTO profile_key_wrap (profile_id, kind, key_version, keystore_alias, wrapped, created_at) VALUES (?, ?, 1, 'a', ?, 1)`;
    await expectConstraint(K, [pid, 'face', new Uint8Array(28)], 'check');
    await expectConstraint(K, [pid, 'pin', new Uint8Array(10)], 'check');
    await env.db.write((tx) => tx.run(K, [pid, 'pin', new Uint8Array(28)]));
    await expectConstraint(K, [pid, 'pin', new Uint8Array(28)], 'unique'); // SQLite reports TEXT/composite PK duplicates as UNIQUE
  });

  it('nonce_registry: 12-byte nonce, unique per (profile, key_version)', async () => {
    const N = 'INSERT INTO nonce_registry (profile_id, key_version, nonce) VALUES (?, ?, ?)';
    await expectConstraint(N, [pid, 1, new Uint8Array(11)], 'check');
    await env.db.write((tx) => tx.run(N, [pid, 1, new Uint8Array(12).fill(3)]));
    await expectConstraint(N, [pid, 1, new Uint8Array(12).fill(3)], 'unique'); // SQLite reports TEXT/composite PK duplicates as UNIQUE
    // same nonce under a new key version is a different key â†’ allowed
    await env.db.write((tx) => tx.run(N, [pid, 2, new Uint8Array(12).fill(3)]));
  });
});

describe('challenge catalog and completions', () => {
  it('catalog is empty in schema v1 (D4)', async () => {
    const n = await env.db.read((q) => q.get<{ a: number; b: number }>('SELECT (SELECT count(*) FROM challenge_level) a, (SELECT count(*) FROM challenge) b'));
    expect(n).toEqual({ a: 0, b: 0 });
  });

  it('level_number unique and positive; challenge order unique per level; RESTRICT deletes', async () => {
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      await tx.run(`INSERT INTO challenge VALUES ('c1', 'l1', 'C1', '', 0)`);
    });
    await expectConstraint(`INSERT INTO challenge_level VALUES ('l2', 1, 'L2', '')`, [], 'unique');
    await expectConstraint(`INSERT INTO challenge_level VALUES ('l3', 0, 'L3', '')`, [], 'check');
    await expectConstraint(`INSERT INTO challenge VALUES ('c2', 'l1', 'C2', '', 0)`, [], 'unique');
    await expectConstraint(`INSERT INTO challenge VALUES ('c3', 'missing', 'C3', '', 1)`, [], 'foreignKey');
    await env.db.write((tx) =>
      tx.run(`INSERT INTO challenge_completion VALUES (?, ?, 'c1', 5, 5)`, [ID(7), pid]),
    );
    await expectConstraint(`INSERT INTO challenge_completion VALUES (?, ?, 'c1', 6, 6)`, [ID(8), pid], 'unique');
    await expectConstraint(`DELETE FROM challenge WHERE id = 'c1'`, [], 'foreignKey');
    await expectConstraint(`DELETE FROM challenge_level WHERE id = 'l1'`, [], 'foreignKey');
  });
});
