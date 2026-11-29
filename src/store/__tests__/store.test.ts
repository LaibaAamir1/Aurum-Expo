import { makeStore } from '@/store';
import { sessionEnded } from '@/store/actions';
import { initialAuthState, sessionStarted } from '@/store/slices/authSlice';
import { colorSchemePreferenceChanged, initialUiState } from '@/store/slices/uiSlice';

describe('store', () => {
  it('starts locked with no active profile', () => {
    const store = makeStore();
    expect(store.getState().auth).toEqual(initialAuthState);
    expect(store.getState().ui).toEqual(initialUiState);
  });

  it('sessionStarted records only status + profile id (never keys or content)', () => {
    const store = makeStore();
    store.dispatch(sessionStarted({ profileId: 'p1' }));
    expect(store.getState().auth).toEqual({ status: 'unlocked', activeProfileId: 'p1' });
  });

  it('sessionEnded resets auth state', () => {
    const store = makeStore();
    store.dispatch(sessionStarted({ profileId: 'p1' }));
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
