import type { Cents, SignedCents } from './amount.ts';
import { byMember, type Effect, floorDiv, rotation, type Share, sharesOf } from './effect.ts';
import { type CoPayer, type Entry, entrySchema } from './entry.ts';
import type { MemberId, OperationId } from './ids.ts';

// How an income given back on an expense is shared out (docs/decisions/revenus.md): the app writes the amounts found here as fixed ones, an equal
// split computed again under the id of the income not giving the cents left to the same members.

/** An expense and what was already given back on it. */
export interface RefundedExpense {
  /** Its effect: what was paid, discounts taken off, and the share of each. */
  readonly effect: Pick<Effect, 'total' | 'shares'>;
  /** The shares of each other income given back on it, the deleted ones left out. */
  readonly refunds: readonly (readonly Share[])[];
}

const sumOf = (shares: readonly Share[]): number => shares.reduce((sum, share) => sum + share.amount, 0);

const opposite = (shares: readonly Share[]): Share[] => shares.map(({ member, amount }) => ({ member, amount: (0 - amount) as SignedCents }));

/** What is still to give back to each member, below zero for who got more than their share; what is left of the expense is its sum. */
const leftOf = ({ effect, refunds }: RefundedExpense): Share[] => sharesOf([...effect.shares, ...opposite(refunds.flat())]);

/**
 * `amount` in proportion to `basis`, whose sum is above zero: each member gets the floor of their exact share, below zero too, then the cents left go
 * to the largest remainders, ties broken as in `computeEffect`. In BigInt, the product of two amounts going beyond 2^53.
 */
function inProportion(seed: string, amount: number, basis: readonly Share[]): Share[] {
  const total = BigInt(sumOf(basis));
  const place = rotation(seed, basis.length);
  const parts = basis.toSorted(byMember).map((share, index) => {
    const exact = BigInt(amount) * BigInt(share.amount);
    const floor = floorDiv(exact, total);
    return { member: share.member, floor: Number(floor), remainder: Number(exact - floor * total), rotated: place(index) };
  });
  const left = amount - parts.reduce((sum, part) => sum + part.floor, 0);
  return parts
    .toSorted((a, b) => (a.remainder === b.remainder ? a.rotated - b.rotated : b.remainder - a.remainder))
    .map(({ member, floor }, rank) => ({ member, amount: (floor + (rank < left ? 1 : 0)) as SignedCents }));
}

/**
 * The shares of an income of `amount` given back on an expense, ordered by member and summing to it, none at zero: in proportion to what is still to
 * give back to each, so that giving back all that is left brings the balances back to before the expense to the cent; what goes beyond it, in
 * proportion to the shares of the expense.
 */
export function refundShares(income: OperationId, amount: Cents, expense: RefundedExpense): Share[] {
  const left = leftOf(expense);
  const rest = sumOf(left);
  if (rest <= 0) {
    return sharesOf(inProportion(income, amount, expense.effect.shares));
  }
  return amount <= rest
    ? sharesOf(inProportion(income, amount, left))
    : sharesOf([...left, ...inProportion(income, amount - rest, expense.effect.shares)]);
}

/** The members an income given back on the expense concerns, ordered by member, those a small amount leaves without a cent included. */
export function refundMembers(expense: RefundedExpense): MemberId[] {
  const left = leftOf(expense);
  return (sumOf(left) > 0 ? left : expense.effect.shares).map((share) => share.member);
}

/** Whether these shares are those the rule gives, to the cent: the income noted before another one may have got the cent the rule now gives elsewhere. */
export function followsRefund(shares: readonly Share[], income: OperationId, amount: Cents, expense: RefundedExpense): boolean {
  const expected = refundShares(income, amount, expense);
  return sharesOf([...shares, ...opposite(expected)]).every((gap) => Math.abs(gap.amount) <= 1);
}

/**
 * The entry of an income whose shares are known: fixed amounts in version 1, else the version 2 that several receivers or a share below zero ask for,
 * written as a discount of its member. `undefined` when the amounts make no valid entry.
 */
export function incomeEntry(payer: MemberId, coPayers: readonly CoPayer[], shares: readonly Share[]): Entry | undefined {
  const lines = shares.filter((share) => share.amount > 0);
  const discounts = shares.filter((share) => share.amount < 0);
  const parsed = entrySchema.safeParse(
    coPayers.length === 0 && discounts.length === 0
      ? { version: 1, kind: 'income', payer, lines }
      : {
          version: 2,
          kind: 'income',
          payer,
          ...(coPayers.length > 0 && { coPayers }),
          total: sumOf(lines),
          lines,
          ...(discounts.length > 0 && { items: discounts.map(({ member, amount }) => ({ amount, members: [member] })) }),
        },
  );
  return parsed.success ? parsed.data : undefined;
}

/** Who most likely got the money back: the member who paid the most of the expense; on a tie `me` if I am one of them, else the first payer entered. */
export function refundReceiver(entry: Entry, { payments }: Pick<Effect, 'payments'>, me: MemberId | undefined): MemberId {
  const paidBy = (member: MemberId) => payments.find((payment) => payment.member === member)?.amount ?? 0;
  const coPayers = entry.version === 2 ? (entry.coPayers ?? []) : [];
  return [entry.payer, ...coPayers.map((coPayer) => coPayer.member)].reduce(
    (most, member) => (paidBy(member) > paidBy(most) ? member : most),
    me ?? entry.payer,
  );
}
