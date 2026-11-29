import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { AuthService, type UnlockedKey } from '@/core/auth/authService';
import { AesPayloadCodec } from '@/core/crypto/aesPayloadCodec';
import { randomUuid, wipe } from '@/core/crypto/random';
import { createRepositories, type ProfileRepositories } from '@/core/db/createRepositories';
import type { Database } from '@/core/db/database';
import { useDatabase } from '@/core/db/react/DatabaseGate';
import type { ProfileScope } from '@/core/db/scope';
import { createProfileScope } from '@/core/db/scopeFactory';
import { nativeKeystore } from '@/core/keystore/nativeKeystore';
import { sessionEnded } from '@/store/actions';
import { useAppDispatch } from '@/store/hooks';
import { sessionStarted } from '@/store/slices/authSlice';

/** Auto-lock after this long in the background (decision from Phase 1/2). */
export const AUTO_LOCK_MS = 60_000;

export type ActiveSession = {
  profileId: string;
  scope: ProfileScope;
  repos: ProfileRepositories;
  db: Database;
};

type SessionContextValue = {
  auth: AuthService;
  db: Database;
  session: ActiveSession | null;
  /** Takes ownership of the unlocked key: it is copied into the codec and the original is wiped. */
  start(key: UnlockedKey): void;
  end(): void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const db = useDatabase();
  const dispatch = useAppDispatch();
  const auth = useMemo(() => new AuthService({ db, keystore: nativeKeystore }), [db]);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const codecRef = useRef<AesPayloadCodec | null>(null);
  const sessionRef = useRef<ActiveSession | null>(null);

  const end = useCallback(() => {
    sessionRef.current?.scope.revoke(); // every pending/future repository call now fails
    codecRef.current?.destroy(); // wipes the in-memory data key
    codecRef.current = null;
    sessionRef.current = null;
    setSession(null);
    dispatch(sessionEnded()); // clears Redux session state; navigation returns to the locked stack
  }, [dispatch]);

  const start = useCallback(
    (key: UnlockedKey) => {
      if (sessionRef.current) end();
      const codec = new AesPayloadCodec(key.dataKey);
      wipe(key.dataKey);
      const scope = createProfileScope({ profileId: key.profileId, keyVersion: key.keyVersion, codec });
      const next: ActiveSession = {
        profileId: key.profileId,
        scope,
        db,
        repos: createRepositories(db, scope, { now: Date.now, newId: randomUuid }),
      };
      codecRef.current = codec;
      sessionRef.current = next;
      setSession(next);
      dispatch(sessionStarted({ profileId: key.profileId }));
    },
    [db, dispatch, end],
  );

  // Auto-lock: background for longer than AUTO_LOCK_MS ends the session.
  useEffect(() => {
    let backgroundAt: number | null = null;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundAt = Date.now();
      if (state === 'active' && backgroundAt !== null) {
        if (sessionRef.current && Date.now() - backgroundAt >= AUTO_LOCK_MS) end();
        backgroundAt = null;
      }
    });
    return () => sub.remove();
  }, [end]);

  useEffect(() => () => end(), [end]);

  const value = useMemo(() => ({ auth, db, session, start, end }), [auth, db, session, start, end]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSessionContext(): SessionContextValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSessionContext must be used inside <SessionProvider>');
  return v;
}

/** For unlocked screens: the active session (throws if locked — the route guard prevents that). */
export function useActiveSession(): ActiveSession {
  const { session } = useSessionContext();
  if (!session) throw new Error('No active session');
  return session;
}
