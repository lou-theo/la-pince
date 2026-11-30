import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubPicture, syntheticPng } from '../testing/photo.ts';
import { reduceEmoji } from './reduceEmoji.ts';

const picture = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('reduceEmoji', () => {
  it('draws the whole picture in halves, then centered in a square of 256 px whose margins stay transparent, and gives a PNG', async () => {
    const { drawn, placed, qualities } = stubPicture({ width: 2400, height: 1200, encode: () => syntheticPng(256), type: 'image/png' });
    const reduced = await reduceEmoji(picture);
    expect(reduced.ok && { type: reduced.image.type, side: reduced.side, reduced: reduced.reduced }).toStrictEqual({
      type: 'image/png',
      side: 256,
      reduced: true,
    });
    // 2400 → 1200 → 600 → 300 on canvases of their own, then 256 × 128 at the middle of the square.
    expect(drawn).toStrictEqual([1200, 600, 300, 256]);
    expect(placed).toStrictEqual([
      [0, 0, 1200, 600],
      [0, 0, 600, 300],
      [0, 0, 300, 150],
      [0, 64, 256, 128],
    ]);
    // Encoded once, without a quality: PNG has none.
    expect(qualities).toStrictEqual([1]);
  });

  it('never enlarges a smaller picture', async () => {
    const { placed } = stubPicture({ width: 80, height: 40, encode: () => syntheticPng(80), type: 'image/png' });
    const reduced = await reduceEmoji(picture);
    expect(reduced.ok && [reduced.side, reduced.reduced]).toStrictEqual([80, false]);
    expect(placed).toStrictEqual([[0, 20, 80, 40]]);
  });

  it('says whether the picture has a background, read on the pixels of the square', async () => {
    // Opaque all over the picture, transparent in the margins of the square: a background.
    stubPicture({ width: 600, height: 300, encode: () => syntheticPng(256), type: 'image/png', alpha: (_x, y) => (y >= 64 && y < 192 ? 255 : 0) });
    expect(await reduceEmoji(picture)).toMatchObject({ ok: true, opaque: true });
    vi.restoreAllMocks();
    // A disc on a transparent background: cut out.
    stubPicture({
      width: 600,
      height: 300,
      encode: () => syntheticPng(256),
      type: 'image/png',
      alpha: (x, y) => ((x - 128) ** 2 + (y - 128) ** 2 < 60 ** 2 ? 255 : 0),
    });
    expect(await reduceEmoji(picture)).toMatchObject({ ok: true, opaque: false });
  });

  it('gives up when the browser encodes something else than a PNG, or one the server would refuse', async () => {
    stubPicture({ encode: () => syntheticPng(256), type: 'image/jpeg' });
    expect(await reduceEmoji(picture)).toStrictEqual({ ok: false, error: 'not_encoded' });
    vi.restoreAllMocks();
    stubPicture({ encode: () => syntheticPng(300), type: 'image/png' });
    expect(await reduceEmoji(picture)).toStrictEqual({ ok: false, error: 'not_encoded' });
  });

  it('gives up without a canvas to draw on', async () => {
    stubPicture({ width: 2400, height: 1200 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await reduceEmoji(picture)).toStrictEqual({ ok: false, error: 'not_encoded' });
    vi.restoreAllMocks();
    stubPicture({ width: 100, height: 100 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await reduceEmoji(picture)).toStrictEqual({ ok: false, error: 'not_encoded' });
  });

  it('says a picture the browser cannot decode is unreadable', async () => {
    stubPicture({ decodes: false });
    expect(await reduceEmoji(picture)).toStrictEqual({ ok: false, error: 'unreadable' });
  });
});
