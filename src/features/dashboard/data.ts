import type { AuthService } from '@/core/auth/authService';
import type { ProfileRepositories } from '@/core/db/createRepositories';
import type { Database } from '@/core/db/database';
import { ChallengeCatalogRepository } from '@/core/db/repositories/otherRepositories';

import { deviceOffsetMin, loadMoodRecords, toPoint } from '../mood/data';
import { currentStreak, periodView, stability, stressShare } from '../mood/insights';

export const DASHBOARD_TABLES = ['mood_entry', 'win', 'weather_cache', 'time_capsule', 'challenge_completion', 'challenge', 'profiles'] as const;

/** Everything the dashboard shows, read from the active profile's encrypted data. */
export async function loadDashboard(repos: ProfileRepositories, db: Database, auth: AuthService, profileId: string) {
  const now = Date.now();
  const offset = deviceOffsetMin(now);
  const { records } = await loadMoodRecords(repos, now - 90 * 86_400_000, now + 6 * 60_000);
  const points = records.map(toPoint);
  const week = periodView(points, 'week', now, offset);

  const [wins, weather, capsules, completions, levels, challenges, profiles] = await Promise.all([
    repos.wins.list({ limit: 3 }),
    repos.weatherCache.get().catch(() => null),
    repos.timeCapsules.list({ limit: 200 }),
    repos.challengeCompletions.list(),
    new ChallengeCatalogRepository(db).listLevels(),
    new ChallengeCatalogRepository(db).listChallenges(),
    auth.listProfiles(),
  ]);
  const done = new Set(completions.map((c) => c.challengeId));
  const levelNumber = new Map(levels.map((l) => [l.id, l.levelNumber]));
  const currentChallenge =
    [...challenges].sort((a, b) => (levelNumber.get(a.levelId) ?? 0) - (levelNumber.get(b.levelId) ?? 0) || a.sortOrder - b.sortOrder).find((c) => !done.has(c.id)) ??
    null;

  return {
    displayName: profiles.find((p) => p.id === profileId)?.displayName ?? '',
    today: week.buckets[6] ?? null,
    week,
    stability: stability(week.points),
    stress: stressShare(week.points),
    streak: currentStreak(points, now, offset),
    recent: records.slice(0, 3),
    wins: wins.items,
    weather,
    nextCapsule: capsules.items.find((c) => c.openedAt === null) ?? null,
    currentChallenge,
    catalogEmpty: challenges.length === 0,
  };
}

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>;
