import { crc32, inflateSync } from 'node:zlib';

import { isAcceptedEmojiImage, pngSize } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { flatPng } from './groupEmoji.ts';

describe('flatPng', () => {
  it('draws a PNG the server accepts, each quadrant of its color, every chunk with its CRC', () => {
    const png = flatPng(
      [
        [1, 2, 3, 255],
        [4, 5, 6, 255],
        [7, 8, 9, 255],
        [10, 11, 12, 128],
      ],
      4,
    );
    expect(pngSize(png)).toStrictEqual({ width: 4, height: 4 });
    expect(isAcceptedEmojiImage(png)).toBe(true);
    const chunks = new Map<string, Buffer>();
    for (let at = 8; at < png.length;) {
      const length = png.readUInt32BE(at);
      const body = png.subarray(at + 4, at + 8 + length);
      expect(png.readUInt32BE(at + 8 + length)).toBe(crc32(body));
      chunks.set(body.subarray(0, 4).toString('ascii'), body.subarray(4));
      at += 12 + length;
    }
    expect([...chunks.keys()]).toStrictEqual(['IHDR', 'IDAT', 'IEND']);
    const pixels = inflateSync(chunks.get('IDAT') ?? Buffer.alloc(0));
    // Rows of a filter byte then 4 pixels of 4 bytes.
    const pixel = (x: number, y: number) => [...pixels.subarray(y * 17 + 1 + x * 4, y * 17 + 1 + x * 4 + 4)];
    expect([pixel(0, 0), pixel(3, 0), pixel(0, 3), pixel(3, 3)]).toStrictEqual([
      [1, 2, 3, 255],
      [4, 5, 6, 255],
      [7, 8, 9, 255],
      [10, 11, 12, 128],
    ]);
  });
});
