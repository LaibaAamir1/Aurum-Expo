import { z } from '@/core/validation/zod';

import type { PayloadTableName } from '../tables';

/**
 * Encrypted payload shapes (validated before encryption and after decryption — D5).
 * Each table keeps every historical version plus an upgrade function to the current one.
 */

const id64 = z.string().min(1).max(64);

export const moodPayloadV1 = z.strictObject({
  /** Stable id from the central mood config (Phase 6 adds a refinement against it). */
  moodId: id64,
  intensity: z.number().int().min(1).max(5).optional(),
  tagIds: z.array(id64).max(50),
  note: z.string().max(5000).optional(),
  /** R1: original IANA zone, kept inside the encrypted payload; never changed by edits. */
  recordedTzName: z.string().min(1).max(64),
});
export type MoodPayload = z.infer<typeof moodPayloadV1>;

export const journalPayloadV1 = z.strictObject({
  title: z.string().max(200),
  body: z.string().min(1).max(100_000),
});
export type JournalPayload = z.infer<typeof journalPayloadV1>;

export const timeCapsulePayloadV1 = z.strictObject({
  title: z.string().min(1).max(200),
  message: z.string().min(1).max(20_000),
});
export type TimeCapsulePayload = z.infer<typeof timeCapsulePayloadV1>;

export const trustedContactPayloadV1 = z.strictObject({
  name: z.string().trim().min(1).max(100),
  phone: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[+0-9 ()-]+$/),
  relationship: z.string().max(60).optional(),
});
export type TrustedContactPayload = z.infer<typeof trustedContactPayloadV1>;

export const winPayloadV1 = z.strictObject({
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
});
export type WinPayload = z.infer<typeof winPayloadV1>;

const weatherCode = z.number().int().min(0).max(999);
export const weatherSnapshotV1 = z.strictObject({
  provider: z.literal('open-meteo'),
  location: z.strictObject({
    label: z.string().max(120).optional(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  current: z.strictObject({
    temperatureC: z.number(),
    apparentTemperatureC: z.number(),
    weatherCode,
    humidityPct: z.number().min(0).max(100),
    windSpeedKmh: z.number().min(0),
  }),
  hourly: z
    .array(
      z.strictObject({
        time: z.number().int().positive(),
        temperatureC: z.number(),
        weatherCode,
        precipitationProbabilityPct: z.number().min(0).max(100).optional(),
      }),
    )
    .max(48),
  daily: z
    .array(
      z.strictObject({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        minC: z.number(),
        maxC: z.number(),
        weatherCode,
      }),
    )
    .max(16),
});
export type WeatherSnapshot = z.infer<typeof weatherSnapshotV1>;

export type PayloadSpec<P> = {
  table: PayloadTableName;
  currentVersion: number;
  /** Schema for every version that may exist on disk. */
  schemas: Readonly<Record<number, z.ZodType>>;
  /** Upgrade a validated older payload to the current shape. */
  upgrade: (fromVersion: number, value: unknown) => P;
};

const identity = <P>(_: number, v: unknown) => v as P;

export const PAYLOADS = {
  mood_entry: { table: 'mood_entry', currentVersion: 1, schemas: { 1: moodPayloadV1 }, upgrade: identity<MoodPayload> },
  journal_entry: {
    table: 'journal_entry',
    currentVersion: 1,
    schemas: { 1: journalPayloadV1 },
    upgrade: identity<JournalPayload>,
  },
  time_capsule: {
    table: 'time_capsule',
    currentVersion: 1,
    schemas: { 1: timeCapsulePayloadV1 },
    upgrade: identity<TimeCapsulePayload>,
  },
  trusted_contact: {
    table: 'trusted_contact',
    currentVersion: 1,
    schemas: { 1: trustedContactPayloadV1 },
    upgrade: identity<TrustedContactPayload>,
  },
  win: { table: 'win', currentVersion: 1, schemas: { 1: winPayloadV1 }, upgrade: identity<WinPayload> },
  weather_cache: {
    table: 'weather_cache',
    currentVersion: 1,
    schemas: { 1: weatherSnapshotV1 },
    upgrade: identity<WeatherSnapshot>,
  },
} as const satisfies Record<PayloadTableName, PayloadSpec<unknown>>;
