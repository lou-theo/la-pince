import {
  MAX_ITEM_DESCRIPTION_LENGTH,
  MAX_RECEIPT_CAPTURES,
  type ReceiptOrder,
  type ReceiptReading,
  type ReceiptSource,
  type TotalCheck,
  totalCheck,
} from '@la-pince/core';

import { centsToInput } from './money.ts';
import {
  completionIn,
  countsIn,
  type FormAction,
  formReducer,
  type FormState,
  type ItemDraft,
  paidDiscounts,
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

/**
 * A line of the order, in the form's terms: one amount per separate amount it gives (a dish ordered N times gives N), a dish's choices in its
 * description.
 */
export interface OrderLine {
  readonly list: ReadMark['list'];
  readonly label: string;
  readonly description?: string;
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

/** What « Partager les N à M » gives: the dishes read and those typed for nobody, or on an expense to complete every separate amount to pay. */
const isToAssign = (state: FormState, item: ItemDraft) =>
  state.toComplete === true
    ? item.discount !== true
    : isDish(item) || (state.kind === 'expense' && item.discount !== true && item.members.length === 0);

/** A fee or a discount read and never retouched: its members are the members checked (decision of the import, point 17). */
const follows = (item: ItemDraft) => item.read !== undefined && item.read.list !== 'dishes' && !item.read.touched;

/** A dish's choices joined by commas, as many as fit in a description, cut at a comma; none without a choice. */
export function choicesDescription(options: readonly string[]): string | undefined {
  const kept: string[] = [];
  for (const option of options) {
    if ([...kept, option].join(', ').length > MAX_ITEM_DESCRIPTION_LENGTH) {
      break;
    }
    kept.push(option);
  }
  return kept.length === 0 ? undefined : kept.join(', ');
}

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
    ...dishes.map((dish) => {
      const description = choicesDescription(dish.options ?? []);
      return {
        list: 'dishes' as const,
        label: dish.label,
        ...(description === undefined ? {} : { description }),
        amounts: dish.amounts,
        sources: sources(dish.sources),
      };
    }),
    ...fees.map((fee) => ({ list: 'fees' as const, label: fee.label, amounts: [fee.amount], sources: sources(fee.sources) })),
    ...discounts.map((discount) => ({
      list: 'discounts' as const,
      label: discount.label,
      amounts: [discount.amount],
      sources: sources(discount.sources),
    })),
  ];
}

/** What was paid for the order: its amount less every discount read, a voucher too, which the total printed leaves in. None without a total read. */
export const paidFor = (order: ReceiptOrder): number | undefined =>
  order.amount === undefined ? undefined : order.discounts.reduce<number>((paid, discount) => paid - discount.amount, order.amount);

/** The fields that have a value: an optional field is absent, never undefined. */
const withoutUndefined = <T extends object>(record: T) =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as { [K in keyof T]?: Exclude<T[K], undefined> };

/** A field the person left empty, or that still says what a reading wrote in it. */
const fromReading = (value: string, filled: string | undefined) => value.trim() === '' || value === filled;

/**
 * A read discount for someone whose amount the person changed: what was paid is then theirs, not the receipt's, and stays when it leaves the form
 * (decision of the import, point 13).
 */
const corrected = (state: FormState) => (item: ItemDraft) =>
  item.read?.list === 'discounts' && countsIn(state, item) && typedCents(item.amount) !== item.read.amount;

/**
 * Who the amount is: the one a reading wrote (`receipt.amount`), which a later reading may correct; the import's own (`receipt.ownAmount`), set to
 * keep what was paid once a discount changed by hand left, which no reading replaces and the discounts alone move; or the person's, typed.
 */
const amountOwner = (state: FormState): 'reading' | 'own' | 'typed' =>
  state.receipt === undefined
    ? 'typed'
    : state.amount === state.receipt.amount
      ? 'reading'
      : state.amount === state.receipt.ownAmount
        ? 'own'
        : 'typed';

/** What the read discounts for someone take off what was paid; one typed by hand moves only what was paid, as on any amount typed. */
const readDiscountsSum = (state: FormState) =>
  state.items.reduce(
    (sum, item) => sum + (item.discount === true && item.read !== undefined && countsIn(state, item) ? (typedCents(item.amount) ?? 0) : 0),
    0,
  );

/** The amount of `after` that keeps what was paid in `before`: moved by the read discounts that came, left or changed. None when it would not read. */
function paidKept(before: FormState, after: FormState): string | undefined {
  const total = typedTotal(before);
  const amount = total === undefined ? undefined : total + readDiscountsSum(after) - readDiscountsSum(before);
  return amount === undefined || amount <= 0 ? undefined : centsToInput(amount);
}

/** The receipt with its amount the reading's or the import's own, never both. */
function receiptAt(receipt: ReceiptFill, amount: { readonly amount: string } | { readonly ownAmount: string }): ReceiptFill {
  const { title, date, orderAmount, dismissed } = receipt;
  return { ...withoutUndefined({ title, date, orderAmount }), ...amount, dismissed };
}

/**
 * The amount once read discounts none changed by hand leave the form, when it is still the one a reading wrote: less those discounts, so that what
 * was paid stays the same (the amount read is the one before them). None when nothing changes.
 */
function lessDiscounts(state: FormState, leaving: readonly ItemDraft[]): string | undefined {
  const off = leaving.reduce((sum, item) => sum + (item.read?.list === 'discounts' && countsIn(state, item) ? item.read.amount : 0), 0);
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
 * now joins, or a quantity read lower, keep what the person did. Read lines come first, in the order's order, then those typed by hand. A line
 * never retouched takes the label, description and amount read, a fee or a discount the members checked; a retouched one stays as it is; one the
 * reading no longer has goes. Title and day are filled when empty or as a reading wrote them, the day also when it is still `today` before any
 * reading; the amount too, or when it is the total paid after discounts, replaced by the amount before them.
 * The amount read counts only the discounts the form keeps, and a read discount that leaves the form comes off an amount still the reading's; one
 * changed by hand makes it the import's own, which keeps what was paid (`amountOwner`). Several orders mixed change nothing.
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
        items.push({ ...kept.item, read: { ...read, touched: true, ...(kept.mark.adopted === true ? { adopted: true } : {}) } });
      } else {
        addedDishes += kept === undefined && line.list === 'dishes' ? 1 : 0;
        items.push({
          ...(line.list === 'fees' ? { common: true } : {}),
          label: line.label,
          ...(line.description === undefined ? {} : { description: line.description }),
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
  const owner = amountOwner(state);
  // The total paid typed (seen on a bank account) is the same expense: its amount is the one before discounts.
  const paid = order === undefined ? undefined : paidFor(order);
  const paidTyped = owner === 'typed' && paid !== undefined && typedCents(state.amount.trim()) === paid;
  const after = { ...state, items: [...items, ...state.items.filter((item) => item.read === undefined)] };
  // The import's own amount, or a discount the person changed leaving with its capture: what was paid stays theirs.
  const ownAmount = owner === 'own' || (owner === 'reading' && removed.some(corrected(state))) ? (paidKept(state, after) ?? state.amount) : undefined;
  const amount =
    ownAmount ??
    (amountRead === undefined
      ? lessDiscounts(state, removed)
      : fromReading(state.amount, fill.amount) || paidTyped
        ? centsToInput(amountRead)
        : undefined);
  const filled: ReceiptFill = { ...withoutUndefined({ title: title ?? fill.title, date: date ?? fill.date, orderAmount: amountRead }), dismissed };
  const amountFill = ownAmount === undefined ? withoutUndefined({ amount: amount ?? fill.amount }) : { ownAmount };
  return {
    state: {
      ...after,
      ...(title === undefined ? {} : { title }),
      ...(date === undefined ? {} : { date }),
      ...(amount === undefined ? {} : { amount }),
      ...(items.length === 0 ? {} : { mode: 'amounts' as const }),
      receipt: { ...filled, ...amountFill },
    },
    addedDishes,
    removedDishes: gone.filter(isDish).length,
    removedCharges: gone.filter((item) => !isDish(item)).length,
  };
}

/**
 * What the form of an import does beside `formReducer`: « Partager les N à M » gives every dish without anyone to the members checked; a line
 * opened or replaced in its sheet is retouched; a read line taken out, or all of them by « Remettre à parts égales », does not come back with a
 * later reading, and a read discount that leaves comes off an amount still the reading's or the import's own (`withAmount`); « Prendre Y » takes
 * the amount read.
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
 * `after`, the form once the lines `leaving` left `state`, at the amount that keeps what was paid: the reading's less its read discounts that left,
 * still the reading's; the import's own (`paidKept`) when it already was, or when a discount the person changed left. A typed amount stays.
 */
function withAmount(state: FormState, after: FormState, leaving: readonly ItemDraft[]): FormState {
  const owner = amountOwner(state);
  if (after.receipt === undefined || owner === 'typed') {
    return after;
  }
  if (owner === 'own' || leaving.some(corrected(state))) {
    const amount = paidKept(state, after) ?? after.amount;
    return { ...after, amount, receipt: receiptAt(after.receipt, { ownAmount: amount }) };
  }
  const amount = lessDiscounts(state, leaving);
  return amount === undefined ? after : { ...after, amount, receipt: { ...after.receipt, amount } };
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
      items: state.items.map((item) => (isToAssign(state, item) && item.members.length === 0 ? { ...item, members: [...state.checked] } : item)),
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
    return { ...state, amount, receipt: receiptAt(state.receipt, { amount }) };
  }
  const next = formReducer(state, action);
  if (action.type === 'item') {
    const read = action.index === undefined ? undefined : state.items[action.index]?.read;
    return { ...next, items: next.items.map((item, index) => (index === action.index ? retouched(item, read) : item)) };
  }
  if (action.type === 'removeItem') {
    const removed = state.items.filter((_, index) => index === action.index);
    return dismissing(withAmount(state, next, removed), removed);
  }
  if (action.type === 'equalize') {
    return dismissing(withAmount(state, next, state.items), state.items);
  }
  return next;
}

/**
 * The heading of the list of an import (decision of the import, point 16): the dishes without anyone (« N plats à attribuer »), with the
 * members checked that « Partager les N à M » would give them to once some dish has someone; or `allAssigned` (« Tout est attribué »). None
 * without a dish read nor one for nobody. On an expense to complete, the same of every separate amount to pay, read or typed: someone having
 * something of their own offers to share the others, and nothing is `allAssigned` while a member has nothing or something is left.
 */
export type DishesHeading =
  { readonly kind: 'toAssign'; readonly count: number; readonly shareWith: number | undefined } | { readonly kind: 'allAssigned' };

export function dishesHeading(state: FormState): DishesHeading | undefined {
  const dishes = state.items.filter((item) => isToAssign(state, item));
  if (dishes.length === 0) {
    return undefined;
  }
  const count = dishes.filter((item) => item.members.length === 0).length;
  if (state.toComplete === true) {
    const left = completionIn(state);
    return count > 0
      ? { kind: 'toAssign', count, shareWith: left !== undefined && left.missing.length < state.checked.length ? state.checked.length : undefined }
      : left?.complete === true
        ? { kind: 'allAssigned' }
        : undefined;
  }
  if (count === 0) {
    return { kind: 'allAssigned' };
  }
  const someoneServed = state.items.some((item) => item.discount !== true && item.members.length > 0 && item.read?.list !== 'fees');
  return { kind: 'toAssign', count, shareWith: someoneServed ? state.checked.length : undefined };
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
  const discounts = paidDiscounts(state);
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

/**
 * What the bands say the expense will keep of its captures: nothing on an instance that keeps no images (`photos` false), `count` read; otherwise
 * how many will be kept, the ranks (from 1) of those that bring nothing the others do not, and how many useful ones are past the most an expense keeps.
 */
export type KeptNote =
  | { readonly kind: 'disabled'; readonly count: number }
  | { readonly kind: 'kept'; readonly kept: number; readonly useless: readonly number[]; readonly overCap: number };

export function keptNote(reading: ReceiptReading, photos: boolean): KeptNote {
  if (!photos) {
    return { kind: 'disabled', count: reading.captures.length };
  }
  const { kept, useful } = capturesToKeep(reading);
  const useless = reading.captures.flatMap((capture, index) => (capture.useless ? [index + 1] : []));
  return { kind: 'kept', kept: kept.length, useless, overCap: useful - kept.length };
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
 * the amount too, less the discounts read when it is still the reading's or the import's own, so that what was paid stays; an equal split when
 * nothing else is left.
 */
export function withoutReceipt(state: FormState): FormState {
  const { receipt, ...plain } = withAmount(state, { ...state, items: state.items.filter((item) => item.read === undefined) }, state.items);
  return receipt === undefined ? state : { ...plain, mode: savedMode(plain) };
}
