import type { ProfileRepositories } from '@/core/db/createRepositories';
import type { TableName } from '@/core/db/tables';
import { useActiveSession } from '@/core/session/SessionProvider';

import { useLiveQuery, type LiveQueryState } from './useLiveQuery';

/**
 * Live query bound to the active profile session. Re-runs after every committed change to
 * `tables` for this profile (never after rollbacks); results are discarded when the session
 * changes (deps include the scope), so a previous profile's data can never be shown.
 */
export function useSessionQuery<T>(
  query: (repos: ProfileRepositories) => Promise<T>,
  tables: readonly TableName[],
  deps: readonly unknown[] = [],
): LiveQueryState<T> {
  const session = useActiveSession();
  return useLiveQuery(() => query(session.repos), { bus: session.db.bus, tables, profileId: session.profileId }, [session.scope, ...deps]);
}
