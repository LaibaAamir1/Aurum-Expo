import { hkdf } from '@noble/hashes/hkdf.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';

import { utf8Encode } from '@/core/encoding/utf8';

import { AES128_KEY_BYTES } from './aesGcm';

export type ScryptParams = { kdf: 'scrypt'; N: number; r: number; p: number; dkLen: 16 };

/** Default PIN KDF cost. Tuned on device in the self-test; stored per profile so it can change later. */
export const DEFAULT_SCRYPT: ScryptParams = { kdf: 'scrypt', N: 2 ** 15, r: 8, p: 1, dkLen: 16 };

export function parseScryptParams(json: string): ScryptParams {
  const v = JSON.parse(json) as Partial<ScryptParams>;
  if (v.kdf !== 'scrypt' || !v.N || !v.r || !v.p || v.dkLen !== 16) throw new Error('Unsupported KDF parameters');
  if (v.N < 2 ** 14 || v.N > 2 ** 20 || (v.N & (v.N - 1)) !== 0) throw new Error('Unsafe scrypt N');
  return { kdf: 'scrypt', N: v.N, r: v.r, p: v.p, dkLen: 16 };
}

/** PIN/passcode → 128-bit key-encryption key. Normalized (NFKC) so the same PIN always matches. */
export async function deriveKeyFromPin(pin: string, salt: Uint8Array, params: ScryptParams): Promise<Uint8Array> {
  if (salt.length !== 16) throw new Error('Salt must be 16 bytes');
  return scryptAsync(utf8Encode(pin.normalize('NFKC')), salt, {
    N: params.N,
    r: params.r,
    p: params.p,
    dkLen: AES128_KEY_BYTES,
    asyncTick: 10,
  });
}

/** 128-bit recovery code → 128-bit key (HKDF-SHA256; the code already has full entropy). */
export function deriveKeyFromRecoveryCode(code: Uint8Array, salt: Uint8Array, profileId: string): Uint8Array {
  if (code.length !== 16 || salt.length !== 16) throw new Error('Invalid recovery input');
  return hkdf(sha256, code, salt, utf8Encode(`aurum-recovery|${profileId}`), AES128_KEY_BYTES);
}
