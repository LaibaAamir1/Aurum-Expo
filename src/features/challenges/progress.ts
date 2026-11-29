export type CatalogLevel = { id: string; levelNumber: number; title: string; description: string };
export type CatalogChallenge = { id: string; levelId: string; title: string; description: string; sortOrder: number };

export type LevelProgress = {
  level: CatalogLevel;
  unlocked: boolean;
  completed: number;
  total: number;
  challenges: (CatalogChallenge & { done: boolean })[];
};

/** A level unlocks when every challenge in all lower levels is completed (Phase 1 §7). */
export function levelProgress(levels: CatalogLevel[], challenges: CatalogChallenge[], completedIds: Set<string>): LevelProgress[] {
  let previousComplete = true;
  return [...levels]
    .sort((a, b) => a.levelNumber - b.levelNumber)
    .map((level) => {
      const list = challenges
        .filter((c) => c.levelId === level.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((c) => ({ ...c, done: completedIds.has(c.id) }));
      const completed = list.filter((c) => c.done).length;
      const unlocked = previousComplete;
      previousComplete = previousComplete && completed === list.length;
      return { level, unlocked, completed, total: list.length, challenges: list };
    });
}
