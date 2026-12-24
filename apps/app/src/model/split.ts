import type { MemberId } from '@la-pince/core';

import {
  completionIn,
  type FormState,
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
 * cannot be read. On an expense to complete, what is missing first, `taker` being the only one the rest would go to; nothing while separate amounts are
 * left to give, which their own heading says (`dishesHeading`).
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

/** What the typed and separate amounts of a split miss of its total, or take beyond it. */
export interface SplitGap {
  readonly kind: 'over' | 'unassigned';
  readonly amount: number;
}

/** Why a split no longer makes its total, once the amount of a saved operation changed; none while it does, nor on an expense to complete. */
export function splitGap(state: FormState): SplitGap | undefined {
  const heading = state.toComplete === true || state.checked.length === 0 ? undefined : splitHeading(state);
  return heading?.kind === 'over' || heading?.kind === 'unassigned' ? { kind: heading.kind, amount: heading.amount } : undefined;
}
