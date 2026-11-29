/**
 * Cryptographically secure random bytes.
 * App (Hermes): expo-crypto → Android SecureRandom. Jest (Node): WebCrypto.
 */
type Source = (n: number) => Uint8Array;
let source: Source | null = null;

function defaultSource(): Source {
  const webcrypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (webcrypto?.getRandomValues) return (n) => webcrypto.getRandomValues!(new Uint8Array(n));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ExpoCrypto = require('expo-crypto') as { getRandomBytes: (n: number) => Uint8Array };
  return (n) => ExpoCrypto.getRandomBytes(n);
}

export function randomBytes(n: number): Uint8Array {
  if (!source) source = defaultSource();
  const out = source(n);
  if (!(out instanceof Uint8Array) || out.length !== n) throw new Error('Secure random source failed');
  return out;
}

export function randomUuid(): string {
  const b = randomBytes(16);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Overwrite key material in place (best effort — JS cannot guarantee erasure). */
export function wipe(bytes: Uint8Array | null | undefined): void {
  bytes?.fill(0);
}
