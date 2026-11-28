import type { Database, WriteTx } from '../database';
import { ValidationError } from '../errors';

/**
 * Wrapped (encrypted) copies of a profile's 128-bit data key — K1 = A (Phase 4).
 * Each `wrapped` blob is sealed by a per-profile Android Keystore key; without that
 * Keystore key the blob is useless. This table never contains a plaintext key.
 * Used by the authentication module (Phase 4/5) before any ProfileScope exists.
 */
export type KeyWrapKind = 'pin' | 'biometric' | 'recovery';

export type KeyWrap = {
  profileId: string;
  kind: KeyWrapKind;
  keyVersion: number;
  keystoreAlias: string;
  wrapped: Uint8Array;
  createdAt: number;
};

type Row = {
  profile_id: string;
  kind: KeyWrapKind;
  key_version: number;
  keystore_alias: string;
  wrapped: Uint8Array;
  created_at: number;
};

export class KeyWrapRepository {
  constructor(
    private readonly db: Database,
    private readonly now: () => number,
  ) {}

  async get(profileId: string, kind: KeyWrapKind): Promise<KeyWrap | null> {
    const r = await this.db.read((q) =>
      q.get<Row>('SELECT * FROM profile_key_wrap WHERE profile_id = ? AND kind = ?', [profileId, kind]),
    );
    return r
      ? { profileId: r.profile_id, kind: r.kind, keyVersion: r.key_version, keystoreAlias: r.keystore_alias, wrapped: r.wrapped, createdAt: r.created_at }
      : null;
  }

  async listAliases(profileId: string): Promise<string[]> {
    const rows = await this.db.read((q) =>
      q.all<{ keystore_alias: string }>('SELECT DISTINCT keystore_alias FROM profile_key_wrap WHERE profile_id = ?', [profileId]),
    );
    return rows.map((r) => r.keystore_alias);
  }

  async upsert(tx: WriteTx, wrap: Omit<KeyWrap, 'createdAt'>): Promise<void> {
    if (wrap.wrapped.length < 28) throw new ValidationError('profile_key_wrap', [{ path: 'wrapped', code: 'too_short' }]);
    await tx.run(
      `INSERT INTO profile_key_wrap (profile_id, kind, key_version, keystore_alias, wrapped, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (profile_id, kind) DO UPDATE SET key_version = excluded.key_version,
         keystore_alias = excluded.keystore_alias, wrapped = excluded.wrapped, created_at = excluded.created_at`,
      [wrap.profileId, wrap.kind, wrap.keyVersion, wrap.keystoreAlias, wrap.wrapped, this.now()],
    );
    tx.touch('profile_key_wrap', 'update', wrap.profileId);
  }

  async remove(tx: WriteTx, profileId: string, kind: KeyWrapKind): Promise<void> {
    await tx.run('DELETE FROM profile_key_wrap WHERE profile_id = ? AND kind = ?', [profileId, kind]);
    tx.touch('profile_key_wrap', 'delete', profileId);
  }
}
