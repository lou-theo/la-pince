import { MAX_RECEIPT_CAPTURES, type ReceiptOrder, type ReceiptReading, type ReceiptSource, type TotalCheck, totalCheck } from '@la-pince/core';

import { centsToInput } from './money.ts';
import {
  discountsSum,
  type FormAction,
  formReducer,
  type FormState,
  type ItemDraft,
  type ReadMark,
  type ReadSource,
  type ReceiptFill,
  savedMode,
  typedCents,
  typedOf,
  typedTotal,
} from './operationForm.ts';

// The form of an expense with a receipt: the lines of the order read on its captures become separate amounts, dishes to assign, fees and discounts
// for the members checked; a later reading (a capture added or taken out before saving) keeps what the person did with the lines already there.

/** A line of the order, in the form's terms: one amount per separate amount it gives (a dish ordered N times gives N). */
export interface OrderLine {
  readonly list: ReadMark['list'];
  readonly label: string;
  readonly amounts: readonly number[];
  readonly sources: readonly ReadSource[];
}

/** What a new reading did to the lines: dishes that came to assign, and read lines taken out with a capture. */
export interface Reading {
  readonly state: FormState;
  readonly addedDishes: number;
  readonly removedDishes: number;
  readonly removedCharges: number;
}

export const sharesSource = (left: readonly ReadSource[], right: readonly ReadSource[]): boolean =>
  left.some((source) => right.some((other) => source.capture === other.capture && source.row === other.row));

const isDish = (item: ItemDraft) => item.read?.list === 'dishes';

/** A fee or a discount read and never retouched: its members are the members checked (decision of the import, point 17). */
const follows = (item: ItemDraft) => item.read !== undefined && item.read.list !== 'dishes' && !item.read.touched;

export function linesOf(order: ReceiptOrder, captures: readonly string[]): OrderLine[] {
  const sources = (read: readonly ReceiptSource[]) =>
    read.map((source) => {
      const capture = captures[source.capture];
      if (capture === undefined) {
        throw new RangeError(`no key for capture ${String(source.capture)}`);
      }
      return { capture, row: source.row };
    });
  const { dishes, fees, discounts } = order;
  return [
    ...dishes.map((dish) => ({ list: 'dishes' as const, label: dish.label, amounts: dish.amounts, sources: sources(dish.sources) })),
    ...fees.map((fee) => ({ list: 'fees' as const, label: fee.label, amounts: [fee.amount], sources: sources(fee.sources) })),
    ...discounts.map((discount) => ({
      list: 'discounts' as const,
      label: discount.label,
      amounts: [discount.amount],
      sources: sources(discount.sources),
    })),
  ];
}

/** The fields that have a value: an optional field is absent, never undefined. */
const withoutUndefined = <T extends object>(record: T) =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };

/** A field the person left empty, or that still says what a reading wrote in it. */
const fromReading = (value: string, filled: string | undefined) => value.trim() === '' || value === filled;

/**
 * A read discount for someone whose amount the person changed: what was paid is then theirs, not the receipt's, and stays when it leaves the form
 * (decision of the import, point 13).
 */
const corrected = (item: ItemDraft) => item.read?.list === 'discounts' && item.members.length > 0 && typedCents(item.amount) !== item.read.amount;

/**
 * The amount once read discounts leave the form, when it is still the one a reading wrote: less those discounts as typed, so that what was paid
 * stays the same (the amount read is the one before them). None when nothing changes.
 */
function lessDiscounts(state: FormState, leaving: readonly ItemDraft[]): string | undefined {
  const off = leaving.reduce(
    (sum, item) => sum + (item.read?.list === 'discounts' && item.members.length > 0 ? (typedCents(item.amount) ?? 0) : 0),
    0,
  );
  const total = typedTotal(state);
  return off === 0 || total === undefined || off >= total || state.amount !== state.receipt?.amount ? undefined : centsToInput(total - off);
}

/**
 * How much a separate amount already in the form is worth keeping for a line read again: retouched, then given to someone, then never touched, then
 * dismissed by hand, which a line kept in the form outweighs.
 */
const worth = (kept: Kept) => (kept.kind === 'dismissed' ? 0 : kept.mark.touched ? 3 : kept.item.members.length > 0 ? 2 : 1);

type Kept = { readonly kind: 'live'; readonly item: ItemDraft; readonly mark: ReadMark } | { readonly kind: 'dismissed'; readonly mark: ReadMark };

/**
 * What each of the `count` articles of a line takes among the separate amounts already in the form for it: the one of its rank (`unit`), the most
 * worth keeping when several have it (two lines the reading now joins); an article still without one, the best of the others; then one retouched or
 * given to someone that would go (a quantity read lower) takes the place of one never touched or dismissed.
 */
function matched(own: readonly Kept[], count: number): (Kept | undefined)[] {
  const taken = new Set<Kept>();
  const best = (candidates: readonly Kept[]) => {
    const [kept] = candidates.filter((candidate) => !taken.has(candidate)).toSorted((left, right) => worth(right) - worth(left));
    if (kept !== undefined) {
      taken.add(kept);
    }
    return kept;
  };
  const chosen = Array.from({ length: count }, (_, unit) => best(own.filter((candidate) => candidate.mark.unit === unit)));
  const filled = chosen.map((kept) => kept ?? best(own));
  for (const left of own.filter((candidate) => !taken.has(candidate) && worth(candidate) >= 2)) {
    const unit = filled.findIndex((kept) => kept !== undefined && worth(kept) <= 1);
    if (unit >= 0) {
      taken.add(left);
      filled[unit] = left;
    }
  }
  return filled;
}

/**
 * The form once a reading of the captures is applied, `captures` giving the key of each capture of the reading, in its order. Each separate amount
 * of a line of the order takes one of those already in the form for that line (a source in common), as `matched` chooses: two lines the reading
 * now joins, or a quantity read lower, keep what the person did. Read lines come first, in
 * the order's order, then those typed by hand. A line never retouched takes the label and amount read, a fee or a discount the members checked; a
 * retouched one stays as it is; one the reading no longer has goes. Title and day are filled when empty or as a reading wrote them, the day also
 * when it is still `today` before any reading; the amount too, or when it is the total paid after discounts, replaced by the amount before them.
 * The amount read counts only the discounts the form keeps, and a read discount that leaves the form comes off an amount still the reading's, one
 * whose amount the person changed leaving that amount theirs. Several orders mixed change nothing.
 */
export function withReading(state: FormState, reading: ReceiptReading, { captures, today }: { captures: readonly string[]; today: string }): Reading {
  if (reading.kind === 'severalOrders') {
    return { state, addedDishes: 0, removedDishes: 0, removedCharges: 0 };
  }
  const order = reading.kind === 'order' ? reading.order : undefined;
  const fill: ReceiptFill = state.receipt ?? { dismissed: [] };
  const pool: Kept[] = [
    ...state.items.flatMap((item): Kept[] => (item.read === undefined ? [] : [{ kind: 'live', item, mark: item.read }])),
    ...fill.dismissed.map((mark): Kept => ({ kind: 'dismissed', mark })),
  ];
  const used = new Set<Kept>();
  const items: ItemDraft[] = [];
  const dismissed: ReadMark[] = [];
  let addedDishes = 0;
  let dismissedOff = 0;
  const lines = order === undefined ? [] : linesOf(order, captures);
  for (const line of lines) {
    const own = pool.filter((kept) => kept.mark.list === line.list && sharesSource(kept.mark.sources, line.sources));
    const choice = matched(
      own.filter((candidate) => !used.has(candidate)),
      line.amounts.length,
    );
    for (const [unit, amount] of line.amounts.entries()) {
      const kept = choice[unit];
      const read: ReadMark = { list: line.list, sources: line.sources, unit, amount, touched: false };
      if (kept !== undefined) {
        used.add(kept);
      }
      if (kept?.kind === 'dismissed') {
        dismissed.push(read);
        dismissedOff += line.list === 'discounts' ? amount : 0;
      } else if (kept?.mark.touched === true) {
        items.push({ ...kept.item, read: { ...read, touched: true } });
      } else {
        addedDishes += kept === undefined && line.list === 'dishes' ? 1 : 0;
        items.push({
          label: line.label,
          amount: centsToInput(amount),
          members: line.list === 'dishes' ? [...(kept?.item.members ?? [])] : [...state.checked],
          ...(line.list === 'discounts' ? { discount: true } : {}),
          read,
        });
      }
    }
  }
  const removed = pool.flatMap((kept) => (kept.kind === 'live' && !used.has(kept) ? [kept.item] : []));
  // A line taken out with its capture, none of its rows read any more; not one joined to another that the reading still has.
  const gone = removed.filter((item) => !lines.some((line) => item.read !== undefined && sharesSource(item.read.sources, line.sources)));
  const title = order?.title !== undefined && fromReading(state.title, fill.title) ? order.title : undefined;
  const dayUntouched = state.date.trim() === '' || state.date === fill.date || (fill.date === undefined && state.date === today);
  const date = order?.date !== undefined && dayUntouched ? order.date : undefined;
  // The amount before the discounts the form still has: one taken out by hand no longer comes off what was paid.
  const amountRead = order?.amount === undefined ? undefined : order.amount - dismissedOff;
  // The total paid typed (seen on a bank account) is the same expense: its amount is the one before discounts.
  const paidTyped = order?.total !== undefined && typedCents(state.amount.trim()) === order.total;
  // A discount the person changed leaves with its capture: what was paid stays theirs, and the amount is no longer the one a reading writes.
  const ownPaid = state.amount === fill.amount && removed.some(corrected);
  const amount =
    amountRead === undefined || ownPaid
      ? lessDiscounts(state, removed)
      : fromReading(state.amount, fill.amount) || paidTyped
        ? centsToInput(amountRead)
        : undefined;
  return {
    state: {
      ...state,
      ...(title === undefined ? {} : { title }),
      ...(date === undefined ? {} : { date }),
      ...(amount === undefined ? {} : { amount }),
      ...(items.length === 0 ? {} : { mode: 'amounts' as const }),
      items: [...items, ...state.items.filter((item) => item.read === undefined)],
      receipt: {
        ...withoutUndefined({
          title: title ?? fill.title,
          date: date ?? fill.date,
          amount: ownPaid ? undefined : (amount ?? fill.amount),
          orderAmount: amountRead,
        }),
        dismissed,
      },
    },
    addedDishes,
    removedDishes: gone.filter(isDish).length,
    removedCharges: gone.filter((item) => !isDish(item)).length,
  };
}

/**
 * What the form of an import does beside `formReducer`: « Partager les N à M » gives every dish without anyone to the members checked; a line
 * opened or replaced in its sheet is retouched; a read line taken out, or all of them by « Remettre à parts égales », does not come back with a
 * later reading, and a read discount that leaves comes off an amount still the reading's (`lessDiscounts`); « Prendre Y » takes the amount read.
 * `reading` applies a reading of the captures (`withReading`), `plain` goes back to a plain expense (`withoutReceipt`). After each action, fees
 * and discounts read and never retouched follow the members checked.
 */
export type TicketAction =
  | FormAction
  | { readonly type: 'assignAll' }
  | { readonly type: 'takeReceiptAmount' }
  | { readonly type: 'plain' }
  | { readonly type: 'openItem'; readonly index: number }
  | { readonly type: 'reading'; readonly reading: ReceiptReading; readonly captures: readonly string[]; readonly today: string };

export function ticketReducer(state: FormState, action: TicketAction): FormState {
  const next = ticketStep(state, action);
  return {
    ...next,
    items: next.items.map((item) =>
      follows(item) && (item.members.length !== next.checked.length || item.members.some((member, index) => member !== next.checked[index]))
        ? { ...item, members: [...next.checked] }
        : item,
    ),
  };
}

const retouched = (item: ItemDraft, read: ReadMark | undefined): ItemDraft =>
  read === undefined ? item : { ...item, read: { ...read, touched: true } };

/**
 * The form at this amount once `leaving` leaves it, the reading's own still, which a later reading may correct; the person's own when a discount
 * they changed leaves an amount the reading's.
 */
function withAmount(state: FormState, amount: string | undefined, leaving: readonly ItemDraft[]): FormState {
  const { receipt } = state;
  if (receipt === undefined) {
    return state;
  }
  if (state.amount === receipt.amount && leaving.some(corrected)) {
    const { title, date, orderAmount, dismissed } = receipt;
    return { ...state, ...(amount === undefined ? {} : { amount }), receipt: { ...withoutUndefined({ title, date, orderAmount }), dismissed } };
  }
  return amount === undefined ? state : { ...state, amount, receipt: { ...receipt, amount } };
}

/** The read lines taken out by hand kept out of later readings, and their discounts out of the amount read, as a later reading counts it. */
function dismissing(state: FormState, leaving: readonly ItemDraft[]): FormState {
  const { receipt } = state;
  const marks = leaving.flatMap((item) => (item.read === undefined ? [] : [item.read]));
  if (receipt === undefined || marks.length === 0) {
    return state;
  }
  const off = leaving.reduce((sum, item) => sum + (item.read?.list === 'discounts' ? item.read.amount : 0), 0);
  const orderAmount = receipt.orderAmount === undefined ? {} : { orderAmount: receipt.orderAmount - off };
  return { ...state, receipt: { ...receipt, ...orderAmount, dismissed: [...receipt.dismissed, ...marks] } };
}

function ticketStep(state: FormState, action: TicketAction): FormState {
  if (action.type === 'reading') {
    return withReading(state, action.reading, { captures: action.captures, today: action.today }).state;
  }
  if (action.type === 'plain') {
    return withoutReceipt(state);
  }
  if (action.type === 'assignAll') {
    return {
      ...state,
      items: state.items.map((item) => (isDish(item) && item.members.length === 0 ? { ...item, members: [...state.checked] } : item)),
    };
  }
  if (action.type === 'openItem') {
    return { ...state, items: state.items.map((item, index) => (index === action.index ? retouched(item, item.read) : item)) };
  }
  if (action.type === 'takeReceiptAmount') {
    const read = state.receipt?.orderAmount;
    if (state.receipt === undefined || read === undefined) {
      return state;
    }
    const amount = centsToInput(read);
    return { ...state, amount, receipt: { ...state.receipt, amount } };
  }
  const next = formReducer(state, action);
  if (action.type === 'item') {
    const read = action.index === undefined ? undefined : state.items[action.index]?.read;
    return { ...next, items: next.items.map((item, index) => (index === action.index ? retouched(item, read) : item)) };
  }
  if (action.type === 'removeItem') {
    const removed = state.items.filter((_, index) => index === action.index);
    return dismissing(withAmount(next, lessDiscounts(state, removed), removed), removed);
  }
  if (action.type === 'equalize') {
    return dismissing(withAmount(next, lessDiscounts(state, state.items), state.items), state.items);
  }
  return next;
}

/**
 * The heading of the list of an import (decision of the import, point 16): the dishes read without anyone (« N plats à attribuer »), with the
 * members checked that « Partager les N à M » would give them to once some dish has someone; or `allAssigned` (« Tout est attribué »). None
 * without a dish read.
 */
export type DishesHeading =
  { readonly kind: 'toAssign'; readonly count: number; readonly shareWith: number | undefined } | { readonly kind: 'allAssigned' };

export function dishesHeading(state: FormState): DishesHeading | undefined {
  const dishes = state.items.filter(isDish);
  if (dishes.length === 0) {
    return undefined;
  }
  const count = dishes.filter((item) => item.members.length === 0).length;
  if (count === 0) {
    return { kind: 'allAssigned' };
  }
  return { kind: 'toAssign', count, shareWith: count < dishes.length ? state.checked.length : undefined };
}

/**
 * What the band of the captures says of the total: every line to pay of the form, read or typed, with or without someone, and the amounts typed for members in a split by amounts, against the
 * amount typed;
 * and that amount against the one read: the receipt's, the one typed without a total read (« le montant saisi »),
 * or another than the receipt's (« Montant tapé X, le ticket dit Y », « Prendre Y »). None outside an import.
 */
export interface TotalBanner {
  readonly check: TotalCheck;
  /** What the lines to pay add up to, and the amount typed they are checked against (« les montants à part font X, le ticket dit Y »). */
  readonly toPay: number;
  readonly typed: number | undefined;
  readonly amount: { readonly kind: 'receipt' | 'entered' } | { readonly kind: 'differs'; readonly typed: number | undefined; readonly read: number };
}

export function totalBanner(state: FormState): TotalBanner | undefined {
  if (state.receipt === undefined) {
    return undefined;
  }
  const typedForMembers = state.mode === 'amounts' ? state.checked : [];
  const toPay = typedForMembers.reduce(
    (sum, member) => sum + (typedCents(typedOf(state, member)) ?? 0),
    state.items.reduce((sum, item) => sum + (item.discount === true ? 0 : (typedCents(item.amount) ?? 0)), 0),
  );
  const typed = typedTotal(state);
  const read = state.receipt.orderAmount;
  return {
    check: totalCheck(toPay, typed),
    toPay,
    typed,
    amount: read === undefined ? { kind: 'entered' } : typed === read ? { kind: 'receipt' } : { kind: 'differs', typed, read },
  };
}

/**
 * What a sheet tells of the total while its amount is typed (« Avec 15,50 € : les lignes font le total. »): the state of the total with this
 * separate amount as the sheet holds it, at `index` or added. Only an amount to pay that reads, on an import whose total is checked, and when it
 * tells something: the form over its total, or an amount other than the line's.
 */
export function sheetCheck(state: FormState, index: number | undefined, draft: ItemDraft): TotalCheck | undefined {
  const now = totalBanner(state);
  const cents = typedCents(draft.amount);
  if (now === undefined || cents === undefined || draft.discount === true || now.check.state === 'unchecked') {
    return undefined;
  }
  const line = index === undefined ? undefined : state.items[index];
  if (now.check.state !== 'excess' && line !== undefined && line.discount !== true && typedCents(line.amount) === cents) {
    return undefined;
  }
  return totalBanner(formReducer(state, { type: 'item', index, item: draft }))?.check;
}

/** The line under the amount when the form holds a discount: « X payés, Y de remise ». None without one. */
export function paidLine(state: FormState): { readonly paid: number; readonly discounts: number } | undefined {
  const total = typedTotal(state);
  const discounts = discountsSum(state);
  return total === undefined || discounts === 0 || discounts >= total ? undefined : { paid: total - discounts, discounts };
}

/**
 * The captures kept with the expense, by their place in the reading: those that bring a line the others do not, as the last reading judges them
 * over all the captures, the first `MAX_RECEIPT_CAPTURES` of them; `useful` counts them all (« 10 captures sur 12 gardées »).
 */
export function capturesToKeep(reading: ReceiptReading): { readonly kept: readonly number[]; readonly useful: number } {
  const useful = reading.captures.flatMap((capture, index) => (capture.useless ? [] : [index]));
  return { kept: useful.slice(0, MAX_RECEIPT_CAPTURES), useful: useful.length };
}

/** Number of read lines in the form, those a return to a plain expense takes out (« Retirer les 2 captures et les 7 lignes lues ? »). */
export function readLines(state: FormState): number {
  return state.items.filter((item) => item.read !== undefined).length;
}

/** Number of read lines seen on that capture only, by its key: those the next reading takes out with it (« 2 lignes lues retirées avec la capture »). */
export function readLinesOn(state: FormState, capture: string): number {
  return state.items.filter((item) => item.read?.sources.every((source) => source.capture === capture) === true).length;
}

/**
 * The form back to a plain expense: the read lines out; title, day, payers, members checked and lines typed kept;
 * the amount too, less the discounts read when it is still the reading's, so that what was paid stays; an equal split when nothing else is left.
 */
export function withoutReceipt(state: FormState): FormState {
  const { receipt, ...rest } = withAmount(state, lessDiscounts(state, state.items), state.items);
  if (receipt === undefined) {
    return state;
  }
  const plain = { ...rest, items: state.items.filter((item) => item.read === undefined) };
  return { ...plain, mode: savedMode(plain) };
}
