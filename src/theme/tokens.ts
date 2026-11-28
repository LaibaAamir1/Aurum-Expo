/**
 * Design tokens for Aurum.
 *
 * ⚠️ BRANDING PENDING — every color value below is a NEUTRAL GRAYSCALE PLACEHOLDER.
 * They are deliberately not a brand palette. When the original Aurum branding
 * (logo, colors, fonts) is supplied, only this file and the assets change;
 * components consume semantic names (e.g. `colors.primary`), never raw values.
 */

export type ColorTokens = {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  primary: string;
  onPrimary: string;
  danger: string;
  onDanger: string;
  focus: string;
  placeholderMark: string;
};

export const PLACEHOLDER_BRANDING = true;

const lightColors: ColorTokens = {
  background: '#FAFAFA',
  surface: '#FFFFFF',
  surfaceAlt: '#F0F0F0',
  border: '#D9D9D9',
  text: '#1A1A1A',
  textMuted: '#5C5C5C',
  primary: '#2E2E2E',
  onPrimary: '#FFFFFF',
  danger: '#B3261E',
  onDanger: '#FFFFFF',
  focus: '#7A7A7A',
  placeholderMark: '#BDBDBD',
};

const darkColors: ColorTokens = {
  background: '#121212',
  surface: '#1C1C1C',
  surfaceAlt: '#262626',
  border: '#3A3A3A',
  text: '#F2F2F2',
  textMuted: '#A8A8A8',
  primary: '#E6E6E6',
  onPrimary: '#121212',
  danger: '#F2B8B5',
  onDanger: '#601410',
  focus: '#8C8C8C',
  placeholderMark: '#4D4D4D',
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
  sm: 6,
  md: 10,
  lg: 16,
  pill: 999,
} as const;

/** Minimum touch target (Android accessibility guideline: 48dp). */
export const MIN_TOUCH_TARGET = 48;

// System font until the Aurum brand font is supplied.
export const typography = {
  display: { fontSize: 32, lineHeight: 40, fontWeight: '700' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' },
  subtitle: { fontSize: 17, lineHeight: 24, fontWeight: '600' },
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
