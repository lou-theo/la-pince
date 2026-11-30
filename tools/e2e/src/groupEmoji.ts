import { crc32, deflateSync } from 'node:zlib';

import { type EmojiImageVersion, groupResponseSchema } from '@la-pince/core';

export type Rgba = readonly [number, number, number, number];

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PNG of `width` × `height` in RGBA, each pixel of the color `pixel` gives it, drawn here rather than taken from a real image: the repo is public. */
export function drawnPng(width: number, height: number, pixel: (x: number, y: number) => Rgba): Buffer {
  const rows = Array.from({ length: height }, (_row, y) =>
    Buffer.from([
      // Filter type of the row: none.
      0,
      ...Array.from({ length: width }, (_pixel, x) => pixel(x, y)).flat(),
    ]),
  );
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // Depth 8, color type 6 (RGBA), compression, filter and interlace 0.
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A PNG of `side` × `side` in RGBA, four quadrants of flat colors (top left, top right, bottom left, bottom right). */
export function flatPng(colors: readonly [Rgba, Rgba, Rgba, Rgba], side = 32): Buffer {
  const half = side / 2;
  return drawnPng(side, side, (x, y) => colors[(y < half ? 0 : 2) + (x < half ? 0 : 1)] ?? colors[0]);
}

/**
 * An animated GIF of `side` × `side` and two images, each of one flat color (`first`, then `second`), written byte by byte: a palette of four
 * colors, and image data in codes of 3 bits that never grow, a clear code sent before the table would need a fourth bit.
 */
export function twoImageGif(first: readonly [number, number, number], second: readonly [number, number, number], side = 16): Buffer {
  const word = (value: number) => [value & 0xff, value >> 8];
  // Clear code 4, end 5, colors 0 to 3; after a clear, the table gains an entry from the second code on: two codes keep it under 8.
  const imageData = (color: number) => {
    const codes: number[] = [];
    for (let pixel = 0; pixel < side * side; pixel += 2) {
      codes.push(4, color, color);
    }
    codes.push(5);
    const bytes: number[] = [];
    let bits = 0;
    let count = 0;
    for (const code of codes) {
      bits |= code << count;
      count += 3;
      while (count >= 8) {
        bytes.push(bits & 0xff);
        bits >>= 8;
        count -= 8;
      }
    }
    if (count > 0) {
      bytes.push(bits & 0xff);
    }
    const blocks: number[] = [];
    for (let at = 0; at < bytes.length; at += 255) {
      const block = bytes.slice(at, at + 255);
      blocks.push(block.length, ...block);
    }
    // Minimum code size 2, the blocks, then an empty block.
    return [2, ...blocks, 0];
  };
  const frame = (color: number) => [
    // Graphic control: a tenth of a second, no transparency.
    ...[0x21, 0xf9, 4, 0, ...word(10), 0, 0],
    // Image descriptor, the whole screen, no local palette.
    ...[0x2c, ...word(0), ...word(0), ...word(side), ...word(side), 0],
    ...imageData(color),
  ];
  return Buffer.from([
    ...Buffer.from('GIF89a', 'ascii'),
    // Screen of `side`, a global palette of 4 colors (size field 1).
    ...word(side),
    ...word(side),
    0xf1,
    0,
    0,
    ...first,
    ...second,
    ...[0, 0, 0],
    ...[255, 255, 255],
    ...frame(0),
    ...frame(1),
    0x3b,
  ]);
}

const SQUARES: readonly [Rgba, Rgba, Rgba, Rgba] = [
  [220, 40, 40, 255],
  [40, 180, 60, 255],
  [40, 60, 220, 255],
  [240, 200, 40, 255],
];

/**
 * Imports an emoji into the group of `token` through the API at `baseUrl` (`POST /api/groups/:token/emoji`), as the app sends it, and gives the
 * version of its image. The same `id` again is a replay, which keeps the emoji first imported.
 */
export async function createGroupEmoji(
  baseUrl: string,
  token: string,
  emoji: { readonly id: string; readonly name: string; readonly keywords?: readonly string[]; readonly png?: Buffer },
): Promise<EmojiImageVersion> {
  const form = new FormData();
  form.append('id', emoji.id);
  form.append('name', emoji.name);
  form.append('keywords', JSON.stringify(emoji.keywords ?? []));
  form.append('image', new Blob([new Uint8Array(emoji.png ?? flatPng(SQUARES))], { type: 'image/png' }), 'emoji.png');
  const response = await fetch(new URL(`/api/groups/${token}/emoji`, baseUrl), { method: 'POST', body: form });
  if (!response.ok) {
    throw new Error(`emoji not imported: ${String(response.status)} ${await response.text()}`);
  }
  const group = groupResponseSchema.parse(await response.json());
  const image = group.emoji?.find((created) => created.id === emoji.id)?.image;
  if (image === undefined) {
    throw new Error('emoji imported without its image in the group answered');
  }
  return image;
}
