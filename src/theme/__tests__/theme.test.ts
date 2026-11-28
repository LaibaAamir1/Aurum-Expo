import { resolveColorScheme } from '@/theme/ThemeProvider';
import { PLACEHOLDER_BRANDING, themes, type ColorTokens } from '@/theme/tokens';

describe('resolveColorScheme', () => {
  it.each([
    ['system', 'dark', 'dark'],
    ['system', 'light', 'light'],
    ['system', null, 'light'],
    ['light', 'dark', 'light'],
    ['dark', 'light', 'dark'],
  ] as const)('preference %s + system %s -> %s', (pref, system, expected) => {
    expect(resolveColorScheme(pref, system)).toBe(expected);
  });
});

describe('tokens', () => {
  it('light and dark define the same semantic color names', () => {
    const keys = (c: ColorTokens) => Object.keys(c).sort();
    expect(keys(themes.dark.colors)).toEqual(keys(themes.light.colors));
  });

  it('colors are still the neutral placeholders (no invented brand palette)', () => {
    expect(PLACEHOLDER_BRANDING).toBe(true);
    const isGray = (hex: string) => {
      const [r, g, b] = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((h) => parseInt(h, 16));
      return r === g && g === b;
    };
    // Only `danger`/`onDanger` are allowed to be non-gray (functional, not branding).
    for (const theme of Object.values(themes)) {
      for (const [name, value] of Object.entries(theme.colors)) {
        if (name === 'danger' || name === 'onDanger') continue;
        expect({ name, gray: isGray(value) }).toEqual({ name, gray: true });
      }
    }
  });
});
