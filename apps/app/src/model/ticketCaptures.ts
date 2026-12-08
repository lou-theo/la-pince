import type { ReceiptCaptureOcr, ReceiptOrderName, ReceiptReading, ReceiptRow } from '@la-pince/core';

import type { ReadMark } from './operationForm.ts';

// The captures of an expense with a receipt while they are read, on the expense's step: which are read, what the reader says, and what the band
// of the captures shows (decision of the import, points 12 and 22).

/** A capture chosen, by the key the import gives it, with what the reader read on it once read. */
export interface TicketCapture {
  readonly key: string;
  readonly ocr?: ReceiptCaptureOcr;
}

/** What stops the reading: offline without the reader kept on the phone, or a reader that failed twice. */
export type ReaderTrouble = 'offline' | 'failed';

export interface TicketCaptures {
  /** In the order they were chosen, those nothing was recognized on taken out. */
  readonly captures: readonly TicketCapture[];
  /** The reader was not kept on the phone as the reading started: it downloads before the first capture is read. */
  readonly preparing: boolean;
  readonly trouble: ReaderTrouble | undefined;
  /** Captures taken out because nothing was recognized on them (or no picture could be drawn), until the message is closed. */
  readonly invalid: number;
  /** The reading of the captures read, the last one, and the keys of its captures in its order. */
  readonly reading?: ReceiptReading;
  readonly readingKeys: readonly string[];
  /** The read lines that went with the capture taken out last by its cross. */
  readonly removedLines: number;
  /**
   * The captures a saved expense already keeps, by their keys: never read by the reader, their readings kept with them come first in `reading`. In
   * `captures` too, first, when the bands show them with those added; none during an import.
   */
  readonly kept?: readonly string[];
}

export const noCaptures: TicketCaptures = { captures: [], preparing: false, trouble: undefined, invalid: 0, removedLines: 0, readingKeys: [] };

export type CapturesAction =
  | { readonly type: 'add'; readonly keys: readonly string[] }
  | { readonly type: 'prepare'; readonly key: string }
  | { readonly type: 'read'; readonly key: string; readonly ocr: ReceiptCaptureOcr }
  | { readonly type: 'invalid'; readonly keys: readonly string[] }
  | { readonly type: 'trouble'; readonly key: string; readonly trouble: ReaderTrouble }
  | { readonly type: 'retry' }
  | { readonly type: 'remove'; readonly key: string; readonly removedLines: number }
  | { readonly type: 'reading'; readonly reading: ReceiptReading; readonly keys: readonly string[]; readonly kept?: readonly string[] }
  | { readonly type: 'acknowledge' | 'clear' };

export function capturesReducer(state: TicketCaptures, action: CapturesAction): TicketCaptures {
  switch (action.type) {
    case 'add':
      return { ...state, captures: [...state.captures, ...action.keys.map((key) => ({ key }))], removedLines: 0 };
    case 'prepare':
      return has(state, action.key) ? { ...state, preparing: true } : state;
    case 'read':
      // A capture taken out while it was read: what was read on it goes.
      return {
        ...state,
        preparing: false,
        captures: state.captures.map((capture) => (capture.key === action.key ? { key: capture.key, ocr: action.ocr } : capture)),
      };
    case 'invalid': {
      const captures = state.captures.filter((capture) => !action.keys.includes(capture.key));
      return { ...state, preparing: false, captures, invalid: state.invalid + state.captures.length - captures.length };
    }
    case 'trouble':
      // A capture taken out while it was read, the expense maybe gone back to a plain one and a new import begun: its failure is not theirs. A new
      // state all the same, for the capture waiting behind it to start.
      return has(state, action.key) ? { ...state, trouble: action.trouble } : { ...state };
    case 'retry':
      return { ...state, trouble: undefined };
    case 'remove':
      return { ...state, captures: state.captures.filter((capture) => capture.key !== action.key), removedLines: action.removedLines };
    case 'reading': {
      // A reading without captures kept clears them: the expense saved may have lost them all, its next captures an import of its own.
      const read = { ...state, reading: action.reading, readingKeys: action.keys };
      if (action.kept !== undefined) {
        return { ...read, kept: action.kept };
      }
      const { kept, ...plain } = read;
      return kept === undefined ? read : plain;
    }
    case 'acknowledge':
      return { ...state, invalid: 0 };
    case 'clear':
      return noCaptures;
  }
}

const has = (state: TicketCaptures, key: string) => state.captures.some((capture) => capture.key === key);

/** The captures the reader reads, those a saved expense already keeps left out, and the keys of those the last reading read. */
function ownCaptures(state: TicketCaptures): { readonly added: readonly TicketCapture[]; readonly readKeys: readonly string[] } {
  const kept = state.kept ?? [];
  return {
    added: state.captures.filter((capture) => !kept.includes(capture.key)),
    readKeys: state.readingKeys.filter((key) => !kept.includes(key)),
  };
}

/**
 * The capture the reader reads next: the first not read yet, once the order read on those before it has come, so that several orders mixed pause
 * the captures left; none while the reader is stopped.
 */
export function nextToRead(state: TicketCaptures): TicketCapture | undefined {
  const { added, readKeys } = ownCaptures(state);
  const read = added.filter((capture) => capture.ocr !== undefined).map((capture) => capture.key);
  const come = read.length === readKeys.length && read.every((key, index) => readKeys[index] === key);
  return state.trouble === undefined && come && state.reading?.kind !== 'severalOrders'
    ? added.find((capture) => capture.ocr === undefined)
    : undefined;
}

/** How one of several orders mixed is named (decision of the import, point 12): `title` its restaurant, else its number, else its total. */
export type OrderName =
  | { readonly kind: 'title'; readonly title: string }
  | { readonly kind: 'number'; readonly number: string }
  | { readonly kind: 'total'; readonly total: number }
  | { readonly kind: 'unnamed' };

const fields = ['title', 'orderNumber', 'total'] as const;

function named(order: ReceiptOrderName, field: (typeof fields)[number]): OrderName | undefined {
  const { title, orderNumber, total } = order;
  if (field === 'title') {
    return title === undefined ? undefined : { kind: 'title', title };
  }
  if (field === 'orderNumber') {
    return orderNumber === undefined ? undefined : { kind: 'number', number: orderNumber };
  }
  return total === undefined ? undefined : { kind: 'total', total };
}

/**
 * The names of several orders mixed: the first of restaurant, number and total that every order has and that tells them all apart (two orders of
 * Uber Eats, whose receipt does not name the restaurant, both come as « Uber Eats »); without one, each order by the first it has.
 */
export function orderNames(orders: readonly ReceiptOrderName[]): OrderName[] {
  for (const field of fields) {
    const names = orders.flatMap((order) => named(order, field) ?? []);
    if (names.length === orders.length && new Set(orders.map((order) => order[field])).size === orders.length) {
      return names;
    }
  }
  return orders.map((order) => fields.map((field) => named(order, field)).find((name) => name !== undefined) ?? { kind: 'unnamed' });
}

/**
 * What the band of the captures says on the expense's step: nothing recognized on any capture (`invalid`); the reader stopped, offline or
 * failed; the reader downloading, then « capture k sur n »; several orders mixed, named; or the captures read.
 */
export type TicketBand =
  | { readonly kind: 'invalid' }
  | { readonly kind: 'offline'; readonly count: number }
  | { readonly kind: 'failed' }
  | { readonly kind: 'preparing' }
  | { readonly kind: 'reading'; readonly current: number; readonly total: number }
  | { readonly kind: 'severalOrders'; readonly orders: readonly OrderName[] }
  | { readonly kind: 'read'; readonly count: number };

export function ticketBand(state: TicketCaptures): TicketBand {
  const { captures, trouble, reading } = state;
  if (captures.length === 0) {
    return { kind: 'invalid' };
  }
  // Paused before the captures left to read, so that the crosses are there to keep one order.
  if (reading?.kind === 'severalOrders') {
    return { kind: 'severalOrders', orders: orderNames(reading.orders) };
  }
  // Those a saved expense keeps are never read: only those added after them count.
  const { added, readKeys } = ownCaptures(state);
  if (trouble === 'offline') {
    return { kind: 'offline', count: added.filter((capture) => capture.ocr === undefined).length };
  }
  if (trouble === 'failed') {
    return { kind: 'failed' };
  }
  const read = added.filter((capture) => capture.ocr !== undefined).length;
  // Read, a capture is under way until the order read on all of them reaches the form.
  if (read < added.length || readKeys.length !== added.length) {
    const before = captures.length - added.length;
    return state.preparing ? { kind: 'preparing' } : { kind: 'reading', current: before + Math.min(read + 1, added.length), total: captures.length };
  }
  return { kind: 'read', count: captures.length };
}

/** Whether the split's step may open: every capture read into one order. */
export function readyToSplit(state: TicketCaptures): boolean {
  return ticketBand(state).kind === 'read' && state.reading?.kind === 'order';
}

/**
 * Where the sheet of a read line says it was read (« Lu sur la capture 2 »): the ranks of its captures in the band, and the row of the first one to
 * show cut out of its picture, with the size of the picture the reading was made on; none for a line of no capture left.
 */
export interface ReadPlace {
  readonly ranks: readonly number[];
  readonly row?: {
    readonly capture: string;
    readonly box: ReceiptRow['box'];
    /** The options printed under a dish, outside its box. */
    readonly options: number;
    readonly width: number;
    readonly height: number;
  };
}

export function readPlace(state: TicketCaptures, mark: ReadMark): ReadPlace | undefined {
  const read = state.captures.flatMap((capture, index) => {
    const source = mark.sources.find((candidate) => candidate.capture === capture.key);
    return source === undefined ? [] : [{ capture, rank: index + 1, row: source.row }];
  });
  const [first] = read;
  if (first === undefined) {
    return undefined;
  }
  const ranks = read.map(({ rank }) => rank);
  const { capture, row } = first;
  const printed = state.reading?.captures[state.readingKeys.indexOf(capture.key)]?.rows[row];
  return capture.ocr === undefined || printed === undefined
    ? { ranks }
    : {
        ranks,
        row: { capture: capture.key, box: printed.box, options: printed.options?.length ?? 0, width: capture.ocr.width, height: capture.ocr.height },
      };
}
