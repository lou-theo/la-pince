import {
  MAX_RECEIPT_CAPTURES,
  readReceiptOrder,
  type ReceiptCaptureRead,
  type ReceiptReading,
  type ReceiptRow,
  type ReceiptRowRole,
  type TotalCheck,
} from '@la-pince/core';

import { discountsSum, type FormState, type ItemDraft, type ReadMark, typedCents } from './operationForm.ts';
import { noCaptures, type TicketCapture, type TicketCaptures } from './ticketCaptures.ts';
import {
  choicesDescription,
  type KeptNote,
  linesOf,
  type OrderLine,
  paidFor,
  type Reading,
  sharesSource,
  type TicketAction,
  ticketReducer,
  totalBanner,
  withoutReceipt,
  withReading,
} from './ticketImport.ts';

// The captures of an expense with a receipt once they are kept or shown: the viewer of a capture and what it lists, taking a capture out, an expense
// saved with its captures reopened and matched with their readings, captures added to it, which captures it keeps, and a kept capture that is missing.

/** How a row read on a capture is framed: by what it was read as, the total and the subtotal alike, or « Déjà lu » when another capture showed it. */
export type FrameKind = 'dish' | 'fee' | 'discount' | 'sum' | 'info' | 'alreadyRead';

export interface Frame {
  /** The row, by its place in the capture's reading. */
  readonly row: number;
  /** In pixels of the image the reading was made on: the original during an import, the JPEG kept afterwards. */
  readonly box: ReceiptRow['box'];
  readonly kind: FrameKind;
}

/** A row of the list under a capture. */
export interface ViewerLine {
  readonly row: number;
  readonly role: ReceiptRowRole;
  /** A line of the order: its label in the form, or as read once taken out of the form; anything else, as printed. */
  readonly label: string;
  /**
   * A dish: the description of its first separate amount in the form, as its label, or its choices read when none of the form is matched with it
   * (decision of the import, point 23).
   */
  readonly description?: string;
  /** A date: the day read, in ISO. */
  readonly day?: string;
  /** Its line was counted on another capture (« compté une fois »). */
  readonly alreadyRead: boolean;
  /** A line of the order: what the form says, as typed and not as read (a price corrected by hand); a sum: as read. None when nothing tells it. */
  readonly amount?: number;
  /** Several separate amounts for one row (« Gyoza 2 × 6,50 € »): how many, and the amount of each when they are all the same. */
  readonly units?: { readonly count: number; readonly each: number | undefined };
  /** The separate amounts of the form it gives, by their place: one opens its sheet; none for a line taken out by hand, or what is not a line. */
  readonly items: readonly number[];
}

/** What the viewer shows of a capture: its frames, its list (« 7 lignes »), and the state of the total (« 6,00 € de trop »), none on a form without `receipt`. */
export interface CaptureView {
  readonly frames: readonly Frame[];
  readonly lines: readonly ViewerLine[];
  readonly check: TotalCheck | undefined;
}

const INFO_ORDER: readonly ReceiptRowRole[] = ['title', 'orderNumber', 'date'];
const isInfo = (role: ReceiptRowRole) => INFO_ORDER.includes(role);
const isSum = (role: ReceiptRowRole) => role === 'total' || role === 'subtotal';

/** How a row is framed on its capture, and marked in the list under it. */
export function frameKind(role: ReceiptRowRole, alreadyRead: boolean): FrameKind {
  if (alreadyRead) {
    return 'alreadyRead';
  }
  if (isSum(role)) {
    return 'sum';
  }
  return role === 'dish' || role === 'fee' || role === 'discount' ? role : 'info';
}

function keyOf(captures: readonly string[], capture: number): string {
  const key = captures[capture];
  if (key === undefined) {
    throw new RangeError(`no key for capture ${String(capture)}`);
  }
  return key;
}

const amountOf = (item: ItemDraft) => typedCents(item.amount) ?? 0;
const sumOf = (items: readonly ItemDraft[]) => items.reduce((sum, item) => sum + amountOf(item), 0);

/**
 * The viewer of capture `capture` of `reading`, `captures` giving the key of each capture as the form's read lines name them. A row is framed by what
 * it was read as; a restaurant, a number or a date that a useful capture before it already shows is neither framed nor listed, like the fixed
 * header of a receipt. The list gives the restaurant, the number and the date first, then the rows in their order; a line of the
 * order with what the form now says of it and the separate amounts that give it.
 */
export function captureView(
  state: FormState,
  reading: ReceiptReading,
  { captures, capture }: { captures: readonly string[]; capture: number },
): CaptureView {
  const key = keyOf(captures, capture);
  const rows = reading.captures[capture]?.rows ?? [];
  const order = reading.kind === 'order' ? reading.order : undefined;
  const said = (row: ReceiptRow) => row.day ?? row.text;
  const seenBefore = (info: ReceiptRow) =>
    reading.captures
      .slice(0, capture)
      .some((other) => !other.useless && other.rows.some((row) => row.role === info.role && said(row) === said(info)));
  // The sums as the order retained them: the total may be its other reading, which made the lines land on it.
  const sums: Partial<Record<ReceiptRowRole, number | undefined>> = { total: order?.total, subtotal: order?.subtotal };
  const frames: Frame[] = [];
  const lines: ViewerLine[] = [];
  rows.forEach((row, index) => {
    // A voucher that pays the whole order is a payment, no line of the order.
    const payment = row.voucher === true && order !== undefined && row.line === undefined;
    if (payment || (isInfo(row.role) && seenBefore(row))) {
      return;
    }
    frames.push({ row: index, box: row.box, kind: frameKind(row.role, row.alreadyRead) });
    const items: number[] = [];
    const given: ItemDraft[] = [];
    state.items.forEach((item, place) => {
      if (item.read?.sources.some((source) => source.capture === key && source.row === index) === true) {
        items.push(place);
        given.push(item);
      }
    });
    const line = row.line === undefined || order === undefined ? undefined : order[row.line.list][row.line.index];
    const [first] = given;
    const amount = first === undefined ? (isSum(row.role) ? (sums[row.role] ?? row.amount) : undefined) : sumOf(given);
    const amounts = new Set(given.map(amountOf));
    const each = amounts.size === 1 ? [...amounts][0] : undefined;
    const description =
      first === undefined
        ? line !== undefined && 'quantity' in line
          ? choicesDescription(line.options ?? [])
          : undefined
        : row.role === 'dish'
          ? first.description?.trim()
          : undefined;
    lines.push({
      row: index,
      role: row.role,
      label: first?.label ?? line?.label ?? row.text,
      ...(description === undefined || description === '' ? {} : { description }),
      ...(row.day === undefined ? {} : { day: row.day }),
      alreadyRead: row.alreadyRead,
      ...(amount === undefined ? {} : { amount }),
      ...(given.length > 1 ? { units: { count: given.length, each } } : {}),
      items,
    });
  });
  // The restaurant, the number and the day, then the rows in their order: one key, the rank first.
  const rank = (line: ViewerLine) => (isInfo(line.role) ? INFO_ORDER.indexOf(line.role) : INFO_ORDER.length) * rows.length + line.row;
  return { frames, lines: lines.toSorted((left, right) => rank(left) - rank(right)), check: totalBanner(state)?.check };
}

/** A line of the form that leaves with a capture: its label, its list, the sum of its separate amounts and their places. */
export interface LeavingLine {
  readonly list: ReadMark['list'];
  readonly label: string;
  readonly amount: number;
  readonly items: readonly number[];
}

/**
 * The sheet that takes capture `capture` (its key) out (« Retirer la capture 2 ? »): the read lines seen on that capture only, which leave with it,
 * each line once whatever its quantity, in the form's order; `toRest`, the amounts to pay among them, which go to the rest (« Leur montant (9,98 €)
 * va au reste »), and `discounts`, the discounts among them. Lines seen on another capture too stay.
 */
export function captureRemoval(
  state: FormState,
  capture: string,
): { readonly lines: readonly LeavingLine[]; readonly toRest: number; readonly discounts: number } {
  const lines: LeavingLine[] = [];
  const marks: ReadMark[] = [];
  state.items.forEach((item, place) => {
    const { read } = item;
    if (read?.sources.every((source) => source.capture === capture) !== true) {
      return;
    }
    // The articles of one line share its rows.
    const index = marks.findIndex((mark) => mark.list === read.list && sharesSource(mark.sources, read.sources));
    const line = lines[index];
    if (line === undefined) {
      marks.push(read);
      lines.push({ list: read.list, label: item.label, amount: amountOf(item), items: [place] });
    } else {
      lines[index] = { ...line, amount: line.amount + amountOf(item), items: [...line.items, place] };
    }
  });
  const total = (discount: boolean) => lines.reduce((sum, line) => sum + ((line.list === 'discounts') === discount ? line.amount : 0), 0);
  return { lines, toRest: total(false), discounts: total(true) };
}

/** An article of a line of the order: the line, its rank among the line's articles, and its amount read. */
interface Unit {
  readonly line: OrderLine;
  readonly unit: number;
  readonly amount: number;
}

const markOf = ({ line, unit, amount }: Unit, touched: boolean): ReadMark => ({ list: line.list, sources: line.sources, unit, amount, touched });

/** Whether a separate amount typed can be a line of this list: a discount for a discount, an amount to pay for a dish or a fee. */
const fitsList = (item: ItemDraft, list: ReadMark['list']) => (item.discount === true) === (list === 'discounts');

/**
 * The passes over all the articles that take a separate amount of the same list and label. A saved one reopened (`reopening`) has the description
 * read, as its label, the amount telling apart two of the same: a description retouched does not match, so that two dishes of the same name and
 * price never cross, even with the capture of one not loaded yet. A line typed taken by a line read for the first time (`adding`) has its amount,
 * one of the same description first, then any.
 */
const PASSES = {
  reopening: [
    { byDescription: true, byAmount: true },
    { byDescription: true, byAmount: false },
  ],
  adding: [
    { byDescription: true, byAmount: true },
    { byDescription: false, byAmount: true },
  ],
} as const;

/**
 * The separate amounts not read that the articles of `lines` take, each once, in the order's order, as `PASSES` goes (decision of the import,
 * point 31), `sameAmount` for a line typed taken by a line read for the first time. One taken is read and retouched (a line of the person's own);
 * `left` gives the articles that took none.
 */
function adopt(items: readonly ItemDraft[], lines: readonly OrderLine[], sameAmount: boolean): { items: ItemDraft[]; left: Unit[] } {
  const units = lines.flatMap((line) => line.amounts.map((amount, unit): Unit => ({ line, unit, amount })));
  const taken = new Map<number, Unit>();
  const take = (unit: Unit, { byDescription, byAmount }: { readonly byDescription: boolean; readonly byAmount: boolean }) => {
    const place = items.findIndex(
      (item, index) =>
        item.read === undefined &&
        !taken.has(index) &&
        fitsList(item, unit.line.list) &&
        item.label.trim() === unit.line.label.trim() &&
        (!byDescription || (item.description ?? '').trim() === (unit.line.description ?? '').trim()) &&
        (!byAmount || typedCents(item.amount) === unit.amount),
    );
    if (place >= 0) {
      taken.set(place, unit);
    }
  };
  const left = () => {
    const used = new Set(taken.values());
    return units.filter((unit) => !used.has(unit));
  };
  for (const pass of sameAmount ? PASSES.adding : PASSES.reopening) {
    for (const unit of left()) {
      take(unit, pass);
    }
  }
  return {
    items: items.map((item, index) => {
      const unit = taken.get(index);
      return unit === undefined ? item : { ...item, read: { ...markOf(unit, true), ...(sameAmount ? { adopted: true as const } : {}) } };
    }),
    left: left(),
  };
}

/**
 * What was paid for the order, discounts in the form taking something off it: not a total paid typed but the import's own amount, kept once a discount
 * changed by hand left, which no reading replaces.
 */
function isPaidWithDiscounts(state: FormState, paid: number | undefined): boolean {
  return paid !== undefined && typedCents(state.amount) === paid && discountsSum(state) > 0;
}

/**
 * An expense saved with its captures, reopened: its form (`editForm`) with each separate amount matched with a line read on the captures,
 * `captures` giving the key of each capture of `reading`, of the same list (a discount for a discount) and the same label, the description and
 * the amount telling apart two of the same label. One matched is read and retouched: a later reading keeps it as it is, and a fee or a discount
 * no longer follows the members checked. A line read that none matches was taken out by hand: it does not come back with a later reading, nor
 * counts in the amount read. The separate amounts keep their order, so that the form reopened unchanged says what was saved. A form already
 * matched stays as it is.
 */
export function reopened(state: FormState, reading: ReceiptReading, captures: readonly string[]): FormState {
  if (state.receipt !== undefined) {
    return state;
  }
  if (reading.kind !== 'order') {
    return { ...state, receipt: { dismissed: [] } };
  }
  const { items, left } = adopt(state.items, linesOf(reading.order, captures), false);
  const off = left.reduce((sum, unit) => sum + (unit.line.list === 'discounts' ? unit.amount : 0), 0);
  const orderAmount = reading.order.amount === undefined ? undefined : reading.order.amount - off;
  // The amount saved is the one read: a read discount that leaves later comes off it, so that what was paid stays, as during an import.
  const read = orderAmount !== undefined && typedCents(state.amount) === orderAmount;
  const own = !read && isPaidWithDiscounts(state, paidFor(reading.order));
  return {
    ...state,
    items,
    receipt: {
      ...(orderAmount === undefined ? {} : { orderAmount }),
      ...(read ? { amount: state.amount } : {}),
      ...(own ? { ownAmount: state.amount } : {}),
      dismissed: left.map((unit) => markOf(unit, false)),
    },
  };
}

/**
 * The form of a saved expense once its captures change (a capture added after the others, or one taken out), `reading` reading again the captures
 * kept, from their readings kept, with those added (`readReceiptOrder`), `captures` the key of each: the lines already in the form stay as they
 * are, those read nowhere any more leave; a line read for the first time takes a separate amount typed of the same list, label and amount rather
 * than coming twice, otherwise it comes new, a dish to assign. Its day stays the one saved, whatever the reading says, and a split by shares
 * stays one.
 */
export function withSavedReading(state: FormState, reading: ReceiptReading, captures: readonly string[]): Reading {
  const lines = reading.kind === 'order' ? linesOf(reading.order, captures) : [];
  // A line typed that a capture added took, read nowhere any more: typed again, as before the capture came.
  const typedAgain = state.items.map((item): ItemDraft => {
    const { read, ...typed } = item;
    return read?.adopted === true && !lines.some((line) => sharesSource(read.sources, line.sources)) ? typed : item;
  });
  const known = [...typedAgain.flatMap((item) => (item.read === undefined ? [] : [item.read])), ...(state.receipt?.dismissed ?? [])];
  const fresh = lines.filter((line) => !known.some((mark) => sharesSource(mark.sources, line.sources)));
  const { items } = adopt(typedAgain, fresh, true);
  // No `today`: the day saved was chosen, a reading never replaces it.
  const next = withReading({ ...state, items }, reading, { captures, today: '' });
  // A reading puts the form in a split by amounts, which would share the rest equally instead of by the shares saved.
  const mode = state.mode === 'weights' ? state.mode : next.state.mode;
  return { ...next, state: { ...next.state, mode } };
}

/**
 * The captures a saved expense keeps once a capture is added or taken out: `stored` those it kept, in their order, then those `reading` read
 * for the first time, each by its key in `captures`; a capture whose lines all show on the others kept is not kept, judged over them all, those
 * kept before included, as `reading` judges them (`useless`), so `reading` reads the captures kept first, then those added. A capture kept whose reading is
 * missing (`captureAbsence`) is not judged and stays until taken out by hand. The first `MAX_RECEIPT_CAPTURES` useful are kept; past them, those
 * kept before all stay, useless or not, since the capture that shows their lines may be one left out; `leaving` gives those kept before that are
 * not any more, `useful` the number of useful ones (« 10 captures sur 12 gardées »), `overCap` those of them left out.
 */
export function capturesKept({ stored, reading, captures }: { stored: readonly string[]; reading: ReceiptReading; captures: readonly string[] }): {
  readonly kept: readonly string[];
  readonly leaving: readonly string[];
  readonly useful: number;
  readonly overCap: number;
} {
  const useless = (key: string) => reading.captures[captures.indexOf(key)]?.useless === true;
  const added = captures.filter((key) => !stored.includes(key) && !useless(key));
  const useful = [...stored.filter((key) => !useless(key)), ...added];
  const kept = useful.length > MAX_RECEIPT_CAPTURES ? [...stored, ...added].slice(0, MAX_RECEIPT_CAPTURES) : useful;
  return {
    kept,
    leaving: stored.filter((key) => !kept.includes(key)),
    useful: useful.length,
    overCap: useful.filter((key) => !kept.includes(key)).length,
  };
}

/**
 * Why a kept capture cannot be shown: the phone is offline and does not have it, the server does not have it (`404 capture_not_found`), or what
 * came back cannot be read.
 */
export type CaptureProblem = 'offline' | 'notFound' | 'unreadable';

/** `passing`: it may still come (« Visible une fois en ligne »); `lasting`: it will not (« Capture introuvable »). */
export type CaptureAbsence = 'passing' | 'lasting';

// KV may answer that a key written in another place is missing for about a minute, and keeps that answer in its cache: ten minutes cover it.
export const PASSING_ABSENCE_MS = 10 * 60 * 1000;

/**
 * Whether a kept capture is missing for a while or for good: offline, for a while; not found for less than ten minutes since `missingSince`, when
 * this phone first found it missing, on its own clock, for a while; not found for longer, or unreadable, for good.
 */
export function captureAbsence(problem: CaptureProblem, { missingSince, now }: { missingSince: number; now: number }): CaptureAbsence {
  if (problem === 'offline') {
    return 'passing';
  }
  // Not the moment the version was recorded: a phone stamps it when the version is entered, offline perhaps, long before its captures are sent.
  return problem === 'notFound' && now - missingSince < PASSING_ABSENCE_MS ? 'passing' : 'lasting';
}

/**
 * Whether a capture can be added to a saved expense, given what this phone has of each capture it `cited` (`kept`, by its version) and why one is
 * missing: refused while one is not loaded yet or missing for a while, its reading needed to merge the new one; otherwise allowed, with a warning
 * that offers to take out those `lost` for good, by their versions.
 */
export function captureAdding(
  cited: readonly string[],
  kept: ReadonlyMap<string, KeptCapture>,
  missing: (key: string) => { readonly absence: CaptureAbsence } | undefined,
): { readonly kind: 'refused' } | { readonly kind: 'allowed'; readonly lost: readonly string[] } {
  if (cited.some((key) => !kept.has(key) || missing(key)?.absence === 'passing')) {
    return { kind: 'refused' };
  }
  return { kind: 'allowed', lost: cited.filter((key) => missing(key)?.absence === 'lasting') };
}

/** A capture a saved expense keeps, as this phone has it: its reading kept and the size of its picture, each once there. */
export interface KeptCapture {
  readonly reading?: ReceiptCaptureRead;
  readonly size?: { readonly width: number; readonly height: number };
}

/**
 * The captures `cited` by a saved expense, by their versions, as the bands and the viewer show them: each one read once its picture is there, its
 * picture's size standing for what an import's reader gives (a kept reading has its boxes in the pixels of that picture); the order read again
 * from the readings this phone has, without reading any image, none without a reading.
 */
export function keptTicket(cited: readonly string[], kept: ReadonlyMap<string, KeptCapture>): TicketCaptures {
  const captures = cited.map((key): TicketCapture => {
    const size = kept.get(key)?.size;
    return size === undefined
      ? { key }
      : { key, ocr: { ...size, page: { area: { x0: 0, y0: 0, x1: size.width, y1: size.height }, lines: [] }, prices: null } };
  });
  const read = cited.flatMap((key) => {
    const reading = kept.get(key)?.reading;
    return reading === undefined ? [] : [{ key, reading }];
  });
  const readingKeys = read.map(({ key }) => key);
  return {
    ...noCaptures,
    captures,
    readingKeys,
    kept: cited,
    ...(read.length === 0 ? {} : { reading: readReceiptOrder(read.map(({ reading }) => reading)) }),
  };
}

/**
 * The captures of a saved expense with those added to it, as the bands and the viewer show them: those it keeps (`keptTicket`), then those added,
 * in the order they were chosen; the order read on them all once an added one is read, until then the one read on those kept.
 */
export function withAdded(kept: TicketCaptures, added: TicketCaptures): TicketCaptures {
  const { reading, readingKeys } = added.reading === undefined ? kept : added;
  return {
    ...added,
    ...(reading === undefined ? {} : { reading }),
    readingKeys,
    captures: [...kept.captures, ...added.captures],
    kept: kept.captures.map((capture) => capture.key),
  };
}

/**
 * What the bands say a saved expense will keep of its captures once some are added (decision of the import, point 19), judged over them all, those
 * kept before included (`capturesKept`): how many, the ranks in the band of those that bring nothing new, a capture kept before among them leaving
 * the version, and the useful ones past ten. None while no capture is added: those kept are kept already, nothing changes.
 */
export function keptAfterAdding(captures: TicketCaptures): KeptNote | undefined {
  const { kept: stored, reading, readingKeys } = captures;
  if (stored === undefined || reading === undefined || captures.captures.every((capture) => stored.includes(capture.key))) {
    return undefined;
  }
  const { kept, overCap } = capturesKept({ stored, reading, captures: readingKeys });
  const useless = captures.captures.flatMap((capture, index) =>
    reading.captures[readingKeys.indexOf(capture.key)]?.useless === true && !kept.includes(capture.key) ? [index + 1] : [],
  );
  return { kind: 'kept', kept: kept.length, useless, overCap };
}

/**
 * The captures added to a saved expense, by their ranks in the band, and the read lines of the form seen on them alone, those they brought
 * (« Capture 2 ajoutée : 3 lignes nouvelles »), a line typed that they took (`adopted`) not among them; none while no capture is added.
 */
export function addedNote(state: FormState, captures: TicketCaptures): { readonly ranks: readonly number[]; readonly lines: number } | undefined {
  const { kept } = captures;
  const added = captures.captures.flatMap((capture, index) =>
    kept === undefined || kept.includes(capture.key) ? [] : [{ ...capture, rank: index + 1 }],
  );
  if (added.length === 0) {
    return undefined;
  }
  const keys = added.map((capture) => capture.key);
  const lines = state.items.filter(
    ({ read }) => read !== undefined && read.adopted !== true && read.sources.every((source) => keys.includes(source.capture)),
  ).length;
  return { ranks: added.map((capture) => capture.rank), lines };
}

/**
 * What « Modifier la dépense » does beside the import's actions, on an expense saved with its captures: `reopen` matches the form with the reading
 * of its captures (`reopened`), and with a reading that comes later (`rematched`); `removeCapture` takes a capture out (decision of the import,
 * point 32), `reading` and `captures` the order read on those left: the lines read on it alone leave, their amount to the rest, and the next
 * version no longer cites it; the last one out, the expense is a plain one; `addedReading` applies the order read on the captures kept and those
 * added (`withSavedReading`, decision of the import, point 20), or on those kept alone once the added ones are taken out.
 */
export type SavedReceiptAction =
  | TicketAction
  | { readonly type: 'reopen'; readonly reading: ReceiptReading; readonly captures: readonly string[] }
  | { readonly type: 'addedReading'; readonly reading: ReceiptReading; readonly captures: readonly string[] }
  | { readonly type: 'removeCapture'; readonly capture: string; readonly reading: ReceiptReading | undefined; readonly captures: readonly string[] };

/**
 * A form already matched, once the reading of more of its captures comes (loaded after the others): the lines already read, kept or taken out by
 * hand, stay as they are, with the sources the new reading adds, so that a line renamed since keeps its mark; the lines read for the first time
 * are matched as `reopened` does, one that none matches taken out by hand.
 */
function rematched(
  state: FormState & { readonly receipt: NonNullable<FormState['receipt']> },
  reading: ReceiptReading,
  captures: readonly string[],
): FormState {
  if (reading.kind !== 'order') {
    return state;
  }
  const lines = linesOf(reading.order, captures);
  const lineOf = (mark: ReadMark) => lines.find((line) => line.list === mark.list && sharesSource(mark.sources, line.sources));
  // Sources added, never dropped: a reading of fewer captures, one reloaded without its reading, does not forget where a line was read.
  const refresh = (mark: ReadMark): ReadMark => {
    const added = (lineOf(mark)?.sources ?? []).filter((source) => !sharesSource(mark.sources, [source]));
    return added.length === 0 ? mark : { ...mark, sources: [...mark.sources, ...added] };
  };
  const known = state.items.map((item) => (item.read === undefined ? item : { ...item, read: refresh(item.read) }));
  const dismissed = [...state.receipt.dismissed.map(refresh)];
  const fresh = lines.filter(
    (line) =>
      !dismissed.some((mark) => sharesSource(mark.sources, line.sources)) &&
      !known.some((item) => item.read !== undefined && sharesSource(item.read.sources, line.sources)),
  );
  const { items, left } = adopt(known, fresh, false);
  const out = [...dismissed, ...left.map((unit) => markOf(unit, false))];
  // The discounts read and taken out by hand come off the amount read, as in `reopened`: those of this reading only.
  const off = out.reduce((sum, mark) => sum + (mark.list === 'discounts' && lineOf(mark) !== undefined ? mark.amount : 0), 0);
  const orderAmount = reading.order.amount === undefined ? undefined : reading.order.amount - off;
  const { amount: read, ownAmount: own, ...receipt } = state.receipt;
  // The amount read on fewer captures is no longer the order's once another capture changes it: it is matched again, as in `reopened`. A reading
  // of fewer captures than a line was read on, one reloaded without its reading, changes nothing of it.
  const fewer = [...state.items.flatMap((item) => (item.read === undefined ? [] : [item.read])), ...state.receipt.dismissed].some((mark) =>
    mark.sources.every((source) => !captures.includes(source.capture)),
  );
  const changed = !fewer && orderAmount !== undefined && orderAmount !== state.receipt.orderAmount;
  const kept = read !== undefined && (!changed || typedCents(read) === orderAmount) ? read : undefined;
  // The import's own amount, once known, is never the amount read again: a reading of fewer captures can bring the same amount.
  const stillRead =
    own === undefined ? (kept ?? (orderAmount !== undefined && typedCents(state.amount) === orderAmount ? state.amount : undefined)) : undefined;
  const ownAmount = own ?? (stillRead === undefined && isPaidWithDiscounts(state, paidFor(reading.order)) ? state.amount : undefined);
  return {
    ...state,
    items,
    receipt: {
      ...receipt,
      ...(orderAmount === undefined ? {} : { orderAmount }),
      ...(stillRead === undefined ? {} : { amount: stillRead }),
      ...(ownAmount === undefined ? {} : { ownAmount }),
      dismissed: out,
    },
  };
}

/**
 * Whether a capture can be taken out of a saved expense: not while a capture it cites may still bring its reading (not loaded yet, offline without
 * it, not found for a while), the lines read on the others needed to know which of its lines show elsewhere and stay (point 32); a capture lost for
 * good never brings its reading, and does not hold the others back.
 */
export function captureRemovable(
  cited: readonly string[],
  kept: ReadonlyMap<string, KeptCapture>,
  missing: (key: string) => { readonly absence: CaptureAbsence } | undefined,
): boolean {
  return cited.every((key) => kept.has(key) && (kept.get(key)?.reading !== undefined || missing(key)?.absence !== 'passing'));
}

export function savedReceiptReducer(state: FormState, action: SavedReceiptAction): FormState {
  if (action.type === 'reopen') {
    const { receipt } = state;
    return receipt === undefined
      ? reopened(state, action.reading, action.captures)
      : rematched({ ...state, receipt }, action.reading, action.captures);
  }
  if (action.type === 'removeCapture') {
    const { captures = [], ...rest } = state;
    const left = captures.filter((capture) => capture.version !== action.capture);
    if (left.length === 0) {
      return withoutReceipt(rest);
    }
    // Without a reading left, the lines read are those of the capture taken out alone: a reading of nothing takes them out.
    return { ...withSavedReading(rest, action.reading ?? { kind: 'nothing', captures: [] }, action.captures).state, captures: left };
  }
  if (action.type === 'addedReading') {
    return withSavedReading(state, action.reading, action.captures).state;
  }
  return ticketReducer(state, action);
}
