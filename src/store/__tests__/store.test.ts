import { makeStore } from '@/store';
import { sessionEnded } from '@/store/actions';
import { devShellPreviewEntered, initialAuthState } from '@/store/slices/authSlice';
import { colorSchemePreferenceChanged, initialUiState } from '@/store/slices/uiSlice';

describe('store', () => {
  it('starts locked with no active profile', () => {
    const store = makeStore();
    expect(store.getState().auth).toEqual(initialAuthState);
    expect(store.getState().ui).toEqual(initialUiState);
  });

  it('dev shell preview unlocks without a profile (jest runs with __DEV__ = true)', () => {
    const store = makeStore();
    store.dispatch(devShellPreviewEntered());
    expect(store.getState().auth).toEqual({ status: 'unlocked', activeProfileId: null, devPreview: true });
  });

  it('sessionEnded resets auth state', () => {
    const store = makeStore();
    store.dispatch(devShellPreviewEntered());
    store.dispatch(sessionEnded());
    expect(store.getState().auth).toEqual(initialAuthState);
  });

  it('sessionEnded keeps device-level UI preferences', () => {
    const store = makeStore();
    store.dispatch(colorSchemePreferenceChanged('dark'));
    store.dispatch(sessionEnded());
    expect(store.getState().ui.colorSchemePreference).toBe('dark');
  });
});
