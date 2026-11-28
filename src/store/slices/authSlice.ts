import { createSlice } from '@reduxjs/toolkit';

import { sessionEnded } from '../actions';

/**
 * Authentication status only. Never holds keys, PINs or decrypted content.
 *
 * Phase 2 foundation: the real transitions (profile creation, PIN / fingerprint /
 * recovery unlock) are implemented in Phase 5. Until then the only way into the
 * unlocked shell is the development-only preview below, which is compiled out of
 * release builds and will be removed in Phase 5.
 */
export type AuthStatus = 'locked' | 'unlocked';

export type AuthState = {
  status: AuthStatus;
  activeProfileId: string | null;
  /** True only while the __DEV__ shell preview is active (no real profile). */
  devPreview: boolean;
};

export const initialAuthState: AuthState = {
  status: 'locked',
  activeProfileId: null,
  devPreview: false,
};

const authSlice = createSlice({
  name: 'auth',
  initialState: initialAuthState,
  reducers: {
    devShellPreviewEntered(state) {
      if (!__DEV__) return;
      state.status = 'unlocked';
      state.activeProfileId = null;
      state.devPreview = true;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(sessionEnded, () => initialAuthState);
  },
});

export const { devShellPreviewEntered } = authSlice.actions;
export default authSlice.reducer;
