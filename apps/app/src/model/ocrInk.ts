import type { OcrBox, OcrInk } from '@la-pince/core';

// The ink of the words read (`OcrInk`), measured on the pixels of the page drawn for the engine. Types only from elsewhere: Node loads this file
// by its path, without a build, to measure the same on the raw pixels of a capture.

/** Pixels as a canvas (`ImageData`) or `sharp` (`raw`, alpha ensured) give them: red, green, blue and alpha, a byte each, in rows `width` long. */
export interface Pixels {
  readonly data: ArrayLike<number>;
  readonly width: number;
}

/** How far from the background, on the scale of a byte, a pixel has to stand to be text rather than the noise of a JPEG on a flat colour. */
export const INK_NOISE = 24;

/**
 * Share of the pixels of the text taken as its colour, the most distant from the background: the edges of a letter are smoothed into the
 * background, and only its core has the colour of the text.
 */
const CORE_SHARE = 0.1;

const LEVELS = 256;

/** `values[index]`, which every caller keeps within `values`. */
function at(values: ArrayLike<number>, index: number): number {
  // Never undefined: the check of the index is for the type only.
  /* v8 ignore next */
  return values[index] ?? 0;
}

/** Counts one more `level` in `histogram`. */
function add(histogram: Uint32Array, level: number): void {
  histogram[level] = at(histogram, level) + 1;
}

/** The level under which half the counts of `histogram` lie, of `total` counts. */
function median(histogram: Uint32Array, total: number): number {
  let level = 0;
  for (let seen = at(histogram, 0); seen * 2 < total; seen += at(histogram, level)) {
    level += 1;
  }
  return level;
}

/** A level from 0 to 255, or a count of `of`, as a whole number from 0 to 100. */
const percent = (value: number, of: number) => Math.round((value * 100) / of);

/**
 * How far around a box, as a share of its height, its background is taken: the engine's box runs along the bars of capitals (« LE », « FRITES »),
 * or even cuts their tops, and its own edge would take the text for the background.
 */
const BACKGROUND_MARGIN = 0.25;

/** The margin around a box `height` high where its background is taken, a pixel at least. */
function backgroundMargin(height: number): number {
  return Math.max(1, Math.round(height * BACKGROUND_MARGIN));
}

/**
 * The ink of the text in `box` (pixels of `pixels`, cut to them), `undefined` for a box without a pixel. The background is the median colour of the
 * edge of the box widened by `backgroundMargin` (cut to the pixels); a pixel of the box is text when it stands `INK_NOISE` or more from it, in the
 * root mean square of its three channels. `contrast` is the distance of the core of the text (`CORE_SHARE`); `fill`, the share of the box at half
 * that distance or more; `chroma`, the median spread between the highest and lowest channel of those pixels. A box without text gives zeros.
 */
export function measureInk({ data, width }: Pixels, box: OcrBox): OcrInk | undefined {
  if (box.x1 <= box.x0 || box.y1 <= box.y0) {
    return undefined;
  }
  const height = Math.floor(data.length / 4 / width);
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const x1 = Math.min(width, Math.ceil(box.x1));
  const y1 = Math.min(height, Math.ceil(box.y1));
  if (x1 <= x0 || y1 <= y0) {
    return undefined;
  }

  const margin = backgroundMargin(Math.ceil(box.y1) - Math.floor(box.y0));
  const [left, top] = [Math.max(0, x0 - margin), Math.max(0, y0 - margin)];
  const [right, bottom] = [Math.min(width, x1 + margin), Math.min(height, y1 + margin)];
  const edge = [new Uint32Array(LEVELS), new Uint32Array(LEVELS), new Uint32Array(LEVELS)] as const;
  let edgeCount = 0;
  for (let y = top; y < bottom; y += 1) {
    // Every pixel of the first and last rows, the first and last of the others.
    const step = y === top || y === bottom - 1 ? 1 : Math.max(1, right - left - 1);
    for (let x = left; x < right; x += step) {
      const offset = (y * width + x) * 4;
      add(edge[0], at(data, offset));
      add(edge[1], at(data, offset + 1));
      add(edge[2], at(data, offset + 2));
      edgeCount += 1;
    }
  }
  const [red0, green0, blue0] = [median(edge[0], edgeCount), median(edge[1], edgeCount), median(edge[2], edgeCount)];

  const total = (x1 - x0) * (y1 - y0);
  const distances = new Uint8Array(total);
  const spreads = new Uint8Array(total);
  const byDistance = new Uint32Array(LEVELS);
  let index = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * width + x) * 4;
      const [red, green, blue] = [at(data, offset), at(data, offset + 1), at(data, offset + 2)];
      const distance = Math.round(Math.sqrt(((red - red0) ** 2 + (green - green0) ** 2 + (blue - blue0) ** 2) / 3));
      distances[index] = distance;
      spreads[index] = Math.max(red, green, blue) - Math.min(red, green, blue);
      add(byDistance, distance);
      index += 1;
    }
  }

  const text = byDistance.subarray(INK_NOISE).reduce((sum, count) => sum + count, 0);
  if (text === 0) {
    return { contrast: 0, chroma: 0, fill: 0 };
  }
  let core = LEVELS - 1;
  for (let seen = at(byDistance, core); seen < text * CORE_SHARE; seen += at(byDistance, core)) {
    core -= 1;
  }

  const threshold = Math.max(INK_NOISE, core / 2);
  const bySpread = new Uint32Array(LEVELS);
  let filled = 0;
  distances.forEach((distance, pixel) => {
    if (distance >= threshold) {
      filled += 1;
      add(bySpread, at(spreads, pixel));
    }
  });
  return { contrast: percent(core, LEVELS - 1), chroma: percent(median(bySpread, filled), LEVELS - 1), fill: percent(filled, total) };
}

/** Reads `width` × `height` pixels of the drawing from `x`, `y` (`getImageData`); throws when the browser cannot. */
export type ReadPixels = (x: number, y: number, width: number, height: number) => Pixels;

/**
 * The ink of each word of a line read on a drawing `size` large, in the order of `words`: the pixels of the line, of its words and of the margin
 * where their background is taken only, read at once, so that the page is never held whole a second time (iPhone caps the memory of the canvases
 * of a page).
 */
export function measureLine(
  read: ReadPixels,
  line: OcrBox,
  words: readonly OcrBox[],
  size: { readonly width: number; readonly height: number },
): (OcrInk | undefined)[] {
  // The line and its words together: the engine may give a word a box past its line's.
  const [x0, y0] = [Math.min(line.x0, ...words.map((word) => word.x0)), Math.min(line.y0, ...words.map((word) => word.y0))];
  const [x1, y1] = [Math.max(line.x1, ...words.map((word) => word.x1)), Math.max(line.y1, ...words.map((word) => word.y1))];
  const margin = backgroundMargin(Math.ceil(y1) - Math.floor(y0));
  const x = Math.max(0, Math.floor(x0) - margin);
  const y = Math.max(0, Math.floor(y0) - margin);
  const width = Math.min(size.width, Math.ceil(x1) + margin) - x;
  const height = Math.min(size.height, Math.ceil(y1) + margin) - y;
  if (width <= 0 || height <= 0) {
    return words.map(() => undefined);
  }
  const pixels = read(x, y, width, height);
  return words.map((word) => measureInk(pixels, { x0: word.x0 - x, y0: word.y0 - y, x1: word.x1 - x, y1: word.y1 - y }));
}
