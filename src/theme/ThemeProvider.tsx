import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { useAppSelector } from '@/store/hooks';
import type { ColorSchemePreference } from '@/store/slices/uiSlice';

import { themes, type ColorScheme, type Theme } from './tokens';

const ThemeContext = createContext<Theme | null>(null);

export function resolveColorScheme(
  preference: ColorSchemePreference,
  system: ColorScheme | null | undefined,
): ColorScheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'dark' ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const preference = useAppSelector((s) => s.ui.colorSchemePreference);
  const system = useColorScheme();
  const scheme = resolveColorScheme(preference, system);
  const theme = useMemo(() => themes[scheme], [scheme]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme must be used inside <ThemeProvider>');
  return theme;
}
