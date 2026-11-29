/// <reference types="node" />
/**
 * TEST ONLY — in-memory stand-in for the Android Keystore module. Keys are random AES-128
 * keys held in a Map; "biometric" calls succeed or fail according to `biometricOutcome`.
 * Excluded from app bundles (Metro blockList + ESLint).
 */
import { aes128GcmDecrypt, aes128GcmEncrypt } from '@/core/crypto/aesGcm';
import { randomBytes } from '@/core/crypto/random';

import { KeystoreError, type BiometricStatus, type Keystore, type KeystoreErrorCode } from '../keystore';

export const FAKE_KEYSTORE_MARKER = 'AURUM_TEST_FAKE_KEYSTORE_DO_NOT_SHIP';

export function createFakeKeystore() {
  const keys = new Map<string, { key: Uint8Array; biometric: boolean; invalidated: boolean }>();
  const state = {
    biometricOutcome: 'success' as 'success' | KeystoreErrorCode,
    biometricStatus: { status: 'available', hasFingerprintHardware: true } as BiometricStatus,
    deviceLocked: false,
    promptCount: 0,
    failDelete: false,
  };
  const get = (alias: string) => {
    const k = keys.get(alias);
    if (!k) throw new KeystoreError('KEY_NOT_FOUND');
    if (k.invalidated) throw new KeystoreError('KEY_INVALIDATED');
    return k;
  };
  const seal = (key: Uint8Array, data: Uint8Array) => {
    const { nonce, sealed } = aes128GcmEncrypt(key, data, new Uint8Array(0));
    const out = new Uint8Array(12 + sealed.length);
    out.set(nonce);
    out.set(sealed, 12);
    return out;
  };
  const open = (key: Uint8Array, data: Uint8Array) => {
    try {
      return aes128GcmDecrypt(key, data.subarray(0, 12), data.subarray(12), new Uint8Array(0));
    } catch {
      throw new KeystoreError('AUTH_FAILED');
    }
  };
  const bio = () => {
    state.promptCount++;
    if (state.biometricOutcome !== 'success') throw new KeystoreError(state.biometricOutcome);
  };
  const ks: Keystore = {
    async generateKey(alias, { biometric }) {
      keys.set(alias, { key: randomBytes(16), biometric, invalidated: false });
      return 'tee';
    },
    async encrypt(alias, data) {
      const k = get(alias);
      if (k.biometric) throw new KeystoreError('KEYSTORE_ERROR', 'needs biometric');
      if (state.deviceLocked) throw new KeystoreError('DEVICE_LOCKED');
      return seal(k.key, data);
    },
    async decrypt(alias, data) {
      const k = get(alias);
      if (k.biometric) throw new KeystoreError('KEYSTORE_ERROR', 'needs biometric');
      if (state.deviceLocked) throw new KeystoreError('DEVICE_LOCKED');
      return open(k.key, data);
    },
    async encryptWithBiometric(alias, data) {
      const k = get(alias);
      bio();
      return seal(k.key, data);
    },
    async decryptWithBiometric(alias, data) {
      const k = get(alias);
      bio();
      return open(k.key, data);
    },
    async deleteKey(alias) {
      if (!state.failDelete) keys.delete(alias);
      return !keys.has(alias);
    },
    async containsKey(alias) {
      return keys.has(alias);
    },
    async securityLevel(alias) {
      return keys.has(alias) ? 'tee' : 'missing';
    },
    async biometricStatus() {
      return state.biometricStatus;
    },
  };
  return {
    keystore: ks,
    state,
    aliases: () => [...keys.keys()].sort(),
    /** Simulates Android invalidating biometric keys after a new enrollment. */
    invalidateBiometricKeys: () => keys.forEach((k) => k.biometric && (k.invalidated = true)),
  };
}
