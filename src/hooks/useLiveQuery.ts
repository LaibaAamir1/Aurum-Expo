import { useEffect, useRef, useState } from 'react';

import type { ChangeBus, ChangeEvent } from '@/core/db/changeBus';
import type { TableName } from '@/core/db/tables';

export type LiveQueryState<T> = {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
};

export type LiveQueryOptions = {
  bus: ChangeBus;
  /** Tables this query reads. */
  tables: readonly TableName[];
  /** Active profile; events for other profiles are ignored. null = not profile-scoped. */
  profileId: string | null;
};

export function eventMatches(event: ChangeEvent, tables: readonly TableName[], profileId: string | null): boolean {
  if (event.kind === 'schema') return true;
  return event.changes.some(
    (c) =>
      tables.includes(c.table) &&
      (profileId === null || c.profileIds.includes(null) || c.profileIds.includes(profileId)),
  );
}

/**
 * Re-runs `query` after every committed transaction that touches one of `tables` for
 * `profileId` (never after rollbacks — the bus only emits on commit). Results live only
 * in component state (never Redux). Unsubscribes on unmount; stale results are dropped;
 * at most one re-run is in flight with one queued.
 *
 * `deps` must change when the query's inputs change (e.g. scope / filters).
 */
export function useLiveQuery<T>(
  query: () => Promise<T>,
  options: LiveQueryOptions,
  deps: readonly unknown[],
): LiveQueryState<T> {
  const [state, setState] = useState<LiveQueryState<T>>({ data: undefined, error: undefined, loading: true });
  const queryRef = useRef(query);
  queryRef.current = query;
  const { bus, profileId } = options;
  const tablesKey = options.tables.join(',');

  useEffect(() => {
    let active = true;
    let seq = 0;
    let inFlight = false;
    let queued = false;
    const tables = tablesKey.split(',') as TableName[];

    setState({ data: undefined, error: undefined, loading: true });

    const run = async () => {
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      const mySeq = ++seq;
      try {
        const data = await queryRef.current();
        if (active && mySeq === seq) setState({ data, error: undefined, loading: false });
      } catch (e) {
        if (active && mySeq === seq) {
          setState((s) => ({ data: s.data, error: e instanceof Error ? e : new Error(String(e)), loading: false }));
        }
      } finally {
        inFlight = false;
        if (active && queued) {
          queued = false;
          void run();
        }
      }
    };

    const unsubscribe = bus.subscribe((event) => {
      if (active && eventMatches(event, tables, profileId)) void run();
    });
    void run();

    return () => {
      active = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bus, profileId, tablesKey, ...deps]);

  return state;
}
