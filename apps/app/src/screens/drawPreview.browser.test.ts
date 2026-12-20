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

const { badge, title } = PREVIEW_LAYOUT;
const version = 'i'.repeat(22) as EmojiImageVersion;

describe('drawPreview', () => {
  it('draws a PNG of the size of a preview: the background, the badge and the title', async () => {
    const blob = await drawPreview({ title: 'Ski à Morzine', emoji: { text: '🏡' } });
    expect(blob?.type).toBe('image/png');
    expect(pngSize(new Uint8Array((await blob?.arrayBuffer()) ?? new ArrayBuffer(0)))).toStrictEqual({
      width: PREVIEW_WIDTH,
      height: PREVIEW_HEIGHT,
    });
    expect(blob?.size).toBeLessThan(200 * 1024);
    const at = await pixels(blob);
    expect(at(10, 10)).toStrictEqual([0xfa, 0xef, 0xd8]);
    // Inside the badge, beside the emoji: white.
    expect(at(badge.x - 55, badge.y)).toStrictEqual([0xff, 0xff, 0xff]);
    // The title, dark, somewhere on its line.
    const line = Array.from({ length: 600 }, (_, index) => at(300 + index, title.y));
    expect(line.some(([red = 255]) => red < 80)).toBe(true);
  });

  it('draws in ink an emoji the font gives in one color', async () => {
    // U+2600 asked in its text style.
    const at = await pixels(await drawPreview({ title: 'Ski à Morzine', emoji: { text: '\u2600\uFE0E' } }));
    const badgeLine = Array.from({ length: 2 * badge.emoji }, (_, index) => at(badge.x - badge.emoji + index, badge.y));
    expect(badgeLine.some(([red = 255, green = 255, blue = 255]) => red + green + blue < 3 * 200)).toBe(true);
  });

  it('draws the image of an emoji of the group in the badge', async () => {
    const image = await square('#ff0000');
    const at = await pixels(await drawPreview({ title: 'Ski à Morzine', emoji: { image, version } }));
    URL.revokeObjectURL(image);
    expect(at(badge.x, badge.y)).toStrictEqual([0xff, 0, 0]);
  });

  it('draws no badge without an emoji, and nothing when the image of the emoji fails to load', async () => {
    const at = await pixels(await drawPreview({ title: 'Ski à Morzine' }));
    expect(at(badge.x - 55, badge.y)).not.toStrictEqual([0xff, 0xff, 0xff]);
    expect(await drawPreview({ title: 'Ski à Morzine', emoji: { image: '/missing.png', version } })).toBeUndefined();
  });
});
