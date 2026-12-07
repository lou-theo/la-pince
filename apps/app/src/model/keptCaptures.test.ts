import { type CaptureVersion, captureVersionSchema, MAX_RECEIPT_CAPTURES, type Operation, operationSchema } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { readingOf } from '../testing/capture.ts';
import { capturesOf, notKeptCount, readingInKeptPixels, withCaptures, withoutCapture } from './keptCaptures.ts';

const version = (index: number): CaptureVersion => captureVersionSchema.parse(`capture-${String(index).padStart(14, '0')}`);
const expense = (captures?: readonly CaptureVersion[]): Operation =>
  operationSchema.parse({
    id: 'op-1',
    revisionId: 'rev-1',
    title: 'Livraison',
    date: '2026-12-04',
    entry: { version: 1, kind: 'expense', payer: 'm1', lines: [{ member: 'm1', amount: 1250 }] },
    ...(captures === undefined ? {} : { captures: captures.map((cited) => ({ version: cited })) }),
  });
const deletion = operationSchema.parse({ id: 'op-1', revisionId: 'rev-2', title: 'Livraison', date: '2026-12-04', deleted: true });

describe('readingInKeptPixels', () => {
  it('brings every box from the original to the kept JPEG by the ratio of their widths, rounded to the pixel, the rest of the reading as is', () => {
    const reading = readingOf(1);
    const kept = readingInKeptPixels(reading, 1440, 720);
    expect(kept.rows.map((row) => row.box)).toStrictEqual([
      { x0: 20, y0: 150, x1: 700, y1: 181 },
      { x0: 20, y0: 450, x1: 701, y1: 475 },
    ]);
    expect(kept.rows.map((row, index) => ({ ...row, box: reading.rows[index]?.box }))).toStrictEqual(reading.rows);
    expect(readingInKeptPixels(reading, 720, 720)).toStrictEqual(reading);
  });
});

describe('withCaptures', () => {
  it('cites the captures added after those the revision cites already, each once', () => {
    const result = withCaptures(expense([version(1)]), [version(2), version(1), version(3), version(2)]);
    expect(capturesOf(result.operation)).toStrictEqual([version(1), version(2), version(3)]);
    expect(result.added).toStrictEqual([version(2), version(3)]);
    expect(result.leftOut).toStrictEqual([]);
  });

  it('leaves out those past the most a revision cites', () => {
    const cited = Array.from({ length: MAX_RECEIPT_CAPTURES - 1 }, (_, index) => version(index));
    const result = withCaptures(expense(cited), [version(20), version(21), version(22)]);
    expect(capturesOf(result.operation)).toStrictEqual([...cited, version(20)]);
    expect(result.leftOut).toStrictEqual([version(21), version(22)]);
    expect(operationSchema.safeParse(result.operation).success).toBe(true);
  });

  it('gives the revision as is when nothing is added, and leaves every capture out of a deletion', () => {
    const plain = expense();
    expect(withCaptures(plain, []).operation).toBe(plain);
    expect(withCaptures(deletion, [version(1)])).toStrictEqual({ operation: deletion, added: [], leftOut: [version(1)] });
  });
});

describe('withoutCapture', () => {
  it('takes one capture out of the revision, and the field with the last one', () => {
    expect(capturesOf(withoutCapture(expense([version(1), version(2)]), version(1)))).toStrictEqual([version(2)]);
    expect(withoutCapture(expense([version(1)]), version(1))).toStrictEqual(expense());
  });

  it('gives the same revision when it does not cite the capture', () => {
    for (const operation of [expense([version(2)]), expense(), deletion]) {
      expect(withoutCapture(operation, version(1))).toBe(operation);
    }
    expect(capturesOf(deletion)).toStrictEqual([]);
  });
});

describe('notKeptCount', () => {
  it('adds the captures not kept of a revision under its total, and adds the revisions', () => {
    expect(notKeptCount([])).toStrictEqual({ notKept: 0, total: 0 });
    // Two captures of three refused one after the other, told apart; then another expense that lost its only capture.
    const first = { revision: 'r1', notKept: 1, total: 3 };
    expect(notKeptCount([first, first, { revision: 'r2', notKept: 1, total: 1 }])).toStrictEqual({ notKept: 3, total: 4 });
  });
});
