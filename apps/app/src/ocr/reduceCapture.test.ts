import { MAX_KEPT_CAPTURE_BYTES } from '@la-pince/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubPicture, syntheticJpeg } from '../testing/photo.ts';
import { decodeCapture, reduceCapture } from './reduceCapture.ts';

const capture = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
const tooHeavy = () => new Uint8Array(MAX_KEPT_CAPTURE_BYTES + 1);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('reduceCapture', () => {
  it('brings a capture to 720 px wide, its height in proportion, as a JPEG of quality 60', async () => {
    const { drawn, placed, qualities } = stubPicture({ width: 1170, height: 2532 });
    const reduced = await reduceCapture(capture);
    expect(reduced).toStrictEqual({ ok: true, jpeg: syntheticJpeg(1), width: 720, height: 1558 });
    expect(drawn).toStrictEqual([720]);
    expect(placed).toStrictEqual([[0, 0, 720, 1558]]);
    expect(qualities).toStrictEqual([0.6]);
  });

  it('halves a very wide capture first, and never enlarges a narrow one', async () => {
    const { drawn } = stubPicture({ width: 2340, height: 5064 });
    await reduceCapture(capture);
    expect(drawn).toStrictEqual([1170, 720]);
    vi.restoreAllMocks();
    stubPicture({ width: 600, height: 1300 });
    expect(await reduceCapture(capture)).toMatchObject({ ok: true, width: 600, height: 1300 });
  });

  it('encodes again at lower qualities while the JPEG weighs more than the server keeps, then gives up', async () => {
    const { qualities } = stubPicture({ encode: (quality) => (quality > 0.5 ? tooHeavy() : syntheticJpeg(2)) });
    expect(await reduceCapture(capture)).toMatchObject({ ok: true, jpeg: syntheticJpeg(2) });
    expect(qualities).toStrictEqual([0.6, 0.45]);
    vi.restoreAllMocks();
    stubPicture({ encode: tooHeavy });
    expect(await reduceCapture(capture)).toStrictEqual({ ok: false, error: 'not_encoded' });
  });

  it('gives up when the browser encodes something else than JPEG or has no canvas', async () => {
    stubPicture({ type: 'image/png' });
    expect(await reduceCapture(capture)).toStrictEqual({ ok: false, error: 'not_encoded' });
    vi.restoreAllMocks();
    stubPicture();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(await reduceCapture(capture)).toStrictEqual({ ok: false, error: 'not_encoded' });
  });

  it('empties the canvases already drawn when a later one gets no context', async () => {
    stubPicture({ width: 2340, height: 5064 });
    const created: HTMLCanvasElement[] = [];
    const context = document.createElement('canvas').getContext('2d');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      created.push(this);
      return created.length === 1 ? context : null;
    });
    expect(await reduceCapture(capture)).toStrictEqual({ ok: false, error: 'not_encoded' });
    expect(created.map((canvas) => [canvas.width, canvas.height])).toStrictEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it('says a capture the browser cannot decode, or of no pixel, is unreadable', async () => {
    stubPicture({ decodes: false });
    expect(await reduceCapture(capture)).toStrictEqual({ ok: false, error: 'unreadable' });
    vi.restoreAllMocks();
    stubPicture({ width: 0 });
    expect(await decodeCapture(capture)).toBeUndefined();
  });
});
