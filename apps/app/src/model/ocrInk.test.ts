import { describe, expect, it } from 'vitest';

import { INK_NOISE, measureInk, measureLine, type Pixels } from './ocrInk.ts';

type Colour = readonly [number, number, number];
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });

/** `width` × `height` pixels of `background`, each of `marks` painted over it in its colour, the later ones on top. */
function painted(width: number, height: number, background: Colour, marks: readonly { box: ReturnType<typeof box>; colour: Colour }[] = []): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const mark = marks.findLast(({ box: area }) => x >= area.x0 && x < area.x1 && y >= area.y0 && y < area.y1);
      data.set([...(mark?.colour ?? background), 255], (y * width + x) * 4);
    }
  }
  return { data, width };
}

const white: Colour = [255, 255, 255];
const black: Colour = [0, 0, 0];
const grey = (level: number): Colour => [level, level, level];

/** Four strokes 2 px wide, 10 high, in a word's box of 20 × 12 at 10, 10: a letter-like word filling a third of its box. */
const strokes = (colour: Colour) => [0, 5, 10, 15].map((left) => ({ box: box(12 + left, 11, 14 + left, 21), colour }));
const word = box(10, 10, 30, 22);

describe('measureInk', () => {
  it('measures black text on white: full contrast, no colour, the share of its box the strokes cover', () => {
    expect(measureInk(painted(40, 30, white, strokes(black)), word)).toStrictEqual({ contrast: 100, chroma: 0, fill: 33 });
  });

  it('tells grey text from black on white, and on a dark background, by how far it stands from the background', () => {
    expect(measureInk(painted(40, 30, white, strokes(grey(128))), word)).toStrictEqual({ contrast: 50, chroma: 0, fill: 33 });
    const dark = grey(18);
    expect(measureInk(painted(40, 30, dark, strokes(white)), word)?.contrast).toBe(93);
    expect(measureInk(painted(40, 30, dark, strokes(grey(160))), word)?.contrast).toBe(56);
  });

  it('takes the colour of the core of the letters, not of their edges smoothed into the background', () => {
    const smoothed = [0, 5, 10, 15].flatMap((left) => [
      { box: box(11 + left, 11, 15 + left, 21), colour: grey(128) },
      { box: box(12 + left, 11, 14 + left, 21), colour: black },
    ]);
    expect(measureInk(painted(40, 30, white, smoothed), word)).toStrictEqual({ contrast: 100, chroma: 0, fill: 33 });
  });

  it('takes the background around the box, which runs along the bars of a capital', () => {
    const capital = [box(10, 10, 22, 12), box(10, 20, 22, 22), box(10, 10, 12, 22), box(10, 15, 20, 17)].map((area) => ({
      box: area,
      colour: black,
    }));
    expect(measureInk(painted(40, 30, white, capital), box(10, 10, 22, 22))).toStrictEqual({ contrast: 100, chroma: 0, fill: 56 });
  });

  it('measures an emoji as coloured and filling its box', () => {
    const emoji = [{ box: box(11, 11, 29, 21), colour: [230, 40, 20] as const }];
    expect(measureInk(painted(40, 30, white, emoji), word)).toStrictEqual({ contrast: 72, chroma: 82, fill: 75 });
  });

  it('gives zeros for a box without text, the noise of a JPEG on a flat colour left out', () => {
    const noise = [{ box: box(15, 15, 25, 18), colour: grey(255 - INK_NOISE + 1) }];
    expect(measureInk(painted(40, 30, white, noise), word)).toStrictEqual({ contrast: 0, chroma: 0, fill: 0 });
  });

  it('cuts the box to the pixels, and gives nothing for a box outside them', () => {
    const pixels = painted(20, 15, white, strokes(black));
    expect(measureInk(pixels, box(10, 10, 30, 22))).toStrictEqual(measureInk(pixels, box(10, 10, 20, 15)));
    expect(measureInk(pixels, box(25, 0, 40, 10))).toBeUndefined();
    expect(measureInk(pixels, box(5, 5, 5, 10))).toBeUndefined();
    // Empty or upside down before rounding, which would make them a pixel wide.
    expect(measureInk(pixels, box(11.5, 11, 11.5, 14))).toBeUndefined();
    expect(measureInk(pixels, box(11.8, 11, 11.2, 14))).toBeUndefined();
  });
});

describe('measureLine', () => {
  const page = painted(60, 30, white, [...strokes(black), { box: box(35, 11, 55, 21), colour: grey(128) }]);
  const reading = () => {
    const reads: number[][] = [];
    const read = (x: number, y: number, width: number, height: number): Pixels => {
      reads.push([x, y, width, height]);
      const data = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < height; row += 1) {
        data.set(Array.from(page.data).slice(((y + row) * 60 + x) * 4, ((y + row) * 60 + x + width) * 4), row * width * 4);
      }
      return { data, width };
    };
    return { reads, read };
  };

  it('reads the pixels of the line once, and measures each word in them as on the whole page', () => {
    const { reads, read } = reading();
    const second = box(34, 10, 56, 22);
    const inks = measureLine(read, box(9.5, 8.2, 57.3, 23), [word, second], { width: 60, height: 30 });
    // The line and a quarter of its height around it, where the background of its words is taken.
    expect(reads).toStrictEqual([[5, 4, 55, 23]]);
    expect(inks).toStrictEqual([measureInk(page, word), measureInk(page, second)]);
    expect(inks.map((ink) => ink?.contrast)).toStrictEqual([100, 50]);
  });

  it('reads a word whose box runs past its line', () => {
    const { reads, read } = reading();
    const wide = box(34, 10, 56, 22);
    expect(measureLine(read, box(10, 10, 30, 22), [wide], { width: 60, height: 30 })).toStrictEqual([measureInk(page, wide)]);
    expect(reads).toStrictEqual([[7, 7, 52, 18]]);
  });

  it('cuts the line to the drawing, and reads nothing for a line outside it', () => {
    const { reads, read } = reading();
    expect(measureLine(read, box(-5, -5, 80, 40), [word], { width: 60, height: 30 })).toStrictEqual([measureInk(page, word)]);
    expect(measureLine(read, box(70, 0, 80, 10), [box(72, 0, 78, 10)], { width: 60, height: 30 })).toStrictEqual([undefined]);
    expect(reads).toStrictEqual([[0, 0, 60, 30]]);
  });
});
