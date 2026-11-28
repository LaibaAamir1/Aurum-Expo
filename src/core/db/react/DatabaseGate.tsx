import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { AppText, Button, Screen } from '@/components';
import { useTheme } from '@/theme/ThemeProvider';

import { startDatabase, type BootResult } from '../bootstrap';
import type { Database } from '../database';
import { BackupError, MigrationError, type CorruptionError, type DbError } from '../errors';
import { createQuarantineSnapshot } from '../recovery/quarantine';
import { productionDeps } from './productionDeps';
import { RecoveryScreen } from './RecoveryScreen';

const DatabaseContext = createContext<Database | null>(null);

/** For core modules (session, Phase 5). UI components never touch the database directly. */
export function useDatabase(): Database {
  const db = useContext(DatabaseContext);
  if (!db) throw new Error('useDatabase must be used inside <DatabaseGate>');
  return db;
}

type GateState =
  | { kind: 'loading' }
  | { kind: 'ready'; db: Database }
  | { kind: 'recovery'; result: Extract<BootResult, { status: 'recovery' }> }
  | { kind: 'error'; error: DbError };

function errorMessage(error: DbError): string {
  if (error instanceof MigrationError) {
    if (error.reason === 'newerDatabase') return 'This data was created by a newer version of Aurum. Please install the latest version.';
    if (error.reason === 'checksumMismatch') return "This version of Aurum doesn't match the stored data format.";
    return "Aurum couldn't update its data safely. Nothing was changed.";
  }
  if (error instanceof BackupError) {
    if (error.reason === 'insufficientStorage') return `${error.message}. Free up storage on your phone, then try again.`;
    return "Aurum couldn't create a verified backup before updating, so the update was not started.";
  }
  return "Aurum couldn't open its data.";
}

/**
 * Startup readiness gate: nothing below it renders (and nothing can query the database)
 * until the database is open, checked, migrated and ready.
 */
export function DatabaseGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  const dbRef = useRef<Database | null>(null);
  const { spacing } = useTheme();

  const onRuntimeCorruption = useCallback((e: CorruptionError) => {
    const db = dbRef.current;
    const deps = productionDeps(() => undefined);
    void (async () => {
      const activeName = db?.location.name ?? 'aurum-data.db';
      try {
        const quarantine = await createQuarantineSnapshot({ db, fs: deps.fs, paths: deps.paths, activeName, now: deps.now });
        setState({ kind: 'recovery', result: { status: 'recovery', activeName, quarantine, reason: e.message } });
      } catch (err) {
        setState({
          kind: 'recovery',
          result: { status: 'recovery', activeName, quarantine: null, reason: err instanceof Error ? err.message : e.message },
        });
      }
    })();
  }, []);

  const boot = useCallback(
    () =>
      startDatabase(productionDeps(onRuntimeCorruption)).then((result) => {
        if (result.status === 'ready') {
          dbRef.current = result.db;
          setState({ kind: 'ready', db: result.db });
        } else if (result.status === 'recovery') {
          setState({ kind: 'recovery', result });
        } else {
          setState({ kind: 'error', error: result.error });
        }
      }),
    [onRuntimeCorruption],
  );

  useEffect(() => {
    void boot();
  }, [boot]);

  if (state.kind === 'ready') {
    return <DatabaseContext.Provider value={state.db}>{children}</DatabaseContext.Provider>;
  }
  if (state.kind === 'recovery') {
    return <RecoveryScreen result={state.result} />;
  }
  return (
    <Screen>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg }}>
        {state.kind === 'loading' ? (
          <>
            <ActivityIndicator accessibilityLabel="Opening Aurum" />
            <AppText muted>Opening Aurum…</AppText>
          </>
        ) : (
          <>
            <AppText variant="subtitle" accessibilityRole="header" style={{ textAlign: 'center' }}>
              Aurum couldn&apos;t start
            </AppText>
            <AppText muted style={{ textAlign: 'center' }}>
              {errorMessage(state.error)}
            </AppText>
            <Button
              label="Try again"
              onPress={() => {
                setState({ kind: 'loading' });
                void boot();
              }}
            />
          </>
        )}
      </View>
    </Screen>
  );
}
