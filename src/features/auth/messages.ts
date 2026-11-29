import { PIN_MESSAGES, type PinCheck } from '@/core/auth/pinPolicy';

/** Human-readable messages for auth/database errors (by code; no internal details). */
export function authErrorMessage(e: unknown): string {
  const err = e as { code?: string; reason?: string; kind?: string; message?: string };
  if (err.code === 'CONSTRAINT' && err.kind === 'unique') return 'A profile with this name already exists on this phone.';
  if (err.code === 'VALIDATION') return 'Please check the name: 1–40 characters, no spaces at the start or end.';
  if (err.code === 'AUTH') {
    switch (err.reason) {
      case 'wrong_pin':
        return 'That PIN is not correct.';
      case 'locked':
        return 'Too many attempts. Please wait and try again.';
      case 'biometric_invalidated':
        return 'Fingerprint unlock was turned off because the phone’s fingerprints changed. Use your PIN, then turn it on again in Settings.';
      case 'biometric_unavailable':
        return 'Fingerprint unlock isn’t available. Add a fingerprint in your phone’s settings first.';
      case 'invalid_pin':
        return PIN_MESSAGES[(err.message as Exclude<PinCheck, { ok: true }>['reason']) ?? 'too_short'] ?? 'Choose a different PIN.';
      case 'no_recovery':
        return 'This profile has no recovery code.';
      default:
        return 'Something went wrong. Please try again.';
    }
  }
  switch (err.code) {
    case 'CANCELED':
      return 'Cancelled.';
    case 'LOCKOUT':
      return 'Fingerprint is temporarily locked by Android. Use your PIN.';
    case 'DEVICE_LOCKED':
      return 'Unlock your phone first, then try again.';
    case 'NONE_ENROLLED':
      return 'No fingerprint is set up on this phone.';
    case 'UNAVAILABLE':
      return 'This build doesn’t include Aurum’s secure key storage. Install the latest development build.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

export function formatWait(until: number, now = Date.now()): string {
  const s = Math.max(1, Math.ceil((until - now) / 1000));
  if (s < 60) return `${s} seconds`;
  const m = Math.ceil(s / 60);
  return m === 1 ? '1 minute' : `${m} minutes`;
}
