import type { Effect } from './effect.ts';
import type { MemberId } from './ids.ts';

/** What a member paid minus the sum of their shares, in cents; positive, the group owes them money. */
export type Balance = number;

/** Balances of every member that appears in the effects, as a payer or involved; they always sum to zero. */
export function computeBalances(effects: Iterable<Effect>): Map<MemberId, Balance> {
  const balances = new Map<MemberId, Balance>();
  for (const effect of effects) {
    for (const payment of effect.payments) {
      balances.set(payment.member, (balances.get(payment.member) ?? 0) + payment.amount);
    }
    for (const share of effect.shares) {
      balances.set(share.member, (balances.get(share.member) ?? 0) - share.amount);
    }
  }
  return balances;
}
