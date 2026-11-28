/** All tables in schema v1. Profile-owned tables carry `profile_id` → profiles(id) ON DELETE CASCADE. */
export const PROFILE_OWNED_PAYLOAD_TABLES = [
  'mood_entry',
  'journal_entry',
  'time_capsule',
  'trusted_contact',
  'win',
] as const;

export const TABLES = [
  'profiles',
  ...PROFILE_OWNED_PAYLOAD_TABLES,
  'weather_cache',
  'challenge_level',
  'challenge',
  'challenge_completion',
  'profile_key_wrap',
  'nonce_registry',
  'schema_migrations',
] as const;

export type TableName = (typeof TABLES)[number];
export type PayloadTableName = (typeof PROFILE_OWNED_PAYLOAD_TABLES)[number] | 'weather_cache';

/** Tables whose rows belong to a profile (used by isolation tests and key rotation). */
export const PROFILE_OWNED_TABLES: readonly TableName[] = [
  ...PROFILE_OWNED_PAYLOAD_TABLES,
  'weather_cache',
  'challenge_completion',
  'profile_key_wrap',
  'nonce_registry',
];

/** Shared, read-only catalog (no personal data). */
export const CATALOG_TABLES: readonly TableName[] = ['challenge_level', 'challenge'];
