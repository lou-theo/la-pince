import { type Effect, enteredAmountSchema, type MemberId } from '@la-pince/core';

import type { OperationView } from './group.ts';
import { editForm, itemsSum, typedCents, typedOf, weightHundredthsOf } from './operationForm.ts';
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
  /** None for a reimbursement, whose sentence says who gave to whom. */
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
  const items = form.items.map((item): DetailItem => {
    // Opened from a saved entry: the amount reads, and a separate amount has at least one member.
    const amount = enteredAmountSchema.parse(item.amount);
    return { label: item.label === '' ? undefined : item.label, amount, members: item.members, each: perShare(amount, item.members.length) };
  });
  const heading = headingOf(operation, form);
  // Amounts typed say something only beside separate amounts or open lines; alone they are each member's total again.
  const showTyped = heading?.kind === 'left' || items.length > 0;
  const lines = form.checked.map((member): DetailLine => ({
    member,
    hundredths: form.mode === 'weights' ? weightHundredthsOf(form, member) : undefined,
    typed: form.mode === 'amounts' && showTyped ? typedCents(typedOf(form, member)) : undefined,
    total: shareOf(effect, member),
    separate: items.reduce((sum, item) => sum + (item.members.includes(member) ? item.each : 0), 0),
  }));
  return { items, heading, lines };
}

function headingOf(operation: OperationView, form: ReturnType<typeof editForm>): DetailHeading | undefined {
  const [alone, ...others] = form.checked;
  if (alone !== undefined && others.length === 0) {
    return { kind: 'for', member: alone };
  }
  if (form.mode === 'equal') {
    const amounts = form.checked.map((member) => shareOf(operation.effect, member));
    return { kind: 'equal', low: Math.min(...amounts), high: Math.max(...amounts) };
  }
  const heading = splitHeading(form);
  if (heading?.kind === 'weights' || heading?.kind === 'left') {
    return heading;
  }
  // Every line typed: what they make, the total less the separate amounts.
  return { kind: 'amounts', amount: operation.effect.total - itemsSum(form) };
}

/** A member's share in the effect, 0 for one it leaves out (equal shares of a total under a cent each). */
function shareOf(effect: Effect, member: MemberId): number {
  return effect.shares.find((share) => share.member === member)?.amount ?? 0;
}
