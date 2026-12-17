import type { Cents, SignedCents } from './amount.ts';
import { fullEntry } from './completion.ts';
import { coPayersOf, type Entry, type EntryV1, type EntryV2, type FullEntry, type Kind, paidOf } from './entry.ts';
import { compareIds, type MemberId, type OperationId } from './ids.ts';

export interface Share {
  readonly member: MemberId;
  /** Below zero when a discount gives the member more than their share: the expense owes them the difference. */
  readonly amount: SignedCents;
}

/** What a member paid of an operation's total, or received of it (`Effect.direction`). */
export interface Payment {
  readonly member: MemberId;
  readonly amount: Cents;
}

/**
 * What an operation changes to the accounts: what each payer paid and the non-zero share of each involved member, each list ordered by member and
 * summing to the total.
 */
export interface Effect {
  /**
   * Which way the money of the payments and the shares goes, both staying positive: `paid` by the members of the payments, each share being charged
   * to its member; `received` by them, each share being due to its member. Read by the balances, which no reader of the entry then has to sign.
   */
  readonly direction: 'paid' | 'received';
  /** One payment at least, each above zero; a single one for a version 1. */
  readonly payments: readonly Payment[];
  /** Whether the operation counts in the total spent; each entry version decides, so that statistics never read the entry. */
  readonly countsAsSpending: boolean;
  /** What was paid: the total of the entry less its discounts, above zero. */
  readonly total: Cents;
  readonly shares: readonly Share[];
}

/** What the kind of an operation makes of it in the accounts, whatever the version of its entry. */
const ACCOUNTS: Readonly<Record<Kind, Pick<Effect, 'direction' | 'countsAsSpending'>>> = {
  expense: { direction: 'paid', countsAsSpending: true },
  reimbursement: { direction: 'paid', countsAsSpending: false },
  income: { direction: 'received', countsAsSpending: false },
};

interface Weight {
  readonly member: MemberId;
  readonly weight: number;
}

// FNV-1a on 32 bits, as in Spliit (src/lib/shares.ts at f293974, MIT): seeding the leftover cent with the operation id keeps the effect a pure
// function of the operation while moving the extra cent from one member to another across operations.
function hash(value: string): number {
  let result = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 0x01000193);
  }
  return result >>> 0;
}

/** The place of each of `count` candidates, ordered by member, in the rotation seeded by `seed` that breaks ties between equal remainders. */
export function rotation(seed: string, count: number): (index: number) => number {
  const offset = hash(seed) % count;
  return (index) => (index - offset + count) % count;
}

/**
 * Shares `amount` out by weight, by largest remainder (Hamilton apportionment, as in Spliit): every line gets the floor of its exact share,
 * then the cents left go to the largest remainders, ties broken by a rotation of the lines seeded by `seed`.
 */
function apportion(seed: string, amount: number, lines: readonly Weight[]): Share[] {
  const totalWeight = lines.reduce((sum, line) => sum + line.weight, 0);
  const place = rotation(seed, lines.length);
  const parts = lines.map((line, index) => {
    const exact = amount * line.weight;
    const floor = Math.floor(exact / totalWeight);
    return { member: line.member, floor, remainder: exact - floor * totalWeight, rotated: place(index) };
  });
  const left = amount - parts.reduce((sum, part) => sum + part.floor, 0);
  const extra = new Set(
    parts
      .toSorted((a, b) => (a.remainder === b.remainder ? a.rotated - b.rotated : b.remainder - a.remainder))
      .slice(0, left)
      .map((part) => part.member),
  );
  // Whole, non-negative and summing to `amount`, a validated sum of cents.
  return parts.map((part) => ({ member: part.member, amount: (part.floor + (extra.has(part.member) ? 1 : 0)) as Cents }));
}

export const byMember = (a: { member: MemberId }, b: { member: MemberId }): number => compareIds(a.member, b.member);

/**
 * The non-zero shares, one per member (the sum of its parts), ordered by member: a zero share does not make a member involved, a share below zero
 * does.
 */
export function sharesOf(parts: readonly Share[]): Share[] {
  const sums = new Map<MemberId, number>();
  for (const part of parts) {
    sums.set(part.member, (sums.get(part.member) ?? 0) + part.amount);
  }
  return [...sums]
    .filter(([, amount]) => amount !== 0)
    .map(([member, amount]) => ({ member, amount: amount as SignedCents }))
    .toSorted(byMember);
}

const fixedSum = (entry: Entry): number => entry.lines.reduce((sum, line) => sum + ('amount' in line ? line.amount : 0), 0);

/** What was paid: the total less the discounts, above zero, or for a version 1 without a total, the sum of its fixed amounts; the entry schema says so. */
export const amountPaid = (entry: Entry): Cents => (entry.version === 1 ? (entry.total ?? fixedSum(entry)) : paidOf(entry)) as Cents;

/** What each payer paid, ordered by member: known of an expense to complete too, whose shares are not. */
export function paymentsOf(entry: Entry): Payment[] {
  const coPayers = coPayersOf(entry);
  // The entry schema keeps what the co-payers leave of what was paid above zero.
  const left = (amountPaid(entry) - coPayers.reduce((sum, coPayer) => sum + coPayer.amount, 0)) as Cents;
  return [{ member: entry.payer, amount: left }, ...coPayers].toSorted(byMember);
}

function effectV1(operationId: OperationId, entry: EntryV1): Effect {
  const lines = entry.lines.toSorted(byMember);
  const fixed = lines.flatMap((line) => ('amount' in line ? [{ member: line.member, amount: line.amount }] : []));
  const weighted = lines.flatMap((line) => ('weight' in line ? [line] : []));
  const fixedTotal = fixedSum(entry);
  const total = amountPaid(entry);
  const apportioned = weighted.length > 0 ? apportion(operationId, total - fixedTotal, weighted) : [];
  return {
    ...ACCOUNTS[entry.kind],
    payments: paymentsOf(entry),
    total,
    shares: sharesOf([...fixed, ...apportioned]),
  };
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));

// Rounded down, also below zero, where BigInt division rounds towards zero; the denominator is always above zero.
export const floorDiv = (numerator: bigint, denominator: bigint): bigint => numerator / denominator - (numerator % denominator < 0n ? 1n : 0n);

/**
 * Version 2, rounded once on each member's exact share (docs/decisions/saisie-version-2.md): their fixed amount, plus each separate amount or
 * discount they are a member of divided by its number of members, plus what the fixed and separate amounts leave of the total times their weight
 * over the sum of the weights. Each member gets the floor of this exact share in cents, below zero too, then the cents left go to the largest
 * remainders, each in [0, 1) cent, ties broken by the rotation seeded by the operation id, as in `apportion`, over the members with a weight or in a
 * separate amount, ordered by member. Each share is thus strictly within a cent of the exact share, whatever the order of the lines, of the separate
 * amounts and of their members; without separate amounts, a weight `w` in version 1 and `100 × w` here give the same cents. The shares sum to what
 * was paid, the total less the discounts.
 */
function effectV2(operationId: OperationId, entry: EntryV2): Effect {
  const items = entry.items ?? [];
  const weighted = entry.lines.flatMap((line) => ('weightHundredths' in line ? [line] : []));
  const fixedTotal = fixedSum(entry);
  // A discount takes nothing out of what the weights share: it is taken off the shares of its members, below.
  const rest = BigInt(entry.total - items.reduce((sum, item) => sum + Math.max(item.amount, 0), 0) - fixedTotal);
  const totalWeight = BigInt(weighted.reduce((sum, line) => sum + line.weightHundredths, 0));
  // Exact shares as numerators over one denominator, in BigInt, so that no float rounds them. MAX_ENTRY_ITEMS separate amounts of at most MAX_LINES members
  // keep the denominator at most lcm(1..100) × the sum of the weights, about 1e48, and the work to some ten thousand additions.
  const denominator = items.reduce(
    (lcm, item) => {
      const count = BigInt(item.members.length);
      return (lcm * count) / gcd(lcm, count);
    },
    weighted.length > 0 ? totalWeight : 1n,
  );
  const exact = new Map<MemberId, bigint>();
  const add = (member: MemberId, numerator: bigint): void => {
    exact.set(member, (exact.get(member) ?? 0n) + numerator);
  };
  for (const line of entry.lines) {
    add(line.member, 'amount' in line ? BigInt(line.amount) * denominator : rest * BigInt(line.weightHundredths) * (denominator / totalWeight));
  }
  for (const item of items) {
    const part = BigInt(item.amount) * (denominator / BigInt(item.members.length));
    for (const member of item.members) {
      add(member, part);
    }
  }
  // A member with a fixed amount alone has no remainder; leaving them out of the rotation keeps it the one of version 1.
  const inRotation = new Set([...weighted.map((line) => line.member), ...items.flatMap((item) => item.members)]);
  const rounded = [...exact].map(([member, numerator]) => {
    const floor = floorDiv(numerator, denominator);
    return { member, floor, remainder: numerator - floor * denominator };
  });
  const candidates = rounded.filter((part) => inRotation.has(part.member)).toSorted(byMember);
  // Fixed amounts alone leave no candidate and no cent to give: any count above zero does.
  const place = rotation(operationId, Math.max(candidates.length, 1));
  const paid = amountPaid(entry);
  const left = BigInt(paid) - rounded.reduce((sum, part) => sum + part.floor, 0n);
  const extra = new Set(
    candidates
      .map((part, index) => ({ ...part, rotated: place(index) }))
      .toSorted((a, b) => (a.remainder === b.remainder ? a.rotated - b.rotated : a.remainder < b.remainder ? 1 : -1))
      .slice(0, Number(left))
      .map((part) => part.member),
  );
  return {
    ...ACCOUNTS[entry.kind],
    payments: paymentsOf(entry),
    total: paid,
    // Whole and summing to what was paid; below zero only through a discount.
    shares: sharesOf(rounded.map(({ member, floor }) => ({ member, amount: Number(floor + (extra.has(member) ? 1n : 0n)) as SignedCents }))),
  };
}

/**
 * Computes the effect of an operation from its entry; the same function runs on the phone and on the server. None for an expense to complete, which
 * changes nothing to the accounts until nothing is missing.
 */
export function computeEffect(operationId: OperationId, entry: FullEntry): Effect;
export function computeEffect(operationId: OperationId, entry: Entry): Effect | undefined;
export function computeEffect(operationId: OperationId, entry: Entry): Effect | undefined {
  const full = fullEntry(entry);
  if (full === undefined) {
    return undefined;
  }
  return full.version === 1 ? effectV1(operationId, full) : effectV2(operationId, full);
}
