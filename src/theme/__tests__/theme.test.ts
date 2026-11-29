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
    expect(Object.keys(themes.dark.colors.pastel).sort()).toEqual(Object.keys(themes.light.colors.pastel).sort());
  });

  it('brand values are still flagged provisional until the owner supplies branding', () => {
    expect(PLACEHOLDER_BRANDING).toBe(true);
  });

  it('all colors are valid hex', () => {
    const flat = (c: ColorTokens) => [...Object.values(c).filter((v): v is string => typeof v === 'string'), ...Object.values(c.pastel)];
    for (const t of Object.values(themes)) for (const v of flat(t.colors)) expect(v).toMatch(/^#[0-9A-F]{6}$/i);
  });
});
