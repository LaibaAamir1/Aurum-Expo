import type { z } from '@/core/validation/zod';

import type { Queryable, WriteTx } from '../database';
import type { SqlValue } from '../driver';
import { NotFoundError, PayloadError, ValidationError } from '../errors';
import type { PayloadSpec } from '../schemas/payloads';
import type { PROFILE_OWNED_PAYLOAD_TABLES } from '../tables';
import { inRead, inWrite, type RepoContext } from './context';
import { decodePayload, encodePayload, registerNonce, zodIssues } from './payloadCrypto';

export type OwnedPayloadTable = (typeof PROFILE_OWNED_PAYLOAD_TABLES)[number];

type ColumnValue = string | number | null;

export type OwnedRecord<P, C> = {
  id: string;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  payloadVersion: number;
  payload: P;
} & C;

export type OwnedTableDef<P, C extends Record<string, ColumnValue>> = {
  table: OwnedPayloadTable;
  /** camelCase field → snake_case column (static identifiers, never user input). */
  columns: { readonly [K in keyof C]: string };
  /** Validates plaintext columns on write and when read back (corruption detection). */
  columnsSchema: z.ZodType<C>;
  payload: PayloadSpec<P>;
  /** Static ORDER BY clause. */
  orderBy: string;
  /** Cross-field business validation; throw ValidationError. */
  validateWrite?: (record: { columns: C; payload: P; createdAt: number }, now: number) => void;
};

type Row = {
  id: string;
  profile_id: string;
  payload: Uint8Array;
  payload_version: number;
  created_at: number;
  updated_at: number;
  [column: string]: SqlValue;
};

export type ListResult<R> = {
  items: R[];
  /** Rows that failed decryption/validation: skipped, reported, never crash a screen (§9.6). */
  unreadable: { id: string; reason: PayloadError['reason'] }[];
};

/**
 * Generic CRUD for a profile-owned, payload-carrying table.
 * Every statement is filtered by `profile_id = scope.profileId`; the profile id is
 * never taken from caller input. UPDATE/DELETE must affect exactly one row, otherwise
 * NotFoundError (identical for "missing" and "another profile's").
 */
export class OwnedPayloadRepository<P, C extends Record<string, ColumnValue>> {
  constructor(
    protected readonly def: OwnedTableDef<P, C>,
    protected readonly ctx: RepoContext,
  ) {}

  /** Same repository bound to an existing transaction. */
  with(tx: WriteTx): this {
    const Ctor = this.constructor as new (def: OwnedTableDef<P, C>, ctx: RepoContext) => this;
    return new Ctor(this.def, { ...this.ctx, tx });
  }

  get table(): OwnedPayloadTable {
    return this.def.table;
  }

  async getById(id: string): Promise<OwnedRecord<P, C> | null> {
    const row = await inRead(this.ctx, (q) =>
      q.get<Row>(`SELECT * FROM ${this.def.table} WHERE profile_id = ? AND id = ?`, [this.ctx.scope.profileId, id]),
    );
    return row ? this.decodeRow(row) : null;
  }

  async list(options: { limit?: number; offset?: number } = {}): Promise<ListResult<OwnedRecord<P, C>>> {
    return this.selectOwned('1 = 1', [], options);
  }

  async count(): Promise<number> {
    const row = await inRead(this.ctx, (q) =>
      q.get<{ n: number }>(`SELECT count(*) AS n FROM ${this.def.table} WHERE profile_id = ?`, [
        this.ctx.scope.profileId,
      ]),
    );
    return row?.n ?? 0;
  }

  async insert(input: C & { payload: P }): Promise<OwnedRecord<P, C>> {
    const columns = this.parseColumns(input);
    const id = this.ctx.newId();
    const now = this.ctx.now();
    const { envelope, version, payload } = encodePayload(this.ctx.scope, this.def.payload, id, input.payload);
    this.def.validateWrite?.({ columns, payload, createdAt: now }, now);
    const names = Object.values(this.def.columns) as string[];
    const values = Object.keys(this.def.columns).map((k) => columns[k as keyof C] as ColumnValue);
    const sql =
      `INSERT INTO ${this.def.table} (id, profile_id, ${names.map((n) => `${n}, `).join('')}payload, payload_version, created_at, updated_at) ` +
      `VALUES (?, ?, ${names.map(() => '?, ').join('')}?, ?, ?, ?)`;
    await inWrite(this.ctx, async (tx) => {
      await registerNonce(tx, this.ctx.scope, envelope);
      await tx.run(sql, [id, this.ctx.scope.profileId, ...values, envelope, version, now, now]);
      tx.touch(this.def.table, 'insert', this.ctx.scope.profileId);
    });
    return { id, profileId: this.ctx.scope.profileId, createdAt: now, updatedAt: now, payloadVersion: version, payload, ...columns };
  }

  /** Partial update. A new payload is always re-encrypted with a fresh nonce. */
  async update(id: string, patch: Partial<C> & { payload?: P }): Promise<OwnedRecord<P, C>> {
    return inWrite(this.ctx, async (tx) => {
      const row = await tx.get<Row>(`SELECT * FROM ${this.def.table} WHERE profile_id = ? AND id = ?`, [
        this.ctx.scope.profileId,
        id,
      ]);
      if (!row) throw new NotFoundError(this.def.table);
      const existing = this.decodeRow(row);
      const merged: Record<string, unknown> = {};
      for (const k of Object.keys(this.def.columns)) {
        merged[k] = k in patch ? (patch as Record<string, unknown>)[k] : (existing as Record<string, unknown>)[k];
      }
      const columns = this.parseColumns(merged);
      const now = this.ctx.now();

      let envelope = row.payload;
      let version = row.payload_version;
      let payload = existing.payload;
      if (patch.payload !== undefined) {
        const enc = encodePayload(this.ctx.scope, this.def.payload, id, patch.payload);
        envelope = enc.envelope;
        version = enc.version;
        payload = enc.payload;
        await registerNonce(tx, this.ctx.scope, envelope);
      }
      this.def.validateWrite?.({ columns, payload, createdAt: existing.createdAt }, now);

      const names = Object.values(this.def.columns) as string[];
      const values = Object.keys(this.def.columns).map((k) => columns[k as keyof C] as ColumnValue);
      const result = await tx.run(
        `UPDATE ${this.def.table} SET ${names.map((n) => `${n} = ?, `).join('')}payload = ?, payload_version = ?, updated_at = ? ` +
          `WHERE id = ? AND profile_id = ?`,
        [...values, envelope, version, Math.max(now, existing.createdAt), id, this.ctx.scope.profileId],
      );
      if (result.changes !== 1) throw new NotFoundError(this.def.table);
      tx.touch(this.def.table, 'update', this.ctx.scope.profileId);
      return { ...existing, ...columns, payload, payloadVersion: version, updatedAt: Math.max(now, existing.createdAt) };
    });
  }

  async delete(id: string): Promise<void> {
    await inWrite(this.ctx, async (tx) => {
      const result = await tx.run(`DELETE FROM ${this.def.table} WHERE id = ? AND profile_id = ?`, [
        id,
        this.ctx.scope.profileId,
      ]);
      if (result.changes !== 1) throw new NotFoundError(this.def.table);
      tx.touch(this.def.table, 'delete', this.ctx.scope.profileId);
    });
  }

  /**
   * Custom filtered query. `where` is a static SQL fragment written in this codebase;
   * it is always wrapped as `profile_id = ? AND (where)`.
   */
  protected async selectOwned(
    where: string,
    params: SqlValue[],
    options: { limit?: number; offset?: number; orderBy?: string } = {},
  ): Promise<ListResult<OwnedRecord<P, C>>> {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 100), 1), 1000);
    const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
    const rows = await inRead(this.ctx, (q: Queryable) =>
      q.all<Row>(
        `SELECT * FROM ${this.def.table} WHERE profile_id = ? AND (${where}) ORDER BY ${options.orderBy ?? this.def.orderBy} LIMIT ? OFFSET ?`,
        [this.ctx.scope.profileId, ...params, limit, offset],
      ),
    );
    const items: OwnedRecord<P, C>[] = [];
    const unreadable: ListResult<OwnedRecord<P, C>>['unreadable'] = [];
    for (const row of rows) {
      try {
        items.push(this.decodeRow(row));
      } catch (e) {
        if (e instanceof PayloadError) unreadable.push({ id: row.id, reason: e.reason });
        else throw e;
      }
    }
    return { items, unreadable };
  }

  protected parseColumns(input: Record<string, unknown>): C {
    const picked: Record<string, unknown> = {};
    for (const k of Object.keys(this.def.columns)) picked[k] = input[k];
    const parsed = this.def.columnsSchema.safeParse(picked);
    if (!parsed.success) throw new ValidationError(this.def.table, zodIssues(parsed.error));
    return parsed.data;
  }

  protected decodeRow(row: Row): OwnedRecord<P, C> {
    if (row.profile_id !== this.ctx.scope.profileId) throw new NotFoundError(this.def.table);
    const raw: Record<string, unknown> = {};
    for (const [k, column] of Object.entries(this.def.columns) as [string, string][]) raw[k] = row[column];
    const cols = this.def.columnsSchema.safeParse(raw);
    if (!cols.success) throw new PayloadError(this.def.table, row.id, 'validation');
    const payload = decodePayload(this.ctx.scope, this.def.payload, this.def.table, row.id, row.payload, row.payload_version);
    return {
      id: row.id,
      profileId: row.profile_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      payloadVersion: row.payload_version,
      payload,
      ...cols.data,
    };
  }
}
