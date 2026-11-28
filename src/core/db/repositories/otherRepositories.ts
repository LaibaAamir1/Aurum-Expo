import { utf8Decode, utf8Encode } from '@/core/encoding/utf8';

import { buildAad, ENVELOPE } from '../codec';
import type { Database, WriteTx } from '../database';
import { NotFoundError, PayloadError, ValidationError } from '../errors';
import { PAYLOADS, type WeatherSnapshot } from '../schemas/payloads';
import { inRead, inWrite, type RepoContext } from './context';
import { registerNonce, zodIssues } from './payloadCrypto';

// ---------- weather_cache (one row per profile; primary key = profile_id) ----------
export type WeatherCacheRecord = { profileId: string; fetchedAt: number; updatedAt: number; snapshot: WeatherSnapshot };

type WeatherRow = { profile_id: string; fetched_at: number; payload: Uint8Array; payload_version: number; updated_at: number };

export class WeatherCacheRepository {
  constructor(private readonly ctx: RepoContext) {}

  with(tx: WriteTx): WeatherCacheRepository {
    return new WeatherCacheRepository({ ...this.ctx, tx });
  }

  async get(): Promise<WeatherCacheRecord | null> {
    const row = await inRead(this.ctx, (q) =>
      q.get<WeatherRow>('SELECT * FROM weather_cache WHERE profile_id = ?', [this.ctx.scope.profileId]),
    );
    if (!row) return null;
    const scope = this.ctx.scope;
    const spec = PAYLOADS.weather_cache;
    const schema = spec.schemas[row.payload_version as 1];
    if (!schema || row.payload.length < ENVELOPE.MIN_LENGTH || row.payload[0] !== scope.codec.format) {
      throw new PayloadError('weather_cache', scope.profileId, 'format');
    }
    let json: unknown;
    try {
      json = JSON.parse(
        utf8Decode(scope.codec.decode(row.payload, buildAad(scope.profileId, 'weather_cache', scope.profileId, row.payload_version))),
      );
    } catch {
      throw new PayloadError('weather_cache', scope.profileId, 'decode');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new PayloadError('weather_cache', scope.profileId, 'validation');
    return { profileId: row.profile_id, fetchedAt: row.fetched_at, updatedAt: row.updated_at, snapshot: parsed.data };
  }

  async upsert(snapshot: WeatherSnapshot, fetchedAt: number): Promise<void> {
    const scope = this.ctx.scope;
    const spec = PAYLOADS.weather_cache;
    const parsed = spec.schemas[1].safeParse(snapshot);
    if (!parsed.success) throw new ValidationError('weather_cache', zodIssues(parsed.error));
    if (!Number.isInteger(fetchedAt) || fetchedAt <= 0) {
      throw new ValidationError('weather_cache', [{ path: 'fetchedAt', code: 'invalid' }]);
    }
    const envelope = scope.codec.encode(
      utf8Encode(JSON.stringify(parsed.data)),
      buildAad(scope.profileId, 'weather_cache', scope.profileId, spec.currentVersion),
    );
    const now = this.ctx.now();
    await inWrite(this.ctx, async (tx) => {
      await registerNonce(tx, scope, envelope);
      await tx.run(
        `INSERT INTO weather_cache (profile_id, fetched_at, payload, payload_version, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (profile_id) DO UPDATE SET fetched_at = excluded.fetched_at, payload = excluded.payload,
           payload_version = excluded.payload_version, updated_at = excluded.updated_at`,
        [scope.profileId, fetchedAt, envelope, spec.currentVersion, now],
      );
      tx.touch('weather_cache', 'update', scope.profileId);
    });
  }

  async delete(): Promise<void> {
    await inWrite(this.ctx, async (tx) => {
      const r = await tx.run('DELETE FROM weather_cache WHERE profile_id = ?', [this.ctx.scope.profileId]);
      if (r.changes !== 1) throw new NotFoundError('weather_cache');
      tx.touch('weather_cache', 'delete', this.ctx.scope.profileId);
    });
  }
}

// ---------- challenge catalog (shared, read-only; content arrives via migrations — D4) ----------
export type ChallengeLevel = { id: string; levelNumber: number; title: string; description: string };
export type Challenge = { id: string; levelId: string; title: string; description: string; sortOrder: number };

export class ChallengeCatalogRepository {
  constructor(private readonly db: Database) {}

  async listLevels(): Promise<ChallengeLevel[]> {
    const rows = await this.db.read((q) =>
      q.all<{ id: string; level_number: number; title: string; description: string }>(
        'SELECT * FROM challenge_level ORDER BY level_number',
      ),
    );
    return rows.map((r) => ({ id: r.id, levelNumber: r.level_number, title: r.title, description: r.description }));
  }

  async listChallenges(levelId?: string): Promise<Challenge[]> {
    const rows = await this.db.read((q) =>
      levelId
        ? q.all<ChallengeRow>('SELECT * FROM challenge WHERE level_id = ? ORDER BY sort_order', [levelId])
        : q.all<ChallengeRow>(
            'SELECT c.* FROM challenge c JOIN challenge_level l ON l.id = c.level_id ORDER BY l.level_number, c.sort_order',
          ),
    );
    return rows.map((r) => ({ id: r.id, levelId: r.level_id, title: r.title, description: r.description, sortOrder: r.sort_order }));
  }
}
type ChallengeRow = { id: string; level_id: string; title: string; description: string; sort_order: number };

// ---------- challenge_completion (per profile) ----------
export type ChallengeCompletion = { id: string; profileId: string; challengeId: string; completedAt: number; createdAt: number };

export class ChallengeCompletionRepository {
  constructor(private readonly ctx: RepoContext) {}

  with(tx: WriteTx): ChallengeCompletionRepository {
    return new ChallengeCompletionRepository({ ...this.ctx, tx });
  }

  async list(): Promise<ChallengeCompletion[]> {
    const rows = await inRead(this.ctx, (q) =>
      q.all<{ id: string; profile_id: string; challenge_id: string; completed_at: number; created_at: number }>(
        'SELECT * FROM challenge_completion WHERE profile_id = ? ORDER BY completed_at',
        [this.ctx.scope.profileId],
      ),
    );
    return rows.map((r) => ({
      id: r.id,
      profileId: r.profile_id,
      challengeId: r.challenge_id,
      completedAt: r.completed_at,
      createdAt: r.created_at,
    }));
  }

  async isCompleted(challengeId: string): Promise<boolean> {
    const row = await inRead(this.ctx, (q) =>
      q.get<{ n: number }>('SELECT count(*) AS n FROM challenge_completion WHERE profile_id = ? AND challenge_id = ?', [
        this.ctx.scope.profileId,
        challengeId,
      ]),
    );
    return (row?.n ?? 0) > 0;
  }

  /** Each challenge once per profile (UNIQUE) — a second completion raises ConstraintError. */
  async complete(challengeId: string, completedAt: number): Promise<ChallengeCompletion> {
    if (!Number.isInteger(completedAt) || completedAt <= 0) {
      throw new ValidationError('challenge_completion', [{ path: 'completedAt', code: 'invalid' }]);
    }
    const id = this.ctx.newId();
    const now = this.ctx.now();
    await inWrite(this.ctx, async (tx) => {
      await tx.run(
        'INSERT INTO challenge_completion (id, profile_id, challenge_id, completed_at, created_at) VALUES (?, ?, ?, ?, ?)',
        [id, this.ctx.scope.profileId, challengeId, completedAt, now],
      );
      tx.touch('challenge_completion', 'insert', this.ctx.scope.profileId);
    });
    return { id, profileId: this.ctx.scope.profileId, challengeId, completedAt, createdAt: now };
  }

  async remove(challengeId: string): Promise<void> {
    await inWrite(this.ctx, async (tx) => {
      const r = await tx.run('DELETE FROM challenge_completion WHERE profile_id = ? AND challenge_id = ?', [
        this.ctx.scope.profileId,
        challengeId,
      ]);
      if (r.changes !== 1) throw new NotFoundError('challenge_completion');
      tx.touch('challenge_completion', 'delete', this.ctx.scope.profileId);
    });
  }
}
