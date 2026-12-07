import { centsSchema, type ReceiptCaptureOcr, type ReceiptReading } from '@la-pince/core';
import { describe, expect, it } from 'vitest';

import { type CapturesAction, capturesReducer, nextToRead, noCaptures, orderNames, readPlace, readyToSplit, ticketBand } from './ticketCaptures.ts';

// Every restaurant, number and amount below is invented.

const ocr = (width: number): ReceiptCaptureOcr => ({
  width,
  height: 2000,
  page: { area: { x0: 0, y0: 0, x1: width, y1: 2000 }, lines: [] },
  prices: null,
});
const apply = (...actions: CapturesAction[]) => actions.reduce(capturesReducer, noCaptures);
const order: ReceiptReading = {
  kind: 'order',
  order: { platform: 'deliveroo', dishes: [], fees: [], discounts: [], check: { state: 'unchecked' } },
  captures: [],
};
const several: ReceiptReading = {
  kind: 'severalOrders',
  orders: [{ title: 'Chez Paulette Burgers' }, { title: 'Le Comptoir à Nouilles' }],
  captures: [],
};

describe('capturesReducer and ticketBand', () => {
  it('reads the captures one after the other, « capture k sur n », the download of the reader said first', () => {
    const added = apply({ type: 'add', keys: ['a', 'b'] });
    expect(nextToRead(added)?.key).toBe('a');
    expect(ticketBand(added)).toStrictEqual({ kind: 'reading', current: 1, total: 2 });
    const preparing = capturesReducer(added, { type: 'prepare', key: 'a' });
    expect(ticketBand(preparing)).toStrictEqual({ kind: 'preparing' });
    const first = capturesReducer(preparing, { type: 'read', key: 'a', ocr: ocr(1) });
    // The next one once the order read on the first has come: two orders mixed would pause the rest.
    expect([nextToRead(first), ticketBand(first)]).toStrictEqual([undefined, { kind: 'reading', current: 2, total: 2 }]);
    expect(nextToRead(capturesReducer(first, { type: 'reading', reading: order, keys: ['a'] }))?.key).toBe('b');
    const both = apply({ type: 'add', keys: ['a', 'b'] }, { type: 'read', key: 'a', ocr: ocr(1) }, { type: 'read', key: 'b', ocr: ocr(2) });
    expect(nextToRead(both)).toBeUndefined();
    // Every capture read, the last one still under way until the order read on them comes.
    expect(ticketBand(both)).toStrictEqual({ kind: 'reading', current: 2, total: 2 });
    expect(readyToSplit(both)).toBe(false);
    const read = capturesReducer(both, { type: 'reading', reading: order, keys: ['a', 'b'] });
    expect([ticketBand(read), readyToSplit(read), read.readingKeys]).toStrictEqual([{ kind: 'read', count: 2 }, true, ['a', 'b']]);
  });

  it('forgets what was read on a capture taken out while it was read, and counts the lines that went with one taken out', () => {
    const removed = apply({ type: 'add', keys: ['a', 'b'] }, { type: 'remove', key: 'a', removedLines: 3 });
    expect(removed.removedLines).toBe(3);
    const late = capturesReducer(removed, { type: 'read', key: 'a', ocr: ocr(1) });
    expect(late.captures).toStrictEqual([{ key: 'b' }]);
    // A capture added after says nothing more of the lines that went.
    expect(capturesReducer(late, { type: 'add', keys: ['c'] }).removedLines).toBe(0);
  });

  it('takes out the captures nothing was recognized on, said until the message is closed', () => {
    const one = apply({ type: 'add', keys: ['a'] }, { type: 'prepare', key: 'a' }, { type: 'invalid', keys: ['a'] });
    expect([one.captures, one.invalid, one.preparing, ticketBand(one)]).toStrictEqual([[], 1, false, { kind: 'invalid' }]);
    expect(capturesReducer(one, { type: 'acknowledge' }).invalid).toBe(0);
    const among = apply({ type: 'add', keys: ['a', 'b', 'c'] }, { type: 'invalid', keys: ['b', 'c', 'z'] });
    expect([among.captures, among.invalid]).toStrictEqual([[{ key: 'a' }], 2]);
    expect(capturesReducer(among, { type: 'clear' })).toBe(noCaptures);
  });

  it('stops offline or on a failed reader, the captures waiting said, and starts again once the network is back', () => {
    const offline = apply(
      { type: 'add', keys: ['a', 'b'] },
      { type: 'read', key: 'a', ocr: ocr(1) },
      { type: 'trouble', key: 'b', trouble: 'offline' },
    );
    expect([nextToRead(offline), ticketBand(offline), readyToSplit(offline)]).toStrictEqual([undefined, { kind: 'offline', count: 1 }, false]);
    const back = capturesReducer(capturesReducer(offline, { type: 'retry' }), { type: 'reading', reading: order, keys: ['a'] });
    expect(nextToRead(back)?.key).toBe('b');
    expect(ticketBand(capturesReducer(back, { type: 'trouble', key: 'b', trouble: 'failed' }))).toStrictEqual({ kind: 'failed' });
  });

  it('leaves to a new import the failure or the download of a capture let go while it was read', () => {
    const left = apply({ type: 'add', keys: ['a'] }, { type: 'clear' });
    const late = apply(
      { type: 'add', keys: ['a'] },
      { type: 'clear' },
      { type: 'prepare', key: 'a' },
      { type: 'trouble', key: 'a', trouble: 'failed' },
    );
    // A new state all the same, for the capture waiting behind it.
    expect(capturesReducer(left, { type: 'trouble', key: 'a', trouble: 'offline' })).not.toBe(left);
    const again = capturesReducer(late, { type: 'add', keys: ['b'] });
    expect([nextToRead(again)?.key, ticketBand(again)]).toStrictEqual(['b', { kind: 'reading', current: 1, total: 1 }]);
  });

  it('pauses on several orders mixed, named, and does not open the split', () => {
    const mixed = apply(
      { type: 'add', keys: ['a', 'b'] },
      { type: 'read', key: 'a', ocr: ocr(1) },
      { type: 'read', key: 'b', ocr: ocr(2) },
      { type: 'reading', reading: several, keys: ['a', 'b'] },
    );
    expect(ticketBand(mixed)).toStrictEqual({
      kind: 'severalOrders',
      orders: [
        { kind: 'title', title: 'Chez Paulette Burgers' },
        { kind: 'title', title: 'Le Comptoir à Nouilles' },
      ],
    });
    expect(readyToSplit(mixed)).toBe(false);
    // A capture still to read waits, the crosses shown before it.
    const waiting = capturesReducer(capturesReducer(mixed, { type: 'add', keys: ['c'] }), { type: 'reading', reading: several, keys: ['a', 'b'] });
    expect([nextToRead(waiting), ticketBand(waiting).kind]).toStrictEqual([undefined, 'severalOrders']);
  });
});

describe('captures added to those a saved expense keeps', () => {
  it('reads only those added, counted after those kept, until the order read on them all has come', () => {
    const added = apply({ type: 'add', keys: ['c'] });
    const read = capturesReducer(added, { type: 'read', key: 'c', ocr: ocr(3) });
    expect(nextToRead(added)?.key).toBe('c');
    // The order read on the kept ones and the one added: its keys hold both, those kept first.
    const done = capturesReducer(read, { type: 'reading', reading: order, keys: ['a', 'b', 'c'], kept: ['a', 'b'] });
    expect([nextToRead(done), ticketBand(done), readyToSplit(done)]).toStrictEqual([undefined, { kind: 'read', count: 1 }, true]);
    // Shown with those kept, first: « capture 3 sur 3 » while the one added is read.
    const shown = { ...added, captures: [{ key: 'a' }, { key: 'b' }, ...added.captures], kept: ['a', 'b'] };
    expect(ticketBand(shown)).toStrictEqual({ kind: 'reading', current: 3, total: 3 });
    expect(ticketBand({ ...done, captures: [{ key: 'a' }, { key: 'b' }, ...done.captures] })).toStrictEqual({ kind: 'read', count: 3 });
    // Only those kept: nothing to read.
    expect(ticketBand({ ...noCaptures, captures: [{ key: 'a' }], kept: ['a'], reading: order, readingKeys: ['a'] })).toStrictEqual({
      kind: 'read',
      count: 1,
    });
  });

  it('forgets those kept once a reading comes without them: the expense lost them all, its next captures an import of its own', () => {
    const done = capturesReducer(apply({ type: 'add', keys: ['c'] }), { type: 'reading', reading: order, keys: ['a', 'c'], kept: ['a'] });
    const alone = capturesReducer(done, { type: 'reading', reading: order, keys: ['c'] });
    expect([done.kept, alone.kept, alone.readingKeys]).toStrictEqual([['a'], undefined, ['c']]);
    expect(capturesReducer(alone, { type: 'reading', reading: order, keys: ['c'] })).toStrictEqual(alone);
  });
});

describe('orderNames', () => {
  const total = centsSchema.parse(2949);
  it('names the orders by restaurant, else number, else total: the first that tells them all apart', () => {
    expect(
      orderNames([
        { title: 'Uber Eats', orderNumber: '4821' },
        { title: 'Uber Eats', orderNumber: '7315' },
      ]),
    ).toStrictEqual([
      { kind: 'number', number: '4821' },
      { kind: 'number', number: '7315' },
    ]);
    expect(
      orderNames([
        { title: 'Uber Eats', total },
        { title: 'Uber Eats', total: centsSchema.parse(6518) },
      ]),
    ).toStrictEqual([
      { kind: 'total', total: 2949 },
      { kind: 'total', total: 6518 },
    ]);
  });

  it('names each order by the first it has when nothing tells them all apart', () => {
    expect(orderNames([{ title: 'Uber Eats' }, { orderNumber: '7315', total }, { total }, {}])).toStrictEqual([
      { kind: 'title', title: 'Uber Eats' },
      { kind: 'number', number: '7315' },
      { kind: 'total', total: 2949 },
      { kind: 'unnamed' },
    ]);
  });
});

describe('readPlace', () => {
  const box = { x0: 0, y0: 300, x1: 2, y1: 360 };
  const dish = { role: 'dish' as const, box, text: 'Burger classique', amount: centsSchema.parse(1390), options: ['Bacon'], alreadyRead: false };
  const read: ReceiptReading = {
    ...order,
    captures: [
      { status: 'read', platform: 'deliveroo', rows: [dish], useless: false },
      { status: 'read', platform: 'deliveroo', rows: [], useless: false },
    ],
  };
  const mark = (...sources: { capture: string; row: number }[]) => ({ list: 'dishes' as const, sources, unit: 0, amount: 1290, touched: false });

  it('gives the ranks of the captures a line was read on, and the row of the first cut out of its picture', () => {
    const both = apply(
      { type: 'add', keys: ['a', 'b', 'c'] },
      { type: 'read', key: 'b', ocr: ocr(2) },
      { type: 'read', key: 'c', ocr: ocr(3) },
      { type: 'reading', reading: read, keys: ['b', 'c'] },
    );
    expect(readPlace(both, mark({ capture: 'c', row: 0 }, { capture: 'b', row: 0 }))).toStrictEqual({
      ranks: [2, 3],
      row: { capture: 'b', box: { x0: 0, y0: 300, x1: 2, y1: 360 }, options: 1, width: 2, height: 2000 },
    });
    const plain = {
      ...read,
      captures: [{ status: 'read' as const, platform: 'deliveroo' as const, rows: [{ ...dish, options: undefined }], useless: false }],
    };
    expect(readPlace({ ...both, reading: plain }, mark({ capture: 'b', row: 0 }))?.row?.options).toBe(0);
    // A row the reading does not have, or a capture not read yet: the ranks alone.
    expect(readPlace(both, mark({ capture: 'c', row: 1 }))).toStrictEqual({ ranks: [3] });
    expect(readPlace(both, mark({ capture: 'a', row: 0 }))).toStrictEqual({ ranks: [1] });
    // Its captures all taken out: nowhere.
    expect(readPlace(both, mark({ capture: 'z', row: 0 }))).toBeUndefined();
  });
});
