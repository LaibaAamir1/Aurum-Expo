import type { Database, WriteTx } from './database';
import type { RepoContext } from './repositories/context';
import {
  JournalRepository,
  journalDef,
  MoodRepository,
  moodDef,
  TimeCapsuleRepository,
  timeCapsuleDef,
  TrustedContactRepository,
  trustedContactDef,
  WinRepository,
  winDef,
} from './repositories/featureRepositories';
import { ChallengeCompletionRepository, WeatherCacheRepository } from './repositories/otherRepositories';
import type { ProfileScope } from './scope';

export type ProfileRepositories = {
  mood: MoodRepository;
  journal: JournalRepository;
  timeCapsules: TimeCapsuleRepository;
  trustedContacts: TrustedContactRepository;
  wins: WinRepository;
  weatherCache: WeatherCacheRepository;
  challengeCompletions: ChallengeCompletionRepository;
  /** All repositories bound to one transaction (atomic multi-repository writes). */
  with(tx: WriteTx): Omit<ProfileRepositories, 'with'>;
};

/**
 * Profile-scoped repositories. Requires a ProfileScope (unlocked session) — there is no
 * way to obtain them for "no profile" or for a different profile. Not wired to any
 * screen in Phase 3 (D6).
 */
export function createRepositories(
  db: Database,
  scope: ProfileScope,
  deps: { now: () => number; newId: () => string },
): ProfileRepositories {
  const build = (tx?: WriteTx) => {
    const ctx: RepoContext = { db, scope, tx, now: deps.now, newId: deps.newId };
    return {
      mood: new MoodRepository(moodDef, ctx),
      journal: new JournalRepository(journalDef, ctx),
      timeCapsules: new TimeCapsuleRepository(timeCapsuleDef, ctx),
      trustedContacts: new TrustedContactRepository(trustedContactDef, ctx),
      wins: new WinRepository(winDef, ctx),
      weatherCache: new WeatherCacheRepository(ctx),
      challengeCompletions: new ChallengeCompletionRepository(ctx),
    };
  };
  return { ...build(), with: (tx: WriteTx) => build(tx) };
}
