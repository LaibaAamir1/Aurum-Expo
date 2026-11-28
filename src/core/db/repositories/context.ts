import type { Database, Queryable, WriteTx } from '../database';
import { SessionEndedError } from '../errors';
import type { ProfileScope } from '../scope';

export type RepoContext = {
  db: Database;
  scope: ProfileScope;
  /** When set, all operations join this transaction (multi-repository atomic writes). */
  tx?: WriteTx;
  now: () => number;
  /** UUID v4 generator (expo-crypto randomUUID in the app; node:crypto in tests). */
  newId: () => string;
};

/** Run a write inside the caller's transaction, or a new one. Scope is checked before and inside. */
export async function inWrite<T>(ctx: RepoContext, fn: (tx: WriteTx) => Promise<T>): Promise<T> {
  ctx.scope.assertActive();
  if (ctx.tx) return fn(ctx.tx);
  return ctx.db.write(async (tx) => {
    ctx.scope.assertActive();
    return fn(tx);
  });
}

/**
 * Run a read. If the scope is revoked while the read is in flight, the result is
 * discarded (SessionEndedError) so data never reaches a newer session.
 */
export async function inRead<T>(ctx: RepoContext, fn: (q: Queryable) => Promise<T>): Promise<T> {
  ctx.scope.assertActive();
  const result = ctx.tx ? await fn(ctx.tx) : await ctx.db.read(fn);
  if (ctx.scope.isRevoked) throw new SessionEndedError();
  return result;
}
