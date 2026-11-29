import { openWithNonce, sealWithNonce } from '@/core/crypto/aesGcm';
import { DEFAULT_SCRYPT, deriveKeyFromPin, deriveKeyFromRecoveryCode, parseScryptParams, type ScryptParams } from '@/core/crypto/kdf';
import { randomBytes, randomUuid, wipe } from '@/core/crypto/random';
import { decodeRecoveryCode, encodeRecoveryCode } from '@/core/crypto/recoveryCode';
import type { Database, WriteTx } from '@/core/db/database';
import { ProfileDeletionService, type KeyEraser } from '@/core/db/deletion/profileDeletion';
import { DbError, NotFoundError } from '@/core/db/errors';
import { KeyWrapRepository, type KeyWrapKind } from '@/core/db/repositories/keyWrapRepository';
import { ProfilesRepository, type ProfileSummary } from '@/core/db/repositories/profilesRepository';
import { utf8Encode } from '@/core/encoding/utf8';
import {
  biometricKeyAlias,
  deviceKeyAlias,
  KeystoreError,
  type BiometricPromptText,
  type BiometricStatus,
  type Keystore,
  type SecurityLevel,
} from '@/core/keystore/keystore';

import { checkPin, FREE_ATTEMPTS, lockoutMs } from './pinPolicy';

/**
 * Profile authentication and key management (Phase 4, K1 = A, K2).
 *
 * Each profile: random 128-bit data key (DEK), never stored unwrapped.
 *   pin       = Keystore(dev,  AES128GCM(scrypt(PIN),  DEK, "pin|<id>|v<kv>"))
 *   recovery  = Keystore(dev,  AES128GCM(HKDF(code),   DEK, "recovery|<id>|v<kv>"))
 *   biometric = Keystore(bio,  DEK)   — strong-biometric-gated Keystore key
 * The PIN is the primary identity check; biometrics are an optional convenience unlock
 * and never prove which person is holding the phone.
 */

export type UnlockedKey = { profileId: string; keyVersion: number; dataKey: Uint8Array };

export type PinFailure =
  | { ok: false; reason: 'wrong_pin'; attemptsBeforeLockout: number; lockedUntil: number | null }
  | { ok: false; reason: 'locked'; lockedUntil: number }
  | { ok: false; reason: 'not_found' };

export type UnlockResult = { ok: true; key: UnlockedKey } | PinFailure;

export class AuthError extends DbError {
  constructor(
    readonly reason: 'invalid_pin' | 'wrong_pin' | 'locked' | 'biometric_invalidated' | 'biometric_unavailable' | 'no_recovery' | 'invalid_code',
    message?: string,
  ) {
    super(message ?? reason, 'AUTH');
  }
}

type AuthRow = {
  id: string;
  pin_kdf_salt: Uint8Array;
  pin_kdf_params: string;
  recovery_salt: Uint8Array | null;
  key_version: number;
  biometric_enabled: number;
  failed_pin_attempts: number;
  pin_locked_until: number | null;
  failed_recovery_attempts: number;
  recovery_locked_until: number | null;
};

const aad = (kind: KeyWrapKind, profileId: string, keyVersion: number) => utf8Encode(`${kind}|${profileId}|v${keyVersion}`);

export class AuthService {
  private readonly profiles: ProfilesRepository;
  private readonly wraps: KeyWrapRepository;
  private readonly kdf: ScryptParams;

  constructor(
    private readonly deps: { db: Database; keystore: Keystore; now?: () => number; kdf?: ScryptParams },
  ) {
    this.kdf = deps.kdf ?? DEFAULT_SCRYPT;
    this.profiles = new ProfilesRepository(deps.db, { now: this.now, newId: randomUuid });
    this.wraps = new KeyWrapRepository(deps.db, this.now);
  }

  private now = () => (this.deps.now ?? Date.now)();

  listProfiles(): Promise<ProfileSummary[]> {
    return this.profiles.listVisible();
  }

  renameProfile(profileId: string, displayName: string): Promise<void> {
    return this.profiles.rename(profileId, displayName);
  }

  biometricStatus(): Promise<BiometricStatus> {
    return this.deps.keystore.biometricStatus();
  }

  // ------------------------------------------------------------------ creation

  async createProfile(input: { displayName: string; pin: string; withRecoveryCode: boolean }): Promise<{
    profile: ProfileSummary;
    key: UnlockedKey;
    recoveryCode: string | null;
    securityLevel: SecurityLevel;
  }> {
    const pinCheck = checkPin(input.pin);
    if (!pinCheck.ok) throw new AuthError('invalid_pin', pinCheck.reason);
    const { keystore, db } = this.deps;
    const id = randomUuid();
    const dek = randomBytes(16);
    const pinSalt = randomBytes(16);
    const kek = await deriveKeyFromPin(input.pin, pinSalt, this.kdf);
    const devAlias = deviceKeyAlias(id);
    let recoveryCode: string | null = null;
    let recoverySalt: Uint8Array | null = null;
    let recoveryWrap: Uint8Array | null = null;
    try {
      const securityLevel = await keystore.generateKey(devAlias, { biometric: false });
      const pinWrap = await keystore.encrypt(devAlias, sealWithNonce(kek, dek, aad('pin', id, 1)));
      if (input.withRecoveryCode) {
        const code = randomBytes(16);
        recoverySalt = randomBytes(16);
        const krec = deriveKeyFromRecoveryCode(code, recoverySalt, id);
        recoveryWrap = await keystore.encrypt(devAlias, sealWithNonce(krec, dek, aad('recovery', id, 1)));
        recoveryCode = encodeRecoveryCode(code);
        wipe(code);
        wipe(krec);
      }
      const profile = await db.write(async (tx) => {
        const p = await this.profiles.with(tx).create(
          { displayName: input.displayName, pinKdfSalt: pinSalt, pinKdfParams: JSON.stringify(this.kdf), recoverySalt },
          { id },
        );
        await this.wraps.upsert(tx, { profileId: id, kind: 'pin', keyVersion: 1, keystoreAlias: devAlias, wrapped: pinWrap });
        if (recoveryWrap) {
          await this.wraps.upsert(tx, { profileId: id, kind: 'recovery', keyVersion: 1, keystoreAlias: devAlias, wrapped: recoveryWrap });
        }
        return p;
      });
      return { profile, key: { profileId: id, keyVersion: 1, dataKey: dek }, recoveryCode, securityLevel };
    } catch (e) {
      wipe(dek);
      await keystore.deleteKey(devAlias).catch(() => undefined);
      throw e;
    } finally {
      wipe(kek);
    }
  }

  // ------------------------------------------------------------------ PIN unlock

  private async authRow(profileId: string, tx?: WriteTx): Promise<AuthRow | null> {
    const sql = 'SELECT * FROM profiles WHERE id = ? AND deletion_pending_at IS NULL';
    return tx ? tx.get<AuthRow>(sql, [profileId]) : this.deps.db.read((q) => q.get<AuthRow>(sql, [profileId]));
  }

  /** Unwraps the DEK with the PIN. Wrong PINs count toward the per-profile lockout. */
  async unlockWithPin(profileId: string, pin: string): Promise<UnlockResult> {
    const row = await this.authRow(profileId);
    if (!row) return { ok: false, reason: 'not_found' };
    const now = this.now();
    if (row.pin_locked_until && row.pin_locked_until > now) return { ok: false, reason: 'locked', lockedUntil: row.pin_locked_until };

    const wrap = await this.wraps.get(profileId, 'pin');
    if (!wrap) return { ok: false, reason: 'not_found' };
    const inner = await this.deps.keystore.decrypt(wrap.keystoreAlias, wrap.wrapped); // DEVICE_LOCKED etc. propagate
    const kek = await deriveKeyFromPin(pin, row.pin_kdf_salt, parseScryptParams(row.pin_kdf_params));
    try {
      const dek = openWithNonce(kek, inner, aad('pin', profileId, row.key_version));
      await this.recordPinResult(profileId, true);
      return { ok: true, key: { profileId, keyVersion: row.key_version, dataKey: dek } };
    } catch {
      return this.recordPinResult(profileId, false);
    } finally {
      wipe(kek);
      wipe(inner);
    }
  }

  private async recordPinResult(profileId: string, success: true): Promise<void>;
  private async recordPinResult(profileId: string, success: false): Promise<PinFailure>;
  private async recordPinResult(profileId: string, success: boolean): Promise<void | PinFailure> {
    const now = this.now();
    return this.deps.db.write(async (tx) => {
      if (success) {
        await tx.run(
          'UPDATE profiles SET failed_pin_attempts = 0, pin_locked_until = NULL, last_unlock_at = max(?, created_at) WHERE id = ?',
          [now, profileId],
        );
        tx.touch('profiles', 'update', profileId);
        return;
      }
      const row = await tx.get<{ failed_pin_attempts: number }>('SELECT failed_pin_attempts FROM profiles WHERE id = ?', [profileId]);
      const failures = (row?.failed_pin_attempts ?? 0) + 1;
      const wait = lockoutMs(failures);
      const lockedUntil = wait > 0 ? now + wait : null;
      await tx.run('UPDATE profiles SET failed_pin_attempts = ?, pin_locked_until = ? WHERE id = ?', [failures, lockedUntil, profileId]);
      tx.touch('profiles', 'update', profileId);
      return { ok: false, reason: 'wrong_pin', attemptsBeforeLockout: Math.max(0, FREE_ATTEMPTS - failures), lockedUntil };
    });
  }

  /** PIN re-check for sensitive actions. Returns the unlocked key (caller must wipe it). */
  private async requirePin(profileId: string, pin: string): Promise<UnlockedKey> {
    const r = await this.unlockWithPin(profileId, pin);
    if (r.ok) return r.key;
    if (r.reason === 'not_found') throw new NotFoundError('profiles');
    if (r.reason === 'locked') throw new AuthError('locked', String(r.lockedUntil));
    throw new AuthError('wrong_pin');
  }

  async changePin(profileId: string, oldPin: string, newPin: string): Promise<void> {
    const check = checkPin(newPin);
    if (!check.ok) throw new AuthError('invalid_pin', check.reason);
    const key = await this.requirePin(profileId, oldPin);
    try {
      await this.writePinWrap(key, newPin);
    } finally {
      wipe(key.dataKey);
    }
  }

  private async writePinWrap(key: UnlockedKey, newPin: string, extra?: (tx: WriteTx) => Promise<void>): Promise<void> {
    const salt = randomBytes(16);
    const kek = await deriveKeyFromPin(newPin, salt, this.kdf);
    const alias = deviceKeyAlias(key.profileId);
    try {
      const wrapped = await this.deps.keystore.encrypt(alias, sealWithNonce(kek, key.dataKey, aad('pin', key.profileId, key.keyVersion)));
      await this.deps.db.write(async (tx) => {
        await tx.run(
          `UPDATE profiles SET pin_kdf_salt = ?, pin_kdf_params = ?, failed_pin_attempts = 0, pin_locked_until = NULL,
             updated_at = max(?, created_at) WHERE id = ?`,
          [salt, JSON.stringify(this.kdf), this.now(), key.profileId],
        );
        await this.wraps.upsert(tx, { profileId: key.profileId, kind: 'pin', keyVersion: key.keyVersion, keystoreAlias: alias, wrapped });
        if (extra) await extra(tx);
        tx.touch('profiles', 'update', key.profileId);
      });
    } finally {
      wipe(kek);
    }
  }

  // ------------------------------------------------------------------ biometric (optional convenience)

  /**
   * Requires the PIN. Creates a strong-biometric-gated Keystore key and stores the DEK sealed by it.
   * Any person whose biometric is enrolled on this phone can pass the system prompt.
   */
  async enableBiometric(profileId: string, pin: string, prompt: BiometricPromptText): Promise<void> {
    const status = await this.deps.keystore.biometricStatus();
    if (status.status !== 'available' || !status.hasFingerprintHardware) throw new AuthError('biometric_unavailable');
    const key = await this.requirePin(profileId, pin);
    const alias = biometricKeyAlias(profileId);
    try {
      await this.deps.keystore.generateKey(alias, { biometric: true });
      const wrapped = await this.deps.keystore.encryptWithBiometric(alias, key.dataKey, prompt);
      await this.deps.db.write(async (tx) => {
        await this.wraps.upsert(tx, { profileId, kind: 'biometric', keyVersion: key.keyVersion, keystoreAlias: alias, wrapped });
        await tx.run('UPDATE profiles SET biometric_enabled = 1, updated_at = max(?, created_at) WHERE id = ?', [this.now(), profileId]);
        tx.touch('profiles', 'update', profileId);
      });
    } catch (e) {
      await this.deps.keystore.deleteKey(alias).catch(() => undefined);
      throw e;
    } finally {
      wipe(key.dataKey);
    }
  }

  async disableBiometric(profileId: string): Promise<void> {
    await this.deps.keystore.deleteKey(biometricKeyAlias(profileId));
    await this.deps.db.write(async (tx) => {
      await this.wraps.remove(tx, profileId, 'biometric');
      await tx.run('UPDATE profiles SET biometric_enabled = 0 WHERE id = ?', [profileId]);
      tx.touch('profiles', 'update', profileId);
    });
  }

  /** Convenience unlock. If Android invalidated the key (new biometric enrolled), it is removed and the PIN is required. */
  async unlockWithBiometric(profileId: string, prompt: BiometricPromptText): Promise<UnlockedKey> {
    const row = await this.authRow(profileId);
    if (!row) throw new NotFoundError('profiles');
    if (row.pin_locked_until && row.pin_locked_until > this.now()) throw new AuthError('locked', String(row.pin_locked_until));
    const wrap = await this.wraps.get(profileId, 'biometric');
    if (!wrap || row.biometric_enabled !== 1) throw new AuthError('biometric_unavailable');
    try {
      const dek = await this.deps.keystore.decryptWithBiometric(wrap.keystoreAlias, wrap.wrapped, prompt);
      if (dek.length !== 16) throw new KeystoreError('AUTH_FAILED');
      await this.recordPinResult(profileId, true);
      return { profileId, keyVersion: row.key_version, dataKey: dek };
    } catch (e) {
      if (e instanceof KeystoreError && (e.code === 'KEY_INVALIDATED' || e.code === 'KEY_NOT_FOUND')) {
        await this.disableBiometric(profileId);
        throw new AuthError('biometric_invalidated');
      }
      throw e;
    }
  }

  // ------------------------------------------------------------------ recovery code (optional, one-time)

  /** Requires the PIN. Replaces any previous code. The returned code is shown once and never stored. */
  async createRecoveryCode(profileId: string, pin: string): Promise<string> {
    const key = await this.requirePin(profileId, pin);
    try {
      return await this.writeRecoveryWrap(key);
    } finally {
      wipe(key.dataKey);
    }
  }

  private async writeRecoveryWrap(key: UnlockedKey, tx?: WriteTx): Promise<string> {
    const code = randomBytes(16);
    const salt = randomBytes(16);
    const krec = deriveKeyFromRecoveryCode(code, salt, key.profileId);
    const alias = deviceKeyAlias(key.profileId);
    try {
      const wrapped = await this.deps.keystore.encrypt(alias, sealWithNonce(krec, key.dataKey, aad('recovery', key.profileId, key.keyVersion)));
      const apply = async (t: WriteTx) => {
        await t.run('UPDATE profiles SET recovery_salt = ?, recovery_enabled = 1, updated_at = max(?, created_at) WHERE id = ?', [
          salt,
          this.now(),
          key.profileId,
        ]);
        await this.wraps.upsert(t, { profileId: key.profileId, kind: 'recovery', keyVersion: key.keyVersion, keystoreAlias: alias, wrapped });
        t.touch('profiles', 'update', key.profileId);
      };
      if (tx) await apply(tx);
      else await this.deps.db.write(apply);
      return encodeRecoveryCode(code);
    } finally {
      wipe(code);
      wipe(krec);
    }
  }

  async removeRecoveryCode(profileId: string, pin: string): Promise<void> {
    const key = await this.requirePin(profileId, pin);
    wipe(key.dataKey);
    await this.deps.db.write(async (tx) => {
      await this.wraps.remove(tx, profileId, 'recovery');
      await tx.run('UPDATE profiles SET recovery_enabled = 0, recovery_salt = NULL WHERE id = ?', [profileId]);
      tx.touch('profiles', 'update', profileId);
    });
  }

  /**
   * Forgotten PIN: the one-time code unwraps the DEK, a NEW PIN is set immediately and the
   * used recovery wrap is deleted. Same device only. Failed attempts have their own lockout.
   */
  async recoverWithCode(profileId: string, codeText: string, newPin: string): Promise<UnlockResult> {
    const check = checkPin(newPin);
    if (!check.ok) throw new AuthError('invalid_pin', check.reason);
    const row = await this.authRow(profileId);
    if (!row) return { ok: false, reason: 'not_found' };
    const now = this.now();
    if (row.recovery_locked_until && row.recovery_locked_until > now) {
      return { ok: false, reason: 'locked', lockedUntil: row.recovery_locked_until };
    }
    const wrap = await this.wraps.get(profileId, 'recovery');
    if (!wrap || !row.recovery_salt) throw new AuthError('no_recovery');
    const code = decodeRecoveryCode(codeText);
    let dek: Uint8Array | null = null;
    if (code) {
      const krec = deriveKeyFromRecoveryCode(code, row.recovery_salt, profileId);
      const inner = await this.deps.keystore.decrypt(wrap.keystoreAlias, wrap.wrapped);
      try {
        dek = openWithNonce(krec, inner, aad('recovery', profileId, row.key_version));
      } catch {
        dek = null;
      } finally {
        wipe(krec);
        wipe(code);
        wipe(inner);
      }
    }
    if (!dek) {
      return this.deps.db.write(async (tx) => {
        const failures = row.failed_recovery_attempts + 1;
        const wait = lockoutMs(failures);
        const lockedUntil = wait > 0 ? now + wait : null;
        await tx.run('UPDATE profiles SET failed_recovery_attempts = ?, recovery_locked_until = ? WHERE id = ?', [failures, lockedUntil, profileId]);
        tx.touch('profiles', 'update', profileId);
        return { ok: false, reason: 'wrong_pin', attemptsBeforeLockout: Math.max(0, FREE_ATTEMPTS - failures), lockedUntil } as const;
      });
    }
    const key: UnlockedKey = { profileId, keyVersion: row.key_version, dataKey: dek };
    await this.writePinWrap(key, newPin, async (tx) => {
      await this.wraps.remove(tx, profileId, 'recovery'); // one-time: the used code no longer works
      await tx.run(
        `UPDATE profiles SET recovery_enabled = 0, recovery_salt = NULL, failed_recovery_attempts = 0,
           recovery_locked_until = NULL, last_unlock_at = max(?, created_at) WHERE id = ?`,
        [now, profileId],
      );
    });
    return { ok: true, key };
  }

  // ------------------------------------------------------------------ deletion (cryptographic erasure)

  keyEraser(): KeyEraser {
    const ks = this.deps.keystore;
    return {
      async destroyProfileKeys(profileId) {
        await ks.deleteKey(deviceKeyAlias(profileId));
        await ks.deleteKey(biometricKeyAlias(profileId));
      },
      async verifyDestroyed(profileId) {
        return !(await ks.containsKey(deviceKeyAlias(profileId))) && !(await ks.containsKey(biometricKeyAlias(profileId)));
      },
    };
  }

  /** Requires the PIN, then destroys + verifies the Keystore keys before deleting data. */
  async deleteProfile(profileId: string, pin: string): Promise<void> {
    const key = await this.requirePin(profileId, pin);
    wipe(key.dataKey);
    await new ProfileDeletionService(this.deps.db, this.keyEraser(), this.now).deleteProfile(profileId);
  }
}
