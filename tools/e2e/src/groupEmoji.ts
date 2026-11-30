import { crc32, deflateSync } from 'node:zlib';

import { type EmojiImageVersion, groupResponseSchema } from '@la-pince/core';

type Rgba = readonly [number, number, number, number];

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * A PNG of `side` × `side` in RGBA, four quadrants of flat colors (top left, top right, bottom left, bottom right), drawn here rather than taken
 * from a real image: the repo is public.
 */
export function flatPng(colors: readonly [Rgba, Rgba, Rgba, Rgba], side = 32): Buffer {
  const half = side / 2;
  const rows = Array.from({ length: side }, (_row, y) =>
    Buffer.from([
      // Filter type of the row: none.
      0,
      ...Array.from({ length: side }, (_pixel, x) => colors[(y < half ? 0 : 2) + (x < half ? 0 : 1)] ?? colors[0]).flat(),
    ]),
  );
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  // Depth 8, color type 6 (RGBA), compression, filter and interlace 0.
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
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
