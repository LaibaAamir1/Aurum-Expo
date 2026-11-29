/**
 * @jest-environment node
 */
import { validateMoodConfig } from '@/config/mood.config';

import {
  averageValence,
  bestAndHardest,
  currentStreak,
  distribution,
  localDayKey,
  periodView,
  stability,
  stressShare,
  trend,
  type MoodPoint,
} from '../insights';

const NOW = Date.UTC(2026, 10, 29, 12, 0); // Sunday 29 Nov 2026, 12:00 UTC
const PK = 300; // Karachi +05:00
let n = 0;
const at = (daysAgo: number, moodId: string, tagIds: string[] = [], hourUtc = 6, offsetMin = PK): MoodPoint => ({
  id: `m${n++}`,
  recordedAt: Date.UTC(2026, 10, 29 - daysAgo, hourUtc),
  offsetMin,
  moodId,
  tagIds,
});

it('mood config is valid', () => expect(() => validateMoodConfig()).not.toThrow());

describe('empty data never produces insights', () => {
  it('all functions return empty/null', () => {
    expect(distribution([])).toEqual([]);
    expect(averageValence([])).toBeNull();
    expect(stability([])).toBeNull();
    expect(stressShare([])).toBeNull();
    expect(currentStreak([], NOW, PK)).toBe(0);
    const w = periodView([], 'week', NOW, PK);
    expect(w.buckets).toHaveLength(7);
    expect(w.buckets.every((b) => b.count === 0 && b.average === null && b.dominantMoodId === null)).toBe(true);
    expect(bestAndHardest(w.buckets)).toBeNull();
  });
});

describe('periods and buckets', () => {
  it('week = last 7 local days ending today; entries bucketed by their recorded local day', () => {
    const pts = [at(0, 'good'), at(0, 'radiant'), at(2, 'low'), at(9, 'rough')];
    const w = periodView(pts, 'week', NOW, PK);
    expect(w.buckets.map((b) => b.key)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
    expect(w.points).toHaveLength(3); // 9 days ago excluded
    expect(w.buckets[6]).toMatchObject({ count: 2, average: 4.5 });
    expect(w.buckets[4]).toMatchObject({ count: 1, average: 2, dominantMoodId: 'low' });
  });

  it('local day uses the offset where the entry was recorded (late-evening entry stays on its day)', () => {
    // 23:30 local in Karachi on 28 Nov = 18:30 UTC 28 Nov
    expect(localDayKey(Date.UTC(2026, 10, 28, 18, 30), 300)).toBe('2026-11-28');
    // 00:30 local 29 Nov in Karachi = 19:30 UTC 28 Nov
    expect(localDayKey(Date.UTC(2026, 10, 28, 19, 30), 300)).toBe('2026-11-29');
  });

  it('year = 12 monthly buckets; all-time starts at the first entry month', () => {
    const pts = [at(0, 'good'), at(40, 'okay'), at(400, 'low')];
    const y = periodView(pts, 'year', NOW, PK);
    expect(y.unit).toBe('month');
    expect(y.buckets).toHaveLength(12);
    expect(y.points).toHaveLength(2);
    const all = periodView(pts, 'all', NOW, PK);
    expect(all.buckets[0]?.key).toBe('2025-10');
    expect(all.points).toHaveLength(3);
  });
});

describe('statistics', () => {
  it('distribution, average and trend', () => {
    const pts = [at(0, 'good'), at(1, 'good'), at(2, 'low')];
    expect(distribution(pts)).toEqual([
      { moodId: 'good', count: 2 },
      { moodId: 'low', count: 1 },
    ]);
    expect(averageValence(pts)).toBeCloseTo(10 / 3);
    expect(trend(pts, [at(8, 'rough')])).toBeCloseTo(10 / 3 - 1);
    expect(trend(pts, [])).toBeNull();
  });

  it('stability needs ≥ 3 check-ins and labels the spread', () => {
    expect(stability([at(0, 'good'), at(1, 'good')])).toBeNull();
    expect(stability([at(0, 'good'), at(1, 'good'), at(2, 'good')])).toMatchObject({ label: 'steady', stdDev: 0 });
    expect(stability([at(0, 'radiant'), at(1, 'rough'), at(2, 'radiant'), at(3, 'rough')])?.label).toBe('up and down');
  });

  it('stress counts only check-ins the user tagged "Stressed"', () => {
    expect(stressShare([at(0, 'low', ['stressed']), at(1, 'good'), at(2, 'okay', ['work'])])).toEqual({ tagged: 1, total: 3, share: 1 / 3 });
  });

  it('best/hardest need ≥ 2 days with different averages', () => {
    const w = periodView([at(0, 'radiant'), at(3, 'rough')], 'week', NOW, PK);
    const r = bestAndHardest(w.buckets);
    expect(r?.best.key).toBe('2026-11-29');
    expect(r?.hardest.key).toBe('2026-11-26');
    expect(bestAndHardest(periodView([at(0, 'good'), at(1, 'good')], 'week', NOW, PK).buckets)).toBeNull();
  });

  it('streak counts consecutive days ending today or yesterday', () => {
    expect(currentStreak([at(0, 'good'), at(1, 'good'), at(2, 'good'), at(4, 'good')], NOW, PK)).toBe(3);
    expect(currentStreak([at(1, 'good'), at(2, 'good')], NOW, PK)).toBe(2);
    expect(currentStreak([at(2, 'good')], NOW, PK)).toBe(0);
  });
});
