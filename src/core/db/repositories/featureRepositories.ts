import {
  isValidTimeZone,
  isWithinFutureLimit,
  offsetMinutesAt,
  wallClockToInstant,
  wallClockToInstantFixed,
  type WallClock,
} from '@/core/time/zonedTime';
import { z } from '@/core/validation/zod';

import { NotFoundError, ValidationError } from '../errors';
import {
  PAYLOADS,
  type JournalPayload,
  type MoodPayload,
  type TimeCapsulePayload,
  type TrustedContactPayload,
  type WinPayload,
} from '../schemas/payloads';
import { inWrite } from './context';
import { OwnedPayloadRepository, type OwnedRecord, type OwnedTableDef } from './ownedRepository';

const epochMs = z.number().int().positive();

// ---------- mood_entry ----------
export type MoodColumns = { recordedAt: number; recordedTzOffsetMin: number; source: 'manual' | 'camera' };
export type MoodRecord = OwnedRecord<MoodPayload, MoodColumns>;

export const moodDef: OwnedTableDef<MoodPayload, MoodColumns> = {
  table: 'mood_entry',
  columns: { recordedAt: 'recorded_at', recordedTzOffsetMin: 'recorded_tz_offset_min', source: 'source' },
  columnsSchema: z.strictObject({
    recordedAt: epochMs,
    recordedTzOffsetMin: z.number().int().min(-840).max(840),
    source: z.enum(['manual', 'camera']),
  }),
  payload: PAYLOADS.mood_entry,
  orderBy: 'recorded_at DESC, id',
  validateWrite: ({ columns, payload }, now) => {
    // R6: recorded_at <= current_time + 5 minutes. Any past time is allowed.
    if (!isWithinFutureLimit(columns.recordedAt, now)) {
      throw new ValidationError('mood_entry', [{ path: 'recordedAt', code: 'too_far_in_future' }]);
    }
    // Offset must match the original zone at that instant when the zone is resolvable.
    if (isValidTimeZone(payload.recordedTzName)) {
      if (offsetMinutesAt(columns.recordedAt, payload.recordedTzName) !== columns.recordedTzOffsetMin) {
        throw new ValidationError('mood_entry', [{ path: 'recordedTzOffsetMin', code: 'offset_zone_mismatch' }]);
      }
    }
  },
};

export class MoodRepository extends OwnedPayloadRepository<MoodPayload, MoodColumns> {
  /**
   * Edit an entry's date/time (D3 / R6 / T1). The edited wall-clock time is interpreted
   * in the entry's ORIGINAL IANA zone (payload.recordedTzName), never the device zone.
   * The zone name is never changed; the offset is recomputed for the new instant.
   * If the zone is not resolvable on this device, the stored offset is used as a fixed offset.
   */
  async editRecordedTime(
    id: string,
    wall: WallClock,
    options: { prefer?: 'earlier' | 'later' } = {},
  ): Promise<{ record: MoodRecord; ambiguous: boolean; usedFixedOffset: boolean }> {
    return inWrite(this.ctx, async (tx) => {
      const repo = this.with(tx);
      const existing = await repo.getById(id);
      if (!existing) throw new NotFoundError('mood_entry');
      const zone = existing.payload.recordedTzName;
      const usedFixedOffset = !isValidTimeZone(zone);
      const res = usedFixedOffset
        ? wallClockToInstantFixed(wall, existing.recordedTzOffsetMin)
        : wallClockToInstant(wall, zone, options.prefer ?? 'earlier');
      if (!res.ok) {
        throw new ValidationError('mood_entry', [
          { path: 'recordedAt', code: res.reason === 'nonexistent' ? 'nonexistent_local_time' : 'invalid_date' },
        ]);
      }
      const record = await repo.update(id, { recordedAt: res.instant, recordedTzOffsetMin: res.offsetMin });
      return { record, ambiguous: res.ambiguous, usedFixedOffset };
    });
  }

  /** Entries with recorded_at in [fromMs, toMs). */
  listRecordedBetween(fromMs: number, toMs: number, options: { limit?: number; offset?: number } = {}) {
    return this.selectOwned('recorded_at >= ? AND recorded_at < ?', [fromMs, toMs], options);
  }
}

// ---------- journal_entry ----------
type NoColumns = Record<never, never>;
export type JournalRecord = OwnedRecord<JournalPayload, NoColumns>;
export const journalDef: OwnedTableDef<JournalPayload, NoColumns> = {
  table: 'journal_entry',
  columns: {},
  columnsSchema: z.strictObject({}),
  payload: PAYLOADS.journal_entry,
  orderBy: 'created_at DESC, id',
};
export class JournalRepository extends OwnedPayloadRepository<JournalPayload, NoColumns> {}

// ---------- time_capsule ----------
export type TimeCapsuleColumns = { unlockAt: number; openedAt: number | null };
export type TimeCapsuleRecord = OwnedRecord<TimeCapsulePayload, TimeCapsuleColumns>;
export const timeCapsuleDef: OwnedTableDef<TimeCapsulePayload, TimeCapsuleColumns> = {
  table: 'time_capsule',
  columns: { unlockAt: 'unlock_at', openedAt: 'opened_at' },
  columnsSchema: z.strictObject({ unlockAt: epochMs, openedAt: epochMs.nullable() }),
  payload: PAYLOADS.time_capsule,
  orderBy: 'unlock_at ASC, id',
  validateWrite: ({ columns, createdAt }) => {
    if (columns.unlockAt <= createdAt) {
      throw new ValidationError('time_capsule', [{ path: 'unlockAt', code: 'must_be_after_creation' }]);
    }
    if (columns.openedAt !== null && columns.openedAt < columns.unlockAt) {
      throw new ValidationError('time_capsule', [{ path: 'openedAt', code: 'before_unlock' }]);
    }
  },
};
/** Sealing rules (no edit / no early open) are service-level business rules (Phase 6/7). */
export class TimeCapsuleRepository extends OwnedPayloadRepository<TimeCapsulePayload, TimeCapsuleColumns> {}

// ---------- trusted_contact ----------
export type TrustedContactColumns = { sortOrder: number };
export type TrustedContactRecord = OwnedRecord<TrustedContactPayload, TrustedContactColumns>;
export const trustedContactDef: OwnedTableDef<TrustedContactPayload, TrustedContactColumns> = {
  table: 'trusted_contact',
  columns: { sortOrder: 'sort_order' },
  columnsSchema: z.strictObject({ sortOrder: z.number().int().min(0) }),
  payload: PAYLOADS.trusted_contact,
  orderBy: 'sort_order ASC, created_at ASC, id',
};
export class TrustedContactRepository extends OwnedPayloadRepository<TrustedContactPayload, TrustedContactColumns> {}

// ---------- win ----------
export type WinColumns = { occurredAt: number };
export type WinRecord = OwnedRecord<WinPayload, WinColumns>;
export const winDef: OwnedTableDef<WinPayload, WinColumns> = {
  table: 'win',
  columns: { occurredAt: 'occurred_at' },
  columnsSchema: z.strictObject({ occurredAt: epochMs }),
  payload: PAYLOADS.win,
  orderBy: 'occurred_at DESC, id',
};
export class WinRepository extends OwnedPayloadRepository<WinPayload, WinColumns> {}
