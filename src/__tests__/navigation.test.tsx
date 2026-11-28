import { act, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { store } from '@/store';
import { sessionEnded } from '@/store/actions';
import { devShellPreviewEntered } from '@/store/slices/authSlice';

// The native expo-sqlite module is unavailable in Jest; the gate itself is covered by the
// database test suites. Here it simply renders its children (as when the database is ready).
jest.mock('@/core/db/react/DatabaseGate', () => ({
  DatabaseGate: ({ children }: { children: React.ReactNode }) => children,
}));
// The on-device self-test needs native modules; it is verified on the phone, not in Jest.
jest.mock('@/dev/dbSelfTest/SelfTestScreen', () => ({ __esModule: true, default: () => null }));

// Relative to the Jest rootDir (project root): renders the real route tree.
const APP_DIR = './src/app';
const WELCOME_TEXT = 'Foundation build. Profiles, PIN and fingerprint unlock arrive in Phase 5.';
const HOME_TEXT = 'Not built yet — Phase 6';

// One sequential test: Expo Router keeps global navigation state per process,
// so separate renderRouter calls in one file are not independent.
describe('route guards', () => {
  it('locked → welcome only; unlock → tabs; session end → back to welcome', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });

    // Locked: "/" (the Home tab) is protected, so the router lands on welcome.
    expect(await screen.findByText(WELCOME_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(HOME_TEXT)).toBeNull();

    await act(async () => {
      store.dispatch(devShellPreviewEntered());
    });
    expect(await screen.findByText(HOME_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(WELCOME_TEXT)).toBeNull();

    await act(async () => {
      store.dispatch(sessionEnded());
    });
    expect(await screen.findByText(WELCOME_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(HOME_TEXT)).toBeNull();
  }, 30_000); // renders the whole route tree; slow under coverage instrumentation
});
