import { vi } from 'vitest';

import type { ResponseCache } from '../storage/responseCache.ts';

const segment = (marker: number, payload: readonly number[]) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...payload];

/**
 * A synthetic JPEG of `side` × `side` as the server checks it (signature and frame), `seed` in a comment so that two photos differ; its image data
 * is not decodable.
 */
export function syntheticJpeg(seed: number, side = 256): Uint8Array<ArrayBuffer> {
  const frame = segment(0xc0, [8, side >> 8, side & 0xff, side >> 8, side & 0xff, 3, 1, 0x22, 0]);
  return new Uint8Array([0xff, 0xd8, ...segment(0xfe, [seed & 0xff]), ...frame, ...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0xd9]);
}

/**
 * The browser's decoding and canvas, which happy-dom has not: a picture decodes as `width` × `height` (or fails, `decodes: false`), the canvas
 * reads its pixels as `alpha` gives each one's opacity (black otherwise), or refuses to (`readable: false`), and encodes to the bytes `encode`
 * gives for each quality, as `type`. Gives the widths of the canvases drawn, where each drawing went (`x`, `y`, width and height on its canvas),
 * the areas of pixels read (`x`, `y`, width and height) and the qualities asked, and how many decoded pictures were closed; undone by
 * `vi.restoreAllMocks` and `vi.unstubAllGlobals`.
 */
export function stubPicture({
  width = 1200,
  height = 800,
  decodes = true,
  encode = () => syntheticJpeg(1),
  type = 'image/jpeg',
  alpha = () => 255,
  readable = true,
}: {
  width?: number;
  height?: number;
  decodes?: boolean;
  encode?: (quality: number) => Uint8Array<ArrayBuffer>;
  type?: string;
  alpha?: (x: number, y: number) => number;
  readable?: boolean;
} = {}): {
  readonly drawn: number[];
  readonly placed: number[][];
  readonly read: number[][];
  readonly qualities: number[];
  readonly closed: () => number;
} {
  let closed = 0;
  const drawn: number[] = [];
  const placed: number[][] = [];
  const read: number[][] = [];
  const qualities: number[] = [];
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(() =>
      decodes
        ? Promise.resolve({
            width,
            height,
            close: () => {
              closed += 1;
            },
          })
        : Promise.reject(new DOMException('', 'InvalidStateError')),
    ),
  );
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValue(new DOMException('', 'EncodingError'));
  const context = {
    fillRect: () => undefined,
    drawImage: (_source: unknown, ...args: number[]) => {
      // The last four numbers: where the drawing goes on the canvas.
      placed.push(args.slice(-4));
    },
    getImageData: (x: number, y: number, sw: number, sh: number) => {
      if (!readable) {
        throw new DOMException('', 'SecurityError');
      }
      read.push([x, y, sw, sh]);
      const data = new Uint8ClampedArray(sw * sh * 4);
      for (let index = 0; index < sw * sh; index += 1) {
        data[index * 4 + 3] = alpha(index % sw, Math.floor(index / sw));
      }
      return { data, width: sw, height: sh };
    },
    fillStyle: '',
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    drawn.push(this.width);
    return context as unknown as CanvasRenderingContext2D;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback, _type?: string, quality?: number) => {
    qualities.push(quality ?? 1);
    callback(new Blob([encode(quality ?? 1)], { type }));
  });
  return { drawn, placed, read, qualities, closed: () => closed };
}

/** A cache in memory, keys in the order they were put, as the Cache API keeps them; a relative address resolves against the page's. */
export function memoryCache(): ResponseCache & { readonly urls: () => string[] } {
  const kept = new Map<string, Response>();
  const urlOf = (request: RequestInfo | URL) => (request instanceof Request ? request.url : new URL(String(request), location.href).href);
  return {
    match: (request) => Promise.resolve(kept.get(urlOf(request))?.clone()),
    put: async (request, response) => {
      kept.delete(urlOf(request));
      kept.set(urlOf(request), new Response(await response.arrayBuffer(), response));
    },
    keys: () => Promise.resolve([...kept.keys()].map((url) => new Request(url))),
    delete: (request) => Promise.resolve(kept.delete(urlOf(request))),
    urls: () => [...kept.keys()],
  };
}

/**
 * A synthetic PNG of `width` × `height` as the server checks it (signature, header chunk and end chunk), `seed` in the header's CRC so that two
 * images differ; its image data is not decodable.
 */
export function syntheticPng(width = 256, height = width, seed = 0): Uint8Array<ArrayBuffer> {
  const word = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  return new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...word(width), ...word(height), 8, 6, 0, 0, 0, ...word(seed)],
    ...[0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82],
  ]);
}
