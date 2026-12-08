import { receiptCaptureOcrSchema } from '@la-pince/core';
import { afterAll, describe, expect, it } from 'vitest';

import { drawingOf, pageArea } from '../model/ocrGeometry.ts';
import { measureLine } from '../model/ocrInk.ts';
import { createCaptureReader, type ReadCaptureResult } from './engine.ts';
import { decodeCapture, drawArea, reduceCapture, releaseCanvas } from './reduceCapture.ts';
import { browserReaderHost } from './ticketReader.ts';

// Captures drawn by the test, invented: never a real capture, which holds the names and orders of real people.
interface Row {
  readonly label: string;
  readonly price?: string;
  readonly y: number;
  /** The colour of the row's text, near black by default. */
  readonly colour?: string;
}

async function drawnCapture(width: number, height: number, rows: readonly Row[], lastModified: number, background = '#fff'): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('no canvas');
  }
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  context.font = '44px sans-serif';
  context.textBaseline = 'middle';
  for (const row of rows) {
    context.fillStyle = row.colour ?? '#1c1c1c';
    context.textAlign = 'left';
    context.fillText(row.label, 60, row.y);
    if (row.price !== undefined) {
      context.textAlign = 'right';
      context.fillText(row.price, width - 60, row.y);
    }
  }
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png');
  });
  if (blob === null) {
    throw new Error('not encoded');
  }
  return new File([blob], 'capture.png', { type: 'image/png', lastModified });
}

const reader = createCaptureReader(browserReaderHost());
const readCapture = (file: File) => reader.read(file);

afterAll(async () => {
  await reader.close();
});

const readOk = async (file: File) => {
  const result: ReadCaptureResult = await readCapture(file);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return receiptCaptureOcrSchema.parse(result.ocr);
};

const texts = (lines: readonly { readonly text: string }[]) => lines.map((line) => line.text);

describe('the reader in a real browser', () => {
  it('reads an order twice, the page then the band of the prices, in the pixels of the capture', async () => {
    const capture = await drawnCapture(
      1170,
      2532,
      [
        { label: 'Le Comptoir des Tests', y: 300 },
        { label: 'Livrée le 3 déc.', y: 380 },
        { label: '1 x Burger maison', price: '12,90 €', y: 600 },
        { label: '2 x Frites', price: '7,00 €', y: 700 },
        { label: 'Frais de livraison', price: '2,49 €', y: 900 },
        { label: 'Total', price: '22,39 €', y: 1000 },
      ],
      Date.UTC(2026, 11, 3, 19, 30),
    );
    const ocr = await readOk(capture);
    expect([ocr.width, ocr.height]).toStrictEqual([1170, 2532]);
    expect(ocr.page.area).toStrictEqual({ x0: 0, y0: 0, x1: 1170, y1: 2532 });
    const page = texts(ocr.page.lines).join('\n');
    expect(page).toContain('Burger maison');
    expect(page).toContain('Frais de livraison');
    expect(page).toContain('12,90');
    const burger = ocr.page.lines.find((line) => line.text.includes('Burger'));
    expect(burger?.box.y0).toBeGreaterThan(560);
    expect(burger?.box.y1).toBeLessThan(640);
    expect(ocr.prices?.area.x0).toBe(644);
    // The band, read with digits only, gives the prices at their place on the capture, its right part.
    const total = ocr.prices?.lines.find((line) => line.text.includes('22,39'));
    expect(total?.box.x0).toBeGreaterThan(644);
    expect(total?.box.y0).toBeGreaterThan(960);
    expect(total?.box.y1).toBeLessThan(1040);
    expect(texts(ocr.prices?.lines ?? []).join(' ')).not.toMatch(/[a-zA-Z]/);
    expect(ocr.modifiedAt).toMatch(/^2026-12-0[34]T\d\d:30:00[+-]\d\d:\d\d$/);
  });

  it('reads a very tall capture in slices, each line once, even those on the overlap of two slices', async () => {
    // The middle of the first overlap (2 850 to 3 000), where a line cut by one slice is whole on the other; the other rows keep away from it.
    const onOverlap = { label: 'Plat du chevauchement', price: '9,90 €', y: 2925 };
    const rows = Array.from({ length: 30 }, (_, index) => ({
      label: `Plat numéro ${String(index + 1)}`,
      price: `${String(index + 10)},50 €`,
      y: 150 + index * 215,
    })).filter((row) => Math.abs(row.y - onOverlap.y) > 120);
    const ocr = await readOk(await drawnCapture(1170, 6600, [...rows, onOverlap], Date.now()));
    expect(ocr.height).toBe(6600);
    const page = texts(ocr.page.lines);
    expect(page.filter((text) => text.includes('chevauchement'))).toHaveLength(1);
    expect(page.filter((text) => text.includes('Plat numéro 30'))).toHaveLength(1);
    const last = ocr.page.lines.find((line) => line.text.includes('Plat numéro 30'));
    expect(last?.box.y0).toBeGreaterThan(6340);
    expect(texts(ocr.prices?.lines ?? []).filter((text) => text.includes('9,90'))).toHaveLength(1);
  });

  it('measures the ink of the words of the page: a name stands out from its choices in grey, on a light background as on a dark one', async () => {
    const themes = [
      { background: '#fff', name: '#1c1c1c', choice: '#828282' },
      { background: '#121212', name: '#f2f2f2', choice: '#9e9e9e' },
    ];
    for (const { background, name, choice } of themes) {
      const rows = [
        { label: '1 x Burger maison', price: '12,90 €', y: 600, colour: name },
        { label: 'Sauce | Barbecue', y: 680, colour: choice },
        { label: '2 x Frites', price: '7,00 €', y: 800, colour: name },
        { label: 'Taille | Grande', y: 880, colour: choice },
      ];
      const ocr = await readOk(await drawnCapture(1170, 2532, rows, Date.now(), background));
      const words = ocr.page.lines.flatMap((line) => line.words);
      const contrasts = (wanted: readonly string[]) => words.filter((word) => wanted.includes(word.text)).map((word) => word.ink?.contrast ?? -1);
      const names = contrasts(['Burger', 'maison', 'Frites']);
      const choices = contrasts(['Sauce', 'Barbecue', 'Taille', 'Grande']);
      expect(names.length).toBeGreaterThanOrEqual(2);
      expect(choices.length).toBeGreaterThanOrEqual(2);
      expect(Math.min(...names) - Math.max(...choices)).toBeGreaterThan(20);
      // Letters: no colour, most of their box left empty (a « | » fills its narrow box, and is left out).
      for (const word of words.filter((read) => /^\p{L}{2,}$/u.test(read.text))) {
        expect(word.ink?.chroma).toBeLessThanOrEqual(5);
        expect(word.ink?.fill).toBeLessThan(50);
      }
      // The band, read on its own canvas, is not measured.
      expect(ocr.prices?.lines.flatMap((line) => line.words).some((word) => word.ink !== undefined)).toBe(false);
    }
  });

  it('gives the time of measuring the ink of a page, its pixels read line by line', async ({ annotate }) => {
    const rows = Array.from({ length: 24 }, (_, index) => ({
      label: index % 2 === 0 ? `1 x Plat numéro ${String(index + 1)}` : 'Sauce | Barbecue, Cheddar',
      ...(index % 2 === 0 ? { price: `${String(index + 10)},50 €` } : {}),
      y: 200 + index * 90,
      colour: index % 2 === 0 ? '#1c1c1c' : '#828282',
    }));
    const file = await drawnCapture(1170, 2532, rows, Date.now());
    const started = performance.now();
    const ocr = await readOk(file);
    const reading = performance.now() - started;
    // The same work as the engine's: the page drawn, then its lines measured one after the other, in the boxes read.
    const capture = await decodeCapture(file);
    if (capture === undefined) {
      throw new Error('not decoded');
    }
    const canvas = drawArea(capture, drawingOf(pageArea(capture.width, 0, capture.height), 1));
    capture.close();
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    const measuring = performance.now();
    for (const line of ocr.page.lines) {
      measureLine(
        (x, y, width, height) => context.getImageData(x, y, width, height),
        line.box,
        line.words.map((word) => word.box),
        canvas,
      );
    }
    const measured = performance.now() - measuring;
    releaseCanvas(canvas);
    await annotate(`ink of ${String(ocr.page.lines.length)} lines: ${String(Math.round(measured))} ms, reading: ${String(Math.round(reading))} ms`);
    // A ceiling far above the measure (7 ms in Chromium, 22 in WebKit, against 0.6 s for the reading, on a laptop): a timing on a shared machine is no
    // bound to test.
    expect(measured).toBeLessThan(2_000);
  });

  it('says a file that is no picture is unreadable', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'capture.heic', { type: 'image/heic' });
    expect(await readCapture(file)).toStrictEqual({ ok: false, error: 'unreadable' });
  });
});

describe('the capture kept, in a real browser', () => {
  it('is a JPEG 720 pixels wide, its height in proportion', async () => {
    const reduced = await reduceCapture(await drawnCapture(1170, 2532, [{ label: 'Total', price: '22,39 €', y: 1000 }], Date.now()));
    if (!reduced.ok) {
      throw new Error(reduced.error);
    }
    expect([reduced.width, reduced.height]).toStrictEqual([720, 1558]);
    expect([...reduced.jpeg.subarray(0, 3)]).toStrictEqual([0xff, 0xd8, 0xff]);
  });
});
