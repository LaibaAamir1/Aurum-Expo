import type { PayloadCodec } from './codec';
import { __scopeConstructToken, ProfileScope } from './scope';

/**
 * Creates the scope for an unlocked profile. Restricted by ESLint to the session
 * module (src/core/session, Phase 5) and tests — UI code can never mint a scope.
 */
export function createProfileScope(args: { profileId: string; keyVersion: number; codec: PayloadCodec }): ProfileScope {
  return new ProfileScope(__scopeConstructToken, args.profileId, args.keyVersion, args.codec);
}
