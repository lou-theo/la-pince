import { centsToInput } from './money.ts';
import {
  type FormState,
  isCustomized,
  itemsSum,
  reachedByDiscounts,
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
 * cannot be read.
 */
export type SplitHeading =
  | { readonly kind: 'typeEach' | 'equalForNow' | 'matches' | 'eachOwn' }
  | { readonly kind: 'left'; readonly amount: number; readonly count: number; readonly each: number | undefined }
  | { readonly kind: 'over' | 'unassigned' | 'discounts'; readonly amount: number }
  | { readonly kind: 'weights'; readonly weights: string; readonly perShare: number | undefined; readonly rest: number | undefined };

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
  if (state.amount.trim() === '') {
    return { kind: 'typeEach' };
  }
  if (total === undefined) {
    return undefined;
  }
  const open = state.checked.filter((member) => typedOf(state, member) === '');
  if (open.length === state.checked.length && !items) {
    return { kind: 'equalForNow' };
  }
  const sum = state.checked.reduce((result, member) => result + (typedCents(typedOf(state, member)) ?? 0), itemsSum(state));
  if (sum > total) {
    return { kind: 'over', amount: sum - total };
  }
  if (open.length > 0) {
    return { kind: 'left', amount: total - sum, count: open.length, each: items ? perShare(total - sum, open.length) : undefined };
  }
  return sum === total ? { kind: items ? 'eachOwn' : 'matches' } : { kind: 'unassigned', amount: total - sum };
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
