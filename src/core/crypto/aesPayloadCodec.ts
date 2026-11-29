import { ENVELOPE, type PayloadCodec } from '@/core/db/codec';

import { AES128_KEY_BYTES, aes128GcmDecrypt, aes128GcmEncrypt } from './aesGcm';
import { wipe } from './random';

/**
 * Production payload codec (envelope format 1): AES-128-GCM with the profile's own
 * random 128-bit data key. Fresh CSPRNG nonce per call; nonce uniqueness is additionally
 * enforced by nonce_registry in the same transaction as the payload write.
 */
export class AesPayloadCodec implements PayloadCodec {
  readonly format = ENVELOPE.FORMAT_AES128GCM;
  private key: Uint8Array | null;

  constructor(dataKey: Uint8Array) {
    if (dataKey.length !== AES128_KEY_BYTES) throw new Error('Profile data key must be 128 bits');
    this.key = new Uint8Array(dataKey);
  }

  private get k(): Uint8Array {
    if (!this.key) throw new Error('Codec key has been destroyed');
    return this.key;
  }

  encode(plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
    const { nonce, sealed } = aes128GcmEncrypt(this.k, plaintext, aad);
    const out = new Uint8Array(1 + nonce.length + sealed.length);
    out[0] = ENVELOPE.FORMAT_AES128GCM;
    out.set(nonce, 1);
    out.set(sealed, 1 + nonce.length);
    return out;
  }

  decode(envelope: Uint8Array, aad: Uint8Array): Uint8Array {
    if (envelope.length < ENVELOPE.MIN_LENGTH || envelope[0] !== ENVELOPE.FORMAT_AES128GCM) {
      throw new Error('Unsupported payload format'); // format 0 (test codec) is always rejected
    }
    return aes128GcmDecrypt(this.k, envelope.subarray(1, 1 + ENVELOPE.NONCE_LENGTH), envelope.subarray(1 + ENVELOPE.NONCE_LENGTH), aad);
  }

  /** Called when the session ends. */
  destroy(): void {
    wipe(this.key);
    this.key = null;
  }
}
