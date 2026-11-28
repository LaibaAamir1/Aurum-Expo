import { utf8Decode, utf8Encode } from '@/core/encoding/utf8';
import type { z } from '@/core/validation/zod';

import { buildAad, ENVELOPE, envelopeNonce } from '../codec';
import type { WriteTx } from '../database';
import { PayloadError, ValidationError } from '../errors';
import type { PayloadSpec } from '../schemas/payloads';
import type { ProfileScope } from '../scope';
import type { PayloadTableName } from '../tables';

export function zodIssues(error: z.ZodError): { path: string; code: string }[] {
  return error.issues.map((i) => ({ path: i.path.map(String).join('.') || '(root)', code: i.code }));
}

/** Validate (Zod) then encrypt with the scope's codec. Returns the envelope. */
export function encodePayload<P>(
  scope: ProfileScope,
  spec: PayloadSpec<P>,
  rowId: string,
  value: unknown,
): { envelope: Uint8Array; version: number; payload: P } {
  const schema = spec.schemas[spec.currentVersion];
  if (!schema) throw new Error(`No schema for ${spec.table} v${spec.currentVersion}`);
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ValidationError(spec.table, zodIssues(parsed.error).map((i) => ({ ...i, path: `payload.${i.path}` })));
  const aad = buildAad(scope.profileId, spec.table, rowId, spec.currentVersion);
  const envelope = scope.codec.encode(utf8Encode(JSON.stringify(parsed.data)), aad);
  if (envelope.length < ENVELOPE.MIN_LENGTH || envelope[0] !== scope.codec.format) {
    throw new Error('Codec produced an invalid envelope');
  }
  return { envelope, version: spec.currentVersion, payload: parsed.data as P };
}

/** Decrypt, parse and validate (Zod) a stored payload. Any failure → PayloadError. */
export function decodePayload<P>(
  scope: ProfileScope,
  spec: PayloadSpec<P>,
  table: PayloadTableName,
  rowId: string,
  envelope: Uint8Array,
  version: number,
): P {
  if (!(envelope instanceof Uint8Array) || envelope.length < ENVELOPE.MIN_LENGTH || envelope[0] !== scope.codec.format) {
    throw new PayloadError(table, rowId, 'format');
  }
  const schema = spec.schemas[version];
  if (!schema) throw new PayloadError(table, rowId, 'format');
  let json: unknown;
  try {
    const plaintext = scope.codec.decode(envelope, buildAad(scope.profileId, table, rowId, version));
    json = JSON.parse(utf8Decode(plaintext));
  } catch {
    throw new PayloadError(table, rowId, 'decode');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new PayloadError(table, rowId, 'validation');
  return version === spec.currentVersion ? (parsed.data as P) : spec.upgrade(version, parsed.data);
}

/**
 * R2: register the envelope's nonce in the same transaction as the payload write.
 * A duplicate (profile, key_version, nonce) violates the primary key and aborts the
 * whole transaction — the payload is never committed.
 */
export async function registerNonce(tx: WriteTx, scope: ProfileScope, envelope: Uint8Array): Promise<void> {
  await tx.run('INSERT INTO nonce_registry (profile_id, key_version, nonce) VALUES (?, ?, ?)', [
    scope.profileId,
    scope.keyVersion,
    envelopeNonce(envelope),
  ]);
  tx.touch('nonce_registry', 'insert', scope.profileId);
}
