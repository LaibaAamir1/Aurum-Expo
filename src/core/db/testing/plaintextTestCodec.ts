/// <reference types="node" />
/**
 * TEST ONLY — plaintext payload codec (format 0). NOT encryption.
 * Never shipped: Metro blockList + ESLint + verify:bundle marker + runtime format-0 rejection.
 *
 * Envelope layout mirrors production: [0x00][nonce 12B][plaintext][tag 16B].
 * The "tag" is SHA-256(aad ‖ nonce ‖ plaintext)[0..16], so AAD binding (profile/table/row/
 * version) and tampering are detectable in tests exactly like AES-GCM authentication.
 */
import { createHash, randomBytes } from 'node:crypto';

import { ENVELOPE, type PayloadCodec } from '../codec';

export const TEST_CODEC_MARKER = 'AURUM_TEST_CODEC_DO_NOT_SHIP';

function tag(aad: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(aad).update(nonce).update(plaintext).digest().subarray(0, ENVELOPE.TAG_LENGTH));
}

export function createPlaintextTestCodec(options: { nonce?: () => Uint8Array } = {}): PayloadCodec & { encodeCount: number } {
  const codec = {
    format: ENVELOPE.FORMAT_TEST,
    encodeCount: 0,
    encode(plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
      codec.encodeCount++;
      const nonce = options.nonce ? options.nonce() : new Uint8Array(randomBytes(ENVELOPE.NONCE_LENGTH));
      const out = new Uint8Array(1 + ENVELOPE.NONCE_LENGTH + plaintext.length + ENVELOPE.TAG_LENGTH);
      out[0] = ENVELOPE.FORMAT_TEST;
      out.set(nonce, 1);
      out.set(plaintext, 1 + ENVELOPE.NONCE_LENGTH);
      out.set(tag(aad, nonce, plaintext), 1 + ENVELOPE.NONCE_LENGTH + plaintext.length);
      return out;
    },
    decode(envelope: Uint8Array, aad: Uint8Array): Uint8Array {
      if (envelope.length < ENVELOPE.MIN_LENGTH || envelope[0] !== ENVELOPE.FORMAT_TEST) throw new Error('bad envelope');
      const nonce = envelope.subarray(1, 1 + ENVELOPE.NONCE_LENGTH);
      const plaintext = envelope.subarray(1 + ENVELOPE.NONCE_LENGTH, envelope.length - ENVELOPE.TAG_LENGTH);
      const expected = tag(aad, nonce, plaintext);
      const actual = envelope.subarray(envelope.length - ENVELOPE.TAG_LENGTH);
      if (!expected.every((b, i) => b === actual[i])) throw new Error('authentication failed');
      return new Uint8Array(plaintext);
    },
  };
  return codec;
}
