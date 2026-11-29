/**
 * PIN / passcode rules. PIN = 6–12 digits; passcode = 6–64 characters (any script).
 * Rejects trivially guessable PINs (all same digit, simple ascending/descending runs).
 */
export type PinCheck = { ok: true } | { ok: false; reason: 'too_short' | 'too_long' | 'too_simple' | 'whitespace' };

export function checkPin(pin: string): PinCheck {
  const value = pin.normalize('NFKC');
  if (value !== value.trim()) return { ok: false, reason: 'whitespace' };
  const len = [...value].length;
  const numeric = /^\d+$/.test(value);
  if (len < 6) return { ok: false, reason: 'too_short' };
  if (len > (numeric ? 12 : 64)) return { ok: false, reason: 'too_long' };
  if (numeric) {
    const digits = [...value].map(Number);
    const allSame = digits.every((d) => d === digits[0]);
    const step = (s: number) => digits.every((d, i) => i === 0 || d === ((digits[i - 1] as number) + s + 10) % 10);
    if (allSame || step(1) || step(-1)) return { ok: false, reason: 'too_simple' };
  }
  return { ok: true };
}

export const PIN_MESSAGES: Record<Exclude<PinCheck, { ok: true }>['reason'], string> = {
  too_short: 'Use at least 6 digits or characters.',
  too_long: 'That is longer than allowed (12 digits, or 64 characters for a passcode).',
  too_simple: 'Avoid repeated or sequential digits like 111111 or 123456.',
  whitespace: 'Remove spaces at the start or end.',
};

/**
 * Lockout after repeated failures (per profile, app-enforced; never wipes data).
 * Failures 1–4: no delay. 5: 30 s, 6: 1 min, 7: 5 min, 8: 15 min, 9+: 1 h.
 */
export function lockoutMs(failures: number): number {
  if (failures < 5) return 0;
  return [30_000, 60_000, 300_000, 900_000][failures - 5] ?? 3_600_000;
}

export const FREE_ATTEMPTS = 4;
