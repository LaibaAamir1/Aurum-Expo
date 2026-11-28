import { utf8Encode } from '@/core/encoding/utf8';

import type { PayloadTableName } from './tables';

/**
 * Encrypted payload envelope: [format 1B][nonce 12B][ciphertext][tag 16B].
 * Format 1 = AES-128-GCM with the profile's own random 128-bit key (Phase 4).
 * Format 0 = test-only codec; rejected outside Jest.
 */
export const ENVELOPE = {
  FORMAT_TEST: 0,
  FORMAT_AES128GCM: 1,
  NONCE_LENGTH: 12,
  TAG_LENGTH: 16,
  MIN_LENGTH: 1 + 12 + 16,
} as const;

export interface PayloadCodec {
  readonly format: number;
  /** Must use a fresh, never-reused nonce on every call. */
  encode(plaintext: Uint8Array, aad: Uint8Array): Uint8Array;
  /** Must throw if the envelope or its authentication fails. */
  decode(envelope: Uint8Array, aad: Uint8Array): Uint8Array;
}

/** AAD binds ciphertext to profile, table, row and payload version (Phase 1 / M3). */
export function buildAad(profileId: string, table: PayloadTableName, rowId: string, payloadVersion: number): Uint8Array {
  return utf8Encode(`aurum:payload:v1|${profileId}|${table}|${rowId}|${payloadVersion}`);
}

export function envelopeNonce(envelope: Uint8Array): Uint8Array {
  if (envelope.length < ENVELOPE.MIN_LENGTH) throw new Error('Envelope too short');
  return envelope.slice(1, 1 + ENVELOPE.NONCE_LENGTH);
}

function isJestRuntime(): boolean {
  return typeof process !== 'undefined' && typeof process.env?.JEST_WORKER_ID === 'string';
}

/** Production guard: the plaintext test format can never be used by the app. */
export function assertCodecAllowed(codec: PayloadCodec): void {
  if (codec.format === ENVELOPE.FORMAT_TEST && !isJestRuntime()) {
    throw new Error('Test payload codec is not allowed outside the test environment');
  }
}
