import { z } from '@/core/validation/zod';

import type { Database, WriteTx } from '../database';
import { NotFoundError, ValidationError } from '../errors';
import { zodIssues } from './payloadCrypto';

/**
 * Profiles root table (not profile-scoped: the picker must list profiles before unlock).
 * Exposes only non-secret fields. Profiles pending deletion are invisible everywhere.
 */

const codePoints = (s: string) => [...s].length;

/** D11: 1–40 characters (Unicode code points, matching SQLite length()), trimmed. */
export const displayNameSchema = z
  .string()
  .refine((s) => s === s.trim(), { message: 'not_trimmed' })
  .refine((s) => codePoints(s) >= 1 && codePoints(s) <= 40, { message: 'length_1_40' });

/** Case-insensitive uniqueness key for all scripts (SQLite NOCASE is ASCII-only). */
export function displayNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().normalize('NFKC');
}

export type ProfileSummary = {
  id: string;
  displayName: string;
  biometricEnabled: boolean;
  recoveryEnabled: boolean;
  createdAt: number;
  lastUnlockAt: number | null;
};

export type ProfileAuthMaterial = {
  id: string;
  pinKdfSalt: Uint8Array;
  pinKdfParams: string;
  recoverySalt: Uint8Array | null;
  keyVersion: number;
};

type ProfileRow = {
  id: string;
  display_name: string;
  biometric_enabled: number;
  recovery_enabled: number;
  created_at: number;
  last_unlock_at: number | null;
  pin_kdf_salt: Uint8Array;
  pin_kdf_params: string;
  recovery_salt: Uint8Array | null;
  key_version: number;
};

const bytes16 = z.custom<Uint8Array>((v) => v instanceof Uint8Array && v.length === 16, { message: 'salt_16' });

const createSchema = z.strictObject({
  displayName: displayNameSchema,
  pinKdfSalt: bytes16,
  pinKdfParams: z.string().refine(
    (s) => {
      try {
        return typeof JSON.parse(s) === 'object';
      } catch {
        return false;
      }
    },
    { message: 'json' },
  ),
  recoverySalt: bytes16.nullable(),
});
export type CreateProfileInput = z.infer<typeof createSchema>;

export class ProfilesRepository {
  constructor(
    private readonly db: Database,
    private readonly deps: { now: () => number; newId: () => string },
    private readonly tx?: WriteTx,
  ) {}

  with(tx: WriteTx): ProfilesRepository {
    return new ProfilesRepository(this.db, this.deps, tx);
  }

  private write<T>(fn: (tx: WriteTx) => Promise<T>) {
    return this.tx ? fn(this.tx) : this.db.write(fn);
  }

  async listVisible(): Promise<ProfileSummary[]> {
    const sql = 'SELECT * FROM profiles WHERE deletion_pending_at IS NULL ORDER BY created_at, id';
    const rows = this.tx ? await this.tx.all<ProfileRow>(sql) : await this.db.read((q) => q.all<ProfileRow>(sql));
    return rows.map(toSummary);
  }

  async getVisible(id: string): Promise<ProfileSummary | null> {
    const row = await this.db.read((q) =>
      q.get<ProfileRow>('SELECT * FROM profiles WHERE id = ? AND deletion_pending_at IS NULL', [id]),
    );
    return row ? toSummary(row) : null;
  }

  /** Non-secret key-derivation material (salts, params). Never keys. */
  async getAuthMaterial(id: string): Promise<ProfileAuthMaterial | null> {
    const row = await this.db.read((q) =>
      q.get<ProfileRow>('SELECT * FROM profiles WHERE id = ? AND deletion_pending_at IS NULL', [id]),
    );
    if (!row) return null;
    return {
      id: row.id,
      pinKdfSalt: row.pin_kdf_salt,
      pinKdfParams: row.pin_kdf_params,
      recoverySalt: row.recovery_salt,
      keyVersion: row.key_version,
    };
  }

  async listPendingDeletion(): Promise<string[]> {
    const rows = await this.db.read((q) =>
      q.all<{ id: string }>('SELECT id FROM profiles WHERE deletion_pending_at IS NOT NULL ORDER BY deletion_pending_at'),
    );
    return rows.map((r) => r.id);
  }

  /** `options.id` lets the auth module create the profile with an id it already used for Keystore aliases. */
  async create(input: CreateProfileInput, options: { id?: string } = {}): Promise<ProfileSummary> {
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) throw new ValidationError('profiles', zodIssues(parsed.error));
    const v = parsed.data;
    const id = options.id ?? this.deps.newId();
    const now = this.deps.now();
    await this.write(async (tx) => {
      await tx.run(
        `INSERT INTO profiles (id, display_name, display_name_key, pin_kdf_salt, pin_kdf_params, recovery_salt,
           recovery_enabled, biometric_enabled, key_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
        [id, v.displayName, displayNameKey(v.displayName), v.pinKdfSalt, v.pinKdfParams, v.recoverySalt, v.recoverySalt ? 1 : 0, now, now],
      );
      tx.touch('profiles', 'insert', id);
    });
    return { id, displayName: v.displayName, biometricEnabled: false, recoveryEnabled: !!v.recoverySalt, createdAt: now, lastUnlockAt: null };
  }

  async rename(id: string, displayName: string): Promise<void> {
    const parsed = displayNameSchema.safeParse(displayName);
    if (!parsed.success) throw new ValidationError('profiles', zodIssues(parsed.error));
    await this.write(async (tx) => {
      const r = await tx.run(
        `UPDATE profiles SET display_name = ?, display_name_key = ?, updated_at = max(?, created_at)
         WHERE id = ? AND deletion_pending_at IS NULL`,
        [displayName, displayNameKey(displayName), this.deps.now(), id],
      );
      if (r.changes !== 1) throw new NotFoundError('profiles');
      tx.touch('profiles', 'update', id);
    });
  }

  async recordUnlock(id: string): Promise<void> {
    await this.write(async (tx) => {
      const r = await tx.run(
        'UPDATE profiles SET last_unlock_at = max(?, created_at) WHERE id = ? AND deletion_pending_at IS NULL',
        [this.deps.now(), id],
      );
      if (r.changes !== 1) throw new NotFoundError('profiles');
      tx.touch('profiles', 'update', id);
    });
  }
}

function toSummary(r: ProfileRow): ProfileSummary {
  return {
    id: r.id,
    displayName: r.display_name,
    biometricEnabled: r.biometric_enabled === 1,
    recoveryEnabled: r.recovery_enabled === 1,
    createdAt: r.created_at,
    lastUnlockAt: r.last_unlock_at,
  };
}
