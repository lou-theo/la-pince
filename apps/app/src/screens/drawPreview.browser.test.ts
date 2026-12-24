import { type EmojiImageVersion, pngSize, PREVIEW_HEIGHT, PREVIEW_WIDTH } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { PREVIEW_LAYOUT } from '../model/preview.ts';
import { drawPreview } from './drawPreview.ts';

// The picture drawn by the engines of Android and iPhone, read back pixel by pixel: the logo served from `public/` as on an instance.

async function pixels(blob: Blob | undefined): Promise<(x: number, y: number) => readonly number[]> {
  if (blob === undefined) {
    throw new Error('nothing drawn');
  }
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('no canvas');
  }
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  return (x, y) => [...data.slice((y * bitmap.width + x) * 4, (y * bitmap.width + x) * 4 + 3)];
}

/** A square of one color, as the image of an emoji of the group. */
async function square(color: string): Promise<string> {
  const canvas = new OffscreenCanvas(64, 64);
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('no canvas');
  }
  context.fillStyle = color;
  context.fillRect(0, 0, 64, 64);
  return URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' }));
}

const { withIcon, withoutIcon } = PREVIEW_LAYOUT;
const { emoji } = withIcon;
const background = [0xf6, 0xf1, 0xe9];
/** The colors of `length` pixels centered on the picture, on the line `y`. */
const centered = (at: Awaited<ReturnType<typeof pixels>>, y: number, length: number) =>
  Array.from({ length }, (_, index) => at(PREVIEW_WIDTH / 2 - length / 2 + index, y));
const inked = (line: readonly (readonly number[])[]) => line.some(([red = 255, green = 255, blue = 255]) => red < 80 && green < 80 && blue < 80);
const version = 'i'.repeat(22) as EmojiImageVersion;

describe('drawPreview', () => {
  it('draws a PNG of the size of a preview: the background, the emoji, the logo in its corner and the title', async () => {
    const blob = await drawPreview({ title: 'Ski à Morzine', emoji: { text: '🏡' } });
    expect(blob?.type).toBe('image/png');
    expect(pngSize(new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0)))).toStrictEqual({
      width: PREVIEW_WIDTH,
      height: PREVIEW_HEIGHT,
    });
    expect(blob?.size).toBeLessThan(200 * 1024);
    const at = await pixels(blob);
    expect(at(10, 10)).toStrictEqual(background);
    expect(at(emoji.x, emoji.y)).not.toStrictEqual(background);
    const { x, y, side } = withIcon.logo;
    expect(at(x + side / 2, y + side / 2)).not.toStrictEqual(background);
    expect(inked(centered(at, withIcon.titleY, 600))).toBe(true);
  });

  it('draws in ink an emoji the font gives in one color', async () => {
    // U+2600 asked in its text style.
    const at = await pixels(await drawPreview({ title: 'Ski à Morzine', emoji: { text: '\u2600\uFE0E' } }));
    expect(inked(centered(at, emoji.y, emoji.size))).toBe(true);
  });

  it('draws the image of an emoji of the group above the title', async () => {
    const image = await square('#ff0000');
    const at = await pixels(await drawPreview({ title: 'Ski à Morzine', emoji: { image, version } }));
    URL.revokeObjectURL(image);
    expect(at(emoji.x, emoji.y)).toStrictEqual([0xff, 0, 0]);
  });

  it('draws the logo above the title without an emoji, and nothing when the image of the emoji fails to load', async () => {
    const at = await pixels(await drawPreview({ title: 'Ski à Morzine' }));
    const { x, y, side } = withoutIcon.logo;
    expect(at(x + side / 2, y + side / 2)).not.toStrictEqual(background);
    expect(at(withIcon.logo.x + withIcon.logo.side / 2, withIcon.logo.y + withIcon.logo.side / 2)).toStrictEqual(background);
    expect(inked(centered(at, withoutIcon.titleY, 600))).toBe(true);
    expect(await drawPreview({ title: 'Ski à Morzine', emoji: { image: '/missing.png', version } })).toBeUndefined();
  });
});
