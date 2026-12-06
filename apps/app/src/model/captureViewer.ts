import { MAX_RECEIPT_CAPTURES, type ReceiptReading, type ReceiptRow, type ReceiptRowRole, type TotalCheck } from '@la-pince/core';

import { type FormState, type ItemDraft, type ReadMark, typedCents } from './operationForm.ts';
import { linesOf, type OrderLine, type Reading, sharesSource, totalBanner, withReading } from './ticketImport.ts';

// The captures of an expense with a receipt once they are kept or shown: the viewer of a capture and what it lists, taking a capture out, an expense
// saved with its captures reopened and matched with their readings, a capture added to it, which captures it keeps, and a kept capture that is missing.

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

/** What the viewer shows of a capture: its frames, its list (« 7 lignes »), and the state of the total (« 6,00 € de trop »), none outside an import. */
export interface CaptureView {
  readonly frames: readonly Frame[];
  readonly lines: readonly ViewerLine[];
  readonly check: TotalCheck | undefined;
}

const INFO_ORDER: readonly ReceiptRowRole[] = ['title', 'orderNumber', 'date'];
const isInfo = (role: ReceiptRowRole) => INFO_ORDER.includes(role);
const isSum = (role: ReceiptRowRole) => role === 'total' || role === 'subtotal';

function frameKind(role: ReceiptRowRole, alreadyRead: boolean): FrameKind {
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
 * it was read as; a row of the restaurant, the number or the date already read on a capture kept before it is « Déjà lu » and left out of the list,
 * like the fixed header of a receipt. The list gives the restaurant, the number and the date first, then the rows in their order; a line of the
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
  const seenBefore = (role: ReceiptRowRole) =>
    reading.captures.slice(0, capture).some((other) => !other.useless && other.rows.some((row) => row.role === role));
  const frames: Frame[] = [];
  const lines: ViewerLine[] = [];
  rows.forEach((row, index) => {
    const repeated = isInfo(row.role) && seenBefore(row.role);
    frames.push({ row: index, box: row.box, kind: frameKind(row.role, row.alreadyRead || repeated) });
    if (repeated) {
      return;
    }
    const items = state.items.flatMap((item, place) =>
      item.read?.sources.some((source) => source.capture === key && source.row === index) === true ? [place] : [],
    );
    const given = items.flatMap((place) => state.items.slice(place, place + 1));
    const line = row.line === undefined || order === undefined ? undefined : order[row.line.list][row.line.index];
    const [first] = given;
    const amounts = new Set(given.map(amountOf));
    lines.push({
      row: index,
      role: row.role,
      label: first?.label ?? line?.label ?? row.text,
      ...(row.day === undefined ? {} : { day: row.day }),
      alreadyRead: row.alreadyRead,
      ...(first !== undefined ? { amount: sumOf(given) } : isSum(row.role) && row.amount !== undefined ? { amount: row.amount } : {}),
      ...(given.length > 1 ? { units: { count: given.length, each: amounts.size === 1 ? [...amounts][0] : undefined } } : {}),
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

const markOf = ({ line, unit }: Unit, touched: boolean): ReadMark => ({ list: line.list, sources: line.sources, unit, touched });

/** Whether a separate amount typed can be a line of this list: a discount for a discount, an amount to pay for a dish or a fee. */
const fitsList = (item: ItemDraft, list: ReadMark['list']) => (item.discount === true) === (list === 'discounts');

/**
 * The separate amounts not read that the articles of `lines` take, each once, in the order's order: one of the same list and label, the one of the
 * article's amount first over all the articles, then, unless `sameAmount`, any of them. One taken is read and retouched (a line of the person's
 * own); `left` gives the articles that took none.
 */
function adopt(items: readonly ItemDraft[], lines: readonly OrderLine[], sameAmount: boolean): { items: ItemDraft[]; left: Unit[] } {
  const units = lines.flatMap((line) => line.amounts.map((amount, unit): Unit => ({ line, unit, amount })));
  const taken = new Map<number, Unit>();
  const take = (unit: Unit, byAmount: boolean) => {
    const place = items.findIndex(
      (item, index) =>
        item.read === undefined &&
        !taken.has(index) &&
        fitsList(item, unit.line.list) &&
        item.label.trim() === unit.line.label.trim() &&
        (!byAmount || typedCents(item.amount) === unit.amount),
    );
    if (place >= 0) {
      taken.set(place, unit);
    }
  };
  const left = () => units.filter((unit) => ![...taken.values()].includes(unit));
  for (const unit of units) {
    take(unit, true);
  }
  for (const unit of sameAmount ? [] : left()) {
    take(unit, false);
  }
  return {
    items: items.map((item, index) => {
      const unit = taken.get(index);
      return unit === undefined ? item : { ...item, read: markOf(unit, true) };
    }),
    left: left(),
  };
}

/**
 * An expense saved with its captures, reopened (decision of the import, point 46): its form (`editForm`) with each separate amount matched with a
 * line read on the captures, `captures` giving the key of each capture of `reading`, of the same list (a discount for a discount) and the same
 * label, the amount telling apart two of the same label. One matched is read and retouched: a later reading keeps it as it is, and a fee or a
 * discount no longer follows the members checked. A line read that none matches was taken out by hand: it does not come back with a later reading,
 * nor counts in the amount read. The separate amounts keep their order, so that the form reopened unchanged says what was saved.
 */
export function reopened(state: FormState, reading: ReceiptReading, captures: readonly string[]): FormState {
  if (reading.kind !== 'order') {
    return { ...state, receipt: { dismissed: [] } };
  }
  const { items, left } = adopt(state.items, linesOf(reading.order, captures), false);
  const off = left.reduce((sum, unit) => sum + (unit.line.list === 'discounts' ? unit.amount : 0), 0);
  const { amount } = reading.order;
  return {
    ...state,
    items,
    receipt: { ...(amount === undefined ? {} : { orderAmount: amount - off }), dismissed: left.map((unit) => markOf(unit, false)) },
  };
}

/**
 * The form of a saved expense once its captures change (a capture added after the others, or one taken out), `reading` reading again the captures
 * kept, from their readings kept, with those added (`readReceiptOrder`), `captures` the key of each: the lines already in the form stay as they
 * are, those read nowhere any more leave; a line read for the first time takes a separate amount typed of the same list, label and amount rather
 * than coming twice, otherwise it comes new, a dish to assign. Its day stays the one saved, whatever the reading says. `addedLines` counts the
 * separate amounts that came new (« capture 2 ajoutée : 3 lignes nouvelles »).
 */
export function withSavedReading(state: FormState, reading: ReceiptReading, captures: readonly string[]): Reading & { readonly addedLines: number } {
  const known = [...state.items.flatMap((item) => (item.read === undefined ? [] : [item.read])), ...(state.receipt?.dismissed ?? [])];
  const lines = reading.kind === 'order' ? linesOf(reading.order, captures) : [];
  const fresh = lines.filter((line) => !known.some((mark) => sharesSource(mark.sources, line.sources)));
  const { items, left } = adopt(state.items, fresh, true);
  // No `today`: the day saved was chosen, a reading never replaces it.
  const next = withReading({ ...state, items }, reading, { captures, today: '' });
  return { ...next, addedLines: next.addedDishes + left.filter((unit) => unit.line.list !== 'dishes').length };
}

/**
 * The captures a saved expense keeps once a capture is added or taken out (decision of the import, point 47): `stored` those it kept, in their
 * order, then those `reading` read for the first time, each by its key in `captures`; the rule of point 13 over them all, those kept before
 * included, as `reading` judges them (`useless`), so `reading` reads the captures kept first, then those added. A capture kept whose reading is
 * missing (`captureAbsence`) is not judged and stays until taken out by hand. The first `MAX_RECEIPT_CAPTURES` useful are kept; `leaving` gives
 * those kept before that are not any more, `useful` the number of useful ones (« 10 captures sur 12 gardées »).
 */
export function capturesKept({ stored, reading, captures }: { stored: readonly string[]; reading: ReceiptReading; captures: readonly string[] }): {
  readonly kept: readonly string[];
  readonly leaving: readonly string[];
  readonly useful: number;
} {
  const useless = (key: string) => reading.captures[captures.indexOf(key)]?.useless === true;
  const useful = [...stored, ...captures.filter((key) => !stored.includes(key))].filter((key) => !useless(key));
  const kept = useful.slice(0, MAX_RECEIPT_CAPTURES);
  return { kept, leaving: stored.filter((key) => !kept.includes(key)), useful: useful.length };
}

/**
 * Why a kept capture cannot be shown: the phone is offline and does not have it, the server does not have it (`404 capture_not_found`), or what
 * came back cannot be read.
 */
export type CaptureProblem = 'offline' | 'notFound' | 'unreadable';

/** `passing`: it may still come (« Visible une fois en ligne »); `lasting`: it will not (« Capture introuvable »). */
export type CaptureAbsence = 'passing' | 'lasting';

// KV may answer that a key written in another place is missing for about a minute, and keeps that answer in its cache: ten minutes cover it.
const PASSING_ABSENCE_MS = 10 * 60 * 1000;

/**
 * Whether a kept capture is missing for a while or for good (decision of the import, point 51): offline, for a while; not found within ten minutes
 * of `recordedAt`, the moment the version that cites it was recorded, either way around, phones' clocks differing, for a while; not found later or
 * without that moment, or unreadable, for good.
 */
export function captureAbsence(problem: CaptureProblem, { recordedAt, now }: { recordedAt: string | undefined; now: number }): CaptureAbsence {
  if (problem === 'offline') {
    return 'passing';
  }
  const recorded = recordedAt === undefined ? Number.NaN : Date.parse(recordedAt);
  return problem === 'notFound' && Math.abs(now - recorded) < PASSING_ABSENCE_MS ? 'passing' : 'lasting';
}

/**
 * Whether a capture can be added to a saved expense, given what is missing of each capture it keeps (none for one shown): refused while one is
 * missing for a while, its reading needed to merge the new one; otherwise allowed, with a warning that offers to take out those `lost` for good.
 */
export function captureAdding(
  absences: readonly (CaptureAbsence | undefined)[],
): { readonly kind: 'refused' } | { readonly kind: 'allowed'; readonly lost: readonly number[] } {
  if (absences.includes('passing')) {
    return { kind: 'refused' };
  }
  return { kind: 'allowed', lost: absences.flatMap((absence, index) => (absence === 'lasting' ? [index] : [])) };
}
