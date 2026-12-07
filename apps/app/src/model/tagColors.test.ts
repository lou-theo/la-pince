import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  contrast,
  hslToHex,
  LIGHTNESS_STEP,
  MIN_CONTRAST,
  paletteOf,
  readable,
  SHADES,
  STRONG_SATURATION,
  tagPalettes,
  tagShades,
  type Theme,
  THEME_COLORS,
} from './tagColors.ts';

const hues = Array.from({ length: 360 }, (_hue, index) => index);
const themes: readonly Theme[] = ['light', 'dark'];

describe('hslToHex', () => {
  it('gives the hexadecimal of a color, each channel rounded', () => {
    expect(hslToHex(0, 100, 50)).toBe('#ff0000');
    expect(hslToHex(120, 100, 25)).toBe('#008000');
    expect(hslToHex(240, 100, 50)).toBe('#0000ff');
    expect(hslToHex(0, 0, 100)).toBe('#ffffff');
    expect(hslToHex(0, 0, 0)).toBe('#000000');
    expect(hslToHex(215, 75, 92)).toBe('#dbe8fa');
  });
});

describe('contrast', () => {
  it('is 21 between black and white, 1 between a color and itself, the same both ways', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#2960ae', '#2960ae')).toBe(1);
    expect(contrast('#ffffff', '#2960ae')).toBe(contrast('#2960ae', '#ffffff'));
    // A reference pair of WCAG tools: #767676 on white is 4.54:1.
    expect(contrast('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});

describe('paletteOf', () => {
  it('gives « Catégorie » (hue 215) the blue of the screens: a pale tint and a strong blue in the light theme', () => {
    expect(paletteOf(215, 'light')).toStrictEqual({ tint: '#dbe8fa', lightness: 42.2, strong: '#2960ae' });
    expect(paletteOf(215, 'dark')).toStrictEqual({ tint: '#1c2f4a', lightness: 66.1, strong: '#73a0de' });
  });

  it.each(themes)('keeps every hue readable in the %s theme: the strong color at 5:1 on the tint, both backgrounds and under its text', (theme) => {
    const { background, surface, onStrong } = THEME_COLORS[theme];
    for (const hue of hues) {
      const { tint, strong } = paletteOf(hue, theme);
      for (const other of [tint, background, surface, onStrong]) {
        expect(contrast(strong, other), `hue ${String(hue)} against ${other}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
    }
  });

  it.each(themes)('takes in the %s theme the strong color closest to the tint: a step further toward it breaks a contrast', (theme) => {
    for (const hue of hues) {
      const { tint, lightness } = paletteOf(hue, theme);
      const closer = Math.round((lightness + (theme === 'light' ? LIGHTNESS_STEP : -LIGHTNESS_STEP)) * 10) / 10;
      expect(readable(theme, tint, hslToHex(hue, STRONG_SATURATION, closer)), `hue ${String(hue)} at ${String(closer)} %`).toBe(false);
    }
  });

  it('gives the light theme a tint lighter than its strong color, and the dark theme one darker', () => {
    for (const hue of hues) {
      const light = paletteOf(hue, 'light');
      const dark = paletteOf(hue, 'dark');
      expect(contrast(light.tint, '#000000')).toBeGreaterThan(contrast(light.strong, '#000000'));
      expect(contrast(dark.tint, '#ffffff')).toBeGreaterThan(contrast(dark.strong, '#ffffff'));
    }
  });
});

describe('tagPalettes', () => {
  it('gives both themes, the same object for the same hue', () => {
    const first = tagPalettes(15);
    expect(first).toStrictEqual({ light: paletteOf(15, 'light'), dark: paletteOf(15, 'dark') });
    expect(tagPalettes(15)).toBe(first);
  });
});

describe('tagShades', () => {
  it('gives « Catégorie » the seven blues of its ring, from the strong color towards the white of the card', () => {
    expect(tagShades(215).light).toStrictEqual(['#2960ae', '#4474b8', '#5f88c2', '#799ccc', '#94b0d7', '#afc3e1', '#cad7eb']);
  });

  it.each(themes)('starts every hue of the %s theme on its strong color, fading towards the card one way, two neighbours apart', (theme) => {
    for (const hue of hues) {
      const shades = tagShades(hue)[theme];
      expect(shades).toHaveLength(SHADES + 1);
      expect(shades[0]).toBe(tagPalettes(hue)[theme].strong);
      const towardCard = shades.map((shade) => contrast(shade, THEME_COLORS[theme].surface));
      // The ring carries no text: neighbouring slices only have to be told apart, beside the list that names them.
      for (const [index, next] of shades.slice(1).entries()) {
        expect(contrast(shades[index] ?? '', next), `hue ${String(hue)}, shade ${String(index)}`).toBeGreaterThanOrEqual(1.15);
        expect(towardCard[index + 1], `hue ${String(hue)}, shade ${String(index)}`).toBeLessThan(towardCard[index] ?? 0);
      }
    }
  });
});

describe('THEME_COLORS', () => {
  // The colors the contrasts are computed on must be those the app shows: a change of the theme's CSS must change them too.
  const css = readFileSync('src/styles/global.css', 'utf8');
  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    return css.slice(start, css.indexOf('}', start));
  };
  const variable = (selector: string, name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(block(selector))?.[1];

  it.each([
    ['light', ':root'],
    ['dark', ":root[data-theme='dark']"],
  ] as const)('holds the backgrounds of the %s theme as global.css sets them', (theme, selector) => {
    expect(variable(selector, 'color-background')).toBe(THEME_COLORS[theme].background);
    expect(variable(selector, 'color-surface')).toBe(THEME_COLORS[theme].surface);
  });

  it('takes the text of a chosen tag in the dark theme from the light theme’s text', () => {
    expect(variable(':root', 'color-text')).toBe(THEME_COLORS.dark.onStrong);
  });

  // The CSS sets the text of a chosen tag itself: the contrasts hold only if it is the one computed on.
  const chip = readFileSync('src/screens/TagChip.module.css', 'utf8');
  it.each([
    ['light', '.colors,'],
    ['dark', ":global(:root[data-theme='dark']) .colors,"],
  ] as const)('sets on a chosen tag of the %s theme the text the contrasts are computed on', (theme, selector) => {
    const rule = chip.slice(chip.indexOf(selector), chip.indexOf('}', chip.indexOf(selector)));
    expect(/--tag-on-strong: (#[0-9a-f]{6});/.exec(rule)?.[1]).toBe(THEME_COLORS[theme].onStrong);
  });
});
