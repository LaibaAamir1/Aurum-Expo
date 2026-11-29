import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

import { sessionEnded } from '../actions';

/**
 * Authentication status only. Never holds keys, PINs or decrypted content —
 * the unlocked data key lives in the session module's codec, outside Redux.
 */
export type AuthStatus = 'locked' | 'unlocked';

export type AuthState = {
  status: AuthStatus;
  activeProfileId: string | null;
};

export const initialAuthState: AuthState = {
  status: 'locked',
  activeProfileId: null,
};

const authSlice = createSlice({
  name: 'auth',
  initialState: initialAuthState,
  reducers: {
    sessionStarted(state, action: PayloadAction<{ profileId: string }>) {
      state.status = 'unlocked';
      state.activeProfileId = action.payload.profileId;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(sessionEnded, () => initialAuthState);
  },
});

export const { sessionStarted } = authSlice.actions;
export default authSlice.reducer;
