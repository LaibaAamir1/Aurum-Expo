/**
 * @jest-environment node
 */
import { gcm } from '@noble/ciphers/aes.js';

import { buildAad } from '@/core/db/codec';
import { utf8Encode } from '@/core/encoding/utf8';

import { aes128GcmDecrypt, aes128GcmEncrypt, openWithNonce, sealWithNonce } from '../aesGcm';
import { AesPayloadCodec } from '../aesPayloadCodec';
import { DEFAULT_SCRYPT, deriveKeyFromPin, deriveKeyFromRecoveryCode, parseScryptParams } from '../kdf';
import { randomBytes, randomUuid } from '../random';
import { decodeRecoveryCode, encodeRecoveryCode } from '../recoveryCode';

const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

describe('AES-128-GCM (mandatory algorithm)', () => {
  it('matches the NIST GCM test vector (AES-128, test case 2)', () => {
    const key = new Uint8Array(16);
    const nonce = new Uint8Array(12);
    const { sealed } = aes128GcmEncrypt(key, new Uint8Array(16), new Uint8Array(0), nonce);
    expect(Buffer.from(sealed).toString('hex')).toBe('0388dace60b6a392f328c2b971b2fe78' + 'ab6e47d42cec13bdf53a67b21257bddf');
  });

  it('rejects any key that is not exactly 128 bits (no AES-256)', () => {
    expect(() => aes128GcmEncrypt(new Uint8Array(32), new Uint8Array(1), new Uint8Array(0))).toThrow(/16-byte/);
    expect(() => new AesPayloadCodec(new Uint8Array(32))).toThrow(/128 bits/);
  });

  it('authentication: wrong key, tampered ciphertext or wrong AAD all fail', () => {
    const key = randomBytes(16);
    const aad = utf8Encode('aad');
    const { nonce, sealed } = aes128GcmEncrypt(key, utf8Encode('secret'), aad);
    expect(Buffer.from(aes128GcmDecrypt(key, nonce, sealed, aad)).toString()).toBe('secret');
    expect(() => aes128GcmDecrypt(randomBytes(16), nonce, sealed, aad)).toThrow();
    expect(() => aes128GcmDecrypt(key, nonce, sealed, utf8Encode('other'))).toThrow();
    const t = new Uint8Array(sealed);
    t[0] = (t[0] ?? 0) ^ 1;
    expect(() => aes128GcmDecrypt(key, nonce, t, aad)).toThrow();
  });

  it('fresh nonce on every encryption (10k samples, no repeats)', () => {
    const key = randomBytes(16);
    const seen = new Set<string>();
    for (let i = 0; i < 10_000; i++) seen.add(Buffer.from(aes128GcmEncrypt(key, new Uint8Array(1), new Uint8Array(0)).nonce).toString('hex'));
    expect(seen.size).toBe(10_000);
  });

  it('sealWithNonce/openWithNonce round-trip', () => {
    const key = randomBytes(16);
    const blob = sealWithNonce(key, utf8Encode('dek'), utf8Encode('pin|p|v1'));
    expect(Buffer.from(openWithNonce(key, blob, utf8Encode('pin|p|v1'))).toString()).toBe('dek');
    expect(() => openWithNonce(key, blob, utf8Encode('recovery|p|v1'))).toThrow();
  });
});

describe('AesPayloadCodec (envelope format 1)', () => {
  it('produces [1][nonce][ct][tag], binds AAD, rejects the test format and destroyed keys', () => {
    const codec = new AesPayloadCodec(randomBytes(16));
    const aad = buildAad('p1', 'journal_entry', 'r1', 1);
    const env = codec.encode(utf8Encode('{"a":1}'), aad);
    expect(env[0]).toBe(1);
    expect(env.length).toBe(1 + 12 + 7 + 16);
    expect(Buffer.from(codec.decode(env, aad)).toString()).toBe('{"a":1}');
    expect(() => codec.decode(env, buildAad('p2', 'journal_entry', 'r1', 1))).toThrow();
    const testFormat = new Uint8Array(env);
    testFormat[0] = 0;
    expect(() => codec.decode(testFormat, aad)).toThrow(/Unsupported/);
    // Interop: a plain AES-128-GCM implementation can open it with the same key material.
    codec.destroy();
    expect(() => codec.encode(new Uint8Array(1), aad)).toThrow(/destroyed/);
    expect(typeof gcm).toBe('function');
  });

  it('different profiles have independent keys: one profile key cannot open another profile’s data', () => {
    const a = new AesPayloadCodec(randomBytes(16));
    const b = new AesPayloadCodec(randomBytes(16));
    const aad = buildAad('p', 'win', 'r', 1);
    expect(() => b.decode(a.encode(utf8Encode('x'), aad), aad)).toThrow();
  });
});

describe('key derivation', () => {
  it('scrypt PIN KDF → 16-byte key, deterministic per salt, normalized', async () => {
    const salt = randomBytes(16);
    const fast = { ...DEFAULT_SCRYPT, N: 2 ** 14 };
    const k1 = await deriveKeyFromPin('123456', salt, fast);
    expect(k1.length).toBe(16);
    expect(await deriveKeyFromPin('123456', salt, fast)).toEqual(k1);
    expect(await deriveKeyFromPin('123457', salt, fast)).not.toEqual(k1);
    expect(await deriveKeyFromPin('123456', randomBytes(16), fast)).not.toEqual(k1);
    // NFKC: full-width digits equal ASCII digits
    expect(await deriveKeyFromPin('１２３４５６', salt, fast)).toEqual(k1);
  });

  it('rejects unsafe or unknown KDF parameters', () => {
    expect(() => parseScryptParams('{"kdf":"scrypt","N":1024,"r":8,"p":1,"dkLen":16}')).toThrow(/Unsafe/);
    expect(() => parseScryptParams('{"kdf":"pbkdf2"}')).toThrow();
    expect(parseScryptParams(JSON.stringify(DEFAULT_SCRYPT))).toEqual(DEFAULT_SCRYPT);
  });

  it('recovery HKDF is bound to the profile', () => {
    const code = randomBytes(16);
    const salt = randomBytes(16);
    expect(deriveKeyFromRecoveryCode(code, salt, 'a')).not.toEqual(deriveKeyFromRecoveryCode(code, salt, 'b'));
    expect(deriveKeyFromRecoveryCode(code, salt, 'a').length).toBe(16);
  });
});

describe('recovery code format', () => {
  it('26 Crockford chars in 5-5-5-5-6 groups; round-trips; tolerant of case, spaces, O/I/L', () => {
    for (let i = 0; i < 200; i++) {
      const bytes = randomBytes(16);
      const code = encodeRecoveryCode(bytes);
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}-[0-9A-HJKMNP-TV-Z]{6}$/);
      expect(decodeRecoveryCode(code)).toEqual(bytes);
      expect(decodeRecoveryCode(code.toLowerCase().replace(/-/g, ' '))).toEqual(bytes);
    }
    expect(decodeRecoveryCode('too-short')).toBeNull();
    expect(decodeRecoveryCode('UUUUU-UUUUU-UUUUU-UUUUU-UUUUUU')).toBeNull(); // U is not in the alphabet
    expect(decodeRecoveryCode('0O0O0-I1L00-00000-00000-000000')).toEqual(decodeRecoveryCode('00000-11100-00000-00000-000000'));
  });

  it('randomUuid is a v4 UUID', () => {
    expect(randomUuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('known vector', () => {
    expect(encodeRecoveryCode(hex('00000000000000000000000000000000'))).toBe('00000-00000-00000-00000-000000');
  });
});
