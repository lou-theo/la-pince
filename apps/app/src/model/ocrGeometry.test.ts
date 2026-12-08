import { MAX_OCR_LINES, MAX_OCR_TEXT_LENGTH, MAX_OCR_WORDS, type OcrLine, receiptCaptureOcrSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import {
  adaptLines,
  canvasSize,
  captureSlices,
  drawingOf,
  type EngineBlock,
  type EngineLine,
  joinSlices,
  keptCaptureSizes,
  MAX_CANVAS_PIXELS,
  pageArea,
  priceBandArea,
  type Slice,
  toCapture,
} from './ocrGeometry.ts';

const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const word = (text: string, bbox = box(0, 0, 10, 10), confidence = 90) => ({ text, bbox, confidence });
const line = (text: string, bbox: ReturnType<typeof box>, words = [word(text, bbox)], confidence = 90): EngineLine => ({
  text,
  bbox,
  confidence,
  words,
});
const blocks = (...lines: EngineLine[]): EngineBlock[] => [{ paragraphs: [{ lines }] }];
const whole = (height: number): Slice => ({ top: 0, bottom: height, keepFrom: 0, keepTo: height });

describe('captureSlices', () => {
  it('reads a usual screenshot in one slice', () => {
    expect(captureSlices(2532)).toStrictEqual([whole(2532)]);
    expect(captureSlices(3000)).toStrictEqual([whole(3000)]);
  });

  it('cuts a very tall capture in slices of 3 000 px that overlap by 150, each overlap shared at its middle', () => {
    expect(captureSlices(6600)).toStrictEqual([
      { top: 0, bottom: 3000, keepFrom: 0, keepTo: 2925 },
      { top: 2850, bottom: 5850, keepFrom: 2925, keepTo: 5775 },
      { top: 5700, bottom: 6600, keepFrom: 5775, keepTo: 6600 },
    ]);
  });
});

describe('drawingOf and canvasSize', () => {
  it('draws an area at the scale asked', () => {
    const drawing = drawingOf(priceBandArea(1170, 0, 2532), 2);
    expect(drawing).toStrictEqual({ area: box(644, 0, 1170, 2532), scale: 2 });
    expect(canvasSize(drawing)).toStrictEqual({ width: 1052, height: 5064 });
  });

  it('draws smaller an area whose canvas would pass what Safari draws', () => {
    const drawing = drawingOf(pageArea(6000, 0, 3000), 1);
    const size = canvasSize(drawing);
    expect(drawing.scale).toBeCloseTo(Math.sqrt(MAX_CANVAS_PIXELS / (6000 * 3000)), 9);
    expect(size.width * size.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS + size.width + size.height);
  });

  it('gives a canvas one pixel wide at least', () => {
    expect(canvasSize({ area: box(0, 0, 0.2, 0.2), scale: 1 })).toStrictEqual({ width: 1, height: 1 });
  });
});

describe('toCapture', () => {
  it('brings a box of the canvas back to the pixels of the capture, within the area drawn', () => {
    const drawing = { area: box(644, 2850, 1170, 5850), scale: 2 };
    expect(toCapture(box(100, 40, 300, 90), drawing)).toStrictEqual(box(694, 2870, 794, 2895));
    expect(toCapture(box(-8, -4, 2000, 8000), drawing)).toStrictEqual(box(644, 2850, 1170, 5850));
  });
});

describe('adaptLines', () => {
  it('flattens blocks, paragraphs and lines, trims texts and drops those left empty', () => {
    const read = blocks(
      line('1 x Burger 12,90 €\n', box(60, 580, 1110, 620), [word('1', box(60, 580, 80, 620)), word(' ', box(90, 580, 95, 620)), word('Burger')]),
      line('  \n', box(60, 700, 400, 740)),
    );
    expect(adaptLines(read, drawingOf(pageArea(1170, 0, 2532), 1), whole(2532))).toStrictEqual([
      {
        text: '1 x Burger 12,90 €',
        box: box(60, 580, 1110, 620),
        confidence: 90,
        words: [
          { text: '1', box: box(60, 580, 80, 620), confidence: 90 },
          { text: 'Burger', box: box(0, 0, 10, 10), confidence: 90 },
        ],
      },
    ]);
  });

  it('keeps a line of a slice only when its middle is in the share of that slice', () => {
    const slice = { top: 2850, bottom: 5850, keepFrom: 2925, keepTo: 5775 };
    const drawing = drawingOf(pageArea(1170, 2850, 5850), 1);
    const read = blocks(
      line('above', box(0, 0, 100, 60)),
      // Middle at 2 925 in the capture, the edge of the share: this slice's, the one above stopping before it.
      line('on the upper edge', box(0, 55, 100, 95)),
      line('kept', box(0, 100, 100, 160)),
      // Middle at 5 775, the share of the slice below.
      line('on the lower edge', box(0, 2905, 100, 2945)),
      line('below', box(0, 2930, 100, 2990)),
    );
    expect(adaptLines(read, drawing, slice).map((kept) => kept.text)).toStrictEqual(['on the upper edge', 'kept']);
  });

  it('bounds what it gives as the core takes it: confidence, length of a text, number of words', () => {
    const long = `${'a'.repeat(MAX_OCR_TEXT_LENGTH - 1)}😀`;
    const many = [word('b'.repeat(MAX_OCR_TEXT_LENGTH + 10)), ...Array.from({ length: MAX_OCR_WORDS + 5 }, (_, index) => word(`w${String(index)}`))];
    const read = blocks(
      line(long, box(0, 0, 100, 20), many, 101),
      line('low', box(0, 30, 100, 50), [word('low', box(0, 30, 100, 50), -3)], Number.NaN),
    );
    const [first, second] = adaptLines(read, drawingOf(pageArea(100, 0, 100), 1), whole(100));
    expect(first?.text).toBe('a'.repeat(MAX_OCR_TEXT_LENGTH - 1));
    expect(first?.confidence).toBe(100);
    expect(first?.words).toHaveLength(MAX_OCR_WORDS);
    expect(first?.words[0]?.text).toBe('b'.repeat(MAX_OCR_TEXT_LENGTH));
    expect(second?.confidence).toBe(0);
    expect(second?.words[0]?.confidence).toBe(0);
    const pass = { area: box(0, 0, 100, 100), lines: [first, second].filter((kept) => kept !== undefined) };
    expect(receiptCaptureOcrSchema.safeParse({ width: 100, height: 100, page: pass, prices: null }).success).toBe(true);
  });

  it('gives each word the ink measured for it, asked for the lines kept only, a word without text dropped with its own', () => {
    const black = { contrast: 100, chroma: 0, fill: 30 };
    const grey = { contrast: 50, chroma: 0, fill: 28 };
    const asked: string[] = [];
    const read = blocks(
      line('Burger | Frites', box(0, 0, 100, 20), [word('Burger'), word(' '), word('|'), word('Frites')]),
      line('elsewhere', box(0, 200, 100, 220)),
    );
    const [kept, ...others] = adaptLines(read, drawingOf(pageArea(100, 0, 100), 1), whole(100), (engineLine) => {
      asked.push(engineLine.text);
      return [black, grey, undefined, grey];
    });
    expect(asked).toStrictEqual(['Burger | Frites']);
    expect(others).toStrictEqual([]);
    expect(kept?.words.map((adapted) => adapted.ink)).toStrictEqual([black, undefined, grey]);
    expect(kept?.words.map((adapted) => 'ink' in adapted)).toStrictEqual([true, false, true]);
    const pass = { area: box(0, 0, 100, 100), lines: [kept] };
    expect(receiptCaptureOcrSchema.safeParse({ width: 100, height: 100, page: pass, prices: null }).success).toBe(true);
  });
});

describe('joinSlices', () => {
  it('puts the lines of the slices one after the other, cut to what the core takes', () => {
    const one = (text: string): OcrLine => ({ text, box: box(0, 0, 1, 1), confidence: 90, words: [] });
    expect(joinSlices([[one('a')], [one('b'), one('c')]]).map((kept) => kept.text)).toStrictEqual(['a', 'b', 'c']);
    expect(joinSlices([Array.from({ length: MAX_OCR_LINES + 3 }, () => one('x'))])).toHaveLength(MAX_OCR_LINES);
  });
});

describe('keptCaptureSizes', () => {
  it('brings a capture to 720 px wide, halving it first while more than twice too wide, its height in proportion', () => {
    expect(keptCaptureSizes(1170, 2532)).toStrictEqual([{ width: 720, height: 1558 }]);
    expect(keptCaptureSizes(2340, 5064)).toStrictEqual([
      { width: 1170, height: 2532 },
      { width: 720, height: 1558 },
    ]);
  });

  it('keeps a narrower capture as it is', () => {
    expect(keptCaptureSizes(600, 1300)).toStrictEqual([{ width: 600, height: 1300 }]);
  });
});
