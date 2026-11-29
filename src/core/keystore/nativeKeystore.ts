import { requireOptionalNativeModule } from 'expo-modules-core';

import { base64ToBytes, bytesToBase64 } from '@/core/encoding/base64';

import { KeystoreError, type BiometricStatus, type Keystore, type KeystoreErrorCode, type SecurityLevel } from './keystore';

type NativeModule = {
  generateKey(alias: string, biometric: boolean): Promise<string>;
  encrypt(alias: string, dataB64: string): Promise<string>;
  decrypt(alias: string, dataB64: string): Promise<string>;
  encryptWithBiometric(alias: string, dataB64: string, title: string, subtitle: string, negative: string): Promise<string>;
  decryptWithBiometric(alias: string, dataB64: string, title: string, subtitle: string, negative: string): Promise<string>;
  deleteKey(alias: string): Promise<boolean>;
  containsKey(alias: string): Promise<boolean>;
  securityLevel(alias: string): Promise<string>;
  biometricStatus(): Promise<BiometricStatus>;
};

const KNOWN: KeystoreErrorCode[] = [
  'CANCELED',
  'LOCKOUT',
  'NONE_ENROLLED',
  'BIOMETRIC_ERROR',
  'KEY_INVALIDATED',
  'KEY_NOT_FOUND',
  'DEVICE_LOCKED',
  'AUTH_FAILED',
  'NO_ACTIVITY',
  'BAD_INPUT',
  'KEYSTORE_ERROR',
];

function native(): NativeModule {
  const m = requireOptionalNativeModule<NativeModule>('AurumKeystore');
  if (!m) throw new KeystoreError('UNAVAILABLE', 'Aurum Keystore module is not available in this build');
  return m;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code && (KNOWN as string[]).includes(code)) throw new KeystoreError(code as KeystoreErrorCode);
    throw new KeystoreError('KEYSTORE_ERROR');
  }
}

export const nativeKeystore: Keystore = {
  generateKey: (alias, { biometric }) => call(async () => (await native().generateKey(alias, biometric)) as SecurityLevel),
  encrypt: (alias, data) => call(async () => base64ToBytes(await native().encrypt(alias, bytesToBase64(data)))),
  decrypt: (alias, sealed) => call(async () => base64ToBytes(await native().decrypt(alias, bytesToBase64(sealed)))),
  encryptWithBiometric: (alias, data, p) =>
    call(async () => base64ToBytes(await native().encryptWithBiometric(alias, bytesToBase64(data), p.title, p.subtitle, p.negative))),
  decryptWithBiometric: (alias, sealed, p) =>
    call(async () => base64ToBytes(await native().decryptWithBiometric(alias, bytesToBase64(sealed), p.title, p.subtitle, p.negative))),
  deleteKey: (alias) => call(() => native().deleteKey(alias)),
  containsKey: (alias) => call(() => native().containsKey(alias)),
  securityLevel: (alias) => call(async () => (await native().securityLevel(alias)) as SecurityLevel),
  biometricStatus: () => call(() => native().biometricStatus()),
};
