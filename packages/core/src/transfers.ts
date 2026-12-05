import type { Balance } from './balances.ts';
import { compareIds, type MemberId } from './ids.ts';

/** Transfer suggested to bring balances back to zero; not an operation until it is recorded. */
export interface SuggestedTransfer {
  readonly from: MemberId;
  readonly to: MemberId;
  /** Whole, positive number of cents; not `Cents`, a balance being able to exceed the cap of one entered amount. */
  readonly amount: number;
  /** The guest's id, on the one transfer between a guest and the member they settle with. */
  readonly guest?: MemberId;
}

/**
 * Suggested transfers, guests first. Each guest of `settlesWith` (guest → member they settle with, as `honouredReferents` gives it) settles their
 * whole balance with that member alone, who carries it in the greedy settlement of the others; a transfer between a guest and their member moves
 * their two balances by opposite amounts, so the greedy part does not change. Without guests, the greedy settlement alone.
 */
export function suggestTransfers(
  balances: ReadonlyMap<MemberId, Balance>,
  settlesWith: ReadonlyMap<MemberId, MemberId> = new Map(),
): SuggestedTransfer[] {
  if ([...balances.values()].reduce((sum, balance) => sum + balance, 0) !== 0) {
    throw new Error('Balances must sum to zero.');
  }
  // Again the rule of `honouredReferents`, so that a raw map never chains guests: a guest settling with a guest, itself included, settles with the
  // group. Whether a member is known is judged on the members by `honouredReferents`, not here: one missing from the balances counts at 0.
  const guests = [...settlesWith].filter(([, member]) => !settlesWith.has(member)).toSorted(([a], [b]) => compareIds(a, b));
  const merged = new Map(balances);
  const transfers: SuggestedTransfer[] = [];
  for (const [guest, member] of guests) {
    const balance = balances.get(guest) ?? 0;
    merged.delete(guest);
    merged.set(member, (merged.get(member) ?? 0) + balance);
    if (balance < 0) {
      transfers.push({ from: guest, to: member, amount: -balance, guest });
    } else if (balance > 0) {
      transfers.push({ from: member, to: guest, amount: balance, guest });
    }
  }
  return [...transfers, ...settleGreedily(merged)];
}

/**
 * Greedy settlement as in Spliit (src/lib/balances.ts at f293974, MIT): creditors first, then debtors, each in a fixed order by member id;
 * the first creditor and the last debtor settle as much as they can, and whoever reaches zero leaves. The fixed order keeps the next
 * suggestions unchanged once a suggested transfer is recorded.
 */
function settleGreedily(balances: ReadonlyMap<MemberId, Balance>): SuggestedTransfer[] {
  const entries = [...balances].toSorted(([a], [b]) => compareIds(a, b));
  const creditors = entries.filter(([, balance]) => balance > 0).values();
  const debtors = entries
    .filter(([, balance]) => balance < 0)
    .reverse()
    .values();
  const transfers: SuggestedTransfer[] = [];
  let creditor = creditors.next();
  let debtor = debtors.next();
  // Both run out together, the balances summing to zero.
  while (creditor.done !== true && debtor.done !== true) {
    const [to, credit] = creditor.value;
    const [from, debt] = debtor.value;
    const amount = Math.min(credit, -debt);
    transfers.push({ from, to, amount });
    creditor = credit === amount ? creditors.next() : { done: false, value: [to, credit - amount] };
    debtor = -debt === amount ? debtors.next() : { done: false, value: [from, debt + amount] };
  }
  return transfers;
}
