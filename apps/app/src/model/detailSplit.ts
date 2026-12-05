import type { Effect, MemberId } from '@la-pince/core';

import type { OperationView } from './group.ts';
import { editForm, typedCents, typedOf, weightHundredthsOf } from './operationForm.ts';
import { perShare, splitHeading } from './split.ts';

/** A separate amount as the detail shows it: its label (none says « Sans nom »), amount, members and each one's part of it, a rounded hint. */
export interface DetailItem {
  readonly label: string | undefined;
  readonly amount: number;
  readonly members: readonly MemberId[];
  readonly each: number;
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
 * their total, the share the core computed, exact to the cent; and their part of the separate amounts, a hint rounded as each separate amount's.
 */
export interface DetailLine {
  readonly member: MemberId;
  readonly hundredths: number | undefined;
  readonly typed: number | undefined;
  readonly total: number;
  readonly separate: number;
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
    const lines = effect.shares.map((share) => ({ member: share.member, hundredths: undefined, typed: undefined, total: share.amount, separate: 0 }));
    return { items: [], heading: undefined, lines };
  }
  const form = editForm(operation);
  // The entry's own separate amounts: a form that can only say the entry by typing every share folds them into those shares.
  const items = (operation.entry.version === 2 ? (operation.entry.items ?? []) : []).map((item): DetailItem => ({
    label: item.label,
    amount: item.amount,
    members: item.members,
    each: perShare(item.amount, item.members.length),
  }));
  const heading = headingOf(operation, form, items);
  // Amounts typed say something only beside separate amounts or open lines; alone (or folded) they are each member's total again.
  const showTyped = heading?.kind === 'left' || form.items.length > 0;
  const lines = form.checked.map((member): DetailLine => ({
    member,
    hundredths: form.mode === 'weights' ? weightHundredthsOf(form, member) : undefined,
    typed: form.mode === 'amounts' && showTyped ? typedCents(typedOf(form, member)) : undefined,
    total: shareOf(effect, member),
    // Rounded parts added up may go past the share the core gave, which spreads the leftover cents of separate amounts and lines together.
    separate: Math.min(
      shareOf(effect, member),
      items.reduce((sum, item) => sum + (item.members.includes(member) ? item.each : 0), 0),
    ),
  }));
  return { items, heading, lines };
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
  const heading = splitHeading(form);
  // Separate amounts may take all that typed amounts leave: the open lines then share nothing, which « Reste 0,00 € » would say wrongly.
  if (heading?.kind === 'weights' || (heading?.kind === 'left' && heading.amount > 0)) {
    return heading;
  }
  // What the typed lines make, the total less the separate amounts; nothing to say when separate amounts make it all.
  const typed = operation.effect.total - items.reduce((sum, item) => sum + item.amount, 0);
  return typed > 0 ? { kind: 'amounts', amount: typed } : undefined;
}

/** A member's share in the effect, 0 for one it leaves out (equal shares of a total under a cent each). */
function shareOf(effect: Effect, member: MemberId): number {
  return effect.shares.find((share) => share.member === member)?.amount ?? 0;
}
