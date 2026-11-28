/**
 * @jest-environment node
 *
 * Multi-profile isolation acceptance tests: profile A can never read, modify, delete or
 * decrypt profile B's private records; revoked sessions are dead; deletion is cryptographic
 * erasure and cascades only the deleted profile.
 */
import { buildAad } from '../codec';
import { KeyErasureUnverifiedError, ProfileDeletionService, type KeyEraser } from '../deletion/profileDeletion';
import { NotFoundError, SessionEndedError } from '../errors';
import { PROFILE_OWNED_TABLES } from '../tables';
import { createTestProfile, KARACHI, openTestDb, sessionFor, type TestEnv } from '../testing/harness';
import { offsetMinutesAt } from '@/core/time/zonedTime';

let env: TestEnv;
let A: ReturnType<typeof sessionFor>;
let B: ReturnType<typeof sessionFor>;
let aId: string;
let bId: string;

const t = () => env.clock.now();
const mood = () => {
  const at = t() - 1000;
  return { recordedAt: at, recordedTzOffsetMin: offsetMinutesAt(at, KARACHI), source: 'manual' as const, payload: { moodId: 'calm', tagIds: [], recordedTzName: KARACHI } };
};

async function seed(s: ReturnType<typeof sessionFor>, label: string) {
  const r = s.repos;
  return {
    mood: (await r.mood.insert(mood())).id,
    journal: (await r.journal.insert({ payload: { title: label, body: `${label} private` } })).id,
    capsule: (await r.timeCapsules.insert({ unlockAt: t() + 1e6, openedAt: null, payload: { title: label, message: 'm' } })).id,
    contact: (await r.trustedContacts.insert({ sortOrder: 0, payload: { name: label, phone: '+1 555 0100' } })).id,
    win: (await r.wins.insert({ occurredAt: t(), payload: { title: label } })).id,
  };
}

beforeEach(async () => {
  env = await openTestDb();
  aId = (await createTestProfile(env, 'Alice')).id;
  bId = (await createTestProfile(env, 'Bob')).id;
  A = sessionFor(env, aId);
  B = sessionFor(env, bId);
});
afterEach(() => env.cleanup());

describe('cross-profile isolation (every repository method)', () => {
  it('A cannot read, update or delete any of B’s records — identical NotFoundError', async () => {
    const b = await seed(B, 'bob');
    await seed(A, 'alice');
    const pairs = [
      [A.repos.mood, b.mood],
      [A.repos.journal, b.journal],
      [A.repos.timeCapsules, b.capsule],
      [A.repos.trustedContacts, b.contact],
      [A.repos.wins, b.win],
    ] as const;
    for (const [repo, id] of pairs) {
      expect(await repo.getById(id)).toBeNull();
      await expect(repo.update(id, {} as never)).rejects.toBeInstanceOf(NotFoundError);
      await expect(repo.delete(id)).rejects.toBeInstanceOf(NotFoundError);
      // Same error as for an id that never existed (no existence leak)
      const missing = await repo.delete(env.newId()).catch((e) => e);
      const foreign = await repo.delete(id).catch((e) => e);
      expect(foreign.message).toBe(missing.message);
    }
    // B's data untouched
    expect((await B.repos.journal.getById(b.journal))?.payload.body).toBe('bob private');
  });

  it('lists and counts are scoped to the active profile', async () => {
    await seed(A, 'alice');
    await seed(B, 'bob');
    await seed(B, 'bob2');
    expect(await A.repos.journal.count()).toBe(1);
    expect(await B.repos.journal.count()).toBe(2);
    expect((await A.repos.journal.list()).items.every((r) => r.profileId === aId)).toBe(true);
    expect((await A.repos.mood.listRecordedBetween(0, t() + 1)).items).toHaveLength(1);
  });

  it('inserts always belong to the scope profile (profile_id cannot be supplied)', async () => {
    const w = await A.repos.wins.insert({ occurredAt: t(), payload: { title: 'mine' }, profileId: bId } as never);
    const row = await env.db.read((q) => q.get<{ profile_id: string }>('SELECT profile_id FROM win WHERE id = ?', [w.id]));
    expect(row?.profile_id).toBe(aId);
  });

  it('weather cache and challenge completions are per profile', async () => {
    const snap = {
      provider: 'open-meteo' as const,
      location: { latitude: 1, longitude: 1 },
      current: { temperatureC: 1, apparentTemperatureC: 1, weatherCode: 0, humidityPct: 1, windSpeedKmh: 1 },
      hourly: [],
      daily: [],
    };
    await B.repos.weatherCache.upsert(snap, t());
    expect(await A.repos.weatherCache.get()).toBeNull();
    await expect(A.repos.weatherCache.delete()).rejects.toBeInstanceOf(NotFoundError);
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      await tx.run(`INSERT INTO challenge VALUES ('c1', 'l1', 'C1', '', 0)`);
    });
    await B.repos.challengeCompletions.complete('c1', t());
    expect(await A.repos.challengeCompletions.isCompleted('c1')).toBe(false);
    await A.repos.challengeCompletions.complete('c1', t()); // A has its own progress
    await expect(A.repos.challengeCompletions.remove('missing')).rejects.toBeInstanceOf(NotFoundError);
    expect(await B.repos.challengeCompletions.list()).toHaveLength(1);
  });

  it('defense in depth: B’s ciphertext copied into A’s row cannot be decrypted (AAD binds profile + row)', async () => {
    const b = await seed(B, 'bob');
    const a = await seed(A, 'alice');
    const bRow = await env.db.read((q) => q.get<{ payload: Uint8Array }>('SELECT payload FROM journal_entry WHERE id = ?', [b.journal]));
    await env.db.write((tx) => tx.run('UPDATE journal_entry SET payload = ? WHERE id = ?', [bRow!.payload, a.journal]));
    await expect(A.repos.journal.getById(a.journal)).rejects.toMatchObject({ reason: 'decode' });
    // Even moving the row to A wholesale (a scoping bug) fails authentication.
    await env.db.write((tx) => tx.run('UPDATE journal_entry SET profile_id = ? WHERE id = ?', [aId, b.journal]));
    await expect(A.repos.journal.getById(b.journal)).rejects.toMatchObject({ reason: 'decode' });
    expect(buildAad(aId, 'journal_entry', b.journal, 1)).not.toEqual(buildAad(bId, 'journal_entry', b.journal, 1));
  });
});

describe('session revocation', () => {
  it('every repository call throws SessionEndedError after revoke', async () => {
    const a = await seed(A, 'alice');
    A.scope.revoke();
    const calls: (() => Promise<unknown>)[] = [
      () => A.repos.mood.list(),
      () => A.repos.mood.getById(a.mood),
      () => A.repos.mood.insert(mood()),
      () => A.repos.mood.update(a.mood, {}),
      () => A.repos.mood.delete(a.mood),
      () => A.repos.mood.count(),
      () => A.repos.journal.list(),
      () => A.repos.wins.insert({ occurredAt: t(), payload: { title: 'x' } }),
      () => A.repos.weatherCache.get(),
      () => A.repos.challengeCompletions.list(),
    ];
    for (const c of calls) await expect(c()).rejects.toBeInstanceOf(SessionEndedError);
    expect(await B.repos.journal.count()).toBe(0); // other sessions unaffected
  });

  it('a read in flight when the session is revoked never delivers its result', async () => {
    await seed(A, 'alice');
    const pending = A.repos.journal.list();
    A.scope.revoke();
    await expect(pending).rejects.toBeInstanceOf(SessionEndedError);
  });

  it('a write queued behind another write is rejected if the session ends before it starts', async () => {
    let release!: () => void;
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    const blocker = env.db.write(
      () =>
        new Promise<void>((r) => {
          release = r;
          started();
        }),
    );
    await running;
    const queued = A.repos.wins.insert({ occurredAt: t(), payload: { title: 'late' } });
    A.scope.revoke();
    release();
    await blocker;
    await expect(queued).rejects.toBeInstanceOf(SessionEndedError);
    expect(await B.repos.wins.count()).toBe(0);
    const n = await env.db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM win'));
    expect(n?.n).toBe(0);
  });
});

describe('profile deletion = cryptographic erasure (D12)', () => {
  const eraser = (opts: { verify?: boolean } = {}) => {
    const calls: string[] = [];
    const e: KeyEraser & { calls: string[] } = {
      calls,
      async destroyProfileKeys(id) {
        calls.push(`destroy:${id}`);
      },
      async verifyDestroyed(id) {
        calls.push(`verify:${id}`);
        return opts.verify ?? true;
      },
    };
    return e;
  };
  const counts = async (profileId: string) => {
    const out: Record<string, number> = {};
    for (const table of PROFILE_OWNED_TABLES) {
      const r = await env.db.read((q) => q.get<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE profile_id = ?`, [profileId]));
      out[table] = r?.n ?? 0;
    }
    return out;
  };

  it('destroys + verifies keys BEFORE deleting data; cascades only the deleted profile', async () => {
    await seed(A, 'alice');
    await seed(B, 'bob');
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO profile_key_wrap VALUES (?, 'pin', 1, 'aurum.p.b.dev', ?, 1)`, [bId, new Uint8Array(40)]);
    });
    const order: string[] = [];
    const e = eraser();
    const spyEraser: KeyEraser = {
      destroyProfileKeys: async (id) => {
        const left = await env.db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM journal_entry WHERE profile_id = ?', [id]));
        order.push(`destroy(rowsStillPresent=${left?.n})`);
        return e.destroyProfileKeys(id);
      },
      verifyDestroyed: (id) => (order.push('verify'), e.verifyDestroyed(id)),
    };
    const events: string[] = [];
    env.db.bus.subscribe((ev) => ev.kind === 'commit' && events.push(ev.changes.map((c) => c.table).join(',')));

    await new ProfileDeletionService(env.db, spyEraser, env.clock.now).deleteProfile(bId);

    expect(order).toEqual(['destroy(rowsStillPresent=1)', 'verify']);
    expect(Object.values(await counts(bId)).every((n) => n === 0)).toBe(true);
    expect(await counts(aId)).toMatchObject({ mood_entry: 1, journal_entry: 1, win: 1, trusted_contact: 1, time_capsule: 1 });
    expect(await env.profiles.listVisible()).toEqual([expect.objectContaining({ id: aId })]);
    expect(events.some((x) => x.includes('profiles') && x.includes('journal_entry'))).toBe(true);
  });

  it('if key destruction cannot be verified, data is NOT deleted and the profile stays hidden + pending', async () => {
    await seed(B, 'bob');
    await expect(new ProfileDeletionService(env.db, eraser({ verify: false })).deleteProfile(bId)).rejects.toBeInstanceOf(
      KeyErasureUnverifiedError,
    );
    expect(await env.profiles.listVisible()).toEqual([expect.objectContaining({ id: aId })]);
    expect(await env.profiles.listPendingDeletion()).toEqual([bId]);
    expect(await env.profiles.getAuthMaterial(bId)).toBeNull(); // cannot be unlocked
    expect((await counts(bId)).journal_entry).toBe(1);
  });

  it('an interrupted deletion resumes at startup', async () => {
    await seed(B, 'bob');
    await new ProfileDeletionService(env.db, eraser({ verify: false })).deleteProfile(bId).catch(() => undefined);
    const resumed = await new ProfileDeletionService(env.db, eraser()).resumePending();
    expect(resumed).toEqual([bId]);
    expect((await counts(bId)).journal_entry).toBe(0);
    expect(await env.profiles.listPendingDeletion()).toEqual([]);
  });

  it('deleting an unknown profile → NotFoundError, nothing destroyed', async () => {
    const e = eraser();
    await expect(new ProfileDeletionService(env.db, e).deleteProfile(env.newId())).rejects.toBeInstanceOf(NotFoundError);
    expect(e.calls).toEqual([]);
  });
});

describe('profiles root table', () => {
  it('names: trimmed 1–40 chars, unique ignoring case (including non-ASCII), rename keeps uniqueness', async () => {
    await expect(createTestProfile(env, ' Carol')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(createTestProfile(env, 'x'.repeat(41))).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(createTestProfile(env, 'ALICE')).rejects.toMatchObject({ code: 'CONSTRAINT', kind: 'unique' });
    await createTestProfile(env, 'Émile');
    await expect(createTestProfile(env, 'éMILE')).rejects.toMatchObject({ kind: 'unique' });
    await expect(env.profiles.rename(aId, 'bob')).rejects.toMatchObject({ kind: 'unique' });
    await env.profiles.rename(aId, 'Alicia');
    expect((await env.profiles.getVisible(aId))?.displayName).toBe('Alicia');
  });

  it('no arbitrary profile limit', async () => {
    for (let i = 0; i < 25; i++) await createTestProfile(env, `Member ${i}`);
    expect(await env.profiles.listVisible()).toHaveLength(27);
  });

  it('exposes only non-secret fields to the picker', async () => {
    const [p] = await env.profiles.listVisible();
    expect(Object.keys(p!).sort()).toEqual(['biometricEnabled', 'createdAt', 'displayName', 'id', 'lastUnlockAt', 'recoveryEnabled']);
  });
});
