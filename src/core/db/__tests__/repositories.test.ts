/**
 * @jest-environment node
 */
import { buildAad, ENVELOPE } from '../codec';
import { ConstraintError, NotFoundError, PayloadError, ValidationError } from '../errors';
import { ChallengeCatalogRepository } from '../repositories/otherRepositories';
import { createPlaintextTestCodec } from '../testing/plaintextTestCodec';
import { createTestProfile, KARACHI, openTestDb, sessionFor, type TestEnv } from '../testing/harness';
import { offsetMinutesAt } from '@/core/time/zonedTime';

let env: TestEnv;
let pid: string;
beforeEach(async () => {
  env = await openTestDb();
  pid = (await createTestProfile(env, 'Alice')).id;
});
afterEach(() => env.cleanup());

const now = () => env.clock.now();
const moodInput = (o: Partial<{ recordedAt: number; tz: string; offset: number; source: 'manual' | 'camera' }> = {}) => {
  const recordedAt = o.recordedAt ?? now() - 60_000;
  const tz = o.tz ?? KARACHI;
  return {
    recordedAt,
    recordedTzOffsetMin: o.offset ?? offsetMinutesAt(recordedAt, tz),
    source: o.source ?? ('manual' as const),
    payload: { moodId: 'good', tagIds: ['sleep'], note: 'fine', recordedTzName: tz },
  };
};

describe('CRUD for every profile-owned repository', () => {
  it('mood: insert → get → list → update → delete', async () => {
    const { repos } = sessionFor(env, pid);
    const a = await repos.mood.insert(moodInput());
    expect(await repos.mood.getById(a.id)).toMatchObject({ id: a.id, profileId: pid, source: 'manual', payload: { moodId: 'good' } });
    env.clock.advance(1000);
    const b = await repos.mood.insert(moodInput({ recordedAt: now() - 10 }));
    expect((await repos.mood.list()).items.map((r) => r.id)).toEqual([b.id, a.id]); // recorded_at DESC
    env.clock.advance(1000);
    const updated = await repos.mood.update(a.id, { payload: { ...a.payload, moodId: 'low' } });
    expect(updated.payload.moodId).toBe('low');
    expect(updated.createdAt).toBe(a.createdAt);
    expect(updated.updatedAt).toBeGreaterThan(a.updatedAt);
    await repos.mood.delete(a.id);
    expect(await repos.mood.getById(a.id)).toBeNull();
    expect(await repos.mood.count()).toBe(1);
  });

  it('journal, wins, trusted contacts, time capsules', async () => {
    const { repos } = sessionFor(env, pid);
    const j = await repos.journal.insert({ payload: { title: 'Day', body: 'Text' } });
    expect((await repos.journal.getById(j.id))?.payload.body).toBe('Text');
    const w = await repos.wins.insert({ occurredAt: now(), payload: { title: 'Ran 5k' } });
    expect((await repos.wins.list()).items[0]?.id).toBe(w.id);
    const c2 = await repos.trustedContacts.insert({ sortOrder: 1, payload: { name: 'Bob', phone: '+92 300 1234567' } });
    const c1 = await repos.trustedContacts.insert({ sortOrder: 0, payload: { name: 'Ann', phone: '0300-7654321' } });
    expect((await repos.trustedContacts.list()).items.map((c) => c.id)).toEqual([c1.id, c2.id]);
    const cap = await repos.timeCapsules.insert({ unlockAt: now() + 86_400_000, openedAt: null, payload: { title: 'Future', message: 'Hi' } });
    await expect(repos.timeCapsules.update(cap.id, { openedAt: now() })).rejects.toBeInstanceOf(ValidationError);
    env.clock.advance(86_400_001);
    expect((await repos.timeCapsules.update(cap.id, { openedAt: now() })).openedAt).toBe(now());
    for (const [repo, id] of [
      [repos.journal, j.id],
      [repos.wins, w.id],
      [repos.trustedContacts, c1.id],
      [repos.timeCapsules, cap.id],
    ] as const) {
      await repo.delete(id);
      expect(await repo.getById(id)).toBeNull();
    }
  });

  it('weather cache: upsert → get → replace → delete (one row per profile)', async () => {
    const { repos } = sessionFor(env, pid);
    const snap = {
      provider: 'open-meteo' as const,
      location: { latitude: 24.86, longitude: 67.01 },
      current: { temperatureC: 30, apparentTemperatureC: 33, weatherCode: 1, humidityPct: 60, windSpeedKmh: 12 },
      hourly: [],
      daily: [],
    };
    expect(await repos.weatherCache.get()).toBeNull();
    await repos.weatherCache.upsert(snap, now());
    await repos.weatherCache.upsert({ ...snap, current: { ...snap.current, temperatureC: 31 } }, now() + 1);
    expect((await repos.weatherCache.get())?.snapshot.current.temperatureC).toBe(31);
    await repos.weatherCache.delete();
    expect(await repos.weatherCache.get()).toBeNull();
  });

  it('challenge completions: once per challenge, list, remove; catalog is read-only and empty', async () => {
    const { repos } = sessionFor(env, pid);
    const catalog = new ChallengeCatalogRepository(env.db);
    expect(await catalog.listLevels()).toEqual([]);
    expect(await catalog.listChallenges()).toEqual([]);
    await env.db.write(async (tx) => {
      await tx.run(`INSERT INTO challenge_level VALUES ('l1', 1, 'L1', '')`);
      await tx.run(`INSERT INTO challenge VALUES ('c1', 'l1', 'C1', '', 0)`);
    });
    await repos.challengeCompletions.complete('c1', now());
    expect(await repos.challengeCompletions.isCompleted('c1')).toBe(true);
    await expect(repos.challengeCompletions.complete('c1', now())).rejects.toBeInstanceOf(ConstraintError);
    await repos.challengeCompletions.remove('c1');
    expect(await repos.challengeCompletions.list()).toEqual([]);
  });

  it('update/delete of a missing id → NotFoundError; pagination is bounded', async () => {
    const { repos } = sessionFor(env, pid);
    await expect(repos.wins.delete(env.newId())).rejects.toBeInstanceOf(NotFoundError);
    await expect(repos.wins.update(env.newId(), { occurredAt: now() })).rejects.toBeInstanceOf(NotFoundError);
    for (let i = 0; i < 5; i++) await repos.wins.insert({ occurredAt: now() - i, payload: { title: `w${i}` } });
    expect((await repos.wins.list({ limit: 2 })).items).toHaveLength(2);
    expect((await repos.wins.list({ limit: 2, offset: 4 })).items).toHaveLength(1);
  });

  it('multi-repository writes are atomic via repos.with(tx)', async () => {
    const { repos } = sessionFor(env, pid);
    await expect(
      env.db.write(async (tx) => {
        const r = repos.with(tx);
        await r.wins.insert({ occurredAt: now(), payload: { title: 'kept?' } });
        await r.journal.insert({ payload: { title: '', body: '' } }); // invalid → ValidationError
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await repos.wins.count()).toBe(0);
  });
});

describe('Zod validation (D5)', () => {
  it('rejects invalid input BEFORE anything is written, reporting paths not values', async () => {
    const { repos, codec } = sessionFor(env, pid);
    const before = codec.encodeCount;
    const err = await repos.mood
      .insert({ ...moodInput(), payload: { moodId: '', tagIds: 'x', recordedTzName: KARACHI } as never })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).not.toMatch(/x"/);
    expect(codec.encodeCount).toBe(before);
    expect(await repos.mood.count()).toBe(0);
  });

  it('unknown payload keys are rejected (strict schemas)', async () => {
    const { repos } = sessionFor(env, pid);
    await expect(repos.wins.insert({ occurredAt: now(), payload: { title: 't', extra: 1 } as never })).rejects.toBeInstanceOf(ValidationError);
  });

  it('a stored payload that fails validation after decoding is skipped and reported, not thrown in lists', async () => {
    const { repos, scope, codec } = sessionFor(env, pid);
    const good = await repos.wins.insert({ occurredAt: now(), payload: { title: 'good' } });
    // Write a well-authenticated envelope whose JSON violates the schema (simulates corrupt/old data).
    const badId = env.newId();
    const envelope = codec.encode(new TextEncoder().encode(JSON.stringify({ title: 42 })), buildAad(pid, 'win', badId, 1));
    await env.db.write((tx) =>
      tx.run('INSERT INTO win (id, profile_id, occurred_at, payload, payload_version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)', [
        badId,
        scope.profileId,
        now(),
        envelope,
        now(),
        now(),
      ]),
    );
    const list = await repos.wins.list();
    expect(list.items.map((i) => i.id)).toEqual([good.id]);
    expect(list.unreadable).toEqual([{ id: badId, reason: 'validation' }]);
    await expect(repos.wins.getById(badId)).rejects.toBeInstanceOf(PayloadError);
  });

  it('tampered ciphertext → PayloadError(decode); wrong format byte → PayloadError(format)', async () => {
    const { repos } = sessionFor(env, pid);
    const w = await repos.wins.insert({ occurredAt: now(), payload: { title: 'secret' } });
    const row = await env.db.read((q) => q.get<{ payload: Uint8Array }>('SELECT payload FROM win WHERE id = ?', [w.id]));
    const tampered = new Uint8Array(row!.payload);
    const i = ENVELOPE.NONCE_LENGTH + 2;
    tampered[i] = (tampered[i] ?? 0) ^ 0xff;
    await env.db.write((tx) => tx.run('UPDATE win SET payload = ? WHERE id = ?', [tampered, w.id]));
    await expect(repos.wins.getById(w.id)).rejects.toMatchObject({ reason: 'decode' });
    tampered[0] = 9;
    await env.db.write((tx) => tx.run('UPDATE win SET payload = ? WHERE id = ?', [tampered, w.id]));
    await expect(repos.wins.getById(w.id)).rejects.toMatchObject({ reason: 'format' });
  });

  it('every update re-encrypts with a fresh nonce', async () => {
    const { repos } = sessionFor(env, pid);
    const w = await repos.wins.insert({ occurredAt: now(), payload: { title: 'a' } });
    const nonceOf = async () =>
      (await env.db.read((q) => q.get<{ payload: Uint8Array }>('SELECT payload FROM win WHERE id = ?', [w.id])))!.payload.slice(1, 13).join(',');
    const n1 = await nonceOf();
    await repos.wins.update(w.id, { payload: { title: 'a' } });
    expect(await nonceOf()).not.toBe(n1);
  });
});

describe('mood date/time (D3, R6, T1)', () => {
  it('R6: recorded_at <= now + 5 minutes; any past time allowed', async () => {
    const { repos } = sessionFor(env, pid);
    await expect(repos.mood.insert(moodInput({ recordedAt: now() + 5 * 60_000 }))).resolves.toBeDefined();
    await expect(repos.mood.insert(moodInput({ recordedAt: now() + 5 * 60_000 + 1 }))).rejects.toMatchObject({
      issues: [{ path: 'recordedAt', code: 'too_far_in_future' }],
    });
    await expect(repos.mood.insert(moodInput({ recordedAt: Date.UTC(2001, 0, 1) }))).resolves.toBeDefined();
  });

  it('offset must match the original zone at that instant', async () => {
    const { repos } = sessionFor(env, pid);
    await expect(repos.mood.insert(moodInput({ offset: 0 }))).rejects.toMatchObject({
      issues: [{ path: 'recordedTzOffsetMin', code: 'offset_zone_mismatch' }],
    });
  });

  it('editing converts wall-clock time in the ORIGINAL zone and never changes the zone name', async () => {
    const { repos } = sessionFor(env, pid);
    env.clock.set(Date.UTC(2026, 6, 20, 12, 0));
    const entry = await repos.mood.insert(moodInput({ tz: 'Europe/Berlin', recordedAt: Date.UTC(2026, 6, 10, 8, 0) }));
    expect(entry.recordedTzOffsetMin).toBe(120); // CEST
    // Edit to a winter date: 09:30 local Berlin time on 15 Jan 2026 (CET, +60)
    const { record } = await repos.mood.editRecordedTime(entry.id, { year: 2026, month: 1, day: 15, hour: 9, minute: 30 });
    expect(record.recordedAt).toBe(Date.UTC(2026, 0, 15, 8, 30));
    expect(record.recordedTzOffsetMin).toBe(60);
    expect(record.payload.recordedTzName).toBe('Europe/Berlin');
    expect(record.createdAt).toBe(entry.createdAt);
  });

  it('T1: a nonexistent local time (DST gap) is rejected; a repeated time resolves to the earlier instant', async () => {
    const { repos } = sessionFor(env, pid);
    env.clock.set(Date.UTC(2026, 11, 1));
    const e = await repos.mood.insert(moodInput({ tz: 'Europe/Berlin', recordedAt: Date.UTC(2026, 2, 1, 10) }));
    await expect(repos.mood.editRecordedTime(e.id, { year: 2026, month: 3, day: 29, hour: 2, minute: 30 })).rejects.toMatchObject({
      issues: [{ path: 'recordedAt', code: 'nonexistent_local_time' }],
    });
    const earlier = await repos.mood.editRecordedTime(e.id, { year: 2026, month: 10, day: 25, hour: 2, minute: 30 });
    expect(earlier.ambiguous).toBe(true);
    expect(earlier.record.recordedAt).toBe(Date.UTC(2026, 9, 25, 0, 30)); // +02:00
    const later = await repos.mood.editRecordedTime(e.id, { year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, { prefer: 'later' });
    expect(later.record.recordedAt).toBe(Date.UTC(2026, 9, 25, 1, 30)); // +01:00
  });

  it('editing into the future beyond 5 minutes is rejected (R6 applies to edits)', async () => {
    const { repos } = sessionFor(env, pid);
    env.clock.set(Date.UTC(2026, 10, 27, 10, 0));
    const e = await repos.mood.insert(moodInput({ recordedAt: Date.UTC(2026, 10, 27, 4, 0) }));
    // Karachi is +05:00 → 15:06 local = 10:06 UTC = now + 6 min
    await expect(repos.mood.editRecordedTime(e.id, { year: 2026, month: 11, day: 27, hour: 15, minute: 6 })).rejects.toMatchObject({
      issues: [{ path: 'recordedAt', code: 'too_far_in_future' }],
    });
    await expect(repos.mood.editRecordedTime(e.id, { year: 2026, month: 11, day: 27, hour: 15, minute: 5 })).resolves.toBeDefined();
  });

  it('falls back to the stored fixed offset when the zone cannot be resolved; zone name kept', async () => {
    const { repos, codec, scope } = sessionFor(env, pid);
    const id = env.newId();
    const at = Date.UTC(2026, 5, 1, 6, 0);
    const payload = { moodId: 'good', tagIds: [], recordedTzName: 'Mars/Olympus_Mons' };
    const envelope = codec.encode(new TextEncoder().encode(JSON.stringify(payload)), buildAad(pid, 'mood_entry', id, 1));
    await env.db.write(async (tx) => {
      await tx.run('INSERT INTO nonce_registry VALUES (?, 1, ?)', [scope.profileId, envelope.slice(1, 13)]);
      await tx.run(
        `INSERT INTO mood_entry (id, profile_id, recorded_at, recorded_tz_offset_min, source, payload, payload_version, created_at, updated_at)
         VALUES (?, ?, ?, 330, 'manual', ?, 1, ?, ?)`,
        [id, pid, at, envelope, now(), now()],
      );
    });
    const r = await repos.mood.editRecordedTime(id, { year: 2026, month: 6, day: 1, hour: 12, minute: 0 });
    expect(r.usedFixedOffset).toBe(true);
    expect(r.record.recordedAt).toBe(Date.UTC(2026, 5, 1, 6, 30));
    expect(r.record.recordedTzOffsetMin).toBe(330);
    expect(r.record.payload.recordedTzName).toBe('Mars/Olympus_Mons');
  });
});

describe('nonce registry (R2)', () => {
  it('registers one nonce per payload write in the same transaction', async () => {
    const { repos } = sessionFor(env, pid);
    const w = await repos.wins.insert({ occurredAt: now(), payload: { title: 'a' } });
    await repos.wins.update(w.id, { payload: { title: 'b' } });
    await repos.journal.insert({ payload: { title: '', body: 'x' } });
    const n = await env.db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM nonce_registry WHERE profile_id = ?', [pid]));
    expect(n?.n).toBe(3);
  });

  it('a repeated nonce aborts the whole transaction: payload row and nonce row both absent', async () => {
    const fixed = new Uint8Array(12).fill(9);
    const { repos } = sessionFor(env, pid, createPlaintextTestCodec({ nonce: () => fixed }));
    await repos.wins.insert({ occurredAt: now(), payload: { title: 'first' } });
    await expect(repos.journal.insert({ payload: { title: '', body: 'second' } })).rejects.toBeInstanceOf(ConstraintError);
    expect(await repos.journal.count()).toBe(0);
    const n = await env.db.read((q) => q.get<{ n: number }>('SELECT count(*) AS n FROM nonce_registry'));
    expect(n?.n).toBe(1);
  });

  it('a repeated nonce on UPDATE leaves the old payload intact', async () => {
    let call = 0;
    const fixed = new Uint8Array(12).fill(4);
    const { repos } = sessionFor(env, pid, createPlaintextTestCodec({ nonce: () => (call++ === 0 ? fixed : fixed) }));
    const w = await repos.wins.insert({ occurredAt: now(), payload: { title: 'original' } });
    await expect(repos.wins.update(w.id, { payload: { title: 'changed' } })).rejects.toBeInstanceOf(ConstraintError);
    expect((await repos.wins.getById(w.id))?.payload.title).toBe('original');
  });
});
