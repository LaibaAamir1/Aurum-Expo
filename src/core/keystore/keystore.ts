/**
 * Per-profile Android Keystore keys (K1 = A). Implemented natively by
 * modules/aurum-keystore; tests use testing/fakeKeystore.ts.
 */
export type SecurityLevel = 'strongbox' | 'tee' | 'software' | 'unknown' | 'missing';

export type BiometricStatus = {
  status: 'available' | 'none_enrolled' | 'no_hardware' | 'unavailable' | 'security_update_required';
  hasFingerprintHardware: boolean;
};

export type BiometricPromptText = { title: string; subtitle: string; negative: string };

/** Error codes thrown by the native module (error.code). */
export type KeystoreErrorCode =
  | 'CANCELED'
  | 'LOCKOUT'
  | 'NONE_ENROLLED'
  | 'BIOMETRIC_ERROR'
  | 'KEY_INVALIDATED'
  | 'KEY_NOT_FOUND'
  | 'DEVICE_LOCKED'
  | 'AUTH_FAILED'
  | 'NO_ACTIVITY'
  | 'BAD_INPUT'
  | 'KEYSTORE_ERROR'
  | 'UNAVAILABLE';

export class KeystoreError extends Error {
  constructor(
    readonly code: KeystoreErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'KeystoreError';
  }
}

export interface Keystore {
  /** Creates (or replaces) an AES-128-GCM key. biometric=true → every use needs a strong biometric. */
  generateKey(alias: string, options: { biometric: boolean }): Promise<SecurityLevel>;
  /** Output: IV(12) ‖ ciphertext ‖ tag(16). */
  encrypt(alias: string, data: Uint8Array): Promise<Uint8Array>;
  decrypt(alias: string, sealed: Uint8Array): Promise<Uint8Array>;
  encryptWithBiometric(alias: string, data: Uint8Array, prompt: BiometricPromptText): Promise<Uint8Array>;
  decryptWithBiometric(alias: string, sealed: Uint8Array, prompt: BiometricPromptText): Promise<Uint8Array>;
  /** Returns true if the key no longer exists afterwards. */
  deleteKey(alias: string): Promise<boolean>;
  containsKey(alias: string): Promise<boolean>;
  securityLevel(alias: string): Promise<SecurityLevel>;
  biometricStatus(): Promise<BiometricStatus>;
}

export const deviceKeyAlias = (profileId: string) => `aurum.p.${profileId}.dev`;
export const biometricKeyAlias = (profileId: string) => `aurum.p.${profileId}.bio`;
