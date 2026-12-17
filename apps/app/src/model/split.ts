import type { MemberId } from '@la-pince/core';

import { centsToInput } from './money.ts';
import {
  completionIn,
  type FormState,
  isCustomized,
  itemsSum,
  reachedByDiscounts,
  restTaker,
  typedCents,
  typedOf,
  typedTotal,
  weightHundredthsOf,
  weightToInput,
} from './operationForm.ts';

/**
 * What the split's step says above the lines. By amounts: without a total, to type each one; with one, nothing typed yet, what the typed and
 * separate amounts leave to the others (and each one's part of it beside separate amounts), how much they go over the total, what they leave to
 * nobody once every line is typed, or that they make the total (`eachOwn` beside separate amounts). By shares: their number and the amount of one,
 * what the separate amounts leave to share. Whatever the tab, discounts that take the whole amount entered (`discounts`). None while the total
 * cannot be read. On an expense to complete, what nothing covers of the total: `toComplete` while someone has nothing, `taker` the only one it would go
 * to, `unassigned` otherwise; then who has nothing once nothing is left (`withoutAnything`), the discounts for nobody, and nothing while separate amounts
 * are left to give, which their own heading says.
 */
export type SplitHeading =
  | { readonly kind: 'typeEach' | 'equalForNow' | 'matches' | 'eachOwn' }
  | { readonly kind: 'left'; readonly amount: number; readonly count: number; readonly each: number | undefined }
  | { readonly kind: 'over' | 'unassigned' | 'discounts'; readonly amount: number }
  | { readonly kind: 'toComplete'; readonly amount: number; readonly taker: MemberId | undefined }
  | { readonly kind: 'withoutAnything'; readonly members: readonly MemberId[] }
  | { readonly kind: 'discountsToGive'; readonly count: number }
  | { readonly kind: 'weights'; readonly weights: string; readonly perShare: number | undefined; readonly rest: number | undefined };

/** What the split's step of an expense to complete says above its lines, its amounts under the total. */
function waitingHeading(state: FormState): SplitHeading | undefined {
  const completion = completionIn(state);
  if (completion === undefined) {
    return undefined;
  }
  const { complete, looseRest, left, missing, toAssign } = completion;
  const dishesLeft = left > looseRest;
  if (looseRest > 0) {
    return missing.length > 0 && !dishesLeft
      ? { kind: 'toComplete', amount: looseRest, taker: restTaker(state)?.member }
      : { kind: 'unassigned', amount: looseRest };
  }
  if (complete) {
    return itemsSum(state) > 0 ? undefined : { kind: 'matches' };
  }
  if (dishesLeft) {
    return undefined;
  }
  return missing.length > 0 ? { kind: 'withoutAnything', members: missing } : { kind: 'discountsToGive', count: toAssign.length };
}

export function splitHeading(state: FormState): SplitHeading | undefined {
  const reached = reachedByDiscounts(state);
  if (reached !== undefined) {
    return { kind: 'discounts', amount: reached };
  }
  const total = typedTotal(state);
  const items = state.items.length > 0;
  if (state.mode === 'weights') {
    const hundredths = state.checked.reduce((sum, member) => sum + (weightHundredthsOf(state, member) ?? 0), 0);
    const rest = total === undefined ? undefined : total - itemsSum(state);
    if (rest !== undefined && rest < 0) {
      return { kind: 'over', amount: -rest };
    }
    return {
      kind: 'weights',
      weights: weightToInput(hundredths),
      perShare: rest === undefined || hundredths === 0 ? undefined : perShare(rest * 100, hundredths),
      rest: items ? rest : undefined,
    };
  }
  if (state.amount.trim() === '' && state.toComplete !== true) {
    return { kind: 'typeEach' };
  }
  if (total === undefined) {
    return undefined;
  }
  const open = state.checked.filter((member) => typedOf(state, member) === '');
  if (open.length === state.checked.length && !items && state.toComplete !== true) {
    return { kind: 'equalForNow' };
  }
  const sum = state.checked.reduce((result, member) => result + (typedCents(typedOf(state, member)) ?? 0), itemsSum(state));
  if (sum > total) {
    return { kind: 'over', amount: sum - total };
  }
  if (state.toComplete === true) {
    return waitingHeading(state);
  }
  if (open.length > 0) {
    return { kind: 'left', amount: total - sum, count: open.length, each: items ? perShare(total - sum, open.length) : undefined };
  }
  return sum === total ? { kind: items ? 'eachOwn' : 'matches' } : { kind: 'unassigned', amount: total - sum };
}

/**
 * Whether the members of an expense to complete take its separate amounts instead of typing an amount: it has some besides common costs, and no amount
 * was typed when it `opened`, so that typing or clearing one never takes the fields away.
 */
export function takesItems(opened: FormState, state: FormState): boolean {
  return (
    state.toComplete === true &&
    opened.checked.every((member) => typedOf(opened, member) === '') &&
    [opened, state].every((form) => form.items.some((item) => item.discount !== true && item.common !== true))
  );
}

/** The amount of one share, rounded to the nearest cent in whole numbers: only a hint, each member's own share being exact. */
export function perShare(total: number, weights: number): number {
  return Math.floor((2 * total + weights) / (2 * weights));
}

/** What a separate amount says on its line and in the card: its share for each member, a hint rounded to the nearest cent. */
export function itemEach(amount: string, members: number): number | undefined {
  const cents = typedCents(amount);
  return cents === undefined || members === 0 ? undefined : perShare(cents, members);
}

/**
 * What the card of a customized split says on the expense's step: its separate amounts (the label, amount and number of members of a single one,
 * and whether it is a discount, or their number and how many are discounts), then how many amounts are typed and whether the others share the
 * rest, or the number of shares.
 */
export interface SplitSummary {
  readonly items:
    | { readonly kind: 'one'; readonly label: string | undefined; readonly amount: string; readonly count: number; readonly discount: boolean }
    | { readonly kind: 'several'; readonly count: number; readonly discounts: number }
    | undefined;
  readonly lines:
    { readonly kind: 'amounts'; readonly typed: number; readonly rest: boolean } | { readonly kind: 'weights'; readonly weights: string };
}

export function splitSummary(state: FormState): SplitSummary | undefined {
  if (!isCustomized(state)) {
    return undefined;
  }
  const [first, ...others] = state.items;
  const items =
    first === undefined
      ? undefined
      : others.length > 0
        ? { kind: 'several' as const, count: state.items.length, discounts: state.items.filter((item) => item.discount === true).length }
        : {
            kind: 'one' as const,
            label: first.label.trim() === '' ? undefined : first.label.trim(),
            amount: centsToInput(typedCents(first.amount) ?? 0),
            count: first.members.length,
            discount: first.discount === true,
          };
  if (state.mode === 'weights') {
    const hundredths = state.checked.reduce((sum, member) => sum + (weightHundredthsOf(state, member) ?? 0), 0);
    return { items, lines: { kind: 'weights', weights: weightToInput(hundredths) } };
  }
  const typed = state.checked.filter((member) => typedOf(state, member) !== '').length;
  return { items, lines: { kind: 'amounts', typed, rest: typed < state.checked.length } };
}
