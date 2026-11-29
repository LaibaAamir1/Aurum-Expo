import { gcm } from '@noble/ciphers/aes.js';

import { randomBytes } from './random';

/** Mandatory: AES-128-GCM only (16-byte keys). 96-bit nonce, 128-bit tag. */
export const AES128_KEY_BYTES = 16;
export const GCM_NONCE_BYTES = 12;
export const GCM_TAG_BYTES = 16;

function assertAes128Key(key: Uint8Array): void {
  if (!(key instanceof Uint8Array) || key.length !== AES128_KEY_BYTES) {
    throw new Error('AES-128-GCM requires a 16-byte key');
  }
}

/** Encrypt with a fresh random nonce. Returns nonce and ciphertext‖tag. */
export function aes128GcmEncrypt(
  key: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
  nonce: Uint8Array = randomBytes(GCM_NONCE_BYTES),
): { nonce: Uint8Array; sealed: Uint8Array } {
  assertAes128Key(key);
  if (nonce.length !== GCM_NONCE_BYTES) throw new Error('GCM nonce must be 12 bytes');
  return { nonce, sealed: gcm(key, nonce, aad).encrypt(plaintext) };
}

/** Throws if authentication fails (wrong key, tampered data, wrong AAD). */
export function aes128GcmDecrypt(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array, aad: Uint8Array): Uint8Array {
  assertAes128Key(key);
  if (nonce.length !== GCM_NONCE_BYTES) throw new Error('GCM nonce must be 12 bytes');
  if (sealed.length < GCM_TAG_BYTES) throw new Error('Ciphertext too short');
  return gcm(key, nonce, aad).decrypt(sealed);
}

/** Wrap = nonce ‖ ciphertext ‖ tag (used for key wraps). */
export function sealWithNonce(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  const { nonce, sealed } = aes128GcmEncrypt(key, plaintext, aad);
  const out = new Uint8Array(nonce.length + sealed.length);
  out.set(nonce, 0);
  out.set(sealed, nonce.length);
  return out;
}

export function openWithNonce(key: Uint8Array, blob: Uint8Array, aad: Uint8Array): Uint8Array {
  if (blob.length < GCM_NONCE_BYTES + GCM_TAG_BYTES) throw new Error('Sealed blob too short');
  return aes128GcmDecrypt(key, blob.subarray(0, GCM_NONCE_BYTES), blob.subarray(GCM_NONCE_BYTES), aad);
}
