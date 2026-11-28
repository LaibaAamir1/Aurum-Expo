import type { Database } from '../database';
import { DbError, NotFoundError } from '../errors';
import { PROFILE_OWNED_TABLES } from '../tables';

/**
 * Destroys every copy of a profile's key material that can open its data (D12).
 * Phase 4 implementation: delete the profile's Android Keystore keys
 * (aurum.p.<id>.dev / aurum.p.<id>.bio) and verify they no longer exist.
 */
export interface KeyEraser {
  destroyProfileKeys(profileId: string): Promise<void>;
  /** true only if no key that could unwrap this profile's data key remains. */
  verifyDestroyed(profileId: string): Promise<boolean>;
}

export class KeyErasureUnverifiedError extends DbError {
  constructor() {
    super('Profile keys could not be verified as destroyed; deletion will be retried', 'KEY_ERASURE_UNVERIFIED');
  }
}

/**
 * Permanent profile deletion by cryptographic erasure (plan rev. 3 §3):
 *  1. mark deletion_pending_at (profile hidden, cannot be unlocked; caller revokes the scope)
 *  2. destroy the profile's keys and VERIFY they are gone
 *  3. delete the profile row (cascades to all of its data, wraps and nonces) + one change event
 *  4. wal_checkpoint(TRUNCATE)
 * Interrupted deletions resume at startup (resumePending). After step 2, any remaining copy
 * of the data (DB file, WAL, backups, quarantine) can no longer be decrypted.
 * This does NOT claim physical erasure from flash storage.
 */
export class ProfileDeletionService {
  constructor(
    private readonly db: Database,
    private readonly eraser: KeyEraser,
    private readonly now: () => number = Date.now,
  ) {}

  async deleteProfile(profileId: string): Promise<void> {
    await this.db.write(async (tx) => {
      const r = await tx.run(
        'UPDATE profiles SET deletion_pending_at = max(?, created_at) WHERE id = ? AND deletion_pending_at IS NULL',
        [this.now(), profileId],
      );
      if (r.changes !== 1) {
        const pending = await tx.get<{ n: number }>(
          'SELECT count(*) AS n FROM profiles WHERE id = ? AND deletion_pending_at IS NOT NULL',
          [profileId],
        );
        if ((pending?.n ?? 0) === 0) throw new NotFoundError('profiles');
      }
      tx.touch('profiles', 'update', profileId);
    });
    await this.finish(profileId);
  }

  /** Startup: finish deletions interrupted after step 1. */
  async resumePending(): Promise<string[]> {
    const ids = await this.db.read((q) =>
      q.all<{ id: string }>('SELECT id FROM profiles WHERE deletion_pending_at IS NOT NULL'),
    );
    for (const { id } of ids) await this.finish(id);
    return ids.map((r) => r.id);
  }

  private async finish(profileId: string): Promise<void> {
    await this.eraser.destroyProfileKeys(profileId);
    if (!(await this.eraser.verifyDestroyed(profileId))) throw new KeyErasureUnverifiedError();

    await this.db.write(async (tx) => {
      const r = await tx.run('DELETE FROM profiles WHERE id = ? AND deletion_pending_at IS NOT NULL', [profileId]);
      if (r.changes !== 1) throw new NotFoundError('profiles');
      tx.touch('profiles', 'delete', profileId);
      for (const table of PROFILE_OWNED_TABLES) tx.touch(table, 'delete', profileId);
    });
    await this.db.withWriteConnection((conn) => conn.exec('PRAGMA wal_checkpoint(TRUNCATE)'));
  }
}
