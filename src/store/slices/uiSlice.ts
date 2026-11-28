import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/** Device-level UI preferences (not profile data). Persistence is added in a later phase. */
export type ColorSchemePreference = 'system' | 'light' | 'dark';

export type UiState = {
  colorSchemePreference: ColorSchemePreference;
};

export const initialUiState: UiState = {
  colorSchemePreference: 'system',
};

const uiSlice = createSlice({
  name: 'ui',
  initialState: initialUiState,
  reducers: {
    colorSchemePreferenceChanged(state, action: PayloadAction<ColorSchemePreference>) {
      state.colorSchemePreference = action.payload;
    },
  },
});

export const { colorSchemePreferenceChanged } = uiSlice.actions;
export default uiSlice.reducer;
