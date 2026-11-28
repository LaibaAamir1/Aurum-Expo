/**
 * @jest-environment node
 */
import { appendFileSync } from 'node:fs';

import { utf8Decode, utf8Encode } from '@/core/encoding/utf8';

import { NotFoundError, RecoveryError, ValidationError } from '../errors';
import { createQuarantineSnapshot } from '../recovery/quarantine';
import { RecoveryService } from '../recovery/recoveryService';
import { KeyWrapRepository } from '../repositories/keyWrapRepository';
import { createTestProfile, openTestDb, type TestEnv } from '../testing/harness';
import { nodeDriver } from '../testing/nodeDriver';

let env: TestEnv;
beforeEach(async () => {
  env = await openTestDb();
});
afterEach(() => env.cleanup());

describe('utf8 fallback (Hermes without TextEncoder/TextDecoder)', () => {
  const g = globalThis as { TextEncoder?: unknown; TextDecoder?: unknown };
  let saved: { e: unknown; d: unknown };
  beforeEach(() => {
    saved = { e: g.TextEncoder, d: g.TextDecoder };
    delete g.TextEncoder;
    delete g.TextDecoder;
  });
  afterEach(() => {
    g.TextEncoder = saved.e;
    g.TextDecoder = saved.d;
  });

  it.each(['', 'plain', 'é', '€', '\u{1F600}', 'mix É € \u{1F680}'])('matches the native encoder for %p', (s) => {
    const fallback = utf8Encode(s);
    expect(Buffer.from(fallback).toString('utf8')).toBe(s);
    expect(utf8Decode(fallback)).toBe(s);
  });

  it.each([
    [[0x80]],
    [[0xc0, 0x80]], // overlong
    [[0xed, 0xa0, 0x80]], // surrogate
    [[0xf4, 0x90, 0x80, 0x80]], // > U+10FFFF
    [[0xe2, 0x82]], // truncated
    [[0xff]],
  ])('rejects invalid sequence %p', (bytes) => {
    expect(() => utf8Decode(Uint8Array.from(bytes))).toThrow();
  });
});

describe('profile_key_wrap repository (K1 = A storage)', () => {
  it('upsert/get/listAliases/remove; cascade on profile delete', async () => {
    const p = await createTestProfile(env, 'Alice');
    const repo = new KeyWrapRepository(env.db, env.clock.now);
    expect(await repo.get(p.id, 'pin')).toBeNull();
    await env.db.write((tx) => repo.upsert(tx, { profileId: p.id, kind: 'pin', keyVersion: 1, keystoreAlias: `aurum.p.${p.id}.dev`, wrapped: new Uint8Array(44) }));
    await env.db.write((tx) =>
      repo.upsert(tx, { profileId: p.id, kind: 'biometric', keyVersion: 1, keystoreAlias: `aurum.p.${p.id}.bio`, wrapped: new Uint8Array(44) }),
    );
    await env.db.write((tx) => repo.upsert(tx, { profileId: p.id, kind: 'pin', keyVersion: 2, keystoreAlias: `aurum.p.${p.id}.dev`, wrapped: new Uint8Array(50) }));
    expect(await repo.get(p.id, 'pin')).toMatchObject({ keyVersion: 2, wrapped: expect.any(Uint8Array) });
    expect((await repo.listAliases(p.id)).sort()).toEqual([`aurum.p.${p.id}.bio`, `aurum.p.${p.id}.dev`]);
    await expect(
      env.db.write((tx) => repo.upsert(tx, { profileId: p.id, kind: 'pin', keyVersion: 1, keystoreAlias: 'a', wrapped: new Uint8Array(3) })),
    ).rejects.toBeInstanceOf(ValidationError);
    await env.db.write((tx) => repo.remove(tx, p.id, 'biometric'));
    expect(await repo.get(p.id, 'biometric')).toBeNull();
    await env.db.write((tx) => tx.run('DELETE FROM profiles WHERE id = ?', [p.id]));
    expect(await repo.get(p.id, 'pin')).toBeNull();
  });
});

describe('profiles repository details', () => {
  it('auth material (salts only), recordUnlock, missing ids', async () => {
    const p = await createTestProfile(env, 'Alice');
    expect(await env.profiles.getAuthMaterial(p.id)).toMatchObject({ id: p.id, keyVersion: 1, recoverySalt: null });
    env.clock.advance(5000);
    await env.profiles.recordUnlock(p.id);
    expect((await env.profiles.getVisible(p.id))?.lastUnlockAt).toBe(env.clock.now());
    await expect(env.profiles.recordUnlock(env.newId())).rejects.toBeInstanceOf(NotFoundError);
    await expect(env.profiles.rename(env.newId(), 'Nobody')).rejects.toBeInstanceOf(NotFoundError);
    await expect(env.profiles.rename(p.id, '')).rejects.toBeInstanceOf(ValidationError);
    expect(await env.profiles.getVisible(env.newId())).toBeNull();
  });

  it('create with a recovery salt enables recovery; invalid salts and params are rejected', async () => {
    const p = await env.profiles.create({ displayName: 'Rec', pinKdfSalt: new Uint8Array(16), pinKdfParams: '{}', recoverySalt: new Uint8Array(16) });
    expect(p.recoveryEnabled).toBe(true);
    await expect(env.profiles.create({ displayName: 'Bad', pinKdfSalt: new Uint8Array(8), pinKdfParams: '{}', recoverySalt: null })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(env.profiles.create({ displayName: 'Bad2', pinKdfSalt: new Uint8Array(16), pinKdfParams: 'nope', recoverySalt: null })).rejects.toBeInstanceOf(
      ValidationError,
    );
    // inside a transaction
    await env.db.write(async (tx) => {
      const list = await env.profiles.with(tx).listVisible();
      expect(list.map((x) => x.displayName)).toEqual(['Rec']);
    });
  });
});

describe('recovery service details', () => {
  it('lists quarantines newest first and reports presence (blocks orphan-key sweeps)', async () => {
    const recovery = new RecoveryService({ driver: nodeDriver, fs: env.fs, paths: env.paths, now: env.clock.now });
    expect(await recovery.hasQuarantine()).toBe(false);
    await createTestProfile(env, 'Alice');
    await createQuarantineSnapshot({ db: env.db, fs: env.fs, paths: env.paths, activeName: 'aurum-data.db', now: env.clock.now });
    expect(await recovery.hasQuarantine()).toBe(true);
    const [q] = await recovery.listQuarantines();
    expect(q?.manifest.sourceName).toBe('aurum-data.db');
  });

  it('refuses to check a master whose bytes changed after preservation', async () => {
    await createTestProfile(env, 'Alice');
    const snap = await createQuarantineSnapshot({ db: env.db, fs: env.fs, paths: env.paths, activeName: 'aurum-data.db', now: env.clock.now });
    appendFileSync(`${snap.dir}/aurum-data.db`, 'x');
    await expect(new RecoveryService({ driver: nodeDriver, fs: env.fs, paths: env.paths, now: env.clock.now }).checkOriginalViaQuarantine(snap.dir, snap.manifest)).rejects.toBeInstanceOf(
      RecoveryError,
    );
  });
});
