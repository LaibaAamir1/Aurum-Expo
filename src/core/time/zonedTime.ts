/**
 * IANA time-zone conversions via Intl (Phase 3 plan rev. 3 §2.4, decision T1).
 * Hermes Intl support on Android is verified by the on-device self-test.
 */

export type WallClock = { year: number; month: number; day: number; hour: number; minute: number };

export const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // R6

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function deviceTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && isValidTimeZone(tz) ? tz : null;
  } catch {
    return null;
  }
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/** Wall-clock fields of `instant` in `timeZone` (seconds included for offset math). */
function wallFields(instant: number, timeZone: string) {
  const parts = formatter(timeZone).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const hour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: hour === 24 ? 0 : hour,
    minute: get('minute'),
    second: get('second'),
  };
}

/** UTC offset of `timeZone` at `instant`, in whole minutes (east of UTC positive). */
export function offsetMinutesAt(instant: number, timeZone: string): number {
  const w = wallFields(instant, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  const flooredInstant = Math.floor(instant / 1000) * 1000;
  return Math.round((asUtc - flooredInstant) / 60000);
}

export function instantToWallClock(instant: number, timeZone: string): WallClock {
  const w = wallFields(instant, timeZone);
  return { year: w.year, month: w.month, day: w.day, hour: w.hour, minute: w.minute };
}

export function instantToWallClockFixed(instant: number, offsetMin: number): WallClock {
  const d = new Date(instant + offsetMin * 60000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

function naiveUtc(w: WallClock): number {
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, 0, 0);
}

function isRealWallClock(w: WallClock): boolean {
  const d = new Date(naiveUtc(w));
  return (
    d.getUTCFullYear() === w.year &&
    d.getUTCMonth() + 1 === w.month &&
    d.getUTCDate() === w.day &&
    d.getUTCHours() === w.hour &&
    d.getUTCMinutes() === w.minute
  );
}

export type ZonedResolution =
  | { ok: true; instant: number; offsetMin: number; ambiguous: boolean; alternative?: { instant: number; offsetMin: number } }
  | { ok: false; reason: 'nonexistent' | 'invalid' };

/**
 * Convert a wall-clock time in `timeZone` to a UTC instant.
 * T1: a time in a DST gap is rejected ('nonexistent'); a repeated time (DST overlap)
 * resolves to the earlier instant by default, with the later one in `alternative`.
 */
export function wallClockToInstant(
  wall: WallClock,
  timeZone: string,
  prefer: 'earlier' | 'later' = 'earlier',
): ZonedResolution {
  if (!isRealWallClock(wall)) return { ok: false, reason: 'invalid' };
  const naive = naiveUtc(wall);
  const DAY = 24 * 3600 * 1000;
  const offsets = new Set([
    offsetMinutesAt(naive - DAY, timeZone),
    offsetMinutesAt(naive, timeZone),
    offsetMinutesAt(naive + DAY, timeZone),
  ]);
  const candidates: { instant: number; offsetMin: number }[] = [];
  for (const o of offsets) {
    const instant = naive - o * 60000;
    if (offsetMinutesAt(instant, timeZone) === o && !candidates.some((c) => c.instant === instant)) {
      candidates.push({ instant, offsetMin: o });
    }
  }
  candidates.sort((a, b) => a.instant - b.instant);
  if (candidates.length === 0) return { ok: false, reason: 'nonexistent' };
  const [first, second] = candidates as [{ instant: number; offsetMin: number }, { instant: number; offsetMin: number } | undefined];
  if (!second) return { ok: true, instant: first.instant, offsetMin: first.offsetMin, ambiguous: false };
  const chosen = prefer === 'earlier' ? first : second;
  const other = prefer === 'earlier' ? second : first;
  return { ok: true, instant: chosen.instant, offsetMin: chosen.offsetMin, ambiguous: true, alternative: other };
}

/** Fallback when the stored zone cannot be resolved on this device: fixed offset. */
export function wallClockToInstantFixed(wall: WallClock, offsetMin: number): ZonedResolution {
  if (!isRealWallClock(wall)) return { ok: false, reason: 'invalid' };
  return { ok: true, instant: naiveUtc(wall) - offsetMin * 60000, offsetMin, ambiguous: false };
}

/** R6: recorded_at <= now + 5 minutes. */
export function isWithinFutureLimit(instant: number, now: number): boolean {
  return instant <= now + MAX_FUTURE_SKEW_MS;
}
