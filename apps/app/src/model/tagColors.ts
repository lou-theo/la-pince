/**
 * Backgrounds a tag's colors are read on, as `src/styles/global.css` sets them for each theme (`--color-background`, `--color-surface`), and the
 * text set on the strong color of a chosen tag: white in the light theme, the app's dark text in the dark one. A test reads them back from the CSS.
 * What is drawn in the light theme whatever the page's (the guide to install, the picture of a link preview) takes its backgrounds here too.
 */
export const THEME_COLORS = {
  light: { background: '#f6f1e9', surface: '#fffdf9', onStrong: '#ffffff' },
  dark: { background: '#1b2520', surface: '#26322b', onStrong: '#1c1917' },
} as const;

export type Theme = keyof typeof THEME_COLORS;

/** Contrast every pair of a tag's colors keeps, above the 4.5:1 of WCAG AA for a margin (decision `docs/decisions/etiquettes.md`, point 5). */
export const MIN_CONTRAST = 5;

/** Step of the lightness searched, in percent. */
export const LIGHTNESS_STEP = 0.1;

// Saturation and lightness of the tint, in percent: pale in the light theme, dark in the dark one (lightness chosen on captures of both themes).
export const TINT = { light: { saturation: 75, lightness: 92 }, dark: { saturation: 45, lightness: 20 } } as const;
// Saturation of the strong color, whose lightness is searched.
export const STRONG_SATURATION = 62;

const channel = (value: number) =>
  Math.round(value * 255)
    .toString(16)
    .padStart(2, '0');

/** The color of `hue` (degrees), `saturation` and `lightness` (percent) as a hexadecimal, each channel rounded as a screen shows it. */
export function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100;
  const l = lightness / 100;
  const chroma = s * Math.min(l, 1 - l);
  const at = (n: number) => {
    const k = (n + hue / 30) % 12;
    return l - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return `#${channel(at(0))}${channel(at(8))}${channel(at(4))}`;
}

const linear = (value: number) => (value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => linear(Number.parseInt(hex.slice(start, start + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio of two hexadecimal colors, as WCAG computes it: from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [first, second] = [luminance(a), luminance(b)];
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** The two colors of a type in one theme: the tint behind a tag, the strong color of its text, its border and a chosen tag's background. */
export interface TagPalette {
  readonly tint: string;
  /** Lightness of `strong`, in percent, by steps of `LIGHTNESS_STEP`. */
  readonly lightness: number;
  readonly strong: string;
}

/**
 * Whether the strong color keeps `MIN_CONTRAST` as text on the tint and on both backgrounds of the theme, and under the text of a chosen tag.
 */
export function readable(theme: Theme, tint: string, strong: string): boolean {
  const { background, surface, onStrong } = THEME_COLORS[theme];
  return [tint, background, surface, onStrong].every((other) => contrast(strong, other) >= MIN_CONTRAST);
}

const steps = Math.round(100 / LIGHTNESS_STEP);
const lightnessAt = (step: number) => Math.round(step * LIGHTNESS_STEP * 10) / 10;

/**
 * The palette of `hue` in `theme`: the tint, then the strong color closest to it that stays readable, the lightest one in the light theme and the
 * darkest one in the dark theme, so that a type keeps as much of its color as the contrast allows.
 */
export function paletteOf(hue: number, theme: Theme): TagPalette {
  const tint = hslToHex(hue, TINT[theme].saturation, TINT[theme].lightness);
  const lightness = (index: number) => lightnessAt(theme === 'light' ? steps - index : index);
  const strong = (index: number) => hslToHex(hue, STRONG_SATURATION, lightness(index));
  // The search ends at black (light theme) or white (dark theme), readable on every tint the two themes draw: a test goes through every hue.
  let index = 0;
  while (index < steps && !readable(theme, tint, strong(index))) {
    index += 1;
  }
  return { tint, lightness: lightness(index), strong: strong(index) };
}

const palettes = new Map<number, Readonly<Record<Theme, TagPalette>>>();

/** The palettes of `hue` in both themes, computed once per hue. */
export function tagPalettes(hue: number): Readonly<Record<Theme, TagPalette>> {
  const kept = palettes.get(hue);
  if (kept !== undefined) {
    return kept;
  }
  const computed = { light: paletteOf(hue, 'light'), dark: paletteOf(hue, 'dark') };
  palettes.set(hue, computed);
  return computed;
}

/** Tags of a type with a slice of their own in the ring of the statistics; the others share one more, lighter shade. */
export const SHADES = 6;

/** `from` mixed with `to` by `weight` of `to`, channel by channel in sRGB, as CSS `color-mix` does, each channel rounded. */
function mix(from: string, to: string, weight: number): string {
  const channelOf = (hex: string, start: number) => Number.parseInt(hex.slice(start, start + 2), 16);
  return `#${[1, 3, 5].map((start) => channel(((1 - weight) * channelOf(from, start) + weight * channelOf(to, start)) / 255)).join('')}`;
}

/**
 * The shades of `hue` in both themes, darkest first in the light theme and lightest first in the dark one: the strong color, then mixed with the
 * card's surface by eighths, so that the first tag stands out and the last ones fade into the card.
 */
export function tagShades(hue: number): Readonly<Record<Theme, readonly string[]>> {
  const { light, dark } = tagPalettes(hue);
  const shades = (theme: Theme, strong: string) =>
    Array.from({ length: SHADES + 1 }, (_shade, index) => mix(strong, THEME_COLORS[theme].surface, index / 8));
  return { light: shades('light', light.strong), dark: shades('dark', dark.strong) };
}
