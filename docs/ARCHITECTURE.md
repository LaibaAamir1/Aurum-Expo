# Aurum — Architecture

New application built from scratch (React Native + Expo SDK 58 + TypeScript).
The legacy project at `D:\RN\Aurum` is **off-limits** and is not used as a reference.

| Phase | Status |
|---|---|
| 1 Architecture | Approved 2026-11-26 |
| 2 Expo foundation | Accepted (subject to device testing) |
| 3 Database foundation | Implemented 2026-11-27 — on-device self-test still pending |
| Core milestone (security, auth, profiles, mood, camera, weather, journal, capsules, wins, challenges) | Implemented 2026-11-29 — not yet verified on a physical phone |
| Trusted Circle | Blocked: needs the owner's Firebase project |
| Branding / onboarding art | Placeholders until assets arrive in `branding/` |

Native Keystore module: `modules/aurum-keystore` (Kotlin, local Expo module). Auth service:
`src/core/auth/authService.ts`. Session (key held only in the codec, revocable scope):
`src/core/session/SessionProvider.tsx`. Migration 0001 was amended under D10 (lockout counters added
to `profiles`) — allowed because no real user data exists yet.

---

## 1. Fixed decisions

- **Encryption:** **AES-128-GCM** for every encrypted payload and key wrap, with a **separate random 128-bit data key (DEK) per profile**. This replaces the "AES-256" wording of the Phase 1 draft. Mandatory; do not change.
- **AAD** binds every ciphertext to `profileId | table | rowId | payloadVersion`.
- **Nonces:** fresh 96-bit CSPRNG nonce on every encryption (inserts, updates, re-wraps), and every payload nonce is recorded in `nonce_registry` **in the same transaction** as its payload write. A repeated nonce aborts the transaction.
- **Profiles** table is named `profiles`; every profile-owned table has `profile_id → profiles(id) ON DELETE CASCADE`.
- **Recovery code** is optional, shown **once** with a Copy action and advice to store it outside the app; users are warned it **cannot recover data after uninstalling or changing devices**. Never stored in plaintext.
- **Camera mood flow** states plainly that the camera **does not detect emotions yet**; the user must manually select and confirm the mood after capture.
- **SQLCipher**: compatible (SDK 58, dev build only) but **not enabled** (see §7).
- **K1 = A:** custom Aurum Android Keystore module (Phase 4). **K2:** device must be unlocked to use the profile's device key. **T1/Q1:** as below.

## 2. Authentication and biometrics — identity rules

- **The profile's PIN/passcode is the primary identity check.** It is profile-specific and always available.
- **Fingerprint is an optional convenience unlock only, and is never proof of who is using the phone.**
  Android's biometric system answers "an enrolled biometric on this device matched"; it **cannot tell which enrolled person** it was. If several people have fingerprints enrolled in Android settings, *any* of them can pass the prompt for *any* profile that has fingerprint unlock enabled.
- Android's prompt accepts any **Class 3 (strong)** biometric. On some phones that includes face unlock. Aurum shows/labels **fingerprint** only, but **does not claim fingerprint-only enforcement**.
- Consequences built into the design (Phase 4/5):
  - Fingerprint unlock is **off by default**, enabled per profile only after a successful PIN unlock, with a warning: *"Anyone whose fingerprint (or strong face unlock) is registered on this phone can open this profile with it. Use only on a phone that only you can unlock biometrically."*
  - Security-sensitive actions always require the **PIN**, never biometrics: changing PIN, enabling biometrics, viewing/creating a recovery code, deleting the profile, data-key rotation.
  - The biometric Keystore key is created with `setInvalidatedByBiometricEnrollment(true)`: enrolling a new biometric invalidates fingerprint unlock for every profile; the PIN is required to re-enable it.
  - Biometric failure/cancel/lockout always falls back to the PIN.

## 3. Key hierarchy (K1 = A, implemented in Phase 4)

| Key | Where | Purpose |
|---|---|---|
| DEK (128-bit, random) | never stored unwrapped; memory only while unlocked | AES-128-GCM payload encryption |
| `aurum.p.<id>.dev` — Android Keystore AES-128-GCM, non-exportable, StrongBox if available else TEE, `setUnlockedDeviceRequired(true)` | secure hardware | outer seal for PIN + recovery wraps |
| `aurum.p.<id>.bio` — Keystore AES-128-GCM, auth-required per use (BIOMETRIC_STRONG), invalidated by enrollment | secure hardware | biometric wrap |
| KEK_pin = scrypt(PIN, `pin_kdf_salt`, dkLen 16) | derived in memory | inner layer of PIN wrap |
| K_rec = HKDF-SHA256(128-bit code, `recovery_salt`, `aurum-recovery|<id>`, 16) | derived in memory | inner layer of recovery wrap |

Wraps live in `profile_key_wrap` (encrypted blobs only):
`pin = Keystore(dev, AES128GCM(KEK_pin, DEK))`, `recovery = Keystore(dev, AES128GCM(K_rec, DEK))`, `biometric = Keystore(bio, DEK)`.

**Profile deletion = cryptographic erasure:** destroy `aurum.p.<id>.dev` and `.bio` in Keystore, **verify they are gone**, then delete wraps + data (cascade) and checkpoint the WAL. Every remaining copy of the profile's data (DB file, WAL, backups, quarantine, flash remnants) needs those keys to open. Limits: apps cannot request Keystore *rollback resistance*; JS memory cannot be guaranteed wiped; no claim of physical flash erasure; devices without secure hardware get weaker guarantees (warned).

## 4. Data layer (Phase 3 — implemented)

- `expo-sqlite` 58 (SQLite 3.53.3 on device). Two connections: **write** (serialized, explicit `BEGIN IMMEDIATE`) and **read** (`useNewConnection`, WAL, committed snapshot only). `withTransactionAsync` / `withExclusiveTransactionAsync` are not used (not exclusive / FK pragmas cannot be enabled inside a transaction — verified).
- Every connection: `foreign_keys=ON`, `journal_mode=WAL`, `synchronous=FULL`, `secure_delete=ON`, `busy_timeout=5000`, `trusted_schema=OFF` — read back and verified.
- Schema v1 (`src/core/db/migrations/0001_initial.ts`): `profiles`, `mood_entry`, `journal_entry`, `time_capsule`, `trusted_contact`, `win`, `weather_cache`, `challenge_level`, `challenge` (catalog, **empty**), `challenge_completion`, `profile_key_wrap`, `nonce_registry`, `schema_migrations`. STRICT tables, UUID ids, CHECK constraints, indexes per plan.
- Profile names: 1–40 trimmed characters (code points), unique ignoring case for **all scripts** via a normalized `display_name_key` (SQLite NOCASE is ASCII-only).
- Migrations: forward-only, one transaction each, `foreign_key_check`, SHA-256 checksums, refusal of newer databases. Before migrating a database that has profiles: **verified backup** (VACUUM INTO → full checks on a working copy → SHA-256 manifest); blocked with no bypass if storage is insufficient; older backups pruned only after a newer verified backup + successful migration + integrity checks.
- Repositories (`src/core/db/repositories`): profile-scoped CRUD for every table, Zod 4 (`jitless`) validation before encryption and after decryption, exactly-one-row updates/deletes, identical `NotFoundError` for missing vs. foreign rows. **Not wired to any screen.**
- `ProfileScope`: branded, revocable; only the session module (Phase 5) and tests can create one (ESLint-enforced). Revoked scopes make every call throw `SessionEndedError`; in-flight reads are discarded.
- Live updates: one change event per **committed** transaction, none on rollback; `useLiveQuery` re-runs only for its tables and profile, unsubscribes on unmount.
- Mood time editing: wall-clock time interpreted in the entry's **original IANA zone** (stored inside the encrypted payload); zone name never changed; DST gap rejected, overlap → earlier instant (T1); rule `recorded_at <= now + 5 min` (R6).
- Corruption: freeze (no closing connections) → hash-bracketed byte copy of db/-wal/-shm into `quarantine/` (consistency proof: before == after == copy) → recovery screen: Check again / Restore validated backup / Reset (type RESET + final confirmation). Original never modified; switching database happens at next cold start via `db-active.json` (Q1).
- Test-only code (`src/core/db/testing/**`, plaintext codec format 0) is excluded from app bundles by ESLint, Metro `blockList`, runtime format-0 rejection, and `npm run verify:bundle`.

## 5. Multi-profile acceptance criteria (mandatory)

| # | Criterion | Where verified | Status |
|---|---|---|---|
| MP1 | Multiple independent local profiles, no arbitrary limit | `isolation.test.ts` | ✅ Jest (Phase 3) |
| MP2 | Each profile has its own PIN, salts and random 128-bit AES key | schema + Phase 4 | ⏳ schema ready; keys Phase 4 |
| MP3 | A profile can never read, modify or delete another profile's records (DB layer, not UI) | `isolation.test.ts` | ✅ Jest |
| MP4 | Another profile's ciphertext cannot be decrypted even if a query bug exposed it (AAD) | `isolation.test.ts` (test codec); Phase 4 with AES | ✅ binding / ⏳ real cipher |
| MP5 | Inserts always belong to the active profile; `profile_id` never taken from input | `isolation.test.ts` | ✅ Jest |
| MP6 | Logout / lock / switch revokes the session; later calls fail; in-flight reads discarded | `isolation.test.ts`; UI in Phase 5 | ✅ data layer / ⏳ UI |
| MP7 | Profile switching resets displayed data; no cross-profile leakage in live queries | `useLiveQuery.test.tsx`; Phase 5 | ✅ hook / ⏳ UI |
| MP8 | Deletion = cryptographic erasure, keys destroyed + verified before data deletion, cascade only that profile, resumable | `isolation.test.ts` (fake eraser); Phase 4 Keystore | ✅ flow / ⏳ Keystore |
| MP9 | Immediate UI updates after commits, none after rollback | `database.test.ts`, `useLiveQuery.test.tsx` | ✅ Jest |
| MP10 | PIN is primary identity; biometrics optional convenience, limitations disclosed | §2; Phase 4/5 | ⏳ |
| MP11 | Profile picker exposes only non-secret fields; profiles pending deletion invisible | `isolation.test.ts` | ✅ Jest |
| MP12 | Automated tests for all of the above, on Jest and on the Android dev build | Jest ✅; on-device self-test | ⏳ device |

## 6. Known limitations (documented, not hidden)

- Deleting a single entry removes it from the live database, but a pre-migration **backup** may still contain its ciphertext, decryptable with the profile's current key until a key rotation or profile deletion.
- The device clock can be changed by the user (affects R6 and capsule unlock).
- When Android ends the process, expo-sqlite may close connections and SQLite may checkpoint the WAL into a frozen original; the sealed quarantine master is the authoritative preserved copy.
- Plaintext metadata (timestamps, offsets, `source`, sort order, display names) is visible to anyone who extracts the database file; content is encrypted.

## 7. SQLCipher — compatibility check (2026-11-26)

Compatible with SDK 58 via the `expo-sqlite` plugin option `useSQLCipher` (Android/iOS; **not Expo Go**). Not enabled: it would need a device-level key (no per-profile isolation), fails silently if the binary lacks SQLCipher, requires the key on every connection, and adds migration/APK cost. The connection layer (`configureConnection`) is the single place to add it before production if wanted.
