import { assertCodecAllowed, type PayloadCodec } from './codec';
import { SessionEndedError } from './errors';

const CONSTRUCT = Symbol('ProfileScope.construct');

/**
 * Authorization context for one unlocked profile session. Repositories take every
 * `profile_id` from here — never from caller input. Revoked on logout, lock and
 * profile switch; any later repository call throws SessionEndedError.
 *
 * Only `createProfileScope` (scopeFactory.ts) can construct one; ESLint restricts
 * that import to the session module (Phase 5) and tests.
 */
export class ProfileScope {
  private revoked = false;

  constructor(
    token: symbol,
    readonly profileId: string,
    readonly keyVersion: number,
    readonly codec: PayloadCodec,
  ) {
    if (token !== CONSTRUCT) throw new Error('ProfileScope must be created via createProfileScope');
    assertCodecAllowed(codec);
  }

  get isRevoked(): boolean {
    return this.revoked;
  }

  assertActive(): void {
    if (this.revoked) throw new SessionEndedError();
  }

  revoke(): void {
    this.revoked = true;
  }
}

/** @internal — use scopeFactory.createProfileScope */
export const __scopeConstructToken = CONSTRUCT;
