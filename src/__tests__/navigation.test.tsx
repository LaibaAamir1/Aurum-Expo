import { act, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { store } from '@/store';
import { sessionEnded } from '@/store/actions';
import { sessionStarted } from '@/store/slices/authSlice';

// Native modules (expo-sqlite, Keystore) are unavailable in Jest; the database, crypto and auth
// layers are covered by their own suites. Here only the route guard is under test.
jest.mock('@/core/db/react/DatabaseGate', () => ({
  DatabaseGate: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/core/session/SessionProvider', () => {
  const { ChangeBus } = jest.requireActual('@/core/db/changeBus');
  // Stable objects (like the real provider's memoized context value).
  const context = {
    auth: { listProfiles: async () => [{ id: 'p1', displayName: 'Alice', biometricEnabled: false, recoveryEnabled: false, createdAt: 1, lastUnlockAt: null }] },
    db: { bus: new ChangeBus() },
    session: null,
    start: jest.fn(),
    end: jest.fn(),
  };
  const active = { profileId: 'p1' };
  return {
    SessionProvider: ({ children }: { children: React.ReactNode }) => children,
    useSessionContext: () => context,
    useActiveSession: () => active,
  };
});
jest.mock('@/hooks/useSessionQuery', () => ({ useSessionQuery: () => ({ data: undefined, error: undefined, loading: true }) }));
jest.mock('@/dev/dbSelfTest/SelfTestScreen', () => ({ __esModule: true, default: () => null }));

const APP_DIR = './src/app';
const PICKER_TEXT = "Who's here?";

describe('route guards', () => {
  it('locked → profile picker only; session → tabs; session end → back to picker', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect(await screen.findByText(PICKER_TEXT)).toBeOnTheScreen();
    expect(screen.getByText('Alice')).toBeOnTheScreen();
    expect(screen.queryByText('Mood')).toBeNull();

    await act(async () => {
      store.dispatch(sessionStarted({ profileId: 'p1' }));
    });
    expect(await screen.findByText('Weather')).toBeOnTheScreen(); // tab bar
    expect(screen.queryByText(PICKER_TEXT)).toBeNull();

    await act(async () => {
      store.dispatch(sessionEnded());
    });
    expect(await screen.findByText(PICKER_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText('Weather')).toBeNull();
  }, 30_000);
});
