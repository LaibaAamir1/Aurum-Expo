import type { Migration } from './types';

/**
 * Schema v1 (Phase 3 plan rev. 3). Pre-release policy D10: this migration may still be
 * amended until the owner declares real data exists; after that it is frozen (checksum).
 *
 * Conventions: STRICT tables, UUID v4 TEXT ids, INTEGER ms UTC timestamps,
 * encrypted `payload` BLOB = [format 1B][nonce 12B][ciphertext][tag 16B] (≥ 29 bytes).
 */
const sql = `
CREATE TABLE schema_migrations (
  version    INTEGER PRIMARY KEY NOT NULL CHECK (version > 0),
  name       TEXT    NOT NULL,
  checksum   TEXT    NOT NULL CHECK (length(checksum) = 64),
  applied_at INTEGER NOT NULL CHECK (applied_at > 0)
) STRICT;

CREATE TABLE profiles (
  id                  TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  display_name        TEXT    NOT NULL
                      CHECK (display_name = trim(display_name) AND length(display_name) BETWEEN 1 AND 40),
  display_name_key    TEXT    NOT NULL UNIQUE CHECK (length(display_name_key) BETWEEN 1 AND 160),
  pin_kdf_salt        BLOB    NOT NULL CHECK (length(pin_kdf_salt) = 16),
  pin_kdf_params      TEXT    NOT NULL CHECK (json_valid(pin_kdf_params)),
  recovery_salt       BLOB    NULL     CHECK (recovery_salt IS NULL OR length(recovery_salt) = 16),
  recovery_enabled    INTEGER NOT NULL DEFAULT 0 CHECK (recovery_enabled IN (0, 1)),
  biometric_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (biometric_enabled IN (0, 1)),
  key_version         INTEGER NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  deletion_pending_at INTEGER NULL     CHECK (deletion_pending_at IS NULL OR deletion_pending_at >= created_at),
  -- Per-profile brute-force protection (app-enforced lockout; never wipes data)
  failed_pin_attempts      INTEGER NOT NULL DEFAULT 0 CHECK (failed_pin_attempts >= 0),
  pin_locked_until         INTEGER NULL,
  failed_recovery_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_recovery_attempts >= 0),
  recovery_locked_until    INTEGER NULL,
  created_at          INTEGER NOT NULL CHECK (created_at > 0),
  updated_at          INTEGER NOT NULL CHECK (updated_at >= created_at),
  last_unlock_at      INTEGER NULL     CHECK (last_unlock_at IS NULL OR last_unlock_at >= created_at),
  CHECK (recovery_enabled = 0 OR recovery_salt IS NOT NULL)
) STRICT;

CREATE TABLE mood_entry (
  id                     TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  profile_id             TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  recorded_at            INTEGER NOT NULL CHECK (recorded_at > 0),
  recorded_tz_offset_min INTEGER NOT NULL CHECK (recorded_tz_offset_min BETWEEN -840 AND 840),
  source                 TEXT    NOT NULL CHECK (source IN ('manual', 'camera')),
  payload                BLOB    NOT NULL CHECK (length(payload) >= 29),
  payload_version        INTEGER NOT NULL CHECK (payload_version >= 1),
  created_at             INTEGER NOT NULL CHECK (created_at > 0),
  updated_at             INTEGER NOT NULL CHECK (updated_at >= created_at),
  UNIQUE (profile_id, id)
) STRICT;
CREATE INDEX idx_mood_entry_profile_recorded ON mood_entry (profile_id, recorded_at DESC);

CREATE TABLE journal_entry (
  id              TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  profile_id      TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  payload         BLOB    NOT NULL CHECK (length(payload) >= 29),
  payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
  created_at      INTEGER NOT NULL CHECK (created_at > 0),
  updated_at      INTEGER NOT NULL CHECK (updated_at >= created_at),
  UNIQUE (profile_id, id)
) STRICT;
CREATE INDEX idx_journal_entry_profile_created ON journal_entry (profile_id, created_at DESC);

CREATE TABLE time_capsule (
  id              TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  profile_id      TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  unlock_at       INTEGER NOT NULL,
  opened_at       INTEGER NULL,
  payload         BLOB    NOT NULL CHECK (length(payload) >= 29),
  payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
  created_at      INTEGER NOT NULL CHECK (created_at > 0),
  updated_at      INTEGER NOT NULL CHECK (updated_at >= created_at),
  CHECK (unlock_at > created_at),
  CHECK (opened_at IS NULL OR opened_at >= unlock_at),
  UNIQUE (profile_id, id)
) STRICT;
CREATE INDEX idx_time_capsule_profile_unlock ON time_capsule (profile_id, unlock_at);

CREATE TABLE trusted_contact (
  id              TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  profile_id      TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  sort_order      INTEGER NOT NULL CHECK (sort_order >= 0),
  payload         BLOB    NOT NULL CHECK (length(payload) >= 29),
  payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
  created_at      INTEGER NOT NULL CHECK (created_at > 0),
  updated_at      INTEGER NOT NULL CHECK (updated_at >= created_at),
  UNIQUE (profile_id, id)
) STRICT;
CREATE INDEX idx_trusted_contact_profile_order ON trusted_contact (profile_id, sort_order);

CREATE TABLE win (
  id              TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  profile_id      TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  occurred_at     INTEGER NOT NULL CHECK (occurred_at > 0),
  payload         BLOB    NOT NULL CHECK (length(payload) >= 29),
  payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
  created_at      INTEGER NOT NULL CHECK (created_at > 0),
  updated_at      INTEGER NOT NULL CHECK (updated_at >= created_at),
  UNIQUE (profile_id, id)
) STRICT;
CREATE INDEX idx_win_profile_occurred ON win (profile_id, occurred_at DESC);

CREATE TABLE weather_cache (
  profile_id      TEXT    PRIMARY KEY NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  fetched_at      INTEGER NOT NULL CHECK (fetched_at > 0),
  payload         BLOB    NOT NULL CHECK (length(payload) >= 29),
  payload_version INTEGER NOT NULL CHECK (payload_version >= 1),
  updated_at      INTEGER NOT NULL CHECK (updated_at > 0)
) STRICT;

-- Shared read-only catalog. Intentionally empty in v1 (D4: no invented content).
CREATE TABLE challenge_level (
  id           TEXT    PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  level_number INTEGER NOT NULL UNIQUE CHECK (level_number > 0),
  title        TEXT    NOT NULL CHECK (length(title) > 0),
  description  TEXT    NOT NULL
) STRICT;

CREATE TABLE challenge (
  id          TEXT    PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  level_id    TEXT    NOT NULL REFERENCES challenge_level(id) ON DELETE RESTRICT,
  title       TEXT    NOT NULL CHECK (length(title) > 0),
  description TEXT    NOT NULL,
  sort_order  INTEGER NOT NULL CHECK (sort_order >= 0),
  UNIQUE (level_id, sort_order)
) STRICT;

CREATE TABLE challenge_completion (
  id           TEXT    PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  profile_id   TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  challenge_id TEXT    NOT NULL REFERENCES challenge(id) ON DELETE RESTRICT,
  completed_at INTEGER NOT NULL CHECK (completed_at > 0),
  created_at   INTEGER NOT NULL CHECK (created_at > 0),
  UNIQUE (profile_id, challenge_id)
) STRICT;
CREATE INDEX idx_challenge_completion_challenge ON challenge_completion (challenge_id);

-- K1 = A: wrapped (encrypted) copies of each profile's 128-bit data key. Never plaintext keys.
-- Each blob is sealed by a per-profile Android Keystore key (Phase 4).
CREATE TABLE profile_key_wrap (
  profile_id     TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind           TEXT    NOT NULL CHECK (kind IN ('pin', 'biometric', 'recovery')),
  key_version    INTEGER NOT NULL CHECK (key_version >= 1),
  keystore_alias TEXT    NOT NULL CHECK (length(keystore_alias) BETWEEN 1 AND 128),
  wrapped        BLOB    NOT NULL CHECK (length(wrapped) >= 28),
  created_at     INTEGER NOT NULL CHECK (created_at > 0),
  PRIMARY KEY (profile_id, kind)
) STRICT;

-- R2: every payload nonce, inserted in the same transaction as its payload write.
CREATE TABLE nonce_registry (
  profile_id  TEXT    NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  nonce       BLOB    NOT NULL CHECK (length(nonce) = 12),
  PRIMARY KEY (profile_id, key_version, nonce)
) STRICT, WITHOUT ROWID;
`;

export const migration0001: Migration = { version: 1, name: 'initial', sql };
