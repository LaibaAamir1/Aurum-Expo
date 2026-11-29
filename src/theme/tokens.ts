/**
 * Design tokens for Aurum.
 *
 * ⚠️ PROVISIONAL BRAND VALUES — the owner described the palette (light ivory, forest-green
 * typography, sage-soft fingerprint ring, gold + forest accents) but has not yet supplied exact
 * hex codes. These approximations are replaced as soon as D:\RN\Aurum-Expo\branding\ provides
 * them. Components only use semantic names, so only this file changes.
 */

export type MoodPastel = 'lavender' | 'peach' | 'mint' | 'sky' | 'butter' | 'rose';

export type ColorTokens = {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  sage: string;
  sageSoft: string;
  danger: string;
  onDanger: string;
  success: string;
  focus: string;
  placeholderMark: string;
  pastel: Record<MoodPastel, string>;
};

/** true until the owner's branding assets/hex codes are applied. */
export const PLACEHOLDER_BRANDING = true;

const lightColors: ColorTokens = {
  background: '#FBF8F1', // ivory (provisional)
  surface: '#FFFFFF',
  surfaceAlt: '#F3EFE4',
  border: '#E6E0D2',
  text: '#1F3D2B', // forest green (provisional)
  textMuted: '#5E6B61',
  primary: '#1F4D36',
  onPrimary: '#FFFFFF',
  accent: '#C9A227', // gold (provisional)
  onAccent: '#1F2A17',
  sage: '#9DB59A',
  sageSoft: '#E4ECDF',
  danger: '#B3261E',
  onDanger: '#FFFFFF',
  success: '#2E7D4F',
  focus: '#6A8F73',
  placeholderMark: '#C9C2B0',
  pastel: { lavender: '#ECE6FA', peach: '#FDE8DA', mint: '#DDF2E5', sky: '#DDEBF9', butter: '#FBF1C9', rose: '#F9DFE5' },
};

const darkColors: ColorTokens = {
  background: '#121A15',
  surface: '#1B251E',
  surfaceAlt: '#243029',
  border: '#33423A',
  text: '#EEF2EA',
  textMuted: '#A8B5AA',
  primary: '#9CC9A8',
  onPrimary: '#10251A',
  accent: '#E2C35A',
  onAccent: '#1F2A17',
  sage: '#6E8A72',
  sageSoft: '#26352B',
  danger: '#F2B8B5',
  onDanger: '#601410',
  success: '#7CC79A',
  focus: '#8FB79A',
  placeholderMark: '#4D5A50',
  pastel: { lavender: '#2E2A3D', peach: '#3B2E26', mint: '#233A2D', sky: '#22303D', butter: '#3A3523', rose: '#3B2A2F' },
};

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radii = {
  sm: 8,
  md: 14,
  lg: 22,
  xl: 30,
  pill: 999,
} as const;

/** Minimum touch target (Android accessibility guideline: 48dp). */
export const MIN_TOUCH_TARGET = 48;

// System font until the Aurum brand font is supplied.
export const typography = {
  display: { fontSize: 32, lineHeight: 40, fontWeight: '700' },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700' },
  subtitle: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
} as const;

export type TypographyVariant = keyof typeof typography;

export type ColorScheme = 'light' | 'dark';

export type Theme = {
  scheme: ColorScheme;
  colors: ColorTokens;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
};

export const themes: Record<ColorScheme, Theme> = {
  light: { scheme: 'light', colors: lightColors, spacing, radii, typography },
  dark: { scheme: 'dark', colors: darkColors, spacing, radii, typography },
};
