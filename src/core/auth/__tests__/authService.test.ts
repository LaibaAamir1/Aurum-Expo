/**
 * @jest-environment node
 */
import { AesPayloadCodec } from '@/core/crypto/aesPayloadCodec';
import { DEFAULT_SCRYPT } from '@/core/crypto/kdf';
import { createRepositories } from '@/core/db/createRepositories';
import { createProfileScope } from '@/core/db/scopeFactory';
import { openTestDb, type TestEnv } from '@/core/db/testing/harness';
import { createFakeKeystore } from '@/core/keystore/testing/fakeKeystore';

import { AuthError, AuthService } from '../authService';
import { checkPin, lockoutMs } from '../pinPolicy';

const FAST = { ...DEFAULT_SCRYPT, N: 2 ** 14 };
const PROMPT = { title: 't', subtitle: 's', negative: 'Use PIN' };
let env: TestEnv;
let fake: ReturnType<typeof createFakeKeystore>;
let auth: AuthService;

beforeEach(async () => {
  env = await openTestDb();
  fake = createFakeKeystore();
  auth = new AuthService({ db: env.db, keystore: fake.keystore, now: env.clock.now, kdf: FAST });
});
afterEach(() => env.cleanup());

const repos = (profileId: string, dataKey: Uint8Array) =>
  createRepositories(env.db, createProfileScope({ profileId, keyVersion: 1, codec: new AesPayloadCodec(dataKey) }), {
    now: env.clock.now,
    newId: env.newId,
  });

describe('PIN policy', () => {
  it.each([
    ['12345', false],
    ['111111', false],
    ['123456', false],
    ['987654', false],
    ['482916', true],
    ['correct horse', true],
    [' 482916', false],
  ])('%p → %p', (pin, ok) => expect(checkPin(pin).ok).toBe(ok));

  it('lockout schedule', () => {
    expect([1, 4, 5, 6, 7, 8, 9, 20].map(lockoutMs)).toEqual([0, 0, 30_000, 60_000, 300_000, 900_000, 3_600_000, 3_600_000]);
  });
});

describe('profile creation and PIN unlock', () => {
  it('each profile gets its own random 128-bit key and its own Keystore key; nothing secret in SQLite', async () => {
    const a = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    const b = await auth.createProfile({ displayName: 'Bob', pin: '482916', withRecoveryCode: false });
    expect(a.key.dataKey.length).toBe(16);
    expect(a.key.dataKey).not.toEqual(b.key.dataKey);
    expect(fake.aliases()).toEqual([`aurum.p.${a.profile.id}.dev`, `aurum.p.${b.profile.id}.dev`].sort());
    // No plaintext key anywhere in the database
    const blobs = await env.db.read((q) => q.all<{ wrapped: Uint8Array }>('SELECT wrapped FROM profile_key_wrap'));
    for (const { wrapped } of blobs) expect(Buffer.from(wrapped).includes(Buffer.from(a.key.dataKey))).toBe(false);
  });

  it('correct PIN unlocks the same key; it encrypts real data with AES-128-GCM', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    await repos(c.profile.id, c.key.dataKey).journal.insert({ payload: { title: 'T', body: 'secret body' } });
    const r = await auth.unlockWithPin(c.profile.id, '482916');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.key.dataKey).toEqual(c.key.dataKey);
    const list = await repos(c.profile.id, r.key.dataKey).journal.list();
    expect(list.items[0]?.payload.body).toBe('secret body');
    const raw = await env.db.read((q) => q.get<{ payload: Uint8Array }>('SELECT payload FROM journal_entry'));
    expect(raw?.payload[0]).toBe(1); // AES-128-GCM envelope
    expect(Buffer.from(raw!.payload).includes(Buffer.from('secret body'))).toBe(false);
  });

  it('one profile’s PIN/key cannot open another profile', async () => {
    const a = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    const b = await auth.createProfile({ displayName: 'Bob', pin: '739205', withRecoveryCode: false });
    await repos(b.profile.id, b.key.dataKey).wins.insert({ occurredAt: env.clock.now(), payload: { title: 'B' } });
    expect((await auth.unlockWithPin(b.profile.id, '482916')).ok).toBe(false);
    // Even with A's key bound to B's id, B's payloads fail authentication.
    const wrongKey = repos(b.profile.id, a.key.dataKey);
    expect((await wrongKey.wins.list()).unreadable).toHaveLength(1);
  });

  it('wrong PINs count toward a per-profile lockout; correct PIN resets it', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    const id = c.profile.id;
    for (let i = 1; i <= 4; i++) {
      const r = await auth.unlockWithPin(id, '000001');
      expect(r).toMatchObject({ ok: false, reason: 'wrong_pin', attemptsBeforeLockout: 4 - i, lockedUntil: null });
    }
    const fifth = await auth.unlockWithPin(id, '000001');
    expect(fifth).toMatchObject({ ok: false, reason: 'wrong_pin', lockedUntil: env.clock.now() + 30_000 });
    expect(await auth.unlockWithPin(id, '482916')).toMatchObject({ ok: false, reason: 'locked' }); // even the right PIN waits
    env.clock.advance(30_001);
    expect((await auth.unlockWithPin(id, '482916')).ok).toBe(true);
    expect(await auth.unlockWithPin(id, '000001')).toMatchObject({ attemptsBeforeLockout: 3 });
  });

  it('device-locked Keystore errors are not counted as wrong PINs', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    fake.state.deviceLocked = true;
    await expect(auth.unlockWithPin(c.profile.id, '482916')).rejects.toMatchObject({ code: 'DEVICE_LOCKED' });
    const n = await env.db.read((q) => q.get<{ f: number }>('SELECT failed_pin_attempts f FROM profiles WHERE id = ?', [c.profile.id]));
    expect(n?.f).toBe(0);
  });

  it('weak PINs are rejected and creation leaves no Keystore key behind on failure', async () => {
    await expect(auth.createProfile({ displayName: 'Alice', pin: '123456', withRecoveryCode: false })).rejects.toBeInstanceOf(AuthError);
    await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    await expect(auth.createProfile({ displayName: 'ALICE', pin: '482916', withRecoveryCode: false })).rejects.toMatchObject({ kind: 'unique' });
    expect(fake.aliases()).toHaveLength(1);
  });

  it('change PIN: old PIN stops working, data key unchanged', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    await expect(auth.changePin(c.profile.id, '000001', '739205')).rejects.toMatchObject({ reason: 'wrong_pin' });
    await auth.changePin(c.profile.id, '482916', '739205');
    expect((await auth.unlockWithPin(c.profile.id, '482916')).ok).toBe(false);
    const r = await auth.unlockWithPin(c.profile.id, '739205');
    expect(r.ok && r.key.dataKey).toEqual(c.key.dataKey);
  });
});

describe('biometric convenience unlock', () => {
  it('requires the PIN to enable; unlocks the same key; PIN still works', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    await expect(auth.enableBiometric(c.profile.id, '000001', PROMPT)).rejects.toMatchObject({ reason: 'wrong_pin' });
    await auth.enableBiometric(c.profile.id, '482916', PROMPT);
    const k = await auth.unlockWithBiometric(c.profile.id, PROMPT);
    expect(k.dataKey).toEqual(c.key.dataKey);
    expect((await auth.unlockWithPin(c.profile.id, '482916')).ok).toBe(true);
  });

  it('unavailable hardware/enrollment blocks enabling', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    fake.state.biometricStatus = { status: 'none_enrolled', hasFingerprintHardware: true };
    await expect(auth.enableBiometric(c.profile.id, '482916', PROMPT)).rejects.toMatchObject({ reason: 'biometric_unavailable' });
  });

  it('cancel is reported, not counted; new enrollment invalidates and removes biometric unlock', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    await auth.enableBiometric(c.profile.id, '482916', PROMPT);
    fake.state.biometricOutcome = 'CANCELED';
    await expect(auth.unlockWithBiometric(c.profile.id, PROMPT)).rejects.toMatchObject({ code: 'CANCELED' });
    fake.state.biometricOutcome = 'success';
    fake.invalidateBiometricKeys();
    await expect(auth.unlockWithBiometric(c.profile.id, PROMPT)).rejects.toMatchObject({ reason: 'biometric_invalidated' });
    expect((await auth.listProfiles())[0]?.biometricEnabled).toBe(false);
    expect(fake.aliases()).toEqual([`aurum.p.${c.profile.id}.dev`]);
  });

  it('biometric unlock is refused while the PIN lockout is active', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    await auth.enableBiometric(c.profile.id, '482916', PROMPT);
    for (let i = 0; i < 5; i++) await auth.unlockWithPin(c.profile.id, '000001');
    await expect(auth.unlockWithBiometric(c.profile.id, PROMPT)).rejects.toMatchObject({ reason: 'locked' });
  });
});

describe('recovery code (one-time, same device)', () => {
  it('restores access with a new PIN; the code then stops working; data intact', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: true });
    expect(c.recoveryCode).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}-[0-9A-Z]{6}$/);
    await repos(c.profile.id, c.key.dataKey).wins.insert({ occurredAt: env.clock.now(), payload: { title: 'kept' } });
    const r = await auth.recoverWithCode(c.profile.id, c.recoveryCode!.toLowerCase(), '739205');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((await repos(c.profile.id, r.key.dataKey).wins.list()).items[0]?.payload.title).toBe('kept');
    expect((await auth.unlockWithPin(c.profile.id, '482916')).ok).toBe(false);
    expect((await auth.unlockWithPin(c.profile.id, '739205')).ok).toBe(true);
    await expect(auth.recoverWithCode(c.profile.id, c.recoveryCode!, '264810')).rejects.toMatchObject({ reason: 'no_recovery' });
  });

  it('wrong codes count toward a separate lockout; a new code can be issued with the PIN', async () => {
    const c = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: true });
    for (let i = 0; i < 5; i++) await auth.recoverWithCode(c.profile.id, '00000-00000-00000-00000-000000', '739205');
    expect(await auth.recoverWithCode(c.profile.id, c.recoveryCode!, '739205')).toMatchObject({ ok: false, reason: 'locked' });
    expect((await auth.unlockWithPin(c.profile.id, '482916')).ok).toBe(true); // PIN lockout is separate
    const fresh = await auth.createRecoveryCode(c.profile.id, '482916');
    expect(fresh).not.toBe(c.recoveryCode);
  });

  it("one profile's recovery code cannot open another profile", async () => {
    const a = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: true });
    const b = await auth.createProfile({ displayName: 'Bob', pin: '739205', withRecoveryCode: true });
    expect(await auth.recoverWithCode(b.profile.id, a.recoveryCode!, '264810')).toMatchObject({ ok: false, reason: 'wrong_pin' });
  });
});

describe('profile deletion = cryptographic erasure', () => {
  it('requires the PIN; destroys + verifies Keystore keys, then deletes only that profile', async () => {
    const a = await auth.createProfile({ displayName: 'Alice', pin: '482916', withRecoveryCode: false });
    const b = await auth.createProfile({ displayName: 'Bob', pin: '739205', withRecoveryCode: true });
    await auth.enableBiometric(b.profile.id, '739205', PROMPT);
    await repos(b.profile.id, b.key.dataKey).journal.insert({ payload: { title: '', body: 'bob' } });
    await expect(auth.deleteProfile(b.profile.id, '000001')).rejects.toMatchObject({ reason: 'wrong_pin' });
    await auth.deleteProfile(b.profile.id, '739205');
    expect(fake.aliases()).toEqual([`aurum.p.${a.profile.id}.dev`]);
    expect((await auth.listProfiles()).map((p) => p.displayName)).toEqual(['Alice']);
    const left = await env.db.read((q) => q.get<{ n: number }>('SELECT count(*) n FROM journal_entry'));
    expect(left?.n).toBe(0);
  });

  it('if the Keystore refuses deletion, data is kept and the profile stays hidden/pending', async () => {
    const b = await auth.createProfile({ displayName: 'Bob', pin: '739205', withRecoveryCode: false });
    fake.state.failDelete = true;
    await expect(auth.deleteProfile(b.profile.id, '739205')).rejects.toMatchObject({ code: 'KEY_ERASURE_UNVERIFIED' });
    expect(await auth.listProfiles()).toEqual([]);
    expect(await env.profiles.listPendingDeletion()).toEqual([b.profile.id]);
  });
});
