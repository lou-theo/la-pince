import { type FormState, isCustomized, typedCents, typedOf, typedTotal, weightOf } from './operationForm.ts';

/**
 * What the split's step says above the lines. By amounts: without a total, to type each one; with one, nothing typed yet, what the amounts
 * typed leave to the others, how much they go over the total, what they leave to nobody once every line is typed, or that they make the total.
 * By shares: their number and the amount of one, when there is a total. None while the total cannot be read.
 */
export type SplitHeading =
  | { readonly kind: 'typeEach' | 'equalForNow' | 'matches' }
  | { readonly kind: 'left'; readonly amount: number; readonly count: number }
  | { readonly kind: 'over' | 'unassigned'; readonly amount: number }
  | { readonly kind: 'weights'; readonly weights: number; readonly perShare: number | undefined };

export function splitHeading(state: FormState): SplitHeading | undefined {
  const total = typedTotal(state);
  if (state.mode === 'weights') {
    const weights = state.checked.reduce((sum, member) => sum + weightOf(state, member), 0);
    return { kind: 'weights', weights, perShare: total === undefined || weights === 0 ? undefined : perShare(total, weights) };
  }
  if (state.amount.trim() === '') {
    return { kind: 'typeEach' };
  }
  if (total === undefined) {
    return undefined;
  }
  const open = state.checked.filter((member) => typedOf(state, member) === '');
  if (open.length === state.checked.length) {
    return { kind: 'equalForNow' };
  }
  const sum = state.checked.reduce((result, member) => result + (typedCents(typedOf(state, member)) ?? 0), 0);
  if (sum > total) {
    return { kind: 'over', amount: sum - total };
  }
  if (open.length > 0) {
    return { kind: 'left', amount: total - sum, count: open.length };
  }
  return sum === total ? { kind: 'matches' } : { kind: 'unassigned', amount: total - sum };
}

/** The amount of one share, rounded to the nearest cent in whole numbers: only a hint, each line's own share being exact. */
export function perShare(total: number, weights: number): number {
  return Math.floor((2 * total + weights) / (2 * weights));
}

/** What the card of a customized split says on the expense's step: how many amounts are typed and whether the others share the rest, or the number of shares. */
export type SplitSummary =
  { readonly kind: 'amounts'; readonly typed: number; readonly rest: boolean } | { readonly kind: 'weights'; readonly weights: number };

export function splitSummary(state: FormState): SplitSummary | undefined {
  if (!isCustomized(state)) {
    return undefined;
  }
  if (state.mode === 'weights') {
    return { kind: 'weights', weights: state.checked.reduce((sum, member) => sum + weightOf(state, member), 0) };
  }
  const typed = state.checked.filter((member) => typedOf(state, member) !== '').length;
  return { kind: 'amounts', typed, rest: typed < state.checked.length };
}
