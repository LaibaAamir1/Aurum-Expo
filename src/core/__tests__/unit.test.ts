/**
 * @jest-environment node
 */
import { assertCodecAllowed, buildAad, ENVELOPE, envelopeNonce } from '@/core/db/codec';
import { BusyError, ConstraintError, CorruptionError, DbError, mapSqliteError, StorageFullError } from '@/core/db/errors';
import { utf8Decode, utf8Encode } from '@/core/encoding/utf8';
import {
  instantToWallClock,
  isWithinFutureLimit,
  MAX_FUTURE_SKEW_MS,
  offsetMinutesAt,
  wallClockToInstant,
  wallClockToInstantFixed,
} from '@/core/time/zonedTime';

describe('mapSqliteError', () => {
  // Android expo-sqlite format (from SQLiteError.h): "Error code <primary>: <sqlite3_errmsg>"
  const android = (msg: string) => new Error(`Call to function 'NativeDatabase.runAsync' has been rejected.\n→ Caused by: ${msg}`);

  it.each([
    ['Error code 19: FOREIGN KEY constraint failed', 'foreignKey', null],
    ['Error code 19: UNIQUE constraint failed: profiles.display_name_key', 'unique', 'profiles.display_name_key'],
    ['Error code 19: CHECK constraint failed: length(payload) >= 29', 'check', 'length(payload) >= 29'],
    ['Error code 19: NOT NULL constraint failed: profiles.pin_kdf_params', 'notNull', 'profiles.pin_kdf_params'],
  ])('Android: %s', (msg, kind, target) => {
    const e = mapSqliteError(android(msg));
    expect(e).toBeInstanceOf(ConstraintError);
    expect(e).toMatchObject({ kind, target });
  });

  it('Android corruption / not-a-database / full / busy', () => {
    expect(mapSqliteError(android('Error code 11: database disk image is malformed'))).toBeInstanceOf(CorruptionError);
    expect(mapSqliteError(android('Error code 26: file is not a database'))).toBeInstanceOf(CorruptionError);
    expect(mapSqliteError(android('Error code 13: database or disk is full'))).toBeInstanceOf(StorageFullError);
    expect(mapSqliteError(android('Error code 5: database is locked'))).toBeInstanceOf(BusyError);
  });

  it('node:sqlite extended codes', () => {
    expect(mapSqliteError(Object.assign(new Error('FOREIGN KEY constraint failed'), { errcode: 787 }))).toMatchObject({ kind: 'foreignKey' });
    expect(mapSqliteError(Object.assign(new Error('x'), { errcode: 267 }))).toBeInstanceOf(CorruptionError); // SQLITE_CORRUPT_VTAB
  });

  it('never leaks values into messages; passes typed errors through', () => {
    const e = mapSqliteError(android('Error code 19: CHECK constraint failed: x > 0'));
    expect(e.message).toBe('Constraint failed: check (x > 0)');
    const typed = new DbError('t', 'X');
    expect(mapSqliteError(typed)).toBe(typed);
  });
});

describe('codec helpers', () => {
  it('AAD binds profile, table, row and payload version', () => {
    const base = utf8Decode(buildAad('p', 'win', 'r', 1));
    expect(base).toBe('aurum:payload:v1|p|win|r|1');
    expect(buildAad('p', 'win', 'r', 2)).not.toEqual(buildAad('p', 'win', 'r', 1));
  });

  it('envelope nonce extraction and minimum length', () => {
    const env = new Uint8Array(ENVELOPE.MIN_LENGTH);
    env.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 1);
    expect([...envelopeNonce(env)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(() => envelopeNonce(new Uint8Array(28))).toThrow();
  });

  it('the test codec format is refused outside the Jest runtime', () => {
    const saved = process.env.JEST_WORKER_ID;
    delete process.env.JEST_WORKER_ID;
    try {
      expect(() => assertCodecAllowed({ format: ENVELOPE.FORMAT_TEST, encode: (x) => x, decode: (x) => x })).toThrow(/not allowed/);
      expect(() => assertCodecAllowed({ format: ENVELOPE.FORMAT_AES128GCM, encode: (x) => x, decode: (x) => x })).not.toThrow();
    } finally {
      process.env.JEST_WORKER_ID = saved;
    }
  });
});

describe('utf8', () => {
  it.each(['', 'ascii', 'Émile', '\u{1F600} emoji', 'اردو Urdu'])('round-trips %p', (s) => {
    expect(utf8Decode(utf8Encode(s))).toBe(s);
  });
  it('rejects invalid UTF-8', () => {
    expect(() => utf8Decode(new Uint8Array([0xc3, 0x28]))).toThrow();
  });
});

describe('zoned time (D3, R6, T1)', () => {
  it('offsets across DST and fixed zones', () => {
    expect(offsetMinutesAt(Date.UTC(2026, 0, 15, 12), 'Asia/Karachi')).toBe(300);
    expect(offsetMinutesAt(Date.UTC(2026, 0, 15, 12), 'Europe/Berlin')).toBe(60);
    expect(offsetMinutesAt(Date.UTC(2026, 6, 15, 12), 'Europe/Berlin')).toBe(120);
    expect(offsetMinutesAt(Date.UTC(2026, 6, 15, 12), 'America/New_York')).toBe(-240);
    expect(offsetMinutesAt(Date.UTC(2026, 0, 15, 12), 'Asia/Kolkata')).toBe(330);
  });

  it('wall clock ↔ instant in the original zone', () => {
    const r = wallClockToInstant({ year: 2026, month: 11, day: 27, hour: 14, minute: 45 }, 'Asia/Karachi');
    expect(r).toMatchObject({ ok: true, instant: Date.UTC(2026, 10, 27, 9, 45), offsetMin: 300, ambiguous: false });
    expect(instantToWallClock(Date.UTC(2026, 10, 27, 9, 45), 'Asia/Karachi')).toEqual({ year: 2026, month: 11, day: 27, hour: 14, minute: 45 });
  });

  it('T1: gap rejected; overlap → earlier by default, later on request', () => {
    expect(wallClockToInstant({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, 'America/New_York')).toEqual({ ok: false, reason: 'nonexistent' });
    const o = wallClockToInstant({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, 'America/New_York');
    expect(o).toMatchObject({ ok: true, ambiguous: true, instant: Date.UTC(2026, 10, 1, 5, 30), offsetMin: -240 });
    const later = wallClockToInstant({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, 'America/New_York', 'later');
    expect(later).toMatchObject({ ok: true, instant: Date.UTC(2026, 10, 1, 6, 30), offsetMin: -300 });
  });

  it('invalid calendar dates are rejected; fixed-offset fallback', () => {
    expect(wallClockToInstant({ year: 2026, month: 2, day: 30, hour: 1, minute: 0 }, 'UTC')).toEqual({ ok: false, reason: 'invalid' });
    expect(wallClockToInstantFixed({ year: 2026, month: 1, day: 1, hour: 5, minute: 30 }, 330)).toMatchObject({ ok: true, instant: Date.UTC(2026, 0, 1, 0, 0) });
  });

  it('R6 boundary: recorded_at <= now + 5 minutes', () => {
    const now = Date.UTC(2026, 10, 27);
    expect(isWithinFutureLimit(now + MAX_FUTURE_SKEW_MS, now)).toBe(true);
    expect(isWithinFutureLimit(now + MAX_FUTURE_SKEW_MS + 1, now)).toBe(false);
    expect(isWithinFutureLimit(0 + 1, now)).toBe(true);
  });
});
