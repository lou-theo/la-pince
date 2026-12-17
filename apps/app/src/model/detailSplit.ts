import { type Effect, type EntryItem, type ItemId, type MemberId, shownItems } from '@la-pince/core';

import { enteredAmount, type OperationView, owedTo, type WaitingExpense } from './group.ts';
import { editForm, weightHundredthsOf } from './operationForm.ts';
import { perShare, splitHeading } from './split.ts';

/**
 * A separate amount as the detail shows it: its label (none says « Sans nom ») and description, amount, members and each one's part of it, a rounded hint. A
 * discount says so, its amount and parts above zero: the word « remise » tells it apart, never a minus.
 */
export interface DetailItem {
  /** Absent on an expense that never was to complete. */
  readonly id?: ItemId;
  readonly label: string | undefined;
  readonly description: string | undefined;
  readonly amount: number;
  readonly members: readonly MemberId[];
  readonly each: number;
  readonly discount: boolean;
}

/**
 * What the detail says above the lines, in the words of the split's step: equal shares and the amount of each (`low` and `high` differing by the
 * leftover cent); the one member it is all for; the number of shares and the amount of one, with what the separate amounts leave; what typed amounts
 * leave to the others; or by amounts, what the lines make once every one is typed.
 */
export type DetailHeading =
  | { readonly kind: 'equal'; readonly low: number; readonly high: number }
  | { readonly kind: 'for'; readonly member: MemberId }
  | { readonly kind: 'weights'; readonly weights: string; readonly perShare: number | undefined; readonly rest: number | undefined }
  | { readonly kind: 'left'; readonly amount: number; readonly count: number; readonly each: number | undefined }
  | { readonly kind: 'amounts'; readonly amount: number };

/**
 * The line of a member: their number of shares (hundredths) on a split by shares, or the amount typed for them when it says more than their total;
 * their total, the share the core computed, exact to the cent, below zero when their discounts outweigh it (the expense owes them); and their part
 * of the separate amounts to pay and of the discounts, hints rounded as each separate amount's; what the expense owes them, their share below zero (`owedTo`), or on an
 * income what they owe.
 */
export interface DetailLine {
  readonly member: MemberId;
  readonly hundredths: number | undefined;
  readonly typed: number | undefined;
  readonly total: number;
  readonly separate: number;
  readonly discount: number;
  readonly owed: number;
}

export interface DetailSplit {
  readonly items: readonly DetailItem[];
  /** None for a reimbursement, whose sentence says who gave to whom, or when separate amounts make the whole total. */
  readonly heading: DetailHeading | undefined;
  readonly lines: readonly DetailLine[];
}

/**
 * The split of an operation as its detail shows it: the form « Modifier » opens it in (`editForm`), so that the detail says it as it was typed, and
 * the totals of the effect, never computed again here.
 */
export function detailSplit(operation: OperationView): DetailSplit {
  const { effect } = operation;
  if (operation.kind === 'reimbursement') {
    const lines = effect.shares.map((share) => ({
      member: share.member,
      hundredths: undefined,
      typed: undefined,
      total: share.amount,
      separate: 0,
      discount: 0,
      owed: 0,
    }));
    return { items: [], heading: undefined, lines };
  }
  const form = editForm(operation);
  // The entry's own separate amounts: a form that can only say the entry by typing every share folds them into those shares.
  const items = shownItems(operation.entry).map((item): DetailItem => ({
    ...itemOf(item),
    each: perShare(Math.abs(item.amount), item.members.length),
  }));
  const partsOf = (member: MemberId, discount: boolean) =>
    items.reduce((sum, item) => sum + (item.discount === discount && item.members.includes(member) ? item.each : 0), 0);
  const heading = headingOf(operation, form, items);
  // Amounts typed say something only beside separate amounts or open lines; alone (or folded) they are each member's total again. Read in the entry,
  // never in a form that folds it into typed shares, whose discounts would show those shares as typed.
  const showTyped = heading?.kind === 'left' || (form.items.length > 0 && items.length > 0);
  const fixed = new Map(operation.entry.lines.flatMap((line) => ('amount' in line ? [[line.member, line.amount] as const] : [])));
  const lines = form.checked.map((member): DetailLine => {
    const discount = partsOf(member, true);
    return {
      member,
      hundredths: form.mode === 'weights' ? weightHundredthsOf(form, member) : undefined,
      typed: form.mode === 'amounts' && showTyped ? fixed.get(member) : undefined,
      total: shareOf(effect, member),
      // Rounded parts added up may go past the share the core gave, before its discounts, which spreads the leftover cents of separate amounts and
      // lines together.
      separate: Math.max(0, Math.min(shareOf(effect, member) + discount, partsOf(member, false))),
      discount,
      owed: owedTo(effect, member),
    };
  });
  return { items, heading, lines };
}

const itemOf = ({ id, label, description, amount, members }: EntryItem): Omit<DetailItem, 'each'> => ({
  ...(id === undefined ? {} : { id }),
  label,
  description,
  amount: Math.abs(amount),
  members,
  discount: amount < 0,
});

/** The split of an expense to complete, as entered: no share is worked out yet. */
export interface WaitingSplit {
  /** Without members, one nobody took; each one's part only when it is exact, the leftover cents being given once the expense is complete. */
  readonly items: readonly WaitingItem[];
  /** The participants with an amount fixed for them, and those who have nothing of their own, without one; the others are named by the items. */
  readonly lines: readonly { readonly member: MemberId; readonly amount: number | undefined }[];
}

export type WaitingItem = Omit<DetailItem, 'each'> & { readonly each: number | undefined };

export function waitingSplit({ entry, completion }: WaitingExpense): WaitingSplit {
  const fixed = new Map(entry.lines.map((line) => [line.member, line.amount]));
  return {
    items: (entry.items ?? []).map((item) => {
      const each = Math.abs(item.amount) / item.members.length;
      return { ...itemOf(item), each: Number.isInteger(each) ? each : undefined };
    }),
    lines: entry.participants
      .filter((member) => fixed.has(member) || completion.missing.includes(member))
      .map((member) => ({ member, amount: fixed.get(member) })),
  };
}

function headingOf(operation: OperationView, form: ReturnType<typeof editForm>, items: readonly DetailItem[]): DetailHeading | undefined {
  const [alone, ...others] = form.checked;
  if (alone !== undefined && others.length === 0) {
    return { kind: 'for', member: alone };
  }
  if (form.mode === 'equal') {
    const amounts = form.checked.map((member) => shareOf(operation.effect, member));
    return { kind: 'equal', low: Math.min(...amounts), high: Math.max(...amounts) };
  }
  // An income is written in fixed amounts whatever the split it was given: shares a cent apart at most are an equal split of it.
  if (operation.kind === 'income' && items.length === 0 && form.mode === 'amounts') {
    const amounts = form.checked.map((member) => shareOf(operation.effect, member));
    const [low, high] = [Math.min(...amounts), Math.max(...amounts)];
    if (high - low <= 1) {
      return { kind: 'equal', low, high };
    }
  }
  const heading = splitHeading(form);
  // Separate amounts may take all that typed amounts leave: the open lines then share nothing, which « Reste 0,00 € » would say wrongly.
  if (heading?.kind === 'weights' || (heading?.kind === 'left' && heading.amount > 0)) {
    return heading;
  }
  // What the typed lines make, the amount entered less the separate amounts to pay; nothing to say when separate amounts make it all.
  const typed = enteredAmount(operation) - items.reduce((sum, item) => sum + (item.discount ? 0 : item.amount), 0);
  return typed > 0 ? { kind: 'amounts', amount: typed } : undefined;
}

/** A member's share in the effect, 0 for one it leaves out (equal shares of a total under a cent each). */
function shareOf(effect: Effect, member: MemberId): number {
  return effect.shares.find((share) => share.member === member)?.amount ?? 0;
}
