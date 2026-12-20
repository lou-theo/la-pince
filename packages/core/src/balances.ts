import type { Effect } from './effect.ts';
import type { MemberId } from './ids.ts';

/** What a member paid minus the sum of their shares, the reverse for money received, in cents; positive, the group owes them money. */
export type Balance = number;

function addEffect(balances: Map<MemberId, Balance>, effect: Effect): void {
  const sign = effect.direction === 'received' ? -1 : 1;
  for (const payment of effect.payments) {
    balances.set(payment.member, (balances.get(payment.member) ?? 0) + sign * payment.amount);
  }
  for (const share of effect.shares) {
    balances.set(share.member, (balances.get(share.member) ?? 0) - sign * share.amount);
  }
}

/** Balances of every member that appears in the effects, as a payer or involved; they always sum to zero. */
export function computeBalances(effects: Iterable<Effect>): Map<MemberId, Balance> {
  const balances = new Map<MemberId, Balance>();
  for (const effect of effects) {
    addEffect(balances, effect);
  }
  return balances;
}

/** An operation that counts, at its expense date (ISO day), not when it was entered. */
export interface DatedEffect {
  readonly date: string;
  readonly effect: Effect;
}

/** The balances at the end of a day some operation is dated, counting every operation up to that day included. */
export interface BalanceStep {
  readonly day: string;
  readonly balances: ReadonlyMap<MemberId, Balance>;
}

/**
 * The balances after each day that has operations, oldest first: between two steps they do not change. The last step is `computeBalances` of the
 * same operations, summed the same way; a member is absent from the steps before their first operation, their balance 0 as in `computeBalances`.
 */
export function balanceHistory(operations: Iterable<DatedEffect>): readonly BalanceStep[] {
  // ISO days compare as strings.
  const byDay = [...operations].toSorted((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));
  const running = new Map<MemberId, Balance>();
  const steps: BalanceStep[] = [];
  for (const [index, operation] of byDay.entries()) {
    addEffect(running, operation.effect);
    if (byDay[index + 1]?.date !== operation.date) {
      steps.push({ day: operation.date, balances: new Map(running) });
    }
  }
  return steps;
}

const NO_BALANCES: ReadonlyMap<MemberId, Balance> = new Map();

/** The balances at the end of that ISO day, from `balanceHistory`: those of its last step on or before it, none before the first operation. */
export function balancesOn(history: readonly BalanceStep[], day: string): ReadonlyMap<MemberId, Balance> {
  // Binary search of the first step after the day.
  let low = 0;
  let high = history.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const step = history[middle];
    if (step === undefined || step.day > day) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return history[low - 1]?.balances ?? NO_BALANCES;
}
