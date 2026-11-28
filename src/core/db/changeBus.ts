import type { TableName } from './tables';

export type ChangeOp = 'insert' | 'update' | 'delete';

export type TableChange = {
  table: TableName;
  ops: ChangeOp[];
  /** Profiles whose rows changed. `null` = not profile-owned (catalog, schema). */
  profileIds: (string | null)[];
};

export type ChangeEvent =
  | { kind: 'commit'; txId: number; changes: TableChange[] }
  /** Schema changed (migrations): every live query re-runs. */
  | { kind: 'schema' };

export type ChangeListener = (event: ChangeEvent) => void;

/**
 * In-process change notifications. Database.write() emits exactly one `commit`
 * event per successfully committed transaction and nothing for rolled-back ones.
 */
export class ChangeBus {
  private readonly listeners = new Set<ChangeListener>();
  private failures = 0;

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  /** Number of listener exceptions swallowed (isolated). Exposed for tests/diagnostics. */
  get listenerFailures(): number {
    return this.failures;
  }

  emit(event: ChangeEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // One failing screen must never break other listeners or the committed write.
        this.failures++;
      }
    }
  }
}

/** Collects changes during one transaction; merged into a single event on commit. */
export class ChangeCollector {
  private readonly byTable = new Map<TableName, { ops: Set<ChangeOp>; profiles: Set<string | null> }>();

  touch(table: TableName, op: ChangeOp, profileId: string | null): void {
    let entry = this.byTable.get(table);
    if (!entry) {
      entry = { ops: new Set(), profiles: new Set() };
      this.byTable.set(table, entry);
    }
    entry.ops.add(op);
    entry.profiles.add(profileId);
  }

  get isEmpty(): boolean {
    return this.byTable.size === 0;
  }

  toChanges(): TableChange[] {
    return [...this.byTable.entries()].map(([table, v]) => ({
      table,
      ops: [...v.ops],
      profileIds: [...v.profiles],
    }));
  }
}
