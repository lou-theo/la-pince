import { receiptCaptureOcrSchema } from '@la-pince/core';
import { afterAll, describe, expect, it } from 'vitest';

import { createCaptureReader, type ReadCaptureResult } from './engine.ts';
import { reduceCapture } from './reduceCapture.ts';
import { browserReaderHost } from './ticketReader.ts';

// Captures drawn by the test, invented: never a real capture, which holds the names and orders of real people.
interface Row {
  readonly label: string;
  readonly price?: string;
  readonly y: number;
}

async function drawnCapture(width: number, height: number, rows: readonly Row[], lastModified: number): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('no canvas');
  }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#1c1c1c';
  context.font = '44px sans-serif';
  context.textBaseline = 'middle';
  for (const row of rows) {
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
