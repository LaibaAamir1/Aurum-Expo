import type { ProfileRepositories } from '@/core/db/createRepositories';
import type { MoodRecord } from '@/core/db/repositories/featureRepositories';

import type { MoodPoint } from './insights';

/** Load every mood entry in [from, to) for the active profile (paged; decrypted in memory only). */
export async function loadMoodRecords(repos: ProfileRepositories, fromMs: number, toMs: number): Promise<{ records: MoodRecord[]; unreadable: number }> {
  const records: MoodRecord[] = [];
  let unreadable = 0;
  for (let offset = 0; ; offset += 500) {
    const page = await repos.mood.listRecordedBetween(fromMs, toMs, { limit: 500, offset });
    records.push(...page.items);
    unreadable += page.unreadable.length;
    if (page.items.length + page.unreadable.length < 500) break;
  }
  return { records, unreadable };
}

export function toPoint(r: MoodRecord): MoodPoint {
  return {
    id: r.id,
    recordedAt: r.recordedAt,
    offsetMin: r.recordedTzOffsetMin,
    moodId: r.payload.moodId,
    tagIds: r.payload.tagIds,
    intensity: r.payload.intensity,
  };
}

/** Device's current UTC offset in minutes (east positive). */
export function deviceOffsetMin(at = Date.now()): number {
  return -new Date(at).getTimezoneOffset();
}
