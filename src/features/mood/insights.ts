import { moodById, STRESS_TAG_ID } from '@/config/mood.config';

/**
 * Mood insights — pure functions over decrypted entries (values never leave memory).
 * Every function returns null / empty when there is not enough real data: nothing is
 * estimated, interpolated or invented.
 */
export type MoodPoint = {
  id: string;
  recordedAt: number;
  offsetMin: number;
  moodId: string;
  tagIds: string[];
  intensity?: number;
};

export const MIN_FOR_STABILITY = 3;
export const MIN_DAYS_FOR_BEST_HARDEST = 2;

export function valenceOf(moodId: string): number | null {
  return moodById(moodId)?.valence ?? null;
}

/** Calendar day in the zone where the entry was recorded (stored offset). */
export function localDayKey(instant: number, offsetMin: number): string {
  return new Date(instant + offsetMin * 60_000).toISOString().slice(0, 10);
}

export function localMonthKey(instant: number, offsetMin: number): string {
  return localDayKey(instant, offsetMin).slice(0, 7);
}

function addDays(dayKey: string, n: number): string {
  const d = new Date(`${dayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function addMonths(monthKey: string, n: number): string {
  const [y, m] = monthKey.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export type Bucket = { key: string; count: number; average: number | null; dominantMoodId: string | null };

function bucketize(points: MoodPoint[], keys: string[], keyOf: (p: MoodPoint) => string): Bucket[] {
  const map = new Map<string, MoodPoint[]>();
  for (const p of points) {
    const k = keyOf(p);
    map.set(k, [...(map.get(k) ?? []), p]);
  }
  return keys.map((key) => {
    const list = map.get(key) ?? [];
    const vals = list.map((p) => valenceOf(p.moodId)).filter((v): v is number => v !== null);
    const counts = new Map<string, number>();
    for (const p of list) counts.set(p.moodId, (counts.get(p.moodId) ?? 0) + 1);
    // Dominant = most frequent; ties → most recent of the tied moods.
    let dominant: string | null = null;
    let best = 0;
    for (const p of [...list].sort((a, b) => b.recordedAt - a.recordedAt)) {
      const c = counts.get(p.moodId) ?? 0;
      if (c > best) {
        best = c;
        dominant = p.moodId;
      }
    }
    return { key, count: list.length, average: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null, dominantMoodId: dominant };
  });
}

export type Period = 'week' | 'month' | 'year' | 'all';

export type PeriodView = {
  period: Period;
  unit: 'day' | 'month';
  fromMs: number;
  buckets: Bucket[];
  points: MoodPoint[];
};

/** Buckets for a period ending today (in the device's current UTC offset). */
export function periodView(all: MoodPoint[], period: Period, now: number, deviceOffsetMin: number): PeriodView {
  const today = localDayKey(now, deviceOffsetMin);
  if (period === 'week' || period === 'month') {
    const days = period === 'week' ? 7 : 30;
    const keys = Array.from({ length: days }, (_, i) => addDays(today, i - (days - 1)));
    const first = keys[0] as string;
    const points = all.filter((p) => localDayKey(p.recordedAt, p.offsetMin) >= first);
    return {
      period,
      unit: 'day',
      fromMs: Date.parse(`${first}T00:00:00Z`) - deviceOffsetMin * 60_000,
      buckets: bucketize(points, keys, (p) => localDayKey(p.recordedAt, p.offsetMin)),
      points,
    };
  }
  const thisMonth = today.slice(0, 7);
  let months = 12;
  if (period === 'all') {
    const earliest = all.reduce((m, p) => Math.min(m, p.recordedAt), Infinity);
    if (!Number.isFinite(earliest)) months = 1;
    else {
      const e = localMonthKey(earliest, 0);
      const [ey, em] = e.split('-').map(Number) as [number, number];
      const [ty, tm] = thisMonth.split('-').map(Number) as [number, number];
      months = Math.max(1, (ty - ey) * 12 + (tm - em) + 1);
    }
  }
  const keys = Array.from({ length: months }, (_, i) => addMonths(thisMonth, i - (months - 1)));
  const first = keys[0] as string;
  const points = period === 'all' ? all : all.filter((p) => localMonthKey(p.recordedAt, p.offsetMin) >= first);
  return {
    period,
    unit: 'month',
    fromMs: Date.parse(`${first}-01T00:00:00Z`) - deviceOffsetMin * 60_000,
    buckets: bucketize(points, keys, (p) => localMonthKey(p.recordedAt, p.offsetMin)),
    points,
  };
}

export function distribution(points: MoodPoint[]): { moodId: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const p of points) counts.set(p.moodId, (counts.get(p.moodId) ?? 0) + 1);
  return [...counts.entries()]
    .map(([moodId, count]) => ({ moodId, count }))
    .sort((a, b) => b.count - a.count || (valenceOf(b.moodId) ?? 0) - (valenceOf(a.moodId) ?? 0));
}

export function averageValence(points: MoodPoint[]): number | null {
  const vals = points.map((p) => valenceOf(p.moodId)).filter((v): v is number => v !== null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

/** Stability from the spread of mood scores. Needs ≥ 3 check-ins. */
export function stability(points: MoodPoint[]): { stdDev: number; label: 'steady' | 'mixed' | 'up and down'; n: number } | null {
  const vals = points.map((p) => valenceOf(p.moodId)).filter((v): v is number => v !== null);
  if (vals.length < MIN_FOR_STABILITY) return null;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const stdDev = Math.sqrt(vals.reduce((a, v) => a + (v - mean) ** 2, 0) / vals.length);
  return { stdDev, n: vals.length, label: stdDev < 0.75 ? 'steady' : stdDev < 1.25 ? 'mixed' : 'up and down' };
}

/** Stress = share of check-ins the user tagged "Stressed". Only what the user recorded. */
export function stressShare(points: MoodPoint[]): { tagged: number; total: number; share: number } | null {
  if (points.length === 0) return null;
  const tagged = points.filter((p) => p.tagIds.includes(STRESS_TAG_ID)).length;
  return { tagged, total: points.length, share: tagged / points.length };
}

export function bestAndHardest(buckets: Bucket[]): { best: Bucket; hardest: Bucket } | null {
  const withData = buckets.filter((b) => b.average !== null);
  if (withData.length < MIN_DAYS_FOR_BEST_HARDEST) return null;
  const sorted = [...withData].sort((a, b) => (b.average as number) - (a.average as number));
  const best = sorted[0] as Bucket;
  const hardest = sorted[sorted.length - 1] as Bucket;
  if (best.average === hardest.average) return null; // no meaningful difference
  return { best, hardest };
}

/** Consecutive local days with ≥ 1 check-in, ending today (or yesterday if not yet today). */
export function currentStreak(points: MoodPoint[], now: number, deviceOffsetMin: number): number {
  const days = new Set(points.map((p) => localDayKey(p.recordedAt, p.offsetMin)));
  let day = localDayKey(now, deviceOffsetMin);
  if (!days.has(day)) day = addDays(day, -1);
  let streak = 0;
  while (days.has(day)) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

/** Change of average versus the previous period of equal length (null without data in both). */
export function trend(current: MoodPoint[], previous: MoodPoint[]): number | null {
  const a = averageValence(current);
  const b = averageValence(previous);
  return a === null || b === null ? null : a - b;
}
